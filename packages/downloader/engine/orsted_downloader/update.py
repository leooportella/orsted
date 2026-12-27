import hashlib
import io
import json
import os
import re
import shutil
import subprocess
import sys
import urllib.request
import zipfile

from . import system
from .errors import Problem

INDEX = "https://pypi.org/pypi/{}/json"
FILES = "https://files.pythonhosted.org/"
ENGINE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
BUNDLED = os.path.join(ENGINE, "backend")


def context():
    import ssl
    return ssl.create_default_context(cafile=os.path.join(BUNDLED, "certifi", "cacert.pem"))


def get(url, limit):
    if not url.startswith(("https://pypi.org/", FILES)):
        raise Problem("update", "The update address is not valid.")
    try:
        with urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": "OrstedDownloader"}), timeout=30, context=context()) as r:
            data = r.read(limit + 1)
    except OSError as e:
        raise Problem("network", "The update server could not be reached.", str(e))
    if len(data) > limit:
        raise Problem("update", "The update is larger than expected.")
    return data


def order(v):
    return tuple(int(x) for x in re.findall(r"\d+", str(v)))


def version(folder):
    try:
        with open(os.path.join(folder, "yt_dlp", "version.py"), encoding="utf-8") as f:
            return re.search(r"__version__ = '([\d.]+)'", f.read())[1]
    except (OSError, TypeError):
        return None


def current(home):
    base = version(BUNDLED)
    try:
        with open(os.path.join(home, "backend", "current.json"), encoding="utf-8") as f:
            name = json.load(f)["version"]
        folder = os.path.join(home, "backend", name)
        if re.fullmatch(r"[\d.]+", name) and version(folder) and order(name) > order(base):
            return folder, name
    except (OSError, ValueError, KeyError, TypeError):
        pass
    return BUNDLED, base


def latest():
    j = json.loads(get(INDEX.format("yt-dlp"), 40 << 20))
    v = j["info"]["version"]
    pin = next((m[1] for r in j["info"].get("requires_dist") or [] if (m := re.match(r"yt-dlp-ejs==([\d.]+)", r))), None)
    return {"version": v, "solver": pin, "files": j["urls"]}


def check(home):
    now, new = current(home)[1], latest()
    return {"current": now, "latest": new["version"], "newer": order(new["version"]) > order(now)}


def wheel(files):
    f = next((f for f in files if f["packagetype"] == "bdist_wheel" and f["filename"].endswith("-py3-none-any.whl")), None)
    if not f:
        raise Problem("update", "This update has no compatible package.")
    data = get(f["url"], 30 << 20)
    if hashlib.sha256(data).hexdigest() != f["digests"]["sha256"]:
        raise Problem("update", "The update did not pass the integrity check. Nothing was changed.")
    return data


def unpack(data, folder, top):
    root = os.path.realpath(folder)
    with zipfile.ZipFile(io.BytesIO(data)) as z:
        for i in z.infolist():
            name = i.filename
            if not (name.startswith(top + "/") or ".dist-info/" in name) or i.is_dir():
                continue
            path = os.path.realpath(os.path.join(root, name))
            if not path.startswith(root + os.sep) or (i.external_attr >> 28) == 0xA:
                raise Problem("update", "The update package is not valid. Nothing was changed.")
            os.makedirs(os.path.dirname(path), exist_ok=True)
            with open(path, "wb") as f:
                f.write(z.read(i))


def environment(home, backend):
    return {**{k: v for k, v in os.environ.items() if not k.startswith("PYTHON")}, "PYTHONPATH": ENGINE + os.pathsep + backend, "PYTHONDONTWRITEBYTECODE": "1", "PYTHONUTF8": "1", "YTDLP_NO_PLUGINS": "1", "XDG_CONFIG_HOME": os.path.join(home, "cache", "none"), "XDG_CACHE_HOME": os.path.join(home, "cache")}


def works(home, backend):
    p = subprocess.run([sys.executable, "-m", "orsted_downloader.selftest", "--engine-only"], env=environment(home, backend), capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=90, **system.QUIET)
    return p.returncode == 0, (p.stdout + p.stderr)[-800:]


def apply(home):
    new = latest()
    if order(new["version"]) <= order(current(home)[1]):
        return {"version": current(home)[1], "changed": False}
    base = os.path.join(home, "backend")
    part, folder = os.path.join(base, new["version"] + ".part"), os.path.join(base, new["version"])
    shutil.rmtree(part, ignore_errors=True)
    os.makedirs(part)
    try:
        unpack(wheel(new["files"]), part, "yt_dlp")
        if new["solver"]:
            unpack(wheel(json.loads(get(INDEX.format("yt-dlp-ejs").replace("/json", f"/{new['solver']}/json"), 5 << 20))["urls"]), part, "yt_dlp_ejs")
        shutil.copytree(os.path.join(BUNDLED, "certifi"), os.path.join(part, "certifi"))
        ok, text = works(home, part)
        if not ok:
            raise Problem("update", "This version does not work with Orsted Downloader yet. The current one was kept.", text)
        subprocess.run([sys.executable, "-m", "compileall", "-q", "--invalidation-mode", "unchecked-hash", part], capture_output=True, timeout=300, **system.QUIET)
        shutil.rmtree(folder, ignore_errors=True)
        system.swap(part, folder)
    finally:
        shutil.rmtree(part, ignore_errors=True)
    choose(home, new["version"])
    for n in os.listdir(base):
        if n not in (new["version"], "current.json"):
            shutil.rmtree(os.path.join(base, n), ignore_errors=True)
    return {"version": new["version"], "changed": True}


def choose(home, name):
    path = os.path.join(home, "backend", "current.json")
    with open(path + ".tmp", "w") as f:
        json.dump({"version": name}, f)
    system.swap(path + ".tmp", path)


def discard(home):
    shutil.rmtree(os.path.join(home, "backend"), ignore_errors=True)
