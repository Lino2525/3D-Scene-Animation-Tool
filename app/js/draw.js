import { viewsFor, sceneKind, $, toast, esc, param, bindStatus, loadImage } from './common.js';
import { requireStore, SceneSync } from './store.js';
import { renderURL, framing } from './views.js';
import { createRig } from './skeleton.js';
import { ensureReferenceMesh } from './reference.js';
import { Vector3 } from 'three';

const VW = () => viewsFor(sync.scene);

const SIZE = 1024;
// Ego-Ansicht im Spiel-Format 16:9, alle anderen quadratisch
const dims = (v) => (v === 'ego' ? [1024, 576] : [SIZE, SIZE]);
const COLORS = ['#e53935', '#1e88e5', '#43a047', '#fb8c00', '#8e24aa', '#222222'];
const UNDO_LIMIT = 15;

const sceneId = param('scene');
if (!sceneId) location.href = 'index.html';
const store = requireStore();
const sync = new SceneSync(store, sceneId);
document.querySelectorAll('[data-nav]').forEach((a) => { a.href = `${a.dataset.nav}?scene=${sceneId}`; });
bindStatus(sync, $('saveState'));
// GitHub: seltener speichern (jede Speicherung = ein Commit)
const SAVE_DELAY = store.backend.kind === 'github' ? 4000 : 1200;

let pkgIdx = 0;
let view = param('view') || 'all';
let tool = 'pen';
let color = COLORS[0];
let onion = false;
let penOnly = localStorage.getItem('penOnly') !== '0';
let penSeen = false;
let mirror = 'off';                       // 'off' | 'v' (senkrechte Achse) | 'h' (waagerechte Achse)
const axis = { v: 0.5, h: 0.5 }; // Position der Spiegelachse (Anteil der Bildbreite/-höhe)
const axisMoved = { v: false, h: false };

const layers = new Map(); // `${pkgId}:${view}` → Layer
let layer = null;

const pkgs = () => sync.scene?.packages || [];
const pkg = () => pkgs()[pkgIdx] || null;

// ------------------------------------------------------------------ Ebenen
function getLayer(p, v) {
  const key = `${p.id}:${v}`;
  let L = layers.get(key);
  if (!L) {
    const canvas = document.createElement('canvas');
    const [W, H] = dims(v);
    canvas.width = W;
    canvas.height = H;
    L = { key, pkgId: p.id, view: v, canvas, W, H, ctx: canvas.getContext('2d'), undo: [], redo: [],
          dirty: false, empty: true, loadedFrom: undefined, timer: null };
    attachPointer(L);
    layers.set(key, L);
  }
  return L;
}

/** Bild in die Ebene zeichnen; anderes Seitenverhältnis (alte quadratische Ego-Zeichnung) → mittig einpassen */
function drawFit(L, img) {
  const a = img.width / img.height, b = L.W / L.H;
  if (Math.abs(a - b) < 0.01) { L.ctx.drawImage(img, 0, 0, L.W, L.H); return; }
  const w = a > b ? L.W : L.H * a, h = a > b ? L.W / a : L.H;
  L.ctx.drawImage(img, (L.W - w) / 2, (L.H - h) / 2, w, h);
}

/** Lädt die gespeicherte Zeichnung, falls sich der Stand geändert hat und lokal nichts offen ist */
async function ensureLoaded(L) {
  if (L.dirty || sync.local.has(`${L.pkgId}_${L.view}`)) return;
  const src = sync.drawings[`${L.pkgId}_${L.view}`] || null;
  if (L.loadedFrom === src) return;
  const url = await sync.drawingURL(L.pkgId, L.view);
  L.ctx.clearRect(0, 0, L.W, L.H);
  L.empty = true;
  if (url) {
    try {
      drawFit(L, await loadImage(url));
      L.empty = false;
    } catch { /* ignorieren */ }
  }
  L.loadedFrom = src;
}

// ------------------------------------------------------------------ Speichern
function scheduleSave(L) {
  L.dirty = true;
  $('saveState').textContent = 'Ungespeichert …';
  clearTimeout(L.timer);
  L.timer = setTimeout(() => commitLayer(L), SAVE_DELAY);
}

async function commitLayer(L) {
  clearTimeout(L.timer);
  if (!L.dirty) return;
  L.dirty = false;
  const blob = L.empty ? null : await new Promise((r) => L.canvas.toBlob(r, 'image/png'));
  sync.change(null, {
    files: [{ pkgId: L.pkgId, view: L.view, blob }],
    message: `Zeichnung ${L.view}`,
  });
}

async function flushAll() {
  await Promise.all([...layers.values()].filter((L) => L.dirty).map(commitLayer));
}

// Nach dem Speichern merken, von welchem Stand die Ebene stammt (kein Neuladen der eigenen Zeichnung)
sync.addEventListener('change', (e) => {
  if (e.detail.saved) {
    for (const L of layers.values()) {
      if (!L.dirty && !sync.local.has(`${L.pkgId}_${L.view}`)) L.loadedFrom = sync.drawings[`${L.pkgId}_${L.view}`] || null;
    }
  }
  if (e.detail.remote) show();
});

// ------------------------------------------------------------------ Zeichnen
function snapshot(L) {
  L.undo.push(L.ctx.getImageData(0, 0, L.W, L.H));
  if (L.undo.length > UNDO_LIMIT) L.undo.shift();
  L.redo.length = 0;
  updUndo();
}
function updUndo() {
  $('undo').disabled = !layer?.undo.length;
  $('redo').disabled = !layer?.redo.length;
}
function undo() {
  if (!layer?.undo.length) return;
  layer.redo.push(layer.ctx.getImageData(0, 0, layer.W, layer.H));
  layer.ctx.putImageData(layer.undo.pop(), 0, 0);
  layer.empty = false;
  updUndo();
  scheduleSave(layer);
}
function redo() {
  if (!layer?.redo.length) return;
  layer.undo.push(layer.ctx.getImageData(0, 0, layer.W, layer.H));
  layer.ctx.putImageData(layer.redo.pop(), 0, 0);
  layer.empty = false;
  updUndo();
  scheduleSave(layer);
}

function attachPointer(L) {
  const cv = L.canvas;
  let active = null;

  const pos = (e) => {
    const r = cv.getBoundingClientRect();
    return { x: (e.clientX - r.left) * L.W / r.width, y: (e.clientY - r.top) * L.H / r.height,
             p: e.pointerType === 'pen' ? (e.pressure || 0.5) : 0.5, pen: e.pointerType === 'pen' };
  };
  const size = () => +$('size').value;
  const width = (pt) => (tool === 'eraser' ? size() * 4 : size() * (pt.pen ? 0.25 + pt.p * 1.5 : 1));

  const style = (ctx) => {
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.strokeStyle = color;
    ctx.fillStyle = color;
    ctx.globalCompositeOperation = tool === 'eraser' ? 'destination-out' : 'source-over';
  };

  const mir = (pt) => (mirror === 'v' ? { ...pt, x: 2 * axis.v * L.W - pt.x } : mirror === 'h' ? { ...pt, y: 2 * axis.h * L.H - pt.y } : null);
  const dot = (pt) => {
    L.ctx.beginPath();
    L.ctx.arc(pt.x, pt.y, width(pt) / 2, 0, Math.PI * 2);
    L.ctx.fill();
  };
  const curve = (a, c, b, w) => {
    const ctx = L.ctx;
    ctx.lineWidth = w;
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.quadraticCurveTo(c.x, c.y, b.x, b.y);
    ctx.stroke();
  };
  const shapes = (a, b, w) => {
    drawShape(a, b, w);
    if (mirror !== 'off') drawShape(mir(a), mir(b), w);
  };

  const drawShape = (a, b, w) => {
    const ctx = L.ctx;
    style(ctx);
    ctx.lineWidth = w;
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    ctx.stroke();
    if (tool === 'arrow') {
      const ang = Math.atan2(b.y - a.y, b.x - a.x);
      const len = Math.max(22, w * 4.5);
      ctx.beginPath();
      ctx.moveTo(b.x, b.y);
      ctx.lineTo(b.x - len * Math.cos(ang - 0.45), b.y - len * Math.sin(ang - 0.45));
      ctx.lineTo(b.x - len * Math.cos(ang + 0.45), b.y - len * Math.sin(ang + 0.45));
      ctx.closePath();
      ctx.fill();
    }
  };

  cv.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'pen') penSeen = true;
    if (penOnly && penSeen && e.pointerType === 'touch') return;
    if (active !== null || e.button > 0) return;
    e.preventDefault();
    cv.setPointerCapture(e.pointerId);
    snapshot(L);
    clearTimeout(L.timer);
    L.dirty = true;
    const pt = pos(e);
    active = { id: e.pointerId, start: pt, last: pt, lastMid: pt,
               base: tool === 'line' || tool === 'arrow' ? L.ctx.getImageData(0, 0, L.W, L.H) : null };
    if (tool === 'pen' || tool === 'eraser') {
      style(L.ctx);
      dot(pt);
      if (mirror !== 'off') dot(mir(pt));
    }
  });

  cv.addEventListener('pointermove', (e) => {
    if (!active || e.pointerId !== active.id) return;
    e.preventDefault();
    if (tool === 'line' || tool === 'arrow') {
      L.ctx.putImageData(active.base, 0, 0);
      shapes(active.start, pos(e), size() * 1.2);
      return;
    }
    const events = e.getCoalescedEvents ? e.getCoalescedEvents() : [];
    const ctx = L.ctx;
    style(ctx);
    for (const ev of (events.length ? events : [e])) {
      const pt = pos(ev);
      const mid = { x: (active.last.x + pt.x) / 2, y: (active.last.y + pt.y) / 2 };
      curve(active.lastMid, active.last, mid, width(pt));
      if (mirror !== 'off') curve(mir(active.lastMid), mir(active.last), mir(mid), width(pt));
      active.last = pt;
      active.lastMid = mid;
    }
  });

  const end = (e) => {
    if (!active || e.pointerId !== active.id) return;
    if (tool === 'line' || tool === 'arrow') {
      L.ctx.putImageData(active.base, 0, 0);
      shapes(active.start, pos(e), size() * 1.2);
    }
    L.ctx.globalCompositeOperation = 'source-over';
    active = null;
    if (tool !== 'eraser') L.empty = false;
    scheduleSave(L);
  };
  cv.addEventListener('pointerup', end);
  cv.addEventListener('pointercancel', end);
}

// ------------------------------------------------------------------ Darstellung
function fitStage() {
  const wrap = $('wrap');
  const aw = wrap.clientWidth - 20, ah = wrap.clientHeight - 20;
  const s = Math.max(100, Math.min(aw, ah));
  const [W, H] = dims(view);
  const k = Math.max(0.1, Math.min(aw / W, ah / H));
  $('stage').style.width = Math.round(W * k) + 'px';
  $('stage').style.height = Math.round(H * k) + 'px';
  $('overview').style.width = (s - 10) + 'px';
}
new ResizeObserver(fitStage).observe($('wrap'));

function renderTabs() {
  const tabs = [{ key: 'all', label: 'Alle 4' }, ...VW()];
  $('tabs').innerHTML = tabs.map((t) => `<button data-view="${t.key}" class="${t.key === view ? 'active' : ''}">${t.label}</button>`).join('');
  $('tabs').querySelectorAll('button').forEach((b) => b.addEventListener('click', () => setView(b.dataset.view)));
}

function renderPkgSelect() {
  $('pkgSelect').innerHTML = pkgs().map((p, i) => `<option value="${i}">${i + 1} · ${esc(p.name)}</option>`).join('');
  $('pkgSelect').value = String(pkgIdx);
  $('prevPkg').disabled = pkgIdx <= 0;
  $('nextPkg').disabled = pkgIdx >= pkgs().length - 1;
}

let showSeq = 0;
async function show() {
  const seq = ++showSeq;
  if (pkgIdx >= pkgs().length) pkgIdx = Math.max(0, pkgs().length - 1);
  const p = pkg();
  $('sceneName').textContent = sync.scene?.name || '';
  document.title = `${sync.scene?.name || ''} – Zeichnen`;
  renderTabs();
  renderPkgSelect();
  const none = !p;
  $('empty').hidden = !none;
  $('toolbar').style.visibility = !none && view !== 'all' ? 'visible' : 'hidden';
  $('overview').hidden = none || view !== 'all';
  $('stage').hidden = none || view === 'all';
  if (none) return;
  if (document.activeElement !== $('note')) $('note').value = p.note || '';

  if (view === 'all') {
    layer = null;
    $('overview').innerHTML = VW().map((v) =>
      `<figure data-view="${v.key}"><img data-r="${v.key}" alt=""><img data-d="${v.key}" class="ov-draw" alt="" hidden><figcaption>${v.label}${sync.hasDrawing(p.id, v.key) ? ' ✎' : ''}</figcaption></figure>`).join('');
    $('overview').querySelectorAll('figure').forEach((f) => f.addEventListener('click', () => setView(f.dataset.view)));
    fitStage();
    for (const v of VW()) {
      renderURL(p.pose, v.key, undefined, sync.scene).then((u) => { if (seq === showSeq) $('overview').querySelector(`[data-r="${v.key}"]`).src = u; });
      sync.drawingURL(p.id, v.key).then((u) => {
        const im = $('overview').querySelector(`[data-d="${v.key}"]`);
        if (seq === showSeq && u && im) { im.src = u; im.hidden = false; }
      }).catch(() => {});
    }
    return;
  }

  const L = getLayer(p, view);
  $('stageLoading').hidden = false;
  const [renderSrc] = await Promise.all([renderURL(p.pose, view, undefined, sync.scene), ensureLoaded(L).catch(() => {})]);
  if (seq !== showSeq) return; // inzwischen weitergeschaltet
  $('stageLoading').hidden = true;
  if (layer && layer !== L) { layer.undo.length = 0; layer.redo.length = 0; }
  layer = L;
  $('renderImg').src = renderSrc;
  const prev = pkgs()[pkgIdx - 1];
  $('copyPrev').disabled = !prev;
  $('onionImg').hidden = !(onion && prev);
  if (onion && prev) $('onionImg').src = await renderURL(prev.pose, view, undefined, sync.scene);
  const stage = $('stage');
  stage.querySelectorAll('canvas').forEach((c) => c !== L.canvas && c.remove());
  if (!L.canvas.parentNode) stage.appendChild(L.canvas);
  stage.appendChild($('guide'));
  defaultAxis(p, view);
  updateGuide();
  fitStage();
  updUndo();
}

async function setView(v) {
  await flushAll();
  view = v;
  history.replaceState(null, '', `?scene=${sceneId}&pkg=${pkg()?.id || ''}&view=${v}`);
  show();
}

async function setPkg(i) {
  if (i < 0 || i >= pkgs().length) return;
  await flushAll();
  pkgIdx = i;
  history.replaceState(null, '', `?scene=${sceneId}&pkg=${pkg().id}&view=${view}`);
  show();
}

// ------------------------------------------------------------------ UI
$('swatches').innerHTML = COLORS.map((c) => `<button class="swatch ${c === color ? 'active' : ''}" data-c="${c}" style="background:${c}"></button>`).join('');
$('swatches').querySelectorAll('.swatch').forEach((b) => b.addEventListener('click', () => {
  color = b.dataset.c;
  $('swatches').querySelectorAll('.swatch').forEach((x) => x.classList.toggle('active', x === b));
  if (tool === 'eraser') setTool('pen');
}));
function setTool(t) {
  tool = t;
  document.querySelectorAll('[data-tool]').forEach((b) => b.classList.toggle('active', b.dataset.tool === t));
}
document.querySelectorAll('[data-tool]').forEach((b) => b.addEventListener('click', () => setTool(b.dataset.tool)));
$('undo').onclick = undo;
$('redo').onclick = redo;
$('clear').onclick = () => {
  if (!layer || layer.empty) return;
  snapshot(layer);
  layer.ctx.clearRect(0, 0, layer.W, layer.H);
  layer.empty = true;
  scheduleSave(layer);
};
// Zeichnung derselben Ansicht aus dem vorherigen Paket übernehmen
async function copyFromPrev() {
  const prev = pkgs()[pkgIdx - 1];
  if (!layer || !prev) return toast('Es gibt kein vorheriges Paket');
  const L = layer;
  const prevL = layers.get(`${prev.id}:${L.view}`);
  let src = null;
  if (prevL && (prevL.dirty || prevL.loadedFrom !== undefined)) {
    if (!prevL.empty) src = prevL.canvas;          // schon geladen/ungespeichert: direkt nehmen
  } else {
    const url = await sync.drawingURL(prev.id, L.view);
    if (url) src = await loadImage(url);
  }
  const label = VW().find((v) => v.key === L.view).label;
  if (!src) return toast(`In Paket ${pkgIdx} (${label}) ist nichts gezeichnet`, 2500);
  if (!L.empty && !confirm('Hier ist schon etwas gezeichnet. Die Zeichnung aus dem vorherigen Paket wird darübergelegt. Fortfahren?')) return;
  snapshot(L);
  L.ctx.globalCompositeOperation = 'source-over';
  drawFit(L, src);
  L.empty = false;
  scheduleSave(L);
  toast(`Zeichnung aus Paket ${pkgIdx} übernommen (↶ macht es rückgängig)`, 2500);
}
$('copyPrev').onclick = copyFromPrev;

// ------------------------------------------------------------------ Spiegel-Zeichnen
const MIRROR_LABEL = { off: '⇋ Spiegeln: aus', v: '⇋ Spiegeln: ↔', h: '⇋ Spiegeln: ↕' };
// Becken-Position in Weltkoordinaten (Rig aus dem Szenen-Skelett)
let pelvisRig = null;
function pelvisWorld(pose) {
  const def = sync.scene?.skeleton;
  if (!def || !pose?.pelvis) return [0, 0, 0];
  if (pelvisRig?.def !== def) pelvisRig = { def, rig: createRig(def) };
  const { rig } = pelvisRig;
  const pel = rig.bones.pelvis;
  if (!pel) return [0, 0, 0];
  pel.position.fromArray(pose.pelvis);
  rig.root.updateMatrixWorld(true);
  return pel.getWorldPosition(new Vector3()).toArray();
}
// senkrechte Achse standardmäßig durch die Körpermitte (Becken) der aktuellen Ansicht
function defaultAxis(p, v) {
  if (!axisMoved.v) {
    const [hx, , hz] = pelvisWorld(p.pose);
    const off = { front: hx, back: -hx, left: -hz, right: hz }[v] || 0;
    axis.v = v === 'ego' ? 0.5 : 0.5 + off / framing(sceneKind(sync.scene)).H;
  }
}
function updateGuide() {
  const g = $('guide');
  g.hidden = mirror === 'off' || view === 'all';
  g.className = 'guide ' + mirror;
  const pct = (mirror === 'h' ? axis.h : axis.v) * 100;
  g.style.setProperty('--pos', pct + '%');
  $('mirror').textContent = MIRROR_LABEL[mirror];
  $('mirror').classList.toggle('active', mirror !== 'off');
}
$('mirror').onclick = () => {
  mirror = { off: 'v', v: 'h', h: 'off' }[mirror];
  updateGuide();
};
// Achse am Griff verschieben (Doppeltipp auf den Griff = zurück zur Mitte)
{
  const knob = document.querySelector('#guide .gknob');
  let drag = false;
  knob.addEventListener('pointerdown', (e) => { drag = true; knob.setPointerCapture(e.pointerId); e.preventDefault(); e.stopPropagation(); });
  knob.addEventListener('pointermove', (e) => {
    if (!drag) return;
    const r = $('stage').getBoundingClientRect();
    if (mirror === 'h') { axis.h = Math.min(1, Math.max(0, (e.clientY - r.top) / r.height)); axisMoved.h = true; }
    else { axis.v = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)); axisMoved.v = true; }
    updateGuide();
  });
  const stop = () => { drag = false; };
  knob.addEventListener('pointerup', stop);
  knob.addEventListener('pointercancel', stop);
  knob.addEventListener('dblclick', () => {
    axisMoved[mirror === 'h' ? 'h' : 'v'] = false;
    axis.h = 0.5;
    if (pkg()) defaultAxis(pkg(), view);
    updateGuide();
  });
}

$('onion').onclick = () => { onion = !onion; $('onion').classList.toggle('active', onion); show(); };
$('penOnly').classList.toggle('active', penOnly);
$('penOnly').onclick = () => {
  penOnly = !penOnly;
  localStorage.setItem('penOnly', penOnly ? '1' : '0');
  $('penOnly').classList.toggle('active', penOnly);
};
$('prevPkg').onclick = () => setPkg(pkgIdx - 1);
$('nextPkg').onclick = () => setPkg(pkgIdx + 1);
$('pkgSelect').onchange = (e) => setPkg(+e.target.value);
$('note').addEventListener('change', (e) => {
  const p = pkg();
  if (!p) return;
  const note = e.target.value;
  sync.change((s) => { const x = s.packages.find((q) => q.id === p.id); if (x) x.note = note; return s; }, { message: 'Notiz' });
});

window.addEventListener('keydown', (e) => {
  if (e.target.closest('textarea, input, select')) return;
  const k = e.key.toLowerCase();
  if ((e.ctrlKey || e.metaKey) && k === 'z') { e.preventDefault(); e.shiftKey ? redo() : undo(); }
  else if ((e.ctrlKey || e.metaKey) && k === 'y') { e.preventDefault(); redo(); }
  else if (k === 'arrowleft') setPkg(pkgIdx - 1);
  else if (k === 'arrowright') setPkg(pkgIdx + 1);
});

// Beim Verlassen/Wechseln der App sofort speichern
document.addEventListener('visibilitychange', () => { if (document.hidden) flushAll(); });
window.addEventListener('pagehide', () => { flushAll(); });
window.addEventListener('beforeunload', (e) => {
  if (sync.queue.length || [...layers.values()].some((L) => L.dirty)) { flushAll(); e.preventDefault(); e.returnValue = ''; }
});

sync.load().then(async () => {
  await ensureReferenceMesh(store, sync.scene.skeleton);
  const want = param('pkg');
  const i = pkgs().findIndex((p) => p.id === want);
  pkgIdx = i >= 0 ? i : 0;
  show();
  sync.startPolling();
}).catch((e) => toast('Szene konnte nicht geladen werden: ' + e.message, 6000));

window.__draw = { layers, flushAll, sync };
