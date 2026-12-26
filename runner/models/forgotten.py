"""The weights a file holds and that no model made of it read: said in the journal of the generations.

LTX 2.5 ran six weeks without the twelve weights that set how it reads its prompt (found on 23/12): they
were in the file, the model was built without them, and nothing said so. A loader that builds its model
first, then looks its weights up in the file, sees what the file lacks, never what it has too much of.

A model made of a file says so (`built`), what is read of the file is noted as it is read (Store, in
runner.models.residency), and the end of the generation compares the two (`found`, in runner.engine). What
is left on purpose is listed here with its reason, a line each (LEFT): anything else is written down.

A loader that refuses a file with one weight too many (Wan 2.2, SCAIL-2, Qwen-Image-Edit, the VAEs, TRELLIS:
`strict=True`, or its own words) has nothing to say here.
"""

import re
from pathlib import Path

TEXT_ALONE = 'the prompt is read without a picture: the vision (or the hearing) of the text encoder is not used'
COMPUTED = 'a table computed again from the sizes of the model'

# {what the file is: ((names, reason), …)}. A name matches when the pattern is found in it.
LEFT = {
    'ltx25 model': (
        (r'(^|\.)(video|audio)_embeddings_connector\.', 'read when the prompt is new, not when its reading was kept'),
    ),
    'ltx25 text encoder': (
        (r'^(vision_model|multi_modal_projector|audio_projector)\.', TEXT_ALONE),
        (r'^text_embedding_projection\.', 'read with the connectors of the model'),
        (r'^hf_asset__', 'files that came with the encoder, not weights'),
    ),
    'ltx25 video VAE': (
        (r'^encoder\.', 'read when a video starts from a picture or goes on from another'),
        (r'^decoder\.type_emb$', 'read by no published code (nor ComfyUI)'),
    ),
    'ltx25 audio VAE': ((r'^audio_vae\.encoder\.', 'read when a sound is given'),),
    'krea2 model': (),
    'krea2 text encoder': ((r'^model\.visual\.', TEXT_ALONE),),
    'minimax_h3 model': (
        (r'^rope\.', COMPUTED),
        (r'\.to_gate_compress\.', 'read by the sparse attention only'),
    ),
    'minimax_h3 text encoder': (),
    'minimax_h3 video VAE': (
        (r'^latents_(mean|std)$', 'read in the notes of the file'),
        (r'^decoder\.mask_token$', 'what hid parts of a picture while it was trained'),
    ),
    'minimax_h3 audio VAE': ((r'^latents_(mean|std)$', 'read in the notes of the file'),),
    'moss_image model': (
        (r'(^|\.)rope\.bands$', COMPUTED),
        (r'\.comfy_attention\.config$', 'a note of each block, the same for all: the first is read'),
    ),
    'moss_image text encoder': (
        (r'^model\.visual\.', TEXT_ALONE),
        (r'^mtp\.', 'what guesses words ahead of time when it writes: the prompt is only read'),
        (r'^lm_head\.', 'what writes words: the prompt is only read'),
    ),
    'moss_sfx model': (),
    'qwen_image text encoder': ((r'^lm_head\.', 'what writes words: the prompt is only read'),),
    'wan text encoder': (),
    'wan image encoder': (
        (r'^visual_projection\.', 'what compares a picture with a text: the model reads the layers before it'),
        (r'\.position_ids$', COMPUTED),
    ),
    'seedvr2 model': (
        (r'\.rope\.freqs$', COMPUTED),
        (r'^(positive|negative)_conditioning$', 'the fixed text is kept with Axolithe (seedvr2_positive.bf16)'),
    ),
}

# The names read of each file, and the files a model was made of, since the engine started.
_read, _built, _said = {}, {}, set()


def _file(path):
    """One version of a file: another put in its place is another file."""
    path = Path(path)
    try:
        stat = path.stat()
    except OSError:
        return str(path), 0, 0
    return str(path), stat.st_size, stat.st_mtime_ns


def reading(path):
    """The set where what is read of this file is noted."""
    return _read.setdefault(_file(path), set())


def built(kind, path, keys=None, read=()):
    """A model was made of the file: `kind` says which (LEFT). `keys` is the part of the file it should have
    read (all of it unless given); `read` is for a file that is not read through a Store."""
    if kind not in LEFT:
        raise KeyError(kind)
    file = _file(path)
    _read.setdefault(file, set()).update(read)
    _built[file] = kind, None if keys is None else tuple(keys)


def unread(kind, keys, read):
    """What of `keys` was not read and is not left on purpose. What a weight stores beside itself (its scale,
    its note) goes with it."""
    from runner.models.precision import COMPANIONS, MARK

    left = [re.compile(pattern) for pattern, _reason in LEFT[kind]]
    found = []
    for key in keys:
        if key in read or key == '__metadata__' or key.rpartition('.')[2] == MARK:
            continue
        beside = next((suffix for suffix in COMPANIONS if key.endswith(suffix)), None)
        if beside and key.removesuffix(beside) + '.weight' in read:
            continue
        if not any(pattern.search(key) for pattern in left):
            found.append(key)
    return found


def grouped(names):
    """These names in few words: those that differ by a number alone are said once, with how many they are."""
    count = {}
    for name in names:
        short = re.sub(r'(?<![^.])\d+(?![^.])', '*', name)
        count.setdefault(short, []).append(name)
    return [held[0] if len(held) == 1 else f'{short} ({len(held)})' for short, held in count.items()]


def found():
    """What to write of the files a model was made of, each file once: [dict(model, file, count, names)]."""
    from runner.models.headers import header

    result = []
    for file, (kind, keys) in _built.items():
        if file in _said:
            continue
        _said.add(file)
        if keys is None:
            try:
                keys = tuple(header(file[0]))
            except (OSError, ValueError):
                # Moved or deleted since it was read: a note never stops a creation.
                continue
        names = unread(kind, keys, _read.get(file, ()))
        if names:
            result.append(dict(model=kind, file=Path(file[0]).name, count=len(names), names=grouped(names)[:40]))
    return result
