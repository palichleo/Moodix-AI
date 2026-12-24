"""(0.6.549) Maquette 3D, lot 5: the guide video of a maquette, from the frames the page drew (lib/maquette.mjs).

    python -s -m runner.video.guide FRAMES OUT.mp4

FRAMES holds 0000.png, 0001.png... (checked by the server: their count and their size). They are written as
H.264 by the ffmpeg of imageio-ffmpeg, with the settings of essai H (essai-h/outil/rendre-scene.mjs): 24 images a
second, CRF 10, yuv420p. The same frames give the same video as the essay's. On the processor; no model.
"""

import argparse
import os
from pathlib import Path
import subprocess
import sys
from tempfile import NamedTemporaryFile

from runner.video.stream import colours

FPS = 24
SETTINGS = ('-c:v', 'libx264', '-preset', 'slow', '-crf', '10', '-pix_fmt', 'yuv420p', '-movflags', '+faststart')
# (0.6.558, relecture B8) Said under the screen of the Studio (lib/maquette.mjs, encodeGuide): « No frame to write ».
NO_FRAME = 'La maquette n’a donné aucune image à filmer.'


def command(frames, out, ffmpeg, height):
    return [ffmpeg, '-nostdin', '-y', '-loglevel', 'error', '-framerate', str(FPS),
            '-i', str(Path(frames) / '%04d.png'), '-vf', colours(height), *SETTINGS, str(out)]


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument('frames')
    parser.add_argument('out')
    args = parser.parse_args(argv)
    frames = Path(args.frames)
    if not (frames / '0000.png').is_file():
        sys.exit(NO_FRAME)
    import imageio_ffmpeg

    with (frames / '0000.png').open('rb') as first:
        # (Where a PNG says its height.)
        height = int.from_bytes(first.read(24)[20:], 'big')
    output = Path(args.out)
    with NamedTemporaryFile(dir=output.parent, suffix='.mp4', delete=False) as pending:
        temporary = Path(pending.name)
    try:
        subprocess.run(command(frames, temporary, imageio_ffmpeg.get_ffmpeg_exe(), height), check=True)
        os.replace(temporary, output)
    finally:
        temporary.unlink(missing_ok=True)


if __name__ == '__main__':
    main()
