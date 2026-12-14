import assert from 'node:assert/strict';
import { test } from 'node:test';
import { FORMATS, sizesShown } from '../public/formats.mjs';
import { fanLayout, radiusOf, sizeWords } from '../public/polar-shape.mjs';

/**
 * A model as the Studio gives it to the polar picker (shapeModel): the eight formats, the sizes of each as « Résolution »
 * lists them (sizesShown), `format` the one chosen, `extra` a size of its own in it (a take's, marked `outside`).
 */
const modelOf = (spec, format, extra = null) => ({
  formats: FORMATS.map(item => ({ id: item.id, ratio: item.ratio, off: '' })),
  format,
  sizes: id => [...sizesShown(FORMATS.find(item => item.id === id), spec), ...(extra && id === format ? [extra] : [])],
});
const KREA = { family: 'krea2', media: 'image', name: 'Krea 2' },
  // (Wan 2.2's bounds: 1280 px of side at most, on a grid of 16.)
  WAN = { limits: { width: { max: 1280, multipleOf: 16 }, height: { max: 1280, multipleOf: 16 } }, media: 'video', name: 'Wan 2.2' };
/** Where every size of every format is drawn, for a model with `format` chosen. */
const distances = model => {
  const layout = fanLayout(model);
  return Object.fromEntries(
    Object.entries(layout.sizes).map(([id, list]) => [id, list.map(size => [size.width, size.height, radiusOf(size, layout.scale).toFixed(3)].join(' '))]),
  );
};

test('(0.6.931, « l’éventail réparé ») the distance of a size does not depend on the format chosen: the scale is the model’s', () => {
  for (const spec of [KREA, WAN]) {
    const seen = FORMATS.map(format => distances(modelOf(spec, format.id)));
    for (const other of seen.slice(1)) assert.deepEqual(other, seen[0], spec.name);
    const scales = FORMATS.map(format => JSON.stringify(fanLayout(modelOf(spec, format.id)).scale));
    assert.equal(new Set(scales).size, 1, spec.name);
  }
  // Krea 2: from 640 × 480 to 2048 × 2048, the smallest at the inner radius, the largest at the outer one (0.6.935: 42
  // and 180, the drawing a fifth smaller).
  const layout = fanLayout(modelOf(KREA, '16:9'));
  assert.deepEqual(layout.scale, { min: (640 * 480) / 1e6, max: (2048 * 2048) / 1e6 });
  assert.deepEqual([radiusOf({ width: 640, height: 480 }, layout.scale), radiusOf({ width: 2048, height: 2048 }, layout.scale)], [42, 180]);
  // 21:9 has fewer sizes than 3:2: its trace stops sooner (what « fewer points » was).
  const trace = id => radiusOf(layout.sizes[id].at(-1), layout.scale) - radiusOf(layout.sizes[id][0], layout.scale);
  assert.ok(layout.sizes['21:9'].length < layout.sizes['3:2'].length);
  assert.ok(trace('21:9') < trace('3:2'));
});

test('(0.6.931) the scale counts the sizes the model refuses, never a size out of its lists; a CLOUD model has none', () => {
  // Wan 2.2: 1920 × 1088 is refused, and it is on the scale (an empty round), with 2544 × 1088 in 21:9 the largest.
  const wan = fanLayout(modelOf(WAN, '16:9')),
    refused = wan.sizes['16:9'].find(size => size.width === 1920);
  assert.ok(refused.off);
  assert.equal(wan.scale.max, (2544 * 1088) / 1e6);
  // A take of 3840 × 2160 in hand (`outside`): the scale stays, the size is drawn at the edge.
  const take = { width: 3840, height: 2160, off: '', outside: true },
    kept = fanLayout(modelOf(WAN, '16:9', take));
  assert.deepEqual(kept.scale, wan.scale);
  assert.equal(radiusOf(take, kept.scale), 180);
  // CLOUD: one resolution, no scale, its point in the middle.
  const fixed = { fixed: true, label: '720p' },
    cloud = fanLayout({ formats: FORMATS.map(item => ({ id: item.id, ratio: item.ratio, off: '' })), format: '16:9', sizes: () => [fixed] });
  assert.equal(cloud.scale, null);
  assert.equal(radiusOf(fixed, cloud.scale), 111);
});

test('(0.6.931) the bubble of a size says its pixels and its millions of pixels, nothing else', () => {
  assert.deepEqual(
    [
      sizeWords({ width: 1600, height: 896 }),
      sizeWords({ width: 512, height: 288 }),
      sizeWords({ width: 1920, height: 1088, off: 'Wan 2.2 fait au plus 1280 px de côté.' }),
      sizeWords({ fixed: true, label: '720p' }),
    ],
    ['1600 × 896 · 1,4 Mpx', '512 × 288 · 0,15 Mpx', '1920 × 1088 · 2,1 Mpx', '720p'],
  );
});
