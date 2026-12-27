import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { connect } from '../../../tools/cep.mjs';
const p = await connect(8099), s = await connect(8113), out = [];
const jsx = async code => { fs.writeFileSync('/tmp/orsted_tr.jsx', '\ufeff(function(){if(app.project.path.search(/ORSTED_(QA|DEMO)\\.prproj$/)<0)return "NOTQA";try{' + code + '}catch(e){return "ERR "+e+" "+e.line}})()'); const r = await s.js(`new Promise(r=>new CSInterface().evalScript('$.evalFile("/tmp/orsted_tr.jsx")',r))`); if (r === 'NOTQA') throw new Error('not a QA project'); return r; };
const wait = ms => new Promise(r => setTimeout(r, ms));
const until = async (e, ms = 90000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await p.js(e)) return true; await wait(150); } return false; };
const check = (n, ok, i = '') => { out.push([ok ? 'PASS' : 'FAIL', n, String(i)]); console.log(ok ? 'PASS' : 'FAIL', n, '|', i); };
const M = 'var c=app.project.activeSequence.videoTracks[0].clips[IDX],m=null;for(var k=0;k<c.components.numItems;k++)if(c.components[k].matchName=="AE.ADBE Motion")m=c.components[k];';
const [seq = 'HC_B_corte_zoom', idx = '0', mf = '0', mx = '0.5', my = '0.5', rate = '60'] = process.argv.slice(2);
const mo = M.replace('IDX', idx);
const keys = async i => JSON.parse(await jsx(mo + `var q=m.properties[${i}],o=[];if(!q.isTimeVarying()){var v=q.getValue();return "["+(v instanceof Array||typeof v=="object"?"["+v[0]+","+v[1]+"]":v)+"]"}var K=q.getKeys();for(var i=0;i<K.length;i++){var v=q.getValueAtKey(K[i]);o.push("["+K[i].ticks+","+(typeof v=="object"?v[0]+","+v[1]:v)+"]")}return "["+o.join()+"]"`));
const far = (a, b) => a.length !== b.length ? Infinity : Math.max(...a.map((k, i) => k[0] !== b[i][0] ? Infinity : Math.hypot((k[1] - b[i][1]) * 1920, (k[2] - b[i][2] || 0) * 1080)));
const text = () => p.js("document.getElementById('noticeText').textContent");
const click = id => p.js(`document.getElementById('${id}').click()`);

await jsx(`for(var i=0;i<app.project.sequences.numSequences;i++)if(app.project.sequences[i].name=="${seq}")app.project.openSequence(app.project.sequences[i].sequenceID);var q=app.project.activeSequence;q.setSelection([q.videoTracks[0].clips[${idx}]]);return q.name`);
await wait(500);
await p.js("(async()=>{Object.assign(__hc.prefs,{follow:'region',smooth:35,step:2,limit:true,blend:10});await __hc.load()})()");
check('clip opens', await until("__hc.S.st&&__hc.S.st.stage==='ready'&&!!__hc.S.sig"), await p.js("document.getElementById('clip').textContent"));
const base = await keys(0), scale = await keys(1), info = JSON.parse(await p.js('JSON.stringify([__hc.S.ref.inPoint/__hc.S.ref.tb,__hc.S.ref.frames])')).concat([[[+mf, +mx, +my]]]);
const known = await p.js('!!__hc.S.applied'), varying = base.length > 1;
check('keyframes from the previous version are recognized', known === varying, varying ?  `${base.length} keyframes, in-point frame ${info[0]}, ${info[1]} frames` : 'none applied');
const cam = () => p.js("JSON.stringify(__hc.S.cam.keys.map(k=>[Math.round(__hc.S.ref.inPoint+k.frame*__hc.S.ref.tb),k.x,k.y]))").then(JSON.parse);

await p.js("(async()=>{__hc.S.st=await Engine.call('reset',{sid:__hc.S.sid});__hc.S.cam=null;__hc.S.view='source'})()");
for (const [f, x, y] of info[2]) {
  const q = JSON.parse(await p.js(`(()=>{__hc.go(${f},false);const c=document.getElementById('canvas'),r=c.getBoundingClientRect(),i=__hc.S.info,w=i.width*i.par,h=i.height,k=Math.min(r.width/w,r.height/h);return JSON.stringify([r.left+(r.width-w*k)/2+${x}*w*k,r.top+(r.height-h*k)/2+${y}*h*k])})()`));
  await wait(300);
  for (const type of ['mousePressed', 'mouseReleased']) await p.send('Input.dispatchMouseEvent', { type, x: q[0], y: q[1], button: 'left', clickCount: 1 });
  await until("!__hc.S.busy&&!__hc.S.pending");
}
const got = JSON.parse(await p.js('JSON.stringify(__hc.S.st.marks.map(m=>[m.frame,m.x,m.y]))'));
check('click marks the target', got.length === info[2].length, JSON.stringify(got.map(m => m.map(v => +v.toFixed(4)))));
await click('track'); await wait(700); await click('track');
check('cancel', await until("__hc.S.st.job&&__hc.S.st.job.state!=='running'", 8000) && /canceled/.test(await text()) && far(base, await keys(0)) === 0, await text());
const t0 = Date.now(); await click('track'); await until("__hc.S.st.job&&__hc.S.st.job.state==='running'", 4000);
check('track', await until("__hc.S.st.job.state==='done'&&!!__hc.S.cam"), `${((Date.now() - t0) / 1000).toFixed(1)} s, ${await text()}`);
await wait(400); const fresh = await cam();
const dump = await p.js("JSON.stringify((()=>{const S=__hc.S,g=S.geo,q=__hc.prefs,[lo,hi]=S.st.range;return{open:{path:S.ref.path,srcIn:S.ref.inPoint/254016000000,fps:254016000000/S.ref.tb,frames:S.ref.frames},marks:S.st.marks.map(m=>({frame:m.frame,x:m.x,y:m.y})),camera:{follow:q.follow,geo:{seqW:S.ref.seqW,seqH:S.ref.seqH,fit:S.fit,scaleX:g.scaleX,scaleY:g.scaleY,rotation:g.rotation,anchor:g.anchor,position:g.position},options:{smooth:q.smooth,step:q.step,limit:q.limit,rest:S.rest,blendIn:lo>0?q.blend:0,blendOut:hi<S.ref.frames-1?q.blend:0}}}})())");
fs.writeFileSync('/tmp/orsted_dump.json', dump);
if (process.env.ORSTED_BASELINE) {
  const ref = JSON.parse(execFileSync(process.env.ORSTED_BASELINE, ['/tmp/orsted_dump.json'], { encoding: 'utf8' }));
  const now = JSON.parse(await p.js('JSON.stringify(__hc.S.cam.keys.map(k=>[k.frame,k.x,k.y]))')), d = far(ref, now);
  check('same click in the approved version gives the same keyframes', d < 0.5, `${now.length} keyframes, ${d.toFixed(4)} px`);
}
await p.js('__hc.play(false)');
await click('apply'); await until("!__hc.S.busy", 30000); await wait(300);
const after = await keys(0); check('apply', far(after, fresh) < 0.5 && /applied/.test(await text()), await text());
check('scale is untouched', JSON.stringify(await keys(1)) === JSON.stringify(scale), scale.length + ' values');
await click('revert'); await until("!__hc.S.busy", 30000); await wait(400);
check('revert restores the previous keyframes', far(base, await keys(0)) < 0.01, await text());
await jsx(mo + 'var q=m.properties[1];if(q.isTimeVarying()){var K=q.getKeys();q.setValueAtKey(K[K.length-1],q.getValueAtKey(K[K.length-1])*1.1,true)}else q.setValue(q.getValue()*1.1,true);return "ok"');
if (known) check('changing zoom recalculates without tracking again', await until("/zoom changed/.test(document.getElementById('noticeText').textContent)", 15000), await text());
await jsx(mo + 'var q=m.properties[1];if(q.isTimeVarying()){var K=q.getKeys();q.setValueAtKey(K[K.length-1],q.getValueAtKey(K[K.length-1])/1.1,true)}else q.setValue(q.getValue()/1.1,true);return "ok"');
await wait(1500);
fs.mkdirSync(new URL('../../../qa/', import.meta.url), { recursive: true });
fs.appendFileSync(new URL('../../../qa/tracker-premiere.jsonl', import.meta.url), JSON.stringify({ seq, out }) + '\n');
console.log(out.filter(o => o[0] === 'PASS').length + '/' + out.length); p.close(); s.close();
