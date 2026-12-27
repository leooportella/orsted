#!/bin/bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
OUT="$1"
V="$ROOT/vendor"
D="$ROOT/packages/downloader"
PYTHON="3.12.16"
UV="$(command -v uv || echo /opt/homebrew/bin/uv)"
export UV_PYTHON_INSTALL_DIR="$V/python" UV_CACHE_DIR="$V/uv-cache"
FF="$(bash "$ROOT/build/ffmpeg.sh" | tail -1)"
"$UV" python install --quiet "$PYTHON"
rm -rf "$OUT"
mkdir -p "$OUT/tools" "$OUT/engine/backend"
cp "$FF/ffmpeg" "$FF/ffprobe" "$OUT/tools/"
swiftc -O -target arm64-apple-macos14 "$D/native/solver.swift" -o "$OUT/tools/orsted-solver"
codesign --force --sign "${ORSTED_SIGN_IDENTITY:--}" --identifier com.orsted.downloader.solver "$OUT/tools/orsted-solver"
mkdir -p "$OUT/tools/licenses"
cp "$FF"/*.txt "$OUT/tools/licenses/"
cp -RP "$V/python/cpython-$PYTHON-macos-aarch64-none" "$OUT/runtime"
L="$OUT/runtime/lib/python3.12"
rm -rf "$OUT/runtime/include" "$OUT/runtime/share" "$OUT"/runtime/lib/{tcl*,tk*,itcl*,thread*,pkgconfig,libtcl*,libtk*} "$L"/{test,idlelib,tkinter,turtledemo,ensurepip,lib2to3,site-packages,pydoc_data,config-3.12-darwin,EXTERNALLY-MANAGED} "$L"/lib-dynload/{_test*,_tkinter*,_ctypes_test*,xx*}
mkdir -p "$L/site-packages"
find "$OUT/runtime/bin" -mindepth 1 ! -name python3.12 -exec rm -rf {} +
"$UV" pip install --quiet --python "$V/python/cpython-$PYTHON-macos-aarch64-none/bin/python3.12" --require-hashes --no-deps --link-mode copy --target "$OUT/engine/backend" -r "$D/install/requirements.lock"
rm -rf "$OUT/engine/backend/bin" "$OUT/engine/backend/share" "$OUT/engine/backend/.lock"
rsync -a --exclude backend --exclude __pycache__ --exclude .DS_Store "$D/engine/" "$OUT/engine/"
find "$OUT/runtime" "$OUT/engine" -name __pycache__ -type d -prune -exec rm -rf {} +
bash "$ROOT/build/neutral.sh" "$OUT/runtime"
"$OUT/runtime/bin/python3.12" -B -m compileall -q -f -j 0 --invalidation-mode unchecked-hash -s "$OUT" -x 'lib2to3|badsyntax' "$L" "$OUT/engine"
[ "$(otool -L "$OUT/runtime/bin/python3.12" "$OUT"/tools/{ffmpeg,ffprobe,orsted-solver} | grep -c /opt/homebrew)" = 0 ]
