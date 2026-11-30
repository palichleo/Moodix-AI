/**
 * (0.6.524) The sound of the voice Pocket says (public/voice-out.mjs), before the speakers: his chain of FL Studio on
 * « estelle » redone with what a browser has, fitted on his own file to about 1 dB by the coordinator on 30/11
 * (claude_design/vocal-continu-30-11/outil/chaine_fl.py, the same formulas in numpy), and approved by his ear the
 * same evening. It stays here alone, every number in VOICE_CHAIN (fixed by tests/voice-chain.mjs), so that it is
 * changed or taken out in one place. No word and no setting of it in the page. In order:
 * 1. a bell at 6272 Hz, +17.14 dB, Q 1.9 (the brightness);
 * 2. the left ear 0.2 ms late, the right one direct (the width);
 * 3. a long quiet room, 48 dB under the voice: an impulse of our own (stereo noise, 3.4 s, -60 dB in 3.2 s, 4 ms to
 *    rise, nothing under 250 Hz, a fixed seed), added to the direct sound;
 * 4. a chorus on what is above 320 Hz, ear by ear: 15.025 ms moved by 2.25 ms by the mean of three sines (0.45, 1.25
 *    and 2.45 Hz), the right ear 59° later, 0.27 of it added;
 * 5. a bell at 692 Hz, -5.31 dB, Q 0.718;
 * 6. a gain of 0.92, then a ceiling for safety, which does nothing in normal use (its threshold at 0 dB: under it, the
 *    compressor of Web Audio leaves the sound as it is, its makeup gain then being 1).
 */
export const VOICE_CHAIN = Object.freeze({
  bright: { frequency: 6272, gain: 17.14, q: 1.9 },
  lateLeft: 0.0002,
  room: { length: 3.4, fall: 3.2, rise: 0.004, lowCut: 250, seed: 7, wet: 0.00018 },
  chorus: {
    lowCut: 320.24,
    delay: 0.015025,
    depth: 0.00225,
    rates: [0.45, 1.25, 2.45],
    rightPhase: 59,
    mix: 0.27,
  },
  mid: { frequency: 691.99, gain: -5.31, q: 0.718 },
  level: 0.92,
  ceiling: { threshold: 0, knee: 0, ratio: 20, attack: 0.001, release: 0.05 },
});

// The Q of a highpass of Web Audio is in decibels: -3.0103 dB is the Q of 0.7071 (Butterworth) of chaine_fl.py.
const BUTTERWORTH_DB = -3.0103;

/** A fixed series of numbers (mulberry32): the same room at each start. */
function seeded(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

/** A highpass of the Web Audio specification (Butterworth), on one channel, in place. */
function highpassed(samples, frequency, rate) {
  const w = (2 * Math.PI * frequency) / rate,
    alpha = Math.sin(w) / (2 * Math.SQRT1_2),
    cos = Math.cos(w),
    a0 = 1 + alpha,
    b0 = (1 + cos) / 2 / a0,
    b1 = -(1 + cos) / a0,
    a1 = (-2 * cos) / a0,
    a2 = (1 - alpha) / a0;
  let x1 = 0,
    x2 = 0,
    y1 = 0,
    y2 = 0;
  for (let at = 0; at < samples.length; at++) {
    const x = samples[at],
      y = b0 * x + b1 * x1 + b0 * x2 - a1 * y1 - a2 * y2;
    x2 = x1;
    x1 = x;
    y2 = y1;
    y1 = y;
    samples[at] = y;
  }
  return samples;
}

/**
 * The impulse of the room, its two ears: noise (Gaussian, a fixed seed) that dies by 60 dB in `fall` seconds,
 * rises in `rise`, not the same in the two ears, without what is under `lowCut`.
 */
export function roomImpulse(rate, { length, fall, rise, lowCut, seed } = VOICE_CHAIN.room) {
  const random = seeded(seed),
    count = Math.round(length * rate),
    ears = [new Float32Array(count), new Float32Array(count)];
  for (const ear of ears) {
    for (let at = 0; at < count; at++) {
      // Box-Muller.
      const gauss = Math.sqrt(-2 * Math.log(1 - random())) * Math.cos(2 * Math.PI * random()),
        time = at / rate;
      ear[at] = gauss * 10 ** ((-3 * time) / fall) * Math.min(1, time / rise);
    }
    highpassed(ear, lowCut, rate);
  }
  return ears;
}

/**
 * The chain on a context of Web Audio: `input` (mono, the voice), `output` (stereo, to the speakers). `close()`
 * stops its oscillators and lets it go.
 */
export function voiceChain(context, chain = VOICE_CHAIN) {
  const made = [],
    node = value => (made.push(value), value);
  const gain = (value, channels = 0) => {
    const step = node(context.createGain());
    step.gain.value = value;
    if (channels) Object.assign(step, { channelCount: channels, channelCountMode: 'explicit' });
    return step;
  };
  const bell = ({ frequency, gain: decibels, q }) => {
    const step = node(context.createBiquadFilter());
    Object.assign(step, { type: 'peaking' });
    step.frequency.value = frequency;
    step.gain.value = decibels;
    step.Q.value = q;
    return step;
  };
  const lowCut = frequency => {
    const step = node(context.createBiquadFilter());
    step.type = 'highpass';
    step.frequency.value = frequency;
    step.Q.value = BUTTERWORTH_DB;
    return step;
  };
  const input = gain(1, 1);
  // 1, 2: bright, then the two ears.
  const bright = bell(chain.bright),
    late = node(context.createDelay(0.01)),
    ears = node(context.createChannelMerger(2));
  late.delayTime.value = chain.lateLeft;
  input.connect(bright);
  bright.connect(late).connect(ears, 0, 0);
  bright.connect(ears, 0, 1);
  // 3: the room, beside the direct sound.
  const roomed = gain(1, 2),
    room = node(context.createConvolver()),
    wet = gain(chain.room.wet, 2),
    impulse = roomImpulse(context.sampleRate, chain.room),
    buffer = context.createBuffer(2, impulse[0].length, context.sampleRate);
  impulse.forEach((ear, which) => buffer.getChannelData(which).set(ear));
  // (Before its buffer: normalized, the room would come up to the level of the voice.)
  room.normalize = false;
  room.buffer = buffer;
  Object.assign(room, { channelCount: 2, channelCountMode: 'explicit' });
  ears.connect(roomed);
  ears.connect(room).connect(wet).connect(roomed);
  // 4: the chorus, ear by ear.
  const split = node(context.createChannelSplitter(2)),
    chorused = node(context.createChannelMerger(2)),
    { chorus } = chain,
    oscillators = [];
  roomed.connect(split);
  for (const which of [0, 1]) {
    const moved = node(context.createDelay(0.05)),
      mixed = gain(chorus.mix, 1),
      phase = which ? (chorus.rightPhase * Math.PI) / 180 : 0;
    moved.delayTime.value = chorus.delay;
    split.connect(chorused, which, which);
    split.connect(lowCut(chorus.lowCut), which).connect(moved).connect(mixed).connect(chorused, 0, which);
    for (const rate of chorus.rates) {
      const sweep = node(context.createOscillator()),
        depth = gain(chorus.depth / chorus.rates.length);
      // sin(ωt + φ): cos φ · sin ωt + sin φ · cos ωt, unnormalized.
      sweep.setPeriodicWave(
        context.createPeriodicWave(new Float32Array([0, Math.sin(phase)]), new Float32Array([0, Math.cos(phase)]), {
          disableNormalization: true,
        }),
      );
      sweep.frequency.value = rate;
      sweep.connect(depth).connect(moved.delayTime);
      oscillators.push(sweep);
    }
  }
  // 5, 6: the mids, the level, the ceiling.
  const mid = bell(chain.mid),
    level = gain(chain.level),
    ceiling = node(context.createDynamicsCompressor());
  for (const [name, value] of Object.entries(chain.ceiling)) ceiling[name].value = value;
  chorused.connect(mid).connect(level).connect(ceiling);
  // Both ears at the same instant, so that the right one stays 59° after the left.
  const at = context.currentTime + 0.02;
  for (const sweep of oscillators) sweep.start(at);
  return {
    input,
    output: ceiling,
    close() {
      for (const sweep of oscillators) {
        try {
          sweep.stop();
        } catch {
          // Not started.
        }
      }
      for (const step of made) step.disconnect?.();
    },
  };
}
