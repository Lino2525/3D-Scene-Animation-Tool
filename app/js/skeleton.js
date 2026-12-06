// Skelett-Modell (UE5-Mannequin-Benennung).
//
// Eine Skelett-Definition ist reines JSON und wird in jeder Szene mitgespeichert:
//   { id, name, source: 'default' | 'import', bones: [{ n, p, t: [x,y,z], r: [x,y,z,w] }] }
//   n = Knochenname, p = Elternname (null = Wurzel), t/r = lokale Ruhe-Transformation.
//   Eltern stehen immer vor ihren Kindern.
// Tool-Raum: Meter, +Y oben, Figur schaut nach +Z, ihre linke Seite ist +X.
import * as THREE from 'three';

export const SIDES = ['l', 'r'];
export const FINGERS = ['thumb', 'index', 'middle', 'ring', 'pinky'];
const V3 = THREE.Vector3;
const Q = THREE.Quaternion;

// ------------------------------------------------------------------ Standard-Skelett
// UE5-Namen und -Hierarchie, Proportionen wie die bisherige Gliederpuppe (ca. 1,78 m), Ruhepose = T-Pose.
export function defaultSkeleton() {
  const world = {};
  const bones = [];
  const add = (n, p, w) => {
    world[n] = new V3(...w);
    const t = p ? world[n].clone().sub(world[p]) : world[n].clone();
    bones.push({ n, p, t: t.toArray().map(r5), r: [0, 0, 0, 1] });
  };
  add('root', null, [0, 0, 0]);
  add('pelvis', 'root', [0, 0.97, 0]);
  add('spine_01', 'pelvis', [0, 1.03, 0]);
  add('spine_02', 'spine_01', [0, 1.09, 0]);
  add('spine_03', 'spine_02', [0, 1.16, 0]);
  add('spine_04', 'spine_03', [0, 1.24, 0]);
  add('spine_05', 'spine_04', [0, 1.31, 0]);
  add('neck_01', 'spine_05', [0, 1.47, 0]);
  add('neck_02', 'neck_01', [0, 1.515, 0]);
  add('head', 'neck_02', [0, 1.56, 0]);
  for (const s of SIDES) {
    const x = s === 'l' ? 1 : -1;
    const P = (v) => [v[0] * x, v[1], v[2]];
    const H = [0.69, 1.42, 0]; // Handgelenk (linke Seite)
    const h = (dx, dy, dz) => P([H[0] + dx, H[1] + dy, H[2] + dz]);
    add(`clavicle_${s}`, 'spine_05', P([0.06, 1.42, 0]));
    add(`upperarm_${s}`, `clavicle_${s}`, P([0.17, 1.42, 0]));
    add(`lowerarm_${s}`, `upperarm_${s}`, P([0.44, 1.42, 0]));
    add(`hand_${s}`, `lowerarm_${s}`, P(H));
    // Daumen
    const td = new V3(0.76, -0.22, 0.61).normalize();
    const t1 = [0.028, -0.014, 0.028];
    add(`thumb_01_${s}`, `hand_${s}`, h(...t1));
    add(`thumb_02_${s}`, `thumb_01_${s}`, h(t1[0] + td.x * 0.04, t1[1] + td.y * 0.04, t1[2] + td.z * 0.04));
    add(`thumb_03_${s}`, `thumb_02_${s}`, h(t1[0] + td.x * 0.072, t1[1] + td.y * 0.072, t1[2] + td.z * 0.072));
    // Finger mit Mittelhandknochen
    const F = {
      index: { b: [0.095, 0.002, 0.03], l: [0.04, 0.025] },
      middle: { b: [0.098, 0.002, 0.009], l: [0.045, 0.028] },
      ring: { b: [0.093, 0.002, -0.012], l: [0.042, 0.026] },
      pinky: { b: [0.085, 0.0, -0.031], l: [0.033, 0.021] },
    };
    for (const [f, d] of Object.entries(F)) {
      add(`${f}_metacarpal_${s}`, `hand_${s}`, h(0.03, 0.001, d.b[2] * 0.55));
      add(`${f}_01_${s}`, `${f}_metacarpal_${s}`, h(...d.b));
      add(`${f}_02_${s}`, `${f}_01_${s}`, h(d.b[0] + d.l[0], d.b[1], d.b[2]));
      add(`${f}_03_${s}`, `${f}_02_${s}`, h(d.b[0] + d.l[0] + d.l[1], d.b[1], d.b[2]));
    }
    // Bein
    add(`thigh_${s}`, 'pelvis', P([0.09, 0.91, 0]));
    add(`calf_${s}`, `thigh_${s}`, P([0.09, 0.49, 0]));
    add(`foot_${s}`, `calf_${s}`, P([0.09, 0.08, 0]));
    add(`ball_${s}`, `foot_${s}`, P([0.09, 0.02, 0.12]));
  }
  return { id: 'ue5-default-v1', name: 'UE5-Mannequin (Standard)', source: 'default', bones };
}

// ------------------------------------------------------------------ Rig (THREE.Bone-Hierarchie)
/** Baut die Knochen aus einer Definition. Rückgabe: { root, bones: {name: Bone}, list, rest } */
export function createRig(def) {
  const bones = {};
  const list = [];
  let root = null;
  for (const b of def.bones) {
    const bone = new THREE.Bone();
    bone.name = b.n;
    bone.position.fromArray(b.t);
    bone.quaternion.fromArray(b.r);
    bones[b.n] = bone;
    list.push(bone);
    if (b.p && bones[b.p]) bones[b.p].add(bone);
    else if (!root) root = bone;
  }
  root.updateMatrixWorld(true);
  const rest = {};
  for (const b of list) {
    rest[b.name] = {
      t: b.position.clone(),
      q: b.quaternion.clone(),
      wq: b.getWorldQuaternion(new Q()),
      wp: b.getWorldPosition(new V3()),
    };
  }
  return { root, bones, list, rest };
}

/** Ruhe-Pose wiederherstellen */
export function resetRig(rig) {
  for (const b of rig.list) {
    b.position.copy(rig.rest[b.name].t);
    b.quaternion.copy(rig.rest[b.name].q);
  }
  rig.root.updateMatrixWorld(true);
}

// ------------------------------------------------------------------ Welt-Helfer
const _pq = new Q();
/** Weltrotation eines Knochens setzen (Eltern müssen aktuell sein) */
export function setWorldQuat(bone, wq) {
  if (bone.parent) {
    bone.parent.updateWorldMatrix(true, false);
    bone.parent.getWorldQuaternion(_pq);
    bone.quaternion.copy(_pq.invert().multiply(wq));
  } else {
    bone.quaternion.copy(wq);
  }
  bone.updateMatrixWorld(true);
}
/** Weltposition eines Knochens setzen */
export function setWorldPos(bone, wp) {
  const p = wp.clone();
  if (bone.parent) { bone.parent.updateWorldMatrix(true, false); bone.parent.worldToLocal(p); }
  bone.position.copy(p);
  bone.updateMatrixWorld(true);
}
/** Knochen so drehen, dass die Richtung zu child in Weltrichtung dir zeigt (minimale Drehung) */
export function aimBone(bone, child, dir) {
  if (!bone || !child) return;
  bone.updateWorldMatrix(true, true);
  const a = bone.getWorldPosition(new V3());
  const cur = child.getWorldPosition(new V3()).sub(a);
  if (cur.lengthSq() < 1e-10) return;
  const r = new Q().setFromUnitVectors(cur.normalize(), dir.clone().normalize());
  setWorldQuat(bone, r.multiply(bone.getWorldQuaternion(new Q())));
}

/** Handbasis (Fingerrichtung, Handflächen-Normale) einer Hand in Welt-Koordinaten */
export function handBasis(get, side) {
  const hand = get(`hand_${side}`);
  const mid = get(`middle_01_${side}`) || get(`middle_metacarpal_${side}`);
  const idx = get(`index_01_${side}`), pky = get(`pinky_01_${side}`);
  if (!hand || !mid) return null;
  hand.updateWorldMatrix(true, true);
  const h = hand.getWorldPosition(new V3());
  const along = mid.getWorldPosition(new V3()).sub(h).normalize();
  let across = idx && pky ? idx.getWorldPosition(new V3()).sub(pky.getWorldPosition(new V3())) : new V3(0, 0, 1);
  across.addScaledVector(along, -across.dot(along)).normalize();
  const normal = new V3().crossVectors(along, across).multiplyScalar(side === 'l' ? 1 : -1).normalize();
  return { along, across, normal };
}

/** Hand drehen, bis Fingerrichtung/Handfläche den Zielen entsprechen */
export function alignHand(get, side, along, normal) {
  const hand = get(`hand_${side}`);
  const cur = handBasis(get, side);
  if (!hand || !cur) return;
  const m = (a, n) => {
    const x = a.clone().normalize();
    const z = new V3().crossVectors(x, n).normalize();
    const y = new V3().crossVectors(z, x);
    return new THREE.Matrix4().makeBasis(x, y, z);
  };
  const r = new Q().setFromRotationMatrix(m(along, normal).multiply(m(cur.along, cur.normal).transpose()));
  setWorldQuat(hand, r.multiply(hand.getWorldQuaternion(new Q())));
}

/** T-Pose (Arme waagerecht seitlich, Handflächen unten, Beine gerade) – Referenz fürs Retargeting */
export function applyTPose(get, { legs = true } = {}) {
  for (const s of SIDES) {
    const x = s === 'l' ? 1 : -1;
    const out = new V3(x, 0, 0);
    aimBone(get(`upperarm_${s}`), get(`lowerarm_${s}`), out);
    aimBone(get(`lowerarm_${s}`), get(`hand_${s}`), out);
    alignHand(get, s, out, new V3(0, -1, 0));
    for (const f of ['index', 'middle', 'ring', 'pinky']) {
      aimBone(get(`${f}_01_${s}`), get(`${f}_02_${s}`), out);
      aimBone(get(`${f}_02_${s}`), get(`${f}_03_${s}`), out);
    }
    if (!legs) continue;
    const down = new V3(0, -1, 0);
    aimBone(get(`thigh_${s}`), get(`calf_${s}`), down);
    aimBone(get(`calf_${s}`), get(`foot_${s}`), down);
  }
}

// ------------------------------------------------------------------ Namen
// Mixamo → UE5 (für importierte Mixamo-Animationen und alte Szenen)
const MIXAMO = { Hips: 'pelvis', Spine: 'spine_01', Spine1: 'spine_03', Spine2: 'spine_05', Neck: 'neck_01', Head: 'head' };
for (const [side, s] of [['Left', 'l'], ['Right', 'r']]) {
  Object.assign(MIXAMO, {
    [side + 'Shoulder']: `clavicle_${s}`, [side + 'Arm']: `upperarm_${s}`, [side + 'ForeArm']: `lowerarm_${s}`,
    [side + 'Hand']: `hand_${s}`, [side + 'UpLeg']: `thigh_${s}`, [side + 'Leg']: `calf_${s}`,
    [side + 'Foot']: `foot_${s}`, [side + 'ToeBase']: `ball_${s}`,
  });
  for (const [mf, uf] of [['Thumb', 'thumb'], ['Index', 'index'], ['Middle', 'middle'], ['Ring', 'ring'], ['Pinky', 'pinky']]) {
    for (let i = 1; i <= 3; i++) MIXAMO[`${side}Hand${mf}${i}`] = `${uf}_0${i}_${s}`;
  }
}
/** Knochenname (UE5, Mixamo mit/ohne „mixamorig:“) → UE5-Name oder null */
export function toUEName(name) {
  const n = String(name).replace(/^.*[:|]/, '').replace(/^mixamorig\d*_?/i, '');
  if (MIXAMO[n]) return MIXAMO[n];
  const low = n.toLowerCase();
  return /^(root|pelvis|spine_0\d|neck_0\d|head|(clavicle|upperarm|lowerarm|hand|thigh|calf|foot|ball)_[lr]|(thumb|index|middle|ring|pinky)_(0\d|metacarpal)_[lr]|.*twist.*|ik_.*|interaction|center_of_mass)$/.test(low) ? low : null;
}

export const BONE_LABELS = {
  root: 'Wurzel', pelvis: 'Becken (ganze Figur)', spine_01: 'Wirbelsäule 1', spine_02: 'Wirbelsäule 2',
  spine_03: 'Wirbelsäule 3', spine_04: 'Brust unten', spine_05: 'Brust', neck_01: 'Hals', neck_02: 'Hals oben', head: 'Kopf',
};
for (const s of SIDES) {
  const S = s === 'l' ? 'L' : 'R';
  Object.assign(BONE_LABELS, {
    [`clavicle_${s}`]: `Schulter ${S}`, [`upperarm_${s}`]: `Oberarm ${S}`, [`lowerarm_${s}`]: `Unterarm ${S}`,
    [`hand_${s}`]: `Hand ${S}`, [`thigh_${s}`]: `Oberschenkel ${S}`, [`calf_${s}`]: `Unterschenkel ${S}`,
    [`foot_${s}`]: `Fuß ${S}`, [`ball_${s}`]: `Zehen ${S}`,
  });
  const fn = { thumb: 'Daumen', index: 'Zeigefinger', middle: 'Mittelfinger', ring: 'Ringfinger', pinky: 'Kleiner Finger' };
  for (const f of FINGERS) {
    for (let i = 1; i <= 3; i++) BONE_LABELS[`${f}_0${i}_${s}`] = `${fn[f]} ${i} ${S}`;
    BONE_LABELS[`${f}_metacarpal_${s}`] = `${fn[f]} Mittelhand ${S}`;
  }
}
export const boneLabel = (n) => BONE_LABELS[n] || n;
export const isHandBone = (n) => /^(hand|thumb|index|middle|ring|pinky)_/.test(n);
export const sideOf = (n) => (/_l$/.test(n) ? 'l' : /_r$/.test(n) ? 'r' : null);
export const otherSide = (n) => n.replace(/_l$/, '\u0000').replace(/_r$/, '_l').replace('\u0000', '_r');

// ------------------------------------------------------------------ Skelett aus Datei (FBX/GLB)
/**
 * Liest die Knochen eines geladenen Objekts (FBXLoader/GLTFLoader) und bringt sie in den Tool-Raum.
 * Rückgabe: { def, correction: { q, s, t }, nameMap: { origName: ueName } }
 * correction wandelt Welt-Koordinaten der Datei in Tool-Koordinaten: p' = q·(p·s) + t, q' = q·q
 */
export function skeletonFromObject(obj, name = 'Importiertes Skelett') {
  obj.updateMatrixWorld(true);
  // Bind-Pose aus SkinnedMesh bevorzugen (bei Animations-FBX ohne Mesh: aktuelle Transformationen)
  const bindWorld = new Map();
  obj.traverse((o) => {
    if (!o.isSkinnedMesh || !o.skeleton) return;
    o.skeleton.bones.forEach((b, i) => {
      if (!bindWorld.has(b)) bindWorld.set(b, o.skeleton.boneInverses[i].clone().invert());
    });
  });
  let raw = [];
  obj.traverse((o) => { if (o.isBone) raw.push(o); });
  if (raw.length < 5) {
    // Reine Animations-Datei ohne Mesh (z. B. der eigene Unreal-Export): Knoten mit Knochennamen sind das Skelett
    const nodes = [];
    obj.traverse((o) => { if (o !== obj && !o.isMesh && !o.isCamera && !o.isLight && o.name) nodes.push(o); });
    if (nodes.some((o) => toUEName(o.name) === 'pelvis')) {
      nodes.forEach((o) => { o.isBone = true; });
      raw = nodes;
    }
  }
  if (raw.length < 5) throw new Error('In der Datei wurde kein Skelett gefunden');
  const W = new Map();
  for (const b of raw) W.set(b, bindWorld.get(b) || b.matrixWorld.clone());
  // Knochen ohne Bind-Info (z. B. IK-Knochen): über Eltern + lokale Transformation
  for (const b of raw) {
    if (bindWorld.size && !bindWorld.has(b) && b.parent && W.has(b.parent)) W.set(b, W.get(b.parent).clone().multiply(b.matrix));
  }

  const nameMap = {};
  const byUE = {};
  for (const b of raw) {
    const ue = toUEName(b.name);
    nameMap[b.name] = ue;
    if (ue && !byUE[ue]) byUE[ue] = b;
  }
  const pos = (ue) => (byUE[ue] ? new V3().setFromMatrixPosition(W.get(byUE[ue])) : null);
  const pelvis = pos('pelvis'), head = pos('head') || pos('neck_01');
  const la = pos('upperarm_l'), ra = pos('upperarm_r');
  if (!pelvis || !head || !la || !ra) throw new Error('Skelett nicht erkannt (Becken, Kopf und Oberarme werden gebraucht)');

  // Ausrichtung: links → +X, oben → +Y, vorne → +Z
  const up = head.clone().sub(pelvis).normalize();
  const left = la.clone().sub(ra);
  left.addScaledVector(up, -left.dot(up)).normalize();
  const fwd = new V3().crossVectors(left, up).normalize();
  const basis = new THREE.Matrix4().makeBasis(left, up, fwd); // Tool → Datei
  const q = new Q().setFromRotationMatrix(basis).invert();   // Datei → Tool
  // Einheit: Becken→Kopf ist beim Menschen ca. 0,6 m. Größer als 6 → Zentimeter
  const torso = head.distanceTo(pelvis);
  const s = torso > 6 ? 0.01 : torso > 0.06 ? 1 : 100;
  const toTool = (p) => p.clone().multiplyScalar(s).applyQuaternion(q);

  // Datei ist schon im Tool-Raum (glTF aus Unreal: Meter, Y oben, Blick +Z)? → exakt übernehmen:
  // Namen, Hierarchie und lokale Ruhe-Transformationen 1:1, nichts runden, nichts verschieben.
  // Grobe Achsprüfung (die Ruhepose selbst ist nie ganz gerade, z. B. Kopf leicht vor dem Becken)
  if (s === 1 && left.x > 0.95 && up.y > 0.95 && fwd.z > 0.9) {
    const bones = [];
    const seen = new Set();
    const walk = (b, parentName) => {
      const n = nameMap[b.name] || b.name;
      if (!seen.has(n)) {
        seen.add(n);
        bones.push({ n, p: parentName, t: b.position.toArray(), r: b.quaternion.toArray(), o: b.name });
      }
      b.children.forEach((c) => { if (c.isBone) walk(c, n); });
    };
    raw.filter((b) => !(b.parent && b.parent.isBone)).forEach((b) => walk(b, null));
    const def = { id: 'ref-' + hashBones(bones), name, source: 'reference', exact: true, bones };
    return { def, correction: { q: new Q(), s: 1, t: new V3() }, nameMap };
  }
  // Boden: tiefster Fuß-/Zehenknochen auf ca. 2 cm, Becken über den Ursprung
  const lows = ['ball_l', 'ball_r', 'foot_l', 'foot_r'].map(pos).filter(Boolean).map(toTool);
  const pel = toTool(pelvis);
  const t = new V3(-pel.x, lows.length ? 0.02 - Math.min(...lows.map((p) => p.y)) : 0, -pel.z);

  // Welt-Transformationen im Tool-Raum → lokale Transformationen
  const tw = new Map();
  for (const b of raw) {
    const p = new V3(), r = new Q(), sc = new V3();
    W.get(b).decompose(p, r, sc);
    tw.set(b, { p: toTool(p).add(t), q: q.clone().multiply(r) });
  }
  const bones = [];
  const seen = new Set();
  const visit = (b) => {
    const parent = b.parent && b.parent.isBone && tw.has(b.parent) ? b.parent : null;
    const w = tw.get(b);
    let lp = w.p.clone(), lq = w.q.clone();
    if (parent) {
      const pw = tw.get(parent);
      const inv = pw.q.clone().invert();
      lp = w.p.clone().sub(pw.p).applyQuaternion(inv);
      lq = inv.multiply(w.q);
    }
    const n = nameMap[b.name] || b.name;
    if (seen.has(n)) return;
    seen.add(n);
    bones.push({ n, p: parent ? (nameMap[parent.name] || parent.name) : null, t: lp.toArray().map(r5), r: lq.normalize().toArray().map(r6), o: b.name });
  };
  const walk = (b) => { visit(b); b.children.forEach((c) => { if (c.isBone) walk(c); }); };
  raw.filter((b) => !(b.parent && b.parent.isBone)).forEach(walk);

  const def = { id: 'import-' + hashBones(bones), name, source: 'import', bones };
  return { def, correction: { q, s, t }, nameMap };
}

function hashBones(bones) {
  const str = JSON.stringify(bones.map((b) => [b.n, b.p, b.t, b.r]));
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
  return (h >>> 0).toString(16);
}
export const skeletonKey = (def) => def?.id || 'ue5-default-v1';

/** Größe (Kopf über Boden) für Skalierungen */
export function skeletonHeight(rig) {
  const h = rig.rest.head?.wp || rig.rest.neck_01?.wp;
  return h ? h.y + 0.12 : 1.78;
}

const r5 = (x) => Math.round(x * 1e5) / 1e5;
const r6 = (x) => Math.round(x * 1e6) / 1e6;
