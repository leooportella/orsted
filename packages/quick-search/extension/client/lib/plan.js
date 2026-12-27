(function (root, factory) {
  if (typeof window === 'undefined') module.exports = factory(require('./curves.js'));
  else root.Plan = factory(root.Curves);
})(this, Curves => {
  const HOLD = new Set(['4', '7']);

  function retime(e, clip) {
    const span = e.b - e.a, dur = clip.end - clip.start;
    if (e.timing === 'out' && span > 0) return { base: e.b, at: clip.inPoint + dur, f: 1 };
    if (e.timing === 'scale' && span > 0) return { base: e.a, at: clip.inPoint, f: dur / span };
    return { base: e.a, at: clip.inPoint, f: 1 };
  }

  function move(keys, r) {
    const out = keys.map(k => { const o = Object.assign({}, k, { t: Math.round(r.at + (k.t - r.base) * r.f) }); if (k.ov !== undefined) { o.iv = k.iv / r.f; o.ov = k.ov / r.f; } delete o.arc; return o; });
    return out.sort((a, b) => a.t - b.t).filter((k, i, l) => i === l.length - 1 || l[i + 1].t - k.t > 1000);
  }

  function fit(v, ctl, range) {
    if (typeof v !== 'number') return v;
    if (range) v = Math.min(range[1], Math.max(range[0], v));
    return ctl === '1' ? Math.trunc(v + Math.sign(v) * 1e-6) : v;
  }

  function bake(keys, ctl, clip, range) {
    if (HOLD.has(ctl) || typeof keys[0].v === 'boolean') return { keys: keys.map(k => [k.t, k.v, 4]), baked: 0 };
    const tb = clip.tb, first = clip.inPoint - tb, last = clip.inPoint + (clip.end - clip.start) + tb, out = [], many = keys.length > 2;
    let baked = 0;
    for (let i = 0; i < keys.length; i++) {
      const k = keys[i], n = keys[i + 1];
      out.push([k.t, k.v, k.i === 4 ? 4 : 0]);
      if (!n || n.t <= first || k.t >= last || Curves.straight(keys, i, many)) continue;
      let f = Math.max(Math.floor((k.t - clip.inPoint) / tb) + 1, -1);
      for (;; f++) {
        const t = Math.round(clip.inPoint + f * tb);
        if (t >= n.t - tb / 32 || t > last) break;
        if (t <= k.t + tb / 32) continue;
        out.push([t, fit(Curves.at(keys, t), ctl, range), 0]);
        baked++;
      }
    }
    return { keys: out, baked };
  }

  function build(effects, clip) {
    let baked = 0, count = 0;
    const fx = [];
    for (const e of effects) {
      if (e.audio !== clip.audio) continue;
      if (e.audio && e.channels && clip.channels && e.channels !== clip.channels) continue;
      const r = retime(e, clip), params = [];
      for (const p of e.params) {
        if (p.kind === 'passive' || p.kind === 'binary' || p.value === null || p.value === undefined) continue;
        const o = { i: p.index, k: p.kind };
        if (p.keys && p.keys.length > 1 && p.kind !== 'color') { const b = bake(move(p.keys, r), p.ctl, clip, p.range); o.keys = b.keys; baked += b.baked; count += b.keys.length; }
        else o.v = p.keys && p.keys.length === 1 ? p.keys[0].v : p.value;
        params.push(o);
      }
      fx.push({ matchName: e.matchName, name: e.name, audio: e.audio, intrinsic: e.intrinsic, size: e.params.length, params });
    }
    return { effects: fx, baked, keys: count };
  }

  return { build, retime, move, bake };
});
