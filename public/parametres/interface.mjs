/**
 * Paramètres, Interface : le fond (Essence, Anodisée, Irisée, Dernière prise), la teinte de la salle, le grain et ses
 * filtres, les sources de lumière de la dernière prise. Chaque choix se voit tout de suite (room.mjs, applyRoom) et
 * s'enregistre seul (`onChange`). « Réglages d'origine » remet les siens, pas le watermark, qui est dans Création.
 *
 * Le watermark des films exportés (Aucun, L'Éclipse, L'Éclipse et le nom) se garde avec ces préférences : sa rangée et
 * ses trois images vivent dans la page Création.
 */
import { choix } from '../composants/choix.mjs';
import { glissiere } from '../composants/glissiere.mjs';
import { interrupteur } from '../composants/interrupteur.mjs';
import { eteindre } from '../composants/noeud.mjs';
import { DEFAULTS, FILTERS, LIGHTINGS, LIGHTS, ROOMS, applyRoom, roomSettings } from '../room.mjs';
import { lightingScenes, roomScreen } from '../room-pieces.mjs';
import { WATERMARKS, WATERMARK_DEFAULT, WATERMARK_NAMES, watermarkSetting } from '../watermark.mjs';

export const NO_GRAIN = 'Sans grain : activez-le pour le régler';
export const SANS_SOURCES = 'Les sources ne valent que pour le fond « Dernière prise »';
const MOTION_NAMES = { fige: 'Figé', 24: '24 i/s' };
const LIGHT_WORDS = { plusieurs: 'Plusieurs', une: 'Une', discret: 'Discret' };
const FILTER_NAMES = { diffusion: 'Diffusion', lumiere: 'Lumière', centre: 'Centre clair' };

export function setupInterfaceSettings({
  $,
  node,
  api,
  root = globalThis.document?.documentElement,
  onChange = () => {},
}) {
  let saved = roomSettings(),
    current = roomSettings(),
    savedMark = WATERMARK_DEFAULT,
    mark = WATERMARK_DEFAULT;
  const same = (a, b) => JSON.stringify(roomSettings(a)) === JSON.stringify(roomSettings(b));

  // Les pièces, faites une fois ; « paint » n'a plus qu'à les mettre à jour : le clavier ne les perd pas.
  const grain = interrupteur({ nom: 'Grain', change: oui => change({ grain: oui ? 'poudre' : 'aucun' }) }),
    dose = glissiere({
      nom: 'Dose',
      max: 100,
      pas: 5,
      dit: valeur => valeur + ' %',
      // Suivi sur la page pendant qu'on tire, gardé une fois lâché.
      bouge: valeur => change({ dose: valeur }, mark, { moving: true }),
      garde: () => onChange(),
    }),
    motion = choix({
      nom: 'Mouvement du grain',
      choix: ['fige', '24'].map(id => ({ id, mot: MOTION_NAMES[id] })),
      change: id => change({ motion: id }),
    }),
    light = choix({
      nom: 'Sources de lumière',
      choix: LIGHTS.map(id => ({ id, mot: LIGHT_WORDS[id] })),
      change: id => change({ light: id }),
    });
  const filters = FILTERS.map(id => {
    const chip = node('button', '', FILTER_NAMES[id]);
    chip.type = 'button';
    chip.onclick = () => {
      if (chip.getAttribute('aria-disabled') === 'true') return;
      change({
        filters: current.filters.includes(id) ? current.filters.filter(name => name !== id) : [...current.filters, id],
      });
    };
    return chip;
  });
  grain.id = 'room-grain';
  dose.saisie.id = 'room-dose';
  motion.id = 'room-motion';
  light.id = 'room-light';
  $('room-grain-slot').replaceChildren(grain);
  $('room-dose-slot').replaceChildren(dose);
  $('room-motion-slot').replaceChildren(motion);
  $('room-light-slot').replaceChildren(light);
  $('room-filters').replaceChildren(...filters);

  /** Une rangée de choix du watermark (l'ancien dessin de la page Création). */
  function segments(box, names, list, value, pick) {
    box.replaceChildren(
      ...list.map(id => {
        const choice = node('button', 'settings-segment', names[id]);
        choice.type = 'button';
        choice.setAttribute('role', 'radio');
        choice.setAttribute('aria-checked', String(String(value) === String(id)));
        choice.onclick = () => pick(id);
        return choice;
      }),
    );
    box.setAttribute('aria-disabled', 'false');
  }
  /** L'image d'un watermark : le même crépuscule, la marque posée comme le moteur la pose. */
  function picture(id) {
    const frame = node('span', 'watermark-frame');
    if (id !== 'aucun') {
      const laid = node('img', 'watermark-mark');
      laid.src = `/assets/watermark-${id}.svg`;
      laid.alt = '';
      laid.draggable = false;
      frame.append(laid);
    }
    return frame;
  }
  function paintWatermark() {
    const box = $('watermark-choices');
    segments(box, WATERMARK_NAMES, WATERMARKS, mark, id => change({}, id));
    [...box.children].forEach((choice, at) => (choice.dataset.watermark = WATERMARKS[at]));
    $('watermark-examples')?.replaceChildren(
      ...WATERMARKS.map(id => {
        const example = node('button', 'watermark-example');
        example.type = 'button';
        example.dataset.watermark = id;
        example.setAttribute('aria-label', 'Exemple : ' + WATERMARK_NAMES[id]);
        example.setAttribute('aria-pressed', String(mark === id));
        example.title = WATERMARK_NAMES[id];
        example.append(picture(id));
        example.onclick = () => change({}, id);
        return example;
      }),
    );
  }
  function paint() {
    $('room-lighting').replaceChildren(
      ...lightingScenes(node, LIGHTINGS, current.lighting, lighting => change({ lighting })),
    );
    $('room-choices').replaceChildren(
      ...ROOMS.map(id => {
        const choice = roomScreen(node, id, current.room === id);
        choice.onclick = () => change({ room: id });
        return choice;
      }),
    );
    const none = current.grain === 'aucun';
    grain.mettre(!none);
    dose.mettre(current.dose);
    dose.eteindre(none ? NO_GRAIN : '');
    motion.mettre(current.motion);
    for (const item of motion.children) eteindre(item, none ? NO_GRAIN : '');
    filters.forEach((chip, at) => {
      chip.setAttribute('aria-pressed', String(current.filters.includes(FILTERS[at])));
      eteindre(chip, none ? NO_GRAIN : '');
    });
    light.mettre(current.light);
    for (const item of light.children) eteindre(item, current.lighting === 'prise' ? '' : SANS_SOURCES);
    paintWatermark();
  }
  /** La pièce redessinée qui avait le clavier, pour le lui rendre. */
  function held() {
    const active = globalThis.document?.activeElement;
    for (const id of ['room-choices', 'room-lighting', 'watermark-choices', 'watermark-examples']) {
      const at = active ? [...($(id)?.children ?? [])].indexOf(active) : -1;
      if (at >= 0) return () => $(id).children[at]?.focus?.();
    }
    return null;
  }
  function change(patch, watermark = mark, { moving = false } = {}) {
    current = roomSettings({ ...current, ...patch });
    mark = watermarkSetting(watermark);
    if (root) applyRoom(current, root);
    const back = held();
    paint();
    back?.();
    if (!moving) onChange();
  }
  if ($('room-reset')) $('room-reset').onclick = () => change({ ...DEFAULTS, filters: [...DEFAULTS.filters] });

  return {
    /** La salle et le watermark gardés (les préférences), mis sur la page. */
    load(value, watermark) {
      saved = roomSettings(value);
      current = roomSettings(value);
      savedMark = mark = watermarkSetting(watermark);
      if (root) applyRoom(current, root);
      paint();
    },
    dirty: () => !same(current, saved) || mark !== savedMark,
    /** Gardés avec les autres préférences : ce qui a changé. Rend les préférences gardées, ou null. */
    async save() {
      const changed = {
        ...(same(current, saved) ? {} : { room: current }),
        ...(mark === savedMark ? {} : { watermark: mark }),
      };
      if (!Object.keys(changed).length) return null;
      const { preferences } = await (await api('preferences', changed)).json();
      if ('room' in changed) saved = roomSettings(preferences.room);
      if ('watermark' in changed) savedMark = watermarkSetting(preferences.watermark);
      return preferences;
    },
    /** Ce qui est gardé, de nouveau sur la page (un enregistrement refusé). */
    revert() {
      current = roomSettings(saved);
      mark = savedMark;
      if (root) applyRoom(current, root);
      paint();
    },
  };
}
