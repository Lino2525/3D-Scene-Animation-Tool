// Referenzdatei (z. B. DENSK_FP_Arme_UE5.glb): echte Meshes zum Skelett laden und für die Figur bereitstellen.
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { registerReferenceMesh, hasReferenceMesh } from './mannequin.js';
import { ensureWeapons } from './weapons.js';

const loading = new Map();

/** Lädt das Mesh zur Skelett-Definition (falls vorhanden). Danach baut createMannequin die echten Arme. */
export async function ensureReferenceMesh(store, def) {
  await ensureWeapons(store); // Waffenmodelle (weapons/*.glb) gleich mitladen
  if (!def?.mesh || hasReferenceMesh(def.id)) return false;
  if (!loading.has(def.id)) {
    loading.set(def.id, (async () => {
      const bytes = await store.readFile(def.mesh);
      if (!bytes) return false;
      const gltf = await new GLTFLoader().parseAsync(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength), '');
      registerReferenceMesh(def.id, gltf.scene);
      return true;
    })().catch((e) => { console.warn('Referenz-Mesh nicht geladen', e); return false; }));
  }
  return loading.get(def.id);
}
