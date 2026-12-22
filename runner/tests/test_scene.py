"""(0.6.536) The grey scene of a first image (runner.scene)."""

import json
import math
from pathlib import Path
import tempfile
import unittest
from unittest import mock

import numpy as np

from runner import scene


def depth_folder(root, kind='depth_anything'):
    folder = Path(root) / 'depth-anything-v2-small'
    folder.mkdir()
    (folder / 'config.json').write_text(json.dumps(dict(model_type=kind)), encoding='utf-8')
    (folder / 'preprocessor_config.json').write_text('{}', encoding='utf-8')
    (folder / 'model.safetensors').write_bytes(b'weights')
    return folder


def image_file(root, name='first.png', shade=128):
    from PIL import Image

    path = Path(root) / name
    Image.new('RGB', (64, 64), (shade, shade, shade)).save(path)
    return path


def valley(width=192, height=128):
    """A disparity as a picture shows it: sky above, a ground coming nearer to the bottom, a pole
    in the middle a little nearer than the ground behind it."""
    rows = np.arange(height, dtype=np.float32)[:, None] / height
    d = np.where(rows < 0.3, 0.001, 0.2 + 2.0 * (rows - 0.3)).repeat(width, axis=1).astype(np.float32)
    d[40:90, 90:102] = 1.2
    return d


class SceneTests(unittest.TestCase):
    def test_absent_disparity_is_left_undrawn_and_json_is_finite(self):
        for source in (np.zeros((64, 64)), np.full((64, 64), np.nan)):
            depths, info = scene.scene(source)
            self.assertFalse(depths.any())
            self.assertEqual(info['sky_share'], 1.0)
            json.dumps(info, allow_nan=False)
        mixed = np.ones((64, 64))
        mixed[0, :3] = [np.nan, np.inf, -1]
        depths, info = scene.scene(mixed)
        self.assertFalse(depths[0, :3].any())
        np.testing.assert_allclose(depths[1:], scene.DISTANCE)
        json.dumps(info, allow_nan=False)

    def test_depth_is_inverse_disparity_the_sky_left_out_the_far_on_its_shell(self):
        d = valley()
        z, info = scene.scene(d)
        self.assertEqual(z.shape, d.shape)
        self.assertEqual(z.dtype, np.float32)
        self.assertTrue((z[:30] == 0).all())
        drawn = z[60:, :20]
        ratio = drawn * d[60:, :20]
        self.assertAlmostEqual(float(ratio.min()), float(ratio.max()), places=3)
        self.assertAlmostEqual(float(ratio.mean()), info['scale'], places=3)
        self.assertLessEqual(float(z.max()), scene.FAR * scene.DISTANCE)
        self.assertEqual(info['subject'], [0.0, 0.0, -scene.DISTANCE])
        self.assertEqual(info['sky_share'], round(39 / 128, 3))

    def test_the_pivot_is_the_middle_of_the_image_but_never_beyond_three_times_the_near_ground(self):
        d = valley()
        z, info = scene.scene(d)
        # The pole in the middle is near: it is the pivot, at the distance.
        self.assertEqual(info['pivot_of_centre'], 1.0)
        self.assertAlmostEqual(float(z[64, 96]), scene.DISTANCE, places=3)
        # A middle far behind the near ground (a landscape): the pivot comes to three times that ground.
        far = valley()
        far[40:90, 90:102] = 0.05
        _z, info = scene.scene(far)
        self.assertLess(info['pivot_of_centre'], 1.0)

    def test_the_long_side_is_seen_under_63_degrees(self):
        _z, wide = scene.scene(np.ones((544, 960), np.float32))
        _z, tall = scene.scene(np.ones((960, 544), np.float32))
        self.assertAlmostEqual(tall['fov'], 63.0, places=3)
        expected = math.degrees(2 * math.atan(math.tan(math.radians(31.5)) * 544 / 960))
        self.assertAlmostEqual(wide['fov'], round(expected, 3), places=3)
        self.assertAlmostEqual(wide['fov'], 38.3, places=1)

    def test_the_scale_changes_nothing_of_the_shape(self):
        d = valley()
        z, info = scene.scene(d)
        doubled, again = scene.scene(d * 2)
        np.testing.assert_allclose(z, doubled, rtol=1e-5)
        self.assertAlmostEqual(again['scale'], info['scale'] * 2, places=4)


class RequestTests(unittest.TestCase):
    def test_a_request_names_an_image_a_size_and_the_folder_of_depth_anything(self):
        with tempfile.TemporaryDirectory() as root:
            folder, image = depth_folder(root), image_file(root)
            good = dict(image=str(image), width=960, height=544, depth=str(folder))
            self.assertEqual(scene._checked(dict(good)), good)
            for changes, said in (
                (dict(width=970), 'width'),
                (dict(height=32), 'height'),
                (dict(width=544.0), 'width'),
                (dict(image='first.png'), 'absolute'),
                (dict(image=str(Path(root) / 'none.png')), 'introuvable'),
                (dict(extra=1), 'fields'),
            ):
                with self.subTest(changes=changes), self.assertRaisesRegex(ValueError, said):
                    scene._checked({**good, **changes})
            (folder / 'preprocessor_config.json').unlink()
            with self.assertRaisesRegex(ValueError, 'preprocessor_config.json manque'):
                scene._checked(dict(good))

    def test_only_depth_anything_is_read_from_the_folder(self):
        with tempfile.TemporaryDirectory() as root:
            folder, image = depth_folder(root, kind='llama'), image_file(root)
            with self.assertRaisesRegex(ValueError, 'Depth Anything'):
                scene._checked(dict(image=str(image), width=960, height=544, depth=str(folder)))


class FrameTests(unittest.TestCase):
    def test_the_scene_is_of_what_the_video_shows_of_its_image_never_of_a_stretched_one(self):
        from types import SimpleNamespace

        import torch
        from PIL import Image, ImageDraw

        def processor(images, return_tensors):
            return dict(seen=torch.from_numpy(np.asarray(images.convert('L')).copy()).float()[None])

        def model(seen):
            return SimpleNamespace(predicted_depth=seen)

        for size in ((900, 900), (600, 1000), (1600, 500), (960, 544)):
            with self.subTest(size=size), tempfile.TemporaryDirectory() as root:
                image, path = Image.new('RGB', size, (20, 20, 20)), Path(root) / 'round.png'
                across, down = size
                ImageDraw.Draw(image).ellipse(
                    (across // 2 - 60, down // 2 - 60, across // 2 + 60, down // 2 + 60), fill=(255, 255, 255)
                )
                image.save(path)
                with mock.patch.object(scene, '_depth_model', return_value=(processor, model)):
                    found = scene.disparity(path, 960, 544, '')
                self.assertEqual(found.shape, (544, 960))
                rows, columns = np.where(found > 150)
                scale = max(960 / across, 544 / down)
                # As the video model frames it: enlarged to cover, cut in its middle.
                self.assertAlmostEqual(np.ptp(rows) + 1, 121 * scale, delta=4)
                self.assertAlmostEqual(np.ptp(columns) + 1, 121 * scale, delta=4)
                self.assertAlmostEqual(float(columns.mean()), 480, delta=2)
                self.assertAlmostEqual(float(rows.mean()), 272, delta=2)


class CacheTests(unittest.TestCase):
    def test_a_failed_metadata_replace_leaves_no_partial_scene_and_can_be_retried(self):
        with tempfile.TemporaryDirectory() as root:
            config = {'cacheRoot': str(Path(root) / 'cache')}
            folder, image = depth_folder(root), image_file(root)
            request = dict(image=str(image), width=64, height=64, depth=str(folder))
            replace = scene.os.replace

            def failing(source, destination):
                if destination.suffix == '.json':
                    raise PermissionError('metadata is locked')
                return replace(source, destination)

            with mock.patch.object(scene, 'disparity', return_value=np.ones((64, 64), dtype=np.float32)):
                with mock.patch.object(scene.os, 'replace', side_effect=failing):
                    with self.assertRaises(PermissionError):
                        scene.make_scene(request, config)
                self.assertEqual(list(Path(config['cacheRoot']).glob('scenes/*/*')), [])
                self.assertFalse(scene.make_scene(request, config)['cached'])
                self.assertTrue(scene.make_scene(request, config)['cached'])

    def test_a_scene_is_made_once_then_read_back(self):
        made = []

        def disparity(path, width, height, folder):
            made.append(path)
            return np.resize(valley(), (height, width)).astype(np.float32)

        with tempfile.TemporaryDirectory() as root, mock.patch.object(scene, 'disparity', disparity):
            config = dict(cacheRoot=str(Path(root) / 'cache'), outputRoot=str(Path(root) / 'outputs'))
            folder, image = depth_folder(root), image_file(root)
            request = dict(image=str(image), width=192, height=128, depth=str(folder))
            first = scene.make_scene(dict(request), config)
            self.assertFalse(first['cached'])
            z = np.fromfile(first['scene'], dtype=np.float32).reshape(128, 192)
            expected, info = scene.scene(np.resize(valley(), (128, 192)).astype(np.float32))
            np.testing.assert_array_equal(z, expected)
            self.assertEqual(first['info']['fov'], info['fov'])
            again = scene.make_scene(dict(request), config)
            self.assertTrue(again['cached'])
            self.assertEqual((again['scene'], again['info']), (first['scene'], first['info']))
            self.assertEqual(len(made), 1)
            # Another image, or another size: another scene.
            other = image_file(root, 'other.png', shade=40)
            self.assertFalse(scene.make_scene(dict(request, image=str(other)), config)['cached'])
            self.assertFalse(scene.make_scene(dict(request, width=256), config)['cached'])
            self.assertEqual(len(made), 3)
            # A scene cut short is made again.
            Path(first['scene']).write_bytes(b'\0' * 8)
            self.assertFalse(scene.make_scene(dict(request), config)['cached'])

    def test_the_oldest_scenes_leave_first(self):
        import os

        with tempfile.TemporaryDirectory() as root:
            folder = Path(root)
            for index in range(5):
                entry = folder / f'scene-{index}'
                entry.mkdir()
                os.utime(entry, (1000 + index, 1000 + index))
            scene._prune(folder, 3)
            self.assertEqual(sorted(item.name for item in folder.iterdir()), ['scene-2', 'scene-3', 'scene-4'])


class ProtocolTests(unittest.TestCase):
    def test_the_engine_answers_make_scene(self):
        import io

        from runner import protocol

        with tempfile.TemporaryDirectory() as root, mock.patch.object(
            scene, 'disparity', lambda path, width, height, folder: np.ones((height, width), np.float32)
        ), mock.patch.object(protocol.warm, 'start', lambda *args, **kwargs: None):
            config = dict(cacheRoot=str(Path(root) / 'cache'), outputRoot=str(Path(root) / 'outputs'))
            folder, image = depth_folder(root), image_file(root)
            params = dict(image=str(image), width=64, height=64, depth=str(folder))
            source = io.StringIO(json.dumps(dict(id=1, method='make_scene', params=params)) + '\n')
            destination = io.StringIO()
            protocol.serve(config, source, destination)
            lines = [json.loads(line) for line in destination.getvalue().splitlines()]
            answer = next(line for line in lines if line.get('id') == 1)
            self.assertNotIn('error', answer)
            self.assertTrue(Path(answer['result']['scene']).is_file())
            self.assertEqual(answer['result']['info']['width'], 64)


if __name__ == '__main__':
    unittest.main()
