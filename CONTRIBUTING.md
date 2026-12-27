# Contributing

Thank you for your interest. Small, focused changes are the easiest to review.

## Before you start

- For a bug, open an issue with the version of the tool, of Premiere Pro and of the system. The Launcher can export a report for you.
- For a new function, open an issue first. Orsted tools do one job with few choices on screen, and some good ideas do not fit.
- Never attach client footage, project files, presets you bought, or credentials.

## Set up

[docs/DEVELOPMENT.md](docs/DEVELOPMENT.md) has the prerequisites and commands for macOS and Windows. You do not need certificates or paid tools, and most tests run without Premiere Pro.

## Make a change

1. Fork the repository and create a branch from `main`.
2. Change one thing. Add or update a test when the behavior changes.
3. Run `bash build/test.sh` on macOS, or the commands for your system in the development guide.
4. If you changed anything that Premiere runs, test it in Premiere Pro with a project you can lose, and say which version you used.
5. Open a pull request and fill in the template.

By contributing, you agree that your work is licensed under the Apache License 2.0.

## Conventions

- Interface text and documentation are in simple English. Messages say what happened and what to do next.
- Code explains itself with names. Comments are for license notices.
- Keep system differences in one place: `packages/shared/cep/platform.js` for the panels, `system.py` for the Downloader engine, `system_*.go` for the Launcher, and the native windows in `native/` and `windows/`.
- Never build shell commands from text. Pass argument lists.
- Read back what you write to a project, and undo it if it does not match.
- Do not change the tracking algorithm without measurements before and after.
- No telemetry, accounts, advertisements or new background services.

## Dependencies

Every distributed dependency needs a license that allows it, an entry in `licenses/dependencies.json`, a pinned version and a checksum. See the development guide. `python3 build/licenses.py` checks this.

Please follow the [code of conduct](CODE_OF_CONDUCT.md), and report security problems as described in [SECURITY.md](SECURITY.md).
