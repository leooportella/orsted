#!/bin/bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
OUT="$1"
V="${ORSTED_VENDOR:-$ROOT/vendor}"
D="$ROOT/packages/downloader"
PYTHON="3.12.16"
UV="$(command -v uv || echo /opt/homebrew/bin/uv)"
export UV_PYTHON_INSTALL_DIR="$V/python" UV_CACHE_DIR="$V/uv-cache"
P="$V/python/cpython-$PYTHON-windows-x86_64-none"
FF="$(bash "$ROOT/build/ffmpeg-windows.sh" | tail -1)"
JS="$(bash "$ROOT/build/solver-windows.sh" | tail -1)"
[ -f "$P/python.exe" ] || "$UV" python install --quiet --no-bin "cpython-$PYTHON-windows-x86_64-none" || [ -f "$P/python.exe" ]
rm -rf "$OUT"
mkdir -p "$OUT/tools/licenses" "$OUT/engine/backend"
cp "$FF/ffmpeg.exe" "$FF/ffprobe.exe" "$JS/orsted-solver.exe" "$OUT/tools/"
cp "$FF"/*.txt "$JS"/*.txt "$OUT/tools/licenses/"
cp -R "$P" "$OUT/runtime"
R="$OUT/runtime"
rm -rf "$R"/{include,libs,tcl,Scripts,share,BUILD,python,python3,pythonw.exe} "$R"/Lib/{test,idlelib,tkinter,turtledemo,ensurepip,lib2to3,pydoc_data,EXTERNALLY-MANAGED} "$R"/DLLs/{_test*,_tkinter*,_ctypes_test*,tcl*,tk*,xx*,zlib1.dll}
rm -rf "$R/Lib/site-packages"
mkdir -p "$R/Lib/site-packages"
HOST="$("$UV" python find "$PYTHON" 2>/dev/null || { "$UV" python install --quiet "$PYTHON"; "$UV" python find "$PYTHON"; })"
"$UV" pip install --quiet --python "$HOST" --python-platform x86_64-pc-windows-msvc --require-hashes --no-deps --link-mode copy --target "$OUT/engine/backend" -r "$D/install/requirements.lock"
rm -rf "$OUT/engine/backend"/{bin,Scripts,share,.lock}
rsync -a --exclude backend --exclude __pycache__ --exclude .DS_Store "$D/engine/" "$OUT/engine/"
find "$R" "$OUT/engine" \( -name __pycache__ -o -name "*.pdb" \) -prune -exec rm -rf {} +
"$HOST" -B -m compileall -q -f -j 0 --invalidation-mode unchecked-hash -s "$OUT" -x 'lib2to3|badsyntax' "$R/Lib" "$OUT/engine"
[ -f "$R/python.exe" ] && [ -f "$OUT/engine/backend/yt_dlp/version.py" ]
