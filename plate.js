// plate.js : an embossed aluminium plate lit by a flashlight, drawn straight to the canvas.
// Technique: a height map is baked once per size (hammered foil + brushed grain + raised letters from a text mask + a rim),
// then every frame one pass turns the height into normals, marches a short ray toward the light for soft shadows,
// and shades it as brushed aluminium. Outside the plate it is a dark room with a soft contact shadow. No glitch, no tube effects.
//   const plate = createPlate(THREE, renderer);
//   plate.setSize(cssW, cssH);                // css px of the canvas, call on resize
//   plate.setRect(x, y, w, h);                // css px of the plate inside the canvas
//   plate.setMask(canvas2d);                  // white raised shapes on black, the size of the rect times the bake scale
//   plate.update(t, { light:{x,y}, tilt:{x,y}, power, hover:{x,y,w,h}|null, hoverA, ambient, steps });   // light and hover in plate uv, origin top left
//   plate.render();
export function createPlate(THREE, renderer) {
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
    // hammered metal: round shallow dimples, one per cell, no sharp cliffs
    float dimples(vec2 p){
      vec2 i = floor(p), f = fract(p); float d1 = 9.0; float depth = 0.0;
      for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
        vec2 g = vec2(float(x), float(y)); vec2 o = hash22(i + g); vec2 r = g + o - f; float d = dot(r, r);
        if (d < d1) { d1 = d; depth = 0.55 + 0.45 * hash12(i + g + 3.3); }
      }
      return (1.0 - smoothstep(0.0, 0.62, sqrt(d1))) * depth;
    }
    float sdRound(vec2 p, vec2 b, float r){ vec2 q = abs(p) - b + r; return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r; }`;

  /* ---------- bake: height in R, plate coverage in G, distance to the cut edge in B ---------- */
  const bakeMat = new THREE.ShaderMaterial({
    uniforms: { tMask: { value: null }, uRes: { value: new THREE.Vector2(512, 512) }, uAspect: { value: 1 }, uSeed: { value: 3.7 } },
    vertexShader: vert,
    fragmentShader: `
      precision highp float; varying vec2 vUv; uniform sampler2D tMask; uniform vec2 uRes; uniform float uAspect, uSeed;
      ${GLSL_NOISE}
      float maskBlur(vec2 uv, float rad){
        vec2 e = rad / uRes; float s = texture2D(tMask, uv).r * 2.0;
        for (int i = 0; i < 8; i++) { float a = 6.2831853 * float(i) / 8.0; s += texture2D(tMask, uv + vec2(cos(a), sin(a)) * e).r; }
        for (int i = 0; i < 8; i++) { float a = 6.2831853 * (float(i) + 0.5) / 8.0; s += texture2D(tMask, uv + vec2(cos(a), sin(a)) * e * 2.0).r * 0.7; }
        return s / (2.0 + 8.0 + 5.6);
      }
      void main(){
        vec2 uv = vUv;                                         // origin bottom left
        vec2 p = vec2(uv.x * uAspect, uv.y);
        vec2 c = vec2((uv.x - 0.5) * uAspect, uv.y - 0.5);
        float edgeN = (fbm(p * 5.0 + uSeed) - 0.5) * 0.006 + (fbm(p * 21.0 + uSeed) - 0.5) * 0.0015;
        float sd = sdRound(c, vec2(uAspect * 0.5 - 0.004, 0.5 - 0.004), 0.028) + edgeN;
        float inside = 1.0 - smoothstep(-0.0012, 0.0012, sd);
        vec2 w = p + fbm(p * 2.2 + uSeed) * 0.10;
        // a plate with a soft hammered face: wide waves, small dents, a brushed grain along x
        float foil = 0.040 * fbm(p * 1.4 + uSeed) + 0.040 * dimples(w * 11.0 + uSeed) + 0.018 * fbm(p * 28.0) + 0.018 * vnoise(vec2(p.x * 3.0, p.y * 420.0) + uSeed);
        float m = maskBlur(uv, 1.5);
        float raised = smoothstep(0.10, 0.80, m);
        foil *= mix(1.0, 0.25, smoothstep(0.02, 0.5, m));      // the press smooths the metal under the letters
        float bevel = smoothstep(0.0, -0.014, sd);               // 0 at the cut edge, 1 inside
        float rim = smoothstep(-0.026, -0.012, sd) * (1.0 - smoothstep(-0.010, -0.002, sd));
        float h = foil * 0.55 + raised * 0.62 + rim * 0.20;
        h *= mix(0.15, 1.0, bevel);
        gl_FragColor = vec4(h, inside, sd, 1.0);
      }`,
    depthTest: false, depthWrite: false,
  });
  const bakeScene = new THREE.Scene(); const bakeMesh = new THREE.Mesh(tri, bakeMat); bakeMesh.frustumCulled = false; bakeScene.add(bakeMesh);
  let heightRT = null, maskTex = null;

  /* ---------- relight: the flashlight pass ---------- */
  const U = {
    tHeight: { value: null }, uCanvas: { value: new THREE.Vector2(1, 1) }, uRect: { value: new THREE.Vector4(0, 0, 1, 1) }, uHRes: { value: new THREE.Vector2(512, 512) },
    uLight: { value: new THREE.Vector3(0.5, 0.5, 0.3) }, uTilt: { value: new THREE.Vector2(0, 0) }, uPower: { value: 1 }, uAmbient: { value: 0.07 },
    uHover: { value: new THREE.Vector4(0, 0, 0, 0) }, uHoverA: { value: 0 }, uAspect: { value: 1 }, uTime: { value: 0 }, uSteps: { value: 10 },
  };
  const mat = new THREE.ShaderMaterial({
    uniforms: U, depthTest: false, depthWrite: false,
    vertexShader: vert,
    fragmentShader: `
      precision highp float; varying vec2 vUv; uniform sampler2D tHeight;
      uniform vec2 uCanvas, uHRes, uTilt; uniform vec4 uRect, uHover; uniform vec3 uLight;
      uniform float uPower, uAmbient, uHoverA, uAspect, uTime, uSteps;
      float hash12(vec2 p){ vec3 p3 = fract(vec3(p.xyx) * .1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
      float H(vec2 uv){ return texture2D(tHeight, uv).r; }
      void main(){
        vec2 px = vec2(vUv.x * uCanvas.x, (1.0 - vUv.y) * uCanvas.y);        // css px, origin top left
        vec2 lp = (px - uRect.xy) / uRect.zw;                                // plate uv, origin top left
        vec2 hu = vec2(lp.x, 1.0 - lp.y);                                    // height map uv, origin bottom left
        // the room: nearly black, the beam also reaches the floor a little
        vec2 lightPx = uRect.xy + uLight.xy * uRect.zw;
        float dl = length(px - lightPx) / max(uCanvas.x, uCanvas.y);
        vec3 room = vec3(0.020, 0.021, 0.023) + vec3(0.050, 0.050, 0.048) * uPower * exp(-dl * dl * 26.0);
        vec3 col = room;
        if (!(lp.x < -0.03 || lp.x > 1.03 || lp.y < -0.03 || lp.y > 1.03)) {
          float h0 = H(hu);
          vec2 q = hu + uTilt * (h0 - 0.35) * 0.04;                          // a little parallax: high parts shift against the tilt
          vec4 hs = texture2D(tHeight, q);
          float inside = hs.g;
          vec2 e = 1.0 / uHRes;
          float hl = H(q - vec2(e.x, 0.0)), hr = H(q + vec2(e.x, 0.0)), hd = H(q - vec2(0.0, e.y)), hup = H(q + vec2(0.0, e.y));
          float k = 0.030;                                                    // plate heights are about this tall, in plate-height units
          vec3 n = normalize(vec3(-(hr - hl) * k / (2.0 * e.x * uAspect), -(hup - hd) * k / (2.0 * e.y), 1.0));
          n = normalize(n + vec3(uTilt * 0.16, 0.0));
          vec3 P = vec3((q.x - 0.5) * uAspect, q.y - 0.5, hs.r * k);          // plate space: x in aspect units, y up, z up, plate height = 1
          vec3 L = vec3((uLight.x - 0.5) * uAspect, 0.5 - uLight.y, uLight.z);
          vec3 Ld = L - P; float dist = length(Ld); vec3 l = Ld / dist;
          float att = 1.0 / (1.0 + pow(dist / 0.33, 2.0) * 4.6);
          att *= smoothstep(1.05, 0.06, dist) * uPower;
          // soft shadow: march toward the light across the height map
          float occ = 0.0; float reach = min(dist, 0.20);
          for (int i = 1; i <= 12; i++) {
            if (float(i) > uSteps) break;
            float t = reach * float(i) / uSteps;
            vec2 sp = q + vec2(l.x / uAspect, l.y) * t;
            float rayZ = P.z + l.z * t;
            occ = max(occ, clamp((texture2D(tHeight, sp).r * k - rayZ) * 70.0, 0.0, 1.0) * (1.0 - float(i) / (uSteps + 2.0)));
          }
          float diff = max(dot(n, l), 0.0);
          vec3 hv = normalize(l + vec3(0.0, 0.0, 1.0));
          float nh = max(dot(n, hv), 0.0);
          float spec = pow(nh, 90.0) + 0.20 * pow(nh, 16.0);
          float ao = clamp(0.55 + (h0 - (hl + hr + hd + hup) * 0.25) * 90.0, 0.2, 1.0);
          vec3 albedo = vec3(0.72, 0.755, 0.79);
          // the link under the pointer (or in keyboard focus) is lifted so the answer to a hover is clear
          vec2 hp = (lp - uHover.xy) / max(uHover.zw, vec2(1e-4));
          float hov = uHoverA * (1.0 - smoothstep(-0.30, 0.04, max(abs(hp.x - 0.5) - 0.5, abs(hp.y - 0.5) - 0.5)));
          float lit = att * (1.0 - occ * 0.85) * (1.0 + 0.55 * hov);
          vec3 beam = vec3(1.0, 0.975, 0.92);
          vec3 metal = albedo * (uAmbient * ao * (1.0 + 1.2 * hov) + diff * lit * 1.05 * beam) + beam * spec * lit * 1.7;
          metal += albedo * 0.025 * pow(0.5 + 0.5 * n.y, 2.0);               // a hint of sky in the metal
          // outside the cut edge: a contact shadow on the floor
          float contact = smoothstep(0.035, 0.0, hs.b) * (1.0 - inside) * 0.6;
          col = mix(room * (1.0 - contact), metal, inside);
        }
        // fine film grain so the dark does not band, no animation
        col += (hash12(gl_FragCoord.xy) - 0.5) * 0.012;
        gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
        #include <colorspace_fragment>
      }`,
  });
  const scene = new THREE.Scene(); const mesh = new THREE.Mesh(tri, mat); mesh.frustumCulled = false; scene.add(mesh);

  let aspect = 1;
  function setSize(w, h) { U.uCanvas.value.set(w, h); }
  function setRect(x, y, w, h) { U.uRect.value.set(x, y, w, h); aspect = w / Math.max(1, h); U.uAspect.value = aspect; }
  function floatOk() { return renderer.extensions.has('EXT_color_buffer_float') || renderer.extensions.has('EXT_color_buffer_half_float'); }
  function setMask(canvas) {
    const w = canvas.width, h = canvas.height;
    if (!maskTex || maskTex.image !== canvas) { if (maskTex) maskTex.dispose(); maskTex = new THREE.CanvasTexture(canvas); maskTex.minFilter = maskTex.magFilter = THREE.LinearFilter; maskTex.generateMipmaps = false; }
    maskTex.needsUpdate = true;
    if (!heightRT || heightRT.width !== w || heightRT.height !== h) {
      if (heightRT) heightRT.dispose();
      heightRT = new THREE.WebGLRenderTarget(w, h, { type: floatOk() ? THREE.HalfFloatType : THREE.UnsignedByteType, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, depthBuffer: false });
    }
    bakeMat.uniforms.tMask.value = maskTex; bakeMat.uniforms.uRes.value.set(w, h); bakeMat.uniforms.uAspect.value = w / h;
    const prev = renderer.getRenderTarget();
    renderer.setRenderTarget(heightRT); renderer.clear(); renderer.render(bakeScene, camera); renderer.setRenderTarget(prev);
    U.tHeight.value = heightRT.texture; U.uHRes.value.set(w, h);
  }
  function update(t, s) {
    U.uTime.value = t;
    U.uLight.value.set(s.light.x, s.light.y, s.lightZ || 0.24);
    U.uTilt.value.set(s.tilt ? s.tilt.x : 0, s.tilt ? s.tilt.y : 0);
    U.uPower.value = s.power == null ? 1 : s.power;
    U.uAmbient.value = s.ambient == null ? 0.07 : s.ambient;
    U.uSteps.value = s.steps || 10;
    if (s.hover) U.uHover.value.set(s.hover.x, s.hover.y, s.hover.w, s.hover.h);
    U.uHoverA.value = s.hover ? (s.hoverA || 0) : 0;
  }
  function render() { if (!heightRT) return; renderer.setRenderTarget(null); renderer.render(scene, camera); }
  return { setSize, setRect, setMask, update, render, uniforms: U };
}
