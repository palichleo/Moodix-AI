/**
 * Le modèle en main : ceux que la sorte choisie propose, celui qui sert, en choisir un autre.
 */
import { icone } from '../../composants/noeud.mjs';
import { formatOf } from '../../formats.mjs';
import * as cloudStudio from '../../studio-cloud.mjs';
import { ICONES, MODES } from '../mots.mjs';
import { mediaOf, modeOf } from '../valeurs.mjs';
import { noterLArrivee, rendreLesSiens, retenir } from './par-modele.mjs';

export function modeleEnMain(studio) {
  const {
    etat, $, node, openStudio, boundModels, soundTool, toolOfFamily, drafts, soundLength, render, aiTarget, locked,
  } = studio;
  // (0.6.480) The models not on this computer the user chose in the list (current keeps them in hand).
  let pickedAbsent = new Set();
  // Image · Vidéo · Son: drawn in the head of the screen, put back above it when there is none.
  let kindsEl = null;
  /**
   * The models of a verb; without one, those the mode in hand offers: its own and, for a video,
   * those that put a character in an existing one (chosen in the same list, they bring their
   * own inputs).
   */
  /** (0.6.240) The clip in hand has its camera changed (« Changer la caméra »), it is not continued. */
  const refilming = () => etat.mode === 'video' && Boolean(etat.extending) && etat.refilmId !== null && etat.extending.id === etat.refilmId;
  /**
   * (0.6.256) The take of the page Agrandir or Interpoler, when it is the page in hand (its kind's). A clip continued
   * or filmed again, or a proposal of Moodix AI in this page, comes first.
   */
  const finishOn = () =>
    etat.finishing && !etat.extending && !(etat.proposal && etat.proposal.mode === etat.mode) && etat.mode === mediaOf(etat.finishing.record) ? etat.finishing : null;
  const offered = verb => {
    if (verb) return etat.info?.tools?.[verb] ?? [];
    // (0.6.600, lot 4) A take of the bobine set here: the models of the bobine for its verb, one by family.
    if (etat.bound) return boundModels();
    // (0.6.256) Agrandir, Interpoler: the models that make a take of this kind larger or smoother.
    if (finishOn()) return (etat.info?.tools?.[etat.finishing.verb] ?? []).filter(item => item.media === etat.mode);
    if (etat.mode === 'video' && etat.extending) return etat.info?.tools?.[refilming() ? 'refilm_video' : 'extend_video'] ?? [];
    const list = etat.info?.tools?.[modeOf(etat.mode).verb] ?? [];
    return etat.mode === 'video' ? [...list, ...(etat.info?.tools?.replace_character ?? [])] : list;
  };
  const verbOf = () =>
    etat.bound
      ? etat.bound.verb
      : finishOn()
      ? etat.finishing.verb
      : etat.mode === 'video' && etat.extending
        ? refilming()
          ? 'refilm_video'
          : 'extend_video'
        : (current()?.verb ?? modeOf(etat.mode).verb);
  function current() {
    // (0.6.600, lot 4) A take of the bobine set here: the model of its family, for its verb.
    if (etat.bound)
      return etat.bound.sound
        ? soundTool(etat.bound.workflow)
        : (toolOfFamily(etat.bound.verb, etat.bound.family) ?? boundModels()[0] ?? null);
    const draft = drafts[etat.mode],
      list = offered(),
      // A model this computer cannot run (`unavailable`, its reason) is shown greyed: it is the
      // one in hand only when no other can be.
      usable = list.filter(item => !item.unavailable),
      // (0.6.480) Not on this computer, downloaded from here (`missing`): in hand when no model is ready, before one
      // this computer cannot run; and the one the user chose in the list, until it is there.
      absent = list.filter(item => item.missing),
      first = usable[0] ?? absent[0] ?? list[0] ?? null;
    // A continuation stays with the workflow that made the clip when it can. A clip of the disk was
    // made by none of them: the one chosen here (in the list, or by the proposal just answered).
    // (0.6.240) A clip filmed again is filmed by the model made for it, whatever made the clip.
    if (refilming()) return first;
    // (0.6.256) Agrandir, Interpoler: the model chosen on their page, never the one of the mode's own draft.
    // (0.6.506) One there that waits only for its engine, chosen in their list, too.
    if (finishOn())
      return (
        usable.find(item => item.id === etat.finishing.workflow) ??
        absent.find(item => item.id === etat.finishing.workflow) ??
        first
      );
    if (etat.mode === 'video' && etat.extending && !etat.proposal)
      return usable.find(item => item.id === (etat.extending.workflowId ?? draft.workflow)) ?? first;
    return (
      usable.find(item => item.id === draft.workflow) ??
      absent.find(item => item.id === draft.workflow && pickedAbsent.has(item.id)) ??
      first
    );
  }
  const enChemin = () => {
    if (etat.bound || etat.extending || etat.proposal?.mode === etat.mode || finishOn()) return false;
    const attendu = cloudStudio.cloudAwaited(etat.info, modeOf(etat.mode).verb),
      voulu = drafts[etat.mode].workflow;
    return Boolean(attendu && (!voulu || voulu === attendu));
  };
  /**
   * Another model for this mode. A LoRA is made for one family of models: those chosen for
   * Krea 2 do not follow to MOSS Image (they were sent with it), and come back with Krea 2.
   */
  function choose(id) {
    // (0.6.600, lot 4) A take of the bobine: the family of that model, kept with the take there (todo.model).
    if (etat.bound) {
      // (0.6.600, lot 5) A sound to create: that model of sound, its length kept.
      if (etat.bound.sound) {
        const length = soundLength();
        etat.bound.workflow = id;
        drafts.audio.workflow = id;
        ((drafts.audio.settings ??= {})[id] ??= {}).seconds = length;
        studio.syncElement();
        return render();
      }
      const model = studio.bobineModels().find(item => item[etat.bound.verb]?.id === id);
      if (!model) return;
      etat.bound.family = model.family;
      drafts.video.workflow = id;
      studio.syncElement();
      return render();
    }
    // (0.6.256) Another model on the page Agrandir or Interpoler: kept with it, the draft of the mode untouched.
    if (finishOn()) {
      etat.finishing.workflow = id;
      return render();
    }
    const draft = drafts[etat.mode],
      quitte = current(),
      from = quitte?.family,
      to = offered().find(item => item.id === id)?.family;
    if (quitte) retenir(draft, quitte.id, Boolean(etat.extending));
    if (from !== to) {
      draft.shelved[from] = draft.styles;
      draft.styles = draft.shelved[to] ?? [];
    }
    draft.workflow = id;
    // (0.6.480) One that is not on this computer, chosen by hand: it stays in hand (current), to be downloaded.
    if (offered().find(item => item.id === id)?.missing) pickedAbsent.add(id);
    studio.telechargement.oublierErreur();
    // Its saved settings come back with it (« Enregistrer »), those its workflow leaves free.
    const chosen = current();
    if (chosen) {
      studio.applyPreset(chosen);
      rendreLesSiens(draft, chosen.id, Boolean(etat.extending));
      suivreLImage(draft);
    }
    render();
  }
  /** L'image de début a pu changer depuis : un format jamais choisi à la main la suit toujours. */
  function suivreLImage(draft) {
    const image = draft.inputs.start_image?.[0];
    if (image?.width && formatOf(image.width, image.height)?.id !== draft.format) studio.followFormat('start_image');
  }
  /** Le Studio vient d'être dessiné : le modèle en main est noté tel qu'il arrive (par-modele.mjs). */
  function noterLeModele() {
    const tenu = etat.bound || finishOn() ? null : current();
    if (tenu) noterLArrivee(drafts[etat.mode], tenu.id);
  }
  const kindsBar = () => (kindsEl ??= $('studio-kinds'));
  /** Le modèle prêt qui sait le faire : celui que l'utilisateur a en main dans ce mode, sinon le premier. */
  function modeleQui(id, sait) {
    const list = offered(modeOf(id).verb).filter(item => !item.unavailable && sait(item));
    return list.find(item => item.id === drafts[id].workflow) ?? list[0] ?? null;
  }
  /**
   * Vidéo · Image · Son · 3D, en tête de la colonne : leurs icônes, et le nom de celui qui est choisi.
   * Each chooses its mode (chooseMode); from elsewhere, the Studio opens in that mode.
   */
  function kinds() {
    const bar = kindsBar();
    if (!bar) return;
    // (0.6.539) Its light put again, or not, with the Studio drawn (lightUp).
    delete bar.dataset.aiLit;
    aiTarget(bar, 'kind');
    if (bar.children.length !== MODES.length) {
      bar.replaceChildren(
        ...MODES.map(item => {
          const tab = node('button', 'kind-tab');
          tab.type = 'button';
          tab.setAttribute('role', 'tab');
          tab.setAttribute('aria-label', item.label);
          tab.title = item.label;
          // Its name in the one tooltip of the page (help-tips.mjs).
          tab.dataset.tip = item.label;
          tab.dataset.mode = item.id;
          tab.append(icone(ICONES[item.id]), node('span', '', item.id === 'object' ? '3D' : item.label));
          tab.onclick = () => {
            chooseMode(item.id);
            if (globalThis.document?.body?.dataset?.view !== 'studio') openStudio();
          };
          return tab;
        }),
      );
      // The arrows go from one mode to the next, as in any row (or column) of tabs.
      bar.onkeydown = event => {
        const step = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 }[event.key];
        if (!step || locked()) return;
        event.preventDefault();
        const ring = MODES.map(item => item.id),
          next = ring[(ring.indexOf(etat.mode) + step + ring.length) % ring.length];
        chooseMode(next);
        for (const tab of bar.children) if (tab.dataset.mode === next) tab.focus?.();
      };
    }
    for (const tab of bar.children) {
      const chosen = tab.dataset.mode === etat.mode;
      tab.setAttribute('aria-selected', String(chosen));
      tab.tabIndex = chosen ? 0 : -1;
      // (0.6.466) Free while the Studio makes a take of its own: the next request may be of another kind.
      tab.disabled = locked();
    }
  }
  /**
   * Image · Vidéo · Son are drawn in the head of the screen (form); without a screen (nothing ready to
   * make, the Studio being read), they go back above the body, never left in a page drawn away.
   */
  function keepKinds(body) {
    const bar = kindsBar();
    if (bar && !body.contains?.(bar)) body.parentElement?.insertBefore?.(bar, body);
  }
  function chooseMode(id) {
    if (locked() || etat.aiWorking) return;
    if (etat.proposal && id !== etat.mode) etat.proposal.bougee = true;
    // (0.6.909) Another type than Image: the place of the track asked there is let go.
    if (id !== 'image') etat.slotFor = null;
    // (0.6.600, lot 4) Another type: the take of the bobine set here is let go (its type comes back as it was).
    if (etat.bound && id !== etat.bound.kind) studio.dropElement();
    // (0.6.907, Léo le 13/12 : « des fois j'ai l'image du média alors que je suis plus du tout dans la timeline ») The
    // screen of a type shows a take of that type, or nothing: a take of another type looked at there (one of the
    // bobine clicked) leaves it with the type clicked.
    if (etat.watched && mediaOf(etat.watched) !== id) etat.watched = null;
    if (etat.mode === id) {
      // (0.6.895) Its type clicked again while the bobine is on the screen: the screen of the page comes back.
      if (etat.screenOn === 'reel') return studio.leaveBobine();
      return render();
    }
    setMode(id);
    studio.release();
    studio.leaveBobine();
  }
  function setMode(next) {
    // (0.6.254) Another page of the Studio: one try again.
    if (next !== etat.mode) etat.tries = 1;
    // (0.6.479) Nor why the download of a model of another page could not be: it stayed above the « Télécharger » of
    // this one's model (failure, beside it, was let go).
    if (next !== etat.mode) studio.telechargement.oublierErreur();
    etat.mode = next;
    etat.failure = '';
    etat.cameraOpen = false;
    etat.pieceOpen = null;
    if (next !== 'video') etat.extending = null;
    // (0.6.256) The page Agrandir (Interpoler) of a take is left for another kind, as Prolonger is.
    if (etat.finishing && next !== mediaOf(etat.finishing.record)) etat.finishing = null;
    // Back in Vidéo while a proposal of Moodix AI waits there: the clip it continues is its own, not
    // lost with a look at Image or Son (it was then shown, and its length sent, as a new video's).
    else if (etat.proposal?.mode === 'video' && etat.proposal.values) etat.extending = etat.proposal.extending ?? null;
    render();
  }
  return {
    refilming, finishOn, offered, verbOf, current, enChemin, choose, kindsBar, modeleQui, kinds, keepKinds, chooseMode,
    setMode, noterLeModele,
  };
}
