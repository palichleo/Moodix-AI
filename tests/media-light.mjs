import test from 'node:test';
import assert from 'node:assert/strict';
import { CARD_LIGHT, LIGHT_SIDE, blurred, cardLightPixels, lightPixels, lightTint } from '../public/media-light.mjs';

test('(0.6.915) the colour of a take in its panel: the hue of its light, brighter, more opaque as it is more coloured', () => {
  const plain = ([r, g, b]) => new Uint8ClampedArray(Array.from({ length: 40 }, () => [r, g, b, 255]).flat());
  // A copper picture, a grey one (the maquette: « rgba(214,110,40,.55) », « rgba(176,178,182,.32) »); nothing read.
  assert.equal(lightTint(plain([107, 55, 20])), 'rgba(220, 113, 41, 0.54)');
  assert.equal(lightTint(plain([88, 89, 91])), 'rgba(213, 215, 220, 0.31)');
  assert.equal(lightTint(null), 'rgba(220, 214, 205, 0.32)');
});

// (0.6.611) The light of the frame of a take (direction-artistique.md, « Dégradés sans bandes »): the Studio, the bobine;
// (0.6.912) the cards of the window of a take.
const side = LIGHT_SIDE,
  at = (pixels, x, y) => [...pixels.slice((y * side + x) * 4, (y * side + x) * 4 + 3)],
  luma = ([r, g, b]) => 0.2126 * r + 0.7152 * g + 0.0722 * b;
/** The longest run of the same colour along a row of texels, in the middle of the light (what makes a band). */
function longestRun(pixels) {
  let longest = 0;
  for (let y = side * 0.2; y < side * 0.8; y++) {
    let run = 1;
    for (let x = 1; x < side; x++) {
      const same = at(pixels, x, y).join() === at(pixels, x - 1, y).join();
      run = same ? run + 1 : 1;
      longest = Math.max(longest, run);
    }
  }
  return longest;
}

test('(0.6.611) a blur in floating point keeps the light of a picture and spreads it', () => {
  const channel = new Float32Array(32 * 32);
  channel[16 * 32 + 16] = 1;
  const soft = blurred(channel, 32, 3);
  const total = soft.reduce((sum, value) => sum + value, 0);
  assert.ok(Math.abs(total - 1) < 1e-3, String(total));
  assert.ok(soft[16 * 32 + 16] < 0.1 && soft[16 * 32 + 20] > 0);
});

test('(0.6.611) a take lights the scene with itself, dark, never stepping by bands: each texel is dithered', () => {
  // A plain picture of a mid grey: the light is its colour, half as bright, 70 % over the ground, under the vignette.
  // (The same noise at each run: a fixed sequence, as random as the page's.)
  let seed = 7;
  const random = () => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return seed / 2147483648;
    },
    flat = [0, 1, 2].map(() => new Float32Array(side * side).fill(0.6)),
    pixels = lightPixels(flat, { side, random });
  const middle = at(pixels, side / 2, Math.round(side * 0.45));
  // 0.6 × 0.5 × 0.7 + ground × 0.3, then 15 % of the ground over it: about 52 on 255.
  assert.ok(middle.every(value => value > 45 && value < 60), middle.join());
  // The vignette: darker towards the edges of the scene.
  assert.ok(luma(at(pixels, side / 2, Math.round(side * 0.88))) < luma(middle));
  // Without dithering a gradient this dark would hold one colour over many texels; with it, short runs only.
  assert.ok(longestRun(pixels) < 8, String(longestRun(pixels)));
  const plain = lightPixels(flat, { side, random: () => 0.5 });
  assert.ok(longestRun(plain) > longestRun(pixels), `${longestRun(plain)} ${longestRun(pixels)}`);
});

test('(0.6.912) a card of the window lit by its take: half as bright, the vignette of the maquette, dithered', () => {
  let seed = 11;
  const random = () => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return seed / 2147483648;
    },
    { width, height } = CARD_LIGHT,
    flat = [0, 1, 2].map(() => new Float32Array(width * height).fill(0.6)),
    pixels = cardLightPixels(flat, { random }),
    texel = (x, y) => [...pixels.slice((y * width + x) * 4, (y * width + x) * 4 + 3)];
  assert.equal(pixels.length, width * height * 4);
  // The middle of the box: the take at half its brightness (0.6 × 0.5 × 255 ≈ 77), nothing of the vignette yet.
  assert.ok(texel(width / 2, height / 2).every(value => value > 72 && value < 82), texel(width / 2, height / 2).join());
  // Its corners: darker, towards the black of the vignette at 55 %.
  assert.ok(luma(texel(8, 8)) < luma(texel(width / 2, height / 2)) - 20);
  // Each texel rounded with a noise of one level: no colour held along a row.
  let longest = 0;
  for (let y = 10; y < height - 10; y++) {
    let run = 1;
    for (let x = 1; x < width; x++) {
      run = texel(x, y).join() === texel(x - 1, y).join() ? run + 1 : 1;
      longest = Math.max(longest, run);
    }
  }
  assert.ok(longest < 12, String(longest));
});
