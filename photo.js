// photo.js : the two-person "photo" pose from the original Italy picture, in code.
//   const pose = createPhotoPose(THREE, model);
//   pose.apply('swamp');   // left of frame: right arm forward with a claw, left arm round the other person's shoulders
//   pose.apply('andris');  // right of frame: left arm raised and waving, leaning towards the other person
//   pose.clear();          // back to the rest pose
// Character space: +Y up, +Z forward, +X is the character's LEFT. Call breath.dispose() before apply(),
// and do not run breath.update() while the pose is on (it drives the same spine and shoulder bones).
export function createPhotoPose(THREE, root) {
  const DEG = Math.PI / 180;
  const names = ['Spine02', 'Spine01', 'Spine', 'LeftShoulder', 'LeftArm', 'LeftForeArm', 'LeftHand', 'RightShoulder', 'RightArm', 'RightForeArm', 'RightHand'];
  const bone = {}, rest = {};
  for (const n of names) { bone[n] = root.getObjectByName(n); if (bone[n]) rest[n] = bone[n].quaternion.clone(); }
  const ax = (a) => new THREE.Vector3(a[0], a[1], a[2]);
  function rotateInChar(b, axis, deg) {
    root.updateMatrixWorld(true);
    const rq = new THREE.Quaternion(); root.getWorldQuaternion(rq);
    const pq = new THREE.Quaternion(); b.parent.getWorldQuaternion(pq);
    const rel = rq.clone().invert().multiply(pq);
    const a = ax(axis).applyQuaternion(rel.clone().invert()).normalize();
    b.quaternion.premultiply(new THREE.Quaternion().setFromAxisAngle(a, deg * DEG));
    root.updateMatrixWorld(true);
  }
  const X = [1, 0, 0], Y = [0, 1, 0], Z = [0, 0, 1];
  const POSES = {
    swamp: [
      ['Spine02', Z, -2], ['Spine01', Z, -3], ['Spine', Z, -4],
      ['LeftShoulder', Z, 6],
      ['LeftArm', Z, 72], ['LeftArm', Y, 32],
      ['LeftForeArm', Y, 14],
      ['RightArm', X, -72], ['RightArm', Y, -22],
      ['RightForeArm', X, -8],
    ],
    andris: [
      ['Spine02', Z, 2], ['Spine01', Z, 3], ['Spine', Z, 4],
      ['LeftArm', Z, 126], ['LeftArm', X, -10],
      ['LeftForeArm', Z, 12],
      ['RightArm', Z, 14], ['RightArm', X, -12],
    ],
  };
  function clear() { for (const n of names) if (bone[n]) bone[n].quaternion.copy(rest[n]); root.updateMatrixWorld(true); }
  function apply(who, tune) {
    clear();
    for (const [n, a, d] of (tune || POSES[who])) if (bone[n]) rotateInChar(bone[n], a, d);
  }
  return { apply, clear, POSES };
}
