# Development

## Layout

See [ARCHITECTURE.md](ARCHITECTURE.md) for how the parts talk to each other.

| Path | Content |
|---|---|
| `packages/shared` | Brand, panel styles, `cep/` (panel bridge and system differences), `ui/` (Swift), `windows/` (C#) |
| `packages/tracker` | CEP panel, ExtendScript host, Python engine |
| `packages/quick-search`, `packages/downloader` | CEP service, ExtendScript host, `native/` (macOS window), `windows/` (Windows window). The Downloader also has a Python engine |
| `packages/curves` | CEP panel, ExtendScript host. No engine and no window program |
| `packages/launcher` | `core/` (Go, both systems), `Sources/` (macOS window), `windows/` (Windows window and installer) |
| `build`, `release`, `licenses` | Packaging, versions and dependency inventory |
| `tools` | Helpers for development inside Premiere Pro on macOS |

## Prerequisites

Both systems can be built on a Mac. Nothing here is paid.

| To work on | Install |
|---|---|
| Anything | Node.js 22 or later, Python 3.12 or later |
| Launcher core | Go 1.27 |
| macOS windows | Xcode command line tools 26 or later, with the macOS 26 SDK. The result still runs on macOS 14 |
| Windows windows | .NET SDK 9 or later. It runs on macOS, Linux and Windows |
| Python engines and packages | [uv](https://docs.astral.sh/uv/) |
| All packages, on a Mac | `brew install go dotnet uv nasm mingw-w64 makensis sevenzip` |

## Test

```bash
bash build/test.sh                                            # everything that runs on a Mac without Premiere Pro
python3 build/licenses.py                                     # dependency inventory
cd packages/launcher/core && go vet . && go test -race .      # also on Windows, without -race
node --test packages/shared/cep/                              # both systems
```

On Windows, the windows are tested with a small program that takes the place of Premiere Pro:

```powershell
dotnet build packages/shared/windows/tests -c Release -o out/stage
dotnet build packages/quick-search/windows -c Release -o out/search
& "out/stage/Adobe Premiere Pro.exe" search result "out/search/Orsted Quick Search.exe"
```

It types real keys, so do not use the computer while it runs. The first argument chooses the test:

| Test | Checks |
|---|---|
| `search`, `downloader` | Every function of each window |
| `menu-search`, `menu-downloader` | Opening from the menu while Premiere's helper window takes and returns the focus |
| `keys` | Shortcuts: conflicts, changes, restart, repeated presses |
| `panels` | The installed panels in Electron, which stands in for the panel browser: menu, preview, tracking and applying |

`node --test packages/curves/tests/*.test.js` tests Curves with a simulated Premiere Pro. `python3 packages/curves/tests/ui/panel.py <folder for pictures>` opens its panel in a browser with the same simulation. It needs Playwright.

`packages/tracker/tests/panel.mjs` opens clips the way the panel does, with good, damaged and missing files and with broken engines. It runs on macOS and Windows. `packages/launcher/tests/upgrade.mjs` updates from an earlier installer and goes back. **Windows, installed** in GitHub Actions runs all of them with the packaged installer.

**The Release workflow runs all of them before every release.** Testing the engine alone is not enough, and none of this replaces a test in Premiere Pro.

## Work on an extension

1. Run `bash tools/sync.sh` once. It copies the shared files into each extension.
2. Enable unsigned extensions for your user. CEP 11 is used by Premiere Pro 2023 and 2024, CEP 12 by 2025 and 2026:
   - macOS: `defaults write com.adobe.CSXS.12 PlayerDebugMode 1`
   - Windows: create the text value `PlayerDebugMode` = `1` in `HKEY_CURRENT_USER\Software\Adobe\CSXS.12`
3. Copy or link `packages/<tool>/extension` into the CEP folder, with the name of its identifier (`com.hostedcursor`, `com.orsted.quicksearch`, `com.orsted.downloader`, `com.orsted.curves`):
   - macOS: `~/Library/Application Support/Adobe/CEP/extensions/`
   - Windows: `%APPDATA%\Adobe\CEP\extensions\`
4. Build the window program into `extension/bin`: `bash build/helper.sh <version>` or `bash build/downloader.sh <version>` on macOS, `dotnet build packages/<tool>/windows -c Release -o packages/<tool>/extension/bin` for Windows.
5. Restart Premiere Pro.

Set `PlayerDebugMode` back to `0` when you finish. Always use a project you can lose.

Panels run in Chromium 88 and Node.js 15.9 in Premiere Pro 2023 and 2024. Do not use newer syntax or functions, such as `structuredClone`, `Array.prototype.at` or `:has()`.

## Work on an engine

```bash
python3 build/package.py models                        # 400 MB, into vendor/models
bash build/tracker-runtime.sh macos ~/orsted-runtime   # builds FFmpeg and PyAV the first time
PYTHONPATH=packages/tracker/engine:packages/tracker/engine/third_party HC_HOME="$PWD/vendor" ~/orsted-runtime/bin/python -m hosted_cursor.selftest
```

Neither the models nor any compiled dependency is in the repository. The scripts download them from their official addresses, written in `build/package.py` and in each build script, and check their SHA-256. Before changing the tracking algorithm, record the results of `packages/tracker/tests` and compare them afterwards.

## Package

```bash
python3 build/package.py macos-arm64      # all tools, into dist/macos-arm64/Packages
bash build/launcher-macos.sh              # Launcher disk images
python3 build/package.py windows-x64
bash build/launcher-windows.sh            # Launcher installers
```

The first run downloads and compiles FFmpeg, PyAV, dav1d, LAME, zlib and QuickJS-ng, checking each download against a fixed SHA-256. PyAV for Windows needs Microsoft's compiler: run `build/pyav-windows.ps1` on Windows, or let the **Release** workflow build it, which keeps it in its cache.

Package archives have fixed dates, owners and order. Two builds from the same source give the same engines, tools, models and Downloader runtime, byte by byte. Extensions differ, because their signature has the time and the certificate of whoever built them. The Tracker runtime differs in PyAV, which is compiled again. Compare the unpacked content to check them.

## Update a dependency

1. Change the version and SHA-256 in the build script, or the version in `requirements.in`, and create the lock file again with the command at its top. Do both Tracker lock files together.
2. Update `licenses/dependencies.json` and run `python3 build/licenses.py --write`.
3. If the license is not in the accepted list, explain why it is safe before adding it. GPL code cannot be distributed with Orsted.
4. Build the package, run its self-test, and compare quality and speed for the Tracker.

## Add a tool

A tool is a CEP extension plus optional files. The Launcher needs no code change and no new version. Follow **Publish a new tool** in [RELEASING.md](RELEASING.md). Keep its data in its own folder under `Orsted/`. Do not read or write the folders of other tools.

## Launcher and package contract

`release/versions.json` describes the current versions. `build/package.py` and `build/manifest.py` describe a build, and `build/catalog.py` adds it to the catalog, signs it and writes it. The Launcher checks all of it in `core/manifest.go` (schema 2) and ignores fields that it does not know:

| Field | Meaning |
|---|---|
| `components[]` | An archive (`.tar.gz`) or file, with its size, SHA-256 and target. Exactly one has the target `extension`. The others go to `support/...` |
| `required[]` | Files that must exist after installing |
| `selfTest` | A Python module inside the package that must finish with exit code 0 before the installation counts |
| `userData[]`, `disposable[]` | What to back up, and what may be deleted on uninstall |
| `settings` | Number of the settings format. Raise it when an older version could not read the new files. The Launcher then restores a matching backup when someone goes back |
| `symbol`, `glyph` | Icon: the name of an SF Symbol for macOS, and an outline in a 16 by 16 square for Windows. Never a file or an address |
| `minimumLauncher` | An older Launcher shows the version as unavailable and asks for its own update |
| `dependencies[]` | Other tools that must be installed first, with their minimum version |
| `withdrawn`, `retired` | A version, or a tool, that is no longer offered |
| `serial`, `signature`, `retireKeys` | Order of the lists, who signed, and keys that are no longer accepted |
| `premiere`, `minimumOS`, `channel`, `known[]` | Compatibility, `stable`, `beta` or `rc`, and known limits |

Unchanged components are recognized by their SHA-256 and are not downloaded or replaced again, such as the 400 MB of Tracker models.

## Test the distribution

These use real packages, a real Launcher and a local copy of the GitHub addresses, with their own test key and folders. They do not touch the installed Orsted on macOS. On Windows, use a machine without Orsted.

```bash
python3 packages/launcher/tests/distribution.py <work folder> <list of versions> <folder with its packages>
python3 packages/launcher/tests/selfupdate.py <work folder> kit && python3 packages/launcher/tests/selfupdate.py <work folder>
```

The second one opens real windows and presses their buttons, so the terminal needs the Accessibility permission of macOS.
