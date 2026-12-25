/**
 * La prise de la bobine posée dans le panneau, et ce qu’on y change renvoyé à la bobine.
 */
import { lookOfElement } from '../valeurs.mjs';

export function panneauDeLaBobine(studio) {
  const {
    etat, node, notice, montage, elementSaid, draftSaid, drafts, render, elementDraft, KEPT_DRAFT, continuedOf,
    lookAtBobine, lookAt, locked, chooseMode, current, chooseFormat, button, soundLength, extrasOf, takeLength,
    picturesOf,
  } = studio;
  let syncTimer = 0;
  /**
   * (0.6.600) The take to create chosen on the timeline, told by the bobine (onElement): set in the panel. Told again
   * when it changed there (an image dropped on its track, its length pulled, its text written by Moodix AI): the panel
   * follows it, unless it is what the panel itself sent. Null: it is gone (made, taken away, undone), the panel is free
   * again.
   */
  function bindElement(id) {
    const element = id ? montage.element(id) : null;
    if (!element) return void (etat.bound && letElementGo());
    etat.slotFor = null;
    if (etat.bound?.id === id) {
      etat.bound.element = element;
      etat.failure = element.failed || '';
      if (elementSaid(element) === draftSaid() && element.family === etat.bound.family) {
        // (Its length pulled on the track: the Durée of the panel says it, unless moved here.)
        if (!etat.bound.lengthTouched && !element.sound) drafts.video[element.suite ? 'extension' : 'length'] = element.to;
        return render();
      }
    }
    if (etat.proposal || etat.checking) return;
    // (0.6.600, lot 5) A sound to create is set in Son, a take in Vidéo: the draft of that kind waits meanwhile.
    const kind = element.sound ? 'audio' : 'video';
    if (etat.bound && etat.bound.kind !== kind) dropElement();
    if (!etat.bound) etat.freeDraft = { kind, draft: drafts[kind], mode: etat.mode, extending: etat.extending, refilmId: etat.refilmId, finishing: etat.finishing, animated: etat.animated };
    const kept = etat.bound?.id === id ? drafts[kind] : null;
    etat.bound = {
      id,
      kind,
      sound: Boolean(element.sound),
      verb: element.verb,
      family: element.family,
      workflow: element.workflow,
      element,
      patched: '',
    };
    drafts[kind] = elementDraft(element);
    // (A sound without a model of its own takes the first ready here, never written to it unless chosen here.)
    if (element.sound) etat.bound.workflow = etat.bound.firstWorkflow = drafts.audio.workflow;
    // (The settings of the panel stay as they are while the bobine changes its text or its images.)
    if (kept) for (const key of KEPT_DRAFT) drafts[kind][key] = kept[key];
    if (kept && element.sound && drafts.audio.workflow)
      ((drafts.audio.settings ??= {})[drafts.audio.workflow] ??= {}).seconds = element.to;
    etat.mode = kind;
    etat.extending = element.sound ? null : continuedOf(element);
    etat.refilmId = null;
    etat.finishing = etat.animated = null;
    etat.cameraOpen = false;
    etat.pieceOpen = null;
    etat.failure = element.failed || '';
    etat.bound.patched = JSON.stringify(elementPatch());
    // The bobine on the screen, its head at that take: where it starts from.
    if (!kept) montage.seekElement(id);
    lookAtBobine();
    lookAt(lookOfElement(element));
    render();
    // (Ce que le panneau y met de lui-même en s'ouvrant n'est pas un changement : regarder une prise ne l'écrit pas.)
    if (etat.bound?.id === id) etat.bound.patched = JSON.stringify(elementPatch());
  }
  /** (0.6.909) The place asked here, while it is still one (the bobine says so): { id, side, words }, or null. */
  function slotNow() {
    const words = etat.slotFor ? montage.photoSlot(etat.slotFor.id, etat.slotFor.side) : null;
    if (!words) return (etat.slotFor = null);
    return { ...etat.slotFor, words };
  }
  /**
   * (0.6.909) An empty place of an image clicked on the track: the panel in Image (as its type clicked: the take of the
   * bobine set here let go, the screen of creation back), at the format of the bobine, its link beside the model.
   */
  function bindSlot({ id, side }) {
    if (locked() || etat.aiWorking || etat.proposal || etat.checking || !montage.photoSlot(id, side)) return;
    chooseMode('image');
    if (etat.mode !== 'image') return;
    etat.slotFor = { id, side };
    const format = montage.reelShape()?.format,
      workflow = current();
    if (format && workflow && drafts.image.format !== format) return chooseFormat(workflow, format);
    render();
  }
  /** (0.6.909) The link of that place, as the link of a take of the bobine: its words show the bobine, its × frees it. */
  function slotLink() {
    const slot = etat.mode === 'image' ? slotNow() : null;
    if (!slot) return null;
    const box = node('span', 'studio-reel-link'),
      go = button('studio-reel-link-go', '↳ ' + slot.words, () => {
        montage.seekElement(slot.id);
        lookAtBobine();
      }),
      free = button('studio-reel-link-free', '', () => {
        etat.slotFor = null;
        render();
      }, 'close');
    go.title = 'La bobine sur l’écran, à cette prise';
    free.setAttribute('aria-label', 'Détacher : créer une image libre');
    free.title = 'Détacher : créer une image libre';
    free.disabled = locked();
    box.append(go, free);
    return box;
  }
  /** (0.6.909) The image made for a place of the track, laid there while it is still empty (the first of several). */
  function laySlot(slot, record) {
    if (!montage.photoSlot(slot.id, slot.side)) return;
    const why = montage.layPhoto(slot.id, slot.side, record);
    if (why) notice(why);
    if (etat.slotFor?.id === slot.id && etat.slotFor.side === slot.side) etat.slotFor = null;
  }
  /** (0.6.600) The panel lets the take of the bobine go: it is as it was before it (freeDraft); drawn again. */
  function letElementGo() {
    if (!etat.bound) return;
    dropElement();
    render();
  }
  /** The same, nothing drawn (another conversation, a take put on the page). */
  function dropElement() {
    if (!etat.bound) return;
    clearTimeout(syncTimer);
    syncElement();
    montage.releaseElement(etat.bound.id);
    etat.bound = null;
    if (etat.freeDraft) {
      drafts[etat.freeDraft.kind] = etat.freeDraft.draft;
      ({ mode: etat.mode, extending: etat.extending, refilmId: etat.refilmId, finishing: etat.finishing, animated: etat.animated } = etat.freeDraft);
    }
    etat.freeDraft = null;
    etat.failure = '';
  }
  /** (0.6.600) The × of the link: the take of the bobine stays, the panel keeps what it set, as a take of its own. */
  function freeElement() {
    if (!etat.bound) return;
    syncElement();
    const continued = etat.extending?.bobineTodo ? null : etat.extending;
    montage.releaseElement(etat.bound.id);
    etat.bound = null;
    etat.freeDraft = null;
    etat.extending = continued;
    etat.failure = '';
    render();
  }
  /** What the panel sends to the bobine for its take: its text, its length, its model, its images, its settings. */
  function elementPatch({ montre = false } = {}) {
    const draft = drafts[etat.bound.kind ?? 'video'],
      element = etat.bound.element,
      workflow = current(),
      kept = {};
    for (const key of KEPT_DRAFT) if (draft[key] !== undefined) kept[key] = draft[key];
    // (0.6.600, lot 5) A sound to create: its text, its length, its model.
    if (etat.bound.sound)
      return {
        prompt: draft.prompt,
        to: soundLength(),
        ...(etat.bound.workflow && etat.bound.workflow !== (element.workflow ?? etat.bound.firstWorkflow)
          ? { workflow: etat.bound.workflow }
          : {}),
        studio: JSON.parse(JSON.stringify({ draft: kept, extra: workflow ? extrasOf(workflow, draft) : {} })),
      };
    return {
      prompt: draft.prompt,
      to: takeLength(),
      // (Its own model only once chosen here: the one it has by default stays its default, and nothing is written.)
      ...(etat.bound.family !== element.family ? { model: etat.bound.family } : {}),
      ...picturesOf(draft, { montre }),
      studio: JSON.parse(
        JSON.stringify({ draft: kept, extra: workflow ? extrasOf(workflow, draft, { suite: element.suite }) : {} }),
      ),
    };
  }
  /** What was changed in the panel goes to the take of the bobine, once for the changes of a moment; `montre`: all it shows, to create it. */
  function syncElement({ montre = false } = {}) {
    if (!etat.bound) return;
    let patch;
    try {
      patch = elementPatch({ montre });
    } catch {
      return;
    }
    const said = JSON.stringify(patch);
    if (said === etat.bound.patched && !montre) return;
    etat.bound.patched = said;
    montage.editElement(etat.bound.id, patch);
  }
  function syncSoon() {
    if (!etat.bound) return;
    clearTimeout(syncTimer);
    syncTimer = setTimeout(() => syncElement(), 300);
  }
  /**
   * (0.6.600) The link of a take of the bobine at the left of the line of the model: its words (« ↳ Suite de la 86 »,
   * « ↳ Après la 97 »), which show the bobine at it, and its ×, « Détacher : créer une prise libre ».
   */
  function reelLink() {
    if (!etat.bound) return null;
    const box = node('span', 'studio-reel-link'),
      go = button('studio-reel-link-go', etat.bound.element.words, () => lookAtBobine()),
      free = button('studio-reel-link-free', '', () => freeElement(), 'close');
    go.title = 'La bobine sur l’écran, à cette prise';
    free.setAttribute('aria-label', 'Détacher : créer une prise libre');
    free.title = 'Détacher : créer une prise libre';
    free.disabled = locked();
    box.append(go, free);
    return box;
  }
  /**
   * (0.6.600, his choice 8) « 1 / n » in the place of « − 1 + » while a take of the bobine is set (a take of the bobine
   * is made once): this one alone, or the n takes to create of the bobine. None while it is the only one.
   */
  function boundChoice() {
    // (A sound to create is made alone.)
    if (etat.bound?.sound) return null;
    const count = montage.toCreate();
    if (count <= 1) {
      etat.boundAll = false;
      return null;
    }
    const box = node('div', 'studio-tries studio-reel-choice'),
      one = button('studio-tries-step' + (etat.boundAll ? '' : ' is-on'), '1', () => {
        etat.boundAll = false;
        render();
      }),
      all = button('studio-tries-step' + (etat.boundAll ? ' is-on' : ''), String(count), () => {
        etat.boundAll = true;
        render();
      });
    box.setAttribute('role', 'group');
    box.setAttribute('aria-label', 'Prises à créer');
    one.setAttribute('aria-pressed', String(!etat.boundAll));
    all.setAttribute('aria-pressed', String(etat.boundAll));
    one.setAttribute('aria-label', 'Cette prise seule');
    all.setAttribute('aria-label', `Les ${count} prises à créer`);
    one.title = 'Cette prise seule';
    all.title = `Les ${count} prises à créer de la bobine`;
    box.append(one, all);
    return box;
  }
  /** (0.6.600) « Créer » for the take of the bobine set here: it, or every take to create of the bobine (boundAll). */
  function createBound() {
    if (!etat.bound) return;
    syncElement({ montre: true });
    const series = montage.series();
    if (series?.stage === 'paused') return montage.resumeSeries();
    void montage.createElement(etat.bound.id, { all: etat.boundAll && montage.toCreate() > 1 });
  }
  return {
    bindElement, slotNow, bindSlot, slotLink, laySlot, dropElement, syncElement, syncSoon, reelLink, boundChoice,
    createBound,
  };
}
