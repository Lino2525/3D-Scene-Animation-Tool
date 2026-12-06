import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { TransformControls } from 'three/addons/controls/TransformControls.js';
import { createMannequin, boneLabel, HAND_PRESETS, isHandBone } from './mannequin.js';
import { viewsFor, sceneKind, KIND_LABEL, $, toast, esc, uid, param, download, bindStatus, safeName } from './common.js';
import { requireStore, SceneSync } from './store.js';
import { makeOrthoCams, lightFor, addStudio, addEgoFloor, makeEgoCams, updateEgoCam, renderEgo, EGO_ASPECT, renderURL } from './views.js';
import { buildClip, exportUnrealGLB, exportMeta, exportFileName } from './anim.js';
import { exportSceneZip } from './sceneio.js';
import { ensureReferenceMesh } from './reference.js';

const COL_SEL = new THREE.Color(0xff8a3d);
const COL_HOVER = new THREE.Color(0x9cc8ff);
const BG_EDIT = new THREE.Color(0x2b2e33);
const BG_VIEW = new THREE.Color(0xffffff);

const sceneId = param('scene');
if (!sceneId) location.href = 'index.html';
const store = requireStore();
const sync = new SceneSync(store, sceneId);
document.querySelectorAll('[data-nav]').forEach((a) => { a.href = `${a.dataset.nav}?scene=${sceneId}`; });
bindStatus(sync, $('syncState'));

// Szene zuerst laden: der Typ (Third/First Person) bestimmt Figur und Ansichten
try {
  await sync.load();
} catch (e) {
  toast('Szene konnte nicht geladen werden: ' + e.message, 6000);
  if (e.status === 404) setTimeout(() => { location.href = 'index.html'; }, 2000);
  throw e;
}
await ensureReferenceMesh(store, sync.scene.skeleton); // echte Ich-Arme aus der Referenzdatei
const KIND = sceneKind(sync.scene);
const FP = KIND !== 'tp';
const VIEWS = viewsFor(sync.scene);

// ------------------------------------------------------------------ Szene
const scene = new THREE.Scene();
scene.background = BG_EDIT;
const { key: keyLight, grid } = addStudio(scene);
const egoFloor = FP ? addEgoFloor(scene) : null;
if (egoFloor) egoFloor.visible = false;

const man = createMannequin(KIND, sync.scene.skeleton);
const PELVIS = man.pelvisName;
scene.add(man.root);
man.setDefaultPose();

// ------------------------------------------------------------------ Haupt-Viewport
const vp = $('viewport');
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
vp.prepend(renderer.domElement);

const orbitCam = new THREE.PerspectiveCamera(38, 1, 0.02, 100);
if (FP) orbitCam.position.set(1.1, 1.75, 1.6); else orbitCam.position.set(1.8, 1.55, 3.3);
const orbit = new OrbitControls(orbitCam, renderer.domElement);
orbit.target.set(0, FP ? 1.32 : 0.95, FP ? 0.3 : 0);
// Ego-Sicht (First Person): Kamera sitzt in den Augen der Figur
const egoMainCams = makeEgoCams(); // Ego wie im Spiel: 16:9, Welt 90°, Arme 70°
let egoView = false;
let camera = orbitCam;
orbit.enableDamping = true;
orbit.update();

const tc = new TransformControls(camera, renderer.domElement);
tc.setMode('rotate');
tc.setSpace('local');
tc.setSize(0.8);
const tcHelper = tc.getHelper();
scene.add(tcHelper);
tc.addEventListener('dragging-changed', (e) => {
  orbit.enabled = !e.value;
  if (e.value) pushUndo(); else onPoseChanged();
  // nach dem Ziehen: Ziehpunkt wieder genau an Hand/Fuß (falls das Ziel außer Reichweite war)
  if (!e.value && ik && tc.object === ikProxy) { man.bones[ik.end].getWorldPosition(ikProxy.position); ikProxy.updateMatrixWorld(); }
});
// IK-Ziehpunkt: im Modus „Bewegen“ hängt das Gizmo an Hand bzw. Fuß, Arm/Bein folgen
const ikProxy = new THREE.Object3D();
ikProxy.name = 'IK-Ziel';
scene.add(ikProxy);
let ik = null; // { side, kind, end }
tc.addEventListener('objectChange', () => {
  if (ik && tc.object === ikProxy) man.solveLimbIK(ik.side, ik.kind, ikProxy.position);
  man.root.updateMatrixWorld(true);
  updateSliders();
});

// Ego-Sicht: Bild im Spiel-Format 16:9 mittig im Fenster (schwarze Ränder), sonst volles Fenster
function layoutViewport() {
  const w = vp.clientWidth, h = vp.clientHeight;
  const cv = renderer.domElement;
  if (egoView) {
    const ew = Math.min(w, h * EGO_ASPECT), eh = ew / EGO_ASPECT;
    renderer.setSize(Math.round(ew), Math.round(eh));
    cv.style.position = 'absolute';
    cv.style.left = Math.round((w - ew) / 2) + 'px';
    cv.style.top = Math.round((h - eh) / 2) + 'px';
  } else {
    renderer.setSize(w, h);
    cv.style.position = '';
    cv.style.left = cv.style.top = '';
  }
  orbitCam.aspect = w / h;
  orbitCam.updateProjectionMatrix();
}
new ResizeObserver(layoutViewport).observe(vp);

function setEgoView(on) {
  egoView = on;
  vp.classList.toggle('ego', on);
  layoutViewport();
  camera = on ? egoMainCams.fp : orbitCam;
  tc.camera = camera;
  orbit.enabled = !on;
  grid.visible = !on;
  if (egoFloor) egoFloor.visible = on;
  $('btnEgo').classList.toggle('active', on);
  $('btnEgo').textContent = on ? '🔭 Ego-Sicht an' : '🔭 Ego-Sicht';
  $('btnEgoReset').hidden = !on;
}

// Umsehen in der Ego-Sicht (linke Maustaste ziehen). Die Arme bleiben, wo sie sind;
// nur der Blick dreht sich. Gespeicherte Bilder/Zeichnen nutzen immer den Blick geradeaus.
const look = { yaw: 0, pitch: 0 };
const _qy = new THREE.Quaternion(), _qp = new THREE.Quaternion();
const AX_Y = new THREE.Vector3(0, 1, 0), AX_X = new THREE.Vector3(1, 0, 0);
function applyLook(cams) {
  if (!look.yaw && !look.pitch) return;
  _qy.setFromAxisAngle(AX_Y, look.yaw);
  _qp.setFromAxisAngle(AX_X, look.pitch);
  for (const c of [cams.world, cams.fp]) {
    c.quaternion.premultiply(_qy).multiply(_qp);
    c.updateMatrixWorld();
  }
}
function resetLook() { look.yaw = 0; look.pitch = 0; }

// ------------------------------------------------------------------ 4 Ansichten (live)
const orthoCams = makeOrthoCams(KIND);
const egoPreviewCams = makeEgoCams();
const egoParts = { scene, grid, egoFloor, man, key: keyLight, hide: [tcHelper] };
// Ansichten im 2×2-Raster (Reihenfolge = VIEWS: oben links, oben rechts, unten links, unten rechts)
const GRID_ORDER = FP ? ['front', 'ego', 'left', 'right'] : ['front', 'back', 'left', 'right'];
document.querySelectorAll('#orthoWrap .lbl').forEach((el, i) => {
  el.textContent = VIEWS.find((v) => v.key === GRID_ORDER[i]).label;
});
const orthoCanvas = $('orthoCanvas');
const orthoRenderer = new THREE.WebGLRenderer({ canvas: orthoCanvas, antialias: true });
orthoRenderer.setPixelRatio(Math.min(devicePixelRatio, 2));
orthoRenderer.setScissorTest(true);
new ResizeObserver(() => orthoRenderer.setSize(orthoCanvas.clientWidth, orthoCanvas.clientWidth, false)).observe(orthoCanvas);

function renderOrtho() {
  const s = orthoRenderer.getSize(new THREE.Vector2());
  const h = s.x / 2;
  const pos = [[0, h], [h, h], [0, 0], [h, 0]];
  tcHelper.visible = false;
  scene.background = BG_VIEW;
  GRID_ORDER.forEach((key, i) => {
    const [x, y] = pos[i];
    orthoRenderer.setViewport(x, y, h, h);
    orthoRenderer.setScissor(x, y, h, h);
    if (key === 'ego') {
      // Zelle weiß füllen, Ego-Bild in 16:9 mittig hinein
      orthoRenderer.setClearColor(0xffffff, 1);
      orthoRenderer.clear();
      const eh = h / EGO_ASPECT, ey = y + (h - eh) / 2;
      orthoRenderer.setViewport(x, ey, h, eh);
      orthoRenderer.setScissor(x, ey, h, eh);
      updateEgoCam(egoPreviewCams, man);
      renderEgo(orthoRenderer, egoParts, egoPreviewCams);
      return;
    }
    const cam = orthoCams[key];
    grid.visible = true;
    if (egoFloor) egoFloor.visible = false;
    lightFor(keyLight, cam);
    orthoRenderer.render(scene, cam);
  });
  grid.visible = !egoView;
  if (egoFloor) egoFloor.visible = egoView;
  scene.background = egoView ? BG_VIEW : BG_EDIT;
  tcHelper.visible = !!tc.object;
}

// ------------------------------------------------------------------ Auswahl
let selected = null;
let hovered = null;
let mode = 'rotate';

function refreshHighlights() {
  const m = {};
  if (hovered && hovered !== selected) m[hovered.name] = COL_HOVER;
  if (selected) m[selected.name] = COL_SEL;
  man.setHighlights(m);
}

const raycaster = new THREE.Raycaster();
const ndc = new THREE.Vector2();
function pick(e) {
  const r = renderer.domElement.getBoundingClientRect();
  ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
  raycaster.setFromCamera(ndc, camera);
  const hits = raycaster.intersectObjects(man.pickables, false);
  return hits.length ? man.boneFromHit(hits[0]) : null;
}

function select(bone) {
  selected = bone;
  if (bone) {
    tc.setSize(isHandBone(bone.name) ? 0.55 : 0.8);
    if (mode === 'translate' && bone.name !== PELVIS && !man.ikChain(bone.name)) { setMode('rotate'); return; }
    attachGizmo();
  } else {
    ik = null;
    tc.detach();
    $('selName').textContent = 'Klicke auf ein Körperteil';
  }
  refreshHighlights();
  buildSliders();
}

/** Gizmo an das gewählte Teil hängen: Drehen → Knochen; Bewegen → Hand/Fuß (IK) oder Becken */
function attachGizmo() {
  ik = null;
  if (!selected) { tc.detach(); return; }
  if (mode === 'translate') {
    const chain = man.ikChain(selected.name);
    if (chain) {
      ik = chain;
      man.bones[chain.end].getWorldPosition(ikProxy.position);
      ikProxy.updateMatrixWorld();
      tc.setSpace('world');
      tc.attach(ikProxy);
      $('selName').textContent = `${boneLabel(chain.end)} ziehen (Arm/Bein folgt)`;
      return;
    }
    if (selected.name !== PELVIS) selected = man.bones[PELVIS];
  }
  tc.setSpace($('btnSpace').textContent.includes('global') ? 'world' : 'local');
  tc.attach(selected);
  $('selName').textContent = boneLabel(selected.name);
}

function setMode(m) {
  mode = m;
  if (m === 'translate' && !selected) selected = man.bones[PELVIS];
  attachGizmo();
  refreshHighlights();
  buildSliders();
  tc.setMode(m);
  $('modeRotate').classList.toggle('active', m === 'rotate');
  $('modeMove').classList.toggle('active', m === 'translate');
}

let down = null;
const cv = renderer.domElement;
cv.addEventListener('pointerdown', (e) => {
  down = { x: e.clientX, y: e.clientY, lx: e.clientX, ly: e.clientY, onGizmo: tc.axis !== null, button: e.button };
});
cv.addEventListener('pointermove', (e) => {
  // Ego-Sicht: mit gedrückter linker Taste umsehen (nicht beim Ziehen am Gizmo)
  if (!egoView || !down || down.onGizmo || down.button !== 0 || !(e.buttons & 1)) return;
  const dx = e.clientX - down.lx, dy = e.clientY - down.ly;
  down.lx = e.clientX; down.ly = e.clientY;
  const k = THREE.MathUtils.degToRad(0.25);
  look.yaw -= dx * k;
  look.pitch = THREE.MathUtils.clamp(look.pitch - dy * k, THREE.MathUtils.degToRad(-85), THREE.MathUtils.degToRad(85));
});
cv.addEventListener('pointerup', (e) => {
  if (!down) return;
  const moved = Math.hypot(e.clientX - down.x, e.clientY - down.y);
  if (moved < 5 && !down.onGizmo && down.button === 0 && !playing) select(pick(e));
  down = null;
});
let hoverQueued = null;
cv.addEventListener('pointermove', (e) => {
  if (e.buttons !== 0 || playing) return;
  if (!hoverQueued) requestAnimationFrame(() => {
    const b = tc.axis !== null ? null : pick(hoverQueued);
    hoverQueued = null;
    if (b !== hovered) { hovered = b; refreshHighlights(); }
    cv.style.cursor = b ? 'pointer' : '';
  });
  hoverQueued = e;
});
cv.addEventListener('pointerleave', () => { if (hovered) { hovered = null; refreshHighlights(); } });
// Doppelklick: Kamera auf das Teil zentrieren (praktisch für Finger)
cv.addEventListener('dblclick', (e) => {
  const b = pick(e);
  if (!b) return;
  const p = b.getWorldPosition(new THREE.Vector3());
  if (egoView) return;
  const off = camera.position.clone().sub(orbit.target);
  const dist = isHandBone(b.name) ? 0.45 : Math.min(off.length(), 2.2);
  orbit.target.copy(p);
  camera.position.copy(p).add(off.setLength(dist));
});

// ------------------------------------------------------------------ Gelenk-Regler
const AXES = ['x', 'y', 'z'];
let sliderEditing = false;
function buildSliders() {
  const box = $('sliders');
  $('jointName').textContent = selected ? boneLabel(selected.name) : '–';
  $('btnResetBone').disabled = !selected;
  if (!selected) { box.innerHTML = '<p class="muted" style="margin:0">Kein Gelenk gewählt.</p>'; return; }
  box.innerHTML = AXES.map((a) => `
    <div class="slider"><b>${a.toUpperCase()}</b>
      <input type="range" min="-180" max="180" step="1" data-a="${a}">
      <input type="number" min="-180" max="180" step="1" data-a="${a}">
    </div>`).join('');
  box.querySelectorAll('input').forEach((inp) => {
    inp.addEventListener('input', () => {
      if (!sliderEditing) { pushUndo(); sliderEditing = true; }
      selected.rotation[inp.dataset.a] = THREE.MathUtils.degToRad(+inp.value || 0);
      man.root.updateMatrixWorld(true);
      updateSliders(inp);
    });
    inp.addEventListener('change', () => { sliderEditing = false; onPoseChanged(); });
  });
  updateSliders();
}
function updateSliders(except) {
  if (!selected) return;
  $('sliders').querySelectorAll('input').forEach((inp) => {
    if (inp === except) return;
    inp.value = Math.round(THREE.MathUtils.radToDeg(selected.rotation[inp.dataset.a]));
  });
}

// ------------------------------------------------------------------ Hände
document.querySelectorAll('.hand-row').forEach((row) => {
  const side = row.dataset.side;
  const sel = row.querySelector('select');
  const rng = row.querySelector('input');
  sel.innerHTML = '<option value="">Vorlage …</option>' +
    Object.entries(HAND_PRESETS).map(([k, p]) => `<option value="${k}">${p.label}</option>`).join('');
  sel.onchange = () => {
    if (!sel.value) return;
    poseAction(() => man.applyHandPreset(side, sel.value));
    sel.value = '';
  };
  let editing = false;
  rng.addEventListener('input', () => {
    if (!editing) { pushUndo(); editing = true; }
    man.setHandCurl(side, rng.value / 100);
    updateSliders();
  });
  rng.addEventListener('change', () => { editing = false; onPoseChanged(); });
});
function updateHandSliders() {
  document.querySelectorAll('.hand-row').forEach((row) => {
    const r = row.querySelector('input');
    if (document.activeElement !== r) r.value = Math.round(man.getHandCurl(row.dataset.side) * 100);
  });
}

// ------------------------------------------------------------------ Undo
const undoStack = [];
const redoStack = [];
function pushUndo() {
  undoStack.push(JSON.stringify(man.getPose()));
  if (undoStack.length > 150) undoStack.shift();
  redoStack.length = 0;
  updUndo();
}
function updUndo() {
  $('btnUndo').disabled = !undoStack.length;
  $('btnRedo').disabled = !redoStack.length;
}
function undo() {
  if (!undoStack.length) return;
  redoStack.push(JSON.stringify(man.getPose()));
  man.setPose(JSON.parse(undoStack.pop()));
  onPoseChanged();
}
function redo() {
  if (!redoStack.length) return;
  undoStack.push(JSON.stringify(man.getPose()));
  man.setPose(JSON.parse(redoStack.pop()));
  onPoseChanged();
}

let dirty = false;
function onPoseChanged() {
  updateSliders();
  updateHandSliders();
  updUndo();
  const cur = currentPkg();
  dirty = !!cur && JSON.stringify(cur.pose) !== JSON.stringify(man.getPose());
  $('btnUpdatePkg').classList.toggle('primary', dirty);
}
function poseAction(fn) { pushUndo(); fn(); onPoseChanged(); }

// ------------------------------------------------------------------ Pakete
let currentId = null;
const S = () => sync.scene;
const currentPkg = () => S()?.packages.find((p) => p.id === currentId) || null;

function renderAll(force = true) {
  if (currentId && !currentPkg()) currentId = null;
  $('sceneName').textContent = S().name;
  document.title = `${S().name} – Pose-Editor`;
  if (document.activeElement !== $('fps')) $('fps').value = S().fps || 24;
  renderStrip();
  fillPkgPanel(force);
}

function renderStrip() {
  const strip = $('strip');
  const pk = S().packages;
  strip.innerHTML = pk.map((p, i) => {
    const drawn = VIEWS.some((v) => sync.hasDrawing(p.id, v.key));
    return `<div class="card ${p.id === currentId ? 'sel' : ''}" data-id="${p.id}" title="${esc(p.note)}">
      <div class="imgs"><img data-r="${p.id}" alt="" draggable="false"><img data-d="${p.id}" alt="" draggable="false" hidden></div>
      <span class="n">${i + 1}</span>${drawn ? '<span class="pen">✎</span>' : ''}
      <div class="t">${esc(p.name)} · ${p.frames}f</div>
    </div>`;
  }).join('') + '<div class="card add" id="addCard" title="Aktuelle Pose als neues Paket">+</div>';
  for (const p of pk) {
    renderURL(p.pose, FP ? 'ego' : 'front', 256, S()).then((u) => { const im = strip.querySelector(`[data-r="${p.id}"]`); if (im) im.src = u; });
    sync.drawingURL(p.id, FP ? 'ego' : 'front').then((u) => {
      const im = strip.querySelector(`[data-d="${p.id}"]`);
      if (im && u) { im.src = u; im.hidden = false; }
    }).catch(() => {});
  }
  strip.querySelectorAll('.card[data-id]').forEach((el) => el.addEventListener('click', () => openPkg(el.dataset.id)));
  $('addCard').addEventListener('click', newPkg);
  const idx = pk.findIndex((p) => p.id === currentId);
  $('btnLeft').disabled = idx <= 0;
  $('btnRight').disabled = idx < 0 || idx >= pk.length - 1;
  $('pkgCount').textContent = `${pk.length} Pakete`;
  strip.querySelector('.card.sel')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
}

function fillPkgPanel(force = true) {
  const p = currentPkg();
  ['pkgName', 'pkgFrames', 'pkgNote', 'btnUpdatePkg', 'btnDupPkg', 'btnDelPkg'].forEach((f) => { $(f).disabled = !p; });
  $('pkgTitle').textContent = p ? `#${S().packages.indexOf(p) + 1}` : '– keins gewählt –';
  if (!p) { $('pkgName').value = ''; $('pkgNote').value = ''; onPoseChanged(); return; }
  const set = (id, val) => { if (force || document.activeElement !== $(id)) $(id).value = val; };
  set('pkgName', p.name);
  set('pkgFrames', p.frames);
  set('pkgNote', p.note || '');
  onPoseChanged();
}

function openPkg(id) {
  if (playing) stopPlay();
  const p = S().packages.find((x) => x.id === id);
  if (!p) return;
  if (p.pose) { pushUndo(); man.setPose(p.pose); }
  currentId = id;
  renderStrip();
  fillPkgPanel();
}

function newPkg() {
  if (playing) stopPlay();
  const pkg = {
    id: uid(),
    name: `Paket ${S().packages.length + 1}`,
    note: '',
    frames: S().defaultFrames || 12,
    pose: man.getPose(),
  };
  const after = currentId;
  sync.change((s) => {
    const i = s.packages.findIndex((p) => p.id === after);
    s.packages.splice(i < 0 ? s.packages.length : i + 1, 0, pkg);
    return s;
  }, { message: `Paket „${pkg.name}“ angelegt` });
  currentId = pkg.id;
  renderAll();
  toast(`„${pkg.name}“ gespeichert`);
}

function patchPkg(id, patch, message = 'Paket geändert') {
  sync.change((s) => {
    const p = s.packages.find((x) => x.id === id);
    if (p) Object.assign(p, patch);
    return s;
  }, { message });
  renderAll(false);
}

function updatePkg() {
  const p = currentPkg();
  if (!p) return;
  if (VIEWS.some((v) => sync.hasDrawing(p.id, v.key)) &&
      !confirm('Dieses Paket hat Zeichnungen. Sie bleiben erhalten, passen aber evtl. nicht mehr zur neuen Pose. Trotzdem übernehmen?')) return;
  patchPkg(p.id, { pose: man.getPose() }, 'Pose aktualisiert');
  toast('Pose im Paket aktualisiert');
}

function movePkg(dir) {
  const id = currentId;
  sync.change((s) => {
    const i = s.packages.findIndex((p) => p.id === id);
    const j = i + dir;
    if (i >= 0 && j >= 0 && j < s.packages.length) [s.packages[i], s.packages[j]] = [s.packages[j], s.packages[i]];
    return s;
  }, { message: 'Reihenfolge geändert' });
  renderAll();
}

function dupPkg() {
  const src = currentPkg();
  if (!src) return;
  const copy = { ...structuredClone(src), id: uid(), name: src.name + ' Kopie' };
  sync.change((s) => {
    const i = s.packages.findIndex((p) => p.id === src.id);
    s.packages.splice(i < 0 ? s.packages.length : i + 1, 0, copy);
    return s;
  }, { message: 'Paket dupliziert' });
  currentId = copy.id;
  renderAll();
}

function delPkg() {
  const p = currentPkg();
  if (!p || !confirm(`„${p.name}“ inkl. Zeichnungen löschen?`)) return;
  sync.change((s) => { s.packages = s.packages.filter((x) => x.id !== p.id); return s; }, {
    files: VIEWS.map((v) => ({ pkgId: p.id, view: v.key, blob: null })),
    message: `Paket „${p.name}“ gelöscht`,
  });
  currentId = null;
  renderAll();
}

function renameScene() {
  const n = prompt('Name der Szene:', S().name);
  if (!n || n.trim() === S().name) return;
  sync.change((s) => { s.name = n.trim(); return s; }, { message: 'Szene umbenannt' });
  renderAll(false);
}

sync.addEventListener('change', (e) => { if (!e.detail.local) renderAll(false); });

// ------------------------------------------------------------------ Vorschau + Export
let playing = false;
let mixer = null;
let poseBeforePlay = null;
const clock = new THREE.Clock();

function startPlay() {
  if (!S().packages.some((p) => p.pose)) return toast('Noch keine Pakete');
  poseBeforePlay = man.getPose();
  select(null);
  mixer = new THREE.AnimationMixer(man.root);
  mixer.clipAction(buildClip(man, S().packages, S().fps || 24)).play();
  playing = true;
  clock.getDelta();
  $('btnPlay').textContent = '■ Stopp';
}
function stopPlay() {
  if (!playing) return;
  mixer.stopAllAction();
  mixer.uncacheRoot(man.root);
  mixer = null;
  playing = false;
  man.setPose(poseBeforePlay);
  $('btnPlay').textContent = '▶ Vorschau abspielen';
}

// Export-Dialog: Angaben werden in der Szene gemerkt
const expDlg = $('expDlg');
function readMeta() {
  return { category: $('exCat').value.trim(), action: $('exAct').value.trim(), view: $('exView').value,
           loop: $('exLoop').value === '1', purpose: $('exPurpose').value.trim() };
}
const updExName = () => { $('exName').textContent = exportFileName(readMeta()); };
['exCat', 'exAct', 'exView', 'exLoop', 'exPurpose'].forEach((id) => $(id).addEventListener('input', updExName));
function doExportGLB() {
  if (!S().packages.length) return toast('Noch keine Pakete zum Exportieren');
  const m = exportMeta(S());
  $('exCat').value = m.category; $('exAct').value = m.action; $('exView').value = m.view;
  $('exLoop').value = m.loop ? '1' : '0'; $('exPurpose').value = m.purpose;
  $('exInfo').textContent = '';
  updExName();
  expDlg.showModal();
}
$('exGo').onclick = async () => {
  const meta = readMeta();
  sync.change((s) => { s.export = meta; return s; }, { message: 'Export-Angaben' });
  try {
    const { buffer, filename, info } = await exportUnrealGLB(S(), meta);
    download(new Blob([buffer], { type: 'model/gltf-binary' }), filename);
    $('exInfo').textContent = `${filename}: ${info.keys} Schlüssel, ${info.duration.toFixed(2)} s, ${info.tracks} Spuren`;
    toast(`${filename} exportiert`);
    setTimeout(() => expDlg.close(), 900);
  } catch (e) { $('exInfo').textContent = 'Fehler: ' + e.message; }
};

async function doExportZip() {
  const b = $('btnZip');
  b.disabled = true;
  try {
    await sync.idle();
    const zip = await exportSceneZip(sync, (t) => { b.textContent = t + ' …'; });
    download(zip, `${safeName(S().name)}.zip`);
  } catch (e) { toast('Export-Fehler: ' + e.message, 4000); }
  b.textContent = 'Alles als ZIP';
  b.disabled = false;
}

// ------------------------------------------------------------------ UI-Verdrahtung
$('modeRotate').onclick = () => setMode('rotate');
$('modeMove').onclick = () => setMode('translate');
$('btnSpace').onclick = () => {
  tc.setSpace(tc.space === 'local' ? 'world' : 'local');
  $('btnSpace').textContent = `Achsen: ${tc.space === 'local' ? 'lokal' : 'global'}`;
};
$('btnUndo').onclick = undo;
$('btnRedo').onclick = redo;
$('btnResetBone').onclick = () => selected && poseAction(() => man.resetBone(selected.name));
$('btnAPose').onclick = () => poseAction(man.setDefaultPose);
if (FP) $('btnAPose').textContent = 'Grundpose';
$('btnEgo').hidden = !FP;
$('btnFrame').hidden = !FP;
$('btnFrame').onclick = () => { vp.classList.toggle('frame'); $('btnFrame').classList.toggle('active', vp.classList.contains('frame')); };
$('btnEgo').onclick = () => setEgoView(!egoView);
$('btnEgoReset').onclick = resetLook;
$('kindBadge').textContent = KIND_LABEL[KIND];
$('btnTPose').onclick = () => poseAction(man.setTPose);

// Anderes Skelett als das Projekt-Skelett? → Umstellen anbieten
store.projectSkeleton().then((proj) => {
  const cur = S().skeleton;
  if (!cur || proj.id === cur.id) return;
  const b = document.createElement('div');
  b.className = 'banner';
  b.innerHTML = `Diese Szene nutzt „${esc(cur.name)}“, das Projekt „${esc(proj.name)}“. <button>Umstellen</button> <button title="Ausblenden">✕</button>`;
  const [go, close] = b.querySelectorAll('button');
  close.onclick = () => b.remove();
  go.onclick = async () => {
    if (!confirm(`Alle Posen dieser Szene auf „${proj.name}“ umrechnen? Die Zeichnungen bleiben, können aber leicht verrutschen, wenn die Proportionen anders sind.`)) return;
    const { convertScene } = await import('./retarget.js');
    sync.change((s) => (s.skeleton?.id === proj.id ? s : convertScene(s, proj)), { message: 'Skelett umgestellt' });
    await sync.idle();
    location.reload();
  };
  $('viewport').appendChild(b);
}).catch(() => {});
$('btnMirror').onclick = () => poseAction(() => man.mirror('swap'));
$('btnLtoR').onclick = () => poseAction(() => man.mirror('LtoR'));
$('btnRtoL').onclick = () => poseAction(() => man.mirror('RtoL'));
$('btnNewPkg').onclick = newPkg;
$('btnUpdatePkg').onclick = updatePkg;
$('btnDupPkg').onclick = dupPkg;
$('btnDelPkg').onclick = delPkg;
$('btnLeft').onclick = () => movePkg(-1);
$('btnRight').onclick = () => movePkg(1);
$('pkgName').onchange = (e) => patchPkg(currentId, { name: e.target.value });
$('pkgFrames').onchange = (e) => patchPkg(currentId, { frames: Math.max(1, +e.target.value || 1) });
$('pkgNote').onchange = (e) => patchPkg(currentId, { note: e.target.value });
$('fps').onchange = (e) => {
  const fps = Math.max(1, Math.min(120, +e.target.value || 24));
  sync.change((s) => { s.fps = fps; return s; }, { message: 'FPS geändert' });
};
$('btnPlay').onclick = () => (playing ? stopPlay() : startPlay());
$('btnGLB').onclick = doExportGLB;
$('btnZip').onclick = doExportZip;
$('sceneName').onclick = renameScene;

window.addEventListener('keydown', (e) => {
  if (e.target.closest('input, textarea, select')) return;
  const k = e.key.toLowerCase();
  if ((e.ctrlKey || e.metaKey) && k === 'z') { e.preventDefault(); e.shiftKey ? redo() : undo(); return; }
  if ((e.ctrlKey || e.metaKey) && k === 'y') { e.preventDefault(); redo(); return; }
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  if (k === 'e') setMode('rotate');
  else if (k === 'w') setMode('translate');
  else if (k === 'q') $('btnSpace').click();
  else if (k === 'escape') select(null);
  else if (k === 'n') newPkg();
  else if (k === 'v' && FP) setEgoView(!egoView);
  else if (k === ' ' && !e.target.closest('button')) { e.preventDefault(); $('btnPlay').click(); }
});
window.addEventListener('beforeunload', (e) => {
  if (sync.queue.length) { e.preventDefault(); e.returnValue = ''; }
});

// ------------------------------------------------------------------ Loop
renderer.setAnimationLoop(() => {
  const dt = clock.getDelta();
  if (playing && mixer) mixer.update(dt);
  tcHelper.visible = !!tc.object;
  if (egoView) {
    updateEgoCam(egoMainCams, man);
    applyLook(egoMainCams);
    scene.background = BG_VIEW;
    renderEgo(renderer, egoParts, egoMainCams);
  } else {
    orbit.update();
    scene.background = BG_EDIT;
    camera.updateMatrixWorld();
    lightFor(keyLight, camera);
    renderer.render(scene, camera);
  }
  renderOrtho();
});

buildSliders();
updUndo();
updateHandSliders();
renderAll();
sync.startPolling();

// für Tests/Debugging
window.__app = { man, sync, select, setEgoView, camera: () => camera };
