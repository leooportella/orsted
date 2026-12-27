import json
import os
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
platform, home, names = sys.argv[1], sys.argv[2], sys.argv[3:]
windows = platform.startswith("windows")
base = Path(home) if home else Path(os.environ["LOCALAPPDATA"]) if windows else Path.home() / "Library/Application Support"
extensions = Path(os.environ["APPDATA"]) / "Adobe/CEP/extensions" if windows else base / "Adobe/CEP/extensions"
bad = 0
for t in json.loads((ROOT / "release/versions.json").read_text())["tools"]:
    script = ROOT / "packages" / t["extension"] / "tests/release.mjs"
    if t["id"] in names and script.exists():
        print("==", t["name"], flush=True)
        bad |= subprocess.run(["node", str(script), str(extensions / t["extensionId"]), str(base / t["support"]["windows" if windows else "macos"])]).returncode != 0
sys.exit(bad)
