# Taken from TRELLIS.2 (https://github.com/microsoft/TRELLIS.2, commit 75fbf01): trellis2/modules/transformer/
# {blocks,modulated}.py and trellis2/modules/sparse/transformer/{blocks,modulated}.py.
# Copyright (c) Microsoft Corporation. MIT License: see runner/trellis2/LICENSE.
# Changed for Axolithe (2/12/2026): the blocks the flows of TRELLIS.2 are made of (self-attention, cross-attention
# to the image and feed-forward, modulated by the time) alone, without checkpointing (training); the feed-forward
# of the sparse block is the dense one applied to the features (the same weights and keys).
"""The modulated transformer blocks of the flows of TRELLIS.2, dense and sparse."""

import torch
import torch.nn as nn

from runner.trellis2.attention import LayerNorm32, MultiHeadAttention, SparseMultiHeadAttention


class FeedForwardNet(nn.Module):
    def __init__(self, channels, mlp_ratio=4.0):
        super().__init__()
        self.mlp = nn.Sequential(
            nn.Linear(channels, int(channels * mlp_ratio)),
            nn.GELU(approximate='tanh'),
            nn.Linear(int(channels * mlp_ratio), channels),
        )

    def forward(self, x):
        return self.mlp(x)


def _modulation(block, mod):
    """shift, scale and gate of the attention, then of the feed-forward ([B, C] each)."""
    if block.share_mod:
        return (block.modulation + mod).type(mod.dtype).chunk(6, dim=1)
    return block.adaLN_modulation(mod).chunk(6, dim=1)


class ModulatedTransformerCrossBlock(nn.Module):
    """Self-attention, cross-attention and feed-forward on dense tokens [B, L, C], modulated by `mod`."""

    def __init__(self, channels, ctx_channels, num_heads, mlp_ratio=4.0, attn_mode='full', window_size=None,
                 shift_window=None, use_checkpoint=False, use_rope=False, rope_freq=(1.0, 10000.0),
                 qk_rms_norm=False, qk_rms_norm_cross=False, qkv_bias=True, share_mod=False):
        super().__init__()
        self.share_mod = share_mod
        self.norm1 = LayerNorm32(channels, elementwise_affine=False, eps=1e-6)
        self.norm2 = LayerNorm32(channels, elementwise_affine=True, eps=1e-6)
        self.norm3 = LayerNorm32(channels, elementwise_affine=False, eps=1e-6)
        self.self_attn = MultiHeadAttention(channels, num_heads=num_heads, type='self', attn_mode=attn_mode,
                                            window_size=window_size, shift_window=shift_window, qkv_bias=qkv_bias,
                                            use_rope=use_rope, rope_freq=rope_freq, qk_rms_norm=qk_rms_norm)
        self.cross_attn = MultiHeadAttention(channels, ctx_channels=ctx_channels, num_heads=num_heads, type='cross',
                                             attn_mode='full', qkv_bias=qkv_bias, qk_rms_norm=qk_rms_norm_cross)
        self.mlp = FeedForwardNet(channels, mlp_ratio=mlp_ratio)
        if not share_mod:
            self.adaLN_modulation = nn.Sequential(nn.SiLU(), nn.Linear(channels, 6 * channels, bias=True))
        else:
            self.modulation = nn.Parameter(torch.empty(6 * channels))

    def forward(self, x, mod, context, phases=None):
        shift_msa, scale_msa, gate_msa, shift_mlp, scale_mlp, gate_mlp = _modulation(self, mod)
        h = self.norm1(x)
        h = h * (1 + scale_msa.unsqueeze(1)) + shift_msa.unsqueeze(1)
        h = self.self_attn(h, phases=phases)
        h = h * gate_msa.unsqueeze(1)
        x = x + h
        h = self.norm2(x)
        h = self.cross_attn(h, context)
        x = x + h
        h = self.norm3(x)
        h = h * (1 + scale_mlp.unsqueeze(1)) + shift_mlp.unsqueeze(1)
        h = self.mlp(h)
        h = h * gate_mlp.unsqueeze(1)
        x = x + h
        return x


class ModulatedSparseTransformerCrossBlock(nn.Module):
    """The same on the voxels of a sparse tensor: each voxel is modulated by its object's row of `mod`, attends to
    the voxels of its object and to its object's row of `context` [B, L, C]."""

    def __init__(self, channels, ctx_channels, num_heads, mlp_ratio=4.0, attn_mode='full', window_size=None,
                 shift_window=None, use_checkpoint=False, use_rope=False, rope_freq=(1.0, 10000.0),
                 qk_rms_norm=False, qk_rms_norm_cross=False, qkv_bias=True, share_mod=False):
        super().__init__()
        self.share_mod = share_mod
        self.norm1 = LayerNorm32(channels, elementwise_affine=False, eps=1e-6)
        self.norm2 = LayerNorm32(channels, elementwise_affine=True, eps=1e-6)
        self.norm3 = LayerNorm32(channels, elementwise_affine=False, eps=1e-6)
        self.self_attn = SparseMultiHeadAttention(channels, num_heads=num_heads, type='self', attn_mode=attn_mode,
                                                  window_size=window_size, shift_window=shift_window,
                                                  qkv_bias=qkv_bias, use_rope=use_rope, rope_freq=rope_freq,
                                                  qk_rms_norm=qk_rms_norm)
        self.cross_attn = SparseMultiHeadAttention(channels, ctx_channels=ctx_channels, num_heads=num_heads,
                                                   type='cross', attn_mode='full', qkv_bias=qkv_bias,
                                                   qk_rms_norm=qk_rms_norm_cross)
        self.mlp = FeedForwardNet(channels, mlp_ratio=mlp_ratio)
        if not share_mod:
            self.adaLN_modulation = nn.Sequential(nn.SiLU(), nn.Linear(channels, 6 * channels, bias=True))
        else:
            self.modulation = nn.Parameter(torch.empty(6 * channels))

    def forward(self, x, mod, context):
        shift_msa, scale_msa, gate_msa, shift_mlp, scale_mlp, gate_mlp = _modulation(self, mod)
        h = x.replace(self.norm1(x.feats))
        h = h * (1 + scale_msa) + shift_msa
        h = self.self_attn(h)
        h = h * gate_msa
        x = x + h
        h = x.replace(self.norm2(x.feats))
        h = self.cross_attn(h, context)
        x = x + h
        h = x.replace(self.norm3(x.feats))
        h = h * (1 + scale_mlp) + shift_mlp
        h = h.replace(self.mlp(h.feats))
        h = h * gate_mlp
        x = x + h
        return x
