/**
 * (0.6.611) The light of the scene of the window of a take (claude_design, « la fenêtre d'un média »): the take itself,
 * very blurred and dark (a blur of 46 px, 50 % of its brightness, 125 % of its saturation, 70 % of it over the ground
 * of the scene), at 130 % of the scene, under a light vignette. A video lights it with its picture, an object in 3D
 * with its own; a sound with a neutral glow, very light. Without any picture yet, the colours of its thumbnail (its
 * four quarters, thumbnails.mjs) make it.
 *
 * Its dark gradients must never step by bands (direction-artistique.md, « Dégradés sans bandes »): no blur of the
 * browser, no layer half seen through. Made once per take in a small canvas, in floating point: the take drawn small,
 * blurred, coloured, the vignette with a soft curve, then each texel rounded with a noise of one level (dithering);
 * the canvas is enlarged by the browser, smoothly, and the tiling of blue noise of the room goes over it (moodix.css).
 */

/** Texels of the side of the light: the square of 130 % of the scene (936 px), about 7.8 px each. */
export const LIGHT_SIDE = 120;
const SCENE = 720,
  AREA = SCENE * 1.3,
  TEXEL = AREA / LIGHT_SIDE,
  // The ground of the scene, #0f0e12.
  GROUND = [15 / 255, 14 / 255, 18 / 255],
  SIGMA = 46 / TEXEL;

/** A soft curve from 0 to 1 (smoothstep): the vignette and the glow without a line where they begin. */
const soft = value => {
  const t = Math.min(1, Math.max(0, value));
  return t * t * (3 - 2 * t);
};

/** A channel of `side` × `side` blurred by a gaussian of `sigma` texels, its edges held (the take covers it all). */
export function blurred(channel, side, sigma = SIGMA) {
  const radius = Math.ceil(sigma * 3),
    weights = new Float32Array(radius * 2 + 1);
  let total = 0;
  for (let k = -radius; k <= radius; k++) total += weights[k + radius] = Math.exp(-(k * k) / (2 * sigma * sigma));
  for (let k = 0; k < weights.length; k++) weights[k] /= total;
  const pass = (source, across) => {
    const out = new Float32Array(side * side);
    for (let y = 0; y < side; y++)
      for (let x = 0; x < side; x++) {
        let sum = 0;
        for (let k = -radius; k <= radius; k++) {
          const sx = across ? Math.min(side - 1, Math.max(0, x + k)) : x,
            sy = across ? y : Math.min(side - 1, Math.max(0, y + k));
          sum += source[sy * side + sx] * weights[k + radius];
        }
        out[y * side + x] = sum;
      }
    return out;
  };
  return pass(pass(channel, true), false);
}

/**
 * The pixels of the light (RGBA bytes, `side` × `side`): `channels` the take drawn at that size, three channels from 0
 * to 1, or null for a sound. `random`: the noise of the dithering (tests: a fixed one).
 */
export function lightPixels(channels, { side = LIGHT_SIDE, random = Math.random } = {}) {
  const texel = AREA / side,
    lit = channels ? channels.map(channel => blurred(channel, side, 46 / texel)) : null,
    out = new Uint8ClampedArray(side * side * 4),
    // What of the square the scene shows: its middle, 720 px of 936.
    offset = (AREA - SCENE) / 2;
  for (let y = 0; y < side; y++)
    for (let x = 0; x < side; x++) {
      const at = y * side + x,
        sx = (x + 0.5) * texel - offset,
        sy = (y + 0.5) * texel - offset;
      let colour;
      if (lit) {
        const [r, g, b] = lit.map(channel => channel[at]),
          s = 1.25,
          // saturate(1.25) as the browser does it (Filter Effects, its matrix), then brightness(0.5).
          sat = [
            (0.213 + 0.787 * s) * r + (0.715 - 0.715 * s) * g + (0.072 - 0.072 * s) * b,
            (0.213 - 0.213 * s) * r + (0.715 + 0.285 * s) * g + (0.072 - 0.072 * s) * b,
            (0.213 - 0.213 * s) * r + (0.715 - 0.715 * s) * g + (0.072 + 0.928 * s) * b,
          ].map(value => Math.min(1, Math.max(0, value)) * 0.5);
        // 70 % of it over the ground.
        colour = sat.map((value, k) => value * 0.7 + GROUND[k] * 0.3);
      } else {
        // A sound: an ivory glow of 6 %, at 50 % · 48 %, that ends at 70 % of an ellipse of 60 % × 45 %.
        const t = Math.hypot((sx - SCENE * 0.5) / (SCENE * 0.6), (sy - SCENE * 0.48) / (SCENE * 0.45)) / 0.7,
          glow = 0.06 * (1 - soft(t));
        colour = GROUND.map((value, k) => value * (1 - glow) + [238, 232, 222][k] / 255 * glow);
      }
      // The vignette: the ground at 15 % in the middle (50 % · 45 %), 75 % at the edge of an ellipse of 75 % × 70 %.
      const t = Math.hypot((sx - SCENE * 0.5) / (SCENE * 0.75), (sy - SCENE * 0.45) / (SCENE * 0.7)),
        shade = 0.15 + 0.6 * soft(t);
      for (let k = 0; k < 3; k++) {
        const value = (colour[k] * (1 - shade) + GROUND[k] * shade) * 255 + (random() + random() - 1);
        out[at * 4 + k] = Math.round(value);
      }
      out[at * 4 + 3] = 255;
    }
  return out;
}

/** '#rrggbb' as three values from 0 to 1, or null. */
const rgb = value => {
  const match = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(String(value ?? '').trim());
  return match ? [1, 2, 3].map(k => parseInt(match[k], 16) / 255) : null;
};

/**
 * The take drawn at `side` × `side` as the scene covers it (its middle, cropped to a square), in three channels from 0
 * to 1: from `picture` (anything a canvas draws, of this origin), else from its four `colors` (its quarters, top left,
 * top right, bottom left, bottom right); null when neither can be read (the scene then has the light of a sound).
 */
export function channelsOf({ picture = null, colors = null } = {}, options = {}) {
  const { doc = globalThis.document, side = LIGHT_SIDE } = options;
  const canvas = doc?.createElement?.('canvas'),
    context = canvas?.getContext?.('2d', { willReadFrequently: true });
  if (!context) return null;
  canvas.width = canvas.height = side;
  const width = picture?.naturalWidth || picture?.videoWidth || picture?.width || 0,
    height = picture?.naturalHeight || picture?.videoHeight || picture?.height || 0;
  try {
    if (picture && width > 0 && height > 0) {
      const scale = Math.max(side / width, side / height);
      context.imageSmoothingEnabled = true;
      context.imageSmoothingQuality = 'high';
      const [wide, high] = [width * scale, height * scale];
      context.drawImage(picture, (side - wide) / 2, (side - high) / 2, wide, high);
    } else {
      const four = Array.isArray(colors) ? colors.map(rgb) : [];
      if (four.length !== 4 || four.some(colour => !colour)) return null;
      // The four quarters, mixed from one corner to the other (bilinear).
      const data = context.createImageData(side, side);
      for (let y = 0; y < side; y++)
        for (let x = 0; x < side; x++) {
          const u = (x + 0.5) / side,
            v = (y + 0.5) / side;
          for (let k = 0; k < 3; k++) {
            const top = four[0][k] * (1 - u) + four[1][k] * u,
              bottom = four[2][k] * (1 - u) + four[3][k] * u;
            data.data[(y * side + x) * 4 + k] = Math.round((top * (1 - v) + bottom * v) * 255);
          }
          data.data[(y * side + x) * 4 + 3] = 255;
        }
      context.putImageData(data, 0, 0);
    }
    const { data } = context.getImageData(0, 0, side, side);
    return [0, 1, 2].map(offset => {
      const values = new Float32Array(side * side);
      for (let at = 0; at < values.length; at++) values[at] = data[at * 4 + offset] / 255;
      return values;
    });
  } catch {
    // A picture of another origin (refused to be read): the light of a sound.
    return null;
  }
}

/**
 * Draws the light of a take into `canvas` (its size: LIGHT_SIDE): pixels made by lightPixels; none, the canvas emptied
 * (the ground of the scene). Whether it drew.
 */
export function paintLight(canvas, pixels, side = LIGHT_SIDE) {
  const context = canvas?.getContext?.('2d');
  if (!context) return false;
  if (canvas.width !== side) canvas.width = side;
  if (canvas.height !== side) canvas.height = side;
  if (!pixels) {
    context.clearRect?.(0, 0, side, side);
    return false;
  }
  const data = context.createImageData(side, side);
  data.data.set(pixels);
  context.putImageData(data, 0, 0);
  return true;
}
