import threading

import numpy as np
import torch

from .tapir import tapir_model

SIZE = 256


class PointTracker:
    def __init__(self, checkpoint, device):
        self.device = device
        self.guard = threading.Lock()
        self.amp = device == "mps"
        m = tapir_model.TAPIR(pyramid_level=1)
        m.load_state_dict(torch.load(checkpoint, map_location="cpu", weights_only=True))
        m.feature_extractor_chunk_size = 0
        self.model = m.eval().to(device)
        self.dtype = torch.float16 if self.amp else torch.float32

    @torch.inference_mode()
    def encode(self, rgb):
        x = torch.from_numpy(rgb).to(self.device).float()[None] / 127.5 - 1
        with torch.autocast(self.device, dtype=torch.float16, enabled=self.amp):
            g = self.model.get_feature_grids(x, False, [(SIZE, SIZE)])
        return g.lowres[0][0].to(self.dtype), g.hires[0][0].to(self.dtype)

    @torch.inference_mode()
    def track(self, low, high, ref, pts):
        low = low.float()[None]
        high = high.float()[None]
        n = low.shape[1]
        grids = tapir_model.FeatureGrids((low, low), (high, high), ((SIZE, SIZE), (SIZE, SIZE)))
        q = torch.tensor([[ref, p[1], p[0]] for p in pts], dtype=torch.float32, device=self.device)[None]
        shape = torch.empty((1, n, SIZE, SIZE, 3), device="meta")
        qf = self.model.get_query_features(shape, False, q, grids)
        out = self.model.estimate_trajectories((SIZE, SIZE), False, grids, qf, q, 64)
        xy = out["tracks"][-1][0].cpu().numpy()
        vis = (torch.sigmoid(-out["occlusion"][-1]) * torch.sigmoid(-out["expected_dist"][-1]))[0].cpu().numpy()
        return xy.astype(np.float64), vis.astype(np.float64)
