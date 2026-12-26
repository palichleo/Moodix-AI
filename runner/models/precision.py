"""What a file stores a weight as, said by the file itself, tensor by tensor: never by its name.

A weight is plain floats (32, 16 or 8 bits, scaled or not) or 8-bit integers with a scale, rotated
(ConvRot) or not. Three places say it: the type of the tensor, the tensors stored beside it
(`.weight_scale`, `.scale_weight`), and a note, either beside the weight (`.comfy_quant`) or for
the whole file in its header (`_quantization_metadata`, what other tools write). Read by every
family through its pool (runner.models.pool), and by the few loaders that have none.

What is not read is refused with its reason: computed as something else, it gave noise.
"""

import json

# The scale of a weight, under its two names: what the file stores is the weight divided by it.
SCALES = ('.weight_scale', '.scale_weight')
# What ComfyUI's older « fp8 scaled » files store besides: a factor for what the layer reads.
INPUT_SCALE = '.scale_input'
COMPANIONS = (*SCALES, INPUT_SCALE, '.comfy_quant')
# The empty tensor by which those files say what they are.
MARK = 'scaled_fp8'
INTEGERS = 'int8_tensorwise'
# The other formats these files come in, as a user meets them.
NAMES = {'asym_w4a8_int8': 'W4A8 (4 bits)', 'nvfp4': 'NVFP4 (4 bits)'}
READ = 'INT8, FP8, BF16, FP16 ou FP32'


def refused(kind, stem):
    return ValueError(
        f'Ce fichier range ses poids en {kind}, un format que ce modèle ne lit pas ici (couche {stem}) : '
        f'choisissez une version en {READ}.'
    )


def beside(key):
    """Whether a tensor of a file is no weight of the model: what one stores beside itself, or the mark of the
    file. Taken for a weight, « scaled_fp8 » had the whole file refused."""
    return key.endswith(COMPANIONS) or key.rpartition('.')[2] == MARK


def scale_fits(shape, rows):
    """Whether a scale of this shape is one for the whole weight, or one for each of its rows."""
    return list(shape) in ([], [1], [1, 1], [rows], [rows, 1])


def by_row(scale):
    """A scale as a product with its weight takes it: one value, or a column of one a row. (A plain
    list of one a row multiplied the columns instead, in silence where the matrix is square.)"""
    if scale.numel() == 1:
        return scale.reshape(())
    return scale[:, None] if scale.ndim == 1 else scale


def in_half(model, compute):
    """What `compute` gives, `model` in 16-bit floats; computed again in 32 bits when a value went past what 16
    hold (65 504), the model then left in 32: what it gave was a black picture, without an error. `compute` reads
    the precision to work in off the model each time. (A sum says it all without a copy of the picture.)"""
    import torch

    found = compute()
    if next(model.parameters()).dtype != torch.float16 or bool(torch.isfinite(found.sum(dtype=torch.float32))):
        return found
    del found
    model.float()
    return compute()


def read_file(path):
    """Every weight of a safetensors file, as `safetensors.torch.load_file` gives them, those in 8 bits
    as the bfloat16 they stand for."""
    from safetensors import safe_open

    with safe_open(str(path), framework='pt', device='cpu') as store:
        notes = Notes(store)
        return {key: notes.stored(key) for key in store.keys() if not beside(key)}


class Notes:
    """The precision of the weights of one open file. `listed`: its keys, when already listed."""

    def __init__(self, store, listed=None):
        self.store = store
        self.listed = set(store.keys()) if listed is None else listed
        self.declared = self._declared()

    def _declared(self):
        """{layer: its note} of the header of the file, {} without one."""
        metadata = getattr(self.store, 'metadata', lambda: None)() or {}
        try:
            layers = json.loads(metadata.get('_quantization_metadata') or '{}').get('layers')
        except (ValueError, AttributeError):
            return {}
        return layers if isinstance(layers, dict) else {}

    def note(self, stem):
        """What the file says of the layer `stem`, {} when it says nothing."""
        if stem + '.comfy_quant' in self.listed:
            said = json.loads(self.store.get_tensor(stem + '.comfy_quant').numpy().tobytes())
        else:
            said = self.declared.get(stem)
        return said if isinstance(said, dict) else {}

    def scale(self, stem):
        for suffix in SCALES:
            if stem + suffix in self.listed:
                return by_row(self.store.get_tensor(stem + suffix))
        return None

    def rotation(self, key, value):
        """The width of the groups `value`, the weight stored at `key`, is rotated by; 0 when it is
        not. Refuses, in the user's words, a weight this engine does not read."""
        import torch

        stem = key.removesuffix('.weight')
        note = self.note(stem)
        kind = note.get('format')
        integers = value.dtype == torch.int8
        if stem + '.weight_codebook' in self.listed:
            kind = kind or 'asym_w4a8_int8'
        if not integers and not value.is_floating_point():
            raise refused(NAMES.get(kind) or kind or str(value.dtype).removeprefix('torch.').replace('uint', 'U'), stem)
        if kind and kind != INTEGERS and not str(kind).startswith('float'):
            raise refused(NAMES.get(kind, kind), stem)
        if stem + INPUT_SCALE in self.listed:
            factor = self.store.get_tensor(stem + INPUT_SCALE).float()
            if bool((factor != 1).any()):
                raise ValueError(
                    f'Ce fichier met à l’échelle ce que lisent ses couches (échelle d’entrée de {stem}), '
                    'ce qu’Axolithe ne lit pas : choisissez une autre version de ce modèle.'
                )
        if not integers:
            return 0
        if not any(stem + suffix in self.listed for suffix in SCALES):
            raise ValueError(
                f'Ce fichier est incomplet : la couche {stem} est en INT8 sans son échelle. Téléchargez-le à nouveau.'
            )
        group = int(note.get('convrot_groupsize', 256)) if note.get('convrot') else 0
        if group and (value.ndim != 2 or value.shape[-1] % group):
            raise ValueError('Invalid ConvRot group size: ' + stem)
        return group

    def stored(self, key, device='cpu'):
        """The tensor at `key` as the file has it, where it is read, unless it is a weight in 8 bits:
        that one on `device`, as the bfloat16 it stands for. For the loaders that build their
        model whole (a VAE): taken as they are, integers gave a video of noise."""
        import torch

        value = self.store.get_tensor(key)
        if value.dtype.itemsize > 1 or not key.endswith('.weight'):
            return value
        return self.plain(key, device, torch.bfloat16)

    def kept(self, key, device):
        """The same, on `device` whatever its precision."""
        return self.stored(key, device).to(device)

    def plain(self, key, device, dtype, rows=None, part=None, work=None):
        """The weight at `key` as the plain values it stands for, in `dtype` on `device`: for what no
        kernel reads as it is stored (a table of tokens, of which `rows` are taken; a norm; a whole
        encoder). `part` is one third of a fused weight. `work` is the precision its scale is
        applied in (32-bit floats unless given, and always to turn a rotated weight back)."""
        import torch

        value = self.store.get_tensor(key)
        stem = key.removesuffix('.weight')
        matrix = key.endswith('.weight')
        group = self.rotation(key, value) if matrix else 0
        scale = self.scale(stem) if matrix else None
        if part is not None:
            if scale is not None and scale.ndim:
                scale = scale.chunk(3, dim=0)[part]
            value = value.chunk(3, dim=0)[part]
        if rows is not None:
            value = value.index_select(0, rows)
            if scale is not None and scale.ndim:
                scale = scale.index_select(0, rows)
        # (The bytes stored travel first: turned into floats on the processor, they were twice the copy.)
        value = value.to(device)
        if scale is None:
            return value.to(dtype)
        work = torch.float32 if group or work is None else work
        scale = scale.to(device).to(work)
        value = value.to(work) * scale.reshape(scale.shape + (1,) * (value.ndim - scale.ndim) if scale.ndim else ())
        if group:
            from runner.convert import rotate

            value = rotate(value, group)
        return value.to(dtype)
