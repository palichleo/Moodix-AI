"""Keep model files resident in RAM between jobs, like ComfyUI's model cache.

The worker process outlives jobs. Each large safetensors file is read once,
sequentially, into one RAM arena (one buffer per file: no per-tensor
allocator rounding) and page-locked with cudaHostRegister when the system
allows it. Later jobs then read weights from RAM instead of faulting the file
mapping in again, and page-locked arenas make the host-to-GPU copies of
streamed weights about twice as fast and truly asynchronous.

Arenas are kept least-recently-used within a RAM budget that always leaves a
reserve for the system and the chat model; a file that does not fit is read
through its mapping as before.

`open_store(path)` returns a `safe_open`-compatible store backed by an arena.
"""

import ctypes
import json
import os
import sys
import threading
from collections import OrderedDict
from concurrent.futures import ThreadPoolExecutor, wait

from runner.models import forgotten
from runner.models.headers import header_size

GiB = 1024**3
RESERVE = 12 * GiB  # never let arenas push free RAM below this
# Never page-lock more than this share of the physical RAM. On Windows, locked memory is mapped
# into the GPU's shared memory, half the RAM at most: 15.9 of 31.8 GiB locked left the driver
# nothing (« CUDA error: out of memory » at the first copy), 14.5 GiB ran well.
PIN_SHARE = 0.45
MIN_PINNED = 1024**2  # nor a buffer this small
# RAM is locked in blocks of this size at most. On 24/12 (32 GiB of RAM, driver 621.40) the system refused more
# than 7.5 GiB in one block, where 14.2 had passed on 16/12, and took 12 to 14 in blocks of 512 MiB or 2 GiB: the
# whole part of a video model was copied from unlocked memory at every step.
PIN_BLOCK = GiB
# What the weights a model copies to the GPU at every step leave to the system and to the other
# programs when they are read into locked RAM (Residency.partial): a quarter of the RAM, 4 GiB
# at least. Beyond that the other programs give way: Windows moves their idle memory to its
# paging file while this part is read, and they find it again a moment after they are used.
# The user's choice (14/11): the application comes first. Unlocked for want of 0.2 GiB beside a
# browser and a chat window, that part made every step take twice as long.
OTHERS_SHARE = 0.25
OTHERS_FLOOR = 4 * GiB
# A part cut short for want of RAM is worth building from this size on.
MIN_PART = GiB
PAGE = 4096  # where a partial arena's tensors start (see Residency.partial, _pin)
CHUNK = 32 * 1024**2
# Threads that read a file into an arena together (see _fill).
READERS = 4
# The thread that starts the reading of the next piece of a file (see Store.foresee).
AHEAD = ThreadPoolExecutor(1, 'ahead')

_DTYPES = {
    'F64': 'float64',
    'F32': 'float32',
    'F16': 'float16',
    'BF16': 'bfloat16',
    'I64': 'int64',
    'I32': 'int32',
    'I16': 'int16',
    'I8': 'int8',
    'U8': 'uint8',
    'BOOL': 'bool',
    'F8_E4M3': 'float8_e4m3fn',
    'F8_E5M2': 'float8_e5m2',
}


def _header(path):
    with open(path, 'rb') as handle:
        length = header_size(handle.read(8))
        header = json.loads(handle.read(length))
    return header, 8 + length


def _fill(path, view, spans, readers=None):
    """Read stretches of a file into a buffer: `spans` are (offset in the file, offset in the
    buffer, bytes), `view` the buffer's memoryview.

    Several threads read them, a chunk each at a time, in the order of the spans. One thread
    spent its time on the pages of the new buffer as much as on the file: 12.6 GiB already in
    the system's cache took 4.4 s with one, 2.1 s with four and 1.8 s with eight (17/11),
    and a disk that answers several requests at once is asked for several."""
    pieces = [
        (source + done, target + done, min(CHUNK, length - done))
        for source, target, length in spans
        for done in range(0, length, CHUNK)
    ]
    turn, failures = iter(pieces), []
    lock = threading.Lock()

    def read():
        try:
            with open(path, 'rb', buffering=0) as handle:
                while not failures:
                    with lock:
                        piece = next(turn, None)
                    if piece is None:
                        return
                    source, target, length = piece
                    handle.seek(source)
                    done = 0
                    while done < length:
                        count = handle.readinto(view[target + done : target + length])
                        if not count:
                            raise OSError('Unexpected end of ' + str(path))
                        done += count
        except BaseException as failure:  # noqa: BLE001 - raised again by the caller's thread
            failures.append(failure)

    count = max(1, min(READERS if readers is None else readers, len(pieces)))
    workers = [threading.Thread(target=read, daemon=True) for _ in range(count - 1)]
    for worker in workers:
        worker.start()
    read()
    for worker in workers:
        worker.join()
    if failures:
        raise failures[0]


def forget_refusal(torch, load=ctypes.CDLL, platform=sys.platform):
    """What CUDA keeps of a lock it refused, taken off its hands. Returns whether it could be asked.

    The answer of the call is not all of it: the refusal also stays as the last error of the thread, and the
    next copy or product PyTorch launches, that has nothing to do with it, reads it there and fails for it
    (« CUDA error: out of memory » on a card with 10 GiB free, 20/12; the creation was made again from its
    start). PyTorch gives no access to that call: its own library of CUDA, open already, is asked."""
    try:
        major = str(torch.version.cuda).partition('.')[0]
        if platform == 'win32':
            name = os.path.join(os.path.dirname(torch.__file__), 'lib', f'cudart64_{major}.dll')
        else:
            name = f'libcudart.so.{major}'
        load(name).cudaGetLastError()
        return True
    except (OSError, AttributeError, TypeError):
        return False


def _blocks(length, cuts):
    """[(start, stop)] of the blocks the first `length` bytes of a buffer are locked in: PIN_BLOCK at most,
    each from one of `cuts` to another (offsets where a tensor starts on a page of its own; the last one ends
    the buffer), so that no tensor is in two of them: its copy would fail (« Copy is larger than memobj
    size »). A tensor larger than a block has one of its own; without cuts, all is one block."""
    found, start, inside = [], 0, [cut for cut in cuts if 0 < cut < length] + [length]
    for index, stop in enumerate(inside):
        if stop == length or inside[index + 1] - start > PIN_BLOCK:
            found.append((start, stop))
            start = stop
    return found


class Arena:
    def __init__(self, path, stamp, header, base, data, pinned, cuts=()):
        self.path, self.stamp, self.header, self.base = path, stamp, header, base
        # `pinned`: the bytes locked, from the start, in the blocks that `cuts` allow (see _blocks).
        self.data, self.pinned, self.cuts = data, pinned, cuts
        self.size = data.numel()
        # Open stores reading from this arena: it is not released under them (see Residency.hold).
        self.users = 0
        # The tensors held when the arena is a part of the file only (see Residency.partial); what
        # was asked for when it was built, and the bytes all of that takes: more than `size` when
        # RAM allowed a part of it only.
        self.keys = None
        self.asked = None
        self.whole = self.size

    def tensor(self, key):
        import torch

        info = self.header[key]
        start, end = info['data_offsets']
        dtype = getattr(torch, _DTYPES[info['dtype']])
        raw = self.data[start:end]
        if start % dtype.itemsize:  # odd-length predecessor: aligned copy
            raw = raw.clone()
        return raw.view(dtype).reshape(info['shape'])

    def release(self):
        import torch

        if self.pinned:
            # Copies from this arena may still be in flight.
            torch.cuda.synchronize()
            for start, _stop in _blocks(self.pinned, self.cuts):
                if torch.cuda.cudart().cudaHostUnregister(self.data.data_ptr() + start) != 0:
                    forget_refusal(torch)
            self.pinned = False
        self.data = None


def _paged(size):
    """A buffer of `size` bytes that starts on a page (torch aligns its own on 64 bytes)."""
    import torch

    block = torch.empty(size + PAGE, dtype=torch.uint8)
    skip = -block.data_ptr() % PAGE
    return block[skip : skip + size]


def _paced(header):
    """(the header of a file whose tensors are laid as they follow each other in it, but for one that starts on
    a page every PIN_BLOCK bytes; the stretches to read, as _fill takes them, from the start of the data; where
    those tensors start, and the end)."""
    packed, spans, cuts, size, start, reached = {}, [], [], 0, 0, None
    if '__metadata__' in header:
        packed['__metadata__'] = header['__metadata__']
    listed = [key for key in header if key != '__metadata__']
    for key in sorted(listed, key=lambda name: header[name]['data_offsets']):
        first, last = header[key]['data_offsets']
        if not spans or size > start and size + last - first - start > PIN_BLOCK:
            size = start = -(-size // PAGE) * PAGE
            cuts.append(start)
            reached = None
        if first != reached:
            spans.append([first, size, 0])
        packed[key] = dict(header[key], data_offsets=[size, size + last - first])
        spans[-1][2] += last - first
        size, reached = size + last - first, last
    return packed, spans, [*cuts, size]


def _gathered(path, header, base, keys, reserve=None, buffer=None):
    """`keys` of a file (its `header`, its data from byte `base` on) read together into one buffer of
    ordinary RAM, as an arena of no table (never locked, let go by whoever holds it); None when nothing
    is asked or RAM does not allow it above `reserve` (RESERVE unless given). `buffer`: one that is no
    longer read, filled again when it is large enough. See Store.gather."""
    import torch

    packed, size, spans = {}, 0, []
    wanted = {key for key in keys if key in header and key != '__metadata__'}
    for key in sorted(wanted, key=lambda name: header[name]['data_offsets'][0]):
        start, end = header[key]['data_offsets']
        # (Each tensor where torch would align its own: read in place whatever its precision.)
        size = -(-size // 64) * 64
        packed[key] = dict(header[key], data_offsets=[size, size + end - start])
        spans.append((base + start, size, end - start))
        size += end - start
    if not size:
        return None
    if buffer is not None and buffer.numel() >= size:
        data = buffer
    else:
        try:
            import psutil

            if psutil.virtual_memory().available - size < (RESERVE if reserve is None else reserve):
                return None
        except ImportError:
            pass
        try:
            # (Whole chunks: the pieces of a file are not quite of one size, and the next takes its place.)
            data = torch.empty(-(-size // CHUNK) * CHUNK, dtype=torch.uint8)
        except (MemoryError, RuntimeError):
            return None
    _fill(path, memoryview(data.numpy()), spans)
    arena = Arena(path, None, packed, base, data, 0)
    arena.size = size
    return arena


# How the table names the arena that holds a part of a file, beside the one that holds it whole.
PARTIAL = '|part'


class Residency:
    def __init__(self):
        self.arenas = OrderedDict()
        self.lock = threading.Lock()
        self.stats = dict(hits=0, loads=0, load_seconds=0.0, skipped=0)

    @staticmethod
    def _stamp(path):
        status = os.stat(path)
        return status.st_size, status.st_mtime_ns

    def arena(self, path, reserve=None, evict=True, pin=True):
        """The file's arena, loading it if RAM allows; None to fall back to the mapping.

        `reserve` (bytes) is the RAM this file must leave free, RESERVE when not given: a family
        whose files are small beside the machine's memory keeps them with less. `evict` False
        loads the file only if it fits as things are, without sending another one away (a text
        encoder must not push out the model that every step reads). `pin` False leaves it
        unlocked: a file read once per prompt leaves the share of locked RAM to the model.
        """
        import time
        import torch

        path = os.path.abspath(path)
        stamp = self._stamp(path)
        with self.lock:
            found = self.arenas.get(path)
            if found and found.stamp == stamp:
                self.arenas.move_to_end(path)
                self.stats['hits'] += 1
                return found
            if found:
                self._discard(self.arenas.pop(path))
            header, base = _header(path)
            size = stamp[0] - base
            if self._hopeless(size, reserve) or not self._make_room(size, reserve, evict):
                self.stats['skipped'] += 1
                return None
            started = time.perf_counter()
            # (0.6.366) The system refused the memory itself (its paging file is full), though the RAM is
            # there: taken as partial() and _gathered take it. The file is read through its mapping then;
            # the creation failed on the words of the allocator of torch.
            header, spans, cuts = _paced(header)
            try:
                data = _paged(cuts[-1])
            except (MemoryError, RuntimeError):
                self.stats['skipped'] += 1
                return None
            _fill(path, memoryview(data.numpy()), [(base + first, start, length) for first, start, length in spans])
            arena = Arena(path, stamp, header, base, data, self._pin(data, cuts) if pin else 0, cuts)
            self.arenas[path] = arena
            self.stats['loads'] += 1
            self.stats['load_seconds'] += time.perf_counter() - started
            return arena

    def partial(self, path, keys, reserve=None, spare=()):
        """An arena that holds only `keys` of the file, packed and page-locked when allowed.

        For a model too large to keep whole beside everything else (a 19 GiB video model in
        32 GiB of RAM): the weights that stay on the GPU are read once per generation, those
        that do not are copied there at every step, and only these need to sit in locked
        memory for the copies to be fast. Reused while it holds every key asked for; None when
        RAM does not allow it (the file is then read through its mapping, as before).

        `spare` names keys to hold as well when the arena has to be built: what the next
        generations may need beyond `keys`, so that it is not built again for a few megabytes.

        When RAM allows a part of them only (see _budget), the arena holds the first ones that
        fit, those asked for before those to spare: their copies are fast, the others are read
        from the mapping. It is reused as it is until RAM allows the rest.
        """
        import time
        import torch

        path = os.path.abspath(path)
        stamp = self._stamp(path)
        name = path + PARTIAL
        wanted = set(keys)
        with self.lock:
            found = self.arenas.get(name)
            if found and found.stamp == stamp:
                # Cut short for want of RAM: kept until the rest would fit (half a gigabyte to
                # spare, so that it is not built again and again around the limit).
                short = found.size < found.whole and wanted <= found.asked
                room = self._budget(reserve)
                waits = short and (room is None or room + found.size < found.whole + GiB // 2)
                if wanted <= found.keys or waits:
                    self.arenas.move_to_end(name)
                    self.stats['hits'] += 1
                    return found
            if found:
                self._discard(self.arenas.pop(name))
            first = set(keys)
            wanted |= set(spare)
            header, base = _header(path)
            # What is asked for now comes first, what is held to spare after: when RAM allows to
            # lock only a part of the arena (see _pin), the part locked is the one in use.
            ordered = sorted((key not in first, header[key]['data_offsets'][0], key) for key in wanted if key in header)
            packed, size, cuts = {}, 0, []
            for _, _, key in ordered:
                start, end = header[key]['data_offsets']
                # Every tensor starts on a page of its own: the arena can be locked up to any of
                # them without a page shared by locked and unlocked tensors.
                size = -(-size // PAGE) * PAGE
                cuts.append(size)
                packed[key] = dict(header[key], data_offsets=[size, size + end - start])
                size += end - start
            cuts.append(size)
            whole, claimed = size, self._claim(size, reserve) if size else 0
            if claimed < size:
                # The first tensors that fit: asked for now before held to spare, in file order.
                packed = {key: entry for key, entry in packed.items() if entry['data_offsets'][1] <= claimed}
                size = max((entry['data_offsets'][1] for entry in packed.values()), default=0)
                cuts = [entry['data_offsets'][0] for entry in packed.values()] + [size]
                if size < MIN_PART:
                    size = 0
            if not size:
                self.stats['skipped'] += 1
                return None
            started = time.perf_counter()
            try:
                # Starting on a page boundary, so that its tensors do too.
                data = _paged(size)
            except (MemoryError, RuntimeError):
                # The system refused the memory itself (its paging file is full): as without room.
                self.stats['skipped'] += 1
                return None
            spans = []
            for key, entry in packed.items():
                start, end = header[key]['data_offsets']
                spans.append((base + start, entry['data_offsets'][0], end - start))
            _fill(path, memoryview(data.numpy()), spans)
            arena = Arena(path, stamp, packed, base, data, self._pin(data, cuts), cuts)
            arena.keys, arena.asked, arena.whole = frozenset(packed), frozenset(wanted), whole
            self.arenas[name] = arena
            self.stats['loads'] += 1
            self.stats['load_seconds'] += time.perf_counter() - started
            return arena

    def present(self, path, part=False):
        """What is held of the file already, whole (or the `part` of it), or None."""
        path = os.path.abspath(path)
        name = path + PARTIAL if part else path
        with self.lock:
            found = self.arenas.get(name)
            if found and found.stamp == self._stamp(path):
                self.arenas.move_to_end(name)
                self.stats['hits'] += 1
                return found
        return None

    def _hopeless(self, size, reserve=None):
        """Whether a whole file would not fit even with every idle arena gone: none is then sent away for it.
        A model too large to be kept whole beside the rest sent away its own part (10 to 14 GiB of locked RAM),
        which was read again from the disk a moment later, for every creation."""
        try:
            import psutil
        except ImportError:
            return False
        idle = sum(arena.size for arena in self.arenas.values() if not arena.users)
        return psutil.virtual_memory().available + idle - size < (RESERVE if reserve is None else reserve)

    def _make_room(self, size, reserve=None, evict=True):
        try:
            import psutil
        except ImportError:
            return False
        reserve = RESERVE if reserve is None else reserve
        if size + reserve > psutil.virtual_memory().total:
            return False
        # Evict the least recently used arenas until this file fits above the reserve. Never one
        # a store of the running generation reads from: when memory is short (another program
        # holding its own models), this file is read from its mapping instead.
        while evict and psutil.virtual_memory().available - size < reserve:
            idle = next((path for path, arena in self.arenas.items() if not arena.users), None)
            if idle is None:
                break
            self.arenas.pop(idle).release()
        return psutil.virtual_memory().available - size >= reserve

    def _budget(self, reserve=None):
        """Bytes a part of a model may take of the RAM now, None when nothing can be measured:
        what is available above `reserve`, and what the other programs hold beyond the share
        left to them (OTHERS_SHARE). Nothing is sent away here."""
        try:
            import psutil
        except ImportError:
            return None
        reserve = RESERVE if reserve is None else reserve
        memory = psutil.virtual_memory()
        # Page-locked arenas are not in the working set the system reports for this process.
        own = psutil.Process().memory_info().rss + sum(int(arena.pinned) for arena in self.arenas.values())
        others = max(0, memory.total - memory.available - own)
        theirs = max(OTHERS_FLOOR, int(memory.total * OTHERS_SHARE))
        return max(0, memory.available - reserve + max(0, others - theirs))

    def _claim(self, size, reserve=None):
        """Bytes of a part of `size` bytes that may be read into RAM now: all of them when the
        machine has them available above `reserve` (idle arenas sent away first, as for a whole
        file); else what the budget allows, the other programs giving way."""
        if self._make_room(size, reserve, True):
            return size
        room = self._budget(reserve)
        return min(size, room) if room else 0

    @staticmethod
    def _discard(arena):
        """Releases an arena that left the table, unless a store still reads from it: it is then
        released when that store is done (see drop)."""
        if not arena.users:
            arena.release()

    def hold(self, arena):
        """A store starts reading from this arena."""
        with self.lock:
            arena.users += 1

    def drop(self, arena):
        """A store is done with this arena. One that left the table while it was read (replaced,
        or sent away by `clear`) is released now: left page-locked, its memory would be handed
        to something else still registered with CUDA, and a later copy from there would fail
        (« Copy is larger than memobj size »)."""
        with self.lock:
            arena.users = max(0, arena.users - 1)
            gone = all(kept is not arena for kept in self.arenas.values())
            if not arena.users and gone and getattr(arena, 'data', None) is not None:
                arena.release()

    def _pin(self, data, cuts=()):
        """Page-lock `data`, or the part of it that the share of RAM allowed still holds: up to
        the last of `cuts` (offsets where a tensor starts on a page of its own) under that share, a
        block at a time (_blocks). Returns the bytes locked, 0 for none."""
        import torch

        try:
            import psutil

            # A buffer smaller than a few pages shares its pages with other allocations: locking
            # it gains nothing, and two of them on one page confuse the driver's bookkeeping
            # (a later copy from that page then fails with « Copy is larger than memobj size »).
            if data.numel() < MIN_PINNED or not torch.cuda.is_available():
                return 0
            room = psutil.virtual_memory().total * PIN_SHARE - sum(int(arena.pinned) for arena in self.arenas.values())
            length = data.numel()
            if length > room:
                # Measured: 18.9 GiB asked at 1344 x 768, 15.9 allowed; all of it then stayed
                # unlocked. A part is locked instead, cut between two tensors on a page boundary.
                if data.data_ptr() % PAGE:
                    return 0
                length = max((cut for cut in cuts if cut <= room), default=0)
                if length < MIN_PINNED:
                    return 0
            driver, start = torch.cuda.cudart(), data.data_ptr()
            blocks = _blocks(length, cuts)
            for index, (first, stop) in enumerate(blocks):
                if driver.cudaHostRegister(start + first, stop - first, 0) != 0:
                    forget_refusal(torch)
                    # All of it or nothing: what the driver has left is for its own copies.
                    for locked, _stop in blocks[:index]:
                        driver.cudaHostUnregister(start + locked)
                    return 0
            return length
        except Exception:
            return 0

    def resident_soon(self, path):
        """Whether `arena(path)` holds or will load this file: it is then read in sequence anyway."""
        path = os.path.abspath(path)
        try:
            stamp = self._stamp(path)
            with self.lock:
                found = self.arenas.get(path)
                if found is not None and found.stamp == stamp:
                    return True
            import psutil

            return psutil.virtual_memory().available - stamp[0] >= RESERVE
        except (ImportError, OSError):
            return False

    def clear(self):
        with self.lock:
            while self.arenas:
                self._discard(self.arenas.popitem()[1])

    def forget(self, path):
        """Lets go of what is held of a file, whole or in part, unless a store still reads from
        it. For a model that will not be read again before another takes its place (the two
        models of Wan 2.2, one after the other): left in the table, its locked part counted
        against the share of RAM that may be locked (_pin), and the model that follows was read
        from unlocked memory. Returns the bytes let go."""
        path = os.path.abspath(path)
        freed = 0
        with self.lock:
            for name in (path, path + PARTIAL):
                arena = self.arenas.get(name)
                if arena is not None and not arena.users:
                    freed += arena.size
                    self.arenas.pop(name).release()
        return freed

    def leave_room(self, available):
        """The chat model is about to load: arenas leave, least recently used first (never one a
        store still reads), until the machine has `available` bytes of RAM available. Returns
        the bytes let go. Without psutil nothing is measured, and nothing leaves."""
        try:
            import psutil
        except ImportError:
            return 0
        freed = 0
        with self.lock:
            while psutil.virtual_memory().available < available:
                idle = next((path for path, arena in self.arenas.items() if not arena.users), None)
                if idle is None:
                    break
                arena = self.arenas.pop(idle)
                freed += arena.size
                arena.release()
        return freed

    def summary(self):
        try:
            import psutil

            memory = psutil.virtual_memory()
            ram = dict(ram_total_gib=round(memory.total / GiB, 1), ram_available_gib=round(memory.available / GiB, 1))
        except ImportError:
            ram = {}
        return dict(
            self.stats,
            **ram,
            load_seconds=round(self.stats['load_seconds'], 2),
            resident_gib=round(sum(arena.size for arena in self.arenas.values()) / GiB, 2),
            pinned_gib=round(sum(int(arena.pinned) for arena in self.arenas.values()) / GiB, 2),
            files=[os.path.basename(path) for path in self.arenas],
        )


RESIDENCY = Residency()


class _Slice:
    def __init__(self, tensor):
        self.tensor = tensor

    def get_shape(self):
        return list(self.tensor.shape)

    def __getitem__(self, index):
        return self.tensor[index]


class _Copied(_Slice):
    """What `get_slice(...)[...]` of safe_open gives: a tensor of its own, never a view of the file."""

    def __getitem__(self, index):
        return self.tensor[index].clone()


def _refused(message):
    from safetensors import SafetensorError

    return SafetensorError('Error while deserializing header: ' + message)


def _read_only(path):
    """The whole file mapped read-only. Under Windows the file is opened shared for deletion too, as safe_open
    leaves it: a file the engine holds can still be renamed, moved or deleted (with Python's own `open` it could
    not: « [WinError 32] », 23/11)."""
    import mmap

    if os.name == 'nt':
        import ctypes
        import msvcrt
        from ctypes import wintypes

        kernel32 = ctypes.WinDLL('kernel32', use_last_error=True)
        kernel32.CreateFileW.argtypes = [wintypes.LPCWSTR, wintypes.DWORD, wintypes.DWORD, wintypes.LPVOID,
                                         wintypes.DWORD, wintypes.DWORD, wintypes.HANDLE]
        kernel32.CreateFileW.restype = wintypes.HANDLE
        # GENERIC_READ; FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE; OPEN_EXISTING; FILE_ATTRIBUTE_NORMAL.
        handle = kernel32.CreateFileW(os.path.abspath(os.fspath(path)), 0x80000000, 0x7, None, 3, 0x80, None)
        if handle not in (None, wintypes.HANDLE(-1).value):
            try:
                descriptor = msvcrt.open_osfhandle(handle, os.O_RDONLY)
            except OSError:
                kernel32.CloseHandle(wintypes.HANDLE(handle))
                raise
            try:
                return mmap.mmap(descriptor, 0, access=mmap.ACCESS_READ)
            finally:
                os.close(descriptor)  # the mapping holds a handle of its own (DuplicateHandle)
    with open(path, 'rb') as handle:
        return mmap.mmap(handle.fileno(), 0, access=mmap.ACCESS_READ)


class Mapped:
    """A file read through a read-only mapping of its own, in place of `safe_open(path, framework='pt')`: the same
    calls (keys, metadata, get_tensor, get_slice) and the same tensors, each a view of the file on a slice of
    storage of its own as safe_open makes it, on an odd byte too (every tensor of a text encoder here starts on
    one: 7.5 GiB never copied), from the same pages of the system's file cache. Measured 23/11, alternated: made
    in half the time (34 ms against 72 for the 7 229 tensors of LTX 2.5; opened in 8 against 5, the checks of
    safe_open included: 42 ms against 77 in all), copied to the card at the same speed.

    safe_open maps the file copy-on-write, which Windows charges in full to the committed memory (RAM and paging
    file) as it opens, though nothing is copied: 20.07 GiB for the 20.03 GiB of LTX 2.5, 14.35 for its text
    encoder. With both and the locked part beside the card, a change of camera asked some 60 GiB, and a machine
    with a smaller paging file crashed (« Le moteur Python s'est arrêté (3221225477) »). Read-only: 0.04 GiB.

    A tensor read here is never written in place: its pages are read-only, a write would crash the process. Nor is
    the mapping closed under its tensors (mmap.close() would let it go: torch.frombuffer keeps no buffer exported):
    as safe_open's, it goes with the last of them. Beyond that, what safe_open does: the file checked as it opens
    (refused in its words), still free to be renamed or deleted while held, tensors made on the processor
    whatever the device around, a copy from `get_slice(...)[...]`. A file whose header names a type the arenas
    do not read either (_DTYPES; none of the 127 files here) opens with safe_open, as before."""

    def __init__(self, path):
        import math
        import warnings

        import torch

        self.path = path
        self.header, self.base = _header(path)
        self.safe = self.storage = None
        if any(info['dtype'] not in _DTYPES for name, info in self.header.items() if name != '__metadata__'):
            from safetensors import safe_open

            self.safe = safe_open(path, framework='pt')
            return
        names = [name for name in self.header if name != '__metadata__']
        view = _read_only(path)
        # What safe_open checks as it opens the file: one tensor after the other from the start of the data,
        # each as long as its shape and type make it, the last one ending the file (1.6 ms for 7 229 tensors).
        sizes, reached = {name: getattr(torch, kind).itemsize for name, kind in _DTYPES.items()}, 0
        for name in sorted(names, key=lambda name: self.header[name]['data_offsets']):
            info = self.header[name]
            start, end = info['data_offsets']
            if start != reached or end < start:
                raise _refused(f'invalid offset for tensor `{name}`')
            if end - start != math.prod(info['shape']) * sizes[info['dtype']]:
                raise _refused('invalid shape, data type, or offset for tensor')
            reached = end
        if self.base + reached != len(view):
            raise _refused('incomplete metadata, file not fully covered')
        # Listed in the order safe_open lists them.
        self.names = sorted(names)
        # Named once: the word 'cpu' read again at every tensor took 2 ms of the 7 229 of LTX 2.5.
        self.cpu = torch.device('cpu')
        with warnings.catch_warnings():
            # (torch warns that the buffer cannot be written: nothing writes there.)
            warnings.simplefilter('ignore', UserWarning)
            # Each tensor's slice holds this storage, which holds the mapping.
            self.storage = torch.frombuffer(view, dtype=torch.uint8).untyped_storage()

    def keys(self):
        return self.safe.keys() if self.safe is not None else list(self.names)

    def metadata(self):
        return self.safe.metadata() if self.safe is not None else self.header.get('__metadata__')

    def get_tensor(self, key):
        import torch

        if self.safe is not None:
            return self.safe.get_tensor(key)
        info = self.header.get(key) if key != '__metadata__' else None
        if info is None:
            from safetensors import SafetensorError

            raise SafetensorError(f'File does not contain tensor {key}')
        start, end = info['data_offsets']
        raw = torch.empty(0, dtype=torch.uint8, device=self.cpu).set_(self.storage[self.base + start : self.base + end])
        return raw.view(getattr(torch, _DTYPES[info['dtype']])).reshape(info['shape'])

    def get_slice(self, key):
        return self.safe.get_slice(key) if self.safe is not None else _Copied(self.get_tensor(key))

    def __exit__(self, *_):
        # (Never mmap.close(): see above.)
        if self.safe is not None:
            self.safe.__exit__(None, None, None)
        self.safe = self.storage = None


# What a read past the system's cache is aligned on, in the file and in memory: a multiple of the sector of
# every disk in use (512 or 4096 bytes).
SECTOR = 4096


def _unbuffered(path, probe=True):
    """The file open for reads that do not go through the system's cache (Windows: FILE_FLAG_NO_BUFFERING),
    or None where that is not to be had: another system, a volume that refuses it, a sector larger than
    SECTOR (`probe`: one sector is read to know). Such a handle reads whole sectors, from a sector of the
    file, into memory that starts on one (Reader._read)."""
    if os.name != 'nt':
        return None
    try:
        import ctypes
        import mmap
        import msvcrt
        from ctypes import wintypes

        # (A library of its own: the types set here are not those of who else calls CreateFileW.)
        kernel = ctypes.WinDLL('kernel32', use_last_error=True)
        kernel.CreateFileW.restype = wintypes.HANDLE
        kernel.CreateFileW.argtypes = [
            wintypes.LPCWSTR,
            wintypes.DWORD,
            wintypes.DWORD,
            wintypes.LPVOID,
            wintypes.DWORD,
            wintypes.DWORD,
            wintypes.HANDLE,
        ]
        kernel.CloseHandle.argtypes = [wintypes.HANDLE]
        # GENERIC_READ, shared with who reads and writes (as `open` does), OPEN_EXISTING, FILE_FLAG_NO_BUFFERING.
        found = kernel.CreateFileW(os.fspath(path), 0x80000000, 0x1 | 0x2, None, 3, 0x20000000, None)
        if found is None or found == wintypes.HANDLE(-1).value:
            return None
        try:
            descriptor = msvcrt.open_osfhandle(found, os.O_RDONLY | getattr(os, 'O_BINARY', 0))
        except OSError:
            kernel.CloseHandle(found)
            return None
        handle = os.fdopen(descriptor, 'rb', buffering=0)
        if probe:
            try:
                # (An anonymous mapping starts on a page.)
                with mmap.mmap(-1, SECTOR) as sector:
                    handle.readinto(sector)
            except (OSError, ValueError):
                handle.close()
                return None
        return handle
    except Exception:  # noqa: BLE001 - a faster way to read only: the file is read through the cache without it
        return None


class Reader:
    """Reads tensors of a file from the disk a little ahead of their use, in the order given.

    For a file used once from end to end that finds no room in RAM: a text encoder of 15 GiB
    beside the locked share of its video model, in 32 GiB. Read through its mapping, such a file
    comes in page by page as its layers touch it (1 GiB/s measured where the disk gives 2.1 in
    sequence), and its pages enter the working set of the process, which pushes the rest out.
    Here a thread reads each tensor whole into a buffer of its own, at most `ahead` bytes before
    the model asks for them: the disk works in sequence while the GPU computes, and RAM holds
    one window of the file. A tensor asked for out of turn is read at once by the caller.

    (0.6.458) Several threads (`readers`, READERS unless given), each on the next tensor of the order, inside
    the same window, and past the system's cache where that is to be had (_unbuffered). One thread read
    2 GiB/s from a disk that gives more than twice that to several requests at once (see _fill, and
    Store.gather), and the encoding of a new prompt was nothing but that reading: 12.8 GiB of the conditioner
    of MiniMax H3 in 6.3 to 7.6 s, for a prompt of 25 tokens (27/11). Several threads through the system's
    cache were as fast, but left it 4 to 6 GiB of the file for the whole video: 0.6 to 1.2 GiB of RAM
    available during the steps where one thread left 2.7 to 4.6, and the locked part of the video model
    cut short three cold starts out of four. Read past the cache, the file takes nothing of the RAM but the
    window. Where the file cannot be read so, one thread reads it through the cache, as before.
    """

    def __init__(self, path, keys, ahead=GiB, readers=None):
        header, base = _header(path)
        self.path, self.ahead = path, ahead
        # {key: (position in the file, bytes, dtype, shape)}, in the order of use.
        self.plan = {
            key: (
                base + header[key]['data_offsets'][0],
                header[key]['data_offsets'][1] - header[key]['data_offsets'][0],
                header[key]['dtype'],
                header[key]['shape'],
            )
            for key in keys
            if key in header and key != '__metadata__'
        }
        self.ready, self.held, self.taken = {}, 0, set()
        # The order of use, the place of each key in it, and the next one a thread takes.
        self.order = list(self.plan)
        self.place = {key: index for index, key in enumerate(self.order)}
        self.next = 0
        # What the threads read now ({key: bytes}) and its bytes; how many of them wait for room in the
        # window; whether they are all over.
        self.reading, self.flight, self.waiting, self.done, self.closed = {}, 0, 0, False, False
        # `seconds`: the time at least one thread was reading (not the sum of theirs).
        self.stats = dict(read_gib=0.0, seconds=0.0, ahead_gib=0.0, direct_gib=0.0)
        self.busy, self.since = 0, 0.0
        self.state = threading.Condition()
        self.direct = threading.Lock()
        # The caller's own handle (a tensor asked for out of turn), and whether the file is read past the
        # system's cache: by several threads then, by one through the cache otherwise.
        first = _unbuffered(path)
        self.unbuffered = first is not None
        self.handle = first or open(path, 'rb', buffering=0)
        if readers is None:
            readers = READERS if self.unbuffered else 1
        count = max(1, min(readers, len(self.order)))
        self.alive = count
        self.threads = [threading.Thread(target=self._run, name='reader', daemon=True) for _ in range(count)]
        # (The first of them, for who knew one thread.)
        self.thread = self.threads[0]
        for thread in self.threads:
            thread.start()

    def _open(self):
        """A handle of a thread's own: past the system's cache when the file is read so."""
        return (_unbuffered(self.path, probe=False) if self.unbuffered else None) or open(self.path, 'rb', buffering=0)

    def _read(self, handle, offset, size):
        import torch

        if not size:
            return torch.empty(0, dtype=torch.uint8)
        if not self.unbuffered:
            data = torch.empty(size, dtype=torch.uint8)
            view = memoryview(data.numpy())
            handle.seek(offset)
            done = 0
            while done < size:
                count = handle.readinto(view[done : done + CHUNK])
                if not count:
                    raise OSError('Unexpected end of file')
                done += count
            return data
        # Past the system's cache: whole sectors, from a sector of the file, into memory that starts on
        # one. The tensor is the bytes asked for inside them (its own storage: any type may be read of it).
        # That memory is a mapping of its own, given back to the system the moment its tensor is let go:
        # taken from PyTorch's allocator by these threads and let go by the model's, it stayed in the
        # process long after (12 GiB of a 14.6 GiB conditioner still held once it was read, measured).
        import mmap

        start = offset // SECTOR * SECTOR
        wanted = offset - start + size
        block = mmap.mmap(-1, -(-wanted // SECTOR) * SECTOR)
        with memoryview(block) as view:
            handle.seek(start)
            done = 0
            while done < wanted:
                count = handle.readinto(view[done : done + CHUNK])
                if not count:
                    raise OSError('Unexpected end of file')
                done += count
        return torch.frombuffer(block, dtype=torch.uint8, count=size, offset=offset - start)

    def _run(self):
        import time

        try:
            with self._open() as handle:
                while True:
                    with self.state:
                        while True:
                            if self.closed or self.next >= len(self.order):
                                return
                            key = self.order[self.next]
                            if key in self.taken:
                                self.next += 1
                                continue
                            offset, size, _dtype, _shape = self.plan[key]
                            # One window ahead: what is ready, or being read, waits for the model to take it.
                            if (self.ready or self.reading) and self.held + self.flight + size > self.ahead:
                                self.waiting += 1
                                self.state.notify_all()
                                self.state.wait()
                                self.waiting -= 1
                                continue
                            break
                        self.next += 1
                        self.reading[key] = size
                        self.flight += size
                        if not self.busy:
                            self.since = time.perf_counter()
                        self.busy += 1
                    data = None
                    try:
                        data = self._read(handle, offset, size)
                    finally:
                        with self.state:
                            self.busy -= 1
                            if not self.busy:
                                self.stats['seconds'] += time.perf_counter() - self.since
                            del self.reading[key]
                            self.flight -= size
                            if data is not None and key not in self.taken and not self.closed:
                                self.ready[key] = data
                                self.held += size
                                self.stats['read_gib'] += size / GiB
                            self.state.notify_all()
        except OSError:
            pass  # what is not read ahead is read by whoever asks for it
        finally:
            with self.state:
                self.alive -= 1
                self.done = not self.alive
                self.state.notify_all()

    def take(self, key):
        """The tensor of this key, or None for a key this reader does not follow."""
        import torch

        entry = self.plan.get(key)
        if entry is None:
            return None
        offset, size, dtype, shape = entry
        data = None
        with self.state:
            while not self.closed:
                if key in self.ready:
                    data = self.ready.pop(key)
                    self.held -= size
                    self.stats['ahead_gib'] += size / GiB
                    # (0.6.367) Passed, as one the caller read itself: asked for again, it waited for the
                    # thread to come to a key it had read already. (No caller asks twice today.)
                    self.taken.add(key)
                    break
                # A thread is on it or will come to it: wait, unless they are over, have passed this key
                # already (taken, or its reading failed), or one is held up by a full window (what is
                # ready is asked for later).
                if key not in self.reading and (
                    self.done or key in self.taken or self.place[key] < self.next or self.waiting
                ):
                    break
                self.state.wait(0.05)
            if data is None:
                self.taken.add(key)
            self.state.notify_all()
        if data is None:
            with self.direct:
                data = self._read(self.handle, offset, size)
            self.stats['direct_gib'] += size / GiB
        return data.view(getattr(torch, _DTYPES[dtype])).reshape(shape)

    def close(self):
        with self.state:
            self.closed = True
            self.ready.clear()
            self.held = 0
            self.state.notify_all()
        for thread in self.threads:
            thread.join(timeout=10)
        self.handle.close()

    def summary(self):
        return {name: round(value, 2) for name, value in self.stats.items()}


class Store:
    """`safe_open`-compatible reader over a resident arena (or a read-only mapping of the file as fallback,
    see Mapped)."""

    def __init__(self, path, resident=True, reserve=None, evict=True, pin=True):
        """`resident`: True loads the file into RAM if it fits, 'if-present' only reuses an arena.
        `reserve`, `evict` and `pin`: see Residency.arena."""
        self.path = path
        if resident == 'if-present':
            self.arena = RESIDENCY.present(path)
        else:
            self.arena = RESIDENCY.arena(path, reserve=reserve, evict=evict, pin=pin) if resident else None
        self.mapping = None
        # A part of the file kept in locked RAM beside the mapping (see `keep`).
        self.part = None
        # Tensors read together for a use that follows at once (see `gather`); those being read
        # meanwhile (their names, the reading), and a buffer to read into again (see `foresee`).
        self.gathered = None
        self.foreseen = None
        self.buffer = None
        # Tensors read from the disk ahead of their use, for a file not kept in RAM (see `follow`).
        self.reader = None
        # The size of each tensor, read from the header when first asked (see `measure`).
        self.sizes = None
        # The names read of this file, by every store of it (see runner.models.forgotten).
        self.read = forgotten.reading(path)
        if self.arena is not None:
            RESIDENCY.hold(self.arena)
        if self.arena is None:
            self.mapping = Mapped(path)
            if resident:
                # The part an earlier creation left in locked RAM is read from now on: held, the small files
                # opened before `keep` (the VAEs of a video) do not send it away to sit in its place.
                self.part = RESIDENCY.present(path, part=True)
                if self.part is not None:
                    RESIDENCY.hold(self.part)

    def keep(self, keys, reserve=None, spare=()):
        """From now on these tensors are read from page-locked RAM (Residency.partial), the
        others from the mapping as before. Returns the bytes kept: 0 when the whole file is
        resident already, or when RAM does not allow it."""
        if self.arena is not None:
            return 0
        if self.part is not None and not set(keys) <= self.part.keys:
            # The part this store reads from no longer holds all that is asked (a store kept from
            # one generation to the next, for a video that leaves the model a smaller share): it
            # leaves first. Still held, it was not released when replaced, the new one found no
            # room beside it in RAM, and the steps copied from unlocked memory.
            RESIDENCY.drop(self.part)
            self.part = None
        arena = RESIDENCY.partial(self.path, keys, reserve, spare)
        if self.part is not None and self.part is not arena:
            RESIDENCY.drop(self.part)
        if arena is not None and arena is not self.part:
            RESIDENCY.hold(arena)
        self.part = arena
        return arena.size if arena else 0

    def gather(self, keys, reserve=None):
        """These tensors are read now, together, into a buffer of this store's own, for a use
        that follows at once: the share of a model that is laid on the GPU as it is opened.
        `scatter` lets go of it. Returns the bytes read: 0 when the whole file is resident
        already, when nothing is asked, or when RAM does not allow it (they are then read
        through the mapping, as before).

        Through the mapping they came in page by page, one layer after the other: 3.4 s for the
        4.8 GiB of a model of Wan 2.2 that go to a 12 GiB card (1.4 GiB/s), where the disk gives
        5.5 GiB/s and a copy to the card 11. Read here first (0.8 s), they are laid there in
        1.1 s (measured 21/11)."""
        if self.arena is not None:
            return 0
        if self.part is not None:
            keys = [key for key in keys if key not in self.part.header]
        # (The piece before leaves first, or its buffer goes to the piece that `foresee` reads next.)
        found, self.foreseen = self.foreseen, None
        self.buffer = self.gathered.data if found and self.gathered else None
        self.gathered = None
        if found:
            ready = found[1].result()
            self.gathered = ready if found[0] == set(keys) else None
        if self.gathered is None:
            self.gathered = _gathered(self.path, self.mapping.header, self.mapping.base, keys, reserve)
        return self.gathered.size if self.gathered else 0

    def foresee(self, keys, reserve=None):
        """The tensors the next `gather` will ask for are read from now on, by a thread, while the caller
        lays those of the last one on the card: the disk and the bus work together, where each waited for
        the other. From the second piece on, the buffer of the piece before the last is filled again: the
        pages of a new one cost as much time as the disk. For a caller that has copied all it took of that
        piece, as WeightPool.preload has.

        Measured on 24/12, 9 GiB of Krea 2 to an RTX 4070 SUPER: 5.3 to 5.7 s then 2.3 to 3.0 from the
        disk, 3.6 then 2.0 from the system's cache."""
        import torch

        if self.arena is not None:
            return
        if self.part is not None:
            keys = [key for key in keys if key not in self.part.header]
        buffer, self.buffer = self.buffer, None
        if buffer is not None and torch.cuda.is_initialized():
            # Copies from that buffer may still be in flight.
            torch.cuda.synchronize()
        reading = AHEAD.submit(_gathered, self.path, self.mapping.header, self.mapping.base, keys, reserve, buffer)
        self.foreseen = set(keys), reading

    def in_turn(self, names, size, reserve=None):
        """Yields `names`, tensors laid on the card one after the other, each read before its turn with what is
        stored beside it: `size` bytes at a time, the next ones meanwhile (gather, foresee)."""
        pieces, held = [], size
        for name in names:
            own = self.measure(name)[0]
            if held + own > size:
                pieces.append([])
                held = 0
            pieces[-1].append(name)
            held += own
        read = [[beside for name in piece for beside in _companions(name)] for piece in pieces]
        try:
            for index, piece in enumerate(pieces):
                self.gather(read[index], reserve)
                if index + 1 < len(pieces):
                    self.foresee(read[index + 1], reserve)
                yield from piece
        finally:
            self.scatter()

    def scatter(self):
        """What `gather` and `foresee` read leaves the RAM (tensors still read from it keep it)."""
        if self.foreseen is not None:
            wait([self.foreseen[1]])
        self.gathered = self.foreseen = self.buffer = None

    def reopen(self):
        """Maps the file anew, letting go of the pages read through the mapping so far.

        For a store kept open once its weights are on the GPU or in page-locked RAM (a model left
        on the card for the next video): those pages stayed in the working set of the process
        until the file was closed, 7 GiB of a video model counted against the free RAM (1 GiB
        left of 32 through a series, measured). Tensors still read from the old mapping keep it."""
        if self.mapping is not None:
            replacement = Mapped(self.path)
            self.mapping.__exit__(None, None, None)
            self.mapping = replacement

    def __enter__(self):
        return self

    def __exit__(self, *_):
        self.close()

    def follow(self, keys, ahead=GiB):
        """From now on these tensors, asked for in this order, come from the disk a little ahead
        of their use (see Reader) instead of through the mapping. Nothing changes for a file
        kept in RAM. Returns whether a reader was started."""
        if self.arena is not None or self.reader is not None:
            return False
        self.reader = Reader(self.path, keys, ahead)
        return True

    def unfollow(self):
        """What `follow` started ends: the file is read as before it."""
        if self.reader is not None:
            self.reader.close()
            self.reader = None

    def close(self):
        self.unfollow()
        if self.mapping is not None:
            self.mapping.__exit__(None, None, None)
            self.mapping = None
        if self.arena is not None:
            RESIDENCY.drop(self.arena)
        self.arena = None
        if self.part is not None:
            RESIDENCY.drop(self.part)
        self.part = None
        self.scatter()

    def keys(self):
        if self.arena:
            return [key for key in self.arena.header if key != '__metadata__']
        return self.mapping.keys()

    def metadata(self):
        if self.arena:
            return self.arena.header.get('__metadata__')
        return self.mapping.metadata()

    def get_tensor(self, key):
        self.read.add(key)
        if self.arena:
            return self.arena.tensor(key)
        if self.part and key in self.part.header:
            return self.part.tensor(key)
        if self.gathered and key in self.gathered.header:
            return self.gathered.tensor(key)
        if self.reader is not None:
            value = self.reader.take(key)
            if value is not None:
                return value
        return self.mapping.get_tensor(key)

    def get_slice(self, key):
        self.read.add(key)
        if self.arena:
            return _Slice(self.arena.tensor(key))
        return self.mapping.get_slice(key)

    def measure(self, key):
        """(bytes, dimensions) of a tensor as the header of the file gives them: nothing of the
        tensor is read, where `get_tensor` maps it (6 s for the 4 000 tensors of a video model)."""
        if self.sizes is None:
            header = self.arena.header if self.arena else _header(self.path)[0]
            self.sizes = {
                name: (info['data_offsets'][1] - info['data_offsets'][0], len(info['shape']))
                for name, info in header.items()
                if name != '__metadata__'
            }
        return self.sizes[key]

    @property
    def pinned(self):
        return bool((self.arena and self.arena.pinned) or (self.part and self.part.pinned))


def open_store(path, resident=True, reserve=None, evict=True, pin=True):
    return Store(path, resident=resident, reserve=reserve, evict=evict, pin=pin)


WINDOW = 4 * GiB
PATIENCE = 60  # seconds without any weight being used before a waiting read-ahead gives up


class Prefetch:
    """Read model weights ahead, in file order, while another stage works.

    A file that does not fit in a RAM arena is used through its mapping: its pages then come
    from the disk one fault at a time, in the order the layers run, well below what the disk
    reads in sequence. This thread reads the wanted byte ranges once with large sequential
    reads; the system cache shares those pages with the mapping, so the first use of each
    weight finds it in RAM. Nothing is kept by this process, and `stop()` ends the read early.

    When the files do not fit in the free RAM, pages read long before their layer runs are
    pushed out of the cache and the disk reads them twice (measured: 40 GiB read for a 22 GiB
    model whose file is not in layer order). The plan is then given in the order the layers
    run and read with a `window`: the thread stays that far ahead of `lead()`, the bytes the
    model has used so far.
    """

    def __init__(self, plan, chunk=32 * 1024**2, window=None, lead=None):
        """`plan`: [(path, [(start, end), ...]), ...] with sorted, non-overlapping ranges."""
        self.plan, self.chunk, self.window, self.lead = plan, chunk, window, lead
        self.bytes, self.seconds, self.error = 0, 0.0, None
        self._stop = threading.Event()
        self._thread = threading.Thread(target=self._run, name='prefetch', daemon=True)
        self._thread.start()

    def _wait(self):
        """Hold the read while it is a window ahead of what the model has used."""
        import time

        waited, seen = 0.0, None
        while self.window is not None and not self._stop.is_set():
            used = self.lead() if self.lead else 0
            if self.bytes - used <= self.window:
                return
            if used != seen:
                waited, seen = 0.0, used
            elif waited > PATIENCE:
                self._stop.set()
            time.sleep(0.02)
            waited += 0.02

    def _run(self):
        import time

        descriptors = {}
        try:
            for path, ranges in self.plan:
                if path not in descriptors:
                    # O_SEQUENTIAL (Windows) asks the cache manager for large read-ahead.
                    flags = os.O_RDONLY | getattr(os, 'O_BINARY', 0) | getattr(os, 'O_SEQUENTIAL', 0)
                    descriptors[path] = os.open(path, flags)
                descriptor = descriptors[path]
                for start, end in ranges:
                    os.lseek(descriptor, start, os.SEEK_SET)
                    while start < end and not self._stop.is_set():
                        self._wait()
                        if self._stop.is_set():
                            break
                        began = time.perf_counter()
                        count = len(os.read(descriptor, min(self.chunk, end - start)))
                        self.seconds += time.perf_counter() - began
                        if not count:
                            break
                        start += count
                        self.bytes += count
                if self._stop.is_set():
                    break
        except OSError as error:  # a warm-up only: the mapping still works without it
            self.error = str(error)
        finally:
            for descriptor in descriptors.values():
                os.close(descriptor)

    @property
    def done(self):
        return not self._thread.is_alive()

    def stop(self):
        """Ends the read and returns what it did, for the job's timeline."""
        self._stop.set()
        self._thread.join(timeout=10)
        gib = self.bytes / GiB
        return dict(
            read_gib=round(gib, 2),
            seconds=round(self.seconds, 2),  # spent reading, not waiting for the model
            **({'gib_per_second': round(gib / self.seconds, 2)} if self.seconds > 0.05 else {}),
            **({'window_gib': round(self.window / GiB, 1)} if self.window is not None else {}),
            **({'error': self.error} if self.error else {}),
        )


def _companions(key):
    """A weight and what is stored beside it: its scale, bias and quantization notes."""
    stem = key.removesuffix('.weight')
    return [key, *(stem + suffix for suffix in ('.weight_scale', '.scale_weight', '.bias', '.comfy_quant'))]


def weight_ranges(path, keys, gap=4 * 1024**2):
    """Byte ranges of the named tensors of a safetensors file (with the scale, bias and
    quantization notes stored beside a weight), merged when less than `gap` apart."""
    header, base = _header(path)
    wanted = {name for key in keys for name in _companions(key)}
    spans = sorted(
        (base + header[key]['data_offsets'][0], base + header[key]['data_offsets'][1])
        for key in wanted
        if key in header and key != '__metadata__'
    )
    merged = []
    for start, end in spans:
        if merged and start - merged[-1][1] <= gap:
            merged[-1][1] = max(merged[-1][1], end)
        else:
            merged.append([start, end])
    return [(start, end) for start, end in merged]


def prefetch(paths, stores, locations, lead=None):
    """Starts reading ahead the weights at `locations` ((role, key, part) as in a WeightPool)
    from the files of `paths` that are used through their mapping; None when all are resident.

    Give `locations` in the order the layers run (see `use_order`), and `lead`, a function
    giving the bytes of these weights used so far: a plan larger than the free RAM is then read
    in that order, a window ahead of its use, instead of all at once in file order. `lead` may
    also be set later on the returned object, which reads one window in the meantime."""
    locations = list(locations)
    keys = {}
    for role, key, _part in locations:
        keys.setdefault(role, set()).add(key)

    def mapped(role):
        store = stores.get(role)
        return store.arena is None if store is not None else not RESIDENCY.resident_soon(paths[role])

    plan = [
        (paths[role], weight_ranges(paths[role], wanted))
        for role, wanted in keys.items()
        if role in paths and mapped(role)
    ]
    plan = [(path, ranges) for path, ranges in plan if ranges]
    if not plan:
        return None
    if _fits(plan):
        return Prefetch(plan)
    return Prefetch(_as_used(paths, locations, mapped), window=WINDOW, lead=lead)


def use_order(names):
    """The locations of {parameter name: location} in the order the layers run: block 2 before
    block 10, where the file may store them by name."""
    import re

    def natural(name):
        return [int(part) if part.isdigit() else part for part in re.split(r'(\d+)', name)]

    return [names[name] for name in sorted(names, key=natural)]


def _as_used(paths, locations, mapped):
    """The plan in the order of `locations`: each weight once, with what is stored beside it;
    consecutive weights that also follow each other in the file are read as one range."""
    headers, seen, plan = {}, set(), []
    for role, key, _part in locations:
        if (role, key) in seen or role not in paths or not mapped(role):
            continue
        seen.add((role, key))
        path = paths[role]
        if path not in headers:
            headers[path] = _header(path)
        header, base = headers[path]
        for name in _companions(key):
            if name not in header or name == '__metadata__':
                continue
            start, end = (base + offset for offset in header[name]['data_offsets'])
            if end <= start:
                continue
            last = plan[-1] if plan else None
            if last and last[0] == path and start == last[1][-1][1]:
                last[1][-1] = (last[1][-1][0], end)
            else:
                plan.append((path, [(start, end)]))
    return plan


def _fits(plan):
    """Whether the whole plan can sit in the system cache until its layers run."""
    try:
        import psutil
    except ImportError:
        return True
    total = sum(end - start for _path, ranges in plan for start, end in ranges)
    return total <= psutil.virtual_memory().available - GiB
