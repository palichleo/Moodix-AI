# Taken from TRELLIS.2 (https://github.com/microsoft/TRELLIS.2, commit 75fbf01): o-voxel/o_voxel/convert/
# flexible_dual_grid.py (flexible_dual_grid_to_mesh, inference) and trellis2/representations/mesh/base.py
# (MeshWithVoxel.query_attrs).
# Copyright (c) Microsoft Corporation. MIT License: see runner/trellis2/LICENSE.
# Changed for Axolithe (2/12/2026): the hash map of O-Voxel (CUDA) is replaced by the voxels' keys sorted once and
# searched by bisection, with its bounds (a neighbour outside the grid is absent); only the crossed edges are
# looked at (not all three of every voxel); the cross products of the split without weights are taken along
# the last axis (torch.cross without `dim` took the first axis of size 3). The trilinear reading of the volume
# of colours (FlexGEMM's grid_sample_3d, CUDA, whose source is not at hand) is written here in blocks of points:
# the value of voxel i at i + 0.5 (as grid_sample without align_corners), the corners missing from the volume
# left out and the weights of the others renormalised, zero where none of the eight is there.
"""The mesh of a flexible dual grid, and the trilinear reading of a sparse volume of colours."""

import torch

# The cube TRELLIS.2 lays its objects in (z up).
AABB = ((-0.5, -0.5, -0.5), (0.5, 0.5, 0.5))
# The four voxels around the edge of a voxel along x, y and z (the edge from corner (0, 1, 1) to (1, 1, 1) of the
# voxel, and so on), in the order of the quad's corners.
EDGE_NEIGHBOR_VOXEL_OFFSET = (
    ((0, 0, 0), (0, 0, 1), (0, 1, 1), (0, 1, 0)),
    ((0, 0, 0), (1, 0, 0), (1, 0, 1), (0, 0, 1)),
    ((0, 0, 0), (0, 1, 0), (1, 1, 0), (1, 0, 0)),
)
QUAD_SPLIT_1 = (0, 1, 2, 0, 2, 3)
QUAD_SPLIT_2 = (0, 1, 3, 3, 1, 2)


def _keys(coords, size):
    c = coords.long()
    return (c[:, 0] * size[1] + c[:, 1]) * size[2] + c[:, 2]


def _lookup(coords, wanted, size):
    """The row of each of `wanted` [M, 3] among the voxels `coords` [N, 3] inside a grid of `size`, or -1."""
    n = coords.shape[0]
    if n == 0:
        return torch.full((wanted.shape[0],), -1, dtype=torch.long, device=wanted.device)
    ordered, order = torch.sort(_keys(coords, size))
    bound = torch.tensor(size, device=wanted.device)
    inside = ((wanted >= 0) & (wanted < bound)).all(dim=1)
    key = _keys(wanted, size)
    position = torch.searchsorted(ordered, key).clamp_(max=n - 1)
    found = inside & (ordered[position] == key)
    return torch.where(found, order[position], -1)


def flexible_dual_grid_to_mesh(coords, dual_vertices, intersected_flag, split_weight, aabb=AABB, grid_size=None):
    """The mesh of a flexible dual grid: coords [N, 3] (x, y, z) of the voxels, dual_vertices [N, 3] (each voxel's
    vertex, in voxel units from its lowest corner), intersected_flag [N, 3] (bool: the voxel's edge along x, y, z
    crosses the surface), split_weight [N, 1] or None (how each quad is cut in two; None: by the angle of its
    halves), in `aabb` cut into grid_size³ voxels → vertices [N, 3] (float32: every voxel's vertex, used or not) and
    faces [F, 3] (int32): two triangles for each crossed edge, between the four voxels around it."""
    device = coords.device
    aabb = torch.tensor(aabb, dtype=torch.float32, device=device)
    if isinstance(grid_size, int):
        grid_size = [grid_size] * 3
    grid_size = torch.tensor(grid_size, dtype=torch.int32, device=device)
    voxel_size = (aabb[1] - aabb[0]) / grid_size
    size = [int(s) for s in grid_size.tolist()]
    mesh_vertices = (coords.float() + dual_vertices) * voxel_size + aabb[0].reshape(1, 3)
    # The crossed edges, voxel after voxel (the order of TRELLIS.2's mask), and the four voxels around each.
    voxel, axis = intersected_flag.nonzero(as_tuple=True)
    offsets = torch.tensor(EDGE_NEIGHBOR_VOXEL_OFFSET, dtype=torch.int32, device=device)
    connected = (coords[voxel].int().unsqueeze(1) + offsets[axis]).reshape(-1, 3)
    index = _lookup(coords, connected, size).reshape(-1, 4)
    quad_indices = index[(index >= 0).all(dim=1)].int()
    del voxel, axis, connected, index
    split_1 = torch.tensor(QUAD_SPLIT_1, dtype=torch.long, device=device)
    split_2 = torch.tensor(QUAD_SPLIT_2, dtype=torch.long, device=device)
    if split_weight is None:
        v = mesh_vertices
        aligns = []
        for split in (split_1, split_2):
            t = quad_indices[:, split]
            normals0 = torch.linalg.cross(v[t[:, 1]] - v[t[:, 0]], v[t[:, 2]] - v[t[:, 0]], dim=-1)
            normals1 = torch.linalg.cross(v[t[:, 2]] - v[t[:, 1]], v[t[:, 3]] - v[t[:, 1]], dim=-1)
            aligns.append((normals0 * normals1).sum(dim=1, keepdim=True).abs())
        mesh_triangles = torch.where(aligns[0] > aligns[1], quad_indices[:, split_1], quad_indices[:, split_2])
    else:
        split_weight_ws = split_weight[quad_indices]
        split_weight_ws_02 = split_weight_ws[:, 0] * split_weight_ws[:, 2]
        split_weight_ws_13 = split_weight_ws[:, 1] * split_weight_ws[:, 3]
        mesh_triangles = torch.where(split_weight_ws_02 > split_weight_ws_13, quad_indices[:, split_1],
                                     quad_indices[:, split_2])
    return mesh_vertices, mesh_triangles.reshape(-1, 3)


def trilinear(attrs, coords, grid, chunk=1 << 20):
    """Trilinear reading of a sparse volume: attrs [N, C] on the voxels coords [N, 3], at points `grid` [M, 3] in
    voxel units (voxel i spans [i, i + 1), its value sits at i + 0.5) → [M, C] float32. Of the eight voxels around
    a point, those absent from the volume are left out and the weights of the others renormalised; a point with
    none of them present reads zero."""
    device = attrs.device
    n, channels = attrs.shape
    out = torch.zeros(grid.shape[0], channels, dtype=torch.float32, device=device)
    if n == 0 or grid.shape[0] == 0:
        return out
    c = coords.long()
    top = c.max(dim=0).values
    size = (top + 1).tolist()
    ordered, order = torch.sort(_keys(c, size))
    values = attrs.float()
    corners = [torch.tensor(corner, device=device) for corner in
               [(dx, dy, dz) for dx in (0, 1) for dy in (0, 1) for dz in (0, 1)]]
    for start in range(0, grid.shape[0], chunk):
        p = grid[start:start + chunk].float() - 0.5
        base = torch.floor(p)
        frac = p - base
        base = base.long()
        acc = torch.zeros(p.shape[0], channels, dtype=torch.float32, device=device)
        total = torch.zeros(p.shape[0], 1, dtype=torch.float32, device=device)
        for corner in corners:
            at = base + corner
            weight = torch.where(corner.bool(), frac, 1 - frac).prod(dim=1)
            inside = ((at >= 0) & (at <= top)).all(dim=1)
            key = _keys(at, size)
            position = torch.searchsorted(ordered, key).clamp_(max=n - 1)
            weight = torch.where(inside & (ordered[position] == key), weight, 0).unsqueeze(1)
            acc.addcmul_(weight, values[order[position]])
            total += weight
            del at, inside, key, position, weight
        out[start:start + chunk] = torch.where(total > 0, acc / total, 0)
    return out
