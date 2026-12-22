"""Version 1 serial JSON-line protocol. Only protocol data reaches stdout."""

from contextlib import nullcontext, redirect_stdout
import json
import os
import sys
import threading

from runner import warm
from runner.contracts import fields
from runner.engine import (
    assemble,
    capabilities,
    diagnostics,
    frames,
    generate,
    make_scene,
    preflight,
    release,
    unload,
)
from runner.models.headers import unique_object

MAX_LINE = 1024 * 1024


def _keep_above(params):
    """The RAM (bytes) the machine must have available once released: the chat model's room."""
    value = params.get('keepAbove')
    if set(params) != {'keepAbove'} or type(value) not in (int, float) or not 0 <= value < 2**60:
        raise ValueError('Invalid release parameters')
    return int(value)


def serve(config, source=None, destination=None):
    """Answers the requests read from `source`, one line of JSON each, on `destination`.

    (0.6.359) Nothing printed reaches that pipe, between two requests either. The standard output was turned
    aside for one request at a time, and what imports the libraries in the background (runner.warm) goes on
    between them: one that prints as it is imported wrote a line that is not JSON, and the application stops
    the engine on it (« Protocole Python : JSON invalide »), the model it kept lost with it. Given back when
    it ends."""
    destination = destination or sys.stdout
    with redirect_stdout(sys.stderr):
        _serve(config, source or sys.stdin, destination)


def _serve(config, source, destination):
    writing = threading.Lock()

    def encoded(value):
        return json.dumps(value, ensure_ascii=False, allow_nan=False) + '\n'

    def write(text):
        # (One line at a time: the thread that imports the libraries may have one to say.)
        with writing:
            destination.write(text)
            destination.flush()

    def emit(value):
        write(encoded(value))

    def answer(response, method):
        """(0.6.362) The answer of a request, written once it is known to be JSON. One that is not (a set, a
        number of numpy, a NaN in a result) raised outside every `try`: the process ended there, « Le moteur
        Python s'est arrêté (1) », the model it kept lost. Said as an error of that request; the engine goes on."""
        try:
            text = encoded(response)
        except (TypeError, ValueError) as exc:
            _log_failure(config, method, exc)
            failed = dict(message=f'Engine answer is not JSON: {exc}', code='GENERATION_FAILED')
            text = encoded(dict(id=response.get('id'), error=failed))
        write(text)

    emit(dict(event='ready', protocol=1, capabilities=capabilities()))
    # Ready first, then its libraries in the background (0.6.105): the application has its answer
    # at once, and the first creation finds them imported. One every family computes with that
    # cannot be imported is said (0.6.110): the application no longer imports them all in a
    # process of its own before every start, and checks its environment again when told so.
    warm.start(config, failed=lambda name, error: emit(dict(event='libraries', error=f'{name}: {error}')))
    try:
        while True:
            # (No read in progress while the libraries are imported: on Windows they would wait for it.)
            warm.await_input(source)
            line = source.readline(MAX_LINE + 1)
            if not line:
                break
            request_id = None
            method = None
            response = None
            try:
                if len(line) > MAX_LINE:
                    while line and not line.endswith('\n'):
                        line = source.readline(MAX_LINE + 1)
                    raise ValueError('Worker request exceeds one MiB')
                request = json.loads(
                    line,
                    object_pairs_hook=unique_object,
                    parse_constant=lambda value: (_ for _ in ()).throw(ValueError('Invalid JSON number: ' + value)),
                )
                fields(request, ('id', 'method', 'params'), label='request')
                request_id = request['id']
                method = request['method']
                params = request['params']
                if (
                    type(request_id) not in (str, int)
                    or isinstance(request_id, str)
                    and (not request_id or len(request_id) > 128)
                ):
                    request_id = None
                    raise ValueError('Invalid request id')
                known = (
                    'diagnostics',
                    'preflight',
                    'generate',
                    'frames',
                    'assemble',
                    'make_scene',
                    'release',
                    'unload',
                    'shutdown',
                )
                if method not in known:
                    raise ValueError('Unsupported worker method')
                if not isinstance(params, dict):
                    raise ValueError('Worker params must be an object')
                if method not in ('preflight', 'generate', 'frames', 'assemble', 'make_scene', 'release') and params:
                    raise ValueError('This method accepts no parameters')

                def progress(**data):
                    # (0.6.362) What it tells of is not worth the creation: a value that is not JSON (a number
                    # of numpy, a NaN) stopped it, « INVALID_REQUEST ». That line is left out. A pipe that is
                    # closed still stops it: only what cannot be written as JSON is passed over.
                    try:
                        text = encoded(dict(event='progress', id=request_id, data=data))
                    except (TypeError, ValueError):
                        return
                    write(text)

                # One thread imports at a time: what the worker imports in the background stands
                # aside for a request that needs the libraries, and goes on after it.
                imports = ('preflight', 'generate', 'frames', 'make_scene', 'assemble')
                turn = warm.aside() if method in imports else nullcontext()
                with redirect_stdout(sys.stderr), turn:
                    if method == 'diagnostics':
                        result = diagnostics(config)
                    elif method == 'preflight':
                        result = preflight(params, config)
                    elif method == 'generate':
                        result = generate(params, config, progress)
                    elif method == 'frames':
                        result = frames(params, config)
                    elif method == 'make_scene':
                        result = make_scene(params, config)
                    elif method == 'assemble':
                        result = assemble(params, config, progress)
                    elif method == 'unload':
                        result = unload()
                    elif params:
                        result = release(keep_above=_keep_above(params))
                    else:
                        result = release()
                response = dict(id=request_id, result=result)
            except Exception as exc:
                _log_failure(config, method, exc)
                # Do not retain an inference traceback (and its model tensors) during cleanup.
                response = dict(id=request_id, error=dict(message=_said(exc), code=_code(exc)))
            if method == 'generate':
                try:
                    with redirect_stdout(sys.stderr):
                        # What the generation left on the card for the next one stays, until
                        # the application asks for a release.
                        release(between=True)
                except Exception as exc:
                    # (0.6.361) The card is not as it should be after it: the engine stops there, as it always
                    # did, and the next creation starts a clean one. Its answer goes first: a creation made, its
                    # file written, was answered « GPU cleanup incomplete » in its place and shown as failed
                    # (the first real video of Wan 2.2, 0.6.134), and one that failed lost what had failed.
                    # What was left on the card is said in the journal of the errors and on the error output.
                    _log_failure(config, 'release', exc)
                    print(f'Release after generate failed: {exc}', file=sys.stderr)
                    answer(response, method)
                    return
            answer(response, method)
            if method == 'shutdown':
                break
    finally:
        with redirect_stdout(sys.stderr):
            release()


# What PyTorch and Windows say when the RAM of the computer, or its paging file, has no room left.
RAM_SHORT = ('DefaultCPUAllocator: not enough memory', "DefaultCPUAllocator: can't allocate memory", '(os error 1455)')
RAM_SHORT += ('[WinError 1455]', '[WinError 8]')


def _said(exc):
    """What a failure is told as. (0.6.363) A KeyError says its key alone, between quotes: a model file that
    lacks a tensor the engine reads was told « 'model.diffusion_model.blocks.0.weight' », nothing else. Every
    other message is left as it is: many are written for the user, in French, and need no name before them.

    What the RAM of the computer refuses is said as such: « [enforce fail at alloc_cpu.cpp:121] … not enough
    memory: you tried to allocate 2147483648 bytes » does not say which memory, nor what to do."""
    text = str(exc)
    if isinstance(exc, MemoryError) or any(mark in text for mark in RAM_SHORT):
        return (
            'La mémoire vive de l’ordinateur est pleine : fermez des programmes, ou choisissez une version plus '
            'légère de ce modèle.'
        )
    if isinstance(exc, KeyError) and len(exc.args) == 1:
        return (
            f'Élément introuvable : {exc.args[0]}. '
            'Le fichier du modèle est peut-être incomplet, ou d’une autre version.'
        )
    return text


def _code(exc):
    if _import_failed(exc):
        return 'LIBRARIES_FAILED'
    return 'INVALID_REQUEST' if isinstance(exc, (ValueError, TypeError, KeyError)) else 'GENERATION_FAILED'


def _import_failed(exc):
    """Whether a request stopped on a library that would not be imported (0.6.110): a module that is
    not there or does not open, or one whose own lines failed while it was imported (a DLL PyTorch
    cannot load is an OSError raised in the lines of its `__init__`). The application then checks
    the whole environment again (lib/generation-service.mjs), as every start did before.

    (0.6.360) What it was raised from too (`raise … from`, four deep at most): diffusers imports its modules
    when they are asked for, in a function, and wraps what stopped one in a RuntimeError. Never its context
    alone: an error raised while an optional import was handled is no library that would not import, and the
    application would start the engine again for it, the model it kept lost."""
    for _ in range(4):
        if exc is None:
            return False
        if isinstance(exc, ImportError):
            return True
        trace = exc.__traceback__
        while trace is not None:
            if trace.tb_frame.f_code.co_name == '<module>':
                return True
            trace = trace.tb_next
        exc = exc.__cause__
    return False


def _log_failure(config, method, exc):
    """Keep the traceback of a failed request (text only) in runner-errors.log, beside the
    generation journal (the folder that holds the cache), for diagnosis."""
    import datetime
    import traceback
    from pathlib import Path
    from tempfile import NamedTemporaryFile

    temporary = None
    try:
        folder = Path(config['cacheRoot']).resolve().parent
        if not folder.is_dir():
            return
        text = ''.join(traceback.format_exception(type(exc), exc, exc.__traceback__))
        stamp = datetime.datetime.now().isoformat(timespec='seconds')
        log = folder / 'runner-errors.log'
        previous = log.read_text(encoding='utf8')[-200_000:] if log.exists() else ''
        with NamedTemporaryFile(
            'w', dir=folder, prefix=log.name + '.', suffix='.tmp', encoding='utf8', delete=False
        ) as pending:
            temporary = Path(pending.name)
            pending.write(previous + f'--- {stamp} {method}\n{text}\n')
        os.replace(temporary, log)
    except Exception:
        pass
    finally:
        if temporary is not None:
            try:
                temporary.unlink(missing_ok=True)
            except OSError:
                pass
