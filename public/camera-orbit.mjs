/**
 * « Changer la caméra » d'une vidéo déjà faite (0.6.240, maquette du 22/11, claude_design/maquettes-camera) : the
 * camera placed by hand around the scene of a clip, then the clip filmed again from there by a model made for it
 * (verb `refilm_video`).
 *
 * A pose is `{ azimuth, elevation, distance }`: degrees to the right of the camera of the clip, degrees above it,
 * and how far it stands as a multiple of where that camera stood (1: as far). Either one pose held for the whole
 * clip (« Fixe »), or two, the camera going from the first to the second over its length (« Du début à la fin »).
 *
 * What a model holds is said by the server with its tool (`refilm`): how far its bars go, the zone it is sure of
 * (`zones.safe`) and the one it may do (`zones.maybe`), each an ellipse over the azimuth and the elevation (45° to
 * the side and 30° above at once are not both held); beyond them, what it never learnt, which is not made. Nor is
 * a camera too near the one of the clip (`near`): there such a model behaves badly. The angle chosen is a target:
 * such models often turn less than asked.
 *
 * (0.6.250) The size the clip is filmed again at is chosen too: one of its format up to its own. A large size
 * is never refused: it is longer, and the Studio says so, with the time THIS computer took for its own changes
 * of camera (`made`, kept by the application) or, when it never made one, how many times longer than the size
 * advised. No time measured on another computer is said.
 *
 * Nothing here needs the page: the plateau (public/camera/) draws with what these functions say.
 */
import { nearestFormat, sizesFor } from './formats.mjs';

// What the tool is drawn with when the server says nothing of a bound (what its author gives for
// CrossView-Warp; the server's own replace them).
export const ORBIT_BOUNDS = {
  azimuth: { min: -90, max: 90 },
  elevation: { min: -35, max: 45 },
  distance: { min: 0.5, max: 2 },
  // Each zone an ellipse: how far to the side with the camera level, how far above and below facing the clip.
  zones: { safe: { azimuth: 45, up: 30, down: 20 }, maybe: { azimuth: 90, up: 45, down: 35 } },
  // Degrees from the camera of the clip under which nothing is made.
  near: 5,
  // (0.6.250) The pixels of the size advised while this computer has made no change of camera yet (the class of
  // 1024 × 576), and the seconds of work for a second of video beyond which the Studio warns.
  advised: 589824,
  patience: 60,
  // What this computer took for its own changes of camera, `[{ pixels, frames, seconds }]`.
  made: [],
};
/** The bounds of a tool, each one the server's when it gives it whole, the one above otherwise. */
export function orbitBounds(refilm) {
  const real = value => typeof value === 'number' && Number.isFinite(value),
    axis = key => {
      const own = refilm?.[key];
      return own && real(own.min) && real(own.max) && own.min < own.max ? { min: own.min, max: own.max } : { ...ORBIT_BOUNDS[key] };
    },
    // The distance may be one value alone: the model does not hold it, and says why (`unavailable`).
    far = refilm?.distance,
    distance =
      far && real(far.min) && real(far.max) && far.min > 0 && far.min <= far.max
        ? { min: far.min, max: far.max, ...(typeof far.unavailable === 'string' && far.unavailable ? { unavailable: far.unavailable } : {}) }
        : { ...ORBIT_BOUNDS.distance },
    zone = key => {
      const own = refilm?.zones?.[key];
      return own && [own.azimuth, own.up, own.down].every(value => real(value) && value > 0)
        ? { azimuth: own.azimuth, up: own.up, down: own.down }
        : { ...ORBIT_BOUNDS.zones[key] };
    },
    made = (Array.isArray(refilm?.made) ? refilm.made : [])
      .filter(row => [row?.pixels, row?.frames, row?.seconds].every(value => real(value) && value > 0))
      .map(({ pixels, frames, seconds }) => ({ pixels, frames, seconds }));
  return {
    azimuth: axis('azimuth'),
    elevation: axis('elevation'),
    distance,
    zones: { safe: zone('safe'), maybe: zone('maybe') },
    near: real(refilm?.near) && refilm.near >= 0 ? refilm.near : ORBIT_BOUNDS.near,
    advised: real(refilm?.advised) && refilm.advised > 0 ? refilm.advised : ORBIT_BOUNDS.advised,
    patience: real(refilm?.patience) && refilm.patience > 0 ? refilm.patience : ORBIT_BOUNDS.patience,
    made,
  };
}

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const number = (value, otherwise) => (Number.isFinite(Number(value)) && value !== null && value !== '' ? Number(value) : otherwise);
/** A pose within the bounds of the tool, whatever it is given: the camera of the clip for what is missing. */
export function orbitPose(value, bounds = ORBIT_BOUNDS) {
  return {
    azimuth: clamp(Math.round(number(value?.azimuth, 0)), bounds.azimuth.min, bounds.azimuth.max),
    elevation: clamp(Math.round(number(value?.elevation, 0)), bounds.elevation.min, bounds.elevation.max),
    distance: clamp(Math.round(number(value?.distance, 1) * 100) / 100, bounds.distance.min, bounds.distance.max),
  };
}
/** What « Changer la caméra » starts from: one pose held, a little to the right and above. */
export const orbitFresh = (bounds = ORBIT_BOUNDS) => ({
  mode: 'fixed',
  active: 'end',
  fixed: orbitPose({ azimuth: 30, elevation: 10, distance: 1 }, bounds),
  start: orbitPose({ azimuth: 0, elevation: 0, distance: 1 }, bounds),
  end: orbitPose({ azimuth: 30, elevation: 10, distance: 1 }, bounds),
});
/** The draft of the tool as it is kept, whatever it is given (a draft of before, a take looked at). */
export function orbitDraft(value, bounds = ORBIT_BOUNDS) {
  const fresh = orbitFresh(bounds);
  if (!value || typeof value !== 'object') return fresh;
  return {
    mode: value.mode === 'move' ? 'move' : 'fixed',
    active: value.active === 'start' ? 'start' : 'end',
    fixed: orbitPose(value.fixed ?? fresh.fixed, bounds),
    start: orbitPose(value.start ?? fresh.start, bounds),
    end: orbitPose(value.end ?? fresh.end, bounds),
  };
}
/** The poses the clip will be filmed with: one held, or the start then the end. */
export const orbitPoses = draft => (draft.mode === 'fixed' ? [draft.fixed] : [draft.start, draft.end]);

/** « safe », « maybe » or « out »: where a pose stands in what the model holds (an ellipse for each zone). */
export function orbitZone(pose, bounds = ORBIT_BOUNDS) {
  const within = zone => (pose.azimuth / zone.azimuth) ** 2 + (pose.elevation / (pose.elevation >= 0 ? zone.up : zone.down)) ** 2 <= 1;
  return within(bounds.zones.safe) ? 'safe' : within(bounds.zones.maybe) ? 'maybe' : 'out';
}
/**
 * What a draft comes to: « out » when one of its poses is, « near » when the camera hardly leaves the one of the
 * clip (the pose held; both ends of a camera that moves: starting from the clip's own is its ordinary case),
 * else the least sure of its poses. « out » and « near » are not made (orbitRefusal).
 */
export function orbitWorst(draft, bounds = ORBIT_BOUNDS) {
  const poses = orbitPoses(draft),
    zones = poses.map(pose => orbitZone(pose, bounds));
  if (zones.includes('out')) return 'out';
  if (!poses.some(pose => Math.hypot(pose.azimuth, pose.elevation) >= bounds.near)) return 'near';
  return zones.includes('maybe') ? 'maybe' : 'safe';
}
// What the plateau says of each, under what the camera sees.
export const ORBIT_WARNS = {
  safe: '',
  maybe: 'Angle possible, moins sûr : le modèle tourne souvent moins que demandé.',
  out: 'Hors de ce que le modèle sait faire : il n’a pas appris cet angle.',
  near: 'Trop près de la caméra de la vidéo : à si peu d’écart, le modèle se comporte mal.',
};
/** Why the camera of a draft is not made, '' when it is. */
export function orbitRefusal(draft, bounds = ORBIT_BOUNDS) {
  const zone = orbitWorst(draft, bounds);
  return zone === 'out' || zone === 'near' ? ORBIT_WARNS[zone] : '';
}

const degrees = value => Math.round(value) + '°';
/** A pose in words: « 35° · 23° ». */
export const poseText = pose => `${degrees(pose.azimuth)} · ${degrees(pose.elevation)}`;
/** The camera of a draft as the sheet of a take names it: « fixe, 30° · 10° », « 0° · 0° → 30° · 10° ». */
export const orbitLabel = draft => (draft.mode === 'fixed' ? 'fixe, ' + poseText(draft.fixed) : poseText(draft.start) + ' → ' + poseText(draft.end));

/** What the verb is sent: the pose held, or the one of the end with the one of the start. */
export function orbitArgs(draft) {
  const pose = ({ azimuth, elevation, distance }) => ({ azimuth, elevation, distance });
  return draft.mode === 'fixed' ? { camera: pose(draft.fixed) } : { camera: pose(draft.end), camera_start: pose(draft.start) };
}
/** The draft a take was made with, from its sheet (`parameters.refilm`); null when it keeps none. */
export function orbitOf(parameters, bounds = ORBIT_BOUNDS) {
  const made = parameters?.refilm;
  if (!made?.camera || typeof made.camera !== 'object') return null;
  const end = orbitPose(made.camera, bounds);
  return made.camera_start && typeof made.camera_start === 'object'
    ? { mode: 'move', active: 'end', fixed: end, start: orbitPose(made.camera_start, bounds), end }
    : { mode: 'fixed', active: 'end', fixed: end, start: orbitPose(null, bounds), end };
}

// (0.6.250) The size a clip is filmed again at. The model films at 24 frames a second.
const REFILM_FPS = 24;
const pixelsOf = size => size.width * size.height;
/**
 * The sizes a clip may be filmed again at, the smallest first: those of its format up to its own (public/formats.mjs,
 * within a tenth of its ratio: the clip covers the frame and is cut in its middle), then its own, cut down to
 * multiples of 32 (a size of the list almost as large as its own is left out: two notches for one size). None for
 * a clip too small or of an unknown size.
 */
export function refilmSizes(clip) {
  const width = Math.floor(Number(clip?.width) / 32) * 32,
    height = Math.floor(Number(clip?.height) / 32) * 32;
  if (!(Math.min(width, height) >= 64)) return [];
  const own = { width, height },
    format = nearestFormat(width, height),
    near = size => Math.abs(Math.log(size.width / size.height / (width / height))) <= Math.log(1.1);
  // (Of that shape and with fewer pictures to make, a size of the list is never wider nor taller than the clip.)
  return [...(format ? sizesFor(format) : []).filter(size => pixelsOf(size) <= 0.85 * pixelsOf(own) && near(size)), own];
}
/** The frames a clip of that many seconds is filmed again in. */
const framesOf = seconds => Math.max(1, Math.round(Number(seconds) * REFILM_FPS));
/**
 * How long this computer would take to film a clip again at a size: `{ seconds, exact }`, from the nearest of
 * its own changes of camera (that size first, then the nearest in pictures to make), its time brought to what is
 * asked in proportion to the pictures (their size by their number), as the application foresees any creation.
 * null when it never made one, or when the clip does not say its length: nothing to say.
 */
export function refilmTime(size, seconds, bounds = ORBIT_BOUNDS) {
  if (!bounds.made.length || !(Number(seconds) > 0)) return null;
  const pixels = pixelsOf(size),
    frames = framesOf(seconds),
    asked = pixels * frames,
    rank = row => [row.pixels === pixels ? 0 : 1, Math.abs(row.pixels * row.frames - asked)],
    best = bounds.made.reduce((kept, row) => (rank(row)[0] - rank(kept)[0] || rank(row)[1] - rank(kept)[1]) < 0 ? row : kept);
  return { seconds: (best.seconds * asked) / (best.pixels * best.frames), exact: best.pixels === pixels && best.frames === frames };
}
/**
 * The size the bar starts on: the largest this computer films again within its patience (so many seconds of work
 * for a second of video); when it never made a change of camera, the largest within the size advised. The
 * smallest when none is.
 */
export function refilmStart(sizes, seconds, bounds = ORBIT_BOUNDS) {
  const known = sizes.some(size => refilmTime(size, seconds, bounds)),
    fine = size => (known ? refilmTime(size, seconds, bounds).seconds <= bounds.patience * seconds : pixelsOf(size) <= bounds.advised);
  return sizes.filter(fine).at(-1) ?? sizes[0] ?? null;
}
/** A time as a sentence says it: « 45 s », « 3 min 40 », « 11 min ». */
export function workSaid(seconds) {
  if (seconds < 57.5) return Math.max(5, Math.round(seconds / 5) * 5) + ' s';
  if (seconds < 295) {
    const rounded = Math.round(seconds / 10) * 10;
    return Math.floor(rounded / 60) + ' min' + (rounded % 60 ? ' ' + String(rounded % 60).padStart(2, '0') : '');
  }
  return Math.round(seconds / 60) + ' min';
}
/**
 * What is said under the bar of the size: `{ text, warn }`. With what this computer made: how long it would take,
 * as a warning beyond its patience. Without: nothing up to the size the bar starts on, and above it how many
 * times longer (in proportion to the pictures), as a warning. Never a refusal: a large size is made all the same.
 */
export function refilmSaid(size, sizes, seconds, bounds = ORBIT_BOUNDS) {
  const time = refilmTime(size, seconds, bounds);
  if (time) {
    const warn = time.seconds > bounds.patience * seconds,
      said = `environ ${workSaid(time.seconds)} sur cet ordinateur.`;
    return { text: warn ? 'Long à cette taille : ' + said : said.replace(/^./, first => first.toUpperCase()), warn };
  }
  const start = refilmStart(sizes, seconds, bounds),
    times = start ? Math.round((pixelsOf(size) / pixelsOf(start)) * 2) / 2 : 1;
  if (times < 1.5) return { text: '', warn: false };
  return { text: `Plus long à cette taille : environ ${String(times).replace('.', ',')} fois le temps de ${start.width} × ${start.height}.`, warn: true };
}
