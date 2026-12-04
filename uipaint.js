// uipaint.js : paints chosen HTML blocks into a 2D canvas, so the tube shader can treat the text as part of the picture.
// The HTML stays in place and invisible (the host sets opacity 0 on the blocks), so clicks, focus and screen readers keep working.
// This file only copies how the blocks look: backgrounds, one pixel borders, text (word by word from Range boxes),
// list bullets, the + and - markers, links with underline, checkboxes and range sliders, a thin scrollbar, scroll clipping, opacity and a focus ring.
//
//   const painter = createUiPaint({ root: screenEl, blocks: [sheetEl, cardEl], onPaint: (canvas) => { ... } });
//   painter.request();      // repaint on the next frame
//   painter.canvas          // the 2D canvas, sized like the root times the pixel ratio
//
// Coordinates are layout pixels of the root. The root may be scaled by the power on/off collapse, so every box is divided by the
// root's current scale. While the scale is below 0.2 nothing is painted and the last picture stays.
export function createUiPaint({ root, blocks, onPaint, scaleMax = 2, pseudo = '.t' }) {
  const canvas = document.createElement('canvas');
  const g = canvas.getContext('2d');
  const supportsLS = 'letterSpacing' in g;
  let raf = 0, sc = 1, oX = 0, oY = 0, kx = 1, ky = 1, frames = 0;

  const px = (v) => { const n = parseFloat(v); return Number.isFinite(n) ? n : 0; };
  const cx = (x) => (x - oX) * kx * sc;           // client x to canvas px
  const cy = (y) => (y - oY) * ky * sc;           // client y to canvas px
  const cw = (w) => w * kx * sc;
  const ch = (h) => h * ky * sc;

  const fontOf = (cs, fs, weight) => `${cs.fontStyle === 'italic' ? 'italic ' : ''}${weight || cs.fontWeight} ${fs * sc}px ${cs.fontFamily}`;
  const ascentOf = (fs) => { const m = g.measureText('Mg'); return m.fontBoundingBoxAscent !== undefined ? m.fontBoundingBoxAscent : fs * 0.8 * sc; };
  const setLS = (ls) => { if (supportsLS) g.letterSpacing = (ls * sc) + 'px'; };

  function drawRun(str, r, st, clip) {
    if (clip && (r.bottom < clip.t || r.top > clip.b || r.right < clip.l || r.left > clip.r)) return;
    const x = cx(r.left), y = cy(r.top) + st.asc;
    if (supportsLS || !st.ls) { setLS(st.ls); g.fillText(str, x, y); }
    else { let xx = x; for (const chr of str) { g.fillText(chr, xx, y); xx += g.measureText(chr).width + st.ls * sc; } }
    if (st.underline) {
      const ty = y + (st.uo || st.fs * 0.12 + 1) * sc;
      g.fillRect(x, ty, cw(r.width), Math.max(1, st.fs * 0.06 * sc));
    }
  }

  function textStyle(cs, fs) {
    g.font = fontOf(cs, fs);
    g.fillStyle = cs.color; g.textBaseline = 'alphabetic';
    const ls = px(cs.letterSpacing);
    setLS(ls);
    const uo = px(cs.textUnderlineOffset);
    return { fs, ls, asc: ascentOf(fs), underline: /underline/.test(cs.textDecorationLine || ''), uo, tt: cs.textTransform };
  }

  function paintText(node, cs, alpha, clip) {
    const text = node.nodeValue; if (!text || !text.trim()) return;
    const fs = px(cs.fontSize);
    const st = textStyle(cs, fs);
    g.globalAlpha = alpha;
    const range = document.createRange();
    const re = /\S+/g; let w;
    while ((w = re.exec(text))) {
      range.setStart(node, w.index); range.setEnd(node, w.index + w[0].length);
      const rs = [...range.getClientRects()].filter((r) => r.width > 0 || r.height > 0);
      if (!rs.length) continue;
      const tr = (s) => (st.tt === 'uppercase' ? s.toUpperCase() : st.tt === 'lowercase' ? s.toLowerCase() : s);
      if (rs.length === 1) drawRun(tr(w[0]), rs[0], st, clip);
      else {                                                    // a word broken over lines: every character sits where its own box is
        for (let i = 0; i < w[0].length; i++) {
          range.setStart(node, w.index + i); range.setEnd(node, w.index + i + 1);
          const r = range.getClientRects()[0]; if (r) drawRun(tr(w[0][i]), r, st, clip);
        }
      }
    }
  }

  // the first word box of an element, to hang list bullets and + / - markers on
  function firstBox(el) {
    for (let n = el.firstChild; n; n = n.nextSibling) {
      if (n.nodeType === 3 && n.nodeValue.trim()) {
        const i = n.nodeValue.search(/\S/); const range = document.createRange(); range.setStart(n, i); range.setEnd(n, i + 1);
        const r = range.getClientRects()[0]; if (r) return r;
      } else if (n.nodeType === 1) { const r = firstBox(n); if (r) return r; }
    }
    return null;
  }

  function paintEl(el, alpha, clip, isBlock) {
    if (el.hidden) return;
    const cs = getComputedStyle(el);
    if (cs.display === 'none' || cs.visibility === 'hidden') return;
    // a block's own opacity is how the host hides the real HTML, so it does not count
    const a = alpha * (isBlock ? 1 : px(cs.opacity === '' ? '1' : cs.opacity));
    if (a <= 0.003) return;
    const r = el.getBoundingClientRect();
    if (r.width === 0 && r.height === 0) return;
    if (clip && (r.bottom < clip.t || r.top > clip.b || r.right < clip.l || r.left > clip.r)) return;
    const x = cx(r.left), y = cy(r.top), w = cw(r.width), h = ch(r.height);

    g.globalAlpha = a;
    const bg = cs.backgroundColor;
    if (bg && bg !== 'rgba(0, 0, 0, 0)' && bg !== 'transparent') { g.fillStyle = bg; g.fillRect(x, y, w, h); }
    const bt = px(cs.borderTopWidth), br = px(cs.borderRightWidth), bb = px(cs.borderBottomWidth), bl = px(cs.borderLeftWidth);
    if (bt && cs.borderTopStyle !== 'none') { g.fillStyle = cs.borderTopColor; g.fillRect(x, y, w, ch(bt)); }
    if (bb && cs.borderBottomStyle !== 'none') { g.fillStyle = cs.borderBottomColor; g.fillRect(x, y + h - ch(bb), w, ch(bb)); }
    if (bl && cs.borderLeftStyle !== 'none') { g.fillStyle = cs.borderLeftColor; g.fillRect(x, y, cw(bl), h); }
    if (br && cs.borderRightStyle !== 'none') { g.fillStyle = cs.borderRightColor; g.fillRect(x + w - cw(br), y, cw(br), h); }

    // form controls have no text to copy: a checkbox is a square (filled when on), a range is a track with a thumb
    if (el.tagName === 'INPUT') {
      g.globalAlpha = a; const col = cs.color;
      if (el.type === 'checkbox') {
        const s = Math.min(w, h), bx = x + (w - s) / 2, by = y + (h - s) / 2, lw = Math.max(1, 1.5 * sc);
        g.strokeStyle = col; g.lineWidth = lw; g.strokeRect(bx + lw / 2, by + lw / 2, s - lw, s - lw);
        if (el.checked) { g.fillStyle = col; const pd = s * 0.28; g.fillRect(bx + pd, by + pd, s - 2 * pd, s - 2 * pd); }
      } else if (el.type === 'range') {
        const mn = Number(el.min) || 0, mx = el.max === '' ? 100 : Number(el.max), f = mx > mn ? Math.min(1, Math.max(0, (Number(el.value) - mn) / (mx - mn))) : 0;
        const th = Math.min(w, h * 0.6), mid = y + h / 2, lw = Math.max(1, 2 * sc), tx = x + th / 2 + f * (w - th);
        g.fillStyle = 'rgba(167,177,169,0.45)'; g.fillRect(x, mid - lw / 2, w, lw);
        g.fillStyle = col; g.fillRect(x, mid - lw / 2, tx - x, lw); g.fillRect(tx - th * 0.35, y + h * 0.1, th * 0.7, h * 0.8);
      }
      return;
    }

    // clipping for scroll boxes
    const scrolls = /(auto|scroll|hidden|clip)/.test(cs.overflowY) || /(auto|scroll|hidden|clip)/.test(cs.overflowX);
    let kidClip = clip;
    if (scrolls) {
      const inner = { l: r.left + bl, t: r.top + bt, r: r.right - br, b: r.bottom - bb };
      kidClip = clip ? { l: Math.max(clip.l, inner.l), t: Math.max(clip.t, inner.t), r: Math.min(clip.r, inner.r), b: Math.min(clip.b, inner.b) } : inner;
      g.save(); g.beginPath(); g.rect(cx(inner.l), cy(inner.t), cw(inner.r - inner.l), ch(inner.b - inner.t)); g.clip();
    }

    // list bullet and details marker, which are not text nodes
    const fs = px(cs.fontSize);
    if (cs.display === 'list-item' && el.tagName === 'LI') {
      const b = firstBox(el);
      if (b) { const st = textStyle(cs, fs); g.globalAlpha = a; g.fillStyle = cs.color; g.beginPath(); g.arc(cx(b.left) - fs * 0.62 * sc, cy(b.top) + st.asc - fs * 0.32 * sc, fs * 0.16 * sc, 0, 6.2832); g.fill(); }
    }
    if (pseudo && el.matches(pseudo)) {
      const pb = getComputedStyle(el, '::before'); let c = pb.content;
      if (c && c !== 'none' && c !== 'normal') {
        c = c.replace(/^["']|["']$/g, '');
        const b = firstBox(el);
        if (b && c) { g.font = fontOf(pb, px(pb.fontSize) || fs, pb.fontWeight); setLS(px(pb.letterSpacing)); g.fillStyle = pb.color; g.globalAlpha = a; g.textBaseline = 'alphabetic';
          g.fillText(c, cx(b.left) - g.measureText(c).width, cy(b.top) + ascentOf(fs)); }
      }
    }

    const kids = el.tagName === 'DETAILS' && !el.open ? [...el.children].filter((k) => k.tagName === 'SUMMARY') : el.childNodes;
    for (const n of kids) {
      if (n.nodeType === 3) paintText(n, cs, a, kidClip);
      else if (n.nodeType === 1) paintEl(n, a, kidClip, false);
    }

    // a thin scroll thumb, because the real scrollbar is invisible
    if (scrolls && /(auto|scroll)/.test(cs.overflowY) && el.scrollHeight > el.clientHeight + 1) {
      const trackH = el.clientHeight, thumbH = Math.max(22, trackH * trackH / el.scrollHeight);
      const ty = (el.scrollTop / (el.scrollHeight - el.clientHeight)) * (trackH - thumbH);
      g.globalAlpha = a * 0.8; g.fillStyle = cs.getPropertyValue('--acc').trim() || '#d9ddd5';
      g.fillRect(cx(r.right - br) - cw(5), cy(r.top + bt) + ch(ty), cw(3), ch(thumbH));
    }
    if (scrolls) g.restore();
  }

  const running = () => {
    if (typeof root.getAnimations !== 'function') return false;
    const live = (a) => a.playState === 'running';
    if (root.getAnimations().some(live)) return true;
    return blocks.some((b) => b.getAnimations({ subtree: true }).some(live));
  };

  function paint() {
    raf = 0;
    const W0 = root.offsetWidth, H0 = root.offsetHeight;
    if (W0 < 2 || H0 < 2) return;
    const rr = root.getBoundingClientRect();
    const sx = rr.width / W0, sy = rr.height / H0;
    if (sx >= 0.2 && sy >= 0.2) {
      sc = Math.min(devicePixelRatio || 1, scaleMax);
      const W = Math.round(W0 * sc), H = Math.round(H0 * sc);
      if (canvas.width !== W || canvas.height !== H) { canvas.width = W; canvas.height = H; }
      g.setTransform(1, 0, 0, 1, 0, 0); g.globalAlpha = 1; g.clearRect(0, 0, W, H);
      oX = rr.left; oY = rr.top; kx = 1 / sx; ky = 1 / sy;
      for (const b of blocks) paintEl(b, 1, null, true);
      // a focus ring for the element that has the keyboard, since the real one is invisible
      const a = document.activeElement;
      if (a && a !== document.body && blocks.some((b) => b.contains(a)) && a.matches(':focus-visible')) {
        const r = a.getBoundingClientRect(); g.globalAlpha = 1; g.strokeStyle = '#f2efe6'; g.lineWidth = 2 * sc;
        g.strokeRect(cx(r.left) - 2 * sc, cy(r.top) - 2 * sc, cw(r.width) + 4 * sc, ch(r.height) + 4 * sc);
      }
      g.globalAlpha = 1;
      frames++;
      if (onPaint) onPaint(canvas);
    }
    if (running()) request();                              // transitions and the power collapse repaint every frame while they run
  }
  function request() { if (!raf) raf = requestAnimationFrame(paint); }

  // anything that can change how the blocks look asks for a repaint
  const mo = new MutationObserver(request);
  blocks.forEach((b) => mo.observe(b, { subtree: true, childList: true, characterData: true, attributes: true }));
  const ro = new ResizeObserver(request); ro.observe(root); blocks.forEach((b) => ro.observe(b));
  addEventListener('resize', request);
  addEventListener('focusin', request); addEventListener('focusout', request);
  blocks.forEach((b) => {
    b.addEventListener('scroll', request, true);
    ['pointerover', 'pointerout', 'pointerdown', 'pointerup', 'transitionrun', 'transitionend', 'transitioncancel', 'input', 'change', 'click', 'keyup'].forEach((t) => b.addEventListener(t, request, true));
  });
  ['animationstart', 'animationend', 'animationcancel'].forEach((t) => root.addEventListener(t, request));
  if (document.fonts) { document.fonts.ready.then(request); if (document.fonts.addEventListener) document.fonts.addEventListener('loadingdone', request); }
  request();
  return { canvas, request, paint, root, get frames() { return frames; } };
}
