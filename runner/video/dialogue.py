"""(0.6.721) A reply LTX 2.5 says: the sound given (« Réplique ») is held whole, and the video is drawn to it.

As the A2VidPipelineTwoStage of Lightricks does (audio-to-video): the sound is encoded by the audio VAE and every one
of its tokens is held clean at every step, the video alone being denoised. It is the mechanism the engine uses for
the sound of a continuation (runner/video/audio_tail.py, protect_head), extended to the whole sound. Tried on his
card on 05/12/2026 (claude_design/voix-levres-planches/RAPPORT.md, section 4.2): a sound of 5 s held as (126, 126)
tokens, the sound of the clip then following the reply (envelope correlation 0.89, against 0.37 without it).

- The length of the clip is the length of the sound: the fewest frames 8n+1 that cover it (fit).
- « Suivre le son » (`follow_sound`) is the modality guidance of diffusers: 1, one pass a step as any video; above 1,
  a second pass where the video does not hear the sound, which Lightricks advise at 3.
- The file made keeps the sound given, not the one the audio VAE would decode again (original).
- Never with a video to continue (check, in runner/pipelines/ltx25.py), nor with the videos of an IC-LoRA.
"""

ROLE = 'dialogue'
SAMPLE_RATE = 48000


def reference(job):
    """The reply of a job, or None: without one, nothing of this module is used."""
    return next((ref for ref in job['references'] if ref['role'] == ROLE), None)


def seconds(path):
    """The length of a sound file, in seconds."""
    import av

    with av.open(path) as source:
        stream = next((s for s in source.streams if s.type == 'audio'), None)
        if stream is None:
            raise ValueError('La réplique ne contient pas de son.')
        if stream.duration and stream.time_base:
            return float(stream.duration * stream.time_base)
        count = sum(frame.samples for frame in source.decode(stream))
        return count / stream.rate


def frames_for(length, fps, choices):
    """The fewest frames among `choices` (8n+1) whose clip lasts at least `length` seconds."""
    needed = length * fps
    for count in sorted(choices):
        if count >= needed - 1e-6:
            return count
    said = f'{length:.1f}'.replace('.', ',')
    raise ValueError(f'La réplique dure {said} s : LTX 2.5 fait {max(choices) / fps:.0f} s au plus. Raccourcissez-la.')


def fit(job, family):
    """Sets the frames of a job with a reply to the length of its sound. Its length in seconds, or None."""
    ref = reference(job)
    if ref is None:
        return None
    p = job['parameters']
    length = seconds(ref['path'])
    if length <= 0:
        raise ValueError('La réplique est vide.')
    p['frames'] = frames_for(length, p['fps'], family['parameters']['frames']['choices'])
    return length


def encode(path, frames, fps, vae, pipe, torch):
    """The sound of the reply under the clip, as packed and normalized audio latents [1, K, C * M]."""
    from runner.video.audio_tail import log_mel, read_audio

    wave = read_audio(path, 0, frames / fps)
    if wave is None:
        raise ValueError('La réplique ne contient pas de son.')
    mel = log_mel(wave, torch).to('cuda', torch.bfloat16)
    raw = vae.encode(mel).latent_dist.mode().float()
    return pipe._normalize_audio_latents(
        pipe._pack_audio_latents(raw.to('cuda')), vae.latents_mean.to('cuda'), vae.latents_std.to('cuda')
    )


def hold(transformer, clean, seen=None):
    """protect_head of the engine for every audio token the sound covers: each step sees them clean at timestep 0,
    and their velocity is replaced so that every Euler step lands on them. `seen`: told (held, total) tokens."""
    held = {}

    def before(_module, args, values):
        noisy = values['audio_hidden_states']
        count = min(clean.shape[1], noisy.shape[1])
        held['count'] = count
        timestep = values.get('audio_timestep')
        if timestep is None:
            # Without an image, diffusers' pipeline gives one timestep for the video and the sound: a reply
            # given alone stopped here, at the first step.
            timestep = values['timestep']
        held['noisy'] = noisy[:, :count].float()
        held['sigma'] = timestep.float().reshape(-1, 1, 1) / 1000
        hidden = noisy.clone()
        hidden[:, :count] = clean[:, :count].to(hidden)
        per_token = timestep.reshape(-1, 1).expand(-1, noisy.shape[1]).clone()
        per_token[:, :count] = 0
        values['audio_hidden_states'] = hidden
        values['audio_timestep'] = per_token
        # What the video takes from the sound is set by the noise left in the sound: none, once it is held
        # whole (its most noised token, as ComfyUI counts it). It was told the noise of the step, and could
        # lose its prompt: a kitchen for a rowing boat, one video in three without a first image (23/12).
        values['audio_sigma'] = per_token.max(dim=1).values
        if seen is not None:
            seen['tokens'] = [count, noisy.shape[1]]
        return args, values

    def after(_module, _args, _values, output):
        count = held['count']
        sound = output[1].clone()
        sound[:, :count] = ((held['noisy'] - clean[:, :count].float()) / held['sigma']).to(sound.dtype)
        return (output[0], sound, *output[2:])

    return (
        transformer.register_forward_pre_hook(before, with_kwargs=True),
        transformer.register_forward_hook(after, with_kwargs=True),
    )


def original(path, frames, fps):
    """The sound given, as the file of the clip takes it: stereo float32 [samples, 2] at 48 kHz, and its rate."""
    import av
    import numpy as np

    # A mono reply is put on both sides as it is: the resampler of av would spread it at -3 dB on each.
    with av.open(path) as source:
        stream = next((s for s in source.streams if s.type == 'audio'), None)
        if stream is None:
            raise ValueError('La réplique ne contient pas de son.')
        mono = stream.channels == 1
        resampler = av.AudioResampler(format='fltp', layout='mono' if mono else 'stereo', rate=SAMPLE_RATE)
        chunks = [converted.to_ndarray() for frame in source.decode(stream) for converted in resampler.resample(frame)]
        chunks += [converted.to_ndarray() for converted in resampler.resample(None)]
    if not chunks:
        raise ValueError('La réplique ne contient pas de son.')
    wave = np.concatenate(chunks, axis=1).astype(np.float32)
    if mono:
        wave = np.repeat(wave, 2, axis=0)
    count = round(frames / fps * SAMPLE_RATE)
    wave = np.pad(wave[:, :count], ((0, 0), (0, max(0, count - wave.shape[1]))))
    return wave.T.copy(), SAMPLE_RATE


def modality(job):
    """The modality guidance of the steps: « Suivre le son » with a reply, 1 (as always) without one."""
    if reference(job) is None:
        return 1
    return job['parameters'].get('follow_sound', 3)


def check(job):
    roles = {ref['role'] for ref in job['references']}
    if ROLE not in roles:
        return
    if 'source_video' in roles:
        raise ValueError('Une réplique ne va pas avec une vidéo à prolonger : retirez l’une des deux.')
    if 'reference_video' in roles:
        raise ValueError('Une réplique ne va pas avec des vidéos de référence.')


def sound_length(job):
    """Read in preflight: the length of the reply, refused when it does not fit (frames_for), None without one."""
    from runner.registry import family

    ref = reference(job)
    if ref is None:
        return None
    length = seconds(ref['path'])
    frames_for(length, job['parameters']['fps'], family(job['pipeline'])['parameters']['frames']['choices'])
    return length
