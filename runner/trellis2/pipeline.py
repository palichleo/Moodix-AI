# Taken from TRELLIS.2 (https://github.com/microsoft/TRELLIS.2, commit 75fbf01): trellis2/pipelines/
# trellis2_image_to_3d.py, trellis2/modules/image_feature_extractor.py (DinoV3FeatureExtractor.__call__) and
# trellis2/representations/mesh/base.py (MeshWithVoxel.query_attrs).
# Copyright (c) Microsoft Corporation. MIT License: see runner/trellis2/LICENSE.
# Changed for Moodix (2/12/2026): the steps of Trellis2ImageTo3DPipeline.run as functions given their networks
# (each network is loaded for its step and let go after it: runner/pipelines/trellis2.py); the background is cut
# beforehand (runner/objects/cutout.py: no BiRefNet here); the noise comes from a generator of its own on the
# processor, seeded as torch.manual_seed seeded TRELLIS.2's (the same numbers); no torchvision; one object; the
# cascade's decoder that makes the voxels finer is a step of its own (finer_coords) between its two samplings;
# the mesh is returned as the decoder gives it (runner/objects/holes.py closes its holes, as TRELLIS.2 did with
# CuMesh) and the colours as a volume of voxels read by `attributes_at` (no MeshWithVoxel). (Moodix) Several views
# of the same object: a row of conditions each, the sampler averaging their predictions (TRELLIS.2 reads one).
"""The steps of TRELLIS.2 from an image without background to a mesh and its volume of colours."""

import numpy as np
import torch
import torch.nn.functional as F

from runner.trellis2 import mesh
from runner.trellis2 import sparse as sp

MEAN = (0.485, 0.456, 0.406)
STD = (0.229, 0.224, 0.225)
# The largest side TRELLIS.2 keeps of the image it is given.
MAX_SIDE = 1024
# Where the volume of colours keeps each attribute (TRELLIS.2's pbr_attr_layout).
ATTRIBUTES = dict(base_color=slice(0, 3), metallic=slice(3, 4), roughness=slice(4, 5), alpha=slice(5, 6))
# The lowest corner of the cube of the object (z up; its side is 1).
ORIGIN = (-0.5, -0.5, -0.5)


class Subdivisions(list):
    """The subdivisions the decoder of the shape predicted at each doubling of the resolution (logits [N, 8] on
    the voxels of each level), which guide the decoder of the colours; `resolution`: that of the mesh."""

    def __init__(self, subs, resolution):
        super().__init__(subs)
        self.resolution = resolution


class Volume:
    """The volume of colours: voxels `coords` [N, 3] (x, y, z) of a grid of `resolution`³ over the cube of the
    object, their `attrs` [N, 6] (float32; ATTRIBUTES)."""

    def __init__(self, coords, attrs, resolution):
        self.coords = coords
        self.attrs = attrs
        self.resolution = resolution


def preprocess_image(image):
    """An RGBA image whose background is transparent → the object in the square around it (no margin), on black
    (its colours multiplied by the alpha), the image first brought to at most 1024 px a side: what TRELLIS.2 gives
    DINOv3."""
    from PIL import Image

    if image.mode != 'RGBA':
        image = image.convert('RGBA')
    max_size = max(image.size)
    scale = min(1, MAX_SIDE / max_size)
    if scale < 1:
        image = image.resize((int(image.width * scale), int(image.height * scale)), Image.Resampling.LANCZOS)
    output_np = np.array(image)
    alpha = output_np[:, :, 3]
    bbox = np.argwhere(alpha > 0.8 * 255)
    if not bbox.shape[0]:
        raise ValueError('No object is left once the background is cut')
    bbox = np.min(bbox[:, 1]), np.min(bbox[:, 0]), np.max(bbox[:, 1]), np.max(bbox[:, 0])
    center = (bbox[0] + bbox[2]) / 2, (bbox[1] + bbox[3]) / 2
    size = max(bbox[2] - bbox[0], bbox[3] - bbox[1])
    size = int(size * 1)
    bbox = center[0] - size // 2, center[1] - size // 2, center[0] + size // 2, center[1] + size // 2
    output = image.crop(bbox)
    output = np.array(output).astype(np.float32) / 255
    output = output[:, :, :3] * output[:, :, 3:4]
    return Image.fromarray((output * 255).astype(np.uint8))


@torch.no_grad()
def get_cond(encoder, images, resolution, device):
    """The conditions of a sampling at `resolution` (512 or 1024 px): the tokens of DINOv3 (runner/trellis2/
    dinov3.py) layer-normalised, a row for each image (one, or several views of the same object), and zeros of
    the shape of one row."""
    from PIL import Image

    if not isinstance(images, (list, tuple)):
        images = [images]
    mean = torch.tensor(MEAN, dtype=torch.float32, device=device).view(-1, 1, 1)
    std = torch.tensor(STD, dtype=torch.float32, device=device).view(-1, 1, 1)
    rows = []
    for image in images:
        # (one image at a time: at 1024 px DINOv3 reads 4101 tokens)
        image = image.resize((resolution, resolution), Image.LANCZOS)
        pixels = torch.from_numpy(np.array(image.convert('RGB')).astype(np.float32) / 255).permute(2, 0, 1).float()
        pixels = (pixels[None].to(device) - mean) / std
        rows.append(encoder.features(pixels))
    cond = torch.cat(rows)
    return dict(cond=cond, neg_cond=torch.zeros_like(cond[:1]))


def _denormalised(slat, normalization):
    std = torch.tensor(normalization['std'])[None].to(slat.device)
    mean = torch.tensor(normalization['mean'])[None].to(slat.device)
    return slat * std + mean


@torch.no_grad()
def sample_sparse_structure(flow_model, sampler, params, cond, generator, device, step=None):
    """The latent of the occupancy (8 × 16³), sampled from noise: decoded by `decode_structure`."""
    reso = flow_model.resolution
    noise = torch.randn(1, flow_model.in_channels, reso, reso, reso, generator=generator).to(device)
    return sampler.sample(flow_model, noise, **cond, **params, step=step)


@torch.no_grad()
def decode_structure(decoder, z_s, resolution=32):
    """The occupied voxels, as coordinates [N, 4] (batch, x, y, z; int32) at `resolution`³: the decoder of the
    structure (TRELLIS's, runner/trellis/models.py) gives 64³, a block of 2³ of them is occupied at 32 if any of
    its voxels is."""
    decoded = decoder(z_s) > 0
    if resolution != decoded.shape[2]:
        ratio = decoded.shape[2] // resolution
        decoded = F.max_pool3d(decoded.float(), ratio, ratio, 0) > 0.5
    return torch.argwhere(decoded)[:, [0, 2, 3, 4]].int()


@torch.no_grad()
def sample_shape(flow_model, sampler, params, normalization, cond, coords, generator, device, step=None):
    """The latent of the shape: 32 values on each voxel of `coords`, sampled from noise, then de-normalised."""
    noise = sp.SparseTensor(
        feats=torch.randn(coords.shape[0], flow_model.in_channels, generator=generator).to(device),
        coords=coords,
    )
    slat = sampler.sample(flow_model, noise, **cond, **params, step=step)
    return _denormalised(slat, normalization)


@torch.no_grad()
def finer_coords(decoder, slat, normalization=None, resolution=1024, max_tokens=49152, lr_resolution=512):
    """The voxels of the second sampling of the cascade: those of `slat` (the latent of `sample_shape` at
    lr_resolution, as it returns it) made 16 times finer by the decoder of the shape, then brought to a grid of
    resolution // 16. With max_tokens of them or more, the resolution is lowered by 128 and the voxels counted
    again, down to 1024, which TRELLIS.2 keeps whatever their number (so never lowered from 1024). → (coords
    [N, 4] int32, the resolution kept). `normalization` is not read: the latent is given de-normalised."""
    hr_coords = decoder.upsample(slat, upsample_times=4)
    hr_resolution = resolution
    while True:
        quant_coords = torch.cat([
            hr_coords[:, :1],
            ((hr_coords[:, 1:] + 0.5) / lr_resolution * (hr_resolution // 16)).int(),
        ], dim=1)
        coords = quant_coords.unique(dim=0)
        num_tokens = coords.shape[0]
        if num_tokens < max_tokens or hr_resolution == 1024:
            break
        hr_resolution -= 128
    return coords, hr_resolution


@torch.no_grad()
def sample_shape_cascade(flow_lr, flow, decoder, sampler, params, normalization, cond_lr, cond, coords, generator,
                         device, step=None, resolution=1024, max_tokens=49152, lr_resolution=512):
    """The cascade of TRELLIS.2 with its three networks at hand: the latent of the shape at lr_resolution, its
    voxels made finer (`finer_coords`), the latent sampled again on them. → (the latent, the resolution kept)."""
    slat = sample_shape(flow_lr, sampler, params, normalization, cond_lr, coords, generator, device, step)
    coords, resolution = finer_coords(decoder, slat, normalization, resolution, max_tokens, lr_resolution)
    slat = sample_shape(flow, sampler, params, normalization, cond, coords, generator, device, step)
    return slat, resolution


@torch.no_grad()
def sample_texture(flow_model, sampler, params, shape_normalization, normalization, cond, shape_slat, generator,
                   device, step=None):
    """The latent of the colours on the voxels of the shape: sampled from noise beside the latent of the shape
    (normalised again), then de-normalised."""
    std = torch.tensor(shape_normalization['std'])[None].to(shape_slat.device)
    mean = torch.tensor(shape_normalization['mean'])[None].to(shape_slat.device)
    shape_slat = (shape_slat - mean) / std
    channels = flow_model.in_channels - shape_slat.feats.shape[1]
    noise = shape_slat.replace(torch.randn(shape_slat.coords.shape[0], channels, generator=generator).to(device))
    slat = sampler.sample(flow_model, noise, concat_cond=shape_slat, **cond, **params, step=step)
    return _denormalised(slat, normalization)


@torch.no_grad()
def decode_shape(decoder, slat, resolution):
    """The mesh of the shape at `resolution` (512 or 1024): vertices [V, 3] (float32, z up, in the cube [-0.5,
    0.5]³; one per voxel of the finest level, used or not) and faces [F, 3] (int32), as the decoder gives them
    (holes not closed, faces not oriented alike); and the subdivisions that guide the decoder of the colours."""
    decoder.set_resolution(resolution)
    meshes, subs = decoder(slat, return_subs=True)
    vertices, faces = meshes[0]
    return vertices, faces, Subdivisions(subs, resolution)


@torch.no_grad()
def decode_texture(decoder, slat, subs, resolution=None):
    """The volume of colours on the voxels of the mesh: the decoder of the colours guided by the subdivisions of
    `decode_shape`, × 0.5 + 0.5 as TRELLIS.2 (base colour, metal, roughness, alpha: ATTRIBUTES). `resolution`:
    that of the mesh, by default the one the subdivisions keep."""
    if resolution is None:
        resolution = getattr(subs, 'resolution', None)
        if resolution is None:
            raise ValueError('The resolution of the mesh is needed to read the volume of colours')
    voxels = decoder(slat, guide_subs=list(subs)) * 0.5 + 0.5
    return Volume(voxels.coords[:, 1:], voxels.feats, resolution)


@torch.no_grad()
def attributes_at(volume, points):
    """The attributes of the volume at `points` [M, 3] (z up, in the cube [-0.5, 0.5]³) → [M, 6] float32, read
    trilinearly between the voxels (MeshWithVoxel.query_attrs; see mesh.trilinear for the voxels not there)."""
    origin = torch.tensor(ORIGIN, dtype=torch.float32, device=points.device)
    grid = (points - origin) / (1 / volume.resolution)
    return mesh.trilinear(volume.attrs, volume.coords, grid)
