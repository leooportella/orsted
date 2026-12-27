import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
LOCKS = ["packages/tracker/install/requirements.lock", "packages/tracker/install/requirements-windows.lock", "packages/downloader/install/requirements.lock"]
ALLOWED = {
    "Apache-2.0", "MIT", "MIT-CMU", "BSD-2-Clause", "BSD-3-Clause", "0BSD", "ISC", "Zlib", "PSF-2.0", "Unlicense", "blessing", "bzip2-1.0.6", "CC0-1.0", "BSL-1.0", "ZPL-2.1", "CPL-1.0",
    "MPL-2.0", "LGPL-2.0-or-later", "LGPL-2.1-or-later", "X11-distribute-modifications-variant",
    "Apache-2.0 WITH LLVM-exception", "GPL-3.0-or-later WITH GCC-exception-3.1", "LicenseRef-Microsoft-Visual-Studio-Redistributable", "LicenseRef-Intel-Developer-Tools",
}
BEGIN, END = "<!-- dependencies: begin -->", "<!-- dependencies: end -->"


def table(rows, head):
    line = lambda c: "| " + " | ".join(c) + " |"
    return "\n".join([line(head), "|" + "---|" * len(head), *map(line, rows)])


def text(data):
    system = lambda d: "both" if len(d["platforms"]) > 1 else {"macos": "macOS", "windows": "Windows"}[d["platforms"][0]]
    names = {"tracker": "Tracker", "downloader": "Downloader", "launcher": "Launcher"}
    used = lambda d: ", ".join(names[t] for t in d["tools"])
    a = [[f"[{d['name']}]({d['source']})", d["version"], d["license"], d["copyright"], used(d), system(d), d["use"], f"[text]({d['text']})" if d["text"] else ""] for d in data["components"]]
    b = [[f"[{d['name']}]({d['source']})", d["version"], d["license"], used(d), system(d), d.get("note", "")] for d in data["python"]]
    return "\n\n".join([BEGIN, "## Programs, libraries and models", table(a, ["Component", "Version", "License", "Copyright", "Tool", "System", "How it is used", "License text"]), "## Python packages", "The license texts are inside each package, in its `*.dist-info` folder. `antlr4-python3-runtime` has none, so its text is in [licenses/antlr4.txt](licenses/antlr4.txt).", table(b, ["Package", "Version", "License", "Tool", "System", "Notes"]), END])


def main():
    data = json.loads((ROOT / "licenses/dependencies.json").read_text())
    bad = []
    listed = {d["name"].lower(): d["version"] for d in data["python"]}
    locked = {}
    for f in LOCKS:
        locked.update({n.lower(): v for n, v in re.findall(r"(?m)^([A-Za-z0-9_.-]+)==([^ ]+)", (ROOT / f).read_text())})
    for n in sorted(set(listed) | set(locked)):
        if listed.get(n) != locked.get(n):
            bad.append(f"{n}: inventory {listed.get(n)}, lock file {locked.get(n)}")
    for d in data["components"] + data["python"]:
        for part in re.split(r" AND | OR ", d["license"]):
            if part not in ALLOWED:
                bad.append(f"{d['name']}: {part} needs a decision before it is distributed")
        t = d["text"]
        if t and not t.startswith("in the package") and not (ROOT / t).is_file():
            bad.append(f"{d['name']}: missing {t}")
    go = (ROOT / "packages/launcher/core/go.mod").read_text()
    for d in data["components"]:
        if d["name"].startswith("golang.org/") and f"{d['name']} v{d['version']}" not in go:
            bad.append(f"{d['name']}: version differs from go.mod")
        for f in filter(None, d.get("build", "").split(", ")):
            if d["version"] not in (ROOT / f).read_text():
                bad.append(f"{d['name']}: version differs from {f}")
    p = ROOT / "THIRD_PARTY_NOTICES.md"
    now = p.read_text()
    want = re.sub(re.escape(BEGIN) + ".*" + re.escape(END), lambda _: text(data), now, flags=re.S)
    if "--write" in sys.argv:
        p.write_text(want)
    elif want != now:
        bad.append("THIRD_PARTY_NOTICES.md is out of date. Run python3 build/licenses.py --write")
    print("\n".join(bad) or f"{len(data['components'])} components and {len(data['python'])} Python packages match, all with accepted licenses")
    return bool(bad)


if __name__ == "__main__":
    sys.exit(main())
