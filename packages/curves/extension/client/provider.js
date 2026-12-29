'use strict';
const path = require('path');
const Core = require('./lib/core.js'), Bridge = require('./lib/bridge.js'), Library = require('./lib/library.js');
const API = 1;

function create({ evalScript, home, log }) {
  const core = Core.create({ call: Bridge.create({ evalScript, root: path.join(__dirname, '..'), log }), home, log }), row = q => ({ id: 'curve:' + q.id, name: q.name, alias: q.alias, favorite: q.favorite }), key = id => String(id).replace(/^curve:/, '');
  return {
    api: API, home,
    enabled: () => core.library.settings().quickSearch,
    items: () => core.library.list().map(row),
    async look() {
      const s = await core.look();
      if (s.code !== 'READY') return { ready: false, code: s.code, text: s.text };
      const groups = new Map(), targets = [];
      for (const q of s.options) { const k = q.a.t + '-' + q.b.t; if (!groups.has(k)) groups.set(k, []); groups.get(k).push(q); }
      if (s.options.length > 1) { for (const l of groups.values()) if (l.length > 1) targets.push({ name: l.map(q => q.name).join(' + '), ids: l.map(q => q.id) }); for (const q of s.options) targets.push({ name: q.name, ids: [q.id] }); }
      return { ready: true, token: s.token, targets: targets.slice(0, 12), one: s.options.length === 1 ? [s.options[0].id] : null };
    },
    async apply(id, ids, token) {
      const q = core.library.get(key(id));
      if (!q) throw new Error('This curve is no longer in the library.');
      return core.apply({ curve: q.curve, name: q.name, ids, token });
    },
    star: id => core.library.star(key(id)),
    alias: (id, text) => core.library.edit(key(id), { alias: text }),
    name: id => { const q = core.library.get(key(id)); return q ? q.name : null; },
  };
}

module.exports = { API, create, Library };
