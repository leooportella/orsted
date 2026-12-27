import threading
import time

import numpy as np
import torch
import torch.nn.functional as F
from scipy.linalg import solveh_banded
from scipy.ndimage import binary_erosion, gaussian_filter1d, median_filter

from . import media
from .points import SIZE as PT
from .segment import SIZE as SG

OK, ESTIMATED, LOST = 0, 1, 2
GW, GH = 256, 144


def region_stats(logits):
    p = torch.sigmoid(logits.float().cpu() * 1.5)
    p = torch.where(p > 0.35, p, torch.zeros_like(p)).numpy()
    h, w = p.shape
    tot = p.sum()
    if tot < 3:
        return None
    ys, xs = np.mgrid[0:h, 0:w]
    cx = (p * (xs + 0.5)).sum() / tot / w
    cy = (p * (ys + 0.5)).sum() / tot / h
    b = p > 0.5
    if not b.any():
        return None
    cols, rows = np.where(b.any(0))[0], np.where(b.any(1))[0]
    return {
        "cx": cx, "cy": cy, "area": tot / (w * h),
        "x0": cols[0] / w, "x1": (cols[-1] + 1) / w, "y0": rows[0] / h, "y1": (rows[-1] + 1) / h,
    }


class Clip:
    def __init__(self, path, times, width, height):
        self.path = path
        self.times = np.asarray(times, dtype=np.float64)
        self.W, self.H = width, height
        self.n = len(self.times)
        d = np.diff(self.times)
        self.fps = 1.0 / max(np.median(d), 1e-3) if self.n > 1 else 60.0
        self.cuts = []
        self.sig = [None] * self.n
        self.seg_rgb = {}
        self.seg_feats = {}
        self.mutex = threading.Lock()
        step = max(1, int(round(self.fps / 16.0)))
        self.grid = sorted(set(range(0, self.n, step)) | {self.n - 1})

    def find_cuts(self):
        s = np.stack(self.sig).astype(np.float32)
        if len(s) < 4:
            return
        d = np.abs(np.diff(s, axis=0)).mean((1, 2, 3))
        h = np.stack([np.concatenate([np.histogram(f[..., c], 16, (0, 256))[0] for c in range(3)]) for f in s])
        h = h / h.sum(1, keepdims=True)
        hd = np.abs(np.diff(h, axis=0)).sum(1)
        base = median_filter(d, 9)
        self.cuts = [int(i) + 1 for i in np.where((hd > 0.55) & (d > 14) & (d > 4 * base + 4))[0]]


class Track:
    def __init__(self):
        self.marks = []
        self.levels = None
        self.masks = {}
        self.scores = {}
        self.pairs = {}
        self.anchor_obs = {}
        self.support = None


class Tracker:
    slip_region = 0.012
    slip_detail = 0.002
    mask_region = 0.022
    mask_detail = 0.035

    def __init__(self, seg, pts):
        self.seg = seg
        self.pts = pts
        self.lock = pts.guard

    def ensure_feats(self, clip, idx, cancelled=lambda: False):
        while True:
            if cancelled():
                raise media.Cancelled()
            with clip.mutex:
                part = [i for i in idx if i not in clip.seg_feats][:8]
                if not part:
                    return
                miss = [i for i in part if i not in clip.seg_rgb]
                if miss:
                    for j, f in media.iterate(clip.path, clip.times[miss], cancelled):
                        clip.seg_rgb[miss[j]] = media.small_rgb(f, SG, SG)
                with self.lock:
                    fs = self.seg.encode(np.stack([clip.seg_rgb[i] for i in part]))
                for i, f in zip(part, fs):
                    clip.seg_feats[i] = f
                    clip.seg_rgb.pop(i, None)
            time.sleep(0.002)

    def _neighbors(self, clip, frame, k):
        g = [i for i in clip.grid if i != frame]
        before = [i for i in g if i < frame][-k:]
        after = [i for i in g if i > frame][:k]
        return sorted(before + [frame] + after)

    def inspect(self, clip, frame, x, y, box=None, expected=None):
        idx = self._neighbors(clip, frame, 3)
        self.ensure_feats(clip, idx)
        feats = [clip.seg_feats[i] for i in idx]
        k = idx.index(frame)
        with self.lock:
            cand, iou = self.seg.candidates(feats[k], (x, y), box)
            m, s = self.seg.propagate(feats, {k: cand}, 0, len(idx) - 1)
        asp = clip.W / clip.H
        out = []
        for c in range(len(cand)):
            sizes, inside, conf = [], [], []
            for j in range(len(idx)):
                r = region_stats(m[j][c]) if s[j][c] > 0 else None
                if r is None:
                    continue
                if j != k:
                    sizes.append(np.sqrt(r["area"] * asp))
                    px = (r["x1"] - r["x0"]) * 0.35
                    py = (r["y1"] - r["y0"]) * 0.35
                    inside.append(r["x0"] - px <= x <= r["x1"] + px and r["y0"] - py <= y <= r["y1"] + py)
                    conf.append(1 / (1 + np.exp(-s[j][c] / 3)))
            seed = region_stats(cand[c])
            if seed is None:
                continue
            size = float(np.median(sizes)) if sizes else float(np.sqrt(seed["area"] * asp))
            spread = float(np.std(np.log(np.maximum(sizes, 1e-4)))) if len(sizes) > 1 else 0.0
            stable = (np.mean(inside) if inside else 1.0) * (np.mean(conf) if conf else 0.5) * np.exp(-3 * spread)
            out.append({"seed": cand[c], "iou": float(iou[c]), "size": size, "stable": float(stable)})
        out.sort(key=lambda r: r["size"])
        merged = []
        for r in out:
            if merged and r["size"] < merged[-1]["size"] * 1.18:
                if r["iou"] * r["stable"] > merged[-1]["iou"] * merged[-1]["stable"]:
                    merged[-1] = r
            else:
                merged.append(r)
        if not merged:
            return None
        if expected is not None:
            pick = lambda e: min(merged, key=lambda r: abs(np.log(r["size"] / max(e, 1e-4))) - 0.3 * r["stable"])
            return [pick(expected[0]), pick(expected[1])]
        self.last = [(round(r["size"] * clip.H), round(r["iou"], 2), round(r["stable"], 2)) for r in merged]
        usable = [r for r in merged if r["stable"] > 0.25] or merged
        detail = max(usable, key=lambda r: (0.35 + r["iou"]) * r["stable"] * (0.6 if r["size"] < 0.03 else 1.0))
        region = detail
        for r in usable:
            if detail["size"] * 1.18 < r["size"] <= min(detail["size"] * 3.4, 0.62) and r["stable"] > 0.6 * detail["stable"]:
                region = r
        return [detail, region]

    def run(self, clip, track, lo, hi, progress=lambda f, s: None, cancelled=lambda: False):
        frames = sorted({m["frame"] for m in track.marks if lo <= m["frame"] <= hi})
        g = sorted({i for i in clip.grid if lo <= i <= hi} | set(frames) | {lo, hi})
        progress(0.02, "Finding the target")
        self.ensure_feats(clip, g, cancelled)
        progress(0.25, "Finding the target")
        seeds = {}
        for m in track.marks:
            if m["frame"] in frames:
                seeds[g.index(m["frame"])] = torch.stack([m["levels"][0]["seed"], m["levels"][1]["seed"]])
        done = [0]

        def tick():
            if cancelled():
                raise media.Cancelled()
            done[0] += 1
            if done[0] % 4 == 0:
                progress(0.25 + 0.3 * done[0] / len(g), "Finding the target")

        with self.lock:
            masks, scores = self.seg.propagate([clip.seg_feats[i] for i in g], seeds, 0, len(g) - 1, tick)
        for i in list(track.masks):
            if lo <= i <= hi:
                track.masks.pop(i)
                track.scores.pop(i)
        marked = {m["frame"]: m for m in track.marks}
        for j, i in enumerate(g):
            if i in marked:
                lv = marked[i]["levels"]
                track.masks[i] = torch.stack([lv[0]["seed"].cpu().float(), lv[1]["seed"].cpu().float()])
            else:
                track.masks[i] = masks[j]
            track.scores[i] = scores[j]
        progress(0.56, "Measuring motion")
        self._points(clip, track, lo, hi, progress, cancelled)
        track.support = None

    def _coarse(self, clip, track, level):
        keys, val, size = [], [], []
        asp = clip.W / clip.H
        marked = {m["frame"] for m in track.marks}
        for i in sorted(track.masks):
            if i in marked and len(track.masks) > 1:
                continue
            if track.scores[i][level] <= 0:
                continue
            r = region_stats(track.masks[i][level])
            if r is None:
                continue
            keys.append(i)
            val.append((r["cx"] * clip.W, r["cy"] * clip.H))
            size.append(np.sqrt(r["area"] * asp) * clip.H)
        return np.array(keys), np.array(val).reshape(-1, 2), np.array(size)

    def _windows(self, clip, track):
        t = np.arange(clip.n)
        k, v, s = self._coarse(clip, track, 1)
        if len(k) == 0:
            m = track.marks[0]
            k = np.array([m["frame"]])
            v = np.array([[m["x"] * clip.W, m["y"] * clip.H]])
            s = np.array([max(m["levels"][1]["size"] * clip.H, 40.0)])
        c = np.stack([np.interp(t, k, v[:, 0]), np.interp(t, k, v[:, 1])], 1)
        s = np.interp(t, k, median_filter(s, 3) if len(s) > 2 else s)
        full = min(clip.W, clip.H)
        win = np.clip(gaussian_filter1d(s, 3) * 3.0, 0.2 * full, full)
        c = gaussian_filter1d(c, 1.0, axis=0)
        x0 = np.clip(c[:, 0] - win / 2, 0, clip.W - win)
        y0 = np.clip(c[:, 1] - win / 2, 0, clip.H - win)
        return x0, y0, win, c, s

    def _samples(self, clip, track, i, count=22):
        m = track.masks[i][1][None, None]
        b = F.interpolate(m, (GH, GW), mode="bilinear", align_corners=False)[0, 0].numpy() > 0
        e = binary_erosion(b, iterations=1)
        b = e if e.sum() > 12 else b
        ys, xs = np.where(b)
        if len(xs) < 3:
            return np.zeros((0, 2))
        p = np.stack([(xs + 0.5) / GW * clip.W, (ys + 0.5) / GH * clip.H], 1)
        sel = [int(np.argmin(((p - p.mean(0)) ** 2).sum(1)))]
        d = ((p - p[sel[0]]) ** 2).sum(1)
        while len(sel) < min(count, len(p)):
            j = int(np.argmax(d))
            if d[j] < 4:
                break
            sel.append(j)
            d = np.minimum(d, ((p - p[j]) ** 2).sum(1))
        return p[sel]

    def _points(self, clip, track, lo, hi, progress, cancelled):
        x0, y0, win, c, s = self._windows(clip, track)
        track.size = s
        L = hi - lo + 1
        rng = np.arange(lo, hi + 1)
        lows, highs, buf = [None] * L, [None] * L, []

        def flush():
            if not buf:
                return
            with self.lock:
                a, b = self.pts.encode(np.stack([r for _, r in buf]))
            for q, (j, _) in enumerate(buf):
                lows[j], highs[j] = a[q], b[q]
            buf.clear()

        for j, f in media.iterate(clip.path, clip.times[rng], cancelled):
            i = lo + j
            buf.append((j, media.crop_square(f.to_ndarray(format="rgb24"), x0[i], y0[i], win[i], PT)))
            if len(buf) == 16:
                flush()
                progress(0.56 + 0.28 * j / L, "Measuring motion")
        flush()
        low, high = torch.stack(lows), torch.stack(highs)
        del lows, highs
        gap = max(12, int(round(clip.fps * 0.4)))
        reach = int(round(gap * 1.25))
        marks = [m for m in track.marks if lo <= m["frame"] <= hi]
        refs = {m["frame"]: m for m in marks}
        good = [i for i in track.masks if lo <= i <= hi and track.scores[i][1] > 1.0 and i not in refs]
        for base in range(lo + gap // 2, hi + 1, gap):
            near = [i for i in good if abs(i - base) <= gap // 2]
            if near and all(abs(base - r) > gap // 3 for r in refs):
                refs[max(near, key=lambda i: track.scores[i][1] - 0.15 * abs(i - base))] = None
        for t in list(track.pairs):
            if lo <= t <= hi:
                track.pairs.pop(t)
        for t in list(track.anchor_obs):
            if lo <= t <= hi:
                track.anchor_obs.pop(t)
        acc = {}
        order = sorted(refs)
        for z, r in enumerate(order):
            if cancelled():
                raise media.Cancelled()
            m = refs[r]
            pts = self._samples(clip, track, r)
            if m is not None:
                a = np.array([[m["x"] * clip.W, m["y"] * clip.H]])
                rad = max(m["levels"][0]["size"] * clip.H * 0.3, 5)
                ring = a + rad * np.array([[1, 0], [-1, 0], [0, 1], [0, -1], [0.7, 0.7], [-0.7, 0.7], [0.7, -0.7], [-0.7, -0.7]])
                pts = np.concatenate([a, ring, pts])
            if len(pts) < 3:
                continue
            u = (pts - [x0[r], y0[r]]) * PT / win[r]
            keep = ((u > 1) & (u < PT - 1)).all(1)
            if m is not None:
                keep[0] = True
            if m is None and keep.sum() < 3:
                continue
            u = u[keep]
            a0 = max(lo, r - (reach * 2 if m is not None else reach))
            a1 = min(hi, r + (reach * 2 if m is not None else reach))
            with self.lock:
                xy, vis = self.pts.track(low[a0 - lo : a1 - lo + 1], high[a0 - lo : a1 - lo + 1], r - a0, u)
            f = np.arange(a0, a1 + 1)
            full = xy * (win[f] / PT)[None, :, None] + np.stack([x0[f], y0[f]], 1)[None]
            near = np.exp(-(((f - r) / reach) ** 2))
            for t in range(a0, a1):
                w = np.minimum(vis[:, t - a0], vis[:, t - a0 + 1]) * near[t - a0]
                ok = w > 0.3
                if ok.any():
                    acc.setdefault(t, []).append((full[ok, t - a0], full[ok, t - a0 + 1], w[ok]))
            if m is not None:
                for t in f:
                    track.anchor_obs.setdefault(int(t), []).append((full[0, t - a0], float(vis[0, t - a0]), r))
            progress(0.84 + 0.13 * (z + 1) / len(order), "Refining the path")
        for t, parts in acc.items():
            track.pairs[t] = tuple(np.concatenate([p[q] for p in parts]) for q in range(3))

    def solve(self, clip, track, mode="region"):
        n = clip.n
        level = 1 if mode == "region" else 0
        t = np.arange(n)
        asp = clip.W / clip.H
        marks = {m["frame"]: np.array([m["x"] * clip.W, m["y"] * clip.H]) for m in track.marks}
        k, c, s = self._coarse(clip, track, level)
        kr, cr, sr = self._coarse(clip, track, 1)
        if len(kr) == 0:
            kr, cr, sr = np.array(sorted(marks)), np.array([marks[f] for f in sorted(marks)]), np.full(len(marks), 60.0)
        base = np.stack([np.interp(t, kr, cr[:, a]) for a in (0, 1)], 1)
        size = np.interp(t, kr, median_filter(sr, 3) if len(sr) > 2 else sr)

        vel = np.zeros((n, 2))
        wv = np.zeros(n)
        cnt = np.zeros(n)
        logs = np.zeros(n)
        for a in range(n - 1):
            if a + 1 in clip.cuts or a not in track.pairs:
                continue
            p, q, w = track.pairs[a]
            d = q - p
            rel = (p - base[a]) / max(size[a], 8)
            focus = np.exp(-0.5 * (np.linalg.norm(rel, axis=1) / (1.2 if level else 0.7)) ** 2) + 0.05
            w = w * focus
            v, z = np.median(d, axis=0), 0.0
            for _ in range(6):
                e = np.linalg.norm(d - v - z * rel, axis=1)
                sc = max(1.4826 * np.median(e), 0.35)
                h = w / (1 + (e / (2 * sc)) ** 2) ** 2
                sw = h.sum()
                if sw < 1e-6:
                    break
                v = (h[:, None] * (d - z * rel)).sum(0) / sw
                den = (h * (rel**2).sum(1)).sum() + 4.0
                z = (h[:, None] * rel * (d - v)).sum() / den
            e = np.linalg.norm(d - v - z * rel, axis=1)
            sc = max(1.4826 * np.median(e), 0.35)
            inl = (e < 3 * sc) * w
            vel[a] = v
            cnt[a] = inl.sum()
            logs[a] = np.clip(z / max(size[a], 8), -0.2, 0.2)
            slip = (self.slip_region if level else self.slip_detail) * size[a]
            wv[a] = inl.sum() / (inl.sum() + 1.0) / ((0.35 + 0.35 * sc) ** 2 + slip**2)

        obs, wo = np.zeros((n, 2)), np.zeros(n)
        first = min(marks) if marks else 0

        def offsets(kk, cc, ss):
            res = {}
            for f, a in marks.items():
                near = np.argsort(np.abs(kk - f))[:4]
                vals = []
                for j in near:
                    i = int(kk[j])
                    if abs(i - f) > clip.fps * 0.35:
                        continue
                    lo_, hi_ = min(i, f), max(i, f)
                    if any(lo_ < cu <= hi_ for cu in clip.cuts):
                        continue
                    shift = vel[lo_:hi_].sum(0) * (1 if i >= f else -1)
                    vals.append((a + shift - cc[j]) / max(ss[j], 6))
                if vals:
                    res[f] = np.median(vals, axis=0)
            if not res:
                return None
            fs = sorted(res)
            return np.stack([np.interp(t, fs, [res[f][q] for f in fs]) for q in (0, 1)], 1)

        def region_obs(kk, cc, ss, lv, penal):
            off = offsets(kk, cc, ss)
            if off is None:
                off = np.zeros((n, 2))
            sm = np.exp(median_filter(np.log(np.maximum(ss, 3)), 5)) if len(ss) > 4 else ss
            env = np.exp(median_filter(np.log(np.maximum(ss, 3)), min(9, len(ss) | 1))) if len(ss) > 4 else ss
            for j, i in enumerate(kk):
                i = int(i)
                r = region_stats(track.masks[i][lv])
                edge = min(r["x0"], 1 - r["x1"]) <= 0.004 or min(r["y0"], 1 - r["y1"]) <= 0.006
                hole = max(0.0, np.log(env[j] / max(ss[j], 3)))
                sig = ((self.mask_region if lv else self.mask_detail) + 0.55 * max(hole - 0.05, 0) + (0.22 if edge else 0)) * sm[j] + 0.8
                sig *= penal * (1 + max(0.0, 2.0 - track.scores[i][lv]))
                w = 1 / sig**2
                if w > wo[i] * 1.5:
                    obs[i] = cc[j] + off[i] * sm[j]
                    wo[i] = w

        if len(kr):
            region_obs(kr, cr, sr, 1, 1.0 if level else 5.0)
        if not level and len(k):
            region_obs(k, c, s, 0, 1.0)

        if not level or len(kr) < 3:
            for i, lst in track.anchor_obs.items():
                b = max(lst, key=lambda o: o[1] * np.exp(-abs(i - o[2]) / (clip.fps * 2)))
                if b[1] > 0.6 and not any(min(i, b[2]) < cu <= max(i, b[2]) for cu in clip.cuts):
                    ref = obs[i] if wo[i] > 0 else base[i]
                    if np.linalg.norm(b[0] - ref) < 0.6 * max(size[i], 12):
                        w = b[1] ** 2 / (1.0 + 0.012 * size[i]) ** 2
                        obs[i] = (obs[i] * wo[i] + b[0] * w) / (wo[i] + w)
                        wo[i] += w

        for f, a in marks.items():
            obs[f], wo[f] = a, 1e6

        acc_w = np.full(n, 1 / (0.09 * clip.H / clip.fps * 0.35 + 0.6) ** 2)
        for cu in clip.cuts:
            for q in (cu - 1, cu):
                if 0 <= q < n:
                    acc_w[q] = 0
        robust = np.ones(n)
        rv = np.ones(n)
        x = obs.copy()
        for _ in range(8):
            ab = np.zeros((3, n))
            rhs = np.zeros((n, 2))
            w = wo * robust + 1e-7
            ab[2] += w
            rhs += w[:, None] * np.where(wo[:, None] > 0, obs, base)
            v = wv * rv
            i = np.arange(n - 1)
            ab[2, i] += v[i]
            ab[2, i + 1] += v[i]
            ab[1, i + 1] -= v[i]
            rhs[i] -= v[i, None] * vel[i]
            rhs[i + 1] += v[i, None] * vel[i]
            a = acc_w[1:-1] * np.where(wv[:-2] + wv[1:-1] > 1e-3, 0.02, 1.0)
            j = np.arange(n - 2)
            ab[2, j] += a
            ab[2, j + 1] += 4 * a
            ab[2, j + 2] += a
            ab[1, j + 1] -= 2 * a
            ab[1, j + 2] -= 2 * a
            ab[0, j + 2] += a
            x = solveh_banded(ab, rhs)
            e = np.linalg.norm(x - obs, axis=1) * np.sqrt(wo)
            robust = np.where(np.isin(t, list(marks)), 1.0, 1 / (1 + (e / 2.5) ** 2))
            ev = np.linalg.norm(np.diff(x, axis=0) - vel[:-1], axis=1) * np.sqrt(wv[:-1])
            rv[:-1] = 1 / (1 + (ev / 4) ** 2)

        present = np.zeros(n)
        si = np.array(sorted(track.scores))
        if len(si):
            present = np.interp(t, si, [np.clip((track.scores[i][1] + 1) / 4, 0, 1) for i in si])
            if not level:
                present = np.maximum(present * 0.55, np.interp(t, si, [np.clip((track.scores[i][0] + 1) / 4, 0, 1) for i in si]))
        support = np.concatenate([[0], cnt[:-1]]) + cnt
        flow = np.clip(support / 5.0, 0, 1)
        conf = np.clip(0.72 * present + 0.28 * flow, 0, 1)
        conf[present < 0.3] = np.minimum(conf[present < 0.3], 0.3)
        for f in marks:
            conf[f] = 1.0
        status = np.where(conf >= 0.5, OK, ESTIMATED)
        limit = int(round(clip.fps * 0.5))
        i = 0
        while i < n:
            if status[i] != OK:
                j = i
                while j < n and status[j] != OK:
                    j += 1
                open_end = i == 0 or j == n
                crosses = any(i <= cu <= j for cu in clip.cuts)
                if j - i > (limit // 2 if open_end else limit) or crosses:
                    status[i:j] = LOST
                i = j
            else:
                i += 1
        for cu in clip.cuts:
            after = [m for m in marks if m >= cu]
            before = [m for m in marks if m < cu]
            seg_hi = min([q for q in clip.cuts if q > cu], default=n)
            seg_lo = max([q for q in clip.cuts if q < cu], default=0)
            if not any(cu <= m < seg_hi for m in after) and before and first < cu:
                status[cu:seg_hi] = LOST
                conf[cu:seg_hi] = np.minimum(conf[cu:seg_hi], 0.35)
            if not any(seg_lo <= m < cu for m in before) and first >= cu:
                status[seg_lo:cu] = LOST
                conf[seg_lo:cu] = np.minimum(conf[seg_lo:cu], 0.35)
        out = (x[:, 0] < -0.02 * clip.W) | (x[:, 0] > 1.02 * clip.W) | (x[:, 1] < -0.02 * clip.H) | (x[:, 1] > 1.02 * clip.H)
        x[:, 0] = np.clip(x[:, 0], 0, clip.W)
        x[:, 1] = np.clip(x[:, 1], 0, clip.H)
        return {"xy": x, "conf": conf, "status": status, "size": size, "offscreen": out, "obs": obs, "wo": wo, "vel": vel, "wv": wv}
