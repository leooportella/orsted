import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { c, stats, send, clip, front, frontApp, keys, jsx, until, sleep, check, finish, timeline, bin } from './kit.mjs';
const SHORT = 'https://www.youtube.com/shorts/QP5Fs3AYuWE', TIKTOK = 'https://www.tiktok.com/@nasa/video/7719178386123312398', REEL = 'https://www.instagram.com/reel/DSXyuh8AYKa/', FILM = 'https://youtu.be/aqz-KE-bpKQ';
const set = async patch => { await send({ t: 'set', patch }); await sleep(120); };
const isDone = j => ['failed', 'canceled'].includes(j.state) || (j.state === 'saved' && !['importing', undefined].includes(j.import[0]));
const isFront = () => frontApp().includes('front com.adobe.PremierePro');
const last = s => s.jobs[s.jobs.length - 1];
async function quick(k, link, ms = 60000) { const n = new Set((await stats()).jobs.map(j => j.id)); clip(link); await front(); await sleep(300); keys(k); const s = await until(s => s.jobs.some(j => !n.has(j.id) && isDone(j)), ms); return s.jobs.find(j => !n.has(j.id)) || {}; }
const open = async () => { if (!(await stats()).visible) { await front(); keys('opt+shift+d'); await until(s => s.visible, 2000, 20); } };
const close = async () => { for (let i = 0; i < 3 && (await stats()).visible; i++) { keys('esc'); await sleep(150); } };

await set({ clipboard: true, reuse: true, autoImport: true, bin: 'orsted', place: 'project', notices: 'all', last: { mode: 'video', format: 'mp4', quality: 1080, sound: true, audioFormat: 'wav' } });
const before = await timeline();

let j = await quick('opt+shift+v', TIKTOK);
check('Quick Download Video imports', j.import?.[0] === 'imported' && (await bin('Orsted Downloads')).includes(j.path), `${j.text}`);
let s = await stats();
check('window stays closed and Premiere keeps focus', !s.visible && isFront());
check('notifications', s.notices.some(n => n.startsWith('Downloading video')) && s.notices.at(-1).startsWith('Imported into Premiere') || s.notices.at(-1).startsWith('Already in the project'), s.notices.at(-1));
j = await quick('opt+shift+a', TIKTOK);
let row = (await bin('Orsted Downloads')).split('\n').find(l => l.includes('.wav')) || '';
check('Quick Download Audio imports WAV', j.import?.[0] === 'imported' && j.path.endsWith('.wav') && Math.abs(+row.split('\t')[2] - 72.8) < 0.3, row.split('\t').slice(2).join(' '));
row = (await bin('Orsted Downloads')).split('\n').find(l => l.includes('history books') && l.includes('.mp4'));
check('imported duration and rate', Math.abs(+row.split('\t')[2] - 72.83) < 0.1 && +row.split('\t')[3] === 30, row.split('\t').slice(2).join(' '));
const count = (await bin('Orsted Downloads')).split('\n').length;
j = await quick('opt+shift+v', TIKTOK);
s = await stats();
check('repeat reuses the file and does not import twice', j.reused && (await bin('Orsted Downloads')).split('\n').length === count && s.notices.at(-1).startsWith('Already in the project'), s.notices.at(-1));

for (const [name, text, want] of [['text', 'just some words', 'No link to download'], ['unsupported', 'https://vimeo.com/12345', 'Unsupported link'], ['empty', '', 'No link to download'], ['path', '/etc/passwd', 'No link to download']]) {
  clip(text); await front(); const n = (await stats()).notices.length; keys('opt+shift+v'); s = await until(s => s.notices.length > n, 3000);
  check('clipboard: ' + name, s.notices.at(-1).startsWith(want) && !s.visible, s.notices.at(-1));
}
j = await quick('opt+shift+v', 'https://youtu.be/BaW_jenozKc');
s = await stats();
check('unavailable media', j.state === 'failed' && s.notices.at(-1).startsWith('Media unavailable'), s.notices.at(-1));

clip(REEL); await front(); let n0 = (await stats()).jobs.length; await set({ reuse: false }); keys('opt+shift+v', 'wait:60', 'opt+shift+v', 'wait:60', 'opt+shift+v'); await sleep(1200); s = await stats();
check('pressing the shortcut three times starts one download', s.jobs.length === n0 + 1 && s.notices.at(-1).startsWith('Already downloading'), `${s.jobs.length - n0}`);
await until(s => s.jobs.every(isDone)); await set({ reuse: true });

clip(TIKTOK); await open(); s = await until(s => s.media[0]?.state === 'ready', 15000);
check('copied link fills in when the window opens', s.text.includes('7719178386123312398') && s.media.length === 1, s.media[0]?.title);
s = await until(s => s.existing, 3000);
check('existing file is offered', s.existing.endsWith('.mp4'), path.basename(s.existing));
check('Premiere stays in front with the window open', s.visible && isFront(), frontApp().trim());
await close(); s = await stats(); check('Escape closes', !s.visible);
const fits = s => { const h = +s.frame.match(/-?[\d.]+/g)[3]; return s.inner.length === 4 && s.inner.every(v => Math.abs(v - h) < 1); };
await open(); await sleep(500); s = await stats(); const tall = s.frame; keys('cmd+a', 'delete'); await sleep(400); await close(); await open(); await sleep(400); s = await stats(); check('content fills the window after it shrinks', fits(s) && s.frame !== tall, s.frame + ' ' + s.inner); await close();
keys('opt+shift+d'); await sleep(200); keys('opt+shift+d'); await sleep(200); s = await stats(); check('shortcut toggles', !s.visible);
await open(); keys('cmd+a', 'delete'); await sleep(400); s = await stats(); check('clearing the field clears the media', s.media.length === 0 && s.text === '');
await close();
await set({ clipboard: false }); clip(SHORT); await open(); await sleep(800); s = await stats();
check('detection off leaves the field empty', s.text === '' && s.media.length === 0);
keys('cmd+v'); s = await until(s => s.media[0]?.state === 'ready', 15000);
check('Command V pastes', s.media[0]?.title === '2026 Total Solar Eclipse Over Spain');
keys('return'); await sleep(300); s = await until(s => s.jobs.length && isDone(last(s)), 40000);
check('Return downloads and imports', last(s)?.import[0] === 'imported' && s.media.length === 0 && s.text === '', last(s)?.text);
keys('text:https://youtu.be/QP5Fs3AYuWE'); s = await until(s => s.media[0]?.state === 'ready', 15000); check('typed link works', s.media[0]?.id === 'youtube:QP5Fs3AYuWE');
clip('hello'); keys('cmd+a', 'cmd+v'); await sleep(500); s = await stats(); check('pasting text shows a hint', s.hint === 'There is no link to paste.', JSON.stringify([s.hint, s.text, s.media]));
clip([SHORT, TIKTOK, SHORT, REEL, 'https://vimeo.com/1'].join('\n')); keys('cmd+v'); s = await until(s => s.media.length === 3 && s.media.every(m => m.state === 'ready'), 25000);
check('several links become a list', s.media.length === 3 && s.hint.startsWith('1 unsupported'), s.hint);
const jobs = s.jobs.length; keys('return'); s = await until(s => s.jobs.length === jobs + 3 && s.jobs.every(isDone), 90000);
check('list downloads and imports', s.jobs.slice(-3).every(j => j.import[0] === 'imported'), s.jobs.slice(-3).map(j => j.reused).join());
await close(); await open(); await sleep(500); s = await stats(); check('content fits after a list is cleared, errors stay', fits(s) && s.jobs.every(j => j.state === 'failed'), s.frame + ' ' + s.inner);
keys('text:abc'); await sleep(400); await close(); await set({ clipboard: true }); clip(SHORT); await open(); s = await until(s => s.media[0]?.state === 'ready', 15000); check('old text does not block a new link', s.media[0]?.id === 'youtube:QP5Fs3AYuWE');
await close(); clip(TIKTOK); await open(); s = await until(s => s.media[0]?.id.startsWith('tiktok') && s.media[0].state === 'ready', 15000); check('a newer copied link replaces the previous one', s.media.length === 1 && s.media[0].id.startsWith('tiktok')); keys('cmd+a', 'delete'); await sleep(200); await close();

clip('https://www.youtube.com/playlist?list=PLiuUQ9asub3Ta8mqP5LNiOhOygRzue8kN'); await front(); await sleep(300); keys('opt+shift+v'); s = await until(s => s.collection, 20000);
check('a playlist asks first', s.visible && s.collection.includes('Hubble') && !s.jobs.some(j => j.state === 'waiting'), s.collection);
keys('cmd+a', 'delete'); await sleep(200); await close();

await set({ bin: 'custom', binName: 'Footage/Social' }); j = await quick('opt+shift+v', FILM.replace('aqz-KE-bpKQ', 'QP5Fs3AYuWE')); await sleep(200);
await jsx('var r=app.project.rootItem,i,j,l;l=r.findItemsMatchingMediaPath(' + JSON.stringify(j.path) + ',1);for(i=0;i<l.length;i++){var b=r.createBin("trash");l[i].moveBin(b);b.deleteBin()}return "ok"');
j = await quick('opt+shift+v', SHORT); await sleep(200);
check('configured bin inside another', (await jsx('var l=app.project.rootItem.findItemsMatchingMediaPath(' + JSON.stringify(j.path) + ',1);return l.length+" "+l[0].treePath')).includes('Footage\\Social'), j.import?.[1]);
await jsx('var r=app.project.rootItem,l=r.findItemsMatchingMediaPath(' + JSON.stringify(j.path) + ',1),b=r.createBin("trash");l[0].moveBin(b);b.deleteBin();var k=r.createBin("Picked");for(var i=0;i<r.children.numItems;i++)if(r.children[i].name==="Picked")r.children[i].select();return "ok"');
await set({ bin: 'selected' }); j = await quick('opt+shift+v', SHORT); await sleep(200);
check('selected bin', (await jsx('var l=app.project.rootItem.findItemsMatchingMediaPath(' + JSON.stringify(j.path) + ',1);return l.length+" "+l[0].treePath')).includes('\\Picked\\'), j.import?.[1]);
await set({ bin: 'orsted' });

const media = path.dirname(j.path), bad = path.join(media, 'broken.mp4');
fs.writeFileSync(bad, 'not a video');
await c.js(`window.__r = __service.host('bring', ${JSON.stringify({ path: bad, bin: 'orsted' })}); 1`); await sleep(2500); await front(); keys('return');
let r = await c.js('window.__r');
check('refused file is reported', r.error?.code === 'refused' || r.error?.code === 'host', JSON.stringify(r));
fs.unlinkSync(bad);
r = await c.js(`__service.host('bring', ${JSON.stringify({ path: bad, bin: 'orsted' })})`); check('missing file is reported', r.error?.code === 'missing');
r = await c.js(`__service.host('bring', ${JSON.stringify({ path: j.path, bin: 'orsted', project: '/tmp/Other.prproj' })})`); check('closed project is reported', r.error?.code === 'otherproject');
r = await c.js(`__service.taken({code:49,mods:2048})`); check('Quick Search shortcut is protected', r.by === 'Orsted Quick Search');
r = await c.js(`__service.taken({code:9,mods:2304})`); check('Premiere shortcut is protected', r.by === 'Premiere');
check('timelines unchanged', await timeline() === before);
finish();
