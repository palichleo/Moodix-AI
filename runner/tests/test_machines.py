"""One rule for every computer: what of a model goes to the card, what to locked RAM, and how it is read.

A model of 20 GiB (at a scale of 1/8192) is laid by the real pool from a real file on each of the cards and
RAM a user may have. No card is needed: a copy to it is a copy in RAM here."""

import itertools
import os
import tempfile
import unittest
from types import SimpleNamespace
from unittest import mock

# One GiB of a real computer.
UNIT = 128 * 1024
LAYERS = 80  # of a quarter of a GiB each


class MachinesTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        try:
            import comfy_kitchen  # noqa: F401
            import psutil  # noqa: F401
            import torch
            from safetensors.torch import save_file
        except ImportError:
            raise unittest.SkipTest('torch, comfy-kitchen, psutil and safetensors are required')
        cls.folder = tempfile.TemporaryDirectory()
        cls.path = os.path.join(cls.folder.name, 'model.safetensors')
        cls.weights = {
            f'blocks.{index}.weight': torch.randint(-128, 127, (UNIT // 1024, 256), dtype=torch.int8)
            for index in range(LAYERS)
        }
        save_file(cls.weights, cls.path)

    @classmethod
    def tearDownClass(cls):
        cls.folder.cleanup()

    def lay(self, card, total, free, resident=False):
        """What becomes of the model on a card of `card` GiB, beside `free` GiB of RAM available of `total`."""
        import torch

        from runner.models import pool as module
        from runner.models import residency

        table = residency.Residency()
        held = SimpleNamespace(gathered=0)
        seen = dict(gathered=0, least=free, mapped=0)

        def memory():
            kept = sum(arena.size for arena in table.arenas.values()) + held.gathered
            available = int(free * UNIT) - kept
            seen['least'] = min(seen['least'], available / UNIT)
            return SimpleNamespace(total=total * UNIT, available=available)

        gather, scatter, mapped = residency.Store.gather, residency.Store.scatter, residency.Mapped.get_tensor

        def gathering(store, keys, reserve=None):
            held.gathered = 0
            held.gathered = gather(store, keys, reserve)
            seen['gathered'] = max(seen['gathered'], held.gathered / UNIT)
            memory()
            return held.gathered

        def scattering(store):
            held.gathered = 0
            return scatter(store)

        def through_the_mapping(store, key):
            seen['mapped'] += 1
            return mapped(store, key)

        process = SimpleNamespace(memory_info=lambda: SimpleNamespace(rss=0))
        with (
            mock.patch.multiple(
                residency,
                RESIDENCY=table,
                GiB=UNIT,
                RESERVE=12 * UNIT,
                OTHERS_FLOOR=4 * UNIT,
                MIN_PART=UNIT,
            ),
            mock.patch.multiple(module, PIECE=UNIT, PIECE_RESERVE=UNIT, RECENT=0),
            mock.patch.multiple(residency.Store, gather=gathering, scatter=scattering),
            mock.patch.object(residency.Mapped, 'get_tensor', through_the_mapping),
            mock.patch('psutil.virtual_memory', memory),
            mock.patch('psutil.Process', return_value=process),
            mock.patch.object(torch.Tensor, 'to', lambda tensor, *_args, **_kwargs: tensor.clone()),
        ):
            store = residency.open_store(self.path, resident, reserve=4 * UNIT)
            pool = module.WeightPool({'model': store}, card * UNIT / module.GiB)
            pool.order = [('model', key, None) for key in self.weights]
            kept = pool.lay(4 * UNIT, 0)
            for (_, key, _), values in pool.gpu.items():
                self.assertTrue(torch.equal(values['weight'], self.weights[key]), key)
            streamed = [key for key in self.weights if ('model', key, None) not in pool.gpu]
            for key in streamed:
                self.assertTrue(torch.equal(store.get_tensor(key), self.weights[key]), key)
            found = dict(seen, laid=pool.bytes / UNIT, kept=kept / UNIT, whole=store.arena is not None)
            self.assertIsNone(store.gathered)
            pool.gpu.clear()
            store.close()
            table.clear()
        return found

    def test_each_card_holds_what_it_can_and_the_ram_is_never_exhausted(self):
        cards, rams = (3, 7, 11, 23), ((16, 5), (16, 9), (32, 14), (32, 26))
        for card, (total, free) in itertools.product(cards, rams):
            with self.subTest(card=card, ram=total, free=free):
                found = self.lay(card, total, free)
                self.assertAlmostEqual(found['laid'], min(card, 20), delta=0.25)
                # Read a piece at a time, whatever the size of the share.
                self.assertGreater(found['gathered'], 0)
                self.assertLessEqual(found['gathered'], 1.01)
                self.assertGreaterEqual(found['least'], 1)
                # The rest in locked RAM as far as it goes: what is free but for 4 GiB, and what the other
                # programs hold beyond the quarter of the RAM left to them (Residency._budget).
                room = free - 4 + max(0, total - free - max(4, total / 4))
                rest = max(0, 20 - card)
                self.assertAlmostEqual(found['kept'], min(rest, room), delta=0.3)

    def test_a_file_whole_in_ram_is_not_read_again(self):
        found = self.lay(11, 64, 50, resident=True)
        self.assertEqual((found['whole'], found['gathered'], found['kept'], found['mapped']), (True, 0, 0, 0))
        self.assertAlmostEqual(found['laid'], 11, delta=0.25)


if __name__ == '__main__':
    unittest.main()
