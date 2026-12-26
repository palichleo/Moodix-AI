# Taken from TRELLIS (https://github.com/microsoft/TRELLIS, commit 193e050): trellis/pipelines/
# trellis_image_to_3d.py.
# Copyright (c) Microsoft Corporation. MIT License: see runner/trellis/LICENSE.
# Changed for Axolithe (30/11/2026): the steps of TrellisImageTo3DPipeline.run as functions given their networks
# (each network is loaded for its step and let go after it: runner/pipelines/trellis.py); the background is cut
# beforehand by runner/objects/cutout.py (no rembg); the noise comes from a generator of its own on the
# processor, seeded as torch.manual_seed seeded TRELLIS's (the same numbers); no torchvision; one object, a mesh
# only. (0.6.575) One image or several views of the same object (run_multi_image, mode « multidiffusion »).
"""The steps of TRELLIS from an image without background to a mesh."""

import numpy as np
import torch
import torch.nn.functional as F

from runner.trellis import sparse as sp

SIDE = 518
MEAN = (0.485, 0.456, 0.406)
STD = (0.229, 0.224, 0.225)


def preprocess_image(image):
    """An RGBA image whose background is transparent → the object centred in a square of 518 px, on black (the
    colours multiplied by the alpha), as TRELLIS gives it to DINOv2."""
    from PIL import Image

    output_np = np.array(image)
    alpha = output_np[:, :, 3]
    bbox = np.argwhere(alpha > 0.8 * 255)
    if not bbox.shape[0]:
        raise ValueError('No object is left once the background is cut')
    bbox = np.min(bbox[:, 1]), np.min(bbox[:, 0]), np.max(bbox[:, 1]), np.max(bbox[:, 0])
    center = (bbox[0] + bbox[2]) / 2, (bbox[1] + bbox[3]) / 2
    size = max(bbox[2] - bbox[0], bbox[3] - bbox[1])
    size = int(size * 1.2)
    bbox = center[0] - size // 2, center[1] - size // 2, center[0] + size // 2, center[1] + size // 2
    output = image.crop(bbox)
    output = output.resize((SIDE, SIDE), Image.Resampling.LANCZOS)
    output = np.array(output).astype(np.float32) / 255
    output = output[:, :, :3] * output[:, :, 3:4]
    return Image.fromarray((output * 255).astype(np.uint8))


@torch.no_grad()
def get_cond(dinov2, images, device):
    """The conditions of the two samplings: the patch tokens of DINOv2 normalised, a row for each image (one, or
    several views of the same object: 0.6.575), and zeros of the shape of one row."""
    from PIL import Image

    if not isinstance(images, (list, tuple)):
        images = [images]
    rows = []
    for image in images:
        image = image.resize((SIDE, SIDE), Image.LANCZOS)
        pixels = torch.from_numpy(np.array(image.convert('RGB')).astype(np.float32) / 255).permute(2, 0, 1).float()
        rows.append(pixels)
    pixels = torch.stack(rows).to(device)
    mean = torch.tensor(MEAN, device=device).view(1, 3, 1, 1)
    std = torch.tensor(STD, device=device).view(1, 3, 1, 1)
    pixels = (pixels - mean) / std
    features = dinov2.prenorm(pixels)
    cond = F.layer_norm(features, features.shape[-1:])
    return dict(cond=cond, neg_cond=torch.zeros_like(cond[:1]))


@torch.no_grad()
def sample_sparse_structure(flow_model, sampler, params, cond, generator, device, step=None):
    """The latent of the occupancy (8 × 16³), sampled from noise: decoded by `decode_structure`."""
    reso = flow_model.resolution
    noise = torch.randn(1, flow_model.in_channels, reso, reso, reso, generator=generator).to(device)
    return sampler.sample(flow_model, noise, **cond, **params, step=step)


@torch.no_grad()
def decode_structure(decoder, z_s):
    """The occupied voxels of 64³, as coordinates [N, 4] (batch, x, y, z)."""
    return torch.argwhere(decoder(z_s) > 0)[:, [0, 2, 3, 4]].int()


@torch.no_grad()
def sample_slat(flow_model, sampler, params, normalization, cond, coords, generator, device, step=None):
    """The structured latent: 8 values on each voxel, sampled from noise, then denormalised."""
    noise = sp.SparseTensor(
        feats=torch.randn(coords.shape[0], flow_model.in_channels, generator=generator).to(device),
        coords=coords,
    )
    slat = sampler.sample(flow_model, noise, **cond, **params, step=step)
    std = torch.tensor(normalization['std'])[None].to(slat.device)
    mean = torch.tensor(normalization['mean'])[None].to(slat.device)
    return slat * std + mean
