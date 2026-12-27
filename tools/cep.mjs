import fs from 'node:fs';
const [port, file, timeout = '120000'] = process.argv.slice(2);
export async function connect(port) {
  const list = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
  const page = list.find(t => t.type === 'page') || list[0];
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
  let id = 0; const wait = new Map();
  ws.onmessage = m => { const d = JSON.parse(m.data); if (wait.has(d.id)) { wait.get(d.id)(d); wait.delete(d.id); } };
  const send = (method, params = {}) => new Promise(r => { wait.set(++id, r); ws.send(JSON.stringify({ id, method, params })); });
  const js = async e => { const r = await send('Runtime.evaluate', { expression: e, awaitPromise: true, returnByValue: true, userGesture: true }); if (r.result?.exceptionDetails) throw new Error(r.result.exceptionDetails.exception?.description || r.result.exceptionDetails.text); return r.result?.result?.value; };
  return { send, js, close: () => ws.close() };
}
if (process.argv[1].endsWith('cep.mjs')) {
  const t = setTimeout(() => { console.log('TIMEOUT'); process.exit(3); }, +timeout);
  const c = await connect(port);
  const v = await c.js(fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : file);
  console.log(typeof v === 'string' ? v : JSON.stringify(v, null, 1)); clearTimeout(t); c.close();
}
