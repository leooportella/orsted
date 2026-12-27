import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { c, stats, clip, front, keys, jsx, until, sleep, check, finish, send } from './kit.mjs';
const step = process.argv[2], TIKTOK = 'https://www.tiktok.com/@nasa/video/7719178386123312398', SHORT = 'https://www.youtube.com/shorts/QP5Fs3AYuWE', FILM = 'https://youtu.be/aqz-KE-bpKQ';
const project = new URL('../../../qa/dl/ORSTED_QA.prproj', import.meta.url).pathname, downloads = path.join(os.homedir(), 'Downloads/Orsted');
const done = j => j.state === 'failed' || (j.state === 'saved' && !['importing', undefined].includes(j.import[0]));
async function quick(k, link) { const n = new Set((await stats()).jobs.map(j => j.id)); clip(link); await front(); await sleep(300); keys(k); return (await until(s => s.jobs.some(j => !n.has(j.id) && done(j)), 60000)).jobs.find(j => !n.has(j.id)); }
if (step === 'projects') {
  await send({ t: 'set', patch: { reuse: false } });
  fs.renameSync(project, project + '.away');
  let j;
  try { j = await quick('opt+shift+v', TIKTOK); } finally { fs.renameSync(project + '.away', project); }
  check('project without a file saves in Downloads and says so', j.path.startsWith(downloads) && j.note.includes('Saved in Downloads') && j.import[0] === 'imported', j.note);
  await jsx('var l=app.project.rootItem.findItemsMatchingMediaPath(' + JSON.stringify(j.path) + ',1),b=app.project.rootItem.createBin("trash");l[0].moveBin(b);b.deleteBin();app.project.save();return "ok"');
  fs.unlinkSync(j.path);
  await jsx('app.project.closeDocument(1,0);return "closed"');
  await sleep(2500);
  j = await quick('opt+shift+a', TIKTOK);
  const s = await stats();
  check('no project: the file is kept for later', j.state === 'saved' && j.import[0] === 'later' && fs.existsSync(j.path), JSON.stringify(j.import) + s.notices.at(-1));
  await c.js(`new Promise(r=>new CSInterface().evalScript(${JSON.stringify('app.openDocument(' + JSON.stringify(project) + ',true,true,true)')},r))`);
  await sleep(6000); await front(); keys('opt+shift+d'); await sleep(500);
  const w = await stats();
  check('waiting imports are offered', w.waiting >= 1 && w.visible, `${w.waiting}`);
  const r = await c.js(`__service.host('bring', ${JSON.stringify({ path: j.path, bin: 'orsted' })})`);
  check('later import works without downloading again', r.already === false && r.bin === 'Orsted Downloads', JSON.stringify(r));
  keys('esc'); await send({ t: 'set', patch: { reuse: true } });
  await jsx('app.project.save();return 1');
}
if (step === 'quit') {
  await send({ t: 'set', patch: { reuse: false, last: { mode: 'video', format: 'mp4', quality: 1080, sound: true, audioFormat: 'wav' } } });
  clip(FILM); await front(); await sleep(300); const n = (await stats()).jobs.length; keys('opt+shift+v');
  const s = await until(s => s.jobs.length > n && s.jobs.at(-1).progress > 0.03, 30000, 20);
  console.log('running', s.jobs.at(-1).state, s.jobs.at(-1).progress, 'pid', await c.js('__service.pid()'));
}
if (step === 'back') {
  const s = await until(s => s.front, 5000); await front(); keys('opt+shift+d'); await sleep(900);
  const w = await stats();
  check('download that ended after Premiere quit is waiting', w.waiting >= 1, `${w.waiting}`);
  spawnSync('screencapture', ['-x', '/tmp/back.png']);
  await send({ t: 'set', patch: { reuse: true } }); keys('esc');
}
if (step !== 'quit') finish(); else process.exit(0);
