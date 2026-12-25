/**
 * Une proposition de Moodix AI arrive : le Studio se règle sur elle et attend « Créer ».
 */
import { ACCEPTEE, REMPLACEE } from '../../creation-mots.mjs';
import { explanation } from '../../studio-explain.mjs';
import { MODE_OF_VERB, ROLES } from '../mots.mjs';
import { fineSetting, fineValue, pieceOf, rareSetting, WHO } from '../reglages.mjs';
import { proposedValues } from '../valeurs.mjs';

export function proposer(studio) {
  const {
    etat, node, assets, reveal, current, drafts, giveBackSeed, accept, rendreAvant, render, letGo, newTakeScreen,
    holdAt, lockStudio, offered, load, status, resourceRecord, kept, ecrits, loraChoice, loraArgs, setMode, asShown,
    litFor, reposer, sceneInputs, writeScene, approve, modelsOf,
  } = studio;
  /**
   * (0.6.204) The piece whose window holds the setting Moodix AI sets (`key`: « setting-subject »), when
   * that piece is given; null for a setting of the column.
   */
  function windowOf(key) {
    const name = String(key).replace(/^setting-/, ''),
      workflow = current(),
      role = WHO[name]?.piece ?? (workflow ? pieceOf(workflow, workflow.settings.find(setting => setting.key === name)) : null);
    return role && givenPiece(role, 0) ? { role, index: 0 } : null;
  }
  /**
   * (0.6.207) What is given in a place of the plateau: what its case holds, or for the `source` of a continuation
   * the clip it goes on from (no case holds that one).
   */
  function givenPiece(role, index) {
    if (etat.mode === 'video' && etat.extending && role === 'source') return index === 0 ? etat.extending : null;
    // (0.6.211) The camera has no case of an input: its choice is the piece.
    if (role === 'camera') return index === 0 ? (drafts[etat.mode].camera ?? null) : null;
    return drafts[etat.mode].inputs[role]?.[index] ?? null;
  }
  /**
   * Shows a proposal of Moodix AI in the Studio, set at once (0.6.539): what its call named wears a fixed
   * light, the rest is shown as it will be made, and « Générer » waits for the user, or it starts by itself
   * as the settings allow. Resolves 'once' when the user generates (their changes sent first), 'deny' when
   * they decline; rejects when the turn is stopped. `said`: the words Moodix AI wrote for it, said at
   * the top of the screen meanwhile ('' when it wrote none: the Studio says the proposal in a sentence
   * of its own, 0.6.95); `purpose`: 'character', the image of a character made for a replacement.
   * (0.6.551) `show`: false when the page may not be taken there (the user elsewhere, typing):
   * the proposal is set all the same, and waits off screen for its receipt in the Chat to open it.
   */
  function propose(request, signal, { said = '', purpose = '', show = true, change = {} } = {}) {
    const target = MODE_OF_VERB[request.tool || request.call?.function?.name] ?? request.mediaType ?? 'image';
    return new Promise((resolve, reject) => {
      const settle = () => {
        signal?.removeEventListener('abort', abort);
        endSetUp();
      };
      const abort = () => {
        settle();
        etat.proposal = null;
        etat.failure = '';
        // (0.6.539) Stopped before « Générer »: nothing of it is lit any more.
        etat.lit = null;
        // Un réglage changé dans le Chat : la même revient aussitôt, rien ne bouge d'ici là.
        if (signal.reason === REMPLACEE) {
          mine.remplacee = true;
          etat.reprise = mine;
          return reject(signal.reason);
        }
        // (0.6.316) What it set is given back, as when declined: stopped during « Préparation… » of « Générer »
        // on it, its seed stayed for every creation by hand after it, and the page « Générer la suite ».
        if (mine.extending) etat.extending = null;
        // Acceptée dans le Chat ou d'une autre fenêtre (demander.mjs), elle s'arrête ici sans être refusée.
        if (signal.reason === ACCEPTEE) {
          giveBackSeed(mine);
          accept(mine);
        }
        else rendreAvant(mine);
        render();
        letGo();
        reject(signal.reason || new DOMException('Annulé', 'AbortError'));
      };
      const mine = {
        request,
        mode: target,
        values: null,
        signal,
        reprise: null, // celle qu'elle reprend
        change, // … et ce qui vient d'en être changé dans le Chat
        bougee: false, // l'utilisateur a changé de mode pendant elle
        // What Moodix AI understood, at the top of the screen, and its prompt folded under it, until
        // the proposal is answered (0.6.95): one line made for it, moved from one drawing to the next.
        // (0.6.540) Its summary stays while its take is made, with the light (lit.explain).
        explain: explanation({ node, said, request, purpose }),
        // (0.6.552) The question of Moodix AI asked over « Générer » (askBox), and the answer being written.
        question: typeof request.question === 'string' ? request.question : '',
        answer: '',
        resolve: decision => {
          settle();
          resolve(decision);
        },
      };
      etat.proposal = mine;
      if (etat.reprise?.request === request) {
        mine.reprise = etat.reprise.pose ? etat.reprise : etat.reprise.reprise;
        mine.bougee = etat.reprise.bougee;
      }
      etat.reprise = null;
      // (0.6.600) What it proposes is the next creation: on the screen, with its summary at the top; a take of the
      // bobine set in the panel is let go first (what Moodix AI sets is not hers).
      newTakeScreen();
      // (0.6.554) Held by the server after its « Générer » (a setting changed since): that « Préparation… » is over.
      if (request.askedAgain && etat.working?.external) etat.working = null;
      // Its conversation, the one shown (0.6.81): left meanwhile, the proposal waits there.
      holdAt();
      signal?.addEventListener('abort', abort, { once: true });
      // Locked from now until it is set (setUp), or the proposal goes (endSetUp).
      lockStudio(true);
      etat.failure = '';
      const shown = show ? reveal() : Promise.resolve();
      void (async () => {
        // The Studio comes on screen first (from the chat, its movement), then it is set.
        try {
          await shown;
        } catch {
          // The view changed anyway, or did not: the proposal is shown where it is.
        }
        const verb = request.tool || request.call?.function?.name,
          // (0.6.480) A model said not on this computer (`missing`) is none to set it with: the tools read may predate
          // its download. It took the place of the one proposed, and « Télécharger » came back once it was answered.
          here = () => offered(verb).filter(item => !item.missing);
        // The tools read ahead may predate the workflow it proposes (the engine just ready, a
        // workflow switched on): read again, rather than wait for a « Générer » with nothing to set.
        if (!etat.info || !here().some(item => item.name === request.workflowName)) await load().catch(() => {});
        if (!etat.proposal || etat.proposal.request !== request) return;
        if (!here().length) {
          // Still nothing to set it with: said to the chat, which would otherwise wait for good.
          settle();
          etat.proposal = null;
          render();
          letGo();
          reject(
            new Error('Le Studio n’a aucun modèle prêt pour cette création : vérifiez Paramètres › Création.'),
          );
          return;
        }
        etat.proposal.values = proposedValues(request, here());
        await setUp(etat.proposal);
      })();
    });
  }
  /**
   * (0.6.539) A proposal set in the Studio at once: no pointer any more (the mock-up of 1/12). Its kind, its model,
   * its prompt, its images in their cases, its format, its length and its settings (their window, or « Plus de
   * réglages », opened on them), as the user will see them made. What its call named is lit (litFor), until the user
   * touches it or it is made; then « Générer » waits for the user, or it starts by itself as the settings allow.
   */
  async function setUp(current) {
    const { values, request } = current,
      target = current.mode,
      list = offered(values.verb),
      workflow = list.find(item => item.id === values.workflow) ?? list[0],
      draft = drafts[target];
    if (!workflow) {
      lockStudio(false);
      return render();
    }
    etat.ai = { stopped: false };
    status(true);
    // Elle en reprend une : ce qu'un refus rend est l'avant de la première, avec ce que l'utilisateur y a changé.
    const ancienne = current.reprise,
      sien = ancienne?.remplacee ? { draft: structuredClone(draft), mode: etat.mode, extending: etat.extending, tries: etat.tries } : null;
    if (ancienne) rendreAvant(ancienne, { page: false });
    current.avant = {
      ...(ancienne?.avant ?? { mode: etat.mode, extending: etat.extending, refilmId: etat.refilmId, finishing: etat.finishing, tries: etat.tries }),
      draft: structuredClone(draft),
    };
    // What the assistant may not change is shown at once, as it will be made.
    // (0.6.244) A clip it continues is continued, whatever was being done to its camera.
    etat.refilmId = null;
    if (values.source)
      etat.extending = etat.runs.find(item => item.id === values.source) ?? { id: values.source, prompt: '', parameters: {} };
    else if (values.sourceResource) {
      // A clip of the disk (« #ref1 »): continued like a take. It is not in the Sortie, so it is put
      // on the screen, where the user sees what is continued. (Left out, the Studio showed the cases
      // of a new video, all empty, while the proposal continued that clip.)
      const size = request.resolution ?? {};
      etat.extending = resourceRecord(assets.resource?.(values.sourceResource) ?? { id: values.sourceResource }, 'video', {
        name: values.sourceLabel,
        width: size.width,
        height: size.height,
      });
      kept[target] = etat.extending;
      etat.pinned = etat.extending.id;
    } else if (target === 'video') etat.extending = null;
    // Kept with the proposal: it stays the continuation of that clip whatever mode the user looks
    // at while it waits (setMode gives it back with Vidéo).
    current.extending = target === 'video' ? etat.extending : null;
    if (!values.sizeFree && values.size && !etat.extending) {
      draft.format = values.format ?? draft.format;
      draft.size = values.size;
      // (0.6.518) The size of the proposal as it is: no named resolution of before over it, once it is gone.
      draft.resolution = null;
    }
    current.seedBefore = draft.seed;
    // Ce que l'utilisateur écrivait là revient d'un clic, sous la proposition comme après elle.
    if (draft.prompt.trim() && draft.prompt !== values.prompt) {
      if (draft.prompt !== draft.ecrit) draft.before = ecrits().includes(target) ? draft.prompt : null;
      draft.ecrit = values.prompt;
    }
    if (values.seed !== null) draft.seed = String(values.seed);
    // The LoRAs of the workflow as the proposal has them: on with their strength, the others off.
    if (values.loras && workflow.loras?.length) {
      const chosen = new Map(values.loras.map(item => [item.id, item.strength]));
      for (const item of workflow.loras) {
        const choice = loraChoice(workflow, item, draft);
        choice.on = chosen.has(item.id) || !item.assistant;
        if (chosen.has(item.id) && Number.isFinite(chosen.get(item.id))) choice.strength = chosen.get(item.id);
      }
      current.lorasShown = JSON.stringify(loraArgs(workflow, draft));
    }
    if (!values.promptFree) draft.prompt = values.prompt;
    // (0.6.477) Its boxes, of a prompt of boxes; without, the piece is taken back, the boxes of the user kept (N8).
    Object.assign(draft, values.boxes ? { boxes: values.boxes, layout: true } : { layout: false });
    for (const [key, value] of Object.entries(values.settings))
      if (!values.settingsFree[key]) (draft.settings[workflow.id] ??= {})[key] = value;
    if (etat.mode !== target) setMode(target);
    // Its model, with the LoRAs of its family (takeModel), as when the user chooses it in the list.
    takeModel(draft, target, workflow);
    if (values.promptFree) draft.prompt = values.prompt;
    // Its cases are those of the proposal, and no other: an image the user had left in a case is not
    // part of what will be made, and shown there it said the contrary (a proposal without images
    // left them all in place). Each image of the proposal is in its case.
    draft.inputs = {};
    for (const entry of referenceInputs(values.references)) (draft.inputs[entry.role] ??= [])[entry.index] = entry.item;
    if (values.sizeFree && values.format && values.format !== draft.format && !etat.extending)
      Object.assign(draft, { format: values.format, size: values.size, resolution: null });
    else if (values.sizeFree && values.size)
      Object.assign(draft, { format: values.format ?? draft.format, size: values.size, resolution: null });
    if (values.framesFree && values.seconds !== null && workflow.lengths) {
      // The nearest length its bar has (`lengthShown`: edits() reads it).
      const near = workflow.lengths.seconds.reduce((best, value) =>
        Math.abs(value - values.seconds) < Math.abs(best - values.seconds) ? value : best,
      );
      values.lengthShown = near;
      draft[etat.extending ? 'extension' : 'length'] = near;
    }
    // (A setting on a bar, « Débruitage », shows its default until it is set: proposed at that
    // value, nothing is opened for it.)
    const onBar = key => {
      const setting = workflow.settings.find(item => item.key === key);
      return setting && fineSetting(setting) ? setting : null;
    };
    const shown = key => {
      const value = draft.settings[workflow.id]?.[key];
      return onBar(key) ? fineValue(onBar(key), value) : (value ?? '');
    };
    // (0.6.205) A setting under « Plus de réglages », which is opened for it; one set with a piece is in the
    // window of that piece, opened for it (0.6.204), and left open: the user sees the value set there, theirs
    // to change before « Générer » (one window at a time: the last piece set). (0.6.539) Not for the value its
    // model has by default (« person »): nothing of Moodix AI to see there, no window over the Studio.
    const defaultOf = key => workflow.settings.find(item => item.key === key)?.default;
    const rareBar = key => {
      const setting = workflow.settings.find(item => item.key === key);
      return Boolean(setting) && rareSetting(setting) && !pieceOf(workflow, setting);
    };
    for (const [key, value] of Object.entries(values.settings))
      if (values.settingsFree[key] && String(shown(key)) !== String(value)) {
        (draft.settings[workflow.id] ??= {})[key] = value;
        if (key === 'lyrics' && value) draft.lyrics = true;
        const inWindow = windowOf('setting-' + key);
        if (String(defaultOf(key) ?? '') === String(value)) continue;
        if (inWindow) [etat.pieceOpen, etat.advanced] = [inWindow, false];
        else if (rareBar(key)) [etat.pieceOpen, etat.advanced] = [null, true];
      }
    // What it sets and nothing else: the camera and the tries left by the user are not part of it, they come back with
    // the Studio once it is answered (giveBackSeed).
    current.cameraBefore = draft.camera;
    draft.camera = null;
    etat.tries = 1;
    current.asSet = asShown(current);
    etat.lit = litFor(current, workflow);
    render();
    current.pose = structuredClone(draft);
    if (sien) {
      reposer(ancienne, sien, current);
      render();
      // (Il regardait un autre mode : il y reste.)
      if (sien.mode !== target && request.autoAllow !== true) setMode(sien.mode);
    }
    // A character Moodix AI has just made: the prompt written from the video and that image, as the wand
    // writes it (the chat model comes back for it, then leaves the card again).
    if (request.scene && sceneInputs()) await writeScene(current);
    if (!etat.ai || etat.ai.stopped || etat.proposal !== current) return;
    endSetUp();
    // An image of a series the user asked for goes by itself once its first one was started (image-series.mjs).
    // (0.6.538) Asked to start by itself: the server says whether it may (« auto »), never the page.
    if (request.autoAllow === true) return approve({ alone: true });
    // « Générer » waits, « Refuser » beside it, until the user answers: the Studio is theirs (16/11).
  }
  /**
   * The model of a draft set without the list (a proposal of Moodix AI): the LoRAs the user added
   * follow their family, as in choose(). Left in place, those made for Krea 2 stayed on under MOSS
   * Image and went with the next « Générer » by hand.
   */
  function takeModel(draft, target, workflow) {
    const models = modelsOf(target),
      held = models.find(item => item.id === draft.workflow) ?? models.find(item => !item.unavailable) ?? models[0];
    if (held && held.family !== workflow.family) {
      draft.shelved[held.family] = draft.styles;
      draft.styles = draft.shelved[workflow.family] ?? [];
    }
    draft.workflow = workflow.id;
  }
  /** The images of a proposal, each with the slot of its role: [{ role, index, item, ref }]. */
  function referenceInputs(references) {
    const counts = {};
    return references.map((ref, index) => {
      const resource = ref.resource_id ? assets.resource?.(ref.resource_id) : null,
        record = ref.output_id ? etat.runs.find(item => item.id === ref.output_id) : null,
        output = record?.outputs?.[ref.output_index ?? 0] ?? null,
        // The role as the verb names it (a video to follow is its « source »), else the slot's.
        role = ref.as ?? (ref.role in ROLES ? ref.role : ref.role === 'msr_image' ? 'reference' : ref.role),
        width = resource?.width ?? output?.width ?? record?.parameters?.width,
        height = resource?.height ?? output?.height ?? record?.parameters?.height;
      const item = {
        source: ref.resource_id
          ? { resource: ref.resource_id }
          : ref.output_id
            ? {
                output: ref.output_id,
                ...(ref.output_conversation ? { conversation: ref.output_conversation } : {}),
                // (0.6.596) Its place in its run: the second picture of a batch was read as the first.
                ...(ref.output_index > 0 ? { index: ref.output_index } : {}),
              }
            : null,
        // An image joined to the message is neither a take nor a reference of the project: its
        // picture is the one the server gives for the card of the proposal (`preview`).
        preview:
          resource?.previewUrl || resource?.originalUrl || output?.thumbUrl || output?.originalUrl || ref.preview || '',
        name: ref.label || ref.roleLabel || ROLES[role] || 'Entrée',
        ...(width > 0 && height > 0 ? { width, height } : {}),
        ref: index,
        role,
      };
      counts[role] = (counts[role] ?? -1) + 1;
      return { role, index: counts[role], item, ref };
    });
  }
  /** Moodix AI has set the Studio, or its proposal went: the Studio is the user's again. */
  function endSetUp() {
    if (etat.ai) etat.ai.stopped = true;
    etat.ai = null;
    lockStudio(false);
    status(false);
    render();
  }
  return { givenPiece, propose, takeModel, referenceInputs };
}
