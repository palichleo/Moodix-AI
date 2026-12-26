"""Attention through `torch.nn.functional.scaled_dot_product_attention`, in place of xformers and flash-attn
(written for Axolithe, 30/11/2026): TRELLIS calls one of them, and neither is part of the engine.

Tensors are laid out as xformers lays them, [B, N, H, C]. Sparse tensors put the voxels of every object, or of
every window, end to end ([T, H, C]); each segment then attends to itself only (what xformers' BlockDiagonalMask
says). Segments of the same lengths are stacked into one call: a window of the mesh decoder holds from 1 to 512
voxels, and there are thousands of windows.
"""

import torch
import torch.nn.functional as F


def attention(q, k, v):
    """q [B, Nq, H, C], k and v [B, Nk, H, C] → [B, Nq, H, C]."""
    return F.scaled_dot_product_attention(q.transpose(1, 2), k.transpose(1, 2), v.transpose(1, 2)).transpose(1, 2)


def block_diagonal(q, k, v, q_lengths, kv_lengths=None):
    """q [Tq, H, C], k and v [Tk, H, C], cut into segments of `q_lengths` and `kv_lengths` (the same by default):
    segment i of q attends to segment i of k and v alone. → [Tq, H, Cv]."""
    q_lengths = [int(n) for n in q_lengths]
    kv_lengths = q_lengths if kv_lengths is None else [int(n) for n in kv_lengths]
    if (
        len(q_lengths) != len(kv_lengths)
        or min(q_lengths + kv_lengths, default=0) < 0
        or sum(q_lengths) != q.shape[0]
        or sum(kv_lengths) != k.shape[0]
        or k.shape[0] != v.shape[0]
    ):
        raise ValueError('Attention segment lengths do not match the tokens')
    out = torch.empty(q.shape[0], q.shape[1], v.shape[2], dtype=q.dtype, device=q.device)
    q_starts, kv_starts = [0], [0]
    for a, b in zip(q_lengths, kv_lengths):
        q_starts.append(q_starts[-1] + a)
        kv_starts.append(kv_starts[-1] + b)
    groups = {}
    for i, lengths in enumerate(zip(q_lengths, kv_lengths)):
        groups.setdefault(lengths, []).append(i)
    for (a, b), members in groups.items():
        qi = torch.stack([q[q_starts[i]:q_starts[i] + a] for i in members])
        ki = torch.stack([k[kv_starts[i]:kv_starts[i] + b] for i in members])
        vi = torch.stack([v[kv_starts[i]:kv_starts[i] + b] for i in members])
        oi = attention(qi, ki, vi)
        for j, i in enumerate(members):
            out[q_starts[i]:q_starts[i] + a] = oi[j]
    return out
