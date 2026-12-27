#!/bin/bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
PLATFORM="${1:?usage: tracker-runtime.sh macos|windows <output folder>}"
OUT="${2:?usage: tracker-runtime.sh macos|windows <output folder>}"
V="${ORSTED_VENDOR:-$ROOT/vendor}"
PYTHON=3.12.16
UV="$(command -v uv || echo /opt/homebrew/bin/uv)"
export UV_PYTHON_INSTALL_DIR="$V/python" UV_CACHE_DIR="$V/uv-cache"
L="$ROOT/packages/tracker/install"
W="$(mktemp -d)"
trap 'rm -rf "$W"' EXIT
rm -rf "$OUT"
mkdir -p "$(dirname "$OUT")"
"$UV" python install --quiet "$PYTHON"
HOST="$("$UV" python find "$PYTHON")"
if [ "$PLATFORM" = windows ]; then
  P="$V/python/cpython-$PYTHON-windows-x86_64-none"
  AV="${ORSTED_PYAV_WINDOWS:-$V/pyav-windows}"
  LOCK="$L/requirements-windows.lock"
  [ -f "$P/python.exe" ] || "$UV" python install --quiet --no-bin "cpython-$PYTHON-windows-x86_64-none" || [ -f "$P/python.exe" ]
  cp -R "$P" "$OUT"
  S="$OUT/Lib/site-packages"
  TO=(--python "$HOST" --python-platform x86_64-pc-windows-msvc)
  rm -rf "$OUT"/{include,libs,tcl,Scripts,share,BUILD,python,python3,pythonw.exe} "$OUT"/Lib/{test,idlelib,tkinter,turtledemo,ensurepip,lib2to3,EXTERNALLY-MANAGED} "$OUT"/DLLs/{_test*,_tkinter*,_ctypes_test*,tcl*,tk*,xx*}
else
  P="$V/python/cpython-$PYTHON-macos-aarch64-none"
  AV="$(bash "$ROOT/build/pyav-macos.sh" | tail -1)"
  LOCK="$L/requirements.lock"
  cp -RP "$P" "$OUT"
  S="$OUT/lib/python3.12/site-packages"
  TO=(--python "$HOST")
  rm -rf "$OUT/include" "$OUT/share" "$OUT"/lib/{tcl*,tk*,itcl*,thread*,pkgconfig,libtcl*,libtk*} "$OUT"/lib/python3.12/{test,idlelib,tkinter,turtledemo,ensurepip,lib2to3,config-3.12-darwin,EXTERNALLY-MANAGED} "$OUT"/lib/python3.12/lib-dynload/{_test*,_tkinter*,_ctypes_test*,xx*}
  find "$OUT/bin" -mindepth 1 ! -name python3.12 -exec rm -rf {} +
  ln -s python3.12 "$OUT/bin/python"
fi
rm -rf "$S"
mkdir -p "$S"
python3 - "$LOCK" "$W/lock.txt" <<'E'
import re, sys
text = open(sys.argv[1]).read()
parts = re.split(r"(?m)^(?=[a-zA-Z0-9])", text)
kept = [p for p in parts if not p.startswith("av==")]
assert len(kept) == len(parts) - 1
open(sys.argv[2], "w").write("".join(kept))
E
"$UV" pip install --quiet "${TO[@]}" --require-hashes --no-deps --link-mode copy --target "$S" -r "$W/lock.txt"
"$UV" pip install --quiet "${TO[@]}" --no-deps --link-mode copy --target "$S" "$AV"/av-*.whl
rm -rf "$S"/{bin,Scripts,share,include,.lock} "$S"/torch/{include,share,test} "$S"/torch/lib/*.lib "$S"/pip "$S"/pip-*
[ ! -d "$S/torch/bin" ] || find "$S/torch/bin" -mindepth 1 ! -name torch_shm_manager -exec rm -rf {} +
find "$S" -type d \( -name tests -o -name test \) -not -path "*/torch/*" -prune -exec rm -rf {} +
find "$OUT" \( -name __pycache__ -o -name "*.pdb" -o -name "*.pyi" -o -name .DS_Store \) -prune -exec rm -rf {} +
if [ "$PLATFORM" = windows ]; then ls "$AV"/msvc/msvcp140.dll "$AV"/msvc/vcomp140.dll > /dev/null; cp "$AV"/msvc/*.dll "$OUT/"; fi
LONGEST="$(cd "$OUT" && find . | awk '{ if (length($0) > n) n = length($0) } END { print n }')"
[ "$PLATFORM" = macos ] || [ "$LONGEST" -le 165 ] || { echo "A path inside the runtime is too long for Windows: $LONGEST" >&2; exit 1; }
[ "$PLATFORM" = windows ] || rm -rf "$S"/scipy/{odr,.dylibs}
bash "$ROOT/build/neutral.sh" "$OUT"
if [ "$PLATFORM" = macos ]; then
  "$OUT/bin/python" -B -c 'import av, torch, torchvision, scipy.ndimage, scipy.optimize, scipy.signal, scipy.sparse.linalg, scipy.interpolate, scipy.spatial, hydra, iopath, einops; import av._core as c; assert {v["license"] for v in c.library_meta.values()} == {"LGPL version 2.1 or later"}'
fi
