import os
from fractions import Fraction

import av
import numpy as np
from PIL import Image

GLOBAL_SIZE = 256


class MediaError(Exception):
    pass


class Cancelled(Exception):
    pass


def probe(path, opened=lambda: None):
    if not os.path.exists(path):
        raise MediaError("Media offline: " + path)
    try:
        with av.open(path) as c:
            opened()
            if not c.streams.video:
                raise MediaError("The file has no video.")
            s = c.streams.video[0]
            par = s.sample_aspect_ratio or Fraction(1, 1)
            rot = 0
            for f in c.decode(s):
                rot = int(getattr(f, "rotation", 0) or 0)
                break
            origin = float(s.start_time * s.time_base) if s.start_time is not None else 0.0
            return {
                "width": s.codec_context.width,
                "height": s.codec_context.height,
                "fps": float(s.average_rate or s.guessed_rate or 0),
                "par": float(par) if par else 1.0,
                "rotation": rot,
                "origin": origin,
                "codec": s.codec_context.name,
                "duration": float(s.duration * s.time_base) if s.duration else float((c.duration or 0) / av.time_base),
            }
    except (av.FFmpegError, OSError) as e:
        raise MediaError("This media file could not be opened: " + str(getattr(e, "strerror", None) or e.__class__.__name__) + ".")


def constant_rate(stream):
    a, b = stream.average_rate, stream.base_rate
    return bool(a and b and abs(float(a) / float(b) - 1) < 0.002)


def iterate(path, times, cancelled=lambda: False):
    order = np.argsort(times, kind="stable")
    with av.open(path) as c:
        s = c.streams.video[0]
        s.thread_type = "AUTO"
        tb = s.time_base
        origin = s.start_time or 0
        cfr = constant_rate(s)
        fps = float(s.base_rate if cfr else (s.average_rate or s.guessed_rate or 30))
        want = np.asarray(times, dtype=np.float64)[order]
        want = np.floor(want * fps + 5e-4) if cfr else want + 1e-3
        t0 = float(times[order[0]])
        if t0 > 1.0:
            c.seek(max(origin, int((t0 - 0.5) / tb) + origin), stream=s, backward=True, any_frame=False)
        prev = None
        k = 0
        for frame in c.decode(s):
            if cancelled():
                raise Cancelled()
            if frame.pts is None:
                continue
            at = float((frame.pts - origin) * tb)
            at = round(at * fps) if cfr else at
            while k < len(order) and prev is not None and want[k] < at:
                yield int(order[k]), prev
                k += 1
            if k >= len(order):
                return
            prev = frame
        while k < len(order) and prev is not None:
            yield int(order[k]), prev
            k += 1
    if prev is None:
        raise MediaError("No frames could be decoded in this range.")


def small_rgb(frame, w, h):
    space = "ITU709" if int(frame.colorspace) == 1 or (int(frame.colorspace) == 2 and frame.height >= 720) else "ITU601"
    return frame.to_ndarray(format="rgb24", width=w, height=h, interpolation="AREA", src_colorspace=space)


def write_jpeg(rgb, path, quality=86, subsampling=-1):
    Image.fromarray(rgb).save(path, "JPEG", quality=quality, subsampling=subsampling)


def crop_square(rgb, x0, y0, size, out=GLOBAL_SIZE):
    im = Image.fromarray(rgb)
    return np.asarray(im.resize((out, out), Image.BILINEAR, box=(x0, y0, x0 + size, y0 + size)))
