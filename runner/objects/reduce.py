"""Fewer faces for a mesh coloured by vertex (written for Axolithe, 30/11/2026; numpy only).

The mesh of TRELLIS comes out of a grid of 256³ with 0.7 to 1.3 million faces (20 to 40 MB as a GLB): too heavy
to look at in a page or to pass on. The vertices are grouped on a coarser grid (« vertex clustering »): all the
vertices of a cell, and of one of six directions of their normal (so that the two sides of a thin wall never
merge), become one. Its place is the one that best keeps the planes of the faces around it (the sum of their
quadrics, solved inside the cell; else the mean of the vertices), its colour the mean. Faces made flat go, and so
do duplicates. The size of the grid is searched to come near the number of faces asked, never above it.

Measured on 30/11 on the three objects of the essay (F:\\Programmation\\essai-3d): 0.5 to 0.9 s for 250 000 faces.
"""

import time

import numpy as np

# The number of faces of each fineness offered. (0.6.575) « max »: the mesh as it is made, never reduced (0.5 to
# 1.3 million faces).
DETAILS = dict(light=100_000, normal=250_000, fine=400_000, max=None)


def normals(v, f):
    """The normal of each vertex: the sum of the normals of its faces (weighted by their area), made unit."""
    p0, p1, p2 = v[f[:, 0]], v[f[:, 1]], v[f[:, 2]]
    fn = np.cross(p1 - p0, p2 - p0).astype(np.float64)
    vn = np.zeros((v.shape[0], 3))
    for i in range(3):
        for a in range(3):
            vn[:, a] += np.bincount(f[:, i], weights=fn[:, a], minlength=v.shape[0])
    vn /= np.maximum(np.linalg.norm(vn, axis=1, keepdims=True), 1e-20)
    return vn.astype(np.float32)


def _directions(v, f):
    """The direction of each vertex among six (±x, ±y, ±z), from its normal."""
    n = normals(v.astype(np.float32), f)
    return np.argmax(np.concatenate([n, -n], 1), 1).astype(np.int64)


def _group(v, f, g, lo, ext, directions):
    cell = np.floor((v - lo) / ext * g).astype(np.int64)
    np.clip(cell, 0, g - 1, out=cell)
    key = ((cell[:, 0] * g + cell[:, 1]) * g + cell[:, 2]) * 6 + directions
    unique, inverse = np.unique(key, return_inverse=True)
    faces = inverse[f]
    kept = (faces[:, 0] != faces[:, 1]) & (faces[:, 1] != faces[:, 2]) & (faces[:, 0] != faces[:, 2])
    faces = faces[kept]
    n = np.int64(unique.shape[0])
    s = np.sort(faces, 1)
    _, first = np.unique((s[:, 0] * n + s[:, 1]) * n + s[:, 2], return_index=True)
    return inverse, faces[np.sort(first)], unique


def _places(v, f, inverse, unique, cell_size, lo, g):
    """The place of each grouped vertex: the minimum of the sum of the quadrics of the faces that touch it, kept in
    its cell widened by half a cell (else the mean of its vertices). Returns (places, how many took the mean)."""
    k = unique.shape[0]
    p0, p1, p2 = v[f[:, 0]], v[f[:, 1]], v[f[:, 2]]
    nrm = np.cross(p1 - p0, p2 - p0)
    area = np.linalg.norm(nrm, axis=1)
    ok = area > 1e-20
    n = np.zeros_like(nrm)
    n[ok] = nrm[ok] / area[ok, None]
    d = -(n * p0).sum(1)
    w = area
    A = np.zeros((k, 6))
    b = np.zeros((k, 3))
    pairs = [(0, 0), (0, 1), (0, 2), (1, 1), (1, 2), (2, 2)]
    for corner in range(3):
        ids = inverse[f[:, corner]]
        for j, (a1, a2) in enumerate(pairs):
            A[:, j] += np.bincount(ids, weights=w * n[:, a1] * n[:, a2], minlength=k)
        for a1 in range(3):
            b[:, a1] += np.bincount(ids, weights=w * n[:, a1] * d, minlength=k)
    count = np.bincount(inverse, minlength=k).astype(np.float64)
    mean = np.stack([np.bincount(inverse, weights=v[:, a], minlength=k) for a in range(3)], 1) / count[:, None]
    M = np.empty((k, 3, 3))
    for j, (a1, a2) in enumerate(pairs):
        M[:, a1, a2] = A[:, j]
        M[:, a2, a1] = A[:, j]
    # A slight pull towards the mean: flat cells, and cells on an edge, stay well placed.
    lam = (np.trace(M, axis1=1, axis2=2) + 1e-12) * 1e-3
    M += lam[:, None, None] * np.eye(3)
    rhs = -b + lam[:, None] * mean
    x = np.linalg.solve(M, rhs[..., None])[..., 0]
    cell = np.stack(np.unravel_index(unique // 6, (g, g, g)), 1).astype(np.float64)
    low = lo + (cell - 0.5) * cell_size
    high = lo + (cell + 1.5) * cell_size
    outside = ((x < low) | (x > high)).any(1) | ~np.isfinite(x).all(1)
    x[outside] = mean[outside]
    return x.astype(np.float32), int(outside.sum())


def reduce(v, f, c, target):
    """(vertices [N, 3], faces [M, 3], colours [N, 3] in 0..1) → (vertices, faces, colours, facts), with about
    `target` faces, never more than the mesh had; all of them when `target` is None (« max »)."""
    start = time.perf_counter()
    v = np.asarray(v, np.float64)
    f = np.asarray(f, np.int64)
    c = np.asarray(c, np.float32)
    if target is None or f.shape[0] <= target:
        return v.astype(np.float32), f.astype(np.uint32), c, dict(grid=0, tries=[], seconds=0.0)
    lo = v.min(0)
    ext = float((v.max(0) - lo).max()) * (1 + 1e-6)
    directions = _directions(v, f)
    # The first grid: the mesh of TRELLIS comes from a grid of 256, and the faces go as the square of the grid.
    g = int(np.clip(256 * np.sqrt(target / f.shape[0]) * 1.1, 16, 1024))
    tries = []
    for _ in range(8):
        inverse, faces, unique = _group(v, f, g, lo, ext, directions)
        tries.append((g, faces.shape[0]))
        ratio = faces.shape[0] / target
        if 0.93 <= ratio <= 1.0 or len(tries) == 8:
            break
        g2 = int(round(g / np.sqrt(ratio) * (0.985 if ratio > 1 else 1.0)))
        if g2 == g:
            g2 = g - 1 if ratio > 1 else g + 1
        g = int(np.clip(g2, 8, 2048))
    # The best grid under the target (or the nearest).
    under = [t for t in tries if t[1] <= target]
    g = max(under)[0] if under else min(tries, key=lambda t: t[1])[0]
    inverse, faces, unique = _group(v, f, g, lo, ext, directions)
    k = unique.shape[0]
    places, averaged = _places(v, f, inverse, unique, ext / g, lo, g)
    count = np.bincount(inverse, minlength=k).astype(np.float64)
    colours = np.stack([np.bincount(inverse, weights=c[:, a], minlength=k) for a in range(3)], 1) / count[:, None]
    # Vertices left without a face (all made flat) go.
    used = np.zeros(k, bool)
    used[faces.reshape(-1)] = True
    renumbered = np.cumsum(used) - 1
    faces = renumbered[faces]
    facts = dict(grid=g, tries=[list(t) for t in tries], averaged=averaged,
                 seconds=round(time.perf_counter() - start, 2))
    return places[used], faces.astype(np.uint32), colours[used].astype(np.float32), facts
