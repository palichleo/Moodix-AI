/**
 * La salle (« Salle obscure », 0.6.0) : ce qui est derrière la page. Un fond très sombre, la lumière
 * de la dernière prise, des halos, le grain et un tramage (claude_design/maquettes,
 * direction-artistique.md). Ce module donne la texture de chaque grain et prépare la lumière d'une
 * prise ; les couleurs de chaque salle sont dans moodix.css (partie 4).
 *
 * Les dégradés sombres ne doivent pas sauter par bandes : la lumière est faite une fois par prise,
 * en deux images opaques de 128 px (un voile en multiply, une lumière en screen), agrandies sans
 * flou en direct ; un tramage de bruit bleu passe sur tout l'écran.
 *
 * Le fond (la « lumière ») a quatre formes, dessinées par vivant/fond.css : l'essence (vivant/essence.mjs), l'anodisée,
 * l'irisée et la dernière prise. Dans le Studio et devant une prise, c'est toujours la dernière prise montrée.
 */

export const ROOMS = ['salle', 'ecran', 'nuit', 'velours', 'tirage', 'lavande'];
/** Le fond : l'essence (par défaut), l'anodisée, l'irisée, ou la lumière de la dernière prise (vivant/fond.css). */
export const LIGHTINGS = ['essence', 'anodisee', 'irisee', 'prise'];
/** Les sources de la lumière de la dernière prise. */
export const LIGHTS = ['plusieurs', 'une', 'discret'];
/**
 * (0.6.591) Le grain : Oui (Poudre) ou Non, dans cet ordre (décision du 2/12 : « on ne garde que Poudre »). Un
 * réglage enregistré avant avec Fin, Film ou Gros devient Poudre (roomSettings).
 */
export const GRAINS = ['poudre', 'aucun'];
const OLD_GRAINS = ['fin', 'film', 'gros'];
export const FILTERS = ['diffusion', 'lumiere', 'centre'];
/** Le réglage de l'application et de toutes les maquettes. */
export const DEFAULTS = Object.freeze({
  room: 'salle',
  lighting: 'essence',
  light: 'plusieurs',
  grain: 'poudre',
  dose: 70,
  motion: '24',
  filters: Object.freeze(['diffusion', 'lumiere']),
});
/**
 * Un réglage enregistré avant l'essence ne dit pas si « Dernière prise » et 40 % avaient été choisis, ou s'ils étaient
 * seulement ceux de départ : ils prennent les nouveaux. Tout autre choix est gardé. (Le serveur fait de même :
 * preferences.rs.)
 */
const FOND = 2;
const ANCIENS = { lighting: 'prise', dose: 40 };
// Le bruit fractal du grain : fréquence × octaves.
const NOISE = { poudre: [1.25, 1] };
// La force de la lumière de la prise et le vignettage, selon l'éclairage.
const STRENGTH = { plusieurs: [1, 0.55], une: [0.7, 0.32], discret: [0.4, 0.18] };

/** Un réglage complet et valide, à partir de ce qui a été enregistré (le reste par défaut). */
export function roomSettings(saved = {}) {
  const pick = (value, list, fallback) => (list.includes(value) ? value : fallback);
  const avant = !(Number(saved.fond) >= FOND);
  if (avant) for (const [name, value] of Object.entries(ANCIENS)) if (saved[name] === value) saved = { ...saved, [name]: undefined };
  const dose = Number(saved.dose);
  return {
    room: pick(saved.room, ROOMS, DEFAULTS.room),
    lighting: pick(saved.lighting, LIGHTINGS, DEFAULTS.lighting),
    light: pick(saved.light, LIGHTS, DEFAULTS.light),
    grain: OLD_GRAINS.includes(saved.grain) ? 'poudre' : pick(saved.grain, GRAINS, DEFAULTS.grain),
    dose: Number.isFinite(dose) ? Math.min(100, Math.max(0, Math.round(dose / 5) * 5)) : DEFAULTS.dose,
    motion: saved.motion === 'fige' ? 'fige' : '24',
    filters: Array.isArray(saved.filters) ? FILTERS.filter(name => saved.filters.includes(name)) : [...DEFAULTS.filters],
    fond: FOND,
  };
}

/**
 * La tuile d'un grain (256 px, répétable), en CSS. Avec le filtre Lumière, un bruit gris posé en
 * overlay ; sans, des points clairs. La Diffusion est cuite dans la tuile (un flou de 0,6 px fait
 * une fois), jamais un flou en direct sur le calque.
 */
export function grainImage(grain, filters = DEFAULTS.filters) {
  const [frequency, octaves] = NOISE[grain] ?? NOISE.poudre;
  const tone = filters.includes('lumiere')
    ? "<feColorMatrix type='saturate' values='0'/><feComponentTransfer><feFuncA type='table' tableValues='1 1'/></feComponentTransfer>"
    : "<feColorMatrix type='matrix' values='0 0 0 0 1 0 0 0 0 1 0 0 0 0 1 2.4 0 0 0 -1.45'/>";
  const soft = filters.includes('diffusion') ? "<feGaussianBlur stdDeviation='0.6'/>" : '';
  const svg =
    "<svg xmlns='http://www.w3.org/2000/svg' width='256' height='256'>" +
    "<filter id='g' x='0' y='0' width='100%' height='100%' color-interpolation-filters='sRGB'>" +
    `<feTurbulence type='fractalNoise' baseFrequency='${frequency}' numOctaves='${octaves}' stitchTiles='stitch'/>` +
    tone +
    soft +
    "</filter><rect width='256' height='256' filter='url(#g)'/></svg>";
  return `url("data:image/svg+xml,${encodeURIComponent(svg)}")`;
}

/** Ce que le CSS de la salle lit d'un réglage : attributs de la racine et variables. */
export function roomStyle(settings) {
  const value = roomSettings(settings),
    lumiere = value.filters.includes('lumiere'),
    // Les sources sont celles de la dernière prise : avec un autre fond, la vignette est celle de plusieurs.
    [strength, vignette] = STRENGTH[value.lighting === 'prise' ? value.light : 'plusieurs'];
  return {
    data: {
      room: value.room,
      lighting: value.lighting,
      light: value.light,
      grain: value.grain,
      motion: value.motion,
      filters: value.filters.join(' '),
    },
    variables: {
      '--grain-image': value.grain === 'aucun' ? 'none' : grainImage(value.grain, value.filters),
      // Opacité = base × dose : 0,5 pour le bruit gris en overlay, 0,15 pour les points clairs.
      '--grain-opacity': String(((lumiere ? 0.5 : 0.15) * value.dose) / 100),
      '--grain-blend': lumiere ? 'overlay' : 'normal',
      '--light-strength': String(strength),
      '--vignette': String(vignette),
    },
  };
}

/** Pose un réglage sur la page (en direct : rien d'autre à recalculer). */
export function applyRoom(settings, root = document.documentElement) {
  const { data, variables } = roomStyle(settings);
  Object.assign(root.dataset, data);
  for (const [name, value] of Object.entries(variables)) root.style.setProperty(name, value);
}

// --------------------------------------------------------------- la lumière de la dernière prise

const SIDE = 128;
// La lumière à l'écran d'une prise de 1 280 px floutée de 110 px : 11 px sur 128.
const SIGMA = 11;
const SATURATION = 1.35;
// Sa force la plus grande (au centre, éclairage « plusieurs sources ») : une lueur, pas une image.
const FORCE = 0.24;

function blurred(channel) {
  const radius = Math.ceil(SIGMA * 3),
    weights = new Float32Array(radius * 2 + 1);
  let total = 0;
  for (let k = -radius; k <= radius; k++) total += weights[k + radius] = Math.exp(-(k * k) / (2 * SIGMA * SIGMA));
  for (let k = 0; k < weights.length; k++) weights[k] /= total;
  const pass = (source, horizontal) => {
    const out = new Float32Array(SIDE * SIDE);
    for (let y = 0; y < SIDE; y++)
      for (let x = 0; x < SIDE; x++) {
        let sum = 0;
        for (let k = -radius; k <= radius; k++) {
          const sx = horizontal ? Math.min(SIDE - 1, Math.max(0, x + k)) : x,
            sy = horizontal ? y : Math.min(SIDE - 1, Math.max(0, y + k));
          sum += source[sy * SIDE + sx] * weights[k + radius];
        }
        out[y * SIDE + x] = sum;
      }
    return out;
  };
  return pass(pass(channel, true), false);
}

/**
 * Les deux images de la lumière d'une prise (elle est chargée, de la même origine) : réduite,
 * floutée en calcul flottant, saturée, sous un disque doux. `veil` (blanc = rien) se pose en
 * multiply, `glow` (noir = rien) en screen : ensemble, la prise se fond dans le fond sans bord.
 */
export function lightImages(image, doc = document) {
  const canvas = doc.createElement('canvas');
  canvas.width = canvas.height = SIDE;
  const context = canvas.getContext('2d', { willReadFrequently: true }),
    width = image.naturalWidth || image.videoWidth || SIDE,
    height = image.naturalHeight || image.videoHeight || SIDE,
    scale = Math.max(SIDE / width, SIDE / height);
  context.drawImage(image, (SIDE - width * scale) / 2, (SIDE - height * scale) / 2, width * scale, height * scale);
  const { data } = context.getImageData(0, 0, SIDE, SIDE),
    channels = [0, 1, 2].map(offset => {
      const values = new Float32Array(SIDE * SIDE);
      for (let index = 0; index < values.length; index++) values[index] = data[index * 4 + offset] / 255;
      return blurred(values);
    });
  const veil = context.createImageData(SIDE, SIDE),
    glow = context.createImageData(SIDE, SIDE);
  for (let y = 0; y < SIDE; y++)
    for (let x = 0; x < SIDE; x++) {
      const index = y * SIDE + x,
        distance = Math.hypot((x + 0.5) / SIDE - 0.5, (y + 0.5) / SIDE - 0.5) / 0.5,
        // Un disque doux (courbe en cosinus) : rien au bord, l'image agrandie n'a pas de bord.
        alpha = (distance >= 1 ? 0 : 0.5 * (1 + Math.cos(Math.PI * distance))) * FORCE,
        [r, g, b] = channels.map(channel => channel[index]),
        luma = 0.2126 * r + 0.7152 * g + 0.0722 * b,
        tint = [r, g, b].map(value => Math.min(1, Math.max(0, luma + (value - luma) * SATURATION)));
      const shade = Math.round(255 * (1 - alpha));
      veil.data.set([shade, shade, shade, 255], index * 4);
      glow.data.set([...tint.map(value => Math.round(255 * value * alpha)), 255], index * 4);
    }
  const draw = pixels => {
    context.putImageData(pixels, 0, 0);
    return canvas.toDataURL('image/png');
  };
  return { veil: draw(veil), glow: draw(glow) };
}

const LIGHT = 'moodix.lumiere';
// The light of the newest take shown (its id), and its images; (0.6.912) the take the window of a take shows, whose
// light is in the place of that one while it is open (`held`: its key).
let shown = null,
  newestLight = null,
  held = null;
/**
 * (0.6.912) The two pairs of images of the light (index.html): the one in front, and the one the next light comes in by,
 * in a fade of 0.5 s (moodix.css), once its images are decoded. Without a fade, the light at once in the one in front.
 */
let front = 0;
function pairsOf(root) {
  const veils = [...(root.querySelectorAll?.('.room-veil') ?? [])],
    glows = [...(root.querySelectorAll?.('.room-glow') ?? [])];
  return veils.map((veil, at) => ({ veil, glow: glows[at] })).filter(pair => pair.glow);
}
function put(pair, light) {
  // No light: no address at all. An empty one is a load that fails, at each opening of the page.
  for (const [image, address] of [
    [pair.veil, light?.veil],
    [pair.glow, light?.glow],
  ]) {
    if (address) image.src = address;
    else image.removeAttribute('src');
  }
  pair.veil.hidden = pair.glow.hidden = !light;
}
const lit = (pair, on) => {
  for (const image of [pair.veil, pair.glow]) image.classList?.toggle('is-off', !on);
};
function show(light, root, { fade = false } = {}) {
  const pairs = pairsOf(root);
  if (!pairs.length) return;
  if (!fade || pairs.length < 2) {
    put(pairs[front], light);
    lit(pairs[front], true);
    for (const [at, pair] of pairs.entries()) if (at !== front) lit(pair, false);
    return;
  }
  const going = pairs[front];
  front = (front + 1) % pairs.length;
  const coming = pairs[front];
  put(coming, light);
  void Promise.all([coming.veil, coming.glow].map(image => image.decode?.()?.catch?.(() => {}))).then(() => {
    // (Another light came meanwhile: that one fades in.)
    if (pairsOf(root)[front]?.veil !== coming.veil) return;
    lit(coming, true);
    lit(going, false);
  });
}

/**
 * La lumière de la dernière prise (image, ou vidéo par sa vignette), faite une seule fois par
 * prise et gardée dans le navigateur ; rien quand il n'y a pas encore de prise. Rend l'identifiant
 * de la prise la plus récente, quelle qu'elle soit (un son aussi) : null s'il n'y en a pas,
 * undefined si la Pellicule n'a pas répondu.
 */
export async function refreshLight(api, { root = document, storage = globalThis.localStorage } = {}) {
  let runs;
  try {
    runs = (await (await api('library?images=0')).json()).runs ?? [];
  } catch {
    return undefined;
  }
  const newest = runs[0]?.id ?? null;
  let output, lightId;
  for (const run of runs) {
    if (run.mediaType === 'audio') continue;
    const index = run.outputs?.findIndex(item => !item.gone && !item.removed && (item.thumbUrl || (run.mediaType !== 'video' && item.originalUrl)));
    if (!(index >= 0)) continue;
    output = run.outputs[index];
    lightId = index ? run.id + '/' + index : run.id;
    break;
  }
  if (!output) {
    shown = newestLight = null;
    if (!held) show(null, root);
    return newest;
  }
  if (shown === lightId) return newest;
  let kept = null;
  try {
    kept = JSON.parse(storage?.getItem(LIGHT) || 'null');
  } catch {
    // Illisible : refaite.
  }
  if (kept?.id !== lightId) {
    const image = new Image();
    image.decoding = 'async';
    image.src = output.thumbUrl || output.originalUrl;
    try {
      await image.decode();
    } catch {
      return newest;
    }
    kept = { id: lightId, ...lightImages(image) };
    try {
      storage?.setItem(LIGHT, JSON.stringify(kept));
    } catch {
      // Plein : refaite au prochain lancement.
    }
  }
  shown = lightId;
  newestLight = kept;
  if (!held) show(kept, root);
  return newest;
}

/**
 * (0.6.912, « voir une prise ») The light of the room follows the take the window of a take shows, in a fade of 0.5 s:
 * `key` the take, `picture` a picture of it (its thumbnail, decoded, of this origin) to make its light from the first
 * time (made once, kept while the page is open), null for a take without one (a sound: no light). `key` null: the
 * window closed, the light of the newest take comes back.
 */
const takeLights = new Map();
export function showTakeLight(key, picture = null, { root = globalThis.document } = {}) {
  if (!root) return;
  if (!key) {
    if (!held) return;
    held = null;
    return void show(newestLight, root, { fade: true });
  }
  if (held === key && (!picture || takeLights.has(key))) return;
  held = key;
  show(prepareTakeLight(key, picture, root.ownerDocument ?? root), root, { fade: true });
}
/** The light of a take made ahead, while nothing moves (the takes beside the one shown); null without a picture. */
export function prepareTakeLight(key, picture, doc = globalThis.document) {
  if (takeLights.has(key)) return takeLights.get(key);
  if (!picture || !doc?.createElement) return null;
  let light = null;
  try {
    light = lightImages(picture, doc);
  } catch {
    // A picture that cannot be read: no light for it.
  }
  if (!light) return null;
  takeLights.set(key, light);
  if (takeLights.size > 24) takeLights.delete(takeLights.keys().next().value);
  return light;
}

// La tuile du favicon (logo/favicon-16.svg) : le croissant seul sur sa tuile sombre.
const TILE =
  "<rect width='16' height='16' rx='3.5' fill='#141318'/>" +
  "<path d='M2.85 5.56A5.7 5.7 0 1 0 13.15 5.56A5.15 5.15 0 0 1 2.85 5.56Z' fill='#EEE8DE'/>";

/**
 * Une prise prête pendant que la page est cachée (logo.md) : un voyant de la couleur d'accent dans le
 * coin de l'icône de l'onglet, à la place des icônes de la page, qui reviennent quand elle est revue.
 */
export function showTakeReady(doc = document) {
  const head = doc.head,
    links = [...head.querySelectorAll('link[rel~="icon"]')];
  if (!links.length || head.querySelector('link[data-take-ready]')) return;
  const accent =
    doc.defaultView?.getComputedStyle(doc.documentElement).getPropertyValue('--accent').trim() || '#ece6dd';
  const ready = doc.createElement('link');
  ready.rel = 'icon';
  ready.type = 'image/svg+xml';
  ready.dataset.takeReady = '';
  ready.href =
    'data:image/svg+xml,' +
    encodeURIComponent(
      "<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16'>" +
        TILE +
        `<circle cx='12.7' cy='3.3' r='2.8' fill='${accent}' stroke='#141318' stroke-width='1'/></svg>`,
    );
  for (const link of links) link.remove();
  head.append(ready);
  const back = () => {
    if (doc.hidden) return;
    doc.removeEventListener('visibilitychange', back);
    ready.remove();
    head.append(...links);
  };
  doc.addEventListener('visibilitychange', back);
}
