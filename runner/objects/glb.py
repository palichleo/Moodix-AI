"""A mesh coloured by vertex as a GLB file (glTF 2.0, binary), and read back (written for Axolithe, 30/11/2026).

One mesh of triangles: POSITION and NORMAL (32-bit floats), COLOR_0 (RGBA, bytes normalised), indices of 32 bits.
What any viewer of 3D (a page, Windows, Blender, game engines) opens without a texture. Y is up, as glTF says.

(0.6.576) Or with a texture (runner/objects/texture.py): each corner of a triangle its own vertex (a triangle has its
own place in the texture), POSITION, NORMAL (the smooth normals of the mesh), TEXCOORD_0 (16 bits normalised), and
the image in JPEG as the base colour of a material that neither shines nor reflects.
"""

import json
import struct

import numpy as np

from runner.objects.reduce import normals

MAGIC, JSON_CHUNK, BIN_CHUNK = 0x46546C67, 0x4E4F534A, 0x004E4942
ARRAY_BUFFER, ELEMENT_ARRAY_BUFFER = 34962, 34963
FLOAT, UNSIGNED_BYTE, UNSIGNED_SHORT, UNSIGNED_INT = 5126, 5121, 5123, 5125
LINEAR, CLAMP_TO_EDGE = 9729, 33071
# The quality of the JPEG of a texture.
JPEG_QUALITY = 90


def encode(v, f, c, uv=None, image=None):
    """The bytes of the GLB of vertices [N, 3], faces [M, 3] and colours [N, 3] in 0..1; or, with `uv` [M, 3, 2] and
    `image` (uint8 [H, W, 3]), of the mesh with that texture (`c` is then not read)."""
    v = np.ascontiguousarray(v, np.float32)
    f = np.ascontiguousarray(f, np.uint32)
    if v.ndim != 2 or v.shape[1] != 3 or f.ndim != 2 or f.shape[1] != 3 or not v.shape[0] or not f.shape[0]:
        raise ValueError('A GLB needs vertices and faces')
    if int(f.max()) >= v.shape[0]:
        raise ValueError('A face names a vertex that is not there')
    n = normals(v, f)
    textured = uv is not None
    if textured:
        uv = np.asarray(uv, np.float64)
        if uv.shape != (f.shape[0], 3, 2) or image is None:
            raise ValueError('A texture needs a place for each corner and its image')
        n = np.ascontiguousarray(n[f.reshape(-1)])
        v = np.ascontiguousarray(v[f.reshape(-1)])
        f = np.arange(v.shape[0], dtype=np.uint32).reshape(-1, 3)
        third = np.ascontiguousarray(np.clip(uv.reshape(-1, 2) * 65535 + 0.5, 0, 65535).astype(np.uint16))
        third_type = (UNSIGNED_SHORT, 'VEC2')
    else:
        colour = np.concatenate([np.clip(np.asarray(c, np.float64) * 255 + 0.5, 0, 255),
                                 np.full((v.shape[0], 1), 255)], 1)
        third = np.ascontiguousarray(colour.astype(np.uint8))
        third_type = (UNSIGNED_BYTE, 'VEC4')
    pieces, views = [], []
    offset = 0
    chunks = [(v, ARRAY_BUFFER), (n, ARRAY_BUFFER), (third, ARRAY_BUFFER), (f.reshape(-1), ELEMENT_ARRAY_BUFFER)]
    if textured:
        chunks.append((np.frombuffer(_jpeg(image), np.uint8), None))
    for data, target in chunks:
        b = data.tobytes()
        views.append(dict(buffer=0, byteOffset=offset, byteLength=len(b), **({'target': target} if target else {})))
        pieces.append(b + b'\0' * ((-len(b)) % 4))
        offset += len(pieces[-1])
    accessors = [
        dict(bufferView=0, componentType=FLOAT, count=int(v.shape[0]), type='VEC3',
             min=[float(x) for x in v.min(0)], max=[float(x) for x in v.max(0)]),
        dict(bufferView=1, componentType=FLOAT, count=int(v.shape[0]), type='VEC3'),
        dict(bufferView=2, componentType=third_type[0], normalized=True, count=int(v.shape[0]), type=third_type[1]),
        dict(bufferView=3, componentType=UNSIGNED_INT, count=int(f.size), type='SCALAR'),
    ]
    third_name = 'TEXCOORD_0' if textured else 'COLOR_0'
    primitive = dict(attributes={'POSITION': 0, 'NORMAL': 1, third_name: 2}, indices=3, mode=4)
    gltf = dict(
        asset=dict(version='2.0', generator='Axolithe'),
        scene=0, scenes=[dict(nodes=[0])], nodes=[dict(mesh=0)],
        meshes=[dict(primitives=[primitive])],
        buffers=[dict(byteLength=offset)], bufferViews=views, accessors=accessors,
    )
    if textured:
        primitive['material'] = 0
        gltf.update(
            materials=[dict(pbrMetallicRoughness=dict(baseColorTexture=dict(index=0), metallicFactor=0.0,
                                                      roughnessFactor=1.0))],
            textures=[dict(source=0, sampler=0)],
            # (0.6.578) Read in the image itself, never in its smaller versions: they mix the cell of a triangle
            # with the cells beside it (runner/objects/texture.py), colours of other places of the object.
            samplers=[dict(magFilter=LINEAR, minFilter=LINEAR, wrapS=CLAMP_TO_EDGE, wrapT=CLAMP_TO_EDGE)],
            images=[dict(bufferView=4, mimeType='image/jpeg')],
        )
    text = json.dumps(gltf, separators=(',', ':')).encode()
    text += b' ' * ((-len(text)) % 4)
    binary = b''.join(pieces)
    total = 12 + 8 + len(text) + 8 + len(binary)
    return b''.join([struct.pack('<III', MAGIC, 2, total), struct.pack('<II', len(text), JSON_CHUNK), text,
                     struct.pack('<II', len(binary), BIN_CHUNK), binary])


def _jpeg(image):
    import io

    from PIL import Image

    out = io.BytesIO()
    Image.fromarray(np.asarray(image, np.uint8), 'RGB').save(out, format='JPEG', quality=JPEG_QUALITY,
                                                             subsampling=0)
    return out.getvalue()


def read(data):
    """The (vertices, faces, colours 0..1, normals) of a GLB written by `encode` (bytes), checked on the way. With a
    texture, the colours are those of the image at each corner (its own vertex)."""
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
    types = {FLOAT: np.float32, UNSIGNED_BYTE: np.uint8, UNSIGNED_SHORT: np.uint16, UNSIGNED_INT: np.uint32}
    widths = dict(SCALAR=1, VEC2=2, VEC3=3, VEC4=4)

    def accessor(index):
        a = gltf['accessors'][index]
        view = gltf['bufferViews'][a['bufferView']]
        values = np.frombuffer(binary, types[a['componentType']], a['count'] * widths[a['type']], view['byteOffset'])
        return values.reshape(a['count'], widths[a['type']]) if widths[a['type']] > 1 else values

    primitive = gltf['meshes'][0]['primitives'][0]
    v = accessor(primitive['attributes']['POSITION'])
    n = accessor(primitive['attributes']['NORMAL'])
    f = accessor(primitive['indices']).reshape(-1, 3)
    if 'TEXCOORD_0' in primitive['attributes']:
        import io

        from PIL import Image

        uv = accessor(primitive['attributes']['TEXCOORD_0']).astype(np.float64) / 65535
        view = gltf['bufferViews'][gltf['images'][0]['bufferView']]
        picture = binary[view['byteOffset']:view['byteOffset'] + view['byteLength']]
        try:
            with Image.open(io.BytesIO(picture)) as texture:
                image = np.asarray(texture.convert('RGB'))
        except (OSError, Image.DecompressionBombError) as error:
            raise ValueError('Cannot decode the embedded GLB texture') from error
        h, w = image.shape[:2]
        x = np.clip((uv[:, 0] * w).astype(np.int64), 0, w - 1)
        y = np.clip((uv[:, 1] * h).astype(np.int64), 0, h - 1)
        return v, f, image[y, x].astype(np.float32) / 255, n
    c = accessor(primitive['attributes']['COLOR_0'])[:, :3].astype(np.float32) / 255
    return v, f, c, n
