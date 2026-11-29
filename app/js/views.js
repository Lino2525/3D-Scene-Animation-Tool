// Die festen Ansichten + Rendern einer Pose zu Bildern (direkt im Browser, auch auf dem iPad).
// Renders werden nicht gespeichert, sondern aus der Pose erzeugt – so bleiben Daten klein.
//   Third Person: Vorne, Hinten, Links, Rechts (orthografisch, ganze Figur)
//   First Person: Vorne, Links, Rechts (orthografisch, eng um die Arme) + Ego (aus den Augen)
import * as THREE from 'three';
import { createMannequin } from './mannequin.js';
import { sceneKind } from './common.js';
import { skeletonKey } from './skeleton.js';

export const RENDER_SIZE = 1024;
export const EGO_HFOV = 90; // horizontales Sichtfeld wie in Unreal (Standard 90°)

/** Bildausschnitt der orthografischen Ansichten: Höhe in Metern + Mittelpunkt */
export function framing(kind = 'tp') {
  return kind === 'tp' ? { H: 2.4, CY: 0.98, CZ: 0 } : { H: 1.5, CY: 1.35, CZ: 0.3 };
}
// Backwards-kompatibel
export const ORTHO_H = framing('tp').H;
export const CENTER_Y = framing('tp').CY;

// Figur schaut nach +Z, ihre linke Seite ist +X
const CAM_POS = { front: [0, 10], back: [0, -10], left: [10, 0], right: [-10, 0] };

export function makeOrthoCams(kind = 'tp') {
  const { H, CY, CZ } = framing(kind);
  const cams = {};
  for (const [k, [x, z]] of Object.entries(CAM_POS)) {
    const c = new THREE.OrthographicCamera(-H / 2, H / 2, H / 2, -H / 2, 0.1, 50);
    c.position.set(x, CY, z + CZ);
    c.lookAt(0, CY, CZ);
    c.updateMatrixWorld();
    cams[k] = c;
  }
  return cams;
}

export function makeEgoCam(aspect = 1) {
  const c = new THREE.PerspectiveCamera(50, aspect, 0.01, 200);
  c.userData.ego = true;
  setEgoAspect(c, aspect);
  return c;
}
/** Seitenverhältnis setzen und vertikales FOV so wählen, dass das horizontale FOV gleich bleibt */
export function setEgoAspect(cam, aspect) {
  cam.aspect = aspect;
  cam.fov = THREE.MathUtils.radToDeg(2 * Math.atan(Math.tan(THREE.MathUtils.degToRad(EGO_HFOV / 2)) / aspect));
  cam.updateProjectionMatrix();
}
const _p = new THREE.Vector3();
const _q = new THREE.Quaternion();
/** Ego-Kamera auf die Augen der Figur setzen */
export function updateEgoCam(cam, man) {
  man.getEye(_p, _q);
  cam.position.copy(_p);
  cam.quaternion.copy(_q);
  cam.updateMatrixWorld();
}

const _right = new THREE.Vector3();
const _up = new THREE.Vector3(0, 3.5, 0);
export function lightFor(light, cam) {
  _right.setFromMatrixColumn(cam.matrixWorld, 0);
  if (cam.userData.ego) {
    // Ego: Licht von hinten oben, damit Hände/Waffe gut beleuchtet sind
    light.position.copy(cam.position).add(new THREE.Vector3(0.8, 3, -2));
    return;
  }
  light.position.copy(cam.position).normalize().multiplyScalar(5).addScaledVector(_right, 1.8).add(_up);
}

export function addStudio(scene) {
  scene.add(new THREE.HemisphereLight(0xffffff, 0x777777, 1.7));
  const key = new THREE.DirectionalLight(0xffffff, 2.0);
  key.target.position.set(0, 1, 0);
  scene.add(key, key.target);
  const grid = new THREE.GridHelper(4, 16, 0x8a8a8a, 0x5a5a5a);
  scene.add(grid);
  return { key, grid };
}

/** Großer Boden für die Ego-Sicht (Horizont-Orientierung) */
export function addEgoFloor(scene) {
  const g = new THREE.GridHelper(60, 60, 0xb0b0b0, 0xcfcfcf);
  g.name = 'EgoFloor';
  scene.add(g);
  return g;
}

// ------------------------------------------------------------------ Offscreen-Renderer
let renderer = null;
const ctxs = {};
function ctx(kind, def) {
  if (!renderer) {
    renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
    renderer.setPixelRatio(1);
  }
  const ck = `${kind}|${skeletonKey(def)}`;
  if (ctxs[ck]) return ctxs[ck];
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0xffffff);
  const { key, grid } = addStudio(scene);
  const egoFloor = kind === 'tp' ? null : addEgoFloor(scene);
  if (egoFloor) egoFloor.visible = false;
  const man = createMannequin(kind, def);
  scene.add(man.root);
  return (ctxs[ck] = { scene, key, grid, egoFloor, man, cams: makeOrthoCams(kind), ego: makeEgoCam() });
}

let chain = Promise.resolve();
const cache = new Map(); // key → Promise<{url, blob}>
const MAX_CACHE = 240;

/** Rendert eine Ansicht. scene = Szenen-Objekt (für den Typ). Ergebnis: Promise<{url, blob}> (gecacht) */
export function renderView(pose, view, size = RENDER_SIZE, scene = null) {
  const kind = sceneKind(scene);
  const def = scene?.skeleton || null;
  const key = `${kind}|${skeletonKey(def)}|${size}|${view}|${JSON.stringify(pose)}`;
  if (cache.has(key)) {
    const v = cache.get(key);
    cache.delete(key);
    cache.set(key, v);
    return v;
  }
  const p = (chain = chain.then(async () => {
    const c = ctx(kind, def);
    renderer.setSize(size, size, false);
    c.man.setPose(pose);
    let cam = c.cams[view];
    const ego = view === 'ego';
    if (ego) { cam = c.ego; updateEgoCam(cam, c.man); }
    c.grid.visible = !ego;
    if (c.egoFloor) c.egoFloor.visible = ego;
    lightFor(c.key, cam);
    renderer.render(c.scene, cam);
    const blob = await new Promise((res) => renderer.domElement.toBlob(res, 'image/png'));
    return { blob, url: URL.createObjectURL(blob) };
  }));
  cache.set(key, p);
  while (cache.size > MAX_CACHE) {
    const [k, old] = cache.entries().next().value;
    cache.delete(k);
    old.then((o) => URL.revokeObjectURL(o.url));
  }
  return p;
}

export const renderURL = (pose, view, size, scene) => renderView(pose, view, size, scene).then((r) => r.url);
