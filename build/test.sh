#!/bin/bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
T="$(mktemp -d)"
trap 'rm -rf "$T"' EXIT
say(){ printf '\n== %s\n' "$1"; }

bash tools/sync.sh
say "Repository"
python3 build/licenses.py
python3 build/audit.py
python3 -m compileall -q build packages/tracker/engine/hosted_cursor packages/downloader/engine/orsted_downloader
if git grep -nIE "[áàâãéêíóôõúçÁÉÍÓÚÇ]" -- 'packages/*/extension/*.js' 'packages/*/extension/*.jsx' 'packages/*/extension/*.html' 'packages/*/engine/hosted_cursor/*.py' 'packages/*/engine/orsted_downloader/*.py' 'packages/*.swift' 'packages/launcher/windows/*' 'packages/*/windows/*.cs' ':!*/tests/*' ':!*/Tests/*' ':!packages/downloader/engine/orsted_downloader/selftest.py'; then echo "Interface text must be in English"; exit 1; fi

say "Panels"
node --test --test-force-exit packages/shared/cep/*.test.js packages/quick-search/test/unit.js packages/quick-search/test/service.js packages/tracker/tests/attach.test.js packages/tracker/tests/captions.test.js packages/tracker/tests/view.test.js packages/tracker/tests/playhead.test.js packages/curves/tests/*.test.js

say "Launcher core"
(cd packages/launcher/core && test -z "$(gofmt -l .)" && GOOS=darwin GOARCH=arm64 go vet . && GOOS=windows GOARCH=amd64 go vet .)
[ "$(uname)" != Darwin ] || (cd packages/launcher/core && go test -race -count=1 -timeout 25m .)

if [ "$(uname)" = Darwin ]; then
  say "macOS windows"
  M=(-O -swift-version 5 -target arm64-apple-macos14)
  swiftc "${M[@]}" packages/quick-search/native/Sources/Search.swift packages/quick-search/native/Tests/main.swift -o "$T/search"
  "$T/search" | grep -E "FAIL|/"
  swiftc "${M[@]}" packages/quick-search/native/Sources/Hotkeys.swift packages/downloader/native/Sources/{Timecode,Preferences}.swift packages/downloader/native/Tests/main.swift -o "$T/downloader"
  "$T/downloader" | grep -E "FAIL|/"
  swiftc "${M[@]}" -parse-as-library packages/shared/ui/Orsted.swift packages/launcher/Sources/*.swift -o "$T/launcher"
  bash build/helper.sh 0.0.0
  bash build/downloader.sh 0.0.0
fi

if command -v dotnet > /dev/null; then
  say "Windows windows"
  export DOTNET_CLI_TELEMETRY_OPTOUT=1 DOTNET_NOLOGO=1
  for P in quick-search/windows downloader/windows launcher/windows shared/windows/tests; do dotnet build "packages/$P" -c Release -o "$T/windows-${P//\//-}" -v quiet; done
fi

D="${ORSTED_ENGINE:-}"
if [ -n "$D" ]; then
  say "Download engine"
  (cd packages/downloader && PYTHONDONTWRITEBYTECODE=1 "$D/runtime/bin/python3.12" tests/unit.py)
fi
say "All tests passed"
