# Taken from TRELLIS (https://github.com/microsoft/TRELLIS, commit 193e050): trellis/representations/mesh/
# {cube2mesh,utils_cube}.py.
# Copyright (c) Microsoft Corporation. MIT License: see runner/trellis/LICENSE.
# Changed for Axolithe (30/11/2026): the mesh is extracted from the cubes near the surface alone, not from a dense
# grid of 256³ (TRELLIS made one at load, 1.5 GB kept on the card, and filled grids of the same size at each
# extraction: about 4 GB more); the cubes of the dense grid left out are those whose 8 corners are all outside,
# which make nothing. No training branch, no face normals.
"""From the features of the cubes of 256³ to a coloured mesh (FlexiCubes)."""

import torch

from runner.trellis.flexicubes import FlexiCubes

cube_corners = torch.tensor([[0, 0, 0], [1, 0, 0], [0, 1, 0], [1, 1, 0], [0, 0, 1], [
    1, 0, 1], [0, 1, 1], [1, 1, 1]], dtype=torch.int)


class MeshExtractResult:
    def __init__(self, vertices, faces, vertex_attrs=None, res=64):
        self.vertices = vertices
        self.faces = faces.long()
        self.vertex_attrs = vertex_attrs
        self.res = res
        self.success = (vertices.shape[0] != 0 and faces.shape[0] != 0)


def construct_voxel_grid(coords):
    verts = (cube_corners.unsqueeze(0).to(coords) + coords.unsqueeze(1)).reshape(-1, 3)
    verts_unique, inverse_indices = torch.unique(verts, dim=0, return_inverse=True)
    cubes = inverse_indices.reshape(-1, 8)
    return verts_unique, cubes


def cubes_to_verts(num_verts, cubes, value, reduce='mean'):
    """reduced[cubes[i][j]][k] += value[i][j][k] (cubes [V, 8] vertex indices, value [V, 8, M])."""
    M = value.shape[2]  # number of channels
    reduced = torch.zeros(num_verts, M, device=cubes.device)
    return torch.scatter_reduce(reduced, 0,
                                cubes.unsqueeze(-1).expand(-1, -1, M).flatten(0, 1),
                                value.flatten(0, 1), reduce=reduce, include_self=False)


def sparse_cube2verts(coords, feats):
    new_coords, cubes = construct_voxel_grid(coords)
    new_feats = cubes_to_verts(new_coords.shape[0], cubes, feats)
    return new_coords, new_feats


def get_defomed_verts(v_pos: torch.Tensor, deform: torch.Tensor, res):
    return v_pos / res - 0.5 + (1 - 1e-8) / (res * 2) * torch.tanh(deform)


# (Axolithe) The cubes near the surface, in place of the dense grid ---------------------------------------------------


def _key(c, n):
    c = c.long()
    return (c[:, 0] * n + c[:, 1]) * n + c[:, 2]


def _find(sorted_keys, wanted):
    """The index of each of `wanted` in `sorted_keys`, and whether it is there."""
    position = torch.searchsorted(sorted_keys, wanted).clamp_(max=sorted_keys.shape[0] - 1)
    return position, sorted_keys[position] == wanted


def dilate(cells, n, steps):
    """The cells [N, 3] moved by each of `steps` along x, then y, then z, without duplicates, inside [0, n), in
    increasing order of (x, y, z). Axis by axis: a third of the memory of the 27 moves at once."""
    for axis in range(3):
        moved = []
        for step in steps:
            m = cells.clone()
            m[:, axis] += step
            moved.append(m[(m[:, axis] >= 0) & (m[:, axis] < n)])
        keys = torch.unique(_key(torch.cat(moved), n))
        del moved
        cells = torch.stack([keys // (n * n), (keys // n) % n, keys % n], 1)
    return cells


class SparseFeatures2Mesh:
    def __init__(self, res=64, use_color=True):
        """Generates a mesh from sparse features with FlexiCubes, at the resolution `res` (256 for TRELLIS)."""
        self.res = res
        self.sdf_bias = -1.0 / res
        self.use_color = use_color
        self._calc_layout()

    def _calc_layout(self):
        LAYOUTS = {
            'sdf': {'shape': (8, 1), 'size': 8},
            'deform': {'shape': (8, 3), 'size': 8 * 3},
            'weights': {'shape': (21,), 'size': 21}
        }
        if self.use_color:
            # 6 channel color including normal map
            LAYOUTS['color'] = {'shape': (8, 6,), 'size': 8 * 6}
        self.layouts = LAYOUTS
        start = 0
        for k, v in self.layouts.items():
            v['range'] = (start, start + v['size'])
            start += v['size']
        self.feats_channels = start

    def get_layout(self, feats: torch.Tensor, name: str):
        if name not in self.layouts:
            return None
        start, end = self.layouts[name]['range']
        return feats[:, start:end].reshape(-1, *self.layouts[name]['shape'])

    def __call__(self, cubefeats):
        """cubefeats: the sparse tensor of one object (feats [N, feats_channels], coords [N, 4]) → its mesh."""
        device = cubefeats.feats.device
        R = self.res
        occupied = cubefeats.coords[:, 1:].long()
        feats = cubefeats.feats

        sdf, deform, color, weights = [self.get_layout(feats, name) for name in ['sdf', 'deform', 'color', 'weights']]
        sdf = sdf + self.sdf_bias
        v_attrs = [sdf, deform, color] if self.use_color else [sdf, deform]
        v_pos, v_attrs = sparse_cube2verts(occupied, torch.cat(v_attrs, dim=-1))

        # The occupied cubes and their 26 neighbours: the cubes of the dense grid that can hold a corner inside.
        cubes = dilate(occupied, R, (-1, 0, 1))
        keys = _key(cubes, R)
        position, found = _find(keys, _key(occupied, R))
        cube_weights = torch.zeros(cubes.shape[0], weights.shape[1], device=device, dtype=weights.dtype)
        cube_weights[position[found]] = weights[found]
        # Their corners (the cubes moved by 0 or +1 on each axis), and the 8 corners of each cube, one at a time.
        corners = dilate(cubes, R + 1, (0, 1))
        corner_keys = _key(corners, R + 1)
        cube_idx = torch.empty(cubes.shape[0], 8, dtype=torch.long, device=device)
        for j, corner in enumerate(cube_corners.to(device)):
            position, found = _find(corner_keys, _key(cubes + corner, R + 1))
            assert bool(found.all())
            cube_idx[:, j] = position
        # A corner far from every occupied cube is outside (an sdf of 1), as in the dense grid of TRELLIS.
        attrs = torch.zeros(corners.shape[0], v_attrs.shape[1], device=device, dtype=v_attrs.dtype)
        attrs[:, 0] = 1
        position, found = _find(corner_keys, _key(v_pos, R + 1))
        attrs[position[found]] = v_attrs[found]
        del v_pos, v_attrs
        sdf_d, deform_d = attrs[:, 0], attrs[:, 1:4]
        colors_d = attrs[:, 4:] if self.use_color else None

        x_nx3 = get_defomed_verts(corners, deform_d, R)
        vertices, faces, colors = FlexiCubes(device=device)(
            voxelgrid_vertices=x_nx3,
            scalar_field=sdf_d,
            cube_idx=cube_idx,
            cube_coords=cubes,
            resolution=R,
            beta=cube_weights[:, :12],
            alpha=cube_weights[:, 12:20],
            gamma_f=cube_weights[:, 20],
            voxelgrid_colors=colors_d,
        )
        return MeshExtractResult(vertices=vertices, faces=faces, vertex_attrs=colors, res=R)
