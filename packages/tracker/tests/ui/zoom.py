import json
import math
import os
import sys
import time
from pathlib import Path

from playwright.sync_api import sync_playwright

HERE, MEDIA = Path(__file__).resolve().parent, Path(sys.argv[1])
SHOTS = Path(sys.argv[2]) if len(sys.argv) > 2 else None
SIZES = {"portrait": (1080, 1920), "landscape": (1920, 1080), "square": (1080, 1080), "large": (3840, 2160)}
ONLY = os.environ.get("ONLY")
good = total = 0


def target(name, i):
    w, h = SIZES[name]
    k = max(1, w // 1920)
    return w * 0.55 + 1.5 * k * i, h * 0.72 + 9 * k * math.sin(i / 14)


def check(name, ok, info=""):
    global good, total
    total += 1
    good += bool(ok)
    print("ok   " if ok else "FAIL ", name, info, flush=True)


class Panel:
    def __init__(self, browser, name, width, height, density):
        self.name, (self.w, self.h) = name, SIZES[name]
        self.c = browser.new_context(viewport=dict(width=width, height=height), device_scale_factor=density)
        self.p = self.c.new_page()
        self.marks, self.full, self.calls, self.errors = [], [], [], []
        self.p.on("request", self.seen)
        self.p.on("pageerror", lambda e: self.errors.append(str(e)))
        self.p.goto(f"http://127.0.0.1:4390/?port=4391&path={MEDIA / (name + '.mp4')}&w={self.w}&h={self.h}")
        self.p.mouse.click(5, 5)
        self.wait("window.__hc&&__hc.S.st&&__hc.S.st.stage==='ready'&&!!__hc.S.sig")
        self.js("__hc.prefs.smooth=35")

    def seen(self, r):
        path = r.url.split("4391/")[-1] if "4391/" in r.url else ""
        if path == "mark" and r.method == "POST":
            self.marks.append(json.loads(r.post_data))
        if path.startswith("frame") and "full=1" in path:
            self.full.append(path)
        if r.method == "POST" and path:
            self.calls.append(path)

    def js(self, s):
        return self.p.evaluate(s)

    def wait(self, s, ms=120000):
        self.p.wait_for_function(s, timeout=ms)

    def still(self):
        last = None
        while (now := self.js("JSON.stringify(__hc.Zoom.at())")) != last:
            last = now
            time.sleep(0.12)
        return json.loads(now)

    def screen(self, x, y):
        return self.js(f"(()=>{{const b=__hc.box(),c=document.getElementById('canvas'),r=c.getBoundingClientRect();return[r.left+(b.x+{x}*b.k)*r.width/c.width,r.top+(b.y+{y}*b.k)*r.height/c.height,b.k*r.width/c.width]}})()")

    def place(self, zoom, frame):
        self.p.keyboard.press("Escape")
        self.js(f"__hc.go({frame},false)")
        self.p.click("#zoomFit") if not self.p.is_disabled("#zoomFit") else None
        self.still()
        x, y = target(self.name, frame)
        for _ in range(60):
            now = self.still()["zoom"]
            if now >= zoom * 0.999:
                break
            sx, sy, _ = self.screen(x, y)
            self.p.mouse.move(round(sx), round(sy))
            self.p.mouse.wheel(0, -max(2, min(240, math.log(zoom / now) / 0.0022)))
            time.sleep(0.05)
        return x, y

    def color(self, sx, sy):
        return self.js(f"(()=>{{const c=document.getElementById('canvas'),r=c.getBoundingClientRect(),d=c.getContext('2d').getImageData(Math.round(({sx}-r.left)*c.width/r.width),Math.round(({sy}-r.top)*c.height/r.height),1,1).data;return[d[0],d[1],d[2]]}})()")

    def reset(self):
        self.p.click("#newTarget") if not self.p.is_disabled("#newTarget") else None
        self.wait("!__hc.S.st.marks.length&&!__hc.S.busy")

    def settled(self, n):
        t = time.time()
        while len(self.marks) < n and time.time() - t < 5:
            self.p.wait_for_timeout(50)
        self.wait("!__hc.S.busy&&!__hc.S.pending")

    def shot(self, name):
        if SHOTS:
            SHOTS.mkdir(parents=True, exist_ok=True)
            self.p.screenshot(path=str(SHOTS / f"{self.name}-{name}.png"))

    def track(self):
        self.p.click("#track")
        self.wait("__hc.S.st.job&&__hc.S.st.job.state==='running'", 10000)
        self.wait("__hc.S.st.job.state!=='running'&&!!__hc.S.cam")
        self.js("__hc.play(false)")
        return self.js("({keys:__hc.S.cam.keys.map(k=>[k.frame,k.x,k.y]),status:__hc.S.cam.status,track:__hc.S.cam.track})")


def accuracy(q):
    name, F = f"{q.name}: ", 70
    outlines = {}
    q.shot("fit")
    for z in (1, 2, 4, 8, 16, 32):
        q.reset()
        x, y = q.place(z, F)
        if z > 1:
            q.wait(f"!!__hc.Detail.at({F})||__hc.box().w*__hc.box().k<=Math.min(1280,__hc.S.info.width)*1.05", 20000)
            time.sleep(0.2)
        sx, sy, k = q.screen(x, y)
        n, seen = len(q.marks), q.color(round(sx), round(sy))
        q.p.mouse.click(round(sx), round(sy))
        q.settled(n + 1)
        m = q.marks[-1]
        off = max(abs(m["x"] * q.w - x), abs(m["y"] * q.h - y))
        check(name + f"{z * 100}%: a click gives the pixel under the cursor", len(q.marks) == n + 1 and off <= 0.51 / k + 1e-6 and m["frame"] == F and not m.get("box"), f"off by {off:.3f} px of the source, one screen point is {1 / k:.3f} px")
        if k > 1:
            check(name + f"{z * 100}%: and the picture has the target there", seen[2] > 170 and seen[0] < 130, str(seen))
        c = q.js("(()=>{const m=__hc.S.st.marks[0];return m&&m.contours&&(m.contours[1]||m.contours[0])})()")
        if c and len(c) > 2:
            outlines[z] = [min(p[0] for p in c) * q.w, min(p[1] for p in c) * q.h, max(p[0] for p in c) * q.w, max(p[1] for p in c) * q.h]
        if z in (4, 16):
            q.shot(f"{z * 100}")
    a = outlines.get(16)
    print("      outlines", {z: [round(v, 1) for v in b] for z, b in outlines.items()})
    x, y = target(q.name, F)
    check(name + "the outline surrounds the small object", a and a[0] - 4 <= x <= a[2] + 4 and a[1] - 4 <= y <= a[3] + 4 and a[2] - a[0] < 60 * max(1, q.w // 1920))
    for z in (2, 8, 16):
        q.reset()
        x, y = q.place(z, F)
        u = max(1, q.w // 1920)
        room = q.js("(()=>{const b=__hc.box(),c=document.getElementById('canvas');return[c.width/b.k,c.height/b.k]})()")
        l, t, r_, e = [min(v, limit * 0.4) for v, limit in ((18 * u, room[0]), (74 * u, room[1]), (18 * u, room[0]), (50 * u, room[1]))]
        a, b = q.screen(x - l, y - t), q.screen(x + r_, y + e)
        n = len(q.marks)
        q.p.mouse.move(round(a[0]), round(a[1]))
        q.p.mouse.down()
        q.p.mouse.move(round((a[0] + b[0]) / 2), round((a[1] + b[1]) / 2))
        q.p.mouse.move(round(b[0]), round(b[1]))
        q.p.mouse.up()
        q.settled(n + 1)
        m = q.marks[-1].get("box") or [0, 0, 0, 0]
        off = max(abs(p - r) for p, r in zip([m[0] * q.w, m[1] * q.h, m[2] * q.w, m[3] * q.h], [x - l, y - t, x + r_, y + e]))
        if (b[0] - a[0]) ** 2 + (b[1] - a[1]) ** 2 > 81:
            check(name + f"{z * 100}%: a box has the corners that were drawn", len(q.marks) == n + 1 and off <= 0.51 / a[2] + 1e-6, f"off by {off:.3f} px")


def tracking(q):
    name, F = f"{q.name}: ", 70
    got = {}
    for z in (1, 16):
        q.reset()
        x, y = q.place(z, F)
        sx, sy, _ = q.screen(x, y)
        n = len(q.marks)
        q.p.mouse.click(round(sx), round(sy))
        q.settled(n + 1)
        got[z] = (q.marks[-1], q.track())
        lo = [math.hypot(p[0] * q.w - target(q.name, i)[0], p[1] * q.h - target(q.name, i)[1]) for i, p in enumerate(got[z][1]["track"])]
        print(f"      {z * 100}%: distance from the real target, median {sorted(lo)[len(lo) // 2]:.2f} px, worst {max(lo):.2f} px, lost {got[z][1]['status'].count(2)}")
    q.shot("tracked")
    body = got[16][0]
    q.reset()
    q.p.click("#zoomFit") if not q.p.is_disabled("#zoomFit") else None
    q.still()
    q.js(f"(async()=>{{__hc.S.st=await Engine.call('mark',{{sid:__hc.S.sid,frame:{body['frame']},x:{body['x']!r},y:{body['y']!r},box:null}});}})()")
    q.wait("__hc.S.st.marks.length===1&&!document.getElementById('track').disabled")
    same = q.track()
    far = max(math.hypot((a[1] - b[1]) * q.w, (a[2] - b[2]) * q.h) for a, b in zip(same["keys"], got[16][1]["keys"]))
    check(name + "the same point gives the same keyframes with 1600% and with Fit", len(same["keys"]) == len(got[16][1]["keys"]) and far < 1e-6 and same["status"] == got[16][1]["status"], f"{len(same['keys'])} keyframes, {far:.2e} px")
    a, b = got[1][1]["track"], got[16][1]["track"]
    far = max(math.hypot((p[0] - r[0]) * q.w, (p[1] - r[1]) * q.h) for p, r in zip(a, b))
    print(f"      clicking at Fit or at 1600%, whole path: up to {far:.2f} px apart")
    keys = q.js("JSON.stringify(__hc.S.cam)")
    n = len(q.calls)
    q.p.click('#view [data-v="framed"]')
    box = q.p.locator("#canvas").bounding_box()
    q.p.mouse.move(box["x"] + box["width"] / 3, box["y"] + box["height"] / 3)
    for _ in range(12):
        q.p.mouse.wheel(0, -100)
    q.still()
    q.shot("framed")
    q.p.keyboard.down(" ")
    q.p.mouse.down()
    q.p.mouse.move(box["x"] + 20, box["y"] + 30, steps=10)
    q.p.mouse.up()
    q.p.keyboard.up(" ")
    check(name + "moving around the framed view changes nothing in the path", q.js("JSON.stringify(__hc.S.cam)") == keys and not [c for c in q.calls[n:] if c in ("mark", "camera", "track", "range")], str(sorted(set(q.calls[n:]))))


def navigation(q):
    name, F = f"{q.name}: ", 40
    q.reset()
    q.place(8, F)
    box = q.p.locator("#canvas").bounding_box()
    cx, cy = box["x"] + box["width"] / 2, box["y"] + box["height"] / 2
    n, calls = len(q.marks), len(q.calls)
    for how in ("space", "middle"):
        a = q.screen(500, 700)
        if how == "space":
            q.p.keyboard.down(" ")
        q.p.mouse.move(cx, cy)
        q.p.mouse.down(button="left" if how == "space" else "middle")
        q.p.mouse.move(cx + 31, cy - 22, steps=6)
        cursor = q.js("getComputedStyle(document.getElementById('canvas')).cursor")
        q.p.mouse.up(button="left" if how == "space" else "middle")
        if how == "space":
            q.p.keyboard.up(" ")
        q.p.wait_for_timeout(80)
        b = q.screen(500, 700)
        check(name + f"{how} and drag moves the picture with the hand", abs(b[0] - a[0] - 31) < 0.01 and abs(b[1] - a[1] + 22) < 0.01 and cursor == "grabbing", f"{b[0] - a[0]:.2f}, {b[1] - a[1]:.2f}")
    q.p.mouse.move(cx + 5, cy)
    check(name + "and marks nothing, asks nothing from the engine and does not play", len(q.marks) == n and not q.js("!!__hc.S.drag||__hc.S.playing||__hc.S.st.marks.length") and not [c for c in q.calls[calls:] if c != "status"], str(sorted(set(q.calls[calls:]))))
    q.p.keyboard.down(" ")
    q.p.mouse.down()
    q.p.keyboard.up(" ")
    q.p.mouse.move(cx + 40, cy + 40, steps=4)
    q.p.mouse.up()
    check(name + "letting Space go before the button still marks nothing", len(q.marks) == n and not q.js("!!__hc.S.drag||__hc.S.playing"))
    q.p.mouse.move(cx, cy)
    a = q.still()
    q.p.mouse.down()
    q.p.mouse.move(cx + 25, cy + 9, steps=3)
    q.p.keyboard.down(" ")
    q.p.mouse.move(cx + 45, cy + 19, steps=3)
    q.p.mouse.up()
    q.p.keyboard.up(" ")
    q.p.wait_for_timeout(100)
    check(name + "Space right after the button turns the selection into movement", len(q.marks) == n and q.still() != a and not q.js("!!__hc.S.drag||__hc.S.playing"))
    q.p.keyboard.press(" ")
    check(name + "a tap on Space plays", q.js("__hc.S.playing"))
    before = len(q.full)
    q.p.wait_for_timeout(600)
    playing = len(q.full) - before
    q.p.keyboard.press(" ")
    check(name + "and stops, without reading original frames meanwhile", not q.js("__hc.S.playing") and playing == 0)
    v = q.still()
    q.js("__hc.go(30,false)")
    q.p.wait_for_timeout(900)
    before = len(q.full)
    for _ in range(12):
        q.p.keyboard.press("ArrowRight")
    q.p.wait_for_timeout(1200)
    check(name + "changing frames keeps the zoom and the place", q.still() == v and q.js("__hc.S.frame") == 42)
    check(name + "and reads the original only where it stopped", 1 <= len(q.full) - before <= 2 and q.js("!!__hc.Detail.at(42)&&__hc.Detail.at(42).width===__hc.S.info.width"), f"{len(q.full) - before} reads for 12 frames")
    wide = q.p.viewport_size
    for w, h in ((300, 420), (900, 500), (wide["width"], wide["height"])):
        q.p.set_viewport_size(dict(width=w, height=h))
        q.p.wait_for_timeout(200)
        q.reset()
        x, y = q.place(6, F)
        sx, sy, k = q.screen(x, y)
        n = len(q.marks)
        q.p.mouse.click(round(sx), round(sy))
        q.settled(n + 1)
        m = q.marks[-1]
        off = max(abs(m["x"] * q.w - x), abs(m["y"] * q.h - y))
        check(name + f"panel of {w}x{h}: the click is right and nothing overflows", len(q.marks) == n + 1 and off <= 0.51 / k + 1e-6 and q.js("document.documentElement.scrollWidth<=innerWidth"), f"off by {off:.3f} px")
        q.shot(f"panel-{w}")
    q.reset()
    q.place(4, F)
    q.p.dblclick("#zoomValue")
    check(name + "double-click on the percentage fits", q.still()["zoom"] == 1 and q.p.inner_text("#zoomValue") == "100%" and q.p.is_hidden("#zoomMenu"))
    q.p.click("#zoomValue")
    q.shot("menu")
    q.p.click('#zoomMenu [data-z="16"]')
    check(name + "the list goes to 1600%", abs(q.still()["zoom"] - 16) < 1e-9 and q.p.inner_text("#zoomValue") == "1600%" and q.p.is_hidden("#zoomMenu"))
    q.p.mouse.move(cx, cy)
    q.p.keyboard.down("Control")
    z = q.still()["zoom"]
    q.p.mouse.wheel(0, 12)
    q.p.keyboard.up("Control")
    check(name + "a pinch zooms and the page itself does not", q.still()["zoom"] < z * 0.95 and q.js("visualViewport.scale") == 1)
    q.p.click("#zoomFit")
    check(name + "Fit goes back to the whole frame", q.still() == dict(zoom=1, x=0.5, y=0.5) and q.p.is_disabled("#zoomFit"))


def speed(q):
    check(q.name + ": no original frame is read at Fit", not q.full)
    q.js("__hc.go(40,false)")
    ms = q.js("""(async()=>{const t=[];__hc.Zoom.to(10,null,true);await new Promise(q=>setTimeout(q,1500));
      for(let i=0;i<200;i++){__hc.Zoom.to(10+i%30,[300+i,300],true);const a=performance.now();__hc.view();t.push(performance.now()-a);if(i%10===0)await new Promise(requestAnimationFrame)}t.sort((a,b)=>a-b);return[t[100],t[190]]})()""")
    q.js("__hc.Zoom.to(1,null,true)")
    check(f"{q.name}: drawing while zooming is light for the panel", ms[0] < 4, "median %.2f ms, 95%% %.2f ms" % tuple(ms))


def attaching(q):
    name = f"{q.name}: "
    q.js("__hc.go(70,false)")
    q.p.click('#use [data-v="attach"]')
    q.p.click('#kinds [data-v="text"]')
    q.wait("__hc.attach.A.kind==='text'&&!!__hc.attach.A.text&&!!__hc.attach.A.path")
    q.p.wait_for_timeout(500)
    for z in (1, 5):
        q.js(f"(()=>{{const b=__hc.box(),t=__hc.attach.A.text,p=__hc.attach.point(70);__hc.Zoom.to(1,null,true);const c=document.getElementById('canvas'),B=__hc.box();__hc.Zoom.to({z},[B.x+(p[0]+t.dx)*B.k,B.y+(p[1]+t.dy)*B.k],true)}})()")
        q.still()
        a = q.js("(()=>{const t=__hc.attach.A.text,p=__hc.attach.point(70);return[p[0]+t.dx,p[1]+t.dy,t.dx,t.dy]})()")
        sx, sy, k = q.screen(a[0], a[1])
        q.p.mouse.move(round(sx), round(sy))
        q.p.mouse.down()
        q.p.keyboard.down("Shift")
        q.p.mouse.move(round(sx) + 18, round(sy) + 24, steps=5)
        q.p.mouse.up()
        q.p.keyboard.up("Shift")
        b = q.js("[__hc.attach.A.text.dx,__hc.attach.A.text.dy]")
        check(name + f"{z * 100}%: an attached text follows the hand", abs(b[0] - a[2] - 18 / k) < 0.01 / k + 1e-6 and abs(b[1] - a[3] - 24 / k) < 0.01 / k + 1e-6, f"moved {b[0] - a[2]:.2f}, {b[1] - a[3]:.2f} px of the sequence")
        q.shot(f"attach-{z}")


with sync_playwright() as pw:
    browser = pw.chromium.launch(args=["--use-angle=metal", "--enable-gpu", "--ignore-gpu-blocklist"] if sys.platform == "darwin" else [])
    for name, width, height, density in (("portrait", 420, 760, 2), ("landscape", 660, 560, 1), ("square", 500, 700, 1.5), ("large", 900, 800, 2)):
        if ONLY and name not in ONLY.split(","):
            continue
        print(f"== {name}, panel {width}x{height}, density {density}")
        q = Panel(browser, name, width, height, density)
        speed(q)
        accuracy(q)
        navigation(q)
        if name in ("portrait", "large"):
            tracking(q)
        if name == "portrait":
            attaching(q)
        check(name + ": no errors in the panel", not q.errors, str(q.errors[:3]))
        q.js("Engine.call('close',{sid:__hc.S.sid})")
        q.c.close()
    browser.close()
print(f"{good}/{total}")
sys.exit(good != total)
