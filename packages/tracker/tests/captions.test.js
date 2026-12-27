const test = require('node:test'), assert = require('node:assert'), path = require('node:path');
const C = require(path.join(__dirname, '../extension/client/captions.js'));
const W = 1920, H = 1080, TB = 100;
const close = (a, b, e = 1e-6) => a.forEach((v, i) => assert.ok(Math.abs(v - b[i]) < e, `${a} / ${b}`));
const layer = o => Object.assign({ inPoint: 0, positionMid: [.5, .5], scaleMid: 100, outer: { position: [.5, .5], anchor: [.5, .5], scaleX: 100, scaleY: 100, rotation: 0 } }, o);
const screen = (p, put, local) => { const m = p.m, c = [put.position[0] + local[0], put.position[1] + local[1]], z = m.inn([0, 0]), d = m.out([c[0] - z[0], c[1] - z[1]]); return d; };

test('the ink of a text lands on the target at any size', () => {
  for (const outer of [undefined, { position: [.4, .7], anchor: [.5, .5], scaleX: 80, scaleY: 80, rotation: 0 }, { position: [.6, .3], anchor: [.2, .9], scaleX: 150, scaleY: 90, rotation: 30 }]) {
    const now = layer(outer ? { outer } : {}), centre = [900, 860], p = C.piece(now, now, [700, 820, 1100, 900], centre, W, H);
    for (const f of [.4, 1, 2.5]) close(screen(p, C.place(p, [300, 200], f, C.own(p, 5, TB, W, H)), [p.v[0] * f, p.v[1] * f]), [300, 200], 1e-6);
  }
});

test('reading an attached text again gives the same layout', () => {
  const base = layer({ positionMid: [.5, .8] }), a = C.piece(base, base, [700, 820, 1100, 900], [900, 860], W, H), put = C.place(a, [500, 300], 1.6, C.own(a, 0, TB, W, H));
  const now = layer({ positionMid: [put.position[0] / W, put.position[1] / H], scaleMid: put.scale }), b = C.piece(now, base, [180, 236, 820, 364], [500, 300], W, H);
  close(b.v, a.v); close(b.rel, a.rel);
});

test('the animation of the preset is kept', () => {
  const o = layer({ scales: [0, 60, 120, 100, 100], positions: [[.5, .6], [.5, .55], [.5, .5], [.5, .5], [.5, .5]] }), p = C.piece(o, o, [700, 820, 1100, 900], [900, 860], W, H);
  assert.deepEqual([0, 1, 2, 4].map(k => C.place(p, [500, 300], .5, C.own(p, k, TB, W, H)).scale), [0, 30, 60, 50]);
  close([C.place(p, [500, 300], .5, C.own(p, 0, TB, W, H)).position[1] - C.place(p, [500, 300], .5, C.own(p, 4, TB, W, H)).position[1]], [54]);
  const cut = Object.assign({}, o, { inPoint: 2 * TB });
  assert.equal(C.own(C.piece(cut, o, [700, 820, 1100, 900], [900, 860], W, H), 0, TB, W, H).s, 120);
});

test('texts share one line, whatever their letters', () => {
  close(C.line([[100, 800, 300, 860], [100, 800, 500, 880], [0, 805, 90, 860]]).map(q => q[1]), [832.5, 832.5, 832.5]);
  close(C.line([[100, 800, 300, 860], [100, 800, 300, 860], [0, 100, 90, 160]]).map(q => q[1]), [830, 830, 130]);
});

test('the shared line survives when the texts are already apart', () => {
  const boxes = [[700, 820, 1100, 880], [600, 820, 1200, 900], [750, 825, 1000, 880]], mid = b => [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2];
  for (const outer of [undefined, { position: [.4, .7], anchor: [.5, .5], scaleX: 80, scaleY: 80, rotation: 10 }]) {
    const base = layer(outer ? { outer } : {}), a = C.level(boxes.map(b => C.piece(base, base, b, mid(b), W, H)), W, H), spots = [[500, 300], [900, 420], [1300, 200]], sizes = [.6, 1, 1.8];
    const again = C.level(a.map((p, i) => {
      const q = C.place(p, spots[i], sizes[i], C.own(p, 0, TB, W, H)), now = Object.assign({}, base, { positionMid: [q.position[0] / W, q.position[1] / H], scaleMid: q.scale }), b = p.rel.map((v, j) => v * sizes[i] + spots[i][j % 2]);
      return C.piece(now, base, b, mid(b), W, H);
    }), W, H);
    again.forEach((p, i) => { close(p.v, a[i].v, 1e-6); close(p.rel, a[i].rel, 1e-6); });
  }
});

test('texts stay inside the frame', () => {
  const t = C.inside([10, 5], [-200, -40, 200, 40], 1.5, W, H);
  assert.ok(t[0] - 300 >= 0 && t[1] - 60 >= 0);
  assert.equal(C.inside([10, 500], [-2000, -40, 2000, 40], 1, W, H)[0], 960);
  assert.deepEqual(C.inside([960, 540], [-200, -40, 200, 40], 1, W, H), [960, 540]);
});

test('edits made by hand are noticed', () => {
  const k = { varying: true, keys: [[0, [.5, .5]], [900000, [.6, .5]]] };
  assert.ok(C.near(k, JSON.parse(JSON.stringify(k))) && !C.near(k, { varying: false, value: [.5, .5] }) && !C.near(k, { varying: true, keys: [[0, [.5, .5]], [900000, [.65, .5]]] }));
});
