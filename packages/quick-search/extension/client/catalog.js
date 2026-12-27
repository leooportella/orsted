const Catalog = (() => {
  const fs = require('fs'), path = require('path'), crypto = require('crypto');
  const FORMAT = 5, INDEX = 'cache/index.json', LIST = 'cache/items.json';
  const HIDDEN = /^AE\.ADBE (AEMask2?|Motion|Opacity|Text|Shape|Graphic Group|Graphic SubGroup|.*\.SourceSettings)$|^AE\.BCCFXBrowser$/;
  const OLD = /\bOBS(OLETE)?\b|obsolet|\(legacy\)|\(herdad[ao]\)/i;
  const KNOWN = { 'AE.ADBE Geometry': ['Transform'], 'AE.ADBE Geometry2': ['Transform'], 'AE.ADBE Motion Blur': ['Directional Blur'], 'AE.ADBE Gaussian Blur 2': ['Gaussian Blur'], 'AE.ADBE Strobe': ['Strobe Light'], 'AE.ADBE AECrop': ['Crop'], 'AE.ADBE Legacy Key Track Matte': ['Track Matte Key'], 'AE.ADBE Legacy Key Luma': ['Luma Key'], 'AE.ADBE SubspaceStabilizer': ['Warp Stabilizer'], 'AE.ADBE AEFilterAutoFramer': ['Auto Reframe'], 'AE.ADBE LightingEffect': ['Lighting Effects'], 'AE.ADBE Noise2': ['Noise'], 'AE.ADBE Alpha Adjust': ['Alpha Adjust'], 'AE.ADBE OFMotionBlur': ['Pixel Motion Blur'], 'AE.ADBE PPro Timecode': ['Timecode'], 'AE.ADBE PPro ClipName': ['Clip Name'], 'AE.ADBE Brightness & Contrast 2': ['Brightness & Contrast'], 'AE.ADBE Ramp': ['Ramp', 'Gradient'], 'AE.ADBE Lumetri': ['Lumetri Color'] };
  const KIND = { video: 'Video effect', audio: 'Audio effect', preset: 'Preset', transition: 'Transition', command: 'Command' };
  const NEUTRAL = JSON.parse(fs.readFileSync(path.join(Host.root, 'client/lib/neutral.json'), 'utf8'));
  const neutral = (m, p) => { if (p.data === '' || p.data === '/v4=') return true; const s = NEUTRAL[m] && NEUTRAL[m][p.index]; return !!s && s.includes(crypto.createHash('sha1').update(p.data).digest('hex').slice(0, 16)); };
  const COMMANDS = [
    { id: 'command:refresh', name: 'Refresh Effects and Presets', aliases: ['reindex', 'reload'], run: 'refresh' },
    { id: 'command:settings', name: 'Quick Search Settings', aliases: ['preferences', 'shortcut'], run: 'settings' },
    { id: 'command:repeat', name: 'Repeat Last', aliases: ['again'], run: 'repeat' },
    { id: 'command:undo', name: 'Undo Last Quick Search Apply', aliases: ['revert', 'remove last'], run: 'undo' },
    { id: 'command:about', name: 'About Orsted', aliases: ['version', 'credits'], run: 'about' },
  ];
  let env = null, live = null;

  function friendly(m) {
    const s = m.replace(/^(AE|PR)\./, '').replace(/^ADBE /, '').replace(/^Mettle SkyBox /, 'VR ').replace(/^(AE_)?Impact_|_FX$/g, '').replace(/PrTr$/, '').replace(/_/g, ' ').trim();
    return s;
  }

  function dictionary(app, locale) {
    const all = {};
    if (!locale || locale.startsWith('en')) return all;
    const parse = f => { const m = new Map(), re = /"(\$\$\$\/[^=]*)=(.*?)"\r?\n/g, s = fs.readFileSync(f, 'utf8'); let x; while ((x = re.exec(s))) m.set(x[1], x[2]); return m; };
    for (const [n, sep, ext] of [['zdictionary_PPRO', '_', '.dat'], ['ame.libraries', '.', '.dat'], ['ame.app', '.', '.dat']]) {
      try {
        const a = parse(path.join(Platform.dictionaries(app), locale, n + sep + locale + ext)), b = parse(path.join(Platform.dictionaries(app), 'en_US', n + sep + 'en_US' + ext));
        for (const [k, v] of a) { const e = b.get(k); if (!e || e.length > 60) continue; const key = v.trim().toLowerCase(), t = e.replace(/#\{.*$/, '').trim(); if (!all[key]) all[key] = []; if (t && !all[key].includes(t) && all[key].length < 3) all[key].push(t); }
      } catch (e) {}
    }
    return all;
  }

  function buildEffects(r, app, locale) {
    const dict = dictionary(app, locale), out = [], names = new Map();
    const push = (category, name, matchName, extra) => {
      name = name.trim();
      const al = new Set([...(KNOWN[matchName] || []), ...(dict[name.toLowerCase()] || []), ...(matchName ? [friendly(matchName)] : [])]);
      al.delete(name);
      const english = [...(KNOWN[matchName] || []), ...(dict[name.toLowerCase()] || [])].filter(n => n.toLowerCase() !== name.toLowerCase())[0] || '';
      const it = Object.assign({ id: category + ':' + (matchName || name), category, name, matchName: matchName || null, aliases: [...al], sub: english, old: OLD.test(name) || OLD.test(english) }, extra);
      const k = category + '|' + name.toLowerCase();
      if (names.has(k)) { const f = names.get(k); f.sub = friendly(f.matchName || f.name); it.sub = friendly(matchName || name); } else names.set(k, it);
      out.push(it);
    };
    r.video.forEach((n, i) => { if (!HIDDEN.test(r.videoIds[i])) push('video', n, r.videoIds[i]); });
    r.audio.forEach(n => push('audio', n, null));
    r.videoTransitions.forEach((n, i) => push('transition', n, r.videoTransitionIds[i], { media: 'video' }));
    r.audioTransitions.forEach(n => { push('transition', n, null, { media: 'audio' }); });
    return out;
  }

  function presetFiles(info, settings) {
    const l = [{ file: path.join(info.prefs, 'Effect Presets and Custom Items.prfpset'), label: '' }];
    const locale = env.locale || 'en_US', factory = Platform.factory(env.app, locale);
    l.push({ file: factory, label: 'Premiere' });
    for (const f of settings.files) l.push({ file: f, label: path.basename(f, '.prfpset') });
    return l;
  }

  function stat(f) { try { const s = fs.statSync(f); return s.size + ':' + Math.round(s.mtimeMs); } catch (e) { return null; } }

  const breathe = () => new Promise(r => setImmediate(r));

  async function buildPresets(src) {
    const text = await fs.promises.readFile(src.file, 'utf8'), seen = new Map(), out = [], parts = [];
    let at = 0, t = Date.now();
    for (const p of Prfpset.walk(text, neutral)) {
      const base = (src.label ? src.label + '/' : '') + p.path.join('/') + '/' + p.name, n = (seen.get(base) || 0) + 1, why = p.effects.length ? p.limits : ['no effects'];
      const data = Buffer.from(JSON.stringify(p.fx)), path_ = (src.label ? [src.label] : []).concat(p.path);
      seen.set(base, n);
      out.push({ id: 'preset:' + base + (n > 1 ? '#' + n : ''), category: 'preset', name: p.name || 'Untitled preset', aliases: [], path: path_, sub: path_.join(' / '), need: p.needs, uid: p.uid, hash: p.effects.length ? crypto.createHash('sha1').update(data).digest('hex').slice(0, 20) : null, video: p.video, audio: p.audio, animated: p.animated, blocked: why.length ? why.join(', ') : null, copy: n, at, size: why.length ? 0 : data.length });
      if (!why.length) { parts.push(data); at += data.length; }
      if (Date.now() - t > 12) { await breathe(); t = Date.now(); }
    }
    const bin = 'cache/presets-' + crypto.createHash('sha1').update(FORMAT + src.file + src.stamp).digest('hex').slice(0, 16) + '.bin';
    Store.write(bin, Buffer.concat(parts));
    return { items: out, bin };
  }

  async function environment() {
    const info = await Host.call('info');
    const h = JSON.parse(window.__adobe_cep__.getHostEnvironment());
    env = { info, app: Host.app(), locale: h.appUILocale || h.appLocale || 'en_US' };
    return env;
  }

  function cached() {
    const c = Store.read(INDEX, null);
    return c && c.format === FORMAT && c.sources.every(o => fs.existsSync(Store.file(o.bin))) ? c : null;
  }

  async function load(force) {
    const old = force ? null : live || cached();
    await environment();
    const s = Store.settings(), files = presetFiles(env.info, s).map(f => Object.assign(f, { stamp: stat(f.file) })).filter(f => f.stamp);
    const r = await Host.call('effects');
    const effectKey = [FORMAT, env.info.version, env.locale, crypto.createHash('sha1').update(JSON.stringify(r)).digest('hex')].join('|');
    const next = { format: FORMAT, at: Date.now(), effectKey, ids: r.videoIds, audioNames: r.audio, effects: old && old.effectKey === effectKey ? old.effects : null, sources: [] };
    let changed = !next.effects;
    if (!next.effects) { await breathe(); next.effects = buildEffects(r, env.app, env.locale); }
    const errors = [];
    for (const f of files) {
      const hit = old && old.sources.find(o => o.file === f.file && o.stamp === f.stamp && o.label === f.label);
      if (hit) { next.sources.push(hit); continue; }
      changed = true;
      const was = (live || cached() || { sources: [] }).sources.find(o => o.file === f.file && o.label === f.label);
      try { next.sources.push(Object.assign({}, f, await buildPresets(f))); } catch (e) { errors.push(path.basename(f.file) + ': ' + e.message); if (was) next.sources.push(Object.assign({}, was, { stamp: 'retry' })); }
    }
    if (old && old.sources.length !== next.sources.length) changed = true;
    if (changed) { Store.write(INDEX, next); sweep(next); } else next.at = old.at;
    live = next;
    return { index: next, changed, errors };
  }

  function sweep(ix) {
    const keep = new Set(ix.sources.map(o => path.basename(o.bin)));
    try { for (const f of fs.readdirSync(Store.cache)) if (/^presets-.*\.bin$/.test(f) && !keep.has(f)) fs.unlinkSync(path.join(Store.cache, f)); } catch (e) {}
    for (const f of ['index.json', 'last.json', 'shortcut-status.json']) try { fs.unlinkSync(Store.file(f)); } catch (e) {}
  }

  function stale() {
    if (!live || !env) return true;
    const now = presetFiles(env.info, Store.settings()).map(f => [f.file, stat(f.file)]).filter(f => f[1]);
    return now.length !== live.sources.length || now.some(([f, s]) => !live.sources.some(o => o.file === f && o.stamp === s));
  }

  function items(ix) {
    const have = new Set(ix.ids), aud = new Set(ix.audioNames);
    const missing = p => { const m = p.need.find(n => !(n[0] === 'a' ? aud : have).has(n[1])); return m ? m[2] : null; };
    const all = ix.effects.concat(...ix.sources.map(o => o.items.map(i => Object.assign({ bin: o.bin }, i))), COMMANDS.map(c => Object.assign({ category: 'command', sub: '' }, c)));
    return all.map(i => { const o = Object.assign({}, i); if (o.need && !o.blocked) { const m = missing(o); if (m) { o.blocked = m; o.absent = true; } } return o; });
  }

  function publish(list) {
    Store.write(LIST, list.map(i => { const o = { id: i.id, name: i.name, category: i.category }; for (const k of ['aliases', 'path', 'sub', 'blocked', 'absent', 'animated', 'media', 'old']) { const v = i[k]; if (v && (!Array.isArray(v) || v.length)) o[k] = v; } if (i.copy > 1) o.copy = i.copy; return o; }));
  }

  function detail(item) {
    let fd = null;
    try {
      fd = fs.openSync(Store.file(item.bin), 'r');
      const b = Buffer.alloc(item.size);
      if (!item.size || fs.readSync(fd, b, 0, item.size, item.at) !== item.size) throw new Error('short');
      if (crypto.createHash('sha1').update(b).digest('hex').slice(0, 20) !== item.hash) throw new Error('changed');
      return JSON.parse(b.toString('utf8'));
    } catch (e) { throw new Error('This preset could not be read. Choose Refresh in Settings, then try again.'); } finally { if (fd !== null) fs.closeSync(fd); }
  }

  const watched = () => env ? presetFiles(env.info, Store.settings()).map(f => f.file) : [];

  return { load, cached, items, detail, publish, stale, watched, KIND, LIST, env: () => env };
})();
