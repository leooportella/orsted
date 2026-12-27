import sys
import unittest
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "engine"))
from hosted_cursor import camera as cam


def geo(n, scale, W=1920, H=1080, mw=1920, mh=1080, **k):
    s = np.broadcast_to(np.asarray(scale, float), (n,))
    g = {"seqW": W, "seqH": H, "mediaW": mw, "mediaH": mh, "fit": 1.0, "scaleX": s, "scaleY": s, "rotation": np.zeros(n), "anchor": np.full((n, 2), 0.5), "position": np.full((n, 2), 0.5), "fps": 60.0}
    g.update(k)
    return g


def sol(xy):
    xy = np.asarray(xy, float)
    return {"xy": xy, "conf": np.ones(len(xy)), "status": np.zeros(len(xy), int)}


class Camera(unittest.TestCase):
    def test_controle_do_briefing(self):
        c = cam.camera(sol([[720, 540]] * 10), geo(10, 200), {"smooth": 0})
        np.testing.assert_allclose(c["pos"][0], [1440, 540])
        np.testing.assert_allclose(c["screen"][0], [960, 540])

    def test_limite_nao_revela_borda(self):
        c = cam.camera(sol([[200, 540]] * 10), geo(10, 200), {"smooth": 0})
        np.testing.assert_allclose(c["pos"][0], [1920, 540])
        self.assertTrue(c["limited"].all())
        d = cam.camera(sol([[200, 540]] * 10), geo(10, 200), {"smooth": 0, "limit": False})
        np.testing.assert_allclose(d["screen"][0], [960, 540])

    def test_escala_animada_sem_borda(self):
        n = 120
        s = np.interp(np.arange(n), [0, 30, 90, 119], [100, 220, 220, 100])
        t = np.arange(n)
        c = cam.camera(sol(np.stack([400 + 9 * t, 500 + 60 * np.sin(t / 9)], 1)), geo(n, s), {"smooth": 60})
        np.testing.assert_allclose(c["pos"][0], [960, 540])
        np.testing.assert_allclose(c["pos"][-1], [960, 540])
        half = np.stack([1920 * s / 200, 1080 * s / 200], 1)
        self.assertTrue((c["pos"] - half <= 1e-6).all())
        self.assertTrue((c["pos"] + half >= np.array([1920, 1080]) - 1e-6).all())

    def test_ancora_e_rotacao(self):
        n = 5
        g = geo(n, 150, anchor=np.full((n, 2), 0.3), rotation=np.full(n, 20.0))
        c = cam.camera(sol([[1000, 400]] * n), g, {"smooth": 0})
        np.testing.assert_allclose(c["screen"][0], [960, 540], atol=1e-6)

    def test_sequencia_vertical(self):
        c = cam.camera(sol([[600, 540]] * 5), geo(5, 178, W=1080, H=1920), {"smooth": 0})
        self.assertAlmostEqual(c["screen"][0][0], 540, places=4)
        self.assertAlmostEqual(c["pos"][0][1], 960, places=4)

    def test_suavizacao_sem_atraso(self):
        n = 120
        t = np.arange(n)
        x = 500 + np.clip(t - 40, 0, 30) * 12.0
        rng = np.random.default_rng(1)
        p = np.stack([x + rng.normal(0, 1.2, n), 540 + rng.normal(0, 1.2, n)], 1)
        c = cam.camera(sol(p), geo(n, 200), {"smooth": 35})
        v = c["view"][:, 0]
        lag = min(range(-6, 7), key=lambda k: np.abs(np.roll(v, -k)[10:-10] - x[10:-10]).sum())
        self.assertEqual(lag, 0)
        self.assertLess(np.abs(np.diff(v[5:35], 2)).mean(), 0.3 * np.abs(np.diff(p[5:35, 0], 2)).mean())
        self.assertLess(np.abs(v - np.clip(x, 480, 1440)).max(), 20)

    def test_corte_nao_e_suavizado(self):
        p = np.concatenate([np.tile([700.0, 540], (30, 1)), np.tile([1200.0, 500], (30, 1))])
        c = cam.camera(sol(p), geo(60, 200), {"smooth": 80}, cuts=[30])
        self.assertLess(abs(c["view"][29][0] - 700), 1)
        self.assertLess(abs(c["view"][30][0] - 1200), 1)

    def test_chaves(self):
        t = np.arange(61)
        pos = np.stack([960 + 300 * np.abs(((t / 12.0) % 2) - 1), np.full(61, 540.0)], 1)
        k = cam.keyframes(pos, 2, cuts=[31], marks=[17])
        for f in (0, 60, 17, 30, 31):
            self.assertIn(f, k)
        lin = np.interp(t, k, pos[k, 0])
        self.assertLess(np.abs(lin - pos[:, 0]).max(), 4.01)
        self.assertEqual(len(cam.keyframes(pos, 1)), 61)

    def test_transicao_nas_pontas(self):
        c = cam.camera(sol([[600, 540]] * 60), geo(60, 200), {"smooth": 0, "rest": [0.5, 0.5], "blendIn": 10, "blendOut": 10})
        self.assertLess(abs(c["pos"][0][0] - 960), 20)
        self.assertAlmostEqual(c["pos"][30][0], 1680, places=3)
        self.assertLess(np.abs(np.diff(c["pos"][:, 0])).max(), 110)


if __name__ == "__main__":
    unittest.main()
