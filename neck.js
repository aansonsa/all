// neck.js : a softer, more believable neck for the Meshy rigs (PS2 style, not hyper real).
//
// Why: in these GLBs the `neck` bone owns almost no vertices. The neck and throat belong to the
// static shoulder bones or to `Head`, so any head turn hinges at the base of the neck and the
// whole column leans like a stick ("it bends and arches").
//
// What this does, at runtime, per model (no change to the GLB files):
//  1. adds one bone, `neckMid`, between `neck` and `Head` (neck > neckMid > Head);
//  2. moves the weight of the neck family (neck, Head, headfront, head_end) that sits below the
//     jaw onto neck / neckMid / Head with a smooth gradient by height, so the throat bends over
//     its whole length instead of at one line;
//  3. gives hair or face vertices that Meshy weighted to an arm or hand bone back to the head;
//  4. spreads the look rotation over the three bones, turns the head around a pivot at the base
//     of the skull (a little above the Head joint) so the chin does not jut, and softly limits
//     the angles (yaw about 60, nod about 20 up and 24 down, in degrees).
//
// usage (three.js):
//   import { createNeck } from './neck.js';
//   const neckRig = createNeck(THREE, model);        // after the model is built and scaled
//   neckRig.look(yawDeg, pitchDeg, rollDeg);        // each frame, instead of the old look()
//
// It never touches Spine02 / Spine01 / Spine or the shoulders, so breathe.js keeps those.

export function createNeck(THREE, model, opts = {}) {
  const DEG = Math.PI / 180;
  const o = Object.assign({
    // share of the total turn per bone, outer bone last. Each row adds up to 1.
    yaw:   [0.22, 0.30, 0.48],
    pitch: [0.22, 0.28, 0.50],
    roll:  [0.15, 0.25, 0.60],
    // soft limits in degrees (tanh): yaw both ways, nod up, nod down, tilt
    limYaw: 62, limUp: 20, limDown: 24, limRoll: 40,   // the tilt only comes from fixed scene values (the pair), so its limit is just a safety net
    pivotUp: 0.095,          // pivot of the head above the Head joint, in the model's units (about 0.095 of 1.7)
    midAt: 0.5,              // where neckMid sits between neck and Head
    blendTop: 0.006,         // weights reach 100% Head this far above the Head joint
    reweight: true,
  }, opts);

  const bones = {};
  model.traverse((b) => { if (b.isBone) bones[b.name] = b; });
  const neck = bones.neck, head = bones.Head;
  if (!neck || !head) return { look() {}, info: { error: 'no neck or Head bone' } };

  model.updateMatrixWorld(true);
  const meshes = [];
  model.traverse((m) => { if (m.isSkinnedMesh && m.skeleton) meshes.push(m); });

  // 1) neckMid, inserted between neck and Head. Rest pose is unchanged.
  const mid = new THREE.Bone();
  mid.name = 'neckMid';
  mid.position.copy(head.position).multiplyScalar(o.midAt);
  head.position.sub(mid.position);
  neck.add(mid);
  mid.add(head);
  model.updateMatrixWorld(true);

  // rest data
  const restQ = { neck: neck.quaternion.clone(), mid: mid.quaternion.clone(), head: head.quaternion.clone() };
  const restP = { head: head.position.clone() };

  // 2) skeleton + weights, per skinned mesh (shared skeletons are handled once)
  const done = new Map();
  const stats = { meshes: meshes.length, verts: 0, moved: 0, handFixed: 0 };
  const smooth = (t) => { t = Math.min(1, Math.max(0, t)); return t * t * (3 - 2 * t); };
  const tmpM = new THREE.Matrix4(), tmpV = new THREE.Vector3();

  for (const mesh of meshes) {
    const old = mesh.skeleton;
    let ns = done.get(old);
    let info = null;
    if (!ns) {
      const arr = old.bones.slice();
      const inv = old.boneInverses.map((m) => m.clone());
      const iN = arr.indexOf(neck);
      if (iN < 0) continue;
      const local = new THREE.Matrix4().makeTranslation(mid.position.x, mid.position.y, mid.position.z);
      arr.push(mid);
      inv.push(local.clone().invert().multiply(inv[iN]));
      ns = new THREE.Skeleton(arr, inv);
      done.set(old, ns);
    }
    mesh.bind(ns, mesh.bindMatrix);
    if (!o.reweight) continue;

    const arr = ns.bones, inv = ns.boneInverses;
    const idx = (b) => arr.indexOf(b);
    const iNeck = idx(neck), iMid = idx(mid), iHead = idx(head);
    const iFam = new Set([iNeck, iHead, idx(bones.headfront), idx(bones.head_end)].filter((i) => i >= 0));
    const iArm = new Set(['LeftArm', 'LeftForeArm', 'LeftHand', 'RightArm', 'RightForeArm', 'RightHand'].map((n) => idx(bones[n])).filter((i) => i >= 0));
    // joint heights in bind space
    const jy = (i) => tmpV.setFromMatrixPosition(tmpM.copy(inv[i]).invert()).y;
    const yN = jy(iNeck), yM = jy(iMid), yH = jy(iHead), yTop = yH + o.blendTop;

    const g = mesh.geometry;
    const pos = g.attributes.position, si = g.attributes.skinIndex, sw = g.attributes.skinWeight;
    if (!pos || !si || !sw) continue;
    const bm = mesh.bindMatrix, n = pos.count;
    const wb = new Float32Array(arr.length);
    const touched = [];
    for (let v = 0; v < n; v++) {
      tmpV.set(pos.getX(v), pos.getY(v), pos.getZ(v)).applyMatrix4(bm);
      const y = tmpV.y;
      if (y < yN - 0.04) continue;                       // far below the neck: untouched
      // collect the weights of this vertex
      wb.fill(0);
      for (let k = 0; k < 4; k++) wb[si.getComponent(v, k)] += sw.getComponent(v, k);
      let fam = 0, arms = 0;
      for (const i of iFam) { fam += wb[i]; wb[i] = 0; }
      // 3) hair or face weighted to an arm or hand: back to the head
      if (y > yN + 0.02) { for (const i of iArm) if (wb[i] > 0) { arms += wb[i]; wb[i] = 0; stats.handFixed++; } }
      fam += arms;
      if (fam <= 0) continue;
      // 2) distribute the neck family by height: neck -> neckMid -> Head
      let aN = 0, aM = 0, aH = 0;
      if (y <= yN) aN = 1;
      else if (y < yM) { const t = smooth((y - yN) / (yM - yN)); aN = 1 - t; aM = t; }
      else if (y < yTop) { const t = smooth((y - yM) / (yTop - yM)); aM = 1 - t; aH = t; }
      else aH = 1;
      wb[iNeck] += fam * aN; wb[iMid] += fam * aM; wb[iHead] += fam * aH;
      // keep the four strongest
      const order = [];
      for (let i = 0; i < wb.length; i++) if (wb[i] > 1e-5) order.push(i);
      order.sort((a, b) => wb[b] - wb[a]);
      let sum = 0; for (let k = 0; k < Math.min(4, order.length); k++) sum += wb[order[k]];
      for (let k = 0; k < 4; k++) {
        const i = k < order.length ? order[k] : 0;
        si.setComponent(v, k, k < order.length ? i : 0);
        sw.setComponent(v, k, k < order.length ? wb[i] / sum : 0);
      }
      touched.push(v);
    }
    si.needsUpdate = true; sw.needsUpdate = true;
    stats.verts += n; stats.moved += touched.length;
  }

  // 3) the look
  const AY = new THREE.Vector3(0, 1, 0), AX = new THREE.Vector3(1, 0, 0), AZ = new THREE.Vector3(0, 0, 1);
  const qa = new THREE.Quaternion(), qb = new THREE.Quaternion(), qc = new THREE.Quaternion(), qd = new THREE.Quaternion(), qe = new THREE.Quaternion();
  const vo = new THREE.Vector3(), vp = new THREE.Vector3();
  // pivot of the head, expressed in the frame of neckMid (the parent of Head), rest orientation
  model.updateMatrixWorld(true);
  const sc = new THREE.Vector3(); model.getWorldScale(sc);
  const qRel = new THREE.Quaternion();
  model.getWorldQuaternion(qb).invert(); mid.getWorldQuaternion(qRel); qRel.premultiply(qb);
  const pivotParent = new THREE.Vector3(0, o.pivotUp / (sc.y || 1), 0).applyQuaternion(qRel.invert());

  const soft = (x, m) => (m > 0 ? m * Math.tanh(x / m) : 0);
  function chain(obj, out) { model.getWorldQuaternion(qb).invert(); obj.getWorldQuaternion(out); out.premultiply(qb); return out; }

  function setBone(b, rest, restPos, share, yaw, pitch, roll, pivot) {
    model.updateMatrixWorld(true);
    chain(b.parent, qa);
    qc.setFromAxisAngle(AY, yaw * share[0] * DEG);
    qd.setFromAxisAngle(AX, pitch * share[1] * DEG); qc.multiply(qd);
    if (roll) { qd.setFromAxisAngle(AZ, roll * share[2] * DEG); qc.multiply(qd); }
    qe.copy(qa).invert().multiply(qc).multiply(qa);
    b.quaternion.copy(qe).multiply(rest);
    if (pivot) {
      vo.copy(pivot).applyQuaternion(qe);
      b.position.copy(restPos).add(pivot).sub(vo);
    }
  }

  function look(yawDeg, pitchDeg, rollDeg) {
    const yaw = soft(yawDeg, o.limYaw);
    const pitch = pitchDeg < 0 ? soft(pitchDeg, o.limUp) : soft(pitchDeg, o.limDown);
    const roll = soft(rollDeg || 0, o.limRoll);
    const Y = o.yaw, P = o.pitch, R = o.roll;
    setBone(neck, restQ.neck, null, [Y[0], P[0], R[0]], yaw, pitch, roll, null);
    setBone(mid, restQ.mid, null, [Y[1], P[1], R[1]], yaw, pitch, roll, null);
    setBone(head, restQ.head, restP.head, [Y[2], P[2], R[2]], yaw, pitch, roll, pivotParent);
  }
  function reset() { neck.quaternion.copy(restQ.neck); mid.quaternion.copy(restQ.mid); head.quaternion.copy(restQ.head); head.position.copy(restP.head); }
  return { look, reset, bones: { neck, mid, head }, info: stats, options: o };
}
