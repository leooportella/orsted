import argparse
import hashlib
import json
import sys
from pathlib import Path

from package import PREFIX, text

ROOT = Path(__file__).resolve().parent.parent
PLATFORMS = {"macos-arm64": "dmg", "windows-x64": "exe"}
LABEL = {"macos-arm64": "macOS-arm64", "windows-x64": "Windows-x64"}


def stop(m):
    raise SystemExit(m)


def sha(p):
    h = hashlib.sha256()
    with open(p, "rb") as f:
        while b := f.read(1 << 22):
            h.update(b)
    return h.hexdigest()


def add(releases, new, name):
    old = next((r for r in releases if r["version"] == new["version"]), None)
    if old is None:
        releases.insert(0, new)
        return
    for platform, p in new["packages"].items():
        if old["packages"].get(platform, p) != p:
            stop(f"{name} {new['version']} for {platform} is already in the manifest with other files. Give the new build a new version.")
        old["packages"][platform] = p
    if "known" in old:
        old["known"] += [k for k in new.get("known", []) if k not in old["known"]]


def main():
    a = argparse.ArgumentParser(description="Adds the packages in dist/ to the release manifest. Published versions are never replaced.")
    a.add_argument("--out", default=str(ROOT / "release/release-manifest.json"))
    a.add_argument("--draft", action="store_true", help="start again from an empty manifest, before anything is published")
    a.add_argument("--without-launcher", action="store_true")
    a = a.parse_args()
    config, out = json.loads((ROOT / "release/versions.json").read_text()), Path(a.out)
    m = {"schema": 2, "launcher": [], "tools": []} if a.draft or not out.exists() else json.loads(out.read_text())
    launcher, version = config["launcher"], config["launcher"]["version"]
    found = 0
    for platform, kind in PLATFORMS.items():
        d = ROOT / "dist" / platform
        if (d / "Packages/manifest.json").exists():
            found += 1
            for t in json.loads((d / "Packages/manifest.json").read_text())["tools"]:
                now = next((x for x in m["tools"] if x["id"] == t["id"]), None)
                if now is None:
                    m["tools"].append(t)
                    continue
                add(now["releases"], t["releases"][0], t["name"])
                now.update({k: v for k, v in t.items() if k != "releases"})
        f = d / f"Orsted-Launcher-{version}-{LABEL[platform]}.{kind}"
        if f.exists() and not a.without_launcher:
            url = f"https://github.com/{config['repository']}/releases/download/{PREFIX}launcher-v{version}/{f.name}"
            package = {"file": f.name, "url": url, "sha256": sha(f), "size": f.stat().st_size, "minimumOS": launcher["minimumOS"][platform]}
            add(m["launcher"], {"version": version, "channel": launcher["channel"], "date": launcher["date"], "notes": text(launcher["notes"]), "packages": {platform: package}}, "Orsted Launcher")
    if not found and not m["launcher"]:
        stop("There are no packages in dist/. Run build/package.py first.")
    for t in m["tools"]:
        for r in t["releases"]:
            missing = set(PLATFORMS) - set(r["packages"])
            if missing:
                print(f"note: {t['name']} {r['version']} has no package for {', '.join(sorted(missing))}", file=sys.stderr)
    out.write_text(json.dumps(m, indent=1, ensure_ascii=False) + "\n")
    print(out)


if __name__ == "__main__":
    main()
