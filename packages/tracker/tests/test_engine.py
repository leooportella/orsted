import json
import os
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
CLIP = sys.argv[1] if len(sys.argv) > 1 else str(Path.home() / "Downloads/tracking.mp4")
home = tempfile.mkdtemp()
env = dict(os.environ, HC_HOME=home, HC_MODELS=str(ROOT / "models"), HC_TOKEN="t", PYTHONPATH=f"{ROOT/'engine'}:{ROOT/'engine/third_party'}")
py = str(Path.home() / "Library/Application Support/Hosted Cursor/venv/bin/python")
results = []


def boot():
    p = subprocess.Popen([py, "-u", "-m", "hosted_cursor.server"], cwd=ROOT / "engine", env=env, stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True)
    return p, "http://127.0.0.1:%d/" % json.loads(p.stdout.readline())["port"]


def call(name, body=None, token="t"):
    r = urllib.request.Request(base + name, json.dumps(body or {}).encode(), {"X-Token": token})
    try:
        with urllib.request.urlopen(r, timeout=120) as f:
            return json.loads(f.read())
    except urllib.error.HTTPError as e:
        return {"_code": e.code, **json.loads(e.read() or b"{}")}


def check(name, ok, info=""):
    results.append(ok)
    print(("ok   " if ok else "FALHA"), name, info)


def wait(sid):
    while True:
        s = call("status", {"sid": sid})
        if s["job"]["state"] != "running":
            return s
        time.sleep(0.1)


def geo(n, scale=200):
    return {"seqW": 1920, "seqH": 1080, "fit": 1, "scaleX": [scale] * n, "scaleY": [scale] * n, "rotation": [0] * n, "anchor": [[0.5, 0.5]] * n, "position": [[0.5, 0.5]] * n}


p, base = boot()
check("token errado é recusado", call("health", token="x").get("_code") == 403)
t = time.time()
o = call("open", {"path": CLIP, "srcIn": 0, "fps": 60, "frames": 128})
sid = o["sid"]
check("mídia inexistente explica", "offline" in call("open", {"path": "/nada.mp4", "srcIn": 0, "fps": 60, "frames": 10}).get("error", ""))
o = call("status", {"sid": sid})
check("erro ao abrir outra mídia não derruba a sessão", "stage" in o)
check("track sem marca explica", "Click" in call("track", {"sid": sid}).get("error", ""))
m = call("mark", {"sid": sid, "frame": 0, "x": 0.455, "y": 0.43})
check("clique devolve contorno", len(m["contours"][1]) > 20, f"{time.time()-t:.1f}s desde abrir (inclui carregar modelos)")
t = time.time()
call("track", {"sid": sid})
time.sleep(1.0)
call("cancel", {"sid": sid})
s = wait(sid)
check("cancelamento", s["job"]["state"] == "cancelled" and not s["tracked"], f"{time.time()-t-1:.2f}s para parar")
t = time.time()
call("track", {"sid": sid})
s = wait(sid)
check("track completo", s["job"]["state"] == "done", f"{s['job']['seconds']}s")
c = call("camera", {"sid": sid, "geo": geo(128), "options": {"smooth": 35, "step": 2, "limit": True}})
check("câmera", len(c["pos"]) == 128 and c["keys"][0]["frame"] == 0 and c["keys"][-1]["frame"] == 127, f"{len(c['keys'])} chaves")
x = c["track"][126]
check("sem troca de identidade no fim", 0.28 < x[0] < 0.40, str(x))
m = call("mark", {"sid": sid, "frame": 100, "x": 0.181, "y": 0.433})
check("correção marca só a região afetada", m["dirty"] == [0, 127], str(m["dirty"]))
call("track", {"sid": sid})
s = wait(sid)
check("correção recalcula", s["job"]["state"] == "done" and len(s["marks"]) == 2, f"{s['job']['seconds']}s {s['job']['range']}")
m = call("mark", {"sid": sid, "frame": 50, "x": 0.485, "y": 0.437})
check("terceira marca afeta só entre vizinhas", m["dirty"] == [0, 100], str(m["dirty"]))
u = call("undo", {"sid": sid})
check("desfazer remove só a última", [q["frame"] for q in u["marks"]] == [0, 100], str(u["marks"] and [q["frame"] for q in u["marks"]]))
r = call("range", {"sid": sid, "lo": 20, "hi": 90})
c = call("camera", {"sid": sid, "geo": geo(128), "options": {"smooth": 35}})
check("intervalo menor reaproveita trajetória", c.get("n") == 71, str(c.get("error", "")))
h = call("health")
print("    motor:", h)
call("close", {"sid": sid})
t = time.time()
o = call("open", {"path": CLIP, "srcIn": 0.25, "fps": 60, "frames": 90})
check("trajetória salva volta com outro ponto de entrada", o["tracked"] and o["restored"], str(o["range"]))
c2 = call("camera", {"sid": o["sid"], "geo": geo(90, 300), "options": {"smooth": 35}})
check("recalcula com novo zoom sem IA", "keys" in c2, f"{time.time()-t:.2f}s")
off = 15
d = max(abs(c2["track"][i - c2["lo"]][0] - c["track"][i + off - c["lo"]][0]) for i in range(20, 60))
check("trajetória salva coincide", d < 0.003, f"{d*1920:.1f}px")
p.stdin.close()
t = time.time()
p.wait(15)
check("motor encerra com o painel", True, f"{time.time()-t:.1f}s")
print(f"{sum(results)}/{len(results)}")
sys.exit(0 if all(results) else 1)
