(() => {
  const fs = require('fs'), path = require('path');
  const $ = id => document.getElementById(id);
  const TPS = 254016000000, VERSION = '1.4.3';
  Log.open(Engine.home, 'panel', VERSION);
  const cv = $('canvas'), cx = cv.getContext('2d'), bar = $('bar'), bx = bar.getContext('2d');
  const prefsFile = path.join(Engine.home, 'prefs.json'), ledgerFile = path.join(Engine.home, 'applied.json');
  const S = {
    ref: null, geo: null, sid: null, info: null, st: null, cam: null, fit: 1, frame: 0, view: 'source', playing: false,
    pending: null, drag: null, busy: false, loadToken: 0, sig: null, cti: null, applied: null, edited: false, blob: null, waitSelect: false, replace: false,
  };
  const prefs = Object.assign({ follow: 'region', smooth: 35, step: 2, limit: true, blend: 10, hold: 15, hide: true, compose: 'add', distance: true, strength: 60, inside: true }, read(prefsFile, {}));

  function read(f, d) { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { return d; } }
  function save(f, v) { try { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f + '.tmp', JSON.stringify(v)); fs.renameSync(f + '.tmp', f); } catch (e) {} }

  const Active = (() => {
    let touched = false;
    const shown = () => { try { return window.__adobe_cep__.invokeSync('isWindowVisible', '') !== 'false'; } catch (e) { return true; } };
    const on = () => !document.hidden && (touched || document.hasFocus()) && shown();
    window.addEventListener('blur', () => { touched = false; changed(); });
    for (const t of ['mousedown', 'keydown']) window.addEventListener(t, () => { if (!touched) { touched = true; changed(); } }, true);
    window.addEventListener('focus', () => changed());
    let last = null;
    function changed() {
      const now = on();
      if (now === last) return;
      last = now;
      hold();
      if (now) kick();
    }
    return { on, shown, changed };
  })();

  let held = false;
  function hold() {
    const st = S.st;
    if (!S.sid || !st) return;
    const want = !Active.on() && st.stage === 'decoding';
    if (want === held) return;
    held = want;
    Engine.call('pause', { sid: S.sid, on: want }).catch(() => {});
  }

  const Frames = (() => {
    const blobs = new Map(), maps = new Map(), flight = new Set();
    const LIMIT = 36;
    function clear() { maps.forEach(b => b.close()); maps.clear(); blobs.clear(); flight.clear(); }
    async function get(i) {
      const sid = S.sid, key = sid + ':' + i;
      if (!sid || maps.has(i) || flight.has(key) || i < 0 || i >= S.ref.frames) return;
      flight.add(key);
      try {
        let b = blobs.get(i);
        if (!b) {
          const r = await fetch(Engine.frameURL(sid, i));
          if (!r.ok) return;
          b = await r.blob();
          if (sid !== S.sid) return;
          blobs.set(i, b);
        }
        const m = await createImageBitmap(b);
        if (sid !== S.sid) { m.close(); return; }
        maps.set(i, m);
        if (maps.size > LIMIT) {
          const far = [...maps.keys()].sort((a, c) => dist(c) - dist(a));
          while (maps.size > LIMIT) { const k = far.shift(); maps.get(k).close(); maps.delete(k); }
        }
        if (i === S.frame) draw();
      } catch (e) {} finally { flight.delete(key); }
    }
    function dist(i) { const d = i - S.frame; return d < 0 ? -d * (S.playing ? 40 : 1) : d; }
    function want(i) {
      get(i);
      const n = S.playing ? 16 : 3;
      for (let k = 1; k <= n; k++) get(i + k);
      if (!S.playing) { get(i - 1); get(i - 2); }
    }
    return { clear, want, get, at: i => maps.get(i), any: () => maps.get([...maps.keys()].sort((a, b) => Math.abs(a - S.frame) - Math.abs(b - S.frame))[0]) };
  })();

  const Detail = (() => {
    const maps = new Map();
    let due = null, timer = null, quit = null;
    function stop() { clearTimeout(timer); due = null; if (quit) quit.abort(); quit = null; }
    function clear() { stop(); maps.forEach(b => b.close()); maps.clear(); }
    async function get(i) {
      const sid = S.sid, c = quit = new AbortController();
      try {
        const r = await fetch(Engine.frameURL(sid, i) + '&full=1', { signal: c.signal });
        if (!r.ok) return;
        const m = await createImageBitmap(await r.blob());
        if (sid !== S.sid || c.signal.aborted) { m.close(); return; }
        maps.set(i, m);
        const keep = Math.max(1, Math.min(3, Math.floor(1e8 / (m.width * m.height * 4))));
        for (const k of [...maps.keys()]) if (maps.size > keep && k !== i) { maps.get(k).close(); maps.delete(k); }
        if (i === S.frame) view();
      } catch (e) {} finally { if (quit === c) quit = null; }
    }
    function want(i, wide) {
      const p = Frames.at(i), run = S.st && S.st.job && S.st.job.state === 'running';
      if (Zoom.at().zoom <= 1) { if (maps.size || due !== null) clear(); return; }
      if (maps.has(i) || due === i || !p || S.playing || run || wide <= p.width * 1.05 || !Active.shown()) return;
      stop(); due = i;
      timer = setTimeout(() => get(i), 140);
    }
    return { clear, want, at: i => maps.get(i) };
  })();

  function notice(text, kind = '', action, fn) {
    $('notice').hidden = !text;
    $('notice').className = kind;
    $('noticeText').textContent = text || '';
    $('noticeAction').hidden = !action;
    if (action) { $('noticeAction').textContent = action; $('noticeAction').onclick = fn; }
  }
  const fail = e => { Log.write('panel.error', { id: e.id, text: e.message || e }); notice((e.message || String(e)) + (e.id ? ' (' + e.id + ')' : ''), 'bad'); };

  function message(text, note, action, fn) {
    $('emptyText').textContent = text; $('empty').hidden = false;
    $('emptyNote').textContent = note || ''; $('emptyNote').hidden = !note;
    $('emptyAction').hidden = !action;
    if (action) { $('emptyAction').textContent = action; $('emptyAction').onclick = fn; }
  }

  const STEPS = {
    start: 'Starting the tracking engine. The first time can take a minute.', open: 'Connecting to the tracking engine.', queue: 'Closing the previous clip.',
    render: 'Premiere Pro is rendering this nest once, so that it can be read.',
    libraries: 'Loading the tracking engine. The first time can take a minute.', container: 'Reading the media file.', probe: 'Decoding the first frame.', session: 'Preparing the preview.', frame: 'Decoding the first frame.',
  };
  const Loading = { name: '', step: '', timer: null };
  function loading(name) { Loading.name = name; Loading.step = ''; clearTimeout(Loading.timer); message('Opening ' + name + '…'); Loading.timer = setTimeout(() => { Loading.timer = null; stage(Loading.step); }, 1500); }
  function stage(s) { Loading.step = s; if (!Loading.timer && Loading.name) message('Opening ' + Loading.name + '…', STEPS[s] || '', 'Cancel', cancel); }
  function loaded() { clearTimeout(Loading.timer); Loading.timer = null; Loading.name = ''; }
  function broken(e) { loaded(); message(e.message || String(e), e.id ? 'Error code: ' + e.id : '', 'Try Again', () => load()); }
  async function cancel() { ++S.loadToken; loaded(); Engine.cancel(); await drop(); message('Opening was canceled.', '', 'Try Again', () => load()); }

  function layout() {
    const d = window.devicePixelRatio || 1, r = cv.parentElement.getBoundingClientRect();
    cv.width = Math.max(2, Math.round(r.width * d)); cv.height = Math.max(2, Math.round(r.height * d));
    const w = bar.getBoundingClientRect().width;
    bar.width = Math.max(2, Math.round(w * d)); bar.height = Math.round(30 * d);
    draw();
  }

  const framed = () => S.view !== 'source' && !!S.cam;
  const room = () => ({ w: cv.width, h: cv.height });
  const size = () => framed() ? { w: S.ref.seqW, h: S.ref.seqH } : { w: S.info.width * S.info.par, h: S.info.height };
  const box = () => Object.assign(View.box(room(), size(), Zoom.at()), { framed: framed() });

  const Zoom = (() => {
    const at = () => views[framed() ? 'framed' : 'source'], menu = $('zoomMenu');
    let views = { source: View.home(), framed: View.home() }, clip = null, aim = null, last = 0, asked = 0;
    function set(v) { views[framed() ? 'framed' : 'source'] = v; show(); if (!asked) asked = requestAnimationFrame(() => { asked = 0; view(); }); }
    function show() {
      const z = S.sid ? at().zoom : 1;
      $('zoomValue').textContent = View.label(z);
      $('zoomValue').disabled = !S.sid; $('zoomFit').disabled = !S.sid || z === 1;
      menu.querySelectorAll('button').forEach(b => b.classList.toggle('on', Math.abs(b.dataset.z / z - 1) < .005));
    }
    function step(t) {
      if (!aim || !S.sid) { aim = null; return; }
      const v = at(), left = Math.log(aim.zoom / v.zoom), z = Math.abs(left) < .003 ? aim.zoom : v.zoom * Math.exp(left * (1 - Math.exp(-Math.min(50, Math.max(1, t - last)) / 45)));
      last = t;
      set(View.zoom(room(), size(), v, z, aim.p));
      if (z === aim.zoom) aim = null; else requestAnimationFrame(step);
    }
    function to(zoom, p, now) {
      const z = View.clamp(zoom, 1, View.MAX);
      if (now) { aim = null; set(View.zoom(room(), size(), at(), z, p)); return; }
      const idle = !aim;
      aim = { zoom: z, p };
      if (idle) { last = performance.now(); requestAnimationFrame(step); }
    }
    const goal = () => aim ? aim.zoom : at().zoom;
    const halt = () => { aim = null; };
    const fit = () => { if (S.sid) to(1, null); };
    const pan = (dx, dy) => { halt(); set(View.pan(room(), size(), at(), dx, dy)); };
    const reset = id => { if (id === clip) return; clip = id; halt(); views = { source: View.home(), framed: View.home() }; };
    function open(on) {
      menu.hidden = !on; $('zoomValue').setAttribute('aria-expanded', on);
      if (!on) return;
      const r = $('zoomValue').getBoundingClientRect();
      menu.style.top = r.bottom + 4 + 'px'; menu.style.left = Math.max(4, Math.min(r.left, innerWidth - menu.offsetWidth - 4)) + 'px';
    }
    menu.replaceChildren(...View.STEPS.map(z => { const b = document.createElement('button'); b.dataset.z = z; b.setAttribute('role', 'menuitem'); b.textContent = z === 1 ? 'Fit' : View.label(z); b.onclick = () => { open(false); to(z, null); }; return b; }));
    $('zoomValue').onclick = e => { if (e.detail < 2) open(menu.hidden); };
    $('zoomValue').ondblclick = () => { open(false); fit(); };
    $('zoomFit').onclick = fit;
    window.addEventListener('mousedown', e => { if (!menu.hidden && !menu.contains(e.target) && e.target !== $('zoomValue')) open(false); }, true);
    window.addEventListener('blur', () => open(false));
    window.addEventListener('keydown', e => { if (e.key === 'Escape' && !menu.hidden) { e.stopImmediatePropagation(); open(false); } }, true);
    cv.addEventListener('wheel', e => {
      e.preventDefault();
      if (!S.sid || !e.deltaY) return;
      Hand.use();
      const f = View.factor(e), p = View.pointer(e, cv);
      if (e.ctrlKey) to(at().zoom * f, p, true); else to(goal() * f, p);
    }, { passive: false });
    return { at, to, fit, pan, halt, reset, show };
  })();

  const Hand = (() => {
    let held = false, used = false, since = 0, from = null;
    const show = () => { document.body.classList.toggle('hand', held || !!from); document.body.classList.toggle('grab', !!from); };
    const use = () => { used = true; };
    function key(down) {
      if (down) {
        if (held) return;
        held = true; used = false; since = Date.now();
        if (S.drag) { from = { p: View.outside(box(), S.drag.to), button: 0 }; S.drag = null; used = true; view(); }
        show(); return;
      }
      if (!held) return;
      held = false; show();
      if (!used && !from && Date.now() - since < 600) play(!S.playing);
    }
    function take(e) {
      if (e.button !== 1 && !(e.button === 0 && held)) return false;
      e.preventDefault(); used = true;
      if (S.sid && !S.drag) { Zoom.halt(); from = { p: View.pointer(e, cv), button: e.button }; show(); }
      return true;
    }
    function end() { if (from) { from = null; show(); } }
    window.addEventListener('mousemove', e => {
      if (!from) return;
      if (!(e.buttons & (from.button === 1 ? 4 : 1))) { end(); return; }
      const p = View.pointer(e, cv);
      if (S.sid) Zoom.pan(p[0] - from.p[0], p[1] - from.p[1]);
      from.p = p;
    });
    window.addEventListener('mouseup', e => { if (from && e.button === from.button) end(); });
    window.addEventListener('blur', () => { held = false; end(); show(); });
    window.addEventListener('keyup', e => { if (e.key === ' ' && held) { e.preventDefault(); key(false); } });
    return { key, take, use };
  })();

  function posAt(i) {
    const c = S.cam;
    if (!c || i < c.lo || i > c.hi) return S.rest || S.geo.position[i];
    const ks = c.keys;
    let a = 0, b = ks.length - 1;
    while (b - a > 1) { const m = (a + b) >> 1; if (ks[m].frame <= i) a = m; else b = m; }
    const p = ks[a], q = ks[b], t = q.frame === p.frame ? 0 : (i - p.frame) / (q.frame - p.frame);
    return [p.x + (q.x - p.x) * t, p.y + (q.y - p.y) * t];
  }

  const base = i => motion(i, S.geo.position[i]);

  function motion(i, p = posAt(i)) {
    const g = S.geo, a = g.anchor[i], mw = S.info.width * S.info.par * S.fit, mh = S.info.height * S.fit;
    return { px: p[0] * S.ref.seqW, py: p[1] * S.ref.seqH, sx: g.scaleX[i] / 100, sy: g.scaleY[i] / 100, r: g.rotation[i] * Math.PI / 180, ax: a[0] * mw, ay: a[1] * mh, mw, mh };
  }

  function draw() {
    drawBar();
    view();
    if (!S.sid || !S.info) { $('badge').hidden = true; if (!S.ref) $('time').textContent = '–'; return; }
    Frames.want(S.frame);
    badge(S.frame);
  }

  function view() {
    cx.setTransform(1, 0, 0, 1, 0, 0);
    cx.fillStyle = '#0e0e0e';
    cx.fillRect(0, 0, cv.width, cv.height);
    if (!S.sid || !S.info) return;
    const i = S.frame, b = box(), d = window.devicePixelRatio || 1;
    const wide = b.k * (b.framed ? S.info.width * S.info.par * S.fit * Math.abs(S.geo.scaleX[i]) / 100 : b.w);
    Detail.want(i, wide);
    const im = Detail.at(i) || Frames.at(i) || Frames.any();
    if (im) {
      cx.save();
      cx.beginPath(); cx.rect(b.x, b.y, b.w * b.k, b.h * b.k); cx.clip();
      cx.imageSmoothingEnabled = !(im.width === S.info.width && wide > im.width * 4);
      if (b.framed) {
        cx.fillStyle = '#000'; cx.fillRect(b.x, b.y, b.w * b.k, b.h * b.k);
        const m = S.view === 'sequence' ? base(i) : motion(i);
        cx.translate(b.x, b.y); cx.scale(b.k, b.k); cx.translate(m.px, m.py); cx.rotate(m.r); cx.scale(m.sx, m.sy); cx.translate(-m.ax, -m.ay);
        cx.imageSmoothingQuality = 'high';
        cx.drawImage(im, 0, 0, m.mw, m.mh);
      } else cx.drawImage(im, b.x, b.y, b.w * b.k, b.h * b.k);
      cx.restore();
    }
    if (!b.framed) overlay(b, i, d, !!im && (im === Detail.at(i) || im === Frames.at(i)));
    else if (S.view === 'sequence') attach.draw(b, i, d);
    if (S.drag && S.drag.box) {
      const q = S.drag;
      cx.strokeStyle = '#fff'; cx.lineWidth = d; cx.setLineDash([4 * d, 3 * d]);
      const p = View.outside(b, q.from), e = View.outside(b, q.to);
      cx.strokeRect(p[0], p[1], e[0] - p[0], e[1] - p[1]); cx.setLineDash([]);
    }
  }

  function overlay(b, i, d, exact) {
    const X = u => b.x + u * b.w * b.k, Y = v => b.y + v * b.h * b.k;
    const mark = S.st && S.st.marks.find(m => m.frame === i), c = S.cam;
    if (exact && mark && mark.contours) {
      const o = mark.contours[prefs.follow === 'detail' ? 0 : 1] || [];
      if (o.length > 2) {
        cx.beginPath(); o.forEach((p, k) => k ? cx.lineTo(X(p[0]), Y(p[1])) : cx.moveTo(X(p[0]), Y(p[1]))); cx.closePath();
        cx.strokeStyle = 'rgba(0,0,0,.55)'; cx.lineWidth = 3 * d; cx.stroke();
        cx.strokeStyle = 'rgba(255,255,255,.9)'; cx.lineWidth = 1.2 * d; cx.stroke();
      }
    }
    if (c && i >= c.lo && i <= c.hi) {
      const k = i - c.lo, col = ['#54e08f', '#ffd24a', '#ff6464'][c.status[k]];
      for (let j = Math.max(1, k - 16); j <= k; j++) {
        if (c.status[j] === 2 || c.status[j - 1] === 2) continue;
        cx.globalAlpha = 1 - (k - j) / 17; cx.strokeStyle = col; cx.lineWidth = 2 * d; cx.beginPath();
        cx.moveTo(X(c.track[j - 1][0]), Y(c.track[j - 1][1])); cx.lineTo(X(c.track[j][0]), Y(c.track[j][1])); cx.stroke();
      }
      cx.globalAlpha = 1;
      if (c.status[k] < 2) ring(X(c.track[k][0]), Y(c.track[k][1]), col, d);
      const m = motion(i), W = S.ref.seqW, H = S.ref.seqH;
      if (Math.abs(m.r) < 1e-4 && (m.sx > 1.01 || m.sy > 1.01)) {
        const l = ((0 - m.px) / m.sx + m.ax) / m.mw, t = ((0 - m.py) / m.sy + m.ay) / m.mh, r = ((W - m.px) / m.sx + m.ax) / m.mw, e = ((H - m.py) / m.sy + m.ay) / m.mh;
        cx.strokeStyle = 'rgba(255,255,255,.38)'; cx.lineWidth = d; cx.strokeRect(X(l), Y(t), X(r) - X(l), Y(e) - Y(t));
      }
    }
    const p = S.pending && S.pending.frame === i ? S.pending : mark;
    if (p) cross(X(p.x), Y(p.y), d);
  }

  function ring(x, y, col, d) {
    cx.beginPath(); cx.arc(x, y, 7 * d, 0, 7); cx.strokeStyle = 'rgba(0,0,0,.6)'; cx.lineWidth = 3.4 * d; cx.stroke();
    cx.strokeStyle = col; cx.lineWidth = 1.7 * d; cx.stroke();
  }

  function cross(x, y, d) {
    for (const [col, w] of [['rgba(0,0,0,.7)', 3], ['#fff', 1.2]]) {
      cx.strokeStyle = col; cx.lineWidth = w * d; cx.beginPath();
      for (const [a, b] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { cx.moveTo(x + a * 3 * d, y + b * 3 * d); cx.lineTo(x + a * 9 * d, y + b * 9 * d); }
      cx.stroke();
    }
    cx.fillStyle = '#fff'; cx.fillRect(x - d * .6, y - d * .6, d * 1.2, d * 1.2);
  }

  const LABEL = { lost: 'Target lost', estimated: 'Estimated position', limit: 'Not enough zoom to center' };

  function badge(i) {
    const c = S.cam, el = $('badge');
    let t = null;
    if (c && i >= c.lo && i <= c.hi) t = c.status[i - c.lo] === 2 ? 'lost' : c.status[i - c.lo] === 1 ? 'estimated' : c.limited[i - c.lo] && !attach.on ? 'limit' : null;
    el.hidden = !t;
    if (t) { el.className = t; el.textContent = LABEL[t]; }
    $('time').textContent = S.ref ? `${(i * S.ref.tb / TPS).toFixed(2)} s · ${i + 1}/${S.ref.frames}` : '–';
  }

  function drawBar() {
    const d = window.devicePixelRatio || 1, w = bar.width, h = bar.height;
    bx.setTransform(1, 0, 0, 1, 0, 0);
    bx.fillStyle = '#1c1c1c'; bx.fillRect(0, 0, w, h);
    if (!S.ref) return;
    const n = S.ref.frames, X = i => i / Math.max(1, n) * w, st = S.st, y = 8 * d, q = 13 * d;
    if (st) {
      bx.fillStyle = '#2e2e2e'; bx.fillRect(0, y, X(st.ready), q);
      const [lo, hi] = st.range;
      bx.fillStyle = S.cam ? '#3f6e55' : '#4a4a4a'; bx.fillRect(X(lo), y, X(hi + 1) - X(lo), q);
      if (S.cam) for (const s of S.cam.segments) {
        if (s.type === 'limit' && attach.on) continue;
        bx.fillStyle = { lost: '#e05252', estimated: '#e3b341', limit: '#5d82b3' }[s.type];
        bx.fillRect(X(s.from), y, Math.max(2 * d, X(s.to + 1) - X(s.from)), q);
      }
      if (st.dirty) { bx.fillStyle = 'rgba(255,255,255,.22)'; bx.fillRect(X(st.dirty[0]), y, X(st.dirty[1] + 1) - X(st.dirty[0]), q); }
      bx.fillStyle = '#9b9b9b';
      for (const c of st.cuts) bx.fillRect(X(c) - d / 2, y - 3 * d, d, q + 6 * d);
      bx.fillStyle = '#fff';
      for (const m of st.marks) { const x = X(m.frame + .5); bx.beginPath(); bx.moveTo(x, y + q / 2 - 5 * d); bx.lineTo(x + 4 * d, y + q / 2); bx.lineTo(x, y + q / 2 + 5 * d); bx.lineTo(x - 4 * d, y + q / 2); bx.fill(); }
      bx.fillStyle = '#c9c9c9'; bx.fillRect(X(lo), y - 3 * d, 2 * d, q + 6 * d); bx.fillRect(X(hi + 1) - 2 * d, y - 3 * d, 2 * d, q + 6 * d);
    }
    bx.fillStyle = '#f4f4f4'; bx.fillRect(X(S.frame + .5) - d, 0, 2 * d, h);
  }

  function go(i, sync = true) {
    if (!S.ref) return;
    S.frame = Math.max(0, Math.min(S.ref.frames - 1, Math.round(i)));
    draw();
    if (!sync) return;
    const ref = S.ref;
    clearTimeout(go.t);
    go.t = setTimeout(() => { if (S.ref !== ref || S.playing) return; S.cti = ref.start + S.frame * ref.tb; Host.call('seek', { seqId: ref.seqId, ticks: S.cti }).catch(() => {}); }, 120);
  }

  function play(on) {
    if (!S.sid) return;
    const was = S.playing;
    S.playing = on;
    $('playIcon').setAttribute('d', on ? 'M4 3h3v10H4zM9 3h3v10H9z' : 'M5 3l8 5-8 5z');
    if (!on) { go(S.frame, was); return; }
    const [lo, hi] = S.st ? S.st.range : [0, S.ref.frames - 1];
    let from = S.frame >= hi || S.frame < lo ? lo : S.frame, t0 = performance.now();
    const fps = TPS / S.ref.tb;
    const loop = t => {
      if (!S.playing) return;
      let i = from + Math.max(0, Math.floor((t - t0) / 1000 * fps));
      if (i > hi) { from = lo; t0 = t; i = lo; }
      if (i !== S.frame) { S.frame = i; draw(); }
      requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
  }

  function ui() {
    const st = S.st, job = st && st.job, run = !!(job && job.state === 'running'), marks = st ? st.marks.length : 0;
    $('empty').hidden = !!S.sid;
    $('clip').textContent = S.ref ? S.ref.name : 'Select a clip in the timeline';
    $('clip').classList.toggle('on', !!S.ref);
    $('track').textContent = run ? 'Cancel' : st && st.tracked && st.dirty ? 'Fix' : 'Track';
    $('track').disabled = !S.sid || S.busy || (!run && !marks);
    attach.ui(run);
    $('apply').disabled = !S.cam || run || S.busy || !!(st && st.dirty);
    $('undo').disabled = $('newTarget').disabled = !marks || run || S.busy;
    $('play').disabled = !S.sid;
    const al = S.cam && S.cam.segments.some(s => s.type !== 'limit' || !attach.on);
    $('prevAlert').disabled = $('nextAlert').disabled = !al;
    for (const k of ['setIn', 'setOut', 'fullRange']) $(k).disabled = !S.sid || run;
    $('seqRange').disabled = !S.sid || run;
    $('fullRange').classList.toggle('on', !!(st && st.range[0] === 0 && st.range[1] === S.ref.frames - 1));
    $('revert').hidden = !S.applied;
    $('revert').disabled = run || S.busy;
    document.querySelectorAll('#view button').forEach(b => { b.classList.toggle('on', b.dataset.v === S.view); if (b.dataset.v === 'framed') b.disabled = !S.cam; });
    const loading = st && st.stage !== 'ready' && st.stage !== 'error' && !run && !st.tracked && marks === 0 ? st : null;
    $('progress').hidden = !run && !loading;
    if (run) { $('fill').style.width = (job.progress * 100).toFixed(1) + '%'; $('stageText').textContent = job.stage; }
    else if (loading) { $('fill').style.width = (loading.stage === 'decoding' ? loading.ready / loading.frames * 60 : 80) + '%'; $('stageText').textContent = loading.stage === 'decoding' ? 'Reading the clip' : 'Preparing the analysis'; }
    cacheSize();
    Zoom.show();
    draw();
  }

  const Nests = (() => {
    const dir = path.join(Engine.home, 'cache', 'nests'), made = [];
    const spare = Platform.win ? path.join(process.env.PUBLIC || 'C:\\Users\\Public', 'Orsted', 'nests') : null;
    const homes = () => [dir].concat(spare || []).sort((a, b) => /[^\x20-\x7e]/.test(a) - /[^\x20-\x7e]/.test(b));
    const gone = f => { try { fs.unlinkSync(f); } catch (e) {} };
    const flight = new Map();
    async function file(ref) {
      const n = ref.nest, id = [ref.project, n.seqId, n.sig].join('|'), key = [id, n.from, n.to].join('|');
      const hit = made.find(m => m.id === id && m.from <= n.from && m.to >= n.to && fs.existsSync(m.file));
      if (hit) { made.push(made.splice(made.indexOf(hit), 1)[0]); return hit; }
      if (ref.frames > 3600) throw new Error(`This nest is too long (${ref.frames} frames). Trim it to 3600 frames or fewer.`);
      Loading.step = 'render'; message('Opening ' + ref.name + '…', STEPS.render);
      if (!flight.has(key)) { const job = render(ref, id).finally(() => flight.delete(key)); flight.set(key, job); }
      return flight.get(key);
    }
    async function render(ref, id) {
      const n = ref.nest, name = Date.now().toString(36) + '.mp4', t0 = Date.now();
      let r = null, out = null;
      await new Promise(q => setTimeout(q, 60));
      for (const d of homes()) {
        out = path.join(d, name);
        try { fs.mkdirSync(d, { recursive: true }); } catch (e) { continue; }
        r = await Host.call('render', { ref, file: out });
        const back = await Host.call('marks', r.was).catch(() => ({ ok: false }));
        Log.write('nest.render', { ms: Date.now() - t0, said: r.said, made: r.exists, frames: Math.round((n.to - n.from) / n.tb), marks: back.ok });
        if (r.exists || /cancel/i.test(r.said)) break;
      }
      if (r && /cancel/i.test(r.said)) { gone(out); throw new Error('The nest was not read, because its rendering was canceled.'); }
      if (!r || !r.exists || !/^(No Error|true|0)$/i.test(r.said)) { gone(out); throw Engine.problem('TRACKER_NEST_RENDER_FAILED', 'Premiere Pro did not finish rendering this nest.', r && r.said); }
      const m = { id, from: n.from, to: n.to, file: out };
      made.push(m);
      while (made.length > 3) gone(made.shift().file);
      return m;
    }
    window.addEventListener('beforeunload', () => made.forEach(m => gone(m.file)));
    return { file, made, spare };
  })();
  const fresh = async () => { if (S.ref && S.ref.nest) await Host.call('fresh', S.ref); };

  async function load() {
    const tk = ++S.loadToken;
    S.next = true;
    play(false);
    let r;
    try { r = await Host.call('load'); } catch (e) { if (tk === S.loadToken) { await drop(); message(e.message); } return; }
    if (tk !== S.loadToken) return;
    Engine.cancel(5000);
    await drop();
    if (tk !== S.loadToken) return;
    S.ref = r.ref; S.geo = r.geo; S.fit = 1; Zoom.reset([r.ref.seqId, r.ref.nodeId].join());
    loading(r.ref.name); $('clip').textContent = r.ref.name;
    try {
      const nest = r.ref.nest, own = nest ? await Nests.file(r.ref) : null;
      if (tk !== S.loadToken) return;
      const o = await Engine.open(Object.assign({ path: own ? own.file : r.ref.path, srcIn: r.ref.inPoint / TPS, fps: TPS / r.ref.tb, frames: r.ref.frames }, own ? { offset: own.from / TPS, key: ['nest', nest.seqId, nest.sig].join(':') } : {}), s => { if (tk === S.loadToken) stage(s); });
      if (tk !== S.loadToken) return;
      loaded();
      S.info = { width: o.width, height: o.height, par: o.par }; S.sid = o.sid; S.st = o; held = false; hold();
      if (r.ref.interpFps && o.mediaFps && Math.abs(r.ref.interpFps / o.mediaFps - 1) > 0.005) throw new Error(`The media is interpreted at ${r.ref.interpFps.toFixed(2)} fps, but the file is ${o.mediaFps.toFixed(2)} fps. Go back to the file frame rate in Modify > Interpret Footage.`);
      notice('');
      const at = Math.round((r.ref.cti - r.ref.start) / r.ref.tb);
      S.frame = at >= 0 && at < r.ref.frames ? at : 0;
      S.cti = r.ref.cti;
      findApplied();
      ui();
      firstFrame(tk);
      const wide = nest ? nest.w : o.width * o.par, tall = nest ? nest.h : o.height;
      S.fit = wide / (o.width * o.par);
      if (wide !== r.ref.seqW || tall !== r.ref.seqH) {
        if (typeof r.ref.fitted === 'boolean') S.fit *= r.ref.fitted ? Math.min(r.ref.seqW / wide, r.ref.seqH / tall) : 1;
        else { while (tk === S.loadToken && !Active.on()) await new Promise(q => setTimeout(q, 200)); if (tk === S.loadToken) await calibrate(tk); }
      }
      if (tk !== S.loadToken) return;
      const sg = await Host.call('pulse', S.ref); S.sig = sg.sig;
      if (S.st.tracked) { await camera(); S.view = 'framed'; notice('Saved path restored. Adjust the zoom or apply it as is.'); if (r.ref.over) { notice(''); await attach.use(true); } }
      else if (r.ref.over && r.ref.span) {
        const lo = Math.max(0, Math.round((r.ref.span[0] - r.ref.start) / r.ref.tb)), hi = Math.min(r.ref.frames, Math.round((r.ref.span[1] - r.ref.start) / r.ref.tb)) - 1;
        if (hi > lo) { S.st = await Engine.call('range', { sid: S.sid, lo, hi }); if (S.frame < lo || S.frame > hi) go(lo, false); notice(`${r.ref.over === 1 ? '1 text is' : r.ref.over + ' texts are'} selected. Click the target and then Track: only their part of the clip is analyzed.`); }
      }
      ui(); watch();
      Log.write('load.done', { tracked: !!S.st.tracked, path: !!S.cam, current: tk === S.loadToken });
    } catch (e) { if (tk === S.loadToken) { Log.write('load.failed', { id: e.id, text: e.message }); await drop(); broken(e); } }
  }

  async function firstFrame(tk) {
    const t0 = Date.now(), sid = S.sid;
    let moved = t0, seen = -1, told = false;
    const own = () => tk === S.loadToken && sid === S.sid;
    while (own()) {
      if (Frames.any()) { Log.write('preview.first', { ms: Date.now() - t0 }); if (told) ui(); return; }
      let st = null;
      try { st = await Engine.call('status', { sid }); } catch (e) { if (!own()) return; }
      if (!own()) return;
      let e = null;
      if (st && (st.ready !== seen || st.paused)) { seen = st.ready; moved = Date.now(); }
      if (st && st.stage === 'error' && !st.ready) e = Engine.problem(st.errorId || 'TRACKER_FIRST_FRAME_FAILED', st.error);
      else if (Date.now() - moved > Engine.limits.frame * 1000) e = Engine.problem('TRACKER_FIRST_FRAME_TIMEOUT', 'The preview of this clip did not appear.');
      if (e) { S.loadToken++; Log.write('preview.failed', { id: e.id, text: e.message, ready: seen, ms: Date.now() - t0 }); S.sid = null; Engine.stop(); await drop(); broken(e); return; }
      if (Date.now() - t0 > 2500 && st && st.ready) { Frames.get(Math.min(S.frame, st.ready - 1)); draw(); }
      if (Date.now() - t0 > 2500 && !told) { told = true; message('Opening ' + S.ref.name + '…', STEPS.frame, 'Cancel', cancel); }
      await new Promise(r => setTimeout(r, told ? 300 : 120));
    }
  }

  async function calibrate(tk) {
    const g = S.geo, i = S.frame, stem = path.join(Engine.home, 'cache', S.sid, 'premiere'), file = stem + '.png';
    const shot = await Host.call('snapshot', { ref: S.ref, ticks: S.ref.start + i * S.ref.tb, file: stem }).catch(e => ({ ok: false, text: e.message }));
    for (let k = 0; k < 100 && !fs.existsSync(file); k++) await new Promise(r => setTimeout(r, 50));
    await new Promise(r => setTimeout(r, 120));
    if (tk !== S.loadToken) return;
    if (!fs.existsSync(file)) { Log.write('calibrate.failed', { ok: !!shot.ok, text: shot.text }); notice('Could not check the media size in the Program Monitor. Check the framed preview before applying.', 'warn'); return; }
    const c = await Engine.call('calibrate', { sid: S.sid, frame: i, file, seqW: S.ref.seqW, seqH: S.ref.seqH, scaleX: g.scaleX[i], scaleY: g.scaleY[i], anchor: g.anchor[i], position: g.position[i] });
    S.fit = c.fit;
    Log.write('calibrate.done', { kind: c.kind, score: c.score, other: c.other });
    if (c.score < 0.6 || c.score - c.other < 0.03) notice('Could not tell if the media uses “Scale to Frame Size”. Check the framed preview before applying.', 'warn');
  }

  async function drop() {
    const sid = S.sid;
    Object.assign(S, { ref: null, geo: null, sid: null, info: null, st: null, cam: null, pending: null, applied: null, sig: null, view: 'source', rest: null, busy: false, next: false });
    Frames.clear(); Detail.clear();
    attach.reset();
    notice('');
    ui();
    if (sid) await Engine.call('close', { sid }).catch(() => {});
  }

  function take(st) {
    S.st = st;
    if (st.tracked || !S.cam) return;
    S.cam = null; S.view = 'source';
  }

  let watching = false;
  async function watch() {
    if (watching) return;
    watching = true;
    let last = '', gone = null;
    while (S.sid) {
      try {
        const sid = S.sid, st = await Engine.call('status', { sid });
        if (!S.sid) break;
        if (sid !== S.sid) continue;
        const was = S.st && S.st.job && S.st.job.state;
        take(st); hold();
        if (st.error) notice(st.error + (st.errorId ? ' (' + st.errorId + ')' : ''), 'bad');
        const now = st.job && st.job.state;
        if (was === 'running' && now !== 'running') await finished(st.job);
        const key = JSON.stringify([st.ready, st.stage, st.job, st.marks.length, st.dirty, st.range]);
        if (key !== last) { last = key; ui(); }
        const idle = st.stage === 'ready' && now !== 'running';
        await new Promise(r => setTimeout(r, idle ? 900 : 160));
      } catch (e) { if (!S.sid) break; if (e.code === 410) { await new Promise(r => setTimeout(r, 200)); if (gone === S.sid) break; gone = S.sid; continue; } fail(e); await new Promise(r => setTimeout(r, 1500)); if (!S.sid) break; }
    }
    watching = false;
  }

  async function finished(job) {
    if (job.state === 'done') {
      await camera();
      if (!S.cam) return;
      S.view = 'framed';
      const p = await Host.call('peek').catch(() => null), texts = attach.on || attach.touches(p);
      if (texts) { if (S.frame < S.st.range[0] || S.frame > S.st.range[1]) go(S.st.range[0], false); await attach.use(true); if (!S.cam) return; }
      const seg = S.cam.segments, lost = seg.filter(s => s.type === 'lost').length, est = seg.filter(s => s.type === 'estimated').length;
      if (lost) notice(`The target was lost in ${lost === 1 ? '1 section' : lost + ' sections'}. Go to the alert and click the target again.`, 'warn', 'Go to alert', () => jump(1, 'lost'));
      else if (est) notice(`${est === 1 ? '1 short section was estimated' : est + ' short sections were estimated'} while the target was hidden.`, 'warn', 'Show', () => jump(1, 'estimated'));
      else notice(`Done in ${job.seconds.toFixed(1)} s.`, 'good');
      if (!texts && !S.playing) { S.frame = lost ? S.frame : S.st.range[0]; if (!lost) play(true); }
    } else if (job.state === 'error') notice(job.error, 'bad');
    else notice('Analysis canceled. Nothing was changed.');
  }

  function range() { return S.st.range; }

  async function camera() {
    if (!S.sid || !S.st.tracked) { S.cam = null; return; }
    const g = S.geo, cur = g.current, own = ledgerFor(cur), [lo, hi] = range();
    S.rest = own ? own.rest : cur.varying ? g.position[lo] : cur.value;
    const partIn = lo > 0, partOut = hi < S.ref.frames - 1, sid = S.sid;
    const c = await Engine.call('camera', {
      sid, follow: prefs.follow,
      geo: { seqW: S.ref.seqW, seqH: S.ref.seqH, fit: S.fit, scaleX: g.scaleX, scaleY: g.scaleY, rotation: g.rotation, anchor: g.anchor, position: g.position },
      options: { smooth: prefs.smooth, step: prefs.step, limit: prefs.limit, rest: S.rest, blendIn: partIn ? prefs.blend : 0, blendOut: partOut ? prefs.blend : 0 },
    });
    if (sid === S.sid) { S.cam = c; $('limitNote').hidden = c.guard || !prefs.limit; await attach.sync(); }
  }

  let camBusy = false, camAgain = false;
  async function refresh() {
    if (camBusy) { camAgain = true; return; }
    camBusy = true;
    try { do { camAgain = false; if (S.st && S.st.tracked) await camera(); } while (camAgain); ui(); } catch (e) { fail(e); } finally { camBusy = false; }
  }

  function jump(dir, type) {
    if (!S.cam) return;
    play(false);
    const all = S.cam.segments.filter(s => type ? s.type === type : s.type !== 'limit' || !attach.on);
    if (!all.length) return;
    const s = dir > 0 ? all.find(q => q.from > S.frame) || all[0] : [...all].reverse().find(q => q.from < S.frame) || all[all.length - 1];
    if (s.type !== 'limit' && !attach.on) S.view = 'source';
    go(s.type === 'lost' ? s.from : Math.round((s.from + s.to) / 2)); ui();
  }

  function toMedia(e) {
    const b = box(), at = View.inside(b, View.pointer(e, cv)), [u, v] = at;
    if (u < 0 || v < 0 || u > b.w || v > b.h) return { at, out: true };
    if (b.framed) {
      const m = motion(S.frame), a = u - m.px, c = v - m.py, co = Math.cos(-m.r), si = Math.sin(-m.r);
      return { at, x: ((a * co - c * si) / m.sx + m.ax) / m.mw, y: ((a * si + c * co) / m.sy + m.ay) / m.mh };
    }
    return { at, x: u / b.w, y: v / b.h };
  }

  cv.addEventListener('mousedown', e => {
    if (Hand.take(e)) return;
    if (!S.sid || S.busy || S.next || e.button) return;
    if (S.st.job && S.st.job.state === 'running') return;
    if (attach.on) { attach.down(e); return; }
    play(false);
    const p = toMedia(e);
    if (p.out) return;
    Zoom.halt();
    S.drag = { a: p, from: p.at, to: p.at, box: false };
  });
  window.addEventListener('mousemove', e => {
    if (!S.drag) return;
    const p = toMedia(e);
    S.drag.to = p.at; if (!p.out) S.drag.b = p;
    if (Math.hypot(p.at[0] - S.drag.from[0], p.at[1] - S.drag.from[1]) * box().k > 8 * (window.devicePixelRatio || 1)) S.drag.box = true;
    draw();
  });
  window.addEventListener('mouseup', async () => {
    const g = S.drag;
    if (!g) return;
    S.drag = null;
    let m = { x: g.a.x, y: g.a.y }, bb = null;
    if (g.box && g.b) {
      bb = [Math.min(g.a.x, g.b.x), Math.min(g.a.y, g.b.y), Math.max(g.a.x, g.b.x), Math.max(g.a.y, g.b.y)];
      m = { x: (bb[0] + bb[2]) / 2, y: (bb[1] + bb[3]) / 2 };
    }
    const [lo, hi] = range();
    if (S.frame < lo || S.frame > hi) { notice('This frame is outside the chosen range.', 'warn'); draw(); return; }
    const sid = S.sid, had = !!S.cam;
    if (S.next) { draw(); return; }
    S.pending = { frame: S.frame, x: m.x, y: m.y };
    S.busy = true; S.view = 'source'; ui();
    try {
      const st = await Engine.call('mark', { sid, frame: S.frame, x: m.x, y: m.y, box: bb });
      if (sid !== S.sid) return;
      take(st);
      if (S.st.tracked) { await camera(); notice('Correction marked. Click Fix to redo only this region.'); }
      else notice(had ? 'Target marked. Click Track to analyze this clip again with the new mark.' : '');
    } catch (e) { if (sid === S.sid) fail(e); } finally { if (sid === S.sid) { S.pending = null; S.busy = false; ui(); } }
  });

  let scrub = false;
  const barFrame = e => { const r = bar.getBoundingClientRect(); return Math.floor((e.clientX - r.left) / r.width * S.ref.frames); };
  bar.addEventListener('mousedown', e => { if (!S.ref) return; play(false); scrub = true; go(barFrame(e)); });
  window.addEventListener('mousemove', e => { if (scrub) go(barFrame(e)); });
  window.addEventListener('mouseup', () => { scrub = false; });

  document.addEventListener('click', e => { const b = e.target.closest('button'); if (b && e.detail) b.blur(); });

  const act = f => async () => { try { await f(); } catch (e) { fail(e); } finally { ui(); } };

  $('reload').onclick = act(load);
  $('play').onclick = () => play(!S.playing);
  $('prevAlert').onclick = () => jump(-1);
  $('nextAlert').onclick = () => jump(1);
  $('track').onclick = act(async () => {
    const run = S.st.job && S.st.job.state === 'running';
    const sid = S.sid;
    play(false); notice('');
    S.busy = true; ui();
    try { const st = await Engine.call(run ? 'cancel' : 'track', { sid }); if (sid === S.sid) take(st); } finally { if (sid === S.sid) S.busy = false; }
    watch();
  });
  $('undo').onclick = act(async () => { S.st = await Engine.call('undo', { sid: S.sid }); if (!S.st.tracked) { S.cam = null; S.view = 'source'; } else await camera(); });
  $('newTarget').onclick = act(async () => { play(false); S.st = await Engine.call('reset', { sid: S.sid }); S.cam = null; S.view = 'source'; notice('Click the new target.'); });

  async function setRange(lo, hi) {
    S.st = await Engine.call('range', { sid: S.sid, lo, hi });
    if (S.st.tracked && !S.st.dirty) await camera();
  }
  $('setIn').onclick = act(() => setRange(S.frame, Math.max(range()[1], S.frame + 1)));
  $('setOut').onclick = act(() => setRange(Math.min(range()[0], S.frame - 1), S.frame));
  $('fullRange').onclick = act(() => setRange(0, S.ref.frames - 1));
  $('seqRange').onclick = act(async () => {
    const io = await Host.call('inout');
    if (io.seqIn === null && io.seqOut === null) throw new Error('Mark In and Out in the sequence first.');
    const f = t => Math.round((t - S.ref.start) / S.ref.tb), lo = io.seqIn === null ? 0 : Math.max(0, f(io.seqIn)), hi = io.seqOut === null ? S.ref.frames - 1 : Math.min(S.ref.frames - 1, f(io.seqOut) - 1);
    if (hi <= lo) throw new Error('The sequence In/Out does not cross this clip.');
    await setRange(lo, hi);
  });

  document.querySelectorAll('#view button').forEach(b => { b.onclick = () => { S.view = b.dataset.v; ui(); }; });

  function bind(id, key, conv) {
    $(id).querySelectorAll('button').forEach(b => {
      b.classList.toggle('on', String(prefs[key]) === b.dataset.v);
      b.onclick = () => { prefs[key] = conv(b.dataset.v); $(id).querySelectorAll('button').forEach(q => q.classList.toggle('on', q === b)); save(prefsFile, prefs); refresh(); };
    });
  }
  bind('follow', 'follow', String);
  bind('step', 'step', Number);
  $('smooth').value = prefs.smooth; $('smoothOut').textContent = prefs.smooth || 'off';
  $('smooth').oninput = () => { prefs.smooth = +$('smooth').value; $('smoothOut').textContent = prefs.smooth || 'off'; save(prefsFile, prefs); refresh(); };
  $('blend').value = prefs.blend; $('blendOut').textContent = prefs.blend + ' f';
  $('blend').oninput = () => { prefs.blend = +$('blend').value; $('blendOut').textContent = prefs.blend + ' f'; save(prefsFile, prefs); refresh(); };
  $('limit').checked = prefs.limit;
  $('limit').onchange = () => { prefs.limit = $('limit').checked; save(prefsFile, prefs); refresh(); };

  const close = (a, b) => Math.abs(a[1] - b[1]) < 2e-4 && Math.abs(a[2] - b[2]) < 2e-4;
  function match(cur, state) {
    if (cur.varying !== state.varying) return 0;
    if (!cur.varying) return Math.abs(cur.value[0] - state.value[0]) + Math.abs(cur.value[1] - state.value[1]) < 2e-4 ? 1 : 0;
    if (!state.keys.length || !cur.keys.length) return 0;
    const m = new Map(state.keys.map(k => [Math.round(k[0] / 1000), k]));
    const hit = cur.keys.filter(k => { const q = m.get(Math.round(k[0] / 1000)); return q && close(q, k); }).length;
    return hit / Math.max(cur.keys.length, state.keys.length);
  }
  function ledgerFor(cur) {
    if (!cur.varying) return null;
    const list = read(ledgerFile, []).filter(e => e.path === S.ref.path);
    for (const done of [false, true]) {
      let best = null, score = 0;
      for (const e of list) {
        if (!!e.reverted !== done) continue;
        const m = match(cur, e.after);
        if (m && (m > score || (m === score && (e.reverted || e.id) >= (best.reverted || best.id)))) { best = e; score = m; }
      }
      if (score >= 0.5) return Object.assign({}, best, { exact: score > 0.999 });
    }
    return null;
  }
  function findApplied() { S.applied = ledgerFor(S.geo.current); }

  function buildState(own) {
    const c = S.cam, r = S.ref, at = f => r.inPoint + f * r.tb, keys = [], lo = c.lo, hi = c.hi;
    if (own) for (const k of S.geo.current.keys) { const f = (k[0] - r.inPoint) / r.tb; if (f < lo - 1.01 || f > hi + 1.01) keys.push(k); }
    if (lo > 0) keys.push([at(lo - 1), S.rest[0], S.rest[1]]);
    for (const k of c.keys) keys.push([at(k.frame), k.x, k.y]);
    if (hi < r.frames - 1) keys.push([at(hi + 1), S.rest[0], S.rest[1]]);
    keys.sort((a, b) => a[0] - b[0]);
    return { varying: true, keys };
  }

  async function apply(force) {
    play(false);
    S.busy = true; ui();
    try {
      await fresh();
      S.geo = await Host.call('geometry', S.ref);
      const cur = S.geo.current, own = ledgerFor(cur);
      if (cur.varying && cur.keys.length && !own) throw new Error('This clip already has your own Position animation. To protect your work, nothing was written. Remove the Position keyframes (or duplicate the clip) and click Apply again.');
      if (own && !own.exact && !force) { notice('You edited keyframes after the last Apply. Applying again replaces those edits (Revert brings them back).', 'warn', 'Replace', act(() => apply(true))); return; }
      await camera();
      if (!S.cam) throw new Error('This clip has no finished track. Click Track, then Apply.');
      const state = buildState(own), c = S.cam, probe = [];
      const stepP = Math.floor(c.n / 240) | 1;
      for (let f = c.lo; f <= c.hi; f += stepP) probe.push(f);
      const r = await Host.call('apply', { ref: S.ref, expect: cur, state, probe: probe.map(f => S.ref.inPoint + f * S.ref.tb) });
      let worst = 0;
      r.probe.forEach((p, k) => { const w = c.pos[probe[k] - c.lo]; worst = Math.max(worst, Math.hypot((p[0] - w[0]) * S.ref.seqW, (p[1] - w[1]) * S.ref.seqH)); });
      const list = read(ledgerFile, []);
      const entry = { id: Date.now(), project: S.ref.project, seqId: S.ref.seqId, path: S.ref.path, trackId: c.trackId, rest: S.rest, before: r.before, after: r.after };
      list.push(entry);
      save(ledgerFile, list.slice(-400));
      S.applied = Object.assign({ exact: true }, entry);
      S.geo = await Host.call('geometry', S.ref);
      S.sig = (await Host.call('pulse', S.ref)).sig || S.sig;
      const lost = c.segments.some(s => s.type === 'lost');
      notice(`${c.keys.length} Position keyframes applied (maximum deviation ${worst.toFixed(1)} px).` + (r.scaleIntact ? '' : ' Warning: Scale changed while writing.') + (lost ? ' The target is lost in part of the clip.' : ''), lost || !r.scaleIntact ? 'warn' : 'good');
      S.last = { worst, keys: c.keys.length, scaleIntact: r.scaleIntact };
    } finally { S.busy = false; ui(); }
  }
  $('apply').onclick = act(() => apply(false));

  async function revert(force) {
    S.busy = true; ui();
    try {
      S.geo = await Host.call('geometry', S.ref);
      const cur = S.geo.current, own = ledgerFor(cur);
      if (!own) { S.applied = null; throw new Error('The current Position did not come from Orsted Tracker. Nothing was changed.'); }
      if (!own.exact && !force) { notice('You made edits after Apply. Revert also removes those edits.', 'warn', 'Revert anyway', act(() => revert(true))); return; }
      await Host.call('apply', { ref: S.ref, expect: cur, state: own.before });
      save(ledgerFile, read(ledgerFile, []).map(e => e.id === own.id ? Object.assign({}, e, { reverted: Date.now() }) : e));
      S.geo = await Host.call('geometry', S.ref);
      findApplied();
      if (S.st.tracked) await camera();
      notice('Position is back to what it was before Apply.', 'good');
    } finally { S.busy = false; ui(); }
  }
  $('revert').onclick = act(() => revert(false));

  const about = OrstedAbout.mount({
    button: $('about'), tool: 'Orsted Tracker', version: VERSION,
    notices: [
      ['SAM 2.1', '© Meta Platforms. Code and model, Apache License 2.0.'],
      ['TAPIR / BootsTAPIR', '© Google DeepMind. Code and model, Apache License 2.0.'],
      ['PyTorch, NumPy, SciPy, PyAV and other Python packages', 'are listed with their licenses in THIRD-PARTY-NOTICES.md.'],
      ['Adobe Premiere Pro', 'is a trademark of Adobe. Orsted is not affiliated with or endorsed by Adobe.'],
    ],
  });

  window.addEventListener('keydown', e => {
    if (about.open) return;
    if (e.target.tagName === 'TEXTAREA' || e.target.tagName === 'SELECT' || (e.target.tagName === 'INPUT' && (e.target.type === 'number' || e.target.type === 'text'))) return;
    if (e.target.tagName === 'INPUT' && e.key.startsWith('Arrow')) return;
    const k = e.key;
    if (k === ' ') { e.preventDefault(); Hand.key(true); }
    else if (k === 'ArrowLeft' || k === 'ArrowRight') { play(false); go(S.frame + (k === 'ArrowLeft' ? -1 : 1) * (e.shiftKey ? 5 : 1)); }
    else if (k === '[') jump(-1);
    else if (k === ']') jump(1);
    else if (k.toLowerCase() === 'i' && S.sid) $('setIn').click();
    else if (k.toLowerCase() === 'o' && S.sid) $('setOut').click();
    else if (k === 'Escape' && S.st && S.st.job && S.st.job.state === 'running') $('track').click();
  });

  const typing = e => !!e && (e.tagName === 'TEXTAREA' || (e.tagName === 'INPUT' && /^(text|number)$/.test(e.type)));
  const own = (Platform.win ? [32, 37, 39, 27] : [49, 123, 124, 53]).map(keyCode => ({ keyCode }));
  const edit = Platform.win ? [65, 67, 86, 88].map(keyCode => ({ keyCode, ctrlKey: true })) : [0, 8, 9, 7].map(keyCode => ({ keyCode, metaKey: true }));
  try { new CSInterface().registerKeyEventsInterest(JSON.stringify(own.concat(edit))); } catch (e) {}
  window.addEventListener('keydown', e => {
    if (Platform.win || !typing(e.target) || !e.metaKey || e.altKey || e.shiftKey) return;
    const f = { a: 'selectAll', c: 'copy', x: 'cut', v: 'paste' }[e.key.toLowerCase()];
    if (f) { e.preventDefault(); document.execCommand(f); }
  }, true);

  function waiting(name) {
    if (S.sid) { if (!S.next) { S.next = true; notice(`“${name}” is selected. Click this panel to open it.`); } return; }
    message(`Click here to open “${name}”.`);
  }

  let timer = null, polling = false;
  function kick() { if (begin.on && !polling) { clearTimeout(timer); poll(); } else if (!begin.on) begin(); }

  async function poll() {
    polling = true;
    Active.changed();
    if (Active.shown() && !document.hidden && !S.busy && !S.playing) {
      try {
        const run = S.st && S.st.job && S.st.job.state === 'running';
        const p = await Host.call(S.ref ? 'pulse' : 'peek', S.ref || undefined);
        const cur = S.ref && p.nodeId === S.ref.nodeId && p.seqId === S.ref.seqId && p.start === S.ref.start && p.end === S.ref.end && p.inPoint === S.ref.inPoint;
        const key = [p.seqId, p.nodeId, p.start, p.end, p.inPoint].join();
        const other = p.count === 1 && !cur && !run && !attach.holds(p) && !attach.touches(p) && !(p.media === false && S.sid);
        if (S.next && !other) { S.next = false; notice(''); }
        attach.settle(p);
        if (other && poll.tried !== key) { if (Active.on()) { poll.tried = key; await load(); } else waiting(p.name || 'the selected clip'); }
        else if (attach.touches(p) && !(attach.on && attach.A.kind === 'layer')) await attach.texts(p);
        else if (attach.holds() && (p.count === 1 || p.over === 1)) await attach.selected(p);
        else if (p.count !== 1 && !S.ref) { poll.tried = null; message(p.none ? 'Open a sequence in the timeline.' : p.count > 1 ? 'Select only one video clip at a time.' : 'Select a video clip in the timeline.'); }
        if (S.ref && p.seqId === S.ref.seqId && S.sid) {
          if (p.cti !== S.cti && !scrub) { S.cti = p.cti; const f = Math.round((p.cti - S.ref.start) / S.ref.tb); if (f >= 0 && f < S.ref.frames) go(f, false); }
          if (p.sig && S.sig && p.sig !== S.sig) { S.sig = p.sig; S.geo = await Host.call('geometry', S.ref); if (S.st.tracked) { await refresh(); if (S.applied) notice('The zoom changed. Position was recalculated from the saved path. Click Apply to update.', 'warn'); } }
        }
      } catch (e) {}
    }
    polling = false;
    timer = setTimeout(poll, 650);
  }

  Engine.onexit = () => { if (S.sid) { S.loadToken++; S.sid = null; Frames.clear(); Detail.clear(); ui(); broken(Engine.problem('TRACKER_IPC_DISCONNECTED', 'The tracking engine stopped.')); } };
  new ResizeObserver(layout).observe($('stage'));
  window.addEventListener('resize', layout);

  function cacheBytes() {
    let n = 0;
    const walk = d => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const f = path.join(d, e.name); try { if (e.isDirectory()) walk(f); else n += fs.statSync(f).size; } catch (x) {} } };
    for (const d of [path.join(Engine.home, 'cache'), Nests.spare]) if (d) try { walk(d); } catch (e) {}
    return n;
  }
  function emptyCache() {
    const wipe = d => { let l = []; try { l = fs.readdirSync(d, { withFileTypes: true }); } catch (e) {} for (const e of l) { const f = path.join(d, e.name); try { if (e.isDirectory()) { wipe(f); fs.rmdirSync(f); } else fs.unlinkSync(f); } catch (x) {} } };
    wipe(path.join(Engine.home, 'cache')); if (Nests.spare) wipe(Nests.spare);
  }
  function cacheSize() {
    clearTimeout(cacheSize.t);
    cacheSize.t = setTimeout(() => {
      const n = cacheBytes(), run = !!(S.st && S.st.job && S.st.job.state === 'running');
      $('cacheSize').textContent = n < 5e4 ? '' : ' · ' + (n < 1e9 ? Math.max(1, Math.round(n / 1e6)) + ' MB' : (n / 1e9).toFixed(1) + ' GB');
      $('cacheClear').disabled = n < 5e4 || S.busy || run;
    }, 300);
  }
  $('cacheClear').onclick = act(async () => {
    const name = S.ref && S.ref.name;
    ++S.loadToken; play(false); loaded();
    if (S.ref) { const p = await Host.call('peek'); poll.tried = [p.seqId, p.nodeId, p.start, p.end, p.inPoint].join(); }
    await drop();
    emptyCache();
    Log.write('cache.clear', { left: cacheBytes() });
    if (name) message('The preview images were deleted.', 'Your tracks are saved and were not touched.', 'Open “' + name + '” again', () => { poll.tried = null; load(); });
    cacheSize();
  });

  const attach = Attach.mount({ active: Active.on, fresh, S, cv, cx, prefs, TPS, base, box, ring, draw, ui, go, play, notice, fail, act, read, save, store: () => save(prefsFile, prefs) });
  emptyCache();
  layout(); ui();
  window.__hc = { Zoom, Detail, box, view, attach, Nests, Active, S, load, apply, revert, go, play, prefs };
  function begin() {
    if (begin.on || begin.busy) return;
    if (!Active.on()) { message('Click here to start.'); clearTimeout(begin.t); begin.t = setTimeout(begin, 400); return; }
    begin.busy = true;
    message('Select a video clip in the timeline.'); Engine.start().then(() => Engine.call('warm')).then(() => { begin.busy = false; if (!begin.on) { begin.on = true; poll(); } }).catch(e => { message(e.message, e.id ? 'Error code: ' + e.id : '', 'Try Again', () => { begin.busy = false; begin(); }); });
  }
  begin();
})();
