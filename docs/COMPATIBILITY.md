# Compatibility

Targets Adobe Premiere Pro 2023 and newer. Compatibility varies by feature and host version.

| Word | Meaning |
|---|---|
| **Verified** | Tested in the real Premiere Pro |
| **Expected** | Not tested. Every interface it uses is documented by Adobe for that version |
| **Best effort** | Not tested. It relies on something Adobe does not document, so it can stop working without notice |
| **Not supported** | Known not to work |

## What is tested

| Environment | Premiere Pro | What is tested |
|---|---|---|
| macOS 26, Apple silicon | 26.0 | Everything, inside Premiere Pro |
| Windows Server 2025, x64, no graphics card | **None** | Every release, automatically: installer, windows, shortcuts, panels, tracking and downloads. A small program takes the place of Premiere Pro |
| Windows, x64 | 26.x | Limited use of release candidates. **The current Tracker and Quick Search were not verified there yet** |

Everything else in this page comes from Adobe's documentation and the code.

## Matrix

| Premiere Pro | CEP, Chromium | macOS 14+, Apple silicon | Windows 10 1809+ and 11, x64 |
|---|---|---|---|
| 2026 (26.x) | CEP 12 | **Verified** in 26.0. Later 26.x: not tested | Limited testing |
| 2025 (25.x) | CEP 12 | Not tested | Not tested |
| 2024 (24.x) | CEP 11, Chromium 88 | Not tested | Not tested |
| 2023 (23.x) | CEP 11, Chromium 88 | Not tested | Not tested |
| 2022 and earlier | | Not supported | Not supported |

Where it says "Not tested", the next table tells which functions are expected to work and which are best effort. macOS 14 and 15 and Windows 10 are the minimum allowed by the parts Orsted uses, and were not tested either.

Intel Macs and Windows on ARM are not supported. The macOS programs and the Tracker's PyTorch build are for Apple silicon only.

## By feature

| Feature | Interface | Documented | Where not tested |
|---|---|---|---|
| Load the extensions | CEP 11 manifest, `PPRO` 23.0 and later | Yes | Expected |
| Tracker: read the clip, write Position keyframes, Revert | ExtendScript `TrackItem`, `Component`, `ComponentParam` | Yes | Expected |
| Tracker: read a nested sequence | `Sequence.exportAsMediaDirect` with the H.264 “Match Source” preset of Premiere Pro, `setInPoint`, `setOutPoint` | Yes | Expected. Checked only in 26.0 on macOS |
| Tracker: attach an image or an existing layer | ExtendScript `Track.overwriteClip`, `ComponentParam` | Yes | Expected. Adding a track when none is free uses QE and is best effort |
| Tracker: attach the selected texts | `ComponentParam`, `Track.setMute`, and `exportFramePNG` from QE | The first two, yes. QE, no | Best effort |
| Tracker: attach a new text | `Sequence.importMGT` with a template that Orsted writes | The call, yes. The content of the template, no | Best effort |
| Curves: read and write keyframes, Restore | ExtendScript `TrackItem`, `ComponentParam` | Yes | Expected. Checked in 26.0 on macOS, and with a simulation of 23.x to 26.x |
| Downloader: import, bins, find an imported file | ExtendScript `Project.importFiles`, `ProjectItem` | Yes | Expected |
| Quick Search: read and write effect values | ExtendScript `ComponentParam` | Yes | Expected |
| Quick Search: list effects, apply effects and transitions | QE scripting interface | No | Best effort |
| Quick Search: undo from its window | QE `undoStackIndex` | No | Best effort. Premiere's own Undo always works |
| Read your presets | `.prfpset` file | No | Best effort |
| Detect shortcuts used by Premiere | `.kys` file | No | Best effort. If it cannot be read, there is no warning |
| Floating windows, shortcuts, clipboard, notifications | The operating system | Yes | Does not depend on Premiere |

## Why 2023 is the minimum

- Adobe's scripting changelog says that Premiere Pro 23.0 ended changes to the ExtendScript API. The newest documented call Orsted could need is from 15.4. So the documented interfaces are the same from 2023 to 2026.
- CEP 11 has Chromium 88 and Node.js 15.9. All panel code was compiled for Chromium 88 to confirm that it has no newer syntax, and newer browser functions were searched for and are not used.
- UXP replaces CEP in the long term, but it cannot open a floating window, register a global shortcut or run the engines, and Premiere Pro 2023 and 2024 do not have it. Moving to it now would exclude those versions.

## When something is missing

The extensions ask Premiere for its version and try each call. If one is missing, nothing is changed and the message names the version, for example "Premiere Pro 23.1 does not offer what this needs". Writes made by Quick Search and the Tracker are read back, and undone if they do not match.

## Several versions installed

Premiere Pro reads extensions from one folder per user, shared by every version. A tool is installed once and appears in every compatible version, so there are no duplicates. Each running Premiere starts its own window process, and that process answers only to the Premiere that started it.

## Help fill in this table

Try the tools in your version, on a copy of a project, and send a [compatibility report](https://github.com/leooportella/orsted/issues/new/choose).
