"""(0.6.536) Maquette 3D, lot 3: the grey scene of a first image, which the page films along the camera
of the ball to guide LTX 2.5 with « Layout to Render » (runner/families/ltx25.json, icLoras).

    make_scene({'image': PATH, 'width': W, 'height': H, 'depth': FOLDER}, config)

1. The depth. Depth Anything V2 Small (Apache-2.0; its folder of three files, runner/downloads.json)
   gives the relative disparity of each pixel (large = near), on the processor: the card stays the
   video's. Read from its own files only (safetensors, no code of its repository), kept loaded for
   the next image: 8 s to load it, then 1 to 2 s an image of 960 × 544 (essai H, 1/12).
2. The scene, with nothing measured by hand (essai H):
   - No scale: the ball speaks in angles and multiples of the distance at the start, so the scene is
     built at any distance from what it turns around (DISTANCE): another gives the same images.
   - The field of view is assumed: the long side of the image seen under 63° (LONG_SIDE_FOV).
   - The shape: depth = K / disparity, the shift of the disparity taken as zero (11 to 13 % median
     error on the fisherman, whose true depth is known; the best free fit, which needs that truth: 8 %).
   - What it turns around (the pivot) is what the middle of the image shows, but never beyond three
     times the near ground (the tenth of the image nearest): else a landscape turned around its mountain.
   - The sky (a disparity under SKY of the 99th percentile) is not drawn; what is far lies on a shell at
     FAR times the distance of the pivot, in one piece.
   The holes behind what the image shows are left as they are: filled (a background pushed back, a
   ground plane), they made the take follow less (essai H: the fisherman's orbit 0.69 → 0.40).

Written in <cacheRoot>/scenes/<key>/, the key being the image, the depth model, the size and VERSION:
`scene.f32` (the depth along the camera's axis, W × H float32, rows from the top, 0 where nothing is
drawn) and `scene.json` (the camera, the pivot, what it took). The same image again is read back.
"""

import hashlib
import json
import math
import os
from pathlib import Path
import shutil
import time

VERSION = '3'  # change it when what a scene holds changes
# What the camera is assumed to see of the long side of an image, in degrees (the fisherman's mock-up).
LONG_SIDE_FOV = 63.0
# The distance of the pivot (any: see above), what lies beyond FAR times it, and the sky.
DISTANCE = 4.0
FAR = 12.0
SKY = 0.02
# The scenes kept, the most recent first.
KEPT = 64
# The files of the depth model, and the only model read there.
DEPTH_FILES = ('config.json', 'preprocessor_config.json', 'model.safetensors')
DEPTH_TYPE = 'depth_anything'
_model = {}


def _folder(config):
    return Path(config['cacheRoot']) / 'scenes'


def _checked(params):
    from runner.registry import fields

    fields(params, ('image', 'width', 'height', 'depth'), label='scene request')
    for name in ('width', 'height'):
        value = params[name]
        if type(value) is not int or not 64 <= value <= 4096 or value % 32:
            raise ValueError('Invalid scene ' + name)
    for name in ('image', 'depth'):
        value = params[name]
        if not isinstance(value, str) or not value or '\0' in value or not Path(value).is_absolute():
            raise ValueError(f'Invalid scene {name}: an absolute local path')
    if not Path(params['image']).is_file():
        raise ValueError("L'image de début de la maquette est introuvable.")
    folder = Path(params['depth'])
    missing = [name for name in DEPTH_FILES if not (folder / name).is_file()]
    if missing:
        raise ValueError('Le modèle de profondeur est incomplet : ' + ', '.join(missing) + ' manque.')
    try:
        kind = json.loads((folder / 'config.json').read_text(encoding='utf-8')).get('model_type')
    except (OSError, ValueError):
        kind = None
    if kind != DEPTH_TYPE:
        raise ValueError("Ce dossier n'est pas celui de Depth Anything V2 Small.")
    return params


def _key(params):
    from runner.models.conditioning import stamp

    digest = hashlib.sha256()
    digest.update(Path(params['image']).read_bytes())
    model = [stamp(Path(params['depth']) / name)[1:] for name in DEPTH_FILES]
    about = [VERSION, digest.hexdigest(), model, params['width'], params['height']]
    return hashlib.sha256(json.dumps(about).encode()).hexdigest()


def _depth_model(folder):
    """Depth Anything V2 Small from its folder, on the processor, loaded once for the images after."""
    from runner.models.conditioning import stamp

    which = json.dumps(stamp(folder))
    if _model.get('which') != which:
        _model.clear()
        from transformers import AutoImageProcessor, DepthAnythingForDepthEstimation

        processor = AutoImageProcessor.from_pretrained(folder, local_files_only=True)
        model = DepthAnythingForDepthEstimation.from_pretrained(folder, local_files_only=True, use_safetensors=True)
        _model.update(which=which, processor=processor, model=model.eval())
    return _model['processor'], _model['model']


def drop():
    """The depth model leaves RAM (runner.engine.unload)."""
    _model.clear()


def framed(image, width, height):
    """The part of an image a video of this shape shows: its middle, what overflows cut equally on both
    sides, as the video model frames its first image. Stretched instead, the scene was not the one filmed."""
    scale = max(width / image.width, height / image.height)
    across, down = min(image.width, width / scale), min(image.height, height / scale)
    left, top = (image.width - across) / 2, (image.height - down) / 2
    box = tuple(round(side) for side in (left, top, left + across, top + down))
    return image if box == (0, 0, image.width, image.height) else image.crop(box)


def disparity(image_path, width, height, folder):
    """The relative disparity of an image framed at this size, [height, width] float32 (large = near)."""
    import numpy as np
    import torch

    from runner.media import open_image

    processor, model = _depth_model(folder)
    with open_image(image_path) as image:
        inputs = processor(images=framed(image.convert('RGB'), width, height), return_tensors='pt')
    with torch.inference_mode():
        predicted = model(**inputs).predicted_depth
    resized = torch.nn.functional.interpolate(
        predicted.unsqueeze(1), size=(height, width), mode='bicubic', align_corners=False
    )
    return resized[0, 0].clamp(min=0).numpy().astype(np.float32)


def scene(d):
    """The depth of each pixel along the camera's axis from a disparity [H, W] (0: nothing drawn), and
    what the page needs to film it (see the module's docstring)."""
    import numpy as np

    height, width = d.shape
    d = d.astype(np.float64)
    valid = np.isfinite(d) & (d > 0)
    d[~valid] = 0
    long_tan = math.tan(math.radians(LONG_SIDE_FOV / 2))
    fov = math.degrees(2 * math.atan(long_tan * height / max(width, height)))
    top = np.percentile(d, 99)
    sky = ~valid | (d < SKY * top)
    r = max(4, width // 96)
    centre = d[height // 2 - r : height // 2 + r + 1, width // 2 - r : width // 2 + r + 1]
    centre = centre[centre > SKY * top]
    centre_d = float(np.median(centre)) if centre.size else float(np.median(d[~sky])) if (~sky).any() else 0.0
    relative = np.where(sky, np.inf, centre_d / np.maximum(d, 1e-9))
    near = float(np.percentile(relative[~sky], 10)) if (~sky).any() else 1.0
    pivot = min(1.0, 3 * near)
    k = DISTANCE * centre_d / pivot
    far = FAR * DISTANCE
    z = np.where(sky, 0.0, np.minimum(k / np.maximum(d, 1e-9), far))
    info = dict(
        width=width,
        height=height,
        # The vertical field of view in degrees; the camera at the origin looks along -Z, Y up.
        fov=round(fov, 3),
        distance=DISTANCE,
        # The pivot of the ball, at DISTANCE in front of the camera.
        subject=[0.0, 0.0, -DISTANCE],
        far=far,
        scale=k,
        sky_share=round(float(sky.mean()), 3),
        shell_share=round(float((z >= far * 0.999).mean()), 3),
        pivot_of_centre=round(pivot, 3),
    )
    return z.astype(np.float32), info


def _prune(folder, keep):
    entries = sorted((item for item in folder.iterdir() if item.is_dir()), key=os.path.getmtime, reverse=True)
    for item in entries[keep:]:
        shutil.rmtree(item, ignore_errors=True)


def make_scene(params, config):
    """The scene of a first image (see the module's docstring): {'scene': its file, 'info', 'cached',
    'seconds'}."""
    import numpy as np

    began = time.perf_counter()
    params = _checked(params)
    folder = _folder(config)
    entry = folder / _key(params)
    found, about = entry / 'scene.f32', entry / 'scene.json'
    if found.is_file() and about.is_file():
        try:
            info = json.loads(about.read_text(encoding='utf-8'))
            if found.stat().st_size == 4 * params['width'] * params['height']:
                os.utime(entry)
                return dict(scene=str(found), info=info, cached=True, seconds=round(time.perf_counter() - began, 2))
        except (OSError, ValueError):
            pass
    loaded = 'which' in _model
    d = disparity(params['image'], params['width'], params['height'], params['depth'])
    depth_done = time.perf_counter()
    z, info = scene(d)
    info.update(
        depth_model_loaded=loaded,
        seconds_depth=round(depth_done - began, 2),
        seconds_scene=round(time.perf_counter() - depth_done, 2),
    )
    entry.mkdir(parents=True, exist_ok=True)
    partial, notes = entry / 'scene.f32.partial', entry / 'scene.json.partial'
    try:
        notes.write_text(json.dumps(info, indent=1, allow_nan=False), encoding='utf-8')
        z.tofile(partial)
        os.replace(partial, found)
        try:
            os.replace(notes, about)
        except OSError:
            found.unlink(missing_ok=True)
            raise
    finally:
        partial.unlink(missing_ok=True)
        notes.unlink(missing_ok=True)
    _prune(folder, KEPT)
    return dict(scene=str(found), info=info, cached=False, seconds=round(time.perf_counter() - began, 2))
