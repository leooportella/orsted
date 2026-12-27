const store = {};
window.require = n => ({
  fs: { readFileSync: f => { if (!(f in store)) throw 0; return store[f]; }, writeFileSync: (f, v) => { store[f] = v; }, renameSync: (a, b) => { store[b] = store[a]; }, mkdirSync() {}, existsSync: () => true, readdirSync: () => [], promises: { readdir: async () => [] } },
  path: { join: (...a) => a.join('/'), dirname: f => f.split('/').slice(0, -1).join('/'), basename: f => f.split('/').pop(), extname: f => (/\.\w+$/.exec(f) || [''])[0], normalize: f => f },
  os: { homedir: () => '/h', tmpdir: () => '/t' },
}[n]);
window.Platform = { win: false };
window.Log = { run: 't', open() {}, write() {}, detail() {}, media: () => ({}) };
window.CSInterface = class { registerKeyEventsInterest() {} };
const Q = new URLSearchParams(location.search), TPS = 254016000000, tb = TPS / 60, N = +Q.get('n') || 128, SW = +Q.get('w') || 1920, SH = +Q.get('h') || 1080;
window.Engine = {
  home: '/h', onexit: null, limits: { frame: 90 }, start: async () => {}, stop() {}, cancel() {}, open: b => Engine.call('open', b), problem: (id, m) => Object.assign(new Error(m), { id }),
  call: async (n, b) => { const r = await fetch(`http://127.0.0.1:${Q.get('port')}/${n}`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Token': 't' }, body: JSON.stringify(b || {}) }); const j = await r.json(); if (!r.ok) { const e = new Error(j.error); e.code = r.status; throw e; } return j; },
  frameURL: (s, i) => `http://127.0.0.1:${Q.get('port')}/frame?sid=${s}&i=${i}&k=t`,
};
const sim = window.sim = { cti: 0, scale: i => 100 + 100 * Math.min(1, i / 20), pos: { varying: false, keys: [], value: [.5, .5] }, sig: 'a', sel: true };
const ref = { project: 'p', seqId: 's', seqName: 'Seq', nodeId: 'n', name: 'tracking.mp4', path: Q.get('path'), start: 0, end: N * tb, inPoint: 0, tb, frames: N, seqW: SW, seqH: SH, interpFps: 60, cti: 0 };
const geo = () => { const a = [...Array(N).keys()], s = a.map(sim.scale); return { seqW: SW, seqH: SH, scaleX: s, scaleY: s, rotation: a.map(() => 0), anchor: a.map(() => [.5, .5]), position: a.map(() => sim.pos.varying ? [sim.pos.keys[0][1], sim.pos.keys[0][2]] : sim.pos.value), current: JSON.parse(JSON.stringify(sim.pos)) }; };
const at = t => { const k = sim.pos.keys; let j = k.findIndex(q => q[0] >= t); if (j <= 0) j = j < 0 ? k.length - 1 : 0; if (k[j][0] === t || j === 0) return [k[j][1], k[j][2]]; const p = k[j - 1], q = k[j], u = Math.min(1, (t - p[0]) / (q[0] - p[0])); return [p[1] + (q[1] - p[1]) * u, p[2] + (q[2] - p[2]) * u]; };
const caps = window.caps = [[10, 40, 'ONE'], [40, 75, 'TWO WORDS'], [75, 110, 'THREE']].map(([a, b, text], k) => ({ nodeId: 'c' + k, name: text, track: 1, start: a * tb, end: b * tb, inPoint: 1000 * tb, text, position: { varying: false, value: [.5, .5] }, scale: { varying: false, value: 100 }, picked: false }));
const val = (st, t) => { if (!st.varying) return st.value; const k = st.keys; let j = k.findIndex(q => q[0] >= t); if (j <= 0) return k[j < 0 ? k.length - 1 : 0][1]; const u = (t - k[j - 1][0]) / (k[j][0] - k[j - 1][0]), a = [].concat(k[j - 1][1]), b = [].concat(k[j][1]), r = a.map((v, i) => v + (b[i] - v) * u); return r.length > 1 ? r : r[0]; };
const copy = v => JSON.parse(JSON.stringify(v)), of = l => caps.find(c => c.nodeId === l.nodeId);
const chosen = () => { const l = caps.filter(c => c.picked); return l.length ? { over: l.length, sel: l.map(c => c.nodeId).join(), span: [Math.min(...l.map(c => c.start)), Math.max(...l.map(c => c.end))] } : { over: 0, sel: 'n', span: null }; };
window.inkAt = (c, i) => { const t = c.inPoint + i * tb - c.start, p = val(c.position, t), s = val(c.scale, t) / 100; return { x: p[0] * 1920, y: p[1] * 1080 + 330 * s, s }; };
async function shoot(q) {
  const c = document.createElement('canvas'), x = c.getContext('2d'), i = Math.round(q.ticks / tb), k = caps.find(z => z.track === q.track && q.ticks >= z.start && q.ticks < z.end); c.width = 1920; c.height = 1080;
  if (k) { const w = window.inkAt(k, i); x.font = `900 ${80 * w.s}px Arial`; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillStyle = '#ff4fa0'; x.fillText(k.text, w.x, w.y); }
  const b = await new Promise(r => c.toBlob(r, 'image/png')); store[q.file + '.png'] = new Uint8Array(await b.arrayBuffer());
}
window.Host = { call: async (n, a) => {
  if (n === 'layers') return { layers: caps.map(c => ({ nodeId: c.nodeId, name: c.name, track: c.track, start: c.start, end: c.end, inPoint: c.inPoint, kind: 'graphic', why: null, picked: c.picked })) };
  if (n === 'inspect') return { layers: a.layers.map(l => { const c = of(l), f = Math.round((c.end - c.start) / tb), mid = Math.floor(f / 2) * tb; return { nodeId: c.nodeId, name: c.name, track: c.track, start: c.start, end: c.end, inPoint: c.inPoint, key: 'AE.ADBE Graphic Group/', frames: f, mid: c.start + mid, even: true, width: null, position: copy(c.position), scale: copy(c.scale), positionMid: val(c.position, c.inPoint + mid), scaleMid: val(c.scale, c.inPoint + mid), outer: { position: [.5, .5], anchor: [.5, .5], scaleX: 100, scaleY: 100, rotation: 0 } }; }) };
  if (n === 'ink') { for (const q of a.shots) await shoot(q); return { ok: true }; }
  if (n === 'batch') return { items: a.items.map(q => { const c = of(q.layer), g = 'AE.ADBE Graphic Group/', before = {}, after = {}; for (const k in q.write) { const p = k === g + 0 ? 'position' : 'scale', st = copy(q.write[k]); before[k] = copy(c[p]); if (st.varying) st.keys.forEach(z => { z[0] += c.inPoint - c.start; }); c[p] = st; after[k] = copy(st); } return { before, after, probe: q.probe.times.map(t => val(c.position, t + c.inPoint - c.start)), layer: { nodeId: c.nodeId, name: c.name, track: c.track, start: c.start, end: c.end, inPoint: c.inPoint } }; }) };
  if (n === 'putBack') { for (const q of a.items) for (const k in q.before) of(q.layer)[/0$/.test(k) ? 'position' : 'scale'] = copy(q.before[k]); return { ok: true }; }
  if (n === 'peek' || n === 'pulse') return sim.sel ? { seqId: 's', cti: sim.cti, count: 1, nodeId: 'n', start: 0, end: ref.end, inPoint: 0, sig: sim.sig, ...chosen() } : { seqId: 's', cti: 0, count: 0, sel: '' };
  if (n === 'load') { if (!sim.sel) throw new Error('Select a video clip in the timeline.'); return { ref: { ...ref, over: chosen().over, span: chosen().span }, geo: geo(), notes: [] }; }
  if (n === 'geometry') return geo();
  if (n === 'present') return { layers: a.layers.map(l => l && of(l) ? { nodeId: l.nodeId, name: l.name, track: l.track, start: l.start, end: l.end, inPoint: l.inPoint } : null) };
  if (n === 'seek') { sim.cti = a.ticks; return { ok: true }; }
  if (n === 'inout') return { seqIn: 20 * tb, seqOut: 90 * tb };
  if (n === 'apply') { const before = JSON.parse(JSON.stringify(sim.pos)); sim.pos = JSON.parse(JSON.stringify(a.state)); return { ok: true, before, after: JSON.parse(JSON.stringify(sim.pos)), probe: (a.probe || []).map(at), scaleIntact: true }; }
} };
