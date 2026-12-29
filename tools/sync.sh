#!/bin/bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
for P in tracker curves; do
  D="$ROOT/packages/$P/extension/client/shared"
  mkdir -p "$D"
  cp "$ROOT/packages/shared/ui/orsted.css" "$ROOT/packages/shared/ui/about.js" "$D/"
  cp "$ROOT/packages/shared/brand/emblem-small.png" "$D/"
  cp "$ROOT/packages/shared/brand/logo-on-dark-600.png" "$D/logo-on-dark.png"
done
for D in "$ROOT"/packages/*/extension/client/; do cp "$ROOT/packages/shared/cep/platform.js" "$ROOT/packages/shared/cep/cep.js" "$ROOT/packages/shared/cep/log.js" "$D"; done
