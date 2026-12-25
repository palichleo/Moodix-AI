/**
 * Une création de la file que cette page ne suivait pas ; ses prises, une fois faites.
 */
import { BUSY_HERE, MODES } from '../mots.mjs';
import { mediaOf } from '../valeurs.mjs';

export function suivreLaFile(studio) {
  const {
    etat, notice, file, unknown, locked, whyNot, newTakeScreen, asItIs, drafts, render, montage, project, away, refresh,
    holds, conversation, kept, sayScreen, timeWork, progress, adopt, asItWas, releaseInputs, letGo, where, flights,
    draftKey, ownRuns, lastSeen, ecrits, modelsOf, goneLoras,
  } = studio;
  // Ce que chaque création de la file a demandé (lookNow), tant que sa ligne y est : ratée, « Modifier » le remet ici.
  const demandees = new Map();
  /** Pourquoi une création ratée de la file ne peut pas revenir dans le panneau ; '' quand elle le peut. */
  function empecheReprise({ id, origine, bobine }) {
    if (origine === 'chat') return 'Demandée dans le Chat : elle se modifie là, sous sa demande.';
    if (bobine) return 'Un plan se change sur sa bobine.';
    return demandees.has(id) ? '' : 'Ses réglages ne sont pas dans cette page : « Relancer » la refait telle quelle.';
  }
  /**
   * « Modifier » une création ratée de la file (elle l'était d'un clic avant la refonte) : ses réglages reviennent dans le
   * panneau, tels qu'elle les avait, avec ce qui l'a fait rater ; sa ligne s'en va. « Revenir » rend le panneau d'avant.
   */
  function reprendre(element) {
    if (locked() || etat.proposal || etat.checking || etat.ai) return notice(whyNot() || BUSY_HERE);
    const look = demandees.get(element.id);
    if (!look) return notice(empecheReprise(element));
    newTakeScreen();
    etat.looked ??= asItIs();
    etat.mode = look.mode;
    const draft = drafts[etat.mode];
    for (const key of Object.keys(draft)) if (!(key in look.draft)) delete draft[key];
    Object.assign(draft, structuredClone(look.draft));
    ({ extending: etat.extending, refilmId: etat.refilmId, finishing: etat.finishing, animated: etat.animated } = look);
    etat.cameraOpen = false;
    etat.pieceOpen = null;
    etat.failure = element.erreur || '';
    render();
    void file.retirer(element.id).catch(error => notice(error.message));
  }
  /** La file a changé : le bouton suit, et une création que personne ne suit ici l'est maintenant. */
  function fileChanged() {
    montage.fileChanged?.();
    for (const id of demandees.keys()) if (!file?.elements().some(une => une.id === id)) demandees.delete(id);
    const element = unknown();
    if (element && etat.info && element.projet === project()) void studio.sendOne({ element });
    else if (etat.info && !away() && !locked()) render();
  }
  /** The take of the Chat just made, on the screen with its settings, as the last take (settle). */
  async function showMade(made) {
    await refresh().catch(() => {});
    // Something else came meanwhile (a creation, a proposal, another conversation): theirs.
    if (etat.working || holds() || made.conversationId !== conversation()) return render();
    // Sur la scène ; le panneau garde ce que l'utilisateur y écrit.
    const record = etat.runs.find(item => item.id === made.id);
    if (record) {
      kept[mediaOf(record)] = record;
      if (mediaOf(record) !== etat.mode) etat.watched = record;
      if (etat.screenOn === 'media') sayScreen();
    }
    render();
  }
  /** A generation approved here, run by the chat turn: its progress comes from there, with its time. */
  function follow(label, fraction, preview, time) {
    // (A take of the Chat followed here hears its own: watch.)
    if (!etat.working?.external || etat.working.chat) return;
    Object.assign(etat.working, {
      label: typeof label === 'string' && label ? label : etat.working.label,
      fraction: Number.isFinite(fraction) ? fraction : etat.working.fraction,
      preview: preview ?? etat.working.preview,
    });
    timeWork(time);
    progress();
    // (0.6.181) A take of a bobine: its line there follows it.
    etat.working.tell?.();
  }
  /** The end of a generation approved here: its creation is shown on the screen. */
  async function settled(result) {
    // (Not a take of the Chat followed here: watch ends it.)
    const external = etat.working?.external && !etat.working.chat,
      // The settings of its request, shown by followAgain (0.6.96).
      shown = external ? etat.working.shown : null,
      animation = external ? etat.working.animation : null;
    if (external) etat.working = null;
    // Held until its take is on its own screen (settling, 0.6.87).
    etat.settling = true;
    try {
      await refresh().catch(() => {});
      // Made from the Studio as it is set: its settings are those of that take already.
      settledHere();
      if (result?.record) {
        const record = etat.runs.find(item => item.id === result.record.id) ?? result.record;
        kept[mediaOf(record)] = record;
        // (0.6.260) A take that Moodix AI proposed, made: one try again, as after a take of the Chat (unwatch).
        etat.tries = 1;
        // (0.6.539) Made: its light goes. Stopped or failed, it stays on what it had set (the mock-up, c4).
        etat.lit = null;
        // Shown from its request: those of its take now, its seed drawn again unless it was named.
        if (shown) adopt(record);
        if (animation) drafts.video.inputs.start_image = [animation.start];
      } else if (external && result?.error) etat.failure = result.error;
      // Nothing made: the seed and the images shown with its request were its own.
      if (animation && !result?.record) asItWas(animation.before);
      else if (shown && !result?.record) {
        drafts[shown.mode].seed = shown.seedBefore;
        releaseInputs({ mode: shown.mode });
      }
    } finally {
      etat.settling = false;
    }
    render();
    // Left meanwhile (0.6.81): the Studio goes to the conversation shown.
    letGo();
  }
  /**
   * The creations of the conversation in hand have just been read: the Studio takes the settings of
   * its last take, mode by mode, and shows the mode of the newest (16/11). Only when that take is
   * new to it: one it made itself, or was set from already, changes nothing, and a conversation left
   * comes back as it was left unless a take was made in it since. A conversation without a take keeps
   * the model and the settings in hand, its prompt and its inputs empty. Nothing while a take is made
   * or Moodix AI proposes: the Studio is theirs.
   * (0.6.192) In a conversation the Studio had settled already, only the modes that have a take new to it:
   * a video made meanwhile (by the Chat, by the Bobine) says nothing of the mode Image. Taken mode by mode,
   * the last image of the conversation came over the prompt being written in Image, and what was typed
   * there was lost.
   */
  function settle() {
    // Ni pendant qu'une création est en route : le panneau est à l'utilisateur, qui prépare la suivante.
    if (!etat.info || etat.runsFor !== where() || etat.working || flights.size || etat.proposal || etat.ai || etat.checking) return false;
    // Nor while the prompt of this conversation is being improved: its answer would be written over
    // the settings taken here. (Asked in a conversation left since, it is dropped: nothing to wait for.)
    if (etat.enriching && etat.enrichEpoch === etat.draftsEpoch) return false;
    const key = draftKey(),
      own = ownRuns(),
      newest = own[0]?.id ?? null;
    if (lastSeen.has(key) && lastSeen.get(key) === newest) return false;
    // (The take it knew as the newest; none for a conversation never settled here: all its modes then.)
    const known = lastSeen.get(key) ?? null;
    lastSeen.set(key, newest);
    if (lastSeen.size > 200) lastSeen.delete(lastSeen.keys().next().value);
    if (!newest) return false;
    let lost = 0;
    const gone = [],
      // The modes of the takes made since the one it knew (`own` is newest first).
      since = known ? own.findIndex(record => record.id === known) : -1,
      fresh = since > 0 ? new Set(own.slice(0, since).map(mediaOf)) : null,
      siens = ecrits();
    for (const item of MODES) {
      if (fresh && !fresh.has(item.id)) continue;
      // (Écrit là depuis, la suivante à créer : elle reste. De même la vidéo qu'on prolonge ou qu'on refilme.)
      if (siens.includes(item.id) || (etat.extending && item.id === 'video')) continue;
      // The last take of the mode that one of its models made (not an enlargement, which has no settings).
      const models = new Set(modelsOf(item.id).map(model => model.id)),
        last = own.find(record => mediaOf(record) === item.id && models.has(record.workflowId));
      if (!last) continue;
      const missing = adopt(last);
      lost += missing.lost;
      gone.push(...missing.gone);
    }
    // The screen shows that newest take: its mode (when a model makes that kind here), and no longer
    // a take the Studio kept on it; one opened from the chat (« Afficher dans le Studio ») stays.
    for (const kind of Object.keys(kept)) if (kept[kind].id !== etat.pinned) delete kept[kind];
    if (!etat.pinned && !etat.extending && modelsOf(mediaOf(own[0])).length) etat.mode = mediaOf(own[0]);
    // (0.6.261) The page Agrandir (Interpoler) of a take no longer on its screen: left, as Prolonger is. It still said
    // « À agrandir · PRISE 1 » and made it larger with the take of the Chat shown, « PRISE 2 ».
    if (etat.finishing && kept[mediaOf(etat.finishing.record)]?.id !== etat.finishing.record.id) etat.finishing = null;
    // What could not be put back as the take had it, said: the settings shown are not all its own.
    etat.failure = [
      lost > 1
        ? `${lost} images utilisées pour la dernière prise n’existent plus : leurs cases sont restées vides.`
        : lost
          ? 'Une image utilisée pour la dernière prise n’existe plus : sa case est restée vide.'
          : '',
      goneLoras(gone, 'la dernière prise'),
    ]
      .filter(Boolean)
      .join(' ');
    return true;
  }
  /** The Studio has just made a take itself: its settings are already those of the newest take. */
  function settledHere() {
    if (etat.runsFor === where()) lastSeen.set(draftKey(), ownRuns()[0]?.id ?? null);
  }
  return { demandees, empecheReprise, reprendre, fileChanged, showMade, follow, settled, settle, settledHere };
}
