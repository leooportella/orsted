'use strict';
const test = require('node:test'), assert = require('node:assert'), path = require('path'), fs = require('fs');
const ROOT = process.env.ORSTED_CURVES || path.join(__dirname, '../extension'), Easing = require(path.join(ROOT, 'client/lib/easing.js')), Plan = require(path.join(ROOT, 'client/lib/plan.js')), Library = require(path.join(ROOT, 'client/lib/library.js'));
const close = (a, b, e = 1e-9, m = '') => assert.ok(Math.abs(a - b) <= e, `${m} ${a} is not ${b}`);
const SIZE = { w: 1920, h: 1080 }, SCALE = { m: 'AE.ADBE Motion', n: 0, i: 1, two: false }, POS = { m: 'AE.ADBE Motion', n: 0, i: 0, two: true }, OPACITY = { m: 'AE.ADBE Opacity', n: 0, i: 0, two: false }, TURN = { m: 'AE.ADBE Motion', n: 0, i: 4, two: false };
const RATES = { 23.976: 10594584000, 24: 10584000000, 25: 10160640000, 29.97: 8475667200, 30: 8467200000, 50: 5080320000, 59.94: 4237833600, 60: 4233600000 };
const make = (o, frames = 60, tb = RATES[60], at = 0n) => Plan.make(Object.assign({ prop: SCALE, size: SIZE, inPoint: String(at), tb: String(tb), a: { t: String(at + BigInt(tb) * 10n), v: 100 }, b: { t: String(at + BigInt(tb) * BigInt(10 + frames)), v: 140 }, curve: Easing.named('cubic', 'out') }, o));
const random = (s => () => (s = (s * 16807) % 2147483647) / 2147483647)(4711);

function reference(b, t) { let lo = 0, hi = 1; for (let i = 0; i < 200; i++) { const u = (lo + hi) / 2, v = 1 - u; if (3 * v * v * u * b[0] + 3 * v * u * u * b[2] + u * u * u < t) lo = u; else hi = u; } const u = (lo + hi) / 2, v = 1 - u; return 3 * v * v * u * b[1] + 3 * v * u * u * b[3] + u * u * u; }

test('every preset starts at 0, ends at 1 and is finite', () => {
  for (const q of Library.FACTORY) { const f = Easing.compile(q.curve); assert.equal(f(0), 0, q.name); assert.equal(f(1), 1, q.name); for (let i = 0; i <= 2000; i++) assert.ok(Number.isFinite(f(i / 2000)), q.name); close(f(1 - 1e-9), 1, 1e-3, q.name); close(f(1e-9), 0, 1.1e-3, q.name); }
});

test('Cubic Out is 1 - (1 - t)^3, and Scale 100 to 140 is 135 in the middle', () => {
  const f = Easing.compile(Easing.named('cubic', 'out')), g = Easing.compile(Easing.editable(Easing.named('cubic', 'out')));
  for (let i = 0; i <= 500; i++) { const t = i / 500; close(f(t), 1 - (1 - t) ** 3, 1e-12); close(g(t), 1 - (1 - t) ** 3, 1e-9); }
  const p = make({}); close(p.want[29], 135, 1e-9); assert.equal(p.times.length, 59);
});

test('a cubic Bezier matches an independent bisection, also with steep handles', () => {
  const sets = [[0.25, 0.1, 0.25, 1], [0, 0, 1, 1], [1, 0, 0, 1], [0, 1, 1, 0], [1, 0, 1, 0], [0, 1, 0, 1], [0.9, -2, 0.1, 3]];
  for (let i = 0; i < 200; i++) sets.push([random(), random() * 4 - 1.5, random(), random() * 4 - 1.5]);
  for (const b of sets) { const f = Easing.compile(Easing.bezier(...b)); for (let i = 1; i < 200; i++) close(f(i / 200), reference(b, i / 200), (b[0] === 1 && b[2] === 0) ? 1e-4 : 2e-6, b.join()); }
});

test('Reverse is 1 - f(1 - t), and twice gives the curve back', () => {
  const l = Library.FACTORY.map(q => q.curve).concat([Easing.bezier(0.1, 1.4, 0.3, 0.9), Easing.split(Easing.named('elastic', 'out'), 0.31).curve, Easing.split(Easing.bezier(0.3, 0, 0.1, 1.2), 0.6).curve, Object.assign(Easing.named('back', 'in'), { mix: 0.6 })]);
  for (const c of l) { const f = Easing.compile(c), r = Easing.reverse(c), g = Easing.compile(r), h = Easing.compile(Easing.reverse(r)); Easing.check(r); for (let i = 0; i <= 400; i++) { close(g(i / 400), 1 - f(1 - i / 400), 1e-7, JSON.stringify(c)); close(h(i / 400), f(i / 400), 1e-9); } assert.deepEqual(Easing.reverse(r).nodes, Easing.check(c).nodes.map(n => n.map(v => Math.round(v * 1e12) / 1e12))); }
});

test('adding a point keeps the drawing, removing it from a formula too', () => {
  for (const c of Library.FACTORY.map(q => q.curve).concat([Easing.bezier(0.8, 0, 0.1, 1), Easing.bezier(0.2, 1.9, 0.7, -0.6)])) for (const x of [0.13, 0.5, 0.77]) {
    const s = Easing.split(c, x), f = Easing.compile(c), g = Easing.compile(s.curve); Easing.check(s.curve);
    for (let i = 0; i <= 300; i++) close(g(i / 300), f(i / 300), 2e-6, JSON.stringify(c) + x);
    if (!c.spans[0].b) { const back = Easing.compile(Easing.removeNode(s.curve, s.at)); for (let i = 0; i <= 100; i++) close(back(i / 100), f(i / 100), 1e-9); }
  }
});

test('the shown handles follow the drawing', () => { for (const f of Easing.TYPES.filter(k => !['elastic', 'bounce', 'circ', 'expo'].includes(k))) for (const m of Easing.MODES) { const s = Easing.split(Easing.exact(Easing.named(f, m)), 0.4), a = Easing.compile(s.curve), b = Easing.compile(Easing.editable(s.curve)); assert.ok(Easing.editable(s.curve).spans.every(q => q.b), f + m); for (let i = 0; i <= 100; i++) close(b(i / 100), a(i / 100), 0.02, f + m); } });

test('pulling the line keeps it under the pointer', () => { for (const [f, m] of [['linear', 'in'], ['cubic', 'out'], ['quart', 'in'], ['cubic', 'inOut']]) for (const x of [0.15, 0.3, 0.42, 0.7, 0.85]) { const c = Easing.editable(Easing.named(f, m)), i = c.nodes.length > 2 && x > c.nodes[1][0] ? 1 : 0, y = Easing.compile(c)(x), n = Easing.bend(c, i, x, 0, 0.08); close(Easing.compile(Easing.check(n))(x), y + 0.08, 0.03, f + m + x); assert.deepEqual(n.nodes, c.nodes); } });

test('a handle can go anywhere and time still runs forward', () => {
  for (const [x1, y1, x2, y2] of [[-3, 2, 0.5, 1], [0.5, 4, 0.2, -3], [6, 0.5, -5, 0.5], [-1, -1, 2, 2], [0, 7, 1, -7], [2, 1, 2, 1], [-2, 0, -2, 1]]) {
    const c = Easing.check(Easing.bezier(x1, y1, x2, y2)), f = Easing.compile(c), r = Easing.compile(Easing.reverse(c)); assert.deepEqual(c.spans[0].b, [x1, y1, x2, y2]); assert.equal(f(0), 0); assert.equal(f(1), 1);
    for (let i = 1; i < 200; i++) { assert.ok(Number.isFinite(f(i / 200))); close(r(i / 200), 1 - f(1 - i / 200), 1e-5); }
    const s = Easing.split(c, 0.4); if (s) { const h = Easing.compile(Easing.check(s.curve)); for (let i = 0; i <= 100; i++) close(h(i / 100), f(i / 100), 1e-5); }
  }
  let last = null; for (let i = -100; i <= 300; i++) { const v = Easing.compile(Easing.bezier(i / 100, 1.4, 0.3, 0.2))(0.5); if (last !== null) assert.ok(Math.abs(v - last) < 0.03, 'no jump at ' + i); last = v; }
});

test('time never goes back, whatever is dragged', () => {
  let c = Easing.editable(Easing.named('cubic', 'inOut'));
  for (let i = 0; i < 600; i++) {
    const n = c.nodes.length, k = Math.floor(random() * 4), at = Math.floor(random() * n), x = random() * 1.6 - 0.3, y = random() * 3 - 1;
    if (k === 0) c = Easing.moveNode(c, at, x, y); else if (k === 1) c = Easing.moveHandle(c, at, random() > 0.5, x, y, { free: random() > 0.6, mirror: random() > 0.7 }); else if (k === 2 && n < 8) c = (Easing.split(c, random()) || { curve: c }).curve; else if (n > 3) c = Easing.removeNode(c, at);
    c = Easing.check(c);
  }
  const f = Easing.compile(c); for (let i = 0; i <= 500; i++) assert.ok(Number.isFinite(f(i / 500)));
});

test('a mirrored handle moves its partner, and a formula part can be bent', () => {
  const m = Easing.moveHandle(Easing.bezier(0.3, 0, 0.7, 1), 0, true, 0.6, 0.1, { mirror: true }); assert.deepEqual(m.spans[0].b.map(v => Math.round(v * 100) / 100), [0.6, 0.1, 0.4, 0.9]);
  const s = Easing.split(Easing.named('bounce', 'out'), 0.5), b = Easing.moveNode(s.curve, 1, 0.4, 0.9); Easing.check(b); close(Easing.compile(b)(0.4), 0.9);
});

test('damaged curves are refused', () => {
  const good = Easing.bezier(0.2, 0, 0.8, 1);
  for (const f of [c => { c.v = 2; }, c => { c.nodes[1][0] = 0.9; }, c => { c.spans[0].b[0] = NaN; }, c => { c.spans[0].b[0] = 99; }, c => { c.spans[0].b[1] = 1e9; }, c => { c.spans.push({}); }, c => { c.nodes = 'x'; }, c => { c.spans[0] = { f: 'constructor', m: 'in' }; }, c => { c.spans[0] = null; }, c => { c.mix = 7; }, c => { c.nodes = Array(500).fill([0, 0]); }]) { const c = JSON.parse(JSON.stringify(good)); f(c); assert.throws(() => Easing.check(c)); }
  assert.throws(() => Easing.check(null)); assert.throws(() => Easing.check('alert(1)'));
});

test('CSS curves are read, written and limited', () => {
  assert.equal(Easing.toCSS(Easing.fromCSS(' cubic-bezier(.17, .67, .83, .67); ')), 'cubic-bezier(0.17, 0.67, 0.83, 0.67)');
  assert.ok(Easing.fromCSS('0.2, 0, 0.1, 1.5')); assert.ok(Easing.fromCSS('ease-in-out'));
  for (const t of ['cubic-bezier(2,0,0,1)', 'cubic-bezier(0,0,0)', 'steps(4)', '', null, 'cubic-bezier(0,99999,1,1)', 'x'.repeat(1e5)]) assert.equal(Easing.fromCSS(t), null);
  assert.equal(Easing.toCSS(Easing.named('elastic', 'out')), null); assert.equal(Easing.toCSS(Easing.named('expo', 'out')), null);
});

test('few keyframes stay within the tolerance on every frame', () => {
  const props = [[SCALE, 100, 140], [SCALE, 140, 100], [OPACITY, 0, 100], [TURN, -30, 330], [POS, [0.1, 0.9], [0.8, 0.2]], [{ m: 'AE.Blur', n: 0, i: 0, two: false }, -4, 25]];
  for (const [prop, a, b] of props) for (const frames of [2, 3, 15, 60, 300]) for (const q of Library.FACTORY) {
    const tb = BigInt(RATES[60]), p = Plan.make({ prop, size: SIZE, inPoint: '0', tb: String(tb), a: { t: '0', v: a }, b: { t: String(tb * BigInt(frames)), v: b }, curve: q.curve }), f = Easing.compile(q.curve), all = [['0', a], ...p.points, [String(tb * BigInt(frames)), b]];
    let s = 0;
    for (let i = 1; i < frames; i++) {
      const t = tb * BigInt(i); while (BigInt(all[s + 1][0]) < t) s++;
      const u = Number(t - BigInt(all[s][0])) / Number(BigInt(all[s + 1][0]) - BigInt(all[s][0])), mix = (x, y) => x + (y - x) * u, e = f(i / frames);
      let w = prop.two ? [0, 1].map(k => a[k] + (b[k] - a[k]) * e) : a + (b - a) * e; if (prop === OPACITY) w = Math.min(100, Math.max(0, w));
      const v = prop.two ? [0, 1].map(k => mix(all[s][1][k], all[s + 1][1][k])) : mix(all[s][1], all[s + 1][1]); assert.ok(Plan.gap(prop, SIZE, v, w) <= p.tol + 1e-9, q.name + ' ' + frames + ' ' + i);
    }
  }
});

test('peaks are kept, and precision only adds points', () => {
  for (const id of ['f:elastic-out', 'f:bounce-out', 'f:back-in-out']) {
    const curve = Library.FACTORY.find(q => q.id === id).curve, p = make({ curve }, 90), values = p.points.map(q => q[1]); close(Math.max(...values, 140), Math.max(...p.want, 140), 1e-9, id); close(Math.min(...values, 100), Math.min(...p.want, 100), 1e-9, id);
    const fine = make({ curve, mode: 'fine' }, 90), frame = make({ curve, mode: 'frame' }, 90); assert.ok(p.points.length <= fine.points.length && fine.points.length <= frame.points.length); assert.equal(frame.points.length, 89);
  }
});

test('one and two frames, equal values and descents', () => {
  assert.equal(make({}, 1).short, true); assert.equal(make({}, 2).points.length, 1);
  const q = make({ a: { t: '0', v: 140 }, b: { t: String(4233600000n * 60n), v: 100 } }); close(q.want[29], 105, 1e-9);
  const flat = make({ b: { t: String(4233600000n * 70n), v: 100 } }); assert.equal(flat.points.length, 0);
});

test('every frame rate and long projects stay on the exact frame grid', () => {
  for (const r of Object.keys(RATES)) for (const start of [0n, 86400n * 254016000000n * 3n + 12345n]) {
    const tb = BigInt(RATES[r]), p = make({ mode: 'frame' }, 47, tb, start); assert.equal(p.points.length, 46);
    p.points.forEach((q, i) => assert.equal(BigInt(q[0]), start + tb * BigInt(11 + i), r));
  }
});

test('keyframes that are off the grid keep the frames of the clip', () => {
  const tb = 4233600000n, g = Plan.grid('777', String(tb), String(tb * 3n), String(tb * 6n)); assert.deepEqual(g, [3n, 4n, 5n].map(k => 777n + tb * k));
});

test('Opacity stops at its limits and says so', () => { const p = make({ prop: OPACITY, a: { t: '0', v: 0 }, b: { t: String(4233600000n * 60n), v: 100 }, curve: Easing.named('back', 'out') }); assert.deepEqual(p.clipped, [0, 100]); assert.ok(p.want.every(v => v >= 0 && v <= 100)); assert.equal(make({ curve: Easing.named('back', 'out') }).clipped, null); });

test('a normal calculation is short', () => {
  const l = []; for (let i = 0; i < 300; i++) { const q = Library.FACTORY[i % Library.FACTORY.length], t = performance.now(); make({ curve: q.curve }, 90); l.push(performance.now() - t); } l.sort((a, b) => a - b);
  console.log(`plan of 90 frames: median ${l[150].toFixed(3)} ms, p95 ${l[285].toFixed(3)} ms`); assert.ok(l[150] < 5);
});

test('the Premiere script is plain old JavaScript in ASCII', () => {
  const s = fs.readFileSync(path.join(ROOT, 'host/curves.jsx'), 'utf8'); assert.ok(!/[^\x00-\x7f]/.test(s)); const bare = s.replace(/"(\\.|[^"\\])*"/g, '""');
  assert.ok(!/=>|`|\b(let|const|class)\s|\.(forEach|map|filter|indexOf|trim|includes|find|some|every|reduce)\(|JSON\.|Object\.(keys|assign|entries)|,\s*[}\]]/.test(bare));
  assert.ok(!/\b(var|function)\s+(native|long|short|int|double|float|char|byte|final|goto|public|private|package|static|boolean|abstract|enum|export|extends|import|super)\b|[,(]\s*(native|long|short|int|double|float|char|byte|final|goto)\s*[,)=]/.test(bare));
});

test('the panel only uses what Premiere Pro 2023 has', () => {
  const dir = path.join(ROOT, 'client'), files = fs.readdirSync(dir).filter(f => f.endsWith('.js')).map(f => path.join(dir, f)).concat(fs.readdirSync(path.join(dir, 'lib')).map(f => path.join(dir, 'lib', f)));
  for (const f of files) assert.ok(!/\.at\(|Object\.hasOwn|structuredClone|\.findLast|\.toSorted|\.replaceAll|Array\.fromAsync|require\('node:|\?\?=|\|\|=|&&=/.test(fs.readFileSync(f, 'utf8').replace(/w\.at\(|h\.at\(/g, '')), path.basename(f));
});
