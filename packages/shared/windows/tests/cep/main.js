const { app, BrowserWindow, ipcMain } = require('electron');
const path = require('path'), fs = require('fs'), net = require('net'), readline = require('readline');
const o = JSON.parse(Buffer.from(process.argv.find(a => a.startsWith('--orsted=')).slice(9), 'base64').toString('utf8'));
const windows = {};
let line = null;
const say = m => { if (line) line.write(JSON.stringify(m) + '\n'); };
app.commandLine.appendSwitch('disable-gpu');
app.commandLine.appendSwitch('disable-background-timer-throttling');
app.commandLine.appendSwitch('disable-renderer-backgrounding');
app.on('window-all-closed', () => {});

function open(m) {
  const root = path.join(o.extensions, m.extension);
  const w = new BrowserWindow({ x: m.x || 10, y: m.y || 160, width: m.width || 120, height: m.height || 60, useContentSize: true, show: false, skipTaskbar: true, title: m.title, autoHideMenuBar: true, webPreferences: { nodeIntegration: true, contextIsolation: false, sandbox: false, webSecurity: false, backgroundThrottling: false, preload: path.join(__dirname, 'preload.js'), additionalArguments: ['--orsted-panel=' + Buffer.from(JSON.stringify({ root, host: o.host, clip: m.clip || null, close: m.close || 0, name: m.name })).toString('base64')] } });
  w.on('page-title-updated', e => e.preventDefault());
  windows[m.name] = w;
  w.on('closed', () => { if (windows[m.name] === w) delete windows[m.name]; say({ t: 'closed', name: m.name }); });
  w.webContents.on('console-message', e => { if (e.level === 'error') say({ t: 'console', name: m.name, text: String(e.message).slice(0, 400) }); });
  if (m.show) w.once('ready-to-show', () => { w.show(); w.focus(); });
  w.loadFile(path.join(root, 'client', m.page)).then(() => say({ t: 'loaded', name: m.name }), e => say({ t: 'console', name: m.name, text: e.message }));
}

ipcMain.on('event', (e, m) => { for (const w of BrowserWindow.getAllWindows()) if (!w.isDestroyed()) w.webContents.send('event', m); });
ipcMain.on('close', (e, ms) => { const w = BrowserWindow.fromWebContents(e.sender); setTimeout(() => { if (w && !w.isDestroyed()) w.close(); }, ms); });

app.whenReady().then(() => {
  line = net.connect('\\\\.\\pipe\\' + o.pipe);
  line.on('error', () => app.exit(1));
  readline.createInterface({ input: line }).on('line', async l => {
    const m = JSON.parse(l);
    if (m.t === 'open') open(m);
    if (m.t === 'close' && windows[m.name]) windows[m.name].close();
    if (m.t === 'shot' && windows[m.name]) windows[m.name].webContents.capturePage().then(i => fs.writeFileSync(m.file, i.toPNG())).catch(() => {});
    if (m.t === 'js') { let r; try { r = await windows[m.name].webContents.executeJavaScript(m.code, true); } catch (e) { r = { error: String(e.message || e) }; } say({ t: 'js', id: m.id, result: r === undefined ? null : r }); }
  }).on('close', () => app.exit(0));
  say({ t: 'ready' });
});
