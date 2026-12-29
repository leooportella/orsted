import os
import signal
import subprocess
import sys
import time
from pathlib import Path

from playwright.sync_api import sync_playwright

W = Path(os.environ.get("ORSTED_UI") or Path(__file__).resolve().parent)
video, frames = sys.argv[1], int(sys.argv[2])
env = {k: v for k, v in os.environ.items() if not k.startswith("PYTHON")}
s = subprocess.Popen([env.get("ORSTED_PYTHON") or str(Path.home() / "Library/Application Support/Hosted Cursor/venv/bin/python"), str(W / "serve.py")], env=env, start_new_session=True)
time.sleep(3)
passed = total = 0


def check(name, ok, info: object = ""):
    global passed, total
    total += 1
    passed += bool(ok)
    print("ok   " if ok else "FAIL ", name, "|", info, flush=True)


try:
    with sync_playwright() as p:
        b = p.chromium.launch()
        g = b.new_page(viewport={"width": 560, "height": 640})
        errors = []
        g.on("pageerror", lambda x: errors.append(str(x)))
        lib = (W / "lib.js").read_text()

        def fresh():
            g.goto(f"http://127.0.0.1:4390/?port=4391&n={frames}&path={video}")
            g.evaluate(lib)
            g.evaluate("T.until(()=>__hc.S.st&&__hc.S.st.stage==='ready'&&!__hc.S.busy)")
            g.wait_for_timeout(900)

        state = lambda: g.evaluate("(()=>{const S=__hc.S,q=i=>document.getElementById(i);return {tracked:S.st.tracked,marks:S.st.marks.map(m=>m.frame),cam:!!S.cam,view:S.view,apply:!q('apply').disabled,track:q('track').textContent,use:!q('use').hidden,notice:q('notice').hidden?'':q('noticeText').textContent}})()")
        settle = lambda: (g.evaluate("T.until(()=>!__hc.S.busy)"), g.wait_for_timeout(400))

        def mark(frame):
            g.evaluate(f"__hc.play(false);__hc.go({frame})")
            g.wait_for_timeout(500)
            g.evaluate("(async()=>{await T.mark(.335,.42)})()")
            settle()

        fresh()
        mark(0)
        g.evaluate("(async()=>{await T.track()})()")
        g.evaluate("__hc.play(false)")
        check("a new clip is tracked", state()["cam"], state())

        fresh()
        a = state()
        check("its path comes back when it is opened again", a["tracked"] and a["cam"] and a["apply"], a)
        mark(frames // 2)
        a = state()
        check("a new mark keeps the earlier one", a["marks"] == [0, frames // 2], a)
        check("Apply and Attach wait for the new analysis", not a["cam"] and not a["apply"] and not a["use"], a)
        check("the panel says what to do", "Track" in a["notice"], a["notice"])
        g.evaluate("document.getElementById('apply').click()")
        settle()
        check("Apply shows no internal error", "Cannot read" not in state()["notice"], state()["notice"])
        g.evaluate("(async()=>{await T.track()})()")
        g.evaluate("__hc.play(false)")
        a = state()
        check("Track analyzes it again", a["tracked"] and a["cam"] and a["apply"] and a["marks"] == [0, frames // 2], a)
        g.evaluate("document.getElementById('apply').click()")
        settle()
        check("and Apply writes the keyframes", "keyframes applied" in state()["notice"], state()["notice"])

        fresh()
        g.evaluate("document.getElementById('track').click();document.getElementById('track').click()")
        g.evaluate("(async()=>{await T.until(()=>__hc.S.st.job);await T.until(()=>__hc.S.st.job.state!=='running');await T.w(700)})()")
        g.evaluate("__hc.play(false)")
        a = state()
        check("two quick clicks on Track start one analysis", a["tracked"] and a["cam"] and a["notice"].startswith("Done"), a)

        fresh()
        g.evaluate("document.getElementById('track').click()")
        g.evaluate("T.until(()=>__hc.S.st.job&&__hc.S.st.job.state==='running'&&!document.getElementById('track').disabled)")
        g.evaluate("document.getElementById('track').click()")
        g.evaluate("T.until(()=>__hc.S.st.job.state!=='running')")
        g.wait_for_timeout(900)
        a = state()
        check("a canceled analysis leaves a clean panel", "canceled" in a["notice"] and not a["tracked"] and not a["cam"] and not a["apply"] and a["track"] == "Track", a)

        fresh()
        a = state()
        check("the saved path is still there after a reload", a["tracked"] and a["cam"], a)
        g.evaluate("document.querySelector('#use [data-v=attach]').click()")
        settle()
        g.evaluate("document.querySelector('#kinds [data-v=text]').click()")
        settle()
        g.evaluate("document.getElementById('undo').click()")
        settle()
        a = state()
        check("Undo mark during Attach goes back to a clean panel", a["cam"] == a["tracked"] and "Cannot read" not in a["notice"], a)
        check("no error in the page", not errors, str(errors[:3]))
        b.close()
finally:
    os.killpg(s.pid, signal.SIGTERM)
    subprocess.run("lsof -ti tcp:4390 -ti tcp:4391 | xargs kill", shell=True, stderr=subprocess.DEVNULL)
print(f"{passed}/{total}")
sys.exit(passed != total)
