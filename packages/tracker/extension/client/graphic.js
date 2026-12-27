const Graphic = (() => {
  const TICKS = 254016000000, IN = 914450328792000, HASH = '00000000-0000-0000-0000-000000000001';

  const TABLE = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
  const crc = b => { let c = 0xffffffff; for (let i = 0; i < b.length; i++) c = TABLE[(c ^ b[i]) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };

  function zip(files) {
    const parts = [], central = [];
    let at = 0;
    for (const [name, data] of files) {
      const n = Buffer.from(name, 'utf8'), body = Buffer.isBuffer(data) ? data : Buffer.from(data, 'utf8'), sum = crc(body);
      const h = Buffer.alloc(30);
      h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(20, 4); h.writeUInt16LE(0x800, 6); h.writeUInt16LE(0x21, 12);
      h.writeUInt32LE(sum, 14); h.writeUInt32LE(body.length, 18); h.writeUInt32LE(body.length, 22); h.writeUInt16LE(n.length, 26);
      const c = Buffer.alloc(46);
      c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); c.writeUInt16LE(20, 6); c.writeUInt16LE(0x800, 8); c.writeUInt16LE(0x21, 14);
      c.writeUInt32LE(sum, 16); c.writeUInt32LE(body.length, 20); c.writeUInt32LE(body.length, 24); c.writeUInt16LE(n.length, 28); c.writeUInt32LE(at, 42);
      parts.push(h, n, body); central.push(c, n);
      at += 30 + n.length + body.length;
    }
    const dir = Buffer.concat(central), end = Buffer.alloc(22);
    end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10); end.writeUInt32LE(dir.length, 12); end.writeUInt32LE(at, 16);
    return Buffer.concat([...parts, dir, end]);
  }

  const uuid = () => { const b = require('crypto').randomBytes(16); b[6] = b[6] & 15 | 64; b[8] = b[8] & 63 | 128; const h = b.toString('hex'); return [h.slice(0, 8), h.slice(8, 12), h.slice(12, 16), h.slice(16, 20), h.slice(20)].join('-'); };
  const escape = s => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const color = c => parseInt(c.replace('#', ''), 16);
  const lines = s => s.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0009\u000b-\u001f]/g, '');

  function source(o) {
    const v = x => ({ mParamValues: [[0, x]] });
    return {
      mTextParam: {
        mAlignment: { left: 0, right: 1, center: 2 }[o.align], mDefaultRun: [], mHeight: 0, mHindiDigits: false, mIndic: false, mIsVerticalText: false, mLeading: 0, mLigatures: false, mRTL: false,
        mShadowAngle: 135, mShadowBlur: 0, mShadowColor: 0, mShadowOffset: 10, mShadowOpacity: 100, mShadowSize: 0, mShadowVisible: false,
        mStyleSheet: {
          mBaselineOption: v(0), mBaselineShift: v(0), mCapsOption: v(0), mFauxBold: v(false), mFauxItalic: v(false), mFillColor: v(color(o.color)), mFillOverStroke: v(true), mFillVisible: v(true),
          mFontName: v(o.font), mFontSize: v(o.size), mKerning: v(0), mStrokeColor: v(color(o.stroke)), mStrokeVisible: v(o.strokeWidth > 0), mStrokeWidth: v(o.strokeWidth || 0),
          mText: lines(o.text).replace(/\n/g, '\r'), mTracking: v(0), mTsumi: v(0),
        },
        mTabWidth: 400, mWidth: 0,
      },
      mVersion: 1,
    };
  }

  function encode(o) {
    const body = Buffer.from(JSON.stringify(source(o)), 'utf16le'), head = Buffer.alloc(8);
    head.writeUInt32LE(body.length, 0);
    return Buffer.concat([head, body]).toString('base64');
  }

  function definition(id, sequence, name, o) {
    const s = str => ({ strDB: [{ localeString: 'en_US', str }] }), none = { scale: 1, value: 0 };
    return {
      aelibCompliantVersion: '0', apiVersion: '1.4', authorApp: 'ppro', authorID: '', capsuleID: id, capsuleName: name, capsuleNameLocalized: s(name), capsuleTags: [], clientControls: [], description: '',
      internalEffectsOnlyVersion: '201810', mobileCompatibilityVersion: '201810', platformSupport: [], responsiveDesignVersion: '0', typekitOnlyVersion: '', usedCompRenderers: [], usedEffects: [], usedFileTypes: [],
      usedFontsLocalized: { en_US: [o.font] },
      sourceInfoLocalized: { en_US: {
        alphachanneltype: 1, alphamattecolorb: 0, alphamattecolorg: 0, alphamattecolorr: 0,
        anywhereassetrequestinfo: { mAssetInfo: { mAssetIdentifier: '', mProductionIdentifier: '', mProductionRevision: '' }, mServerConnectInfo: { mAuthToken: '', mEARPort: '', mUserName: '' } },
        appspecificsourceinfo: '', audiochannellayout: [], audiosamplerate: { ticksperframe: 9223372036854775807 }, capsuleparams: { capParams: [] },
        colorSpace: { baseColorProfile: { colorProfileName: 'BT.709 RGB Full' }, baseProfileType: 1 }, currenttime: none, duration: { scale: 60000, value: Math.max(1, Math.floor(o.frames * o.tb / TICKS * 60000)) }, fieldtype: 0, framerate: { ticksperframe: o.tb },
        framesize: { size: { x: o.w, y: o.h }, topleft: { x: 0, y: 0 } }, hasFrozenUnstretchableRegions: false, hasaudio: false, hasvideo: true, id: sequence, initialcontentstate: '00000000-0000-0000-0000-000000000000',
        inpoint: { scale: 1, value: -400000 }, isdropframe: false, ismedia: false, isxmpwritable: false, mediaproducerdescription: '', name: '', nativefieldtype: 4, outpoint: { scale: 1, value: -400000 }, parentprojectfile: '',
        pixelaspectratio: { denominator: 1, numerator: 1 }, pixelformatlist: [], starttime: none, supportsvideorenderingsessions: false, workinpoint: none, workoutpoint: none,
      } },
    };
  }

  function build(template, o) {
    const id = uuid(), sequence = uuid(), ids = {}, name = lines(o.text).split('\n').map(s => s.trim()).filter(Boolean)[0] || 'Text', short = name.length > 40 ? name.slice(0, 39) + '…' : name;
    const map = { HASH, TEXT: encode(o), TX: String(o.x), TY: String(o.y), W: String(o.w), H: String(o.h), TB: String(o.tb), NAME: escape(short), CAPSULE: id, SEQUENCE: sequence, END: String(o.frames * o.tb), OUT: String(IN + o.frames * o.tb) };
    const xml = template.replace(/\{\{(\w+)\}\}/g, (all, k) => k in map ? map[k] : ids[k] || (ids[k] = uuid()));
    return zip([['definition.json', JSON.stringify(definition(id, sequence, short, o)).replace(/9223372036854776000/g, '9223372036854775807')], ['project.prgraphic', zip([['Text.prproj', xml]])], ['thumb.png', o.thumb || Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64')]]);
  }

  return { build, zip, source, TICKS };
})();
if (typeof window === 'undefined' && typeof module !== 'undefined') module.exports = Graphic;
