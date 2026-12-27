import numpy as np
from scipy.linalg import solveh_banded
from scipy.ndimage import label, zoom

LOST = 2
FINE = 6
PACE, LINK, BREAK, BEND = 3.0, 1.5, 8.0, 3.0


def shape(logits):
    m = np.asarray(logits, float)
    if (m > 0).sum() < 6:
        return None
    lab, k = label(m > 0)
    if k > 1:
        count = np.bincount(lab.ravel())[1:]
        m = np.where(np.isin(lab, 1 + np.where(count <= 0.15 * count.max())[0]), -np.abs(m), m)
    h, w = m.shape
    ys, xs = np.where(m > 0)
    a, b, c, e = max(0, ys.min() - 2), min(h, ys.max() + 3), max(0, xs.min() - 2), min(w, xs.max() + 3)
    z = zoom(np.clip(m[a:b, c:e], -6, 6), FINE, order=1, grid_mode=True, mode="nearest") > 0
    row, col = z.sum(1), z.sum(0)
    if not row.sum():
        return None
    y = np.where(row > 0.12 * row.max())[0]
    x = np.where(col > 0.12 * col.max())[0]
    p = np.arange(len(row)) + 0.5
    mean = (row * p).sum() / row.sum()
    spread = np.sqrt((row * (p - mean) ** 2).sum() / row.sum())
    return {
        "height": (y[-1] - y[0] + 1) / FINE / h, "spread": spread / FINE / h * 3.4,
        "width": (x[-1] - x[0] + 1) / FINE / w,
        "cut": ys.min() <= 1 or ys.max() >= h - 2, "side": xs.min() <= 1 or xs.max() >= w - 2,
    }


def step(p, q, w, size):
    if len(p) < 4:
        return 0.0, 0.0
    w = w.astype(float).copy()
    c, near = np.median(p, axis=0), max(size, 8.0)
    w *= np.exp(-0.5 * (np.linalg.norm(p - c, axis=1) / (0.9 * near)) ** 2) + 0.02
    a = b = 0.0
    k = den = s = 1.0
    for _ in range(8):
        s = w.sum()
        if s < 1e-6:
            return 0.0, 0.0
        x, y = p - (w[:, None] * p).sum(0) / s, q - (w[:, None] * q).sum(0) / s
        den = (w * (x**2).sum(1)).sum()
        if den < 1e-6:
            return 0.0, 0.0
        a = (w * (x * y).sum(1)).sum() / den
        b = (w * (x[:, 0] * y[:, 1] - x[:, 1] * y[:, 0])).sum() / den
        e = np.linalg.norm(y - np.stack([a * x[:, 0] - b * x[:, 1], a * x[:, 1] + b * x[:, 0]], 1), axis=1)
        k = max(1.4826 * np.median(e), 0.25)
        w = w / (1 + (e / (2.5 * k)) ** 2)
    z = 0.5 * np.log(max(a * a + b * b, 1e-6))
    return float(np.clip(z, -0.25, 0.25)), float(k / np.sqrt(den / s) / np.sqrt(max(s, 1.0)))


def measure(clip, track, status, fps, size):
    n = clip.n
    d, dv = np.zeros(n), np.full(n, 0.12)
    for a in range(n - 1):
        if a in track.pairs and a + 1 not in clip.cuts:
            z, e = step(*track.pairs[a], size[a])
            if e > 0:
                d[a], dv[a] = z, np.hypot(0.012, 2.0 * e)
        if a + 1 in clip.cuts:
            dv[a] = 1e3
    marked = {m["frame"] for m in track.marks}
    series = []
    for level in range(len(next(iter(track.masks.values()))) if track.masks else 0):
        keys, val, sig = [], [], []
        for i in sorted(track.masks):
            if (i in marked and len(track.masks) > 1) or track.scores[i][level] <= 0 or status[i] == LOST:
                continue
            s = shape(track.masks[i][level])
            if s is None:
                continue
            keys.append(i)
            val.append(0.6 * np.log(s["height"]) + 0.4 * np.log(max(s["spread"], 1e-4)))
            sig.append(0.02 + 0.12 / 128 / s["height"] + (0.3 if s["cut"] else 0) + (0.08 if s["side"] else 0) + 0.03 * max(0.0, 3.0 - float(track.scores[i][level])))
        if len(keys) >= 2:
            series.append([np.array(keys), np.array(val), np.array(sig), 0.0, np.ones(len(keys)), 1.0])
    if not series:
        return np.ones(n), False
    order = max(series, key=lambda s: len(s[0]))
    x = np.interp(np.arange(n), order[0], order[1])
    for s in series:
        s[3] = float(np.median(s[1] - x[s[0]]))
    lam = (fps / (2 * np.pi * PACE)) ** 4 / 0.05**2 / max(1.0, n / max(len(order[0]), 1))
    inner, bend = np.ones(n), np.ones(max(n - 2, 0))
    for turn in range(20):
        ab, r = np.zeros((3, n)), np.zeros(n)
        for keys, val, sig, bias, rob, spread in series:
            w = rob / (sig * spread) ** 2
            np.add.at(ab[2], keys, w)
            np.add.at(r, keys, w * (val - bias))
        g = inner[: n - 1] / dv[: n - 1] ** 2 * LINK
        ab[2, : n - 1] += g
        ab[2, 1:] += g
        ab[1, 1:] -= g
        r[1:] += g * d[: n - 1]
        r[: n - 1] -= g * d[: n - 1]
        if n > 2:
            l = lam * bend
            for c in clip.cuts:
                l[max(0, c - 2) : c] = 0
            ab[2, : n - 2] += l
            ab[2, 1 : n - 1] += 4 * l
            ab[2, 2:] += l
            ab[1, 1 : n - 1] -= 2 * l
            ab[1, 2:] -= 2 * l
            ab[0, 2:] += l
        ab[2] += 1e-9
        x = solveh_banded(ab, r)
        for s in series:
            e = s[1] - x[s[0]]
            s[3] = float(np.average(e, weights=s[4] / s[2] ** 2))
            e = (e - s[3]) / s[2]
            s[5] = max(1.0, 1.4826 * float(np.median(np.abs(e))))
            s[4] = 1 / (1 + (e / (2.0 * s[5])) ** 2) ** 2
        inner[: n - 1] = 1 / (1 + ((np.diff(x) - d[: n - 1]) / (BREAK * dv[: n - 1])) ** 2)
        if n > 2:
            bend = 1 / (1 + (np.diff(x, 2) * np.sqrt(lam) / BEND) ** 2)
    return np.exp(x - np.median(x)), True
