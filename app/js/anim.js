// Animation aus Paketen: Vorschau im Editor + Export für Unreal (DENSK-Spezifikation).
import * as THREE from 'three';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import { createRig } from './skeleton.js';
import { sceneKind, sceneWeapon } from './common.js';

/** Kamera der Ich-Ansicht im Spiel (wird in jede Export-Datei geschrieben) */
export const DENSK_CAMERA = { eye_from_head_m: [0.0, -0.026, -0.007], vfov_deg: 43.0, aspect: 1.7778 };
export const EXPORT_FPS = 30;

/** Vorschau-Clip für den Editor (man = Figur aus createMannequin) */
export function buildClip(man, packages, fps = 24, forExport = false) {
  const pk = packages.filter((p) => p.pose);
  const times = [];
  let t = 0;
  for (const p of pk) { times.push(t); t += (p.frames || 12) / fps; }
  const tracks = [];
  for (const b of man.boneList) {
    const vals = [];
    let prev = null;
    for (const p of pk) {
      const q = (p.pose.bones?.[b.name] || man.rest[b.name].q.toArray()).slice();
      if (prev && dot4(prev, q) < 0) q.forEach((v, k) => { q[k] = -v; });
      vals.push(...q);
      prev = q;
    }
    tracks.push(new THREE.QuaternionKeyframeTrack(`${b.name}.quaternion`, times, vals));
  }
  const pel = [];
  for (const p of pk) pel.push(...(p.pose.pelvis || man.rest[man.pelvisName].t.toArray()));
  tracks.push(new THREE.VectorKeyframeTrack(`${man.pelvisName}.position`, times, pel));
  return new THREE.AnimationClip('Animation', forExport ? times[times.length - 1] || 0 : t, tracks);
}

// ------------------------------------------------------------------ Export für Unreal
const TRANSLIT = { ä: 'ae', ö: 'oe', ü: 'ue', Ä: 'Ae', Ö: 'Oe', Ü: 'Ue', ß: 'ss' };
const part = (s, fallback) => {
  const t = String(s || '').replace(/[äöüÄÖÜß]/g, (c) => TRANSLIT[c]).normalize('NFKD').replace(/[^A-Za-z0-9]+/g, ' ').trim();
  if (!t) return fallback;
  return t.split(/\s+/).map((w) => w[0].toUpperCase() + w.slice(1)).join('');
};

/** Export-Angaben einer Szene (mit sinnvollen Vorgaben) */
export function exportMeta(scene) {
  const e = scene.export || {};
  return {
    category: e.category || '',
    action: e.action || scene.name || '',
    view: e.view || (sceneKind(scene) === 'tp' ? 'TP' : 'FP'),
    loop: e.loop ?? false,
    purpose: e.purpose || '',
  };
}

/** Dateiname: Kategorie_Aktion_Ansicht_Loop|Einmal.glb */
export function exportFileName(meta) {
  return `${part(meta.category, 'Kategorie')}_${part(meta.action, 'Aktion')}_${meta.view === 'TP' ? 'TP' : 'FP'}_${meta.loop ? 'Loop' : 'Einmal'}.glb`;
}

/**
 * GLB nur mit Knochen-Hierarchie + Animation (kein Mesh, keine Materialien).
 * - Spuren nur für Knochen, die von der Ruhepose abweichen; Übersetzung nur pelvis
 * - LINEAR, Schlüssel im 30-fps-Raster
 * - animations[0].extras.densk = { view, loop, purpose, camera }
 * Rückgabe: { buffer: ArrayBuffer, filename, info }
 */
export async function exportUnrealGLB(scene, metaIn = null) {
  const meta = metaIn || exportMeta(scene);
  const def = scene.skeleton;
  if (!def) throw new Error('Szene hat kein Skelett');
  const rig = createRig(def);
  const sceneFps = scene.fps || EXPORT_FPS;
  const pk = (scene.packages || []).filter((p) => p.pose);
  if (!pk.length) throw new Error('Noch keine Pakete zum Exportieren');

  // Schlüssel: Paketstart auf das 30-fps-Raster gerundet
  const snap = (sec) => Math.round(sec * EXPORT_FPS) / EXPORT_FPS;
  let keys = [];
  let cum = 0;
  for (const p of pk) { keys.push({ t: snap(cum / sceneFps), pose: p.pose }); cum += p.frames || 12; }
  const tEnd = snap(cum / sceneFps);
  if (meta.loop && tEnd > keys[keys.length - 1].t) keys.push({ t: tEnd, pose: pk[0].pose }); // Schleife schließt sauber
  else if (!meta.loop && pk.length > 1 && tEnd > keys[keys.length - 1].t) keys.push({ t: tEnd, pose: pk[pk.length - 1].pose }); // letzte Pose halten
  // gleiche Zeiten (durch Rundung) zusammenfassen: der spätere Schlüssel gewinnt
  keys = keys.filter((k, i) => i === keys.length - 1 || keys[i + 1].t > k.t);
  const times = keys.map((k) => k.t);

  const tracks = [];
  const moved = [];
  for (const b of rig.list) {
    const rest = rig.rest[b.name].q.toArray();
    const vals = [];
    let prev = null, moves = false;
    for (const k of keys) {
      const q = (k.pose.bones?.[b.name] || rest).slice();
      if (prev && dot4(prev, q) < 0) q.forEach((v, i) => { q[i] = -v; });
      // Winkel zur Ruhepose (normiert: die Werte aus Unreal sind float32 und nicht exakt Länge 1)
      if (Math.abs(dot4(q, rest)) / Math.sqrt(dot4(q, q) * dot4(rest, rest)) < 1 - 1e-8) moves = true;
      vals.push(...q);
      prev = q;
    }
    if (moves) { tracks.push(new THREE.QuaternionKeyframeTrack(`${b.name}.quaternion`, times, vals)); moved.push(b.name); }
  }
  const pel = rig.bones.pelvis;
  if (pel) {
    const rest = rig.rest.pelvis.t.toArray();
    const vals = [];
    let moves = false;
    for (const k of keys) {
      const p = k.pose.pelvis || rest;
      if (p.some((v, i) => Math.abs(v - rest[i]) > 1e-5)) moves = true;
      vals.push(...p);
    }
    if (moves) tracks.push(new THREE.VectorKeyframeTrack('pelvis.position', times, vals));
  }
  // Ganz ohne Bewegung (reine Ruhepose): eine Spur, damit die Datei eine Animation enthält
  if (!tracks.length) {
    const b = pel || rig.root;
    tracks.push(new THREE.QuaternionKeyframeTrack(`${b.name}.quaternion`, [0], b.quaternion.toArray()));
  }

  const hands = handTimeline(scene, keys);
  const filename = exportFileName(meta);
  const clip = new THREE.AnimationClip(filename.replace(/\.glb$/, ''), times[times.length - 1] || 0, tracks);
  const glb = await new GLTFExporter().parseAsync(rig.root, { binary: true, animations: [clip], trs: true });
  const buffer = patchGLB(glb, (json) => {
    json.asset = { ...json.asset, generator: 'DENSK Posen-Tool (three.js GLTFExporter)' };
    delete json.meshes; delete json.materials; delete json.skins; delete json.textures; delete json.images; delete json.samplers;
    for (const a of json.animations || []) for (const s of a.samplers) s.interpolation = 'LINEAR';
    if (json.animations?.[0]) {
      json.animations[0].extras = {
        densk: { view: meta.view === 'TP' ? 'TP' : 'FP', loop: !!meta.loop, purpose: meta.purpose || '', camera: DENSK_CAMERA, ...hands },
      };
    }
  });
  return { buffer, filename, info: { keys: times.length, duration: times[times.length - 1] || 0, tracks: tracks.length, bones: moved } };
}

/**
 * Waffe + Griffe je Schlüssel für extras.densk (die Waffe selbst wird nicht exportiert, „Connect“ auch nicht):
 * { weapon: 'Gewehr' | 'keine', left_hand: [[t, 'GripL' | 'frei'], …], right_hand: […] (nur bei Sondergriffen) }
 * Einträge nur, wenn sich der Griff ändert.
 */
export function handTimeline(scene, keys) {
  const weapon = sceneWeapon(scene);
  if (!weapon) return { weapon: 'keine' };
  const state = (pose, side) => {
    const w = pose.weapon || { anchor: 'r', grips: { r: 'GripR', l: null } };
    return w.grips?.[side] || 'frei';
  };
  const timeline = (side) => {
    const out = [];
    for (const k of keys) {
      const v = state(k.pose, side);
      if (!out.length || out[out.length - 1][1] !== v) out.push([Math.round(k.t * 1e4) / 1e4, v]);
    }
    return out;
  };
  const res = { weapon, left_hand: timeline('l') };
  const right = timeline('r');
  if (right.some(([, v]) => v !== 'GripR')) res.right_hand = right;
  return res;
}

/** JSON-Teil einer GLB ändern und neu zusammensetzen */
function patchGLB(glb, fn) {
  const jsonLen = new DataView(glb).getUint32(12, true);
  const json = JSON.parse(new TextDecoder().decode(new Uint8Array(glb, 20, jsonLen)));
  const bin = new Uint8Array(glb, 20 + jsonLen); // BIN-Chunk inkl. Kopf
  fn(json);
  let jb = new TextEncoder().encode(JSON.stringify(json));
  const pad = (4 - (jb.length % 4)) % 4;
  if (pad) { const t = new Uint8Array(jb.length + pad); t.set(jb); t.fill(0x20, jb.length); jb = t; }
  const total = 20 + jb.length + bin.length;
  const out = new Uint8Array(total);
  const o = new DataView(out.buffer);
  o.setUint32(0, 0x46546c67, true); // 'glTF'
  o.setUint32(4, 2, true);
  o.setUint32(8, total, true);
  o.setUint32(12, jb.length, true);
  o.setUint32(16, 0x4e4f534a, true); // 'JSON'
  out.set(jb, 20);
  out.set(bin, 20 + jb.length);
  return out.buffer;
}

const dot4 = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3];
