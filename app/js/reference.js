// Referenzdateien zum Skelett: echte Meshes laden und für die Figur bereitstellen.
// First Person = DENSK_FP_Koerper_UE5.glb (skeleton/reference.glb, gibt auch das Skelett vor), Third Person =
// DENSK_TP_Koerper_UE5.glb (skeleton/reference_tp.glb). Jede Szene bekommt so automatisch das passende Mesh.
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { registerReferenceMesh, hasReferenceMesh } from './mannequin.js';
import { ensureWeapons } from './weapons.js';
import { REFERENCE_TP_MESH_PATH } from './store.js';

const loading = new Map();

function load(store, def, perspective, path) {
  const key = `${def.id}|${perspective}`;
  if (hasReferenceMesh(def.id, perspective)) return Promise.resolve(true);
  if (!loading.has(key)) {
    loading.set(key, (async () => {
      const bytes = await store.readFile(path);
      if (!bytes) return false;
      const gltf = await new GLTFLoader().parseAsync(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength), '');
      registerReferenceMesh(def.id, perspective, gltf.scene);
      return true;
    })().catch((e) => { console.warn('Referenz-Mesh nicht geladen', path, e); return false; }));
  }
  return loading.get(key);
}

/**
 * Lädt die Meshes zur Skelett-Definition (falls vorhanden). Danach baut createMannequin die echten Arme bzw. den
 * echten Körper. Beide gehören zum geladenen Skelett; passen die Knochen nicht, bleibt die Gliederpuppe.
 */
export async function ensureReferenceMesh(store, def) {
  await ensureWeapons(store); // Waffenmodelle (weapons/*.glb) gleich mitladen
  if (!def || def.source === 'default') return false;
  const [fp] = await Promise.all([def.mesh ? load(store, def, 'fp', def.mesh) : false, load(store, def, 'tp', REFERENCE_TP_MESH_PATH)]);
  return fp;
}
