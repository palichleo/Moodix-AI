# Taken from TRELLIS.2 (https://github.com/microsoft/TRELLIS.2, commit 75fbf01): trellis2/pipelines/samplers/
# {flow_euler,classifier_free_guidance_mixin,guidance_interval_mixin}.py.
# Copyright (c) Microsoft Corporation. MIT License: see runner/trellis2/LICENSE.
# Changed for Axolithe (2/12/2026): one sampler (Euler, classifier-free guidance inside an interval of times, with
# the rescale of TRELLIS.2: the one its three samplings use), without tqdm nor easydict; the predictions of x_0
# and of the noise at each step are no longer made nor kept (unread by the pipeline); a function is told of each
# step. Several images of one object (a row of `cond` each): the predictions made with each are averaged at every
# step, as runner/trellis/samplers.py does for TRELLIS (its mode « multidiffusion »); TRELLIS.2 has no such mode.
"""Euler sampling of a flow-matching model, with classifier-free guidance in an interval of times."""

import numpy as np
import torch


class FlowEulerGuidanceIntervalSampler:
    def __init__(self, sigma_min: float):
        self.sigma_min = sigma_min

    def _pred_to_xstart(self, x_t, t, pred):
        return (1 - self.sigma_min) * x_t - (self.sigma_min + (1 - self.sigma_min) * t) * pred

    def _xstart_to_pred(self, x_t, t, x_0):
        return ((1 - self.sigma_min) * x_t - x_0) / (self.sigma_min + (1 - self.sigma_min) * t)

    def _model(self, model, x_t, t, cond, **kwargs):
        t = torch.tensor([1000 * t] * x_t.shape[0], device=x_t.device, dtype=torch.float32)
        return model(x_t, t, cond, **kwargs)

    def _conditioned(self, model, x_t, t, cond, **kwargs):
        """The prediction with the image; with several images of the same object (`cond` of one row each), the
        mean of the predictions made with each."""
        if cond.shape[0] == 1:
            return self._model(model, x_t, t, cond, **kwargs)
        pred = self._model(model, x_t, t, cond[:1], **kwargs)
        for index in range(1, cond.shape[0]):
            pred = pred + self._model(model, x_t, t, cond[index:index + 1], **kwargs)
        return pred * (1 / cond.shape[0])

    def _inference_model(self, model, x_t, t, cond, neg_cond, guidance_strength, guidance_interval,
                         guidance_rescale=0.0, **kwargs):
        if not guidance_interval[0] <= t <= guidance_interval[1]:
            guidance_strength = 1
        if guidance_strength == 1:
            return self._conditioned(model, x_t, t, cond, **kwargs)
        if guidance_strength == 0:
            return self._model(model, x_t, t, neg_cond, **kwargs)
        pred_pos = self._conditioned(model, x_t, t, cond, **kwargs)
        pred_neg = self._model(model, x_t, t, neg_cond, **kwargs)
        pred = guidance_strength * pred_pos + (1 - guidance_strength) * pred_neg
        if guidance_rescale > 0:
            # The prediction of x_0 brought back to the spread of the one with the image alone, in part.
            x_0_pos = self._pred_to_xstart(x_t, t, pred_pos)
            x_0_cfg = self._pred_to_xstart(x_t, t, pred)
            std_pos = x_0_pos.std(dim=list(range(1, x_0_pos.ndim)), keepdim=True)
            std_cfg = x_0_cfg.std(dim=list(range(1, x_0_cfg.ndim)), keepdim=True)
            x_0_rescaled = x_0_cfg * (std_pos / std_cfg)
            x_0 = guidance_rescale * x_0_rescaled + (1 - guidance_rescale) * x_0_cfg
            pred = self._xstart_to_pred(x_t, t, x_0)
        return pred

    @torch.no_grad()
    def sample(self, model, noise, cond, neg_cond, steps: int = 50, rescale_t: float = 1.0,
               guidance_strength: float = 3.0, guidance_interval=(0.0, 1.0), guidance_rescale: float = 0.0,
               step=None, **kwargs):
        """The sample at t = 0, from `noise` at t = 1 (a tensor or a sparse tensor). `kwargs` go to the model
        (concat_cond for the texture). `step(done, total)` is called after each step."""
        sample = noise
        t_seq = np.linspace(1, 0, steps + 1)
        t_seq = rescale_t * t_seq / (1 + (rescale_t - 1) * t_seq)
        t_seq = t_seq.tolist()
        t_pairs = list((t_seq[i], t_seq[i + 1]) for i in range(steps))
        for index, (t, t_prev) in enumerate(t_pairs):
            pred_v = self._inference_model(model, sample, t, cond, neg_cond, guidance_strength, guidance_interval,
                                           guidance_rescale, **kwargs)
            sample = sample - (t - t_prev) * pred_v
            if step is not None:
                step(index + 1, steps)
        return sample
