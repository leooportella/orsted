import fs from 'node:fs';
import { connect } from '../../../tools/cep.mjs';
const svc = await connect(8113), out = process.argv[2];
const r = await svc.js(`(async()=>{
  const raw=c=>new Promise(r=>new CSInterface().evalScript(c,r));
  const pick='(function(){if(app.project.path.search(/ORSTED_QA\\\\.prproj$/)<0)return "NOTQA";var s=app.project.activeSequence;if(s.videoTracks[0].clips.numItems<24||s.audioTracks[0].clips.numItems<24)return "NOTQA";var v=s.videoTracks[0].clips[8],a=s.audioTracks[0].clips[8];s.setSelection([v,a]);var o=[];for(var k=0;k<2;k++){var c=k?a:v;for(var i=0;i<c.components.numItems;i++)o.push(c.components[i].matchName)}return o.join("|")})()';
  const base=await raw(pick);if(base==='NOTQA')return base;
  const W=window.__lib={done:0,ok:0,failed:[],ms:[],refused:0,total:0,base};const L=__service.S.items.filter(i=>i.category==='preset');W.total=L.length;const write=Store.used;Store.used=()=>{};
  (async()=>{try{for(const i of L){if(i.blocked){W.refused++;W.done++;continue}const t=performance.now(),r=await __service.run(i.id);W.ms.push(performance.now()-t);const u=r.ok?await __service.undo():null,now=await raw(pick);if(!r.ok||r.text||now!==base||(u&&u.error))W.failed.push([i.id,r.text,u&&u.text,now===base]);else W.ok++;W.done++;}}finally{Store.used=write;W.end=1}})();return 'started '+L.length})()`);
console.log(r); if (r === 'NOTQA') process.exit(1);
let s; const t0 = Date.now(); do { await new Promise(r => setTimeout(r, 5000)); s = JSON.parse(await svc.js('JSON.stringify(Object.assign({},__lib,{ms:__lib.end?__lib.ms:[]}))')); } while (!s.end && Date.now() - t0 < 1500000);
s.ms.sort((a, b) => a - b); const q = p => Math.round(s.ms[Math.floor(s.ms.length * p)]); const o = { total: s.total, ok: s.ok, refused: s.refused, failed: s.failed, medianMs: q(.5), p95Ms: q(.95), maxMs: Math.round(s.ms.at(-1)), seconds: Math.round((Date.now() - t0) / 1000) };
fs.writeFileSync(out, JSON.stringify(o, null, 1)); console.log(JSON.stringify(Object.assign({}, o, { failed: s.failed.slice(0, 12), nfailed: s.failed.length }), null, 1)); process.exit(0);
