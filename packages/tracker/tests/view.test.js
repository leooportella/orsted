const test = require('node:test'), assert = require('node:assert'), path = require('node:path');
const View = require(path.join(__dirname, '../extension/client/view.js'));

const ROOMS = [[300, 90], [380, 420], [760, 840], [1320, 700], [2561, 1441], [97, 1311]], SIZES = [[1920, 1080], [1080, 1920], [1080, 1080], [3840, 2160], [7680, 4320], [320, 240], [720 * 16 / 15, 576]];
const ZOOMS = [1, 1.0001, 1.37, 2, 5.5, 16, 32], near = (a, b, e, m) => assert.ok(Math.abs(a - b) <= e, `${m || ''} ${a} ${b}`);
let seed = 7;
const rnd = () => (seed = seed * 16807 % 2147483647) / 2147483647;
const every = f => { for (const [w, h] of ROOMS) for (const [x, y] of SIZES) for (const z of ZOOMS) f({ w, h }, { w: x, h: y }, z); };

test('at Fit the frame is where it always was', () => {
  for (const [w, h] of ROOMS) for (const [x, y] of SIZES) {
    const b = View.box({ w, h }, { w: x, h: y }, View.home()), k = Math.min(w / x, h / y);
    near(b.k, k, 0); near(b.x, (w - x * k) / 2, 1e-9); near(b.y, (h - y * k) / 2, 1e-9);
  }
});

test('a pixel of the source goes to the screen and comes back, at every zoom, place, panel and format', () => {
  let n = 0;
  every((room, size, z) => {
    for (let i = 0; i < 12; i++) {
      const b = View.box(room, size, { zoom: z, x: rnd() * 1.4 - .2, y: rnd() * 1.4 - .2 }), p = [rnd() * size.w, rnd() * size.h], q = View.inside(b, View.outside(b, p));
      near(q[0], p[0], 1e-6); near(q[1], p[1], 1e-6); n++;
    }
  });
  assert.ok(n > 3000);
});

test('zooming keeps the pixel under the cursor, unless the edge of the frame arrives', () => {
  every((room, size, z) => {
    let v = View.zoom(room, size, View.home(), 6, [rnd() * room.w, rnd() * room.h]);
    const p = [rnd() * room.w, rnd() * room.h], a = View.inside(View.box(room, size, v), p), t = View.zoom(room, size, v, z, p), b = View.box(room, size, t), c = View.inside(b, p);
    const edge = k => { const s = [size.w, size.h][k] * b.k, r = [room.w, room.h][k], o = [b.x, b.y][k]; return s <= r + 1e-6 || Math.abs(o) < 1e-6 || Math.abs(o + s - r) < 1e-6; };
    for (const k of [0, 1]) if (!edge(k)) near(c[k], a[k], 1e-6);
  });
});

test('moving follows the hand and never shows an empty side', () => {
  every((room, size, z) => {
    let v = { zoom: z, x: .5, y: .5 };
    for (let i = 0; i < 20; i++) {
      const a = View.box(room, size, v), dx = (rnd() - .5) * 300, dy = (rnd() - .5) * 300;
      v = View.pan(room, size, v, dx, dy);
      const b = View.box(room, size, v);
      for (const [o, was, s, r, d] of [[b.x, a.x, size.w * b.k, room.w, dx], [b.y, a.y, size.h * b.k, room.h, dy]]) {
        if (s <= r) near(o, (r - s) / 2, 1e-6);
        else { assert.ok(o <= 1e-6 && o + s >= r - 1e-6); near(o, Math.max(r - s, Math.min(0, was + d)), 1e-6); }
      }
    }
  });
});

test('a long mix of zoom and movement does not drift, and Fit undoes all of it', () => {
  const room = { w: 760, h: 840 }, size = { w: 1080, h: 1920 };
  let v = View.home();
  for (let i = 0; i < 5000; i++) v = i % 3 ? View.pan(room, size, v, (rnd() - .5) * 90, (rnd() - .5) * 90) : View.zoom(room, size, v, v.zoom * Math.exp((rnd() - .5) * .6), [rnd() * room.w, rnd() * room.h]);
  const b = View.box(room, size, v), q = View.inside(b, View.outside(b, [512.25, 1700.75]));
  near(q[0], 512.25, 1e-6); near(q[1], 1700.75, 1e-6);
  assert.deepEqual(View.zoom(room, size, v, 1), View.home());
});

test('resizing the panel keeps the same place in the middle', () => {
  const size = { w: 1920, h: 1080 }, v = { zoom: 8, x: .31, y: .62 };
  for (const [w, h] of [[300, 90], [760, 840], [1320, 700]]) { const c = View.inside(View.box({ w, h }, size, v), [w / 2, h / 2]); near(c[0], .31 * 1920, 1e-6); near(c[1], .62 * 1080, 1e-6); }
});

test('the same source pixel gives the same position at every zoom, with whole screen pixels and any display density', () => {
  for (const d of [1, 1.25, 1.5, 2, 3]) for (const z of [4, 8, 16, 32]) {
    const css = { left: 13.5, top: 71.25, width: 380, height: 420 }, cv = { width: Math.round(380 * d), height: Math.round(420 * d), getBoundingClientRect: () => css }, room = { w: cv.width, h: cv.height }, size = { w: 1080, h: 1920 }, p = [401.5, 1291.5];
    const v = View.zoom(room, size, { zoom: z, x: p[0] / size.w, y: p[1] / size.h }, z), b = View.box(room, size, v), at = View.outside(b, p);
    const e = { clientX: Math.round(css.left + at[0] * css.width / cv.width), clientY: Math.round(css.top + at[1] * css.height / cv.height) }, q = View.inside(b, View.pointer(e, cv));
    near(q[0], p[0], .51 * d / b.k); near(q[1], p[1], .51 * d / b.k);
  }
});

test('the wheel has a limit, goes back by the same amount, and pinching is finer', () => {
  const f = (deltaY, more) => View.factor(Object.assign({ deltaY, deltaMode: 0, ctrlKey: false }, more));
  near(f(100) * f(-100), 1, 1e-12); assert.ok(f(-100) > 1.2 && f(-100) < 1.3 && f(-9999) < 1.75);
  near(f(-3, { deltaMode: 1 }), f(-48), 1e-12); assert.ok(f(-2, { ctrlKey: true }) > 1.015);
  const r = { w: 100, h: 100 }; assert.equal(View.zoom(r, r, View.home(), 9999).zoom, View.MAX); assert.equal(View.zoom(r, r, View.home(), .01).zoom, 1); assert.ok(View.MAX >= 16);
});
