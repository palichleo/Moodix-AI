"""TRELLIS.2 in the engine (0.6.577): what replaces FlexGEMM, flash-attn and O-Voxel (the submanifold convolution,
the attention of the voxels, the mesh of a flexible dual grid, the trilinear reading of the colours), the sampler,
the networks built small, and DINOv3, all on the processor (no card). The files of TRELLIS.2-4B and of DINOv3 are
read when they are where Moodix keeps them (their keys and shapes only), and DINOv3 is compared with transformers'
when both are there."""

import json
import math
import tempfile
import unittest
from pathlib import Path

import numpy as np
import torch
import torch.nn.functional as F

from runner.trellis2 import attention, dinov3, mesh, models, pipeline, samplers
from runner.trellis2 import sparse as sp

# Where Moodix keeps the weights on the machine they were taken on (the tests that read them are skipped elsewhere).
MODELS = Path(r'F:\Programmation\local-UI\models\3d')
TRELLIS2 = MODELS / 'TRELLIS.2-4B'
DINOV3 = MODELS / 'dinov3-vitl16-pretrain-lvd1689m'


def random_voxels(n, side, seed, batch=0):
    g = torch.Generator().manual_seed(seed)
    cells = torch.unique(torch.randint(0, side, (n, 3), generator=g), dim=0)
    return torch.cat([torch.full((cells.shape[0], 1), batch, dtype=torch.long), cells], 1).int()


class DictStore(dict):
    """A store of weights as runner.models.residency gives them (keys() and get_tensor())."""

    def get_tensor(self, name):
        return self[name]


class HeaderStore:
    """The tensors of a safetensors file as meta tensors: its keys and shapes, read from its header alone."""

    TYPES = dict(BF16=torch.bfloat16, F16=torch.float16, F32=torch.float32)

    def __init__(self, path):
        from safetensors import safe_open

        self.file = safe_open(str(path), 'pt')

    def keys(self):
        return list(self.file.keys())

    def get_tensor(self, name):
        part = self.file.get_slice(name)
        return torch.empty(part.get_shape(), dtype=self.TYPES[part.get_dtype()], device='meta')


def random_state(network, seed):
    """Weights for each tensor of a network built without memory: small values, norms near 1."""
    g = torch.Generator().manual_seed(seed)
    state = DictStore()
    for name, meta in network.state_dict(keep_vars=True).items():
        value = torch.randn(tuple(meta.shape), generator=g) * 0.1
        if name.endswith('norm.weight') or 'norm1.weight' in name or 'norm2.weight' in name or 'gamma' in name:
            value = value + 1
        state[name] = value
    return state


def tiny(config, seed=0):
    """The network of `config` with random weights, through models.load (its file of configuration written)."""
    network = models.build(config)
    state = random_state(network, seed)
    with tempfile.TemporaryDirectory() as folder:
        path = Path(folder) / 'net.json'
        path.write_text(json.dumps(config), encoding='utf-8')
        return models.load(path, state, 'cpu'), state


def reference_phases(coords, head_dim, base=10000.0):
    """The rotary angles of TRELLIS.2 written plainly: pair j < 3 · f turns by coord[j // f] / base ** ((j % f) / f),
    f = head_dim // 6; the pairs left do not turn."""
    f = head_dim // 2 // 3
    angles = torch.zeros(coords.shape[0], head_dim // 2, dtype=torch.float64)
    for j in range(3 * f):
        angles[:, j] = coords[:, j // f].double() / base ** ((j % f) / f)
    return angles


def reference_turn(x, angles):
    """x [N, H, D] with each pair of channels (2j, 2j + 1) turned by angles [N, D // 2]."""
    x = x.double()
    cos, sin = torch.cos(angles)[:, None, :], torch.sin(angles)[:, None, :]
    even, odd = x[..., 0::2], x[..., 1::2]
    out = torch.empty_like(x)
    out[..., 0::2] = even * cos - odd * sin
    out[..., 1::2] = even * sin + odd * cos
    return out


def reference_attention(q, k, v, allowed):
    """q, k, v [N, H, D] (float64), allowed [N, N] (bool) → [N, H, D]."""
    scores = torch.einsum('nhd,mhd->hnm', q, k) / math.sqrt(q.shape[-1])
    scores = scores.masked_fill(~allowed[None], float('-inf'))
    return torch.einsum('hnm,mhd->nhd', scores.softmax(-1), v)


class ConvolutionTests(unittest.TestCase):
    def dense(self, coords, feats, weight, bias, side):
        grid = torch.zeros(1, feats.shape[1], side, side, side)
        grid[0, :, coords[:, 1], coords[:, 2], coords[:, 3]] = feats.t()
        out = F.conv3d(grid, weight.permute(0, 4, 1, 2, 3), bias, padding=1)
        return out[0][:, coords[:, 1], coords[:, 2], coords[:, 3]].t()

    def test_a_kernel_of_three_is_the_dense_convolution_read_at_the_voxels(self):
        coords = random_voxels(300, 9, 1)
        g = torch.Generator().manual_seed(2)
        feats = torch.randn(coords.shape[0], 5, generator=g)
        weight = torch.randn(6, 3, 3, 3, 5, generator=g)
        bias = torch.randn(6, generator=g)
        x = sp.SparseTensor(feats, coords)
        out = sp.submanifold_conv3d(x, weight, bias)
        # (the weights' kD runs along x, kH along y, kW along z: the dense grid is laid [x, y, z])
        self.assertLess(float((out - self.dense(coords, feats, weight, bias, 9)).abs().max()), 1e-5)
        key = 'SubMConv3d_neighbor_cache_3x3x3_dilation(1, 1, 1)'
        self.assertIsNotNone(x.get_spatial_cache(key))
        self.assertIs(x.replace(feats * 2).get_spatial_cache(key), x.get_spatial_cache(key))

    def test_the_voxels_are_taken_in_blocks_without_changing_the_result(self):
        coords = random_voxels(200, 7, 3)
        g = torch.Generator().manual_seed(4)
        feats = torch.randn(coords.shape[0], 4, generator=g)
        weight = torch.randn(3, 3, 3, 3, 4, generator=g)
        whole = sp.submanifold_conv3d(sp.SparseTensor(feats, coords), weight, None)
        kept = sp._GATHER_BYTES
        try:
            sp._GATHER_BYTES = 27 * 4 * 4 * 7  # 7 voxels a block
            blocks = sp.submanifold_conv3d(sp.SparseTensor(feats, coords), weight, None)
        finally:
            sp._GATHER_BYTES = kept
        self.assertLess(float((whole - blocks).abs().max()), 1e-5)
        self.assertLess(float((whole - self.dense(coords, feats, weight, None, 7)).abs().max()), 1e-5)

    def test_the_module_reads_the_layout_of_the_files_of_trellis2(self):
        conv = sp.SparseConv3d(4, 3, 3)
        self.assertEqual(tuple(conv.weight.shape), (3, 3, 3, 3, 4))
        with self.assertRaises(NotImplementedError):
            sp.SparseConv3d(4, 3, 3, stride=2)


class SubdivisionTests(unittest.TestCase):
    def test_the_children_kept_are_placed_by_the_bits_of_their_index(self):
        coords = torch.tensor([[0, 1, 2, 3], [0, 4, 5, 6]], dtype=torch.int32)
        kept = torch.zeros(2, 8, dtype=torch.bool)
        kept[0, [0, 7]] = True
        kept[1, 5] = True
        feats = torch.arange(2 * 16, dtype=torch.float32).reshape(2, 16)
        up = sp.SparseChannel2Spatial(2)(sp.SparseTensor(feats, coords), sp.SparseTensor(kept, coords))
        self.assertEqual(up.coords.dtype, torch.int32)
        self.assertEqual(up.coords.tolist(), [[0, 2, 4, 6], [0, 3, 5, 7], [0, 9, 10, 13]])
        # (child i of a voxel takes the i-th eighth of its channels)
        self.assertEqual(up.feats.tolist(), [[0, 1], [14, 15], [26, 27]])
        self.assertEqual(tuple(up._scale), tuple(s / 2 for s in sp.ONE))


class TrilinearTests(unittest.TestCase):
    def test_a_full_volume_reads_as_grid_sample(self):
        side = 6
        full = torch.argwhere(torch.ones(side, side, side, dtype=torch.bool)).int()
        g = torch.Generator().manual_seed(5)
        values = torch.randn(full.shape[0], 3, generator=g)
        points = torch.rand(60, 3, generator=g) * (side - 1) + 0.5
        mine = mesh.trilinear(values, full, points)
        volume = torch.zeros(1, 3, side, side, side)
        volume[0, :, full[:, 0], full[:, 1], full[:, 2]] = values.t()
        where = (points / side) * 2 - 1
        theirs = F.grid_sample(volume, where[:, [2, 1, 0]].reshape(1, 1, 1, -1, 3), align_corners=False)
        self.assertLess(float((mine - theirs[0, :, 0, 0].t()).abs().max()), 1e-5)

    def test_the_voxels_missing_are_left_out_and_the_others_weigh_more(self):
        coords = torch.tensor([[2, 2, 2], [3, 2, 2], [6, 6, 6]], dtype=torch.int32)
        values = torch.tensor([[1.0], [3.0], [5.0]])
        points = torch.tensor([
            [3.0, 2.5, 2.5],    # half way between the first two: their mean
            [2.5, 2.9, 2.5],    # at the first, its neighbours above missing: its value
            [6.5, 6.5, 6.5],    # at the centre of the last
            [4.6, 4.6, 4.6],    # no voxel among the eight around: zero
            [-40.0, 2.5, 2.5],  # far outside: zero
        ])
        self.assertEqual(mesh.trilinear(values, coords, points)[:, 0].tolist(), [2.0, 1.0, 5.0, 0.0, 0.0])

    def test_the_attributes_of_a_point_of_the_object_are_read_at_its_place_in_the_grid(self):
        volume = pipeline.Volume(torch.tensor([[0, 0, 0], [511, 3, 7]], dtype=torch.int32),
                                 torch.arange(12, dtype=torch.float32).reshape(2, 6), 512)
        centres = (torch.tensor([[0, 0, 0], [511, 3, 7]], dtype=torch.float32) + 0.5) / 512 - 0.5
        self.assertEqual(pipeline.attributes_at(volume, centres).tolist(), volume.attrs.tolist())


def hollow_box(side, low, high):
    """The voxels of a flexible dual grid around the box of corners low..high - 1 (inside), the dual vertices at
    the voxels' centres, and which of each voxel's three edges cross: as O-Voxel lays them (the x edge of voxel
    (x, y, z) runs from corner (x, y + 1, z + 1) to corner (x + 1, y + 1, z + 1))."""
    inside = torch.zeros(side + 1, side + 1, side + 1, dtype=torch.bool)
    inside[low:high, low:high, low:high] = True
    voxels, flags = [], []
    for x, y, z in np.ndindex(side, side, side):
        near = inside[x:x + 2, y:y + 2, z:z + 2]
        if near.any() and not near.all():
            voxels.append((x, y, z))
            c = inside[x + 1, y + 1, z + 1]
            flags.append([bool(inside[x, y + 1, z + 1] != c), bool(inside[x + 1, y, z + 1] != c),
                          bool(inside[x + 1, y + 1, z] != c)])
    return torch.tensor(voxels, dtype=torch.int32), torch.tensor(flags)


class MeshTests(unittest.TestCase):
    def edges_twice(self, faces):
        edges = {}
        for a, b, c in faces.tolist():
            for u, v in ((a, b), (b, c), (c, a)):
                edges[(min(u, v), max(u, v))] = edges.get((min(u, v), max(u, v)), 0) + 1
        return set(edges.values()) == {2}

    def test_a_hollow_box_gives_a_closed_surface_of_two_triangles_per_edge_crossed(self):
        side = 8
        voxels, flags = hollow_box(side, 2, 6)
        dual = torch.full((voxels.shape[0], 3), 0.5)
        for weights in (torch.ones(voxels.shape[0], 1), None):
            vertices, faces = mesh.flexible_dual_grid_to_mesh(voxels, dual, flags, weights, grid_size=side)
            self.assertEqual(faces.dtype, torch.int32)
            self.assertEqual(vertices.shape[0], voxels.shape[0])
            # (6 sides of 4 × 4 squares, each crossed by one edge → a quad)
            self.assertEqual(faces.shape[0], 2 * 6 * 16)
            self.assertTrue(self.edges_twice(faces))
            expected = (voxels.float() + 0.5) / side - 0.5
            self.assertLess(float((vertices - expected).abs().max()), 1e-6)

    def test_the_split_follows_the_weights_of_the_four_corners(self):
        voxels = torch.tensor([[1, 1, 1], [1, 1, 2], [1, 2, 2], [1, 2, 1]], dtype=torch.int32)
        flags = torch.tensor([[True, False, False]] + [[False, False, False]] * 3)
        dual = torch.full((4, 3), 0.5)
        _, faces = mesh.flexible_dual_grid_to_mesh(voxels, dual, flags, torch.tensor([[2.0], [1.0], [2.0], [1.0]]),
                                                   grid_size=4)
        self.assertEqual(faces.tolist(), [[0, 1, 2], [0, 2, 3]])
        _, faces = mesh.flexible_dual_grid_to_mesh(voxels, dual, flags, torch.tensor([[1.0], [2.0], [1.0], [2.0]]),
                                                   grid_size=4)
        self.assertEqual(faces.tolist(), [[0, 1, 3], [3, 1, 2]])

    def test_a_neighbour_outside_the_grid_is_absent(self):
        # The x edge of voxel (0, 0, 3) needs (0, 0, 4) and (0, 1, 4), outside a grid of 4: without the bounds
        # their keys would be those of (0, 1, 0) and (0, 2, 0), present here.
        voxels = torch.tensor([[0, 0, 3], [0, 1, 0], [0, 2, 0], [0, 1, 3]], dtype=torch.int32)
        flags = torch.tensor([[True, False, False]] + [[False, False, False]] * 3)
        _, faces = mesh.flexible_dual_grid_to_mesh(voxels, torch.full((4, 3), 0.5), flags, torch.ones(4, 1),
                                                   grid_size=4)
        self.assertEqual(faces.shape[0], 0)


class RotaryTests(unittest.TestCase):
    def test_the_phases_turn_each_axis_by_its_frequencies(self):
        coords = random_voxels(40, 30, 6)[:, 1:]
        head_dim = 64
        phases = attention.rope_phases(coords, attention.rope_frequencies(head_dim), head_dim)
        self.assertEqual(tuple(phases.shape), (coords.shape[0], 32))
        angles = reference_phases(coords, head_dim)
        self.assertLess(float((phases - torch.polar(torch.ones_like(angles), angles)).abs().max()), 1e-4)
        x = torch.randn(coords.shape[0], 2, head_dim)
        self.assertLess(float((attention.rotate(x, phases).double() - reference_turn(x, angles)).abs().max()), 1e-4)

    def test_the_phases_of_the_structure_are_made_for_real_though_built_without_memory(self):
        config = dict(name='SparseStructureFlowModel', args=dict(
            resolution=3, in_channels=2, out_channels=2, model_channels=64, cond_channels=8, num_blocks=1,
            num_heads=2, mlp_ratio=2, pe_mode='rope', share_mod=True, qk_rms_norm=True, qk_rms_norm_cross=True,
            dtype='bfloat16'))
        network = models.build(config)
        self.assertFalse(network.rope_phases.is_meta)
        cells = torch.argwhere(torch.ones(3, 3, 3, dtype=torch.bool))
        angles = reference_phases(cells, 32)
        self.assertLess(float((network.rope_phases - torch.polar(torch.ones_like(angles), angles)).abs().max()), 1e-5)


class SparseAttentionTests(unittest.TestCase):
    def setUp(self):
        torch.manual_seed(7)
        self.coords = torch.cat([random_voxels(30, 6, 8, batch=0), random_voxels(45, 6, 9, batch=1)])
        self.channels, self.heads = 32, 2

    def module(self, **kwargs):
        module = attention.SparseMultiHeadAttention(self.channels, self.heads, **kwargs)
        with torch.no_grad():
            for p in module.parameters():
                p.copy_(torch.randn_like(p) * 0.3 + (1 if p.dim() == 2 and p.shape[0] == self.heads else 0))
        return module.eval()

    def projections(self, module, x):
        q, k, v = module.to_qkv(x.feats).reshape(-1, 3, self.heads, self.channels // self.heads).unbind(1)
        q, k = module.q_rms_norm(q), module.k_rms_norm(k)
        angles = reference_phases(x.coords[:, 1:], self.channels // self.heads)
        return reference_turn(q, angles), reference_turn(k, angles), v.double()

    def test_each_object_attends_to_its_voxels_alone(self):
        module = self.module(type='self', attn_mode='full', use_rope=True, qk_rms_norm=True)
        x = sp.SparseTensor(torch.randn(self.coords.shape[0], self.channels), self.coords)
        with torch.no_grad():
            mine = module(x).feats
            q, k, v = self.projections(module, x)
            same = self.coords[:, 0][:, None] == self.coords[:, 0][None]
            h = reference_attention(q, k, v, same).float()
            theirs = module.to_out(h.reshape(h.shape[0], -1))
        self.assertLess(float((mine - theirs).abs().max()), 1e-4)

    def check_windows(self, mode, window, shifts):
        module = self.module(type='self', attn_mode=mode, window_size=window, shift_window=shifts[0], use_rope=True,
                             qk_rms_norm=True)
        x = sp.SparseTensor(torch.randn(self.coords.shape[0], self.channels), self.coords)
        with torch.no_grad():
            mine = module(x).feats
            q, k, v = self.projections(module, x)
            parts = []
            for heads, shift in zip(([slice(None)] if len(shifts) == 1 else [slice(1, 2), slice(0, 1)]), shifts):
                cell = torch.cat([self.coords[:, :1], (self.coords[:, 1:] + torch.tensor(shift or (0, 0, 0)))
                                  // window], 1)
                same = (cell[:, None] == cell[None]).all(-1)
                parts.append(reference_attention(q[:, heads], k[:, heads], v[:, heads], same))
            h = torch.cat(parts, 1).float()
            theirs = module.to_out(h.reshape(h.shape[0], -1))
        self.assertLess(float((mine - theirs).abs().max()), 1e-4)

    def test_a_window_attends_to_the_voxels_of_its_window(self):
        self.check_windows('windowed', 4, [(1, 2, 3)])

    def test_double_windows_shift_half_of_the_heads_by_half_a_window(self):
        # (the second half of the heads in windows not moved, the first half moved by half a window)
        self.check_windows('double_windowed', 4, [(0, 0, 0), (2, 2, 2)])

    def test_each_object_reads_its_own_row_of_the_image(self):
        module = self.module(type='cross', ctx_channels=8, qk_rms_norm=True)
        x = sp.SparseTensor(torch.randn(self.coords.shape[0], self.channels), self.coords)
        context = torch.randn(2, 11, 8)
        with torch.no_grad():
            mine = module(x, context).feats
            d = self.channels // self.heads
            q = module.q_rms_norm(module.to_q(x.feats).reshape(-1, self.heads, d)).double()
            k, v = module.to_kv(context).reshape(2, 11, 2, self.heads, d).unbind(2)
            k = module.k_rms_norm(k).double()
            rows = []
            for b, part in enumerate(x.layout):
                allowed = torch.ones(part.stop - part.start, 11, dtype=torch.bool)
                scores = torch.einsum('nhd,mhd->hnm', q[part], k[b]) / math.sqrt(d)
                rows.append(torch.einsum('hnm,mhd->nhd', scores.masked_fill(~allowed[None], -1e9).softmax(-1),
                                         v[b].double()))
            h = torch.cat(rows).float()
            theirs = module.to_out(h.reshape(h.shape[0], -1))
        self.assertLess(float((mine - theirs).abs().max()), 1e-4)


class Toy:
    """A flow whose velocity is cond · x + t / 1000 (cond a number per row), its calls recorded."""

    def __init__(self):
        self.calls = []

    def __call__(self, x, t, cond, **kwargs):
        self.calls.append((float(t[0]), float(cond.flatten()[0]), sorted(kwargs)))
        return x * cond.flatten()[0] + t[0] / 1000


class SamplerTests(unittest.TestCase):
    def schedule(self, steps, rescale):
        s = np.linspace(1, 0, steps + 1)
        return (rescale * s / (1 + (rescale - 1) * s)).tolist()

    def test_euler_steps_with_guidance_and_its_rescale_inside_the_interval(self):
        sampler = samplers.FlowEulerGuidanceIntervalSampler(sigma_min=1e-5)
        noise = torch.randn(1, 2, 3, generator=torch.Generator().manual_seed(1))
        cond, neg = torch.full((1, 1), 0.5), torch.zeros(1, 1)
        model, seen = Toy(), []
        out = sampler.sample(model, noise, cond, neg, steps=4, rescale_t=3.0, guidance_strength=7.5,
                             guidance_interval=(0.6, 1.0), guidance_rescale=0.7, step=lambda *a: seen.append(a))
        self.assertEqual(seen, [(1, 4), (2, 4), (3, 4), (4, 4)])
        t_seq = self.schedule(4, 3.0)
        # (inside the interval: with the image, then without it; outside: with the image alone)
        expected_calls = []
        for t in t_seq[:-1]:
            expected_calls += [(1000 * t, 0.5), (1000 * t, 0.0)] if 0.6 <= t <= 1.0 else [(1000 * t, 0.5)]
        self.assertEqual([(round(a, 3), b) for a, b, _ in model.calls], [(round(a, 3), b) for a, b in expected_calls])
        x = noise.double()
        for t, t_prev in zip(t_seq[:-1], t_seq[1:]):
            pos = x * 0.5 + t
            if 0.6 <= t <= 1.0:
                neg_v = x * 0.0 + t
                pred = 7.5 * pos - 6.5 * neg_v
                a, b = 1 - 1e-5, 1e-5 + (1 - 1e-5) * t
                x0_pos, x0_cfg = a * x - b * pos, a * x - b * pred
                x0 = 0.7 * x0_cfg * (x0_pos.std() / x0_cfg.std()) + 0.3 * x0_cfg
                pred = (a * x - x0) / b
            else:
                pred = pos
            x = x - (t - t_prev) * pred
        self.assertLess(float((out.double() - x).abs().max()), 1e-5)
        again = sampler.sample(Toy(), noise, cond, neg, steps=4, rescale_t=3.0, guidance_strength=7.5,
                               guidance_interval=(0.6, 1.0), guidance_rescale=0.7)
        self.assertTrue(torch.equal(out, again))

    def test_a_strength_of_one_reads_the_image_alone_and_the_texture_is_given_beside(self):
        sampler = samplers.FlowEulerGuidanceIntervalSampler(sigma_min=1e-5)
        model = Toy()
        sampler.sample(model, torch.ones(1, 2), torch.full((1, 1), 0.5), torch.zeros(1, 1), steps=3,
                       guidance_strength=1.0, guidance_interval=(0.0, 1.0), concat_cond='shape')
        self.assertEqual([b for _, b, _ in model.calls], [0.5, 0.5, 0.5])
        self.assertEqual({tuple(k) for _, _, k in model.calls}, {('concat_cond',)})

    def test_the_predictions_of_several_views_are_averaged_at_every_step(self):
        sampler = samplers.FlowEulerGuidanceIntervalSampler(sigma_min=1e-5)
        noise = torch.ones(1, 3)
        views = torch.tensor([[0.2], [0.6]])
        one = sampler.sample(Toy(), noise, torch.full((1, 1), 0.4), torch.zeros(1, 1), steps=3,
                             guidance_strength=3.0, guidance_interval=(0.0, 1.0))
        both = sampler.sample(Toy(), noise, views, torch.zeros(1, 1), steps=3, guidance_strength=3.0,
                              guidance_interval=(0.0, 1.0))
        # (the velocity is linear in cond: the mean of the two views is that of cond 0.4)
        self.assertLess(float((one - both).abs().max()), 1e-6)

    def test_the_spread_of_a_sparse_tensor_is_taken_over_each_object(self):
        coords = torch.cat([random_voxels(20, 5, 1, batch=0), random_voxels(30, 5, 2, batch=1)])
        feats = torch.randn(coords.shape[0], 4)
        std = sp.SparseTensor(feats, coords).std(dim=[1], keepdim=True)
        n0 = int((coords[:, 0] == 0).sum())
        expected = torch.stack([feats[:n0].std(unbiased=False), feats[n0:].std(unbiased=False)])[:, None]
        self.assertEqual(tuple(std.shape), (2, 1))
        self.assertLess(float((std - expected).abs().max()), 1e-5)


def small_flow(name='SLatFlowModel', **changes):
    args = dict(resolution=8, in_channels=4, out_channels=4, model_channels=64, cond_channels=16, num_blocks=2,
                num_heads=2, mlp_ratio=2, pe_mode='rope', share_mod=True, initialization='scaled', qk_rms_norm=True,
                qk_rms_norm_cross=True, dtype='bfloat16')
    args.update(changes)
    return dict(name=name, args=args)


def small_decoder(name, **changes):
    args = dict(model_channels=[64, 32, 16], latent_channels=4, num_blocks=[1, 1, 1],
                block_type=['SparseConvNeXtBlock3d'] * 3, up_block_type=['SparseResBlockC2S3d'] * 2,
                block_args=[{}, {}, {}], use_fp16=True)
    args.update(dict(resolution=32) if name == 'FlexiDualGridVaeDecoder' else dict(out_channels=6))
    args.update(changes)
    return dict(name=name, args=args)


class NetworkTests(unittest.TestCase):
    def test_a_flow_keeps_its_blocks_in_its_type_and_the_rest_in_float32(self):
        network, _ = tiny(small_flow(), seed=1)
        self.assertEqual(network.blocks[0].self_attn.to_qkv.weight.dtype, torch.bfloat16)
        self.assertEqual(network.blocks[0].modulation.dtype, torch.float32)
        self.assertEqual(network.blocks[0].self_attn.q_rms_norm.gamma.dtype, torch.float32)
        self.assertEqual(network.t_embedder.mlp[0].weight.dtype, torch.float32)
        self.assertEqual(network.input_layer.weight.dtype, torch.float32)
        coords = random_voxels(50, 8, 3)
        x = sp.SparseTensor(torch.randn(coords.shape[0], 2), coords)
        shape = sp.SparseTensor(torch.randn(coords.shape[0], 2), coords)
        with torch.no_grad():
            out = network(x, torch.tensor([500.0]), torch.randn(1, 5, 16), concat_cond=shape)
        self.assertEqual(tuple(out.feats.shape), (coords.shape[0], 4))
        self.assertEqual(out.feats.dtype, torch.float32)
        self.assertTrue(torch.isfinite(out.feats).all())

    def test_the_flow_of_the_structure_works_on_its_cells(self):
        network, _ = tiny(small_flow('SparseStructureFlowModel', resolution=4), seed=2)
        self.assertEqual(network.rope_phases.device.type, 'cpu')
        with torch.no_grad():
            out = network(torch.randn(1, 4, 4, 4, 4), torch.tensor([900.0]), torch.randn(1, 5, 16))
        self.assertEqual(tuple(out.shape), (1, 4, 4, 4, 4))
        self.assertTrue(torch.isfinite(out).all())

    def test_weights_of_another_network_or_of_another_shape_are_refused(self):
        config = small_flow()
        network = models.build(config)
        state = random_state(network, 3)
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / 'net.json'
            path.write_text(json.dumps(config), encoding='utf-8')
            extra = DictStore(state, stray=torch.zeros(1))
            with self.assertRaisesRegex(ValueError, r"missing \[\], extra \['stray'\]"):
                models.load(path, extra, 'cpu')
            missing = DictStore(state)
            del missing['out_layer.bias']
            with self.assertRaisesRegex(ValueError, r"missing \['out_layer.bias'\], extra \[\]"):
                models.load(path, missing, 'cpu')
            wrong = DictStore(state, **{'out_layer.bias': torch.zeros(5)})
            with self.assertRaisesRegex(ValueError, r'out_layer.bias has the shape \(5,\)'):
                models.load(path, wrong, 'cpu')
        with self.assertRaises(ValueError):
            models.build(dict(name='SparseStructureEncoder', args={}))

    def test_the_decoders_of_shape_and_colours_give_a_mesh_and_colours_on_the_same_voxels(self):
        shape_decoder, _ = tiny(small_decoder('FlexiDualGridVaeDecoder'), seed=4)
        colour_decoder, _ = tiny(small_decoder('SparseUnetVaeDecoder', pred_subdiv=False), seed=5)
        self.assertEqual(shape_decoder.blocks[0][0].conv.weight.dtype, torch.float16)
        self.assertEqual(shape_decoder.from_latent.weight.dtype, torch.float32)
        coords = random_voxels(60, 8, 6)
        latent = sp.SparseTensor(torch.randn(coords.shape[0], 4) * 3, coords)
        with torch.no_grad():
            vertices, faces, subs = pipeline.decode_shape(shape_decoder, latent, 32)
            finest = shape_decoder.upsample(latent, upsample_times=2)
            volume = pipeline.decode_texture(colour_decoder, latent, subs)
        self.assertEqual(vertices.dtype, torch.float32)
        self.assertEqual(faces.dtype, torch.int32)
        self.assertEqual(len(subs), 2)
        self.assertEqual(subs.resolution, 32)
        # (the decoder of the colours, guided by the subdivisions of the shape, ends on the voxels of the mesh)
        self.assertEqual(vertices.shape[0], volume.coords.shape[0])
        self.assertTrue(torch.equal(finest[:, 1:], volume.coords))
        self.assertEqual(tuple(volume.attrs.shape), (volume.coords.shape[0], 6))
        self.assertEqual(volume.resolution, 32)
        if faces.shape[0]:
            self.assertLess(int(faces.max()), vertices.shape[0])


class PipelineTests(unittest.TestCase):
    def test_the_object_is_cropped_to_its_square_on_black_and_a_large_image_reduced_first(self):
        from PIL import Image

        image = Image.new('RGBA', (2048, 1024), (0, 0, 0, 0))
        image.paste(Image.new('RGBA', (400, 200), (200, 100, 50, 255)), (800, 400))
        out = pipeline.preprocess_image(image)
        self.assertEqual(out.mode, 'RGB')
        # (2048 → 1024 wide: the object 200 × 100 there, its square 200 less the rounding of its corners)
        self.assertTrue(196 <= out.size[0] <= 200, out.size)
        self.assertEqual(out.size[0], out.size[1])
        pixels = np.asarray(out)
        self.assertEqual(pixels[0, 0].tolist(), [0, 0, 0])
        self.assertLessEqual(np.abs(pixels[out.size[1] // 2, out.size[0] // 2].astype(int) - [200, 100, 50]).max(), 1)
        with self.assertRaises(ValueError):
            pipeline.preprocess_image(Image.new('RGBA', (64, 64), (0, 0, 0, 0)))

    def test_the_conditions_are_the_tokens_of_each_view_and_zeros_of_one_row(self):
        from PIL import Image

        class Encoder:
            def __init__(self):
                self.pixels = []

            def features(self, pixels):
                self.pixels.append(pixels)
                return pixels.mean(dim=(2, 3))[:, None, :].repeat(1, 5, 1)

        encoder = Encoder()
        views = [Image.new('RGB', (100, 100), (255, 0, 0)), Image.new('RGB', (100, 100), (0, 0, 255))]
        cond = pipeline.get_cond(encoder, views, 32, 'cpu')
        self.assertEqual([tuple(p.shape) for p in encoder.pixels], [(1, 3, 32, 32)] * 2)
        self.assertEqual(tuple(cond['cond'].shape), (2, 5, 3))
        self.assertEqual(tuple(cond['neg_cond'].shape), (1, 5, 3))
        self.assertFalse(cond['neg_cond'].any())
        red = (torch.tensor([1.0, 0.0, 0.0]) - torch.tensor(pipeline.MEAN)) / torch.tensor(pipeline.STD)
        self.assertLess(float((cond['cond'][0, 0] - red).abs().max()), 1e-5)

    def test_the_noises_are_drawn_from_the_generator_in_the_order_of_trellis2(self):
        class Flow:
            resolution, in_channels = 2, 3

        class Echo:
            def sample(self, model, noise, cond, neg_cond, step=None, **params):
                return noise

        generator = torch.Generator().manual_seed(42)
        cond = dict(cond=torch.zeros(1, 1), neg_cond=torch.zeros(1, 1))
        z = pipeline.sample_sparse_structure(Flow(), Echo(), {}, cond, generator, 'cpu')
        coords = random_voxels(10, 4, 1)
        norm = dict(mean=[0.0] * 3, std=[1.0] * 3)
        shape = pipeline.sample_shape(Flow(), Echo(), {}, norm, cond, coords, generator, 'cpu')
        torch.manual_seed(42)
        self.assertTrue(torch.equal(z, torch.randn(1, 3, 2, 2, 2)))
        self.assertTrue(torch.equal(shape.feats, torch.randn(coords.shape[0], 3)))

    def test_the_finer_voxels_of_the_cascade_and_the_resolution_never_lowered_from_1024(self):
        class Decoder:
            def __init__(self, coords):
                self.coords = coords

            def upsample(self, slat, upsample_times):
                self.times = upsample_times
                return self.coords

        fine = torch.tensor([[0, 0, 0, 0], [0, 7, 7, 7], [0, 8, 0, 0], [0, 511, 255, 3]], dtype=torch.int32)
        decoder = Decoder(fine)
        coords, resolution = pipeline.finer_coords(decoder, None, None, 1024, max_tokens=2)
        self.assertEqual(decoder.times, 4)
        self.assertEqual(resolution, 1024)
        # ((c + 0.5) / 512 · 64: eight voxels of 512 make one of 64)
        self.assertEqual(coords.tolist(), [[0, 0, 0, 0], [0, 1, 0, 0], [0, 63, 31, 0]])
        # (10 and 11 fall in two voxels of 1536 // 16 = 96, in one of 1408 // 16 = 88)
        near = Decoder(torch.tensor([[0, 10, 0, 0], [0, 11, 0, 0]], dtype=torch.int32))
        coords, resolution = pipeline.finer_coords(near, None, None, 1536, max_tokens=2)
        self.assertEqual((coords.tolist(), resolution), ([[0, 1, 0, 0]], 1408))
        coords, resolution = pipeline.finer_coords(decoder, None, None, 1536, max_tokens=2)
        self.assertEqual(resolution, 1024)

    def test_the_structure_kept_at_32_is_occupied_where_any_of_its_eight_voxels_is(self):
        class Decoder:
            def __call__(self, z):
                out = torch.full((1, 1, 64, 64, 64), -1.0)
                out[0, 0, 5, 9, 63] = 1.0
                out[0, 0, 4, 8, 62] = 1.0
                out[0, 0, 0, 0, 0] = 1.0
                return out

        self.assertEqual(pipeline.decode_structure(Decoder(), None, 32).tolist(), [[0, 0, 0, 0], [0, 2, 4, 31]])
        self.assertEqual(pipeline.decode_structure(Decoder(), None, 64).shape[0], 3)


class WeightsTests(unittest.TestCase):
    @unittest.skipUnless((TRELLIS2 / 'pipeline.json').is_file(), 'TRELLIS.2-4B is not where Moodix keeps it')
    def test_each_network_of_trellis2_reads_exactly_the_tensors_of_its_file(self):
        names = json.loads((TRELLIS2 / 'pipeline.json').read_text(encoding='utf-8'))['args']['models']
        for name, place in names.items():
            if name == 'sparse_structure_decoder':
                continue  # (TRELLIS-image-large's, read by runner/trellis/models.py)
            base = TRELLIS2 / place
            with self.subTest(name=name):
                network = models.load(base.with_name(base.name + '.json'),
                                      HeaderStore(base.with_name(base.name + '.safetensors')), 'meta')
                self.assertGreater(sum(p.numel() for p in network.parameters()), 4 * 10**8)

    @unittest.skipUnless((DINOV3 / 'model.safetensors').is_file(), 'DINOv3 is not where Moodix keeps it')
    def test_dinov3_reads_exactly_the_tensors_of_its_file_but_those_it_does_not_use(self):
        network = dinov3.load(DINOV3 / 'config.json', HeaderStore(DINOV3 / 'model.safetensors'), 'meta')
        self.assertEqual(len(network.layer), 24)
        self.assertEqual(len(network.state_dict()) + len(dinov3.UNUSED), len(HeaderStore(DINOV3 / 'model.safetensors')
                                                                             .keys()))

    @unittest.skipUnless((DINOV3 / 'model.safetensors').is_file(), 'DINOv3 is not where Moodix keeps it')
    def test_dinov3_gives_the_features_of_transformers(self):
        try:
            from transformers import DINOv3ViTModel
            from transformers.utils import logging
        except ImportError:
            self.skipTest('transformers is not installed')
        logging.disable_progress_bar()
        from safetensors import safe_open

        with safe_open(str(DINOV3 / 'model.safetensors'), 'pt') as store:
            mine = dinov3.load(DINOV3 / 'config.json', store, 'cpu')
        theirs = DINOv3ViTModel.from_pretrained(str(DINOV3), local_files_only=True).eval()
        g = torch.Generator().manual_seed(11)
        # (not square, that rows and columns of patches may not be taken for one another; TRELLIS.2 gives squares)
        pixels = torch.randn(1, 3, 256, 384, generator=g)
        with torch.no_grad():
            ours = mine.features(pixels)
            hidden = theirs.embeddings(pixels, bool_masked_pos=None)
            position = theirs.rope_embeddings(pixels)
            layers = theirs.layer if hasattr(theirs, 'layer') else theirs.model.layer
            for layer in layers:
                hidden = layer(hidden, position_embeddings=position)
            reference = F.layer_norm(hidden, hidden.shape[-1:])
        self.assertEqual(tuple(ours.shape), (1, 1 + 4 + 16 * 24, 1024))
        self.assertLess(float((ours - reference).abs().max()), 1e-4)


if __name__ == '__main__':
    unittest.main()
