'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm');
const TICKS = 254016000000, MOTION = ['Posi\u00e7\u00e3o', 'Escala', 'Dimensionar largura', 'Dimensionar uniformemente', 'Rota\u00e7\u00e3o', 'Ponto de ancoragem', 'Filtro anti-cintila\u00e7\u00e3o', 'Corte \u00e0 esquerda', 'Corte superior', 'Corte \u00e0 direita', 'Corte inferior'];
const ENGLISH = ['Position', 'Scale', 'Scale Width', 'Uniform Scale', 'Rotation', 'Anchor Point', 'Anti-flicker Filter', 'Crop Left', 'Crop Top', 'Crop Right', 'Crop Bottom'];
const f32 = Math.fround;

class Time { constructor(t = '0') { this.ticks = String(t); } }
const collection = (l, n) => new Proxy(l, { get: (t, k) => k === 'numItems' || k === 'numTracks' ? t.length : t[k] });

class Param {
  constructor(world, name, value, o = {}) { Object.assign(this, { world, displayName: name, fixed: value, keys: null, limits: null, whole: false, list: false, eased: null }, o); this.two = Array.isArray(value); }
  areKeyframesSupported() { return this.locked !== true; }
  isTimeVarying() { return !!this.keys; }
  store(v) { if (this.two) return [Math.round(v[0] * 1e7) / 1e7, Math.round(v[1] * 1e7) / 1e7]; if (this.whole) v = Math.trunc(v); return this.limits ? Math.min(this.limits[1], Math.max(this.limits[0], v)) : v; }
  getKeys() { return this.keys && this.keys.length ? this.keys.map(k => new Time(k.t)) : null; }
  find(t) { return (this.keys || []).find(k => k.t === t.ticks); }
  getValueAtKey(t) { const k = this.find(t); return k ? (this.two ? k.v.slice() : k.v) : this.two ? [0, 0] : 0; }
  addKey(t) { this.world.touch('add'); if (!this.keys) this.keys = []; if (!this.find(t)) { this.keys.push({ t: t.ticks, v: this.two ? [0, 0] : 0, type: 0 }); this.keys.sort((a, b) => (BigInt(a.t) < BigInt(b.t) ? -1 : 1)); } }
  setValueAtKey(t, v) { this.world.touch('set'); const k = this.find(t); if (k) k.v = this.store(v); }
  setInterpolationTypeAtKey(t, type) { this.world.touch('type'); const k = this.find(t); if (k) k.type = type; }
  removeKey(t) { this.world.touch('remove'); this.keys = this.keys.filter(k => k.t !== t.ticks); }
  tangent(i, side) {
    const l = this.keys, k = l[i], a = l[i - 1], b = l[i + 1];
    if (k.flat) return [0, 0];
    const p = a || k, n = b || k;
    return [(n.v[0] - p.v[0]) / 6 * side, (n.v[1] - p.v[1]) / 6 * side];
  }
  getValueAtTime(t) {
    if (!this.keys || !this.keys.length) return this.fixed;
    const x = Number(t.ticks), l = this.keys;
    if (x <= Number(l[0].t)) return l[0].v;
    if (x >= Number(l[l.length - 1].t)) return l[l.length - 1].v;
    let i = 0;
    while (Number(l[i + 1].t) <= x) i++;
    const a = l[i], b = l[i + 1];
    let u = (x - Number(a.t)) / (Number(b.t) - Number(a.t));
    if (a.type === 4 || this.list || this.wild) return a.v;
    if (a.type === 5 || b.type === 5) u = a.type === 5 && b.type === 5 ? u * u * (3 - 2 * u) : a.type === 5 ? u * u : u * (2 - u);
    if (!this.two) return f32(a.v + (b.v - a.v) * u);
    const o = this.tangent(i, 1), n = this.tangent(i + 1, -1), P = [a.v, [a.v[0] + o[0], a.v[1] + o[1]], [b.v[0] + n[0], b.v[1] + n[1]], b.v];
    const at = z => { const w = 1 - z; return [0, 1].map(q => w * w * w * P[0][q] + 3 * w * w * z * P[1][q] + 3 * w * z * z * P[2][q] + z * z * z * P[3][q]); };
    let total = 0, last = P[0];
    const steps = [0];
    for (let q = 1; q <= 60; q++) { const v = at(q / 60); total += Math.hypot(v[0] - last[0], v[1] - last[1]); steps.push(total); last = v; }
    if (!total) return a.v.slice();
    let q = 0;
    while (q < 59 && steps[q + 1] < total * u) q++;
    return at((q + (total * u - steps[q]) / (steps[q + 1] - steps[q] || 1)) / 60).map(f32);
  }
  put(l, type = 0) { this.keys = l.map(k => ({ t: String(k[0]), v: k[1], type: k[2] === undefined ? type : k[2] })); return this; }
}

function meter(world) {
  const inner = new WeakMap(), open = v => inner.get(v) || v;
  const close = v => Array.isArray(v) ? v.every(q => typeof q !== 'object') ? v : v.map(close) : v && typeof v === 'object' ? wrap(v) : v;
  const wrap = o => { const p = new Proxy(o, { get(t, k) { if (typeof k === 'symbol') return t[k]; const v = t[k]; if (typeof v === 'function') return (...a) => { world.ops++; return close(v.apply(t, a.map(open))); }; world.ops++; return Array.isArray(v) || (v && typeof v === 'object') ? wrap(v) : v; }, set(t, k, v) { world.ops++; t[k] = v; return true; } }); inner.set(p, o); return p; };
  return { wrap, Time: function () { return wrap(new Time()); } };
}

class World {
  constructor({ metered = false, version = '26.0.0', english = true, fps = null, tb = 4233600000, w = 1920, h = 1080, project = '/x/Test.prproj' } = {}) {
    Object.assign(this, { version, english, tb, w, h, writes: 0, failAt: 0, calls: [], ops: 0, next: 1, before: null, delay: 0, dead: false, playhead: '0' });
    this.sequences = [this.sequence('Main')];
    this.active = this.sequences[0];
    this.projectId = 'p-1'; this.path = project;
    const me = this, major = parseInt(version, 10);
    const app = {
      version, project: {
        get documentID() { return me.projectId; }, get path() { return me.path; },
        get activeSequence() {
          const s = me.active;
          return s && { sequenceID: s.id, timebase: String(me.tb), frameSizeHorizontal: me.w, frameSizeVertical: me.h, getPlayerPosition: () => new Time(me.playhead), getSelection: () => s.selection.slice(), videoTracks: collection(s.tracks.map(t => { const o = { clips: collection(t.clips) }; if (major >= 23) o.isLocked = () => t.locked; return o; })) };
        },
      },
    };
    const m = metered ? meter(this) : null;
    this.context = vm.createContext({ app: m ? m.wrap(app) : app, Time: m ? m.Time : Time, File: class { constructor(f) { this.f = f; } open() { return fs.existsSync(this.f); } read() { return fs.readFileSync(this.f, 'utf8'); } close() {} } });
    vm.runInContext(fs.readFileSync(World.jsx, 'utf8'), this.context, { filename: 'curves.jsx' });
    this.major = major;
  }
  touch(kind) { this.writes++; if (this.onwrite) this.onwrite(kind, this.writes); if (this.failAt && this.writes === this.failAt) { if (!this.stay) this.failAt = 0; throw new Error('Premiere said no'); } }
  sequence(name) { return { id: 'seq-' + name, tracks: [{ clips: [], locked: false }, { clips: [], locked: false }], selection: [] }; }
  effect(matchName, names, values, opts = {}) { return { matchName, displayName: opts.name || matchName, properties: collection(names.map((n, i) => new Param(this, n, values[i], opts[i] || {}))) }; }
  clip({ start = 0, length = 600, inPoint = 0, track = 0, audio = false, seq = this.active } = {}) {
    const n = this.major >= 25 ? 11 : 7, names = (this.english ? ENGLISH : MOTION).slice(0, n), t = k => new Time(BigInt(this.tb) * BigInt(k));
    const c = {
      nodeId: 'node-' + this.next++, name: 'Clip.mp4', mediaType: audio ? 'Audio' : 'Video', start: t(start), end: t(start + length), inPoint: t(inPoint), outPoint: t(inPoint + length), rate: 1, back: false, getSpeed() { return this.rate; }, isSpeedReversed() { return this.back; },
      components: collection([this.effect('AE.ADBE Opacity', [this.english ? 'Opacity' : 'Opacidade', 'Blend Mode'], [100, 18], { name: 'Opacity', 0: { limits: [0, 100] }, 1: { list: true } }), this.effect('AE.ADBE Motion', names, [[0.5, 0.5], 100, 100, true, 0, [0.5, 0.5], 0, 0, 0, 0, 0].slice(0, n), { name: this.english ? 'Motion' : 'Movimento', 1: { limits: [0, 10000] } })]),
    };
    c.position = c.components[1].properties[0]; c.scale = c.components[1].properties[1]; c.rotation = c.components[1].properties[4]; c.opacity = c.components[0].properties[0]; c.blend = c.components[0].properties[1];
    seq.tracks[track].clips.push(c);
    return c;
  }
  transform(c) { const e = this.effect('AE.ADBE Geometry2', ['Anchor Point', 'Position', 'Uniform Scale', 'Scale Height', 'Scale Width', 'Skew', 'Skew Axis', 'Rotation', 'Opacity'], [[0.5, 0.5], [0.5, 0.5], true, 100, 100, 0, 0, 0, 100], { name: 'Transform' }); c.components.push(e); return e; }
  copy(c, o = {}) {
    const n = this.clip(o);
    c.components.forEach((e, i) => { if (!n.components[i]) n.components.push(this.effect(e.matchName, e.properties.map(p => p.displayName), e.properties.map(p => p.fixed), { name: e.displayName })); e.properties.forEach((p, j) => { if (p.keys) n.components[i].properties[j].keys = JSON.parse(JSON.stringify(p.keys)); }); });
    n.inPoint = new Time(c.inPoint.ticks); n.outPoint = new Time(c.outPoint.ticks);
    return n;
  }
  t(frame) { return BigInt(this.tb) * BigInt(frame); }
  frames(p, l, type) { return p.put(l.map(k => [this.t(k[0]), k[1], k[2]]), type); }
  select(...l) { this.active.selection = l; return this; }
  at(frame) { this.playhead = String(this.t(frame)); return this; }
  raw(name, a) { const text = JSON.stringify(a).replace(/[\u007f-\uffff]/g, c => '\\u' + ('0000' + c.charCodeAt(0).toString(16)).slice(-4)); return JSON.parse(vm.runInContext(`ORSTED_CV.${name}(${text})`, this.context)); }
  async call(name, a) {
    this.calls.push(name);
    if (this.delay) await new Promise(r => setTimeout(r, this.delay));
    if (this.before) await this.before(name, a);
    if (this.dead) { if (this.dead === 'after') this.raw(name, a); return new Promise(() => {}); }
    return this.raw(name, a);
  }
  dump(p) { return JSON.stringify(p.keys); }
  values(p) { return (p.keys || []).map(k => [Number(BigInt(k.t) / BigInt(this.tb)), k.v]); }
}
World.jsx = path.join(process.env.ORSTED_CURVES || path.join(__dirname, '../extension'), 'host/curves.jsx');
module.exports = { World, Time, Param, TICKS };
