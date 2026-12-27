import sys
from pathlib import Path
from types import SimpleNamespace

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "engine"))
from hosted_cursor.distance import measure


def scene(size, wide, cuts=(), hidden=()):
    rng, n = np.random.default_rng(1), len(size)
    base = rng.uniform([-20, -45], [20, 45], (60, 2))
    masks, scores, pairs = {}, {}, {}
    y, x = np.mgrid[0:180, 0:320]
    for i in range(0, n, 2):
        h, w = 45 * size[i], 20 * size[i] * wide[i]
        m = (abs(y - 90) < h) & (abs(x - 160) < w)
        if i in hidden:
            m &= y < 90
        masks[i] = np.stack([m, m, m]) * 8.0 - 4
        scores[i] = [3.0, 3.0, 3.0]
    for i in range(n - 1):
        if i + 1 not in cuts:
            pairs[i] = (base * size[i] + 500, base * size[i + 1] + 500 + rng.normal(0, 0.1, base.shape), np.ones(60))
    clip = SimpleNamespace(n=n, cuts=list(cuts))
    track = SimpleNamespace(masks=masks, scores=scores, pairs=pairs, marks=[{"frame": 0}])
    return measure(clip, track, np.zeros(n, int), 30.0, 60 * size)


def worst(v, size):
    e = np.log(v) - np.log(size)
    return float(np.abs(e - np.median(e)).max())


n = 180
size = 1 + 0.4 * np.sin(np.arange(n) / 30)
v, ok = scene(size, np.ones(n))
assert ok and worst(v, size) < 0.05, worst(v, size)
v, ok = scene(size, 0.6 + 0.4 * np.abs(np.cos(np.arange(n) / 15)))
assert ok and worst(v, size) < 0.06, worst(v, size)
v, ok = scene(size, np.ones(n), hidden=set(range(80, 100)))
assert ok and worst(v, size) < 0.2, worst(v, size)
jump = np.where(np.arange(n) < 90, 0.7, 1.4)
v, ok = scene(jump, np.ones(n), cuts=(90,))
assert ok and worst(v, jump) < 0.08, worst(v, jump)
print("distance ok")
