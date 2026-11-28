// Neutrale Gliederpuppe mit Mixamo-kompatiblem Skelett.
// Ein einziges SkinnedMesh (jeder Körperteil starr an einen Knochen gebunden),
// damit Blender und Unreal beim GLB-Import ein echtes Armature/Skeleton bekommen.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

// [Name, Eltern, Offset zum Elternknochen in Metern] – Figur schaut nach +Z, ihre linke Seite ist +X.
const LEFT_BONES = [
  ['LeftShoulder', 'Spine2', [0.06, 0.11, 0]],
  ['LeftArm', 'LeftShoulder', [0.11, 0, 0]],
  ['LeftForeArm', 'LeftArm', [0.27, 0, 0]],
  ['LeftHand', 'LeftForeArm', [0.25, 0, 0]],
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
}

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
  const ellipsoid = (bone, c, sx, sy, sz) =>
    add(new THREE.SphereGeometry(1, 24, 16).scale(sx, sy, sz).translate(c.x, c.y, c.z), bone);
  const sphere = (bone, c, r) => ellipsoid(bone, c, r, r, r);
  const limb = (bone, a, b, ra, rb) => {
    const dir = b.clone().sub(a);
    const len = dir.length();
    const g = new THREE.CylinderGeometry(rb, ra, len, 18, 1, true); // +Y-Ende = b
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
    ellipsoid(B('Hand'), P(B('Hand'), 0.085 * s, 0, 0), 0.08, 0.026, 0.045);
    limb(B('Hand'), P(B('Hand'), 0.03 * s, 0, 0.035), P(B('Hand'), 0.075 * s, -0.005, 0.07), 0.014, 0.012);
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

    /** Ruhe-Positionen (für Export) */
    rest,
  };
  api.setHighlights();
  return api;
}

const r4 = (x) => Math.round(x * 1e4) / 1e4;
const r6 = (x) => Math.round(x * 1e6) / 1e6;
