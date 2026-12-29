import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const extension = path.resolve(process.argv[2]), data = process.argv[3], here = path.dirname(fileURLToPath(import.meta.url));
let passed = 0, total = 0;
const check = (name, ok, info) => { total++; if (ok) passed++; console.log((ok ? 'ok    ' : 'FAIL  ') + name + (info === undefined ? '' : '  ' + info)); };
const read = f => fs.readFileSync(path.join(extension, f), 'utf8');
const manifest = read('CSXS/manifest.xml'), page = read('client/index.html');
check('the extension is Orsted Curves for Premiere Pro 23 and later', /ExtensionBundleId="com\.orsted\.curves"/.test(manifest) && /<Host Name="PPRO" Version="\[23\.0,99\.9\]"\/>/.test(manifest));
const files = [/<MainPath>([^<]+)</, /<ScriptPath>([^<]+)</].map(r => r.exec(manifest)[1]).concat([...page.matchAll(/(?:src|href)="([^"]+)"/g)].map(m => 'client/' + m[1]), ['client/provider.js', 'client/shared/emblem-small.png', 'client/shared/logo-on-dark.png']);
check('every file that the panel opens is in the package', files.every(f => fs.existsSync(path.join(extension, f))), files.filter(f => !fs.existsSync(path.join(extension, f))).join(', ') || files.length + ' files');
const names = fs.readdirSync(extension, { recursive: true }).map(String), code = names.filter(f => /\.(js|jsx|html|css)$/.test(f)).map(f => [f, read(f)]);
check('no test files or addresses of this computer', !names.some(f => /test|\.debug|\.DS_Store/i.test(f)) && !code.some(([, t]) => /127\.0\.0\.1|localhost|\/Users\/|C:\\\\Users/.test(t)));
check('nothing connects to the network', !code.some(([f, t]) => !/about\.js$|cep\.js$/.test(f) && /https?:\/\/|XMLHttpRequest|fetch\(|require\('(?:node:)?(?:http|https|net)'\)/.test(t)));
for (const f of ['engine.test.js', 'flow.test.js']) { const r = spawnSync(process.execPath, ['--test', path.join(here, f)], { env: { ...process.env, ORSTED_CURVES: extension }, encoding: 'utf8' }), n = /pass (\d+)/.exec(r.stdout); check(f + ' with the installed files', r.status === 0, n ? n[1] + ' passed' : (r.stdout + r.stderr).slice(-600)); }
check('the data folder is separate', /Orsted[\\/]Curves$/.test(data));
console.log(`${passed}/${total}`);
process.exit(passed === total ? 0 : 1);
