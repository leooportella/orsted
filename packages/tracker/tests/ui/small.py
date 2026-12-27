import sys
from fractions import Fraction
from pathlib import Path

import av
import numpy as np

SIZES = {"portrait": (1080, 1920), "landscape": (1920, 1080), "square": (1080, 1080), "large": (3840, 2160)}


def target(name, i):
    w, h = SIZES[name]
    k = max(1, w // 1920)
    return w * 0.55 + 1.5 * k * i, h * 0.72 + 9 * k * np.sin(i / 14)


def main():
    out = Path(sys.argv[1])
    out.mkdir(parents=True, exist_ok=True)
    for name, (w, h) in SIZES.items():
        r, k = np.random.default_rng(5), max(1, w // 1920)
        cell = 24 * k
        ground = np.kron(r.integers(40, 120, (h // cell + 2, w // cell + 2, 3)), np.ones((cell, cell, 1)))[:h, :w].astype(np.uint8)
        if h > w:
            ground[: h // 2] = np.linspace(30, 80, w)[None, :, None].astype(np.uint8)
            yy, xx = np.mgrid[0 : h // 2, 0:w]
            ground[: h // 2][(xx - w / 2) ** 2 + (yy - h / 4) ** 2 < (w / 6) ** 2] = (205, 165, 140)
        with av.open(str(out / f"{name}.mp4"), "w") as c:
            s = c.add_stream("mpeg4", rate=60)
            q = s.codec_context
            q.width, q.height, q.pix_fmt, q.bit_rate, q.gop_size = w, h, "yuv420p", 60_000_000 * k * k, 250
            for i in range(140):
                f = ground.copy()
                x, y = target(name, i)
                a, b = int(y) - 80 * k, int(x) - 80 * k
                yy, xx = np.mgrid[a : a + 160 * k, b : b + 160 * k]
                part = f[a : a + 160 * k, b : b + 160 * k]
                part[(np.abs(xx + .5 - x) < 14 * k) & (np.abs(yy + .5 - y) < 44 * k)] = (250, 90, 20)
                part[(xx + .5 - x) ** 2 + (yy + .5 - y + 56 * k) ** 2 < (13 * k) ** 2] = (225, 175, 150)
                part[(xx + .5 - x) ** 2 + (yy + .5 - y) ** 2 < (3 * k) ** 2] = (40, 240, 250)
                v = av.VideoFrame.from_ndarray(f, format="rgb24").reformat(format="yuv420p", dst_colorspace="ITU709")
                v.pts, v.time_base = i, Fraction(1, 60)
                c.mux(s.encode(v))
            c.mux(s.encode(None))
        print(name, w, h, flush=True)


if __name__ == "__main__":
    main()
