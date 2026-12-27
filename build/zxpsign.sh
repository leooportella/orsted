#!/bin/bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
V="${ORSTED_VENDOR:-$ROOT/vendor}"
COMMIT=5fd8f99eb0c53f8facff8179c031bfdb837fdb4d
SHA=bc773fae0b97416fc7a462e7dadcc00270428a9913480c9b78b5606ff1cfb095
mkdir -p "$V"
curl -fsSL --retry 5 -o "$V/ZXPSignCmd.part" "https://raw.githubusercontent.com/Adobe-CEP/CEP-Resources/$COMMIT/ZXPSignCMD/4.1.3/macOS/ZXPSignCmd"
[ "$(shasum -a 256 "$V/ZXPSignCmd.part" | cut -d' ' -f1)" = "$SHA" ] || { echo "Checksum mismatch: ZXPSignCmd" >&2; exit 1; }
chmod +x "$V/ZXPSignCmd.part"
mv "$V/ZXPSignCmd.part" "$V/ZXPSignCmd"
