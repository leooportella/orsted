const Host = (() => {
  const cs = new CSInterface(), fs = require('fs'), path = require('path'), os = require('os');
  const root = cs.getSystemPath(SystemPath.EXTENSION), jsx = path.join(root, 'host/quick-search.jsx');
  let loaded = null, seq = 0;
  const raw = code => new Promise(r => cs.evalScript(code, r));
  const ascii = s => s.replace(/[\u007f-\uffff]/g, c => '\\u' + ('0000' + c.charCodeAt(0).toString(16)).slice(-4));

  function ensure() {
    if (!loaded) loaded = raw('$.evalFile(' + ascii(JSON.stringify(jsx)) + ');typeof ORSTED_QS').then(v => { if (v !== 'object') { loaded = null; throw new Error('Could not load the Premiere integration (' + v + ').'); } });
    return loaded;
  }

  async function call(name, arg) {
    await ensure();
    let code = '', file = null;
    if (arg !== undefined) {
      code = ascii(JSON.stringify(arg));
      if (code.length > 60000) {
        file = path.join(os.tmpdir(), `orsted-qs-${process.pid}-${++seq}.json`);
        fs.writeFileSync(file, code, { mode: 0o600, flag: 'wx' });
        code = '{"payload":' + ascii(JSON.stringify(file)) + '}';
      }
    }
    let out;
    try { out = await raw(`ORSTED_QS.${name}(${code})`); } finally { if (file) try { fs.unlinkSync(file); } catch (e) {} }
    let j;
    try { j = JSON.parse(out); } catch (e) { loaded = null; throw new Error('Premiere did not answer as expected. Try again.'); }
    if (j && j.error) throw new Error(j.error);
    return j;
  }

  const place = () => cs.getSystemPath(SystemPath.HOST_APPLICATION) || '', app = () => Platform.application(place());
  return { call, cs, root, app, identity: () => Platform.identity(app(), place()) };
})();
