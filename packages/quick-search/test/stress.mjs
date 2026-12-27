import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { connect } from '../../../tools/cep.mjs';
const N = +(process.argv[2] || 150), svc = await connect(8113), wait = ms => new Promise(r => setTimeout(r, ms)), keys = (...a) => execFileSync('/tmp/okeys', a);
const pid = await svc.js('__service.pid()'), ps = () => { const [cpu, rss, time] = execFileSync('ps', ['-o', '%cpu=,rss=,time=', '-p', pid], { encoding: 'utf8' }).trim().split(/\s+/); const [m, s] = time.split(':'); return { cpu: +cpu, rss: +rss / 1024, time: m * 60 + +s }; };
const foot = () => +/phys_footprint: ([\d.]+) ([KMG])B/.exec(execFileSync('footprint', ['-p', String(pid)], { encoding: 'utf8' }) .replace(/Footprint: /i, 'phys_footprint: '))?.[1];
const q = (l, p) => { const s = [...l].sort((a, b) => a - b); return s.length ? +s[Math.min(s.length - 1, Math.floor(s.length * p))].toFixed(1) : null; }, line = l => ({ n: l.length, median: q(l, .5), p95: q(l, .95), max: q(l, 1) });
const words = ['gb', 'zoom', 'shake', 'trns', 'whip', 'glow', 'blur', 'p:flash'];
await svc.js("__service.stats('clear').then(()=>1)"); const mem = [ps().rss], f0 = foot();
for (let i = 1; i <= N; i++) { keys('opt+space', 'wait:30', 'text:' + words[i % words.length], 'wait:60', i % 2 ? 'esc' : 'opt+space', 'wait:110'); if (i % 25 === 0) mem.push(ps().rss); }
await wait(500); const s = JSON.parse(await svc.js("(async()=>JSON.stringify(await __service.stats('clear')))()")), f1 = foot();
const t0 = ps().time; await wait(20000); const idle = (ps().time - t0) / 20 * 100;
const r = { cycles: N, stillOpen: s.visible, key: line(s.key), frame: line(s.frame), search: line(s.search), close: line(s.close), rssMB: mem.map(m => Math.round(m)), footprintMB: [f0, f1], idleCpuPercent: +idle.toFixed(2) };
fs.writeFileSync(new URL('../../../qa/stress.json', import.meta.url), JSON.stringify(r, null, 1)); console.log(JSON.stringify(r, null, 1)); process.exit(0);
