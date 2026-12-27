const Captions = (() => {
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

  function frame(outer, w, h) {
    const o = outer || { position: [.5, .5], anchor: [.5, .5], scaleX: 100, scaleY: 100, rotation: 0 };
    const r = o.rotation * Math.PI / 180, co = Math.cos(r), si = Math.sin(r), sx = o.scaleX / 100 || 1e-4, sy = o.scaleY / 100 || 1e-4;
    const p = [o.position[0] * w, o.position[1] * h], a = [o.anchor[0] * w, o.anchor[1] * h];
    return {
      on: q => { const x = (q[0] - a[0]) * sx, y = (q[1] - a[1]) * sy; return [p[0] + x * co - y * si, p[1] + x * si + y * co]; },
      out: d => [d[0] * sx * co - d[1] * sy * si, d[0] * sx * si + d[1] * sy * co],
      inn: q => { const x = q[0] - p[0], y = q[1] - p[1]; return [(x * co + y * si) / sx + a[0], (-x * si + y * co) / sy + a[1]]; },
    };
  }

  function bounds(data, w, h) {
    let x0 = w, y0 = h, x1 = -1, y1 = -1;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (data[(y * w + x) * 4 + 3] > 8) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; y1 = y; }
    return x1 < 0 ? null : [x0, y0, x1 + 1, y1 + 1];
  }

  function line(boxes) {
    const m = boxes.map(b => (b[1] + b[3]) / 2).sort((a, b) => a - b), y = m[m.length >> 1];
    return boxes.map(b => [(b[0] + b[2]) / 2, b[1] < y && y < b[3] ? y : (b[1] + b[3]) / 2]);
  }

  function piece(now, base, box, centre, w, h) {
    const f = base.scaleMid ? now.scaleMid / base.scaleMid : 1, m = frame(now.outer, w, h), c = m.inn(centre);
    return { now, base, m, f, v: [(c[0] - now.positionMid[0] * w) / f, (c[1] - now.positionMid[1] * h) / f], rel: [box[0] - centre[0], box[1] - centre[1], box[2] - centre[0], box[3] - centre[1]].map(q => q / f) };
  }

  function level(all, w, h) {
    const at = all.map(p => p.m.on([p.base.positionMid[0] * w + p.v[0], p.base.positionMid[1] * h + p.v[1]]));
    const to = line(at.map((c, i) => [c[0] + all[i].rel[0], c[1] + all[i].rel[1], c[0] + all[i].rel[2], c[1] + all[i].rel[3]]));
    all.forEach((p, i) => {
      const d = [to[i][0] - at[i][0], to[i][1] - at[i][1]], a = p.m.inn(at[i]), b = p.m.inn(to[i]);
      p.v = [p.v[0] + b[0] - a[0], p.v[1] + b[1] - a[1]];
      p.rel = [p.rel[0] - d[0], p.rel[1] - d[1], p.rel[2] - d[0], p.rel[3] - d[1]];
    });
    return all;
  }

  function own(p, k, tb, w, h, still) {
    const b = p.base, j = k + Math.round((p.now.inPoint - b.inPoint) / tb), at = a => a[clamp(j, 0, a.length - 1)];
    const q = b.positions && !still ? at(b.positions) : b.positionMid, s = b.scales ? at(b.scales) : b.scaleMid;
    return { d: [(q[0] - b.positionMid[0]) * w, (q[1] - b.positionMid[1]) * h], s, ratio: b.scaleMid ? s / b.scaleMid : 1 };
  }

  function inside(t, rel, f, w, h) {
    const fit = (v, a, b, size) => { const g = size * .02, lo = g - a * f, hi = size - g - b * f; return lo > hi ? (lo + hi) / 2 : clamp(v, lo, hi); };
    return [fit(t[0], rel[0], rel[2], w), fit(t[1], rel[1], rel[3], h)];
  }

  function place(p, t, f, o) {
    const c = p.m.inn(t);
    return { position: [c[0] + f * (o.d[0] - p.v[0]), c[1] + f * (o.d[1] - p.v[1])], scale: o.s * f };
  }

  function seen(p, t, f, o) {
    const e = p.m.out([o.d[0] + p.v[0] * (o.ratio - 1), o.d[1] + p.v[1] * (o.ratio - 1)]);
    return { at: [t[0] + f * e[0], t[1] + f * e[1]], scale: f * o.ratio };
  }

  function near(a, b) {
    if (!a || !b || !!a.varying !== !!b.varying) return false;
    const same = (x, y) => [].concat(x).every((v, i) => Math.abs(v - [].concat(y)[i]) < 2e-3 * Math.max(1, Math.abs(v)));
    if (!a.varying) return same(a.value, b.value);
    return a.keys.length === b.keys.length && a.keys.every((k, i) => Math.abs(k[0] - b.keys[i][0]) < 1000 && same(k[1], b.keys[i][1]));
  }

  return { frame, bounds, line, piece, level, own, inside, place, seen, near };
})();
if (typeof window === 'undefined' && typeof module !== 'undefined') module.exports = Captions;
