/**
 * (0.6.521) The ball of the camera before a take is made (claude_design/camera-boule-30-11, version 2, his « Ok,
 * c'est carré » of 30/11): one sphere for every model that takes a camera, the gesture made on it read as what
 * that model is given. The user never sees a degree, a sentence of the prompt nor a notch: only the name of what
 * is recognised (« Panoramique gauche », « 3/4 droit, plongée »), greyed or amber when the model will not do it
 * or was never tried with it, and why under the pointer.
 *
 * A ball is `{ start, end, aim, shift, effect }`:
 * - `start`, `end`: poses of camera-orbit.mjs, `{ azimuth, elevation, distance }`: degrees to the right of the
 *   subject, degrees above it, a multiple of how far the start stands. A video starts from its first frame (the
 *   front, level, 1); an image to make has its one pose at the start, an image to modify its new one at the end.
 * - `aim`: where the camera looks at the end, `{ x, y }` in degrees from the subject (left, down: negative).
 * - `shift`: how far the camera and its aim are carried together at the end, `{ x, y }` in degrees.
 * - `effect`: what a sphere cannot show, one at most: 'zoom', 'handheld' or 'follow' (the chips at its right).
 *
 * What it gives a model is what the menu of 0.6.257 gave: a movement of the closed list and one of its three
 * speeds (public/camera.mjs), so the same sentence for a model that reads the words and the same two settings for
 * one that reads the camera itself (Wan 2.2 Caméra); for an image, an angle (`angle:…`, `turn:…`). Every movement
 * of the list is the gesture `ballFor` draws, and gives it back (tests/camera-gesture.mjs).
 */
import { angleId, angleMove, cameraHasSpeed, cameraMade, cameraOff } from './camera.mjs';

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const number = (value, otherwise) =>
  Number.isFinite(Number(value)) && value !== null && value !== '' && typeof value !== 'boolean'
    ? Number(value)
    : otherwise;

/** How far the ball goes: the whole turn around the subject, from below to nearly above, half as far to twice. */
export const BALL_BOUNDS = {
  azimuth: { min: -180, max: 180 },
  elevation: { min: -60, max: 75 },
  distance: { min: 0.5, max: 2 },
  aim: 60,
  shift: 60,
};
export const BALL_EFFECTS = ['zoom', 'handheld', 'follow'];
const FRONT = { azimuth: 0, elevation: 0, distance: 1 };
const pose = value => ({
  azimuth: clamp(Math.round(number(value?.azimuth, 0)), BALL_BOUNDS.azimuth.min, BALL_BOUNDS.azimuth.max),
  elevation: clamp(Math.round(number(value?.elevation, 0)), BALL_BOUNDS.elevation.min, BALL_BOUNDS.elevation.max),
  distance: clamp(
    Math.round(number(value?.distance, 1) * 100) / 100,
    BALL_BOUNDS.distance.min,
    BALL_BOUNDS.distance.max,
  ),
});
const offset = (value, most) => ({
  x: clamp(Math.round(number(value?.x, 0)), -most, most),
  y: clamp(Math.round(number(value?.y, 0)), -most, most),
});

/** A ball within its bounds, whatever it is given: the front of the subject for what is missing. */
export function ballOf(value) {
  return {
    start: pose(value?.start ?? FRONT),
    end: pose(value?.end ?? value?.start ?? FRONT),
    aim: offset(value?.aim, BALL_BOUNDS.aim),
    shift: offset(value?.shift, BALL_BOUNDS.shift),
    effect: BALL_EFFECTS.includes(value?.effect) ? value.effect : null,
  };
}

// What a « normal » movement is on the ball, for each of its kinds: the speed is read from how far the gesture
// goes against it (half as far: slow; twice: fast). The turns are those Wan 2.2 Caméra makes at its speed 1
// (runner/video/camera.py: TURN 30°, LIFT 20°); a travelling forwards or back, half again as near or as far.
const NORMAL = { orbit: 30, arc: 20, pan: 30, tilt: 20, truck: 30, crane: 20, dolly: Math.log(1.5) };
// Under a fifth of it, nothing moved: a fixed shot.
const STILL = 0.2;
const SPEED_AT = { slow: 0.5, normal: 1, fast: 2 };
/** The speed of a gesture as far as it goes against a normal one: under 0.7, slow; over 1.5, fast. */
export const speedOfAmount = amount => (amount < 0.7 ? 'slow' : amount > 1.5 ? 'fast' : 'normal');

/**
 * What the ball does, each kind of movement with how far it goes against a normal one (signed). Two kinds are
 * the same movement of the list: a camera raised around the subject (`arc`) and one carried up (`crane`).
 */
function amounts(ball) {
  const { start, end, aim, shift } = ball,
    zoom = ball.effect === 'zoom';
  return [
    ['orbit', (end.azimuth - start.azimuth) / NORMAL.orbit, 'orbit_left', 'orbit_right'],
    ['arc', (end.elevation - start.elevation) / NORMAL.arc, 'crane_down', 'crane_up'],
    // Nearer (a distance under the start's) is forwards.
    [
      'dolly',
      Math.log(end.distance / start.distance) / NORMAL.dolly,
      zoom ? 'zoom_in' : 'dolly_in',
      zoom ? 'zoom_out' : 'dolly_out',
    ],
    ['pan', aim.x / NORMAL.pan, 'pan_left', 'pan_right'],
    ['tilt', aim.y / NORMAL.tilt, 'tilt_down', 'tilt_up'],
    ['truck', shift.x / NORMAL.truck, 'truck_left', 'truck_right'],
    ['crane', shift.y / NORMAL.crane, 'crane_down', 'crane_up'],
  ].map(([kind, amount, less, more]) => ({ kind, amount, move: amount < 0 ? less : more }));
}

/**
 * The movement of a video a ball makes, `{ move, speed, lost }`: a camera in the hand, or one that follows its
 * subject, when their chip is on; else the largest of what it does, at the speed of how far it goes (`lost`: the
 * others it does too, which go nowhere: a model is given one movement); a fixed shot when nothing moved (the zoom
 * on alone: a zoom forwards).
 */
export function gestureMove(value) {
  const ball = ballOf(value);
  if (ball.effect === 'handheld' || ball.effect === 'follow') return { move: ball.effect, speed: 'normal', lost: [] };
  const done = amounts(ball)
    .filter(item => Math.abs(item.amount) >= STILL)
    .sort((a, b) => Math.abs(b.amount) - Math.abs(a.amount));
  if (!done.length) return { move: ball.effect === 'zoom' ? 'zoom_in' : 'static', speed: 'normal', lost: [] };
  const [first, ...rest] = done;
  return {
    move: first.move,
    speed: cameraHasSpeed(first.move) ? speedOfAmount(Math.abs(first.amount)) : 'normal',
    lost: [...new Set(rest.map(item => item.move).filter(move => move !== first.move))],
  };
}

/** Every movement a ball makes, the largest first: `[{ kind, move, amount }]` (`arc`: raised around the subject). */
export const gesturesOf = value =>
  amounts(ballOf(value))
    .filter(item => Math.abs(item.amount) >= STILL)
    .sort((a, b) => Math.abs(b.amount) - Math.abs(a.amount));

/** How far the movement gestureMove names goes against a normal one (2: twice as far); 0 for what has no measure. */
export function gestureAmount(value) {
  const ball = ballOf(value);
  if (ball.effect === 'handheld' || ball.effect === 'follow') return 0;
  const most = Math.max(...amounts(ball).map(item => Math.abs(item.amount)));
  return most >= STILL ? most : 0;
}
/**
 * A ball as it is played and drawn: what gestureMove takes for no movement goes back to nothing, and the zoom switched
 * on alone is the normal zoom forwards it names. What the screen says and what the guide shows are then one.
 */
export function ballPlayed(value) {
  const ball = ballOf(value),
    still = Object.fromEntries(amounts(ball).map(({ kind, amount }) => [kind, Math.abs(amount) < STILL]));
  const played = {
    ...ball,
    end: {
      azimuth: still.orbit ? ball.start.azimuth : ball.end.azimuth,
      elevation: still.arc ? ball.start.elevation : ball.end.elevation,
      distance: still.dolly ? ball.start.distance : ball.end.distance,
    },
    aim: { x: still.pan ? 0 : ball.aim.x, y: still.tilt ? 0 : ball.aim.y },
    shift: { x: still.truck ? 0 : ball.shift.x, y: still.crane ? 0 : ball.shift.y },
  };
  if (ball.effect === 'zoom' && Object.values(still).every(Boolean))
    played.end.distance = pose({ distance: ball.start.distance * Math.exp(-NORMAL.dolly) }).distance;
  return played;
}

// Where each movement of the list is on the ball: its kind, and which way.
const WAYS = {
  orbit_left: ['orbit', -1],
  orbit_right: ['orbit', 1],
  crane_up: ['crane', 1],
  crane_down: ['crane', -1],
  dolly_in: ['dolly', -1],
  dolly_out: ['dolly', 1],
  zoom_in: ['dolly', -1],
  zoom_out: ['dolly', 1],
  pan_left: ['pan', -1],
  pan_right: ['pan', 1],
  tilt_up: ['tilt', 1],
  tilt_down: ['tilt', -1],
  truck_left: ['truck', -1],
  truck_right: ['truck', 1],
};
const EFFECT_OF = { zoom_in: 'zoom', zoom_out: 'zoom', handheld: 'handheld', follow: 'follow' };
/**
 * The gesture of a choice `{ move, speed }`: what an old one (the menu of 0.6.257, a draft, the settings of a
 * conversation, the sheet of a take) is drawn as on the ball; it gives back the same (gestureMove, cameraFor).
 * The ball at rest for none.
 */
export function ballFor(value) {
  const made = cameraMade(value);
  if (!made) return ballOf(null);
  const angle = angleMove(made.move);
  if (angle) {
    const at = { azimuth: angle.azimuth, elevation: angle.elevation, distance: angle.distance };
    return ballOf(angle.kind === 'angle' ? { start: at, end: at } : { end: at });
  }
  const [kind, way] = WAYS[made.move] ?? [null, 0],
    go = kind ? NORMAL[kind] * (cameraHasSpeed(made.move) ? SPEED_AT[made.speed] : 1) * way : 0,
    ball = { effect: EFFECT_OF[made.move] ?? null };
  if (kind === 'orbit') ball.end = { ...FRONT, azimuth: go };
  else if (kind === 'dolly') ball.end = { ...FRONT, distance: Math.exp(go) };
  else if (kind === 'pan') ball.aim = { x: go, y: 0 };
  else if (kind === 'tilt') ball.aim = { x: 0, y: go };
  else if (kind === 'truck') ball.shift = { x: go, y: 0 };
  else if (kind === 'crane') ball.shift = { x: 0, y: go };
  return ballOf(ball);
}

// The angles of an image: eight directions around the subject, four heights, three distances.
const VIEW_AT = {
  0: 'front',
  45: 'front_right',
  90: 'right',
  135: 'back_right',
  180: 'back',
  225: 'back_left',
  270: 'left',
  315: 'front_left',
};
/** The angle of an image a pose is nearest to: `{ view, height, shot }` (public/camera.mjs names them). */
export function angleOfPose(value) {
  const { azimuth, elevation, distance } = pose(value),
    turn = (((Math.round(azimuth / 45) * 45) % 360) + 360) % 360;
  return {
    view: VIEW_AT[turn],
    height: elevation <= -15 ? 'low' : elevation < 15 ? 'level' : elevation < 45 ? 'elevated' : 'high',
    shot: distance < 0.8 ? 'close' : distance <= 1.35 ? 'medium' : 'wide',
  };
}

const isFront = at => !at.azimuth && !at.elevation && at.distance === 1;
/**
 * A ball read as an image of that kind takes it: an image to make has its pose at the start, one to modify at the
 * end (its start is the image given, at the front). The same angle carried from one model of images to the other
 * (Krea 2, Qwen-Image-Edit), never read as the front. A video's ball as it is.
 */
export function ballAs(value, kind) {
  const ball = ballOf(value);
  if (kind === 'angle' && isFront(ball.start) && !isFront(ball.end)) return { ...ball, start: ball.end };
  if (kind === 'turn' && !isFront(ball.start)) return { ...ball, start: { ...FRONT }, end: ball.start };
  return ball;
}

/**
 * What a model is given of a ball, and what the Studio says of it: `{ name, state, why, choice }`.
 * - `name`: what is recognised, in a few words, never a degree.
 * - `state`: 'ok'; 'off' when the model will not do it (the take goes without it: nothing is given); 'warn' when
 *   it was never tried with that model.
 * - `why`: the reason, for the bubble only.
 * - `choice`: `{ move, speed }` to send (public/camera.mjs reads it), null for nothing.
 * `camera` is what the Studio is told of the model (lib/tool-catalog.mjs): true for a video whose prompt is given
 * the sentence, `{ moves, speed }` for one that reads the camera itself, 'angle' or 'turn' for an image to make or
 * to modify; `model`, its name.
 */
export function cameraFor(camera, value, model = '') {
  const ball = ballAs(value, camera);
  if (camera === 'angle' || camera === 'turn') {
    const at = angleOfPose(camera === 'angle' ? ball.start : ball.end),
      move = angleId(camera, at),
      name = angleMove(move)?.name ?? '';
    // Seen as it is: nothing to say to the model (the image as it was asked, or as it was given).
    if (at.view === 'front' && at.height === 'level' && at.shot === 'medium')
      return { name, state: 'ok', why: '', choice: null };
    // (Tried on 22/12: asked for the back, Qwen-Image-Edit stops at the side.)
    if (camera === 'turn' && at.view.startsWith('back'))
      return { name, state: 'off', why: `${model} ne passe pas derrière le sujet : l’image partira sans cet angle. Krea 2 peut créer une image de dos.`, choice: null };
    return { name, state: 'warn', why: `Pas toujours suivi par ${model}.`, choice: { move, speed: 'normal' } };
  }
  const made = gestureMove(ball),
    choice = { move: made.move, speed: made.speed },
    name = MOVE_NAMES[made.move] ?? '';
  if (camera?.moves) {
    if (!camera.moves.includes(made.move))
      return { name, state: 'off', why: `${model} ne fait pas ce mouvement : la vidéo partira sans.`, choice: null };
    return { name, state: 'ok', why: '', choice };
  }
  if (camera !== true) return { name, state: 'off', why: '', choice: null };
  if (cameraOff(made.move)) {
    const what = made.move.startsWith('orbit') ? 'tourner autour du sujet' : 'faire monter ou descendre la caméra';
    return {
      name,
      state: 'off',
      why: `${model} ne sait pas ${what} : la vidéo partira sans ce mouvement. Wan 2.2 Caméra le sait.`,
      choice: null,
    };
  }
  return { name, state: 'ok', why: '', choice };
}
/**
 * What a ball is kept as beside it, `{ move, speed }`, whatever the model will do of it: the movement of a video,
 * or the angle of an image (the front too: an image kept for another model is still known as one).
 */
export function ballMove(camera, value) {
  if (camera !== 'angle' && camera !== 'turn') {
    const { move, speed } = gestureMove(value);
    return { move, speed };
  }
  const ball = ballAs(value, camera);
  return { move: angleId(camera, angleOfPose(camera === 'angle' ? ball.start : ball.end)), speed: 'normal' };
}
// The name on screen of a movement: its name of the list without its speed (the ball shows how far it goes).
const MOVE_NAMES = {
  static: 'Fixe',
  dolly_in: 'Travelling avant',
  dolly_out: 'Travelling arrière',
  truck_left: 'Travelling latéral gauche',
  truck_right: 'Travelling latéral droit',
  pan_left: 'Panoramique gauche',
  pan_right: 'Panoramique droit',
  tilt_up: 'Panoramique vers le haut',
  tilt_down: 'Panoramique vers le bas',
  crane_up: 'Grue montante',
  crane_down: 'Grue descendante',
  zoom_in: 'Zoom avant',
  zoom_out: 'Zoom arrière',
  orbit_left: 'Orbite gauche',
  orbit_right: 'Orbite droite',
  handheld: 'À l’épaule',
  follow: 'Suivi du sujet',
};

/**
 * Why a chip at the right of the ball is greyed for that model, '' when it takes it: all of them for an image;
 * for a model that reads the camera itself, what is not in its list.
 */
export function effectOff(camera, effect, model = '') {
  if (camera === 'angle' || camera === 'turn') return 'Pour une vidéo seulement.';
  if (!camera?.moves) return '';
  const moves = { zoom: ['zoom_in', 'zoom_out'], handheld: ['handheld'], follow: ['follow'] }[effect] ?? [];
  return moves.some(move => camera.moves.includes(move)) ? '' : `${model} ne le fait pas.`;
}

// The pointer and the keys on the ball. A pixel of a sphere `radius` pixels wide turns 180 / (π × radius) degrees:
// along its equator, the camera follows the pointer.
const perPixel = radius => 180 / (Math.PI * Math.max(1, radius));
/**
 * The camera dragged by (dx, dy) pixels on a sphere of that radius: around the subject, raised or lowered. `round`:
 * past the back it comes round from the other side (an image has one pose); a video stops at the back, or its movement
 * would leave the other way.
 */
export function dragPose(value, dx, dy, radius, round = true) {
  const at = pose(value);
  let azimuth = at.azimuth + dx * perPixel(radius);
  // Past the back, round again from the other side: the whole turn.
  if (round && azimuth > 180) azimuth -= 360;
  if (round && azimuth < -180) azimuth += 360;
  return pose({ azimuth, elevation: at.elevation - dy * perPixel(radius), distance: at.distance });
}
/** An aim or a shift dragged by (dx, dy) pixels on a sphere of that radius (up is positive). */
export function dragOffset(value, dx, dy, radius, most = BALL_BOUNDS.aim) {
  const step = perPixel(radius);
  return offset({ x: number(value?.x, 0) + dx * step, y: number(value?.y, 0) - dy * step }, most);
}
/** Where a distance stands on its gauge: 0 as near as it goes (its top), 1 as far (its bottom). */
export function gaugeOf(distance) {
  const { min, max } = BALL_BOUNDS.distance;
  return Math.log(clamp(number(distance, 1), min, max) / min) / Math.log(max / min);
}
/** The distance at a place of the gauge (0: its top). */
export function distanceAt(at) {
  const { min, max } = BALL_BOUNDS.distance;
  return pose({ distance: min * (max / min) ** clamp(number(at, 0), 0, 1) }).distance;
}
/** The distance after `steps` turns of the wheel (up, negative: nearer), a twentieth of the gauge each. */
export const wheelDistance = (distance, steps) => distanceAt(gaugeOf(distance) + steps / 20);
