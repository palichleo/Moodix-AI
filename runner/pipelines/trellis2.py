"""TRELLIS.2-4B (Microsoft, MIT; DINOv3 of Meta, DINOv3 License): one image of an object → the object in 3D, a GLB
with its texture and its picture (0.6.577).

Taken on 2/12/2026 after a trial on a 4070 SUPER (F:\\Programmation\\essai-3d\\trellis2-essai): far finer than
TRELLIS-image-large (runner/pipelines/trellis.py), the same card, no piece under a non-commercial licence. The code
of TRELLIS.2 asks for CUDA extensions (FlexGEMM, CuMesh, O-Voxel, flash-attn) and nvdiffrast (NVIDIA, non
commercial); runner/trellis2 is its inference in PyTorch alone.

The background is cut as for TRELLIS (runner.pipelines.trellis.cut_sources). Then, each network on the card for its
step and let go after it: DINOv3 reads the image (at 512, and at 1024 for « quality » 1024); the flow of the sparse
structure samples its latent and the decoder of TRELLIS-image-large (the component « structureDecoder ») gives the
occupied voxels, kept at 32³; the flow of the shape samples a latent on each of them, at 512 (or 512 then, after
the decoder of the shape has made the voxels finer, 1024: the « cascade » of TRELLIS.2); the flow of the texture
samples the latent of the colours on the same voxels. The decoder of the shape gives the mesh (a flexible dual
grid), that of the texture a volume of colours (base colour, metal, roughness, alpha). Then, on the processor: the
faces all turned outwards (runner/objects/orient.py) and the small holes closed (runner/objects/holes.py), as
TRELLIS.2 does with CuMesh; the faces reduced to the fineness asked (runner/objects/reduce.py); the colours read in
the volume at the vertices and at the texels of the texture (runner/objects/texture.py); the GLB and its picture.

Measured in the trial (code of TRELLIS.2 with the same pieces of PyTorch): 52 to 63 s at 512 with a peak of 2.8 to
5 GB; 79 s and 6.2 GB at 1024 for a person standing, far longer for a face close up (many more voxels).
"""

import json
from pathlib import Path
import time

from runner.pipelines.trellis import NOTHING_MADE, Stage, Z_UP_TO_Y_UP, _sources, cut_sources, save

DEFAULT_DETAIL = 'normal'
DEFAULT_QUALITY = 512
DEFAULT_TEXTURE = 2048
QUALITIES = (512, 1024)
# (0.6.578) The most faces « max » keeps with a texture: each corner of a triangle is then a vertex of its own, and
# the whole mesh of a face close up at 1024 (6.9 million faces) made a GLB of 672 MB (his take of 2/12). Without a
# texture, the whole mesh, as for TRELLIS.
TEXTURED_MAX_FACES = 2_000_000
# The networks of TRELLIS.2-4B it reads, by their name in pipeline.json (its encoders are not used: they make the
# latents of an object given in 3D). The decoder of the structure is a component of its own.
NETWORKS = (
    'sparse_structure_flow_model',
    'shape_slat_flow_model_512',
    'shape_slat_flow_model_1024',
    'shape_slat_decoder',
    'tex_slat_flow_model_512',
    'tex_slat_flow_model_1024',
    'tex_slat_decoder',
)
SAMPLERS = ('sparse_structure_sampler', 'shape_slat_sampler', 'tex_slat_sampler')
# « cfg » is the guidance of the structure and of the shape; that of the texture stays the one of pipeline.json
# (1: no guidance), which its authors chose.
GUIDED = ('sparse_structure_sampler', 'shape_slat_sampler')
# The configuration of the decoder of the structure, as TRELLIS-image-large publishes it beside its weights.
STRUCTURE_CONFIG = Path(__file__).resolve().parents[1] / 'trellis' / 'ss_dec_conv3d_16l8_fp16.json'
# The side of the grid of the structure (TRELLIS.2: 32 for 512 and for the cascade to 1024).
STRUCTURE_RESOLUTION = 32
# The voxels past which the cascade lowers its resolution by 128 (TRELLIS.2: max_num_tokens). TRELLIS.2 lowers it
# only for a cascade beyond 1024 (runner/trellis2/pipeline.py, finer_coords): at 1024 the count is not bounded.
MAX_TOKENS = 49152


def target_faces(detail, side):
    """The number of faces kept for the fineness `detail` and a texture of `side` texels (0: none); None: all."""
    from runner.objects import reduce

    target = reduce.DETAILS[detail]
    return TEXTURED_MAX_FACES if target is None and side else target


def check(job, family):
    if not any(item['role'] == 'source_image' for item in job['references']):
        raise ValueError('TRELLIS.2 needs one image of the object')
    quality = job['parameters'].get('quality', DEFAULT_QUALITY)
    if quality not in QUALITIES:
        raise ValueError('quality must be 512 or 1024')


def _settings(folder):
    """The arguments of pipeline.json, and the paths of the networks used (config, weights), checked."""
    folder = Path(folder)
    try:
        args = json.loads((folder / 'pipeline.json').read_text(encoding='utf-8'))['args']
        paths = {}
        for name in NETWORKS:
            base = folder / args['models'][name]
            paths[name] = (base.with_name(base.name + '.json'), base.with_name(base.name + '.safetensors'))
        for name in SAMPLERS:
            if args[name]['name'] != 'FlowEulerGuidanceIntervalSampler':
                raise ValueError(name)
        for name in ('shape_slat_normalization', 'tex_slat_normalization'):
            if any(len(args[name][key]) != 32 for key in ('mean', 'std')):
                raise ValueError(name)
    except (OSError, ValueError, KeyError, TypeError) as error:
        raise ValueError('Ce dossier n’est pas celui de TRELLIS.2 (microsoft/TRELLIS.2-4B).') from error
    for config, weights in paths.values():
        if not config.is_file() or not weights.is_file():
            raise ValueError('Il manque un fichier de TRELLIS.2 : ' + weights.name)
    return args, paths


def _encoder_files(folder):
    folder = Path(folder)
    config, weights = folder / 'config.json', folder / 'model.safetensors'
    if not config.is_file() or not weights.is_file():
        raise ValueError('Il manque DINOv3 (config.json et model.safetensors de facebook/dinov3-vitl16-pretrain-'
                         'lvd1689m).')
    return config, weights


def preflight(job, config):
    from runner.media import open_image
    from runner.models.headers import header
    from runner.objects import cutout

    _, paths = _settings(job['components']['model'])
    for _, weights in paths.values():
        header(weights)
    header(job['components']['structureDecoder'])
    header(_encoder_files(job['components']['imageEncoder'])[1])
    cutter = job['components'].get('cutout')
    if cutter:
        header(cutter)
    for source in _sources(job):
        with open_image(source['path']) as image:
            if not cutter and not cutout.plain(image):
                raise ValueError(cutout.REFUSED)


def generate(job, config, progress):
    import numpy as np
    import torch

    from runner.media import manifest_path, output_place, publish, subfolder
    from runner.models.residency import RESIDENCY, open_store
    from runner.objects import glb, holes, orient, reduce, texture, thumbnail
    from runner.trellis import models as trellis_models
    from runner.trellis import submconv
    from runner.trellis2 import dinov3, models, pipeline, samplers

    if not torch.cuda.is_available():
        raise RuntimeError('TRELLIS.2 requires CUDA')
    start = time.perf_counter()
    device = torch.device('cuda')
    p = job['parameters']
    detail = p.get('detail', DEFAULT_DETAIL)
    quality = int(p.get('quality', DEFAULT_QUALITY))
    side = int(p.get('texture', DEFAULT_TEXTURE) or 0)
    target = target_faces(detail, side)
    args, paths = _settings(job['components']['model'])
    for name in SAMPLERS:
        if p.get('steps') is not None:
            args[name]['params']['steps'] = int(p['steps'])
    for name in GUIDED:
        if p.get('cfg') is not None:
            args[name]['params']['guidance_strength'] = float(p['cfg'])
    facts = dict(seconds={}, peak_gib={})

    progress(stage='cutting background')
    with Stage(torch, 'cutout', facts):
        pictures = [pipeline.preprocess_image(cut) for cut in cut_sources(job, device, facts)]

    def network(name):
        config_path, weights = paths[name]
        with open_store(str(weights)) as store:
            return models.load(config_path, store, device)

    def sampler(name):
        return samplers.FlowEulerGuidanceIntervalSampler(**args[name]['args'])

    shape_runs = 2 if quality == 1024 else 1
    total = sum(args[name]['params']['steps'] for name in SAMPLERS) + \
        (shape_runs - 1) * args['shape_slat_sampler']['params']['steps']
    done = [0]

    def step(index, steps):
        progress(stage='sampling', step=done[0] + index, total=total)

    def advance(name):
        done[0] += args[name]['params']['steps']

    torch.cuda.reset_peak_memory_stats()
    try:
        with torch.inference_mode():
            with Stage(torch, 'image', facts):
                progress(stage='reading image')
                encoder = dinov3.load(*_encoder_files(job['components']['imageEncoder']), device)
                cond = pipeline.get_cond(encoder, pictures, 512, device)
                fine_cond = pipeline.get_cond(encoder, pictures, 1024, device) if quality == 1024 else None
                del encoder
            generator = torch.Generator().manual_seed(p['seed'])
            with Stage(torch, 'structure', facts):
                progress(stage='loading structure')
                flow = network('sparse_structure_flow_model')
                z_s = pipeline.sample_sparse_structure(
                    flow, sampler('sparse_structure_sampler'), args['sparse_structure_sampler']['params'], cond,
                    generator, device, step)
                del flow
                with open_store(str(job['components']['structureDecoder'])) as store:
                    decoder = trellis_models.load(STRUCTURE_CONFIG, store, device)
                coords = pipeline.decode_structure(decoder, z_s, STRUCTURE_RESOLUTION)
                del decoder, z_s
            advance('sparse_structure_sampler')
            voxels = int(coords.shape[0])
            if not voxels:
                raise RuntimeError(NOTHING_MADE)
            with Stage(torch, 'shape', facts):
                progress(stage='loading shape')
                flow = network('shape_slat_flow_model_512')
                shape = pipeline.sample_shape(
                    flow, sampler('shape_slat_sampler'), args['shape_slat_sampler']['params'],
                    args['shape_slat_normalization'], cond, coords, generator, device, step)
                del flow, coords
                advance('shape_slat_sampler')
                resolution = 512
                if quality == 1024:
                    decoder = network('shape_slat_decoder')
                    coords, resolution = pipeline.finer_coords(decoder, shape, args['shape_slat_normalization'],
                                                               1024, MAX_TOKENS)
                    del decoder, shape
                    submconv.forget()
                    flow = network('shape_slat_flow_model_1024')
                    shape = pipeline.sample_shape(
                        flow, sampler('shape_slat_sampler'), args['shape_slat_sampler']['params'],
                        args['shape_slat_normalization'], fine_cond, coords, generator, device, step)
                    del flow, coords
                    advance('shape_slat_sampler')
            tokens = int(shape.coords.shape[0])
            with Stage(torch, 'texture', facts):
                progress(stage='loading texture')
                flow = network('tex_slat_flow_model_1024' if quality == 1024 else 'tex_slat_flow_model_512')
                colours_latent = pipeline.sample_texture(
                    flow, sampler('tex_slat_sampler'), args['tex_slat_sampler']['params'],
                    args['shape_slat_normalization'], args['tex_slat_normalization'],
                    fine_cond if quality == 1024 else cond, shape, generator, device, step)
                del flow, cond, fine_cond
            advance('tex_slat_sampler')
            submconv.forget()
            with Stage(torch, 'mesh', facts):
                progress(stage='making mesh')
                decoder = network('shape_slat_decoder')
                vertices, faces, subs = pipeline.decode_shape(decoder, shape, resolution)
                del decoder, shape
                submconv.forget()
                decoder = network('tex_slat_decoder')
                volume = pipeline.decode_texture(decoder, colours_latent, subs)
                del decoder, colours_latent, subs
                submconv.forget()
                vertices = vertices.float().cpu().numpy()
                faces = faces.long().cpu().numpy()
    finally:
        submconv.forget()
        torch.cuda.empty_cache()
    card_seconds = round(time.perf_counter() - start, 2)
    if not faces.shape[0]:
        raise RuntimeError(NOTHING_MADE)

    colour_stage = Stage(torch, 'colours', facts)
    torch.cuda.reset_peak_memory_stats()
    try:
        progress(stage='reducing faces')
        moment = time.perf_counter()
        raw_faces = int(faces.shape[0])
        # (Each quad of the dual grid turned by the axis of its edge alone: half of them looked inwards.)
        faces, turned = orient.orient(vertices, faces)
        facts['seconds']['orient'] = round(time.perf_counter() - moment, 2)
        moment = time.perf_counter()
        vertices, faces, closed = holes.fill(vertices, faces)
        facts['seconds']['holes'] = round(time.perf_counter() - moment, 2)
        to_y_up = np.array(Z_UP_TO_Y_UP, dtype=np.float32)
        back = torch.as_tensor(to_y_up.T.copy(), device=device)

        def colour_at(points, footprint):
            with torch.inference_mode():
                xyz = torch.as_tensor(np.asarray(points, np.float32), device=device) @ back
                return pipeline.attributes_at(volume, xyz)[:, :3].float().clamp(0, 1).cpu().numpy()

        vertices = vertices @ to_y_up
        # (The colours are read where the reduced mesh has its vertices, below: none are given to reduce.)
        vertices, faces, _, reduction = reduce.reduce(vertices, faces, np.zeros_like(vertices), target)
        turned_again = 0
        if reduction['grid']:
            # (0.6.580) Turned again after the reduction: merging the vertices of a cell joins faces of both sides
            # of thin places and leaves some turned against their neighbours; on their seams the smooth normals
            # cancelled out, light lines on a neck (his take of 2/12: 6 284 faces of 247 684).
            moment = time.perf_counter()
            faces, turned_again = orient.orient(vertices, faces)
            facts['seconds']['orient_again'] = round(time.perf_counter() - moment, 2)
        moment = time.perf_counter()
        colours = colour_at(vertices, 0)
        uv = image = baked = None
        if side:
            progress(stage='baking texture')
            uv, image, baked = texture.bake(vertices, faces, side, colour_at)
        facts['seconds']['colours'] = round(time.perf_counter() - moment, 2)
    finally:
        del volume
        colour_stage.record_peak()
        torch.cuda.empty_cache()
    moment = time.perf_counter()
    data = glb.encode(vertices, faces, colours, uv=uv, image=image)
    facts['seconds']['glb'] = round(time.perf_counter() - moment, 2)
    moment = time.perf_counter()
    picture = thumbnail.render(vertices, faces, colours, uv=uv, image=image)
    facts['seconds']['thumbnail'] = round(time.perf_counter() - moment, 2)

    destination, output = output_place(config, job, 'object', '.glb')
    image_path = output.with_suffix('.png')
    metadata = dict(
        job=job,
        backend='pytorch-trellis2-4b',
        quality=quality,
        resolution=resolution,
        detail=detail,
        views=len(pictures),
        texture=baked,
        steps=[args[name]['params']['steps'] for name in SAMPLERS],
        cfg=[args[name]['params']['guidance_strength'] for name in SAMPLERS],
        cutout=facts['cutout'],
        voxels=voxels,
        tokens=tokens,
        raw_faces=raw_faces,
        faces_turned=turned,
        faces_turned_again=turned_again,
        holes_closed=closed,
        faces=int(faces.shape[0]),
        vertices=int(vertices.shape[0]),
        bytes=len(data),
        seconds=round(time.perf_counter() - start, 2),
        card_seconds=card_seconds,
        steps_seconds=facts['seconds'],
        peak_vram_gib=round(facts['job_peak_gib'], 3),
        steps_peak_vram_gib=facts['peak_gib'],
        reduction=reduction,
        residency=RESIDENCY.summary(),
    )
    descriptor = dict(
        filename=output.name,
        subfolder=subfolder(config, output),
        type='output',
        faces=int(faces.shape[0]),
        vertices=int(vertices.shape[0]),
        thumbnail=image_path.name,
    )
    result = dict(jobId=job['id'], outputs=[descriptor], metadata=metadata)
    save(data, picture, destination, output, manifest_path(config, output.stem), result, publish)
    return result
