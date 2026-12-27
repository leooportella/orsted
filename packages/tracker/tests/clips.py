import sys
from fractions import Fraction
from pathlib import Path

import av
import numpy as np


def encoder(*names):
    for n in names:
        try:
            av.codec.Codec(n, "w")
            return n
        except Exception:
            continue
    raise SystemExit("no encoder of " + ", ".join(names))


def picture(i, w, h, fast=0):
    yy, xx = np.mgrid[0:h, 0:w]
    f = np.kron(np.random.default_rng(3).integers(20, 90, (h // 40 + 1, w // 40 + 1, 3)), np.ones((40, 40, 1)))[:h, :w].astype(np.uint8)
    x = 110 + abs((i * fast + w - 220) % (2 * (w - 220)) - (w - 220)) if fast else w * 0.5 + 2 * i
    d = (xx - x) ** 2 + (yy - h * 0.5 - 20 * np.sin(i / 15)) ** 2
    f[d < (h / 7) ** 2] = (220, 60, 40)
    f[d < (h / 20) ** 2] = (250, 240, 60)
    return f


def write(path, codec, fps, n, w, h, variable=False, fast=0):
    with av.open(str(path), "w") as c:
        s = c.add_stream(codec, rate=fps)
        q = s.codec_context
        q.width, q.height, q.pix_fmt, q.bit_rate = w, h, "yuv420p", 8_000_000
        if variable:
            q.time_base = Fraction(1, fps * 4)
        at = 0
        for i in range(n):
            f = av.VideoFrame.from_ndarray(picture(i, w, h, fast), format="rgb24").reformat(format=q.pix_fmt)
            f.pts, f.time_base = at, Fraction(1, fps * 4) if variable else Fraction(1, fps)
            at += (4 if i % 7 else 9) if variable else 1
            c.mux(s.encode(f))
        c.mux(s.encode(None))
    print(path.name, codec)


out = Path(sys.argv[1])
out.mkdir(parents=True, exist_ok=True)
h264 = encoder("h264_mf", "h264_videotoolbox", "libopenh264", "mpeg4")
write(out / "gameplay-60.mp4", h264, 60, 90, 1920, 1080)
write(out / "vfr.mp4", "mpeg4", 60, 90, 1280, 720, True)
write(out / "clip.mov", "mpeg4", 60, 90, 1280, 720)
write(out / "fast.mp4", h264, 60, 90, 1280, 720, fast=30)
write(out / "fps240.mp4", "mpeg4", 240, 300, 640, 360)
(out / "broken.mp4").write_bytes(np.random.default_rng(1).integers(0, 256, 200000, np.uint8).tobytes())
