/**
 * (0.6.653) The pieces of the room, drawn once for the two places that show them (parametres-refonte-maquette.md,
 * « Interface », that Léo finds perfect): Paramètres › Interface, and « Choisissez votre salle » of the first launch
 * (first-launch.mjs), so that they can no longer differ.
 *
 * - FOND: each room is a small screen of Moodix in its colours (its bar, a bubble, the box and its accent), drawn
 *   with the room's own colours (moodix.css, `.room-sample[data-room]`, the same rules as the page's).
 * - ÉCLAIRAGE: each choice is the same small scene lit its way: the last take (its light, the one of the page, and
 *   its sources: several, one, discreet) or the iridescent light.
 * - GRAIN ET FILTRES: a live preview, the grain layer of the page over it (the same tile, dose, blend, motion and
 *   centre); still when the system asks for less motion (moodix.css).
 *
 * Each piece is a real button: a radio of its group, its name under it, reachable at the keyboard.
 */
export const ROOM_NAMES = {
  salle: 'Salle',
  ecran: 'Écran éteint',
  nuit: 'Nuit américaine',
  velours: 'Velours',
  tirage: 'Tirage',
  lavande: 'Lavande',
};
export const LIGHTING_NAMES = { prise: 'Dernière prise', irisee: 'Irisée' };
export const LIGHT_NAMES = { plusieurs: 'Plusieurs sources', une: 'Une source', discret: 'Discret' };

/** The light of the last take on the page (room.mjs, `.room-glow`): what « Dernière prise » shows, or nothing. */
function takeLight(doc = globalThis.document) {
  const glow = doc?.querySelector?.('.room .room-glow');
  return glow && !glow.hidden && glow.getAttribute?.('src') ? glow.getAttribute('src') : '';
}

/** The small screen of Moodix in the colours of a room. */
export function roomScreen(node, id, chosen) {
  const button = node('button', 'room-screen'),
    mini = node('span', 'room-mini room-sample'),
    box = node('i', 'room-mini-box');
  button.type = 'button';
  button.dataset.room = id;
  button.setAttribute('role', 'radio');
  button.setAttribute('aria-checked', String(chosen));
  mini.dataset.room = id;
  mini.setAttribute('aria-hidden', 'true');
  box.append(node('b'));
  mini.append(node('i', 'room-mini-bar'), node('i', 'room-mini-bubble'), box);
  button.append(mini, node('span', 'room-piece-name', ROOM_NAMES[id]));
  return button;
}

/**
 * The same small scene lit one way: `lighting` « prise » (the last take, with its `light` sources) or « irisee ».
 * The scene of a source shows its strength and its vignette, as room.mjs gives them to the page.
 */
export function lightScene(node, { lighting, light = 'plusieurs', name, chosen, tip = '' }) {
  const button = node('button', 'light-choice'),
    scene = node('span', 'light-scene'),
    box = node('i', 'light-scene-box');
  button.type = 'button';
  button.setAttribute('role', 'radio');
  button.setAttribute('aria-checked', String(chosen));
  if (tip) button.title = tip;
  scene.dataset.lighting = lighting;
  scene.dataset.light = light;
  scene.setAttribute('aria-hidden', 'true');
  if (lighting === 'prise') {
    const src = takeLight(),
      take = node('img', 'light-scene-take');
    take.alt = '';
    take.draggable = false;
    if (src) take.src = src;
    else take.hidden = true;
    scene.append(take, node('i', 'light-scene-halo'), node('i', 'light-scene-beam'), node('i', 'light-scene-vignette'));
  } else scene.append(node('i', 'light-scene-iris'));
  box.append(node('b'));
  scene.append(node('i', 'light-scene-bubble'), box);
  button.append(scene, node('span', 'room-piece-name', name));
  return button;
}

/** The scenes of « Lumière »: Dernière prise · Irisée. */
export function lightingScenes(node, lightings, current, pick, tips = {}) {
  return lightings.map(id => {
    const button = lightScene(node, { lighting: id, name: LIGHTING_NAMES[id], chosen: current === id, tip: tips[id] });
    button.onclick = () => pick(id);
    return button;
  });
}

/** The scenes of « Sources »: Plusieurs · Une · Discret, faded and out of reach with the iridescent light. */
export function sourceScenes(node, lights, current, pick, off) {
  return lights.map(id => {
    const button = lightScene(node, { lighting: 'prise', light: id, name: LIGHT_NAMES[id], chosen: current === id });
    button.disabled = off;
    button.onclick = () => pick(id);
    return button;
  });
}

/**
 * The live preview of the grain: the room and its light, a bubble and the box, and over them the grain layer of the
 * page (its tile, dose, blend, motion and centre are those `applyRoom` puts on the page).
 */
export function grainPreview(node) {
  const preview = node('span', 'grain-preview'),
    box = node('i', 'light-scene-box');
  preview.setAttribute('aria-hidden', 'true');
  box.append(node('b'));
  preview.append(
    node('i', 'grain-preview-light'),
    node('i', 'light-scene-iris'),
    node('i', 'light-scene-bubble'),
    box,
    node('i', 'grain-preview-grain'),
  );
  return preview;
}
