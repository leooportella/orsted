# Recovery and migration

## From an earlier version

The Launcher recognizes tools installed by any earlier Launcher, and Hosted Cursor 1.0. Close Premiere Pro and click **Update**. Settings, aliases, favorites, download history and the Tracker's Revert history stay where they are.

## If an update causes problems

1. **⋯ > Restore Version** puts back the version you had, without a download.
2. **⋯ > Versions** installs any other version.
3. If an update of the Launcher does not open, the earlier one comes back by itself within three minutes. If it does not, download the Launcher again. The tools do not depend on it.

## If the computer stops during a change

Open Orsted Launcher again. It finds the unfinished change and puts the previous version back before doing anything else.

## Where things are

| | macOS (`~/Library/Application Support`) | Windows |
|---|---|---|
| Extensions | `Adobe/CEP/extensions/com.hostedcursor`, `com.orsted.*` | `%APPDATA%\Adobe\CEP\extensions\` |
| Tracker | `Hosted Cursor` | `%LOCALAPPDATA%\Orsted\Tracker` |
| Quick Search, Downloader | `Orsted/Quick Search`, `Orsted/Downloader` | `%LOCALAPPDATA%\Orsted\...` |
| Installed versions, previous versions, settings backups, log | `Orsted` | `%LOCALAPPDATA%\Orsted` |

To remove Orsted by hand, close Premiere Pro and delete these folders. Downloaded media is in `Orsted Media` next to your projects and is never deleted by Orsted.
