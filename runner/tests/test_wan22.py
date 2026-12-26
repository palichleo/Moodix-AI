import tempfile
import unittest
import weakref
from contextlib import ExitStack
from pathlib import Path
from unittest import mock

import torch

from runner.models import wan22, wan_block
from runner.pipelines import wan22 as pipeline
from runner.video import scail

TEXT = 32
CUDA = torch.cuda.is_available()


def small(head=12, wide=48):
    """One of the two transformers of Wan 2.2 with two small blocks, weights drawn at random."""
    from diffusers import WanTransformer3DModel

    torch.manual_seed(0)
    return WanTransformer3DModel(
        num_attention_heads=2,
        attention_head_dim=head,
        in_channels=wan22.STREAM_CHANNELS,
        out_channels=wan22.LATENT_CHANNELS,
        text_dim=TEXT,
        freq_dim=16,
        ffn_dim=wide,
        num_layers=2,
        rope_max_seq_len=256,
    ).eval()


def header(kind='HIGH', channels=wan22.STREAM_CHANNELS):
    """The header of one of the two files in ComfyUI's layout, sizes taken from the model itself
    (and from the user's own files of 19/11: INT8 weights with their scale and their note)."""
    shapes = {name: list(parameter.shape) for name, parameter in wan22.architecture().named_parameters()}
    found = {'__metadata__': {'format': 'pt', 'model_type': 'Wan2_2-I2V-A14B-' + kind}}

    def tensor(key, quantised=False):
        found[key] = dict(dtype='I8' if quantised else 'F32', shape=shapes[wan22.renamed(key)])
        if quantised:
            found[key + '_scale'] = dict(dtype='F32', shape=[])
            found[key.removesuffix('.weight') + '.comfy_quant'] = dict(dtype='U8', shape=[64])

    for index in range(wan22.LAYERS):
        block = f'blocks.{index}.'
        tensor(block + 'modulation')
        for name in ('self_attn.q', 'self_attn.k', 'self_attn.v', 'self_attn.o', 'ffn.0', 'ffn.2'):
            tensor(block + name + '.weight', quantised=True)
            tensor(block + name + '.bias')
        for name in ('q', 'k', 'v', 'o'):
            tensor(block + 'cross_attn.' + name + '.weight', quantised=True)
            tensor(block + 'cross_attn.' + name + '.bias')
        for name in ('self_attn.norm_q', 'self_attn.norm_k', 'cross_attn.norm_q', 'cross_attn.norm_k'):
            tensor(block + name + '.weight')
        tensor(block + 'norm3.weight')
        tensor(block + 'norm3.bias')
    for name in ('time_embedding.0', 'time_embedding.2', 'time_projection.1', 'text_embedding.0', 'text_embedding.2'):
        tensor(name + '.weight', quantised=True)
        tensor(name + '.bias')
    for name in ('head.head', 'patch_embedding'):
        tensor(name + '.weight')
        tensor(name + '.bias')
    tensor('head.modulation')
    found['patch_embedding.weight']['shape'][1] = channels
    return found


class ForwardTests(unittest.TestCase):
    def given(self, frames=3, height=8, width=8):
        torch.manual_seed(1)
        return dict(
            latents=torch.randn(1, 16, frames, height, width),
            timestep=torch.tensor([500]),
            text=torch.randn(1, wan22.TEXT_TOKENS, TEXT),
            condition=torch.randn(1, 20, frames, height, width),
        )

    def test_a_pass_is_diffusers_own_computation_on_the_latents_beside_what_is_given(self):
        model, given = small(), self.given()
        with torch.no_grad():
            ours = wan22.forward(model, **given)
            theirs = model(
                hidden_states=torch.cat([given['latents'], given['condition']], dim=1),
                timestep=given['timestep'],
                encoder_hidden_states=given['text'],
                return_dict=False,
            )[0]
            kept = wan22.forward(model, **given, rotary=wan22.positions(model, (1, 36, 3, 8, 8)))
        self.assertEqual(tuple(ours.shape), (1, 16, 3, 8, 8))
        self.assertLess((ours - theirs).abs().max().item(), 1e-5)
        # The positions computed once for every step are those of each pass.
        self.assertEqual((kept - ours).abs().max().item(), 0)
        with self.assertRaisesRegex(ValueError, '512 text tokens'):
            wan22.forward(model, **dict(given, text=given['text'][:, :100]))

    def test_the_image_and_the_prompt_both_reach_the_video(self):
        model, given = small(), self.given()
        with torch.no_grad():
            plain = wan22.forward(model, **given)
            other_image = wan22.forward(model, **dict(given, condition=given['condition'] + 1))
            other_text = wan22.forward(model, **dict(given, text=given['text'] + 1))
        self.assertGreater((other_image - plain).abs().max().item(), 1e-3)
        self.assertGreater((other_text - plain).abs().max().item(), 1e-3)

    @unittest.skipUnless(CUDA, 'the fused kernels run on the GPU')
    def test_with_fused_blocks_the_video_is_the_same_within_the_rounding(self):
        model = small(head=128, wide=512).to('cuda', torch.bfloat16)
        kind = dict(device='cuda', dtype=torch.bfloat16)
        torch.manual_seed(1)
        given = dict(
            latents=torch.randn(1, 16, 2, 16, 16, **kind),
            timestep=torch.tensor([500], device='cuda'),
            text=torch.randn(1, 512, TEXT, **kind),
            condition=torch.randn(1, 20, 2, 16, 16, **kind),
        )
        with torch.no_grad():
            exact = wan22.forward(model, **given).float()
            self.assertEqual(wan_block.fuse(model, int8_attention=False), (True, False))
            fused = wan22.forward(model, **given).float()
        self.assertEqual(tuple(fused.shape), (1, 16, 2, 16, 16))
        self.assertLess(((fused - exact).norm() / exact.norm()).item(), 0.02)


class GivenTests(unittest.TestCase):
    def test_the_first_latent_frame_is_marked_given_and_the_others_to_draw(self):
        latents = torch.randn(1, 16, 5, 4, 6)
        found = wan22.given(latents)
        self.assertEqual(tuple(found.shape), (1, 20, 5, 4, 6))
        self.assertTrue((found[:, :4, 0] == 1).all())
        self.assertTrue((found[:, :4, 1:] == 0).all())
        # The marks first, the latents of the image after: the order the model was trained with.
        self.assertTrue((found[:, 4:] == latents).all())

    def test_the_video_given_is_the_start_image_then_grey(self):
        picture = torch.rand(3, 16, 32) * 2 - 1
        video = pipeline.start_video(picture, 9)
        self.assertEqual(tuple(video.shape), (1, 3, 9, 16, 32))
        self.assertTrue((video[0, :, 0] == picture).all())
        self.assertTrue((video[0, :, 1:] == 0).all())


class LayoutTests(unittest.TestCase):
    def test_every_tensor_of_the_file_has_its_place_in_the_model(self):
        found = header()
        names = wan22.validate_layout(found)
        self.assertEqual(names['blocks.7.attn2.to_k.weight'], ('model', 'blocks.7.cross_attn.k.weight', None))
        self.assertEqual(names['blocks.0.norm2.bias'], ('model', 'blocks.0.norm3.bias', None))
        self.assertEqual(names['scale_shift_table'], ('model', 'head.modulation', None))
        self.assertEqual(names['proj_out.weight'], ('model', 'head.head.weight', None))
        self.assertEqual(found['patch_embedding.weight']['shape'], [5120, 36, 1, 2, 2])
        # What a quantised weight stores beside itself is the pool's to read, not a tensor of the model.
        self.assertFalse(any(key.endswith(('weight_scale', 'comfy_quant')) for _, key, _ in names.values()))

    def test_another_wan_model_is_refused_by_what_it_is(self):
        for channels, said in ((16, 'texte vers vidéo'), (48, '5B')):
            with self.assertRaisesRegex(ValueError, said):
                wan22.validate_layout(header(channels=channels))
        earlier = dict(header(), **{'img_emb.proj.0.weight': dict(dtype='F32', shape=[1280])})
        with self.assertRaisesRegex(ValueError, 'Wan 2.1'):
            wan22.validate_layout(earlier)
        with self.assertRaisesRegex(ValueError, 'couche d’entrée'):
            wan22.validate_layout({'__metadata__': {}, 'weight': dict(dtype='F32', shape=[1])})
        lacking = {key: value for key, value in header().items() if not key.startswith('blocks.39.')}
        with self.assertRaisesRegex(ValueError, 'missing blocks.39'):
            wan22.validate_layout(lacking)
        with self.assertRaisesRegex(ValueError, 'Unsupported Wan 2.2 tensor: blocks.0.face_adapter.weight'):
            wan22.validate_layout(dict(header(), **{'blocks.0.face_adapter.weight': dict(dtype='F16', shape=[1])}))

    def test_a_file_says_which_of_the_two_models_it_is(self):
        self.assertEqual(wan22.expert(header('HIGH')), 'high')
        self.assertEqual(wan22.expert(header('LOW')), 'low')
        # A file that says nothing of itself is told by its name; neither: nobody knows.
        silent = {'__metadata__': {'format': 'pt'}}
        self.assertEqual(wan22.expert(silent, 'D:\\models\\wan2.2_i2v_low_noise_14B_fp16.safetensors'), 'low')
        self.assertEqual(wan22.expert(silent, '/models/Wan2_2-I2V-A14B-HIGH_bf16.safetensors'), 'high')
        self.assertIsNone(wan22.expert(silent, '/models/high/wan22_a.safetensors'))
        self.assertIsNone(wan22.expert(silent, '/models/wan22_high_then_low.safetensors'))
        self.assertIsNone(wan22.expert({}, ''))
        # (0.6.139) A step LoRA says nothing of itself: its name alone tells, as a word of its own.
        # « flow », « slow », « lowvram » are no word about the model: a LoRA named so is not taken
        # for the other model's and refused.
        for name, said in (
            ('wan2.2_i2v_lightning_4steps_rank64_high_noise.safetensors', 'high'),
            ('wan2.2_i2v_lightning_4steps_rank64_low_noise.safetensors', 'low'),
            ('Wan22-Lightning-I2V-HighNoise-rank64.safetensors', 'high'),
            ('wan22 low noise.safetensors', 'low'),
            ('wan22_high_lowvram.safetensors', 'high'),
            ('wan22_flow_lightning_high.safetensors', 'high'),
            ('wan22_flow_lightning.safetensors', None),
            ('slow_motion_wan22.safetensors', None),
            ('highlights_wan22.safetensors', None),
            # (0.6.380) « low » and « high » said of the card or of the picture tell nothing of the noise.
            ('wan22_i2v_14B_low_vram.safetensors', None),
            ('wan22_i2v_14B_low-res.safetensors', None),
            ('wan22_i2v_14B_low memory.safetensors', None),
            ('wan22_i2v_14B_high_resolution.safetensors', None),
            ('wan22_i2v_high_noise_14B_low_vram.safetensors', 'high'),
            ('wan22_low_noise_high_res.safetensors', 'low'),
            # The files given with the application, and a word that only begins like one of those.
            ('wan2.2_i2v_high_int8_convrot.safetensors', 'high'),
            ('wan2.2_i2v_low_int8_convrot.safetensors', 'low'),
            ('wan22_i2v_low_rescaled.safetensors', 'low'),
        ):
            self.assertEqual(wan22.expert({}, 'D:\\loras\\' + name), said, name)


def job(**changes):
    parameters = dict(prompt='a', seed=1, width=768, height=448, steps=20, frames=81, fps=16)
    parameters.update(changes.pop('parameters', {}))
    roles = changes.pop('roles', ('start_image',))
    return dict(
        parameters=parameters,
        components=changes.pop('components', {}),
        loras=[],
        references=[dict(input=role, role=role, path=changes.get('image', 'C:/' + role)) for role in roles],
    )


class RuleTests(unittest.TestCase):
    def test_what_the_engine_takes_when_a_job_says_nothing_is_what_the_application_ships(self):
        import json

        from runner.registry import families, validate_job

        root = Path(__file__).resolve().parents[1]
        manifest = families()['wan22']
        shipped = [json.loads(path.read_text(encoding='utf-8')) for path in sorted((root / 'workflows').glob('*.json'))]
        (workflow,) = [item for item in shipped if item['pipeline'] == 'wan22']
        for made in (workflow['parameters'], manifest['template']['parameters']):
            self.assertEqual(made['negative_prompt']['value'], pipeline.AVOIDED)
            self.assertEqual(
                [made[name]['value'] for name in ('steps', 'cfg', 'shift', 'fps', 'step_lora_strength')],
                [pipeline.STEPS, pipeline.GUIDANCE, pipeline.SHIFT, pipeline.FPS, pipeline.LORA_STRENGTH],
            )
        # (0.6.139) Shipped with its step LoRAs, one for each model: four steps, two each, and no
        # guidance. Both files are asked for, as the two models are, and each is named for its model.
        self.assertEqual((pipeline.STEPS, pipeline.GUIDANCE), (4, 1.0))
        plan = pipeline.experts(scail.sigmas(pipeline.STEPS, pipeline.SHIFT))
        self.assertEqual(plan, ['high', 'high', 'low', 'low'])
        for kind, name in pipeline.LORAS.items():
            self.assertTrue(manifest['components'][name]['required'], name)
            self.assertEqual(manifest['components'][name]['folder'], 'loras')
            self.assertEqual(wan22.expert({}, workflow['components'][name]['file']), kind)
        # The job the application sends for it is one the engine takes.
        folder = Path.cwd()
        sent = dict(
            schemaVersion=1,
            id='job',
            pipeline='wan22',
            mediaType='video',
            workflowId=workflow['id'],
            workflowDigest='b' * 64,
            parameters=dict(
                prompt='a fox', negative_prompt=pipeline.AVOIDED, seed=1, width=768, height=448, steps=20, cfg=3.5,
                shift=5, frames=81, fps=16,
            ),
            components={name: str(folder / (name + '.safetensors')) for name in manifest['components']},
            loras=[],
            references=[dict(input='start', role='start_image', path=str(folder / 'start.png'))],
        )
        self.assertIs(validate_job(sent), sent)
        for wrong in (dict(frames=80), dict(fps=24), dict(width=1296), dict(steps=3), dict(cfg=0.5)):
            with self.assertRaises(ValueError, msg=wrong):
                validate_job(dict(sent, parameters=dict(sent['parameters'], **wrong)))
        with self.assertRaises(ValueError):
            validate_job(dict(sent, references=[]))

    def test_a_job_the_model_cannot_draw_is_refused(self):
        pipeline.check(job(), None)
        pipeline.check(job(parameters=dict(width=832, height=480, frames=5)), None)
        for wrong in (
            dict(parameters=dict(width=776)),
            dict(parameters=dict(height=450)),
            dict(parameters=dict(frames=80)),
            dict(parameters=dict(frames=1)),
            dict(roles=()),
            dict(roles=('start_image', 'start_image')),
        ):
            with self.assertRaises(ValueError):
                pipeline.check(job(**wrong), None)

    def test_the_two_files_swapped_are_refused_before_anything_is_loaded(self):
        from PIL import Image

        with tempfile.TemporaryDirectory() as folder:
            image = str(Path(folder) / 'start.png')
            Image.new('RGB', (8, 8)).save(image)
            headers = {'C:/high.safetensors': header('HIGH'), 'C:/low.safetensors': header('LOW')}
            with mock.patch('runner.models.headers.header', headers.get):
                right = dict(model='C:/high.safetensors', modelLow='C:/low.safetensors')
                pipeline.preflight(job(components=right, image=image), {})
                swapped = dict(model='C:/low.safetensors', modelLow='C:/high.safetensors')
                said = '« bruit fort » de Wan 2.2 est celui du modèle « bruit faible »'
                with self.assertRaisesRegex(ValueError, said):
                    pipeline.preflight(job(components=swapped, image=image), {})
                twice = dict(model='C:/high.safetensors', modelLow='C:/high.safetensors')
                said = '« bruit faible » de Wan 2.2 est celui du modèle « bruit fort »'
                with self.assertRaisesRegex(ValueError, said):
                    pipeline.preflight(job(components=twice, image=image), {})
                # An image cut short (a copy that did not finish) stops the job here too: its first
                # bytes say a picture, the rest is not there.
                whole = Path(folder) / 'whole.png'
                Image.effect_noise((64, 64), 60).convert('RGB').save(whole)
                broken = str(Path(folder) / 'broken.png')
                Path(broken).write_bytes(whole.read_bytes()[: whole.stat().st_size // 2])
                with Image.open(broken) as opened:
                    self.assertEqual(opened.size, (64, 64))
                with self.assertRaises(Exception):
                    pipeline.preflight(job(components=right, image=broken), {})


LORA = 'diffusion_model.blocks.{}.{}.{}'


def lora_header(layers=('self_attn.q', 'cross_attn.k', 'ffn.0'), blocks=(0, 39), more=None):
    """The header of a step LoRA as lightx2v writes it: for a layer, an alpha and two matrices."""
    found, model = {}, header()
    for block in blocks:
        for layer in layers:
            wide, narrow = model[f'blocks.{block}.{layer}.weight']['shape']
            found[LORA.format(block, layer, 'alpha')] = dict(dtype='I64', shape=[])
            found[LORA.format(block, layer, 'lora_down.weight')] = dict(dtype='F32', shape=[64, narrow])
            found[LORA.format(block, layer, 'lora_up.weight')] = dict(dtype='F32', shape=[wide, 64])
    found.update(more or {})
    return found


class StepLoraTests(unittest.TestCase):
    HIGH, LOW = 'C:/loras/lightning_high_noise.safetensors', 'C:/loras/lightning_low_noise.safetensors'

    def test_each_model_has_its_step_lora_at_the_strength_set(self):
        both = dict(stepLora=self.HIGH, stepLoraLow=self.LOW)
        self.assertEqual(pipeline.lora_of(job(components=both), 'high'), dict(path=self.HIGH, strength=1.0))
        self.assertEqual(pipeline.lora_of(job(components=both), 'low'), dict(path=self.LOW, strength=1.0))
        weaker = job(components=both, parameters=dict(step_lora_strength=0.6))
        self.assertEqual(pipeline.lora_of(weaker, 'low'), dict(path=self.LOW, strength=0.6))
        # At 0 they are left out, as when a job has none: the official recipe, its steps, its guidance.
        off = job(components=both, parameters=dict(step_lora_strength=0))
        for without in (off, job(), job(components=dict(stepLora=''))):
            self.assertIsNone(pipeline.lora_of(without, 'high'))
            self.assertIsNone(pipeline.lora_of(without, 'low'))
        one = job(components=dict(stepLora=self.HIGH))
        self.assertEqual(pipeline.lora_of(one, 'high')['path'], self.HIGH)
        self.assertIsNone(pipeline.lora_of(one, 'low'))

    def test_a_step_lora_is_checked_against_its_model_before_anything_is_loaded(self):
        from PIL import Image

        with tempfile.TemporaryDirectory() as folder:
            image = str(Path(folder) / 'start.png')
            Image.new('RGB', (8, 8)).save(image)
            headers = {'C:/high.safetensors': header('HIGH'), 'C:/low.safetensors': header('LOW')}
            headers.update({self.HIGH: lora_header(), self.LOW: lora_header()})
            read = []

            def lookup(path):
                read.append(path)
                return headers[path]

            def made(high, low=self.LOW, **parameters):
                components = dict(model='C:/high.safetensors', modelLow='C:/low.safetensors')
                components.update(stepLora=high, stepLoraLow=low)
                return job(components=components, image=image, parameters=parameters)

            with mock.patch('runner.models.headers.header', lookup):
                pipeline.preflight(made(self.HIGH), {})
                self.assertEqual(sorted(set(read)), sorted(headers))
                # The two swapped: the clip would be drawn all the same, badly. Said by their names.
                said = 'LoRA d’étapes choisi pour le modèle « bruit {} » de Wan 2.2 est celui du modèle « bruit {} »'
                with self.assertRaisesRegex(ValueError, said.format('fort', 'faible')):
                    pipeline.preflight(made(self.LOW, self.HIGH), {})
                with self.assertRaisesRegex(ValueError, said.format('faible', 'fort')):
                    pipeline.preflight(made(self.HIGH, self.HIGH), {})
                # A name that tells nothing is taken as it is given.
                headers['C:/loras/steps.safetensors'] = lora_header()
                pipeline.preflight(made('C:/loras/steps.safetensors'), {})
                # A LoRA of another model (Wan 2.1 reads its image in layers this one lacks), another
                # kind of adapter, a file that is no LoRA of Wan: refused here, by what is wrong.
                other = LORA.format(0, 'cross_attn.k_img', 'lora_down.weight')
                other = {other: dict(dtype='F32', shape=[64, 5120])}
                headers['C:/loras/wan21_high.safetensors'] = lora_header(more=other)
                with self.assertRaisesRegex(ValueError, 'unsupported or orphan tensors .*k_img'):
                    pipeline.preflight(made('C:/loras/wan21_high.safetensors'), {})
                lokr = {'diffusion_model.blocks.0.self_attn.q.lokr_w1': dict(dtype='F32', shape=[4, 4])}
                headers['C:/loras/lokr_high.safetensors'] = lokr
                with self.assertRaisesRegex(ValueError, 'LoKr'):
                    pipeline.preflight(made('C:/loras/lokr_high.safetensors'), {})
                krea = {'transformer.single.0.lora_A.weight': dict(dtype='F32', shape=[8, 64])}
                headers['C:/loras/krea_high.safetensors'] = krea
                with self.assertRaisesRegex(ValueError, 'none of its layers belongs to this model'):
                    pipeline.preflight(made('C:/loras/krea_high.safetensors'), {})
                # What a step LoRA adds to a bias is taken with its pairs (the older ones carry one a layer).
                bias = {'diffusion_model.blocks.0.self_attn.q.diff_b': dict(dtype='F32', shape=[5120])}
                headers['C:/loras/older_high.safetensors'] = lora_header(more=bias)
                pipeline.preflight(made('C:/loras/older_high.safetensors'), {})
                # Left out (strength 0), they are not even read: files that are gone stop nothing.
                del read[:]
                pipeline.preflight(made('C:/gone.safetensors', 'C:/gone.safetensors', step_lora_strength=0), {})
                self.assertEqual(sorted(read), ['C:/high.safetensors', 'C:/low.safetensors'])

    def test_a_model_is_opened_with_its_own_step_lora_and_closes_it_with_itself(self):
        from contextlib import contextmanager

        opened, closed, pools, differences, done = [], [], [], [], []
        GiB = 1024**3

        @contextmanager
        def open_store(path):
            opened.append(path)
            store = mock.Mock(pinned=False)
            store.gather.side_effect = lambda keys, reserve: done.append(('gather', sorted(keys), reserve)) or 3 * GiB
            store.scatter.side_effect = lambda: done.append('scatter')
            store.keep.side_effect = lambda keys, reserve, spare=(): (
                done.append(('keep', sorted(keys), reserve, sorted(spare))) or 2 * GiB
            )
            yield store
            closed.append('file ' + path)

        def pool(stores, budget, adapters=(), ahead_gib=0):
            made = mock.Mock(stores=stores, adapters=list(adapters), bytes=0, clear=lambda: closed.append('pool'))
            made.known, made.sequence = False, []
            made.applied.return_value = {source: 400 for source, _ in adapters}
            made.streamed.side_effect = lambda margin=0, onward=False: {
                'model': {'far', 'spare'} if onward else {'far'}
            }
            made.staying.return_value = {'model': {'near'}}
            made.preload.side_effect = lambda: done.append('preload')
            made.unhold.side_effect = lambda: done.append('unhold')
            made.prime.side_effect = lambda sequence: done.append(('prime', list(sequence))) or len(sequence)
            pools.append(made)
            return made

        def add(model, made, source, strength):
            differences.append((source, strength))
            return 3

        for patch in (
            mock.patch('runner.models.residency.open_store', open_store),
            mock.patch('runner.models.pool.WeightPool', pool),
            mock.patch('runner.models.pool.load_streamed', lambda architecture, names, made: 'model'),
            mock.patch('runner.models.wan22.architecture', lambda: None),
            mock.patch('runner.models.wan_block.fuse', lambda model: (40, True)),
            mock.patch('runner.models.wan_scail2.add_differences', add),
            mock.patch('runner.models.residency.RESIDENCY.forget', lambda path: closed.append('ram ' + path)),
            mock.patch.dict(pipeline._ORDER, {}, clear=True),
        ):
            patch.start()
            self.addCleanup(patch.stop)
        expert = pipeline._Expert('high', 'C:/high.safetensors', {}, dict(path=self.HIGH, strength=0.8))
        facts = expert.open(6.0).facts
        self.assertEqual(opened, ['C:/high.safetensors', self.HIGH])
        self.assertEqual((sorted(pools[0].stores), pools[0].adapters), (['lora', 'model'], [('lora', 0.8)]))
        # Its pairs are applied as the model runs (the pool); what it adds to biases once, here.
        self.assertEqual(differences, [('lora', 0.8)])
        self.assertEqual((facts['lora_layers'], facts['lora_differences']), ({'lora': 400}, 3))
        # (0.6.174) What stays on the GPU is read from the file in one go, laid there, and leaves the
        # RAM; only then does what every step copies go to locked RAM (both at once: no faster than
        # before, measured), from where the layer that did not fit is taken again. The first model
        # of a session has no order to take from another.
        reserve = pipeline.RAM_RESERVE_GIB * GiB
        self.assertEqual(
            done,
            [
                ('gather', ['near'], reserve),
                'preload',
                'scatter',
                ('keep', ['far'], reserve, ['far', 'spare']),
                'unhold',
                ('prime', []),
            ],
        )
        self.assertEqual((facts['gathered_gib'], facts['locked_ram_gib'], facts['primed_layers']), (3.0, 2.0, 0))
        # Once it has run, the order of its layers is kept for the model opened next.
        pools[0].known, pools[0].sequence = True, ['first layer', 'second layer']
        expert.close()
        self.assertEqual(pipeline._ORDER, {'sequence': ['first layer', 'second layer']})
        # Both files closed before the RAM they held is given back: the model's, then its LoRA's.
        self.assertEqual(closed[0], 'pool')
        self.assertEqual(sorted(closed[1:3]), sorted(['file ' + self.HIGH, 'file C:/high.safetensors']))
        self.assertEqual(closed[3:], ['ram C:/high.safetensors', 'ram ' + self.HIGH])
        # Without one: the model alone, nothing applied, nothing more to give back.
        del opened[:], closed[:], differences[:], done[:]
        alone = pipeline._Expert('low', 'C:/low.safetensors', {})
        facts = alone.open(6.0).facts
        self.assertEqual((opened, pools[1].adapters, differences), (['C:/low.safetensors'], [], []))
        self.assertEqual((facts['lora_layers'], facts['lora_differences']), ({}, 0))
        # The other model takes the order the first one ran its layers in: its first pass sends them ahead.
        self.assertEqual((done[-1], facts['primed_layers']), (('prime', ['first layer', 'second layer']), 2))
        alone.close()
        self.assertEqual(closed, ['pool', 'file C:/low.safetensors', 'ram C:/low.safetensors'])
        # (It did not run: the order kept is still the first one's.)
        self.assertEqual(pipeline._ORDER, {'sequence': ['first layer', 'second layer']})


class ExpertTests(unittest.TestCase):
    def test_a_model_that_closes_gives_back_what_it_held_in_ram_for_the_other_one(self):
        closed = []
        expert = pipeline._Expert('high', 'C:/models/high.safetensors', {})
        expert.model = object()
        expert.pool = mock.Mock(clear=lambda: closed.append('pool'), known=False)
        expert.stack = mock.Mock(close=lambda: closed.append('file'))
        with (
            mock.patch('runner.models.residency.RESIDENCY.forget', lambda path: closed.append(path)),
            mock.patch.dict(pipeline._ORDER, {}, clear=True),
        ):
            expert.close()
            # (A model that did not run has no order of its layers to leave.)
            self.assertEqual(pipeline._ORDER, {})
        # After its file is closed: an arena still read from is not let go.
        self.assertEqual(closed, ['pool', 'file', 'C:/models/high.safetensors'])
        self.assertEqual((expert.model, expert.pool, expert.stack), (None, None, None))


class DecoderTests(unittest.TestCase):
    def test_the_decoder_works_in_float16_with_its_convolutions_channels_last_or_says_it_could_not(self):
        # (0.6.174) Measured on 21/11, 81 frames at 768 x 448: 8.3 s where bfloat16 took 9.2, and each
        # value of a pixel 0.03 away from the float32 decoding where bfloat16's were 0.22 away.
        from runner.models import wan_vae

        vae = torch.nn.Sequential(torch.nn.Conv3d(2, 3, 3), torch.nn.GroupNorm(1, 3)).to(torch.bfloat16)
        latents = torch.zeros(1, 2, 3, 4, 5)
        seen = []

        def decode(given, values):
            last = given[0].weight.is_contiguous(memory_format=torch.channels_last_3d)
            seen.append((next(given.parameters()).dtype, last))
            return made

        with mock.patch.object(wan_vae, 'decode', decode):
            made = torch.ones(1, 3, 9, 32, 40)
            self.assertIs(wan_vae.decode16(vae, latents), made)
            self.assertEqual(seen, [(torch.float16, True)])
            # (Its other weights follow in float16; only convolutions have channels to lay last.)
            self.assertEqual({parameter.dtype for parameter in vae.parameters()}, {torch.float16})
            # A value float16 could not hold: None, for the caller to decode as before.
            for bad in (float('nan'), float('inf')):
                made = torch.ones(1, 3, 9, 32, 40)
                made[0, 1, 4, 3, 2] = bad
                self.assertIsNone(wan_vae.decode16(vae, latents))


class SamplingTests(unittest.TestCase):
    def test_generation_releases_video_memory_between_stages(self):
        from runner.models import wan_vae

        job = dict(
            parameters=dict(width=32, height=32, frames=5, steps=2, seed=6, cfg=1, prompt='sky', fps=24),
            components=dict(model='high', modelLow='low', textEncoder='text', vae='vae'),
            references=[dict(role='start_image', path='image')],
        )
        for cached in (False, True):
            with self.subTest(cached=cached):
                rotary_refs = []
                events = []
                attempts = iter((False, True, True))
                assert_released = self.assertIsNone
                image_latents = torch.zeros(1, wan22.LATENT_CHANNELS, 2, 4, 4)

                class VAE:
                    device = 'cuda'

                    def to(self, device):
                        self.device = device
                        events.append(device)
                        return self

                def load(_):
                    events.append('load')
                    return VAE()

                def decode(vae, _):
                    self.assertEqual(vae.device, 'cuda')
                    events.append('decode')
                    return torch.zeros(1, 3, 5, 4, 4)

                class Expert:
                    model = seen = None
                    pool = mock.Mock(**{'summary.return_value': {}})
                    facts = {}

                    def __init__(self, kind, *_):
                        self.kind = kind

                    def open(self, _):
                        self.model = object()
                        events.append(f'open {self.kind}')
                        return self

                    def close(self):
                        self.model = None
                        assert_released(rotary_refs[-1]())
                        events.append(f'close {self.kind}')

                def positions(*_):
                    table = torch.zeros(1)
                    rotary_refs.append(weakref.ref(table))
                    return table, table

                def forward(_, latents, *_args):
                    if not next(attempts):
                        raise torch.OutOfMemoryError()
                    return torch.zeros_like(latents)

                original_to = torch.Tensor.to
                original_tensor = torch.tensor

                def cpu_to(tensor, *args, **kwargs):
                    if kwargs.get('device') == 'cuda':
                        kwargs['device'] = 'cpu'
                    return original_to(tensor, *args, **kwargs)

                def cpu_tensor(values, *args, **kwargs):
                    if kwargs.get('device') == 'cuda':
                        kwargs['device'] = 'cpu'
                    return original_tensor(values, *args, **kwargs)

                mocks = {
                    'torch.cuda.is_available': lambda: True,
                    'torch.cuda.reset_peak_memory_stats': lambda: None,
                    'torch.cuda.empty_cache': lambda: None,
                    'torch.cuda.memory_allocated': lambda: 0,
                    'torch.cuda.max_memory_allocated': lambda: 0,
                    'torch.Tensor.to': cpu_to,
                    'torch.Tensor.cuda': lambda tensor: tensor,
                    'torch.tensor': cpu_tensor,
                    'runner.models.headers.header': lambda path: path,
                    'runner.models.pool.require': lambda *_: None,
                    'runner.hardware.free_bytes': lambda _: 64 * 1024**3,
                    'runner.pipelines.ltx25.memory': lambda: {},
                    'runner.pipelines.wan_scail2.read_image': lambda _: torch.zeros(3, 32, 32),
                    'runner.video.scail.cover': lambda picture, *_: picture,
                    'runner.video.scail.sigmas': lambda *_: [1.0, 0.5, 0.0],
                    'runner.video.export.save_video': lambda pixels, *_: pixels.shape,
                    'runner.preview.send': lambda *_: None,
                }
                with ExitStack() as stack:
                    for target, replacement in mocks.items():
                        stack.enter_context(mock.patch(target, replacement))
                    stack.enter_context(
                        mock.patch.multiple(
                            pipeline,
                            check=lambda *_: None,
                            texts=lambda *_: ([torch.zeros(1, 1, TEXT)], False),
                            start_latents=lambda *args: (image_latents if cached else args[-1](), cached),
                            _Expert=Expert,
                        )
                    )
                    stack.enter_context(
                        mock.patch.multiple(
                            wan22, validate_layout=lambda *_, **kw: 'small', positions=positions, forward=forward
                        )
                    )
                    stack.enter_context(
                        mock.patch.multiple(wan_vae, load=load, encode=lambda *_: image_latents, decode16=decode)
                    )
                    self.assertEqual(pipeline.generate(job, {}, lambda **_: None), (5, 4, 4, 3))

                sampling = ['open high', 'close high', 'open high', 'close high', 'open low', 'close low']
                expected = sampling + ['load', 'decode'] if cached else ['load', 'cpu', *sampling, 'cuda', 'decode']
                self.assertEqual(events, expected)

    def test_the_high_noise_model_draws_while_the_noise_is_nine_tenths_or_more(self):
        # The official 40 steps at a shift of 5: fifteen, then twenty-five.
        for steps, shift, high in ((40, 5, 15), (20, 5, 8), (20, 8, 10), (4, 5, 2)):
            plan = pipeline.experts(scail.sigmas(steps, shift))
            self.assertEqual(len(plan), steps)
            self.assertEqual(plan, ['high'] * high + ['low'] * (steps - high), (steps, shift))
        self.assertEqual(pipeline.experts([1.0, 0.9, 0.89, 0.0]), ['high', 'high', 'low'])
        self.assertEqual(pipeline.experts([1.0, 0.5, 0.0], boundary=0.4), ['high', 'high'])

    def test_a_step_reads_the_prompt_then_what_to_avoid_and_goes_further_from_it(self):
        asked = []

        def predict(words):
            asked.append(words)
            return torch.full((1, 2), 3.0 if words == 'prompt' else 1.0, dtype=torch.bfloat16)

        moved = pipeline.guided(predict, 'prompt', 'avoided', 3.5)
        self.assertEqual(asked, ['prompt', 'avoided'])
        self.assertEqual(moved.dtype, torch.float32)
        self.assertTrue((moved == 1 + 3.5 * 2).all())
        # Without guidance: the prompt alone, one pass.
        asked.clear()
        self.assertTrue((pipeline.guided(predict, 'prompt', None, 1.0) == 3).all())
        self.assertEqual(asked, ['prompt'])

    def test_the_prompt_and_what_to_avoid_are_read_in_one_load_of_the_encoder_then_kept(self):
        loads = []

        def encode(path, prompts, progress):
            loads.append(list(prompts))
            return [torch.full((1, 512, 4), float(len(words)), dtype=torch.bfloat16) for words in prompts]

        with tempfile.TemporaryDirectory() as folder:
            encoder = Path(folder) / 'umt5.safetensors'
            encoder.write_bytes(b'weights')
            config = dict(cacheRoot=folder)
            found, kept = pipeline.texts(config, str(encoder), ['a fox', 'blur'], None, encode)
            self.assertEqual((loads, kept), ([['a fox', 'blur']], 0))
            self.assertEqual([value[0, 0, 0].item() for value in found], [5.0, 4.0])
            # The same words again: nothing is loaded.
            again, kept = pipeline.texts(config, str(encoder), ['a fox', 'blur'], None, encode)
            self.assertEqual((len(loads), kept), (1, 2))
            self.assertTrue(all((a == b).all() for a, b in zip(again, found)))
            # Another prompt: it alone is read, what to avoid is the one kept.
            other, kept = pipeline.texts(config, str(encoder), ['a wolf runs', 'blur'], None, encode)
            self.assertEqual((loads[1:], kept), ([['a wolf runs']], 1))
            self.assertEqual([value[0, 0, 0].item() for value in other], [11.0, 4.0])
            # Another encoder file: what was kept for the first is not read for it.
            encoder.write_bytes(b'other weights')
            pipeline.texts(config, str(encoder), ['a fox'], None, encode)
            self.assertEqual(loads[2:], [['a fox']])

    def test_a_start_image_is_encoded_once_for_a_size_and_a_length_whatever_its_place(self):
        from PIL import Image

        made = []

        def encode():
            made.append(1)
            return torch.full((1, 16, 3, 4, 4), float(len(made)), dtype=torch.bfloat16)

        with tempfile.TemporaryDirectory() as folder:
            vae = Path(folder) / 'vae.safetensors'
            vae.write_bytes(b'vae')
            first, copy, other = (Path(folder) / name for name in ('a.png', 'job-2-copy.png', 'b.png'))
            Image.effect_noise((16, 16), 60).save(first)
            copy.write_bytes(first.read_bytes())
            Image.effect_noise((16, 16), 20).save(other)
            config = dict(cacheRoot=folder)
            found, kept = pipeline.start_latents(config, str(vae), str(first), (768, 448, 81), encode)
            self.assertEqual((len(made), kept, found.dtype), (1, False, torch.bfloat16))
            # The same picture handed over as another file (the copy of the next job): nothing is encoded.
            again, kept = pipeline.start_latents(config, str(vae), str(copy), (768, 448, 81), encode)
            self.assertEqual((len(made), kept), (1, True))
            self.assertTrue((again == found).all())
            # Another length, another size, another picture, another VAE: each is encoded.
            for image, shape in ((first, (768, 448, 49)), (first, (512, 512, 81)), (other, (768, 448, 81))):
                _, kept = pipeline.start_latents(config, str(vae), str(image), shape, encode)
                self.assertFalse(kept, (image.name, shape))
            self.assertEqual(len(made), 4)
            vae.write_bytes(b'another vae')
            self.assertFalse(pipeline.start_latents(config, str(vae), str(first), (768, 448, 81), encode)[1])

    def test_what_was_kept_of_a_photo_read_lying_is_not_taken_for_it_upright(self):
        # (0.6.303) A photo of a phone kept lying, with a note to turn it, was read as it is kept; it is read
        # upright now (runner.media.open_image). Its latents kept before, told by what its file holds, are those
        # of the picture lying: asked again at the same size, they are not found. An image kept upright keeps
        # the key it had: nothing of it is encoded again.
        import hashlib

        from PIL import Image

        from runner.models import conditioning

        def before(vae, image, shape):
            held = hashlib.sha256(image.read_bytes()).hexdigest()
            return conditioning.key('wan22 start image', conditioning.stamp(str(vae)), held, list(shape))

        with tempfile.TemporaryDirectory() as folder:
            vae, upright, lying = (Path(folder) / name for name in ('vae.safetensors', 'made.png', 'phone.jpg'))
            vae.write_bytes(b'vae')
            Image.effect_noise((16, 16), 60).save(upright)
            note = Image.Exif()
            note[0x0112] = 6
            Image.effect_noise((16, 8), 60).convert('RGB').save(lying, exif=note)
            config, shape, encoded = dict(cacheRoot=folder), (448, 768, 81), []
            for image in (upright, lying):
                conditioning.save(config, before(vae, image, shape), {'value': torch.zeros(1, 16, 3, 4, 4)})

            def encode():
                encoded.append(1)
                return torch.ones(1, 16, 3, 4, 4)

            found, kept = pipeline.start_latents(config, str(vae), str(upright), shape, encode)
            self.assertEqual((kept, float(found.sum()), len(encoded)), (True, 0.0, 0))
            found, kept = pipeline.start_latents(config, str(vae), str(lying), shape, encode)
            self.assertEqual((kept, float(found.max()), len(encoded)), (False, 1.0, 1))
            # Kept anew under its own key: found the next time.
            self.assertTrue(pipeline.start_latents(config, str(vae), str(lying), shape, encode)[1])

    def test_latents_that_are_not_all_numbers_stop_the_job_before_the_decoder(self):
        # (0.6.140) One token not a number, and the clip was kept: the picture for five frames, then
        # black to the end. Said as a failure, nothing is kept.
        latents = torch.randn(1, 16, 5, 4, 6)
        self.assertIs(pipeline.whole(latents), latents)
        for wrong in (float('nan'), float('inf'), float('-inf')):
            broken = latents.clone()
            broken[0, 3, 2, 1, 4] = wrong
            with self.assertRaisesRegex(RuntimeError, 'pas des nombres ; elle n’a pas été enregistrée'):
                pipeline.whole(broken)
        # (The whole job runs on the card only: that it looks at its latents is read in its text.)
        self.assertIn('latents = whole(sample(', Path(pipeline.__file__).read_text(encoding='utf-8'))

    def test_euler_steps_down_the_noise_levels_reach_the_video_the_model_points_to(self):
        torch.manual_seed(4)
        target, noise = torch.randn(1, 16, 3, 2, 2), torch.randn(1, 16, 3, 2, 2)
        levels = scail.sigmas(6, 5)
        seen = []

        def direction(latents, index):
            # A model that knows the video: from the latents at this noise level, straight to it.
            return (latents - target) / levels[index]

        found = pipeline.sample(direction, noise, levels, lambda number, estimate: seen.append((number, estimate())))
        self.assertLess((found - target).abs().max().item(), 1e-4)
        self.assertEqual([number for number, _ in seen], [1, 2, 3, 4, 5, 6])
        # What is shown meanwhile: the frame in the middle as the model sees it finished.
        self.assertLess((seen[0][1] - target[0, :, 1]).abs().max().item(), 1e-4)

    def test_a_clip_has_one_token_for_four_latent_points_of_each_latent_frame(self):
        self.assertEqual(pipeline.tokens(81, 448, 768), 21 * 28 * 48)
        self.assertEqual(pipeline.tokens(33, 480, 832), 9 * 30 * 52)
        self.assertGreater(pipeline.working_gib(pipeline.tokens(81, 720, 1280)), 9)


# (0.6.213) Wan 2.2 Fun Camera: the two models of Wan 2.2 trained again to follow a camera, each with an
# adapter. Its six tensors as the two files hold them (their headers read on Hugging Face, 22/11:
# Comfy-Org/Wan_2.2_ComfyUI_Repackaged, wan2.2_fun_camera_{high,low}_noise_14B_fp8_scaled.safetensors).
ADAPTER = {
    'control_adapter.conv.weight': [5120, 1536, 2, 2],
    'control_adapter.conv.bias': [5120],
    'control_adapter.residual_blocks.0.conv1.weight': [5120, 5120, 3, 3],
    'control_adapter.residual_blocks.0.conv1.bias': [5120],
    'control_adapter.residual_blocks.0.conv2.weight': [5120, 5120, 3, 3],
    'control_adapter.residual_blocks.0.conv2.bias': [5120],
}


def camera_header(kind='HIGH'):
    """The header of one of the two files of Fun Camera: Wan 2.2's, and the adapter in 16-bit floats."""
    found = header(kind)
    found.update({key: dict(dtype='BF16', shape=list(shape)) for key, shape in ADAPTER.items()})
    return found


class CameraAdapterTests(unittest.TestCase):
    def test_the_adapter_has_the_six_tensors_of_the_files_under_their_names(self):
        self.assertEqual(wan22.adapter_shapes(), {key: tuple(shape) for key, shape in ADAPTER.items()})
        # 24 channels: the six numbers of a line of sight for each of the four frames of a latent
        # frame; 1536: each 8 x 8 pixels of them folded into channels.
        self.assertEqual(wan22.CAMERA_CHANNELS * wan22.CAMERA_SHRINK**2, ADAPTER['control_adapter.conv.weight'][1])
        self.assertEqual(sum(torch.tensor(shape).prod().item() for shape in ADAPTER.values()) * 2, 1006663680)

    def test_a_file_of_fun_camera_is_not_taken_for_wan_22_nor_wan_22_for_it(self):
        fun, plain = camera_header(), header()
        with self.assertRaisesRegex(ValueError, 'Fun Camera \\(il a un adaptateur de caméra\\), pas Wan 2.2 image'):
            wan22.validate_layout(fun)
        with self.assertRaisesRegex(ValueError, 'sans adaptateur de caméra : Wan 2.2 Caméra'):
            wan22.validate_layout(plain, camera=True)
        # Asked for what it is, it is Wan 2.2's layout: the adapter is no tensor of the model the
        # steps run, it is read beside it by its own names.
        names = wan22.validate_layout(fun, camera=True)
        self.assertEqual(names, wan22.validate_layout(plain))
        self.assertFalse(any(key.startswith('control_adapter.') for _, key, _ in names.values()))
        # One of its tensors gone, one more, another size (an adapter for six channels): said.
        lacking = {key: value for key, value in fun.items() if key != 'control_adapter.residual_blocks.0.conv2.bias'}
        with self.assertRaisesRegex(ValueError, 'missing control_adapter.residual_blocks.0.conv2.bias'):
            wan22.validate_layout(lacking, camera=True)
        more = dict(fun, **{'control_adapter.residual_blocks.1.conv1.weight': dict(dtype='BF16', shape=[1])})
        said = 'Unsupported Wan 2.2 Fun Camera tensor: control_adapter.residual_blocks.1'
        with self.assertRaisesRegex(ValueError, said):
            wan22.validate_layout(more, camera=True)
        other = dict(fun, **{'control_adapter.conv.weight': dict(dtype='BF16', shape=[5120, 384, 2, 2])})
        said = 'Unexpected Wan 2.2 Fun Camera tensor size: control_adapter.conv.weight'
        with self.assertRaisesRegex(ValueError, said):
            wan22.validate_layout(other, camera=True)
        # A file that says nothing of itself is still told high from low by its name.
        self.assertEqual(wan22.expert({}, 'D:\\m\\wan2.2_fun_camera_high_noise_14B_int8_convrot.safetensors'), 'high')
        self.assertEqual(wan22.expert({}, 'D:\\m\\wan2.2_fun_camera_low_noise_14B_int8_convrot.safetensors'), 'low')

    def little(self, width=8):
        """The adapter with 8 channels where the files have 5120, weights drawn at random."""
        torch.manual_seed(5)
        return wan22.camera_adapter(width=width).eval()

    def test_the_adapter_makes_tokens_of_the_lines_of_sight_as_videox_fun_computes_them(self):
        import torch.nn.functional as F

        from runner.video import camera

        adapter = self.little()
        weights = adapter.state_dict()
        self.assertEqual(sorted('control_adapter.' + name for name in weights), sorted(ADAPTER))
        cameras = camera.poses('orbit_left', 9, 2.0)
        with torch.no_grad():
            found = wan22.seen(adapter, cameras, 32, 16)
            # 9 frames are 3 latent frames; 32 x 16 pixels are 4 x 2 of latents, 2 x 1 tokens.
            self.assertEqual((tuple(found.shape), found.dtype), ((1, 8, 3, 1, 2), torch.float32))
            # Folded 8 x 8 into channels, cut into tokens, then conv2(relu(conv1(x))) + x.
            sight = camera.grouped(cameras, 32, 16)
            entered = F.conv2d(F.pixel_unshuffle(sight, 8), weights['conv.weight'], weights['conv.bias'], stride=2)
            inner = 'residual_blocks.0.conv{}.{}'
            first = F.conv2d(entered, weights[inner.format(1, 'weight')], weights[inner.format(1, 'bias')], padding=1)
            weight, bias = weights[inner.format(2, 'weight')], weights[inner.format(2, 'bias')]
            second = F.conv2d(first.relu(), weight, bias, padding=1)
            wanted = (second + entered).transpose(0, 1)[None]
            self.assertLess((found - wanted).abs().max().item(), 1e-5)
            # However many latent frames are read at a time.
            for chunk in (1, 2, 50):
                self.assertLess((wan22.seen(adapter, cameras, 32, 16, chunk) - found).abs().max().item(), 1e-5)
            # A camera that stands still gives other tokens, the same for every latent frame.
            still = wan22.seen(adapter, camera.poses('static', 9), 32, 16)
            self.assertGreater((found - still).abs().max().item(), 1e-3)
            self.assertLess((still[:, :, 1:] - still[:, :, :1]).abs().max().item(), 1e-6)

    def test_the_adapter_of_a_file_is_read_by_the_names_of_the_file(self):
        little, read, build = self.little(), [], wan22.camera_adapter
        stored = {'control_adapter.' + name: value.to(torch.bfloat16) for name, value in little.state_dict().items()}

        def get(key):
            read.append(key)
            return stored[key]

        with mock.patch.object(wan22, 'camera_adapter', lambda: build(width=8)):
            loaded = wan22.load_adapter(get, device='cpu', dtype=torch.float32)
        self.assertEqual(sorted(read), sorted(ADAPTER))
        self.assertEqual({parameter.dtype for parameter in loaded.parameters()}, {torch.float32})
        self.assertFalse(loaded.training)
        for name, value in loaded.state_dict().items():
            self.assertTrue(torch.equal(value, stored['control_adapter.' + name].float()), name)

    def test_what_the_camera_gives_is_added_to_the_tokens_as_they_enter_the_model(self):
        model = small()
        torch.manual_seed(1)
        given = dict(
            latents=torch.randn(1, 16, 3, 8, 8),
            timestep=torch.tensor([500]),
            text=torch.randn(1, wan22.TEXT_TOKENS, TEXT),
            condition=torch.randn(1, 20, 3, 8, 8),
        )
        seen = torch.randn(1, 24, 3, 4, 4)
        with torch.no_grad():
            plain = wan22.forward(model, **given)
            moved = wan22.forward(model, **given, camera=seen)
            # Nothing to add: the video Wan 2.2 would draw.
            still = wan22.forward(model, **given, camera=torch.zeros_like(seen))
            self.assertEqual((still - plain).abs().max().item(), 0)
            self.assertGreater((moved - plain).abs().max().item(), 1e-3)
            # The same as a model whose first layer gave those tokens itself (VideoX-Fun adds the
            # adapter's result to what `patch_embedding` returns, before the tokens are laid flat).
            entry = model.patch_embedding

            class Entered(torch.nn.Module):
                weight = entry.weight

                def forward(self, stream):
                    return entry(stream) + seen

            model.patch_embedding = Entered()
            try:
                self.assertLess((wan22.forward(model, **given) - moved).abs().max().item(), 1e-6)
            finally:
                model.patch_embedding = entry
            # A camera read for another length or another size is refused, not stretched.
            for wrong in (seen[:, :, :2], seen[..., :2], torch.randn(1, 24, 3, 4, 8)):
                with self.assertRaisesRegex(ValueError, 'not read for a video of this size'):
                    wan22.forward(model, **given, camera=wrong)


def camera_job(**changes):
    made = job(**changes)
    made['pipeline'] = 'wan22_camera'
    return made


class CameraRuleTests(unittest.TestCase):
    def test_the_family_of_fun_camera_runs_in_this_pipeline_with_wan_22s_own_settings(self):
        from runner import registry
        from runner.video import camera

        plain, fun = registry.families()['wan22'], registry.families()['wan22_camera']
        self.assertIs(registry.pipeline('wan22_camera'), pipeline)
        self.assertEqual((fun['module'], pipeline.CAMERA_FAMILY), ('wan22', 'wan22_camera'))
        # The same files beside the two models, the same settings within the same limits (what is
        # said of the steps differs: see below), and the camera more.
        self.assertEqual(list(fun['components']), list(plain['components']))

        def limits(specs):
            return {
                name: {key: value for key, value in spec.items() if key != 'note'}
                for name, spec in specs.items()
                if not name.startswith('camera')
            }

        self.assertEqual(limits(fun['parameters']), limits(plain['parameters']))
        self.assertEqual(fun['requiredParameters'], plain['requiredParameters'])
        self.assertEqual(fun['roles'], plain['roles'])
        # Every movement the engine knows, and none it does not; « none » reads no camera.
        self.assertEqual(fun['parameters']['camera']['choices'], [pipeline.NO_CAMERA, *camera.MOVES])
        self.assertEqual(fun['parameters']['camera_speed']['max'], pipeline.CAMERA_FASTEST)
        self.assertEqual(fun['template']['parameters']['camera']['value'], pipeline.NO_CAMERA)
        self.assertEqual(fun['template']['parameters']['camera_speed']['value'], pipeline.CAMERA_SPEED)
        # What tells the files of each from the other's, for the application: the adapter, there or not.
        for manifest, entry in (
            (fun, {'key': '^control_adapter\\.conv\\.weight$', 'shape': [5120, 1536, 2, 2]}),
            (plain, {'key': '^control_adapter\\.', 'absent': True}),
        ):
            model, low = manifest['components']['model'], manifest['components']['modelLow']
            for told in (model['fingerprint'], model['signature'], low['signature']):
                self.assertIn(entry, told, manifest['family'])

    def test_fun_camera_is_shipped_at_eight_steps_and_takes_twenty_for_a_hard_video(self):
        # (0.6.214) Measured on 22/11: at Wan 2.2's four steps a subject the camera moves away from is
        # drawn twice, a pale copy left where it was (his words: « le mouvement du pêcheur est comme
        # fondu »). At eight the copy is gone and the camera moves as far. His decision: « ok pas mal,
        # mais on doit pouvoir switch à 20 étapes pour les vidéos difficiles ».
        from runner.registry import families, validate_job

        plain, fun = families()['wan22'], families()['wan22_camera']
        self.assertEqual((pipeline.STEPS, pipeline.CAMERA_STEPS, pipeline.CAMERA_STEPS_HARD), (4, 8, 20))
        self.assertEqual(plain['template']['parameters']['steps'], dict(policy='fixed', value=pipeline.STEPS))
        self.assertEqual(fun['template']['parameters']['steps'], dict(policy='fixed', value=pipeline.CAMERA_STEPS))
        # (0.6.223) The model Axolithe ships for the family: those two steps and no other to choose, and
        # no camera read until the Studio names one.
        import json

        root = Path(__file__).resolve().parents[1]
        shipped = [json.loads(path.read_text(encoding='utf-8')) for path in sorted((root / 'workflows').glob('*.json'))]
        (camera,) = [item for item in shipped if item['pipeline'] == 'wan22_camera']
        made = camera['parameters']
        hard = [pipeline.CAMERA_STEPS, pipeline.CAMERA_STEPS_HARD]
        self.assertEqual(made['steps'], dict(policy='fixed', value=pipeline.CAMERA_STEPS, choices=hard))
        self.assertEqual(made['camera'], dict(policy='fixed', value=pipeline.NO_CAMERA))
        self.assertEqual(made['camera_speed'], dict(policy='fixed', value=pipeline.CAMERA_SPEED))
        self.assertEqual(made['negative_prompt']['value'], pipeline.AVOIDED)
        for kind, name in pipeline.COMPONENTS.items():
            self.assertEqual(wan22.expert({}, camera['components'][name]['file']), kind)
        # Still with the step LoRAs and no guidance: more passes of the same recipe, not another one
        # (without them, 20 steps took 326 s and the camera hardly moved).
        for name, value in (('cfg', 1), ('step_lora_strength', 1), ('shift', 5)):
            self.assertEqual(fun['template']['parameters'][name]['value'], value, name)
        # Which of the two models draws each step: three and five, eight and twelve.
        for steps, high in ((pipeline.CAMERA_STEPS, 3), (pipeline.CAMERA_STEPS_HARD, 8)):
            plan = pipeline.experts(scail.sigmas(steps, pipeline.SHIFT))
            self.assertEqual(plan, ['high'] * high + ['low'] * (steps - high), steps)
        # Both are steps a job may ask of the family, as the settings of a model say them.
        limits = fun['parameters']['steps']
        self.assertEqual((limits['type'], limits['min'], limits['max']), ('integer', 4, 50))
        self.assertIn('8 avec les LoRA d’étapes', limits['note'])
        self.assertIn('20 pour une vidéo difficile', limits['note'])
        folder = Path.cwd()
        sent = dict(
            schemaVersion=1,
            id='job',
            pipeline='wan22_camera',
            mediaType='video',
            workflowId='camera',
            workflowDigest='e' * 64,
            parameters=dict(
                prompt='a fox', seed=1, width=768, height=448, steps=8, cfg=1, shift=5, frames=81, fps=16,
                camera='crane_up', camera_speed=1,
            ),
            components={name: str(folder / (name + '.safetensors')) for name in fun['components']},
            loras=[],
            references=[dict(input='start', role='start_image', path=str(folder / 'start.png'))],
        )
        for steps in (pipeline.CAMERA_STEPS, pipeline.CAMERA_STEPS_HARD):
            validate_job(dict(sent, parameters=dict(sent['parameters'], steps=steps)))
        # (The whole job runs on the card only: that a job of the family that names no steps is
        # drawn at eight, and one of Wan 2.2 at four, is read in its text.)
        source = Path(pipeline.__file__).read_text(encoding='utf-8')
        self.assertIn("steps = p.get('steps', CAMERA_STEPS if reads_camera(job) else STEPS)", source)

    def test_a_job_names_a_movement_and_a_speed_or_reads_no_camera(self):
        from runner.registry import families, validate_job

        self.assertIsNone(pipeline.camera_of(job()))
        self.assertIsNone(pipeline.camera_of(camera_job()))
        self.assertIsNone(pipeline.camera_of(camera_job(parameters=dict(camera='none', camera_speed=2))))
        asked = pipeline.camera_of(camera_job(parameters=dict(camera='orbit_left')))
        self.assertEqual(asked, dict(move='orbit_left', speed=1.0))
        asked = pipeline.camera_of(camera_job(parameters=dict(camera='crane_up', camera_speed=0.5)))
        self.assertEqual(asked, dict(move='crane_up', speed=0.5))
        # (Wan 2.2 itself reads none, whatever a job says.)
        self.assertIsNone(pipeline.camera_of(job(parameters=dict(camera='orbit_left'))))
        pipeline.check(camera_job(parameters=dict(camera='pan_left', camera_speed=4)), None)
        fast = dict(camera='pan_left', camera_speed=5)
        for wrong in (dict(camera='spin'), dict(camera='pan_left', camera_speed=0), fast):
            with self.assertRaises(ValueError, msg=wrong):
                pipeline.check(camera_job(parameters=wrong), None)
        # The job the application would send is one the engine takes; Wan 2.2 is sent no camera.
        folder = Path.cwd()
        manifest = families()['wan22_camera']
        sent = dict(
            schemaVersion=1,
            id='job',
            pipeline='wan22_camera',
            mediaType='video',
            workflowId='camera',
            workflowDigest='c' * 64,
            parameters=dict(
                prompt='a fox', seed=1, width=768, height=448, steps=4, cfg=1, shift=5, frames=81, fps=16,
                camera='orbit_left', camera_speed=1,
            ),
            components={name: str(folder / (name + '.safetensors')) for name in manifest['components']},
            loras=[],
            references=[dict(input='start', role='start_image', path=str(folder / 'start.png'))],
        )
        self.assertIs(validate_job(sent), sent)
        for wrong in (dict(camera='spin'), dict(camera_speed=0.1), dict(camera_speed=8)):
            with self.assertRaises(ValueError, msg=wrong):
                validate_job(dict(sent, parameters=dict(sent['parameters'], **wrong)))
        with self.assertRaisesRegex(ValueError, 'Invalid parameters fields'):
            validate_job(dict(sent, pipeline='wan22'))

    def test_the_files_of_the_other_model_are_refused_before_anything_is_loaded(self):
        from PIL import Image

        with tempfile.TemporaryDirectory() as folder:
            image = str(Path(folder) / 'start.png')
            Image.new('RGB', (8, 8)).save(image)
            headers = {
                'C:/high.safetensors': header('HIGH'),
                'C:/low.safetensors': header('LOW'),
                'C:/camera_high.safetensors': camera_header('HIGH'),
                'C:/camera_low.safetensors': camera_header('LOW'),
            }
            plain = dict(model='C:/high.safetensors', modelLow='C:/low.safetensors')
            fun = dict(model='C:/camera_high.safetensors', modelLow='C:/camera_low.safetensors')
            with mock.patch('runner.models.headers.header', headers.get):
                pipeline.preflight(camera_job(components=fun, image=image, parameters=dict(camera='orbit_left')), {})
                pipeline.preflight(camera_job(components=fun, image=image), {})
                with self.assertRaisesRegex(ValueError, 'sans adaptateur de caméra'):
                    pipeline.preflight(camera_job(components=plain, image=image), {})
                with self.assertRaisesRegex(ValueError, 'est un modèle Wan 2.2 Fun Camera'):
                    pipeline.preflight(job(components=fun, image=image), {})
                # One file of each: the one that is not the family's is named.
                mixed = dict(model='C:/camera_high.safetensors', modelLow='C:/low.safetensors')
                with self.assertRaisesRegex(ValueError, 'sans adaptateur de caméra'):
                    pipeline.preflight(camera_job(components=mixed, image=image), {})
                # The two swapped are said as for Wan 2.2.
                swapped = dict(model='C:/camera_low.safetensors', modelLow='C:/camera_high.safetensors')
                said = '« bruit fort » de Wan 2.2 est celui du modèle « bruit faible »'
                with self.assertRaisesRegex(ValueError, said):
                    pipeline.preflight(camera_job(components=swapped, image=image), {})

    def test_a_model_reads_its_camera_once_as_it_opens_before_its_weights_take_the_card(self):
        from contextlib import contextmanager

        done = []

        @contextmanager
        def open_store(path):
            store = mock.Mock(pinned=False, get_tensor='the tensors of ' + path)
            store.gather.side_effect = lambda keys, reserve: done.append('gather') or 0
            store.keep.side_effect = lambda keys, reserve, spare=(): done.append('keep') or 0
            yield store

        def pool(stores, budget, adapters=(), ahead_gib=0):
            done.append('pool')
            made = mock.Mock(stores=stores, adapters=list(adapters), bytes=0, known=False, sequence=[])
            made.applied.return_value = {}
            made.streamed.return_value = {}
            made.staying.return_value = {}
            made.prime.return_value = 0
            return made

        def load_adapter(read):
            done.append(('adapter', read))
            return 'adapter'

        def seen(adapter, cameras, width, height):
            done.append(('seen', adapter, cameras, width, height))
            return 'tokens of the camera'

        for patch in (
            mock.patch('runner.models.residency.open_store', open_store),
            mock.patch('runner.models.pool.WeightPool', pool),
            mock.patch('runner.models.pool.load_streamed', lambda architecture, names, made: 'model'),
            mock.patch('runner.models.wan22.architecture', lambda: None),
            mock.patch('runner.models.wan22.load_adapter', load_adapter),
            mock.patch('runner.models.wan22.seen', seen),
            mock.patch('runner.models.wan_block.fuse', lambda model: (40, True)),
            mock.patch('runner.models.residency.RESIDENCY.forget', lambda path: None),
            mock.patch('torch.cuda.empty_cache', lambda: done.append('emptied')),
            mock.patch.dict(pipeline._ORDER, {}, clear=True),
        ):
            patch.start()
            self.addCleanup(patch.stop)
        sight = dict(cameras='poses', width=768, height=448)
        expert = pipeline._Expert('high', 'C:/camera_high.safetensors', {}, None, sight)
        facts = expert.open(6.0).facts
        # The adapter of this very file, its gigabyte gone before the pool lays anything on the card.
        self.assertEqual(
            done[:4],
            [
                ('adapter', 'the tensors of C:/camera_high.safetensors'),
                ('seen', 'adapter', 'poses', 768, 448),
                'emptied',
                'pool',
            ],
        )
        self.assertEqual(expert.seen, 'tokens of the camera')
        self.assertIn('camera_seconds', facts)
        expert.close()
        self.assertIsNone(expert.seen)
        # Without a camera asked, nothing of the adapter is read.
        del done[:]
        still = pipeline._Expert('low', 'C:/camera_low.safetensors', {})
        facts = still.open(6.0).facts
        self.assertEqual((done[0], still.seen), ('pool', None))
        self.assertNotIn('camera_seconds', facts)
        still.close()
        # (The whole job runs on the card only: that each pass is given the camera of the model
        # that draws it, and that its room is counted, is read in its text.)
        source = Path(pipeline.__file__).read_text(encoding='utf-8')
        self.assertIn("state['rotary'], current.seen", source)
        self.assertIn('- AHEAD_GIB - beside)', source)

    def test_the_bench_draws_one_video_a_movement_from_the_same_noise(self):
        import argparse

        from runner import bench
        from runner.registry import validate_job

        class Read(Exception):
            pass

        parse = argparse.ArgumentParser.parse_args

        def stop(parser, *args, **kwargs):
            raise Read(parse(parser, *args, **kwargs))

        folder = Path.cwd()
        given = ['wan22_camera', '--out', str(folder), '--seed', '7', '--same-seed', '--same-prompt']
        for name in ('model', 'model-low', 'text-encoder', 'vae', 'step-lora', 'step-lora-low'):
            given += ['--' + name, str(folder / (name + '.safetensors'))]
        given += ['--reference', 'start_image=' + str(folder / 'start.png')]
        given += ['--camera', 'none', '--camera', 'pan_left', '--camera', 'orbit_left', '--camera-speed', '2']
        with mock.patch.object(argparse.ArgumentParser, 'parse_args', stop), self.assertRaises(Read) as read:
            bench.main(given)
        args = read.exception.args[0]
        # (What `main` does of --same-prompt once the arguments are read.)
        self.assertTrue(args.same_prompt)
        args.new_prompts = 1
        self.assertEqual(bench.FAMILIES['wan22_camera'][0], 'runner.pipelines.wan22')
        jobs = [bench.wan22_camera_job(args, run) for run in (1, 2, 3, 4)]
        moves = [made['parameters']['camera'] for made in jobs]
        self.assertEqual(moves, ['none', 'pan_left', 'orbit_left', 'orbit_left'])
        # Videos that differ by the camera alone: one prompt, one seed, the step LoRAs as shipped.
        self.assertEqual({made['parameters']['seed'] for made in jobs}, {7})
        self.assertEqual(len({made['parameters']['prompt'] for made in jobs}), 1)
        for made in jobs:
            self.assertEqual((made['pipeline'], made['parameters']['camera_speed']), ('wan22_camera', 2.0))
            # (0.6.214) The steps the family ships, not Wan 2.2's four; --steps asks for others.
            self.assertEqual((made['parameters']['steps'], made['parameters']['cfg']), (pipeline.CAMERA_STEPS, 1))
            validate_job(dict(made, schemaVersion=1, workflowId='bench', workflowDigest='d' * 64))
        args.steps = pipeline.CAMERA_STEPS_HARD
        self.assertEqual(bench.wan22_camera_job(args, 1)['parameters']['steps'], 20)
        # Wan 2.2 itself keeps its four steps.
        args.steps = None
        self.assertEqual(bench.wan22_job(args, 1)['parameters']['steps'], pipeline.STEPS)
        self.assertEqual([pipeline.camera_of(made) for made in jobs[:2]], [None, dict(move='pan_left', speed=2.0)])


if __name__ == '__main__':
    unittest.main()
