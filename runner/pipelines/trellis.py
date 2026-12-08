"""TRELLIS-image-large (Microsoft, MIT; DINOv2 of Meta, Apache-2.0): one image of an object → the object in 3D, a
GLB coloured by vertex, with its picture (0.6.526, lot 1: the engine only, the application does not offer it yet;
runner/families/trellis.json says why).

The background is cut first (runner/objects/cutout.py): a plain one without a model; any other, since 0.6.573, by
BiRefNet (the component « cutout »), on the card before the networks of TRELLIS and let go before them. Without that
component such an image is refused with the reason. Then the steps of TRELLIS (runner/trellis), each network loaded
on the card for its step and let go after
it (5.4 GB of weights for 12 GB): DINOv2 reads the image; the flow of the sparse structure samples its latent
(25 steps) and its decoder gives the occupied voxels of 64³; the flow of the structured latent samples 8 values on
each voxel (25 steps); the mesh decoder subdivides them to 256³ and FlexiCubes extracts the mesh (0.7 to 1.3
million faces). The faces are then reduced to the fineness asked (runner/objects/reduce.py), the GLB is written
(runner/objects/glb.py) with a picture of the object seen from three quarters (runner/objects/thumbnail.py).

(0.6.575) Up to four images of the same object (other views: from the side, from behind), each cut and read by
DINOv2; at every step of both samplings the predictions made with each are averaged (runner/trellis/samplers.py).
The fineness « max » keeps the mesh as FlexiCubes gives it, without reducing it.

(0.6.576) The colours: the decoder of Gaussians of TRELLIS (the component « textureDecoder ») reads the latent too,
and the colour of the object is read in its Gaussians (runner/trellis/gaussians.py), far finer than that of the mesh
decoder: at each vertex, or, with « texture » (2048 or 4096), at each texel of a texture (runner/objects/texture.py).
« steps » and « cfg » are those of both samplings (25 and 5 in pipeline.json).

The prototype of 30/11 (F:\\Programmation\\essai-3d, the code of TRELLIS as it is with spconv and xformers
replaced) gave on a 4070 SUPER: 11 to 20 s on the card, a peak of 3.4 to 6.9 GB, 250 000 faces in 6.3 MB.
"""

import json
from pathlib import Path
import time

# The fineness of the object: the number of faces it keeps (runner/objects/reduce.py).
DEFAULT_DETAIL = 'normal'
# The files of TRELLIS-image-large it reads (pipeline.json names the networks; the two of Gaussians and radiance
# fields are not used: a mesh only).
NETWORKS = dict(
    sparse_structure_flow_model='structure flow',
    sparse_structure_decoder='structure decoder',
    slat_flow_model='latent flow',
    slat_decoder_mesh='mesh decoder',
)
STEPS = ('sparse_structure_sampler', 'slat_sampler')
# (0.6.576) The configuration of the decoder of Gaussians, as TRELLIS-image-large publishes it beside its weights:
# shipped here, the weights being a file of their own (the component « textureDecoder »).
GAUSSIAN_CONFIG = Path(__file__).resolve().parents[1] / 'trellis' / 'slat_dec_gs_swin8_B_64l8gs32_fp16.json'
# The side of the texture when none is said: 0, the colours on the vertices.
DEFAULT_TEXTURE = 0
# glTF has y up; TRELLIS makes its objects with z up.
Z_UP_TO_Y_UP = ((1, 0, 0), (0, 0, -1), (0, 1, 0))
# (0.6.558, relecture B8) Said under the screen of the Studio when TRELLIS draws nothing from the image (no voxel,
# no surface): in French and short, where an English sentence was said before.
NOTHING_MADE = 'Cette image n’a donné aucun objet : essayez-en une autre.'


def _sources(job):
    """The images of the object, in their order (the first, then the other views)."""
    return [item for item in job['references'] if item['role'] == 'source_image']


def check(job, family):
    if not any(item['role'] == 'source_image' for item in job['references']):
        raise ValueError('TRELLIS needs one image of the object')


def _settings(folder):
    """The arguments of pipeline.json, and the paths of the networks used (config, weights), checked."""
    folder = Path(folder)
    try:
        args = json.loads((folder / 'pipeline.json').read_text(encoding='utf-8'))['args']
        paths = {}
        for name in NETWORKS:
            base = folder / args['models'][name]
            paths[name] = (base.with_name(base.name + '.json'), base.with_name(base.name + '.safetensors'))
        for name in STEPS:
            if args[name]['name'] != 'FlowEulerGuidanceIntervalSampler':
                raise ValueError(name)
        if any(len(args['slat_normalization'][key]) != 8 for key in ('mean', 'std')):
            raise ValueError('slat_normalization')
    except (OSError, ValueError, KeyError, TypeError) as error:
        raise ValueError('Ce dossier n’est pas celui de TRELLIS-image-large (microsoft/TRELLIS-image-large).') \
            from error
    for config, weights in paths.values():
        if not config.is_file() or not weights.is_file():
            raise ValueError('Il manque un fichier de TRELLIS-image-large : ' + weights.name)
    return args, paths


def preflight(job, config):
    from runner.media import open_image
    from runner.models.headers import header
    from runner.objects import cutout

    _, paths = _settings(job['components']['model'])
    for _, weights in paths.values():
        header(weights)
    if not Path(job['components']['imageEncoder']).is_file():
        raise ValueError('Il manque DINOv2 (dinov2_vitl14_reg4_pretrain.pth).')
    if job['components'].get('textureDecoder'):
        header(job['components']['textureDecoder'])
    cutter = job['components'].get('cutout')
    if cutter:
        header(cutter)
    for source in _sources(job):
        with open_image(source['path']) as image:
            if not cutter and not cutout.plain(image):
                raise ValueError(cutout.REFUSED)


class Stage:
    """A step on the card: its time, the most memory PyTorch held through it, the networks it loaded."""

    def __init__(self, torch, name, facts):
        self.torch, self.name, self.facts = torch, name, facts

    def __enter__(self):
        self.torch.cuda.synchronize()
        self.torch.cuda.reset_peak_memory_stats()
        self.start = time.perf_counter()
        return self

    def __exit__(self, *exc):
        self.torch.cuda.synchronize()
        self.facts['seconds'][self.name] = round(time.perf_counter() - self.start, 2)
        self.record_peak()
        self.torch.cuda.empty_cache()

    def record_peak(self):
        peak = self.torch.cuda.max_memory_allocated() / 1024**3
        self.facts['peak_gib'][self.name] = round(peak, 2)
        self.facts['job_peak_gib'] = max(self.facts.get('job_peak_gib', 0), peak)


def cut_sources(job, device, facts):
    """The images of the object (job['references'], role source_image) with their background cut, as RGBA images,
    in their order; what cut each one in facts['cutout'], the time in facts['seconds']['cutout']. (0.6.577) Shared
    by TRELLIS and TRELLIS.2 (runner/pipelines/trellis2.py)."""
    import torch

    from runner.media import open_image
    from runner.objects import cutout

    moment = time.perf_counter()
    cuts, cutter, facts['cutout'] = [], None, []
    try:
        for source in _sources(job):
            with open_image(source['path']) as image:
                cut = cutout.cut(image)
                facts['cutout'].append('plain')
                if cut is None:
                    # (0.6.573) Not a plain background: cut by BiRefNet, which leaves the card before TRELLIS takes
                    # it. (0.6.575) Loaded once for all the views that need it.
                    if not job['components'].get('cutout'):
                        raise ValueError(cutout.REFUSED)
                    if cutter is None:
                        from runner.models import birefnet

                        cutter = birefnet.load(job['components']['cutout'], device)
                    cut = cutout.cut_with(cutter, image)
                    facts['cutout'][-1] = 'birefnet'
            cuts.append(cut)
    finally:
        del cutter
        torch.cuda.empty_cache()
    facts['seconds']['cutout'] = round(time.perf_counter() - moment, 2)
    return cuts


def generate(job, config, progress):
    import numpy as np
    import torch

    from runner.media import manifest_path, output_place, publish, subfolder
    from runner.models.residency import RESIDENCY, open_store
    from runner.objects import glb, reduce, texture, thumbnail
    from runner.trellis import dinov2, gaussians, models, pipeline, samplers, submconv

    if not torch.cuda.is_available():
        raise RuntimeError('TRELLIS requires CUDA')
    start = time.perf_counter()
    device = torch.device('cuda')
    p = job['parameters']
    detail = p.get('detail', DEFAULT_DETAIL)
    target = reduce.DETAILS[detail]
    args, paths = _settings(job['components']['model'])
    # (0.6.576) The steps and the guidance chosen, for both samplings.
    for name in STEPS:
        if p.get('steps') is not None:
            args[name]['params']['steps'] = int(p['steps'])
        if p.get('cfg') is not None:
            args[name]['params']['cfg_strength'] = float(p['cfg'])
    decoder_of_colours = job['components'].get('textureDecoder')
    side = int(p.get('texture', DEFAULT_TEXTURE) or 0) if decoder_of_colours else 0
    facts = dict(seconds={}, peak_gib={})

    progress(stage='cutting background')
    with Stage(torch, 'cutout', facts):
        pictures = [pipeline.preprocess_image(cut) for cut in cut_sources(job, device, facts)]

    def network(name):
        config_path, weights = paths[name]
        with open_store(str(weights)) as store:
            return models.load(config_path, store, device)

    total = sum(args[name]['params']['steps'] for name in STEPS)
    done = [0]

    def step(index, steps):
        progress(stage='sampling', step=done[0] + index, total=total)

    torch.cuda.reset_peak_memory_stats()
    try:
        with torch.inference_mode():
            with Stage(torch, 'image', facts):
                progress(stage='reading image')
                encoder = dinov2.load(job['components']['imageEncoder'], device)
                cond = pipeline.get_cond(encoder, pictures, device)
                del encoder
            # (torch.manual_seed(seed) then the default generator in TRELLIS: the same numbers from this one)
            generator = torch.Generator().manual_seed(p['seed'])
            with Stage(torch, 'structure', facts):
                progress(stage='loading structure')
                flow = network('sparse_structure_flow_model')
                sampler = samplers.FlowEulerGuidanceIntervalSampler(**args['sparse_structure_sampler']['args'])
                z_s = pipeline.sample_sparse_structure(flow, sampler, args['sparse_structure_sampler']['params'],
                                                       cond, generator, device, step)
                del flow
                decoder = network('sparse_structure_decoder')
                coords = pipeline.decode_structure(decoder, z_s)
                del decoder, z_s
            done[0] += args['sparse_structure_sampler']['params']['steps']
            voxels = int(coords.shape[0])
            if not voxels:
                raise RuntimeError(NOTHING_MADE)
            with Stage(torch, 'latent', facts):
                progress(stage='loading latent')
                flow = network('slat_flow_model')
                sampler = samplers.FlowEulerGuidanceIntervalSampler(**args['slat_sampler']['args'])
                slat = pipeline.sample_slat(flow, sampler, args['slat_sampler']['params'],
                                            args['slat_normalization'], cond, coords, generator, device, step)
                del flow, cond, coords
            submconv.forget()
            splats = None
            if decoder_of_colours:
                with Stage(torch, 'gaussians', facts):
                    progress(stage='reading colours')
                    with open_store(str(decoder_of_colours)) as store:
                        decoder = models.load(GAUSSIAN_CONFIG, store, device)
                    splats = gaussians.from_output(decoder, decoder(slat))
                    del decoder
                    submconv.forget()
            with Stage(torch, 'mesh', facts):
                progress(stage='making mesh')
                decoder = network('slat_decoder_mesh')
                cubes = decoder.features(slat)
                del slat
                extractor = decoder.mesh_extractor
                del decoder
                submconv.forget()
                torch.cuda.empty_cache()
                mesh = extractor(cubes[0])
                del cubes
                vertices = mesh.vertices.float().cpu().numpy()
                faces = mesh.faces.cpu().numpy()
                colours = mesh.vertex_attrs[:, :3].float().clamp(0, 1).cpu().numpy()
                del mesh
    finally:
        submconv.forget()
        torch.cuda.empty_cache()
    card_seconds = round(time.perf_counter() - start, 2)
    if not faces.shape[0]:
        raise RuntimeError(NOTHING_MADE)
    vertices = vertices @ np.array(Z_UP_TO_Y_UP, dtype=np.float32)

    progress(stage='reducing faces')
    raw_faces = int(faces.shape[0])
    vertices, faces, colours, reduction = reduce.reduce(vertices, faces, colours, target)
    uv = image = baked = None
    if splats is not None:
        # (0.6.576) The colours read in the Gaussians, where they are made (z up): at the vertices left, and at the
        # texels of the texture asked.
        colour_stage = Stage(torch, 'colours', facts)
        torch.cuda.reset_peak_memory_stats()
        moment = time.perf_counter()
        back = torch.as_tensor(np.array(Z_UP_TO_Y_UP, dtype=np.float32).T.copy(), device=device)

        def colour_at(points, footprint):
            with torch.inference_mode():
                return gaussians.colours_at(splats, torch.as_tensor(points, device=device) @ back,
                                            footprint).cpu().numpy()

        try:
            edge = float(np.linalg.norm(vertices[faces[:, 1]] - vertices[faces[:, 0]], axis=1).mean())
            colours = colour_at(vertices, edge / 2)
            if side:
                progress(stage='baking texture')
                uv, image, baked = texture.bake(vertices, faces, side, colour_at)
        finally:
            del splats
            colour_stage.record_peak()
            torch.cuda.empty_cache()
        facts['seconds']['colours'] = round(time.perf_counter() - moment, 2)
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
        backend='pytorch-trellis-image-large',
        detail=detail,
        views=len(pictures),
        colours='gaussians' if decoder_of_colours else 'mesh',
        texture=baked,
        steps=[args[name]['params']['steps'] for name in STEPS],
        cfg=[args[name]['params']['cfg_strength'] for name in STEPS],
        cutout=facts['cutout'],
        voxels=voxels,
        raw_faces=raw_faces,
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


def save(data, picture, destination, output, manifest, result, publish):
    """The GLB, its picture beside it and its sheet put in place (runner/media.py publish). (0.6.555) Failed at any
    point, nothing of the take stays without its sheet: a GLB or a picture kept alone was a take the application
    did not list, taking room nobody could see (relecture du 1/12, point 10)."""
    image_path = output.with_suffix('.png')
    temporary = destination / (output.name + '.tmp')
    temporary_image = destination / (image_path.name + '.tmp')
    try:
        temporary.write_bytes(data)
        picture.save(temporary_image, format='PNG')
        temporary_image.replace(image_path)
        publish(temporary, output, manifest, result)
    except BaseException:
        temporary.unlink(missing_ok=True)
        temporary_image.unlink(missing_ok=True)
        if not (manifest.exists() and output.exists()):
            output.unlink(missing_ok=True)
            image_path.unlink(missing_ok=True)
            manifest.unlink(missing_ok=True)
        raise
