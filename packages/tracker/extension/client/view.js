(function (root, make) { const V = make(); if (typeof window === 'undefined') module.exports = V; else root.View = V; })(this, () => {
  const MAX = 32, STEPS = [1, 2, 4, 8, 16, 32];
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const home = () => ({ zoom: 1, x: .5, y: .5 });
  const centre = (c, size, room) => size <= room ? .5 : clamp(c, room / size / 2, 1 - room / size / 2);

  function box(room, size, v) {
    const k = Math.min(room.w / size.w, room.h / size.h) * v.zoom, w = size.w * k, h = size.h * k;
    return { w: size.w, h: size.h, k, x: room.w / 2 - centre(v.x, w, room.w) * w, y: room.h / 2 - centre(v.y, h, room.h) * h };
  }
  const inside = (b, p) => [(p[0] - b.x) / b.k, (p[1] - b.y) / b.k];
  const outside = (b, p) => [b.x + p[0] * b.k, b.y + p[1] * b.k];

  function settle(room, size, v) {
    const b = box(room, size, v);
    return { zoom: v.zoom, x: centre(v.x, size.w * b.k, room.w), y: centre(v.y, size.h * b.k, room.h) };
  }
  function zoom(room, size, v, to, at) {
    const b = box(room, size, v), z = clamp(to, 1, MAX), k = b.k * z / v.zoom, p = at || [room.w / 2, room.h / 2], q = inside(b, p);
    return settle(room, size, { zoom: z, x: (q[0] * k + room.w / 2 - p[0]) / (size.w * k), y: (q[1] * k + room.h / 2 - p[1]) / (size.h * k) });
  }
  function pan(room, size, v, dx, dy) {
    const b = box(room, size, v), s = settle(room, size, v);
    return settle(room, size, { zoom: v.zoom, x: s.x - dx / (size.w * b.k), y: s.y - dy / (size.h * b.k) });
  }
  function factor(e) {
    const d = clamp(e.deltaY * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 100 : 1), -240, 240);
    return Math.exp(-d * (e.ctrlKey && Math.abs(d) < 50 ? .01 : .0022));
  }
  function pointer(e, cv) {
    const r = cv.getBoundingClientRect();
    return [(e.clientX - r.left) * cv.width / r.width, (e.clientY - r.top) * cv.height / r.height];
  }
  const label = z => Math.round(z * 100) + '%';
  return { MAX, STEPS, home, box, inside, outside, zoom, pan, factor, pointer, label, clamp };
});
