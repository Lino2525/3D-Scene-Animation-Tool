// Die 4 festen Ansichten + Rendern einer Pose zu Bildern (direkt im Browser, auch auf dem iPad).
// Renders werden nicht gespeichert, sondern aus der Pose erzeugt – so bleiben Daten klein.
import * as THREE from 'three';
import { createMannequin } from './mannequin.js';

export const ORTHO_H = 2.4;   // sichtbare Höhe in Metern
export const CENTER_Y = 0.98;
export const RENDER_SIZE = 1024;

// Figur schaut nach +Z, ihre linke Seite ist +X
const CAM_POS = { front: [0, 10], back: [0, -10], left: [10, 0], right: [-10, 0] };

export function makeOrthoCams() {
  const cams = {};
  for (const [k, [x, z]] of Object.entries(CAM_POS)) {
    const c = new THREE.OrthographicCamera(-ORTHO_H / 2, ORTHO_H / 2, ORTHO_H / 2, -ORTHO_H / 2, 0.1, 50);
    c.position.set(x, CENTER_Y, z);
    c.lookAt(0, CENTER_Y, 0);
    c.updateMatrixWorld();
    cams[k] = c;
  }
  return cams;
}

const _right = new THREE.Vector3();
const _up = new THREE.Vector3(0, 3.5, 0);
export function lightFor(light, cam) {
  _right.setFromMatrixColumn(cam.matrixWorld, 0);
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

// ------------------------------------------------------------------ Offscreen-Renderer
let R = null;
function ctx() {
  if (R) return R;
  const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
  renderer.setPixelRatio(1);
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0xffffff);
  const { key } = addStudio(scene);
  const man = createMannequin();
  scene.add(man.root);
  R = { renderer, scene, key, man, cams: makeOrthoCams() };
  return R;
}

let chain = Promise.resolve();
const cache = new Map(); // key → Promise<{url, blob}>
const MAX_CACHE = 240;

/** Rendert eine Ansicht. Ergebnis: Promise<{url, blob}> (gecacht) */
export function renderView(pose, view, size = RENDER_SIZE) {
  const key = `${size}|${view}|${JSON.stringify(pose)}`;
  if (cache.has(key)) {
    const v = cache.get(key);
    cache.delete(key);
    cache.set(key, v);
    return v;
  }
  const p = (chain = chain.then(async () => {
    const { renderer, scene, key: light, man, cams } = ctx();
    renderer.setSize(size, size, false);
    man.setPose(pose);
    lightFor(light, cams[view]);
    renderer.render(scene, cams[view]);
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

export const renderURL = (pose, view, size) => renderView(pose, view, size).then((r) => r.url);
