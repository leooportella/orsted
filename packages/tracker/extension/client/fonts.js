const Fonts = (() => {
  const fs = require('fs'), path = require('path'), os = require('os');
  const home = os.homedir();
  const FOLDERS = Platform.win
    ? [path.join(process.env.SystemRoot || 'C:\\Windows', 'Fonts'), path.join(process.env.LOCALAPPDATA || '', 'Microsoft/Windows/Fonts'), path.join(process.env.APPDATA || '', 'Adobe/CoreSync/plugins/livetype/r')]
    : ['/System/Library/Fonts', '/Library/Fonts', path.join(home, 'Library/Fonts'), '/System/Library/AssetsV2', path.join(home, 'Library/Application Support/Adobe/CoreSync/plugins/livetype/.r')];
  const ORDER = { 1: 100, 2: 200, 3: 300, 4: 400, 5: 500, 6: 600, 7: 700, 8: 800, 9: 900 };

  async function walk(dir, depth, out) {
    let l;
    try { l = await fs.promises.readdir(dir, { withFileTypes: true }); } catch (e) { return; }
    for (const e of l) {
      const f = path.join(dir, e.name);
      if (e.isDirectory()) { if (depth && (!/AssetsV2$/.test(dir) || /_Font\d*$/.test(e.name))) await walk(f, depth - 1, out); }
      else if (/\.(ttf|otf|ttc|otc)$/i.test(e.name) || /livetype/.test(dir)) out.push(f);
    }
  }

  function text(b, at, size, wide) {
    if (!wide) return b.toString('latin1', at, at + size);
    let s = '';
    for (let i = at; i + 1 < at + size; i += 2) s += String.fromCharCode(b.readUInt16BE(i));
    return s;
  }

  function names(b) {
    const n = b.readUInt16BE(2), base = b.readUInt16BE(4), best = {}, rank = {};
    for (let i = 0; i < n; i++) {
      const p = 6 + i * 12, plat = b.readUInt16BE(p), lang = b.readUInt16BE(p + 4), id = b.readUInt16BE(p + 6), size = b.readUInt16BE(p + 8), at = base + b.readUInt16BE(p + 10);
      if (![1, 2, 6, 16, 17].includes(id) || at + size > b.length) continue;
      const r = plat === 3 ? (lang === 0x409 ? 4 : 1) : plat === 0 ? 2 : lang === 0 ? 3 : 0;
      if (rank[id] === undefined || r > rank[id]) { rank[id] = r; best[id] = text(b, at, size, plat !== 1); }
    }
    return best;
  }

  async function face(h, start) {
    const read = async (at, size) => { const b = Buffer.alloc(size), r = await h.read(b, 0, size, at); return b.slice(0, r.bytesRead); };
    const head = await read(start, 12), n = head.readUInt16BE(4), dir = await read(start + 12, n * 16), t = {};
    for (let i = 0; i < n; i++) t[dir.toString('latin1', i * 16, i * 16 + 4)] = [dir.readUInt32BE(i * 16 + 8), dir.readUInt32BE(i * 16 + 12)];
    if (!t.name) return null;
    const m = names(await read(t.name[0], Math.min(t.name[1], 1 << 20))), o = t['OS/2'] ? await read(t['OS/2'][0], 64) : null;
    const family = (m[16] || m[1] || '').trim(), style = (m[17] || m[2] || 'Regular').trim(), ps = (m[6] || '').trim();
    if (!family || !ps || family[0] === '.' || ps[0] === '.') return null;
    let weight = o && o.length > 5 ? o.readUInt16BE(4) : 400;
    if (weight < 10) weight = ORDER[weight] || 400;
    return { family, style, ps, weight, italic: !!(o && o.length > 63 && o.readUInt16BE(62) & 1) || /italic|oblique/i.test(style) };
  }

  async function open(f) {
    const h = await fs.promises.open(f, 'r'), out = [];
    try {
      const b = Buffer.alloc(12);
      await h.read(b, 0, 12, 0);
      const tag = b.toString('latin1', 0, 4);
      if (tag === 'ttcf') {
        const n = Math.min(b.readUInt32BE(8), 64), l = Buffer.alloc(n * 4);
        await h.read(l, 0, n * 4, 12);
        for (let i = 0; i < n; i++) out.push(await face(h, l.readUInt32BE(i * 4)));
      } else if (tag === 'OTTO' || tag === 'true' || b.readUInt32BE(0) === 0x10000) out.push(await face(h, 0));
    } catch (e) {} finally { await h.close(); }
    return out.filter(Boolean);
  }

  let known = null;
  function list() {
    if (!known) known = (async () => {
      const files = [], seen = new Map();
      for (const d of FOLDERS) await walk(d, 4, files);
      const work = async () => { while (files.length) { try { for (const q of await open(files.pop())) if (!seen.has(q.ps)) seen.set(q.ps, q); } catch (e) {} } };
      await Promise.all(Array.from({ length: 12 }, work));
      const m = new Map();
      for (const q of seen.values()) { if (!m.has(q.family)) m.set(q.family, []); m.get(q.family).push(q); }
      return [...m].map(([family, styles]) => ({ family, styles: styles.sort((a, b) => a.weight - b.weight || a.italic - b.italic || a.style.localeCompare(b.style)) })).sort((a, b) => a.family.localeCompare(b.family));
    })();
    return known;
  }

  const faces = new Map();
  function css(ps, ready) {
    const name = 'orsted ' + ps;
    if (!faces.has(ps)) {
      faces.set(ps, false);
      const f = new FontFace(name, `local("${ps.replace(/["\\]/g, '')}")`);
      f.load().then(() => { document.fonts.add(f); faces.set(ps, true); ready(); }).catch(() => { faces.set(ps, null); ready(); });
    }
    return `"${name}", Arial, sans-serif`;
  }

  return { list, css, usable: ps => faces.get(ps) !== null };
})();
