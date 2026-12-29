const test = require('node:test'), assert = require('node:assert'), fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const CLIENT = path.join(__dirname, '../extension/client'), wait = ms => new Promise(r => setTimeout(r, ms));

const anything = () => {
  const own = {};
  const p = new Proxy(function () {}, {
    get: (t, k) => k in own ? own[k] : k === Symbol.toPrimitive ? h => h === 'string' ? '' : 0 : k === Symbol.iterator ? function* () {} : k === 'then' ? undefined : k === 'forEach' ? () => {} : k === 'length' ? 0 : k === 'dataset' || k === 'style' ? (own[k] = {}) : (own[k] = anything()),
    set: (t, k, v) => { own[k] = v; return true; }, has: () => true, apply: () => anything(), construct: () => anything(),
  });
  return p;
};

function panel() {
  const calls = [], heard = {}, page = {}, el = id => page[id] || (page[id] = anything());
  let focus = false;
  const listen = (t, f) => { (heard[t] = heard[t] || []).push(f); };
  const w = {
    console, setTimeout: (f, ms) => { const t = setTimeout(f, ms); if (t.unref) t.unref(); return t; }, clearTimeout, performance, Buffer, process, URL, requestAnimationFrame: () => 0, cancelAnimationFrame() {}, devicePixelRatio: 1, navigator: {}, location: { search: '' },
    require: n => n === 'fs' ? { ...fs, writeFileSync() {}, renameSync() {}, mkdirSync() {}, unlinkSync() {}, rmdirSync() {}, readdirSync: () => [], readFileSync() { throw new Error('none'); } } : require(n),
    document: { getElementById: el, createElement: anything, querySelector: el, querySelectorAll: () => [], addEventListener() {}, hidden: false, hasFocus: () => focus, body: anything(), documentElement: anything() },
    addEventListener: listen, removeEventListener() {}, getComputedStyle: anything, ResizeObserver: class { observe() {} }, Image: anything(), Option: anything(), Path2D: anything(), CSInterface: class { registerKeyEventsInterest() {} },
    Platform: { win: false, keys: {} }, Log: { open() {}, write() {}, detail() {}, media: () => ({}) }, OrstedAbout: { mount: () => ({ open: false }) }, Fonts: anything(), Graphic: anything(),
    Engine: { home: '/none', limits: { frame: 90 }, call: async () => ({}), start: () => new Promise(() => {}), stop() {}, cancel() {}, open: () => new Promise(() => {}), problem: (id, m) => new Error(m), frameURL: () => '' },
    Host: { call: async (n, a) => { calls.push([n, a]); return n === 'layers' ? { layers: [] } : n === 'geometry' ? w.__hc.S.geo : {}; } },
  };
  w.window = w; vm.createContext(w);
  for (const f of ['view.js', 'captions.js', 'attach.js', 'app.js']) vm.runInContext(fs.readFileSync(path.join(CLIENT, f), 'utf8'), w, { filename: f });
  const clip = (nodeId, start) => ({ project: 'p', seqId: 's', nodeId, name: nodeId, start, end: start + 1000, tb: 10, frames: 100, inPoint: 0, seqW: 1920, seqH: 1080 });
  const hc = w.__hc;
  Object.assign(hc.S, { ref: clip('a', 5000), sid: 'one', frame: 7, st: { range: [0, 99], marks: [], cuts: [], strip: [], stage: 'ready' } });
  return { hc, S: hc.S, clip, calls, page: el, engine: f => { w.Engine.call = f; }, seeks: () => calls.filter(c => c[0] === 'seek').map(c => c[1].ticks), use: v => { focus = v; for (const f of heard[v ? 'mousedown' : 'blur'] || []) f({}); } };
}

test('going to a frame in the panel moves the playhead there', async () => {
  const p = panel(); p.hc.go(20); await wait(200); assert.deepEqual(p.seeks(), [5200]);
});

test('stopping a preview that is not playing leaves the playhead alone', async () => {
  const p = panel(); p.hc.play(false); await wait(200); assert.deepEqual(p.seeks(), []);
});

test('pausing the preview takes the playhead to the paused frame', async () => {
  const p = panel(); p.hc.play(true); p.S.frame = 31; p.hc.play(false); await wait(200); assert.deepEqual(p.seeks(), [5310]);
});

test('a clip that is opened meanwhile never receives the position of the one before', async () => {
  const p = panel(); p.hc.go(20); p.S.ref = p.clip('b', 90000); await wait(200); assert.deepEqual(p.seeks(), []);
});

test('texts selected in the timeline are only read when the panel is used', async () => {
  const p = panel(), at = { seqId: 's', over: 1, sel: 'text', span: [5100, 5300] };
  Object.assign(p.S, { cam: { lo: 0, hi: 99, trackId: 't', segments: [] } }); p.hc.attach.A.on = true; p.use(false);
  await p.hc.attach.texts(at); await p.hc.attach.texts(at); await wait(200);
  assert.deepEqual(p.calls, []); assert.equal(p.hc.attach.A.later, true); assert.equal(p.hc.attach.A.cap, null);
  p.use(true); await p.hc.attach.texts(at);
  assert.equal(p.calls[0][0], 'layers'); assert.equal(p.hc.attach.A.later, false);
});

test('the hint goes away with the selection', async () => {
  const p = panel(); Object.assign(p.S, { cam: { lo: 0, hi: 99, segments: [] } }); p.hc.attach.A.on = true; p.use(false);
  await p.hc.attach.texts({ seqId: 's', over: 1, sel: 'text', span: [5100, 5300] }); assert.equal(p.hc.attach.A.later, true);
  p.hc.attach.settle({ seqId: 's', over: 0 }); assert.equal(p.hc.attach.A.later, false);
});

const CAM = { lo: 0, hi: 99, n: 100, trackId: 't', segments: [], keys: [], status: [], limited: [], track: [], pos: [] };

test('Apply without a finished track explains it, and writes nothing', async () => {
  const p = panel(); Object.assign(p.S, { cam: { ...CAM }, geo: { current: { varying: false, value: [.5, .5] }, position: [[.5, .5]] } }); p.S.st.tracked = false;
  await assert.rejects(p.hc.apply(false), /Click Track, then Apply/);
  assert.ok(!p.calls.some(c => c[0] === 'apply')); assert.equal(p.S.busy, false);
});

test('two quick clicks on Track ask for one analysis, and an old path does not stay', async () => {
  const p = panel(), asked = []; Object.assign(p.S, { cam: { ...CAM }, view: 'framed' });
  p.engine(async n => { asked.push(n); await wait(40); return n === 'status' ? new Promise(() => {}) : { range: [0, 99], marks: [], cuts: [], strip: [], stage: 'ready', tracked: false, job: { state: 'running', progress: 0, stage: '' } }; });
  const button = p.page('track'), one = button.onclick(); assert.equal(button.disabled, true); await one;
  assert.deepEqual(asked.filter(n => n !== 'status'), ['track']); assert.equal(p.S.cam, null); assert.equal(p.S.view, 'source'); assert.equal(p.S.busy, false);
});
