import json
import os
import subprocess
import threading
import time

from . import system
from .errors import Problem, problem

PATIENCE = 12
WINDOW = 5
AAC = "aac" if system.WINDOWS else "aac_at"
RATES = [(24000, 1001), (24, 1), (25, 1), (30000, 1001), (30, 1), (48, 1), (50, 1), (60000, 1001), (60, 1), (120000, 1001), (120, 1)]


def tool(name):
    return os.path.join(os.environ["ORSTED_TOOLS"], system.program(name))


def run(args):
    p = subprocess.run(args, capture_output=True, stdin=subprocess.DEVNULL, **system.QUIET)
    if p.returncode:
        raise problem("process", p.stderr.decode("utf-8", "replace")[-600:])
    return p.stdout.decode("utf-8", "replace")


def probe(path):
    j = json.loads(run([tool("ffprobe"), "-v", "error", "-of", "json", "-show_entries", "format=duration,start_time:stream=index,codec_type,codec_name,profile,width,height,avg_frame_rate,r_frame_rate,sample_rate,channels,duration,start_time,pix_fmt,color_transfer:stream_disposition=attached_pic:stream_side_data=rotation", "file:" + path]))
    streams = [s for s in j.get("streams", []) if not s.get("disposition", {}).get("attached_pic")]
    v = next((s for s in streams if s["codec_type"] == "video"), None)
    a = next((s for s in streams if s["codec_type"] == "audio"), None)
    return {"video": v, "audio": a, "duration": float(j.get("format", {}).get("duration") or 0)}


def ratio(text):
    n, _, d = str(text or "0/1").partition("/")
    return float(n) / float(d or 1) if float(d or 1) else 0.0


def cadence(path, seconds=600):
    out = run([tool("ffprobe"), "-v", "error", "-select_streams", "v:0", "-read_intervals", f"%+{seconds}", "-show_entries", "packet=pts_time", "-of", "csv=p=0", "file:" + path])
    t = sorted(float(x.strip().strip(",")) for x in out.split() if x.strip().strip(",") not in ("", "N/A"))
    if len(t) < 3:
        return {"variable": False, "rate": None}
    d = sorted(b - a for a, b in zip(t, t[1:]))
    mid = d[len(d) // 2]
    if mid <= 0:
        return {"variable": True, "rate": (30, 1)}
    odd = sum(1 for x in d if abs(x - mid) > max(0.0025, mid * 0.12))
    even = [x for x in d if abs(x - mid) <= max(0.0025, mid * 0.12)]
    rate = len(even) / sum(even) if odd / len(d) < 0.2 else (len(t) - 1) / (t[-1] - t[0])
    near = min(RATES, key=lambda r: abs(r[0] / r[1] - rate) / (r[0] / r[1]))
    return {"variable": odd > max(1, len(d) * 0.005), "rate": near}


class Stalled(Exception):
    pass


def ffmpeg(args, total, tick, pace=None):
    cmd = [tool("ffmpeg"), "-hide_banner", "-nostdin", "-loglevel", "error", "-progress", "pipe:1", "-stats_period", "0.25", "-y"] + args
    log = os.path.join(os.path.dirname(args[-1].removeprefix("file:")), "ffmpeg.log")
    with open(log, "wb") as err:
        p = subprocess.Popen(cmd, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=err, text=True, encoding="utf-8", errors="replace", **system.QUIET)
        at, stuck = [0.0], threading.Event()

        def watch():
            begin, seen = time.monotonic(), []
            while p.poll() is None:
                now = time.monotonic()
                if at[0] > 0:
                    seen.append((now, at[0]))
                    while now - seen[0][0] > WINDOW + 0.5:
                        seen.pop(0)
                late = now - begin > PATIENCE if at[0] <= 0 else now - seen[0][0] >= WINDOW and (at[0] - seen[0][1]) / (now - seen[0][0]) < pace and at[0] < total * 0.95
                if late:
                    stuck.set()
                    p.kill()
                    return
                time.sleep(0.2)

        if pace:
            threading.Thread(target=watch, daemon=True).start()
        for line in p.stdout:
            k, _, v = line.strip().partition("=")
            if k == "out_time_us" and v.lstrip("-").isdigit():
                at[0] = int(v) / 1e6
                if total:
                    tick(max(0.0, min(1.0, int(v) / 1e6 / total)))
        p.wait()
    if stuck.is_set():
        raise Stalled()
    if p.returncode:
        with open(log, "rb") as f:
            text = f.read()[-800:].decode("utf-8", "replace")
        raise problem("space" if "No space left" in text else "process", text)


def quality(width, height, fps, software=False):
    rate = str(int(max(2e6, min(8e7, width * height * (fps or 30) * 0.08))))
    if system.WINDOWS:
        how = ["-hw_encoding", "0" if software else "1", "-rate_control", "u_vbr", "-b:v", rate]
        return ["-c:v", "h264_mf", *how, "-profile:v", "100", "-pix_fmt", "nv12", "-g", str(max(12, round((fps or 30) / 2))), "-bf", "0", "-tag:v", "avc1"]
    how = ["-require_sw", "1", "-b:v", rate] if software else ["-q:v", "68"]
    return ["-c:v", "h264_videotoolbox", *how, "-profile:v", "high", "-pix_fmt", "yuv420p", "-g", str(max(12, round((fps or 30) / 2))), "-bf", "0", "-tag:v", "avc1"]


def inputs(files, trim):
    out = []
    for f in files:
        if trim:
            out += ["-ss", f"{max(0.0, trim[0] - f.get('time', 0)):.6f}"]
        out += ["-i", "file:" + f["path"]]
    return out


def build(files, o, folder, title, tick):
    media = [dict(f, info=probe(f["path"])) for f in files]
    trim = o.get("trim")
    v = next((i for i, m in enumerate(media) if m["info"]["video"]), None)
    a = next((i for i in range(len(media) - 1, -1, -1) if media[i]["info"]["audio"]), None)
    total = trim[1] - trim[0] if trim else max(m["info"]["duration"] for m in media)
    head = inputs(media, trim)
    tail = ["-map_metadata", "-1", "-map_chapters", "-1", "-metadata", "title=" + title[:200], "-max_muxing_queue_size", "4096"] + (["-t", f"{total:.6f}"] if trim else [])
    if o["mode"] == "audio":
        if a is None:
            raise problem("nosound")
        s = media[a]["info"]["audio"]
        plain = s["codec_name"] == "aac" and "HE" not in str(s.get("profile")) and not trim
        fmt = o["audioFormat"]
        if fmt == "wav":
            ext, codec = ".wav", ["-c:a", "pcm_s24le" if o.get("depth") == 24 else "pcm_s16le", "-ar", str(o.get("rate") or 48000), "-rf64", "auto"]
        elif fmt == "mp3":
            ext, codec = ".mp3", ["-c:a", "libmp3lame", "-b:a", f"{o.get('bitrate') or 320}k", "-id3v2_version", "3"]
        else:
            ext, codec = ".m4a", (["-c:a", "copy"] if plain else ["-c:a", AAC, "-b:a", "256k"]) + ["-movflags", "+faststart"]
        out = os.path.join(folder, "out" + ext)
        ffmpeg(head + ["-map", f"{a}:a:0", "-vn"] + codec + tail + ["file:" + out], total, tick)
        return finish(out, ext, o, total, {"converted": codec[1] != "copy"})
    if v is None:
        raise problem("novideo")
    x = media[v]["info"]["video"]
    fps = ratio(x.get("avg_frame_rate"))
    beat = cadence(media[v]["path"])
    steady = o.get("steady", True) and beat["variable"]
    prores = o["format"] == "prores"
    keep = x["codec_name"] == "h264" or (o["format"] == "original" and x["codec_name"] == "hevc")
    copy = keep and not trim and not steady and not prores and (x["codec_name"] == "hevc" or x.get("pix_fmt") in ("yuv420p", "yuvj420p"))
    hard = not prores and not copy
    if prores:
        codec = ["-c:v", "prores_ks", "-profile:v", "2", "-vendor", "apl0", "-pix_fmt", "yuv422p10le"]
    elif copy:
        codec = ["-c:v", "copy", "-tag:v", "hvc1" if x["codec_name"] == "hevc" else "avc1"]
    else:
        codec = quality(x["width"], x["height"], fps)
    if not copy:
        codec += ["-fps_mode", "cfr", "-r", f"{beat['rate'][0]}/{beat['rate'][1]}"] if steady else (["-fps_mode", "passthrough"] if beat["variable"] or not beat["rate"] else ["-fps_mode", "cfr", "-r", f"{beat['rate'][0]}/{beat['rate'][1]}"])
    ext = ".mov" if prores else ".mp4"
    maps, sound = ["-map", f"{v}:v:0"], ["-an"]
    if o.get("sound", True) and a is not None:
        s = media[a]["info"]["audio"]
        maps += ["-map", f"{a}:a:0"]
        if prores:
            sound = ["-c:a", "pcm_s16le", "-ar", "48000"]
        elif s["codec_name"] == "aac" and "HE" not in str(s.get("profile")) and not trim and not steady:
            sound = ["-c:a", "copy"]
        else:
            sound = ["-c:a", AAC, "-b:a", "256k", "-ar", "48000"]
    out = os.path.join(folder, "out" + ext)
    speed = ["-hwaccel", "videotoolbox"] if not system.WINDOWS and not copy and x["codec_name"] in ("h264", "hevc", "vp9") and x["width"] * x["height"] > 1280 * 720 else []
    end = sound + tail + ["-movflags", "+faststart", "file:" + out]
    top = [0.0]

    def forward(v):
        top[0] = max(top[0], v)
        tick(top[0])

    try:
        ffmpeg(speed + head + maps + codec + end, total, forward, (1.2e7 if system.WINDOWS else 6e7) / (x["width"] * x["height"] * (fps or 30)) if hard else None)
    except (Stalled, Problem) as e:
        if not hard or getattr(e, "code", "") == "space":
            raise
        swap = codec[len(quality(x["width"], x["height"], fps)):]
        ffmpeg(head + maps + quality(x["width"], x["height"], fps, True) + swap + end, total, forward)
    return finish(out, ext, o, total, {"converted": not copy, "steady": steady})


def finish(out, ext, o, total, extra):
    got = probe(out)
    if not got["audio" if o["mode"] == "audio" else "video"] or got["duration"] <= 0 or (total and abs(got["duration"] - total) > max(1.0, total * 0.02)):
        raise problem("process", f"expected {total:.2f} s, got {got['duration']:.2f} s")
    v, a = got["video"], got["audio"]
    names = {"h264": "H.264", "hevc": "HEVC", "prores": "ProRes 422", "pcm_s16le": "WAV 16-bit", "pcm_s24le": "WAV 24-bit", "mp3": "MP3", "aac": "AAC"}
    text = f"{names.get(v['codec_name'], v['codec_name'])}, {v['width']} x {v['height']}, {ratio(v['avg_frame_rate']):.3f}".rstrip("0").rstrip(".") + " fps" if o["mode"] == "video" else f"{names.get(a['codec_name'], a['codec_name'])}, {int(a['sample_rate']) / 1000:g} kHz"
    return dict(extra, path=out, ext=ext, duration=got["duration"], text=text, bytes=os.path.getsize(out))
