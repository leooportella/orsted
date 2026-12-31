'use strict';
const test = require('node:test'), assert = require('node:assert'), path = require('path'), fs = require('fs'), os = require('os');
const { World } = require('./premiere.js');
const ROOT = process.env.ORSTED_CURVES || path.join(__dirname, '../extension'), Core = require(path.join(ROOT, 'client/lib/core.js')), Easing = require(path.join(ROOT, 'client/lib/easing.js'));
const EXPO = Easing.named('expo', 'out'), BACK = Easing.named('back', 'out'), FRAME = 1000 / 60;

function setup({ clips = 0, ...o } = {}) {
  const w = new World({ metered: true }), home = fs.mkdtempSync(path.join(os.tmpdir(), 'orsted-budget-')), all = [], here = clips * 10;
  for (let i = 0; i < clips; i++) all.push({ start: i * 10, length: 10 });
  all.push({ start: here, length: 172 });
  for (let i = 0; i < clips; i++) all.push({ start: here + 172 + i * 10, length: 10 });
  const c = all.map(q => w.clip(q))[clips];
  w.frames(c.scale, [[24, 100], [108, 215]]); w.select(c).at(here + 60);
  let clock = 1e12;
  const spent = [], core = Core.create({ call: async (n, a) => { const from = w.ops, r = await w.call(n, a); clock += (w.ops - from) * FRAME; spent.push([n, w.ops - from]); return r; }, home, now: () => clock, ...o });
  const cost = async f => { spent.length = 0; const r = await f(); return { r, calls: spent.length, list: spent.map(q => q.join(' ')).join(', '), ops: spent.reduce((n, q) => n + q[1], 0) }; };
  return { w, c, core, cost };
}

test('looking at a clip with a curve costs little when every request waits for one frame', async () => {
  const h = setup({ clips: 150 }); await h.core.apply({ curve: EXPO }); assert.ok(h.c.scale.keys.length > 40, String(h.c.scale.keys.length));
  await h.core.look(); const x = await h.cost(() => h.core.look()); console.log('look', x.ops, x.list);
  assert.equal(x.r.code, 'READY'); assert.ok(x.r.options[0].applied); assert.ok(x.ops * FRAME < 2500, `${x.ops} requests, ${Math.round(x.ops * FRAME)} ms`);
});

test('the first look at a clip in a long sequence costs little', async () => {
  const h = setup({ clips: 150 }), x = await h.cost(() => h.core.look()); console.log('first look', x.ops, x.list);
  assert.equal(x.r.code, 'READY'); assert.ok(x.ops * FRAME < 2500, `${x.ops} requests`);
});

test('one curve in place of another', async () => {
  const h = setup({ clips: 150 }); await h.core.apply({ curve: EXPO }); const fresh = await h.core.look(), x = await h.cost(() => h.core.apply({ curve: BACK, token: fresh.token, fresh })); console.log('swap', x.ops, x.list);
  assert.ok(x.r.changed > 50); assert.ok(x.ops * FRAME < 11000, `${x.ops} requests, ${Math.round(x.ops * FRAME)} ms`);
});

test('a first curve', async () => { const h = setup({ clips: 150 }), fresh = await h.core.look(), x = await h.cost(() => h.core.apply({ curve: BACK, token: fresh.token, fresh })); console.log('first curve', x.ops, x.list); assert.ok(x.ops * FRAME < 11000, `${x.ops} requests`); });

test('while Premiere is slow, a change by hand is still never written over', async () => {
  for (let i = 1; i < 40; i++) {
    const h = setup({ clips: 150 }); await h.core.apply({ curve: EXPO }); await h.core.look(); h.c.scale.keys[i].v += 1;
    const was = h.w.dump(h.c.scale), s = await h.core.look();
    if (s.code === 'READY') await assert.rejects(h.core.apply({ curve: BACK, token: s.token, fresh: s }), e => e.code === 'CHANGED'); else assert.equal(s.code, 'CONFLICT');
    assert.equal(h.w.dump(h.c.scale), was, 'key ' + i); assert.equal((await h.core.look()).code, 'CONFLICT', 'key ' + i); await assert.rejects(h.core.restore()); assert.equal(h.w.dump(h.c.scale), was);
  }
});

test('a request that waited too long in line writes nothing', async () => {
  const h = setup({ queue: -1 }), was = h.w.dump(h.c.scale); await assert.rejects(h.core.apply({ curve: BACK }), e => e.code === 'WAIT'); assert.equal(h.w.dump(h.c.scale), was); assert.ok(!(await h.core.look()).options[0].applied);
});

test('an old look is checked again when writing', async () => {
  const h = setup(), s = await h.core.look(); h.c.scale.keys[0].v = 90; await assert.rejects(h.core.apply({ curve: BACK, token: s.token, fresh: s }), e => e.code === 'CHANGED');
  const n = await h.core.look(); h.w.at(5000); await assert.rejects(h.core.apply({ curve: BACK, token: n.token, fresh: n }), e => e.code === 'MOVED'); assert.equal(h.w.writes, 0);
});
