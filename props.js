// props.js : low-poly props and arm poses for the Meshy rigs, built in code (adds nothing to the GLBs).
//   const props = createProps(THREE, gltf.scene);
//   props.set('ball');   // basketball in the right hand
//   props.set('tray');   // black tray with a wine glass and an espresso cup on the left hand
//   props.set('none');   // back to the rest pose
// Character space: +Y up, +Z forward (towards the camera at rotation 0), +X is the character's LEFT.
// Poses are written in character space, so they keep working while the model turns on scroll.

export function createProps(THREE, root) {
  const DEG = Math.PI / 180;
  const V = (x, y, z) => new THREE.Vector3(x, y, z);

  // ---------- pose helpers ----------
  const armBones = ['RightArm', 'RightForeArm', 'RightHand', 'LeftArm', 'LeftForeArm', 'LeftHand'];
  const bone = {};
  for (const n of armBones) bone[n] = root.getObjectByName(n);
  const rest = {};
  for (const n of armBones) if (bone[n]) rest[n] = bone[n].quaternion.clone();

  function rotateInChar(b, axis, deg) {
    root.updateMatrixWorld(true);
    const rq = new THREE.Quaternion(); root.getWorldQuaternion(rq);
    const pq = new THREE.Quaternion(); b.parent.getWorldQuaternion(pq);
    const rel = rq.clone().invert().multiply(pq);
    const ax = axis.clone().applyQuaternion(rel.clone().invert()).normalize();
    b.quaternion.premultiply(new THREE.Quaternion().setFromAxisAngle(ax, deg * DEG));
    root.updateMatrixWorld(true);
  }
  function resetArms() {
    for (const n of armBones) if (bone[n]) bone[n].quaternion.copy(rest[n]);
    root.updateMatrixWorld(true);
  }
  // steps: [boneName, [ax, ay, az], degrees]
  function applySteps(steps) {
    for (const [name, a, deg] of steps) if (bone[name]) rotateInChar(bone[name], V(a[0], a[1], a[2]), deg);
  }

  // ---------- textures and meshes ----------
  function ballTexture() {
    const c = document.createElement('canvas'); c.width = 128; c.height = 64;
    const g = c.getContext('2d');
    g.fillStyle = '#c4622c'; g.fillRect(0, 0, 128, 64);
    for (let i = 0; i < 420; i++) { g.fillStyle = Math.random() < 0.5 ? '#b3531f' : '#d17238'; g.fillRect((Math.random() * 128) | 0, (Math.random() * 64) | 0, 2, 1); }
    g.fillStyle = '#1a1009';
    g.fillRect(0, 31, 128, 2); g.fillRect(0, 0, 2, 64); g.fillRect(63, 0, 2, 64); g.fillRect(126, 0, 2, 64);
    for (let y = 0; y < 64; y++) { const dx = Math.round(11 * Math.sin(y / 63 * Math.PI)); g.fillRect(32 - dx, y, 2, 1); g.fillRect(96 + dx, y, 2, 1); }
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace; t.magFilter = THREE.NearestFilter; t.minFilter = THREE.NearestFilter; t.generateMipmaps = false;
    return t;
  }
  const mats = [];
  const M = (o) => { const m = new THREE.MeshLambertMaterial(Object.assign({ flatShading: true }, o)); mats.push(m); return m; };

  function makeBall() {
    const m = new THREE.Mesh(new THREE.IcosahedronGeometry(0.125, 2), M({ map: ballTexture() }));
    m.name = 'prop_ball';
    return m;
  }
  function lathe(pts, seg, mat) { return new THREE.Mesh(new THREE.LatheGeometry(pts.map(p => new THREE.Vector2(p[0], p[1])), seg), mat); }
  function makeTray() {
    const g = new THREE.Group(); g.name = 'prop_tray';
    const black = M({ color: 0x141416 });
    const base = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.012, 0.26), black); g.add(base);
    for (const [sx, sz, w, d] of [[0, 0.125, 0.36, 0.012], [0, -0.125, 0.36, 0.012], [0.174, 0, 0.012, 0.26], [-0.174, 0, 0.012, 0.26]]) {
      const r = new THREE.Mesh(new THREE.BoxGeometry(w, 0.022, d), black); r.position.set(sx, 0.012, sz); g.add(r);
    }
    // wine glass
    const glassMat = M({ color: 0xaeb8c0, transparent: true, opacity: 0.5, depthWrite: false });
    const wineMat = M({ color: 0x5c0d1a });
    const glass = new THREE.Group();
    glass.add(lathe([[0, 0], [0.042, 0], [0.042, 0.005], [0.007, 0.011], [0.007, 0.085], [0.028, 0.095], [0.05, 0.13], [0.052, 0.17], [0.04, 0.2], [0.036, 0.2]], 8, glassMat));
    glass.add(lathe([[0, 0.1], [0.03, 0.105], [0.046, 0.13], [0.048, 0.15], [0, 0.15]], 8, wineMat));
    glass.position.set(0.075, 0.006, -0.02); g.add(glass);
    // espresso cup on a saucer
    const white = M({ color: 0xe8e4dc }), coffee = M({ color: 0x2b1a10 });
    const cup = new THREE.Group();
    cup.add(lathe([[0, 0], [0.06, 0], [0.065, 0.008], [0.03, 0.012], [0, 0.012]], 8, white));
    cup.add(lathe([[0, 0.012], [0.026, 0.012], [0.034, 0.05], [0.0, 0.05]], 8, white));
    cup.add(lathe([[0, 0.046], [0.031, 0.046], [0.031, 0.048], [0, 0.048]], 8, coffee));
    const handle = new THREE.Mesh(new THREE.BoxGeometry(0.02, 0.024, 0.008), white); handle.position.set(0.04, 0.032, 0); cup.add(handle);
    cup.position.set(-0.085, 0.006, 0.03); g.add(cup);
    return g;
  }

  // ---------- poses ----------
  // right arm: elbow bent a little, forearm forward, ball resting on the open palm at hip height
  const BALL_POSE = [
    ['RightArm',     [0, 0, 1],  18],
    ['RightArm',     [1, 0, 0], -18],
    ['RightForeArm', [1, 0, 0], -62],
    ['RightHand',    [0, 0, 1],  75],
  ];
  // left arm: elbow bent, forearm horizontal in front, palm up, tray on the palm
  const TRAY_POSE = [
    ['LeftArm',      [0, 0, 1], -18],
    ['LeftArm',      [1, 0, 0], -25],
    ['LeftForeArm',  [1, 0, 0], -74],
    ['LeftHand',     [0, 0, 1], -80],
  ];
  const cfg = {
    ball: { hand: 'RightHand', pose: BALL_POSE, make: makeBall, offset: V(0, 0.105, 0.07), scale: 0.94 },
    tray: { hand: 'LeftHand',  pose: TRAY_POSE, make: makeTray, offset: V(0, 0.03, 0.06), scale: 0.85 },
  };
  const built = {}; let current = null;

  function set(kind, tune) {
    if (current && built[current]) built[current].visible = false;
    resetArms(); current = null;
    if (kind === 'none' || !cfg[kind]) return;
    const c = cfg[kind];
    const pose = (tune && tune.pose) || c.pose;
    applySteps(pose);
    const h = bone[c.hand]; if (!h) return;
    if (!built[kind]) { built[kind] = c.make(); }
    const p = built[kind];
    // place in character space around the posed hand, then hang it on the hand bone
    root.updateMatrixWorld(true);
    const hp = new THREE.Vector3(); h.getWorldPosition(hp);
    root.worldToLocal(hp);
    const off = (tune && tune.offset) || c.offset;
    root.add(p); p.position.copy(hp).add(off); p.rotation.set(0, (tune && tune.yaw) || 0, 0); p.scale.setScalar(c.scale || 1);
    root.updateMatrixWorld(true);
    h.attach(p);
    p.visible = true; current = kind;
  }
  function dispose() { set('none'); for (const k in built) if (built[k].parent) built[k].parent.remove(built[k]); for (const m of mats) { if (m.map) m.map.dispose(); m.dispose(); } }
  return { set, dispose, get current() { return current; }, bones: bone };
}
