# Taken from TRELLIS.2 (https://github.com/microsoft/TRELLIS.2, commit 75fbf01): trellis2/modules/norm.py
# (LayerNorm32), trellis2/modules/attention/{modules,rope,full_attn}.py and trellis2/modules/sparse/attention/
# {modules,rope,full_attn,windowed_attn}.py.
# Copyright (c) Microsoft Corporation. MIT License: see runner/trellis2/LICENSE.
# Changed for Axolithe (2/12/2026): the attention goes through PyTorch's scaled_dot_product_attention
# (runner/trellis/sdpa.py: one call per object, or per window, the same calls as the « varlen » ones of
# flash-attn) in place of flash-attn, flash-attn 3 and xformers; no environment variables nor backends; no
# windowed cross-attention (unused); the frequencies of the rotary embeddings are made on the processor even when
# a network is built without memory (accelerate makes every other new tensor « meta » then); the queries, keys
# and values of the sparse attention are not stacked into one tensor before the call (the same values).
"""Layer norms, RMS norms of the heads, rotary embeddings and attention, dense and sparse."""

import math

import torch
import torch.nn as nn
import torch.nn.functional as F

from runner.trellis import sdpa


class LayerNorm32(nn.LayerNorm):
    """A layer norm computed in float32, returned in the type of its input."""

    def forward(self, x):
        return super().forward(x.type(torch.float32)).type(x.dtype)


class MultiHeadRMSNorm(nn.Module):
    """RMS norm of each head ([..., heads, dim]), in float32, with a gain per head and channel."""

    def __init__(self, dim, heads):
        super().__init__()
        self.scale = dim**0.5
        self.gamma = nn.Parameter(torch.ones(heads, dim))

    def forward(self, x):
        return (F.normalize(x.float(), dim=-1) * self.gamma * self.scale).to(x.dtype)


# Rotary position embeddings -------------------------------------------------------------------------------------


def rope_frequencies(head_dim, dim=3, rope_freq=(1.0, 10000.0)):
    """The frequencies of each axis (head_dim // 2 // dim of them), made on the processor."""
    freq_dim = head_dim // 2 // dim
    freqs = torch.arange(freq_dim, dtype=torch.float32, device='cpu') / freq_dim
    return rope_freq[0] / (rope_freq[1] ** freqs)


def rope_phases(indices, freqs, head_dim):
    """Integer positions [..., dim] → unit complex phases [..., head_dim // 2]: the frequencies of x, then of y,
    then of z for each position, the rest (head_dim // 2 - dim · len(freqs)) left at 1."""
    phases = torch.outer(indices.reshape(-1), freqs.to(indices.device))
    phases = torch.polar(torch.ones_like(phases), phases).reshape(*indices.shape[:-1], -1)
    if phases.shape[-1] < head_dim // 2:
        padn = head_dim // 2 - phases.shape[-1]
        phases = torch.cat([phases, torch.polar(
            torch.ones(*phases.shape[:-1], padn, device=phases.device),
            torch.zeros(*phases.shape[:-1], padn, device=phases.device),
        )], dim=-1)
    return phases


def rotate(x, phases):
    """x [..., L, H, D] turned by phases [L, D // 2] (pairs of channels as complex numbers), in float32."""
    x_complex = torch.view_as_complex(x.float().reshape(*x.shape[:-1], -1, 2))
    x_rotated = x_complex * phases.unsqueeze(-2)
    return torch.view_as_real(x_rotated).reshape(*x_rotated.shape[:-1], -1).to(x.dtype)


class SparseRotaryPositionEmbedder(nn.Module):
    """The rotary embedding of the voxels' coordinates, its phases kept in the spatial cache of the tensor."""

    def __init__(self, head_dim, dim=3, rope_freq=(1.0, 10000.0)):
        super().__init__()
        assert head_dim % 2 == 0, 'Head dim must be divisible by 2'
        self.head_dim = head_dim
        self.dim = dim
        self.rope_freq = rope_freq
        self.freqs = rope_frequencies(head_dim, dim, rope_freq)

    def forward(self, x, q, k):
        """x: the sparse tensor of the voxels; q, k [N, H, D] → (q, k) turned."""
        name = f'rope_phase_{self.dim}d_freq{self.rope_freq[0]}-{self.rope_freq[1]}_hd{self.head_dim}'
        phases = x.get_spatial_cache(name)
        if phases is None:
            phases = rope_phases(x.coords[:, 1:], self.freqs, self.head_dim)
            x.register_spatial_cache(name, phases)
        return rotate(q, phases), rotate(k, phases)


# Dense attention ------------------------------------------------------------------------------------------------


class MultiHeadAttention(nn.Module):
    """Self- or cross-attention on dense tokens [B, L, C] (full attention only, as TRELLIS.2)."""

    def __init__(self, channels, num_heads, ctx_channels=None, type='self', attn_mode='full', window_size=None,
                 shift_window=None, qkv_bias=True, use_rope=False, rope_freq=(1.0, 10000.0), qk_rms_norm=False):
        super().__init__()
        assert channels % num_heads == 0
        assert type in ('self', 'cross'), f'Invalid attention type: {type}'
        if attn_mode != 'full':
            raise NotImplementedError('Windowed attention is not yet implemented')
        self.channels = channels
        self.head_dim = channels // num_heads
        self.ctx_channels = ctx_channels if ctx_channels is not None else channels
        self.num_heads = num_heads
        self._type = type
        self.use_rope = use_rope
        self.qk_rms_norm = qk_rms_norm
        if self._type == 'self':
            self.to_qkv = nn.Linear(channels, channels * 3, bias=qkv_bias)
        else:
            self.to_q = nn.Linear(channels, channels, bias=qkv_bias)
            self.to_kv = nn.Linear(self.ctx_channels, channels * 2, bias=qkv_bias)
        if self.qk_rms_norm:
            self.q_rms_norm = MultiHeadRMSNorm(self.head_dim, num_heads)
            self.k_rms_norm = MultiHeadRMSNorm(self.head_dim, num_heads)
        self.to_out = nn.Linear(channels, channels)

    def forward(self, x, context=None, phases=None):
        B, L, C = x.shape
        if self._type == 'self':
            qkv = self.to_qkv(x).reshape(B, L, 3, self.num_heads, -1)
            q, k, v = qkv.unbind(dim=2)
            if self.qk_rms_norm:
                q = self.q_rms_norm(q)
                k = self.k_rms_norm(k)
            if self.use_rope:
                assert phases is not None, 'Phases must be provided for RoPE'
                q = rotate(q, phases)
                k = rotate(k, phases)
        else:
            Lkv = context.shape[1]
            q = self.to_q(x).reshape(B, L, self.num_heads, -1)
            k, v = self.to_kv(context).reshape(B, Lkv, 2, self.num_heads, -1).unbind(dim=2)
            if self.qk_rms_norm:
                q = self.q_rms_norm(q)
                k = self.k_rms_norm(k)
        h = sdpa.attention(q, k, v)
        return self.to_out(h.reshape(B, L, -1))


# Sparse attention -----------------------------------------------------------------------------------------------


def window_partition(x, window_size, shift_window=0):
    """The windows of the voxels of `x` (TRELLIS.2's calc_window_partition): the order that puts the voxels of each
    window together, the order back, and the number of voxels of each window present (a list)."""
    DIM = x.coords.shape[1] - 1
    shift_window = (shift_window,) * DIM if isinstance(shift_window, int) else tuple(shift_window)
    window_size = (window_size,) * DIM if isinstance(window_size, int) else tuple(window_size)
    device = x.coords.device
    shifted_coords = x.coords.clone()
    shifted_coords[:, 1:] += torch.tensor(shift_window, device=device, dtype=torch.int32).unsqueeze(0)
    MAX_COORDS = [i + j for i, j in zip(x.spatial_shape, shift_window)]
    NUM_WINDOWS = [math.ceil((mc + 1) / ws) for mc, ws in zip(MAX_COORDS, window_size)]
    OFFSET = torch.cumprod(torch.tensor([1] + NUM_WINDOWS[::-1]), dim=0).tolist()[::-1]
    shifted_coords[:, 1:] //= torch.tensor(window_size, device=device, dtype=torch.int32).unsqueeze(0)
    shifted_indices = (shifted_coords * torch.tensor(OFFSET, device=device, dtype=torch.int32).unsqueeze(0)).sum(1)
    fwd_indices = torch.argsort(shifted_indices)
    bwd_indices = torch.empty_like(fwd_indices)
    bwd_indices[fwd_indices] = torch.arange(fwd_indices.shape[0], device=device)
    seq_lens = torch.bincount(shifted_indices)
    return fwd_indices, bwd_indices, seq_lens[seq_lens != 0].tolist()


def windowed_attention(x, q, k, v, window_size, shift_window=(0, 0, 0)):
    """Self-attention of the voxels of `x` within windows of `window_size` voxels a side, moved by
    `shift_window`: q, k, v [N, H, C] → [N, H, C]."""
    name = f'windowed_attention_{window_size}_{shift_window}'
    found = x.get_spatial_cache(name)
    if found is None:
        found = window_partition(x, window_size, shift_window)
        x.register_spatial_cache(name, found)
    fwd_indices, bwd_indices, seq_lens = found
    out = sdpa.block_diagonal(q[fwd_indices], k[fwd_indices], v[fwd_indices], seq_lens)
    return out[bwd_indices]


class SparseMultiHeadAttention(nn.Module):
    """Self-attention of the voxels of each object (full or in windows), or their cross-attention to dense
    tokens [B, L, C] (each object to its row)."""

    def __init__(self, channels, num_heads, ctx_channels=None, type='self', attn_mode='full', window_size=None,
                 shift_window=None, qkv_bias=True, use_rope=False, rope_freq=(1.0, 10000.0), qk_rms_norm=False):
        super().__init__()
        assert channels % num_heads == 0
        assert type in ('self', 'cross'), f'Invalid attention type: {type}'
        assert attn_mode in ('full', 'windowed', 'double_windowed'), f'Invalid attention mode: {attn_mode}'
        assert type == 'self' or attn_mode == 'full', 'Cross-attention only supports full attention'
        assert type == 'self' or use_rope is False, 'Rotary position embeddings only supported for self-attention'
        if attn_mode == 'double_windowed':
            assert window_size % 2 == 0, 'Window size must be even for double windowed attention'
            assert num_heads % 2 == 0, 'Number of heads must be even for double windowed attention'
        self.channels = channels
        self.head_dim = channels // num_heads
        self.ctx_channels = ctx_channels if ctx_channels is not None else channels
        self.num_heads = num_heads
        self._type = type
        self.attn_mode = attn_mode
        self.window_size = window_size
        self.shift_window = shift_window
        self.use_rope = use_rope
        self.qk_rms_norm = qk_rms_norm
        if self._type == 'self':
            self.to_qkv = nn.Linear(channels, channels * 3, bias=qkv_bias)
        else:
            self.to_q = nn.Linear(channels, channels, bias=qkv_bias)
            self.to_kv = nn.Linear(self.ctx_channels, channels * 2, bias=qkv_bias)
        if self.qk_rms_norm:
            self.q_rms_norm = MultiHeadRMSNorm(self.head_dim, num_heads)
            self.k_rms_norm = MultiHeadRMSNorm(self.head_dim, num_heads)
        self.to_out = nn.Linear(channels, channels)
        if use_rope:
            self.rope = SparseRotaryPositionEmbedder(self.head_dim, rope_freq=rope_freq)

    def forward(self, x, context=None):
        n = x.feats.shape[0]
        lengths = [s.stop - s.start for s in x.layout]
        if self._type == 'self':
            q, k, v = self.to_qkv(x.feats).reshape(n, 3, self.num_heads, -1).unbind(dim=1)
            if self.qk_rms_norm:
                q = self.q_rms_norm(q)
                k = self.k_rms_norm(k)
            if self.use_rope:
                q, k = self.rope(x, q, k)
            if self.attn_mode == 'full':
                h = sdpa.block_diagonal(q, k, v, lengths)
            elif self.attn_mode == 'windowed':
                h = windowed_attention(x, q, k, v, self.window_size, self.shift_window or (0, 0, 0))
            else:
                half = self.num_heads // 2
                h0 = windowed_attention(x, q[:, half:], k[:, half:], v[:, half:], self.window_size, (0, 0, 0))
                h1 = windowed_attention(x, q[:, :half], k[:, :half], v[:, :half], self.window_size,
                                        tuple([self.window_size // 2] * 3))
                h = torch.cat([h0, h1], dim=1)
        else:
            q = self.to_q(x.feats).reshape(n, self.num_heads, -1)
            B, L, _ = context.shape
            k, v = self.to_kv(context).reshape(B, L, 2, self.num_heads, -1).unbind(dim=2)
            if self.qk_rms_norm:
                q = self.q_rms_norm(q)
                k = self.k_rms_norm(k)
            h = sdpa.block_diagonal(q, k.reshape(B * L, self.num_heads, -1), v.reshape(B * L, self.num_heads, -1),
                                    lengths, [L] * B)
        return x.replace(self.to_out(h.reshape(n, -1)))
