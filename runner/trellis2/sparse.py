# Taken from TRELLIS.2 (https://github.com/microsoft/TRELLIS.2, commit 75fbf01): trellis2/modules/sparse/
# {basic,linear}.py, trellis2/modules/sparse/conv/conv_flex_gemm.py and trellis2/modules/sparse/spatial/
# spatial2channel.py (SparseChannel2Spatial).
# Copyright (c) Microsoft Corporation. MIT License: see runner/trellis2/LICENSE.
# Changed for Moodix (2/12/2026): one sparse tensor that holds its features and coordinates itself (no spconv,
# torchsparse nor FlexGEMM data behind it, no VarLenTensor apart: only the encoders used it); what inference reads
# of it is kept (the layout of the objects, the spatial cache by scale shared by `replace`, the element-wise
# operations where a dense operand gives one value per object, the concatenation along the channels). The
# submanifold convolution of FlexGEMM (CUDA) is made here from the table of neighbours of runner/trellis/
# submconv.py and matrix products over blocks of voxels, in the type of the features, without a padded copy of
# them. Of the spatial modules, only the upsampling of the decoders (channels to space, guided by a subdivision)
# is kept: the others belong to the encoders.
"""Sparse voxel tensors and the modules of TRELLIS.2 that act on them."""

from fractions import Fraction

import torch
import torch.nn as nn

from runner.trellis import submconv

ONE = (Fraction(1, 1), Fraction(1, 1), Fraction(1, 1))
# What the neighbours of one block of voxels may weigh, gathered for one matrix product (k³ × the input channels
# of each voxel): 256 MiB. TRELLIS.2's decoders reach millions of voxels at their last level.
_GATHER_BYTES = 256 * 2**20


class SparseTensor:
    """Features [N, ...] on voxels [N, 4] (batch, x, y, z; int32), the voxels of each object contiguous.

    The spatial cache keeps, for each scale, what depends on the voxels alone (the layout, the neighbours of the
    convolutions, the phases of the rotary embedding, the windows of the attention); the tensors made from this one
    by `replace` share it, as in TRELLIS.2."""

    def __init__(self, feats, coords, shape=None, scale=ONE, spatial_cache=None):
        self.feats = feats
        self.coords = coords
        self._shape = shape
        self._scale = scale
        self._spatial_cache = {} if spatial_cache is None else spatial_cache

    @property
    def shape(self):
        if self._shape is None:
            self._shape = torch.Size([int(self.coords[:, 0].max()) + 1, *self.feats.shape[1:]])
        return self._shape

    @property
    def dtype(self):
        return self.feats.dtype

    @property
    def device(self):
        return self.feats.device

    def dim(self):
        return len(self.shape)

    @property
    def ndim(self):
        return self.dim()

    def register_spatial_cache(self, key, value):
        self._spatial_cache.setdefault(str(self._scale), {})[key] = value

    def get_spatial_cache(self, key):
        return self._spatial_cache.get(str(self._scale), {}).get(key)

    @property
    def layout(self):
        """The slice of the voxels of each object."""
        layout = self.get_spatial_cache('layout')
        if layout is None:
            batch = self.shape[0]
            if batch == 1:
                layout = [slice(0, self.coords.shape[0])]
            else:
                counts = torch.bincount(self.coords[:, 0], minlength=batch).tolist()
                layout, start = [], 0
                for count in counts:
                    layout.append(slice(start, start + count))
                    start += count
            self.register_spatial_cache('layout', layout)
        return layout

    @property
    def seqlen(self):
        seqlen = self.get_spatial_cache('seqlen')
        if seqlen is None:
            seqlen = torch.tensor([s.stop - s.start for s in self.layout], dtype=torch.long, device=self.device)
            self.register_spatial_cache('seqlen', seqlen)
        return seqlen

    @property
    def batch_map(self):
        """The object of each voxel."""
        found = self.get_spatial_cache('batch_boardcast_map')
        if found is None:
            found = torch.repeat_interleave(torch.arange(len(self.layout), device=self.device), self.seqlen)
            self.register_spatial_cache('batch_boardcast_map', found)
        return found

    @property
    def spatial_shape(self):
        found = self.get_spatial_cache('shape')
        if found is None:
            found = torch.Size((self.coords[:, 1:].max(0)[0] + 1).tolist())
            self.register_spatial_cache('shape', found)
        return found

    def replace(self, feats, coords=None):
        shape = None if self._shape is None else torch.Size([self._shape[0], *feats.shape[1:]])
        return SparseTensor(feats, self.coords if coords is None else coords, shape, self._scale,
                            self._spatial_cache)

    def type(self, dtype):
        return self.replace(self.feats.type(dtype))

    def float(self):
        return self.replace(self.feats.float())

    def to(self, device=None, dtype=None):
        coords = self.coords if device is None else self.coords.to(device)
        return self.replace(self.feats.to(device=device, dtype=dtype), coords)

    def reshape(self, *shape):
        return self.replace(self.feats.reshape(self.feats.shape[0], *shape))

    def _operand(self, other):
        if isinstance(other, SparseTensor):
            return other.feats
        if isinstance(other, torch.Tensor):
            try:
                other = torch.broadcast_to(other, self.shape)
            except RuntimeError:
                return other
            # One value per object: each voxel takes that of its object (one object: the row broadcasts as it is,
            # the same values as TRELLIS.2's gather).
            return other if self.shape[0] == 1 else other[self.batch_map]
        return other

    def _elementwise(self, other, op):
        # (the result shares the cache of `self` alone: TRELLIS.2 meant to merge that of a sparse `other` into it
        # but tested `other` once it had become its features, so never did)
        return self.replace(op(self.feats, self._operand(other)))

    def __neg__(self):
        return self.replace(-self.feats)

    def __add__(self, other):
        return self._elementwise(other, torch.add)

    def __radd__(self, other):
        return self._elementwise(other, torch.add)

    def __sub__(self, other):
        return self._elementwise(other, torch.sub)

    def __rsub__(self, other):
        return self._elementwise(other, lambda x, y: y - x)

    def __mul__(self, other):
        return self._elementwise(other, torch.mul)

    def __rmul__(self, other):
        return self._elementwise(other, torch.mul)

    def __truediv__(self, other):
        return self._elementwise(other, torch.div)

    def __rtruediv__(self, other):
        return self._elementwise(other, lambda x, y: y / x)

    def _mean(self, feats, dim):
        if isinstance(dim, int):
            dim = (dim,)
        red = feats.mean(dim=dim, keepdim=True)
        if dim is None or 0 in dim:
            return red
        return torch.segment_reduce(red, reduce='mean', lengths=self.seqlen)

    def std(self, dim=None, keepdim=False):
        """The standard deviation as TRELLIS.2's VarLenTensor.std: the square root of the mean of the squares less
        the square of the mean (no correction); over the dimensions `dim` of the features, then, unless the first
        is among them, over the voxels of each object ([B, 1] for dim=[1]). `keepdim` is not read (TRELLIS.2
        keeps the dimensions always)."""
        mean = self._mean(self.feats, dim)
        mean2 = self._mean(self.feats ** 2, dim)
        return (mean2 - mean ** 2).sqrt()

    def __repr__(self):
        return f'SparseTensor(shape={tuple(self.shape)}, dtype={self.dtype}, device={self.device})'


def sparse_cat(inputs, dim=-1):
    """The features of tensors of the same voxels side by side (TRELLIS.2 also stacks objects with dim 0: unused)."""
    if dim == 0:
        raise NotImplementedError('Only the concatenation along the channels is written')
    return inputs[0].replace(torch.cat([item.feats for item in inputs], dim=dim))


class SparseLinear(nn.Linear):
    def forward(self, input):
        return input.replace(super().forward(input.feats))


def submanifold_conv3d(x, weight, bias):
    """The convolution of FlexGEMM's sparse_submanifold_conv3d (stride 1, dilation 1): each voxel keeps its place
    and reads the neighbours present among the k³ around it. `weight` is laid out [out, kD, kH, kW, in] as
    TRELLIS.2 keeps it, kD along x, kH along y and kW along z; the table of neighbours is kept in the spatial cache
    of the tensor (TRELLIS.2 kept FlexGEMM's there)."""
    feats = x.feats
    co, kd, kh, kw, ci = weight.shape
    w = weight.to(feats.dtype)
    b = None if bias is None else bias.to(feats.dtype)
    if kd == kh == kw == 1:
        out = feats @ w.reshape(co, ci).t()
        return out if b is None else out + b
    if not kd == kh == kw:
        raise NotImplementedError('Only cubic kernels are written')
    key = f'SubMConv3d_neighbor_cache_{kw}x{kh}x{kd}_dilation(1, 1, 1)'
    table = x.get_spatial_cache(key)
    if table is None:
        table = submconv.neighbours(x.coords, kd)
        x.register_spatial_cache(key, table)
    n, k3 = feats.shape[0], kd**3
    # (the weights read in place, as the transpose of [out, k³ · in]: on the processor, PyTorch multiplies float16
    # and bfloat16 by a right operand laid out by rows some 80 times slower)
    wk = w.reshape(co, k3 * ci).t()
    out = torch.empty(n, co, dtype=feats.dtype, device=feats.device)
    rows = max(1, _GATHER_BYTES // (k3 * ci * feats.element_size()))
    for start in range(0, n, rows):
        index = table[start:start + rows].long()
        missing = index >= n
        # (a missing neighbour is read at the last voxel, then set to zero: no padded copy of all the features)
        block = feats[index.clamp_(max=n - 1)]
        block.masked_fill_(missing.unsqueeze(-1), 0)
        block = block.reshape(-1, k3 * ci)
        out[start:start + rows] = block @ wk if b is None else torch.addmm(b, block, wk)
        del index, missing, block
    return out


class SparseConv3d(nn.Module):
    """Submanifold sparse convolution (stride 1, no padding), FlexGEMM's layout of weights."""

    def __init__(self, in_channels, out_channels, kernel_size, stride=1, dilation=1, padding=None, bias=True,
                 indice_key=None):
        super().__init__()
        k = tuple(kernel_size) if isinstance(kernel_size, (list, tuple)) else (kernel_size,) * 3
        if stride not in (1, (1, 1, 1), [1, 1, 1]) or dilation not in (1, (1, 1, 1), [1, 1, 1]) or padding:
            raise NotImplementedError('Only submanifold convolutions of stride 1 are written (as FlexGEMM)')
        self.in_channels, self.out_channels, self.kernel_size = in_channels, out_channels, k
        self.weight = nn.Parameter(torch.empty(out_channels, *k, in_channels))
        if bias:
            self.bias = nn.Parameter(torch.empty(out_channels))
        else:
            self.register_parameter('bias', None)

    def forward(self, x):
        return x.replace(submanifold_conv3d(x, self.weight, self.bias))


def subdivide(coords, subdivision, factor=2):
    """Where the sub-voxels a subdivision keeps go (SparseChannel2Spatial without its cache): `subdivision`
    [N, factor³] (bool) says which of the factor³ children of each voxel exist, bit i of a child's index adding 1
    along axis i (x, y, z). → (their coordinates [M, 4], int32; for each, its row in the features of the voxels
    reshaped to [N · factor³, C / factor³])."""
    leaves = subdivision.sum(dim=-1)
    subidx = subdivision.nonzero()[:, -1]
    new_coords = coords.clone()
    new_coords[:, 1:] *= factor
    new_coords = torch.repeat_interleave(new_coords, leaves, dim=0, output_size=subidx.shape[0])
    for i in range(coords.shape[-1] - 1):
        new_coords[:, i + 1] += subidx // factor**i % factor
    idx = torch.repeat_interleave(torch.arange(coords.shape[0], device=coords.device), leaves, dim=0,
                                  output_size=subidx.shape[0])
    return new_coords, idx * factor ** (coords.shape[-1] - 1) + subidx


def spread(x, coords, place, factor=2, spatial_cache=None):
    """The features of `x` [N, C] moved to the sub-voxels of `subdivide` ([M, C / factor³]), a tensor one scale
    finer; a new spatial cache unless one is given (TRELLIS.2 keeps none there)."""
    cut = factor ** (x.coords.shape[-1] - 1)
    feats = x.feats.reshape(x.feats.shape[0] * cut, -1)[place]
    shape = None if x._shape is None else torch.Size([x._shape[0], x._shape[1] // cut])
    return SparseTensor(feats, coords, shape, tuple(s / factor for s in x._scale), spatial_cache)


class SparseChannel2Spatial(nn.Module):
    """Upsampling by `factor`: the channels of each voxel spread over the children its subdivision keeps."""

    def __init__(self, factor=2):
        super().__init__()
        self.factor = factor

    def forward(self, x, subdivision):
        if subdivision is None:
            raise ValueError('A subdivision is needed to upsample (none is kept from a downsampling here)')
        coords, place = subdivide(x.coords, subdivision.feats, self.factor)
        return spread(x, coords, place, self.factor)
