"""(0.6.524) The voice of the conversation vocale: Pocket TTS (Kyutai, models CC-BY 4.0, code MIT), the small French
model (6 layers) and the voice « estelle » (CC0), on the processor, in a process of its own that lib/voice.mjs starts
at the first phrase and stops after a moment without one. Never in the engine of the generations, which does one
thing at a time and whose crash would take the loaded models with it.

What it answers, on 127.0.0.1 and the port it took (said on its first line: « PORT n »), with the key lib/voice.mjs
gave it (MOODIX_VOICE_KEY, as « Authorization: Bearer … »):
- GET  /health: {"state": "loading" | "ready", "rate": 24000};
- POST /speak {"text": "…"}: the phrase said, as a WAV (PCM 16 bits, mono) streamed in pieces as Pocket makes them,
  its length unknown (0xFFFFFFFF); one phrase at a time, a new one cuts the one before;
- POST /stop: the phrase under way stops at once (the « stop » event of Pocket: 7 to 54 ms measured on 30/11).
`pocket-tts serve` was not used: it does not stop a phrase when the page lets it go.

Measured on 30/11 (F:/Programmation/essai-voix): first sound 0.05 to 0.07 s on one or two threads, 5 to 7 times
faster than said, started in 3.3 s (2.8 of them to import torch), 0.9 GB in use.

python -I -B serve.py [--site DIR] [--threads 2] [--voice estelle] [--language french]
"""

import argparse
import json
import os
import site
import struct
import sys
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

MAX_TEXT = 600


def options():
    parser = argparse.ArgumentParser()
    # The site-packages of its environment, when started by the Python it was made from (lib/voice.mjs): the
    # python.exe of a venv starts that Python again as its child on Windows, and its family had to be stopped.
    parser.add_argument('--site', default='')
    parser.add_argument('--threads', type=int, default=2)
    parser.add_argument('--voice', default='estelle')
    parser.add_argument('--language', default='french')
    return parser.parse_args()


def wav_header(rate):
    """The header of a WAV whose length is not known yet: PCM 16 bits, mono."""
    unknown = 0xFFFFFFFF
    fmt = struct.pack('<IHHIIHH', 16, 1, 1, rate, rate * 2, 2, 16)
    return b'RIFF' + struct.pack('<I', unknown) + b'WAVEfmt ' + fmt + b'data' + struct.pack('<I', unknown)


class Voice:
    def __init__(self, args):
        self.args = args
        self.state = 'loading'
        self.error = ''
        self.model = None
        self.voice = None
        self.rate = 24000
        # One phrase at a time; the event of the one under way, set by /stop or by the next phrase.
        self.lock = threading.Lock()
        self.current = None

    def load(self):
        try:
            import torch
            from pocket_tts import TTSModel

            if torch.cuda.is_available():
                raise RuntimeError('la voix doit tourner sur le processeur')
            torch.set_num_threads(self.args.threads)
            model = TTSModel.load_model(language=self.args.language)
            # The models without cloning only (kyutai/pocket-tts-without-voice-cloning): no voice is copied.
            if model.has_voice_cloning:
                raise RuntimeError('modèle de la voix inattendu (clonage)')
            # (Pocket sets the threads back to one as it loads.)
            torch.set_num_threads(self.args.threads)
            self.voice = model.get_state_for_audio_prompt(self.args.voice)
            self.model = model
            self.rate = int(model.sample_rate)
            self.state = 'ready'
            print('READY', flush=True)
        except MemoryError:
            self.fail('Plus assez de mémoire pour charger la voix.')
        except Exception as error:  # noqa: BLE001 - said to the application, which stops the mode
            # (0.6.525) PyTorch says a lack of memory in its own words (« DefaultCPUAllocator: not enough memory »),
            # Windows in its (« WinError 1455 », the paging file too small as a library loads).
            said = f'{type(error).__name__}: {error}'
            memory = any(word in said for word in ('not enough memory', 'DefaultCPUAllocator', '1455', 'bad_alloc'))
            self.fail('Plus assez de mémoire pour charger la voix.' if memory else said)

    def fail(self, message):
        self.state = 'failed'
        self.error = message
        print('FAILED ' + message, flush=True)

    def stop(self):
        current = self.current
        if current is not None:
            current.set()

    def speak(self, text, write):
        import torch

        stop = threading.Event()
        self.stop()
        with self.lock:
            self.current = stop
            try:
                write(wav_header(self.rate))
                with torch.no_grad():
                    for chunk in self.model.generate_audio_stream(self.voice, text, stop=stop):
                        if stop.is_set():
                            break
                        samples = chunk.detach().float().clamp(-1.0, 1.0).cpu().numpy().reshape(-1)
                        write((samples * 32767.0).astype('<i2').tobytes())
            finally:
                if self.current is stop:
                    self.current = None


def handler(voice, key):
    class Handler(BaseHTTPRequestHandler):
        protocol_version = 'HTTP/1.1'

        def log_message(self, *_args):
            pass

        def answer(self, status, value):
            body = json.dumps(value, ensure_ascii=False).encode('utf-8')
            self.send_response(status)
            self.send_header('Content-Type', 'application/json; charset=utf-8')
            self.send_header('Content-Length', str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def allowed(self):
            if self.headers.get('Authorization') == f'Bearer {key}':
                return True
            self.answer(401, {'error': 'clé refusée'})
            return False

        def do_GET(self):
            if not self.allowed():
                return
            if self.path == '/health':
                return self.answer(200, {'state': voice.state, 'rate': voice.rate, 'error': voice.error})
            self.answer(404, {'error': 'inconnu'})

        def do_POST(self):
            if not self.allowed():
                return
            length = int(self.headers.get('Content-Length') or 0)
            raw = self.rfile.read(min(length, 65536)) if length else b''
            if self.path == '/stop':
                voice.stop()
                return self.answer(200, {'stopped': True})
            if self.path != '/speak':
                return self.answer(404, {'error': 'inconnu'})
            if voice.state != 'ready':
                return self.answer(503, {'error': voice.error or 'La voix se charge.'})
            try:
                text = str(json.loads(raw or b'{}').get('text') or '').strip()[:MAX_TEXT]
            except (ValueError, AttributeError):
                text = ''
            if not text:
                return self.answer(400, {'error': 'Rien à dire.'})
            self.send_response(200)
            self.send_header('Content-Type', 'audio/wav')
            self.send_header('Transfer-Encoding', 'chunked')
            self.send_header('Cache-Control', 'no-store')
            self.end_headers()

            def write(data):
                self.wfile.write(f'{len(data):X}\r\n'.encode('ascii') + data + b'\r\n')
                self.wfile.flush()

            try:
                voice.speak(text, write)
                self.wfile.write(b'0\r\n\r\n')
            except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError):
                # The page let it go (« stop », the mode left): the phrase stops there.
                voice.stop()
            except MemoryError:
                voice.stop()
                self.close_connection = True
                print('FAILED Plus assez de mémoire pour la voix.', flush=True)
            except Exception as error:
                # (0.6.547, L3) PyTorch says its lack of memory by a RuntimeError (« DefaultCPUAllocator: not enough
                # memory »): said as the others, on one line, the connection closed (the page read « network error »).
                voice.stop()
                self.close_connection = True
                said = ' '.join(str(error).split())[:300] or type(error).__name__
                print(f'FAILED {said}', flush=True)

    return Handler


def watch_parent():
    """The application gone, whatever the way (closed, killed), the voice stops too. On Windows, by the handle of the
    process that started it; reading its stdin there held the import of torch until the stdin closed (31 s instead of
    1.8 s, measured on 30/11: a thread blocked on a pipe stops the others that touch the handles). Elsewhere, its
    stdin, which lib/voice.mjs holds."""
    if sys.platform == 'win32':
        import ctypes

        kernel32 = ctypes.windll.kernel32
        kernel32.OpenProcess.restype = ctypes.c_void_p
        handle = kernel32.OpenProcess(0x00100000, False, os.getppid())  # SYNCHRONIZE
        if handle:
            kernel32.WaitForSingleObject(ctypes.c_void_p(handle), 0xFFFFFFFF)
        os._exit(0)
    try:
        while sys.stdin.buffer.read(1024):
            pass
    except (OSError, ValueError):
        pass
    os._exit(0)


def main():
    args = options()
    if args.site:
        site.addsitedir(args.site)
    key = os.environ.get('MOODIX_VOICE_KEY', '')
    if not key:
        raise SystemExit('MOODIX_VOICE_KEY manque')
    voice = Voice(args)
    server = ThreadingHTTPServer(('127.0.0.1', 0), handler(voice, key))
    server.daemon_threads = True
    print(f'PORT {server.server_address[1]}', flush=True)
    threading.Thread(target=watch_parent, daemon=True).start()
    threading.Thread(target=voice.load, daemon=True).start()
    server.serve_forever()


if __name__ == '__main__':
    sys.stdout.reconfigure(encoding='utf-8')
    main()
