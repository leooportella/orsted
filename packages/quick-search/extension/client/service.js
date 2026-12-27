(() => {
  const cp = require('child_process'), path = require('path'), fs = require('fs'), cs = Host.cs, VERSION = '0.4.1';
  const bin = Platform.helper(Host.root, 'Orsted Quick Search');
  const S = { items: [], byId: new Map(), index: null, busy: 0, repeating: false, loading: false, again: false, error: null, last: null, turn: 0, seen: null, undo: null, times: [], tries: 0, done: { at: 0 } };
  let child = null, chain = Promise.resolve(), watchers = [], timer = null, slow = null, alive = false, wanted = false, deaf = null, next = null;
  Log.open(Store.home, 'service', VERSION);

  function send(m) { if (child) try { child.stdin.write(JSON.stringify(m) + '\n'); } catch (e) {} }
  function counts() { const n = c => S.items.filter(i => i.category === c).length; return { effects: n('video') + n('audio'), presets: n('preset'), transitions: n('transition'), busy: S.loading, note: S.error }; }
  function config() { const s = Store.settings(); send({ t: 'config', settings: s, usage: Store.usage(), aliases: Store.aliases().map(a => ({ alias: a.alias, id: a.id, name: a.name, missing: !!a.missing })), index: counts(), version: VERSION }); }
  const say = (text, ok = false) => { if (text) send({ t: 'result', ok, text }); };

  function adopt(ix) {
    const before = S.items;
    S.index = ix; S.items = Catalog.items(ix); S.byId = new Map(S.items.map(i => [i.id, i]));
    const aliases = Store.aliases(), fixed = Links.repair(aliases, S.items, ix.sources.length);
    if (JSON.stringify(fixed) !== JSON.stringify(aliases)) Store.saveAliases(fixed);
    if (before.length) { const known = {}; for (const i of before) if (i.uid || i.hash) known[i.id] = { uid: i.uid, hash: i.hash }; const u = Links.rename(Store.usage(), known, S.items); if (u) Store.saveUsage(u); }
  }

  async function refresh(force) {
    if (S.loading) { S.again = S.again || force; return; }
    S.loading = true; config();
    try {
      const r = await Catalog.load(force);
      if (r.changed || !S.items.length || !S.fresh) { adopt(r.index); Catalog.publish(S.items); send({ t: 'items' }); }
      S.fresh = true; S.error = r.errors.length ? 'Some presets could not be read. ' + r.errors.join(' ') : null;
      watch();
    } catch (e) { Log.write('index.failed', { text: e.message }); if (S.items.length === 0 || force) S.error = e.message; if (!S.fresh) later(5000); } finally { S.loading = false; }
    config();
    if (S.again) { S.again = false; refresh(true); }
  }

  function later(ms) { clearTimeout(timer); timer = setTimeout(() => refresh(false), ms); }

  function watch() {
    const dirs = [...new Set(Catalog.watched().map(f => path.dirname(f)))];
    if (watchers.key === dirs.join('|')) return;
    watchers.forEach(w => w.close()); watchers = []; watchers.key = dirs.join('|');
    for (const d of dirs) try { const w = fs.watch(d, (e, f) => { if (!f || /\.prfpset$/i.test(f)) later(900); }); w.on('error', () => {}); watchers.push(w); } catch (e) {}
  }

  const look = () => Host.call('selection').then(v => ({ v }), e => ({ e }));

  async function perform(it, start, o) {
    const t0 = Date.now(), seen = o.seen ? await o.seen : null, now = await look();
    if (now.e) throw now.e;
    if (Date.now() - t0 > 6000) throw new Error('Premiere was busy. Nothing was applied. Try again.');
    if (seen && seen.v && Actions.mark(seen.v) !== Actions.mark(now.v)) throw new Error('The selection changed. Nothing was applied. Try again.');
    if (o.repeat && S.done.id === it.id && S.done.mark === Actions.mark(now.v) && Date.now() - S.done.at < 600) return null;
    const r = await Actions.apply(it, start, now.v);
    if (r.ok) {
      Store.used(it.id);
      S.last = { id: it.id, name: it.name, start: !!start }; Store.write('last-action.json', S.last);
      S.done = { id: it.id, at: Date.now(), mark: Actions.mark(now.v) };
      label(r.undo);
    }
    return r;
  }

  function label(l) { S.undo = l || null; send({ t: 'undo', label: S.undo }); }
  async function undo() { const r = await Host.call('undo'); label(r.next); return r; }

  async function command(id) {
    if (id === 'command:undo') { await undo(); return; }
    if (id === 'command:repeat') return repeat(true);
    if (id === 'command:refresh') return refresh(true);
  }

  async function repeat(typed) {
    const l = S.last || Store.read('last-action.json', null);
    if (!l) throw new Error('Nothing to repeat yet. Apply something with Quick Search first.');
    const it = S.byId.get(l.id);
    if (!it) throw new Error(`“${l.name}” is no longer available.`);
    return perform(it, l.start, { repeat: !typed });
  }

  function queue(work, m) {
    const job = chain.then(async () => {
      S.busy++;
      if (m && m.at) S.times.push(Date.now() - m.at);
      try { const r = await work(); const text = r && r.failed ? Actions.problem(r) : ''; say(text, !text); return { text, ok: r && r.ok || 0 }; } catch (e) { say(e.message || String(e)); return { text: e.message || String(e), ok: 0, error: true }; } finally { S.busy--; config(); }
    });
    chain = job.catch(() => {});
    return job;
  }

  function run(id, start, m = {}) {
    if (/^command:/.test(id)) return queue(() => command(id), m);
    const seen = m.turn && m.turn === S.turn ? S.seen : null;
    S.seen = null;
    return queue(() => { const it = S.byId.get(id); if (!it) throw new Error('This item is no longer in Premiere.'); return perform(it, start, { seen }); }, m);
  }

  function again(m = {}) {
    if (S.repeating) return Promise.resolve({ skipped: true });
    S.repeating = true;
    return queue(() => repeat(false), m).finally(() => { S.repeating = false; });
  }

  const on = {
    ready() { clearTimeout(slow); S.tries = 0; alive = true; Log.write('window.ready', { pid: child && child.pid }); config(); label(S.undo); if (wanted) show(); },
    shown(m) { heard(); Log.write('open.done', { focused: m.focused, ms: m.ms }); },
    open(m) {
      heard();
      S.turn = m.turn; S.seen = look();
      Host.call('undoState').then(u => { if ((u.label || null) !== S.undo) label(u.label); }, () => {});
      if (!S.fresh || Catalog.stale()) later(S.fresh ? 400 : 0);
    },
    closed() {},
    run(m) { run(m.id, m.start, m); },
    repeat(m) { again(m); },
    set(m) { Store.set(m.patch); config(); },
    favorite(m) { Store.star(m.id); config(); },
    clear(m) { Store.clear(m.what); config(); },
    refresh() { refresh(true); },
    alias(m) {
      const l = Store.aliases(), it = S.byId.get(m.id) || l.find(a => a.id === m.id && (m.was === undefined || a.alias === m.was));
      if (it) Store.saveAliases(Links.assign(l, m.alias, it, m.was));
      config();
    },
    files(m) { const f = Store.settings().files; Store.set({ files: m.remove ? f.filter(x => x !== m.remove) : [...new Set(f.concat(m.add || []))] }); refresh(false); },
    shortcut(m) {
      if (m.code === undefined) { if (m.which === 'repeatLast') Store.set({ repeatLast: null }); config(); return; }
      const env = Catalog.env(), hit = env && Platform.taken(env.info.prefs, m, env.app);
      if (hit) { send({ t: 'shortcut', which: m.which, text: `Premiere already uses ${m.label} (${hit}). The shortcut was not changed.` }); config(); return; }
      Store.set({ [m.which]: { code: m.code, mods: m.mods, label: m.label } }); config();
    },
    stats(m) { if (S.stats) { S.stats(m); S.stats = null; } },
  };

  const heard = () => { clearTimeout(deaf); deaf = null; };

  function show() {
    wanted = false;
    send(Platform.win ? { t: 'open', menu: true } : { t: 'open' });
    if (!Platform.win) return;
    heard();
    const me = child;
    deaf = setTimeout(() => { if (child !== me) return; Log.write('open.unanswered', { id: 'QUICK_SEARCH_WINDOW_UNRESPONSIVE' }); wanted = true; S.tries = 0; me.kill(); }, 8000);
  }

  function start() {
    clearTimeout(next);
    if (child) return;
    fs.mkdirSync(Store.cache, { recursive: true });
    const me = cp.spawn(bin, [Store.file(Catalog.LIST), Host.identity()], { stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true, env: Object.assign({}, process.env, { ORSTED_RUN: Log.run }) });
    Log.write('window.spawn', { pid: me.pid, exists: fs.existsSync(bin), attempt: S.tries });
    let buf = '';
    child = me; alive = false;
    clearTimeout(slow);
    slow = setTimeout(() => { if (child === me) { Log.write('window.timeout', { id: 'QUICK_SEARCH_START_TIMEOUT' }); me.kill(); } }, 60000);
    me.stdout.setEncoding('utf8');
    me.stdin.on('error', () => {});
    me.stdout.on('data', d => { buf += d; const l = buf.split('\n'); buf = l.pop(); for (const x of l) { let m; try { m = JSON.parse(x); } catch (e) { continue; } if (on[m.t]) on[m.t](m); } });
    me.on('error', e => { Log.write('window.failed', { id: 'QUICK_SEARCH_START_FAILED', text: e.code || e.message }); if (child === me) child = null; });
    me.on('exit', (code, signal) => { Log.write('window.exit', { pid: me.pid, code, signal, asked: child !== me }); if (child !== me) return; child = null; alive = false; heard(); if (Platform.win && code === 5) return; if (++S.tries <= 5) next = setTimeout(start, 700 * S.tries); });
  }

  cs.addEventListener('com.orsted.quicksearch.open', () => { Log.write('open.menu', { running: !!child, ready: alive }); if (child && alive) return show(); wanted = true; if (!child) { S.tries = 0; start(); } });
  window.addEventListener('beforeunload', () => { const c = child; child = null; if (c) c.kill(); });
  window.__service = { S, run, again, undo: () => run('command:undo'), refresh, send, pid: () => child && child.pid, stats: name => new Promise(r => { S.stats = r; send({ t: 'stats', name }); }), idle: () => chain };

  const c = Catalog.cached();
  if (c) adopt(c);
  start();
  refresh(false);
})();
