import json
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

import numpy as np

from runner.tests.test_film import tone, write_sound, write_video
from runner.video import import_sound

ROOT = Path(__file__).resolve().parents[2]


def read(path):
    """(rate, channels, samples as floats from -1 to 1, codec) of the sound of `path`."""
    import av

    with av.open(str(path)) as source:
        stream = source.streams.audio[0]
        rate, channels, codec = stream.rate, stream.codec_context.channels, stream.codec_context.name
        # (Packed samples come as one row, the channels one after the other: set apart.)
        pieces = [frame.to_ndarray().reshape(-1, channels).T for frame in source.decode(stream)]
    samples = np.concatenate(pieces, axis=1) if pieces else np.zeros((channels, 0))
    return rate, channels, samples.astype(np.float64) / 32768, codec


def stereo_sound(path, hertz=96000, seconds=1.5):
    """A stereo sound at `hertz`: a tone on the left, silence on the right."""
    import av

    left = np.round(tone(seconds, 0.5, hertz) * 32767).astype(np.int16)
    samples = np.stack([left, np.zeros_like(left)])
    with av.open(str(path), 'w') as target:
        stream = target.add_stream('pcm_s16le', rate=hertz)
        stream.layout = 'stereo'
        for start in range(0, samples.shape[1], 1024):
            part = np.ascontiguousarray(samples[:, start : start + 1024]).reshape(1, -1, order='F')
            frame = av.AudioFrame.from_ndarray(part, format='s16', layout='stereo')
            frame.sample_rate = hertz
            for packet in stream.encode(frame):
                target.mux(packet)
        for packet in stream.encode():
            target.mux(packet)


def mp3(path, seconds=2.0, hertz=44100):
    """An MP3 of a tone, when this PyAV can write one (None otherwise)."""
    import av

    for codec in ('libmp3lame', 'mp3'):
        try:
            with av.open(str(path), 'w') as target:
                stream = target.add_stream(codec, rate=hertz)
                stream.layout = 'mono'
                samples = tone(seconds, 0.5, hertz).astype(np.float32)
                for start in range(0, samples.size, 1152):
                    part = samples[start : start + 1152].reshape(1, -1)
                    frame = av.AudioFrame.from_ndarray(part, format='fltp', layout='mono')
                    frame.sample_rate = hertz
                    for packet in stream.encode(frame):
                        target.mux(packet)
                for packet in stream.encode():
                    target.mux(packet)
            return path
        except Exception:
            path.unlink(missing_ok=True)
    return None


class ImportSoundTests(unittest.TestCase):
    def setUp(self):
        self.folder = tempfile.TemporaryDirectory()
        self.root = Path(self.folder.name)
        self.output, self.wave = self.root / 'out' / 'sound.wav', self.root / 'out' / 'wave.json'
        self.output.parent.mkdir()

    def tearDown(self):
        self.folder.cleanup()

    def left(self):
        return sorted(path.name for path in self.output.parent.iterdir())

    def test_a_wav_is_written_again_sample_for_sample_with_its_wave_and_its_length(self):
        source = self.root / 'pluie.wav'
        sound = np.concatenate([tone(1, 0.5), np.zeros(6000)])
        write_sound(source, sound)
        result = import_sound.bring(source, self.output, self.wave)
        self.assertEqual(result, dict(seconds=1.5, rate=12000, channels=1))
        rate, channels, samples, codec = read(self.output)
        self.assertEqual((rate, channels, codec, samples.shape[1]), (12000, 1, 'pcm_s16le', 18000))
        # Nothing lost: the same samples, to the last bit of 16.
        self.assertLessEqual(np.abs(samples[0] - np.round(sound * 32767) / 32768).max(), 1 / 32768)
        wave = json.loads(self.wave.read_text(encoding='utf-8'))
        self.assertEqual((wave['rate'], wave['sound'], len(wave['levels'])), (12, True, 18))
        self.assertEqual(self.left(), ['sound.wav', 'wave.json'])

    def test_of_a_video_only_its_sound_is_kept(self):
        video = self.root / 'clip.mkv'
        write_video(video, count=24, sound=tone(1, 0.5))
        result = import_sound.bring(video, self.output, self.wave)
        self.assertEqual((result['rate'], result['channels']), (12000, 1))
        self.assertAlmostEqual(result['seconds'], 1, places=2)
        import av

        with av.open(str(self.output)) as kept:
            self.assertEqual([stream.type for stream in kept.streams], ['audio'])

    def test_a_high_rate_comes_down_to_48_khz_and_stereo_stays_stereo(self):
        source = self.root / 'studio.wav'
        stereo_sound(source)
        result = import_sound.bring(source, self.output, self.wave)
        self.assertEqual(result, dict(seconds=1.5, rate=48000, channels=2))
        rate, channels, samples, _ = read(self.output)
        self.assertEqual((rate, channels), (48000, 2))
        # The tone on its side, the silence on the other.
        self.assertGreater(np.sqrt(np.mean(samples[0] ** 2)), 0.3)
        self.assertLess(np.abs(samples[1]).max(), 1e-3)

    def test_an_mp3_is_read(self):
        source = mp3(self.root / 'musique.mp3')
        if source is None:
            self.skipTest('this PyAV writes no MP3')
        result = import_sound.bring(source, self.output, self.wave)
        self.assertEqual((result['rate'], result['channels']), (44100, 1))
        self.assertAlmostEqual(result['seconds'], 2, delta=0.1)

    def test_what_has_no_sound_or_a_silent_one_or_cannot_be_read_is_refused_and_nothing_is_left(self):
        quiet = self.root / 'quiet.mp4'
        write_video(quiet)
        silent = self.root / 'silent.wav'
        write_sound(silent, np.zeros(6000))
        text = self.root / 'notes.mp3'
        text.write_bytes(b'not a sound at all' * 100)
        refusals = {
            quiet: 'aucun son',
            silent: 'muet',
            text: 'ne se lit pas',
            self.root / 'missing.wav': 'introuvable',
        }
        for path, said in refusals.items():
            with self.subTest(path=path.name), self.assertRaisesRegex(ValueError, said):
                import_sound.bring(path, self.output, self.wave)
            self.assertEqual(self.left(), [])

    def test_a_sound_longer_than_two_hours_is_refused(self):
        source = self.root / 'long.wav'
        write_sound(source, tone(1.5, 0.5))
        longest = import_sound.LONGEST
        import_sound.LONGEST = 1
        try:
            with self.assertRaisesRegex(ValueError, 'deux heures'):
                import_sound.bring(source, self.output, self.wave)
        finally:
            import_sound.LONGEST = longest
        self.assertEqual(self.left(), [])

    def test_the_command_runs_apart_from_the_worker_and_says_its_refusal_in_one_line(self):
        source = self.root / 'pluie.wav'
        write_sound(source, tone(0.5, 0.5))
        code = (
            'import json,runpy,sys\n'
            'try:\n'
            "    runpy.run_module('runner', run_name='__main__')\n"
            'except SystemExit as stop:\n'
            '    code = stop.code\n'
            "models = ('torch', 'diffusers', 'transformers', 'runner.engine')\n"
            'heavy = [name for name in models if name in sys.modules]\n'
            'print(json.dumps(dict(code=code, heavy=heavy)), file=sys.stderr)\n'
        )
        command = ['import-sound', '--input', str(source), '--output', str(self.output), '--wave', str(self.wave)]
        done = subprocess.run([sys.executable, '-s', '-c', code, *command], cwd=ROOT, capture_output=True, text=True)
        self.assertEqual(json.loads(done.stderr.splitlines()[-1]), dict(code=0, heavy=[]), done.stderr)
        self.assertEqual(json.loads(done.stdout), dict(seconds=0.5, rate=12000, channels=1))
        quiet = self.root / 'quiet.mp4'
        write_video(quiet)
        failed = subprocess.run(
            [sys.executable, '-s', '-c', code, 'import-sound', '--input', str(quiet), '--output', str(self.output)]
            + ['--wave', str(self.wave)],
            cwd=ROOT,
            capture_output=True,
            text=True,
            encoding='utf-8',
            env={**os.environ, 'PYTHONIOENCODING': 'utf-8'},
        )
        lines = failed.stderr.strip().splitlines()
        self.assertEqual(json.loads(lines[-1])['code'], 1)
        self.assertEqual(lines[:-1], ['Ce fichier ne contient aucun son.'])


if __name__ == '__main__':
    unittest.main()
