/**
 * Picture formats and their resolutions: a short, clean list per format. Every size is a
 * multiple of 32 (the latent grid of the video models) and keeps its ratio within 1 %, except
 * MiniMax's own sizes (768 × 448, 1344 × 768), listed with 16:9 where they belong.
 */
const sizes = (...list) => list.map(([width, height]) => ({ width, height }));
const portrait = list => list.map(({ width, height }) => ({ width: height, height: width }));
const landscape = sizes([512, 288], [768, 448], [1024, 576], [1344, 768], [1600, 896], [1920, 1088]);
const classic = sizes([384, 288], [512, 384], [640, 480], [768, 576], [1024, 768], [1280, 960], [1536, 1152]);
const photo = sizes([384, 256], [576, 384], [768, 512], [960, 640], [1152, 768], [1344, 896], [1536, 1024]);

export const FORMATS = [
  { id: '16:9', label: '16:9 · Paysage', ratio: 16 / 9, sizes: landscape },
  { id: '9:16', label: '9:16 · Portrait', ratio: 9 / 16, sizes: portrait(landscape) },
  {
    id: '1:1',
    label: '1:1 · Carré',
    ratio: 1,
    sizes: sizes([384, 384], [512, 512], [768, 768], [1024, 1024], [1280, 1280], [1536, 1536]),
  },
  { id: '4:3', label: '4:3', ratio: 4 / 3, sizes: classic },
  { id: '3:4', label: '3:4', ratio: 3 / 4, sizes: portrait(classic) },
  { id: '3:2', label: '3:2', ratio: 3 / 2, sizes: photo },
  { id: '2:3', label: '2:3', ratio: 2 / 3, sizes: portrait(photo) },
  { id: '21:9', label: '21:9 · Cinéma', ratio: 21 / 9, sizes: sizes([672, 288], [896, 384], [1344, 576], [1792, 768]) },
];

/**
 * The sizes of a family of models that has lists of its own (0.6.92): Krea 2, a model of images,
 * whose pictures may be larger than the clips of the video models. Each of its lists leaves out the
 * two smallest sizes of the common one and goes two sizes further, by the step that list takes
 * (16:9: 1920 × 1088, then 2240 × 1248 and 2560 × 1440). On the card of 12 GB, Krea 2 was measured
 * up to 1536 × 1536 and 1920 × 1088 (17 November 2026); the two larger sizes were tried by the
 * user on 18 November 2026: 30 s then 53 s a picture.
 */
const further = {
  '16:9': sizes([2240, 1248], [2560, 1440]),
  '1:1': sizes([1792, 1792], [2048, 2048]),
  '4:3': sizes([1792, 1344], [2048, 1536]),
  '3:2': sizes([1728, 1152], [1920, 1280]),
  '21:9': sizes([2240, 960], [2688, 1152]),
};
const TURNED = { '9:16': '16:9', '3:4': '4:3', '2:3': '3:2' };
export const FAMILY_SIZES = {
  krea2: Object.fromEntries(
    FORMATS.map(format => [
      format.id,
      [...format.sizes.slice(2), ...(further[format.id] ?? portrait(further[TURNED[format.id]]))],
    ]),
  ),
};

const fits = (value, spec = {}) =>
  Number.isInteger(value) &&
  (spec.min === undefined || value >= spec.min) &&
  (spec.max === undefined || value <= spec.max) &&
  (!spec.multipleOf || value % spec.multipleOf === 0);

/** The format of a size (its ratio within 4 %), or null. */
export function formatOf(width, height) {
  if (!(width > 0 && height > 0)) return null;
  let best = null;
  for (const format of FORMATS) {
    const error = Math.abs(width / height / format.ratio - 1);
    if (error <= 0.04 && (!best || error < best.error)) best = { format, error };
  }
  return best?.format || null;
}

/**
 * The format of a size, and for a ratio none is close to (16:10, a panorama) the nearest of them
 * (0.6.92): the Studio shows the size a take was made at whatever its ratio. (0.6.261) Among `list` only when given
 * (the formats a model makes: « Animer » an image of 1280 × 800 with LTX 2.5).
 */
export function nearestFormat(width, height, list = null) {
  if (!(width > 0 && height > 0) || list?.length === 0) return null;
  const distance = format => Math.abs(Math.log(width / height / format.ratio));
  if (list) return list.reduce((best, item) => (distance(item) < distance(best) ? item : best));
  return formatOf(width, height) ?? FORMATS.reduce((best, item) => (distance(item) < distance(best) ? item : best));
}

/** Whether the model accepts a size (`width`, `height`: its limits). */
export function sizeFits(size, { width, height } = {}) {
  return fits(size?.width, width) && fits(size?.height, height);
}

/**
 * The sizes of a format the model accepts (`width`, `height`: its limits), from the lists of its
 * family when it has its own (`family`: its pipeline, « krea2 »).
 */
export function sizesFor(format, limits = {}, family = null) {
  const list = Object.hasOwn(FAMILY_SIZES, family ?? '') ? FAMILY_SIZES[family][format.id] : format.sizes;
  return (list ?? format.sizes).filter(size => sizeFits(size, limits));
}

/** The formats with at least one size the model accepts. */
export function formatsFor(limits, family = null) {
  return FORMATS.filter(format => sizesFor(format, limits, family).length);
}

/** In `list`, the size closest to `pixels` (on a ratio scale: 2× too big = 2× too small). */
export function nearestSize(list, pixels) {
  let best = null;
  for (const size of list) {
    const distance = Math.abs(Math.log((size.width * size.height) / pixels));
    if (!best || distance < best.distance) best = { size, distance };
  }
  return best?.size || null;
}

// ------------------------------------------------------------------ the named resolutions (0.6.518)
/**
 * (0.6.518, maquette « format et résolution » of 30/11, variant A) The resolution is chosen apart from the format, by
 * three named steps, the same words in the Studio and in the Bobine. A video's is the short side of its picture
 * (« 720p »: 1344 × 768 in 16:9, 768 × 768 square), as everyone reads it; an image's its number of points (« 1K »:
 * about 1024 × 1024 whatever its format), as the models of images are made. The exact size is always said beside.
 */
export const RESOLUTIONS = {
  video: [
    { id: '480p', lines: 480 },
    { id: '720p', lines: 720 },
    { id: '1080p', lines: 1080 },
  ],
  image: [
    { id: '1K', side: 1024 },
    { id: '1,5K', side: 1536 },
    { id: '2K', side: 2048 },
  ],
};
// How far a size of the list may be from a step and still be it: 8 % on the short side of a video (768 is 720p, 576 is
// not), a third on the points of an image (the list of Krea 2 in 4:3 has 2048 × 1536 for 2K, which was measured).
const NEAR_LINES = 0.08,
  NEAR_POINTS = 0.32;
// The grid the list is made on (formats.mjs: the latent grid of the video models), for a model that says none.
const LIST_GRID = 32;
const kindOf = media => (media === 'image' ? 'image' : 'video');
const shortSide = size => Math.min(size.width, size.height);
/** How far `size` is from the step `step` (0: on it), on a ratio scale. */
function stepDistance(step, size) {
  return step.lines
    ? Math.abs(Math.log(shortSide(size) / step.lines))
    : Math.abs(Math.log((size.width * size.height) / (step.side * step.side)));
}
const stepNear = (step, size) => stepDistance(step, size) <= (step.lines ? NEAR_LINES : NEAR_POINTS);
const gridOf = (spec = {}) => spec.multipleOf || LIST_GRID;
const onGrid = (size, limits = {}) =>
  size.width % gridOf(limits.width) === 0 && size.height % gridOf(limits.height) === 0;
const exact = (format, size) => Math.abs(size.width / size.height / format.ratio - 1) <= 0.01;
/** The list of a format, whole (not only what a model accepts): its family's when it has its own (Krea 2). */
const listOf = (format, family) =>
  (Object.hasOwn(FAMILY_SIZES, family ?? '') ? FAMILY_SIZES[family][format.id] : null) ?? format.sizes;
/**
 * In `list`, the size nearest to step `id` when one is near it, else null: the size of a step in a list that is all
 * there is (the sizes a bobine may have, lib/montages.mjs: nothing computed there).
 */
export function resolutionIn(id, list = [], media = 'video') {
  const step = RESOLUTIONS[kindOf(media)].find(item => item.id === id);
  let near = null;
  if (step)
    for (const size of list)
      if (stepNear(step, size) && (!near || stepDistance(step, size) < stepDistance(step, near))) near = size;
  return near ? { width: near.width, height: near.height } : null;
}
/**
 * A size computed for a step on the grid of a model (`limits`), its format right within 1 %: the nearest to the step,
 * or null when none is near it. 848 × 480 and 1280 × 720 for Wan 2.2 (a grid of 16), 1120 × 480 in 21:9.
 */
function computedSize(step, format, limits = {}) {
  const wide = format.ratio >= 1,
    across = gridOf(wide ? limits.height : limits.width),
    along = gridOf(wide ? limits.width : limits.height),
    stretch = wide ? format.ratio : 1 / format.ratio;
  let best = null;
  for (let short = across; short <= 4096; short += across) {
    const long = Math.round((short * stretch) / along) * along,
      size = wide ? { width: long, height: short } : { width: short, height: long };
    if (!long || !exact(format, size) || !stepNear(step, size)) continue;
    const distance = stepDistance(step, size);
    if (!best || distance < best.distance - 1e-9) best = { size, distance };
  }
  return best?.size ?? null;
}
/**
 * The size of step `id` in a format for a model (`limits`, its `family`, its `media`), whether it accepts it or not
 * (resolutionChoices says why not): the size of the list nearest to the step when one is near it, else one computed
 * on the grid of the model. (Question 7 of the maquette) A video model on a grid finer than the list's (Wan 2.2: 16)
 * takes its format exact, 848 × 480 and 1280 × 720, not 768 × 448 and 1344 × 768 (16:9 within 4 %: MiniMax's own
 * sizes, which the models on the grid of 32 keep). Null for a step the format cannot have.
 */
export function resolutionSize(id, format, { limits = {}, family = null, media = 'video' } = {}) {
  const step = RESOLUTIONS[kindOf(media)].find(item => item.id === id);
  if (!step || !format) return null;
  const near = resolutionIn(id, listOf(format, family), media),
    fine = kindOf(media) === 'video' && Math.min(gridOf(limits.width), gridOf(limits.height)) < LIST_GRID;
  if (near && onGrid(near, limits) && !(fine && !exact(format, near))) return near;
  return computedSize(step, format, limits) ?? near;
}
/**
 * Why a model does not make a size, in the user's words, or '' when it does: « Wan 2.2 fait au plus 1280 px de
 * côté. » (`limits`: its bounds; `name`: its name).
 */
export function sizeRefusal(size, limits = {}, name = 'Ce modèle') {
  for (const side of ['width', 'height']) {
    const spec = limits[side] ?? {},
      value = size?.[side];
    if (spec.max !== undefined && value > spec.max) return `${name} fait au plus ${spec.max} px de côté.`;
    if (spec.min !== undefined && value < spec.min) return `${name} fait au moins ${spec.min} px de côté.`;
  }
  for (const side of ['width', 'height']) {
    const grid = limits[side]?.multipleOf;
    if (grid && size?.[side] % grid !== 0) return `${name} fait des côtés multiples de ${grid} px.`;
  }
  return '';
}
/** The three steps of a kind in a format for a model: { id, width, height, off } (`off`: why it does not make it). */
export function resolutionChoices(format, { limits = {}, family = null, media = 'video', name = 'Ce modèle' } = {}) {
  return RESOLUTIONS[kindOf(media)].map(step => {
    const size = resolutionSize(step.id, format, { limits, family, media });
    if (!size) return { id: step.id, width: 0, height: 0, off: `Pas de taille ${step.id} en ${format?.id}.` };
    return { id: step.id, ...size, off: sizeRefusal(size, limits, name) };
  });
}
/** The step whose size for that model is exactly `size`, or null (a size of « ··· », of a take, of a proposal). */
export function resolutionOf(size, format, options = {}) {
  if (!size || !format) return null;
  const same = step => step.width === size.width && step.height === size.height;
  return resolutionChoices(format, options).find(same)?.id ?? null;
}
/** The step a size is near, whatever the model (a draft of 768 × 448: 480p), or null (288 × 512 is none). */
export function nearestResolution(size, media = 'video') {
  if (!(size?.width > 0 && size?.height > 0)) return null;
  let best = null;
  for (const step of RESOLUTIONS[kindOf(media)])
    if (stepNear(step, size) && (!best || stepDistance(step, size) < stepDistance(best, size))) best = step;
  return best?.id ?? null;
}
/**
 * (0.6.865, his word of 10/12: « La résolution doit être affichée de la même manière absolument partout ») A size as
 * Moodix says it everywhere, images and videos, Studio and Bobine: its pixels, « 1280 × 720 ». No more « 0,38K » nor
 * « 288p »: names nobody uses, and a K for the images, a p for the videos.
 */
export function sizeLabel(size) {
  return size?.width > 0 && size?.height > 0 ? `${size.width} × ${size.height}` : '';
}
// The names of video sizes everyone reads (the short side of the picture), said beside the pixels when a size is one.
const VIDEO_TAGS = [480, 576, 720, 1080, 1440, 2160];
/**
 * (0.6.865) The usual name of a video size beside its pixels, in the note of its line: « 720p » for 1280 × 720 and for
 * 1344 × 768 (its short side within 8 %), « 1080p » for 1920 × 1088; '' for an image, and for a size none is near
 * (512 × 288, 1600 × 896): its pixels alone say it.
 */
export function sizeTag(size, media = 'video') {
  if (kindOf(media) !== 'video' || !(size?.width > 0 && size?.height > 0)) return '';
  const short = shortSide(size);
  let best = null;
  for (const lines of VIDEO_TAGS) {
    const distance = Math.abs(Math.log(short / lines));
    if (distance <= NEAR_LINES && (!best || distance < best.distance)) best = { lines, distance };
  }
  return best ? best.lines + 'p' : '';
}
/**
 * Every size of a format for a model, as « ··· » lists them (smallest first): those of the list, the size of each step
 * in the place of the size of the list it comes from (848 × 480 for Wan 2.2 where 768 × 448 was), those it does not
 * make greyed with why (`off`), never left out. { width, height, step, off }.
 */
export function sizesShown(format, options = {}) {
  if (!format) return [];
  const { limits = {}, family = null, name = 'Ce modèle' } = options,
    steps = resolutionChoices(format, options).filter(step => step.width),
    list = listOf(format, family).map(size => ({ width: size.width, height: size.height, step: null })),
    kind = RESOLUTIONS[kindOf(options.media)];
  for (const step of steps) {
    const own = kind.find(item => item.id === step.id);
    let from = -1;
    list.forEach((size, at) => {
      if (stepNear(own, size) && (from < 0 || stepDistance(own, size) < stepDistance(own, list[from]))) from = at;
    });
    const item = { width: step.width, height: step.height, step: step.id };
    if (from >= 0 && !list[from].step) list[from] = item;
    else list.push(item);
  }
  const seen = new Set();
  return list
    .sort((a, b) => a.width * a.height - b.width * b.height)
    .filter(size => !seen.has(size.width + 'x' + size.height) && seen.add(size.width + 'x' + size.height))
    .map(size => ({ ...size, off: sizeRefusal(size, limits, name) }));
}
