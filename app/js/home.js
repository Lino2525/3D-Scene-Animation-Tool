import { $, esc, uid, toast, sceneKind, KIND_LABEL } from './common.js';
import { requireStore, getConfig, newScene, REFERENCE_TP_MESH_PATH } from './store.js';
import { renderURL } from './views.js';
import { ensureReferenceMesh } from './reference.js';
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
  let upgrade = null;
  for (const s of scenes) {
    if (!s.scene.skeleton && s.scene.packages?.length) {
      // alte Szene: für die Vorschau in UE5-Skelett umrechnen (gespeichert wird beim Öffnen)
      upgrade ||= await import('./retarget.js');
      s.scene = upgrade.upgradeScene(s.scene, await store.projectSkeleton());
    }
    const first = s.scene.packages?.find((p) => p.pose);
    if (first) await ensureReferenceMesh(store, s.scene.skeleton);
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
$('btnNew').onclick = () => { $('newName').value = ''; $('newFromExport').value = ''; $('newStatus').textContent = ''; dlg.showModal(); $('newName').focus(); };
dlg.addEventListener('close', async () => {
  if (dlg.returnValue !== 'ok') return;
  const name = $('newName').value.trim() || `Szene ${new Date().toLocaleDateString('de-DE')}`;
  const persp = radio('persp');
  $('btnNew').disabled = true;
  try {
    const id = uid();
    const skel = await store.projectSkeleton();
    const file = $('newFromExport').files[0];
    let scene = newScene(name, persp, null, skel);
    if (file) {
      // Neue Szene mit den Paketen aus einem eigenen Export beginnen
      $('status').textContent = `Lese ${file.name} …`;
      const { scenesFromFile } = await import('./animimport.js');
      const [r] = await scenesFromFile(file, { skeleton: skel, keyframes: true, fallbackPerspective: persp,
        name: $('newName').value.trim() || undefined });
      scene = r.scene;
    }
    await store.mutate(id, () => scene, [], 'Neue Szene');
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

// ------------------------------------------------------------------ Skelett
async function showSkeleton() {
  const def = await store.projectSkeleton();
  $('skelName').textContent = def.name;
  const body = def.mesh && await store.readFile(REFERENCE_TP_MESH_PATH);
  $('skelInfo').textContent = def.source === 'default'
    ? '· UE5-Knochennamen, Standard-Proportionen'
    : `· ${def.bones.length} Knochen, aus Datei geladen${def.mesh ? ` · First Person: Ich-Arme · Third Person: ${body ? 'Körper' : 'Gliederpuppe'}` : ''}`;
  $('skelReset').hidden = def.source === 'default';
  $('skelBodyBtn').hidden = !def.mesh;
}
$('skelBody').onchange = async (e) => {
  const f = e.target.files[0];
  e.target.value = '';
  if (!f) return;
  $('status').textContent = 'Lese Körper …';
  try {
    const { skeletonFromFile } = await import('./animimport.js');
    const [project, body] = await Promise.all([store.projectSkeleton(), skeletonFromFile(f)]);
    const names = new Set(body.bones.map((b) => b.n));
    const missing = project.bones.filter((b) => !names.has(b.n)).map((b) => b.n);
    if (missing.length) throw new Error(`es fehlen Knochen des Projekt-Skeletts (${missing.slice(0, 4).join(', ')} …)`);
    await store.setReferenceBody(new Uint8Array(await f.arrayBuffer()));
    $('status').textContent = `Körper „${body.name}“ gespeichert: Third-Person-Szenen zeigen ihn ab jetzt.`;
    showSkeleton();
  } catch (err) {
    $('status').textContent = 'Körper konnte nicht geladen werden: ' + err.message;
  }
};
$('skelFile').onchange = async (e) => {
  const f = e.target.files[0];
  e.target.value = '';
  if (!f) return;
  $('status').textContent = 'Lese Skelett …';
  try {
    const { skeletonFromFile } = await import('./animimport.js');
    const def = await skeletonFromFile(f);
    if (!def.bones.some((b) => b.n === 'pelvis') || !def.bones.some((b) => b.n === 'hand_r')) {
      if (!confirm('Das Skelett hat keine UE5-Knochennamen (pelvis, hand_r …). Trotzdem verwenden?')) { $('status').textContent = ''; return; }
    }
    // GLB (z. B. DENSK_FP_Arme_UE5.glb): Datei mitspeichern, damit die echten Arme angezeigt werden
    const bytes = /\.glb$/i.test(f.name) ? new Uint8Array(await f.arrayBuffer()) : null;
    await store.setProjectSkeleton(def, bytes);
    $('status').textContent = `Referenz-Skelett „${def.name}“ gespeichert (${def.bones.length} Knochen). Neue Szenen und Importe nutzen es ab jetzt.`;
    showSkeleton();
  } catch (err) {
    $('status').textContent = 'Skelett konnte nicht gelesen werden: ' + err.message;
  }
};
$('skelReset').onclick = async () => {
  if (!confirm('Für neue Szenen wieder das Standard-Skelett verwenden? Bestehende Szenen bleiben unverändert.')) return;
  await store.setProjectSkeleton(null);
  showSkeleton();
};
showSkeleton().catch(() => {});

// ------------------------------------------------------------------ Animation importieren
const animDlg = $('animDlg');
const aRadio = (name) => document.querySelector(`input[name=${name}]:checked`).value;
$('btnAnim').onclick = () => { $('animStatus').textContent = ''; $('animGo').disabled = false; animDlg.showModal(); };
$('animGo').onclick = async () => {
  const files = [...$('animFiles').files];
  if (!files.length) { $('animStatus').textContent = 'Bitte mindestens eine Datei wählen.'; return; }
  $('animGo').disabled = true;
  const st = $('animStatus');
  try {
    st.textContent = 'Lade Import-Modul …';
    const { scenesFromFile } = await import('./animimport.js');
    const skeleton = await store.projectSkeleton();
    const opts = {
      skeleton, perspective: aRadio('aPersp'),
      step: +$('aStep').value || 6, fps: +$('aFps').value || 30,
      onProgress: (t) => { st.textContent = t; },
    };
    let lastId = null, count = 0;
    const notes = [];
    for (const f of files) {
      let results;
      try { results = await scenesFromFile(f, opts); } catch (err) { notes.push(`${f.name}: ${err.message}`); continue; }
      for (const { scene, info } of results) {
        st.textContent = `Speichere „${scene.name}“ …`;
        lastId = uid();
        await store.mutate(lastId, () => scene, [], 'Animation importiert');
        count++;
        notes.push(`${scene.name}: ${info.packages} Pakete (${info.direct ? '1:1' : 'umgerechnet'})`);
      }
    }
    st.innerHTML = `${count} Szene(n) importiert.<br>` + notes.map(esc).join('<br>');
    $('animGo').disabled = false;
    if (count === 1 && notes.length === 1) { animDlg.close(); location.href = `editor.html?scene=${lastId}`; return; }
    load();
  } catch (err) {
    st.textContent = 'Fehler: ' + err.message;
    $('animGo').disabled = false;
  }
};
