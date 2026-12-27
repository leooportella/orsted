import argparse
import contextlib
import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
import threading
import time
import uuid

from . import VERSION, choose, history, links, storage, system, update
from .errors import Problem, classify, problem

DEFAULTS = {"mode": "video", "format": "mp4", "quality": 1080, "sound": True, "steady": True, "convert": True, "audioFormat": "wav", "rate": 48000, "depth": 16, "bitrate": 320, "trim": None}
ALLOWED = {"mode": ("video", "audio"), "format": ("mp4", "prores", "original"), "quality": ("best", 2160, 1440, 1080, 720, 480), "sound": (True, False), "steady": (True, False), "convert": (True, False), "audioFormat": ("wav", "mp3", "m4a", "original"), "rate": (48000, 44100), "depth": (16, 24), "bitrate": (320, 256, 192)}
FRESH = 1200


def options(raw):
    o = dict(DEFAULTS)
    for k, v in (raw or {}).items():
        if k in ALLOWED and v in ALLOWED[k]:
            o[k] = v
    t = (raw or {}).get("trim")
    if t:
        a, b = float(t[0]), float(t[1])
        if not (0 <= a < b < 360000) or b - a < 0.1:
            raise Problem("trim", "The end time must be after the start time.")
        o["trim"] = [round(a, 3), round(b, 3)]
    return o


def clear(folder):
    for wait in (0.1, 0.3, 1.0, 0):
        shutil.rmtree(folder, ignore_errors=True)
        if not wait or not os.path.exists(folder):
            return
        time.sleep(wait)


class Worker:
    def __init__(self, home, backend):
        self.child = system.Child([sys.executable, "-m", "orsted_downloader.fetch"], stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, env=update.environment(home, backend), text=True, encoding="utf-8")
        self.p = self.child.p
        self.backend = backend

    def send(self, line):
        self.p.stdin.write(line + "\n")
        self.p.stdin.flush()

    def read(self, limit=120):
        silent = threading.Event()

        def stop():
            silent.set()
            self.kill()

        t = threading.Timer(limit, stop)
        t.daemon = True
        t.start()
        try:
            for line in self.p.stdout:
                with contextlib.suppress(ValueError):
                    return json.loads(line)
        finally:
            t.cancel()
        if silent.is_set():
            raise problem("network", f"no answer in {limit} seconds")
        return None

    def kill(self):
        self.child.end()
        with contextlib.suppress(OSError):
            self.p.stdin.close()
        threading.Thread(target=self.p.wait, daemon=True).start()


class Job:
    def __init__(self, link, o, m):
        self.id = uuid.uuid4().hex[:10]
        self.link, self.o, self.m = link, o, m
        self.state, self.progress, self.speed, self.error = "waiting", None, None, None
        self.title = m.get("title") or ""
        self.worker, self.canceled, self.path, self.note, self.entry, self.text, self.reused, self.imported = None, False, None, "", None, "", False, None
        self.plan = {}
        self.at = time.time()

    def view(self):
        return {"id": self.id, "key": self.link["key"], "url": self.link["url"], "source": self.link["source"], "title": self.title, "state": self.state, "progress": self.progress, "speed": self.speed, "error": self.error, "mode": self.o["mode"], "path": self.path, "note": self.note,
                "history": self.entry, "text": self.text, "reused": self.reused, "import": self.imported, "quick": bool(self.m.get("quick")), "project": self.m.get("project"), "auto": bool(self.m.get("auto")), "trim": self.o.get("trim")}


class Engine:
    def __init__(self, home, out):
        self.home, self.out = home, out
        self.cache = os.path.join(home, "cache")
        self.history = history.History(home)
        self.lock = threading.RLock()
        self.write = threading.Lock()
        self.jobs, self.order, self.probes, self.views = {}, [], {}, {}
        self.limit, self.active = 2, 0
        self.polish = threading.Semaphore(1)
        self.spare = None
        self.closing = False
        for d in ("work", "info", "thumbs"):
            os.makedirs(os.path.join(self.cache, d), exist_ok=True)
        self.sweep()

    def say(self, **m):
        with self.write:
            with contextlib.suppress(OSError, ValueError):
                self.out.write(json.dumps(m, ensure_ascii=False) + "\n")
                self.out.flush()

    def sweep(self):
        for n in os.listdir(os.path.join(self.cache, "work")):
            pid = n.split("-")[0]
            with contextlib.suppress(ValueError):
                if not system.alive(int(pid)):
                    shutil.rmtree(os.path.join(self.cache, "work", n), ignore_errors=True)
        for d, age in (("info", 3600), ("thumbs", 7 * 86400)):
            for n in os.listdir(os.path.join(self.cache, d)):
                p = os.path.join(self.cache, d, n)
                with contextlib.suppress(OSError):
                    if time.time() - os.path.getmtime(p) > age:
                        os.unlink(p)

    def hire(self):
        with self.lock:
            backend = update.current(self.home)[0]
            w, self.spare = self.spare, None
            if w and (w.p.poll() is not None or w.backend != backend):
                w.kill()
                w = None
        w = w or Worker(self.home, backend)
        m = w.read()
        if not m or m["t"] != "warm":
            w.kill()
            if backend != update.BUNDLED:
                update.discard(self.home)
                return self.hire()
            raise problem("internal", (m or {}).get("detail", "worker did not start"))
        return w

    def prepare(self):
        with self.lock:
            if not self.spare and not self.closing:
                self.spare = Worker(self.home, update.current(self.home)[0])

    def info(self, key):
        return os.path.join(self.cache, "info", hashlib.sha1(key.encode()).hexdigest()[:24] + ".json")

    def fresh(self, key):
        with self.lock:
            v = self.views.get(key)
        return v[1] if v and time.time() - v[0] < FRESH and ("collection" in v[1] or os.path.exists(self.info(key))) else None

    def probe(self, link):
        key = link["key"]
        got = self.fresh(key)
        if got:
            return got
        with self.lock:
            p = self.probes.get(key)
            mine = p is None
            if mine:
                p = self.probes[key] = {"done": threading.Event(), "worker": None, "result": None, "error": None}
        if not mine:
            p["done"].wait()
        else:
            try:
                w = p["worker"] = self.hire()
                w.send(json.dumps({"op": "probe", "link": link, "cache": self.cache}))
                m = w.read()
                if p.get("dropped"):
                    raise problem("canceled")
                if not m:
                    raise problem("internal", "the probe stopped")
                if m["t"] == "failed":
                    raise Problem(m["code"], m["message"], m.get("detail", ""))
                r = m["result"]
                if "info" in r:
                    path = self.info(key)
                    with open(path + ".tmp", "w", encoding="utf-8") as f:
                        json.dump(r["info"], f, ensure_ascii=False)
                    system.swap(path + ".tmp", path)
                    if r["link"]["key"] != key:
                        shutil.copyfile(path, self.info(r["link"]["key"]))
                    p["result"] = {"view": r["view"], "link": r["link"]}
                else:
                    p["result"] = {"collection": r["collection"]}
                with self.lock:
                    self.views[key] = (time.time(), p["result"])
                    if "link" in p["result"]:
                        self.views[p["result"]["link"]["key"]] = (time.time(), p["result"])
            except Exception as e:
                p["error"] = classify(e)
            finally:
                if p["worker"]:
                    p["worker"].kill()
                with self.lock:
                    self.probes.pop(key, None)
                p["done"].set()
                self.prepare()
        if p["error"]:
            raise p["error"]
        return p["result"]

    def drop(self, keep):
        with self.lock:
            l = [p for k, p in self.probes.items() if k not in keep]
        for p in l:
            p["dropped"] = True
            if p["worker"]:
                p["worker"].kill()

    def planned(self, key, o):
        with open(self.info(key), encoding="utf-8") as f:
            info = json.load(f)
        plan = choose.plan(info, o)
        old = self.history.match(history.signature(key, o, plan))
        return {"plan": {k: plan.get(k) for k in ("size", "fps", "note", "bytes", "converts", "summary", "videoCodec", "soundCodec")}, "existing": old and {k: old.get(k) for k in ("id", "path", "title", "text", "date")}}

    def start(self, m):
        out, busy = [], 0
        for raw in m["items"][:100]:
            link = links.one(str(raw.get("url") or ""))
            if not link or link["kind"] == "collection":
                raise problem("unsupported")
            if raw.get("part"):
                link = {**link, "part": int(raw["part"]), "key": f"{link['key']}#{int(raw['part'])}"}
            o = options(m.get("options"))
            with self.lock:
                if any(j.link["key"] == link["key"] and j.o == o and j.state in ("waiting", "preparing", "downloading", "processing") for j in self.jobs.values()):
                    busy += 1
                    continue
                j = Job(link, o, {k: m.get(k) for k in ("storage", "project", "quick", "auto")} | {"title": raw.get("title")})
                self.jobs[j.id] = j
                self.order.append(j.id)
            out.append(j.view())
            self.say(event="job", job=j.view())
        self.pump()
        return {"jobs": out, "busy": busy}

    def pump(self):
        with self.lock:
            while self.active < self.limit:
                j = next((self.jobs[i] for i in self.order if self.jobs[i].state == "waiting"), None)
                if not j:
                    return
                j.state = "preparing"
                self.active += 1
                threading.Thread(target=self.work, args=(j,), daemon=True).start()

    def push(self, j, state=None, **k):
        if state:
            j.state = state
        for a, b in k.items():
            setattr(j, a, b)
        self.say(event="job", job=j.view())

    def work(self, j):
        folder = os.path.join(self.cache, "work", f"{os.getpid()}-{j.id}")
        held = [True]
        sig = old = None

        def release():
            if held[0]:
                held[0] = False
                with self.lock:
                    self.active -= 1
                self.pump()

        keep = False
        polishing = False
        try:
            self.push(j)
            s = j.m.get("storage") or {}
            asked = history.request(j.link["key"], j.o)
            old = self.history.match(asked, "asked") if s.get("reuse") else None
            if old:
                raise problem("canceled")
            w = j.worker = self.hire()
            if j.canceled:
                raise problem("canceled")
            w.send(json.dumps({"op": "job", "link": j.link, "cache": self.cache, "work": folder, "options": j.o, "info": self.info(j.link["key"]) if self.fresh(j.link["key"]) else None, "template": s.get("template"), "prefix": s.get("prefix")}))
            while True:
                m = w.read(300 if polishing else 120)
                if j.canceled:
                    raise problem("canceled")
                if not m:
                    raise problem("internal", "the download process stopped")
                if m["t"] == "failed":
                    raise Problem(m["code"], m["message"], m.get("detail", ""))
                if m["t"] == "done":
                    break
                stage = m["stage"]
                if stage == "planned":
                    plan = j.plan = m["plan"]
                    j.title, j.note = m["title"], plan.get("note") or ""
                    sig = history.signature(m["key"], j.o, plan)
                    old = self.history.match(sig) if s.get("reuse") else None
                    if old:
                        raise problem("canceled")
                    where = storage.folder(s, j.m.get("project"), j.o["mode"])
                    j.note = " ".join(x for x in (j.note, where["note"]) if x)
                    size = plan["bytes"] * (min(1, (j.o["trim"][1] - j.o["trim"][0]) / m["duration"]) if j.o["trim"] and m["duration"] else 1)
                    storage.check_space([self.cache, where["folder"]], int(size * (8 if j.o["format"] == "prores" and j.o["mode"] == "video" else 2.2)))
                    self.push(j)
                    w.send("go")
                elif stage == "ready":
                    self.push(j, "processing", progress=None, speed=None)
                    release()
                    while not self.polish.acquire(timeout=0.2):
                        if j.canceled:
                            raise problem("canceled")
                    polishing = True
                    w.send("go")
                else:
                    self.push(j, stage, progress=m.get("progress"), speed=m.get("speed"))
            r = m["result"]
            with self.lock:
                if j.canceled:
                    raise problem("canceled")
                j.state = "saving"
            where = storage.folder(s, j.m.get("project"), j.o["mode"])
            hint = f"{j.plan['size']}p" if j.o["mode"] == "video" else j.o["audioFormat"]
            path = storage.deliver(r["path"], where["folder"], r["stem"], r["ext"], hint)
            e = self.history.add(title=j.title, url=j.link["url"], source=j.link["source"], path=path, bytes=os.path.getsize(path), format=r["text"], status="done", sig=sig, asked=asked, mode=j.o["mode"], project=j.m.get("project"), imported=None)
            self.push(j, "saved", path=path, entry=e["id"], text=r["text"], progress=1.0, speed=None)
            self.say(event="history")
        except Exception as e:
            p = classify(e)
            if old:
                self.push(j, "saved", path=old["path"], entry=old["id"], text=old.get("format") or "", reused=True, title=old["title"], progress=1.0, speed=None)
            elif j.canceled:
                self.push(j, "canceled", progress=None, speed=None)
            else:
                keep = p.code == "network"
                h = self.history.add(title=j.title or j.link["url"], url=j.link["url"], source=j.link["source"], path=None, format="", status="failed", sig=sig, mode=j.o["mode"], reason=p.message, retry={"link": j.link, "options": j.o})
                self.push(j, "failed", error={"code": p.code, "message": p.message, "detail": p.detail}, entry=h["id"], progress=None, speed=None)
                self.say(event="history")
        finally:
            if polishing:
                self.polish.release()
            if j.worker:
                j.worker.kill()
            if not keep:
                clear(folder)
            release()
            if not self.closing:
                self.prepare()

    def cancel(self, ident):
        with self.lock:
            j = self.jobs.get(ident)
            if not j or j.state in ("saved", "saving", "failed", "canceled"):
                return False
            j.canceled = True
            waiting = j.state == "waiting"
            if waiting:
                j.state = "canceled"
        if waiting:
            self.push(j)
        elif j.worker:
            j.worker.kill()
        return True

    def retry(self, ident):
        with self.lock:
            j = self.jobs.get(ident)
            if j and j.state in ("failed", "canceled"):
                j.state, j.error, j.canceled, j.worker, j.progress = "waiting", None, False, None, None
            else:
                return False
        self.push(j)
        self.pump()
        return True

    def remove(self, ident):
        self.cancel(ident)
        with self.lock:
            j = self.jobs.get(ident)
            if j and j.state in ("saved", "failed", "canceled"):
                self.jobs.pop(ident)
                self.order.remove(ident)
        clear(os.path.join(self.cache, "work", f"{os.getpid()}-{ident}"))
        return True

    def imported(self, m):
        j = self.jobs.get(m.get("job"))
        if j:
            self.push(j, imported={"state": m["state"], "message": m.get("message") or ""})
        if m.get("history") and m["state"] != "importing":
            self.history.update(m["history"], imported=m["state"], importNote=m.get("message") or "")
            self.say(event="history")
        return True

    def diagnostics(self):
        folder, name = update.current(self.home)
        ok, text = update.works(self.home, folder)
        from . import process
        line = process.run([process.tool("ffmpeg"), "-hide_banner", "-version"]).splitlines()[0]
        return {"version": VERSION, "engine": name, "updated": folder != update.BUNDLED, "python": sys.version.split()[0], "media": re.sub(r" Copyright.*", "", line), "ok": ok, "text": "" if ok else text, "free": storage.free(self.cache)}

    def handle(self, op, m):
        if op == "parse":
            return links.parse(m.get("text"))
        if op == "probe":
            link = links.one(str(m["url"]))
            if not link:
                raise problem("unsupported")
            if m.get("part"):
                link = {**link, "part": m["part"], "key": f"{link['key']}#{m['part']}"}
            return self.probe(link)
        if op == "drop":
            return self.drop(m.get("keep") or [])
        if op == "plan":
            return self.planned(m["key"], options(m.get("options")))
        if op == "start":
            return self.start(m)
        if op in ("cancel", "retry", "remove"):
            return getattr(self, op)(m["job"])
        if op == "again":
            e = next((e for e in self.history.load() if e["id"] == m["history"] and e.get("retry")), None)
            if not e:
                raise problem("unavailable")
            return self.start({**m, "items": [{"url": e["retry"]["link"]["url"], "part": e["retry"]["link"].get("part"), "title": e["title"]}], "options": e["retry"]["options"]})
        if op == "limit":
            self.limit = max(1, min(4, int(m["value"])))
            return self.pump()
        if op == "jobs":
            return [self.jobs[i].view() for i in self.order]
        if op == "history":
            return self.history.view()
        if op == "forget":
            self.history.remove(m.get("ids"))
            return self.history.view()
        if op == "imported":
            return self.imported(m)
        if op == "prepare":
            return self.prepare()
        if op == "check":
            return update.check(self.home)
        if op == "update":
            r = update.apply(self.home)
            with self.lock:
                if self.spare:
                    self.spare.kill()
                    self.spare = None
            return r
        if op == "diagnostics":
            return self.diagnostics()
        raise problem("internal", "unknown request")

    def answer(self, m):
        try:
            self.say(id=m.get("id"), result=self.handle(m.get("op"), m))
        except Exception as e:
            p = classify(e)
            self.say(id=m.get("id"), error={"code": p.code, "message": p.message, "detail": p.detail})

    def close(self):
        self.closing = True
        with self.lock:
            l = [j.worker for j in self.jobs.values() if j.worker] + [p["worker"] for p in self.probes.values() if p["worker"]] + ([self.spare] if self.spare else [])
        for w in l:
            w.kill()
        shutil.rmtree(os.path.join(self.cache, "work"), ignore_errors=True) if not any(not n.startswith(f"{os.getpid()}-") for n in os.listdir(os.path.join(self.cache, "work"))) else None


def main():
    a = argparse.ArgumentParser()
    a.add_argument("--home", required=True)
    home = a.parse_args().home
    os.makedirs(home, exist_ok=True)
    system.guard()
    out = os.fdopen(os.dup(1), "w", encoding="utf-8", newline="\n")
    os.dup2(2, 1)
    e = Engine(home, out)
    e.say(event="ready", version=VERSION, engine=update.current(home)[1])
    for line in sys.stdin:
        try:
            m = json.loads(line)
        except ValueError:
            continue
        if m.get("op") in ("parse", "cancel", "limit", "drop"):
            e.answer(m)
        else:
            threading.Thread(target=e.answer, args=(m,), daemon=True).start()
    e.close()


if __name__ == "__main__":
    main()
