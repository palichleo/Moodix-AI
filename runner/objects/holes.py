"""The small holes of a mesh closed (written for Axolithe, 2/12/2026; numpy only).

The mesh TRELLIS.2 extracts from its grid (runner/trellis2) has small holes where a few voxels are missing: dots of
the background seen through the object. Its authors close them with CuMesh (a CUDA library of their own); this does
the same with numpy. The edges used by one face only are the borders of the holes; they are followed from vertex to
vertex into closed loops, and each loop whose length is under `max_perimeter` is closed: one triangle for a loop of
three, else a fan around a new vertex at its centre. A border that is not a simple loop (a vertex where two holes
meet) is left as it is.

The new faces turn the way of the faces around them: a border edge goes from a to b in its face, the face that
closes the hole goes from b to a.
"""

import numpy as np

# The length of border under which a hole is closed, in the units of the object (TRELLIS.2: a cube of side 1); the
# value of TRELLIS.2 (Mesh.fill_holes).
MAX_PERIMETER = 3e-2


def borders(f):
    """The directed edges (a, b) of the faces that no other face shares, as an array (k, 2)."""
    f = np.asarray(f, dtype=np.int64)
    edges = np.concatenate([f[:, [0, 1]], f[:, [1, 2]], f[:, [2, 0]]])
    n = np.int64(max(int(f.max()) + 1, 1)) if f.size else np.int64(1)
    keys = np.minimum(edges[:, 0], edges[:, 1]) * n + np.maximum(edges[:, 0], edges[:, 1])
    order = np.argsort(keys, kind='stable')
    sorted_keys = keys[order]
    alone = np.ones(sorted_keys.shape[0], dtype=bool)
    same = sorted_keys[1:] == sorted_keys[:-1]
    alone[1:] &= ~same
    alone[:-1] &= ~same
    return edges[order[alone]]


def loops(border):
    """The closed loops of the border edges, each a list of vertices in the order of the edges. A vertex from which
    two border edges leave (two holes touching) ends no loop: the loops through it are dropped."""
    if not border.shape[0]:
        return []
    starts, counts = np.unique(border[:, 0], return_counts=True)
    shared = set(starts[counts > 1].tolist())
    following = {int(a): int(b) for a, b in border if int(a) not in shared}
    found, seen = [], set()
    for start in following:
        if start in seen:
            continue
        loop, vertex = [start], following[start]
        seen.add(start)
        while vertex != start and vertex in following and vertex not in seen:
            seen.add(vertex)
            loop.append(vertex)
            vertex = following[vertex]
        if vertex == start and len(loop) >= 3:
            found.append(loop)
    return found


def fill(v, f, max_perimeter=MAX_PERIMETER):
    """The mesh (v, f) with its holes shorter than `max_perimeter` closed: (v, f, how many holes were closed). The
    vertices added (one at the centre of each hole of more than three edges) come after those of `v`."""
    v = np.asarray(v, dtype=np.float32)
    f = np.asarray(f, dtype=np.int64)
    if not f.shape[0]:
        return v, f, 0
    new_vertices, new_faces, closed = [], [], 0
    following = v.shape[0]
    for loop in loops(borders(f)):
        ring = np.asarray(loop, dtype=np.int64)
        points = v[ring]
        if float(np.linalg.norm(np.roll(points, -1, 0) - points, axis=1).sum()) >= max_perimeter:
            continue
        closed += 1
        if ring.shape[0] == 3:
            new_faces.append(ring[[2, 1, 0]][None])
            continue
        new_vertices.append(points.mean(0, keepdims=True))
        centre = np.full(ring.shape[0], following, dtype=np.int64)
        following += 1
        new_faces.append(np.stack([np.roll(ring, -1), ring, centre], 1))
    if not closed:
        return v, f, 0
    if new_vertices:
        v = np.concatenate([v, *new_vertices]).astype(np.float32)
    return v, np.concatenate([f, *new_faces]), closed
