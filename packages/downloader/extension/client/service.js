(() => {
  const cp = require('child_process'), path = require('path'), fs = require('fs'), cs = new CSInterface();
  const root = cs.getSystemPath(SystemPath.EXTENSION), jsx = path.join(root, 'host/downloader.jsx');
  const support = Platform.support('downloader'), bin = Platform.helper(root, 'Orsted Downloader');
  const place = cs.getSystemPath(SystemPath.HOST_APPLICATION) || '', app = Platform.application(place);
  let child = null, loaded = null, tries = 0, chain = Promise.resolve(), stats = null, slow = null, alive = false, wanted = false, next = null;
  Log.open(support, 'service', '0.2.2');

  const raw = code => new Promise(r => cs.evalScript(code, r));
  const ascii = v => JSON.stringify(v).replace(/[\u007f-\uffff]/g, c => '\\u' + ('0000' + c.charCodeAt(0).toString(16)).slice(-4));
  const send = m => { if (child) try { child.stdin.write(JSON.stringify(m) + '\n'); } catch (e) {} };

  function ensure() {
    if (!loaded) loaded = raw('$.evalFile(' + ascii(jsx) + ');typeof ORSTED_DL').then(v => { if (v !== 'object') { loaded = null; throw new Error('load ' + v); } });
    return loaded;
  }

  async function host(name, arg) {
    await ensure();
    const text = await raw(`ORSTED_DL.${name}(${ascii(arg || {})})`);
    try { return JSON.parse(text); } catch (e) { loaded = null; throw new Error(String(text).slice(0, 200)); }
  }

  async function taken({ code, mods }) {
    try {
      const q = JSON.parse(fs.readFileSync(path.join(Platform.support('search'), 'settings.json'), 'utf8'));
      for (const s of [q.shortcut, q.repeatLast]) if (s && s.code === code && s.mods === mods) return { by: 'Orsted Quick Search' };
    } catch (e) {}
    try { if (Platform.taken((await host('prefs')).path, { code, mods }, app)) return { by: 'Premiere' }; } catch (e) {}
    return { by: null };
  }

  const calls = { state: () => host('state'), bring: a => host('bring', a), taken };

  function call(m) {
    const work = async () => {
      let r;
      try { r = await calls[m.name](m.arg); } catch (e) { r = { error: { code: 'host', message: 'Premiere did not answer as expected. Try again.', detail: String(e.message || e) } }; }
      send(r && r.error ? { t: 'answer', id: m.id, error: r.error } : { t: 'answer', id: m.id, result: r });
    };
    if (!Object.prototype.hasOwnProperty.call(calls, m.name)) return;
    if (m.name === 'bring') chain = chain.then(work); else work();
  }

  function start() {
    clearTimeout(next);
    if (child) return;
    fs.mkdirSync(support, { recursive: true });
    const me = cp.spawn(bin, [support, Platform.identity(app, place)], { stdio: ['pipe', 'pipe', 'ignore'], detached: true, windowsHide: true, env: Object.assign({}, process.env, { ORSTED_RUN: Log.run }) });
    Log.write('window.spawn', { pid: me.pid, exists: fs.existsSync(bin), attempt: tries });
    let buf = '';
    child = me; alive = false;
    clearTimeout(slow);
    slow = setTimeout(() => { if (child === me) { Log.write('window.timeout', { id: 'DOWNLOADER_START_TIMEOUT' }); me.kill(); } }, 60000);
    me.stdout.setEncoding('utf8');
    me.stdin.on('error', () => {});
    me.stdout.on('data', d => {
      buf += d;
      const l = buf.split('\n');
      buf = l.pop();
      for (const x of l) {
        let m;
        try { m = JSON.parse(x); } catch (e) { continue; }
        if (m.t === 'ready') { clearTimeout(slow); tries = 0; alive = true; Log.write('window.ready', { pid: me.pid }); if (wanted) { wanted = false; send({ t: 'open' }); } } else if (m.t === 'call') call(m); else if (m.t === 'stats' && stats) { stats(m); stats = null; }
      }
    });
    me.on('error', e => { Log.write('window.failed', { id: 'DOWNLOADER_START_FAILED', text: e.code || e.message }); if (child === me) child = null; });
    me.on('exit', (code, signal) => { Log.write('window.exit', { pid: me.pid, code, signal, asked: child !== me }); if (child !== me) return; child = null; alive = false; if (++tries <= 5) next = setTimeout(start, 700 * tries); });
  }

  cs.addEventListener('com.orsted.downloader.open', () => { Log.write('open.menu', { running: !!child, ready: alive }); if (child && alive) return send({ t: 'open' }); wanted = true; if (!child) { tries = 0; start(); } });
  window.addEventListener('beforeunload', () => { const c = child; child = null; if (c) c.stdin.end(); });
  window.__service = { send, host, taken, pid: () => child && child.pid, stats: () => new Promise(r => { stats = r; send({ t: 'stats' }); }) };
  start();
})();
