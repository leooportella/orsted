'use strict';
const Easing = require('./easing.js');
const LIMITS = { 'AE.ADBE Opacity/0': [0, 100], 'AE.ADBE Motion/1': [0, 10000], 'AE.ADBE Motion/2': [0, 10000], 'AE.ADBE Motion/6': [0, 1], 'AE.ADBE Motion/7': [0, 100], 'AE.ADBE Motion/8': [0, 100], 'AE.ADBE Motion/9': [0, 100], 'AE.ADBE Motion/10': [0, 100], 'AE.ADBE Geometry2/8': [0, 100], 'AE.ADBE Geometry/8': [0, 100] };
const NAMES = {
  'AE.ADBE Motion': ['Position', 'Scale', 'Scale Width', null, 'Rotation', 'Anchor Point', 'Anti-flicker', 'Crop Left', 'Crop Top', 'Crop Right', 'Crop Bottom'], 'AE.ADBE Opacity': ['Opacity'],
  'AE.ADBE Geometry2': ['Anchor Point', 'Position', null, 'Scale', 'Scale Width', 'Skew', 'Skew Axis', 'Rotation', 'Opacity'], 'AE.ADBE Geometry': ['Anchor Point', 'Position', null, 'Scale', 'Scale Width', 'Skew', 'Skew Axis', 'Rotation', 'Opacity'],
  'AE.ADBE Gaussian Blur 2': ['Blurriness'],
};
const PIXELS = 0.2;
const key = p => p.m + '/' + p.i;

function name(p) {
  const l = NAMES[p.m], known = l && l[p.i], own = /^AE\.ADBE (Motion|Opacity)$/.test(p.m), base = known || p.label || 'Property ' + (p.i + 1);
  if (own) return base;
  const effect = /^AE\.ADBE Geometry2?$/.test(p.m) ? 'Transform' : p.effect || 'Effect';
  return effect + (p.of > 1 ? ' ' + (p.n + 1) : '') + ' ' + base;
}

function tolerance(p, size, delta, mode) {
  const k = key(p), wide = Math.max(size.w, size.h, 1), fine = mode === 'fine' ? 0.25 : 1;
  if (p.two) return PIXELS * fine;
  const l = NAMES[p.m], n = l && l[p.i] || '';
  if (/Scale/.test(n)) return PIXELS * 200 / wide * fine;
  if (/Rotation|Skew/.test(n)) return PIXELS / (Math.hypot(size.w, size.h) / 2) * 180 / Math.PI * fine;
  if (/Opacity/.test(n)) return 0.1 * fine;
  if (LIMITS[k] || /Crop/.test(n)) return 0.02 * fine;
  return Math.max(Math.abs(delta) * 5e-4, 1e-6) * fine;
}

const gap = (p, size, a, b) => p.two ? Math.hypot((a[0] - b[0]) * size.w, (a[1] - b[1]) * size.h) : Math.abs(a - b);
const mix = (two, a, b, f) => two ? [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f] : a + (b - a) * f;

function grid(inPoint, tb, a, b) {
  const I = BigInt(inPoint), T = BigInt(tb), A = BigInt(a), B = BigInt(b), out = [];
  let k = (A - I) / T;
  while (I + k * T > A) k--;
  while (I + k * T <= A) k++;
  for (let t = I + k * T; t < B; t += T) { out.push(t); if (out.length > 20000) break; }
  return out;
}

function shape(p, size, a, b, samples, times) {
  const same = gap(p, size, a.v, b.v), T0 = BigInt(a.t), D = Number(BigInt(b.t) - T0), tol = p.two ? 0.35 : Math.max(tolerance(p, size, p.two ? 0 : b.v - a.v, ''), 1e-4);
  if (p.two ? same < 0.01 : same < 1e-6) return 'still';
  if (samples.every(v => gap(p, size, v, a.v) < (p.two ? 0.01 : 1e-5 * Math.max(1, Math.abs(a.v))))) return 'hold';
  if (samples.every((v, i) => gap(p, size, v, mix(p.two, a.v, b.v, Number(BigInt(times[i]) - T0) / D)) <= tol)) return 'linear';
  if (!p.two) return 'eased';
  const w = [(b.v[0] - a.v[0]) * size.w, (b.v[1] - a.v[1]) * size.h], len = Math.hypot(w[0], w[1]);
  const off = samples.map(v => Math.abs((v[0] - a.v[0]) * size.w * w[1] - (v[1] - a.v[1]) * size.h * w[0]) / len);
  return Math.max(...off) < 0.35 ? 'eased' : 'bent';
}

function make({ prop, size, inPoint, tb, a, b, curve, mode = 'auto', native = 'linear' }) {
  const f = typeof curve === 'function' ? curve : Easing.compile(curve), T0 = BigInt(a.t), D = Number(BigInt(b.t) - T0), times = grid(inPoint, tb, a.t, b.t), n = times.length;
  if (!n) return { short: true };
  const lim = LIMITS[key(prop)] || null;
  let clipped = false;
  const value = q => { let v = mix(prop.two, a.v, b.v, q); if (lim && !prop.two) { const c = Math.min(lim[1], Math.max(lim[0], v)); if (Math.abs(c - v) > 1e-9) clipped = true; v = c; } return v; };
  const at = times.map(t => Number(t - T0) / D), want = at.map(t => value(f(t)));
  if (want.some(v => prop.two ? !Number.isFinite(v[0]) || !Number.isFinite(v[1]) : !Number.isFinite(v))) throw new Error('The curve gives a value that is not a number.');
  const tol = tolerance(prop, size, prop.two ? 0 : b.v - a.v, mode), X = [0, ...at, 1], V = [a.v, ...want, b.v], keep = new Set([0, n + 1]);
  if (mode === 'frame') for (let i = 1; i <= n; i++) keep.add(i);
  else {
    if (native !== 'linear') { keep.add(1); keep.add(n); }
    const main = prop.two ? 0 : null, get = v => main === null ? v : (v[0] - a.v[0]) * (b.v[0] - a.v[0]) * size.w * size.w + (v[1] - a.v[1]) * (b.v[1] - a.v[1]) * size.h * size.h;
    for (let i = 1; i <= n; i++) { const l = get(V[i]) - get(V[i - 1]), r = get(V[i + 1]) - get(V[i]); if (l * r < 0) keep.add(i); }
    const todo = [...keep].sort((x, y) => x - y).map((k, i, all) => [k, all[i + 1]]).filter(q => q[1] !== undefined);
    while (todo.length) {
      const [l, r] = todo.pop();
      let worst = tol * 0.98, m = -1;
      for (let i = l + 1; i < r; i++) { const e = gap(prop, size, V[i], mix(prop.two, V[l], V[r], (X[i] - X[l]) / (X[r] - X[l]))); if (e > worst) { worst = e; m = i; } }
      if (m > 0) { keep.add(m); todo.push([l, m], [m, r]); }
    }
  }
  const points = [...keep].filter(i => i > 0 && i <= n).sort((x, y) => x - y).map(i => [String(times[i - 1]), want[i - 1]]);
  let error = 0;
  const all = [...keep].sort((x, y) => x - y);
  for (let s = 0; s + 1 < all.length; s++) for (let i = all[s] + 1; i < all[s + 1]; i++) error = Math.max(error, gap(prop, size, V[i], mix(prop.two, V[all[s]], V[all[s + 1]], (X[i] - X[all[s]]) / (X[all[s + 1]] - X[all[s]]))));
  return { points, times: times.map(String), want, tol, error, frames: n + 1, clipped: clipped ? lim : null };
}

module.exports = { make, grid, shape, tolerance, gap, name, key, LIMITS, NAMES };
