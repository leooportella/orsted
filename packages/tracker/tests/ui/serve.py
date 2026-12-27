import http.server
import json
import os
import re
import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
C = ROOT / "extension/client"
env = dict(os.environ, HC_HOME=tempfile.mkdtemp(), HC_MODELS=os.environ.get("HC_MODELS") or str(ROOT.parents[1] / "vendor/models"), HC_TOKEN="t", HC_PORT="4391", PYTHONPATH=f"{ROOT/'engine'}:{ROOT/'engine/third_party'}")
p = subprocess.Popen([os.environ.get("ORSTED_PYTHON") or str(Path.home() / "Library/Application Support/Hosted Cursor/venv/bin/python"), "-u", "-m", "hosted_cursor.server"], cwd=ROOT / "engine", env=env, stdin=subprocess.PIPE)


class H(http.server.BaseHTTPRequestHandler):
    def log_message(self, *a):
        pass

    def do_GET(self):
        n = self.path.split("?")[0].strip("/") or "index.html"
        if n == "index.html":
            b = re.sub(r'<script src="cep.js">.*?<script src="host.js"></script>', '<script src="shim.js"></script>', (C / n).read_text(), flags=re.S).encode()
        else:
            f = C / n if (C / n).exists() else ROOT / "tests/ui" / n
            if not f.exists():
                self.send_response(404); self.end_headers(); return
            b = f.read_bytes()
        self.send_response(200)
        self.send_header("Content-Type", {"css": "text/css", "js": "text/javascript"}.get(n.split(".")[-1], "text/html; charset=utf-8"))
        self.end_headers()
        self.wfile.write(b)


http.server.ThreadingHTTPServer(("127.0.0.1", 4390), H).serve_forever()
