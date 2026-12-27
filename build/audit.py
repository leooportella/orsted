import re
import shutil
import subprocess
import sys
import tarfile
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SECRET = {
    "private key": rb"-----BEGIN (?:[A-Z]+ )*PRIVATE KEY-----",
    "GitHub token": rb"\bgh[pousr]_[A-Za-z0-9]{30,}|\bgithub_pat_[A-Za-z0-9_]{30,}",
    "cloud key": rb"\bAKIA[0-9A-Z]{16}\b|\bAIza[0-9A-Za-z_-]{35}\b",
    "API key": rb"\bsk-[A-Za-z0-9_-]{32,}\b|\bxox[abprs]-[A-Za-z0-9-]{20,}",
}
HOME = rb"(?:/Users/|/home/|[A-Z]:\\\\?Users\\\\?)([A-Za-z0-9._-]+)"
PEOPLE = {b"ana", b"someone", b"me", b"you", b"user", b"username", b"name", b"runner", b"runneradmin", b"public", b"jo", b"jos", b"shared"}
FILES = re.compile(r"(\.p12|\.pfx|\.pem|\.key|\.prproj|\.prin|\.prfpset|\.mp4|\.mov|\.wav|\.mp3|\.log|\.env|\.pass|\.debug|history\.json|settings\.json)$", re.I)
VENDORED = re.compile(r"(third_party|site-packages|/lib/python|/Lib/|backend/|runtime|LICENSE|licenses/)")


INTERNAL = re.compile(r"(^|/)(AGENTS|CLAUDE|GEMINI)\.md$|(^|/)\.(claude|codex|cursor)/|(^|/)private/|\.private\.|^(qa|spike)/", re.I)
MAIL = re.compile(r"[A-Za-z0-9._%+-]+@((?:[A-Za-z0-9-]+\.)+[A-Za-z]{2,})")
PUBLIC_MAIL = {"example.com", "b.com", "github.com", "youtube.com", "users.noreply.github.com"}


OWN = [Path.home(), ROOT] if Path.home().name.encode().lower() not in PEOPLE else [ROOT]
OWN = [str(p).lower().encode(c) for p in OWN for c in ("utf-8", "utf-16-le")]


def look(name, data, vendored):
    low = data.lower()
    found = ["path of this computer"] if any(p in low for p in OWN) else []
    found += [k for k, p in SECRET.items() if not vendored and re.search(p, data)]
    if not vendored:
        found += [f"home folder of {m.decode(errors='replace')}" for m in set(re.findall(HOME, data)) if m.lower() not in PEOPLE and not m.startswith(b".")]
    if FILES.search(name) and not vendored:
        found.append("kind of file that should not be published")
    return [f"{name}: {x}" for x in found]


def repository(name, data, vendored):
    found = ["internal file, keep it out of the public repository"] if INTERNAL.search(name) else []
    if not vendored and name != "THIRD_PARTY_NOTICES.md" and b"\0" not in data:
        found += [f"email address at {d}" for d in sorted({m.lower() for m in MAIL.findall(data.decode(errors="replace"))} - PUBLIC_MAIL)]
    return [f"{name}: {x}" for x in found]


def walk(p, name):
    if p.name.endswith(".tar.gz"):
        with tarfile.open(p) as t:
            for m in t:
                if m.isfile():
                    yield f"{name}/{m.name}", t.extractfile(m).read(), "runtime" in p.name or "Third-Party" in p.name or bool(VENDORED.search(m.name))
        return
    yield name, p.read_bytes(), p.suffix in (".pt", ".exe", ".dmg")
    if p.suffix in (".exe", ".dmg"):
        tool = shutil.which("7zz") or shutil.which("7z")
        if not tool:
            raise SystemExit("Install 7-Zip (brew install sevenzip) to look inside installers")
        with tempfile.TemporaryDirectory() as w:
            said = subprocess.run([tool, "x", "-y", "-snld", "-bso0", "-bsp0", "-o" + w, str(p)], stderr=subprocess.PIPE, text=True).stderr
            inside = [f for f in sorted(Path(w).rglob("*")) if f.is_file() and not f.is_symlink()]
            if not any("orsted-core" in f.name for f in inside):
                raise SystemExit(f"{p.name} could not be opened by {tool}: {said.strip()[:300]}")
            for f in inside:
                if f.suffix == ".exe":
                    yield f"{name}/{f.relative_to(w)}", f.read_bytes(), True
                else:
                    yield from walk(f, f"{name}/{f.relative_to(w)}")


def main():
    bad, count = [], 0
    if len(sys.argv) > 1:
        paths = [p for a in sys.argv[1:] for p in ([Path(a)] if Path(a).is_file() else sorted(Path(a).rglob("*"))) if p.is_file()]
        items = (i for p in paths for i in walk(p, p.name))
    else:
        names = subprocess.run(["git", "ls-files", "-z"], cwd=ROOT, capture_output=True, check=True).stdout.decode().split("\0")
        items = ((n, (ROOT / n).read_bytes(), bool(VENDORED.search(n))) for n in names if n and (ROOT / n).is_file())
    for name, data, vendored in items:
        count += 1
        bad += look(name, data, vendored)
        if len(sys.argv) == 1:
            bad += repository(name, data, vendored)
    print("\n".join(bad) or f"{count} files, nothing private found")
    return bool(bad)


if __name__ == "__main__":
    sys.exit(main())
