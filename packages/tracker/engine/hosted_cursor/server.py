import faulthandler
import hashlib
import json
import os
import shutil
import sys
import threading
import time
import traceback
import urllib.parse
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import numpy as np

from .report import STEP, note

VERSION = "1.0.0"
HOME = Path(os.environ.get("HC_HOME", str(Path.home() / "Library/Application Support/Hosted Cursor")))
CACHE = HOME / "cache"
TRACKS = HOME / "tracks"
MODELS = Path(os.environ.get("HC_MODELS", str(HOME / "models")))
TOKEN = os.environ.get("HC_TOKEN", "")
IDLE_UNLOAD = 600
MAX_FRAMES = 3600
PREVIEW_W = 1280
FULL_KEPT = 8

WEIGHTS = {
    "sam2.1_hiera_small.pt": "https://dl.fbaipublicfiles.com/segment_anything_2/092824/sam2.1_hiera_small.pt",
    "bootstapir_checkpoint_v2.pt": "https://storage.googleapis.com/dm-tapnet/bootstap/bootstapir_checkpoint_v2.pt",
}


class ApiError(Exception):
    def __init__(self, message, code=400, id=None):
        super().__init__(message)
        self.code = code
        self.id = id


class Engine:
    def __init__(self):
        self.lock = threading.Lock()
        self.tracker = None
        self.error = None
        self.loading = False
        self.load_seconds = None
        self.last = time.time()
        self.device = None

    def ensure(self):
        with self.lock:
            self.last = time.time()
            if self.tracker:
                return self.tracker
            self.loading = True
            note("models.begin")
            try:
                t0 = time.time()
                import torch

                from .points import PointTracker
                from .segment import Segmenter
                from .tracker import Tracker

                want = os.environ.get("HC_DEVICE")
                self.device = want or ("mps" if torch.backends.mps.is_available() else "cpu")
                for n in WEIGHTS:
                    if not (MODELS / n).exists():
                        raise ApiError("The model " + n + " is missing. Repair Orsted Tracker in Orsted Launcher.", 500)
                seg = Segmenter(str(MODELS / "sam2.1_hiera_small.pt"), self.device)
                pts = PointTracker(str(MODELS / "bootstapir_checkpoint_v2.pt"), self.device)
                self.tracker = Tracker(seg, pts)
                self.load_seconds = round(time.time() - t0, 2)
                note("models.ready", device=self.device, torch=torch.__version__, seconds=self.load_seconds)
                self.error = None
                return self.tracker
            except Exception as e:
                self.error = str(e)
                note("models.failed", kind=e.__class__.__name__, text=e)
                raise
            finally:
                self.loading = False

    def release(self):
        import gc

        gc.collect()
        if self.device == "mps":
            import torch

            torch.mps.empty_cache()

    def unload_if_idle(self):
        with self.lock:
            if self.tracker and time.time() - self.last > IDLE_UNLOAD and not any(s.busy() for s in SESSIONS.values()):
                self.tracker = None
                for s in SESSIONS.values():
                    if s.clip:
                        s.clip.seg_feats.clear()
        if not self.tracker:
            self.release()


ENGINE = Engine()
SESSIONS = {}
SESSION_LOCK = threading.Lock()


def source_key(path):
    st = os.stat(path)
    return hashlib.sha1(f"{os.path.realpath(path)}|{st.st_size}|{int(st.st_mtime)}".encode()).hexdigest()[:20]


class Session:
    def __init__(self, req):
        STEP.at("libraries")
        media, Clip, Track = libraries()
        self.id = hashlib.sha1(os.urandom(12)).hexdigest()[:12]
        self.path = req["path"]
        STEP.at("container")
        try:
            self.info = media.probe(self.path, lambda: STEP.at("probe"))
        except media.MediaError as e:
            raise ApiError(str(e), 400, "TRACKER_MEDIA_OPEN_FAILED")
        STEP.at("session")
        if self.info["rotation"] % 360:
            raise ApiError("Video with rotation metadata is not supported yet. Transcode the clip first.")
        n = int(req["frames"])
        if n < 2:
            raise ApiError("The range needs at least 2 frames.")
        if n > MAX_FRAMES:
            raise ApiError(f"This range is too long ({n} frames). Trim the clip to {MAX_FRAMES} frames or fewer.")
        self.src_in = float(req["srcIn"])
        self.fps = float(req["fps"])
        self.times = self.src_in + np.arange(n) / self.fps
        self.offset = float(req.get("offset") or 0)
        last = self.info["duration"]
        if last and self.times[-1] - self.offset > last + 1.5 / self.fps:
            raise ApiError("The range goes past the end of the source media.")
        self.key = str(req.get("key") or source_key(self.path))
        self.dir = CACHE / self.id
        self.dir.mkdir(parents=True, exist_ok=True)
        self.clip = Clip(self.path, self.times - self.offset, self.info["width"], self.info["height"])
        self.track = Track()
        self.track_id = None
        self.lo, self.hi = 0, n - 1
        self.ready = np.zeros(n, bool)
        self.state = {"stage": "decoding", "error": None, "id": None}
        self.job = None
        self.stop = threading.Event()
        self.paused = threading.Event()
        self.tracked = False
        self.dirty = None
        self.saved = None
        self.distance = None
        self.timing = {}
        self.wanted = None
        self.reading = threading.Lock()
        self.pw = min(PREVIEW_W, self.info["width"])
        self.ph = int(round(self.pw * self.info["height"] / (self.info["width"] * self.info["par"]) / 2)) * 2
        self.restore()
        self.thread = threading.Thread(target=self._decode, daemon=True)
        self.thread.start()

    def busy(self):
        return bool(self.job and self.job["state"] == "running")

    def _hold(self):
        while self.paused.is_set() and not self.stop.is_set() and not self.busy():
            time.sleep(0.05)
        return self.stop.is_set()

    def _decode(self):
        from . import media
        from .segment import SIZE

        try:
            t0 = time.time()
            grid = set(self.clip.grid)
            for i, f in media.iterate(self.path, self.clip.times, self._hold):
                self.clip.sig[i] = media.small_rgb(f, 64, 36)
                if i in grid:
                    self.clip.seg_rgb[i] = media.small_rgb(f, SIZE, SIZE)
                tmp = self.dir / f"{i}.tmp"
                media.write_jpeg(media.small_rgb(f, self.pw, self.ph), tmp, 84)
                os.replace(tmp, self.dir / f"{i}.jpg")
                self.ready[i] = True
                if "first" not in self.timing:
                    self.timing["first"] = round(time.time() - t0, 3)
                    note("decode.first", sid=self.id, frame=i, seconds=self.timing["first"])
            self.clip.find_cuts()
            self.timing["decode"] = round(time.time() - t0, 2)
            note("decode.done", sid=self.id, ready=int(self.ready.sum()), frames=self.clip.n, seconds=self.timing["decode"])
            self.state["stage"] = "encoding"
            t0 = time.time()
            tk = ENGINE.ensure()
            tk.ensure_feats(self.clip, self.clip.grid, self.stop.is_set)
            self._outlines(tk)
            self.timing["prepare"] = round(time.time() - t0, 2)
            self.state["stage"] = "ready"
        except media.Cancelled:
            self.state["stage"] = "closed"
        except Exception as e:
            traceback.print_exc(file=sys.stderr)
            id = "TRACKER_ANALYSIS_LOAD_FAILED" if self.state["stage"] == "encoding" else "TRACKER_DECODE_FAILED" if self.ready.any() else "TRACKER_FIRST_FRAME_FAILED"
            note("decode.failed", sid=self.id, id=id, kind=e.__class__.__name__, text=e)
            self.state = {"stage": "error", "error": str(e), "id": id}

    def full(self, i):
        from . import media

        self.wanted = i
        p = self.dir / f"{i}.full.jpg"
        with self.reading:
            if not p.exists():
                for _, f in media.iterate(self.path, [self.clip.times[i]], lambda: self.wanted != i or self.stop.is_set()):
                    tmp = self.dir / f"{i}.full.tmp"
                    media.write_jpeg(media.small_rgb(f, f.width, f.height), tmp, 95, 0)
                    os.replace(tmp, p)
                for old in sorted(self.dir.glob("*.full.jpg"), key=lambda q: q.stat().st_mtime)[:-FULL_KEPT]:
                    old.unlink()
            return p.read_bytes()

    def _outlines(self, tk):
        old = self.saved
        for m in old["marks"] if old else []:
            f = int(round((old["srcIn"] + m["frame"] / old["fps"] - self.src_in) * self.fps))
            if m["contours"] or not 0 <= f < self.clip.n:
                continue
            if self.stop.is_set() or self.saved is not old:
                return
            try:
                lv = tk.inspect(self.clip, f, m["x"], m["y"], m["box"])
            except Exception as e:
                note("outline.failed", sid=self.id, kind=e.__class__.__name__, text=e)
                return
            m["contours"] = [outline(q["seed"], m["x"], m["y"]) for q in lv or []]

    def wait_decoded(self):
        self.paused.clear()
        while self.state["stage"] == "decoding":
            time.sleep(0.02)
        if self.state["stage"] == "error":
            raise ApiError(self.state["error"], 500)

    def close(self):
        self.stop.set()
        if self.job:
            self.job["cancel"].set()
            self.job["thread"].join(20)
        self.thread.join(20)
        with self.reading:
            pass
        self.clip.seg_feats.clear()
        self.clip.seg_rgb.clear()
        shutil.rmtree(self.dir, ignore_errors=True)
        ENGINE.release()

    def contours(self, frame):
        m = next((m for m in self.track.marks if m["frame"] == frame), None)
        return m and m.get("contours")

    def add_mark(self, frame, x, y, box=None):
        if self.busy():
            raise ApiError("Wait for the current analysis or cancel it.", 409)
        if not self.lo <= frame <= self.hi:
            raise ApiError("This frame is outside the range.")
        self.wait_decoded()
        tk = ENGINE.ensure()
        exp = None
        others = [m for m in self.track.marks if m["frame"] != frame]
        if others and box is None:
            near = min(others, key=lambda m: abs(m["frame"] - frame))
            exp = [lv["size"] for lv in near["levels"]]
            if self.tracked and getattr(self.track, "size", None) is not None:
                k = float(self.track.size[frame] / max(self.track.size[near["frame"]], 1))
                exp = [e * min(max(k, 0.2), 5) for e in exp]
        lv = tk.inspect(self.clip, frame, x, y, box, exp)
        if lv is None:
            raise ApiError("Could not separate that point from the background. Draw a box around the target.")
        mark = {"frame": frame, "x": x, "y": y, "box": box, "levels": lv, "contours": [outline(q["seed"], x, y) for q in lv]}
        self.track.marks = sorted(others + [mark], key=lambda m: m["frame"])
        mark["order"] = 1 + max([m.get("order", 0) for m in others], default=0)
        self._invalidate(frame)
        return mark

    def _invalidate(self, frame):
        if not self.tracked:
            return
        fr = sorted(m["frame"] for m in self.track.marks if m["frame"] != frame)
        lo = max([f for f in fr if f < frame], default=self.lo)
        hi = min([f for f in fr if f > frame], default=self.hi)
        self.dirty = [min(lo, self.dirty[0]), max(hi, self.dirty[1])] if self.dirty else [lo, hi]

    def undo_mark(self):
        if self.busy():
            raise ApiError("Wait for the current analysis or cancel it.", 409)
        if self.track.marks:
            last = max(self.track.marks, key=lambda m: m["order"])
            self._invalidate(last["frame"])
            self.track.marks.remove(last)
        if not self.track.marks:
            self.reset()

    def reset(self):
        from .tracker import Track

        if self.busy():
            raise ApiError("Wait for the current analysis or cancel it.", 409)
        self.track = Track()
        self.track_id = None
        self.tracked = False
        self.dirty = None
        self.saved = None
        self.distance = None

    def set_range(self, lo, hi):
        lo, hi = max(0, int(lo)), min(self.clip.n - 1, int(hi))
        if hi - lo < 1:
            raise ApiError("The range needs at least 2 frames.")
        if (lo, hi) == (self.lo, self.hi):
            return
        if self.tracked and (lo < self.lo or hi > self.hi) and not self.saved:
            self.dirty = [lo, hi]
        self.lo, self.hi = lo, hi

    def start(self):
        if self.busy():
            raise ApiError("An analysis is already running.", 409)
        marks = [m for m in self.track.marks if self.lo <= m["frame"] <= self.hi]
        if not marks:
            raise ApiError("Click the target before tracking.")
        self.saved = None
        lo, hi = (self.dirty if self.tracked and self.dirty else (self.lo, self.hi))
        lo, hi = max(lo, self.lo), min(hi, self.hi)
        if not any(lo <= m["frame"] <= hi for m in marks):
            lo, hi = self.lo, self.hi
        job = {"state": "running", "progress": 0.0, "stage": "Preparing", "cancel": threading.Event(), "error": None, "t0": time.time(), "range": [lo, hi]}

        def work():
            from . import media

            try:
                stop = lambda: job["cancel"].is_set() or self.stop.is_set()
                while self.state["stage"] in ("decoding",):
                    if stop():
                        raise media.Cancelled()
                    time.sleep(0.02)
                tk = ENGINE.ensure()
                snap = (dict(self.track.masks), dict(self.track.scores), dict(self.track.pairs), dict(self.track.anchor_obs), getattr(self.track, "size", None))

                def prog(f, s):
                    job["progress"], job["stage"] = float(f), s

                try:
                    tk.run(self.clip, self.track, lo, hi, prog, stop)
                except BaseException:
                    self.track.masks, self.track.scores, self.track.pairs, self.track.anchor_obs, self.track.size = snap
                    raise
                self.tracked = True
                self.dirty = None
                self.persist()
                job["progress"], job["state"] = 1.0, "done"
                job["seconds"] = round(time.time() - job["t0"], 2)
            except media.Cancelled:
                job["state"] = "cancelled"
            except Exception as e:
                traceback.print_exc(file=sys.stderr)
                job["state"], job["error"] = "error", str(e)
            finally:
                ENGINE.last = time.time()
                ENGINE.release()

        job["thread"] = threading.Thread(target=work, daemon=True)
        self.job = job
        job["thread"].start()

    def solution(self, mode):
        if self.saved:
            s = self.saved["modes"][mode]
            return {k: np.array(v) for k, v in s.items()}
        if not self.tracked:
            raise ApiError("There is no path yet. Click Track.")
        sol = ENGINE.ensure().solve(self.clip, self.track, mode)
        return {k: sol[k] for k in ("xy", "conf", "status", "size", "offscreen")}

    def measure(self):
        from .distance import measure

        try:
            s = self.solution("region")
            v, ok = measure(self.clip, self.track, s["status"], self.fps, s["size"])
            return np.round(v, 4).tolist() if ok else None
        except Exception as e:
            note("distance.failed", sid=self.id, kind=e.__class__.__name__, text=e)
            return None

    def persist(self):
        TRACKS.mkdir(parents=True, exist_ok=True)
        modes = {}
        for md in ("region", "detail"):
            s = self.solution(md)
            modes[md] = {
                "xy": np.round(s["xy"], 3).tolist(), "conf": np.round(s["conf"], 3).tolist(),
                "status": s["status"].tolist(), "size": np.round(s["size"], 2).tolist(), "offscreen": s["offscreen"].tolist(),
            }
        self.distance = self.measure()
        self.track_id = self.track_id or hashlib.sha1(os.urandom(12)).hexdigest()[:12]
        data = {
            "id": self.track_id, "version": 2, "key": self.key, "path": self.path, "saved": time.time(),
            "fps": self.fps, "srcIn": self.src_in, "n": self.clip.n, "lo": self.lo, "hi": self.hi, "cuts": self.clip.cuts,
            "width": self.clip.W, "height": self.clip.H,
            "marks": [{"frame": m["frame"], "x": m["x"], "y": m["y"], "box": m["box"], "order": m["order"], "contours": m["contours"]} for m in self.track.marks],
            "modes": modes, "distance": self.distance,
        }
        tmp = TRACKS / f"{self.track_id}.tmp"
        tmp.write_text(json.dumps(data))
        os.replace(tmp, TRACKS / f"{self.track_id}.json")

    def restore(self):
        best = None
        for f in TRACKS.glob("*.json") if TRACKS.exists() else []:
            try:
                d = json.loads(f.read_text())
            except (OSError, ValueError):
                continue
            if d.get("key") != self.key:
                continue
            a = d["srcIn"] + d["lo"] / d["fps"]
            b = d["srcIn"] + d["hi"] / d["fps"]
            t0, t1 = self.times[0], self.times[-1]
            over = min(b, t1) - max(a, t0)
            if over < 0.6 * max(t1 - t0, 1e-6) and over < 0.9 * (b - a):
                continue
            rank = (over, d["saved"])
            if over > 0 and (best is None or rank > best[0]):
                best = (rank, d, a, b)
        if not best:
            return
        _, d, a, b = best
        src = d["srcIn"] + np.arange(d["n"]) / d["fps"]
        inside = np.where((self.times >= a - 0.5 / self.fps) & (self.times <= b + 0.5 / self.fps))[0]
        if len(inside) < 2:
            return
        self.lo, self.hi = int(inside[0]), int(inside[-1])
        modes = {}
        near = np.clip(np.round((self.times - d["srcIn"]) * d["fps"]).astype(int), 0, d["n"] - 1)
        for md, s in d["modes"].items():
            xy = np.array(s["xy"])
            modes[md] = {
                "xy": np.stack([np.interp(self.times, src, xy[:, q]) for q in (0, 1)], 1).tolist(),
                "conf": np.array(s["conf"])[near].tolist(), "status": np.array(s["status"])[near].tolist(),
                "size": np.array(s["size"])[near].tolist(), "offscreen": np.array(s["offscreen"])[near].tolist(),
            }
        self.saved = {"id": d["id"], "modes": modes, "marks": d["marks"], "srcIn": d["srcIn"], "fps": d["fps"], "cuts": d["cuts"]}
        if d.get("version", 1) < 2:
            self.saved["marks"] = [{**m, "contours": []} for m in d["marks"]]
        self.distance = np.interp(self.times, src, d["distance"]).round(4).tolist() if d.get("distance") else None
        self.tracked = True
        self.pending = d["marks"]

    def revive(self):
        if not self.saved:
            return
        old = self.saved
        self.wait_decoded()
        self.saved, self.tracked, self.dirty = None, False, None
        for m in sorted(old["marks"], key=lambda q: q["order"]):
            f = int(round((old["srcIn"] + m["frame"] / old["fps"] - self.src_in) * self.fps))
            if self.lo <= f <= self.hi:
                self.add_mark(f, m["x"], m["y"], m["box"])

    def marks_json(self):
        if self.saved:
            out = []
            for m in self.saved["marks"]:
                f = int(round((self.saved["srcIn"] + m["frame"] / self.saved["fps"] - self.src_in) * self.fps))
                if 0 <= f < self.clip.n:
                    out.append({"frame": f, "x": m["x"], "y": m["y"], "contours": m["contours"]})
            return out
        return [{"frame": m["frame"], "x": m["x"], "y": m["y"], "contours": m["contours"]} for m in self.track.marks]

    def status_json(self):
        j = self.job
        return {
            "stage": self.state["stage"], "error": self.state["error"], "errorId": self.state.get("id"),
            "paused": self.paused.is_set(), "ready": int(self.ready.sum()), "frames": self.clip.n, "cuts": self.clip.cuts,
            "range": [self.lo, self.hi], "marks": self.marks_json(), "tracked": self.tracked, "dirty": self.dirty,
            "restored": bool(self.saved), "timing": self.timing,
            "job": j and {k: j.get(k) for k in ("state", "progress", "stage", "error", "seconds", "range")},
        }

    def calibrate(self, req):
        from PIL import Image

        i = int(req["frame"])
        self.wait_decoded()
        if not os.path.exists(req["file"]):
            raise ApiError("Could not check the media size in the Program Monitor.")
        want = np.asarray(Image.open(req["file"]).convert("L").resize((480, max(2, int(round(480 * req["seqH"] / req["seqW"]))))), float)
        src = Image.open(self.dir / f"{i}.jpg").convert("L")
        k = 480 / req["seqW"]
        mw, mh = self.clip.W * self.info["par"], self.clip.H
        best = []
        for name, fit in (("native", 1.0), ("frame", min(req["seqW"] / mw, req["seqH"] / mh))):
            sx, sy = req["scaleX"] / 100 * fit * mw / src.width * k, req["scaleY"] / 100 * fit * mh / src.height * k
            ox = req["position"][0] * 480 - req["anchor"][0] * mw * fit * req["scaleX"] / 100 * k
            oy = req["position"][1] * want.shape[0] - req["anchor"][1] * mh * fit * req["scaleY"] / 100 * k
            im = src.transform((want.shape[1], want.shape[0]), Image.AFFINE, (1 / sx, 0, -ox / sx, 0, 1 / sy, -oy / sy), Image.BILINEAR)
            a = np.asarray(im, float)
            a, b = a - a.mean(), want - want.mean()
            best.append((float((a * b).sum() / (np.sqrt((a * a).sum() * (b * b).sum()) + 1e-6)), fit, name))
        best.sort(reverse=True)
        return {"fit": best[0][1], "kind": best[0][2], "score": round(best[0][0], 3), "other": round(best[1][0], 3)}

    def camera(self, req):
        from . import camera as cam

        lo, hi = self.lo, self.hi
        mode = "detail" if req.get("follow") == "detail" else "region"
        s = self.solution(mode)
        sol = {k: v[lo : hi + 1] for k, v in s.items()}
        g = req["geo"]
        n = hi - lo + 1
        for k in ("scaleX", "scaleY", "rotation", "anchor", "position"):
            if len(g[k]) != self.clip.n:
                raise ApiError("The clip geometry changed. Reload the clip.")
            g[k] = g[k][lo : hi + 1]
        g["mediaW"], g["mediaH"], g["par"], g["fps"] = self.clip.W * self.info["par"], self.clip.H, self.info["par"], self.fps
        cuts = [c - lo for c in self.clip.cuts if lo < c <= hi]
        marks = [m["frame"] - lo for m in self.marks_json() if lo <= m["frame"] <= hi]
        o = req.get("options", {})
        c = cam.camera(sol, g, o, cuts, marks)
        keys = cam.keyframes(c["pos"], int(o.get("step", 2)), cuts, marks)
        W, H = g["seqW"], g["seqH"]
        return {
            "lo": lo, "hi": hi, "n": n,
            "keys": [{"frame": lo + k, "x": float(c["pos"][k][0] / W), "y": float(c["pos"][k][1] / H)} for k in keys],
            "pos": np.round(c["pos"] / [W, H], 6).tolist(),
            "track": np.round(sol["xy"] / [self.clip.W, self.clip.H], 5).tolist(),
            "conf": np.round(sol["conf"], 3).tolist(), "status": sol["status"].tolist(),
            "limited": c["limited"].tolist(), "guard": bool(c["guard"]),
            "segments": [{**q, "from": q["from"] + lo, "to": q["to"] + lo} for q in cam.segments(sol["status"], c["limited"])],
            "trackId": self.track_id or (self.saved and self.saved["id"]),
        }


def outline(logits, x, y):
    import torch
    import torch.nn.functional as F
    from scipy.ndimage import binary_erosion, binary_opening, label

    m = F.interpolate(torch.as_tensor(logits).float().cpu()[None, None], (270, 480), mode="bilinear", align_corners=False)[0, 0].numpy() > 0
    clean = binary_opening(m, iterations=2)
    lab, k = label(clean if clean.sum() > 0.7 * m.sum() else m)
    if k == 0:
        return []
    big = lab[min(269, max(0, int(y * 270))), min(479, max(0, int(x * 480)))] or np.argmax(np.bincount(lab.ravel())[1:]) + 1
    m = np.pad(lab == big, 1)
    edge = m & ~binary_erosion(m)
    ys, xs = np.where(m)
    cy, cx = ys.mean(), xs.mean()
    start = tuple(np.argwhere(edge)[0])
    dirs = [(0, 1), (1, 1), (1, 0), (1, -1), (0, -1), (-1, -1), (-1, 0), (-1, 1)]
    path, cur, d = [start], start, 0
    for _ in range(4000):
        for q in range(8):
            z = (d + 6 + q) % 8
            nx = (cur[0] + dirs[z][0], cur[1] + dirs[z][1])
            if m[nx]:
                cur, d = nx, z
                break
        else:
            break
        if cur == start:
            break
        path.append(cur)
    p = np.array(path, float)
    if len(p) > 8:
        ker = 5
        p = np.stack([np.convolve(np.r_[p[-ker:, a], p[:, a], p[:ker, a]], np.ones(ker) / ker, "same")[ker:-ker] for a in (0, 1)], 1)
    p = p[:: max(1, len(p) // 90)]
    return [[round(float((x - 0.5) / 480), 4), round(float((y - 0.5) / 270), 4)] for y, x in p]


def libraries():
    try:
        from . import media
        from .tracker import Clip, Track
    except Exception as e:
        traceback.print_exc(file=sys.stderr)
        name = getattr(e, "name", None) or ""
        id = "TRACKER_DECODER_LOAD_FAILED" if name.split(".")[0] == "av" or "av" in str(e).split() else "TRACKER_LIBRARY_LOAD_FAILED"
        note("libraries.failed", id=id, module=name, kind=e.__class__.__name__, text=e)
        raise ApiError("A part of the tracking engine could not be loaded. Repair Orsted Tracker in Orsted Launcher.", 500, id)
    return media, Clip, Track


def open_session(req):
    if not req.get("path") or not os.path.exists(req["path"]):
        raise ApiError("The media for this clip is offline.", 400, "TRACKER_MEDIA_OFFLINE")
    STEP.begin()
    try:
        with SESSION_LOCK:
            for k in list(SESSIONS):
                SESSIONS.pop(k).close()
            s = Session(req)
            SESSIONS[s.id] = s
        note("open.done", sid=s.id, codec=s.info["codec"], width=s.clip.W, height=s.clip.H, frames=s.clip.n)
        return s
    except Exception as e:
        note("open.failed", id=getattr(e, "id", None), kind=e.__class__.__name__, text=e)
        raise
    finally:
        STEP.end()


def session(q):
    s = SESSIONS.get(q.get("sid"))
    if not s:
        raise ApiError("The session ended. Reload the clip.", 410)
    ENGINE.last = time.time()
    return s


def memory():
    try:
        import resource
    except ImportError:
        return None
    return round(resource.getrusage(resource.RUSAGE_SELF).ru_maxrss / (1e6 if sys.platform == "darwin" else 1e3))


def route(name, q):
    if name == "health":
        return {
            "version": VERSION, "ready": ENGINE.tracker is not None, "loading": ENGINE.loading, "error": ENGINE.error,
            "loadSeconds": ENGINE.load_seconds, "device": ENGINE.device, "rssMB": memory(), "step": STEP.json(),
        }
    if name == "warm":
        threading.Thread(target=lambda: _quiet(ENGINE.ensure), daemon=True).start()
        return {"ok": True}
    if name == "open":
        s = open_session(q)
        return {"sid": s.id, "width": s.clip.W, "height": s.clip.H, "par": s.info["par"], "mediaFps": s.info["fps"], "codec": s.info["codec"], **s.status_json()}
    s = session(q)
    if name == "status":
        return s.status_json()
    if name == "pause":
        (s.paused.set if q.get("on") else s.paused.clear)()
        return s.status_json()
    if name == "mark":
        s.revive()
        m = s.add_mark(int(q["frame"]), float(q["x"]), float(q["y"]), q.get("box"))
        return {"contours": m["contours"], **s.status_json()}
    if name == "undo":
        s.revive()
        s.undo_mark()
        return s.status_json()
    if name == "reset":
        s.reset()
        return s.status_json()
    if name == "range":
        s.set_range(q["lo"], q["hi"])
        return s.status_json()
    if name == "track":
        s.revive()
        s.start()
        return s.status_json()
    if name == "cancel":
        if s.job:
            s.job["cancel"].set()
        return s.status_json()
    if name == "distance":
        return {"size": s.distance if s.tracked else None}
    if name == "camera":
        return s.camera(q)
    if name == "calibrate":
        return s.calibrate(q)
    if name == "close":
        with SESSION_LOCK:
            SESSIONS.pop(s.id, None)
        s.close()
        return {"ok": True}
    raise ApiError("Unknown route.", 404)


def _quiet(f):
    try:
        f()
    except Exception:
        traceback.print_exc(file=sys.stderr)


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, *a):
        pass

    def _send(self, code, body, kind="application/json"):
        self.send_response(code)
        self.send_header("Content-Type", kind)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Headers", "Content-Type, X-Token")
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def _guard(self, tok):
        host = (self.headers.get("Host") or "").split(":")[0]
        return host in ("127.0.0.1", "localhost") and (not TOKEN or tok == TOKEN)

    def do_OPTIONS(self):
        self._send(204, b"")

    def do_GET(self):
        u = urllib.parse.urlparse(self.path)
        q = dict(urllib.parse.parse_qsl(u.query))
        if not self._guard(q.get("k")):
            return self._send(403, b"{}")
        if u.path == "/frame":
            s = SESSIONS.get(q.get("sid"))
            i = int(q.get("i", 0))
            if not s or not 0 <= i < s.clip.n:
                return self._send(404, b"{}")
            if q.get("full"):
                try:
                    return self._send(200, s.full(i), "image/jpeg")
                except Exception as e:
                    if e.__class__.__name__ != "Cancelled":
                        note("full.failed", sid=s.id, frame=i, kind=e.__class__.__name__)
                    return self._send(404, b"{}")
            t0 = time.time()
            while not s.ready[i] and s.state["stage"] == "decoding" and time.time() - t0 < 20:
                time.sleep(0.01)
            try:
                return self._send(200, (s.dir / f"{i}.jpg").read_bytes(), "image/jpeg")
            except OSError:
                return self._send(404, b"{}")
        self._send(404, b"{}")

    def do_POST(self):
        body = self.rfile.read(int(self.headers.get("Content-Length") or 0))
        if not self._guard(self.headers.get("X-Token")):
            return self._send(403, b"{}")
        try:
            out, code = route(self.path.strip("/"), json.loads(body or b"{}")), 200
        except ApiError as e:
            out, code = {"error": str(e), "id": e.id}, e.code
        except Exception as e:
            traceback.print_exc(file=sys.stderr)
            out, code = {"error": str(e) or e.__class__.__name__}, 500
        self._send(code, json.dumps(out, default=lambda v: v.item() if hasattr(v, "item") else list(v)).encode())


def private_input():
    if sys.platform != "win32":
        return 0
    import ctypes
    import msvcrt

    keep = os.dup(0)
    empty = os.open(os.devnull, os.O_RDONLY)
    os.dup2(empty, 0, inheritable=False)
    os.close(empty)
    f = ctypes.WinDLL("kernel32", use_last_error=True).SetStdHandle
    f.argtypes = [ctypes.c_uint32, ctypes.c_void_p]
    f(0xFFFFFFF6, msvcrt.get_osfhandle(0))
    return keep


def main():
    faulthandler.enable(all_threads=False)
    source = private_input()
    note("engine.start", version=VERSION, python=sys.version.split()[0], system=sys.platform, pid=os.getpid())
    HOME.mkdir(parents=True, exist_ok=True)
    shutil.rmtree(CACHE, ignore_errors=True)
    CACHE.mkdir(parents=True, exist_ok=True)
    srv = ThreadingHTTPServer(("127.0.0.1", int(os.environ.get("HC_PORT", "0"))), Handler)
    srv.daemon_threads = True
    print(json.dumps({"port": srv.server_address[1], "version": VERSION}), flush=True)
    threading.Thread(target=srv.serve_forever, daemon=True).start()

    def idle():
        while True:
            time.sleep(60)
            _quiet(ENGINE.unload_if_idle)

    threading.Thread(target=idle, daemon=True).start()
    try:
        while os.read(source, 4096):
            pass
    except KeyboardInterrupt:
        pass
    for s in SESSIONS.values():
        s.stop.set()
    shutil.rmtree(CACHE, ignore_errors=True)
    os._exit(0)


if __name__ == "__main__":
    main()
