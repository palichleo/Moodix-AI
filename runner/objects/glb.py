"""A mesh coloured by vertex as a GLB file (glTF 2.0, binary), and read back (written for Moodix, 30/11/2026).

One mesh of triangles: POSITION and NORMAL (32-bit floats), COLOR_0 (RGBA, bytes normalised), indices of 32 bits.
What any viewer of 3D (a page, Windows, Blender, game engines) opens without a texture. Y is up, as glTF says.
"""

import json
import struct

import numpy as np

from runner.objects.reduce import normals

MAGIC, JSON_CHUNK, BIN_CHUNK = 0x46546C67, 0x4E4F534A, 0x004E4942
ARRAY_BUFFER, ELEMENT_ARRAY_BUFFER = 34962, 34963
FLOAT, UNSIGNED_BYTE, UNSIGNED_INT = 5126, 5121, 5125


def encode(v, f, c):
    """The bytes of the GLB of vertices [N, 3], faces [M, 3] and colours [N, 3] in 0..1."""
    v = np.ascontiguousarray(v, np.float32)
    f = np.ascontiguousarray(f, np.uint32)
    if v.ndim != 2 or v.shape[1] != 3 or f.ndim != 2 or f.shape[1] != 3 or not v.shape[0] or not f.shape[0]:
        raise ValueError('A GLB needs vertices and faces')
    if int(f.max()) >= v.shape[0]:
        raise ValueError('A face names a vertex that is not there')
    n = normals(v, f)
    colour = np.concatenate([np.clip(np.asarray(c, np.float64) * 255 + 0.5, 0, 255),
                             np.full((v.shape[0], 1), 255)], 1)
    colour = np.ascontiguousarray(colour.astype(np.uint8))
    pieces, views = [], []
    offset = 0
    for data, target in ((v, ARRAY_BUFFER), (n, ARRAY_BUFFER), (colour, ARRAY_BUFFER),
                         (f.reshape(-1), ELEMENT_ARRAY_BUFFER)):
        b = data.tobytes()
        views.append(dict(buffer=0, byteOffset=offset, byteLength=len(b), target=target))
        pieces.append(b + b'\0' * ((-len(b)) % 4))
        offset += len(pieces[-1])
    accessors = [
        dict(bufferView=0, componentType=FLOAT, count=int(v.shape[0]), type='VEC3',
             min=[float(x) for x in v.min(0)], max=[float(x) for x in v.max(0)]),
        dict(bufferView=1, componentType=FLOAT, count=int(v.shape[0]), type='VEC3'),
        dict(bufferView=2, componentType=UNSIGNED_BYTE, normalized=True, count=int(v.shape[0]), type='VEC4'),
        dict(bufferView=3, componentType=UNSIGNED_INT, count=int(f.size), type='SCALAR'),
    ]
    gltf = dict(
        asset=dict(version='2.0', generator='Moodix'),
        scene=0, scenes=[dict(nodes=[0])], nodes=[dict(mesh=0)],
        meshes=[dict(primitives=[dict(attributes=dict(POSITION=0, NORMAL=1, COLOR_0=2), indices=3, mode=4)])],
        buffers=[dict(byteLength=offset)], bufferViews=views, accessors=accessors,
    )
    text = json.dumps(gltf, separators=(',', ':')).encode()
    text += b' ' * ((-len(text)) % 4)
    binary = b''.join(pieces)
    total = 12 + 8 + len(text) + 8 + len(binary)
    return b''.join([struct.pack('<III', MAGIC, 2, total), struct.pack('<II', len(text), JSON_CHUNK), text,
                     struct.pack('<II', len(binary), BIN_CHUNK), binary])


def read(data):
    """The (vertices, faces, colours 0..1, normals) of a GLB written by `encode` (bytes), checked on the way."""
    magic, version, total = struct.unpack_from('<III', data, 0)
    if magic != MAGIC or version != 2 or total != len(data):
        raise ValueError('Not a GLB 2.0 file')
    length, kind = struct.unpack_from('<II', data, 12)
    if kind != JSON_CHUNK:
        raise ValueError('The first chunk of a GLB is its JSON')
    gltf = json.loads(data[20:20 + length])
    at = 20 + length
    blength, bkind = struct.unpack_from('<II', data, at)
    if bkind != BIN_CHUNK:
        raise ValueError('The second chunk of this GLB is not binary')
    binary = data[at + 8:at + 8 + blength]
    types = {FLOAT: np.float32, UNSIGNED_BYTE: np.uint8, UNSIGNED_INT: np.uint32}
    widths = dict(SCALAR=1, VEC3=3, VEC4=4)

    def accessor(index):
        a = gltf['accessors'][index]
        view = gltf['bufferViews'][a['bufferView']]
        values = np.frombuffer(binary, types[a['componentType']], a['count'] * widths[a['type']], view['byteOffset'])
        return values.reshape(a['count'], widths[a['type']]) if widths[a['type']] > 1 else values

    primitive = gltf['meshes'][0]['primitives'][0]
    v = accessor(primitive['attributes']['POSITION'])
    n = accessor(primitive['attributes']['NORMAL'])
    c = accessor(primitive['attributes']['COLOR_0'])[:, :3].astype(np.float32) / 255
    f = accessor(primitive['indices']).reshape(-1, 3)
    return v, f, c, n
