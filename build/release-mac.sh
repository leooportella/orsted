#!/bin/bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
PRODUCTS="$*"
[ -n "$PRODUCTS" ] || { echo "Usage: bash build/release-mac.sh <products>" >&2; exit 1; }
[ -z "$(git status --porcelain)" ] || { echo "Commit or remove the changes first" >&2; exit 1; }
[ ! -e dist ] || { echo "Use a new clone, dist/ already exists" >&2; exit 1; }
COMMIT="$(git rev-parse HEAD)"
REPO="$(python3 -c 'import json; print(json.load(open("release/versions.json"))["repository"])')"
[ "$(gh api "repos/$REPO/commits/main" --jq .sha)" = "$COMMIT" ] || { echo "This is not the commit on main" >&2; exit 1; }
say(){ printf '\n#### %s %s\n' "$(date +%T)" "$1"; }
W="$(mktemp -d)"
trap 'rm -rf "$W"' EXIT

say "Tests"
python3 build/release.py check $PRODUCTS
bash build/test.sh

say "Packages"
T=""; F=""; for P in $PRODUCTS; do [ "$P" = launcher ] || { T="$T $P"; F="$F --tool $P"; }; done
if [ -n "$F" ]; then for S in macos-arm64 windows-x64; do python3 build/package.py $S $F; done; fi

case " $PRODUCTS " in *" launcher "*)
  say "Launcher"
  mkdir "$W/kept"
  for S in macos-arm64 windows-x64; do [ ! -f dist/$S/Packages/manifest.json ] || cp dist/$S/Packages/manifest.json "$W/kept/$S.json"; done
  if [ -n "$T" ]; then python3 build/release.py fragment $T --out "$W/tools.json"; python3 build/release.py bundled --fragment "$W/tools.json"; else python3 build/release.py bundled; fi
  ORSTED_OFFLINE=0 bash build/launcher-macos.sh
  ORSTED_OFFLINE=0 bash build/launcher-windows.sh
  for S in macos-arm64 windows-x64; do if [ -f "$W/kept/$S.json" ]; then cp "$W/kept/$S.json" dist/$S/Packages/manifest.json; else rm dist/$S/Packages/manifest.json; fi; done;;
esac

say "Licenses, corresponding source and private data"
python3 build/licenses.py
case " $PRODUCTS " in *tracker*|*downloader*) bash build/source.sh;; esac
python3 build/audit.py dist

say "Drafts"
python3 build/release.py fragment $PRODUCTS
python3 build/release.py upload dist/fragment.json --commit "$COMMIT"
python3 build/release.py verify dist/fragment.json

say "Install, update and go back, with the files of the drafts"
python3 build/release.py collect dist/fragment.json macos-arm64 --out "$W/new" --earlier "$W/old"
for D in old new; do (cd packages/launcher/core && ORSTED_REAL_PACKAGES="$W/$D" ORSTED_REAL_HOME="$W/home" go test -count=1 -v -timeout 40m -run TestRealPackages .); done
case " $PRODUCTS " in *" tracker "*)
  say "Clips open in the Tracker"
  "$W/home/Hosted Cursor/venv/bin/python" packages/tracker/tests/clips.py "$W/My clips é"
  node packages/tracker/tests/panel.mjs "$W/home/Adobe/CEP/extensions/com.hostedcursor/client" "$W/home/Hosted Cursor" "$W/My clips é";;
esac
python3 build/tool_tests.py macos-arm64 "$W/home" $PRODUCTS

gzip -9nc dist/fragment.json | base64 | tr -d '\n' > dist/built.txt
say "Everything passed. To test on Windows and publish:"
echo "gh workflow run release.yml -R $REPO --ref main -f products=\"$PRODUCTS\" -f mode=publish -f built=\"\$(cat dist/built.txt)\""
