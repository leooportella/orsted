#!/bin/bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
D="${ORSTED_DIST:-$ROOT/dist}/windows-x64"
P="$D/Packages"
L="$ROOT/packages/launcher"
VERSION="${ORSTED_LAUNCHER_VERSION:-$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["launcher"]["version"])' "$ROOT/release/versions.json")}"
NUMBER="${VERSION%%-*}"
[ -f "$P/manifest.json" ] || { echo "Run python3 build/package.py windows-x64 first" >&2; exit 1; }
export DOTNET_CLI_TELEMETRY_OPTOUT=1 DOTNET_NOLOGO=1 DOTNET_CLI_UI_LANGUAGE=en
W="$(mktemp -d)"
trap 'rm -rf "$W"' EXIT
mkdir -p "$W/app" "$W/list" "$W/core"
dotnet build "$L/windows" -c Release -o "$W/ui" -v quiet "-p:Version=$VERSION" -p:IncludeSourceRevisionInInformationalVersion=false
cp "$W/ui/Orsted Launcher.exe" "$W/ui/Orsted Launcher.exe.config" "$W/app/"
cp "$L"/core/*.go "$L"/core/go.* "$W/core/"
sed "s/@NUMBER@/${NUMBER//./,},0/g; s/@VERSION@/$VERSION/g; s#@ICON@#$ROOT/packages/shared/brand/Orsted.ico#g" "$L/windows/core.rc" > "$W/core.rc"
x86_64-w64-mingw32-windres "$W/core.rc" -O coff -o "$W/core/rsrc_windows_amd64.syso"
(cd "$W/core" && CGO_ENABLED=0 GOOS=windows GOARCH=amd64 go build -trimpath -ldflags "-s -w -H windowsgui -X main.Version=$VERSION ${ORSTED_TEST_FLAGS:-}" -o "$W/app/orsted-core.exe" .)
cp "$ROOT/THIRD_PARTY_NOTICES.md" "$ROOT/LICENSE" "$W/app/"
[ -z "${ORSTED_TEST_BROKEN:-}" ] || printf 'MZ broken' > "$W/app/Orsted Launcher.exe"
cp "$P/manifest.json" "$W/list/"
installer(){
  rm -f "$D/$1"
  makensis -V2 -INPUTCHARSET UTF8 "-DVERSION=$VERSION" "-DNUMBER=$NUMBER.0" "-DAPP=$W/app" "-DPACKAGES=$2" "-DICON=$ROOT/packages/shared/brand/Orsted.ico" "-DOUT=$D/$1" "$3" "$L/windows/installer.nsi"
  (cd "$D" && shasum -a 256 "$1" > "$1.sha256")
  ls -la "$D/$1"
}
installer "Orsted-Launcher-$VERSION-Windows-x64.exe" "$W/list" -DSMALL
if [ "${ORSTED_OFFLINE:-1}" = 0 ]; then exit 0; fi
[ -d "$D/Packages-test" ] && P="$D/Packages-test"
installer "Orsted-$VERSION-Windows-x64-offline.exe" "$P" -DOFFLINE
