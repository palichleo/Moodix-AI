/**
 * (0.6.548 to 0.6.550) The grey maquette of a video of LTX 2.5 in the Studio (the mock-up A accepted on 1/12:
 * F:\Programmation\essai-3d\plateau-3d-30-11, captures A1 to A6; the measures of essai H).
 *
 * Two icons at the right of the head of the screen, as Image · Vidéo · Son: the image | the maquette (a cube). With
 * an image of start, LTX 2.5 and the camera of the ball on, Moodix makes the scene of that image by itself (the
 * engine, runner/scene.py) and the take is guided by it: the page films it in grey along the ball, sends the frames
 * (lib/maquette.mjs checks them and writes the guide), and LTX 2.5 reads it with « Layout to Render ». After each
 * gesture on the ball the screen plays the movement in grey once and stays on its end; a click on it plays it again;
 * the image icon brings the image back. Without what it needs, the cube is greyed and its bubble says why.
 *
 * Nothing limits the camera (his words of 1/12: « Ne limite pas caméra 3D ») : a path that enters the scene, or a
 * foreground very near, is only said in the bubble of the camera's name (`warning`), the name in amber.
 *
 * The scene is drawn as essai H drew it (claude_design/essai-plateau-30-11/essai-h/outil/scene.html): one vertex every
 * two pixels along its ray, cut where the depth jumps, the same clay, sky and sun; its holes left as they are (he
 * judges them himself). three.js 0.170.0 (MIT), loaded the first time a scene is drawn.
 */

export const MAQUETTE_SAID = {
  image: 'Revoir l’image',
  view: 'Voir la maquette grise : le mouvement de la caméra',
  noStart: 'Il faut une image de début : Moodix en tire la maquette.',
  model: name => `${name} ne suit pas une maquette : LTX 2.5 le fait.`,
  other: 'La maquette part de l’image de début d’une nouvelle vidéo.',
  proposed: 'La vidéo proposée par Moodix AI ne suit pas la maquette.',
  preparing: 'Moodix prépare la maquette',
  subjects: 'La maquette ne va pas avec des sujets : la vidéo suit les mots de la caméra.',
  follow: 'Suivre le sujet : la maquette ne bouge pas, la vidéo suit les mots de la caméra.',
  noCamera: 'Allumez la caméra : la maquette en joue le mouvement.',
  noWebgl: 'Ce navigateur ne dessine pas la maquette en 3D.',
  failed: 'La maquette de cette image n’a pas pu être faite.',
  entering: 'La caméra entre dans la scène : la maquette s’y troue, la vidéo peut s’en écarter.',
  near: 'Un premier plan très proche : la vidéo peut s’en écarter.',
};

// The scene (runner/scene.py) and its drawing (essai H, scene.html).
const CLAY = 0xb9b9b6;
const FOG = 0xd5d9dd;
const JUMP = 1.12;
const STEP = 2;
const FPS = 24;
// The warnings (lot 6): a camera nearer to what it films than a quarter of the distance of the subject, and nearer
// than four fifths of how near it stood at the start.
const NEAR = 0.25;
const NEARER = 0.8;
// The points of the scene the warnings look at: one every 8 pixels.
const SAMPLE = 8;

// The path of the camera (essai H, trajet.mjs): from the ball of the Studio (public/camera-gesture.mjs).
const rad = degrees => (degrees * Math.PI) / 180;
const add = (a, b) => a.map((v, i) => v + b[i]);
const sub = (a, b) => a.map((v, i) => v - b[i]);
const mul = (a, k) => a.map(v => v * k);
const norm = a => Math.hypot(...a);
const unit = a => mul(a, 1 / (norm(a) || 1));
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const ease = t => (1 - Math.cos(Math.PI * t)) / 2;

function rotateAround(v, axis, angle) {
  // Rodrigues.
  const k = unit(axis),
    c = Math.cos(angle),
    s = Math.sin(angle);
  const dot = k[0] * v[0] + k[1] * v[1] + k[2] * v[2];
  return add(add(mul(v, c), mul(cross(k, v), s)), mul(k, dot * (1 - c)));
}

/**
 * Where the camera is along a ball `{ start, end, aim, shift, effect }` (degrees, multiples of the distance) once it
 * has gone `gone` of its way, `at` seconds after its start, the camera of the image at `eye` looking at `subject`:
 * `{ position, target, fov }`. A zoom narrows the field instead of moving; a camera in the hand trembles a little;
 * nothing more for one that follows its subject (the scene does not move). The plateau (public/camera/) draws with it.
 */
export function poseAlong(ball, { eye, subject, fov, gone, at = 0 }) {
  const start = ball?.start ?? { azimuth: 0, elevation: 0, distance: 1 },
    end = ball?.end ?? start,
    aim = ball?.aim ?? { x: 0, y: 0 },
    shift = ball?.shift ?? { x: 0, y: 0 };
  const from = sub(eye, subject),
    d0 = norm(from),
    az0 = Math.atan2(from[0], from[2]),
    el0 = Math.asin(from[1] / d0);
  const up = [0, 1, 0],
    right0 = unit(cross(unit(sub(subject, eye)), up)),
    e = gone;
  const az = az0 + rad(start.azimuth + (end.azimuth - start.azimuth) * e),
    el = el0 + rad(start.elevation + (end.elevation - start.elevation) * e),
    scale = start.distance + (end.distance - start.distance) * e;
  const zoom = ball?.effect === 'zoom',
    distance = d0 * (zoom ? start.distance : scale);
  const around = [Math.sin(az) * Math.cos(el), Math.sin(el), Math.cos(az) * Math.cos(el)];
  let position = add(subject, mul(around, distance));
  let look = unit(sub(subject, position));
  // The aim: to the right (around the vertical), then up (around the right of the camera).
  look = rotateAround(look, up, -rad(aim.x * e));
  look = rotateAround(look, cross(look, up), rad(aim.y * e));
  const carried = add(mul(right0, d0 * rad(shift.x * e)), mul(up, d0 * rad(shift.y * e)));
  position = add(position, carried);
  let target = add(position, mul(look, distance));
  const field = zoom ? (2 * Math.atan(Math.tan(rad(fov) / 2) * (scale / start.distance)) * 180) / Math.PI : fov;
  if (ball?.effect === 'handheld') {
    // In seconds (the same hand whatever the length), and from the very image it starts on.
    const shake = (f, p, s) =>
        Math.sin(2 * Math.PI * f * s + p) + 0.5 * Math.sin(2 * Math.PI * f * 2.7 * s + 2 * p),
      wobble = (f, p) => shake(f, p, at) - shake(f, p, 0);
    position = add(position, mul([wobble(0.6, 0.3), wobble(0.5, 1.1), wobble(0.4, 2.0)], 0.0067 * d0));
    const sway = rotateAround(sub(target, position), up, rad(0.33 * wobble(0.7, 0.9)));
    target = add(position, rotateAround(sway, cross(unit(sway), up), rad(0.33 * wobble(0.8, 1.7))));
  }
  return { position, target, fov: field };
}

/** The poses of the camera along a ball, `frames` of them, eased at both ends (poseAlong). */
export const trajectory = (ball, { eye, subject, frames = 121, fov }) =>
  Array.from({ length: frames }, (_, i) =>
    poseAlong(ball, { eye, subject, fov, gone: ease(frames > 1 ? i / (frames - 1) : 0), at: i / FPS }),
  );

/** The poses of a ball over a scene (its `info`): the camera of the image at the origin, looking along -Z. */
export function posesOf(ball, info, frames) {
  return trajectory(ball, { eye: [0, 0, 0], subject: info.subject ?? [0, 0, -info.distance], frames, fov: info.fov });
}

/** How many frames a video of that many seconds has, at 24 a second (5.04 s: 121). */
export const framesOf = seconds => Math.max(2, Math.round((Number(seconds) || 5.04) * FPS));

/** The size a scene is asked at for a take of that size: a multiple of 32 each way (runner/scene.py), 64 at least. */
export const sceneSize = ({ width, height }) => ({
  width: Math.min(4096, Math.max(64, Math.round(width / 32) * 32)),
  height: Math.min(4096, Math.max(64, Math.round(height / 32) * 32)),
});

/**
 * Why the cube is greyed, '' when the maquette guides the take: `context` is what the Studio has in hand (its model,
 * whether it is a new video, its image of start, its ball), `status` what Moodix lacks (`{ lora, depth }`, each ''
 * when it is there), `scene` the scene of that image (its `error`).
 */
export function maquetteReason(context, status, scene = null) {
  const workflow = context?.workflow;
  if (workflow?.family !== 'ltx25') return MAQUETTE_SAID.model(workflow?.name || 'Ce modèle');
  if (context.other) return MAQUETTE_SAID.other;
  // (0.6.558, relecture B6) Its video is made without a guide (approve sends none): nothing is made for it.
  if (context.proposed) return MAQUETTE_SAID.proposed;
  if (!context.start) return MAQUETTE_SAID.noStart;
  // The engine refuses a guide with images of subjects (runner/pipelines/ltx25.py, check).
  if (context.subjects) return MAQUETTE_SAID.subjects;
  // Nothing moves in the scene: its guide would hold the camera still while the subject leaves.
  if (context.ball?.effect === 'follow') return MAQUETTE_SAID.follow;
  if (status?.lora) return status.lora;
  if (status?.depth) return status.depth;
  if (!context.ball) return MAQUETTE_SAID.noCamera;
  if (scene?.error) return scene.error;
  return '';
}

/**
 * (Lot 6) What the bubble of the camera's name says of a path over a scene, '' when nothing: a camera that goes
 * behind what the image shows (into the scene), or one that comes very near what it films. Never a limit.
 * `scene`: `{ info, depths }` (W × H, 0 where nothing is drawn); `poses` from posesOf.
 */
export function warning(scene, poses) {
  const { info, depths } = scene ?? {};
  if (!info || !depths || !poses?.length) return '';
  const { width, height } = info,
    tanY = Math.tan(rad(info.fov) / 2),
    tanX = (tanY * width) / height,
    points = [];
  for (let py = 0; py < height; py += SAMPLE)
    for (let px = 0; px < width; px += SAMPLE) {
      const z = depths[py * width + px];
      if (!(z > 0) || z >= info.far * 0.98) continue;
      const nx = ((px + 0.5) / width) * 2 - 1,
        ny = 1 - ((py + 0.5) / height) * 2;
      points.push([nx * tanX * z, ny * tanY * z, -z]);
    }
  const nearest = position => points.reduce((least, point) => Math.min(least, norm(sub(point, position))), Infinity);
  // Behind what the image shows where it looks: the depth of its pixel nearer than the camera.
  const inside = ([x, y, z]) => {
    const depth = -z;
    if (depth <= 0) return false;
    const nx = x / (depth * tanX),
      ny = y / (depth * tanY);
    if (Math.abs(nx) >= 1 || Math.abs(ny) >= 1) return false;
    const px = Math.min(width - 1, Math.floor(((nx + 1) / 2) * width)),
      py = Math.min(height - 1, Math.floor(((1 - ny) / 2) * height)),
      seen = depths[py * width + px];
    return seen > 0 && seen < info.far * 0.98 && depth > seen;
  };
  if (poses.some(pose => inside(pose.position))) return MAQUETTE_SAID.entering;
  if (!points.length) return '';
  const first = nearest(poses[0].position),
    step = Math.max(1, Math.floor(poses.length / 24)),
    least = Math.min(...poses.filter((_, index) => index % step === 0).map(pose => nearest(pose.position)));
  return least < NEAR * info.distance && least < NEARER * first ? MAQUETTE_SAID.near : '';
}

/** The frames of a guide as the server reads them (lib/maquette.mjs, readFrames): each its length, then its PNG. */
export function framesBody(pngs) {
  const parts = [];
  for (const png of pngs) {
    const length = new Uint8Array(4);
    new DataView(length.buffer).setUint32(0, png.byteLength, false);
    parts.push(length, png);
  }
  return new Blob(parts, { type: 'application/octet-stream' });
}

let three = null;
/** three.js, loaded once, the first time a scene is drawn. */
function loadThree() {
  three ??= import('/vendor/three.module.min.js').catch(error => {
    three = null;
    throw error;
  });
  return three;
}

/** One sheet of the scene: a vertex every STEP pixels along its ray from the camera of the image, cut at its jumps. */
function sheet(THREE, depths, width, height, info) {
  const tanY = Math.tan(rad(info.fov) / 2),
    tanX = (tanY * width) / height,
    cols = Math.floor((width - 1) / STEP) + 1,
    rows = Math.floor((height - 1) / STEP) + 1,
    position = new Float32Array(cols * rows * 3),
    depth = new Float32Array(cols * rows);
  for (let r = 0; r < rows; r++)
    for (let c = 0; c < cols; c++) {
      const px = c * STEP,
        py = r * STEP,
        z = depths[py * width + px],
        at = r * cols + c;
      depth[at] = z;
      const nx = ((px + 0.5) / width) * 2 - 1,
        ny = 1 - ((py + 0.5) / height) * 2;
      position.set([nx * tanX * z, ny * tanY * z, -z], at * 3);
    }
  const index = [];
  for (let r = 0; r < rows - 1; r++)
    for (let c = 0; c < cols - 1; c++) {
      const a = r * cols + c,
        b = a + 1,
        d = a + cols,
        e = d + 1,
        zs = [depth[a], depth[b], depth[d], depth[e]],
        lo = Math.min(...zs),
        hi = Math.max(...zs);
      if (lo <= 0) continue;
      if (hi / lo > JUMP && lo < info.far * 0.98) continue;
      index.push(a, d, b, b, d, e);
    }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(position, 3));
  geometry.setIndex(index);
  geometry.computeVertexNormals();
  return geometry;
}

/**
 * The scene of an image drawn in grey, at `width` × `height`: `{ draw(pose), canvas, lost, dispose() }`. Its light is
 * the one essai H gave its images (`face`: from the side of the camera, high on the left). `onLost()`: its drawing
 * was taken back (the card reset, the browser short of memory): `lost` is then true and it draws nothing any more.
 */
async function world(data, width, height, onLost = () => {}) {
  const THREE = await loadThree(),
    { info, depths } = data,
    D = info.distance;
  const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
  renderer.setPixelRatio(1);
  renderer.setSize(width, height, false);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(FOG);
  scene.fog = new THREE.Fog(FOG, 3 * D, 20 * D);
  scene.add(new THREE.HemisphereLight(0xe2e7ee, 0x7a7c80, 1.25));
  const subject = new THREE.Vector3().fromArray(info.subject ?? [0, 0, -D]),
    sun = new THREE.DirectionalLight(0xffffff, 2.4),
    back = new THREE.Vector3(-Math.sin(0.6), 0.75, Math.cos(0.6)).normalize().multiplyScalar(4 * D);
  // The camera of the image faces the subject from +Z: its turn is nought.
  back.applyMatrix4(new THREE.Matrix4().makeRotationY(Math.atan2(-subject.x, -subject.z)));
  sun.position.copy(subject).add(back);
  sun.target.position.copy(subject);
  scene.add(sun.target);
  sun.castShadow = true;
  sun.shadow.mapSize.set(4096, 4096);
  Object.assign(sun.shadow.camera, { left: -3 * D, right: 3 * D, top: 3 * D, bottom: -3 * D, near: 0.1 * D });
  sun.shadow.camera.far = 14 * D;
  sun.shadow.radius = 6;
  sun.shadow.blurSamples = 20;
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = (0.02 * D) / 4.4;
  scene.add(sun);
  const geometry = sheet(THREE, depths, info.width, info.height, info),
    material = new THREE.MeshStandardMaterial({ color: CLAY, roughness: 0.92, metalness: 0, side: THREE.DoubleSide }),
    mesh = new THREE.Mesh(geometry, material);
  mesh.castShadow = mesh.receiveShadow = true;
  scene.add(mesh);
  const camera = new THREE.PerspectiveCamera(info.fov, width / height, 0.01 * D, 400 * D),
    target = new THREE.Vector3();
  let disposed = false;
  renderer.domElement.addEventListener('webglcontextlost', event => {
    event.preventDefault();
    if (!disposed) onLost();
  });
  return {
    canvas: renderer.domElement,
    get lost() {
      return renderer.getContext().isContextLost();
    },
    draw(pose) {
      camera.fov = pose.fov;
      camera.updateProjectionMatrix();
      camera.position.fromArray(pose.position);
      camera.lookAt(target.fromArray(pose.target));
      camera.updateMatrixWorld();
      renderer.render(scene, camera);
    },
    dispose() {
      disposed = true;
      geometry.dispose();
      material.dispose();
      sun.shadow.map?.dispose();
      renderer.dispose();
      // The card is the video's: its memory given back at once.
      if (!renderer.getContext().isContextLost()) renderer.forceContextLoss();
    },
  };
}

/** Whether this browser draws in WebGL at all (a page without the card, a browser that refuses it). */
function webgl() {
  try {
    const canvas = document.createElement('canvas');
    return Boolean(canvas.getContext('webgl2') || canvas.getContext('webgl'));
  } catch {
    return false;
  }
}

/**
 * The maquette of the Studio. `api`, `node`, `icon`: the page's own; `context()`: what the Studio has in hand, read at
 * each use (`{ mode, workflow, other, start, ball, size, seconds, busy, conversationId }`); `onChange()`: draws the
 * Studio again (the scene came, the cube changed).
 */
export function createMaquette({ api, node, icon, context, onChange = () => {}, draw = world, canDraw = webgl }) {
  let status = null,
    statusAt = 0,
    statusAsked = null,
    scene = null,
    view = 'image',
    wantPlay = false,
    playing = null,
    preview = null,
    previewKey = '',
    moved = null,
    shownAt = 1;
  let canWebgl = typeof document === 'undefined' ? false : canDraw(),
    losses = 0;
  const
    screen = typeof document === 'undefined' ? null : node('div', 'maquette-ecran'),
    label = typeof document === 'undefined' ? null : node('span', 'studio-frame-label is-take', 'MAQUETTE'),
    line = typeof document === 'undefined' ? null : node('div', 'maquette-avance'),
    lineFill = typeof document === 'undefined' ? null : node('span');
  if (screen) {
    label.dataset.maquette = 'etiquette';
    line.append(lineFill);
    line.setAttribute('aria-hidden', 'true');
    screen.setAttribute('role', 'img');
    screen.setAttribute('aria-label', MAQUETTE_SAID.view);
    screen.onclick = () => play();
  }

  /** What Moodix lacks for it, read again at most every 20 s (a LoRA put in its folder meanwhile). */
  function readStatus() {
    if (statusAsked || (status && Date.now() - statusAt < 20000)) return;
    statusAsked = api('studio/maquette')
      .then(response => response.json())
      .then(found => {
        const changed = JSON.stringify(found) !== JSON.stringify(status);
        status = found;
        statusAt = Date.now();
        if (changed) onChange();
      })
      .catch(() => {
        statusAt = Date.now();
      })
      .finally(() => {
        statusAsked = null;
      });
  }
  const keyOf = (start, size) => JSON.stringify([start.source, size.width, size.height]);
  /** The scene of the image of start at that size, asked once (the engine keeps it: asked again, it is read back). */
  function ask(ctx, size = sceneSize(ctx.size)) {
    const key = keyOf(ctx.start, size);
    if (scene?.key === key && !(scene.retry && !scene.loading)) return scene.ready;
    const asked = { key, data: null, error: '', loading: true, at: Date.now() };
    asked.ready = (async () => {
      try {
        const made = await (
          await api('studio/scene', { conversationId: ctx.conversationId ?? '', source: ctx.start.source, ...size })
        ).json();
        const bytes = await (await api('studio/scene/' + made.key)).arrayBuffer();
        if (bytes.byteLength !== 4 * made.width * made.height) throw Error(MAQUETTE_SAID.failed);
        asked.data = { info: made.info, depths: new Float32Array(bytes) };
      } catch (error) {
        // (The engine not ready yet: said, and asked again at the next gesture.)
        asked.error = error?.message || MAQUETTE_SAID.failed;
        asked.retry = error?.status === 503;
      } finally {
        asked.loading = false;
        if (scene === asked) onChange();
      }
      return asked;
    })();
    scene = asked;
    return asked.ready;
  }
  /** Why the cube is greyed now ('' when it guides the take), and whether its scene is being made. */
  function state(ctx = context()) {
    if (ctx.mode !== 'video') return { reason: 'off', preparing: false };
    readStatus();
    let reason = maquetteReason(ctx, status);
    if (!reason && !status) return { reason: MAQUETTE_SAID.preparing, preparing: true, waiting: true };
    if (!reason && !canWebgl) reason = MAQUETTE_SAID.noWebgl;
    // Its scene made by itself, as soon as there is an image to make it from (the camera may come after).
    const ready = !maquetteReason({ ...ctx, ball: ctx.ball ?? {} }, status) && canWebgl;
    if (ready && ctx.size && !ctx.busy) {
      const key = keyOf(ctx.start, sceneSize(ctx.size));
      // (The engine was not ready: asked again a few seconds later, when the Studio is drawn again.)
      if (scene?.key !== key || (scene.retry && !scene.loading && Date.now() - scene.at > 5000)) void ask(ctx);
    }
    const current = ctx.size && ctx.start && scene?.key === keyOf(ctx.start, sceneSize(ctx.size)) ? scene : null;
    if (!reason && current?.error) reason = current.error;
    return { reason, preparing: ready && Boolean(current?.loading), scene: current };
  }

  /** The take guided by the maquette: what generate needs to draw its guide, or null (the camera's words then). */
  function lit(ctx = context()) {
    const now = state(ctx);
    if (now.reason || now.waiting) return null;
    return { source: ctx.start.source, ball: ctx.ball, conversationId: ctx.conversationId ?? '' };
  }

  // The cube and the frame drawn last: set again in place by a gesture on the ball, the scene come, the camera
  // switched (refresh), never by drawing the Studio again (the drag and the focus on the ball would be lost).
  let tabs = null,
    shownFrame = null;
  /**
   * The cube of the maquette: pressed, the screen shows the maquette, the movement of the camera played on it; pressed
   * again, the image. Greyed with why in its bubble. (0.6.893, Léo le 13/12) One button in the window of the camera, whose
   * movement it shows (studio.mjs, cameraBlock): it was two icons at the top right of the screen, the image | the maquette.
   */
  function views(ctx = context()) {
    const now = state(ctx);
    if (now.reason === 'off') {
      tabs = null;
      return null;
    }
    const cube = node('button', 'maquette-vue-tab'),
      bar = node('div', 'generation-progress maquette-vue-bar');
    bar.setAttribute('aria-hidden', 'true');
    bar.append(node('span'));
    cube.type = 'button';
    cube.onclick = () => {
      if (cube.getAttribute('aria-disabled') === 'true') return;
      view = view === 'maquette' ? 'image' : 'maquette';
      if (view === 'maquette') wantPlay = true;
      else stop();
      refresh();
    };
    // (The cube of the mock-up, i-cube among the icons of index.html.)
    cube.append(icon('cube'), bar);
    cube.dataset.maquette = 'cube';
    tabs = { cube, bar };
    paintTabs(now, ctx);
    return cube;
  }
  function paintTabs(now, ctx) {
    if (!tabs) return;
    const off = Boolean(now.reason) || now.preparing,
      shown = !off && view === 'maquette',
      tip = now.preparing ? MAQUETTE_SAID.preparing : now.reason || (shown ? MAQUETTE_SAID.image : MAQUETTE_SAID.view);
    tabs.cube.dataset.tip = tip;
    tabs.cube.setAttribute('aria-label', tip);
    tabs.cube.setAttribute('aria-pressed', String(shown));
    if (ctx.busy || off) tabs.cube.setAttribute('aria-disabled', 'true');
    else tabs.cube.removeAttribute('aria-disabled');
    tabs.bar.hidden = !now.preparing;
  }

  /** The maquette over the frame of the screen when it is the view chosen (the frame drawn with the Studio). */
  function place(frame, ctx = context()) {
    shownFrame = frame ?? null;
    const now = state(ctx);
    if (!screen || !frame || view !== 'maquette' || now.reason || now.preparing || !now.scene?.data || ctx.busy) {
      if (view === 'maquette' && (now.reason || ctx.busy)) view = 'image';
      stop();
      detach();
      // (0.6.558, relecture B7) Its view left (another mode, the image): its drawing and its shadow given back to
      // the card, shared with the engine and the chat model; drawn again when the cube is chosen again.
      if (view !== 'maquette') forget();
      return;
    }
    frame.classList.add('maquette-has-decor');
    if (screen.parentNode !== frame) frame.append(screen, label);
    if (!screen.contains(line)) screen.append(line);
    void show(now.scene, ctx, frame);
  }
  function detach() {
    if (!screen?.parentNode) return;
    screen.parentNode.classList?.remove('maquette-has-decor');
    screen.remove();
    label.remove();
  }
  /** The icons and the screen set again as things are now (a gesture, the camera switched, the scene come). */
  function refresh() {
    const ctx = context(),
      now = state(ctx);
    if (now.reason === 'off') return;
    paintTabs(now, ctx);
    if (shownFrame?.isConnected) place(shownFrame, ctx);
  }

  /** The preview drawn at the size of the screen, its last frame shown, or the movement played when asked. */
  async function show(current, ctx, frame) {
    // (Its width is set on it by the Studio before it is in the page.)
    const across = parseFloat(frame.style.width) || frame.getBoundingClientRect?.().width || 0,
      scale = Math.min(2, globalThis.devicePixelRatio || 1),
      info = current.data.info,
      width = Math.max(64, Math.min(info.width, Math.round((across || info.width / 2) * scale))),
      height = Math.max(36, Math.round((width * info.height) / info.width)),
      key = current.key + '|' + width + 'x' + height;
    try {
      if (previewKey !== key) {
        preview?.dispose();
        preview = null;
        previewKey = key;
        const made = await draw(current.data, width, height, () => lostPreview(key));
        // (Another size asked meanwhile: this one goes, its memory given back.)
        if (previewKey !== key) return made.dispose();
        preview = made;
        screen.replaceChildren(preview.canvas, line);
      } else if (!preview) {
        // (Being made by the call before, which shows it.)
        return;
      } else if (!screen.contains(preview.canvas)) screen.replaceChildren(preview.canvas, line);
    } catch {
      previewKey = '';
      // (Drawn again after its drawing was taken back: the browser may not give a new one at once.)
      if (losses) retry();
      return;
    }
    const poses = posesOf(ctx.ball, info, framesOf(ctx.seconds));
    if (wantPlay) {
      wantPlay = false;
      play(poses);
    } else if (!playing) {
      preview.draw(poses[Math.min(poses.length - 1, Math.round(shownAt * (poses.length - 1)))]);
      lineFill.style.width = shownAt * 100 + '%';
    }
  }

  /**
   * The drawing of the preview taken back by the browser (the card reset, short of memory): drawn again in a new one,
   * a few times at most; after that the cube is greyed (« ce navigateur ne dessine pas la maquette »).
   */
  function lostPreview(key) {
    if (previewKey !== key) return;
    stop();
    const gone = preview;
    preview = null;
    previewKey = '';
    screen.replaceChildren(line);
    try {
      gone?.dispose();
    } catch {}
    retry();
  }
  function forget() {
    const gone = preview;
    preview = null;
    previewKey = '';
    if (!gone) return;
    screen.replaceChildren(line);
    try {
      gone.dispose();
    } catch {}
  }
  function retry() {
    if (++losses > 4) {
      canWebgl = false;
      return refresh();
    }
    setTimeout(refresh, 600 * losses);
  }

  /** The movement played once, at 24 frames a second, then held on its end. */
  function play(poses) {
    const ctx = context(),
      info = scene?.data?.info;
    if (!preview || !info || !ctx.ball) {
      wantPlay = true;
      return;
    }
    poses ??= posesOf(ctx.ball, info, framesOf(ctx.seconds));
    stop();
    const began = performance.now(),
      run = { id: 0 };
    playing = run;
    const tick = () => {
      if (playing !== run || !preview) return;
      const index = Math.min(poses.length - 1, Math.floor(((performance.now() - began) / 1000) * FPS));
      preview.draw(poses[index]);
      shownAt = poses.length > 1 ? index / (poses.length - 1) : 1;
      lineFill.style.width = shownAt * 100 + '%';
      if (index < poses.length - 1) run.id = requestAnimationFrame(tick);
      else playing = null;
    };
    tick();
  }
  function stop() {
    if (playing) cancelAnimationFrame(playing.id);
    playing = null;
  }
  /** A gesture on the ball: the movement played once the hand is still (a quarter of a second). */
  function gesture() {
    clearTimeout(moved);
    moved = setTimeout(() => {
      const ctx = context();
      if (lit(ctx)) {
        view = 'maquette';
        wantPlay = true;
        shownAt = 1;
      }
      moved = null;
      refresh();
    }, 250);
  }

  /** What the bubble of the camera's name says (lot 6), '' when nothing: only when the maquette guides the take. */
  function cameraWarning(ctx = context()) {
    const now = state(ctx);
    if (now.reason || !now.scene?.data || !ctx.ball) return '';
    const key = JSON.stringify([now.scene.key, ctx.ball, ctx.seconds]);
    if (warned.key !== key)
      warned = { key, said: warning(now.scene.data, posesOf(ctx.ball, now.scene.data.info, framesOf(ctx.seconds))) };
    return warned.said;
  }
  let warned = { key: '', said: '' };
  /**
   * What the block of the camera says of its ball (public/camera-gesture.mjs, cameraFor): with the maquette, every
   * movement is made (state 'ok', the name in white), amber with the bubble of the warning (lot 6).
   */
  function camera(said, on) {
    const ctx = context();
    if (!on || ctx.mode !== 'video' || !lit(ctx)) return said;
    const why = cameraWarning(ctx);
    return { ...said, state: why ? 'warn' : 'ok', why };
  }

  /**
   * The guide of a proposal, drawn at its size and its length and given to it (lib/tool-runtime.mjs, attachGuide):
   * `asked` is what lit() gave when it was asked. The preview's memory on the card is given back first.
   */
  async function guide(proposed, asked, { signal } = {}) {
    const parameters = proposed.plan?.parameters ?? {},
      { width, height, frames } = parameters;
    if (![width, height, frames].every(Number.isInteger)) throw Error(MAQUETTE_SAID.failed);
    stop();
    preview?.dispose();
    preview = null;
    previewKey = '';
    const size = sceneSize({ width, height }),
      ctx = { ...context(), start: { source: asked.source }, conversationId: asked.conversationId },
      made = await ask(ctx, size);
    if (!made?.data) throw Error(made?.error || MAQUETTE_SAID.failed);
    signal?.throwIfAborted();
    const drawn = await draw(made.data, width, height),
      pngs = [];
    try {
      for (const pose of posesOf(asked.ball, made.data.info, frames)) {
        signal?.throwIfAborted();
        drawn.draw(pose);
        const blob = await new Promise(done => drawn.canvas.toBlob(done, 'image/png'));
        // (Its drawing taken back meanwhile: blank frames would guide the take; it is not sent.)
        if (!blob || drawn.lost) throw Error(MAQUETTE_SAID.failed);
        pngs.push(new Uint8Array(await blob.arrayBuffer()));
      }
    } finally {
      drawn.dispose();
    }
    return (
      await api('studio/guide', framesBody(pngs), {
        raw: true,
        headers: { 'X-Request-Id': proposed.requestId, 'X-Camera': JSON.stringify(asked.ball ?? null) },
        ...(signal ? { signal } : {}),
      })
    ).json();
  }

  return { views, place, refresh, lit, gesture, camera, cameraWarning, guide, state };
}
