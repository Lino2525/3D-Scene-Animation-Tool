import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { TransformControls } from 'three/addons/controls/TransformControls.js';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import { createMannequin, BONE_LABELS } from './mannequin.js';
import { api, VIEWS, viewUrl, toast, esc } from './api.js';

const $ = (id) => document.getElementById(id);
const CAPTURE_SIZE = 1024;
const ORTHO_H = 2.4;      // sichtbare Höhe der 4 Ansichten in Metern
const CENTER_Y = 0.98;
const COL_SEL = new THREE.Color(0xff8a3d);
const COL_HOVER = new THREE.Color(0x9cc8ff);
const BG_EDIT = new THREE.Color(0x2b2e33);
const BG_VIEW = new THREE.Color(0xffffff);

// ------------------------------------------------------------------ Szene
const scene = new THREE.Scene();
scene.background = BG_EDIT;
scene.add(new THREE.HemisphereLight(0xffffff, 0x777777, 1.7));
const keyLight = new THREE.DirectionalLight(0xffffff, 2.0);
keyLight.target.position.set(0, 1, 0);
scene.add(keyLight, keyLight.target);
const grid = new THREE.GridHelper(4, 16, 0x8a8a8a, 0x5a5a5a);
scene.add(grid);

const man = createMannequin();
scene.add(man.root);
man.setAPose();

// ------------------------------------------------------------------ Haupt-Viewport
const vp = $('viewport');
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
vp.prepend(renderer.domElement);

const camera = new THREE.PerspectiveCamera(38, 1, 0.05, 100);
camera.position.set(1.8, 1.55, 3.3);
const orbit = new OrbitControls(camera, renderer.domElement);
orbit.target.set(0, 0.95, 0);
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
});
tc.addEventListener('objectChange', () => { man.root.updateMatrixWorld(true); updateSliders(); });

new ResizeObserver(() => {
  const w = vp.clientWidth, h = vp.clientHeight;
  renderer.setSize(w, h);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
}).observe(vp);

// ------------------------------------------------------------------ 4 Ansichten
function makeOrtho(x, z) {
  const c = new THREE.OrthographicCamera(-ORTHO_H / 2, ORTHO_H / 2, ORTHO_H / 2, -ORTHO_H / 2, 0.1, 50);
  c.position.set(x, CENTER_Y, z);
  c.lookAt(0, CENTER_Y, 0);
  c.updateMatrixWorld();
  return c;
}
// Figur schaut nach +Z, ihre linke Seite ist +X
const orthoCams = {
  front: makeOrtho(0, 10),
  back: makeOrtho(0, -10),
  left: makeOrtho(10, 0),
  right: makeOrtho(-10, 0),
};

const orthoCanvas = $('orthoCanvas');
const orthoRenderer = new THREE.WebGLRenderer({ canvas: orthoCanvas, antialias: true });
orthoRenderer.setPixelRatio(Math.min(devicePixelRatio, 2));
orthoRenderer.setScissorTest(true);
new ResizeObserver(() => orthoRenderer.setSize(orthoCanvas.clientWidth, orthoCanvas.clientWidth, false)).observe(orthoCanvas);

const captureRenderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
captureRenderer.setPixelRatio(1);
captureRenderer.setSize(CAPTURE_SIZE, CAPTURE_SIZE, false);

const _right = new THREE.Vector3();
function lightFor(cam) {
  _right.setFromMatrixColumn(cam.matrixWorld, 0);
  keyLight.position.copy(cam.position).normalize().multiplyScalar(5)
    .addScaledVector(_right, 1.8).add(new THREE.Vector3(0, 3.5, 0));
}

function renderOrtho() {
  const s = orthoRenderer.getSize(new THREE.Vector2());
  const h = s.x / 2;
  const layout = { front: [0, h], back: [h, h], left: [0, 0], right: [h, 0] };
  tcHelper.visible = false;
  scene.background = BG_VIEW;
  for (const v of VIEWS) {
    const [x, y] = layout[v.key];
    orthoRenderer.setViewport(x, y, h, h);
    orthoRenderer.setScissor(x, y, h, h);
    lightFor(orthoCams[v.key]);
    orthoRenderer.render(scene, orthoCams[v.key]);
  }
  scene.background = BG_EDIT;
  tcHelper.visible = !!tc.object;
}

function captureViews() {
  man.setHighlights({});
  tcHelper.visible = false;
  scene.background = BG_VIEW;
  const out = {};
  for (const v of VIEWS) {
    lightFor(orthoCams[v.key]);
    captureRenderer.render(scene, orthoCams[v.key]);
    out[v.key] = captureRenderer.domElement.toDataURL('image/png');
  }
  scene.background = BG_EDIT;
  tcHelper.visible = !!tc.object;
  refreshHighlights();
  return out;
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
  const hits = raycaster.intersectObject(man.mesh, false);
  return hits.length ? man.boneFromHit(hits[0]) : null;
}

function select(bone) {
  selected = bone;
  if (bone) {
    if (mode === 'translate' && bone.name !== 'Hips') setMode('rotate');
    tc.attach(bone);
  } else {
    tc.detach();
  }
  $('selName').textContent = bone ? BONE_LABELS[bone.name] || bone.name : 'Klicke auf ein Körperteil';
  refreshHighlights();
  buildSliders();
}

function setMode(m) {
  mode = m;
  if (m === 'translate' && selected?.name !== 'Hips') {
    selected = man.bones.Hips;
    tc.attach(selected);
    $('selName').textContent = BONE_LABELS.Hips;
    refreshHighlights();
    buildSliders();
  }
  tc.setMode(m);
  $('modeRotate').classList.toggle('active', m === 'rotate');
  $('modeMove').classList.toggle('active', m === 'translate');
}

let down = null;
const cv = renderer.domElement;
cv.addEventListener('pointerdown', (e) => {
  down = { x: e.clientX, y: e.clientY, onGizmo: tc.axis !== null, button: e.button };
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

// ------------------------------------------------------------------ Gelenk-Regler
const AXES = ['x', 'y', 'z'];
let sliderEditing = false;
function buildSliders() {
  const box = $('sliders');
  $('jointName').textContent = selected ? BONE_LABELS[selected.name] || selected.name : '–';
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
  updUndo();
  const cur = currentPkg();
  dirty = !!cur && JSON.stringify(cur.pose) !== JSON.stringify(man.getPose());
  $('btnUpdatePkg').classList.toggle('primary', dirty);
}
function poseAction(fn) { pushUndo(); fn(); onPoseChanged(); }

// ------------------------------------------------------------------ Pakete
let project = { settings: { fps: 24, defaultFrames: 12 }, packages: [] };
let currentId = null;
let lastSig = '';
const currentPkg = () => project.packages.find((p) => p.id === currentId) || null;

async function loadProject() {
  project = await api.project();
  lastSig = JSON.stringify(project);
  $('fps').value = project.settings.fps;
  if (currentId && !currentPkg()) currentId = null;
  renderStrip();
  fillPkgPanel();
}

function renderStrip() {
  const strip = $('strip');
  strip.innerHTML = project.packages.map((p, i) => {
    const drawn = Object.values(p.drawings || {}).some(Boolean);
    return `<div class="card ${p.id === currentId ? 'sel' : ''}" data-id="${p.id}" title="${esc(p.note)}">
      <img src="${viewUrl(p, 'front')}" alt="" draggable="false">
      <span class="n">${i + 1}</span>${drawn ? '<span class="pen">✎</span>' : ''}
      <div class="t">${esc(p.name)} · ${p.frames}f</div>
    </div>`;
  }).join('') + '<div class="card add" id="addCard" title="Aktuelle Pose als neues Paket">+</div>';
  strip.querySelectorAll('.card[data-id]').forEach((el) => el.addEventListener('click', () => openPkg(el.dataset.id)));
  $('addCard').addEventListener('click', newPkg);
  const idx = project.packages.findIndex((p) => p.id === currentId);
  $('btnLeft').disabled = idx <= 0;
  $('btnRight').disabled = idx < 0 || idx >= project.packages.length - 1;
  $('pkgCount').textContent = `${project.packages.length} Pakete`;
  strip.querySelector('.card.sel')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
}

function fillPkgPanel(force = true) {
  const p = currentPkg();
  const fields = ['pkgName', 'pkgFrames', 'pkgNote', 'btnUpdatePkg', 'btnDupPkg', 'btnDelPkg'];
  fields.forEach((f) => { $(f).disabled = !p; });
  $('pkgTitle').textContent = p ? `#${project.packages.indexOf(p) + 1}` : '– keins gewählt –';
  if (!p) { $('pkgName').value = ''; $('pkgNote').value = ''; return; }
  const set = (id, val) => { if (force || document.activeElement !== $(id)) $(id).value = val; };
  set('pkgName', p.name);
  set('pkgFrames', p.frames);
  set('pkgNote', p.note || '');
  onPoseChanged();
}

function openPkg(id) {
  if (playing) stopPlay();
  const p = project.packages.find((x) => x.id === id);
  if (!p) return;
  if (p.pose) {
    pushUndo();
    man.setPose(p.pose);
  }
  currentId = id;
  renderStrip();
  fillPkgPanel();
  updateSliders();
}

async function newPkg() {
  if (playing) stopPlay();
  try {
    const pkg = await api.create({
      pose: man.getPose(),
      renders: captureViews(),
      after: currentId,
      frames: project.settings.defaultFrames,
    });
    currentId = pkg.id;
    await loadProject();
    toast(`„${pkg.name}“ gespeichert`);
  } catch (e) { toast('Fehler: ' + e.message, 4000); }
}

async function updatePkg() {
  const p = currentPkg();
  if (!p) return;
  if (Object.values(p.drawings || {}).some(Boolean) &&
      !confirm('Dieses Paket hat Zeichnungen. Sie bleiben erhalten, passen aber evtl. nicht mehr zur neuen Pose. Trotzdem übernehmen?')) return;
  await api.update(p.id, { pose: man.getPose(), renders: captureViews() });
  await loadProject();
  toast('Pose im Paket aktualisiert');
}

async function patchPkg(field, value) {
  const p = currentPkg();
  if (!p) return;
  await api.update(p.id, { [field]: value });
  await loadProject();
}

async function movePkg(dir) {
  const ids = project.packages.map((p) => p.id);
  const i = ids.indexOf(currentId);
  const j = i + dir;
  if (i < 0 || j < 0 || j >= ids.length) return;
  [ids[i], ids[j]] = [ids[j], ids[i]];
  await api.order(ids);
  await loadProject();
}

// Andere Geräte (iPad) ändern Zeichnungen → regelmäßig nachladen
setInterval(async () => {
  if (document.hidden) return;
  try {
    const p = await api.project();
    const sig = JSON.stringify(p);
    if (sig !== lastSig) {
      lastSig = sig;
      project = p;
      if (currentId && !currentPkg()) currentId = null;
      renderStrip();
      fillPkgPanel(false);
    }
  } catch { /* Server kurz weg */ }
}, 4000);

// ------------------------------------------------------------------ Animation (Vorschau + GLB)
function buildClip(forExport = false) {
  const pk = project.packages.filter((p) => p.pose);
  const fps = project.settings.fps || 24;
  const times = [];
  let t = 0;
  for (const p of pk) { times.push(t); t += (p.frames || 12) / fps; }
  const tracks = [];
  for (const b of man.boneList) {
    const vals = [];
    let prev = null;
    for (const p of pk) {
      const q = (p.pose.bones?.[b.name] || [0, 0, 0, 1]).slice();
      // kürzesten Weg erzwingen, damit Blender/Unreal nicht "falsch herum" drehen
      if (prev && prev[0] * q[0] + prev[1] * q[1] + prev[2] * q[2] + prev[3] * q[3] < 0) q.forEach((v, k) => { q[k] = -v; });
      vals.push(...q);
      prev = q;
    }
    tracks.push(new THREE.QuaternionKeyframeTrack(`${b.name}.quaternion`, times, vals));
  }
  const hips = [];
  for (const p of pk) hips.push(...(p.pose.hips || man.rest.Hips.toArray()));
  tracks.push(new THREE.VectorKeyframeTrack('Hips.position', times, hips));
  const duration = forExport ? times[times.length - 1] || 0 : t;
  return new THREE.AnimationClip('Animation', duration, tracks);
}

let playing = false;
let mixer = null;
let poseBeforePlay = null;
const clock = new THREE.Clock();

function startPlay() {
  if (!project.packages.some((p) => p.pose)) return toast('Noch keine Pakete');
  poseBeforePlay = man.getPose();
  select(null);
  mixer = new THREE.AnimationMixer(man.root);
  mixer.clipAction(buildClip()).play();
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

async function exportGLB() {
  if (!project.packages.some((p) => p.pose)) return toast('Noch keine Pakete zum Exportieren');
  stopPlay();
  const saved = man.getPose();
  const selBefore = selected;
  select(null);
  man.setHighlights({});
  man.setRestPose();
  try {
    const glb = await new GLTFExporter().parseAsync(man.root, { binary: true, animations: [buildClip(true)] });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([glb], { type: 'model/gltf-binary' }));
    a.download = 'animation.glb';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    toast('animation.glb exportiert');
  } catch (e) {
    toast('Export-Fehler: ' + e.message, 4000);
  } finally {
    man.setPose(saved);
    select(selBefore);
  }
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
$('btnAPose').onclick = () => poseAction(man.setAPose);
$('btnTPose').onclick = () => poseAction(man.setRestPose);
$('btnMirror').onclick = () => poseAction(() => man.mirror('swap'));
$('btnLtoR').onclick = () => poseAction(() => man.mirror('LtoR'));
$('btnRtoL').onclick = () => poseAction(() => man.mirror('RtoL'));
$('btnNewPkg').onclick = newPkg;
$('btnUpdatePkg').onclick = updatePkg;
$('btnDupPkg').onclick = async () => { const p = await api.duplicate(currentId); currentId = p.id; await loadProject(); };
$('btnDelPkg').onclick = async () => {
  const p = currentPkg();
  if (!p || !confirm(`„${p.name}“ inkl. Zeichnungen löschen?`)) return;
  await api.remove(p.id);
  currentId = null;
  await loadProject();
};
$('btnLeft').onclick = () => movePkg(-1);
$('btnRight').onclick = () => movePkg(1);
$('pkgName').onchange = (e) => patchPkg('name', e.target.value);
$('pkgFrames').onchange = (e) => patchPkg('frames', Math.max(1, +e.target.value || 1));
$('pkgNote').onchange = (e) => patchPkg('note', e.target.value);
$('fps').onchange = async (e) => { project.settings = await api.settings({ fps: Math.max(1, +e.target.value || 24) }); };
$('btnPlay').onclick = () => (playing ? stopPlay() : startPlay());
$('btnGLB').onclick = exportGLB;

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
  else if (k === ' ' && !e.target.closest('button')) { e.preventDefault(); $('btnPlay').click(); }
});

// ------------------------------------------------------------------ Loop
renderer.setAnimationLoop(() => {
  const dt = clock.getDelta();
  if (playing && mixer) mixer.update(dt);
  orbit.update();
  tcHelper.visible = !!tc.object;
  camera.updateMatrixWorld();
  lightFor(camera);
  renderer.render(scene, camera);
  renderOrtho();
});

buildSliders();
updUndo();
loadProject().catch((e) => toast('Server nicht erreichbar: ' + e.message, 5000));

// für Tests/Debugging
window.__app = { man, captureViews, buildClip, exportGLB, select, project: () => project };
