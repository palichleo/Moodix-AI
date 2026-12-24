"""(0.6.549) The guide video of a maquette, written from the frames the page drew (runner/video/guide.py)."""

from pathlib import Path
import tempfile
import unittest

from runner.video import guide


class GuideTests(unittest.TestCase):
    def test_a_failed_encoder_preserves_the_guide_already_on_disk(self):
        import subprocess
        from unittest.mock import patch

        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            (root / '0000.png').touch()
            out = root / 'guide.mp4'
            out.write_bytes(b'previous guide')

            def failing(args, **options):
                Path(args[-1]).write_bytes(b'incomplete')
                raise subprocess.CalledProcessError(1, args)

            with patch.object(guide.subprocess, 'run', side_effect=failing):
                with self.assertRaises(subprocess.CalledProcessError):
                    guide.main([folder, str(out)])
            self.assertEqual(out.read_bytes(), b'previous guide')
            self.assertEqual(list(root.glob('*.mp4')), [out])

    def test_the_settings_of_essai_h(self):
        made = guide.command('frames', 'out.mp4', 'ffmpeg', 448)
        self.assertEqual(made[0], 'ffmpeg')
        self.assertEqual(made[made.index('-framerate') + 1], '24')
        self.assertEqual(made[made.index('-i') + 1], str(Path('frames') / '%04d.png'))
        settings = made[made.index('-i') + 2 : -1]
        self.assertEqual(
            settings,
            ['-vf', guide.colours(448), '-c:v', 'libx264', '-preset', 'slow', '-crf', '10', '-pix_fmt', 'yuv420p']
            + ['-movflags', '+faststart'],
        )
        self.assertEqual(made[-1], 'out.mp4')

    def test_a_folder_without_frames_is_refused(self):
        with tempfile.TemporaryDirectory() as folder, self.assertRaises(SystemExit) as refused:
            guide.main([folder, str(Path(folder) / 'out.mp4')])
        # (0.6.558, relecture B8) In French: it is said under the screen of the Studio.
        self.assertEqual(refused.exception.code, 'La maquette n’a donné aucune image à filmer.')

    def test_two_frames_become_a_video_of_two_frames(self):
        from PIL import Image

        from runner.video.ic_reference import read_frames

        with tempfile.TemporaryDirectory() as folder:
            for index, shade in enumerate((40, 200)):
                Image.new('RGB', (64, 32), (shade, shade, shade)).save(Path(folder) / f'{index:04d}.png')
            out = Path(folder) / 'guide.mp4'
            guide.main([folder, str(out)])
            self.assertGreater(out.stat().st_size, 0)
            frames = read_frames(str(out), 2)
            self.assertEqual(len(frames), 2)
            self.assertEqual(frames[0].shape[:2], (32, 64))


if __name__ == '__main__':
    unittest.main()
