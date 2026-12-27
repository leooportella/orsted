(function (root, factory) {
  if (typeof window === 'undefined') module.exports = factory();
  else root.Links = factory();
})(this, () => {
  const fold = s => String(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

  function finder(items) {
    const ids = new Map(items.map(i => [i.id, i])), group = k => { const m = new Map(); for (const i of items) if (i[k]) m.set(i[k], m.has(i[k]) ? null : i); return m; };
    const uids = group('uid'), hashes = group('hash');
    return r => {
      const here = ids.get(r.id), byUid = r.uid ? uids.get(r.uid) : null;
      if (here && (!r.uid || here.uid === r.uid || !byUid)) return here;
      return byUid || (r.hash ? hashes.get(r.hash) : null) || null;
    };
  }

  const record = i => { const r = { id: i.id, name: i.name }; if (i.uid) r.uid = i.uid; if (i.hash) r.hash = i.hash; return r; };

  function repair(aliases, items, sources) {
    const find = finder(items);
    return aliases.map(a => {
      const i = find(a);
      if (i) return Object.assign({ alias: a.alias }, record(i));
      if (!sources) return a;
      return Object.assign({}, a, { missing: true });
    });
  }

  function assign(aliases, alias, item, was) {
    const key = fold(alias), old = was === undefined ? null : fold(was);
    const rest = aliases.filter(a => fold(a.alias) !== key && a.id !== item.id && (old === null || fold(a.alias) !== old));
    return key ? rest.concat(Object.assign({ alias: String(alias).trim() }, item.missing ? item : record(item))) : rest;
  }

  function rename(usage, known, items) {
    const find = finder(items), here = new Set(items.map(i => i.id)), moved = new Map();
    for (const id of new Set(usage.recent.concat(usage.favorites, Object.keys(usage.count || {})))) { if (here.has(id) || !known[id]) continue; const i = find(Object.assign({ id }, known[id])); if (i) moved.set(id, i.id); }
    if (!moved.size) return null;
    const fix = l => [...new Set(l.map(i => moved.get(i) || i))], count = {};
    for (const [k, v] of Object.entries(usage.count || {})) { const n = moved.get(k) || k; count[n] = (count[n] || 0) + v; }
    return { recent: fix(usage.recent), favorites: fix(usage.favorites), count };
  }

  return { fold, finder, record, repair, assign, rename };
});
