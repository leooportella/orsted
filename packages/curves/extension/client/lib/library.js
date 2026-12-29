'use strict';
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const Disk = require('./disk.js'), Easing = require('./easing.js');
const MOST = 2000, SIZE = 4 * 1024 * 1024;
const WORD = { in: 'In', out: 'Out', inOut: 'In-Out' }, NAME = { sine: 'Sine', quad: 'Quad', cubic: 'Cubic', quart: 'Quart', quint: 'Quint', expo: 'Expo', circ: 'Circ', back: 'Back', elastic: 'Elastic', bounce: 'Bounce' };
const FACTORY = [{ id: 'f:linear', name: 'Linear', folder: 'Orsted', curve: Easing.linear(), fixed: true }];
for (const f of Object.keys(NAME)) for (const m of Easing.MODES) FACTORY.push({ id: 'f:' + f + '-' + (m === 'inOut' ? 'in-out' : m), name: NAME[f] + ' ' + WORD[m], folder: 'Orsted', curve: Easing.named(f, m, Easing.PARAMS[f] ? Easing.params(f) : undefined), fixed: true });
const SHORT = ['f:cubic-out', 'f:cubic-in-out', 'f:expo-out', 'f:back-out'];
const SETTINGS = { quickSearch: true, precision: 'auto', curve: null, speed: false };
const RULES = { quickSearch: v => typeof v === 'boolean', speed: v => typeof v === 'boolean', precision: v => ['auto', 'fine', 'frame'].includes(v), curve: v => { if (v === null) return true; try { Easing.check(v.curve); return typeof v.name === 'string' && v.name.length <= 80; } catch (e) { return false; } } };
const fold = s => String(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const clean = (s, n) => String(s === undefined || s === null ? '' : s).replace(/[\u0000-\u001f\u007f\u2028\u2029]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n);

function create(home) {
  const file = path.join(home, 'library.json'), prefs = path.join(home, 'settings.json');
  let data = null, stamp = null;
  const id = () => 'u:' + crypto.randomBytes(6).toString('hex');
  const sound = v => !!v && v.v === 1 && Array.isArray(v.items) && Array.isArray(v.favorites) && !!v.aliases && typeof v.aliases === 'object';

  function read() {
    let s = 'none';
    try { const q = fs.statSync(file); s = q.size + ':' + q.mtimeMs + ':' + q.ino; } catch (e) {}
    if (data && s === stamp) return data;
    const v = Disk.load(file, sound, { v: 1, items: [], favorites: [], aliases: {} }), items = [], seen = new Set(), known = new Set(FACTORY.map(f => f.id));
    for (const q of v.items.slice(0, MOST)) try { if (!/^u:[0-9a-f]{12}$/.test(q.id) || seen.has(q.id)) continue; items.push({ id: q.id, name: clean(q.name, 60) || 'Curve', folder: clean(q.folder, 40), curve: Easing.check(q.curve) }); seen.add(q.id); known.add(q.id); } catch (e) {}
    const aliases = {}, used = new Set();
    for (const k of Object.keys(v.aliases)) { const a = clean(v.aliases[k], 24), f = fold(a); if (known.has(k) && f && !used.has(f)) { aliases[k] = a; used.add(f); } }
    data = { v: 1, items, favorites: [...new Set(v.favorites)].filter(f => known.has(f)), aliases }; stamp = s;
    return data;
  }

  function change(f) {
    data = null;
    const d = JSON.parse(JSON.stringify(read())), r = f(d);
    Disk.keep(file, d);
    data = null;
    return r;
  }

  const list = () => { const d = read(), more = q => Object.assign({}, q, { favorite: d.favorites.includes(q.id), alias: d.aliases[q.id] || '' }); return d.items.map(more).concat(FACTORY.map(more)); };
  const get = q => list().find(x => x.id === q) || null;
  function strip() {
    const l = list(), own = l.filter(q => !q.fixed), first = own.filter(q => q.favorite).concat(own.filter(q => !q.favorite)).slice(0, 60), by = new Map(l.map(q => [q.id, q]));
    return { own: first, presets: [...new Set(read().favorites.filter(f => by.get(f) && by.get(f).fixed).concat(SHORT))].map(f => by.get(f)) };
  }
  function free(d, name, own) { const used = new Set(d.items.filter(q => q.id !== own).map(q => fold(q.name)).concat(FACTORY.map(q => fold(q.name)))); if (!used.has(fold(name))) return name; for (let n = 2; ; n++) if (!used.has(fold(name + ' ' + n))) return name + ' ' + n; }
  function claim(d, key, text) {
    const a = clean(text, 24), f = fold(a);
    if (!a) { delete d.aliases[key]; return; }
    if (!f) throw new Error('Use at least one letter or number in the alias.');
    for (const k of Object.keys(d.aliases)) if (k !== key && fold(d.aliases[k]) === f) { const o = FACTORY.concat(d.items).find(q => q.id === k); throw new Error('“' + a + '” is already the alias of “' + (o ? o.name : 'another curve') + '”.'); }
    d.aliases[key] = a;
  }

  function incoming(text) {
    if (typeof text !== 'string' || text.length > SIZE) throw new Error('This file is too large.');
    let v;
    try { v = JSON.parse(text); } catch (e) { throw new Error('This file is not an Orsted Curves library.'); }
    if (!v || v.orsted !== 'curves' || v.v !== 1 || !Array.isArray(v.curves)) throw new Error('This file is not an Orsted Curves library.');
    if (v.curves.length > MOST) throw new Error('This file has more than ' + MOST + ' curves.');
    return v.curves;
  }

  return {
    home, file, FACTORY, list, get, strip, read, fold,
    add(name, curve, folder) { return change(d => { if (d.items.length >= MOST) throw new Error('The library is full.'); const q = { id: id(), name: free(d, clean(name, 60) || 'Curve'), folder: clean(folder, 40), curve: Easing.check(curve) }; d.items.unshift(q); return q; }); },
    edit(key, o) { return change(d => { const q = d.items.find(x => x.id === key); if (o.alias !== undefined) { if (!q && !FACTORY.some(x => x.id === key)) throw new Error('This curve is no longer in the library.'); claim(d, key, o.alias); } if (q) { if (o.name !== undefined) { const n = clean(o.name, 60); if (!n) throw new Error('Type a name.'); q.name = free(d, n, key); } if (o.folder !== undefined) q.folder = clean(o.folder, 40); if (o.curve) q.curve = Easing.check(o.curve); } }); },
    remove(key) { change(d => { d.items = d.items.filter(q => q.id !== key); d.favorites = d.favorites.filter(f => f !== key); delete d.aliases[key]; }); },
    star(key) { return change(d => { const on = d.favorites.includes(key); if (!on && !FACTORY.concat(d.items).some(q => q.id === key)) return false; d.favorites = on ? d.favorites.filter(f => f !== key) : d.favorites.concat(key); return !on; }); },
    export(ids) { const l = read().items.filter(q => !ids || ids.includes(q.id)); return JSON.stringify({ orsted: 'curves', v: 1, curves: l.map(q => ({ name: q.name, folder: q.folder, curve: q.curve })) }, null, 1) + '\n'; },
    import(text) {
      const l = incoming(text);
      return change(d => {
        const have = new Set(d.items.map(q => fold(q.name) + JSON.stringify(q.curve))), r = { added: 0, same: 0, bad: 0 };
        for (const q of l) {
          let c;
          try { if (!q || typeof q.name !== 'string') throw 0; c = Easing.check(q.curve); } catch (e) { r.bad++; continue; }
          const n = clean(q.name, 60) || 'Curve', k = fold(n) + JSON.stringify(c);
          if (have.has(k)) { r.same++; continue; }
          if (d.items.length >= MOST) { r.bad++; continue; }
          have.add(k); d.items.push({ id: id(), name: free(d, n), folder: clean(q.folder, 40), curve: c }); r.added++;
        }
        return r;
      });
    },
    settings() { const v = Disk.load(prefs, x => !!x && typeof x === 'object' && !Array.isArray(x), {}), o = Object.assign({}, SETTINGS); for (const k of Object.keys(RULES)) if (k in v && RULES[k](v[k])) o[k] = v[k]; return o; },
    set(p) { const o = Object.assign(this.settings()); for (const k of Object.keys(p)) if (RULES[k] && RULES[k](p[k])) o[k] = p[k]; Disk.save(prefs, o); return o; },
  };
}

module.exports = { create, FACTORY, fold, clean };
