// Neutrale Gliederpuppe mit Mixamo-kompatiblem Skelett.
// Ein einziges SkinnedMesh (jeder Körperteil starr an einen Knochen gebunden),
// damit Blender und Unreal beim GLB-Import ein echtes Armature/Skeleton bekommen.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

// Finger: linke Hand zeigt in der Ruhepose (T-Pose) nach +X, Handfläche nach unten (-Y), Daumen nach vorne (+Z)
const FINGERS = {
  Index: { base: [0.095, 0.002, 0.03], segs: [0.04, 0.025, 0.022], r: 0.0092 },
  Middle: { base: [0.098, 0.002, 0.009], segs: [0.045, 0.028, 0.023], r: 0.0095 },
  Ring: { base: [0.093, 0.002, -0.012], segs: [0.042, 0.026, 0.022], r: 0.009 },
  Pinky: { base: [0.085, 0.0, -0.031], segs: [0.033, 0.021, 0.019], r: 0.008 },
};
const THUMB = { base: [0.028, -0.014, 0.028], dir: [0.76, -0.22, 0.61], segs: [0.04, 0.032, 0.028], r: 0.011 };
export const FINGER_NAMES = ['Thumb', 'Index', 'Middle', 'Ring', 'Pinky'];

function fingerBones() {
  const out = [];
  for (const [f, d] of Object.entries(FINGERS)) {
    out.push([`LeftHand${f}1`, 'LeftHand', d.base]);
    out.push([`LeftHand${f}2`, `LeftHand${f}1`, [d.segs[0], 0, 0]]);
    out.push([`LeftHand${f}3`, `LeftHand${f}2`, [d.segs[1], 0, 0]]);
  }
  const t = THUMB.dir;
  out.push(['LeftHandThumb1', 'LeftHand', THUMB.base]);
  out.push(['LeftHandThumb2', 'LeftHandThumb1', t.map((v) => v * THUMB.segs[0])]);
  out.push(['LeftHandThumb3', 'LeftHandThumb2', t.map((v) => v * THUMB.segs[1])]);
  return out;
}

// [Name, Eltern, Offset zum Elternknochen in Metern] – Figur schaut nach +Z, ihre linke Seite ist +X.
const LEFT_BONES = [
  ['LeftShoulder', 'Spine2', [0.06, 0.11, 0]],
  ['LeftArm', 'LeftShoulder', [0.11, 0, 0]],
  ['LeftForeArm', 'LeftArm', [0.27, 0, 0]],
  ['LeftHand', 'LeftForeArm', [0.25, 0, 0]],
  ...fingerBones(),
  ['LeftUpLeg', 'Hips', [0.09, -0.06, 0]],
  ['LeftLeg', 'LeftUpLeg', [0, -0.42, 0]],
  ['LeftFoot', 'LeftLeg', [0, -0.41, 0]],
  ['LeftToeBase', 'LeftFoot', [0, -0.06, 0.12]],
];

export const BONE_DEFS = [
  ['Hips', null, [0, 0.97, 0]],
  ['Spine', 'Hips', [0, 0.10, 0]],
  ['Spine1', 'Spine', [0, 0.12, 0]],
  ['Spine2', 'Spine1', [0, 0.12, 0]],
  ['Neck', 'Spine2', [0, 0.16, 0]],
  ['Head', 'Neck', [0, 0.09, 0]],
  ...LEFT_BONES,
  ...LEFT_BONES.map(([n, p, o]) => [n.replace('Left', 'Right'), p.replace('Left', 'Right'), [-o[0], o[1], o[2]]]),
];

export const BONE_LABELS = {
  Hips: 'Hüfte (ganze Figur)', Spine: 'Bauch', Spine1: 'Brust unten', Spine2: 'Brust', Neck: 'Hals', Head: 'Kopf',
};
for (const side of ['Left', 'Right']) {
  const s = side === 'Left' ? 'L' : 'R';
  Object.assign(BONE_LABELS, {
    [side + 'Shoulder']: `Schulter ${s}`, [side + 'Arm']: `Oberarm ${s}`, [side + 'ForeArm']: `Unterarm ${s}`,
    [side + 'Hand']: `Hand ${s}`, [side + 'UpLeg']: `Oberschenkel ${s}`, [side + 'Leg']: `Unterschenkel ${s}`,
    [side + 'Foot']: `Fuß ${s}`, [side + 'ToeBase']: `Zehen ${s}`,
  });
  const fn = { Thumb: 'Daumen', Index: 'Zeigefinger', Middle: 'Mittelfinger', Ring: 'Ringfinger', Pinky: 'Kleiner Finger' };
  for (const f of FINGER_NAMES) for (let i = 1; i <= 3; i++) BONE_LABELS[`${side}Hand${f}${i}`] = `${fn[f]} ${i} ${s}`;
}

export const isHandBone = (name) => /^(Left|Right)Hand/.test(name);
export const sideOf = (name) => (name.startsWith('Left') ? 'Left' : name.startsWith('Right') ? 'Right' : null);

export const BASE_COLOR = new THREE.Color(0xd6d6d6);
const _v = new THREE.Vector3();
const UP = new THREE.Vector3(0, 1, 0);

export function createMannequin() {
  // --- Skelett
  const bones = {};
  const world = {}; // Bind-Positionen in Weltkoordinaten
  for (const [name, parent, off] of BONE_DEFS) {
    const b = new THREE.Bone();
    b.name = name;
    b.position.fromArray(off);
    bones[name] = b;
    world[name] = new THREE.Vector3().fromArray(off);
    if (parent) {
      bones[parent].add(b);
      world[name].add(world[parent]);
    }
  }
  const boneList = BONE_DEFS.map(([n]) => bones[n]);
  const boneIndex = Object.fromEntries(boneList.map((b, i) => [b.name, i]));

  // --- Geometrie (Weltkoordinaten der Ruhepose)
  const parts = [];
  const add = (geo, bone) => {
    const n = geo.attributes.position.count;
    const idx = new Uint16Array(n * 4);
    const wts = new Float32Array(n * 4);
    for (let i = 0; i < n; i++) { idx[i * 4] = boneIndex[bone]; wts[i * 4] = 1; }
    geo.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(idx, 4));
    geo.setAttribute('skinWeight', new THREE.Float32BufferAttribute(wts, 4));
    if (geo.index === null) throw new Error('indexed geometry expected');
    parts.push(geo);
  };
  const P = (name, dx = 0, dy = 0, dz = 0) => world[name].clone().add(_v.set(dx, dy, dz));
  const ellipsoid = (bone, c, sx, sy, sz) => {
    const small = Math.max(sx, sy, sz) < 0.02;
    add(new THREE.SphereGeometry(1, small ? 10 : 24, small ? 8 : 16).scale(sx, sy, sz).translate(c.x, c.y, c.z), bone);
  };
  const sphere = (bone, c, r) => ellipsoid(bone, c, r, r, r);
  const limb = (bone, a, b, ra, rb) => {
    const dir = b.clone().sub(a);
    const len = dir.length();
    const g = new THREE.CylinderGeometry(rb, ra, len, ra < 0.02 ? 10 : 18, 1, true); // +Y-Ende = b
    g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(UP, dir.normalize()));
    const m = a.clone().add(b).multiplyScalar(0.5);
    add(g.translate(m.x, m.y, m.z), bone);
  };

  // Rumpf
  ellipsoid('Hips', P('Hips', 0, 0.0, 0), 0.155, 0.11, 0.105);
  ellipsoid('Spine', P('Spine', 0, 0.06, 0.0), 0.13, 0.1, 0.09);
  ellipsoid('Spine1', P('Spine1', 0, 0.05, 0.005), 0.145, 0.1, 0.098);
  ellipsoid('Spine2', P('Spine2', 0, 0.06, 0.0), 0.175, 0.125, 0.108);
  limb('Neck', P('Neck', 0, -0.03, 0), P('Head', 0, 0.02, 0), 0.048, 0.042);
  // Kopf: Schädel + Kinn + kleine Nase, damit vorne/hinten erkennbar ist
  ellipsoid('Head', P('Head', 0, 0.095, 0.0), 0.088, 0.112, 0.1);
  ellipsoid('Head', P('Head', 0, 0.035, 0.035), 0.068, 0.06, 0.068);
  ellipsoid('Head', P('Head', 0, 0.085, 0.098), 0.014, 0.022, 0.016);

  for (const side of ['Left', 'Right']) {
    const s = side === 'Left' ? 1 : -1;
    const B = (n) => side + n;
    // Arm
    limb(B('Shoulder'), P(B('Shoulder'), -0.02 * s), P(B('Arm')), 0.038, 0.04);
    sphere(B('Arm'), P(B('Arm')), 0.058);
    limb(B('Arm'), P(B('Arm')), P(B('ForeArm')), 0.05, 0.04);
    sphere(B('ForeArm'), P(B('ForeArm')), 0.042);
    limb(B('ForeArm'), P(B('ForeArm')), P(B('Hand')), 0.04, 0.03);
    sphere(B('Hand'), P(B('Hand')), 0.031);
    ellipsoid(B('Hand'), P(B('Hand'), 0.052 * s, 0.001, -0.001), 0.056, 0.022, 0.05);
    // Finger
    for (const [f, d] of Object.entries(FINGERS)) {
      const j = [1, 2, 3].map((i) => P(B(`Hand${f}${i}`)));
      const tip = j[2].clone().add(_v.set(d.segs[2] * s, 0, 0));
      for (let i = 0; i < 3; i++) {
        const rr = d.r * (1 - i * 0.1);
        sphere(B(`Hand${f}${i + 1}`), j[i], rr * 1.05);
        limb(B(`Hand${f}${i + 1}`), j[i], i < 2 ? j[i + 1] : tip, rr, rr * 0.92);
      }
      sphere(B(`Hand${f}3`), tip, d.r * 0.75);
    }
    {
      const j = [1, 2, 3].map((i) => P(B(`HandThumb${i}`)));
      const dir = new THREE.Vector3(THUMB.dir[0] * s, THUMB.dir[1], THUMB.dir[2]);
      const tip = j[2].clone().addScaledVector(dir, THUMB.segs[2]);
      limb(B('HandThumb1'), P(B('Hand'), 0.012 * s, -0.004, 0.012), j[0], 0.016, THUMB.r * 1.1);
      for (let i = 0; i < 3; i++) {
        const rr = THUMB.r * (1 - i * 0.08);
        sphere(B(`HandThumb${i + 1}`), j[i], rr * 1.05);
        limb(B(`HandThumb${i + 1}`), j[i], i < 2 ? j[i + 1] : tip, rr, rr * 0.92);
      }
      sphere(B('HandThumb3'), tip, THUMB.r * 0.78);
    }
    // Bein
    sphere(B('UpLeg'), P(B('UpLeg')), 0.078);
    limb(B('UpLeg'), P(B('UpLeg')), P(B('Leg')), 0.076, 0.052);
    sphere(B('Leg'), P(B('Leg')), 0.052);
    limb(B('Leg'), P(B('Leg')), P(B('Foot')), 0.05, 0.035);
    sphere(B('Foot'), P(B('Foot')), 0.038);
    ellipsoid(B('Foot'), P(B('Foot'), 0, -0.045, 0.04), 0.046, 0.036, 0.092);
    ellipsoid(B('ToeBase'), P(B('ToeBase'), 0, -0.002, 0.035), 0.043, 0.022, 0.045);
  }

  const geometry = mergeGeometries(parts, false);
  const colors = new Float32Array(geometry.attributes.position.count * 3);
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));

  const material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6, metalness: 0.0 });
  const mesh = new THREE.SkinnedMesh(geometry, material);
  mesh.name = 'MannequinMesh';
  mesh.frustumCulled = false;
  mesh.castShadow = true;
  // großzügige Hülle, damit Raycasts auch bei extremen Posen treffen
  mesh.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 1, 0), 4);

  const root = new THREE.Group();
  root.name = 'Mannequin';
  root.add(bones.Hips);
  root.add(mesh);
  root.updateMatrixWorld(true);
  const skeleton = new THREE.Skeleton(boneList);
  mesh.bind(skeleton);

  const rest = Object.fromEntries(boneList.map((b) => [b.name, b.position.clone()]));
  const skinIdx = geometry.attributes.skinIndex;

  const api = {
    root, mesh, bones, boneList, skeleton,

    /** Knochen unter einem Raycast-Treffer */
    boneFromHit(hit) {
      return boneList[skinIdx.getX(hit.face.a)];
    },

    /** Einfärben: {boneName: Color} */
    setHighlights(map = {}) {
      const c = geometry.attributes.color;
      for (let i = 0; i < c.count; i++) {
        const col = map[boneList[skinIdx.getX(i)].name] || BASE_COLOR;
        c.setXYZ(i, col.r, col.g, col.b);
      }
      c.needsUpdate = true;
    },

    getPose() {
      const out = { bones: {}, hips: bones.Hips.position.toArray().map(r4) };
      for (const b of boneList) out.bones[b.name] = b.quaternion.toArray().map(r6);
      return out;
    },

    setPose(pose) {
      if (!pose) return;
      for (const b of boneList) {
        const q = pose.bones?.[b.name];
        if (q) b.quaternion.fromArray(q); else b.quaternion.identity();
      }
      if (pose.hips) bones.Hips.position.fromArray(pose.hips);
      root.updateMatrixWorld(true);
    },

    /** Ruhepose = T-Pose (Bind-Pose) */
    setRestPose() {
      for (const b of boneList) { b.quaternion.identity(); b.position.copy(rest[b.name]); }
      root.updateMatrixWorld(true);
    },

    setAPose() {
      api.setRestPose();
      bones.LeftArm.rotation.set(0, 0, THREE.MathUtils.degToRad(-55));
      bones.RightArm.rotation.set(0, 0, THREE.MathUtils.degToRad(55));
      bones.LeftForeArm.rotation.set(0, THREE.MathUtils.degToRad(-10), 0);
      bones.RightForeArm.rotation.set(0, THREE.MathUtils.degToRad(10), 0);
      api.applyHandPreset('Left', 'relaxed');
      api.applyHandPreset('Right', 'relaxed');
      root.updateMatrixWorld(true);
    },

    resetBone(name) {
      bones[name].quaternion.identity();
      if (name === 'Hips') bones.Hips.position.copy(rest.Hips);
      root.updateMatrixWorld(true);
    },

    /** Spiegelt an der YZ-Ebene. mode: 'swap' | 'LtoR' | 'RtoL' */
    mirror(mode = 'swap') {
      const pose = api.getPose();
      const m = (q) => [q[0], -q[1], -q[2], q[3]];
      const next = JSON.parse(JSON.stringify(pose));
      for (const name of Object.keys(pose.bones)) {
        const isL = name.startsWith('Left'), isR = name.startsWith('Right');
        const other = isL ? name.replace('Left', 'Right') : isR ? name.replace('Right', 'Left') : name;
        if (mode === 'swap') next.bones[name] = m(pose.bones[other]);
        else if (mode === 'LtoR' && isR) next.bones[name] = m(pose.bones[other]);
        else if (mode === 'RtoL' && isL) next.bones[name] = m(pose.bones[other]);
      }
      if (mode === 'swap') next.hips = [-pose.hips[0], pose.hips[1], pose.hips[2]];
      api.setPose(next);
    },

    /** Hand-Vorlage anwenden. side: 'Left' | 'Right' */
    applyHandPreset(side, key) {
      const pr = HAND_PRESETS[key];
      if (pr) setHand(side, pr.curl, pr.spread || [0, 0, 0, 0, 0]);
    },

    /** Hand stufenlos schließen, f = 0 (offen) … 1 (Faust) */
    setHandCurl(side, f) {
      setHand(side, [f * 0.9, f, f, f, f], [0, 0, 0, 0, 0]);
    },

    /** ungefährer Schließ-Grad einer Hand (für den Regler) */
    getHandCurl(side) {
      const q = bones[`${side}HandMiddle1`].quaternion;
      return Math.min(1, Math.max(0, (2 * Math.acos(Math.min(1, Math.abs(q.w))) * 180 / Math.PI) / CURL[0]));
    },

    /** Ruhe-Positionen (für Export) */
    rest,
  };
  function setHand(side, curl, spread) {
    const qa = new THREE.Quaternion(), qb = new THREE.Quaternion();
    const set = (name, q) => {
      const b = bones[`${side}Hand${name}`];
      b.quaternion.copy(q);
      if (side === 'Right') { b.quaternion.y *= -1; b.quaternion.z *= -1; }
    };
    FINGER_NAMES.forEach((f, k) => {
      if (f === 'Thumb') {
        for (let i = 0; i < 3; i++) {
          qa.setFromAxisAngle(THUMB_AXIS, THREE.MathUtils.degToRad(curl[0] * THUMB_CURL[i]));
          if (i === 0) qa.premultiply(qb.setFromAxisAngle(Y, THREE.MathUtils.degToRad(curl[0] * 50)));
          set(`Thumb${i + 1}`, qa);
        }
        return;
      }
      for (let i = 0; i < 3; i++) {
        qa.setFromAxisAngle(Z, -THREE.MathUtils.degToRad(curl[k] * CURL[i]));
        if (i === 0) qa.premultiply(qb.setFromAxisAngle(Y, THREE.MathUtils.degToRad(spread[k])));
        set(`${f}${i + 1}`, qa);
      }
    });
    root.updateMatrixWorld(true);
  }

  api.setHighlights();
  return api;
}

const Y = new THREE.Vector3(0, 1, 0);
const Z = new THREE.Vector3(0, 0, 1);
const CURL = [80, 95, 60];
const THUMB_CURL = [22, 40, 45];
const THUMB_AXIS = new THREE.Vector3(THUMB.dir[2], 0, -THUMB.dir[0]).normalize();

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

const r4 = (x) => Math.round(x * 1e4) / 1e4;
const r6 = (x) => Math.round(x * 1e6) / 1e6;
