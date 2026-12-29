var ORSTED_CV = (function () {
    var API = 1;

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
        var l = s.getSelection(), o = [], i;
        for (i = 0; l && i < l.length; i++) if (l[i] && String(l[i].mediaType) === "Video" && l[i].components) o.push(l[i]);
        return o;
    }

    function track(s, c) {
        var i, j, t;
        for (i = 0; i < s.videoTracks.numTracks; i++) {
            t = s.videoTracks[i];
            for (j = 0; j < t.clips.numItems; j++) if (t.clips[j].nodeId === c.nodeId) return { at: i, locked: !!(t.isLocked && t.isLocked()) };
        }
        return { at: -1, locked: false };
    }

    function pace(c) {
        var speed = 1, back = false;
        try { speed = Number(c.getSpeed()); } catch (e) {}
        try { back = !!c.isSpeedReversed(); } catch (e2) {}
        var lasts = num(c.end) - num(c.start), used = num(c.outPoint) - num(c.inPoint);
        return { speed: speed, back: back, even: Math.abs(speed - 1) < 1e-6 && !back && Math.abs(lasts - used) < 2000 };
    }

    function animated(p) { try { return p.areKeyframesSupported() && p.isTimeVarying(); } catch (e) { return false; } }

    function usable(v) {
        if (typeof v === "number") return isFinite(v) && Math.abs(v) < 1e9;
        return pair(v) && typeof v[0] === "number" && isFinite(v[0]) && isFinite(v[1]);
    }

    function around(ks, at, half) {
        var lo = 0, hi = ks.length, m;
        while (lo < hi) { m = (lo + hi) >> 1; if (num(ks[m]) < at - half) lo = m + 1; else hi = m; }
        var on = lo < ks.length && num(ks[lo]) <= at + half ? lo : -1;
        return { a: lo - 1, on: on, b: on < 0 ? lo : on + 1 };
    }

    function entry(p, k) { return { t: String(k.ticks), v: plain(p.getValueAtKey(k)) }; }

    function context(a) {
        var s = sequence(), l = chosen(s), z = s.getPlayerPosition(), o = { api: API, version: String(app.version), project: project(), seq: { id: String(s.sequenceID), tb: String(s.timebase), w: Number(s.frameSizeHorizontal), h: Number(s.frameSizeVertical) }, at: String(z.ticks), count: l.length, clip: null, props: [] };
        if (l.length !== 1) return o;
        var c = l[0], f = pace(c), r = track(s, c), tb = Number(s.timebase), i, j, k, q;
        var here = num(z) - num(c.start) + num(c.inPoint);
        o.clip = { id: String(c.nodeId), name: String(c.name), start: String(c.start.ticks), end: String(c.end.ticks), inPoint: String(c.inPoint.ticks), outPoint: String(c.outPoint.ticks), track: r.at, locked: r.locked, even: f.even, speed: f.speed, back: f.back, inside: num(z) >= num(c.start) && num(z) < num(c.end), here: here };
        if (r.locked || !f.even || !o.clip.inside) return o;
        var seen = {}, total = {}, ask = a.runs || [];
        for (i = 0; i < c.components.numItems; i++) { k = "k" + c.components[i].matchName; total[k] = (total[k] || 0) + 1; }
        for (i = 0; i < c.components.numItems; i++) {
            var m = c.components[i], name = String(m.matchName);
            k = "k" + name;
            var n = seen[k] || 0;
            seen[k] = n + 1;
            for (j = 0; j < m.properties.numItems; j++) {
                var p = m.properties[j];
                if (!p || !animated(p)) continue;
                var ks = p.getKeys();
                if (!ks || ks.length < 2) continue;
                var v = p.getValueAtKey(ks[0]);
                if (!usable(v)) continue;
                var w = around(ks, here, tb / 2), e = { m: name, n: n, of: total[k], i: j, label: String(p.displayName || ""), effect: String(m.displayName || ""), two: pair(v), keys: ks.length };
                if (w.a >= 0) e.a = entry(p, ks[w.a]);
                if (w.b < ks.length) e.b = entry(p, ks[w.b]);
                if (w.on >= 0) e.on = entry(p, ks[w.on]);
                if (e.a && e.b) {
                    e.times = [];
                    e.samples = [];
                    var x = num(ks[w.a]), y = num(ks[w.b]);
                    for (q = 1; q < 12; q++) { var u = Math.round(x + (y - x) * q / 12); e.times.push(String(u)); e.samples.push(plain(p.getValueAtTime(T(u)))); }
                }
                for (q = 0; q < ask.length; q++) if (ask[q].m === name && ask[q].n === n && ask[q].i === j) {
                    var from = Number(ask[q].from), to = Number(ask[q].to), first = 0, last, run = [];
                    while (first < ks.length && num(ks[first]) < from) first++;
                    last = first;
                    while (last < ks.length && num(ks[last]) <= to) last++;
                    for (var d = Math.max(0, first - 1); d <= last && d < ks.length; d++) run.push(entry(p, ks[d]));
                    if (!e.runs) e.runs = [];
                    e.runs.push({ id: ask[q].id, keys: run, open: first === 0, end: last >= ks.length });
                }
                o.props.push(e);
            }
        }
        return o;
    }

    function property(c, q) {
        var i, n = 0;
        for (i = 0; i < c.components.numItems; i++) {
            var m = c.components[i];
            if (String(m.matchName) !== q.m) continue;
            if (n++ === q.n) { var p = m.properties[q.i]; if (!p || !animated(p)) stop("CHANGED"); return p; }
        }
        stop("CHANGED");
    }

    function inside(p, a, b) {
        var ks = p.getKeys(), x = Number(a), y = Number(b), o = [], i, t;
        for (i = 0; i < ks.length; i++) { t = num(ks[i]); if (t > x && t < y) o.push(entry(p, ks[i])); }
        return o;
    }

    function matches(l, want) {
        if (l.length !== want.length) return false;
        for (var i = 0; i < l.length; i++) if (l[i].t !== String(want[i][0]) || !near(l[i].v, want[i][1])) return false;
        return true;
    }

    function outer(p, a, b) {
        var ks = p.getKeys(), i, x = -1, y = -1, o = [], q, u, v;
        for (i = 0; i < ks.length; i++) { if (String(ks[i].ticks) === String(a)) x = i; if (String(ks[i].ticks) === String(b)) y = i; }
        if (x < 0 || y < 0) stop("CHANGED");
        if (x > 0) { u = num(ks[x - 1]); v = num(ks[x]); for (q = 0; q < 16; q++) o.push([Math.round(u + (v - u) * q / 16), 0]); }
        if (y + 1 < ks.length) { u = num(ks[y]); v = num(ks[y + 1]); for (q = 1; q <= 16; q++) o.push([Math.round(u + (v - u) * q / 16), 0]); }
        for (q = 0; q < o.length; q++) o[q][1] = plain(p.getValueAtTime(T(o[q][0])));
        return { samples: o, count: ks.length - (y - x - 1) };
    }

    function distance(q, a, b) {
        if (!(a instanceof Array)) return Math.abs(a - b);
        var x = (a[0] - b[0]) * q.w, y = (a[1] - b[1]) * q.h;
        return Math.sqrt(x * x + y * y);
    }

    function put(p, l) {
        var have = {}, ks = p.getKeys(), i, t, done = 0;
        for (i = 0; i < ks.length; i++) have["t" + ks[i].ticks] = true;
        for (i = 0; i < l.length; i++) {
            t = T(l[i][0]);
            if (have["t" + l[i][0]]) { if (near(plain(p.getValueAtKey(t)), l[i][1])) continue; p.setValueAtKey(t, l[i][1], false); done++; continue; }
            p.addKey(t);
            p.setValueAtKey(t, l[i][1], false);
            p.setInterpolationTypeAtKey(t, 0, false);
            done++;
        }
        return done;
    }

    function drop(p, l) { for (var i = 0; i < l.length; i++) p.removeKey(T(l[i][0])); return l.length; }
    function refresh(p, q) { p.setValueAtKey(T(q.b.t), q.b.v, true); }

    function without(l, m) {
        var h = {}, o = [], i;
        for (i = 0; i < m.length; i++) h["t" + m[i][0]] = true;
        for (i = 0; i < l.length; i++) if (!h["t" + l[i][0]]) o.push(l[i]);
        return o;
    }

    function verify(p, q, ring) {
        var l = inside(p, q.a.t, q.b.t), i, worst = 0, d;
        if (!matches(l, q.put)) stop("VALUES");
        if (!near(plain(p.getValueAtKey(T(q.a.t))), q.a.v) || !near(plain(p.getValueAtKey(T(q.b.t))), q.b.v)) stop("ANCHORS");
        if (p.getKeys().length !== ring.count + q.put.length) stop("OUTSIDE");
        for (i = 0; i < ring.samples.length; i++) if (distance(q, plain(p.getValueAtTime(T(ring.samples[i][0]))), ring.samples[i][1]) > q.quiet) stop("NEIGHBOUR");
        for (i = 0; i < q.check.length; i++) { d = distance(q, plain(p.getValueAtTime(T(q.check[i][0]))), q.check[i][1]); if (d > worst) worst = d; }
        if (worst > q.allow) stop("MOTION", String(worst));
        return { keys: l, worst: worst };
    }

    function write(a) {
        var s = sequence(), o = project(), i, l = chosen(s), c, work = [], out = [], n = 0, why = null, clean = true, r;
        if (o.path !== a.project.path || o.id !== a.project.id || String(s.sequenceID) !== a.seqId || l.length !== 1 || String(l[0].nodeId) !== a.clipId) stop("MOVED");
        c = l[0];
        if (track(s, c).locked) stop("LOCKED");
        if (!pace(c).even) stop("SPEED");
        var here = num(s.getPlayerPosition()) - num(c.start) + num(c.inPoint);
        for (i = 0; i < a.items.length; i++) {
            var q = a.items[i], p = property(c, q);
            if (!a.anywhere && (here <= Number(q.a.t) || here >= Number(q.b.t))) stop("MOVED");
            r = { p: p, q: q, ring: outer(p, q.a.t, q.b.t) };
            if (!matches(inside(p, q.a.t, q.b.t), q.expect) || !near(plain(p.getValueAtKey(T(q.a.t))), q.a.v) || !near(plain(p.getValueAtKey(T(q.b.t))), q.b.v)) stop("CHANGED");
            work.push(r);
        }
        try {
            for (i = 0; i < work.length; i++) {
                r = work[i];
                r.open = true;
                r.count = drop(r.p, without(r.q.expect, r.q.put)) + put(r.p, r.q.put);
                var v = verify(r.p, r.q, r.ring);
                n += r.count;
                out.push({ keys: v.keys, worst: v.worst, changed: r.count });
            }
            for (i = 0; i < work.length; i++) if (work[i].count) refresh(work[i].p, work[i].q);
        } catch (e) { why = e; }
        if (!why) return { ok: true, changed: n, items: out };
        for (i = work.length - 1; i >= 0; i--) {
            r = work[i];
            if (!r.open) continue;
            try {
                drop(r.p, without(r.q.put, r.q.expect));
                put(r.p, r.q.expect);
                refresh(r.p, r.q);
                if (!matches(inside(r.p, r.q.a.t, r.q.b.t), r.q.expect) || r.p.getKeys().length !== r.ring.count + r.q.expect.length) clean = false;
            } catch (e2) { clean = false; }
        }
        return { error: why instanceof Stop ? why.code : "WRITE", detail: why instanceof Stop ? why.detail : String(why.message || why), item: out.length, clean: clean };
    }

    return { api: API, context: guard(context), write: guard(write) };
})();
