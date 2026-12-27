import numpy as np
from scipy.linalg import solveh_banded

OK, ESTIMATED, LOST = 0, 1, 2


def _whittaker(y, w, lam, breaks):
    n = len(y)
    if n < 3:
        return y.copy()
    ab = np.zeros((3, n))
    ab[2] += w
    a = np.broadcast_to(lam, (n - 2,)).astype(float).copy()
    for b in breaks:
        a[max(0, b - 2) : max(0, b)] = 0
    j = np.arange(n - 2)
    ab[2, j] += a
    ab[2, j + 1] += 4 * a
    ab[2, j + 2] += a
    ab[1, j + 1] -= 2 * a
    ab[1, j + 2] -= 2 * a
    ab[0, j + 2] += a
    ab[2] += 1e-9
    return solveh_banded(ab, w[:, None] * y)


def smooth(xy, status, conf, scale, fps, amount, screen, breaks=(), pins=()):
    n = len(xy)
    if amount <= 0 or n < 5:
        return xy.copy()
    fc = 12.0 * (1 / 14.0) ** (min(amount, 100) / 100.0)
    lam = 1.0 / (2 * np.pi * fc / fps) ** 4
    w = np.where(status == OK, 1.0, np.where(status == ESTIMATED, 0.3, 0.02)) * np.clip(conf, 0.1, 1.0)
    w = w.astype(float)
    base = w.copy()
    tol = screen * (0.006 + 0.0005 * amount)
    out = xy
    for _ in range(12):
        out = _whittaker(xy, w, lam, breaks)
        e = np.linalg.norm(out - xy, axis=1) * scale
        over = (e > tol) & (status == OK)
        for p in pins:
            if 0 <= p < n and e[p] > tol * 0.5:
                over[p] = True
        if not over.any():
            break
        w[over] = np.minimum(w[over] * 1.0 + base[over] * (e[over] / tol), 400)
    return out


def rotation(deg):
    r = np.deg2rad(deg)
    return np.array([[np.cos(r), -np.sin(r)], [np.sin(r), np.cos(r)]])


def camera(sol, geo, opt, cuts=(), marks=()):
    n = len(sol["xy"])
    W, H = geo["seqW"], geo["seqH"]
    mw, mh = geo["mediaW"] * geo["fit"], geo["mediaH"] * geo["fit"]
    sx = np.asarray(geo["scaleX"], float) / 100.0
    sy = np.asarray(geo["scaleY"], float) / 100.0
    rot = np.asarray(geo["rotation"], float)
    anc = np.asarray(geo["anchor"], float) * [mw, mh]
    cur = np.asarray(geo["position"], float) * [W, H]
    p = np.asarray(sol["xy"], float) * geo["fit"] * np.array([geo.get("par", 1.0), 1.0])
    status = np.asarray(sol["status"])
    conf = np.asarray(sol["conf"])
    fps = geo["fps"]
    half = np.array([W, H]) / 2.0
    aim = half + np.array([opt.get("offsetX", 0.0) * W, opt.get("offsetY", 0.0) * H])
    turned = np.abs(((rot + 180) % 360) - 180) > 0.01
    guard = bool(opt.get("limit", True)) and not turned.any()
    S = np.stack([sx, sy], 1)
    S = np.maximum(S, 1e-4)
    size = np.array([mw, mh])
    lo = aim / S
    hi = size - (np.array([W, H]) - aim) / S
    free = hi >= lo - 1e-6
    mid = np.broadcast_to(size / 2, lo.shape) + (aim - half) / S

    def bound(v):
        return np.where(free, np.clip(v, lo, np.maximum(hi, lo)), mid) if guard else v

    amount = float(opt.get("smooth", 35))
    pins = [m for m in marks if 0 <= m < n]
    ideal = bound(p)
    v = smooth(ideal, status, conf, np.sqrt(sx * sy), fps, amount, H, cuts, pins)
    v = bound(v)
    pos = np.zeros((n, 2))
    for i in range(n):
        d = S[i] * (v[i] - anc[i])
        pos[i] = aim - (rotation(rot[i]) @ d if turned[i] else d)
    gap = np.abs(ideal - p) * S
    limited = guard & (gap.max(1) > 1.5)
    rest = np.asarray(opt["rest"], float) * [W, H] if opt.get("rest") else None
    for side, count in (("in", int(opt.get("blendIn", 0))), ("out", int(opt.get("blendOut", 0)))):
        k = min(count, n // 3)
        if rest is None or k < 1:
            continue
        u = (np.arange(k) + 1) / (k + 1)
        u = (u * u * (3 - 2 * u))[:, None]
        if side == "in":
            pos[:k] = rest * (1 - u) + pos[:k] * u
        else:
            pos[n - k :] = pos[n - k :] * u[::-1] + rest * (1 - u[::-1])
    where = p * 1.0
    screen = np.zeros((n, 2))
    for i in range(n):
        d = S[i] * (where[i] - anc[i])
        screen[i] = pos[i] + (rotation(rot[i]) @ d if turned[i] else d)
    return {
        "pos": pos, "screen": screen, "limited": limited, "view": v,
        "smoothErr": np.linalg.norm((v - ideal) * S, axis=1),
        "limitErr": np.linalg.norm(gap, axis=1),
        "current": cur, "guard": guard,
    }


def keyframes(pos, step, cuts=(), marks=(), tol=4.0):
    n = len(pos)
    keep = set(range(0, n, max(1, step))) | {0, n - 1}
    keep |= {m for m in marks if 0 <= m < n}
    for c in cuts:
        if 0 < c < n:
            keep |= {c - 1, c}
    if step > 1:
        for _ in range(4):
            k = np.array(sorted(keep))
            lin = np.stack([np.interp(np.arange(n), k, pos[k, a]) for a in (0, 1)], 1)
            e = np.linalg.norm(lin - pos, axis=1)
            add = np.where(e > tol)[0]
            if len(add) == 0:
                break
            keep |= set(int(i) for i in add)
    return sorted(keep)


def segments(status, limited, offscreen=None, minimum=2):
    n = len(status)
    lab = np.array(["ok"] * n, dtype=object)
    lab[np.asarray(limited)] = "limit"
    lab[np.asarray(status) == ESTIMATED] = "estimated"
    lab[np.asarray(status) == LOST] = "lost"
    out = []
    i = 0
    while i < n:
        j = i
        while j < n and lab[j] == lab[i]:
            j += 1
        if lab[i] != "ok" and (j - i >= minimum or lab[i] == "lost"):
            out.append({"from": int(i), "to": int(j - 1), "type": lab[i]})
        i = j
    return out
