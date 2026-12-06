// Waffen aus dem Spiel (DENSK_Waffe_*.glb, erzeugt mit export_tool_weapons.py).
// Aufbau: Wurzel <Waffe>_GripR (= Griffpunkt rechte Hand) → <Waffe>_Model → Griff-/Zielpunkte als Knoten.
// Die Dateien liegen im privaten Daten-Speicher unter weapons/<Name>.glb – nie im öffentlichen Code-Repo.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

export const WEAPON_DIR = 'weapons/';
export const WEAPON_NAMES = ['Gewehr', 'Pistole', 'Messer'];
export const SOCKETS = ['GripR', 'GripL', 'GripBarrelR', 'GripR_Throw', 'Sight', 'Muzzle', 'Magazine', 'Bolt'];
/** Griffe, an denen die rechte Hand die Waffe halten kann */
export const RIGHT_GRIPS = ['GripR', 'GripBarrelR', 'GripR_Throw'];
export const GRIP_LABEL = { GripR: 'Griff', GripL: 'Griff links', GripBarrelR: 'am Lauf (vom Rücken ziehen)', GripR_Throw: 'Wurfgriff' };

const TEMPLATES = new Map(); // Name → { root, info, sockets: {name: Matrix4 relativ zur Wurzel}, modelRel }

/** Geladene glTF-Szene als Waffe registrieren. Gibt den Waffennamen zurück. */
export function registerWeapon(gltfScene, fallbackName = '') {
  const root = gltfScene.children.find((o) => /_GripR$/.test(o.name)) || gltfScene.children[0];
  if (!root) throw new Error('Keine Waffe in der Datei');
  const info = root.userData?.densk || {};
  const name = info.weapon || root.name.replace(/_GripR$/, '') || fallbackName;
  root.parent?.remove(root);
  root.position.set(0, 0, 0); root.quaternion.identity(); root.scale.set(1, 1, 1);
  root.updateMatrixWorld(true);
  const sockets = {};
  let model = null;
  root.traverse((o) => {
    if (SOCKETS.includes(o.name) && !sockets[o.name]) sockets[o.name] = o.matrixWorld.clone();
    if (!model && /_Model$/.test(o.name)) model = o;
  });
  if (!sockets.GripR) sockets.GripR = new THREE.Matrix4();
  TEMPLATES.set(name, { root, info, sockets, modelRel: (model || root).matrixWorld.clone(), modelName: model?.name });
  return name;
}

export const hasWeapon = (name) => TEMPLATES.has(name);
export const loadedWeapons = () => [...TEMPLATES.keys()];
export const weaponTemplate = (name) => TEMPLATES.get(name) || null;

/** GLB-Bytes → { name, scene } (ohne zu registrieren) */
export async function parseWeaponFile(bytes) {
  const buf = bytes.buffer ? bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) : bytes;
  const gltf = await new GLTFLoader().parseAsync(buf, '');
  const root = gltf.scene.children.find((o) => /_GripR$/.test(o.name));
  if (!root) throw new Error('Keine DENSK-Waffendatei (Wurzelknoten <Waffe>_GripR fehlt)');
  return { name: root.userData?.densk?.weapon || root.name.replace(/_GripR$/, ''), scene: gltf.scene };
}

/** Eigene Instanz für eine Figur (Materialien eigen, damit „halbtransparent“ nur hier wirkt) */
export function createWeaponInstance(name) {
  const t = TEMPLATES.get(name);
  if (!t) return null;
  const root = t.root.clone(true);
  root.name = `Waffe_${name}`;
  root.matrixAutoUpdate = false;
  const modelMats = [], meshes = [];
  root.traverse((o) => {
    if (!o.isMesh) return;
    o.material = o.material.clone();
    if (/_Marker$/.test(o.name)) {
      // Griffpunkt-Würfel: immer sichtbar, auch durch Modell und Hände
      o.material.depthTest = false;
      o.material.transparent = true;
      o.renderOrder = 10;
      o.userData.marker = true;
    } else {
      modelMats.push(o.material);
      meshes.push(o);
      o.userData.weaponPart = true;
    }
  });
  return {
    name, root, meshes, info: t.info, sockets: t.sockets, modelRel: t.modelRel,
    has: (s) => !!t.sockets[s],
    setGhost(on) {
      for (const m of modelMats) { m.transparent = on; m.opacity = on ? 0.35 : 1; m.depthWrite = !on; m.needsUpdate = true; }
    },
    setHighlight(on) {
      for (const m of modelMats) m.emissive?.setHex(on ? 0x5a2a08 : 0x000000);
    },
  };
}

/** Alle Waffendateien aus dem Speicher laden (einmal je Seite) */
let loading = null;
export function ensureWeapons(store) {
  if (!loading) {
    loading = (async () => {
      let paths = [];
      try { paths = (await store.listFiles(WEAPON_DIR)).filter((p) => p.endsWith('.glb')); } catch { return []; }
      await Promise.all(paths.map(async (p) => {
        try {
          const bytes = await store.readFile(p);
          if (!bytes) return;
          const { scene } = await parseWeaponFile(bytes);
          registerWeapon(scene, p.slice(WEAPON_DIR.length, -4));
        } catch (e) { console.warn('Waffe nicht geladen', p, e); }
      }));
      return loadedWeapons();
    })();
  }
  return loading;
}

/** Waffendateien hochladen (Name aus extras.densk.weapon) und sofort registrieren */
export async function storeWeaponFiles(store, files) {
  const changes = [], names = [];
  for (const f of files) {
    const bytes = new Uint8Array(await f.arrayBuffer());
    const { name, scene } = await parseWeaponFile(bytes);
    registerWeapon(scene, name);
    changes.push({ path: `${WEAPON_DIR}${name}.glb`, data: bytes });
    names.push(name);
  }
  if (changes.length) await store.putFiles(changes, `Waffen: ${names.join(', ')}`);
  return names;
}
