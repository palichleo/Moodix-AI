"""TRELLIS in the engine (0.6.526, lot 1): what replaces spconv, xformers and the dense grid of FlexiCubes, the
reduction, the GLB, the background cut and the picture, all on the processor (no card, no weights)."""

import json
import math
import struct
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest import mock

import numpy as np
import torch
import torch.nn.functional as F
from PIL import Image

from runner.objects import cutout, glb, reduce, thumbnail
from runner.trellis import sdpa, submconv
from runner.trellis import sparse as sp
from runner.trellis.flexicubes import FlexiCubes
from runner.trellis.mesh import SparseFeatures2Mesh, cube_corners, get_defomed_verts, sparse_cube2verts

ROOT = Path(__file__).resolve().parents[2]

# What spconv 2.3.8 gave on 30/11 for these voxels, features and weights (fp32 on the card; the script is
# F:\Programmation\essai-3d\objets-3d-30-11\lot1\outil\valeurs_spconv.py, its output valeurs_spconv.json).
COORDS = [(0, 1, 1, 1), (0, 1, 1, 2), (0, 1, 2, 1), (0, 2, 1, 1), (0, 2, 2, 2), (0, 3, 3, 3), (0, 3, 2, 3),
          (0, 0, 0, 0), (0, 4, 4, 4), (0, 4, 4, 3), (0, 1, 3, 1), (0, 2, 2, 1), (0, 0, 1, 1), (0, 3, 3, 2)]
SPCONV_K3 = [[-1.625, 0.65625, -0.1875], [-1.46875, 2.15625, -1.28125], [-2.1875, -0.71875, 1.84375],
             [1.03125, -1.1875, 0.78125], [0.59375, 0.375, -1.0], [0.8125, -1.25, 1.71875],
             [-2.25, 0.59375, -1.09375], [1.40625, -1.0, 0.78125], [1.25, -0.8125, 0.46875],
             [0.90625, -1.5625, 0.4375], [1.875, -1.96875, 1.75], [-0.03125, 1.09375, -1.46875],
             [0.90625, -1.6875, 1.3125], [-0.34375, 0.1875, -0.71875]]
SPCONV_K1 = [[1.1875, -0.84375, 0.03125], [-0.1875, 0.09375, 0.0], [0.15625, -0.6875, -0.375],
             [0.15625, -0.78125, 0.96875], [-0.1875, 0.15625, -0.09375], [0.15625, -0.625, -0.46875],
             [0.15625, -0.71875, 0.875], [-0.1875, 0.21875, -0.1875], [1.1875, -0.90625, 0.125],
             [0.15625, -0.65625, 0.78125], [0.15625, -0.75, -0.28125], [1.1875, -0.84375, 0.03125],
             [-0.1875, 0.09375, 0.0], [0.15625, -0.6875, -0.375]]


def kept_inputs():
    feats = torch.tensor([[((i * 7 + c * 3) % 11 - 5) / 4 for c in range(4)] for i in range(len(COORDS))])
    w3 = torch.empty(3, 3, 3, 3, 4)
    for o, a, b, d, c in np.ndindex(*w3.shape):
        w3[o, a, b, d, c] = ((o * 13 + a * 5 + b * 3 + d * 2 + c * 7) % 9 - 4) / 8
    w1 = torch.empty(3, 1, 1, 1, 4)
    for o, c in np.ndindex(3, 4):
        w1[o, 0, 0, 0, c] = ((o * 5 + c * 3) % 7 - 3) / 8
    return feats, torch.tensor(COORDS, dtype=torch.int32), w3, w1, torch.tensor([0.25, -0.5, 0.125])


def conv(k, weight, bias):
    layer = submconv.SubMConv3d(weight.shape[-1], weight.shape[0], k)
    with torch.no_grad():
        layer.weight.copy_(weight)
        layer.bias.copy_(bias)
    return layer


def random_voxels(n, side, seed):
    g = torch.Generator().manual_seed(seed)
    cells = torch.unique(torch.randint(0, side, (n, 3), generator=g), dim=0)
    return torch.cat([torch.zeros(cells.shape[0], 1, dtype=torch.long), cells], 1).int()


class StagePeakTests(unittest.TestCase):
    def test_the_job_reports_the_largest_stage_peak(self):
        from runner.pipelines.trellis import Stage

        peaks = iter([6 * 1024**3, 1024**3])
        cuda = SimpleNamespace(
            synchronize=lambda: None,
            reset_peak_memory_stats=lambda: None,
            max_memory_allocated=lambda: next(peaks),
            empty_cache=lambda: None,
        )
        fake_torch = SimpleNamespace(cuda=cuda)
        facts = dict(seconds={}, peak_gib={})
        for name in ('shape', 'mesh'):
            with Stage(fake_torch, name, facts):
                pass
        self.assertEqual(facts['peak_gib'], dict(shape=6, mesh=1))
        self.assertEqual(facts['job_peak_gib'], 6)


class SubmanifoldConvolutionTests(unittest.TestCase):
    def tearDown(self):
        submconv.forget()

    def test_the_mesh_decoder_drops_its_large_grid_tables_before_extraction(self):
        from unittest.mock import patch
        from runner.trellis import models

        feats, coords, w3, _, bias = kept_inputs()
        grid = sp.SparseTensor(feats, coords)
        convolution = conv(3, w3, bias)
        decoder = models.SLatMeshDecoder.__new__(models.SLatMeshDecoder)
        torch.nn.Module.__init__(decoder)
        decoder.upsample = torch.nn.ModuleList()
        decoder.out_layer = torch.nn.Identity()
        with patch.object(submconv, '_KEEP_VOXELS', 1):
            decoded = convolution(grid.data)
        self.assertFalse(submconv._RECENT)
        self.assertTrue(decoded.indice_dict)
        with patch.object(models.SparseTransformerBase, 'forward', return_value=sp.SparseTensor(decoded)):
            cubes = decoder.features(grid)
        self.assertFalse(cubes.data.indice_dict)
        torch.testing.assert_close(cubes.feats, decoded.features)

    def test_the_values_of_spconv_kept(self):
        feats, coords, w3, w1, bias = kept_inputs()
        with torch.no_grad():
            k3 = conv(3, w3, bias)(submconv.SparseConvTensor(feats, coords)).features
            k1 = conv(1, w1, bias)(submconv.SparseConvTensor(feats, coords)).features
        self.assertTrue(torch.allclose(k3, torch.tensor(SPCONV_K3), atol=1e-5), k3)
        self.assertTrue(torch.allclose(k1, torch.tensor(SPCONV_K1), atol=1e-5), k1)

    def test_a_kernel_of_three_is_the_dense_convolution_read_at_the_voxels(self):
        coords = random_voxels(300, 9, 1)
        g = torch.Generator().manual_seed(2)
        feats = torch.randn(coords.shape[0], 5, generator=g, dtype=torch.float64)
        weight = torch.randn(6, 3, 3, 3, 5, generator=g, dtype=torch.float64)
        bias = torch.randn(6, generator=g, dtype=torch.float64)
        volume = torch.zeros(1, 5, 9, 9, 9, dtype=torch.float64)
        x, y, z = coords[:, 1].long(), coords[:, 2].long(), coords[:, 3].long()
        volume[0, :, x, y, z] = feats.T
        dense = F.conv3d(volume, weight.permute(0, 4, 1, 2, 3), bias, padding=1)[0, :, x, y, z].T
        layer = conv(3, weight, bias).double()
        with torch.no_grad():
            layer.weight.copy_(weight)
            layer.bias.copy_(bias)
        with torch.no_grad():
            gathered = layer(submconv.SparseConvTensor(feats, coords)).features
            submconv.forget()
            # The other path, one offset of the kernel at a time (large grids).
            kept, submconv._GATHER_BYTES = submconv._GATHER_BYTES, 0
            try:
                one_by_one = layer(submconv.SparseConvTensor(feats, coords)).features
            finally:
                submconv._GATHER_BYTES = kept
        self.assertTrue(torch.allclose(gathered, dense, atol=1e-10))
        self.assertTrue(torch.allclose(one_by_one, dense, atol=1e-10))

    def test_the_neighbours_are_those_present_in_the_order_of_the_weights(self):
        coords = random_voxels(200, 7, 3)
        coords = torch.cat([coords, coords + torch.tensor([1, 0, 0, 0], dtype=torch.int32)])
        table = submconv.neighbours(coords, 3)
        where = {tuple(c): i for i, c in enumerate(coords.tolist())}
        n = coords.shape[0]
        for i, (b, x, y, z) in enumerate(coords.tolist()):
            expected = [where.get((b, x + dx, y + dy, z + dz), n)
                        for dx in (-1, 0, 1) for dy in (-1, 0, 1) for dz in (-1, 0, 1)]
            self.assertEqual(table[i].tolist(), expected)

    def test_the_tables_kept_between_passes_are_let_go_by_forget(self):
        feats, coords, w3, _, bias = kept_inputs()
        layer = conv(3, w3, bias)
        with torch.no_grad():
            first = layer(submconv.SparseConvTensor(feats, coords)).features
            self.assertEqual(len(submconv._RECENT), 1)
            # Other coordinates of the same count: a table of their own.
            moved = coords.clone()
            moved[:, 1] += 1
            layer(submconv.SparseConvTensor(feats, moved))
            self.assertEqual(len(submconv._RECENT), 2)
            again = layer(submconv.SparseConvTensor(feats, coords.clone())).features
        self.assertEqual(len(submconv._RECENT), 2)
        self.assertTrue(torch.equal(first, again))
        submconv.forget()
        self.assertEqual(submconv._RECENT, [])

    def test_only_submanifold_convolutions_of_stride_one(self):
        with self.assertRaises(NotImplementedError):
            submconv.SubMConv3d(4, 4, 3, stride=2)


def naive_attention(q, k, v):
    w = torch.einsum('qhc,khc->hqk', q, k) / math.sqrt(q.shape[-1])
    return torch.einsum('hqk,khc->qhc', w.softmax(-1), v)


class AttentionTests(unittest.TestCase):
    def test_block_attention_refuses_an_incomplete_partition(self):
        rows = torch.ones(3, 1, 4)
        for q_lengths, kv_lengths in (([2], [3]), ([1, 2], [3]), ([4, -1], [1, 2])):
            with self.subTest(q_lengths=q_lengths, kv_lengths=kv_lengths):
                with self.assertRaisesRegex(ValueError, 'segment lengths'):
                    sdpa.block_diagonal(rows, rows, rows, q_lengths, kv_lengths)

    def test_each_segment_attends_to_itself_alone(self):
        g = torch.Generator().manual_seed(4)
        q_lengths, kv_lengths = [3, 5, 3, 1, 5], [4, 2, 4, 7, 2]
        q = torch.randn(sum(q_lengths), 2, 8, generator=g, dtype=torch.float64)
        k = torch.randn(sum(kv_lengths), 2, 8, generator=g, dtype=torch.float64)
        v = torch.randn(sum(kv_lengths), 2, 8, generator=g, dtype=torch.float64)
        out = sdpa.block_diagonal(q, k, v, q_lengths, kv_lengths)
        qs, ks = np.cumsum([0] + q_lengths), np.cumsum([0] + kv_lengths)
        for i in range(len(q_lengths)):
            expected = naive_attention(q[qs[i]:qs[i + 1]], k[ks[i]:ks[i + 1]], v[ks[i]:ks[i + 1]])
            self.assertTrue(torch.allclose(out[qs[i]:qs[i + 1]], expected, atol=1e-12))

    def test_a_windowed_attention_reads_the_voxels_of_its_window(self):
        from runner.trellis.sparse_attention import sparse_windowed_scaled_dot_product_self_attention

        coords = random_voxels(400, 12, 5)
        g = torch.Generator().manual_seed(6)
        qkv = torch.randn(coords.shape[0], 3, 2, 4, generator=g, dtype=torch.float64)
        for shift in (0, 2):
            out = sparse_windowed_scaled_dot_product_self_attention(sp.SparseTensor(qkv, coords), 4, shift).feats
            window = ((coords[:, 1:].long() + shift) // 4).tolist()
            for key in set(map(tuple, window)):
                members = torch.tensor([i for i, w in enumerate(window) if tuple(w) == key])
                q, k, v = qkv[members].unbind(1)
                self.assertTrue(torch.allclose(out[members], naive_attention(q, k, v), atol=1e-12))


def dense_case_id(cubes, occ_fx8, surf_cubes, res):
    """What FlexiCubes of TRELLIS computed with its dense grid of res³ (`problem_config_full`)."""
    table = cubes.check_table
    case_ids = (occ_fx8[surf_cubes] * cubes.cube_corners_idx.unsqueeze(0)).sum(-1)
    problem_config = table[case_ids]
    to_check = problem_config[..., 0] == 1
    problem_config = problem_config[to_check]
    full = torch.zeros(res, res, res, 5, dtype=torch.long)
    vol_idx = torch.nonzero(full[..., 0] == 0)
    vol_idx_problem = vol_idx[surf_cubes][to_check]
    full[vol_idx_problem[..., 0], vol_idx_problem[..., 1], vol_idx_problem[..., 2]] = problem_config
    adj = vol_idx_problem + problem_config[..., 1:4]
    within = ((adj >= 0) & (adj < res)).all(-1)
    adj, problem_config = adj[within], problem_config[within]
    to_invert = full[adj[..., 0], adj[..., 1], adj[..., 2]][..., 0] == 1
    idx = torch.arange(case_ids.shape[0])[to_check][within][to_invert]
    case_ids.index_put_((idx,), problem_config[to_invert][..., -1])
    return case_ids, int(to_invert.sum())


def all_cubes(res):
    axis = torch.arange(res)
    return torch.stack(torch.meshgrid(axis, axis, axis, indexing='ij'), -1).reshape(-1, 3)


class FlexiCubesTests(unittest.TestCase):
    def test_the_tables_of_trellis(self):
        from runner.trellis import flexicubes_tables as tables

        self.assertEqual(len(tables.dmc_table), 256)
        self.assertEqual(len(tables.num_vd_table), 256)
        self.assertEqual(len(tables.check_table), 256)
        self.assertTrue(all(len(row) == 4 and all(len(e) == 7 for e in row) for row in tables.dmc_table))
        self.assertTrue(all(len(row) == 5 for row in tables.check_table))
        self.assertEqual(max(tables.num_vd_table), 4)

    def test_the_ambiguous_cases_read_from_the_cubes_given_are_those_of_the_dense_grid(self):
        cubes = FlexiCubes(device='cpu')
        res = 6
        coords = all_cubes(res)
        inverted = 0
        for seed in range(12):
            g = torch.Generator().manual_seed(seed)
            # The two ambiguous configurations (C16, C19) and their neighbours, with some random cubes.
            problem = (cubes.check_table[:, 0] == 1).nonzero().squeeze(1)
            occupancy = problem[torch.randint(0, problem.shape[0], (coords.shape[0],), generator=g)]
            random = torch.randint(0, 256, (coords.shape[0],), generator=g)
            occupancy = torch.where(torch.rand(coords.shape[0], generator=g) < 0.5, occupancy, random)
            occ_fx8 = ((occupancy[:, None] >> torch.arange(8)) & 1).bool()
            surf_cubes = occ_fx8.any(1) & ~occ_fx8.all(1)
            expected, count = dense_case_id(cubes, occ_fx8.long(), surf_cubes, res)
            inverted += count
            # The cubes given: the cubes of the surface and a few others, in the order of the grid.
            given = surf_cubes | (torch.rand(coords.shape[0], generator=g) < 0.2)
            found = cubes._get_case_id(occ_fx8[given].long(), surf_cubes[given], coords[given], res)
            self.assertTrue(torch.equal(found, expected), seed)
        self.assertGreater(inverted, 20)

    def sphere(self, res=12, colour=True):
        """The features of the cubes of a ball (all the cubes with a corner inside), as the decoder gives them."""
        extractor = SparseFeatures2Mesh(res=res, use_color=colour)
        centre, radius = torch.tensor([5.6, 6.3, 5.9]), 3.7
        coords = all_cubes(res)
        corners = coords[:, None] + cube_corners[None].long()
        sdf = ((corners.double() - centre).norm(dim=-1) - radius) / res
        inside = (sdf < 0).any(1)
        coords, sdf = coords[inside], sdf[inside]
        g = torch.Generator().manual_seed(7)
        n = coords.shape[0]
        feats = torch.zeros(n, extractor.feats_channels, dtype=torch.float64)
        feats[:, 0:8] = sdf - extractor.sdf_bias
        feats[:, 8:32] = 0.3 * torch.randn(n, 24, generator=g, dtype=torch.float64)
        feats[:, 32:53] = torch.randn(n, 21, generator=g, dtype=torch.float64)
        if colour:
            feats[:, 53:101] = torch.randn(n, 48, generator=g, dtype=torch.float64)
        batch = torch.zeros(n, 1, dtype=torch.long)
        cubefeats = SimpleNamespace(feats=feats.float(), coords=torch.cat([batch, coords], 1).int())
        return extractor, cubefeats

    def dense_extraction(self, extractor, cubefeats):
        """The extraction of TRELLIS: the dense grid of res³ cubes and (res + 1)³ corners."""
        res = extractor.res
        occupied = cubefeats.coords[:, 1:].long()
        sdf, deform, color, weights = [extractor.get_layout(cubefeats.feats, name)
                                       for name in ['sdf', 'deform', 'color', 'weights']]
        sdf = sdf + extractor.sdf_bias
        v_attrs = [sdf, deform, color] if extractor.use_color else [sdf, deform]
        v_pos, v_attrs = sparse_cube2verts(occupied, torch.cat(v_attrs, dim=-1))
        r1 = res + 1
        attrs = torch.zeros(r1**3, v_attrs.shape[1])
        attrs[:, 0] = 1
        attrs[(v_pos[:, 0] * r1 + v_pos[:, 1]) * r1 + v_pos[:, 2]] = v_attrs
        cube_weights = torch.zeros(res**3, weights.shape[1])
        cube_weights[(occupied[:, 0] * res + occupied[:, 1]) * res + occupied[:, 2]] = weights
        cubes = all_cubes(res)
        corners = all_cubes(r1)
        cube_idx = torch.stack([((cubes + c)[:, 0] * r1 + (cubes + c)[:, 1]) * r1 + (cubes + c)[:, 2]
                                for c in cube_corners.long()], 1)
        return FlexiCubes(device='cpu')(
            voxelgrid_vertices=get_defomed_verts(corners, attrs[:, 1:4], res), scalar_field=attrs[:, 0],
            cube_idx=cube_idx, cube_coords=cubes, resolution=res, beta=cube_weights[:, :12],
            alpha=cube_weights[:, 12:20], gamma_f=cube_weights[:, 20],
            voxelgrid_colors=attrs[:, 4:] if extractor.use_color else None)

    def test_the_mesh_from_the_cubes_near_the_surface_is_the_mesh_of_the_dense_grid(self):
        extractor, cubefeats = self.sphere()
        mesh = extractor(cubefeats)
        vertices, faces, colours = self.dense_extraction(extractor, cubefeats)
        self.assertTrue(mesh.success)
        self.assertEqual(mesh.faces.tolist(), faces.tolist())
        self.assertTrue(torch.allclose(mesh.vertices, vertices, atol=1e-6))
        self.assertTrue(torch.allclose(mesh.vertex_attrs, colours, atol=1e-6))
        # A ball: one closed surface (V - E + F = 2), each edge between two faces.
        f = mesh.faces
        edges = torch.sort(torch.cat([f[:, [0, 1]], f[:, [1, 2]], f[:, [2, 0]]]), 1).values
        unique, counts = torch.unique(edges, dim=0, return_counts=True)
        self.assertTrue(bool((counts == 2).all()))
        self.assertEqual(mesh.vertices.shape[0] - unique.shape[0] + f.shape[0], 2)
        self.assertEqual(tuple(mesh.vertex_attrs.shape), (mesh.vertices.shape[0], 6))
        self.assertTrue(bool(((mesh.vertex_attrs >= 0) & (mesh.vertex_attrs <= 1)).all()))

    def test_no_surface_no_face(self):
        extractor, cubefeats = self.sphere(colour=False)
        cubefeats.feats[:, 0:8] = 1
        mesh = extractor(cubefeats)
        self.assertFalse(mesh.success)
        self.assertEqual(tuple(mesh.faces.shape), (0, 3))


def uv_sphere(rings=120, segments=240, radius=1.0):
    """A closed sphere of 2 × segments × (rings - 1) faces, coloured by height."""
    theta = np.linspace(0, np.pi, rings + 1)[1:-1]
    phi = np.linspace(0, 2 * np.pi, segments, endpoint=False)
    t, p = np.meshgrid(theta, phi, indexing='ij')
    ring = np.stack([np.sin(t) * np.cos(p), np.cos(t), np.sin(t) * np.sin(p)], -1).reshape(-1, 3)
    v = np.concatenate([[[0, 1, 0]], ring, [[0, -1, 0]]]) * radius
    faces = []
    for j in range(segments):
        k = (j + 1) % segments
        faces.append([0, 1 + k, 1 + j])
        for i in range(rings - 2):
            a, b = 1 + i * segments + j, 1 + i * segments + k
            faces += [[a, b, b + segments], [a, b + segments, a + segments]]
        last = 1 + (rings - 2) * segments
        faces.append([last + j, last + k, len(v) - 1])
    c = np.stack([(v[:, 1] + radius) / (2 * radius), np.full(len(v), 0.25), np.full(len(v), 0.75)], 1)
    return v.astype(np.float32), np.array(faces, np.int64), c.astype(np.float32)


class ReductionTests(unittest.TestCase):
    def test_the_finenesses_of_the_family(self):
        manifest = json.loads((ROOT / 'runner' / 'families' / 'trellis.json').read_text(encoding='utf-8'))
        self.assertEqual(manifest['parameters']['detail']['choices'], list(reduce.DETAILS))
        self.assertEqual(manifest['template']['parameters']['detail']['default'], 'normal')
        self.assertEqual(reduce.DETAILS['normal'], 250_000)

    def test_a_mesh_comes_near_the_faces_asked_and_keeps_its_shape(self):
        v, f, c = uv_sphere()
        target = 6000
        rv, rf, rc, facts = reduce.reduce(v, f, c, target)
        self.assertLessEqual(rf.shape[0], target)
        self.assertGreater(rf.shape[0], 0.6 * target)
        self.assertEqual(rf.dtype, np.uint32)
        self.assertEqual(rv.shape, rc.shape)
        self.assertLess(int(rf.max()), rv.shape[0])
        self.assertTrue(np.all((rf[:, 0] != rf[:, 1]) & (rf[:, 1] != rf[:, 2]) & (rf[:, 0] != rf[:, 2])))
        # Every vertex used, all still on the sphere, the colours of their height.
        self.assertEqual(np.unique(rf).shape[0], rv.shape[0])
        self.assertLess(float(np.abs(np.linalg.norm(rv, axis=1) - 1).max()), 0.03)
        self.assertLess(float(np.abs(rc[:, 0] - (rv[:, 1] + 1) / 2).max()), 0.05)
        self.assertGreater(facts['grid'], 0)

    def test_a_mesh_lighter_than_asked_is_left_as_it_is(self):
        v, f, c = uv_sphere(12, 24)
        rv, rf, rc, facts = reduce.reduce(v, f, c, 10_000)
        self.assertTrue(np.array_equal(rf, f.astype(np.uint32)))
        self.assertTrue(np.array_equal(rv, v))
        self.assertEqual(facts['grid'], 0)

    def test_the_fineness_max_keeps_the_whole_mesh(self):
        # (0.6.575) « Maximale »: the mesh as FlexiCubes gives it, however many faces it has.
        self.assertIsNone(reduce.DETAILS['max'])
        v, f, c = uv_sphere()
        rv, rf, rc, facts = reduce.reduce(v, f, c, reduce.DETAILS['max'])
        self.assertTrue(np.array_equal(rf, f.astype(np.uint32)))
        self.assertEqual((rv.dtype, rf.dtype, facts['grid']), (np.float32, np.uint32, 0))


class TextureTests(unittest.TestCase):
    def test_each_triangle_has_its_own_texels_and_neighbours_stay_neighbours(self):
        # (0.6.576) Every texel of a cell in use belongs to one triangle, inside its place in the texture.
        from runner.objects import texture

        v, f, _ = uv_sphere(20, 40)
        uv, size, cell, place, upper = texture.layout(v, f, 256)
        self.assertEqual(uv.shape, (f.shape[0], 3, 2))
        self.assertGreaterEqual(cell, texture.LEAST_CELL)
        self.assertTrue(((uv > 0) & (uv < 1)).all())
        face, x, y, w = texture.texels(f.shape[0], size, cell, place, upper)
        self.assertEqual(len(set(zip(x.tolist(), y.tolist()))), x.size)
        self.assertTrue(np.allclose(w.sum(1), 1) and (w >= 0).all())
        # Each texel inside the cell of its triangle.
        self.assertTrue(np.array_equal(x // cell, place[face, 0]) and np.array_equal(y // cell, place[face, 1]))
        # Two triangles side by side on the sphere are near in the texture (the order of their place in space).
        centre = v[f].mean(1)
        near = np.linalg.norm(centre[1:] - centre[:-1], axis=1) < 0.2
        apart = np.abs(place[1:] - place[:-1]).sum(1)
        self.assertLess(np.median(apart[near]), np.sqrt(f.shape[0] / 2) / 2)

    def test_a_texture_baked_is_written_in_the_glb_and_read_back(self):
        from runner.objects import texture

        v, f, c = uv_sphere(12, 24)
        # The colour of the height of each point.
        uv, image, facts = texture.bake(v, f, 128, lambda p, footprint: np.repeat((p[:, 1:2] + 1) / 2, 3, 1))
        self.assertEqual(image.shape[:2], (facts['side'], facts['side']))
        data = glb.encode(v, f, None, uv=uv, image=image)
        rv, rf, rc, rn = glb.read(data)
        self.assertEqual((rv.shape[0], rf.shape[0]), (3 * f.shape[0], f.shape[0]))
        self.assertLess(float(np.abs(rc[:, 0] - (rv[:, 1] + 1) / 2).max()), 0.08)
        gltf = json.loads(data[20:20 + struct.unpack_from('<I', data, 12)[0]])
        self.assertEqual(gltf['images'][0]['mimeType'], 'image/jpeg')
        self.assertIn('TEXCOORD_0', gltf['meshes'][0]['primitives'][0]['attributes'])
        self.assertNotIn('COLOR_0', gltf['meshes'][0]['primitives'][0]['attributes'])
        # And its picture is coloured by the texture.
        picture = np.asarray(thumbnail.render(rv, rf, rc, side=64, uv=uv, image=image))
        self.assertGreater(int(picture[..., 3].max()), 0)

    def test_the_colour_of_a_point_is_that_of_the_gaussians_around_it(self):
        from runner.trellis import gaussians

        coords = torch.tensor([[10, 10, 10], [11, 10, 10]])
        res, count = 64, 2
        centre = (coords.float() + 0.5) / res - 0.5
        g = dict(xyz=centre.repeat_interleave(count, 0), colour=torch.tensor([[1.0, 0, 0]] * 2 + [[0, 0, 1.0]] * 2),
                 scale=torch.full((4, 3), 0.002), rotation=torch.tensor([[1.0, 0, 0, 0]] * 4),
                 opacity=torch.ones(4), coords=coords, resolution=res)
        out = gaussians.colours_at(g, torch.stack([centre[0], centre[1], centre[0] + 0.3]))
        self.assertTrue(torch.allclose(out[0], torch.tensor([1.0, 0, 0]), atol=1e-3))
        self.assertTrue(torch.allclose(out[1], torch.tensor([0, 0, 1.0]), atol=1e-3))
        # Far from any: grey.
        self.assertTrue(torch.allclose(out[2], torch.full((3,), 0.5)))

    def test_the_family_asks_for_the_decoder_of_colours_and_offers_the_texture(self):
        from runner.registry import families

        manifest = families()['trellis']
        self.assertTrue(manifest['components']['textureDecoder']['required'])
        self.assertEqual(manifest['parameters']['texture']['choices'], [0, 2048, 4096])
        shipped = json.loads((ROOT / 'runner' / 'workflows' / 'ae5dafa6-568a-4524-9e00-0d44cc0e38ca.json')
                             .read_text(encoding='utf-8'))
        decoder = shipped['components']['textureDecoder']['file']
        self.assertEqual(decoder, 'slat_dec_gs_swin8_B_64l8gs32_fp16.safetensors')
        self.assertEqual([shipped['parameters'][k]['value'] for k in ('texture', 'steps', 'cfg')], [2048, 25, 5])
        config = json.loads((ROOT / 'runner' / 'trellis' / 'slat_dec_gs_swin8_B_64l8gs32_fp16.json')
                            .read_text(encoding='utf-8'))
        self.assertEqual(config['name'], 'SLatGaussianDecoder')


class SeveralViewsTests(unittest.TestCase):
    def test_the_predictions_of_each_view_are_averaged_at_every_step(self):
        # (0.6.575) Several images of the same object: at each step, the mean of what each one predicts, guided as
        # one image is (TRELLIS, run_multi_image with mode « multidiffusion »).
        from runner.trellis import samplers

        seen = []

        def model(x, t, cond):
            seen.append(cond.shape[0])
            return x * 0 + cond.mean()

        sampler = samplers.FlowEulerGuidanceIntervalSampler(1e-5)
        cond = torch.tensor([[1.0], [3.0], [8.0]])
        x = torch.zeros(1, 2)
        guided = sampler._inference_model(model, x, 0.7, cond, torch.zeros(1, 1), 2.0, (0.5, 1.0))
        self.assertTrue(torch.allclose(guided, torch.full((1, 2), 3 * 4.0)))
        self.assertEqual(seen, [1, 1, 1, 1])
        alone = sampler._inference_model(model, x, 0.2, cond, torch.zeros(1, 1), 2.0, (0.5, 1.0))
        self.assertTrue(torch.allclose(alone, torch.full((1, 2), 4.0)))
        # One image: as before, one prediction (and the empty one inside the interval).
        seen.clear()
        one = sampler._inference_model(model, x, 0.7, cond[:1], torch.zeros(1, 1), 2.0, (0.5, 1.0))
        self.assertTrue(torch.allclose(one, torch.full((1, 2), 3.0)))
        self.assertEqual(seen, [1, 1])

    def test_the_family_takes_four_views_and_the_studio_sends_them_as_a_list(self):
        from runner.registry import families

        manifest = families()['trellis']
        self.assertEqual(manifest['roles']['source_image']['max'], 4)
        shipped = json.loads((ROOT / 'runner' / 'workflows' / 'ae5dafa6-568a-4524-9e00-0d44cc0e38ca.json')
                             .read_text(encoding='utf-8'))
        views = [ref for ref in shipped['references'] if ref['role'] == 'source_image']
        self.assertEqual([ref['required'] for ref in views], [True, False, False, False])
        tasks = json.loads((ROOT / 'rust' / 'crates' / 'moodix-agent' / 'textes' / 'tasks.json').read_text(encoding='utf-8'))
        self.assertTrue(tasks['create_object']['roles']['source']['many'])


class GlbTests(unittest.TestCase):
    def test_a_damaged_embedded_texture_is_reported_as_an_invalid_glb(self):
        v, f, _ = uv_sphere(10, 16)
        uv = np.zeros((len(f), 3, 2))
        image = np.zeros((32, 32, 3), dtype=np.uint8)
        jpeg = glb._jpeg(image)
        for problem, picture in (('unrecognised', b'not an image'), ('truncated', jpeg[:-2])):
            with self.subTest(problem=problem):
                with mock.patch.object(glb, '_jpeg', return_value=picture):
                    data = glb.encode(v, f, None, uv=uv, image=image)
                with self.assertRaisesRegex(ValueError, 'Cannot decode the embedded GLB texture') as failure:
                    glb.read(data)
                self.assertIsInstance(failure.exception.__cause__, OSError)

    def test_a_glb_read_back_gives_the_mesh_written(self):
        v, f, c = uv_sphere(10, 16)
        data = glb.encode(v, f, c)
        self.assertEqual(len(data) % 4, 0)
        self.assertEqual(struct.unpack_from('<III', data), (glb.MAGIC, 2, len(data)))
        rv, rf, rc, rn = glb.read(data)
        self.assertTrue(np.array_equal(rv, v))
        self.assertTrue(np.array_equal(rf, f.astype(np.uint32)))
        self.assertLessEqual(float(np.abs(rc - c).max()), 0.5 / 255 + 1e-6)
        self.assertTrue(np.allclose(np.linalg.norm(rn, axis=1), 1, atol=1e-5))
        # Normals out of the sphere, as the faces turn.
        self.assertGreater(float((rn * rv).sum(1).min()), 0.9)
        length = struct.unpack_from('<I', data, 12)[0]
        gltf = json.loads(data[20:20 + length])
        self.assertEqual(gltf['asset'], dict(version='2.0', generator='Moodix'))
        self.assertEqual(gltf['accessors'][0]['min'], [float(x) for x in v.min(0)])

    def test_no_glb_of_an_empty_or_wrong_mesh(self):
        v, f, c = uv_sphere(10, 16)
        with self.assertRaises(ValueError):
            glb.encode(v[:0], f[:0], c[:0])
        with self.assertRaises(ValueError):
            glb.encode(v, f + len(v), c)
        with self.assertRaises(ValueError):
            glb.read(b'glTF' + bytes(20))


def photo(background=(236, 233, 228), size=(640, 480)):
    """An object (a red disc and a blue square) with its shadow on a plain background, slightly noisy."""
    g = np.random.default_rng(8)
    pixels = np.empty((size[1], size[0], 3), np.float64)
    pixels[:] = background
    y, x = np.mgrid[:size[1], :size[0]]
    shadow = ((x - 350) ** 2 / 150**2 + (y - 400) ** 2 / 30**2) < 1
    pixels[shadow] *= 0.7
    pixels[((x - 300) ** 2 + (y - 230) ** 2) < 120**2] = (200, 30, 40)
    pixels[(abs(x - 330) < 40) & (abs(y - 200) < 40)] = (30, 60, 200)
    pixels += g.normal(0, 2, pixels.shape)
    return Image.fromarray(np.clip(pixels, 0, 255).astype(np.uint8))


class CutoutTests(unittest.TestCase):
    def test_a_plain_background_is_cut_and_its_shadow_with_it(self):
        image = photo()
        self.assertTrue(cutout.plain(image))
        cut = cutout.cut(image)
        self.assertEqual((cut.mode, cut.size), ('RGBA', image.size))
        alpha = np.asarray(cut)[:, :, 3]
        self.assertEqual(int(alpha[5, 5]), 0)
        self.assertEqual(int(alpha[400, 470]), 0)  # the shadow, beside the disc
        self.assertEqual(int(alpha[230, 300]), 255)
        self.assertEqual(int(alpha[200, 330]), 255)
        self.assertTrue(np.array_equal(np.asarray(cut)[:, :, :3], np.asarray(image)))

    def test_a_busy_background_is_refused_with_the_reason(self):
        g = np.random.default_rng(9)
        busy = Image.fromarray(g.integers(0, 256, (300, 400, 3), dtype=np.uint8))
        self.assertFalse(cutout.plain(busy))
        self.assertIsNone(cutout.cut(busy))
        self.assertIn('fond', cutout.REFUSED)
        self.assertIn('uni', cutout.REFUSED)

    def test_an_image_transparent_already_is_taken_as_it_is(self):
        image = photo().convert('RGBA')
        pixels = np.asarray(image).copy()
        pixels[:100, :, 3] = 0
        image = Image.fromarray(pixels)
        self.assertTrue(cutout.transparent(image))
        self.assertTrue(np.array_equal(np.asarray(cutout.cut(image)), pixels))
        self.assertFalse(cutout.transparent(photo().convert('RGBA')))


class ThumbnailTests(unittest.TestCase):
    def test_the_picture_of_an_object_on_a_transparent_background(self):
        v, f, c = uv_sphere(30, 60)
        picture = thumbnail.render(v, f, c, side=96)
        self.assertEqual((picture.mode, picture.size), ('RGBA', (96, 96)))
        pixels = np.asarray(picture)
        self.assertEqual(int(pixels[0, 0, 3]), 0)
        self.assertEqual(int(pixels[48, 48, 3]), 255)
        self.assertGreater(int(pixels[48, 48, :3].max()), 30)


class TinyNetworkTests(unittest.TestCase):
    """The mesh decoder made small: loaded from a store as runner.models.residency gives one, it computes what the
    network it was saved from computes, and its cubes give a mesh."""

    CONFIG = dict(name='SLatMeshDecoder', args=dict(
        resolution=4, model_channels=256, latent_channels=8, num_blocks=2, num_heads=4, mlp_ratio=2,
        attn_mode='swin', window_size=2, use_fp16=False, representation_config=dict(use_color=True)))

    def setUp(self):
        from runner.trellis import models

        self.models = models
        torch.manual_seed(10)
        self.original = models.NETWORKS['SLatMeshDecoder'](**self.CONFIG['args']).eval()
        state = {key: value.detach().clone() for key, value in self.original.state_dict().items()}
        # (the last convolutions start at zero, as TRELLIS made them: given values, the test reads something)
        for key in state:
            if not state[key].any():
                state[key] = 0.01 * torch.randn(state[key].shape)
        self.original.load_state_dict(state)
        self.store = SimpleNamespace(keys=lambda: state.keys(), get_tensor=lambda key: state[key])
        self.folder = tempfile.TemporaryDirectory()
        self.config = Path(self.folder.name) / 'decoder.json'
        self.config.write_text(json.dumps(self.CONFIG), encoding='utf-8')

    def tearDown(self):
        self.folder.cleanup()
        submconv.forget()

    def test_loaded_it_computes_what_it_was_saved_from_and_gives_a_mesh(self):
        network = self.models.load(self.config, self.store, 'cpu')
        self.assertFalse(any(p.requires_grad for p in network.parameters()))
        coords = random_voxels(30, 4, 11)
        latent = torch.randn(coords.shape[0], 8, generator=torch.Generator().manual_seed(12))
        with torch.inference_mode():
            cubes = network.features(sp.SparseTensor(latent, coords))
            expected = self.original.features(sp.SparseTensor(latent, coords))
            self.assertEqual(cubes.coords.shape[0], coords.shape[0] * 64)
            self.assertTrue(torch.allclose(cubes.feats, expected.feats, atol=1e-5))
            mesh = network.mesh_extractor(cubes[0])
        self.assertEqual(mesh.vertices.shape[1], 3)
        self.assertEqual(mesh.vertex_attrs.shape[0], mesh.vertices.shape[0])

    def test_weights_of_another_network_are_refused(self):
        keys = [key for key in self.store.keys() if not key.startswith('out_layer.')]
        store = SimpleNamespace(keys=lambda: keys, get_tensor=self.store.get_tensor)
        with self.assertRaisesRegex(ValueError, 'Unexpected TRELLIS weights'):
            self.models.load(self.config, store, 'cpu')
        bad = dict(self.CONFIG, name='Gaussians')
        self.config.write_text(json.dumps(bad), encoding='utf-8')
        with self.assertRaisesRegex(ValueError, 'Unknown TRELLIS network'):
            self.models.load(self.config, self.store, 'cpu')


class SamplerTests(unittest.TestCase):
    def test_euler_steps_follow_the_velocity_with_guidance_inside_its_interval(self):
        from runner.trellis.samplers import FlowEulerGuidanceIntervalSampler

        seen = []

        def model(x, t, cond):
            seen.append((float(t[0]) / 1000, float(cond.flatten()[0])))
            return torch.full_like(x, 1.0 + float(cond.flatten()[0]))

        steps = []
        noise = torch.zeros(1, 2, 3)
        out = FlowEulerGuidanceIntervalSampler(1e-5).sample(
            model, noise, torch.ones(1, 4), torch.zeros(1, 4), steps=10, rescale_t=3.0, cfg_strength=5.0,
            cfg_interval=(0.5, 1.0), step=lambda done, total: steps.append((done, total)))
        self.assertEqual(steps, [(i, 10) for i in range(1, 11)])
        t = np.linspace(1, 0, 11)
        t = 3 * t / (1 + 2 * t)
        guided = [i for i in range(10) if 0.5 <= t[i] <= 1.0]
        # Inside the interval: (1 + 5) × 2 - 5 × 1 = 7; outside, the prediction with the image alone: 2.
        expected = -sum((t[i] - t[i + 1]) * (7 if i in guided else 2) for i in range(10))
        self.assertTrue(torch.allclose(out, torch.full_like(noise, expected), atol=1e-6))
        self.assertEqual(len(seen), 10 + len(guided))


def trellis_folder(root):
    """A folder laid out as microsoft/TRELLIS-image-large, its weights empty files of safetensors."""
    from safetensors.torch import save_file

    root.mkdir(parents=True)
    models = dict(sparse_structure_flow_model='ckpts/ss_flow', sparse_structure_decoder='ckpts/ss_dec',
                  slat_flow_model='ckpts/slat_flow', slat_decoder_mesh='ckpts/slat_dec_mesh',
                  slat_decoder_gs='ckpts/slat_dec_gs')
    sampler = dict(name='FlowEulerGuidanceIntervalSampler', args=dict(sigma_min=1e-5),
                   params=dict(steps=25, cfg_strength=5.0, cfg_interval=[0.5, 1.0], rescale_t=3.0))
    args = dict(models=models, sparse_structure_sampler=sampler, slat_sampler=sampler,
                slat_normalization=dict(mean=[0.0] * 8, std=[1.0] * 8))
    (root / 'pipeline.json').write_text(json.dumps(dict(name='TrellisImageTo3DPipeline', args=args)), 'utf-8')
    (root / 'ckpts').mkdir()
    for name in ('ss_flow', 'ss_dec', 'slat_flow', 'slat_dec_mesh'):
        (root / 'ckpts' / (name + '.json')).write_text('{}', 'utf-8')
        save_file(dict(x=torch.zeros(1)), str(root / 'ckpts' / (name + '.safetensors')))
    return root


class FamilyTests(unittest.TestCase):
    def setUp(self):
        self.folder = tempfile.TemporaryDirectory()
        self.root = Path(self.folder.name)

    def tearDown(self):
        self.folder.cleanup()

    def job(self, image):
        from runner.registry import families

        manifest = families()['trellis']
        return dict(
            schemaVersion=1, id='job', pipeline='trellis', mediaType=manifest['mediaType'], workflowId='wf',
            workflowDigest='b' * 64, parameters=dict(seed=1, detail='normal'),
            components=dict(model=str(trellis_folder(self.root / 'TRELLIS-image-large')),
                            imageEncoder=str(self.root / 'dinov2_vitl14_reg4_pretrain.pth')),
            loras=[], references=[dict(role='source_image', path=str(image))])

    def test_the_family_is_offered_by_a_shipped_workflow(self):
        # (0.6.555) Lot 4: the tab « Objet 3D » of the Studio; the family is hidden no more.
        from runner.registry import families, pipeline

        manifest = families()['trellis']
        self.assertNotIn('hidden', manifest)
        self.assertEqual(manifest['mediaType'], 'object')
        self.assertTrue(callable(pipeline('trellis').generate))
        self.assertTrue(any(
            json.loads(p.read_text(encoding='utf-8')).get('pipeline') == 'trellis'
            for p in (ROOT / 'runner' / 'workflows').glob('*.json')))

    def test_any_background_is_cut_by_the_model_and_an_image_with_no_object_is_said(self):
        # (0.6.573) « on détoure l'image automatiquement »: what BiRefNet keeps is the object, the rest transparent.
        from unittest import mock

        from runner.models import birefnet

        image = Image.fromarray(np.random.default_rng(5).integers(0, 256, (60, 90, 3), dtype=np.uint8))
        self.assertIsNone(cutout.cut(image))
        kept = np.zeros((60, 90), np.uint8)
        kept[10:40, 20:70] = 255
        asked = []

        def load(weights, device):
            asked.append((weights, device))
            return 'network'

        with mock.patch.object(birefnet, 'load', load), \
                mock.patch.object(birefnet, 'matte', lambda model, picture: Image.fromarray(kept, 'L')):
            cut = cutout.cut_any(image, 'birefnet.safetensors', 'cpu')
        self.assertEqual(asked, [('birefnet.safetensors', 'cpu')])
        self.assertEqual((cut.mode, cut.size), ('RGBA', (90, 60)))
        self.assertTrue(np.array_equal(np.asarray(cut)[:, :, 3], kept))
        self.assertTrue(np.array_equal(np.asarray(cut)[:, :, :3], np.asarray(image)))
        # The object it keeps is the one TRELLIS reads (the pixels more opaque than 80 %).
        from runner.trellis import pipeline

        self.assertEqual(pipeline.preprocess_image(cut).size, (518, 518))
        # Nothing kept: said in French and short, before anything of TRELLIS is loaded.
        with mock.patch.object(birefnet, 'load', load), \
                mock.patch.object(birefnet, 'matte', lambda model, picture: Image.new('L', picture.size, 90)):
            with self.assertRaises(ValueError) as nothing:
                cutout.cut_any(image, 'birefnet.safetensors', 'cpu')
        self.assertEqual(str(nothing.exception), cutout.NOTHING_FOUND)
        self.assertIn('Aucun objet', cutout.NOTHING_FOUND)
        # The family asks for the file, and the shipped workflow names it.
        from runner.registry import families

        self.assertTrue(families()['trellis']['components']['cutout']['required'])
        shipped = json.loads((ROOT / 'runner' / 'workflows' / 'ae5dafa6-568a-4524-9e00-0d44cc0e38ca.json')
                             .read_text(encoding='utf-8'))
        self.assertEqual(shipped['components']['cutout']['file'], 'birefnet_general_fp16.safetensors')

    def test_an_image_that_gives_nothing_is_said_in_french(self):
        # (0.6.558, relecture B8) Said under the screen of the Studio: « TRELLIS made no voxel of this image ».
        from runner.pipelines import trellis

        self.assertEqual(trellis.NOTHING_MADE, 'Cette image n’a donné aucun objet : essayez-en une autre.')
        source = Path(trellis.__file__).read_text(encoding='utf-8')
        self.assertEqual(source.count('raise RuntimeError(NOTHING_MADE)'), 2)
        self.assertNotIn('TRELLIS made no', source)

    def test_a_take_is_never_left_without_its_sheet(self):
        # (0.6.555, relecture du 1/12, point 10) The GLB put in place, its sheet not: nothing of the take stays.
        from runner.media import publish
        from runner.pipelines import trellis

        out = self.root / 'out'
        (out / 'objet').mkdir(parents=True)
        output, manifest = out / 'objet' / 'objet.glb', self.root / 'manifests' / 'objet.json'
        manifest.parent.mkdir()
        picture = Image.new('RGBA', (8, 8))

        def placed_then_failed(temporary, output, manifest, result):
            temporary.replace(output)
            raise OSError('disque plein')

        with self.assertRaises(OSError):
            trellis.save(b'glTF', picture, out, output, manifest, {}, placed_then_failed)
        self.assertEqual(sorted(p.name for p in self.root.rglob('*') if p.is_file()), [])
        trellis.save(b'glTF', picture, out, output, manifest, dict(jobId='job'), publish)
        self.assertEqual(sorted(p.name for p in self.root.rglob('*') if p.is_file()),
                         ['objet.glb', 'objet.json', 'objet.png'])

    def test_before_the_card_a_wrong_folder_a_missing_encoder_and_a_busy_background_are_refused(self):
        from runner.pipelines import trellis

        image = self.root / 'objet.png'
        photo().save(image)
        job = self.job(image)
        with self.assertRaisesRegex(ValueError, 'DINOv2'):
            trellis.preflight(job, {})
        Path(job['components']['imageEncoder']).write_bytes(b'weights')
        trellis.preflight(job, {})
        busy = self.root / 'fouillis.png'
        Image.fromarray(np.random.default_rng(13).integers(0, 256, (200, 300, 3), dtype=np.uint8)).save(busy)
        with self.assertRaises(ValueError) as refused:
            trellis.preflight(dict(job, references=[dict(role='source_image', path=str(busy))]), {})
        self.assertEqual(str(refused.exception), cutout.REFUSED)
        # (0.6.573) With the file that cuts any background, a busy one is no longer refused; that file is read first.
        cutter = self.root / 'birefnet_general_fp16.safetensors'
        cut = dict(job, references=[dict(role='source_image', path=str(busy))],
                   components=dict(job['components'], cutout=str(cutter)))
        with self.assertRaises(OSError):
            trellis.preflight(cut, {})
        from safetensors.torch import save_file

        save_file(dict(weight=torch.zeros(1)), str(cutter))
        trellis.preflight(cut, {})
        (Path(job['components']['model']) / 'ckpts' / 'slat_flow.safetensors').unlink()
        with self.assertRaisesRegex(ValueError, 'Il manque un fichier'):
            trellis.preflight(job, {})
        with self.assertRaisesRegex(ValueError, 'pas celui de TRELLIS'):
            trellis.preflight(dict(job, components=dict(job['components'], model=str(self.root))), {})
        with self.assertRaisesRegex(ValueError, 'one image'):
            trellis.check(dict(job, references=[]), {})

    def test_an_object_has_its_folder_and_its_temporary_files_are_the_engines(self):
        from runner.media import FOLDERS, TEMPORARY, output_place

        self.assertEqual(FOLDERS['object'], 'objet')
        for name in ('2026-12-01_10-00-00_trellis_0f3c.glb.tmp', '2026-12-01_10-00-00_trellis_0f3c.png.tmp',
                     '0123456789abcdef0123456789abcdef.glb.tmp'):
            self.assertTrue(TEMPORARY.fullmatch(name), name)
        self.assertFalse(TEMPORARY.fullmatch('mon objet.glb.tmp'))
        config = dict(outputRoot=str(self.root / 'out'))
        root, output = output_place(config, dict(outputName='2026-12-01_10-00-00_trellis_0f3c'), 'object', '.glb')
        self.assertEqual((output.parent.name, output.name), ('objet', '2026-12-01_10-00-00_trellis_0f3c.glb'))
        self.assertEqual(root, (self.root / 'out').resolve())


if __name__ == '__main__':
    unittest.main()
