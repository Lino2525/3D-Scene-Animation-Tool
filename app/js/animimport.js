// Animationen (FBX aus Unreal/Lyra, Mixamo, GLB/glTF) als Szenen importieren
// und ein Referenz-Skelett (z. B. SKM_Manny aus Lyra) laden.
import * as THREE from 'three';
import { FBXLoader } from 'three/addons/loaders/FBXLoader.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { skeletonFromObject, setWorldPos, setWorldQuat } from './skeleton.js';
import { Retargeter } from './retarget.js';
import { newScene } from './store.js';
import { uid } from './common.js';
import { EXPORT_FPS } from './anim.js';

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
    return { object: gltf.scene, animations: gltf.animations || [], densk: denskExtras(buf, ext) };
  }
  throw new Error(`${file.name}: nur .fbx, .glb oder .gltf`);
}

/** extras.densk der ersten Animation (eigener Export) oder null */
function denskExtras(buf, ext) {
  try {
    let json;
    if (ext === 'glb') {
      const len = new DataView(buf).getUint32(12, true);
      json = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 20, len)));
    } else {
      json = JSON.parse(new TextDecoder().decode(buf));
    }
    return json.animations?.[0]?.extras?.densk || null;
  } catch { return null; }
}

/** Export-Dateiname Kategorie_Aktion_Ansicht_Loop|Einmal.glb → Angaben */
function metaFromFileName(name) {
  const parts = name.replace(/\.[^.]+$/, '').split('_');
  if (parts.length < 4) return {};
  return { category: parts[0], action: parts.slice(1, -2).join(' '), view: parts[parts.length - 2], loop: parts[parts.length - 1] === 'Loop' };
}

/** Referenz-Skelett aus einer Datei (z. B. SKM_Manny.fbx) */
export async function skeletonFromFile(file) {
  const { object } = await loadModelFile(file);
  const name = file.name.replace(/\.[^.]+$/, '');
  return skeletonFromObject(object, name).def;
}

/**
 * Eine Datei → eine Szene pro Animation.
 * opts: { skeleton (Ziel-Skelett), perspective, pinHead (First Person: Kopf bleibt am Auge), step (Frames zwischen Paketen), fps, onProgress }
 * Rückgabe: [{ scene, info }]
 */
export async function scenesFromFile(file, opts) {
  const { object, animations, densk } = await loadModelFile(file);
  if (!animations.length) throw new Error(`${file.name}: keine Animation gefunden`);
  const { def: srcDef, correction, nameMap } = skeletonFromObject(object, file.name);
  const rt = new Retargeter(srcDef, opts.skeleton);

  // Original-Knochen der Datei → Name in srcDef
  const rawBones = [];
  object.traverse((o) => { if (o.isBone) rawBones.push(o); });
  const toDefName = (b) => nameMap[b.name] || b.name;

  // Eigener Export (extras.densk) oder ausdrücklich gewünscht: jeder Keyframe wird ein Paket
  const keyframeMode = !!(opts.keyframes ?? densk);
  const fps = keyframeMode ? EXPORT_FPS : (opts.fps || 30);
  const persp = opts.perspective || (densk ? (densk.view === 'TP' ? 'tp' : 'fp') : (opts.fallbackPerspective || 'tp'));
  // First Person: Im Spiel hängt der Körper so an der Kamera, dass der Kopf am Auge sitzt. Bewegt eine fremde
  // Animation Becken/Rumpf/Kopf, würden die Arme aus dem Bild wandern → Pose so verschieben, dass der Kopf in
  // Ruhelage bleibt (wie eine Kamera am Kopf). Eigene Exporte bleiben unverändert.
  const pinHead = persp === 'fp' && !densk && (opts.pinHead ?? true);
  const step = Math.max(1, opts.step || 6);
  const base = file.name.replace(/\.[^.]+$/, '');
  const out = [];
  const clips = animations.filter((c) => c.tracks.length && (keyframeMode || c.duration > 0.05));
  if (!clips.length) throw new Error(`${file.name}: Animation ist leer`);
  for (const clip of clips) {
    const mixer = new THREE.AnimationMixer(object);
    const action = mixer.clipAction(clip);
    action.setLoop(THREE.LoopOnce, 1);   // am Ende den letzten Schlüssel zeigen, nicht wieder den ersten
    action.clampWhenFinished = true;
    action.play();
    const total = Math.max(0, Math.round(clip.duration * fps));
    let times; // in Frames
    if (keyframeMode) {
      const set = new Set();
      for (const t of clip.tracks) for (const x of t.times) set.add(Math.round(x * fps));
      times = [...set].sort((a, b) => a - b);
    } else {
      times = [];
      for (let f = 0; f < Math.max(1, total); f += step) times.push(f);
      if (times[times.length - 1] !== total) times.push(total);
    }

    const sample = (f) => {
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
      const pose = rt.apply(world, local);
      if (pinHead) pinHeadToEye(rt.tgt, pose);
      return pose;
    };
    const poses = [];
    for (let i = 0; i < times.length; i++) {
      poses.push(sample(times[i]));
      opts.onProgress?.(`${base}: ${i + 1}/${times.length}`);
      if (i % 8 === 7) await new Promise((r) => setTimeout(r, 0)); // Oberfläche nicht einfrieren
    }
    mixer.stopAllAction();
    mixer.uncacheRoot(object);

    // Eigener Export: Schluss-Schlüssel (Loop → wieder erste Pose, Einmal → letzte Pose gehalten) ist kein eigenes Paket
    if (keyframeMode && poses.length > 1) {
      const last = poses[poses.length - 1];
      const loop = densk ? !!densk.loop : false;
      if ((loop && samePose(last, poses[0])) || samePose(last, poses[poses.length - 2])) { poses.pop(); }
    }
    const packages = poses.map((pose, i) => {
      const next = times[i + 1] ?? total;
      return {
        id: uid(),
        name: keyframeMode ? `Paket ${i + 1}` : `Frame ${times[i]}`,
        note: '',
        frames: Math.max(1, (next - times[i]) || (keyframeMode ? 12 : step)),
        pose,
      };
    });

    const name = opts.name || (clips.length > 1 ? `${base} – ${clip.name || 'Animation'}` : base);
    const scene = newScene(name, persp, null, opts.skeleton);
    scene.fps = fps;
    scene.defaultFrames = keyframeMode ? 12 : step;
    scene.packages = packages;
    if (densk) {
      const fm = metaFromFileName(file.name);
      scene.export = {
        category: fm.category || '', action: fm.action || base, view: densk.view === 'TP' ? 'TP' : 'FP',
        loop: !!densk.loop, purpose: densk.purpose || '',
      };
      // Waffe + Griffe aus dem eigenen Export (left_hand/right_hand: ab Zeit t an welchem Punkt)
      if (densk.weapon && densk.weapon !== 'keine') {
        scene.weapon = densk.weapon;
        const at = (list, t, def) => {
          let v = def;
          for (const [tt, g] of list || []) if (tt <= t + 1e-4) v = g;
          return v === 'frei' ? null : v;
        };
        packages.forEach((p, i) => {
          const t = times[i] / fps;
          const r = at(densk.right_hand, t, 'GripR'), l = at(densk.left_hand, t, 'frei');
          p.pose.weapon = { anchor: r ? 'r' : (l ? 'l' : 'r'), grips: { r, l }, poles: {} };
          if (!r && !l) p.pose.weapon.grips.r = 'GripR'; // ohne Angabe: wie im Spiel an der rechten Hand
        });
      }
    }
    scene.source = { file: file.name, clip: clip.name || '', frames: total, mode: rt.direct ? '1:1' : 'retarget', keyframes: keyframeMode, pinHead };
    out.push({ scene, info: { direct: rt.direct, frames: total, packages: packages.length, own: !!densk } });
  }
  return out;
}

/** Becken so versetzen/drehen, dass der Kopf genau in seiner Ruhelage (am Auge) liegt; Arme relativ zum Kopf bleiben */
function pinHeadToEye(rig, pose) {
  const head = rig.bones.head, pel = rig.bones.pelvis;
  if (!head || !pel) return;
  rig.root.updateMatrixWorld(true);
  const r = rig.rest.head;
  const H0 = new THREE.Matrix4().compose(r.wp, r.wq, new V3(1, 1, 1));
  const C = H0.multiply(head.matrixWorld.clone().invert());
  const p = new V3(), q = new Q(), s = new V3();
  C.multiply(pel.matrixWorld).decompose(p, q, s);
  setWorldQuat(pel, q.normalize());
  setWorldPos(pel, p);
  pose.bones.pelvis = pel.quaternion.toArray().map((x) => Math.round(x * 1e6) / 1e6);
  pose.pelvis = pel.position.toArray().map((x) => Math.round(x * 1e4) / 1e4);
}

function samePose(a, b) {
  for (const [n, q] of Object.entries(a.bones)) {
    const r = b.bones[n];
    if (!r || Math.abs(q[0] * r[0] + q[1] * r[1] + q[2] * r[2] + q[3] * r[3]) < 1 - 1e-5) return false; // float32-Rauschen (≈ 0,5°) ignorieren
  }
  return !a.pelvis || !b.pelvis || a.pelvis.every((v, i) => Math.abs(v - b.pelvis[i]) < 1e-4);
}
