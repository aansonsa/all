/* Swamp Izzo viewer for the Web design band of the portfolio.
   Loads one rigged PS1 style model and lets the visitor turn it with a drag or the arrow keys.
   Imports are relative, so the three.js files next to it are pinned by the same commit as this file. */
import * as THREE from './vendor/three.module.min.js';
import { GLTFLoader } from './vendor/GLTFLoader.js';

const TAU = Math.PI * 2;
const YAW0 = 0.52;            /* resting angle: a three quarter view, same as the poster */
const SPIN = 0.34;            /* idle turn, radians per second */
const PITCH_MIN = -0.32, PITCH_MAX = 0.46;
const IDLE_MS = 3800;         /* wait this long after the last touch before the idle turn resumes */

/* total CSS zoom on the way up: Readymag zooms the page, the canvas buffer has to follow it */
function zoomOf(el) {
  let z = 1;
  for (let a = el; a && a.nodeType === 1; a = a.parentElement) {
    const v = parseFloat(getComputedStyle(a).zoom);
    if (v > 0 && isFinite(v)) z *= v;
  }
  return z;
}

export function mountSwamp(host, o) {
  o = o || {};
  const reduced = !!o.reduced;
  const say = (s, e) => { try { o.onState && o.onState(s, e); } catch (x) { /* callback only */ } };
  const S = {
    dead: false, gone: false, vis: false, started: false, ready: false, raf: 0, last: 0,
    yaw: YAW0, pitch: 0.06, vy: 0, vp: 0, drag: false, id: -1, px: 0, py: 0, pt: 0,
    idleAt: 0, dirty: true, w: 0, h: 0
  };

  const canvas = document.createElement('canvas');
  canvas.className = 'wdgl';
  canvas.tabIndex = 0;
  canvas.setAttribute('role', 'img');
  canvas.setAttribute('aria-label', o.label || 'Swamp Izzo, a 3D model. Drag or use the left and right arrow keys to rotate.');
  canvas.style.cssText = 'position:absolute;left:0;top:0;width:100%;height:100%;display:block;opacity:0;touch-action:pan-y;cursor:grab;outline-offset:-2px;';
  host.appendChild(canvas);

  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false, powerPreference: 'low-power' });
  } catch (e) {
    canvas.remove(); say('fail', e);
    return { resize() {}, dispose() {} };
  }
  renderer.setClearColor(0x060606, 1);
  renderer.setPixelRatio(1);

  const scene = new THREE.Scene();
  scene.add(new THREE.AmbientLight(0xffffff, 2.2));
  const sun = new THREE.DirectionalLight(0xffffff, 1.2); sun.position.set(2, 3, 4); scene.add(sun);
  const rim = new THREE.DirectionalLight(0xb4c0d2, 0.95); rim.position.set(-3, 2.2, -3); scene.add(rim);
  const camera = new THREE.PerspectiveCamera(20, 1, 0.1, 60);

  /* soft pool of light under the feet, so the figure stands on something */
  const pool = (() => {
    const c = document.createElement('canvas'); c.width = c.height = 128;
    const g = c.getContext('2d'), r = g.createRadialGradient(64, 64, 4, 64, 64, 62);
    r.addColorStop(0, 'rgba(255,255,255,0.20)'); r.addColorStop(0.55, 'rgba(255,255,255,0.07)'); r.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = r; g.fillRect(0, 0, 128, 128);
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
    const m = new THREE.Mesh(new THREE.CircleGeometry(0.95, 40), new THREE.MeshBasicMaterial({ map: t, transparent: true, depthWrite: false }));
    m.rotation.x = -Math.PI / 2; m.position.y = 0.002; return m;
  })();

  const tilt = new THREE.Group(); tilt.position.y = 0.85; scene.add(tilt);
  const turn = new THREE.Group(); turn.position.y = -0.85; tilt.add(turn);
  turn.add(pool);

  function size() {
    const cw = host.clientWidth, ch = host.clientHeight;
    if (!cw || !ch) return;
    const z = zoomOf(host), dpr = Math.min(2, window.devicePixelRatio || 1);
    let k = z * dpr; if (cw * k > 1600) k = 1600 / cw;
    const bw = Math.max(2, Math.round(cw * k)), bh = Math.max(2, Math.round(ch * k));
    if (bw === S.w && bh === S.h) return;
    S.w = bw; S.h = bh;
    renderer.setSize(bw, bh, false);
    const asp = cw / ch; camera.aspect = asp;
    const t = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
    const d = Math.max((1.7 * 1.18 / 2) / t, (0.62 * 1.25) / (t * asp));
    camera.position.set(0, 0.85 + 0.12, d); camera.lookAt(0, 0.85, 0);
    camera.updateProjectionMatrix(); S.dirty = true;
  }

  function draw() {
    tilt.rotation.x = S.pitch; turn.rotation.y = S.yaw;
    renderer.render(scene, camera); S.dirty = false;
    if (!S.ready) { S.ready = true; canvas.style.opacity = '1'; say('ready'); }
  }

  const live = () => S.vis && !document.hidden && !S.dead;
  const moving = () => S.drag || Math.abs(S.vy) > 0.02 || Math.abs(S.vp) > 0.02 || (!reduced && performance.now() > S.idleAt);

  function frame(now) {
    S.raf = 0;
    if (S.dead || !live()) { S.last = 0; return; }
    const dt = Math.min(0.05, S.last ? (now - S.last) / 1000 : 0.016); S.last = now;
    if (!S.drag) {
      if (Math.abs(S.vy) > 0.02 || Math.abs(S.vp) > 0.02) {
        S.yaw += S.vy * dt; S.pitch = Math.min(PITCH_MAX, Math.max(PITCH_MIN, S.pitch + S.vp * dt));
        const f = Math.pow(0.03, dt); S.vy *= f; S.vp *= f; S.dirty = true;
        S.idleAt = Math.max(S.idleAt, now + 600);
      } else if (!reduced && now > S.idleAt) {
        S.yaw += SPIN * dt; S.dirty = true;
        S.pitch += (0.06 - S.pitch) * Math.min(1, dt * 1.5);
      }
    } else S.dirty = true;
    if (S.yaw > TAU) S.yaw -= TAU; else if (S.yaw < -TAU) S.yaw += TAU;
    if (S.dirty) draw();
    if (moving() || S.dirty) kick(); else { S.last = 0; wake(); }
  }
  /* the loop rests while the figure is still, so the idle turn needs its own alarm */
  function wake() {
    if (reduced || S.tm || S.dead) return;
    S.tm = setTimeout(() => { S.tm = 0; if (live()) kick(); }, Math.max(60, S.idleAt - performance.now() + 30));
  }
  function kick() { if (!S.raf && !S.dead && live()) S.raf = requestAnimationFrame(frame); }

  /* pointer: horizontal drag turns the figure; a mouse also tilts it, a finger leaves vertical swipes to the page */
  function down(e) {
    if (e.button > 0 || S.drag) return;
    S.drag = true; S.id = e.pointerId; S.px = e.clientX; S.py = e.clientY; S.pt = e.timeStamp; S.vy = S.vp = 0;
    try { canvas.setPointerCapture(e.pointerId); } catch (x) { /* capture is optional */ }
    canvas.style.cursor = 'grabbing'; kick();
  }
  function move(e) {
    if (!S.drag || e.pointerId !== S.id) return;
    const dx = e.clientX - S.px, dy = e.clientY - S.py, dt = Math.max(1, e.timeStamp - S.pt) / 1000;
    /* pointer distances are in screen pixels, so the speed follows the size the figure has on screen */
    const z = zoomOf(host) || 1, ky = 4.8 / Math.max(120, host.clientWidth * z), kp = 2.0 / Math.max(120, host.clientHeight * z);
    S.yaw += dx * ky; S.vy = (dx * ky) / dt * 0.6 + S.vy * 0.4;
    if (e.pointerType === 'mouse') {
      const np = Math.min(PITCH_MAX, Math.max(PITCH_MIN, S.pitch + dy * kp));
      S.vp = ((np - S.pitch) / dt) * 0.6 + S.vp * 0.4; S.pitch = np;
    }
    S.px = e.clientX; S.py = e.clientY; S.pt = e.timeStamp; S.dirty = true; kick();
  }
  function up(e) {
    if (!S.drag || (e && e.pointerId !== S.id)) return;
    S.drag = false; canvas.style.cursor = 'grab';
    try { canvas.releasePointerCapture(S.id); } catch (x) { /* already released */ }
    S.vy = Math.max(-6, Math.min(6, S.vy)); S.vp = Math.max(-3, Math.min(3, S.vp));
    if (reduced) S.vy = S.vp = 0;
    S.idleAt = performance.now() + IDLE_MS; S.dirty = true; kick();
  }
  function key(e) {
    const k = e.key;
    if (k !== 'ArrowLeft' && k !== 'ArrowRight' && k !== 'ArrowUp' && k !== 'ArrowDown' && k !== 'Home') return;
    e.preventDefault(); e.stopPropagation();
    if (k === 'ArrowLeft') S.yaw -= 0.26;
    else if (k === 'ArrowRight') S.yaw += 0.26;
    else if (k === 'ArrowUp') S.pitch = Math.max(PITCH_MIN, S.pitch - 0.08);
    else if (k === 'ArrowDown') S.pitch = Math.min(PITCH_MAX, S.pitch + 0.08);
    else { S.yaw = YAW0; S.pitch = 0.06; }
    S.vy = S.vp = 0; S.idleAt = performance.now() + IDLE_MS; S.dirty = true; kick();
  }
  function reset() { S.yaw = YAW0; S.pitch = 0.06; S.vy = S.vp = 0; S.idleAt = performance.now() + IDLE_MS; S.dirty = true; kick(); }
  function lost(e) { e.preventDefault(); S.dead = true; cancelAnimationFrame(S.raf); say('fail', 'context lost'); }

  canvas.addEventListener('pointerdown', down);
  canvas.addEventListener('pointermove', move);
  canvas.addEventListener('pointerup', up);
  canvas.addEventListener('pointercancel', up);
  canvas.addEventListener('lostpointercapture', up);
  canvas.addEventListener('keydown', key);
  canvas.addEventListener('dblclick', reset);
  canvas.addEventListener('webglcontextlost', lost);
  const vis = () => { if (!document.hidden) { S.dirty = true; kick(); } };
  document.addEventListener('visibilitychange', vis);

  const ro = new ResizeObserver(() => { if (S.ready || S.started) { size(); kick(); } });
  ro.observe(host);

  /* the model is fetched only when the figure is about to scroll into view */
  async function load() {
    S.started = true; size();
    try {
      const res = await fetch(o.glb, { mode: 'cors', credentials: 'omit' });
      if (!res.ok) throw new Error('model ' + res.status);
      const buf = await res.arrayBuffer();
      if (S.dead) return;
      const gltf = await new Promise((ok, no) => new GLTFLoader().parse(buf, '', ok, no));
      if (S.dead) return;
      const model = gltf.scene;
      model.traverse((m) => { if (m.isMesh || m.isSkinnedMesh) m.frustumCulled = false; });
      model.updateMatrixWorld(true);
      let bb = new THREE.Box3().setFromObject(model);
      model.scale.setScalar(1.7 / (bb.max.y - bb.min.y)); model.updateMatrixWorld(true);
      bb = new THREE.Box3().setFromObject(model);
      const c = bb.getCenter(new THREE.Vector3());
      model.position.set(-c.x, -bb.min.y, -c.z); model.updateMatrixWorld(true);
      turn.add(model);
      size(); S.dirty = true; S.idleAt = performance.now() + 1200;
      if (live()) { draw(); kick(); } else S.dirty = true;
    } catch (e) {
      if (!S.dead) say('fail', e);
    }
  }

  const io = new IntersectionObserver((es) => {
    for (const en of es) {
      S.vis = en.isIntersecting;
      if (S.vis && !S.started) load();
      if (S.vis) { S.dirty = true; kick(); }
    }
  }, { rootMargin: '300px 0px' });
  io.observe(host);

  function dispose() {
    if (S.gone) return;
    S.gone = true; S.dead = true; cancelAnimationFrame(S.raf); S.raf = 0; clearTimeout(S.tm); S.tm = 0;
    io.disconnect(); ro.disconnect();
    document.removeEventListener('visibilitychange', vis);
    canvas.removeEventListener('pointerdown', down);
    canvas.removeEventListener('pointermove', move);
    canvas.removeEventListener('pointerup', up);
    canvas.removeEventListener('pointercancel', up);
    canvas.removeEventListener('lostpointercapture', up);
    canvas.removeEventListener('keydown', key);
    canvas.removeEventListener('dblclick', reset);
    canvas.removeEventListener('webglcontextlost', lost);
    scene.traverse((m) => {
      if (m.geometry) m.geometry.dispose();
      const mats = m.material ? (Array.isArray(m.material) ? m.material : [m.material]) : [];
      for (const mt of mats) {
        for (const k in mt) { const v = mt[k]; if (v && v.isTexture) v.dispose(); }
        mt.dispose();
      }
    });
    try { renderer.dispose(); renderer.forceContextLoss(); } catch (x) { /* already gone */ }
    canvas.remove();
  }

  return { resize() { S.w = 0; size(); kick(); }, dispose };
}
