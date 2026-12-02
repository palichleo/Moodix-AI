import json
from pathlib import Path
import re
import tempfile
import unittest

import numpy as np
from PIL import Image
import torch
from torch.nn import functional as F

from runner.models import birefnet

# The tensors of the two published files (their safetensors headers): {variant: {key: [dtype, shape]}}.
FIXTURE = Path(__file__).parent / 'fixtures' / 'birefnet-keys.json'
DTYPES = {'F16': torch.float16, 'F32': torch.float32, 'I64': torch.int64}
LAYOUTS = {
    'BiRefNet': dict(embed_dim=192, depths=[2, 2, 18, 2], heads=[6, 12, 24, 48], window=12),
    'BiRefNet_lite': dict(embed_dim=96, depths=[2, 2, 6, 2], heads=[3, 6, 12, 24], window=7),
}
TINY = dict(embed_dim=8, depths=[2, 2, 2, 2], heads=[1, 1, 2, 2], window=3)


def published():
    return json.loads(FIXTURE.read_text(encoding='utf-8'))


def tiny(seed=0):
    torch.manual_seed(seed)
    return birefnet.BiRefNet(**TINY).eval()


def picture(side, seed=0):
    return torch.from_numpy(np.random.default_rng(seed).normal(size=(1, 3, side, side)).astype(np.float32))


class LayoutTests(unittest.TestCase):
    def test_the_published_files_are_built_exactly(self):
        for variant, tensors in published().items():
            with self.subTest(variant):
                shapes = {key: tuple(shape) for key, (_, shape) in tensors.items()}
                arguments = birefnet.layout(shapes)
                self.assertEqual(arguments, LAYOUTS[variant])
                with torch.device('meta'):
                    model = birefnet.BiRefNet(**arguments)
                state = model.state_dict()
                self.assertEqual({key: tuple(value.shape) for key, value in state.items()}, shapes)
                # The integers of the file (window indices, BatchNorm counters) are the model's integer buffers.
                for key, (dtype, _) in tensors.items():
                    self.assertIn(dtype, DTYPES)
                    self.assertEqual(DTYPES[dtype] == torch.int64, state[key].dtype == torch.int64, key)

    def test_the_files_hold_their_own_window_indices(self):
        for variant, tensors in published().items():
            window = LAYOUTS[variant]['window']
            with self.subTest(variant):
                self.assertEqual(tensors['bb.layers.3.blocks.1.attn.relative_position_index'], ['I64', [window**2] * 2])
        index = birefnet.relative_position_index(7)
        self.assertEqual(int(index.min()), 0)
        self.assertEqual(int(index.max()), 13 * 13 - 1)
        # A token with itself: the middle of the (2w - 1)² table.
        self.assertTrue(torch.equal(index.diagonal(), torch.full((49,), 6 * 13 + 6)))

    def test_other_weights_are_refused(self):
        shapes = {key: tuple(shape) for key, (_, shape) in published()['BiRefNet_lite'].items()}
        for broken in (
            {'encoder.backbone.pos_embed': (1, 1370, 1024)},
            {key: value for key, value in shapes.items() if 'layers.2.blocks.0.attn.relative' not in key},
            {**shapes, 'bb.layers.0.blocks.0.attn.relative_position_bias_table': (168, 3)},
        ):
            with self.assertRaisesRegex(ValueError, 'Not a BiRefNet checkpoint'):
                birefnet.layout(broken)


class ForwardTests(unittest.TestCase):
    def test_the_lite_network_reads_any_multiple_of_32(self):
        torch.manual_seed(0)
        shapes = {key: tuple(shape) for key, (_, shape) in published()['BiRefNet_lite'].items()}
        model = birefnet.BiRefNet(**birefnet.layout(shapes)).eval()
        with torch.inference_mode():
            for side in (32, 64):
                found = model(picture(side))
                with self.subTest(side=side):
                    self.assertEqual(tuple(found.shape), (1, 1, side, side))
                    self.assertTrue(torch.isfinite(found).all())
        image = Image.fromarray(np.random.default_rng(1).integers(0, 255, (41, 75, 3), dtype=np.uint8))
        mask = birefnet.matte(model, image, side=64)
        self.assertEqual(mask.mode, 'L')
        self.assertEqual(mask.size, (75, 41))
        # Any other side does not split into the decoder's 32 × 32 patches.
        for side in (48, 1000, 0):
            with self.subTest(side=side), self.assertRaisesRegex(ValueError, 'multiple of 32'):
                birefnet.matte(model, image, side=side)

    def test_a_file_is_loaded_strictly_and_gives_the_same_mask(self):
        from safetensors.torch import save_file

        model = tiny()
        # Running statistics that are not the defaults, to see that they are read.
        for module in model.modules():
            if isinstance(module, torch.nn.BatchNorm2d):
                torch.nn.init.uniform_(module.running_mean, -0.1, 0.1)
                torch.nn.init.uniform_(module.running_var, 0.5, 1.5)
        weights = {key: value.contiguous() for key, value in model.state_dict().items()}
        x = picture(64, seed=2)
        with torch.inference_mode():
            expected = model(x)
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / 'birefnet.safetensors'
            save_file(weights, str(path))
            loaded = birefnet.load(path, 'cpu')
            self.assertFalse(loaded.training)
            self.assertEqual(next(loaded.parameters()).dtype, torch.float32)
            self.assertEqual(loaded.bb.layers[0].blocks[0].attn.relative_position_index.dtype, torch.int64)
            with torch.inference_mode():
                torch.testing.assert_close(loaded(x), expected, rtol=0, atol=0)
            self.assertEqual(birefnet.load(path, 'cpu', torch.float64).decoder.conv_out1[0].weight.dtype, torch.float64)
            for name, broken in (
                ('missing', {k: v for k, v in weights.items() if k != 'decoder.conv_ms_spvn_4.weight'}),
                ('unexpected', {**weights, 'decoder.refiner.weight': torch.zeros(1)}),
            ):
                save_file(broken, str(path))
                with self.subTest(name), self.assertRaises(RuntimeError):
                    birefnet.load(path, 'cpu')


class PitfallTests(unittest.TestCase):
    def test_the_patches_follow_einops(self):
        image = torch.arange(2 * 3 * 8 * 12, dtype=torch.float32).view(2, 3, 8, 12)
        patches = birefnet.image2patches(image, torch.zeros(1, 1, 2, 3))
        self.assertEqual(tuple(patches.shape), (2, 3 * 4 * 4, 2, 3))
        # 'b c (hg h) (wg w) -> b (c hg wg) h w': the channel is the slowest, then the row of the grid.
        for c in range(3):
            for i in range(4):
                for j in range(4):
                    torch.testing.assert_close(
                        patches[:, c * 16 + i * 4 + j], image[:, c, i * 2 : i * 2 + 2, j * 3 : j * 3 + 3]
                    )
        with self.assertRaises(ValueError):
            birefnet.image2patches(image, torch.zeros(1, 1, 3, 3))

    def test_a_deformable_convolution_at_rest_is_a_convolution(self):
        torch.manual_seed(1)
        x = torch.randn(2, 5, 9, 11)
        for kernel in (1, 3, 7):
            conv = birefnet.DeformableConv2d(5, 4, kernel, kernel // 2)
            with torch.no_grad():
                # No offset, and a modulator 2 · sigmoid(0) = 1.
                for part in (conv.offset_conv, conv.modulator_conv):
                    part.weight.zero_()
                    part.bias.zero_()
                expected = F.conv2d(x, conv.regular_conv.weight, padding=kernel // 2)
                with self.subTest(kernel=kernel):
                    torch.testing.assert_close(conv(x), expected, rtol=1e-5, atol=1e-5)

    def test_the_gradient_attention_acts_at_inference(self):
        model = tiny()
        x = picture(64, seed=3)
        # What the next step reads of the deepest one (random weights shrink it too much to be seen at the end).
        read = []
        model.decoder.decoder_block3.register_forward_pre_hook(lambda module, inputs: read.append(inputs[0]))
        with torch.inference_mode():
            before = model(x)
            # What only the training reads: no change.
            for head in (model.decoder.gdt_convs_pred_4[0], model.decoder.conv_ms_spvn_3):
                head.bias.add_(5.0)
            torch.testing.assert_close(model(x), before, rtol=0, atol=0)
            # The attention of `out_ref` multiplies the features: a change.
            model.decoder.gdt_convs_attn_4[0].bias.add_(5.0)
            model(x)
        self.assertGreater(float((read[2] - read[0]).abs().max()), 1e-3)
        torch.testing.assert_close(read[1], read[0], rtol=0, atol=0)

    def test_the_backbone_is_the_swin_of_torchvision(self):
        """torchvision's Swin-T is another writing of the same network (padding after the norm, shifted windows
        masked on the padded size, the same order of patch merging) except that it does not shift a window as
        large as its map: at 320 every map is larger (80, 40, 20, 10, padded to 84, 42, 21, 14)."""
        from torchvision.models import swin_t

        torch.manual_seed(4)
        ours = birefnet.SwinTransformer(**LAYOUTS['BiRefNet_lite']).eval()
        for module in ours.modules():
            if isinstance(module, birefnet.WindowAttention):
                torch.nn.init.normal_(module.relative_position_bias_table, std=0.5)
            if isinstance(module, torch.nn.LayerNorm):
                torch.nn.init.normal_(module.weight, 1.0, 0.2)
                torch.nn.init.normal_(module.bias, std=0.2)
        theirs = swin_t().eval()
        renamed = {}
        for key, value in ours.state_dict().items():
            key = key.replace('patch_embed.proj', 'features.0.0').replace('patch_embed.norm', 'features.0.2')
            key = key.replace('mlp.fc1', 'mlp.0').replace('mlp.fc2', 'mlp.3')
            if found := re.match(r'layers\.(\d)\.blocks\.(.*)', key):
                key = f'features.{2 * int(found.group(1)) + 1}.{found.group(2)}'
            elif found := re.match(r'layers\.(\d)\.downsample\.(.*)', key):
                key = f'features.{2 * int(found.group(1)) + 2}.{found.group(2)}'
            if key.endswith('relative_position_index'):
                self.assertTrue(torch.equal(theirs.state_dict()[key], value.view(-1)))
                continue
            if not key.startswith('norm'):
                renamed[key] = value
        missing = theirs.load_state_dict(renamed, strict=False)
        self.assertEqual(missing.unexpected_keys, [])
        self.assertTrue(all(key.endswith('relative_position_index') or key.startswith(('norm.', 'head.'))
                            for key in missing.missing_keys))
        x = picture(320, seed=5)
        with torch.inference_mode():
            tokens = ours.patch_embed(x)
            height, width = tokens.shape[-2:]
            tokens = tokens.flatten(2).transpose(1, 2)
            mine = []
            for layer in ours.layers:
                out, tokens, next_h, next_w = layer(tokens, height, width)
                mine.append(out.view(1, height, width, -1))
                height, width = next_h, next_w
            y = theirs.features[0](x)
            for stage, index in enumerate((1, 3, 5, 7)):
                y = theirs.features[index](y)
                with self.subTest(stage=stage):
                    torch.testing.assert_close(mine[stage], y, rtol=1e-4, atol=1e-4)
                if index < 7:
                    y = theirs.features[index + 1](y)

    def test_the_shifted_windows_are_masked_as_swin_does(self):
        window, shift = 4, 2
        mask = birefnet.shift_mask(8, 7, window, shift, 'cpu', torch.float32)
        # 8 × 7 padded to 8 × 8: four windows of 16 tokens.
        self.assertEqual(tuple(mask.shape), (4, 16, 16))
        self.assertEqual(set(mask.unique().tolist()), {-100.0, 0.0})
        # The first window holds one region; the last, the corner, four of 2 × 2 tokens.
        self.assertTrue(torch.equal(mask[0], torch.zeros(16, 16)))
        self.assertEqual(int((mask[3] == 0).sum()), 4 * 4**2)
        self.assertEqual(int((mask[1] == 0).sum()), 2 * 8**2)
        x = torch.randn(2, 8, 12, 5)
        windows = birefnet.window_partition(x, window)
        self.assertEqual(tuple(windows.shape), (2 * 6, 4, 4, 5))
        torch.testing.assert_close(birefnet.window_reverse(windows, window, 8, 12), x, rtol=0, atol=0)


if __name__ == '__main__':
    unittest.main()
