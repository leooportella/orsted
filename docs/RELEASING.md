# Releasing

Every release goes through the **Release** workflow in GitHub Actions, and a commit alone never publishes anything. When GitHub has no Mac available, the packages are built and tested on the maintainer's Mac instead. See [below](#when-github-has-no-mac).

## Parts

| Part | What it is |
|---|---|
| Product | `tracker`, `quick-search`, `downloader`, `launcher`, or a new tool. Each has its own version and its own GitHub release |
| `release/versions.json` | Version, date, release notes and package layout of each product. The only place to edit them |
| GitHub release | `<product>-v<version>`, with the files for both systems and `SHA256SUMS.txt`. Never changed after it is published |
| Catalog | `release/release-manifest.json` on `main`. Installed Launchers read it. Signed, and written only by `build/catalog.py` |

## What the workflow does

| Job | Does |
|---|---|
| Versions, notes and source | Checks the version, date, notes, changelog and layout. Requires that **Check** passed for this exact commit |
| Packages for macOS and Windows, macOS tests | Builds the requested products for both systems. Checks licenses and private data. Uploads **drafts**, installs from them, updates and goes back |
| Windows | Installs from the same drafts on a clean Windows machine and runs every window, shortcut, panel, tracking and download test |
| Launcher | Only for a new Launcher. Updates, new tools, failures, no network, and the Launcher replacing itself |
| Publication | Compares every file with the build, makes the drafts public, downloads from them without an account, and only then changes the catalog |

If anything fails, the catalog stays as it was and nobody is offered the new version. The macOS machines of GitHub have a virtual graphics card with which [PyTorch gives wrong numbers](https://github.com/pytorch/pytorch/issues/192934), so the Tracker is tested there on the processor.

## Publish an update

1. In `release/versions.json`, change the `version`, `channel`, `date` and `notes` of the products that changed. Raise `settings` when the format of the saved settings changes.
2. For a tool, put the same version in `extension/CSXS/manifest.xml` (without `-rc.1`) and in the version constant of its panel.
3. In `CHANGELOG.md`, add `### <name> <version>` under a heading with the date.
4. Run `bash build/test.sh` and `python3 build/release.py check <products>`, and test in Premiere Pro.
5. Push to `main` and wait for **Check**.
6. Run `gh workflow run release.yml -f products="<products>" -f mode=publish`.

`mode=rehearsal` does everything except making releases public, with drafts and a catalog of its own. `mode=prepare` builds and tests the real drafts and stops before publication.

## When GitHub has no Mac

The macOS machines of GitHub are sometimes [not available for hours](https://github.com/orgs/community/discussions/211885). The macOS part can then run on the maintainer's Mac:

1. Push to `main`, and wait until **Shared code** and **Windows** of **Check** passed.
2. In a new clone of that commit, run `bash build/release-mac.sh <products>`. It runs the same tests and builds as the macOS job, uploads the drafts, and installs from them.
3. Run the command that it prints. The workflow confirms that the drafts belong to this commit and have exactly those files, tests them on a clean Windows machine, publishes them and signs the catalog.

A macOS test that did start on GitHub and failed still stops the release. The difference is that the macOS packages are not built and tested on a clean machine.

## Publish a new tool

Installed Launchers show it by themselves. They do not need an update.

1. Create `packages/<tool>/extension` with its CEP panel. The extension identifier is `com.orsted.<name>`.
2. Add an entry to `tools` in `release/versions.json`. Copy an existing one. It also needs:
   - `symbol`, the name of an SF Symbol, for macOS, and `glyph`, an outline in a 16 by 16 square with the SVG path commands `M L H V C S Q T A Z`, in capitals, for Windows;
   - `support`, its data folder, `Orsted/<Name>`;
   - `window`, only if it has a native window: its name, and the script that builds it for macOS. The Windows project is `packages/<tool>/windows`;
   - `dependencies`, only if it needs another tool: `[{ "id": "tracker", "minimum": "1.4.0" }]`;
   - `minimumLauncher`, only if it uses something that older Launchers do not have.
3. If it has parts other than the extension, write `packages/<tool>/build.sh <system> <folder>`, which creates one folder per part.
4. Write `packages/<tool>/tests/release.mjs <extension folder> <data folder>`. The workflow runs it on both systems, and a failure stops the release.
5. Add its dependencies to `licenses/dependencies.json`.

## If something goes wrong

- A build or a test failed: fix it, push, and start again with the same version. Nothing was published.
- **Publication** failed: use **Re-run failed jobs**. It continues where it stopped.
- A published version has a problem: withdraw it with `python3 build/catalog.py withdraw <tool> <version> "<reason>"`, then release a fix with a new version. Files are never replaced.

`python3 build/verify_release.py` downloads and compares every published file, without an account.

## Signing the catalog

The catalog is signed with Ed25519. The public keys are in `packages/launcher/core/signing.go`. Its number only grows, so the Launcher ignores an older list, even with a good signature. A second key, which is not on GitHub, can retire the first one. A signature does not replace the certificates of Apple and Microsoft, so the systems still warn on the first installation.
