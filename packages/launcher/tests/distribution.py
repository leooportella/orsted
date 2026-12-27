import copy
import hashlib
import http.server
import io
import json
import os
import re
import shutil
import subprocess
import sys
import tarfile
import threading
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(ROOT / "build"))
import catalog
import package

WINDOWS = os.name == "nt"
PLATFORM = "windows-x64" if WINDOWS else "macos-arm64"
REPOSITORY = json.loads((ROOT / "release/versions.json").read_text(encoding="utf-8"))["repository"]
CORE = ROOT / "packages/launcher/core"
passed = total = 0


def check(name, ok, info=""):
    global passed, total
    total += 1
    passed += bool(ok)
    print(("ok    " if ok else "FAIL  ") + name + ("" if ok else f"  {info}"), flush=True)
    return ok


class Store:
    def __init__(self, folder, port=0):
        self.folder, self.online, self.hits, self.cut = Path(folder), True, [], ""
        (self.folder / "releases").mkdir(parents=True, exist_ok=True)
        self.catalog = self.folder / "catalog.json"
        store = self

        class Handler(http.server.BaseHTTPRequestHandler):
            def log_message(self, *a):
                pass

            def answer(self, code, body=b"", **h):
                self.send_response(code)
                for k, v in h.items():
                    self.send_header(k.replace("_", "-"), v)
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)

            def do_GET(self):
                p = self.path.split("?")[0]
                store.hits.append(p)
                if not store.online:
                    self.close_connection = True
                    self.connection.close()
                    return
                if p == f"/raw.githubusercontent.com/{REPOSITORY}/main/release/release-manifest.json":
                    if not store.catalog.exists():
                        return self.answer(404)
                    d = store.catalog.read_bytes()
                    tag = '"' + hashlib.sha256(d).hexdigest() + '"'
                    return self.answer(304, ETag=tag) if self.headers.get("If-None-Match") == tag else self.answer(200, d, ETag=tag)
                m = re.fullmatch(rf"/github\.com/{REPOSITORY}/releases/download/([\w.-]+)/([\w.-]+)", p)
                if m and (store.folder / "releases" / m[1] / m[2]).exists():
                    return self.answer(302, Location=f"https://release-assets.githubusercontent.com/{m[1]}/{m[2]}?token=x")
                m = re.fullmatch(r"/release-assets\.githubusercontent\.com/([\w.-]+)/([\w.-]+)", p)
                if not m:
                    return self.answer(404)
                f = store.folder / "releases" / m[1] / m[2]
                size, start = f.stat().st_size, int((re.match(r"bytes=(\d+)-", self.headers.get("Range", "")) or [0, 0])[1])
                self.send_response(206 if start else 200)
                if start:
                    self.send_header("Content-Range", f"bytes {start}-{size - 1}/{size}")
                self.send_header("Content-Length", str(size - start))
                self.end_headers()
                with open(f, "rb") as r:
                    r.seek(start)
                    sent = 0
                    while b := r.read(1 << 18):
                        if store.cut and store.cut in m[2] and sent > size // 3:
                            store.cut = ""
                            self.connection.close()
                            return
                        try:
                            self.wfile.write(b)
                        except OSError:
                            return
                        sent += len(b)

        self.server = http.server.ThreadingHTTPServer(("127.0.0.1", port), Handler)
        self.server.daemon_threads = True
        threading.Thread(target=self.server.serve_forever, daemon=True).start()
        self.origin = f"http://127.0.0.1:{self.server.server_port}"

    def publish(self, fragment):
        return catalog.change(catalog.Folder(self.catalog), lambda m: catalog.merge(m, fragment))

    def place(self, tag, name, source):
        d = self.folder / "releases" / tag
        d.mkdir(parents=True, exist_ok=True)
        to = d / name
        if isinstance(source, bytes):
            to.write_bytes(source)
        elif not to.exists():
            try:
                os.link(source, to)
            except OSError:
                shutil.copy(source, to)
        return to


def keys(folder):
    f = Path(folder) / "test-key"
    f.unlink(missing_ok=True)
    public = subprocess.run(["go", "run", "./sign", "new", "test-distribution", str(f)], cwd=CORE, check=True, capture_output=True, text=True).stdout.strip()
    os.environ.update(ORSTED_SIGNING_KEY=f.read_text(), ORSTED_PUBLIC_KEYS=public, ORSTED_KEY_ID="test-distribution")
    return public


def build(out, version, origin, public):
    subprocess.run(["go", "build", "-trimpath", "-ldflags", f"-s -w -X main.Version={version} -X main.Origin={origin} -X 'main.Keys={public}'", "-o", str(out), "."], cwd=CORE, check=True)
    return out


def address(tag, name):
    return f"https://github.com/{REPOSITORY}/releases/download/{tag}/{name}"


def repack(source, change):
    out = io.BytesIO()
    with tarfile.open(source) as a, tarfile.open(fileobj=out, mode="w:gz") as b:
        for m in a:
            d = a.extractfile(m).read() if m.isfile() else None
            if d is not None:
                d = change(m.name, d)
                m.size = len(d)
            b.addfile(m, io.BytesIO(d) if d is not None else None)
    return out.getvalue()


def later(store, base, tool, version, notes, only=PLATFORM):
    t = copy.deepcopy(next(t for t in base["tools"] if t["id"] == tool))
    r = t["releases"][0]
    before, was = r["version"], r["bundleVersion"]
    r.update(version=version, bundleVersion=version.split("-")[0], notes=package.text(notes))
    r["packages"] = {only: r["packages"][only]}
    tag = f"{tool}-v{version}"
    for k in r["packages"][only]["components"]:
        source, old = store.folder / "releases" / f"{tool}-v{before}" / k["file"], k["file"]
        k["file"] = old.replace(before, version)
        k["url"] = address(tag, k["file"])
        if k["id"] == "extension":
            d = repack(source, lambda n, d: d.replace(was.encode(), r["bundleVersion"].encode()) if n.endswith(("CSXS/manifest.xml", ".js")) else d)
            k["sha256"], k["size"] = hashlib.sha256(d).hexdigest(), len(d)
            store.place(tag, k["file"], d)
        else:
            store.place(tag, k["file"], source)
    return {"schema": 2, "launcher": [], "tools": [t]}


def ahead(base, tool, n):
    r = next(t for t in base["tools"] if t["id"] == tool)["releases"][0]
    a, b, _ = r["version"].split("-")[0].split(".")
    return f"{a}.{int(b) + n}.0" + ("" if r["channel"] == "stable" else f"-{r['channel']}.1")


def fixture(store, version, notes, minimum=None):
    d = io.BytesIO()
    with tarfile.open(fileobj=d, mode="w:gz") as t:
        for f in sorted((ROOT / "packages/launcher/tests/fixture").rglob("*")):
            if f.is_file() and f.name != ".DS_Store":
                b = f.read_text().replace("@VERSION@", version).encode()
                i = tarfile.TarInfo(f.relative_to(ROOT / "packages/launcher/tests/fixture").as_posix())
                i.size, i.mode = len(b), 0o644
                t.addfile(i, io.BytesIO(b))
    d, tag = d.getvalue(), f"fixture-v{version}"
    packages = {}
    for p, label in package.LABEL.items():
        n = f"Orsted-Fixture-{version}-{label}-extension.tar.gz"
        store.place(tag, n, d)
        packages[p] = {"minimumOS": {"macos-arm64": "14.0", "windows-x64": "10.0.17763"}[p], "required": [], "components": [{"id": "extension", "file": n, "url": address(tag, n), "sha256": hashlib.sha256(d).hexdigest(), "size": len(d), "installedSize": 4096, "kind": "archive", "target": "extension"}]}
    r = {"version": version, "bundleVersion": version, "channel": "stable", "date": "2026-12-25", "notes": package.text(notes), "known": [], "settings": 1, "premiere": {"minimum": "23.0"}, "packages": packages, **({"minimumLauncher": minimum} if minimum else {})}
    return {"schema": 2, "launcher": [], "tools": [{"id": "fixture", "name": "Orsted Fixture", "summary": "Only for the tests of the Launcher.", "icon": "fixture", "symbol": "scissors", "glyph": "M4 4 L12 12 M12 4 L4 12", "extensionId": "com.orsted.fixture", "support": {"macos": "Orsted/Fixture", "windows": "Orsted/Fixture"}, "open": {"macos": "open it from Window > Extensions.", "windows": "open it from Window > Extensions."}, "disposable": [], "userData": ["support/settings.json"], "releases": [r]}]}


class Launcher:
    def __init__(self, core, packages, env):
        self.p = subprocess.Popen([str(core), str(packages)], stdin=subprocess.PIPE, stdout=subprocess.PIPE, env=env)
        self.state, self.fatal, self.answers, self.count, self.steps = None, "", {}, 0, []
        self.gate = threading.Condition()
        threading.Thread(target=self.read, daemon=True).start()
        self.until(lambda: self.state or self.fatal, 30)

    def read(self):
        for l in self.p.stdout:
            m = json.loads(l)
            with self.gate:
                if m.get("event") == "state":
                    self.state, self.fatal = m.get("state") or self.state, m.get("fatal") or self.fatal
                elif m.get("event") == "progress":
                    self.steps.append((m["tool"], m["text"]))
                if "id" in m:
                    self.answers[m["id"]] = m
                self.gate.notify_all()

    def until(self, f, seconds):
        with self.gate:
            return self.gate.wait_for(f, seconds)

    def send(self, op, **m):
        self.count += 1
        self.p.stdin.write((json.dumps({"id": self.count, "op": op, **m}) + "\n").encode())
        self.p.stdin.flush()
        return self.count

    def ask(self, op, seconds=900, **m):
        n = self.send(op, **m)
        if not self.until(lambda: n in self.answers, seconds):
            return "no answer"
        return self.answers[n].get("error", "")

    def tool(self, name):
        return next((t for t in self.state["tools"] if t["id"] == name), {})

    def checked(self):
        return self.until(lambda: self.state["checkedAt"] and not self.state["checking"], 30)

    def close(self):
        self.p.stdin.close()
        self.p.wait(30)


def main():
    work, base_file, assets = Path(sys.argv[1]).resolve(), Path(sys.argv[2]), Path(sys.argv[3])
    shutil.rmtree(work, ignore_errors=True)
    work.mkdir(parents=True)
    public, store = keys(work), Store(work / "github")
    base = json.loads(base_file.read_text(encoding="utf-8"))
    base["launcher"] = []
    for t in base["tools"]:
        for r in t["releases"]:
            r["packages"] = {PLATFORM: r["packages"][PLATFORM]}
            for k in r["packages"][PLATFORM]["components"]:
                tag = f"{t['id']}-v{r['version']}"
                k["url"] = address(tag, k["file"])
                store.place(tag, k["file"], next(p for p in (assets / tag / k["file"], assets / k["file"]) if p.exists()))
    store.publish(base)
    core = build(work / ("orsted-core.exe" if WINDOWS else "orsted-core"), json.loads((ROOT / "release/versions.json").read_text(encoding="utf-8"))["launcher"]["version"], store.origin, public)
    home, bundled = work / "Usuário é 日本", work / "bundled"
    bundled.mkdir()
    (bundled / "manifest.json").write_text(json.dumps(base), encoding="utf-8")
    env = {**os.environ, "HOME": str(home)}
    data = home / "Library/Application Support"
    if WINDOWS:
        data, env = Path(os.environ["LOCALAPPDATA"]), dict(os.environ)
    home.mkdir(exist_ok=True)
    extensions = Path(os.environ["APPDATA"]) / "Adobe/CEP/extensions" if WINDOWS else data / "Adobe/CEP/extensions"
    opened = lambda: Launcher(core, bundled, env)
    stamps = lambda *ids: {i: (data / "Orsted/receipts" / f"{i}.json").read_text(encoding="utf-8") for i in ids}
    ours = {t["id"]: t["releases"][0]["version"] for t in base["tools"]}
    settings = {t["id"]: data / t["support"]["windows" if WINDOWS else "macos"] / t["userData"][0].split("/", 1)[1] for t in base["tools"]}
    settings["tracker"] = settings["tracker"].with_name("prefs.json")

    first, second, third = (ahead(base, "tracker", n) for n in (1, 2, 3))
    search, later_search, load = ahead(base, "quick-search", 1), ahead(base, "quick-search", 2), ahead(base, "downloader", 1)
    count = len(base["tools"])

    print("== A. An existing tool is updated")
    l = opened()
    l.checked()
    check("accepts the signed list", not l.state["checkError"] and (data / "Orsted/release-manifest.json").exists(), l.state["checkError"])
    for i in ours:
        check(f"installs {i} {ours[i]} from the catalog", l.ask("install", tool=i) == "" and l.tool(i)["installed"] == ours[i], l.tool(i).get("message"))
        settings[i].parent.mkdir(parents=True, exist_ok=True)
        settings[i].write_text('{"mine":"' + i + '"}')
    l.close()
    notes = ["Improved tracking accuracy on fast movement.", "The preview opens faster.", "Added a control for smoothing."]
    before = stamps("quick-search", "downloader")
    store.publish(later(store, base, "tracker", first, notes))
    launcher_state = data / "Orsted/launcher.json"
    s = json.loads(launcher_state.read_text(encoding="utf-8"))
    s["checkedAt"] -= 300
    launcher_state.write_text(json.dumps(s), encoding="utf-8")
    t0 = time.time()
    l = opened()
    ready = time.time() - t0
    check("the window has its tools before the check ends", ready < 5, ready)
    check("finds the update by itself when it opens", l.until(lambda: l.tool("tracker").get("update"), 30) and l.tool("tracker")["latest"] == first, l.tool("tracker"))
    check("with its release notes and the address of the full ones", l.tool("tracker")["notes"].split("\n")[1] == "- " + notes[1] and l.tool("tracker")["versions"][0]["page"].endswith("/releases/tag/tracker-v" + first))
    check("and installs nothing alone", l.tool("tracker")["installed"] == ours["tracker"])
    store.hits.clear()
    e = l.ask("install", tool="tracker", version=first)
    check("installs it", e == "" and l.tool("tracker")["installed"] == first and not l.tool("tracker")["update"], e)
    check("Premiere sees it", 'ExtensionBundleVersion="' + first.split("-")[0] + '"' in (extensions / "com.hostedcursor/CSXS/manifest.xml").read_text(encoding="utf-8"))
    check("the settings are the same", all(settings[i].read_text() == '{"mine":"' + i + '"}' for i in ours))

    print("== B. Independent versions")
    check("Quick Search and the Downloader were not touched", stamps("quick-search", "downloader") == before and all(l.tool(i)["installed"] == ours[i] and not l.tool(i)["update"] for i in ("quick-search", "downloader")))
    got = [h for h in store.hits if h.startswith("/release-assets")]
    check("only the part that changed was downloaded", len(got) == 1 and "extension" in got[0], got)

    print("== C. A new tool")
    check("it is not there yet", len(l.state["tools"]) == count)
    store.publish(fixture(store, "0.1.0", ["First version."]))
    check("the check finds it", l.ask("check", value=True) == "" and len(l.state["tools"]) == count + 1, len(l.state["tools"]))
    x = l.tool("fixture")
    check("as a new tool, with name, text and icon of the catalog", x["fresh"] and x["name"] == "Orsted Fixture" and x["symbol"] == "scissors" and x["glyph"] and x["state"] == "none" and x["summary"], x)
    check("the others are not new", not any(t["fresh"] for t in l.state["tools"] if t["id"] != "fixture"))
    check("installs", l.ask("install", tool="fixture") == "" and l.tool("fixture")["installed"] == "0.1.0" and (extensions / "com.orsted.fixture/client/index.html").exists())
    mine = data / "Orsted/Fixture/settings.json"
    mine.parent.mkdir(parents=True, exist_ok=True)
    mine.write_text("mine")
    store.publish(fixture(store, "0.2.0", ["Second version."]))
    l.ask("check", value=True)
    check("gets its own update", l.tool("fixture")["update"] and l.ask("install", tool="fixture") == "" and l.tool("fixture")["installed"] == "0.2.0")
    check("goes back", l.ask("rollback", tool="fixture") == "" and l.tool("fixture")["installed"] == "0.1.0" and mine.read_text() == "mine")
    store.publish(fixture(store, "0.3.0", ["Needs a newer Launcher."], "99.0.0"))
    l.ask("check", value=True)
    check("a version for a newer Launcher is explained", "needs Orsted Launcher 99.0.0" in l.tool("fixture")["hint"] and l.tool("fixture")["latest"] == "0.2.0" and l.ask("install", tool="fixture", version="0.3.0") != "", l.tool("fixture"))

    print("== F. Without network")
    l.close()
    store.online = False
    s = json.loads(launcher_state.read_text(encoding="utf-8"))
    s["checkedAt"] -= 300
    launcher_state.write_text(json.dumps(s), encoding="utf-8")
    t0 = time.time()
    l = opened()
    check("opens at once", time.time() - t0 < 5 and len(l.state["tools"]) == count + 1)
    check("says that GitHub was not reached", l.until(lambda: l.state["checkError"], 40) and "Installed tools keep working" in l.state["checkError"], l.state["checkError"])
    check("keeps the last list", l.tool("tracker")["installed"] == first and l.tool("fixture")["latest"] == "0.2.0")
    check("repairs from saved files", l.ask("repair", tool="quick-search", version=ours["quick-search"]) == "", l.tool("quick-search"))
    e = l.ask("install", tool="fixture", version="0.2.0")
    check("an update fails safely", e != "" and l.tool("fixture")["installed"] == "0.1.0", e)
    l.close()
    shutil.move(data / "Orsted/release-manifest.json", work / "saved.json")
    l = opened()
    check("without the saved list, the installed tools are still there", l.tool("fixture").get("installed") == "0.1.0" and l.tool("tracker")["installed"] == first, [t["id"] for t in l.state["tools"]])
    l.close()
    (work / "saved.json").write_text((work / "saved.json").read_text(encoding="utf-8").replace("0.2.0", "0.2.1"), encoding="utf-8")
    shutil.copy(work / "saved.json", data / "Orsted/release-manifest.json")
    l = opened()
    check("a saved list that was changed is not used", all(v["version"] != "0.2.1" for v in l.tool("fixture")["versions"]))
    store.online = True
    check("comes back with the network", l.ask("check", value=True) == "" and l.tool("fixture")["latest"] == "0.2.0" and not l.state["checkError"], l.state["checkError"])
    check("uninstalls the new tool", l.ask("uninstall", tool="fixture", keepData=False) == "" and not (extensions / "com.orsted.fixture").exists() and l.tool("fixture")["state"] == "none")

    print("== E. A broken download or installation")
    store.publish(later(store, base, "quick-search", search, ["Faster search."]))
    l.ask("check", value=True)
    f = next((store.folder / f"releases/quick-search-v{search}").iterdir())
    whole = f.read_bytes()
    f.write_bytes(whole[:900] + bytes([whole[900] ^ 1]) + whole[901:])
    e = l.ask("install", tool="quick-search")
    check("a changed file is refused", "integrity" in e and l.tool("quick-search")["installed"] == ours["quick-search"] and l.tool("quick-search")["state"] == "installed", e)
    f.write_bytes(whole)
    store.cut = "Quick-Search"
    check("an interrupted download continues", l.ask("install", tool="quick-search") == "" and l.tool("quick-search")["installed"] == search)
    ranges = [h for h in store.hits if f"quick-search-v{search}" in h]
    check("in more than one piece", len(ranges) >= 4, ranges)
    store.publish(later(store, base, "tracker", second, ["Something new."]))
    l.ask("check", value=True)
    l.steps.clear()
    l.send("install", tool="tracker")
    check("reaches the test of the new version", l.until(lambda: ("tracker", "Testing on this computer") in l.steps, 120))
    l.p.kill()
    l.p.wait()
    left = (data / "Orsted/journal.json").exists()
    l = opened()
    check("after the Launcher is killed there, the earlier version comes back", left and l.tool("tracker")["installed"] == first and l.tool("tracker")["state"] == "installed" and "previous version was restored" in l.state["banner"], [left, l.state["banner"], l.tool("tracker")["state"]])
    check("and it can be tried again", l.ask("install", tool="tracker") == "" and l.tool("tracker")["installed"] == second)

    print("== G. Earlier versions")
    e = l.ask("install", tool="tracker", version=ours["tracker"])
    check("goes to an earlier version", e == "" and l.tool("tracker")["installed"] == ours["tracker"] and l.tool("tracker")["update"], e)
    check("with the settings", settings["tracker"].read_text() == '{"mine":"tracker"}')
    l.ask("pin", tool="tracker", version=ours["tracker"])
    l.ask("updateAll")
    check("a pinned version stays", l.tool("tracker")["pinned"] and l.tool("tracker")["installed"] == ours["tracker"])
    l.close()
    l = opened()
    check("also after opening again", l.tool("tracker")["pinned"] and l.tool("tracker")["installed"] == ours["tracker"])
    catalog.change(catalog.Folder(store.catalog), lambda m: (catalog.pick(m, "tracker", second).update(withdrawn="It could lose keyframes."), (m, ["test"]))[1])
    l.ask("check", value=True)
    check("a withdrawn version is not offered", l.tool("tracker")["latest"] == first and any("Withdrawn" in v["reason"] for v in l.tool("tracker")["versions"]))
    l.close()

    print("== I. Two releases at the same time")
    results = []
    many = [fixture(store, f"1.{n}.0", [f"Number {n} of many."]) for n in range(4)] + [later(store, base, i, v, ["At the same time."]) for i, v in (("tracker", third), ("quick-search", later_search), ("downloader", load))]
    threads = [threading.Thread(target=lambda f=f: results.append(store.publish(f))) for f in many]
    [t.start() for t in threads]
    [t.join() for t in threads]
    m = json.loads(store.catalog.read_text(encoding="utf-8"))
    have = {(t["id"], r["version"]) for t in m["tools"] for r in t["releases"]}
    want = {(t["id"], r["version"]) for f in many for t in f["tools"] for r in t["releases"]}
    check("every one is in the catalog", len(results) == len(many) and want <= have, want - have)
    check("newest first", all(not catalog.newer(b["version"], a["version"]) for t in m["tools"] for a, b in zip(t["releases"], t["releases"][1:])))
    l = opened()
    l.ask("check", value=True)
    check("and the Launcher accepts it", not l.state["checkError"] and l.tool("downloader")["latest"] == load, l.state["checkError"])
    serial = m["serial"]
    check("publishing the same again changes nothing", store.publish(many[0])["serial"] == serial)
    other = copy.deepcopy(many[0])
    other["tools"][0]["releases"][0]["packages"][PLATFORM]["components"][0]["sha256"] = "0" * 64
    try:
        store.publish(other)
        check("other files under a published version are refused", False)
    except SystemExit as e:
        check("other files under a published version are refused", "already published with other files" in str(e), e)
    for i in ("tracker", "quick-search", "downloader"):
        l.ask("uninstall", tool=i, keepData=False)
    l.close()
    print(f"{passed}/{total}")
    return passed != total


if __name__ == "__main__":
    sys.exit(main())
