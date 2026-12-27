import { spawnSync } from 'node:child_process';
import { c, stats, clip, front, keys, until, sleep, check, finish, send } from './kit.mjs';
const N = +(process.argv[2] || 120), q = (a, p) => [...a].sort((x, y) => x - y)[Math.min(a.length - 1, Math.floor(a.length * p))].toFixed(1);
const pid = await c.js('__service.pid()'), ps = () => { const [m, t] = spawnSync('ps', ['-o', 'rss=,time=', '-p', String(pid)]).stdout.toString().trim().split(/\s+/); const [a, b] = t.split(':'); return { mb: m / 1024, cpu: +a * 60 + +b }; };
await send({ t: 'set', patch: { clipboard: false } }); await front(); await sleep(300);
const first = (await stats()).samples.length, a = ps();
for (let i = 0; i < N; i++) { keys('opt+shift+d', 'wait:90', 'esc', 'wait:60'); }
await sleep(500);
let s = await stats(); const l = s.samples.slice(first), b = ps();
check(`${N} openings`, l.length === N && !s.visible, `${l.length}`);
check('activation', q(l, 0.5) < 50, `median ${q(l, 0.5)} ms, p95 ${q(l, 0.95)} ms, max ${q(l, 1)} ms`);
check('memory is stable', b.mb - a.mb < 25, `${a.mb.toFixed(0)} to ${b.mb.toFixed(0)} MB`);
const x = ps(); await sleep(20000); const y = ps();
check('idle CPU', y.cpu - x.cpu < 0.06, `${((y.cpu - x.cpu) / 20 * 100).toFixed(2)}%`);
await send({ t: 'set', patch: { clipboard: true } });
finish();
