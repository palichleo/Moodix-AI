/**
 * « Changer la caméra » d’une prise déjà faite : une vidéo filmée à nouveau, une image vue d’un autre angle.
 */
import { ballOf } from '../../camera-gesture.mjs';
import { orbitBounds, orbitDraft, orbitRefusal, refilmSaid, refilmSizes, refilmStart } from '../../camera-orbit.mjs';
import { clipSeconds } from '../../take-length.mjs';
import { sizeKey } from '../valeurs.mjs';

export function refilmer(studio) {
  const {
    etat, $, node, drafts, barLine, render, leaveLook, setMode, current, choose, setCamera, cameraKind, modeleQui,
    takesImages, load, refilming,
  } = studio;
  /**
   * (0.6.211, LOTS.md, lot 14; capture 95) The camera, a piece of the plateau once added by « Ajouter »: its
   * case with its sign, its word, and under it its small window: « Mouvement » and « Vitesse », two closed
   * lists (public/camera.mjs), the English sentence the application adds after the prompt for that choice
   * (« Ajouté au prompt : »), and « Retirer ». It has no file: nothing is dropped on it nor carried from it.
   * The prompt of the Studio stays as it is written: the sentence is added where the take is made (the
   * server), and shown here so that nothing goes to the model unseen.
   * `off`: kept from a model that takes it (LTX 2.5, Wan 2.2) under one that does not: greyed, why on a
   * click, its × to take it away.
   */
  // (0.6.240, maquette du 22/11) The camera of a clip placed again by hand, then the clip filmed again from
  // there by a model made for it (verb `refilm_video`). The clip is the one of `extending`, whose camera is
  // changed in place of being continued (refilming); the rules of the poses are in public/camera-orbit.mjs.
  /** What the tool of the model in hand holds, and its draft, made at the first look and kept within it. */
  function orbitState(workflow) {
    const bounds = orbitBounds(workflow?.refilm),
      draft = drafts.video;
    // (The same object from one drawing to the next: the plateau sets it in place.)
    draft.orbit = draft.orbit ? Object.assign(draft.orbit, orbitDraft(draft.orbit, bounds)) : orbitDraft(null, bounds);
    return { bounds, state: draft.orbit };
  }
  /**
   * Why the camera in hand is not made, '' when it is: out of what the model learnt, or too near the one of the
   * clip (public/camera-orbit.mjs). « Changer la caméra » is greyed meanwhile and says it; the server refuses
   * the same. (0.6.250) Never for a clip large or long: its size is chosen, and what is long is said, not refused.
   */
  function refilmRefusal(workflow) {
    const { bounds, state } = orbitState(workflow);
    return orbitRefusal(state, bounds);
  }
  /**
   * (0.6.250) The size the clip is filmed again at: the sizes offered for it (those of its format up to its
   * own), its length, and the one chosen, kept with the camera while the clip is the same. Another clip starts
   * from the largest this computer films again without being long (refilmStart).
   */
  function refilmChoice(workflow) {
    const { bounds, state } = orbitState(workflow),
      output = etat.extending?.outputs?.[0] ?? {},
      made = etat.extending?.parameters ?? {},
      seconds = clipSeconds(made),
      sizes = refilmSizes({ width: output.width ?? made.width, height: output.height ?? made.height });
    if (state.clip !== etat.extending?.id || !sizes.some(size => sizeKey(size) === state.size)) {
      const start = refilmStart(sizes, seconds, bounds);
      state.clip = etat.extending?.id;
      state.size = start ? sizeKey(start) : '';
    }
    return { bounds, state, sizes, seconds, size: sizes.find(size => sizeKey(size) === state.size) ?? null };
  }
  /**
   * (0.6.250) Its bar among the settings: « Résolution », then what that size costs under it. How long this
   * computer would take when it has made a change of camera before; a warning when that is long, or when it
   * never made one and the size is above the one advised. A warning only: every size is made.
   */
  function refilmBlock(workflow) {
    const choice = refilmChoice(workflow),
      { sizes, state } = choice;
    if (!sizes.length) return null;
    const block = node('div', 'studio-set-block studio-set-shape studio-refilm-size'),
      said = node('p', 'studio-refilm-said'),
      tell = () => {
        const now = refilmSaid(sizes.find(size => sizeKey(size) === state.size), sizes, choice.seconds, choice.bounds);
        said.textContent = now.text;
        said.hidden = !now.text;
        said.dataset.warn = String(now.warn);
      },
      line = barLine('Résolution', {
        key: 'refilm-size',
        count: sizes.length,
        index: Math.max(
          0,
          sizes.findIndex(size => sizeKey(size) === state.size),
        ),
        share: place => (sizes.length > 1 ? place / (sizes.length - 1) : 1),
        text: place => `${sizes[place].width} × ${sizes[place].height}`,
        onInput: place => {
          state.size = sizeKey(sizes[place]);
          tell();
        },
        notches: true,
      });
    line.title = 'La vidéo est ramenée à cette taille avant d’être refilmée. Plus grand : plus long.';
    said.setAttribute('role', 'status');
    tell();
    block.append(line, said);
    return block;
  }
  /**
   * A continuation left, by its × and by « Retirer »: a new video, as « Annuler » of the banner did. (0.6.322) Nor filmed
   * again any more: left by its × on « Changer la caméra », a continuation of the same clip followed from the Chat
   * afterwards was shown « À refilmer ».
   */
  function leaveRefilm() {
    etat.extending = null;
    etat.refilmId = null;
    etat.pieceOpen = null;
    render();
  }
  /**
   * (0.6.600, his choice 13 of 04/12) « Changer la caméra » of an image: the page Image with Qwen Image Edit (the model
   * of the images that turns the view, camera.mjs ANGLE_FAMILIES), the image in « À modifier », the camera on and its
   * plateau open. « Modifier » with the camera, as one would do it by hand.
   */
  function reangleImage(record) {
    const model = turner();
    etat.finishing = null;
    leaveLook();
    setMode('image');
    if (current()?.id !== model.id) choose(model.id);
    studio.putCreation(record, 'source', 0);
    const draft = drafts.image,
      workflow = current();
    if (!draft.camera && workflow?.camera) setCamera(draft.cameraLast ?? { ball: ballOf(null) }, cameraKind(workflow));
    etat.advanced = false;
    etat.pieceOpen = null;
    etat.cameraOpen = etat.tableFocus = Boolean(workflow?.camera);
    render();
  }
  /** (0.6.600) The model of the images that turns the view of an image (Qwen Image Edit), when one is ready here. */
  const turner = () => modeleQui('image', item => item.camera === 'turn' && takesImages(item, 'source'));
  /** (0.6.240) « Changer la caméra »: the same clip filmed again from a camera placed by hand, with a model made for it. */
  function refilmTake(record) {
    // Made in Vidéo, as a continuation is: the clip takes the place of the start of a new video.
    if (etat.mode !== 'video') setMode('video');
    etat.extending = record;
    etat.finishing = null;
    etat.refilmId = record.id;
    etat.failure = '';
    // Its plateau is there at once: it is what the action is for.
    etat.pieceOpen = null;
    etat.tableFocus = true;
    render();
    // (0.6.251) After a change of camera made here: its tools read again, for the time it took (the bar
    // of the size says it), then drawn with them while the clip is still the one in hand.
    if (etat.toolsStale)
      void load()
        .then(() => {
          if (refilming() && etat.extending?.id === record.id && !etat.working) render();
        })
        .catch(() => {});
    $('studio-view')?.scrollTo?.({ top: 0, behavior: 'smooth' });
  }
  return { orbitState, refilmRefusal, refilmChoice, refilmBlock, leaveRefilm, reangleImage, turner, refilmTake };
}
