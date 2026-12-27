import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';

const [, , mode, core, packages, out] = process.argv;
const local = path.join(process.env.LOCALAPPDATA, 'Orsted'), extensions = path.join(process.env.APPDATA, 'Adobe/CEP/extensions');
let passed = 0, total = 0, count = 0, buffer = '', state = null;
const list = JSON.parse(fs.readFileSync(path.join(packages, 'manifest.json'), 'utf8')).tools, newest = Object.fromEntries(list.map(t => [t.id, t.releases[0]])), ids = list.map(t => t.id);
const waiting = new Map();
const check = (name, ok, info) => { total++; if (ok) passed++; console.log((ok ? 'ok    ' : 'FAIL  ') + name + (info === undefined ? '' : '  ' + JSON.stringify(info).slice(0, 700))); };
const p = spawn(core, [packages], { stdio: ['pipe', 'pipe', 'inherit'] });
p.stdout.setEncoding('utf8');
p.stdout.on('data', d => { buffer += d; const l = buffer.split('\n'); buffer = l.pop(); for (const x of l) { let m; try { m = JSON.parse(x); } catch (e) { continue; } if (m.state) state = m.state; if (m.id && waiting.has(m.id)) { waiting.get(m.id)(m); waiting.delete(m.id); } } });
const ask = (op, more = {}) => new Promise(r => { const id = ++count; waiting.set(id, r); p.stdin.write(JSON.stringify({ id, op, ...more }) + '\n'); });
const versions = () => Object.fromEntries((state ? state.tools : []).map(t => [t.id, t.installed]));
const bundle = n => { const f = path.join(extensions, n, 'CSXS/manifest.xml'); return fs.existsSync(f) ? /ExtensionBundleVersion="([^"]+)"/.exec(fs.readFileSync(f, 'utf8'))[1] : ''; };
const USER = { 'Quick Search/settings.json': '{"rows":7,"position":"pointer"}', 'Quick Search/aliases.json': '[]', 'Downloader/settings.json': '{"limit":3}', 'Tracker/prefs.json': '{"smooth":20}' };
const kept = () => Object.entries(USER).filter(([f, v]) => { try { return fs.readFileSync(path.join(local, f), 'utf8') !== v; } catch (e) { return true; } }).map(x => x[0]);
const unzip = f => { const to = f + '-open'; fs.rmSync(to, { recursive: true, force: true }); fs.mkdirSync(to); spawnSync('C:\\Windows\\System32\\tar.exe', ['-xf', f, '-C', to]); return to; };
const time = async (name, f) => { const t = Date.now(), r = await f(); console.log('time  ' + name + ': ' + ((Date.now() - t) / 1000).toFixed(1) + ' s'); return r; };

await ask('set', { tool: 'autoCheck', value: false });
if (mode === 'remove') {
  for (const t of state.tools.filter(t => t.installed)) { const r = await ask('uninstall', { tool: t.id, keepData: false }); check('removes ' + t.id, !r.error, r.error); }
} else if (mode === 'old') {
  for (const tool of ids) { const r = await time('install ' + tool, () => ask('install', { tool })); check('installs the earlier ' + tool, !r.error, r.error); }
  for (const [f, v] of Object.entries(USER)) { fs.mkdirSync(path.dirname(path.join(local, f)), { recursive: true }); fs.writeFileSync(path.join(local, f), v); }
  console.log(JSON.stringify(versions()));
} else {
  const was = versions();
  const old = ids.filter(id => was[id] && was[id] !== newest[id].version);
  check('finds the earlier tools and offers only what is newer', state.tools.length === ids.length && state.tools.every(t => t.update === old.includes(t.id)), was);
  const first = path.join(out, 'before.zip'), a = await time('diagnostics with the earlier tools', () => ask('report', { path: first }));
  const before = a.error ? '' : fs.readFileSync(path.join(unzip(first), 'checks.txt'), 'utf8');
  check('the export also checks the earlier versions', !a.error && ids.filter(id => was[id]).every(id => before.includes(list.find(t => t.id === id).name + ' ' + was[id] + ': ')), before.slice(0, 300));
  const u = await time('update all', () => ask('updateAll'));
  check('updates them all', !u.error && old.every(id => versions()[id] === newest[id].version), [versions(), u.error]);
  check('and leaves the others alone', ids.filter(id => !old.includes(id)).every(id => versions()[id] === was[id]));
  for (const tool of ids.filter(id => !was[id])) { const r = await time('install ' + tool, () => ask('install', { tool })); check('installs ' + tool + ', which was not there', !r.error, r.error); }
  check('settings are kept', kept().length === 0, kept());
  check('Premiere sees the new versions', list.every(t => bundle(t.extensionId) === t.releases[0].bundleVersion));
  for (const tool of old) {
    let r = await time('go back, ' + tool, () => ask('rollback', { tool }));
    check('goes back to the earlier ' + tool, !r.error && versions()[tool] === was[tool], [versions()[tool], r.error]);
    r = await time('update again, ' + tool, () => ask('install', { tool }));
    check('and updates again', !r.error && versions()[tool] !== was[tool], [versions()[tool], r.error]);
  }
  check('settings are still kept', kept().length === 0, kept());
  const second = path.join(out, 'Orsted diagnostics.zip'), b = await time('diagnostics', () => ask('report', { path: second })), dir = b.error ? '' : unzip(second);
  const checks = dir ? fs.readFileSync(path.join(dir, 'checks.txt'), 'utf8') : '';
  const line = id => list.find(t => t.id === id).name + ' ' + newest[id].version + ': ';
  check('the quick check passes for every tool', ids.every(id => checks.includes(line(id) + 'passed') || checks.includes(line(id) + 'files are complete')) && (!newest.tracker || /preview received/.test(checks)), checks);
  const place = path.join(local, 'Tracker/engine/hosted_cursor/server.py'), whole = fs.readFileSync(place);
  fs.writeFileSync(place, 'raise SystemExit(3)\n');
  const third = path.join(out, 'broken.zip'), x = await time('diagnostics with a broken Tracker', () => ask('report', { path: third }));
  const bad = x.error ? '' : fs.readFileSync(path.join(unzip(third), 'checks.txt'), 'utf8');
  check('the export works while a tool is broken, and says so', !x.error && bad.includes(line('tracker') + 'failed'), bad);
  fs.writeFileSync(place, whole);
  for (const [f] of Object.entries(USER)) fs.rmSync(path.join(local, f), { force: true });
}
p.stdin.end();
await new Promise(r => p.on('exit', r));
console.log(`${passed}/${total}`);
process.exit(passed === total ? 0 : 1);
