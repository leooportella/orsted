const Store = (() => {
  const fs = require('fs'), path = require('path');
  const home = process.env.ORSTED_QS_HOME || Platform.support('search'), cache = path.join(home, 'cache');
  const file = n => path.join(home, n);
  const DEFAULTS = { shortcut: Platform.keys.search, repeatLast: Platform.keys.repeat, animations: true, autoClose: true, rows: 5, adaptive: true, position: 'center', files: [] };
  const RULES = {
    animations: v => typeof v === 'boolean', autoClose: v => typeof v === 'boolean', adaptive: v => typeof v === 'boolean', rows: v => Number.isInteger(v) && v >= 3 && v <= 10, position: v => ['center', 'pointer', 'last'].includes(v),
    spot: v => v && isFinite(v.x) && isFinite(v.y), files: v => Array.isArray(v) && v.every(f => typeof f === 'string'), shortcut: v => v && Number.isInteger(v.code) && Number.isInteger(v.mods) && typeof v.label === 'string', repeatLast: v => v === null || RULES.shortcut(v),
  };

  function read(n, d) { try { return JSON.parse(fs.readFileSync(file(n), 'utf8')); } catch (e) { return d; } }
  function write(n, v) { const f = file(n), t = f + '.' + process.pid + '.tmp'; fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(t, typeof v === 'string' || Buffer.isBuffer(v) ? v : JSON.stringify(v)); fs.renameSync(t, f); }
  function keep(n, d) { const f = file(n); try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { if (fs.existsSync(f)) try { fs.copyFileSync(f, f + '.damaged'); } catch (x) {} return d; } }

  const clean = s => { const o = {}; for (const k of Object.keys(s || {})) if (RULES[k] && RULES[k](s[k])) o[k] = s[k]; return o; };
  const settings = () => Object.assign({}, DEFAULTS, clean(keep('settings.json', {})));
  const usage = () => Object.assign({ recent: [], favorites: [], count: {} }, keep('usage.json', {}));
  const aliases = () => { const l = keep('aliases.json', []); return Array.isArray(l) ? l.filter(a => a && a.alias && a.id) : []; };
  return {
    home, cache, file, read, write, settings, usage, aliases, DEFAULTS,
    set(patch) { const s = Object.assign(settings(), clean(patch)); write('settings.json', s); return s; },
    saveUsage(u) { write('usage.json', u); },
    saveAliases(l) { write('aliases.json', l); },
    used(id) {
      const u = usage();
      u.recent = [id].concat(u.recent.filter(r => r !== id)).slice(0, 40);
      for (const k of Object.keys(u.count)) { u.count[k] = Math.round(u.count[k] * 995) / 1000; if (u.count[k] < 0.05) delete u.count[k]; }
      u.count[id] = (u.count[id] || 0) + 1;
      write('usage.json', u);
    },
    star(id) { const u = usage(); u.favorites = u.favorites.includes(id) ? u.favorites.filter(f => f !== id) : u.favorites.concat(id); write('usage.json', u); },
    clear(k) { const u = usage(); if (k === 'favorites') u.favorites = []; else { u.recent = []; u.count = {}; } write('usage.json', u); },
  };
})();
