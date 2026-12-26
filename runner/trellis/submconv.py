"""Submanifold sparse convolution in plain PyTorch, in place of spconv (written for Axolithe, 30/11/2026).

TRELLIS only calls « submanifold » convolutions of stride 1 (`SubMConv3d`, kernels of 3 and of 1): each voxel keeps
its place and looks at the neighbours present among the 26 around it. Here the neighbours are found by one integer
key per voxel (batch, x, y, z), sorted once and searched by bisection (`torch.searchsorted`) for each offset of the
kernel, and the products are plain matrix products. spconv has no wheel for CUDA 13, the engine's: it would have
meant a second CUDA stack in the engine. No line of spconv is copied; only the layout of its weights,
[out, kD, kH, kW, in], is the same, so that the files of TRELLIS load as they are.

Measured on 30/11 against spconv 2.3.8 (the prototype of F:\\Programmation\\essai-3d): 0 apart on kernels of 1, 0.012
to 0.020 on kernels of 3 in fp16 (rounding); 2 to 4 times slower on the largest grids (254 against 58 ms at 1.46 M
voxels), +0.6 to +2.6 s on a whole object.
"""

import torch
from torch import nn

# A coordinate of TRELLIS is in [0, 1023]: moved by one, it holds in 11 bits, neighbours included.
_SIDE = 2048
# The last tables of neighbours made, taken again from one pass of the network to the next: the 50 passes of a
# sampling (25 steps, with and without the image) keep the same voxels. Cleared by `forget` at the end of a job,
# else the engine finds video memory still held (runner.engine.release).
_RECENT = []
_KEPT = 4
# Grids larger than this are not kept: at 256³ the tables weigh hundreds of MB, made again each time.
_KEEP_VOXELS = 300_000
# Below this size the neighbours of all the offsets are gathered into one matrix product (fewer calls to the card);
# above it, one offset at a time (less memory).
_GATHER_BYTES = 256 * 2**20


def forget():
    """Drops the tables of neighbours kept between passes (on the card)."""
    _RECENT.clear()


class SparseConvTensor:
    """What a convolution reads of a sparse tensor: its features [N, C], its coordinates [N, 4] (batch, x, y, z)
    and the tables of neighbours already made for these coordinates (`indice_dict`, shared along a network)."""

    def __init__(self, features, indices, batch_size=1, indice_dict=None):
        self.features = features
        self.indices = indices
        self.batch_size = int(batch_size)
        self.indice_dict = {} if indice_dict is None else indice_dict

    def replace_feature(self, features):
        return SparseConvTensor(features, self.indices, self.batch_size, self.indice_dict)


def _key(c):
    c = c.long()
    return ((c[:, 0] * _SIDE + (c[:, 1] + 1)) * _SIDE + (c[:, 2] + 1)) * _SIDE + (c[:, 3] + 1)


def neighbours(indices, k):
    """Table [N, k³] (int32): for each voxel and each offset of the kernel, in the order of the weights (x, then y,
    then z), the index of the neighbour present there, or N when there is none (a row of zeros is added there)."""
    key = _key(indices)
    ordered, order = torch.sort(key)
    n = key.shape[0]
    r = k // 2
    table = torch.empty(n, k**3, dtype=torch.int32, device=indices.device)
    if not n:
        return table
    i = 0
    for dx in range(-r, r + 1):
        for dy in range(-r, r + 1):
            for dz in range(-r, r + 1):
                q = key + ((dx * _SIDE + dy) * _SIDE + dz)
                position = torch.searchsorted(ordered, q).clamp_(max=n - 1)
                table[:, i] = torch.where(ordered[position] == q, order[position], n).int()
                i += 1
                del q, position
    return table


class SubMConv3d(nn.Module):
    def __init__(self, in_channels, out_channels, kernel_size, stride=1, dilation=1, groups=1, bias=True,
                 indice_key=None):
        super().__init__()
        k = kernel_size if isinstance(kernel_size, int) else kernel_size[0]
        if stride not in (1, (1, 1, 1), [1, 1, 1]) or dilation not in (1, (1, 1, 1), [1, 1, 1]) or groups != 1:
            raise NotImplementedError('Only submanifold convolutions of stride 1 are written')
        self.in_channels, self.out_channels, self.k = in_channels, out_channels, k
        self.indice_key = indice_key
        self.weight = nn.Parameter(torch.zeros(out_channels, k, k, k, in_channels))
        self.bias = nn.Parameter(torch.zeros(out_channels)) if bias else None

    def _tables(self, x):
        key = ('axolithe-submconv', self.k)
        found = x.indice_dict.get(key)
        if found is not None and found[0] is x.indices:
            return found[1]
        for kept in _RECENT:
            if kept[0] == self.k and kept[1].shape == x.indices.shape and torch.equal(kept[1], x.indices):
                tables = kept[2]
                break
        else:
            tables = neighbours(x.indices, self.k)
            if x.indices.shape[0] <= _KEEP_VOXELS:
                _RECENT.insert(0, (self.k, x.indices.clone(), tables))
                del _RECENT[_KEPT:]
        x.indice_dict[key] = (x.indices, tables)
        return tables

    def forward(self, x):
        f = x.features
        w = self.weight.to(f.dtype)
        if self.k == 1:
            # (Measured on 30/11 with spconv 2.3.8: a kernel of 1 reads the memory of its weights as [in, out],
            # whatever their shape [out, 1, 1, 1, in]. The weights of TRELLIS were learned so.)
            out = f @ w.reshape(self.in_channels, self.out_channels)
        else:
            k3 = self.k**3
            wk = w.permute(1, 2, 3, 4, 0).reshape(k3, self.in_channels, self.out_channels)
            table = self._tables(x)
            n = f.shape[0]
            padded = torch.cat([f, f.new_zeros(1, f.shape[1])])
            if n * k3 * f.shape[1] * f.element_size() <= _GATHER_BYTES:
                out = padded[table].reshape(n, k3 * self.in_channels) @ wk.reshape(k3 * self.in_channels, -1)
            else:
                centre = k3 // 2
                # (the sums in 32 bits at least: fp16 would round them at every offset)
                sums = torch.promote_types(f.dtype, torch.float32)
                out = (f @ wk[centre]).to(sums)
                for i in range(k3):
                    if i == centre:
                        continue
                    present = (table[:, i] < n).nonzero().squeeze(1)
                    if present.numel():
                        out.index_add_(0, present, (padded[table[present, i]] @ wk[i]).to(sums))
                out = out.to(f.dtype)
        if self.bias is not None:
            out = out + self.bias.to(out.dtype)
        return x.replace_feature(out)
