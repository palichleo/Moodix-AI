/**
 * Un tour conduit par le serveur, vu de la page (tours.mjs) : ce qu'il montre dans le fil, suivi, puis relu à sa fin.
 */
import { noeud } from '../composants/noeud.mjs';
import { memoryOf } from '../parametres/llm/modele.mjs';
import { removedNotice } from '../reference-picker.mjs';
import { vueDuTourEnCours } from '../tours.mjs';
import { callNote, closedCalls, conversationTitle, settledNotes } from '../transcript.mjs';
import { poserLesLivres } from './attente.mjs';
import { chargementDuModele } from './chargement.mjs';
import { savedUser } from './fil/relire.mjs';

/**
 * What is kept of a conversation: without the pictures read for one turn, and every call followed by
 * its result (closedCalls: the card of a video that waits is saved before its answer, 0.6.27).
 */
export function archiveMessages(messages) {
  // The copies of a take the model looked at (« analyser les images ») are for their turn too (0.6.341): the disk
  // never keeps them (axolithe-store/conversations.rs), and kept here they went to the model again at every message of the page.
  const copy = part => part?.type === 'image_url' && !part.file,
    copied = message => message.internal && Array.isArray(message.content) && message.content.some(copy),
    words = message => ({ ...message, content: message.content.filter(part => !copy(part)) });
  return closedCalls(
    messages
      .filter(message => !message.resourceId && !message.outputId)
      .map(message => (copied(message) ? words(message) : message)),
  );
}
/** The verbs of a creation (lib/tasks.json): those the Studio takes are said with a turn. */
export const CREATION_VERBS = [
  'create_image',
  'create_video',
  'extend_video',
  'replace_character',
  'create_audio',
  'upscale',
  'interpolate',
  'refilm_video',
  'create_object',
];

export function tourDuServeur(axolithe) {
  const {
    state, node, api, notice, conversationGardee, reprendreLeTour, llmServerId, activeModel, shownHere, asideOf, messagesOf,
    userMessage, assistantMessage, scrollToBottom, backHere, missingFile, renderText, holderOf, beginTurn, titleOf,
    syncGenerating, turnActions, updateControls, endTurn, worksOver, rendreLesMessages, remettreDansLaSaisie, bloquer,
    rerender, suivreLaSuite, persistConversation, nameHere, reponseDuSousAgent, noterRevision,
  } = axolithe;
  /** La ligne « Le modèle se charge » d'une réponse (chat/chargement.mjs) ; `attente` : ce qu'elle dit en attendant. */
  const modelLoading = (view, attente) =>
    chargementDuModele({ view, attente, etat: () => state.status, accepter: accepterLeContexte });
  /** Le contexte plus petit proposé pendant qu'un modèle s'ouvre, accepté : gardé dans ses réglages, le modèle rouvert avec lui. */
  async function accepterLeContexte(contexte) {
    const id = llmServerId(activeModel() ?? { id: 'current' });
    try {
      const { config } = await (await api('llm/context', { contextSize: contexte })).json();
      state.config = config;
      state.llmValues = { ...(state.llmValues || {}), [id]: memoryOf(config) };
      axolithe.contextMeter.schedule();
      return true;
    } catch (error) {
      notice(error.message);
      return false;
    }
  }
  /** `talk`: who holds the conversation of the turn (state, or the conversation set aside, 0.6.81). */
  function chatRequest(messages, tools = true, resources = true, talk = state) {
    const context = talk.conversationInstructions ?? (talk.messages?.length ? '' : state.globalInstructions || '');
    const instructions = context
      ? '\n\nContexte fourni par l’utilisateur au démarrage de cette conversation :\n' + context
      : '';
    return {
      messages: [
        {
          role: 'system',
          content:
            'Tu es un assistant local utile. Réponds dans la langue de l’utilisateur. Décris honnêtement les images et signale tes incertitudes.' +
            instructions,
        },
        // The consigne of a creation that failed is for the message it failed in, not the next ones.
        ...settledNotes(messages),
      ],
      // The switch of the local model; a remote one reflects with the effort chosen for it (model-choice.mjs).
      thinking: state.status?.remote ? true : state.thinking,
      tools,
      resources,
      // The references the model knows are those of the conversation's project.
      project: talk.projectId || 'inbox',
    };
  }
  /**
   * What a turn of the server needs of the page to show it as sendMessage showed it (tours.mjs): the
   * same blocks, lines and cards.
   */
  const toursUI = {
    /** Une création proposée par la réponse : dans le fil, et dans le Studio quand c'est de là qu'on l'a demandée. */
    creation: ({ request, fromStudio, ...args }) =>
      state.creations.duTour({ ...args, request, fromStudio: fromStudio || Boolean(request.scene), purpose: request.purpose ?? '' }),
    suivre: args => state.creations.suivre(args),
    creationsFinies: view => {
      state.creations.finir(view);
      state.films.finir(view);
    },
    // Ce que le tour `tourId` demande, au bout du fil (chat/demandes/) ; `demande` vide : plus rien.
    accord: args => state.demandes.accord(args),
    // (20/12) Le plan de travail du modèle, en haut à droite de la zone de lecture (chat/plan.mjs) : celui de la réponse
    // `tourId` pendant qu'elle se fait, retiré à sa fin (`taches` vide).
    plan: ({ tourId, talkId, taches }) =>
      taches?.length ? state.plan?.montrer({ tourId, talkId, taches }) : state.plan?.retirer(tourId),
    // (21/12) Des messages en attente partis au modèle pendant la réponse : leur pastille s'en va, et ils rejoignent la
    // conversation au-dessus de ce qu'Axolithe écrit ensuite (`coupe` : un bloc neuf, rendu).
    livres: ({ view, talkId, arrivees, coupe }) => {
      state.arrivees?.partis(arrivees.map(arrivee => arrivee.id));
      // (21/12) Dans la page de sa conversation, montrée ou mise de côté ; ni l'une ni l'autre : relue à son retour.
      if (!shownHere(talkId) && !asideOf(talkId)) return;
      // (Où que soit sa page : mise de côté, elle n'est pas « connected ».)
      const hote = messagesOf(talkId);
      return poserLesLivres(hote, { view, arrivees, coupe }, texte => userMessage(texte, [], [], hote), () => assistantMessage(null, { host: hote, talkId }));
    },
    // (24/12) Une lecture de nombreux fichiers commence : son bloc, au bout de la réponse, sous les mots qu'elle écrit encore.
    lecture: ({ view, lecture }) => {
      const bloc = state.lectures?.neuve(lecture);
      if (bloc) view.article.append(bloc);
    },
    // (21/12) Un sous-agent démarre dans la réponse : sa ligne, là où elle en est (chat/sous-agents.mjs).
    sousAgent: ({ view, talkId, evenement }) => {
      state.sousAgents?.annonce({ view, talkId, evenement });
      if (shownHere(talkId)) scrollToBottom();
    },
    // (21/12) Un sous-agent écrit à Axolithe pendant son travail : son message, aussitôt, sous ses blocs.
    messageDuSousAgent: ({ view, talkId, evenement }) => {
      state.sousAgents?.message({ view, evenement });
      if (shownHere(talkId)) scrollToBottom();
    },
    /** L'image d'un personnage, vérifiée avant la vidéo : dans le Studio quand c'est lui qui l'a préparée, sinon dans le Chat. */
    async verifierPersonnage({ record, talkId, signal, fromStudio }) {
      if (!fromStudio) return state.creations.verifierPersonnage({ talkId, signal });
      await backHere(talkId, signal);
      return state.studio.checkCharacter(record, signal);
    },
    modelLoading: (view, text) => modelLoading(view, text),
    missingFile: (view, request, history, talkId) => missingFile(view, request, history, talkId),
    quietEnd: view => {
      view.silent = true;
      view.body.replaceChildren(node('div', 'message-step', 'Axolithe répondra à votre prochain message.'));
      if (view.article?.dataset) view.article.dataset.regenerate = 'no';
    },
    // (21/12) Un nouveau bloc va dans la page de sa conversation `talkId` (montrée ou mise de côté) ; la suite d'un bloc,
    // après lui.
    assistantMessage: (parent, talkId) => assistantMessage(parent, parent ? {} : { host: messagesOf(talkId), talkId }),
    modeleSeCharge: () => state.status?.state === 'loading',
    renderText: (target, text, comment) => renderText(target, text, comment),
    scrollToBottom: () => scrollToBottom(),
    shownHere: id => shownHere(id),
    notice: message => notice(message),
    node: (...args) => node(...args),
    removedNotice: removed => removedNotice(removed),
    referencesChanged: () => void axolithe.assetsUI.refresh().catch(() => {}),
    /** Une question sur vos prises ; répondue, sa ligne dit la réponse, comme la conversation relue la dira. */
    async askTakes({ view, request, ...args }) {
      const said = await state.demandes.demander({ request, ...args });
      if (!said || !request.call) return said;
      const line = callNote(request.call, { role: 'tool', tool_call_id: request.call.id, content: JSON.stringify(said) });
      if (view.body.textContent.trim()) view.placer(noeud('p', { classe: 'message-note', texte: line }));
      else view.body.replaceChildren(node('div', 'message-step', line));
      return said;
    },
    get citedTakes() {
      return axolithe.citedTakes;
    },
    get contextMeter() {
      return axolithe.contextMeter;
    },
    // Un film : chaque plan dès que le serveur l'a écrit, puis sa demande ; demandé du Studio, il va sur la bobine ouverte.
    planDuFilm: args => state.films.plan(args),
    filmEcrit: args => state.films.ecrit(args),
    film: args => state.films.poser(args),
  };
  /**
   * The turn `tour` of conversation `id` the server leads without this page (the page reloaded, another tab):
   * followed, stopped by « Interrompre » as on the page that sent it, then read again.
   */
  async function followServerTurn(id, tour, views = null) {
    // (21/12) Ce tour dans le registre des tours, de `debut` à `fin` : plus un travail de la page (state.work), ni
    // son arrêt state.controller (« Interrompre » prend celui du tour de la conversation montrée).
    let registered = null,
      relue = () => {};
    const controller = new AbortController();
    try {
      await reprendreLeTour({
        api,
        fil: state.fil,
        ui: toursUI,
        conversationId: id,
        tour,
        // What the conversation already keeps of this turn is drawn: it goes on there, under the same name.
        vue: vueDuTourEnCours(views, holderOf(id).messages),
        messages: views ? holderOf(id).messages : [],
        signal: controller.signal,
        debut: () => {
          registered = beginTurn(id, controller);
          registered.title = titleOf(id);
          // Finie, sa conversation est encore à relire : un message envoyé avant y serait effacé.
          registered.relue = new Promise(fini => (relue = fini));
          syncGenerating();
          turnActions();
          updateControls();
        },
        fin: () => {
          endTurn(id, registered);
          syncGenerating();
          worksOver();
        },
        relire: async (conversationId, { arrete = false, fin = {} } = {}) => {
          const kept = await conversationGardee(api, conversationId);
          noterRevision(conversationId, kept.revision);
          // (23/12) Finie avec des messages en attente : la réponse qu'ils lancent les a peut-être déjà écrits. Ils ne
          // reviennent pas dans la saisie, et suivreLaSuite les montre.
          if (fin.etat === 'fini')
            for (let reste = state.arrivees?.de(conversationId).length ?? 0; reste && kept.messages.at(-1)?.role === 'user'; reste--) {
              kept.messages.pop();
              kept.incomplete = false;
            }
          // (21/12) Montrée, ou mise de côté pendant qu'une autre est à l'écran : ses messages sont ceux du serveur. Ni
          // l'une ni l'autre : relue à son ouverture.
          const talk = holderOf(conversationId),
            shown = talk === state;
          if (!shown && talk !== asideOf(conversationId)) return;
          if (arrete) await rendreLesMessages(conversationId);
          // Stopped before a word: its message back in the box, not sent, as on the page that sent it. En échec, il reste
          // dans le fil, et un bloc dit pourquoi.
          const last = kept.messages.at(-1),
            alone = last?.role === 'user' && !last.internal,
            stuck = alone && fin.etat === 'echec',
            unsent = kept.incomplete && alone && !stuck;
          if (unsent) remettreDansLaSaisie(conversationId, savedUser(last), shown);
          talk.messages = unsent ? kept.messages.slice(0, -1) : kept.messages;
          talk.archiveSnapshot = { messages: kept.messages, incomplete: kept.incomplete && !stuck };
          if (stuck) bloquer(conversationId, fin);
          // (21/12) Pas montrée : dessinée telle que le serveur l'a gardée à son retour (loadConversation).
          if (!shown) {
            talk.redraw = true;
            return;
          }
          const views = rerender(conversationId);
          // Stopped here: said under what Axolithe had written, as on the page that sent it.
          const said = views && [...views.values()].at(-1);
          if (arrete && !unsent && said && !said.arretDit) said.note.textContent = 'Interrompu.';
        },
      });
      // (22/12) Des messages écrits pendant elle : la réponse qu'ils lancent au serveur est suivie aussi, comme celle d'un message.
      if (state.arrivees?.de(id).length) void suivreLaSuite(id);
    } catch (error) {
      notice(error.message);
    } finally {
      relue();
    }
  }
  /**
   * The end of a turn the server led: its copy of the conversation becomes the page's (the message put
   * back in the box left out, as when it is opened). (22/12) `parti: false` : le serveur n'a pas reçu le message (`content`,
   * avec ce qui y était collé).
   */
  async function keptByServer(talkId, { output, reasoning, usedTool, nothing, complete, reste, parti, content, colle, view, text, images, videos }) {
    // Sa fin se dit au bout de la réponse, sous ce qu'elle a montré.
    if (usedTool && !output && !reasoning && !nothing && !view.generation && !view.silent) {
      view.body.replaceChildren();
      // (Sa note dit déjà pourquoi elle s'est arrêtée.)
      if (complete || !view.note.textContent)
        view.placer(noeud('p', { classe: 'message-note', texte: complete ? 'Aucune réponse finale reçue.' : 'Interrompu.' }));
    }
    if (view.note.textContent) view.placer(view.note);
    let kept;
    try {
      kept = await conversationGardee(api, talkId);
    } catch {
      // (Il n'est que dans la page : gardé dès que le serveur répond.)
      if (reste) await persistConversation(talkId);
      return;
    }
    const seul = message => message?.role === 'user' && !message.internal,
      // Resté dans le fil sans être arrivé au serveur : il va au bout de ce que le serveur garde, au lieu d'en disparaître.
      aGarder = Boolean(reste && !parti && !seul(kept.messages.at(-1))),
      messages = aGarder ? [...kept.messages, { role: 'user', content, ...(colle ? { colle } : {}) }] : kept.messages,
      unsent = (kept.incomplete || aGarder) && seul(messages.at(-1)),
      // (`reste` : sans réponse, il est dans le fil, pas dans la saisie ; gardé ainsi.)
      waits = unsent && !reste;
    noterRevision(talkId, kept.revision);
    holderOf(talkId).messages = waits ? messages.slice(0, -1) : messages;
    holderOf(talkId).archiveSnapshot = { messages: [...messages], incomplete: kept.incomplete && !(unsent && reste) };
    if (unsent && reste) await persistConversation(talkId);
    if (output || reasoning || usedTool || nothing) {
      const joined = videos.length && !images.length ? 'Une vidéo à explorer' : 'Une image à explorer';
      nameHere(talkId, conversationTitle(text).slice(0, 120) || joined);
    }
  }
  /**
   * (21/12) Le tour d'un sous-agent suivi dans sa vue (reprendreLeTour) : ses blocs dans la vue, ses messages en attente
   * qui partent ; ni zone des accords (ses demandes passent par la conversation principale), ni plan. `quitter` : la vue
   * fermée, il n'est plus suivi, sans s'arrêter.
   */
  function suivreLeSousAgent({ conversationId, tour, hote, nom, quitter, relire, vue, messages }) {
    const ui = {
      ...toursUI,
      assistantMessage: parent => reponseDuSousAgent(hote, parent, nom),
      accord: () => {},
      plan: () => {},
      shownHere: () => false,
      livres: ({ view, arrivees, coupe }) => {
        state.arrivees?.partis(arrivees.map(arrivee => arrivee.id));
        return poserLesLivres(hote, { view, arrivees, coupe }, texte => userMessage(texte, [], [], hote), () => reponseDuSousAgent(hote, null, nom));
      },
    };
    return reprendreLeTour({
      api,
      fil: state.fil,
      ui,
      conversationId,
      tour,
      vue,
      messages,
      quitter,
      relire: () => relire(),
      debut: () => {},
      fin: () => {},
    });
  }
  return { modelLoading, chatRequest, toursUI, followServerTurn, keptByServer, suivreLeSousAgent };
}
