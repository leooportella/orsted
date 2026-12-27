(function (root, factory) {
  if (typeof window === 'undefined') module.exports = factory();
  else root.Prfpset = factory();
})(this, () => {
  const AUDIO = '80b8e3d5-6dca-4195-aefb-cb5f407ab009';
  const GRAPHIC = new Set(['AE.ADBE Text', 'AE.ADBE Shape', 'AE.ADBE Graphic Group', 'AE.ADBE Graphic SubGroup']);
  const PASSIVE = new Set(['9', '11', '12', '16']);

  function decode(s) {
    for (let i = 0; i < 60 && s.includes('&'); i++) {
      const n = s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(+d)).replace(/&#x([0-9a-f]+);/gi, (_, d) => String.fromCodePoint(parseInt(d, 16))).replace(/&amp;/g, '&');
      if (n === s) break;
      s = n;
    }
    return s;
  }

  function tag(x, name) {
    const a = x.indexOf('<' + name + '>');
    if (a < 0) return '';
    const b = x.indexOf('</' + name + '>', a);
    return b < 0 ? '' : x.slice(a + name.length + 2, b).trim();
  }

  function ref(x, name) {
    const m = new RegExp('<' + name + '(?: [^>]*?)? ObjectRef="(\\d+)"').exec(x);
    return m ? m[1] : null;
  }

  function refs(x, name) {
    const out = [], re = new RegExp('<' + name + ' Index="(\\d+)" ObjectRef="(\\d+)"', 'g');
    let m;
    while ((m = re.exec(x))) out.push([+m[1], m[2]]);
    return out.sort((a, b) => a[0] - b[0]).map(p => p[1]);
  }

  function objects(text) {
    const map = new Map(), re = /(?:^|\n)\t<([A-Za-z]+) ObjectID="(\d+)"[^>]*?(\/?)>/g;
    let m;
    while ((m = re.exec(text))) {
      const start = m.index + (text[m.index] === '\n' ? 1 : 0);
      if (m[3]) { map.set(m[2], { tag: m[1], start, end: re.lastIndex }); continue; }
      const close = '\n\t</' + m[1] + '>', e = text.indexOf(close, re.lastIndex - 1);
      if (e < 0) throw new Error('The preset file is damaged.');
      map.set(m[2], { tag: m[1], start, end: e + close.length });
      re.lastIndex = e + close.length;
    }
    return map;
  }

  function reader(text) {
    if (!text.includes('<PremiereData')) throw new Error('This is not a Premiere preset file.');
    const map = objects(text);
    return { text, map, get: id => { const o = map.get(id); return o && { tag: o.tag, x: text.slice(o.start, o.end) }; } };
  }

  function start(x) {
    const s = tag(x, 'StartKeyframe').split(',');
    return s.length > 1 ? s[1].trim() : null;
  }

  function parseKeys(x, point) {
    const t = tag(x, 'Keyframes');
    if (!t) return [];
    return t.split(';').filter(Boolean).map(k => {
      const v = k.split(',');
      const o = { t: Number(v[0]), i: Number(v[2]), iv: Number(v[4]), ii: Number(v[5]), ov: Number(v[6]), oi: Number(v[7]) };
      if (point) { o.v = v[1].split(':').map(Number); o.ti = [Number(v[10] || 0), Number(v[11] || 0)]; o.to = [Number(v[12] || 0), Number(v[13] || 0)]; }
      else o.v = v[1] === 'true' ? true : v[1] === 'false' ? false : Number(v[1]);
      return o;
    });
  }

  function color(s) {
    const n = BigInt(s), c = k => Number((n >> BigInt(k)) & 0xffffn) >> 8;
    return [c(48), c(32), c(16), c(0)];
  }

  function param(o, index) {
    const x = o.x, ctl = tag(x, 'ParameterControlType'), p = { index, name: decode(tag(x, 'Name')), ctl };
    if (o.tag === 'ArbVideoComponentParam') {
      const m = /<StartKeyframeValue[^>]*?(?:\/>|>([\s\S]*?)<\/StartKeyframeValue>)/.exec(x);
      p.kind = 'binary'; p.data = m && m[1] ? m[1].trim() : '';
      p.keyed = tag(x, 'IsTimeVarying') === 'true';
      return p;
    }
    if (PASSIVE.has(ctl)) { p.kind = 'passive'; return p; }
    const s = start(x);
    if (o.tag === 'PointComponentParam') { p.kind = 'point'; p.value = s ? s.split(':').map(Number) : null; p.keys = parseKeys(x, true); }
    else if (ctl === '5') { p.kind = 'color'; p.value = s ? color(s) : null; p.keys = tag(x, 'Keyframes') ? tag(x, 'Keyframes').split(';').filter(Boolean).map(k => { const v = k.split(','); return { t: Number(v[0]), v: color(v[1]), i: Number(v[2]) }; }) : []; }
    else { p.kind = s === 'true' || s === 'false' ? 'bool' : 'number'; p.value = p.kind === 'bool' ? s === 'true' : s === null || s === '' ? null : Number(s); p.keys = parseKeys(x, false);
      const lo = tag(x, 'LowerBound'), hi = tag(x, 'UpperBound');
      if (p.kind === 'number' && lo !== '' && hi !== '' && Number(lo) < Number(hi)) p.range = [Number(lo), Number(hi)]; }
    return p;
  }

  function effect(rd, id) {
    const f = rd.get(id).x, cid = ref(f, 'Component'), c = rd.get(cid);
    const audio = tag(f, 'MediaType') === AUDIO || c.tag === 'AudioFilterComponent';
    const list = refs(c.x, 'Param').map((q, i) => param(rd.get(q), i));
    const layout = /"channellabel":\d+/g, al = tag(c.x, 'AudioChannelLayout');
    return {
      matchName: decode(tag(f, 'FilterMatchName') || tag(c.x, 'MatchName')), name: decode(tag(c.x, 'DisplayName')), audio,
      intrinsic: tag(c.x, 'Intrinsic') === 'true', bypass: tag(c.x, 'Bypass') === 'true',
      timing: { 0: 'scale', 1: 'in', 2: 'out' }[tag(f, 'Type')] || 'in', a: Number(tag(f, 'AnchorInPoint') || 0), b: Number(tag(f, 'AnchorOutPoint') || 0),
      mask: /<SubComponent [^>]*ObjectRef=/.test(c.x), channels: audio && al ? (al.match(layout) || []).length : 0, params: list,
    };
  }

  function limits(fx, neutral) {
    const out = new Set();
    for (const e of fx) {
      if (GRAPHIC.has(e.matchName)) { out.add('text or shape layers'); continue; }
      if (e.mask) out.add('masks');
      if (e.bypass) out.add('a disabled effect');
      for (const p of e.params) {
        if (p.kind === 'binary' && (p.keyed || !neutral(e.matchName, p))) out.add(e.matchName === 'AE.ADBE Lumetri' ? 'Lumetri curves, LUTs or looks' : 'custom data in ' + (e.name || e.matchName));
        if (p.kind === 'color' && p.keys && p.keys.length > 1) out.add('animated colors');
      }
    }
    return [...out];
  }

  function detail(rd, itemId) {
    const it = rd.get(itemId);
    return refs(it.x, 'FilterPreset').map(id => effect(rd, id));
  }

  function* walkPresets(text, neutral) {
    const rd = reader(text), seen = new Set();
    let rootId = null;
    for (const [id, o] of rd.map) if (o.tag === 'Tree') { rootId = ref(rd.get(id).x, 'RootBin'); break; }
    if (!rootId) throw new Error('The preset file has no preset list.');
    const walk = function* (id, path) {
      if (seen.has(id)) return;
      seen.add(id);
      for (const c of refs(rd.get(id).x, 'Item')) {
        const n = rd.get(c);
        if (!n) continue;
        const name = decode(tag(n.x, 'Name'));
        if (n.tag === 'BinTreeItem') { yield* walk(c, path.concat(name)); continue; }
        const d = ref(n.x, 'Data');
        if (!d || !rd.map.has(d) || rd.map.get(d).tag !== 'FilterPresetItem') continue;
        let fx, error = null;
        try { fx = detail(rd, d); } catch (e) { fx = []; error = e.message; }
        yield {
          fx,
          item: d, uid: tag(n.x, 'MZ.EffectPresets.PresetUID') || null, name, path,
          effects: [...new Set(fx.map(e => e.matchName))], names: [...new Set(fx.map(e => e.name || e.matchName))],
          needs: fx.filter(e => !e.intrinsic).map(e => [e.audio ? 'a' : 'v', e.audio ? e.name : e.matchName, e.name || e.matchName]),
          video: fx.some(e => !e.audio), audio: fx.some(e => e.audio),
          animated: fx.some(e => e.params.some(p => p.keys && p.keys.length > 1)), limits: error ? ['damaged data'] : limits(fx, neutral),
        };
      }
    };
    yield* walk(rootId, []);
  }

  function index(text, neutral) { return [...walkPresets(text, neutral)].map(p => { delete p.fx; return p; }); }

  return { decode, reader, detail, index, walk: walkPresets, limits, AUDIO, GRAPHIC };
});
