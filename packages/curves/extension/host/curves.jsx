var ORSTED_CV = (function () {
    var API = 2;

    function str(v) {
        if (v === null || v === undefined) return "null";
        var t = typeof v, i, a, k;
        if (t === "number") return isFinite(v) ? String(v) : "null";
        if (t === "boolean") return v ? "true" : "false";
        if (t === "string" || v instanceof String) {
            var o = "\"";
            v = String(v);
            for (i = 0; i < v.length; i++) {
                var c = v.charCodeAt(i);
                if (c === 34 || c === 92) o += "\\" + v.charAt(i);
                else if (c < 32 || c > 126) { var h = c.toString(16); while (h.length < 4) h = "0" + h; o += "\\u" + h; }
                else o += v.charAt(i);
            }
            return o + "\"";
        }
        a = [];
        if (v instanceof Array) {
            for (i = 0; i < v.length; i++) a.push(str(v[i]));
            return "[" + a.join(",") + "]";
        }
        for (k in v) if (v.hasOwnProperty(k) && typeof v[k] !== "function") a.push(str(k) + ":" + str(v[k]));
        return "{" + a.join(",") + "}";
    }

    function Stop(code, detail) { this.code = code; this.detail = detail || ""; }
    function stop(code, detail) { throw new Stop(code, detail); }

    function guard(f) {
        return function (a) {
            try {
                if (a && a.payload) { var file = new File(a.payload); file.encoding = "UTF-8"; if (!file.open("r")) stop("PAYLOAD"); var text = file.read(); file.close(); a = eval("(" + text + ")"); }
                return str(f(a || {}));
            } catch (e) { return str(e instanceof Stop ? { error: e.code, detail: e.detail } : { error: "HOST", detail: String(e.message || e), line: e.line }); }
        };
    }

    function T(t) { var o = new Time(); o.ticks = String(t); return o; }
    function num(t) { return Number(t.ticks); }
    function pair(v) { return typeof v === "object" && v !== null && v.length === 2; }
    function plain(v) { return pair(v) ? [Number(v[0]), Number(v[1])] : Number(v); }
    function near(a, b) {
        if (a instanceof Array) return Math.abs(a[0] - b[0]) < 3e-6 && Math.abs(a[1] - b[1]) < 3e-6;
        return Math.abs(a - b) <= Math.max(2e-4, Math.abs(b) * 3e-6);
    }

    function sequence() {
        if (!app.project) stop("NO_PROJECT");
        var s = app.project.activeSequence;
        if (!s) stop("NO_SEQUENCE");
        return s;
    }

    function project() { var id = ""; try { id = String(app.project.documentID || ""); } catch (e) {} return { id: id, path: String(app.project.path || "") }; }

    function chosen(s) {
        var l = s.getSelection(), o = [], i, c;
        for (i = 0; l && i < l.length && o.length < 2; i++) { c = l[i]; if (c && String(c.mediaType) === "Video" && c.components) o.push(c); }
        return o;
    }

    function basics(c) { return { id: String(c.nodeId), start: String(c.start.ticks), end: String(c.end.ticks), inPoint: String(c.inPoint.ticks), outPoint: String(c.outPoint.ticks) }; }

    function track(s, b) {
        var l = s.videoTracks, n = l.numTracks, i, j, t, k, size, lo, hi, m, at = Number(b.start);
        function found() { return { at: i, locked: !!(t.isLocked && t.isLocked()) }; }
        for (i = 0; i < n; i++) {
            t = l[i]; k = t.clips; lo = 0; size = hi = k.numItems;
            while (lo < hi) { m = (lo + hi) >> 1; if (num(k[m].start) < at) lo = m + 1; else hi = m; }
            if (lo < size && String(k[lo].nodeId) === b.id) return found();
        }
        for (i = 0; i < n; i++) {
            t = l[i]; k = t.clips; size = k.numItems;
            for (j = 0; j < size; j++) if (String(k[j].nodeId) === b.id) return found();
        }
        return { at: -1, locked: false };
    }

    function pace(c, b) {
        var speed = 1, back = false;
        try { speed = Number(c.getSpeed()); } catch (e) {}
        try { back = !!c.isSpeedReversed(); } catch (e2) {}
        var lasts = Number(b.end) - Number(b.start), used = Number(b.outPoint) - Number(b.inPoint);
        return { speed: speed, back: back, even: Math.abs(speed - 1) < 1e-6 && !back && Math.abs(lasts - used) < 2000 };
    }

    function animated(p) { try { return p.isTimeVarying() && p.areKeyframesSupported(); } catch (e) { return false; } }

    function usable(v) {
        if (typeof v === "number") return isFinite(v) && Math.abs(v) < 1e9;
        return pair(v) && typeof v[0] === "number" && isFinite(v[0]) && isFinite(v[1]);
    }

    function reader(p) {
        var ks = p.getKeys() || [], times = [], n = ks.length;
        function at(i) { if (times[i] === undefined) times[i] = String(ks[i].ticks); return times[i]; }
        function first(t) { var lo = 0, hi = n, m; while (lo < hi) { m = (lo + hi) >> 1; if (Number(at(m)) < t) lo = m + 1; else hi = m; } return lo; }
        function index(t) { var i = first(Number(t)); return i < n && at(i) === String(t) ? i : -1; }
        function entry(i) { return { t: at(i), v: plain(p.getValueAtKey(ks[i])) }; }
        return { keys: ks, count: n, at: at, first: first, index: index, entry: entry };
    }

    function around(r, at, half) {
        var lo = r.first(at - half), on = lo < r.count && Number(r.at(lo)) <= at + half ? lo : -1;
        return { a: lo - 1, on: on, b: on < 0 ? lo : on + 1 };
    }

    function untouched(r, q) {
        var i, x, k;
        if (q.total !== r.count) return false;
        x = r.index(q.a.t);
        if (x < 0 || x + q.size + 1 >= r.count || r.at(x + q.size + 1) !== q.b.t) return false;
        if (!near(r.entry(x).v, q.a.v) || !near(r.entry(x + q.size + 1).v, q.b.v)) return false;
        for (i = 0; i < q.probe.length; i++) { k = q.probe[i]; if (r.at(x + 1 + k[0]) !== k[1] || !near(r.entry(x + 1 + k[0]).v, k[2])) return false; }
        return true;
    }

    function context(a) {
        var s = sequence(), l = chosen(s), z = String(s.getPlayerPosition().ticks), base = String(s.timebase), o = { api: API, version: String(app.version), project: project(), seq: { id: String(s.sequenceID), tb: base, w: Number(s.frameSizeHorizontal), h: Number(s.frameSizeVertical) }, at: z, count: l.length, clip: null, props: [] };
        if (l.length !== 1) return o;
        var c = l[0], g = basics(c), f = pace(c, g), r = track(s, g), tb = Number(base), now = Number(z), i, j, q, k;
        var here = now - Number(g.start) + Number(g.inPoint);
        o.clip = { id: g.id, name: String(c.name), start: g.start, end: g.end, inPoint: g.inPoint, outPoint: g.outPoint, track: r.at, locked: r.locked, even: f.even, speed: f.speed, back: f.back, inside: now >= Number(g.start) && now < Number(g.end), here: here };
        if (r.locked || !f.even || !o.clip.inside) return o;
        var ask = a.runs && (!a.only || (a.only.seq === o.seq.id && a.only.clip === g.id)) ? a.runs : null;
        o.asked = !!ask;
        ask = ask || [];
        var parts = c.components, size = parts.numItems, all = [], seen = {}, total = {};
        for (i = 0; i < size; i++) { all.push(parts[i]); all[i] = { m: all[i], name: String(all[i].matchName) }; k = "k" + all[i].name; total[k] = (total[k] || 0) + 1; }
        for (i = 0; i < size; i++) {
            var m = all[i].m, name = all[i].name, props = m.properties, many = props.numItems;
            k = "k" + name;
            var n = seen[k] || 0;
            seen[k] = n + 1;
            for (j = 0; j < many; j++) {
                var p = props[j];
                if (!p || !animated(p)) continue;
                var e = follow(p, { m: name, n: n, of: total[k], i: j }, ask, here, tb);
                if (!e) continue;
                e.label = String(p.displayName || "");
                e.effect = String(m.displayName || "");
                o.props.push(e);
            }
        }
        return o;
    }

    function follow(p, e, ask, here, tb) {
        var r = reader(p), v, w, q, d, u, calm = false;
        if (r.count < 2) return null;
        v = p.getValueAtKey(r.keys[0]);
        if (!usable(v)) return null;
        e.two = pair(v);
        e.keys = r.count;
        for (q = 0; q < ask.length; q++) {
            d = ask[q];
            if (d.m !== e.m || d.n !== e.n || d.i !== e.i) continue;
            if (!e.runs) e.runs = [];
            if (d.probe && untouched(r, d)) {
                e.runs.push({ id: d.id, untouched: true });
                if (here > Number(d.a.t) && here < Number(d.b.t)) calm = true;
                continue;
            }
            var first = r.first(Number(d.from)), last = first, to = Number(d.to), run = [];
            while (last < r.count && Number(r.at(last)) <= to) last++;
            for (u = Math.max(0, first - 1); u <= last && u < r.count; u++) run.push(r.entry(u));
            e.runs.push({ id: d.id, keys: run, open: first === 0, end: last >= r.count });
        }
        if (calm) return e;
        w = around(r, here, tb / 2);
        if (w.a >= 0) e.a = r.entry(w.a);
        if (w.b < r.count) e.b = r.entry(w.b);
        if (w.on >= 0) e.on = r.entry(w.on);
        if (e.a && e.b) {
            e.times = [];
            e.samples = [];
            var x = Number(e.a.t), y = Number(e.b.t);
            for (q = 1; q < 12; q++) { u = Math.round(x + (y - x) * q / 12); e.times.push(String(u)); e.samples.push(plain(p.getValueAtTime(T(u)))); }
        }
        return e;
    }

    function property(c, q) {
        var l = c.components, size = l.numItems, i, n = 0, m, p;
        for (i = 0; i < size; i++) {
            m = l[i];
            if (String(m.matchName) !== q.m) continue;
            if (n++ === q.n) { p = m.properties[q.i]; if (!p || !animated(p)) stop("CHANGED"); return p; }
        }
        stop("CHANGED");
    }

    function between(p, a, b) {
        var r = reader(p), x = r.index(a), y = r.index(b), i;
        if (x < 0 || y < 0) stop("CHANGED");
        r.x = x; r.y = y; r.a = r.entry(x).v; r.b = r.entry(y).v; r.inner = []; r.known = {};
        for (i = x + 1; i < y; i++) { r.inner.push(r.entry(i)); r.known["t" + r.at(i)] = { key: r.keys[i], v: r.inner[r.inner.length - 1].v }; }
        return r;
    }

    function matches(l, want) {
        if (l.length !== want.length) return false;
        for (var i = 0; i < l.length; i++) if (l[i].t !== String(want[i][0]) || !near(l[i].v, want[i][1])) return false;
        return true;
    }

    function outer(p, r) {
        var x = r.x, y = r.y, o = [], q, u, v;
        if (x > 0) { u = Number(r.at(x - 1)); v = Number(r.at(x)); for (q = 0; q < 16; q++) o.push([Math.round(u + (v - u) * q / 16), 0]); }
        if (y + 1 < r.count) { u = Number(r.at(y)); v = Number(r.at(y + 1)); for (q = 1; q <= 16; q++) o.push([Math.round(u + (v - u) * q / 16), 0]); }
        for (q = 0; q < o.length; q++) o[q][1] = plain(p.getValueAtTime(T(o[q][0])));
        return { samples: o, count: r.count - (y - x - 1) };
    }

    function distance(q, a, b) {
        if (!(a instanceof Array)) return Math.abs(a - b);
        var x = (a[0] - b[0]) * q.w, y = (a[1] - b[1]) * q.h;
        return Math.sqrt(x * x + y * y);
    }

    function put(p, l, known) {
        var i, k, t, done = 0;
        for (i = 0; i < l.length; i++) {
            k = known["t" + l[i][0]];
            if (k) { if (near(k.v, l[i][1])) continue; p.setValueAtKey(k.key, l[i][1], false); done++; continue; }
            t = T(l[i][0]);
            p.addKey(t);
            p.setValueAtKey(t, l[i][1], false);
            p.setInterpolationTypeAtKey(t, 0, false);
            done++;
        }
        return done;
    }

    function drop(p, l, known) { for (var i = 0; i < l.length; i++) { var k = known && known["t" + l[i][0]]; p.removeKey(k ? k.key : T(l[i][0])); } return l.length; }

    function present(p) {
        var r = reader(p), o = {}, i;
        for (i = 0; i < r.count; i++) o["t" + r.at(i)] = { key: r.keys[i], v: plain(p.getValueAtKey(r.keys[i])) };
        return o;
    }

    function refresh(p, q) { p.setValueAtKey(T(q.b.t), q.b.v, true); }

    function without(l, m) {
        var h = {}, o = [], i;
        for (i = 0; i < m.length; i++) h["t" + m[i][0]] = true;
        for (i = 0; i < l.length; i++) if (!h["t" + l[i][0]]) o.push(l[i]);
        return o;
    }

    function verify(p, q, ring) {
        var r = between(p, q.a.t, q.b.t), set = {}, i, worst = 0, d;
        if (!matches(r.inner, q.put)) stop("VALUES");
        if (!near(r.a, q.a.v) || !near(r.b, q.b.v)) stop("ANCHORS");
        if (r.count !== ring.count + q.put.length) stop("OUTSIDE");
        for (i = 0; i < ring.samples.length; i++) if (distance(q, plain(p.getValueAtTime(T(ring.samples[i][0]))), ring.samples[i][1]) > q.quiet) stop("NEIGHBOUR");
        for (i = 0; i < r.inner.length; i++) set["t" + r.inner[i].t] = r.inner[i].v;
        for (i = 0; i < q.check.length; i++) { d = set["t" + q.check[i][0]]; d = distance(q, d === undefined ? plain(p.getValueAtTime(T(q.check[i][0]))) : d, q.check[i][1]); if (d > worst) worst = d; }
        if (worst > q.allow) stop("MOTION", String(worst));
        return { keys: r.inner, worst: worst, total: r.count };
    }

    function write(a) {
        if (a.until && new Date().getTime() > a.until) stop("WAIT");
        var s = sequence(), o = project(), i, l = chosen(s), c, g, work = [], out = [], n = 0, why = null, clean = true, r;
        if (o.path !== a.project.path || o.id !== a.project.id || String(s.sequenceID) !== a.seqId || l.length !== 1) stop("MOVED");
        c = l[0];
        g = basics(c);
        if (g.id !== a.clipId) stop("MOVED");
        if (track(s, g).locked) stop("LOCKED");
        if (!pace(c, g).even) stop("SPEED");
        var here = num(s.getPlayerPosition()) - Number(g.start) + Number(g.inPoint);
        for (i = 0; i < a.items.length; i++) {
            var q = a.items[i], p = property(c, q), was;
            if (!a.anywhere && (here <= Number(q.a.t) || here >= Number(q.b.t))) stop("MOVED");
            was = between(p, q.a.t, q.b.t);
            if (!matches(was.inner, q.expect) || !near(was.a, q.a.v) || !near(was.b, q.b.v)) stop("CHANGED");
            work.push({ p: p, q: q, known: was.known, ring: outer(p, was) });
        }
        try {
            for (i = 0; i < work.length; i++) {
                r = work[i];
                r.open = true;
                r.count = drop(r.p, without(r.q.expect, r.q.put), r.known) + put(r.p, r.q.put, r.known);
                var v = verify(r.p, r.q, r.ring);
                n += r.count;
                out.push({ keys: v.keys, worst: v.worst, changed: r.count, total: v.total });
            }
            for (i = 0; i < work.length; i++) if (work[i].count) refresh(work[i].p, work[i].q);
        } catch (e) { why = e; }
        if (!why) return { ok: true, changed: n, items: out };
        for (i = work.length - 1; i >= 0; i--) {
            r = work[i];
            if (!r.open) continue;
            try {
                drop(r.p, without(r.q.put, r.q.expect));
                put(r.p, r.q.expect, present(r.p));
                refresh(r.p, r.q);
                var back = between(r.p, r.q.a.t, r.q.b.t);
                if (!matches(back.inner, r.q.expect) || back.count !== r.ring.count + r.q.expect.length) clean = false;
            } catch (e2) { clean = false; }
        }
        return { error: why instanceof Stop ? why.code : "WRITE", detail: why instanceof Stop ? why.detail : String(why.message || why), item: out.length, clean: clean };
    }

    return { api: API, context: guard(context), write: guard(write) };
})();
