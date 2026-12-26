"""The texture of a mesh: a place in one image for each triangle, and the colour of every texel (written for Axolithe,
2/12/2026; numpy and torch only, no library to unwrap a mesh).

Each square cell of the image holds two triangles, one each side of its diagonal; every texel of the cell belongs to
one of them. The triangles are laid in the order of their place in space (a Morton code of their centre) and the
cells in the same order (a Morton code of the cell): triangles side by side on the object are mostly side by side in
the image. Not always: (0.6.578) its smaller versions (mipmaps) mixed cells of other places of the object (white
dots on a dark shirt), and the GLB asks to be read in the image itself (runner/objects/glb.py).
The colour of a texel is asked of `colour_at` at the point of its triangle it stands for (runner/trellis/gaussians.py).
"""

import math

import numpy as np

# Texels on each side of a cell, at the least: below, the colour of a triangle is a few texels only.
LEAST_CELL = 4


def _spread(x, bits):
    """The bits of each integer spread every `bits` places (for a Morton code)."""
    out = np.zeros_like(x)
    for bit in range(21):
        out |= ((x >> bit) & 1) << (bit * bits)
    return out


def _morton2(x, y):
    return _spread(x, 2) | (_spread(y, 2) << 1)


def layout(v, f, side):
    """(v [N, 3], f [M, 3], the side of the texture asked) → (uv [M, 3, 2] in 0..1 from the top left of the image,
    as glTF has them; the side of the texture made; the texels of a cell's side; the cell of each triangle; whether
    it is the one above the diagonal). The side is raised when the cells would be smaller than LEAST_CELL."""
    m = f.shape[0]
    cells = (m + 1) // 2
    grid = 1 << max(0, math.ceil(math.log2(max(1.0, math.sqrt(cells)))))
    while grid * grid < cells:
        grid *= 2
    cell = max(LEAST_CELL, side // grid)
    size = grid * cell
    # The triangles in the order of their centres along a curve that fills space.
    centre = v[f].mean(1)
    lo, hi = centre.min(0), centre.max(0)
    q = ((centre - lo) / np.maximum(hi - lo, 1e-12) * 1023).astype(np.int64)
    order = np.argsort(_spread(q[:, 0], 3) | (_spread(q[:, 1], 3) << 1) | (_spread(q[:, 2], 3) << 2), kind='stable')
    # The cells in the order of their Morton code: the k-th of that order holds the triangles 2k and 2k + 1.
    gx, gy = np.meshgrid(np.arange(grid), np.arange(grid), indexing='ij')
    gx, gy = gx.reshape(-1), gy.reshape(-1)
    by_code = np.argsort(_morton2(gx, gy), kind='stable')
    place = np.empty((m, 2), np.int64)
    rank = np.arange(m)
    chosen = by_code[rank // 2]
    place[order] = np.stack([gx[chosen], gy[chosen]], 1)
    upper = np.zeros(m, bool)
    upper[order] = (rank % 2) == 1
    # The corners of each triangle, at texel centres: below the diagonal (0.5, 0.5), (cell - 0.5, 0.5),
    # (0.5, cell - 0.5); above it (cell - 0.5, cell - 0.5), (1.5, cell - 0.5), (cell - 0.5, 1.5).
    lower_corners = np.array([[0.5, 0.5], [cell - 0.5, 0.5], [0.5, cell - 0.5]])
    upper_corners = np.array([[cell - 0.5, cell - 0.5], [1.5, cell - 0.5], [cell - 0.5, 1.5]])
    corners = np.where(upper[:, None, None], upper_corners[None], lower_corners[None])
    pixels = place[:, None, :] * cell + corners  # [M, 3, 2] in texels, x right, y down
    uv = pixels / size
    return uv.astype(np.float32), size, cell, place, upper


def texels(m, size, cell, place, upper):
    """For each texel of the cells in use: its index in the image, its triangle and its barycentric weights."""
    i, j = np.meshgrid(np.arange(cell), np.arange(cell), indexing='ij')
    i, j = i.reshape(-1), j.reshape(-1)
    below = i + j <= cell - 1
    faces, xs, ys, weights = [], [], [], []
    for side, keep in ((False, below), (True, ~below)):
        ids = np.nonzero(upper == side)[0]
        if not ids.size:
            continue
        li, lj = i[keep], j[keep]
        cx, cy = li + 0.5, lj + 0.5
        if side:
            a, b, c = (cell - 0.5, cell - 0.5), (1.5, cell - 0.5), (cell - 0.5, 1.5)
        else:
            a, b, c = (0.5, 0.5), (cell - 0.5, 0.5), (0.5, cell - 0.5)
        den = (b[1] - c[1]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[1] - c[1])
        w0 = ((b[1] - c[1]) * (cx - c[0]) + (c[0] - b[0]) * (cy - c[1])) / den
        w1 = ((c[1] - a[1]) * (cx - c[0]) + (a[0] - c[0]) * (cy - c[1])) / den
        w = np.clip(np.stack([w0, w1, 1 - w0 - w1], 1), 0, None)
        w /= w.sum(1, keepdims=True)
        faces.append(np.repeat(ids, li.size))
        xs.append((place[ids, 0, None] * cell + li[None]).reshape(-1))
        ys.append((place[ids, 1, None] * cell + lj[None]).reshape(-1))
        weights.append(np.tile(w, (ids.size, 1)))
    return np.concatenate(faces), np.concatenate(xs), np.concatenate(ys), np.concatenate(weights).astype(np.float32)


def bake(v, f, side, colour_at):
    """The texture of the mesh: (uv [M, 3, 2], an RGB image of `size` × `size` as uint8 [size, size, 3], facts).
    `colour_at(points [P, 3], footprint)` gives the colour (0..1) of points of the surface, in chunks."""
    import time

    start = time.perf_counter()
    v = np.asarray(v, np.float32)
    f = np.asarray(f, np.int64)
    uv, size, cell, place, upper = layout(v, f, side)
    face, x, y, w = texels(f.shape[0], size, cell, place, upper)
    edge = float(np.linalg.norm(v[f[:, 1]] - v[f[:, 0]], axis=1).mean())
    footprint = edge / cell
    image = np.zeros((size, size, 3), np.uint8)
    step = 2_000_000
    for at in range(0, face.size, step):
        tri = v[f[face[at:at + step]]]
        points = (tri * w[at:at + step, :, None]).sum(1)
        colours = np.asarray(colour_at(points, footprint), np.float32)
        image[y[at:at + step], x[at:at + step]] = np.clip(colours * 255 + 0.5, 0, 255).astype(np.uint8)
    facts = dict(side=int(size), cell=int(cell), texels=int(face.size), footprint=footprint,
                 seconds=round(time.perf_counter() - start, 2))
    return uv, image, facts
