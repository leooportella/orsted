'use strict';
const crypto = require('crypto');
const Easing = require('./easing.js'), Plan = require('./plan.js'), Records = require('./records.js'), Library = require('./library.js'), Disk = require('./disk.js');
const SAY = {
  NO_PROJECT: 'Open a project', NO_SEQUENCE: 'Open a sequence', NONE: 'Select a clip', MANY: 'Select only one clip', LOCKED: 'Unlock the track of this clip', SPEED: 'Curves works on clips at 100% speed', OUTSIDE_CLIP: 'Move the playhead over the clip',
  BETWEEN: 'Move the playhead between two keyframes', ON_KEY: 'Move the playhead between two keyframes', SHORT: 'These keyframes are too close together', STILL: 'Both keyframes have the same value', HOLD: 'These keyframes are set to Hold',
  BENT: 'This path is curved. Set the keyframes to Spatial Interpolation > Linear first', CONFLICT: 'These keyframes changed after the curve was applied. Remove the points between them to start again', COPY: 'This clip is a copy, so its curve is not linked yet', CHOOSE: 'Choose a property',
  MOVED: 'The selection or the playhead changed. Nothing was applied', CHANGED: 'The keyframes changed. Nothing was applied. Try again', BUSY: 'Another change is still running', TIMEOUT: 'Premiere did not answer. Check the clip, then try again', WAIT: 'Premiere is busy, so nothing was applied. Try again', DISK: 'The restore data could not be saved, so nothing was applied. Check the free disk space',
  VALUES: 'Premiere did not keep these values, so nothing was changed', MOTION: 'Premiere plays this part differently, so nothing was changed', NEIGHBOUR: 'This would move the next keyframes too. Set the keyframes to Spatial Interpolation > Linear first', OUTSIDE: 'Other keyframes would change, so nothing was changed',
  ANCHORS: 'Your keyframes would change, so nothing was changed', WRITE: 'Premiere refused the change, so nothing was changed', HOST: 'Premiere could not do this', PARTIAL: 'Premiere stopped halfway. Press Restore, or undo in Premiere', RESTORE: 'The original movement could not be confirmed, so nothing was changed', NOTHING: 'There is no curve to restore here',
};
const HARMLESS = ['WAIT', 'MOVED', 'CHANGED', 'LOCKED', 'SPEED', 'NO_PROJECT', 'NO_SEQUENCE'];

class Halt extends Error { constructor(code, detail) { super(SAY[code] || SAY.HOST); this.code = code; this.detail = detail || ''; } }
const pid = p => p.m + '/' + p.n + '/' + p.i;
const PROBLEM = { still: 'STILL', hold: 'HOLD', bent: 'BENT' };

function create({ call, home, log = () => {}, now = Date.now, wait = 120000, glance = 30000, queue = 15000 }) {
  const records = Records.create(home), library = Library.create(home);
  let busy = false, last = null, deep = false, slow = false;

  function ask(name, arg, ms = wait) {
    return new Promise((ok, no) => {
      const t = setTimeout(() => no(new Halt('TIMEOUT')), ms);
      Promise.resolve(call(name, arg)).then(r => { clearTimeout(t); if (r && r.error && r.clean === undefined) no(new Halt(SAY[r.error] ? r.error : 'HOST', r.detail)); else ok(r); }, e => { clearTimeout(t); no(e instanceof Halt ? e : new Halt('HOST', String(e && e.message || e))); });
    });
  }

  const asks = l => ({ runs: l.map(r => { const n = r.points.length, o = Object.assign({ id: r.id, m: r.m, n: r.n, i: r.i }, Records.reach(r)); return deep || !slow || r.state !== 'applied' || !r.total || !n ? o : Object.assign(o, { total: r.total, size: n, a: r.a, b: r.b, probe: [...new Set([0, 0.25, 0.5, 0.75, 1].map(k => Math.round(k * (n - 1))))].map(k => [k, r.points[k][0], r.points[k][1]]) }); }) });

  async function context() {
    records.refresh();
    const t0 = now(), guess = last ? records.of(last.seq, last.clip) : [], c = await ask('context', guess.length ? Object.assign(asks(guess), { only: last }) : {}, glance);
    slow = now() - t0 > 350;
    if (!c || c.api !== 2) throw new Halt('HOST');
    if (!c.clip) return c;
    last = { seq: c.seq.id, clip: c.clip.id };
    if (c.asked) { deep = false; return c; }
    const own = records.of(c.seq.id, c.clip.id);
    if (!own.length) return c;
    const again = await ask('context', asks(own), glance);
    if (!again.clip || again.clip.id !== c.clip.id || again.seq.id !== c.seq.id) return context();
    deep = false;
    return again;
  }

  function candidates(c) {
    const mine = p => r => r.seq === c.seq.id && r.clip === c.clip.id && r.m === p.m && r.i === p.i && r.n === p.n;
    const out = [], here = BigInt(Math.round(c.clip.here)), size = { w: c.seq.w, h: c.seq.h };
    for (const p of c.props) {
      const base = { id: pid(p), prop: p, name: Plan.name(p), size };
      let done = false;
      for (const run of p.runs || []) {
        const r = records.get(run.id);
        if (!r) continue;
        const m = run.untouched ? { state: 'intact', a: r.a, b: r.b, keys: r.points } : Records.match(r, run);
        if (m.state === 'gone') continue;
        if (m.state === 'intact' && !run.untouched) r.total = p.keys;
        const { from, to } = Records.reach(r), lo = m.a ? BigInt(m.a.t) : BigInt(from), hi = m.b ? BigInt(m.b.t) : BigInt(to);
        if (!(here > lo && here < hi)) continue;
        done = true;
        out.push(Object.assign({}, base, m.state === 'conflict' ? { problem: 'CONFLICT', a: m.a || r.a, b: m.b || r.b } : { a: m.a, b: m.b, record: r, expect: m.keys, native: r.base.native, applied: true, mixed: m.state === 'mixed' }));
        break;
      }
      if (done) continue;
      if (p.on) {
        const twin = p.a && records.twin(p, p.a, p.on, p.two, mine(p)) || p.b && records.twin(p, p.on, p.b, p.two, mine(p));
        if (p.a || p.b) out.push(Object.assign({}, base, twin ? { problem: 'COPY', source: twin.id } : { problem: 'ON_KEY' }));
        continue;
      }
      if (!p.a || !p.b) continue;
      const q = Object.assign({}, base, { a: p.a, b: p.b, expect: [] }), twin = records.twin(p, p.a, p.b, p.two, mine(p));
      if (twin) { q.problem = 'COPY'; q.source = twin.id; out.push(q); continue; }
      if (!Plan.grid(c.clip.inPoint, c.seq.tb, p.a.t, p.b.t).length) { q.problem = 'SHORT'; out.push(q); continue; }
      const s = Plan.shape(p, size, p.a, p.b, p.samples, p.times);
      if (PROBLEM[s]) q.problem = PROBLEM[s]; else q.native = s;
      out.push(q);
    }
    return out;
  }

  function judge(c) {
    const no = code => ({ code, text: SAY[code], options: [], context: c });
    if (c.count === 0) return no('NONE');
    if (c.count > 1) return no('MANY');
    if (c.clip.locked) return no('LOCKED');
    if (!c.clip.even) return no('SPEED');
    if (!c.clip.inside) return no('OUTSIDE_CLIP');
    const l = candidates(c), good = l.filter(q => !q.problem), bad = l.filter(q => q.problem);
    const known = q => !!(Plan.NAMES[q.prop.m] && Plan.NAMES[q.prop.m][q.prop.i]);
    if (!good.length) {
      const order = ['CONFLICT', 'COPY', 'BENT', 'SHORT', 'STILL', 'HOLD', 'ON_KEY'], w = bad.filter(q => known(q) || q.problem !== 'HOLD').sort((x, y) => order.indexOf(x.problem) - order.indexOf(y.problem))[0], r = no(w ? w.problem : 'BETWEEN');
      if (w) { r.about = w.name; if (w.problem === 'COPY') r.copy = l.filter(q => q.problem === 'COPY').map(q => q.id); if (w.problem !== 'ON_KEY') r.text = SAY[w.problem]; }
      return r;
    }
    const skipped = bad.filter(q => known(q) && ['BENT', 'CONFLICT', 'COPY'].includes(q.problem)).map(q => ({ name: q.name, code: q.problem, text: SAY[q.problem] }));
    return { code: 'READY', text: '', options: good, skipped, context: c };
  }

  const token = s => s.context && s.context.clip ? { seq: s.context.seq.id, clip: s.context.clip.id, spans: s.options.map(q => q.id + '@' + q.a.t + '-' + q.b.t) } : null;

  async function look() {
    try { const s = judge(await context()); s.token = token(s); return s; } catch (e) { return { code: e.code || 'HOST', text: e.message, options: [], token: null }; }
  }

  function pick(s, ids, held) {
    if (s.code !== 'READY') throw Object.assign(new Halt(s.code), { message: s.text });
    let l = s.options;
    if (ids && ids.length) { l = ids.map(i => s.options.find(q => q.id === i)); if (l.some(q => !q)) throw new Halt('MOVED'); } else if (l.length > 1) throw new Halt('CHOOSE');
    if (held && (held.seq !== s.context.seq.id || held.clip !== s.context.clip.id || l.some(q => !held.spans.includes(q.id + '@' + q.a.t + '-' + q.b.t)))) throw new Halt('MOVED');
    if (new Set(l.map(q => q.a.t + '-' + q.b.t)).size > 1) throw new Halt('CHOOSE');
    return l;
  }

  const same = (a, b) => a.length === b.length && a.every((q, i) => q[0] === b[i][0] && Records.near(b[i][1], q[1]));
  const allow = (q, tol) => q.prop.two ? tol * 1.25 + 0.05 : tol * 1.25 + 1e-4 * Math.max(1, Math.abs(q.a.v), Math.abs(q.b.v));

  function item(q, points, check, tol) {
    const p = q.prop;
    return { m: p.m, n: p.n, i: p.i, a: q.a, b: q.b, w: q.size.w, h: q.size.h, expect: q.expect, put: points, check, allow: allow(q, tol), quiet: p.two ? 0.35 : Math.max(1e-3, Math.abs(q.a.v) * 1e-5, Math.abs(q.b.v) * 1e-5) };
  }

  async function commit(s, l, items, curve, job) {
    const c = s.context, before = l.map(q => q.record || null), draft = [];
    const undo = () => { for (let i = 0; i < draft.length; i++) try { if (before[i]) records.put(Object.assign({}, before[i], { rev: undefined })); else records.remove(draft[i].id); } catch (e) { log('record.back', { text: e.message }); } };
    try {
      l.forEach((q, i) => {
        const r = q.record, base = r ? r.base : { native: q.native, a: q.a, b: q.b, times: q.prop.times, samples: q.prop.samples };
        draft.push(records.put({ v: 1, id: r ? r.id : crypto.randomBytes(8).toString('hex'), state: 'pending', at: now(), job, project: c.project.id, seq: c.seq.id, clip: c.clip.id, m: q.prop.m, n: q.prop.n, i: q.prop.i, two: q.prop.two, a: q.a, b: q.b, points: items[i].put, was: q.expect, base, curve: curve || (r && r.curve) || null }));
      });
    } catch (e) { undo(); log('record.failed', { text: e.message }); throw new Halt('DISK', e.message); }
    let r;
    try { r = await ask('write', { project: c.project, seqId: c.seq.id, clipId: c.clip.id, items, until: Date.now() + Math.min(queue, wait) }); } catch (e) { deep = true; if (HARMLESS.includes(e.code)) undo(); throw e; }
    if (!r || !r.ok) { deep = true; if (r && r.clean) { undo(); throw Object.assign(new Halt(SAY[r.error] ? r.error : 'WRITE', r.detail), { item: r.item }); } throw new Halt('PARTIAL', r && r.detail); }
    r.items.forEach((x, i) => { const points = x.keys.map(k => [k.t, k.v]); try { records.put(Object.assign({}, draft[i], { state: points.length ? 'applied' : 'restored', at: now(), points: points.length ? points : draft[i].was, was: [], total: x.total })); } catch (e) { log('record.late', { text: e.message }); } });
    return r;
  }

  async function exclusive(f) {
    if (busy) throw new Halt('BUSY');
    busy = true;
    let free = null;
    try {
      try { free = Disk.lock(home, now); } catch (e) { throw new Halt('DISK', e.message); }
      if (!free) throw new Halt('BUSY');
      return await f();
    } finally { if (free) free(); busy = false; }
  }

  const known = async s => s && s.code === 'READY' && s.context ? s : judge(await context());

  function apply({ curve, name, ids, token: held, precision, fresh }) {
    return exclusive(async () => {
      const t0 = now(), f = Easing.check(curve), s = await known(fresh), l = pick(s, ids, held), c = s.context, mode = precision || library.settings().precision, modes = l.map(() => mode), t1 = now();
      for (let round = 0; ; round++) {
        const plans = l.map((q, i) => Plan.make({ prop: q.prop, size: q.size, inPoint: c.clip.inPoint, tb: c.seq.tb, a: q.a, b: q.b, curve: f, mode: modes[i], native: q.native }));
        if (plans.some(p => p.short)) throw new Halt('SHORT');
        const straight = Easing.plain(f);
        const todo = l.map((q, i) => ({ q, p: plans[i], points: straight && q.native === 'linear' ? [] : plans[i].points })).filter(x => !same(x.points, x.q.expect)), t2 = now();
        const facts = { names: l.map(q => q.name), points: plans.reduce((n, p) => n + p.points.length, 0), frames: plans[0].frames, error: Math.max(...plans.map(p => p.error)), clipped: plans.map((p, i) => p.clipped ? { name: l[i].name, limits: p.clipped } : null).filter(Boolean), context: t1 - t0, plan: t2 - t1 };
        if (!todo.length) return Object.assign(facts, { changed: 0 });
        try {
          const r = await commit(s, todo.map(x => x.q), todo.map(x => item(x.q, x.points, x.p.times.map((t, k) => [t, x.p.want[k]]), x.p.tol)), { name: String(name || '').slice(0, 80), curve: f }, crypto.randomBytes(4).toString('hex'));
          return Object.assign(facts, { changed: r.changed, points: r.items.reduce((n, x) => n + x.keys.length, 0), worst: Math.max(...r.items.map(x => x.worst)), write: now() - t2 });
        } catch (e) {
          if (e.code !== 'MOTION' || round > 0 || modes[l.indexOf(todo[e.item].q)] === 'frame') throw e;
          for (const x of todo) modes[l.indexOf(x.q)] = 'frame';
          log('apply.dense', { detail: e.detail });
        }
      }
    });
  }

  function restore({ ids, token: held, fresh } = {}) {
    return exclusive(async () => {
      const s = await known(fresh);
      let l = pick(s, ids && ids.length ? ids : s.options.filter(q => q.applied).map(q => q.id), held).filter(q => q.applied);
      if (!l.length) throw new Halt('NOTHING');
      const items = l.map(q => { const b = q.record.base, whole = b.a.t === q.a.t && b.b.t === q.b.t && Records.near(q.a.v, b.a.v) && Records.near(q.b.v, b.b.v); return item(q, [], whole ? b.times.map((t, k) => [t, b.samples[k]]) : [], Plan.tolerance(q.prop, q.size, q.prop.two ? 0 : q.b.v - q.a.v, '')); });
      try { const r = await commit(s, l, items, null, crypto.randomBytes(4).toString('hex')); return { names: l.map(q => q.name), changed: r.changed }; } catch (e) { if (e.code === 'MOTION') throw new Halt('RESTORE', e.detail); throw e; }
    });
  }

  function adopt(ids) {
    return exclusive(async () => {
      const s = judge(await context()), c = s.context, l = c && c.clip ? candidates(c).filter(q => q.problem === 'COPY' && ids.includes(q.id)) : [];
      if (!l.length) throw new Halt('MOVED');
      const again = await ask('context', { runs: l.map(q => { const r = records.get(q.source); return Object.assign({ id: r.id, m: q.prop.m, n: q.prop.n, i: q.prop.i }, Records.reach(r)); }) }, glance);
      if (!again.clip || again.clip.id !== c.clip.id) throw new Halt('MOVED');
      const found = l.map(q => { const p = again.props.find(x => pid(x) === q.id), r = records.get(q.source), run = p && (p.runs || []).find(x => x.id === r.id), m = run ? Records.match(r, run) : { state: 'gone' }; if (m.state !== 'intact') throw new Halt('CONFLICT'); return { q, r, m }; });
      try { for (const { q, r, m } of found) records.put(Object.assign({}, r, { id: crypto.randomBytes(8).toString('hex'), rev: 0, state: 'applied', at: now(), seq: c.seq.id, project: c.project.id, clip: c.clip.id, n: q.prop.n, a: m.a, b: m.b, points: m.keys, was: [] })); } catch (e) { throw new Halt('DISK', e.message); }
      return { names: found.map(x => x.q.name) };
    });
  }

  return { look, apply, restore, adopt, library, records, get busy() { return busy; } };
}

module.exports = { create, SAY, Halt };
