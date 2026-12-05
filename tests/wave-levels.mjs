import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { LEVELS, waveLevels } from '../lib/wave-levels.mjs';

/** A WAV as the engine writes one: `samples` from -1 to 1, the same in each channel; `extra`: a chunk after its data. */
function wav({ rate = 8000, channels = 1, bits = 16, float = false, samples, extra = null }) {
  const width = bits / 8,
    data = Buffer.alloc(samples.length * channels * width);
  samples.forEach((value, at) => {
    for (let channel = 0; channel < channels; channel++) {
      const place = (at * channels + channel) * width;
      if (float) data.writeFloatLE(value, place);
      else if (bits === 16) data.writeInt16LE(Math.round(value * 32767), place);
      else if (bits === 24) data.writeIntLE(Math.round(value * 8388607), place, 3);
      else if (bits === 8) data[place] = Math.round(value * 127) + 128;
    }
  });
  const format = Buffer.alloc(24);
  format.write('fmt ', 0, 'ascii');
  format.writeUInt32LE(16, 4);
  format.writeUInt16LE(float ? 3 : 1, 8);
  format.writeUInt16LE(channels, 10);
  format.writeUInt32LE(rate, 12);
  format.writeUInt32LE(rate * channels * width, 16);
  format.writeUInt16LE(channels * width, 20);
  format.writeUInt16LE(bits, 22);
  const head = Buffer.alloc(8);
  head.write('data', 0, 'ascii');
  head.writeUInt32LE(data.length, 4);
  const parts = [format, head, data];
  if (extra) {
    const chunk = Buffer.alloc(8 + extra.length + (extra.length % 2));
    chunk.write('mdix', 0, 'ascii');
    chunk.writeUInt32LE(extra.length, 4);
    extra.copy(chunk, 8);
    parts.unshift(chunk);
  }
  const body = Buffer.concat(parts),
    riff = Buffer.alloc(12);
  riff.write('RIFF', 0, 'ascii');
  riff.writeUInt32LE(body.length + 4, 4);
  riff.write('WAVE', 8, 'ascii');
  return Buffer.concat([riff, body]);
}

test('(0.6.622) the wave of a sound: the loudest point of each part against the loudest of all, in every WAV of the engine', () => {
  // A sound that grows from silence to its loudest: eight parts, each louder than the one before.
  const growing = Array.from({ length: 4000 }, (_, at) => (at / 4000) * Math.sin(at));
  const wanted = [0.12, 0.25, 0.38, 0.5, 0.63, 0.75, 0.88, 1];
  assert.deepEqual(waveLevels(wav({ samples: growing }), 8), wanted);
  // Two channels of floats, 24 bits with a chunk of Moodix before its data (the sheet), 8 bits.
  assert.deepEqual(waveLevels(wav({ samples: growing, channels: 2, bits: 32, float: true }), 8), wanted);
  assert.deepEqual(waveLevels(wav({ samples: growing, bits: 24, extra: Buffer.from('{"moodix":1}') }), 8), wanted);
  assert.equal(waveLevels(wav({ samples: growing, bits: 8 }), 8).length, 8);
  // As many levels as the tile shows, by default.
  assert.equal(waveLevels(wav({ samples: growing })).length, LEVELS);
  // Silence: a flat wave. Not a WAV, nor a WAV without its sound: nothing.
  assert.deepEqual(waveLevels(wav({ samples: new Array(100).fill(0) }), 4), [0, 0, 0, 0]);
  assert.equal(waveLevels(Buffer.from('pas un son, mais assez long pour en avoir la taille, et plus encore')), null);
  assert.equal(waveLevels(wav({ samples: [] })), null);
  assert.equal(waveLevels(null), null);
});

test('(0.6.622) the server gives the wave of a sound of the Archives, never its file to the page; nothing for the others', async () => {
  const server = await readFile(new URL('../server.mjs', import.meta.url), 'utf8');
  assert.match(server, /record\.mediaType === 'audio' \? \{ waveUrl: waveUrl\(record\.conversationId, record\.id, index\) \}/);
  assert.match(server, /checkKey\(requestURL, wave\.slice\(1\)\.join\('\/'\), 'wave'\);/);
  assert.match(server, /if \(record\.provider === 'native' && record\.mediaType === 'audio' && source\)/);
});
