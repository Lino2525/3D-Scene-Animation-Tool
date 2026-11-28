// Gemeinsame Helfer für alle Seiten
export const VIEWS = [
  { key: 'front', label: 'Vorne', file: 'vorne' },
  { key: 'back', label: 'Hinten', file: 'hinten' },
  { key: 'left', label: 'Links', file: 'links' },
  { key: 'right', label: 'Rechts', file: 'rechts' },
];

export const $ = (id) => document.getElementById(id);

export function uid() {
  const a = new Uint8Array(6);
  crypto.getRandomValues(a);
  return [...a].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export function param(name) {
  return new URLSearchParams(location.search).get(name);
}

export function toast(msg, ms = 1800) {
  let el = document.getElementById('toast');
  if (!el) {
    el = document.createElement('div');
    el.id = 'toast';
    document.body.appendChild(el);
  }
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(el._t);
  el._t = setTimeout(() => el.classList.remove('show'), ms);
}

export function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = src;
  });
}

export function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

export function safeName(name) {
  return (String(name || '').replace(/[^\p{L}\p{N}\- ]+/gu, '').trim().replace(/\s+/g, '_').slice(0, 40)) || 'Paket';
}

export function download(blob, filename) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
}

/** Sync-Status in ein Element schreiben */
export function bindStatus(sync, el) {
  const txt = { idle: 'Gespeichert ✓', saving: 'Speichert …', error: 'Offline – wird wiederholt', loading: 'Lädt …' };
  const upd = () => {
    el.textContent = txt[sync.status] || '';
    el.dataset.state = sync.status;
  };
  sync.addEventListener('status', upd);
  upd();
}
