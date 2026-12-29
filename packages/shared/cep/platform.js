const Platform = (() => {
  const fs = require('fs'), path = require('path'), os = require('os');

  function make({ win = process.platform === 'win32', home = os.homedir(), env = process.env } = {}) {
    const p = win ? path.win32 : path.posix;
    const data = win ? p.join(env.LOCALAPPDATA || p.join(home, 'AppData/Local'), 'Orsted') : p.join(home, 'Library/Application Support');
    const FOLDERS = win ? { tracker: 'Tracker', search: 'Quick Search', downloader: 'Downloader', curves: 'Curves' } : { tracker: 'Hosted Cursor', search: 'Orsted/Quick Search', downloader: 'Orsted/Downloader', curves: 'Orsted/Curves' };
    const MAC = { 49: 32, 27: 45, 24: 61, 33: 91, 30: 93, 41: 59, 39: 39, 42: 92, 43: 44, 47: 46, 44: 47, 50: 96, 0: 65, 1: 83, 2: 68, 3: 70, 4: 72, 5: 71, 6: 90, 7: 88, 8: 67, 9: 86, 11: 66, 12: 81, 13: 87, 14: 69, 15: 82, 16: 89, 17: 84, 18: 49, 19: 50, 20: 51, 21: 52, 22: 54, 23: 53, 25: 57, 26: 55, 28: 56, 29: 48, 31: 79, 32: 85, 34: 73, 35: 80, 37: 76, 38: 74, 40: 75, 45: 78, 46: 77 };
    const WIN = { 186: 59, 187: 61, 188: 44, 189: 45, 190: 46, 191: 47, 192: 96, 219: 91, 220: 92, 221: 93, 222: 39 };
    const MODS = win ? { ctrl: 2, control: 2, alt: 1, opt: 1, shift: 4 } : { command: 256, opt: 2048, shift: 512, ctrl: 4096 };
    const MASK = win ? 7 : 6912;

    const printed = code => win ? (code === 32 || (code >= 48 && code <= 57) || (code >= 65 && code <= 90) ? code : WIN[code]) : MAC[code];
    const first = (l, d = null) => l.find(f => { try { return fs.existsSync(f); } catch (e) { return false; } }) || d;

    function shortcuts(xml) {
      const out = [];
      for (const block of xml.split(/<item\.\d+\b[^>]*>/).slice(1)) {
        const k = /<virtualkey>(\d+)<\/virtualkey>/.exec(block), c = /<commandname>([^<]+)</.exec(block);
        if (!k || !c) continue;
        let mods = 0;
        const re = /<modifier\.(\w+)>\s*true\s*</g;
        for (let m; (m = re.exec(block)); ) mods |= MODS[m[1]] || 0;
        out.push({ key: Number(k[1]) % 2147483648, mods, command: c[1] });
      }
      return out;
    }

    function keyboard(prefs, app) {
      const files = [];
      try { const m = /<FE\.Prefs\.Shortcuts\.Filename>([^<]+)</.exec(fs.readFileSync(p.join(prefs, 'Adobe Premiere Pro Prefs'), 'utf8')); if (m) files.push(p.join(prefs, win ? 'Win' : 'Mac', m[1])); } catch (e) {}
      if (app) files.push(p.join(app, win ? '' : 'Contents', 'Keyboard Shortcuts/en/Adobe Premiere Pro Defaults.kys'));
      for (const f of files) try { return shortcuts(fs.readFileSync(f, 'utf8')); } catch (e) {}
      return [];
    }

    function taken(prefs, { code, mods }, app) {
      const key = printed(code);
      if (!prefs || key === undefined) return null;
      const hit = keyboard(prefs, app).find(s => s.key === key && s.mods === (mods & MASK));
      return hit ? hit.command : null;
    }

    function application(raw) {
      let s = String(raw || '');
      try { s = decodeURIComponent(s); } catch (e) {}
      s = s.replace(/^file:\/{2,3}(?=[A-Za-z]:|\/)/, m => win ? '' : '/').replace(/^\/+(?=\/)/, '');
      if (!win) { const i = s.indexOf('.app'); return i > 0 ? s.slice(0, i + 4) : s; }
      s = s.replace(/^\/(?=[A-Za-z]:)/, '').replace(/\//g, '\\');
      return /\.exe$/i.test(s) ? p.dirname(s) : s;
    }

    function identity(app, raw) {
      if (win) return /\.exe$/i.test(String(raw)) ? p.join(app, p.basename(String(raw).replace(/\//g, '\\'))) : p.join(app, 'Adobe Premiere Pro.exe');
      try { const m = /<key>CFBundleIdentifier<\/key>\s*<string>(com\.adobe\.PremierePro[\w.-]*)<\/string>/.exec(fs.readFileSync(p.join(app, 'Contents/Info.plist'), 'utf8')); if (m) return m[1]; } catch (e) {}
      return 'com.adobe.PremierePro';
    }

    const dictionaries = app => first(win ? [p.join(app, 'Dictionaries'), p.join(app, 'Resources/Dictionaries')] : [p.join(app, 'Contents/Dictionaries')], p.join(app, win ? 'Dictionaries' : 'Contents/Dictionaries'));

    function factory(app, locale) {
      const name = 'Effect Presets/Factory Presets.prfpset', roots = win ? ['LocalizedPresets', 'Resources/LocalizedPresets'] : ['Contents/Resources/LocalizedPresets'];
      const l = [];
      for (const lang of [locale, 'en_US']) for (const r of roots) l.push(p.join(app, r, lang, name));
      if (win) for (const r of ['Presets', '', 'Resources']) l.push(p.join(app, r, name));
      return first(l, l[0]);
    }

    return {
      make, win, data, first, shortcuts, keyboard, taken, application, identity, dictionaries, factory,
      support: tool => p.join(data, FOLDERS[tool]),
      helper: (root, name) => win ? p.join(root, 'bin', name + '.exe') : p.join(root, 'bin', name + '.app/Contents/MacOS', name),
      python: (base, folder) => win ? p.join(base, folder, 'python.exe') : p.join(base, folder, folder === 'venv' ? 'bin/python' : 'bin/python3.12'),
      environment(extra) {
        if (!win) return Object.assign({ HOME: home, PATH: '/usr/bin:/bin', LANG: 'en_US.UTF-8', TMPDIR: os.tmpdir() }, extra);
        const e = {};
        for (const k of ['SystemRoot', 'SystemDrive', 'windir', 'TEMP', 'TMP', 'USERPROFILE', 'HOMEDRIVE', 'HOMEPATH', 'APPDATA', 'LOCALAPPDATA', 'ProgramData', 'NUMBER_OF_PROCESSORS', 'PROCESSOR_ARCHITECTURE', 'PROCESSOR_IDENTIFIER']) if (env[k]) e[k] = env[k];
        e.PATH = [p.join(env.SystemRoot || 'C:\\Windows', 'System32'), env.SystemRoot || 'C:\\Windows'].join(';');
        return Object.assign(e, { PYTHONUTF8: '1' }, extra);
      },
      join: l => l.join(win ? ';' : ':'),
      keys: win
        ? { search: { code: 32, mods: 3, label: 'Ctrl+Alt+Space' }, repeat: { code: 32, mods: 7, label: 'Ctrl+Alt+Shift+Space' }, video: { code: 86, mods: 5, label: 'Alt+Shift+V' }, audio: { code: 65, mods: 5, label: 'Alt+Shift+A' }, window: { code: 68, mods: 5, label: 'Alt+Shift+D' } }
        : { search: { code: 49, mods: 2048, label: '⌥Space' }, repeat: { code: 49, mods: 2560, label: '⌥⇧Space' }, video: { code: 9, mods: 2560, label: '⌥⇧V' }, audio: { code: 0, mods: 2560, label: '⌥⇧A' }, window: { code: 2, mods: 2560, label: '⌥⇧D' } },
    };
  }

  return make();
})();
if (typeof window === 'undefined' && typeof module === 'object') module.exports = Platform;
