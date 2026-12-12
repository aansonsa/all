// city.js : the street behind the character, PS1 style, one per country (Riga, Denmark, Italy), around a handheld camera that drifts a little. Every building is one of his own photographs, standing as a flat board (no generated houses).
// Boards stand at the sides of the character, at several depths, and behind him; some photographs hang upside down in the air.
// Haze planes between the layers, a court under the character, a low mist. The brush is depth aware: it hits the nearest surface along the pointer ray
// (the character first, then the boards, then the ground) and dissolves a blob around that point only.
// It has its own wide camera. The character is drawn afterwards by the main narrow camera, so its lens never changes.
//   const city = createCity(THREE);  scene.add nothing: render city.scene with city.camera first, then the character scene.
//   city.layout(narrowCamera, glassW, glassH, rx, ry, rw, rh);   // on every resize
//   city.update(t, dt, scrollProgress);                           // every frame: handheld sway, scroll parallax, haze drift
export function createCity(THREE, base = 'riga/') {
  const scene = new THREE.Scene();
  const group = new THREE.Group(); scene.add(group);
  const FOG = 0xe3d0c6;
  scene.fog = new THREE.Fog(FOG, 6, 125);
  scene.add(new THREE.AmbientLight(0xffffff, 2.0));
  const sun = new THREE.DirectionalLight(0xfff2e0, 1.35); sun.position.set(-4, 9, 6); scene.add(sun);

  const loader = new THREE.TextureLoader();
  const nearest = (t) => { t.colorSpace = THREE.SRGBColorSpace; t.magFilter = t.minFilter = THREE.NearestFilter; t.generateMipmaps = false; return t; };
  // one sky per country: Riga at dusk (deep blue over peach), Denmark under a pale northern overcast, Italy in a warm apricot evening
  const makeSky = (stops) => { const c = document.createElement('canvas'); c.width = 4; c.height = 128; const g = c.getContext('2d'); const gr = g.createLinearGradient(0, 0, 0, 128);
    stops.forEach(([o, col]) => gr.addColorStop(o, col)); g.fillStyle = gr; g.fillRect(0, 0, 4, 128); const t = nearest(new THREE.CanvasTexture(c)); t.minFilter = t.magFilter = THREE.LinearFilter; return t; };
  const SKY = {
    LV: makeSky([[0, '#3a4d86'], [0.42, '#8fa5cf'], [0.6, '#f2cdb3'], [0.7, '#f7dcc4'], [1, '#f7dcc4']]),
    DK: makeSky([[0, '#566b8a'], [0.42, '#93a5b8'], [0.6, '#cfd8de'], [0.7, '#e3e9ec'], [1, '#e3e9ec']]),
    IT: makeSky([[0, '#26407a'], [0.40, '#6a8bc2'], [0.58, '#f1b48a'], [0.7, '#f8cba1'], [1, '#f8cba1']]),
  };
  scene.background = SKY.LV;

  /* PS1: vertex positions snap to a coarse screen grid, so edges shimmer when the camera drifts */
  const snap = { value: new THREE.Vector2(160, 100) };
  // The brush lives in 3D. Each stroke is a ray from the camera through the pointer; on the CPU it is cut against what is really there (the character's body,
  // the photo boards with their cut-out alpha, the ground) and the nearest hit becomes a point H with a radius Q. Every surface and every dust mote measures
  // its own 3D distance to H, squeezed along the ray, so a stroke touches the thing it is on and not what stands behind or in front of it.
  const NB = 8;
  const DREAM = 1 / 1.2;                                          // the dissolve is 1.2 times weaker than the first version (it was 1.5 times weaker, a little too soft)
  const BR = {
    uBrushD: { value: Array.from({ length: NB }, () => new THREE.Vector3(0, 0, -1)) },     // ray direction of each stroke
    uBrushH: { value: Array.from({ length: NB }, () => new THREE.Vector3(0, 0, -1e4)) },   // where it hit
    uBrushS: { value: new Float32Array(NB) },                                              // strength (0 = this pass has nothing to do with it)
    uBrushQ: { value: new Float32Array(NB) },                                              // radius in metres at the hit
    uVoxel: { value: 4 }, uDream: { value: DREAM },
  };
  const TR = BR;
  const BRUSH_UNI = 'uniform vec3 uBrushD[8]; uniform vec3 uBrushH[8]; uniform float uBrushS[8]; uniform float uBrushQ[8];\n';
  const BRUSH_FN = `float brushAt(vec3 P) {
    float tb = 0.0;
    for (int i = 0; i < 8; i++) { float st = uBrushS[i]; if (st > 0.01) {
      vec3 d = P - uBrushH[i]; float a = dot(d, uBrushD[i]);
      float dl = length(vec2(length(d - uBrushD[i] * a), a * 1.6));                 // across the ray as it is, along it squeezed: other depths stay clean
      tb = max(tb, st * (1.0 - smoothstep(uBrushQ[i] * 0.25, uBrushQ[i], dl))); } }
    return tb;
  }\n`;
  const HF = { uHT: { value: 0 }, uHFog: { value: new THREE.Color(FOG) }, uHK: { value: 0.085 }, uSunC: { value: new THREE.Color(1.0, 0.8, 0.6) } };      // height fog: time, colour, how fast it thins with height
  const ps1 = (m) => {
    m.onBeforeCompile = (sh) => {
      sh.uniforms.uSnap = snap; Object.assign(sh.uniforms, HF, TR);
      sh.vertexShader = 'uniform vec2 uSnap; varying vec3 vWP;\n' + sh.vertexShader.replace('#include <project_vertex>',
        '#include <project_vertex>\n vWP = (modelMatrix * vec4(transformed, 1.0)).xyz;\n if (gl_Position.w > 0.4) { vec4 sn = gl_Position; sn.xyz /= sn.w; sn.xy = floor(sn.xy * uSnap + 0.5) / uSnap; sn.xyz *= gl_Position.w; gl_Position = sn; }');
      // ground fog in the spirit of height-based fog (density only depends on world height, a slow noise drifts through it)
      sh.fragmentShader = 'uniform float uHT, uHK, uDream, uVoxel; uniform vec3 uHFog, uSunC; varying vec3 vWP;\n' + BRUSH_UNI + BRUSH_FN + sh.fragmentShader.replace('#include <clipping_planes_fragment>',
        `#include <clipping_planes_fragment>
         float tb = brushAt(vWP) * uDream;
         float tn = fract(sin(dot(floor(vWP * uVoxel), vec3(12.9898, 78.233, 37.719))) * 43758.5453);
         if (tb > 0.46 + tn * 0.30) discard;`).replace('#include <fog_fragment>',
        `#include <fog_fragment>
         { vec3 vv = vWP - cameraPosition; float dd = length(vv); vec3 vd = vv / max(dd, 0.001);
           vec2 q = vWP.xz * 0.06 + vec2(uHT * 0.05, -uHT * 0.03);
           float nz = 0.55 + 0.45 * sin(q.x * 3.1 + sin(q.y * 2.3) * 2.0) * sin(q.y * 2.7 + uHT * 0.1);
           float hf = exp(-max(vWP.y, 0.0) * uHK) * nz;
           float ff = 1.0 - exp(-dd * 0.014 * hf);
           ff = max(ff, smoothstep(55.0, 110.0, dd) * 0.8);                                      // aerial perspective: the far layers melt into the glow
           float sc = pow(max(dot(vd, normalize(vec3(0.0, 0.10, -1.0))), 0.0), 5.0);             // light scattered in the fog towards the sun end of the street
           vec3 fogC = mix(uHFog, uSunC, sc * 0.62);
           gl_FragColor.rgb = mix(gl_FragColor.rgb, fogC, clamp(ff, 0.0, 0.86));
           float band = smoothstep(0.88, 1.0, sin(vWP.y * uVoxel * 1.3 - uHT * 3.0) * 0.5 + 0.5) * smoothstep(0.08, 0.4, tb) * 0.55;
           gl_FragColor.rgb += vec3(0.55, 0.85, 1.0) * (smoothstep(0.30, 0.46, tb + tn * 0.30) * 0.9 + band); }`);
    };
    return m;
  };
  const lam = (o) => ps1(new THREE.MeshLambertMaterial(o));

  /* ---------- procedural PS1 textures for the ground only (32x32, nearest) ---------- */
  const mk = (w, h, draw, rep) => {
    const c = document.createElement('canvas'); c.width = w; c.height = h; draw(c.getContext('2d'), w, h);
    const t = nearest(new THREE.CanvasTexture(c)); t.wrapS = t.wrapT = THREE.RepeatWrapping; if (rep) t.repeat.set(rep[0], rep[1]); return t;
  };
  const asphalt = mk(32, 32, (g, w, h) => {
    let s = 11; const r = () => (s = (s * 16807) % 2147483647) / 2147483647;
    g.fillStyle = '#5b6266'; g.fillRect(0, 0, w, h);
    for (let i = 0; i < 160; i++) { const v = 78 + Math.floor(r() * 30); g.fillStyle = `rgb(${v},${v + 3},${v + 5})`; g.fillRect((r() * w) | 0, (r() * h) | 0, 2, 2); }
  }, [14, 40]);
  const pave = mk(32, 32, (g, w, h) => {
    g.fillStyle = '#8b8f8c'; g.fillRect(0, 0, w, h); g.fillStyle = '#767a78';
    for (let y = 0; y < h; y += 8) g.fillRect(0, y, w, 1); for (let x = 0; x < w; x += 8) g.fillRect(x, 0, 1, h);
  }, [6, 40]);
  // a basketball court, red with white lines, after the courts in the photo
  const court = mk(128, 80, (g, w, h) => {
    g.fillStyle = '#a8283c'; g.fillRect(0, 0, w, h); g.fillStyle = '#2f8f6c'; g.fillRect(0, 0, w, 6); g.fillRect(0, h - 6, w, 6);
    g.strokeStyle = '#f3ebe4'; g.lineWidth = 1; g.strokeRect(6.5, 6.5, w - 13, h - 13);
    g.beginPath(); g.moveTo(w / 2 + 0.5, 6); g.lineTo(w / 2 + 0.5, h - 6); g.stroke();
    g.beginPath(); g.arc(w / 2 + 0.5, h / 2, 11, 0, Math.PI * 2); g.stroke();
    for (const s of [0, 1]) {
      const x0 = s ? w - 7 : 7, dir = s ? -1 : 1;
      g.strokeRect(s ? x0 - 28 + 0.5 : x0 + 0.5, h / 2 - 12.5, 28, 25);
      g.beginPath(); g.arc(x0 + dir * 28, h / 2, 10, s ? Math.PI * 0.5 : -Math.PI * 0.5, s ? Math.PI * 1.5 : Math.PI * 0.5); g.stroke();
      g.beginPath(); g.arc(x0 + dir * 9, h / 2, 24, s ? Math.PI * 0.72 : -Math.PI * 0.28, s ? Math.PI * 1.28 : Math.PI * 0.28); g.stroke();
    }
  });
  court.wrapS = court.wrapT = THREE.ClampToEdgeWrapping;
  const dash = mk(8, 32, (g, w, h) => { g.fillStyle = '#5b6266'; g.fillRect(0, 0, w, h); g.fillStyle = '#d9d4c4'; g.fillRect(3, 4, 2, 14); });
  dash.repeat.set(1, 80);

  /* ---------- ground ---------- */
  const SW = 7;                                                 // street half width
  // the ground stays in front of the camera (z from 3.5 back to -150) and is cut into strips: a plane that crosses the camera plane loses depth precision and fights with the decals
  const GZ0 = 3.5, GZ1 = -150, GL = GZ0 - GZ1, GC = (GZ0 + GZ1) / 2;
  const flat = (w, mat, y, into = group) => { const m = new THREE.Mesh(new THREE.PlaneGeometry(w, GL, 1, 30), mat); m.rotation.x = -Math.PI / 2; m.position.set(0, y, GC); into.add(m); return m; };
  const ground = flat(2 * SW, lam({ map: asphalt, polygonOffset: true, polygonOffsetFactor: 3, polygonOffsetUnits: 3 }), 0);
  const lane = flat(0.22, lam({ map: dash, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 }), 0.006);
  const pavs = [];
  for (const s of [-1, 1]) { const w = flat(3.0, lam({ map: pave }), 0.012); w.position.x = s * (SW + 1.5); pavs.push(w); }
  // the long side of the court runs down the street and its centre circle sits under the character's feet
  const courtM = new THREE.Mesh(new THREE.PlaneGeometry(13, 8.1), lam({ map: court })); courtM.rotation.set(-Math.PI / 2, 0, Math.PI / 2); courtM.position.set(0, 0.03, 0); courtM.material.polygonOffset = true; courtM.material.polygonOffsetFactor = -2; courtM.material.polygonOffsetUnits = -2; group.add(courtM);

  // one world per country: its own group, its own list of surfaces the brush can land on, its own things that move. The mist, the haze and the glow are shared.
  const mkWorld = (key) => { const g = new THREE.Group(); g.visible = key === 'LV'; group.add(g); return { key, g, pick: [], units: [] }; };
  const W = { LV: mkWorld('LV'), DK: mkWorld('DK'), IT: mkWorld('IT') };
  let act = W.LV, cur = W.LV;                          // act: the country on screen; cur: the one being built right now
  const world = W.LV.g;                                // Latvia (kept under this name for the page and the tests)
  [ground, lane, courtM, ...pavs].forEach((m) => { group.remove(m); world.add(m); });
  W.LV.pick.push(ground, courtM, ...pavs);
  const shared = new THREE.Group(); group.add(shared);  // haze planes and the glow at the end of the street: in every country
  let seed = 20260612; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;     // units: { g, kind, seed, ... }

  /* ---------- his photographs, cut from their skies, standing as boards ---------- */
  // size of each cut-out in pixels, so a board has the right proportions before the file has arrived
  const PX = {
    'c_aerial.png': [384, 230], 'c_court2.png': [256, 100], 'c_s13_full.png': [320, 115], 'c_milda_full.png': [174, 384], 'c_milda_statue.png': [144, 555],
    'c_milda_sunset.png': [209, 256], 'c_old_town.png': [320, 162], 'c_s13_corner.png': [256, 80], 'c_s13_street.png': [256, 235], 'c_s34_front.png': [256, 98],
    'c_s34_trees.png': [256, 128], 'c_tvtower.png': [78, 384], 'spr_oldtown.png': [224, 123], 'spr_peter.png': [72, 171], 'spr_statue.png': [56, 313], 'spr_town.png': [176, 105],
    'dk/dk_nyhavn.png': [384, 55], 'dk/dk_gym.png': [320, 136], 'dk/dk_gym2.png': [320, 131], 'dk/dk_castle.png': [256, 211],
    'it/it_duomo.png': [320, 219], 'it/it_naba.png': [320, 154], 'it/it_court.png': [320, 133], 'it/it_galleria.png': [209, 256],
  };
  const photos = {};                                   // one texture, one alpha mask and one material per file; the file itself is fetched when its country is asked for (loadCountry)
  const photo = (n) => photos[n] || (photos[n] = (() => {
    const mask = { w: 0, h: 0, a: null };              // the alpha of the cut-out, so the brush can tell a wall from the sky around it
    const t = nearest(new THREE.Texture());
    t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
    const P = { t, mask, cc: cur.key, started: null, mat: ps1(new THREE.MeshBasicMaterial({ map: t, alphaTest: 0.5, fog: true, side: THREE.DoubleSide })) };
    P.load = () => P.started || (P.started = new Promise((done) => loader.load((n.includes('/') ? '' : base) + n, (tx) => {
      t.image = tx.image; t.needsUpdate = true;
      try {
        const im = tx.image, c = document.createElement('canvas'); c.width = im.naturalWidth || im.width; c.height = im.naturalHeight || im.height;
        const g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(im, 0, 0);
        const d = g.getImageData(0, 0, c.width, c.height).data, a = new Uint8Array(c.width * c.height);
        for (let i = 0; i < a.length; i++) a[i] = d[i * 4 + 3];
        mask.w = c.width; mask.h = c.height; mask.a = a;
      } catch (e) { /* no pixels to read: the board counts as solid */ }
      done();
    }, undefined, () => { P.started = null; done(); })));   // a failed file is forgotten, so the next loadCountry (every scene change) asks for it again
    return P;
  })());
  // starts the files of one country ('LV', 'DK', 'IT'); safe to call again, every file is fetched once. The promise settles when they have all arrived or failed.
  const loadCountry = (key) => Promise.all(Object.values(photos).filter((P) => P.cc === key).map((P) => P.load()));
  const board = (n, w, x, z, yaw, o = {}) => {
    const P = photo(n), ar = PX[n][1] / PX[n][0];
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, w * ar), P.mat);
    m.position.set(x, (o.y || 0) + w * ar / 2, z); m.rotation.y = yaw; if (o.flip) m.scale.x = -1;
    m.name = n; m.userData.mask = P.mask; cur.g.add(m); cur.pick.push(m);
    if (o.move) cur.units.push({ g: m, kind: o.move, seed: rnd(), side: Math.sign(x) || 1, base: yaw });
    return m;
  };
  // a board at one side of the street. xi, zi: where its end nearest to the street stands; a: how far it is turned towards the camera.
  const side = (n, s, xi, zi, w, a, o = {}) => board(n, w, s * (xi + w / 2 * Math.cos(a)), zi + w / 2 * Math.sin(a), -s * a, Object.assign({ move: 'sway' }, o));
  // right: the 13th school receding towards the character, then the old town, the 34th, the rest of the 13th at the far end
  // the inner ends stand close to the character (about 3.8 m from his axis) so that both sides of him are houses, then step outwards as they recede.
  // right: the 13th school receding towards the end of the street, the old town, the 34th, the old town again, the long low 13th at the far end
  side('c_s13_street.png', 1, 3.8, -4, 9, 0.45);
  side('c_old_town.png', 1, 6.5, -16, 14, 0.20);
  side('c_s34_front.png', 1, 8.5, -30, 26, 0.10);
  side('spr_town.png', 1, 12, -48, 22, 0.08, { flip: true });
  side('c_s13_corner.png', 1, 12, -66, 38, 0.05);
  // left: the 34th school with its trees, the old town, the 34th front, the 13th mirrored, the old town mirrored
  side('c_s34_trees.png', -1, 3.8, -4.5, 10, 0.45);
  side('spr_oldtown.png', -1, 6.5, -14, 14, 0.20);
  side('c_s34_front.png', -1, 8.5, -28, 24, 0.10, { flip: true });
  side('c_s13_street.png', -1, 11, -44, 19, 0.08, { flip: true });
  side('c_old_town.png', -1, 12, -60, 30, 0.05, { flip: true });
  // two boards poking into the street at an angle, near the camera
  board('spr_peter.png', 5.2, 6.4, -13, -1.0, { move: 'ghost' });
  board('spr_statue.png', 3.2, -6.6, -15, 0.9, { move: 'ghost' });
  // the end of the street: the skyline, the monument standing, St Peter's, the TV tower
  board('c_aerial.png', 110, 0, -92, 0);
  board('spr_statue.png', 4, -5, -56, 0);
  board('spr_peter.png', 14, 7, -80, 0);
  board('c_tvtower.png', 11, -14, -96, 0);
  // photographs hanging upside down in the air, each with a second plane across it (when it is tall) so it has some body when it turns
  const hang = (n, w, x, yc, z, seedv, cross) => {
    const P = photo(n), ar = PX[n][1] / PX[n][0];
    const g = new THREE.Group(); const a = new THREE.Mesh(new THREE.PlaneGeometry(w, w * ar), P.mat); a.name = n; a.userData.mask = P.mask; g.add(a); cur.pick.push(a);
    if (cross) { const b = new THREE.Mesh(a.geometry, P.mat); b.name = n; b.userData.mask = P.mask; b.rotation.y = Math.PI / 2; g.add(b); cur.pick.push(b); }
    g.rotation.z = Math.PI; g.position.set(x, yc, z); cur.g.add(g); cur.units.push({ g, kind: 'milda', seed: seedv, side: Math.sign(x), base: yc }); return g;
  };
  hang('c_milda_full.png', 11, -10.5, 19, -19, 0.37, true);
  hang('c_milda_statue.png', 4.6, 8.5, 20, -30, 0.71, true);
  hang('c_milda_sunset.png', 15, -3, 31, -44, 0.52, false);
  hang('c_s13_full.png', 24, 12, 28, -58, 0.18, false);
  hang('c_court2.png', 18, 4.5, 24, -38, 0.63, false);
  hang('spr_oldtown.png', 15, -14, 25, -70, 0.88, false);

  const poleM = lam({ color: 0x3c4146 }), headM = new THREE.MeshBasicMaterial({ color: 0xfff1c9 });
  for (const s of [-1, 1]) for (let z = -4; z > -90; z -= 13) {
    const x = s * (SW + 0.6);
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.1, 6.4, 5, 1), poleM); pole.position.set(x, 3.2, z + (s > 0 ? 3.5 : 0)); cur.g.add(pole);
    const arm = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.1, 0.1), poleM); arm.position.set(x - s * 0.7, 6.35, pole.position.z); cur.g.add(arm);
    const head = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.18, 0.3), headM); head.position.set(x - s * 1.45, 6.28, pole.position.z); cur.g.add(head);
  }

  /* ---------- Denmark and Italy: the same street, built from his own photographs of those places ---------- */
  // ground textures, all 32x32 or 128x80 and nearest, like the asphalt
  const lcg = (n) => { let s = n; return () => (s = (s * 16807) % 2147483647) / 2147483647; };
  const brickDK = mk(32, 32, (g, w, h) => {
    const r = lcg(5); g.fillStyle = '#5a3c38'; g.fillRect(0, 0, w, h);
    for (let y = 0; y < h; y += 4) for (let x = ((y / 4) % 2) ? -4 : 0; x < w; x += 8) { const v = r(); g.fillStyle = v < 0.34 ? '#9a5a4a' : v < 0.7 ? '#8a4c42' : '#a8695c'; g.fillRect(x + 1, y + 1, 6, 3); }
  }, [14, 40]);
  const paveDK = mk(32, 32, (g, w, h) => { g.fillStyle = '#a3a29f'; g.fillRect(0, 0, w, h); g.fillStyle = '#8b8a86'; for (let y = 0; y < h; y += 16) g.fillRect(0, y, w, 1); for (let x = 0; x < w; x += 16) g.fillRect(x, 0, 1, h); }, [6, 40]);
  // the sports hall floor under his feet: wooden boards with blue lines, after the hall at his school in Nyborg
  const hallDK = mk(128, 80, (g, w, h) => {
    g.fillStyle = '#c8975a'; g.fillRect(0, 0, w, h);
    for (let y = 0; y < h; y += 4) { g.fillStyle = (y / 4) % 2 ? '#bd8a4e' : '#d3a468'; g.fillRect(0, y, w, 3); }
    for (let x = 5; x < w; x += 16) { g.fillStyle = '#a97840'; g.fillRect(x, 0, 1, h); }
    g.strokeStyle = '#2d5aa0'; g.lineWidth = 1; g.strokeRect(6.5, 6.5, w - 13, h - 13);
    g.beginPath(); g.moveTo(w / 2 + 0.5, 6); g.lineTo(w / 2 + 0.5, h - 6); g.stroke();
    g.beginPath(); g.arc(w / 2 + 0.5, h / 2, 11, 0, Math.PI * 2); g.stroke();
    for (const s2 of [0, 1]) { const x0 = s2 ? w - 7 : 7, dir = s2 ? -1 : 1; g.beginPath(); g.arc(x0, h / 2, 26, s2 ? Math.PI * 0.5 : -Math.PI * 0.5, s2 ? Math.PI * 1.5 : Math.PI * 0.5); g.stroke(); g.beginPath(); g.moveTo(x0 + dir * 26, h / 2 - 4); g.lineTo(x0 + dir * 26, h / 2 + 4); g.stroke(); }
  });
  hallDK.wrapS = hallDK.wrapT = THREE.ClampToEdgeWrapping;
  const cobbleIT = mk(32, 32, (g, w, h) => {
    const r = lcg(7); g.fillStyle = '#403d46'; g.fillRect(0, 0, w, h);
    for (let y = 0; y < h; y += 4) for (let x = ((y / 4) % 2) ? -2 : 0; x < w; x += 4) { const c = 74 + Math.floor(r() * 44); g.fillStyle = `rgb(${c},${c - 4},${c + 8})`; g.fillRect(x, y, 3, 3); }
  }, [14, 40]);
  const paveIT = mk(32, 32, (g, w, h) => { g.fillStyle = '#cfc5ad'; g.fillRect(0, 0, w, h); g.fillStyle = '#aaa18c'; for (let y = 0; y < h; y += 16) g.fillRect(0, y, w, 1); for (let x = 0; x < w; x += 16) g.fillRect(x, 0, 1, h); }, [6, 40]);
  // the piazza floor under his feet: a marble chessboard with a gold edge
  const floorIT = mk(64, 64, (g, w, h) => {
    for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) { g.fillStyle = (x + y) % 2 ? '#52665b' : '#ddd4c1'; g.fillRect(x * 8, y * 8, 8, 8); }
    g.strokeStyle = '#b58a3c'; g.lineWidth = 2; g.strokeRect(1, 1, w - 2, h - 2);
  });
  floorIT.wrapS = floorIT.wrapT = THREE.ClampToEdgeWrapping;

  const groundFor = (street, pave, padMap, pw, ph, rz) => {
    const into = cur.g;
    const gr = flat(2 * SW, lam({ map: street, polygonOffset: true, polygonOffsetFactor: 3, polygonOffsetUnits: 3 }), 0, into);
    const pv = [];
    for (const s of [-1, 1]) { const w = flat(3.0, lam({ map: pave }), 0.012, into); w.position.x = s * (SW + 1.5); pv.push(w); }
    const pad = new THREE.Mesh(new THREE.PlaneGeometry(pw, ph), lam({ map: padMap, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }));
    pad.rotation.set(-Math.PI / 2, 0, rz); pad.position.set(0, 0.03, 0); into.add(pad);
    cur.pick.push(gr, pad, ...pv);
  };
  const lampsFor = (style) => {
    const iron = lam({ color: style === 'DK' ? 0x1f2c27 : 0x3a2c22 }), lit = ps1(new THREE.MeshBasicMaterial({ color: style === 'DK' ? 0xfff0cf : 0xffd9a0 }));
    for (const s of [-1, 1]) for (let z = -4; z > -90; z -= 13) {
      const x = s * (SW + 0.6), zz = z + (s > 0 ? 3.5 : 0);
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.1, 5.6, 6, 1), iron); pole.position.set(x, 2.8, zz); cur.g.add(pole); cur.pick.push(pole);
      if (style === 'DK') { const globe = new THREE.Mesh(new THREE.SphereGeometry(0.34, 7, 5), lit); globe.position.set(x, 5.85, zz); cur.g.add(globe); cur.pick.push(globe); }
      else { const arm = new THREE.Mesh(new THREE.BoxGeometry(1.2, 0.09, 0.09), iron); arm.position.set(x - s * 0.6, 5.5, zz); cur.g.add(arm); cur.pick.push(arm);
        const lan = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.62, 0.42), lit); lan.position.set(x - s * 1.2, 5.15, zz); cur.g.add(lan); cur.pick.push(lan); }
    }
  };

  /* ---------- low-poly props that float in the street: film gear, pizza, wine. Few polygons, flat colours, and every one of them can be brushed away ---------- */
  const fm = (c, o) => lam(Object.assign({ color: c, flatShading: true }, o));
  const part = (geo, m, x = 0, y = 0, z = 0) => { const o = new THREE.Mesh(geo, m); o.position.set(x, y, z); return o; };
  const UP = new THREE.Vector3(0, 1, 0);
  const PR = {
    camera() {
      const g = new THREE.Group(), body = fm(0x2d3036), trim = fm(0x6b6f76), blk = fm(0x101113);
      g.add(part(new THREE.BoxGeometry(0.5, 0.36, 0.95), body));
      g.add(part(new THREE.BoxGeometry(0.22, 0.3, 0.6), trim, 0, 0.33, -0.12));
      const l = part(new THREE.CylinderGeometry(0.13, 0.15, 0.4, 8), blk, 0, 0, -0.66); l.rotation.x = Math.PI / 2; g.add(l);
      g.add(part(new THREE.BoxGeometry(0.34, 0.3, 0.14), blk, 0, 0.02, -0.92));
      g.add(part(new THREE.BoxGeometry(0.1, 0.12, 0.3), trim, 0, -0.26, 0.1));
      g.add(part(new THREE.BoxGeometry(0.05, 0.05, 0.05), ps1(new THREE.MeshBasicMaterial({ color: 0xff3b30 })), 0.2, 0.12, -0.46));
      return g;
    },
    tripod() {
      const g = new THREE.Group(), leg = fm(0x23262b), head = fm(0x4a4e55);
      for (let i = 0; i < 3; i++) {
        const a = i * Math.PI * 2 / 3, foot = new THREE.Vector3(Math.sin(a) * 0.7, 0, Math.cos(a) * 0.7), top = new THREE.Vector3(0, 1.4, 0);
        const d = top.clone().sub(foot), l = part(new THREE.CylinderGeometry(0.025, 0.035, d.length(), 5), leg); l.position.copy(foot).addScaledVector(d, 0.5); l.quaternion.setFromUnitVectors(UP, d.clone().normalize()); g.add(l);
      }
      g.add(part(new THREE.BoxGeometry(0.2, 0.09, 0.26), head, 0, 1.42, 0));
      const h = part(new THREE.CylinderGeometry(0.014, 0.014, 0.5, 4), head, 0.25, 1.3, 0.2); h.rotation.set(0.9, 0, 1.2); g.add(h);
      g.position.y = -0.7; const w = new THREE.Group(); w.add(g); return w;
    },
    clapper() {
      const g = new THREE.Group();
      const stripes = mk(32, 8, (c, w, h) => { c.fillStyle = '#16171a'; c.fillRect(0, 0, w, h); c.fillStyle = '#f1efe9'; for (let x = -8; x < w; x += 8) { c.beginPath(); c.moveTo(x, h); c.lineTo(x + 4, h); c.lineTo(x + 8, 0); c.lineTo(x + 4, 0); c.fill(); } });
      const marks = mk(32, 24, (c, w, h) => { c.fillStyle = '#16171a'; c.fillRect(0, 0, w, h); c.fillStyle = '#e8e6df'; for (let y = 4; y < h; y += 5) c.fillRect(2, y, w - 4, 1); c.fillRect(w / 2, 2, 1, h - 4); });
      g.add(part(new THREE.BoxGeometry(0.9, 0.6, 0.05), fm(0x16171a)));
      for (const sz of [1, -1]) { const f = part(new THREE.PlaneGeometry(0.86, 0.56), lam({ map: marks }), 0, 0, sz * 0.027); if (sz < 0) f.rotation.y = Math.PI; g.add(f); }
      const arm = new THREE.Group(); arm.position.set(-0.45, 0.31, 0); arm.rotation.z = 0.38;
      arm.add(part(new THREE.BoxGeometry(0.9, 0.13, 0.05), lam({ map: stripes }), 0.45, 0.03, 0.01)); g.add(arm);
      return g;
    },
    reel() {
      const g = new THREE.Group(), m = fm(0x3a3d44), d = fm(0x0f1012), film = fm(0x3b2a1e);
      const disc = part(new THREE.CylinderGeometry(0.42, 0.42, 0.06, 12), m); disc.rotation.x = Math.PI / 2; g.add(disc);
      const rim = part(new THREE.CylinderGeometry(0.36, 0.36, 0.1, 12), film); rim.rotation.x = Math.PI / 2; g.add(rim);
      for (let i = 0; i < 5; i++) { const a = i * Math.PI * 2 / 5, h = part(new THREE.CylinderGeometry(0.075, 0.075, 0.075, 6), d, Math.sin(a) * 0.22, Math.cos(a) * 0.22, 0); h.rotation.x = Math.PI / 2; g.add(h); }
      const hub = part(new THREE.CylinderGeometry(0.06, 0.06, 0.09, 6), fm(0xb8bcc4)); hub.rotation.x = Math.PI / 2; g.add(hub);
      return g;
    },
    pizza() {
      const g = new THREE.Group(), dough = fm(0xe0a24a), cheese = fm(0xf2c75b), pep = fm(0xb02d2a);
      const tri = (k) => { const sh = new THREE.Shape(); sh.moveTo(0, 0); sh.lineTo(-0.42 * k, 1.0); sh.lineTo(0.42 * k, 1.0); sh.closePath(); return sh; };
      const base = new THREE.Mesh(new THREE.ExtrudeGeometry(tri(1), { depth: 0.06, bevelEnabled: false }), dough); g.add(base);
      const top = new THREE.Mesh(new THREE.ExtrudeGeometry(tri(0.9), { depth: 0.02, bevelEnabled: false }), cheese); top.position.set(0, 0.03, 0.06); top.scale.set(1, 0.94, 1); g.add(top);
      const crust = part(new THREE.CylinderGeometry(0.075, 0.075, 0.86, 6), fm(0xb8702f), 0, 1.0, 0.04); crust.rotation.z = Math.PI / 2; g.add(crust);
      for (const [x, y] of [[0, 0.3], [-0.14, 0.62], [0.15, 0.7]]) { const p = part(new THREE.CylinderGeometry(0.075, 0.075, 0.022, 6), pep, x, y, 0.09); p.rotation.x = Math.PI / 2; g.add(p); }
      g.children.forEach((c) => { c.position.y -= 0.5; }); const w = new THREE.Group(); w.add(g); g.rotation.x = Math.PI / 2; return w;
    },
    wine() {
      const g = new THREE.Group();
      const glass = lam({ color: 0xdbe9f0, transparent: true, opacity: 0.5, depthWrite: false, side: THREE.DoubleSide });
      const prof = [[0, 0], [0.17, 0], [0.17, 0.02], [0.03, 0.05], [0.03, 0.42], [0.09, 0.47], [0.22, 0.58], [0.26, 0.72], [0.2, 0.88], [0.14, 0.92]].map(([x, y]) => new THREE.Vector2(x, y));
      g.add(new THREE.Mesh(new THREE.LatheGeometry(prof, 8), glass));
      g.add(new THREE.Mesh(new THREE.LatheGeometry([[0, 0.56], [0.2, 0.6], [0.235, 0.7], [0.19, 0.8], [0, 0.8]].map(([x, y]) => new THREE.Vector2(x, y)), 8), fm(0x7d1230)));
      g.children.forEach((c) => { c.position.y -= 0.46; }); return g;
    },
  };
  // a prop floats where he put it: it bobs, turns slowly and leans; the farther it is, the bigger it is made so it still reads
  const prop = (kind, x, y, z, k = 1) => {
    const g = PR[kind](), sc = (1.25 + -z * 0.06) * k, sd = rnd(); g.scale.setScalar(sc); g.position.set(x, y, z); g.rotation.y = sd * 6.28;
    g.traverse((o) => { if (o.isMesh) { o.name = kind; cur.pick.push(o); } });
    cur.g.add(g); cur.units.push({ g, kind: 'float', seed: sd, y0: y, r0: sd * 6.28, spin: (sd - 0.5) * 0.5, tx: (rnd() - 0.5) * 0.9, tz: (rnd() - 0.5) * 0.9 });
  };

  /* Denmark: a red brick street, a hall floor under his feet, the long colourful row, two school blocks and the castle */
  cur = W.DK;
  groundFor(brickDK, paveDK, hallDK, 13, 8.1, Math.PI / 2);
  lampsFor('DK');
  const DKN = 'dk/dk_nyhavn.png', DKG = 'dk/dk_gym.png', DKH = 'dk/dk_gym2.png', DKC = 'dk/dk_castle.png';
  side(DKC, 1, 3.8, -4, 9.5, 0.45);
  side(DKN, 1, 6.5, -16, 58, 0.20);
  side(DKG, 1, 8.5, -30, 26, 0.10);
  side(DKC, 1, 12, -50, 24, 0.08, { flip: true });
  side(DKH, 1, 12, -68, 38, 0.05, { flip: true });
  side(DKG, -1, 3.8, -4.5, 12, 0.45);
  side(DKN, -1, 6.5, -14, 50, 0.20, { flip: true });
  side(DKH, -1, 8.5, -28, 24, 0.10, { flip: true });
  side(DKG, -1, 11, -44, 30, 0.08, { flip: true });
  side(DKN, -1, 12, -62, 64, 0.05);
  board(DKC, 5, 6.4, -13, -1.0, { move: 'ghost' });
  board(DKH, 4.2, -6.6, -15, 0.9, { move: 'ghost' });
  board(DKN, 130, 0, -92, 0);
  board(DKC, 30, 7, -80, 0);
  board(DKG, 40, -18, -88, 0);
  hang(DKC, 14, -10.5, 19, -19, 0.37, true);
  hang(DKH, 17, 8.5, 20, -30, 0.71, true);
  hang(DKN, 40, -3, 31, -44, 0.52, false);
  hang(DKG, 24, 12, 28, -58, 0.18, false);
  hang(DKC, 18, -14, 25, -70, 0.88, false);
  hang(DKH, 20, 4.5, 24, -38, 0.63, false);
  [[-5.5, 3.2, -3], [6.5, 7.5, -9], [-9, 10.5, -21], [4.2, 12.5, -33]].forEach((p) => prop('camera', ...p));
  [[5.2, 2.2, -2.5], [-7.5, 6, -11], [9.5, 4, -17], [-3.5, 9.5, -27]].forEach((p) => prop('tripod', ...p));
  [[-4.2, 5.2, -6], [3.6, 8.8, -14], [-8, 3, -24]].forEach((p) => prop('reel', ...p));
  [[7.4, 5.6, -6], [-6.2, 12, -16]].forEach((p) => prop('clapper', ...p));

  /* Italy: dark cobbles, a marble chessboard under his feet, his school and its courtyard, the Duomo at the end of the street */
  cur = W.IT;
  groundFor(cobbleIT, paveIT, floorIT, 9, 9, 0);
  lampsFor('IT');
  const ITD = 'it/it_duomo.png', ITN = 'it/it_naba.png', ITC = 'it/it_court.png', ITG = 'it/it_galleria.png';
  side(ITN, 1, 3.8, -4, 12, 0.45);
  side(ITC, 1, 6.5, -16, 22, 0.20);
  side(ITN, 1, 8.5, -30, 26, 0.10, { flip: true });
  side(ITC, 1, 12, -48, 30, 0.08, { flip: true });
  side(ITN, 1, 12, -66, 40, 0.05);
  side(ITC, -1, 3.8, -4.5, 12, 0.45);
  side(ITN, -1, 6.5, -14, 20, 0.20, { flip: true });
  side(ITC, -1, 8.5, -28, 26, 0.10, { flip: true });
  side(ITN, -1, 11, -44, 28, 0.08);
  side(ITC, -1, 12, -60, 34, 0.05, { flip: true });
  board(ITD, 5.5, 6.4, -13, -1.0, { move: 'ghost' });
  board(ITG, 4, -6.6, -15, 0.9, { move: 'ghost' });
  board(ITD, 52, 0, -90, 0);
  board(ITD, 24, -8, -58, 0);
  hang(ITG, 11, -10.5, 19, -19, 0.37, true);
  hang(ITG, 8, 8.5, 20, -30, 0.71, true);
  hang(ITD, 20, -3, 31, -44, 0.52, false);
  hang(ITN, 24, 12, 28, -58, 0.18, false);
  hang(ITC, 18, 4.5, 24, -38, 0.63, false);
  hang(ITD, 14, -14, 25, -70, 0.88, false);
  [[-5.2, 3.4, -3], [6.2, 8.4, -8], [-8.8, 6.8, -15], [3.6, 11.6, -22], [9.8, 4.6, -26]].forEach((p) => prop('pizza', ...p));
  [[5.4, 2.4, -2.2], [-6.8, 9.2, -9], [8.2, 6.8, -14], [-3.8, 12.8, -19], [-10.5, 4.4, -30]].forEach((p) => prop('wine', ...p));
  [[-4.4, 6.0, -5], [7.4, 11, -12], [-9.5, 12.5, -25]].forEach((p) => prop('camera', ...p));
  [[4.5, 4.8, -5.5], [-8.0, 8, -12]].forEach((p) => prop('clapper', ...p));
  [[-6.5, 3.2, -8.5], [9.4, 8.8, -20]].forEach((p) => prop('tripod', ...p));
  cur = W.LV;

  /* ---------- haze between the layers, a glow where the street ends, and a low drifting mist (in every city) ---------- */
  const hazes = [];
  [-10, -20, -32, -46, -62].forEach((z, i) => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(120, 90), new THREE.MeshBasicMaterial({ color: FOG, transparent: true, opacity: 0.045 + i * 0.012, depthWrite: false, fog: false }));
    m.position.set(0, 20, z); shared.add(m); hazes.push({ m, z, ph: i * 1.7 });
  });
  const glowTex = (() => { const c = document.createElement('canvas'); c.width = c.height = 128; const g = c.getContext('2d'); const r = g.createRadialGradient(64, 64, 2, 64, 64, 64);
    r.addColorStop(0, 'rgba(255,252,240,0.95)'); r.addColorStop(0.35, 'rgba(255,248,230,0.35)'); r.addColorStop(1, 'rgba(255,248,230,0)'); g.fillStyle = r; g.fillRect(0, 0, 128, 128); return new THREE.CanvasTexture(c); })();
  const glow = new THREE.Mesh(new THREE.PlaneGeometry(110, 70), new THREE.MeshBasicMaterial({ map: glowTex, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false, opacity: 1 }));
  glow.position.set(0, 6, -100); shared.add(glow);
  // mist: soft banks of fog that roll slowly down the street at different heights and depths (camera-facing, so they read as volume)
  const puffTex = (() => { const c = document.createElement('canvas'); c.width = 128; c.height = 64; const g = c.getContext('2d'); let sd = 9; const r = () => (sd = (sd * 16807) % 2147483647) / 2147483647;
    for (let i = 0; i < 26; i++) { const x = 18 + r() * 92, y = 12 + r() * 40, rad = 9 + r() * 18; const gr = g.createRadialGradient(x, y, 0, x, y, rad);
      gr.addColorStop(0, 'rgba(255,255,255,0.30)'); gr.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = gr; g.fillRect(0, 0, 128, 64); }
    const t = new THREE.CanvasTexture(c); return t; })();
  const mistGroup = new THREE.Group(); scene.add(mistGroup);
  const puffs = [];
  for (let i = 0; i < 26; i++) {
    const m = new THREE.Sprite(new THREE.SpriteMaterial({ map: puffTex, color: FOG, transparent: true, opacity: 0.08 + rnd() * 0.12, depthWrite: false, fog: false }));
    m.scale.set(9 + rnd() * 16, 3.5 + rnd() * 5, 1); m.position.set((rnd() - 0.5) * 30, 0.8 + rnd() * 6, 2 - rnd() * 72);
    mistGroup.add(m); puffs.push({ m, v: (rnd() - 0.5) * 0.9, bob: rnd() * 6, y0: m.position.y });
  }
  const mistFog = (hex) => { mistGroup.children.forEach((m) => m.material.color.set(hex)); };

  /* ---------- dream: the 3D brush and the dust that flees from it, in every city and around the character ---------- */
  const coarse = matchMedia('(pointer: coarse)').matches;
  const reduceMQ = matchMedia('(prefers-reduced-motion: reduce)'); // reduced motion: the street holds still (scroll and pointer still move it, because those are the visitor's own input)
  const ring = [];                                      // recent brush strokes in ndc: { x, y, str }
  let lastPush = 0;
  const dustVS = `uniform float uT, uScale, uDream; uniform vec3 uVol, uVolC; attribute vec4 aSeed; varying float vA; varying vec3 vC;
      ${BRUSH_UNI}
      void main(){
        vec3 base = uVolC + (aSeed.xyz - 0.5) * uVol;
        float t = uT * 0.12;
        vec3 pos = base + vec3(sin(t * 1.3 + aSeed.x * 40.0), sin(t * 0.9 + aSeed.y * 30.0) * 0.6, sin(t * 1.1 + aSeed.z * 50.0)) * (0.05 * uVol.x + 0.2);
        vec3 push = vec3(0.0); float b = 0.0;
        for (int i = 0; i < 8; i++) { float st = uBrushS[i]; if (st > 0.01) {
          vec3 d = pos - uBrushH[i]; float a = dot(d, uBrushD[i]); vec3 off = d - uBrushD[i] * a; float ol = length(off);
          float dl = length(vec2(ol, a * 1.6)); float rad = uBrushQ[i] * 1.15;
          float k = st * (1.0 - smoothstep(rad * 0.2, rad, dl)); if (k > b) { b = k; } push += (off / max(ol, 0.001)) * k; } }
        b *= uDream;
        pos += push * (0.35 + aSeed.w) * 0.12 * (length(pos - cameraPosition) * 0.3 + 0.6);
        pos += vec3(sin(aSeed.x * 90.0 + uT * 2.0), cos(aSeed.y * 90.0 + uT * 1.7), sin(aSeed.z * 90.0 + uT * 2.3)) * b * (0.04 * uVol.x + 0.12);
        vec4 mv = viewMatrix * vec4(pos, 1.0);
        gl_Position = projectionMatrix * mv;
        gl_PointSize = min(uScale * (0.5 + aSeed.w) * (1.0 + 2.5 * b) / max(-mv.z, 0.5), 26.0);
        vA = (0.0 + 0.22 * step(0.5, uVol.x - 3.0) + 0.9 * b) * smoothstep(84.0, 18.0, -mv.z);
        vC = mix(vec3(1.0, 0.93, 0.82), vec3(0.72, 0.9, 1.0), aSeed.w);
      }`;
  const dustFS = `varying float vA; varying vec3 vC; void main(){ float d = length(gl_PointCoord - 0.5) * 2.0; gl_FragColor = vec4(vC, smoothstep(1.0, 0.0, d) * vA); }`;
  const makeDust = (n, vol, volC, size) => {
    const geo = new THREE.BufferGeometry(); const seeds = new Float32Array(n * 4); for (let i = 0; i < seeds.length; i++) seeds[i] = rnd();
    geo.setAttribute('aSeed', new THREE.BufferAttribute(seeds, 4)); geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
    const U = { uT: { value: 0 }, uScale: { value: 400 }, uVol: { value: new THREE.Vector3(...vol) }, uVolC: { value: new THREE.Vector3(...volC) }, uBrushD: BR.uBrushD, uBrushH: BR.uBrushH, uBrushS: BR.uBrushS, uBrushQ: BR.uBrushQ, uDream: BR.uDream };
    const pts = new THREE.Points(geo, new THREE.ShaderMaterial({ uniforms: U, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, vertexShader: dustVS, fragmentShader: dustFS }));
    pts.frustumCulled = false; pts.userData.U = U; pts.userData.size = size; return pts;
  };
  const dust = makeDust(coarse ? 4500 : 9000, [22, 14, 66], [0, 7.3, -30], 0.085); scene.add(dust);               // drifting dust in the street, faintly visible all the time
  const heroDust = makeDust(coarse ? 1800 : 3500, [1.4, 1.9, 0.9], [0, 0.95, 0], 0.012);                         // sparks that only exist where the brush passes the character
  heroDust.material.uniforms.uVol.value.set(1.4, 1.9, 0.9);
  // u, v: the pointer in the glass (0..1 from the top left), speed 0..1. Strokes fade by themselves, so the world heals when the pointer rests.
  function brush(u, v, speed, dt) {
    const now = performance.now();
    if (speed > 0.02 && u >= -0.1 && u <= 1.1 && now - lastPush > 35) { ring.push({ x: u * 2 - 1, y: 1 - 2 * v, str: Math.min(1, 0.5 + speed) }); if (ring.length > NB) ring.shift(); lastPush = now; }
    for (const r of ring) r.str *= Math.exp(-dt * 1.7);
    while (ring.length && ring[0].str < 0.03) ring.shift();
  }
  /* what a stroke lands on. The character is a capsule standing at the origin (feet on the court), seen by his own narrow camera, and he is in front of everything.
     The city camera then cuts the stroke against the boards (only where the photograph is solid), the hanging photographs and the ground; the nearest hit wins. */
  const HERO = { ya: 0.30, yb: 1.55, r: 0.36 };
  const rayC = new THREE.Raycaster(), rayH = new THREE.Raycaster(), ndc = new THREE.Vector2(), O = new THREE.Vector3();
  let heroCam = null;
  const hits = [];                                      // for tests: what each stroke touched in the last city pass
  function capsule(o, d) {                              // distance along the ray to the capsule, or -1
    let best = Infinity;
    const ox = o.x, oz = o.z, A = d.x * d.x + d.z * d.z, B = 2 * (ox * d.x + oz * d.z), C = ox * ox + oz * oz - HERO.r * HERO.r;
    if (A > 1e-9) { const disc = B * B - 4 * A * C; if (disc >= 0) { const sq = Math.sqrt(disc); for (const t of [(-B - sq) / (2 * A), (-B + sq) / (2 * A)]) { if (t > 0) { const y = o.y + d.y * t; if (y >= HERO.ya && y <= HERO.yb && t < best) best = t; } } } }
    for (const cy of [HERO.ya, HERO.yb]) {
      const px = o.x, py = o.y - cy, pz = o.z, bq = px * d.x + py * d.y + pz * d.z, cq = px * px + py * py + pz * pz - HERO.r * HERO.r, disc = bq * bq - cq;
      if (disc >= 0) { const t = -bq - Math.sqrt(disc); if (t > 0 && t < best) best = t; }
    }
    return best === Infinity ? -1 : best;
  }
  function landing() {                                  // nearest solid hit of rayC on the boards, hanging photographs and ground
    const hs = rayC.intersectObjects(act.pick, false);
    for (const h of hs) {
      const mk = h.object.userData.mask;
      if (mk && mk.a && h.uv) { const x = Math.min(mk.w - 1, Math.max(0, (h.uv.x * mk.w) | 0)), y = Math.min(mk.h - 1, Math.max(0, ((1 - h.uv.y) * mk.h) | 0)); if (mk.a[y * mk.w + x] < 128) continue; }
      return h;
    }
    return null;
  }
  // before each pass: where each stroke landed in this pass, how big a voxel is, and which strokes this pass should draw at all
  function bindPass(which, cam) {
    cam.updateMatrixWorld(); cam.updateProjectionMatrix();
    const hero = which === 'hero', R = hero ? 0.07 : 0.16;
    BR.uVoxel.value = hero ? 26 : 4;
    if (!hero) { act.g.updateMatrixWorld(true); O.setFromMatrixPosition(cam.matrixWorld); }
    if (heroCam && heroCam !== cam) { heroCam.updateMatrixWorld(); heroCam.updateProjectionMatrix(); }
    for (let i = 0; i < NB; i++) {
      const r = ring[i]; if (!r) { BR.uBrushS.value[i] = 0; if (!hero) hits[i] = null; continue; }
      ndc.set(r.x, r.y);
      let ht = -1;
      if (heroCam) { rayH.setFromCamera(ndc, heroCam); ht = capsule(rayH.ray.origin, rayH.ray.direction); }
      if (hero) {
        if (ht > 0) { const d = rayH.ray.direction, o = rayH.ray.origin; BR.uBrushD.value[i].copy(d); BR.uBrushH.value[i].set(o.x + d.x * ht, o.y + d.y * ht, o.z + d.z * ht); BR.uBrushQ.value[i] = R * (ht + 2); BR.uBrushS.value[i] = r.str; }
        else BR.uBrushS.value[i] = 0;
        continue;
      }
      rayC.setFromCamera(ndc, cam); const d = rayC.ray.direction; BR.uBrushD.value[i].copy(d);
      if (ht > 0) { BR.uBrushS.value[i] = 0; hits[i] = { who: 'hero', t: ht }; continue; }       // he is in front: the city behind him is left alone
      const h = landing(), t = h ? h.distance : 30;                                                 // the sky has no surface: the dust in the street still answers
      BR.uBrushH.value[i].set(O.x + d.x * t, O.y + d.y * t, O.z + d.z * t); BR.uBrushQ.value[i] = R * (t + 2); BR.uBrushS.value[i] = r.str;
      hits[i] = { who: h ? h.object.name || 'ground' : 'sky', t };
    }
  }
  // the character's own materials get the same dissolve, voxel rim and scan bands, measured against the character's camera.
  // They also carry the skin change: a front sweeps down the body, cells on one side of it decay (vertices shake, colours invert on the seam)
  // while the next skin is built from the cells on the other side. Both skins use the same cell field, so the two masks fit each other.
  // Per material: dis.on (0 or 1), dis.k (+1 the skin that leaves, -1 the skin that arrives), dis.v (0..1, how far the front has gone).
  const DIS_FN = `
    #define DISW 0.08
    float disH(vec3 c){ return fract(sin(dot(c, vec3(12.9898, 78.233, 37.719))) * 43758.5453); }
    vec3 disH3(vec3 c){ return vec3(disH(c), disH(c + 7.1), disH(c + 13.7)); }
    float disN(vec3 wp){ float hh = disH(floor(wp * 22.0)); float sw = 1.0 - clamp(wp.y / 1.8, 0.0, 1.0); return hh * 0.58 + sw * 0.42; }
    float disF(float v){ return v * (1.0 + 2.0 * DISW) - DISW; }
  `;
  function patchHero(mat) {
    if (mat.userData.dreamPatched) return mat; mat.userData.dreamPatched = true; const prev = mat.onBeforeCompile;
    const dis = mat.userData.dis = { on: { value: 0 }, k: { value: 1 }, v: { value: 0 } };
    mat.onBeforeCompile = (sh, r) => {
      if (prev) prev(sh, r);
      Object.assign(sh.uniforms, HF, BR);
      sh.uniforms.uDisOn = dis.on; sh.uniforms.uDisK = dis.k; sh.uniforms.uDis = dis.v;
      sh.vertexShader = 'varying vec3 vWP; uniform float uHT, uDisOn, uDisK, uDis;\n' + DIS_FN + sh.vertexShader.replace('#include <project_vertex>',
        `if (uDisOn > 0.5) {
           vec3 w0 = (modelMatrix * vec4(transformed, 1.0)).xyz;
           float e0 = 1.0 - smoothstep(0.0, DISW * 2.2, abs(disN(w0) - disF(uDis)));
           transformed += (disH3(floor(w0 * 9.0) + floor(uHT * 16.0)) - 0.5) * 0.06 * e0;
         }
         #include <project_vertex>\n vWP = (modelMatrix * vec4(transformed, 1.0)).xyz;`);
      sh.fragmentShader = 'uniform float uHT, uDream, uVoxel, uDisOn, uDisK, uDis; varying vec3 vWP;\n' + DIS_FN + BRUSH_UNI + BRUSH_FN + sh.fragmentShader.replace('#include <clipping_planes_fragment>',
        `#include <clipping_planes_fragment>
         float dBand = 0.0;
         if (uDisOn > 0.5) {
           float da = uDisK * (disN(vWP) - disF(uDis));
           if (da < 0.0) discard;
           dBand = 1.0 - smoothstep(0.0, DISW, da);
         }
         float tb = brushAt(vWP) * uDream;
         float tn = fract(sin(dot(floor(vWP * uVoxel), vec3(12.9898, 78.233, 37.719))) * 43758.5453);
         if (tb > 0.46 + tn * 0.30) discard;`).replace('#include <fog_fragment>',
        `#include <fog_fragment>
         { float band = smoothstep(0.88, 1.0, sin(vWP.y * uVoxel * 1.3 - uHT * 3.0) * 0.5 + 0.5) * smoothstep(0.08, 0.4, tb) * 0.55;
           gl_FragColor.rgb += vec3(0.55, 0.85, 1.0) * (smoothstep(0.30, 0.46, tb + tn * 0.30) * 0.9 + band); }
         if (uDisOn > 0.5) {
           float fl = step(0.30, fract(disH(floor(vWP * 22.0) + 3.0) * 7.0 + uHT * 9.0));
           gl_FragColor.rgb = mix(gl_FragColor.rgb, vec3(1.0) - gl_FragColor.rgb, dBand * (0.6 + 0.4 * fl));
           gl_FragColor.rgb += vec3(0.25, 0.85, 1.0) * dBand * dBand * 0.5;
         }`);
    };
    mat.needsUpdate = true; return mat;
  }

  /* ---------- the wide camera ---------- */
  const camera = new THREE.PerspectiveCamera(60, 1, 0.1, 190); camera.rotation.order = 'YXZ';
  const HOME = new THREE.Vector3(0, 1.15, 4.4); let pitch = 0.2;
  const v3 = new THREE.Vector3();
  /* The city camera is told where the narrow camera sees the character's feet, and tilts until the court centre lands on the same screen point. */
  function layout(narrow, W, H, rx, ry, rw, rh) {
    heroCam = narrow;
    camera.aspect = rw / rh; camera.fov = 60; camera.setViewOffset(rw, rh, -rx, -ry, W, H);
    narrow.updateMatrixWorld(); const target = v3.set(0, 0, 0).project(narrow).y;
    camera.position.copy(HOME); let lo = -0.2, hi = 0.8;
    for (let i = 0; i < 22; i++) {
      const mid = (lo + hi) / 2; camera.rotation.set(mid, 0, 0); camera.updateMatrixWorld(); camera.updateProjectionMatrix();
      const y = v3.set(0, 0, 0).project(camera).y; if (y > target) lo = mid; else hi = mid;           // looking higher moves the origin down
    }
    pitch = (lo + hi) / 2; snap.value.set(W / 6, H / 6);
  }
  /* the camera follows the pointer: cx and cy are the eased pointer, -1 to 1. It slides and turns a little toward it, and the hero camera is told how far the court origin moved on screen
     (par, in normalised device units) so the character keeps standing on the court. */
  const par = { x: 0, y: 0 };
  function update(t, dt, p, px = 0, cx = 0, cy = 0) {
    if (reduceMQ.matches) { t = 0; dt = 0; }
    // handheld: a slow drift in place, plus a little yaw and roll from the scroll turn
    const sx = Math.sin(t * 0.31) * 0.14 + Math.sin(t * 0.77 + 1.3) * 0.04, sy = Math.sin(t * 0.43 + 0.6) * 0.045;
    camera.position.set(HOME.x + sx, HOME.y + sy, HOME.z);
    camera.rotation.set(pitch + Math.sin(t * 0.37 + 2.0) * 0.006, Math.sin(t * 0.23) * 0.012 + Math.sin(p * Math.PI * 2 * 3) * 0.035, Math.sin(t * 0.29 + 0.4) * 0.006 + Math.sin(p * Math.PI * 2 * 3 + 1.0) * 0.008);
    if (!reduceMQ.matches && (cx || cy)) {
      camera.updateMatrixWorld(); v3.set(0, 0, 0).project(camera); const x0 = v3.x, y0 = v3.y;
      camera.position.x += cx * 0.4; camera.position.y += cy * 0.05; camera.rotation.y -= cx * 0.05; camera.rotation.x += cy * 0.02;
      camera.updateMatrixWorld(); v3.set(0, 0, 0).project(camera); par.x = v3.x - x0; par.y = v3.y - y0;
    } else { par.x = 0; par.y = 0; }
    hazes.forEach((h) => { h.m.position.z = h.z + Math.sin(t * 0.25 + h.ph) * 1.4; });
    glow.material.opacity = 0.92 + Math.sin(t * 0.5) * 0.08;
    HF.uHT.value = t; dust.userData.U.uT.value = t; heroDust.userData.U.uT.value = t;
    puffs.forEach((p) => { p.m.position.x += p.v * dt; if (p.m.position.x > 22) p.m.position.x = -22; if (p.m.position.x < -22) p.m.position.x = 22; p.m.position.y = p.y0 + Math.sin(t * 0.2 + p.bob) * 0.5; });
    // the street never holds still: the boards turn a little on their own, the scroll through the country and the pointer push them further, the hanging photographs bob and turn
    const SEG = { LV: [0, 0.34], DK: [0.34, 0.67], IT: [0.67, 1] }[act.key], ln = Math.max(0, Math.min(1, (p - SEG[0]) / (SEG[1] - SEG[0])));
    for (const u of act.units) {
      const sd = u.seed, sp = Math.sin(t * 0.35 + sd * 9) * 0.04 + (sd - 0.5) * 0.8 * ln + px * (sd - 0.5) * 0.4;
      if (u.kind === 'ghost') u.g.rotation.y = u.base + sp;
      else if (u.kind === 'sway') u.g.rotation.y = u.base + sp * 0.4;
      else if (u.kind === 'float') { u.g.position.y = u.y0 + Math.sin(t * 0.4 + sd * 7) * 0.55; u.g.rotation.y = u.r0 + t * u.spin + px * 0.3; u.g.rotation.x = u.tx + Math.sin(t * 0.31 + sd * 5) * 0.18; u.g.rotation.z = u.tz + Math.sin(t * 0.27 + sd * 3) * 0.16; }
      else if (u.kind === 'milda') { u.g.position.y = u.base + Math.sin(t * 0.33 + sd * 4) * 0.9; u.g.rotation.y = Math.sin(t * 0.17 + sd * 3) * 0.5 + px * 0.25; u.g.rotation.z = Math.PI + Math.sin(t * 0.21 + 1 + sd) * 0.05; }
    }
  }
  // every country has its own street, sky, fog and light; the mist, the haze and the dust are shared and only change colour
  const MOOD = {
    LV: { fog: 0xe3d0c6, sun: [1.0, 0.8, 0.6], sunL: 0xfff2e0, sunI: 1.35, glow: 0xffffff },
    DK: { fog: 0xb7c4d2, sun: [0.80, 0.90, 1.0], sunL: 0xe3edf8, sunI: 1.35, glow: 0xb9d2ea },
    IT: { fog: 0xeac6a4, sun: [1.0, 0.72, 0.44], sunL: 0xffdcae, sunI: 1.5, glow: 0xffc48c },
  };
  function setMood(key) {
    const k = W[key] ? key : 'LV', M = MOOD[k]; act = W[k];
    for (const kk in W) W[kk].g.visible = kk === k;
    scene.background = SKY[k]; scene.fog.color.setHex(M.fog); mistFog(M.fog); HF.uHFog.value.setHex(M.fog); HF.uSunC.value.setRGB(M.sun[0], M.sun[1], M.sun[2]);
    sun.color.setHex(M.sunL); sun.intensity = M.sunI; glow.material.color.setHex(M.glow); hazes.forEach((h) => h.m.material.color.setHex(M.fog));
  }
  // called with the drawing buffer size in device pixels (named rw, rh here) and the glass size in css px (W, H); only the buffer height is used, for the size of the dust points
  const setRes = (rw, rh, W, H) => { const f = rh / (2 * Math.tan(30 * Math.PI / 360)); dust.userData.U.uScale.value = dust.userData.size * f; heroDust.userData.U.uScale.value = heroDust.userData.size * f * 1.6; };
  return { scene, camera, group, world, key: () => act.key, worlds: W, loadCountry, layout, update, parallax: par, setMood, brush, setRes, setDream: (v) => { BR.uDream.value = v ? DREAM : 0; dust.visible = !!v; heroDust.visible = !!v; }, bindPass, patchHero, heroDust, court: courtM, ground, ring, hits, hero: HERO };
}
