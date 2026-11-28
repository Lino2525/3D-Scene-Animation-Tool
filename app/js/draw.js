import { api, VIEWS, imgUrl, viewUrl, toast, esc, loadImage } from './api.js';

const $ = (id) => document.getElementById(id);
const SIZE = 1024;
const COLORS = ['#e53935', '#1e88e5', '#43a047', '#fb8c00', '#8e24aa', '#222222'];
const UNDO_LIMIT = 15;

let project = { packages: [] };
let pkgIdx = 0;
let view = new URLSearchParams(location.search).get('view') || 'all';
let tool = 'pen';
let color = COLORS[0];
let onion = false;
let penOnly = localStorage.getItem('penOnly') !== '0';
let penSeen = false;

const layers = new Map(); // `${id}:${view}` → Layer
let layer = null;          // aktive Ebene

const pkg = () => project.packages[pkgIdx] || null;

// ------------------------------------------------------------------ Ebenen
function getLayer(p, v) {
  const key = `${p.id}:${v}`;
  let L = layers.get(key);
  if (!L) {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = SIZE;
    L = { key, pkgId: p.id, view: v, canvas, ctx: canvas.getContext('2d'), undo: [], redo: [],
          dirty: false, empty: true, loadedRev: null, saving: null, timer: null };
    attachPointer(L);
    layers.set(key, L);
  }
  return L;
}

async function ensureLoaded(L, p) {
  const rev = p.drawRev || 0;
  if (L.loadedRev === rev || L.dirty) return;
  L.ctx.clearRect(0, 0, SIZE, SIZE);
  L.empty = true;
  if (p.drawings?.[L.view]) {
    try {
      const img = await loadImage(imgUrl(p, 'drawing', L.view));
      L.ctx.clearRect(0, 0, SIZE, SIZE);
      L.ctx.drawImage(img, 0, 0, SIZE, SIZE);
      L.empty = false;
    } catch { /* keine Zeichnung */ }
  }
  L.loadedRev = rev;
}

// ------------------------------------------------------------------ Speichern
function scheduleSave(L) {
  L.dirty = true;
  setState('Ungespeichert …');
  clearTimeout(L.timer);
  L.timer = setTimeout(() => saveLayer(L), 1200);
}

async function saveLayer(L) {
  clearTimeout(L.timer);
  if (!L.dirty) return;
  if (L.saving) { await L.saving; if (!L.dirty) return; }
  const p = project.packages.find((x) => x.id === L.pkgId);
  if (!p) return;
  L.dirty = false;
  setState('Speichert …');
  L.saving = (async () => {
    try {
      let body = { view: L.view, drawing: null };
      if (!L.empty) {
        const comp = document.createElement('canvas');
        comp.width = comp.height = SIZE;
        const c = comp.getContext('2d');
        c.fillStyle = '#fff';
        c.fillRect(0, 0, SIZE, SIZE);
        try { c.drawImage(await loadImage(imgUrl(p, 'render', L.view)), 0, 0, SIZE, SIZE); } catch { /* ohne Render */ }
        c.drawImage(L.canvas, 0, 0);
        body = { view: L.view, drawing: L.canvas.toDataURL('image/png'), composite: comp.toDataURL('image/png') };
      }
      const updated = await api.drawing(p.id, body);
      Object.assign(p, updated);
      L.loadedRev = updated.drawRev;
      setState(L.dirty ? 'Ungespeichert …' : 'Gespeichert ✓');
    } catch (e) {
      L.dirty = true;
      setState('Fehler beim Speichern');
      toast('Speichern fehlgeschlagen: ' + e.message, 4000);
    } finally {
      L.saving = null;
    }
  })();
  return L.saving;
}

async function flushAll() {
  await Promise.all([...layers.values()].filter((L) => L.dirty || L.saving).map(saveLayer));
}

function setState(t) { $('saveState').textContent = t; }

// ------------------------------------------------------------------ Zeichnen
function snapshot(L) {
  L.undo.push(L.ctx.getImageData(0, 0, SIZE, SIZE));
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
  layer.redo.push(layer.ctx.getImageData(0, 0, SIZE, SIZE));
  layer.ctx.putImageData(layer.undo.pop(), 0, 0);
  layer.empty = false;
  updUndo();
  scheduleSave(layer);
}
function redo() {
  if (!layer?.redo.length) return;
  layer.undo.push(layer.ctx.getImageData(0, 0, SIZE, SIZE));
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
    return { x: (e.clientX - r.left) * SIZE / r.width, y: (e.clientY - r.top) * SIZE / r.height,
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
    const pt = pos(e);
    active = { id: e.pointerId, start: pt, last: pt, lastMid: pt,
               base: tool === 'line' || tool === 'arrow' ? L.ctx.getImageData(0, 0, SIZE, SIZE) : null };
    if (tool === 'pen' || tool === 'eraser') {
      // Punkt für einfachen Tipp
      style(L.ctx);
      L.ctx.beginPath();
      L.ctx.arc(pt.x, pt.y, width(pt) / 2, 0, Math.PI * 2);
      L.ctx.fill();
    }
  });

  cv.addEventListener('pointermove', (e) => {
    if (!active || e.pointerId !== active.id) return;
    e.preventDefault();
    const events = e.getCoalescedEvents ? e.getCoalescedEvents() : [e];
    if (tool === 'line' || tool === 'arrow') {
      L.ctx.putImageData(active.base, 0, 0);
      drawShape(active.start, pos(e), size() * 1.2);
      return;
    }
    const ctx = L.ctx;
    style(ctx);
    for (const ev of (events.length ? events : [e])) {
      const pt = pos(ev);
      const mid = { x: (active.last.x + pt.x) / 2, y: (active.last.y + pt.y) / 2 };
      ctx.lineWidth = width(pt);
      ctx.beginPath();
      ctx.moveTo(active.lastMid.x, active.lastMid.y);
      ctx.quadraticCurveTo(active.last.x, active.last.y, mid.x, mid.y);
      ctx.stroke();
      active.last = pt;
      active.lastMid = mid;
    }
  });

  const end = (e) => {
    if (!active || e.pointerId !== active.id) return;
    if (tool === 'line' || tool === 'arrow') {
      L.ctx.putImageData(active.base, 0, 0);
      drawShape(active.start, pos(e), size() * 1.2);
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
  const s = Math.max(100, Math.min(wrap.clientWidth - 20, wrap.clientHeight - 20));
  $('stage').style.width = $('stage').style.height = s + 'px';
  $('overview').style.width = (s - 10) + 'px';
}
new ResizeObserver(fitStage).observe($('wrap'));

function renderTabs() {
  const tabs = [{ key: 'all', label: 'Alle 4' }, ...VIEWS];
  $('tabs').innerHTML = tabs.map((t) => `<button data-view="${t.key}" class="${t.key === view ? 'active' : ''}">${t.label}</button>`).join('');
  $('tabs').querySelectorAll('button').forEach((b) => b.addEventListener('click', () => setView(b.dataset.view)));
}

function renderPkgSelect() {
  $('pkgSelect').innerHTML = project.packages.map((p, i) => `<option value="${i}">${i + 1} · ${esc(p.name)}</option>`).join('');
  $('pkgSelect').value = String(pkgIdx);
  $('prevPkg').disabled = pkgIdx <= 0;
  $('nextPkg').disabled = pkgIdx >= project.packages.length - 1;
}

async function show() {
  const p = pkg();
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
    $('overview').innerHTML = VIEWS.map((v) =>
      `<figure data-view="${v.key}"><img src="${viewUrl(p, v.key)}" alt=""><figcaption>${v.label}${p.drawings?.[v.key] ? ' ✎' : ''}</figcaption></figure>`).join('');
    $('overview').querySelectorAll('figure').forEach((f) => f.addEventListener('click', () => setView(f.dataset.view)));
    fitStage();
    return;
  }

  const L = getLayer(p, view);
  await ensureLoaded(L, p);
  if (pkg() !== p || view !== L.view) return; // inzwischen weitergeschaltet
  if (layer && layer !== L) { layer.undo.length = 0; layer.redo.length = 0; }
  layer = L;
  $('renderImg').src = imgUrl(p, 'render', view);
  const prev = project.packages[pkgIdx - 1];
  $('onionImg').hidden = !(onion && prev);
  if (onion && prev) $('onionImg').src = imgUrl(prev, 'render', view);
  const stage = $('stage');
  stage.querySelectorAll('canvas').forEach((c) => c !== L.canvas && c.remove());
  if (!L.canvas.parentNode) stage.appendChild(L.canvas);
  fitStage();
  updUndo();
}

async function setView(v) {
  await flushAll();
  view = v;
  history.replaceState(null, '', `?pkg=${pkg()?.id || ''}&view=${v}`);
  show();
}

async function setPkg(i) {
  if (i < 0 || i >= project.packages.length) return;
  await flushAll();
  pkgIdx = i;
  history.replaceState(null, '', `?pkg=${pkg().id}&view=${view}`);
  show();
}

async function refresh(initial = false) {
  const keepId = pkg()?.id || new URLSearchParams(location.search).get('pkg');
  const fresh = await api.project();
  // lokal gespeicherte Revisionen nicht zurückdrehen
  project = fresh;
  const i = project.packages.findIndex((p) => p.id === keepId);
  pkgIdx = i >= 0 ? i : Math.min(pkgIdx, Math.max(0, project.packages.length - 1));
  if (initial) return show();
  // nur neu zeichnen, wenn sich für die aktuelle Ansicht etwas geändert hat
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
  layer.ctx.clearRect(0, 0, SIZE, SIZE);
  layer.empty = true;
  scheduleSave(layer);
};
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
$('note').addEventListener('change', async (e) => {
  const p = pkg();
  if (!p) return;
  Object.assign(p, await api.update(p.id, { note: e.target.value }));
  setState('Notiz gespeichert ✓');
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
document.addEventListener('visibilitychange', () => { if (document.hidden) flushAll(); else refresh().catch(() => {}); });
window.addEventListener('pagehide', () => { flushAll(); });

// Neue Pakete vom PC regelmäßig übernehmen (ohne laufende Arbeit zu stören)
let lastSig = '';
setInterval(async () => {
  if (document.hidden) return;
  try {
    const fresh = await api.project();
    const sig = JSON.stringify(fresh.packages.map((p) => [p.id, p.name, p.rev, p.drawRev]));
    if (sig === lastSig) return;
    const first = lastSig === '';
    lastSig = sig;
    if (first) return;
    const busy = [...layers.values()].some((L) => L.dirty || L.saving);
    if (!busy) refresh();
  } catch { /* Server kurz weg */ }
}, 5000);

refresh(true).catch((e) => toast('Server nicht erreichbar: ' + e.message, 5000));
window.__draw = { layers, flushAll, project: () => project };
