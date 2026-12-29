'use strict';
const fs = require('fs'), path = require('path');

function save(file, value) {
  const t = file + '.' + process.pid + '.tmp';
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const fd = fs.openSync(t, 'w');
  try { fs.writeSync(fd, typeof value === 'string' ? value : JSON.stringify(value)); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
  try { fs.renameSync(t, file); } catch (e) { try { fs.unlinkSync(t); } catch (x) {} throw e; }
}

function load(file, valid, fallback) {
  for (const f of [file, file + '.bak']) {
    let text;
    try { text = fs.readFileSync(f, 'utf8'); } catch (e) { continue; }
    try { const v = JSON.parse(text); if (valid(v)) return v; } catch (e) {}
    try { fs.copyFileSync(f, f.replace(/\.bak$/, '') + '.damaged'); } catch (e) {}
  }
  return fallback;
}

function keep(file, value) { try { fs.copyFileSync(file, file + '.bak'); } catch (e) {} save(file, value); }

function alive(pid) { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } }

function lock(home, now = Date.now) {
  const file = path.join(home, 'lock'), mark = process.pid + ' ' + now() + ' ' + Math.random();
  fs.mkdirSync(home, { recursive: true });
  for (let i = 0; i < 2; i++) {
    try { fs.writeFileSync(file, mark, { flag: 'wx' }); return () => { try { if (fs.readFileSync(file, 'utf8') === mark) fs.unlinkSync(file); } catch (e) {} }; } catch (e) {
      if (e.code !== 'EEXIST') throw e;
      let pid = 0, at = 0;
      try { [pid, at] = fs.readFileSync(file, 'utf8').split(' ').map(Number); } catch (x) {}
      if (pid && alive(pid) && now() - at < 60000) return null;
      try { fs.unlinkSync(file); } catch (x) {}
    }
  }
  return null;
}

module.exports = { save, load, keep, lock };
