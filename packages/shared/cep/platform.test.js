const test = require('node:test'), assert = require('node:assert'), fs = require('fs'), os = require('os'), path = require('path');
const base = require('./platform.js');
const mac = base.make({ win: false, home: '/Users/ana', env: {} });
const win = base.make({ win: true, home: 'C:\\Users\\Ana Souza', env: { LOCALAPPDATA: 'C:\\Users\\Ana Souza\\AppData\\Local', SystemRoot: 'C:\\Windows', SECRET: 'x' } });

test('support folders', () => {
  assert.equal(mac.support('tracker'), '/Users/ana/Library/Application Support/Hosted Cursor');
  assert.equal(mac.support('search'), '/Users/ana/Library/Application Support/Orsted/Quick Search');
  assert.equal(win.support('downloader'), 'C:\\Users\\Ana Souza\\AppData\\Local\\Orsted\\Downloader');
  assert.equal(base.make({ win: true, home: 'C:\\Users\\日本', env: {} }).support('tracker'), 'C:\\Users\\日本\\AppData\\Local\\Orsted\\Tracker');
});

test('host application', () => {
  assert.equal(mac.application('/Applications/Adobe Premiere Pro 2026/Adobe Premiere Pro 2026.app/Contents/MacOS/Adobe Premiere Pro 2026'), '/Applications/Adobe Premiere Pro 2026/Adobe Premiere Pro 2026.app');
  for (const raw of ['C:/Program Files/Adobe/Adobe Premiere Pro 2023/Adobe Premiere Pro.exe', 'file:///C:/Program%20Files/Adobe/Adobe%20Premiere%20Pro%202023/Adobe%20Premiere%20Pro.exe', '/C:/Program Files/Adobe/Adobe Premiere Pro 2023/Adobe Premiere Pro.exe']) assert.equal(win.application(raw), 'C:\\Program Files\\Adobe\\Adobe Premiere Pro 2023', raw);
  assert.equal(win.identity('D:\\Apps\\Premiere', 'D:/Apps/Premiere/Adobe Premiere Pro.exe'), 'D:\\Apps\\Premiere\\Adobe Premiere Pro.exe');
  assert.equal(mac.identity('/nowhere.app'), 'com.adobe.PremierePro');
});

const item = (key, mods, name) => `<item.0 Version="1"><virtualkey>${key}</virtualkey>${mods}<commandname>${name}</commandname></item.0>`;

test('premiere shortcuts', () => {
  const m = mac.shortcuts('<a>' + item(2147483680, '<modifier.command>false</modifier.command><modifier.opt>true</modifier.opt><modifier.shift>false</modifier.shift><modifier.ctrl>false</modifier.ctrl>', 'cmd.a') + '</a>');
  assert.deepEqual(m, [{ key: 32, mods: 2048, command: 'cmd.a' }]);
  const w = win.shortcuts(item(2147483734, '<modifier.shift>true</modifier.shift><modifier.ctrl>false</modifier.ctrl><modifier.alt>true</modifier.alt>', 'cmd.b'));
  assert.deepEqual(w, [{ key: 86, mods: 5, command: 'cmd.b' }]);
});

test('shortcut conflicts come from the active file', () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'orsted-')), sub = process.platform === 'win32' ? 'Win' : 'Mac';
  const here = process.platform === 'win32' ? win : mac, k = here.keys.video, names = process.platform === 'win32' ? { 1: 'alt', 4: 'shift' } : { 2048: 'opt', 512: 'shift' };
  fs.mkdirSync(path.join(d, sub));
  fs.writeFileSync(path.join(d, 'Adobe Premiere Pro Prefs'), '<x><FE.Prefs.Shortcuts.Filename>Mine é.kys</FE.Prefs.Shortcuts.Filename></x>');
  fs.writeFileSync(path.join(d, sub, 'Mine é.kys'), item(2147483648 + 86, Object.keys(names).map(n => `<modifier.${names[n]}>true</modifier.${names[n]}>`).join(''), 'cmd.edit'));
  assert.equal(here.taken(d, k), 'cmd.edit');
  assert.equal(here.taken(d, here.keys.audio), null);
  assert.equal(here.taken(path.join(d, 'missing'), k), null);
  fs.rmSync(d, { recursive: true });
});

test('child environment does not leak variables', () => {
  const e = win.environment({ HC_TOKEN: 't' });
  assert.equal(e.SECRET, undefined);
  assert.equal(e.PATH, 'C:\\Windows\\System32;C:\\Windows');
  assert.equal(e.HC_TOKEN, 't');
  assert.deepEqual(Object.keys(mac.environment({})).sort(), ['HOME', 'LANG', 'PATH', 'TMPDIR']);
});
