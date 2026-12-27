const { ipcRenderer } = require('electron');
const o = JSON.parse(Buffer.from(process.argv.find(a => a.startsWith('--orsted-panel=')).slice(15), 'base64').toString('utf8'));
const listeners = [], TPS = 254016000000, c = o.clip || {}, tb = TPS / (c.fps || 60), N = c.frames || 60;
const url = p => 'file:///' + encodeURI(p.replace(/\\/g, '/'));
const sim = window.sim = { calls: [], selected: !!o.clip, pos: { varying: false, keys: [], value: [0.5, 0.5] }, cti: 0 };
const ref = { project: 'p', seqId: 's', seqName: 'Seq', nodeId: 'n1', name: String(c.path || '').split('\\').pop(), path: c.path, start: 0, end: N * tb, inPoint: Math.round(0.2 * TPS / tb) * tb, tb, frames: N, seqW: c.seqW || 1920, seqH: c.seqH || 1080, interpFps: 0, cti: 0 };
if (c.nest) { ref.path = 'nest:in'; ref.nest = { seqId: 'in', name: 'Nest', tb, w: c.nest[0], h: c.nest[1], from: 0, to: (N + 12) * tb, sig: 'a' }; }
const copy = v => JSON.parse(JSON.stringify(v)), all = v => Array.from({ length: N }, () => v);
const geo = () => ({ seqW: ref.seqW, seqH: ref.seqH, scaleX: all(150), scaleY: all(150), rotation: all(0), anchor: all([0.5, 0.5]), position: all(sim.pos.varying ? [sim.pos.keys[0][1], sim.pos.keys[0][2]] : sim.pos.value), current: copy(sim.pos) });
const at = t => { const k = sim.pos.keys; let j = k.findIndex(q => q[0] >= t); if (j <= 0) j = j < 0 ? k.length - 1 : 0; if (k[j][0] === t || j === 0) return [k[j][1], k[j][2]]; const p = k[j - 1], q = k[j], u = (t - p[0]) / (q[0] - p[0]); return [p[1] + (q[1] - p[1]) * u, p[2] + (q[2] - p[2]) * u]; };
const GROUP = 'AE.ADBE Graphic Group/', part = [0, .3, .65, 1].map(q => Math.round(q * N));
const texts = sim.texts = ['ONE', 'TWO WORDS', 'çãé 日本'].map((text, k) => ({ nodeId: 't' + k, name: 'Graphic', track: 1, start: part[k] * tb, end: part[k + 1] * tb, inPoint: 1000 * tb, text, picked: false, position: { varying: false, value: [0.5, 0.5] }, scale: { varying: false, value: 100 } }));
const value = (st, t) => { if (!st.varying) return st.value; const k = st.keys; let j = k.findIndex(q => q[0] >= t); if (j <= 0) return k[j < 0 ? k.length - 1 : 0][1]; const u = (t - k[j - 1][0]) / (k[j][0] - k[j - 1][0]), a = [].concat(k[j - 1][1]), b = [].concat(k[j][1]), r = a.map((v, i) => v + (b[i] - v) * u); return r.length > 1 ? r : r[0]; };
const card = t => ({ nodeId: t.nodeId, name: t.name, track: t.track, start: t.start, end: t.end, inPoint: t.inPoint }), of = l => texts.find(t => t.nodeId === l.nodeId);
const spot = sim.spot = (t, i) => { const q = t.inPoint + i * tb - t.start, p = value(t.position, q), s = value(t.scale, q) / 100; return { x: p[0] * ref.seqW, y: p[1] * ref.seqH + 330 * s, s }; };
const over = () => { const l = texts.filter(t => t.picked); return l.length ? { over: l.length, sel: l.map(t => t.nodeId).join(), span: [l[0].start, l[l.length - 1].end] } : { over: 0, sel: ref.nodeId, span: null }; };
async function shoot(q) {
  const c = document.createElement('canvas'), x = c.getContext('2d'), i = Math.round(q.ticks / tb), t = texts.find(z => z.track === q.track && q.ticks >= z.start && q.ticks < z.end);
  c.width = ref.seqW; c.height = ref.seqH;
  if (t) { const w = spot(t, i); x.font = `900 ${80 * w.s}px Arial`; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillStyle = '#ff4fa0'; x.fillText(t.text, w.x, w.y); }
  const b = await new Promise(r => c.toBlob(r, 'image/png'));
  require('fs').writeFileSync(q.file + '.png', Buffer.from(await b.arrayBuffer()));
}
const clip = { id: 'c1', name: 'clip.mp4', audio: false, track: 0, locked: false, start: 0, end: TPS, inPoint: 0, tb, speed: 1, channels: 0 };
const pulse = () => sim.selected ? { seqId: 's', cti: sim.cti, count: 1, nodeId: ref.nodeId, start: 0, end: ref.end, inPoint: ref.inPoint, sig: 'a', ...over() } : { seqId: 's', cti: 0, count: 0 };
const answers = {
  HC: {
    peek: pulse, pulse, load: () => ({ ref: copy(ref), geo: geo(), notes: [] }), geometry: geo, seek: a => { sim.cti = a.ticks; return { ok: true }; }, inout: () => ({ seqIn: null, seqOut: null }), snapshot: () => ({ ok: false }),
    fresh: () => ({ ok: true }), marks: () => ({ ok: true }),
    render: a => { const fs = require('fs'), no = sim.renders === undefined; sim.renders = (sim.renders || []).concat(a.file); if (!no) fs.copyFileSync(c.path, a.file); return { said: no ? 'Error' : 'No Error', was: { seqId: 'in', in: -400000, out: -400000 }, exists: !no }; },
    layers: () => ({ layers: texts.map(t => ({ ...card(t), kind: 'graphic', why: null, picked: t.picked })) }),
    present: a => ({ layers: a.layers.map(l => (l && of(l) ? card(of(l)) : null)) }),
    inspect: a => ({ layers: a.layers.map(l => { const t = of(l), n = Math.round((t.end - t.start) / tb), mid = Math.floor(n / 2) * tb; return { ...card(t), key: GROUP, frames: n, mid: t.start + mid, even: true, width: null, position: copy(t.position), scale: copy(t.scale), positionMid: value(t.position, t.inPoint + mid), scaleMid: value(t.scale, t.inPoint + mid), outer: { position: [0.5, 0.5], anchor: [0.5, 0.5], scaleX: 100, scaleY: 100, rotation: 0 } }; }) }),
    ink: async a => { const ok = []; for (const q of a.shots) { sim.photos = (sim.photos || []).concat(q.file); const no = sim.refuse && q.file.startsWith(sim.refuse); if (!no) await shoot(q); ok.push(!no); } return { ok }; },
    batch: a => ({ items: a.items.map(q => { const t = of(q.layer), before = {}, after = {}; for (const k in q.write) { const p = k === GROUP + 0 ? 'position' : 'scale', st = copy(q.write[k]); before[k] = copy(t[p]); if (st.varying) st.keys.forEach(z => { z[0] += t.inPoint - t.start; }); t[p] = st; after[k] = copy(st); } return { before, after, probe: q.probe.times.map(z => value(t.position, z + t.inPoint - t.start)), layer: card(t) }; }) }),
    putBack: a => { for (const q of a.items) for (const k in q.before) of(q.layer)[k === GROUP + 0 ? 'position' : 'scale'] = copy(q.before[k]); return { ok: true }; },
    create: a => { sim.made = { size: require('fs').statSync(a.file).size, head: require('fs').readFileSync(a.file).toString('latin1', 0, 2), kind: a.kind }; const layer = { nodeId: 'new', name: a.name, track: 2, start: a.start, end: a.end, inPoint: 0 }, after = copy(a.write); return { before: {}, after, probe: a.probe.times.map(z => value(a.write[a.probe.key], z)), layer }; },
    apply: a => { const before = copy(sim.pos); sim.pos = copy(a.state); return { ok: true, before, after: copy(sim.pos), probe: (a.probe || []).map(at), scaleIntact: true }; },
  },
  ORSTED_QS: {
    info: () => ({ version: '26.0', prefs: 'C:\\none', project: 'p' }), selection: () => ({ project: 'p', seqId: 's', clips: [clip], other: 0 }), undoState: () => ({ label: null }), undo: () => ({ label: 'x', clips: 1, next: null }),
    effects: () => ({ video: ['Gaussian Blur', 'Invert'], videoIds: ['AE.ADBE Gaussian Blur 2', 'AE.ADBE Invert'], audio: ['Echo'], videoTransitions: ['Wipe'], videoTransitionIds: ['AE.Wipe'], audioTransitions: [] }),
    apply: a => ({ ok: a.targets.length, failed: [], undo: a.label }), transition: a => ({ ok: a.targets.length, failed: [], undo: a.name }),
  },
  ORSTED_DL: { state: () => ({ open: false, path: '', by: null }), prefs: () => ({ path: 'C:\\none' }), bring: () => ({ ok: false }) },
};
window.__adobe_cep__ = {
  getSystemPath: k => k === 'extension' ? url(o.root) : url(o.host),
  getHostEnvironment: () => JSON.stringify({ appVersion: '26.0', appUILocale: 'en_US', appLocale: 'en_US' }),
  evalScript(code, cb) {
    if (/^\$\.evalFile/.test(code)) return setTimeout(() => cb('object'), 1);
    const m = /^(\w+)\.(\w+)\(([\s\S]*)\)$/.exec(code), f = m && answers[m[1]] && answers[m[1]][m[2]];
    if (!f) return setTimeout(() => cb('EvalScript error.'), 1);
    const arg = m[3] ? JSON.parse(m[3]) : undefined;
    sim.calls.push([m[2], arg]);
    setTimeout(() => Promise.resolve().then(() => f(arg)).then(r => cb(JSON.stringify(r)), e => cb(JSON.stringify({ error: String(e.message || e) }))), 2);
  },
  addEventListener: (type, f) => listeners.push([type, f]),
  removeEventListener: (type, f) => { const i = listeners.findIndex(l => l[0] === type && l[1] === f); if (i >= 0) listeners.splice(i, 1); },
  dispatchEvent: e => ipcRenderer.send('event', { type: e.type, data: e.data }),
  closeExtension: () => ipcRenderer.send('close', o.close),
  registerKeyEventsInterest() {},
};
ipcRenderer.on('event', (e, m) => { for (const [t, f] of listeners.slice()) if (t === m.type) f(m); });
