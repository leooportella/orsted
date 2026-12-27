import datetime
import os
import re
import unicodedata

RESERVED = {"con", "prn", "aux", "nul"} | {f"com{i}" for i in range(1, 10)} | {f"lpt{i}" for i in range(1, 10)}


def clean(text, limit=90):
    s = unicodedata.normalize("NFC", str(text or ""))
    s = "".join(" " if c in "/\\:*?\"<>|\n\r\t" else c for c in s if unicodedata.category(c) not in ("Cc", "Cs", "Co", "Cn") and c not in "\u202a\u202b\u202c\u202d\u202e\u2066\u2067\u2068\u2069\ufeff\u200b\u200e\u200f")
    s = re.sub(r"\s+", " ", s).strip(" .")
    if len(s) > limit:
        cut = s[:limit]
        s = (cut[:cut.rfind(" ")] if " " in cut[limit // 2:] else cut).rstrip(" .,;-")
    while len(s.encode()) > 200:
        s = s[:-1].rstrip()
    if s.lower() in RESERVED:
        s += " media"
    return s


def title(info):
    t = str(info.get("title") or "")
    d = str(info.get("description") or "")
    if info.get("extractor_key") in ("Instagram", "TikTok", "InstagramIOS"):
        line = next((x.strip() for x in d.splitlines() if x.strip()), "")
        plain = re.sub(r"(\s*#[\w\u0080-\uffff]+)+\s*$", "", line).strip()
        t = plain if len(plain) > 2 else line or t
    return re.sub(r"\s+", " ", t).strip() or "Untitled"


def stamp(t):
    ms = round(t * 1000)
    h, m, s, ms = ms // 3600000, ms // 60000 % 60, ms // 1000 % 60, ms % 1000
    return (f"{h}h{m:02d}m" if h else f"{m}m") + f"{s:02d}" + (f".{ms:03d}".rstrip("0") if ms else "") + "s"


def stem(info, o, template="title", prefix="", now=None):
    name = clean(title(info), 90) or "Untitled"
    if template == "title_source":
        name += " - " + clean(info.get("source") or info.get("extractor_key") or "", 24)
    elif template == "title_date":
        name += " - " + (now or datetime.date.today()).isoformat()
    elif template == "prefix" and clean(prefix, 40):
        name = clean(prefix, 40) + " " + name
    if o.get("trim"):
        name += f" ({stamp(o['trim'][0])}-{stamp(o['trim'][1])})"
    return name


def reserve(folder, name, ext, hint=""):
    options = [name] + ([f"{name} ({hint})"] if hint else []) + [f"{name} {i}" for i in range(2, 10000)]
    for n in options:
        path = os.path.join(folder, n + ext)
        try:
            os.close(os.open(path, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o644))
            return path
        except FileExistsError:
            continue
    raise FileExistsError(name)
