import contextlib
import datetime
import json
import os
import uuid

from . import system

LIMIT = 500


def signature(key, o, plan):
    trim = [round(t, 3) for t in o["trim"]] if o.get("trim") else None
    if o["mode"] == "audio":
        fmt = o["audioFormat"]
        parts = [key, "audio", fmt, o.get("rate") if fmt == "wav" else None, o.get("depth") if fmt == "wav" else None, o.get("bitrate") if fmt == "mp3" else None, trim]
    else:
        parts = [key, "video", o["format"], plan.get("size"), round(plan.get("fps") or 0), bool(plan.get("sound")), o.get("steady", True), trim]
    return json.dumps(parts)


def request(key, o):
    return json.dumps([key, {k: v for k, v in sorted(o.items())}], sort_keys=True)


class History:
    def __init__(self, home):
        self.file = os.path.join(home, "history.json")
        os.makedirs(home, exist_ok=True)

    @contextlib.contextmanager
    def change(self):
        with system.lock(self.file + ".lock"):
            l = self.load()
            yield l
            tmp = f"{self.file}.{os.getpid()}.tmp"
            with open(tmp, "w", encoding="utf-8") as f:
                json.dump(l[:LIMIT], f, ensure_ascii=False)
                f.flush()
                os.fsync(f.fileno())
            system.swap(tmp, self.file)

    def load(self):
        try:
            with open(self.file, encoding="utf-8") as f:
                l = json.load(f)
            return [e for e in l if isinstance(e, dict) and e.get("id")]
        except FileNotFoundError:
            return []
        except (ValueError, OSError):
            with contextlib.suppress(OSError):
                os.replace(self.file, self.file + ".damaged")
            return []

    def add(self, **entry):
        e = {"id": uuid.uuid4().hex[:12], "date": datetime.datetime.now().astimezone().isoformat(timespec="seconds"), **entry}
        with self.change() as l:
            l[:] = [x for x in l if not (x.get("status") == "failed" and x.get("sig") == e.get("sig") and x.get("url") == e.get("url"))]
            l.insert(0, e)
        return e

    def update(self, ident, **patch):
        with self.change() as l:
            for e in l:
                if e["id"] == ident:
                    e.update(patch)
                    return e
        return None

    def remove(self, ids):
        with self.change() as l:
            l[:] = [e for e in l if ids is not None and e["id"] not in ids]

    def view(self):
        l = self.load()
        for e in l:
            e["missing"] = e.get("status") == "done" and not present(e)
        return l

    def match(self, value, field="sig"):
        return next((e for e in self.load() if e.get("status") == "done" and e.get(field) == value and present(e)), None)


def present(e):
    try:
        return bool(e.get("path")) and os.path.getsize(e["path"]) == e.get("bytes")
    except OSError:
        return False
