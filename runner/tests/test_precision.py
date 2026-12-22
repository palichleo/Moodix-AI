"""What each precision a file may store its weights in is read as: the same matrix, whatever its layout, or a
refusal that says why. On the processor: the files are written here, a few kilobytes each."""

import contextlib
import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import torch
from safetensors.torch import save_file

from runner.convert import quantise, rotate
from runner.models import pool as weights
from runner.models.residency import open_store

ROWS, COLUMNS = 16, 256


def note(**said):
    return torch.frombuffer(bytearray(json.dumps(said).encode()), dtype=torch.uint8)


def int8(matrix, group=256):
    """(integers, one scale a row) of a matrix rotated by groups of `group` (0: not rotated)."""
    return quantise(rotate(matrix, group) if group else matrix)


def fp8(matrix, by_row=False):
    scale = matrix.abs().amax(dim=1) if by_row else matrix.abs().amax()
    return (matrix / (scale[:, None] if by_row else scale)).to(torch.float8_e4m3fn), scale


class Files(unittest.TestCase):
    def setUp(self):
        torch.manual_seed(7)
        self.matrix = torch.randn(ROWS, COLUMNS) * 0.05
        self.folder = tempfile.TemporaryDirectory()
        self.addCleanup(self.folder.cleanup)

    def store(self, tensors, layers=None):
        path = Path(self.folder.name) / f'{len(list(Path(self.folder.name).iterdir()))}.safetensors'
        metadata = {'_quantization_metadata': json.dumps({'format_version': '1.0', 'layers': layers})} if layers else {}
        save_file({key: value.contiguous().clone() for key, value in tensors.items()}, str(path), metadata=metadata)
        store = open_store(str(path), resident=False)
        self.addCleanup(store.close)
        return store


@contextlib.contextmanager
def processor(pool):
    """The pool and what it builds, on the processor: what is said for the card is made here."""
    moved, whole = torch.Tensor.to, torch.nn.Module.to

    def here(self, *given, **named):
        given = tuple('cpu' if value == 'cuda' else value for value in given if not isinstance(value, bool))
        if named.get('device') == 'cuda':
            named['device'] = 'cpu'
        return moved(self, *given, **named)

    with (
        patch.object(torch.Tensor, 'to', here),
        patch.object(torch.nn.Module, 'to', lambda self, *_a, **_k: self),
        patch.object(pool, 'bundle', lambda location: pool.parts(location)[0]),
        patch('accelerate.utils.set_module_tensor_to_device', placed),
    ):
        yield


def placed(module, name, _device, value=None, dtype=None):
    owner, _, leaf = name.rpartition('.')
    value = value if dtype is None else value.to(dtype)
    setattr(module.get_submodule(owner), leaf, torch.nn.Parameter(value, requires_grad=False))


class LayerTest(Files):
    """A matrix served by the pool (load_streamed) computes what the plain matrix computes."""

    def layer(self, tensors, layers=None, part=None):
        store = self.store({'a.' + key: value for key, value in tensors.items()}, layers)
        pool = weights.WeightPool({'model': store})
        with torch.device('meta'):
            model = torch.nn.Sequential(torch.nn.Linear(COLUMNS, ROWS, bias=False))
        names = {'0.weight': ('model', 'a.weight', part)}
        with processor(pool):
            model = weights.load_streamed(model, names, pool)
            return model(torch.eye(COLUMNS)).t()

    def close(self, got, expected=None, within=0.03):
        expected = self.matrix if expected is None else expected
        self.assertEqual(got.shape, expected.shape)
        self.assertLess(float((got - expected).norm() / expected.norm()), within)

    def test_plain_floats_of_every_precision(self):
        for dtype in (torch.float32, torch.float16, torch.bfloat16, torch.float64):
            self.close(self.layer({'weight': self.matrix.to(dtype)}))

    def test_8_bit_floats_with_and_without_a_scale(self):
        weight, scale = fp8(self.matrix)
        self.close(self.layer({'weight': self.matrix.to(torch.float8_e4m3fn)}), within=0.06)
        self.close(self.layer({'weight': weight, 'scale_weight': scale}), within=0.06)
        self.close(self.layer({'weight': weight, 'weight_scale': scale.reshape(1)}), within=0.06)
        said = note(format='float8_e4m3fn')
        self.close(self.layer({'weight': weight, 'weight_scale': scale, 'comfy_quant': said}), within=0.06)

    def test_a_scale_a_row_given_as_a_plain_list_multiplies_the_rows(self):
        # On a square matrix it multiplied the columns, without an error.
        self.matrix = self.matrix.repeat(COLUMNS // ROWS, 1) * torch.linspace(0.1, 3, COLUMNS)[:, None]
        weight, scale = fp8(self.matrix, by_row=True)
        store = self.store({'a.weight': weight, 'a.weight_scale': scale})
        pool = weights.WeightPool({'model': store})
        parts = pool.parts(('model', 'a.weight', None))[0]
        self.close(parts['weight'].float() * parts['scale'], within=0.06)

    def test_a_scale_of_one_value_beside_the_three_matrices_of_a_fused_one(self):
        fused = torch.cat([self.matrix, self.matrix * 2, self.matrix * 3])
        weight, scale = fp8(fused)
        self.close(self.layer({'weight': weight, 'scale_weight': scale.reshape(1)}, part=1), self.matrix * 2, 0.06)

    def test_integers_rotated_or_not(self):
        for group in (0, 16, 64, 256):
            integers, scale = int8(self.matrix, group)
            said = dict(format='int8_tensorwise')
            if group:
                said |= dict(convrot=True, convrot_groupsize=group)
            tensors = {'weight': integers, 'weight_scale': scale, 'comfy_quant': note(**said)}
            self.close(self.layer(tensors))
            self.close(self.layer(tensors | {'weight_scale': scale.reshape(-1)}))

    def test_a_rotation_said_only_in_the_header_of_the_file(self):
        # What some tools write (« _quantization_metadata »), with no note beside the weights: read as integers
        # that are not rotated, the picture was noise.
        integers, scale = int8(self.matrix)
        said = {'a': {'format': 'int8_tensorwise', 'convrot': True, 'convrot_groupsize': 256}}
        self.close(self.layer({'weight': integers, 'weight_scale': scale}, layers=said))

    def test_what_is_not_read_is_refused_in_the_users_words(self):
        integers, scale = int8(self.matrix, 0)
        four = torch.zeros(ROWS, COLUMNS // 2, dtype=torch.uint8)
        cases = {
            'W4A8': {'weight': integers, 'weight_scale': scale, 'comfy_quant': note(format='asym_w4a8_int8')},
            'NVFP4': {'weight': four, 'weight_scale': scale, 'comfy_quant': note(format='nvfp4')},
            'mxfp8': {'weight': integers, 'weight_scale': scale, 'comfy_quant': note(format='mxfp8')},
            'U8': {'weight': four},
            'sans son échelle': {'weight': integers},
            'échelle d’entrée': {'weight': self.matrix, 'scale_input': torch.tensor(0.5)},
        }
        for words, tensors in cases.items():
            with self.subTest(words), self.assertRaisesRegex(ValueError, words):
                self.layer(tensors)
        self.close(self.layer({'weight': self.matrix, 'scale_input': torch.tensor(1.0)}))


class DenseTest(Files):
    """What is not a layer of the pool (a table of tokens, a norm) is read as its plain values too."""

    def stored(self):
        eight, one = fp8(self.matrix)
        by_row, rows = fp8(self.matrix, by_row=True)
        yield 'BF16', {'weight': self.matrix.to(torch.bfloat16)}
        yield 'FP8', {'weight': eight, 'scale_weight': one}
        yield 'FP8 a row', {'weight': by_row, 'weight_scale': rows}
        for group in (0, 64, 256):
            integers, scale = int8(self.matrix, group)
            said = note(format='int8_tensorwise', convrot=bool(group), convrot_groupsize=group or 256)
            yield f'INT8 {group}', {'weight': integers, 'weight_scale': scale, 'comfy_quant': said}

    def test_a_table_of_tokens_gives_the_rows_of_the_plain_one(self):
        ids = torch.tensor([[3, 0, 15]])
        for label, tensors in self.stored():
            store = self.store({'a.' + key: value for key, value in tensors.items()})
            pool = weights.WeightPool({'model': store})
            with torch.device('meta'):
                model = torch.nn.Sequential(torch.nn.Embedding(ROWS, COLUMNS))
            with self.subTest(label), processor(pool):
                got = weights.load_streamed(model, {'0.weight': ('model', 'a.weight', None)}, pool)(ids).float()
                expected = self.matrix[ids]
                self.assertLess(float((got - expected).norm() / expected.norm()), 0.06)

    def test_a_weight_that_is_no_matrix_of_a_layer_is_given_its_scale(self):
        for label, tensors in self.stored():
            store = self.store({'a.' + key: value for key, value in tensors.items()})
            pool = weights.WeightPool({'model': store})

            class Bare(torch.nn.Module):
                def __init__(self):
                    super().__init__()
                    self.weight = torch.nn.Parameter(torch.empty(ROWS, COLUMNS, device='meta'))

            with self.subTest(label), processor(pool):
                model = weights.load_streamed(torch.nn.Sequential(Bare()), {'0.weight': ('model', 'a.weight', None)}, pool)
                got = model[0].weight.float()
                self.assertLess(float((got - self.matrix).norm() / self.matrix.norm()), 0.06)


class WholeFileTest(Files):
    def test_a_file_read_whole_gives_the_values_its_integers_stand_for(self):
        # The INT8 file of MiniMax H3's video VAE: its 144 matrices were taken for the integers they are.
        from runner.models.precision import read_file

        integers, scale = int8(self.matrix)
        said = note(format='int8_tensorwise', convrot=True, convrot_groupsize=256)
        bias = torch.randn(ROWS)
        path = Path(self.folder.name) / 'vae.safetensors'
        save_file({'a.weight': integers, 'a.weight_scale': scale, 'a.comfy_quant': said, 'a.bias': bias}, str(path))
        found = read_file(path)
        self.assertEqual(sorted(found), ['a.bias', 'a.weight'])
        self.assertTrue(torch.equal(found['a.bias'], bias))
        self.assertLess(float((found['a.weight'].float() - self.matrix).norm() / self.matrix.norm()), 0.03)


class EncoderTest(Files):
    def test_the_encoder_of_minimax_h3_reads_its_layers_and_its_table_in_any_precision(self):
        # The INT8 file of its encoder keeps its table in 16-bit floats: read as integers, it failed.
        from runner.models.minimax_h3_text import QuantEmbedding, QuantLinear, _TextPool

        eight, one = fp8(self.matrix)
        integers, scale = int8(self.matrix)
        said = note(format='int8_tensorwise', convrot=True, convrot_groupsize=256)
        cases = {
            'BF16': {'weight': self.matrix.to(torch.bfloat16)},
            'FP8': {'weight': eight, 'weight_scale': one},
            'INT8': {'weight': integers, 'weight_scale': scale, 'comfy_quant': said},
        }
        ids = torch.tensor([[2, 15]])
        for label, tensors in cases.items():
            pool = _TextPool(self.store({'a.' + key: value for key, value in tensors.items()}))
            with self.subTest(label), processor(weights.WeightPool({})):
                rows = QuantEmbedding(pool.notes, 'a')(ids).float()
                self.assertLess(float((rows - self.matrix[ids]).norm() / self.matrix[ids].norm()), 0.06)
                got = QuantLinear(pool, 'a')(torch.eye(COLUMNS)).t()
                self.assertLess(float((got - self.matrix).norm() / self.matrix.norm()), 0.06)
        with self.assertRaisesRegex(ValueError, 'W4A8'):
            said = {'a.weight': integers, 'a.weight_scale': scale, 'a.comfy_quant': note(format='asym_w4a8_int8')}
            QuantLinear(_TextPool(self.store(said)), 'a')

    def test_the_encoder_of_krea_2_is_found_under_both_its_names(self):
        # The INT8 file of Qwen3-VL 4B keeps the names of the whole model, vision tower included.
        from runner.models.krea2_text import stored_as

        name = 'model.layers.0.mlp.up_proj.weight'
        whole = 'model.language_model.layers.0.mlp.up_proj.weight'
        self.assertEqual(stored_as(name, {name}), name)
        self.assertEqual(stored_as(name, {whole}), whole)


class HalfTest(unittest.TestCase):
    def test_what_16_bit_floats_cannot_hold_is_computed_again_in_32(self):
        from runner.models.precision import in_half

        class Loud(torch.nn.Module):
            def __init__(self, gain):
                super().__init__()
                self.gain = torch.nn.Parameter(torch.tensor(gain))

            def forward(self, value):
                return value * self.gain * self.gain / 1000

        for gain, kept in ((2.0, torch.float16), (300.0, torch.float32)):
            model, seen = Loud(gain).half(), []

            def compute(model=model, seen=seen):
                seen.append(model.gain.dtype)
                return model(torch.ones(4, dtype=model.gain.dtype))

            found = in_half(model, compute).float()
            self.assertTrue(torch.allclose(found, torch.full((4,), gain * gain / 1000), rtol=1e-3))
            self.assertEqual(seen[-1], kept)


    def test_a_frame_between_two_others_is_not_whitened_by_what_16_bits_cannot_hold(self):
        # RIFE brings its picture back between 0 and 1: past 65 504, an infinite value became a plain white there,
        # and the guard, asked after it, would have seen nothing.
        import torch

        from runner.models import rife

        class Loud(torch.nn.Module):
            def __init__(self):
                super().__init__()
                self.weight = torch.nn.Parameter(torch.full((1,), 300.0))
                self.seen = []

            def forward(self, first, second, timestep):
                self.seen.append(first.dtype)
                return (first + second) * (self.weight * self.weight) / 65536 / 4

        frame = torch.full((1, 3, 6, 10), 0.5, dtype=torch.float16)
        model = Loud().half()
        found = rife.between(model, frame, frame, 0.5)
        self.assertEqual((model.seen, tuple(found.shape)), ([torch.float16, torch.float32], (1, 3, 6, 10)))
        self.assertTrue(torch.allclose(found, torch.full_like(found, 300 * 300 / 65536 / 4)))
        # The next frames go straight in 32 bits; a model that holds in 16 stays there.
        rife.between(model, frame, frame, 0.5)
        self.assertEqual(model.seen[2:], [torch.float32])
        quiet = Loud().half()
        quiet.weight.data.fill_(1)
        rife.between(quiet, frame, frame, 0.5)
        self.assertEqual(quiet.seen, [torch.float16])


class BesideTest(unittest.TestCase):
    def test_what_an_fp8_scaled_file_holds_besides_is_no_weight_of_the_model(self):
        from runner.models import qwen_image, wan22, wan_scail2

        held = dict.fromkeys(('blocks.0.ffn.0.weight', 'blocks.0.ffn.0.scale_weight', 'blocks.0.ffn.0.scale_input'))
        for family in (wan_scail2, wan22):
            self.assertEqual(list(family.names(held | {'scaled_fp8': None})), ['blocks.0.ffn.net.0.proj.weight'])
        layer = 'model.diffusion_model.transformer_blocks.0.attn.to_q.'
        held = dict.fromkeys((layer + 'weight', layer + 'scale_input', 'model.diffusion_model.scaled_fp8'))
        self.assertEqual(list(qwen_image.names(held)), ['transformer_blocks.0.attn.to_q.weight'])


class WholeEncoderTest(unittest.TestCase):
    def test_krea_2_takes_its_encoder_from_a_file_saved_with_its_vision_tower(self):
        # The INT8 file of Qwen3-VL-4B: its layers are named `model.language_model.`, its tower `model.visual.`.
        from accelerate import init_empty_weights
        from transformers import Qwen3Config, Qwen3Model

        from runner.models.krea2_shapes import validate_shapes

        sizes = dict(vocab_size=151936, hidden_size=2560, intermediate_size=9728, num_hidden_layers=36, head_dim=128)
        with init_empty_weights():
            model = Qwen3Model(Qwen3Config(**sizes, num_attention_heads=32, num_key_value_heads=8))
        plain = {'model.' + name: dict(shape=list(value.shape)) for name, value in model.named_parameters()}
        whole = {name.replace('model.', 'model.language_model.', 1): entry for name, entry in plain.items()}
        whole['model.visual.pos_embed.weight'] = dict(shape=[2304, 1024])
        for held in (plain, whole):
            validate_shapes({'textEncoder': held})
        del whole['model.language_model.layers.3.mlp.up_proj.weight']
        with self.assertRaisesRegex(ValueError, 'layers.3.mlp.up_proj'):
            validate_shapes({'textEncoder': whole})


class RefusedLockTest(unittest.TestCase):
    def test_a_lock_that_is_refused_leaves_nothing_for_the_next_copy_to_fail_on(self):
        from types import SimpleNamespace

        from runner.models import residency

        asked = []
        library = SimpleNamespace(cudaGetLastError=lambda: asked.append('taken') or 2)
        fake = SimpleNamespace(version=SimpleNamespace(cuda='13.0'), __file__='T:/torch/__init__.py')
        for platform, name in (('win32', 'cudart64_13.dll'), ('linux', 'libcudart.so.13')):
            loaded = []
            self.assertTrue(residency.forget_refusal(fake, lambda path: loaded.append(path) or library, platform))
            self.assertTrue(loaded[0].endswith(name))
        self.assertEqual(asked, ['taken', 'taken'])

        def absent(_path):
            raise OSError('not there')

        self.assertFalse(residency.forget_refusal(fake, absent))
        refusing = SimpleNamespace(cudaHostRegister=lambda *_: 2)
        with (
            patch.object(torch.cuda, 'is_available', lambda: True),
            patch.object(torch.cuda, 'cudart', lambda: refusing),
            patch.object(residency, 'forget_refusal', lambda *_: asked.append('settled')),
        ):
            self.assertEqual(residency.Residency()._pin(torch.empty(2 * residency.MIN_PINNED, dtype=torch.uint8)), 0)
        self.assertEqual(asked[-1], 'settled')


if __name__ == '__main__':
    unittest.main()
