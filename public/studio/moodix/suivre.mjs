/**
 * La création du Chat vue d’ici : ses réglages, sa prise, puis le Studio comme il était.
 */
import { FINISH, MAX_STYLES, MODE_OF_VERB, MODES } from '../mots.mjs';
import { modelOfRequest, proposedValues } from '../valeurs.mjs';

export function suivreLeChat(studio) {
  const {
    etat, assets, making, holds, leaveLook, newTakeScreen, creationInput, drafts, presetShown, holdAt, montage, render,
    offered, modelsOf, resourceRecord, takeModel, loraChoice, referenceInputs, timeWork, progress, away, elapsed, kept,
    baselines, putBack,
  } = studio;
  /**
   * A creation of the conversation shown, made by the server for a page reloaded since (0.6.82): the
   * screen follows it again (follow) until it is over (settled), as one approved here; its stop stops
   * it (stopTurn). False when the Studio already holds a work. With its `request` (0.6.96), the
   * Studio shows the settings it is made with, not those it had (the last take, the image of a series
   * before it); its take, once there, gives them as any take does (settled).
   */
  function followAgain(request = null, { animate = null } = {}) {
    if (holds()) return false;
    // (A take of the Chat it followed: the Studio as it was first.)
    if (etat.working?.chat) unfollow();
    let animation;
    if (animate) {
      leaveLook();
      newTakeScreen();
      etat.failure = '';
      // L’image est connue avant même que le modèle ait proposé les réglages vidéo.
      const start = creationInput(animate.record, animate.index);
      animation = { start, before: asItIs() };
      etat.mode = 'video';
      etat.extending = etat.refilmId = null;
      drafts.video.inputs = { start_image: [start] };
      presetShown.video = true;
    }
    holdAt();
    const shown = request ? showRequest(request) : null;
    // (0.6.181) `place`: asked in the Bobine, where it goes there (the server kept it with its job).
    // (0.6.184) `asked`: its request, when it could not be shown (the tools of the Studio not read yet, or
    // read before the engine was ready, when no model is offered): shown once they are (showLate).
    etat.working = { label: 'Génération en cours…', fraction: null, external: true, animation, ...(shown ? { shown } : request ? { asked: request } : {}), ...(request?.bobine ? { place: request.bobine, tell: () => montage.busyChanged() } : {}) };
    render();
    etat.working.tell?.();
    return true;
  }
  /**
   * (0.6.184, seen on the card on 21/11) The work followed again whose request could not be shown: a page
   * just reloaded follows its job at once, before the Studio has read its tools, and no model was known to
   * show it with. The Studio stayed in Image, « En cours · 20 % » under the form of an image, while LTX 2.5
   * made a video. Shown as soon as they are read with its model (load): the first reading of a page comes
   * before the engine is ready, and offers no model yet.
   */
  function showLate() {
    if (!etat.working?.external || !etat.working.asked) return;
    const shown = showRequest(etat.working.asked);
    if (!shown) return;
    etat.working.shown = shown;
    if (etat.working.animation) drafts.video.inputs.start_image = [etat.working.animation.start];
    delete etat.working.asked;
  }
  /**
   * The settings of `request` (a proposal, as the server makes it) in the draft of its mode, at once, as
   * Moodix AI sets those of a proposal (setUp): its model, its prompt, its format and size, its
   * length, its seed, its settings, its LoRAs (those of the user it is made with too) and its inputs
   * (0.6.96). What was shown ({ mode, seedBefore }), or null when the Studio has not its model.
   */
  function showRequest(request) {
    const verb = request.tool || request.call?.function?.name,
      target = MODE_OF_VERB[verb] ?? request.mediaType ?? 'image',
      list = offered(verb),
      workflow = modelOfRequest(request, list);
    if (!modelsOf(target).length) return null;
    etat.mode = target;
    // An action on a take (Agrandir, Interpoler), a model the Studio has not: its mode alone. (0.6.261) Nor one it has
    // (lot 4: the Studio lists them): shown as a creation of its mode, the prompt of Image was emptied the whole take.
    if (!workflow || FINISH[verb]) {
      if (target !== 'video') etat.extending = null;
      return null;
    }
    const values = proposedValues(request, list),
      draft = drafts[target],
      seedBefore = draft.seed,
      size = request.resolution ?? {};
    // A continuation shows the clip it continues (a take, or a file of the disk), as proposed.
    // (0.6.323) Never as a clip filmed again: on « Changer la caméra », a continuation of that clip asked in the Chat
    // was followed « À refilmer ». The page of the user comes back with its camera once it is over (asItWas).
    etat.refilmId = null;
    etat.extending =
      target !== 'video'
        ? null
        : values.source
          ? (etat.runs.find(item => item.id === values.source) ?? { id: values.source, prompt: '', parameters: {} })
          : values.sourceResource
            ? resourceRecord(assets.resource?.(values.sourceResource) ?? { id: values.sourceResource }, 'video', {
                name: values.sourceLabel,
                width: size.width,
                height: size.height,
              })
            : null;
    takeModel(draft, target, workflow);
    // Its saved settings (« Enregistrer ») do not come over those it is made with.
    presetShown[target] = true;
    Object.assign(draft, { prompt: values.prompt, before: null, inputs: {} });
    // (0.6.477) Its boxes, of a prompt of boxes; without, the piece is taken back (layout-editor.mjs).
    Object.assign(draft, values.boxes ? { boxes: values.boxes, layout: true } : { layout: false });
    // (0.6.518) As it is made: no named resolution of before over it.
    if (values.size && !etat.extending)
      Object.assign(draft, { format: values.format ?? draft.format, size: values.size, resolution: null });
    if (workflow.seeded) draft.seed = values.seed !== null ? String(values.seed) : '';
    if (values.loras && workflow.loras?.length) {
      const chosen = new Map(values.loras.map(item => [item.id, item.strength]));
      for (const item of workflow.loras) {
        const choice = loraChoice(workflow, item, draft);
        choice.on = chosen.has(item.id) || !item.assistant;
        if (chosen.has(item.id) && Number.isFinite(chosen.get(item.id))) choice.strength = chosen.get(item.id);
      }
    }
    for (const [key, value] of Object.entries(values.settings)) {
      (draft.settings[workflow.id] ??= {})[key] = value;
      if (key === 'lyrics' && value) draft.lyrics = true;
    }
    for (const entry of referenceInputs(values.references)) (draft.inputs[entry.role] ??= [])[entry.index] = entry.item;
    const lengths = workflow.lengths?.seconds ?? [];
    if (lengths.length && values.seconds !== null)
      draft[etat.extending ? 'extension' : 'length'] = lengths.reduce((best, value) =>
        Math.abs(value - values.seconds) < Math.abs(best - values.seconds) ? value : best,
      );
    if (workflow.styled && target !== 'audio' && !etat.extending)
      draft.styles = (Array.isArray(request.styles) ? request.styles : [])
        .filter(style => style?.name)
        .slice(0, MAX_STYLES)
        .map(({ name, strength }) => ({ name, strength }));
    return { mode: target, seedBefore };
  }
  /**
   * The take of the Chat being made in the conversation shown (0.6.96), as `making()` gives it: Chat
   * and Studio are two views of that conversation. While it is made, the screen follows it as a
   * creation of the Studio (the Flux of the picture so far, its step, « En cours · 42 % », « Arrêter »,
   * which stops it with its turn), with the settings it is made with; « Générer » waits for its end and
   * says why. It does not hold the Studio: another conversation opened, the Studio is that one's
   * (greyed there, as before), and follows the take again once back. Over, the Studio is as it was, then
   * shows the take made with its settings (the last take of the conversation), or why it failed. Asked
   * at each step of the take and whenever the page changes: nothing new, nothing done.
   */
  function watch() {
    const take = making() ?? null;
    if (etat.working?.chat) {
      if (take?.request !== etat.working.request || !take.running) return unwatch(take?.request === etat.working.request ? take.ended : null);
      // How long it has been in the making, as the server counts it (0.6.93): its clock goes on alone.
      if (take.time && take.time !== etat.working.timeGiven) {
        etat.working.timeGiven = take.time;
        timeWork(take.time);
      }
      const label = take.label || etat.working.label,
        fraction = Number.isFinite(take.fraction) ? take.fraction : etat.working.fraction,
        preview = take.preview || etat.working.preview;
      if (label === etat.working.label && fraction === etat.working.fraction && preview === etat.working.preview) return;
      Object.assign(etat.working, { label, fraction, preview });
      return progress();
    }
    // Not over a work of its own, a proposal or Moodix AI setting it, nor a prompt being improved.
    // (22/12) Le panneau n'est pas touché : il est à l'utilisateur, qui prépare la création suivante.
    if (!take?.running || holds() || etat.working || !etat.info || away()) return;
    etat.working = {
      label: take.label || 'Génération en cours…',
      fraction: Number.isFinite(take.fraction) ? take.fraction : null,
      preview: take.preview || null,
      external: true,
      chat: true,
      request: take.request,
      timeGiven: take.time,
    };
    // Its time from its go, beside its step, as its card counts it (0.6.93).
    if (take.time) timeWork(take.time);
    etat.failure = '';
    render();
  }
  /**
   * The take of the Chat followed here is followed no more: the Studio as it was before it (nothing
   * drawn), but for what went wrong before: that take came since.
   */
  function unfollow() {
    etat.working = null;
    // (Its count with it: the next work counts from its own go.)
    elapsed.stop();
  }
  /** The Studio as it is, kept to be put back: before a take it follows (asItWas), before a look (« Revenir », leaveLook). */
  function asItIs() {
    return {
      mode: etat.mode,
      drafts: structuredClone(drafts),
      advanced: etat.advanced,
      kept: { ...kept },
      pinned: etat.pinned,
      extending: etat.extending,
      // (0.6.321) The clip in hand filmed again (« Changer la caméra »), not continued: see putBack.
      refilmId: etat.refilmId,
      finishing: etat.finishing,
      animated: etat.animated,
      // What a model showed first, for « Enregistrer » (paintSave): not the settings of the take followed.
      presetShown: { ...presetShown },
      baselines: { ...baselines },
      poses: { ...etat.poses },
    };
  }
  /** The Studio as `before` kept it (asItIs), with what its models had shown first. Nothing is drawn. */
  function asItWas(before) {
    putBack(before);
    for (const item of MODES) presetShown[item.id] = before.presetShown[item.id];
    for (const key of Object.keys(baselines)) if (!(key in before.baselines)) delete baselines[key];
  }
  /**
   * The take of the Chat followed here is over (`ended`: { type, record, message }), or not shown any
   * more. Made: the newest take of the conversation, on the screen with its settings, now when the
   * Studio is on screen, else when it comes (open reads its takes again). Failed under the user's eyes:
   * why, as for a creation of its own (in the Chat, its card says it).
   */
  function unwatch(ended = null) {
    unfollow();
    const seen = globalThis.document?.body?.dataset?.view === 'studio';
    if (ended?.record) {
      etat.runsStale = true;
      // (0.6.254) A take made in the Chat: the Studio makes one again.
      etat.tries = 1;
      if (seen) return void studio.showMade(ended.record);
    } else if (ended?.type === 'failed' && seen) etat.failure = ended.message || 'La génération a échoué.';
    render();
  }
  return { followAgain, showLate, showRequest, watch, unfollow, asItIs, asItWas };
}
