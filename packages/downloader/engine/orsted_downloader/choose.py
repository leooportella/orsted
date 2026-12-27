from .errors import problem

STEPS = [4320, 2160, 1440, 1080, 720, 480, 360, 240, 144]
CONTAINERS = {"mp4", "webm", "m4a", "mov", "m4v", "mkv", "mp3", "ogg", "opus", "aac"}


def size(f):
    w, h = f.get("width"), f.get("height")
    if not w or not h:
        return h or w or 0
    long, short = max(w, h), min(w, h)
    return max(short, round(long * 9 / 16))


def label(n):
    for s in STEPS:
        if abs(n - s) <= s * 0.035:
            return s
    return int(n)


def codec(name):
    n = str(name or "").lower()
    if n in ("", "none"):
        return None
    for prefix, short in (("avc", "h264"), ("h264", "h264"), ("hev", "hevc"), ("hvc", "hevc"), ("h265", "hevc"), ("bytevc1", "hevc"), ("av01", "av1"), ("av1", "av1"), ("vp09", "vp9"), ("vp9", "vp9"), ("vp8", "vp8"), ("vp08", "vp8"),
                          ("mp4a.40.5", "he-aac"), ("mp4a.40.29", "he-aac"), ("mp4a", "aac"), ("aac", "aac"), ("opus", "opus"), ("vorbis", "vorbis"), ("mp3", "mp3"), ("ac-3", "ac3"), ("ec-3", "eac3"), ("flac", "flac")):
        if n.startswith(prefix):
            return short
    return n.split(".")[0]


def usable(f):
    return str(f.get("url")).startswith(("https://", "http://")) and not f.get("has_drm") and f.get("ext") in CONTAINERS and f.get("protocol") in ("https", "http", "m3u8_native", "http_dash_segments") and "storyboard" not in str(f.get("format_note"))


def tidy(formats):
    out = []
    for f in formats or []:
        if not usable(f):
            continue
        v, a = codec(f.get("vcodec")), codec(f.get("acodec"))
        out.append({"f": f, "id": str(f["format_id"]), "v": v, "a": a, "size": size(f), "fps": float(f.get("fps") or 0), "direct": f.get("protocol") in ("https", "http"),
                    "hdr": str(f.get("dynamic_range") or "SDR") != "SDR", "marked": "watermark" in str(f.get("format_note", "")).lower(), "drc": "drc" in str(f.get("format_id", "")).lower(),
                    "lang": f.get("language_preference") if f.get("language_preference") is not None else -1, "channels": f.get("audio_channels") or 2, "rate": float(f.get("abr") or f.get("tbr") or 0), "bits": float(f.get("vbr") or f.get("tbr") or 0)})
    return out


def videos(l):
    return [x for x in l if x["v"] and x["size"]]


def sounds(l):
    return [x for x in l if x["a"]]


def pick_video(l, target, output, convert, cut=False):
    pool = videos(l)
    if not pool:
        raise problem("novideo")
    if output == "original" or not convert:
        native = [x for x in pool if x["v"] == "h264" or (output == "original" and x["v"] == "hevc")]
        if not native:
            if output == "original":
                raise problem("novideo", "No stream that Premiere opens without conversion")
            native = pool
        pool = native
    clean = [x for x in pool if not x["marked"]] or pool
    clean = [x for x in clean if not x["hdr"]] or clean
    limit = target or (4320 if output == "prores" else 2160)
    fit = [x for x in clean if x["size"] <= limit * 1.035]
    if fit:
        top = max(label(x["size"]) for x in fit)
        fit = [x for x in fit if label(x["size"]) == top]
    else:
        low = min(x["size"] for x in clean)
        fit = [x for x in clean if x["size"] == low]
    fast = max(x["fps"] for x in fit)
    fit = [x for x in fit if x["fps"] >= fast * 0.9 or not x["fps"]]
    order = {"h264": 4, "hevc": 3, "vp9": 2, "av1": 1}
    return max(fit, key=lambda x: (x["direct"], cut and x["f"].get("ext") == "mp4", order.get(x["v"], 0), x["bits"], x["size"]))


def pick_sound(l, want):
    pool = [x for x in sounds(l) if x["a"] not in ("ac3", "eac3")] or sounds(l)
    if not pool:
        return None
    best = max(x["lang"] for x in pool)
    pool = [x for x in pool if x["lang"] == best]
    pool = [x for x in pool if not x["drc"]] or pool
    pool = [x for x in pool if x["channels"] <= 2] or pool
    order = {"copy": {"aac": 3, "mp3": 1}, "decode": {"opus": 3, "aac": 2, "mp3": 1, "vorbis": 1}}[want]
    alone = [x for x in pool if not x["v"]]
    if alone and (want == "decode" or any(x["a"] == "aac" for x in alone) or not any(x["a"] == "aac" for x in pool)):
        pool = alone
    return max(pool, key=lambda x: (x["direct"], order.get(x["a"], 0), not x["marked"], x["rate"], -x["size"]))


def weight(x, duration):
    f = x["f"]
    return f.get("filesize") or f.get("filesize_approx") or int((f.get("tbr") or 0) * 125 * (duration or 0)) or 0


def plan(info, o):
    l = tidy(info.get("formats"))
    if not l:
        raise problem("drm" if any(f.get("has_drm") for f in info.get("formats") or []) else "unavailable")
    duration = info.get("duration") or 0
    if o["mode"] == "audio":
        s = pick_sound(l, "copy" if o["audioFormat"] in ("m4a", "original") else "decode")
        if not s:
            raise problem("nosound")
        return {"video": None, "sound": s["id"], "streams": [s["id"]], "soundCodec": s["a"], "bytes": weight(s, duration), "summary": audio_text(s)}
    target = None if o["quality"] == "best" else int(o["quality"])
    v = pick_video(l, target, o["format"], o.get("convert", True), bool(o.get("trim")))
    s = None
    if o.get("sound", True):
        s = pick_sound(l, "copy")
        if s and v["a"] and (s["id"] == v["id"] or v["lang"] >= s["lang"]):
            s = v
    actual = label(v["size"])
    streams = [v["id"]] + ([s["id"]] if s and s is not v else [])
    note = ""
    if target and actual != target:
        note = f"{target}p is not available. Using {actual}p."
    return {"video": v["id"], "sound": s["id"] if s else None, "streams": streams, "videoCodec": v["v"], "soundCodec": s["a"] if s else None, "size": actual, "fps": round(v["fps"], 3), "note": note,
            "bytes": weight(v, duration) + (weight(s, duration) if s and s is not v else 0), "converts": o["format"] == "prores" or v["v"] not in ("h264", "hevc" if o["format"] == "original" else "h264")}


def audio_text(s):
    names = {"aac": "AAC", "he-aac": "AAC", "opus": "Opus", "mp3": "MP3", "vorbis": "Vorbis"}
    rate = f", {round(s['rate'])} kbps" if s["rate"] and not s["v"] else ""
    return names.get(s["a"], str(s["a"]).upper()) + rate


def describe(info):
    l = tidy(info.get("formats"))
    v = [x for x in videos(l) if not x["marked"]] or videos(l)
    s = pick_sound(l, "decode")
    sizes = sorted({label(x["size"]) for x in v}, reverse=True)
    top = [x for x in v if sizes and label(x["size"]) == sizes[0]]
    return {"sizes": sizes, "fps": round(max((x["fps"] for x in top), default=0)), "hasVideo": bool(v), "hasSound": bool(s), "sound": audio_text(s) if s else ""}
