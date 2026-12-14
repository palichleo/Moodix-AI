/**
 * (0.6.611) The light of the frame of a take, in the screen of the Studio and of the bobine (studio.mjs, montage.mjs):
 * the take itself, very blurred and dark (a blur of 46 px, 50 % of its brightness, 125 % of its saturation, 70 % of it
 * over the ground), at 130 % of a square of 720 px, under a light vignette. A video lights it with its picture, an
 * object in 3D with its own. Without any picture yet, the colours of its thumbnail (its four quarters, thumbnails.mjs)
 * make it.
 *
 * (0.6.912, « voir une prise ») The light of a card of the window of a take (take-scene.mjs), the box of 1180 × 720:
 * the take itself over the box and 60 px around it, blurred by 46 px, at 50 % of its brightness and 125 % of its
 * saturation, under the vignette of the maquette (nothing to 55 % of an ellipse of 75 %, then up to 55 % of black).
 *
 * Its dark gradients must never step by bands (direction-artistique.md, « Dégradés sans bandes »): no blur of the
 * browser, no layer half seen through. Made once per take in a small canvas, in floating point: the take drawn small,
 * blurred, coloured, the vignette with a soft curve, then each texel rounded with a noise of one level (dithering);
 * the canvas is enlarged by the browser, smoothly, and the tiling of blue noise of the room goes over it (moodix.css).
 */

/**
 * (Sound, object) The glow of ivory of the window of a take: white, its alpha exp(−3·r²)·(1−r²)² dithered by one
 * level, made once, as the url of a mask for CSS (--glow-mask). (0.6.928) The glass of the choice of takes has it too
 * (take-choice.mjs). '' without a canvas.
 */
let glowUrl = '';
export function glowMask(node) {
  if (glowUrl) return glowUrl;
  const canvas = node('canvas'),
    side = 512,
    context = canvas.getContext?.('2d');
  if (!context?.createImageData) return '';
  canvas.width = canvas.height = side;
  const data = context.createImageData(side, side);
  for (let y = 0; y < side; y++)
    for (let x = 0; x < side; x++) {
      const dx = (x + 0.5) / (side / 2) - 1,
        dy = (y + 0.5) / (side / 2) - 1,
        r2 = dx * dx + dy * dy,
        alpha = r2 >= 1 ? 0 : Math.exp(-3 * r2) * (1 - r2) ** 2,
        at = (y * side + x) * 4;
      data.data[at] = data.data[at + 1] = data.data[at + 2] = 255;
      data.data[at + 3] = Math.max(0, Math.min(255, Math.round(alpha * 255 + Math.random() + Math.random() - 1)));
    }
  context.putImageData(data, 0, 0);
  glowUrl = `url("${canvas.toDataURL('image/png')}")`;
  return glowUrl;
}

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

/**
 * A channel of `side` × `rows` texels (a square by default) blurred by a gaussian of `sigma` texels, its edges held
 * (the take covers it all).
 */
export function blurred(channel, side, sigma = SIGMA, rows = side) {
  const radius = Math.ceil(sigma * 3),
    weights = new Float32Array(radius * 2 + 1);
  let total = 0;
  for (let k = -radius; k <= radius; k++) total += weights[k + radius] = Math.exp(-(k * k) / (2 * sigma * sigma));
  for (let k = 0; k < weights.length; k++) weights[k] /= total;
  const pass = (source, across) => {
    const out = new Float32Array(side * rows);
    for (let y = 0; y < rows; y++)
      for (let x = 0; x < side; x++) {
        let sum = 0;
        for (let k = -radius; k <= radius; k++) {
          const sx = across ? Math.min(side - 1, Math.max(0, x + k)) : x,
            sy = across ? y : Math.min(rows - 1, Math.max(0, y + k));
          sum += source[sy * side + sx] * weights[k + radius];
        }
        out[y * side + x] = sum;
      }
    return out;
  };
  return pass(pass(channel, true), false);
}

/** saturate(1.25) as the browser does it (Filter Effects, its matrix), then brightness(0.5). */
const darkened = ([r, g, b]) => {
  const s = 1.25;
  return [
    (0.213 + 0.787 * s) * r + (0.715 - 0.715 * s) * g + (0.072 - 0.072 * s) * b,
    (0.213 - 0.213 * s) * r + (0.715 + 0.285 * s) * g + (0.072 - 0.072 * s) * b,
    (0.213 - 0.213 * s) * r + (0.715 - 0.715 * s) * g + (0.072 + 0.928 * s) * b,
  ].map(value => Math.min(1, Math.max(0, value)) * 0.5);
};

/**
 * The pixels of the light (RGBA bytes, `side` × `side`): `channels` the take drawn at that size, three channels from 0
 * to 1. `random`: the noise of the dithering (tests: a fixed one).
 */
export function lightPixels(channels, { side = LIGHT_SIDE, random = Math.random } = {}) {
  const texel = AREA / side,
    lit = channels.map(channel => blurred(channel, side, 46 / texel)),
    out = new Uint8ClampedArray(side * side * 4),
    // What of the square the scene shows: its middle, 720 px of 936.
    offset = (AREA - SCENE) / 2;
  for (let y = 0; y < side; y++)
    for (let x = 0; x < side; x++) {
      const at = y * side + x,
        sx = (x + 0.5) * texel - offset,
        sy = (y + 0.5) * texel - offset;
      // 70 % of it over the ground.
      const colour = darkened(lit.map(channel => channel[at])).map((value, k) => value * 0.7 + GROUND[k] * 0.3);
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

/** (0.6.912) The light of a card: the box of the take (1180 × 720) and 60 px around it, in texels of 10 px. */
export const CARD_LIGHT = Object.freeze({ width: 130, height: 84 });
const CARD = { width: 1180, height: 720, around: 60, texel: 10 },
  // The black of the vignette of the maquette, rgba(8, 8, 7, .55).
  SHADE = [8 / 255, 8 / 255, 7 / 255];

/**
 * The pixels of the light of a card (RGBA bytes, CARD_LIGHT): `channels` the take drawn at that size (channelsOf, its
 * `width` and `height`), three channels from 0 to 1. Each texel rounded with a noise of one level: no band.
 */
export function cardLightPixels(channels, { random = Math.random } = {}) {
  const { width, height } = CARD_LIGHT,
    lit = channels.map(channel => blurred(channel, width, 46 / CARD.texel, height)),
    out = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const at = y * width + x,
        // Where the texel is in the box (its middle), and how far from its middle on the ellipse of 75 %.
        bx = (x + 0.5) * CARD.texel - CARD.around,
        by = (y + 0.5) * CARD.texel - CARD.around,
        t = Math.hypot((bx - CARD.width / 2) / (CARD.width * 0.75), (by - CARD.height / 2) / (CARD.height * 0.75)),
        shade = 0.55 * soft((t - 0.55) / 0.45),
        colour = darkened(lit.map(channel => channel[at]));
      for (let k = 0; k < 3; k++) {
        const value = (colour[k] * (1 - shade) + SHADE[k] * shade) * 255 + (random() + random() - 1);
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
 * The take drawn at `width` × `height` (a square of `side` by default) as its light covers it (its middle, cropped), in
 * three channels from 0 to 1: from `picture` (anything a canvas draws, of this origin), else from its four `colors`
 * (its quarters, top left, top right, bottom left, bottom right); null when neither can be read (no light then).
 */
export function channelsOf({ picture = null, colors = null } = {}, options = {}) {
  const { doc = globalThis.document, side = LIGHT_SIDE, width: across = side, height: down = side } = options;
  const canvas = doc?.createElement?.('canvas'),
    context = canvas?.getContext?.('2d', { willReadFrequently: true });
  if (!context) return null;
  canvas.width = across;
  canvas.height = down;
  const width = picture?.naturalWidth || picture?.videoWidth || picture?.width || 0,
    height = picture?.naturalHeight || picture?.videoHeight || picture?.height || 0;
  try {
    if (picture && width > 0 && height > 0) {
      const scale = Math.max(across / width, down / height);
      context.imageSmoothingEnabled = true;
      context.imageSmoothingQuality = 'high';
      const [wide, high] = [width * scale, height * scale];
      context.drawImage(picture, (across - wide) / 2, (down - high) / 2, wide, high);
    } else {
      const four = Array.isArray(colors) ? colors.map(rgb) : [];
      if (four.length !== 4 || four.some(colour => !colour)) return null;
      // The four quarters, mixed from one corner to the other (bilinear).
      const data = context.createImageData(across, down);
      for (let y = 0; y < down; y++)
        for (let x = 0; x < across; x++) {
          const u = (x + 0.5) / across,
            v = (y + 0.5) / down;
          for (let k = 0; k < 3; k++) {
            const top = four[0][k] * (1 - u) + four[1][k] * u,
              bottom = four[2][k] * (1 - u) + four[3][k] * u;
            data.data[(y * across + x) * 4 + k] = Math.round((top * (1 - v) + bottom * v) * 255);
          }
          data.data[(y * across + x) * 4 + 3] = 255;
        }
      context.putImageData(data, 0, 0);
    }
    const { data } = context.getImageData(0, 0, across, down);
    return [0, 1, 2].map(offset => {
      const values = new Float32Array(across * down);
      for (let at = 0; at < values.length; at++) values[at] = data[at * 4 + offset] / 255;
      return values;
    });
  } catch {
    // A picture of another origin (refused to be read): no light.
    return null;
  }
}

/**
 * Draws the light of a take into `canvas`, of `width` × `height` texels (LIGHT_SIDE square by default; CARD_LIGHT for a
 * card of the window): pixels made by lightPixels or cardLightPixels; none, the canvas emptied (the ground of the
 * scene). Whether it drew.
 */
export function paintLight(canvas, pixels, width = LIGHT_SIDE, height = width) {
  const context = canvas?.getContext?.('2d');
  if (!context) return false;
  if (canvas.width !== width) canvas.width = width;
  if (canvas.height !== height) canvas.height = height;
  if (!pixels) {
    context.clearRect?.(0, 0, width, height);
    return false;
  }
  const data = context.createImageData(width, height);
  data.data.set(pixels);
  context.putImageData(data, 0, 0);
  return true;
}

/**
 * (0.6.915, « voir une prise », étape 5) The colour of a take in its panel (the maquette: « rgba(214,110,40,.55) » for a
 * copper picture, « rgba(176,178,182,.32) » for a grey one): the mean of its card light (cardLightPixels, RGBA),
 * brought up to a bright colour of the same hue, more opaque as it is more coloured.
 */
export function lightTint(pixels) {
  let red = 0,
    green = 0,
    blue = 0;
  const count = Math.floor((pixels?.length ?? 0) / 4);
  for (let at = 0; at < count * 4; at += 4) {
    red += pixels[at];
    green += pixels[at + 1];
    blue += pixels[at + 2];
  }
  const mean = count ? [red / count, green / count, blue / count] : [238, 232, 222],
    top = Math.max(1, ...mean),
    saturation = (top - Math.min(...mean)) / top,
    [r, g, b] = mean.map(value => Math.round(Math.min(255, (value * 220) / top)));
  return `rgba(${r}, ${g}, ${b}, ${(0.3 + 0.3 * saturation).toFixed(2)})`;
}
