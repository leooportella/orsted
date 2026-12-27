import argparse
import base64
import copy
import json
import os
import re
import subprocess
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
FILE = "release/release-manifest.json"
SCHEMA = 2


class Moved(Exception):
    pass


def stop(m):
    raise SystemExit(m)


def newer(a, b):
    def key(v):
        n, _, p = v.partition("-")
        return [int(x) for x in n.split(".")] + [0] * (4 - n.count(".")), not p, [(0, int(x), "") if x.isdigit() else (1, 0, x) for x in p.split(".")] if p else []
    return key(a) > key(b)


def empty():
    return {"schema": SCHEMA, "serial": 0, "launcher": [], "tools": []}


def text(m):
    m = {k: v for k, v in m.items() if k != "signature"}
    return json.dumps({"schema": m.pop("schema"), **m}, indent=1, ensure_ascii=False) + "\n"


def public_keys():
    return re.search(r'^var Keys = "([^"]*)"', (ROOT / "packages/launcher/core/signing.go").read_text(), re.M)[1]


def sign(data, kind="release-"):
    keys = os.environ.get("ORSTED_PUBLIC_KEYS") or public_keys()
    key = os.environ.get("ORSTED_KEY_ID") or next((k.split(":")[0] for k in keys.split() if k.startswith(kind)), "") or stop(f"There is no {kind} key in signing.go")
    env, saved = {**os.environ, "ORSTED_PUBLIC_KEYS": keys}, Path.home() / ".orsted-keys" / f"{key}.key"
    if not env.get("ORSTED_SIGNING_KEY") and saved.exists():
        env["ORSTED_SIGNING_KEY"] = saved.read_text()
    r = subprocess.run(["go", "run", "./sign", "sign", key], cwd=ROOT / "packages/launcher/core", input=data.encode(), capture_output=True, env=env)
    if r.returncode:
        stop("The catalog could not be signed: " + r.stderr.decode().strip())
    return r.stdout.decode()


def person():
    if os.environ.get("GITHUB_ACTIONS"):
        return {}
    who = {k: subprocess.run(["git", "config", f"user.{k}"], cwd=ROOT, capture_output=True, text=True).stdout.strip() for k in ("name", "email")}
    if not who["name"] or not who["email"].endswith("@users.noreply.github.com"):
        stop("Set user.name and the noreply address of GitHub as user.email in this repository. The catalog is public.")
    return {"author": who, "committer": who}


class GitHub:
    def __init__(self, repository, branch):
        self.repository, self.branch, self.path = repository, branch, f"repos/{repository}/contents/{FILE}"

    def api(self, *a, data=None):
        r = subprocess.run(["gh", "api", *a], input=json.dumps(data) if data is not None else None, capture_output=True, text=True)
        return r.returncode, r.stdout, r.stderr + (r.stdout if r.returncode else "")

    def read(self):
        code, out, err = self.api(f"{self.path}?ref={self.branch}")
        if code:
            if "404" in err:
                return empty(), None
            stop("The catalog could not be read: " + err.strip()[:300])
        sha = json.loads(out)["sha"]
        code, raw, err = self.api(f"repos/{self.repository}/git/blobs/{sha}")
        if code:
            stop("The catalog could not be read: " + err.strip()[:300])
        return json.loads(base64.b64decode(json.loads(raw)["content"])), sha

    def write(self, data, sha, message):
        body = {"message": message, "branch": self.branch, "content": base64.b64encode(data.encode()).decode(), **({"sha": sha} if sha else {}), **person()}
        code, out, err = self.api("-X", "PUT", self.path, "--input", "-", data=body)
        if code:
            if any(x in err for x in ("409", "does not match", "wasn't supplied", "is at", "but expected")):
                raise Moved
            stop("The catalog could not be written: " + err.strip()[:400])


class Folder:
    def __init__(self, path):
        self.path = Path(path)

    def read(self):
        if not self.path.exists():
            return empty(), None
        data = self.path.read_bytes()
        return json.loads(data), data

    def write(self, data, sha, message):
        lock = self.path.with_suffix(".lock")
        self.path.parent.mkdir(parents=True, exist_ok=True)
        try:
            os.close(os.open(lock, os.O_CREAT | os.O_EXCL))
        except FileExistsError:
            raise Moved from None
        try:
            if (self.path.read_bytes() if self.path.exists() else None) != sha:
                raise Moved
            t = self.path.with_suffix(".tmp")
            t.write_text(data, encoding="utf-8", newline="\n")
            os.replace(t, self.path)
        finally:
            lock.unlink()


def add_release(releases, new, name):
    old = next((r for r in releases if r["version"] == new["version"]), None)
    if old is None:
        at = next((i for i, r in enumerate(releases) if newer(new["version"], r["version"])), len(releases))
        releases.insert(at, copy.deepcopy(new))
        return True
    if old["packages"] != new["packages"]:
        stop(f"{name} {new['version']} is already published with other files. Give this build a new version.")
    return False


def merge(m, new):
    m, changed = copy.deepcopy(m), []
    for t in new["tools"]:
        now = next((x for x in m["tools"] if x["id"] == t["id"]), None)
        if now is None:
            if any(x["extensionId"] == t["extensionId"] for x in m["tools"]):
                stop(f"{t['id']} uses the extension of another tool")
            now = {**{k: v for k, v in t.items() if k != "releases"}, "releases": []}
            m["tools"].append(now)
        if now["extensionId"] != t["extensionId"]:
            stop(f"{t['id']} cannot change its extension identifier")
        for r in t["releases"]:
            if add_release(now["releases"], r, t["name"]):
                changed.append(f"{t['name']} {r['version']}")
                if now["releases"][0]["version"] == r["version"]:
                    kept = now["releases"]
                    now.clear()
                    now.update({**{k: v for k, v in t.items() if k != "releases"}, "releases": kept})
    for r in new["launcher"]:
        if add_release(m["launcher"], r, "Orsted Launcher"):
            changed.append(f"Orsted Launcher {r['version']}")
    return m, changed


def change(place, edit, kind="release-", tries=12):
    for n in range(tries):
        m, sha = place.read()
        if m.get("schema") != SCHEMA:
            stop("The catalog has another schema")
        out, what = edit(m)
        if not what:
            print("The catalog already has this.")
            return out
        out["serial"] = max(int(m.get("serial", 0)) + 1, int(time.time()) // 60)
        try:
            place.write(sign(text(out), kind), sha, "Catalog: " + ", ".join(what))
        except Moved:
            print(f"The catalog changed meanwhile, trying again ({n + 1})", file=sys.stderr)
            time.sleep(min(8, 0.4 * 2 ** n) * (0.5 + os.urandom(1)[0] / 255))
            continue
        now, _ = place.read()
        for x in what:
            print("catalog:", x)
        print("serial:", now["serial"])
        return now
    stop("The catalog keeps changing. Nothing was written. Run this again.")


def pick(m, product, version):
    l = m["launcher"] if product == "launcher" else next((t["releases"] for t in m["tools"] if t["id"] == product), None)
    r = next((r for r in l or [] if r["version"] == version), None)
    if r is None:
        stop(f"{product} {version} is not in the catalog")
    return r


def main():
    a = argparse.ArgumentParser(description="Changes the official list of versions. Each change is signed, and is repeated if someone else changed the list meanwhile.")
    a.add_argument("--branch", default="main")
    a.add_argument("--file", help="use a local file, for tests")
    s = a.add_subparsers(dest="do", required=True)
    s.add_parser("show")
    x = s.add_parser("add", help="add the versions of a build")
    x.add_argument("fragment")
    x = s.add_parser("withdraw", help="stop offering a version, with a reason that people read")
    x.add_argument("product")
    x.add_argument("version")
    x.add_argument("reason")
    x = s.add_parser("restore", help="offer a withdrawn version again")
    x.add_argument("product")
    x.add_argument("version")
    x = s.add_parser("retire", help="stop offering a tool to people who do not have it")
    x.add_argument("tool")
    x = s.add_parser("retire-key", help="make every Launcher refuse a signing key. Needs the recovery key")
    x.add_argument("key")
    s.add_parser("resign", help="sign the same list with the recovery key, so that Launchers without the new release key accept it")
    a = a.parse_args()
    repository = json.loads((ROOT / "release/versions.json").read_text())["repository"]
    place = Folder(a.file) if a.file else GitHub(repository, a.branch)
    if a.do == "show":
        m, _ = place.read()
        for t in m["tools"]:
            print(t["id"] + ":", ", ".join(r["version"] + (" (withdrawn)" if r.get("withdrawn") else "") for r in t["releases"]))
        print("launcher:", ", ".join(r["version"] + (" (withdrawn)" if r.get("withdrawn") else "") for r in m["launcher"]))
        print("serial:", m.get("serial", 0))
        return

    def edit(m):
        if a.do == "add":
            return merge(m, json.loads(Path(a.fragment).read_text()))
        if a.do == "resign":
            return m, ["signed with the recovery key"]
        if a.do == "retire-key":
            if a.key in m.get("retireKeys", []):
                return m, []
            return {**m, "retireKeys": [*m.get("retireKeys", []), a.key]}, ["key " + a.key + " retired"]
        if a.do == "retire":
            t = next((t for t in m["tools"] if t["id"] == a.tool), None) or stop(a.tool + " is not in the catalog")
            if t.get("retired"):
                return m, []
            t["retired"] = True
            return m, [t["name"] + " retired"]
        r = pick(m, a.product, a.version)
        if a.do == "withdraw":
            reason = a.reason.strip()
            if not 10 <= len(reason) <= 300 or not reason.endswith("."):
                stop("Write the reason as a short sentence")
            if r.get("withdrawn") == reason:
                return m, []
            r["withdrawn"] = reason
            return m, [f"{a.product} {a.version} withdrawn"]
        if not r.pop("withdrawn", None):
            return m, []
        return m, [f"{a.product} {a.version} restored"]

    change(place, edit, "recovery-" if a.do in ("retire-key", "resign") else "release-")


if __name__ == "__main__":
    main()
