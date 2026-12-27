import json
import os
import shutil
import subprocess
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import distribution as d
from distribution import ROOT, Store, address, check

PORT = 8397
APP = "Orsted Launcher.app"
TOOL = Path(os.environ.get("TMPDIR", "/tmp")) / "orsted-press"


def kit(work, public):
    out, only = {}, os.environ.get("ORSTED_KIT", "")
    for version, broken in (("0.5.0-rc.1", ""), ("0.5.1-rc.1", ""), ("0.5.2-rc.1", "1")):
        for system, script in (("macos-arm64", "launcher-macos.sh"), ("windows-x64", "launcher-windows.sh")):
            if only and system != only:
                continue
            (work / "dist" / system / "Packages").mkdir(parents=True, exist_ok=True)
            (work / "dist" / system / "Packages/manifest.json").write_text('{"schema": 2, "launcher": [], "tools": []}')
            subprocess.run(["bash", str(ROOT / "build" / script)], check=True, stdout=subprocess.DEVNULL, env={**os.environ, "ORSTED_DIST": str(work / "dist"), "ORSTED_LAUNCHER_VERSION": version, "ORSTED_OFFLINE": "0", "ORSTED_TEST_BROKEN": broken, "ORSTED_TEST_FLAGS": f"-X main.Origin=http://127.0.0.1:{PORT} -X 'main.Keys={public}'"})
            label, kind = ("macOS-arm64", "dmg") if system.startswith("mac") else ("Windows-x64", "exe")
            out[version, system] = work / "dist" / system / f"Orsted-Launcher-{version}-{label}.{kind}"
    return out


def fragment(store, files, version, notes):
    r = {"version": version, "channel": "rc", "date": "2026-12-25", "notes": d.package.text(notes), "packages": {}}
    for (v, system), f in files.items():
        if v == version:
            store.place(f"launcher-v{v}", f.name, f)
            r["packages"][system] = {"file": f.name, "url": address(f"launcher-v{v}", f.name), "sha256": d.package.sha(f), "size": f.stat().st_size, "minimumOS": {"macos-arm64": "14.0", "windows-x64": "10.0.17763"}[system]}
    return {"schema": 2, "launcher": [r], "tools": []}


def until(f, s):
    end = time.time() + s
    while time.time() < end:
        if f():
            return True
        time.sleep(0.2)
    return False


class Mac:
    pattern = "selfupdate-app/Orsted Launcher.app/Contents/MacOS/Orsted Launcher$"

    def __init__(self, work):
        subprocess.run(["swiftc", str(ROOT / "tools/press.swift"), "-o", str(TOOL)], check=True)
        self.work, self.place, self.home = work, work / "selfupdate-app", work / "Home é"
        for x in (self.place, self.home):
            shutil.rmtree(x, ignore_errors=True)
            x.mkdir()
        image = work / "image"
        image.mkdir(exist_ok=True)
        subprocess.run(["hdiutil", "attach", "-quiet", "-nobrowse", "-readonly", "-mountpoint", str(image), str(work / "dist/macos-arm64/Orsted-Launcher-0.5.0-rc.1-macOS-arm64.dmg")], check=True)
        subprocess.run(["ditto", str(image / APP), str(self.place / APP)], check=True)
        subprocess.run(["hdiutil", "detach", "-quiet", str(image)], check=True)
        self.core, self.data = self.place / APP / "Contents/MacOS/orsted-core", self.home / "Library/Application Support/Orsted"

    def alive(self):
        return subprocess.run(["pgrep", "-f", self.pattern], capture_output=True, text=True).stdout.split()

    def launch(self):
        subprocess.run(["open", "-n", str(self.place / APP), "--env", f"HOME={self.home}", "--env", f"CFFIXED_USER_HOME={self.home}"], check=True)

    def end(self):
        for p in self.alive():
            subprocess.run(["kill", p])

    def press(self, pid, name):
        return subprocess.run([str(TOOL), pid, name], capture_output=True, text=True).stdout

    def whole(self):
        return subprocess.run(["codesign", "--verify", "--strict", "--deep", str(self.place / APP)]).returncode == 0 and [x.name for x in self.place.iterdir()] == [APP]


class Windows:
    def __init__(self, work):
        self.app, self.data = Path(os.environ["LOCALAPPDATA"]) / "Programs/Orsted Launcher", Path(os.environ["LOCALAPPDATA"]) / "Orsted"
        shutil.rmtree(self.data, ignore_errors=True)
        subprocess.run([str(work / "dist/windows-x64/Orsted-Launcher-0.5.0-rc.1-Windows-x64.exe"), "/S"], check=True)
        self.core = self.app / "orsted-core.exe"

    def alive(self):
        out = subprocess.run(["tasklist", "/FI", "IMAGENAME eq Orsted Launcher.exe", "/FO", "CSV", "/NH"], capture_output=True, text=True).stdout
        return [l.split('","')[1] for l in out.splitlines() if l.startswith('"Orsted')]

    def launch(self):
        subprocess.Popen([str(self.app / "Orsted Launcher.exe")])

    def end(self):
        subprocess.run(["taskkill", "/F", "/IM", "Orsted Launcher.exe"], capture_output=True)
        subprocess.run(["taskkill", "/F", "/IM", "orsted-core.exe"], capture_output=True)

    def press(self, pid, name):
        script = f"""
        Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
        $A = [Windows.Automation.AutomationElement]
        $w = $A::RootElement.FindFirst('Children', (New-Object Windows.Automation.PropertyCondition($A::ProcessIdProperty, {pid})))
        if (-not $w) {{ 'no window'; exit }}
        $b = $w.FindFirst('Descendants', (New-Object Windows.Automation.PropertyCondition($A::NameProperty, '{name}')))
        if (-not $b) {{ 'absent: ' + (($w.FindAll('Descendants', [Windows.Automation.Condition]::TrueCondition) | % {{ $_.Current.Name }} | ? {{ $_ }}) -join ' | '); exit }}
        $b.GetCurrentPattern([Windows.Automation.InvokePattern]::Pattern).Invoke(); 'pressed'"""
        return subprocess.run(["powershell", "-NoProfile", "-Command", script], capture_output=True, text=True).stdout.strip()

    def whole(self):
        import winreg
        with winreg.OpenKey(winreg.HKEY_CURRENT_USER, r"Software\Microsoft\Windows\CurrentVersion\Uninstall\OrstedLauncher") as k:
            shown = winreg.QueryValueEx(k, "DisplayVersion")[0]
        now = subprocess.run([str(self.core), "version"], capture_output=True, text=True).stdout.strip()
        names = {"Orsted Launcher.exe", "Orsted Launcher.exe.config", "orsted-core.exe", "Uninstall.exe", "Packages", "LICENSE", "THIRD_PARTY_NOTICES.md"}
        return shown == now and {x.name for x in self.app.iterdir()} == names and (self.app / "Packages/manifest.json").exists()


def main():
    work = Path(sys.argv[1]).resolve()
    if len(sys.argv) > 2 and sys.argv[2] == "kit":
        shutil.rmtree(work, ignore_errors=True)
        work.mkdir(parents=True)
        public = d.keys(work)
        files = kit(work, public)
        store = Store(work / "github")
        for v, n in (("0.5.0-rc.1", ["First."]), ("0.5.1-rc.1", ["Opens faster.", "Shows more in the list of versions."])):
            store.publish(fragment(store, files, v, n))
        shutil.copy(store.catalog, work / "catalog-1.json")
        store.publish(fragment(store, files, "0.5.2-rc.1", ["This one does not open, on purpose."]))
        shutil.copy(store.catalog, work / "catalog-2.json")
        return 0
    store = Store(work / "github", PORT)
    shutil.copy(work / "catalog-1.json", store.catalog)
    x = (Windows if d.WINDOWS else Mac)(work)
    data = x.data
    data.mkdir(parents=True, exist_ok=True)
    (data / "launcher.json").write_text(json.dumps({"autoCheck": True, "keepData": False, "prereleases": True, "pins": {"tracker": "1.0.0"}}))
    version = lambda: subprocess.run([str(x.core), "version"], capture_output=True, text=True).stdout.strip() if x.core.exists() else ""
    log = lambda: (data / "launcher.log").read_text(encoding="utf-8") if (data / "launcher.log").exists() else ""
    plan, saved = data / "launcher.noindex/handover.json", data / "release-manifest.json"

    def state():
        try:
            return json.loads(plan.read_text(encoding="utf-8"))["state"]
        except (OSError, ValueError):
            return ""

    def press(name, seconds=40):
        said = []

        def tried():
            p = x.alive()
            said[:] = [x.press(p[0], name) if p else "not running"]
            return said[0].startswith("pressed")

        return until(tried, seconds) or print(said[0][:700])

    def close():
        x.end()
        until(lambda: not x.alive(), 15)

    def launch():
        x.launch()
        until(x.alive, 20)

    print("== H. The Launcher updates itself")
    launch()
    check("starts as 0.5.0-rc.1", until(saved.exists, 30) and version() == "0.5.0-rc.1", version())
    first, t = x.alive(), time.time()
    check("Update is pressed", press("Update Orsted Launcher"))
    check("is replaced and opens again", until(lambda: state() == "done", 150), [state(), log()[-900:], plan.read_text() if plan.exists() else ""])
    print(f"time  update and restart: {time.time() - t:.1f} s")
    check("as the new version", version() == "0.5.1-rc.1" and x.alive() and x.alive() != first, [version(), x.alive(), first])
    check("whole, in the same place, and only once", x.whole())
    s = json.loads((data / "launcher.json").read_text())
    check("with the same settings", s["prereleases"] and not s["keepData"] and s["pins"] == {"tracker": "1.0.0"}, s)
    close()
    launch()
    check("the next start removes what is left", until(lambda: not (data / "launcher.noindex").exists(), 20), list((data / "launcher.noindex").glob("*")))
    close()

    print("== H. A new version that does not open")
    shutil.copy(work / "catalog-2.json", store.catalog)
    s = json.loads((data / "launcher.json").read_text())
    s["checkedAt"] = 0
    (data / "launcher.json").write_text(json.dumps(s))
    launch()
    until(lambda: "0.5.2-rc.1" in saved.read_text(encoding="utf-8"), 30)
    time.sleep(1)
    check("Update is pressed", press("Update Orsted Launcher"))
    check("the old version comes back by itself", until(lambda: ("restored" in log() or "failed" in log()) and not plan.exists() and x.alive(), 220) and version() == "0.5.1-rc.1", [version(), state(), log()[-900:]])
    check("whole, in the same place, and only once", x.whole())
    close()

    print("== H. A changed file")
    f = next(p for p in (store.folder / "releases/launcher-v0.5.2-rc.1").iterdir() if p.suffix == (".exe" if d.WINDOWS else ".dmg"))
    b = f.read_bytes()
    f.unlink()
    f.write_bytes(b[:5000] + bytes([b[5000] ^ 1]) + b[5001:])
    launch()
    check("Update is pressed", press("Update Orsted Launcher"))
    check("is refused, and the Launcher stays open", until(lambda: "integrity" in log(), 60) and version() == "0.5.1-rc.1" and x.alive() and not plan.exists(), log()[-500:])
    f.write_bytes(b)
    close()
    print(f"{d.passed}/{d.total}")
    return d.passed != d.total


if __name__ == "__main__":
    sys.exit(main())
