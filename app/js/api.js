// Gemeinsame Helfer für Editor, Zeichnen und Storyboard
export const VIEWS = [
  { key: 'front', label: 'Vorne' },
  { key: 'back', label: 'Hinten' },
  { key: 'left', label: 'Links' },
  { key: 'right', label: 'Rechts' },
];

async function req(method, url, body) {
  const res = await fetch(url, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
    cache: 'no-store',
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

export const api = {
  project: () => req('GET', '/api/project'),
  create: (body) => req('POST', '/api/packages', body),
  update: (id, body) => req('PUT', `/api/packages/${id}`, body),
  duplicate: (id) => req('POST', `/api/packages/${id}/duplicate`),
  remove: (id) => req('DELETE', `/api/packages/${id}`),
  order: (ids) => req('PUT', '/api/order', { ids }),
  settings: (s) => req('PUT', '/api/settings', s),
  drawing: (id, body) => req('PUT', `/api/packages/${id}/drawing`, body),
};

/** kind: 'render' | 'drawing' | 'composite' */
export function imgUrl(pkg, kind, view) {
  const v = kind === 'render' ? pkg.rev : `${pkg.rev}-${pkg.drawRev || 0}`;
  return `/data/packages/${pkg.id}/${kind}_${view}.png?v=${v}`;
}

/** Bestes Bild einer Ansicht: Komposit, falls gezeichnet wurde, sonst Render */
export function viewUrl(pkg, view) {
  return pkg.drawings?.[view] ? imgUrl(pkg, 'composite', view) : imgUrl(pkg, 'render', view);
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
