/**
 * La bobine et la Distribution du projet, dont le Studio crée les prises.
 */
import { setupDistribution } from '../../distribution.mjs';
import { setupMontage } from '../../montage.mjs';
import { dragGhost } from '../glisser.mjs';
import { mediaOf } from '../valeurs.mjs';

export function laBobine(studio) {
  const {
    etat, api, node, icon, notice, oublierAvis, viewOutput, showArchives, onCast, waitForModel, ensureConversation,
    file, queueBlock, enCours, project, projects, nameOf, refresh, render, composerTool, outputSource, whyNot, reelActs, removeAll,
    carrying, load, conversation,
  } = studio;
  // (0.6.148) The Bobine (ex-Montage, public/montage.mjs): a page of its own beside the Studio, which
  // holds it here because it creates its takes as takes of the Studio. The page shows it (`bobine()`).
  // (0.6.151) The model the takes of the Bobine are asked to: LTX 2.5, when it is ready here.
  // (0.6.461, Bobine Pro, B04) The one of each take, chosen in its card among the models that make videos, one by family
  // (axolithe-agent/catalogue.rs): its workflow for a new take and for a suite, also one that lacks its files (the
  // server offers them), and the longest it makes.
  const bobineModels = () => etat.info?.video ?? [],
    bobineModel = (verb, family = 'ltx25') => bobineModels().find(model => model.family === family)?.[verb] ?? null;
  // (0.6.690) La Distribution du projet (public/distribution.mjs) : ses personnages et ses lieux. Lue pour le projet
  // montré dès que la bobine la demande. (0.6.897) Elle se voit sur les prises et se règle dans la fenêtre d'une image.
  const distribution = setupDistribution({
    api,
    node,
    icon,
    notice,
    project: () => project(),
    // (0.6.723) Où une réplique dite par un personnage est gardée : la conversation du Studio.
    conversation: () => ensureConversation(),
    // (0.6.766) Cette réplique gardée : les prises lues à nouveau, la colonne des Prises avec elles (montage.refreshed),
    // comme une image importée.
    taken: () => refresh().catch(() => {}),
    runs: () => etat.runs,
    // Une prise des Prises glissée sur les images d'une fiche.
    carriedTake: () => etat.carried,
    uses: () => montage.castUses(),
    changed: () => {
      montage.castChanged();
      onCast();
      if (etat.bound && !etat.bound.sound) render();
    },
    // (0.6.695, « Amener la bobine ») Une image créée par le chemin normal d'une création (sa prise rangée aux
    // Archives) : décrite dans la fiche, ou la planche d'un personnage par Qwen-Image-Edit.
    create: wanted => studio.generate({ ...wanted, styles: [], edits: {}, montage: {} }),
    composer: () => composerTool(),
    inputOf: record => outputSource(record),
    busyWith: () => whyNot(),
    // Une image de l'ordinateur : une prise de la conversation du Studio, puis les prises lues à nouveau.
    importFile: async file => {
      const conversationId = await ensureConversation();
      const made = await (
        await api('distribution/import', file, {
          raw: true,
          headers: {
            'Content-Type': file.type || 'application/octet-stream',
            'X-Cast-Name': encodeURIComponent(file.name ?? 'Image'),
            'X-Cast-Project': encodeURIComponent(project()),
            'X-Cast-Conversation': conversationId,
          },
        })
      ).json();
      await refresh().catch(() => {});
      return etat.runs.find(item => item.id === made.id) ?? made;
    },
    plans: member => montage.castPlans(member),
    showPlan: id => montage.select(id),
    bound: () => (etat.bound && !etat.bound.sound ? etat.bound.id : null),
    castInto: (id, member) => montage.castInto(id, member),
  });
  /** (0.6.690) Les membres de la Distribution du projet montré, null tant qu'ils ne sont pas lus (lus alors). */
  function castMembers() {
    if (project()) distribution.projectChanged();
    return distribution.members();
  }
  const montage = setupMontage({
    // (0.6.690) La Distribution : ses membres, que les prises à créer suivent ; (0.6.897) ce qu'une prise est pour elle
    // (l'image d'un personnage, d'un lieu), ceux qu'aucune prise ne montre, et leur fiche posée contre leur tuile.
    cast: () => castMembers(),
    castPanel: distribution,
    composer: () => composerTool(),
    // (0.6.695) Un plan posé par « Premier plan » ou « + » : le curseur dans son texte, à gauche.
    focusText: () =>
      requestAnimationFrame(() => requestAnimationFrame(() => document.querySelector('#studio-view .studio-prompt-field textarea')?.focus?.())),
    api,
    node,
    icon,
    notice,
    oublier: oublierAvis,
    project: () => project(),
    projects: () => projects(),
    titleOf: id => nameOf(id),
    runs: () => etat.runs,
    partialRuns: () => etat.partialRuns,
    refresh: () => refresh(),
    ensureConversation: () => ensureConversation(),
    // (0.6.600) A click on a take of the Prises or of the bobine: on the screen of the page (watchTake), « Ouvrir » in
    // its menu (takeMenu, a right click). (0.6.841, « on s'attend à ce qu'il s'ouvre en grand ») A take of the Prises
    // clicked opens in the window of a take (openTake), as in the Archives; it comes on the screen of the page by
    // being dropped there (showTake still, and for a click on a take of the bobine).
    showTake: record => studio.watchTake(record),
    takeActs: (record, plan) => reelActs(record, plan),
    openTake: record => viewOutput(record, record.outputIndex ?? 0),
    openArchives: showArchives,
    unfold: () => etat.edges?.plier(false),
    queueBlock,
    enCours,
    film: file && {
      partir: ({ projet, conversationId }, id) => file.filmer(projet, id, conversationId),
      attend: plan => file.attendent().some(un => un.bobine?.plan === plan),
      rate: plan => file.elements().find(un => un.etat === 'echec' && un.bobine?.plan === plan)?.erreur ?? '',
    },
    takeMenu: (record, anchor, focus) => studio.takeMenu(record, anchor, focus),
    castMenu: (member, anchor) => studio.castMenu(member, anchor),
    // (0.6.928) « Supprimer » of the takes chosen in the Prises: the Studio's deletion, as for the Archives.
    removeAll: records => removeAll(records),
    deleteHeld: () => (etat.working ? 'Attendez la fin de la génération en cours pour supprimer.' : ''),
    // (0.6.820, his feedback of 05/12: « ça devrait nous ramener sur la bobine ») The time of the bobine aimed at (its
    // ruler, its marker, the void of a track, Origine, Fin, the space bar): the bobine back on the screen, at once.
    aimed: () => {
      if (etat.screenOn !== 'reel') studio.lookAtBobine();
    },
    // (0.6.820) The space bar with a take that plays on the screen reads it there, as its button says
    // (« Lecture (Espace) »): it read the bobine behind the take, unseen.
    playsTake: () => etat.screenOn === 'media' && studio.toggleTake(),
    // (0.6.600) The take being made by the page, first in the Prises: its number already, its picture so far.
    coming: () => studio.comingTake(),
    // (0.6.600, lot 4) A take to create chosen on the timeline: set in the panel of creation.
    onElement: id => studio.bindElement(id),
    // (0.6.909) An empty place of an image of a take to create clicked on the track: asked in Image.
    // (0.6.600) A take of the Prises carried: the cases of the panel light up and take it (carried, carrying).
    carryInto: record => {
      etat.carried = record;
      carrying(record ? mediaOf(record) : null);
    },
    // (0.6.169) A take carried from its « Prises » as the Sortie carries one: small, tilted, under the hand.
    dragImage: (tile, transfer, media, take, size) => dragGhost(tile, transfer, media, take, size),
    // (0.6.142) A take to create is created as a take of the Studio is: the same request, in the
    // conversation, one creation at a time. The bobine stays on screen meanwhile (`montage`).
    // (0.6.600, lot 4) With what the panel set for it (its LoRA, its settings changed: `todo.studio`), sent by the
    // bobine.
    create: (wanted, hooks) =>
      studio.generate({
        ...wanted,
        styles: Array.isArray(wanted?.styles) ? wanted.styles : [],
        edits: wanted?.edits && typeof wanted.edits === 'object' ? wanted.edits : {},
        montage: hooks ?? {},
      }),
    halt: () => studio.stop(),
    // (0.6.175) Why a take of the Bobine cannot be created now: its « Créer » is greyed by it, and says it.
    busyWith: () => whyNot(),
    // (0.6.181) A take of a bobine followed again here (asked before a reload): which, and how far it is.
    // (0.6.182) With its step and how long it has been, as for a take the Bobine asked itself.
    followed: () =>
      etat.working?.place && !etat.working.chat
        ? { ...etat.working.place, fraction: etat.working.fraction, label: etat.working.label, time: etat.working.time, preview: etat.working.preview }
        : null,
    inputOf: record => outputSource(record),
    // (0.6.151) Every take of the Bobine, new or suite, is asked to LTX 2.5 by its name when it is
    // ready here (« Oui, LTX 2.5 », 20/11): it makes the length drawn, from a fraction of a second.
    // (0.6.461) None for one this computer cannot run: the Bobine says why, and asks nothing of it.
    modelFor: (verb, family) => {
      const tool = bobineModel(verb, family);
      return tool && !tool.unavailable ? tool.id : null;
    },
    // (0.6.152) The longest it makes at once: a take longer than it is made in equal parts.
    longestFor: (verb, family) => bobineModel(verb, family)?.longest ?? null,
    // (0.6.519) Its name and the sizes it makes (`limits`): a take to create says a size of the bobine it does not
    // make.
    workflowOf: (verb, id) => (etat.info?.tools?.[verb] ?? []).find(item => item.id === id) ?? null,
    videoModels: () => bobineModels(),
    // (0.6.464) Read again once a download made in the Bobine ends, or the settings closed: its list said a model missing
    // that was there. (The Studio reads them so too, when it comes on screen.)
    relist: () => load(),
    // (0.6.146) What happens in a plan, written by Axolithe from its photos: the chat model comes
    // back first when it has left the card, as for « Enrichir le prompt »; the takes of the conversation shown
    // are named in the request, the others by their own conversation.
    // (0.6.153) Enrichir: the text of a take detailed by the chat model, as the wand of the Studio does.
    enrich: async (asked, { signal = new AbortController().signal } = {}) => {
      await etat.releasing;
      await waitForModel(api, signal, () => {});
      // (0.6.589) With the images of the take, named in the conversation shown.
      const inputs =
        Array.isArray(asked.inputs) && asked.inputs.length ? { inputs: asked.inputs, conversationId: conversation() } : {};
      return (await api('studio/enrich', { prompt: asked.prompt, verb: asked.verb, ...inputs }, { signal })).json();
    },
    write: async (asked, { signal } = {}) => {
      await etat.releasing;
      await waitForModel(api, signal, () => {});
      return (await api('montages/describe', { ...asked, conversationId: conversation() }, { signal })).json();
    },
    // (0.6.162) The plan of a request written in the Bobine (« invente la suite »), asked to the chat
    // model in a request of its own, as its texts are: the bobine goes with it as the page has it.
    arrange: async (asked, { signal, onStatus = () => {} } = {}) => {
      await etat.releasing;
      // (0.6.510) The Bobine says the chat model is starting (« Chargement du modèle »), then that it arranges.
      await waitForModel(api, signal, status => onStatus(status.state));
      return (
        await api('montages/arrange', { project: project(), conversationId: conversation(), montage: asked.montage, request: asked.request, previous: asked.previous }, { signal })
      ).json();
    },
    // (0.6.144) What a plan would be made with and in how long: the request of a creation, asked
    // only to be told (`estimate`), of which the server keeps nothing. No conversation is made for
    // it: the takes of the conversation shown are named in it, the others by their own.
    estimate: async wanted =>
      (
        await api('tools/action', {
          conversationId: conversation() ?? globalThis.crypto.randomUUID(),
          project: project(),
          studio: true,
          name: wanted.verb,
          arguments: wanted.args,
          ...(wanted.size ? { size: wanted.size } : {}),
          estimate: true,
        })
      ).json(),
  });
  return { bobineModels, distribution, castMembers, montage };
}
