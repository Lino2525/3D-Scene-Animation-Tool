// Szene als ZIP exportieren (Backup + Bilder + GLB) und ZIPs importieren (auch alte Exporte).
import { viewsFor, ALL_VIEWS, sceneKind, safeName, uid, loadImage } from './common.js';
import { renderView } from './views.js';
import { writeZip, readZip } from './zip.js';
import { exportUnrealGLB } from './anim.js';
import { newScene } from './store.js';

const folderName = (i, p) => `${String(i + 1).padStart(2, '0')}_${safeName(p.name)}`;

async function composite(renderBlob, drawingBlob) {
  const r = await loadImage(URL.createObjectURL(renderBlob));
  const c = document.createElement('canvas');
  c.width = r.width;
  c.height = r.height;
  const g = c.getContext('2d');
  g.drawImage(r, 0, 0);
  if (drawingBlob) g.drawImage(await loadImage(URL.createObjectURL(drawingBlob)), 0, 0, c.width, c.height);
  return new Promise((res) => c.toBlob(res, 'image/png'));
}

/** sync: SceneSync. onProgress(text) */
export async function exportSceneZip(sync, onProgress = () => {}) {
  const s = sync.scene;
  const files = [
    { name: 'scene.json', data: JSON.stringify(s, null, 1) },
    { name: 'LIESMICH.txt', data:
      `Szene „${s.name}“ – Export aus dem 3D Scene Animation Tool\n\n` +
      'Pro Paket ein Ordner (Reihenfolge = Nummer):\n' +
      '  <ansicht>_render.png     saubere 3D-Ansicht\n' +
      '  <ansicht>_zeichnung.png  nur deine Zeichnung (transparent)\n' +
      '  <ansicht>_komplett.png   Render + Zeichnung\n\n' +
      'animation.glb  Skelett + Animation für Blender / Unreal (glTF-Import)\n' +
      'scene.json     alle Posen – diese ZIP kann im Tool wieder importiert werden (Backup).\n' },
  ];
  for (const [i, p] of s.packages.entries()) {
    onProgress(`Paket ${i + 1}/${s.packages.length}`);
    const dir = folderName(i, p);
    files.push({ name: `${dir}/notiz.txt`, data: `${p.name}\nDauer: ${p.frames} Frames\n\n${p.note || ''}\n` });
    for (const v of viewsFor(s)) {
      const { blob: render } = await renderView(p.pose, v.key, undefined, s);
      const drawing = await sync.drawingBlob(p.id, v.key);
      files.push({ name: `${dir}/${v.file}_render.png`, data: render });
      if (drawing) files.push({ name: `${dir}/${v.file}_zeichnung.png`, data: drawing });
      files.push({ name: `${dir}/${v.file}_komplett.png`, data: drawing ? await composite(render, drawing) : render });
    }
  }
  onProgress('Animation');
  if (s.packages.length && s.skeleton) {
    const { buffer, filename } = await exportUnrealGLB(s);
    files.push({ name: filename, data: new Uint8Array(buffer) });
  }
  onProgress('ZIP packen');
  return writeZip(files);
}

/**
 * Importiert ein ZIP (neues Format mit scene.json oder alter Export mit project.json)
 * als neue Szene. Gibt die neue Szenen-ID zurück.
 */
export async function importSceneZip(store, file, nameFallback = 'Importierte Szene') {
  const zip = await readZip(file);
  const dec = new TextDecoder();
  const sceneFile = zip.get('scene.json') || zip.get('project.json');
  if (!sceneFile) throw new Error('In der ZIP fehlt scene.json bzw. project.json');
  const src = JSON.parse(dec.decode(sceneFile));
  const scene = newScene(src.name || nameFallback);
  scene.fps = src.fps || src.settings?.fps || 24;
  scene.defaultFrames = src.defaultFrames || src.settings?.defaultFrames || 12;
  if (src.perspective) scene.perspective = src.perspective;
  if (src.fpMode) scene.fpMode = src.fpMode;
  if (src.weapon !== undefined) scene.weapon = src.weapon;
  if (src.skeleton) { scene.skeleton = src.skeleton; scene.poseFormat = src.poseFormat || 2; }
  else delete scene.skeleton; // alte Posen → werden beim Öffnen auf UE5 umgerechnet

  // Ordner nach Nummer zuordnen: "01_Name/links_zeichnung.png"
  const folders = new Map();
  for (const name of zip.keys()) {
    const m = name.match(/^(\d+)_[^/]*\/(vorne|hinten|links|rechts|ego)_zeichnung\.png$/);
    if (m) folders.set(`${+m[1]}:${m[2]}`, zip.get(name));
  }
  const sid = uid();
  const files = [];
  scene.packages = (src.packages || []).map((p, i) => {
    const id = uid();
    for (const v of ALL_VIEWS) {
      const data = folders.get(`${i + 1}:${v.file}`);
      if (data) files.push({ path: `scenes/${sid}/drawings/${id}_${v.key}.png`, blob: new Blob([data], { type: 'image/png' }) });
    }
    return { id, name: p.name || `Paket ${i + 1}`, note: p.note || '', frames: p.frames || 12, pose: p.pose };
  });
  await store.mutate(sid, () => scene, files, 'Szene importiert');
  return sid;
}
