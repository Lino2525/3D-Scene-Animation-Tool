import { $, esc, uid, toast, sceneKind, KIND_LABEL } from './common.js';
import { requireStore, getConfig, newScene } from './store.js';
import { renderURL } from './views.js';
import { importSceneZip } from './sceneio.js';

const store = requireStore();
const cfg = getConfig();
$('where').textContent = cfg.mode === 'github' ? `GitHub: ${cfg.owner}/${cfg.repo}` : 'Nur dieses Gerät';

async function load() {
  $('status').textContent = 'Lädt …';
  let scenes;
  try {
    scenes = await store.listScenes();
  } catch (e) {
    $('status').innerHTML = `Fehler: ${esc(e.message)} · <a href="setup.html">Einrichtung prüfen</a>`;
    return;
  }
  $('status').textContent = scenes.length ? '' : 'Noch keine Szenen. Leg oben eine an.';
  $('scenes').innerHTML = scenes.map((s) => `
    <div class="scene-card" data-id="${s.id}">
      <a href="editor.html?scene=${s.id}" class="thumb"><img data-thumb="${s.id}" alt="" style="object-position:center ${sceneKind(s.scene) === 'tp' ? '35%' : '80%'}"></a>
      <div class="info">
        <div class="row"><b style="flex:1">${esc(s.name)}</b>
          <button data-act="rename" title="Umbenennen">✎</button>
          <button data-act="delete" class="danger" title="Löschen">🗑</button></div>
        <span class="kind kind-${sceneKind(s.scene)}">${KIND_LABEL[sceneKind(s.scene)]}</span>
        <span class="muted">${s.count} Pakete · ${new Date(s.updated).toLocaleString('de-DE', { dateStyle: 'short', timeStyle: 'short' })}</span>
        <div class="row" style="margin-top:8px">
          <a href="editor.html?scene=${s.id}"><button>Posen</button></a>
          <a href="draw.html?scene=${s.id}"><button>Zeichnen</button></a>
          <a href="storyboard.html?scene=${s.id}"><button>Storyboard</button></a>
        </div>
      </div>
    </div>`).join('');
  for (const s of scenes) {
    const first = s.scene.packages?.find((p) => p.pose);
    const img = document.querySelector(`[data-thumb="${s.id}"]`);
    if (first && img) renderURL(first.pose, sceneKind(s.scene) === 'tp' ? 'front' : 'ego', 320, s.scene).then((u) => { img.src = u; });
  }
  document.querySelectorAll('.scene-card button[data-act]').forEach((b) => b.addEventListener('click', () => act(b)));
}

async function act(btn) {
  const card = btn.closest('.scene-card');
  const id = card.dataset.id;
  const name = card.querySelector('b').textContent;
  if (btn.dataset.act === 'rename') {
    const n = prompt('Neuer Name der Szene:', name);
    if (!n || n === name) return;
    await store.mutate(id, (s) => ({ ...s, name: n.trim() }), [], 'Szene umbenannt');
  } else {
    if (!confirm(`Szene „${name}“ mit allen Paketen und Zeichnungen löschen?\n(Bei GitHub bleibt sie in der Versionsgeschichte des Repos.)`)) return;
    await store.mutate(id, () => null, [], 'Szene gelöscht');
  }
  load();
}

const dlg = $('newDlg');
const radio = (name) => document.querySelector(`input[name=${name}]:checked`).value;
document.querySelectorAll('input[name=persp]').forEach((r) => r.addEventListener('change', () => { $('fpOpts').hidden = radio('persp') !== 'fp'; }));
$('btnNew').onclick = () => { $('newName').value = ''; dlg.showModal(); $('newName').focus(); };
dlg.addEventListener('close', async () => {
  if (dlg.returnValue !== 'ok') return;
  const name = $('newName').value.trim() || `Szene ${new Date().toLocaleDateString('de-DE')}`;
  const persp = radio('persp');
  const fpMode = radio('fpMode');
  $('btnNew').disabled = true;
  try {
    const id = uid();
    await store.mutate(id, () => newScene(name, persp, fpMode), [], 'Neue Szene');
    location.href = `editor.html?scene=${id}`;
  } catch (e) {
    toast('Fehler: ' + e.message, 4000);
    $('btnNew').disabled = false;
  }
});

$('importFile').onchange = async (e) => {
  const f = e.target.files[0];
  if (!f) return;
  $('status').textContent = 'Importiere …';
  try {
    const id = await importSceneZip(store, f, f.name.replace(/\.zip$/i, ''));
    toast('Importiert ✓');
    location.href = `editor.html?scene=${id}`;
  } catch (err) {
    $('status').textContent = 'Import fehlgeschlagen: ' + err.message;
  }
  e.target.value = '';
};

load();
