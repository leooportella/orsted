var ORSTED_QS = (function () {
    function stack() { if (!$.global.ORSTED_QS_UNDO) $.global.ORSTED_QS_UNDO = []; return $.global.ORSTED_QS_UNDO; }
    function remember(h) { var s = stack(); s.push(h); if (s.length > 30) s.shift(); }
    function forget(h) { var s = stack(); for (var i = s.length - 1; i >= 0; i--) if (s[i] === h) s.splice(i, 1); }

    function reverted(h, s) {
        var gone = 0, back = 0, i, f;
        if (h.kind === "transition") {
            for (i = 0; i < h.marks.length; i++) { f = locate(s, h.marks[i][0]); if (!f || f.tr.transitions.numItems <= h.marks[i][1]) back++; }
            return back === h.marks.length;
        }
        for (i = 0; i < h.clips.length; i++) {
            f = locate(s, h.clips[i].id);
            if (!f) gone++;
            else if (h.clips[i].before !== h.clips[i].after && matchNames(f.c).join("|") === h.clips[i].before) back++;
        }
        return gone + back === h.clips.length;
    }

    function last() {
        var l = stack(), p = app.project ? app.project.path : "", s = app.project ? app.project.activeSequence : null;
        for (var i = l.length - 1; i >= 0; i--) {
            if (l[i].project !== p) continue;
            if (!s || s.sequenceID !== l[i].seqId || !reverted(l[i], s)) return l[i];
            l.splice(i, 1);
        }
        return null;
    }

    function str(v) {
        if (v === null || v === undefined) return "null";
        var t = typeof v, i, a;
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
        if (v instanceof Array) {
            a = [];
            for (i = 0; i < v.length; i++) a.push(str(v[i]));
            return "[" + a.join(",") + "]";
        }
        a = [];
        for (var k in v) if (v.hasOwnProperty(k) && typeof v[k] !== "function") a.push(str(k) + ":" + str(v[k]));
        return "{" + a.join(",") + "}";
    }

    function guard(f) {
        return function (arg) {
            try {
                if (arg && arg.payload) {
                    var file = new File(arg.payload);
                    file.encoding = "UTF-8";
                    if (!file.open("r")) fail("Could not read the request.");
                    var text = file.read();
                    file.close();
                    arg = eval("(" + text + ")");
                }
                return str(f(arg));
            }
            catch (e) { return str({ error: why(e), line: e.line }); }
        };
    }

    function why(e) {
        var m = String(e.message || e);
        if (/is not a function|is undefined|undefined is not|does not have a (property|method)/i.test(m)) return "Premiere Pro " + app.version + " does not offer what this needs. (" + m + ")";
        return m;
    }

    function fail(m) { throw new Error(m); }
    function ticks(t) { return Number(t.ticks); }
    function T(n) { var t = new Time(); t.ticks = String(Math.round(n)); return t; }
    function depth() { return Number(qe.project.undoStackIndex()); }

    function seq() {
        if (!app.project || !app.project.path) fail("Open a project first.");
        var s = app.project.activeSequence;
        if (!s) fail("Open a sequence in the timeline first.");
        return s;
    }

    function list(v) { var o = []; for (var i = 0; i < v.length; i++) o.push(String(v[i])); return o; }

    function info() {
        return { version: app.version, build: String(app.build), prefs: String(app.getPProPrefPath), system: String(app.getPProSystemPrefPath), project: app.project ? app.project.path : "" };
    }

    function effects() {
        app.enableQE();
        var p = qe.project;
        if (!p) fail("Open a project first.");
        return {
            video: list(p.getVideoEffectList()), videoIds: list(p.getVideoEffectList(0, true)), audio: list(p.getAudioEffectList()),
            videoTransitions: list(p.getVideoTransitionList()), videoTransitionIds: list(p.getVideoTransitionList(0, true)), audioTransitions: list(p.getAudioTransitionList())
        };
    }

    function plain(m) { return String(m).replace(/^(Internal .*?) (Mono|Stereo|5\.?1)$/i, "$1"); }

    function matchNames(c) { var o = []; for (var i = 0; i < c.components.numItems; i++) o.push(c.components[i].matchName); return o; }

    function channels(c) {
        for (var i = 0; i < c.components.numItems; i++) {
            var m = /^Internal Volume (Mono|Stereo|5\.?1)/i.exec(c.components[i].matchName);
            if (m) {
                if (/mono/i.test(m[1])) return 1;
                return /stereo/i.test(m[1]) ? 2 : 6;
            }
        }
        return 0;
    }

    function locate(s, id) {
        var sets = [s.videoTracks, s.audioTracks];
        for (var k = 0; k < 2; k++) for (var t = 0; t < sets[k].numTracks; t++) {
            var cs = sets[k][t].clips;
            for (var i = 0; i < cs.numItems; i++) if (cs[i].nodeId === id) return { c: cs[i], audio: k === 1, track: t, tr: sets[k][t] };
        }
        return null;
    }

    function locked(f) {
        try { if (f.tr.isLocked && f.tr.isLocked()) return true; } catch (e) {}
        try { app.enableQE(); var q = qe.project.getActiveSequence(); return !!(f.audio ? q.getAudioTrackAt(f.track) : q.getVideoTrackAt(f.track)).isLocked(); } catch (e2) { return false; }
    }

    function selection() {
        var s = seq(), sel = s.getSelection(), out = [], other = 0, tb = Number(s.timebase);
        for (var i = 0; sel && i < sel.length; i++) {
            var x = sel[i], f = x && x.nodeId ? locate(s, x.nodeId) : null;
            if (!f) { other++; continue; }
            var c = f.c, sp = 1;
            try { sp = Number(c.getSpeed()); if (Number(c.isSpeedReversed())) sp = -sp; } catch (e) {}
            out.push({ id: c.nodeId, name: c.name, audio: f.audio, track: f.track, locked: locked(f), start: ticks(c.start), end: ticks(c.end), inPoint: ticks(c.inPoint), tb: tb, speed: sp, channels: f.audio ? channels(c) : 0, parts: matchNames(c) });
        }
        return { project: app.project.path, seqId: s.sequenceID, seqName: s.name, clips: out, other: other };
    }

    function qeItem(f) {
        app.enableQE();
        var q = qe.project.getActiveSequence(), t = f.audio ? q.getAudioTrackAt(f.track) : q.getVideoTrackAt(f.track), want = ticks(f.c.start);
        for (var i = 0; i < t.numItems; i++) {
            var it = t.getItemAt(i);
            if (it && it.type === "Clip" && Math.abs(Number(it.start.ticks) - want) < 1000) return it;
        }
        fail("Premiere did not expose the selected clip.");
    }

    function check(target, s) {
        var f = locate(s, target.id);
        if (!f) fail("The clip is no longer in the timeline.");
        if (ticks(f.c.start) !== target.start || ticks(f.c.end) !== target.end || ticks(f.c.inPoint) !== target.inPoint) fail("The clip was moved or trimmed. Try again.");
        if (locked(f)) fail("The track is locked.");
        return f;
    }

    function added(before, after) {
        if (after.length !== before.length + 1) return -1;
        for (var i = 0; i < before.length; i++) if (before[i] !== after[i]) break;
        for (var j = i; j < before.length; j++) if (before[j] !== after[j + 1]) return -1;
        return i;
    }

    function append(before, after, name) {
        var i = added(before, after);
        if (i < 0) return -1;
        while (i > 0 && after[i - 1] === name && name === after[i]) i--;
        return i;
    }

    function add(f, e, mine) {
        var it = qeItem(f), before = matchNames(f.c), fx = null, at;
        if (f.audio) fx = qe.project.getAudioEffectByName(e.name);
        else {
            if (e.matchName) fx = qe.project.getVideoEffectByName(e.matchName, true);
            if ((!fx || !fx.name) && !e.matchName) fx = qe.project.getVideoEffectByName(e.name);
        }
        if (!fx || !fx.name) fail("\u201c" + (e.name || e.matchName) + "\u201d is not installed in this version of Premiere.");
        if (f.audio) it.addAudioEffect(fx); else it.addVideoEffect(fx);
        var after = matchNames(f.c);
        if (after.length === before.length) fail("Premiere did not add \u201c" + (e.name || e.matchName) + "\u201d.");
        at = append(before, after, e.matchName || "");
        if (at < 0) fail("Premiere changed the effect stack in an unexpected way.");
        for (var z = 0; z < mine.length; z++) if (mine[z] >= at) mine[z]++;
        mine.push(at);
        if (e.matchName && plain(after[at]) !== plain(e.matchName)) fail("Premiere added a different effect than \u201c" + (e.name || e.matchName) + "\u201d.");
        return at;
    }

    function near(a, b) {
        if (a instanceof Array || (typeof a === "object" && a)) return near(a[0], b[0]) && near(a[1], b[1]);
        if (typeof b === "boolean" || typeof a === "boolean") return Boolean(Number(a)) === Boolean(Number(b));
        return Math.abs(Number(a) - Number(b)) <= Math.max(1e-4, Math.abs(Number(b)) * 1e-5);
    }

    function read(p) {
        var r = { v: null, keys: null };
        if (p.isTimeVarying()) {
            var ks = p.getKeys();
            r.keys = [];
            for (var i = 0; ks && i < ks.length; i++) { var q = p.getValueAtKey(ks[i]); r.keys.push([ticks(ks[i]), q instanceof Array || (typeof q === "object" && q) ? [q[0], q[1]] : q]); }
        } else { var v = p.getValue(); r.v = typeof v === "object" && v ? [v[0], v[1]] : v; }
        return r;
    }

    function writeKeys(p, keys) {
        if (p.areKeyframesSupported && !p.areKeyframesSupported()) fail("does not accept keyframes");
        if (p.isTimeVarying()) p.setTimeVarying(false);
        p.setTimeVarying(true);
        var extra = p.getKeys(), i, j, t;
        for (i = 0; i < keys.length; i++) { t = T(keys[i][0]); p.addKey(t); p.setValueAtKey(t, keys[i][1], false); }
        for (i = 0; i < keys.length; i++) p.setInterpolationTypeAtKey(T(keys[i][0]), keys[i].length > 2 ? keys[i][2] : 0, false);
        for (i = 0; extra && i < extra.length; i++) {
            for (j = 0; j < keys.length; j++) if (Math.abs(keys[j][0] - ticks(extra[i])) < 1000) break;
            if (j === keys.length) p.removeKey(extra[i]);
        }
        t = T(keys[keys.length - 1][0]);
        p.setValueAtKey(t, keys[keys.length - 1][1], true);
        var back = p.getKeys();
        if (!back || back.length !== keys.length) fail("kept " + (back ? back.length : 0) + " of " + keys.length + " keyframes");
        for (i = 0; i < keys.length; i++) if (!near(p.getValueAtKey(back[i]), keys[i][1])) fail("read back a different keyframe value");
    }

    function writeParam(p, q) {
        if (q.keys) { writeKeys(p, q.keys); return; }
        if (q.k === "color") {
            var c = p.getColorValue();
            if (p.isTimeVarying()) p.setTimeVarying(false);
            if (c && c[0] === q.v[0] && c[1] === q.v[1] && c[2] === q.v[2] && c[3] === q.v[3]) return;
            p.setColorValue(q.v[0], q.v[1], q.v[2], q.v[3], true);
            c = p.getColorValue();
            for (var i = 1; i < 4; i++) if (Math.abs(c[i] - q.v[i]) > 1) fail("read back a different color");
            return;
        }
        var varying = false;
        try { varying = p.isTimeVarying(); } catch (e) {}
        if (varying) p.setTimeVarying(false);
        if (near(p.getValue(), q.v)) return;
        p.setValue(q.v, true);
        if (!near(p.getValue(), q.v)) fail("read back a different value");
    }

    function snapshot(comp, params) {
        var o = [];
        for (var i = 0; i < params.length; i++) o.push([params[i].i, read(comp.properties[params[i].i])]);
        return o;
    }

    function restore(comp, snap) {
        for (var i = 0; i < snap.length; i++) {
            var p = comp.properties[snap[i][0]], r = snap[i][1];
            if (r.keys) writeKeys(p, r.keys);
            else { if (p.isTimeVarying()) p.setTimeVarying(false); if (!near(p.getValue(), r.v)) p.setValue(r.v, true); }
        }
    }

    function byName(c, m) { for (var i = 0; i < c.components.numItems; i++) if (c.components[i].matchName === m) return c.components[i]; return null; }

    function strip(f, mine) {
        var it = qeItem(f), order = mine.slice(0).sort(function (x, y) { return y - x; });
        for (var i = 0; i < order.length; i++) {
            var want = f.c.components[order[i]], q = it.getComponentAt(order[i]);
            if (!want || !q || String(q.matchName) !== String(want.matchName)) fail("Premiere did not expose the effect to remove.");
            q.remove();
        }
    }

    function one(target, s) {
        var f = check(target, s), before = matchNames(f.c).join("|"), intr = [], mine = [], step = "";
        try {
            for (var i = 0; i < target.effects.length; i++) {
                var e = target.effects[i], comp;
                step = e.name || e.matchName;
                if (e.intrinsic) {
                    comp = byName(f.c, e.matchName);
                    if (!comp) fail("The clip has no \u201c" + step + "\u201d controls.");
                    if (e.params) {
                        if (comp.properties.numItems !== e.size) fail("\u201c" + step + "\u201d has different controls in this version of Premiere.");
                        intr.push([e.matchName, snapshot(comp, e.params)]);
                    }
                } else {
                    comp = f.c.components[add(f, e, mine)];
                }
                if (!e.params) continue;
                if (comp.properties.numItems !== e.size) fail("\u201c" + step + "\u201d has different controls in this version of Premiere.");
                for (var j = 0; j < e.params.length; j++) {
                    var q = e.params[j], p = comp.properties[q.i];
                    try { writeParam(p, q); } catch (x) { fail("\u201c" + step + "\u201d \u2192 " + (p.displayName || "control " + (q.i + 1)) + ": " + (x.message || x)); }
                }
            }
        } catch (err) {
            var clean = true;
            try { strip(f, mine); } catch (y) { clean = false; }
            for (var k = 0; k < intr.length; k++) { try { restore(byName(f.c, intr[k][0]), intr[k][1]); } catch (w) { clean = false; } }
            clean = clean && matchNames(f.c).join("|") === before;
            fail(err.message + (clean ? "" : " The clip could not be fully restored; check it."));
        }
        return { id: target.id, audio: f.audio, before: before, after: matchNames(f.c).join("|"), mine: mine, intrinsic: intr };
    }

    function same(a, s) {
        if (app.project.path !== a.project || s.sequenceID !== a.seqId) fail("The active sequence changed. Try again.");
    }

    function apply(a) {
        app.enableQE();
        var s = seq(), done = [], failed = [];
        same(a, s);
        for (var i = 0; i < a.targets.length; i++) {
            try { done.push(one(a.targets[i], s)); }
            catch (e) { failed.push({ id: a.targets[i].id, name: a.targets[i].name, error: String(e.message || e) }); }
        }
        if (done.length) remember({ kind: "effects", project: a.project, seqId: a.seqId, clips: done, label: a.label });
        return { ok: done.length, failed: failed, undo: done.length ? a.label : null };
    }

    function transition(a) {
        app.enableQE();
        var s = seq(), ok = 0, failed = [], u0 = depth(), marks = [];
        same(a, s);
        var tr;
        if (a.audio) tr = qe.project.getAudioTransitionByName(a.name);
        else if (a.matchName) tr = qe.project.getVideoTransitionByName(a.matchName, true);
        else tr = qe.project.getVideoTransitionByName(a.name);
        if (!tr || !tr.name) fail("\u201c" + a.name + "\u201d is not installed in this version of Premiere.");
        for (var i = 0; i < a.targets.length; i++) {
            var t = a.targets[i];
            try {
                var f = check(t, s), edge = a.atEnd ? t.end : t.start, list = f.tr.transitions, n = list.numItems, half = t.tb / 2;
                for (var k = 0; k < n; k++) if (ticks(list[k].start) <= edge + half && ticks(list[k].end) >= edge - half) fail("This cut already has a transition.");
                qeItem(f).addTransition(tr, !a.atEnd);
                if (f.tr.transitions.numItems !== n + 1) fail("Premiere did not add the transition. The clip may be too short or have no extra media.");
                ok++;
                marks.push([t.id, n]);
            } catch (e) { failed.push({ id: t.id, name: t.name, error: String(e.message || e) }); }
        }
        if (ok) remember({ kind: "transition", project: a.project, seqId: a.seqId, u0: u0, u1: depth(), marks: marks, label: a.name });
        return { ok: ok, failed: failed, undo: ok ? a.name : null };
    }

    function undoState() { var h = last(); return { label: h ? h.label : null }; }

    function undo() {
        var h = last(), i, f, left = 0;
        if (!h) fail("There is nothing to undo.");
        app.enableQE();
        var s = seq();
        if (app.project.path !== h.project || s.sequenceID !== h.seqId) fail("Go back to the sequence where it was applied to undo it.");
        if (h.kind === "transition") {
            if (depth() !== h.u1) fail("The project changed after that. Use Edit > Undo in Premiere instead.");
            for (i = h.u1 - h.u0; i > 0 && depth() > h.u0; i--) qe.project.undo();
            forget(h);
            for (i = 0; i < h.marks.length; i++) {
                f = locate(s, h.marks[i][0]);
                if (f && f.tr.transitions.numItems > h.marks[i][1]) left++;
            }
            if (left || depth() !== h.u0) fail("Premiere stopped before the end. Check the cut.");
            return { label: h.label, clips: h.marks.length, next: undoState().label };
        }
        for (i = 0; i < h.clips.length; i++) {
            f = locate(s, h.clips[i].id);
            if (!f) { left++; continue; }
            if (locked(f)) fail("The track is locked.");
            if (matchNames(f.c).join("|") !== h.clips[i].after) fail("The effects on \u201c" + f.c.name + "\u201d changed after that. Use Edit > Undo in Premiere instead.");
        }
        for (i = 0; i < h.clips.length; i++) {
            var c = h.clips[i];
            f = locate(s, c.id);
            if (!f) continue;
            strip(f, c.mine);
            for (var k = c.intrinsic.length - 1; k >= 0; k--) restore(byName(f.c, c.intrinsic[k][0]), c.intrinsic[k][1]);
            if (matchNames(f.c).join("|") !== c.before) left++;
        }
        forget(h);
        if (left) fail("Undone, but " + left + " clip(s) need a manual check.");
        return { label: h.label, clips: h.clips.length, next: undoState().label };
    }

    return { info: guard(info), effects: guard(effects), selection: guard(selection), apply: guard(apply), transition: guard(transition), undoState: guard(undoState), undo: guard(undo) };
})();
