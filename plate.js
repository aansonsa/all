// plate.js : a crumpled, cast and stamped silver sheet lit by a flashlight, drawn straight to the canvas.
// Technique: a height map is baked once per size. The sheet is bent (low waves, a diagonal fold, a lifted corner, two dents) and the
// letters are punched into it, so the letters bend with the metal. The bake keeps: R = relief (0.5 is the flat sheet), G = plate coverage,
// B = signed distance to the cut edge, A = hairline scratches. Every frame one pass shades it as satin brushed aluminium:
// a crumpled foil of planar facets (computed here, per pixel) on top of the stored bends, a contrasty studio reflection that the facets pick up
// as chrome and black, a short shadow march for the stamp shoulders, and a short flashlight with the same falloff as before. Outside the plate nothing is drawn: the exact page black.
//   const plate = createPlate(THREE, renderer, { relief: 'raised' | 'sunk' });
//   plate.setSize(cssW, cssH);                // css px of the canvas, call on resize
//   plate.setRect(x, y, w, h);                // css px of the plate inside the canvas
//   plate.setMask(canvas2d, texelsPerCssPx);  // letters as grey levels on black (grey = punch depth), the size of the rect times the bake scale
//   plate.update(t, { light:{x,y}, tilt:{x,y}, power, hover:{x,y,w,h}|null, hoverA, ambient, steps });   // light and hover in plate uv, origin top left
//   plate.render();
export function createPlate(THREE, renderer, opts) {
  const o = Object.assign({ relief: 'raised', inset: 0.034 }, opts || {});
  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const tri = new THREE.BufferGeometry();
  tri.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
  const vert = 'varying vec2 vUv; void main(){ vUv = position.xy * 0.5 + 0.5; gl_Position = vec4(position.xy, 0.0, 1.0); }';

  const GLSL_NOISE = `
    float hash12(vec2 p){ vec3 p3 = fract(vec3(p.xyx) * .1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
    vec2 hash22(vec2 p){ vec3 p3 = fract(vec3(p.xyx) * vec3(.1031, .1030, .0973)); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.xx + p3.yz) * p3.zy); }
    float vnoise(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
      return mix(mix(hash12(i), hash12(i + vec2(1.0, 0.0)), f.x), mix(hash12(i + vec2(0.0, 1.0)), hash12(i + vec2(1.0, 1.0)), f.x), f.y); }
    float fbm(vec2 p){ float a = 0.5, s = 0.0; for (int i = 0; i < 5; i++) { s += a * vnoise(p); p = p * 2.03 + 17.1; a *= 0.5; } return s; }
    float sdRound(vec2 p, vec2 b, float r){ vec2 q = abs(p) - b + r; return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r; }`;

  // the bends of the sheet, shared by the bake (where the letters and the outline follow them) and by the light pass (where they are shaded)
  // byte render targets (no float colour buffer): a signed value is stored as v * scale + 0.5 so it survives the clamp to 0..1 (uEnc 1); float targets keep the plain value (uEnc 0)
  const GLSL_ENC = `const float ENC_SL = 0.4, ENC_SD = 4.0;`;
  const GLSL_SHAPE = `
    const float SEED = 3.7;
    float lowfbm(vec2 p){ float a = 0.5, s = 0.0; for (int i = 0; i < 3; i++) { s += a * vnoise(p); p = p * 2.07 + 11.3; a *= 0.5; } return s / 0.875; }
    float foldD(vec2 p){ return dot(p - vec2(0.58 * uAspect, 0.46), vec2(0.58, 0.81)) + (lowfbm(p * 1.6 + 5.0) - 0.5) * 0.16; }
    // height of the bent sheet in plate-height units (1 = the plate height)
    float macroH(vec2 p){
      float waves = (lowfbm(p * 0.80 + SEED) - 0.5) * 0.085;                       // oil-canning
      float crease = (smoothstep(-0.080, 0.080, foldD(p)) - 0.5) * 0.011;         // a soft diagonal fold
      float cr = length(p - vec2(uAspect, 0.0));
      float corner = 0.050 * exp(-cr * cr * 4.2);                                  // a lifted corner
      vec2 d1 = p - vec2(0.27 * uAspect, 0.31), d2 = p - vec2(0.79 * uAspect, 0.72);
      float dents = -0.0055 * exp(-dot(d1, d1) / 0.0070) - 0.0040 * exp(-dot(d2, d2) / 0.0050);
      return waves + crease + corner + dents;
    }
    // in-plane displacement: the sheet is twisted and slides across the fold, so edges and lines of text are not straight
    vec2 warpD(vec2 p){
      vec2 q = p * 0.70 + SEED;
      vec2 w = vec2(lowfbm(q) - 0.5, lowfbm(q + 7.7) - 0.5) * 0.058;
      w += 0.014 * vec2(-(p.y - 0.5), p.x - 0.5 * uAspect);
      w += vec2(0.58, 0.81) * (smoothstep(-0.045, 0.045, foldD(p)) - 0.5) * 0.018;
      return w * uWarp;
    }`;

  /* ---------- crumple bake: slope of a crumpled sheet in RG, valley darkness in B, ridge glint in A (once per size) ---------- */
  const crumMat = new THREE.ShaderMaterial({
    uniforms: { uAspect: { value: 1 }, uWarp: { value: 1 }, uEnc: { value: 0 } },
    vertexShader: vert,
    fragmentShader: `
      precision highp float; varying vec2 vUv; uniform float uAspect, uWarp, uEnc;
      ${GLSL_ENC}
      ${GLSL_NOISE}
      ${GLSL_SHAPE}
      vec2 rot2(vec2 p, float a){ float c = cos(a), s = sin(a); return vec2(c * p.x - s * p.y, s * p.x + c * p.y); }
      // 1 on a crease (where the noise crosses its middle), a kink there: long sharp lines that wander
      float rid(vec2 p){ return 1.0 - abs(2.0 * vnoise(p) - 1.0); }
      float crumH(vec2 p){
        vec2 w = vec2(fbm(p * 1.1 + 3.0), fbm(p * 1.1 + 9.0)) - 0.5;
        vec2 q = p + w * 0.60;
        float h = 0.0;
        h += 0.060 * rid(rot2(q, 0.4) * vec2(2.2, 3.0) + 1.0);
        h -= 0.030 * rid(rot2(q, -0.8) * vec2(3.9, 3.4) + 7.0);
        h += 0.016 * rid(rot2(q, 1.9) * vec2(7.0, 5.8) + 13.0);
        h -= 0.008 * rid(rot2(q, 0.1) * vec2(12.0, 14.0) + 21.0);
        h += 0.0016 * rid(rot2(q, 2.7) * 24.0 + 5.0);
        return h;
      }
      void main(){
        vec2 p = vec2(vUv.x * uAspect, vUv.y);
        vec2 pm = p - warpD(p);
        pm *= 1.0 + 0.9 * (1.0 - min(uAspect, 1.0));
        float e1 = 0.0014, e2 = 0.008;
        float h0 = crumH(pm);
        vec2 slope = vec2(crumH(pm + vec2(e1, 0.0)) - crumH(pm - vec2(e1, 0.0)), crumH(pm + vec2(0.0, e1)) - crumH(pm - vec2(0.0, e1))) / (2.0 * e1);
        float lap = (crumH(pm + vec2(e2, 0.0)) + crumH(pm - vec2(e2, 0.0)) + crumH(pm + vec2(0.0, e2)) + crumH(pm - vec2(0.0, e2)) - 4.0 * h0) / e2;
        vec2 sl = slope * uWarp;
        gl_FragColor = vec4(uEnc > 0.5 ? sl * ENC_SL + 0.5 : sl, clamp(lap * 1.3, 0.0, 1.0), clamp(-lap * 1.1, 0.0, 1.0));
      }`,
    depthTest: false, depthWrite: false,
  });
  const crumScene = new THREE.Scene(); const crumMesh = new THREE.Mesh(tri, crumMat); crumMesh.frustumCulled = false; crumScene.add(crumMesh);
  let crumRT = null;

  /* ---------- bake: relief in R, plate coverage in G, distance to the cut edge in B, scratches in A ---------- */
  const bakeMat = new THREE.ShaderMaterial({
    uniforms: { tMask: { value: null }, tCrum: { value: null }, uRes: { value: new THREE.Vector2(512, 512) }, uAspect: { value: 1 }, uWarp: { value: 1 }, uSc: { value: 1 }, uSign: { value: o.relief === 'sunk' ? -1 : 1 }, uIns: { value: 0.03 }, uSoft: { value: 1 }, uTrench: { value: 1 }, uEnc: { value: 0 } },
    vertexShader: vert,
    fragmentShader: `
      precision highp float; varying vec2 vUv; uniform sampler2D tMask, tCrum; uniform vec2 uRes; uniform float uAspect, uWarp, uSc, uSign, uIns, uSoft, uTrench, uEnc;
      ${GLSL_ENC}
      ${GLSL_NOISE}
      ${GLSL_SHAPE}
      float maskBlur(vec2 uv, float rad){
        vec2 e = rad / uRes; float s = texture2D(tMask, uv).r * 2.0;
        for (int i = 0; i < 8; i++) { float a = 6.2831853 * float(i) / 8.0; s += texture2D(tMask, uv + vec2(cos(a), sin(a)) * e).r; }
        for (int i = 0; i < 8; i++) { float a = 6.2831853 * (float(i) + 0.5) / 8.0; s += texture2D(tMask, uv + vec2(cos(a), sin(a)) * e * 2.0).r * 0.7; }
        return s / (2.0 + 8.0 + 5.6);
      }
      // a wide soft copy of the mask: the metal around a stamp is drawn in and dishes slightly
      float haloBlur(vec2 uv, float rad){
        vec2 e = rad / uRes; float s = texture2D(tMask, uv).r * 1.5, w = 1.5;
        for (int r = 1; r <= 3; r++) {
          float rr = float(r) / 3.0, wt = 1.5 - rr * 0.7;
          for (int i = 0; i < 8; i++) { float a = 6.2831853 * (float(i) + 0.5 * float(r)) / 8.0; s += texture2D(tMask, uv + vec2(cos(a), sin(a)) * e * rr).r * wt; w += wt; }
        }
        return s / w;
      }
      // hairline scratches: a few long ones, many short ones
      float scratches(vec2 p){
        float s = 0.0;
        for (int i = 0; i < 16; i++) {
          float f = float(i) + 1.0;
          vec2 r1 = hash22(vec2(f, 4.1)), r2 = hash22(vec2(f, 9.7));
          vec2 c0 = vec2(r1.x * uAspect, r1.y);
          float ang = r2.x * 3.14159265;
          vec2 d = vec2(cos(ang), sin(ang));
          vec2 dp = p - c0;
          float along = dot(dp, d);
          float across = dot(dp, vec2(-d.y, d.x)) + (vnoise(vec2(along * 18.0, f * 3.1)) - 0.5) * 0.0014;
          float len = (i < 1) ? (0.14 + 0.20 * r2.y) : (0.02 + 0.07 * r2.y);
          float wd = (i < 1) ? 0.0007 : 0.0006;
          float line = (1.0 - smoothstep(wd, wd * 2.4, abs(across))) * (1.0 - smoothstep(len * 0.30, len * 0.5, abs(along)));
          s = max(s, line * (0.10 + 0.30 * hash12(vec2(f, 2.2))));
        }
        return s;
      }
      // a bite out of the cut: a ragged disc, positive inside it
      float bite(vec2 c, vec2 ctr, float r, float k){ vec2 d = c - ctr; return r * (1.0 + (vnoise(d * 55.0 + k * 7.0) - 0.5) * 0.5) - length(d); }
      void main(){
        vec2 uv = vUv;                                          // origin bottom left
        vec2 p = vec2(uv.x * uAspect, uv.y);
        vec2 pm = p - warpD(p);                                 // material coordinates: the outline, the letters and the scratches are bent together
        vec2 uvm = vec2(pm.x / uAspect, pm.y);
        vec2 crs = texture2D(tCrum, uv).xy; if (uEnc > 0.5) crs = (crs - 0.5) / ENC_SL;
        vec2 sh = crs * 0.006;              // the crinkles carry the material sideways, so a word breaks and shifts across a crease
        vec2 c = vec2(pm.x - 0.5 * uAspect, pm.y - 0.5) - sh * 0.8;
        float uw = min(uAspect, 1.0);                           // sizes of the bites follow the short side
        float edgeN = (fbm(pm * 3.0 + SEED) - 0.5) * 0.022 * uw + (fbm(pm * 13.0 + SEED) - 0.5) * 0.0075 + (fbm(pm * 52.0 + SEED) - 0.5) * 0.0026;
        vec2 hb = vec2(uAspect * 0.5 - uIns, 0.5 - uIns);
        float sd = sdRound(c, hb, 0.011) + edgeN;
        // cast / torn silhouette: a few bites on the border and two nibbled corners
        sd = max(sd, bite(c, vec2(-0.55 * hb.x, hb.y), 0.030 * uw, 1.0));
        sd = max(sd, bite(c, vec2(0.18 * hb.x, hb.y + 0.002), 0.016 * uw, 2.0));
        sd = max(sd, bite(c, vec2(hb.x, hb.y), 0.062 * uw, 3.0));
        sd = max(sd, bite(c, vec2(hb.x + 0.002, -0.20), 0.024 * uw, 4.0));
        sd = max(sd, bite(c, vec2(0.42 * hb.x, -hb.y), 0.034 * uw, 5.0));
        sd = max(sd, bite(c, vec2(-hb.x, -hb.y), 0.052 * uw, 6.0));
        sd = max(sd, bite(c, vec2(-hb.x - 0.002, 0.28 * hb.y), 0.022 * uw, 7.0));
        sd = max(sd, bite(c, vec2(-hb.x, -0.45), 0.014 * uw, 8.0));
        // guard: whatever the bend does, the metal never reaches the rect border, so nothing grey can leak onto the page black
        sd = max(sd, 0.004 - min(min(p.x, uAspect - p.x), min(uv.y, 1.0 - uv.y)));
        float inside = 1.0 - smoothstep(-0.0011, 0.0011, sd);
        // the letters are not clean vectors: the metal oozed. The mask is read through a wobble, the shoulders are rounded.
        vec2 wob = vec2(fbm(pm * 34.0 + 3.0) - 0.5, fbm(pm * 34.0 + 11.0) - 0.5) * 0.0036 + vec2(fbm(pm * 9.0 + 1.0) - 0.5, fbm(pm * 9.0 + 5.0) - 0.5) * 0.0032;
        vec2 uvw = uvm + vec2((wob.x - sh.x) / uAspect, wob.y - sh.y);
        float m1 = maskBlur(uvw, 1.6 * uSc * uSoft);
        float hl = haloBlur(uvw, 3.8 * uSc);
        float nz = (fbm(pm * 95.0 + 2.0) - 0.5) * 0.22 + (fbm(pm * 260.0 + 5.0) - 0.5) * 0.08;
        float shoulder = smoothstep(0.04 + nz, 0.78 + nz, m1);
        // thin strokes (small type) keep a crisp tight shoulder, wide letters keep the soft oozing one
        float m2 = maskBlur(uvw, 0.75 * uSc);
        shoulder = max(shoulder, 0.95 * smoothstep(0.10 + nz * 0.5, 0.52 + nz * 0.5, m2));
        float lvl = clamp((max(m1, m2 * 0.9) - 0.50) / 0.50, 0.0, 1.0);
        float relief = shoulder * mix(0.60, 1.0, lvl);
        // a fine contour line around everything that is punched, and a trench the metal was drawn into
        float ring = 1.0 - smoothstep(0.0, 0.035, abs(hl - 0.14));
        float stamp = relief - uTrench * (0.22 * hl * (1.0 - shoulder) + 0.03 * ring * (1.0 - shoulder));
        // the cut edge: a thick rolled bevel and a lip
        float bevel = smoothstep(-0.011, 0.0, sd);
        float lip = smoothstep(-0.022, -0.014, sd) * (1.0 - smoothstep(-0.014, -0.008, sd));
        float h = 0.5 + 0.45 * uSign * stamp - 0.46 * bevel + 0.14 * lip;
        gl_FragColor = vec4(h, inside, uEnc > 0.5 ? sd * ENC_SD + 0.5 : sd, scratches(pm));
      }`,
    depthTest: false, depthWrite: false,
  });
  const bakeScene = new THREE.Scene(); const bakeMesh = new THREE.Mesh(tri, bakeMat); bakeMesh.frustumCulled = false; bakeScene.add(bakeMesh);
  let heightRT = null, maskTex = null;

  /* ---------- relight: the flashlight pass ---------- */
  const U = {
    tHeight: { value: null }, tCrum: { value: null }, uCanvas: { value: new THREE.Vector2(1, 1) }, uRect: { value: new THREE.Vector4(0, 0, 1, 1) }, uHRes: { value: new THREE.Vector2(512, 512) },
    uLight: { value: new THREE.Vector3(0.5, 0.5, 0.3) }, uTilt: { value: new THREE.Vector2(0, 0) }, uPower: { value: 1 }, uAmbient: { value: 0.07 },
    uHover: { value: new THREE.Vector4(0, 0, 0, 0) }, uHoverA: { value: 0 }, uAspect: { value: 1 }, uWarp: { value: 1 }, uTime: { value: 0 }, uSteps: { value: 10 }, uCr: { value: 1 }, uFaceCr: { value: 0.22 }, uFaceGrain: { value: 0.85 }, uTiltK: { value: 1 }, uEdgeK: { value: 1 }, uInk: { value: 0 }, uEnc: { value: 0 },
  };
  const mat = new THREE.ShaderMaterial({
    uniforms: U, depthTest: false, depthWrite: false,
    vertexShader: vert,
    fragmentShader: `
      precision highp float; varying vec2 vUv; uniform sampler2D tHeight, tCrum;
      uniform vec2 uCanvas, uHRes, uTilt; uniform vec4 uRect, uHover; uniform vec3 uLight;
      uniform float uPower, uAmbient, uHoverA, uAspect, uWarp, uTime, uSteps, uCr, uFaceCr, uFaceGrain, uTiltK, uEdgeK, uInk, uEnc;
      ${GLSL_ENC}
      ${GLSL_NOISE}
      ${GLSL_SHAPE}
      const vec3 BG = vec3(0.001518, 0.001518, 0.001821);                      // exactly #050506 after the sRGB conversion: the page black
      const vec3 F0 = vec3(0.86, 0.87, 0.885);                                 // satin aluminium: a little below mirror silver, slightly cool
      const float INKV = 0.92;                                                   // linear light of the flat letters in high contrast mode
      const float K = 0.0133;                                                   // full punch depth in plate-height units
      float H(vec2 uv){ return texture2D(tHeight, uv).r; }
      vec2 rot2(vec2 p, float a){ float c = cos(a), s = sin(a); return vec2(c * p.x - s * p.y, s * p.x + c * p.y); }
      // a soft, dim studio: a sky above a blurred horizon and two broad soft boxes. Satin metal does not mirror hard edges, so facets turn a little lighter or darker, never chrome and black.
      float boxM(vec2 r, vec2 c, vec2 hs, float soft){ vec2 d = abs(r - c) - hs; return (1.0 - smoothstep(0.0, soft, d.x)) * (1.0 - smoothstep(0.0, soft, d.y)); }
      float studio(vec3 r){
        float hor = smoothstep(-0.34, 0.34, r.y * 0.92 + r.x * 0.38 - 0.04);
        float e = 0.16 + 0.50 * hor * (0.60 + 0.40 * smoothstep(-0.2, 0.9, r.y));
        e += 0.50 * boxM(r.xy, vec2(-0.42, 0.46), vec2(0.24, 0.15), 0.36);
        e += 0.30 * boxM(r.xy, vec2(0.56, -0.05), vec2(0.06, 0.48), 0.30);
        return e;
      }
      void main(){
        vec2 px = vec2(vUv.x * uCanvas.x, (1.0 - vUv.y) * uCanvas.y);        // css px, origin top left
        vec2 lp = (px - uRect.xy) / uRect.zw;                                // plate uv, origin top left
        vec3 col = BG;
        if (lp.x > -0.02 && lp.x < 1.02 && lp.y > -0.02 && lp.y < 1.02) {
          vec2 hu = vec2(lp.x, 1.0 - lp.y);                                  // height map uv, origin bottom left
          vec4 h0s = texture2D(tHeight, hu);
          float inside = h0s.g;
          vec2 tl = uTilt * uTiltK;                                          // pointer tilt, scaled by the look: 0 on a desktop screen so the lettering never moves with the mouse
          vec2 q = hu + tl * (h0s.r - 0.5) * 0.012;                          // a little parallax: the punched parts shift against the tilt
          vec4 hs = texture2D(tHeight, q);
          if (uEnc > 0.5) hs.b = (hs.b - 0.5) / ENC_SD;
          vec2 e = 1.0 / uHRes;
          float hl = H(q - vec2(e.x, 0.0)), hr = H(q + vec2(e.x, 0.0)), hd = H(q - vec2(0.0, e.y)), hup = H(q + vec2(0.0, e.y));
          // wider taps: the metal is concave in a groove and at the foot of a shoulder
          vec2 e4 = e * 4.0;
          float hw = (H(q + vec2(e4.x, 0.0)) + H(q - vec2(e4.x, 0.0)) + H(q + vec2(0.0, e4.y)) + H(q - vec2(0.0, e4.y))) * 0.25;
          float cav = clamp((hw - hs.r) * 5.0, 0.0, 1.0);
          vec2 p = vec2(q.x * uAspect, q.y);                                 // plate space: x in aspect units, y up
          float m0 = macroH(p), mx = macroH(p + vec2(0.006, 0.0)), my = macroH(p + vec2(0.0, 0.006));
          vec2 slope = vec2((hr - hl) * K / (2.0 * e.x * uAspect), (hup - hd) * K / (2.0 * e.y)) + vec2(mx - m0, my - m0) / 0.006;
          // the crumple: three scales of facets, a little calmer where a letter is punched so the words stay readable
          float punched = clamp(abs(hs.r - 0.5) * 7.0, 0.0, 1.0);
          float cf = uCr * mix(1.0, uFaceCr, punched);
          vec4 cr = texture2D(tCrum, q);
          if (uEnc > 0.5) cr.xy = (cr.xy - 0.5) / ENC_SL;
          slope += cr.xy * cf;
          float crease = cr.z;
          // a little micro grain so the facets are not glass
          slope += (vec2(fbm(p * 26.0 + 1.0), fbm(p * 26.0 + 8.0)) - 0.5) * 0.16 * (1.0 - uFaceGrain * punched) + (vec2(vnoise(p * 330.0 + 1.0), vnoise(p * 330.0 + 9.0)) - 0.5) * 0.05;       // a fine sandy tooth, the same in every direction: no brushing
          vec3 n = normalize(vec3(-slope, 1.0));
          n = normalize(n + vec3(tl * 0.10, 0.0));
          float z = m0 + (hs.r - 0.5) * K;
          vec3 P = vec3(p.x - 0.5 * uAspect, p.y - 0.5, z);
          vec3 L = vec3((uLight.x - 0.5) * uAspect, 0.5 - uLight.y, uLight.z);
          vec3 Ld = L - P; float dist = length(Ld); vec3 l = Ld / dist;
          float att = 1.0 / (1.0 + pow(dist / 0.33, 2.0) * 4.6);
          att *= smoothstep(1.05, 0.06, dist) * uPower;
          // short shadow march: the stamp shoulders throw small crisp shadows
          float occ = 0.0, reach = 0.055, jit = hash12(gl_FragCoord.xy) * 0.5;
          for (int i = 1; i <= 12; i++) {
            if (float(i) > uSteps) break;
            float t = reach * (float(i) - 0.5 + jit * 0.8) / uSteps;
            vec2 sp = q + vec2(l.x / uAspect, l.y) * t;
            float hz = m0 + (H(sp) - 0.5) * K;
            occ = max(occ, clamp((hz - (z + l.z * t)) * 130.0, 0.0, 1.0) * (1.0 - float(i) / (uSteps + 3.0)));
          }
          // the link under the pointer (or in keyboard focus) is lifted so the answer to a hover is clear
          vec2 hp = (lp - uHover.xy) / max(uHover.zw, vec2(1e-4));
          float hov = uHoverA * (1.0 - smoothstep(-0.30, 0.04, max(abs(hp.x - 0.5) - 0.5, abs(hp.y - 0.5) - 0.5)));
          float lit = att * (1.0 - occ * 0.85) * (1.0 + 0.55 * hov);
          // a real flashlight leaves a dark room: the soft glow dies faster than the beam itself, the glints a little slower
          float litS = 1.2 * lit * lit / (lit + 0.2);
          float litG = 1.07 * lit * lit / (lit + 0.07);
          float cm0 = smoothstep(0.10, 0.22, uAmbient);                         // high contrast mode lights harder (power 1.3): keep the beam from washing out
          litS *= 1.0 - 0.30 * cm0; litG *= 1.0 - 0.30 * cm0;
          // ---- matte aluminium. The flashlight is the only real light: away from it the plate is a dark body and only a faint sky floor lets its outlines be read.
          vec3 v = vec3(0.0, 0.0, 1.0);
          vec3 hv = normalize(l + v);
          vec2 dl = hv.xy / hv.z - n.xy / n.z;
          // a rough, matte surface scatters the beam: wide soft lobes in every direction, no tight glint
          float dl2 = dl.x * dl.x + dl.y * dl.y;
          float g1 = exp(-dl2 / 0.022);
          float g2 = exp(-dl2 / 0.380);
          float nl = max(dot(n, l), 0.0);
          vec3 F = F0 + (1.0 - F0) * pow(1.0 - hv.z, 5.0);
          // the tooth of the metal: a fine sandy grain and a slow cloudy mottle, neither has a direction
          float sand = 0.5 * vnoise(p * 560.0 + 3.0) + 0.5 * vnoise(p * 1300.0 + 11.0);
          float mottle = fbm(p * 16.0 + 7.0);
          float cmx = smoothstep(0.10, 0.22, uAmbient);
          float brush = 0.82 + 0.28 * sand + 0.20 * (1.0 - 0.7 * cmx) * (mottle - 0.5);
          vec3 beam = vec3(1.0, 0.975, 0.92);
          vec3 r = 2.0 * n.z * n - v;
          float env = studio(r);
          float ao = (1.0 - 0.62 * cav) * (1.0 - 0.66 * crease);               // dents and creases hold the dark
          ao = clamp(ao, 0.20, 1.0);
          // the faint floor: what the eye can still make out with no light on it
          float contour = clamp(length(vec2(hr - hl, hup - hd)) * 4.0, 0.0, 1.0);
          float cm = smoothstep(0.10, 0.22, uAmbient);                           // high contrast mode (ambient 0.22): the floor comes up so the letters can be read without the flashlight
          float flr = uAmbient * (1.0 + 1.2 * hov);
          float envFl = mix(env, 0.55, 0.65 * cm);                                // in high contrast mode the floor is flat, so no cloudy patches of the sky show
          vec3 metal = F * flr * ((0.16 + 0.55 * cm) * envFl * ao * brush + (0.55 + 0.60 * cm) * uEdgeK * contour * (0.4 + 0.6 * envFl));
          metal += F * cr.w * (uAmbient * 0.6 * (0.3 + env) + litS * 0.38);                  // the ridges of the creases catch the light, a metal does
          // under the beam: a soft body of light and two wide lobes, the relief shows as a gentle shading
          metal += F * litS * (0.10 * (0.45 + 0.55 * env) * ao + 0.10 * pow(nl, 4.0)) * brush;
          metal += beam * F * contour * litS * 0.30 * (0.5 + 0.5 * env);                       // the shoulders of the embossing catch a rim of light
          metal += beam * F * (2.10 * g1 * litG + 0.46 * g2 * litS) * pow(nl, 0.6) * 1.5 * brush * mix(1.0, ao, 0.6);
          metal += beam * F * pow(hash12(floor(p * 760.0) + 5.0), 45.0) * 0.20 * litG;      // the pits of the blasted metal catch a tiny spark of the beam
          // a few faint scratches catch light from any side, the cut edge is worn a little brighter
          float scr = h0s.a;
          metal += beam * scr * litG * 0.14 + vec3(scr) * uAmbient * 0.12;
          float edge = smoothstep(-0.014, -0.001, hs.b);
          metal += beam * F * edge * litG * 0.90 + F * edge * uAmbient * 1.0 * (0.4 + 0.6 * env);
          col = mix(BG, metal, inside);
          col += (hash12(gl_FragCoord.xy) - 0.5) * (0.0035 + 0.010 * clamp(dot(metal, vec3(0.33)) * 3.0, 0.0, 1.0)) * inside;   // fine film grain on the metal only, quiet in the dark
          if (uInk > 0.0) {                                                      // high contrast mode only: the stamped letters get a flat light fill (not the cut edge, not the lip)
            float inkM = smoothstep(0.16, 0.26, abs(hs.r - 0.5)) * (1.0 - smoothstep(-0.016, -0.008, hs.b)) * inside;
            col = mix(col, vec3(INKV), uInk * inkM);
          }
        }
        gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
        #include <colorspace_fragment>
      }`,
  });
  const scene = new THREE.Scene(); const mesh = new THREE.Mesh(tri, mat); mesh.frustumCulled = false; scene.add(mesh);

  let aspect = 1, warpK = 1, insetPx = 14;
  // a plain JS copy of warpD, so the clickable boxes can follow the letters that the bend moved
  const fr = (v) => v - Math.floor(v);
  const hash12 = (x, y) => { let a = fr(x * .1031), b = fr(y * .1031), c = a; const d = a * (b + 33.33) + b * (c + 33.33) + c * (a + 33.33); a += d; b += d; c += d; return fr((a + b) * c); };
  const vnoise = (x, y) => { const ix = Math.floor(x), iy = Math.floor(y); let fx = x - ix, fy = y - iy; fx = fx * fx * (3 - 2 * fx); fy = fy * fy * (3 - 2 * fy);
    const m1 = hash12(ix, iy) * (1 - fx) + hash12(ix + 1, iy) * fx, m2 = hash12(ix, iy + 1) * (1 - fx) + hash12(ix + 1, iy + 1) * fx; return m1 * (1 - fy) + m2 * fy; };
  const lowfbm = (x, y) => { let a = 0.5, s = 0; for (let i = 0; i < 3; i++) { s += a * vnoise(x, y); x = x * 2.07 + 11.3; y = y * 2.07 + 11.3; a *= 0.5; } return s / 0.875; };
  const sstep = (a, b, v) => { const t = Math.min(1, Math.max(0, (v - a) / (b - a))); return t * t * (3 - 2 * t); };
  const foldDJ = (x, y, asp) => (x - 0.58 * asp) * 0.58 + (y - 0.46) * 0.81 + (lowfbm(x * 1.6 + 5.0, y * 1.6 + 5.0) - 0.5) * 0.16;
  function warpDJ(x, y, asp, wk) {
    const qx = x * 0.70 + 3.7, qy = y * 0.70 + 3.7;
    let wx = (lowfbm(qx, qy) - 0.5) * 0.058, wy = (lowfbm(qx + 7.7, qy + 7.7) - 0.5) * 0.058;
    wx += 0.014 * -(y - 0.5); wy += 0.014 * (x - 0.5 * asp);
    const f = (sstep(-0.045, 0.045, foldDJ(x, y, asp)) - 0.5) * 0.018; wx += 0.58 * f; wy += 0.81 * f;
    return [wx * wk, wy * wk];
  }
  // css px inside the plate rect: where a point of the flat layout ends up after the bend, as an offset (dx right, dy down)
  function warpPx(x, y) {
    const hh = U.uRect.value.w, mx = x / hh, my = 1 - y / hh; let px = mx, py = my;
    for (let k = 0; k < 4; k++) { const d = warpDJ(px, py, aspect, warpK); px = mx + d[0]; py = my + d[1]; }
    return { dx: (px - mx) * hh, dy: -(py - my) * hh };
  }
  function setSize(w, h) { U.uCanvas.value.set(w, h); }
  function setRect(x, y, w, h) {
    U.uRect.value.set(x, y, w, h); aspect = w / Math.max(1, h); U.uAspect.value = aspect; bakeMat.uniforms.uAspect.value = aspect; crumMat.uniforms.uAspect.value = aspect;
    // the cut edge sits this far inside the rect, and the bend is scaled by the shape so a tall narrow plate is not torn
    insetPx = Math.max(12, Math.min(w, h) * o.inset); bakeMat.uniforms.uIns.value = insetPx / h;   // no pixel cap: the bend is in plate-height units, so the margin must grow with the plate or the bent metal reaches the rect on tall screens
    warpK = Math.min(1, aspect); U.uWarp.value = warpK; bakeMat.uniforms.uWarp.value = warpK; crumMat.uniforms.uWarp.value = warpK;
  }
  // the stamping look: how much of the foil's crumple still runs through a punched letter (1 = all of it), how soft the shoulders are, how deep the trench around a letter is
  function setLook(k) {
    if (!k) return;
    if (k.faceCr != null) U.uFaceCr.value = k.faceCr;
    if (k.faceGrain != null) U.uFaceGrain.value = k.faceGrain;
    if (k.tiltK != null) U.uTiltK.value = k.tiltK;
    if (k.edge != null) U.uEdgeK.value = k.edge;
    if (k.soft != null) bakeMat.uniforms.uSoft.value = k.soft;
    if (k.trench != null) bakeMat.uniforms.uTrench.value = k.trench;
  }
  function floatOk() { return renderer.extensions.has('EXT_color_buffer_float') || renderer.extensions.has('EXT_color_buffer_half_float'); }
  function setMask(canvas, texelsPerCssPx) {
    const w = canvas.width, h = canvas.height;
    if (!maskTex || maskTex.image !== canvas) { if (maskTex) maskTex.dispose(); maskTex = new THREE.CanvasTexture(canvas); maskTex.minFilter = maskTex.magFilter = THREE.LinearFilter; maskTex.generateMipmaps = false; }
    maskTex.needsUpdate = true;
    const enc = floatOk() ? 0 : 1; crumMat.uniforms.uEnc.value = bakeMat.uniforms.uEnc.value = U.uEnc.value = enc;
    if (!heightRT || heightRT.width !== w || heightRT.height !== h) {
      if (heightRT) heightRT.dispose();
      heightRT = new THREE.WebGLRenderTarget(w, h, { type: floatOk() ? THREE.HalfFloatType : THREE.UnsignedByteType, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, depthBuffer: false });
      if (crumRT) crumRT.dispose();
      crumRT = new THREE.WebGLRenderTarget(w, h, { type: floatOk() ? THREE.HalfFloatType : THREE.UnsignedByteType, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, depthBuffer: false });
    }
    bakeMat.uniforms.tMask.value = maskTex; bakeMat.uniforms.uRes.value.set(w, h); bakeMat.uniforms.uAspect.value = w / h; bakeMat.uniforms.uSc.value = texelsPerCssPx || 1;
    const prev = renderer.getRenderTarget();
    crumMat.uniforms.uAspect.value = w / h;
    renderer.setRenderTarget(crumRT); renderer.clear(); renderer.render(crumScene, camera);
    bakeMat.uniforms.tCrum.value = crumRT.texture;
    renderer.setRenderTarget(heightRT); renderer.clear(); renderer.render(bakeScene, camera); renderer.setRenderTarget(prev);
    U.tHeight.value = heightRT.texture; U.tCrum.value = crumRT.texture; U.uHRes.value.set(w, h);
  }
  function update(t, s) {
    U.uTime.value = t;
    U.uLight.value.set(s.light.x, s.light.y, s.lightZ || 0.24);
    U.uTilt.value.set(s.tilt ? s.tilt.x : 0, s.tilt ? s.tilt.y : 0);
    U.uPower.value = s.power == null ? 1 : s.power;
    U.uAmbient.value = s.ambient == null ? 0.07 : s.ambient;
    U.uSteps.value = s.steps || 10;
    U.uInk.value = s.ink || 0;
    if (s.hover) U.uHover.value.set(s.hover.x, s.hover.y, s.hover.w, s.hover.h);
    U.uHoverA.value = s.hover ? (s.hoverA || 0) : 0;
  }
  function render() { if (!heightRT) return; renderer.setRenderTarget(null); renderer.render(scene, camera); }
  return { setSize, setRect, setMask, setLook, update, render, warpPx, uniforms: U, insetPx: () => insetPx };
}
