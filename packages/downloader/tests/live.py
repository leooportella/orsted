import json
import os
import queue
import shutil
import subprocess
import sys
import tempfile
import threading
import time

SUPPORT = os.environ.get("ORSTED_SUPPORT", os.path.expanduser("~/Library/Application Support/Orsted/Downloader"))
FULL = shutil.which("ffmpeg") or "/opt/homebrew/bin/ffmpeg"
SHORT, FILM = "https://www.youtube.com/shorts/QP5Fs3AYuWE", "https://www.youtube.com/watch?v=aqz-KE-bpKQ"
TIKTOK, REEL = "https://www.tiktok.com/@nasa/video/7719178386123312398", "https://www.instagram.com/reel/DSXyuh8AYKa/"
results = []


def check(name, ok, info=""):
    results.append(bool(ok))
    print("PASS" if ok else "FAIL", name, f"| {info}" if info else "", flush=True)


class Server:
    def __init__(self, home):
        env = {"HOME": home, "PATH": "/usr/bin:/bin", "LANG": "en_US.UTF-8", "TMPDIR": tempfile.gettempdir(), "PYTHONPATH": SUPPORT + "/engine", "ORSTED_TOOLS": SUPPORT + "/tools", "PYTHONDONTWRITEBYTECODE": "1"}
        self.p = subprocess.Popen([SUPPORT + "/runtime/bin/python3.12", "-m", "orsted_downloader.server", "--home", home + "/support"], stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True, env=env)
        self.n, self.w, self.jobs, self.states = 0, {}, {}, {}
        threading.Thread(target=self.read, daemon=True).start()

    def read(self):
        for l in self.p.stdout:
            m = json.loads(l)
            if m.get("event") == "job":
                j = m["job"]
                self.jobs[j["id"]] = j
                self.states.setdefault(j["id"], []).append((time.time(), j["state"], j["progress"]))
            elif m.get("id") in self.w:
                self.w.pop(m["id"]).put(m)

    def ask(self, op, **k):
        self.n += 1
        q = self.w[self.n] = queue.Queue()
        self.p.stdin.write(json.dumps({"id": self.n, "op": op, **k}) + "\n")
        self.p.stdin.flush()
        m = q.get(timeout=120)
        return m.get("result", m.get("error"))

    def wait(self, i, seconds=240):
        end = time.time() + seconds
        while time.time() < end and self.jobs[i]["state"] not in ("saved", "failed", "canceled"):
            time.sleep(0.03)
        return self.jobs[i]

    def get(self, *urls, reuse=False, **o):
        t = time.time()
        r = self.ask("start", items=[{"url": u} for u in urls], options=o, storage={"place": "project", "reuse": reuse}, project=PROJECT)
        l = [self.wait(j["id"]) for j in r["jobs"]]
        return l[0] if len(l) == 1 else l, time.time() - t


def probe(p):
    j = json.loads(subprocess.run([SUPPORT + "/tools/ffprobe", "-v", "error", "-of", "json", "-show_streams", "-show_format", p], capture_output=True, text=True).stdout)
    s = {x["codec_type"]: x for x in j["streams"]}
    return s.get("video"), s.get("audio"), float(j["format"]["duration"])


def said(j):
    return f"{j['state']} {j['text'] or (j['error'] or {}).get('message')} {j['note']}"


home = tempfile.mkdtemp(prefix="orsted live ")
PROJECT = os.path.join(home, "Edição 日本", "Edit.prproj")
os.makedirs(os.path.dirname(PROJECT))
open(PROJECT, "w").close()
s = Server(home)
for name, u, size, length in (("YouTube video 480p", FILM, (854, 480), 634.6), ("YouTube Short", SHORT, (1080, 1920), 35.4), ("TikTok", TIKTOK, (720, 1280), 72.8), ("Instagram Reel", REEL, (1080, 1920), 31.6)):
    j, t = s.get(u, quality=480 if u == FILM else 1080)
    ok = j["state"] == "saved"
    v, a, d = probe(j["path"]) if ok else (None, None, 0)
    check(name, ok and v["codec_name"] == "h264" and a["codec_name"] == "aac" and (v["width"], v["height"]) == size and abs(d - length) < 0.3, f"{t:.1f} s, {said(j)}, {d:.2f} s")
    if ok:
        p = [x[2] for x in s.states[j["id"]] if x[1] == "downloading" and x[2] is not None]
        check(name + " progress never goes back", p == sorted(p), f"{len(p)} updates")
j, _ = s.get("https://www.instagram.com/p/DSXyuh8AYKa/", quality=480)
check("Instagram post link", j["state"] == "saved", said(j))
j, _ = s.get(FILM, mode="audio")
v, a, d = probe(j["path"])
check("audio as WAV", a["codec_name"] == "pcm_s16le" and a["sample_rate"] == "48000" and not v and abs(d - 634.6) < 0.2, f"{d:.3f} s")
j, _ = s.get(TIKTOK, mode="audio")
d = probe(j["path"])[2]
check("TikTok audio is the sound of the video", abs(d - 72.8) < 0.3, f"{d:.2f} s")
for f, c in (("mp3", "mp3"), ("m4a", "aac"), ("original", "aac")):
    j, _ = s.get(SHORT, mode="audio", audioFormat=f)
    v, a, d = probe(j["path"])
    check("audio as " + f, a["codec_name"] == c and not v and abs(d - 35.4) < 0.15, f"{j['text']} {d:.3f} s")
j, _ = s.get(SHORT, sound=False)
v, a, d = probe(j["path"])
check("video only", v and not a, j["text"])
j, _ = s.get(SHORT, format="prores", quality=720)
check("ProRes", probe(j["path"])[0]["codec_name"] == "prores" and j["path"].endswith(".mov"), j["text"])
j, _ = s.get(TIKTOK, format="original")
check("original format", j["state"] == "saved", said(j))
j, _ = s.get(SHORT, quality=2160)
check("missing size is reported", "2160p is not available. Using 1080p." in j["note"], j["note"])
j, t = s.get(FILM, quality=2160, trim=[120, 125])
v, a, d = probe(j["path"])
check("2160p trimmed", (v["width"], v["height"], v["avg_frame_rate"]) == (3840, 2160, "60/1") and abs(d - 5) < 0.05, f"{t:.1f} s, {j['text']}")
j, t = s.get(FILM, quality=480, trim=[300.4, 306.4])
whole = next(e["path"] for e in s.ask("history") if "480" in e["format"] and "(" not in os.path.basename(e["path"]) and "Bunny" in e["title"])
r = subprocess.run([FULL, "-nostdin", "-v", "info", "-i", j["path"], "-ss", "300.4", "-t", "6", "-i", whole, "-lavfi", "[0:v][1:v]ssim;[0:a]aformat=channel_layouts=mono,aresample=48000[a];[1:a]aformat=channel_layouts=mono,aresample=48000[b];[a][b]axcorrelate=size=48000,ametadata=print:file=-:key=x,volumedetect", "-f", "null", "-"], capture_output=True, text=True, stdin=subprocess.DEVNULL, timeout=60).stderr
ssim, corr = float(r.split("All:")[1].split()[0]), float(r.split("mean_volume: ")[1].split()[0])
check("partial trim equals the whole file", ssim > 0.97 and corr > -1, f"{t:.1f} s, SSIM {ssim:.4f}, audio correlation {10 ** (corr / 20):.3f}")
j, t = s.get(SHORT, reuse=True, quality=1080)
check("duplicate is reused without the network", j["reused"] and t < 0.5, f"{t:.2f} s")
j, _ = s.get(SHORT, quality=1080)
check("same title does not overwrite", j["state"] == "saved" and len({e["path"] for e in s.ask("history") if e["path"]}) == len([e for e in s.ask("history") if e["path"]]), os.path.basename(j["path"]))
os.unlink(j["path"])
check("deleted file is noticed", any(e["missing"] for e in s.ask("history")))
for u, code in (("https://youtu.be/BaW_jenozKc", "unavailable"), ("https://www.tiktok.com/@nasa/video/1234567890123456789", None), ("https://www.instagram.com/reel/AAAAAAAAAAA/", None), ("https://www.youtube.com/watch?v=07FYdnEawAQ", None)):
    e = s.ask("probe", url=u)
    check("unavailable " + u.split("/")[2], "code" in e and e["code"] not in ("internal", "network") and (not code or e["code"] == code), f"{e.get('code')}: {e.get('message')}")
check("unsupported", s.ask("probe", url="https://vimeo.com/1")["code"] == "unsupported")
r = s.ask("start", items=[{"url": FILM}], options={"quality": 1080}, storage={"place": "project"}, project=PROJECT)["jobs"][0]["id"]
while not (s.jobs[r]["progress"] or 0) > 0.05 and s.jobs[r]["state"] != "failed":
    time.sleep(0.01)
t = time.time()
s.ask("cancel", job=r)
s.wait(r)
t = time.time() - t
time.sleep(0.3)
check("cancel", s.jobs[r]["state"] == "canceled" and t < 0.5 and not os.listdir(home + "/support/cache/work"), f"{t * 1000:.0f} ms")
before = set(os.listdir(os.path.dirname(PROJECT) + "/Orsted Media/Video"))
check("canceled leaves no file", not any(n.startswith(".") for n in before))
r = s.ask("start", items=[{"url": FILM}], options={"quality": 720}, storage={"place": "project"}, project=PROJECT)["jobs"][0]["id"]
while not (s.jobs[r]["progress"] or 0) > 0.05 and s.jobs[r]["state"] != "failed":
    time.sleep(0.01)
s.ask("cancel", job=r)
s.wait(r)
s.ask("retry", job=r)
time.sleep(0.2)
check("retry after cancel", s.wait(r)["state"] == "saved", said(s.jobs[r]))
l, t = s.get(SHORT, TIKTOK, REEL, FILM, quality=480, sound=False)
busy = sorted((x[0], j["id"], x[1]) for j in l for x in s.states[j["id"]])
now, peak = {}, 0
for _, i, st in busy:
    now[i] = st
    peak = max(peak, sum(v in ("preparing", "downloading") for v in now.values()))
check("four items, two at a time", all(j["state"] == "saved" for j in l) and peak == 2, f"{t:.1f} s, peak {peak}")
check("list is not expanded by itself", s.ask("probe", url="https://www.youtube.com/playlist?list=PLiuUQ9asub3Ta8mqP5LNiOhOygRzue8kN").get("collection", {}).get("more") is True)
check("list cannot be downloaded directly", s.ask("start", items=[{"url": "https://www.youtube.com/@NASA"}], options={}, storage={})["code"] == "unsupported")
check("video link inside a list stays one video", "view" in s.ask("probe", url=FILM + "&list=PLiuUQ9asub3Ta8mqP5LNiOhOygRzue8kN"))
s.p.stdin.close()
s.p.wait(5)
time.sleep(0.5)
check("nothing keeps running", home not in subprocess.run(["ps", "-axo", "command"], capture_output=True, text=True).stdout)
shutil.rmtree(home)
print(f"{sum(results)}/{len(results)}")
sys.exit(0 if all(results) else 1)
