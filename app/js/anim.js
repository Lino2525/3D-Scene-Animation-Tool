// Animation aus Paketen (Vorschau im Editor + GLB-Export für Blender/Unreal)
import * as THREE from 'three';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import { createMannequin } from './mannequin.js';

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
      const q = (p.pose.bones?.[b.name] || [0, 0, 0, 1]).slice();
      // kürzesten Weg erzwingen, damit Blender/Unreal nicht „falsch herum“ drehen
      if (prev && prev[0] * q[0] + prev[1] * q[1] + prev[2] * q[2] + prev[3] * q[3] < 0) q.forEach((v, k) => { q[k] = -v; });
      vals.push(...q);
      prev = q;
    }
    tracks.push(new THREE.QuaternionKeyframeTrack(`${b.name}.quaternion`, times, vals));
  }
  const hips = [];
  for (const p of pk) hips.push(...(p.pose.hips || man.rest.Hips.toArray()));
  tracks.push(new THREE.VectorKeyframeTrack('Hips.position', times, hips));
  return new THREE.AnimationClip('Animation', forExport ? times[times.length - 1] || 0 : t, tracks);
}

/** Erzeugt eine GLB-Datei (ArrayBuffer) mit Skelett + Animation */
export async function exportGLB(packages, fps, name = 'Animation', kind = 'tp') {
  const man = createMannequin(kind);
  man.setRestPose();
  const clip = buildClip(man, packages, fps, true);
  clip.name = name;
  return new GLTFExporter().parseAsync(man.root, { binary: true, animations: [clip] });
}
