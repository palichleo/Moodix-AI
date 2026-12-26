import { donner } from './ancien-nom.mjs';
import { refreshLight, showTakeReady } from './room.mjs';
import { setupFond } from './vivant/fond.mjs';
import { setupReferencePeek, setupReferencePicker } from './reference-picker.mjs';
import { setupUnexpectedErrors } from './unexpected-errors.mjs';
import { setupLibrary } from './prises/archives.mjs';
import { setupCitedTakes } from './cited-takes.mjs';
import { projectLabel, setupProjectNavigation } from './project-navigation.mjs';
import { setupSettingsSearch } from './settings-search.mjs';
import { setupSettingsTabs } from './settings-tabs.mjs';
import { setupSettingsPages } from './settings-pages.mjs';
import { setupCoquille } from './parametres/coquille.mjs';
import { setupModelCopies } from './parametres/copies.mjs';
import { setupCloudSettings } from './cloud-settings.mjs';
import { setupComputerLive } from './computer-live.mjs';
import { setupInterfaceSettings } from './parametres/interface.mjs';
import { setupHelpTips, wholeWhenCut } from './help-tips.mjs';
import { blocDeLaFile, fileDesCreations } from './studio/file.mjs';
import { parLaFile } from './studio/lancer.mjs';
import { retourALOnglet } from './fenetre/retour.mjs';
import { annonceDesCreations } from './fenetre/annonce.mjs';
import { setupAssets } from './assets-ui.mjs';
import { setupCopy } from './copy.mjs';
import { conversationTitle } from './transcript.mjs';
import { setupSettingsGuard } from './settings-guard.mjs';
import { setupSettingsAutosave, watchSettingsFields } from './settings-autosave.mjs';
import { setupContextMeter } from './context-meter.mjs';
import { setupMiseAJour } from './fenetre/mise-a-jour.mjs';
import { compactSession } from './fenetre/reprise.mjs';
import { setupNativeWorkflows } from './native-workflow-ui.mjs';
import { prepareImages } from './images.mjs';
import { layoutCaption } from './layout-boxes.mjs';
import { setupStudio } from './studio.mjs';
import { setupDictation } from './dictation.mjs';
import { petitChat } from './chat/petit.mjs';
import { demander } from './composants/question.mjs';
import { icone } from './composants/noeud.mjs';
import { avancer, vif } from './vivant/vif.mjs';
import { setupDictationSettings } from './dictation-settings.mjs';
import { setupGraphicsCards } from './graphics-cards-ui.mjs';
import { setupTokenControls, setupComputeControls, setupTemperatureControl } from './settings-controls.mjs';
import { waitForModel } from './model-ready.mjs';
import { setupRemoteModels } from './remote-llm-ui.mjs';
import { setupLlmAdd } from './llm-add.mjs';
import { setupModelChoice, thinkingLevel } from './model-choice.mjs';
import { quiDemande } from './chat/demandes/accords.mjs';
import { demandesDuChat } from './chat/demandes/demandes.mjs';
import { registreDesSousAgents } from './chat/sous-agents.mjs';
import { vueSousAgent } from './chat/vue-sous-agent.mjs';
import { bandeDuChat } from './chat/bande.mjs';
import { programmesDuChat } from './chat/programmes.mjs';
import { lecturesDuChat } from './chat/lectures.mjs';
import { messagesEnAttente } from './chat/attente.mjs';
import { seraitPerdu } from './fenetre/depart.mjs';
import { remisesDuChat } from './chat/remettre.mjs';
import { setupWindowBar } from './fenetre/fenetre.mjs';
import { setupTabs } from './fenetre/barre.mjs';
import { poserDecoupe } from './fenetre/decoupe.mjs';
import { setupWorkspace } from './workspace.mjs';
import { setupAutorisations } from './autorisations.mjs';
import { setupPromptExamples } from './prompt-examples.mjs';
import { partir } from './chat/passage.mjs';
import { setupGlassSelects } from './glass-menu.mjs';
import { chapitres } from './chat/chapitres.mjs';
import { filLeger } from './chat/fil-leger.mjs';
import { suivreLeFil } from './chat/vide.mjs';
import { sansCurseurPerdu } from './fenetre/curseur.mjs';
import { panneauDuPlan } from './chat/plan.mjs';
import { creationsDuChat } from './chat/creations/creations.mjs';
import { gestesDesPrises } from './chat/creations/gestes.mjs';
import { prisesDuFil } from './chat/creations/prise.mjs';
import { filmsDuChat } from './chat/film/films.mjs';
import { setupExternalLinks } from './external-links.mjs';
import { setupChemins } from './chat/chemins.mjs';
import { fillCopies, needsCopies } from './session-copies.mjs';
import { setupFil } from './fil.mjs';
import { verifierLesMaquettes } from './chat/apercu/dessin.mjs';
import { maquettesDuChat } from './chat/apercu/maquettes.mjs';
import { conversationGardee, reprendreLeTour, suivreLesAvis, tourParLeServeur, tourVivant } from './tours.mjs';
import { node, icon, axolitheMark } from './page/dessins.mjs';
import { avis } from './page/avis.mjs';
import { prisesDuDepart } from './page/prises-du-depart.mjs';
import { versLeServeur, serveurEnPlace, TAB } from './page/serveur.mjs';
import { modelesLocaux } from './parametres/llm/modele.mjs';
import { registre, UNTITLED } from './conversations/registre.mjs';
import { commandes } from './page/commandes.mjs';
import { piecesJointes } from './chat/saisie/joindre.mjs';
import { brouillons, leftKey } from './conversations/brouillons.mjs';
import { enregistrement } from './conversations/enregistrer.mjs';
import { conversationsDeCote } from './conversations/de-cote.mjs';
import { filDuChat, pinChat } from './chat/fil/ecrire.mjs';
import { relecture, savedUser } from './chat/fil/relire.mjs';
import { messagesQuiAttendent } from './chat/saisie/attendre.mjs';
import { pageDUnLLM } from './parametres/llm/page.mjs';
import { reglagesGardes } from './parametres/garder.mjs';
import { moteurs, GENERATION_FOLDERS, isGreyed } from './parametres/moteurs.mjs';
import { listeDesLLM } from './parametres/llm/liste.mjs';
import { pagesDesComptes } from './parametres/comptes.mjs';
import { reglagesDeLAgent } from './parametres/agent.mjs';
import { corbeille } from './conversations/corbeille.mjs';
import { memoireDeLaPage } from './memoire/page.mjs';
import { ouvertureDesParametres } from './parametres/ouvrir.mjs';
import { repartir } from './chat/saisie/repartir.mjs';
import { modelesManquants } from './chat/demandes/manque.mjs';
import { creationsDuFil } from './chat/fil/creations.mjs';
import { demarrage } from './page/demarrage.mjs';
import { tourDuServeur } from './chat/tour.mjs';
import { llmGardes } from './parametres/llm/garder.mjs';
import { ouverture } from './conversations/ouvrir.mjs';
import { dicteeDuChat } from './chat/saisie/dicter.mjs';
import { axolitheAilleurs } from './chat/ailleurs.mjs';
import { vues } from './fenetre/vues.mjs';
import { envoi } from './chat/saisie/envoyer.mjs';
import { restauration } from './conversations/restaurer.mjs';
import { arret } from './fenetre/arret.mjs';
import { creationsALaMain } from './studio/creer.mjs';
import { gestesDuStudio, indexed } from './studio/gestes.mjs';

const $ = id => document.getElementById(id);
/** La fenêtre d'une prise. */
const mediaDialog = $('original-dialog');
/** L'état de la page. */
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
  // (21/12) Quelque chose tourne : une réponse d'Axolithe dans n'importe quelle conversation, ou une création de la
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
  // (21/12) Le registre des tours (beginTurn) : la réponse d'Axolithe en cours dans chaque conversation, par son id.
  turns: new Map(),
  // (21/12) Les conversations mises de côté, par leur id (setAside) : plusieurs à la fois, une par conversation.
  asides: new Map(),
};

/**
 * Ce que les parties de la page se donnent. Chacune (un module, une fonction) y prend ce qu'il lui faut et y remet ce qu'elle sait
 * faire : en tête de son module, ce qu'elle reçoit des parties posées avant elle ; `axolithe.nom`, dans son code, ce qui n'existe
 * qu'après elle. Ici, le branchement seul : quelle partie, dans quel ordre, et ce que la page donne à chaque lieu.
 */
const axolithe = {
  $, state, mediaDialog, node, icon,
  // Ce qui attend l'utilisateur, le serveur ou un modèle : les essais mettent le leur à la place.
  demander, partir, prepareImages, waitForModel, conversationGardee, reprendreLeTour, tourParLeServeur, tourVivant,
};
for (const partie of [
  avis, versLeServeur, modelesLocaux, registre, commandes, piecesJointes, brouillons, enregistrement, conversationsDeCote,
  filDuChat, relecture, messagesQuiAttendent, pageDUnLLM, reglagesGardes, moteurs, listeDesLLM, pagesDesComptes,
  reglagesDeLAgent, corbeille, ouvertureDesParametres, repartir, modelesManquants, creationsDuFil, demarrage, tourDuServeur, llmGardes, memoireDeLaPage,
  ouverture, dicteeDuChat, axolitheAilleurs, vues, envoi, restauration, arret, creationsALaMain, gestesDuStudio,
])
  Object.assign(axolithe, partie(axolithe));
const {
  notice, oublierAvis, tokenKnown, api, serverRestarted, applyModelLibrary, localModelName, holderOf, shownHere, titleOf,
  workHeld, payingJob, turnOf, answering, leModeleRepond, asideOf, allAsides, beginWork, endWork, chatTake, backHere,
  updateControls, dossierDesModeles, refreshStatus, writeReference, ecouterLesFichiers, remettreDansLaSaisie,
  rendreLesMessages, brouillonDuProjetRetire, historiqueEcrit, setConversationTitle, refreshHistory, changePreferences,
  persistConversation, readAgain, mayBeginBeside, scrollToBottom, renderText, userMessage, dossierDuProjet,
  reponseDuSousAgent, ecriteAuServeur, rerender, rememberLLMValues, keepLLMMemory, keepSetting, settingsRefused,
  keepFieldInHand, settingsKept, partiesDesParametres, pythonSaid, freeMemory, checkComponents, stopEngine, loadSystemInfo,
  recoverGPU, renderLLMList, filterLLMList, chooseDetectedModel, addressLeft, openAccountPage, accountPageLeft,
  accountPageChanged, agentChanged, changeAgent, creationLocaleSeule, setCreationLocale, confirmHistoryDeletion,
  clearHistory, putInBin, tokenSaved, requestSettingsClose, openSettings, parametresFermes, openFound, paintGraphicsCards, openCloudLit,
  ecouterLocaliser, creationsPerdues, projectTakes, garderLeResultat, modeleQuiManque, gesteDuFil, ecouterLesConversations,
  partirDeCeQuiEstEcrit, lireLesLLMEnAvance, screensReady, piecesReady, recentReady, firstScreens, chatRequest,
  suivreLeSousAgent, addLLM, removeLLM, welcomeInLastProject, loadConversation, sendAfterDictation, dicteeGardee,
  dictatedAway, couverte, openChat, closeChat, sayHead, sayPill, asksYou, hostChat, takeOpened, coin, showLibrary,
  toBobine, showBobine, openBobine, bobineFromArchives, tabLine, backFromLibrary, openInFace, afterMove, revealStudio,
  showStudio, showChat, goTo, goHome, answerQuestion, sendMessage, sessionOfPage, reprendreLEndroit, restoreUpdate,
  resumeAfterRestart, rendreLaSession, rechargerApres, shutdownApplication, restartApplication, creationsEnCours,
  bobineEnQuestion, laisserLaBobine, runInStudio, windowMakeHeld, makeFromWindow, castOfTake, prendreAuStudio, animateTake,
  actOnTake, turnInStudio, inStudioOf, castInWindow, castSheet,
} = axolithe;

// Chaque création de la page passe par la file du serveur, qui la fait à son tour, page fermée ou non, et l'écrit dans sa
// conversation. Une création payante part tout de suite, à son prix.
state.file = fileDesCreations({ api });
const parFile = parLaFile({ api, file: state.file }),
  fileBlock = blocDeLaFile({ file: state.file, titreDe: id => titleOf(id), rater: error => notice(error.message), reprise: () => state.studio?.reprise });
const creerParLaFile = (axolithe.creerParLaFile = (proposal, options) => (proposal?.cloud ? runInStudio(proposal, options) : parFile.run(proposal, options)));

axolithe.tokenControls = setupTokenControls($);
axolithe.computeControls = setupComputeControls($);
const temperatureControl = (axolithe.temperatureControl = setupTemperatureControl($));
// The one tooltip of the page: the « ? » of the settings and of the Studio, the names of the
// controls (their titles become its tips), in one bubble (help-tips.mjs).
const helpTips = (axolithe.helpTips = setupHelpTips(document.body));
sansCurseurPerdu();
// No list of the system (white on white in the dark room): each `<select>` shown is a menu of glass.
setupGlassSelects(document.body);
// (0.6.783) A link that leaves Axolithe (« Lire » a licence, a page of Hugging Face): in the window of Axolithe, where a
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
const settingsTabs = (axolithe.settingsTabs = setupSettingsTabs({
  list: $('settings-tabs'),
  onShow: name => {
    // (0.6.650) A tab chosen shows its own page, never a sub-page left open in it.
    settingsPages.open(name);
    $('settings').dataset.tab = name;
    // (0.6.685) Cloud reads its accounts each time it shows; Axolithe takes its cards back (Cloud borrows them).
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
}));
/**
 * (0.6.650) The sub-pages, « ‹ onglet » before their title (settings-pages.mjs). « Ordinateur et moteurs » reads
 * the versions of the programs when it opens, as the tab « Mise à jour » did.
 */
const settingsPages = (axolithe.settingsPages = setupSettingsPages({
  root: $('settings-form'),
  onChange: (panel, page) => {
    helpTips.hide();
    $('settings-body').scrollTop = 0;
    $('settings').dataset.page = page;
    // La mémoire n'est lue que quand son bloc (l'onglet) ou sa page se montrent.
    if (panel === 'ai' && $('settings').open) axolithe.memoireUI?.montree(page);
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
}));
// (0.6.663) « Votre ordinateur · en direct » (computer-live.mjs).
const computerLive = setupComputerLive({ $, node, api });
const modelCopies = setupModelCopies({ $, api, notice });
const settingsSearch = (axolithe.settingsSearch = setupSettingsSearch({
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
}));
/**
 * (0.6.800) The settings save themselves (settings-autosave.mjs; their parts are given further down, once what they
 * keep is set up). A save refused is said in their notice, which a save begun again clears.
 */
const settingsAutosave = (axolithe.settingsAutosave = setupSettingsAutosave({
  say: error => settingsRefused(error),
  started: () => {
    $('config-error').hidden = true;
  },
  // (Réécriture en Rust) What the status of the server still says (a chat engine that did not start) is shown again
  // once the save is made: the page served by Rust follows the status on its stream of events and no longer asks it
  // every 1,2 s, which brought it back before.
  kept: () => updateControls(),
}));
// Fond, éclairage, grain (the Interface tab): applied at once, and kept at once.
const interfaceUI = (axolithe.interfaceUI = setupInterfaceSettings({ $, node, api, onChange: () => void settingsAutosave.schedule('room') }));

// (0.6.663) Closed: the computer is no longer measured.
$('settings').addEventListener('close', () => computerLive.close());
const projectUI = (axolithe.projectUI = setupProjectNavigation({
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
  onRender: () => axolithe.tabsUI?.sync(),
  newTab: project => axolithe.tabsUI.nouvel(project),
  says: id => axolithe.tabsUI.ditDe(id),
  onMoved: (id, project) => axolithe.tabsUI.deplacee(id, project),
  onProjectGone: id => {
    axolithe.tabsUI.projetRetire(id);
    brouillonDuProjetRetire(id);
  },
}));
/**
 * (21/12, les onglets en haut) What a tab asks of the page, its end said to the tabs (fenetre/barre.mjs, montrer): once the page is there,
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
axolithe.tabsUI = setupTabs({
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
// (21/12, décision 10) In the window of Axolithe: Ctrl+T a new tab, Ctrl+W closes the open one, Ctrl+Tab and
// Ctrl+Maj+Tab the next and the one before. In a browser, its own keys stay its own (the middle click closes there too).
document.addEventListener?.('keydown', event => {
  if (!document.documentElement.dataset.fenetre || !event.ctrlKey || event.altKey || event.metaKey || event.isComposing) return;
  const key = event.key.toLowerCase();
  if (key === 'tab') axolithe.tabsUI.voisin(event.shiftKey ? -1 : 1);
  else if (key === 't' && !event.shiftKey) axolithe.tabsUI.nouvel();
  else if (key === 'w' && !event.shiftKey) axolithe.tabsUI.fermerOuvert();
  else return;
  event.preventDefault();
});
// What is written in a new conversation: its tab no longer gives its place to a conversation opened from the panel.
$('prompt').addEventListener('input', () => {
  axolithe.tabsUI.ecrit($('prompt').value);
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
const assetsUI = (axolithe.assetsUI = setupAssets({
  api,
  state,
  node,
  icon,
  notice,
  onChange: () => contextMeter.schedule(),
  onBusy: () => updateControls(),
  versions: state.maquettes.versions,
  // (0.6.602) A take opened in the Archives is what the user looks at: the context of what is said to Axolithe.
  // (0.6.811) The one its window shows, reached by ‹ › too (the first one opened stayed the one looked at).
  // (0.6.841) Opened from the Studio (a click on a take of its Prises) or from the Chat (the card of a creation)
  // too: it did not count as looked at there. `from`: the page it was opened over; `shown`, while its window shows it.
  onShown: (record, index) => {
    const output = record?.outputs?.[index ?? 0] ?? {},
      media = ['video', 'audio', 'object'].includes(record?.mediaType) ? record.mediaType : 'image',
      projet = record?.projectId || state.projectId || 'inbox';
    state.corner?.looked({
      media,
      take: Number.isInteger(output.take) ? output.take : null,
      id: record?.id ?? '',
      projet: projet === (state.projectId || 'inbox') ? '' : projectLabel((state.projects ?? []).find(un => un.id === projet)),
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
  // character or place in the panel of the window (studio/prises/menu.mjs, castSheet).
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
}));
// The library: every creation; a click shows it whole, its conversation opens it.
const libraryUI = (axolithe.libraryUI = setupLibrary({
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
  openBobine: ({ id }) => openBobine(id),
  // (0.6.928, Léo le 14/12) A right click on a take: the menu of the Studio, its actions in the Studio of its
  // conversation (inStudioOf).
  takeMenu: (record, anchor, focus, hooks) => studioUI.takeMenu(record, anchor, focus, { ...hooks, act: run => inStudioOf(record, run), lay: () => bobineFromArchives([record]) }),
  // (0.6.623) « Mettre dans une bobine »: the takes chosen at the end of the bobine open.
  toBobine: records => bobineFromArchives(records),
  castOf: record => castOfTake(record),
}));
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
axolithe.citedTakes = setupCitedTakes({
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
// Paramètres › Axolithe › Dictée: its model at once, and its settings too since 0.6.800 (dictation-settings.mjs).
const dictationUI = (axolithe.dictationUI = setupDictationSettings({
  $,
  node,
  api,
  dictation: state.dictation,
  onChange: () => void settingsAutosave.schedule('dictation'),
}));
$('settings').addEventListener('close', () => dictationUI.close());
// Paramètres › Application › Cartes graphiques (graphics-cards-ui.mjs): kept with the preferences at each choice.
axolithe.graphicsUI = setupGraphicsCards({ $, node, icon, api, onChange: () => void settingsAutosave.schedule('gpus') });
// Asked through the state, as the Studio is: from here on, and never by a piece of the page that runs without it.
state.paintGraphicsCards = paintGraphicsCards;
const lesPrises = prisesDuDepart(api);
const studioUI = (axolithe.studioUI = setupStudio({
  api: lesPrises.studio,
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
  mark: () => axolitheMark()[0],
  recoverGPU: () => recoverGPU(),
  // (0.6.466) `own`: asked for what follows a take of the Studio (its next try, the next request of its queue), which
  // the work of the page is: not held by it, wherever the page is meanwhile.
  blocked: (own = false) =>
    (own ? '' : workHeld()) ||
    (state.generating || leModeleRepond()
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
  // Why « Générer » is greyed: a work in another conversation, or Axolithe answering in this one
  // (its proposals set in the Studio are answered there, they hold it).
  // (21/12) Sa réponse est dans le registre des tours (answering), plus dans state.work.
  elsewhere: () =>
    workHeld() ||
    (((state.work && shownHere(state.work.conversationId)) || answering()) && !state.studio?.holds?.()
      ? state.status.toolJob
        ? 'Génération en cours dans cette conversation : attendez sa fin.'
        : 'Axolithe répond : attendez la fin de sa réponse.'
      : ''),
  paying: () => (payingJob() ? 'Une création payante est en cours : attendez sa fin.' : ''),
  nameOf: id => titleOf(id),
  // The pointer of Axolithe sets the Studio: the places of the page wait for it (2 to 3 s).
  onLock: () => updateControls(),
  onChange: () => refreshStatus(),
  conversation: () => state.conversationId,
  // The Sortie of the Studio shows the creations of the whole project.
  project: () => state.projectId || 'inbox',
  projects: () => state.projects ?? [],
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
  // (0.6.552) The answer to the question of Axolithe over « Générer »: a message of the conversation, alone (0.6.558).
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
}));
state.studio = studioUI;
state.file.ecouter(() => state.studio.fileChanged());
const workflowsUI = (axolithe.workflowsUI = setupNativeWorkflows({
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
}));
workflowsReady = true;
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
});
window.addEventListener('pagehide', () => {
  // (0.6.469) The page goes away (reloaded, closed): from here its requests fail by themselves. What they asked for
  // goes on at the server: nothing is cancelled nor taken back for it.
  state.leaving = true;
  retour.garder();
  // The generation this tab started: another tab may follow it at once (0.6.86); reloaded, this
  // same tab follows it again.
  if (state.token && state.status?.toolJob?.owner === TAB)
    void fetch('/api/tools/leave', {
      method: 'POST',
      keepalive: true,
      headers: { Authorization: `Bearer ${state.token}`, 'Content-Type': 'application/json', 'X-Axolithe-Tab': TAB },
      body: '{}',
    }).catch(() => {});
});

// (0.6.800) The settings close at once, nothing asked (settings-guard.mjs): the field in hand is kept first.
axolithe.settingsGuard = setupSettingsGuard({
  dialog: $('settings'),
  close: () => {
    keepFieldInHand();
    $('settings').close();
  },
});
partiesDesParametres();
// The fields kept when they are left and at Entrée; the field in hand when the settings close. (The switches and the
// folders of the generation: GENERATION_FOLDERS, beside updateControls.)
axolithe.settingsFields = watchSettingsFields(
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
// The APIs of Paramètres › Axolithe, beside the local LLMs (remote-llm-ui.mjs).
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
    // (0.6.791) The page of an account of Axolithe follows: its fiche drawn again, or left once it is connected.
    accountPageChanged();
  },
  // The icon Réglages of a service in « Vos LLM »: its fiche, in a sub-page of Axolithe (0.6.791; before, the page
  // of its account in Paramètres › Cloud, another tab) ; of a server at an address: its editor, in its sub-page.
  onAccount: id => openAccountPage(id),
  onAddress: item => {
    $('api-remove').hidden = !item;
    state.addressItem = item;
    // (0.6.790) Where its page is opened from: « ‹ » names that place and leads back there (Ajouter un LLM, a page
    // of Cloud), never to a page not passed by.
    if (settingsPages?.page?.('ai') !== 'adresse') {
      const from = state.fromCloud || (settingsPages?.page?.('ai') === 'ajout' ? 'ajout' : ''),
        place = from?.cloud ? 'Cloud' : from === 'ajout' ? 'Ajouter un LLM' : 'Axolithe';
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
$('api-back').onclick = () => (state.remoteUI.editing() ? state.remoteUI.leave() : addressLeft());
$('account-back').onclick = accountPageLeft;
/**
 * (0.6.685) Paramètres › Cloud (cloud-settings.mjs): the accounts, the page of each, the agreement of the first
 * activation, the spending of the month; its amount at the right of « Cloud ». The cards of Axolithe are taken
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
  // (0.6.791) « Un compte »: a sub-page of Axolithe, the fiches of the accounts still to connect (before, Paramètres ›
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
const contextMeter = (axolithe.contextMeter = setupContextMeter({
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
}));
// À gauche du fil, un trait par échange ; à droite, le plan qu'Axolithe s'est donné, pendant sa réponse.
suivreLeFil({ messages: $('messages'), demandes: $('demandes') });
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
$('settings').addEventListener('close', parametresFermes);
ecouterLocaliser();
axolithe.coquille = setupCoquille({ $, fermer: () => requestSettingsClose() });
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
  suivant: () => serveurEnPlace(2000),
  // Une version plus récente est proposée, ou ne l'est plus : le point sur la roue, la ligne « Axolithe » des moteurs.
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
    await historiqueEcrit();
    if (bobine === false) throw Object.assign(new Error('La bobine n’a pas été enregistrée.'), { quoi: 'session' });
    return kept;
  },
  session: () => compactSession(sessionOfPage()),
  rendre: rendreLaSession,
  recharger: rechargerApres,
  dire: mots => ($('live-status').textContent = mots),
});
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
  // A local LLM chosen in the menu, as in Paramètres › Axolithe: config.json takes it.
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
// Tout ce qu'Axolithe demande, au bout du fil, ou à la place de la saisie. Le serveur garde ce qui est autorisé (/api/agent).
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
  quandBloque: (talkId, oui) => axolithe.tabsUI?.bloquee(talkId, oui),
});
// Remettre les fichiers comme avant une réponse (chat/remettre.mjs).
state.remises = remisesDuChat({
  api,
  fil: $('messages'),
  conversation: () => state.conversationId,
  messages: () => state.messages,
  demandes: state.demandes,
  noter: ecriteAuServeur,
  pret: historiqueEcrit,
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
    ouvrir: ({ id }) => void closeChat().then(() => openBobine(id)),
    montre: bobine => state.view === 'studio' && state.studio?.bobine().state().montage?.id === bobine?.id,
    empeche() {
      if (state.updating || state.closingApp || state.loadingHistory) return 'Axolithe est occupé : réessayez dans un instant.';
      const tenu = state.studio.heldProject();
      return tenu && tenu !== (state.projectId || 'inbox') ? 'Une création est en cours dans un autre projet : écrivez ce film après elle.' : '';
    },
  },
  garder: garderLeResultat,
  titreDe: titleOf,
  projetDe: id => holderOf(id).projectId || state.projectId || 'inbox',
  misDeCote: id => Boolean(asideOf(id)),
  quandAttend: (talkId, oui) => axolithe.tabsUI?.bloquee(talkId, oui),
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
// Les sous-agents : leurs lignes dans la réponse d'Axolithe ou dans la bande, et la conversation de l'un d'eux à la place de la principale.
state.sousAgents = registreDesSousAgents({
  api,
  bande: enMarche,
  ouvrir: fiche => state.vueSousAgent.ouvrir(fiche),
  accorder: args => state.demandes.accord(args),
  rendre: (target, text) => renderText(target, text),
  dossier: dossierDuProjet,
  notice,
});
// Les programmes que l'agent laisse tourner. Eux et les agents s'arrêtent avec Axolithe, qui le demande avant.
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
state.workspace = setupWorkspace({
  $,
  api,
  getProject: () => state.projectId || 'inbox',
  getStatus: () => state.status,
  notice,
  onChange: vue => agentChanged(vue),
});
// (21/12) Les Autorisations (autorisations.mjs), à la place de la carte « Capacités » : un niveau par fournisseur
// connecté, la Création locale, l'option cachée (clic droit) qui désactive une capacité. Les fournisseurs suivent les
// comptes en direct : une connexion d'Axolithe (remote-llm-ui.mjs) ou un compte de Cloud (cloud-settings.mjs) qui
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
donner(globalThis, 'axolitheCreations', creationsEnCours);
document.addEventListener('keydown', event => {
  if (event.key !== 'Escape' || event.defaultPrevented || document.querySelector('dialog:modal')) return;
  // (Les Paramètres répondent eux-mêmes à Échap, sauf depuis le petit chat ouvert sur eux : il se replie d'abord.)
  if ($('settings').open && !$('chat-panel').contains(event.target)) return;
  // (21/12) La vue d'un sous-agent : Échap ramène à la conversation principale, là où vous étiez.
  if (!mediaDialog.open && state.vueSousAgent?.touche(event)) return;
  // The small window of the chat folds back into Axolithe; over a take, only with the focus in it.
  if (document.body.dataset.chat === 'open' && (!mediaDialog.open || $('chat-panel').contains(event.target)))
    void closeChat({ refocus: true });
  // (0.6.911) A take open, the focus beside its window (Axolithe in the bar): Échap does what it does in the window.
  else if (mediaDialog.open) assetsUI.reculerDeLaVue();
});
ecouterLesFichiers();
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

// ------------------------------------------------------------------ Axolithe ailleurs que dans le Chat
// La boule, et le petit chat qu'elle ouvre : la conversation de la page, posée sur le Studio, les Archives ou une prise.
const petit = (axolithe.petit = petitChat({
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
}));
if (typeof MutationObserver === 'function')
  for (const id of ['conversation-title', 'thread-project-name'])
    new MutationObserver(sayHead).observe($(id), { childList: true, characterData: true, subtree: true });
if (typeof MutationObserver === 'function') {
  new MutationObserver(() => {
    takeOpened();
    // (What is looked at is on the screen while its window shows it, and no longer once it closes; from the Chat,
    // Axolithe itself comes and goes with it.)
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
state.corner = coin;

// The welcome of the chat comes and goes with the first message: the examples written in the message box, the
// icon under it and the recent conversations follow it (« Écrivez à Axolithe… » in a conversation).
// (0.6.454) In the Studio too, before the first message (agent-studio-maquette.md, 25/11): the Studio hides the
// welcome by the style alone, and its box says « Écrivez à Axolithe… ». (0.6.595) The examples
// (prompt-examples.mjs) are the Chat's alone.
const promptExamples = setupPromptExamples({
  prompt: $('prompt'),
  layer: $('prompt-example'),
  words: $('prompt-example-text'),
  icon: $('prompt-icon'),
  // (L'accueil seul : jamais le petit chat ouvert par-dessus les Paramètres.)
  shown: () => state.demarree && !$('welcome').hidden && document.body.dataset.view === 'chat' && document.body.dataset.chat !== 'open',
  // (0.6.601) In the window of Axolithe, the scene of its start lets the example come 0.5 s after the message box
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
  lesPrises.oublier();
  const newest = await refreshLight(api);
  if (newest && newestTake !== undefined && newest !== newestTake && document.hidden) showTakeReady();
  if (newest !== undefined) newestTake = newest;
};
void refreshLight(lesPrises.lumiere).then(newest => {
  if (newestTake === undefined && newest !== undefined) newestTake = newest;
});
// The references of the project at hand: « # » in the message box lists them, « #ref3 » in a
// message shows its picture under the pointer.
const projectReferences = () => assetsUI.references(state.projectId || 'inbox');
axolithe.referencePicker = setupReferencePicker({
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
// (Ce que la fenêtre ne peut pas savoir du serveur : fermeture.rs le demande avant de fermer.)
donner(globalThis, 'axolitheAGarder', () => Boolean(state.studio?.bobine?.()?.refusee?.()));

// Le démarrage vient après tout le reste : il dessine le fil, qui se sert de ce qui précède. (Un nom déclaré plus bas
// n'existait pas encore : la page rechargée sur une réponse citant « #ref1 » s'arrêtait là. tests/demarrage.mjs.)
try {
  // (21/12) The bar of the window, drawn by the page in the window of Axolithe (fenetre.mjs): its buttons work before
  // the server answers. Une prise ouverte : un clic dans son vide la ferme.
  setupWindowBar({
    clic: { attendu: () => mediaDialog.open, faire: () => mediaDialog.close() },
    avantDeFermer: async () => (await laisserLaBobine()) && state.programmes.laisserPartir(),
    questionOuverte: () => bobineEnQuestion() || state.programmes.questionOuverte(),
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
  // (21/12) The tabs: what Axolithe does in each conversation, and its newest take (fenetre/barre.mjs).
  state.fil.ecouter('etat', status => axolithe.tabsUI.statut(status));
  axolithe.tabsUI.suivre(state.fil, () => projectUI.takesChanged());
  axolithe.tabsUI.statut(initial.status);
  ecouterLesConversations();
  suivreLesAvis(state.fil);
  verifierLesMaquettes({ fil: state.fil, api, versions: state.maquettes.versions });
  // Une création finie ailleurs : la boule le dit (fenetre/annonce.mjs).
  annonceDesCreations({
    hote: $('top'),
    boule: petit.boule,
    api,
    fil: state.fil,
    projetDe: id => holderOf(id).projectId || state.projectId || 'inbox',
    // Les Archives ouvertes montrent la prise qui vient d'arriver ; le Studio aussi, même quand il ne l'a pas suivie.
    faites: () => {
      lesPrises.oublier();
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
  // (0.6.601) The bar and its right part are known now (the server's answer): shown at once in the window of Axolithe,
  // where the pieces of the home come as they are ready (piecesReady).
  performance.mark?.('axolithe:bootstrap');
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
  axolithe.tabsUI.relire();
  // (22/12) Reprise d'une mise à jour ou de « Redémarrer » : elle est déjà là, avec son brouillon ; rouverte par son
  // onglet, elle revenait à ses dernières lignes, et une nouvelle conversation perdait ce qui y était écrit.
  if (!(await retour.reprendre()) && !state.reprise && !state.conversationId && !(await axolithe.tabsUI.reprendre())) welcomeInLastProject();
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
  void firstScreens().then(lesPrises.oublier);
  // (Une fois la page dessinée et au repos : ni l'ouverture ni un premier geste ne l'attendent.)
  lireLesLLMEnAvance();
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
