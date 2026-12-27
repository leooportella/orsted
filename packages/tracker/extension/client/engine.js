const Engine = (() => {
  const fs = require('fs'), path = require('path'), cp = require('child_process'), crypto = require('crypto');
  const home = process.env.HC_HOME || Platform.support('tracker');
  const token = crypto.randomBytes(18).toString('hex');
  const LIMITS = Object.assign({ start: 90, queue: 60, libraries: 240, container: 90, probe: 90, session: 60, frame: 90, silent: 30 }, read(process.env.ORSTED_TRACKER_LIMITS));
  const REPAIR = ' If it happens again, repair Orsted Tracker in Orsted Launcher.';
  let child = null, base = null, starting = null, abort = null;

  function read(s) { try { return JSON.parse(s); } catch (e) { return {}; } }
  const wait = ms => new Promise(r => setTimeout(r, ms));
  const problem = (code, message, detail) => Object.assign(new Error(message), { id: code, detail });

  function rotate(f) {
    try { if (fs.statSync(f).size > 1e6) { try { fs.unlinkSync(f + '.old'); } catch (e) {} fs.renameSync(f, f + '.old'); } } catch (e) {}
  }

  function start() {
    if (base) return Promise.resolve(base);
    if (starting) return starting;
    const mine = new Promise((resolve, reject) => {
      const root = path.join(home, 'engine'), py = Platform.python(home, 'venv'), t0 = Date.now();
      if (!fs.existsSync(py) || !fs.existsSync(root)) return reject(problem('TRACKER_NOT_INSTALLED', 'The tracking engine is not installed. Install Orsted Tracker with Orsted Launcher.'));
      fs.mkdirSync(path.join(home, 'logs'), { recursive: true });
      const logFile = path.join(home, 'logs/engine.log');
      rotate(logFile);
      const log = fs.openSync(logFile, 'a');
      let me, ready = false, settled = false;
      const refuse = e => { if (settled) return; settled = true; clearTimeout(timer); Log.write('engine.failed', { id: e.id, detail: e.detail, ms: Date.now() - t0 }); reject(e); };
      const timer = setTimeout(() => { refuse(problem('TRACKER_RUNTIME_START_TIMEOUT', 'The tracking engine took too long to start.' + REPAIR)); if (child === me) stop(); }, LIMITS.start * 1000);
      try {
        me = cp.spawn(py, ['-u', '-m', 'hosted_cursor.server'], {
          cwd: root,
          env: Platform.environment({ PYTHONPATH: Platform.join([root, path.join(root, 'third_party')]), HC_HOME: home, HC_TOKEN: token, PYTORCH_ENABLE_MPS_FALLBACK: '1', ORSTED_RUN: Log.run, ORSTED_HANG_SECONDS: process.env.ORSTED_HANG_SECONDS || '45' }),
          windowsHide: true,
          stdio: ['pipe', 'pipe', log],
        });
      } catch (e) { refuse(problem('TRACKER_RUNTIME_START_FAILED', 'The tracking engine could not be started.' + REPAIR, e.code || e.message)); return; } finally { fs.closeSync(log); }
      child = me;
      Log.write('engine.spawn', { pid: me.pid });
      let out = '';
      me.stdin.on('error', () => {});
      me.stdout.on('data', d => {
        if (ready) return;
        out += d;
        const nl = out.indexOf('\n');
        if (nl < 0 || child !== me) return;
        try { base = 'http://127.0.0.1:' + JSON.parse(out.slice(0, nl)).port; } catch (e) { refuse(problem('TRACKER_RUNTIME_START_FAILED', 'The tracking engine did not start correctly.' + REPAIR, e.message)); return; }
        ready = settled = true;
        clearTimeout(timer);
        Log.write('engine.ready', { pid: me.pid, ms: Date.now() - t0 });
        resolve(base);
      });
      me.on('error', e => refuse(problem('TRACKER_RUNTIME_START_FAILED', 'The tracking engine could not be started.' + REPAIR, e.code || e.message)));
      me.on('exit', (code, signal) => {
        Log.write('engine.exit', { pid: me.pid, code, hex: code > 255 ? '0x' + code.toString(16) : undefined, signal, asked: child !== me, ms: Date.now() - t0 });
        const own = child === me;
        if (own) { base = null; child = null; starting = null; }
        if (!ready) refuse(problem('TRACKER_RUNTIME_START_FAILED', 'The tracking engine did not start.' + REPAIR, 'exit ' + code));
        else if (own && api.onexit) api.onexit();
      });
    });
    starting = mine;
    mine.catch(() => { if (starting === mine) starting = null; });
    return mine;
  }

  function stop() {
    const c = child;
    child = null; base = null; starting = null;
    if (c) { try { c.stdin.end(); } catch (e) {} try { c.kill(); } catch (e) {} }
  }

  async function send(b, name, body, signal) {
    let r;
    try { r = await fetch(b + '/' + name, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Token': token }, body: JSON.stringify(body || {}), signal }); }
    catch (e) { throw problem('TRACKER_IPC_DISCONNECTED', 'The tracking engine stopped. Reload the clip.', e.name + ' ' + e.message); }
    const j = await r.json();
    if (!r.ok) { const e = problem(j.id, j.error || 'The tracking engine failed.'); e.code = r.status; throw e; }
    return j;
  }

  async function call(name, body) { return send(await start(), name, body); }

  async function step(b) {
    const c = new AbortController(), t = setTimeout(() => c.abort(), 5000);
    try { return (await send(b, 'health', {}, c.signal)).step; } finally { clearTimeout(t); }
  }

  const SLOW = {
    queue: ['TRACKER_SESSION_TIMEOUT', 'The previous clip did not close.'],
    libraries: ['TRACKER_LIBRARY_LOAD_TIMEOUT', 'The tracking engine took too long to load. An antivirus can cause this the first time.'],
    container: ['TRACKER_MEDIA_OPEN_TIMEOUT', 'This media file took too long to open.'],
    probe: ['TRACKER_FIRST_FRAME_TIMEOUT', 'The first frame of this media took too long to read.'],
    session: ['TRACKER_SESSION_TIMEOUT', 'The tracking engine did not finish opening this clip.'],
  };

  async function open(req, at = () => {}) {
    const t0 = Date.now(), ms = () => Date.now() - t0;
    let done = false, cancelled = false, last = null, mine = null;
    Log.write('open.begin', Object.assign({ frames: req.frames, fps: Math.round(req.fps * 1000) / 1000 }, Log.media(req.path)));
    const quit = new Promise((_, reject) => { abort = mine = age => { if (ms() < (age || 0)) return; cancelled = true; reject(problem('TRACKER_CANCELED', 'Canceled.')); }; });
    quit.catch(() => {});
    const watch = async b => {
      let heard = Date.now();
      for (;;) {
        await wait(400);
        if (done) return new Promise(() => {});
        let s;
        try { s = await step(b); heard = Date.now(); } catch (e) { if (done) return new Promise(() => {}); if (base !== b) throw problem('TRACKER_IPC_DISCONNECTED', 'The tracking engine stopped while opening this clip.' + REPAIR); if (Date.now() - heard > LIMITS.silent * 1000) throw problem('TRACKER_IPC_DISCONNECTED', 'The tracking engine stopped answering.' + REPAIR, e.detail); continue; }
        if (!s) continue;
        if (s.name !== last) { last = s.name; at(last); Log.write('open.step', { step: last, ms: ms() }); }
        if (SLOW[s.name] && s.seconds > LIMITS[s.name]) throw problem(SLOW[s.name][0], SLOW[s.name][1], s.name + ' ' + Math.round(s.seconds) + ' s');
      }
    };
    try {
      at('start');
      const b = await Promise.race([start(), quit]);
      at('open');
      const work = send(b, 'open', req);
      work.catch(() => {});
      const o = await Promise.race([work, watch(b), quit]);
      Log.write('open.done', { ms: ms(), width: o.width, height: o.height, mediaFps: o.mediaFps, codec: o.codec });
      return o;
    } catch (e) {
      Log.write('open.failed', { id: e.id, text: e.message, detail: e.detail, step: last, ms: ms() });
      if (cancelled || /TIMEOUT|DISCONNECTED/.test(e.id || '')) stop();
      throw e;
    } finally { done = true; if (abort === mine) abort = null; }
  }

  const cancel = age => { if (abort) abort(age); };
  const frameURL = (sid, i) => `${base}/frame?sid=${sid}&i=${i}&k=${token}`;
  window.addEventListener('beforeunload', stop);
  const api = { start, stop, call, open, cancel, problem, frameURL, home, limits: LIMITS, onexit: null };
  return api;
})();
