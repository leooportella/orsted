# Security

## Report a vulnerability

Please do not open a public issue. Use **Security > Report a vulnerability** in this repository. Say which tool and version are affected, how to reproduce the problem and what an attacker could do. Do not include private media or credentials.

This is a volunteer project. You can expect a first answer within a week. You will be credited in the release notes unless you prefer not to be.

Only the latest version of each tool receives fixes.

## What to know about these releases

- The installers are **not signed** with a paid Apple or Microsoft certificate. macOS programs have an ad hoc signature, which protects against accidental damage but does not prove who made them. Extensions are signed with a self-made certificate, as Premiere requires.
- Download Orsted only from [orsted.tools](https://orsted.tools) or this repository, and compare the SHA-256 in `SHA256SUMS.txt`.
- Never turn off Gatekeeper, SmartScreen or your antivirus for Orsted.

## How the Launcher protects an installation

- It uses HTTPS, and accepts the release list and packages only from this repository.
- It checks the size and SHA-256 of every file before opening it. A release list cannot run commands: it can only name packages, folders inside Orsted's own data, and a Python module of the installed tool.
- It refuses archives with absolute paths, `..`, links that leave the folder, devices or names reserved by Windows.
- Every change is written to a journal first. If it fails, or the computer stops in the middle, the previous version is put back. A new version counts as installed only after its own test passes.
- It works without administrator rights.
- The release list is signed with a key of Orsted (Ed25519). The Launcher has only the public part. It refuses a list with a wrong signature, and one that is older than the list it already has.

**What each check proves.** The checksum proves that a file is the one in the list. The signature of the list proves that the list was made with the key of Orsted. Neither one is an Apple or Microsoft certificate, so the system cannot tell you who made the Launcher that you download the first time.

**What is left.** The release key is a secret of this GitHub repository. Someone who took control of the account could run the release workflow and sign a harmful release. To limit that, published releases cannot be changed, and each change of the list is a commit that anyone can see. A second key, which is not on GitHub, can make every Launcher refuse the first one.

## Other limits

- The Tracker engine listens only on 127.0.0.1, with a random token created at each start.
- The Downloader has no local server. It accepts only links from known sites, never uses a shell, and has no network access inside FFmpeg.
