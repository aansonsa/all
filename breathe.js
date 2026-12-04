// breathe.js : light idle breathing for the Meshy rigs. No weight added to the GLB.
// Drives only Spine02, Spine01, Spine and both shoulders. It never touches `neck` or `Head`,
// so the mouse head-follow code keeps full control of them.
// Axes are taken in the character's own space, so it keeps working while the whole
// model rotates on scroll.
//
// usage (three.js):
//   import { createBreathing } from './breathe.js';
//   const breath = createBreathing(gltf.scene);           // after the GLB is loaded
//   // inside your render loop, before renderer.render():
//   breath.update(clock.getElapsedTime());
//
// Respects prefers-reduced-motion (amplitude goes to zero, smoothly).
import * as THREE from 'three';

export function createBreathing(root, opts = {}) {
  const period = opts.period ?? 4.4;      // seconds per breath (about 13.6 per minute)
  const amount = opts.amount ?? 1.0;      // global scale of the motion
  const inhale = opts.inhale ?? 0.4;      // share of the cycle spent breathing in
  const DEG = Math.PI / 180;

  root.updateMatrixWorld(true);
  const rootInv = new THREE.Quaternion();
  root.getWorldQuaternion(rootInv).invert();

  // [bone name, axis in character space, max angle in degrees at full inhale]
  const spec = [
    ['Spine02',       [1, 0, 0], -0.65],
    ['Spine01',       [1, 0, 0], -0.65],
    ['Spine',         [1, 0, 0], -0.90],
    ['LeftShoulder',  [0, 0, 1],  1.10],
    ['RightShoulder', [0, 0, 1], -1.10],
  ];
  const items = [];
  const tmpQ = new THREE.Quaternion(), pw = new THREE.Quaternion();
  for (const [name, axis, deg] of spec) {
    const bone = root.getObjectByName(name);
    if (!bone || !bone.parent) continue;
    bone.parent.getWorldQuaternion(pw);
    // parent world rotation expressed relative to the character root
    const rel = rootInv.clone().multiply(pw);
    const ax = new THREE.Vector3(axis[0], axis[1], axis[2]).applyQuaternion(rel.clone().invert()).normalize();
    items.push({ bone, rest: bone.quaternion.clone(), ax, rad: deg * DEG });
  }

  let reduce = false, level = 1, last = null, mq = null;
  if (typeof window !== 'undefined' && window.matchMedia) {
    mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    reduce = mq.matches;
    const on = e => { reduce = e.matches; };
    mq.addEventListener ? mq.addEventListener('change', on) : mq.addListener(on);
  }
  const ease = x => x * x * (3 - 2 * x);

  function update(t) {
    const dt = last === null ? 0 : Math.min(0.1, Math.max(0, t - last)); last = t;
    level += ((reduce ? 0 : 1) - level) * Math.min(1, dt * 4);   // fade in/out
    const u = ((t / period) % 1 + 1) % 1;
    const a = u < inhale ? ease(u / inhale) : 1 - ease((u - inhale) / (1 - inhale));
    const k = a * level * amount;
    for (const it of items) {
      tmpQ.setFromAxisAngle(it.ax, it.rad * k);
      it.bone.quaternion.copy(it.rest).premultiply(tmpQ);
    }
  }
  function dispose() { for (const it of items) it.bone.quaternion.copy(it.rest); }
  return { update, dispose, get bones() { return items.map(i => i.bone.name); } };
}
