const test = require('node:test'), assert = require('node:assert'), fs = require('node:fs'), path = require('node:path'), zlib = require('node:zlib');
const client = path.join(__dirname, '../extension/client'), Graphic = require(path.join(client, 'graphic.js'));
const Attach = require(path.join(client, 'attach.js'));

function unzip(b) {
  const out = {};
  for (let at = 0; b.readUInt32LE(at) === 0x04034b50;) {
    const size = b.readUInt32LE(at + 18), n = b.readUInt16LE(at + 26), x = b.readUInt16LE(at + 28), name = b.toString('utf8', at + 30, at + 30 + n), body = b.slice(at + 30 + n + x, at + 30 + n + x + size);
    assert.equal(b.readUInt32LE(at + 14), zlib.crc32 ? zlib.crc32(body) : b.readUInt32LE(at + 14));
    out[name] = body;
    at += 30 + n + x + size;
  }
  return out;
}

test('keyframes stay within the tolerance', () => {
  const v = Array.from({ length: 400 }, (_, i) => [900 + 300 * Math.sin(i / 23) + (i > 200 ? 500 : 0), 500 + 80 * Math.cos(i / 11)]), k = Attach.reduce(v, .3);
  assert.ok(k[0] === 0 && k[k.length - 1] === 399 && k.length < 400 && k.includes(200) && k.includes(201));
  for (let j = 1; j < k.length; j++) for (let i = k[j - 1]; i <= k[j]; i++) { const t = (i - k[j - 1]) / (k[j] - k[j - 1]), a = v[k[j - 1]], b = v[k[j]]; assert.ok(Math.hypot(a[0] + (b[0] - a[0]) * t - v[i][0], a[1] + (b[1] - a[1]) * t - v[i][1]) <= .3 + 1e-9); }
  assert.ok(Attach.reduce(Array.from({ length: 400 }, (_, i) => [900 + 120 * Math.sin(i / 60), 500]), .3).length < 80);
  assert.deepEqual(Attach.reduce([[1, 1], [1, 1], [1, 1]], .3), [0, 2]);
});

test('a lost target is crossed in a straight line, and held at the ends', () => {
  const p = [[9, 9], [0, 0], [50, 7], [90, 1], [6, 6], [70, 70]];
  assert.deepEqual(Attach.bridge(p, [2, 0, 2, 2, 0, 2]), [[0, 0], [0, 0], [2, 2], [4, 4], [6, 6], [6, 6]]);
});

test('the title has the text, the style and unique identifiers', () => {
  const t = fs.readFileSync(path.join(client, 'text.xml'), 'utf8'), o = { text: 'PLAYER <1> & "ç"\n日本 😀', font: 'Arial-Black', size: 72, color: '#ff8000', stroke: '#000000', strokeWidth: 6, align: 'left', x: .4, y: .6, w: 1080, h: 1920, tb: 8475667200, frames: 90 };
  const a = unzip(Graphic.build(t, o)), b = unzip(Graphic.build(t, o)), d = JSON.parse(a['definition.json']), xml = unzip(a['project.prgraphic'])['Text.prproj'].toString();
  assert.notEqual(d.capsuleID, JSON.parse(b['definition.json']).capsuleID);
  assert.ok(!/\{\{/.test(xml) && xml.includes(d.capsuleID) && xml.includes(d.sourceInfoLocalized.en_US.id) && xml.includes('PLAYER &lt;1&gt; &amp; &quot;ç&quot;'));
  const body = Buffer.from(/<StartKeyframeValue[^>]*>([^<]+)</.exec(xml)[1], 'base64');
  assert.equal(body.readUInt32LE(0), body.length - 8);
  const s = JSON.parse(body.toString('utf16le', 8)).mTextParam;
  assert.equal(s.mStyleSheet.mText, 'PLAYER <1> & "ç"\r日本 😀');
  assert.deepEqual([s.mAlignment, s.mStyleSheet.mFillColor.mParamValues[0][1], s.mStyleSheet.mStrokeWidth.mParamValues[0][1]], [0, 0xff8000, 6]);
});

test('fonts are found and named', async () => {
  const vm = require('node:vm'), Platform = require(path.join(client, 'platform.js'));
  const F = vm.runInContext(fs.readFileSync(path.join(client, 'fonts.js'), 'utf8') + ';Fonts', vm.createContext({ require, process, Buffer, Platform, String, console })), l = await F.list();
  if (!l.length) return;
  assert.ok(l.every(f => f.family && f.family[0] !== '.' && f.styles.length && f.styles.every(s => s.ps && s.weight >= 1 && s.weight <= 1000)));
  if (process.platform !== 'linux') assert.ok(l.find(f => f.family === 'Arial').styles.some(s => s.ps === 'Arial-BoldMT' && s.weight === 700));
});
