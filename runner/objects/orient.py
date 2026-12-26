"""The faces of a mesh all turned outwards (written for Axolithe, 2/12/2026; numpy only).

The mesh TRELLIS.2 extracts from its flexible dual grid (runner/trellis2/mesh.py) turns each quad by the axis of its
edge alone: about half of its faces look inwards, and a viewer that draws one side only (the GLB is not
« doubleSided ») hides them. Its authors turn them again with CuMesh (unify_face_orientations, a CUDA library of
their own); this does the same with numpy.

Two faces that share an edge turn the same way when they go along it in opposite directions. From one face of each
piece, the way is passed to its neighbours, ring after ring (a breadth-first walk, one numpy step per ring); an edge
of more than two faces passes nothing. Then each piece whose volume comes out negative (its faces looking inwards)
is turned over as a whole.
"""

import numpy as np


def _neighbours(f):
    """For each face and each of its three edges: the face across it (-1 when none, or more than one) and whether
    that face goes along the edge in the same direction (it is then turned the other way)."""
    m = f.shape[0]
    edges = np.concatenate([f[:, [0, 1]], f[:, [1, 2]], f[:, [2, 0]]])
    n = np.int64(int(f.max()) + 1)
    low, high = np.minimum(edges[:, 0], edges[:, 1]), np.maximum(edges[:, 0], edges[:, 1])
    keys = low * n + high
    order = np.argsort(keys, kind='stable')
    sorted_keys = keys[order]
    starts = np.flatnonzero(np.concatenate([[True], sorted_keys[1:] != sorted_keys[:-1]]))
    counts = np.diff(np.concatenate([starts, [sorted_keys.shape[0]]]))
    pairs = starts[counts == 2]
    first, second = order[pairs], order[pairs + 1]
    across = np.full(3 * m, -1, dtype=np.int64)
    across[first], across[second] = second % m, first % m
    same = np.zeros(3 * m, dtype=bool)
    agree = edges[first, 0] == edges[second, 0]
    same[first], same[second] = agree, agree
    return across.reshape(3, m).T, same.reshape(3, m).T


def orient(v, f):
    """The faces of (v, f) turned consistently, each piece outwards: (faces, how many were turned over)."""
    v = np.asarray(v, dtype=np.float64)
    f = np.asarray(f, dtype=np.int64)
    m = f.shape[0]
    if not m:
        return f, 0
    across, same = _neighbours(f)
    flip = np.zeros(m, dtype=bool)
    piece = np.full(m, -1, dtype=np.int64)
    pieces, seed = 0, 0
    while True:
        # The next face of no piece yet, looked for block after block from the last one.
        while seed < m:
            free = np.flatnonzero(piece[seed:seed + 65536] < 0)
            if free.shape[0]:
                seed += int(free[0])
                break
            seed += 65536
        if seed >= m:
            break
        piece[seed] = pieces
        ring = np.array([seed], dtype=np.int64)
        while ring.shape[0]:
            others = across[ring].reshape(-1)
            turned = (flip[ring][:, None] ^ same[ring]).reshape(-1)
            new = others >= 0
            others, turned = others[new], turned[new]
            new = piece[others] < 0
            others, turned = others[new], turned[new]
            others, first = np.unique(others, return_index=True)
            piece[others] = pieces
            flip[others] = turned[first]
            ring = others
        pieces += 1
    faces = f.copy()
    faces[flip] = faces[flip][:, [0, 2, 1]]
    # The volume of each piece, its faces as they now turn: negative, the piece looks inwards.
    p0, p1, p2 = v[faces[:, 0]], v[faces[:, 1]], v[faces[:, 2]]
    volume = np.bincount(piece, weights=np.einsum('ij,ij->i', p0, np.cross(p1, p2)), minlength=pieces)
    inwards = volume[piece] < 0
    faces[inwards] = faces[inwards][:, [0, 2, 1]]
    return faces, int((flip ^ inwards).sum())
