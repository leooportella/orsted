const Actions = (() => {
  const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
  const VIDEO = { test: c => !c.audio, none: 'This needs a video clip, and only audio is selected.' }, AUDIO = { test: c => c.audio, none: 'This needs an audio clip, and only video is selected.' }, ANY = { test: () => true, none: '' };

  function targets(sel, want) {
    if (!sel.clips.length) throw new Error(sel.other ? 'The selected items cannot take effects.' : 'Select one or more clips in the timeline first.');
    const l = sel.clips.filter(want.test);
    if (!l.length) throw new Error(want.none);
    const free = l.filter(c => !c.locked);
    if (!free.length) throw new Error('The selected clips are on a locked track.');
    return { list: free, locked: l.length - free.length };
  }

  const mark = sel => sel.project + '|' + sel.seqId + '|' + sel.clips.map(c => [c.id, c.start, c.end, c.inPoint].join(':')).join(',');

  async function apply(it, start, sel) {
    const head = { project: sel.project, seqId: sel.seqId };
    if (it.category === 'transition') {
      const t = targets(sel, it.media === 'audio' ? AUDIO : VIDEO);
      return note(await Host.call('transition', Object.assign(head, { name: it.name, matchName: it.matchName, audio: it.media === 'audio', atEnd: !start, targets: t.list })), t);
    }
    if (it.category === 'preset') {
      if (it.blocked) throw new Error(it.absent ? `“${it.name}” needs “${it.blocked}”, which is not installed.` : `“${it.name}” uses ${it.blocked}, which cannot be recreated reliably. Apply it from the Effects panel.`);
      const t = targets(sel, it.video && it.audio ? ANY : it.audio ? AUDIO : VIDEO), fx = Catalog.detail(it), list = [], bad = [];
      for (const c of t.list) {
        if (it.animated && Math.abs(c.speed - 1) > 0.0005) { bad.push({ id: c.id, name: c.name, error: 'Animated presets are not supported on clips with changed speed. Nest the clip first.' }); continue; }
        const b = Plan.build(fx, c);
        if (b.effects.length) list.push(Object.assign({}, c, { effects: b.effects })); else if (!(it.video && it.audio)) bad.push({ id: c.id, name: c.name, error: 'The preset has no effect for this kind of clip.' });
      }
      if (!list.length) return { ok: 0, failed: bad.length ? bad : [{ name: it.name, error: 'The preset has no effect for the selected clips.' }] };
      const r = await Host.call('apply', Object.assign(head, { label: it.name, targets: list }));
      r.failed = r.failed.concat(bad);
      return note(r, t);
    }
    const t = targets(sel, it.category === 'audio' ? AUDIO : VIDEO), e = { matchName: it.matchName, name: it.name, audio: it.category === 'audio', intrinsic: false };
    return note(await Host.call('apply', Object.assign(head, { label: it.name, targets: t.list.map(c => Object.assign({}, c, { effects: [e] })) })), t);
  }

  function note(r, t) { if (t.locked) r.failed = r.failed.concat([{ name: plural(t.locked, 'clip'), error: 'The track is locked.' }]); return r; }

  function problem(r) {
    if (!r.failed.length) return '';
    const uniq = [...new Set(r.failed.map(f => `${f.name}: ${f.error}`))];
    return (r.ok ? `Applied to ${plural(r.ok, 'clip')}, ${r.failed.length} failed. ` : 'Nothing was applied. ') + uniq.slice(0, 2).join(' ') + (uniq.length > 2 ? ` And ${uniq.length - 2} more.` : '');
  }

  return { apply, problem, mark, plural };
})();
