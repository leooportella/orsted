const test = require('node:test'), assert = require('node:assert'), fs = require('fs'), os = require('os'), path = require('path'), vm = require('vm'), { EventEmitter } = require('events');
const C = path.join(__dirname, '../extension/client'), XML = /const XML = `([\s\S]*?)`;/.exec(fs.readFileSync(path.join(__dirname, 'unit.js'), 'utf8'))[1].replace(/\\n/g, '\n');
const wait = ms => new Promise(r => setTimeout(r, ms));

async function boot(o = {}) {
  const home = o.home || fs.mkdtempSync(path.join(os.tmpdir(), 'orsted-qs-')), prefs = path.join(home, 'prefs'), store = path.join(home, 'store'), file = path.join(prefs, 'Effect Presets and Custom Items.prfpset');
  fs.mkdirSync(path.join(prefs, 'Mac'), { recursive: true });
  if (!fs.existsSync(file)) fs.writeFileSync(file, o.xml || XML);
  fs.writeFileSync(path.join(prefs, 'Adobe Premiere Pro Prefs'), '<FE.Prefs.Shortcuts.Filename>x.kys</FE.Prefs.Shortcuts.Filename>');
  fs.writeFileSync(path.join(prefs, 'Mac/x.kys'), '<item.0 Version="1"><virtualkey>2147483730</virtualkey><modifier.command>true</modifier.command><modifier.opt>false</modifier.opt><modifier.shift>false</modifier.shift><modifier.ctrl>false</modifier.ctrl><commandname>cmd.clip.speed</commandname></item.0>');
  const clip = id => ({ id, name: id + '.mp4', audio: false, track: 0, locked: false, start: 0, end: 254016000000, inPoint: 0, tb: 4233600000, speed: 1, channels: 0 });
  const H = { home, file, store, clip, calls: [], sel: [clip('one')], delay: 0, out: [], project: '/p.prproj' };
  const answer = { info: () => ({ version: '26.0', prefs, project: H.project }), effects: () => ({ video: ['Invert', 'Test'], videoIds: ['AE.ADBE Invert', 'AE.ADBE Test'], audio: ['Echo'], videoTransitions: ['Wipe'], videoTransitionIds: ['AE.Wipe'], audioTransitions: [] }), selection: () => ({ project: H.project, seqId: 's', clips: H.sel, other: 0 }), undoState: () => ({ label: null }), apply: a => H.fail ? { ok: 0, failed: [{ name: 'one.mp4', error: H.fail }], undo: null } : { ok: a.targets.length, failed: [], undo: a.label }, transition: a => ({ ok: a.targets.length, failed: [], undo: a.name }), undo: () => ({ label: 'x', clips: 1, next: null }) };
  class CSInterface { getSystemPath(k) { return k === 'app' ? '/Applications/None.app' : path.join(C, '..'); } addEventListener(t, f) { H.menu = f; } evalScript(code, cb) { const m = /^ORSTED_QS\.(\w+)\(([\s\S]*)\)$/.exec(code); if (!m) return setTimeout(() => cb('object'), 1); const arg = m[2] ? JSON.parse(m[2]) : undefined; H.calls.push([m[1], arg]); setTimeout(() => cb(JSON.stringify(answer[m[1]](arg))), H.delay); } }
  const kid = Object.assign(new EventEmitter(), { pid: 1, stdin: Object.assign(new EventEmitter(), { write: s => H.out.push(JSON.parse(s)), end() {} }), stdout: Object.assign(new EventEmitter(), { setEncoding() {} }), kill() {} });
  const env = Object.assign({}, process, { env: Object.assign({}, process.env, { ORSTED_QS_HOME: store }), pid: process.pid });
  const w = { console, setTimeout, clearTimeout, setImmediate, Buffer, process: env, CSInterface, CSEvent: class {}, SystemPath: { EXTENSION: 'ext', HOST_APPLICATION: 'app' }, addEventListener() {}, __adobe_cep__: { getHostEnvironment: () => '{"appUILocale":"en_US"}' }, require: n => n === 'child_process' ? { spawn: () => { H.spawned = (H.spawned || 0) + 1; return kid; } } : require(n) };
  w.window = w; vm.createContext(w);
  for (const f of ['platform.js', 'log.js']) vm.runInContext(fs.readFileSync(path.join(__dirname, '../../shared/cep', f), 'utf8'), w, { filename: f });
  for (const f of ['lib/curves.js', 'lib/prfpset.js', 'lib/plan.js', 'lib/links.js', 'host.js', 'store.js', 'catalog.js', 'actions.js', 'service.js']) vm.runInContext(fs.readFileSync(path.join(C, f), 'utf8'), w, { filename: f });
  H.exit = () => kid.emit('exit', 1, null); H.q = w.__service; H.tell = m => kid.stdout.emit('data', JSON.stringify(m) + '\n'); H.applied = () => H.calls.filter(c => c[0] === 'apply' || c[0] === 'transition'); H.last = t => H.out.filter(m => m.t === t).pop();
  for (let i = 0; i < 200 && !H.q.S.fresh; i++) await wait(5);
  return H;
}
const read = (h, f) => JSON.parse(fs.readFileSync(path.join(h.store, f), 'utf8'));
const FADE = 'preset:Tom & Jerry/Fade', INV = 'video:AE.ADBE Invert';

test('indexes once, reads a preset without parsing the file again', async () => {
  const h = await boot(); assert.ok(h.q.S.byId.get(FADE)); fs.renameSync(h.file, h.file + '.x');
  const r = await h.q.run(FADE); assert.equal(r.ok, 1); assert.equal(h.applied()[0][1].targets[0].effects[0].params[0].keys.length, 2); assert.deepEqual(read(h, 'usage.json').recent, [FADE]);
});
test('repeat uses the current selection and only a successful action', async () => {
  const h = await boot(); assert.match((await h.q.again()).text, /Nothing to repeat/);
  await h.q.run(FADE); h.fail = 'no'; assert.match((await h.q.run(INV)).text, /Nothing was applied/); h.fail = null;
  h.sel = [h.clip('two')]; assert.equal((await h.q.again()).ok, 1); const a = h.applied().pop()[1]; assert.equal(a.label, 'Fade'); assert.equal(a.targets[0].id, 'two');
});
test('repeat ignores a double press on the same clips', async () => {
  const h = await boot(); await h.q.run(INV); await wait(650); h.delay = 20; const n = h.applied().length;
  await Promise.all([h.q.again(), h.q.again(), h.q.again()]); await h.q.again(); assert.equal(h.applied().length, n + 1);
  await wait(650); await h.q.again(); assert.equal(h.applied().length, n + 2);
});
test('repeat remembers the transition side', async () => { const h = await boot(); await h.q.run('transition:AE.Wipe', true); h.sel = [h.clip('two')]; await h.q.again(); assert.equal(h.applied()[1][1].atEnd, false); });
test('refuses when the selection changed after opening', async () => {
  const h = await boot(); h.tell({ t: 'open', turn: 1 }); await wait(20); h.sel = [h.clip('other')]; h.tell({ t: 'run', id: INV, turn: 1, at: Date.now() }); await wait(20); await h.q.idle();
  assert.equal(h.applied().length, 0); assert.match(h.last('result').text, /selection changed/i);
  h.tell({ t: 'open', turn: 2 }); await wait(20); h.tell({ t: 'run', id: INV, turn: 2, at: Date.now() }); await wait(20); await h.q.idle(); assert.equal(h.applied().length, 1);
});
test('nothing selected is explained', async () => { const h = await boot(); h.sel = []; assert.match((await h.q.run(INV)).text, /Select one or more/); });
test('success is silent', async () => { const h = await boot(); h.tell({ t: 'run', id: INV }); await wait(20); await h.q.idle(); assert.equal(h.last('result'), undefined); });
test('aliases follow a renamed preset and never point elsewhere', async () => {
  const h = await boot(); h.tell({ t: 'alias', id: FADE, alias: 'fd' }); h.tell({ t: 'favorite', id: FADE }); assert.equal(h.last('config').aliases[0].alias, 'fd');
  fs.writeFileSync(h.file, XML.replace('<Name>Fade</Name>', '<Name>Slow Fade</Name>')); await h.q.refresh(false);
  let a = read(h, 'aliases.json')[0]; assert.equal(a.id, 'preset:Tom & Jerry/Slow Fade'); assert.ok(!a.missing); assert.deepEqual(read(h, 'usage.json').favorites, ['preset:Tom & Jerry/Slow Fade']);
  fs.writeFileSync(h.file, XML.replace('<Name>Fade</Name>', '<Name>Other</Name>').replace('1254016000000,100.', '1254016000000,50.')); await h.q.refresh(false);
  a = read(h, 'aliases.json')[0]; assert.equal(a.missing, true); assert.equal(a.name, 'Slow Fade');
  fs.writeFileSync(h.file, XML.replace('<Name>Fade</Name>', '<Name>Slow Fade</Name>') + '\n'); await h.q.refresh(false); assert.ok(!read(h, 'aliases.json')[0].missing);
});
test('one alias per item, one item per alias, edit and remove', async () => {
  const h = await boot(); for (const [id, alias] of [[FADE, 'x'], [INV, 'x'], [INV, 'inv']]) h.tell({ t: 'alias', id, alias });
  assert.deepEqual(read(h, 'aliases.json').map(a => [a.alias, a.id]), [['inv', INV]]);
  h.tell({ t: 'alias', id: INV, alias: 'iv', was: 'inv' }); assert.equal(read(h, 'aliases.json')[0].alias, 'iv'); h.tell({ t: 'alias', id: INV, alias: '', was: 'iv' }); assert.deepEqual(read(h, 'aliases.json'), []);
});
test('a half-written preset file keeps the previous index', async () => {
  const h = await boot(); fs.writeFileSync(h.file, XML.slice(0, 1500)); await h.q.refresh(false); assert.ok(h.q.S.byId.get(FADE)); assert.match(h.last('config').index.note, /could not be read/); assert.equal((await h.q.run(FADE)).ok, 1);
  fs.writeFileSync(h.file, XML); await h.q.refresh(false); assert.equal(h.last('config').index.note, null);
});
test('the preset file is watched', async () => { const h = await boot(); await wait(500); fs.writeFileSync(h.file, XML.replace('<Name>Fade</Name>', '<Name>Watched</Name>')); for (let i = 0; i < 100 && !h.q.S.byId.get('preset:Tom & Jerry/Watched'); i++) await wait(50); assert.ok(h.q.S.byId.get('preset:Tom & Jerry/Watched')); });
test('settings from 0.1 are kept, bad values are ignored', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'orsted-qs-')); fs.mkdirSync(path.join(home, 'store'));
  fs.writeFileSync(path.join(home, 'store/settings.json'), '{"shortcut":{"code":49,"mods":2304,"label":"⌥⌘Space"},"autoClose":false,"files":[],"rows":900}'); fs.writeFileSync(path.join(home, 'store/usage.json'), JSON.stringify({ recent: [INV], favorites: [FADE] }));
  const h = await boot({ home }), c = h.last('config'); assert.equal(c.settings.shortcut.mods, 2304); assert.equal(c.settings.autoClose, false); assert.equal(c.settings.rows, 5); assert.equal(c.settings.repeatLast.mods, 2560); assert.deepEqual([...c.usage.favorites], [FADE]);
});
test('shortcuts used by Premiere are refused', async () => { const h = await boot(); h.tell({ t: 'shortcut', which: 'repeatLast', code: 15, mods: 256, label: '⌘R' }); assert.match(h.last('shortcut').text, /cmd\.clip\.speed/); assert.equal(h.last('config').settings.repeatLast.mods, 2560); h.tell({ t: 'shortcut', which: 'repeatLast', code: 15, mods: 4096, label: '⌃R' }); assert.equal(h.last('config').settings.repeatLast.mods, 4096); });
test('a second start reuses the index', async () => { const h = await boot(), again = await boot({ home: h.home }); assert.ok(!again.out.some(m => m.t === 'items') || again.q.S.byId.get(FADE)); assert.equal((await again.q.run(FADE)).ok, 1); });
test('opening from the menu right after the window program stops starts only one', async () => { const h = await boot(); h.tell({ t: 'ready' }); assert.equal(h.spawned, 1); h.exit(); h.menu(); h.menu(); await wait(1000); assert.equal(h.spawned, 2); h.tell({ t: 'ready' }); assert.equal(h.out.filter(m => m.t === 'open').length, 1); });
