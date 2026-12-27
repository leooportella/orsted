import re
from urllib.parse import parse_qs, urlsplit

NAMES = {"youtube": "YouTube", "tiktok": "TikTok", "instagram": "Instagram"}
HOSTS = {
    "youtube": ("youtube.com", "youtu.be", "youtube-nocookie.com"),
    "tiktok": ("tiktok.com",),
    "instagram": ("instagram.com", "instagr.am"),
}
EXTRACTORS = ["youtube.*", "tiktok.*", "vm.tiktok", "instagram.*"]
FIND = re.compile(r"(?:https?://|(?<![\w./@:=%-])(?:www\.|m\.|music\.|vm\.|vt\.)?(?:youtube\.com|youtu\.be|youtube-nocookie\.com|tiktok\.com|instagram\.com|instagr\.am)/)[^\s<>\"'`\\]+", re.I)
MAX_TEXT = 200_000


def platform_of(host):
    host = host.lower().rstrip(".")
    for name, hosts in HOSTS.items():
        if any(host == h or host.endswith("." + h) for h in hosts):
            return name
    return None


def item(platform, ident, url, kind="media", label=None):
    return {"key": f"{platform}:{ident}", "platform": platform, "source": label or NAMES[platform], "url": url, "kind": kind}


def youtube(parts, query):
    path = [p for p in parts.path.split("/") if p]
    ident = None
    label = "YouTube"
    if parts.hostname.lower().endswith("youtu.be"):
        ident = path[0] if path else None
    elif path[:1] == ["watch"]:
        ident = (query.get("v") or [None])[0]
    elif len(path) > 1 and path[0] in ("shorts", "live", "embed", "v"):
        ident = path[1]
        if path[0] == "shorts":
            label = "YouTube Shorts"
    if ident and re.fullmatch(r"[\w-]{11}", ident):
        return item("youtube", ident, f"https://www.youtube.com/watch?v={ident}", label=label)
    listed = (query.get("list") or [None])[0]
    if path[:1] == ["playlist"] and listed and re.fullmatch(r"[\w-]{10,64}", listed):
        return item("youtube", "list-" + listed, f"https://www.youtube.com/playlist?list={listed}", "collection")
    if path and (path[0].startswith("@") or (path[0] in ("channel", "c", "user") and len(path) > 1)):
        base = path[:1] if path[0].startswith("@") else path[:2]
        tab = path[len(base)] if len(path) > len(base) and path[len(base)] in ("videos", "shorts") else "videos"
        if all(re.fullmatch(r"@?[\w.\-%]+", p) for p in base):
            return item("youtube", "/".join(base + [tab]), "https://www.youtube.com/" + "/".join(base + [tab]), "collection")
    return None


def tiktok(parts, query):
    path = [p for p in parts.path.split("/") if p]
    m = re.search(r"/(?:video|v|embed(?:/v2)?)/(\d{8,24})", parts.path)
    if m:
        user = path[0] if path and re.fullmatch(r"@[\w.\-]+", path[0]) else "@_"
        return item("tiktok", m[1], f"https://www.tiktok.com/{user}/video/{m[1]}")
    host = parts.hostname.lower()
    if host in ("vm.tiktok.com", "vt.tiktok.com") and path and re.fullmatch(r"\w{5,20}", path[0]):
        return item("tiktok", "s-" + path[0], f"https://{host}/{path[0]}/", "short")
    if len(path) > 1 and path[0] == "t" and re.fullmatch(r"\w{5,20}", path[1]):
        return item("tiktok", "s-" + path[1], f"https://www.tiktok.com/t/{path[1]}/", "short")
    if len(path) == 1 and re.fullmatch(r"@[\w.\-]+", path[0]):
        return item("tiktok", path[0], f"https://www.tiktok.com/{path[0]}", "collection")
    return None


def instagram(parts, query):
    m = re.search(r"/(reels?|p|tv)/([\w-]{5,40})(?:/|$)", parts.path + "/")
    if m:
        label = "Instagram Reels" if m[1].startswith("reel") else "Instagram"
        return item("instagram", m[2], f"https://www.instagram.com/{'p' if m[1] == 'p' else 'reel'}/{m[2]}/", label=label)
    m = re.search(r"/share/(?:(reel|p)/)?([\w-]{5,40})(?:/|$)", parts.path + "/")
    if m:
        return item("instagram", "s-" + m[2], f"https://www.instagram.com/share/{m[1] + '/' if m[1] else ''}{m[2]}/", "short")
    return None


def one(url):
    if not re.match(r"[a-z][a-z0-9+.\-]*:", url, re.I) or re.match(r"[\w.\-]+\.\w+:", url):
        url = "https://" + url
    try:
        parts = urlsplit(url)
        host, port = parts.hostname, parts.port
    except ValueError:
        return None
    if parts.scheme.lower() not in ("http", "https") or not host or parts.username or parts.password or port not in (None, 80, 443):
        return None
    platform = platform_of(host)
    if not platform:
        return None
    return {"youtube": youtube, "tiktok": tiktok, "instagram": instagram}[platform](parts, parse_qs(parts.query))


def parse(text):
    text = str(text or "")[:MAX_TEXT].replace("\0", " ")
    found, seen, rejected = [], set(), 0
    for m in FIND.finditer(text):
        got = one(m[0].rstrip(".,;:!?)]}\u201d\u2019"))
        if not got:
            rejected += 1
        elif got["key"] not in seen:
            seen.add(got["key"])
            found.append(got)
    return {"items": found, "rejected": rejected, "looksLikeLink": bool(re.search(r"\w+://|www\.|\w\.\w{2,}/", text[:4000]))}
