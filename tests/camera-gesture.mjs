import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import {
  CAMERA_MOVES,
  CAMERA_SPEEDS,
  angleId,
  angleKind,
  angleMove,
  cameraChoice,
  cameraHasSpeed,
  cameraLabel,
  cameraOf,
  cameraSentence,
  cameraSpeedOver,
  cameraSpeedValue,
  cameraTakes,
  withCamera,
} from '../public/camera.mjs';
import {
  BALL_BOUNDS,
  angleOfPose,
  ballAs,
  ballFor,
  ballMove,
  ballOf,
  cameraFor,
  cameraKept,
  effectOff,
  gestureAmount,
  gestureMove,
  speedOfAmount,
} from '../public/camera-gesture.mjs';

// (0.6.521) The ball of the camera before a take (claude_design/camera-boule-30-11): the gesture read as what the
// model is given. Nothing of what the menu of 0.6.257 gave may change: every movement of its list, at each of its
// speeds, is a gesture that gives the model the very same sentence, or the very same settings.

const SPEEDS = CAMERA_SPEEDS.map(speed => speed.id);
const WAN_MOVES = ['static', 'dolly_in', 'dolly_out', 'truck_left', 'truck_right', 'crane_up', 'crane_down', 'pan_left', 'pan_right', 'tilt_up', 'tilt_down', 'orbit_left', 'orbit_right'];

test('every movement of the list, at each speed, is a gesture of the ball that gives it back', () => {
  for (const { id } of CAMERA_MOVES)
    for (const speed of SPEEDS) {
      const ball = ballFor({ move: id, speed }),
        made = gestureMove(ball);
      assert.deepEqual([made.move, made.speed], [id, cameraHasSpeed(id) ? speed : 'normal'], `${id} ${speed}`);
      assert.deepEqual(made.lost, [], `${id} ${speed}`);
      // Drawn again from what is kept (a draft saved), the same.
      assert.deepEqual(gestureMove(JSON.parse(JSON.stringify(ball))).move, id);
    }
});

test('a model that reads the words is given the sentence the menu gave, to the letter; what it does not hold, nothing', () => {
  for (const { id } of CAMERA_MOVES)
    for (const speed of SPEEDS) {
      const old = cameraChoice({ move: id, speed }),
        now = cameraFor(true, ballFor({ move: id, speed }), 'LTX 2.5');
      // The menu refused an orbit and a crane: the ball names them, greyed, and gives nothing.
      assert.deepEqual(now.choice, old, `${id} ${speed}`);
      if (old) {
        assert.equal(cameraSentence(now.choice), cameraSentence(old));
        assert.equal(withCamera('Le pêcheur répare son filet', now.choice), withCamera('Le pêcheur répare son filet', old));
        assert.deepEqual([now.state, now.why], ['ok', '']);
      } else {
        assert.equal(now.state, 'off', id);
        assert.match(now.why, /^LTX 2\.5 ne sait pas (tourner autour du sujet|faire monter ou descendre la caméra) : la vidéo partira sans ce mouvement\. Wan 2\.2 Caméra le sait\.$/);
      }
      // Its name: that of the list, without its speed; never a degree.
      assert.equal(now.name, cameraLabel({ move: id }), id);
      assert.doesNotMatch(now.name, /\d|°/);
    }
});

test('a model that reads the camera itself is given the same two settings as before; what is not in its list, nothing', () => {
  const camera = { moves: WAN_MOVES, speed: true };
  for (const { id } of CAMERA_MOVES)
    for (const speed of SPEEDS) {
      const now = cameraFor(camera, ballFor({ move: id, speed }), 'Wan 2.2 Caméra');
      if (WAN_MOVES.includes(id)) {
        assert.deepEqual(now.choice, cameraChoice({ move: id, speed }) ?? { move: id, speed: cameraHasSpeed(id) ? speed : 'normal' });
        // The settings the Studio gives it: its id, and the number of its speed (0.5, 1, 2).
        assert.equal(cameraSpeedValue(now.choice.speed), cameraSpeedValue(cameraHasSpeed(id) ? speed : 'normal'));
        assert.equal(now.state, 'ok');
      } else {
        assert.deepEqual([now.state, now.choice, now.why], ['off', null, 'Wan 2.2 Caméra ne fait pas ce mouvement : la vidéo partira sans.'], id);
      }
    }
  // Its chips: none of them is in its list.
  assert.deepEqual(['zoom', 'handheld', 'follow'].map(effect => effectOff(camera, effect, 'Wan 2.2 Caméra')), Array(3).fill('Wan 2.2 Caméra ne le fait pas.'));
  assert.deepEqual(['zoom', 'handheld', 'follow'].map(effect => effectOff(true, effect, 'LTX 2.5')), ['', '', '']);
  assert.equal(effectOff({ moves: ['zoom_out'] }, 'zoom', 'X'), '');
});

test('the gesture: nothing moved is a fixed shot, the largest movement wins, its speed is how far it goes', () => {
  assert.deepEqual(gestureMove(null), { move: 'static', speed: 'normal', lost: [] });
  assert.deepEqual(gestureMove({ end: { azimuth: 5 } }), { move: 'static', speed: 'normal', lost: [] });
  // The chips: a camera in the hand, one that follows, whatever the ball does; the zoom reads the distance.
  assert.equal(gestureMove({ end: { azimuth: 40 }, effect: 'handheld' }).move, 'handheld');
  assert.equal(gestureMove({ effect: 'follow' }).move, 'follow');
  assert.equal(gestureMove({ effect: 'zoom' }).move, 'zoom_in');
  assert.deepEqual(gestureMove({ end: { distance: 1.5 }, effect: 'zoom' }), { move: 'zoom_out', speed: 'normal', lost: [] });
  // Turned 40° and come a little nearer: the orbit, a travelling lost.
  assert.deepEqual(gestureMove({ end: { azimuth: -40, distance: 0.85 } }), { move: 'orbit_left', speed: 'normal', lost: ['dolly_in'] });
  // The camera raised around the subject, or carried up: a crane both.
  assert.equal(gestureMove({ end: { elevation: 20 } }).move, 'crane_up');
  assert.equal(gestureMove({ shift: { y: -20 } }).move, 'crane_down');
  assert.equal(gestureMove({ shift: { x: 30 } }).move, 'truck_right');
  assert.equal(gestureMove({ aim: { x: 0, y: -20 } }).move, 'tilt_down');
  // Half a normal movement or less: slow; twice: fast; between: normal.
  assert.deepEqual([0.3, 0.69, 0.7, 1, 1.5, 1.51, 3].map(speedOfAmount), ['slow', 'slow', 'normal', 'normal', 'normal', 'fast', 'fast']);
  assert.deepEqual(['slow', 'normal', 'fast'].map(speed => ballFor({ move: 'orbit_right', speed }).end.azimuth), [15, 30, 60]);
  assert.deepEqual(['slow', 'normal', 'fast'].map(speed => ballFor({ move: 'dolly_in', speed }).end.distance), [0.82, 0.67, 0.5]);
});

test('a ball is kept within its bounds, whatever it is given', () => {
  assert.deepEqual(ballOf(undefined), {
    start: { azimuth: 0, elevation: 0, distance: 1 },
    end: { azimuth: 0, elevation: 0, distance: 1 },
    aim: { x: 0, y: 0 },
    shift: { x: 0, y: 0 },
    effect: null,
  });
  const wild = ballOf({ start: { azimuth: 'x' }, end: { azimuth: 999, elevation: -999, distance: 9 }, aim: { x: 500, y: true }, shift: { x: -500 }, effect: 'spin' });
  assert.deepEqual(wild, {
    start: { azimuth: 0, elevation: 0, distance: 1 },
    end: { azimuth: 180, elevation: -60, distance: 2 },
    aim: { x: 60, y: 0 },
    shift: { x: -60, y: 0 },
    effect: null,
  });
  // The end of a ball given only its start is its start (an image to make has one pose).
  assert.deepEqual(ballOf({ start: { azimuth: -45 } }).end, { azimuth: -45, elevation: 0, distance: 1 });
});

test('the angle of an image: eight sides, four heights, three distances; named in French, said in English', () => {
  assert.deepEqual(angleOfPose({ azimuth: 38, elevation: 22, distance: 1 }), { view: 'front_right', height: 'elevated', shot: 'medium' });
  assert.deepEqual(angleOfPose({ azimuth: -170, elevation: -20, distance: 0.6 }), { view: 'back', height: 'low', shot: 'close' });
  assert.deepEqual(angleOfPose({ azimuth: -120, elevation: 50, distance: 1.6 }), { view: 'back_left', height: 'high', shot: 'wide' });
  assert.deepEqual(angleOfPose({ azimuth: 22, elevation: 14, distance: 1.35 }), { view: 'front', height: 'level', shot: 'medium' });
  // An image to modify (Qwen-Image-Edit): its new angle at the end of the ball, the image at its start.
  const turned = cameraFor('turn', { end: { azimuth: 45, elevation: 30, distance: 1 } }, 'Qwen-Image-Edit');
  assert.deepEqual(turned, {
    name: '3/4 droit, plongée',
    state: 'warn',
    why: 'Pas toujours suivi par Qwen-Image-Edit.',
    choice: { move: 'turn:front_right:elevated:medium', speed: 'normal' },
  });
  assert.equal(
    withCamera('Vue de trois quarts', turned.choice),
    'Vue de trois quarts. 将镜头向右旋转45度 Rotate the camera 45 degrees to the right. Elevated shot.',
  );
  // (Tried on 22/12) To the left, « Rotate the camera » lays the image on its side: the words of the angle. Behind the
  // subject, it stops at the side: greyed, with what makes it.
  const at = azimuth => cameraFor('turn', { end: { azimuth, elevation: 0, distance: 1 } }, 'Qwen-Image-Edit');
  for (const azimuth of [-45, -90]) assert.match(cameraSentence(at(azimuth).choice), /^Show the same scene from another camera angle: (front-left quarter|left side) view/);
  for (const azimuth of [135, 180, -135])
    assert.deepEqual([at(azimuth).state, at(azimuth).choice, at(azimuth).why], ['off', null, 'Qwen-Image-Edit ne passe pas derrière le sujet : l’image partira sans cet angle. Krea 2 peut créer une image de dos.']);
  // Nothing written: the prompt is the name of the angle, the model is told its sentence alone.
  assert.equal(withCamera('3/4 droit, plongée', turned.choice), cameraSentence(turned.choice));
  // An image to make (Krea 2, MOSS Image): its one pose at the start.
  const made = cameraFor('angle', { start: { azimuth: -45, elevation: -20, distance: 1 } }, 'Krea 2');
  assert.deepEqual([made.name, made.state, made.why], ['3/4 gauche, contre-plongée', 'warn', 'Pas toujours suivi par Krea 2.']);
  assert.equal(cameraSentence(made.choice), 'Camera angle: front-left quarter view, low-angle shot, medium shot.');
  assert.equal(cameraLabel(made.choice), '3/4 gauche, contre-plongée');
  // Seen as it is: named, nothing given.
  for (const kind of ['angle', 'turn']) assert.deepEqual(cameraFor(kind, null, 'X'), { name: 'Face', state: 'ok', why: '', choice: null });
  // The chips are for a video.
  assert.equal(effectOff('turn', 'zoom'), 'Pour une vidéo seulement.');
  // Every angle, both kinds: its gesture gives it back, its name has no degree, its sentence is its own.
  const sentences = new Set();
  for (const kind of ['angle', 'turn'])
    for (const view of ['front', 'front_right', 'right', 'back_right', 'back', 'back_left', 'left', 'front_left'])
      for (const height of ['low', 'level', 'elevated', 'high'])
        for (const shot of ['close', 'medium', 'wide']) {
          const id = angleId(kind, { view, height, shot }),
            now = cameraFor(kind, ballFor({ move: id }), 'X');
          assert.equal(now.choice?.move ?? id, id, id);
          assert.doesNotMatch(angleMove(id).name, /\d+°|\d+ °/);
          sentences.add(cameraSentence({ move: id }));
        }
  assert.equal(sentences.size, 2 * 8 * 4 * 3);
  for (const none of ['angle:front:level', 'angle:up:level:medium', 'tilt:front:level:medium', 'angle:front:level:medium:x', 'angle:toString:level:medium', null, 3])
    assert.equal(angleMove(none), null, String(none));
});

test('which model takes which: a movement for a video of the four families, an angle for the images', async () => {
  assert.deepEqual(
    [
      ['ltx25', 'create_video', 'pan_left'],
      ['ltx25', 'create_video', 'angle:front:low:medium'],
      ['krea2', 'create_image', 'angle:front:low:medium'],
      ['krea2', 'create_image', 'turn:front:low:medium'],
      ['krea2', 'create_image', 'pan_left'],
      ['moss', 'create_image', 'angle:back:level:wide'],
      ['qwen_image_edit', 'create_image', 'turn:back:level:wide'],
      ['qwen_image_edit', 'create_image', 'angle:back:level:wide'],
      ['wan22_camera', 'create_video', 'pan_left'],
      ['krea2', 'upscale_image', 'angle:front:low:medium'],
    ].map(([family, verb, move]) => cameraTakes(family, verb, move)),
    [true, false, true, false, false, true, true, false, false, false],
  );
  assert.deepEqual(['krea2', 'moss', 'qwen_image_edit', 'ltx25', 'toString'].map(family => angleKind(family, 'create_image')), ['angle', 'angle', 'turn', '', '']);
  for (const family of ['krea2', 'moss', 'qwen_image_edit'])
    assert.equal(JSON.parse(await readFile(new URL(`../runner/families/${family}.json`, import.meta.url), 'utf8')).mediaType, 'image', family);
});

test('an image carried from one model to the other keeps its angle; each ball is kept as what it makes', () => {
  // Krea 2 has its pose at the start, Qwen-Image-Edit at the end (its start is the image given, at the front).
  const made = ballOf({ start: { azimuth: 45, elevation: 30, distance: 1.6 } }),
    turned = ballAs(made, 'turn');
  assert.deepEqual([turned.start, turned.end], [
    { azimuth: 0, elevation: 0, distance: 1 },
    { azimuth: 45, elevation: 30, distance: 1.6 },
  ]);
  assert.deepEqual(ballAs(turned, 'angle').start, { azimuth: 45, elevation: 30, distance: 1.6 });
  assert.equal(cameraFor('turn', made, 'Qwen-Image-Edit').name, cameraFor('angle', made, 'Krea 2').name);
  assert.equal(cameraFor('angle', turned).choice.move, 'angle:front_right:elevated:wide');
  assert.equal(cameraFor('turn', made).choice.move, 'turn:front_right:elevated:wide');
  // A video's ball as it is, and an image at the front as it is.
  const moving = ballFor({ move: 'orbit_left', speed: 'fast' });
  for (const kind of [true, { moves: WAN_MOVES, speed: true }]) assert.deepEqual(ballAs(moving, kind), moving);
  assert.deepEqual(ballAs(ballOf(null), 'turn'), ballOf(null));
  // Kept: the movement of a video as the gesture reads it; an image's angle, the front included.
  assert.deepEqual(ballMove(true, moving), { move: 'orbit_left', speed: 'fast' });
  assert.deepEqual(ballMove('angle', ballOf(null)), { move: 'angle:front:level:medium', speed: 'normal' });
  assert.deepEqual(ballMove('turn', made), { move: 'turn:front_right:elevated:wide', speed: 'normal' });
  assert.equal(angleMove(ballMove('angle', ballOf(null)).move).name, 'Face');
});

test('(22/12) la caméra d’une prise se relit telle qu’elle est partie : la boule d’une vidéo guidée, la force de Wan 2.2 Caméra, les mots', () => {
  const ball = ballOf({ end: { azimuth: 37, elevation: 0, distance: 0.8 }, shift: { x: 0, y: 20 }, effect: 'handheld' });
  assert.deepEqual(cameraKept({ guide_camera: JSON.parse(JSON.stringify(ball)), guide: 'x' }).ball, ball);
  assert.equal(cameraKept({ guide_camera: ballOf(null) }).move, 'static');
  // Deux secondes de Wan : la même boule, au degré près, pas l'une des trois vitesses.
  for (const set of [{ aim: { x: -31, y: 0 } }, { shift: { x: 0, y: 22 } }, { end: { azimuth: 23, elevation: 0, distance: 1 } }]) {
    const wan = ballOf(set),
      made = { camera: gestureMove(wan).move, camera_speed: cameraSpeedOver(gestureAmount(wan), 33), frames: 33 };
    assert.deepEqual(cameraKept(made), { ...cameraOf(made), ball: wan });
  }
  assert.deepEqual(cameraKept({ camera: { move: 'pan_left', speed: 'slow' } }), { move: 'pan_left', speed: 'slow' });
  // Un mouvement que les mots ne tiennent plus, « none », rien.
  for (const parameters of [{ camera: { move: 'orbit_left', speed: 'slow' } }, { camera: 'none' }, {}, undefined, { guide_camera: 'x' }]) assert.equal(cameraKept(parameters), null);
});
