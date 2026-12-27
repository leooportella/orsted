# Licensing report

Reviewed on December 25, 2026. This is a technical review, not legal advice. The inventory is in [`licenses/dependencies.json`](../licenses/dependencies.json), and `python3 build/licenses.py` checks it against the lock files and the build scripts in every pull request.

## Orsted

**Apache License 2.0.** It is compatible with everything that is linked, grants patent rights, and does not include names and logos. Anyone may use, change, redistribute and sell the code.

## x264, x265 and FFmpeg

The Tracker reads video with PyAV, built here with an LGPL FFmpeg, because the package from PyPI includes x264 and x265 (GPL). The Downloader runs `ffmpeg` and `ffprobe` as separate programs, also built without GPL parts.

**Result.** No GPL encoder is distributed. FFmpeg 9.1 (Tracker) and 9.0.3 (Downloader) report "LGPL version 2.1 or later", and the build stops if they do not. H.264 is encoded by the operating system: VideoToolbox on macOS and Media Foundation on Windows.

**LGPL obligations.** The license texts are in every package. FFmpeg and LAME are unmodified, except for one line in LAME that the build scripts change. Every release has `Orsted-Third-Party-Source-<version>.tar.gz` with the exact source archives and scripts. The libraries and programs are separate files that can be replaced.

## Copyleft parts inside other packages

The final packages were opened and every library in them was listed. Two parts were not needed and were removed:

| Part | Came with | License |
|---|---|---|
| `libquadmath`, with `libgfortran` | SciPy for macOS, only for its `odr` module | LGPL-2.1-or-later, and GPL-3.0-or-later with the GCC exception |
| `autocommand` | setuptools, which PyTorch lists but does not use to run | LGPL-3.0 |

SciPy and NumPy for Windows have parts of `libgfortran` inside OpenBLAS. The GCC exception allows that.

## Models

SAM 2.1 (Meta) and BootsTAPIR (Google DeepMind) publish code and weights under Apache-2.0, as stated in their repositories. The files that Orsted changed say so at the top.

## Not open source, but redistributed

| Component | Where | Terms |
|---|---|---|
| Microsoft Visual C++ runtime | Windows packages | Redistributable, unmodified |
| Intel oneMKL and OpenMP runtime | Inside PyTorch for Windows | Redistributable as part of a product, with conditions passed on to users in `THIRD_PARTY_NOTICES.md` |

The macOS packages have neither.

## Adobe

`CSInterface.js` was removed because its header limits redistribution to Adobe's license agreement. `packages/shared/cep/cep.js` replaces it with a few independent lines. No Adobe code is distributed.

## What this review does not settle

- **Logo.** It is inspired by an existing fictional character. This project has no rights over that character. See the [brand notes](../packages/shared/brand/README.md).
- **Site terms.** YouTube, TikTok and Instagram restrict downloading in their terms of service, even of media that you own.
- **Codec patents.** Software licenses do not cover patents on H.264, HEVC and AAC.
- **Intel terms.** They ask whoever distributes the runtime to accept responsibility for claims about their own product.
