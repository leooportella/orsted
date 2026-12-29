<p align="center"><img src="packages/shared/brand/logo-on-dark-600.png" alt="Orsted" width="320"></p>

Free, open-source productivity tools for Adobe Premiere Pro, on macOS and Windows.

Simple on the surface. Powerful underneath.

| Tool | What it does |
|---|---|
| **Orsted Tracker** | Automatic motion tracking and keyframe generation for Premiere Pro. |
| **Orsted Quick Search** | Find and apply effects, presets and editing commands instantly. |
| **Orsted Downloader** | Download authorized media and import it directly into your editing workflow. |
| **Orsted Curves** | Create and apply custom easing curves between keyframes. Release candidate. |

You install, update and remove each one on its own with **Orsted Launcher**.

| [**Download for Windows**](https://orsted.tools/#download) | [**Download for macOS**](https://orsted.tools/#download) |
|---|---|
| Windows 10 (1809 or later) or 11, 64-bit | macOS 14 or later, Apple silicon |

> On macOS, Orsted is tested in Premiere Pro 2026. On Windows, it is tested automatically without Premiere Pro, and use in the real Premiere Pro 2026 has been limited. Other versions are not tested.

**Tracker.** Click the subject. Track. Apply.

<img src="docs/screenshots/tracker.gif" alt="Marking a dragon, tracking it, and applying Position keyframes" width="480">

**Quick Search.** Open. Type. Apply. Gone.

<img src="docs/screenshots/quick-search.gif" alt="Typing in Quick Search" width="560">

**Downloader.** Copy. Download. Edit.

<img src="docs/screenshots/downloader.gif" alt="Trimming and downloading a video" width="560">

<sub>Gameplay footage: [Danvacraft](https://www.youtube.com/@danvalongplays). Waiting times are shortened, and the Downloader reads a saved copy of the video.</sub>

**Launcher.** One place to install, update and go back.

<img src="docs/screenshots/launcher.png" alt="Orsted Launcher with the three tools installed" width="560">

## Install

Get Orsted Launcher from [orsted.tools](https://orsted.tools), or take the `.exe` for Windows or the `.dmg` for macOS from the [latest release](https://github.com/leooportella/orsted/releases/latest).

You also need Premiere Pro 2023 or later and about 3 GB of free space to install all the tools. No administrator password, account, Python or FFmpeg is needed.

### Windows

1. Open the installer. Windows may show **Windows protected your PC**, because Orsted is not signed with a paid certificate. Click **More info**, then **Run anyway**.
2. Orsted Launcher opens. Click **Install** next to each tool you want.
3. Open Premiere Pro, or restart it if it was open.

### macOS

1. Open the disk image and drag **Orsted Launcher** to Applications.
2. Open it. macOS says it cannot verify the developer, for the same reason. Click **Done**, go to **System Settings > Privacy & Security** and click **Open Anyway**.
3. Click **Install** next to each tool you want, then open Premiere Pro.

Never turn off Gatekeeper, SmartScreen or your antivirus to install Orsted. On a computer managed by a company or school, these steps can be blocked, and Orsted cannot be installed there without its administrator. Each release has a `SHA256SUMS.txt` to compare with your download.

## Use

| Action | Windows | macOS |
|---|---|---|
| Open Quick Search | Ctrl+Alt+Space | ⌥Space |
| Repeat the last item on the selected clips | Ctrl+Alt+Shift+Space | ⌥⇧Space |
| Download the copied link as video | Alt+Shift+V | ⌥⇧V |
| Download the copied link as audio | Alt+Shift+A | ⌥⇧A |
| Open the Downloader | Alt+Shift+D | ⌥⇧D |
| Open the Tracker or Curves | Window > Extensions | Window > Extensions |

The shortcuts work while Premiere Pro is in front, and you can change them in each tool's settings. The [user guide](docs/GUIDE.md) covers every function and limit.

## Compatibility

Targets Adobe Premiere Pro 2023 and newer. Compatibility varies by feature and host version. See the [compatibility matrix](docs/COMPATIBILITY.md) for verified environments.

| Premiere Pro | macOS, Apple silicon | Windows x64 |
|---|---|---|
| 2026 (26.x) | **Verified** in 26.0 | Limited testing |
| 2025, 2024, 2023 | Best effort, not tested | Best effort, not tested |

## Updates and going back

Orsted Launcher checks for updates when it opens and never installs one by itself. In the **⋯** menu of each tool you can update, skip a version, install any earlier version, pin the one you have, or restore the previous one. Your settings are backed up before every change. If an installation fails, the version you had is put back.

## If something goes wrong

- **A tool does not appear in Premiere.** Restart Premiere Pro. If it is still missing, choose **⋯ > Repair** in the Launcher.
- **A shortcut does nothing.** Another program may own it. Open the tool from **Window > Extensions** and choose another shortcut in its settings.
- **A site stopped working in the Downloader.** Sites change often. Use **Settings > Advanced > Update** in the Downloader.
- **An update made things worse.** Choose **⋯ > Restore Version** in the Launcher.
- **Anything else.** Choose **Settings > Export Diagnostics** in the Launcher, read the file, and attach it to an [issue](https://github.com/leooportella/orsted/issues/new/choose).

## Privacy

There is no account, telemetry, advertisement or analytics. Tracking, search and presets work offline on your computer. Orsted connects only to:

- GitHub, when the Launcher checks for updates or downloads a tool;
- the site of a link you give to the Downloader;
- pypi.org, when you click **Update** in the Downloader settings.

Download only media you own or have permission to use. The Downloader does not open private, paid or protected media and never asks for accounts or cookies.

## Contribute

Bug reports, compatibility reports from other Premiere versions, and code are welcome. Start with [CONTRIBUTING.md](CONTRIBUTING.md). [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) explains how the parts fit together.

## License

The source code is under the [Apache License 2.0](LICENSE). Included software keeps its own licenses, listed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md). The Orsted name and logo are [not covered](packages/shared/brand/README.md).

Created by [@leooeditas](https://x.com/leooeditas). Website: [orsted.tools](https://orsted.tools).

Orsted is an independent project. It is not affiliated with, endorsed by or sponsored by Adobe, Ørsted A/S, YouTube, TikTok, Instagram, Mojang, Microsoft, or the owners of the character that inspired its logo. All trademarks belong to their owners.
