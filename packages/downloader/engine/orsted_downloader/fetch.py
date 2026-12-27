import json
import os
import re
import subprocess
import sys
import time
from urllib.parse import urlsplit

from . import choose, fragments, links, names, process, system
from .errors import Problem, classify, problem

QUIET = {"quiet": True, "no_warnings": True, "noprogress": True}


class Log:
    def __init__(self):
        self.lines = []

    def debug(self, m):
        if not m.startswith("[debug]"):
            self.lines.append(m)

    info = warning = error = debug


def solver():
    from yt_dlp.extractor.youtube.jsc._builtin.ejs import EJSBaseJCP
    from yt_dlp.extractor.youtube.jsc.provider import JsChallengeProviderError, register_preference, register_provider
    from yt_dlp.extractor.youtube.pot._provider import BuiltinIEContentProvider

    @register_provider
    class OrstedJCP(EJSBaseJCP, BuiltinIEContentProvider):
        PROVIDER_NAME = "orsted"
        JS_RUNTIME_NAME = "QuickJS" if system.WINDOWS else "JavaScriptCore"
        _ENABLE_PREPROCESSED_PLAYER_CACHE = True

        def is_available(self):
            return self._available and os.access(process.tool("orsted-solver"), os.X_OK)

        def _run_js_runtime(self, stdin):
            try:
                p = subprocess.run([process.tool("orsted-solver")], input=stdin, capture_output=True, text=True, encoding="utf-8", timeout=60, **system.QUIET)
            except (OSError, subprocess.TimeoutExpired) as e:
                raise JsChallengeProviderError(str(e))
            if p.returncode:
                raise JsChallengeProviderError(p.stderr[:300])
            return p.stdout

    @register_preference(OrstedJCP)
    def preference(provider, requests):
        return 5000

    return OrstedJCP


def trim_cache(folder, keep=3):
    path = os.path.join(folder, "challenge-solver")
    if os.path.isdir(path):
        l = sorted((os.path.join(path, f) for f in os.listdir(path)), key=os.path.getmtime, reverse=True)
        for f in l[keep:]:
            system.erase(f)


def client(cache, hook=None, flat="in_playlist", light=True):
    from yt_dlp import YoutubeDL
    log = Log()
    y = YoutubeDL({**QUIET, "logger": log, "noplaylist": True, "extract_flat": flat, "cachedir": os.path.join(cache, "engine"), "allowed_extractors": links.EXTRACTORS, "socket_timeout": 20, "retries": 4, "fragment_retries": 6, "file_access_retries": 2,
                   "extractor_retries": 2, "continuedl": True, "nopart": False, "updatetime": False, "js_runtimes": {}, "enable_file_urls": False, "extractor_args": {"youtube": {"skip": ["hls", "translated_subs"]}} if light else {}, "progress_hooks": [hook] if hook else [], "concurrent_fragment_downloads": 4, "hls_prefer_native": True})
    y.orsted_log = log
    return y


def session(y, formats):
    from http.cookiejar import Cookie
    from yt_dlp.cookies import LenientSimpleCookie
    for f in formats:
        for name, m in LenientSimpleCookie(str(f.get("cookies") or "")).items():
            domain = m["domain"] or urlsplit(f["url"]).hostname
            y.cookiejar.set_cookie(Cookie(0, name, m.value, None, False, domain, bool(m["domain"]), domain.startswith("."), m["path"] or "/", bool(m["path"]), bool(m["secure"]), None, False, None, None, {}))


def read(y, f, start, end):
    from yt_dlp.networking import Request
    r = y.urlopen(Request(f["url"], headers={**(f.get("http_headers") or {}), "Range": f"bytes={start}-{end - 1}"}))
    if r.status != 206:
        raise ValueError("ranges not supported")
    return r


def fill(y, info):
    unknown = [f for f in info.get("formats") or [] if choose.usable(f) and f.get("protocol") in ("https", "http") and f.get("vcodec") is None and f.get("acodec") is None and f.get("ext") == "mp4"]
    for f in unknown[:3]:
        with system.scratch(".mp4") as path:
            try:
                with open(path, "wb") as t:
                    t.write(read(y, f, 0, 768 << 10).read())
                p = process.probe(path)
            except (Problem, Exception):
                continue
        v, a = p["video"], p["audio"]
        f["vcodec"], f["acodec"] = (v or {}).get("codec_name") or "none", (a or {}).get("codec_name") or "none"
        if a and "HE" in str(a.get("profile")):
            f["acodec"] = "mp4a.40.5"
        if v:
            f["width"], f["height"], f["fps"] = v["width"], v["height"], round(process.ratio(v["avg_frame_rate"]), 3)
        if p["duration"] and not info.get("duration"):
            info["duration"] = round(p["duration"], 3)


def own_sound(info):
    l = info.get("formats") or []
    if info.get("extractor_key") == "TikTok" and any(f.get("vcodec") not in (None, "none") and f.get("acodec") not in (None, "none") for f in l):
        info["formats"] = [f for f in l if f.get("vcodec") not in (None, "none")]


def thumbnail(y, info, cache, key):
    l = [t for t in info.get("thumbnails") or [] if str(t.get("url", "")).startswith("https://")]
    if info.get("thumbnail") and not l:
        l = [{"url": info["thumbnail"]}]
    if not l:
        return None
    sized = [t for t in l if t.get("width")]
    pick = min(sized, key=lambda t: abs(t["width"] - 480)) if sized else l[-1]
    path = os.path.join(cache, "thumbs", re.sub(r"[^\w-]", "_", key)[:80])
    try:
        if not os.path.exists(path):
            os.makedirs(os.path.dirname(path), exist_ok=True)
            data = y.urlopen(pick["url"]).read(4 << 20)
            if data[:3] != b"\xff\xd8\xff" and data[:8] != b"\x89PNG\r\n\x1a\n" and data[8:12] != b"WEBP" and data[4:12] not in (b"ftypheic", b"ftypavif"):
                return None
            with open(path + ".part", "wb") as f:
                f.write(data)
            system.swap(path + ".part", path)
        return path
    except Exception:
        return None


def extract(url, cache, limit=None, light=True):
    y = client(cache, light=light)
    if limit:
        y.params["playlistend"] = limit
    t = time.time()
    try:
        info = y.extract_info(url, download=False, process=True)
    except Exception as e:
        raise classify(e)
    finally:
        trim_cache(os.path.join(cache, "engine"))
    if not info:
        raise problem("unavailable")
    info["orsted_seconds"] = round(time.time() - t, 2)
    return y, info


def media(link, cache):
    y, info = extract(link["url"], cache, 101)
    if info.get("_type") == "playlist":
        entries = [e for e in info.get("entries") or [] if e]
        if len(entries) == 1 and entries[0].get("formats"):
            info = {**entries[0], "orsted_seconds": info["orsted_seconds"]}
        elif not entries:
            raise problem("novideo")
        else:
            return {"collection": collection(link, info, entries)}
    if link["platform"] == "youtube" and not choose.videos(choose.tidy(info.get("formats"))):
        y, info = extract(link["url"], cache, light=False)
    if info.get("is_live") or info.get("live_status") in ("is_live", "is_upcoming", "post_live"):
        raise problem("live")
    fill(y, info)
    own_sound(info)
    if link["kind"] == "short":
        again = links.one(info.get("webpage_url") or "")
        if again and again["kind"] == "media":
            link = again
    info["source"] = link["source"]
    keep = {k: info.get(k) for k in ("id", "title", "description", "duration", "extractor_key", "webpage_url", "uploader", "source", "orsted_seconds", "live_status")}
    keep["description"] = str(keep.get("description") or "")[:600]
    keep["formats"] = [{k: v for k, v in f.items() if isinstance(v, (str, int, float, bool, dict, list, type(None)))} for f in info.get("formats") or [] if choose.usable(f) or f.get("has_drm")]
    about = choose.describe(keep)
    if not about["hasVideo"] and not about["hasSound"]:
        raise problem("drm" if any(f.get("has_drm") for f in keep["formats"]) else "novideo")
    return {"link": link, "info": keep, "view": {"key": link["key"], "url": link["url"], "source": link["source"], "title": names.title(info), "duration": info.get("duration") or 0, "thumbnail": thumbnail(y, info, cache, link["key"]), "seconds": info["orsted_seconds"], **about}}


def collection(link, info, entries):
    out = []
    for n, e in enumerate(entries):
        got = links.one(e.get("url") or e.get("webpage_url") or "")
        if got and got["kind"] == "media" and got["key"] != link["key"]:
            out.append({**got, "title": e.get("title") or ""})
    if not out and link["platform"] == "instagram":
        out = [{**link, "key": f"{link['key']}#{n}", "part": n, "title": f"{names.title(e)} {n}"} for n, e in enumerate(entries, 1) if e.get("formats")]
    return {"title": names.title(info), "source": link["source"], "items": out[:100], "more": len(entries) > 100}


def one_of(link, cache):
    y, info = extract(link["url"], cache)
    entries = [e for e in info.get("entries") or [] if e]
    n = link["part"] - 1
    if n >= len(entries):
        raise problem("unavailable")
    return y, entries[n]


class Meter:
    def __init__(self, emit, sizes):
        self.emit, self.sizes, self.done, self.now, self.last, self.at = emit, sizes, 0, 0, 0, 0
        self.marks = []

    def set(self, n, total=None):
        self.now = n
        if total:
            self.sizes[self.at] = total
        t = time.time()
        got = self.done + n
        self.marks.append((t, got))
        self.marks = [m for m in self.marks if t - m[0] < 3]
        if t - self.last < 0.12:
            return
        self.last = t
        first = self.marks[0]
        speed = (got - first[1]) / (t - first[0]) if t - first[0] > 0.4 else None
        whole = sum(self.sizes)
        self.emit("downloading", min(1.0, got / whole) if whole and all(self.sizes) else None, speed=speed, received=got)

    def next(self):
        self.done += self.now
        self.now = 0
        self.at += 1


def partial(y, f, trim, path, meter):
    if f.get("protocol") not in ("https", "http") or f.get("ext") not in ("mp4", "m4a"):
        return None
    data, need = b"", 131072
    for _ in range(4):
        data += read(y, f, len(data), need).read()
        ix = fragments.index(data)
        if ix is None:
            return None
        if "need" not in ix:
            break
        need = max(ix["need"], len(data) + 65536)
        if need > 8 << 20:
            return None
    else:
        return None
    s = fragments.span(ix, *trim)
    whole = ix["parts"][-1][3]
    if not s or s["bytes"] > whole * 0.7:
        return None
    meter.sizes[meter.at] = s["bytes"]
    with open(path, "wb") as out:
        out.write(data[:ix["init"]])
        at = s["from"]
        while at < s["to"]:
            end = min(s["to"], at + (6 << 20))
            r = read(y, f, at, end)
            while chunk := r.read(262144):
                out.write(chunk)
                at += len(chunk)
                meter.set(ix["init"] + at - s["from"])
            if at < end:
                raise ConnectionError("more expected")
    return {"path": path, "time": s["time"], "partial": True}


def download(info, plan, o, folder, cache, emit):
    byid = {str(f["format_id"]): f for f in info["formats"]}
    meter = Meter(emit, [int(byid[i].get("filesize") or byid[i].get("filesize_approx") or 0) for i in plan["streams"]])

    def hook(d):
        if d["status"] in ("downloading", "finished"):
            meter.set(d.get("downloaded_bytes") or 0, d.get("total_bytes") or d.get("total_bytes_estimate"))

    y = client(cache, hook)
    session(y, [byid[i] for i in plan["streams"]])
    files = []
    for n, i in enumerate(plan["streams"]):
        f = {**byid[i], "id": info["id"], "title": "media", "_type": "video"}
        path = os.path.join(folder, f"{n}.{f['ext']}")
        got = None
        if o.get("trim"):
            try:
                got = partial(y, f, o["trim"], path, meter)
            except Exception as e:
                if os.path.exists(path):
                    os.unlink(path)
                if classify(e).code in ("network", "busy", "outdated", "unavailable"):
                    raise classify(e)
                got = None
        if not got and not os.path.exists(path):
            try:
                ok, _ = y.dl(path, f)
            except Exception as e:
                raise classify(e)
            if not ok or not os.path.exists(path):
                raise classify(ValueError(" ".join(y.orsted_log.lines[-3:]) or "Failed to extract"))
        files.append(got or {"path": path, "time": 0})
        meter.next()
    return files


def job(j, emit, wait):
    cache, folder = j["cache"], j["work"]
    os.makedirs(folder, exist_ok=True)
    link, o = j["link"], j["options"]
    info = None
    if j.get("info") and os.path.exists(j["info"]):
        with open(j["info"], encoding="utf-8") as f:
            info = json.load(f)
    for attempt in range(2):
        if info is None:
            emit("preparing", None)
            if link.get("part"):
                y, info = one_of(link, cache)
                info["source"] = link["source"]
                fill(y, info)
                own_sound(info)
            else:
                got = media(link, cache)
                if "collection" in got:
                    raise Problem("collection", "This link has several items. Open Orsted Downloader to choose.")
                link, info = got["link"], got["info"]
        plan = choose.plan(info, o)
        if o.get("trim"):
            total = info.get("duration") or 0
            if total and o["trim"][0] >= total:
                raise Problem("trim", "The start time is after the end of the media.")
            if total:
                o["trim"][1] = min(o["trim"][1], total)
        emit("planned", None, plan=plan, title=names.title(info), key=link["key"], duration=info.get("duration") or 0)
        if wait() != "go":
            return None
        try:
            emit("downloading", 0.0)
            files = download(info, plan, o, folder, cache, emit)
            break
        except Problem as e:
            if attempt or e.code not in ("outdated", "unavailable") or not j.get("info"):
                raise
            info = None
    emit("ready", None)
    if wait() != "go":
        return None
    emit("processing", 0.0)
    got = process.build(files, o, folder, names.title(info), lambda p: emit("processing", p))
    whole = info.get("duration") or 0
    if whole and not o.get("trim") and abs(got["duration"] - whole) > max(2.0, whole * 0.03):
        raise problem("process", f"the source has {whole:.1f} s and the result has {got['duration']:.1f} s")
    return {**got, "title": names.title(info), "stem": names.stem(info, o, j.get("template") or "title", j.get("prefix") or ""), "partial": all(f.get("partial") for f in files)}


def main():
    system.lead()
    out = os.fdopen(os.dup(1), "w", encoding="utf-8", newline="\n")
    os.dup2(2, 1)

    def say(**m):
        out.write(json.dumps(m, ensure_ascii=False) + "\n")
        out.flush()

    try:
        solver()
        from yt_dlp.version import __version__ as version
    except Exception as e:
        say(t="broken", detail=f"{type(e).__name__}: {e}")
        return 1
    say(t="warm", version=version)
    line = sys.stdin.readline()
    if not line:
        return 0
    m = json.loads(line)
    try:
        if m["op"] == "probe":
            say(t="done", result=media(m["link"], m["cache"]))
        elif m["op"] == "job":
            say(t="done", result=job(m, lambda s, p, **k: say(t="stage", stage=s, progress=p, **k), lambda: sys.stdin.readline().strip()))
    except Exception as e:
        p = classify(e)
        say(t="failed", code=p.code, message=p.message, detail=p.detail)
    return 0


if __name__ == "__main__":
    sys.exit(main())
