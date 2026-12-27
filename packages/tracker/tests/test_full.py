import io
import os
import sys
import tempfile
import threading
import time
from pathlib import Path

os.environ["HC_HOME"] = tempfile.mkdtemp()
ROOT = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(ROOT / "engine"), str(ROOT / "engine/third_party")]

import numpy as np
from PIL import Image

from hosted_cursor import server
from hosted_cursor.media import Cancelled

server.ENGINE.ensure = lambda: (_ for _ in ()).throw(RuntimeError("not needed"))
good = total = 0
sys.stderr = open(os.devnull, "w")


def check(name, ok, info=""):
    global good, total
    total += 1
    good += bool(ok)
    print("ok   " if ok else "FAIL ", name, info, flush=True)


for path in sys.argv[1:]:
    name = Path(path).name
    for start, fps, n, offset in ((0.0, 60.0, 120, 0.0), (0.2, 60.0, 90, 0.0), (0.21, 29.97, 40, 0.0), (500.3, 60.0, 60, 500.0)):
        s = server.open_session(dict(path=path, srcIn=start, fps=fps, frames=n, offset=offset, key="t"))
        while s.state["stage"] == "decoding":
            time.sleep(0.02)
        least = np.inf
        times, seen = [], 0
        for i in [0, 1, 7, n // 2, n // 2 + 1, n - 1]:
            t = time.time()
            full = Image.open(io.BytesIO(s.full(i)))
            times.append(time.time() - t)
            small = Image.open(s.dir / f"{i}.jpg")
            a, b = (np.asarray(q.convert("RGB").resize(small.size, Image.BOX), float) for q in (full, small))
            for j in (i - 1, i + 1):
                if 0 <= j < n:
                    c = np.asarray(Image.open(s.dir / f"{j}.jpg").convert("RGB"), float)
                    moved = np.abs(b - c).max(2) > 40
                    if moved.sum() > 20:
                        least = min(least, np.abs(a - c)[moved].mean() / np.abs(a - b)[moved].mean())
                        seen += 1
        check(f"{name}, from {start} at {fps}: the original frame is the one of the preview", full.size == (s.clip.W, s.clip.H) and seen >= 6 and least > 2, f"where something moved, at least {least:.1f} times closer than the frames beside it, in {seen} comparisons, {np.median(times) * 1000:.0f} ms, {full.size}")
        for i in range(20):
            s.full(i)
        check(f"{name}: at most {server.FULL_KEPT} originals are kept", len(list(s.dir.glob('*.full.jpg'))) == server.FULL_KEPT and not list(s.dir.glob("*.tmp")))
        out = []

        def ask(i):
            try:
                s.full(i)
                out.append((i, "done"))
            except Cancelled:
                out.append((i, "stopped"))
            except Exception as e:
                out.append((i, e.__class__.__name__))

        for f in s.dir.glob("*.full.jpg"):
            f.unlink()
        jobs = [threading.Thread(target=ask, args=(i,)) for i in range(n - 1, n - 13, -1)]
        for j in jobs:
            j.start()
            time.sleep(0.002)
        for j in jobs:
            j.join(20)
        check(f"{name}: only the last request is finished when many arrive", dict(out).get(n - 12) == "done" and len(out) == 12 and set(dict(out).values()) <= {"done", "stopped"}, f"{sum(v == 'stopped' for _, v in out)} stopped")
        t = threading.Thread(target=ask, args=(n - 1,))
        t.start()
        at = time.time()
        server.SESSIONS.pop(s.id).close()
        t.join(10)
        check(f"{name}: closing during a read leaves nothing", not s.dir.exists() and not t.is_alive(), f"{time.time() - at:.2f} s")
print(f"{good}/{total}")
sys.exit(good != total)
