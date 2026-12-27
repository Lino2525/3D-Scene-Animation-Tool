// Neutrale Gliederpuppe auf UE5-Mannequin-Skelett.
// Die Figur wird aus einer Skelett-Definition gebaut (Standard oder aus Unreal importiert):
// ein einziges SkinnedMesh, jeder Körperteil starr an einen Knochen gebunden.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import {
  defaultSkeleton, createRig, resetRig, setWorldQuat, setWorldPos, aimBone, alignHand, handBasis, applyTPose,
  SIDES, FINGERS, BONE_LABELS, boneLabel, isHandBone, sideOf, skeletonHeight,
} from './skeleton.js';
import { createWeaponInstance } from './weapons.js';

export { BONE_LABELS, boneLabel, isHandBone, sideOf };
export const BASE_COLOR = new THREE.Color(0xd6d6d6);

// Echte Meshes aus den Referenzdateien, je Skelett-ID und Perspektive: 'fp' = Ich-Arme, 'tp' = ganzer Körper
const REF_MESHES = new Map();
const refKey = (skeletonId, perspective) => `${skeletonId}|${perspective}`;
/** object = geladene glTF-Szene mit SkinnedMesh(es) auf demselben Skelett */
export function registerReferenceMesh(skeletonId, perspective, object) { REF_MESHES.set(refKey(skeletonId, perspective), object); }
export const hasReferenceMesh = (skeletonId, perspective) => REF_MESHES.has(refKey(skeletonId, perspective));

/** Für jeden Vertex den Knochen mit dem größten Gewicht (für Auswahl + Hervorhebung) */
function dominantJoints(geo) {
  const si = geo.attributes.skinIndex, sw = geo.attributes.skinWeight;
  const dom = new Uint16Array(si.count);
  for (let i = 0; i < si.count; i++) {
    let best = 0, bw = -1;
    for (let c = 0; c < 4; c++) { const w = sw.getComponent(i, c); if (w > bw) { bw = w; best = si.getComponent(i, c); } }
    dom[i] = best;
  }
  return dom;
}
const V3 = THREE.Vector3;
const Q = THREE.Quaternion;
const UP = new V3(0, 1, 0);
const DEG = THREE.MathUtils.degToRad;

/**
 * kind: 'tp' (ganze Figur), 'fp-free' (First Person, nur Arme). Waffen kommen per setWeapon() dazu.
 * def:  Skelett-Definition (siehe skeleton.js), Standard = UE5-Mannequin mit bisherigen Proportionen
 */
export function createMannequin(kind = 'tp', def = null) {
  def = def || defaultSkeleton();
  const armsOnly = kind.startsWith('fp');
  const rig = createRig(def);
  const { bones, list: boneList } = rig;
  const get = (n) => bones[n] || null;
  const W = (n) => (rig.rest[n] ? rig.rest[n].wp.clone() : null);
  const boneIndex = Object.fromEntries(boneList.map((b, i) => [b.name, i]));
  const k = skeletonHeight(rig) / 1.78; // Größenfaktor für Dicken

  // ---------------------------------------------------------------- Geometrie (Ruhepose, Welt)
  const parts = [];
  const add = (geo, bone) => {
    if (!(bone in boneIndex)) return;
    const n = geo.attributes.position.count;
    const idx = new Uint16Array(n * 4);
    const wts = new Float32Array(n * 4);
    for (let i = 0; i < n; i++) { idx[i * 4] = boneIndex[bone]; wts[i * 4] = 1; }
    geo.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(idx, 4));
    geo.setAttribute('skinWeight', new THREE.Float32BufferAttribute(wts, 4));
    parts.push(geo);
  };
  const sphereGeo = (r) => new THREE.SphereGeometry(1, r < 0.02 ? 10 : 24, r < 0.02 ? 8 : 16);
  /** Ellipsoid mit Halbachsen rx/ry/rz entlang der Achsen ax/ay/az (Standard: Welt) */
  const ellipsoid = (bone, c, rx, ry, rz, ax = null, ay = null) => {
    if (!c) return;
    const g = sphereGeo(Math.max(rx, ry, rz)).scale(rx, ry, rz);
    if (ax) {
      const x = ax.clone().normalize();
      const z = new V3().crossVectors(x, ay).normalize();
      const y = new V3().crossVectors(z, x);
      g.applyMatrix4(new THREE.Matrix4().makeBasis(x, y, z));
    }
    add(g.translate(c.x, c.y, c.z), bone);
  };
  const sphere = (bone, c, r) => ellipsoid(bone, c, r, r, r);
  const limb = (bone, a, b, ra, rb) => {
    if (!a || !b) return;
    const dir = b.clone().sub(a);
    const len = dir.length();
    if (len < 1e-4) return;
    const g = new THREE.CylinderGeometry(rb, ra, len, ra < 0.02 ? 10 : 18, 1, true);
    g.applyQuaternion(new Q().setFromUnitVectors(UP, dir.normalize()));
    const m = a.clone().add(b).multiplyScalar(0.5);
    add(g.translate(m.x, m.y, m.z), bone);
  };
  const mid = (a, b, t = 0.5) => (a && b ? a.clone().lerp(b, t) : null);
  const firstOf = (...names) => names.find((n) => bones[n]);

  if (!armsOnly) {
    // Rumpf aus Becken + Wirbelsäule
    const pel = W('pelvis');
    ellipsoid('pelvis', pel, 0.155 * k, 0.11 * k, 0.105 * k);
    const spine = ['spine_01', 'spine_02', 'spine_03', 'spine_04', 'spine_05'].filter((n) => bones[n]);
    const neck = firstOf('neck_01', 'head');
    const chain = [...spine, neck].filter(Boolean);
    // Radien je nach Höhe im Rumpf (unten schmal, Brust breit)
    const width = (t) => (0.13 + 0.05 * Math.max(0, t - 0.35) / 0.65) * k;
    const depth = (t) => (0.092 + 0.018 * Math.max(0, t - 0.4) / 0.6) * k;
    for (let i = 0; i < chain.length - 1; i++) {
      const a = W(chain[i]), b = W(chain[i + 1]);
      const t = (i + 0.5) / Math.max(1, chain.length - 1);
      const len = a.distanceTo(b);
      const isChest = i === chain.length - 2;
      ellipsoid(chain[i], mid(a, b, isChest ? 0.4 : 0.5), width(t), Math.max(len * 0.85, isChest ? 0.12 * k : 0.05 * k), depth(t));
    }
    const head = W('head');
    if (neck && head) limb(firstOf('neck_01', 'neck_02', 'head'), W(neck).add(new V3(0, -0.03 * k, 0)), head.clone().add(new V3(0, 0.02 * k, 0)), 0.048 * k, 0.042 * k);
    if (bones.neck_02 && head) limb('neck_02', W('neck_02'), head, 0.044 * k, 0.042 * k);
    if (head) {
      ellipsoid('head', head.clone().add(new V3(0, 0.095 * k, 0)), 0.088 * k, 0.112 * k, 0.1 * k);
      ellipsoid('head', head.clone().add(new V3(0, 0.035 * k, 0.035 * k)), 0.068 * k, 0.06 * k, 0.068 * k);
      ellipsoid('head', head.clone().add(new V3(0, 0.085 * k, 0.098 * k)), 0.014 * k, 0.022 * k, 0.016 * k);
    }
  }

  for (const s of SIDES) {
    const B = (n) => `${n}_${s}`;
    // Arm
    if (bones[B('clavicle')]) limb(B('clavicle'), mid(W(B('clavicle')), W(B('upperarm')), 0.2), W(B('upperarm')), 0.038 * k, 0.04 * k);
    sphere(B('upperarm'), W(B('upperarm')), 0.058 * k);
    limb(B('upperarm'), W(B('upperarm')), W(B('lowerarm')), 0.05 * k, 0.04 * k);
    sphere(B('lowerarm'), W(B('lowerarm')), 0.042 * k);
    limb(B('lowerarm'), W(B('lowerarm')), W(B('hand')), 0.04 * k, 0.03 * k);
    sphere(B('hand'), W(B('hand')), 0.031 * k);
    // Handfläche
    resetRig(rig);
    const hb = handBasis(get, s);
    if (hb) {
      const hand = W(B('hand'));
      const knuck = W(B('middle_01')) || hand.clone().addScaledVector(hb.along, 0.1 * k);
      const palmLen = hand.distanceTo(knuck);
      ellipsoid(B('hand'), hand.clone().addScaledVector(hb.along, palmLen * 0.55), palmLen * 0.58, 0.022 * k, 0.05 * k, hb.along, hb.normal.clone().negate());
    }
    // Finger
    for (const f of FINGERS) {
      const j = [1, 2, 3].map((i) => W(B(`${f}_0${i}`)));
      if (!j[0] || !j[1] || !j[2]) continue;
      const tipDir = j[2].clone().sub(j[1]);
      const tip = j[2].clone().add(tipDir.multiplyScalar(f === 'thumb' ? 0.9 : 0.85));
      const r0 = (f === 'thumb' ? 0.011 : f === 'pinky' ? 0.008 : 0.0093) * k;
      if (f === 'thumb' && hb) limb(B('thumb_01'), W(B('hand')).addScaledVector(hb.along, 0.012 * k), j[0], 0.016 * k, r0 * 1.1);
      for (let i = 0; i < 3; i++) {
        const rr = r0 * (1 - i * 0.09);
        sphere(B(`${f}_0${i + 1}`), j[i], rr * 1.05);
        limb(B(`${f}_0${i + 1}`), j[i], i < 2 ? j[i + 1] : tip, rr, rr * 0.92);
      }
      sphere(B(`${f}_03`), tip, r0 * 0.75);
    }
    if (armsOnly) continue;
    // Bein
    sphere(B('thigh'), W(B('thigh')), 0.078 * k);
    limb(B('thigh'), W(B('thigh')), W(B('calf')), 0.076 * k, 0.052 * k);
    sphere(B('calf'), W(B('calf')), 0.052 * k);
    limb(B('calf'), W(B('calf')), W(B('foot')), 0.05 * k, 0.035 * k);
    sphere(B('foot'), W(B('foot')), 0.038 * k);
    const foot = W(B('foot')), ball = W(B('ball'));
    if (foot && ball) {
      const fwd = ball.clone().sub(foot);
      fwd.y = 0;
      fwd.normalize();
      const ground = Math.min(foot.y, ball.y) - 0.02 * k;
      const heel = foot.clone().setY(ground + 0.036 * k).addScaledVector(fwd, -0.04 * k);
      const toe = ball.clone().setY(ground + 0.022 * k);
      ellipsoid(B('foot'), mid(heel, toe), heel.distanceTo(toe) * 0.62, 0.036 * k, 0.046 * k, fwd, UP);
      ellipsoid(B('ball'), toe.clone().addScaledVector(fwd, 0.035 * k), 0.045 * k, 0.022 * k, 0.043 * k, fwd, UP);
    }
  }

  const material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6, metalness: 0.0 });
  const root = new THREE.Group();
  root.name = 'Mannequin';
  root.add(rig.root);
  resetRig(rig);
  root.updateMatrixWorld(true);

  const meshes = [];
  // Mit Referenzdatei: die echten Meshes aus Unreal statt der Gliederpuppe (Ich-Arme bzw. ganzer Körper)
  const ref = def ? REF_MESHES.get(refKey(def.id, armsOnly ? 'fp' : 'tp')) : null;
  if (ref) {
    ref.traverse((o) => {
      if (!o.isSkinnedMesh) return;
      const boneArr = o.skeleton.bones.map((b) => bones[b.name]);
      if (boneArr.some((b) => !b)) return;
      const g = o.geometry.clone();
      g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(g.attributes.position.count * 3), 3));
      const m = new THREE.SkinnedMesh(g, material);
      m.name = o.name || 'ReferenzMesh';
      m.frustumCulled = false;
      m.boundingSphere = new THREE.Sphere(new V3(0, 1, 0), 4);
      m.userData.dom = dominantJoints(g);
      root.add(m);
      m.bind(new THREE.Skeleton(boneArr, o.skeleton.boneInverses.map((x) => x.clone())), o.bindMatrix.clone());
      meshes.push(m);
    });
  }
  if (!meshes.length) {
    const geometry = mergeGeometries(parts, false);
    geometry.setAttribute('color', new THREE.BufferAttribute(new Float32Array(geometry.attributes.position.count * 3), 3));
    const m = new THREE.SkinnedMesh(geometry, material);
    m.name = 'MannequinMesh';
    m.frustumCulled = false;
    m.boundingSphere = new THREE.Sphere(new V3(0, 1, 0), 4);
    m.userData.dom = Uint16Array.from({ length: geometry.attributes.skinIndex.count }, (_, i) => geometry.attributes.skinIndex.getX(i));
    root.add(m);
    m.bind(new THREE.Skeleton(boneList));
    meshes.push(m);
  }
  const mesh = meshes[0];

  // ---------------------------------------------------------------- Hand-Achsen (aus der Ruhepose)
  // Für jedes Fingerglied: Krümm-Achse (Richtung Handfläche) und Spreiz-Achse, im lokalen Knochen-Raum
  const fingerAxes = {};
  for (const s of SIDES) {
    const hb = handBasis(get, s);
    if (!hb) continue;
    for (const f of FINGERS) {
      for (let i = 1; i <= 3; i++) {
        const n = `${f}_0${i}_${s}`, c = i < 3 ? `${f}_0${i + 1}_${s}` : null;
        if (!bones[n]) continue;
        const d = c && bones[c] ? W(c).sub(W(n)).normalize() : W(n).sub(W(`${f}_0${i - 1}_${s}`) || W(`hand_${s}`)).normalize();
        const inv = rig.rest[n].wq.clone().invert();
        let toward = hb.normal.clone(); // Finger krümmen sich zur Handfläche hin (Normale zeigt aus der Handfläche)
        if (f === 'thumb') toward = toward.multiplyScalar(0.6).addScaledVector(hb.along, 0.3).addScaledVector(hb.across, -0.6).normalize();
        const curl = new V3().crossVectors(d, toward).normalize().applyQuaternion(inv);
        const spread = new V3().crossVectors(d, hb.across.clone().negate()).normalize().applyQuaternion(inv);
        fingerAxes[n] = { curl, spread };
      }
    }
  }

  // Ego-Auge relativ zum Kopf (aus der Ruhepose)
  const headRest = rig.rest.head || rig.rest.neck_01;
  const eye = headRest ? {
    offset: new V3(0, 0.1 * k, 0.09 * k).applyQuaternion(headRest.wq.clone().invert()),
    fwd: new V3(0, 0, 1).applyQuaternion(headRest.wq.clone().invert()),
    up: new V3(0, 1, 0).applyQuaternion(headRest.wq.clone().invert()),
  } : null;
  const headBone = bones.head || bones.neck_01;

  const pelvis = bones.pelvis || boneList[1] || boneList[0];
  const r4 = (x) => Math.round(x * 1e4) / 1e4;
  const r6 = (x) => Math.round(x * 1e6) / 1e6;

  const api = {
    root, mesh, meshes, pickables: meshes, bones, boneList, kind, def, rig,
    realMesh: meshes[0].name !== 'MannequinMesh',
    skeleton: mesh.skeleton,
    weapon: null,        // Instanz der gewählten Waffe (weapons.js) oder null
    weaponName: null,
    rest: rig.rest,
    pelvisName: pelvis.name,

    /** Getroffener Knochen; Twist-Knochen zählen zu ihrem Glied (Oberarm, Unterarm, Ober-/Unterschenkel) */
    boneFromHit(hit) {
      const b = hit.object.skeleton.bones[hit.object.userData.dom[hit.face.a]];
      return bones[posableName(b.name)] || b;
    },

    /** Zu welcher IK-Kette gehört ein Knochen? → { side, kind: 'arm' | 'leg', end } oder null */
    ikChain(name) {
      const s = sideOf(name);
      if (!s) return null;
      if (/^(clavicle|upperarm|lowerarm|hand|thumb|index|middle|ring|pinky)_/.test(posableName(name))) return bones[`hand_${s}`] ? { side: s, kind: 'arm', end: `hand_${s}` } : null;
      if (/^(thigh|calf|foot|ball)_/.test(posableName(name))) return bones[`foot_${s}`] ? { side: s, kind: 'leg', end: `foot_${s}` } : null;
      return null;
    },

    /** Hand/Fuß an eine Weltposition ziehen; Ober-/Unterarm (bzw. -schenkel) folgen, Ellbogen/Knie behalten ihre Richtung */
    solveLimbIK(side, kind, target) {
      const [u, m, e] = kind === 'leg' ? ['thigh', 'calf', 'foot'] : ['upperarm', 'lowerarm', 'hand'];
      solve2(get(`${u}_${side}`), get(`${m}_${side}`), get(`${e}_${side}`), target, null, true, kind === 'leg' ? new V3(0, 0, 1) : new V3(0, -1, -0.3));
    },

    setHighlights(map = {}) {
      for (const m of meshes) {
        const c = m.geometry.attributes.color, dom = m.userData.dom, sb = m.skeleton.bones;
        for (let i = 0; i < c.count; i++) {
          const col = map[posableName(sb[dom[i]].name)] || BASE_COLOR;
          c.setXYZ(i, col.r, col.g, col.b);
        }
        c.needsUpdate = true;
      }
    },

    /** Pose = lokale Rotationen aller Knochen + Beckenposition */
    getPose() {
      // ungerundet: unbewegte Knochen bleiben exakt auf der Ruhepose
      const out = { bones: {}, pelvis: pelvis.position.toArray() };
      for (const b of boneList) out.bones[b.name] = b.quaternion.toArray();
      if (wState) out.weapon = structuredClone(wState);
      return out;
    },

    setPose(pose) {
      if (!pose) return;
      for (const b of boneList) {
        const q = pose.bones?.[b.name];
        if (q) b.quaternion.fromArray(q); else b.quaternion.copy(rig.rest[b.name].q);
        b.position.copy(rig.rest[b.name].t);
      }
      if (pose.pelvis) pelvis.position.fromArray(pose.pelvis);
      root.updateMatrixWorld(true);
      api.setWeaponState(pose.weapon);
    },

    setRestPose() { resetRig(rig); root.updateMatrixWorld(true); },

    setTPose() { resetRig(rig); applyTPose(get); root.updateMatrixWorld(true); },

    setAPose() {
      if (def.exact) { api.setRestPose(); return; } // Referenz aus Unreal: Ruhepose ist bereits die A-Pose
      api.setTPose();
      for (const s of SIDES) {
        const x = s === 'l' ? 1 : -1;
        aimBone(get(`upperarm_${s}`), get(`lowerarm_${s}`), new V3(0.57 * x, -0.82, 0));
        aimBone(get(`lowerarm_${s}`), get(`hand_${s}`), new V3(0.52 * x, -0.84, 0.15));
        alignHand(get, s, new V3(0.45 * x, -0.88, 0.15), new V3(-0.88 * x, -0.45, 0));
        api.applyHandPreset(s, 'relaxed');
      }
      root.updateMatrixWorld(true);
    },

    setDefaultPose() {
      if (kind === 'tp') api.setAPose(); else fpPose();
    },

    resetBone(name) {
      const b = bones[name];
      if (!b) return;
      b.quaternion.copy(rig.rest[name].q);
      b.position.copy(rig.rest[name].t);
      root.updateMatrixWorld(true);
    },

    /** Spiegelt an der YZ-Ebene (Welt-Änderungen gegenüber der Ruhepose). mode: 'swap' | 'LtoR' | 'RtoL' */
    mirror(mode = 'swap') {
      root.updateMatrixWorld(true);
      const delta = {};
      for (const b of boneList) delta[b.name] = b.getWorldQuaternion(new Q()).multiply(rig.rest[b.name].wq.clone().invert());
      const m = (q) => new Q(q.x, -q.y, -q.z, q.w);
      const pelW = pelvis.getWorldPosition(new V3());
      for (const b of boneList) {
        const n = b.name, s = sideOf(n);
        const other = s === 'l' ? n.replace(/_l$/, '_r') : s === 'r' ? n.replace(/_r$/, '_l') : n;
        let d = delta[n];
        if (mode === 'swap') d = m(delta[other] || delta[n]);
        else if (mode === 'LtoR' && s === 'r' && delta[other]) d = m(delta[other]);
        else if (mode === 'RtoL' && s === 'l' && delta[other]) d = m(delta[other]);
        setWorldQuat(b, d.clone().multiply(rig.rest[n].wq));
      }
      if (mode === 'swap') setWorldPos(pelvis, pelW.setX(-pelW.x));
      root.updateMatrixWorld(true);
    },

    /** Hand-Vorlage. side: 'l' | 'r' */
    applyHandPreset(side, key) {
      const pr = HAND_PRESETS[key];
      if (pr) setHand(side, pr.curl, pr.spread || [0, 0, 0, 0, 0]);
    },
    setHandCurl(side, f) { setHand(side, [f * 0.9, f, f, f, f], [0, 0, 0, 0, 0]); },
    getHandCurl(side) {
      const b = bones[`middle_01_${side}`];
      if (!b) return 0;
      const q = rig.rest[b.name].q.clone().invert().multiply(b.quaternion);
      return Math.min(1, Math.max(0, (2 * Math.acos(Math.min(1, Math.abs(q.w))) * 180 / Math.PI) / CURL[0]));
    },

    /** Augenposition + Blickrichtung für die Ego-Sicht */
    getEye(pos, quat) {
      if (armsOnly) { pos.copy(FP_EYE).applyMatrix4(root.matrixWorld); quat.copy(FP_LOOK); return; }
      if (!eye) { pos.set(0, 1.66, 0.09); quat.identity(); return; }
      headBone.updateWorldMatrix(true, false);
      pos.copy(eye.offset).applyMatrix4(headBone.matrixWorld);
      const hq = headBone.getWorldQuaternion(new Q());
      const f = eye.fwd.clone().applyQuaternion(hq).normalize();
      const u = eye.up.clone().applyQuaternion(hq);
      // Kamera schaut entlang −Z: Basis (rechts, oben, −vorne)
      const right = new V3().crossVectors(f, u).normalize();
      const up = new V3().crossVectors(right, f).normalize();
      quat.setFromRotationMatrix(new THREE.Matrix4().makeBasis(right, up, f.negate()));
    },
  };

  // ---------------------------------------------------------------- Finger
  function setHand(side, curl, spread) {
    FINGERS.forEach((f, fi) => {
      for (let i = 1; i <= 3; i++) {
        const n = `${f}_0${i}_${side}`;
        const b = bones[n], ax = fingerAxes[n];
        if (!b || !ax) continue;
        const ang = f === 'thumb' ? curl[0] * THUMB_CURL[i - 1] : curl[fi] * CURL[i - 1];
        const q = rig.rest[n].q.clone();
        if (i === 1 && spread[fi]) q.multiply(new Q().setFromAxisAngle(ax.spread, DEG(spread[fi])));
        if (f === 'thumb' && i === 1) q.multiply(new Q().setFromAxisAngle(ax.spread, DEG(curl[0] * 40)));
        q.multiply(new Q().setFromAxisAngle(ax.curl, DEG(ang)));
        b.quaternion.copy(q);
      }
    });
    root.updateMatrixWorld(true);
  }

  // ---------------------------------------------------------------- First Person
  /** 2-Knochen-IK: Handgelenk an target, Ellbogen Richtung pole, Hand nach along/palm ausrichten */
  function solveArm(side, target, pole, along, palm) {
    solve2(get(`upperarm_${side}`), get(`lowerarm_${side}`), get(`hand_${side}`), target, pole, false);
    alignHand(get, side, along, palm);
  }
  /** 2-Knochen-IK. pole = Richtung, in die das Mittelgelenk zeigt (null = aktuelle Richtung beibehalten) */
  function solve2(arm, fore, hand, target, pole, keepEndRotation, fallbackPole = new V3(0, -1, -0.3)) {
    if (!arm || !fore || !hand) return;
    root.updateMatrixWorld(true);
    const endRot = keepEndRotation ? hand.getWorldQuaternion(new Q()) : null;
    if (!pole) {
      const s0 = arm.getWorldPosition(new V3()), e0 = fore.getWorldPosition(new V3()), h0 = hand.getWorldPosition(new V3());
      const line = h0.clone().sub(s0).normalize();
      pole = e0.clone().sub(s0);
      pole.addScaledVector(line, -pole.dot(line));
      if (pole.lengthSq() < 1e-6) pole = fallbackPole.clone(); // gestreckt: Ellbogen nach unten, Knie nach vorne
    }
    const S = arm.getWorldPosition(new V3());
    const a = fore.getWorldPosition(new V3()).distanceTo(S);
    const b = hand.getWorldPosition(new V3()).distanceTo(fore.getWorldPosition(new V3()));
    const toT = target.clone().sub(S);
    const d = Math.min(toT.length(), a + b - 1e-4);
    const dir = toT.normalize();
    const al = (a * a - b * b + d * d) / (2 * d);
    const h = Math.sqrt(Math.max(0, a * a - al * al));
    const perp = pole.clone().addScaledVector(dir, -pole.dot(dir)).normalize();
    const E = S.clone().addScaledVector(dir, al).addScaledVector(perp, h);
    const T = S.clone().addScaledVector(dir, d);
    aimBone(arm, fore, E.clone().sub(S));
    aimBone(fore, hand, T.clone().sub(E));
    if (endRot) setWorldQuat(hand, endRot);
    root.updateMatrixWorld(true);
  }
  const n = (x, y, z) => new V3(x, y, z).normalize();
  // Kamera wie im Spiel (DENSK): Auge = Kopfknochen der Ruhepose + (0, −2,6 cm, −0,7 cm),
  // Blick geradeaus +Z, ohne Neigung/Rollen. Beim Mannequin: Kopf 162,6 cm → Auge 160 cm.
  const headW = W('head');
  const FP_EYE = headW ? headW.clone().add(new V3(0, -0.026, -0.007)) : new V3(0, 1.6 * k, 0);
  const FP_LOOK = new Q().setFromAxisAngle(UP, Math.PI); // Kamera schaut entlang −Z, Figur nach +Z
  /** Punkt im Kamera-Raum (rechts, oben, vorne in Metern) → Welt */
  const CAM = (r, u, f) => FP_EYE.clone().add(new V3(-r, u, f));
  function fpPose() {
    // nur Arme/Hände ausrichten, Rumpf und Beine bleiben in der Ruhepose
    resetRig(rig);
    applyTPose(get, { legs: false });
    root.updateMatrixWorld(true);
    solveArm('l', CAM(-0.19, -0.14, 0.55), n(0.6, -1, -0.3), n(-0.2, -0.05, 1), n(-0.45, -1, 0.1));
    solveArm('r', CAM(0.19, -0.14, 0.55), n(-0.6, -1, -0.3), n(0.2, -0.05, 1), n(0.45, -1, 0.1));
    api.applyHandPreset('l', 'relaxed');
    api.applyHandPreset('r', 'relaxed');
    root.updateMatrixWorld(true);
  }

  // ---------------------------------------------------------------- Waffe
  // Zustand je Pose (wird mit der Pose gespeichert, nicht exportiert):
  //   anchor: 'r' | 'l' | null   – an welcher Hand die Waffe hängt (null = steht frei im Raum)
  //   grips:  { r, l }           – Griffpunkt je Hand (z. B. 'GripR', 'GripL') oder null = frei
  //   offset: [px,py,pz,qx,qy,qz,qw] – nur bei „Connect“: Waffe relativ zur Hand, wie beim Verbinden
  //   world:  [...]              – nur bei anchor = null: Lage der Waffe (Wurzel = GripR)
  //   poles:  { r, l }           – Pol-Punkte (Ellbogen-Richtung) für die Hand-IK
  // Anker-Hand mit Griff: Waffe sitzt mit dem Griffpunkt genau auf dem Handknochen (wie im Spiel).
  // Andere Hand mit Griff: wird per Zwei-Knochen-IK in Position und Drehung auf ihren Griffpunkt gestellt.
  const M4 = THREE.Matrix4;
  const ONE = new V3(1, 1, 1);
  let wState = null;
  const defaultWeaponState = () => {
    // Waffe ohne Griffpunkte (z. B. Axt): steht zuerst frei an der rechten Hand – ausrichten, dann „Connect“
    if (api.weapon?.free && bones.hand_r) {
      const p = handM('r').elements;
      return { anchor: null, grips: { r: null, l: null }, poles: {}, world: [p[12], p[13], p[14], 0, 0, 0, 1] };
    }
    return { anchor: 'r', grips: { r: 'GripR', l: null }, poles: {} };
  };
  const toArr = (m) => { const p = new V3(), q = new Q(), sc = new V3(); m.decompose(p, q, sc); return [...p.toArray(), ...q.toArray()]; };
  const fromArr = (a) => new M4().compose(new V3(a[0], a[1], a[2]), new Q(a[3], a[4], a[5], a[6]).normalize(), ONE);
  const handM = (side) => { const b = bones[`hand_${side}`]; b.updateWorldMatrix(true, false); return b.matrixWorld.clone(); };
  const other = (side) => (side === 'r' ? 'l' : 'r');
  const sock = (g) => (api.weapon && g ? api.weapon.sockets[g] || null : null);

  /** Lage der Waffen-Wurzel (Welt) aus Anker + Griff */
  function anchorOffset() {
    if (wState.offset) return fromArr(wState.offset);
    const g = sock(wState.grips?.[wState.anchor]);
    return g ? g.clone().invert() : new M4();
  }
  function weaponWorld() {
    if (!wState) return new M4();
    if (wState.anchor && bones[`hand_${wState.anchor}`]) return handM(wState.anchor).multiply(anchorOffset());
    if (wState.world) return fromArr(wState.world);
    return bones.hand_r ? handM('r') : new M4();
  }
  function syncWeapon() {
    if (!api.weapon || !wState) return;
    root.updateMatrixWorld(true);
    api.weapon.root.matrix.copy(root.matrixWorld.clone().invert().multiply(weaponWorld()));
    api.weapon.root.updateMatrixWorld(true);
  }
  /** Hand per IK in Position UND Drehung auf eine Weltmatrix stellen; pole = Punkt, zu dem der Ellbogen zeigt */
  function placeHand(side, M, pole) {
    const up = get(`upperarm_${side}`), lo = get(`lowerarm_${side}`), ha = get(`hand_${side}`);
    if (!up || !lo || !ha) return;
    const p = new V3(), q = new Q(), sc = new V3();
    M.decompose(p, q, sc);
    root.updateMatrixWorld(true);
    const poleDir = pole ? new V3().fromArray(pole).sub(up.getWorldPosition(new V3())) : null;
    solve2(up, lo, ha, p, poleDir, false);
    setWorldQuat(ha, q);
    root.updateMatrixWorld(true);
    return ha.getWorldPosition(new V3()).distanceTo(p); // > 0: Ziel außer Reichweite
  }
  const reach = { l: 0, r: 0 };
  /** Hände mit Griff (außer der Anker-Hand) auf ihre Griffpunkte rechnen */
  function solveGrips() {
    if (!api.weapon || !wState) return;
    syncWeapon();
    const W = weaponWorld();
    for (const s of ['r', 'l']) {
      reach[s] = 0;
      if (s === wState.anchor) continue;
      const g = sock(wState.grips?.[s]);
      if (g) reach[s] = placeHand(s, W.clone().multiply(g), wState.poles?.[s]);
    }
    syncWeapon();
  }
  /** Hand `side` lässt los: Waffe hängt dann an der anderen Hand (falls am Griff) oder steht frei – ohne zu springen */
  function release(side, W) {
    const o = other(side);
    delete wState.offset;
    if (sock(wState.grips?.[o])) { wState.anchor = o; delete wState.world; } else { wState.anchor = null; wState.world = toArr(W); }
  }
  /** Pol-Punkt aus der aktuellen Ellbogen-Stellung (behält das Aussehen bei) */
  function polePoint(side) {
    const S = get(`upperarm_${side}`).getWorldPosition(new V3());
    const E = get(`lowerarm_${side}`).getWorldPosition(new V3());
    const H = get(`hand_${side}`).getWorldPosition(new V3());
    const dir = E.clone().sub(S.clone().add(H).multiplyScalar(0.5));
    if (dir.lengthSq() < 1e-6) dir.set(side === 'r' ? -0.5 : 0.5, -1, -0.2);
    return E.addScaledVector(dir.normalize(), 0.25).toArray();
  }

  Object.assign(api, {
    /** Waffe wählen (Name aus weapons.js) oder null. Lage: Standard = rechte Hand am Griff */
    setWeapon(name) {
      name = name || null;
      if (api.weaponName === name) return;
      if (api.weapon) root.remove(api.weapon.root);
      api.weapon = name ? createWeaponInstance(name) : null;
      api.weaponName = name;
      if (api.weapon) root.add(api.weapon.root);
      wState = name ? defaultWeaponState() : null;
      syncWeapon();
    },
    setWeaponState(st) {
      if (!api.weaponName) { wState = null; return; }
      wState = st ? structuredClone(st) : defaultWeaponState();
      wState.grips ||= { r: null, l: null };
      wState.poles ||= {};
      syncWeapon();
    },
    getWeaponState: () => (wState ? structuredClone(wState) : null),
    weaponMatrix: () => weaponWorld(),
    weaponMeshes: () => api.weapon?.meshes || [],
    syncWeapon,
    solveGrips,

    /** Griff einer Hand setzen (Socket-Name) oder lösen (null). Die Waffe bleibt dabei, wo sie ist. */
    setGrip(side, g) {
      if (!wState) return;
      const W = weaponWorld();
      if (g && sock(g)) {
        if (!wState.poles[side]) wState.poles[side] = polePoint(side);
        wState.grips[side] = g;
        placeHand(side, W.clone().multiply(sock(g)), wState.poles[side]);
        // die rechte Hand am Griff trägt die Waffe (wie im Spiel); links nur, wenn sie ohnehin Anker war
        if (side === 'r' || wState.anchor === side || !wState.anchor) { wState.anchor = side; delete wState.offset; delete wState.world; }
      } else {
        wState.grips[side] = null;
        if (wState.anchor === side) release(side, W);
      }
      solveGrips();
    },

    /** Connect: Waffe hängt ab jetzt starr an dieser Hand – so, wie sie gerade zueinander stehen. Nochmal = lösen. */
    toggleConnect(side) {
      if (!wState || !bones[`hand_${side}`]) return false;
      const W = weaponWorld();
      if (wState.anchor === side) {
        wState.grips[side] = null;
        release(side, W);
      } else {
        wState.anchor = side;
        wState.grips[side] = null;
        wState.offset = toArr(handM(side).invert().multiply(W));
        delete wState.world;
      }
      solveGrips();
      return wState.anchor === side;
    },
    isConnected: (side) => !!wState && wState.anchor === side,

    /** Waffe an eine Weltlage bewegen: die tragende Hand folgt per IK, Hände am Griff ebenso */
    moveWeapon(M) {
      if (!wState) return;
      if (wState.anchor) {
        const s = wState.anchor;
        placeHand(s, M.clone().multiply(anchorOffset().invert()), wState.poles[s]);
      } else wState.world = toArr(M);
      solveGrips();
    },

    /** Pol-Punkt (Ellbogen-Richtung) einer Hand verschieben */
    setPole(side, arr) {
      if (!wState) return;
      wState.poles[side] = arr;
      if (wState.anchor === side) placeHand(side, handM(side), arr); // Hand bleibt, nur der Ellbogen dreht
      solveGrips();
    },
    getPole: (side) => wState?.poles?.[side] || null,
    /** Wie weit eine Hand am Griff ihr Ziel verfehlt (m), weil der Arm zu kurz ist */
    gripMiss: (side) => reach[side] || 0,
    ensurePole(side) { if (wState && !wState.poles[side]) wState.poles[side] = polePoint(side); return wState?.poles[side]; },

    /**
     * Haltung wie im Spiel, 1:1 aus dem laufenden Spiel aufgenommen (extras.densk.game_holds der Waffendatei):
     * 'normal' = Waffennormalhaltung (locker, ohne rechte Maustaste), 'aim' = Zielen (rechte Maustaste), ohne Atmen und Schwanken. Waffe und alle Knochen
     * (Finger eingeschlossen) stehen relativ zum Auge wie im Spiel. Das Spiel bewegt Schlüsselbeine und Mittelhand-
     * knochen bis 0,7 cm gegenüber der Ruhepose; die Hände kommen deshalb per IK exakt auf ihre Griffe (Ellbogen-
     * Richtung aus der Haltung). Danach hängt die Waffe wie gewohnt an der rechten Hand.
     * Third Person: der Körper, den Mitspieler sehen (game_holds[mode].body); wie im Spiel hängt die Waffe mit GripR an
     * der rechten Hand und die linke greift GripL, wenn die Waffe einen hat.
     */
    holdWeapon(mode = 'normal') {
      const w = api.weapon;
      const h = w?.info?.game_holds?.[mode];
      const pose = armsOnly ? h?.bones : h?.body;
      if (!w || !pose) return false;
      root.updateMatrixWorld(true);
      const origin = armsOnly ? FP_EYE : new V3();
      const toWorld = (t) => root.matrixWorld.clone().multiply(new M4().compose(
        origin.clone().add(new V3().fromArray(t.translation)), new Q().fromArray(t.rotation).normalize(), ONE));
      resetRig(rig);
      for (const b of boneList) { // Eltern vor Kindern
        const t = pose[b.name];
        if (!t) continue;
        const p = new V3(), q = new Q(), sc = new V3();
        toWorld(t).decompose(p, q, sc);
        setWorldQuat(b, q);
        if (b === pelvis) setWorldPos(b, p);
      }
      root.updateMatrixWorld(true);
      const poles = { r: polePoint('r'), l: polePoint('l') };
      if (armsOnly) {
        wState = {
          anchor: null, grips: { r: h.right_grip || null, l: h.left_grip || null }, poles,
          world: toArr(toWorld(h.weapon_model).multiply(w.modelRel.clone().invert())),
        };
      } else {
        wState = { anchor: 'r', grips: { r: 'GripR', l: w.has('GripL') ? 'GripL' : null }, poles };
      }
      solveGrips();
      if (wState.grips.r) { wState.anchor = 'r'; delete wState.world; } // die rechte Hand sitzt jetzt exakt auf ihrem Griff
      syncWeapon();
      return { r: reach.r, l: reach.l };
    },
  });

  api.setHighlights();
  return api;
}
const CURL = [80, 95, 60];
/** Twist-Knochen gehören zum Glied davor (upperarm_twist_01_r → upperarm_r) */
export const posableName = (n) => n.replace(/_twist_0\d/, '');
const THUMB_CURL = [22, 40, 45];

// Reihenfolge: Daumen, Zeige-, Mittel-, Ring-, kleiner Finger. curl 0..1, spread in Grad
export const HAND_PRESETS = {
  open: { label: 'Offen', curl: [0, 0, 0, 0, 0], spread: [0, -6, 0, 5, 10] },
  relaxed: { label: 'Entspannt', curl: [0.15, 0.18, 0.24, 0.3, 0.36], spread: [0, -3, 0, 3, 6] },
  grip: { label: 'Greifen', curl: [0.45, 0.5, 0.55, 0.6, 0.65] },
  fist: { label: 'Faust', curl: [0.9, 1, 1, 1, 1] },
  point: { label: 'Zeigen', curl: [0.8, 0, 1, 1, 1] },
  thumbsUp: { label: 'Daumen hoch', curl: [0, 1, 1, 1, 1] },
  peace: { label: 'Peace', curl: [0.85, 0, 0, 1, 1], spread: [0, -10, 10, 0, 0] },
};
