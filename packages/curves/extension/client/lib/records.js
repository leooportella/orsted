'use strict';
const fs = require('fs'), path = require('path');
const Disk = require('./disk.js');
const FORM = /^([a-z0-9]+)\.(\d+)\.json$/, MOST = 6000;
const near = (a, b) => Array.isArray(a) ? Array.isArray(b) && Math.abs(a[0] - b[0]) < 3e-6 && Math.abs(a[1] - b[1]) < 3e-6 : Math.abs(a - b) <= Math.max(2e-4, Math.abs(b) * 3e-6);
const value = (v, two) => two ? Array.isArray(v) && v.length === 2 && v.every(Number.isFinite) : Number.isFinite(v);
const point = (q, two) => Array.isArray(q) && q.length === 2 && /^-?\d+$/.test(q[0]) && value(q[1], two);
const mark = (t, v) => t + '|' + (Array.isArray(v) ? v.map(x => x.toFixed(4)).join(':') : v.toFixed(2));

function valid(r) {
  return !!r && r.v === 1 && typeof r.id === 'string' && ['pending', 'applied', 'restored'].includes(r.state) && typeof r.seq === 'string' && typeof r.clip === 'string' && typeof r.m === 'string' && Number.isInteger(r.n) && Number.isInteger(r.i)
    && Array.isArray(r.points) && r.points.every(q => point(q, r.two)) && Array.isArray(r.was) && r.was.every(q => point(q, r.two)) && r.base && r.a && r.b && point([r.a.t, r.a.v], r.two) && point([r.b.t, r.b.v], r.two);
}

function create(home) {
  const dir = path.join(home, 'records'), all = new Map();
  let prints = new Map(), dirty = true;

  function refresh() {
    let names;
    try { names = fs.readdirSync(dir); } catch (e) { all.clear(); dirty = true; return; }
    const best = new Map();
    for (const n of names) { const m = FORM.exec(n); if (m && (!best.has(m[1]) || best.get(m[1]) < +m[2])) best.set(m[1], +m[2]); }
    for (const id of [...all.keys()]) if (!best.has(id)) { all.delete(id); dirty = true; }
    for (const [id, rev] of best) {
      const has = all.get(id);
      if (has && has.rev === rev) continue;
      const file = path.join(dir, id + '.' + rev + '.json');
      let r = null;
      try { r = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) {}
      if (!valid(r) || r.id !== id) { try { fs.renameSync(file, file + '.damaged'); } catch (e) {} all.delete(id); dirty = true; continue; }
      r.rev = rev; all.set(id, r); dirty = true;
    }
  }

  function put(r) {
    const old = all.get(r.id), n = Object.assign({}, r, { rev: (old ? old.rev : r.rev || 0) + 1 });
    if (!valid(n)) throw new Error('The record is not valid.');
    Disk.save(path.join(dir, n.id + '.' + n.rev + '.json'), n);
    if (old) try { fs.unlinkSync(path.join(dir, old.id + '.' + old.rev + '.json')); } catch (e) {}
    all.set(n.id, n); dirty = true;
    if (all.size > MOST) sweep();
    return n;
  }

  function remove(id) { const r = all.get(id); if (!r) return; try { fs.unlinkSync(path.join(dir, id + '.' + r.rev + '.json')); } catch (e) {} all.delete(id); dirty = true; }
  function sweep() { [...all.values()].filter(r => r.state === 'restored').sort((a, b) => a.at - b.at).slice(0, all.size - MOST + 200).forEach(r => remove(r.id)); }
  const of = (seq, clip) => [...all.values()].filter(r => r.seq === seq && r.clip === clip && (r.points.length || r.was.length));

  function twin(p, a, b, two, own) {
    if (dirty) {
      prints = new Map(); dirty = false;
      for (const r of all.values()) { const l = r.points; for (let k = 0; k + 1 < l.length; k++) { const s = r.m + '/' + r.i + '/' + mark(l[k][0], l[k][1]); if (!prints.has(s)) prints.set(s, []); prints.get(s).push([r, k]); } for (const [q, e] of [[l[0], r.a], [l[l.length - 1], r.b]]) if (q) { const s = r.m + '/' + r.i + '/~' + mark(q[0], q[1]); if (!prints.has(s)) prints.set(s, []); prints.get(s).push([r, e]); } }
    }
    const base = p.m + '/' + p.i + '/';
    for (const [r, k] of prints.get(base + mark(a.t, a.v)) || []) if (r.two === two && !own(r) && r.points[k + 1][0] === b.t && near(r.points[k + 1][1], b.v)) return r;
    for (const [q, other] of [[a, b], [b, a]]) for (const [r, e] of prints.get(base + '~' + mark(q.t, q.v)) || []) if (r.two === two && !own(r) && e.t === other.t) return r;
    return null;
  }

  return { dir, refresh, put, remove, of, twin, get: id => all.get(id), size: () => all.size };
}

function reach(r) { const l = r.points.concat(r.was).map(q => BigInt(q[0])); if (!l.length) return null; let lo = l[0], hi = l[0]; for (const t of l) { if (t < lo) lo = t; if (t > hi) hi = t; } return { from: String(lo), to: String(hi) }; }

function match(r, run) {
  const { from, to } = reach(r), lo = BigInt(from), hi = BigInt(to), inner = run.keys.filter(k => BigInt(k.t) >= lo && BigInt(k.t) <= hi), first = run.keys[0], last = run.keys[run.keys.length - 1];
  const a = !run.open && first && BigInt(first.t) < lo ? first : null, b = !run.end && last && BigInt(last.t) > hi ? last : null;
  const has = l => { const m = new Map(l.map(q => [q[0], q[1]])); return k => m.has(k.t) && near(k.v, m.get(k.t)); };
  const now = has(r.points), was = has(r.was), mine = inner.filter(k => now(k) || was(k));
  if (!mine.length) return { state: 'gone' };
  if (!a || !b || mine.length !== inner.length) return { state: 'conflict', a, b };
  const equal = l => l.length === inner.length && l.every((q, i) => q[0] === inner[i].t && near(inner[i].v, q[1]));
  const keys = inner.map(k => [k.t, k.v]);
  if (equal(r.points)) return { state: 'intact', a, b, keys };
  if (r.state === 'pending') return { state: 'mixed', a, b, keys };
  return { state: 'conflict', a, b };
}

module.exports = { create, match, reach, near, valid };
