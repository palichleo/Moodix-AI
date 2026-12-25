/**
 * Les actions d’une prise, à droite de l’écran et sur la bobine.
 */
import { icone } from '../../composants/noeud.mjs';
import { ACTION_TIPS, ACTIONS, outputActions } from '../../output-actions.mjs';
import { DELETE_TIP } from '../../take-delete.mjs';
import { BUSY_HERE, EDIT_NONE, FINISH, PROPOSE, RAIL_HELD, REANGLE_NONE } from '../mots.mjs';
import { greyable, mediaOf } from '../valeurs.mjs';

export function actionsDesPrises(studio) {
  const {
    etat, api, node, notice, viewOutput, sayTip, ownWork, locked, whyNot, editImage, reangleImage, animateImage,
    objectFrom, extendTake, refilmTake, finishTake, editor, turner, animator, load, where, refresh, render,
  } = studio;
  // (0.6.868, maquette « lecteur V7 ») The same actions at the right of the bobine on the screen, for the take under its
  // head (reelActs). What they make goes on the bobine: « Changer de caméra », « Interpoler », « Upscale » in the place
  // of that take, « Prolonger » as a new plan after it (reelSwap, laid once the take is made: laySwap).
  let reelAim = null;
  let reelSwap = null;
  // The actions of the take on the screen (output-actions.mjs).
  const takeActions = outputActions({
    api,
    node,
    icon: nom => icone(nom),
    onAction: (record, index, id) => takeAction(record, id),
    // (0.6.261) Greyed, it answers with its reason in its bubble, as « Générer » does (pressGo).
    greyable,
    onGreyed: button => queueMicrotask(() => sayTip(button)),
    // (0.6.466, D7) While a take of the Studio is made, what makes a take of this one waits, greyed, and says why.
    held: () => (ownWork() ? RAIL_HELD : ''),
    refuse: id => empeche(id),
  });
  const SWAP_VERBS = { extend: 'extend_video', refilm: 'refilm_video', reangle: 'create_image' };
  const reelActions = outputActions({
    api,
    node,
    icon: nom => icone(nom),
    onAction: (record, index, id) => {
      const plan = reelAim?.record === record.id ? reelAim.plan : null;
      if (empeche(id)) return takeAction(record, id);
      takeAction(record, id);
      reelSwap = plan && (FINISH[id] || SWAP_VERBS[id]) ? { plan, from: record.id, verb: id } : null;
    },
    greyable,
    onGreyed: button => queueMicrotask(() => sayTip(button)),
    held: () => (ownWork() ? RAIL_HELD : ''),
    refuse: id => empeche(id),
  });
  /** (0.6.868) The column of the actions of the take `record`, the plan `plan` of the bobine under its head; or null. */
  function reelActs(record, plan) {
    const kind = mediaOf(record);
    if (!etat.info || kind === 'audio' || kind === 'object' || (record.external && !record.resource)) return null;
    reelAim = { record: record.id, plan };
    const row = reelActions(record, 0);
    row.inert = locked();
    if (row.inert) row.classList.add('is-held');
    return row;
  }
  /**
   * (24/12) L'action de la bobine que cette demande fait, ou null : une autre création partie de la même prise n'y va pas (la
   * page de l'action quittée, l'image posée ailleurs, une demande du Chat).
   */
  const swapOf = ({ verb, args, finish }) =>
    reelSwap && (finish ? finish.verb === reelSwap.verb && finish.record.id === reelSwap.from : SWAP_VERBS[reelSwap.verb] === verb && args.source?.output === reelSwap.from)
      ? reelSwap
      : null;
  /** (0.6.868) The take an action of the bobine asked for is made: on the bobine, in the place of its plan or after it. */
  function laySwap(swap, made) {
    const { plan, verb } = swap,
      take = made.outputs?.[0]?.take;
    if (reelSwap === swap) reelSwap = null;
    if (studio.montage.putFromAction(plan, made, { after: verb === 'extend' }))
      notice(
        (Number.isInteger(take) ? 'La prise ' + take : 'La prise') +
          (verb === 'extend' ? ' est ajoutée à la bobine, après celle qu’elle prolonge.' : ' remplace celle de la bobine.'),
      );
  }
  // Une prise indépendante, même quand la bobine ou une autre prise occupait l’écran.
  function newTakeScreen() {
    if (etat.screenOn === 'reel') studio.montage.hush?.();
    studio.dropElement();
    etat.watched = etat.bare = null;
    etat.screenOn = 'media';
    studio.sayScreen();
    // (0.6.868) Asked from a take looked at: what it makes stays a take of its own (the bobine sets it again, reelActions).
    reelSwap = null;
  }
  /**
   * An action on the take on the screen (output-actions.mjs): Prolonger and Animer set the Studio as
   * before; Agrandir et affiner and Interpoler are made at once, from that take.
   */
  function takeAction(record, id) {
    // (0.6.260) Said, never silent: from the Chat or the Archives, the Studio opened and nothing happened in it.
    const why = etat.working ? whyNot() || BUSY_HERE : empeche(id);
    if (why) return notice(why);
    // (0.6.600) The page takes the take: the screen shows what it makes of it, no longer the take looked at. A take of
    // the bobine set in the panel is let go first.
    newTakeScreen();
    // (0.6.256, lot 4) Agrandir and Interpoler prepare their page and wait for its button: made at once before.
    const geste = { edit: editImage, reangle: reangleImage, animate: animateImage, object: objectFrom, extend: extendTake, refilm: refilmTake }[id];
    return geste ? geste(record) : finishTake(record, id);
  }
  /**
   * Pourquoi une action ne part pas d'une prise maintenant, '' quand elle le peut : la même raison sous la scène, sur la bobine
   * et au menu d'une prise, où elle est grisée avec elle.
   */
  function empeche(id) {
    if (id === 'edit' && !editor()) return EDIT_NONE;
    if (etat.working) return RAIL_HELD;
    if (etat.proposal) return PROPOSE;
    if (id === 'reangle') return turner() ? '' : REANGLE_NONE;
    const sans = () => ACTIONS.find(action => action.id === id).missing('video');
    if (id === 'animate') return animator() ? '' : sans();
    // No workflow continues a video here: set all the same, the Studio said « Aucun workflow prêt », nothing to come back with.
    const outils = { extend: 'extend_video', refilm: 'refilm_video' }[id];
    if (!outils) return '';
    const list = etat.info?.tools?.[outils] ?? [];
    return list.some(item => !item.unavailable) ? '' : list[0]?.unavailable || sans();
  }
  /**
   * (0.6.474) Animer or Prolonger pressed in the viewer of the Sortie or in the Archives: what the buttons of the
   * screen do (takeAction), in the conversation shown. The Studio coming on screen (open) may still be reading the
   * takes of that conversation: read, and their settings taken (settle, once for a conversation) before, else they
   * came over the picture just put in « Début », the mode of the newest take with them.
   */
  async function actFromAfar(record, id) {
    try {
      if (!etat.info) await load();
      if (etat.runsStale || etat.runsFor !== where()) await refresh();
    } catch {
      // Its takes unread, the gesture is made all the same; its tools unread, nothing (open says why).
    }
    if (!etat.info) return;
    if (studio.settle()) render();
    takeAction(record, id);
  }
  /** « Ouvrir » a creation (« Détails » before 0.6.198): shown whole, its details beside it (what a click on it does). */
  function showDetails(record) {
    render();
    viewOutput(record, 0);
  }
  /** Ce qu'on peut faire d'une prise, pour son menu : ses mots, et grisé avec sa raison (empeche). */
  function actionsOf(record) {
    const media = mediaOf(record),
      list = [],
      peut = (id, label, tip, { ligne = false } = {}) => {
        const why = empeche(id);
        list.push({ id, label, title: why ? (ligne ? tip + '\n' : '') + why : tip, off: Boolean(why) });
      };
    if (media === 'video') {
      peut('extend', 'Prolonger', 'Prolonger · écrire la suite de ce clip', { ligne: true });
      if (etat.info?.tools?.refilm_video?.length) peut('refilm', 'Changer d’angle', ACTION_TIPS.refilm, { ligne: true });
    }
    if (media === 'image') {
      // (0.6.198) The words of the bar of a take (« Animer · en faire une vidéo » before).
      if (animator()) peut('animate', 'Animer', ACTION_TIPS.animate);
      peut('reangle', 'Changer d’angle', ACTION_TIPS.reangle);
      if (editor()) peut('edit', 'Modifier', 'Modifier · repartir de cette image');
      // (0.6.555) « En objet 3D », in its menu, with a model of the page Objet 3D ready here.
      if ((etat.info?.tools?.create_object ?? []).some(item => !item.unavailable && !item.missing)) peut('object', 'En objet 3D', ACTION_TIPS.object);
    }
    // (0.6.198) « Ouvrir », as the bar of a take opens the same page (« Détails » before).
    list.push({ id: 'details', label: 'Ouvrir', title: ACTION_TIPS.details, run: () => showDetails(record) });
    list.push({ id: 'delete', label: 'Supprimer', title: DELETE_TIP, danger: true });
    return list;
  }
  return {
    takeActions, reelActs, swapOf, laySwap, newTakeScreen, takeAction, empeche, actFromAfar, showDetails, actionsOf,
  };
}
