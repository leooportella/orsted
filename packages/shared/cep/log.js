const Log = (() => {
  const fs = require('fs'), path = require('path'), os = require('os');
  const run = Math.random().toString(16).slice(2, 10).padEnd(8, '0');
  const LIMIT = 512 * 1024;
  let file = null, detailed = false;

  const flag = () => path.join(Platform.support('search'), '..', 'diagnostics.on');
  const hide = v => String(v).replace(/https?:\/\/[^\s"']+/gi, '<link>').replace(/(\\\\\?\\)?[a-z]:[\\/][^\r\n"'<>|:*?]*|\\\\[^\s\\]+\\[^\r\n"'<>|:*?]*|\/(Users|Volumes|private|var|tmp|home)\/[^\r\n"'<>|:]*/gi, '<path>');

  function write(event, data) {
    if (!file) return;
    let line = new Date().toISOString() + ' ' + run + ' ' + event;
    for (const k of Object.keys(data || {})) { const v = data[k]; if (v !== undefined && v !== null) line += ' ' + k + '=' + (typeof v === 'number' || typeof v === 'boolean' ? v : JSON.stringify(hide(typeof v === 'object' ? JSON.stringify(v) : v).slice(0, 600))); }
    try {
      try { if (fs.statSync(file).size > LIMIT) { try { fs.unlinkSync(file + '.old'); } catch (e) {} fs.renameSync(file, file + '.old'); } } catch (e) {}
      fs.appendFileSync(file, line + '\n');
    } catch (e) {}
  }

  function open(home, name, version) {
    try { fs.mkdirSync(path.join(home, 'logs'), { recursive: true }); } catch (e) {}
    file = path.join(home, 'logs', name + '.log');
    try { detailed = fs.existsSync(flag()); } catch (e) {}
    let host = {};
    try { host = JSON.parse(window.__adobe_cep__.getHostEnvironment()); } catch (e) {}
    const v = process.versions || {};
    write('start', { tool: name, version, system: process.platform + ' ' + os.release(), arch: process.arch, threads: (os.cpus() || []).length, premiere: host.appVersion, locale: host.appUILocale, node: v.node, chromium: v.chrome, detailed });
    window.addEventListener('error', e => write('script.error', { text: e.message, line: e.lineno, file: String(e.filename || '').split('/').pop() }));
    window.addEventListener('unhandledrejection', e => write('script.rejection', { text: e.reason && (e.reason.message || e.reason) }));
  }

  function media(p) {
    const s = String(p || '');
    return { ext: path.extname(s).toLowerCase(), chars: s.length, spaces: /\s/.test(s), unicode: /[^\x20-\x7e]/.test(s), network: /^\\\\[^?]/.test(s), system: !Platform.win || s.slice(0, 2).toLowerCase() === String(process.env.SystemDrive || 'C:').toLowerCase() };
  }

  return { run, open, write, media, detail: (e, d) => { if (detailed) write(e, d); }, get detailed() { return detailed; } };
})();
