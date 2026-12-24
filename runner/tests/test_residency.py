import json
import os
import struct
import tempfile
import unittest
from types import SimpleNamespace


class ResidencyTest(unittest.TestCase):
    def test_resident_store_matches_safetensors_and_reloads_changed_files(self):
        try:
            import torch
            import psutil  # noqa: F401
            from safetensors import safe_open
            from safetensors.torch import save_file
        except ImportError:
            self.skipTest('torch, psutil and safetensors are required')
        from runner.models import residency

        saved = residency.RESERVE
        residency.RESERVE = 0
        try:
            with tempfile.TemporaryDirectory() as folder:
                path = os.path.join(folder, 'weights.safetensors')
                tensors = {
                    'odd': torch.tensor([1, 2, 3], dtype=torch.uint8),  # misaligns what follows
                    'f32': torch.randn(3, 5),
                    'bf16': torch.randn(7).to(torch.bfloat16),
                    'i8': torch.arange(10, dtype=torch.int8),
                    'fp8': torch.randn(4).to(torch.float8_e4m3fn),
                }
                save_file(tensors, path, metadata={'kind': 'test'})
                store = residency.open_store(path)
                self.assertIsNotNone(store.arena)
                self.assertEqual(store.metadata(), {'kind': 'test'})
                with safe_open(path, framework='pt') as reference:
                    for key in reference.keys():
                        a, b = store.get_tensor(key), reference.get_tensor(key)
                        self.assertEqual((a.dtype, a.shape), (b.dtype, b.shape))
                        self.assertTrue(torch.equal(a.float(), b.float()), key)
                self.assertEqual(store.get_slice('f32').get_shape(), [3, 5])
                self.assertIs(residency.open_store(path, 'if-present').arena, store.arena)
                save_file({'f32': torch.zeros(2)}, path)
                self.assertIsNone(residency.open_store(path, 'if-present').arena)
                self.assertEqual(residency.open_store(path).get_tensor('f32').tolist(), [0.0, 0.0])
        finally:
            residency.RESERVE = saved
            residency.RESIDENCY.clear()


class PartlyLockedArenaTest(unittest.TestCase):
    def test_an_arena_larger_than_the_share_allowed_is_locked_up_to_a_tensor_boundary(self):
        try:
            import torch
            import psutil
            from safetensors.torch import save_file
        except ImportError:
            self.skipTest('torch, psutil and safetensors are required')
        if not torch.cuda.is_available():
            self.skipTest('no GPU')
        from unittest.mock import patch

        from runner.models import residency

        megabyte = 1024**2
        size = 3 * megabyte + 7
        tensors = {f'layer{index}.weight': torch.randint(-127, 128, (size,), dtype=torch.int8) for index in range(4)}
        tensors['small.scale'] = torch.randn(5)
        with tempfile.TemporaryDirectory() as folder:
            path = os.path.join(folder, 'model.safetensors')
            save_file(tensors, path)
            # Room for two of the four layers: those asked for first are the ones locked.
            share = (2 * (3 * megabyte + 7) + 3 * residency.PAGE) / psutil.virtual_memory().total
            store = residency.open_store(path, resident=False)
            try:
                with patch.object(residency, 'PIN_SHARE', share):
                    store.keep(['layer2.weight', 'layer3.weight'], reserve=0, spare=['layer0.weight', 'layer1.weight'])
                arena = store.part
                self.assertGreater(arena.pinned, 2 * 3 * megabyte)
                self.assertLess(arena.pinned, arena.size)
                self.assertEqual(arena.pinned % residency.PAGE, 0)
                self.assertEqual(arena.data.data_ptr() % residency.PAGE, 0)
                locked = {key for key in arena.keys if arena.header[key]['data_offsets'][1] <= arena.pinned}
                self.assertEqual(locked, {'layer2.weight', 'layer3.weight'})
                # Every tensor, locked or not, copies to the GPU and reads back the same.
                for key, value in tensors.items():
                    copied = store.get_tensor(key).to('cuda', non_blocking=True)
                    torch.cuda.synchronize()
                    self.assertTrue(torch.equal(copied.cpu(), value), key)
            finally:
                store.close()
                residency.RESIDENCY.clear()


class LockedInBlocksTest(unittest.TestCase):
    """The driver 621.40 refuses to lock more than 7.5 GiB in one block: the 11 to 14 GiB a video model copies at
    every step stayed unlocked, all of them."""

    def test_more_than_the_driver_locks_in_one_block_is_locked_in_several(self):
        try:
            import psutil  # noqa: F401
            import torch
            from safetensors.torch import save_file
        except ImportError:
            self.skipTest('torch, psutil and safetensors are required')
        from unittest.mock import patch

        from runner.models import residency

        megabyte = 1024**2
        blocks, taken, limit = {}, [], 3 * megabyte

        def register(pointer, length, _flags):
            if length > limit or len(blocks) == room:
                return 2
            blocks[pointer] = length
            taken.append(length)
            return 0

        driver = SimpleNamespace(
            cudaHostRegister=register, cudaHostUnregister=lambda pointer: 0 if blocks.pop(pointer, None) else 713
        )
        sizes = (megabyte, megabyte + 7, 3, megabyte // 2, 2 * megabyte + 1, 5, megabyte, 700_001, megabyte)
        weights = {f'{index}.weight': torch.randint(-127, 128, (size,), dtype=torch.int8)
                   for index, size in enumerate(sizes)}  # fmt: skip
        weights['scale'] = torch.randn(11)
        table = residency.Residency()
        with (
            tempfile.TemporaryDirectory() as folder,
            patch.multiple(residency, RESIDENCY=table, PIN_BLOCK=2 * megabyte, MIN_PART=1, RESERVE=0),
            patch.multiple(torch.cuda, is_available=lambda: True, cudart=lambda: driver, synchronize=lambda: None),
            patch.object(residency, 'forget_refusal', lambda _torch: True),
        ):
            path = os.path.join(folder, 'model.safetensors')
            save_file(weights, path)
            for resident in (False, True):
                for room in (100, 2):
                    with self.subTest(resident=resident, room=room):
                        taken.clear()
                        with residency.open_store(path, resident) as store:
                            store.keep(set(weights), reserve=0)
                            arena = store.arena if resident else store.part
                            for key, value in weights.items():
                                self.assertTrue(torch.equal(store.get_tensor(key), value), key)
                            if room == 2:
                                # The driver has no more to give: nothing stays locked, as before.
                                self.assertEqual((arena.pinned, blocks, len(taken)), (0, {}, 2))
                                continue
                            self.assertEqual(arena.pinned, arena.size)
                            self.assertGreater(len(blocks), 1)
                            held = arena.data.data_ptr()
                            for key in weights:
                                # Each tensor whole in one block.
                                start, end = (held + offset for offset in arena.header[key]['data_offsets'])
                                inside = [first <= start and end <= first + size for first, size in blocks.items()]
                                self.assertEqual(sum(inside), 1, key)
                        table.clear()
                        self.assertEqual(blocks, {}, 'every block is given back')
                    table.clear()


class PartialArenaTest(unittest.TestCase):
    def test_only_the_weights_asked_for_are_kept_in_ram_the_others_are_read_from_the_file(self):
        try:
            import torch
            import psutil  # noqa: F401
            from safetensors.torch import save_file
        except ImportError:
            self.skipTest('torch, psutil and safetensors are required')
        from runner.models import residency

        try:
            with tempfile.TemporaryDirectory() as folder:
                path = os.path.join(folder, 'model.safetensors')
                tensors = {
                    'first.weight': torch.arange(12, dtype=torch.int8).reshape(3, 4),
                    'odd': torch.tensor([1, 2, 3], dtype=torch.uint8),  # misaligns what follows
                    'second.weight': torch.randn(5, 7).to(torch.bfloat16),
                    'second.weight_scale': torch.randn(5, 1),
                    'third.weight': torch.randn(2, 2),
                }
                save_file(tensors, path)
                # The whole file is not kept (a model too large for that): it is read as mapped.
                store = residency.open_store(path, resident=False)
                self.assertIsNone(store.arena)
                asked = ['second.weight', 'second.weight_scale', 'third.weight', 'not in the file']
                kept = store.keep(asked, reserve=0)
                self.assertGreaterEqual(kept, 5 * 7 * 2 + 5 * 4 + 4 * 4)
                # At most a page of padding per tensor (each starts on a page of its own).
                self.assertLessEqual(kept, 5 * 7 * 2 + 5 * 4 + 4 * 4 + 3 * residency.PAGE)
                arena = store.part
                self.assertEqual(arena.keys, {'second.weight', 'second.weight_scale', 'third.weight'})
                # Every tensor reads the same wherever it comes from.
                for key, value in tensors.items():
                    read = store.get_tensor(key)
                    self.assertEqual((read.dtype, read.shape), (value.dtype, value.shape), key)
                    self.assertTrue(torch.equal(read.float(), value.float()), key)
                self.assertEqual(set(store.keys()), set(tensors))
                # The kept ones come from the arena, packed and aligned; the others from the file.
                held = arena.data.data_ptr()
                inside = lambda tensor: held <= tensor.data_ptr() < held + arena.size  # noqa: E731
                self.assertTrue(inside(store.get_tensor('second.weight')))
                self.assertFalse(inside(store.get_tensor('first.weight')))
                self.assertTrue(all(arena.header[key]["data_offsets"][0] % residency.PAGE == 0 for key in arena.keys))
                # Asked again for a part of what is held (the next video): the same arena.
                again = residency.open_store(path, resident=False)
                again.keep(['third.weight'], reserve=0)
                self.assertIs(again.part, arena)
                self.assertEqual(arena.users, 2)
                # Built with a little to spare, it serves a need that grows by that much.
                spared = residency.open_store(path, resident=False)
                spared.keep(['first.weight'], reserve=0, spare=['first.weight', 'second.weight'])
                wide = spared.part
                self.assertEqual(wide.keys, {'first.weight', 'second.weight'})
                spared.keep(['first.weight', 'second.weight'], reserve=0, spare=['third.weight'])
                self.assertIs(spared.part, wide)
                spared.close()
                # Asked for more (a larger video keeps less on the GPU): built again.
                again.keep(['first.weight', 'third.weight'], reserve=0)
                self.assertIsNot(again.part, arena)
                self.assertEqual(again.part.keys, {'first.weight', 'third.weight'})
                self.assertEqual(arena.users, 1)
                # The arena that was replaced is released when its last reader is done with it,
                # not left page-locked behind.
                self.assertIsNotNone(arena.data)
                store.close()
                self.assertIsNone(arena.data)
                self.assertFalse(arena.pinned)
                # A store kept from one video to the next, alone to read its part: asked for more,
                # that part is released before the new one looks for its room in RAM, not after.
                old, seen = again.part, []
                real = residency.RESIDENCY._make_room
                residency.RESIDENCY._make_room = lambda *args: seen.append(old.data is None) or real(*args)
                try:
                    again.keep(['first.weight', 'second.weight', 'third.weight'], reserve=0)
                finally:
                    del residency.RESIDENCY._make_room
                self.assertEqual(seen, [True])
                self.assertEqual(again.part.keys, {'first.weight', 'second.weight', 'third.weight'})
                self.assertEqual(again.part.users, 1)
                # Kept open with a model, a store maps its file anew to let go of the pages it
                # read; what it holds in locked RAM stays, and everything still reads the same.
                held, mapped = again.part, again.mapping
                again.reopen()
                self.assertIsNot(again.mapping, mapped)
                self.assertIs(again.part, held)
                for key, value in tensors.items():
                    self.assertTrue(torch.equal(again.get_tensor(key).float(), value.float()), key)
                again.close()
                self.assertEqual(again.part, None)
                # A file that is resident whole needs no part of it kept again.
                saved = residency.RESERVE
                residency.RESERVE = 0
                try:
                    whole = residency.open_store(path)
                    self.assertIsNotNone(whole.arena)
                    self.assertEqual(whole.keep(['third.weight'], reserve=0), 0)
                    whole.close()
                finally:
                    residency.RESERVE = saved
        finally:
            residency.RESIDENCY.clear()


class EvictionTest(unittest.TestCase):
    """Memory short while a generation runs: the arenas it reads from stay, the others go."""

    def test_an_arena_a_store_reads_from_is_never_evicted(self):
        try:
            import psutil
        except ImportError:
            self.skipTest('psutil is required')
        from runner.models import residency

        released = []

        def arena(name, users):
            return SimpleNamespace(users=users, size=1, pinned=False, release=lambda: released.append(name))

        table = residency.Residency()
        table.arenas['vae'] = arena('vae', users=1)
        table.arenas['old'] = arena('old', users=0)
        table.arenas['audio'] = arena('audio', users=1)
        saved_reserve, saved_memory = residency.RESERVE, psutil.virtual_memory
        residency.RESERVE = 4
        # 10 units in all; 2 available, 2 more once the idle arena is gone.
        psutil.virtual_memory = lambda: SimpleNamespace(total=10, available=2 + 2 * ('old' in released))
        try:
            # A file that must not send another away (a text encoder beside its model) is not
            # loaded when it does not fit as things are, and nothing leaves; with a smaller
            # reserve of its own it fits without anyone leaving.
            self.assertFalse(table._make_room(3, evict=False))
            self.assertEqual(released, [])
            self.assertTrue(table._make_room(1, reserve=1, evict=False))
            self.assertEqual(released, [])
            # Even with the idle arena gone the file does not fit: it will be read from its mapping.
            self.assertFalse(table._make_room(3))
            self.assertEqual(released, ['old'])
            self.assertEqual(list(table.arenas), ['vae', 'audio'])
            # A store closes: its arena may go when room is needed again, the one still read stays.
            table.drop(table.arenas['vae'])
            self.assertFalse(table._make_room(3))
            self.assertEqual(released, ['old', 'vae'])
            self.assertEqual(list(table.arenas), ['audio'])
            # Unloading between generations leaves alone what is still being read.
            table.clear()
            self.assertEqual(released, ['old', 'vae'])
            self.assertEqual(len(table.arenas), 0)
        finally:
            residency.RESERVE, psutil.virtual_memory = saved_reserve, saved_memory


class PartStaysTest(unittest.TestCase):
    """The part of a model that a creation leaves in locked RAM serves the next one."""

    def test_opening_the_files_of_the_next_creation_does_not_send_the_part_away(self):
        try:
            import psutil  # noqa: F401
            import torch
            from safetensors.torch import save_file
        except ImportError:
            self.skipTest('torch, psutil and safetensors are required')
        from unittest.mock import patch

        from runner.models import residency

        megabyte = 1024**2
        table = residency.Residency()
        weights = {f'{name}.weight': torch.randint(-127, 128, (4 * megabyte,), dtype=torch.int8) for name in 'abcd'}
        # 20 MiB of RAM available less what is held, 6 to be left free: the model (16) never fits whole.
        memory = lambda: SimpleNamespace(  # noqa: E731
            total=64 * megabyte, available=20 * megabyte - sum(arena.size for arena in table.arenas.values())
        )
        try:
            with (
                tempfile.TemporaryDirectory() as folder,
                patch.multiple(residency, RESIDENCY=table, MIN_PART=1),
                patch('psutil.virtual_memory', memory),
            ):
                model, vae = os.path.join(folder, 'model.safetensors'), os.path.join(folder, 'vae.safetensors')
                save_file(weights, model)
                save_file({'vae.weight': torch.zeros(5 * megabyte, dtype=torch.int8)}, vae)
                reserve, copied = 6 * megabyte, ['b.weight', 'c.weight', 'd.weight']
                with residency.open_store(model, reserve=reserve) as store:
                    self.assertIsNone(store.arena)
                    store.keep(copied, reserve)
                    part = store.part
                self.assertEqual((part.keys, part.users), (frozenset(copied), 0))
                # The next creation: the whole model does not fit, whatever leaves. Then the VAE, which would
                # fit if the part left. Then the part is asked for again.
                with (
                    residency.open_store(model, reserve=reserve) as store,
                    residency.open_store(vae, reserve=reserve) as other,
                ):
                    self.assertIsNone(other.arena)
                    store.keep(copied, reserve)
                    self.assertIs(store.part, part)
                    self.assertEqual(part.users, 1)
                    for key, value in weights.items():
                        self.assertTrue(torch.equal(store.get_tensor(key), value), key)
                self.assertEqual((table.stats['loads'], part.users), (1, 0))
                # Nobody reads it any more: a file that fits in its place may have it.
                with residency.open_store(vae, reserve=reserve) as other:
                    self.assertIsNotNone(other.arena)
                self.assertIsNone(part.data)
        finally:
            table.clear()


class ForgottenFileTest(unittest.TestCase):
    """A model another one takes the place of (Wan 2.2, 0.6.134) gives its locked RAM back."""

    def test_what_is_held_of_a_file_leaves_whole_and_in_part_unless_it_is_being_read(self):
        from runner.models import residency

        released = []

        def arena(name, users=0):
            return SimpleNamespace(users=users, size=3, pinned=True, release=lambda: released.append(name))

        table = residency.Residency()
        high, low = os.path.abspath('high.safetensors'), os.path.abspath('low.safetensors')
        table.arenas[high] = arena('high')
        table.arenas[high + residency.PARTIAL] = arena('high part')
        table.arenas[low + residency.PARTIAL] = arena('low part')
        self.assertEqual(table.forget('high.safetensors'), 6)
        self.assertEqual(released, ['high', 'high part'])
        self.assertEqual(list(table.arenas), [low + residency.PARTIAL])
        # A file a store still reads from stays; one that is not held is nothing to let go.
        table.arenas[low + residency.PARTIAL].users = 1
        self.assertEqual(table.forget(low), 0)
        self.assertEqual(table.forget('other.safetensors'), 0)
        self.assertEqual((released, len(table.arenas)), (['high', 'high part'], 1))


class RoomForTheChatModel(unittest.TestCase):
    def test_idle_arenas_leave_oldest_first_until_the_chat_model_has_its_room(self):
        try:
            import psutil
        except ImportError:
            self.skipTest('psutil is required')
        from runner.models import residency

        released, sizes = [], {'encoder': 5, 'vae': 1, 'model': 13}

        def arena(name, users):
            return SimpleNamespace(users=users, size=sizes[name], pinned=False, release=lambda: released.append(name))

        table = residency.Residency()
        # Least recently used first: the text encoder, then the model; the VAE is still read.
        table.arenas['encoder'] = arena('encoder', 0)
        table.arenas['vae'] = arena('vae', 1)
        table.arenas['model'] = arena('model', 0)
        saved = psutil.virtual_memory
        # 4 units available, and what each arena gives back once gone.
        psutil.virtual_memory = lambda: SimpleNamespace(total=32, available=4 + sum(sizes[name] for name in released))
        try:
            # Room enough already: nothing leaves.
            self.assertEqual(table.leave_room(4), 0)
            self.assertEqual(released, [])
            # 8 wanted: the encoder alone gives it.
            self.assertEqual(table.leave_room(8), 5)
            self.assertEqual(released, ['encoder'])
            self.assertEqual(list(table.arenas), ['vae', 'model'])
            # More than all of them give: the idle ones go, never the one still read.
            self.assertEqual(table.leave_room(100), 13)
            self.assertEqual(released, ['encoder', 'model'])
            self.assertEqual(list(table.arenas), ['vae'])
        finally:
            psutil.virtual_memory = saved

    def test_on_every_size_of_machine_only_what_the_chat_model_lacks_leaves(self):
        """Krea 2 keeps its files after two images (its encoder without sending anyone away, then
        its model, 4 GiB reserve each), then the chat model comes back and asks its room + 2 GiB.
        The system and the usual programs take 4 GiB + 15 % of the RAM."""
        try:
            import psutil
        except ImportError:
            self.skipTest('psutil is required')
        from runner.models import residency

        def after_images_then_chat(total, chat):
            used, held, table = 4 + 0.15 * total, {}, residency.Residency()

            def available():
                return (total - used - sum(held.values())) * GiB

            psutil.virtual_memory = lambda: SimpleNamespace(total=total * GiB, available=available())

            def admit(name, size, evict):
                if name in held:
                    table.arenas.move_to_end(name)
                elif table._make_room(size * GiB, 4 * GiB, evict):
                    held[name] = size
                    table.arenas[name] = SimpleNamespace(
                        users=0, size=size * GiB, pinned=False, release=lambda: held.pop(name)
                    )

            for _ in range(2):
                admit('encoder', 4.9, evict=False)
                admit('model', 13.5, evict=True)
            kept = sorted(held)
            table.leave_room(int((chat + 2) * GiB))
            return kept, sorted(held), available() / GiB

        GiB = 1024**3
        saved = psutil.virtual_memory
        try:
            # A big machine: both files stay, the chat model has its room beside them.
            kept, left, free = after_images_then_chat(64, 8.3)
            self.assertEqual((kept, left), (['encoder', 'model'], ['encoder', 'model']))
            self.assertGreaterEqual(free, 8.3 + 2)
            # A big chat model on 48 GiB: the encoder leaves, the model (used last) stays.
            kept, left, free = after_images_then_chat(48, 20)
            self.assertEqual((kept, left), (['encoder', 'model'], ['model']))
            self.assertGreaterEqual(free, 20 + 2)
            # 32 GiB and less room: everything idle leaves for the chat model.
            kept, left, free = after_images_then_chat(32, 8.3)
            self.assertEqual((kept, left), (['encoder', 'model'], []))
            # 16 GiB: the model never stayed; what can leave leaves, short of the room, no error.
            kept, left, free = after_images_then_chat(16, 8.3)
            self.assertEqual((kept, left), (['encoder'], []))
            self.assertLess(free, 8.3 + 2)
            # 8 GiB: nothing was kept, nothing to give.
            self.assertEqual(after_images_then_chat(8, 2.5)[:2], ([], []))
        finally:
            psutil.virtual_memory = saved


def _safetensors(path, tensors):
    """A safetensors file written by hand: {name: bytes}, each stored as I8."""
    header, offset = {}, 0
    for name, data in tensors.items():
        header[name] = dict(dtype='I8', shape=[len(data)], data_offsets=[offset, offset + len(data)])
        offset += len(data)
    encoded = json.dumps(header).encode()
    with open(path, 'wb') as handle:
        handle.write(struct.pack('<Q', len(encoded)) + encoded + b''.join(tensors.values()))
    return 8 + len(encoded)


class ComesFirstTest(unittest.TestCase):
    """The weights a model copies at every step are read into locked RAM before the other programs
    are served, down to the share left to them; and a part of them rather than none."""

    def machine(self, total, available, own):
        import psutil

        GiB = 1024**3
        saved = psutil.virtual_memory, psutil.Process
        psutil.virtual_memory = lambda: SimpleNamespace(total=int(total * GiB), available=int(available * GiB))
        psutil.Process = lambda: SimpleNamespace(memory_info=lambda: SimpleNamespace(rss=int(own * GiB)))
        self.addCleanup(lambda: setattr(psutil, 'virtual_memory', saved[0]))
        self.addCleanup(lambda: setattr(psutil, 'Process', saved[1]))

    def test_what_the_other_programs_hold_beyond_their_share_counts_as_room(self):
        try:
            import psutil  # noqa: F401
        except ImportError:
            self.skipTest('psutil is required')
        from runner.models import residency

        GiB = 1024**3
        part, reserve = 11.4 * GiB, 4 * GiB
        claimed = lambda: round(residency.Residency()._claim(part, reserve) / GiB, 1)  # noqa: E731
        # 32 GiB, a browser and a chat window (13.9 GiB): 0.2 GiB short of the reserve, the part
        # was left unlocked. They give way down to a quarter of the RAM.
        self.machine(31.8, 14.9, 3)
        self.assertFalse(residency.Residency()._make_room(part, reserve, True))
        self.assertEqual(claimed(), 11.4)
        # Another program holding 23 GiB: still all of it, taken from that program.
        self.machine(31.8, 6, 3)
        self.assertEqual(claimed(), 11.4)
        # 16 GiB, where nothing can be asked of the others: the part that leaves the reserve free.
        self.machine(15.9, 10, 3)
        self.assertEqual(claimed(), 6.0)
        # 8 GiB: nothing, as before. 64 GiB: all of it, without asking anything of anyone.
        self.machine(7.9, 3, 1.4)
        self.assertEqual(claimed(), 0)
        self.machine(63.8, 50, 3)
        self.assertEqual(claimed(), 11.4)
        # What this process holds in locked RAM is its own, not the others' to give.
        table = residency.Residency()
        table.arenas['held'] = SimpleNamespace(pinned=12 * GiB, users=1)
        self.machine(31.8, 6, 3)
        self.assertEqual(round(table._budget(reserve) / GiB, 1), 4.9)

    def test_a_part_cut_short_holds_the_first_tensors_and_is_kept_until_the_rest_fits(self):
        try:
            import torch
            import psutil  # noqa: F401
            from safetensors.torch import save_file
        except ImportError:
            self.skipTest('torch, psutil and safetensors are required')
        from unittest.mock import patch

        from runner.models import residency

        megabyte = 1024**2
        tensors = {name + '.weight': torch.randint(-127, 128, (megabyte,), dtype=torch.int8) for name in 'abcd'}
        table = residency.RESIDENCY
        try:
            with tempfile.TemporaryDirectory() as folder, patch.object(residency, 'MIN_PART', 1):
                path = os.path.join(folder, 'model.safetensors')
                save_file(tensors, path)
                store = residency.open_store(path, resident=False)
                asked = ['b.weight', 'c.weight', 'd.weight']
                # Room for two of the three asked for (and for nothing of what is held to spare).
                with patch.object(table, '_claim', lambda size, reserve=None: 2 * megabyte + 2 * residency.PAGE):
                    kept = store.keep(asked, reserve=0, spare=['a.weight'])
                short = store.part
                self.assertEqual(short.keys, {'b.weight', 'c.weight'})
                self.assertEqual((kept, short.asked), (short.size, frozenset(tensors)))
                self.assertGreater(short.whole, short.size)
                held = short.data.data_ptr()
                inside = lambda tensor: held <= tensor.data_ptr() < held + short.size  # noqa: E731
                self.assertEqual([inside(store.get_tensor(key)) for key in asked], [True, True, False])
                for key, value in tensors.items():
                    self.assertTrue(torch.equal(store.get_tensor(key), value), key)
                # The next video asks the same while RAM is as short: the same part, not built again.
                loads = table.stats['loads']
                with patch.object(table, '_budget', lambda reserve=None: 0):
                    store.keep(asked, reserve=0, spare=['a.weight'])
                self.assertIs(store.part, short)
                self.assertEqual((table.stats['loads'], short.users), (loads, 1))
                # RAM allows the rest: built whole, the short one released.
                store.keep(asked, reserve=0, spare=['a.weight'])
                self.assertIsNot(store.part, short)
                self.assertEqual(store.part.keys, set(tensors))
                self.assertEqual(store.part.size, store.part.whole)
                self.assertIsNone(short.data)
                # Less than a part worth building: none, the file is read through its mapping.
                store.close()
                table.clear()
                store = residency.open_store(path, resident=False)
                with patch.object(residency, 'MIN_PART', 3 * megabyte):
                    with patch.object(table, '_claim', lambda size, reserve=None: 2 * megabyte + 2 * residency.PAGE):
                        self.assertEqual(store.keep(asked, reserve=0), 0)
                self.assertIsNone(store.part)
                store.close()
        finally:
            table.clear()


class MeasureTest(unittest.TestCase):
    def test_the_size_of_a_tensor_comes_from_the_header_of_the_file(self):
        from runner.models import residency

        with tempfile.TemporaryDirectory() as folder:
            path = os.path.join(folder, 'weights.safetensors')
            _safetensors(path, {'a.weight': b'a' * 1000, 'a.weight_scale': b's' * 10})
            # Through its mapping, as a file too large to be kept in RAM.
            with residency.open_store(path, False) as store:
                self.assertEqual(store.measure('a.weight'), (1000, 1))
                self.assertEqual(store.measure('a.weight_scale'), (10, 1))
                with self.assertRaises(KeyError):
                    store.measure('absent')


class ReaderTest(unittest.TestCase):
    """A file read from the disk a little ahead of its use, where RAM has no room to keep it."""

    def setUp(self):
        try:
            import torch  # noqa: F401
        except ImportError:
            self.skipTest('torch is required')
        self.folder = tempfile.TemporaryDirectory()
        self.path = os.path.join(self.folder.name, 'weights.safetensors')
        self.tensors = {name: bytes([index + 1]) * 1000 for index, name in enumerate('abcdef')}
        _safetensors(self.path, self.tensors)

    def tearDown(self):
        self.folder.cleanup()

    def test_tensors_come_ahead_of_their_use_in_the_order_given(self):
        from runner.models import residency

        reader = residency.Reader(self.path, list('abcdef'), ahead=2500)
        try:
            for name in 'abcdef':
                self.assertEqual(bytes(reader.take(name).numpy().tobytes()), self.tensors[name], name)
            # Never more than its window at once, and nothing was left for the caller to read.
            said = reader.summary()
            self.assertEqual(said['direct_gib'], 0)
            self.assertLessEqual(reader.held, 2500)
            self.assertIsNone(reader.take('absent'), 'a key it does not follow is left to the mapping')
        finally:
            reader.close()
        self.assertFalse(reader.thread.is_alive())

    def test_a_tensor_asked_for_out_of_turn_is_read_at_once_and_only_once(self):
        from runner.models import residency

        reader = residency.Reader(self.path, list('abcdef'), ahead=2500)
        try:
            # The last one first: the window fills with a and b, the caller reads f itself.
            self.assertEqual(bytes(reader.take('f').numpy().tobytes()), self.tensors['f'])
            for name in 'abcde':
                self.assertEqual(bytes(reader.take(name).numpy().tobytes()), self.tensors[name], name)
            # Asked for again (a layer run twice): read again, the same.
            self.assertEqual(bytes(reader.take('c').numpy().tobytes()), self.tensors['c'])
            reader.thread.join(timeout=5)
            self.assertNotIn('f', reader.ready)
        finally:
            reader.close()

    def test_a_tensor_read_ahead_and_asked_for_again_is_read_at_once(self):
        # (0.6.367) Taken from what was read ahead, its key was not noted as passed: asked for again, the caller
        # waited for the thread to come to it, which it never does (it reads the others meanwhile).
        import threading

        from runner.models import residency

        gate = threading.Event()

        class Held(residency.Reader):
            def _read(self, handle, offset, size):
                # The thread reads the first tensor, then is held on the next one (a slow disk).
                if threading.current_thread() is getattr(self, 'thread', None) and offset != self.plan['a'][0]:
                    gate.wait(10)
                return super()._read(handle, offset, size)

        reader = Held(self.path, list('abcdef'), ahead=2500)
        try:
            self.assertEqual(bytes(reader.take('a').numpy().tobytes()), self.tensors['a'])
            self.assertEqual(reader.summary()['direct_gib'], 0, 'the first one came from what was read ahead')
            again = []
            asked = threading.Thread(target=lambda: again.append(reader.take('a')), daemon=True)
            asked.start()
            asked.join(3)
            waited = asked.is_alive()
            gate.set()
            asked.join(10)
            self.assertFalse(waited, 'asked for again, it is read by the caller without waiting for the thread')
            self.assertEqual(bytes(again[0].numpy().tobytes()), self.tensors['a'])
            # The others still come ahead of their use.
            for name in 'bcdef':
                self.assertEqual(bytes(reader.take(name).numpy().tobytes()), self.tensors[name], name)
        finally:
            gate.set()
            reader.close()

    def test_several_tensors_are_read_at_once_inside_the_window(self):
        # (0.6.458) One thread read them one after the other, at 2 GiB/s from a disk that gives more than twice
        # that to several requests at once: here two readings are held until both have begun.
        import threading

        from runner.models import residency

        both, lock, begun = threading.Event(), threading.Lock(), []

        class Together(residency.Reader):
            def _read(self, handle, offset, size):
                with lock:
                    begun.append(offset)
                    if len(begun) >= 2:
                        both.set()
                # (The caller's own reading, out of turn, is not held: none is asked here.)
                both.wait(5)
                return super()._read(handle, offset, size)

        reader = Together(self.path, list('abcdef'), ahead=2500, readers=2)
        try:
            self.assertTrue(both.wait(5), 'two tensors are read at the same time')
            for name in 'abcdef':
                self.assertEqual(bytes(reader.take(name).numpy().tobytes()), self.tensors[name], name)
            said = reader.summary()
            self.assertEqual(said['direct_gib'], 0, 'each came from what was read ahead')
            # Never more than its window at once, what is being read counted in it.
            self.assertLessEqual(reader.held + reader.flight, 2500)
        finally:
            both.set()
            reader.close()
        self.assertFalse(any(thread.is_alive() for thread in reader.threads), 'every thread ends with it')

    def test_the_window_holds_what_is_read_and_what_is_being_read(self):
        # Four threads and a window of two tensors: never three of them in RAM at once, whatever their order.
        import threading

        from runner.models import residency

        lock, most = threading.Lock(), [0]

        class Counted(residency.Reader):
            def _read(self, handle, offset, size):
                with lock:
                    most[0] = max(most[0], self.held + self.flight)
                return super()._read(handle, offset, size)

        reader = Counted(self.path, list('abcdef'), ahead=2500, readers=4)
        try:
            for name in 'abcdef':
                self.assertEqual(bytes(reader.take(name).numpy().tobytes()), self.tensors[name], name)
            self.assertLessEqual(most[0], 2500)
            self.assertEqual(reader.summary()['direct_gib'], 0)
        finally:
            reader.close()

    def test_a_reading_that_fails_is_left_to_who_asks_for_it(self):
        # A thread whose reading fails stops; its tensor, and those no thread reads any more, are read by the
        # caller, which is told the error of the disk when it has one.
        from runner.models import residency

        class Broken(residency.Reader):
            def _read(self, handle, offset, size):
                if handle is not self.handle:
                    raise OSError('the disk is gone')
                return super()._read(handle, offset, size)

        reader = Broken(self.path, list('abcdef'), ahead=2500, readers=3)
        try:
            for name in 'abcdef':
                self.assertEqual(bytes(reader.take(name).numpy().tobytes()), self.tensors[name], name)
            self.assertEqual(reader.summary()['ahead_gib'], 0)
            self.assertTrue(reader.done)
        finally:
            reader.close()

    def test_the_file_is_read_past_the_systems_cache_whatever_the_place_and_the_type_of_a_tensor(self):
        # (0.6.458) Read through the system's cache by several threads, the file stayed there for the whole video
        # (4 to 6 GiB of RAM less). Past the cache a read is made of whole sectors: a tensor that starts
        # anywhere in one, of any type, is still its own bytes.
        from unittest import mock

        import torch

        from runner.models import residency

        floats = [1.5, -2.25, 3.0, 1e-3, 7.0]
        # (A name of 3 letters keeps the header's length odd or even as it falls: the offsets below are in the file.)
        payload = {
            'odd': b'\x07' * 3,
            'floats': struct.pack('<5f', *floats),
            'large': bytes(range(256)) * 40,
            'halves': struct.pack('<4e', 0.5, -1.0, 2.0, 4.0),
            'last': b'\x09' * 5,
        }
        header, offset = {}, 0
        for name, data in payload.items():
            dtype = {'floats': 'F32', 'halves': 'F16'}.get(name, 'U8')
            width = {'F32': 4, 'F16': 2}.get(dtype, 1)
            header[name] = dict(dtype=dtype, shape=[len(data) // width], data_offsets=[offset, offset + len(data)])
            offset += len(data)
        encoded = json.dumps(header).encode()
        with open(self.path, 'wb') as handle:
            handle.write(struct.pack('<Q', len(encoded)) + encoded + b''.join(payload.values()))

        def read(reader):
            try:
                found = {name: reader.take(name) for name in payload}
                self.assertEqual(found['floats'].dtype, torch.float32)
                single = [struct.unpack('<f', struct.pack('<f', value))[0] for value in floats]
                self.assertEqual(found['floats'].tolist(), single)
                self.assertEqual(found['halves'].tolist(), [0.5, -1.0, 2.0, 4.0])
                for name in ('odd', 'large', 'last'):
                    self.assertEqual(bytes(found[name].numpy().tobytes()), payload[name], name)
                # Read ahead or by the caller, a second time: the same.
                self.assertEqual(reader.take('floats').tolist(), found['floats'].tolist())
                return reader.unbuffered, len(reader.threads)
            finally:
                reader.close()

        unbuffered, threads = read(residency.Reader(self.path, list(payload), ahead=4096))
        if os.name == 'nt':
            self.assertEqual([unbuffered, threads], [True, min(residency.READERS, len(payload))])
        # Where the file cannot be read so: one thread through the cache, as before, the same tensors.
        with mock.patch.object(residency, '_unbuffered', lambda *_a, **_k: None):
            self.assertEqual(read(residency.Reader(self.path, list(payload), ahead=4096)), (False, 1))
        # A volume that refuses such reads is found out when the file is opened, not at the first tensor.
        if os.name == 'nt':
            handle = residency._unbuffered(self.path)
            self.assertIsNotNone(handle)
            handle.close()
        self.assertIsNone(residency._unbuffered(os.path.join(self.folder.name, 'absent.safetensors')))

    def test_a_store_follows_its_file_only_when_it_is_not_kept_in_ram(self):
        try:
            import psutil  # noqa: F401
        except ImportError:
            self.skipTest('psutil is required')
        from runner.models import residency

        with residency.open_store(self.path, False) as store:
            self.assertTrue(store.follow(list('abc')))
            self.assertFalse(store.follow(list('abc')), 'once')
            for name in 'abcdef':
                self.assertEqual(bytes(store.get_tensor(name).numpy().tobytes()), self.tensors[name], name)
            reader = store.reader
            self.assertGreater(reader.stats['ahead_gib'] + reader.stats['direct_gib'], 0)
        self.assertFalse(reader.thread.is_alive(), 'closed with its store')
        table = residency.Residency()
        saved = residency.RESIDENCY
        residency.RESIDENCY = table
        try:
            with residency.open_store(self.path, reserve=0) as store:
                if store.arena is not None:
                    self.assertFalse(store.follow(list('abc')), 'a file kept in RAM needs no reader')
                    self.assertIsNone(store.reader)
        finally:
            table.clear()
            residency.RESIDENCY = saved


class PrefetchTest(unittest.TestCase):
    def test_reads_ahead_only_the_wanted_weights_of_mapped_files(self):
        from runner.models import residency

        with tempfile.TemporaryDirectory() as folder:
            path = os.path.join(folder, 'weights.safetensors')
            base = _safetensors(
                path,
                {
                    'a.weight': b'a' * 1000,
                    'a.weight_scale': b's' * 10,
                    'unused.weight': b'u' * 5000,
                    'b.weight': b'b' * 2000,
                    'b.bias': b'c' * 20,
                },
            )
            # A weight comes with its scale and bias; close ranges are read as one.
            self.assertEqual(
                residency.weight_ranges(path, ['a.weight', 'b.weight'], gap=100),
                [(base, base + 1010), (base + 6010, base + 8030)],
            )
            self.assertEqual(residency.weight_ranges(path, ['a.weight', 'b.weight'], gap=5000), [(base, base + 8030)])
            mapped = SimpleNamespace(arena=None)
            ahead = residency.prefetch(
                {'model': path}, {'model': mapped}, [('model', 'a.weight', None), ('model', 'b.weight', 1)]
            )
            ahead._thread.join(timeout=10)
            self.assertTrue(ahead.done)
            report = ahead.stop()
            self.assertEqual(ahead.bytes, 8030)  # one range: the default gap spans the unused tensor
            self.assertNotIn('error', report)
            # A file held in RAM is already read in sequence: nothing to do.
            resident = SimpleNamespace(arena=object())
            self.assertIsNone(residency.prefetch({'model': path}, {'model': resident}, [('model', 'a.weight', None)]))
            self.assertIsNone(residency.prefetch({'model': path}, {'model': mapped}, [('other', 'a.weight', None)]))

    def test_with_a_window_the_read_stays_just_ahead_of_what_the_model_uses(self):
        import time
        from runner.models import residency

        with tempfile.TemporaryDirectory() as folder:
            path = os.path.join(folder, 'weights.safetensors')
            base = _safetensors(path, {'a.weight': b'a' * 10000})
            used = [0]
            ahead = residency.Prefetch([(path, [(base, base + 10000)])], chunk=1000, window=2000, lead=lambda: used[0])
            time.sleep(0.3)
            self.assertFalse(ahead.done)
            self.assertEqual(ahead.bytes, 3000)  # one chunk past the window, then it waits
            used[0] = 4000
            time.sleep(0.3)
            self.assertEqual(ahead.bytes, 7000)
            used[0] = 10000
            ahead._thread.join(timeout=10)
            self.assertEqual(ahead.bytes, 10000)
            self.assertEqual(ahead.stop()['window_gib'], 0.0)
            # Stopped while it waits (the step is over): it ends at once.
            waiting = residency.Prefetch([(path, [(base, base + 10000)])], chunk=1000, window=0, lead=lambda: 0)
            time.sleep(0.1)
            waiting.stop()
            self.assertTrue(waiting.done)

    def test_a_plan_too_large_for_the_ram_follows_the_layers_not_the_file(self):
        from runner.models import residency

        with tempfile.TemporaryDirectory() as folder:
            path = os.path.join(folder, 'weights.safetensors')
            # Stored by name, as ComfyUI does: block 10 before block 2.
            base = _safetensors(
                path,
                {
                    'blocks.0.fc.weight': b'a' * 100,
                    'blocks.0.fc.weight_scale': b's' * 10,
                    'blocks.1.fc.weight': b'b' * 100,
                    'blocks.10.fc.weight': b'c' * 100,
                    'blocks.2.fc.weight': b'd' * 100,
                    'blocks.2.fc.bias': b'e' * 10,
                },
            )
            names = {
                f'transformer_blocks.{index}.fc.weight': ('model', f'blocks.{index}.fc.weight', None)
                for index in (0, 1, 10, 2)
            }
            order = residency.use_order(names)
            self.assertEqual(
                [key for _role, key, _part in order], [f'blocks.{index}.fc.weight' for index in (0, 1, 2, 10)]
            )
            # Three parts of one stored tensor (q, k, v) are one read.
            order.insert(1, ('model', 'blocks.0.fc.weight', 1))
            plan = residency._as_used({'model': path}, order, lambda role: True)
            self.assertEqual(
                plan,
                [
                    (path, [(base, base + 210)]),  # blocks 0 and 1 follow each other in the file
                    (path, [(base + 310, base + 420)]),  # block 2 and its bias
                    (path, [(base + 210, base + 310)]),  # block 10, stored before it
                ],
            )
            self.assertEqual(residency._as_used({'model': path}, order, lambda role: False), [])
            saved = residency._fits
            residency._fits = lambda plan: False
            try:
                ahead = residency.prefetch(
                    {'model': path}, {'model': SimpleNamespace(arena=None)}, order, lead=lambda: 10**9
                )
            finally:
                residency._fits = saved
            ahead._thread.join(timeout=10)
            self.assertEqual((ahead.bytes, ahead.window, ahead.error), (420, residency.WINDOW, None))

    def test_a_missing_file_is_reported_not_raised(self):
        from runner.models import residency

        ahead = residency.Prefetch([(os.path.join(tempfile.gettempdir(), 'atelier-missing.safetensors'), [(0, 10)])])
        self.assertIn('error', ahead.stop())


if __name__ == '__main__':
    unittest.main()


class FillTest(unittest.TestCase):
    """A file read into a buffer by several threads (residency._fill)."""

    def _file(self, folder, size):
        path = os.path.join(folder, 'bytes.bin')
        content = bytes(index * 7 % 251 for index in range(size))
        with open(path, 'wb') as handle:
            handle.write(content)
        return path, content

    def test_stretches_land_where_asked_whatever_the_number_of_threads(self):
        from runner.models import residency

        saved = residency.CHUNK
        residency.CHUNK = 1000  # many pieces from a small file
        try:
            with tempfile.TemporaryDirectory() as folder:
                path, content = self._file(folder, 50_000)
                # Out of order in the buffer, one of them shorter than a piece, one empty.
                spans = [(100, 30_000, 12_345), (40_000, 0, 7_001), (20_000, 20_000, 10), (5, 29_000, 0)]
                for readers in (1, 2, 4, 9):
                    buffer = bytearray(50_000)
                    residency._fill(path, memoryview(buffer), spans, readers=readers)
                    expected = bytearray(50_000)
                    for source, target, length in spans:
                        expected[target : target + length] = content[source : source + length]
                    self.assertEqual(buffer, expected, readers)
        finally:
            residency.CHUNK = saved

    def test_a_file_shorter_than_asked_is_an_error_not_a_buffer_left_half_read(self):
        from runner.models import residency

        with tempfile.TemporaryDirectory() as folder:
            path, _content = self._file(folder, 1_000)
            with self.assertRaises(OSError):
                residency._fill(path, memoryview(bytearray(4_000)), [(0, 0, 4_000)], readers=3)


class GatheredTest(unittest.TestCase):
    """The share of a model that is laid on the GPU as it opens is read from its file in one go
    (Wan 2.2, 0.6.174): through the mapping it came page by page, 1.4 GiB/s on a disk that gives 5.5."""

    def test_tensors_gathered_are_read_together_into_a_buffer_the_store_lets_go_of(self):
        try:
            import torch
            import psutil  # noqa: F401
            from safetensors.torch import save_file
        except ImportError:
            self.skipTest('torch, psutil and safetensors are required')
        from runner.models import residency

        try:
            with tempfile.TemporaryDirectory() as folder:
                path = os.path.join(folder, 'model.safetensors')
                tensors = {
                    'first.weight': torch.arange(12, dtype=torch.int8).reshape(3, 4),
                    'odd': torch.tensor([1, 2, 3], dtype=torch.uint8),  # misaligns what follows
                    'second.weight': torch.randn(5, 7).to(torch.bfloat16),
                    'second.weight_scale': torch.randn(5, 1),
                    'third.weight': torch.randn(2, 2),
                }
                save_file(tensors, path)
                store = residency.open_store(path, resident=False)
                asked = ['second.weight_scale', 'first.weight', 'second.weight', 'not in the file']
                read = store.gather(asked, reserve=0)
                # What was asked and is in the file, each tensor aligned as torch aligns its own.
                self.assertGreaterEqual(read, 12 + 5 * 7 * 2 + 5 * 4)
                self.assertLessEqual(read, 12 + 5 * 7 * 2 + 5 * 4 + 3 * 64)
                buffer = store.gathered
                self.assertEqual(set(buffer.header), {'first.weight', 'second.weight', 'second.weight_scale'})
                self.assertTrue(all(entry['data_offsets'][0] % 64 == 0 for entry in buffer.header.values()))
                # Ordinary RAM of the store's own: never locked, in no table of what is kept.
                self.assertEqual(buffer.pinned, 0)
                self.assertEqual(len(residency.RESIDENCY.arenas), 0)
                start = buffer.data.data_ptr()
                inside = lambda tensor: start <= tensor.data_ptr() < start + buffer.size  # noqa: E731

                def same():
                    for key, value in tensors.items():
                        found = store.get_tensor(key)
                        self.assertEqual((found.dtype, found.shape), (value.dtype, value.shape), key)
                        self.assertTrue(torch.equal(found.float(), value.float()), key)

                # Every tensor reads the same wherever it comes from: these from the buffer, the others from the file.
                same()
                self.assertTrue(inside(store.get_tensor('second.weight')))
                self.assertTrue(inside(store.get_tensor('first.weight')))
                self.assertFalse(inside(store.get_tensor('third.weight')))
                # What is kept in locked RAM for the steps is read from there, gathered or not.
                store.keep(['second.weight'], reserve=0)
                self.assertFalse(inside(store.get_tensor('second.weight')))
                self.assertTrue(inside(store.get_tensor('first.weight')))
                # Let go of: read from the file again.
                store.scatter()
                self.assertIsNone(store.gathered)
                same()
                # RAM does not allow it, or nothing is asked: nothing is read, the file serves as before.
                self.assertEqual(store.gather(['first.weight'], reserve=10**18), 0)
                self.assertIsNone(store.gathered)
                self.assertEqual(store.gather([], reserve=0), 0)
                self.assertEqual(store.gather(['not in the file'], reserve=0), 0)
                same()
                # A store that closes lets go of what it gathered.
                store.gather(['third.weight'], reserve=0)
                store.close()
                self.assertIsNone(store.gathered)
                # A file kept whole in RAM has nothing to gather.
                whole = residency.open_store(path, reserve=0)
                self.assertIsNotNone(whole.arena)
                self.assertEqual(whole.gather(['first.weight'], reserve=0), 0)
                self.assertIsNone(whole.gathered)
                whole.close()
        finally:
            residency.RESIDENCY.clear()


class ReadAheadTest(unittest.TestCase):
    """The share of a model goes to the card in pieces, the next one read while the last is laid there: one after
    the other, the disk waited for the bus and the bus for the disk (9 GiB of Krea 2: 5.5 s, then 2.6)."""

    LAYERS = 12

    def setUp(self):
        try:
            import comfy_kitchen  # noqa: F401
            import psutil  # noqa: F401
            import torch
            from safetensors.torch import save_file
        except ImportError:
            self.skipTest('torch, comfy-kitchen, psutil and safetensors are required')
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.path = os.path.join(folder.name, 'model.safetensors')
        layer = lambda: torch.randint(-128, 127, (64, 64), dtype=torch.int8)  # noqa: E731
        self.weights = {f'{index:02}.weight': layer() for index in range(self.LAYERS)}
        save_file(self.weights, self.path)

    def lay(self, copied=lambda: None, fill=None):
        """The model laid three layers a piece by the real pool; what each piece was read into. No card is
        needed: a copy to it is a copy in RAM, `copied` being told of each."""
        import torch
        from unittest import mock

        from runner.models import pool as module
        from runner.models import residency

        buffers, real, clone = [], residency._fill, torch.Tensor.clone

        def filling(path, view, spans, readers=None):
            buffers.append(torch.frombuffer(view, dtype=torch.uint8).data_ptr())
            (fill or real)(path, view, spans, readers)

        def to(tensor, *_args, **_kwargs):
            copied()
            return clone(tensor)

        with (
            mock.patch.multiple(module, PIECE=3 * 64 * 64, PIECE_RESERVE=0),
            mock.patch.object(residency, '_fill', filling),
            mock.patch.object(torch.Tensor, 'to', to),
            residency.open_store(self.path, resident=False) as store,
        ):
            pool = module.WeightPool({'model': store}, 1)
            pool.order = [('model', key, None) for key in self.weights]
            try:
                pool.preload()
            finally:
                held = [getattr(store, name, None) for name in ('gathered', 'foreseen', 'buffer')]
                self.assertEqual(held, [None] * 3)
            for (_, key, _), values in pool.gpu.items():
                self.assertTrue(torch.equal(values['weight'], self.weights[key]), key)
            self.assertEqual(len(pool.gpu), self.LAYERS)
        return buffers

    def test_a_piece_is_read_while_the_one_before_is_laid(self):
        import threading

        from runner.models import residency

        started, pieces, seen, real = threading.Event(), [], [], residency._fill

        def fill(*args):
            pieces.append(args)
            if len(pieces) == 2:
                started.set()
            real(*args)

        # The first layer of the first piece waits on its way to the card until the second piece is being read.
        self.lay(copied=lambda: seen or seen.append(started.wait(5)), fill=fill)
        self.assertEqual(seen, [True])

    def test_two_buffers_serve_every_piece(self):
        buffers = self.lay()
        self.assertEqual(len(buffers), 4)
        self.assertEqual((buffers[2], buffers[3]), (buffers[0], buffers[1]))

    def test_tensors_asked_for_in_turn_are_read_before_it(self):
        # (The text encoder of Krea 2, where it finds no room in RAM: through the mapping of its file it came
        # page by page.)
        import torch
        from unittest import mock

        from runner.models import residency

        mapped = []
        with (
            mock.patch.object(residency.Mapped, 'get_tensor', lambda _file, key: mapped.append(key)),
            residency.open_store(self.path, resident=False) as store,
        ):
            read = []
            for key in store.in_turn(self.weights, 3 * 64 * 64, 0):
                read.append(key)
                self.assertTrue(torch.equal(store.get_tensor(key), self.weights[key]), key)
            self.assertEqual((read, mapped), (list(self.weights), []))
            # Left on the way (the card is full), it keeps nothing.
            turn = store.in_turn(self.weights, 3 * 64 * 64, 0)
            next(turn)
            turn.close()
            self.assertEqual((store.gathered, store.foreseen, store.buffer), (None, None, None))

    def test_a_piece_that_cannot_be_read_stops_the_loading_and_leaves_nothing_behind(self):
        from runner.models import residency

        real, pieces = residency._fill, []

        def fill(path, view, spans, readers=None):
            pieces.append(spans)
            if len(pieces) == 3:
                raise OSError('Unexpected end of ' + path)
            real(path, view, spans, readers)

        with self.assertRaisesRegex(OSError, 'Unexpected end'):
            self.lay(fill=fill)
        # The engine goes on: the next creation reads the file whole.
        self.assertEqual(len(self.lay()), 4)


class ArenaRefusedTest(unittest.TestCase):
    def test_memory_the_system_itself_refuses_falls_back_to_the_mapping(self):
        # (0.6.366) The RAM is there, and Windows has no more to commit (its paging file is full, programs that
        # reserve without touching): the buffer of the arena is refused in the words of the allocator of torch,
        # « DefaultCPUAllocator: not enough memory », and the creation failed on them. The part of a file kept
        # (partial) and what is gathered of it took that refusal already: the file is read through its mapping.
        import torch
        from safetensors.torch import save_file
        from unittest import mock

        from runner.models import residency

        saved = residency.RESERVE
        residency.RESERVE = 0
        real = torch.empty

        def refused(*args, **kwargs):
            # (The buffer of an arena alone: bytes, one dimension.)
            if kwargs.get('dtype') is torch.uint8 and len(args) == 1 and args[0] > 1024:
                raise RuntimeError(
                    '[enforce fail at alloc_cpu.cpp:114] data. DefaultCPUAllocator: not enough memory: '
                    f'you tried to allocate {args[0]} bytes.'
                )
            return real(*args, **kwargs)

        try:
            with tempfile.TemporaryDirectory() as folder:
                path = os.path.join(folder, 'weights.safetensors')
                weights = torch.randn(64, 64)
                save_file({'w': weights}, path)
                skipped = residency.RESIDENCY.stats['skipped']
                with mock.patch.object(torch, 'empty', refused):
                    self.assertIsNone(residency.RESIDENCY.arena(path))
                    store = residency.open_store(path)
                self.assertIsNone(store.arena)
                self.assertIsNotNone(store.mapping)
                self.assertEqual(residency.RESIDENCY.stats['skipped'], skipped + 2)
                # What it reads is the file all the same.
                self.assertTrue(torch.equal(store.get_tensor('w'), weights))
                store.close()
                # Nothing is kept of the refusal: the memory given again, the file has its arena.
                again = residency.open_store(path)
                self.assertIsNotNone(again.arena)
                self.assertTrue(torch.equal(again.get_tensor('w'), weights))
                again.close()
        finally:
            residency.RESERVE = saved
            residency.RESIDENCY.clear()
