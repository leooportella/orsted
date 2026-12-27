import torch
import torch.nn.functional as F

SIZE = 512
MEAN = (0.485, 0.456, 0.406)
STD = (0.229, 0.224, 0.225)


class Segmenter:
    def __init__(self, checkpoint, device):
        from sam2.build_sam import build_sam2_video_predictor

        self.device = device
        self.amp = device == "mps"
        self.model = build_sam2_video_predictor(
            "configs/sam2.1/sam2.1_hiera_s.yaml",
            checkpoint,
            device=device,
            hydra_overrides_extra=[f"++model.image_size={SIZE}"],
        )
        self.mean = torch.tensor(MEAN, device=device).view(1, 3, 1, 1)
        self.std = torch.tensor(STD, device=device).view(1, 3, 1, 1)
        self.pos = None

    def _amp(self):
        return torch.autocast(self.device, dtype=torch.float16, enabled=self.amp)

    @torch.inference_mode()
    def encode(self, rgb):
        x = torch.from_numpy(rgb).to(self.device).permute(0, 3, 1, 2).float() / 255
        x = (x - self.mean) / self.std
        with self._amp():
            out = self.model.forward_image(x)
        if self.pos is None:
            self.pos = [p[:1].float() for p in out["vision_pos_enc"]]
        dt = torch.float16 if self.amp else torch.float32
        fpn = [f.to(dt) for f in out["backbone_fpn"]]
        return [[f[i : i + 1].clone() for f in fpn] for i in range(len(rgb))]

    def _step(self, feats, idx, out_dict, n, batch, init, points=None, masks=None, reverse=False, memory=True):
        bb = {
            "backbone_fpn": [f.expand(batch, -1, -1, -1) for f in feats],
            "vision_pos_enc": [p.expand(batch, -1, -1, -1) for p in self.pos],
        }
        _, vf, vp, sizes = self.model._prepare_backbone_features(bb)
        cur, sam, _, _ = self.model._track_step(
            idx, init, vf, vp, sizes, points, masks, out_dict, n, reverse, None
        )
        multi, _, ious, low, high, ptr, score = sam
        cur["pred_masks"] = low
        cur["obj_ptr"] = ptr
        cur["object_score_logits"] = score
        self.model._encode_memory_in_output(vf, sizes, points, memory, high, score, cur)
        return cur, multi, ious

    @torch.inference_mode()
    def candidates(self, feats, point=None, box=None):
        co, la = [], []
        if box is not None:
            co += [[box[0], box[1]], [box[2], box[3]]]
            la += [2, 3]
        if point is not None:
            co.append(list(point))
            la.append(1)
        pts = {
            "point_coords": torch.tensor([co], dtype=torch.float32, device=self.device) * SIZE,
            "point_labels": torch.tensor([la], dtype=torch.int32, device=self.device),
        }
        empty = {"cond_frame_outputs": {}, "non_cond_frame_outputs": {}}
        with self._amp():
            _, multi, ious = self._step(feats, 0, empty, 1, 1, True, points=pts, memory=False)
        return multi[0].float(), ious[0].float().cpu().numpy()

    @torch.inference_mode()
    def propagate(self, feats, seeds, lo, hi, tick=lambda: None):
        n = len(feats)
        first = min(seeds)
        batch = len(next(iter(seeds.values())))
        cond = {}
        masks = {}
        scores = {}
        with self._amp():
            for k, m in seeds.items():
                up = F.interpolate(m[:, None].float(), (SIZE, SIZE), mode="bilinear", align_corners=False)
                empty = {"cond_frame_outputs": {}, "non_cond_frame_outputs": {}}
                out, _, _ = self._step(feats[k], k, empty, n, batch, True, masks=(up > 0).float())
                cond[k] = out
                masks[k] = m.float().cpu()
                scores[k] = [10.0] * batch
            for rev in (False, True):
                od = {"cond_frame_outputs": cond, "non_cond_frame_outputs": {}}
                rng = range(first - 1, lo - 1, -1) if rev else range(first + 1, hi + 1)
                for k in rng:
                    if k in seeds:
                        continue
                    tick()
                    out, _, _ = self._step(feats[k], k, od, n, batch, False, reverse=rev)
                    od["non_cond_frame_outputs"][k] = out
                    od["non_cond_frame_outputs"].pop(k + 18 if rev else k - 18, None)
                    masks[k] = out["pred_masks"][:, 0].float().cpu()
                    scores[k] = out["object_score_logits"][:, 0].float().cpu().tolist()
        return masks, scores
