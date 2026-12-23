"""(0.6.721) A reply LTX 2.5 says (runner.video.dialogue): the length of its clip, its sound held, its file. And
without a reply, a video is made as it always was."""

import importlib
import math
import struct
import tempfile
import unittest
import wave
from contextlib import ExitStack, nullcontext
from pathlib import Path
from types import SimpleNamespace
from unittest import mock

import torch

from runner.video import dialogue
from runner.tests.test_ltx_seed import GiB, MODULES, Latents, Model, Pool, here

CHOICES = [9 + 8 * n for n in range(60)]


def sound(path, seconds, rate=44100):
    """A WAV of a tone, mono 16 bits."""
    count = round(seconds * rate)
    with wave.open(str(path), 'wb') as target:
        target.setnchannels(1)
        target.setsampwidth(2)
        target.setframerate(rate)
        target.writeframes(
            b''.join(struct.pack('<h', int(8000 * math.sin(2 * math.pi * 440 * i / rate))) for i in range(count))
        )
    return str(path)


class LengthTests(unittest.TestCase):
    def test_the_clip_lasts_as_long_as_the_sound_in_the_fewest_frames(self):
        # 4.87 s at 24 i/s are 116.9 frames: 121 (5.04 s) cover them.
        self.assertEqual(dialogue.frames_for(4.87, 24, CHOICES), 121)
        self.assertEqual(dialogue.frames_for(5.0, 24, CHOICES), 121)
        self.assertEqual(dialogue.frames_for(0.2, 24, CHOICES), 9)
        self.assertEqual(dialogue.frames_for(20.0, 24, CHOICES), 481)

    def test_a_reply_longer_than_the_longest_clip_is_refused_in_french(self):
        with self.assertRaisesRegex(ValueError, r'La réplique dure 24,3 s : LTX 2.5 fait 20 s au plus'):
            dialogue.frames_for(24.3, 24, CHOICES)

    def test_fit_sets_the_frames_of_a_job_with_a_reply_only(self):
        family = dict(parameters=dict(frames=dict(choices=CHOICES)))
        with tempfile.TemporaryDirectory() as folder:
            path = sound(Path(folder) / 'r.wav', 4.87)
            reply = [dict(input='dialogue', role='dialogue', path=path)]
            job = dict(parameters=dict(frames=25, fps=24), references=reply)
            self.assertAlmostEqual(dialogue.fit(job, family), 4.87, places=2)
            self.assertEqual(job['parameters']['frames'], 121)
            start = [dict(input='s', role='start_image', path=path)]
            plain = dict(parameters=dict(frames=25, fps=24), references=start)
            self.assertIsNone(dialogue.fit(plain, family))
            self.assertEqual(plain['parameters'], dict(frames=25, fps=24))

    def test_the_sound_kept_in_the_file_is_the_one_given_at_48_khz_as_long_as_the_clip(self):
        with tempfile.TemporaryDirectory() as folder:
            path = sound(Path(folder) / 'r.wav', 1.0)
            waveform, rate = dialogue.original(path, 33, 24)
        self.assertEqual(rate, 48000)
        self.assertEqual(waveform.shape, (round(33 / 24 * 48000), 2))
        # The tone, then silence where the clip goes on past the sound.
        self.assertGreater(abs(waveform[:48000]).max(), 0.2)
        self.assertEqual(abs(waveform[49000:]).max(), 0)


class RuleTests(unittest.TestCase):
    def test_never_with_a_video_to_continue_nor_with_reference_videos(self):
        reply = dict(input='dialogue', role='dialogue', path='r.wav')
        with self.assertRaisesRegex(ValueError, 'vidéo à prolonger'):
            dialogue.check(dict(references=[reply, dict(input='source', role='source_video', path='v.mp4')]))
        with self.assertRaisesRegex(ValueError, 'vidéos de référence'):
            dialogue.check(dict(references=[reply, dict(input='guide-1', role='reference_video', path='v.mp4')]))
        dialogue.check(dict(references=[reply, dict(input='start', role='start_image', path='i.png')]))
        dialogue.check(dict(references=[dict(input='source', role='source_video', path='v.mp4')]))

    def test_follow_the_sound_is_read_with_a_reply_only(self):
        reply = [dict(input='dialogue', role='dialogue', path='r.wav')]
        self.assertEqual(dialogue.modality(dict(parameters=dict(follow_sound=2), references=[])), 1)
        self.assertEqual(dialogue.modality(dict(parameters={}, references=reply)), 3)
        self.assertEqual(dialogue.modality(dict(parameters=dict(follow_sound=1.5), references=reply)), 1.5)

    def test_the_family_and_its_workflow_declare_the_reply_as_the_engine_reads_it(self):
        from runner.registry import family

        ltx = family('ltx25')
        self.assertEqual((ltx['roles']['dialogue']['as'], ltx['roles']['dialogue']['media']), ('dialogue', 'audio'))
        self.assertEqual(ltx['roles']['dialogue']['max'], 1)
        self.assertEqual(ltx['parameters']['follow_sound']['onlyWith'], dict(role='dialogue'))
        # Exclusive with a video to continue, not with the subjects.
        self.assertIn(['source'], ltx['exclusive'])
        self.assertIn('dialogue', next(group for group in ltx['exclusive'] if 'reference' in group))


class HoldTests(unittest.TestCase):
    def test_every_step_lands_on_the_sound_given(self):
        # With an image, diffusers' pipeline gives the sound its own timestep; without one, a single
        # timestep for the video and the sound.
        for named in ('audio_timestep', 'timestep'):
            with self.subTest(named=named):
                self.lands(named)

    def lands(self, named):
        clean = torch.randn(1, 6, 4)
        transformer = torch.nn.Module()
        transformer.forward = lambda **values: (values['hidden_states'], values['audio_hidden_states'] * 0.5)
        seen = {}
        hooks = dialogue.hold(transformer, clean, seen)
        try:
            noisy = torch.randn(2, 8, 4)
            sigma = torch.tensor([700.0, 700.0])
            given = {}

            def record(_module, _args, values):
                given.update(values)

            spy = transformer.register_forward_pre_hook(record, with_kwargs=True)
            _video, velocity = transformer(
                hidden_states=torch.zeros(1), audio_hidden_states=noisy, **{named: sigma}
            )
            spy.remove()
        finally:
            for hook in hooks:
                hook.remove()
        self.assertEqual(seen['tokens'], [6, 8])
        # The model sees the six tokens of the sound clean, at timestep 0; the two past it as they were.
        self.assertTrue(torch.equal(given['audio_hidden_states'][:, :6], clean.expand(2, -1, -1)))
        self.assertTrue(torch.equal(given['audio_hidden_states'][:, 6:], noisy[:, 6:]))
        self.assertTrue(torch.equal(given['audio_timestep'][:, :6], torch.zeros(2, 6)))
        self.assertTrue(torch.equal(given['audio_timestep'][:, 6:], torch.full((2, 2), 700.0)))
        # Two tokens of the sound are still to be drawn: it is as noised as they are.
        self.assertTrue(torch.equal(given['audio_sigma'], sigma))
        # What the video reads is left as it was.
        self.assertIs(given.get('timestep'), sigma if named == 'timestep' else None)
        # An Euler step to sigma 0 from the noisy tokens lands exactly on the sound.
        landed = noisy[:, :6] - 0.7 * velocity[:, :6]
        self.assertTrue(torch.allclose(landed, clean.expand(2, -1, -1), atol=1e-5))


    def test_a_sound_held_whole_is_told_clean_to_the_video(self):
        # Told the noise of the step, the video could lose its prompt.
        transformer = torch.nn.Module()
        transformer.forward = lambda **values: (values['hidden_states'], values['audio_hidden_states'])
        given = {}
        hooks = dialogue.hold(transformer, torch.randn(1, 8, 4))
        spy = transformer.register_forward_pre_hook(lambda _m, _a, values: given.update(values), with_kwargs=True)
        try:
            transformer(
                hidden_states=torch.zeros(1),
                audio_hidden_states=torch.randn(2, 8, 4),
                timestep=torch.tensor([993.75, 993.75]),
                sigma=torch.tensor([993.75, 993.75]),
            )
        finally:
            for hook in (*hooks, spy):
                hook.remove()
        self.assertTrue(torch.equal(given['audio_sigma'], torch.zeros(2)))
        self.assertTrue(torch.equal(given['sigma'], torch.tensor([993.75, 993.75])))


class Sampler:
    """diffusers' pipeline as the engine calls it: what it was given is kept (`calls`)."""

    def __init__(self, transformer, calls, **_parts):
        self.transformer, self.calls = transformer, calls

    def set_progress_bar_config(self, **_):
        pass

    def _pack_audio_latents(self, latents):
        return latents

    def _normalize_audio_latents(self, latents, *_stats):
        return latents

    def __call__(self, *, width, height, num_frames, generator, **options):
        self.calls.append(dict(options, width=width, height=height, num_frames=num_frames))
        video = torch.randn((1, 8, (num_frames - 1) // 8 + 1, height // 32, width // 32), generator=generator)
        sound = torch.randn((1, 8, num_frames, 16), generator=generator)
        self.transformer(hidden_states=video.flatten(2).transpose(1, 2), refining=0)
        return Latents(video.cos()), sound.sin()


class PipelineTests(unittest.TestCase):
    """The video made by runner.pipelines.ltx25 on the processor, its models faked (as test_ltx_seed): what the
    steps are given and what goes into the file, with a reply and without one."""

    def make(self, references, parameters=None):
        for name in MODULES:
            importlib.import_module(name)
        import diffusers

        from runner import hardware
        from runner.models import conditioning, headers, ltx25 as model, ltx25_audio, ltx25_block, residency
        from runner.models import pool as weights
        from runner.pipelines import ltx25 as pipeline

        job = dict(
            parameters=dict(prompt='a lighthouse', seed=7, width=512, height=288, frames=25, fps=24, audio=True,
                            stage='draft', **(parameters or {})),
            components=dict(model='model', textEncoder='encoder', vae='vae', audioVae='audio'),
            loras=[],
            references=references,
            pipeline='ltx25',
        )
        calls, found = [], {}
        text = {name: Latents(torch.zeros(1, 4, 8)) for name in ('video', 'audio', 'mask')}
        store = SimpleNamespace(keep=lambda *_args, **_spare: 0, part=None, pinned=True, reopen=lambda: None)
        layout = lambda _headers, roles: ({role: role for role in roles}, dict.fromkeys(roles, {}))  # noqa: E731
        built = lambda part, _names, _pool: Model(()) if part == 'model' else SimpleNamespace(part=part)  # noqa: E731
        generator = torch.Generator
        with ExitStack() as stack:
            enter = stack.enter_context
            enter(mock.patch.object(diffusers, 'LTX2Pipeline', lambda **parts: Sampler(calls=calls, **parts)))
            condition = lambda **_parts: found.setdefault('condition', 1)  # noqa: E731
            enter(mock.patch.object(diffusers, 'LTX2ConditionPipeline', condition))
            for name, value in (('is_available', True), ('reset_peak_memory_stats', None), ('empty_cache', None)):
                enter(mock.patch.object(torch.cuda, name, return_value=value))
            for name in ('memory_reserved', 'memory_allocated', 'max_memory_allocated'):
                enter(mock.patch.object(torch.cuda, name, return_value=0))
            enter(mock.patch.object(hardware, 'free_bytes', lambda _torch: 10 * GiB))
            enter(mock.patch.object(torch, 'zeros', here(torch.zeros)))
            enter(mock.patch.object(torch, 'ones', here(torch.ones)))
            enter(mock.patch.object(torch, 'Generator', lambda *_device: generator()))
            enter(mock.patch.object(headers, 'header', return_value={}))
            enter(mock.patch.object(conditioning, 'stamp', side_effect=str))
            enter(mock.patch.object(conditioning, 'load', return_value=[text]))
            enter(mock.patch.object(model, 'validate_layout', layout))
            enter(mock.patch.object(model, 'video_encoder', side_effect=AssertionError('no picture was given')))
            enter(mock.patch.object(weights, 'WeightPool', Pool))
            enter(mock.patch.object(weights, 'load_streamed', built))
            enter(mock.patch.object(ltx25_block, 'fuse', return_value=True))
            enter(mock.patch.object(residency, 'open_store', lambda *_args: nullcontext(store)))
            enter(mock.patch.object(residency, 'prefetch', lambda *_args, **_lead: SimpleNamespace(stop=dict)))
            enter(mock.patch.object(pipeline, 'decode_pixels', lambda *_args: 'pixels'))
            enter(mock.patch.object(ltx25_audio, 'decode', lambda *_args: found.setdefault('decoded', 'sound decoded')))
            encoded = lambda *_args: found.setdefault('encoded', torch.zeros(1, 3, 4))  # noqa: E731
            enter(mock.patch.object(dialogue, 'encode', encoded))
            held = lambda _transformer, clean, _seen: (found.setdefault('held', clean), ())[1]  # noqa: E731
            enter(mock.patch.object(dialogue, 'hold', held))
            written = lambda _pixels, metadata: metadata  # noqa: E731
            from runner.registry import family

            dialogue.fit(job, family('ltx25'))
            metadata = pipeline._generate(job, {}, lambda **_stage: None, 'key', [None], finish=written)
        return job, calls, found, metadata

    def test_without_a_reply_the_steps_and_the_sound_are_those_of_before(self):
        job, calls, found, metadata = self.make([])
        self.assertEqual(len(calls), 1)
        self.assertEqual(calls[0]['modality_scale'], 1)
        self.assertEqual(calls[0]['num_frames'], 25)
        self.assertEqual(found, {'decoded': 'sound decoded'})
        self.assertNotIn('dialogue', metadata)
        self.assertEqual(job['parameters']['frames'], 25)

    def test_with_a_reply_its_sound_is_held_the_clip_lasts_as_long_and_the_file_keeps_it(self):
        with tempfile.TemporaryDirectory() as folder:
            path = sound(Path(folder) / 'r.wav', 2.0)
            job, calls, found, metadata = self.make([dict(input='dialogue', role='dialogue', path=path)])
        # 2 s at 24 i/s: 49 frames, whatever was asked (25).
        self.assertEqual(job['parameters']['frames'], 49)
        self.assertEqual(calls[0]['num_frames'], 49)
        # « Suivre le son » at the guidance Lightricks advise, a reply being no picture: the plain pipeline.
        self.assertEqual(calls[0]['modality_scale'], 3)
        self.assertNotIn('condition', found)
        self.assertIs(found['held'], found['encoded'])
        self.assertNotIn('decoded', found)
        self.assertEqual(metadata['dialogue']['followSound'], 3)
        self.assertEqual(metadata['dialogue']['frames'], 49)


if __name__ == '__main__':
    unittest.main()
