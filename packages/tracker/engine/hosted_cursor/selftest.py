import importlib
import json
import os
import queue
import subprocess
import sys
import tempfile
import threading
import time
import urllib.request

import numpy as np


def service(path, n, fps, seconds=240):
    home = tempfile.mkdtemp()
    env = dict(os.environ, HC_HOME=home, HC_TOKEN="selftest", HC_PORT="0", ORSTED_HANG_SECONDS="60")
    quiet = {"creationflags": 0x08000000} if sys.platform == "win32" else {}
    p = subprocess.Popen([sys.executable, "-u", "-m", "hosted_cursor.server"], env=env, stdin=subprocess.PIPE, stdout=subprocess.PIPE, **quiet)
    got = queue.Queue()

    def ask():
        try:
            base = f"http://127.0.0.1:{json.loads(p.stdout.readline())['port']}/"
            opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
            call = lambda name, body: opener.open(urllib.request.Request(base + name, json.dumps(body).encode(), {"X-Token": "selftest"}), timeout=seconds).read()
            s = json.loads(call("open", {"path": path, "srcIn": 0, "fps": fps, "frames": n}))
            data = opener.open(f"{base}frame?sid={s['sid']}&i=0&k=selftest", timeout=30).read()
            got.put(None if data[:2] == b"\xff\xd8" else "the preview was empty")
        except Exception as e:
            got.put(f"{e.__class__.__name__}: {e}")

    threading.Thread(target=ask, daemon=True).start()
    try:
        return got.get(timeout=seconds)
    except queue.Empty:
        return "no answer"
    finally:
        try:
            p.stdin.close()
            p.wait(15)
        except (OSError, subprocess.TimeoutExpired):
            p.kill()


def sample(n, w, h):
    import av

    rng = np.random.default_rng(3)
    back = np.kron(rng.integers(20, 90, (h // 20, w // 20, 3)), np.ones((20, 20, 1))).astype(np.uint8)
    path = os.path.join(tempfile.mkdtemp(), "t.mp4")
    truth = []
    with av.open(path, "w") as c:
        s = c.add_stream("mpeg4", rate=30)
        q = s.codec_context
        q.width, q.height, q.pix_fmt, q.bit_rate = w, h, "yuv420p", 6_000_000
        yy, xx = np.mgrid[0:h, 0:w]
        for i in range(n):
            x, y = 160 + 10 * i, 180 + 25 * np.sin(i / 5)
            truth.append((x, y))
            f = back.copy()
            f[(xx - x) ** 2 + (yy - y) ** 2 < 45**2] = (220, 60, 40)
            f[(xx - x) ** 2 + (yy - y) ** 2 < 14**2] = (250, 240, 60)
            c.mux(s.encode(av.VideoFrame.from_ndarray(f, format="rgb24")))
        c.mux(s.encode(None))
    return path, truth


def panel(path, n, seconds):
    t0 = time.time()
    bad = service(path, n, 30, seconds)
    print(f"  opening a clip as the panel does: {bad or 'preview received'} in {time.time() - t0:.1f} s")
    return bad


def quick():
    for name in ("av", "PIL.Image", "torch", "scipy.linalg", "scipy.ndimage"):
        t0 = time.time()
        try:
            m = importlib.import_module(name)
        except Exception as e:
            print(f"  {name}: failed, {e.__class__.__name__}: {e}")
            return 1
        print(f"  {name} {getattr(sys.modules[name.split('.')[0]], '__version__', '')}: loaded in {time.time() - t0:.1f} s")
    path, _ = sample(12, 640, 360)
    bad = panel(path, 12, 70)
    os.remove(path)
    return 1 if bad else 0


def main():
    if "--quick" in sys.argv:
        return quick()
    import torch

    from . import camera, media, server
    from .tracker import Clip, Track

    t0 = time.time()
    tk = server.ENGINE.ensure()
    print(f"  device: {server.ENGINE.device} | torch {torch.__version__} | models loaded in {time.time() - t0:.1f} s")
    n, w, h = 24, 640, 360
    path, truth = sample(n, w, h)
    clip = Clip(path, np.arange(n) / 30, w, h)
    for i, f in media.iterate(path, clip.times):
        clip.sig[i] = media.small_rgb(f, 64, 36)
    tr = Track()
    x, y = truth[0]
    tr.marks.append({"frame": 0, "x": x / w, "y": y / h, "levels": tk.inspect(clip, 0, x / w, y / h)})
    tk.run(clip, tr, 0, n - 1)
    sol = tk.solve(clip, tr, "region")
    err = float(np.linalg.norm(sol["xy"] - np.array(truth), axis=1).max())
    print(f"  synthetic tracking: maximum error {err:.1f} px in {time.time() - t0:.1f} s")
    bad = panel(path, n, 240)
    os.remove(path)
    return 0 if err < 15 and not bad else 1


if __name__ == "__main__":
    sys.exit(main())
