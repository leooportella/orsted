const Graph = (() => {
  const HIT = 16, LINE = 14, RIM = 8;
  const COLOR = { grid: '#232323', edge: '#3a3a3a', line: '#f4f4f4', arm: '#7b7b7b', knob: '#c9c9c9', soft: '#5c5c5c', back: '#141414' };

  function create(canvas, Easing, { changed, menu, picked, log = () => {}, covers = () => [] }) {
    const g = canvas.getContext('2d');
    let curve = Easing.linear(), w = 0, h = 0, box = { x: 0, y: 0, s: 1 }, held = null, over = null, node = null, speed = false, run = null, raf = 0, dirty = false;
    const calm = () => window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
    const X = x => box.x + x * box.s, Y = y => box.y + (1 - y) * box.s, back = (px, py) => [(px - box.x) / box.s, 1 - (py - box.y) / box.s];
    const some = (v, a, b) => Math.min(b, Math.max(a, v));

    function frame() {
      const t = some(h * 0.14, 34, 60), b = some(h * 0.1, 14, 46), m = some(w * 0.1, 22, 60), s = Math.max(40, Math.min(w - 2 * m, h - t - b));
      box = { x: (w - s) / 2, y: t + (h - t - b - s) / 2, s };
    }

    function seat(k) {
      let x = X(k.x), y = Y(k.y), away = false;
      const l = RIM, r = w - RIM, t = RIM, b = h - RIM;
      if (x < l || x > r || y < t || y > b) {
        away = true;
        if (k.from) {
          const ax = X(k.from[0]), ay = Y(k.from[1]), dx = x - ax, dy = y - ay;
          let u = 1;
          if (x < l) u = Math.min(u, (l - ax) / dx); else if (x > r) u = Math.min(u, (r - ax) / dx);
          if (y < t) u = Math.min(u, (t - ay) / dy); else if (y > b) u = Math.min(u, (b - ay) / dy);
          x = ax + dx * u; y = ay + dy * u;
        }
        x = some(x, l, r); y = some(y, t, b);
      }
      if (!held) for (const q of covers()) if (x > q.left - RIM && x < q.right + RIM && y < q.bottom + RIM) { y = q.bottom + RIM; away = true; }
      return { x, y, away };
    }

    function handles() {
      const e = Easing.editable(curve), l = [];
      e.nodes.forEach((n, i) => { if (i > 0 && i < e.nodes.length - 1) l.push({ kind: 'node', i, x: n[0], y: n[1] }); });
      e.spans.forEach((s, i) => { if (s.b) { l.push({ kind: 'out', i, x: s.b[0], y: s.b[1], from: e.nodes[i] }); l.push({ kind: 'in', i: i + 1, x: s.b[2], y: s.b[3], from: e.nodes[i + 1] }); } });
      return { e, l };
    }

    function draw() {
      dirty = false;
      if (!w || !h) return;
      const r = devicePixelRatio || 1, low = Y(0), high = Y(1), crisp = v => Math.round(v * r) / r + 0.5 / r;
      g.setTransform(r, 0, 0, r, 0, 0);
      g.clearRect(0, 0, w, h);
      g.lineWidth = 1 / r;
      for (const edge of [false, true]) for (let i = 0; i <= 4; i++) if ((i % 4 === 0) === edge) { g.strokeStyle = edge ? COLOR.edge : COLOR.grid; const v = X(i / 4), q = Y(i / 4); g.beginPath(); g.moveTo(crisp(v), high); g.lineTo(crisp(v), low); g.moveTo(X(0), crisp(q)); g.lineTo(X(1), crisp(q)); g.stroke(); }
      const f = Easing.compile(curve), n = Math.max(80, Math.round(box.s * 1.5));
      if (speed) {
        const v = [], q = 1 / n; let top = 1e-6;
        for (let i = 0; i < n; i++) { const d = Math.abs(f((i + 1) * q) - f(i * q)) / q; v.push(d); }
        top = v.slice().sort((a, b) => a - b)[Math.floor(n * 0.97)] || 1;
        g.strokeStyle = COLOR.soft; g.setLineDash([3, 3]); g.beginPath();
        v.forEach((d, i) => { const y = low - Math.min(1, d / top) * box.s * 0.9; if (i) g.lineTo(X((i + 0.5) * q), y); else g.moveTo(X(q / 2), y); });
        g.stroke(); g.setLineDash([]);
      }
      const { e, l } = handles();
      g.lineWidth = 1; g.strokeStyle = COLOR.arm;
      for (const k of l) if (k.from) { g.beginPath(); g.moveTo(X(k.from[0]), Y(k.from[1])); g.lineTo(X(k.x), Y(k.y)); g.stroke(); }
      g.strokeStyle = COLOR.line; g.lineWidth = 2; g.lineJoin = g.lineCap = 'round'; g.beginPath(); g.moveTo(X(0), Y(0));
      const xs = []; for (let i = 1; i < n; i++) xs.push(i / n);
      for (const q of curve.nodes) xs.push(q[0]);
      xs.sort((a, b) => a - b).forEach(x => { if (x > 0) g.lineTo(X(x), Y(f(x))); });
      g.stroke();
      for (const q of [e.nodes[0], e.nodes[e.nodes.length - 1]]) { g.fillStyle = COLOR.line; g.beginPath(); g.arc(X(q[0]), Y(q[1]), 3, 0, 7); g.fill(); }
      const same = (a, k) => a && a.kind === k.kind && a.i === k.i;
      for (const k of l) {
        const on = same(held, k) || same(over, k), { x, y, away } = seat(k);
        g.beginPath();
        if (k.kind === 'node') { const z = on ? 5 : 4; g.rect(x - z, y - z, z * 2, z * 2); g.fillStyle = node === k.i ? COLOR.line : COLOR.back; g.strokeStyle = COLOR.line; g.lineWidth = 1.5; } else { g.arc(x, y, on ? 6 : 4.5, 0, 7); g.fillStyle = away && !on ? COLOR.back : on ? COLOR.line : COLOR.knob; g.strokeStyle = away && !on ? COLOR.knob : COLOR.back; g.lineWidth = 1.5; }
        g.fill(); g.stroke();
      }
      if (over && over.kind === 'line' && !held && run === null) { g.beginPath(); g.arc(X(over.x), Y(f(over.x)), 5, 0, 7); g.fillStyle = COLOR.back; g.strokeStyle = COLOR.line; g.lineWidth = 1.5; g.fill(); g.stroke(); }
      if (run !== null) { const v = f(run); g.fillStyle = COLOR.line; g.beginPath(); g.arc(X(run), Y(v), 5, 0, 7); g.fill(); g.strokeStyle = COLOR.back; g.lineWidth = 2; g.stroke(); g.beginPath(); g.arc(w - 5, Y(v), 2.5, 0, 7); g.fill(); }
    }

    const paint = () => { if (!dirty) { dirty = true; requestAnimationFrame(draw); } };
    function rest() { cancelAnimationFrame(raf); raf = 0; if (run !== null) { run = null; paint(); } }
    function play() {
      rest();
      if (calm() || document.hidden) return;
      const t0 = performance.now(), long = 850;
      const tick = t => { if (document.hidden) { run = null; raf = 0; return; } const u = (t - t0) / long; if (u >= 1.25) { run = null; raf = 0; draw(); return; } run = Math.min(1, Math.max(0, u)); draw(); raf = requestAnimationFrame(tick); };
      raf = requestAnimationFrame(tick);
    }

    function size() { const r = canvas.getBoundingClientRect(), k = devicePixelRatio || 1; w = r.width; h = r.height; frame(); canvas.width = Math.round(w * k); canvas.height = Math.round(h * k); draw(); }
    function set(c, o = {}) { curve = c; if (!o.keep) node = null; if (o.play) play(); else paint(); }

    function find(px, py) {
      const { e, l } = handles();
      let best = null, d = HIT;
      for (const k of l) { const q = seat(k), v = Math.hypot(q.x - px, q.y - py) - (k.kind === 'node' ? 0 : 1); if (v < d) { d = v; best = k; } }
      if (best) return best;
      const last = e.nodes.length - 1;
      for (const [i, kind] of [[0, 'out'], [last, 'in']]) if (Math.hypot(X(e.nodes[i][0]) - px, Y(e.nodes[i][1]) - py) < HIT) { const k = l.find(q => q.kind === kind && q.i === i); if (k) return k; }
      const f = Easing.compile(curve), n = 240;
      let near = null, far = LINE, ax = X(0), ay = Y(0);
      for (let i = 1; i <= n; i++) {
        const bx = X(i / n), by = Y(f(i / n)), dx = bx - ax, dy = by - ay, u = some(((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy), 0, 1), v = Math.hypot(ax + dx * u - px, ay + dy * u - py);
        if (v < far) { far = v; near = [some((i - 1 + u) / n, 0.01, 0.99), back(0, ay + dy * u)[1]]; }
        ax = bx; ay = by;
      }
      return near === null ? null : { kind: 'line', i: 0, x: near[0], y: near[1] };
    }
    const place = e => { const r = canvas.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };

    canvas.addEventListener('mousedown', e => {
      if (e.button !== 0) return;
      e.preventDefault();
      if (held) end(true, 'again');
      rest();
      const [px, py] = place(e), k = find(px, py), at = k && seat(k);
      canvas.focus();
      if (!k) { node = null; picked(null); paint(); return; }
      held = Object.assign({ base: curve, before: curve, start: [k.x, k.y], at: [at.x, at.y], shift: [at.x - px, at.y - py], moved: false, moves: 0, pressed: false, blurred: 0 }, k);
      if (k.kind === 'node') node = k.i;
      picked(k); canvas.classList.add('drag'); paint();
    });

    function grip() {
      const e = Easing.editable(held.base), x = held.start[0];
      let i = 0;
      while (i < e.spans.length - 1 && x > e.nodes[i + 1][0]) i++;
      if (e.spans[i].b) { held.span = i; return; }
      const r = Easing.split(held.base, x);
      if (!r) { held.span = -1; return; }
      const n = Easing.editable(r.curve);
      held.base = r.curve; held.kind = 'node'; held.i = node = n.nodes.findIndex(q => Math.abs(q[0] - r.curve.nodes[r.at][0]) < 1e-9);
    }

    function drag(e) {
      const [px, py] = place(e), q = px + held.shift[0], p = py + held.shift[1];
      if (!held.moved && Math.hypot(q - held.at[0], p - held.at[1]) < 2) return;
      if (!held.moved && held.kind === 'line') grip();
      held.moved = true;
      let [x, y] = back(q, p);
      if (held.kind !== 'line') for (const v of [0, 1]) if (Math.abs(Y(y) - Y(v)) < 5 && !e.altKey) y = v;
      const base = Easing.editable(held.base);
      if (held.kind === 'line') { if (held.span < 0) return; curve = Easing.bend(base, held.span, held.start[0], e.shiftKey ? 0 : x - held.start[0], y - held.start[1]); } else if (held.kind === 'node') { if (e.shiftKey) { if (Math.abs(X(x) - X(held.start[0])) >= Math.abs(Y(y) - Y(held.start[1]))) y = held.start[1]; else x = held.start[0]; } curve = Easing.moveNode(base, held.i, x, y); } else curve = Easing.moveHandle(base, held.i, held.kind === 'out', x, y, { axis: e.shiftKey, from: held.start, free: e.altKey, mirror: e.ctrlKey || e.metaKey });
      changed(curve, { live: true });
      paint();
    }

    window.addEventListener('mousemove', e => {
      if (held) {
        held.moves++; held.blurred = 0;
        if (e.buttons & 1) held.pressed = true; else if (held.pressed) return end(true, 'released outside');
        return drag(e);
      }
      const k = e.target === canvas ? find(...place(e)) : null, name = q => q && q.kind + q.i + (q.kind === 'line' ? q.x.toFixed(3) : '');
      if (name(k) !== name(over)) { over = k; canvas.classList.toggle('over', !!k); paint(); }
    });

    function end(keep, why = '') {
      if (!held) return;
      const was = held;
      held = null; canvas.classList.remove('drag');
      if (!keep || !was.moved) curve = was.before;
      log('drag', { kind: was.kind, moves: was.moves, moved: was.moved, button: was.pressed, end: why || 'cancelled' });
     
      changed(curve, { done: keep && was.moved, before: was.before });
      if (keep && was.moved) play(); else paint();
    }
    window.addEventListener('mouseup', e => { if (held && e.button === 0) end(true, 'released'); });
    window.addEventListener('blur', () => {
      over = null; paint();
      if (!held) return;
      const mark = held.blurred = Date.now();
      setTimeout(() => { if (held && held.blurred === mark && !document.hasFocus()) end(true, 'focus lost'); }, 400);
    });
    document.addEventListener('visibilitychange', () => { if (document.hidden) { end(true, 'hidden'); rest(); } });

    function add(x) {
      const r = Easing.split(Easing.exact(curve), Math.min(0.99, Math.max(0.01, x)));
      if (!r) return false;
      const before = curve;
      curve = r.curve; node = r.at; changed(curve, { done: true, before }); paint();
      return true;
    }
    const solid = () => { const e = Easing.editable(curve); return e.nodes.length === curve.nodes.length ? curve : e; };
    function remove(i = node) { const base = solid(); if (!i || i >= base.nodes.length - 1) return false; const before = curve; curve = Easing.removeNode(base, i); node = null; changed(curve, { done: true, before }); paint(); return true; }
    function soften(i, on) { const before = curve, c = Easing.editable(curve); c.smooth[i] = on; if (on) { const s = c.spans[i], q = s && s.b; if (q) { curve = Easing.moveHandle(c, i, true, q[0], q[1], {}); } else curve = c; } else curve = c; changed(curve, { done: true, before }); paint(); }

    canvas.addEventListener('dblclick', e => {
      const [px, py] = place(e), k = find(px, py), [x] = back(px, py);
      if (k && k.kind !== 'node' && k.kind !== 'line') return;
      if (k && k.kind === 'node') { remove(k.i); return; }
      if (x > 0 && x < 1 && Math.abs(Y(Easing.compile(curve)(x)) - py) < 16) add(x);
    });
    canvas.addEventListener('contextmenu', e => { e.preventDefault(); if (held) return; const [px, py] = place(e), k = find(px, py), [x] = back(px, py); if (k && k.kind === 'node') { node = k.i; paint(); } menu(e, { node: k && k.kind === 'node' ? k.i : null, x: x > 0.01 && x < 0.99 ? x : null }); });
    new ResizeObserver(size).observe(canvas);

    return {
      set, play, add, remove, soften, draw,
      cancel() { if (!held) return false; end(false); return true; },
      get curve() { return curve; }, get node() { return node; }, get busy() { return !!held; }, get running() { return raf !== 0; },
      set speed(v) { speed = v; paint(); },
      spot: (x, y) => { const r = canvas.getBoundingClientRect(); return [r.left + X(x), r.top + Y(y)]; }, handles: () => handles().l, seat: k => { const q = seat(k), r = canvas.getBoundingClientRect(); return [r.left + q.x, r.top + q.y, q.away]; }, box: () => [box.x, box.y, box.s],
    };
  }

  function icon(Easing, c) {
    const f = Easing.compile(c), r = Easing.range(c), lo = Math.max(-0.4, r[0]), hi = Math.min(1.4, r[1]), W = 44, H = 36, m = 7, y = v => (H - m - (v - lo) / (hi - lo) * (H - 2 * m)).toFixed(1);
    let d = '';
    for (let i = 0; i <= 48; i++) d += (i ? 'L' : 'M') + (m + i / 48 * (W - 2 * m)).toFixed(1) + ' ' + y(f(i / 48));
    return `<svg class="curve" viewBox="0 0 ${W} ${H}" aria-hidden="true"><path d="${d}"/></svg>`;
  }

  return { create, icon };
})();
