import argparse
import hashlib
import json
import sys
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


def files(m):
    for t in m["tools"]:
        for r in (r for r in t["releases"] if not r.get("withdrawn")):
            for p in r["packages"].values():
                for c in p["components"]:
                    yield f"{t['id']}-v{r['version']}", c
    for r in (r for r in m["launcher"] if not r.get("withdrawn")):
        for p in r["packages"].values():
            yield f"launcher-v{r['version']}", p


def fetch(url):
    h, n = hashlib.sha256(), 0
    with urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": "orsted-verify"}), timeout=60) as r:
        while b := r.read(1 << 20):
            h.update(b)
            n += len(b)
    return n, h.hexdigest()


def compare(m, repository):
    done = {}
    for tag, f in files(m):
        want = f"https://github.com/{repository}/releases/download/{tag}/{urllib.parse.quote(f['file'])}"
        if f.get("url") != want:
            yield f["file"], f"wrong address: {f.get('url')}"
            continue
        if want not in done:
            try:
                done[want] = fetch(want)
            except (urllib.error.URLError, TimeoutError) as e:
                done[want] = e
        yield f["file"], "" if done[want] == (f["size"], f["sha256"]) else done[want]


def good(x):
    return x[1] == ""


def main():
    a = argparse.ArgumentParser(description="Downloads every file in the catalog without an account and compares it. It works at any time after publication.")
    a.add_argument("manifest", nargs="?", default=str(ROOT / "release/release-manifest.json"))
    a = a.parse_args()
    m, repository = json.loads(Path(a.manifest).read_text()), json.loads((ROOT / "release/versions.json").read_text())["repository"]
    count = bad = 0
    for x in compare(m, repository):
        count += 1
        bad += not good(x)
        print("ok   " if good(x) else "FAIL ", *x)
    print(f"{count} files, {bad} problems")
    return bool(bad)


if __name__ == "__main__":
    sys.exit(main())
