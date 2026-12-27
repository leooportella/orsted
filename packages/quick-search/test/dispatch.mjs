import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { connect } from '../../../tools/cep.mjs';
const svc = await connect(8113), wait = ms => new Promise(r => setTimeout(r, ms)), keys = (...a) => execFileSync('/tmp/okeys', a), q = (l, p) => { const s = [...l].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.floor(s.length * p))]; }, line = l => ({ n: l.length, median: q(l, .5), p95: q(l, .95), max: q(l, 1) });
if (!/ORSTED_QA|ORSTED_DEMO/.test(await svc.js("Host.call('selection').then(s=>s.project)"))) throw new Error('not QA');
await svc.js(`(()=>{const o=Host.call;window.__bench=[];window.__un=()=>{Host.call=o};Host.call=(n,a)=>{const e=__bench[__bench.length-1];if(e&&e[n]===undefined)e[n]=Date.now()-e.at;const p=o(n,a);p.then(()=>{if(e&&e[n+'Done']===undefined)e[n+'Done']=Date.now()-e.at},()=>{});return p};return 1})()`);
const presets = JSON.parse(await svc.js("JSON.stringify(__service.S.items.filter(i=>i.category==='preset'&&i.animated&&!i.blocked&&i.video).filter((x,i,l)=>i%Math.floor(l.length/20)===0).slice(0,20).map(i=>i.id))"));
const ids = ['video:AE.ADBE Invert', 'video:AE.ADBE Tint', 'video:AE.ADBE Gaussian Blur 2'].flatMap(i => Array(7).fill(i)).concat(presets);
const rows = [];
for (const id of ids) {
  await svc.js(`Store.saveAliases([{alias:'zzt',id:${JSON.stringify(id)},name:'bench'}]);__service.send({t:'config',settings:Store.settings(),usage:Store.usage(),aliases:Store.aliases()});window.__h=0;1`);
  keys('opt+space', 'wait:120', 'text:zzt', 'wait:120');
  const first = JSON.parse(await svc.js("(async()=>JSON.stringify((await __service.stats()).rows[0]))()"));
  if (first[0] !== id) { console.log('skip', id, first); keys('esc'); continue; }
  await svc.js("(()=>{const Q=__service;__bench.push({at:Infinity});const e=__bench[__bench.length-1];const f=e;Object.defineProperty(Q.S.times,'push',{configurable:true,value(v){f.received=v;f.at=Date.now()-v;return Array.prototype.push.call(this,v)}});return 1})()");
  keys('return'); await wait(150); await svc.js('__service.idle().then(()=>1)');
  const e = JSON.parse(await svc.js('JSON.stringify(__bench[__bench.length-1])')); rows.push(Object.assign({ id }, e)); await svc.js('__service.undo()'); await wait(80);
}
await svc.js('__un();delete __service.S.times.push;Store.saveAliases([]);1');
const pick = (k, f) => line(rows.filter(f || (() => true)).map(r => r[k]).filter(v => isFinite(v)));
const pre = r => r.id.startsWith('preset'), fx = r => !pre(r), out = { returnToService: pick('received'), returnToFirstPremiereCall: pick('selection'), returnToApplyCall: { effects: pick('apply', fx), presets: pick('apply', pre) }, returnToApplied: { effects: pick('applyDone', fx), presets: pick('applyDone', pre) } };
fs.writeFileSync(new URL('../../../qa/dispatch.json', import.meta.url), JSON.stringify({ out, rows }, null, 1)); console.log(JSON.stringify(out, null, 1)); process.exit(0);
