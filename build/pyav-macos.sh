#!/bin/bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
V="${ORSTED_VENDOR:-$ROOT/vendor}"
AV=19.1.0
SHA=ad3b5d28670c1fe1ea8d4754f723ed9a05748fc882ff1af41455c9c76e6262b8
PYTHON=3.12.16
UV="$(command -v uv || echo /opt/homebrew/bin/uv)"
FF="$(bash "$ROOT/build/tracker-ffmpeg.sh" macos | tail -1)"
KEY="$( (cat "$0"; echo "$FF") | sed "s#$V##g" | shasum -a 256 | cut -c1-12)"
OUT="$V/pyav-$AV-macos-$KEY"
echo "$OUT"
ls "$OUT"/av-*.whl >/dev/null 2>&1 && exit 0
A="$V/src/av-$AV.tar.gz"
[ -f "$A" ] || { curl -fsSL --retry 5 -o "$A.part" "https://files.pythonhosted.org/packages/source/a/av/av-$AV.tar.gz"; mv "$A.part" "$A"; }
[ "$(shasum -a 256 "$A" | cut -d' ' -f1)" = "$SHA" ] || { echo "Checksum mismatch: $A" >&2; exit 1; }
W="$(mktemp -d)"
trap 'rm -rf "$W"' EXIT
cd "$W"
tar xzf "$A"
"$UV" venv -q --python "$PYTHON" b
"$UV" pip install -q -p b/bin/python setuptools==84.2.1 "cython>=3.3.0,<4" wheel delocate
cp -R "$FF" ff
export MACOSX_DEPLOYMENT_TARGET=14.0 ARCHFLAGS="-arch arm64" _PYTHON_HOST_PLATFORM="macosx-14.0-arm64" LDFLAGS="-Wl,-headerpad_max_install_names -Wl,-rpath,$W/ff/lib" SOURCE_DATE_EPOCH=1766448000
(cd "av-$AV" && PATH="$W/b/bin:$PATH" ../b/bin/python setup.py bdist_wheel --ffmpeg-dir="$W/ff" > "$W/wheel.log" 2>&1) || { tail -40 "$W/wheel.log" >&2; exit 1; }
DYLD_LIBRARY_PATH="$W/ff/lib" b/bin/delocate-wheel --require-archs arm64 -w out "av-$AV"/dist/*.whl >&2
"$UV" venv -q --python "$PYTHON" t
"$UV" pip install -q -p t/bin/python out/*.whl numpy==2.5.5
t/bin/python - <<'E'
import av
import av._core as c
assert {v["license"] for v in c.library_meta.values()} == {"LGPL version 2.1 or later"}, c.library_meta
assert "libx264" not in av.codecs_available and {"h264", "hevc", "av1", "vp9", "prores"} <= set(av.codecs_available)
E
rm -rf "$OUT"
mkdir -p "$OUT"
cp out/*.whl "$OUT/"
