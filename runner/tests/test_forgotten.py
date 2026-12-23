import json
from pathlib import Path
import re
import tempfile
import unittest
from unittest import mock

from runner.models import forgotten

RUNNER = Path(__file__).parents[1]


def file(folder, names, title='model.safetensors'):
    """A small file of one number a name, as the engine opens them."""
    import torch
    from safetensors.torch import save_file

    path = Path(folder) / title
    save_file({name: torch.ones(1) for name in names}, str(path))
    return path


class ForgottenTests(unittest.TestCase):
    def setUp(self):
        for name, value in (('_read', {}), ('_built', {}), ('_said', set())):
            patch = mock.patch.object(forgotten, name, value)
            patch.start()
            self.addCleanup(patch.stop)
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.folder = temporary.name

    def test_a_weight_of_the_file_that_no_model_read_is_said_with_its_name(self):
        # What happened to LTX 2.5: its connectors are left on purpose, these layers were forgotten.
        from runner.models.residency import open_store

        read = ['model.diffusion_model.patchify_proj.weight', 'model.diffusion_model.patchify_proj.weight_scale']
        lost = [
            'model.diffusion_model.prompt_adaln_single.linear.weight',
            'model.diffusion_model.audio_prompt_adaln_single.linear.weight',
        ]
        path = file(
            self.folder,
            [
                *read,
                *lost,
                'model.diffusion_model.patchify_proj.comfy_quant',
                'model.diffusion_model.video_embeddings_connector.transformer_1d_blocks.0.attn1.to_q.weight',
            ],
        )
        with open_store(str(path), resident=False) as store:
            forgotten.built('ltx25 model', str(path))
            store.get_tensor(read[0])
        said = forgotten.found()
        self.assertEqual([(one['model'], one['file'], one['count']) for one in said], [('ltx25 model', path.name, 2)])
        self.assertEqual(sorted(said[0]['names']), sorted(lost))
        # Once a file: the next generation has nothing new to say.
        self.assertEqual(forgotten.found(), [])

    def test_what_is_read_by_any_opening_of_the_file_counts(self):
        from runner.models.residency import open_store

        path = file(self.folder, ['blocks.0.weight', 'blocks.1.weight'])
        with open_store(str(path), resident=False) as store:
            store.get_tensor('blocks.0.weight')
            forgotten.built('krea2 model', str(path))
        with open_store(str(path), resident=False) as store:
            store.get_slice('blocks.1.weight')
        self.assertEqual(forgotten.found(), [])

    def test_a_file_no_model_was_made_of_is_not_judged(self):
        # The text encoder lends its projection alone when the reading of the prompt was kept.
        from runner.models.residency import open_store

        path = file(self.folder, ['a.weight', 'b.weight'])
        with open_store(str(path), resident=False) as store:
            store.get_tensor('a.weight')
        self.assertEqual(forgotten.found(), [])

    def test_a_file_gone_since_it_was_read_stops_nothing(self):
        path = file(self.folder, ['a.weight'])
        forgotten.built('krea2 model', str(path))
        path.unlink()
        self.assertEqual(forgotten.found(), [])

    def test_a_scale_goes_with_its_weight_and_says_nothing_without_it(self):
        keys = ['a.weight', 'a.weight_scale', 'b.weight', 'b.weight_scale', 'scaled_fp8', '__metadata__']
        self.assertEqual(forgotten.unread('krea2 model', keys, {'a.weight'}), ['b.weight', 'b.weight_scale'])

    def test_names_that_differ_by_a_number_are_said_once(self):
        names = [f'blocks.{index}.attn1.to_q.weight' for index in range(48)] + ['blocks.0.ff.net.2.bias']
        self.assertEqual(forgotten.grouped(names), ['blocks.*.attn1.to_q.weight (48)', 'blocks.0.ff.net.2.bias'])

    def test_what_is_left_on_purpose_is_so_for_a_reason_and_nothing_else_is(self):
        left = {
            'ltx25 text encoder': ['vision_model.patch_dense.weight', 'hf_asset__chat_template.jinja'],
            'ltx25 video VAE': ['encoder.conv_in.conv.weight', 'decoder.type_emb'],
            'krea2 text encoder': ['model.visual.blocks.0.attn.qkv.weight'],
            'minimax_h3 model': ['rope.inv_freq', 'blocks.3.attn.to_gate_compress.weight'],
            'minimax_h3 video VAE': ['latents_mean', 'decoder.mask_token'],
            'moss_image model': ['rope.bands', 'layers.7.comfy_attention.config'],
            'moss_image text encoder': ['mtp.layers.0.mlp.down_proj.weight', 'model.visual.merger.norm.bias'],
            'wan image encoder': ['visual_projection.weight', 'vision_model.embeddings.position_ids'],
            'seedvr2 model': ['blocks.0.attn.rope.rope.freqs', 'negative_conditioning'],
        }
        for kind, names in left.items():
            self.assertEqual(forgotten.unread(kind, names, set()), [], kind)
        # The layers a model computes with are never among them.
        layers = ['blocks.0.attn.proj.weight', 'model.layers.0.mlp.up_proj.weight', 'decoder.conv_in.weight',
                  'transformer_blocks.0.attn1.to_q.weight', 'prompt_adaln_single.linear.weight', 'txt_in.weight']
        for kind, reasons in forgotten.LEFT.items():
            self.assertEqual(forgotten.unread(kind, layers, set()), layers, kind)
            for pattern, reason in reasons:
                re.compile(pattern)
                self.assertGreater(len(reason), 15, pattern)

    def test_every_kind_is_said_by_a_loader_and_every_loader_says_one_that_is_listed(self):
        said = set()
        for path in (*RUNNER.glob('models/*.py'), *RUNNER.glob('pipelines/*.py')):
            said.update(re.findall(r"forgotten\.built\(\s*'([^']+)'", path.read_text(encoding='utf-8')))
        self.assertEqual(said, set(forgotten.LEFT))
        with self.assertRaises(KeyError):
            forgotten.built('another model', 'a file')

    def test_a_generation_writes_it_in_its_journal(self):
        from types import SimpleNamespace

        from runner import engine

        path = file(self.folder, ['a.weight', 'forgotten.weight'])

        def generate(job, config, progress):
            forgotten.built('krea2 model', str(path), ['a.weight', 'forgotten.weight'], read=['a.weight'])
            return dict(path='picture.png')

        config = dict(cacheRoot=str(Path(self.folder) / 'cache'), outputRoot=self.folder)
        with (
            mock.patch.object(engine, 'preflight'),
            mock.patch.object(engine, 'pipeline', return_value=SimpleNamespace(generate=generate)),
            mock.patch.object(engine, 'validate_config', side_effect=lambda value: value),
            mock.patch.object(engine, 'sweep'),
            mock.patch.object(engine, '_kept', return_value=None),
            mock.patch.object(engine, '_vram_ceiling', return_value=False),
        ):
            engine._generate(dict(id='1', pipeline='krea2', parameters={}), config, lambda **_: None)
        lines = (Path(self.folder) / 'generation-journal.jsonl').read_text(encoding='utf-8').splitlines()
        events = [json.loads(line) for line in lines]
        self.assertEqual([event['event'] for event in events], ['start', 'weights not read', 'done'])
        self.assertEqual((events[1]['file'], events[1]['names']), (path.name, ['forgotten.weight']))


if __name__ == '__main__':
    unittest.main()
