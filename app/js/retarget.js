// Posen von einem Skelett auf ein anderes übertragen.
//   • Gleiches Skelett (z. B. Lyra-Animation → Lyra-Referenzskelett): lokale Rotationen werden 1:1 übernommen.
//   • Anderes Skelett (Mixamo, alte Szenen, UE5 ↔ Standard): Retargeting über eine gemeinsame T-Pose,
//     ähnlich wie der IK Retargeter in Unreal.
import * as THREE from 'three';
import { createRig, resetRig, applyTPose, setWorldQuat, setWorldPos, toUEName } from './skeleton.js';

const V3 = THREE.Vector3;
const Q = THREE.Quaternion;
const NO_COMPARE = /^(root|pelvis|ik_|interaction|center_of_mass)/;

export class Retargeter {
  /** srcDef/tgtDef: Skelett-Definitionen im Tool-Raum */
  constructor(srcDef, tgtDef) {
    this.src = createRig(srcDef);
    this.tgt = createRig(tgtDef);
    const ueToSrc = {};
    for (const b of this.src.list) {
      const ue = toUEName(b.name) || b.name;
      if (!ueToSrc[ue]) ueToSrc[ue] = b.name;
    }
    this.map = {};
    for (const b of this.tgt.list) if (ueToSrc[b.name]) this.map[b.name] = ueToSrc[b.name];

    // Gleiches Skelett? → gleiche Knochen und gleiche Knochenlängen
    let same = 0, total = 0;
    for (const b of this.tgt.list) {
      if (NO_COMPARE.test(b.name)) continue;
      total++;
      const s = this.map[b.name];
      if (s && this.src.rest[s].t.distanceTo(this.tgt.rest[b.name].t) < 0.005) same++;
    }
    this.direct = total > 10 && same / total > 0.9;

    // T-Pose als gemeinsame Referenz
    const gS = (ue) => this.src.bones[ueToSrc[ue]] || null;
    const gT = (ue) => this.tgt.bones[ue] || null;
    resetRig(this.src); applyTPose(gS);
    this.srcRef = worldOf(this.src);
    resetRig(this.tgt); applyTPose(gT);
    this.tgtRef = worldOf(this.tgt);
    this.tgtRefLocal = Object.fromEntries(this.tgt.list.map((b) => [b.name, b.quaternion.clone()]));
    resetRig(this.src); resetRig(this.tgt);

    const sp = this.map.pelvis;
    const hs = sp ? this.src.rest[sp].wp.y : 1, ht = this.tgt.rest.pelvis ? this.tgt.rest.pelvis.wp.y : 1;
    this.ratio = hs > 0.01 ? ht / hs : 1;
  }

  /**
   * srcWorld: Map(Quellname → { q, p }) Welt-Rotation/-Position im Tool-Raum
   * srcLocal: Map(Quellname → Quaternion) lokale Rotationen (nur für 1:1)
   * → Pose { bones, pelvis }
   */
  apply(srcWorld, srcLocal = null) {
    const { tgt } = this;
    const pel = tgt.bones.pelvis;
    const sp = this.map.pelvis;
    if (this.direct && srcLocal) {
      resetRig(tgt);
      for (const b of tgt.list) {
        if (b === tgt.root || b === pel) continue;
        const s = this.map[b.name];
        if (s && srcLocal.has(s)) b.quaternion.copy(srcLocal.get(s));
      }
      if (pel && sp && srcWorld.has(sp)) {
        // Becken über Weltkoordinaten: enthält auch Root-Motion
        const w = srcWorld.get(sp);
        setWorldQuat(pel, w.q);
        setWorldPos(pel, w.p.clone().add(tgt.rest.pelvis.wp).sub(this.src.rest[sp].wp));
      }
    } else {
      for (const b of tgt.list) { b.position.copy(tgt.rest[b.name].t); b.quaternion.copy(this.tgtRefLocal[b.name]); }
      tgt.root.updateMatrixWorld(true);
      for (const b of tgt.list) {
        const s = this.map[b.name];
        const w = s && srcWorld.get(s);
        if (!w || b === tgt.root) continue;
        const delta = w.q.clone().multiply(this.srcRef[s].q.clone().invert());
        setWorldQuat(b, delta.multiply(this.tgtRef[b.name].q));
      }
      if (pel && sp && srcWorld.has(sp)) {
        const off = srcWorld.get(sp).p.clone().sub(this.srcRef[sp].p).multiplyScalar(this.ratio);
        setWorldPos(pel, this.tgtRef.pelvis.p.clone().add(off));
      }
    }
    tgt.root.updateMatrixWorld(true);
    const out = { bones: {}, pelvis: pel ? pel.position.toArray().map(r4) : [0, 0, 0] };
    for (const b of tgt.list) out.bones[b.name] = b.quaternion.toArray().map(r6);
    return out;
  }
}

function worldOf(rig) {
  rig.root.updateMatrixWorld(true);
  const out = {};
  for (const b of rig.list) out[b.name] = { q: b.getWorldQuaternion(new Q()), p: b.getWorldPosition(new V3()) };
  return out;
}

/** Weltpose eines Rigs als Map für Retargeter.apply */
export function rigWorldMap(rig) {
  rig.root.updateMatrixWorld(true);
  const m = new Map();
  for (const b of rig.list) m.set(b.name, { q: b.getWorldQuaternion(new Q()), p: b.getWorldPosition(new V3()) });
  return m;
}

// ------------------------------------------------------------------ Alte Szenen (Mixamo-Skelett der ersten Versionen)
export function legacySkeleton() {
  const bones = [];
  const add = (n, p, t) => bones.push({ n, p, t, r: [0, 0, 0, 1] });
  add('Hips', null, [0, 0.97, 0]);
  add('Spine', 'Hips', [0, 0.10, 0]);
  add('Spine1', 'Spine', [0, 0.12, 0]);
  add('Spine2', 'Spine1', [0, 0.12, 0]);
  add('Neck', 'Spine2', [0, 0.16, 0]);
  add('Head', 'Neck', [0, 0.09, 0]);
  const F = {
    Index: [[0.095, 0.002, 0.03], [0.04, 0.025]], Middle: [[0.098, 0.002, 0.009], [0.045, 0.028]],
    Ring: [[0.093, 0.002, -0.012], [0.042, 0.026]], Pinky: [[0.085, 0.0, -0.031], [0.033, 0.021]],
  };
  const td = [0.76, -0.22, 0.61];
  for (const [side, x] of [['Left', 1], ['Right', -1]]) {
    const m = (v) => [v[0] * x, v[1], v[2]];
    add(`${side}Shoulder`, 'Spine2', m([0.06, 0.11, 0]));
    add(`${side}Arm`, `${side}Shoulder`, m([0.11, 0, 0]));
    add(`${side}ForeArm`, `${side}Arm`, m([0.27, 0, 0]));
    add(`${side}Hand`, `${side}ForeArm`, m([0.25, 0, 0]));
    for (const [f, [base, segs]] of Object.entries(F)) {
      add(`${side}Hand${f}1`, `${side}Hand`, m(base));
      add(`${side}Hand${f}2`, `${side}Hand${f}1`, m([segs[0], 0, 0]));
      add(`${side}Hand${f}3`, `${side}Hand${f}2`, m([segs[1], 0, 0]));
    }
    add(`${side}HandThumb1`, `${side}Hand`, m([0.028, -0.014, 0.028]));
    add(`${side}HandThumb2`, `${side}HandThumb1`, m(td.map((v) => v * 0.04)));
    add(`${side}HandThumb3`, `${side}HandThumb2`, m(td.map((v) => v * 0.032)));
    add(`${side}UpLeg`, 'Hips', m([0.09, -0.06, 0]));
    add(`${side}Leg`, `${side}UpLeg`, [0, -0.42, 0]);
    add(`${side}Foot`, `${side}Leg`, [0, -0.41, 0]);
    add(`${side}ToeBase`, `${side}Foot`, [0, -0.06, 0.12]);
  }
  return { id: 'legacy-mixamo', name: 'Alt (Mixamo)', source: 'legacy', bones };
}

/** Szene aus der Zeit vor dem UE5-Skelett? */
export const isLegacyScene = (scene) => !!scene && !scene.skeleton;

/** Wandelt eine alte Szene (Mixamo-Posen) auf das Ziel-Skelett um. Gibt eine neue Szene zurück. */
export function upgradeScene(scene, tgtDef) {
  if (!isLegacyScene(scene)) return scene;
  const out = structuredClone(scene);
  const rt = new Retargeter(legacySkeleton(), tgtDef);
  const src = rt.src;
  for (const p of out.packages || []) {
    if (!p.pose) continue;
    resetRig(src);
    for (const b of src.list) { const q = p.pose.bones?.[b.name]; if (q) b.quaternion.fromArray(q); }
    if (p.pose.hips) src.bones.Hips.position.fromArray(p.pose.hips);
    p.pose = rt.apply(rigWorldMap(src));
  }
  out.skeleton = tgtDef;
  out.poseFormat = 2;
  return out;
}

/** Szene (beliebiges Skelett) auf ein anderes Skelett umrechnen */
export function convertScene(scene, tgtDef) {
  if (!scene.skeleton) return upgradeScene(scene, tgtDef);
  const out = structuredClone(scene);
  const rt = new Retargeter(scene.skeleton, tgtDef);
  const src = rt.src;
  for (const p of out.packages || []) {
    if (!p.pose) continue;
    resetRig(src);
    for (const b of src.list) { const q = p.pose.bones?.[b.name]; if (q) b.quaternion.fromArray(q); }
    if (p.pose.pelvis && src.bones.pelvis) src.bones.pelvis.position.fromArray(p.pose.pelvis);
    src.root.updateMatrixWorld(true);
    const local = new Map(src.list.map((b) => [b.name, b.quaternion.clone()]));
    p.pose = rt.apply(rigWorldMap(src), local);
  }
  out.skeleton = tgtDef;
  out.poseFormat = 2;
  return out;
}

const r4 = (x) => Math.round(x * 1e4) / 1e4;
const r6 = (x) => Math.round(x * 1e6) / 1e6;
