"""(0.6.517) A sound brought from the computer for a bobine, written as the one kind of sound the application plays.

    python -m runner import-sound --input pluie.mp3 --output sound.wav --wave wave.json

What PyAV (the libraries of FFmpeg) reads of it: a sound (MP3, WAV, FLAC, OGG, Opus, M4A, AAC...) or the sound of a
video, its pictures left out. Written as a WAV, PCM on 16 bits, at its own rate (48 kHz at most), mono or stereo: the
kind Chromium plays, the application serves (lib/generated-media.mjs) and the film is assembled with
(runner/video/montage.py, HEARD). Nothing is lost that a listener hears, and the file it came from is never read
again. `--wave`: its loudness, as runner/video/film.py gives that of a take. Printed: { seconds, rate, channels }.
A file without a sound, with a silent one, longer than two hours or that cannot be read is refused, in the user's
words (one line on the error output). A one-shot command on the processor, apart from the worker: no model,
nothing of torch.
"""

import argparse
from fractions import Fraction
import json
from pathlib import Path
import sys

from runner.video.film import keep, loudness

# Two hours: what the wave of a sound holds (lib/take-film.mjs, LONGEST), 1.4 GB of WAV in stereo at 48 kHz.
LONGEST = 7200
# A higher rate is brought down to it: nothing heard is lost, and the file stays half as large.
HIGHEST = 48000


def convert(path, output):
    """Writes the sound of `path` as the WAV `output`: { seconds, rate, channels }, or a refusal (ValueError)."""
    import av

    path = Path(path)
    if not path.is_file():
        raise ValueError('Ce fichier est introuvable.')
    try:
        source = av.open(str(path))
    except (av.error.FFmpegError, UnicodeDecodeError):
        raise ValueError('Ce fichier ne se lit pas : ce n’est ni un son ni une vidéo.') from None
    with source:
        stream = next((item for item in source.streams if item.type == 'audio'), None)
        if stream is None:
            raise ValueError('Ce fichier ne contient aucun son.')
        stream.thread_type = 'AUTO'
        context = stream.codec_context
        rate = min(int(context.sample_rate or stream.rate or HIGHEST), HIGHEST)
        # (A sound of more than two channels is heard in stereo, as a film plays it.)
        layout = 'mono' if getattr(context, 'channels', 2) == 1 else 'stereo'
        resampler = av.AudioResampler(format='s16', layout=layout, rate=rate)
        written = 0

        def save(temporary):
            nonlocal written
            with av.open(str(temporary), 'w', format='wav') as target:
                sound = target.add_stream('pcm_s16le', rate=rate)
                sound.layout = layout

                def add(frames):
                    nonlocal written
                    for frame in frames:
                        frame.pts, frame.time_base = written, Fraction(1, rate)
                        written += frame.samples
                        if written > LONGEST * rate:
                            raise ValueError('Ce son dure plus de deux heures : coupez-le avant de l’importer.')
                        for packet in sound.encode(frame):
                            target.mux(packet)

                try:
                    for frame in source.decode(stream):
                        add(resampler.resample(frame))
                except av.error.FFmpegError:
                    # A file cut short keeps the sound decoded before the fault.
                    if not written:
                        raise ValueError('Le son de ce fichier ne se lit pas.') from None
                add(resampler.resample(None))
                for packet in sound.encode():
                    target.mux(packet)
            if not written:
                raise ValueError('Ce fichier ne contient aucun son.')

        keep(output, save)
    return dict(seconds=round(written / rate, 3), rate=rate, channels=1 if layout == 'mono' else 2)


def bring(path, output, wave):
    """Writes the sound of `path` as `output` and its loudness as `wave`; a silent one is refused, nothing left."""
    output, wave = Path(output), Path(wave)
    result = convert(path, output)
    try:
        envelope = loudness(output)
        if not envelope['sound']:
            raise ValueError('Le son de ce fichier est muet : rien à entendre.')
        text = json.dumps(envelope, separators=(',', ':'))
        keep(wave, lambda temporary: Path(temporary).write_text(text, encoding='utf-8'))
    except BaseException:
        output.unlink(missing_ok=True)
        raise
    return result


def main(arguments=None):
    parser = argparse.ArgumentParser(prog='python -m runner import-sound', description=__doc__.splitlines()[0])
    parser.add_argument('--input', required=True, type=Path)
    parser.add_argument('--output', required=True, type=Path)
    parser.add_argument('--wave', required=True, type=Path)
    args = parser.parse_args(arguments)
    try:
        result = bring(args.input, args.output, args.wave)
    except Exception as error:
        # One line the application repeats to the user.
        print(str(error).strip().splitlines()[-1] if str(error).strip() else type(error).__name__, file=sys.stderr)
        return 1
    print(json.dumps(result))
    return 0


if __name__ == '__main__':
    sys.exit(main())
