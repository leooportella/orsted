const Host = (() => {
  const cs = new CSInterface();
  const fs = require('fs'), path = require('path');
  const jsx = path.join(cs.getSystemPath(SystemPath.EXTENSION), 'host/hosted-cursor.jsx');
  let loaded = null;

  const raw = code => new Promise(r => cs.evalScript(code, r));
  const ascii = v => JSON.stringify(v).replace(/[\u007f-\uffff]/g, c => '\\u' + ('0000' + c.charCodeAt(0).toString(16)).slice(-4));

  async function ensure() {
    if (!loaded) loaded = raw('$.evalFile(' + ascii(jsx) + ');typeof HC').then(v => { if (v !== 'object') { loaded = null; throw new Error('Could not load the Premiere integration (' + v + ').'); } });
    return loaded;
  }

  async function call(name, arg) {
    await ensure();
    const out = await raw(`HC.${name}(${arg === undefined ? '' : ascii(arg)})`);
    let j;
    try { j = JSON.parse(out); } catch (e) { throw new Error('Premiere did not answer as expected.'); }
    if (j && j.error) throw new Error(j.error);
    return j;
  }

  return { call };
})();
