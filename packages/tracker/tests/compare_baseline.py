import json
import os
import subprocess
import sys
import tempfile
import time
import urllib.request
from pathlib import Path

import numpy as np

HOME = Path.home() / "Library/Application Support/Hosted Cursor"
OLD = Path(sys.argv[1])
MODELS = Path(sys.argv[2])
CASES = json.loads(Path(sys.argv[3]).read_text())


def serve(engine, py):
    env = dict(os.environ, HC_HOME=tempfile.mkdtemp(), HC_MODELS=str(MODELS), HC_TOKEN="t", PYTHONPATH=f"{engine}:{engine}/third_party", PYTORCH_ENABLE_MPS_FALLBACK="1", PYTHONDONTWRITEBYTECODE="1")
    p = subprocess.Popen([py, "-u", "-m", "hosted_cursor.server"], cwd=engine, env=env, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, text=True)
    return p, "http://127.0.0.1:%d/" % json.loads(p.stdout.readline())["port"]


def run(engine, py):
    p, base = serve(engine, py)

    def call(name, body=None):
        r = urllib.request.Request(base + name, json.dumps(body or {}).encode(), {"X-Token": "t"})
        with urllib.request.urlopen(r, timeout=300) as f:
            return json.loads(f.read())

    out = []
    call("warm")
    for c in CASES:
        n = c["frames"]
        o = call("open", {"path": os.path.expanduser(c["path"]), "srcIn": c.get("srcIn", 0), "fps": c["fps"], "frames": n})
        sid = o["sid"]
        while call("status", {"sid": sid})["stage"] not in ("ready", "error"):
            time.sleep(0.1)
        call("mark", {"sid": sid, "frame": c["frame"], "x": c["x"] / o["width"], "y": c["y"] / o["height"], "box": None})
        t = time.time()
        call("track", {"sid": sid})
        while (s := call("status", {"sid": sid}))["job"]["state"] == "running":
            time.sleep(0.1)
        dt = time.time() - t
        z = [100 + 100 * min(1, i / 20) for i in range(n)]
        geo = {"seqW": 1920, "seqH": 1080, "fit": 1920 / o["width"], "scaleX": z, "scaleY": z, "rotation": [0] * n, "anchor": [[0.5, 0.5]] * n, "position": [[0.5, 0.5]] * n}
        for follow in ("region", "detail"):
            cam = call("camera", {"sid": sid, "follow": follow, "geo": geo, "options": {"smooth": 35, "step": 2, "limit": True, "rest": [0.5, 0.5], "blendIn": 0, "blendOut": 0}})
            out.append({"case": c["name"], "follow": follow, "seconds": dt, "keys": [[k["frame"], k["x"] * 1920, k["y"] * 1080] for k in cam["keys"]], "status": cam["status"]})
        call("close", {"sid": sid})
    p.stdin.close()
    p.terminate()
    return out


old = OLD / "engine", str(OLD / ".venv/bin/python")
new = HOME / "engine", str(HOME / "venv/bin/python")
if "--new-first" in sys.argv:
    b = run(*new)
    a = run(*old)
else:
    a = run(*old)
    b = run(*new)
bad = 0
for x, y in zip(a, b):
    k, q = np.array(x["keys"]), np.array(y["keys"])
    same = k.shape == q.shape and (k[:, 0] == q[:, 0]).all()
    d = float(np.hypot(*(k[:, 1:] - q[:, 1:]).T).max()) if same else float("inf")
    ok = same and d < 1 and x["status"] == y["status"]
    bad += not ok
    print("PASS" if ok else "FAIL", x["case"], x["follow"], f"{len(k)} keyframes, max difference {d:.4f} px, track {x['seconds']:.1f} s -> {y['seconds']:.1f} s")
sys.exit(bool(bad))
