import unittest

import torch

from runner.models import minimax_h3_vae

CUDA = torch.cuda.is_available()


class LayoutTests(unittest.TestCase):
    def test_audio_decoder_alone_reads_only_its_weights_and_gives_the_same_stereo_samples(self):
        import json
        import tempfile
        from pathlib import Path
        from unittest import mock

        import diffusers
        from safetensors.torch import save_file

        cls = diffusers.AutoencoderKLMiniMaxH3Audio

        def small():
            return cls(encoder_dim=4, encoder_rates=(2,), latent_dim=8, latent_channels=4,
                       num_attention_heads=1, decoder_dim=8, decoder_rates=(2,), decoder_kernel_sizes=(4,))

        loaded = []

        def fill_cpu(model, tensors, dtype):
            self.assertEqual(dtype, torch.float32)
            loaded.append(set(tensors))
            model.load_state_dict(tensors, assign=True)

        with (
            tempfile.TemporaryDirectory() as folder,
            mock.patch.object(diffusers, 'AutoencoderKLMiniMaxH3Audio', small),
            mock.patch.object(minimax_h3_vae, '_fill', fill_cpu),
            torch.inference_mode(),
        ):
            path = Path(folder) / 'audio.safetensors'
            tensors = minimax_h3_vae.audio_model().state_dict()
            meta = json.dumps(dict(latents_mean=[0] * 4, latents_std=[1] * 4))
            save_file(tensors, path, metadata={'minimax_h3_audio_vae': meta})
            latents = torch.linspace(-1, 1, 2 * 4 * 16).reshape(2, 4, 16)
            whole = minimax_h3_vae.audio_vae(path)
            decoder = minimax_h3_vae.audio_vae(path, decoder_only=True)
            self.assertEqual(loaded[0], set(tensors))
            self.assertEqual(loaded[1], {k for k in tensors if k.startswith(('dec_in_proj.', 'decoder.'))})
            self.assertTrue(loaded[1] < loaded[0])
            self.assertTrue(torch.equal(whole.decode(latents).sample, decoder.decode(latents).sample))

    def test_a_feed_forward_swaps_its_halves_and_a_projection_is_read_per_head(self):
        value = torch.arange(24.0).reshape(12, 2)
        swapped = minimax_h3_vae.transform(value, ('swap_halves',))
        self.assertEqual(swapped.tolist(), torch.cat([value[6:], value[:6]]).tolist())
        # Two heads of [q k v], two rows each: the keys are rows 2-3 and 8-9.
        keys = minimax_h3_vae.transform(value, ('head_qkv', 2, 1))
        self.assertEqual(keys.tolist(), value[[2, 3, 8, 9]].tolist())
        self.assertIs(minimax_h3_vae.transform(value, None), value)

    @unittest.skipUnless(CUDA, 'the models are filled on the GPU')
    def test_a_model_is_filled_on_the_gpu_in_the_precision_asked(self):
        from accelerate import init_empty_weights

        with init_empty_weights():
            model = torch.nn.ModuleDict({'up': torch.nn.Linear(2, 4, bias=False), 'plain': torch.nn.Linear(2, 2)})
        tensors = {'up.weight': torch.arange(8.0).reshape(4, 2), 'plain.weight': torch.ones(2, 2)}
        tensors['plain.bias'] = torch.tensor([3.0, 4.0])
        minimax_h3_vae._fill(model, tensors, torch.bfloat16)
        self.assertEqual(model['up'].weight.device.type, 'cuda')
        self.assertEqual(model['up'].weight.dtype, torch.bfloat16)
        self.assertEqual(model['up'].weight.tolist(), tensors['up.weight'].tolist())
        self.assertEqual(model['plain'].bias.tolist(), [3.0, 4.0])

    @unittest.skipUnless(CUDA, 'the models are filled on the GPU')
    def test_a_tensor_the_file_lacks_is_named(self):
        from accelerate import init_empty_weights

        with init_empty_weights():
            model = torch.nn.ModuleDict({'up': torch.nn.Linear(2, 4, bias=False)})
        with self.assertRaisesRegex(ValueError, 'up.weight'):
            minimax_h3_vae._fill(model, {}, torch.bfloat16)


if __name__ == '__main__':
    unittest.main()
