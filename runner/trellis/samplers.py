# Taken from TRELLIS (https://github.com/microsoft/TRELLIS, commit 193e050): trellis/pipelines/samplers/
# {flow_euler,guidance_interval_mixin}.py.
# Copyright (c) Microsoft Corporation. MIT License: see runner/trellis/LICENSE.
# Changed for Axolithe (30/11/2026): one sampler (Euler, with classifier-free guidance inside an interval of times,
# the one of TRELLIS-image-large), without tqdm nor easydict; the predictions of x_0 and of the noise at each step
# are no longer made nor kept (TRELLIS listed them all, unread by the pipeline); a function is told of each step.
# (sigma_min only served them: the steps follow the predicted velocity alone, as in TRELLIS.)
# (0.6.575) Several images of one object: the predictions of each averaged at every step (_conditioned), as
# trellis/pipelines/trellis_image_to_3d.py does with mode='multidiffusion'.
"""Euler sampling of a flow-matching model, with classifier-free guidance in an interval of times."""

import numpy as np
import torch


class FlowEulerGuidanceIntervalSampler:
    def __init__(self, sigma_min: float):
        self.sigma_min = sigma_min

    def _model(self, model, x_t, t, cond):
        t = torch.tensor([1000 * t] * x_t.shape[0], device=x_t.device, dtype=torch.float32)
        if cond is not None and cond.shape[0] == 1 and x_t.shape[0] > 1:
            cond = cond.repeat(x_t.shape[0], *([1] * (len(cond.shape) - 1)))
        return model(x_t, t, cond)

    def _conditioned(self, model, x_t, t, cond):
        """(0.6.575) Several images of the same object (`cond` of one row each, one sample): the mean of the
        predictions made with each, at every step, as TRELLIS does in its mode « multidiffusion » of
        run_multi_image. One image: its prediction, as before."""
        if cond.shape[0] == 1 or x_t.shape[0] != 1:
            return self._model(model, x_t, t, cond)
        pred = self._model(model, x_t, t, cond[:1])
        for index in range(1, cond.shape[0]):
            pred = pred + self._model(model, x_t, t, cond[index:index + 1])
        return pred * (1 / cond.shape[0])

    def _inference_model(self, model, x_t, t, cond, neg_cond, cfg_strength, cfg_interval):
        if cfg_interval[0] <= t <= cfg_interval[1]:
            pred = self._conditioned(model, x_t, t, cond)
            neg_pred = self._model(model, x_t, t, neg_cond[:1])
            return (1 + cfg_strength) * pred - cfg_strength * neg_pred
        else:
            return self._conditioned(model, x_t, t, cond)

    @torch.no_grad()
    def sample(self, model, noise, cond, neg_cond, steps: int = 50, rescale_t: float = 1.0,
               cfg_strength: float = 3.0, cfg_interval=(0.0, 1.0), step=None):
        """The sample at t = 0, from `noise` at t = 1. `step(done, total)` is called after each step."""
        sample = noise
        t_seq = np.linspace(1, 0, steps + 1)
        t_seq = rescale_t * t_seq / (1 + (rescale_t - 1) * t_seq)
        t_pairs = list((t_seq[i], t_seq[i + 1]) for i in range(steps))
        for index, (t, t_prev) in enumerate(t_pairs):
            pred_v = self._inference_model(model, sample, t, cond, neg_cond, cfg_strength, cfg_interval)
            sample = sample - (t - t_prev) * pred_v
            if step is not None:
                step(index + 1, steps)
        return sample
