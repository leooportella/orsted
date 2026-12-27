(function (root, factory) {
  if (typeof window === 'undefined') module.exports = factory();
  else root.Curves = factory();
})(this, () => {
  const TPS = 254016000000;
  const bez = (a, b, c, d, s) => { const r = 1 - s; return r * r * r * a + 3 * r * r * s * b + 3 * r * s * s * c + s * s * s * d; };

  function solve(x1, x2, u) {
    let lo = 0, hi = 1;
    for (let i = 0; i < 50; i++) { const m = (lo + hi) / 2; if (bez(0, x1, x2, 1, m) < u) lo = m; else hi = m; }
    return (lo + hi) / 2;
  }

  function travel(a, b, length, ticks, x) {
    const dt = ticks / TPS, mean = length / dt;
    let oi = a.i === 5 ? a.oi : 1 / 6, ii = b.i === 5 ? b.ii : 1 / 6, y1 = (a.i === 5 ? a.ov : mean) * oi * dt, y2 = (b.i === 5 ? b.iv : mean) * ii * dt;
    if (y1 > length) { oi *= length / y1; y1 = length; }
    if (y2 > length) { ii *= length / y2; y2 = length; }
    return bez(0, y1, length - y2, length, solve(oi, 1 - ii, x));
  }

  function ease(a, b, from, to, ticks, x) {
    const dt = ticks / TPS, mean = (to - from) / dt;
    const oi = a.i === 5 ? a.oi : 1 / 6, ov = a.i === 5 ? a.ov : mean, ii = b.i === 5 ? b.ii : 1 / 6, iv = b.i === 5 ? b.iv : mean;
    return bez(from, from + ov * oi * dt, to - iv * ii * dt, to, solve(oi, 1 - ii, x));
  }

  function arc(a, b) {
    if (a.arc && a.arc.to === b) return a.arc;
    const N = 400, P = [], D = [0], p1 = [a.v[0] + a.to[0], a.v[1] + a.to[1]], p2 = [b.v[0] + b.ti[0], b.v[1] + b.ti[1]];
    for (let k = 0; k <= N; k++) {
      const s = k / N;
      P.push([bez(a.v[0], p1[0], p2[0], b.v[0], s), bez(a.v[1], p1[1], p2[1], b.v[1], s)]);
      if (k) D.push(D[k - 1] + Math.hypot(P[k][0] - P[k - 1][0], P[k][1] - P[k - 1][1]));
    }
    return (a.arc = { to: b, P, D, L: D[N] });
  }

  function along(c, s) {
    if (s <= 0) return c.P[0];
    if (s >= c.L) return c.P[c.P.length - 1];
    let lo = 0, hi = c.D.length - 1;
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (c.D[m] <= s) lo = m; else hi = m; }
    const t = (s - c.D[lo]) / (c.D[hi] - c.D[lo] || 1);
    return [c.P[lo][0] + (c.P[hi][0] - c.P[lo][0]) * t, c.P[lo][1] + (c.P[hi][1] - c.P[lo][1]) * t];
  }

  function inside(a, b, t) {
    const dt = b.t - a.t, x = (t - a.t) / dt;
    if (a.i === 4) return a.v;
    if (Array.isArray(a.v)) {
      const c = arc(a, b);
      if (c.L < 1e-12) return a.v;
      return along(c, a.i === 0 && b.i === 0 ? x * c.L : travel(a, b, c.L, dt, x));
    }
    return a.i === 0 && b.i === 0 ? a.v + (b.v - a.v) * x : ease(a, b, a.v, b.v, dt, x);
  }

  function at(keys, t) {
    const n = keys.length;
    if (t <= keys[0].t) return keys[0].v;
    if (t >= keys[n - 1].t) return keys[n - 1].v;
    let lo = 0, hi = n - 1;
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (keys[m].t <= t) lo = m; else hi = m; }
    return inside(keys[lo], keys[hi], t);
  }

  function straight(keys, k, many) {
    const a = keys[k], b = keys[k + 1];
    if (a.i === 4) return true;
    if (a.i === 0 && b.i === 0 && !Array.isArray(a.v)) return true;
    if (Array.isArray(a.v) && many) return Math.hypot(b.v[0] - a.v[0], b.v[1] - a.v[1]) < 1e-9 && arc(a, b).L < 1e-9;
    const dt = b.t - a.t, scale = Array.isArray(a.v) ? 1e-5 : Math.max(Math.abs(b.v - a.v), 1e-6) * 1e-3;
    for (const x of [0.1, 0.25, 0.4, 0.5, 0.6, 0.75, 0.9]) {
      const v = inside(a, b, a.t + dt * x);
      if (Array.isArray(v)) { if (Math.hypot(v[0] - a.v[0] - (b.v[0] - a.v[0]) * x, v[1] - a.v[1] - (b.v[1] - a.v[1]) * x) > scale) return false; }
      else if (Math.abs(v - a.v - (b.v - a.v) * x) > scale) return false;
    }
    return true;
  }

  return { at, straight, solve, bez };
});
