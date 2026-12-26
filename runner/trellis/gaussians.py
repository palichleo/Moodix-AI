# The Gaussians of TRELLIS from the output of its decoder, after TRELLIS (https://github.com/microsoft/TRELLIS, commit
# 193e050): SLatGaussianDecoder.to_representation (trellis/models/structured_latent_vae/decoder_gs.py) and the
# properties of trellis/representations/gaussian/gaussian_model.py (get_xyz, get_scaling, get_opacity, the colour
# of degree 0 of trellis/representations/gaussian/general_utils.py).
# Copyright (c) Microsoft Corporation. MIT License: see runner/trellis/LICENSE.
# Written for Axolithe (0.6.576): `colours_at` reads the colour of the object at points of its surface in the
# Gaussians themselves, without drawing them (TRELLIS drew them from many views with a renderer of its own and baked
# the pictures into a texture: those tools are under licences that do not allow selling them).
"""The Gaussians of an object made by TRELLIS, and the colour they give at points of its surface."""

import math

import torch

# The colour of degree 0 of spherical harmonics (SH2RGB).
C0 = 0.28209479177387814


def _inverse_softplus(x):
    return x + math.log(-math.expm1(-x))


def _inverse_sigmoid(x):
    return math.log(x / (1 - x))


@torch.no_grad()
def from_output(decoder, h):
    """The Gaussians of a batch of one: dict(xyz [G, 3] in the cube of -0.5 to 0.5, as the vertices of the mesh;
    colour [G, 3] in 0..1; scale [G, 3]; rotation [G, 4] (w, x, y, z), unit; opacity [G])."""
    config, count = decoder.rep_config, decoder.rep_config['num_gaussians']
    feats = h.feats.float()
    coords = h.coords[:, 1:].float()
    parts, at = {}, 0
    for name, width in decoder.layout.items():
        parts[name] = feats[:, at:at + count * width].reshape(-1, count, width) * config['lr'][name]
        at += count * width
    offset = parts['_xyz']
    if config['perturb_offset']:
        offset = offset + decoder.offset_perturbation.float()
    offset = torch.tanh(offset) / decoder.resolution * 0.5 * config['voxel_size']
    xyz = ((coords + 0.5) / decoder.resolution).unsqueeze(1) + offset
    if config['scaling_activation'] == 'softplus':
        scale = torch.nn.functional.softplus(parts['_scaling'] + _inverse_softplus(config['scaling_bias']))
    else:
        scale = torch.exp(parts['_scaling'] + math.log(config['scaling_bias']))
    scale = torch.sqrt(scale.square() + config['3d_filter_kernel_size'] ** 2)
    rotation = parts['_rotation'] + torch.tensor([1.0, 0, 0, 0], device=feats.device)
    rotation = torch.nn.functional.normalize(rotation, dim=-1)
    opacity = torch.sigmoid(parts['_opacity'][..., 0] + _inverse_sigmoid(config['opacity_bias']))
    colour = (parts['_features_dc'] * C0 + 0.5).clamp(0, 1)
    flat = lambda t: t.reshape(-1, *t.shape[2:])
    # The aabb of TRELLIS, [-0.5, -0.5, -0.5] and a side of 1.
    return dict(xyz=flat(xyz) - 0.5, colour=flat(colour), scale=flat(scale), rotation=flat(rotation),
                opacity=flat(opacity), voxel=torch.repeat_interleave(torch.arange(coords.shape[0],
                                                                                  device=feats.device), count),
                coords=h.coords[:, 1:].long(), resolution=decoder.resolution)


def _rotations(q):
    """Unit quaternions [G, 4] (w, x, y, z) → rotation matrices [G, 3, 3] (build_rotation of TRELLIS)."""
    w, x, y, z = q.unbind(-1)
    return torch.stack([
        1 - 2 * (y * y + z * z), 2 * (x * y - w * z), 2 * (x * z + w * y),
        2 * (x * y + w * z), 1 - 2 * (x * x + z * z), 2 * (y * z - w * x),
        2 * (x * z - w * y), 2 * (y * z + w * x), 1 - 2 * (x * x + y * y),
    ], -1).reshape(-1, 3, 3)


@torch.no_grad()
def colours_at(gaussians, points, footprint=0.0, chunk=32768):
    """The colour [P, 3] (0..1) at points [P, 3] of the surface: the mean of the colours of the Gaussians of the
    eight voxels nearest to each point, each weighted by its opacity and by its density at the point, widened by
    `footprint` (the size of what the point stands for: a texel, the space between vertices). A Gaussian lies within
    0.75 voxel of the centre of its own and is far smaller than a voxel: those of the other voxels never reach the
    point. A point no Gaussian reaches takes the colour of the nearest one, or grey."""
    device = gaussians['xyz'].device
    res = gaussians['resolution']
    # The Gaussians of each voxel, by the index of the voxel in a grid of res³ (-1: no voxel there).
    grid = torch.full((res + 2,) * 3, -1, dtype=torch.long, device=device)
    c = gaussians['coords'] + 1
    grid[c[:, 0], c[:, 1], c[:, 2]] = torch.arange(c.shape[0], device=device)
    count = gaussians['xyz'].shape[0] // c.shape[0]
    xyz = gaussians['xyz'].reshape(-1, count, 3)
    colour = gaussians['colour'].reshape(-1, count, 3)
    opacity = gaussians['opacity'].reshape(-1, count)
    # The inverse of each covariance widened by the footprint: R (S² + f²)⁻¹ Rᵀ.
    r = _rotations(gaussians['rotation'])
    inverse = (r * (1 / (gaussians['scale'].square() + footprint ** 2))[:, None, :]) @ r.transpose(1, 2)
    inverse = inverse.reshape(-1, count, 3, 3)
    corners = torch.stack(torch.meshgrid(*[torch.arange(2, device=device)] * 3, indexing='ij'), -1).reshape(-1, 3)
    out = torch.empty(points.shape[0], 3, device=device)
    points = points.to(device=device, dtype=torch.float32)
    for start in range(0, points.shape[0], chunk):
        p = points[start:start + chunk]
        # The eight voxels whose centres are nearest: the cell of the point and, on each axis, the one beside it
        # on the side of the point.
        low = ((p + 0.5) * res - 0.5).floor().long() + 1
        ids = grid[tuple((low[:, None, :] + corners[None]).clamp(0, res + 1).unbind(-1))]  # [p, 8]
        present = ids >= 0
        safe = ids.clamp(min=0)
        d = p[:, None, None, :] - xyz[safe]  # [p, 27, n, 3]
        m = torch.einsum('abci,abcij,abcj->abc', d, inverse[safe], d)
        weight = opacity[safe] * torch.exp(-0.5 * m) * present[..., None]
        total = weight.sum((1, 2))
        mixed = (weight[..., None] * colour[safe]).sum((1, 2)) / total.clamp(min=1e-12)[:, None]
        # Reached by none: the nearest Gaussian of the voxels around.
        lonely = total < 1e-8
        if lonely.any():
            far = (d[lonely].square().sum(-1) + (~present[lonely])[..., None] * 1e9).flatten(1)
            nearest = far.argmin(1)
            picked = colour[safe[lonely]].flatten(1, 2)[torch.arange(nearest.shape[0], device=device), nearest]
            none = far.min(1).values > 1e8
            picked[none] = 0.5
            mixed[lonely] = picked
        out[start:start + chunk] = mixed
    return out
