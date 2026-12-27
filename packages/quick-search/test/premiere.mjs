import fs from 'node:fs';
import { connect } from '../../../tools/cep.mjs';
const svc = await connect(8113), c = svc, out = [];
const host = new URL('../extension/host/quick-search.jsx', import.meta.url).pathname;
const jsx = async code => { fs.writeFileSync('/tmp/orsted_t.jsx', '\ufeff(function(){if(app.project.path.search(/ORSTED_(QA|GOLD2?|DEMO)\\.prproj$/)<0)return "NOTQA";app.enableQE();var s=app.project.activeSequence,V=s.videoTracks[0],A=s.audioTracks[0];if(s.videoTracks[0].clips.numItems<24||s.audioTracks[0].clips.numItems<24)return "NOTQA";function P(c){var o=[];for(var i=0;i<c.components.numItems;i++)o.push(c.components[i].matchName);return o.join("|")}try{' + code + '}catch(e){return "ERR "+e+" "+e.line}})()'); const r = await svc.js(`new Promise(r=>new CSInterface().evalScript('$.evalFile("/tmp/orsted_t.jsx")',r))`); if (r === 'NOTQA') throw new Error('open the QA project with a sequence of at least 24 clips'); return r; };
const sel = l => jsx(`s.setSelection([${l}]);return "ok"`);
const run = (id, shift = false) => c.js(`(async()=>{const t=performance.now(),r=await __service.run(${JSON.stringify(id)},${shift});return JSON.stringify({m:r.text||'',ok:r.ok,ms:Math.round(performance.now()-t)})})()`).then(JSON.parse);
const again = () => c.js('(async()=>{const r=await __service.again();return JSON.stringify({m:r.text||"",ok:r.ok,skipped:!!r.skipped})})()').then(JSON.parse);
const wait = ms => new Promise(r => setTimeout(r, ms));
const undo = () => run('command:undo');
const parts = (t, i) => jsx(`return P(${t}.clips[${i}])`);
const check = (name, ok, info) => { out.push([ok ? 'PASS' : 'FAIL', name, info]); console.log(ok ? 'PASS' : 'FAIL', name, '|', info); };
const find = f => c.js(`(__service.S.items.find(${f})||{}).id`);
const BASE = 'AE.ADBE Opacity|AE.ADBE Motion';

const only = process.argv[2];
await sel('V.clips[8]');
let r = await run('video:AE.ADBE Tint'); check('video effect, one clip', await parts('V', 8) === BASE + '|AE.ADBE Tint', `${r.m} ${r.ms} ms`);
r = await undo(); check('undo effect', await parts('V', 8) === BASE, r.m);

await sel('V.clips[9],V.clips[10],V.clips[11],A.clips[9]');
const a9 = await parts('A', 9);
r = await run('video:AE.ADBE Invert');
check('three video clips plus linked audio', (await Promise.all([9, 10, 11].map(i => parts('V', i)))).every(p => p === BASE + '|AE.ADBE Invert') && await parts('A', 9) === a9 && await parts('V', 12) === BASE, `${r.m} ${r.ms} ms`);
r = await undo(); check('undo multi-selection', (await Promise.all([9, 10, 11].map(i => parts('V', i)))).every(p => p === BASE), r.m);

await sel('A.clips[9]');
const audio = await find("i=>i.category==='audio'&&/param[eé]trico$|^Parametric/.test(i.name)");
r = await run(audio); check('audio effect', (await parts('A', 9)) !== a9 && await parts('V', 9) === BASE, `${audio} ${r.m}`);
r = await undo(); check('undo audio effect', await parts('A', 9) === a9, r.m);
r = await run('video:AE.ADBE Invert'); check('video effect on audio only is refused', /only audio/.test(r.m) && await parts('A', 9) === a9, r.m);

const anim = await c.js("(()=>{const l=__service.S.items.filter(i=>i.category==='preset'&&i.animated&&!i.blocked&&i.video&&i.need.length>=3);return JSON.stringify(l.slice(0,60).map(i=>[i.id,i.need.length]))})()");
const many = JSON.parse(anim).sort((x, y) => y[1] - x[1])[0];
await sel('V.clips[8],V.clips[9]');
r = await run(many[0]); let p8 = await parts('V', 8);
check(`animated preset, ${many[1]} effects, two clips`, p8.split('|').length === 2 + many[1] && p8 === await parts('V', 9), `${many[0]} ${r.m} ${r.ms} ms`);
const keys = await jsx('var n=0,c=V.clips[8].components;for(var i=0;i<c.numItems;i++)for(var j=0;j<c[i].properties.numItems;j++){try{if(c[i].properties[j].isTimeVarying())n+=c[i].properties[j].getKeys().length}catch(e){}}return String(n)');
check('animated preset has keyframes', Number(keys) > 1, keys + ' keys');
r = await undo(); check('undo animated preset', await parts('V', 8) === BASE && await parts('V', 9) === BASE, r.m);

await sel('');
r = await run('video:AE.ADBE Invert'); check('no selection', /Select one or more/.test(r.m), r.m);
const blocked = await find("i=>i.category==='preset'&&/masks/.test(i.blocked||'')");
await sel('V.clips[8]'); r = await run(blocked); check('unsupported preset is refused', /cannot be recreated/.test(r.m) && await parts('V', 8) === BASE, r.m);
const absent = await find("i=>i.category==='preset'&&i.absent"); r = await run(absent); check('missing plug-in is named', /not installed/.test(r.m), r.m);

await jsx('qe.project.getActiveSequence().getVideoTrackAt(0).setLock(true);return ""');
r = await run('video:AE.ADBE Invert'); const lk = await parts('V', 8); check('locked track', /locked|Select one/.test(r.m) && lk === BASE, r.m);
await jsx('qe.project.getActiveSequence().getVideoTrackAt(0).setLock(false);return ""');
await sel('V.clips[0]');

const tr = 'transition:AE.AE_Impact_Dissolve', T = () => jsx('var o=[];for(var i=0;i<V.transitions.numItems;i++)o.push(V.transitions[i].name+"@"+V.transitions[i].start.seconds.toFixed(2)+"-"+V.transitions[i].end.seconds.toFixed(2));return o.join(";")');
const t0 = await T();
r = await run(tr); let t1 = await T(); check('transition at end', /-2\.1[0-9]$/.test(t1) && r.ok === 1, `${r.m} ${t1}`);
r = await run(tr); check('duplicate transition refused', /already/.test(r.m) && await T() === t1, r.m);
r = await run(tr, true); const t2 = await T(); check('transition at start', /@0\.00-/.test(t2) && t2 !== t1, `${r.m} ${t2}`);
r = await undo(); check('undo transition', !r.m && await T() === t1, r.m);
await jsx('if(V.transitions.numItems)qe.project.undo();return ""'); check('cleanup transition', await T() === t0, await T());
await sel('A.clips[8]'); const atr = await find("i=>i.category==='transition'&&i.media==='audio'");
const AT = () => jsx('return String(A.transitions.numItems)'); const n0 = await AT();
r = await run(atr); check('audio transition', Number(await AT()) === Number(n0) + 1, `${atr} ${r.m}`);
r = await undo(); check('undo audio transition', await AT() === n0, r.m);

await sel('V.clips[8]');
r = await run('video:AE.ADBE Invert'); await sel('V.clips[9],V.clips[10]');
r = await again(); check('Repeat Last on a new selection', r.ok === 2 && await parts('V', 9) === BASE + '|AE.ADBE Invert' && await parts('V', 10) === BASE + '|AE.ADBE Invert' && await parts('V', 8) === BASE + '|AE.ADBE Invert', r.m);
const burst = await Promise.all([again(), again(), again(), again()]); check('Repeat Last ignores a burst on the same clips', await parts('V', 9) === BASE + '|AE.ADBE Invert', JSON.stringify(burst.map(b => b.ok || 0)));
await sel('A.clips[9]'); r = await again(); check('Repeat Last refuses an incompatible clip', /only audio/.test(r.m) && await parts('A', 9) === a9, r.m);
await sel(''); r = await again(); check('Repeat Last with nothing selected', /Select one or more/.test(r.m), r.m);
await undo(); check('undo the repeat first', await parts('V', 9) === BASE && await parts('V', 10) === BASE && await parts('V', 8) === BASE + '|AE.ADBE Invert', '');
await undo(); check('then the original apply', await parts('V', 8) === BASE, '');
await sel('V.clips[8]'); await run(many[0]); await sel('V.clips[9]'); r = await again(); check('Repeat Last with an animated preset', r.ok === 1 && await parts('V', 9) === await parts('V', 8) && (await parts('V', 9)).split('|').length === 2 + many[1], r.m);
await undo(); await undo(); check('both presets undone', await parts('V', 8) === BASE && await parts('V', 9) === BASE, '');
await sel('V.clips[8]'); await run('video:AE.ADBE Tint'); await run('video:AE.ADBE Invert'); await jsx('while(P(V.clips[8]).indexOf("Invert")>=0)qe.project.undo();return ""');
const lb = await c.js("(async()=>JSON.stringify(await Host.call('undoState')))()"); check('undo skips what ⌘Z already removed', JSON.parse(lb).label !== null && /Tint/.test(await parts('V', 8)), lb); await undo(); check('and removes the one before', await parts('V', 8) === BASE, await parts('V', 8));
await sel('V.clips[8]'); await svc.js("(()=>{__service.S.turn=9999;__service.S.seen=Host.call('selection').then(v=>({v}));return 1})()"); await sel('V.clips[9]');
const moved = JSON.parse(await svc.js("(async()=>JSON.stringify(await __service.run('video:AE.ADBE Invert',false,{turn:9999})))()")); check('selection changed after opening is refused', /selection changed/.test(moved.text) && await parts('V', 8) === BASE && await parts('V', 9) === BASE, moved.text);

await jsx('var t=qe.project.getActiveSequence().getVideoTrackAt(0),n=0;for(var j=0;j<t.numItems;j++){var it=t.getItemAt(j);if(it.type=="Clip"){if(n==20)it.setSpeed(2,"",false,false,false);n++;}}return ""');
await sel('V.clips[20]'); const sp = await jsx('return String(V.clips[20].getSpeed())');
r = await run(many[0]); check('animated preset on retimed clip is refused', sp !== '1' && /changed speed/.test(r.m) && await parts('V', 20) === BASE, `speed ${sp} ${r.m}`);
r = await run('video:AE.ADBE Invert'); check('plain effect on retimed clip', await parts('V', 20) === BASE + '|AE.ADBE Invert', r.m); await undo();

const st = await c.js("(async()=>{const s=await Host.call('selection');const t=Object.assign({},s.clips[0],{start:s.clips[0].start+4233600000,effects:[{matchName:'AE.ADBE Invert',name:'x',audio:false}]});return JSON.stringify(await Host.call('apply',{project:s.project,seqId:s.seqId,label:'x',targets:[t]}))})()");
check('stale clip is refused', /moved or trimmed/.test(st) && await parts('V', 20) === BASE, st);
fs.writeFileSync(new URL('../../../qa/premiere-tests.json', import.meta.url), JSON.stringify(out, null, 1));
console.log(out.filter(o => o[0] === 'PASS').length + '/' + out.length); svc.close(); process.exit(out.every(o => o[0] === 'PASS') ? 0 : 1);
