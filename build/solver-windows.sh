#!/bin/bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
V="${ORSTED_VENDOR:-$ROOT/vendor}"
VERSION=0.19.0
T=x86_64-w64-mingw32
sum(){ if command -v sha256sum >/dev/null; then sha256sum "$1"; else shasum -a 256 "$1"; fi | cut -d' ' -f1; }
A="$V/src/quickjs-ng-$VERSION.tar.gz"
WANT=99e20b45dc75293abad3a795957de1a5302e16bdbc707c93550aaf20c9891baf
KEY="$(cat "$0" "$ROOT/packages/downloader/windows/solver.c" | { if command -v sha256sum >/dev/null; then sha256sum; else shasum -a 256; fi; } | cut -c1-12)"
OUT="$V/solver-windows-x64-$KEY"
echo "$OUT"
[ -f "$OUT/orsted-solver.exe" ] && exit 0
mkdir -p "$V/src"
[ -f "$A" ] || { curl -fsSL --retry 5 -o "$A.part" "https://github.com/quickjs-ng/quickjs/archive/refs/tags/v$VERSION.tar.gz"; mv "$A.part" "$A"; }
[ "$(sum "$A")" = "$WANT" ] || { echo "Checksum mismatch: $A" >&2; exit 1; }
W="$(mktemp -d)"
trap 'rm -rf "$W"' EXIT
tar xzf "$A" -C "$W"
Q="$W/quickjs-$VERSION"
$T-gcc -O2 -ffile-prefix-map="$W"=. -ffile-prefix-map="$ROOT"=. -D_GNU_SOURCE -DWIN32_LEAN_AND_MEAN -D_WIN32_WINNT=0x0A00 -I"$Q" "$ROOT/packages/downloader/windows/solver.c" "$Q/quickjs.c" "$Q/libregexp.c" "$Q/libunicode.c" "$Q/dtoa.c" -o "$W/orsted-solver.exe" -static -lm -Wl,--stack,33554432 -Wl,--no-insert-timestamp -s
rm -rf "$OUT"
mkdir -p "$OUT"
cp "$W/orsted-solver.exe" "$OUT/"
cp "$Q/LICENSE" "$OUT/COPYING.QuickJS-ng.txt"
