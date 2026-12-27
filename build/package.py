import argparse
import gzip
import hashlib
import io
import json
import os
import re
import shutil
import subprocess
import tarfile
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
VENDOR = Path(os.environ.get("ORSTED_VENDOR", ROOT / "vendor"))
STAMP = 1798070400
PRIVATE = [str(p).encode(c) for p in {ROOT, VENDOR} for c in ("utf-8", "utf-16-le")]
MODELS = {
    "model-sam2": ("sam2.1_hiera_small.pt", "https://dl.fbaipublicfiles.com/segment_anything_2/092824/sam2.1_hiera_small.pt", "6d1aa6f30de5c92224f8172114de081d104bbd23dd9dc5c58996f0cad5dc4d38"),
    "model-tapir": ("bootstapir_checkpoint_v2.pt", "https://storage.googleapis.com/dm-tapnet/bootstap/bootstapir_checkpoint_v2.pt", "8493c7a69e02c85b9382fbb3c7b8b539b36bc08ede744b9e99feb739a0129f4b"),
}
DOTNET = {"DOTNET_CLI_TELEMETRY_OPTOUT": "1", "DOTNET_NOLOGO": "1", "DOTNET_CLI_UI_LANGUAGE": "en"}
PREFIX = os.environ.get("ORSTED_TAG_PREFIX", "")
LABEL = {"macos-arm64": "macOS-arm64", "windows-x64": "Windows-x64"}


def text(notes):
    return notes if isinstance(notes, str) else "\n".join("- " + n for n in notes)


def facts(tool):
    keep = ("id", "name", "summary", "icon", "extensionId", "support", "open", "disposable", "userData")
    return {**{k: tool[k] for k in keep}, **{k: tool[k] for k in ("symbol", "glyph", "retired") if tool.get(k)}}


def run(*a, **k):
    env = {**os.environ, "COPYFILE_DISABLE": "1", **k.pop("env", {})}
    return subprocess.run([str(x) for x in a], check=True, env=env, **k)


def sha(p):
    h = hashlib.sha256()
    with open(p, "rb") as f:
        while b := f.read(1 << 22):
            h.update(b)
    return h.hexdigest()


def pack(folder, out, level=9):
    names = []
    for base, dirs, files in os.walk(folder):
        for n in list(dirs):
            if os.path.islink(os.path.join(base, n)):
                files.append(n)
                dirs.remove(n)
        names += [os.path.relpath(os.path.join(base, n), folder) for n in files if n != ".DS_Store"]
        if not dirs and not files and base != str(folder):
            names.append(os.path.relpath(base, folder))
    size = 0
    with open(out, "wb") as raw, gzip.GzipFile("", "wb", level, raw, 0) as z, tarfile.open(fileobj=z, mode="w", format=tarfile.PAX_FORMAT) as t:
        for n in sorted(names):
            p = os.path.join(folder, n)
            i = t.gettarinfo(p, n.replace(os.sep, "/"))
            i.uid = i.gid = 0
            i.uname = i.gname = ""
            i.mtime = STAMP
            i.mode = 0o755 if i.isdir() or i.mode & 0o111 else 0o644
            if i.isreg():
                size += i.size
                with open(p, "rb") as f:
                    data = f.read()
                if any(w in data for w in PRIVATE):
                    raise SystemExit(f"{n} contains a path of this computer")
                t.addfile(i, io.BytesIO(data))
            else:
                t.addfile(i)
    return max(size, 1)


def model(key):
    name, url, want = MODELS[key]
    p = VENDOR / "models" / name
    if not p.exists():
        p.parent.mkdir(parents=True, exist_ok=True)
        run("curl", "-fL", "--retry", "8", "--retry-all-errors", "-sS", "-o", f"{p}.part", url)
        os.replace(f"{p}.part", p)
    if sha(p) != want:
        raise SystemExit(f"Checksum mismatch: {name}")
    return p


def signer():
    p = VENDOR / "ZXPSignCmd"
    if not p.exists():
        run("bash", ROOT / "build/zxpsign.sh")
    cert, secret = VENDOR / "orsted-dev.p12", VENDOR / "orsted-dev.pass"
    if not cert.exists():
        secret.write_text(os.urandom(16).hex())
        secret.chmod(0o600)
        run(p, "-selfSignedCert", "BR", "SP", "Orsted", "Orsted development", secret.read_text(), cert, "-validityDays", "3650")
    return p, cert, secret.read_text().strip()


def extension(tool, platform, work):
    name, version = tool["extension"], tool["version"]
    source, windows = ROOT / "packages" / name / "extension", platform.startswith("windows")
    manifest = (source / "CSXS/manifest.xml").read_text()
    bundle, sample = version.split("-")[0], tool.get("sampleOf")
    if sample:
        manifest = manifest.replace(sample.split("-")[0], bundle)
    if f'ExtensionBundleVersion="{bundle}"' not in manifest:
        raise SystemExit(f"{name}: CSXS/manifest.xml does not have version {bundle}")
    dest = work / name
    shutil.copytree(source, dest, ignore=shutil.ignore_patterns(".DS_Store", ".debug", "bin"))
    shutil.copy(ROOT / "THIRD_PARTY_NOTICES.md", dest / "THIRD-PARTY-NOTICES.md")
    shutil.copy(ROOT / "LICENSE", dest / "LICENSE.txt")
    shutil.copytree(ROOT / "licenses", dest / "licenses", ignore=shutil.ignore_patterns("*.json", ".DS_Store"))
    if sample:
        (dest / "CSXS/manifest.xml").write_text(manifest)
        for f in dest.glob("client/*.js"):
            f.write_text(f.read_text().replace(f"'{sample}'", f"'{version}'"))
    if tool.get("window"):
        app = tool["window"]["name"]
        out = dest / "bin"
        if windows:
            run("dotnet", "build", ROOT / "packages" / name / "windows", "-c", "Release", "-o", work / (name + "-bin"), "-v", "quiet", f"-p:Version={version}", "-p:IncludeSourceRevisionInInformationalVersion=false", env=DOTNET)
            out.mkdir()
            for f in (app + ".exe", app + ".exe.config"):
                shutil.copy(work / (name + "-bin") / f, out / f)
        else:
            run("bash", ROOT / tool["window"]["macos"] if "/" in tool["window"]["macos"] else ROOT / "build" / tool["window"]["macos"], version)
            shutil.copytree(source / "bin" / (app + ".app"), out / (app + ".app"), symlinks=True)
            shutil.rmtree(source / "bin")
    tool_, cert, secret = signer()
    zxp = work / (name + ".zxp")
    quiet = {"stdout": subprocess.DEVNULL}
    run(tool_, "-sign", dest, zxp, cert, secret, **quiet)
    run(tool_, "-verify", zxp, **quiet)
    signed = work / (name + "-signed")
    run("unzip", "-q", zxp, "-d", signed)
    for f in signed.rglob("Contents/MacOS/*"):
        f.chmod(0o755)
    for app in signed.glob("bin/*.app"):
        run("codesign", "--verify", "--strict", app)
    return signed


def folders(tool, platform, work):
    windows = platform.startswith("windows")
    got = {"extension": extension(tool, platform, work)}
    if tool["id"] == "tracker":
        shutil.copytree(ROOT / "packages/tracker/engine", work / "engine", ignore=shutil.ignore_patterns("__pycache__", ".DS_Store"))
        got["engine"] = work / "engine"
        locks = [ROOT / "build/tracker-runtime.sh", ROOT / "build/neutral.sh", ROOT / "build/pyav-macos.sh", ROOT / "build/pyav-windows.ps1", ROOT / "build/tracker-ffmpeg.sh", ROOT / "packages/tracker/install" / ("requirements-windows.lock" if windows else "requirements.lock")]
        key = hashlib.sha256("".join(sha(p) for p in locks).encode()).hexdigest()[:12]
        runtime = VENDOR / f"tracker-runtime-{platform}-{key}"
        if not runtime.exists():
            run("bash", ROOT / "build/tracker-runtime.sh", "windows" if windows else "macos", str(runtime) + ".part")
            os.replace(str(runtime) + ".part", runtime)
        got["runtime"] = runtime
    if tool["id"] == "downloader":
        run("bash", ROOT / "build" / ("downloader-engine-windows.sh" if windows else "downloader-engine.sh"), work / "download")
        for c in ("runtime", "tools", "engine"):
            got[c] = work / "download" / c
    script = ROOT / "packages" / tool["extension"] / "build.sh"
    if script.exists():
        run("bash", script, platform, work / "parts")
        got.update({c: work / "parts" / c for c, _, _ in tool["packages"][platform]["components"] if c != "extension"})
    return got


def build(tool, config, platform, out):
    p = tool["packages"][platform]
    base = f"https://github.com/{config['repository']}/releases/download/{PREFIX}{tool['id']}-v{tool['version']}/"
    parts = []
    with tempfile.TemporaryDirectory() as w:
        got = folders(tool, platform, Path(w))
        for cid, kind, target in p["components"]:
            if kind == "file":
                source = model(cid)
                file, size = source.name, source.stat().st_size
                shutil.copy(source, out / file)
            else:
                file = f"{tool['name'].replace(' ', '-')}-{tool['version']}-{LABEL[platform]}-{cid}.tar.gz"
                size = pack(got[cid], out / file, 6 if cid == "runtime" else 9)
            parts.append({"id": cid, "file": file, "url": base + file, "sha256": sha(out / file), "size": (out / file).stat().st_size, "installedSize": size, "kind": kind, "target": target})
            print(f"{file}  {(out / file).stat().st_size / 1e6:.1f} MB")
    known = tool.get("known", {})
    package = {"minimumOS": config["launcher"]["minimumOS"][platform], "components": parts, "required": p["required"], **({"obsolete": p["obsolete"]} if p.get("obsolete") else {}), **({"selfTest": p["selfTest"]} if p.get("selfTest") else {})}
    return {"version": tool["version"], "bundleVersion": tool["version"].split("-")[0], "channel": tool["channel"], "date": tool["date"], "notes": text(tool["notes"]), "known": known.get("*", []) + known.get(platform, []), "settings": tool["settings"], "premiere": tool["premiere"], **{k: tool[k] for k in ("minimumLauncher", "dependencies") if tool.get(k)}, "packages": {platform: package}}


def main():
    a = argparse.ArgumentParser()
    a.add_argument("platform", choices=[*LABEL, "models"], help="models only downloads the Tracker models into vendor/models")
    a.add_argument("--tool", action="append")
    a.add_argument("--sample", action="store_true", help="also build an older copy of Quick Search in Packages-test, to test updating and going back")
    a.add_argument("--out")
    a = a.parse_args()
    if a.platform == "models":
        for key in MODELS:
            print(model(key))
        return
    config = json.loads((ROOT / "release/versions.json").read_text())
    out = Path(a.out or ROOT / "dist" / a.platform / "Packages")
    run("bash", ROOT / "tools/sync.sh")
    if a.sample:
        manifest = json.loads((out / "manifest.json").read_text())
        test = out.parent / "Packages-test"
        shutil.rmtree(test, ignore_errors=True)
        shutil.copytree(out, test)
        tool = next(t for t in config["tools"] if t["id"] == "quick-search")
        old = {**tool, "sampleOf": tool["version"], "version": "0.2.9-beta.1", "channel": "beta", "notes": f"For testing only. The same program as {tool['version']} with a lower number, so that you can test updating and going back."}
        release = build(old, config, a.platform, test)
        for c in release["packages"][a.platform]["components"]:
            del c["url"]
        next(t for t in manifest["tools"] if t["id"] == "quick-search")["releases"].append(release)
        (test / "manifest.json").write_text(json.dumps(manifest, indent=1, ensure_ascii=False) + "\n")
        return
    shutil.rmtree(out, ignore_errors=True)
    out.mkdir(parents=True)
    tools = []
    for tool in config["tools"]:
        if a.tool and tool["id"] not in a.tool:
            continue
        release = build(tool, config, a.platform, out)
        tools.append({**facts(tool), "releases": [release]})
    (out / "manifest.json").write_text(json.dumps({"schema": 2, "launcher": [], "tools": tools}, indent=1, ensure_ascii=False) + "\n")


if __name__ == "__main__":
    main()
