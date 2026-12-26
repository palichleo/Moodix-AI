"""The graphics card a family needs, checked before anything is unloaded for it.

A manifest says what its family computes on: ``"hardware": {"cuda": true}`` is an NVIDIA card
(PyTorch here is built for CUDA), whatever the files chosen; a family without the field also runs
on the processor. How much video memory a generation takes is not asked here: it depends on the
files the user chose (a smaller model fits a smaller card). Two checks, neither of which takes
video memory:

- ``unmet`` when the worker says what it can run: the cards the driver lists (``nvidia-smi``,
  without loading PyTorch), so the application shows greyed, with the reason, what this
  computer cannot make;
- ``confirm`` at preflight, while the chat model is still loaded: PyTorch itself sees the card
  (a driver too old for this PyTorch lists its card and still cannot compute on it).

What cannot be known (no ``nvidia-smi`` in a Linux container that has the driver) refuses nothing.
"""

import ctypes
import os
import re
import subprocess
import sys

QUERY = ['nvidia-smi', '--query-gpu=name', '--format=csv,noheader']
_found = {}


def nvidia_cards(run=subprocess.run, platform=sys.platform, exists=os.path.exists):
    """The names of the NVIDIA cards the driver lists: empty when this computer has none, None
    when it cannot be known."""
    try:
        answer = run(
            QUERY,
            capture_output=True,
            text=True,
            timeout=10,
            # No console window flashing on Windows.
            creationflags=getattr(subprocess, 'CREATE_NO_WINDOW', 0) if platform == 'win32' else 0,
        )
    except FileNotFoundError:
        # The NVIDIA driver installs nvidia-smi on Windows; on Linux a container may hold the
        # driver without it.
        return None if platform != 'win32' and exists('/proc/driver/nvidia') else []
    except (OSError, subprocess.SubprocessError):
        return None
    if answer.returncode:
        text = (answer.stdout or '') + (answer.stderr or '')
        return [] if 'No devices were found' in text or 'communicate with the NVIDIA driver' in text else None
    return [line.strip() for line in answer.stdout.splitlines() if line.strip()]


MEMORY = ['nvidia-smi', '--query-gpu=memory.total', '--format=csv,noheader,nounits']


def given_card(environ=None):
    """(Cartes graphiques) The one card the application gave this engine, as it gave it: ('uuid',
    'GPU-...') or ('index', n) in the order of the bus (CUDA_DEVICE_ORDER=PCI_BUS_ID, the order of
    nvidia-smi and of the driver's library). None when it gave none (one card in the computer, or
    the user's own variable that the driver alone reads), several, or one that cannot be told."""
    environ = os.environ if environ is None else environ
    given = [part.strip() for part in str(environ.get('CUDA_VISIBLE_DEVICES', '')).split(',') if part.strip()]
    if len(given) != 1:
        return None
    card = given[0]
    if re.fullmatch(r'GPU-[0-9a-fA-F-]{8,}', card):
        return ('uuid', card)
    if card.isdigit() and environ.get('CUDA_DEVICE_ORDER') == 'PCI_BUS_ID':
        return ('index', int(card))
    return None


def card_gib(run=subprocess.run, platform=sys.platform, environ=None):
    """The video memory of the card this engine computes on, in GiB, as its driver says it
    (PyTorch is not loaded for it, and nothing is taken on the card): the first NVIDIA card, or the
    one the application gave it (given_card); None when it cannot be known."""
    card = given_card(environ)
    return _gib('gib', card and str(card[1]), run, platform)


def reach_gib(run=subprocess.run, platform=sys.platform, environ=None):
    """The video memory of the largest card a creation of this computer can take, in GiB: with several cards,
    the application starts the engine on a smaller one beside the chat model and says the largest
    (AXOLITHE_LARGEST_CARD); a creation that needs it is made there. Else the card of this engine."""
    largest = str((os.environ if environ is None else environ).get('AXOLITHE_LARGEST_CARD', '')).strip()
    if not largest:
        return card_gib(run, platform, environ)
    return _gib('reach', largest, run, platform)


def _gib(kept, card, run, platform):
    if kept in _found and run is subprocess.run:
        return _found[kept]
    found = None
    try:
        answer = run(
            MEMORY + (['--id=' + card] if card else []),
            capture_output=True,
            text=True,
            timeout=10,
            creationflags=getattr(subprocess, 'CREATE_NO_WINDOW', 0) if platform == 'win32' else 0,
        )
        if not answer.returncode:
            found = float(answer.stdout.split()[0]) / 1024
    except (OSError, ValueError, IndexError, subprocess.SubprocessError):
        found = None
    if found is not None and run is subprocess.run:
        _found[kept] = found
    return found


class _Memory(ctypes.Structure):
    _fields_ = [('total', ctypes.c_ulonglong), ('free', ctypes.c_ulonglong), ('used', ctypes.c_ulonglong)]


def _own_card():
    """('uuid', 'GPU-...') of the card PyTorch computes on, once it does; None before, or when it
    cannot say. For several cards of which the application gave none."""
    torch = sys.modules.get('torch')
    try:
        if torch is None or not torch.cuda.is_initialized():
            return None
        return ('uuid', 'GPU-' + str(torch.cuda.get_device_properties(torch.cuda.current_device()).uuid))
    except (AttributeError, RuntimeError):
        return None


def _handle(library, count, card):
    """The handle of the card this engine computes on, or None: the only one of the computer, or
    (Cartes graphiques) the one the application gave it among several, found by its UUID or its
    place on the bus. Several cards and none given: the one PyTorch says it computes on."""
    handle = ctypes.c_void_p()
    if card is None and count > 1:
        card = _own_card()
    if card is None:
        found = count == 1 and library.nvmlDeviceGetHandleByIndex_v2(0, ctypes.byref(handle)) == 0
    elif card[0] == 'uuid':
        found = library.nvmlDeviceGetHandleByUUID(card[1].encode('ascii'), ctypes.byref(handle)) == 0
    else:
        found = card[1] < count and library.nvmlDeviceGetHandleByIndex_v2(card[1], ctypes.byref(handle)) == 0
    return handle if found else None


def _nvml(platform=sys.platform, load=None, environ=None):
    """The driver's own library (NVML) and the card this engine computes on, opened once; None when
    it is not there, or when that card cannot be told (several cards, none given)."""
    if 'nvml' not in _found:
        found = None
        try:
            library = (load or ctypes.CDLL)('nvml.dll' if platform == 'win32' else 'libnvidia-ml.so.1')
            count = ctypes.c_uint()
            if library.nvmlInit_v2() == 0 and library.nvmlDeviceGetCount_v2(ctypes.byref(count)) == 0:
                handle = _handle(library, count.value, given_card(environ))
                if handle is not None:
                    found = (library, handle)
        except (OSError, AttributeError, UnicodeError):
            found = None
        _found['nvml'] = found
    return _found['nvml']


def device_memory():
    """(free, total) bytes of the card as its driver counts them, every program included; None
    when the driver cannot be asked."""
    opened = _nvml()
    if not opened:
        return None
    library, handle = opened
    memory = _Memory()
    if library.nvmlDeviceGetMemoryInfo(handle, ctypes.byref(memory)) != 0:
        return None
    return memory.free, memory.total


# Below this, PyTorch holds nothing on the card: what it then lacks is the share Windows keeps.
AT_REST = 64 * 1024**2
# How far PyTorch's figure may fall under what it should be before it is not believed.
ASTRAY = 1024**3


def _uncapped(torch, free, total, counted, device):
    """What is free, the driver's `counted` in hand, when PyTorch's own figure may be a wrong one.

    On Windows, that figure is a budget the system sets, and it falls once memory was taken: to
    13 GiB on a card of 24 with 32 GiB of RAM, whatever is free, and to 5 once 8 GiB of RAM are
    locked (it follows the shared memory, half the RAM). The memory is there all the same: 18 GiB
    were taken past it. Believed, it left a 3090 half of a model it holds whole, copied again at
    every step (20/12). What PyTorch says at rest, nothing taken, is right: the share it lacks
    then, and what it holds now, are all that may be missing later."""
    held = getattr(torch.cuda, 'memory_reserved', lambda: None)()
    if held is None:
        return min(free, counted)
    if held <= AT_REST:
        # (The least seen: another program may hold a part of what is missing.)
        _found['lacking'] = min(total - free, _found.get('lacking', total))
    if 'lacking' not in _found:
        return min(free, counted)
    due = total - _found['lacking'] - held
    if free >= due - ASTRAY:
        return min(free, counted)
    # (The driver counts what was just taken or given back once the card has caught up.)
    torch.cuda.synchronize()
    again = device()
    return max(0, min(due, again[0] if again else counted))


def free_bytes(torch, device=device_memory):
    """The video memory that is free now, in bytes: the least of what PyTorch says and of what
    the driver counts.

    On Windows PyTorch says what this process may still take of its own budget (the card less
    a fixed share), whatever the other programs hold. With 4 GiB of a 12 GiB card taken by
    another process it still said 10.8 GiB free: the engine filled them, the driver put the
    overflow in the shared memory, and an image took 474 s instead of 30, without an error
    (17/11). The driver counts every program. Every pipeline asks here, and here only.
    (A PyTorch that is not the real one, in a test, is believed as it is; so is one whose
    card is not the one the driver counted.) PyTorch's figure itself may be wrong: see _uncapped."""
    free, total = torch.cuda.mem_get_info()
    if getattr(torch, '__name__', None) != 'torch':
        return free
    counted = device()
    if not counted or abs(counted[1] - total) > 0.05 * total:
        return free
    return _uncapped(torch, free, total, counted[0], device)


def cards():
    """``nvidia_cards()``, asked once per process."""
    if 'cards' not in _found:
        _found['cards'] = nvidia_cards()
    return _found['cards']


def unmet(label, needs, found=None):
    """Why this computer cannot run a family that needs ``needs``, in the user's words; '' when
    it can, or when nothing says it cannot."""
    if not needs or not needs.get('cuda'):
        return ''
    listed = (found or cards)()
    if listed is None:
        return ''
    if not listed:
        return label + ' demande une carte graphique NVIDIA : son pilote n’en voit aucune sur cet ordinateur.'
    return ''


def confirm(label, needs):
    """PyTorch sees the card the family needs, or the reason it does not. Loads PyTorch (as the
    generation would a moment later) and takes no video memory."""
    if not needs or not needs.get('cuda'):
        return
    import torch

    if not torch.cuda.is_available():
        raise RuntimeError(
            label
            + ' demande une carte graphique NVIDIA que PyTorch puisse utiliser : il n’en trouve pas'
            + ' (carte absente, ou pilote NVIDIA trop ancien pour CUDA '
            + str(torch.version.cuda or '?')
            + ').'
        )
