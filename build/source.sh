#!/bin/bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
V="${ORSTED_VENDOR:-$ROOT/vendor}"
OUT="${1:-$ROOT/dist}"
VERSION="$(python3 -c 'import json,sys; c=json.load(open(sys.argv[1])); print(max(p["date"] for p in [c["launcher"], *c["tools"]]))' "$ROOT/release/versions.json")"
N="Orsted-Third-Party-Source-$VERSION"
W="$(mktemp -d)"
trap 'rm -rf "$W"' EXIT
mkdir -p "$W/$N/build" "$W/$N/licenses" "$OUT"
for F in ffmpeg-9.0.3.tar.xz ffmpeg-9.1.tar.xz dav1d-1.5.3.tar.xz lame-3.100.tar.gz zlib-1.3.1.tar.gz quickjs-ng-0.19.0.tar.gz av-19.1.0.tar.gz; do cp "$V/src/$F" "$W/$N/"; done
cp "$ROOT"/build/{ffmpeg.sh,ffmpeg-windows.sh,tracker-ffmpeg.sh,pyav-macos.sh,pyav-windows.ps1,solver-windows.sh} "$W/$N/build/"
cp "$ROOT"/licenses/* "$W/$N/licenses/"
cp "$ROOT/THIRD_PARTY_NOTICES.md" "$W/$N/"
cat > "$W/$N/README.txt" <<E
Source code of the FFmpeg, LAME, dav1d, zlib, QuickJS-ng and PyAV builds distributed with Orsted, dated $VERSION.

The archives are exactly the ones published by each project. The scripts in build/ check them, make the one-line change to LAME, and compile them with the options used in Orsted. They expect the archives in vendor/src of a copy of the Orsted repository, https://github.com/leooportella/orsted.
E
python3 - "$ROOT" "$W/$N" "$OUT/$N.tar.gz" <<'E'
import sys
sys.path.insert(0, sys.argv[1] + "/build")
sys.dont_write_bytecode = True
import package
package.pack(sys.argv[2], sys.argv[3], 1)
E
ls -la "$OUT/$N.tar.gz"
