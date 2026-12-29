'use strict';
const test = require('node:test'), assert = require('node:assert'), path = require('path'), fs = require('fs'), os = require('os'), { spawnSync } = require('child_process');
const { World } = require('./premiere.js');
const ROOT = process.env.ORSTED_CURVES || path.join(__dirname, '../extension'), Core = require(path.join(ROOT, 'client/lib/core.js')), Easing = require(path.join(ROOT, 'client/lib/easing.js'));
const OUT = Easing.named('cubic', 'out'), EXPO = Easing.named('expo', 'out'), LINEAR = Easing.linear();
const temp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'orsted curves \u00e7\u00e3o '));
const names = l => l.map(q => q.name);

function setup(o = {}) {
  const w = new World(o), home = o.home || temp(), core = Core.create({ call: (n, a) => w.call(n, a), home, wait: o.wait || 400 }), c = w.clip(o.clip);
  return { w, c, home, core, reopen: () => Core.create({ call: (n, a) => w.call(n, a), home, wait: 400 }), zoom() { w.frames(c.scale, [[60, 100], [120, 140]]); w.select(c).at(90); return this; } };
}
const refused = async (p, code) => { await assert.rejects(p, e => { assert.equal(e.code, code, e.message + ' ' + e.detail); return true; }); };
const files = home => fs.readdirSync(path.join(home, 'records')).filter(f => f.endsWith('.json')).map(f => JSON.parse(fs.readFileSync(path.join(home, 'records', f), 'utf8')));

for (const version of ['23.0.0', '23.6.2', '24.6.1', '25.5.0', '26.0.0']) for (const english of [true, false]) test(`Scale 100 to 140, two curves, reopen and Restore in ${version} ${english ? 'English' : 'Portuguese'}`, async () => {
  const h = setup({ version, english }).zoom(), before = h.w.dump(h.c.scale), rest = JSON.stringify([h.c.position.keys, h.c.rotation.keys, h.c.opacity.keys]);
  let s = await h.core.look(); assert.equal(s.code, 'READY'); assert.deepEqual(names(s.options), ['Scale']);
  const r = await h.core.apply({ curve: OUT, name: 'Cubic Out', token: s.token }); assert.ok(r.changed > 5 && r.changed < 58);
  const at = f => h.c.scale.getValueAtTime({ ticks: String(h.w.t(f)) }); assert.ok(Math.abs(at(90) - 135) < 0.03, String(at(90)));
  await h.core.apply({ curve: EXPO, name: 'Expo Out' }); assert.ok(Math.abs(at(90) - (100 + 40 * (1 - 2 ** -5))) < 0.03);
  const n = h.w.writes; assert.equal((await h.core.apply({ curve: EXPO })).changed, 0); assert.equal(h.w.writes, n);
  const again = h.reopen(); s = await again.look(); assert.ok(s.options[0].applied); assert.equal(s.options[0].record.curve.name, 'Expo Out');
  await again.restore(); assert.equal(h.w.dump(h.c.scale), before); assert.equal(JSON.stringify([h.c.position.keys, h.c.rotation.keys, h.c.opacity.keys]), rest);
  s = await again.look(); assert.ok(!s.options[0].applied); await refused(again.restore(), 'NOTHING');
});

test('a linear curve on linear keyframes writes nothing', async () => { const h = setup().zoom(); assert.equal((await h.core.apply({ curve: LINEAR })).changed, 0); assert.equal(h.w.writes, 0); assert.ok(!fs.existsSync(path.join(h.home, 'records'))); await h.core.apply({ curve: OUT }); await h.core.apply({ curve: LINEAR }); assert.equal(h.c.scale.keys.length, 2); assert.ok(!(await h.core.look()).options[0].applied); });

test('what the panel says when there is no safe place', async () => {
  const h = setup(), say = async () => (await h.core.look()).code; assert.equal(await say(), 'NONE');
  h.w.select(h.c).at(90); assert.equal(await say(), 'BETWEEN'); h.zoom(); assert.equal(await say(), 'READY');
  h.w.at(60); assert.equal(await say(), 'ON_KEY'); h.w.at(120); assert.equal(await say(), 'ON_KEY'); h.w.at(200); assert.equal(await say(), 'BETWEEN'); h.w.at(700); assert.equal(await say(), 'OUTSIDE_CLIP');
  h.w.at(90); const d = h.w.clip({ start: 700 }); h.w.select(h.c, d); assert.equal(await say(), 'MANY');
  h.w.select(h.c); h.w.active.tracks[0].locked = true; assert.equal(await say(), 'LOCKED'); h.w.active.tracks[0].locked = false;
  h.c.rate = 2; assert.equal(await say(), 'SPEED'); h.c.rate = 1; h.c.back = true; assert.equal(await say(), 'SPEED'); h.c.back = false; h.c.outPoint.ticks = String(h.w.t(900)); assert.equal(await say(), 'SPEED');
  h.w.active = null; assert.equal(await say(), 'NO_SEQUENCE'); const n = h.w.writes; await refused(h.core.apply({ curve: OUT }), 'NO_SEQUENCE'); assert.equal(h.w.writes, n);
});

test('a shared keyframe never picks a side', async () => { const h = setup(); h.w.frames(h.c.scale, [[60, 100], [120, 140], [180, 80]]); h.w.select(h.c).at(120); assert.equal((await h.core.look()).code, 'ON_KEY'); await refused(h.core.apply({ curve: OUT }), 'ON_KEY'); assert.equal(h.w.writes, 0); });

test('linked audio is ignored, and the next part stays as it is', async () => {
  const h = setup(), a = h.w.clip({ audio: true, track: 1 }); h.w.frames(h.c.scale, [[60, 100], [120, 140], [180, 80, 4], [240, 90]]); h.w.select(a, h.c).at(90);
  await h.core.apply({ curve: Easing.named('elastic', 'out') }); const k = h.c.scale.keys.filter(q => BigInt(q.t) >= h.w.t(120)); assert.deepEqual(k.map(q => [q.v, q.type]), [[140, 0], [80, 4], [90, 0]]);
  h.w.at(120); assert.equal((await h.core.look()).code, 'ON_KEY'); h.w.at(60); assert.equal((await h.core.look()).code, 'ON_KEY'); h.w.at(150); await h.core.apply({ curve: OUT }); h.w.at(120); assert.equal((await h.core.look()).code, 'ON_KEY'); h.w.at(150); assert.equal((await h.core.look()).options[0].applied, true); h.w.at(90); await h.core.restore(); h.w.at(150); assert.equal((await h.core.look()).options[0].applied, true); await h.core.restore(); assert.deepEqual(h.w.values(h.c.scale), [[60, 100], [120, 140], [180, 80], [240, 90]]);
});

test('a trimmed clip that starts later uses its own time', async () => { const h = setup({ clip: { start: 1000, inPoint: 5000, length: 300 } }); h.w.frames(h.c.scale, [[5060, 100], [5120, 140]]); h.w.select(h.c).at(1090); await h.core.apply({ curve: OUT, precision: 'frame' }); assert.deepEqual(h.w.values(h.c.scale).map(q => q[0]), Array.from({ length: 61 }, (x, i) => 5060 + i)); await h.core.restore(); h.w.at(1055); assert.equal((await h.core.look()).code, 'BETWEEN'); });

test('Position and Scale: a choice, one step, and both come back', async () => {
  const h = setup(); h.w.frames(h.c.position, [[60, [0.5, 0.5]], [120, [0.8, 0.3]]]); h.w.frames(h.c.scale, [[60, 100], [120, 200]]); h.w.select(h.c).at(90); const before = [h.w.dump(h.c.position), h.w.dump(h.c.scale)];
  const s = await h.core.look(); assert.deepEqual(names(s.options), ['Position', 'Scale']); await refused(h.core.apply({ curve: OUT }), 'CHOOSE'); assert.equal(h.w.writes, 0);
  await h.core.apply({ curve: OUT, ids: s.options.map(q => q.id), token: s.token }); assert.ok(h.c.position.keys.length > 6 && h.c.scale.keys.length > 6); await h.core.restore(); assert.deepEqual([h.w.dump(h.c.position), h.w.dump(h.c.scale)], before);
  h.w.frames(h.c.scale, [[60, 100], [130, 200]]); const d = await h.core.look(); await refused(h.core.apply({ curve: OUT, ids: d.options.map(q => q.id) }), 'CHOOSE'); await h.core.apply({ curve: OUT, ids: [d.options[1].id] }); assert.equal(h.c.position.keys.length, 2);
});

test('the second property fails: the first one goes back too', async () => {
  const h = setup(); h.w.frames(h.c.position, [[60, [0.5, 0.5]], [120, [0.8, 0.3]]]); h.w.frames(h.c.scale, [[60, 100], [120, 200]]); h.w.select(h.c).at(90); const before = [h.w.dump(h.c.position), h.w.dump(h.c.scale)], ids = (await h.core.look()).options.map(q => q.id);
  h.w.onwrite = () => { if (h.c.scale.keys.length === 5) { h.w.onwrite = null; throw new Error('no'); } }; await refused(h.core.apply({ curve: OUT, ids }), 'WRITE'); assert.deepEqual([h.w.dump(h.c.position), h.w.dump(h.c.scale)], before); assert.equal(files(h.home).length, 0);
});

test('a failure at any write leaves the clip as it was', async () => {
  const h = setup().zoom(), clean = h.w.dump(h.c.scale); await h.core.apply({ curve: OUT }); const total = h.w.writes, first = h.w.dump(h.c.scale);
  for (let n = 1; n < total; n += 3) { h.w.failAt = h.w.writes + n; try { await h.core.apply({ curve: EXPO }); } catch (e) { assert.equal(e.code, 'WRITE'); assert.equal(h.w.dump(h.c.scale), first, 'write ' + n); const s = await h.core.look(); assert.equal(s.options[0].applied, true); continue; } h.w.failAt = 0; await h.core.apply({ curve: OUT }); assert.equal(h.w.dump(h.c.scale), first); }
  await h.core.restore(); assert.equal(h.w.dump(h.c.scale), clean);
});

test('when Premiere also refuses to go back, the points stay known and Restore finishes', async () => {
  const h = setup().zoom(), clean = h.w.dump(h.c.scale); h.w.failAt = 20; h.w.stay = true; h.w.onwrite = (k, n) => { if (n > 20) throw new Error('no'); };
  await refused(h.core.apply({ curve: OUT }), 'PARTIAL'); h.w.onwrite = null; h.w.failAt = 0; assert.ok(h.c.scale.keys.length > 2);
  const s = await h.reopen().look(); assert.equal(s.code, h.c.scale.keys.some(q => q.v === 0) ? 'CONFLICT' : 'READY'); if (s.code === 'READY') { await h.reopen().restore(); assert.equal(h.w.dump(h.c.scale), clean); }
});

test('no answer: the next look finds out what happened', async () => {
  for (const dead of ['before', 'after']) {
    const h = setup().zoom(), clean = h.w.dump(h.c.scale); await h.core.look(); h.w.before = name => { if (name === 'write') h.w.dead = dead; };
    await refused(h.core.apply({ curve: OUT }), 'TIMEOUT'); h.w.before = null; h.w.dead = false; const s = await h.core.look(); assert.equal(s.code, 'READY'); assert.equal(!!s.options[0].applied, dead === 'after'); if (dead === 'after') await h.core.restore(); assert.equal(h.w.dump(h.c.scale), clean);
  }
});

test('manual changes between the keyframes stop the tool', async () => {
  for (const change of [k => { k[3].v += 1; }, k => { k.splice(4, 1); }, k => { k.splice(4, 0, { t: String(BigInt(k[3].t) + 99n), v: 1, type: 0 }); }, k => { k[2].t = String(BigInt(k[2].t) + 5n); }]) {
    const h = setup().zoom(); await h.core.apply({ curve: OUT }); change(h.c.scale.keys); const now = h.w.dump(h.c.scale), s = await h.core.look(); assert.equal(s.code, 'CONFLICT'); await refused(h.core.apply({ curve: EXPO }), 'CONFLICT'); await refused(h.core.restore(), 'CONFLICT'); assert.equal(h.w.dump(h.c.scale), now);
  }
});

test('new values on the two keyframes are kept', async () => { const h = setup().zoom(); await h.core.apply({ curve: OUT }); const k = h.c.scale.keys; k[k.length - 1].v = 180; await h.core.apply({ curve: OUT }); assert.ok(Math.abs(h.c.scale.getValueAtTime({ ticks: String(h.w.t(90)) }) - 170) < 0.05); await h.core.restore(); assert.deepEqual(h.w.values(h.c.scale), [[60, 100], [120, 180]]); });

test('undo in Premiere: everything back is a clean start, half back is a stop', async () => { const h = setup().zoom(), clean = h.c.scale.keys.map(k => Object.assign({}, k)); await h.core.apply({ curve: OUT }); const full = h.c.scale.keys; h.c.scale.keys = clean; let s = await h.core.look(); assert.ok(!s.options[0].applied); h.c.scale.keys = full; assert.ok((await h.core.look()).options[0].applied); h.c.scale.keys = full.filter((k, i) => i !== 3); assert.equal((await h.core.look()).code, 'CONFLICT'); });

test('a copy is never touched without a click, then it is on its own', async () => {
  const h = setup().zoom(); await h.core.apply({ curve: OUT }); const d = h.w.copy(h.c, { start: 700 }); h.w.select(d).at(790); let s = await h.core.look(); assert.equal(s.code, 'COPY'); const n = h.w.writes; await refused(h.core.apply({ curve: EXPO }), 'COPY'); assert.equal(h.w.writes, n);
  await h.core.adopt(s.copy); assert.equal(h.w.writes, n); s = await h.core.look(); assert.ok(s.options[0].applied); await h.core.restore(); assert.deepEqual(h.w.values(d.scale), [[60, 100], [120, 140]]); h.w.select(h.c).at(90); assert.ok((await h.core.look()).options[0].applied);
});

test('two points of the tool are never taken for keyframes of the editor', async () => { const h = setup().zoom(); await h.core.apply({ curve: OUT }); const d = h.w.copy(h.c, { start: 700 }); h.w.select(d); for (let f = 761; f < 820; f++) { h.w.at(f); const s = await h.core.look(); assert.equal(s.code, 'COPY', String(f)); } });

test('dense keyframes of the Tracker are left alone', async () => { const h = setup(); h.w.frames(h.c.position, Array.from({ length: 120 }, (x, i) => [i, [0.5 + i / 1000, 0.5 + Math.sin(i / 9) / 20]])); const was = h.w.dump(h.c.position); h.w.frames(h.c.scale, [[30, 100], [90, 130]]); h.w.select(h.c).at(60); const s = await h.core.look(); assert.ok(!s.options.some(q => q.name === 'Position')); await h.core.apply({ curve: OUT }); await h.core.restore(); assert.equal(h.w.dump(h.c.position), was); });

test('Hold and equal values are not changed', async () => { const h = setup(); h.w.frames(h.c.scale, [[60, 100, 4], [120, 140, 4]]); h.w.select(h.c).at(90); assert.equal((await h.core.look()).code, 'HOLD'); h.w.frames(h.c.scale, [[60, 100], [120, 100]]); assert.equal((await h.core.look()).code, 'STILL'); h.c.scale.keys = null; h.w.frames(h.c.blend, [[60, 18], [120, 5]]); assert.equal((await h.core.look()).code, 'BETWEEN'); });

test('a curved path is refused before writing, a straight one works', async () => {
  const h = setup(); h.w.frames(h.c.position, [[0, [0.2, 0.2]], [60, [0.4, 0.8]], [120, [0.7, 0.3]], [180, [0.9, 0.9]]]); h.w.select(h.c).at(90); assert.equal((await h.core.look()).code, 'BENT'); assert.equal(h.w.writes, 0);
  h.w.frames(h.c.position, [[0, [0.2, 0.5]], [60, [0.4, 0.5]], [120, [0.7, 0.5]]]); await h.core.apply({ curve: OUT }); await h.core.restore(); assert.equal(h.c.position.keys.length, 3);
  h.c.position.put([[h.w.t(0), [0.2, 0.2]], [h.w.t(60), [0.4, 0.8]], [h.w.t(120), [0.7, 0.3]]]); h.c.position.keys.forEach(k => { k.flat = true; }); await h.core.apply({ curve: OUT }); assert.ok(h.c.position.keys.length > 8); await h.core.restore();
  h.w.frames(h.c.position, [[0, [0.1, 0.9]], [60, [0.4, 0.5]], [120, [0.7, 0.5]]]); h.c.position.keys[2].flat = true; const was = h.w.dump(h.c.position), s = await h.core.look(); if (s.code === 'READY') await refused(h.core.apply({ curve: OUT }), 'NEIGHBOUR'); assert.equal(h.w.dump(h.c.position), was);
});

test('native easing is replaced frame by frame and comes back', async () => { const h = setup(); h.w.frames(h.c.scale, [[60, 100, 5], [120, 140, 5]]); h.w.select(h.c).at(90); const was = h.w.dump(h.c.scale); await h.core.apply({ curve: LINEAR }); for (let f = 60; f <= 120; f++) assert.ok(Math.abs(h.c.scale.getValueAtTime({ ticks: String(h.w.t(f)) }) - (100 + (f - 60) * 40 / 60)) < 0.03); await h.core.restore(); assert.equal(h.w.dump(h.c.scale), was); });

test('Opacity stops at 100, and a control that cuts values is refused', async () => { const h = setup(); h.w.frames(h.c.opacity, [[60, 0], [120, 100]]); h.w.select(h.c).at(90); const r = await h.core.apply({ curve: Easing.named('back', 'out') }); assert.deepEqual(r.clipped[0].limits, [0, 100]); await h.core.restore(); h.c.opacity.keys = null; const e = h.w.effect('AE.Other', ['Amount'], [0], { 0: { limits: [0, 50] } }); h.c.components.push(e); h.w.frames(e.properties[0], [[60, 0], [120, 50]]); const was = h.w.dump(e.properties[0]); await refused(h.core.apply({ curve: Easing.named('back', 'out') }), 'VALUES'); assert.equal(h.w.dump(e.properties[0]), was); await h.core.apply({ curve: OUT }); });

test('two Transform effects are two targets', async () => { const h = setup(), a = h.w.transform(h.c), b = h.w.transform(h.c); h.w.frames(a.properties[3], [[60, 100], [120, 150]]); h.w.frames(b.properties[3], [[60, 100], [120, 170]]); h.w.select(h.c).at(90); const s = await h.core.look(); assert.deepEqual(names(s.options), ['Transform 1 Scale', 'Transform 2 Scale']); await h.core.apply({ curve: OUT, ids: [s.options[1].id] }); assert.equal(a.properties[3].keys.length, 2); assert.ok(b.properties[3].keys.length > 5); });

test('a change of clip, playhead or sequence cancels the action', async () => {
  const h = setup().zoom(), s = await h.core.look(), d = h.w.copy(h.c, { start: 700 }); h.w.select(d).at(790); await refused(h.core.apply({ curve: OUT, token: s.token }), 'MOVED');
  h.w.select(h.c).at(90); h.w.before = name => { if (name === 'write') h.w.select(d); }; await refused(h.core.apply({ curve: OUT, token: s.token }), 'MOVED'); h.w.select(h.c); h.w.before = name => { if (name === 'write') h.w.at(300); }; await refused(h.core.apply({ curve: OUT }), 'MOVED'); h.w.at(90);
  h.w.before = name => { if (name === 'write') h.c.scale.keys[0].v = 90; }; await refused(h.core.apply({ curve: OUT }), 'CHANGED'); assert.equal(h.w.writes, 0); assert.equal(files(h.home).length, 0);
});

test('a double click writes once', async () => { const h = setup().zoom(); h.w.delay = 15; const l = await Promise.allSettled([h.core.apply({ curve: OUT }), h.core.apply({ curve: OUT }), h.core.apply({ curve: EXPO })]); assert.deepEqual(l.map(q => q.status), ['fulfilled', 'rejected', 'rejected']); assert.equal(l[1].reason.code, 'BUSY'); });

test('two panels share one lock, and a lock left by a crash does not stay', async () => { const h = setup().zoom(), other = h.reopen(); h.w.delay = 15; const l = await Promise.allSettled([h.core.apply({ curve: OUT }), other.apply({ curve: EXPO })]); assert.equal(l.filter(q => q.status === 'fulfilled').length, 1); fs.writeFileSync(path.join(h.home, 'lock'), '999999 ' + Date.now() + ' x'); await h.core.apply({ curve: EXPO }); assert.ok(!fs.existsSync(path.join(h.home, 'lock'))); });

test('no disk, no change', async () => { const h = setup().zoom(), was = h.w.dump(h.c.scale); fs.writeFileSync(path.join(h.home, 'records'), 'a file in the way'); await refused(h.core.apply({ curve: OUT }), 'DISK'); assert.equal(h.w.writes, 0); assert.equal(h.w.dump(h.c.scale), was); });

test('a damaged record is put aside and nothing is guessed', async () => { const h = setup().zoom(); await h.core.apply({ curve: OUT }); const dir = path.join(h.home, 'records'), f = fs.readdirSync(dir)[0]; fs.writeFileSync(path.join(dir, f), '{"v":1,'); const s = await h.reopen().look(), n = h.w.writes; assert.ok(!(s.options[0] && s.options[0].applied)); assert.equal(h.w.writes, n); assert.ok(fs.readdirSync(dir).some(x => x.endsWith('.damaged'))); });

test('moving and trimming the clip keep the link', async () => { const h = setup().zoom(); await h.core.apply({ curve: OUT }); h.c.start.ticks = String(h.w.t(500)); h.c.end.ticks = String(h.w.t(1070)); h.c.inPoint.ticks = String(h.w.t(30)); h.w.at(560); assert.ok((await h.core.look()).options[0].applied); await h.core.restore(); assert.equal(h.c.scale.keys.length, 2); });

test('a very long project keeps every tick', async () => { const far = 90000 * 60, h = setup({ clip: { start: 10, inPoint: far, length: 600 } }); h.w.frames(h.c.scale, [[far + 60, 100], [far + 120, 140]]); h.w.select(h.c).at(100); await h.core.apply({ curve: OUT, precision: 'frame' }); assert.deepEqual(h.c.scale.keys.map(k => k.t), Array.from({ length: 61 }, (x, i) => String(h.w.t(far + 60 + i)))); await h.core.restore(); });

test('another process killed while saving leaves a valid history', () => { const home = temp(), r = spawnSync(process.execPath, ['-e', `const R=require(${JSON.stringify(path.join(ROOT, 'client/lib/records.js'))}).create(${JSON.stringify(home)}),a={t:'0',v:1},b={t:'9',v:2};let i=0;setTimeout(()=>process.kill(process.pid,'SIGKILL'),60);(function f(){R.put({v:1,id:'abc',state:'applied',seq:'s',clip:'c',m:'m',n:0,i:0,two:false,a,b,points:[['5',i++]],was:[],base:{}});setImmediate(f)})()`]); assert.ok(r.signal || r.status); const R = require(path.join(ROOT, 'client/lib/records.js')).create(home); R.refresh(); assert.equal(R.size(), 1); assert.equal(R.of('s', 'c').length, 1); });

test('the library: names, aliases, favorites, import, damage', () => {
  const L = require(path.join(ROOT, 'client/lib/library.js')), home = temp(), l = L.create(home), a = l.add('Snap', OUT), b = l.add('Snap', EXPO); assert.equal(b.name, 'Snap 2'); l.edit(a.id, { alias: 'S\u00e9' }); assert.throws(() => l.edit(b.id, { alias: 'se' }), /already the alias/); assert.throws(() => l.edit(b.id, { alias: '...' })); l.star('f:expo-out'); l.star(a.id); assert.deepEqual(l.strip().own.map(q => q.id), [a.id, b.id]); assert.deepEqual(l.strip().presets.map(q => q.id), ['f:expo-out', 'f:cubic-out', 'f:cubic-in-out', 'f:back-out']);
  const text = l.export(), other = L.create(temp()); assert.deepEqual(other.import(text), { added: 2, same: 0, bad: 0 }); assert.deepEqual(other.import(text), { added: 0, same: 2, bad: 0 });
  for (const t of ['{}', 'x', '{"orsted":"curves","v":2,"curves":[]}', JSON.stringify({ orsted: 'curves', v: 1, curves: Array(2001).fill({}) }), 'x'.repeat(5e6)]) assert.throws(() => other.import(t)); assert.equal(other.import(JSON.stringify({ orsted: 'curves', v: 1, curves: [{ name: 'x', curve: { v: 1 } }, { name: '<img onerror=1>\u0000', curve: OUT, folder: { a: 1 } }] })).added, 1);
  fs.writeFileSync(l.file, 'broken'); assert.equal(L.create(home).read().items.length, 2); l.remove(a.id); assert.ok(!l.list().some(q => q.id === a.id)); l.remove('f:linear'); assert.ok(l.get('f:linear')); assert.equal(l.set({ precision: 'x', quickSearch: false }).precision, 'auto'); assert.equal(l.settings().quickSearch, false);
});
