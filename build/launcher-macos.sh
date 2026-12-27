#!/bin/bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
D="${ORSTED_DIST:-$ROOT/dist}/macos-arm64"
P="$D/Packages"
L="$ROOT/packages/launcher"
VERSION="${ORSTED_LAUNCHER_VERSION:-$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["launcher"]["version"])' "$ROOT/release/versions.json")}"
[ -f "$P/manifest.json" ] || { echo "Run python3 build/package.py macos-arm64 first" >&2; exit 1; }
SIGN="${ORSTED_SIGN_IDENTITY:--}"
W="$(mktemp -d)"
trap 'rm -rf "$W"' EXIT
A="$W/Orsted Launcher.app"
mkdir -p "$A/Contents/MacOS" "$A/Contents/Resources"
swiftc -O -swift-version 5 -parse-as-library -target arm64-apple-macos14 "$ROOT/packages/shared/ui/Orsted.swift" "$L"/Sources/*.swift -o "$A/Contents/MacOS/Orsted Launcher"
(cd "$L/core" && CGO_ENABLED=0 GOOS=darwin GOARCH=arm64 go build -trimpath -ldflags "-s -w -X main.Version=$VERSION ${ORSTED_TEST_FLAGS:-}" -o "$A/Contents/MacOS/orsted-core" .)
sed "s/@VERSION@/$VERSION/g; s/@SHORT@/${VERSION%%-*}/g" "$L/Info.plist" > "$A/Contents/Info.plist"
cp "$ROOT/packages/shared/brand/Orsted.icns" "$ROOT/packages/shared/brand/logo-on-dark.png" "$ROOT/THIRD_PARTY_NOTICES.md" "$ROOT/LICENSE" "$A/Contents/Resources/"
[ -z "${ORSTED_TEST_BROKEN:-}" ] || cp /usr/bin/false "$A/Contents/MacOS/Orsted Launcher"
image(){
  codesign --force --sign "$SIGN" --identifier com.orsted.launcher.core "$A/Contents/MacOS/orsted-core"
  codesign --force --sign "$SIGN" "$A"
  codesign --verify --strict --deep "$A"
  rm -rf "$W/dmg" "$D/$1"
  mkdir "$W/dmg"
  cp -Rc "$A" "$W/dmg/"
  ln -s /Applications "$W/dmg/Applications"
  cp "$ROOT/docs/INSTALL-MACOS.txt" "$W/dmg/Read me first.txt"
  hdiutil create -quiet -volname "Orsted Launcher $VERSION" -srcfolder "$W/dmg" -fs HFS+ -format "$2" "$D/$1"
  (cd "$D" && shasum -a 256 "$1" > "$1.sha256")
  ls -la "$D/$1"
}
mkdir "$A/Contents/Resources/Packages"
cp "$P/manifest.json" "$A/Contents/Resources/Packages/"
image "Orsted-Launcher-$VERSION-macOS-arm64.dmg" UDZO
if [ "${ORSTED_OFFLINE:-1}" = 0 ]; then exit 0; fi
rm -rf "$A/Contents/Resources/Packages"
[ -d "$D/Packages-test" ] && P="$D/Packages-test"
cp -Rc "$P" "$A/Contents/Resources/Packages"
image "Orsted-$VERSION-macOS-arm64-offline.dmg" UDZO
rm -rf "$D/Orsted Launcher.app"
