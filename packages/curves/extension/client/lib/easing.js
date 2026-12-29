'use strict';
const LIMIT = { nodes: 24, y: 10, x: 8 };
const PARAMS = {
  back: { s: { name: 'Overshoot', min: 0, max: 6, value: 1.70158, step: 0.01 } },
  elastic: { n: { name: 'Frequency', min: 0.5, max: 12, value: 10 / 3, step: 0.05 }, d: { name: 'Decay', min: 2, max: 20, value: 10, step: 0.1 } },
  bounce: { c: { name: 'Bounces', min: 1, max: 7, value: 3, step: 1 }, r: { name: 'Bounce height', min: 0.05, max: 0.7, value: 0.25, step: 0.01 } },
};
const MODES = ['in', 'out', 'inOut'];
const tidy = v => Math.round(v * 1e12) / 1e12 + 0;
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

const elasticOut = (t, p) => {
  const w = 2 * Math.PI * p.n, wave = x => Math.pow(2, -p.d * x) * Math.sin(x * w - Math.PI / 2);
  return 1 + wave(t) - t * wave(1);
};
const bounceOut = (t, p) => {
  let total = 1;
  for (let i = 1; i <= p.c; i++) total += 2 * Math.sqrt(Math.pow(p.r, i));
  let x = t * total;
  if (x <= 1) return x * x;
  x -= 1;
  for (let i = 1; i <= p.c; i++) {
    const h = Math.pow(p.r, i), half = Math.sqrt(h);
    if (x <= 2 * half || i === p.c) return 1 - h + (x - half) * (x - half);
    x -= 2 * half;
  }
  return 1;
};
const IN = {
  linear: t => t, sine: t => 1 - Math.cos(t * Math.PI / 2), quad: t => t * t, cubic: t => t * t * t, quart: t => t ** 4, quint: t => t ** 5,
  expo: t => Math.pow(2, 10 * t - 10), circ: t => 1 - Math.sqrt(Math.max(0, 1 - t * t)), back: (t, p) => t * t * ((p.s + 1) * t - p.s),
  elastic: (t, p) => 1 - elasticOut(1 - t, p), bounce: (t, p) => 1 - bounceOut(1 - t, p),
};
const TYPES = Object.keys(IN);

function params(type, p) {
  const o = {};
  for (const k of Object.keys(PARAMS[type] || {})) { const r = PARAMS[type][k]; let v = p && Number.isFinite(p[k]) ? clamp(p[k], r.min, r.max) : r.value; if (r.step === 1) v = Math.round(v); o[k] = v; }
  return o;
}

function formula(type, mode, p) {
  const f = IN[type], q = params(type, p), base = t => t <= 0 ? 0 : t >= 1 ? 1 : f(t, q);
  if (mode === 'out') return t => 1 - base(1 - t);
  if (mode === 'inOut') return t => t < 0.5 ? base(2 * t) / 2 : 1 - base(2 - 2 * t) / 2;
  return base;
}

const poly = (a, b, c, d, u) => { const v = 1 - u; return v * v * v * a + 3 * v * v * u * b + 3 * v * u * u * c + u * u * u * d; };
const slope = (a, b, c, d, u) => { const v = 1 - u; return 3 * v * v * (b - a) + 6 * v * u * (c - b) + 3 * u * u * (d - c); };

function solve(x0, x1, x2, x3, x) {
  if (x <= x0) return 0;
  if (x >= x3) return 1;
  let u = (x - x0) / (x3 - x0), lo = 0, hi = 1;
  for (let i = 0; i < 80; i++) {
    const e = poly(x0, x1, x2, x3, u) - x;
    if (Math.abs(e) < 1e-14) break;
    if (e > 0) hi = u; else lo = u;
    const d = slope(x0, x1, x2, x3, u);
    let n = Math.abs(d) > 1e-9 ? u - e / d : -1;
    if (!(n > lo && n < hi)) n = (lo + hi) / 2;
    if (hi - lo < 1e-15) break;
    u = n;
  }
  return u;
}

function forward(x0, x1, x2, x3) { const a = x1 - x0, b = x2 - x1, c = x3 - x2; return a >= -1e-9 && c >= -1e-9 && b >= -Math.sqrt(Math.max(0, a) * Math.max(0, c)) - 1e-7; }
function times(x0, x1, x2, x3) {
  x1 = Math.max(x0, x1); x2 = Math.min(x3, x2);
  if (forward(x0, x1, x2, x3)) return [x1, x2];
  const a = x1 - x0, c = x3 - x2, k = (x3 - x0) / (a + c - Math.sqrt(a * c));
  return [x0 + a * k, x3 - c * k];
}

function span(c, i) {
  const [x0, y0] = c.nodes[i], [x3, y3] = c.nodes[i + 1], s = c.spans[i];
  if (s.b) {
    const y1 = s.b[1], y2 = s.b[3], [x1, x2] = times(x0, s.b[0], s.b[2], x3);
    return x => poly(y0, y1, y2, y3, solve(x0, x1, x2, x3, x));
  }
  const [X0, Y0, X1, Y1] = s.box || [x0, y0, x3, y3], f = formula(s.f, s.m, s.p), [d0, d1] = s.d || [0, 0];
  return x => { const u = (x - x0) / (x3 - x0); return Y0 + (Y1 - Y0) * f((x - X0) / (X1 - X0)) + d0 * (1 - u) + d1 * u; };
}

function compile(c) {
  const parts = c.spans.map((s, i) => span(c, i)), xs = c.nodes.map(n => n[0]), mix = c.mix === undefined ? 1 : c.mix;
  return t => {
    if (!(t > 0)) return 0;
    if (t >= 1) return 1;
    let i = 0;
    while (i < parts.length - 1 && t > xs[i + 1]) i++;
    const v = t === xs[i + 1] ? c.nodes[i + 1][1] : parts[i](t);
    return mix === 1 ? v : t + (v - t) * mix;
  };
}

const named = (f, m, p) => ({ v: 1, nodes: [[0, 0], [1, 1]], spans: [Object.assign({ f, m: m || 'in' }, p ? { p } : {})], smooth: [false, false], mix: 1 });
const bezier = (x1, y1, x2, y2) => ({ v: 1, nodes: [[0, 0], [1, 1]], spans: [{ b: [x1, y1, x2, y2] }], smooth: [false, false], mix: 1 });
const linear = () => named('linear', 'in');
const clone = c => JSON.parse(JSON.stringify(c));

function reverse(c) {
  const n = c.nodes.length, flip = v => tidy(1 - v);
  return {
    v: 1, mix: c.mix === undefined ? 1 : c.mix, smooth: c.smooth.slice().reverse(),
    nodes: c.nodes.map((q, i) => c.nodes[n - 1 - i].map(flip)),
    spans: c.spans.slice().reverse().map(s => {
      if (s.b) return { b: [flip(s.b[2]), flip(s.b[3]), flip(s.b[0]), flip(s.b[1])] };
      const o = { f: s.f, m: s.m === 'in' ? 'out' : s.m === 'out' ? 'in' : 'inOut' };
      if (s.p) o.p = Object.assign({}, s.p);
      if (s.box) o.box = [flip(s.box[2]), flip(s.box[3]), flip(s.box[0]), flip(s.box[1])];
      if (s.d) o.d = [-s.d[1] + 0, -s.d[0] + 0];
      return o;
    }),
  };
}

const FIT = { linear: [1 / 3, 1 / 3, 2 / 3, 2 / 3], quad: [1 / 3, 0, 2 / 3, 1 / 3], cubic: [1 / 3, 0, 2 / 3, 0], sine: [0.12, 0, 0.39, 0], quart: [0.5, 0, 0.75, 0], quint: [0.64, 0, 0.78, 0], expo: [0.7, 0, 0.84, 0], circ: [0.55, 0, 1, 0.45] };
function fit(s) {
  const p = s.f === 'back' ? [1 / 3, 0, 2 / 3, -params('back', s.p).s / 3] : FIT[s.f];
  if (!p || (s.d && (s.d[0] || s.d[1]))) return null;
  return p;
}
const flipped = b => [1 - b[2], 1 - b[3], 1 - b[0], 1 - b[1]];

const traced = new Map();
function trace(f, [a, ya], [b, yb], key) {
  if (traced.has(key)) return traced.get(key);
  const w = b - a, h = w * 1e-5, m0 = (f(a + h) - ya) / h, m1 = (yb - f(b - h)) / h;
  let best = null;
  if (Math.abs(m0) < 12 && Math.abs(m1) < 12) {
    const at = Array.from({ length: 11 }, (x, i) => a + w * (i + 1) / 12), want = at.map(f), make = (p, q) => [a + p * w, ya + m0 * p * w, b - q * w, yb - m1 * q * w];
    const miss = (p, q) => { const k = make(p, q); let e = 0; for (let i = 0; i < at.length; i++) e = Math.max(e, Math.abs(poly(ya, k[1], k[3], yb, solve(a, k[0], k[2], b, at[i])) - want[i])); return e; };
    let p = 1 / 3, q = 1 / 3, low = miss(p, q);
    for (let step = 0.24; step > 0.002; step *= 0.6) for (let more = true; more;) { more = false; for (const [x, y] of [[p + step, q], [p - step, q], [p, q + step], [p, q - step], [p + step, q - step], [p - step, q + step]]) if (x > 0.01 && x < 1 && y > 0.01 && y < 1) { const e = miss(x, y); if (e < low - 1e-9) { p = x; q = y; low = e; more = true; } } }
    best = make(p, q);
  }
  if (traced.size > 400) traced.clear();
  traced.set(key, best);
  return best;
}

function editable(c) {
  const o = { v: 1, mix: c.mix === undefined ? 1 : c.mix, nodes: [c.nodes[0].slice()], spans: [], smooth: [false] };
  c.spans.forEach((s, i) => {
    const [x0, y0] = c.nodes[i], [x3, y3] = c.nodes[i + 1], whole = !s.box || (s.box[0] === x0 && s.box[1] === y0 && s.box[2] === x3 && s.box[3] === y3);
    const put = (b, X0, Y0, X1, Y1, sm) => { o.spans.push({ b: [X0 + (X1 - X0) * b[0], Y0 + (Y1 - Y0) * b[1], X0 + (X1 - X0) * b[2], Y0 + (Y1 - Y0) * b[3]] }); o.nodes.push([X1, Y1]); o.smooth.push(sm); };
    const p = s.b || !whole ? null : fit(s);
    if (!p && !s.b && s.f !== 'elastic' && s.f !== 'bounce') {
      const f = span(c, i), half = s.m === 'inOut' ? (s.box ? (s.box[0] + s.box[2]) / 2 : (x0 + x3) / 2) : -1, stops = half > x0 + 1e-6 && half < x3 - 1e-6 ? [[x0, y0], [half, f(half)], [x3, y3]] : [[x0, y0], [x3, y3]], bent = [];
      for (let k = 0; k + 1 < stops.length; k++) { const q = trace(f, stops[k], stops[k + 1], JSON.stringify([s, stops[k], stops[k + 1]])); if (q) bent.push(q); }
      if (bent.length === stops.length - 1) { bent.forEach((b, k) => { o.spans.push({ b }); o.nodes.push(stops[k + 1]); o.smooth.push(k + 1 < bent.length ? true : c.smooth[i + 1]); }); return; }
    }
    if (!p) { o.spans.push(clone(s)); if (!s.b && !s.box) o.spans[o.spans.length - 1].box = [x0, y0, x3, y3]; o.nodes.push([x3, y3]); o.smooth.push(c.smooth[i + 1]); return; }
    if (s.m === 'inOut' && s.f !== 'linear') { const x = (x0 + x3) / 2, y = (y0 + y3) / 2; put(p, x0, y0, x, y, true); put(flipped(p), x, y, x3, y3, c.smooth[i + 1]); } else put(s.m === 'out' ? flipped(p) : p, x0, y0, x3, y3, c.smooth[i + 1]);
  });
  return o;
}

function split(c, x) {
  const o = clone(c), f = compile(Object.assign({}, c, { mix: 1 }));
  if (o.nodes.length >= LIMIT.nodes) return null;
  let i = 0;
  while (i < o.spans.length - 1 && x > o.nodes[i + 1][0]) i++;
  const [x0, y0] = o.nodes[i], [x3, y3] = o.nodes[i + 1], s = o.spans[i];
  if (x - x0 < 0.005 || x3 - x < 0.005) return null;
  if (s.b) {
    const [t1, t2] = times(x0, s.b[0], s.b[2], x3), u = solve(x0, t1, t2, x3, x), mid = (a, b) => [a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u];
    const a = [x0, y0], b = [t1, s.b[1]], d = [t2, s.b[3]], e = [x3, y3], ab = mid(a, b), bd = mid(b, d), de = mid(d, e), l = mid(ab, bd), r = mid(bd, de), m = mid(l, r);
    o.nodes.splice(i + 1, 0, m);
    o.spans.splice(i, 1, { b: [ab[0], ab[1], l[0], l[1]] }, { b: [r[0], r[1], de[0], de[1]] });
  } else {
    const y = f(x), w = (x - x0) / (x3 - x0), d = s.d || [0, 0], m = d[0] + (d[1] - d[0]) * w, base = { f: s.f, m: s.m, box: s.box || [x0, y0, x3, y3] };
    if (s.p) base.p = s.p;
    o.nodes.splice(i + 1, 0, [x, y]);
    o.spans.splice(i, 1, Object.assign({}, base, { d: [d[0], m] }), Object.assign({}, base, { d: [m, d[1]] }));
  }
  o.smooth.splice(i + 1, 0, true);
  return { curve: o, at: i + 1 };
}

function moveNode(c, i, x, y) {
  if (i <= 0 || i >= c.nodes.length - 1) return c;
  const o = clone(c), was = o.nodes[i], gap = 0.004;
  x = clamp(x, o.nodes[i - 1][0] + gap, o.nodes[i + 1][0] - gap);
  y = clamp(y, -LIMIT.y, LIMIT.y);
  const dx = x - was[0], dy = y - was[1];
  o.nodes[i] = [x, y];
  for (const [k, side] of [[i - 1, 1], [i, 0]]) {
    const s = o.spans[k], a = c.nodes[k], b = c.nodes[k + 1], A = o.nodes[k], B = o.nodes[k + 1];
    if (s.b) {
      if (side) { s.b[2] += dx; s.b[3] += dy; } else { s.b[0] += dx; s.b[1] += dy; }
    } else {
      const q = s.box || [a[0], a[1], b[0], b[1]], z = (B[0] - A[0]) / (b[0] - a[0]), d = s.d || [0, 0];
      s.box = [A[0] + (q[0] - a[0]) * z, q[1], A[0] + (q[2] - a[0]) * z, q[3]];
      s.d = side ? [d[0], d[1] + dy] : [d[0] + dy, d[1]];
    }
  }
  return o;
}

function moveHandle(c, i, out, x, y, o = {}) {
  const r = clone(c), s = r.spans[out ? i : i - 1];
  if (!s || !s.b) return c;
  const N = r.nodes[i];
  if (o.axis && o.from) { if (Math.abs(x - o.from[0]) >= Math.abs(y - o.from[1])) y = o.from[1]; else x = o.from[0]; }
  x = clamp(x, -LIMIT.x, LIMIT.x + 1); y = clamp(y, -LIMIT.y, LIMIT.y);
  if (out) { s.b[0] = x; s.b[1] = y; } else { s.b[2] = x; s.b[3] = y; }
  if (o.free) r.smooth[i] = false;
  const other = r.spans[out ? i - 1 : i];
  if (i > 0 && i < r.nodes.length - 1 && other && other.b && !o.free && (r.smooth[i] || o.mirror)) {
    if (o.mirror) r.smooth[i] = true;
    const j = out ? 2 : 0, dx = N[0] - x, dy = N[1] - y, len = Math.hypot(dx, dy), was = Math.hypot(other.b[j] - N[0], other.b[j + 1] - N[1]);
    if (len > 1e-9) {
      const k = o.mirror ? 1 : was / len;
      other.b[j] = clamp(N[0] + dx * k, -LIMIT.x, LIMIT.x + 1); other.b[j + 1] = clamp(N[1] + dy * k, -LIMIT.y, LIMIT.y);
    }
  }
  if (o.mirror && c.nodes.length === 2) { const j = out ? 2 : 0; s.b[j] = 1 - x; s.b[j + 1] = clamp(1 - y, -LIMIT.y, LIMIT.y); }
  return r;
}

function bend(c, i, x, dx, dy) {
  const s = c.spans[i];
  if (!s || !s.b) return c;
  const [t1, t2] = times(c.nodes[i][0], s.b[0], s.b[2], c.nodes[i + 1][0]), u = clamp(solve(c.nodes[i][0], t1, t2, c.nodes[i + 1][0], x), 0.12, 0.88), v = 1 - u;
  const w = u <= 1 / 6 ? 0 : u <= 0.5 ? Math.pow((6 * u - 1) / 2, 3) / 2 : u <= 5 / 6 ? (1 - Math.pow((6 * v - 1) / 2, 3)) / 2 + 0.5 : 1, p = (1 - w) / (3 * u * v * v), q = w / (3 * u * u * v);
  const r = p ? moveHandle(c, i, true, s.b[0] + dx * p, s.b[1] + dy * p) : c, z = r.spans[i].b;
  return q ? moveHandle(r, i + 1, false, z[2] + dx * q, z[3] + dy * q) : r;
}

function removeNode(c, i) {
  if (i <= 0 || i >= c.nodes.length - 1) return c;
  const o = clone(c), l = o.spans[i - 1], r = o.spans[i], a = o.nodes[i - 1], b = o.nodes[i + 1];
  const same = !l.b && !r.b && l.box && r.box && l.f === r.f && l.m === r.m && JSON.stringify(l.p) === JSON.stringify(r.p) && l.box.every((v, k) => Math.abs(v - r.box[k]) < 1e-9);
  o.nodes.splice(i, 1);
  o.smooth.splice(i, 1);
  if (same) o.spans.splice(i - 1, 2, Object.assign({}, l, { d: [(l.d || [0, 0])[0], (r.d || [0, 0])[1]] }));
  else {
    const h1 = l.b ? [l.b[0], l.b[1]] : [a[0] + (b[0] - a[0]) / 3, a[1] + (b[1] - a[1]) / 3], h2 = r.b ? [r.b[2], r.b[3]] : [b[0] - (b[0] - a[0]) / 3, b[1] - (b[1] - a[1]) / 3];
    o.spans.splice(i - 1, 2, { b: [h1[0], h1[1], h2[0], h2[1]] });
  }
  return o;
}


function check(c) {
  const bad = m => { throw new Error(m); }, num = (v, a, b) => typeof v === 'number' && Number.isFinite(v) && v >= a - 1e-9 && v <= b + 1e-9;
  if (!c || typeof c !== 'object' || c.v !== 1 || !Array.isArray(c.nodes) || !Array.isArray(c.spans)) bad('This is not an Orsted curve.');
  const n = c.nodes.length;
  if (n < 2 || n > LIMIT.nodes || c.spans.length !== n - 1) bad('The curve has a wrong number of points.');
  const nodes = c.nodes.map(q => { if (!Array.isArray(q) || q.length !== 2 || !num(q[0], 0, 1) || !num(q[1], -LIMIT.y, LIMIT.y)) bad('A point of the curve is not valid.'); return [q[0], q[1]]; });
  if (nodes[0][0] !== 0 || nodes[0][1] !== 0 || nodes[n - 1][0] !== 1 || nodes[n - 1][1] !== 1) bad('The curve must go from start to end.');
  for (let i = 1; i < n; i++) if (nodes[i][0] - nodes[i - 1][0] < 1e-4) bad('The points of the curve are not in order.');
  const spans = c.spans.map((s, i) => {
    if (!s || typeof s !== 'object') bad('A part of the curve is not valid.');
    const a = nodes[i][0], b = nodes[i + 1][0];
    if (s.b) { if (!Array.isArray(s.b) || s.b.length !== 4 || !num(s.b[0], -9, 10) || !num(s.b[2], -9, 10) || !num(s.b[1], -LIMIT.y, LIMIT.y) || !num(s.b[3], -LIMIT.y, LIMIT.y)) bad('A handle of the curve is not valid.'); return { b: s.b.slice() }; }
    if (!TYPES.includes(s.f) || !MODES.includes(s.m)) bad('The curve uses an unknown type.');
    const o = { f: s.f, m: s.m };
    if (PARAMS[s.f]) o.p = params(s.f, s.p);
    if (s.box) { if (!Array.isArray(s.box) || s.box.length !== 4 || !s.box.every(v => num(v, -1000, 1000)) || s.box[2] - s.box[0] < 1e-6) bad('A part of the curve is not valid.'); o.box = s.box.slice(); }
    if (s.d) { if (!Array.isArray(s.d) || s.d.length !== 2 || !s.d.every(v => num(v, -20, 20))) bad('A part of the curve is not valid.'); o.d = s.d.slice(); }
    return o;
  });
  if (c.mix !== undefined && !num(c.mix, 0, 1)) bad('The strength of the curve is not valid.');
  const o = { v: 1, nodes, spans, smooth: nodes.map((q, i) => !!(c.smooth && c.smooth[i])), mix: c.mix === undefined ? 1 : c.mix };
  const f = compile(o);
  for (let i = 0; i <= 64; i++) if (!Number.isFinite(f(i / 64)) || Math.abs(f(i / 64)) > 40) bad('The curve goes too far.');
  for (let i = 1; i < n - 1; i++) if (Math.abs(span(o, i - 1)(nodes[i][0]) - nodes[i][1]) > 1e-6 || Math.abs(span(o, i)(nodes[i][0]) - nodes[i][1]) > 1e-6) bad('The parts of the curve do not meet.');
  return o;
}

const short = v => String(Math.round(v * 10000) / 10000);
function toCSS(c) {
  const e = editable(c);
  if (e.spans.length !== 1 || !e.spans[0].b || e.mix !== 1) return null;
  if (c.spans[0].f && !['linear', 'quad', 'cubic', 'back'].includes(c.spans[0].f)) return null;
  const q = e.spans[0].b, [t1, t2] = times(0, q[0], q[2], 1);
  if (t1 > 1 || t2 < 0) return null;
  return 'cubic-bezier(' + [t1, q[1], t2, q[3]].map(short).join(', ') + ')';
}
function fromCSS(text) {
  const named = { linear: [0, 0, 1, 1], ease: [0.25, 0.1, 0.25, 1], 'ease-in': [0.42, 0, 1, 1], 'ease-out': [0, 0, 0.58, 1], 'ease-in-out': [0.42, 0, 0.58, 1] };
  const s = String(text || '').trim().toLowerCase().replace(/;$/, ''), k = named[s];
  if (k) return s === 'linear' ? linear() : bezier(...k);
  const m = /^(?:cubic-bezier\()?\s*(-?\d*\.?\d+)\s*,\s*(-?\d*\.?\d+)\s*,\s*(-?\d*\.?\d+)\s*,\s*(-?\d*\.?\d+)\s*\)?$/.exec(s);
  if (!m || s.length > 120) return null;
  const v = m.slice(1).map(Number);
  if (v[0] < 0 || v[0] > 1 || v[2] < 0 || v[2] > 1 || Math.abs(v[1]) > LIMIT.y || Math.abs(v[3]) > LIMIT.y) return null;
  return bezier(...v);
}

const EXACT = ['linear', 'quad', 'cubic', 'back'];
const exact = c => c.spans.every(s => !s.b && EXACT.includes(s.f) && !s.box) ? editable(c) : c;
const plain = c => { const f = compile(c); for (let i = 1; i < 128; i++) if (Math.abs(f(i / 128) - i / 128) > 1e-9) return false; return true; };
function range(c) { const f = compile(c); let lo = 0, hi = 1; for (let i = 1; i < 256; i++) { const v = f(i / 256); if (v < lo) lo = v; if (v > hi) hi = v; } return [lo, hi]; }

module.exports = { TYPES, MODES, PARAMS, LIMIT, params, formula, compile, named, bezier, linear, clone, reverse, editable, exact, split, moveNode, moveHandle, bend, removeNode, check, toCSS, fromCSS, plain, range, solve };
