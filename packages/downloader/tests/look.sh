#!/bin/bash
set -e
R="$(cd "$(dirname "$0")/../../.." && pwd)"; O="${1:-/tmp/dlook}"; mkdir -p "$O"
Q="$R/packages/quick-search/native/Sources"; S="$R/packages/downloader/native/Sources"
swiftc -swift-version 5 -parse-as-library -target arm64-apple-macos14 "$R/packages/shared/ui/Orsted.swift" "$Q/Surface.swift" "$Q/Hotkeys.swift" "$S"/{Timecode,Preferences,Triggers,Engine,Host,Notice,Model,Panel,Settings}.swift "$R/packages/downloader/native/Tests/look.swift" -o /tmp/orsted-look 2>&1 | grep error || true
H=/tmp/orsted-look-home; rm -rf "$H"; mkdir -p "$H"
for d in runtime engine tools; do ln -s "$HOME/Library/Application Support/Orsted/Downloader/$d" "$H/$d"; done
/tmp/orsted-look "$H" "$O" "$R/packages/shared/brand" > /tmp/orsted-look.log
