'use strict';
const fs = require('fs'), path = require('path'), os = require('os');
const ascii = s => s.replace(/[\u007f-\uffff]/g, c => '\\u' + ('0000' + c.charCodeAt(0).toString(16)).slice(-4));

function create({ evalScript, root, log = () => {} }) {
  const jsx = path.join(root, 'host/curves.jsx'), raw = code => new Promise(r => evalScript(code, r));
  let count = 0;
  return async function call(name, arg) {
    let code = ascii(JSON.stringify(arg === undefined ? {} : arg)), file = null;
    if (code.length > 60000) { file = path.join(os.tmpdir(), `orsted-cv-${process.pid}-${++count}.json`); fs.writeFileSync(file, code, { mode: 0o600, flag: 'wx' }); code = '{"payload":' + ascii(JSON.stringify(file)) + '}'; }
    const line = `(typeof ORSTED_CV==="object"&&ORSTED_CV.api===2)?ORSTED_CV.${name}(${code}):"LOAD"`;
    try {
      let out = await raw(line);
      if (out === 'LOAD') { const v = await raw('$.evalFile(' + ascii(JSON.stringify(jsx)) + ');typeof ORSTED_CV'); if (v !== 'object') { log('host.load', { text: String(v) }); return { error: 'HOST', detail: 'load ' + v }; } out = await raw(line); }
      try { return JSON.parse(out); } catch (e) { log('host.answer', { text: String(out).slice(0, 200) }); return { error: 'HOST', detail: String(out).slice(0, 200) }; }
    } finally { if (file) try { fs.unlinkSync(file); } catch (e) {} }
  };
}

module.exports = { create, ascii };
