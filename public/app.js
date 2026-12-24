import { refreshLight, showTakeReady } from './room.mjs';
import { setupFond } from './vivant/fond.mjs';
import { imageReference, taper, withReference, withoutReference } from './reference-tokens.mjs';
import { markReferences, removedNotice, setupReferencePeek, setupReferencePicker } from './reference-picker.mjs';
import { setupUnexpectedErrors } from './unexpected-errors.mjs';
import { setupLibrary } from './prises/archives.mjs';
import { setupCitedTakes } from './cited-takes.mjs';

/** The title of a conversation before its first message gives it one (« Nouveau chat » from 0.5.109 to
 * 0.5.129, the words of the fil again since 0.6.0). */
const UNTITLED = 'Nouvelle conversation';
const untitled = title => title === UNTITLED || title === 'Nouveau chat';
import { setupProjectNavigation } from './project-navigation.mjs';
import { setupSettingsSearch } from './settings-search.mjs';
import { setupSettingsTabs } from './settings-tabs.mjs';
import { setupSettingsPages } from './settings-pages.mjs';
import { setupCoquille } from './parametres/coquille.mjs';
import { setupModelCopies } from './parametres/copies.mjs';
import { aJour, choixDeLlama, numeroDe } from './parametres/llama.mjs';
import { cloudAmount } from './cloud-spending.mjs';
import { setupCloudSettings } from './cloud-settings.mjs';
import { setupComputerLive } from './computer-live.mjs';
import { setupInterfaceSettings } from './parametres/interface.mjs';
import { setupHelpTips, wholeWhenCut } from './help-tips.mjs';
import { HELD_WORDS } from './creation-mots.mjs';
import { blocDeLaFile, fileDesCreations } from './studio/file.mjs';
import { parLaFile } from './studio/lancer.mjs';
import { retourALOnglet } from './fenetre/retour.mjs';
import { annonceDesCreations } from './fenetre/annonce.mjs';
import { detachedTakes, leavingQuestion, reattached, takesWord } from './detached-takes.mjs';
// When a conversation went to the bin of the history, as the fil says its dates (0.6.103).
import { shortDate } from './project-navigation.mjs';
import { setupAssets } from './assets-ui.mjs';
import { clipPlayer } from './take-player.mjs';
import { quoteText, setupCopy } from './copy.mjs';
import { STUDIO_LINE, aboutTakes, callNote, closedCalls, conversationTitle, isCreation, lastExchange, ouvreUnTour, settledNotes, spokenText } from './transcript.mjs';
import { setupSettingsGuard } from './settings-guard.mjs';
import { setupSettingsAutosave, watchSettingsFields } from './settings-autosave.mjs';
import { setupContextMeter } from './context-meter.mjs';
import { setupMiseAJour } from './fenetre/mise-a-jour.mjs';
import { brouillonsAilleurs, brouillonsDeRetour, compactSession, placeDuFil, remettreLaPlace } from './fenetre/reprise.mjs';
import { poserLeTexte } from './chat/texte.mjs';
import { setupNativeWorkflows } from './native-workflow-ui.mjs';
import { dataBlob, prepareImages } from './images.mjs';
import { layoutCaption } from './layout-boxes.mjs';
import { isVideo, splitVideos, withVideos } from './chat-videos.mjs';
import { setupStudio } from './studio.mjs';
import { DICTATING, setupDictation } from './dictation.mjs';
import { DONE_MS, lookedWords, markTakes, pillView, takeMark } from './conversation-corner.mjs';
import { petitChat } from './chat/petit.mjs';
import { demander } from './composants/question.mjs';
import { bouton, boutonIcone } from './composants/bouton.mjs';
import { icone, noeud } from './composants/noeud.mjs';
import { avancer, vif } from './vivant/vif.mjs';
import { lookedBubble, lookedOnScreen, lookedSent, sameLook } from './conversation-corner.mjs';
import { setupDictationSettings, whereLine } from './dictation-settings.mjs';
import { setupGraphicsCards } from './graphics-cards-ui.mjs';
import { generationPlace, namedCards } from './graphics-cards.mjs';
import { setupTokenControls, setupComputeControls, setupTemperatureControl } from './settings-controls.mjs';
import { beforeSending, waitForModel } from './model-ready.mjs';
import { setupRemoteModels } from './remote-llm-ui.mjs';
import { computeNames, localLine } from './llm-lines.mjs';
import { setupLlmAdd } from './llm-add.mjs';
import { setupModelChoice, thinkingLevel } from './model-choice.mjs';
import { quiDemande } from './chat/demandes/accords.mjs';
import { blocageDit } from './chat/demandes/blocage.mjs';
import { demandesDuChat } from './chat/demandes/demandes.mjs';
import { estUnSousAgent, registreDesSousAgents, resultatDe } from './chat/sous-agents.mjs';
import { vueSousAgent } from './chat/vue-sous-agent.mjs';
import { bandeDuChat } from './chat/bande.mjs';
import { programmesDuChat } from './chat/programmes.mjs';
import { estUneLecture, lecturesDuChat } from './chat/lectures.mjs';
import { messagesEnAttente, poserLesLivres, texteDe as texteEnAttente } from './chat/attente.mjs';
import { seraitPerdu } from './fenetre/depart.mjs';
import { traceDeReponse } from './chat/trace/trace.mjs';
import { estUneNote, pasParti, remisesDuChat } from './chat/remettre.mjs';
import { tourGarde } from './chat/trace/appels.mjs';
import { setupWindowBar } from './fenetre/fenetre.mjs';
import { setupTabs } from './fenetre/barre.mjs';
import { poserDecoupe } from './fenetre/decoupe.mjs';
import { setupWorkspace } from './workspace.mjs';
import { setupAutorisations } from './autorisations.mjs';
import { setupPromptExamples } from './prompt-examples.mjs';
import { partir } from './chat/passage.mjs';
import { missingFileCard } from './missing-file.mjs';
import { askMenu, setupGlassSelects } from './glass-menu.mjs';
import { chapitres } from './chat/chapitres.mjs';
import { suivreLaCarteOccupee } from './chat/carte-occupee.mjs';
import { suivreLeDossierDesModeles } from './dossier-modeles.mjs';
import { chargementDuModele } from './chat/chargement.mjs';
import { filLeger } from './chat/fil-leger.mjs';
import { panneauDuPlan } from './chat/plan.mjs';
import { saysGo, saysYes } from './studio-explain.mjs';
import { placeVide } from './chat/creations/cadres.mjs';
import { creationsDuChat } from './chat/creations/creations.mjs';
import { gestesDesPrises } from './chat/creations/gestes.mjs';
import { formeDe, petiteImage, prisesDuFil } from './chat/creations/prise.mjs';
import { filmsDuChat } from './chat/film/films.mjs';
import { accepterLePrix } from './prix.mjs';
import { castWord, memberOfTake } from './distribution-model.mjs';
import { setupExternalLinks } from './external-links.mjs';
import { setupChemins } from './chat/chemins.mjs';
import { vignette } from './chat/agrandir.mjs';
import { fillCopies, forgetCopies, needsCopies, rememberCopy, withoutCopies } from './session-copies.mjs';
// Le serveur conduit chaque tour du chat. La page écoute ses événements.
import { setupFil } from './fil.mjs';
import { verifierLesMaquettes } from './chat/apercu/dessin.mjs';
import { maquettesDuChat } from './chat/apercu/maquettes.mjs';
import { conversationGardee, reprendreLeTour, suivreLesAvis, tourParLeServeur, tourVivant, vueDuTourEnCours } from './tours.mjs';

const $ = id => document.getElementById(id);
const state = {
  view: 'chat',
  // The project the Pellicule shows ('all': every one).
  libraryProject: 'all',
  projectId: 'inbox',
  projects: [{ id: 'inbox', name: 'Conversations' }],
  projectWorking: false,
  token: '',
  // The version of the application this page is the code of (bootstrap).
  version: '',
  config: {},
  globalInstructions: '',
  conversationInstructions: null,
  models: [],
  detectedModels: [],
  modelName: '',
  status: { state: 'stopped', busy: false, logs: [] },
  connected: false,
  thinking: true,
  messages: [],
  images: [],
  // Videos joined to the message being written: library resources ({ id, label, name }).
  videos: [],
  // (21/12) Quelque chose tourne : une réponse de Moodix AI dans n'importe quelle conversation, ou une création de la
  // page (syncGenerating). Lu là où le sens global compte (réglages, arrêt, choix du modèle…) ; la boîte du chat lit
  // celle de la conversation montrée (busyHere).
  generating: false,
  // (21/12) Une création de la page tourne (reprise d'une prise, action sur une prise, création du Studio) : une à la fois.
  creating: false,
  preparing: false,
  operation: false,
  // (21/12) L'arrêt de la création en cours ; celui d'une réponse est dans son tour (turnOf).
  controller: null,
  stickToBottom: true,
  savingPreferences: false,
  settingsLoading: false,
  settingsSession: 0,
  settingsReady: false,
  generationSettingsWorking: false,
  disablingHistory: false,
  resourceWorking: false,
  saveHistory: true,
  conversationId: null,
  historyItems: [],
  archiveSnapshot: null,
  savingHistory: false,
  historyDirty: false,
  loadingHistory: false,
  clearingHistory: false,
  // The Studio's controls, once set up: the message box asks it whether a proposal waits there.
  studio: null,
  // (21/12) Le registre des tours (beginTurn) : la réponse de Moodix AI en cours dans chaque conversation, par son id.
  turns: new Map(),
  // (21/12) Les conversations mises de côté, par leur id (setAside) : plusieurs à la fois, une par conversation.
  asides: new Map(),
};
const labels = {
  stopped: 'Moteur arrêté',
  loading: 'Chargement du modèle…',
  ready: 'Prêt à discuter',
  stopping: 'Arrêt en cours…',
  error: 'Vérifier le moteur',
};

function node(tag, className, text) {
  const result = document.createElement(tag);
  if (className) result.className = className;
  if (text !== undefined) result.textContent = text;
  return result;
}

function icon(name) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  const use = document.createElementNS('http://www.w3.org/2000/svg', 'use');
  svg.setAttribute('aria-hidden', 'true');
  use.setAttribute('href', `#i-${name}`);
  svg.append(use);
  return svg;
}

// The mark of Moodix AI (claude_design/maquettes/logo.md, Éclipse): a sphere in the dark, lit from
// below, and the light ring that draws the rest of it (studio/studio.css). Each mark has a mask of its own.
let eclipseCount = 0;
function moodixMark() {
  const id = `eclipse-${++eclipseCount}`,
    svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('class', 'eclipse');
  svg.setAttribute('viewBox', '0 0 32 32');
  svg.setAttribute('aria-hidden', 'true');
  svg.innerHTML =
    `<defs><mask id="${id}" maskUnits="userSpaceOnUse" x="-8" y="-8" width="48" height="48">` +
    '<rect x="-8" y="-8" width="48" height="48" fill="#000"/><circle cx="16" cy="16" r="12.5" fill="#fff"/>' +
    '<circle class="eclipse-shadow" cx="16" cy="11.6" r="11.4" fill="#000"/></mask></defs>' +
    '<circle class="eclipse-ring" cx="16" cy="16" r="12.5"/>' +
    `<circle class="eclipse-sphere" cx="16" cy="16" r="12.5" mask="url(#${id})"/>`;
  return [svg];
}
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
    contextMeter.schedule();
    return true;
  } catch (error) {
    notice(error.message);
    return false;
  }
}

function notice(message) {
  $('notice-text').textContent = message;
  $('notice').hidden = !message;
  // La vue des prises couvre la page : le mot s'y dit aussi, et reste ici pour qui la ferme.
  if (message) state.direDansLaVue?.(message);
}
/** Un avis qui n'est plus vrai, retiré s'il est encore celui qu'on lit. */
function oublierAvis(message) {
  if ($('notice-text').textContent === message) notice('');
}

// The page learns its token from its first request, which takes up to several seconds while the
// model loads. Everything is already on screen: an action clicked meanwhile waits for the token
// instead of being refused (« Accès refusé. Rechargez la page. »).
let tokenKnown;
const pageReady = new Promise(resolve => {
  tokenKnown = resolve;
});
// (0.6.601) The pieces of the home, in their order (piecesReady); and the first screens read (firstScreens), which
// « Studio » clicked before them waits for, to open whole (clickStudio). (0.6.911) « capsule », the word of the scene of
// the window (desktop/dist/scene.js), is the right part of the bar now: Moodix AI and the settings.
const PIECES = ['barre', 'capsule', 'fil', 'saisie', 'recentes'];
let screensRead;
const screensDone = new Promise(resolve => {
  screensRead = resolve;
});
/**
 * This tab, for the server (0.6.86): the page that starts a generation is the one that follows it
 * again once reloaded (the same tab, its storage kept); a page of another tab follows it only once
 * that one is gone. Each opening but a reload is a tab of its own (a tab
 * duplicated copies the storage of the first).
 */
const TAB = (() => {
  const key = 'moodix.tab',
    made = () => globalThis.crypto?.randomUUID?.() ?? Math.random().toString(36).slice(2);
  try {
    const reload = performance.getEntriesByType?.('navigation')?.[0]?.type === 'reload',
      kept = reload ? sessionStorage.getItem(key) : null;
    if (kept) return kept;
    const tab = made();
    sessionStorage.setItem(key, tab);
    return tab;
  } catch {
    return made();
  }
})();
async function api(route, body, options = {}) {
  await pageReady;
  const { raw = false, headers: extraHeaders = {}, again = false, ...requestOptions } = options;
  const used = state.token;
  const response = await fetch(`/api/${route}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers: {
      Authorization: `Bearer ${used}`,
      'Content-Type': raw ? 'application/octet-stream' : 'application/json',
      'X-Moodix-Tab': TAB,
      ...extraHeaders,
    },
    ...(body === undefined ? {} : { body: raw ? body : JSON.stringify(body) }),
    ...requestOptions,
  }).catch(error => {
    // Nobody answers: the browser says it in English (« Failed to fetch »).
    throw error instanceof TypeError ? new Error('Moodix ne répond pas. S’il s’est fermé, relancez-le.', { cause: error }) : error;
  });
  // Refused with the key this page had: the server was started again with the page open. With its
  // new key (taken meanwhile by another request, or now), the same request once more. An update
  // or « Redémarrer » of this page reloads it by itself.
  if (
    response.status === 401 &&
    !again &&
    !state.updating &&
    !state.closingApp &&
    (used !== state.token || (await serverRestarted()))
  )
    return api(route, body, { ...options, again: true });
  if (!response.ok) {
    const data = await response.json().catch(() => ({}));
    throw Object.assign(new Error(data.error || `La requête a échoué (${response.status}).`), {
      status: response.status,
      code: data.code ?? '',
      // Busy for a moment: worth asking again (fenetre/mise-a-jour.mjs).
      busy: data.busy === true,
      // A save on a copy older than the disk's (0.6.103): the conversation is read again.
      stale: data.stale === true,
      // (0.6.554) A proposal held for « Créer », a setting changed since (chat/creations/suivi.mjs).
      held: data.held === true,
    });
  }
  return response;
}

/**
 * (21/12) The icon of a site read by the agent (chat/trace/web.mjs), kept by the server once one of its pages was read: an
 * address of this page (blob:), the image never fetched from the site itself; nothing when there is none. Asked once
 * per site; a site without an icon is asked again only after a reload.
 */
const siteIcons = new Map();
/** (21/12) Paramètres › Cloud, on the page of Exa, its key field ready (the free limit of Exa reached). */
function openExaKey() {
  openSettings();
  settingsTabs.select('cloud', { focus: true });
  void state.cloudUI?.open('exa', true);
}
function iconeDuSite(site) {
  if (!siteIcons.has(site))
    siteIcons.set(
      site,
      api(`web/icone/${encodeURIComponent(site)}`)
        .then(response => (response.status === 204 ? null : response.blob()))
        .then(blob => (blob?.size ? URL.createObjectURL(blob) : null))
        .catch(() => null),
    );
  return siteIcons.get(site);
}

/**
 * A request refused (401) with the key of this page: the server was started again with the page
 * open (the launcher, an update, a relaunch) and drew a new key (0.5.128). Of the same version, the
 * page takes the new key and goes on: the addresses of the media keep theirs. Of
 * another version, its code is old: it reloads, its draft and its conversation kept in this tab for
 * the page that replaces it (resumeAfterRestart). False when the key has not changed: the refusal
 * is real. Several refused requests share one question to the server.
 */
let restarting = null;
function serverRestarted() {
  restarting ??= (async () => {
    try {
      const next = await (
        await fetch('/api/bootstrap?brief=1', { cache: 'no-store', signal: AbortSignal.timeout(4000) })
      ).json();
      if (!next?.token || next.token === state.token || next.updating) return false;
      if (!state.version || next.version === state.version) {
        state.token = next.token;
        return true;
      }
      keepForReload();
      state.updateReload = true;
      location.reload();
      // The page goes: what asked waits for nothing more.
      return new Promise(() => {});
    } catch {
      return false;
    }
  })().finally(() => {
    restarting = null;
  });
  return restarting;
}
const RESUME = 'moodix.reprise';
/**
 * What the page replacing this one takes back: the draft (its words, its images, its videos), the
 * conversation (its messages when the history does not have them: history off, or not saved yet),
 * the view. Kept in this tab only; less of it when it does not fit (the images, then the messages).
 */
function keepForReload() {
  const saved = state.historyItems?.some(item => item.id === state.conversationId) && !state.historyDirty;
  const kept = {
    conversationId: state.conversationId,
    ...(saved
      ? {}
      : {
          messages: state.messages,
          archiveSnapshot: state.archiveSnapshot,
          conversationInstructions: state.conversationInstructions,
        }),
    prompt: $('prompt').value,
    // Without the files given (they are not written): their copy, as after « Redémarrer ».
    images: (state.images || []).map(({ source, ...image }) => image),
    videos: state.videos || [],
    // (0.6.293) Its project: a conversation not kept yet is in no list to find it in.
    projectId: state.projectId || 'inbox',
    thinking: state.thinking,
    title: $('conversation-title').textContent,
    view: state.view,
    // The revision of it this page read (0.6.103): the page that comes saves on it.
    revision: state.revisions?.get(state.conversationId),
  };
  for (const less of [kept, { ...kept, images: [] }, { ...kept, images: [], messages: [], archiveSnapshot: null }])
    try {
      sessionStorage.setItem(RESUME, JSON.stringify(less));
      return;
    } catch {
      // Too large for the tab: less of it.
    }
}

/**
 * The conversation shown and its draft as an update or « Redémarrer » keeps them for the page that comes
 * back (restoreUpdate): with the revision it read (0.6.103), and without the history the conversations
 * set aside too, found nowhere else (they were lost there without a word).
 * (22/12) Et les brouillons des autres conversations, et l'endroit où l'on en était : la vue, la place dans le fil, la
 * prise ou les Paramètres ouverts, le Studio tel que chaque conversation l'a laissé.
 */
function sessionOfPage() {
  const aCote = allAsides(),
    seules = state.saveHistory ? [] : aCote.filter(kept => kept.conversationId && kept.messages?.length),
    revision = state.revisions?.get(state.conversationId),
    prise = assetsUI.shownTake();
  return {
    messages: state.messages,
    archiveSnapshot: state.archiveSnapshot,
    conversationId: state.conversationId,
    conversationInstructions: state.conversationInstructions,
    prompt: $('prompt').value,
    images: (state.images || []).map(({ source, ...image }) => image),
    // (0.6.293) The videos joined and the project too: the draft came back with its « #ref » and neither.
    videos: state.videos || [],
    projectId: state.projectId || 'inbox',
    thinking: state.thinking,
    title: $('conversation-title').textContent,
    ...(Number.isInteger(revision) ? { revision } : {}),
    asides: seules.map(aside =>
      compactSession({
        messages: aside.messages,
        archiveSnapshot: aside.archiveSnapshot,
        conversationId: aside.conversationId,
        conversationInstructions: aside.conversationInstructions,
        projectId: aside.projectId || 'inbox',
        prompt: aside.draft?.text ?? '',
        images: (aside.draft?.images ?? []).map(({ source, ...image }) => image),
        videos: aside.draft?.videos ?? [],
        thinking: state.thinking,
        title: aside.title || '',
      }),
    ),
    brouillons: brouillonsAilleurs(state.draftsLeft, aCote.filter(kept => !seules.includes(kept))),
    page: {
      vue: state.view,
      chat: document.body.dataset.chat === 'open',
      place: state.view === 'chat' ? placeDuFil($('chat-area'), $('messages'), state.stickToBottom) : null,
      prise: prise && { conversation: prise.record.conversationId, id: prise.record.id, index: prise.index },
      reglages: $('settings').open ? { onglet: $('settings').dataset.tab, page: $('settings').dataset.page || '' } : null,
      studio: state.studio?.garder?.() ?? null,
    },
  };
}
/**
 * (22/12) De retour : l'endroit où l'on en était. Rien de tout cela n'est nécessaire à la page : ce qui ne se retrouve
 * plus (une prise mise à la corbeille entre-temps) reste fermé, sans un mot.
 */
async function reprendreLEndroit(page) {
  if (!page) return;
  const vueLa = async vue => {
    for (const fin = Date.now() + 4000; state.view !== vue && Date.now() < fin; ) await new Promise(suite => setTimeout(suite, 40));
  };
  try {
    state.studio?.reprendre?.(page.studio);
    if (page.vue === 'studio' || page.vue === 'bobine') showStudio();
    else if (page.vue === 'library') showLibrary();
    await vueLa(page.vue === 'bobine' ? 'studio' : page.vue);
    if (state.view === 'chat' && remettreLaPlace($('chat-area'), $('messages'), page.place)) state.stickToBottom = false;
    if (page.prise?.conversation) {
      const { runs = [] } = await (await api('gallery/' + encodeURIComponent(page.prise.conversation))).json(),
        record = runs.find(run => run.id === page.prise.id);
      if (record) await assetsUI.viewOutput(record, page.prise.index ?? 0);
    }
    if (page.chat) openChat();
    if (page.reglages) {
      openSettings();
      settingsTabs.select(page.reglages.onglet);
      settingsPages.open(page.reglages.onglet, page.reglages.page);
    }
  } catch {
    // La conversation et les brouillons sont déjà là.
  }
}

let historyWrite = Promise.resolve();
/**
 * Every conversation to the bin (Paramètres › Application), its question first. (0.6.937) One conversation goes there
 * from the panel of the bar, after the question that takes the place of its line (project-navigation.mjs).
 */
function confirmHistoryDeletion() {
  // To the bin, 30 days (0.6.103): said as it is, no longer « supprimée … définitivement ».
  $('history-delete-title').textContent = 'Mettre tout l’historique à la corbeille ?';
  $('history-delete-description').textContent =
    'Toutes les conversations iront 30 jours dans la corbeille (Paramètres › Application), avec leurs prises. Ensuite, conversations et médias seront effacés. L’échange affiché sera fermé ; le brouillon de saisie sera conservé.';
  $('history-delete-error').hidden = true;
  if (!$('history-delete-dialog').open) $('history-delete-dialog').showModal();
}

/** What the bar says of the projects and the conversations, the panel open included (project-navigation.mjs). */
function renderHistory() {
  projectUI.render();
}

/** `unnamed`: only while the conversation has no name yet (it is named once, by its first message). */
function setConversationTitle(title, { unnamed = false } = {}) {
  if (unnamed && !untitled($('conversation-title').textContent)) return;
  $('conversation-title').textContent = title;
  renderHistory();
}

/**
 * The name of the conversation in four words at most, asked to the chat model once it has answered
 * (POST /api/history/title, moodix-agent/passages/titre.rs): the picture it opened on described, or its
 * first words summed up. Asked at the end of its first three turns at most, until the model is free
 * to answer; the name made of the first message stays meanwhile, and whenever it cannot.
 * Named after the first of its three first messages that gives something to name it from (the
 * server chooses): a conversation that opened on pictures alone, or on a creation of the Studio
 * made without a prompt, was never named, whatever was written next.
 */
async function nameConversation(messages, conversationId) {
  if (!state.saveHistory || !conversationId || state.named?.has(conversationId)) return;
  // What the user wrote and what they made in the Studio (its prompt): not what the application
  // writes for the model (the copies of a creation it looks at).
  const said = messages.filter(
    message =>
      message?.role === 'user' &&
      !message.resourceId &&
      !message.outputId &&
      (!message.internal || (typeof message.content === 'string' && STUDIO_LINE.test(message.content))),
  );
  if (!said.length || said.filter(message => !message.internal).length > 3) return;
  // The first as it is (a picture it opens on names it); of the next two, the words alone.
  const words = message =>
    typeof message.content === 'string' ? message.content : (message.content ?? []).filter(part => part?.type === 'text');
  try {
    const answer = await (
      await api('history/title', { id: conversationId, contents: [said[0].content, ...said.slice(1, 3).map(words)] })
    ).json();
    if (answer.later) return;
    (state.named ??= new Set()).add(conversationId);
    const named = answer.conversation;
    if (!named?.title) return;
    state.historyItems = (state.historyItems || []).map(item => (item.id === named.id ? { ...item, title: named.title } : item));
    // Set aside meanwhile: its name there too.
    const aside = asideOf(named.id);
    if (aside) aside.title = named.title;
    // Its name in the bar, the panel open says it too (projectUI.render: what is typed in it stays).
    if (state.conversationId === named.id) $('conversation-title').textContent = named.title;
    projectUI.render();
  } catch {
    // The name made of the first message stays.
  }
}

async function refreshHistory() {
  if (!state.saveHistory) {
    state.historyItems = [];
    renderHistory();
    return;
  }
  const result = await (await api('history')).json();
  state.historyItems = result.conversations;
  renderHistory();
  // By their names (0.6.103): one whose file could not be read and whose version before was taken
  // back; one that cannot be read at all, listed as such (it was left out, a count said so).
  const named = items => items.map(item => `« ${item.title || 'Sans titre'} »`).join(', '),
    recovered = result.recovered ?? [],
    damaged = (result.conversations ?? []).filter(item => item.unreadable);
  if (recovered.length)
    notice(`${named(recovered)} : son fichier était abîmé, sa version précédente a été reprise.`);
  else if (damaged.length)
    notice(`${named(damaged)} ne peut pas être lue : son fichier est gardé tel quel. Ouvrez-la dans la liste pour savoir quoi faire.`);
  else if (result.skipped)
    notice(`${result.skipped} conversation(s) illisible(s) ignorée(s). Les fichiers restent sur disque.`);
}

async function changePreferences(patch) {
  if (state.savingPreferences) return false;
  state.savingPreferences = true;
  updateControls();
  state.disablingHistory = patch.saveHistory === false;
  try {
    if (state.disablingHistory) await historyWrite;
    const { preferences } = await (await api('preferences', patch)).json();
    state.saveHistory = preferences.saveHistory;
    await refreshHistory().catch(error => notice(error.message));
    return true;
  } catch (error) {
    notice(error.message);
    return false;
  } finally {
    state.savingPreferences = false;
    state.disablingHistory = false;
    updateControls();
  }
}

/** The conversation open last, kept by the browser: its project is the one of the next launch. */
const LAST_CONVERSATION = 'moodix.lastConversation';
function rememberConversation(id) {
  // Une maquette ouverte vit avec la sienne.
  assetsUI.quitterLaMaquette(id);
  try {
    if (id) localStorage.setItem(LAST_CONVERSATION, id);
    else localStorage.removeItem(LAST_CONVERSATION);
  } catch {
    // Without the browser's storage, the next launch is in « Default project ».
  }
}
/**
 * At launch, the welcome (direction-artistique.md), in the project used last: that of the
 * conversation open last; « Reprendre » opens it again. After « Redémarrer » or an update, the
 * conversation and its draft are taken back instead (restoreUpdate, resumeAfterRestart).
 */
function welcomeInLastProject() {
  if (state.conversationId || state.messages.length) return;
  let id = null;
  try {
    id = localStorage.getItem(LAST_CONVERSATION);
  } catch {
    // Unreadable: « Default project ».
  }
  const project = state.historyItems.find(item => item.id === id)?.projectId;
  if (project && state.projects?.some(item => item.id === project)) state.projectId = project;
  projectUI.render();
}

/**
 * Ce que l'historique a déjà, par la liste de messages qu'il a prise ou donnée : rien n'est enregistré de nouveau quand
 * rien n'a changé. Les tailles de chaque message disent aussi celui qu'on aurait complété sur place.
 */
const dejaGardes = new WeakMap(),
  empreinte = (id, { messages, incomplete }, instructions, projet) =>
    JSON.stringify([id, Boolean(incomplete), instructions || '', projet || 'inbox', messages.map(({ content, ...reste }) => [content?.length ?? 0, JSON.stringify(reste).length])]),
  noterGardee = (id, snapshot, instructions, projet) => dejaGardes.set(snapshot.messages, empreinte(id, snapshot, instructions, projet));
/** La conversation montrée est dans l'historique telle quelle. */
function dejaGardee() {
  const snapshot = state.archiveSnapshot || { messages: state.messages, incomplete: false };
  return (
    !state.historyDirty &&
    dejaGardes.has(snapshot.messages) &&
    dejaGardes.get(snapshot.messages) === empreinte(state.conversationId, snapshot, state.conversationInstructions, state.projectId)
  );
}

function persistConversation(conversationId = state.conversationId) {
  // A work saves its own conversation, on screen or set aside while the user looks elsewhere (0.6.81).
  const talk = holderOf(conversationId),
    snapshot = talk.archiveSnapshot || { messages: talk.messages ?? [], incomplete: false };
  if (!state.saveHistory || state.disablingHistory || !snapshot.messages.length) return Promise.resolve(true);
  const projectId = talk.projectId || 'inbox';
  // (21/12) Created here: the tab open is its own (fenetre/barre.mjs).
  if (!talk.conversationId && talk === state) state.createdHere = talk.conversationId = crypto.randomUUID();
  const id = (talk.conversationId ||= crypto.randomUUID());
  // Taken up by another tab (0.6.103: a save refused, or found so after a wait): nothing more of this
  // page's older copy is written until it is read again (readAgain, once its work is over).
  if (state.staleIds?.has(id)) return Promise.resolve(false);
  if (talk === state) rememberConversation(id);
  // A turn the server leads in it writes it, its message and its answer, its instructions and its project: this
  // page's copy, older, would take their place (a conversation left during the answer lost it).
  // (21/12) Lu dans le registre des tours, à la place de l'ancien state.serverTurns : le tour encore au serveur
  // (`atServer`), pas celui qui finit ici après lui (sendMessage écrit alors la conversation).
  if (turnOf(id)?.atServer) return Promise.resolve(true);
  const instructions = talk.conversationInstructions || '';
  talk.historyDirty = true;
  historyWrite = historyWrite.then(async () => {
    if (!state.saveHistory) return true;
    state.savingHistory = true;
    // The revision of it this page read or wrote last (0.6.103), read as the save leaves (one queued
    // behind another takes the revision that one gave): written by another tab since, refused.
    const revisions = (state.revisions ??= new Map()),
      revision = revisions.get(id);
    try {
      const { conversation } = await (
        await api('history/save', {
          id,
          ...snapshot,
          messages: withoutCopies(snapshot.messages),
          instructions,
          projectId,
          ...(Number.isInteger(revision) ? { revision } : {}),
        })
      ).json();
      if (Number.isInteger(conversation.revision)) revisions.set(id, conversation.revision);
      noterGardee(id, snapshot, instructions, projectId);
      state.historyItems = [conversation, ...state.historyItems.filter(item => item.id !== id)].sort(
        (a, b) => (b.createdAt || b.updatedAt).localeCompare(a.createdAt || a.updatedAt) || a.id.localeCompare(b.id),
      );
      // Where it is now: it may have been set aside, or taken back, meanwhile.
      const now = holderOf(id);
      if (conversation.projectId && conversation.projectId !== projectId && now.projectId === projectId) {
        now.projectId = conversation.projectId;
        if (now === state) state.studio?.conversationChanged?.({ moved: true });
        void projectUI.refresh().catch(error => notice('Projets indisponibles : ' + error.message));
      }
      if (now.conversationId === id && (!now.archiveSnapshot || now.archiveSnapshot === snapshot)) now.historyDirty = false;
      // The bar says the name the history keeps (the one given by the user, else its first message).
      if (state.conversationId === id && typeof conversation.title === 'string' && conversation.title)
        $('conversation-title').textContent = conversation.title;
      else if (now !== state && now === asideOf(id) && typeof conversation.title === 'string' && conversation.title)
        now.title = conversation.title;
      // The panel of the bar open meanwhile stays open (any page may be opened during a work, 0.6.81).
      renderHistory();
      return true;
    } catch (error) {
      // Another tab wrote it since this one read it (0.6.103): read again, what is being written in the
      // message box kept. It was written over before: ten images of the other tab left the conversation.
      if (error.stale) {
        void readAgain(id);
        return false;
      }
      notice(`Historique non enregistré : ${error.message} La conversation reste dans la page.`);
      return false;
    } finally {
      state.savingHistory = false;
      projectUI.sync();
    }
  });
  return historyWrite;
}
/**
 * Conversation `id` written meanwhile by another tab (0.6.103): its copy of the disk takes the place of
 * this page's, said simply; what is being written in the message box stays there. Not while a work of
 * this page goes on in it (said; read again once it is opened next), nor for one set aside (it leaves the
 * page: the copy of the disk is the newer one).
 * (22/12) `dit: false` : le serveur l'a changée, pas un autre onglet ; relue sans un mot, sauf si rien d'elle n'est encore
 * enregistré d'ici : son enregistrement refusé le dira.
 * (23/12) `dessinee: false` : cette page a déjà lu sa dernière version, sans la dessiner.
 */
async function readAgain(id, { dit = true, dessinee = true } = {}) {
  if (!dit && holderOf(id).historyDirty) return;
  // A work of this page goes on in it (the first save of a message refused): read again once it is over
  // (endWork), what it wrote in the box kept. (22/12) La réponse d'une autre conversation ne la retient pas.
  if (workIn(id)) {
    (state.staleIds ??= new Set()).add(id);
    return;
  }
  const aside = asideOf(id);
  if (aside) {
    keepDraft({ id, projectId: aside.projectId, ...aside.draft });
    dropAside(id);
  }
  if (!shownHere(id)) {
    if (dit) notice('Cette conversation a changé dans un autre onglet : ce que cet onglet y a fait n’a pas été enregistré. Rouvrez-la pour voir sa dernière version.');
    return;
  }
  try {
    // (22/12) Une réponse s'y écrit encore, demandée d'une autre fenêtre : elle est suivie ici aussi.
    const live = await tourVivant(api, id),
      known = state.revisions?.get(id),
      record = await (await api(`history/${encodeURIComponent(id)}`)).json();
    if (!shownHere(id) || answering(id)) return;
    // Not written there after all (a creation of another tab only went on in it): this page's copy stands.
    if (dessinee && !live && Number.isInteger(known) && record.revision === known) return;
    (state.revisions ??= new Map()).set(id, record.revision);
    const messages = closedCalls(record.messages),
      last = messages.at(-1),
      written = Boolean($('prompt').value.trim() || state.images.length || state.videos.length);
    // Its last message unsent, as when it is opened: in the box when the box is empty (the line of the
    // thread says it waits there), or out of the thread when the box holds it already; else it stays in
    // the thread, the box keeping what this tab was writing.
    if (!live && record.incomplete && last?.role === 'user' && !last.internal) {
      const asked = savedUser(last);
      if (!written) {
        messages.pop();
        $('prompt').value = asked.text;
        state.images = [...asked.images];
        state.videos = [...asked.videos];
        renderAttachments();
        updateControls();
      } else if ($('prompt').value.trim() === asked.text.trim()) messages.pop();
    }
    state.messages = messages;
    state.archiveSnapshot = { messages: record.messages, incomplete: record.incomplete };
    state.historyDirty = false;
    noterGardee(id, state.archiveSnapshot, state.conversationInstructions, state.projectId);
    const views = rerender(id, { live });
    if (live) void followServerTurn(id, live, views);
    setConversationTitle(record.title);
    if (dit)
      notice(
        'Cette conversation a changé dans un autre onglet : elle a été rechargée.' +
          (written ? ' Ce que vous écriviez est resté dans la zone de saisie.' : ''),
      );
    // As when it is opened: the takes of this tab that the copy of the other no longer names, said with « Les remettre ».
    void suivreCelleQuiSeFait(id);
    void offerDetached(id);
  } catch (error) {
    if (dit) notice(error.message);
  }
}
/** « Mettre à la corbeille » of the question of Paramètres › Application: every conversation. */
async function clearHistory() {
  $('history-delete-error').hidden = true;
  try {
    await putInBin(null);
    $('history-delete-dialog').close();
  } catch (error) {
    $('history-delete-error').textContent = error.message;
    $('history-delete-error').hidden = false;
  }
}
/** A conversation (`target`), or every one (null), to the bin; refused in words (an Error) during a work. */
async function putInBin(target) {
  if (state.clearingHistory) return;
  // Never during a work (0.6.81): its take would be written in a conversation gone. (The server
  // refuses while a generation runs or Moodix answers, not while a card waits for the user.)
  if (state.work || state.generating) throw new Error('Attendez la fin de la génération en cours pour supprimer.');
  state.clearingHistory = true;
  state.loadingHistory = true;
  updateControls();
  try {
    await historyWrite;
    await api(target ? 'history/delete' : 'history/clear', { confirm: true, ...(target ? { id: target.id } : {}) });
    forgetCopies(target?.id ?? null);
    state.historyItems = target ? state.historyItems.filter(item => item.id !== target.id) : [];
    // (21/12) Its tab closes (the page's: a new conversation in its place, as the page).
    tabsUI.retiree(target?.id ?? null);
    // The conversation set aside goes with it (its work is over: deleting one is refused during a work).
    // (21/12) Toutes sans `target`, sinon la sienne.
    dropAside(target?.id ?? null);
    if (!target || target.id === state.conversationId) {
      state.messages = [];
      state.conversationId = null;
      state.conversationInstructions = null;
      state.archiveSnapshot = null;
      state.historyDirty = false;
      $('messages').replaceChildren();
      $('welcome').hidden = false;
      setConversationTitle(UNTITLED);
      assetsUI.quitterLaMaquette(null);
      state.studio?.conversationChanged?.();
    }
    renderHistory();
    // Deleted from the panel over the Archives: its takes leave the sheet.
    if (state.view === 'library') void libraryUI.refresh();
    projectUI.takesChanged();
    notice('');
    $('live-status').textContent = target ? 'Conversation mise à la corbeille.' : 'Historique mis à la corbeille.';
    // The bin of Paramètres › Application says it at once when it is open (0.6.103).
    void refreshTrash();
  } finally {
    state.clearingHistory = false;
    state.loadingHistory = false;
    updateControls();
    contextMeter.schedule();
  }
}

function savedUser(message) {
  if (typeof message.content === 'string') return { ...splitVideos(message.content), images: [] };
  return {
    ...splitVideos(
      message.content
        .filter(part => part.type === 'text')
        .map(part => part.text)
        .join('\n')
        // What userContent writes for pictures alone, for the model (0.6.338): read back as words of the user,
        // it was in the bubble that showed the picture alone, and in the box after « Modifier ».
        .replace(/^Décris les images\.$/, ''),
    ),
    images: message.content
      .filter(part => part.type === 'image_url')
      .map((part, index) => ({
        name: `Image enregistrée ${index + 1}`,
        ...imageReference(part),
        ...(part.image_url?.url ? { url: part.image_url.url } : {}),
        ...(part.file ? { file: part.file, view: part.view } : {}),
      })),
  };
}

/**
 * The Chat in place of the Pellicule, for a conversation opened or begun from there (the Studio on
 * screen stays): as by its tab, the background of the rail goes under « Chat ».
 */
function leaveLibrary() {
  if (state.view === 'studio') return;
  state.view = 'chat';
  tabLine();
}

/**
 * Before the conversation shown is left (another opened, a new one, the Pellicule): it is saved. Not
 * while a generation runs, when nothing new waits in it or its own work saves it at its end (0.6.82):
 * the server keeps every save for the end of a generation (/api/history/save), and asked then, each
 * page opened during a generation said « Cette conversation n’a pas pu être enregistrée » (0.6.81),
 * the Pellicule did not open.
 */
function saveBeforeLeaving() {
  if (dejaGardee() || (state.status?.toolJob && (!state.historyDirty || workIn(state.conversationId)))) return Promise.resolve(true);
  return persistConversation();
}

async function loadConversation(id, { behind = false } = {}) {
  // (0.6.907, Léo le 13/12 : « il faut pas que ça nous change… dans les archives ») `behind`: asked from the window of
  // a take, for what is done there: the page behind it stays where it is, the Archives too.
  const leave = behind ? () => {} : leaveLibrary;
  // Any conversation opens while a work goes on (0.6.81): the one it goes on in is set aside, alive.
  if (!state.projectWorking && !state.preparing && !state.loadingHistory && id === state.conversationId) {
    leave();
    projectUI.render();
    // Chosen in the fil while it is open (0.6.103): its last lines, and the line of a message that waits
    // in the box drawn again, seen. It did nothing a user could see: « my conversation is gone ».
    unsentNote({ called: true });
    state.stickToBottom = true;
    scrollToBottom();
    $('prompt').focus();
    return;
  }
  if (state.projectWorking || state.preparing || state.loadingHistory) return;
  state.loadingHistory = true;
  updateControls();
  let setNow = false;
  // Where what is written in the one shown is kept, if it is left (keepDraft).
  const from = leftKey(state.conversationId, state.projectId);
  try {
    // (22/12) L'autre s'ouvre sans attendre que celle-ci soit enregistrée : elle reste de côté, entière, jusqu'à ce qu'elle
    // le soit (retainsAside). Si elle ne peut pas l'être, l'avis le dit, et elle est toujours là quand on y revient.
    const quittee = state.conversationId,
      enregistree = saveBeforeLeaving(),
      attendue = Boolean(quittee) && state.historyDirty;
    void enregistree.then(() => attendue && pruneAsides());
    // The one set aside comes back as it was left; the one left while its work goes on is set aside.
    const returning = asideOf(id);
    // Without the history, the one shown takes the place of the one coming back (0.6.103): left, it was
    // lost without a word, found nowhere else.
    const force = attendue || (Boolean(returning) && !state.saveHistory && state.messages.length > 0);
    // Set aside in place of another, without the history: that one is lost, asked first (0.6.87).
    // (21/12) Sa réponse aussi (workIn) : un tour n'est plus state.work. Plusieurs mises de côté : seules celles que
    // plus rien ne retient partiraient (lostAsides), jamais celle qui revient.
    if (((force && !attendue) || workIn(state.conversationId)) && !(await asideMayGo(lostAsides(id)))) return;
    if (returning) state.asides.delete(id);
    setNow = setAside(force);
    // What was written in the one left, when it is not set aside with it: back when it is opened again.
    if (!setNow) keepDraft();
    if (returning) {
      takeBackAside(returning);
      // (21/12) Sa réponse finie et relue pendant qu'elle était de côté (followServerTurn) : dessinée telle que le
      // serveur l'a gardée.
      if (returning.redraw) rerender(id);
      leave();
      // Drawn again for the Chat, as the one shown is (0.6.335): drawn last while the Archives were the view
      // (takeBackAside, its title), the screen stayed on them, the line of the tabs under « Chat ».
      projectUI.render();
      turnActions();
      $('settings').close();
      renderAttachments();
      updateControls();
      state.stickToBottom = true;
      scrollToBottom();
      state.studio?.conversationChanged?.();
      return;
    }
    // A turn the server still leads in it (the page reloaded, another tab): its last message has left, its answer is
    // being written under it. Asked before the conversation is read: a turn that ends meanwhile is read at its end.
    // (21/12) Même quand une autre conversation répond : seule une réponse que cette page suit déjà dans celle-ci
    // (son tour au registre) ne l'est pas deux fois.
    const live = answering(id) ? null : await tourVivant(api, id);
    const record = await (await api(`history/${id}`)).json();
    // One saved with a call left without its result (before 0.6.31) is read with one.
    const messages = closedCalls(record.messages);
    const asked =
      !live && record.incomplete && messages.at(-1)?.role === 'user' && !messages.at(-1).internal
        ? savedUser(messages.pop())
        : null;
    // Or what was being written in it when it was left (keepDraft, 0.6.87): what the box held then,
    // that message in it when it was there (0.6.88: both, it came back once more at each visit).
    const left = draftLeft(id),
      draft = left ?? { text: asked?.text ?? '', images: asked?.images ?? [], videos: asked?.videos ?? [] };
    state.conversationId = id;
    rememberConversation(id);
    // (21/12) Ses messages écrits pendant une réponse, encore en attente au serveur.
    void state.arrivees?.charger(id);
    // The revision read (0.6.103): its saves go on from it, refused if another tab wrote it since.
    (state.revisions ??= new Map()).set(id, record.revision);
    state.conversationInstructions = record.instructions || '';
    state.messages = messages;
    state.projectId = record.projectId || 'inbox';
    // Chat and Studio are two views of the same conversation: the one on screen stays.
    leave();
    state.archiveSnapshot = { messages: record.messages, incomplete: record.incomplete };
    state.historyDirty = false;
    noterGardee(id, state.archiveSnapshot, state.conversationInstructions, state.projectId);
    state.images = draft.images;
    state.videos = draft.videos;
    $('prompt').value = draft.text;
    $('messages').replaceChildren();
    // A take deleted since (in the Pellicule, in the Studio) is not drawn from what was read before.
    citedTakes.forget();
    // Its last message put back in the box: the answer before it is whole, never « partielle » (0.6.329).
    const cut = record.incomplete && !asked && !live,
      views = renderTranscript(messages, cut, { live });
    turnActions();
    // Its last message unsent, put back in the box: said where the thread ends (0.6.103), never the
    // welcome of a new conversation.
    unsentNote();
    if (!live) sansReponse(id);
    setConversationTitle(record.title);
    $('settings').close();
    renderAttachments();
    updateControls();
    state.stickToBottom = true;
    scrollToBottom();
    state.studio?.conversationChanged?.();
    $('prompt').focus();
    // Une création lancée à la main s'y fait encore : son cadre, suivi jusqu'à sa fin.
    void suivreCelleQuiSeFait(id);
    // Takes of it that no message shows any more: said, and put back on a click (0.6.99).
    void offerDetached(id);
    // A turn still going on in it at the server (the page reloaded, another tab): followed here.
    if (live) void followServerTurn(id, live, views);
    // (21/12) Ses sous-agents : leur conversation et leur tour, relus au serveur (leurs blocs les suivent ensuite).
    if (messages.some(message => message?.tool_calls?.some?.(estUnSousAgent))) void state.sousAgents?.relire(id);
    void state.lectures?.relire(id);
  } catch (error) {
    // Not opened: the conversation set aside for it is the one on screen again, as it was.
    if (setNow && asideOf(state.conversationId)) takeBackAside(asideOf(state.conversationId));
    // Not left either: what keepDraft kept of it is still in its box, and is not to come back once
    // sent (0.6.88).
    else if (!setNow && leftKey(state.conversationId, state.projectId) === from) state.draftsLeft?.delete(from);
    notice(error.message);
  } finally {
    state.loadingHistory = false;
    updateControls();
    contextMeter.schedule();
    // (Not from a panel opened meanwhile: the projects.)
    if (!document.activeElement?.closest?.('.panneau')) $('prompt').focus();
  }
}

/** Les appels dont la création se fait encore dans cette réponse, ou attend votre accord : son tour montre leur cadre. */
const quiSeFont = tour => [tour?.creation?.call?.id, tour?.attente?.call?.id].filter(Boolean);
/**
 * Les messages d'une conversation, tels que la page les relit ; `live` : le tour que le serveur y conduit encore. Rend la vue
 * de chaque message de Moodix, par sa place dans `messages`.
 */
function renderTranscript(messages, incomplete = false, { live = null } = {}) {
  const views = new Map(),
    enCours = quiSeFont(live),
    demande = messages.findLastIndex(ouvreUnTour);
  let reply = null,
    lectures = [];
  /** Un autre message suit la réponse : les lectures qu'elle a lancées sont sous ses mots. */
  const laisser = () => {
    for (const bloc of lectures) reply?.placer(bloc);
    lectures = [];
    reply = null;
  };
  for (const [index, message] of messages.entries()) {
    try {
      // Lancée à la main (la ligne interne « Studio · … » juste avant) : elle ne continue pas la réponse d'au-dessus.
      const aLaMain = message.role === 'assistant' && lanceeALaMain(messages[index - 1]);
      if (aLaMain) laisser();
      // Le plan d'un film montré plus haut : il y est déjà.
      if (aLaMain && state.films.aSaPrise(state.conversationId, messages[index - 1])) continue;
      // La suite d'une création, un avis qui a rappelé Moodix : une réponse à part, sous celle au message écrit entre-temps.
      if (message.internal && ouvreUnTour(message)) laisser();
      if (message.internal || message.role === 'tool') continue;
      if (message.role === 'user') {
        laisser();
        const user = savedUser(message);
        userMessage(user.text, user.images, user.videos);
      } else {
        const view = assistantMessage(reply, { aLaMain });
        // Tout ce que la conversation garde de ce tour : sa ligne et sa trace, telles qu'elles étaient à sa fin.
        if (!reply) view.trace.relire(tourGarde(messages, index));
        reply = view;
        views.set(index, view);
        // A call the model wrote as text is not shown, as while a reply arrives.
        const text = spokenText(message.content),
          creation = message.tool_calls?.find(isCreation),
          // (21/12) Ses sous-agents, là où il les a lancés (chat/sous-agents.mjs) : leurs blocs le disent, pas de ligne en plus.
          tasks = (message.tool_calls ?? []).filter(estUnSousAgent);
        if (text) renderText(view.body, text);
        else if (message.tool_calls?.length) {
          const told = creation || tasks.length ? '' : callNote(message.tool_calls[0], messages[index + 1]);
          view.body.replaceChildren(...(told ? [node('div', 'message-step', told)] : []));
        } else
          view.body.textContent = message.content
            ? 'Le modèle a écrit un appel d’outil au lieu de le lancer : rien n’a été généré.'
            : 'Aucune réponse finale reçue.';
        // The takes it names, small under its words.
        if (text) citedTakes.show(view, text);
        if (creation)
          relireLaCreation({
            view,
            text,
            appel: creation,
            resultat: messages[index + 1],
            vivante: Boolean(live) && index > demande,
            enCours: enCours.includes(creation.id),
          });
        // Leur état dans le résultat de chaque appel, puis ce qu'ils ont écrit en route.
        if (tasks.length)
          state.sousAgents?.depuisLesAppels({
            view,
            talkId: state.conversationId,
            vivante: Boolean(live) && index > demande,
            appels: tasks.map(call => ({ appel: call, resultat: resultatDe(messages, call) })),
          });
        for (const call of (message.tool_calls ?? []).filter(estUneLecture)) {
          const bloc = state.lectures?.deLAppel(state.conversationId, messages.find(other => other?.role === 'tool' && other.tool_call_id === call.id));
          if (bloc) lectures.push(bloc);
        }
        // Ses maquettes, après les mots du message qui les a montrées, comme pendant la réponse.
        for (const appel of message.tool_calls ?? []) view.maquettes.placer(appel.id);
        if (incomplete && index === messages.length - 1) view.note.textContent = 'Réponse partielle restaurée.';
      }
    } catch (error) {
      // Un message qui ne se dessine pas n'emporte pas les suivants : son texte tel quel, l'erreur dans la console.
      console.error(error);
      texteTelQuel(message, views.get(index));
    }
  }
  // (La réponse s'écrit encore : elles restent sous les mots qui viennent.)
  if (live) reply?.article.append(...lectures);
  else laisser();
  return views;
}
/** Le texte de `message`, sans rien en faire : à la place de ce qui n'a pas pu se dessiner (`vue` : sa réponse, commencée). */
function texteTelQuel(message, vue) {
  const texte = Array.isArray(message.content) ? message.content.map(part => part?.text ?? '').join('\n').trim() : String(message.content ?? '');
  if (vue) {
    // Ses mots déjà dessinés restent : c'est ce qui les suit qui a échoué.
    if (!vue.body.textContent) vue.body.append(node('div', 'message-brut', texte));
    return;
  }
  const article = node('article', message.role === 'user' ? 'message user' : 'message assistant');
  article.append(node('div', 'message-body message-brut', texte));
  $('messages').append(article);
}
/** La ligne interne d'une création lancée à la main (le Studio, la bobine, les boutons d'une prise). */
const lanceeALaMain = message => Boolean(message?.internal) && typeof message.content === 'string' && STUDIO_LINE.test(message.content);
/**
 * Ce que `appel` a donné, sous les mots de sa réponse : un film, une création, ou ce que Moodix a demandé de vos prises.
 * `vivante` : la réponse se fait encore ; `enCours` : cette création aussi, que son tour montre (d'une série, ici, les
 * prises déjà faites).
 */
function relireLaCreation({ view, text, appel, resultat, vivante, enCours }) {
  const talkId = state.conversationId;
  if (state.films.relire({ view, talkId, appel, resultat, vivante })) return;
  const montree = !aboutTakes(appel) && state.creations.relire({ view, talkId, appel, resultat, vivante: enCours });
  if (montree || enCours) return;
  let question = '';
  try {
    // (0.6.552) A question of Moodix AI answered by the next message: said in its message, as it was.
    question = JSON.parse(resultat?.content ?? '').question ?? '';
  } catch {}
  const dit = callNote(appel, resultat);
  if (!text) view.body.replaceChildren(...(question || dit ? [node('div', question ? 'text-block' : 'message-step', question || dit)] : []));
  else if (dit && aboutTakes(appel)) view.placer(noeud('p', { classe: 'message-note', texte: dit }));
}

/**
 * (0.6.746, relecture 2, D-2) A CLOUD creation that went to its service and was lost from view when Moodix stopped
 * (GET /api/cloud, `lostCalls`): its call says so, as Paramètres › Cloud does. Never what stops a conversation from being
 * drawn. `Map(appel → phrase)`.
 */
const creationsPerdues = () =>
  (state.cloudLost ??= Promise.resolve()
    .then(() => api('cloud'))
    .then(answer => answer.json())
    .then(summary => new Map(Object.entries(summary?.lostCalls ?? {})))
    .catch(() => new Map()));

/**
 * Une création lancée à la main qui se fait encore dans la conversation `id`, ou y attend dans la file, et que cette page ne
 * suit pas (rechargée, ou lancée d'un autre onglet) : son cadre au bout du fil. Celle d'une réponse est suivie par son tour.
 */
async function suivreCelleQuiSeFait(id) {
  if (!id || answering(id)) return;
  const lire = adresse => api(adresse).then(reponse => reponse.json()).catch(() => null),
    [travail, file] = await Promise.all([lire('tools/job'), lire('file')]);
  if (!shownHere(id) || answering(id)) return;
  const ecrits = new Set(state.messages.flatMap(message => message.tool_calls ?? []).map(appel => appel?.id)),
    demandes = (file?.elements ?? [])
      .filter(({ conversationId, callId, etat, bobine }) => conversationId === id && callId && etat !== 'echec' && !bobine)
      .map(({ callId, media }) => ({ call: { id: callId }, cadre: { media } }));
  // (Le plan d'un film que cette conversation montre s'y suit déjà.)
  const duFilm = state.films.tient(id, travail?.proposal?.bobine?.id);
  if (travail?.callId && travail.conversationId === id && !duFilm && !['done', 'error', 'cancelled'].includes(travail.state)) {
    const rang = demandes.findIndex(({ call }) => call.id === travail.callId),
      sienne = { ...travail.proposal, call: travail.proposal?.call ?? { id: travail.callId } };
    if (rang < 0) demandes.unshift(sienne);
    else demandes[rang] = sienne;
  }
  for (const request of demandes)
    if (!ecrits.has(request.call.id) && !state.creations.suit(request.call.id))
      void state.creations.suivre({ view: assistantMessage(null, { aLaMain: true }), request, talkId: id, seule: true, auStudio: request.studio === true });
  if (demandes.length) scrollToBottom();
}

/**
 * Takes of the conversation shown that no message shows any more (0.6.99): an exchange taken back
 * (« Régénérer », « Modifier »: until 0.6.99 they said nothing of the takes they took away), or a tab
 * left on an older copy that wrote it over. Ten images of a series were in `output` and in the
 * Pellicule, and no longer in their conversation. A quiet line at the foot of the thread says so;
 * « Les remettre » writes their call and its result back from their records (detached-takes.mjs).
 * Not while a creation of this conversation is being made (its take is there before its result) or a
 * reply is written, here or in another tab; never for takes made by hand in the Studio, deleted, or
 * of a call still open (chat/creations/relire.mjs shows those).
 */
async function offerDetached(id = state.conversationId) {
  if (!id || !state.saveHistory) return;
  let runs;
  try {
    // (0.6.583) Not those whose file was deleted by hand: put back, they would only say so.
    const read = await (await api(`gallery/${encodeURIComponent(id)}?images=0`)).json();
    runs = (read.runs ?? []).filter(run => !run.gone);
  } catch {
    return;
  }
  const job = state.status?.toolJob;
  if (
    !shownHere(id) ||
    state.generating ||
    workIn(id) ||
    state.status?.busy ||
    (job && job.conversationId === id && !['done', 'error', 'cancelled'].includes(job.state))
  )
    return;
  const groups = detachedTakes(state.messages, runs);
  if (!groups.length) return;
  const count = groups.reduce((sum, group) => sum + group.detached, 0),
    line = noeud(
      'p',
      { classe: 'note-du-fil' },
      noeud('span', { texte: `${takesWord(count)} de cette conversation ${count > 1 ? 'ne sont' : 'n’est'} plus dans le fil.` }),
      bouton({ mot: 'Les remettre', action: () => void putBack(id, groups, line) }),
    );
  $('messages').append(line);
}
/** « Les remettre » (0.6.99): the takes of `groups` written back in their conversation, still the one shown. */
async function putBack(id, groups, line) {
  if (!shownHere(id) || state.generating || state.work) return;
  // Its last message left unsent in the message box (loadConversation) stays the last one.
  const last = pasParti(state.archiveSnapshot, state.messages),
    unsent = last ? [last] : [];
  let messages = state.messages;
  for (const group of groups) messages = reattached(messages, group);
  state.messages = messages;
  state.archiveSnapshot = { messages: [...archiveMessages(messages), ...unsent], incomplete: unsent.length > 0 };
  line.remove();
  rerender(id);
  await persistConversation(id);
}

/**
 * Without the history, the conversation set aside when the application started again (an update,
 * « Redémarrer », 0.6.103): drawn in a page of its own and set aside again beside the one shown; the fil
 * lists it (project-navigation.mjs). It was lost there, found nowhere else.
 */
function restoreAside(saved) {
  restoreSession(saved);
  const nodes = document.createDocumentFragment();
  nodes.append(...$('messages').childNodes);
  // (21/12) Parmi les conversations mises de côté (state.asides).
  (state.asides ??= new Map()).set(saved.conversationId, {
    conversationId: saved.conversationId,
    projectId: saved.projectId || 'inbox',
    conversationInstructions: state.conversationInstructions,
    messages: state.messages,
    archiveSnapshot: state.archiveSnapshot,
    historyDirty: false,
    title: saved.title || '',
    draft: { text: saved.prompt || '', images: saved.images || [], videos: saved.videos || [] },
    nodes,
  });
  state.messages = [];
  state.conversationId = null;
  state.archiveSnapshot = null;
}

async function restoreUpdate() {
  // (0.6.287) What fails here is said, and the page goes on: thrown, it cut the start of the page short
  // (the conversation of the tab, the welcome, a creation followed elsewhere), at every load.
  try {
    const saved = await (await api('updates/session')).json();
    if (!saved) return;
    // (`aside` : la session gardée par un Moodix d'avant, qui n'en gardait qu'une.)
    for (const aside of saved.asides ?? [saved.aside].filter(Boolean)) restoreAside(aside);
    state.draftsLeft = brouillonsDeRetour(saved.brouillons);
    state.endroit = saved.page ?? null;
    state.reprise = true;
    restoreSession(saved);
    await api('updates/session/clear', {});
    if (saved.restarted) {
      $('live-status').textContent = 'Application redémarrée. Conversation restaurée.';
      return;
    }
    const result = await (await api('updates/install')).json();
    if (result.state === 'rolled-back' || result.state === 'error') state.miseAJour.revenue(result.error);
    else void state.miseAJour.installeeDite();
  } catch (error) {
    notice('Reprise de la conversation interrompue : ' + error.message);
  }
}
/** A conversation and its draft as a page kept them (an update, « Redémarrer », another version). */
function restoreSession(saved) {
  state.messages = closedCalls(saved.messages);
  state.conversationId = saved.conversationId;
  // The revision the page before had of it (0.6.103); one of an earlier version gives none.
  if (saved.conversationId && Number.isInteger(saved.revision)) (state.revisions ??= new Map()).set(saved.conversationId, saved.revision);
  state.conversationInstructions = saved.conversationInstructions ?? (saved.messages.length ? '' : null);
  state.archiveSnapshot = saved.archiveSnapshot;
  state.historyDirty = false;
  state.images = saved.images;
  // (0.6.293) The videos joined to its draft come back with it (its text kept their « #ref », not their chip).
  state.videos = saved.videos || [];
  state.thinking = saved.thinking;
  $('prompt').value = saved.prompt;
  $('messages').replaceChildren();
  // Its last message waits in the box (unsentNote): the answer before it is whole, never « partielle » (0.6.329).
  renderTranscript(state.messages, Boolean(saved.archiveSnapshot?.incomplete) && !pasParti(saved.archiveSnapshot, state.messages));
  turnActions();
  // (Its message unsent said where the thread ends, 0.6.103.)
  unsentNote();
  sansReponse(state.conversationId);
  setConversationTitle(saved.title || UNTITLED);
  const restored = state.historyItems.find(item => item.id === state.conversationId),
    // (0.6.293) Not kept yet (a new conversation, or without the history), it is in no list: the project the
    // page before had it in, when it is still one. It came back in « Default project », its « #ref » read there.
    former = saved.projectId === 'inbox' || state.projects?.some(project => project.id === saved.projectId);
  state.projectId = restored?.projectId || (former ? saved.projectId : 'inbox');
  state.view = 'chat';
  tabLine();
  renderAttachments();
  updateControls();
  renderHistory();
  scrollToBottom();
  contextMeter.schedule();
  void suivreCelleQuiSeFait(state.conversationId);
  // Takes of it that no message shows any more (0.6.99): said after an update too.
  void offerDetached(state.conversationId);
}

/**
 * At launch: what a page of an older version kept in this tab before reloading (keepForReload,
 * 0.5.128): its conversation (from the history, or its messages), its draft and its view.
 */
async function resumeAfterRestart() {
  let kept = null;
  try {
    kept = JSON.parse(sessionStorage.getItem(RESUME) || 'null');
    sessionStorage.removeItem(RESUME);
  } catch {
    // Unreadable: nothing to take back.
  }
  // Taken back by the server already (an update, « Redémarrer »).
  if (!kept || state.conversationId) return;
  if (kept.messages?.length)
    restoreSession({ ...kept, archiveSnapshot: kept.archiveSnapshot ?? null, images: kept.images || [] });
  else if (kept.conversationId && state.historyItems.some(item => item.id === kept.conversationId))
    await loadConversation(kept.conversationId);
  $('prompt').value = kept.prompt || '';
  state.images = kept.images || [];
  state.videos = kept.videos || [];
  state.thinking = thinkingLevel(kept.thinking);
  renderAttachments();
  updateControls();
  void state.miseAJour.installeeDite();
  // (0.6.600) A view « bobine » kept before 0.6.600: the Studio, where the bobine is now.
  if (kept.view === 'studio' || kept.view === 'bobine') showStudio();
  else if (kept.view === 'library') showLibrary();
}

function updateControls() {
  const s = state.status;
  projectUI.sync();
  // Ce que Moodix demande suit la conversation montrée ; la puce Workspace, le projet montré.
  // (21/12) La vue d'un sous-agent se ferme quand une autre conversation est montrée (avant ses demandes, qui la suivent).
  state.vueSousAgent?.suivre(state.conversationId);
  state.remises?.regarder();
  state.demandes?.suivre();
  state.arrivees?.suivre();
  state.programmes?.suivre(state.conversationId, state.messages);
  state.sousAgents?.suivre(state.conversationId);
  state.plan?.suivre();
  state.workspace?.peindre?.();
  if (state.workspace && state.agentReadFor !== (state.projectId || 'inbox')) {
    state.agentReadFor = state.projectId || 'inbox';
    void state.workspace.lire();
  }
  if (state.placeAsked) goAsked();
  // (0.6.602) The pill of the conversation says what goes on now.
  state.corner?.say();
  const toolBusy = !!s.toolJob,
    // Le modèle répond à quelqu'un. Pas pour des agents en fond : ils ne retiennent rien, et vous laissent passer entre deux réponses.
    occupe = s.busy && !state.sousAgents?.enFond();
  // A generation runs (the model's answer or a take): the room stops its grain, so that the page
  // takes nothing from the GPU while it works (vivant/fond.css).
  document.documentElement.dataset.generating = String(Boolean(state.generating || toolBusy));
  // Le fond (vivant/fond.mjs) : il coule quand Moodix travaille ici, ralentit quand il vous attend.
  document.documentElement.dataset.creation = String(toolBusy);
  state.fond?.dire({
    etat: state.demandes?.enCours() || state.studio?.proposing?.() ? 'demande' : busyHere() || state.creating ? 'travail' : 'repos',
    vide: !$('welcome').hidden,
  });
  // The card held by the last generation: « Libérer le GPU » where it is seen (the thread, the
  // Studio drawn again when that changes).
  const held = Boolean(s.toolJob?.blocked);
  state.demandes?.carte(held, { dit: HELD_WORDS, liberer: () => recoverGPU() });
  // Une création payante que le Studio ne suit pas (la page rechargée pendant elle) le retient aussi.
  const paying = Boolean(payingJob());
  if (held !== Boolean(state.gpuHeld) || paying !== Boolean(state.payingHeld)) {
    state.gpuHeld = held;
    state.payingHeld = paying;
    state.studio?.render?.();
  }
  const running = ['loading', 'ready', 'stopping'].includes(s.state);
  const text = state.connected ? labels[s.state] || 'État inconnu' : 'Connexion interrompue';
  $('settings-status').textContent = text;
  $('history-enabled').checked = state.saveHistory;
  $('history-enabled').disabled =
    state.savingPreferences || state.clearingHistory || toolBusy || state.generating || !state.connected;
  $('history-clear').disabled =
    toolBusy ||
    !state.connected ||
    state.generating ||
    state.preparing ||
    state.savingHistory ||
    state.savingPreferences ||
    state.loadingHistory ||
    ['loading', 'stopping'].includes(s.state);
  $('history-delete-confirm').disabled = state.clearingHistory;
  $('history-delete-cancel').disabled = state.clearingHistory;
  // To the bin, 30 days (0.6.103): « Supprimer définitivement » is the bin's own, for one conversation.
  $('history-delete-confirm').textContent = state.clearingHistory ? 'Mise à la corbeille…' : 'Mettre à la corbeille';
  const settingsLocked =
    state.settingsLoading ||
    state.settingsReady === false ||
    state.generationSettingsWorking ||
    toolBusy ||
    state.operation ||
    state.generating ||
    !state.connected;
  // (0.6.657) The memory and the computing of a LLM are locked while it runs, those of the others not.
  $('config-fields').disabled = settingsLocked || (running && llmPageIsActive());
  // Sa température part avec chaque réponse : elle se règle aussi pendant qu'il tourne.
  $('llm-answer-fields').disabled = settingsLocked;
  if ($('llm-stop')) $('llm-stop').hidden = !(running && llmPageIsActive());
  // (0.6.802) The engine of the chat, in Application › Ordinateur et moteurs: its group is no longer locked as a
  // whole (« Arrêter » was in it, and could never be pressed); each button is greyed for its own reason, said in
  // its bubble (engineControls, below).
  $('shutdown-app').disabled =
    state.projectWorking ||
    state.resourceWorking ||
    state.closingApp ||
    state.updating ||
    state.operation ||
    state.generating ||
    occupe ||
    toolBusy ||
    state.savingPreferences ||
    state.clearingHistory ||
    state.generationSettingsWorking ||
    !state.connected;
  $('restart-app').disabled = $('shutdown-app').disabled;
  // (0.6.911, Léo le 14/12) The model is no longer started or stopped from the top bar: a message sent starts it
  // (model-ready.mjs), « Arrêter » is beside it in Paramètres › Moodix AI.
  engineControls({ running });
  // (22/12) La saisie est libre tant que Moodix ne répond pas dans cette conversation : une création qui se fait, ici ou
  // ailleurs, ne la retient pas, le serveur donne la carte à chacun à son tour.
  const busy = busyHere(),
    waiting = Boolean(turnOf(state.conversationId)?.waitingForModel),
    // A proposal waits in the Studio: a new message declines it.
    proposing = Boolean(state.studio?.proposing?.()) && !proposalAway();
  // Whether a message would not leave now, whatever it says (0.6.90): « Régénérer » asks nothing then
  // (takeBack), its question would let the conversation set aside go for a message that stays.
  state.sendHeld = Boolean(
    state.projectWorking ||
      held ||
      !state.connected ||
      s.state === 'stopping' ||
      // (21/12) Le modèle occupé par les réponses de cette page n'attend pas : le serveur les reçoit, chacune à sa
      // place. Occupé par un autre onglet, comme avant.
      (occupe && !proposing && !anyTurn()) ||
      (busy && !proposing) ||
      state.preparing ||
      state.operation ||
      state.loadingHistory,
  );
  // (0.6.452) Nor while the dictation listens or writes in the box: its words are not there yet. (0.6.514) Lit then,
  // the box empty or not, unless something else holds it: a press ends the listening, and the message leaves with its
  // words (sendAfterDictation). Its bubble and its name say so.
  // Une dictée envoyée pendant la réponse d'ici attend au serveur, comme un message écrit : la flèche reste.
  const retenu = state.sendHeld && !reponseQuiPrend(),
    dictating = state.dictation?.busy('chat') ? (!retenu && state.dictation.sendTip?.('chat')) || DICTATING : '';
  // Écrit pendant que Moodix répond ici : Envoyer paraît à côté d'Arrêter, et le message attend dans le fil.
  const attendra = peutAttendre();
  $('send').disabled =
    !attendra && (dictating ? retenu : state.sendHeld || (!$('prompt').value.trim() && !state.images.length && !state.videos.length));
  // Une question à la place de la saisie (chat/demandes/question.mjs) : Envoyer est au bout de ses réponses.
  const question = state.demandes?.question(),
    sendName = dictating && !retenu ? dictating : question ? 'Envoyer la réponse' : 'Envoyer le message';
  if ($('send').getAttribute?.('aria-label') !== sendName) $('send').setAttribute?.('aria-label', sendName);
  $('send').hidden = !attendra && !(dictating && !retenu) && busy && !proposing;
  // Une icône seule a sa bulle : ce qu'elle fait, ou ce qui la retient.
  const sendTip = dictating || (held && HELD_WORDS) || (question && !attendra && 'Choisissez une réponse, ou écrivez la vôtre') || 'Envoyer (Entrée)';
  if ($('send').dataset && $('send').dataset.tip !== sendTip) $('send').dataset.tip = sendTip;
  // Interrompre only while Moodix answers here (16/11). A proposal waiting for the user runs nothing: a new message
  // declines it. (0.6.466) With requests of the Studio after it: what it does to them (they wait for « Reprendre »).
  $('cancel').hidden = proposing || !busy;
  const cancelLabel = waiting
    ? 'Annuler le message en attente'
    : 'Interrompre la réponse';
  $('cancel').setAttribute('aria-label', cancelLabel);
  $('cancel').title = cancelLabel;
  // The model and its reflection, chosen in the bar of the chat (model-choice.mjs): never while it answers.
  $('model-choice').disabled = state.generating || toolBusy || !state.connected;
  if ($('model-choice').disabled) state.modelChoice?.close?.();
  state.modelChoice?.render();
  // A proposal of Moodix waits: an image may go with the message that answers it (in its conversation).
  $('attach').disabled = (busy && !proposing) || state.preparing || state.loadingHistory;
  // Grisé, il dit pourquoi, à la place de ce qu'il joint.
  const joindre = busy && !proposing ? 'Joindre attend la fin de la réponse.' : 'Joindre une image (PNG, JPEG) ou une vidéo (MP4, WebM)';
  if ($('attach').dataset && $('attach').dataset.tip !== joindre) $('attach').dataset.tip = joindre;
  $('prompt').disabled = state.loadingHistory;
  // (Moodix répond ici : sa ligne, dans le fil, dit ce qu'il fait ; la carte restée prise aussi, avec de quoi la libérer.)
  $('compose-state').textContent = held
    ? ''
    : state.preparing
      ? 'Préparation des images…'
      : !busy && s.state === 'loading'
        ? 'Le modèle se charge…'
        : '';
  const generationHeld =
    s.busy || toolBusy || state.generating || state.operation || state.settingsLoading || !state.connected;
  workflowsUI.setBusy(generationHeld);
  holdGenerationSettings(
    generationHeld,
    toolBusy
      ? 'Attendez la fin de la création en cours.'
      : s.busy || state.generating
        ? 'Attendez la fin de la réponse en cours.'
        : '',
  );
  const logs = s.logs?.join('\n') || 'Les journaux apparaîtront au démarrage.';
  if ($('engine-logs').textContent !== logs) $('engine-logs').textContent = logs;
  if (s.error && $('config-error').hidden) {
    $('config-error').textContent = s.error;
    $('config-error').hidden = false;
  }
  assetsUI.setBusy(state.generating || s.busy || toolBusy || state.updating || state.closingApp);
  if (state.closingApp)
    for (const control of document.querySelectorAll('button,input,textarea,select')) control.disabled = true;
  $('add-llm').disabled =
    state.settingsLoading ||
    state.operation ||
    state.generating ||
    state.generationSettingsWorking ||
    toolBusy ||
    !state.connected ||
    !state.settingsReady;
  $('global-instructions').disabled = $('add-llm').disabled;
  state.remoteUI?.lock($('add-llm').disabled);
  $('detected-model').disabled = $('add-llm').disabled || ['loading', 'stopping'].includes(s.state);
  $('llm-fields').disabled = $('add-llm').disabled || ['loading', 'stopping'].includes(s.state);
  $('remove-llm').disabled =
    $('detected-model').disabled ||
    !state.detectedModels?.some(item => item.id === state.llmPageId && item.id !== 'current');
  if (state.llmListKey && state.llmListKey !== llmListKey()) renderLLMList();
  // While a work goes on (0.6.81): the Paramètres say what they lock.
  const working = Boolean(state.work || state.generating || toolBusy);
  if ($('settings-held')) $('settings-held').hidden = !working || held;
  // (The creations' UI is made after the page's first run.)
  if (state.studio) {
    // A work the Studio held, over: left meanwhile, the Studio follows the page (it says it itself
    // at each end; asked again here, it changes nothing).
    state.studio.letGo?.();
    // The take of the Chat the Studio follows, over or no longer shown (0.6.96): it says it at once.
    state.studio.watch?.();
    // What greys « Générer » changed (a work began or ended): the Studio says it at once (0.6.86).
    state.studio.busyChanged?.();
  }
  // (Cartes graphiques) The LLM in use changed place (a service chosen, back here, « Où il tourne »): the block follows.
  // Never locked by a work under way (the prompt of 11/12, §9).
  state.paintGraphicsCards?.();
  // (21/12) La vue d'un sous-agent ouverte : la saisie lui écrit, le modèle et « Joindre » grisés avec leur raison.
  state.vueSousAgent?.peindre();
  // Sa réponse ne se cherche pas : Envoyer reste, grisé tant que rien n'est écrit ; Arrêter aussi, sauf quand l'une d'elles le fait.
  if (question) {
    $('send').hidden = false;
    $('cancel').hidden ||= !question.saisie.arret;
  }
}
// What POST /api/settings keeps of the generation (native-workflow-ui.mjs, values): its folders, kept once their
// field is left (0.6.800). (22/12) Ses interrupteurs ne sont plus des réglages.
const GENERATION_FOLDERS = [
  'generation-models-dir',
  'native-convert-root',
  'generation-vae-root',
  'generation-lora-root',
  'generation-text-encoder-root',
  'generation-tokenizer-root',
  'generation-upscale-root',
  'generation-latent-upscale-root',
];
/**
 * (0.6.800) The settings save themselves, and the server keeps nothing of the generation during a creation or an
 * answer (POST /api/settings): the page of the models greys most of them then (native-workflow-ui.mjs, setBusy), the
 * others were let free and refused at « Enregistrer ». Greyed here too, and each line says why under the pointer
 * (`reason`; its own bubble comes back after).
 */
function holdGenerationSettings(busy, reason) {
  const others = [
    'generation-models-dir',
    'generation-text-encoder-root',
    'generation-tokenizer-root',
    'generation-upscale-root',
    'generation-latent-upscale-root',
  ];
  for (const id of others.flatMap(id => [id, id + '-browse'])) {
    const control = $(id);
    if (control) control.disabled = Boolean(busy);
  }
  for (const id of GENERATION_FOLDERS) {
    const line = $(id)?.closest?.('.history-toggle, .set-line, .models-file-row');
    if (!line?.dataset) continue;
    if (reason) {
      line.dataset.idleTip ??= line.dataset.tip || '';
      line.dataset.tip = reason;
    } else if (line.dataset.idleTip !== undefined) {
      if (line.dataset.idleTip) line.dataset.tip = line.dataset.idleTip;
      else delete line.dataset.tip;
      delete line.dataset.idleTip;
    }
  }
}

/** (0.6.650) The amount spent this month on the cloud, at the right of its tab (cloud-spending.mjs). */
async function showCloudAmount() {
  // (0.6.685) Read in the register of the cloud (GET /api/cloud, cloud-settings.mjs): « 0,00 $ » without any.
  if (state.cloudUI) await state.cloudUI.amount();
  else $('settings-cloud-amount').textContent = await cloudAmount();
}

/**
 * The Hugging Face token: kept by the server on this computer, never sent back to the page. (0.6.730) It is typed in
 * one place, its page in Paramètres › Cloud. (0.6.784, retour du 05/12) Nothing of it in the tab « Modèles » any
 * more: it is asked for when a download needs it (« Télécharger » of such a model leads to Cloud, Hugging Face lit).
 * A token saved or taken off there is said to the cards of the chat whose « Télécharger » waits for it
 * (missing-file.mjs), and to the pages of the models.
 */
function tokenSaved(hasToken) {
  document.dispatchEvent(new CustomEvent('moodix:token', { detail: { hasToken } }));
  void workflowsUI.refresh({ settings: false }).catch(() => {});
}

const COMPONENT_STATES = { missing: 'Manquant', error: 'Problème', off: 'Non utilisé' };
const LLAMA_WORKING = ['checking', 'downloading', 'unpacking', 'trying', 'switching'];
const megabytes = bytes => Math.max(1, Math.round((bytes || 0) / 1048576)).toLocaleString('fr-FR') + ' Mo';
/** (0.6.662) The line of llama.cpp in Application › Ordinateur et moteurs: what it says, and its button. */
function llamaLine() {
  return { line: $('llama-row'), text: $('llama-note'), go: $('llama-go') };
}
/**
 * (0.6.662) Whether a stable llama.cpp more recent than the one in use exists (Léo, 05/12: « ne jamais oublier le bouton »):
 * then « Mettre à jour » is on its line, on the line « Ordinateur et moteurs » of Application, and a dot at the right
 * of the tab. Its version is the one of the build Moodix installed, or the one its `--version` said; one that does
 * not say it (Ollama's) is never compared. Without llama.cpp at all, « Installer ». GitHub is asked at most once an
 * hour by the server, and a refusal there says nothing here. (24/12) The experimental one, more recent, is in the menu of the
 * line (parametres/llama.mjs): several come out each day, no button nor dot announces them.
 */
async function checkLlamaNews() {
  try {
    const news = await (await api('llama/news')).json(),
      installed = state.components?.llama?.version || news.installed || '',
      missing = state.components?.llama ? state.components.llama.state === 'missing' : !news.engine;
    state.llamaNews = {
      ...news,
      installed,
      missing,
      newer: numeroDe(news.stable?.tag) > numeroDe(installed) && numeroDe(installed) > 0,
    };
  } catch {
    state.llamaNews = null;
  }
  const news = state.llamaNews,
    wanted = Boolean(news && (news.newer || (news.missing && news.stable)));
  settingsTabs.mark('application', wanted);
}
/**
 * The line of llama.cpp: its version, which one it is, and « Mettre à jour » or « Installer » when they are due: the
 * official build that fits this computer (its system, its processor, its graphics card), downloaded, checked, tried
 * on the card, then used by the chat model.
 */
async function showLlama() {
  const { text, go } = llamaLine();
  try {
    const job = await (await api('llama')).json();
    if (LLAMA_WORKING.includes(job.state)) return void followLlama();
    // Just installed (followLlama): what was done stays said on the line, until the settings are opened again.
    const done = state.llamaDone;
    state.llamaDone = '';
    await checkLlamaNews();
    const news = state.llamaNews,
      stable = news?.stable,
      due = Boolean(stable) && (news.newer || news.missing);
    versionsDeLlama.dire();
    // (0.6.802) On the line, only what was just done: up to date is its tick, the rest is in the bubble of its name.
    text.textContent = done || '';
    state.llamaFresh = aJour(news);
    go.hidden = !due;
    state.llamaWords = due
      ? news.newer
        ? `La version ${stable.tag} est disponible.`
        : `Version officielle pour cet ordinateur : ${stable.tag}.`
      : news?.error
        ? 'Versions officielles indisponibles pour l’instant.'
        : '';
    if (!due) return;
    go.textContent = job.ours || news.newer ? 'Mettre à jour' : 'Installer';
    go.title = `${stable.tag} · ${stable.label}${stable.here ? '' : ' (' + megabytes(stable.size) + ')'}`;
    go.onclick = () => void installLlama();
  } catch (error) {
    state.llamaWords = 'Versions officielles de llama.cpp indisponibles : ' + error.message;
  } finally {
    llamaSaid();
  }
}
/**
 * (0.6.802) A line of « Versions » says its name, its version and its state in one word (Léo,
 * 05/12, on 0.6.780: « trop de texte »); the rest is in the bubble of its name, a line a thing (`look`: « mono » for
 * a path or versions, « warn » for what is wrong). `id`: the name of the line.
 */
function engineSaid(id, lines) {
  const name = $(id);
  if (!name?.dataset) return;
  const said = lines.filter(([text]) => text);
  if (said.length) {
    name.dataset.tip = said.map(([text]) => text).join('\n');
    name.dataset.tipLines = said.map(([, look]) => look || 'plain').join(' ');
  } else {
    delete name.dataset.tip;
    delete name.dataset.tipLines;
  }
}
/**
 * The state of a line in one word (`kind`: ok, problem, news, off), or none. (24/12, Léo: « beaucoup trop de texte ») All is
 * well (`fine`): a tick, its word in its bubble.
 */
function engineWord(id, word, kind = 'ok') {
  const state = $(id);
  if (!state?.dataset) return;
  const tick = kind === 'fine' && Boolean(word);
  state.textContent = tick ? '' : word || '';
  state.dataset.state = word ? kind : '';
  if (tick) state.dataset.tip = word;
  else delete state.dataset.tip;
  state.setAttribute?.('role', tick ? 'img' : 'none');
  state.setAttribute?.('aria-label', tick ? word : '');
}
/**
 * The line of the llama.cpp of Moodix AI: a tick when it is up to date, « Manquant » or « Problème »; in its bubble,
 * whether its model runs (« Prêt à discuter » left the line), where its file is, and what is newer.
 */
function llamaSaid() {
  const s = state.status ?? {},
    row = state.components?.llama,
    wrong = ['missing', 'error'].includes(row?.state);
  engineSaid('llama-said', [
    [state.connected ? labels[s.state] || '' : 'Connexion interrompue'],
    [state.config?.enginePath || 'Aucun moteur choisi', 'mono'],
    // (Un modèle que cette version ne sait pas ouvrir tourne avec une autre : c'est dit.)
    [s.notice || ''],
    [wrong && (row.detail || COMPONENT_STATES[row.state]), 'warn'],
    [state.llamaWords || ''],
  ]);
  if (wrong) engineWord('llama-state', COMPONENT_STATES[row.state], 'problem');
  else engineWord('llama-state', state.llamaFresh ? 'À jour' : '', 'fine');
}
/**
 * The line of the generation engine: Python on it; its libraries and what its environment says (« Environnement de
 * génération : Prêt », kept for screen readers in #generation-status) in its bubble. Its state: a tick, what is
 * wrong, or, once « Vérifier » was pressed, what the environment answered.
 */
function pythonSaid() {
  const rows = state.components ?? {},
    engineRows = [rows.python, rows.torch, rows.diffusers, rows.transformers].filter(Boolean),
    wrong = engineRows.find(row => ['missing', 'error'].includes(row.state)),
    libraries = [
      rows.torch?.version && 'PyTorch ' + rows.torch.version,
      /^CUDA /.test(rows.torch?.detail || '') && rows.torch.detail,
      rows.diffusers?.version && 'Diffusers ' + rows.diffusers.version,
      rows.transformers?.version && 'Transformers ' + rows.transformers.version,
    ].filter(Boolean),
    environment = ($('generation-status')?.textContent || '').trim(),
    answer = /^Environnement de génération : ([^·]+?)(?: ·|$)/.exec(environment)?.[1] || '';
  $('python-versions').textContent = rows.python?.version ? 'Python ' + rows.python.version : '';
  engineSaid('python-said', [
    [libraries.join(' · '), 'mono'],
    // (What is wrong is said once: by its own line, in the look of a warning.)
    [!wrong && !rows.python?.version && rows.python?.detail],
    [wrong && `${wrong.name} : ${wrong.detail || COMPONENT_STATES[wrong.state]}`, 'warn'],
    [environment],
  ]);
  const word = (said, kind) => engineWord('python-state', said, kind);
  if (wrong) return word(COMPONENT_STATES[wrong.state] || 'Problème', 'problem');
  if (answer === 'Indisponible' || (environment && !answer)) return word('Indisponible', 'problem');
  if (state.environmentAsked && state.generationSettingsWorking) return word('Vérification…', 'off');
  if (state.environmentAsked && answer) return word(answer.split(' ')[0], answer === 'Prêt' ? 'ok' : 'off');
  word(engineRows.length ? 'Installé' : '', 'fine');
}
/**
 * (0.6.802) A button greyed says why in its bubble (Léo, 05/12: « grisé = raison dite, jamais muet »): it stays
 * within reach of the pointer and of the keyboard (`aria-disabled`), and does nothing. '' : in reach, its own bubble
 * back.
 */
function greyed(button, reason) {
  if (!button?.dataset) return;
  button.setAttribute?.('aria-disabled', String(Boolean(reason)));
  if (reason) {
    button.dataset.idleTip ??= button.dataset.tip || button.getAttribute?.('title') || '';
    button.removeAttribute?.('title');
    button.dataset.tip = reason;
  } else if (button.dataset.idleTip !== undefined) {
    if (button.dataset.idleTip) button.dataset.tip = button.dataset.idleTip;
    else delete button.dataset.tip;
    delete button.dataset.idleTip;
  }
}
const isGreyed = button => button?.getAttribute?.('aria-disabled') === 'true';
/**
 * (0.6.802) The buttons of « Ordinateur et moteurs ». Before, the whole group was locked as soon as the LLM ran:
 * « Localiser le mien » was greyed without a word.
 * Each is greyed for what really holds it, and says it.
 */
function engineControls({ running }) {
  const s = state.status ?? {},
    work = !state.connected
      ? 'Connexion interrompue.'
      : s.toolJob
        ? 'Attendez la fin de la création en cours.'
        : s.busy || state.generating
          ? 'Attendez la fin de la réponse en cours.'
          : state.freeingMemory
            ? 'Moodix rend la mémoire.'
            : s.state === 'stopping'
              ? 'Le modèle s’arrête.'
              : state.operation || state.generationSettingsWorking
                ? 'Une autre opération est en cours. Attendez un instant.'
                : '';
  // « Arrêter le LLM », in the page of a LLM of Moodix AI. (Il se lance avec le message suivant : rien à démarrer.)
  greyed($('llm-stop'), work);
  // « Arrêter » on the line of the local LLM chosen, in « Vos LLM »: always there with it, greyed once it is stopped.
  state.llmStopGreyed = work || (running ? '' : 'Déjà arrêté : votre prochain message le relance.');
  greyed(state.llmLineStop, state.llmStopGreyed);
  // The engine of a LLM that runs does not change under it (the server refuses it): stopped first.
  greyed(
    $('engine-locate'),
    work ||
      (running
        ? 'Arrêtez d’abord le LLM, dans Moodix AI : son moteur ne change pas pendant qu’il tourne.'
        : state.settingsLoading || state.settingsReady === false
          ? 'Les réglages se chargent.'
          : ''),
  );
  greyed($('memory-free'), work || (s.state === 'loading' ? 'Le modèle se charge. Attendez un instant.' : ''));
  greyed($('llama-choix'), state.followingLlama ? 'Installation en cours.' : '');
  // (0.6.826) « Vérifier l'environnement » was greyed without a word under a creation, an answer or another
  // operation (the lock of native-workflow-ui.mjs): its reason, as its neighbours.
  greyed(
    $('generation-test'),
    state.environmentAsked && state.generationSettingsWorking
      ? 'Vérification en cours.'
      : work || (state.settingsLoading ? 'Les réglages se chargent.' : ''),
  );
  if ($('settings')?.open) {
    llamaSaid();
    pythonSaid();
  }
}
/**
 * (0.6.802) « Libérer la mémoire » (Application › Ordinateur et moteurs): everything Moodix holds in memory and on
 * the card is given back, by what « Arrêter » already did (POST /api/memory/free): the local LLM stops, the image and
 * video models, the dictation and the voice are unloaded. Never under a work: greyed then, with its reason. Nothing is
 * written on the page: the curves just under show it.
 */
async function freeMemory() {
  const button = $('memory-free');
  if (isGreyed(button) || state.freeingMemory || state.operation) return;
  state.freeingMemory = state.operation = true;
  $('config-error').hidden = true;
  updateControls();
  try {
    // (Its answer is the status, with what left: read again just below.)
    state.status = await (await api('memory/free', {})).json();
    $('live-status').textContent = 'Mémoire libérée.';
  } catch (error) {
    settingsRefused(error);
  } finally {
    state.freeingMemory = state.operation = false;
    await refreshStatus();
  }
}
/** `tag`: the experimental one chosen in the menu; none: the latest stable. */
async function installLlama(tag = '') {
  const parts = llamaLine();
  if (!parts) return;
  parts.go.hidden = true;
  try {
    await api('llama/install', tag ? { tag } : {});
  } catch (error) {
    parts.text.textContent = error.message;
    parts.go.hidden = false;
    return;
  }
  await followLlama();
}
/** The installation as it goes, until the chat model runs on the new build (or what failed). */
async function followLlama() {
  if (state.followingLlama) return;
  state.followingLlama = true;
  // The one it installs: asked again after a stop, it is still the one that was chosen.
  let tag = '';
  try {
    while (true) {
      const job = await (await api('llama')).json(),
        parts = llamaLine();
      if (!parts) return;
      const { text, go } = parts;
      tag = job.tag || '';
      go.hidden = true;
      if (job.state === 'downloading') text.textContent = `${job.step} ${megabytes(job.received)} / ${megabytes(job.total)}`;
      else if (job.state === 'error') {
        text.textContent = job.error;
        // (0.6.398) Its button back, to ask again: an installation that stops says « relancez-la » (a download
        // cut, 0.6.393: it goes on from what came), and the button stayed hidden until the tab was opened again.
        go.textContent = job.ours ? 'Mettre à jour' : 'Installer';
        go.onclick = () => void installLlama(tag);
        go.hidden = false;
        return;
      } else if (job.state === 'done') {
        const { result } = job;
        // Said again by showLlama once the list is drawn anew with the version now in use.
        state.llamaDone = text.textContent =
          `llama.cpp ${result.tag} (${result.label}) installé${job.used ? ' et utilisé par le modèle' : ''}.` +
          (result.devices[0] ? ' Il voit : ' + result.devices[0] + '.' : '');
        // The setting changed on the server: the field says so.
        state.config.enginePath = result.enginePath;
        $('engine-path').value = result.enginePath;
        await checkComponents({ again: true });
        return;
      } else if (!LLAMA_WORKING.includes(job.state)) {
        // Moodix a redémarré pendant l'installation : elle s'est arrêtée là, le bouton la reprend.
        text.textContent = '';
        return void showLlama();
      } else text.textContent = job.step || 'Installation…';
      await new Promise(resolve => setTimeout(resolve, 800));
    }
  } catch (error) {
    const parts = llamaLine();
    if (!parts) return;
    parts.text.textContent = error.message;
    parts.go.onclick = () => void installLlama(tag);
    parts.go.hidden = false;
  } finally {
    state.followingLlama = false;
  }
}
/**
 * The versions of the programs Moodix runs on (GET /api/components), once per opening of the settings, when
 * Application shows (0.6.661): « Versions », one line an engine (llama.cpp, the one of the
 * dictation, the generation engine and its libraries, Moodix), and the line « Ordinateur et moteurs ».
 */
async function checkComponents({ again = false } = {}) {
  if (state.checkingComponents || (!again && state.componentsSession === state.settingsSession)) return;
  state.componentsSession = state.settingsSession;
  state.checkingComponents = true;
  $('components-status').hidden = true;
  try {
    // Versions read for an earlier opening are still true: they are shown all the same.
    const result = await (await api('components')).json(),
      rows = (state.components = Object.fromEntries(result.components.map(row => [row.id, row])));
    // (0.6.802) A line: its name, its version, its state in one word; the rest in the bubble of its name.
    // llama.cpp: which one, and « Mettre à jour », on its line.
    $('llama-version').textContent = rows.llama?.version || '';
    llamaSaid();
    // The generation engine: Python on its line, its libraries and its environment in its bubble.
    pythonSaid();
    // Moodix: its version; Node.js in its bubble; its update is at the bottom left.
    $('moodix-versions').textContent = result.version || '';
    engineSaid('moodix-said', [
      [rows.node?.version && 'Node.js ' + rows.node.version, 'mono'],
      [state.updateAvailable && `La version ${state.updateVersion} est disponible : en bas à gauche des Paramètres.`],
    ]);
    engineWord('moodix-state', state.updateAvailable ? 'Mise à jour' : 'À jour', state.updateAvailable ? 'news' : 'fine');
    void showDictationEngine();
    void showLlama();
  } catch (error) {
    $('components-status').textContent = error.message;
    $('components-status').hidden = false;
  } finally {
    state.checkingComponents = false;
  }
}
/** (0.6.662) The llama.cpp of the dictation, its own: its build, where it runs, or that its model is not here. */
async function showDictationEngine() {
  try {
    const said = await (await api('dictation')).json(),
      place = whereLine(said.engine);
    $('dictation-engine').textContent = said.installed ? said.engine?.build || '' : '';
    engineSaid(
      'dictation-said',
      said.installed
        ? [
            [said.model?.name, 'mono'],
            [place ? 'En marche ' + place : 'Arrêté : il démarre au clic sur le micro'],
            [said.engine?.error, 'warn'],
          ]
        : [['Pas encore installé : Paramètres › Moodix AI › La dictée']],
    );
    engineWord(
      'dictation-engine-state',
      said.engine?.error ? 'Problème' : said.installed ? 'Installée' : 'Manquante',
      said.engine?.error ? 'problem' : said.installed ? 'fine' : 'off',
    );
  } catch {
    /* Said again at the next opening. */
  }
}

const avisMontre = () => ($('notice').hidden ? '' : $('notice-text').textContent);
const carteOccupee = suivreLaCarteOccupee({ dire: notice, montre: avisMontre });
// Le dossier des modèles disparu ou revenu : l'avis, les Paramètres, puis le Studio et la Bobine relus.
const dossierDesModeles = suivreLeDossierDesModeles({
  dire: notice,
  montre: avisMontre,
  changer: chemin => {
    workflowsUI.modelsFolderMissing(chemin);
    void state.studio?.modelsFolderChanged?.();
    if ($('settings').open) void workflowsUI.refresh({ settings: false }).catch(() => {});
  },
});
let statusRefreshing = false;
async function refreshStatus(given = null) {
  if (statusRefreshing || state.updating || state.closingApp) return;
  statusRefreshing = true;
  try {
    const previous = state.status.state;
    const runnerBefore = state.status.runner?.state;
    const wasConnected = state.connected;
    const jobBefore = state.status.toolJob?.id;
    // The server was out of reach: back, it may be another one (restarted, a new key). The key is
    // asked for first, so that the question is not refused (0.5.128).
    if (!wasConnected && state.token) await serverRestarted();
    // The state said by its fil, as it changes: nothing to ask.
    state.status = given ?? (await (await api('status', undefined, { signal: AbortSignal.timeout(5000) })).json());
    workflowsUI.updateRunner?.(state.status.runner);
    // A generation has just ended: the room takes the light of the new take (room.mjs).
    if (jobBefore && state.status.toolJob?.id !== jobBefore) state.onTakeDone?.();
    // The generation engine has just become ready: the Studio reads again what it offers. (0.6.503) Or it changed
    // otherwise: installed by the « Télécharger » of a model (« Préparation du moteur »), started, stopped or failed
    // on the way. The Studio says so, and « Reprendre » waits while it starts (studio.mjs, engineStarts): it said what
    // it had read before, the engine stopped. (Not a worker coming back after a take stopped: nothing changes then.)
    const runner = state.status.runner;
    if (runner?.state !== runnerBefore && (runner?.state === 'ready' || !runner?.recovering)) {
      state.studio?.invalidate?.({ tools: true });
      void state.studio?.prefetch?.();
    }
    state.connected = true;
    if (previous !== state.status.state || !wasConnected) contextMeter.schedule();
    if (state.status.state !== previous) {
      $('live-status').textContent = labels[state.status.state];
      if (state.status.state === 'error')
        notice(state.status.error || 'Le moteur s’est arrêté. Consultez la configuration.');
    }
    carteOccupee(state.status);
    dossierDesModeles(state.status);
  } catch {
    state.connected = false;
    contextMeter.schedule();
  } finally {
    statusRefreshing = false;
  }
  updateControls();
}

/**
 * (0.6.657) The page of a LLM (Paramètres › Moodix AI › ⚙ of its line): its name and its files (`modelDraft`, what is
 * in hand of them), its memory and its computing (its own, `state.llmDrafts`). The round of a line chooses the LLM of
 * the chat (the hidden select keeps the choice): opening the page of another changes nothing of it. (0.6.800) All of
 * it keeps itself (the parts « llm » and « llm-memory » of the settings): a round at once, a field once it is left.
 */
function modelDraft() {
  return {
    id: state.modelEditId || '',
    page: state.llmPageId || '',
    name: $('llm-name').value,
    modelPath: $('model-path').value,
    projectorPath: $('projector-path').value,
  };
}
function modelEditorDirty() {
  return state.modelDraftBaseline !== undefined && JSON.stringify(modelDraft()) !== state.modelDraftBaseline;
}
function loadModelDraft(item) {
  state.llmPageId = item?.id || '';
  state.modelEditId = state.models.some(saved => saved.id === item?.id) ? item.id : '';
  $('llm-name').value = item?.name || '';
  $('model-path').value = item?.modelPath || '';
  $('projector-path').value = item?.projectorPath || '';
  $('llm-error').hidden = true;
  state.modelDraftBaseline = JSON.stringify(modelDraft());
}
function activeModel() {
  return (state.models || []).find(
    item => item.modelPath === state.config.modelPath && item.projectorPath === (state.config.projectorPath || ''),
  );
}
/** The id the server gives a LLM: that of the LLM config.json runs for the line « current » (listed nowhere). */
const llmServerId = item => (item?.id === 'current' ? state.llmActiveId || '' : item?.id || '');
const memoryOf = values => ({
  contextSize: values?.contextSize,
  // (`null` : « Automatique ».)
  maxOutputTokens: values?.maxOutputTokens ?? null,
  gpuLayers: values?.gpuLayers,
  // Les deux d'« Avancé » et la température, s'ils sont dits : absents, ils valent « auto » et rien n'en est envoyé.
  ...(values?.kvCache ? { kvCache: values.kvCache } : {}),
  ...(values?.mtp ? { mtp: values.mtp } : {}),
  ...(values?.temperature != null ? { temperature: values.temperature } : {}),
});
const sameMemory = (one, other) => {
  const whole = values => JSON.stringify({ kvCache: 'auto', mtp: 'auto', temperature: 'auto', ...memoryOf(values) });
  return whole(one) === whole(other);
};
/** The memory and the computing of a LLM as the page shows them: changed and not saved, else its own. */
function llmValues(item) {
  const id = llmServerId(item);
  return state.llmDrafts?.[id] ?? state.llmValues?.[id] ?? memoryOf(state.config);
}
/** The page of a LLM shows the one config.json runs (its memory is locked while it runs). */
function llmPageIsActive() {
  const item = (state.detectedModels || []).find(entry => entry.id === state.llmPageId);
  return (
    Boolean(item) &&
    item.modelPath === state.config.modelPath &&
    item.projectorPath === (state.config.projectorPath || '')
  );
}
function applyModelLibrary(library) {
  state.models = library.models || [];
  // (0.6.656) What each LLM holds of its own, what its file says, where the LLMs are searched.
  state.llmValues = library.settings || {};
  state.llmFacts = library.facts || {};
  state.llmCards = library.cards ?? null;
  state.llmActiveId = library.active || '';
  state.llmFolders = library.folders || null;
  state.llmDrafts = {};
  state.detectedModels = [
    ...state.models,
    ...(library.detected || []).filter(item => !state.models.some(saved => saved.id === item.id)),
  ];
  const current = activeModel() || {
    id: 'current',
    name: localModelName(),
    modelPath: state.config.modelPath || '',
    projectorPath: state.config.projectorPath || '',
  };
  if (
    current.modelPath &&
    !state.detectedModels.some(
      item => item.modelPath === current.modelPath && item.projectorPath === current.projectorPath,
    )
  )
    state.detectedModels.unshift(current);
  const select = $('detected-model');
  select.replaceChildren();
  if (!state.detectedModels.length) {
    const manual = node('option', '', 'Chemins manuels ci-dessous');
    manual.value = '';
    select.append(manual);
  }
  for (const item of state.detectedModels) {
    const option = node('option', '', item.name);
    option.value = item.id;
    select.append(option);
  }
  // Aucun LLM choisi (rien encore, ou celui en usage retiré) : aucun rond, comme la saisie du Chat (« Aucun LLM »).
  const selected = state.detectedModels.find(
    item => item.modelPath === current.modelPath && item.projectorPath === current.projectorPath,
  );
  select.value = selected?.id || '';
  loadModelDraft(selected);
  $('model-paths').open = false;
  $('models-status').textContent = (library.errors || []).map(item => item.name + ' : ' + item.error).join('\n');
  $('models-status').hidden = !$('models-status').textContent;
  // (0.6.730) The folder of the LLMs opened in the explorer (POST /api/files/open); greyed with its reason while it is
  // not there. (0.6.790) An icon beside « Un fichier .gguf », its path in its bubble: it was a line of its own.
  if ($('llm-home-open')) {
    const home = state.llmFolders?.home || '',
      there = Boolean(home && state.llmFolders.there);
    $('llm-home-open').dataset.path = home;
    $('llm-home-open').setAttribute('aria-disabled', String(!there));
    $('llm-home-open').title = there
      ? 'Ouvrir le dossier des LLM : ' + home
      : 'Le dossier des LLM n’existe pas encore : il se crée au premier LLM que Moodix télécharge.';
  }
  renderLLMList();
}
/**
 * « Vos LLM » (0.6.656, maquette du 05/12): one line a LLM, the one of the chat lit. The round, its name, one badge
 * (LOCAL or CLOUD), what it is (« Q4_K_M · 20,1 Go », or how a service is linked), its
 * icon Réglages. The services connected and the servers at an address after the local LLMs (remote-llm-ui.mjs). A list
 * longer than its room goes by pages (« 1 / 2 », two arrows, Page précédente / suivante at the keyboard): it never
 * scrolls.
 */
/** La recherche de « Vos LLM » : sa ligne quitte la page quand la liste se vide, elle est donc tenue ici. */
const llmSearchRow = $('llm-search-row'),
  llmSearchField = $('llm-search');
/** What the lines of « Vos LLM » are drawn from: drawn anew when it changes (updateControls). */
function llmListKey() {
  return [$('detected-model').disabled, $('detected-model').value, (state.detectedModels || []).length].join('|');
}
function renderLLMList() {
  const list = $('llm-list'),
    chosen = $('detected-model').value,
    off = $('detected-model').disabled;
  state.llmListKey = llmListKey();
  state.llmLineStop = null;
  const rows = (state.detectedModels || []).map(item => {
    // A remote model in use: its own line is lit, not the local one kept in the configuration.
    const lit = item.id === chosen && !state.status?.remote,
      name = item.name || 'Sans nom',
      row = node('div', 'llm-row is-line' + (lit ? ' is-chosen' : '')),
      pick = node('button', 'llm-pick'),
      head = node('span', 'llm-head'),
      settings = node('button', 'llm-edit llm-settings');
    pick.type = settings.type = 'button';
    pick.setAttribute('role', 'radio');
    pick.setAttribute('aria-checked', String(lit));
    head.append(node('span', 'llm-name', name), node('span', 'llm-badge', 'LOCAL'));
    wholeWhenCut(pick, head.children[0]);
    // (0.6.790) What refused its choice (the chat taken back from a remote model), in the place of its mono line.
    const key = 'local:' + item.id,
      refused = state.remoteUI?.refused?.(key) || '',
      facts = state.llmFacts?.[llmServerId(item)],
      // (Le serveur n'a rien trouvé à son chemin : déplacé, effacé, ou son disque débranché.)
      said = node('span', 'llm-path', refused || (facts === null ? 'Fichier introuvable' : localLine(item, facts)));
    if (facts === null && !refused) said.title = item.modelPath;
    (row.dataset ??= {}).line = key;
    if (refused) {
      row.classList.add('is-refused');
      said.setAttribute('role', 'alert');
      said.title = refused;
    }
    pick.append(node('span', 'llm-radio'), head, said);
    pick.disabled = off;
    // Chosen while a remote model answers: the chat comes back to the local model at once.
    pick.onclick = () =>
      state.status?.remote
        ? void state.remoteUI?.select(null, key).then(done => done && chooseLLM(item.id))
        : chooseLLM(item.id);
    settings.append(icon('sliders'));
    settings.title = 'Réglages de ' + name;
    settings.setAttribute('aria-label', 'Réglages de ' + name);
    settings.onclick = () => openLLMPage(item.id);
    row.append(pick);
    if (lit) {
      const stop = node('button', 'bouton creux settings-head-button llm-line-stop', 'Arrêter');
      stop.type = 'button';
      stop.title = 'Arrêter ce modèle et rendre la mémoire qu’il tient';
      stop.setAttribute('aria-label', 'Arrêter ' + name);
      stop.onclick = () => (isGreyed(stop) ? undefined : stopEngine());
      row.classList.add('has-stop');
      row.append(stop);
      state.llmLineStop = stop;
      greyed(stop, state.llmStopGreyed);
    }
    row.append(settings);
    return row;
  });
  const lines = [...rows, ...(state.remoteUI?.lines?.(off) ?? [])];
  state.llmLines = lines;
  paintAccountWay();
  if (!lines.length) {
    list.replaceChildren(node('p', 'settings-note llm-empty', 'Aucun LLM pour l’instant : ajoutez-en un.'));
    if (llmSearchRow) llmSearchRow.hidden = true;
    if ($('llm-more')) $('llm-more').hidden = true;
    if ($('llm-none')) $('llm-none').hidden = true;
    return;
  }
  // Le modèle choisi en tête, la recherche, puis les autres. (0.6.790) La ligne juste ajoutée est montrée et marquée.
  const lit = lines.find(line => /(^| )is-chosen( |$)/.test(line.className)),
    others = lines.filter(line => line !== lit),
    search = llmSearchRow,
    found = state.llmFound && Date.now() < state.llmFound.until ? state.llmFound.key : '',
    added = found ? lines.find(line => line.dataset?.line === found) : null;
  lit?.classList.add('is-head');
  if (added) {
    added.classList.add('is-found');
    if (others.indexOf(added) >= LLM_SHOWN) state.llmShowAll = true;
    llmSearchField.value = '';
  }
  // (0.6.732) Drawn anew with the focus in it: the focus stays on the control of the same name; (0.6.790) on the round
  // of the same line (a round clicked, its line drawn anew).
  const active = document.activeElement,
    inside = Boolean(active && list.contains?.(active)),
    held = inside ? active.getAttribute?.('aria-label') : null,
    heldLine = inside && !held ? active.closest?.('[data-line]')?.dataset.line : null;
  if (search) search.hidden = !others.length;
  list.replaceChildren(...(lit ? [lit] : []), ...(search && others.length ? [search] : []), ...others);
  state.llmOthers = others;
  filterLLMList();
  if (held) [...list.querySelectorAll('[aria-label]')].find(item => item.getAttribute('aria-label') === held)?.focus();
  else if (heldLine) roundOfLine(heldLine)?.focus({ preventScroll: true });
  // (0.6.790) The line just added takes the focus once, as soon as its round can (greyed while the page works).
  if (added && state.llmFound.focus && !roundOfLine(found)?.disabled) {
    roundOfLine(found)?.focus({ preventScroll: true });
    added.scrollIntoView?.({ block: 'nearest' });
    state.llmFound.focus = false;
  }
}
/** Combien de modèles la liste montre avant « Voir les N autres ». */
const LLM_SHOWN = 8;
/** La recherche et « Voir les N autres » : les lignes sont cachées ou montrées, sans redessiner la liste. */
function filterLLMList() {
  const plain = text => String(text || '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase(),
    sought = plain(llmSearchField?.value).trim(),
    others = state.llmOthers || [];
  let shown = 0;
  others.forEach((line, at) => {
    line.hidden = sought ? !plain(line.textContent).includes(sought) : !state.llmShowAll && at >= LLM_SHOWN;
    if (!line.hidden) shown++;
  });
  const more = $('llm-more'),
    rest = others.length - LLM_SHOWN;
  if (more) {
    more.hidden = Boolean(sought) || rest <= 0;
    more.textContent = state.llmShowAll ? 'Voir moins' : rest > 1 ? `Voir les ${rest} autres` : 'Voir le dernier';
    more.setAttribute('aria-expanded', String(Boolean(state.llmShowAll)));
  }
  if ($('llm-none')) $('llm-none').hidden = !sought || shown > 0;
}
/** The round of the line `key` of « Vos LLM » (`local:<id>`, `chatgpt`, `service:<id>`), when its page shows it. */
const roundOfLine = key =>
  [...($('llm-list').querySelectorAll?.('[data-line]') ?? [])]
    .find(line => line.dataset.line === key)
    ?.querySelector('.llm-pick');
/**
 * (0.6.790) « Un compte » (Ajouter un LLM) names the accounts still to connect (those connected are lines of « Vos
 * LLM » already: the page « Vos comptes » that listed them a second time is gone). All three connected: greyed, with
 * its reason.
 */
function paintAccountWay() {
  const go = $('llm-add-account');
  if (!go || !state.remoteUI?.accounts) return;
  const left = state.remoteUI
    .accounts()
    .filter(account => !account.connected)
    .map(account => account.name);
  $('llm-add-account-names').textContent = left.length ? left.join(', ') : 'Déjà dans vos LLM';
  go.setAttribute('aria-disabled', String(!left.length));
  go.title = left.length ? '' : 'ChatGPT, Claude et OpenRouter sont déjà connectés : ils sont dans « Vos LLM ».';
}
/**
 * (0.6.790) A line of « Vos LLM » shown where an addition ends (a file located, a server added, an account connected):
 * the tab on its list, the page of the list that holds it, the line marked a moment, the focus on its round.
 */
function showLLMLine(key) {
  if ($('settings').dataset.tab !== 'ai') settingsTabs.select('ai');
  if (settingsPages.page('ai')) settingsPages.open('ai', '');
  state.llmFound = { key, until: Date.now() + 1600, focus: true };
  renderLLMList();
  setTimeout(() => {
    if (state.llmFound?.key !== key) return;
    state.llmFound = null;
    for (const line of $('llm-list').querySelectorAll?.('.is-found') ?? []) line.classList.remove('is-found');
  }, 1600);
}
/** A line of « Vos LLM » chosen: the LLM of the chat, kept at once (true once it is the one chosen). */
function chooseLLM(id) {
  if ($('detected-model').value !== id) {
    $('detected-model').value = id;
    chooseDetectedModel();
  }
  void keepSetting('llm');
  return $('detected-model').value === id;
}
function chooseDetectedModel() {
  settingsSearch.refresh();
  updateControls();
  renderLLMList();
}
/** What the page of a LLM shows: its name, its files, its memory and its computing, what can be done there. */
function paintLLMPage() {
  const item = (state.detectedModels || []).find(entry => entry.id === state.llmPageId),
    facts = state.llmFacts?.[llmServerId(item)];
  if ($('llm-page-title')) $('llm-page-title').textContent = item?.name || '';
  const values = llmValues(item);
  try {
    // Its scale of context ends at what this model takes (its facts).
    tokenControls.setValues({ ...values, contextMax: facts?.contextMax });
    computeControls.setValues(values);
    temperatureControl.setValues({ temperature: values.temperature, automatic: facts?.temperature });
    paintAdvanced(values, item);
  } catch {
    // Values the page cannot show (written by hand): those of the configuration.
    tokenControls.setValues(state.config);
    computeControls.setValues(state.config);
    temperatureControl.setValues({ temperature: state.config.temperature, automatic: facts?.temperature });
  }
  // (0.6.657) A model Moodix places itself (Qwen4): « Carte graphique (automatique) », not « tout ».
  const names = computeNames(Boolean(facts?.automatic));
  for (const choice of $('compute-segments')?.children ?? [])
    if (names[choice.dataset.value]) choice.textContent = names[choice.dataset.value];
  $('remove-llm').hidden = !item || item.id === 'current';
  updateControls();
}
/** The page of the LLM `id` opened (its line's icon Réglages). */
function openLLMPage(id) {
  const item = (state.detectedModels || []).find(entry => entry.id === id);
  if (!item) return false;
  // (A field of the page left meanwhile is kept by its own part, before this one shows: nothing to ask.)
  if (state.llmPageId !== id) loadModelDraft(item);
  paintLLMPage();
  $('model-paths').open = true;
  settingsPages?.open?.('ai', 'llm', { focus: true });
  showPathEnds();
  return true;
}
/** The paths of the files at their end in their fields: the name of the file is what is read. */
function showPathEnds() {
  for (const id of ['model-path', 'projector-path']) {
    const field = $(id);
    if (field && typeof field.scrollWidth === 'number') field.scrollLeft = field.scrollWidth;
  }
}
/** Its memory or its computing changed in the page: in hand for that LLM, until it is kept (keepLLMMemory). */
/** « Avancé » de la page d'un LLM : deviner les mots suivants (MTP) et la mémoire de la conversation. */
const ADVANCED = [
  ['llm-mtp', 'mtp'],
  ['llm-kv', 'kvCache'],
];
const advancedValues = () =>
  Object.fromEntries(
    ADVANCED.flatMap(([id, key]) => {
      const chosen = [...($(id)?.children ?? [])].find(one => one.getAttribute('aria-checked') === 'true');
      return chosen ? [[key, chosen.dataset.value]] : [];
    }),
  );
function paintAdvanced(values, item) {
  const id = llmServerId(item),
    // (Sans tête pour deviner, « Toujours » est grisé, avec sa raison.)
    able = Boolean((state.models || []).find(one => one.id === id)?.mtp ?? item?.mtp);
  for (const [group, key] of ADVANCED) {
    const chosen = values?.[key] ?? 'auto';
    for (const one of $(group)?.children ?? []) {
      one.setAttribute('aria-checked', String(one.dataset.value === chosen));
      one.tabIndex = one.dataset.value === chosen ? 0 : -1;
      if (key !== 'mtp' || one.dataset.value !== 'always') continue;
      if (able) one.removeAttribute('aria-disabled');
      else one.setAttribute('aria-disabled', 'true');
      one.title = able
        ? 'Devine à chaque fois. Un défaut connu du moteur peut l’arrêter après une réponse vide.'
        : 'Ce modèle n’a pas de quoi deviner les mots suivants.';
    }
  }
}
for (const [group] of ADVANCED) {
  const pick = one => {
    if (!one || one.getAttribute('aria-disabled') === 'true') return;
    for (const other of $(group).children) {
      other.setAttribute('aria-checked', String(other === one));
      other.tabIndex = other === one ? 0 : -1;
    }
    keepLLMMemory();
  };
  $(group)?.addEventListener?.('click', event => pick(event.target.closest?.('button')));
  $(group)?.addEventListener?.('keydown', event => {
    const by = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key];
    if (!by) return;
    event.preventDefault();
    const all = [...$(group).children].filter(one => one.getAttribute('aria-disabled') !== 'true'),
      next = all[(all.indexOf(event.target) + by + all.length) % all.length];
    next?.focus?.();
    pick(next);
  });
}
function rememberLLMValues() {
  let values;
  try {
    values = { ...tokenControls.values(), ...computeControls.values(), ...advancedValues(), ...temperatureControl.values() };
  } catch (error) {
    // Said once the field is left (a number of layers that is none).
    return error;
  }
  const item = (state.detectedModels || []).find(entry => entry.id === state.llmPageId),
    id = llmServerId(item);
  if (!id) return;
  state.llmDrafts ??= {};
  // (Un changement peut être encore en route : revenir à la valeur d'avant doit alors partir aussi.)
  if (state.llmDrafts[id] || !sameMemory(values, state.llmValues?.[id] ?? memoryOf(state.config)))
    state.llmDrafts[id] = values;
}
/**
 * (0.6.790) « Un fichier .gguf » (Ajouter un LLM): the window of the system at once, on the folder of the LLMs. The
 * file chosen is a LLM of the list as soon as it is chosen (POST /api/models/locate: its projector found beside it,
 * its name from its file), shown in « Vos LLM », its line marked; already there, its line is shown and nothing
 * changes; nothing chosen, nothing happens. What refuses the file is said under the row. Before, the click opened a
 * page « Nouveau LLM » to fill, and the LLM was in the list only after « Enregistrer ».
 *
 * (0.6.824) Nothing is asked (it asked « Abandonner les modifications de ce LLM ? »): what the settings were keeping
 * is kept first (the name of a LLM just left), as before a LLM is taken off the list. The first LLM of this computer
 * becomes the one of the chat (nothing runs yet: nothing starts); with one already there, its round chooses it.
 */
async function addLLM() {
  const held = () => $('add-llm').disabled || state.operation || !$('settings').open;
  if (held() || state.llmLocating) return;
  state.llmLocating = true;
  // What was being kept first: the server takes one change at a time.
  await settingsAutosave.flush().finally(() => (state.llmLocating = false));
  if (held()) return;
  const session = state.settingsSession,
    controller = new AbortController(),
    said = $('llm-add-status'),
    here = () => !controller.signal.aborted && session === state.settingsSession && $('settings').open;
  filePickerController = controller;
  state.operation = true;
  said.hidden = true;
  updateControls();
  let shown = '',
    first = false;
  try {
    const signal = controller.signal,
      chosen = await (await api('files/choose', { kind: 'model', initialPath: '' }, { signal })).json();
    if (!here() || !chosen.path) return;
    const located = await (await api('models/locate', { path: chosen.path })).json();
    state.models = located.models;
    const library = await (await api('models')).json();
    if (!here()) return;
    // What was set for the others and not saved yet stays, and the round chosen.
    const kept = state.llmDrafts,
      round = $('detected-model').value;
    applyModelLibrary(library);
    state.llmDrafts = kept || {};
    if (round && state.detectedModels.some(item => item.id === round)) $('detected-model').value = round;
    // (0.6.824) No LLM was configured: this one is the one of the chat, kept as its round would keep it.
    if (!state.config.modelPath && state.detectedModels.some(item => item.id === located.profile.id)) {
      $('detected-model').value = located.profile.id;
      first = true;
    }
    settingsSearch.refresh();
    shown = 'local:' + located.profile.id;
  } catch (error) {
    if (here()) {
      said.textContent = error.message;
      said.hidden = false;
    }
  } finally {
    if (filePickerController === controller) filePickerController = null;
    state.operation = false;
    updateControls();
    if (shown) showLLMLine(shown);
    if (first) void keepSetting('llm');
    // Greyed while the window of the system was open, the row lost the focus: given back.
    else if (here() && settingsPages.page('ai') === 'ajout') $('add-llm').focus({ preventScroll: true });
  }
}
/** Takes a LLM off the list (`id`: the LLM of the page open, else that line); its files stay. */
async function removeLLM(id = state.llmPageId) {
  if (typeof id !== 'string') id = state.llmPageId;
  if ($('remove-llm').disabled || state.operation || !id || id === 'current') return;
  const item = state.detectedModels.find(item => item.id === id);
  if (!item) return;
  const actif = item.modelPath === state.config.modelPath ? ' Le modèle actif sera arrêté.' : '';
  if (!(await demander(`Retirer « ${item.name} » de la liste ?`, { mots: 'Les fichiers sont conservés.' + actif, oui: 'Retirer' }))) return;
  // (La page a continué sous la question.)
  if (state.operation || !state.detectedModels.some(one => one.id === id)) return;
  // What was being kept first: the server takes one change at a time.
  await settingsAutosave.flush();
  const session = state.settingsSession;
  state.operation = true;
  updateControls();
  try {
    const result = await (await api('models/remove', { id: item.id })).json();
    state.config = result.config;
    state.modelName = result.modelName;
    state.status = result.status;
    state.models = result.models;
    if (session === state.settingsSession && $('settings').open) {
      // The list as the server says it now; what each LLM holds of its own, as it was.
      applyModelLibrary({
        ...result,
        settings: state.llmValues,
        facts: state.llmFacts,
        folders: state.llmFolders,
        active: result.config?.modelPath ? state.llmActiveId : '',
      });
      settingsSearch.refresh();
      settingsPages?.open?.('ai', '', { focus: true });
    }
    contextMeter.schedule();
  } catch (error) {
    notice(error.message);
  } finally {
    state.operation = false;
    await refreshStatus();
  }
}
/** The round of « Vos LLM » is on another LLM than the one config.json runs. */
function llmChoiceChanged() {
  const chosen = (state.detectedModels || []).find(item => item.id === $('detected-model').value);
  return (
    Boolean(chosen) &&
    chosen.id !== 'current' &&
    (chosen.modelPath !== (state.config.modelPath || '') || chosen.projectorPath !== (state.config.projectorPath || ''))
  );
}
/**
 * (0.6.800) The LLMs keep themselves (the part « llm » of the settings): the name and the files edited in the page of
 * a LLM, then the LLM chosen by its round made the one of the chat. Throws what stops it. (0.6.824) A LLM is added by
 * its file alone (addLLM, POST /api/models/locate): the page « Nouveau LLM » that this kept is gone.
 */
async function saveLLM() {
  const session = state.settingsSession,
    draft = modelDraft(),
    edited = modelEditorDirty();
  if (edited && !draft.name.trim()) throw Error('Indiquez un nom.');
  $('llm-error').hidden = true;
  let chosenId = $('detected-model').value,
    profile = null;
  if (edited) {
    const result = await (
      await api('models/add', {
        ...(draft.id ? { id: draft.id } : {}),
        name: draft.name,
        modelPath: draft.modelPath,
        projectorPath: draft.projectorPath,
      })
    ).json();
    profile = result.profile;
    state.models = result.models;
    const before = draft.page,
      beforeId = before ? llmServerId({ id: before }) : '';
    // Its own memory follows it under its new id (its files changed).
    state.llmDrafts ??= {};
    if (beforeId && beforeId !== profile.id && state.llmDrafts[beforeId]) {
      state.llmDrafts[profile.id] = state.llmDrafts[beforeId];
      delete state.llmDrafts[beforeId];
    }
    // What it was kept at too: the page showed the default values after its vision file was added.
    if (beforeId && beforeId !== profile.id && state.llmValues?.[beforeId])
      state.llmValues[profile.id] = state.llmValues[beforeId];
    if (before && before === chosenId) chosenId = profile.id;
    if (session === state.settingsSession && $('settings').open) {
      state.detectedModels = [
        profile,
        ...state.detectedModels.filter(item => item.id !== before && item.id !== profile.id),
      ];
      const select = $('detected-model');
      select.replaceChildren();
      for (const item of state.detectedModels) {
        const option = node('option', '', item.name);
        option.value = item.id;
        select.append(option);
      }
      select.value = chosenId;
      // Its page (unless another one was opened meanwhile) holds what is kept now; what was typed in it since
      // stays in hand.
      const now = modelDraft();
      if (now.id === draft.id && now.page === draft.page) {
        loadModelDraft(profile);
        for (const [id, key] of [
          ['llm-name', 'name'],
          ['model-path', 'modelPath'],
          ['projector-path', 'projectorPath'],
        ])
          if (now[key] !== draft[key]) $(id).value = now[key];
      }
    }
  }
  const chosen = (state.detectedModels || []).find(item => item.id === chosenId),
    differs =
      chosen &&
      (chosen.modelPath !== (state.config.modelPath || '') ||
        chosen.projectorPath !== (state.config.projectorPath || ''));
  if (chosen && chosen.id !== 'current' && differs) {
    // The model may stop and start again: the settings wait for it.
    state.operation = true;
    updateControls();
    try {
      // A LLM found in a folder is saved first, as its round chose it.
      if (!state.models.some(item => item.id === chosen.id))
        state.models = (
          await (
            await api('models/add', {
              name: chosen.name,
              modelPath: chosen.modelPath,
              projectorPath: chosen.projectorPath,
            })
          ).json()
        ).models;
      const selected = await (await api('models/select', { id: chosen.id })).json();
      state.config = selected.config;
      state.modelName = selected.modelName;
      state.status = selected.status;
      state.llmActiveId = chosen.id;
      if (selected.warning || selected.status?.state === 'error')
        throw Error(selected.warning || selected.status.error || 'Le modèle n’a pas démarré.');
    } finally {
      state.operation = false;
      await refreshStatus();
    }
  } else if (profile && chosen?.id === profile.id) state.modelName = profile.name;
  if (session === state.settingsSession && $('settings').open) {
    $('models-status').hidden = true;
    renderLLMList();
    // The page of a LLM just renamed: its name in its title.
    if (profile) paintLLMPage();
    settingsSearch.refresh();
  }
  contextMeter.schedule();
  // Its memory in hand, which followed it under its new id, kept under it now.
  if (Object.keys(state.llmDrafts || {}).length) void settingsAutosave.schedule('llm-memory');
}
/** A LLM refused: the round back on the one config.json runs, the page of a LLM as its name and files are kept. */
function showKeptLLM() {
  const kept = (state.detectedModels || []).find(
    item =>
      item.modelPath === (state.config.modelPath || '') && item.projectorPath === (state.config.projectorPath || ''),
  );
  // (None runs: no round.)
  $('detected-model').value = kept ? kept.id : '';
  const item = (state.detectedModels || []).find(entry => entry.id === state.llmPageId);
  if (item) loadModelDraft(item);
  if (!$('settings').open) return;
  if (settingsPages?.page?.('ai') === 'llm') {
    paintLLMPage();
    showPathEnds();
  } else updateControls();
  renderLLMList();
}
/**
 * (0.6.800) The memory and the computing set in the page of a LLM, kept (the part « llm-memory »): a slider let go, a
 * choice of « Où il tourne », a number of layers once its field is left. One that is no number is said, and the page
 * shows what is kept again.
 */
function keepLLMMemory() {
  const invalid = rememberLLMValues();
  if (!invalid) return void keepSetting('llm-memory');
  paintLLMPage();
  settingsRefused(invalid);
}
async function saveLLMMemory() {
  const llms = { ...(state.llmDrafts || {}) };
  // Those of the LLM in use go to its engine as well (the server puts them in config.json).
  await keepSettings({ llms });
  state.llmValues = { ...(state.llmValues || {}), ...llms };
  // What changed again while it was being kept stays in hand.
  for (const id of Object.keys(llms)) if (sameMemory(state.llmDrafts?.[id], llms[id])) delete state.llmDrafts[id];
}
/** The memory refused: what each LLM keeps, on its page again. */
function showKeptLLMMemory() {
  state.llmDrafts = {};
  if ($('settings').open && settingsPages?.page?.('ai') === 'llm') paintLLMPage();
}
/**
 * (0.6.800) One part of what POST /api/settings keeps (`config`, `instructions`, `generation`, `llms`): the server
 * leaves the rest as it is. What it keeps now is what the page holds.
 */
async function keepSettings(part) {
  const saved = await (await api('settings', part)).json();
  state.config = saved.config;
  state.generation = saved.generation;
  if (typeof saved.instructions === 'string') state.globalInstructions = saved.instructions;
  state.modelName = activeModel()?.name || state.modelName || '';
  contextMeter.schedule();
  return saved;
}
/** The part `name` of the settings kept now (settings-autosave.mjs). Before they are read, nothing is in hand. */
function keepSetting(name) {
  return state.settingsReady ? settingsAutosave.schedule(name) : Promise.resolve(false);
}
/**
 * A setting refused (out of its bounds, a path that is none, the server busy): said in the notice of the settings,
 * which lie over the one of the page; in the one of the page once they are closed. Its part is back to what is kept.
 */
function settingsRefused(error) {
  const message = error?.message || String(error);
  if (!$('settings').open) return void notice(message);
  $('config-error').textContent = message;
  $('config-error').hidden = false;
  $('config-error').scrollIntoView?.({ block: 'nearest' });
}
/** The same for a LLM, in its page when it is the one shown. */
function llmRefused(error) {
  if (!$('settings').open || settingsPages?.page?.('ai') !== 'llm' || $('settings').dataset.tab !== 'ai')
    return settingsRefused(error);
  $('llm-error').textContent = error?.message || String(error);
  $('llm-error').hidden = false;
}
/** The field in hand, kept: no `change` comes from a field that goes with its window. */
function keepFieldInHand() {
  const name = settingsFields.focused();
  if (name === 'llm-memory') keepLLMMemory();
  else if (name) void keepSetting(name);
}
/** What the settings hold in hand, kept, then what waited to be: before a restart, an update, Moodix closed. */
function settingsKept() {
  if ($('settings').open) keepFieldInHand();
  return settingsAutosave.flush();
}
/**
 * (0.6.800) The settings closed (Échap, a click beside them, a conversation opened from them): at once, nothing
 * asked, the field in hand kept. `after` runs once they are closed. (0.6.826) The window of a model saves what it
 * holds first, and says once what it cannot keep (native-workflow-ui.mjs, requestBack): no question there either.
 */
function requestSettingsClose(after) {
  if (workflowsUI.isEditing?.()) return workflowsUI.requestBack(() => settingsGuard.requestClose(after));
  return settingsGuard.requestClose(after);
}

/**
 * The bin of the history, in Paramètres › Application (0.6.103): what was deleted these 30 days, by the
 * user or by the application, with why in a few words; « Restaurer » gives it back, « Supprimer
 * définitivement » erases it now. After 30 days it goes by itself (at the launch, and every six hours, 0.6.871). Erased,
 * it leaves nothing: its media with it. (0.6.871) The takes deleted alone are in it too,
 * under their number and the name of their conversation. (Léo, 12/12: « Il n'y a pas de
 * confirmation, ça supprime et basta. ») One click: its line goes at once, nothing asked.
 */
const TRASH_REASONS = {
  user: 'Supprimée par vous',
  'user-all': 'Avec tout l’historique',
  'studio-empty': 'Création du Studio sans résultat',
  'recovery-empty': 'Création sans résultat, retrouvée après un rechargement',
  prune: 'Jamais enregistrée',
};
/** Sous le nom d'une ligne de la Corbeille : d'où elle vient, ou qui l'a supprimée. */
const binnedWhy = item =>
  item.kind === 'take'
    ? item.from
      ? `De « ${item.from} »`
      : 'Prise supprimée'
    : item.kind === 'reel'
      ? 'Bobine supprimée par vous'
      : (TRASH_REASONS[item.reason] ?? 'Supprimée');
/** (0.6.871) The name of a take of the bin: « Prise 65 », « Prises 65, 66 », its model when it has no number. */
const binnedTakeName = item =>
  item.takes?.length ? (item.takes.length > 1 ? 'Prises ' : 'Prise ') + item.takes.join(', ') : item.workflowName || 'Prise';
async function refreshTrash() {
  const list = $('history-trash-list');
  if (!list) return;
  let items;
  try {
    const answer = await (await api('history/trash')).json();
    // (0.6.871) The takes deleted alone beside the conversations, the most recently deleted first.
    items = [
      ...(answer.conversations ?? []),
      ...(answer.takes ?? []).map(item => ({ ...item, kind: 'take', title: binnedTakeName(item) })),
      // (22/12) Les bobines aussi : supprimées, elles ne revenaient de nulle part.
      ...(answer.montages ?? []).map(item => ({ ...item, kind: 'reel', title: item.name })),
    ].sort((a, b) => String(b.deletedAt).localeCompare(String(a.deletedAt)));
  } catch {
    return;
  }
  list.replaceChildren(
    ...items.map(item => {
      const row = node('li', 'history-trash-item'),
        what = node('span', 'history-trash-what'),
        back = node('button', 'bouton creux history-trash-restore', 'Restaurer'),
        erase = node('button', 'bouton doux history-trash-erase', 'Supprimer définitivement');
      if (item.kind) row.dataset.kind = item.kind;
      what.append(
        node('span', 'history-trash-title', item.title || 'Sans titre'),
        node('span', 'history-trash-why', `${binnedWhy(item)} · ${shortDate(item.deletedAt)}`),
      );
      back.type = 'button';
      erase.type = 'button';
      back.onclick = () => void restoreFromTrash(item);
      erase.onclick = () => void eraseFromTrash(item, row);
      row.append(what, back, erase);
      return row;
    }),
  );
  $('history-trash-empty').hidden = items.length > 0;
  // (0.6.661) On its line of Application, how many wait there. (0.6.871) Each kind counted apart.
  const said = [
    [undefined, 'conversation'],
    ['take', 'prise'],
    ['reel', 'bobine'],
  ].flatMap(([kind, word]) => {
    const count = items.filter(item => item.kind === kind).length;
    return count ? `${count} ${word}${count > 1 ? 's' : ''}` : [];
  });
  $('history-trash-count').textContent = items.length ? `${said.join(', ')} · vidées après 30 jours` : 'Vide';
}
async function restoreFromTrash(item) {
  try {
    if (item.kind === 'take') {
      await api('takes/restore', { conversationId: item.conversationId, id: item.id });
      $('live-status').textContent = `${item.title} restaurée.`;
      if (state.view === 'library') void libraryUI.refresh();
    } else if (item.kind === 'reel') {
      await api('montages/restore', { project: item.project, id: item.id });
      $('live-status').textContent = `« ${item.title} » restaurée.`;
      if (state.view === 'library') void libraryUI.refresh();
    } else {
      await api('history/restore', { id: item.id });
      $('live-status').textContent = `« ${item.title || 'Sans titre'} » restaurée.`;
      await refreshHistory().catch(error => notice(error.message));
    }
  } catch (error) {
    notice(error.message);
  }
  await refreshTrash();
}
/** `row`: its line, gone at once; a refusal of the server brings it back (refreshTrash) and is said. */
async function eraseFromTrash(item, row = null) {
  row?.remove?.();
  try {
    if (item.kind === 'take') {
      await api('takes/erase', { conversationId: item.conversationId, id: item.id, confirm: true });
      $('live-status').textContent = `${item.title} effacée définitivement.`;
    } else if (item.kind === 'reel') {
      await api('montages/erase', { project: item.project, id: item.id, confirm: true });
      $('live-status').textContent = `« ${item.title} » effacée définitivement.`;
    } else {
      await api('history/erase', { id: item.id, confirm: true });
      $('live-status').textContent = `« ${item.title || 'Sans titre'} » effacée définitivement.`;
    }
  } catch (error) {
    notice(error.message);
  }
  await refreshTrash();
}

function openSettings() {
  if ($('settings').open) return;
  filePickerController?.abort();
  workflowsUI.cancelSettings();
  const session = (state.settingsSession = (state.settingsSession || 0) + 1);
  state.settingsLoading = true;
  state.settingsReady = false;
  state.environmentAsked = false;
  $('config-error').hidden = true;
  settingsSearch.reset();
  if (mediaDialog.open) assetsUI.closeWindow();
  coquille.montrer();
  $('settings').scrollTop = 0;
  $('settings-body').scrollTop = 0;
  settingsTabs.opened();
  updateControls();
  // (0.6.650) The amount of the month at the right of « Cloud », and the update of Moodix at the bottom left: looked
  // for at the launch, and again here when the last look is ten minutes old.
  void showCloudAmount();
  state.miseAJour.ouverts();
  // (0.6.662) A llama.cpp more recent: a dot at the right of Application, its button on the line of the engines.
  void checkLlamaNews();
  // The bin of the history, read each time (0.6.103).
  void refreshTrash();
  // (0.6.452) The dictation: its model, a download under way, its settings.
  // (0.6.800) What the settings were still keeping when they closed is kept first: read before, they would show
  // what it was about to replace.
  const kept = settingsAutosave.flush();
  void kept.then(() => dictationUI.load());
  // (0.6.660) Ajouter un LLM: the LLM advised for this card, or none.
  void state.llmAdd?.load();
  Promise.all([
    kept.then(() => api('bootstrap')).then(response => response.json()),
    kept.then(() => workflowsUI.refresh()),
    kept.then(() => api('models')).then(response => response.json()),
    // The APIs and the ChatGPT account: a failure leaves the rest of the settings.
    state.remoteUI?.load().catch(() => null),
  ])
    .then(([initial, , library]) => {
      if (session !== state.settingsSession || !$('settings').open) return;
      state.config = initial.config;
      state.modelName = initial.modelName || '';
      state.globalInstructions = initial.instructions || '';
      $('global-instructions').value = state.globalInstructions;
      applyModelLibrary(library);
      if (initial.preferences && !state.savingPreferences) {
        const historyChanged = state.saveHistory !== initial.preferences.saveHistory;
        state.saveHistory = initial.preferences.saveHistory;
        if (historyChanged) void refreshHistory().catch(error => notice(error.message));
        // Read after what was still being kept (kept, above): what the server holds now.
        graphicsUI.load(initial.preferences.gpus);
      }
      $('engine-path').value = state.config.enginePath || '';
      tokenControls.setValues(state.config);
      computeControls.setValues(state.config);
      // What the fields of the generation hold now is what is kept (the part « generation » compares to it).
      state.generationKept = JSON.stringify(workflowsUI.values());
      state.settingsReady = true;
      state.paintGraphicsCards?.();
      settingsSearch.refresh();
    })
    .catch(error => {
      if (session !== state.settingsSession || !$('settings').open) return;
      $('config-error').textContent = error.message;
      $('config-error').hidden = false;
    })
    .finally(() => {
      if (session === state.settingsSession) {
        state.settingsLoading = false;
        updateControls();
      }
    });
}

/** Ce que la bobine n'a pas encore gardé l'est avant que Moodix s'arrête : refusé, il reste ouvert et le dit. */
async function bobineGardee() {
  if ((await state.studio?.bobine?.().garder?.()) === false)
    throw Error('La bobine n’a pas été enregistrée. L’application reste ouverte.');
}
async function shutdownApplication({ confirmed = false } = {}) {
  const retenu = () => state.closingApp || (!confirmed && $('shutdown-app').disabled);
  if (retenu() || (await state.programmes?.laisserPartir()) === false || retenu()) return;
  // (0.6.800) The settings save themselves: what they hold in hand is kept before the server stops.
  const kept = settingsKept();
  const controls = [...document.querySelectorAll('button,input,textarea,select')].map(control => [
    control,
    control.disabled,
  ]);
  state.closingApp = true;
  updateControls();
  try {
    await kept;
    await bobineGardee();
    if (!(await persistConversation()))
      throw Error('La conversation n’a pas été sauvegardée. L’application reste ouverte.');
    await historyWrite;
    await api('shutdown', {});
    state.connected = false;
    $('settings').close();
    // (0.6.592) Dans la fenêtre de Moodix, elle se ferme aussi (desktop/src/main.rs, WATCH et CLOSED).
    if (typeof globalThis.moodixFermer === 'function') globalThis.moodixFermer();
    else notice('Application arrêtée. Vous pouvez fermer cet onglet.');
  } catch (error) {
    state.closingApp = false;
    for (const [control, disabled] of controls) control.disabled = disabled;
    // (Les Paramètres, d'où l'on ferme, couvrent l'avis de la page.)
    settingsRefused(error);
  } finally {
    updateControls();
  }
}

/**
 * « Redémarrer » (Settings, beside « Fermer l'application »): the application starts again by
 * itself, its server and its model, from the files of its folder. The open conversation, its draft
 * and its images are kept for the page to take back, as after an update; the page loads again
 * from the new instance once it answers.
 */
async function restartApplication({ confirmed = false } = {}) {
  const retenu = () => state.closingApp || (!confirmed && $('restart-app').disabled);
  if (retenu() || (await state.programmes?.laisserPartir({ redemarrer: true })) === false || retenu()) return;
  // (0.6.800) The settings save themselves: what they hold in hand is kept before the server restarts.
  const kept = settingsKept();
  const token = state.token;
  state.closingApp = true;
  updateControls();
  try {
    await kept;
    await bobineGardee();
    if (!(await persistConversation()))
      throw Error('La conversation n’a pas été sauvegardée. L’application reste ouverte.');
    await historyWrite;
    $('settings').close();
    // (22/12) La barre en bas à gauche le dit, comme pour une mise à jour.
    state.miseAJour.redemarre(true);
    await api('relaunch', {
      always: true,
      session: compactSession(sessionOfPage()),
    });
    const deadline = Date.now() + 120000;
    // Whether the instance that was to leave is the one that answers still.
    let same = false;
    while (Date.now() < deadline) {
      await new Promise(resolve => setTimeout(resolve, 750));
      try {
        const next = await (
          await fetch('/api/bootstrap?brief=1', { cache: 'no-store', signal: AbortSignal.timeout(2000) })
        ).json();
        if (next?.token && next.token !== token) {
          // Ce qui a été écrit pendant ce temps.
          await rendreLaSession(next.token, compactSession(sessionOfPage()), true).catch(() => {});
          return rechargerApres();
        }
        same = next?.token === token;
      } catch {
        // Between the two instances: nothing answers for a moment.
        same = false;
      }
    }
    // (0.6.357) It never left: the copy it kept for the page that was to come back is given up. Left there, the
    // next loading of the page took back an older conversation and its draft, « Application redémarrée.
    // Conversation restaurée. », for a restart that never was.
    if (same) await api('updates/session/clear', {}).catch(() => {});
    throw Error('Moodix n’a pas redémarré. Fermez-le, puis rouvrez-le.');
  } catch (error) {
    state.closingApp = false;
    state.miseAJour.redemarre(false);
    settingsRefused(error);
  } finally {
    updateControls();
  }
}

/** « Arrêter » of « Vos LLM » and of the page of a LLM : it leaves the card, the next message starts it again. */
async function stopEngine() {
  if (state.operation) return;
  state.operation = true;
  updateControls();
  try {
    state.status = await (await api('stop', {})).json();
    $('config-error').hidden = true;
    notice('');
  } catch (error) {
    notice(error.message);
  } finally {
    state.operation = false;
    await refreshStatus();
  }
}

function renderAttachments() {
  $('attachments').replaceChildren();
  state.images.forEach((image, index) => {
    const box = node('div', 'attachment');
    const preview = node('img');
    preview.src = image.url || image.view;
    preview.alt = image.name;
    const remove = node('button');
    remove.type = 'button';
    remove.setAttribute('aria-label', `Retirer ${image.name}`);
    remove.append(icon('close'));
    // The reference stays in the project: only this message no longer names it.
    remove.onclick = () => {
      state.images.splice(index, 1);
      if (image.ref) unwriteReference(image.ref);
      renderAttachments();
      updateControls();
    };
    box.append(vignette(preview, { ref: image.ref, nom: image.name, original: image.view || image.url }));
    if (image.ref) box.append(node('span', 'attachment-badge', image.ref));
    box.append(remove);
    $('attachments').append(box);
  });
  state.videos.forEach((video, index) => {
    const box = node('div', 'attachment is-video'),
      resource = assetsUI.resource(video.id);
    box.title = `${video.label} · ${video.name}`;
    if (resource?.previewUrl) {
      const preview = node('img');
      preview.src = resource.previewUrl;
      preview.alt = video.name;
      box.append(preview);
    }
    box.append(node('span', 'attachment-badge', '▶ ' + video.label));
    const remove = node('button');
    remove.type = 'button';
    remove.setAttribute('aria-label', `Retirer ${video.name}`);
    remove.append(icon('close'));
    // The video stays in the project: only this message no longer names it.
    remove.onclick = () => {
      state.videos.splice(index, 1);
      unwriteReference(video.label);
      renderAttachments();
      updateControls();
    };
    box.append(remove);
    $('attachments').append(box);
  });
}

/** « #ref3 » written in the message where the cursor is, or from `start` (the « #re » being typed). */
function writeReference(label, start) {
  const box = $('prompt'),
    written = withReference(box.value, label, start ?? box.selectionStart ?? box.value.length, box.selectionEnd ?? undefined);
  taper(box, written.text, written.caret);
  // Écrit comme au clavier, il rouvrait la liste des références sous le « #ref » qu'elle vient d'écrire.
  referencePicker.close();
  updateControls();
}
/** « #ref3 » taken out of the message with its attachment. */
function unwriteReference(label) {
  const box = $('prompt');
  taper(box, withoutReference(box.value, label));
  updateControls();
}

/**
 * Images and videos dropped, pasted or chosen in the message box: each is kept as a reference of
 * the project, and « #ref3 » is written in the message. A video is named so; an image is shown to
 * the model in the message as well, when it can see (its projector of vision).
 */
function addFiles(files) {
  // Un ajout à la fois, chacun à son tour : une capture collée pendant « Préparation des images… » se perdait sans un mot.
  return (state.ajout = (state.ajout ?? Promise.resolve()).then(() => joindre(files)).catch(error => notice(error.message)));
}
async function joindre(files) {
  if (!files.length) return;
  // Retenu, il le dit, comme le bouton « + » : déposé ou collé, le fichier disparaissait sans un mot.
  if (busyHere() && !state.studio?.proposing?.()) return notice('Joindre attend la fin de la réponse.');
  if (state.projectWorking || state.preparing || state.loadingHistory)
    return notice('Moodix finit autre chose : joignez ce fichier dans un instant.');
  // (0.6.551) Joined while a proposal of Moodix waits in the Studio: it is for the message that answers it.
  if (files.filter(file => !isVideo(file)).length + state.images.length > 64)
    return notice('Vous pouvez joindre 64 images au maximum par message.');
  state.preparing = true;
  updateControls();
  const project = state.projectId || 'inbox',
    images = [];
  // Effacé avant : ce qu'un fichier refusé dit reste à l'écran (effacé après, il disparaissait sans avoir été lu).
  notice('');
  try {
    for (const file of files) {
      const [reference] = await assetsUI.importFiles([file], { project });
      if (!reference) continue;
      // Already joined to this message (the same file again, the same reference): nothing more.
      if (
        state.images.some(image => image.resource === reference.id) ||
        state.videos.some(video => video.id === reference.id) ||
        images.some(item => item.reference.id === reference.id)
      )
        continue;
      writeReference(reference.label);
      if (isVideo(file)) state.videos.push({ id: reference.id, label: reference.label, name: reference.name });
      else images.push({ file, reference });
    }
    if (images.length && seesImages()) {
      const before = state.images.filter(image => !image.file);
      // (0.6.292) The images the history already keeps (a message taken back by « Modifier », a conversation
      // opened again) stay as they are, their file with them. Prepared again with the others, one whose copy was
      // not made yet refused the whole lot (« Utilisez une image locale… », the new image left out though its
      // « #ref » was written), and one that had its copy lost its original for it (`file`, `view`). Their copy is
      // made again when the message leaves, for the number of images it has then (fillCopies).
      const made = await prepareImages([...before, ...images.map(item => item.file)], {
          among: state.images.length + images.length,
        }),
        nommee = (next, ref, resource) => (ref ? { ...next, ref, resource } : next),
        refaites = new Map(before.map((image, i) => [image, nommee(made[i], image.ref, image.resource)])),
        kept = ({ url, ...image }) => image;
      // Les images jointes telles qu'elles sont maintenant : une retirée pendant la préparation ne revient pas, et n'en
      // laisse aucune prendre son nom (l'image retirée partait, l'ajoutée se perdait).
      state.images = [
        ...state.images.map(image => (image.file ? kept(image) : (refaites.get(image) ?? image))),
        ...images.map((item, i) => nommee(made[before.length + i], item.reference.label, item.reference.id)),
      ];
    }
  } catch (error) {
    notice(error.message || 'Ce fichier ne peut pas être lu.');
  } finally {
    state.preparing = false;
    renderAttachments();
    updateControls();
  }
}

function scrollToBottom() {
  if (state.stickToBottom) pinChat($('chat-area'));
}
/**
 * The chat on its last line, at once. The area scrolls smoothly (chat/fil.css) for the reader; done
 * so here, it stopped above an answer that grew meanwhile, and its steps read as the reader
 * scrolling up (onscroll), which then left the chat above its end.
 */
function pinChat(area) {
  if (area.scrollTo) area.scrollTo({ top: area.scrollHeight, behavior: 'instant' });
  else area.scrollTop = area.scrollHeight;
}

/** `vivante` : le modèle écrit encore (une formule pas finie n'y montre pas son code). */
function renderText(target, text, { vivante = false } = {}) {
  target.classList.add('markdown');
  poserLeTexte(target, text, {
    vivante,
    // « #ref3 » marked: its picture under the pointer.
    marquer: block => markReferences(block, node),
    quandTard: () => state.filLeger?.remesurer(target.closest('.message')),
  });
}

/** A clip joined to a message, in the player of a take; null when its reference is not there. */
function messageClip(video) {
  const resource = assetsUI.resource(video.id);
  if (!resource?.originalUrl) return null;
  // Played by the player of a take (take-player.mjs, 0.6.97), never the browser's.
  const box = node('div', 'message-video'),
    player = node('video');
  player.preload = 'none';
  player.playsInline = true;
  player.src = resource.originalUrl;
  if (resource.previewUrl) player.poster = resource.previewUrl;
  player.setAttribute('aria-label', `${video.label} · ${video.name}`);
  box.append(player, clipPlayer({ node, video: player, label: 'Lecteur · ' + video.label, what: 'la vidéo', length: resource.duration }).element);
  return box;
}

/** (21/12) `host` : où il va (la page de sa conversation, montrée ou mise de côté), par défaut celle montrée. */
function userMessage(text, images, videos = [], host = null) {
  const article = node('article', 'message user');
  article.setAttribute('aria-label', 'Votre message');
  if (videos.length) {
    const previews = node('div', 'message-videos');
    for (const video of videos) {
      const clip = messageClip(video);
      if (clip) {
        previews.append(clip);
        continue;
      }
      const missing = node('span', 'message-video-missing', `▶ ${video.label} · ${video.name}`);
      previews.append(missing);
      // (23/12) A conversation opened as the page starts, its references not read yet: its clip comes once they are.
      void assetsUI.read.then(() => {
        const late = messageClip(video);
        if (late) missing.replaceWith(late);
      });
    }
    article.append(previews);
  }
  if (images.length) {
    const previews = node('div', 'message-images');
    for (const image of images) {
      const img = node('img');
      // The stored original when there is one; the model's copy is not what the user attached.
      img.src = image.view || image.url;
      img.alt = image.name;
      img.decoding = 'async';
      // Each under its label, « #ref5 »: a file joined to a message is a reference of the project, and this is the
      // number the message and the box write (21/12; its place in the message said another's). Not kept: none said.
      const figure = node('figure', 'message-ref');
      figure.append(vignette(img, { ref: image.ref, nom: image.name }));
      if (image.ref) figure.append(node('figcaption', '', image.ref));
      previews.append(figure);
    }
    article.append(previews);
  }
  // (0.6.602) « [Prise 183] » as its chip, a dictation of the atelier said by its head (conversation-corner.mjs).
  if (text) {
    const body = markReferences(node('div', 'message-body', text), node);
    const marked = state.corner?.mark(body) ?? body,
      // (0.6.712, planche ConvPastille) « DICTÉE · 0:42 » above the bubble, at its right, not in it.
      said = marked.querySelector?.(':scope > .message-dictated');
    if (said) article.append(said);
    article.append(marked);
  }
  (host ?? $('messages')).append(article);
  return article;
}

/**
 * Under the last exchange: « Modifier » on what the user sent. Under each reply of Moodix (20/12, Léo: two buttons of
 * one icon each, under the answer): copy its words, and on the last one « Régénérer ». Drawn again whenever the
 * conversation shown changes; under the pointer or the keyboard, as before.
 */
function turnActions() {
  for (const row of document.querySelectorAll('#messages .message-actions')) row.remove();
  // Not while a reply is being written, nor for a message the application wrote itself; nor while a
  // take of it is followed again after a reload (0.6.82): its message is not over.
  // (21/12) La réponse d'une autre conversation ne les retire pas (busyHere).
  const libre = !busyHere() && !(state.work?.kind === 'follow' && shownHere(state.work.conversationId));
  if (!libre || lastExchange(state.messages) < 0) return void state.remises?.suivre({ libre });
  const geste = (icone, nom, action) => {
      const bouton = boutonIcone({ icone, nom, taille: 'petite', action });
      bouton.dataset.geste = icone;
      return bouton;
    },
    gestes = (...boutons) => noeud('div', { classe: 'message-actions' }, ...boutons);
  const sent = [...document.querySelectorAll('#messages .message.user')].at(-1),
    // The last message (0.6.99: the line said under the thread of takes no longer in it is none).
    reply = [...document.querySelectorAll('#messages > .message')].at(-1);
  sent?.append(gestes(geste('ecrit', 'Modifier ce message : sa réponse est retirée', () => takeBack(false))));
  for (const answer of document.querySelectorAll('#messages > .message.assistant')) {
    const row = gestes(),
      words = replyWords(answer);
    if (words) {
      const copie = geste('copie', 'Copier la réponse', () => void copyReply(copie, words));
      row.append(copie);
    }
    // Not under a reply whose takes are made and only the words of Moodix are to come (0.6.99: the chat
    // model not back after a creation): « Régénérer » would only make them again.
    if (answer === reply && reply.dataset?.regenerate !== 'no')
      row.append(geste('refaire', 'Régénérer la réponse', () => takeBack(true)));
    if (row.children.length) answer.append(row);
  }
  // Remettre les fichiers comme avant chacune (chat/remettre.mjs).
  state.remises?.suivre({ libre });
}
/** The words of a reply of Moodix, every step of it, as they are read (copy.mjs). */
function replyWords(article) {
  return [...article.querySelectorAll(':scope > .message-body')]
    .map(body => quoteText(body).trim())
    .filter(Boolean)
    .join('\n\n');
}
/** « Copier la réponse » : its words copied; « Copié » a moment in its bubble, its sign a check. */
async function copyReply(control, words) {
  try {
    await navigator.clipboard.writeText(words);
  } catch {
    notice('Copie indisponible. Sélectionnez le texte pour le copier manuellement.');
    return;
  }
  $('live-status').textContent = 'Réponse copiée.';
  const montrer = (dessin, dit) => {
    control.replaceChildren(icone(dessin, 'petite'));
    control.dataset.tip = dit;
    helpTips.refresh(control);
  };
  montrer('coche', 'Copié');
  setTimeout(() => montrer('copie', 'Copier la réponse'), 1600);
}
/**
 * Repart du dernier message de l'utilisateur : renvoyé tel quel (« Régénérer »), ou repris dans la saisie (« Modifier »). Ce que la
 * conversation en garde, le serveur seul le décide et l'enregistre (moodix-boucle, conduite/repartir.rs) : ici, ce qui retient le
 * geste, ce qu'il faut demander d'abord, et ce qui se montre.
 */
async function takeBack(resend) {
  const talkId = state.conversationId,
    index = lastExchange(state.messages);
  /** Ce qui retient le geste ; '' : rien. */
  const retenu = () => {
    // (21/12) Pas pour la réponse d'une autre conversation (busyHere) : celle-ci envoie son message à côté.
    // Renvoyé, il part tout de suite : ce qui retiendrait « Envoyer » le retient aussi, et sa réponse reste.
    if (busyHere() || state.preparing || state.loadingHistory || state.status.toolJob || (resend && state.sendHeld) || !shownHere(talkId) || lastExchange(state.messages) !== index)
      return 'Attendez la fin de la réponse ou de la génération en cours.';
    // (0.6.455) Nor while the dictation listens or writes in the box: its words went after the message taken back, and
    // « Régénérer » could let the conversation set aside go for a message that did not leave.
    if (state.dictation?.busy('chat')) return DICTATING;
    return resend && ($('prompt').value.trim() || state.images.length || state.videos.length) ? 'Envoyez ou effacez d’abord le message en cours d’écriture.' : '';
  };
  if (index < 0) return;
  if (retenu()) return notice(retenu());
  const manque = resend && beforeSending(state.config, state.status);
  if (manque) return ceQuiManque(manque);
  // The takes of the exchange that leaves, asked first (0.6.99): « Régénérer » after « Le moteur n’est
  // pas prêt » took the ten images of a series out of their conversation without a word (they stayed in
  // the Pellicule and in `output`). « Non »: nothing changes.
  const partent = leavingQuestion(state.messages.slice(index + 1));
  if (partent) {
    if (!(await demander('Continuer ?', { mots: partent }))) return;
    // (La page a continué sous la question.)
    if (retenu()) return notice(retenu());
  }
  // « Régénérer » begins a work (0.6.90): asked once nothing here stops it, before its last exchange leaves the page.
  if (resend && !(await mayBeginBeside())) return;
  // Ses fichiers changés, et ce qui les remettrait, partiraient avec elle (chat/remettre.mjs) : demandé en dernier, plus rien d'autre
  // ne retient le geste quand ils redeviennent comme avant.
  if (state.remises && !(await state.remises.avantDePartir({ depuis: index, geste: resend ? 'refaire' : 'ecrit' }))) return;
  // Ce qui n'est encore que dans cette page va d'abord au serveur : il repart de ce qu'il garde.
  if (!retenu() && state.historyDirty && !(await persistConversation())) return;
  if (retenu()) return notice(retenu());
  const message = state.messages[index];
  if (resend) return void sendMessage({ preventDefault() {}, refaire: message });
  state.preparing = true;
  updateControls();
  let conversation, refus;
  try {
    ({ conversation } = await (
      await api('tours/modifier', {
        conversationId: talkId,
        message: withoutCopies([message])[0],
        ...(state.saveHistory ? {} : { messages: withoutCopies(state.messages) }),
        ...(Number.isInteger(state.revisions?.get(talkId)) ? { revision: state.revisions.get(talkId) } : {}),
      })
    ).json());
  } catch (error) {
    refus = error;
  } finally {
    state.preparing = false;
    updateControls();
  }
  if (refus) {
    notice(refus.message);
    return refus.stale ? readAgain(talkId) : undefined;
  }
  repartie(talkId, conversation);
  noterGardee(talkId, holderOf(talkId).archiveSnapshot, holderOf(talkId).conversationInstructions, holderOf(talkId).projectId);
  state.demandes.debloquer(talkId);
  remettreDansLaSaisie(talkId, savedUser(message));
  redessiner(talkId);
  contextMeter.schedule();
  if (shownHere(talkId)) $('prompt').focus();
}
/** La conversation telle que le serveur la garde quand on repart de son dernier message : il n'est pas dans le fil, il part ou il attend dans la saisie. */
function repartie(talkId, { messages, revision }) {
  const talk = holderOf(talkId);
  if (Number.isInteger(revision)) (state.revisions ??= new Map()).set(talkId, revision);
  talk.messages = messages.slice(0, -1);
  talk.archiveSnapshot = { messages, incomplete: true };
}
/** Ce qui manque pour qu'un message parte (model-ready.mjs), dit là où il se règle. */
function ceQuiManque({ said, tab }) {
  notice(said);
  openSettings();
  settingsTabs.select(tab);
}
/** Le dossier où Moodix travaille : ses fichiers se nomment depuis lui. */
const dossierDuProjet = () => state.agent?.workspace?.path ?? state.agent?.travaux ?? '';
/** Ce que la trace d'une réponse de `conversation` demande à la page (chat/trace/trace.mjs). */
const outilsDeTrace = conversation => ({
  dossier: dossierDuProjet,
  // Le contenu exact d'une étape, au serveur tant que la réponse se fait.
  lire: async appel =>
    (await api(`history/${encodeURIComponent(conversation)}/appels/${encodeURIComponent(appel)}`)).json(),
  iconeDuSite: site => iconeDuSite(site),
  ouvrirExa: () => openExaKey(),
  dire: message => notice(message),
  sousAgent: appel => state.sousAgents?.dansLaTrace(appel) ?? [],
  // La trace s'ouvre là où l'on est : la ligne cliquée reste sous le pointeur, le fil ne retourne pas à sa fin.
  quandChange: () => {
    const area = $('chat-area');
    state.stickToBottom = area.scrollHeight - area.scrollTop - area.clientHeight < 2;
  },
});
/**
 * Une réponse de Moodix : sa ligne et sa trace, puis, pour chaque passage du tour, ses mots, sa note et ses créations ;
 * l'étape qui se fait reste en dernier. `parent` : le passage d'avant dans le même tour ; `host` : la page de sa
 * conversation `talkId` (sinon celle à l'écran), montrée ou mise de côté ; `nom` : un sous-agent répond au sien.
 */
function assistantMessage(parent = null, { host = null, nom = 'Moodix', aLaMain = false, talkId = state.vueSousAgent?.conversation() ?? state.conversationId } = {}) {
  const article = parent?.article ?? noeud('article', { classe: aLaMain ? 'message assistant a-la-main' : 'message assistant', 'aria-label': aLaMain ? 'Création lancée à la main' : 'Réponse du modèle' }),
    // Les maquettes qu'elle montre (chat/apercu/) : un bloc par fichier, là où elle l'a montré en dernier.
    maquettes = parent?.maquettes ?? state.maquettes.deReponse({ conversation: talkId, poser: bloc => trace.seule.before(bloc) }),
    trace = parent?.trace ?? traceDeReponse({ nom, outils: { ...outilsDeTrace(talkId), maquettes: maquettes.dire } }),
    body = noeud('div', { classe: 'message-body' }),
    note = noeud('div', { classe: 'message-note' }),
    // The cards of a step go under its words (17/11: a video proposed after a reference was read stood above the text
    // that proposed it). A later step of the turn takes the grid of the turn while it is empty, moved under its words;
    // a grid of its own once that one holds a card.
    generations = parent && !parent.generations.children?.length ? parent.generations : placeVide();
  if (!parent) {
    article.append(...(aLaMain ? [] : [trace.tete]), trace.bloc, trace.seule);
    state.remises?.suit(article, trace);
    (host ?? $('messages')).append(article);
  }
  trace.seule.before(body, note, generations);
  return { article, trace, maquettes, body, note, generations, placer: bloc => trace.seule.before(bloc) };
}

/** The creations of the project of the conversation open, the newest first (as the Studio reads them). */
async function projectTakes(talkId = state.conversationId) {
  const route =
    'project-gallery/' + encodeURIComponent(holderOf(talkId).projectId || state.projectId || 'inbox') + '?images=0' +
    (talkId ? '&conversation=' + encodeURIComponent(talkId) : '');
  return (await (await api(route)).json()).runs ?? [];
}
/**
 * (0.6.551) Whether a proposal of this turn may bring the Studio on screen (PLAN.md, part 3: the view is never
 * stolen): only from the Chat or the Studio of its own conversation, the settings closed, nothing being typed in a
 * field. Else it is set off screen, and waits for its receipt to open it.
 */
function mayLead(talkId) {
  if (!shownHere(talkId) || !['chat', 'studio'].includes(state.view) || $('settings')?.open) return false;
  const field = document.activeElement;
  const typed = field?.matches?.(
    'textarea, input:not([type]), input[type="text"], input[type="search"], [contenteditable="true"]',
  );
  return !(typed && String(field.value ?? field.textContent ?? '').trim());
}
/** Le résultat d'un appel changé par la page (un film écrit au Studio), gardé dans sa conversation une fois sa réponse finie. */
async function garderLeResultat(talkId, appel, contenu) {
  await turnOf(talkId)?.ended;
  const talk = holderOf(talkId),
    sien = message => message.role === 'tool' && message.tool_call_id === appel,
    change = messages => messages.map(message => (sien(message) ? { ...message, content: JSON.stringify(contenu) } : message));
  if (!talk.messages?.some(sien)) return;
  talk.messages = change(talk.messages);
  talk.archiveSnapshot = talk.archiveSnapshot
    ? { ...talk.archiveSnapshot, messages: change(talk.archiveSnapshot.messages) }
    : { messages: [...talk.messages], incomplete: false };
  await persistConversation(talkId);
}

// What the request was for, in the sentence of a missing file (53).
const MISSING_FOR = {
  create_image: 'Pour créer cette image',
  create_video: 'Pour tourner ce plan',
  extend_video: 'Pour prolonger ce plan',
  replace_character: 'Pour remplacer un personnage',
  create_audio: 'Pour composer ce son',
  create_sound: 'Pour créer ce son',
  upscale: 'Pour cet upscale',
  interpolate: 'Pour rendre la vidéo plus fluide',
};
/**
 * A request whose workflow lacks a file (etats-maquette.md, 53): the sentence of Moodix (written by
 * the application, which knows the file), then the card that downloads it. The file there, the
 * same message is sent again, if it is still the last one of this conversation and nothing runs.
 */
function missingFile(view, request, history, conversationId = state.conversationId) {
  const place = noeud('div', { classe: 'manque' });
  view.generations.after(place);
  // (`conversationId`: the one of the turn, 0.6.87; the one shown when the answer came, which the
  // user may have left meanwhile, said « Ouvrez la conversation de cette demande » back in it.)
  const many = request.missing.files.length > 1,
    // (0.6.479) Its files all here on a new installation: the engine of generation alone is missing.
    lacks = request.missing.files.length ? (many ? 'des fichiers' : 'un fichier') : 'le moteur de génération de Moodix',
    sentence =
      `${MISSING_FOR[request.tool] ?? 'Pour cette création'}, il me faut ${request.workflowName}, et il lui manque ` +
      `${lacks}. Dès qu’${many ? 'ils sont' : 'il est'} là, je reprends votre demande.`,
    original = history.findLast(message => message.role === 'user' && !message.internal),
    asked = JSON.stringify(original?.content ?? '');
  place.append(noeud('p', { classe: 'manque-dit', texte: sentence }));
  missingFileCard({
    host: place,
    request,
    api,
    onAccount: ouvrirMonCompte,
    // The conversation has not moved: the message goes again by itself. Written in meanwhile (or
    // something running, or a draft in the box): the card offers to take the request up again.
    onReady: () => {
      // (0.6.475) The file there: the Studio and the Bobine read their models again, as when the settings close (the
      // list of the Bobine said it missing until the next reading of the Studio).
      state.studio?.invalidate?.({ tools: true });
      const index = lastExchange(state.messages);
      if (state.conversationId !== conversationId || index < 0 || JSON.stringify(state.messages[index].content) !== asked)
        return false;
      // (21/12) La réponse d'une autre conversation ne la retient pas (busyHere), comme pour « Régénérer ».
      if (busyHere() || state.preparing || state.status.toolJob) return false;
      if ($('prompt').value.trim() || state.images.length || state.videos.length) return false;
      // Not by itself when it would cost the conversation set aside (0.6.90): the card offers it, the
      // question comes with the user's click.
      if (asideAtStake()) return false;
      // Nor when takes would leave with its exchange (0.6.99): never taken away by itself. The card
      // offers « Reprendre la demande », which sends it as a new message.
      if (leavingQuestion(state.messages.slice(index + 1))) return false;
      // Ni quand des fichiers changés par sa réponse ne pourraient plus être remis.
      if (state.remises.retient(index)) return false;
      void takeBack(true);
      return true;
    },
    // « Reprendre la demande »: the same message, sent as a new one.
    onResume: () => {
      if (state.conversationId !== conversationId) return notice('Ouvrez la conversation de cette demande.');
      if (busyHere() || state.preparing || state.status.toolJob)
        return notice('Attendez la fin de la réponse ou de la génération en cours.');
      if ($('prompt').value.trim() || state.images.length || state.videos.length)
        return notice('Envoyez ou effacez d’abord le message en cours d’écriture.');
      const draft = savedUser(original);
      $('prompt').value = draft.text;
      state.images = [...draft.images];
      state.videos = [...draft.videos];
      renderAttachments();
      updateControls();
      $('chat-form').requestSubmit();
    },
  });
  scrollToBottom();
}
/** Une création que vous lancez d'une prise du Chat, et dont le modèle n'est pas sur cet ordinateur : de quoi le télécharger. */
function modeleQuiManque(place, request) {
  const zone = noeud('div', { classe: 'manque' });
  place.after(zone);
  missingFileCard({ host: zone, request, api, onAccount: ouvrirMonCompte, onReady: () => (state.studio?.invalidate?.({ tools: true }), true), onResume: () => zone.remove() });
}
/** Le compte que demande un modèle à accès réservé : Paramètres › Cloud, Hugging Face allumé. */
function ouvrirMonCompte(why) {
  openSettings();
  openCloudLit('huggingface', why);
}
/**
 * « Animer », « Upscale », « Interpoler » une prise du Chat : la création se fait là, au bout du fil ; sa demande dit ses
 * réglages, et vous la lancez.
 */
async function creerDeLaPrise(record, index, action) {
  const talkId = record.conversationId,
    source = { output: record.id, ...(index ? { index } : {}) },
    commun = { conversationId: talkId, project: holderOf(talkId).projectId || state.projectId || 'inbox' },
    anime = action === 'animate',
    forme = { ...formeDe(record, index), image: petiteImage(record, index), ...(anime ? { media: 'video', secondes: 0 } : {}) };
  if (!shownHere(talkId)) return notice('Ouvrez la conversation de ce résultat.');
  const view = assistantMessage(null, { aLaMain: true });
  state.stickToBottom = true;
  const fin = await state.creations.dUnePrise({
    view,
    talkId,
    forme,
    mot: anime ? 'Moodix AI regarde l’image…' : '',
    async proposer(signal) {
      if (!anime) {
        const intention = action === 'upscale' ? `Agrandir ${record.mediaType === 'video' ? 'la vidéo' : 'l’image'}.` : 'Rendre la vidéo plus fluide.';
        return (await api('tools/action', { ...commun, name: action, arguments: { source, intention } }, { signal })).json();
      }
      await waitForModel(api, signal, status => {
        state.status = status;
        updateControls();
      });
      return (await api('tools/animate', { ...commun, id: record.id, ...(index ? { index } : {}) }, { signal })).json();
    },
  });
  if (fin.refusee) view.article.remove();
}
/** Un geste d'une prise du Chat : ce qui se crée sans rien écrire se fait dans le Chat ; le reste ouvre le Studio, où l'on règle. */
function gesteDuFil(record, index, id) {
  if (['animate', 'upscale', 'interpolate'].includes(id)) return void creerDeLaPrise(record, index, id);
  if (id === 'reangle') return turnInStudio(record, index);
  const prise = indexed(record, index);
  inStudioOf(prise, () => (id === 'refilm' ? studioUI.refilm(prise) : studioUI.act(prise, id)));
}

function userContent(text, images) {
  return images.length
    ? [
        { type: 'text', text: text || 'Décris les images.' },
        ...images.map(image => ({
          type: 'image_url',
          ...imageReference(image),
          ...(image.url ? { image_url: { url: image.url } } : {}),
          ...(image.file ? { file: image.file, view: image.view } : {}),
        })),
      ]
    : text;
}

/**
 * What is kept of a conversation: without the pictures read for one turn, and every call followed by
 * its result (closedCalls: the card of a video that waits is saved before its answer, 0.6.27).
 */
function archiveMessages(messages) {
  // The copies of a take the model looked at (« analyser les images ») are for their turn too (0.6.341): the disk
  // never keeps them (moodix-store/conversations.rs), and kept here they went to the model again at every message of the page.
  const copy = part => part?.type === 'image_url' && !part.file,
    copied = message => message.internal && Array.isArray(message.content) && message.content.some(copy),
    words = message => ({ ...message, content: message.content.filter(part => !copy(part)) });
  return closedCalls(
    messages
      .filter(message => !message.resourceId && !message.outputId)
      .map(message => (copied(message) ? words(message) : message)),
  );
}

/**
 * The last message of the conversation shown that has not left: put back in the message box
 * (« Annuler le message en attente », a send that failed before any answer, « Modifier », a conversation
 * opened again). Said by a quiet line where its thread ends (0.6.103): one of that message alone looked
 * like a new conversation, the welcome back, left out of « Reprendre », a click on it in the fil doing
 * nothing. `called`: chosen again in the fil, the line shows it is that one. Whether it waits.
 */
function unsentNote({ called = false } = {}) {
  const thread = dropUnsentNote(),
    waiting = Boolean(state.conversationId && pasParti(state.archiveSnapshot, state.messages));
  if (waiting)
    thread.append(
      noeud('p', {
        classe: 'note-du-fil pas-parti' + (called ? ' appelee' : ''),
        texte: 'Votre dernier message attend dans la saisie : il n’est pas encore parti.',
      }),
    );
  $('welcome').hidden = state.messages.length > 0 || waiting;
  return waiting;
}
/** That line out of the thread (the message sent at last); the thread. */
function dropUnsentNote() {
  const thread = $('messages');
  for (const line of [...(thread.children ?? [])].filter(child => child.classList?.contains?.('pas-parti'))) line.remove();
  return thread;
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
 * Stores each attached image as the user gave it, before it is sent: the conversation keeps
 * the original (shown on screen, passed to generation models) and the model gets the reduced
 * copy made when it was attached, held in memory for this session.
 */
async function storeAttachments(images, conversationId) {
  const stored = [];
  for (const image of images) {
    if (image.file) {
      stored.push(image);
      continue;
    }
    // (0.6.291) Its copy read here, not fetched: the page may only ask its own server (« connect-src 'self' »),
    // and the browser refuses to fetch a « data: » address. An image of the draft taken back after « Redémarrer »,
    // an update or a new version has no file of its own any more: « Image jointe non enregistrée : Failed to
    // fetch », and its message never left.
    const blob = image.source || dataBlob(image.url);
    const result = await (
      await api('attachments', blob, {
        raw: true,
        headers: { 'Content-Type': blob.type || 'application/octet-stream', 'X-Conversation-Id': conversationId },
      })
    ).json();
    rememberCopy(conversationId, result.file, image.url);
    stored.push({ ...image, file: result.file, view: result.view });
  }
  return stored;
}

/**
 * A work of the page (0.6.81): a turn of Moodix, a creation of the Studio, an action on a take, a
 * take made again. One at a time (`state.work`). The user may open any page meanwhile: its
 * conversation, left, is set aside (`state.asides`, (21/12) une par conversation) with its page alive, its
 * messages and its draft;
 * opened again, it comes back as it was; (21/12) its tab says the work meanwhile (fenetre/onglets.mjs). What a
 * work writes goes to its own conversation, on screen or set aside, never to the one the user looks at.
 */
/** Who holds the fields of conversation `id` now (conversationId, projectId, messages, archiveSnapshot…). */
function holderOf(id) {
  // (21/12) Celle mise de côté parmi plusieurs (state.asides).
  const aside = asideOf(id);
  if (aside) return aside;
  if (!id || state.conversationId === id) return state;
  // Neither (gone meanwhile): nothing of it is written.
  return { conversationId: id };
}
/**
 * Where the messages of conversation `id` are: the page's, or those set aside with it. (21/12) Ni montrée ni mise de
 * côté (sa page a quitté celle-ci) : une page à part que personne ne voit, jamais celle de la conversation montrée.
 */
const messagesOf = id => asideOf(id)?.nodes ?? (shownHere(id) ? $('messages') : document.createDocumentFragment());
/** Whether conversation `id` is the one on screen. */
const shownHere = id => !id || state.conversationId === id;
/**
 * The name of a conversation as the page knows it, a real one first (not « Nouvelle conversation »,
 * see `untitled`); before it has one, the name its work in progress gives it (its first message, the
 * prompt of the Studio); '' otherwise.
 */
function titleOf(id) {
  const named = title => (title && title !== 'Nouvelle conversation' && title !== 'Nouveau chat' ? title : '');
  return (
    named(shownHere(id) ? $('conversation-title').textContent : '') ||
    named(asideOf(id)?.title ?? '') ||
    named((state.historyItems || []).find(item => item.id === id)?.title) ||
    (state.work?.conversationId === id ? state.work.title : '') ||
    // (21/12) Le nom que lui donne la réponse en cours (son premier message), un tour n'étant plus state.work.
    turnOf(id)?.title ||
    ''
  );
}
/**
 * Why nothing else can be made now, in the user's words, when a work goes on in another conversation
 * than the one shown (0.6.81): one creation at a time; '' otherwise.
 * A generation the page does not follow (begun before a reload) is said too.
 * (21/12) Plus la réponse de Moodix AI dans une autre conversation : chacune a la sienne (le registre des tours), et
 * son onglet la dit. Sa proposition qui attend dans le Studio, si : le Studio n'en tient qu'une (proposalAway).
 */
function workHeld() {
  const work = state.work,
    job = state.status?.toolJob,
    // (Non-breaking spaces inside the guillemets: a line never begins with « » ».)
    named = id => `« ${titleOf(id) || 'Nouvelle conversation'} »`,
    waits = id => `Moodix attend votre accord dans ${named(id)} : répondez-lui d’abord.`;
  if (work && !shownHere(work.conversationId)) {
    const name = named(work.conversationId);
    if (state.studio?.proposing?.()) return waits(work.conversationId);
    // (21/12) Une création : « Génération en cours », jamais plus « Moodix répond » (un tour n'est plus state.work).
    // (0.6.466) Between two requests of the queue of the Studio too: no take on the server for a second.
    return `Génération en cours dans ${name} : attendez sa fin.`;
  }
  const away = proposalAway();
  if (away) return waits(away);
  if (!work && job && !job.blocked && job.conversationId && !shownHere(job.conversationId)) {
    const name = titleOf(job.conversationId);
    return (name ? `Génération en cours dans « ${name} »` : 'Génération en cours') + ' : attendez sa fin.';
  }
  return '';
}
/** La création payante que le serveur fait, dans quelque conversation que ce soit : une à la fois. */
const payingJob = () => {
  const job = state.status?.toolJob;
  return job?.cloud && !['done', 'error', 'cancelled'].includes(job.state) ? job : null;
};
/**
 * (21/12) La conversation dont une proposition attend dans le Studio quand ce n'est pas celle montrée (le Studio n'en
 * tient qu'une : une réponse d'ailleurs l'y a posée), sinon null.
 */
function proposalAway() {
  if (!state.studio?.proposing?.()) return null;
  const id = state.studio.heldFor?.();
  return id && !shownHere(id) ? id : null;
}
// (21/12) Le registre des tours : la réponse que Moodix AI écrit dans une conversation, une au plus par
// conversation (le serveur en conduit plusieurs à la fois). Un tour n'est pas un travail de la page (state.work, une
// création à la fois) : une conversation reçoit un message pendant qu'une autre répond. Son arrêt, son modèle attendu
// et sa fin sont les siens (plus de state.controller, state.waitingForModel ni state.turnEnded pour lui).
/**
 * (21/12) Un tour commence dans la conversation `id` : son arrêt (`controller`, celui donné, sinon un nouveau),
 * sa fin (`ended`, tenue par `finir`), le modèle attendu (`waitingForModel`), le serveur qui le conduit
 * (`atServer` : la page n'écrit pas la conversation pendant ce temps), le nom qu'il donne à une conversation qui n'en
 * a pas (`title`). Rendu, pour être fini par endTurn.
 */
function beginTurn(id, controller = new AbortController()) {
  let finir;
  const ended = new Promise(resolve => (finir = resolve)),
    tour = { controller, ended, finir, waitingForModel: false, atServer: true, title: '' };
  (state.turns ??= new Map()).set(id, tour);
  return tour;
}
/** (21/12) Le tour `tour` de la conversation `id` (par défaut le sien) finit : sa fin tenue, il sort du registre. */
function endTurn(id, tour = turnOf(id)) {
  if (!tour) return;
  tour.finir();
  // Un tour plus récent de la même conversation reste.
  if (state.turns?.get(id) !== tour) return;
  state.turns.delete(id);
  state.sousAgents?.principale(id, { vivante: false });
}
/** (21/12) Le tour en cours dans la conversation `id`, sinon null. */
function turnOf(id) {
  return (id && state.turns?.get(id)) || null;
}
/** (21/12) Moodix AI répond-il dans la conversation `id` (par défaut celle montrée) ? */
function answering(id = state.conversationId) {
  return Boolean(turnOf(id));
}

/** (21/12) Un tour en cours, dans n'importe quelle conversation. */
function anyTurn() {
  return Boolean(state.turns?.size);
}
/**
 * (21/12) La boîte du chat de la conversation montrée attend-elle : Moodix AI y répond. Ni la réponse d'une autre
 * conversation, ni une création, ici ou ailleurs : le serveur donne la carte à chacun à son tour.
 */
function busyHere() {
  return answering();
}
/** (21/12) Un travail de la page dans la conversation `id` : sa création (state.work), ou la réponse qu'elle reçoit. */
function workIn(id) {
  return Boolean(id) && (state.work?.conversationId === id || answering(id));
}
/** (21/12) state.generating, « quelque chose tourne », recalculé à chaque début et fin d'une réponse ou d'une création. */
function syncGenerating() {
  state.generating = anyTurn() || Boolean(state.creating);
}
// (21/12) Les conversations mises de côté, plusieurs à la fois (state.asides, leur id → ce qui en est gardé) : une
// conversation quittée pendant sa réponse ou sa création garde sa page vivante, même quand une autre répond aussi.
/** (21/12) Ce qui est gardé de la conversation `id` mise de côté, sinon null. */
function asideOf(id) {
  return (id && state.asides?.get(id)) || null;
}
/** (21/12) Toutes les conversations mises de côté, de la plus ancienne à la dernière. */
function allAsides() {
  return [...(state.asides?.values() ?? [])];
}
/**
 * (21/12) Sans l'historique, une conversation mise de côté que rien ne retient plus (ni réponse ni création) est
 * effacée de la page quand elle la quitte : rien d'autre ne la garde. Celle où un travail continue ne la quitte jamais.
 */
function lostIfGone(aside) {
  return Boolean(aside) && !state.saveHistory && aside.messages?.length > 0 && !retainsAside(aside.conversationId);
}
/**
 * (21/12) Ce qui retient la conversation `id` mise de côté : sa réponse ou sa création (workIn), ou des messages qui
 * y attendent au serveur (la réponse qu'ils lancent s'écrit dans sa page).
 */
function retainsAside(id) {
  // (22/12) Ni celle que l'historique n'a pas encore : elle n'est entière que dans la page.
  return Boolean(state.saveHistory && asideOf(id)?.historyDirty) || workIn(id) || Boolean(state.arrivees?.de?.(id)?.length);
}
/**
 * A work begins in the conversation on screen (or in `conversationId`, the Studio's). `title`: the
 * name it will have, for a conversation that has none yet (its first message).
 */
function beginWork(kind, conversationId = state.conversationId, title = '') {
  const work = { kind, conversationId, title: titleOf(conversationId) || title };
  state.work = work;
  updateControls();
  return work;
}
/** It ends: the page is free for the next one. */
function endWork(work) {
  if (!work || state.work !== work) return;
  state.work = null;
  worksOver();
}
/** (21/12) Une création ou une réponse finie : les commandes le disent, et ce qu'un autre onglet a écrit est relu. */
function worksOver() {
  // (21/12) Celles mises de côté dont le travail est fini quittent la page (avec l'historique).
  pruneAsides();
  updateControls();
  // Written by another tab while this work went on (0.6.103): its conversation read again now, and any
  // other whose save was refused meanwhile. (21/12) Encore occupée par un autre travail : relue à la fin de celui-ci.
  for (const id of [...(state.staleIds ?? [])]) {
    state.staleIds.delete(id);
    void readAgain(id);
  }
}
/**
 * The take of the Chat being made in the conversation of the work (0.6.96), as its frame tells it
 * (chat/creations/): its request, its step, its fraction, its picture so far, how long it has
 * been in the making as the server counts it (`time`, 0.6.93); `running` once the generator has it,
 * `ended` once over. The Studio of that conversation, its other view, shows it (studio.mjs, watch).
 */
function chatTake(event) {
  // (21/12) Celle d'une réponse : dans le tour de sa conversation.
  const work = turnOf(event.conversationId);
  if (!work) return;
  if (event.type === 'start')
    work.take = { request: event.request, running: false, label: '', fraction: null, preview: null, time: null, ended: null };
  else if (work.take?.request !== event.request) return;
  else if (event.type === 'progress')
    Object.assign(work.take, {
      running: true,
      label: event.text || work.take.label,
      fraction: Number.isFinite(event.fraction) ? event.fraction : work.take.fraction,
      preview: event.preview || work.take.preview,
      time: event.time || work.take.time,
    });
  else if (['done', 'failed', 'stopped'].includes(event.type))
    Object.assign(work.take, {
      running: false,
      ended: { type: event.type, record: event.record ?? null, message: event.message || event.error || '' },
    });
  else return;
  state.studio?.watch?.();
}
/** The name a work gives its conversation (« named once, by its first message »), wherever it is. */
function nameHere(id, title) {
  if (shownHere(id)) return setConversationTitle(title, { unnamed: true });
  const aside = asideOf(id);
  if (aside && untitled(aside.title)) aside.title = title;
}
/** Resolves once conversation `id` is on screen: a step that needs its Studio waits for the user. */
function backHere(id, signal) {
  if (shownHere(id)) return Promise.resolve();
  // Stopped already (0.6.336): its « abort » never comes again, and the miniature said « vous attend » until
  // the user came back.
  if (signal?.aborted) return Promise.reject(signal.reason || new DOMException('Annulé', 'AbortError'));
  if (state.work) state.work.waits = true;
  updateControls();
  return new Promise((resolve, reject) => {
    const look = setInterval(() => {
      if (!shownHere(id)) return;
      done();
      resolve();
    }, 250);
    const abort = () => {
      done();
      reject(signal.reason || new DOMException('Annulé', 'AbortError'));
    };
    function done() {
      clearInterval(look);
      signal?.removeEventListener?.('abort', abort);
      if (state.work) state.work.waits = false;
      updateControls();
    }
    signal?.addEventListener?.('abort', abort, { once: true });
  });
}
/**
 * The conversation on screen is left while its work goes on: set aside as it is, alive. `force`: without
 * a work of it (0.6.103: without the history, the one shown leaving for the one set aside).
 */
function setAside(force = false) {
  // (21/12) Sa création, ou la réponse que Moodix AI y écrit (workIn).
  if (!state.conversationId || (!force && !workIn(state.conversationId))) return false;
  // One set aside before (its work over) leaves the page, saved as it was; what was being written in it comes back
  // when it is opened again (0.6.88: it went with it). (21/12) Plusieurs à la fois : seules celles que plus rien ne
  // retient partent ; celle où Moodix AI répond encore, ou une création se fait, reste avec sa page vivante.
  leaveIdleAsides();
  const nodes = document.createDocumentFragment();
  nodes.append(...$('messages').childNodes);
  (state.asides ??= new Map()).set(state.conversationId, {
    conversationId: state.conversationId,
    projectId: state.projectId,
    conversationInstructions: state.conversationInstructions,
    messages: state.messages,
    archiveSnapshot: state.archiveSnapshot,
    historyDirty: state.historyDirty,
    title: $('conversation-title').textContent,
    // What was being written in it, and joined to it.
    draft: { text: $('prompt').value, images: state.images, videos: state.videos },
    nodes,
  });
  return true;
}
/**
 * (21/12) Les conversations mises de côté que plus rien ne retient (ni réponse ni création) quittent la page, leur
 * brouillon gardé pour leur retour (keepDraft). Sans l'historique, demandé avant par asideMayGo.
 */
function leaveIdleAsides() {
  for (const aside of allAsides()) {
    if (retainsAside(aside.conversationId)) continue;
    keepDraft({ id: aside.conversationId, projectId: aside.projectId, ...aside.draft });
    dropAside(aside.conversationId);
  }
}
/**
 * (21/12) Une réponse ou une création finie pendant que sa conversation est mise de côté : avec l'historique, elle
 * quitte la page (rouverte, elle est relue sur le disque), son brouillon gardé. Sans l'historique, elle reste : rien
 * d'autre ne la garde. Pas tant que des messages y attendent au serveur : la réponse qu'ils lancent la suit.
 */
function pruneAsides() {
  if (!state.saveHistory) return;
  for (const aside of allAsides()) {
    const id = aside.conversationId;
    // Ni ce qu'elle n'a pas pu enregistrer (historyDirty) : gardée jusqu'à son retour, ou une autre mise de côté.
    if (shownHere(id) || retainsAside(id) || aside.historyDirty) continue;
    keepDraft({ id, projectId: aside.projectId, ...aside.draft });
    dropAside(id);
  }
}
/**
 * What the user was writing in the conversation shown, kept when they open another (0.6.87): opened
 * again, it comes back in the message box. Only one set aside during its work kept it before, and what
 * was written meanwhile in the one shown was lost when the miniature brought the user back.
 */
function keepDraft(from = shownDraft()) {
  const key = leftKey(from.id, from.projectId),
    drafts = (state.draftsLeft ??= new Map());
  // Left empty: nothing comes back (0.6.88: what was kept before, then sent, came back). Not for one
  // not begun yet: what is kept for its project is another's, not given back yet.
  if (!String(from.text ?? '').trim() && !from.images?.length && !from.videos?.length) {
    if (from.id) drafts.delete(key);
    return;
  }
  drafts.delete(key);
  drafts.set(key, { text: from.text, images: from.images ?? [], videos: from.videos ?? [] });
  if (drafts.size > 20) drafts.delete(drafts.keys().next().value);
}
/**
 * (21/12) Ce que vous aviez écrit, remis dans la saisie avant ce qui y est déjà : celle à l'écran (`ici`), sinon le
 * brouillon de la conversation `talkId`, qui revient avec elle.
 */
function remettreDansLaSaisie(talkId, { text = '', images = [], videos = [] }, ici = shownHere(talkId)) {
  const avant = typed => [text, typed].filter(Boolean).join('\n\n');
  if (ici) {
    $('prompt').value = avant($('prompt').value);
    state.images = [...images, ...state.images];
    state.videos = [...videos, ...state.videos];
    renderAttachments();
    updateControls();
    return;
  }
  const aside = asideOf(talkId),
    draft = aside?.draft ?? draftLeft(talkId) ?? {};
  Object.assign(draft, { text: avant(draft.text), images: [...images, ...(draft.images ?? [])], videos: [...videos, ...(draft.videos ?? [])] });
  if (!aside?.draft) keepDraft({ id: talkId, ...draft });
}
/**
 * (21/12) La réponse de `talkId` interrompue par vous : les messages qui attendaient reviennent dans la saisie
 * (chat/attente.mjs, `rendre`). Après une erreur, un redémarrage ou la page fermée, ils attendent au serveur.
 */
async function rendreLesMessages(talkId, ici) {
  const rendus = ((await state.arrivees?.rendre(talkId)) ?? []).map(message => savedUser(message));
  if (!rendus.length) return;
  remettreDansLaSaisie(
    talkId,
    {
      text: rendus.map(asked => asked.text).filter(Boolean).join('\n\n'),
      images: rendus.flatMap(asked => asked.images),
      videos: rendus.flatMap(asked => asked.videos ?? []),
    },
    ici,
  );
}
/** What the message box of the conversation shown holds, as keepDraft keeps it. */
function shownDraft() {
  return { id: state.conversationId, projectId: state.projectId, text: $('prompt').value, images: state.images, videos: state.videos };
}
/**
 * Where the draft of a conversation is kept: its identifier; one not begun yet, by its project, given
 * to the next one begun there (0.6.88: written in a new conversation while another worked, it was
 * lost when the miniature brought the user back).
 */
function leftKey(id, projectId) {
  return id || `new:${projectId || 'inbox'}`;
}
/** The draft kept for conversation `id` when it was left (taken out), or null. */
function draftLeft(id) {
  const kept = state.draftsLeft?.get(id) ?? null;
  state.draftsLeft?.delete(id);
  return kept;
}
/** Un projet supprimé : le brouillon de sa nouvelle conversation la suit dans « Default project », avant celui qui y est. */
function brouillonDuProjetRetire(id) {
  const laisse = draftLeft(leftKey(null, id));
  if (!laisse) return;
  if (!state.conversationId && (state.projectId || 'inbox') === 'inbox') return remettreDansLaSaisie(null, laisse, true);
  const autre = draftLeft(leftKey(null, 'inbox'));
  keepDraft({
    projectId: 'inbox',
    text: [laisse.text, autre?.text].filter(Boolean).join('\n\n'),
    images: [...laisse.images, ...(autre?.images ?? [])],
    videos: [...laisse.videos, ...(autre?.videos ?? [])],
  });
}
/**
 * Whether the conversation set aside may leave the page (0.6.87): another is set aside in its place,
 * or the miniature that leads back to it is closed. Without the history it cannot be opened again:
 * asked first, as « Recommencer » asks; it left without a word before.
 */
async function asideMayGo(goes = lostAsides()) {
  // (21/12) Celles qui seraient vraiment perdues (lostIfGone) : jamais celle où un travail continue, qui reste.
  const lost = goes.filter(lostIfGone);
  if (!lost.length) return true;
  const names = lost.map(aside => `« ${titleOf(aside.conversationId) || UNTITLED} »`).join(', ');
  return demander('Continuer ?', {
    mots:
      lost.length > 1
        ? `${names} ne sont pas enregistrées (historique désactivé) : elles seront effacées de la page.`
        : `${names} n’est pas enregistrée (historique désactivé) : elle sera effacée de la page.`,
  });
}
/** (21/12) Les conversations mises de côté qu'une autre mise de côté effacerait (sauf `except`, celle qui revient). */
function lostAsides(except = null) {
  return allAsides().filter(aside => aside.conversationId !== except && lostIfGone(aside));
}
/**
 * A work begins in the conversation shown while the one set aside, without the history, waits there
 * (0.6.90): the history keeps nothing of it to lead back to it. (21/12) La miniature qui y ramenait n'est plus.
 * Asked first, as when another is set aside in its place; it leaves the page once the user says so.
 * (21/12) Seulement celles que plus rien ne retient : une conversation où Moodix AI répond encore reste.
 */
function mayBeginBeside() {
  // (Rien en jeu : vrai, tout de suite. Sinon, la réponse à attendre.)
  return asideAtStake() ? askAside() : true;
}
async function askAside() {
  const lost = lostAsides(state.conversationId);
  if (!(await asideMayGo(lost))) return false;
  for (const aside of lost) dropAside(aside.conversationId);
  return true;
}
/** Whether a work begun in the conversation shown would leave one set aside out of reach (0.6.90). */
function asideAtStake() {
  return lostAsides(state.conversationId).length > 0;
}
/**
 * The conversation set aside leaves the page (another set aside, deleted, the history cleared). (21/12) Celle de
 * `id` ; sans `id`, toutes.
 */
function dropAside(id = null) {
  for (const aside of id ? [asideOf(id)].filter(Boolean) : allAsides()) {
    state.asides.delete(aside.conversationId);
  }
}
/** Back to the conversation set aside: its page, its messages and its draft, as they were left. */
function takeBackAside(kept) {
  if (asideOf(kept.conversationId) === kept) state.asides.delete(kept.conversationId);
  Object.assign(state, {
    conversationId: kept.conversationId,
    projectId: kept.projectId,
    conversationInstructions: kept.conversationInstructions,
    messages: kept.messages,
    archiveSnapshot: kept.archiveSnapshot,
    historyDirty: kept.historyDirty,
    images: kept.draft.images,
    videos: kept.draft.videos,
  });
  rememberConversation(kept.conversationId);
  $('prompt').value = kept.draft.text;
  $('messages').replaceChildren(kept.nodes);
  $('welcome').hidden = $('messages').childElementCount > 0;
  setConversationTitle((state.historyItems || []).find(item => item.id === kept.conversationId)?.title || kept.title);
}

/**
 * (0.6.514) « Envoyer » or Entrée while the dictation listens or writes in the box: it ends as at a second click on the
 * microphone, and the message leaves once its words are written, once, in the conversation where it was pressed (his
 * words: « Il appuierait une seule fois au lieu de 2 »). Pendant la réponse d'ici, ils attendent au serveur comme un
 * message écrit (21/12). What holds a message besides (a work in another conversation, the history being read) still
 * holds it: the words are written, nothing leaves.
 */
function sendAfterDictation() {
  const pressedIn = state.conversationId ?? '';
  state.dictation.sendAfter(
    'chat',
    state.sendHeld && !reponseQuiPrend()
      ? null
      : () => {
          if ((state.conversationId ?? '') !== pressedIn) return;
          // (Its box was empty when the dictation ended: « Envoyer » greyed until it is read again here.)
          updateControls();
          $('chat-form').requestSubmit();
        },
  );
}
/**
 * Les mots d'une dictée finie après qu'on a quitté sa conversation sans l'envoyer : à la suite de son brouillon, qui revient
 * avec elle. `cle` : celle de son brouillon (leftKey). False quand elle n'est plus là : la dictée les dit alors.
 */
function dicteeGardee(cle, words) {
  const neuve = cle.startsWith('new:');
  if (!neuve && !(state.historyItems || []).some(entry => entry.id === cle && !entry.parent)) return false;
  const aside = neuve ? null : asideOf(cle),
    draft = aside?.draft ?? draftLeft(cle) ?? {};
  draft.text = [draft.text?.trimEnd(), words].filter(Boolean).join(' ');
  if (!aside?.draft) keepDraft({ ...draft, id: neuve ? null : cle, projectId: neuve ? cle.slice(4) : undefined });
  return true;
}
/**
 * (21/12, Léo : « ce serait bien que le message s'envoie même quand on change d'onglet, même si on commence une autre
 * conversation ») A dictation sent in the Chat is its conversation's: its words, come while another one is shown, leave
 * in it all the same, at the server (its answer begins, or they wait in its box while it answers: their pill when it is
 * shown again); its tab shows its ring. False when it is no more (never begun, deleted) or not kept (no history): the
 * dictation says its words then.
 */
function dictatedAway(id, words) {
  const item = (state.historyItems || []).find(entry => entry.id === id && !entry.parent);
  if (!id || !item || !state.saveHistory) return false;
  void (async () => {
    try {
      const read = await (
        await api('tours', {
          conversationId: id,
          project: holderOf(id).projectId || item.projectId || 'inbox',
          message: { role: 'user', content: words },
          film: true,
          thinking: thinkingLevel(state.thinking),
        })
      ).json();
      if (read?.enAttente) state.arrivees.ajouter(read.enAttente);
    } catch (error) {
      notice(`${error?.message || error} Votre dictée n’est pas partie : « ${words} ».`);
    }
  })();
  return true;
}
/**
 * (0.6.552) The answer to the question of Moodix AI over « Générer »: a message of the conversation (it declines the proposal that waits, sendMessage; the model proposes again with it). (0.6.558, relecture B2)
 * Alone: the draft of the Chat (its words, its files) stays in its box. True once it has left, false when it could not:
 * its field keeps it then.
 */
function answerQuestion(text) {
  return new Promise(resolve => {
    if (state.sendHeld) return resolve(false);
    sendMessage({ preventDefault() {}, answer: text, sent: () => resolve(true) }).then(
      () => resolve(false),
      () => resolve(false),
    );
  });
}
async function sendMessage(event) {
  event.preventDefault();
  // Le démarrage n'a pas encore remis à l'écran la conversation gardée : le message part juste après, dans celle-là.
  if (!state.demarree) return void (state.envoiAttendu = true);
  // (0.6.558, relecture B2) The answer to a question of the Studio (answerQuestion): its words alone, not the box's.
  // `refaire` : le message que « Régénérer » renvoie (takeBack) ; la saisie n'y est pour rien non plus.
  const { refaire = null } = event,
    renvoye = refaire && savedUser(refaire),
    answer = renvoye ? renvoye.text : typeof event.answer === 'string' ? event.answer.trim() : null,
    origin = state.conversationId;
  // Its proposal gone, an answer that could not leave: back in the box of the Chat, or said, never lost in silence.
  // (Renvoyé, il est toujours dans le fil, sa réponse avec lui.)
  const unsent = () => {
    if (answer === null || refaire) return;
    if (shownHere(origin) && !$('prompt').value.trim()) {
      $('prompt').value = answer;
      updateControls();
    } else notice('Votre réponse n’est pas partie : « ' + answer + ' ».');
  };
  // (0.6.514) The arrow pressed while the dictation listens or writes in the box: it ends, and the message leaves
  // after it. Sent from elsewhere (« Reprendre la demande »): nothing, as before, while its words are to come.
  if (answer === null && state.dictation?.busy('chat'))
    return event.submitter === $('send') ? sendAfterDictation() : undefined;
  const question = answer === null ? state.demandes.question() : null;
  if (question?.saisie.mots) {
    if (question.entend()) return void repondreEnMots(question);
    // (Arrivée à l'instant, elle n'a pas été lue : ces mots partent comme avant elle, et avec une image ils ne partaient pas.)
    if (state.images.length || state.videos.length) return;
  }
  // (21/12) La vue d'un sous-agent ouverte : le message va à lui (sa boîte s'il travaille), jamais à Moodix AI.
  if (answer === null && state.vueSousAgent?.ouverte()) {
    const text = $('prompt').value.trim();
    if (text) void state.vueSousAgent.envoyer(text);
    return;
  }
  // « Vas-y », « oui » : la création que Moodix propose part, comme par son bouton. Payante, elle ne part que de lui.
  const proposee = state.demandes.enCours();
  if (answer === null && proposee?.demande.kind === 'creation' && !state.images.length && !state.videos.length) {
    const mots = $('prompt').value;
    if (saysGo(mots) || (saysYes(mots) && !proposee.demande.question)) {
      if (proposee.demande.payante) return notice('Une création payante part de son bouton, qui dit son prix.');
      $('prompt').value = '';
      updateControls();
      return proposee.bloc.accepter();
    }
  }
  // (21/12) Écrit pendant que Moodix AI répond ici : le message attend au serveur (« EN ATTENTE ») et part avant sa
  // prochaine réponse, même en plein travail. Le texte seul : une image ou une vidéo attend la fin de la réponse.
  if (answer === null && peutAttendre()) return void mettreEnAttente();
  if (answer === null ? $('send').disabled : state.sendHeld) return;
  // (21/12) Moodix AI répond ici, ou une création de la page tourne (busyHere) : la réponse d'une autre conversation
  // ne la retient pas.
  if (busyHere()) {
    // A proposal of Moodix waits in the Studio: this message answers it instead, and it goes (Moodix
    // answers with another).
    const written = state.conversationId;
    // (0.6.551) « vas-y » alone, typed or said: its « Générer » there. Declined by it, the same proposal came back
    // to wait for « Générer » again.
    // (0.6.558, relecture A3) « Oui », « OK », « D’accord » alone too, to a proposal that asks no question (to a
    // question, they are its answer). (B3) Said before the proposal is set, it waits for it; greyed, « Générer »
    // stays so and says why: the words stay in the box, never taken for a refusal.
    const words = answer ?? $('prompt').value,
      bare = answer !== null || (!state.images.length && !state.videos.length),
      go = bare && (saysGo(words) || (saysYes(words) && !state.studio?.asking?.()));
    if (go && state.studio?.proposing?.()) {
      const pressed = (await state.studio.go?.()) ?? { gone: true };
      if (pressed.went) {
        if (answer === null && $('prompt').value === words) $('prompt').value = '';
        event.sent?.();
        return updateControls();
      }
      if (!pressed.gone) return notice(pressed.why || 'La proposition ne peut pas partir maintenant.');
    }
    if (!state.studio?.decline?.()) return;
    // (21/12) La fin de la réponse de cette conversation (son tour) ; jamais celle d'une autre conversation.
    await turnOf(written)?.ended;
    if (busyHere()) return unsent();
    // Another conversation opened while that turn ended, or the box emptied (0.6.332): what the box holds now
    // is not this message (the draft of the other one left in it). Its own waits in the draft of its conversation.
    const empty = !$('prompt').value.trim() && !state.images.length && !state.videos.length;
    if (!shownHere(written) || (answer === null && empty)) return unsent();
  }
  // A remote model chosen (remote-llm-ui.mjs) needs neither engine nor file.
  // (0.6.774) What is missing said where it is set (model-ready.mjs): the LLM in Moodix AI, its engine in Application.
  if (!state.status?.remote && (!state.config.enginePath || !state.config.modelPath)) {
    unsent();
    return ceQuiManque(beforeSending(state.config, state.status));
  }
  state.preparing = true;
  updateControls();
  try {
    if (!(await assetsUI.flush())) {
      unsent();
      notice('La description de ressource n’a pas été enregistrée. Réessayez avant l’envoi.');
      return;
    }
    // Without the history, the conversation set aside would be reached no more (0.6.90): asked before
    // anything of the message is kept or shown, so that a « non » leaves nothing (its images copied, the
    // identifier of a conversation not begun, under which its draft was kept then).
    if (!(await mayBeginBeside())) return unsent();
  } finally {
    state.preparing = false;
    updateControls();
  }
  // (0.6.595) The shortcuts under the box went, and the label they put at its start with them.
  const text = answer ?? $('prompt').value.trim();
  state.conversationId ||= state.createdHere = crypto.randomUUID();
  // The conversation of this turn: the user may open another page meanwhile (0.6.81); what the turn
  // writes goes to it, on screen or set aside (`talk()`), never to the one shown.
  const talkId = state.conversationId,
    talk = () => holderOf(talkId);
  let images;
  state.preparing = true;
  updateControls();
  try {
    images = await storeAttachments(renvoye ? renvoye.images : answer !== null ? [] : state.images, state.conversationId);
  } catch (error) {
    notice(`Image jointe non enregistrée : ${error.message}`);
    return;
  } finally {
    state.preparing = false;
    updateControls();
  }
  // (La conversation relue pendant ce temps : le message d'ici n'est plus le sien.)
  if (refaire && !state.messages.includes(refaire)) return;
  const videos = renvoye ? renvoye.videos : answer !== null ? [] : state.videos;
  const content = refaire ? refaire.content : userContent(withVideos(text, videos), images);
  // (The line of a message that waited in the box goes: this one leaves, 0.6.103. Not for an answer: it stays.)
  if (answer === null) dropUnsentNote();
  state.demandes.debloquer(talkId);
  // Le premier message : la saisie de l'accueil descend, ses mots s'envolent dans leur bulle (chat/passage.mjs).
  const passer = partir({ saisie: $('chat-form'), texte: $('prompt'), fil: $('messages'), recentes: $('resume') });
  // Renvoyé : sa réponse quitte le fil tout de suite, la conversation quand le serveur a pris la demande (`recu`).
  const avant = refaire ? state.messages.slice(0, state.messages.indexOf(refaire)) : state.messages;
  if (refaire) {
    $('messages').replaceChildren();
    renderTranscript(avant);
  }
  let history = [...avant, { role: 'user', content }];
  const userView = userMessage(text, images, videos);
  state.conversationInstructions ??= state.messages.length ? '' : state.globalInstructions || '';
  // The take on the Studio's screen as the user writes, when the Studio is the view: a model told
  // it (a capable one) reads « celle-ci » as that take. The same at every request of the turn.
  // (0.6.602) What the user looked at last (a take clicked in the Prises, on the bobine, in the Archives), else the
  // take on the screen of the Studio. (0.6.811) Only while it is on the screen: once it no longer is (its picture
  // under a grey veil beside the dictation), it is said apart (`lookedBefore`) and the screen is the Studio's.
  const studioScreen = state.view === 'studio' ? (state.studio?.screenTake?.() ?? null) : null,
    { screen, before: lookedBefore } = state.corner?.sent(studioScreen) ?? { screen: studioScreen, before: null },
    // Asked from the Studio: its creations are made with the LoRAs the Studio shows, the whole turn,
    // wherever the user goes meanwhile.
    fromStudio = state.view === 'studio';
  if (!refaire) talk().archiveSnapshot = { messages: [...archiveMessages(history)], incomplete: true };
  let view = assistantMessage(),
    output = '',
    reasoning = '',
    complete = false,
    usedTool = false;
  // (21/12) Son tour dans le registre, plus un travail de la page (state.work) : une autre conversation reçoit son
  // message pendant celui-ci. Son arrêt, son modèle attendu et sa fin sont les siens. Pas encore au serveur
  // (`atServer`) : la page écrit encore la conversation.
  const controller = new AbortController(),
    tour = beginTurn(talkId, controller);
  tour.atServer = false;
  // Le message n'est que dans la page tant que le serveur n'a pas rendu le tour.
  tour.aPartir = true;
  tour.recu = new Promise(recu => (tour.dejaRecu = recu));
  tour.waitingForModel = true;
  // A conversation begun with this message is named after it, as it will be.
  tour.title = titleOf(talkId) || (state.messages.length ? '' : conversationTitle(text).slice(0, 120));
  syncGenerating();
  updateControls();
  turnActions();
  $('welcome').hidden = true;
  if (answer === null) {
    $('prompt').value = '';
    state.images = [];
    state.videos = [];
    renderAttachments();
  }
  // (0.6.558) An answer of the Studio has left: its field may be emptied now.
  event.sent?.();
  state.stickToBottom = true;
  const signal = controller.signal;
  contextMeter.pause();
  updateControls();
  notice('');
  scrollToBottom();
  passer();
  const started = performance.now(),
    loading = modelLoading(view);
  // Ce qui a empêché toute réponse ; renvoyé, mais jamais arrivé au serveur : rien n'y a changé ; la conversation changée
  // ailleurs, à relire avant ; mis en attente derrière la réponse demandée d'une autre fenêtre.
  let blocage = null,
    intacte = false,
    stale = false,
    enAttente = null;
  try {
    view.trace.commencer();
    // (21/12) Au serveur désormais, où l'était state.serverTurns : il écrit la conversation.
    tour.atServer = true;
    // (20/12) Un modèle distant : ce que l'agent lit et la copie des créations partent chez son service, dit une fois.
    await state.workspace?.avertir?.();
    await tourParLeServeur({
      api,
      fil: state.fil,
      ui: toursUI,
      signal,
      talkId,
      view,
      history,
      messages: state.saveHistory ? null : withoutCopies(refaire ? state.messages : avant),
      regenerer: Boolean(refaire),
      content,
      projectId: talk().projectId,
      screen,
      lookedBefore,
      fromStudio,
      thinking: state.thinking,
      instructions: talk().conversationInstructions,
      revision: state.revisions?.get(talkId),
      // Demandée du Studio : les verbes qu'il prend, pour y préparer ce que Moodix propose. Du Chat, tout se fait dans le Chat.
      studio: fromStudio ? CREATION_VERBS.filter(verb => state.studio?.accepts?.(verb)) : null,
      started,
      loading,
      recu: ({ conversation }) => {
        tour.aPartir = false;
        tour.dejaRecu();
        if (!conversation) return;
        repartie(talkId, conversation);
        history = conversation.messages;
        if (shownHere(talkId)) turnActions();
      },
      poser: changed => {
        if ('output' in changed) ({ output, reasoning, complete, usedTool, view } = changed);
        // « Annuler le message en attente » gives way to « Interrompre la réponse » once the model answers.
        // (21/12) Celui de son tour : la boîte de sa conversation le dit, pas celle d'une autre.
        if ('waitingForModel' in changed && tour.waitingForModel !== changed.waitingForModel) {
          tour.waitingForModel = changed.waitingForModel;
          updateControls();
        }
      },
    });
  } catch (error) {
    // Arrêtée d'une autre fenêtre : arrêtée tout de même, pas coupée.
    const canceled = signal.aborted || Boolean(error.fin?.arrete);
    // Refused, another tab having written the conversation since (0.6.103): the message goes back to the box, the
    // conversation is read again once the turn is over (worksOver).
    if (error.stale) (state.staleIds ??= new Set()).add(talkId);
    stale = Boolean(state.staleIds?.has(talkId));
    enAttente = error.enAttente ?? null;
    intacte = Boolean(refaire) && tour.aPartir;
    // Rien reçu, et ce n'est pas vous qui l'avez arrêté : le message reste dans le fil, un bloc dit pourquoi et débloque.
    if (!canceled && !stale && !enAttente && !intacte && !(output || reasoning || usedTool)) blocage = error;
    loading.stop();
    // (21/12) Interrompu : ce qui attendait revient dans la saisie, puis, avant, le message lui-même s'il n'est pas parti.
    // (Arrêtée d'ailleurs, ce qui attendait revient à la saisie de la fenêtre qui l'a arrêtée.)
    if (signal.aborted) await rendreLesMessages(talkId);
    if (enAttente) {
      userView.remove();
      view.article.remove();
      state.arrivees.ajouter(enAttente);
    } else if (intacte) {
      // (Redessinée à la fin, telle qu'elle était.)
    } else if (blocage) {
      view.article.remove();
      talk().messages = archiveMessages(history);
      talk().archiveSnapshot = { messages: [...talk().messages], incomplete: false };
    } else if (output || reasoning || usedTool || (canceled && error.fin?.rendu === false)) {
      // (Une création arrêtée le dit elle-même. Rien reçu, mais un message livré entre-temps : tous restent dans le fil.)
      view.note.textContent = !canceled ? error.message : view.arretDit ? '' : 'Interrompu.';
      if (!canceled) view.note.classList.add('error');
    } else if (shownHere(talkId)) {
      userView.remove();
      view.article.remove();
      // The videos joined come back with it (the text kept their « #ref », not their chip).
      remettreDansLaSaisie(talkId, { text, images, videos });
      // Kept on the disk as the last message of the conversation, said where its thread ends (0.6.103):
      // « Annuler le message en attente » on its first message brought the welcome back.
      unsentNote();
    } else {
      // Its conversation set aside meanwhile (0.6.81): the draft goes back there, not in the one shown.
      userView.remove();
      view.article.remove();
      remettreDansLaSaisie(talkId, { text, images, videos });
    }
    if (!canceled && !blocage && !enAttente) notice(error.message || 'La connexion a été interrompue.');
  } finally {
    // The turn is over at the server: this page writes its conversation again.
    // (21/12) Plus au serveur, ici où sortait state.serverTurns : persistConversation écrit de nouveau. Il reste au
    // registre jusqu'à sa fin (plus bas) : sa conversation attend encore.
    tour.atServer = false;
    const nothing = complete && !output && !reasoning && !usedTool;
    if (!stale && !enAttente && !intacte) await keptByServer(talkId, { output, reasoning, usedTool, nothing, complete, reste: Boolean(blocage), parti: !tour.aPartir, content, view, text, images, videos });
    // (Arrêtée au moment où sa création finissait, sa prise est là ; coupée avec Moodix, elle se refait.)
    if (state.creations.aRedessiner(holderOf(talkId).messages ?? [])) redessiner(talkId);
    // The conversation this turn was in: another may be opened before its name is asked.
    const answered = talkId;
    // (21/12) Sa fin : hors du registre, `ended` tenu (un message envoyé sur sa proposition l'attendait).
    endTurn(talkId, tour);
    if (intacte) {
      redessiner(talkId);
      // (Sa réponse s'est peut-être seulement perdue en route : le tour qui se ferait quand même est suivi.)
      if (state.saveHistory && !stale) void readAgain(talkId, { dit: false });
    }
    if (blocage) bloquer(talkId, { erreur: blocage.message, ...blocage.fin });
    syncGenerating();
    worksOver();
    turnActions();
    updateControls();
    // (0.6.842) A remote model refused for its account during this turn (its plan ended, its session expired): its
    // models are read again (the server keeps them ten minutes when all is well), and the pill greys with the reason.
    if (state.status?.remote) void state.modelChoice?.refresh();
    contextMeter.schedule();
    // The message box is that of the conversation shown: the keyboard goes there only if it is this one.
    if (shownHere(talkId)) $('prompt').focus();
    // Answered: its name in a few words, asked beside it (the pictures still in their copies here).
    if (complete) void nameConversation(history, answered);
    // (21/12) Interrompue alors qu'elle finissait : ils reviennent aussi dans la saisie.
    if (signal.aborted) await rendreLesMessages(answered);
    // (22/12) La réponse qu'il attend : la conversation relue, et elle suivie ici.
    if (enAttente) void readAgain(answered, { dit: false });
    // (21/12) Des messages restés en attente : la réponse qu'ils lancent au serveur est suivie ici.
    else if (state.arrivees?.de(answered).length) void suivreLaSuite(answered);
  }
}

/**
 * Le message de `talkId` est resté sans réponse : il ne quitte pas le fil ; dessous, ce qui s'est passé (`raison` : la fin
 * du tour, `{erreur, code…}`) et ce qui débloque (chat/demandes/blocage.mjs).
 */
function bloquer(talkId, raison) {
  const dit = blocageDit({ ...raison, modele: state.modelChoice?.nom?.() ?? '', ici: !state.status?.remote });
  state.demandes.bloquer(talkId, dit, {
    relancer: () => void takeBack(true),
    retirer: () => void takeBack(false),
    agrandir: ({ contexte }) => void agrandirLeContexte(contexte),
    modele: () => void state.modelChoice?.open?.(),
    journaux: () => {
      openSettings();
      settingsTabs.select('application');
      settingsPages.open('application', 'journaux', { focus: true });
    },
    nouvelle: () => void autreConversation(),
  });
}
/** Une fenêtre de `contexte` jetons pour le modèle d'ici en usage, gardée comme dans ses réglages ; puis le message repart. */
async function agrandirLeContexte(contexte) {
  const id = llmServerId(activeModel() ?? { id: 'current' }),
    valeurs = { ...(state.llmValues?.[id] ?? memoryOf(state.config)), contextSize: contexte };
  try {
    // (Ses réglages ne changent pas pendant qu'il tourne ; le message le relance.)
    if (['loading', 'ready'].includes(state.status?.state)) await api('stop', {});
    await keepSettings({ llms: { [id]: valeurs } });
    state.llmValues = { ...(state.llmValues || {}), [id]: valeurs };
    await refreshStatus();
  } catch (error) {
    return notice(error.message);
  }
  await takeBack(true);
}
/** Le dernier message de la conversation montrée est seul, et rien n'y répond. */
const resteSeul = id => shownHere(id) && !answering(id) && state.messages.length > 0 && lastExchange(state.messages) === state.messages.length - 1;
/** Il n'a jamais eu de réponse (un échec d'avant) : dit, avec la raison que le serveur en garde, s'il ne l'est pas déjà. */
async function sansReponse(id) {
  if (!resteSeul(id)) return state.demandes?.debloquer(id);
  if (state.demandes?.bloquee(id)) return;
  const { tour = null, bloque = null } = await api(`tours?conversation=${encodeURIComponent(id)}`)
    .then(reponse => reponse.json())
    .catch(() => ({}));
  if (!tour && resteSeul(id) && !state.demandes?.bloquee(id)) bloquer(id, bloque?.fin ?? { erreur: 'Moodix n’a pas répondu.' });
}
/** Le message resté sans réponse, dans la saisie d'une nouvelle conversation : l'ancienne reste comme elle est. */
async function autreConversation() {
  const avant = state.conversationId,
    { text } = savedUser(state.messages.at(-1));
  await newConversation();
  if (state.conversationId === avant) return;
  remettreDansLaSaisie(state.conversationId, { text }, true);
  $('prompt').focus();
}

/** (21/12) Un message peut-il attendre au serveur ? Moodix AI répond ici (le serveur conduit), rien n'est proposé. */
function peutAttendre() {
  return Boolean(reponseQuiPrend() && $('prompt').value.trim());
}
/** Moodix AI répond ici et prend un message de plus, écrit ou dicté (ses mots pas encore là). */
function reponseQuiPrend() {
  const ici = state.conversationId;
  return Boolean(
    ici &&
      // (21/12) Le registre des tours, à la place de state.serverTurns : son tour au serveur.
      turnOf(ici)?.atServer &&
      !state.studio?.proposing?.() &&
      // (À une question, vos mots répondent seuls ; ce qui est joint reste dans la saisie, pour le message d'après.)
      (state.demandes.question()?.saisie.mots || (!state.images.length && !state.videos.length)),
  );
}
/**
 * Vos mots, pour toute réponse à la question qui tient la place de la saisie (« Continuer ? », deux prises) : ils attendent au serveur
 * comme tout message écrit pendant une réponse, puis la question reçoit la sienne. Le modèle les lit avant d'aller plus loin.
 */
async function repondreEnMots(question) {
  const text = $('prompt').value.trim(),
    sousAgent = state.vueSousAgent?.ouverte(),
    pourMoodix = !sousAgent && state.demandes.enCours()?.demande.fond;
  if (!text) return;
  question.occuper(true);
  // (La vue d'un sous-agent ouverte : ils sont pour lui. Refusés, ils sont encore dans la saisie.)
  const partis = sousAgent ? (await state.vueSousAgent.envoyer(text), $('prompt').value.trim() !== text) : (await mettreEnAttente()) === true;
  if (partis && !pourMoodix) question.enMots();
  else question.occuper(false);
}

/** (21/12) Le message de la saisie mis en attente au serveur : sa pastille au-dessus de la saisie, la saisie vidée. Vrai : il y attend. */
async function mettreEnAttente() {
  const talkId = state.conversationId,
    tour = turnOf(talkId),
    film = state.view !== 'studio',
    instructions = state.conversationInstructions ?? '',
    text = $('prompt').value.trim();
  // Vidée tout de suite : « Entrée » une deuxième fois n'envoie rien de plus.
  $('prompt').value = '';
  updateControls();
  // Le message d'avant n'est pas encore au serveur : celui-ci passerait devant lui.
  if (tour?.aPartir) await Promise.race([tour.recu, tour.ended]);
  // Arrêtée, ou finie sans être partie : il n'attend pas avec elle, il part juste après elle.
  if (tour?.controller.signal.aborted || (tour?.aPartir && turnOf(talkId) !== tour)) return envoyerApres(tour, talkId, text);
  let lu;
  try {
    lu = await (
      await api('tours', {
        conversationId: talkId,
        project: holderOf(talkId).projectId || state.projectId || 'inbox',
        message: { role: 'user', content: text },
        ...(film ? { film: true } : {}),
        thinking: thinkingLevel(state.thinking),
        instructions,
      })
    ).json();
  } catch (error) {
    remettreDansLaSaisie(talkId, { text });
    return notice(error.message);
  }
  if (lu?.enAttente) state.arrivees.ajouter(lu.enAttente);
  // La réponse a fini entre-temps : ce message en commence une, suivie comme celles que des messages en attente
  // relancent.
  else if (lu?.id) {
    state.arrivees.ajouter({ id: `tour-${lu.id}`, conversationId: talkId, message: { role: 'user', content: text } });
    // (21/12) Son tour encore là (il finit) : il la suit à sa fin. La réponse d'une autre conversation ne compte pas.
    if (!answering(talkId)) void suivreLaSuite(talkId);
  }
  updateControls();
  return Boolean(lu?.enAttente);
}

/**
 * Écrit juste après « Arrêter » : le message part dès que la réponse de `tour` a fini, seul (ce qu'elle rend à la saisie y
 * reste). Une autre conversation ouverte entre-temps : il attend dans la saisie de la sienne.
 */
async function envoyerApres(tour, talkId, text) {
  await tour.ended;
  await tour.relue;
  const libre = () => shownHere(talkId) && !answering(talkId);
  // (Le serveur se dit libre juste après elle. Retenu plus longtemps par autre chose, le message ne partirait pas.)
  for (let essai = 0; essai < 20 && libre() && state.sendHeld; essai++) await new Promise(fin => setTimeout(fin, 150));
  if (!libre() || state.sendHeld) return remettreDansLaSaisie(talkId, { text });
  await sendMessage({ preventDefault() {}, answer: text });
}

/**
 * (21/12) Une réponse finie avec des messages en attente : le serveur en lance une nouvelle avec eux. Ils quittent leur
 * pastille et rejoignent la conversation, et la réponse est suivie ici. Arrêtée ou en échec, rien n'est relancé : ils
 * attendent encore.
 */
async function suivreLaSuite(talkId) {
  let live = null;
  for (let essai = 0; essai < 10 && !live; essai++) {
    live = await tourVivant(api, talkId);
    if (!live) await new Promise(fin => setTimeout(fin, 200));
  }
  if (!live) {
    await state.arrivees.charger(talkId);
    // (23/12) Plus aucun n'attend : leur réponse, brève, a fini avant d'être trouvée. La conversation est relue avec elle.
    if (!state.arrivees.de(talkId).length) await readAgain(talkId, { dit: false, dessinee: false });
    return;
  }
  const partis = state.arrivees.tousPartis(talkId);
  // (21/12) Dans la page de sa conversation, montrée ou mise de côté (une autre répond peut-être à l'écran).
  if (shownHere(talkId) || asideOf(talkId))
    for (const arrivee of partis) userMessage(texteEnAttente(arrivee.message), [], [], messagesOf(talkId));
  await followServerTurn(talkId, live);
}

/**
 * (23/12) Une réponse qu'aucun message n'a lancée : la suite d'une création (« une image, puis sa vidéo », un message écrit entre les
 * deux), ou Moodix qui reprend la parole (une lecture finie, le dernier de ses agents en fond). Elle est suivie dès qu'elle se montre,
 * une fois finie la réponse que cette page suit.
 */
async function suivreLaReponseQuiVientSeule(id) {
  while (answering(id)) await turnOf(id).ended;
  if (state.saveHistory) return readAgain(id, { dit: false });
  const live = shownHere(id) && (await tourVivant(api, id));
  if (live && !answering(id)) await followServerTurn(id, live);
}

/** The verbs of a creation (lib/tasks.json): those the Studio takes are said with a turn. */
const CREATION_VERBS = [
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
  // conversation au-dessus de ce que Moodix écrit ensuite (`coupe` : un bloc neuf, rendu).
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
  // (21/12) Un sous-agent écrit à Moodix AI pendant son travail : son message, aussitôt, sous ses blocs.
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
    view.body.replaceChildren(node('div', 'message-step', 'Moodix répondra à votre prochain message.'));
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
  referencesChanged: () => void assetsUI.refresh().catch(() => {}),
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
    return citedTakes;
  },
  get contextMeter() {
    return contextMeter;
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
        (state.revisions ??= new Map()).set(conversationId, kept.revision);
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
        // Stopped here: said under what Moodix had written, as on the page that sent it.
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
 * back in the box left out, as when it is opened). (22/12) `parti: false` : le serveur n'a pas reçu le message (`content`).
 */
async function keptByServer(talkId, { output, reasoning, usedTool, nothing, complete, reste, parti, content, view, text, images, videos }) {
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
    messages = aGarder ? [...kept.messages, { role: 'user', content }] : kept.messages,
    unsent = (kept.incomplete || aGarder) && seul(messages.at(-1)),
    // (`reste` : sans réponse, il est dans le fil, pas dans la saisie ; gardé ainsi.)
    waits = unsent && !reste;
  (state.revisions ??= new Map()).set(talkId, kept.revision);
  holderOf(talkId).messages = waits ? messages.slice(0, -1) : messages;
  holderOf(talkId).archiveSnapshot = { messages: [...messages], incomplete: kept.incomplete && !(unsent && reste) };
  if (unsent && reste) await persistConversation(talkId);
  if (output || reasoning || usedTool || nothing) {
    const joined = videos.length && !images.length ? 'Une vidéo à explorer' : 'Une image à explorer';
    nameHere(talkId, conversationTitle(text).slice(0, 120) || joined);
  }
}

// (0.6.92: no « ● Studio » in the message box of the Studio's chat any more, nor what showed it.)

/**
 * Une création lancée du Studio ou d'une bobine (`bobine`) : faite tout de suite, montrée aussi dans la conversation où
 * elle a été demandée. Le serveur l'y écrit lui-même quand elle finit, réussie ou ratée ; arrêtée, il n'en reste rien.
 */
async function runInStudio(proposal, { signal, onProgress, conversationId: talkId = state.conversationId, bobine = false, bobinePlace = null }) {
  const { requestId, approvalToken, cloud } = proposal,
    arreter = () => void api('tools/cancel', { requestId }).catch(() => {});
  if (cloud && !(await accepterLePrix(proposal, signal))) {
    arreter();
    return { record: null, denied: true };
  }
  if (shownHere(talkId)) $('welcome').hidden = true;
  const view = assistantMessage(null, { host: messagesOf(talkId), talkId, aLaMain: true }),
    // (La page qui s'en va ne l'arrête pas : elle continue au serveur.)
    couper = () => state.leaving || arreter();
  signal.addEventListener('abort', couper, { once: true });
  try {
    const fin = await state.creations.duStudio({
      view,
      request: proposal,
      talkId,
      signal,
      dire: ({ texte, fraction, apercu, temps }) => onProgress(texte, fraction, apercu, temps),
      partir: async () =>
        (
          await api(
            'tools/execute',
            {
              requestId,
              approvalToken,
              permission: 'once',
              studio: true,
              trace: bobine ? 'bobine' : 'studio',
              ...(bobinePlace ? { bobine: bobinePlace } : {}),
              ...(cloud ? { cloudAgreement: cloud.agreement } : {}),
            },
            { signal },
          )
        ).json(),
    });
    if (fin.depense) return { record: null, cancelled: true, error: fin.depense };
    if (!fin.stopped) return { record: fin.record ?? null, failed: Boolean(fin.failed), error: fin.error ?? '' };
    view.article.remove();
    // Son fil finit comme avant elle : une conversation neuve retrouve son accueil.
    if (shownHere(talkId)) unsentNote();
    return { record: null, cancelled: true };
  } finally {
    signal.removeEventListener('abort', couper);
    if (shownHere(talkId)) turnActions();
    contextMeter.schedule();
  }
}

// Chaque création de la page passe par la file du serveur, qui la fait à son tour, page fermée ou non, et l'écrit dans sa
// conversation. Une création payante part tout de suite, à son prix.
state.file = fileDesCreations({ api });
const parFile = parLaFile({ api, file: state.file }),
  fileBlock = blocDeLaFile({ file: state.file, titreDe: id => titleOf(id), rater: error => notice(error.message), reprise: () => state.studio?.reprise });
const creerParLaFile = (proposal, options) => (proposal?.cloud ? runInStudio(proposal, options) : parFile.run(proposal, options));

const tokenControls = setupTokenControls($);
const computeControls = setupComputeControls($);
const temperatureControl = setupTemperatureControl($);
// The one tooltip of the page: the « ? » of the settings and of the Studio, the names of the
// controls (their titles become its tips), in one bubble (help-tips.mjs).
const helpTips = setupHelpTips(document.body);
// No list of the system (white on white in the dark room): each `<select>` shown is a menu of glass.
setupGlassSelects(document.body);
// (0.6.783) A link that leaves Moodix (« Lire » a licence, a page of Hugging Face): in the window of Moodix, where a
// link `target="_blank"` opens nothing, the server opens the browser of the system (external-links.mjs).
setupExternalLinks({
  root: document,
  inWindow: () => Boolean(document.documentElement.dataset.fenetre),
  open: href => api('links/open', { url: href }),
  failed: notice,
});
// Un chemin dans une réponse : son dossier s'ouvre (chat/chemins.mjs).
setupChemins({
  root: document,
  demander: async (chemin, ouvrir) =>
    (await api('chemins/dossier', { chemin, ouvrir, conversation: state.conversationId ?? '' })).json(),
  lieu: () => state.conversationId ?? '',
  montrer: element => helpTips.show(element),
  failed: notice,
});
// (0.6.683) Whether the page « Modèles » is set up (workflowsUI, further down): its sub-pages tell it when shown.
let workflowsReady = false;
const settingsTabs = setupSettingsTabs({
  list: $('settings-tabs'),
  onShow: name => {
    // (0.6.650) A tab chosen shows its own page, never a sub-page left open in it.
    settingsPages.open(name);
    $('settings').dataset.tab = name;
    // (0.6.685) Cloud reads its accounts each time it shows; Moodix AI takes its cards back (Cloud borrows them).
    if (name === 'cloud') void state.cloudUI?.load().catch(error => notice(error.message));
    if (name === 'ai') renderLLMList();
    // Application : les versions et la carte de cet ordinateur, lues une fois par ouverture des Paramètres.
    if (name === 'application' && $('settings').open) {
      void checkComponents();
      void loadSystemInfo();
      void modelCopies.load();
      // (Cartes graphiques) What another tab changed meanwhile (the LLM chosen).
      state.paintGraphicsCards?.();
    }
  },
  // A tab chosen while searching: the search is left for it.
  onLeaveSearch: () => settingsSearch.reset(),
});
/**
 * (0.6.650) The sub-pages, « ‹ onglet » before their title (settings-pages.mjs). « Ordinateur et moteurs » reads
 * the versions of the programs when it opens, as the tab « Mise à jour » did.
 */
const settingsPages = setupSettingsPages({
  root: $('settings-form'),
  onChange: (panel, page) => {
    helpTips.hide();
    $('settings-body').scrollTop = 0;
    $('settings').dataset.page = page;
    if (panel === 'cloud') state.cloudUI?.shown(page);
    // (0.6.790) The page of a server at an address left (another page, another tab): a new one not added is given
    // up, one of the list is saved as it is written. Nothing stays open out of sight.
    if (panel === 'ai' && page !== 'adresse' && state.remoteUI?.editing?.()) state.remoteUI.leave();
    if (panel === 'ai' && page !== 'ajout' && $('llm-add-status')) $('llm-add-status').hidden = true;
    // (0.6.791) The page of an account left (another page, another tab): an account connected elsewhere afterwards
    // (Paramètres › Cloud) leads nowhere.
    if (panel !== 'ai' || page !== 'compte') state.accountPage = null;
    // (0.6.683) « Ajouter un modèle » drawn in sight (its chips measured), the table back from a page.
    // (Before workflowsUI exists, while the page starts, there is nothing of it to draw.)
    if (panel === 'workflows' && workflowsReady) workflowsUI.pageShown(page);
    // (0.6.663) The computer, live, measured only while its page is open.
    if (panel === 'application' && !page && $('settings').open) void computerLive.open();
    else if (computerLive.running) computerLive.close();
  },
  onGo: name => settingsTabs.select(name, { focus: true }),
});
// (0.6.663) « Votre ordinateur · en direct » (computer-live.mjs).
const computerLive = setupComputerLive({ $, node, api });
const modelCopies = setupModelCopies({ $, api, notice });
/** (0.6.661) What this computer is (the names of its cards): read once a session. */
async function loadSystemInfo() {
  if (state.systemSession === state.settingsSession) return;
  state.systemSession = state.settingsSession;
  try {
    state.systemInfo = await (await api('system?brief=1')).json();
    state.paintGraphicsCards?.();
  } catch {
    /* Said again at the next opening. */
  }
}
const settingsSearch = setupSettingsSearch({
  dialog: $('settings'),
  input: $('settings-search'),
  empty: $('settings-empty'),
  title: $('settings-results'),
  results: $('settings-search-results'),
  list: $('settings-found'),
  note: $('settings-neighbours'),
  scroller: $('settings-body'),
  tabName: panel =>
    $('settings-tab-' + panel?.dataset?.settingsPanel)?.querySelector('.settings-tab-label')?.textContent || '',
  onOpen: entry => openFound(entry),
  onRefresh: searching => settingsTabs.matches(searching),
});
/**
 * (0.6.652) « Ouvrir » on a place found: its tab, its sub-page, the place itself in sight, marked a moment and
 * given the focus. `data-settings-click`: a button that opens it (« Ajouter un LLM local » for a file .gguf);
 * `data-settings-target`: the element to show when the place is a part of a page.
 */
function openFound({ item, line, panel }) {
  settingsSearch.reset();
  // (0.6.731) A place of Paramètres › Cloud, whose pages are drawn from its accounts: shown by it (cloud-settings.mjs).
  if (item.dataset.settingsCloud) {
    settingsTabs.select('cloud');
    void state.cloudUI?.reveal(item.dataset.settingsCloud);
    return;
  }
  const tab = panel?.dataset.settingsPanel,
    page = item.closest?.('[data-settings-page]')?.dataset.settingsPage || '';
  if (tab) settingsTabs.select(tab);
  // La page « llm » est celle d'un LLM, rien n'y est écrit sans lui : celui déjà ouvert, sinon celui en usage ;
  // sans LLM local, « Ajouter un LLM ».
  if (page === 'llm') {
    const known = state.detectedModels || [],
      id = [state.llmPageId, $('detected-model').value].find(value => known.some(entry => entry.id === value));
    if (!openLLMPage(id ?? known[0]?.id)) return void settingsPages.open(tab, 'ajout', { focus: true });
  } else if (tab && page) settingsPages.open(tab, page);
  const click = item.dataset.settingsClick && $(item.dataset.settingsClick);
  if (click && !click.disabled) click.click();
  const target = (item.dataset.settingsTarget && $(item.dataset.settingsTarget)) || line;
  const place = target.closest?.('.settings-row, .set-line, .field-group, .models-file-row, .history-toggle') || target;
  place.scrollIntoView?.({ block: 'center' });
  place.classList.add('is-found');
  setTimeout(() => place.classList.remove('is-found'), 1600);
  // (0.6.771, relecture de l'interface) A setting made of buttons (Watermark, Grain, a choice in segments): the one
  // chosen gets the focus, as a field does. It went to the tab before, many Tab away from the place found.
  const control = target.matches?.('input, select, textarea, button')
    ? target
    : target.querySelector?.('input:not([type="hidden"]):not(:disabled), select, textarea') ||
      target.querySelector?.('[role="radio"][aria-checked="true"], [aria-pressed="true"]') ||
      target.querySelector?.('button:not(:disabled)');
  (control || $('settings-tab-' + tab))?.focus?.({ preventScroll: true });
}
/**
 * (0.6.800) The settings save themselves (settings-autosave.mjs; their parts are given further down, once what they
 * keep is set up). A save refused is said in their notice, which a save begun again clears.
 */
const settingsAutosave = setupSettingsAutosave({
  say: error => settingsRefused(error),
  started: () => {
    $('config-error').hidden = true;
  },
  // (Réécriture en Rust) What the status of the server still says (a chat engine that did not start) is shown again
  // once the save is made: the page served by Rust follows the status on its stream of events and no longer asks it
  // every 1,2 s, which brought it back before.
  kept: () => updateControls(),
});
// Fond, éclairage, grain (the Interface tab): applied at once, and kept at once.
const interfaceUI = setupInterfaceSettings({ $, node, api, onChange: () => void settingsAutosave.schedule('room') });

// (0.6.663) Closed: the computer is no longer measured.
$('settings').addEventListener('close', () => computerLive.close());
// (21/12, les onglets en haut) The tabs of the bar of the window: made just after the navigation of the projects.
let tabsUI = null;
const projectUI = setupProjectNavigation({
  $,
  state,
  node,
  icon,
  api,
  openConversation: id => {
    requestSettingsClose(() => openInFace(id));
  },
  // (0.6.937) After the question that takes the place of its line in the panel: to the bin.
  removeConversation: item => putInBin(item),
  // A move or a deletion refused during a work, said (0.6.81).
  notice: text => notice(text),
  // The conversation open, renamed from the fil: its new name at once.
  setTitle: title => setConversationTitle(title),
  // A project renamed or deleted: the library on screen says it too.
  onChange: () => {
    if (state.view === 'library') libraryUI.render();
    // The project of a conversation not begun changed in the fil: the Studio is that conversation's,
    // its screen, its Sortie, its prompt and its inputs with it (16/11). (0.6.474) `moved`: the same conversation,
    // its prompt and its inputs kept (they were emptied as for another one).
    state.studio?.conversationChanged?.({ moved: true });
  },
  onBusy: () => updateControls(),
  onRender: () => tabsUI?.sync(),
  newTab: project => tabsUI.nouvel(project),
  says: id => tabsUI.ditDe(id),
  onMoved: (id, project) => tabsUI.deplacee(id, project),
  onProjectGone: id => {
    tabsUI.projetRetire(id);
    brouillonDuProjetRetire(id);
  },
});
/**
 * (21/12) What a tab asks of the page, its end said to the tabs (fenetre/barre.mjs, montrer): once the page is there,
 * or stayed where it was (the settings kept open, a conversation that could not be left).
 */
const inTab = act =>
  new Promise(done => {
    let asked = false;
    const back = requestSettingsClose(() => {
      asked = true;
      done(act());
    });
    Promise.resolve(back).then(() => asked || done());
  });
tabsUI = setupTabs({
  $,
  state,
  // In the face where one is (the Archives: the one before them, openInFace).
  ouvrir: id => inTab(() => openInFace(id)),
  // (« + » from the Archives: the Chat, the face of a new conversation, as the « + » of the Archives did.)
  commencer: (project, asked) => inTab(() => (asked && state.view === 'library' ? goHome(project) : openInFace(null, project))),
  renommer: (id, name) => projectUI.rename(id, name).catch(error => notice(error.message)),
  // The open tab pressed in the Archives: back to it.
  revenir: () => backFromLibrary(),
  libre: () => !projectUI.held() && !state.loadingHistory && !state.studio?.settingUp?.(),
  vignette: id => projectUI.lastPicture(id),
  derniere: async () => (await api('tools/job')).json(),
  toursEnCours: async () => (await (await api('tours')).json()).tours ?? [],
});
// (21/12, décision 10) In the window of Moodix: Ctrl+T a new tab, Ctrl+W closes the open one, Ctrl+Tab and
// Ctrl+Maj+Tab the next and the one before. In a browser, its own keys stay its own (the middle click closes there too).
document.addEventListener?.('keydown', event => {
  if (!document.documentElement.dataset.fenetre || !event.ctrlKey || event.altKey || event.metaKey || event.isComposing) return;
  const key = event.key.toLowerCase();
  if (key === 'tab') tabsUI.voisin(event.shiftKey ? -1 : 1);
  else if (key === 't' && !event.shiftKey) tabsUI.nouvel();
  else if (key === 'w' && !event.shiftKey) tabsUI.fermerOuvert();
  else return;
  event.preventDefault();
});
// What is written in a new conversation: its tab no longer gives its place to a conversation opened from the panel.
$('prompt').addEventListener('input', () => {
  tabsUI.ecrit($('prompt').value);
  if (!state.demarree) state.ecritAuDepart = $('prompt').value;
});
// Les maquettes du Chat (chat/apercu/) : leur image dans le fil, vivantes dans la vue des prises.
state.maquettes = maquettesDuChat({
  api,
  voir: (record, index, blob, autour) => assetsUI.viewOutput(record, index, blob, autour),
  notice,
  quandBouge: () => scrollToBottom(),
});
state.maquettes.versions.ecouter(conversation => assetsUI.maquettesChangees(conversation));
state.direDansLaVue = message => assetsUI.dire(message);
const assetsUI = setupAssets({
  api,
  state,
  node,
  icon,
  notice,
  onChange: () => contextMeter.schedule(),
  onBusy: () => updateControls(),
  versions: state.maquettes.versions,
  // (0.6.602) A take opened in the Archives is what the user looks at: the context of what is said to Moodix AI.
  // (0.6.811) The one its window shows, reached by ‹ › too (the first one opened stayed the one looked at).
  // (0.6.841) Opened from the Studio (a click on a take of its Prises) or from the Chat (the card of a creation)
  // too: it did not count as looked at there. `from`: the page it was opened over; `shown`, while its window shows it.
  onShown: (record, index) => {
    const output = record?.outputs?.[index ?? 0] ?? {},
      media = ['video', 'audio', 'object'].includes(record?.mediaType) ? record.mediaType : 'image';
    state.corner?.looked({
      media,
      take: Number.isInteger(output.take) ? output.take : null,
      id: record?.id ?? '',
      index: index ?? 0,
      thumb: output.thumbUrl || output.previewUrl || (media === 'image' ? output.originalUrl : '') || '',
      from: ['library', 'studio'].includes(state.view) ? state.view : 'chat',
    });
  },
  // A take opened (capture 33): where it was made, « test / Renard en pull bleu », which opens it.
  describe: record => {
    if (!record.conversationId || record.legacy || record.unsaved) return null;
    const item = (state.historyItems || []).find(entry => entry.id === record.conversationId);
    if (!item && record.conversationId !== state.conversationId) return null;
    const projectId = item?.projectId || state.projectId || 'inbox',
      project = projectId === 'inbox' ? 'Default project' : (state.projects || []).find(entry => entry.id === projectId)?.name || 'Default project';
    // (0.6.611) Its parts apart too: the window of a take writes them each in its colour.
    return {
      conversation: project + ' / ' + (item?.title || 'Nouvelle conversation'),
      project,
      title: item?.title || titleOf(record.conversationId) || 'Nouvelle conversation',
      projectId,
      open: () => requestSettingsClose(() => loadConversation(record.conversationId)),
    };
  },
  // Animer rejoint le Studio après le choix de résolution. Refaire reste dans la fenêtre.
  actions: {
    act: (record, index, id) => {
      $('original-dialog').close();
      if (id === 'turn') turnInStudio(record, index);
      else if (id === 'studio') prendreAuStudio(record, index);
      else actOnTake(record, index, id);
    },
    held: kind => windowMakeHeld(kind),
    make: (kind, record, index, options) => makeFromWindow(kind, record, index, options),
  },
  // (0.6.897, Léo le 13/12) The Distribution in the window of an image: whose image a take is, and the sheet of that
  // character or place in the panel of the window (studio.mjs, castSheet).
  cast: {
    mark: (record, index) => studioUI.castMark(indexed(record, index)),
    // (0.6.926) What a take is in the Distribution of its own project, as its tile of the Archives says it: the
    // pictogram before its number (the window reads the Distribution of the Studio's project for the rest).
    word: (record, index) => castOfTake(indexed(record, index)),
    pair: (record, index) => studioUI.castPair(indexed(record, index)),
    open: (record, index, kind, hooks) => castSheet(indexed(record, index), kind, hooks),
    close: () => studioUI.castClose(),
    leave: (record, index) => studioUI.castLeave(indexed(record, index)),
  },
});
// The library: every creation; a click shows it whole, its conversation opens it.
const libraryUI = setupLibrary({
  $,
  state,
  node,
  api,
  // `around`: the takes shown, which ‹ › of the take opened go through.
  // (0.6.811) Opened there, it is what the user looks at: said by the window itself (assetsUI, onShown).
  viewOutput: (record, index, blob, around) => assetsUI.viewOutput(record, index, blob, around),
  // « + Nouvelle conversation » of an empty project: the welcome in it, as the logo opens it.
  newConversation: id => goHome(id),
  // (0.6.625) The project the panel of filters shows alone (else every one): the logo opens a conversation in it.
  onFilter: filter => {
    state.libraryProject = filter.project;
    projectUI.render();
  },
  // (0.6.147) « Supprimer » on any take: the deletion of the Studio itself (its Sortie and its montage
  // read again), never during a generation (the server refuses it then): the bin says why.
  remove: record => studioUI.remove(record),
  // (0.6.623) Several takes chosen: deleted at once, the Studio read once.
  removeAll: records => studioUI.removeAll(records),
  busy: () => (state.work || state.generating ? 'Attendez la fin de la génération en cours pour supprimer.' : ''),
  notice,
  // (0.6.154) A bobine of the Archives: opened again in the Bobine.
  openBobine: ({ project, id }) => void openBobine(project, id),
  // (0.6.928, Léo le 14/12) A right click on a take: the menu of the Studio, its actions in the Studio of its
  // conversation (inStudioOf).
  takeMenu: (record, anchor, focus, hooks) => studioUI.takeMenu(record, anchor, focus, { ...hooks, act: run => inStudioOf(record, run) }),
  // (0.6.623) « Mettre dans une bobine »: the takes chosen at the end of the bobine of their project.
  toBobine: records => void bobineFromArchives(records),
  castOf: record => castOfTake(record),
});
/**
 * (0.6.907, Léo le 13/12 : « dans archives, t'as oublié de mettre le fait que ça soit un personnage ») What an image is
 * in the Distribution of its project, for its tile of the Archives, which show every project: the Distribution of each
 * is read once from the server (the Studio holds only that of the project in hand), again once it changed there
 * (onCast) and each time the Archives open. '' until it is read; the tiles are painted again then. Kept in
 * `state.castRead`, by project.
 */
function castOfTake(record) {
  // (0.6.920) Its project as the Archives read it, without a search through the conversations: DISTRIBUTION of the
  // Archives asks it of every take.
  const project = record.projectId || (state.historyItems || []).find(item => item.id === record.conversationId)?.projectId || 'inbox',
    castRead = (state.castRead ??= new Map());
  let read = castRead.get(project);
  if (!read) {
    castRead.set(project, (read = { members: null }));
    void api(`distribution/${encodeURIComponent(project)}`)
      .then(answer => answer.json())
      .then(
        answer => (read.members = Array.isArray(answer?.members) ? answer.members : []),
        () => (read.members = []),
      )
      .then(() => castRead.get(project) === read && libraryUI.castChanged());
  }
  return castWord(memberOfTake(read.members, record));
}
/** « Ouvrir dans le Studio » : la prise sur son écran, avec ce qui l'a faite. */
const prendreAuStudio = (record, index) => inStudioOf(record, () => studioUI.show(indexed(record, index)));
// Une prise dans le fil (chat/creations/) : son image, son nom dedans, ses gestes dessous.
const poserLaPrise = prisesDuFil({
  api,
  ouvrir: (record, index) => assetsUI.viewOutput(record, index),
  menu: (record, index, anchor) =>
    state.studio?.takeMenu?.(indexed(record, index), anchor, anchor, { act: run => inStudioOf(record, run), gone: () => rerender(state.conversationId) }),
  poserLesGestes: gestesDesPrises({
    api,
    agir: gesteDuFil,
    versStudio: prendreAuStudio,
    empeche: id => (id === 'animate' ? windowMakeHeld('animate') : ''),
  }),
});
// The takes a reply names (« la prise 12 », « #ref4 »), small under its words; a click opens one.
const citedTakes = setupCitedTakes({
  poserLaPrise,
  load: () => projectTakes(),
  project: () => state.projectId || 'inbox',
  references: () => projectReferences(),
  viewOutput: (record, index, blob, around) => assetsUI.viewOutput(record, index, blob, around),
});
// (0.6.623) A take shown in its window over the Archives: its star, its opinion, a take made from it (Refaire, Animer)
// are said by the sheet once the window closes, read again.
$('original-dialog').addEventListener('close', () => {
  if (state.view === 'library') void libraryUI.refresh();
});
function animateTake(record, index = record.outputIndex ?? 0) {
  if (!record.conversationId || record.resource || windowMakeHeld('animate')) return false;
  // (19/12) A failure the Studio already says under its screen (makeFromWindow, `shown`) has no banner besides: it
  // was said three times at once, with the pill of the bar.
  void makeFromWindow('animate', record, index).catch(error => error.shown || notice(error.message));
  return true;
}
/**
 * (0.6.256, lot 4 of the Studio) A button of a take: Agrandir and Interpoler prepare their page in the Studio, as
 * « Changer la caméra » does (the take in hand, its button waits there); the others as in the thread (gesteDuFil).
 */
function actOnOutput(record, index, action) {
  if (CAST_KINDS[action]) return castInWindow(record, index, CAST_KINDS[action]);
  if (action !== 'upscale' && action !== 'interpolate') return gesteDuFil(record, index, action);
  // (0.6.260) The Studio making a take: said where the button was pressed, and the page stays (it went to the
  // Studio, where nothing happened and nothing said why).
  const busy = studioUI.finishBlocked?.();
  if (busy) return void notice(busy);
  return closeChat()
    .then(() => revealStudio())
    .then(() => studioUI.finish(record, action));
}
/** An action on a take of the Pellicule: in its conversation, opened first (as from the chat). */
function actOnTake(record, index, action) {
  // (22/12) Au-dessus du Chat, comme sous la prise dans le fil.
  if (state.view === 'chat' && shownHere(record.conversationId) && !CAST_KINDS[action]) {
    if (mediaDialog.open) mediaDialog.close();
    return void gesteDuFil(record, index, action);
  }
  // (0.6.474) Animer and Prolonger pressed in the Studio (the viewer of its Sortie) or in the Archives: the gesture
  // of the Studio, as the buttons of its screen make it (actInStudio). From the Studio in the conversation shown, as
  // its screen (its Sortie shows the takes of the whole project); from the Archives in the take's, opened first, as
  // for Agrandir. Through the Chat, a line was written in its box, out of sight from the Studio, once more at each
  // press, and the Studio went to the newest take of the conversation. Pressed over the Chat, that line, as before.
  const chat = state.view === 'chat' || document.body.dataset.chat === 'open',
    studio = !chat && (action === 'animate' || action === 'extend');
  // (0.6.596) The take shown in the viewer, not the first of its run: the second picture of a batch was animated
  // as its first. The Studio reads it as `outputIndex` (public/studio.mjs, outputSource).
  if (index > 0 && record.outputIndex !== index) record = { ...record, outputIndex: index };
  if (studio && state.view === 'studio') return void actInStudio(record, action);
  // (0.6.260) Agrandir and Interpoler go to the Studio: not through the Chat (shown for a moment between the
  // Archives and the Studio), and not at all while the Studio makes a take (said here).
  const finish = action === 'upscale' || action === 'interpolate',
    busy = finish || studio ? studioUI.finishBlocked?.() : '';
  if (busy) return void notice(busy);
  const act = () => (studio ? actInStudio(record, action) : actOnOutput(record, index, action));
  if (!record.conversationId || record.conversationId === state.conversationId) {
    if (!finish && !studio) showChat();
    return void act();
  }
  requestSettingsClose(async () => {
    await loadConversation(record.conversationId);
    if (state.conversationId === record.conversationId) await act();
  });
}
/**
 * (0.6.474) Animer or Prolonger of a take, made by the Studio as its screen makes it (studioUI.act): held, said
 * where the button was pressed, and the page stays, as for Agrandir (0.6.260).
 */
function actInStudio(record, action) {
  // Animer of an image: the Studio on screen, the prompt written by Moodix AI from the image, made at once in Vidéo. With
  // a chat model that does not see images, the page Vidéo with the image as its start, to write by hand.
  if (action === 'animate' && animateTake(record)) return;
  const busy = studioUI.finishBlocked?.();
  if (busy) return void notice(busy);
  return closeChat()
    .then(() => revealStudio())
    .then(() => studioUI.act(record, action));
}
/**
 * (0.6.612) « Changer la caméra » of an image, from the window of a take: in the Studio of its conversation (opened
 * first, as for Prolonger), the model that shows it from another angle in hand, its ball open (studioUI.turn).
 */
function turnInStudio(record, index) {
  if (index > 0 && record.outputIndex !== index) record = { ...record, outputIndex: index };
  inStudioOf(record, () => studioUI.turn(record));
}
/**
 * `run` in the Studio of the conversation of `record`, on screen: its conversation opened first when it is another
 * one, refused with why while the Studio makes a take. (0.6.928) Also the actions of the menu of a take asked from the
 * Archives (a right click there).
 */
function inStudioOf(record, run) {
  const busy = studioUI.finishBlocked?.();
  if (busy) return void notice(busy);
  const go = () =>
    closeChat()
      .then(() => revealStudio())
      .then(() => run());
  if (!record.conversationId || record.conversationId === state.conversationId) return void go();
  requestSettingsClose(async () => {
    await loadConversation(record.conversationId);
    if (state.conversationId === record.conversationId) await go();
  });
}
/** (0.6.843) What « Personnage » and « Lieu » of an image make of it in the Distribution of its project. */
const CAST_KINDS = { person: 'character', place: 'place' };
/** A take as its output `index` (the second image of a creation is a take of its own). */
const indexed = (record, index) => (index > 0 && record.outputIndex !== index ? { ...record, outputIndex: index } : record);
/**
 * (0.6.843, « Pas assez mis en valeur ») « En faire un personnage », « En faire un lieu » of an image, asked from its
 * menu in the Studio or its card of the Chat (0.6.924: no more from its tile). (0.6.897, Léo le 13/12) Its window opens, the sheet
 * of the character or of the place in its panel at the right; it was the Studio, the Distribution beside the Prises.
 */
function castInWindow(record, index, kind) {
  void Promise.resolve(assetsUI.viewOutput(record, index)).then(() => assetsUI.castShown(kind));
}
/**
 * (0.6.897) The sheet of the character or of the place an image is, for the window of that image. The Distribution is
 * that of the project in hand: the conversation of a take of another project is opened first, behind the window.
 */
async function castSheet(record, kind, hooks) {
  const item = (state.historyItems || []).find(entry => entry.id === record.conversationId),
    elsewhere = item && record.conversationId !== state.conversationId && (item.projectId || 'inbox') !== (state.projectId || 'inbox');
  if (elsewhere) {
    await loadConversation(record.conversationId, { behind: true });
    if (state.conversationId !== record.conversationId) return null;
  }
  return studioUI.castSheet(record, kind, hooks);
}
/** (0.6.612) Whether the chat model sees images: its projector of vision, or its connection (remote-llm-ui.mjs). */
const seesImages = () =>
  state.status?.remote ? state.status.remote.vision === true : Boolean(state.config?.projectorPath);
/** What « Animer » and « Refaire » wait for: an answer, a creation, the chat model coming back to the card. */
const windowMakeWaits = () =>
  Boolean(
    state.generating || state.status?.toolJob || state.work || state.preparing || state.loadingHistory || state.studio?.holds?.(),
  );
/**
 * (0.6.612) Why « Animer » or « Refaire » of the window of a take cannot be pressed, '' when it can. (Léo, 16/12: « on
 * doit pouvoir cliquer dessus instantanément, quitte à ce que ça se mette dans une file d'attente ») Never because of
 * what is under way: pressed, it waits its turn (makeFromWindow). Animer asks a chat model that sees images.
 */
function windowMakeHeld(kind) {
  if (state.updating || state.closingApp) return 'Attendez la fin de l’opération en cours.';
  if (kind === 'animate' && !seesImages())
    return 'Le modèle de chat ne voit pas les images : choisissez-en un qui les voit pour animer.';
  return '';
}
// La résolution est choisie avant de quitter la prise. Annuler laisse la fenêtre en place.
const ANIMATE_KEY = 'moodix-animer-resolution';
async function askAnimateResolution() {
  const chosen = await askMenu({
    node,
    anchor: document.activeElement,
    label: 'Résolution de la vidéo',
    chosen: localStorage.getItem(ANIMATE_KEY) || '720p',
    choices: [
      { id: '480p', label: '480p · rapide' },
      { id: '720p', label: '720p' },
      { id: '1080p', label: '1080p · plus long' },
    ],
  });
  if (chosen) localStorage.setItem(ANIMATE_KEY, chosen);
  return chosen;
}
async function makeFromWindow(kind, record, index, { onProgress = () => {} } = {}) {
  const held = windowMakeHeld(kind);
  if (held) throw Error(held);
  // Animer: its resolution first (it was always made as a small draft), the last one chosen under the keys.
  const animate = kind === 'animate';
  const resolution = animate ? await askAnimateResolution() : '';
  if (animate && !resolution) return null;
  const talkId = record.conversationId;
  if (!talkId) throw Error('Cette prise n’est dans aucune conversation.');
  if (animate && $('original-dialog').open) $('original-dialog').close();
  // Its turn: what is under way ends first, the page stays free meanwhile.
  for (let said = false; windowMakeWaits(); said = true) {
    if (!said) {
      if (animate) notice('En attente…');
      else onProgress('En attente…', null);
    }
    if (state.closingApp) return null;
    await new Promise(resolve => setTimeout(resolve, 300));
  }
  if (!shownHere(talkId)) {
    await loadConversation(talkId);
    if (!shownHere(talkId)) throw Error('Ouvrez d’abord la conversation de cette prise.');
  }
  if (!(await mayBeginBeside())) return null;
  // (21/12) Une création : une à la fois (state.creating).
  state.creating = state.generating = true;
  const project = state.projectId || 'inbox';
  const work = beginWork(animate ? 'studio' : 'action', talkId);
  // Préparée ici : une page rechargée avant que le serveur l'ait ne la ferait pas.
  if (work) work.aPartir = true;
  state.controller = new AbortController();
  const signal = state.controller.signal;
  turnActions();
  updateControls();
  let following = false;
  try {
    if (animate) {
      await closeChat();
      await revealStudio();
      if (signal.aborted || !shownHere(talkId)) return null;
      following = studioUI.followAgain(null, { animate: { record, index } });
      if (!following) throw Error(studioUI.finishBlocked() || 'Attendez la fin de la génération en cours.');
      onProgress = studioUI.follow;
      onProgress('Moodix AI regarde l’image…', null);
      await waitForModel(api, signal, status => {
        state.status = status;
        updateControls();
      });
    }
    let proposal = await (
      await api(
        animate ? 'tools/animate' : 'tools/remake',
        { conversationId: talkId, project, id: record.id, ...(index ? { index } : {}) },
        { signal },
      )
    ).json();
    if (proposal.missing)
      throw Error(`${proposal.workflowName || 'Son modèle'} n’est pas sur cet ordinateur : téléchargez-le d’abord.`);
    const edits = resolution ? await studioUI.resolutionEdits(proposal, resolution) : null;
    if (edits)
      proposal = await (
        await api('tools/revise', { requestId: proposal.requestId, approvalToken: proposal.approvalToken, edits }, { signal })
      ).json();
    if (following) studioUI.followRequest(proposal);
    // Dans la file, le serveur la garde ; un service, lui, la reçoit aussitôt.
    const partie = () => work && (work.aPartir = false);
    if (proposal.cloud) partie();
    const result = await creerParLaFile(proposal, { signal, conversationId: talkId, project, onProgress, onQueued: partie });
    if (following) {
      following = false;
      await studioUI.settled(result);
    }
    if (result.record || result.failed) state.status = await (await api('status')).json();
    if (result.record) return result.record;
    if (result.cancelled || signal.aborted) return null;
    // Animer: the Studio, which followed it, said its failure under its screen (settled).
    throw Object.assign(Error(result.error || 'La génération a échoué.'), { shown: animate });
  } catch (error) {
    if (following) {
      await studioUI.settled({ error: signal.aborted ? 'Génération arrêtée.' : error.message });
      error.shown = true;
    }
    if (signal.aborted) return null;
    throw error;
  } finally {
    state.creating = false;
    syncGenerating();
    state.controller = null;
    endWork(work);
    if (!animate) state.studio?.invalidate?.();
    turnActions();
    updateControls();
  }
}
// (0.6.452) The dictation (public/dictation.mjs): its microphone at the left of « Envoyer », and in the Studio and
// the Bobine, which it is handed to. While it listens or writes, nothing is sent (updateControls).
state.dictation = setupDictation({ api, icon, icone, vif, avancer, notice });
// (0.6.455) Its box holds the draft of the conversation shown: another one opened during « Transcription… », the words
// are said rather than written in its draft.
state.dictation.adopt($('dictate'), 'chat', {
  scope: () => leftKey(state.conversationId, state.projectId),
  away: dictatedAway,
  garder: dicteeGardee,
});
state.dictation.watch(() => {
  // Ses mots s'écrivent, et le message part s'il le doit, juste après sa fin : une question ne prend la place de la saisie qu'ensuite.
  if (state.dictation.busy('chat')) state.dicte = true;
  else if (state.dicte) setTimeout(() => ((state.dicte = state.dictation.busy('chat')), updateControls()));
  updateControls();
});
// Paramètres › Moodix AI › Dictée: its model at once, and its settings too since 0.6.800 (dictation-settings.mjs).
const dictationUI = setupDictationSettings({
  $,
  node,
  api,
  dictation: state.dictation,
  onChange: () => void settingsAutosave.schedule('dictation'),
});
$('settings').addEventListener('close', () => dictationUI.close());
// Paramètres › Application › Cartes graphiques (graphics-cards-ui.mjs): kept with the preferences at each choice.
const graphicsUI = setupGraphicsCards({ $, node, icon, api, onChange: () => void settingsAutosave.schedule('gpus') });
/**
 * What the block of the cards shows depends on: the cards read (/api/system, once a session of the settings), where
 * the LLM in use runs (a service, a server at an address, or here with its « Où il tourne »), and whether the generation runs here by default (the table of the usages the settings read at
 * their opening, Paramètres › Modèles). Drawn again with them, while the settings are open.
 */
function paintGraphicsCards() {
  if (!$('settings')?.open) return;
  const remote = state.status?.remote,
    active = (state.detectedModels || []).find(item => item.id === $('detected-model')?.value);
  graphicsUI.show({
    cards: namedCards(state.systemInfo?.gpus),
    llm: {
      place: remote ? (remote.leaves === false ? 'address' : 'cloud') : 'local',
      gpuLayers: Number.isInteger(state.config?.gpuLayers) ? state.config.gpuLayers : 999,
      // The groups of cards enough for the LLM in use (/api/models).
      enough: active && llmServerId(active) === state.llmActiveId ? state.llmCards : null,
    },
    generation: { place: generationPlace(workflowsUI.capabilities?.()) },
  });
}
// Asked through the state, as the Studio is: from here on, and never by a piece of the page that runs without it.
state.paintGraphicsCards = paintGraphicsCards;
const studioUI = setupStudio({
  api,
  node,
  icon,
  notice,
  oublierAvis,
  // (0.6.907) The Distribution of the project in hand changed: read again for the tiles of the Archives.
  onCast: () => {
    state.castRead?.delete(state.projectId || 'inbox');
    libraryUI.castChanged();
  },
  dictation: state.dictation,
  assets: assetsUI,
  viewOutput: (record, index) => assetsUI.viewOutput(record, index),
  // (Léo, 22/12) Les Archives sur ce seul projet : sa ligne signalée, la colonne des filtres ouverte.
  showArchives: project => goTo('library', () => showLibrary({ project, signal: true })),
  castInWindow: (record, index, kind) => castInWindow(record, index, kind),
  waitForModel: (...args) => waitForModel(...args),
  // A chat answer in progress keeps the model: the Studio waits for it.
  gpuBlocked: () => Boolean(state.status.toolJob?.blocked),
  missingFolder: () => state.status.modelsFolderMissing || '',
  // (0.6.456) Why the generation that held it failed: said under the screen of the Studio.
  gpuError: () => (state.status.toolJob?.blocked ? state.status.toolJob.error || '' : ''),
  // (0.6.463) Its take made and kept all the same: the Studio does not say « Échec » then.
  gpuMade: () => Boolean(state.status.toolJob?.blocked && state.status.toolJob.record),
  mark: () => moodixMark()[0],
  recoverGPU: () => recoverGPU(),
  // (0.6.466) `own`: asked for what follows a take of the Studio (its next try, the next request of its queue), which
  // the work of the page is: not held by it, wherever the page is meanwhile.
  blocked: (own = false) =>
    (own ? '' : workHeld()) ||
    (state.generating || (state.status.busy && !state.sousAgents.enFond())
      ? 'Attendez la fin de la réponse en cours.'
      : state.preparing || state.loadingHistory || state.updating || state.closingApp
        ? 'Attendez la fin de l’opération en cours.'
        : ''),
  // (0.6.81) Its creations by hand are works of the page, followed wherever the user goes; a
  // conversation not named yet is named in the miniature by the prompt, as it will be (runInStudio).
  // (0.6.90) Without the history, a creation begun beside the conversation set aside asks first.
  mayBegin: () => mayBeginBeside(),
  onWork: (id, prompt) =>
    id
      ? beginWork('studio', id, prompt ? conversationTitle(String(prompt)).slice(0, 120) : '')
      : endWork(state.work?.kind === 'studio' ? state.work : null),
  // Why « Générer » is greyed: a work in another conversation, or Moodix answering in this one
  // (its proposals set in the Studio are answered there, they hold it).
  // (21/12) Sa réponse est dans le registre des tours (answering), plus dans state.work.
  elsewhere: () =>
    workHeld() ||
    (((state.work && shownHere(state.work.conversationId)) || answering()) && !state.studio?.holds?.()
      ? state.status.toolJob
        ? 'Génération en cours dans cette conversation : attendez sa fin.'
        : 'Moodix répond : attendez la fin de sa réponse.'
      : ''),
  paying: () => (payingJob() ? 'Une création payante est en cours : attendez sa fin.' : ''),
  nameOf: id => titleOf(id),
  // The pointer of Moodix AI sets the Studio: the places of the page wait for it (2 to 3 s).
  onLock: () => updateControls(),
  onChange: () => refreshStatus(),
  conversation: () => state.conversationId,
  // The Sortie of the Studio shows the creations of the whole project.
  project: () => state.projectId || 'inbox',
  ensureConversation: async () => (state.conversationId ||= state.createdHere = crypto.randomUUID()),
  run: creerParLaFile,
  // (0.6.602) Over the Studio, the small window stays open: the Studio is seen beside it.
  reveal: () =>
    state.view === 'studio' && document.body.dataset.chat === 'open'
      ? Promise.resolve()
      : closeChat().then(() => revealStudio()),
  // (21/12) Le tour de la conversation montrée d'abord (registre des tours), sinon comme avant.
  stopTurn: () => (turnOf(state.conversationId)?.controller ?? state.controller)?.abort(),
  afterMove,
  // (0.6.602, l'atelier, étape 2) A take made, said by the pill of the conversation in the bar; what the user looks at,
  // the context of what is said.
  onAnimate: animateTake,
  onMade: record => state.corner?.made(record),
  onLooked: looked => state.corner?.looked(looked && { ...looked, from: 'studio' }),
  // (0.6.811) Its screen changed: what was looked at is on it, or no longer (its picture under a grey veil).
  onScreen: () => state.corner?.screen(),
  // (0.6.841) A take deleted (the Prises, the Archives, its window): no longer the one looked at.
  onRemoved: record => state.corner?.removed(record),
  // (0.6.540) « ‹ Chat » of the summary of a proposal: back to its conversation.
  // (0.6.552) The answer to the question of Moodix AI over « Générer »: a message of the conversation, alone (0.6.558).
  answer: text => answerQuestion(text),
  // A mode chosen while the Studio is not on screen: the Studio opens, in that mode.
  openStudio: () => showStudio(),
  // A take of its Chat being made (0.6.96): in the Studio of that conversation, its screen and its settings.
  // (21/12) Celle de la réponse de la conversation montrée (son tour).
  making: () => turnOf(state.conversationId)?.take ?? null,
  // (0.6.253) « Générer » greyed and pressed: its bubble at once.
  sayTip: element => helpTips.show(element),
  // La file des créations du serveur, commune au Chat, au Studio et aux bobines, et son bloc en tête des Prises.
  file: state.file,
  unknown: () => parFile.inconnue(),
  queueBlock: () => fileBlock,
});
state.studio = studioUI;
state.file.ecouter(() => state.studio.fileChanged());
const workflowsUI = setupNativeWorkflows({
  api,
  state,
  node,
  notice,
  onRequestClose: () => requestSettingsClose(),
  onChange: () => refreshStatus(),
  onSettingsBusyChange: busy => {
    state.generationSettingsWorking = busy;
    updateControls();
    // (0.6.800) A folder just chosen by « Localiser » (it writes its field itself): kept at once.
    if (!busy) void keepSetting('generation');
  },
  // (0.6.784) « Télécharger » of a model behind a Hugging Face account, no token kept (and « Coller un jeton », its
  // step 1): the tab Cloud, its list, Hugging Face lit. Never a sub-page of Cloud one did not go through.
  onGoToken: why => openCloudLit('huggingface', why),
  onHelpChange: target => helpTips.refresh(target),
  // (0.6.680) The pages of the tab « Modèles » (models-ui.mjs): the page of a model, « Modèles cloud ».
  // (0.6.802) Its pages lead their own way back (« ‹ Modèles », « ‹ Krea 2 »): no way kept for them by the frame.
  onShowPage: page => settingsPages.open('workflows', page, { way: false }),
  // (0.6.784) « Modèles cloud » with no account that creates: the tab Cloud, its list, what adds an account lit.
  onGoAccounts: why => openCloudLit('add', why),
  onDownloaded: () => void state.studio?.workflowsSaved?.(),
});
workflowsReady = true;
/** La conversation `id` dessinée de nouveau, telle que la page l'a ; mise de côté, à son retour. */
function redessiner(id) {
  const aside = asideOf(id);
  if (aside) aside.redraw = true;
  else if (state.conversationId === id) rerender(id);
}
/**
 * Le serveur a écrit une création dans la conversation `id`, à sa révision `revision` : `ajoutes`, celle qu'on a lancée à la
 * main, à la fin ; `remplace`, le résultat d'un appel qui attendait dans la file, ou refait ; `retire`, l'appel de celle qu'on a
 * retirée de la file : ses messages s'en vont. Redessinée quand son cadre n'est pas déjà là. La note d'une remise
 * (chat/remettre.mjs), dite aussi par la réponse du serveur, n'entre qu'une fois et ne se voit pas.
 */
async function ecriteAuServeur(id, { revision, ajoutes, remplace, retire }) {
  const talk = holderOf(id);
  if (talk !== state && talk !== asideOf(id)) return;
  const appel = retire ?? remplace?.tool_call_id ?? ajoutes.findLast(message => message.tool_call_id)?.tool_call_id,
    deja = (talk.messages ?? []).some(message => message.role === 'tool' && message.tool_call_id === appel);
  // (Lue entre-temps au serveur, elle l'a déjà.)
  if (ajoutes.length && deja) return;
  const revisions = (state.revisions ??= new Map()),
    note = ajoutes.length > 0 && ajoutes.every(estUneNote);
  if (note) void state.remises?.relire(id, revision);
  if (note && Number.isInteger(revision) && revisions.get(id) >= revision) return;
  if (Number.isInteger(revision)) {
    // Autre chose s'y est écrit que cette page n'a pas : elle garde la révision qu'elle a lue, et la relit (à la fin de la
    // réponse qu'elle y suit, si celle-ci ne l'a pas déjà fait).
    if (revisions.get(id) < revision - 1) {
      void Promise.resolve(turnOf(id)?.ended).then(() => revisions.get(id) < revision && readAgain(id, { dit: false }));
      if (note) return;
    } else revisions.set(id, revision);
  }
  const place = messages => messages.findIndex(message => message.tool_calls?.some(un => un.id === appel)),
    ligne = ajoutes[0] ?? talk.messages?.[place(talk.messages) - 1],
    avec = messages => {
      if (remplace) return messages.map(message => (message.role === 'tool' && message.tool_call_id === appel ? { ...message, ...remplace } : message));
      if (retire) {
        const rang = place(messages);
        return rang < 1 ? messages : messages.filter((message, index) => index !== rang - 1 && index !== rang && message.tool_call_id !== appel);
      }
      // Le dernier message, revenu dans la saisie sans être parti, reste le dernier ; devant une note, resté sans réponse aussi (comme
      // au serveur, `ajouter_une_note`).
      const seul = messages.at(-1)?.role === 'user' && !messages.at(-1).internal && (note || messages.length > (talk.messages?.length ?? 0)) ? messages.slice(-1) : [];
      return [...messages.slice(0, messages.length - seul.length), ...ajoutes, ...seul];
    },
    garde = talk.archiveSnapshot && { ...talk.archiveSnapshot, messages: avec(talk.archiveSnapshot.messages) };
  talk.messages = avec(talk.messages ?? []);
  if (garde) talk.archiveSnapshot = garde;
  if (note || state.creations.recu(appel, remplace ?? ajoutes.at(-1)) || state.films.aSaPrise(id, ligne)) return;
  await turnOf(id)?.ended;
  redessiner(id);
}
/**
 * The conversation shown, drawn again from its messages (a result written meanwhile): its views by place. `live` : le tour que
 * le serveur y conduit encore.
 */
function rerender(id, { live = null } = {}) {
  if (!shownHere(id)) return null;
  // Remonté dans le fil, ce qu'on y lit reste sous les yeux.
  const place = placeDuFil($('chat-area'), $('messages'), state.stickToBottom);
  $('messages').replaceChildren();
  citedTakes.forget();
  const views = renderTranscript(state.messages, false, { live });
  turnActions();
  // (Its message unsent said where the thread ends, 0.6.103.)
  unsentNote();
  if (!live) sansReponse(id);
  if (!remettreLaPlace($('chat-area'), $('messages'), place)) scrollToBottom();
  return views;
}
// La page rechargée revient où elle était (fenetre/retour.mjs).
const retour = retourALOnglet({
  etat: () => ({ conversationId: state.conversationId, projectId: state.projectId || 'inbox', view: state.view }),
  connue: id => (state.historyItems ?? []).some(item => item.id === id),
  projetConnu: id => (state.projects ?? []).some(project => project.id === id),
  ouvrir: id => loadConversation(id),
  choisirLeProjet: id => {
    state.projectId = id;
    projectUI.render();
  },
  montrer: lieu => ({ studio: showStudio, bobine: showBobine, library: showLibrary })[lieu]?.(),
  studio: () => state.studio,
});
// (0.6.469) Shown again as it was left (the browser kept it): it is here again, its requests are its own again.
window.addEventListener('pageshow', event => {
  if (!event.persisted) return;
  state.leaving = false;
  state.studio?.leaving?.(false);
});
window.addEventListener('pagehide', () => {
  // (0.6.469) The page goes away (reloaded, closed): from here its requests fail by themselves. What they asked for
  // goes on at the server: nothing is cancelled nor taken back for it.
  state.leaving = true;
  // (0.6.470) The queue of the Studio kept in this tab stays as it is now.
  state.studio?.leaving?.(true);
  retour.garder();
  // The generation this tab started: another tab may follow it at once (0.6.86); reloaded, this
  // same tab follows it again.
  if (state.token && state.status?.toolJob?.owner === TAB)
    void fetch('/api/tools/leave', {
      method: 'POST',
      keepalive: true,
      headers: { Authorization: `Bearer ${state.token}`, 'Content-Type': 'application/json', 'X-Moodix-Tab': TAB },
      body: '{}',
    }).catch(() => {});
});

// (0.6.800) The settings close at once, nothing asked (settings-guard.mjs): the field in hand is kept first.
const settingsGuard = setupSettingsGuard({
  dialog: $('settings'),
  close: () => {
    keepFieldInHand();
    $('settings').close();
  },
});
/**
 * (0.6.800) What the settings keep, part by part (settings-autosave.mjs), each by the route that kept it at
 * « Enregistrer ». The server refuses as before what cannot change now (a creation or an answer under way, the model
 * running), and the page greys it before (updateControls): refused all the same, a part goes back to what is kept.
 */
settingsAutosave.part('instructions', {
  dirty: () => $('global-instructions').value !== (state.globalInstructions || ''),
  async save() {
    const sent = $('global-instructions').value;
    await keepSettings({ instructions: sent });
    // As the server keeps them, unless more was typed meanwhile.
    if ($('global-instructions').value === sent) $('global-instructions').value = state.globalInstructions || '';
  },
  revert() {
    $('global-instructions').value = state.globalInstructions || '';
  },
});
settingsAutosave.part('engine', {
  dirty: () => $('engine-path').value.trim() !== (state.config.enginePath || ''),
  async save() {
    const sent = $('engine-path').value;
    await keepSettings({ config: { ...state.config, enginePath: sent } });
    if ($('engine-path').value === sent) $('engine-path').value = state.config.enginePath || '';
  },
  revert() {
    $('engine-path').value = state.config.enginePath || '';
  },
});
settingsAutosave.part('generation', {
  dirty: () => JSON.stringify(workflowsUI.values()) !== state.generationKept,
  async save() {
    const sent = JSON.stringify(workflowsUI.values()),
      before = JSON.parse(state.generationKept || '{}'),
      // Ce qui a changé ici, seul : un dossier changé dans une autre fenêtre reste ce qu'il y est devenu.
      changed = Object.entries(JSON.parse(sent)).filter(([key, value]) => before[key] !== value),
      saved = await keepSettings({ generation: Object.fromEntries(changed) });
    state.generationKept = sent;
    // Its fields as the server keeps them (a path without its quotes), unless one changed meanwhile.
    if (!$('settings').open || JSON.stringify(workflowsUI.values()) !== sent) return;
    workflowsUI.saved(saved);
    state.generationKept = JSON.stringify(workflowsUI.values());
  },
  revert() {
    workflowsUI.saved({ generation: state.generation });
    state.generationKept = JSON.stringify(workflowsUI.values());
  },
});
settingsAutosave.part('llm', {
  dirty: () => llmChoiceChanged() || modelEditorDirty(),
  save: saveLLM,
  revert: showKeptLLM,
  say: llmRefused,
});
settingsAutosave.part('llm-memory', {
  dirty: () => Object.keys(state.llmDrafts || {}).length > 0,
  save: saveLLMMemory,
  revert: showKeptLLMMemory,
});
// The room and the watermark (Interface, Génération), with the other preferences.
settingsAutosave.part('room', {
  dirty: () => interfaceUI.dirty(),
  save: () => interfaceUI.save(),
  revert: () => interfaceUI.revert(),
});
// (0.6.452) The language and the words of the dictation; its microphone, in this browser.
settingsAutosave.part('dictation', {
  dirty: () => dictationUI.dirty(),
  save: () => dictationUI.save(),
  revert: () => dictationUI.revert(),
});
// Where each engine runs (Application › Cartes graphiques), with the other preferences: kept during a creation too.
settingsAutosave.part('gpus', {
  dirty: () => graphicsUI.dirty(),
  save: () => graphicsUI.save(),
  revert: () => graphicsUI.revert(),
});
// The fields kept when they are left and at Entrée; the field in hand when the settings close. (The switches and the
// folders of the generation: GENERATION_FOLDERS, beside updateControls.)
const settingsFields = watchSettingsFields(
  [
    [$('global-instructions'), 'instructions'],
    ...GENERATION_FOLDERS.map(id => [$(id), 'generation']),
    [$('llm-name'), 'llm'],
    [$('model-path'), 'llm'],
    [$('projector-path'), 'llm'],
    [$('gpu-layers'), 'llm-memory'],
  ],
  name => (name === 'llm-memory' ? keepLLMMemory() : void keepSetting(name)),
  { page: document },
);
// « Détecter » writes its field itself: kept once it did.
for (const id of GENERATION_FOLDERS)
  $(id + '-detect')?.addEventListener?.('click', () => queueMicrotask(() => void keepSetting('generation')));
// The APIs of Paramètres › Moodix AI, beside the local LLMs (remote-llm-ui.mjs).
state.remoteUI = setupRemoteModels({
  $,
  api,
  node,
  icon,
  // A connection chosen, saved or removed: the model of the chat changes, and its top bar with it.
  onStatus: status => {
    if (status) state.status = status;
    contextMeter.schedule();
    updateControls();
    // Another provider, another list of models in the bar of the chat.
    void state.modelChoice?.refresh();
  },
  onChange: () => {
    renderLLMList();
    // (0.6.685) The same cards, in the page of an account of Paramètres › Cloud; (0.6.730) its accounts follow.
    state.cloudUI?.changed?.();
    // (21/12) Les Autorisations : une pastille par fournisseur connecté.
    state.autorisations?.peindre();
    // The editor of a server at an address added, given up or left: back where it was opened from.
    if (settingsPages?.page?.('ai') === 'adresse' && !state.remoteUI?.editing?.()) addressLeft();
    // (0.6.791) The page of an account of Moodix AI follows: its fiche drawn again, or left once it is connected.
    accountPageChanged();
  },
  // The icon Réglages of a service in « Vos LLM »: its fiche, in a sub-page of Moodix AI (0.6.791; before, the page
  // of its account in Paramètres › Cloud, another tab) ; of a server at an address: its editor, in its sub-page.
  onAccount: id => openAccountPage(id),
  onAddress: item => {
    $('api-remove').hidden = !item;
    state.addressItem = item;
    // (0.6.790) Where its page is opened from: « ‹ » names that place and leads back there (Ajouter un LLM, a page
    // of Cloud), never to a page not passed by.
    if (settingsPages?.page?.('ai') !== 'adresse') {
      const from = state.fromCloud || (settingsPages?.page?.('ai') === 'ajout' ? 'ajout' : ''),
        place = from?.cloud ? 'Cloud' : from === 'ajout' ? 'Ajouter un LLM' : 'Moodix AI';
      state.addressFrom = from;
      $('api-back-name').textContent = place;
      $('api-back').title = 'Revenir à ' + place;
      $('api-back').setAttribute('aria-label', 'Revenir à ' + place);
    }
    state.fromCloud = null;
    settingsPages?.open?.('ai', 'adresse');
    // Its « ‹ » has the focus, as in every sub-page (a new server: its address, remote-llm-ui.mjs).
    $('api-back').focus({ preventScroll: true });
  },
  // Added: kept until its page closes (addressLeft), which shows its line.
  onAdded: item => (state.addressAdded = item.id),
});
/**
 * (0.6.790) The page of a server at an address closed. Added: « Vos LLM », its line marked. Else back where it was
 * opened from: Ajouter un LLM (the focus on its row), a page of Cloud, or the list (the focus on its icon Réglages).
 */
function addressLeft() {
  const from = state.addressFrom,
    added = state.addressAdded;
  state.addressFrom = state.addressAdded = '';
  if (added) return showLLMLine('service:' + added);
  if (from?.cloud) {
    settingsTabs.select('cloud', { focus: true });
    if (from.cloud === 'add') {
      state.cloudUI?.go('add');
      const opener = [...$('cloud-add').querySelectorAll('button')].find(item => item.dataset.opens === 'address');
      opener?.focus({ preventScroll: true });
    } else if (from.account) void state.cloudUI?.open(from.account);
    return;
  }
  settingsPages.open('ai', from === 'ajout' ? 'ajout' : '', { focus: true });
  if (from === 'ajout') $('add-api').focus({ preventScroll: true });
}
$('api-back').onclick = () => (state.remoteUI.editing() ? state.remoteUI.leave() : addressLeft());
/**
 * (0.6.791) The page of an account, a sub-page of Moodix AI (before, a page of Paramètres › Cloud: the bar at the left
 * went to another tab). Without `id`: « Un compte » of Ajouter un LLM, the fiches of the accounts still to connect,
 * « ‹ Ajouter un LLM ». With one: « Réglages » of a LLM CLOUD of « Vos LLM », its fiche alone, « ‹ Moodix AI ». The
 * fiches are those of remote-llm-ui.mjs, whose pieces Paramètres › Cloud takes too: the same account on both sides.
 */
function openAccountPage(id = '') {
  if (!state.remoteUI?.fiches) return;
  const account = id && state.remoteUI.accounts().find(item => item.id === id),
    place = id ? 'Moodix AI' : 'Ajouter un LLM';
  if (id && !account) return;
  state.accountPage = { id, was: connectedAccounts() };
  $('account-title').textContent = account ? account.name : 'Un compte';
  $('account-back-name').textContent = place;
  $('account-back').title = 'Revenir à ' + place;
  $('account-back').setAttribute('aria-label', 'Revenir à ' + place);
  settingsPages.open('ai', 'compte');
  paintAccountPage();
  $('account-back').focus({ preventScroll: true });
}
function paintAccountPage() {
  const shown = state.accountPage;
  // (The settings closed while a sign-in waits in the browser: nothing of the page is in sight any more.)
  if (!shown || !$('settings').open || settingsPages?.page?.('ai') !== 'compte') return false;
  const cards = $('llm-account-cards'),
    held = cards.contains(document.activeElement) ? document.activeElement : null,
    of = held?.closest('.llm-fiche')?.dataset.account;
  cards.replaceChildren(...state.remoteUI.fiches(shown.id));
  // Alone in its page, its name is the title: its line says its state only (parametres/moodix-ai.css).
  cards.classList.toggle('is-one', Boolean(shown.id));
  // The fiches are drawn anew: the focus stays in the one in hand (the field of a key is kept, a button of the same
  // name, else its first control), never nowhere.
  if (held && document.activeElement !== held) {
    const fiche = [...cards.children].find(item => item.dataset.account === of),
      controls = [...(fiche?.querySelectorAll('button, a, input') ?? [])];
    (
      (held.isConnected && held) ||
      controls.find(item => item.textContent === held.textContent) ||
      controls[0] ||
      $('account-back')
    ).focus({ preventScroll: true });
  }
  return true;
}
/** « ‹ » of the page of an account (Échap too): where it was opened from, the focus on what had opened it. */
function accountPageLeft() {
  const shown = state.accountPage;
  state.accountPage = null;
  settingsPages.open('ai', shown?.id ? '' : 'ajout', { focus: true });
  if (!shown?.id) return $('llm-add-account').focus({ preventScroll: true });
  // Its line gone meanwhile (the account left from its fiche): the button of the list. What had the focus may still
  // be a button of the page just hidden.
  const active = document.activeElement;
  if (!$('settings-panel-ai').contains(active) || active.closest('[hidden]'))
    $('llm-add-open').focus({ preventScroll: true });
}
$('account-back').onclick = accountPageLeft;
/**
 * (0.6.791) The accounts changed while the page of an account is shown. One connected there: what was asked is done,
 * back to « Vos LLM », its line marked, as a file or a server added. The account of the fiche left (« Se
 * déconnecter »): its line is gone, back to the list. Else its fiche drawn again (a sign-in begun, a key asked).
 */
function accountPageChanged() {
  const shown = state.accountPage;
  if (!shown || !paintAccountPage()) return;
  const now = connectedAccounts(),
    // (Of the fiche shown alone, its own account only: another one connected meanwhile is not what was asked here.)
    fresh = [...now].find(id => !shown.was.has(id) && (!shown.id || id === shown.id));
  if (fresh) {
    state.accountPage = null;
    return showLLMLine(fresh);
  }
  if (shown.id && shown.was.has(shown.id) && !now.has(shown.id)) accountPageLeft();
}
const connectedAccounts = () =>
  new Set(
    (state.remoteUI?.accounts?.() ?? []).filter(account => account.connected).map(account => account.id),
  );
/**
 * (0.6.685) Paramètres › Cloud (cloud-settings.mjs): the accounts, the page of each, the agreement of the first
 * activation, the spending of the month; its amount at the right of « Cloud ». The cards of Moodix AI are taken
 * as they are (remote-llm-ui.mjs).
 */
state.cloudUI = setupCloudSettings({
  pages: { home: $('cloud-home'), account: $('cloud-account'), add: $('cloud-add') },
  api,
  node,
  icon,
  remoteUI: state.remoteUI,
  // (0.6.802) Its pages lead their own way back (« ‹ Cloud », cloud-settings.mjs): no way kept for them by the frame.
  show: name => settingsPages.open('cloud', name, { way: false }),
  onAmount: (label, summary) => {
    $('settings-cloud-amount').textContent = label;
    // (21/12) Les comptes qui créent, dans l'onglet Création des Autorisations.
    if (summary) {
      state.cloudSummary = summary;
      state.autorisations?.peindre();
    }
    // The accounts that create changed (their switch, a key): Modèles reads its table and their catalogues again.
    const creating = (summary?.accounts ?? [])
      .filter(account => account.creations && account.connected)
      .map(account => account.id)
      .join();
    if (summary && state.cloudCreating !== undefined && creating !== state.cloudCreating && workflowsReady)
      void workflowsUI.refresh({ settings: false }).catch(() => {});
    if (summary) state.cloudCreating = creating;
    // (0.6.746) The CLOUD creations lost from view, as the server says them now (lostCloud).
    if (summary) state.cloudLost = Promise.resolve(new Map(Object.entries(summary.lostCalls ?? {})));
  },
  onGo: name => {
    // (0.6.790) Left for the editor of a server at an address (« Modifier » of its account, « Mistral, OpenAI,
    // Groq… » of Ajouter un compte): its « ‹ » leads back to the page of Cloud it was opened from.
    const page = state.cloudUI?.page?.() || 'home';
    state.fromCloud = name === 'ai' ? { cloud: page, account: state.cloudUI?.current?.() } : null;
    setTimeout(() => (state.fromCloud = null));
    settingsTabs.select(name, { focus: true });
  },
  onToken: hasToken => tokenSaved(hasToken),
  visible: () => $('settings').open && $('settings').dataset.tab === 'cloud',
});
/** (0.6.659) Ajouter un LLM: the LLM advised, the accounts (llm-add.mjs). */
state.llmAdd = setupLlmAdd({
  $,
  api,
  node,
  icon,
  // (0.6.791) « Un compte »: a sub-page of Moodix AI, the fiches of the accounts still to connect (before, Paramètres ›
  // Cloud › Ajouter un compte, another tab). All connected already: greyed, its reason in its bubble (paintAccountWay).
  onAddAccount: () => $('llm-add-account').getAttribute('aria-disabled') !== 'true' && openAccountPage(),
  // Downloaded: « Vos LLM » finds it.
  onDone: () =>
    void api('models')
      .then(response => response.json())
      .then(library => $('settings').open && applyModelLibrary(library))
      .catch(() => {}),
});
// (0.6.730) « Ouvrir » the folder of the LLMs (Ajouter un LLM) in the explorer: the server opens that one alone.
// (0.6.790) What stops it is said under its row (it went to a notice of the chat, behind the settings).
$('llm-home-open').onclick = async () => {
  if ($('llm-home-open').getAttribute('aria-disabled') === 'true' || !state.llmFolders?.home) return;
  $('llm-add-status').hidden = true;
  try {
    await api('files/open', { path: state.llmFolders.home });
  } catch (error) {
    $('llm-add-status').textContent = error.message;
    $('llm-add-status').hidden = false;
  }
};
/**
 * (0.6.784, règle du 05/12 : jamais une sous-page rangée sous une page où l'on n'est pas passé) Brought to the tab
 * Cloud from another tab: its list, the line of `id` (or what leads to it) lit, and `why` said above it.
 */
function openCloudLit(id, why = '') {
  settingsTabs.select('cloud');
  void state.cloudUI?.light(id, why);
}
const contextMeter = setupContextMeter({
  $,
  api,
  // What a remote model holds is its own (its connection), not the context of llama.cpp.
  getConfig: () => (state.status?.remote ? { ...state.config, contextSize: state.status.remote.contextSize } : state.config),
  isReady: () => state.connected && state.status.state === 'ready',
  isBusy: () => state.generating || !!state.status.toolJob,
  getRequest: () => {
    if (!state.messages.length) return null;
    // Counting needs the model's copies: make them from the originals, then count again.
    if (needsCopies(state.messages)) {
      const conversationId = state.conversationId;
      void fillCopies(state.messages, { api, conversationId })
        .then(() => conversationId === state.conversationId && contextMeter.schedule())
        .catch(() => {});
      return null;
    }
    return { ...chatRequest(state.messages), conversationId: state.conversationId };
  },
  getConversation: () => state.conversationId,
});
// À gauche du fil, un trait par échange ; à droite, le plan que Moodix s'est donné, pendant sa réponse.
state.filLeger = filLeger({ messages: $('messages') });
$('chat-panel').append(chapitres({ node, zone: $('chat-area'), messages: $('messages') }).element);
state.plan = panneauDuPlan({
  zone: $('chat-area'),
  messages: $('messages'),
  montree: talkId => shownHere(talkId),
  attend: talkId => shownHere(talkId) && asksYou(),
});
$('chat-panel').append(state.plan.element);
setupCopy($('chat-area'), {
  announce: message => {
    $('live-status').textContent = message;
    if (message.startsWith('Copie indisponible')) notice(message);
  },
});
$('history-clear').onclick = () => confirmHistoryDeletion();
$('history-delete-cancel').onclick = () => $('history-delete-dialog').close();
$('history-delete-confirm').onclick = clearHistory;
$('history-delete-dialog').addEventListener('cancel', event => {
  if (state.clearingHistory) event.preventDefault();
});
$('history-enabled').onchange = async () => {
  const enabled = $('history-enabled').checked;
  // Celles mises de côté aussi : la page ne les tient plus dès que l'historique est là pour les garder.
  const aCote = allAsides().map(aside => aside.conversationId);
  if ((await changePreferences({ saveHistory: enabled })) && enabled) {
    await Promise.all([persistConversation(), ...aCote.map(id => persistConversation(id))]);
    const gardees = [state.conversationId, ...aCote].filter(Boolean);
    if (gardees.length) {
      state.loadingHistory = true;
      updateControls();
      try {
        for (const conversationId of new Set(gardees)) await api('gallery/persist', { conversationId });
      } catch (error) {
        notice(`Galerie non enregistrée : ${error.message}`);
      } finally {
        state.loadingHistory = false;
        updateControls();
      }
    }
  }
};
let filePickerController = null;
$('settings').addEventListener('close', () => {
  if ($('settings').open) return;
  state.studio?.invalidate?.({ tools: true });
  // (0.6.102) The Studio reads its tools at once and shows what changed (its settings of the last take stay for the rest),
  // where it waited to come on screen again: a workflow saved meanwhile, but also a folder, a model downloaded, an account.
  void state.studio?.workflowsSaved?.();
  state.settingsSession = (state.settingsSession || 0) + 1;
  state.settingsLoading = false;
  state.settingsReady = false;
  settingsSearch.reset();
  filePickerController?.abort();
  workflowsUI.cancelSettings();
  updateControls();
});
for (const button of document.querySelectorAll('[data-file-kind]'))
  button.onclick = async () => {
    if (state.operation || button.disabled || isGreyed(button) || !$('settings').open) return;
    const kind = button.dataset.fileKind,
      id = kind === 'engine' ? 'engine-path' : kind === 'model' ? 'model-path' : 'projector-path';
    const controller = new AbortController();
    filePickerController = controller;
    state.operation = true;
    $('config-error').hidden = true;
    updateControls();
    try {
      const result = await (
        await api('files/choose', { kind, initialPath: $(id).value }, { signal: controller.signal })
      ).json();
      if (!controller.signal.aborted && $('settings').open && result.path) {
        $(id).value = result.path;
        showPathEnds();
        // (0.6.800) A file chosen is kept at once (once this choice is over, further down).
        void keepSetting(kind === 'engine' ? 'engine' : 'llm');
      }
    } catch (error) {
      if (!controller.signal.aborted && $('settings').open) {
        $('config-error').textContent = error.message;
        $('config-error').hidden = false;
      }
    } finally {
      if (filePickerController === controller) {
        filePickerController = null;
        state.operation = false;
        updateControls();
      }
    }
  };
// (24/12) llama.cpp : la stable, l'expérimentale ou celui de l'utilisateur, que `#engine-locate` choisit.
const versionsDeLlama = choixDeLlama({
  bouton: $('llama-choix'),
  mot: $('llama-sorte'),
  lire: () => state.llamaNews,
  tenu: isGreyed,
  gestes: () => ({
    prendre: installLlama,
    place: megabytes,
    mien: { choisir: () => $('engine-locate').onclick(), tenu: isGreyed($('engine-locate')) ? $('engine-locate').dataset.tip : '' },
  }),
});
const coquille = setupCoquille({ $, fermer: () => requestSettingsClose() });
// La roue ouvre les Paramètres, et les referme.
$('settings-open').onclick = () => ($('settings').open ? requestSettingsClose() : openSettings());
$('detected-model').onchange = chooseDetectedModel;
$('add-llm').onclick = addLLM;
$('remove-llm').onclick = removeLLM;
for (const id of ['llm-page-title', 'model-page-title']) if ($(id)) wholeWhenCut($(id));
$('llm-search').oninput = filterLLMList;
$('llm-more').onclick = () => {
  state.llmShowAll = !state.llmShowAll;
  filterLLMList();
};
globalThis.addEventListener?.('resize', () => {
  // (0.6.731) « Vos comptes » of Paramètres › Cloud, in pages as « Vos LLM ».
  state.cloudUI?.fit?.();
});
// (0.6.657) The memory and the computing of the LLM whose page is open, in hand for it as they change. (0.6.800) Kept
// once a slider is let go, at a choice of « Où il tourne »; the number of layers, once its field is left
// (settingsFields).
for (const id of ['context-size', 'output-tokens', 'gpu-layers', 'llm-temperature'])
  $(id).addEventListener('input', () => rememberLLMValues());
for (const id of ['context-size', 'output-tokens', 'llm-temperature']) $(id).addEventListener('change', () => keepLLMMemory());
$('temperature-auto').addEventListener('click', () => {
  temperatureControl.retablir();
  keepLLMMemory();
});
$('compute-segments').addEventListener('click', () => queueMicrotask(() => keepLLMMemory()));
$('llm-name').addEventListener('input', () => {
  if ($('llm-page-title')) $('llm-page-title').textContent = $('llm-name').value.trim() || 'Nouveau LLM';
});
$('llm-stop').onclick = () => (isGreyed($('llm-stop')) ? undefined : stopEngine());
$('api-remove').onclick = async () => {
  const item = state.addressItem;
  if (!item || (await state.remoteUI?.remove(item.id)) === false) return;
  if (!state.remoteUI?.editing?.()) settingsPages?.open?.('ai', '');
};
/**
 * (22/12) La mise à jour (fenetre/mise-a-jour.mjs) : le bloc en bas à gauche des Paramètres, la barre en bas à gauche de la
 * fenêtre, la notification avant de redémarrer. Ce que la page tient lui est donné ici.
 */
state.miseAJour = setupMiseAJour({
  bloc: $('settings-update'),
  api,
  jeton: () => state.token,
  installee: () => state.version,
  suivant: async () =>
    (await fetch('/api/bootstrap?brief=1', { cache: 'no-store', signal: AbortSignal.timeout(2000) })).json(),
  // Une version plus récente est proposée, ou ne l'est plus : le point sur la roue, la ligne « Moodix » des moteurs.
  trouvee: version => {
    state.updateAvailable = Boolean(version);
    state.updateVersion = version;
    const nom = version ? 'Paramètres · une mise à jour est disponible' : 'Paramètres';
    $('settings-open').classList.toggle('has-update', Boolean(version));
    $('settings-open').setAttribute('aria-label', nom);
    $('settings-open').title = nom;
  },
  // Ce que la page fait et que le serveur ne voit pas encore. Ce qui attend dans sa file n'en est pas : il le garde.
  occupeIci: () =>
    state.creating || (state.work && state.work.kind !== 'studio') || state.studio?.finit?.()
      ? 'creation'
      : state.generating
        ? 'reponse'
        : state.preparing || state.loadingHistory || state.operation || state.resourceWorking || state.projectWorking || state.dictation?.busy()
          ? 'travail'
          : '',
  permettre: (acceptes, { seul }) => state.programmes.laisserPartir({ redemarrer: true, acceptes, seul }),
  figer: oui => {
    state.updating = oui;
    updateControls();
    if (!oui) void refreshStatus();
  },
  enregistrer: async () => {
    await settingsKept();
    const bobine = await state.studio?.bobine?.().garder?.();
    const kept = await persistConversation();
    await historyWrite;
    if (bobine === false) throw Object.assign(new Error('La bobine n’a pas été enregistrée.'), { quoi: 'session' });
    return kept;
  },
  session: () => compactSession(sessionOfPage()),
  rendre: rendreLaSession,
  recharger: rechargerApres,
  dire: mots => ($('live-status').textContent = mots),
});
/** La session telle qu'elle est à l'instant, donnée au serveur qui vient de prendre la suite. */
function rendreLaSession(token, session, restarted = false) {
  return fetch('/api/updates/session', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', 'X-Moodix-Tab': TAB },
    body: JSON.stringify({ session, restarted }),
  });
}
/** La page suivante vient à la place de celle-ci. */
function rechargerApres() {
  state.updateReload = true;
  location.reload();
}
/** « Libérer le GPU » (the thread, the Studio): the engine of the last generation lets the card go. */
async function recoverGPU() {
  try {
    await api('tools/recover', {});
  } catch (error) {
    notice(error.message);
  }
  await refreshStatus();
}
$('shutdown-app').onclick = shutdownApplication;
$('restart-app').onclick = restartApplication;
// (0.6.800) No « Enregistrer »: nothing is submitted (Entrée in a field keeps that field, settings-autosave.mjs).
$('settings-form').onsubmit = event => event.preventDefault();
// (0.6.802) Greyed, a button of « Ordinateur et moteurs » only says why (its bubble).
$('memory-free').onclick = () => freeMemory();
// « Vérifier l'environnement » (native-workflow-ui.mjs writes its answer for screen readers, in #generation-status):
// its line says it in one word, its bubble in full.
// (0.6.826) Greyed, it only says why (its bubble). Heard before its own click (capture), which greys it as the
// check starts.
$('generation-test').addEventListener(
  'click',
  () => {
    if (isGreyed($('generation-test'))) return;
    state.environmentAsked = true;
    pythonSaid();
  },
  true,
);
if (typeof MutationObserver === 'function')
  new MutationObserver(() => pythonSaid()).observe($('generation-status'), {
    childList: true,
    characterData: true,
    subtree: true,
  });
$('notice-close').onclick = () => notice('');
// (19/12) A message of the page is not carried from a place to another, where it covered the first message of the
// Chat: a click on Chat, Studio or Archives takes it away. Before the place's own handler, whose refusal stays said.
for (const place of ['chat-open', 'studio-open', 'library-open'])
  $(place).addEventListener('click', () => notice(''), { capture: true });
$('prompt').oninput = () => updateControls();
$('prompt').onkeydown = event => {
  if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
    event.preventDefault();
    // (0.6.514) While the dictation listens or writes in the box: Entrée ends it, and the message leaves after it.
    if (state.dictation?.busy('chat')) return void sendAfterDictation();
    $('chat-form').requestSubmit();
  }
};
$('chat-form').onsubmit = sendMessage;
// A click anywhere in the box that is not a button (its edges, the row of its tools) goes to the
// text (16/11): the whole box is where one writes.
$('chat-form').addEventListener('click', event => {
  if (event.target?.closest?.('button, a, input, select, textarea, label, .attachments > *, .interroge')) return;
  $('prompt').focus();
});
// (21/12) Cut short by what is at its left, it says itself whole in its bubble (updateControls gives the others theirs).
$('compose-state').addEventListener?.('pointerover', () => {
  const line = $('compose-state');
  if (!line.dataset.tip && line.scrollWidth > line.clientWidth + 1) line.dataset.tip = line.textContent;
});
$('cancel').onclick = () => {
  // (21/12) Dans la vue d'un sous-agent : lui seul s'arrête, jamais la conversation principale d'ici.
  if (state.vueSousAgent?.arreter()) return;
  // (21/12) Le tour de la conversation montrée d'abord (registre des tours) : jamais celui d'une autre conversation.
  const shownTurn = turnOf(state.conversationId)?.controller;
  if (shownTurn) shownTurn.abort();
  else if (state.controller) state.controller.abort();
  else if (state.status.toolJob) api('tools/cancel', { jobId: state.status.toolJob.id }).catch(error => notice(error.message));
};
// The model and its reflection in the bar of the chat (17/11): the reflection of the local model,
// or the model and the effort of a remote one, kept by the server as the last choice.
/** The name of the local model, as the top bar says it: the one given in « Vos LLM », else its file. */
function localModelName() {
  const model = (state.models || []).find(item => item.modelPath === state.config?.modelPath);
  return (
    model?.name ||
    state.modelName ||
    (state.config?.modelPath ? state.config.modelPath.split(/[\\/]/).pop().replace(/\.gguf$/i, '') : 'Aucun LLM')
  );
}
state.modelChoice = setupModelChoice({
  $,
  api,
  node,
  icon: icone,
  getStatus: () => state.status,
  getThinking: () => state.thinking,
  getLocalName: () => localModelName(),
  // (20/12) The LLMs of this computer and the one in use; the menu reads them again as it opens.
  getLocals: () => state.models ?? [],
  getLocalPath: () => state.config?.modelPath ?? '',
  // The five models used last, kept with the preferences.
  getRecents: () => state.recentModels ?? [],
  setRecents: async recentModels => {
    const { preferences } = await (await api('preferences', { recentModels })).json();
    state.recentModels = preferences.recentModels ?? recentModels;
  },
  // A local LLM chosen in the menu, as in Paramètres › Moodix AI: config.json takes it.
  onLocal: selected => {
    if (selected?.config) state.config = selected.config;
    if (typeof selected?.modelName === 'string') state.modelName = selected.modelName;
    contextMeter.schedule();
  },
  setThinking: on => {
    state.thinking = on;
    contextMeter.schedule();
  },
  onStatus: status => {
    if (status) state.status = status;
    updateControls();
  },
  notice,
});
// Tout ce que Moodix demande, au bout du fil, ou à la place de la saisie. Le serveur garde ce qui est autorisé (/api/agent).
state.demandes = demandesDuChat({
  racine: $('demandes'),
  zone: $('chat-area'),
  ou: $('chat-form').parentElement,
  saisie: { cadre: $('chat-form'), texte: $('prompt'), chat: $('chat-panel'), libre: () => !state.dicte },
  repondre: (tourId, id, choix) => api(`tours/${tourId}/reponse`, { accord: { id, choix } }),
  choisirUnDossier: () => state.workspace.choisir(),
  // (21/12) La vue d'un sous-agent ouverte : seulement les demandes faites à son nom, et le « Continuer ? » de la réponse, qui vaut
  // pour toute la famille. (La carte restée prise retient toutes les conversations.)
  montree: (talkId, demande) =>
    state.vueSousAgent?.ouverte()
      ? shownHere(talkId) && ((demande.kind === 'continuer' && !demande.fond) || quiDemande(demande) === state.vueSousAgent.nom())
      : demande.kind === 'carte' || (shownHere(talkId) && demande.film?.isConnected !== false),
  prisesDe: async talkId => {
    const numeros = new Map();
    for (const { mediaType, prompt, outputs } of await projectTakes(talkId))
      for (const { take, thumbUrl, previewUrl } of outputs ?? [])
        if (Number.isInteger(take)) numeros.set(take, { thumb: thumbUrl || previewUrl || '', media: mediaType || 'image', mots: layoutCaption(prompt) });
    return numeros;
  },
  notice,
  quandChange: (bloc, tenait) => {
    if (bloc) $('live-status').textContent = bloc.nom;
    // Répondue au clavier : la suivante, ou la saisie.
    if (tenait) (bloc?.element ?? $('prompt')).focus({ preventScroll: true });
    scrollToBottom();
    updateControls();
  },
  quandBloque: (talkId, oui) => tabsUI?.bloquee(talkId, oui),
});
// Remettre les fichiers comme avant une réponse (chat/remettre.mjs).
state.remises = remisesDuChat({
  api,
  fil: $('messages'),
  conversation: () => state.conversationId,
  messages: () => state.messages,
  demandes: state.demandes,
  noter: ecriteAuServeur,
  pret: () => historyWrite,
  bulles: helpTips,
  annoncer: mots => ($('live-status').textContent = mots),
  notice,
});
// Les créations du Chat (chat/creations/) : leur demande, leur cadre, leur prise.
state.creations = creationsDuChat({
  api,
  demandes: state.demandes,
  poserLaPrise,
  studio: () => state.studio,
  ouvrirLeStudio: () => closeChat().then(() => revealStudio()),
  revenir: backHere,
  titreDe: titleOf,
  projetDe: id => holderOf(id).projectId || state.projectId || 'inbox',
  lancerSeul: () => setCreationLocale('tout-autoriser'),
  manque: modeleQuiManque,
  perdues: creationsPerdues,
  // Each take being made, as it goes: the Studio of its conversation follows one of its Chat (0.6.96).
  quandAvance: chatTake,
  quandBouge: () => scrollToBottom(),
  notice,
});
// Les films du Chat (chat/film/) : ils s'y écrivent, s'y créent et s'y lisent ; dans le Studio, c'est la même bobine.
state.films = filmsDuChat({
  api,
  demandes: state.demandes,
  voir: (record, index) => assetsUI.viewOutput(record, index),
  studio: {
    bobine: () => state.studio.bobine(),
    projet: () => state.projectId || 'inbox',
    amener: toBobine,
    montrer: showBobine,
    travaille: () => state.corner?.say(),
    ouvrir: ({ projet, id }) => void closeChat().then(() => openBobine(projet, id)),
    montre: bobine => state.view === 'studio' && state.studio?.bobine().state().montage?.id === bobine?.id,
    empeche() {
      if (state.updating || state.closingApp || state.loadingHistory) return 'Moodix est occupé : réessayez dans un instant.';
      const tenu = state.studio.heldProject();
      return tenu && tenu !== (state.projectId || 'inbox') ? 'Une création est en cours dans un autre projet : écrivez ce film après elle.' : '';
    },
  },
  garder: garderLeResultat,
  titreDe: titleOf,
  misDeCote: id => Boolean(asideOf(id)),
  quandAttend: (talkId, oui) => tabsUI?.bloquee(talkId, oui),
  quandBouge: () => scrollToBottom(),
  notice,
});
// Les messages écrits pendant une réponse, au bout du fil ; la conversation d'un sous-agent ouverte, les siens seulement.
state.arrivees = messagesEnAttente({
  racine: $('en-attente'),
  api,
  montree: talkId => (state.vueSousAgent?.ouverte() ? talkId === state.vueSousAgent.conversation() : shownHere(talkId)),
  reprendre: (message, talkId) => remettreDansLaSaisie(talkId, savedUser(message), true),
  saisir: () => $('prompt').focus(),
  notice,
  quandChange: () => scrollToBottom(),
});
// Les lectures de nombreux fichiers : leur bloc, au bout de la réponse qui les a lancées.
state.lectures = lecturesDuChat({ api, notice });
// Ce qui travaille sans qu'une réponse ne l'attende, au-dessus de la saisie : les agents en fond, puis les programmes.
const enMarche = bandeDuChat({ racine: $('programmes'), saisir: () => $('prompt').focus() });
// Les sous-agents : leurs lignes dans la réponse de Moodix ou dans la bande, et la conversation de l'un d'eux à la place de la principale.
state.sousAgents = registreDesSousAgents({
  api,
  bande: enMarche,
  ouvrir: fiche => state.vueSousAgent.ouvrir(fiche),
  accorder: args => state.demandes.accord(args),
  rendre: (target, text) => renderText(target, text),
  dossier: dossierDuProjet,
  notice,
});
// Les programmes que l'agent laisse tourner. Eux et les agents s'arrêtent avec Moodix, qui le demande avant.
state.programmes = programmesDuChat({ bande: enMarche, api, notice, joint: () => state.connected, agents: () => state.sousAgents.auDepart() });
state.vueSousAgent = vueSousAgent({
  racine: $('vue-sous-agent'),
  principal: $('messages'),
  zone: $('chat-area'),
  panneau: $('chat-panel'),
  titre: () => titleOf(state.conversationId) || UNTITLED,
  api,
  notice,
  saisie: {
    prompt: $('prompt'),
    modele: $('model-choice'),
    joindre: $('attach'),
    arret: $('cancel'),
    envoi: $('send'),
    vider: text => {
      if ($('prompt').value.trim() === text) $('prompt').value = '';
      updateControls();
    },
  },
  // Où en était la conversation principale : collée à sa fin, elle y revient (elle a pu grandir entre-temps).
  garder: () => ({ haut: $('chat-area').scrollTop, colle: state.stickToBottom }),
  rendre: position => {
    state.stickToBottom = position.colle;
    if (position.colle) pinChat($('chat-area'));
    else $('chat-area').scrollTop = position.haut;
  },
  quandChange: () => updateControls(),
  ui: {
    reponse: (host, parent, name) => reponseDuSousAgent(host, parent, name),
    utilisateur: (text, host) => userMessage(text, [], [], host),
    texte: (target, text) => renderText(target, text),
    lire: async id => (await conversationGardee(api, id)).messages,
    tourVivant: id => tourVivant(api, id),
    suivre: args => suivreLeSousAgent(args),
    enAttente: arrivee => state.arrivees.ajouter(arrivee),
    charger: id => void state.arrivees.charger(id),
    // Sa vue écrit dans la même saisie que la conversation principale.
    rendre: id => rendreLesMessages(id, true),
    corps: () => ({ project: state.projectId || 'inbox', thinking: thinkingLevel(state.thinking) }),
  },
});
/** Une réponse d'un sous-agent dans sa conversation : comme celles de Moodix, à son nom. */
function reponseDuSousAgent(host, parent, name) {
  const view = assistantMessage(parent, { host, nom: name });
  view.article.setAttribute('aria-label', `Réponse du sous-agent ${name}`);
  return view;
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
state.workspace = setupWorkspace({
  $,
  api,
  getProject: () => state.projectId || 'inbox',
  getStatus: () => state.status,
  notice,
  onChange: vue => agentChanged(vue),
});
/** Ce que le serveur dit de l'agent : les Paramètres et le petit chat du Studio le suivent. */
function agentChanged(vue) {
  if (!vue) return;
  state.agent = vue;
  // Agent seul : le petit chat du Studio dit que Moodix AI ne peut pas créer (chat/saisie.css).
  document.body.toggleAttribute('data-agent-only', vue.agent === true && vue.creation === false);
  state.autorisations?.peindre();
}
async function changeAgent(body) {
  try {
    agentChanged(await (await api('agent/settings', { ...body, project: state.projectId || 'inbox' })).json());
    void state.workspace.lire();
  } catch (error) {
    notice(error.message);
    state.autorisations?.peindre();
  }
}
// (21/12) Les Autorisations (autorisations.mjs), à la place de la carte « Capacités » : un niveau par fournisseur
// connecté, la Création locale, l'option cachée (clic droit) qui désactive une capacité. Les fournisseurs suivent les
// comptes en direct : une connexion de Moodix AI (remote-llm-ui.mjs) ou un compte de Cloud (cloud-settings.mjs) qui
// change redessine le bloc.
state.autorisations = setupAutorisations({
  racine: $('autorisations'),
  node,
  donnees: () => ({
    vue: state.agent,
    remote: state.remoteUI?.view?.() ?? null,
    cloud: state.cloudSummary ?? null,
    creationLocale: creationLocaleSeule() ? 'tout-autoriser' : 'toujours-demander',
  }),
  reglerAgent: (fournisseur, niveau) => void changeAgent({ fournisseur, niveau }),
  reglerCreation: niveau => void setCreationLocale(niveau),
  basculer: (capacite, active) => void changeAgent({ [capacite]: active }),
  vivant: { vif, avancer },
});
state.autorisations.peindre();
// Ce que le serveur garde de l'agent : relu à chaque ouverture des Paramètres.
globalThis.MutationObserver && new MutationObserver(() => {
  if (!$('settings').open) return;
  void state.workspace.lire();
  state.autorisations.peindre();
}).observe($('settings'), { attributes: true, attributeFilter: ['open'] });
/**
 * The library (the Pellicule since 0.6.0), a page of its own outside a conversation: every creation,
 * those of one project (`project`) or of every one, with no other filter; without `project`, as they were left.
 * `signal`: its line in the filters shows why takes are missing. The conversation is kept first.
 */
function showLibrary({ project, signal = false } = {}) {
  state.studioAsked = null;
  // Not held by a work of Moodix or of the Studio (0.6.81): it goes on, the miniature shows it.
  const blocked = () =>
    state.projectWorking ||
    state.preparing ||
    state.loadingHistory ||
    state.savingPreferences ||
    state.operation ||
    state.updating ||
    state.closingApp;
  if (blocked()) return;
  requestSettingsClose(async () => {
    if (blocked()) return;
    state.loadingHistory = true;
    // (0.6.942) Its tab at once, the conversation being kept: back under the view when it could not be.
    tabLine('library');
    updateControls();
    try {
      // Saved first, unless a generation runs and nothing new waits in it (saveBeforeLeaving, 0.6.82):
      // the server keeps saves for its end, and the Pellicule did not open during one.
      const held = dejaGardee() || (state.status?.toolJob && (!state.historyDirty || workIn(state.conversationId)));
      if (!(await assetsUI.flush()) || !(held || (await persistConversation()))) return;
      await switchView('library', () => {
        // (0.6.841, Léo le 05/12) The small window open over the Studio stays open over the Archives, where it was
        // (hostChat): it was folded on the way. From the Chat, there is none.
        if (!['studio', 'library'].includes(state.view)) delete document.body.dataset.chat;
        // (21/12) The face left: the word of the button Chat · Studio and the way back follow from it (faceLeft).
        if (state.view !== 'library') state.face = state.view;
        state.view = 'library';
        // (0.6.907) Whose image each take is: read again as its tiles are drawn (castOfTake).
        state.castRead?.clear();
        state.libraryProject = project ?? state.libraryProject ?? 'all';
        projectUI.render();
        // (0.6.620) Nothing is clicked in the Archives as one arrives (the take looked at in the Studio is no longer on
        // screen). (0.6.811, Léo le 05/12) Its picture follows all the same, under a grey veil: it was the microphone
        // alone, the take forgotten (app.js, sayLook). A take opened here becomes the one looked at, as before.
        state.corner?.screen();
        // (The words of the small window, kept open, are those of this page.)
        sayInput();
        void libraryUI.show({ project, signal });
      });
    } catch (error) {
      notice(error.message);
    } finally {
      state.loadingHistory = false;
      if (state.view !== 'library') tabLine();
      updateControls();
    }
  });
}
/**
 * (0.6.945) The bobine open brought on screen for takes asked for it, when nothing is taken from the user (mayLead), or by
 * his click (`clic`): true once it is there, read; at once when the Studio shows it already.
 */
async function toBobine(talkId, { clic = false } = {}) {
  if (state.view === 'studio' && state.studio.bobine().state().montage) return true;
  if (!clic && !mayLead(talkId)) return false;
  showBobine();
  for (let waited = 0; waited < 6000; waited += 50) {
    if (state.view === 'studio' && state.studio.bobine().state().montage) return true;
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  return false;
}
/**
 * (0.6.148) The Bobine (ex-Montage), at the level of the project (public/montage.mjs, held by the Studio, which creates
 * its takes). (0.6.600) No page of its own any more: under the Studio, its bobine on the screen of the Studio.
 */
function showBobine() {
  if (state.updating || state.closingApp || state.loadingHistory) return;
  state.studioAsked = null;
  studioUI.lookAtBobine();
  showStudio();
}
/**
 * (0.6.154) A bobine of the Archives opened again in the Bobine (the Studio since 0.6.600), in its project: a new
 * conversation there first when the page is in another one, as the fil does when another project is chosen.
 */
async function openBobine(project, id) {
  if (state.updating || state.closingApp || state.loadingHistory) return;
  // (0.6.160) A work holds the Studio in another project (0.6.81), and the Bobine with it: this bobine
  // was asked there, and « Bobine illisible : Cette bobine n’existe plus. » was said of one that exists.
  const held = studioUI.heldProject();
  if (held && held !== project) return notice('Une création est en cours dans un autre projet : cette bobine s’ouvrira après elle, d’un nouveau clic.');
  if ((state.projectId || 'inbox') !== project) await newConversation(project);
  if ((state.projectId || 'inbox') !== project) return;
  studioUI.bobine().wanted(id);
  showBobine();
}
/**
 * (0.6.623) « Mettre dans une bobine », in the bar of the choice of the Archives: the takes chosen (of one project) at
 * the end of the bobine of the Studio in their project, the Studio shown on it; a new conversation there first when the
 * page is in another project, as a bobine of the Archives opens (openBobine).
 */
async function bobineFromArchives(records) {
  const project = records[0]?.projectId || 'inbox';
  if (!records.length || state.updating || state.closingApp || state.loadingHistory) return;
  const held = studioUI.heldProject();
  if (held && held !== project) return notice('Une création est en cours dans un autre projet : attendez sa fin.');
  if ((state.projectId || 'inbox') !== project) await newConversation(project);
  if ((state.projectId || 'inbox') !== project) return;
  studioUI.bobine().bring(records);
  showBobine();
}
// (21/12, les onglets en haut) The place of the page, said at the press on the bar of the window: the Archives lit as
// the tab open, the button Chat · Studio showing the face where one can go (fenetre.css, .barre-ou).
// (21/12, Léo : « on doit pouvoir recliquer sur l'icône pour revenir là où on était avant ») In the Archives, the button
// keeps the word it had, the other face than the one left (`data-left`), and the icon of the Archives, which says so,
// goes back to that one.
const TABS = { chat: 'chat-open', studio: 'studio-open', library: 'library-open' };
function tabLine(kind = state.view || 'chat') {
  const left = kind === 'library' ? faceLeft() : null;
  for (const [view, id] of Object.entries(TABS)) {
    $(id)?.setAttribute('aria-current', view === kind ? 'page' : 'false');
    if (view !== 'library') $(id)?.setAttribute('data-left', String(view === left));
  }
  $('library-open')?.setAttribute('title', !left ? 'Archives' : left === 'studio' ? 'Revenir au Studio' : 'Revenir au Chat');
}
/** The face of the conversation: the one on screen; in the Archives, the one left for them (`state.face`, showLibrary). */
function faceLeft() {
  return (state.view === 'library' ? state.face : state.view) === 'studio' ? 'studio' : 'chat';
}
/** From the Archives, back to the face left for them, on the open tab. */
function backFromLibrary() {
  if (state.view !== 'library') return;
  if (faceLeft() === 'studio') goTo('studio', showStudio);
  else goTo('chat', showChat);
}
/**
 * A tab pressed in the Archives opens in the face left for them. The Studio: straight from the Archives, never through
 * the Chat (`behind`: the conversation changes, the page stays in the Archives until the Studio comes).
 */
async function openInFace(id, project) {
  if (state.view !== 'library' || faceLeft() !== 'studio')
    return id ? loadConversation(id) : state.view === 'library' ? goHome(project) : newConversation(project);
  await (id ? loadConversation(id, { behind: true }) : newConversation(project, { behind: true }));
  if (state.view === 'library' && (state.conversationId ?? null) === (id ?? null)) await revealStudio();
}
// The view that leaves fades (120 ms), then the one that comes appears (200 ms).
const VIEW_OUT = 120,
  VIEW_IN = 200;
/**
 * From one view to another (Chat, Studio, Pellicule), one transition, the same in both directions
 * (16/11): the view that leaves fades (opacity 1 → 0, 120 ms), then the one that comes appears
 * (opacity 0 → 1 and 6 px upwards, 200 ms): never two views together, no zoom, nothing opaque on
 * them; the light, the grain and the top bar do not move, the line under the tab glides to the new
 * one. With reduced motion, or a page out of sight, the view changes at once. Resolves once the page shows
 * the change.
 */
function switchView(kind, apply) {
  // (0.6.148) Leaving the Bobine (the Studio since 0.6.600): nothing goes on playing there, what is not kept yet is.
  if (kind !== 'studio' && state.view === 'studio') void state.studio?.bobine?.().leave();
  // Asked while another moves: that one is shown at once.
  state.viewSwitch?.();
  const root = document.documentElement,
    moves =
      state.view !== kind &&
      document.visibilityState === 'visible' &&
      !globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  tabLine(kind);
  if (!moves) {
    apply();
    tabLine();
    return Promise.resolve();
  }
  let stage = 'out',
    timer = 0,
    shown,
    ended;
  const visible = new Promise(resolve => (shown = resolve)),
    moving = new Promise(resolve => (ended = resolve));
  const finish = () => {
    if (stage === 'done') return;
    clearTimeout(timer);
    if (stage === 'out') {
      apply();
      tabLine();
      shown();
    }
    stage = 'done';
    delete root.dataset.viewMove;
    if (state.viewSwitch === finish) state.viewSwitch = null;
    ended();
  };
  root.dataset.viewMove = 'out';
  timer = setTimeout(() => {
    stage = 'in';
    apply();
    tabLine();
    root.dataset.viewMove = 'in';
    shown();
    timer = setTimeout(finish, VIEW_IN);
  }, VIEW_OUT);
  state.viewSwitch = finish;
  // What can wait (the gallery, the Studio drawn again) waits for the end of the move.
  state.moving = moving;
  void moving.then(() => {
    if (state.moving === moving) state.moving = null;
  });
  return visible;
}
/** Once the page has stopped moving (see switchView), at once when it does not move. */
function afterMove() {
  return state.moving ?? Promise.resolve();
}
/**
 * The Studio of the open conversation: its creation tools, beside its chat. Switching between
 * the two changes nothing of the conversation, so it is allowed even while an answer is written.
 * Resolves once it is on screen.
 */
function revealStudio() {
  const coming = state.view !== 'studio';
  return switchView('studio', () => {
    state.view = 'studio';
    projectUI.render();
    updateControls();
    // (0.6.841) The words of the small window, kept open from the Archives, are those of the Studio.
    if (coming) sayInput();
    if (!coming) return;
    // (0.6.600) The bobine under the Studio, its desk drawn in the page.
    $('bobine-body').replaceChildren(studioUI.bobine().desk());
    void studioUI.open().catch(error => notice(error.message));
  });
}
function showStudio() {
  if (state.updating || state.closingApp || state.loadingHistory) return;
  state.studioAsked = null;
  requestSettingsClose(() => revealStudio());
}
/**
 * (0.6.601) « Studio » clicked before the Studio is read ahead (the home is usable before it, desktop/dist/scene.js):
 * it opens whole once read (six seconds at most, firstScreens), unless another place was chosen meanwhile.
 */
function clickStudio() {
  if (state.screensRead) return showStudio();
  const asked = (state.studioAsked = {});
  void screensDone.then(() => state.studioAsked === asked && showStudio());
}
/** The chat of the open conversation (or of a new one). */
function showChat() {
  if (state.updating || state.closingApp || state.loadingHistory) return;
  state.studioAsked = null;
  requestSettingsClose(() => {
    void switchView('chat', () => {
      state.view = 'chat';
      delete document.body.dataset.chat;
      projectUI.render();
      updateControls();
      // Back on its last lines at once: the chat grows back from the last answer, not from its top.
      state.stickToBottom = true;
      const area = $('chat-area');
      if (area.scrollTo) area.scrollTo({ top: area.scrollHeight, behavior: 'instant' });
      else scrollToBottom();
      $('prompt').focus();
    });
  });
}
/** Ce qui couvre la page, Chat compris : une prise ouverte, les Paramètres. Moodix AI est alors dans la boule. */
const couverte = () => $('original-dialog').open || $('settings').open;
/** Le petit chat s'ouvre sur le Studio, les Archives, une prise ou les Paramètres, sur ses dernières lignes. */
function openChat() {
  if (document.body.dataset.chat === 'open' || !(['studio', 'library'].includes(state.view) || couverte())) return;
  document.body.dataset.chat = 'open';
  state.corner?.opened(true);
  const area = $('chat-area');
  if (area.scrollTo) area.scrollTo({ top: area.scrollHeight, behavior: 'instant' });
  $('prompt').focus({ preventScroll: true });
}
/** Il se referme (`refocus` : le clavier revient à la boule). */
function closeChat({ refocus = false } = {}) {
  if (document.body.dataset.chat !== 'open') return Promise.resolve();
  delete document.body.dataset.chat;
  state.corner?.opened(false);
  if (refocus) petit.boule.focus({ preventScroll: true });
  return Promise.resolve();
}
// (0.6.900) A window open over the page (the Paramètres, a question; not the window of a take), said on the body: the
// small window of the chat dims behind it (chat/petit.css). The sheets read it by `body:has(dialog:modal…)`, and whatever
// changed in the page then had the style of all of it computed again (16 000 elements, 95 ms, with 400 takes).
if (typeof MutationObserver === 'function') {
  const watcher = new MutationObserver(() => {
    if (document.querySelector('dialog:modal:not(#original-dialog)')) document.body.dataset.behind = 'window';
    else delete document.body.dataset.behind;
  });
  for (const dialog of document.querySelectorAll('dialog')) watcher.observe(dialog, { attributes: true, attributeFilter: ['open'] });
  // (Une question est posée dans la page, puis retirée : composants/question.mjs.)
  watcher.observe(document.body, { childList: true });
}
/**
 * (0.6.942) A place of the bar pressed: opened at once, or at the end of what holds the page for an instant (the
 * conversation kept as the Archives open, a message leaving, a project being saved), the last one pressed. The light
 * background goes under its tab at once. « Archives » then « Chat » within a tenth of a second stayed in the Archives.
 */
function goTo(kind, open) {
  state.placeAsked = null;
  if (!projectUI.held()) return open();
  state.placeAsked = { kind, open };
  tabLine(kind);
}
/** The place pressed meanwhile, once nothing holds the page (updateControls) and what held it is done. */
function goAsked() {
  const asked = state.placeAsked;
  if (projectUI.held()) return;
  state.placeAsked = null;
  queueMicrotask(() => {
    tabLine();
    goTo(asked.kind, asked.open);
  });
}
$('studio-open').onclick = () => goTo('studio', clickStudio);
// (Léo, 22/12) L'onglet « Archives » ouvre tout, sans aucun filtre, à chaque fois.
$('library-open').onclick = () => (state.view === 'library' ? backFromLibrary() : goTo('library', () => showLibrary({ project: 'all' })));
/**
 * The logo, from any view (16/11): the accueil, a new conversation in the project in hand (the one
 * the Pellicule shows, when it shows one), or in `chosen` (« + Nouvelle conversation » of the
 * Pellicule).
 */
function goHome(chosen = null) {
  // (Not while Moodix AI sets the Studio on screen, 2 to 3 s: its places wait for it, 0.6.81.)
  if (state.updating || state.closingApp || state.loadingHistory || state.studio?.settingUp?.()) return;
  requestSettingsClose(async () => {
    const project =
      typeof chosen === 'string'
        ? chosen
        : state.view === 'library' && state.libraryProject && state.libraryProject !== 'all'
          ? state.libraryProject
          : state.projectId || 'inbox';
    await switchView('chat', () => {
      state.view = 'chat';
      delete document.body.dataset.chat;
      projectUI.render();
      updateControls();
    });
    await newConversation(project);
  });
}
// (0.6.588) Asked by the window of Moodix when it is closed (desktop/src/main.rs, making): whether a creation is being
// made or waits for its turn in this page, to go by itself. Closed then, the window stays near the clock until its end,
// and closes after it; otherwise it closes at once. A take being made (the server says it too), the queue of the
// Studio, a series of the Bobine, its film being exported. Not an answer of the chat, nor what waits for the user (a
// proposal, a queue paused).
globalThis.moodixCreations = () => {
  const job = state.status?.toolJob;
  return Boolean(
    (job && !job.blocked && !['done', 'error', 'cancelled'].includes(job.state)) ||
      ['studio', 'follow'].includes(state.work?.kind) ||
      state.studio?.bobine?.()?.creating?.(),
  );
};
$('chat-open').onclick = () => goTo('chat', showChat);
async function newConversation(projectId = state.projectId || 'inbox', { behind = false } = {}) {
  // Begun while a work goes on too (0.6.81): the conversation it goes on in is set aside, alive.
  if (state.projectWorking || state.preparing || state.loadingHistory) return;
  state.loadingHistory = true;
  updateControls();
  try {
    // A conversation that cannot be saved must not trap the user in it.
    if (
      !(await saveBeforeLeaving()) &&
      !(await demander('En commencer une nouvelle quand même ?', { mots: 'Cette conversation n’a pas pu être enregistrée.', oui: 'Commencer' }))
    )
      return;
    // Its work going on, it is set aside, not erased: the miniature brings it back.
    const going = workIn(state.conversationId);
    if (
      !state.saveHistory &&
      state.messages.length &&
      !going &&
      !(await demander('Continuer ?', { mots: 'Recommencer effacera cette conversation de la page.', oui: 'Recommencer' }))
    )
      return;
    // Set aside in place of another, without the history: that one is lost, asked first (0.6.87).
    if (going && !(await asideMayGo())) return;
    const projet = typeof projectId === 'string' ? projectId : 'inbox';
    // « + » sur la nouvelle conversation de ce projet où quelque chose est écrit ou joint : c'est elle, rien n'y bouge.
    const commencee = $('prompt').value.trim() || state.images.length || state.videos.length;
    if (commencee && !state.conversationId && !state.messages.length && projet === (state.projectId || 'inbox')) {
      if (!behind) leaveLibrary();
      return;
    }
    // What was written in the one left, when it is not set aside with it: back when it is opened again (one not begun
    // yet: by its project, its tab waits for it).
    if (!setAside()) keepDraft();
    state.projectId = projet;
    // (`behind`: openInFace, as loadConversation.)
    if (!behind) leaveLibrary();
    state.messages = [];
    state.images = [];
    state.videos = [];
    state.conversationId = null;
    rememberConversation(null);
    state.conversationInstructions = null;
    state.archiveSnapshot = null;
    state.historyDirty = false;
    $('prompt').value = '';
    $('messages').replaceChildren();
    $('welcome').hidden = false;
    setConversationTitle(UNTITLED);
    // What was being written in a conversation of this project not begun yet, left for another
    // (0.6.88): it is this one's.
    const left = draftLeft(leftKey(null, state.projectId));
    if (left) {
      state.images = left.images;
      state.videos = left.videos;
      $('prompt').value = left.text;
    }
    renderAttachments();
    notice('');
    updateControls();
    // (0.6.595) The examples of the welcome again, from the first (unless a draft given back stops them at once).
    state.promptExamples?.reset();
    state.studio?.conversationChanged?.();
  } finally {
    state.loadingHistory = false;
    updateControls();
    contextMeter.schedule();
    // (Not from a panel opened meanwhile: the projects.)
    if (!document.activeElement?.closest?.('.panneau')) $('prompt').focus();
  }
}
document.addEventListener('keydown', event => {
  if (event.key !== 'Escape' || event.defaultPrevented || document.querySelector('dialog:modal')) return;
  // (Les Paramètres répondent eux-mêmes à Échap, sauf depuis le petit chat ouvert sur eux : il se replie d'abord.)
  if ($('settings').open && !$('chat-panel').contains(event.target)) return;
  // (21/12) La vue d'un sous-agent : Échap ramène à la conversation principale, là où vous étiez.
  if (!mediaDialog.open && state.vueSousAgent?.touche(event)) return;
  // The small window of the chat folds back into Moodix AI; over a take, only with the focus in it.
  if (document.body.dataset.chat === 'open' && (!mediaDialog.open || $('chat-panel').contains(event.target)))
    void closeChat({ refocus: true });
  // (0.6.911) A take open, the focus beside its window (Moodix AI in the bar): Échap does what it does in the window.
  else if (mediaDialog.open) assetsUI.reculerDeLaVue();
});
// Images need the vision projector (checked when they are added); videos go to the library.
$('attach').onclick = () => $('image-input').click();
$('image-input').onchange = event => {
  const files = [...event.target.files];
  event.target.value = '';
  addFiles(files);
};
$('prompt').onpaste = event => {
  // Cells of Excel (a paragraph of Word) come with a picture of themselves: their text is what is pasted, the
  // picture is not joined as a reference in its place (0.6.331). A picture alone (a screenshot) still is.
  const files = event.clipboardData.getData('text/plain').trim() ? [] : [...event.clipboardData.files];
  if (files.length) {
    event.preventDefault();
    addFiles(files);
  }
};
/** Un texte tiré dans une saisie s'y pose, comme partout ; un fichier ou un lien lâché ne remplace pas la page. */
const texteDansUneSaisie = event =>
  Boolean(event.target?.closest?.('textarea, input')) && !event.dataTransfer?.types?.includes('Files');
$('chat-form').ondragover = event => {
  if (texteDansUneSaisie(event)) return;
  event.preventDefault();
  $('chat-form').classList.add('dragging');
};
$('chat-form').ondragleave = event => {
  if (!$('chat-form').contains(event.relatedTarget)) $('chat-form').classList.remove('dragging');
};
$('chat-form').ondrop = event => {
  if (texteDansUneSaisie(event)) return;
  event.preventDefault();
  $('chat-form').classList.remove('dragging');
  addFiles([...event.dataTransfer.files]);
};
for (const sorte of ['dragover', 'drop'])
  document.addEventListener(sorte, event => texteDansUneSaisie(event) || event.preventDefault());
$('chat-area').onscroll = () => {
  const area = $('chat-area');
  state.stickToBottom = area.scrollHeight - area.scrollTop - area.clientHeight < 100;
};

/**
 * The chat stays on its last lines while it grows or its room changes (pictures that come, the
 * message box that grows, the view shown again): it was left a little above its end. Not when the
 * reader has scrolled up.
 */
function keepChatAtBottom() {
  if (typeof ResizeObserver !== 'function') return;
  const area = $('chat-area');
  const keep = new ResizeObserver(() => {
    if (!area.clientHeight) return;
    // L'icône pressée reste en vue au-dessus de la question qu'elle a ouverte.
    const pressee = area.querySelector('.message-actions > [aria-pressed="true"]');
    if (pressee) pressee.scrollIntoView({ block: 'nearest', behavior: 'instant' });
    else if (state.stickToBottom) pinChat(area);
  });
  for (const element of [area, $('messages'), $('vue-sous-agent'), $('demandes')]) keep.observe(element);
}
keepChatAtBottom();
window.addEventListener('beforeunload', event => {
  if (state.updateReload) return;
  const restent = {
    saisie: $('prompt').value,
    serie: state.studio?.bobine?.().series?.(),
    dictee: state.dictation?.busy(),
  };
  if (seraitPerdu(state, restent)) {
    event.preventDefault();
    event.returnValue = '';
  }
});

// ------------------------------------------------------------------ Moodix AI ailleurs que dans le Chat
// La boule, et le petit chat qu'elle ouvre : la conversation de la page, posée sur le Studio, les Archives ou une prise.
const petit = petitChat({
  hote: $('top'),
  panneau: $('chat-panel'),
  barre: $('window-bar'),
  ouvert: () => document.body.dataset.chat === 'open',
  basculer: () => (document.body.dataset.chat === 'open' ? void closeChat() : openChat()),
  // Vers le Chat ; une prise ouverte se ferme.
  agrandir() {
    if (mediaDialog.open) mediaDialog.close();
    if (state.view !== 'chat' || $('settings').open) goTo('chat', showChat);
  },
  fermer: () => void closeChat({ refocus: true }),
});
let done = null,
  seenFailure = '';
/** Sa tête : « Projet / Conversation » de l'onglet ouvert. */
const sayHead = () => petit.titre($('thread-project-name').textContent, $('conversation-title').textContent);
if (typeof MutationObserver === 'function')
  for (const id of ['conversation-title', 'thread-project-name'])
    new MutationObserver(sayHead).observe($(id), { childList: true, characterData: true, subtree: true });
/** (0.6.602) What the pill says now (conversation-corner.mjs, pillView): composed here, no model asked. */
function sayPill() {
  // (0.6.811) The page changed, perhaps: what was looked at is on the screen or no longer, in the Chat too.
  sayLook();
  // (0.6.711) The window folded by going to the Chat or the Archives: the input has the words of the page again (the
  // Chat said « Que créer ? » after the Studio; planche Invites: « Que voulez-vous faire ? » there).
  if (document.body?.dataset?.chat !== 'open' && windowWords && $('prompt')?.placeholder === windowWords) sayInput();
  if (invite() !== invited) sayInput();
  // Dans le Chat, seulement par-dessus lui (une prise, les Paramètres).
  if (state.view === 'chat' && !couverte()) return;
  petit.dire(
    pillView({
      title: $('conversation-title')?.textContent || '',
      // (21/12) Celle de cette conversation (busyHere), pas la réponse d'une autre.
      answering: busyHere(),
      step: turnOf(state.conversationId)?.waitingForModel ? 'Le modèle se charge…' : 'Moodix AI répond',
      asks: state.demandes?.enCours()?.bloc.nom ?? '',
      activity: state.studio?.activity?.() ?? {},
      done,
      seenFailure,
    }),
  );
  // While it works, or for its second of colours: said again a few times a second, until it rests.
  if (['working', 'done'].includes(petit.boule.dataset.state) && !pillTimer)
    pillTimer = setTimeout(() => {
      pillTimer = null;
      sayPill();
    }, 400);
}
let pillTimer = null;

/** (0.6.602) A take made: « Prise 184 créée », the pill lit for a second (chat/petit.css). */
function madeNow(record) {
  const take = record?.outputs?.[0]?.take;
  done = { text: Number.isInteger(take) ? `Prise ${take} créée` : 'Création faite', at: Date.now() };
  sayPill();
  setTimeout(sayPill, DONE_MS + 30);
}
// (0.6.602) What the user looks at last: a take clicked in the Studio (its Prises, its bobine), or in the Archives.
// (0.6.811, Léo le 05/12) `from`: where it was clicked; `lookedShown`: it is on the screen now (lookedOnScreen, in
// conversation-corner.mjs). Its picture beside the dictation follows in every page (the Archives forgot it as one arrived, the
// Chat never had it): in colours while it is on the screen, under a grey veil once it no longer is. Only the one on the
// screen is the context of what is said: the words of the input, the chip of a dictation, `screen` of a message.
let looked = null,
  lookedShown = false;
// (0.6.841) The window of a media shows it: on the screen wherever it was opened (the Studio, the Chat).
const windowShows = look => !look.todo && Boolean(look.id) && assetsUI.shownTake()?.record?.id === look.id;
const lookedOn = () =>
  lookedOnScreen(looked, state.view, look => state.studio?.showsLook?.(look), windowShows);
/**
 * (0.6.841) A take deleted (`record`): no longer the one looked at. Its picture stayed beside the dictation, broken
 * once drawn again (its file is gone).
 */
function lookedGone(record) {
  if (!looked || looked.todo || looked.id !== record?.id) return;
  // (Another output of the same creation stays the one looked at.)
  const take = record.outputs?.[record.outputIndex ?? 0]?.take;
  if (Number.isInteger(take) && Number.isInteger(looked.take) && take !== looked.take) return;
  lookedNow(null);
}
function lookedNow(next) {
  // (The same one clicked again: its picture may have come since; its chip is not written twice.)
  const again = sameLook(next ?? null, looked);
  looked = next ?? null;
  lookedShown = lookedOn();
  // Clicked while a message is being written in the small window: its chip at the place of the cursor.
  const prompt = $('prompt');
  if (!again && document.body.dataset.chat === 'open' && Number.isInteger(looked?.take) && prompt.value.trim()) {
    const at = typeof prompt.selectionStart === 'number' ? prompt.selectionStart : prompt.value.length,
      before = prompt.value.slice(0, at),
      mark = (before && !/\s$/.test(before) ? ' ' : '') + takeMark(looked.take) + ' ';
    prompt.value = before + mark + prompt.value.slice(at);
    prompt.setSelectionRange?.(at + mark.length, at + mark.length);
    updateControls();
  }
  sayInput();
}
/** (0.6.811) The page shown or the screen of the Studio changed: what was looked at is on the screen, or no longer. */
function sayLook() {
  const now = lookedOn();
  if (now === lookedShown) return;
  lookedShown = now;
  sayInput();
}
/**
 * (0.6.811) The picture of what was looked at last, in a button of the dictation (`frame`: the pill's, the input's, one
 * node each, kept from one drawing to the next): in colours while it is on the screen, under a grey veil once it no
 * longer is (chat/saisie.css, .conv-look.is-before); its bubble says which. Null when there is none to show.
 */
function lookPicture(frame) {
  if (!looked?.thumb && looked?.media !== 'audio') {
    delete frame.dataset.look;
    return null;
  }
  const key =[looked.thumb, looked.media, looked.take, lookedShown].join('|');
  if (frame.dataset.look === key) return frame;
  frame.dataset.look = key;
  frame.className = 'conv-look' + (lookedShown ? '' : ' is-before');
  if (looked.thumb) {
    const picture = node('img');
    // (0.6.841) A picture that cannot be read (its take deleted elsewhere, its file gone): none, never a broken one.
    const of = looked;
    picture.onerror = () => {
      if (looked !== of) return;
      looked = { ...of, thumb: '' };
      sayInput();
        };
    picture.src = looked.thumb;
    picture.alt = '';
    frame.replaceChildren(picture);
  } else frame.replaceChildren(icone('son', 'petite'));
  frame.title = lookedBubble(looked, lookedShown);
  return frame;
}
const inputLook = node('span', 'conv-look');
/** (22/12, maquette) Moodix attend une réponse de l'utilisateur : la saisie dit qu'elle en est une autre. */
const asksYou = () => {
  const demande = state.demandes?.enCours()?.demande;
  // (Un agent en fond ne retient rien : la saisie reste celle de Moodix.)
  return (!demande?.fond && ![undefined, 'carte', 'remise'].includes(demande?.kind)) || Boolean(state.studio?.proposing?.());
};
/** Ce qu'elle dit alors ; '' : rien n'attend. */
const invite = () => (!asksYou() ? '' : state.demandes.question() ? 'Ou répondez avec vos mots…' : 'Ou dites-lui autre chose…');
let invited = '';
/** (0.6.602) The words of the input of the small window follow what is looked at (« Et l’image 183 ? »). */
let chatPlaceholder = null,
  // (0.6.711) The words the small window put there last.
  windowWords = null;
function sayInput() {
  const prompt = $('prompt'),
    windowed = document.body.dataset.chat === 'open';
  chatPlaceholder ??= prompt.placeholder;
  if (state.dictation?.busy?.('chat')) return;
  // (0.6.811) The words of what is on the screen now; under its veil, the words of the page.
  windowWords = windowed ? lookedWords(lookedShown ? looked : null, state.view) : null;
  invited = invite();
  state.plan?.suivre();
  // (La conversation d'un sous-agent à l'écran : la saisie dit que c'est à lui qu'on écrit.)
  if (!state.vueSousAgent?.ouverte()) prompt.placeholder = invited || (windowWords ?? chatPlaceholder);
  // The picture of what is looked at, stuck to the microphone of the input (chat/saisie.css). (0.6.811) In the page Chat
  // too (it had none there), under its veil; a node of its own, for its bubble.
  const mic = $('dictate'),
    picture = lookPicture(inputLook);
  mic.classList.toggle('has-look', Boolean(picture));
  if (!picture) inputLook.remove();
  else if (picture.parentNode !== mic) mic.append(picture);
}
/**
 * (0.6.841, Léo le 05/12) The small window follows everywhere: from the Studio to the Archives, and over the window
 * of a take. Open, it is held by the body, beside the page (the same node, moved: its place, its size, its lines and
 * what is being written stay; `moveBefore` keeps its scroll and its focus too): from the Studio to the Archives the
 * page fades and comes back (switchView), the window stays as it is. It goes back into the page as it folds.
 * (0.6.911) Over the window of a take as over the page: that window is no longer a modal dialog (takeOpened, below).
 */
const mediaDialog = $('original-dialog'),
  chatHome = $('chat-panel').parentNode;
function hostChat() {
  const panel = $('chat-panel'),
    host = document.body.dataset.chat === 'open' ? document.body : chatHome;
  if (panel.parentNode === host) return;
  const area = $('chat-area'),
    top = area.scrollTop,
    held = panel.contains(document.activeElement) ? document.activeElement : null;
  let moved = false;
  if (typeof host.moveBefore === 'function') {
    try {
      host.moveBefore(panel, null);
      moved = true;
    } catch {
      // (Refused: moved as below.)
    }
  }
  if (!moved) host.append(panel);
  if (area.scrollTop !== top) area.scrollTop = top;
  if (held && document.activeElement !== held) held.focus?.({ preventScroll: true });
}
/**
 * (0.6.911, « voir une prise », étape 1) A take open: its window under the bar, the page behind it and the bar dimmed
 * and out of reach (inert, moodix.css `body[data-take]`), but Moodix AI at the top right, its small window over the
 * take. From the Chat too, where Moodix AI is not otherwise: the conversation of the page is that small window while
 * the take is open, and goes back into the page as it closes. Heard by the attribute `open` of the window, in the same
 * turn: no picture is ever drawn without it.
 */
function takeOpened() {
  const open = mediaDialog.open;
  if (open) document.body.dataset.take = 'open';
  else delete document.body.dataset.take;
  // (21/12) The buttons of the window stay alive: Réduire, Agrandir, Fermer, and the bar that moves it.
  for (const part of document.querySelectorAll('.workspace, #window-bar > :is(.barre-lieux, .onglets, .barre-vers)')) part.inert = open;
  if (state.view === 'chat' && !couverte()) void closeChat();
}
if (typeof MutationObserver === 'function') {
  new MutationObserver(() => {
    takeOpened();
    // (What is looked at is on the screen while its window shows it, and no longer once it closes; from the Chat,
    // Moodix AI itself comes and goes with it.)
    sayPill();
  }).observe(mediaDialog, { attributes: true, attributeFilter: ['open'] });
  // Les Paramètres de même : ouverts sur le Chat, la boule vient ; refermés, la conversation reprend sa page.
  new MutationObserver(() => {
    if (state.view === 'chat' && !couverte()) void closeChat();
    sayPill();
  }).observe($('settings'), { attributes: true, attributeFilter: ['open'] });
  // (The Chat made the page, the small window folded by any way: back in the page.)
  new MutationObserver(hostChat).observe(document.body, { attributes: true, attributeFilter: ['data-chat'] });
}
/** (0.6.602) The small window opened (or folded): its head, its « + », its words, its failure seen. */
function windowOpened(open) {
  hostChat();
  petit.ouvrir(open);
  // (Its box changes of place and of padding: its height measured again, not the one it had in the page.)
  updateControls();
  if (open) {
    sayHead();
    seenFailure = state.studio?.activity?.()?.failure?.text ?? seenFailure;
  }
  sayInput();
  sayPill();
}
/**
 * (21/12, les Autorisations) Ce que Moodix AI lance seul sur cet ordinateur : un seul niveau pour les images et les
 * vidéos, « Tout autoriser » quand le serveur garde les deux à vrai (il les garde toujours égales), sinon « Toujours
 * demander ». Réglé dans Paramètres › Moodix AI, onglet Création, et par « Lancer directement » d'une demande.
 */
function creationLocaleSeule() {
  return state.generation?.autoAllow === true && state.generation?.autoAllowVideos === true;
}
/** Le niveau changé : gardé par le serveur ; il compte dès la création suivante, n'arrête jamais ce qui tourne. */
async function setCreationLocale(niveau) {
  try {
    const saved = await (await api('auto-launch', { niveau })).json();
    if (saved.generation) state.generation = saved.generation;
  } catch (error) {
    notice(error.message);
  }
  state.autorisations?.peindre?.();
}
state.corner = {
  made: madeNow,
  looked: lookedNow,
  removed: lookedGone,
  // (0.6.811) What a message says of it (`screen`, `before`); the page or the screen of the Studio changed.
  sent: studioScreen => lookedSent(looked, lookedOn(), studioScreen),
  screen: sayLook,
  mark: body => markTakes(body, node, icon),
  opened: windowOpened,
  say: sayPill,
};

// The welcome of the chat comes and goes with the first message: the examples written in the message box, the
// icon under it and the recent conversations follow it (« Écrivez à Moodix… » in a conversation).
// (0.6.454) In the Studio too, before the first message (agent-studio-maquette.md, 25/11): the Studio hides the
// welcome by the style alone, and its box of Moodix AI says « Écrivez à Moodix… ». (0.6.595) The examples
// (prompt-examples.mjs) are the Chat's alone.
const promptExamples = setupPromptExamples({
  prompt: $('prompt'),
  layer: $('prompt-example'),
  words: $('prompt-example-text'),
  icon: $('prompt-icon'),
  // (L'accueil seul : jamais le petit chat ouvert par-dessus les Paramètres.)
  shown: () => state.demarree && !$('welcome').hidden && document.body.dataset.view === 'chat' && document.body.dataset.chat !== 'open',
  // (0.6.601) In the window of Moodix, the scene of its start lets the example come 0.5 s after the message box
  // (desktop/dist/scene.js: « exemple » in `data-montre`); in a browser, at once.
  held: () => {
    const root = document.documentElement;
    return Boolean(root.dataset.scene) && !(root.dataset.montre ?? '').split(' ').includes('exemple');
  },
});
state.promptExamples = promptExamples;
const followWelcome = () => {
  promptExamples.refresh();
  projectUI.renderResume();
};
new MutationObserver(followWelcome).observe($('welcome'), { attributes: true, attributeFilter: ['hidden'] });
new MutationObserver(() => promptExamples.refresh()).observe(document.body, {
  attributes: true,
  attributeFilter: ['data-view', 'data-chat'],
});
new MutationObserver(() => promptExamples.refresh()).observe(document.documentElement, {
  attributes: true,
  attributeFilter: ['data-montre', 'data-scene'],
});
state.fond = setupFond();
// The room (« Salle obscure », room.mjs): the light of the latest take behind the page, made once per
// take; a take ready while the page is out of sight lights a dot on the icon of its tab (logo.md).
let newestTake;
state.onTakeDone = async () => {
  const newest = await refreshLight(api);
  if (newest && newestTake !== undefined && newest !== newestTake && document.hidden) showTakeReady();
  if (newest !== undefined) newestTake = newest;
};
void refreshLight(api).then(newest => {
  if (newestTake === undefined && newest !== undefined) newestTake = newest;
});
// The references of the project at hand: « # » in the message box lists them, « #ref3 » in a
// message shows its picture under the pointer.
const projectReferences = () => assetsUI.references(state.projectId || 'inbox');
const referencePicker = setupReferencePicker({
  input: $('prompt'),
  host: document.body,
  anchor: $('chat-form'),
  node,
  references: projectReferences,
  onPick: (item, typed) => writeReference(item.label, typed.start),
});
setupReferencePeek({
  root: $('messages'),
  page: document,
  node,
  lookup: number => projectReferences().find(item => item.reference === number) ?? null,
});
// An error nobody caught: said in a notice instead of a button that does nothing.
setupUnexpectedErrors({ notice, quiet: () => state.updating || state.closingApp });
document.addEventListener('visibilitychange', () => {
  document.documentElement.dataset.pageHidden = String(document.hidden);
  if (!document.hidden) refreshStatus();
});

/** Une bobine refusée au disque (plein) serait perdue avec la fenêtre : un dernier essai, puis la question. */
let bobineDemandee = false;
async function laisserLaBobine() {
  const bobine = state.studio?.bobine?.();
  if (!bobine?.refusee?.()) return true;
  bobineDemandee = true;
  try {
    return (
      (await bobine.garder()) ||
      (await demander('Fermer Moodix ?', { mots: 'La bobine n’a pas été enregistrée.', oui: 'Fermer' }))
    );
  } finally {
    bobineDemandee = false;
  }
}
// (Ce que la fenêtre ne peut pas savoir du serveur : fermeture.rs le demande avant de fermer.)
globalThis.moodixAGarder = () => Boolean(state.studio?.bobine?.()?.refusee?.());

// Le démarrage vient après tout le reste : il dessine le fil, qui se sert de ce qui précède. (Un nom déclaré plus bas
// n'existait pas encore : la page rechargée sur une réponse citant « #ref1 » s'arrêtait là. tests/demarrage.mjs.)
try {
  // (21/12) The bar of the window, drawn by the page in the window of Moodix (fenetre.mjs): its buttons work before
  // the server answers. Une prise ouverte : un clic dans son vide la ferme.
  setupWindowBar({
    clic: { attendu: () => mediaDialog.open, faire: () => mediaDialog.close() },
    avantDeFermer: async () => (await laisserLaBobine()) && state.programmes.laisserPartir(),
    questionOuverte: () => bobineDemandee || state.programmes.questionOuverte(),
  });
  poserDecoupe({ barre: $('window-bar') });
  const response = await fetch('/api/bootstrap');
  if (!response.ok) throw new Error('Impossible de joindre le serveur local.');
  const initial = await response.json();
  Object.assign(state, {
    token: initial.token,
    config: initial.config,
    globalInstructions: initial.instructions || '',
    models: initial.models || [],
    modelName: initial.modelName || '',
    status: initial.status,
    connected: true,
  });
  tokenKnown();
  // Its turns led by it, its state said on its fil: followed instead of asked every second.
  // Refused with its key, the server started again: its new key taken (serverRestarted), the fil goes on.
  state.fil = setupFil({
    cle: () => state.token,
    onTrou: () => {
      void refreshStatus();
      // Ce qui s'est écrit pendant ce temps dans la conversation montrée ; une réponse suivie ici se relit elle-même.
      const ici = state.conversationId;
      if (ici && state.saveHistory && !answering(ici)) void readAgain(ici, { dit: false });
    },
    onRefus: () => (state.updating || state.closingApp ? Promise.resolve(false) : serverRestarted()),
    // Le serveur parti, « Envoyer » s'éteint ; revenu, il se rallume.
    onLien: la => {
      void refreshStatus();
      if (!la) return;
      void state.programmes.relire();
      state.lectures.toutRelire();
    },
  });
  state.fil.ecouter('etat', status => void refreshStatus(status));
  void state.file.suivre(state.fil);
  state.fil.ecouter('bobine', ecrite => void state.studio?.bobine?.().changedThere?.(ecrite));
  state.fil.ecouter('trou', () => void state.studio?.bobine?.().relire?.());
  // (21/12) The tabs: what Moodix AI does in each conversation, and its newest take (fenetre/barre.mjs).
  state.fil.ecouter('etat', status => tabsUI.statut(status));
  tabsUI.suivre(state.fil, () => projectUI.takesChanged());
  tabsUI.statut(initial.status);
  state.fil.ecouter('projets', ({ projects }) => projectUI.recevoir(projects));
  state.fil.ecouter('conversation', ({ id, revision, title, echec, ajoutes, remplace, retire, toutes }) => {
    // Tout l'historique mis à la corbeille d'une autre fenêtre : les onglets qui ne sont pas à l'écran partent avec lui.
    if (toutes) {
      const parties = (state.historyItems ?? []).map(item => item.id).filter(une => une !== state.conversationId);
      return void refreshHistory()
        .then(() => parties.forEach(une => state.historyItems.some(item => item.id === une) || tabsUI.retiree(une)))
        .catch(() => {});
    }
    tabsUI.echec(id, echec);
    if (title) nameHere(id, title);
    // (Ce qu'une réponse y écrit se lit à sa fin : d'ici là, cette page garde la révision qu'elle a lue.)
    if (ajoutes?.length || remplace || retire) void ecriteAuServeur(id, { revision, ajoutes: ajoutes ?? [], remplace, retire });
    // Written by the server, not by this page: the list learns of it (a reload comes back to it, rememberTab). (22/12) Partie
    // avec la seule création qu'elle avait : elle quitte la liste, et son onglet si elle n'est pas à l'écran.
    const partie = state.saveHistory && !Number.isInteger(revision);
    if (partie && state.conversationId !== id) tabsUI.retiree(id);
    if (partie === (state.historyItems ?? []).some(item => item.id === id)) void refreshHistory().catch(() => {});
  });
  /** L'état lu pendant une réponse dit le modèle occupé, et un modèle en ligne ne redit pas de lui-même qu'il est libre, un instant après elle : « Envoyer » restait grisé. */
  async function modeleLibere() {
    for (let essai = 0; essai < 10 && state.status?.busy; essai++) {
      if (essai) await new Promise(suite => setTimeout(suite, 200));
      await refreshStatus();
    }
  }
  // Une réponse finie que cette page ne suivait pas (une autre fenêtre, ou finie avant qu'elle ne la suive).
  const seules = new Set();
  state.fil.ecouter('tour', ({ quoi, etat, id: tourId, tour, conversationId: id }) => {
    if (quoi === 'etat') state.remises?.repond(id);
    if (quoi === 'etat' && tour?.suite && !seules.has(tourId)) {
      seules.add(tourId);
      void suivreLaReponseQuiVientSeule(id);
      return;
    }
    if (quoi !== 'etat' || !['fini', 'interrompu', 'echec'].includes(etat)) return;
    void modeleLibere();
    if (answering(id)) return;
    if (state.saveHistory && state.conversationId === id) void readAgain(id, { dit: false });
  });
  suivreLesAvis(state.fil);
  verifierLesMaquettes({ fil: state.fil, api });
  // Une création finie ailleurs : la boule le dit (fenetre/annonce.mjs).
  annonceDesCreations({
    hote: $('top'),
    boule: petit.boule,
    api,
    fil: state.fil,
    projetDe: id => holderOf(id).projectId || state.projectId || 'inbox',
    // Les Archives ouvertes montrent la prise qui vient d'arriver ; le Studio aussi, même quand il ne l'a pas suivie.
    faites: () => {
      if (state.view === 'library') void libraryUI.refresh();
      state.studio.arrivees();
    },
    lieu: () => ({ vue: state.view, projet: state.projectId || 'inbox', chat: document.body.dataset.chat === 'open', prise: Boolean(document.body.dataset.take), reglages: $('settings').open }),
    // (Les Paramètres ouverts se ferment d'abord : la prise s'ouvrirait dessous.)
    ouvrir: (record, index) => {
      const voir = () => assetsUI.viewOutput(record, index);
      return $('settings').open ? requestSettingsClose(voir) : voir();
    },
  }).etat(initial.status);
  // (21/12) Les blocs des sous-agents suivent leurs tours, et la demande d'accord posée à leur nom.
  state.sousAgents.brancher(state.fil);
  state.programmes.brancher(state.fil);
  state.lectures.brancher(state.fil);
  state.films.suivre(state.fil);
  state.version = initial.version || '';
  tabLine();
  void state.miseAJour.chercher();
  // The room and the watermark kept (Paramètres › Interface), on the page from the start.
  interfaceUI.load(initial.preferences?.room, initial.preferences?.watermark);
  state.saveHistory = initial.preferences?.saveHistory === true;
  state.recentModels = initial.preferences?.recentModels ?? [];
  // (0.6.601) The bar and its right part are known now (the server's answer): shown at once in the window of Moodix,
  // where the pieces of the home come as they are ready (piecesReady).
  performance.mark?.('moodix:bootstrap');
  updateControls();
  piecesReady('barre', 'capsule');
  await projectUI.refresh().catch(error => notice('Projets indisponibles : ' + error.message));
  await refreshHistory();
  await assetsUI.refresh().catch(error => notice('Archives indisponibles : ' + error.message));
  // (0.6.680) Without the table of the page « Modèles »: read when the settings open.
  await workflowsUI.refresh({ table: false });
  await restoreUpdate();
  // A page of an older version, replaced while it was open: its draft and its conversation (0.5.128).
  await resumeAfterRestart();
  // A tab reloaded: its conversation and its view again (0.6.82); at launch, the welcome in the
  // project used last (0.6.5).
  // (21/12) The tabs kept, read first; a page reloaded takes its conversation back (its tab open), else the open tab
  // kept is shown again.
  tabsUI.relire();
  // (22/12) Reprise d'une mise à jour ou de « Redémarrer » : elle est déjà là, avec son brouillon ; rouverte par son
  // onglet, elle revenait à ses dernières lignes, et une nouvelle conversation perdait ce qui y était écrit.
  if (!(await retour.reprendre()) && !state.reprise && !state.conversationId && !(await tabsUI.reprendre())) welcomeInLastProject();
  // (22/12) Après une mise à jour ou « Redémarrer » : la vue, la place dans le fil, le Studio (sessionOfPage). Puis une
  // mise à jour que cette page, rechargée, avait commencée.
  await reprendreLEndroit(state.endroit);
  void state.miseAJour.reprendre();
  if (initial.warning) notice(initial.warning);
  dossierDesModeles(state.status);
  contextMeter.schedule();
  updateControls();
  // (0.6.601) The fil and the message box: the home is usable, without waiting for the Studio read ahead (below), the
  // recent conversations or the model. Then the recent ones, their pictures there.
  piecesReady('fil', 'saisie');
  void recentReady();
  // The Studio read ahead: drawn whole the first time it comes on screen.
  void firstScreens();
  // (Une fois la page dessinée et au repos : ni l'ouverture ni un premier geste ne l'attendent.)
  void screensDone.then(atRest).then(llmsAhead).catch(() => {});
} catch (error) {
  // Nothing is left waiting: each action then says itself what it could not do.
  tokenKnown();
  notice(error.message);
  updateControls();
  screensReady();
}
// L'accueil et ses exemples : une fois le démarrage passé, pas avant (rien ne s'écrit sur une page encore vide).
state.demarree = true;
followWelcome();
partirDeCeQuiEstEcrit();
/** Ce qui a été écrit pendant le démarrage est encore dans la saisie, et le message envoyé part. */
function partirDeCeQuiEstEcrit() {
  const saisie = $('prompt'),
    ecrit = state.ecritAuDepart ?? '';
  if (ecrit.trim() && !saisie.value.includes(ecrit)) {
    saisie.value = [saisie.value, ecrit].filter(texte => texte.trim()).join('\n');
    saisie.dispatchEvent(new Event('input', { bubbles: true }));
  }
  if (state.envoiAttendu) $('chat-form').requestSubmit();
}
/** Le prochain instant où la page n'a rien à faire, deux secondes au plus. */
function atRest() {
  return new Promise(done => (globalThis.requestIdleCallback ? requestIdleCallback(done, { timeout: 2000 }) : setTimeout(done, 200)));
}
/**
 * (22/12) « Vos LLM » lue d'avance, elle aussi : à la première ouverture des Paramètres, la liste arrivait après la page et
 * poussait tout ce qui est dessous. Ouverts entre-temps, ils la lisent eux-mêmes.
 */
async function llmsAhead() {
  if (state.settingsSession) return;
  const library = await (await api('models')).json();
  if (!state.settingsSession) applyModelLibrary(library);
}
/**
 * (0.6.565, his word of 1/12: « inclure absolument toutes les choses qui sont à charger dans le chargement de
 * Moodix ») What the first screens show, read before the page says it is ready: its fonts (a text drawn before its
 * font changed shape as it came), the tools and the takes of the Studio, and the Studio drawn once out of sight, so
 * that its pictures are there. Measured on a first opening of the Studio just after the launch: its pictures came
 * 160 to 200 ms after the click, and it was drawn again twice (at 350 and 760 ms). The window of Moodix (desktop/)
 * keeps its screen of launch until then; in a browser nothing waits for it. Never more than six seconds.
 */
function screensReady() {
  document.documentElement.dataset.ready = 'true';
  // (0.6.601) Whatever came of the start (a failure too): every piece of the home is shown, and the Studio clicked
  // meanwhile opens.
  piecesReady(...PIECES);
  performance.mark?.('moodix:pret');
  state.screensRead = true;
  screensRead();
  // Started: a file of the program that fails at a later loading is a first failure again (boot-guard.js).
  try {
    sessionStorage.removeItem('moodix-boot-retry');
  } catch {
    // (No storage.)
  }
}
/**
 * (0.6.601) The pieces of the home, as they are ready, on <html> (`data-pret`) with a mark of the moment
 * (`moodix:barre`…). In the window of Moodix, the scene of its start (desktop/dist/scene.js, `data-scene`) shows each
 * as it comes, in 0.5 s and 8 px from below (chat/accueil.css), and takes the page as usable once the first four are there;
 * in a browser nothing waits for them. Each is said once, in this order whatever the order of the calls.
 */
function piecesReady(...names) {
  const root = document.documentElement,
    ready = new Set((root.dataset.pret || '').split(' ').filter(Boolean));
  for (const name of names) {
    if (!PIECES.includes(name) || ready.has(name)) continue;
    ready.add(name);
    performance.mark?.('moodix:' + name);
  }
  const said = PIECES.filter(name => ready.has(name)).join(' ');
  if (root.dataset.pret !== said) root.dataset.pret = said;
}
/**
 * (0.6.601) Once the Éclipse of the scene of the window no longer moves (desktop/dist/scene.js: `data-scene` gone, or
 * « fin »), three seconds at most; at once in a browser.
 */
function sceneStill() {
  const root = document.documentElement,
    still = () => !root.dataset.scene || root.dataset.scene === 'fin';
  if (still()) return Promise.resolve();
  return new Promise(done => {
    const look = new MutationObserver(() => {
      if (!still()) return;
      look.disconnect();
      done();
    });
    look.observe(root, { attributes: true, attributeFilter: ['data-scene'] });
    setTimeout(() => {
      look.disconnect();
      done();
    }, 3000);
  });
}
/** (0.6.601) The recent conversations, once their pictures are there (1.2 s at most): they come last. */
async function recentReady() {
  const pictures = [...$('resume-list').querySelectorAll('img')].map(picture => picture.decode?.().catch(() => {}));
  await Promise.race([Promise.all(pictures), new Promise(done => setTimeout(done, 1200))]);
  piecesReady('recentes');
}
async function firstScreens() {
  const within = ms => new Promise(done => setTimeout(done, ms));
  try {
    await Promise.race([
      (async () => {
        const fonts = [...(document.fonts ?? [])].map(face => face.load().catch(() => {}));
        const read = studioUI.prefetch();
        // (0.6.601) In the window of Moodix, the Studio drawn out of sight once the Éclipse of its start is in place:
        // its flight is not held by the page at work (sceneStill).
        await sceneStill();
        await read;
        // Out of sight (the Chat is on screen): its pictures are asked for now, not at the first click on « Studio ».
        if (document.body.dataset.view !== 'studio') studioUI.render();
        const pictures = [...$('studio-view').querySelectorAll('img')].map(image => image.currentSrc || image.src);
        await Promise.all([...fonts, ...[...new Set(pictures.filter(Boolean))].map(read)]);
      })(),
      within(6000),
    ]);
  } catch {
    // Said when the Studio opens, which reads them again.
  } finally {
    screensReady();
  }
}
