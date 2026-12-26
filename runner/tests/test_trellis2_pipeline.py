"""(0.6.577) TRELLIS.2 in Axolithe: its family and its workflow, what is refused before the card, the holes of its
mesh closed, the picture that keeps the whole object. The networks of runner/trellis2 are tested in
runner/tests/test_trellis2.py."""

import json
import tempfile
import unittest
from pathlib import Path

import numpy as np

from runner.objects import holes, thumbnail
from runner.pipelines import trellis2

ROOT = Path(__file__).resolve().parents[2]


def box(lo, hi):
    """A closed box, its faces turned outwards: (vertices, faces)."""
    (x0, y0, z0), (x1, y1, z1) = lo, hi
    v = np.array([[x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0],
                  [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]], np.float32)
    f = np.array([[0, 2, 1], [0, 3, 2], [4, 5, 6], [4, 6, 7], [0, 1, 5], [0, 5, 4],
                  [2, 3, 7], [2, 7, 6], [1, 2, 6], [1, 6, 5], [3, 0, 4], [3, 4, 7]], np.int64)
    return v, f


def grid(n, size):
    """A square of n × n cells in the plane z = 0, two triangles a cell."""
    xs = np.linspace(0, size, n + 1, dtype=np.float32)
    v = np.array([[x, y, 0] for y in xs for x in xs], np.float32)
    f = []
    for j in range(n):
        for i in range(n):
            a = j * (n + 1) + i
            f += [[a, a + 1, a + n + 2], [a, a + n + 2, a + n + 1]]
    return v, np.array(f, np.int64)


def directed_edges(f):
    return np.concatenate([f[:, [0, 1]], f[:, [1, 2]], f[:, [2, 0]]])


def closed_and_oriented(f):
    """Every edge used by two faces, once in each direction."""
    edges = directed_edges(f)
    forward = {tuple(e) for e in edges.tolist()}
    return len(forward) == edges.shape[0] and all((b, a) in forward for a, b in forward)


class HolesTests(unittest.TestCase):
    def test_a_closed_mesh_is_left_as_it_is(self):
        v, f = box((0, 0, 0), (0.01, 0.01, 0.01))
        self.assertEqual(holes.borders(f).shape[0], 0)
        v2, f2, closed = holes.fill(v, f)
        self.assertEqual(closed, 0)
        self.assertTrue(np.array_equal(f2, f))

    def test_a_hole_of_three_edges_is_closed_by_one_face_turned_as_its_neighbours(self):
        v, f = box((0, 0, 0), (0.005, 0.005, 0.005))
        v2, f2, closed = holes.fill(v, f[1:])
        self.assertEqual((closed, v2.shape[0], f2.shape[0]), (1, 8, 12))
        self.assertTrue(closed_and_oriented(f2))

    def test_a_larger_hole_is_closed_around_its_centre(self):
        v, f = box((0, 0, 0), (0.004, 0.004, 0.004))
        # Both faces of the top taken away: a hole of four edges.
        v2, f2, closed = holes.fill(v, f[[0, 1, 4, 5, 6, 7, 8, 9, 10, 11]])
        self.assertEqual((closed, v2.shape[0], f2.shape[0]), (1, 9, 14))
        self.assertTrue(np.allclose(v2[8], [0.002, 0.002, 0.004]))
        self.assertTrue(closed_and_oriented(f2))

    def test_a_hole_longer_than_the_limit_stays_open(self):
        v, f = box((0, 0, 0), (1, 1, 1))
        v2, f2, closed = holes.fill(v, f[1:])
        self.assertEqual(closed, 0)
        self.assertEqual(f2.shape[0], 11)

    def test_the_border_of_an_open_sheet_is_left_and_its_small_holes_closed(self):
        v, f = grid(10, 0.05)
        # Two triangles of one cell in the middle taken away: a hole of 4 × 0.005 = 0.02.
        cell = (5 * 10 + 5) * 2
        kept = np.delete(f, [cell, cell + 1], 0)
        v2, f2, closed = holes.fill(v, kept)
        # The outer border is 0.2 long: left open.
        self.assertEqual(closed, 1)
        self.assertEqual(holes.borders(f2).shape[0], 40)

    def test_two_holes_touching_at_a_vertex_are_left(self):
        v, f = grid(4, 0.01)
        # Two cells meeting at one corner only: the border passes twice through that vertex.
        a, b = (1 * 4 + 1) * 2, (2 * 4 + 2) * 2
        kept = np.delete(f, [a, a + 1, b, b + 1], 0)
        v2, f2, closed = holes.fill(v, kept)
        self.assertEqual(closed, 0)


def volume(v, f):
    p0, p1, p2 = v[f[:, 0]], v[f[:, 1]], v[f[:, 2]]
    return float(np.einsum('ij,ij->i', p0, np.cross(p1, p2)).sum() / 6)


class OrientationTests(unittest.TestCase):
    # (0.6.577) The dual grid of TRELLIS.2 turns each quad by the axis of its edge: half of the faces looked inwards.
    def test_faces_turned_at_random_are_all_turned_outwards_again_piece_by_piece(self):
        from runner.objects import orient

        big, big_faces = box((0, 0, 0), (1, 1, 1))
        small, small_faces = box((2, 0, 0), (2.5, 0.5, 0.5))
        v = np.concatenate([big, small])
        f = np.concatenate([big_faces, small_faces + 8])
        mixed = f.copy()
        chosen = np.random.default_rng(3).random(f.shape[0]) < 0.5
        mixed[chosen] = mixed[chosen][:, [0, 2, 1]]
        faces, turned = orient.orient(v, mixed)
        self.assertTrue(np.array_equal(faces, f))
        self.assertEqual(turned, int(chosen.sum()))
        self.assertAlmostEqual(volume(v, faces), 1.125, places=5)
        # All inwards: all turned over.
        faces, turned = orient.orient(v, f[:, [0, 2, 1]])
        self.assertTrue(np.array_equal(faces, f))
        self.assertEqual(turned, f.shape[0])

    def test_then_the_holes_close_the_way_the_faces_turn(self):
        from runner.objects import orient

        v, f = box((0, 0, 0), (0.004, 0.004, 0.004))
        mixed = f[1:].copy()
        mixed[::2] = mixed[::2][:, [0, 2, 1]]
        faces, _ = orient.orient(v, mixed)
        _, closed_faces, closed = holes.fill(v, faces)
        self.assertEqual(closed, 1)
        self.assertTrue(closed_and_oriented(closed_faces))
        self.assertGreater(volume(v, closed_faces), 0)


class FramingTests(unittest.TestCase):
    def test_a_tall_object_is_seen_whole(self):
        # (0.6.577) A person standing lost the top of the head in the picture of TRELLIS.2 (trial of 2/12).
        v, f = box((-0.15, -0.5, -0.1), (0.15, 0.5, 0.1))
        alpha = np.asarray(thumbnail.render(v, f, np.full_like(v, 0.7), side=128))[..., 3]
        rows = np.nonzero(alpha.max(1))[0]
        self.assertGreater(rows[0], 0)
        self.assertLess(rows[-1], 127)
        # And as large as the picture allows.
        self.assertGreater(rows[-1] - rows[0], 100)

    def test_a_wide_object_is_seen_whole(self):
        v, f = box((-0.5, -0.1, -0.5), (0.5, 0.1, 0.5))
        alpha = np.asarray(thumbnail.render(v, f, np.full_like(v, 0.7), side=128))[..., 3]
        cols = np.nonzero(alpha.max(0))[0]
        self.assertGreater(cols[0], 0)
        self.assertLess(cols[-1], 127)
        self.assertGreater(cols[-1] - cols[0], 100)


def trellis2_folder(folder):
    """A folder laid out as TRELLIS.2-4B (pipeline.json, the configs and empty weights of its networks)."""
    folder.mkdir(parents=True, exist_ok=True)
    pipeline = json.loads((ROOT / 'runner' / 'tests' / 'trellis2_pipeline.json').read_text(encoding='utf-8'))
    (folder / 'pipeline.json').write_text(json.dumps(pipeline), encoding='utf-8')
    for name in trellis2.NETWORKS:
        base = folder / pipeline['args']['models'][name]
        base.parent.mkdir(parents=True, exist_ok=True)
        base.with_name(base.name + '.json').write_text('{}', encoding='utf-8')
        base.with_name(base.name + '.safetensors').write_bytes(b'')
    return folder


class FamilyTests(unittest.TestCase):
    def setUp(self):
        self.folder = tempfile.TemporaryDirectory()
        self.root = Path(self.folder.name)

    def tearDown(self):
        self.folder.cleanup()

    def test_the_family_is_offered_by_a_shipped_workflow_after_trellis(self):
        from runner.registry import families, pipeline

        manifest = families()['trellis2']
        self.assertEqual(manifest['mediaType'], 'object')
        self.assertEqual(manifest['model']['order'], families()['trellis']['model']['order'] + 1)
        self.assertTrue(callable(pipeline('trellis2').generate))
        shipped = [json.loads(p.read_text(encoding='utf-8')) for p in (ROOT / 'runner' / 'workflows').glob('*.json')]
        workflow = next(item for item in shipped if item.get('pipeline') == 'trellis2')
        self.assertEqual(sorted(workflow['components']), ['cutout', 'imageEncoder', 'model', 'structureDecoder'])
        self.assertEqual(workflow['parameters']['quality'], dict(policy='fixed', value=512, choices=[512, 1024]))
        self.assertEqual(workflow['parameters']['steps']['value'], 12)
        # Every file it asks for can be downloaded; DINOv3 with the user's account, after its licence is read.
        sources = json.loads((ROOT / 'runner' / 'downloads.json').read_text(encoding='utf-8'))
        for policy in workflow['components'].values():
            self.assertIn(policy['file'], sources)
        dinov3 = sources['dinov3-vitl16-pretrain-lvd1689m']
        self.assertTrue(dinov3['gated'] and dinov3['license']['restricted'])
        self.assertIn('LICENSE.md', [item['path'] for item in dinov3['files']])
        # Its encoders are no use to Axolithe: not downloaded.
        paths = [item['path'] for item in sources['TRELLIS.2-4B']['files']]
        self.assertFalse([path for path in paths if '_enc_' in path])
        pipeline_json = json.loads((ROOT / 'runner' / 'tests' / 'trellis2_pipeline.json').read_text(encoding='utf-8'))
        for name in trellis2.NETWORKS:
            for ending in ('.json', '.safetensors'):
                self.assertIn(pipeline_json['args']['models'][name] + ending, paths)

    def test_the_fineness_max_keeps_two_million_faces_at_most_with_a_texture(self):
        # (0.6.578) The whole mesh of a face at 1024 with its texture: a GLB of 672 MB (his take of 2/12).
        self.assertEqual(trellis2.target_faces('max', 2048), 2_000_000)
        self.assertEqual(trellis2.target_faces('max', 4096), 2_000_000)
        self.assertIsNone(trellis2.target_faces('max', 0))
        self.assertEqual(trellis2.target_faces('normal', 4096), 250_000)

    def test_before_the_card_a_wrong_folder_a_missing_encoder_and_a_wrong_quality_are_refused(self):
        folder = trellis2_folder(self.root / 'TRELLIS.2-4B')
        args, paths = trellis2._settings(folder)
        self.assertEqual(args['sparse_structure_sampler']['params']['steps'], 12)
        with self.assertRaisesRegex(ValueError, 'TRELLIS.2'):
            trellis2._settings(self.root)
        (folder / 'ckpts' / 'tex_dec_next_dc_f16c32_fp16.safetensors').unlink()
        with self.assertRaisesRegex(ValueError, 'tex_dec_next_dc_f16c32_fp16'):
            trellis2._settings(folder)
        with self.assertRaisesRegex(ValueError, 'DINOv3'):
            trellis2._encoder_files(self.root)
        job = dict(references=[dict(role='source_image', path='x.png')], parameters=dict(quality=768))
        with self.assertRaisesRegex(ValueError, '512 or 1024'):
            trellis2.check(job, {})
        with self.assertRaisesRegex(ValueError, 'one image'):
            trellis2.check(dict(job, references=[]), {})
        trellis2.check(dict(job, parameters=dict(quality=1024)), {})


if __name__ == '__main__':
    unittest.main()
