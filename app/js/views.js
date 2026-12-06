// Die festen Ansichten + Rendern einer Pose zu Bildern (direkt im Browser, auch auf dem iPad).
// Renders werden nicht gespeichert, sondern aus der Pose erzeugt – so bleiben Daten klein.
//   Third Person: Vorne, Hinten, Links, Rechts (orthografisch, ganze Figur)
//   First Person: Vorne, Links, Rechts (orthografisch, eng um die Arme) + Ego (aus den Augen)
import * as THREE from 'three';
import { createMannequin } from './mannequin.js';
import { sceneKind, sceneWeapon } from './common.js';
import { skeletonKey } from './skeleton.js';

export const RENDER_SIZE = 1024;
// Ego-Sicht wie im Spiel (DenskCharacter): Bild 16:9, Unreal hält das horizontale Sichtfeld fest.
// Welt mit dem Kamera-FOV (90°), Arme/Waffe mit dem First-Person-FOV (70°) in einem eigenen Durchgang.
export const EGO_ASPECT = 16 / 9;
export const EGO_HFOV = 90;      // FirstPersonCamera->FieldOfView (Unreal-Standard)
export const EGO_FP_HFOV = 70;   // FirstPersonCamera->FirstPersonFieldOfView
export const viewAspect = (view) => (view === 'ego' ? EGO_ASPECT : 1);

/** Bildausschnitt der orthografischen Ansichten: Höhe in Metern + Mittelpunkt */
export function framing(kind = 'tp') {
  return kind === 'tp' ? { H: 2.4, CY: 0.98, CZ: 0 } : { H: 1.3, CY: 1.6, CZ: 0.25 };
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

function makeCam(hfov, aspect) {
  const c = new THREE.PerspectiveCamera(50, aspect, 0.01, 200);
  c.userData.ego = true;
  c.userData.hfov = hfov;
  setEgoAspect(c, aspect);
  return c;
}
/** Ego-Kameras: { world (90°), fp (70°) } – gleiche Position, unterschiedliches Sichtfeld */
export function makeEgoCams(aspect = EGO_ASPECT) {
  return { world: makeCam(EGO_HFOV, aspect), fp: makeCam(EGO_FP_HFOV, aspect) };
}
/** Seitenverhältnis setzen; das vertikale FOV folgt so, dass das horizontale gleich bleibt (wie Unreal) */
export function setEgoAspect(cam, aspect) {
  const h = cam.userData.hfov || EGO_HFOV;
  cam.aspect = aspect;
  cam.fov = THREE.MathUtils.radToDeg(2 * Math.atan(Math.tan(THREE.MathUtils.degToRad(h / 2)) / aspect));
  cam.updateProjectionMatrix();
}
const _p = new THREE.Vector3();
const _q = new THREE.Quaternion();
/** Ego-Kameras auf das Auge der Figur setzen */
export function updateEgoCam(cams, man) {
  man.getEye(_p, _q);
  for (const cam of cams.world ? [cams.world, cams.fp] : [cams]) {
    cam.position.copy(_p);
    cam.quaternion.copy(_q);
    cam.updateMatrixWorld();
  }
}

/**
 * Ego-Bild in zwei Durchgängen wie Unreals First-Person-Rendering:
 * 1. Welt (Boden) mit 90°, 2. Figur + Waffe mit 70° über die Welt (eigene Tiefe).
 * parts: { scene, grid, egoFloor, man, key }
 */
export function renderEgo(renderer, parts, cams) {
  const { scene, grid, egoFloor, man, key } = parts;
  const autoClear = renderer.autoClear;
  const bg = scene.background;
  const gridVis = grid.visible, floorVis = egoFloor ? egoFloor.visible : false;
  const hide = parts.hide || [];        // z. B. Gizmo: nur im Arme-Durchgang zeichnen
  const hideVis = hide.map((o) => o.visible);
  // Welt
  man.root.visible = false;
  hide.forEach((o) => { o.visible = false; });
  grid.visible = false;
  if (egoFloor) egoFloor.visible = true;
  lightFor(key, cams.world);
  renderer.render(scene, cams.world);
  // Arme + Waffe
  renderer.autoClear = false;
  renderer.clearDepth();
  man.root.visible = true;
  hide.forEach((o, i) => { o.visible = hideVis[i]; });
  if (egoFloor) egoFloor.visible = false;
  scene.background = null;
  lightFor(key, cams.fp);
  renderer.render(scene, cams.fp);
  renderer.autoClear = autoClear;
  scene.background = bg;
  grid.visible = gridVis;
  if (egoFloor) egoFloor.visible = floorVis;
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
  return (ctxs[ck] = { scene, key, grid, egoFloor, man, cams: makeOrthoCams(kind), ego: makeEgoCams() });
}

let chain = Promise.resolve();
const cache = new Map(); // key → Promise<{url, blob}>
const MAX_CACHE = 240;

/** Rendert eine Ansicht. scene = Szenen-Objekt (für den Typ). Ergebnis: Promise<{url, blob}> (gecacht) */
export function renderView(pose, view, size = RENDER_SIZE, scene = null) {
  const kind = sceneKind(scene);
  const def = scene?.skeleton || null;
  const weapon = sceneWeapon(scene);
  const key = `${kind}|${skeletonKey(def)}|${weapon}|${size}|${view}|${JSON.stringify(pose)}`;
  if (cache.has(key)) {
    const v = cache.get(key);
    cache.delete(key);
    cache.set(key, v);
    return v;
  }
  const p = (chain = chain.then(async () => {
    const c = ctx(kind, def);
    renderer.setSize(size, Math.round(size / viewAspect(view)), false);
    c.man.setWeapon(weapon);
    c.man.setPose(pose);
    if (view === 'ego') {
      updateEgoCam(c.ego, c.man);
      renderEgo(renderer, c, c.ego);
    } else {
      const cam = c.cams[view];
      c.grid.visible = true;
      if (c.egoFloor) c.egoFloor.visible = false;
      lightFor(c.key, cam);
      renderer.render(c.scene, cam);
    }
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
