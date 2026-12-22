/**
 * The camera of a video (0.6.211; LOTS.md, lot 14; captures 95 and 107): a closed list of movements, a speed,
 * and the fixed English sentence the application writes at the end of the prompt for each choice. Nothing of
 * the engine changes: the models read it as they read any prompt (study of 21/11, « caméra et technologies »,
 * § 2.4.1 and 4.1). No measure says yet how well each model follows each movement: a simple one alone is
 * usually followed, an orbit less so.
 *
 * One table for the page and the server (lib/tool-runtime.mjs imports it): the Studio shows the sentence that
 * will be added, the server adds that very one, the page of a take names the choice.
 */

// The models that take it, by family (runner/families), and the verb: a new video. (A continuation, a character
// put in a video and the Bobine come with lot 15.)
// (0.6.221) MiniMax H3 too, asked on 22/11: it is a sentence of the prompt, which any model that reads one
// takes. No movement was tried with it on the card: nothing says yet which ones it follows.
// (0.6.423) pi H3 too: it is MiniMax's own model, computed with a step adapter.
// (Not SCAIL-2: it follows the video it is given. Not Wan 2.2 Fun Camera: its own adapter reads the camera.)
export const CAMERA_FAMILIES = ['ltx25', 'wan22', 'minimax_h3', 'pi_h3'];
export const CAMERA_VERBS = ['create_video'];
/** Whether a model of that family takes the camera for that verb. */
export const takesCamera = (family, verb) => CAMERA_FAMILIES.includes(family) && CAMERA_VERBS.includes(verb);

// Each movement: its name on screen, its English words after « The camera [slowly] », or a sentence of its own
// (`whole`) for what has no speed: a fixed shot, a camera held in the hand, one that follows its subject.
// `she`: its French name is feminine (« Grue montante, lente »).
// (0.6.212) `off`: what the words alone do not hold, said by the user on the real videos of 22/11 (LTX 2.5,
// from an image, « Normale »): for « Orbite gauche » the camera stayed still while the subject turned round, for
// « Grue montante » it ended looking down on him. Those movements and their mirrors stay in the list, greyed,
// with why (cameraOff): no take is made with them until a model made for the camera takes them. A take made
// with one before keeps its name and its sentence (cameraMade).
const ORBIT_FAILS = 'Pas fiable par les mots seuls : à l’essai, la caméra est restée fixe.';
const CRANE_FAILS = 'Pas fiable par les mots seuls : à l’essai, la caméra a fini en plongée.';
export const CAMERA_MOVES = [
  { id: 'static', name: 'Fixe', whole: 'The camera stays perfectly still, a locked-off static shot.' },
  { id: 'dolly_in', name: 'Travelling avant', words: 'dollies in' },
  { id: 'dolly_out', name: 'Travelling arrière', words: 'dollies out' },
  { id: 'truck_left', name: 'Travelling latéral gauche', words: 'trucks to the left' },
  { id: 'truck_right', name: 'Travelling latéral droit', words: 'trucks to the right' },
  { id: 'pan_left', name: 'Panoramique gauche', words: 'pans to the left' },
  { id: 'pan_right', name: 'Panoramique droit', words: 'pans to the right' },
  { id: 'tilt_up', name: 'Panoramique vers le haut', words: 'tilts up' },
  { id: 'tilt_down', name: 'Panoramique vers le bas', words: 'tilts down' },
  { id: 'crane_up', name: 'Grue montante', words: 'cranes up', she: true, off: CRANE_FAILS },
  { id: 'crane_down', name: 'Grue descendante', words: 'cranes down', she: true, off: CRANE_FAILS },
  { id: 'zoom_in', name: 'Zoom avant', words: 'zooms in' },
  { id: 'zoom_out', name: 'Zoom arrière', words: 'zooms out' },
  { id: 'orbit_left', name: 'Orbite gauche', words: 'orbits around the subject to the left', she: true, off: ORBIT_FAILS },
  { id: 'orbit_right', name: 'Orbite droite', words: 'orbits around the subject to the right', she: true, off: ORBIT_FAILS },
  { id: 'handheld', name: 'À l’épaule', whole: 'Handheld camera, with a slight natural shake.' },
  { id: 'follow', name: 'Suivi du sujet', whole: 'The camera follows the subject, keeping it in frame.' },
];
// The speeds: the name of the list, the English adverb, how the page of a take says it after the movement.
export const CAMERA_SPEEDS = [
  { id: 'slow', name: 'Lente', adverb: 'slowly', said: ['lent', 'lente'] },
  { id: 'normal', name: 'Normale', adverb: '', said: ['', ''] },
  { id: 'fast', name: 'Rapide', adverb: 'quickly', said: ['rapide', 'rapide'] },
];

// (0.6.521) The angle of an image, set on the ball of the Studio (public/camera-gesture.mjs): seen from one of
// eight sides, at one of four heights, from one of three distances (the words the LoRA « Multiple-Angles » of
// Qwen-Image-Edit was taught with; it is not shipped: they go as a sentence of the prompt). For an image to make
// (Krea 2, MOSS Image: `angle`) it says the angle of the shot; for one to modify (Qwen-Image-Edit: `turn`), the
// angle to show it again from (`turned`). Not always followed (tried on 22/12): the Studio says so. Its id is
// `kind:view:height:shot`, a movement of no speed for everything else of this table (`whole`).
export const ANGLE_FAMILIES = { krea2: 'angle', moss: 'angle', qwen_image_edit: 'turn' };
export const ANGLE_VERBS = ['create_image'];
/** How a model of that family takes the angle of an image for that verb: 'angle', 'turn', or '' for not. */
export const angleKind = (family, verb) =>
  ANGLE_VERBS.includes(verb) && Object.hasOwn(ANGLE_FAMILIES, family) ? ANGLE_FAMILIES[family] : '';
const VIEWS = {
  front: ['Face', 'front view', 0],
  front_right: ['3/4 droit', 'front-right quarter view', 45],
  right: ['Profil droit', 'right side view', 90],
  back_right: ['3/4 dos droit', 'back-right quarter view', 135],
  back: ['Dos', 'back view', 180],
  back_left: ['3/4 dos gauche', 'back-left quarter view', -135],
  left: ['Profil gauche', 'left side view', -90],
  front_left: ['3/4 gauche', 'front-left quarter view', -45],
};
const HEIGHTS = {
  low: ['contre-plongée', 'low-angle shot', -30],
  level: ['', 'eye-level shot', 0],
  elevated: ['plongée', 'elevated shot', 30],
  high: ['plongée forte', 'high-angle shot', 60],
};
const SHOTS = {
  close: ['gros plan', 'close-up', 0.6],
  medium: ['', 'medium shot', 1],
  wide: ['plan large', 'wide shot', 1.6],
};
/**
 * What Qwen-Image-Edit is told to show an image again from there. (Tried on 22/12) « right side view » shows the left side
 * and « close-up » changes nothing: to the right, the camera is told how far to turn, in the words it knows, and the scene
 * turns with it. Told the same to the left, it lays the image on its side: there, as from the front, the words of the
 * angle stay (they turn the subject alone, to the good side).
 */
function turned(view, height, shot, words) {
  const degrees = VIEWS[view][2],
    said = text => text[0].toUpperCase() + text.slice(1) + '.';
  if (degrees < 0 || degrees > 90 || (!degrees && shot !== 'close')) return `Show the same scene from another camera angle: ${words}. Keep everything else unchanged.`;
  return [
    degrees &&
      `将镜头向右旋转${degrees}度 Rotate the camera ${degrees} degrees to the right.`,
    height !== 'level' && said(HEIGHTS[height][1]),
    shot === 'close' && '将镜头转为特写镜头 Turn the camera to a close-up of the subject.',
    shot === 'wide' && said(SHOTS.wide[1]),
  ]
    .filter(Boolean)
    .join(' ');
}
/** The id of an angle of an image. */
export const angleId = (kind, { view, height, shot }) => `${kind}:${view}:${height}:${shot}`;
/**
 * An angle of an image as a movement of this table, `{ id, kind, name, whole, azimuth, elevation, distance }`
 * (« 3/4 droit, plongée »; the pose it stands for on the ball); null for what is no angle.
 */
export function angleMove(id) {
  const [kind, view, height, shot, ...rest] = typeof id === 'string' ? id.split(':') : [];
  const known = [
    [VIEWS, view],
    [HEIGHTS, height],
    [SHOTS, shot],
  ].every(([table, key]) => Object.hasOwn(table, key));
  if (rest.length || !['angle', 'turn'].includes(kind) || !known) return null;
  const [side, sideWords, azimuth] = VIEWS[view],
    [rise, riseWords, elevation] = HEIGHTS[height],
    [near, nearWords, distance] = SHOTS[shot],
    words = `${sideWords}, ${riseWords}, ${nearWords}`;
  return {
    id,
    kind,
    name: [side, rise, near].filter(Boolean).join(', '),
    whole:
      kind === 'angle'
        ? `Camera angle: ${words}.`
        : turned(view, height, shot, words),
    azimuth,
    elevation,
    distance,
  };
}
/**
 * (0.6.521) Whether a model of that family takes that choice for that verb: a movement for a video, an angle for
 * an image.
 */
export function cameraTakes(family, verb, move) {
  const angle = angleMove(move);
  if (angle) return angleKind(family, verb) === angle.kind;
  return takesCamera(family, verb) && CAMERA_MOVES.some(item => item.id === move);
}

const moveOf = id => CAMERA_MOVES.find(move => move.id === id) ?? angleMove(id);
const speedOf = id => CAMERA_SPEEDS.find(speed => speed.id === id) ?? null;
/** Whether a movement has a speed (a fixed shot has none). */
export const cameraHasSpeed = id => Boolean(moveOf(id)?.words);
/** (0.6.212) Why a movement of the list is greyed and not made; '' for one that is proposed, or none of the list. */
export const cameraOff = id => moveOf(id)?.off ?? '';

/**
 * The camera a take was made with, `{ move, speed }`, from what its sheet keeps: any movement of the list,
 * proposed today or not (a take keeps its name, a draft promoted stays the same shot); null when it names none.
 * A speed that is none of the list, or given to a movement that has none, is the normal one.
 */
export function cameraMade(value) {
  const move = moveOf(value?.move);
  if (!move) return null;
  return { move: move.id, speed: move.words && speedOf(value.speed) ? value.speed : 'normal' };
}

/**
 * A choice for a take to make, as it is kept and sent, `{ move, speed }`, from whatever names one (`{ move,
 * speed }`, or the two arguments of a verb): null when it names no movement of the list, or one the list greys
 * (cameraOff).
 */
export function cameraChoice(value) {
  const made = cameraMade(value);
  return made && !cameraOff(made.move) ? made : null;
}

// (0.6.222) A model made for the camera (Wan 2.2 Caméra, family wan22_camera) reads it itself: its workflow has
// the settings `camera` (the same ids, « none » for no camera) and `camera_speed` (a number: 1 is the whole
// movement in its five seconds). The three speeds of the window, as that number, and back.
const SPEED_VALUES = { slow: 0.5, normal: 1, fast: 2 };
/** The speed of the window as the number such a model reads. */
export const cameraSpeedValue = speed => (Object.hasOwn(SPEED_VALUES, speed) ? SPEED_VALUES[speed] : 1);
// The frames a movement takes at a speed of 1 (SPAN of runner/video/camera.py), and the bounds of that number.
const SPEED_SPAN = 81;
const SPEED_BOUNDS = { min: 0.25, max: 4 };
/**
 * The number such a model reads to go `amount` times a normal movement in a take of that many frames: whole at its last
 * frame, whatever its length (a take of two seconds stopped at two fifths of what was set).
 */
export const cameraSpeedOver = (amount, frames) =>
  Math.round(
    Math.min(SPEED_BOUNDS.max, Math.max(SPEED_BOUNDS.min, (amount * SPEED_SPAN) / (Number(frames) || SPEED_SPAN))) * 100,
  ) / 100;
/** The number a take was made with, as the speed the window names: the nearest of the three. */
export const cameraSpeedName = value => (Number(value) < 0.75 ? 'slow' : Number(value) > 1.5 ? 'fast' : 'normal');
/** How many times a normal movement such a take went, by its last frame (cameraSpeedOver, back). */
export const cameraAmount = parameters =>
  ((parameters?.camera_speed ?? 1) * (Number(parameters?.frames) || SPEED_SPAN)) / SPEED_SPAN;
/**
 * The camera of a take, from its sheet (`parameters`): the choice kept beside the prompt when the sentence was
 * added to it (`{ move, speed }`), or the settings of a model that reads the camera itself (`camera`: an id,
 * `camera_speed`: a number). null for none, « none », or what is no movement of the list.
 */
export function cameraOf(parameters) {
  const value = parameters?.camera;
  if (typeof value !== 'string') return cameraMade(value);
  return cameraMade({ move: value, speed: cameraSpeedName(cameraAmount(parameters)) });
}

/** The English sentence added to the prompt for a choice: « The camera slowly dollies in. »; '' for none. */
export function cameraSentence(value) {
  const choice = cameraMade(value);
  if (!choice) return '';
  const move = moveOf(choice.move),
    adverb = speedOf(choice.speed).adverb;
  return move.whole ?? `The camera ${adverb ? adverb + ' ' : ''}${move.words}.`;
}

/** A choice as the page of a take names it: « Travelling avant, lent », « Grue montante », « Fixe »; '' for none. */
export function cameraLabel(value) {
  const choice = cameraMade(value);
  if (!choice) return '';
  const move = moveOf(choice.move),
    said = speedOf(choice.speed).said[move.she ? 1 : 0];
  return move.name + (said ? ', ' + said : '');
}

/** Whether a prompt is only the name of the angle an image is shown again from (« Profil droit, plongée »). */
export const angleAlone = (prompt, value) => cameraMade(value)?.move.startsWith('turn:') === true && String(prompt ?? '').trim() === cameraLabel(value);
/**
 * A prompt with the sentence of the camera after it, as the model is given it: the prompt ends its own
 * sentence first (« …sur le ponton » → « …sur le ponton. The camera slowly dollies in. »). The prompt alone
 * when there is no choice.
 */
export function withCamera(prompt, value) {
  const sentence = cameraSentence(value);
  if (!sentence) return String(prompt ?? '');
  // (What a sentence left open ends with is dropped: « …le ponton, » → « …le ponton. ».)
  const text = String(prompt ?? '')
    .trim()
    .replace(/[\s,;:]+$/, '');
  // (22/12) An image shown from another angle, nothing written: its prompt is the name of that angle, never for the model.
  if (!text || angleAlone(text, value)) return sentence;
  // Ended already, a quote or a bracket closed after its full stop too: « …"Come in." ».
  return text + (/[.!?…][»”"')\]]*$/.test(text) ? ' ' : '. ') + sentence;
}
