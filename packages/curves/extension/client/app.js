(() => {
  const VERSION = '0.1.0-rc.6';
  const path = require('path'), fs = require('fs'), cs = new CSInterface(), ROOT = cs.getSystemPath(SystemPath.EXTENSION), lib = n => require(path.join(ROOT, 'client/lib', n + '.js'));
  const Easing = lib('easing'), Core = lib('core'), Bridge = lib('bridge');
  const home = process.env.ORSTED_CV_HOME || Platform.support('curves'), $ = id => document.getElementById(id);
  Log.open(home, 'panel', VERSION);
  const linked = fs.existsSync(path.join(ROOT, '..', 'com.orsted.quicksearch', 'client', 'curves.js'));
  const core = Core.create({ call: Bridge.create({ evalScript: (c, f) => cs.evalScript(c, f), root: ROOT, log: Log.write }), home, log: Log.write }), library = core.library;
  let settings = library.settings(), name = '', from = null, state = { code: 'NONE', text: Core.SAY.NONE, options: [] }, chosen = [], habit = null, notice = null, working = false, pending = false, past = [], future = [], seen = 0, looking = null;

  const el = (tag, o = {}, ...kids) => { const e = document.createElement(tag); for (const k of Object.keys(o)) if (k === 'on') for (const t of Object.keys(o.on)) e.addEventListener(t, o.on[t]); else if (k in e && k !== 'list') e[k] = o[k]; else e.setAttribute(k, o[k]); e.append(...kids); return e; };
  const picture = c => { const t = document.createElement('template'); t.innerHTML = Graph.icon(Easing, c); return t.content.firstChild; };
  const text = e => e && (e.tagName === 'INPUT' && e.type !== 'range');

  const graph = Graph.create($('graph'), Easing, {
    changed(c, o) { if (o.live) { label('Custom'); return; } if (o.done) { note(o.before); label('Custom', null); remember(); tools(); if (!$('adjust').hidden) adjust(); } else label(name, from); },
    menu: (e, o) => openMenu(e.clientX, e.clientY, graphMenu(o)),
    log: Log.write,
    covers: () => { const o = $('graph').getBoundingClientRect(); return ['curveName', 'tools'].map(i => $(i).getBoundingClientRect()).map(r => ({ left: r.left - o.left, right: r.right - o.left, bottom: r.bottom - o.top })); },
    picked() { if (!$('adjust').hidden) adjust(); },
  });

  function label(n, id) { if (id !== undefined || n === 'Custom') { if (!graph.busy) { name = n; from = id || null; } } $('curveName').textContent = n; $('graph').setAttribute('aria-label', 'Curve: ' + n); marks(); }
  function note(c) { past.push({ c, name, from }); if (past.length > 100) past.shift(); future = []; }
  function remember() { settings.curve = { name, curve: graph.curve }; clearTimeout(remember.t); remember.t = setTimeout(() => { try { library.set({ curve: { name, curve: Easing.check(graph.curve) } }); } catch (e) { Log.write('settings.failed', { text: e.message }); } }, 400); }
  function tools() { $('undo').hidden = !past.length; $('redo').hidden = !future.length; }
  function step(a, b) { if (!a.length || graph.busy) return; const q = a.pop(); b.push({ c: graph.curve, name, from }); graph.set(q.c, { play: true }); label(q.name, q.from); remember(); tools(); if (!$('adjust').hidden) adjust(); }

  function choose(c, n, id, o = {}) {
    if (!o.first) note(graph.curve);
    graph.set(Easing.clone(c), { play: !o.first }); label(n, id || null); clearNotice(); tools(); draw();
    if (!o.first) remember();
    if (!$('adjust').hidden) adjust();
  }

  function strip() {
    const box = $('strip'), x = box.scrollLeft, { own, presets } = library.strip();
    const card = q => el('button', { className: q.fixed ? 'thumb' : 'thumb own', title: q.name, role: 'option', 'data-id': q.id, 'aria-label': q.name, on: { click: () => choose(q.curve, q.name, q.id), contextmenu: e => { e.preventDefault(); openMenu(e.clientX, e.clientY, itemMenu(q.id)); } } }, picture(q.curve));
    box.textContent = '';
    const plus = el('button', { id: 'keep', className: 'thumb', title: 'Save this curve', 'aria-label': 'Save this curve', on: { click: keep } });
    plus.innerHTML = '<svg viewBox="0 0 44 36" aria-hidden="true"><path d="M22 11v14M15 18h14"/></svg>';
    box.append(plus, ...own.map(card), el('span', { className: 'gap', role: 'separator' }), ...presets.map(card));
    box.scrollLeft = x; marks();
  }
  function keep() {
    if (from) return;
    try { const q = library.add('My curve', graph.curve, ''); label(q.name, q.id); remember(); $('strip').scrollLeft = 0; refresh(); tell('Saved as “' + q.name + '”. Right-click it to rename', false, 3500); } catch (e) { tell(e.message, true); }
  }
  function marks() { for (const b of $('strip').querySelectorAll('[data-id]')) b.setAttribute('aria-selected', String(b.dataset.id === from)); const k = $('keep'); if (k) { k.disabled = !!from; k.classList.toggle('ready', !from); } }
  $('strip').addEventListener('wheel', e => { if (!e.deltaX && e.deltaY) { $('strip').scrollLeft += e.deltaY; e.preventDefault(); } }, { passive: false });

  const groups = () => new Set(state.options.filter(q => chosen.includes(q.id)).map(q => q.a.t + '-' + q.b.t)).size;
  const ready = () => state.code === 'READY' && chosen.length > 0 && groups() === 1;
  const done = () => state.options.filter(q => q.applied && (chosen.includes(q.id) || !chosen.length));

  function adoptState(s) {
    const key = q => q.name, clip = s.token && s.token.clip;
    const kept = chosen.filter(id => s.options.some(q => q.id === id)), sameClip = clip && state.token && state.token.clip === clip;
    if (s.options.length === 1) chosen = [s.options[0].id];
    else if (sameClip && kept.length) chosen = kept;
    else { const l = habit ? s.options.filter(q => habit.includes(key(q))) : []; chosen = l.length === (habit || []).length && new Set(l.map(q => q.a.t + '-' + q.b.t)).size === 1 ? l.map(q => q.id) : []; }
    state = s;
  }

  function draw() {
    const box = $('targets'), say = $('message'), act = $('action'), bits = [];
    const print = JSON.stringify([state.code, state.text, state.options.map(q => [q.id, q.name, !!q.applied, q.a.t, q.b.t]), chosen, notice, working]);
    if (print !== draw.print) {
      draw.print = print;
      box.textContent = '';
      if (state.options.length === 1) box.append(el('span', { className: 'one', textContent: state.options[0].name }));
      else for (const q of state.options) box.append(el('button', { className: 'chip', textContent: q.name, 'aria-pressed': String(chosen.includes(q.id)), on: { click: () => toggle(q) } }));
      const w = done()[0];
      if (notice) bits.push(notice.text);
      else if (state.code !== 'READY') bits.push((state.about ? state.about + ': ' : '') + state.text);
      else if (!chosen.length) bits.push(Core.SAY.CHOOSE);
      else if (groups() > 1) bits.push('These keyframes are at different times. Choose one');
      else if (w && w.record && w.record.curve && state.options.length === 1) bits.push(w.record.curve.name);
      if (!notice && state.skipped && state.skipped.length) bits.push(state.skipped[0].name + ': ' + state.skipped[0].text.charAt(0).toLowerCase() + state.skipped[0].text.slice(1));
      say.textContent = bits.length ? bits.join('. ') + (/[.!?]$/.test(bits[bits.length - 1]) || bits.join('').length < 24 ? '' : '.') : '';
      say.classList.toggle('bad', !!(notice && notice.bad) || ['CONFLICT', 'BENT'].includes(state.code));
      act.hidden = !(state.code === 'COPY' && state.copy && !notice); act.textContent = 'Use it here';
    }
    $('apply').disabled = working || !ready(); $('restore').disabled = working || state.code !== 'READY' || !done().length;
  }

  function toggle(q) {
    const t = q.a.t + '-' + q.b.t, l = state.options.filter(x => chosen.includes(x.id) && x.a.t + '-' + x.b.t === t).map(x => x.id);
    chosen = l.includes(q.id) ? l.filter(i => i !== q.id) : l.concat(q.id);
    habit = chosen.length ? state.options.filter(x => chosen.includes(x.id)).map(x => x.name) : null;
    clearNotice(); draw();
  }

  function tell(t, bad, ms) { notice = { text: t, bad: !!bad }; clearTimeout(tell.t); if (ms) tell.t = setTimeout(clearNotice, ms); draw(); }
  function clearNotice() { clearTimeout(tell.t); if (notice) { notice = null; draw(); } }

  function look() {
    if (working) return Promise.resolve(state);
    if (!looking) looking = core.look().then(s => { looking = null; seen = Date.now(); if (working) return s; if (s.code === 'READY' && notice && notice.bad && s.token && state.token && s.token.clip !== state.token.clip) clearNotice(); const was = state, had = chosen.join(); adoptState(s); if (notice && !notice.bad && (s.code !== was.code || had !== chosen.join())) clearNotice(); draw(); return s; });
    return looking;
  }

  const clash = (a, b) => a.token && b.token && (a.token.clip !== b.token.clip || a.token.seq !== b.token.seq);
  async function act(f) {
    if (working || pending) return;
    pending = true;
    const slow = setTimeout(() => tell('Waiting for Premiere'), 600), end = () => { clearTimeout(slow); pending = false; if (notice && notice.text === 'Waiting for Premiere') notice = null; };
    const shown = state, ids = chosen.slice(), fresh = await look();
    if (clash(shown, fresh) || ids.join() !== chosen.join()) { end(); tell(ready() ? 'The target changed. Check it and press again' : '', false, 4000); if (!ready()) clearNotice(); return; }
    working = true; if (!(notice && notice.text === 'Waiting for Premiere')) clearNotice(); draw();
    let after = null;
    try { after = await f(fresh, ids); } catch (e) { Log.write('action.failed', { id: e.code, text: e.message, detail: e.detail }); after = { text: e.message, bad: true }; }
    working = false; end();
    if (after) tell(after.text, after.bad, after.bad ? 0 : 2600); else draw();
    await look();
  }

  function apply() {
    if (!ready() || graph.busy) return;
    const c = graph.curve, n = name;
    return act(async (s, ids) => {
      const r = await core.apply({ curve: c, name: n, ids, token: s.token, fresh: s });
      Log.write('apply', { points: r.points, frames: r.frames, changed: r.changed, plan: r.plan, write: r.write, targets: r.names.length });
      const cut = r.clipped[0];
      return { text: cut ? `Applied. ${cut.name} stops at ${cut.limits[1]}` : 'Applied' };
    });
  }
  function restore() { if ($('restore').disabled) return; return act(async (s, ids) => { await core.restore({ ids, token: s.token, fresh: s }); return { text: 'Restored' }; }); }

  const flip = () => { const n = graph.curve, m = /^(.*) (In|Out)$/.exec(name), to = m && from ? library.FACTORY.find(q => q.name === m[1] + (m[2] === 'In' ? ' Out' : ' In')) : null; note(n); graph.set(Easing.reverse(n), { play: true }); if (to && JSON.stringify(Easing.check(to.curve)) === JSON.stringify(Easing.check(graph.curve))) label(to.name, to.id); else if (from && JSON.stringify(Easing.check(n)) === JSON.stringify(Easing.check(graph.curve))) label(name, from); else label(/ reversed$/.test(name) ? name.replace(/ reversed$/, '') : (name || 'Custom') + ' reversed', null); clearNotice(); remember(); tools(); if (!$('adjust').hidden) adjust(); };

  function closeMenu(back) { if ($('menu').hidden) return false; $('menu').hidden = true; if (back && closeMenu.back && closeMenu.back.isConnected) closeMenu.back.focus(); return true; }
  function openMenu(x, y, items) {
    const m = $('menu');
    closeMenu.back = document.activeElement;
    m.textContent = '';
    for (const i of items) { if (!i) continue; if (i === '-') { if (m.lastChild && m.lastChild.tagName !== 'HR') m.append(el('hr')); continue; } if (i.title) { m.append(el('div', { className: 'title', textContent: i.title })); continue; } m.append(el('button', { textContent: i.text, role: i.on === undefined ? 'menuitem' : 'menuitemcheckbox', disabled: !!i.off, 'aria-checked': String(!!i.on), on: { click: () => { closeMenu(true); i.run(); } } })); }
    m.hidden = false; m.style.left = m.style.top = '0px';
    const r = m.getBoundingClientRect(); m.style.left = Math.max(6, Math.min(x, innerWidth - r.width - 6)) + 'px'; m.style.top = Math.max(6, Math.min(y, innerHeight - r.height - 6)) + 'px';
    const f = m.querySelector('button:enabled'); if (f) f.focus();
  }

  const copyText = t => { const a = el('textarea', { value: t }); a.style.cssText = 'position:fixed;opacity:0'; document.body.append(a); a.select(); const ok = document.execCommand('copy'); a.remove(); return ok; };
  const pasteText = () => { const a = el('textarea'); a.style.cssText = 'position:fixed;opacity:0'; document.body.append(a); a.focus(); document.execCommand('paste'); const v = a.value; a.remove(); return v; };
  const copyCurve = () => { if (copyText(JSON.stringify({ orsted: 'curve', v: 1, name, curve: graph.curve }))) tell('Curve copied', false, 1800); else tell('The curve could not be copied', true); };
  function pasteCurve() {
    const t = pasteText();
    let c = null, n = 'Pasted';
    if (t.length < 100000) try { const v = JSON.parse(t); if (v && v.orsted === 'curve') { c = Easing.check(v.curve); n = library.fold ? String(v.name || n).replace(/[\u0000-\u001f]/g, ' ').slice(0, 60) : n; } } catch (e) {}
    if (!c) c = Easing.fromCSS(t);
    if (!c) { tell('There is no curve in the clipboard', true, 4000); return; }
    choose(c, n, null);
  }

  function graphMenu(o) {
    const c = graph.curve, css = Easing.toCSS(c), inner = o.node !== null;
    return [
      inner && { text: 'Delete Point', run: () => graph.remove(o.node) }, inner && { text: 'Smooth Point', on: !!Easing.editable(c).smooth[o.node], run: () => graph.soften(o.node, !Easing.editable(c).smooth[o.node]) },
      !inner && { text: 'Add Point', off: o.x === null || c.nodes.length >= Easing.LIMIT.nodes, run: () => graph.add(o.x) }, { text: 'Adjust…', run: () => adjust(true) }, '-',
      { text: 'Copy Curve', run: copyCurve }, { text: 'Paste Curve', run: pasteCurve }, { text: 'Copy as CSS', off: !css, run: () => { if (copyText(css)) tell('CSS copied', false, 1800); } }, '-',
      { text: 'Save to Library…', run: save }, { text: 'Show Speed', on: settings.speed, run: () => { settings = library.set({ speed: !settings.speed }); graph.speed = settings.speed; } },
    ];
  }
  const P = { auto: 'Automatic', fine: 'High', frame: 'Every Frame' };
  const moreMenu = () => [{ text: 'Save to Library…', run: save }, { text: 'Copy Curve', run: copyCurve }, { text: 'Paste Curve', run: pasteCurve }, '-', { title: 'Precision' }, ...Object.keys(P).map(k => ({ text: P[k], on: settings.precision === k, run: () => { settings = library.set({ precision: k }); } })), '-', { text: 'Show Speed', on: settings.speed, run: () => { settings = library.set({ speed: !settings.speed }); graph.speed = settings.speed; } }, linked && { text: 'Show in Quick Search', on: settings.quickSearch, run: () => { settings = library.set({ quickSearch: !settings.quickSearch }); } }, '-', { text: 'About Orsted', run: () => about.show() }];

  function adjust(open) {
    const f = $('adjust');
    if (open === false) { f.hidden = true; $('curveName').setAttribute('aria-expanded', 'false'); return; }
    if (open) { f.hidden = false; $('curveName').setAttribute('aria-expanded', 'true'); }
    if (f.contains(document.activeElement) && document.activeElement.type === 'range' && adjust.busy) return;
    f.textContent = '';
    const c = graph.curve, s = c.spans.length === 1 ? c.spans[0] : null, list = s && s.f && Easing.PARAMS[s.f];
    const slide = (title, min, max, st, v, show, put) => { const out = el('output', { textContent: show(v) }), r = el('input', { type: 'range', min, max, step: st, value: v, 'aria-label': title }); let before = null; r.addEventListener('input', () => { if (!before) before = graph.curve; adjust.busy = true; const n = Easing.clone(graph.curve); put(n, Number(r.value)); out.textContent = show(Number(r.value)); graph.set(n, { keep: true }); $('curveName').textContent = 'Custom'; }); r.addEventListener('change', () => { if (before) { note(before); before = null; label('Custom', null); remember(); tools(); graph.play(); } adjust.busy = false; }); f.append(el('label', {}, el('span', { textContent: title }), r, out)); };
    if (list) for (const k of Object.keys(list)) slide(list[k].name, list[k].min, list[k].max, list[k].step, Easing.params(s.f, s.p)[k], v => String(Math.round(v * 100) / 100), (n, v) => { n.spans[0].p = Object.assign(Easing.params(s.f, s.p), n.spans[0].p, { [k]: v }); });
    slide('Strength', 0, 100, 1, Math.round((c.mix === undefined ? 1 : c.mix) * 100), v => v + '%', (n, v) => { n.mix = v / 100; });
    const e = Easing.editable(c), fields = [];
    if (graph.node && e.nodes[graph.node]) fields.push(['Point', e.nodes[graph.node], (x, y) => Easing.moveNode(Easing.editable(graph.curve), graph.node, x, y)]);
    else if (e.spans.length === 1 && e.spans[0].b) { const b = e.spans[0].b; fields.push(['Start handle', [b[0], b[1]], (x, y) => Easing.moveHandle(Easing.editable(graph.curve), 0, true, x, y)], ['End handle', [b[2], b[3]], (x, y) => Easing.moveHandle(Easing.editable(graph.curve), 1, false, x, y)]); }
    for (const [t, v, put] of fields) {
      const box = v.map((q, i) => el('input', { type: 'number', step: '0.01', value: Math.round(q * 1000) / 1000, 'aria-label': t + (i ? ' value' : ' time') }));
      for (const b of box) b.addEventListener('change', () => { const x = Number(box[0].value), y = Number(box[1].value); if (!Number.isFinite(x) || !Number.isFinite(y)) return; const was = graph.curve; graph.set(put(x, y), { keep: true, play: true }); note(was); label('Custom', null); remember(); tools(); setTimeout(() => adjust(), 0); });
      f.append(el('div', { className: 'pair' }, el('span', { textContent: t }), ...box));
    }
  }

  function edit(title, fields, ok) {
    const f = $('edit'), bad = el('p', { hidden: true }), inputs = fields.map(q => el('input', { type: 'text', value: q.value || '', maxLength: q.max, spellcheck: false, 'aria-label': q.name, placeholder: q.hint || '' })), back = document.activeElement;
    f.textContent = '';
    f.setAttribute('aria-label', title);
    f.append(el('div', { className: 'box' }, el('h2', { textContent: title }), ...fields.map((q, i) => el('label', {}, el('span', { textContent: q.name }), inputs[i])), bad, el('div', { className: 'row' }, el('button', { type: 'button', className: 'o-btn', textContent: 'Cancel', on: { click: () => edit.close() } }), el('button', { type: 'submit', className: 'o-btn o-primary', textContent: 'Save' }))));
    edit.close = () => { f.hidden = true; if (back && back.isConnected) back.focus(); };
    f.onsubmit = e => { e.preventDefault(); try { ok(inputs.map(i => i.value)); edit.close(); strip(); if (!$('shelf').hidden) shelf(); } catch (x) { bad.textContent = x.message; bad.hidden = false; } };
    f.hidden = false; inputs[0].focus(); inputs[0].select();
  }

  function save() { edit('Save curve', [{ name: 'Name', max: 60, value: from || name === 'Custom' ? '' : name, hint: 'My curve' }, { name: 'Folder', max: 40 }], v => { const q = library.add(v[0] || 'My curve', graph.curve, v[1]); label(q.name, q.id); remember(); }); }

  function itemMenu(id) {
    const q = library.get(id);
    if (!q) return [];
    return [
      { text: q.favorite ? 'Remove from Favorites' : 'Add to Favorites', run: () => { library.star(id); refresh(); } }, (linked || !q.fixed) && { text: q.fixed ? 'Alias…' : 'Edit…', run: () => edit(q.name, (q.fixed ? [] : [{ name: 'Name', max: 60, value: q.name }, { name: 'Folder', max: 40, value: q.folder }]).concat(linked ? { name: 'Alias', max: 24, value: q.alias, hint: 'For Quick Search' } : []), v => library.edit(id, q.fixed ? { alias: v[0] } : Object.assign({ name: v[0], folder: v[1] }, linked ? { alias: v[2] } : {}))) },
      { text: 'Duplicate', run: () => { library.add(q.name, q.curve, q.fixed ? '' : q.folder); refresh(); } }, !q.fixed && { text: 'Replace with Current Curve', run: () => { library.edit(id, { curve: graph.curve }); label(q.name, id); refresh(); } }, !q.fixed && '-', !q.fixed && { text: 'Export…', run: () => send([id]) },
      !q.fixed && { text: 'Delete', run: () => { library.remove(id); if (from === id) label(name, null); undoDelete(q); refresh(); } },
    ];
  }
  function undoDelete(q) { shelfSay(`“${q.name}” was deleted.`, false, { text: 'Undo', run: () => { const n = library.add(q.name, q.curve, q.folder); if (q.favorite) library.star(n.id); if (q.alias) library.edit(n.id, { alias: q.alias }); shelfSay(''); refresh(); } }); }
  function refresh() { strip(); if (!$('shelf').hidden) shelf(); }

  function shelfSay(t, bad, o) { const n = $('shelfNote'); n.hidden = !t; n.classList.toggle('bad', !!bad); n.textContent = t || ''; if (o) n.append(' ', el('button', { className: 'o-link', textContent: o.text, on: { click: o.run } })); }

  function shelf() {
    const box = $('items'), want = library.fold($('find').value), all = library.list().filter(q => !want || library.fold(q.name + ' ' + q.folder + ' ' + q.alias).includes(want)), parts = new Map();
    const put = (k, q) => { if (!parts.has(k)) parts.set(k, []); parts.get(k).push(q); };
    for (const q of all) if (!q.fixed && !q.folder) put('My curves', q);
    for (const q of all) if (!q.fixed && q.folder) put(q.folder, q);
    for (const q of all) if (q.fixed && q.favorite) put('Favorite presets', q);
    for (const q of all) if (q.fixed) put('Presets', q);
    box.textContent = '';
    for (const [k, l] of parts) { const grid = el('div', { className: 'grid' }); for (const q of l) grid.append(el('button', { className: 'item', title: q.name + (q.alias ? ' (' + q.alias + ')' : ''), 'aria-current': String(q.id === from), on: { click: () => { choose(q.curve, q.name, q.id); closeShelf(); }, contextmenu: e => { e.preventDefault(); openMenu(e.clientX, e.clientY, itemMenu(q.id)); } } }, picture(q.curve), el('span', { textContent: q.name }), ...(q.favorite ? [el('i', { textContent: '★', 'aria-label': 'Favorite' })] : []))); box.append(el('h2', { textContent: k }), grid); }
    if (!all.length) box.append(el('div', { className: 'none', textContent: 'No curves found' }));
  }
  function openShelf() { $('find').value = ''; shelfSay(''); $('shelf').hidden = false; shelf(); $('find').focus(); }
  function closeShelf() { if ($('shelf').hidden) return false; $('shelf').hidden = true; $('library').focus(); $('library').blur(); return true; }

  const dialog = (n, ...a) => { try { const r = window.cep.fs[n](...a); return r && r.data ? [].concat(r.data)[0] : null; } catch (e) { return null; } };
  const real = f => { let s = String(f || ''); try { s = decodeURIComponent(s); } catch (e) {} return s.replace(/^file:\/\/(\/(?=[A-Za-z]:|\/))?/, ''); };
  function take() { const f = real(dialog('showOpenDialogEx', false, false, 'Import curves', '', ['json'])); if (!f) return; try { if (fs.statSync(f).size > 4194304) throw new Error('This file is too large.'); const r = library.import(fs.readFileSync(f, 'utf8')); shelfSay(`${r.added} added${r.same ? `, ${r.same} already here` : ''}${r.bad ? `, ${r.bad} not valid` : ''}.`); refresh(); } catch (e) { shelfSay(e.message, true); } }
  function send(ids) { const f = real(dialog('showSaveDialogEx', 'Export curves', '', ['json'], 'Orsted Curves.json')); if (!f) return; try { fs.writeFileSync(/\.json$/i.test(f) ? f : f + '.json', library.export(ids)); shelfSay('Exported.'); } catch (e) { shelfSay('The file could not be written.', true); } }

  const about = OrstedAbout.mount({ button: $('about'), tool: 'Orsted Curves', version: VERSION, notices: [] });
  const click = (id, f) => $(id).addEventListener('click', e => { if (e.detail) $(id).blur(); f(e); });
  click('apply', apply); click('restore', restore); click('reverse', flip); click('undo', () => step(past, future)); click('redo', () => step(future, past)); click('library', openShelf); click('shelfClose', closeShelf);
  click('curveName', () => adjust($('adjust').hidden)); click('action', () => { if (state.copy) { const ids = state.copy; act(async () => { await core.adopt(ids); return null; }); } });
  $('more').addEventListener('click', () => { const r = $('more').getBoundingClientRect(); openMenu(r.right, r.bottom + 2, moreMenu()); });
  $('shelfMore').addEventListener('click', () => { const r = $('shelfMore').getBoundingClientRect(); openMenu(r.right, r.bottom + 2, [{ text: 'Save Current Curve…', run: save }, '-', { text: 'Import…', run: take }, { text: 'Export My Curves…', off: !library.read().items.length, run: () => send() }]); });
  $('find').addEventListener('input', shelf); $('adjust').addEventListener('submit', e => e.preventDefault());

  document.addEventListener('pointerdown', e => { if (!$('menu').contains(e.target)) closeMenu(); if (!$('adjust').hidden && !$('adjust').contains(e.target) && !$('menu').contains(e.target) && e.target !== $('curveName') && e.target !== $('graph')) adjust(false); }, true);
  document.addEventListener('contextmenu', e => { if (!text(e.target)) e.preventDefault(); });
  document.addEventListener('keydown', e => {
    const a = document.activeElement, m = $('menu');
    if (about.open || e.defaultPrevented) return;
    if (!m.hidden && /^Arrow(Up|Down)$|^Tab$/.test(e.key)) { const l = [...m.querySelectorAll('button:enabled')], i = l.indexOf(a); e.preventDefault(); if (l.length) l[(i + (e.key === 'ArrowUp' || e.shiftKey ? -1 : 1) + l.length) % l.length].focus(); return; }
    if (e.key === 'Escape') { e.preventDefault(); if (closeMenu(true) || graph.cancel()) return; if (!$('edit').hidden) edit.close(); else if (closeShelf()) return; else if (!$('adjust').hidden) adjust(false); else clearNotice(); return; }
    if (!m.hidden || !$('edit').hidden || !$('shelf').hidden || text(a)) return;
    if (e.key === 'Enter' && !e.repeat && !e.metaKey && !e.ctrlKey && !e.altKey && !(a && a.tagName === 'BUTTON')) { e.preventDefault(); apply(); }
    if ((e.key === 'Delete' || e.key === 'Backspace') && graph.node) { e.preventDefault(); graph.remove(); if (!$('adjust').hidden) adjust(); }
  });
  try { cs.registerKeyEventsInterest(JSON.stringify((Platform.win ? [13, 27, 8, 46] : [36, 76, 53, 51, 117]).map(keyCode => ({ keyCode })))); } catch (e) {}

  let inside = false, stirred = 0, timer = null;
  const awake = () => !document.hidden && (inside || document.hasFocus()) && Date.now() - stirred < 10000;
  function watch() { clearTimeout(timer); timer = null; if (!awake()) return; timer = setTimeout(() => { if (awake() && !graph.busy && !working) look(); watch(); }, 700); }
  function stir() { const old = Date.now() - seen > 700; stirred = Date.now(); if (old && !graph.busy) look(); if (!timer) watch(); }
  document.documentElement.addEventListener('pointerenter', () => { inside = true; seen = 0; stir(); }); document.documentElement.addEventListener('pointerleave', () => { inside = false; });
  document.addEventListener('pointermove', stir, { passive: true }); window.addEventListener('focus', () => { seen = 0; stir(); }); document.addEventListener('visibilitychange', () => { if (!document.hidden) { seen = 0; stir(); } });
  window.addEventListener('pagehide', () => { clearTimeout(remember.t); });

  const first = settings.curve || (q => ({ name: q.name, curve: q.curve }))(library.get('f:cubic-out'));
  graph.speed = settings.speed;
  strip(); choose(first.curve, first.name, (library.list().find(q => q.name === first.name && JSON.stringify(Easing.check(q.curve)) === JSON.stringify(Easing.check(first.curve))) || {}).id, { first: true });
  draw(); stir(); look();
  window.__curves = { graph, core, look, apply, restore, get state() { return state; }, get chosen() { return chosen; }, get name() { return name; }, get timer() { return timer; } };
})();
