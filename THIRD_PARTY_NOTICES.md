# Third-party notices

Orsted is licensed under the Apache License 2.0. It includes and distributes the software below, each under its own license. Nothing here changes those licenses.

Orsted is not affiliated with or endorsed by Adobe, Meta, Google, Microsoft, Apple, YouTube, TikTok or Instagram. Their names are trademarks of their owners.

This software uses code of [FFmpeg](https://ffmpeg.org) licensed under the [LGPLv2.1](licenses/lgpl-2.1-ffmpeg.txt). FFmpeg is a trademark of Fabrice Bellard.

<!-- dependencies: begin -->

## Programs, libraries and models

| Component | Version | License | Copyright | Tool | System | How it is used | License text |
|---|---|---|---|---|---|---|---|
| [SAM 2.1 code](https://github.com/facebookresearch/sam2) | vendored | Apache-2.0 | Meta Platforms, Inc. and affiliates | Tracker | both | Python source, imported | [text](packages/tracker/engine/third_party/sam2/LICENSE) |
| [SAM 2.1 Hiera Small model](https://dl.fbaipublicfiles.com/segment_anything_2/092824/sam2.1_hiera_small.pt) | 092824 | Apache-2.0 | Meta Platforms, Inc. and affiliates | Tracker | both | model weights, separate file | [text](packages/tracker/engine/third_party/sam2/LICENSE) |
| [TAPIR and BootsTAPIR code](https://github.com/google-deepmind/tapnet) | adapted | Apache-2.0 | Google LLC | Tracker | both | Python source, imported | [text](packages/tracker/engine/hosted_cursor/tapir/LICENSE) |
| [BootsTAPIR model](https://storage.googleapis.com/dm-tapnet/bootstap/bootstapir_checkpoint_v2.pt) | bootstapir_checkpoint_v2 | Apache-2.0 | Google LLC | Tracker | both | model weights, separate file | [text](packages/tracker/engine/hosted_cursor/tapir/LICENSE) |
| [FFmpeg libraries](https://ffmpeg.org/releases/ffmpeg-9.1.tar.xz) | 9.1 | LGPL-2.1-or-later | the FFmpeg developers | Tracker | both | shared libraries loaded by PyAV, replaceable | [text](licenses/lgpl-2.1-ffmpeg.txt) |
| [FFmpeg programs](https://ffmpeg.org/releases/ffmpeg-9.0.3.tar.xz) | 9.0.3 | LGPL-2.1-or-later | the FFmpeg developers | Downloader | both | separate programs, ffmpeg and ffprobe | [text](licenses/lgpl-2.1-ffmpeg.txt) |
| [LAME](https://downloads.sourceforge.net/project/lame/lame/3.100/lame-3.100.tar.gz) | 3.100 | LGPL-2.0-or-later | The LAME Project | Downloader | both | inside the ffmpeg program | [text](licenses/lgpl-2.0-lame.txt) |
| [dav1d](https://downloads.videolan.org/pub/videolan/dav1d/1.5.3/dav1d-1.5.3.tar.xz) | 1.5.3 | BSD-2-Clause | VideoLAN and dav1d authors | Tracker, Downloader | both | inside FFmpeg | [text](licenses/dav1d.txt) |
| [zlib](https://github.com/madler/zlib) | 1.3.1 | Zlib | Jean-loup Gailly and Mark Adler | Tracker | Windows | inside FFmpeg | [text](licenses/zlib.txt) |
| [CPython](https://github.com/astral-sh/python-build-standalone) | 3.12.16 | PSF-2.0 | Python Software Foundation | Tracker, Downloader | both | separate program that runs the engines. Unused modules are left out | [text](licenses/cpython.txt) |
| [OpenSSL](https://www.openssl.org) | 3 | Apache-2.0 | The OpenSSL Project Authors | Tracker, Downloader | both | inside CPython | [text](licenses/openssl-3.txt) |
| [SQLite](https://sqlite.org) | with CPython | blessing | public domain | Tracker, Downloader | both | inside CPython | [text](licenses/sqlite.txt) |
| [libffi](https://github.com/libffi/libffi) | with CPython | MIT | Anthony Green, Red Hat, Inc and others | Tracker, Downloader | both | inside CPython | [text](licenses/libffi.txt) |
| [Expat](https://libexpat.github.io) | with CPython | MIT | Expat maintainers | Tracker, Downloader | both | inside CPython | [text](licenses/expat.txt) |
| [bzip2](https://sourceware.org/bzip2/) | with CPython | bzip2-1.0.6 | Julian Seward | Tracker, Downloader | both | inside CPython | [text](licenses/bzip2.txt) |
| [XZ Utils (liblzma)](https://tukaani.org/xz/) | with CPython | 0BSD | The XZ Utils authors | Tracker, Downloader | both | inside CPython | [text](licenses/liblzma.txt) |
| [mpdecimal](https://www.bytereef.org/mpdecimal/) | with CPython | BSD-2-Clause | Stefan Krah | Tracker, Downloader | both | inside CPython | [text](licenses/mpdecimal.txt) |
| [libedit](https://www.thrysoee.dk/editline/) | with CPython | BSD-3-Clause | The Regents of the University of California | Tracker, Downloader | macOS | inside CPython | [text](licenses/libedit.txt) |
| [ncurses](https://invisible-island.net/ncurses/) | with CPython | X11-distribute-modifications-variant | Free Software Foundation, Inc. and Thomas E. Dickey | Tracker, Downloader | macOS | inside CPython | [text](licenses/ncurses.txt) |
| [QuickJS-ng](https://github.com/quickjs-ng/quickjs) | 0.19.0 | MIT | Fabrice Bellard, Charlie Gordon and QuickJS-ng contributors | Downloader | Windows | inside the program orsted-solver | [text](licenses/quickjs-ng.txt) |
| [MinGW-w64 runtime](https://www.mingw-w64.org) | build toolchain | ZPL-2.1 AND MIT AND BSD-3-Clause | the MinGW-w64 project | Tracker, Downloader | Windows | inside FFmpeg and orsted-solver | [text](licenses/mingw-w64-runtime.txt) |
| [GCC runtime (libgcc)](https://gcc.gnu.org) | build toolchain | GPL-3.0-or-later WITH GCC-exception-3.1 | Free Software Foundation, Inc. | Tracker, Downloader | Windows | inside FFmpeg and orsted-solver. The exception allows distribution under any terms | [text](licenses/gcc-runtime-exception.txt) |
| [Intel oneMKL and OpenMP runtime](https://pypi.org/project/torch/2.16.0/) | as published in PyTorch 2.16.0 | LicenseRef-Intel-Developer-Tools | Intel Corporation | Tracker | Windows | inside PyTorch for Windows (torch_cpu.dll, libiomp5md.dll). Not open source | [text](licenses/intel-developer-tools.txt) |
| [Microsoft Visual C++ runtime](https://learn.microsoft.com/visualstudio/releases/2022/redistribution) | 14 | LicenseRef-Microsoft-Visual-Studio-Redistributable | Microsoft Corporation | Tracker, Downloader | Windows | unmodified redistributable DLLs next to python.exe |  |
| [Go standard library](https://go.dev) | 1.27.5 | BSD-3-Clause | The Go Authors | Launcher | both | inside orsted-core | [text](licenses/go.txt) |
| [golang.org/x/sys](https://pkg.go.dev/golang.org/x/sys) | 0.51.0 | BSD-3-Clause | The Go Authors | Launcher | Windows | inside orsted-core | [text](licenses/go-sys.txt) |
| [NSIS installer stub](https://nsis.sourceforge.io) | 3 | Zlib AND bzip2-1.0.6 AND CPL-1.0 | NSIS contributors | Launcher | Windows | the Windows installer program. Its LZMA module is under CPL-1.0 with a special exception | [text](licenses/nsis.txt) |

## Python packages

The license texts are inside each package, in its `*.dist-info` folder. `antlr4-python3-runtime` has none, so its text is in [licenses/antlr4.txt](licenses/antlr4.txt).

| Package | Version | License | Tool | System | Notes |
|---|---|---|---|---|---|
| [antlr4-python3-runtime](https://pypi.org/project/antlr4-python3-runtime/4.9.3/) | 4.9.3 | BSD-3-Clause | Tracker | both |  |
| [av](https://pypi.org/project/av/19.1.0/) | 19.1.0 | BSD-3-Clause | Tracker | both | Built from source against the FFmpeg listed here, without x264 or x265. |
| [certifi](https://pypi.org/project/certifi/2026.11.20/) | 2026.11.20 | MPL-2.0 | Downloader | both | Distributed as Python source. |
| [colorama](https://pypi.org/project/colorama/0.4.6/) | 0.4.6 | BSD-3-Clause | Tracker | Windows |  |
| [einops](https://pypi.org/project/einops/0.8.2/) | 0.8.2 | MIT | Tracker | both |  |
| [filelock](https://pypi.org/project/filelock/4.7.0/) | 4.7.0 | MIT | Tracker | both |  |
| [fsspec](https://pypi.org/project/fsspec/2026.9.0/) | 2026.9.0 | BSD-3-Clause | Tracker | both |  |
| [hydra-core](https://pypi.org/project/hydra-core/1.3.8/) | 1.3.8 | MIT | Tracker | both |  |
| [iopath](https://pypi.org/project/iopath/0.1.10/) | 0.1.10 | MIT | Tracker | both |  |
| [jinja2](https://pypi.org/project/jinja2/3.1.6/) | 3.1.6 | BSD-3-Clause | Tracker | both |  |
| [markupsafe](https://pypi.org/project/markupsafe/3.0.4/) | 3.0.4 | BSD-3-Clause | Tracker | both |  |
| [mpmath](https://pypi.org/project/mpmath/1.3.0/) | 1.3.0 | BSD-3-Clause | Tracker | both |  |
| [networkx](https://pypi.org/project/networkx/3.7/) | 3.7 | BSD-3-Clause | Tracker | both |  |
| [numpy](https://pypi.org/project/numpy/2.5.5/) | 2.5.5 | BSD-3-Clause AND 0BSD AND MIT AND Zlib AND CC0-1.0 | Tracker | both | Its Windows package contains OpenBLAS (BSD-3-Clause), with parts of libgfortran (GPL-3.0-or-later WITH GCC-exception-3.1). On macOS it uses the Accelerate framework of the system. |
| [omegaconf](https://pypi.org/project/omegaconf/2.3.1/) | 2.3.1 | BSD-3-Clause | Tracker | both |  |
| [packaging](https://pypi.org/project/packaging/26.4/) | 26.4 | Apache-2.0 OR BSD-2-Clause | Tracker | both |  |
| [pillow](https://pypi.org/project/pillow/13.0.0/) | 13.0.0 | MIT-CMU | Tracker | both |  |
| [portalocker](https://pypi.org/project/portalocker/4.5.0/) | 4.5.0 | BSD-3-Clause | Tracker | both |  |
| [pyyaml](https://pypi.org/project/pyyaml/6.0.5/) | 6.0.5 | MIT | Tracker | both |  |
| [scipy](https://pypi.org/project/scipy/1.18.1/) | 1.18.1 | BSD-3-Clause | Tracker | both | As numpy. Its odr module is removed on macOS, because it was the only one that needed libgfortran and libquadmath. |
| [sympy](https://pypi.org/project/sympy/1.14.0/) | 1.14.0 | BSD-3-Clause | Tracker | both |  |
| [torch](https://pypi.org/project/torch/2.16.0/) | 2.16.0 | Apache-2.0 AND Apache-2.0 WITH LLVM-exception AND BSD-2-Clause AND BSD-3-Clause AND BSL-1.0 AND ISC AND MIT AND Zlib | Tracker | both |  |
| [torchvision](https://pypi.org/project/torchvision/0.29.2/) | 0.29.2 | BSD-3-Clause | Tracker | both |  |
| [tqdm](https://pypi.org/project/tqdm/4.70.2/) | 4.70.2 | MPL-2.0 AND MIT | Tracker | both | Distributed as Python source. |
| [typing-extensions](https://pypi.org/project/typing-extensions/4.16.0/) | 4.16.0 | PSF-2.0 | Tracker | both |  |
| [yt-dlp](https://pypi.org/project/yt-dlp/2026.12.12/) | 2026.12.12 | Unlicense | Downloader | both |  |
| [yt-dlp-ejs](https://pypi.org/project/yt-dlp-ejs/0.9.0/) | 0.9.0 | Unlicense AND ISC AND MIT | Downloader | both | Contains meriyah (ISC) and astring (MIT). |

<!-- dependencies: end -->

## Source code of LGPL components

FFmpeg and LAME are distributed without GPL or nonfree parts. x264 and x265 are not included. The exact source archives, the change to LAME and the build scripts are published as `Orsted-Third-Party-Source` in the same release as the binaries, and the scripts are in `build/`.

You can replace these components with your own builds:

- Downloader: `ffmpeg` and `ffprobe` in the `tools` folder of its data folder.
- Tracker: the FFmpeg libraries next to the PyAV package (`av/.dylibs` on macOS, `av.libs` on Windows) in the `venv` folder of its data folder.

## Parts that are not open source

Two components of the Windows packages are free to redistribute but are not open source. They are used unmodified:

- **Microsoft Visual C++ runtime**, distributed under the terms for Visual Studio redistributable files.
- **Intel oneMKL and OpenMP runtime**, which the PyTorch project builds into its Windows package. You may use them only as part of Orsted Tracker, and you may not reverse engineer, decompile or disassemble them. Intel gives no warranty and accepts no liability for them. The full terms are in [`licenses/intel-developer-tools.txt`](licenses/intel-developer-tools.txt).

## Parts of the operating system

These are used but not distributed: VideoToolbox, AudioToolbox and JavaScriptCore on macOS; Media Foundation and .NET Framework on Windows.

## Adobe

The extensions run inside Adobe Premiere Pro and use its scripting interfaces. No Adobe code is distributed. `ZXPSignCmd`, the Adobe signing tool, is downloaded from Adobe's repository during the build and is not redistributed.
