"""Bounded safetensors inspection without loading checkpoint data or using CUDA."""

import json
import math
from pathlib import Path
import struct

from runner.said import about

DTYPES = {
    'BOOL': 1,
    'U8': 1,
    'I8': 1,
    'F8_E4M3': 1,
    'F8_E5M2': 1,
    'I16': 2,
    'U16': 2,
    'BF16': 2,
    'F16': 2,
    'I32': 4,
    'U32': 4,
    'F32': 4,
    'I64': 8,
    'U64': 8,
    'F64': 8,
}


# The longest header a safetensors file begins with here: beyond, its first bytes are those of another kind of file.
MAX_HEADER = 64 * 1024**2


def header_size(prefix):
    """The length of its header a safetensors file says in its first 8 bytes, or a refusal. (0.6.370) Read
    without a bound where the files are loaded and converted, the first bytes of a GGUF said 13 GiB and those of
    a ZIP (a « .ckpt ») 80: the whole file was read before being refused, as text that is not JSON."""
    if len(prefix) != 8:
        raise ValueError('Truncated safetensors header')
    size = struct.unpack('<Q', prefix)[0]
    if not 2 <= size <= MAX_HEADER:
        raise ValueError('Invalid safetensors header size')
    return size


def cut(path, due, held):
    """The refusal of a file that ends before what its header says: a download stopped, a disk full."""
    said = lambda size: f'{size / 1024**3:.2f}'.replace('.', ',')  # noqa: E731
    return ValueError(
        f'Le fichier {Path(path).name} est coupé : il fait {said(held)} Go au lieu de {said(due)}. '
        'Téléchargez-le à nouveau.'
    )


_WHOLE = {}


def whole(path):
    """Refuses a safetensors file cut short, from its header and its size alone (each file once, as long as it
    does not change). Read by its loader, it was refused in English, or named a tensor that is not at fault;
    asked before a creation, of every file it reads. Any other fault is left for the loader to say."""
    path = Path(path)
    stat = path.stat()
    stamp = (stat.st_size, stat.st_mtime_ns)
    if _WHOLE.get(str(path)) == stamp:
        return
    with path.open('rb') as source:
        prefix = source.read(8)
        size = struct.unpack('<Q', prefix)[0] if len(prefix) == 8 else 0
        if not 2 <= size <= MAX_HEADER:
            return
        raw = source.read(size)
    if len(raw) < size:
        if raw[:1] == b'{':
            raise cut(path, 8 + size, stat.st_size)
        return
    try:
        value = json.loads(raw)
        due = 8 + size + max(entry['data_offsets'][1] for key, entry in value.items() if key != '__metadata__')
    except (ValueError, TypeError, KeyError, IndexError, AttributeError):
        return
    if type(due) is int and due > stat.st_size:
        raise cut(path, due, stat.st_size)
    _WHOLE[str(path)] = stamp


def unique_object(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise ValueError('Duplicate JSON field: ' + key)
        result[key] = value
    return result


def header(path):
    with about(path):
        return _header(path)


def _header(path):
    path = Path(path)
    file_size = path.stat().st_size
    with path.open('rb') as source:
        size = header_size(source.read(8))
        if size > file_size - 8:
            raise ValueError('Invalid safetensors header size')
        value = json.loads(source.read(size), object_pairs_hook=unique_object)
    if not isinstance(value, dict):
        raise ValueError('Invalid safetensors header')
    metadata = value.get('__metadata__', {})
    if not isinstance(metadata, dict) or any(not isinstance(item, str) for item in metadata.values()):
        raise ValueError('Invalid safetensors metadata')
    entries = {key: entry for key, entry in value.items() if key != '__metadata__'}
    if not entries:
        raise ValueError('Empty safetensors checkpoint')
    for key, entry in entries.items():
        if not isinstance(entry, dict) or set(entry) != {'dtype', 'shape', 'data_offsets'}:
            raise ValueError('Invalid tensor header: ' + key)
        shape = entry['shape']
        offsets = entry['data_offsets']
        dtype = entry['dtype']
        if (
            dtype not in DTYPES
            or not isinstance(shape, list)
            or len(shape) > 8
            or any(type(n) is not int or n < 0 for n in shape)
        ):
            raise ValueError('Invalid tensor dimensions/type: ' + key)
        if not isinstance(offsets, list) or len(offsets) != 2 or any(type(n) is not int for n in offsets):
            raise ValueError('Invalid tensor offsets')
    cursor = 0
    # (0.6.369) By where each begins, then ends, as the mapping sorts them (residency.Mapped): by its beginning
    # alone, an empty tensor (the mark « scaled_fp8 » of a file) listed after the one that begins where it does
    # was refused, « Invalid tensor data offsets ». A file whose names are sorted by another tool lists it so.
    for key, entry in sorted(entries.items(), key=lambda item: item[1]['data_offsets']):
        shape = entry['shape']
        offsets = entry['data_offsets']
        dtype = entry['dtype']
        begin, end = offsets
        if begin != cursor or end - begin != math.prod(shape) * DTYPES[dtype] or end > file_size - 8 - size:
            raise ValueError('Invalid tensor data offsets: ' + key)
        cursor = end
    if cursor != file_size - 8 - size:
        raise ValueError('Unexpected safetensors trailing data')
    return value
