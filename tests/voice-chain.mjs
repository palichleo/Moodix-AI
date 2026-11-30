// (0.6.524) His chain on the voice Pocket says (public/voice-chain.mjs), approved by his ear on 30/11: its numbers
// fixed here, so that none of them changes without a reason (claude_design/vocal-continu-30-11/outil/chaine_fl.py),
// and its nodes of Web Audio built and joined in its order, on a fake context.
import test from 'node:test';
import assert from 'node:assert/strict';
import { VOICE_CHAIN, roomImpulse, voiceChain } from '../public/voice-chain.mjs';

test('the numbers of his chain stay those he approved', () => {
  assert.deepEqual(JSON.parse(JSON.stringify(VOICE_CHAIN)), {
    bright: { frequency: 6272, gain: 17.14, q: 1.9 },
    lateLeft: 0.0002,
    room: { length: 3.4, fall: 3.2, rise: 0.004, lowCut: 250, seed: 7, wet: 0.00018 },
    chorus: { lowCut: 320.24, delay: 0.015025, depth: 0.00225, rates: [0.45, 1.25, 2.45], rightPhase: 59, mix: 0.27 },
    mid: { frequency: 691.99, gain: -5.31, q: 0.718 },
    level: 0.92,
    ceiling: { threshold: 0, knee: 0, ratio: 20, attack: 0.001, release: 0.05 },
  });
  assert.ok(Object.isFrozen(VOICE_CHAIN));
});

test('the room: the same at each start, two ears, -60 dB in 3.2 s, nothing left of the lows', () => {
  const rate = 8000,
    [left, right] = roomImpulse(rate),
    [again] = roomImpulse(rate);
  assert.equal(left.length, Math.round(3.4 * rate));
  assert.deepEqual(again, left);
  assert.notDeepEqual(right.slice(0, 100), left.slice(0, 100));
  const level = (from, to) =>
    Math.sqrt(left.slice(from * rate, to * rate).reduce((sum, x) => sum + x * x, 0) / ((to - from) * rate));
  const fall = 20 * Math.log10(level(3.1, 3.3) / level(0.1, 0.3));
  assert.ok(fall < -55 && fall > -65, `${fall.toFixed(1)} dB`);
  // Its rise: nothing at the first sample.
  assert.equal(left[0], 0);
  // The mean (0 Hz) gone.
  const mean = left.reduce((sum, x) => sum + x, 0) / left.length;
  assert.ok(Math.abs(mean) < 0.001, `${mean}`);
});

/** A context of Web Audio that only remembers what is made and joined. */
function fakeContext() {
  const param = value => ({ value, sources: [] });
  const nodes = [],
    edges = [];
  const make = (kind, fields = {}) => {
    const made = {
      kind,
      ...fields,
      connect(target, output = 0, input = 0) {
        edges.push({ from: made, to: target, output, input });
        return target?.connect ? target : made;
      },
      disconnect() {
        made.disconnected = true;
      },
    };
    nodes.push(made);
    return made;
  };
  const context = {
    sampleRate: 8000,
    currentTime: 1,
    destination: { kind: 'destination' },
    createGain: () => make('gain', { gain: param(1) }),
    createBiquadFilter: () => make('biquad', { type: 'lowpass', frequency: param(350), gain: param(0), Q: param(1) }),
    createDelay: max => make('delay', { max, delayTime: param(0) }),
    createChannelMerger: count => make('merger', { count }),
    createChannelSplitter: count => make('splitter', { count }),
    createConvolver: () => make('convolver', { normalize: true, buffer: null }),
    createOscillator: () =>
      make('oscillator', {
        frequency: param(440),
        setPeriodicWave(wave) {
          this.wave = wave;
        },
        start(at) {
          this.started = at;
        },
        stop() {
          this.stopped = true;
        },
      }),
    createPeriodicWave: (real, imag, options) => ({ real, imag, options }),
    createDynamicsCompressor: () =>
      make('compressor', {
        threshold: param(-24),
        knee: param(30),
        ratio: param(12),
        attack: param(0.003),
        release: param(0.25),
      }),
    createBuffer: (channels, length) => {
      const data = Array.from({ length: channels }, () => new Float32Array(length));
      return { channels, length, getChannelData: which => data[which] };
    },
  };
  return { context, nodes, edges };
}

test('its nodes, in his order, the right ear 59° after the left, the room not normalized', () => {
  const { context, nodes, edges } = fakeContext(),
    chain = voiceChain(context);
  const bells = nodes.filter(node => node.kind === 'biquad' && node.type === 'peaking');
  assert.deepEqual(
    bells.map(node => [node.frequency.value, node.gain.value, node.Q.value]),
    [
      [6272, 17.14, 1.9],
      [691.99, -5.31, 0.718],
    ],
  );
  const cuts = nodes.filter(node => node.kind === 'biquad' && node.type === 'highpass');
  assert.deepEqual(
    cuts.map(node => [node.frequency.value, node.Q.value]),
    [
      [320.24, -3.0103],
      [320.24, -3.0103],
    ],
  );
  const delays = nodes.filter(node => node.kind === 'delay').map(node => node.delayTime.value);
  assert.deepEqual(delays, [0.0002, 0.015025, 0.015025]);
  // The left ear (input 0 of the first merger) late, the right one direct.
  const [ears] = nodes.filter(node => node.kind === 'merger'),
    late = nodes.find(node => node.kind === 'delay');
  assert.ok(edges.some(edge => edge.from === late && edge.to === ears && edge.input === 0));
  assert.ok(edges.some(edge => edge.from === bells[0] && edge.to === ears && edge.input === 1));
  const room = nodes.find(node => node.kind === 'convolver');
  assert.equal(room.normalize, false);
  assert.equal(room.buffer.channels, 2);
  assert.equal(room.buffer.length, Math.round(3.4 * 8000));
  const gains = nodes.filter(node => node.kind === 'gain').map(node => node.gain.value);
  for (const value of [0.00018, 0.27, 0.92]) assert.ok(gains.includes(value), `gain ${value}`);
  // Each sine moves the delay by a third of the 2.25 ms.
  assert.equal(gains.filter(value => Math.abs(value - 0.00075) < 1e-12).length, 6);
  const sweeps = nodes.filter(node => node.kind === 'oscillator');
  assert.deepEqual(
    sweeps.map(node => node.frequency.value),
    [0.45, 1.25, 2.45, 0.45, 1.25, 2.45],
  );
  assert.ok(sweeps.every(node => node.started === 1.02));
  const [leftWave, rightWave] = [sweeps[0].wave, sweeps[3].wave];
  assert.deepEqual([...leftWave.real, ...leftWave.imag], [0, 0, 0, 1]);
  const phase = Math.atan2(rightWave.real[1], rightWave.imag[1]) * (180 / Math.PI);
  assert.ok(Math.abs(phase - 59) < 1e-4, `${phase}`);
  assert.equal(rightWave.options.disableNormalization, true);
  const ceiling = nodes.find(node => node.kind === 'compressor');
  assert.equal(chain.output, ceiling);
  assert.deepEqual(
    ['threshold', 'knee', 'ratio'].map(name => ceiling[name].value),
    [0, 0, 20],
  );
  chain.close();
  assert.ok(sweeps.every(node => node.stopped));
});
