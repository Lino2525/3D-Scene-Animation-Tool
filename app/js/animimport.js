// Animationen (FBX aus Unreal/Lyra, Mixamo, GLB/glTF) als Szenen importieren
// und ein Referenz-Skelett (z. B. SKM_Manny aus Lyra) laden.
import * as THREE from 'three';
import { FBXLoader } from 'three/addons/loaders/FBXLoader.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { skeletonFromObject } from './skeleton.js';
import { Retargeter } from './retarget.js';
import { newScene } from './store.js';
import { uid } from './common.js';

const V3 = THREE.Vector3;
const Q = THREE.Quaternion;

/** Datei laden → { object, animations } */
export async function loadModelFile(file) {
  const buf = await file.arrayBuffer();
  const ext = file.name.split('.').pop().toLowerCase();
  if (ext === 'fbx') {
    const obj = new FBXLoader().parse(buf, '');
    return { object: obj, animations: obj.animations || [] };
  }
  if (ext === 'glb' || ext === 'gltf') {
    const gltf = await new GLTFLoader().parseAsync(ext === 'gltf' ? new TextDecoder().decode(buf) : buf, '');
    return { object: gltf.scene, animations: gltf.animations || [] };
  }
  throw new Error(`${file.name}: nur .fbx, .glb oder .gltf`);
}

/** Referenz-Skelett aus einer Datei (z. B. SKM_Manny.fbx) */
export async function skeletonFromFile(file) {
  const { object } = await loadModelFile(file);
  const name = file.name.replace(/\.[^.]+$/, '');
  return skeletonFromObject(object, name).def;
}

/**
 * Eine Datei → eine Szene pro Animation.
 * opts: { skeleton (Ziel-Skelett), perspective, fpMode, step (Frames zwischen Paketen), fps, onProgress }
 * Rückgabe: [{ scene, info }]
 */
export async function scenesFromFile(file, opts) {
  const { object, animations } = await loadModelFile(file);
  if (!animations.length) throw new Error(`${file.name}: keine Animation gefunden`);
  const { def: srcDef, correction, nameMap } = skeletonFromObject(object, file.name);
  const rt = new Retargeter(srcDef, opts.skeleton);

  // Original-Knochen der Datei → Name in srcDef
  const rawBones = [];
  object.traverse((o) => { if (o.isBone) rawBones.push(o); });
  const toDefName = (b) => nameMap[b.name] || b.name;

  const fps = opts.fps || 30;
  const step = Math.max(1, opts.step || 6);
  const base = file.name.replace(/\.[^.]+$/, '');
  const out = [];
  const clips = animations.filter((c) => c.duration > 0.05 && c.tracks.length);
  if (!clips.length) throw new Error(`${file.name}: Animation ist leer`);
  for (const clip of clips) {
    const mixer = new THREE.AnimationMixer(object);
    const action = mixer.clipAction(clip);
    action.play();
    const frames = Math.max(1, Math.round(clip.duration * fps));
    const times = [];
    for (let f = 0; f < frames; f += step) times.push(f);
    if (times[times.length - 1] !== frames) times.push(frames);

    const packages = [];
    for (let i = 0; i < times.length; i++) {
      const f = times[i];
      mixer.setTime(Math.min(f / fps, clip.duration));
      object.updateMatrixWorld(true);
      const world = new Map(), local = new Map();
      for (const b of rawBones) {
        const n = toDefName(b);
        if (world.has(n)) continue;
        const p = new V3(), q = new Q(), s = new V3();
        b.matrixWorld.decompose(p, q, s);
        world.set(n, {
          q: correction.q.clone().multiply(q),
          p: p.multiplyScalar(correction.s).applyQuaternion(correction.q).add(correction.t),
        });
        local.set(n, b.quaternion.clone());
      }
      const next = times[i + 1];
      packages.push({
        id: uid(),
        name: `Frame ${f}`,
        note: '',
        frames: next !== undefined ? next - f : step,
        pose: rt.apply(world, local),
      });
      opts.onProgress?.(`${base}: ${i + 1}/${times.length}`);
      if (i % 8 === 7) await new Promise((r) => setTimeout(r, 0)); // Oberfläche nicht einfrieren
    }
    mixer.stopAllAction();
    mixer.uncacheRoot(object);

    const name = clips.length > 1 ? `${base} – ${clip.name || 'Animation'}` : base;
    const scene = newScene(name, opts.perspective || 'tp', opts.fpMode || 'free', opts.skeleton);
    scene.fps = fps;
    scene.defaultFrames = step;
    scene.packages = packages;
    scene.source = { file: file.name, clip: clip.name || '', frames, mode: rt.direct ? '1:1' : 'retarget' };
    out.push({ scene, info: { direct: rt.direct, frames, packages: packages.length } });
  }
  return out;
}
