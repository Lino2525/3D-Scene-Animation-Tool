import { $, param } from './common.js';
import { getConfig, setConfig, createBackend } from './store.js';

const cfg = getConfig();
const radios = [...document.querySelectorAll('input[name=mode]')];
if (cfg) {
  radios.forEach((r) => { r.checked = r.value === cfg.mode; });
  $('owner').value = cfg.owner || '';
  $('repo').value = cfg.repo || '';
  $('token').value = cfg.token || '';
} else {
  $('repo').value = '3D-Scene-Animation-Data';
}
const mode = () => radios.find((r) => r.checked).value;
const upd = () => { $('ghFields').style.opacity = mode() === 'github' ? 1 : 0.4; };
radios.forEach((r) => r.addEventListener('change', upd));
upd();

$('save').onclick = async () => {
  const msg = $('msg');
  let next;
  if (mode() === 'github') {
    next = {
      mode: 'github',
      owner: $('owner').value.trim(),
      repo: $('repo').value.trim().replace(/^.*github\.com\//, '').split('/').pop(),
      token: $('token').value.trim(),
    };
    if (!next.owner || !next.repo || !next.token) { msg.textContent = 'Bitte alle drei Felder ausfüllen.'; return; }
  } else {
    next = { mode: 'local' };
  }
  msg.textContent = 'Prüfe Verbindung …';
  try {
    const be = createBackend(next);
    await be.snapshot();
    if (be.kind === 'github' && be.canWrite === false) throw new Error('Token darf nur lesen. Bitte „Contents: Read and write“ setzen.');
    setConfig(next);
    msg.textContent = 'Verbunden ✓';
    setTimeout(() => { location.href = param('next') || 'index.html'; }, 500);
  } catch (e) {
    msg.textContent = 'Fehler: ' + e.message;
  }
};

$('disconnect').onclick = () => {
  if (!confirm('Verbindung auf diesem Gerät trennen? (Deine Daten im Repo bleiben erhalten.)')) return;
  setConfig(null);
  $('token').value = '';
  $('msg').textContent = 'Getrennt.';
};
