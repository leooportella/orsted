window.R = [];
const target = new URLSearchParams(location.search);
(async () => {
  const ok = (n, c, x) => R.push((c ? 'ok    ' : 'FAIL  ') + n + (x ? ' | ' + x : ''));
  const pos = () => JSON.stringify(sim.pos), $ = i => document.getElementById(i);
  const confirm = async () => { if (!$('noticeAction').hidden) { $('noticeAction').click(); await T.w(1200); } };
  const tolist = async () => { await T.click('revert'); await confirm(); };
  try {
    await T.until(() => __hc.S.st && __hc.S.st.stage === 'ready');
    await T.click('newTarget'); await T.mark(+target.get('x') || .455, +target.get('y') || .43); await T.track();
    const orig = pos();
    await T.click('apply'); const A = pos(); ok('Apply writes', A !== orig, T.n());
    await T.click('revert'); ok('simple Revert', pos() === orig, T.n());

    await T.click('apply'); await T.click('apply');
    await T.click('revert'); if (pos() !== orig) await T.click('revert');
    ok('applying twice returns to the original in two steps at most', pos() === orig);

    await T.click('apply');
    sim.pos.keys[8][1] = .9; sim.pos.keys[8][2] = .9; const edited = pos();
    await T.click('apply'); ok('warns before replacing a manual change', pos() === edited, T.n());
    await confirm(); ok('replaces it', pos() === A);
    await T.click('revert'); ok('the first Revert brings the manual change back', pos() === edited);
    await T.click('revert'); ok('the second Revert asks first', pos() === edited, T.n());
    await confirm(); ok('the second Revert reaches the original', pos() === orig);
    ok('the button hides when there is nothing to revert', $('revert').hidden);

    sim.pos = JSON.parse(A); $('reload').click(); await T.w(2500);
    ok('undo after Revert is still recognized', !$('revert').hidden);
    await T.click('revert'); ok('and reverts', pos() === orig);

    const z = sim.scale;
    await T.click('apply'); const A2 = pos(); sim.scale = () => 260; sim.sig = 'z1'; await T.w(2500); await T.click('apply'); const B = pos();
    sim.scale = z; sim.sig = 'z2'; await T.w(2500); await T.click('apply'); ok('zoom there and back', B !== A2 && pos() === A2, T.n());
    let n = 0; while (pos() !== orig && n++ < 6) await tolist();
    ok('A > B > A returns to the original without a loop', pos() === orig, n + ' steps');

    sim.pos = { varying: true, keys: [[0, .4, .5], [254016000000, .6, .5]], value: [.5, .5] }; const user = pos();
    await T.click('apply'); ok('animation made by the user is untouched', pos() === user, T.n());
  } catch (e) { R.push('FAIL  ' + e.stack); }
  R.push('END');
})();
