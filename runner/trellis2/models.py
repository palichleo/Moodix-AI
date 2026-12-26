# Taken from TRELLIS.2 (https://github.com/microsoft/TRELLIS.2, commit 75fbf01): trellis2/models/
# {sparse_structure_flow,structured_latent_flow}.py, trellis2/models/sc_vaes/{sparse_unet_vae,fdg_vae}.py,
# trellis2/models/__init__.py (from_pretrained) and trellis2/modules/utils.py.
# Copyright (c) Microsoft Corporation. MIT License: see runner/trellis2/LICENSE.
# Changed for Axolithe (2/12/2026): the networks of the image-to-3D pipeline alone (no encoders, no « elastic »
# training variant, no checkpointing, no weight initialisation: the weights are read from the files), with the
# rotary embedding they are published with (no absolute one), and the blocks of decoders the published decoders
# use (ConvNeXt, channels to space); `load` builds a network without memory, then lays the tensors of its file on
# the device in the types TRELLIS.2 gives them, the phases of the rotary embedding of the structure (not in the
# file) made on the processor as TRELLIS.2 made them, then moved there; `upsample` stops at the coordinates (the
# convolutions after the last subdivision, whose features it never returned, are not made); the low_vram flag of
# the decoders, which nothing read, is gone; autocast is not used (TRELLIS.2's manual_cast then always casts).
"""The networks of TRELLIS.2-4B that turn an image into a mesh and its colours."""

import json
from functools import partial
from itertools import chain

import numpy as np
import torch
import torch.nn as nn
import torch.nn.functional as F

from runner.trellis2 import mesh
from runner.trellis2 import sparse as sp
from runner.trellis2.attention import LayerNorm32, rope_frequencies, rope_phases
from runner.trellis2.transformer import ModulatedSparseTransformerCrossBlock, ModulatedTransformerCrossBlock

# The modules whose weights the flows keep in their type (bfloat16) and the decoders in float16 (TRELLIS.2's
# MIX_PRECISION_MODULES; SparseLinear is an nn.Linear).
MIX_PRECISION_MODULES = (nn.Conv3d, nn.Linear, sp.SparseConv3d)
DTYPES = dict(f16=torch.float16, fp16=torch.float16, float16=torch.float16, bf16=torch.bfloat16,
              bfloat16=torch.bfloat16, f32=torch.float32, fp32=torch.float32, float32=torch.float32)


def convert_module_to(module, dtype):
    if isinstance(module, MIX_PRECISION_MODULES):
        for p in module.parameters():
            p.data = p.data.to(dtype)


class TimestepEmbedder(nn.Module):
    """Embeds scalar timesteps into vector representations."""

    def __init__(self, hidden_size, frequency_embedding_size=256):
        super().__init__()
        self.mlp = nn.Sequential(
            nn.Linear(frequency_embedding_size, hidden_size, bias=True),
            nn.SiLU(),
            nn.Linear(hidden_size, hidden_size, bias=True),
        )
        self.frequency_embedding_size = frequency_embedding_size

    @staticmethod
    def timestep_embedding(t, dim, max_period=10000):
        """Sinusoidal embeddings [N, dim] of the timesteps t [N] (cosines, then sines)."""
        half = dim // 2
        freqs = torch.exp(
            -np.log(max_period) * torch.arange(start=0, end=half, dtype=torch.float32, device='cpu') / half
        ).to(device=t.device)
        args = t[:, None].float() * freqs[None]
        embedding = torch.cat([torch.cos(args), torch.sin(args)], dim=-1)
        if dim % 2:
            embedding = torch.cat([embedding, torch.zeros_like(embedding[:, :1])], dim=-1)
        return embedding

    def forward(self, t):
        return self.mlp(self.timestep_embedding(t, self.frequency_embedding_size))


def _rope_only(pe_mode):
    if pe_mode != 'rope':
        raise NotImplementedError('Only the rotary position embedding of TRELLIS.2-4B is written')


# The flows -----------------------------------------------------------------------------------------------------


class SparseStructureFlowModel(nn.Module):
    """The flow of the sparse structure: a dense transformer on the 16³ cells of its latent."""

    def __init__(self, resolution, in_channels, model_channels, cond_channels, out_channels, num_blocks,
                 num_heads=None, num_head_channels=64, mlp_ratio=4, pe_mode='ape', rope_freq=(1.0, 10000.0),
                 dtype='float32', use_checkpoint=False, share_mod=False, initialization='vanilla',
                 qk_rms_norm=False, qk_rms_norm_cross=False, **kwargs):
        super().__init__()
        _rope_only(pe_mode)
        self.resolution = resolution
        self.in_channels = in_channels
        self.model_channels = model_channels
        self.cond_channels = cond_channels
        self.out_channels = out_channels
        self.num_blocks = num_blocks
        self.num_heads = num_heads or model_channels // num_head_channels
        self.mlp_ratio = mlp_ratio
        self.pe_mode = pe_mode
        self.rope_freq = rope_freq
        self.share_mod = share_mod
        self.dtype = DTYPES[dtype]
        self.t_embedder = TimestepEmbedder(model_channels)
        if share_mod:
            self.adaLN_modulation = nn.Sequential(nn.SiLU(), nn.Linear(model_channels, 6 * model_channels, bias=True))
        # (not in the files: made on the processor, as TRELLIS.2 made it in __init__, then laid with the weights)
        self.register_buffer('rope_phases', self.make_rope_phases(), persistent=False)
        self.input_layer = nn.Linear(in_channels, model_channels)
        self.blocks = nn.ModuleList([
            ModulatedTransformerCrossBlock(
                model_channels, cond_channels, num_heads=self.num_heads, mlp_ratio=self.mlp_ratio, attn_mode='full',
                use_rope=True, rope_freq=rope_freq, share_mod=share_mod, qk_rms_norm=qk_rms_norm,
                qk_rms_norm_cross=qk_rms_norm_cross,
            )
            for _ in range(num_blocks)
        ])
        self.out_layer = nn.Linear(model_channels, out_channels)
        self.blocks.apply(partial(convert_module_to, dtype=self.dtype))

    def make_rope_phases(self):
        """The phases of the rotary embedding of the resolution³ cells [resolution³, head_dim // 2]."""
        head_dim = self.model_channels // self.num_heads
        axis = torch.arange(self.resolution, device='cpu')
        coords = torch.stack(torch.meshgrid(axis, axis, axis, indexing='ij'), dim=-1).reshape(-1, 3)
        return rope_phases(coords, rope_frequencies(head_dim, 3, self.rope_freq), head_dim)

    def forward(self, x, t, cond):
        assert [*x.shape] == [x.shape[0], self.in_channels, *[self.resolution] * 3], \
            f'Input shape mismatch, got {x.shape}, expected {[x.shape[0], self.in_channels, *[self.resolution] * 3]}'
        h = x.view(*x.shape[:2], -1).permute(0, 2, 1).contiguous()
        h = self.input_layer(h)
        t_emb = self.t_embedder(t)
        if self.share_mod:
            t_emb = self.adaLN_modulation(t_emb)
        t_emb = t_emb.type(self.dtype)
        h = h.type(self.dtype)
        cond = cond.type(self.dtype)
        for block in self.blocks:
            h = block(h, t_emb, cond, self.rope_phases)
        h = h.type(x.dtype)
        h = F.layer_norm(h, h.shape[-1:])
        h = self.out_layer(h)
        return h.permute(0, 2, 1).view(h.shape[0], h.shape[2], *[self.resolution] * 3).contiguous()


class SLatFlowModel(nn.Module):
    """A flow of the structured latents (the shape, or the colours given the shape): a transformer on the voxels."""

    def __init__(self, resolution, in_channels, model_channels, cond_channels, out_channels, num_blocks,
                 num_heads=None, num_head_channels=64, mlp_ratio=4, pe_mode='ape', rope_freq=(1.0, 10000.0),
                 dtype='float32', use_checkpoint=False, share_mod=False, initialization='vanilla',
                 qk_rms_norm=False, qk_rms_norm_cross=False):
        super().__init__()
        _rope_only(pe_mode)
        self.resolution = resolution
        self.in_channels = in_channels
        self.model_channels = model_channels
        self.cond_channels = cond_channels
        self.out_channels = out_channels
        self.num_blocks = num_blocks
        self.num_heads = num_heads or model_channels // num_head_channels
        self.mlp_ratio = mlp_ratio
        self.pe_mode = pe_mode
        self.share_mod = share_mod
        self.dtype = DTYPES[dtype]
        self.t_embedder = TimestepEmbedder(model_channels)
        if share_mod:
            self.adaLN_modulation = nn.Sequential(nn.SiLU(), nn.Linear(model_channels, 6 * model_channels, bias=True))
        self.input_layer = sp.SparseLinear(in_channels, model_channels)
        self.blocks = nn.ModuleList([
            ModulatedSparseTransformerCrossBlock(
                model_channels, cond_channels, num_heads=self.num_heads, mlp_ratio=self.mlp_ratio, attn_mode='full',
                use_rope=True, rope_freq=rope_freq, share_mod=self.share_mod, qk_rms_norm=qk_rms_norm,
                qk_rms_norm_cross=qk_rms_norm_cross,
            )
            for _ in range(num_blocks)
        ])
        self.out_layer = sp.SparseLinear(model_channels, out_channels)
        self.blocks.apply(partial(convert_module_to, dtype=self.dtype))

    def forward(self, x, t, cond, concat_cond=None):
        if concat_cond is not None:
            x = sp.sparse_cat([x, concat_cond], dim=-1)
        h = self.input_layer(x)
        h = h.type(self.dtype)
        t_emb = self.t_embedder(t)
        if self.share_mod:
            t_emb = self.adaLN_modulation(t_emb)
        t_emb = t_emb.type(self.dtype)
        cond = cond.type(self.dtype)
        for block in self.blocks:
            h = block(h, t_emb, cond)
        h = h.type(x.dtype)
        h = h.replace(F.layer_norm(h.feats, h.feats.shape[-1:]))
        return self.out_layer(h)


# The decoders --------------------------------------------------------------------------------------------------


class SparseConvNeXtBlock3d(nn.Module):
    def __init__(self, channels, mlp_ratio=4.0, use_checkpoint=False):
        super().__init__()
        self.channels = channels
        self.norm = LayerNorm32(channels, elementwise_affine=True, eps=1e-6)
        self.conv = sp.SparseConv3d(channels, channels, 3)
        self.mlp = nn.Sequential(
            nn.Linear(channels, int(channels * mlp_ratio)),
            nn.SiLU(),
            nn.Linear(int(channels * mlp_ratio), channels),
        )

    def forward(self, x):
        h = self.conv(x)
        h = h.replace(self.norm(h.feats))
        h = h.replace(self.mlp(h.feats))
        return h + x


class SparseResBlockC2S3d(nn.Module):
    """A residual block that doubles the resolution: each voxel's channels are spread over the children its
    subdivision keeps, predicted here (`pred_subdiv`) or given (the shape decoder's, for the colours)."""

    def __init__(self, channels, out_channels=None, use_checkpoint=False, pred_subdiv=True):
        super().__init__()
        self.channels = channels
        self.out_channels = out_channels or channels
        self.pred_subdiv = pred_subdiv
        self.norm1 = LayerNorm32(channels, elementwise_affine=True, eps=1e-6)
        self.norm2 = LayerNorm32(self.out_channels, elementwise_affine=False, eps=1e-6)
        self.conv1 = sp.SparseConv3d(channels, self.out_channels * 8, 3)
        self.conv2 = sp.SparseConv3d(self.out_channels, self.out_channels, 3)
        if pred_subdiv:
            self.to_subdiv = sp.SparseLinear(channels, 8)

    def placement(self, x, subdiv):
        """Where the children of the voxels of x go (coordinates, rows; see sparse.subdivide)."""
        if subdiv is None:
            raise ValueError('Cache not found. Provide subdivision tensor or pair SparseChannel2Spatial with '
                             'SparseSpatial2Channel.')
        return sp.subdivide(x.coords, subdiv.feats > 0)

    def forward(self, x, subdiv=None):
        if self.pred_subdiv:
            subdiv = self.to_subdiv(x)
        h = x.replace(self.norm1(x.feats))
        h = h.replace(F.silu(h.feats))
        h = self.conv1(h)
        # (TRELLIS.2 spread h and x one after the other, to the same voxels: they share them here, and one cache)
        coords, place = self.placement(x, subdiv)
        cache = {}
        h = sp.spread(h, coords, place, spatial_cache=cache)
        x = sp.spread(x, coords, place, spatial_cache=cache)
        h = h.replace(self.norm2(h.feats))
        h = h.replace(F.silu(h.feats))
        h = self.conv2(h)
        h = h + x.replace(x.feats.repeat_interleave(self.out_channels // (self.channels // 8), dim=1))
        if self.pred_subdiv:
            return h, subdiv
        return h


BLOCKS = dict(SparseConvNeXtBlock3d=SparseConvNeXtBlock3d, SparseResBlockC2S3d=SparseResBlockC2S3d)


def _block(name):
    if name not in BLOCKS:
        raise NotImplementedError(f'The decoder block {name} is not written (only those of TRELLIS.2-4B)')
    return BLOCKS[name]


class SparseUnetVaeDecoder(nn.Module):
    """A decoder of structured latents: stages of blocks, each but the last ending with a doubling of the
    resolution (four: from the latent's grid to 16 times finer)."""

    def __init__(self, out_channels, model_channels, latent_channels, num_blocks, block_type, up_block_type,
                 block_args, use_fp16=False, pred_subdiv=True):
        super().__init__()
        self.out_channels = out_channels
        self.model_channels = model_channels
        self.num_blocks = num_blocks
        self.use_fp16 = use_fp16
        self.pred_subdiv = pred_subdiv
        self.dtype = torch.float16 if use_fp16 else torch.float32
        self.output_layer = sp.SparseLinear(model_channels[-1], out_channels)
        self.from_latent = sp.SparseLinear(latent_channels, model_channels[0])
        self.blocks = nn.ModuleList([])
        for i in range(len(num_blocks)):
            self.blocks.append(nn.ModuleList([]))
            for _ in range(num_blocks[i]):
                self.blocks[-1].append(_block(block_type[i])(model_channels[i], **block_args[i]))
            if i < len(num_blocks) - 1:
                self.blocks[-1].append(_block(up_block_type[i])(
                    model_channels[i], model_channels[i + 1], pred_subdiv=pred_subdiv, **block_args[i]))
        if use_fp16:
            self.blocks.apply(partial(convert_module_to, dtype=torch.float16))

    def _is_up(self, i, j, res):
        return i < len(self.blocks) - 1 and j == len(res) - 1

    def forward(self, x, guide_subs=None, return_subs=False):
        """x: the latent → its features at the finest level (and, `return_subs`, the subdivisions predicted at
        each doubling: logits [N, 8]). A decoder that predicts none follows `guide_subs`."""
        assert guide_subs is None or self.pred_subdiv is False, \
            'Only decoders with pred_subdiv=False can be used with guide_subs'
        assert return_subs is False or self.pred_subdiv is True, \
            'Only decoders with pred_subdiv=True can be used with return_subs'
        h = self.from_latent(x)
        h = h.type(self.dtype)
        subs = []
        for i, res in enumerate(self.blocks):
            for j, block in enumerate(res):
                if self._is_up(i, j, res):
                    if self.pred_subdiv:
                        h, sub = block(h)
                        subs.append(sub)
                    else:
                        h = block(h, subdiv=guide_subs[i] if guide_subs is not None else None)
                else:
                    h = block(h)
        h = h.type(x.dtype)
        h = h.replace(F.layer_norm(h.feats, h.feats.shape[-1:]))
        h = self.output_layer(h)
        if return_subs:
            return h, subs
        return h

    def upsample(self, x, upsample_times):
        """The coordinates [M, 4] of the voxels after `upsample_times` doublings of the resolution."""
        assert self.pred_subdiv is True, 'Only decoders with pred_subdiv=True can be used with upsampling'
        h = self.from_latent(x)
        h = h.type(self.dtype)
        for i, res in enumerate(self.blocks):
            if i == upsample_times:
                return h.coords
            for j, block in enumerate(res):
                if self._is_up(i, j, res):
                    if i == upsample_times - 1:
                        # (the last doubling: where the children go is all that is returned)
                        return block.placement(h, block.to_subdiv(h))[0]
                    h, _ = block(h)
                else:
                    h = block(h)
        raise ValueError(f'The decoder doubles its resolution fewer than {upsample_times} times')


class FlexiDualGridVaeDecoder(SparseUnetVaeDecoder):
    """The decoder of the shape: at each voxel of the finest level its dual vertex, which of its three edges cross
    the surface and how its quads split → a mesh (flexible dual grid) in the cube [-0.5, 0.5]³, z up."""

    def __init__(self, resolution, model_channels, latent_channels, num_blocks, block_type, up_block_type,
                 block_args, voxel_margin=0.5, use_fp16=False):
        super().__init__(7, model_channels, latent_channels, num_blocks, block_type, up_block_type, block_args,
                         use_fp16)
        self.resolution = resolution
        self.voxel_margin = voxel_margin

    def set_resolution(self, resolution):
        self.resolution = resolution

    def forward(self, x, return_subs=False):
        """→ [(vertices [V, 3] float32, faces [F, 3] int32) for each object] (and the subdivisions)."""
        decoded = super().forward(x, return_subs=return_subs)
        h, subs = decoded if return_subs else (decoded, None)
        vertices = (1 + 2 * self.voxel_margin) * F.sigmoid(h.feats[..., 0:3]) - self.voxel_margin
        intersected = h.feats[..., 3:6] > 0
        quad_lerp = F.softplus(h.feats[..., 6:7])
        meshes = [
            mesh.flexible_dual_grid_to_mesh(h.coords[part, 1:], vertices[part], intersected[part], quad_lerp[part],
                                            aabb=mesh.AABB, grid_size=self.resolution)
            for part in h.layout
        ]
        if return_subs:
            return meshes, subs
        return meshes


# Loading -------------------------------------------------------------------------------------------------------

NETWORKS = dict(
    SparseStructureFlowModel=SparseStructureFlowModel,
    SLatFlowModel=SLatFlowModel,
    SparseUnetVaeDecoder=SparseUnetVaeDecoder,
    FlexiDualGridVaeDecoder=FlexiDualGridVaeDecoder,
)


def build(config):
    """A network of the configuration of TRELLIS.2 (the .json beside its weights), without memory (meta tensors;
    the buffers not in the files are made on the processor)."""
    from accelerate import init_empty_weights

    if config.get('name') not in NETWORKS:
        raise ValueError(f"Unknown TRELLIS.2 network: {config.get('name')}")
    with init_empty_weights(include_buffers=True):
        return NETWORKS[config['name']](**config['args'])


def load(config_path, store, device):
    """The network of `config_path` with the weights of `store` (runner.models.residency, or anything with keys()
    and get_tensor()), laid on `device`.

    TRELLIS.2's from_pretrained made it on the processor with random weights, converted its blocks (bfloat16 for
    the flows, float16 for the decoders), then copied the file into it: the tensors are now laid as they are read,
    each in the type TRELLIS.2 gives it; the buffers that are not in the file follow them."""
    with open(config_path, encoding='utf-8') as file:
        config = json.load(file)
    network = build(config)
    # (before the weights are given: under torch.inference_mode they may not be made to ask for gradients)
    network.requires_grad_(False)
    expected = network.state_dict(keep_vars=True)
    keys = set(store.keys())
    if keys != set(expected):
        missing, extra = sorted(set(expected) - keys), sorted(keys - set(expected))
        raise ValueError(f'Unexpected TRELLIS.2 weights for {config["name"]}: missing {missing[:3]}, '
                         f'extra {extra[:3]}')
    state = {}
    for name, meta in expected.items():
        tensor = store.get_tensor(name)
        if tuple(tensor.shape) != tuple(meta.shape):
            raise ValueError(f'TRELLIS.2 weight {name} has the shape {tuple(tensor.shape)}, not {tuple(meta.shape)}')
        # (a copy even on the processor: the network must not lean on the memory of the store, gone once closed)
        state[name] = tensor.to(device=device, dtype=meta.dtype, non_blocking=True, copy=True)
    network.load_state_dict(state, strict=True, assign=True)
    place_buffers(network, device)
    if torch.device(device).type == 'cuda':
        # (the copies from pinned memory are asynchronous: done before the file can be let go)
        torch.cuda.synchronize()
    return network.eval()


def place_buffers(network, device):
    """The buffers made in __init__ (on the processor, not in the files) moved to `device`; nothing may be left
    without values."""
    device = torch.device(device)
    for module in network.modules():
        for name, buffer in module._buffers.items():
            if buffer is not None and buffer.device != device:
                module._buffers[name] = buffer.to(device)
    if device.type != 'meta':
        left = [name for name, t in chain(network.named_parameters(), network.named_buffers()) if t.is_meta]
        if left:
            raise RuntimeError(f'TRELLIS.2 tensors left without values: {left[:3]}')
