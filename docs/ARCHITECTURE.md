# Architecture

## Layout

| Path | Content |
|---|---|
| `packages/shared` | Official logo (original bytes), derived images, design tokens, About for the panel and for the native apps |
| `packages/tracker` | CEP panel, ExtendScript host, Python tracking engine. [ATTACH.md](ATTACH.md) explains Attach to Track |
| `packages/quick-search` | Native search window (Swift), invisible CEP service, ExtendScript host |
| `packages/downloader` | Native window (Swift), invisible CEP service, ExtendScript host, Python download engine |
| `packages/launcher` | SwiftUI app and installer core |
| `build` | Packaging and tests |

## Why CEP for Quick Search

Each operation was tried in Premiere Pro 2026 (26.0) before choosing.

| Need | Result |
|---|---|
| List installed effects with stable identifiers | QE: `getVideoEffectList(0, true)` returns match names. Audio effects only have display names |
| Add effects and transitions | QE: `addVideoEffect`, `addAudioEffect`, `addTransition` |
| Read and write values and keyframes | ExtendScript component properties (documented) |
| Apply a `.prfpset` preset | No API found. The preset file is parsed and rebuilt |
| Floating window with keyboard focus | A CEP `Modeless` window has a title bar and took over 500 ms to open, so 0.2.0 uses a native window |
| Shortcut from anywhere in Premiere | No CEP API. The native window process uses the macOS `RegisterEventHotKey` call |

QE is not documented by Adobe. All QE calls are in `host/quick-search.jsx`, and every write is read back. If a check fails, the added effects are removed and an error is shown.

## Quick Search processes

| Part | Runs in | Does |
|---|---|---|
| `native/Sources` | `Orsted Quick Search.app`, inside the extension | Shortcuts, window, search, messages, Settings and About |
| `client/service.js` | Invisible CEP extension | Index, settings, aliases, preset planning, calls to Premiere |
| `host/quick-search.jsx` | Premiere | Selection, effects, keyframes, transitions, undo |

The service starts with Premiere and launches the window process. They exchange one JSON message per line over standard input and output. When Premiere closes, the pipe closes and the window process exits.

The window is a non-activating `NSPanel`: it receives the keyboard while Premiere stays the active app, so focus returns by itself. It is created once and kept in memory. It needs no Accessibility permission, sees no keys while closed except its two shortcuts, and registers those only while Premiere is in front.

**Applying.** The service records the selection when the window opens and reads it again on Return. If they differ, nothing is applied. Actions run one at a time. Repeat Last uses the current selection and ignores a second press on the same clips within 0.6 seconds.

**Index.** `cache/index.json` holds the items and `cache/presets-*.bin` holds the parsed presets, so applying one reads only its own bytes and checks its hash. The preset files are watched and read again when they change. If a file is half written, the previous index stays.

**Identity.** Effects use match names. Presets use folder and name, plus Premiere's preset identifier and a hash of the content. After a rename, aliases, favorites and recent items move only when one of these points to a single preset. Otherwise the alias is marked as not found.

**Menu entry.** Window > Extensions > Orsted Quick Search is a second invisible extension that asks the service to open the window and closes itself.

## Presets

1. `prfpset.js` reads the preset tree and parameters from the user's file.
2. `curves.js` evaluates Premiere's temporal and spatial curves.
3. `plan.js` moves keyframes to the clip (anchor to in-point, anchor to out-point, or scale) and turns eased segments into one keyframe per frame.
4. The host adds the effects, writes the values and compares them after writing.

`neutral.json` holds hashes of default binary values. A preset with any other binary value is refused, because scripting cannot write it.

## Downloader

| Part | Runs in | Does |
|---|---|---|
| `native/Sources` | `Orsted Downloader.app`, inside the extension | Shortcuts, clipboard, window, notifications, Settings, imports |
| `client/service.js` | Invisible CEP extension | Starts the window process, passes calls to Premiere, checks shortcut conflicts |
| `host/downloader.jsx` | Premiere | Active project, bins, import and verification |
| `engine/orsted_downloader` | Python, started only when needed | Links, metadata, queue, downloads, conversion, files, history, engine updates |

It follows the Quick Search design and compiles its `Surface.swift` and `Hotkeys.swift` without changes. All parts exchange one JSON message per line over standard input and output. There is no local server or port.

**Processes.** The window process starts with Premiere and stays idle. The engine starts when you open the window or press a Quick Download shortcut, and exits after 3 minutes without work. Each metadata request or download runs in its own process, so canceling stops it at once and a failure does not affect the others. A download that gives no sign for 2 minutes is stopped with an error. Conversions use the hardware encoder and change to the macOS software encoder when it fails or is too slow, for example while a screen recorder is using it. If Premiere closes during a download, the window process finishes the work, records the import as pending and exits.

| Engine module | Job |
|---|---|
| `links.py` | Finds links in text, accepts only known hosts over HTTP or HTTPS, and rebuilds each address from its identifier |
| `fetch.py` | Metadata, thumbnails, full and partial downloads, through the yt-dlp library |
| `choose.py` | Picks streams for the chosen format and size |
| `fragments.py` | Reads the index of fragmented MP4 files to download only a range |
| `process.py` | Trims, converts and checks files with FFmpeg |
| `server.py` | Queue, limits, cancellation, retries, messages |
| `storage.py`, `names.py`, `history.py` | Folders, names, records and duplicates |
| `errors.py` | Turns backend errors into short messages |
| `update.py`, `selftest.py` | Updates yt-dlp from PyPI, and tests the installation |

**Adding a site.** Add its hosts and a parser in `links.py`, and its yt-dlp extractor to `EXTRACTORS`. The window needs no change.

**YouTube.** yt-dlp needs a JavaScript runtime for YouTube. `orsted-solver` is a small Swift program that runs the solver code distributed with yt-dlp in JavaScriptCore, which is part of macOS. The context has no network, file or module access.

**Security.** No shell is used. Programs receive argument lists, and media paths are passed with the `file:` prefix. FFmpeg is built without network support. Links with credentials, other ports or other schemes are refused. Titles are cleaned before becoming file names, and a file is created only if the name is free. Thumbnails are accepted by content, not by name. yt-dlp plugins, configuration files, cookies from browsers and logins are off, and only the extractors listed in `links.py` are loaded.

**Import.** The host looks for the file in the project before importing, so retries never import twice. A file counts as imported only when the project returns an item with that path.

## Curves

| Part | Does |
|---|---|
| `client/lib/easing.js` | The mathematics of the curves. Knows nothing about Premiere |
| `client/lib/plan.js` | Which properties are supported, their limits, and the fewest keyframes that follow the curve |
| `client/lib/records.js`, `disk.js` | The restore data, written to disk before the first change, and a lock against two changes at once |
| `client/lib/library.js` | Presets, favorites, aliases and settings |
| `client/lib/core.js` | Finds the target, applies and restores |
| `host/curves.jsx` | The only part that talks to Premiere. It checks the clip again, writes, reads back, and takes its own changes back if they do not match |
| `client/provider.js` | A way for other Orsted tools to use the same curves. It has a version number, `API` |

A point is removed only when its time and value are the ones in the restore data. The number of keyframes is never taken as proof. A move to UXP would replace `host/curves.jsx` and `client/lib/bridge.js`.

## Launcher

The Launcher has no list of tools in its code. It joins three sources, in this order:

1. the catalog on GitHub, checked and then saved in `Orsted/release-manifest.json`;
2. the list inside the Launcher, for the first start without internet;
3. the receipts of what is installed, so a tool can be opened, repaired, restored or removed even without any list.

**Catalog.** `core/network.go` reads it when the window opens, in the background, and every 6 hours. It sends the tag of the saved copy, so an unchanged list costs one small answer. If GitHub asks to wait, it waits 30 to 40 minutes, a different time for each computer. The GitHub API is never used. Only HTTPS and the addresses of this repository are accepted. `core/signing.go` checks the signature and the order number. `core/manifest.go` checks every field. A version that this Launcher does not understand is left out and explained, and does not affect the rest of the list. [DEVELOPMENT.md](DEVELOPMENT.md) has the fields.

**New tools.** A tool that was not in the last list that the person saw is marked **New** and comes first. Names, text and icons come from the catalog as text and outlines. No field is ever run.

**Installation:**

1. checks the system, processor, Premiere version, dependencies, permissions, disk space and checksums, and that the tool is not working;
2. unpacks to a staging folder and runs the self-test of the tool there;
3. moves the old version aside and the new one in, recording every move in `journal.json`;
4. writes a receipt, and keeps the old version for **Restore Version**.

A download continues where it stopped. It gives up after 6 tries in a row that do not advance at least 1 MB, and keeps what it has for the next time.

If a step fails, the moves are undone. If the computer or the app stops midway, they are undone the next time the Launcher opens. Changes wait until Premiere is closed.

**Its own update.** `core/launcher.go` downloads and checks the new version while the window stays open. A copy of the core then waits for the window to close, puts the new version in the same place, opens it, and waits for it to say that it started. If it does not, the old version goes back and opens. The copies stay in `Orsted/launcher.noindex`, which Spotlight does not show, and are deleted at the next start.

| Data | Location |
|---|---|
| Extensions | `~/Library/Application Support/Adobe/CEP/extensions/com.hostedcursor`, `com.orsted.quicksearch` and `com.orsted.downloader` |
| Tracker engine, models and user data | `~/Library/Application Support/Hosted Cursor` |
| Quick Search settings and index | `~/Library/Application Support/Orsted/Quick Search` |
| Downloader engine, settings and history | `~/Library/Application Support/Orsted/Downloader` |
| Receipts and log | `~/Library/Application Support/Orsted` |

The Tracker keeps its original identifier and folder so that existing installations, preferences and Revert history continue to work.
