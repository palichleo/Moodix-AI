"""The picture of a 3D object, seen from three quarters and a little above (written for Axolithe, 30/11/2026).

A small rasteriser in PyTorch, on the processor: the triangles are drawn into a depth buffer (one key per pixel,
the depth then the face, kept by `scatter_reduce` « amin »), coloured by their vertices with a simple light. The
background is transparent, for the page to lay the object on its own colours. What the application shows of an
object before it is opened in 3D.

Measured on 30/11 on the three objects of the essay (F:\\Programmation\\essai-3d): about 1.3 s for 250 000 faces at
768 px drawn twice as large.
"""

import math

import numpy as np

SIDE = 512
# Drawn this many times as large on each side, then made smaller: smooth edges.
OVER = 2
FOV = math.radians(30)
YAW, ELEVATION = 45.0, 15.0
# (0.6.577) The part of the picture the object may take, on its longer side.
FILL = 0.92


def render(v, f, c, side=SIDE, yaw_deg=YAW, elev_deg=ELEVATION, uv=None, image=None):
    """vertices [N, 3] (y up), faces [M, 3], colours [N, 3] in 0..1 → an RGBA image of `side` px. (0.6.576) With
    `uv` [M, 3, 2] and `image` (uint8 [H, W, 3]): coloured by that texture, read between its texels."""
    import torch
    from PIL import Image

    v = torch.as_tensor(np.asarray(v, np.float32))
    f = torch.as_tensor(np.asarray(f, np.int64))
    col = torch.as_tensor(np.asarray(c, np.float32))
    texture = None if uv is None else (torch.as_tensor(np.asarray(image, np.uint8)),
                                       torch.as_tensor(np.asarray(uv, np.float32)))
    W = H = side * OVER
    lo, hi = v.min(0).values, v.max(0).values
    centre = (lo + hi) / 2
    yaw, el = math.radians(yaw_deg), math.radians(elev_deg)
    # y up; yaw 0 = the camera on +z, looking towards -z
    direction = torch.tensor([math.sin(yaw) * math.cos(el), math.sin(el), math.cos(yaw) * math.cos(el)])
    fwd = -direction / direction.norm()
    right = torch.linalg.cross(fwd, torch.tensor([0.0, 1.0, 0.0]))
    right = right / right.norm()
    up = torch.linalg.cross(right, fwd)
    # (0.6.577) The camera as near as the whole object allows, every vertex inside the picture with a margin: the
    # distance from the diagonal of its box was too short for a tall object (a person standing lost the top of
    # the head and the feet).
    around = v - centre
    across = torch.maximum((around @ right).abs(), (around @ up).abs())
    d = float((across / (math.tan(FOV / 2) * FILL) - around @ fwd).max())
    d = max(d, float((-(around @ fwd)).max()) + 1e-3, 1e-3)
    eye = centre + d * direction
    rel = v - eye
    x, y, z = rel @ right, rel @ up, rel @ fwd
    focal = (W / 2) / math.tan(FOV / 2)
    sx = W / 2 + focal * x / z
    sy = H / 2 - focal * y / z
    S = torch.stack([sx, sy], 1)
    fz = z[f]
    P = S[f]
    xmin = P[..., 0].min(1).values.floor().clamp(0, W - 1).long()
    xmax = P[..., 0].max(1).values.ceil().clamp(0, W - 1).long()
    ymin = P[..., 1].min(1).values.floor().clamp(0, H - 1).long()
    ymax = P[..., 1].max(1).values.ceil().clamp(0, H - 1).long()
    extent = torch.maximum(xmax - xmin, ymax - ymin) + 1
    a, b, cc = P[:, 0], P[:, 1], P[:, 2]
    area = (b[:, 0] - a[:, 0]) * (cc[:, 1] - a[:, 1]) - (b[:, 1] - a[:, 1]) * (cc[:, 0] - a[:, 0])
    valid = (area.abs() > 1e-9) & (fz.min(1).values > 1e-4)
    zmin, zmax = float(z.min()), float(z.max())
    INF = torch.iinfo(torch.int64).max
    zbuf = torch.full((W * H,), INF, dtype=torch.int64)
    ID_BITS = 25
    if f.shape[0] >= 1 << ID_BITS:
        raise ValueError('Too many faces for a picture')
    previous = 0
    for B in [1, 2, 4, 8, 16, 32, 64, 128, 256, 512, 1024, 2048, 4096]:
        chosen = valid & (extent > previous) & (extent <= B)
        previous = B
        ids = chosen.nonzero().squeeze(1)
        if ids.numel() == 0:
            continue
        oy, ox = torch.meshgrid(torch.arange(B), torch.arange(B), indexing="ij")
        ox, oy = ox.reshape(-1), oy.reshape(-1)
        step = max(1, 16_000_000 // (B * B))
        for i in range(0, ids.numel(), step):
            fi = ids[i:i + step]
            px = xmin[fi, None] + ox[None]
            py = ymin[fi, None] + oy[None]
            m = (px <= xmax[fi, None]) & (py <= ymax[fi, None])
            qx, qy = px.float() + 0.5, py.float() + 0.5
            A, Bv, C = P[fi, 0], P[fi, 1], P[fi, 2]
            ar = area[fi, None]
            w0 = ((Bv[:, 0, None] - qx) * (C[:, 1, None] - qy) - (Bv[:, 1, None] - qy) * (C[:, 0, None] - qx)) / ar
            w1 = ((C[:, 0, None] - qx) * (A[:, 1, None] - qy) - (C[:, 1, None] - qy) * (A[:, 0, None] - qx)) / ar
            w2 = 1 - w0 - w1
            eps = -1e-5
            m &= (w0 >= eps) & (w1 >= eps) & (w2 >= eps)
            zi = 1.0 / (w0 / fz[fi, 0, None] + w1 / fz[fi, 1, None] + w2 / fz[fi, 2, None])
            depth = ((zi - zmin) / (zmax - zmin + 1e-9) * (2 ** 30 - 1)).clamp(0, 2 ** 30 - 1).long()
            key = (depth << ID_BITS) | fi[:, None]
            pixel = py * W + px
            zbuf.scatter_reduce_(0, pixel[m], key[m], reduce="amin")
    seen = (zbuf != INF).nonzero().squeeze(1)
    image = torch.zeros(W * H, 4)
    if seen.numel():
        fi = zbuf[seen] & ((1 << ID_BITS) - 1)
        qx, qy = (seen % W).float() + 0.5, (seen // W).float() + 0.5
        A, Bv, C = P[fi, 0], P[fi, 1], P[fi, 2]
        ar = area[fi]
        w0 = ((Bv[:, 0] - qx) * (C[:, 1] - qy) - (Bv[:, 1] - qy) * (C[:, 0] - qx)) / ar
        w1 = ((C[:, 0] - qx) * (A[:, 1] - qy) - (C[:, 1] - qy) * (A[:, 0] - qx)) / ar
        w2 = 1 - w0 - w1
        # interpolation corrected for perspective
        iz = torch.stack([w0 / fz[fi, 0], w1 / fz[fi, 1], w2 / fz[fi, 2]], 1)
        iz = iz / iz.sum(1, keepdim=True)
        if texture is None:
            colour = (col[f[fi]] * iz[..., None]).sum(1)
        else:
            colour = _sample(texture[0], (texture[1][fi] * iz[..., None]).sum(1))
        tri = v[f[fi]]
        n = torch.linalg.cross(tri[:, 1] - tri[:, 0], tri[:, 2] - tri[:, 0])
        n = n / (n.norm(dim=1, keepdim=True) + 1e-12)
        n = torch.where((n @ fwd)[:, None] > 0, -n, n)  # the face turned towards the camera
        light = -fwd * 0.6 + up * 0.6 - right * 0.3
        light = light / light.norm()
        diffuse = (n @ light).clamp(0, 1)
        image[seen, :3] = (colour * (0.45 + 0.65 * diffuse[:, None])).clamp(0, 1)
        image[seen, 3] = 1
    pixels = (image.reshape(H, W, 4).numpy() * 255 + 0.5).astype(np.uint8)
    # Made smaller with the colours multiplied by the alpha: no dark fringe around the object.
    small = Image.fromarray(pixels, 'RGBA').convert('RGBa').resize((side, side), Image.Resampling.LANCZOS)
    return small.convert('RGBA')


def _sample(image, uv):
    """The colours (0..1) of a texture (uint8 [H, W, 3]) at places uv [K, 2] (0..1 from its top left), read between
    the four texels around each."""
    import torch

    h, w = image.shape[:2]
    x = (uv[:, 0] * w - 0.5).clamp(0, w - 1)
    y = (uv[:, 1] * h - 0.5).clamp(0, h - 1)
    x0, y0 = x.floor().long(), y.floor().long()
    x1, y1 = (x0 + 1).clamp(max=w - 1), (y0 + 1).clamp(max=h - 1)
    fx, fy = (x - x0)[:, None], (y - y0)[:, None]
    texels = image.float() / 255
    top = texels[y0, x0] * (1 - fx) + texels[y0, x1] * fx
    bottom = texels[y1, x0] * (1 - fx) + texels[y1, x1] * fx
    return top * (1 - fy) + bottom * fy
