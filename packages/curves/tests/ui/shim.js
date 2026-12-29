window.Shim = (() => {
  const files = new Map(), dirs = new Set(['/']), oops = c => Object.assign(new Error(c), { code: c }), text = u => { const x = new XMLHttpRequest(); x.open('GET', u, false); x.send(); if (x.status !== 200) throw oops('ENOENT'); return x.responseText; };
  const has = f => files.has(f) || dirs.has(f), up = f => f.slice(0, f.lastIndexOf('/')) || '/', open = new Map(); let fd = 3, ino = 1, full = false;
  const put = (f, v) => { if (full) throw oops('ENOSPC'); files.set(f, { v: String(v), at: performance.now(), ino: ino++ }); };
  const fs = {
    existsSync: has, mkdirSync(d) { while (!dirs.has(d)) { dirs.add(d); d = up(d); } }, readFileSync(f) { if (files.has(f)) return files.get(f).v; if (f.startsWith('/ext/')) return text(f); throw oops('ENOENT'); },
    writeFileSync(f, v, o) { if (o && o.flag === 'wx' && files.has(f)) throw oops('EEXIST'); put(f, v); }, appendFileSync(f, v) { put(f, (files.has(f) ? files.get(f).v : '') + v); }, renameSync(a, b) { if (!files.has(a)) throw oops('ENOENT'); put(b, files.get(a).v); files.delete(a); }, unlinkSync(f) { if (!files.delete(f)) throw oops('ENOENT'); }, copyFileSync(a, b) { put(b, fs.readFileSync(a)); },
    readdirSync(d) { if (!dirs.has(d)) throw oops('ENOENT'); return [...files.keys()].filter(f => up(f) === d).map(f => f.slice(d.length + 1)); }, statSync(f) { if (!files.has(f)) throw oops('ENOENT'); const q = files.get(f); return { size: q.v.length, mtimeMs: q.at, ino: q.ino }; }, openSync(f) { open.set(++fd, f); put(f, ''); return fd; }, writeSync(n, v) { put(open.get(n), files.get(open.get(n)).v + v); }, fsyncSync() {}, closeSync(n) { open.delete(n); },
  };
  const path = { join: (...l) => l.join('/').split('/').reduce((o, p) => { if (p === '..') o.pop(); else if (p && p !== '.') o.push(p); return o; }, ['']).join('/') || '/', dirname: up, basename: f => f.slice(f.lastIndexOf('/') + 1), extname: f => (/\.[^./]*$/.exec(f) || [''])[0] }; path.posix = path.win32 = path;
  const hex = n => ({ toString: () => Array.from(crypto.getRandomValues(new Uint8Array(n)), b => b.toString(16).padStart(2, '0')).join('') });
  const vm = { createContext: o => o, runInContext: (code, c) => new Function('c', 'code', 'with(c){return eval(code)}')(c, code.replace(/^var ORSTED_CV =/, 'c.ORSTED_CV =')) };
  const core = { fs, path, os: { homedir: () => '/home', tmpdir: () => '/tmp', release: () => 'test', cpus: () => [] }, crypto: { randomBytes: hex }, vm }, made = {};
  window.process = { env: {}, platform: /win/.test(new URLSearchParams(location.search).get('os') || '') ? 'win32' : 'darwin', pid: 7, arch: 'test', versions: {}, kill() {} };
  window.require = n => { if (core[n]) return core[n]; if (!made[n]) { const m = made[n] = { exports: {} }; new Function('require', 'module', 'exports', '__dirname', text(n))(q => require(q.startsWith('.') ? path.join(up(n), q) : q), m, m.exports, up(n)); } return made[n].exports; };
  dirs.add('/tmp'); if (!/alone/.test(location.search)) files.set('/com.orsted.quicksearch/client/curves.js', { v: '', at: 0, ino: 0 });
  const { World } = require('/tests/premiere.js'); World.jsx = '/ext/host/curves.jsx';
  const world = new World({ english: false }); let clip = '', lag = 0;
  document.execCommand = c => { const a = document.activeElement; if (c === 'copy') clip = a.value; else if (c === 'paste') a.value = clip; return true; };
  window.cep = { util: {}, fs: {} };
  window.__adobe_cep__ = { evalScript: (code, f) => setTimeout(() => { let v; try { v = vm.runInContext(code.replace(/^\$\.evalFile\([^;]*;/, ''), world.context); } catch (e) { v = 'EvalScript error.'; console.log('host', e.message); } f(String(v)); }, lag), getSystemPath: k => k === 'extension' ? '/ext' : '/Applications/None.app', getHostEnvironment: () => '{"appVersion":"26.0"}', addEventListener() {}, registerKeyEventsInterest(k) { window.keys = k; }, dispatchEvent() {} };
  return { world, files, fs, clip: v => { if (v !== undefined) clip = v; return clip; }, slow: v => { lag = v; }, disk: v => { full = !v; } };
})();
