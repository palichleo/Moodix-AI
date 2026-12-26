/**
 * (0.6.653) The pieces of the room in Paramètres › Interface (parametres-refonte-maquette.md, « Interface », that Léo
 * finds perfect).
 *
 * - FOND: each room is a small screen of Axolithe in its colours (its bar, a bubble, the box and its accent), drawn
 *   with the room's own colours (axolithe.css, `.room-sample[data-room]`, the same rules as the page's).
 * - ÉCLAIRAGE: each choice is the same small scene lit its way: the last take (its light, the one of the page, and
 *   its sources), the iridescent light, or the two that flow (vivant/fond.css).
 * - GRAIN ET FILTRES: a live preview, the grain layer of the page over it (the same tile, dose, blend, motion and
 *   centre); still when the system asks for less motion (axolithe.css).
 *
 * Each piece is a real button: a radio of its group, its name under it, reachable at the keyboard.
 */
const ROOM_NAMES = {
  salle: 'Salle',
  ecran: 'Écran éteint',
  nuit: 'Nuit américaine',
  velours: 'Velours',
  tirage: 'Tirage',
  lavande: 'Lavande',
};
const LIGHTING_NAMES = { essence: 'Essence', anodisee: 'Anodisée', irisee: 'Irisée', prise: 'Dernière prise' };

/** The light of the last take on the page (room.mjs, `.room-glow`): what « Dernière prise » shows, or nothing. */
function takeLight(doc = globalThis.document) {
  const glow = doc?.querySelector?.('.room .room-glow');
  return glow && !glow.hidden && glow.getAttribute?.('src') ? glow.getAttribute('src') : '';
}

/** The small screen of Axolithe in the colours of a room. */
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
  } else scene.append(node('i', lighting === 'irisee' ? 'light-scene-iris' : 'light-scene-matiere is-' + lighting));
  box.append(node('b'));
  scene.append(node('i', 'light-scene-bubble'), box);
  button.append(scene, node('span', 'room-piece-name', name));
  return button;
}

/** The scenes of « Fond »: Essence · Anodisée · Irisée · Dernière prise. */
export function lightingScenes(node, lightings, current, pick, tips = {}) {
  return lightings.map(id => {
    const button = lightScene(node, { lighting: id, name: LIGHTING_NAMES[id], chosen: current === id, tip: tips[id] });
    button.onclick = () => pick(id);
    return button;
  });
}
