"""The background of an image cut, when it is plain (written for Moodix, 30/11/2026; no model).

The colour of the background is read on the edge of the image; background is what looks like it (or is its
shadow: the same hue, darker) and touches the edge. An image whose edge is not of one colour is refused: a model
that cuts any background (rembg and its kind) would be one more download, and none was chosen yet. An image that
has its transparency already is taken as it is.

Measured on 30/11 (F:\\Programmation\\essai-3d): 1.6 to 2.0 s for a photo of 1024 px, on the processor.
"""

import numpy as np

# The distance of colour (0 to 1) of a pixel to the background, for it to be background.
TOLERANCE = 0.09
# The difference of hue of a shadow.
HUE = 0.035
# The share of the edge that must look like the background.
PLAIN_EDGE = 0.88
# The side the mask is worked out at (it is then brought back to the size of the image).
WORK_SIDE = 512
# The words the user reads when the background is not plain (runner/pipelines/trellis.py).
REFUSED = ('Le fond de l’image n’est pas uni : le détourage de Moodix ne sait détacher un objet que d’un fond d’une '
           'seule couleur. Prenez une photo de l’objet sur un fond uni (un mur, une feuille), ou une image dont le '
           'fond est déjà transparent.')


def transparent(image):
    """Whether the image has its own transparency (an alpha channel that is not opaque everywhere)."""
    if image.mode not in ('RGBA', 'LA', 'PA') and not (image.mode == 'P' and 'transparency' in image.info):
        return False
    return int(np.asarray(image.convert('RGBA'))[:, :, 3].min()) < 250


def _small(image):
    from PIL import Image

    rgb = image.convert('RGB')
    w, h = rgb.size
    s = min(1.0, WORK_SIDE / max(h, w))
    small = rgb.resize((max(1, int(w * s)), max(1, int(h * s))), Image.Resampling.BILINEAR)
    return np.asarray(small, dtype=np.float32) / 255


def _edge(shape):
    ph, pw = shape
    e = max(2, int(0.02 * max(ph, pw)))
    edge = np.zeros((ph, pw), bool)
    edge[:e], edge[-e:], edge[:, :e], edge[:, -e:] = True, True, True, True
    return edge


def background(image):
    """(small picture, edge, colour of the background, distance of each pixel to it), or None when the edge of the
    image is not of one colour."""
    small = _small(image)
    edge = _edge(small.shape[:2])
    colour = np.median(small[edge], axis=0)
    distance = np.linalg.norm(small - colour, axis=-1) / np.sqrt(3)
    if (distance[edge] < TOLERANCE).mean() < PLAIN_EDGE:
        return None
    return small, edge, colour, distance


def plain(image):
    """Whether the background can be cut: the image is transparent already, or its edge is of one colour."""
    return transparent(image) or background(image) is not None


def _flood(candidate, seed):
    """The pixels of `candidate` joined to `seed` (filled by successive dilations, PyTorch on the processor)."""
    import torch
    import torch.nn.functional as F

    c = torch.from_numpy(candidate)[None, None].float()
    m = torch.from_numpy(seed & candidate)[None, None].float()
    for _ in range(4096):
        before = m
        for _ in range(16):
            m = F.max_pool2d(m, 3, 1, 1) * c
        if torch.equal(m, before):
            break
    return m[0, 0].numpy() > 0.5


def cut(image):
    """A PIL image → an RGBA image whose background is transparent, or None when the background is not plain."""
    from PIL import Image, ImageFilter

    if transparent(image):
        return image.convert('RGBA')
    found = background(image)
    if found is None:
        return None
    small, edge, colour, distance = found
    light, light_bg = small.mean(-1), max(float(colour.mean()), 1e-3)
    hue = np.linalg.norm(small / np.maximum(light, 1e-3)[..., None] - colour / light_bg, axis=-1) / np.sqrt(3)
    shadow = (hue < HUE) & (light > 0.42 * light_bg) & (light < 1.03 * light_bg)
    is_background = _flood((distance < TOLERANCE) | shadow, edge)
    # A soft edge: the mask brought back to the size of the image, then slightly blurred.
    w, h = image.size
    alpha = Image.fromarray(((~is_background) * 255).astype(np.uint8)).resize((w, h), Image.Resampling.BILINEAR)
    alpha = alpha.filter(ImageFilter.MinFilter(3)).filter(ImageFilter.GaussianBlur(1.2))
    out = image.convert('RGB')
    out.putalpha(alpha)
    return out
