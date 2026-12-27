var ORSTED_DL = (function () {
    function esc(s) {
        return '"' + String(s).replace(/[\\"\x00-\x1f\x7f-\uffff]/g, function (c) { return "\\u" + ("0000" + c.charCodeAt(0).toString(16)).slice(-4); }) + '"';
    }

    function out(v) {
        if (v === null || v === undefined) return "null";
        if (typeof v === "number") return isFinite(v) ? String(v) : "null";
        if (typeof v === "boolean") return String(v);
        if (typeof v === "string") return esc(v);
        var l = [], i;
        if (v instanceof Array) {
            for (i = 0; i < v.length; i++) l.push(out(v[i]));
            return "[" + l.join(",") + "]";
        }
        for (i in v) if (v.hasOwnProperty(i)) l.push(esc(i) + ":" + out(v[i]));
        return "{" + l.join(",") + "}";
    }

    function fail(code, message) { return { error: { code: code, message: message, detail: "" } }; }

    function why(e) {
        var m = String(e.message || e);
        if (/is not a function|is undefined|undefined is not|does not have a (property|method)/i.test(m)) return "Premiere Pro " + app.version + " does not offer what this needs. (" + m + ")";
        return "Premiere reported a problem. " + m;
    }

    function clean(p) { return String(p || "").replace(/^\\\\\?\\/, ""); }

    function current() {
        var p = app.project;
        if (!p || !p.rootItem) return null;
        return p;
    }

    function saved(p) { return p.path && new File(p.path).exists ? clean(p.path) : ""; }

    function state() {
        var p = current();
        if (!p) return { open: false, path: "", name: "" };
        return { open: true, path: saved(p), name: String(p.name) };
    }

    function byPath(path) {
        var i, p;
        for (i = 0; i < app.projects.numProjects; i++) {
            p = app.projects[i];
            if (p && clean(p.path) === path) return p;
        }
        return null;
    }

    function isBin(x) { return x && (x.type === ProjectItemType.BIN || x.type === ProjectItemType.ROOT); }

    function child(parent, name) {
        var i, c;
        for (i = 0; i < parent.children.numItems; i++) {
            c = parent.children[i];
            if (c.type === ProjectItemType.BIN && c.name === name) return c;
        }
        parent.createBin(name);
        for (i = 0; i < parent.children.numItems; i++) {
            c = parent.children[i];
            if (c.type === ProjectItemType.BIN && c.name === name) return c;
        }
        return null;
    }

    function target(p, mode, name) {
        var bin = p.rootItem, parts, i, t;
        if (mode === "selected") {
            t = p.getInsertionBin();
            return isBin(t) ? t : bin;
        }
        parts = mode === "custom" && name ? String(name).split("/") : ["Orsted Downloads"];
        for (i = 0; i < parts.length; i++) {
            t = parts[i].replace(/^\s+|\s+$/g, "");
            if (t) bin = child(bin, t);
            if (!bin) return null;
        }
        return bin;
    }

    function matches(p, path) {
        var l = p.rootItem.findItemsMatchingMediaPath(path, 1), r = [], i;
        if (!l) return r;
        for (i = 0; i < l.length; i++) if (l[i].type === ProjectItemType.CLIP) r.push(l[i]);
        return r;
    }

    function parent(item) {
        var path = String(item.treePath).split("\\");
        return path.length > 2 ? path[path.length - 2] : "";
    }

    function bring(a) {
        var p = current(), f = new File(a.path), found, bin, active, ok;
        if (!p) return fail("noproject", "No project is open in Premiere.");
        if (a.project && clean(p.path) !== a.project) {
            p = byPath(a.project);
            if (!p) return fail("otherproject", "The project that was active is closed.");
        }
        if (!f.exists) return fail("missing", "The file was moved or deleted.");
        found = matches(p, a.path);
        if (found.length) {
            if (a.reveal) found[0].select();
            return { already: true, bin: parent(found[0]), name: found[0].name };
        }
        bin = target(p, a.bin, a.name);
        if (!bin) return fail("bin", "The destination bin could not be created.");
        active = p.activeSequence ? p.activeSequence.sequenceID : null;
        ok = p.importFiles([a.path], true, bin, false);
        found = matches(p, a.path);
        if (!found.length) return fail("refused", "Premiere could not import this file.");
        if (a.reveal) found[0].select();
        return { already: false, accepted: ok, bin: bin.type === ProjectItemType.ROOT ? "" : bin.name, name: found[0].name, sequence: (p.activeSequence ? p.activeSequence.sequenceID : null) === active };
    }

    function wrap(f) {
        return function (a) {
            try { return out(f(a)); } catch (e) { return out(fail("host", why(e))); }
        };
    }

    return { state: wrap(state), bring: wrap(bring), prefs: wrap(function () { return { path: clean(app.getPProPrefPath) }; }) };
})();
