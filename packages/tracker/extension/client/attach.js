const Attach = (() => {
  const fs = require('fs'), path = require('path'), os = require('os');
  const $ = id => document.getElementById(id);
  const CAP = 0.72, LEAD = 1.2, LOST = 2;
  const GROUP = 'AE.ADBE Graphic Group/', MOTION = 'AE.ADBE Motion/', OPACITY = 'AE.ADBE Opacity/0';
  const MANY = n => n === 1 ? '1 text' : n + ' texts';

  function reduce(v, tol) {
    const n = v.length, keep = new Uint8Array(n), stack = [[0, n - 1]];
    keep[0] = keep[n - 1] = 1;
    while (stack.length) {
      const [a, b] = stack.pop();
      let worst = tol, at = -1;
      for (let i = a + 1; i < b; i++) {
        const t = (i - a) / (b - a);
        let e = 0;
        for (let q = 0; q < v[i].length; q++) e += (v[i][q] - v[a][q] - (v[b][q] - v[a][q]) * t) ** 2;
        e = Math.sqrt(e);
        if (e > worst) { worst = e; at = i; }
      }
      if (at > 0) { keep[at] = 1; stack.push([a, at], [at, b]); }
    }
    const out = [];
    for (let i = 0; i < n; i++) if (keep[i]) out.push(i);
    return out;
  }

  function bridge(p, status) {
    const n = p.length, out = p.map(q => q.slice());
    for (let i = 0; i < n; i++) {
      if (status[i] !== LOST) continue;
      let j = i;
      while (j < n && status[j] === LOST) j++;
      const a = i > 0 ? p[i - 1] : j < n ? p[j] : p[i], b = j < n ? p[j] : a;
      for (let k = i; k < j; k++) { const t = (k - i + 1) / (j - i + 1); out[k] = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]; }
      i = j;
    }
    return out;
  }

  function turned(file) {
    try {
      const b = fs.readFileSync(file);
      if (b.readUInt16BE(0) !== 0xffd8) return false;
      for (let p = 2; p + 4 < b.length && b[p] === 0xff && b[p + 1] !== 0xda; p += 2 + b.readUInt16BE(p + 2)) {
        if (b[p + 1] !== 0xe1 || b.toString('latin1', p + 4, p + 8) !== 'Exif') continue;
        const t = p + 10, le = b[t] === 0x49, u16 = q => le ? b.readUInt16LE(q) : b.readUInt16BE(q), at = t + (le ? b.readUInt32LE(t + 4) : b.readUInt32BE(t + 4));
        for (let i = 0; i < u16(at); i++) if (u16(at + 2 + i * 12) === 0x112) return u16(at + 2 + i * 12 + 8) > 1;
      }
    } catch (e) {}
    return false;
  }

  function mount(P) {
    const { S, cv, cx, prefs } = P, TPS = P.TPS;
    const A = { on: false, kind: null, path: null, text: null, image: null, layer: null, cap: null, size: null, list: [], done: [], edit: null, drag: null, seen: null, fonts: null, template: null };
    const style = Object.assign({ text: 'PLAYER ONE', font: 'Arial-Black', size: 72, color: '#ffffff', stroke: '#000000', strokeWidth: 6, align: 'center' }, prefs.text);
    const W = () => S.ref.seqW, H = () => S.ref.seqH;
    const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
    const ledger = path.join(Engine.home, 'attached.json');
    const temp = path.join(os.tmpdir(), 'orsted-tracker');

    function point(i) {
      const c = S.cam, q = A.path[clamp(i, c.lo, c.hi) - c.lo], b = P.base(clamp(i, 0, S.ref.frames - 1));
      const x = (q[0] * b.mw - b.ax) * b.sx, y = (q[1] * b.mh - b.ay) * b.sy, co = Math.cos(b.r), si = Math.sin(b.r);
      return [b.px + x * co - y * si, b.py + x * si + y * co];
    }

    async function sync() {
      if (!A.on || !S.cam) return;
      const n = S.ref.frames, w = S.info.width * S.info.par, h = S.info.height, same = v => Array(n).fill(v), sid = S.sid;
      const r = await Engine.call('camera', { sid, follow: prefs.follow, geo: { seqW: w, seqH: h, fit: 1, scaleX: same(100), scaleY: same(100), rotation: same(0), anchor: same([.5, .5]), position: same([.5, .5]) }, options: { smooth: prefs.hold, step: 1, limit: false, blendIn: 0, blendOut: 0 } });
      if (sid !== S.sid || !S.cam) return;
      A.path = bridge(r.pos.map(p => [1 - p[0], 1 - p[1]]), r.status);
      A.lost = r.status.some(s => s === LOST);
      const d = await Engine.call('distance', { sid }).catch(() => ({ size: null }));
      if (sid !== S.sid || !S.cam) return;
      A.size = d.size ? grow(d.size) : null;
    }

    function grow(v) {
      const out = [], c = S.cam;
      for (let i = c.lo; i <= c.hi; i++) out.push(v[i] * Math.abs(P.base(clamp(i, 0, S.ref.frames - 1)).sx));
      const m = out.slice().sort((a, b) => a - b)[out.length >> 1] || 1;
      return out.map(q => clamp(q / m, .2, 5));
    }
    const near = (i, o = prefs) => A.size && o.distance ? A.size[clamp(i, S.cam.lo, S.cam.hi) - S.cam.lo] : 1;

    function spot(c, p, i) {
      const o = c.id ? c : prefs, r = near(i, o), f = c.size * Math.pow(r, o.strength / 100), q = point(i), t = [q[0] + c.dx * r, q[1] + c.dy * r];
      return { f, t: o.inside ? Captions.inside(t, p.rel, f, W(), H()) : t };
    }

    const first = p => Math.round((p.now.start - S.ref.start) / S.ref.tb);
    function shown(c, i, any) {
      let best = null, far = any ? Infinity : 1;
      for (const p of c.pieces) { const a = first(p), d = i < a ? a - i : i >= a + p.now.frames ? i - a - p.now.frames + 1 : 0; if (d < far) { far = d; best = p; } }
      return best;
    }

    function capPaint(c, i, any, x = cx) {
      const p = shown(c, i, any);
      if (!p || !p.bitmap) return;
      const s = spot(c, p, i), e = Captions.seen(p, s.t, s.f, Captions.own(p, clamp(i - first(p), 0, p.now.frames - 1), S.ref.tb, W(), H(), (c.id ? c : prefs).still)), r = p.rel.map(q => q * e.scale);
      x.save(); x.imageSmoothingQuality = 'high'; x.drawImage(p.bitmap, e.at[0] + r[0], e.at[1] + r[1], r[2] - r[0], r[3] - r[1]); x.restore();
    }

    function capBox(i) {
      const c = A.cap, p = c && c.pieces && shown(c, i, true);
      if (!p) return null;
      const s = spot(c, p, i), r = p.rel.map(q => q * s.f);
      return { t: s.t, c: [[s.t[0] + r[0], s.t[1] + r[1]], [s.t[0] + r[2], s.t[1] + r[1]], [s.t[0] + r[2], s.t[1] + r[3]], [s.t[0] + r[0], s.t[1] + r[3]]] };
    }

    function capHome() {
      const c = A.cap, m = S.st.marks.find(q => q.frame >= S.cam.lo && q.frame <= S.cam.hi), o = m && m.contours && (m.contours[1] || m.contours[0]);
      const at = m ? m.frame : S.cam.lo, r = near(at), f = c.size * Math.pow(r, prefs.strength / 100), low = Math.max(...c.pieces.map(p => p.rel[3])) * f;
      let y = -H() * .16;
      if (o && o.length > 2) { const b = P.base(at), top = Math.min(...o.map(q => q[1])), p = A.path[at - S.cam.lo]; y = clamp((top - p[1]) * b.mh * b.sy, -H() * .45, 0); }
      c.dx = 0; c.dy = (y - low - H() * .015) / r;
    }

    function above() {
      const m = S.st.marks.find(q => q.frame >= S.cam.lo && q.frame <= S.cam.hi), o = m && m.contours && (m.contours[1] || m.contours[0]);
      const gap = size() + H() * .02;
      if (!m || !o || o.length < 3) return -H() * .16 - gap / 2;
      const b = P.base(m.frame), top = Math.min(...o.map(q => q[1])), p = A.path[m.frame - S.cam.lo];
      return clamp((top - p[1]) * b.mh * b.sy - gap / 2 - H() * .015, -H() * .45, -H() * .03);
    }
    const lines = () => style.text.replace(/\r/g, '').split('\n');
    const size = () => style.size * CAP + (lines().length - 1) * style.size * LEAD;

    function block(t) {
      const l = t.text.replace(/\r/g, '').split('\n');
      cx.save(); cx.setTransform(1, 0, 0, 1, 0, 0); cx.font = `${t.size}px ${Fonts.css(t.font, P.draw)}`;
      const w = Math.max(t.size * .3, ...l.map(s => cx.measureText(s).width));
      cx.restore();
      const h = t.size * CAP + (l.length - 1) * t.size * LEAD;
      return { l, w, h, x: t.align === 'left' ? -w / 2 : t.align === 'right' ? w / 2 : 0, y: -h / 2 + t.size * CAP };
    }

    const item = () => A.kind === 'text' ? A.text && Object.assign({}, A.text, { kind: 'text' }, A.edit ? { style: A.edit.style } : { style }) : A.kind === 'image' ? A.image && Object.assign({ kind: 'image' }, A.image) : null;

    function extent(q) {
      if (q.kind === 'text') { const b = block(q.style), m = q.style.strokeWidth + q.style.size * .12; return [b.w + 2 * m, b.h + 2 * m]; }
      return [q.w * q.scale, q.h * q.scale];
    }

    function hidden(i) { return prefs.hide && A.lost && S.cam.status[i - S.cam.lo] === LOST; }

    function paint(q, i, x = cx) {
      const c = S.cam;
      if (i < c.lo || i > c.hi || hidden(i)) return;
      const p = point(i);
      x.save();
      x.translate(p[0] + q.dx, p[1] + q.dy); x.rotate(q.angle * Math.PI / 180); x.globalAlpha = q.kind === 'image' ? q.opacity / 100 : 1;
      if (q.kind === 'image') { if (q.bitmap) { x.imageSmoothingQuality = 'high'; x.drawImage(q.bitmap, -q.w * q.scale / 2, -q.h * q.scale / 2, q.w * q.scale, q.h * q.scale); } }
      else {
        const t = q.style, b = block(t);
        x.font = `${t.size}px ${Fonts.css(t.font, P.draw)}`; x.textAlign = t.align; x.textBaseline = 'alphabetic'; x.lineJoin = 'miter'; x.miterLimit = 2;
        b.l.forEach((s, k) => { if (t.strokeWidth > 0) { x.strokeStyle = t.stroke; x.lineWidth = 2 * t.strokeWidth + 2; x.strokeText(s, b.x, b.y + k * t.size * LEAD); } });
        b.l.forEach((s, k) => { x.fillStyle = t.color; x.fillText(s, b.x, b.y + k * t.size * LEAD); });
      }
      x.restore();
    }

    function offset(i) {
      const L = A.layer, a = point(i), b = point(L.at);
      return [a[0] - b[0] + L.dx, a[1] - b[1] + L.dy];
    }
    const old = (L, k) => prefs.compose === 'replace' && L.geo.moving && !vector(L) ? L.geo.position[L.at - L.from] : L.geo.position[k];
    const vector = L => !!(L.geo.vector && L.geo.vector.free);

    function where(i) {
      const L = A.layer, k = clamp(i - L.from, 0, L.count - 1), g = L.geo, d = offset(i), m = old(L, k);
      const p = [m[0] * W() + d[0], m[1] * H() + d[1]];
      if (!g.text) return p;
      const a = g.anchor[k], v = g.vector ? g.vector.position : [.5, .5], x = (g.text[0] + v[0] - .5 - a[0]) * W() * g.scaleX[k] / 100, y = (g.text[1] + v[1] - .5 - a[1]) * H() * g.scaleY[k] / 100, r = g.rotation[k] * Math.PI / 180;
      return [p[0] + x * Math.cos(r) - y * Math.sin(r), p[1] + x * Math.sin(r) + y * Math.cos(r)];
    }

    function layerPaint(i, x = cx) {
      const L = A.layer;
      if (!L || !L.geo || i < L.from || i >= L.from + L.count) return;
      const p = where(i), k = i - L.from, g = L.geo;
      if (!L.bitmap) return;
      const f = g.fitted ? Math.min(W() / L.w, H() / L.h) : 1, a = g.anchor[k];
      x.save(); x.translate(p[0], p[1]); x.rotate(g.rotation[k] * Math.PI / 180); x.scale(f * g.scaleX[k] / 100, f * g.scaleY[k] / 100);
      x.drawImage(L.bitmap, -a[0] * L.w, -a[1] * L.h, L.w, L.h); x.restore();
    }

    function corners(q, p, k) {
      const [w, h] = extent(q), r = q.angle * Math.PI / 180, co = Math.cos(r), si = Math.sin(r), at = (x, y) => [p[0] + q.dx + x * co - y * si, p[1] + q.dy + x * si + y * co];
      return { c: [at(-w / 2, -h / 2), at(w / 2, -h / 2), at(w / 2, h / 2), at(-w / 2, h / 2)], top: at(0, -h / 2), knob: at(0, -h / 2 - 22 / k) };
    }

    function draw(b, i, d) {
      if (!A.path || !S.cam) return;
      const c = S.cam, X = p => [b.x + p[0] * b.k, b.y + p[1] * b.k];
      cx.save();
      cx.beginPath(); cx.rect(b.x, b.y, b.w * b.k, b.h * b.k); cx.clip();
      cx.translate(b.x, b.y); cx.scale(b.k, b.k);
      for (const q of A.done) if (q !== A.edit) { if (q.kind === 'captions') { if (q.pieces) capPaint(q, i); } else if (q.kind !== 'layer') paint(q, i); }
      const q = item();
      if (q) paint(q, i);
      if (A.kind === 'layer') layerPaint(i);
      if (A.kind === 'captions' && A.cap && A.cap.pieces) capPaint(A.cap, i, !S.playing);
      cx.restore();
      if (S.playing || i < c.lo || i > c.hi) return;
      const p = point(i), t = X(p), line = (a, e, dash) => { for (const [col, w] of [['rgba(0,0,0,.55)', 3], ['rgba(255,255,255,.9)', 1.2]]) { cx.strokeStyle = col; cx.lineWidth = w * d; cx.setLineDash(dash ? [4 * d, 3 * d] : []); cx.beginPath(); cx.moveTo(...a); cx.lineTo(...e); cx.stroke(); } cx.setLineDash([]); };
      const dot = (a, r) => { cx.beginPath(); cx.arc(a[0], a[1], r * d, 0, 7); cx.fillStyle = '#fff'; cx.fill(); cx.strokeStyle = 'rgba(0,0,0,.7)'; cx.lineWidth = d; cx.stroke(); };
      if (q) {
        const h = corners(q, p, b.k / d), s = h.c.map(X);
        line(t, X([p[0] + q.dx, p[1] + q.dy]), true);
        for (let k = 0; k < 4; k++) line(s[k], s[(k + 1) % 4]);
        line(X(h.top), X(h.knob)); dot(X(h.knob), 4.5); s.forEach(e => dot(e, 4));
      } else if (A.kind === 'captions') {
        const h = capBox(i);
        if (h) { const s = h.c.map(X); line(t, X(h.t), true); for (let k = 0; k < 4; k++) line(s[k], s[(k + 1) % 4]); s.forEach(e => dot(e, 4)); }
      } else if (A.kind === 'layer' && A.layer && A.layer.geo && i >= A.layer.from && i < A.layer.from + A.layer.count) {
        const e = X(where(i));
        line(t, e, true); dot(e, 5);
        cx.font = `${11 * d}px sans-serif`; cx.textAlign = 'center'; cx.lineWidth = 3 * d; cx.strokeStyle = 'rgba(0,0,0,.75)'; cx.strokeText(A.layer.name, e[0], e[1] - 10 * d); cx.fillStyle = '#fff'; cx.fillText(A.layer.name, e[0], e[1] - 10 * d);
      }
      P.ring(t[0], t[1], '#fff', d);
      if (A.drag && A.drag.snap) line([t[0], b.y], [t[0], b.y + b.h * b.k], true);
    }

    function pointer(e) {
      const d = window.devicePixelRatio || 1, b = P.box();
      return { p: View.inside(b, View.pointer(e, cv)), near: 9 * d / b.k, k: b.k / d };
    }

    const target = () => A.kind === 'captions' ? A.cap && A.cap.pieces && A.cap : A.kind === 'layer' ? A.layer : A.kind === 'text' ? A.text : A.image;

    function down(e) {
      const c = S.cam, i = S.frame, t = target();
      if (!t || !A.path || S.busy) return;
      P.play(false);
      if (i < c.lo || i > c.hi) { P.notice('This frame is outside the tracked range.', 'warn'); return; }
      const m = pointer(e), p = point(i), hit = q => Math.hypot(q[0] - m.p[0], q[1] - m.p[1]) < m.near, q = item();
      const start = { m: m.p, dx: t.dx, dy: t.dy, angle: t.angle, scale: t.scale, size: style.size, p };
      if (A.kind === 'captions') {
        const h = capBox(i);
        start.t = h.t; start.r = near(i); start.size = t.size;
        if (h.c.some(hit)) start.mode = 'capSize'; else if (m.p[0] > h.c[0][0] - m.near && m.p[0] < h.c[2][0] + m.near && m.p[1] > h.c[0][1] - m.near && m.p[1] < h.c[2][1] + m.near) start.mode = 'capMove'; else return;
        A.drag = start; return;
      }
      if (A.kind === 'layer') { if (t.geo) A.drag = Object.assign(start, { mode: 'move' }); return; }
      const h = corners(q, p, m.k), a = q.angle * Math.PI / 180, x = m.p[0] - p[0] - q.dx, y = m.p[1] - p[1] - q.dy, u = x * Math.cos(a) + y * Math.sin(a), v = -x * Math.sin(a) + y * Math.cos(a), [w, hh] = extent(q);
      if (hit(h.knob)) start.mode = 'turn';
      else if (h.c.some(hit)) { if (A.kind === 'text' && A.edit) return; start.mode = 'size'; }
      else if (Math.abs(u) < w / 2 + m.near && Math.abs(v) < hh / 2 + m.near) start.mode = 'move';
      else return;
      A.drag = start;
    }

    function move(e) {
      if (!A.drag) return hover(e);
      const g = A.drag, t = target(), m = pointer(e), cxy = [g.p[0] + g.dx, g.p[1] + g.dy];
      if (g.mode === 'capMove') {
        t.dx = (g.t[0] + m.p[0] - g.m[0] - g.p[0]) / g.r; t.dy = (g.t[1] + m.p[1] - g.m[1] - g.p[1]) / g.r;
        g.snap = !e.shiftKey && Math.abs(t.dx * g.r) < m.near * .7;
        if (g.snap) t.dx = 0;
      } else if (g.mode === 'capSize') {
        t.size = clamp(g.size * Math.hypot(m.p[0] - g.t[0], m.p[1] - g.t[1]) / Math.max(1, Math.hypot(g.m[0] - g.t[0], g.m[1] - g.t[1])), .1, 5);
      } else if (g.mode === 'move') {
        t.dx = g.dx + m.p[0] - g.m[0]; t.dy = g.dy + m.p[1] - g.m[1];
        g.snap = A.kind !== 'layer' && !e.shiftKey && Math.abs(t.dx) < m.near * .7;
        if (g.snap) t.dx = 0;
      } else if (g.mode === 'turn') {
        let a = Math.atan2(m.p[1] - cxy[1], m.p[0] - cxy[0]) * 180 / Math.PI + 90;
        a = ((a + 180) % 360 + 360) % 360 - 180;
        const near = Math.round(a / 45) * 45;
        t.angle = Math.abs(a - near) < 3 ? near : Math.round(a * 10) / 10;
      } else {
        const k = Math.hypot(m.p[0] - cxy[0], m.p[1] - cxy[1]) / Math.max(1, Math.hypot(g.m[0] - cxy[0], g.m[1] - cxy[1]));
        if (A.kind === 'text') { style.size = clamp(Math.round(g.size * k), 8, 600); keep(); }
        else t.scale = clamp(g.scale * k, 8 / Math.max(t.w, t.h), 20);
      }
      fields(); P.draw();
    }
    function up() { if (A.drag) { A.drag = null; P.draw(); } }
    function hover(e) {
      if (!A.on || e.target !== cv || !target() || !A.path) return;
      const q = item();
      let c = 'default';
      if (A.kind === 'layer') c = 'move';
      else if (A.kind === 'captions') { const m = pointer(e), h = capBox(S.frame); c = h && h.c.some(z => Math.hypot(z[0] - m.p[0], z[1] - m.p[1]) < m.near) ? 'nwse-resize' : 'move'; }
      else if (q) { const m = pointer(e), h = corners(q, point(S.frame), m.k), hit = z => Math.hypot(z[0] - m.p[0], z[1] - m.p[1]) < m.near; c = hit(h.knob) ? 'grab' : h.c.some(hit) ? 'nwse-resize' : 'move'; }
      cv.style.cursor = c;
    }
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);

    function keep() { prefs.text = Object.assign({}, style); P.store(); }

    async function styles() {
      if (!A.fonts) A.fonts = await Fonts.list();
      if (!A.fonts.length) return;
      let f = A.fonts.find(q => q.styles.some(s => s.ps === style.font));
      if (!f) { f = A.fonts.find(q => q.family === 'Arial') || A.fonts[0]; style.font = (f.styles.find(s => s.weight >= 700 && !s.italic) || f.styles[0]).ps; }
      const fam = $('fontFamily'), sty = $('fontStyle');
      if (fam.options.length !== A.fonts.length) fam.replaceChildren(...A.fonts.map(q => new Option(q.family, q.family)));
      fam.value = f.family;
      sty.replaceChildren(...f.styles.map(s => new Option(s.style, s.ps)));
      sty.value = style.font;
      sty.disabled = !!A.edit || f.styles.length < 2;
      P.draw();
    }

    function fields() {
      const set = (id, v) => { if (document.activeElement !== $(id)) $(id).value = v; };
      set('attachText', (A.edit && A.kind === 'text' ? A.edit.style : style).text); set('fontSize', style.size); set('textColor', style.color); set('strokeColor', style.stroke); set('strokeWidth', style.strokeWidth);
      $('textAlign').querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.v === style.align));
      if (A.cap) set('capSize', Math.round(A.cap.size * 100));
      if (A.image) { set('imageScale', Math.round(A.image.scale * 100)); set('imageAngle', Math.round(A.image.angle * 10) / 10); set('imageOpacity', A.image.opacity); $('imageOpacityOut').textContent = A.image.opacity + '%'; }
    }

    async function decode(file) {
      const b = fs.readFileSync(file), type = b[0] === 0x89 ? 'image/png' : b[0] === 0xff ? 'image/jpeg' : b.toString('latin1', 8, 12) === 'WEBP' ? 'image/webp' : null;
      if (!type) throw new Error('This file is not a PNG, JPEG or WebP image.');
      const u = URL.createObjectURL(new Blob([b], { type })), im = new Image();
      try { await new Promise((ok, no) => { im.onload = ok; im.onerror = no; im.src = u; }); } catch (e) { throw new Error('This image could not be opened.'); } finally { setTimeout(() => URL.revokeObjectURL(u), 1000); }
      const w = im.naturalWidth, h = im.naturalHeight, k = Math.min(1, 1600 / Math.max(w, h)), c = document.createElement('canvas');
      if (Math.max(w, h) > 16000) throw new Error('This image is too large. Use one with up to 16000 pixels on each side.');
      c.width = Math.max(1, Math.round(w * k)); c.height = Math.max(1, Math.round(h * k));
      const x = c.getContext('2d'); x.imageSmoothingQuality = 'high'; x.drawImage(im, 0, 0, c.width, c.height);
      return { im, w, h, type, bitmap: c };
    }

    function home(name, body) {
      const dir = path.join(path.dirname(S.ref.project), 'Orsted Tracker Media'), ext = path.extname(name), stem = path.basename(name, ext).replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').slice(0, 80) || 'image';
      fs.mkdirSync(dir, { recursive: true });
      for (let k = 1; ; k++) {
        const f = path.join(dir, stem + (k > 1 ? '-' + k : '') + ext);
        if (!fs.existsSync(f)) { fs.writeFileSync(f, body); return f; }
        if (fs.statSync(f).size === body.length && fs.readFileSync(f).equals(body)) return f;
      }
    }

    async function pick(file, body, name) {
      let f = file;
      if (!f) f = home(name || 'image.png', body);
      const q = await decode(f);
      if (q.type === 'image/webp' || turned(f)) {
        const c = document.createElement('canvas'); c.width = q.w; c.height = q.h; c.getContext('2d').drawImage(q.im, 0, 0);
        const b = await new Promise(r => c.toBlob(r, 'image/png'));
        f = home(path.basename(f, path.extname(f)) + '.png', Buffer.from(await b.arrayBuffer()));
      }
      const was = A.image && !A.edit ? A.image : { dx: 0, dy: 0, angle: 0, opacity: 100 };
      A.edit = null;
      A.image = { file: f, name: path.basename(file || name || f), w: q.w, h: q.h, bitmap: q.bitmap, dx: was.dx, dy: was.dy, angle: was.angle, opacity: was.opacity, scale: Math.min(H() * .25 / q.h, W() * .4 / q.w) };
      P.notice(''); fields(); P.ui();
    }

    function browse() {
      const r = window.cep.fs.showOpenDialogEx(false, false, 'Choose an image', '', ['png', 'jpg', 'jpeg', 'webp']);
      if (!r || !r.data || !r.data[0]) return;
      let n = String(r.data[0]).replace(/^file:\/\/(\/(?=[A-Za-z]:))?/, '');
      if (!fs.existsSync(n)) { try { n = decodeURIComponent(n); } catch (e) {} }
      return pick(path.normalize(n));
    }

    async function dropped(e) {
      const f = e.dataTransfer.files[0];
      if (!f) return;
      if (!/\.(png|jpe?g|webp)$/i.test(f.name)) throw new Error('Drop a PNG, JPEG or WebP image.');
      if (!S.cam) throw new Error('Track a target first. Then drop the image.');
      if (!A.on) await use(true);
      await choose('image');
      if (f.path && fs.existsSync(f.path)) await pick(f.path); else await pick(null, Buffer.from(await f.arrayBuffer()), f.name);
    }
    document.addEventListener('dragover', e => { e.preventDefault(); if (S.cam) document.body.classList.add('drop'); });
    document.addEventListener('dragleave', e => { if (!e.relatedTarget) document.body.classList.remove('drop'); });
    document.addEventListener('drop', e => { e.preventDefault(); document.body.classList.remove('drop'); P.act(() => dropped(e))(); });

    const span = () => ({ start: S.ref.start + S.cam.lo * S.ref.tb, end: S.ref.start + (S.cam.hi + 1) * S.ref.tb });

    async function layers(prefer) {
      const r = await Host.call('layers', Object.assign({ ref: S.ref }, span()));
      A.list = r.layers;
      const got = r.layers.find(l => l.picked) || (prefer && r.layers.find(l => l.nodeId === prefer)) || null;
      $('layerList').replaceChildren(new Option(r.layers.length ? 'Choose a layer…' : 'No other layers over this range', ''), ...r.layers.map(l => { const o = new Option(`V${l.track + 1} · ${l.name}${l.why ? ' (not available)' : ''}`, l.nodeId); return o; }));
      if (got && (!A.layer || A.layer.nodeId !== got.nodeId)) await layer(got.nodeId);
      $('layerList').value = A.layer ? A.layer.nodeId : '';
    }

    async function layer(id) {
      A.layer = null; $('layerNote').textContent = '';
      const l = A.list.find(q => q.nodeId === id);
      if (!l) { P.ui(); return; }
      if (l.why) { $('layerNote').textContent = `“${l.name}” cannot be used. ${l.why}`; P.ui(); return; }
      const tb = S.ref.tb, from = Math.round((l.start - S.ref.start) / tb), count = Math.max(1, Math.round((l.end - l.start) / tb));
      const geo = await Host.call('layer', { layer: l, start: S.ref.start + from * tb, tb, frames: count });
      const lo = Math.max(S.cam.lo, from), hi = Math.min(S.cam.hi, from + count - 1);
      A.layer = Object.assign({}, l, { from, count, geo, dx: 0, dy: 0, at: clamp(S.frame, lo, hi) });
      if (l.kind === 'image' && l.path) { try { const q = await decode(l.path); Object.assign(A.layer, { bitmap: q.bitmap, w: q.w, h: q.h }); } catch (e) {} }
      if (S.frame !== A.layer.at) P.go(A.layer.at, false);
      P.ui();
    }

    function folders() {
      const l = [temp];
      if (Platform.win) l.push(path.join(process.env.PUBLIC || 'C:\\Users\\Public', 'Orsted'));
      return l.sort((a, b) => /[^\x20-\x7e]/.test(a) - /[^\x20-\x7e]/.test(b));
    }

    async function photo(file, ms) {
      for (const end = Date.now() + ms; ; await new Promise(r => setTimeout(r, 60))) {
        try { const b = fs.readFileSync(file); if (b.length > 40 && b.toString('latin1', b.length - 8, b.length - 4) === 'IEND') return await decode(file); } catch (e) {}
        if (Date.now() > end) return null;
      }
    }

    function sweep(dir) { try { for (const n of fs.readdirSync(dir)) fs.unlinkSync(path.join(dir, n)); fs.rmdirSync(dir); } catch (e) {} }

    async function photograph(items) {
      let why = '';
      for (const base of folders()) {
        const dir = path.join(base, 'texts-' + Date.now());
        try {
          fs.mkdirSync(dir, { recursive: true });
          const shots = items.map((o, k) => ({ track: o.track, ticks: o.mid, file: path.join(dir, 't' + k) })), order = shots.slice().sort((a, b) => a.track - b.track || a.ticks - b.ticks);
          let made = true;
          for (let k = 0; k < order.length && made; k += 12) { const r = await Host.call('ink', { shots: order.slice(k, k + 12) }); made = r.ok.some(Boolean); }
          const first = await photo(shots[0].file + '.png', made ? 15000 : 1500);
          if (!first) { why = made ? 'late' : 'refused'; continue; }
          const out = [];
          for (const s of shots) {
            const q = s === shots[0] ? first : await photo(s.file + '.png', 15000);
            if (!q) throw new Error('late');
            const c = document.createElement('canvas'); c.width = q.w; c.height = q.h;
            const x = c.getContext('2d'); x.drawImage(q.im, 0, 0);
            const b = Captions.bounds(x.getImageData(0, 0, q.w, q.h).data, q.w, q.h);
            if (!b) { out.push(null); continue; }
            const cut = document.createElement('canvas'), kx = W() / q.w, ky = H() / q.h; cut.width = b[2] - b[0]; cut.height = b[3] - b[1];
            cut.getContext('2d').drawImage(c, -b[0], -b[1]);
            out.push({ bitmap: cut, box: [b[0] * kx, b[1] * ky, b[2] * kx, b[3] * ky] });
          }
          return out;
        } catch (e) { why = e.message; } finally { sweep(dir); }
      }
      Log.write('texts.failed', { count: items.length, text: why });
      throw new Error('Premiere Pro did not return the picture of the texts. Nothing was changed. Try again, and if it repeats, export the diagnostics in Orsted Launcher. (TRACKER_TEXT_PICTURE_FAILED)');
    }

    async function pieces(list, bases) {
      const r = (await Host.call('inspect', { layers: list, tb: S.ref.tb })).layers, now = [], base = [];
      r.forEach((o, k) => { if (o) { now.push(o); base.push(bases && bases[k] ? bases[k] : o); } });
      if (!now.length) return { all: [], blank: 0 };
      const pics = await photograph(now), ok = pics.map((q, k) => k).filter(k => pics[k]), middle = b => [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2];
      const all = ok.map(k => Object.assign(Captions.piece(now[k], base[k], pics[k].box, middle(pics[k].box), W(), H()), { bitmap: pics[k].bitmap }));
      return { all: Captions.level(all, W(), H()), blank: now.length - ok.length };
    }

    const twin = (a, b) => a.nodeId === b.nodeId || (a.track === b.track && a.start === b.start && a.name === b.name);
    const intact = (o, st) => Object.keys(st).every(k => { const j = +k.split('/')[1]; return Captions.near([o.position, o.scale, o.width][j], st[k]); });

    async function captions(ids) {
      A.later = !P.active();
      if (A.later) { A.cap = A.edit = A.seen = null; A.capNote = ''; P.ui(); return; }
      const r = await Host.call('layers', Object.assign({ ref: S.ref }, span())), texts = r.layers.filter(l => l.kind === 'graphic');
      A.list = r.layers;
      const want = texts.filter(l => ids ? ids.includes(l.nodeId) : l.picked);
      let use = want.filter(l => !l.why);
      const tracks = {};
      for (const l of texts) if (!l.why) (tracks[l.track] = tracks[l.track] || []).push(l.nodeId);
      const best = Object.keys(tracks).sort((a, b) => tracks[b].length - tracks[a].length)[0];
      A.offer = best === undefined ? null : { track: +best, ids: tracks[best] };
      A.capNote = want.length > use.length ? `${MANY(want.length - use.length)} cannot be used: ${want.find(l => l.why).why}` : '';
      if (!use.length) { A.cap = null; P.ui(); return; }
      const hit = [];
      const state = (await Host.call('inspect', { layers: use, tb: S.ref.tb })).layers, all = P.read(ledger, []).filter(e => e.kind === 'captions' && e.seqId === S.ref.seqId && e.project === S.ref.project);
      let changed = false;
      use = use.filter((l, k) => {
        for (const e of all) {
          const q = e.items.find(z => twin(z.layer, l));
          if (!q || !state[k]) continue;
          if (intact(state[k], q.before) && !intact(state[k], q.after)) { e.items = e.items.filter(z => z !== q); changed = true; continue; }
          hit.push(e.id); return false;
        }
        return true;
      });
      if (changed) { const keep = P.read(ledger, []).map(e => all.find(z => z.id === e.id) || e).filter(e => e.kind !== 'captions' || e.items.length); P.save(ledger, keep); A.done = A.done.map(d => { const e = keep.find(z => z.id === d.id); return d.kind !== 'captions' ? d : e ? Object.assign({}, d, { items: e.items }) : null; }).filter(Boolean); }
      const mine = A.done.find(d => d.id === hit[0]);
      if (!use.length && mine && hit.every(h => h === hit[0])) { await edit(mine); return; }
      const olds = P.read(ledger, []).filter(e => e.kind === 'layer' && e.seqId === S.ref.seqId && e.project === S.ref.project), key = GROUP + 0;
      A.prior = [];
      const bases = use.map(l => {
        const o = state.find(z => z && z.nodeId === l.nodeId), e = o && olds.find(z => twin(z.layer, l) && z.before && z.before[key] && !z.before[key].varying && z.after && Captions.near(o.position, z.after[key]));
        if (!e) return null;
        A.prior.push(e.id);
        return Object.assign({}, o, { position: e.before[key], positions: undefined, positionMid: e.before[key].value });
      });
      if (hit.length) A.capNote = `${MANY(hit.length)} already ${hit.length === 1 ? 'follows' : 'follow'} a track and ${hit.length === 1 ? 'was' : 'were'} left as ${hit.length === 1 ? 'it is' : 'they are'}.`;
      A.edit = null;
      if (!use.length) { A.cap = null; P.ui(); return; }
      prefs.still = false;
      await gather(use, bases, { size: 1 });
      if (A.cap) { capHome(); fields(); P.draw(); }
    }

    async function gather(list, bases, look) {
      const sid = S.sid;
      A.cap = null; S.busy = true; A.reading = true; P.ui();
      try {
        const r = await pieces(list, bases);
        if (sid !== S.sid || !S.cam || A.kind !== 'captions') return;
        if (r.blank) A.capNote = `${MANY(r.blank)} ${r.blank === 1 ? 'is' : 'are'} not visible in the middle of the cut and ${r.blank === 1 ? 'was' : 'were'} left out.`;
        A.cap = r.all.length ? Object.assign({ dx: 0, dy: 0 }, look, { pieces: r.all }) : null;
        if (A.cap && !shown(A.cap, S.frame)) P.go(clamp(first(r.all[0]), S.cam.lo, S.cam.hi), false);
      } finally { S.busy = false; A.reading = false; fields(); P.ui(); }
    }

    function capPlan(p) {
      const n = p.now.frames, from = first(p), pts = [], sc = [], key = p.now.key, w = W(), h = H(), write = {};
      const reach = Math.max(1, Math.hypot(p.rel[2] - p.rel[0], p.rel[3] - p.rel[1]) / 2, Math.hypot(...p.v)) / Math.max(1, p.base.scaleMid);
      for (let k = 0; k < n; k++) { const s = spot(A.cap, p, from + k), o = Captions.place(p, s.t, s.f, Captions.own(p, k, S.ref.tb, w, h, prefs.still)); pts.push(o.position); sc.push([o.scale]); }
      const at = i => S.ref.start + (from + i) * S.ref.tb;
      write[key + 0] = { varying: true, keys: reduce(pts, fine ? 0 : .3).map(i => [at(i), [pts[i][0] / w, pts[i][1] / h]]) };
      const still = sc.every(q => Math.abs(q[0] - sc[0][0]) * reach < .05), keys = still ? null : reduce(sc.map(q => [q[0] * reach]), fine ? 0 : .3);
      write[key + 1] = still ? flat(sc[0][0]) : { varying: true, keys: keys.map(i => [at(i), sc[i][0]]) };
      if (!p.now.even && p.base.width && !p.base.width.varying) { const g = p.base.width.value / (p.base.scaleMid || 100); write[key + 2] = still ? flat(sc[0][0] * g) : { varying: true, keys: keys.map(i => [at(i), sc[i][0] * g]) }; }
      return Object.assign({ layer: p.now }, finish(write, key + 0, pts, from));
    }

    async function capApply(force) {
      const c = A.cap, again = A.edit;
      if (!c || !c.pieces) return;
      P.play(false); S.busy = true; P.ui();
      try {
        await P.fresh(); S.geo = await Host.call('geometry', S.ref); await sync();
        if (again && !force) {
          const now = (await Host.call('inspect', { layers: c.pieces.map(p => p.now), tb: S.ref.tb })).layers;
          if (now.some((o, k) => { const q = o && again.items.find(z => twin(z.layer, o)); return q && !intact(o, q.after); })) { P.notice('You changed the keyframes of these texts in Premiere Pro. Updating replaces them.', 'warn', 'Replace', P.act(() => capApply(true))); return; }
        }
        let plans = c.pieces.map(capPlan), r = (await Host.call('batch', { items: plans })).items;
        const before = r.map(q => q.before), off = () => Math.max(...plans.map((p, k) => deviation(p, r[k])));
        let worst = off();
        if (worst > 1) {
          fine = true;
          try { plans = c.pieces.map(capPlan); } finally { fine = false; }
          r = (await Host.call('batch', { items: plans.map((p, k) => Object.assign(p, { layer: r[k].layer })) })).items;
          worst = off();
        }
        const items = c.pieces.map((p, k) => { const old = again && again.items.find(z => twin(z.layer, p.now)); return { layer: r[k].layer, base: p.base, before: old ? old.before : Object.assign({}, before[k], p.base.position !== p.now.position && !p.base.position.varying ? { [p.now.key + 0]: p.base.position } : null), after: r[k].after }; });
        const start = Math.min(...items.map(q => q.layer.start)), end = Math.max(...items.map(q => q.layer.end));
        const entry = { id: again ? again.id : Date.now(), kind: 'captions', name: MANY(items.length), dx: c.dx, dy: c.dy, size: c.size, distance: prefs.distance, strength: prefs.strength, inside: prefs.inside, still: !!prefs.still, trackId: S.cam.trackId, project: S.ref.project, seqId: S.ref.seqId, path: S.ref.path, layer: { start, end }, items, points: probes(), pieces: c.pieces };
        if (!again && A.prior && A.prior.length) { P.save(ledger, P.read(ledger, []).filter(e => !A.prior.includes(e.id))); A.done = A.done.filter(e => !A.prior.includes(e.id)); }
        record(entry);
        A.done = A.done.filter(e => e.id !== entry.id).concat(entry);
        A.last = { worst, items: r, plans };
        Log.write('attach.done', { kind: 'captions', count: items.length, worst: Math.round(worst * 100) / 100, again: !!again });
        A.kind = null; A.edit = null; A.cap = null; cv.style.cursor = '';
        P.notice(`${again ? 'Updated' : 'Attached'} ${MANY(items.length)}. The words, the cuts and the style were not touched.` + (worst > 1 ? ` Maximum deviation ${worst.toFixed(1)} px.` : ''), worst > 2 ? 'warn' : 'good', 'Play', () => { P.go(S.cam.lo); P.play(true); });
      } finally { S.busy = false; P.ui(); }
    }

    async function capRemove(e, force) {
      S.busy = true; P.ui();
      try {
        const now = (await Host.call('inspect', { layers: e.items.map(q => q.layer), tb: S.ref.tb })).layers, live = e.items.map((q, k) => ({ q, o: now[k] })).filter(z => z.o);
        if (!force && live.some(z => !intact(z.o, z.q.after))) { P.notice('You changed these texts after attaching them. Going back also removes those changes to Position and Scale.', 'warn', 'Go back', P.act(() => capRemove(e, true))); return; }
        if (live.length) await Host.call('putBack', { items: live.map(z => ({ layer: z.o, before: z.q.before })) });
        forget(e);
        P.notice(`${MANY(live.length)} went back to the position and size from before.`, 'good');
      } finally { S.busy = false; P.ui(); }
    }

    function note() {
      const L = A.layer;
      if (!L || !L.geo) return;
      $('layerNote').textContent = vector(L) ? 'The track goes to Vector Motion. The Motion settings and animations of this layer stay as they are.'
        : L.geo.moving ? (prefs.compose === 'replace' ? 'The Position keyframes of this layer will be replaced by the track.' : 'The movement that this layer already has is kept, and the track is added to it.')
        : 'Only Position is written. Scale, rotation and opacity stay as they are.';
      $('layerNote').textContent += ` It keeps the distance to the target that it has at ${(L.at * S.ref.tb / TPS).toFixed(2)} s.`;
      $('composeRow').hidden = !L.geo.moving || vector(L);
      $('compose').querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.v === prefs.compose));
    }

    async function choose(kind) {
      await A.ready;
      if (!A.path) await sync();
      if (!A.on || !A.path || !S.cam) return;
      if (A.edit && A.edit.kind !== kind) A.edit = null;
      A.kind = kind;
      cv.style.cursor = '';
      if (kind === 'text') { if (!A.text) A.text = { dx: 0, dy: above(), angle: 0 }; styles().catch(P.fail); }
      if (kind === 'layer') { A.layer = null; await layers(); }
      if (kind === 'captions') { A.cap = null; await captions(); }
      if (!S.cam) return;
      if (kind && (S.frame < S.cam.lo || S.frame > S.cam.hi)) P.go(S.cam.lo, false);
      fields(); P.ui();
    }

    async function use(on) {
      P.play(false);
      A.on = on; S.view = on ? 'sequence' : 'framed'; P.notice('');
      if (!on) { A.kind = null; A.edit = null; cv.style.cursor = ''; P.ui(); return; }
      if (!prefs.text) style.size = Math.round(H() / 15);
      style.strokeWidth = prefs.text ? style.strokeWidth : Math.max(2, Math.round(H() / 180));
      A.ready = sync();
      await A.ready;
      if (!S.cam) return;
      fields(); P.ui();
      await recall().catch(P.fail);
      const p = await Host.call('peek');
      if (A.on && !A.kind && touches(p)) { A.seen = p.sel; await choose('captions'); }
    }

    const touches = p => !!p && !!S.ref && p.over > 0 && p.seqId === S.ref.seqId && !!p.span && p.span[0] < S.ref.end && p.span[1] > S.ref.start;

    async function recall() {
      if (!S.ref || !A.on) return;
      const sid = S.sid, all = P.read(ledger, []), l = all.filter(e => e.project === S.ref.project && e.seqId === S.ref.seqId && e.path === S.ref.path && e.layer.start < S.ref.end && e.layer.end > S.ref.start).reverse();
      if (!l.length) { A.done = []; return; }
      const flat = l.map(e => e.items ? e.items.map(q => q.layer) : [e.layer]), r = { layers: [] }, found = (await Host.call('present', { layers: [].concat(...flat) })).layers;
      let n = 0; const parts = flat.map(q => found.slice(n, n += q.length));
      parts.forEach((q, k) => r.layers.push(l[k].items ? q.find(Boolean) || null : q[0]));
      if (sid !== S.sid || !A.on) return;
      const seen = new Set(), out = [], gone = new Set();
      l.forEach((e, k) => {
        const now = r.layers[k];
        if (!now || seen.has(now.nodeId)) { gone.add(e.id); return; }
        seen.add(now.nodeId);
        const q = Object.assign({}, e, e.items ? { items: e.items.map((z, j) => parts[k][j] && Object.assign({}, z, { layer: parts[k][j] })).filter(Boolean) } : { layer: now }), mine = A.done.find(d => d.id === e.id);
        if (q.items) q.name = MANY(q.items.length);
        if (mine && mine.bitmap) q.bitmap = mine.bitmap;
        if (mine && mine.pieces) q.pieces = mine.pieces;
        out.unshift(q);
      });
      if (!A.edit) A.done = out;
      if (gone.size) P.save(ledger, all.filter(e => !gone.has(e.id)));
      P.ui();
      for (const q of out) if (q.kind === 'image' && !q.bitmap) { try { q.bitmap = (await decode(q.file)).bitmap; P.draw(); } catch (x) {} }
    }

    function record(e) {
      const l = P.read(ledger, []).filter(q => q.id !== e.id), c = Object.assign({}, e);
      delete c.bitmap; delete c.same; delete c.pieces;
      l.push(c); P.save(ledger, l.slice(-300));
    }

    let fine = false;
    function series(v, tol, unit) {
      const lo = S.cam.lo, at = i => S.ref.start + (lo + i) * S.ref.tb;
      const k = reduce(v, fine ? 0 : tol).map(i => [at(i), unit(v[i])]);
      return { varying: true, keys: k };
    }
    const flat = value => ({ varying: false, value });

    function plan(q) {
      const c = S.cam, pts = [], write = {}, group = q.kind === 'text' ? GROUP : MOTION, w = W(), h = H();
      for (let i = c.lo; i <= c.hi; i++) { const p = point(i); pts.push([p[0] + q.dx, p[1] + q.dy]); }
      write[group + 0] = series(pts, .3, p => [p[0] / w, p[1] / h]);
      if (q.angle || q.id) write[group + 4] = flat(q.angle);
      if (q.kind === 'image') write[MOTION + 1] = flat(q.scale * 100);
      const op = q.kind === 'image' ? q.opacity : 100, gone = [];
      for (let i = c.lo; i <= c.hi; i++) gone.push([hidden(i) ? 0 : op]);
      if (gone.some(v => v[0] !== op)) write[OPACITY] = series(gone, .01, v => v[0]); else if (op !== 100 || q.id) write[OPACITY] = flat(op);
      return finish(write, group + 0, pts, c.lo);
    }

    function finish(write, key, pts, from) {
      const step = Math.floor(pts.length / 240) | 1, times = [], want = [];
      for (let i = 0; i < pts.length; i += step) { times.push(S.ref.start + (from + i) * S.ref.tb); want.push(pts[i]); }
      return { write, probe: { key, times }, want };
    }

    function layerPlan() {
      const L = A.layer, g = L.geo, w = W(), h = H(), v = vector(L), pts = [];
      for (let k = 0; k < L.count; k++) {
        const d = offset(L.from + k);
        if (v) {
          const r = -g.rotation[k] * Math.PI / 180, sx = Math.max(1e-4, Math.abs(g.scaleX[k] / 100)), sy = Math.max(1e-4, Math.abs(g.scaleY[k] / 100));
          pts.push([g.vector.position[0] * w + (d[0] * Math.cos(r) - d[1] * Math.sin(r)) / sx, g.vector.position[1] * h + (d[0] * Math.sin(r) + d[1] * Math.cos(r)) / sy]);
        } else { const m = old(L, k); pts.push([m[0] * w + d[0], m[1] * h + d[1]]); }
      }
      const key = (v ? GROUP : MOTION) + 0, k = reduce(pts, fine ? 0 : .3).map(i => [S.ref.start + (L.from + i) * S.ref.tb, [pts[i][0] / w, pts[i][1] / h]]);
      return finish({ [key]: { varying: true, keys: k } }, key, pts, L.from);
    }

    function deviation(plan, r) { let worst = 0; r.probe.forEach((p, k) => { worst = Math.max(worst, Math.hypot(p[0] * W() - plan.want[k][0], p[1] * H() - plan.want[k][1])); }); return worst; }

    async function apply(force) {
      if (A.kind === 'captions') return capApply(force);
      const q = item(), L = A.layer;
      if (A.kind === 'layer' ? !L || !L.geo : !q) return;
      if (A.kind === 'text' && !style.text.trim()) throw new Error('Type the text first.');
      P.play(false); S.busy = true; P.ui();
      let file = null;
      try {
        await P.fresh(); S.geo = await Host.call('geometry', S.ref); await sync();
        let p = A.kind === 'layer' ? layerPlan() : plan(q);
        const key = p.probe.key, name = q && q.kind === 'text' ? q.style.text.trim().split('\n')[0].slice(0, 40) : q ? q.name : L.name;
        let r, entry;
        if (A.edit) {
          const now = await Host.call('current', { layer: A.edit.layer, after: A.edit.after });
          if (now.gone) { forget(A.edit); throw new Error('This element is no longer in the sequence. Attach it again.'); }
          if (!now.same && !force) { P.notice('You changed the keyframes of this element in Premiere Pro. Updating replaces them.', 'warn', 'Replace', P.act(() => apply(true))); return; }
          r = await Host.call('rewrite', Object.assign({ layer: now.layer }, p));
          entry = Object.assign({}, A.edit, { dx: q.dx, dy: q.dy, angle: q.angle, scale: q.scale, opacity: q.opacity });
        } else if (A.kind === 'layer') {
          r = await Host.call('rewrite', Object.assign({ layer: L }, p));
          entry = { id: Date.now(), kind: 'layer', name, dx: L.dx, dy: L.dy, angle: 0, before: r.before };
        } else {
          if (q.kind === 'text') {
            if (!A.template) A.template = fs.readFileSync(path.join(new CSInterface().getSystemPath(SystemPath.EXTENSION), 'client/text.xml'), 'utf8');
            const b = block(q.style);
            const dir = folders()[0];
            fs.mkdirSync(dir, { recursive: true });
            file = path.join(dir, 'text-' + Date.now() + '.mogrt');
            fs.writeFileSync(file, Graphic.build(A.template, Object.assign({}, q.style, { x: .5 + b.x / W(), y: .5 + b.y / H(), w: W(), h: H(), tb: S.ref.tb, frames: S.cam.n })));
          }
          r = await Host.call('create', Object.assign({ ref: S.ref, kind: q.kind, file: file || q.file, name }, span(), p));
          entry = { id: Date.now(), kind: q.kind, name, dx: q.dx, dy: q.dy, angle: q.angle };
          if (q.kind === 'text') entry.style = Object.assign({}, q.style); else Object.assign(entry, { file: q.file, w: q.w, h: q.h, scale: q.scale, opacity: q.opacity, bitmap: q.bitmap });
        }
        let worst = deviation(p, r);
        if (worst > 1) {
          fine = true;
          try { p = A.kind === 'layer' ? layerPlan() : plan(q); } finally { fine = false; }
          r = Object.assign({ added: r.added }, await Host.call('rewrite', Object.assign({ layer: r.layer }, p)));
          worst = deviation(p, r);
        }
        const n = p.write[key].keys.length, kind = A.kind;
        Object.assign(entry, { project: S.ref.project, seqId: S.ref.seqId, path: S.ref.path, layer: r.layer, after: r.after, points: probes(), same: true });
        const again = A.edit; record(entry);
        A.done = A.done.filter(e => e.id !== entry.id).concat(entry);
        A.last = { worst, keys: n, layer: r.layer, added: r.added, probe: r.probe, want: p.want };
        Log.write('attach.done', { kind, keys: n, worst: Math.round(worst * 100) / 100, again: !!again });
        A.kind = null; A.edit = null; A.layer = null; A.text = null; if (kind === 'image') A.image = null;
        cv.style.cursor = '';
        P.notice(`${again ? 'Updated' : 'Attached'} “${name}” on V${r.layer.track + 1}, with ${n} keyframes.` + (kind === 'text' && !again ? ' You can edit the text and its style in Premiere Pro.' : '') + (worst > 1 ? ` Maximum deviation ${worst.toFixed(1)} px.` : ''), worst > 2 ? 'warn' : 'good', 'Play', () => { P.go(S.cam.lo); P.play(true); });
      } finally { if (file) { try { fs.unlinkSync(file); } catch (e) {} } S.busy = false; P.ui(); }
    }

    function forget(e) { A.done = A.done.filter(q => q.id !== e.id); P.save(ledger, P.read(ledger, []).filter(q => q.id !== e.id)); if (A.edit === e) { A.edit = null; A.kind = null; } }

    async function remove(e, force) {
      if (e.kind === 'captions') return capRemove(e, force);
      S.busy = true; P.ui();
      try {
        const now = await Host.call('current', { layer: e.layer, after: e.after });
        if (!now.gone) {
          if (e.kind === 'layer') {
            if (!now.same && !force) { P.notice(`You changed “${e.name}” after attaching it. Going back also removes those changes to Position.`, 'warn', 'Go back', P.act(() => remove(e, true))); return; }
            await Host.call('restore', { layer: now.layer, before: e.before });
          } else await Host.call('erase', { layer: now.layer });
        }
        forget(e);
        P.notice(e.kind === 'layer' ? `“${e.name}” is back to the position it had before.` : `“${e.name}” was removed from the sequence.`, 'good');
      } finally { S.busy = false; P.ui(); }
    }

    async function edit(e) {
      if (e.kind === 'layer') return;
      if (e.kind === 'captions') {
        A.kind = 'captions'; A.edit = e; A.capNote = ''; P.notice('');
        Object.assign(prefs, { distance: e.distance, strength: e.strength, inside: e.inside, still: !!e.still }); P.store();
        if (e.trackId !== S.cam.trackId) A.capNote = 'These texts follow another track of this clip. Updating moves them to the current one.';
        await gather(e.items.map(q => q.layer), e.items.map(q => q.base), { dx: e.dx, dy: e.dy, size: e.size });
        return;
      }
      A.kind = e.kind; A.edit = e;
      if (e.kind === 'text') { A.text = { dx: e.dx, dy: e.dy, angle: e.angle }; styles().catch(P.fail); } else A.image = Object.assign({}, e);
      P.notice(''); fields(); P.ui();
    }

    const probes = () => { const c = S.cam, out = []; for (let k = 0; k <= 8; k++) { const i = Math.round(c.lo + (c.hi - c.lo) * k / 8); out.push([i, ...point(i).map(v => Math.round(v * 10) / 10)]); } return out; };
    const stale = e => !!A.path && e.kind !== 'layer' && (e.kind !== 'captions' || e.trackId === S.cam.trackId) && (e.points || []).some(q => { if (q[0] < S.cam.lo || q[0] > S.cam.hi) return false; const p = point(q[0]); return Math.hypot(p[0] - q[1], p[1] - q[2]) > 1.5; });

    async function renew() {
      const l = A.done.filter(stale);
      for (const e of l) { await edit(e); await apply(true); }
      if (l.length) P.notice(`${l.length === 1 ? '1 element was updated' : l.length + ' elements were updated'}.`, 'good');
    }

    function chips() {
      $('attachedRow').hidden = !A.done.length;
      $('staleRow').hidden = !!A.kind || S.busy || !A.done.some(stale);
      $('attached').replaceChildren(...A.done.map(e => {
        const s = document.createElement('span'), a = document.createElement('button'), x = document.createElement('button');
        s.className = 'chip' + (A.edit === e ? ' on' : ''); a.className = 'text'; x.className = 'text';
        a.textContent = e.name; a.title = e.kind === 'layer' ? 'Existing layer on this track' : 'Change the position'; a.disabled = S.busy || e.kind === 'layer'; a.onclick = P.act(() => edit(e));
        x.textContent = '×'; x.title = e.kind === 'layer' || e.kind === 'captions' ? 'Put back as it was' : 'Remove from the sequence'; x.setAttribute('aria-label', x.title + ': ' + e.name); x.disabled = S.busy; x.onclick = P.act(() => remove(e));
        s.append(a, x); return s;
      }));
    }

    function ui(run) {
      const ready = !!S.cam && !run && !(S.st && S.st.dirty);
      if (A.on && !S.cam) { A.on = false; A.kind = null; if (S.view === 'sequence') S.view = 'source'; }
      $('use').hidden = !ready;
      $('use').querySelectorAll('button').forEach(b => { b.classList.toggle('on', (b.dataset.v === 'attach') === A.on); b.disabled = S.busy; });
      const on = A.on && ready;
      document.body.classList.toggle('attaching', on);
      $('attach').hidden = !on; $('attachFoot').hidden = !on; $('view').hidden = on;
      if (!on) return;
      $('kinds').querySelectorAll('button').forEach(b => { b.classList.toggle('on', b.dataset.v === A.kind); b.disabled = S.busy; });
      for (const k of ['captions', 'text', 'image', 'layer']) $(k + 'Panel').hidden = A.kind !== k;
      $('attachHint').hidden = !!A.kind; $('attachHint').textContent = A.done.length ? 'Choose what else to attach. The same track is used again.' : 'Choose what follows the target.';
      $('textStyle').hidden = !!A.edit; $('attachText').disabled = !!A.edit; $('textNote').hidden = !A.edit;
      $('imageFields').hidden = !A.image; $('imageName').textContent = A.image ? A.image.name : 'or drop it on this panel'; $('imagePick').textContent = A.image ? 'Change…' : 'Choose Image…'; $('imagePick').hidden = !!A.edit;
      if (A.kind === 'captions') {
        const n = A.cap && A.cap.pieces ? A.cap.pieces.length : 0;
        $('capCount').textContent = A.reading ? 'Reading the texts…' : A.later ? 'Click this panel to read the selected texts.' : n ? `${MANY(n)} selected. Drag ${n === 1 ? 'it' : 'them'} into place on the picture.` : 'Select the texts in the timeline.';
        $('capAll').hidden = A.reading || !!n || !A.offer; if (A.offer) $('capAll').textContent = `Use All on V${A.offer.track + 1} (${A.offer.ids.length})`;
        $('capFields').hidden = $('capMore').hidden = !n; $('capNote').textContent = A.capNote || ''; $('capNote').hidden = !A.capNote;
        $('capDistance').checked = prefs.distance && !!A.size; $('capDistance').disabled = !A.size; $('capDistanceLabel').title = A.size ? 'The text grows when the target gets closer and shrinks when it goes away' : 'This path was saved without the distance.';
        $('capMeasure').hidden = !n || !!A.size;
        $('capOwnLabel').hidden = !(n && A.cap.pieces.some(p => p.base.positions)); $('capOwn').checked = !prefs.still;
        $('capStrength').disabled = !A.size || !prefs.distance; $('capInside').checked = prefs.inside;
      }
      $('hideRow').hidden = !A.lost || A.kind === 'layer' || A.kind === 'captions' || !A.kind; $('smoothRow').hidden = !A.kind;
      const t = target();
      $('attachReset').textContent = A.kind === 'layer' ? 'Use This Frame' : 'Reset Position'; $('attachReset').title = A.kind === 'layer' ? 'Take the distance between the layer and the target from the frame on screen' : 'Put the element back in its first position';
      $('attachReset').disabled = !t || S.busy; $('attachCancel').hidden = !A.kind;
      $('attachApply').disabled = S.busy || (A.kind === 'layer' ? !t || !t.geo : A.kind === 'text' ? !style.text.trim() : !t);
      $('attachApply').textContent = A.edit ? 'Update Attachment' : 'Apply Attachment';
      $('composeRow').hidden = true; note(); chips();
    }

    $('use').querySelectorAll('button').forEach(b => { b.onclick = P.act(() => use(b.dataset.v === 'attach')); });
    $('kinds').querySelectorAll('button').forEach(b => { b.onclick = P.act(() => choose(b.dataset.v)); });
    const live = (id, ev, f) => { $(id).addEventListener(ev, () => { f($(id).value); keep(); P.ui(); }); };
    const number = (v, a, b, d) => v === '' || !isFinite(+v) ? d : clamp(+v, a, b);
    let entered = false;
    $('attachText').addEventListener('focus', () => { entered = true; $('attachText').select(); });
    $('attachText').addEventListener('mouseup', () => { const e = $('attachText'); if (entered && e.selectionStart === e.selectionEnd) e.select(); entered = false; });
    live('attachText', 'input', v => { style.text = v; });
    live('fontFamily', 'change', v => { const f = A.fonts.find(q => q.family === v), was = A.fonts.flatMap(q => q.styles).find(s => s.ps === style.font) || { weight: 400 }; style.font = f.styles.slice().sort((a, b) => a.italic - b.italic || Math.abs(a.weight - was.weight) - Math.abs(b.weight - was.weight))[0].ps; styles(); });
    live('fontStyle', 'change', v => { style.font = v; });
    live('fontSize', 'input', v => { style.size = number(v, 8, 600, style.size); });
    live('textColor', 'input', v => { style.color = v; });
    live('strokeColor', 'input', v => { style.stroke = v; });
    live('strokeWidth', 'input', v => { style.strokeWidth = number(v, 0, 100, style.strokeWidth); });
    $('textAlign').querySelectorAll('button').forEach(b => { b.onclick = () => { style.align = b.dataset.v; keep(); fields(); P.ui(); }; });
    $('imagePick').onclick = P.act(browse);
    const im = (id, f) => $(id).addEventListener('input', () => { if (A.image) { f($(id).value); fields(); P.draw(); } });
    im('imageScale', v => { A.image.scale = number(v, .1, 2000, A.image.scale * 100) / 100; });
    im('imageAngle', v => { A.image.angle = number(v, -360, 360, A.image.angle); });
    im('imageOpacity', v => { A.image.opacity = +v; });
    $('capSize').addEventListener('input', () => { if (A.cap) { A.cap.size = number($('capSize').value, 10, 500, A.cap.size * 100) / 100; P.draw(); } });
    $('capDistance').onchange = () => { prefs.distance = $('capDistance').checked; P.store(); P.ui(); };
    $('capStrength').value = prefs.strength; $('capStrengthOut').textContent = prefs.strength + '%';
    $('capStrength').oninput = () => { prefs.strength = +$('capStrength').value; $('capStrengthOut').textContent = prefs.strength + '%'; P.store(); P.draw(); };
    $('capInside').onchange = () => { prefs.inside = $('capInside').checked; P.store(); P.draw(); };
    $('capOwn').onchange = () => { prefs.still = !$('capOwn').checked; P.ui(); };
    $('capMeasure').onclick = P.act(async () => { S.st = await Engine.call('track', { sid: S.sid }); P.ui(); });
    $('capAll').onclick = P.act(() => captions(A.offer.ids));
    $('layerList').onchange = P.act(() => layer($('layerList').value));
    $('compose').querySelectorAll('button').forEach(b => { b.onclick = () => { prefs.compose = b.dataset.v; P.store(); P.ui(); }; });
    $('hold').value = prefs.hold; $('holdOut').textContent = prefs.hold || 'off';
    let wait = null;
    $('hold').oninput = () => { prefs.hold = +$('hold').value; $('holdOut').textContent = prefs.hold || 'off'; P.store(); clearTimeout(wait); wait = setTimeout(() => sync().then(P.draw).catch(P.fail), 60); };
    $('hide').checked = prefs.hide;
    $('hide').onchange = () => { prefs.hide = $('hide').checked; P.store(); P.draw(); };
    $('renew').onclick = P.act(renew);
    $('attachReset').onclick = () => { const t = target(); if (!t) return; if (A.kind === 'captions') { t.size = 1; capHome(); fields(); P.ui(); return; } t.dx = 0; t.dy = A.kind === 'text' ? above() : 0; t.angle = 0; if (A.kind === 'layer') t.at = clamp(S.frame, Math.max(S.cam.lo, t.from), Math.min(S.cam.hi, t.from + t.count - 1)); fields(); P.ui(); };
    $('attachCancel').onclick = () => { A.kind = null; A.edit = null; A.layer = null; A.cap = null; P.notice(''); P.ui(); };
    $('attachApply').onclick = P.act(() => apply(false));

    return {
      A, style, renew, paint, layerPaint, draw, down, sync, ui, apply, use, choose, pick, layer, point, plan, layerPlan, remove, edit, dropped,
      get on() { return A.on; }, touches, captions, capPlan, spot, holds: p => A.on && (A.kind === 'layer' || (!!p && !!p.sel && p.sel === A.seen)),
      texts(p) { if (A.on && !S.busy && !A.drag && p.sel !== A.seen && (!A.kind || A.kind === 'captions') && (!A.later || P.active())) { A.seen = p.sel; A.kind = 'captions'; return captions(); } },
      selected(p) { if (!S.busy && p.sel && p.sel !== A.seen) { A.seen = p.sel; if (p.sel !== S.ref.nodeId) return layers(p.sel).then(P.ui); } },
      reset() { Object.assign(A, { on: false, kind: null, path: null, ready: null, text: null, image: null, layer: null, cap: null, size: null, offer: null, prior: [], capNote: '', reading: false, list: [], done: [], edit: null, drag: null, seen: null, later: false, lost: false }); cv.style.cursor = ''; },
      settle(p) { if (A.later && !touches(p)) { A.later = false; P.ui(); } },
    };
  }

  return { mount, reduce, bridge, turned };
})();
if (typeof window === 'undefined' && typeof module !== 'undefined') module.exports = Attach;
