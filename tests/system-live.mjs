import test from 'node:test';
import assert from 'node:assert/strict';
import { band, curve, gigabytes, size } from '../public/computer-live.mjs';

test('the curves and the band of the page: five minutes wide, the same holder joined, nothing past the edges', () => {
  const now = 300000,
    samples = [
      { at: 0, vramUsed: 6, who: 'ai' },
      { at: 60000, vramUsed: 12, who: 'ai' },
      { at: 120000, vramUsed: 3, who: 'creation' },
      { at: 240000, vramUsed: 3, who: '' },
    ];
  assert.deepEqual(curve(samples, sample => sample.vramUsed, 12, now), [
    [0, 50],
    [60, 0],
    [120, 75],
    [240, 75],
  ]);
  assert.deepEqual(band(samples, now), [
    { who: 'ai', left: 0, width: 40 },
    { who: 'creation', left: 40, width: 40 },
  ]);
  assert.equal(gigabytes(9.8 * 1024 ** 3), '9,8');
  assert.equal(size(32 * 1024 ** 3), '32 Go');
});
