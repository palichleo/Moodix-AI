"""What the user reads of a failure (runner.said): every refusal the engine writes, in French on the screen."""

import ast
from pathlib import Path
import re
import tempfile
import unittest

from runner.said import CARD, ENGINE, FRENCH, about, said

ROOT = Path(__file__).parent.parent
# Words that no French sentence of the engine holds.
ENGLISH = re.compile(r'\b(?:the|not|must|missing|unsupported|invalid|unexpected|needs|requires|failed)\b', re.I)


def _sample(node):
    """The text of a message as it may be, a number where a value goes; None when none of it is written there."""
    if isinstance(node, ast.Constant):
        return node.value if isinstance(node.value, str) else None
    if isinstance(node, ast.JoinedStr):
        return ''.join(part.value if isinstance(part, ast.Constant) else '7' for part in node.values)
    if isinstance(node, ast.BinOp) and isinstance(node.op, ast.Add):
        left, right = _sample(node.left), _sample(node.right)
        return None if left is None and right is None else (left or '7') + (right or '7')
    return None


def written():
    """(place, message) of every error raised in the engine, the command lines and the tests left out."""
    for path in sorted(ROOT.rglob('*.py')):
        name = path.relative_to(ROOT).as_posix()
        if name.startswith('tests/') or name == 'bench.py' or '.venv' in name:
            continue
        for node in ast.walk(ast.parse(path.read_text(encoding='utf-8'))):
            if isinstance(node, ast.Raise) and isinstance(node.exc, ast.Call) and node.exc.args:
                text = _sample(node.exc.args[0])
                if text and ' ' in text and not text.startswith('usage:'):
                    yield f'{name}:{node.lineno}', text


def job(**given):
    base = dict(
        pipeline='wan22',
        mediaType='video',
        components=dict(model='D:/Modeles/haut.safetensors', vae='D:/Modeles/vae.safetensors'),
        loras=[dict(id='neige', path='D:/Modeles/loras/neige.safetensors', strength=1)],
    )
    return dict(base, **given)


class SaidTest(unittest.TestCase):
    def test_no_refusal_written_in_the_engine_reaches_the_screen_in_english(self):
        messages = list(written())
        self.assertGreater(len(messages), 250)
        for place, text in messages:
            for method in ('generate', 'frames', 'make_scene', 'convert'):
                with self.subTest(place=place, method=method):
                    told = said(ValueError(text), method, job())
                    self.assertTrue(FRENCH.search(told), told)
                    self.assertIsNone(ENGLISH.search(told), told)
                    self.assertNotRegex(told, r'[{}]')

    def test_what_is_written_for_the_user_goes_as_it_is(self):
        kept = [text for _, text in written() if re.search('[éèêàç’«]', text)]
        self.assertGreater(len(kept), 70)
        for text in kept:
            with self.subTest(text=text):
                self.assertEqual(said(ValueError(text), 'generate', job()), text)

    def test_the_file_is_named_with_what_can_be_done(self):
        lora = 'Incompatible LoRA: none of its layers belongs to this model (made for another one?)'
        self.assertEqual(
            said(ValueError(lora), 'preflight', job()),
            'Le LoRA « neige.safetensors » n’est pas fait pour Wan 2.2 : retirez-le, ou choisissez-en un autre.',
        )
        # Two LoRAs, and nothing says which: none is accused.
        two = job(loras=[dict(id=name, path=f'D:/{name}.safetensors', strength=1) for name in ('a1', 'b2')])
        self.assertIn('Le LoRA choisi n’est pas fait', said(ValueError(lora), 'preflight', two))
        with self.assertRaises(ValueError) as refused:
            with about('D:/b2.safetensors'):
                raise ValueError(lora)
        self.assertEqual(str(refused.exception), lora, 'the journal keeps the words of the engine')
        self.assertIn('« b2.safetensors »', said(refused.exception, 'preflight', two))
        self.assertEqual(
            said(ValueError('Unsupported Wan VAE tensor: decoder.conv1.weight'), 'preflight', job()),
            'Le fichier « vae.safetensors » ne convient pas à Wan 2.2 (« VAE vidéo ») : choisissez-en un autre.',
        )

    def test_a_damaged_file_is_named_by_whoever_reads_it(self):
        from runner.models.headers import header

        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder, 'été.safetensors')
            path.write_bytes(b'<!DOCTYPE html><html>not a model</html>')
            with self.assertRaises(ValueError) as refused:
                header(path)
        self.assertEqual(
            said(refused.exception, 'preflight', job()),
            'Le fichier « été.safetensors » est abîmé ou n’est pas un modèle : téléchargez-le à nouveau, '
            'ou choisissez-en un autre.',
        )

    def test_what_nobody_foresaw_is_a_failure_of_the_engine(self):
        self.assertIn('La conversion', said(RuntimeError('boom'), 'convert'))
        self.assertIn('La carte graphique est pleine', said(RuntimeError('CUDA out of memory.'), 'convert'))
        for error in (
            RuntimeError('mat1 and mat2 shapes cannot be multiplied (77x2048 and 4096x5120)'),
            OSError(22, 'Invalid argument', 'D:/Téléchargements/le modèle.bin'),
            RuntimeError("cannot open 'D:/les modèles/un fichier.bin'"),
            KeyError('step'),
            ValueError(''),
        ):
            with self.subTest(error=error):
                self.assertEqual(said(error, 'generate', job()), ENGINE)
        self.assertIn('Les images de cette vidéo', said(RuntimeError('boom'), 'frames', {}))

    def test_what_the_system_refuses_says_what_to_do(self):
        self.assertIn('Le disque est plein', said(OSError(28, 'No space left on device'), 'generate', job()))
        gone = said(FileNotFoundError(2, 'No such file or directory', 'D:/Modeles/x.safetensors'), 'generate', job())
        self.assertIn('« x.safetensors » est introuvable', gone)

    def test_what_the_application_reads_is_left_to_it(self):
        # The full card: told by the application, with the size asked for. And what no user reads.
        for text in (
            'CUDA out of memory. Tried to allocate 306.00 MiB.',
            'CUDA driver error: device not ready\nFailed to create GPU mapping',
            'INTERNAL ASSERT FAILED at "c10/cuda/CUDACachingAllocator.cpp"',
        ):
            self.assertTrue(CARD.search(text))
            self.assertEqual(said(RuntimeError(text), 'generate', job()), text)
        self.assertEqual(said(ValueError('Invalid release parameters'), 'release', {}), 'Invalid release parameters')


if __name__ == '__main__':
    unittest.main()
