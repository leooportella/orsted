var HC = (function () {
    var TPS = 254016000000;
    var WARPS = /Geometry|Transform|Stabiliz|Corner ?Pin|Mirror|Offset|Lens Dist|Flip|AutoFramer|Spheri|Twirl|Warp|Displace|Magnify|Bulge|Ripple|Bend|Distort|Polar/i;
    var COLOR = /OCIO|Color/i;
    var STILL = /\.(png|jpe?g|webp|gif|tiff?|bmp|psd|ai|eps|heic|svg|tga|exr|dpx)$/i;

    function warps(c) {
        for (var i = 0; i < c.components.numItems; i++) {
            var k = c.components[i];
            if (WARPS.test(k.matchName) && !COLOR.test(k.matchName)) return k.displayName;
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
            try { return str(f(arg)); }
            catch (e) { return str({ error: why(e), line: e.line }); }
        };
    }

    function why(e) {
        var m = String(e.message || e);
        if (/is not a function|is undefined|undefined is not|does not have a (property|method)/i.test(m)) return "Premiere Pro " + app.version + " does not offer what this needs. (" + m + ")";
        return m;
    }

    function fail(m) { throw new Error(m); }
    function T(ticks) { var t = new Time(); t.ticks = String(Math.round(ticks)); return t; }
    function num(t) { return Number(t.ticks); }

    function part(c, name) {
        for (var i = 0; i < c.components.numItems; i++) if (c.components[i].matchName === name) return c.components[i];
        return null;
    }

    function motion(c) { return part(c, "AE.ADBE Motion"); }

    function seq() {
        if (!app.project) fail("Open a project first.");
        var s = app.project.activeSequence;
        if (!s) fail("Open a sequence in the timeline.");
        return s;
    }

    function find(ref) {
        var s = seq();
        if (app.project.path !== ref.project || s.sequenceID !== ref.seqId) fail("The active sequence changed. Go back to \u201c" + ref.seqName + "\u201d or reload the clip.");
        for (var t = 0; t < s.videoTracks.numTracks; t++) {
            var cs = s.videoTracks[t].clips;
            for (var i = 0; i < cs.numItems; i++) {
                if (cs[i].nodeId === ref.nodeId) {
                    var c = cs[i];
                    if (num(c.start) !== ref.start || num(c.end) !== ref.end || num(c.inPoint) !== ref.inPoint) fail("The clip was moved or trimmed after the analysis. Reload the clip.");
                    if (s.videoTracks[t].isLocked && s.videoTracks[t].isLocked()) fail("The track is locked.");
                    return { s: s, c: c, m: motion(c) };
                }
            }
        }
        fail("The clip is no longer in the sequence.");
    }

    function chosen(s) {
        var sel = s.getSelection(), v = [];
        for (var i = 0; sel && i < sel.length; i++) if (sel[i] && sel[i].mediaType === "Video") v.push(sel[i]);
        return v;
    }

    function nested(it) {
        try { return !!(it && it.isSequence && it.isSequence()); } catch (e) { return false; }
    }

    function inner(it) {
        var l = app.project.sequences;
        for (var i = 0; i < l.numSequences; i++) if (l[i].projectItem && l[i].projectItem.nodeId === it.nodeId) return l[i];
        return null;
    }

    function inside(id) {
        var l = app.project.sequences;
        for (var i = 0; i < l.numSequences; i++) if (l[i].sequenceID === id) return l[i];
        fail("The nested sequence is no longer in the project.");
    }

    function pixel(s) {
        try {
            var g = s.getSettings ? s.getSettings() : null;
            if (!g || !g.videoPixelAspectRatio) return 1;
            var q = String(g.videoPixelAspectRatio).split(":");
            return q.length === 2 ? Number(q[0]) / Number(q[1]) : Number(g.videoPixelAspectRatio) || 1;
        } catch (e) { return 1; }
    }

    function stamp(s, depth) {
        var a = 5381, b = 52711, t, i, j, k, z, c, p, ks, x;
        function add(v) { v = String(v); for (var n = 0; n < v.length; n++) { var o = v.charCodeAt(n); a = ((a * 33) ^ o) & 0x7fffffff; b = ((b * 31) + o) & 0x7fffffff; } a = (a * 33) & 0x7fffffff; }
        add([s.frameSizeHorizontal, s.frameSizeVertical, s.timebase, s.videoTracks.numTracks]);
        for (t = 0; t < s.videoTracks.numTracks; t++) {
            var track = s.videoTracks[t];
            add(track.isMuted && track.isMuted());
            for (i = 0; i < track.clips.numItems; i++) {
                c = track.clips[i];
                add([c.name, c.start.ticks, c.end.ticks, c.inPoint.ticks, c.outPoint.ticks, c.disabled]);
                try { add([c.getSpeed(), c.isSpeedReversed()]); } catch (e1) {}
                try { if (nested(c.projectItem)) { x = inner(c.projectItem); add(x ? x.sequenceID : "?"); if (x && depth < 6) add(stamp(x, depth + 1)); } else add(c.projectItem ? c.projectItem.getMediaPath() : "-"); } catch (e2) {}
                for (j = 0; j < c.components.numItems; j++) {
                    p = c.components[j]; add(p.matchName);
                    for (k = 0; k < p.properties.numItems; k++) {
                        try {
                            x = p.properties[k];
                            if (!x.isTimeVarying()) { add(x.getValue()); continue; }
                            ks = x.getKeys(); add(ks.length);
                            for (z = 0; z < ks.length; z += Math.max(1, Math.floor(ks.length / 24))) add([ks[z].ticks, x.getValueAtKey(ks[z])]);
                            add([ks[ks.length - 1].ticks, x.getValueAtKey(ks[ks.length - 1])]);
                        } catch (e3) { add("!"); }
                    }
                }
            }
            if (track.transitions) for (i = 0; i < track.transitions.numItems; i++) { try { c = track.transitions[i]; add([c.name, c.start.ticks, c.end.ticks]); } catch (e4) {} }
        }
        return a.toString(16) + b.toString(16);
    }

    function nest(it, ip, len) {
        var s = inner(it);
        if (!s) fail("The nested sequence is no longer in the project.");
        if (Math.abs(pixel(s) - 1) > 0.001) fail("Sequences with non-square pixels are not supported yet.");
        var tb = Number(s.timebase), end = Number(s.end), a = Math.max(0, Math.floor(ip / tb + 1e-3)), b = Math.ceil((ip + len) / tb - 1e-3);
        if (ip + len > end + tb * 1.01) fail("This nest is longer than what is inside it. Trim its end first.");
        return { seqId: s.sequenceID, name: s.name, tb: tb, w: Number(s.frameSizeHorizontal), h: Number(s.frameSizeVertical), from: a * tb, to: Math.min(b * tb, Math.ceil(end / tb - 1e-3) * tb), sig: stamp(s, 0) };
    }

    function fresh(ref) {
        if (ref.nest && stamp(inside(ref.nest.seqId), 0) !== ref.nest.sig) fail("The nest changed after it was read. Reload the clip.");
        return { ok: true };
    }

    function preset() {
        var at = [app.path + "/Contents/MediaIO/systempresets", app.path + "/MediaIO/systempresets", new File(app.path).parent.fsName + "/MediaIO/systempresets"], i, j, k, best = null, rank = 9;
        for (i = 0; i < at.length; i++) {
            var d = new Folder(at[i]);
            if (!d.exists) continue;
            var l = d.getFiles("*_48323634");
            for (j = 0; j < l.length; j++) {
                var f = l[j] instanceof Folder ? l[j].getFiles("*.epr") : [];
                for (k = 0; k < f.length; k++) {
                    var n = decodeURI(f[k].name), r = /VR|HLG|PQ|2020/.test(n) || !/Match Source/.test(n) ? 9 : /High bitrate/.test(n) ? 0 : /Medium bitrate/.test(n) ? 1 : 2;
                    if (r < rank) { rank = r; best = f[k].fsName; }
                }
            }
            if (best) return best;
        }
        fail("Premiere Pro is missing its H.264 \u201cMatch Source\u201d preset, which is needed to read a nest.");
    }

    function marks(a) {
        var s = inside(a.seqId);
        for (var i = 0; i < 5; i++) {
            s.setOutPoint(a.out); s.setInPoint(a["in"]);
            if (Math.abs(Number(s.getInPoint()) - a["in"]) < 1e-3 && Math.abs(Number(s.getOutPoint()) - a.out) < 1e-3) return { ok: true };
            $.sleep(30);
        }
        return { ok: false };
    }

    function render(a) {
        fresh(a.ref);
        var n = a.ref.nest, s = inside(n.seqId), file = preset(), was = { seqId: n.seqId, "in": Number(s.getInPoint()), out: Number(s.getOutPoint()) }, said = "";
        try {
            s.setInPoint(String(Math.round(n.from + n.tb / 2))); s.setOutPoint(String(Math.round(n.to + n.tb / 2)));
            said = String(s.exportAsMediaDirect(new File(a.file).fsName, file, 1));
        } finally { marks(was); }
        return { said: said, was: was, exists: new File(a.file).exists };
    }

    function trackable(c) {
        try {
            if (part(c, "AE.ADBE Graphic Group")) return false;
            if (nested(c.projectItem)) return true;
            var p = c.projectItem ? c.projectItem.getMediaPath() : "";
            return !!p && !STILL.test(p);
        } catch (e) { return true; }
    }

    function overlay(c) {
        try {
            if (part(c, "AE.ADBE Graphic Group")) return true;
            var p = c.projectItem ? c.projectItem.getMediaPath() : "";
            return !!p && STILL.test(p);
        } catch (e) { return false; }
    }

    function source(s, v) {
        var media = [], i, t, a = Infinity, b = 0, low = s.videoTracks.numTracks, ids = {}, now = Number(s.getPlayerPosition().ticks);
        for (i = 0; i < v.length; i++) {
            if (!overlay(v[i])) { media.push(v[i]); continue; }
            ids[v[i].nodeId] = 1; a = Math.min(a, num(v[i].start)); b = Math.max(b, num(v[i].end));
        }
        if (media.length) return { clip: media.length === 1 ? media[0] : null, over: v.length - media.length, span: v.length > media.length ? [a, b] : null };
        if (!v.length) return { clip: null, over: 0 };
        for (t = 0; t < low; t++) for (i = 0; i < s.videoTracks[t].clips.numItems; i++) if (ids[s.videoTracks[t].clips[i].nodeId]) low = t;
        for (t = low - 1; t >= 0; t--) {
            if (s.videoTracks[t].isMuted && s.videoTracks[t].isMuted()) continue;
            var best = null, most = 0, cs = s.videoTracks[t].clips;
            for (i = 0; i < cs.numItems; i++) {
                var x = num(cs[i].start), y = num(cs[i].end), hit = Math.min(y, b) - Math.max(x, a);
                if (hit <= 0) continue;
                if (now >= a && now < b && now >= x && now < y) hit = Infinity;
                if (hit > most && trackable(cs[i])) { best = cs[i]; most = hit; }
            }
            if (best) return { clip: best, over: v.length, span: [a, b] };
        }
        return { clip: null, over: v.length, span: [a, b] };
    }

    function peek() {
        if (!app.project || !app.project.activeSequence) return { none: true };
        var s = app.project.activeSequence, v = chosen(s), src = source(s, v), ids = [];
        var o = { seqId: s.sequenceID, cti: Number(s.getPlayerPosition().ticks), count: v.length, over: src.over };
        for (var i = 0; i < v.length; i++) ids.push(v[i].nodeId);
        o.sel = ids.join(); o.span = src.span || null;
        if (src.clip) { v = [src.clip]; o.count = 1; }
        if (v.length === 1) { o.nodeId = v[0].nodeId; o.name = v[0].name; o.start = num(v[0].start); o.end = num(v[0].end); o.inPoint = num(v[0].inPoint); o.media = trackable(v[0]); }
        return o;
    }

    function readPosition(p, n) {
        var r = { varying: p.isTimeVarying(), keys: [] };
        if (r.varying) {
            var ks = p.getKeys();
            for (var i = 0; ks && i < ks.length; i++) { var q = p.getValueAtKey(ks[i]); r.keys.push([Number(ks[i].ticks), q[0], q[1]]); }
        } else r.value = [p.getValue()[0], p.getValue()[1]];
        return r;
    }

    function sample(p, base, tb, n, pick) {
        var out = [], i, v;
        if (!p.isTimeVarying()) {
            v = pick(p.getValue());
            for (i = 0; i < n; i++) out.push(v);
            return out;
        }
        for (i = 0; i < n; i++) out.push(pick(p.getValueAtTime(T(base + i * tb))));
        return out;
    }

    function geometry(ref) {
        var f = find(ref), p = f.m.properties, n = ref.frames, one = function (v) { return Number(v); }, two = function (v) { return [v[0], v[1]]; };
        var uniform = p[3].getValue();
        var sy = sample(p[1], ref.inPoint, ref.tb, n, one);
        return {
            seqW: ref.seqW, seqH: ref.seqH,
            scaleY: sy, scaleX: uniform ? sy : sample(p[2], ref.inPoint, ref.tb, n, one),
            rotation: sample(p[4], ref.inPoint, ref.tb, n, one), anchor: sample(p[5], ref.inPoint, ref.tb, n, two),
            position: sample(p[0], ref.inPoint, ref.tb, n, two), current: readPosition(p[0])
        };
    }

    function load() {
        var s = seq(), v = chosen(s);
        if (v.length === 0) fail("Select a video clip in the timeline.");
        var src = source(s, v);
        if (src.clip) v = [src.clip];
        else if (src.over && src.over === v.length) fail("There is no video clip under the selected text. Select the video clip to track.");
        if (v.length > 1) fail("Select only one video clip at a time.");
        var c = v[0], it = c.projectItem;
        if (c.isAdjustmentLayer && c.isAdjustmentLayer()) fail("An adjustment layer has no image to track. Select the video clip.");
        if (!it) fail("This item has no video media (title, graphic or synthetic).");
        if (it.isMulticamClip && it.isMulticamClip()) fail("Multi-camera clips are not supported yet. Flatten the clip first (Multi-Camera > Flatten).");
        if (it.isMergedClip && it.isMergedClip()) fail("Merged clips are not supported yet.");
        var deep = nested(it), path = "";
        if (!deep) {
            if (it.isOffline()) fail("The media for this clip is offline.");
            path = it.getMediaPath();
            if (!path) fail("This item has no media file.");
        }
        var m = motion(c);
        if (!m) fail("The clip has no Motion effect.");
        var tb = Number(s.timebase), st = num(c.start), en = num(c.end), ip = num(c.inPoint), op = num(c.outPoint);
        var n = Math.round((en - st) / tb);
        if (c.isSpeedReversed && Number(c.isSpeedReversed())) fail("Reversed clips are not supported directly. Nest the clip (Clip > Nest) and track the nest.");
        if (Math.abs(Number(c.getSpeed()) - 1) > 0.0005 || Math.abs((op - ip) - (en - st)) > tb * 1.01) fail("Clips with changed speed or time remapping are not supported directly. Nest the clip (Clip > Nest) and track the nest.");
        var fx = warps(c);
        if (fx) fail("The effect \u201c" + fx + "\u201d can change the image geometry and would make the framing wrong. Remove it, or nest the clip (Clip > Nest) and track the nest.");
        var interp = null, fps = 0;
        if (!deep) try { interp = it.getFootageInterpretation(); fps = Number(interp.frameRate); } catch (e) {}
        if (Math.abs(pixel(s) - 1) > 0.001) fail("Sequences with non-square pixels are not supported yet.");
        var ref = {
            project: app.project.path, seqId: s.sequenceID, seqName: s.name, nodeId: c.nodeId, name: c.name, path: path,
            start: st, end: en, inPoint: ip, tb: tb, frames: n, seqW: Number(s.frameSizeHorizontal), seqH: Number(s.frameSizeVertical), interpFps: fps
        };
        if (deep) { ref.nest = nest(it, ip, en - st); ref.path = "nest:" + ref.nest.seqId; }
        ref.cti = Number(s.getPlayerPosition().ticks);
        ref.fitted = fitted(s, c);
        ref.over = src.over; ref.span = src.span || null;
        return { ref: ref, geo: geometry(ref) };
    }

    function fitted(s, c) {
        try {
            app.enableQE();
            var q = qe.project.getActiveSequence();
            for (var t = 0; t < s.videoTracks.numTracks; t++) {
                for (var i = 0; i < s.videoTracks[t].clips.numItems; i++) if (s.videoTracks[t].clips[i].nodeId === c.nodeId) {
                    var k = q.getVideoTrackAt(t);
                    for (var j = 0; j < k.numItems; j++) {
                        var it = k.getItemAt(j);
                        if (it.type === "Clip" && String(it.start.ticks) === String(c.start.ticks)) return typeof it.scaleToFrameSize === "boolean" ? it.scaleToFrameSize : null;
                    }
                }
            }
        } catch (e) {}
        return null;
    }

    function clearKeys(p) {
        if (p.isTimeVarying()) p.setTimeVarying(false);
    }

    function write(p, state, ui) {
        clearKeys(p);
        if (!state.varying) { p.setValue(state.value, ui); return; }
        p.setTimeVarying(true);
        var extra = p.getKeys(), i, t;
        for (i = 0; i < state.keys.length; i++) {
            t = T(state.keys[i][0]);
            p.addKey(t);
            p.setValueAtKey(t, [state.keys[i][1], state.keys[i][2]], false);
        }
        for (i = 0; i < state.keys.length; i++) p.setInterpolationTypeAtKey(T(state.keys[i][0]), 0, false);
        if (extra) for (i = 0; i < extra.length; i++) {
            var mine = false;
            for (var j = 0; j < state.keys.length; j++) if (Math.abs(state.keys[j][0] - Number(extra[i].ticks)) < 1000) mine = true;
            if (!mine) p.removeKey(extra[i]);
        }
        if (ui && state.keys.length) { i = state.keys.length - 1; p.setValueAtKey(T(state.keys[i][0]), [state.keys[i][1], state.keys[i][2]], true); }
    }

    function same(p, state) {
        var r = readPosition(p), worst = 0;
        if (r.varying !== state.varying) return { ok: false, why: "varying" };
        if (!state.varying) return { ok: Math.abs(r.value[0] - state.value[0]) + Math.abs(r.value[1] - state.value[1]) < 1e-4 };
        if (r.keys.length !== state.keys.length) return { ok: false, why: "count " + r.keys.length + "/" + state.keys.length };
        for (var i = 0; i < r.keys.length; i++) {
            if (Math.abs(r.keys[i][0] - state.keys[i][0]) > 1000) return { ok: false, why: "time " + i };
            worst = Math.max(worst, Math.abs(r.keys[i][1] - state.keys[i][1]), Math.abs(r.keys[i][2] - state.keys[i][2]));
        }
        return { ok: worst < 1e-4, worst: worst };
    }

    function apply(a) {
        var f = find(a.ref), p = f.m.properties[0], before = readPosition(p);
        if (!same(p, a.expect).ok) fail("The clip Position changed since it was last read. Try again.");
        var fx = warps(f.c);
        if (fx && a.state.varying) fail("The effect \u201c" + fx + "\u201d was added to the clip and changes the image geometry. Nothing was written.");
        var scaleBefore = str(readScale(f.m)), check;
        try {
            write(p, a.state, true);
            check = same(p, a.state);
            if (!check.ok) fail("the values read back do not match (" + (check.why || check.worst) + ")");
        } catch (e) {
            var restored = false;
            try { write(p, before, true); restored = same(p, before).ok; } catch (e2) {}
            fail("Could not write the keyframes: " + e.message + (restored ? " The original Position was restored." : " Check the clip Position."));
        }
        var back = [], n = a.probe || [];
        for (var i = 0; i < n.length; i++) { var v = p.getValueAtTime(T(n[i])); back.push([v[0], v[1]]); }
        return { ok: true, before: before, after: readPosition(p), probe: back, scaleIntact: scaleBefore === str(readScale(f.m)) };
    }

    function readScale(m) {
        var out = [];
        for (var j = 1; j < 6; j++) {
            var p = m.properties[j];
            if (!p.isTimeVarying()) out.push(String(p.getValue()));
            else { var ks = p.getKeys(); for (var i = 0; i < ks.length; i++) out.push([ks[i].ticks, String(p.getValueAtKey(ks[i]))]); }
        }
        return out;
    }

    function pulse(ref) {
        var o = peek(), f;
        if (o.none || o.seqId !== ref.seqId) return o;
        try { f = find(ref); } catch (e) { o.gone = String(e.message); return o; }
        var sig = readScale(f.m), n = ref.frames;
        for (var j = 1; j < 6; j++) {
            var p = f.m.properties[j];
            if (p.isTimeVarying()) for (var i = 0; i < 9; i++) sig.push(String(p.getValueAtTime(T(ref.inPoint + Math.round(i * (n - 1) / 8) * ref.tb))));
        }
        var pk = f.m.properties[0].isTimeVarying() ? f.m.properties[0].getKeys() : null;
        o.sig = str(sig);
        o.posKeys = pk ? pk.length : 0;
        return o;
    }

    function snapshot(a) {
        var f = find(a.ref);
        app.enableQE();
        var q = qe.project.getActiveSequence(), old = f.s.getPlayerPosition().ticks;
        f.s.setPlayerPosition(String(a.ticks));
        var ok = q.exportFramePNG(q.CTI.timecode, a.file);
        f.s.setPlayerPosition(String(old));
        return { ok: ok };
    }

    function inout() {
        var s = seq(), a = Number(s.getInPoint()), b = Number(s.getOutPoint());
        return { seqIn: a > -1 ? a * TPS : null, seqOut: b > -1 ? b * TPS : null };
    }

    function seek(a) {
        var s = seq();
        if (s.sequenceID === a.seqId) s.setPlayerPosition(String(a.ticks));
        return { ok: true };
    }

    function names(s) {
        var out = [];
        for (var t = 0; t < s.videoTracks.numTracks; t++) {
            var a = [], cs = s.videoTracks[t].clips;
            for (var i = 0; i < cs.numItems; i++) a.push(cs[i].nodeId + "@" + cs[i].start.ticks + "-" + cs[i].end.ticks + "/" + cs[i].inPoint.ticks);
            out.push(a);
        }
        for (t = 0; t < s.audioTracks.numTracks; t++) {
            a = []; cs = s.audioTracks[t].clips;
            for (i = 0; i < cs.numItems; i++) a.push(cs[i].nodeId + "@" + cs[i].start.ticks + "-" + cs[i].end.ticks);
            out.push(a);
        }
        return out;
    }

    function untouched(before, s, mine) {
        var a = [], b = [], now = names(s), i, j;
        for (i = 0; i < before.length; i++) for (j = 0; j < before[i].length; j++) a.push(before[i][j]);
        for (i = 0; i < now.length; i++) for (j = 0; j < now[i].length; j++) if (now[i][j].split("@")[0] !== mine) b.push(now[i][j]);
        return a.join("|") === b.join("|");
    }

    function clear(track, from, to) {
        for (var i = 0; i < track.clips.numItems; i++) if (num(track.clips[i].start) < to && num(track.clips[i].end) > from) return false;
        return true;
    }

    function place(s, above, from, to) {
        for (var t = above + 1; t < s.videoTracks.numTracks; t++) {
            var k = s.videoTracks[t];
            if ((k.isLocked && k.isLocked()) || (k.isMuted && k.isMuted())) continue;
            if (clear(k, from, to)) return { index: t, added: false };
        }
        app.enableQE();
        var n = s.videoTracks.numTracks, a = s.audioTracks.numTracks;
        qe.project.getActiveSequence().addTracks(1, n, 0, 0, 0, 0, 0, 0);
        if (s.videoTracks.numTracks !== n + 1 || s.audioTracks.numTracks !== a) fail("Could not add a video track. Add an empty track above the clip and try again.");
        return { index: n, added: true };
    }

    function trackOf(s, node) {
        for (var t = 0; t < s.videoTracks.numTracks; t++) for (var i = 0; i < s.videoTracks[t].clips.numItems; i++) if (s.videoTracks[t].clips[i].nodeId === node) return t;
        return -1;
    }

    function at(s, l) {
        var t, i, c, near = null;
        for (t = 0; t < s.videoTracks.numTracks; t++) for (i = 0; i < s.videoTracks[t].clips.numItems; i++) {
            c = s.videoTracks[t].clips[i];
            if (c.nodeId === l.nodeId) return { c: c, t: t };
            if (t === l.track && num(c.start) === l.start && c.name === l.name) near = { c: c, t: t };
        }
        return near;
    }

    function item(path) {
        var root = app.project.rootItem, had = root.findItemsMatchingMediaPath(path, 1), i, bin = null;
        for (i = 0; had && i < had.length; i++) if (!had[i].isSequence()) return had[i];
        for (i = 0; i < root.children.numItems; i++) if (root.children[i].name === "Orsted Tracker" && root.children[i].type === 2) bin = root.children[i];
        if (!bin) bin = root.createBin("Orsted Tracker");
        app.project.importFiles([path], true, bin || root, false);
        had = root.findItemsMatchingMediaPath(path, 1);
        if (!had || !had.length) fail("Premiere Pro could not import this image.");
        return had[0];
    }

    function state(p) {
        var r = { varying: !!p.isTimeVarying() }, i, v, ks;
        function one(x) { return typeof x === "object" && x !== null ? [x[0], x[1]] : x; }
        if (!r.varying) { r.value = one(p.getValue()); return r; }
        r.keys = []; r.modes = [];
        ks = p.getKeys();
        for (i = 0; ks && i < ks.length; i++) { v = one(p.getValueAtKey(ks[i])); r.keys.push([Number(ks[i].ticks), v]); }
        return r;
    }

    function put(p, st) {
        if (p.isTimeVarying()) p.setTimeVarying(false);
        if (!st.varying) { p.setValue(st.value, true); return; }
        p.setTimeVarying(true);
        var extra = p.getKeys(), i, j, t, mine;
        for (i = 0; i < st.keys.length; i++) { t = T(st.keys[i][0]); p.addKey(t); p.setValueAtKey(t, st.keys[i][1], false); }
        for (i = 0; i < st.keys.length; i++) p.setInterpolationTypeAtKey(T(st.keys[i][0]), 0, false);
        for (i = 0; extra && i < extra.length; i++) {
            mine = false;
            for (j = 0; j < st.keys.length; j++) if (Math.abs(st.keys[j][0] - Number(extra[i].ticks)) < 1000) { mine = true; break; }
            if (!mine) p.removeKey(extra[i]);
        }
        i = st.keys.length - 1;
        p.setValueAtKey(T(st.keys[i][0]), st.keys[i][1], true);
    }

    function gap(a, b) {
        if (typeof a === "object" && a !== null) return Math.max(Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1]));
        if (typeof a === "number") return Math.abs(a - b) / 100;
        return a === b ? 0 : 1;
    }

    function equal(x, y) {
        if (x.varying !== y.varying) return false;
        if (!x.varying) return gap(x.value, y.value) < 2e-4;
        if (x.keys.length !== y.keys.length) return false;
        for (var i = 0; i < x.keys.length; i++) if (Math.abs(x.keys[i][0] - y.keys[i][0]) > 1000 || gap(x.keys[i][1], y.keys[i][1]) > 2e-4) return false;
        return true;
    }

    function shape(st, c) {
        if (!st.varying) return st;
        var r = { varying: true, keys: [] }, base = num(c.inPoint) - num(c.start);
        for (var i = 0; i < st.keys.length; i++) r.keys.push([st.keys[i][0] + base, st.keys[i][1]]);
        return r;
    }

    function animate(c, a) {
        var done = [], after = {}, k, p, box, want;
        try {
            for (k in a.write) if (a.write.hasOwnProperty(k)) {
                box = part(c, k.split("/")[0]);
                if (!box) fail("This layer has no " + k.split("/")[0] + ".");
                p = box.properties[Number(k.split("/")[1])];
                want = shape(a.write[k], c);
                done.push([p, state(p), k]);
                put(p, want);
                after[k] = state(p);
                if (!equal(after[k], want)) fail("the values read back do not match");
            }
        } catch (e) {
            var back = true;
            for (var i = done.length - 1; i >= 0; i--) { try { put(done[i][0], done[i][1]); if (!equal(state(done[i][0]), done[i][1])) back = false; } catch (e2) { back = false; } }
            fail("Could not write the keyframes: " + e.message + (back ? "" : " Check the layer."));
        }
        var before = {}, probe = [], q = a.probe;
        for (i = 0; i < done.length; i++) before[done[i][2]] = done[i][1];
        if (q) { p = part(c, q.key.split("/")[0]).properties[Number(q.key.split("/")[1])]; for (i = 0; i < q.times.length; i++) { var v = p.getValueAtTime(T(q.times[i] + num(c.inPoint) - num(c.start))); probe.push([v[0], v[1]]); } }
        return { before: before, after: after, probe: probe };
    }

    function card(s, c, t) { return { nodeId: c.nodeId, name: c.name, track: t, start: num(c.start), end: num(c.end), inPoint: num(c.inPoint) }; }

    function drop(s, node, spot) {
        var t = trackOf(s, node), i;
        if (t >= 0) for (i = s.videoTracks[t].clips.numItems - 1; i >= 0; i--) if (s.videoTracks[t].clips[i].nodeId === node) s.videoTracks[t].clips[i].remove(false, false);
        if (spot && spot.added && spot.index === s.videoTracks.numTracks - 1 && s.videoTracks[spot.index].clips.numItems === 0) { app.enableQE(); qe.project.getActiveSequence().removeVideoTrack(spot.index); }
    }

    function create(a) {
        var f = find(a.ref), s = f.s, before = names(s), above = trackOf(s, f.c.nodeId), it = null, room = 0, c = null, i, spot;
        if (a.kind === "image") { it = item(a.file); try { room = Math.round((it.getOutPoint().seconds - it.getInPoint().seconds) * TPS); } catch (e) {} if (!(room > 0) || room > 3600 * TPS) room = 10 * TPS; }
        spot = place(s, above, a.start, Math.max(a.end, a.start + room));
        var had = {}, cs = s.videoTracks[spot.index].clips;
        for (i = 0; i < cs.numItems; i++) had[cs[i].nodeId] = 1;
        try {
            if (a.kind === "text") s.importMGT(a.file, String(a.start), spot.index, 0);
            else s.videoTracks[spot.index].overwriteClip(it, String(a.start));
            cs = s.videoTracks[spot.index].clips;
            for (i = 0; i < cs.numItems; i++) if (!had[cs[i].nodeId]) c = cs[i];
            if (!c) fail("Premiere Pro did not add the " + a.kind + ".");
            if (num(c.end) !== a.end) c.end = T(a.end);
            if (num(c.start) !== a.start || Math.abs(num(c.end) - a.end) > 1000) fail("Premiere Pro placed the " + a.kind + " at another time.");
            if (!untouched(before, s, c.nodeId)) fail("Another clip changed.");
            if (a.kind === "text" && !part(c, "AE.ADBE Text")) fail("This version of Premiere Pro did not create the text.");
            if (a.kind === "image" && fitted(s, c)) {
                app.enableQE();
                var k = qe.project.getActiveSequence().getVideoTrackAt(spot.index);
                for (i = 0; i < k.numItems; i++) if (k.getItemAt(i).type === "Clip" && String(k.getItemAt(i).start.ticks) === String(c.start.ticks)) k.getItemAt(i).setScaleToFrameSize(false);
                if (fitted(s, c)) fail("The image size could not be set.");
            }
            try { c.name = a.name; } catch (e3) {}
            var r = animate(c, a);
            if (!untouched(before, s, c.nodeId)) fail("Another clip changed.");
            r.layer = card(s, c, spot.index); r.added = spot.added;
            return r;
        } catch (e) {
            var node = c && c.nodeId, clean = false;
            if (!node) { cs = s.videoTracks[spot.index].clips; for (i = 0; i < cs.numItems; i++) if (!had[cs[i].nodeId]) node = cs[i].nodeId; }
            try { drop(s, node, spot); clean = untouched(before, s, ""); } catch (e4) {}
            fail(e.message + (clean ? " Nothing was changed in the sequence." : " Use Undo in Premiere Pro to go back."));
        }
    }

    function layers(a) {
        var s = seq(), out = [], src = a.ref, sel = chosen(s), picked = {};
        for (var z = 0; z < sel.length; z++) picked[sel[z].nodeId] = 1;
        if (s.sequenceID !== src.seqId) fail("The active sequence changed. Go back to \u201c" + src.seqName + "\u201d.");
        for (var t = s.videoTracks.numTracks - 1; t >= 0; t--) for (var i = 0; i < s.videoTracks[t].clips.numItems; i++) {
            var c = s.videoTracks[t].clips[i];
            if (c.nodeId === src.nodeId) continue;
            var from = Math.max(num(c.start), a.start), to = Math.min(num(c.end), a.end), hit = to > from;
            if (!hit && !picked[c.nodeId]) continue;
            var o = card(s, c, t), why = null, m = motion(c), v = part(c, "AE.ADBE Graphic Group"), path = "";
            try { path = c.projectItem ? c.projectItem.getMediaPath() : ""; } catch (e) {}
            if (!hit) why = "It does not overlap the tracked range.";
            else if (s.videoTracks[t].isLocked && s.videoTracks[t].isLocked()) why = "Its track is locked.";
            else if (!m) why = "It has no Motion settings.";
            else if (c.isAdjustmentLayer && c.isAdjustmentLayer()) why = "An adjustment layer has no picture to move.";
            else {
                try { if (Number(c.isSpeedReversed()) || Math.abs(Number(c.getSpeed()) - 1) > 0.0005) why = "Clips with changed speed are not supported yet."; } catch (e1) {}
            }
            o.kind = "clip";
            if (STILL.test(path)) o.kind = "image";
            if (v) o.kind = "graphic";
            o.path = path || ""; o.picked = !!picked[c.nodeId]; o.why = why;
            if (m) { o.moving = !!m.properties[0].isTimeVarying(); o.vector = !!v && !v.properties[0].isTimeVarying(); }
            out.push(o);
        }
        return { layers: out };
    }

    function layer(a) {
        var s = seq(), f = at(s, a.layer);
        if (!f) fail("The layer is no longer in the sequence.");
        var c = f.c, m = motion(c), p = m.properties, base = num(c.inPoint) - num(c.start), v = part(c, "AE.ADBE Graphic Group");
        var one = function (x) { return Number(x); }, two = function (x) { return [x[0], x[1]]; };
        var from = a.start + base, n = a.frames, uniform = p[3].getValue(), sy = sample(p[1], from, a.tb, n, one);
        var o = { position: sample(p[0], from, a.tb, n, two), scaleY: sy, scaleX: uniform ? sy : sample(p[2], from, a.tb, n, one), rotation: sample(p[4], from, a.tb, n, one), anchor: sample(p[5], from, a.tb, n, two), uniform: !!uniform };
        o.moving = !!p[0].isTimeVarying(); o.scaling = !!p[1].isTimeVarying() || (!uniform && !!p[2].isTimeVarying());
        o.fitted = fitted(s, c);
        if (v) { o.vector = { free: !v.properties[0].isTimeVarying(), position: two(v.properties[0].isTimeVarying() ? v.properties[0].getValueAtTime(T(from)) : v.properties[0].getValue()) }; }
        var x = part(c, "AE.ADBE Text");
        if (x) { try { o.text = two(x.properties[2].getValue()); } catch (e) {} }
        return o;
    }

    function inspect(a) {
        var s = seq(), out = [], one = function (x) { return Number(x); }, two = function (x) { return [x[0], x[1]]; };
        function now(p, t) { var v = p.isTimeVarying() ? p.getValueAtTime(T(t)) : p.getValue(); return typeof v === "object" && v !== null ? [v[0], v[1]] : Number(v); }
        for (var i = 0; i < a.layers.length; i++) {
            var f = at(s, a.layers[i]);
            if (!f) { out.push(null); continue; }
            var c = f.c, m = motion(c), v = part(c, "AE.ADBE Graphic Group"), k = (v || m).properties, q = m.properties, o = card(s, c, f.t);
            var n = Math.max(1, Math.round((o.end - o.start) / a.tb)), half = Math.floor(n / 2) * a.tb, mid = o.inPoint + half, even = !!k[3].getValue();
            o.key = v ? "AE.ADBE Graphic Group/" : "AE.ADBE Motion/";
            o.frames = n; o.mid = o.start + half; o.even = even;
            o.position = state(k[0]); o.scale = state(k[1]); o.width = even ? null : state(k[2]);
            o.positionMid = now(k[0], mid); o.scaleMid = now(k[1], mid);
            if (o.position.varying) o.positions = sample(k[0], o.inPoint, a.tb, n, two);
            if (o.scale.varying) o.scales = sample(k[1], o.inPoint, a.tb, n, one);
            if (v) o.outer = { position: now(q[0], mid), scaleY: now(q[1], mid), scaleX: q[3].getValue() ? now(q[1], mid) : now(q[2], mid), rotation: now(q[4], mid), anchor: now(q[5], mid) };
            out.push(o);
        }
        return { layers: out };
    }

    function ink(a) {
        var s = seq(), was = [], i, ok = [], keep = s.getPlayerPosition().ticks, last = -1;
        app.enableQE();
        var q = qe.project.getActiveSequence();
        for (i = 0; i < s.videoTracks.numTracks; i++) was.push(!!s.videoTracks[i].isMuted());
        try {
            for (var k = 0; k < a.shots.length; k++) {
                if (a.shots[k].track !== last) { last = a.shots[k].track; for (i = 0; i < was.length; i++) s.videoTracks[i].setMute(i === last ? 0 : 1); }
                s.setPlayerPosition(String(a.shots[k].ticks));
                var made = !!q.exportFramePNG(q.CTI.timecode, a.shots[k].file), shot = new File(a.shots[k].file + ".png");
                for (i = 0; i < 100 && !shot.exists; i++) $.sleep(20);
                ok.push(made && shot.exists);
            }
        } finally {
            for (i = 0; i < was.length; i++) if (!!s.videoTracks[i].isMuted() !== was[i]) s.videoTracks[i].setMute(was[i] ? 1 : 0);
            s.setPlayerPosition(String(keep));
        }
        return { ok: ok };
    }

    function batch(a) {
        var s = seq(), before = names(s), out = [], done = [], i, f;
        try {
            for (i = 0; i < a.items.length; i++) {
                f = at(s, a.items[i].layer);
                if (!f) fail("A layer is no longer in the sequence.");
                if (s.videoTracks[f.t].isLocked && s.videoTracks[f.t].isLocked()) fail("The track of a layer is locked.");
                var r = animate(f.c, a.items[i]);
                done.push([a.items[i].layer, r.before]);
                r.layer = card(s, f.c, f.t);
                out.push(r);
            }
            if (!untouched(before, s, "")) fail("Another clip changed.");
        } catch (e) {
            for (i = done.length - 1; i >= 0; i--) restore({ layer: done[i][0], before: done[i][1] });
            throw e;
        }
        return { items: out };
    }

    function putBack(a) {
        for (var i = 0; i < a.items.length; i++) restore(a.items[i]);
        return { ok: true };
    }

    function present(a) {
        var s = seq(), out = [], i, f;
        for (i = 0; i < a.layers.length; i++) { f = at(s, a.layers[i]); out.push(f ? card(s, f.c, f.t) : null); }
        return { layers: out };
    }

    function current(a) {
        var f = at(seq(), a.layer), r = {}, k;
        if (!f) return { gone: true };
        for (k in a.after) if (a.after.hasOwnProperty(k)) { var b = part(f.c, k.split("/")[0]); r[k] = b ? state(b.properties[Number(k.split("/")[1])]) : { varying: false, value: null }; }
        var same = true;
        for (k in r) if (r.hasOwnProperty(k) && !equal(r[k], a.after[k])) same = false;
        return { same: same, layer: card(seq(), f.c, f.t) };
    }

    function rewrite(a) {
        var s = seq(), f = at(s, a.layer);
        if (!f) fail("The layer is no longer in the sequence.");
        if (s.videoTracks[f.t].isLocked && s.videoTracks[f.t].isLocked()) fail("The track of this layer is locked.");
        var before = names(s), r = animate(f.c, a);
        if (!untouched(before, s, "")) fail("Another clip changed. Use Undo in Premiere Pro to go back.");
        r.layer = card(s, f.c, f.t);
        return r;
    }

    function restore(a) {
        var f = at(seq(), a.layer), k, b;
        if (!f) fail("The layer is no longer in the sequence.");
        for (k in a.before) if (a.before.hasOwnProperty(k)) { b = part(f.c, k.split("/")[0]); put(b.properties[Number(k.split("/")[1])], a.before[k]); }
        return { ok: true };
    }

    function erase(a) {
        var s = seq(), f = at(s, a.layer);
        if (!f) return { gone: true };
        var before = names(s), node = f.c.nodeId, i, j, was = [];
        drop(s, node, null);
        for (i = 0; i < before.length; i++) { was.push([]); for (j = 0; j < before[i].length; j++) if (before[i][j].split("@")[0] !== node) was[i].push(before[i][j]); }
        if (!untouched(was, s, "")) fail("Another clip changed. Use Undo in Premiere Pro to go back.");
        return { ok: true };
    }

    return { fresh: guard(fresh), render: guard(render), marks: guard(marks), create: guard(create), layers: guard(layers), layer: guard(layer), inspect: guard(inspect), ink: guard(ink), batch: guard(batch), putBack: guard(putBack), present: guard(present), current: guard(current), rewrite: guard(rewrite), restore: guard(restore), erase: guard(erase), peek: guard(peek), pulse: guard(pulse), load: guard(load), geometry: guard(geometry), apply: guard(apply), snapshot: guard(snapshot), seek: guard(seek), inout: guard(inout) };
})();
