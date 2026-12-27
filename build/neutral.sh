#!/bin/bash
set -euo pipefail
R="${1:?usage: neutral.sh <Python folder>}"
find "$R" -name direct_url.json -path "*.dist-info/*" | while IFS= read -r F; do
  D="$(dirname "$F")"
  rm "$F"
  sed -i.bak '/direct_url\.json/d' "$D/RECORD"
  rm "$D/RECORD.bak"
done
for F in "$R"/lib/python3.12/_sysconfigdata_*.py; do
  [ -f "$F" ] || continue
  sed -i.bak -E 's#/[^ "=:,]*/cpython-[0-9.]+-macos-aarch64-none#/install#g' "$F"
  rm "$F.bak"
done
L="$R/lib/libpython3.12.dylib"
if [ -f "$L" ]; then
  install_name_tool -id @rpath/libpython3.12.dylib "$L" 2>/dev/null
  codesign --force --sign "${ORSTED_SIGN_IDENTITY:--}" "$L" 2>/dev/null
fi
