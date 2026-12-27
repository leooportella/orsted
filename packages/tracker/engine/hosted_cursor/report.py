import json
import os
import re
import sys
import threading
import time
import traceback

RUN = os.environ.get("ORSTED_RUN", "-")
HANG = float(os.environ.get("ORSTED_HANG_SECONDS", "45"))
LINK = re.compile(r"https?://[^\s\"']+", re.I)
PLACE = re.compile(r"(\\\\\?\\)?[a-z]:[\\/][^\r\n\"'<>|:*?]*|\\\\[^\s\\]+\\[^\r\n\"'<>|:*?]*|/(Users|Volumes|private|var|tmp|home)/[^\r\n\"'<>|:]*", re.I)
GATE = threading.Lock()


def hide(v):
    return PLACE.sub("<path>", LINK.sub("<link>", str(v)))[:600]


def note(event, **kv):
    now = time.time()
    line = time.strftime("%Y-%m-%dT%H:%M:%S", time.gmtime(now)) + f".{int(now % 1 * 1000):03d}Z {RUN} {event}"
    for k, v in kv.items():
        if v is not None:
            line += f" {k}=" + (json.dumps(v) if isinstance(v, (int, float, bool)) else json.dumps(hide(v), ensure_ascii=False))
    try:
        with GATE:
            sys.stderr.write(line + "\n")
            sys.stderr.flush()
    except (OSError, ValueError):
        pass


def stacks():
    names = {t.ident: t.name for t in threading.enumerate()}
    out = []
    for ident, frame in sys._current_frames().items():
        if ident == threading.get_ident():
            continue
        out.append(f"  thread {names.get(ident, ident)}")
        out += [f"    {os.path.basename(f.filename)}:{f.lineno} {f.name}" for f in traceback.extract_stack(frame)[-14:]]
    try:
        with GATE:
            sys.stderr.write("\n".join(out) + "\n")
            sys.stderr.flush()
    except (OSError, ValueError):
        pass


class Step:
    def __init__(self):
        self.now = None
        self.timer = None

    def _slow(self, now):
        if self.now is now:
            note("open.slow", step=now[0], seconds=round(time.monotonic() - now[1], 1))
            stacks()

    def _quiet(self):
        t, self.timer = self.timer, None
        if t:
            t.cancel()

    def begin(self):
        self.at("queue")

    def at(self, name):
        was = self.now
        self.now = (name, time.monotonic())
        note("open.step", step=name, after=was and round(self.now[1] - was[1], 3))
        self._quiet()
        self.timer = threading.Timer(HANG, self._slow, [self.now])
        self.timer.daemon = True
        self.timer.start()

    def end(self):
        self._quiet()
        self.now = None

    def json(self):
        s = self.now
        return s and {"name": s[0], "seconds": round(time.monotonic() - s[1], 2)}


STEP = Step()
