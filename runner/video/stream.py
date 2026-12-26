"""Frame-by-frame video reading and writing, so long or large videos never sit whole in memory."""

from fractions import Fraction
import os
from pathlib import Path
import subprocess
import time

MAX_FRAMES = 36000


def remove(path, attempts=20, pause=0.1):
    """Deletes a temporary file and says whether it is gone. On Windows a file cannot be deleted
    while a program holds it, and the encoder that wrote it may hold it a moment after it is
    closed: tried again for two seconds. What still stays is swept later (runner.media.sweep)."""
    path = Path(path)
    for attempt in range(attempts):
        try:
            path.unlink(missing_ok=True)
            return True
        except OSError:
            if attempt + 1 < attempts:
                time.sleep(pause)
    return False


def colours(height):
    """The ffmpeg filter every video the user will see goes through, whatever wrote its pictures: brought to
    the colour matrix a player guesses from their height when a file does not say (BT.709 from 720 rows on,
    SMPTE 170M below; `matrice` in rust/crates/axolithe-media/src/assemblage.rs), and said in the file. Left to
    ffmpeg, it was always the second, unsaid: from 720 rows on a player showed the red 802020 as 892821.
    What reads a video here follows what its file says, and takes one that says nothing for what it was
    written as: the older ones keep their colours.

    (`flags`, here and in `pixels`: rounded to the nearest. As it does it by itself, ffmpeg lost one or two of
    255 each time a colour was read, and a video continued again and again darkened.)"""
    matrix = 'smpte170m' if height < 720 else 'bt709'
    return (
        f'scale=out_color_matrix={matrix}:out_range=tv:flags=bicubic+accurate_rnd+full_chroma_int,format=yuv420p,'
        f'setparams=range=tv:color_primaries={matrix}:color_trc={matrix}:colorspace={matrix}'
    )


def quarters(frame):
    """How many quarter turns, counterclockwise, show a decoded frame as its author sees it. A phone held
    upright films lying, with a note to turn what is shown: every player follows it (the page, the ffmpeg of
    the film), the decoder does not, and such a clip was enlarged, smoothed, refilmed or described lying."""
    return frame.rotation // 90 % 4 if frame.rotation % 90 == 0 else 0


def pixels(frame):
    """A decoded frame as RGB uint8 (H, W, 3), in the colours its file says (see colours), turned as it is seen
    (see quarters)."""
    from av.video.reformatter import Interpolation
    import numpy as np

    exact = Interpolation.BICUBIC | Interpolation.ACCURATE_RND | Interpolation.FULL_CHR_H_INT
    found = frame.to_ndarray(format='rgb24', interpolation=exact)
    turns = quarters(frame)
    return np.ascontiguousarray(np.rot90(found, turns)) if turns else found


def seen(frame):
    """The same as an image."""
    from PIL import Image

    return Image.fromarray(pixels(frame))


def probe(path):
    """fps (Fraction), width and height as they are seen, frame count estimate and whether an audio track exists."""
    import av

    with av.open(str(path)) as source:
        video = next((s for s in source.streams if s.type == 'video'), None)
        if video is None or not video.average_rate:
            raise ValueError('Source has no usable video stream')
        duration = (
            float(video.duration * video.time_base) if video.duration else float(source.duration or 0) / av.time_base
        )
        fps = Fraction(video.average_rate)
        frames = video.frames or round(duration * fps)
        width, height = video.width, video.height
        try:
            # (Its first frame says whether it is turned.)
            if quarters(next(source.decode(video))) % 2:
                width, height = height, width
        except (StopIteration, av.error.FFmpegError):
            pass
        return dict(
            fps=fps,
            width=width,
            height=height,
            frames=frames,
            duration=duration,
            audio=any(s.type == 'audio' for s in source.streams),
        )


def frames(path):
    """Yields every frame as an RGB uint8 array of shape (H, W, 3), turned as it is seen."""
    import av

    with av.open(str(path)) as source:
        video = next(s for s in source.streams if s.type == 'video')
        for count, frame in enumerate(source.decode(video)):
            if count >= MAX_FRAMES:
                raise ValueError('Source video is too long')
            yield pixels(frame)


def _ffmpeg(*args, timeout=600):
    import imageio_ffmpeg

    result = subprocess.run(
        [imageio_ffmpeg.get_ffmpeg_exe(), '-nostdin', '-v', 'error', '-y', *map(str, args)],
        capture_output=True,
        timeout=timeout,
        creationflags=getattr(subprocess, 'CREATE_NO_WINDOW', 0),
    )
    if result.returncode:
        raise RuntimeError('FFmpeg failed: ' + result.stderr.decode(errors='replace')[-1500:])


class VideoWriter:
    """Encodes frames as they come, then optionally copies the audio track of another file."""

    def __init__(self, path, width, height, fps):
        import imageio_ffmpeg

        self.path = Path(path)
        self.size = (width, height)
        self.output_size = (width + width % 2, height + height % 2)
        self.fps = float(fps)
        self.count = 0
        self._writer = imageio_ffmpeg.write_frames(
            str(self.path),
            self.size,
            fps=float(fps),
            codec='libx264',
            quality=8,
            pix_fmt_out='yuv420p',
            macro_block_size=1,
            output_params=[
                '-vf',
                'pad=ceil(iw/2)*2:ceil(ih/2)*2,' + colours(self.output_size[1]),
                '-movflags',
                '+faststart',
            ],
        )
        try:
            self._writer.send(None)
        except BaseException:
            self.abort()
            raise

    def write(self, frame):
        import numpy as np

        frame = np.ascontiguousarray(frame)
        if frame.shape[1::-1] != self.size:
            raise ValueError('Frame size does not match the video being written')
        self._writer.send(frame)
        self.count += 1

    def abort(self):
        """Stops the encoder and removes what it wrote: nothing stays of a video that failed or was
        stopped half-way. The encoder is closed first: while it holds the file, Windows refuses to
        delete it (and that refusal took the place of the error that stopped the video)."""
        try:
            self._writer.close()
        except Exception:
            pass
        remove(self.path)

    def close(self, audio_from=None):
        self._writer.close()
        # imageio-ffmpeg can close without raising when the encoder failed or wrote only part of the clip.
        if not self.count or not self.path.is_file() or not self.path.stat().st_size:
            raise RuntimeError('FFmpeg produced no video frames')
        if audio_from:
            muxed = self.path.with_name(self.path.stem + '.mux' + self.path.suffix)
            try:
                # Every frame written stays: the sound is cut to the length of the picture as it is
                # read. (`-shortest` ends the file when the sound runs out, and drops the frames
                # still waiting to be written: four of 121 when the sound is 30 ms shorter.)
                _ffmpeg(
                    '-i',
                    self.path,
                    '-t',
                    f'{self.count / self.fps:.6f}',
                    '-i',
                    audio_from,
                    '-map',
                    '0:v:0',
                    '-map',
                    '1:a:0?',
                    '-c:v',
                    'copy',
                    '-c:a',
                    'aac',
                    '-movflags',
                    '+faststart',
                    muxed,
                )
                os.replace(muxed, self.path)
            finally:
                remove(muxed)
        encoded = probe(self.path)
        if encoded['frames'] != self.count or (encoded['width'], encoded['height']) != self.output_size:
            raise RuntimeError('FFmpeg produced an incomplete video')


def output_paths(config, extension, job=None):
    """A fresh (final, temporary, manifest) triple under the trusted output folder.

    With the job, the final file is where the application asks for it (runner.media.output_place:
    the folder of the videos, under the name of the job); the temporary one stays in the folder of
    the outputs itself."""
    from runner.media import manifest_path, output_place

    destination, output = output_place(config, job or {}, 'video', extension)
    name = output.stem
    return output, destination / (name + '.tmp' + extension), manifest_path(config, name)
