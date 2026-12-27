import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { connect } from '../../../tools/cep.mjs';
export const sleep = ms => new Promise(r => setTimeout(r, ms));
export const c = await connect(8115);
export const stats = () => c.js('__service.stats()');
export const send = m => c.js(`__service.send(${JSON.stringify(m)})`);
export const clip = t => execFileSync('/usr/bin/pbcopy', { input: t, env: { ...process.env, LANG: 'en_US.UTF-8' } });
export const front = () => new Promise(async r => { for (let i = 0; i < 20; i++) { spawnSync('bash', [new URL('../../../tools/front.sh', import.meta.url).pathname]); await sleep(300); if (spawnSync('/tmp/frontapp').stdout.toString().includes('front com.adobe.PremierePro')) return r(true); } r(false); });
export const frontApp = () => spawnSync('/tmp/frontapp').stdout.toString();
export function keys(...a) { const r = spawnSync('/tmp/okeys', a); if (r.status) throw new Error('keys ' + r.stdout); }
export async function jsx(body) {
  fs.writeFileSync('/tmp/orsted_dl.jsx', '\ufeff' + `(function(){if(!app.project||app.project.path.search(/ORSTED_(QA|DEMO|DL\\w*)\\.prproj$/)<0)return "NOT QA";try{${body}}catch(E){return "JSX ERR "+E+" line "+E.line}})()`);
  return c.js(`new Promise(r=>new CSInterface().evalScript('$.evalFile("/tmp/orsted_dl.jsx")',r))`);
}
export async function until(f, ms = 60000, step = 60) { const end = Date.now() + ms; let s; while (Date.now() < end) { s = await stats(); if (await f(s)) return s; await sleep(step); } return s; }
export const results = [];
export function check(name, ok, info = '') { results.push([name, !!ok]); console.log(ok ? 'PASS' : 'FAIL', name, info ? '| ' + info : ''); }
export function finish() { const n = results.filter(r => r[1]).length; console.log(`${n}/${results.length}`); c.close(); process.exit(n === results.length ? 0 : 1); }
export const timeline = () => jsx('var o=[],i,s;for(i=0;i<app.project.sequences.numSequences;i++){s=app.project.sequences[i];var n=0,j;for(j=0;j<s.videoTracks.numTracks;j++)n+=s.videoTracks[j].clips.numItems;for(j=0;j<s.audioTracks.numTracks;j++)n+=s.audioTracks[j].clips.numItems;o.push(s.name+":"+n+":"+s.end+":"+s.getPlayerPosition().ticks)}return o.join("|")+"#"+(app.project.activeSequence?app.project.activeSequence.sequenceID:"none")');
export const bin = name => jsx(`var r=app.project.rootItem,i,j,o=[];for(i=0;i<r.children.numItems;i++)if(r.children[i].name===${JSON.stringify(name)}&&r.children[i].type===2)for(j=0;j<r.children[i].children.numItems;j++){var x=r.children[i].children[j];o.push([x.name,x.getMediaPath(),x.getOutPoint().seconds,x.getFootageInterpretation().frameRate].join("\\t"))}return o.join("\\n")`);
