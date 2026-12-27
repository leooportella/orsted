import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';

const [, , client, home, folder] = process.argv, require = createRequire(import.meta.url);
const wait = ms => new Promise(r => setTimeout(r, ms)), TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'orsted panel é 日本 '));
let passed = 0, total = 0;
const say = s => console.log(s);
const check = (name, ok, info) => { total++; if (ok) passed++; say((ok ? 'ok    ' : 'FAIL  ') + name + (info === undefined ? '' : '  ' + (typeof info === 'string' ? info : JSON.stringify(info)))); };
const race = (p, ms) => { let t; return Promise.race([p, new Promise((_, r) => { t = setTimeout(() => r(Object.assign(new Error('HANG after ' + ms / 1000 + ' s'), { id: 'HANG' })), ms); })]).finally(() => clearTimeout(t)); };

function panel(at, limits) {
  const kids = [], real = require('child_process');
  const cp = { spawn: (f, l, o) => { const c = real.spawn(f, l, { ...o, env: { ...o.env, ...(process.env.HC_DEVICE ? { HC_DEVICE: process.env.HC_DEVICE } : {}) } }); kids.push(c); return c; } };
  const env = Object.assign({}, process.env, { HC_HOME: at, ORSTED_HANG_SECONDS: '5' }, limits ? { ORSTED_TRACKER_LIMITS: JSON.stringify(limits) } : {});
  const p = Object.create(process, { env: { value: env } });
  const w = { console, setTimeout, clearTimeout, fetch, URL, Buffer, AbortController, process: p, require: n => n === 'child_process' ? cp : require(n), window: { addEventListener() {} } };
  const files = ['platform.js', 'log.js', 'engine.js'].map(f => fs.readFileSync(path.join(client, f), 'utf8')).join('\n');
  const E = vm.runInContext(files + '\nLog.open(Engine.home, "panel", "test");Engine', vm.createContext(w));
  const steps = [];
  return {
    E, kids, steps,
    open: (file, ms = 300000) => race(E.open({ path: file, srcIn: 0.2, fps: 60, frames: 60 }, s => steps.push(s)), ms),
    alive: () => kids.filter(k => k.exitCode === null && k.signalCode === null).length,
    log: () => { try { return fs.readFileSync(path.join(at, 'logs/engine.log'), 'utf8'); } catch (e) { return ''; } },
  };
}

const copy = (a, b) => { fs.mkdirSync(b, { recursive: true }); for (const e of fs.readdirSync(a, { withFileTypes: true })) if (e.name !== '__pycache__') e.isDirectory() ? copy(path.join(a, e.name), path.join(b, e.name)) : fs.copyFileSync(path.join(a, e.name), path.join(b, e.name)); };

function broken(name, change) {
  const at = path.join(TMP, name);
  fs.mkdirSync(at, { recursive: true });
  copy(path.join(home, 'engine'), path.join(at, 'engine'));
  for (const d of ['venv', 'models']) fs.symlinkSync(path.join(home, d), path.join(at, d), 'junction');
  if (change) change(path.join(at, 'engine/hosted_cursor'), path.join(at, 'engine'));
  return at;
}
const edit = (f, a, b) => { const s = fs.readFileSync(f, 'utf8'); if (!s.includes(a)) throw new Error('not found in ' + f + ': ' + a); fs.writeFileSync(f, s.replace(a, b)); };
const refused = async (name, p, file, want, ms = 60000) => { const t = Date.now(); let e = null; try { await p.open(file, ms); } catch (x) { e = x; } check(name, !!e && e.id === want, e ? `${e.id} in ${((Date.now() - t) / 1000).toFixed(1)} s: ${e.message}` : 'it opened'); return e; };

const good = fs.readdirSync(folder).filter(f => /\.(mp4|mov)$/i.test(f) && !/^broken/.test(f)).sort((a, b) => /-60\./.test(b) - /-60\./.test(a)), first = path.join(folder, good[0]);

async function preview(p, file, full) {
  const t = Date.now(), s = () => ((Date.now() - t) / 1000).toFixed(1) + ' s';
  const o = await p.open(file), at = s();
  const r = await race(fetch(p.E.frameURL(o.sid, 0)), 60000), b = Buffer.from(await r.arrayBuffer());
  if (r.status !== 200 || b[0] !== 0xff || b[1] !== 0xd8) throw new Error('no preview: ' + r.status + ' ' + b.length);
  const seen = s();
  let st = await p.E.call('status', { sid: o.sid });
  if (full) for (const end = Date.now() + 600000; Date.now() < end && st.stage !== 'ready' && st.stage !== 'error'; await wait(300)) st = await p.E.call('status', { sid: o.sid });
  if (st.stage === 'error') throw new Error(st.errorId + ' ' + st.error);
  return { size: o.width + 'x' + o.height, codec: o.codec, fps: Math.round(o.mediaFps * 100) / 100, opened: at, preview: seen, ...(full ? { ready: st.stage, total: s() } : {}) };
}

const slow = panel(broken('busy', h => edit(path.join(h, 'tracker.py'), 'import threading\n', 'import dataclasses as _d, time as _t\nwhile True:\n    _d.make_dataclass("X", [(f"a{_j}", int) for _j in range(12)], order=True)\n    if _t.perf_counter() - globals().setdefault("_z", _t.perf_counter()) > 12: break\nimport threading\n')));
check('an engine that is slow, but working, is not disturbed', await slow.open(first).then(o => !!o.sid, e => { say(slow.log().slice(-3000)); return false; }));
check('and its log says where it was', /open\.slow step="libraries"/.test(slow.log()));
slow.E.stop();
const main = panel(home);
await race(main.E.start(), 120000);
main.E.call('warm').catch(() => {});
for (const f of good) {
  let info, ok = true;
  try { info = await preview(main, path.join(folder, f), f === good[0]); } catch (e) { ok = false; info = (e.id || '') + ' ' + e.message; }
  check('opens ' + f + ' and gets its first frame', ok, info);
  if (!ok && /HANG|TIMEOUT|DISCONNECTED/.test(info)) { say(main.log().slice(-6000)); main.E.stop(); }
}
check('says what it is doing', main.steps.includes('start') && main.steps.includes('open'), [...new Set(main.steps)]);
await refused('a damaged file is explained', main, path.join(folder, 'broken.mp4'), 'TRACKER_MEDIA_OPEN_FAILED');
await refused('a missing file is explained', main, path.join(folder, 'nothing here.mp4'), 'TRACKER_MEDIA_OFFLINE');
check('and the next clip still opens', !!(await preview(main, first)));

const bytes = async (o, i) => { let s; do { await wait(150); s = await main.E.call('status', { sid: o.sid }); } while (s.ready <= i && s.stage !== 'error'); return Buffer.from(await (await fetch(main.E.frameURL(o.sid, i))).arrayBuffer()); };
const plain = await main.open(first), three = [await bytes(plain, 0), await bytes(plain, 7), await bytes(plain, 58)];
const deep = await race(main.E.open({ path: first, srcIn: 1000.2, offset: 1000, key: 'nest:a:1', fps: 60, frames: 60 }), 300000);
check('a rendered nest that starts later in its sequence gives the same frames', (await bytes(deep, 0)).equals(three[0]) && (await bytes(deep, 7)).equals(three[1]) && (await bytes(deep, 58)).equals(three[2]) && !three[0].equals(three[1]));

setTimeout(() => main.kids[main.kids.length - 1].kill(), 0);
await refused('an engine that dies while opening is reported', main, first, 'TRACKER_IPC_DISCONNECTED');
check('Try Again starts it again', !!(await preview(main, first)));
const pending = main.open(first).then(() => null, e => e);
main.E.cancel();
check('Cancel ends the opening', ((await pending) || {}).id === 'TRACKER_CANCELED');
await wait(1500);
check('and leaves no engine behind', main.alive() === 0, main.alive());
check('and the clip opens again', !!(await preview(main, first)));

const own = broken('outline'), drawn = panel(own), F = 40;
const ready = async sid => { let s; do { await wait(200); s = await drawn.E.call('status', { sid }); } while (!['ready', 'error'].includes(s.stage) || (s.job && s.job.state === 'running')); return s; };
const target = f => { const i = f + 12, W = 1060, t = (i * 30 + W) % (2 * W); return [110 + Math.abs(t - W), 360 + 20 * Math.sin(i / 15)]; };
const off = (m, f) => { const c = m && m.contours[1] || []; if (c.length < 8) return Infinity; const e = k => c.map(q => q[k] * [1280, 720][k]), a = k => (Math.min(...e(k)) + Math.max(...e(k))) / 2, [x, y] = target(f); return Math.round(Math.hypot(a(0) - x, a(1) - y)); };
const again = async () => { const o = await drawn.open(path.join(folder, 'fast.mp4')); await ready(o.sid); return o.sid; };
let sid = await again();
const far = [];
for (const f of [F, 14, 45, 33]) { await drawn.E.call('reset', { sid }); const [x, y] = target(f); far.push(off(await drawn.E.call('mark', { sid, frame: f, x: x / 1280, y: y / 720 }), f)); }
check('the outline is the one of the picture, also after jumping, with a fast target', Math.max(...far) < 12, far);
await drawn.E.call('reset', { sid });
await drawn.E.call('mark', { sid, frame: F, x: target(F)[0] / 1280, y: target(F)[1] / 720 });
await drawn.E.call('track', { sid });
const tracked = await ready(sid);
await drawn.E.call('close', { sid });
const saved = path.join(own, 'tracks', (fs.existsSync(path.join(own, 'tracks')) ? fs.readdirSync(path.join(own, 'tracks')) : ['none'])[0]);
check('and the path is saved', tracked.tracked && fs.existsSync(saved));
const sizes = fs.existsSync(saved) && JSON.parse(fs.readFileSync(saved, 'utf8')).distance;
check('with the size of the target, which did not change', !!sizes && sizes.length === 60 && Math.max(...sizes) / Math.min(...sizes) < 1.25, sizes && [Math.min(...sizes), Math.max(...sizes)]);
if (fs.existsSync(saved)) {
  const d = JSON.parse(fs.readFileSync(saved, 'utf8'));
  d.version = 1; d.marks[0].contours = d.marks[0].contours.map(c => c.map(q => [q[0] + .1, q[1]]));
  fs.writeFileSync(saved, JSON.stringify(d));
  sid = await again();
  const s = await drawn.E.call('status', { sid });
  check('its size is read again', ((await drawn.E.call('distance', { sid })).size || []).length === 60);
  check('a path saved by an earlier version gets the right outline', s.restored && off(s.marks[0], F) < 12, off(s.marks[0], F));
}
drawn.E.stop();
main.E.stop();
await wait(1500);
check('closing the panel ends the engine', main.alive() === 0);

let p = panel(broken('decoder', (h, root) => { fs.mkdirSync(path.join(root, 'av')); fs.writeFileSync(path.join(root, 'av/__init__.py'), 'raise ImportError("DLL load failed while importing _core: The specified module could not be found.", name="av")\n'); }));
await refused('a decoder that does not load is reported', p, first, 'TRACKER_DECODER_LOAD_FAILED');
check('with the reason in the log', /DLL load failed/.test(p.log()));
p.E.stop();
p = panel(broken('start', h => fs.writeFileSync(path.join(h, 'server.py'), 'raise SystemExit(3)\n')));
await refused('an engine that does not start is reported', p, first, 'TRACKER_RUNTIME_START_FAILED');
p = panel(broken('slow', h => fs.writeFileSync(path.join(h, 'server.py'), 'import time\ntime.sleep(600)\n')), { start: 4 });
await refused('an engine that never answers is reported', p, first, 'TRACKER_RUNTIME_START_TIMEOUT');
await wait(1500);
check('and stopped', p.alive() === 0);
p = panel(broken('frame', h => edit(path.join(h, 'media.py'), '            opened()\n', '            opened()\n            __import__("time").sleep(600)\n')), { probe: 8 });
await refused('a first frame that never comes is reported', p, first, 'TRACKER_FIRST_FRAME_TIMEOUT', 180000);
check('with the place where it stopped', /open\.slow step="probe"/.test(p.log()) && /media\.py:\d+ probe/.test(p.log()));
await wait(1500);
check('and stopped', p.alive() === 0);
p = panel(broken('import', h => edit(path.join(h, 'tracker.py'), 'import threading\n', 'import time as _t\n_t.sleep(600)\nimport threading\n')), { libraries: 8 });
await refused('libraries that never load are reported', p, first, 'TRACKER_LIBRARY_LOAD_TIMEOUT', 180000);
const notes = fs.readFileSync(path.join(home, 'logs/panel.log'), 'utf8') + main.log().split('\n').filter(l => /^\d{4}-/.test(l)).join('\n');
check('the logs have no names of files or folders', !notes.includes(folder) && !good.some(f => notes.includes(f)));

say(`${passed}/${total}`);
fs.rmSync(TMP, { recursive: true, force: true });
process.exit(passed === total ? 0 : 1);
