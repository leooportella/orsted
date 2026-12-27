import argparse
import datetime
import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.request
from pathlib import Path

import catalog
from package import LABEL, PREFIX

ROOT = Path(__file__).resolve().parent.parent
FORM = re.compile(r"\d+\.\d+\.\d+(-(rc|beta)\.\d+)?")
FIRST = {"tracker", "quick-search", "downloader"}
EMPTY_WORDS = re.compile(r"revolution|game.?chang|supercharg|unleash|unlock your|seamless|next.level|cutting.edge|blazing|state.of.the.art|bug fixes and (performance )?improvements|various (fixes|improvements)", re.I)
COMMIT = re.compile(r"\b[0-9a-f]{7,40}\b|#\d+|^(feat|fix|chore|refactor|docs|build|ci|test)(\(.+\))?:|\bmerge (branch|pull)\b", re.I)


def config():
    return json.loads((ROOT / "release/versions.json").read_text())


def stop(m):
    raise SystemExit(m)


def gh(*a, ok=True, **k):
    r = subprocess.run(["gh", *a], capture_output=True, text=True, **k)
    if ok and r.returncode:
        stop(f"gh {' '.join(a[:3])}: {r.stderr.strip()[:500]}")
    return r


def product(c, name):
    if name == "launcher":
        return {"id": "launcher", "name": "Orsted Launcher", **c["launcher"]}
    return next((t for t in c["tools"] if t["id"] == name), None) or stop(f"{name} is not in release/versions.json")


def releases(m, name):
    return m["launcher"] if name == "launcher" else next((t["releases"] for t in m["tools"] if t["id"] == name), [])


def tag(name, version):
    return f"{PREFIX}{name}-v{version}"


def problems(c, names, m):
    out = []
    for name in names:
        p = product(c, name)
        v, say = p["version"], lambda s, n=p["name"]: out.append(f"{n}: {s}")
        if not FORM.fullmatch(v):
            say(f"{v} is not a version such as 1.4.0 or 1.4.0-rc.1")
            continue
        kind = v.partition("-")[2].split(".")[0] or "stable"
        if p["channel"] != kind:
            say(f"version {v} belongs in the {kind} channel, not {p['channel']}")
        known = [r["version"] for r in releases(m, name)]
        if v not in known and any(not catalog.newer(v, k) for k in known):
            say(f"{v} is not newer than {known[0]}, which is published")
        try:
            day = datetime.date.fromisoformat(p["date"])
            if v not in known and abs((datetime.date.today() - day).days) > 7:
                say(f"the date is {p['date']}. Use the day of this release")
        except ValueError:
            say(f"{p['date']} is not a date")
        notes = p["notes"]
        if not isinstance(notes, list) or not 1 <= len(notes) <= 8:
            say("write 1 to 8 release notes")
            notes = []
        for n in notes:
            if not 12 <= len(n) <= 160 or not n.endswith(".") or not (n[0].isupper() or n[0].isdigit()):
                say(f"a note must be one sentence of up to 160 characters: {n!r}")
            if COMMIT.search(n):
                say(f"a note reads like a commit: {n!r}")
            if EMPTY_WORDS.search(n):
                say(f"a note does not say what changed: {n!r}")
        if f"### {p['name']} {v}\n" not in (ROOT / "CHANGELOG.md").read_text():
            say(f'CHANGELOG.md has no "### {p["name"]} {v}"')
        if name == "launcher":
            if set(p["minimumOS"]) != set(LABEL):
                say("both systems are required")
            continue
        if set(p["packages"]) != set(LABEL):
            say("both macOS and Windows packages are required")
        folder = ROOT / "packages" / p["extension"] / "extension"
        if f'ExtensionBundleVersion="{v.split("-")[0]}"' not in (folder / "CSXS/manifest.xml").read_text():
            say(f"CSXS/manifest.xml does not have version {v.split('-')[0]}")
        if not any(f"'{v}'" in f.read_text() for f in (folder / "client").glob("*.js")):
            say(f"the panel does not say that it is version {v}")
        for f in (ROOT / "packages" / p["extension"] / "engine").glob("*/__init__.py"):
            said = re.search(r'^VERSION = "([^"]+)"', f.read_text(), re.M)
            if said and said[1] != v:
                say(f"the engine says that it is version {said[1]}")
        need = p.get("minimumLauncher")
        if need and catalog.newer(need, c["launcher"]["version"]):
            say(f"needs Launcher {need}, but the Launcher is {c['launcher']['version']}")
        if need and "launcher" not in names and need not in [r["version"] for r in m["launcher"]]:
            say(f"needs Launcher {need}, which is not published. Publish it first or together")
        if name not in FIRST:
            if not (p.get("symbol") and p.get("glyph")):
                say("a new tool needs symbol (macOS) and glyph (Windows) for its icon")
            if not (ROOT / "packages" / p["extension"] / "tests/release.mjs").exists():
                say(f"a new tool needs packages/{p['extension']}/tests/release.mjs, which the release runs on both systems")
    return out


def compose(m, fragment, versions=1):
    tools = json.loads(json.dumps(catalog.merge(m, fragment)[0]))["tools"]
    for t in tools:
        t["releases"] = [r for r in t["releases"] if not r.get("withdrawn")][:versions]
    return [t for t in tools if t["releases"] and not t.get("retired")]


def fragment_of(names):
    parts = {"schema": catalog.SCHEMA, "launcher": [], "tools": []}
    with tempfile.TemporaryDirectory() as w:
        out = Path(w) / "m.json"
        subprocess.run([sys.executable, str(ROOT / "build/manifest.py"), "--draft", "--out", str(out), *([] if "launcher" in names else ["--without-launcher"])], check=True, stdout=subprocess.DEVNULL)
        m = json.loads(out.read_text())
    parts["tools"] = [t for t in m["tools"] if t["id"] in names]
    parts["launcher"] = m["launcher"]
    for name in names:
        r = releases(parts, name)
        if len(r) != 1 or set(r[0]["packages"]) != set(LABEL):
            stop(f"{name} was not built for both systems")
    return parts


def files(fragment):
    for t in fragment["tools"]:
        for r in t["releases"]:
            for platform, p in r["packages"].items():
                for k in p["components"]:
                    yield t["id"], r, ROOT / "dist" / platform / "Packages" / k["file"], k
    for r in fragment["launcher"]:
        for platform, p in r["packages"].items():
            yield "launcher", r, ROOT / "dist" / platform / p["file"], p


def state(repository, name):
    r = gh("release", "view", name, "-R", repository, "--json", "isDraft,databaseId,assets", ok=False)
    return json.loads(r.stdout) if r.returncode == 0 else None


def compare(repository, fragment, extra=None):
    bad, seen = [], {}
    for name, r, _, k in files(fragment):
        t = tag(name, r["version"])
        if t not in seen:
            s = state(repository, t)
            seen[t] = {x["name"]: x for x in s["assets"]} if s else {}
        x = seen[t].get(k["file"])
        want = f"https://github.com/{repository}/releases/download/{t}/{k['file']}"
        if k["url"] != want:
            bad.append(f"{k['file']}: the address in the list is {k['url']}")
        elif not x:
            bad.append(f"{k['file']}: not on GitHub")
        elif x["state"] != "uploaded" or x["size"] != k["size"] or x.get("digest") != "sha256:" + k["sha256"]:
            bad.append(f"{k['file']}: GitHub has other bytes")
    for t in seen:
        if "SHA256SUMS.txt" not in seen[t]:
            bad.append(f"{t}: no SHA256SUMS.txt")
    return bad, len(seen)


def upload(fragment, commit):
    c = config()
    repository, source = c["repository"], sorted((ROOT / "dist").glob("Orsted-Third-Party-Source-*.tar.gz"))[-1:]
    groups = {}
    for name, r, path, k in files(fragment):
        groups.setdefault(name, (r, {}))[1][k["file"]] = path
    for name, (r, parts) in groups.items():
        t, p = tag(name, r["version"]), product(c, name)
        s = state(repository, t)
        if s and not s["isDraft"]:
            stop(f"{t} is already published. Give this build a new version.")
        if name in ("tracker", "downloader"):
            if not source:
                stop("Run build/source.sh first")
            parts[source[0].name] = source[0]
        known = "".join(f"\n- {x}" for x in r.get("known", []))
        notes = f"## What's new\n\n{r['notes']}\n" + (f"\n## Known limits\n{known}\n" if known else "")
        if name == "launcher":
            notes += "\n## Download\n\n- **Windows 10 (1809 or later) and 11, 64-bit:** the `.exe` file\n- **macOS 14 or later, Apple silicon:** the `.dmg` file\n\nThe installers are not signed with a paid certificate, so the system asks you to confirm. The README explains the steps.\n"
        else:
            notes += "\nThese are the files that Orsted Launcher downloads. To install Orsted, get the Launcher instead.\n"
        if s:
            gh("release", "delete", t, "-R", repository, "--yes")
        with tempfile.TemporaryDirectory() as w:
            sums = Path(w) / "SHA256SUMS.txt"
            sums.write_text("".join(f"{hashlib.sha256(f.read_bytes()).hexdigest()}  {n}\n" for n, f in sorted(parts.items())))
            (Path(w) / "notes.md").write_text(notes)
            pre = [] if r["channel"] == "stable" else ["--prerelease"]
            gh("release", "create", t, "-R", repository, "--draft", "--target", commit, "--title", f"{p['name']} {r['version']}", "--notes-file", str(Path(w) / "notes.md"), *pre, *(["--latest=false"] if name != "launcher" else []), str(sums))
            for f in parts.values():
                for n in range(4):
                    if gh("release", "upload", t, "-R", repository, "--clobber", str(f), ok=n == 3).returncode == 0:
                        break
        print(f"draft: {t}, {len(parts) + 1} files")


def given(c, repository, f, names, commit):
    have = [t["id"] for t in f["tools"]] + (["launcher"] if f["launcher"] else [])
    if sorted(have) != sorted(set(names)):
        stop(f"The build has {', '.join(have)}, not {', '.join(names)}")
    for name in have:
        r = releases(f, name)
        if len(r) != 1 or r[0]["version"] != product(c, name)["version"] or set(r[0]["packages"]) != set(LABEL):
            stop(f"{name}: the build has another version, or not both systems")
        t = tag(name, r[0]["version"])
        s = json.loads(gh("release", "view", t, "-R", repository, "--json", "isDraft,targetCommitish").stdout)
        if s["targetCommitish"] != commit:
            stop(f"{t} was built from {s['targetCommitish'][:7]}, not from {commit[:7]}")
    print("built from this commit:", ", ".join(have))


def fetch(m, name, version, platform, out, repository):
    r = next(r for r in releases(m, name) if r["version"] == version)
    for k in r["packages"][platform]["components"]:
        to = out / k["file"]
        if to.exists():
            continue
        t = k["url"].split("/releases/download/")[1].split("/")[0]
        gh("release", "download", t, "-R", repository, "-p", k["file"], "-D", str(out))
        if hashlib.sha256(to.read_bytes()).hexdigest() != k["sha256"]:
            stop(f"{k['file']} has another checksum")


def reach(url, size):
    q = urllib.request.Request(url, headers={"User-Agent": "orsted-verify", "Range": f"bytes={size - 1}-"})
    with urllib.request.urlopen(q, timeout=60) as r:
        return r.status == 206 and len(r.read()) == 1


def publish(repository, f):
    if PREFIX:
        stop("A rehearsal is never published")
    if json.loads(gh("repo", "view", repository, "--json", "isPrivate").stdout)["isPrivate"]:
        stop("The repository is private, so nobody could download this. Nothing was published.")
    order = [*(t["id"] for t in f["tools"]), *(["launcher"] if f["launcher"] else [])]
    for name in order:
        t = tag(name, releases(f, name)[0]["version"])
        if state(repository, t)["isDraft"]:
            gh("release", "edit", t, "-R", repository, "--draft=false", "--latest" if name == "launcher" and releases(f, name)[0]["channel"] == "stable" else "--latest=false")
        print("published:", t)
    for name, r, _, k in files(f):
        for n in range(6):
            try:
                if reach(k["url"], k["size"]):
                    break
            except (urllib.error.URLError, TimeoutError) as e:
                print(f"{k['file']}: {e}", file=sys.stderr)
            time.sleep(5 * (n + 1))
        else:
            stop(f"{k['file']} cannot be downloaded without an account. The catalog was not changed.")
    print("every file can be downloaded without an account")


def main():
    a = argparse.ArgumentParser(description="The steps of a release. The Release workflow runs them. See docs/RELEASING.md.")
    a.add_argument("--branch", default="main", help="branch of the catalog")
    s = a.add_subparsers(dest="do", required=True)
    x = s.add_parser("check", help="is everything ready to release these products?")
    x.add_argument("products", nargs="+")
    x = s.add_parser("fragment", help="describe the packages in dist/")
    x.add_argument("products", nargs="+")
    x.add_argument("--out", default="dist/fragment.json")
    x = s.add_parser("bundled", help="write the list that goes inside the Launcher")
    x.add_argument("--fragment")
    x = s.add_parser("upload", help="create the drafts")
    x.add_argument("fragment")
    x.add_argument("--commit", required=True)
    x = s.add_parser("given", help="do these drafts belong to this commit and these products?")
    x.add_argument("fragment")
    x.add_argument("products", nargs="+")
    x.add_argument("--commit", required=True)
    x = s.add_parser("verify", help="compare the drafts with the build")
    x.add_argument("fragment")
    x = s.add_parser("collect", help="put every tool for one system in a folder, as the Launcher needs them")
    x.add_argument("fragment")
    x.add_argument("platform", choices=list(LABEL))
    x.add_argument("--out", required=True)
    x.add_argument("--earlier", help="folder for the versions before this release")
    x = s.add_parser("publish", help="make the drafts public")
    x.add_argument("fragment")
    a = a.parse_args()
    c = config()
    repository = c["repository"]
    place = catalog.GitHub(repository, a.branch)
    if a.do == "check":
        names = list(dict.fromkeys(a.products))
        m, _ = place.read()
        bad = problems(c, names, m)
        for name in names:
            s = state(repository, tag(name, product(c, name)["version"]))
            if s and not s["isDraft"] and product(c, name)["version"] in [r["version"] for r in releases(m, name)]:
                bad.append(f"{name} {product(c, name)['version']} is already published")
        if bad:
            stop("\n".join(["Not ready:", *("- " + b for b in bad)]))
        for name in names:
            p = product(c, name)
            print(f"{p['name']} {(releases(m, name) or [{'version': 'new'}])[0]['version']} -> {p['version']} ({p['channel']})")
            print("\n".join("  - " + n for n in p["notes"]))
        return
    if a.do == "fragment":
        out = Path(a.out)
        out.write_text(json.dumps(fragment_of(a.products), indent=1, ensure_ascii=False) + "\n")
        print(out)
        return
    if a.do == "bundled":
        m, _ = place.read()
        f = json.loads(Path(a.fragment).read_text()) if a.fragment else {"schema": 2, "launcher": [], "tools": []}
        for platform in LABEL:
            d = ROOT / "dist" / platform / "Packages"
            d.mkdir(parents=True, exist_ok=True)
            tools = compose(m, f)
            (d / "manifest.json").write_text(catalog.text({"schema": 2, "launcher": [], "tools": tools}))
        print("bundled:", ", ".join(f"{t['id']} {t['releases'][0]['version']}" for t in tools) or "nothing")
        return
    f = json.loads(Path(a.fragment).read_text())
    if a.do == "upload":
        upload(f, a.commit)
        return
    if a.do == "given":
        given(c, repository, f, a.products, a.commit)
        return
    if a.do == "collect":
        m, _ = place.read()
        out = Path(a.out)
        for d, tools in ((out, compose(m, f)), (Path(a.earlier) if a.earlier else None, compose(m, {"schema": 2, "launcher": [], "tools": []}, 9))):
            if d is None:
                continue
            shutil.rmtree(d, ignore_errors=True)
            d.mkdir(parents=True)
            keep = []
            for t in tools:
                new = [r["version"] for x in f["tools"] if x["id"] == t["id"] for r in x["releases"]]
                t["releases"] = [r for r in t["releases"] if d == out or r["version"] not in new][:1]
                if not t["releases"]:
                    continue
                fetch({"tools": [t], "launcher": []}, t["id"], t["releases"][0]["version"], a.platform, d, repository)
                for k in t["releases"][0]["packages"][a.platform]["components"]:
                    k.pop("url")
                t["releases"][0]["packages"] = {a.platform: t["releases"][0]["packages"][a.platform]}
                keep.append(t)
                print(f"{d.name}: {t['id']} {t['releases'][0]['version']}")
            (d / "manifest.json").write_text(catalog.text({"schema": 2, "launcher": [], "tools": keep}))
        if a.earlier:
            now, past = (json.loads((x / "manifest.json").read_text()) for x in (out, Path(a.earlier)))
            for t in now["tools"]:
                for old in (r for x in past["tools"] if x["id"] == t["id"] == "quick-search" for r in x["releases"] if r["version"] != t["releases"][0]["version"]):
                    t["releases"].append(old)
                    for k in old["packages"][a.platform]["components"]:
                        shutil.copy(Path(a.earlier) / k["file"], out / k["file"])
            (out / "manifest.json").write_text(catalog.text(now))
        return
    bad, n = compare(repository, f)
    if bad:
        stop("\n".join(["The files on GitHub are not the ones that were built:", *("- " + b for b in bad)]))
    print(f"{n} releases have exactly the files that were built")
    if a.do == "publish":
        publish(repository, f)


if __name__ == "__main__":
    main()
