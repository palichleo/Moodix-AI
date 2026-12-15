import { refreshLight, showTakeReady } from './room.mjs';
import { imageReference, withReference, withoutReference } from './reference-tokens.mjs';
import { markReferences, removedNotice, setupReferencePeek, setupReferencePicker } from './reference-picker.mjs';
import { setupUnexpectedErrors } from './unexpected-errors.mjs';
import { setupLibrary } from './library.mjs';
import { setupCitedTakes } from './cited-takes.mjs';
import { contactSheet } from './contact-sheet.mjs';

/** The title of a conversation before its first message gives it one (« Nouveau chat » from 0.5.109 to
 * 0.5.129, the words of the fil again since 0.6.0). */
const UNTITLED = 'Nouvelle conversation';
const untitled = title => title === UNTITLED || title === 'Nouveau chat';
import { setupProjectNavigation } from './project-navigation.mjs';
import { setupSettingsSearch } from './settings-search.mjs';
import { setupSettingsTabs } from './settings-tabs.mjs';
import { setupSettingsPages } from './settings-pages.mjs';
import { cloudAmount } from './cloud-spending.mjs';
import { setupCloudSettings } from './cloud-settings.mjs';
import { setupComputerLive } from './computer-live.mjs';
import { setupInterfaceSettings } from './interface-settings.mjs';
import { setupHelpTips } from './help-tips.mjs';
import { HELD_TIP, HELD_WORDS, madeHeld, setupGenerationUI } from './generation-ui.mjs';
import { setupMiniature } from './work-miniature.mjs';
import { setupTakeRecovery, takesOf } from './take-recovery.mjs';
import { detachedTakes, leavingQuestion, reattached, takesWord } from './detached-takes.mjs';
// When a conversation went to the bin of the history, as the fil says its dates (0.6.103).
import { shortDate } from './project-navigation.mjs';
import { takeContent } from './generation-runtime.mjs';
import { setupAssets } from './assets-ui.mjs';
import { clipPlayer } from './take-player.mjs';
import { setupCopy } from './copy.mjs';
import { ANY_CALL_WRITTEN, BOBINE_NOTE, CALL_WRITTEN, STUDIO_LINE, STUDIO_NOTE, aboutTakes, callAt, callNote, closedCalls, conversationTitle, lastExchange, lookNote, refusedLine, settledNotes, shownResult, spokenText } from './transcript.mjs';
// (0.6.477, his decision N11 of 21/11) A creation made with boxes is told to the chat model by its caption and how
// many boxes, never by the JSON MOSS Image read (public/layout-boxes.mjs).
import { layoutCall, layoutSaid } from './layout-boxes.mjs';
import { setupSettingsGuard } from './settings-guard.mjs';
import { setupSettingsAutosave, watchSettingsFields } from './settings-autosave.mjs';
import { setupContextMeter } from './context-meter.mjs';
import { installFromButton, compactSession } from './update-ui.mjs';
import { readSSE } from './stream.mjs';
import { markdownToHtml } from './markdown.mjs';
import { setupNativeWorkflows } from './native-workflow-ui.mjs';
import { dataBlob, prepareImages } from './images.mjs';
import { isVideo, splitVideos, withVideos } from './chat-videos.mjs';
import { setupStudio } from './studio.mjs';
import { DICTATING, setupDictation } from './dictation.mjs';
import { DONE_MS, TIP, TIP_KEY, clock, dictatedText, lookedWords, markTakes, pillView, setupConvWindow, setupPill, takeMark } from './conversation-corner.mjs';
import { lookedBubble, lookedOnScreen, lookedSent, sameLook } from './conversation-corner.mjs';
import { doneLine, setupChoice, setupCompris, setupRemarks } from './compris.mjs';
import { setupDictationSettings } from './dictation-settings.mjs';
import { setupGraphicsCards } from './graphics-cards-ui.mjs';
import { generationPlace, namedCards } from './graphics-cards.mjs';
import { FILM_SAID, REEL_SAID, filmOf, filmProposed, filmReceipt, filmSent, filmUnplaced } from './film-card.mjs';
import { setupTokenControls, setupComputeControls, dismissSettingsOnOutsideClick } from './settings-controls.mjs';
import { beforeSending, waitForModel } from './model-ready.mjs';
import { setupRemoteModels } from './remote-llm-ui.mjs';
import { computeNames, linesThatHold, listPage, localLine } from './llm-lines.mjs';
import { setupLlmAdd } from './llm-add.mjs';
import { setupModelChoice } from './model-choice.mjs';
import { setupPromptExamples } from './prompt-examples.mjs';
import { runSeries } from './image-series.mjs';
import { setupFirstLaunch } from './first-launch.mjs';
import { missingFileCard } from './missing-file.mjs';
import { setupGlassSelects } from './glass-menu.mjs';
import { reflection, thoughtTime } from './reflection.mjs';
import { filmSummary, saysGo, saysYes } from './studio-explain.mjs';
import { outputActions } from './output-actions.mjs';
import { keepMark, put } from './take-tile.mjs';
import { castWord, memberOfTake } from './distribution-model.mjs';
import { setupExternalLinks } from './external-links.mjs';
import { fillCopies, forgetCopies, needsCopies, rememberCopy, remakeOutputCopy, withoutCopies } from './session-copies.mjs';
// The turns of Moodix AI led by the Rust server (`tours` of /api/bootstrap): its own modules, gone with Node.
import { setupFil } from './fil.mjs';
import { conversationGardee, reprendreLeTour, suivreLesAvis, tourParLeServeur } from './tours.mjs';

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
  generating: false,
  preparing: false,
  operation: false,
  controller: null,
  stickToBottom: true,
  savingPreferences: false,
  waitingForModel: false,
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
  // The end of the turn in progress: a message sent over a proposal of the Studio waits for it.
  turnEnded: Promise.resolve(),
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
// below, and the light ring that draws the rest of it. While the model thinks it breathes: the shadow
// withdraws to the middle and the white fills the sphere, then the shadow comes back from the middle
// (its pace is in moodix.css). Each mark has a mask of its own, so that each breathes alone.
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
/** The mark of a reply moves while its model thinks: reasoning has come, the answer not yet. */
function markThinking(view, thinking) {
  view.article.querySelector('.message-avatar')?.classList.toggle('is-thinking', thinking);
}
/**
 * A message sent while the model loads (etats-maquette.md, 51): beside « MOODIX », « LE MODÈLE SE
 * CHARGE · 0:42 », the time gone by; under it, what happens. Failed, the same line says why in
 * amber, with « Réessayer ». `waiting`: what the line says meanwhile (0.6.99: after a creation, its
 * takes are there and Moodix AI comes back from the card to answer).
 */
function modelLoading(
  view,
  waiting = 'Votre message partira dès que Moodix AI sera prêt. Le premier chargement peut prendre quelques minutes.',
) {
  const label = node('span', 'message-loading'),
    line = node('p', 'message-waiting');
  let timer = null,
    since = 0;
  const tick = () => {
    const seconds = Math.floor((performance.now() - since) / 1000),
      // (0.6.630) How far it is, when the engine can tell (the share of what it takes on the card that is
      // there), and what it says of a model that will be slow on this computer, in place of the line.
      { progress, notice } = state.status ?? {};
    label.textContent =
      `Le modèle se charge · ${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}` +
      (Number.isInteger(progress) ? ` · ${progress} %` : '');
    if (!line.classList.contains('is-failed')) line.textContent = notice || waiting;
  };
  return {
    show() {
      if (timer) return;
      since = performance.now();
      line.textContent = waiting;
      tick();
      timer = setInterval(tick, 1000);
      view.article.querySelector('.message-header')?.append(label);
      view.body.replaceChildren(line);
    },
    stop() {
      clearInterval(timer);
      timer = null;
      label.remove();
      line.remove();
    },
    fail(message, retry) {
      const again = node('button', 'text-button message-retry', 'Réessayer');
      again.type = 'button';
      again.onclick = retry;
      line.className = 'message-waiting is-failed';
      line.setAttribute('role', 'alert');
      line.replaceChildren(node('span', '', message), again);
      view.body.replaceChildren(line);
    },
  };
}

function notice(message) {
  $('notice-text').textContent = message;
  $('notice').hidden = !message;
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
 * that one is gone (take-recovery.mjs). Each opening but a reload is a tab of its own (a tab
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
      // Busy for a moment: worth asking again (see installFromButton).
      busy: data.busy === true,
      // A save on a copy older than the disk's (0.6.103): the conversation is read again.
      stale: data.stale === true,
      // (0.6.554) A proposal held for « Générer », a setting changed since (generation-runtime.mjs, requestTool).
      held: data.held === true,
    });
  }
  return response;
}

/**
 * A request refused (401) with the key of this page: the server was started again with the page
 * open (the launcher, an update, a relaunch) and drew a new key (0.5.128). Of the same version, the
 * page takes the new key and goes on: the addresses of the media keep theirs (server.mjs). Of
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
 * back (restoreUpdate): with the revision it read (0.6.103), and without the history the conversation
 * set aside too, found nowhere else (it was lost there without a word).
 */
function sessionOfPage() {
  const aside = state.aside,
    revision = state.revisions?.get(state.conversationId);
  return {
    messages: state.messages,
    archiveSnapshot: state.archiveSnapshot,
    conversationId: state.conversationId,
    conversationInstructions: state.conversationInstructions,
    prompt: $('prompt').value,
    images: state.images,
    // (0.6.293) The videos joined and the project too: the draft came back with its « #ref » and neither.
    videos: state.videos || [],
    projectId: state.projectId || 'inbox',
    thinking: state.thinking,
    title: $('conversation-title').textContent,
    ...(Number.isInteger(revision) ? { revision } : {}),
    ...(!state.saveHistory && aside?.conversationId && aside.messages?.length
      ? {
          aside: compactSession({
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
        }
      : {}),
  };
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
  // (0.6.510) The card of a film names its new bobine after the conversation.
  tuneFilms();
}

/**
 * The name of the conversation in four words at most, asked to the chat model once it has answered
 * (POST /api/history/title, lib/conversation-title.mjs): the picture it opened on described, or its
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
    // Set aside meanwhile, or followed by the miniature (0.6.81): its name there too.
    if (state.aside?.conversationId === named.id) state.aside.title = named.title;
    if (state.miniature?.work?.conversationId === named.id) state.miniature.rename(named.title);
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
  try {
    if (id) localStorage.setItem(LAST_CONVERSATION, id);
    else localStorage.removeItem(LAST_CONVERSATION);
  } catch {
    // Without the browser's storage, the next launch is in « Sans projet ».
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
    // Unreadable: « Sans projet ».
  }
  const project = state.historyItems.find(item => item.id === id)?.projectId;
  if (project && state.projects?.some(item => item.id === project)) state.projectId = project;
  projectUI.render();
}

function persistConversation(conversationId = state.conversationId) {
  // A work saves its own conversation, on screen or set aside while the user looks elsewhere (0.6.81).
  const talk = holderOf(conversationId),
    snapshot = talk.archiveSnapshot || { messages: talk.messages ?? [], incomplete: false };
  if (!state.saveHistory || state.disablingHistory || !snapshot.messages.length) return Promise.resolve(true);
  const projectId = talk.projectId || 'inbox';
  const id = (talk.conversationId ||= crypto.randomUUID());
  // Taken up by another tab (0.6.103: a save refused, or found so after a wait): nothing more of this
  // page's older copy is written until it is read again (readAgain, once its work is over).
  if (state.staleIds?.has(id)) return Promise.resolve(false);
  if (talk === state) rememberConversation(id);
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
      else if (now === state.aside && typeof conversation.title === 'string' && conversation.title) now.title = conversation.title;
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
 */
async function readAgain(id) {
  // A work of this page goes on in it (the first save of a message refused): read again once it is over
  // (endWork), what it wrote in the box kept.
  if (state.generating || state.work?.conversationId === id) {
    (state.staleIds ??= new Set()).add(id);
    return;
  }
  if (state.aside?.conversationId === id) dropAside();
  if (!shownHere(id)) {
    notice('Cette conversation a changé dans un autre onglet : ce que cet onglet y a fait n’a pas été enregistré. Rouvrez-la pour voir sa dernière version.');
    return;
  }
  try {
    const known = state.revisions?.get(id),
      record = await (await api(`history/${encodeURIComponent(id)}`)).json();
    if (!shownHere(id) || state.generating) return;
    // Not written there after all (a creation of another tab only went on in it): this page's copy stands.
    if (Number.isInteger(known) && record.revision === known) return;
    (state.revisions ??= new Map()).set(id, record.revision);
    const messages = closedCalls(record.messages),
      last = messages.at(-1),
      written = Boolean($('prompt').value.trim() || state.images.length || state.videos.length);
    // Its last message unsent, as when it is opened: in the box when the box is empty (the line of the
    // thread says it waits there), or out of the thread when the box holds it already; else it stays in
    // the thread, the box keeping what this tab was writing.
    if (record.incomplete && last?.role === 'user' && !last.internal) {
      const asked = savedUser(last);
      if (!written) {
        messages.pop();
        $('prompt').value = asked.text;
        state.images = [...asked.images];
        state.videos = [...asked.videos];
        renderAttachments();
        resizePrompt();
      } else if ($('prompt').value.trim() === asked.text.trim()) messages.pop();
    }
    state.messages = messages;
    state.archiveSnapshot = { messages: record.messages, incomplete: record.incomplete };
    state.historyDirty = false;
    const views = rerender(id);
    setConversationTitle(record.title);
    notice(
      'Cette conversation a changé dans un autre onglet : elle a été rechargée.' +
        (written ? ' Ce que vous écriviez est resté dans la zone de saisie.' : ''),
    );
    // As when it is opened: what its calls made, written in it (take-recovery.mjs); the takes of this tab
    // that the copy of the other no longer names, said with « Les remettre ».
    void state.recovery?.complete(id, views);
    void offerDetached(id);
  } catch (error) {
    notice(error.message);
  }
}
/**
 * Whether another tab took conversation `id` up while this page waited for the model (0.6.103): « job », a
 * creation of that tab goes on in it; « written », it wrote it since (its revision on the disk is no longer
 * the one this page wrote last, once its own saves are over); else false. Marked then: this page writes
 * nothing more of its copy, read again once its work is over (endWork).
 */
async function takenElsewhere(id) {
  if (!id) return false;
  const job = state.status?.toolJob;
  let taken = job?.conversationId === id && job.owner && job.owner !== TAB && !job.ownerLeft && !job.ownerAway ? 'job' : false;
  if (!taken && state.saveHistory) {
    await historyWrite;
    const known = state.revisions?.get(id);
    if (Number.isInteger(known))
      try {
        const record = await (await api(`history/${encodeURIComponent(id)}`)).json();
        if (Number.isInteger(record.revision) && record.revision !== known) taken = 'written';
      } catch {
        // Not read: nothing is held for it, the save that follows still checks its revision.
      }
  }
  if (taken) (state.staleIds ??= new Set()).add(id);
  return taken;
}
/**
 * The end of the generation the server is making, if any (0.6.84): it keeps every save of the
 * history until then (/api/history/save), and one stopped still hands the card back for a few
 * seconds, the chat model coming back after it (a take made to its end is waited for so already).
 * Saved before, a stop said « Historique non enregistré : Attendez la fin de la génération. » and was
 * not kept. Not waited for when the card is held (54): only « Libérer le GPU » ends that. Only for
 * conversation `id`, the one whose take is being made (0.6.86: the server saves the others); ten
 * minutes at most, as long as the server may take to hand the card back and bring a local chat
 * model back (three minutes before 0.6.86: past them, the save was still refused).
 */
async function generationOver(id = state.conversationId) {
  for (const until = Date.now() + 600000; Date.now() < until; ) {
    let job;
    try {
      job = (await (await api('status')).json())?.toolJob;
    } catch {
      return;
    }
    if (!job || job.blocked || (job.conversationId && job.conversationId !== id)) return;
    await new Promise(resolve => setTimeout(resolve, 700));
  }
}
/**
 * A conversation begun for a creation of the Studio that made nothing (0.6.82: it is saved as the
 * creation starts): it leaves the history again, as it never came before. Kept when it cannot go: its
 * call reads « demande restée sans suite ».
 */
async function forgetConversation(id, reason = 'studio-empty') {
  // (0.6.469) Never by a page that goes away (`leaving`): what failed there is its own requests.
  if (state.leaving || !state.saveHistory || !state.historyItems.some(item => item.id === id)) return;
  try {
    await historyWrite;
    // Never with a take (0.6.87): deleted, a conversation takes its takes with it (their records are
    // in its folder). Kept when that cannot be read: in doubt, nothing is deleted. A record the gallery
    // cannot read is one too (0.6.89: `skipped`, it counted as none).
    const { runs = [], skipped = 0 } = await (await api(`gallery/${encodeURIComponent(id)}?images=0`)).json();
    if (runs.length || Number(skipped) > 0) return;
    // Its `reason` said (0.6.103): the server looks at the disk (nothing of the user, no take) before it
    // goes, to the bin, with a line in its journal; nothing on screen changes.
    await api('history/delete', { confirm: true, id, reason });
    state.historyItems = state.historyItems.filter(item => item.id !== id);
    const talk = holderOf(id);
    if (talk === state || talk === state.aside) talk.archiveSnapshot = null;
    renderHistory();
  } catch {
    // Left in the history: deleted by hand like any other.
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
    // (0.6.466) What its queue of the Studio had to make goes with it.
    state.studio?.forgetQueue?.(target?.id ?? null);
    state.historyItems = target ? state.historyItems.filter(item => item.id !== target.id) : [];
    // The conversation set aside goes with it (its work is over: deleting one is refused during a work).
    if (state.aside && (!target || target.id === state.aside.conversationId)) dropAside();
    // And the miniature of a work over in a conversation deleted, wherever it was (0.6.87: of the one
    // shown, « Prise prête » stayed after « Effacer l'historique », and its click could not read it).
    const shown = state.miniature?.work?.conversationId;
    if (shown && !state.miniature.running && (!target || target.id === shown)) state.miniature.forget();
    if (!target || target.id === state.conversationId) {
      state.messages = [];
      state.conversationId = null;
      state.conversationInstructions = null;
      state.archiveSnapshot = null;
      state.historyDirty = false;
      generationUI.clear(state.aside?.nodes);
      $('messages').replaceChildren();
      $('welcome').hidden = false;
      setConversationTitle(UNTITLED);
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
  if (state.status?.toolJob && (!state.historyDirty || state.work?.conversationId === state.conversationId))
    return Promise.resolve(true);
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
    // A conversation that cannot be saved must not trap the user in it.
    if (
      !(await saveBeforeLeaving()) &&
      !confirm('Cette conversation n’a pas pu être enregistrée. Ouvrir l’autre conversation quand même ?')
    )
      return;
    // The one set aside comes back as it was left; the one left while its work goes on is set aside.
    const returning = state.aside?.conversationId === id ? state.aside : null;
    // Set aside in place of another, without the history: that one is lost, asked first (0.6.87).
    if (!returning && state.work?.conversationId === state.conversationId && !asideMayGo()) return;
    if (returning) state.aside = null;
    // Without the history, the one shown takes the place of the one coming back (0.6.103): left, it was
    // lost without a word, found nowhere else.
    setNow = setAside(Boolean(returning) && !state.saveHistory && state.messages.length > 0);
    // What was written in the one left, when it is not set aside with it: back when it is opened again.
    if (!setNow) keepDraft();
    if (returning) {
      takeBackAside(returning);
      leave();
      // Drawn again for the Chat, as the one shown is (0.6.335): drawn last while the Archives were the view
      // (takeBackAside, its title), the screen stayed on them, the line of the tabs under « Chat ».
      projectUI.render();
      turnActions();
      $('settings').close();
      renderAttachments();
      resizePrompt();
      state.stickToBottom = true;
      scrollToBottom();
      state.studio?.conversationChanged?.();
      return;
    }
    const record = await (await api(`history/${id}`)).json();
    // One saved with a call left without its result (before 0.6.31) is read with one.
    const messages = closedCalls(record.messages);
    const asked =
      record.incomplete && messages.at(-1)?.role === 'user' && !messages.at(-1).internal ? savedUser(messages.pop()) : null;
    // Or what was being written in it when it was left (keepDraft, 0.6.87): what the box held then,
    // that message in it when it was there (0.6.88: both, it came back once more at each visit).
    const left = draftLeft(id),
      draft = left ?? { text: asked?.text ?? '', images: asked?.images ?? [], videos: asked?.videos ?? [] };
    state.conversationId = id;
    rememberConversation(id);
    // The revision read (0.6.103): its saves go on from it, refused if another tab wrote it since.
    (state.revisions ??= new Map()).set(id, record.revision);
    state.conversationInstructions = record.instructions || '';
    state.messages = messages;
    state.projectId = record.projectId || 'inbox';
    // Chat and Studio are two views of the same conversation: the one on screen stays.
    leave();
    state.archiveSnapshot = { messages: record.messages, incomplete: record.incomplete };
    state.historyDirty = false;
    state.images = draft.images;
    state.videos = draft.videos;
    $('prompt').value = draft.text;
    generationUI.clear(state.aside?.nodes);
    $('messages').replaceChildren();
    // A take deleted since (in the Pellicule, in the Studio) is not drawn from what was read before.
    citedTakes.forget();
    // A call whose take the server is still making waits for its card (0.6.82). Its last message put back in
    // the box: the answer before it is whole, never « partielle » (0.6.329).
    const cut = record.incomplete && !asked,
      views = renderTranscript(messages, cut, { waiting: state.recovery?.waiting(id, messages) });
    turnActions();
    // Its last message unsent, put back in the box: said where the thread ends (0.6.103), never the
    // welcome of a new conversation.
    unsentNote();
    setConversationTitle(record.title);
    $('settings').close();
    renderAttachments();
    resizePrompt();
    state.stickToBottom = true;
    scrollToBottom();
    state.studio?.conversationChanged?.();
    $('prompt').focus();
    // What its calls made while no page followed them: written, shown, or followed (take-recovery.mjs).
    void state.recovery?.complete(id, views);
    // Takes of it that no message shows any more: said, and put back on a click (0.6.99).
    void offerDetached(id);
    // (Rust server) A turn still going on in it at the server (the page reloaded, another tab): followed here.
    if (state.tours && !state.generating) void followServerTurn(id);
  } catch (error) {
    // Not opened: the conversation set aside for it is the one on screen again, as it was.
    if (setNow && state.aside?.conversationId === state.conversationId) takeBackAside();
    // Not left either: what keepDraft kept of it is still in its box, and is not to come back once
    // sent (0.6.88).
    else if (!setNow && leftKey(state.conversationId, state.projectId) === from) state.draftsLeft?.delete(from);
    notice(error.message);
  } finally {
    state.loadingHistory = false;
    updateControls();
    contextMeter.schedule();
    $('prompt').focus();
  }
}

/**
 * The messages of a conversation read back. `waiting`: the calls whose take the server is still making
 * (take-recovery.mjs, 0.6.82): their card comes under them, nothing says « sans suite ». Gives the view
 * of each message of Moodix by its place in `messages`.
 */
function renderTranscript(messages, incomplete = false, { waiting = null } = {}) {
  // Every tool other than the local readers is a generation verb, including names used by older versions.
  const isGeneration = call => Boolean(call.function?.name) && !call.function.name.startsWith('local_');
  const views = new Map();
  let reply = null;
  for (const [index, message] of messages.entries()) {
    if (message.internal || message.role === 'tool') continue;
    if (message.role === 'user') {
      reply = null;
      const user = savedUser(message);
      userMessage(user.text, user.images, user.videos);
    } else {
      const view = assistantMessage(reply);
      reply = view;
      views.set(index, view);
      const made = Boolean(waiting?.has(message.tool_calls?.find(isGeneration)?.id));
      // A call the model wrote as text is not shown, as while a reply arrives; a call that left
      // no media is told in a line of its own words, not the result kept for the model.
      const text = spokenText(message.content);
      if (text) renderText(view.body, text);
      else if (made) view.body.replaceChildren();
      else if (message.tool_calls?.length) {
        const told = callNote(message.tool_calls[0], messages[index + 1]),
          step = told ? node('div', 'message-step', told) : null;
        view.body.replaceChildren(...(step ? [step] : []));
        if (step) lostCloud(message.tool_calls[0].id, step);
      } else
        view.body.textContent = message.content
          ? 'Le modèle a écrit un appel d’outil au lieu de le lancer : rien n’a été généré.'
          : 'Aucune réponse finale reçue.';
      // The takes it names, small under its words.
      if (text) citedTakes.show(view, text);
      if (message.tool_calls?.some(isGeneration)) {
        const call = message.tool_calls.find(isGeneration),
          result = messages[index + 1];
        try {
          const data = result?.role === 'tool' && result.tool_call_id === call.id ? JSON.parse(result.content) : null;
          // The character Moodix AI made for a replacement: its image first, as it was shown.
          if (typeof data?.character_image?.output === 'string')
            generationUI.restore(view.generations, state.conversationId, data.character_image.output, { compact: true });
          // (0.6.568, his word of 2/12: « il faut que ces cartes-là apparaissent tout le temps ») Every creation of a
          // conversation read again is its small card, which opens it in the Studio: those made before the 0.6.551
          // (no `studio` in their result) were still large pictures in the thread.
          if (data?.run_id) {
            if (!text) view.body.replaceChildren();
            generationUI.restore(view.generations, state.conversationId, data.run_id, { compact: true });
          }
          // Several images made in one call (its `series`): each of them, in their order.
          else if (Array.isArray(data?.images) && data.images.some(image => typeof image?.run_id === 'string')) {
            if (!text) view.body.replaceChildren();
            for (const image of data.images) if (typeof image?.run_id === 'string') generationUI.restore(view.generations, state.conversationId, image.run_id, { compact: true });
            // Fewer images than asked: where it stopped, under them (« Série interrompue avant sa fin :
            // 1 image sur 3 a été faite. », a reload, 0.6.82; stopped by the user; an image refused).
            // (Not while its next image is still being made: its card says it.)
            if (data.status === 'partial' && typeof data.message === 'string' && data.message && !made)
              view.generations.append(node('p', 'proposal-cancelled', data.message));
          }
          // (0.6.510) A film proposed, or sent to the Bobine: its card, or its receipt, as it was.
          showFilm(view, result);
          // « Annuler » of a card: its line, where the card was (16/11); declined otherwise, nothing.
          if (data?.status === 'denied' && data.cancelled === 'card')
            view.generations.append(node('p', 'proposal-cancelled', 'Proposition annulée.'));
          // (0.6.552) A question of Moodix AI answered by the next message: said in its message, as it was.
          if (data?.status === 'denied' && typeof data.question === 'string' && data.question && !text)
            view.body.textContent = data.question;
          // (0.6.943) What Moodix AI asked about takes, and the answer, where its block was.
          if (text && aboutTakes(call))
            view.generations.append(node('p', 'proposal-cancelled', callNote(call, result)));
          // A card left without an answer (the page closed while it waited): said where it was.
          else if (data?.status === 'cancelled' && data.unanswered === true && text && !made)
            view.generations.append(node('p', 'proposal-cancelled', 'Proposition restée sans réponse.'));
        } catch {}
      }
      if (view.thought) view.thought.restore(message.reasoning_content || '', message.reasoning_seconds);
      else {
        view.reasoning.hidden = !message.reasoning_content;
        view.thoughts.textContent = message.reasoning_content || '';
      }
      if (incomplete && index === messages.length - 1) view.note.textContent = 'Réponse partielle restaurée.';
    }
  }
  return views;
}

/**
 * (0.6.746, relecture 2, D-2) A CLOUD creation that went to its service and was lost from view when Moodix stopped
 * (GET /api/cloud, `lostCalls`): its call says so, as Paramètres › Cloud does, in place of « génération interrompue ».
 * Never what stops a conversation from being drawn: without an answer, the line stays as it was.
 */
function lostCloud(callId, element) {
  if (typeof callId !== 'string' || !callId) return;
  try {
    state.cloudLost ??= api('cloud')
      .then(answer => answer.json())
      .then(summary => summary?.lostCalls ?? {})
      .catch(() => ({}));
    void state.cloudLost.then(calls => {
      if (typeof calls?.[callId] === 'string') element.textContent = calls[callId];
    });
  } catch {
    // The line of the call stays as callNote said it.
  }
}

/**
 * Takes of the conversation shown that no message shows any more (0.6.99): an exchange taken back
 * (« Régénérer », « Modifier »: until 0.6.99 they said nothing of the takes they took away), or a tab
 * left on an older copy that wrote it over. Ten images of a series were in `output` and in the
 * Pellicule, and no longer in their conversation. A quiet line at the foot of the thread says so;
 * « Les remettre » writes their call and its result back from their records (detached-takes.mjs).
 * Not while a creation of this conversation is being made (its take is there before its result) or a
 * reply is written, here or in another tab; never for takes made by hand in the Studio, deleted, or
 * of a call still open (take-recovery.mjs completes those).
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
    state.work?.conversationId === id ||
    state.status?.busy ||
    (job && job.conversationId === id && !['done', 'error', 'cancelled'].includes(job.state))
  )
    return;
  const groups = detachedTakes(state.messages, runs);
  if (!groups.length) return;
  const count = groups.reduce((sum, group) => sum + group.detached, 0),
    line = node('p', 'takes-detached'),
    again = node('button', 'text-button message-retry', 'Les remettre');
  again.type = 'button';
  again.onclick = () => void putBack(id, groups, line);
  line.append(node('span', '', `${takesWord(count)} de cette conversation ${count > 1 ? 'ne sont' : 'n’est'} plus dans le fil.`), again);
  $('messages').append(line);
}
/** « Les remettre » (0.6.99): the takes of `groups` written back in their conversation, still the one shown. */
async function putBack(id, groups, line) {
  if (!shownHere(id) || state.generating || state.work) return;
  // Its last message left unsent in the message box (loadConversation) stays the last one.
  const kept = state.archiveSnapshot,
    last = kept?.incomplete ? kept.messages?.at(-1) : null,
    unsent = last?.role === 'user' && !last.internal && state.messages.at(-1)?.role !== 'user' ? [last] : [];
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
  state.aside = {
    conversationId: saved.conversationId,
    projectId: saved.projectId || 'inbox',
    conversationInstructions: state.conversationInstructions,
    messages: state.messages,
    archiveSnapshot: state.archiveSnapshot,
    historyDirty: false,
    title: saved.title || '',
    draft: { text: saved.prompt || '', images: saved.images || [], videos: saved.videos || [] },
    nodes,
  };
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
    if (saved.aside) restoreAside(saved.aside);
    restoreSession(saved);
    await api('updates/session/clear', {});
    if (saved.restarted) {
      $('live-status').textContent = 'Application redémarrée. Conversation restaurée.';
      return;
    }
    const result = await (await api('updates/install')).json();
    if (result.state === 'rolled-back' || result.state === 'error') notice(result.error);
    else returnBand();
  } catch (error) {
    notice('Reprise de la conversation interrompue : ' + error.message);
  }
}
/**
 * Back after an update (etats-maquette.md, 57): a band of glass under the top bar, a green dot
 * and what came back; it fades after 4 s. The only band of the application.
 */
function returnBand() {
  const band = $('return-band');
  $('return-text').replaceChildren(
    node('strong', '', 'Moodix ' + state.version),
    node('span', 'return-what', ' · conversation et brouillon restaurés'),
  );
  band.hidden = false;
  band.classList.remove('is-leaving');
  clearTimeout(state.returnTimer);
  state.returnTimer = setTimeout(() => {
    band.classList.add('is-leaving');
    state.returnTimer = setTimeout(() => {
      band.hidden = true;
    }, 400);
  }, 4000);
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
  generationUI.clear(state.aside?.nodes);
  $('messages').replaceChildren();
  // Its last message waits in the box (unsentNote): the answer before it is whole, never « partielle » (0.6.329).
  const last = saved.archiveSnapshot?.messages?.at(-1),
    unsent = last?.role === 'user' && !last.internal && state.messages.at(-1)?.role !== 'user';
  const views = renderTranscript(state.messages, Boolean(saved.archiveSnapshot?.incomplete) && !unsent);
  turnActions();
  // (Its message unsent said where the thread ends, 0.6.103.)
  unsentNote();
  setConversationTitle(saved.title || UNTITLED);
  const restored = state.historyItems.find(item => item.id === state.conversationId),
    // (0.6.293) Not kept yet (a new conversation, or without the history), it is in no list: the project the
    // page before had it in, when it is still one. It came back in « Sans projet », its « #ref » read there.
    former = saved.projectId === 'inbox' || state.projects?.some(project => project.id === saved.projectId);
  state.projectId = restored?.projectId || (former ? saved.projectId : 'inbox');
  state.view = 'chat';
  tabLine();
  renderAttachments();
  resizePrompt();
  renderHistory();
  scrollToBottom();
  contextMeter.schedule();
  // A take made just before the server stopped: its call is given it (0.6.82).
  void state.recovery?.complete(state.conversationId, views);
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
  state.thinking = kept.thinking !== false;
  renderAttachments();
  resizePrompt();
  returnBand();
  // (0.6.600) A view « bobine » kept before 0.6.600: the Studio, where the bobine is now.
  if (kept.view === 'studio' || kept.view === 'bobine') showStudio();
  else if (kept.view === 'library') showLibrary();
}

async function installUpdate({ confirmed = false } = {}) {
  if (state.updating || state.closingApp || (!confirmed && $('settings-update-install').disabled)) return;
  state.updating = true;
  updateControls();
  // (0.6.800) The settings save themselves: the field in hand first, and what was being kept before Moodix restarts.
  const kept = leaveSettings();
  updatePanel('download');
  if (!$('update-dialog').open) $('update-dialog').showModal();
  try {
    await kept;
    if (!(await persistConversation()))
      throw new Error('La sauvegarde de la conversation a échoué. La mise à jour n’a pas commencé.');
    await historyWrite;
    await installFromButton({
      api,
      token: state.token,
      session: compactSession(sessionOfPage()),
      onProgress: (text, step) => updatePanel(step, text),
      reload: () => {
        state.updateReload = true;
        location.reload();
      },
    });
  } catch (error) {
    state.updating = false;
    state.updateReload = false;
    // In the same panel (56): what failed in amber, and « Réessayer »; Échap or a click beside closes it.
    updatePanel('failed', error.message);
    await refreshStatus();
  }
}
/**
 * The panel of an update (etats-maquette.md, 56): the Éclipse that breathes, « Mise à jour vers
 * 0.6.20 », three steps (download, install, restart) and a line; nothing to press while it
 * installs. `step`: the one under way, or 'failed' with the reason (`text`).
 */
function updatePanel(step, text = '') {
  const panel = $('update-dialog'),
    order = ['download', 'install', 'restart'],
    at = order.indexOf(step),
    failed = step === 'failed';
  panel.dataset.mode = 'update';
  panel.classList.toggle('is-failed', failed);
  $('update-title').textContent = state.updateVersion ? 'Mise à jour vers ' + state.updateVersion : 'Mise à jour';
  if (!$('update-mark').firstChild) $('update-mark').append(...moodixMark());
  $('update-mark').classList.toggle('is-thinking', !failed);
  if (!failed) panel.dataset.step = String(Math.max(0, at));
  for (const item of $('update-steps').children) {
    const place = order.indexOf(item.dataset.step),
      now = Number(panel.dataset.step || 0);
    // Failed: the step it stopped at in amber, none « en cours » (56).
    item.className = place < now ? 'is-done' : place === now ? (failed ? 'is-failed' : 'is-current') : '';
  }
  // A server busy for a moment says so in place of the sentence; the sentence otherwise.
  $('update-progress').textContent = /démarrera ensuite\.$/.test(text)
    ? text
    : 'Votre conversation et votre brouillon seront restaurés. Moodix revient tout seul dans un instant.';
  $('update-progress').hidden = failed;
  $('update-failure').hidden = !failed;
  $('update-failure-text').textContent = failed ? text : '';
}

let firstLaunch = null;
/**
 * (0.6.591) The first launch, a page of its own (first-launch.mjs), made once: the model chosen there is saved as
 * Paramètres does, and the room as Paramètres › Interface keeps it.
 */
function firstLaunchPage() {
  firstLaunch ??= setupFirstLaunch({
    api,
    node,
    icon,
    host: $('first-launch'),
    config: () => state.config,
    status: () => state.status ?? {},
    onConfig: (config, models) => {
      state.config = config;
      if (models) state.models = models;
      updateControls();
    },
    onStatus: status => {
      state.status = status;
      updateControls();
    },
    room: () => state.roomPreferences ?? {},
    // The room chosen there: Paramètres › Interface opens on it.
    onRoom: preferences => {
      state.roomPreferences = { room: preferences.room, watermark: preferences.watermark };
      interfaceUI.load(preferences.room, preferences.watermark);
    },
    // « Commencer »: the page of every day, and the model loads.
    onDone: () => {
      state.setup = 'done';
      state.setupOpen = false;
      updateControls();
      api('start', {})
        .then(response => response.json())
        .then(status => {
          state.status = status;
          updateControls();
          $('prompt').focus();
        })
        .catch(error => notice(error.message));
    },
  });
  return firstLaunch;
}
function updateControls() {
  const s = state.status;
  projectUI.sync();
  if (state.placeAsked) goAsked();
  // (0.6.602) The pill of the conversation says what goes on now.
  state.corner?.say();
  // (0.6.510) The cards of the films say what they wait for now.
  tuneFilms();
  // Never held by what the page believes: a flag left set by mistake must not lock updates for
  // good. The server refuses while it is busy, and the page asks again (installFromButton).
  $('settings-update-install').disabled = state.updating || state.closingApp || !state.connected;
  const toolBusy = !!s.toolJob;
  // A generation runs (the model's answer or a take): the room stops its grain, so that the page
  // takes nothing from the GPU while it works (moodix.css, part 4).
  document.documentElement.dataset.generating = String(Boolean(state.generating || toolBusy));
  // The card held by the last generation: « Libérer le GPU » where it is seen (the composer, the
  // Studio drawn again when that changes).
  const held = Boolean(s.toolJob?.blocked);
  $('composer-recover').hidden = !held;
  // Its only action then is « Libérer le GPU » (54): a take that failed waits for it.
  document.documentElement.dataset.gpuHeld = String(held);
  if (held !== Boolean(state.gpuHeld)) {
    state.gpuHeld = held;
    // The takes that failed in the conversation say it too (after the page's first run: the UI
    // of the creations is made by then).
    queueMicrotask(() => generationUI.held(held));
    state.studio?.render?.();
  }
  const running = ['loading', 'ready', 'stopping'].includes(s.state);
  const text = state.connected ? labels[s.state] || 'État inconnu' : 'Connexion interrompue';
  $('settings-status').textContent = text;
  $('settings-dot').className = `dot ${state.connected ? s.state : 'error'}`;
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
    s.busy ||
    toolBusy ||
    state.savingPreferences ||
    state.clearingHistory ||
    state.generationSettingsWorking ||
    !state.connected;
  $('restart-app').disabled = $('shutdown-app').disabled;
  // (0.6.911, Léo le 14/12) The model is no longer started or stopped from the top bar: « Démarrer » / « Arrêter » of
  // Paramètres › Application › Ordinateur et moteurs, and a message sent starts it (model-ready.mjs).
  $('settings-stop').textContent = running ? 'Arrêter' : 'Démarrer';
  // (0.6.661) The line « Ordinateur et moteurs » follows what the engines say.
  if ($('settings').open) showEngines();
  engineControls({ running });
  // A work goes on in another conversation than the one shown (0.6.81): this one is read and written
  // in, its message waits for the end of that one (greyed, the reason said), and nothing of it is
  // stopped or declined from here. (0.6.474) A generation this page did not begin (another tab, before a reload)
  // too, as workHeld says it: the Chat of another conversation showed « 40 % » and a ■ that stopped it, unnamed.
  const away =
    (state.work && !shownHere(state.work.conversationId)) || (toolBusy && !shownHere(s.toolJob.conversationId))
      ? workHeld()
      : '';
  // A proposal waits (in the Studio, or in a card of the conversation): a new message declines it.
  const proposing = !away && Boolean(state.studio?.proposing?.());
  // (0.6.466) The queue of the Studio holds the chat until its end, from one of its requests to the next too (no take
  // is made for a second between two: a message would take the card from the next one). Never queued itself.
  const queueHolds = !away && Boolean(state.studio?.queueHolds?.()),
    queued = state.studio?.queued?.() || 0;
  // Whether a message would not leave now, whatever it says (0.6.90): « Régénérer » asks nothing then
  // (takeBack), its question would let the conversation set aside go for a message that stays.
  state.sendHeld = Boolean(
    state.projectWorking ||
      toolBusy ||
      queueHolds ||
      away ||
      !state.connected ||
      s.state === 'stopping' ||
      (s.busy && !proposing) ||
      (state.generating && !proposing) ||
      state.preparing ||
      state.operation ||
      state.loadingHistory,
  );
  // (0.6.452) Nor while the dictation listens or writes in the box: its words are not there yet. (0.6.514) Lit then,
  // the box empty or not, unless something else holds it: a press ends the listening, and the message leaves with its
  // words (sendAfterDictation). Its bubble and its name say so.
  const dictating = state.dictation?.busy('chat')
    ? (!state.sendHeld && state.dictation.sendTip?.('chat')) || DICTATING
    : '';
  $('send').disabled =
    state.sendHeld || (!dictating && !$('prompt').value.trim() && !state.images.length && !state.videos.length);
  const sendName = dictating && !state.sendHeld ? dictating : 'Envoyer le message';
  if ($('send').getAttribute?.('aria-label') !== sendName) $('send').setAttribute?.('aria-label', sendName);
  $('send').hidden = !away && ((state.generating && !proposing) || toolBusy || queueHolds);
  if ((away || dictating) && $('send').dataset) $('send').dataset.tip = away || dictating;
  else if ($('send').dataset?.tip) delete $('send').dataset.tip;
  // Interrompre only while something runs: Moodix thinking or writing, a generation (16/11). A
  // proposal waiting for the user (a card, the Studio) runs nothing: a new message declines it.
  $('cancel').hidden =
    Boolean(away) || proposing || (!state.generating && !queueHolds && (!toolBusy || s.toolJob.blocked));
  // (0.6.180) A generation under way: the button stops it, and says so, as the Studio's « Arrêter » does. It
  // said « Interrompre la réponse » all the same, for a take of the Bobine too.
  // (0.6.466) With requests of the Studio after it: what it does to them (they wait for « Reprendre »).
  const cancelLabel = state.waitingForModel
    ? 'Annuler le message en attente'
    : (toolBusy && !s.toolJob.blocked) || queueHolds
      ? queued
        ? 'Arrêter la génération : la file du Studio se met en pause'
        : 'Arrêter la génération'
      : 'Interrompre la réponse';
  // The model loading under a message sent: « EN ATTENTE » and « Annuler », in words (51).
  $('cancel').classList.toggle('is-word', Boolean(state.waitingForModel));
  // (0.6.591) The first launch, a page of its own (first-launch.mjs): no model of chat yet, or a first launch under
  // way at an earlier launch; kept until « Commencer ». Nothing of the bar meanwhile (moodix.css).
  // (0.6.601) Decided once, at the start of the page, and kept until « Commencer »: a model removed later in the
  // settings is no first launch (it showed over them). A remote model chosen (remote-llm-ui.mjs) needs neither engine
  // nor file.
  if (state.booted) {
    const open = (state.setupOpen ??=
      state.setup === 'open' ||
      (state.setup !== 'done' && !s.remote && !(state.config.enginePath && state.config.modelPath)));
    document.body.dataset.setup = open ? 'open' : 'done';
    if (open) firstLaunchPage().sync(true, { resume: state.setup === 'open' });
  }
  $('cancel').setAttribute('aria-label', cancelLabel);
  $('cancel').title = cancelLabel;
  // The model and its reflection, chosen in the bar of the chat (model-choice.mjs): never while it answers.
  $('model-choice').disabled = state.generating || toolBusy || !state.connected;
  if ($('model-choice').disabled) state.modelChoice?.close?.();
  state.modelChoice?.render();
  // A proposal of Moodix waits: an image may go with the message that answers it (in its conversation).
  $('attach').disabled = Boolean(away) || (state.generating && !proposing) || state.preparing || state.loadingHistory;
  // Its usual words come back once the work is over.
  const attach = $('attach');
  if (away && attach.dataset) {
    attach.dataset.idleTip ??= attach.dataset.tip || '';
    attach.dataset.tip = 'Joindre un fichier à la fin de la génération en cours';
  } else if (attach.dataset?.idleTip !== undefined) {
    attach.dataset.tip = attach.dataset.idleTip;
    delete attach.dataset.idleTip;
  }
  $('prompt').disabled = state.loadingHistory;
  $('compose-state').textContent = away
    ? workHeld({ short: true })
    : held
    ? HELD_WORDS
    : proposing
    ? 'Proposition dans le Studio · un message la refuse'
    : toolBusy
    ? (Number.isFinite(s.toolJob.fraction)
        ? Math.floor(Math.min(1, Math.max(0, s.toolJob.fraction)) * 100) + '\u202f%'
        : s.toolJob.progress || 'Génération en cours…') + (queued ? ` · ${queued} en attente` : '')
    : queueHolds
    ? // (0.6.466) Between two requests of the queue of the Studio: « Génération en cours… · 3 en attente ».
      'Génération en cours…' + (queued ? ` · ${queued} en attente` : '')
    : state.preparing
      ? 'Préparation des images…'
      : state.waitingForModel
        ? 'En attente'
        : state.generating
          ? 'Réponse en cours…'
          : s.state === 'loading'
            ? 'Le modèle se charge…'
            : '';
  $('compose-state').classList.toggle('is-waiting', $('compose-state').textContent === 'En attente');
  // (0.6.474) Said of another conversation, the line leads there (awayWork), as the miniature does: a generation this
  // page did not begin has none. The card held, the words of the Studio (HELD_WORDS) beside « Libérer le GPU », which
  // had none. Whole in their bubble: the bar cuts them at its width.
  const stateLine = $('compose-state'),
    goTo = away ? awayWork() : null;
  stateLine.classList.toggle('is-link', Boolean(goTo));
  if (goTo) {
    stateLine.setAttribute('role', 'link');
    stateLine.tabIndex = 0;
  } else {
    stateLine.removeAttribute?.('role');
    stateLine.removeAttribute?.('tabindex');
  }
  if (goTo) stateLine.dataset.tip = `Aller à « ${titleOf(goTo.conversationId) || 'Nouvelle conversation'} »`;
  else if (held && !away) stateLine.dataset.tip = HELD_WORDS;
  else delete stateLine.dataset.tip;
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
  // While a work goes on (0.6.81): the Paramètres say what they lock, the takes that failed elsewhere
  // wait to be made again, and the miniature shows the work wherever it is not seen.
  const working = Boolean(state.work || state.generating || toolBusy);
  if ($('settings-held')) $('settings-held').hidden = !working || held;
  // (The creations' UI is made after the page's first run, the miniature with it.)
  if (state.miniature) {
    generationUI.busy?.(workHeld() || (working ? 'Attendez la fin de la génération en cours pour relancer.' : ''));
    // A work the Studio held, over: left meanwhile, the Studio follows the page (it says it itself
    // at each end; asked again here, it changes nothing).
    state.studio?.letGo?.();
    // The take of the Chat the Studio follows, over or no longer shown (0.6.96): it says it at once.
    state.studio?.watch?.();
    // What greys « Générer » changed (a work began or ended): the Studio says it at once (0.6.86).
    state.studio?.busyChanged?.();
    syncMiniature();
  }
  // (Cartes graphiques) The LLM in use changed place (a service chosen, back here, « Où il tourne »): the block follows.
  // Never locked by a work under way (the prompt of 11/12, §9).
  state.paintGraphicsCards?.();
}
// What POST /api/settings keeps of the generation (native-workflow-ui.mjs, values): its switches, kept as they
// change, and its folders, kept once their field is left (0.6.800).
const GENERATION_SWITCHES = [
  'generation-auto',
  'generation-auto-video',
  'generation-review-images',
  'generation-smart-enrich',
  'generation-review',
  'generation-warm',
];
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
    'generation-warm',
    'generation-models-dir',
    'generation-text-encoder-root',
    'generation-tokenizer-root',
    'generation-upscale-root',
    'generation-latent-upscale-root',
  ];
  for (const id of others.flatMap(id => (id === 'generation-warm' ? [id] : [id, id + '-browse']))) {
    const control = $(id);
    if (control) control.disabled = Boolean(busy);
  }
  for (const id of [...GENERATION_SWITCHES, ...GENERATION_FOLDERS]) {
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

/**
 * Where the miniature of the chat shows (0.6.81): wherever the work in hand, or the one that ended
 * while the user was away, is not seen (another conversation, the Pellicule, the Paramètres, as a pill
 * in their left column); nowhere once the user is back in its conversation after its end.
 */
function syncMiniature() {
  const mini = state.miniature;
  if (!mini) return;
  const settings = $('settings'),
    open = Boolean(settings?.open),
    // (0.6.478, variante A) What waits in the queue of the Studio: in its window, under the take; in the Studio, the
    // list alone, under its settings (studio.mjs, queueView: no « Reprendre » there, its button says it).
    parts = state.studio?.queueView?.({ inStudio: state.view === 'studio' && !open }) ?? [];
  mini.queue?.(parts);
  const work = mini.work;
  // (0.6.478) Whether its take is seen by the page (or there is none): the list alone, when a queue waits.
  let seen = true;
  if (work) {
    const here = shownHere(work.conversationId) && !open;
    // Its Chat and its Studio are two views of one conversation (0.6.96): either shows its work, the
    // Studio a take of its Chat too (studio.mjs, watch). It showed in the Studio when the Studio did not
    // hold the take (one asked in the Chat, a card waiting there), as if it were another conversation.
    seen =
      here &&
      (state.view === 'chat' || state.view === 'studio');
    // Back in its conversation once it is over: nothing more to say.
    if (here && !mini.running && state.view !== 'library') {
      mini.forget();
      seen = true;
    } else if (!seen) {
      // A take in hand waiting for the user in the Studio of its conversation (0.6.88): its proposal not
      // set there yet, or set and resting on « Générer », a character to check. Said so, not
      // « Préparation… » over a Flux that moved for nothing.
      const held = Boolean(state.studio?.proposing?.()) && state.studio?.heldFor?.() === work.conversationId;
      if (state.work?.waits || held) mini.waitFor?.('Moodix AI vous attend dans le Studio de cette conversation');
      mini.answer(
        state.work?.waits
          ? 'Moodix AI vous attend dans le Studio de cette conversation'
          : state.waitingForModel
            ? 'Le modèle se charge…'
            : 'Moodix répond…',
      );
    }
  }
  if (seen && !parts.length) return mini.place(null);
  // (0.6.200) On the page of the Bobine, as its pill (open in its corner, it covered the end of the timeline);
  // its chevron opens it there, the choice kept for the other pages left as it was.
  // (0.6.800) In the Paramètres, as its pill at the bottom of their left column, over the update of Moodix (their
  // foot went with « Enregistrer »).
  if (open) return mini.place(settings.querySelector?.('.settings-work') ?? 'corner', { alone: seen });
  // (0.6.478) In the Chat, where its window would cover the end of the input (1168 px), its pill rises over it. The
  // name of the conversation on screen is not said in its list. (0.6.600) In the Studio, a pill too, as on the page of
  // the Bobine before: open in its corner, it covered the end of the bobine (the settings it lay under are gone).
  const raise = state.view === 'chat' ? raisedOver($('chat-form')) : 0;
  mini.place('corner', {
    pill: (state.view === 'studio' && !open) || raise > 0,
    alone: seen,
    home: state.view === 'chat' || state.view === 'studio' ? state.conversationId : null,
    raise,
  });
}
/**
 * (0.6.478) How high from the foot of the page the pill of the miniature rises over the input of the chat, when its
 * window would cover its end (1168 × 788: its send button, under it); 0 when they do not cross.
 */
function raisedOver(form) {
  const box = form?.getBoundingClientRect?.(),
    page = document.documentElement;
  if (!box?.width || !page?.clientWidth) return 0;
  // (0.6.505) Over what lies above the input of a new conversation too, its welcome: risen over the input alone,
  // opened, it covered the end of that title (1168 × 788).
  const shown = [$('welcome')].map(item => !item?.hidden && item?.getBoundingClientRect?.()),
    top = Math.min(box.top, ...shown.filter(above => above?.height > 0).map(above => above.top));
  // Its left edge: 232 px wide, 16 px from the right of the page (moodix.css, .work-mini), with 8 px of air.
  return box.right > page.clientWidth - 16 - 232 - 8 ? Math.ceil(page.clientHeight - top + 12) : 0;
}

/**
 * Whether `version` (x.y.z) is newer than the one installed: an update is offered only then. (Réécriture en Rust) The
 * program of development says x.y.z-dev: before x.y.z, never newer than another of its kind.
 */
function newerThanInstalled(version) {
  const parts = value => {
      const found = /^(\d+)\.(\d+)\.(\d+)(-[0-9A-Za-z.-]+)?$/.exec(String(value ?? ''));
      return found ? [Number(found[1]), Number(found[2]), Number(found[3]), found[4] ? 0 : 1] : null;
    },
    next = parts(version),
    installed = parts(state.version);
  if (!next || !installed) return false;
  for (let index = 0; index < 4; index++) if (next[index] !== installed[index]) return next[index] > installed[index];
  return false;
}

/** (0.6.650) The amount spent this month on the cloud, at the right of its tab (cloud-spending.mjs). */
async function showCloudAmount() {
  // (0.6.685) Read in the register of the cloud (GET /api/cloud, cloud-settings.mjs): « 0,00 $ » without any.
  if (state.cloudUI) await state.cloudUI.amount();
  else $('settings-cloud-amount').textContent = await cloudAmount();
}

/**
 * (0.6.651) The update of Moodix, at the bottom left of the settings, and nothing else there (Léo, 05/12):
 * « Moodix 0.6.650 · À jour · vérifié à 06:40 » with its round button to look again, or « Moodix 0.6.660 est
 * disponible » and « Mettre à jour Moodix ». Nothing is downloaded before the click: « disponible », never « prête ».
 * The server looks at the launch; the settings button wears a dot when one is there.
 */
async function checkUpdates({ refresh = false } = {}) {
  const box = $('settings-update');
  // (0.6.803) Its second row is one line, whatever it says: a few words, the whole sentence in its bubble.
  const say = (words, whole = '') => {
    const line = $('settings-update-checked');
    line.textContent = words;
    if (whole && line.dataset) line.dataset.tip = whole;
    else if (line.dataset) delete line.dataset.tip;
  };
  if (refresh) {
    box.dataset.state = 'checking';
    say('Recherche…', 'Recherche d’une mise à jour de Moodix…');
    $('settings-update-check').disabled = true;
  }
  try {
    const update = await (await api(refresh ? 'updates?refresh=1' : 'updates')).json();
    state.updatesChecked = Date.now();
    // Offered only when newer than the version installed (16/11): no box, no dot otherwise.
    state.updateAvailable = update.available === true && newerThanInstalled(update.version);
    state.updateVersion = state.updateAvailable ? update.version : '';
    const at = new Date().toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
    box.dataset.state = state.updateAvailable ? 'available' : 'current';
    say(state.updateAvailable ? '' : 'À jour · vérifié à ' + at);
    $('settings-update-status').textContent = state.updateAvailable ? ' est disponible' : '';
    $('settings-version').textContent = state.updateAvailable ? update.version : state.version || '';
    $('settings-update-offer').hidden = !state.updateAvailable;
    $('settings-update-install').hidden = !state.updateAvailable;
    $('settings-update-install').setAttribute(
      'aria-label',
      state.updateAvailable ? 'Mettre à jour Moodix vers la version ' + update.version : 'Mettre à jour Moodix',
    );
    const opener = $('settings-open');
    opener.classList.toggle('has-update', state.updateAvailable);
    const label = state.updateAvailable ? 'Paramètres · une mise à jour est disponible' : 'Paramètres';
    opener.setAttribute('aria-label', label);
    opener.title = label;
    if (refresh) $('live-status').textContent = state.updateAvailable ? 'Mise à jour disponible.' : 'Aucune mise à jour trouvée.';
  } catch {
    // Offline: said under the version, quietly (nothing else changes).
    box.dataset.state = state.updateAvailable ? 'available' : 'current';
    say('Vérification impossible', 'Vérification impossible (hors ligne ?)');
  } finally {
    $('settings-update-check').disabled = false;
  }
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
/** « b13010 » before « b12977 »: the number of a build of llama.cpp, or 0. */
const buildNumber = tag => Number(/^b(\d+)$/.exec(String(tag || ''))?.[1] || 0);
/**
 * (0.6.662) Whether a llama.cpp more recent than the one in use exists (Léo, 05/12: « ne jamais oublier le bouton »):
 * then « Mettre à jour » is on its line, on the line « Ordinateur et moteurs » of Application, and a dot at the right
 * of the tab. Its version is the one of the build Moodix installed, or the one its `--version` said; one that does
 * not say it (Ollama's) is never compared. Without llama.cpp at all, « Installer ». GitHub is asked at most once an
 * hour by the server, and a refusal there says nothing here.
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
      newer: Boolean(news.latest) && buildNumber(news.latest) > buildNumber(installed) && buildNumber(installed) > 0,
    };
  } catch {
    state.llamaNews = null;
  }
  const news = state.llamaNews,
    wanted = Boolean(news && (news.newer || (news.missing && news.latest)));
  $('engines-llama').hidden = !wanted;
  $('engines-llama-label').textContent = news?.newer ? 'Mettre à jour llama.cpp' : 'Installer llama.cpp';
  settingsTabs.mark('application', wanted);
  showEngines();
}
/**
 * The line of llama.cpp: its version, « À jour » or what is newer, and « Mettre à jour » or « Installer »: the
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
    const news = state.llamaNews;
    go.hidden = true;
    // (0.6.802) On the line, only what was just done: « À jour » is its word, the rest is in the bubble of its name.
    text.textContent = done || '';
    state.llamaFresh = false;
    if (!news?.latest) {
      state.llamaWords = news?.error ? 'Versions officielles indisponibles pour l’instant.' : '';
      return;
    }
    state.llamaWords = news.newer
      ? `La version ${news.latest} est disponible.`
      : news.missing
        ? `Version officielle pour cet ordinateur : ${news.latest}.`
        : '';
    state.llamaFresh = !news.newer && !news.missing && buildNumber(news.installed) >= buildNumber(news.latest);
    go.textContent = job.ours || news.newer ? 'Mettre à jour' : 'Installer';
    go.title = news.label ? `${news.latest} · ${news.label}${news.size ? ' (' + megabytes(news.size) + ')' : ''}` : '';
    go.hidden = !(news.newer || news.missing);
    go.onclick = () => void installLlama();
  } catch (error) {
    state.llamaWords = 'Versions officielles de llama.cpp indisponibles : ' + error.message;
  } finally {
    llamaSaid();
  }
}
/**
 * (0.6.661) The line « Ordinateur et moteurs » of Application: « Tout fonctionne », or what does not, in one line;
 * under it the card of this computer, and that a llama.cpp more recent is out. « Arrêté » is no problem.
 */
function showEngines() {
  const rows = state.components ?? {},
    s = state.status ?? {},
    problems = [];
  if (s.state === 'error') problems.push('Moodix AI : ' + (s.error || 'son moteur s’est arrêté'));
  for (const [id, name] of [
    ['llama', 'llama.cpp'],
    ['python', 'Moteur de génération'],
    ['torch', 'PyTorch'],
  ])
    if (['missing', 'error'].includes(rows[id]?.state)) problems.push(`${name} : ${rows[id].detail || 'à vérifier'}`);
  if (s.runner?.state === 'unavailable' && s.runner.error) problems.push('Moteur de génération : ' + s.runner.error);
  $('engines-state').dataset.state = problems.length ? 'problem' : 'ok';
  $('engines-said').textContent = problems[0]?.replace(/\.$/, '') || 'Tout fonctionne';
  const gpu = state.systemInfo?.gpu;
  $('engines-sub').textContent = [
    gpu && `${gpu.name} · ${Math.round(gpu.memory / 1024 ** 3)} Go`,
    state.llamaNews?.newer && 'une mise à jour de llama.cpp est sortie',
  ]
    .filter(Boolean)
    .join(' · ');
}
/**
 * (0.6.802) A line of « Ce qui fait tourner Moodix » says its name, its version and its state in one word (Léo,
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
/** The state of a line in one word (`kind`: ok, problem, news, off), or none. */
function engineWord(id, word, kind = 'ok') {
  const state = $(id);
  if (!state) return;
  state.textContent = word || '';
  if (state.dataset) state.dataset.state = kind;
}
/**
 * The line of the llama.cpp of Moodix AI: « À jour » when it is, « Manquant » or « Problème »; in its bubble,
 * whether its model runs (« Prêt à discuter » left the line), where its file is, and what is newer.
 */
function llamaSaid() {
  const s = state.status ?? {},
    row = state.components?.llama,
    wrong = ['missing', 'error'].includes(row?.state);
  engineSaid('llama-said', [
    [state.connected ? labels[s.state] || '' : 'Connexion interrompue'],
    [state.config?.enginePath || 'Aucun moteur choisi', 'mono'],
    [wrong && (row.detail || COMPONENT_STATES[row.state]), 'warn'],
    [state.llamaWords || ''],
  ]);
  if (wrong) engineWord('llama-state', COMPONENT_STATES[row.state], 'problem');
  else engineWord('llama-state', state.llamaFresh ? 'À jour' : '');
}
/**
 * The line of the generation engine: Python on it; its libraries and what its environment says (« Environnement de
 * génération : Prêt », kept for screen readers in #generation-status) in its bubble. Its word: « À jour », what is
 * wrong, or, once « Vérifier l'environnement » was pressed, what the environment answered.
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
  word(engineRows.length ? 'À jour' : '');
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
 * « Arrêter », which shows only then, could never be pressed, and « Localiser le mien » was greyed without a word.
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
  // (0.6.911) « Démarrer » too, the model stopped: nothing to start without a LLM registered.
  greyed(
    $('settings-stop'),
    work ||
      (!running && !s.remote && !(state.config.enginePath && state.config.modelPath)
        ? 'Aucun LLM enregistré : ajoutez-en un dans Moodix AI.'
        : ''),
  );
  // (« Arrêter le LLM », in the page of a LLM of Moodix AI: the same button, the same reasons.)
  greyed($('llm-stop'), work);
  // The engine of a LLM that runs does not change under it (the server refuses it): stopped first.
  greyed(
    $('engine-locate'),
    work ||
      (running
        ? 'Arrêtez d’abord le LLM : son moteur ne change pas pendant qu’il tourne.'
        : state.settingsLoading || state.settingsReady === false
          ? 'Les réglages se chargent.'
          : ''),
  );
  greyed($('memory-free'), work || (s.state === 'loading' ? 'Le modèle se charge. Attendez un instant.' : ''));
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
async function installLlama() {
  const parts = llamaLine();
  if (!parts) return;
  parts.go.hidden = true;
  try {
    await api('llama/install', {});
  } catch (error) {
    parts.text.textContent = error.message;
    return;
  }
  await followLlama();
}
/** The installation as it goes, until the chat model runs on the new build (or what failed). */
async function followLlama() {
  if (state.followingLlama) return;
  state.followingLlama = true;
  try {
    while (true) {
      const job = await (await api('llama')).json(),
        parts = llamaLine();
      if (!parts) return;
      const { text, go } = parts;
      go.hidden = true;
      if (job.state === 'downloading') text.textContent = `${job.step} ${megabytes(job.received)} / ${megabytes(job.total)}`;
      else if (job.state === 'error') {
        text.textContent = job.error;
        // (0.6.398) Its button back, to ask again: an installation that stops says « relancez-la » (a download
        // cut, 0.6.393: it goes on from what came), and the button stayed hidden until the tab was opened again.
        go.textContent = job.ours ? 'Mettre à jour' : 'Installer';
        go.onclick = () => void installLlama();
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
      } else text.textContent = job.step || 'Installation…';
      await new Promise(resolve => setTimeout(resolve, 800));
    }
  } catch (error) {
    const parts = llamaLine();
    if (parts) parts.text.textContent = error.message;
  } finally {
    state.followingLlama = false;
  }
}
/**
 * The versions of the programs Moodix runs on (GET /api/components), once per opening of the settings, when
 * Application shows (0.6.661): « Ce qui fait tourner Moodix », one line an engine (llama.cpp, the one of the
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
    if (!state.updateAvailable) $('settings-version').textContent = result.version;
    // (0.6.802) A line: its name, its version, its state in one word; the rest in the bubble of its name.
    // llama.cpp: « Localiser le mien » and « Mettre à jour » on its line.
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
    engineWord('moodix-state', state.updateAvailable ? 'Mise à jour' : 'À jour', state.updateAvailable ? 'news' : 'ok');
    void showDictationEngine();
    showEngines();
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
      place = { cpu: 'processeur', gpu: 'carte graphique' }[said.engine?.place] || '';
    $('dictation-engine').textContent = said.installed ? said.engine?.build || '' : '';
    engineSaid(
      'dictation-said',
      said.installed
        ? [
            [said.model?.name, 'mono'],
            [place ? 'En marche sur le ' + place : 'Arrêté : il démarre au clic sur le micro'],
            [said.engine?.error, 'warn'],
          ]
        : [['Pas encore installé : Paramètres › Moodix AI › Dictée']],
    );
    engineWord(
      'dictation-engine-state',
      said.engine?.error ? 'Problème' : said.installed ? 'À jour' : 'Non installé',
      said.engine?.error ? 'problem' : said.installed ? 'ok' : 'off',
    );
  } catch {
    /* Said again at the next opening. */
  }
}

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
    // (Rust server) The state said by its fil, as it changes: nothing to ask.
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
  maxOutputTokens: values?.maxOutputTokens,
  gpuLayers: values?.gpuLayers,
});
const sameMemory = (one, other) => JSON.stringify(memoryOf(one)) === JSON.stringify(memoryOf(other));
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
  state.llmActiveId = library.active || '';
  state.llmFolders = library.folders || null;
  state.llmDrafts = {};
  state.detectedModels = [
    ...state.models,
    ...(library.detected || []).filter(item => !state.models.some(saved => saved.id === item.id)),
  ];
  const current = activeModel() || {
    id: 'current',
    name: state.modelName || state.config.modelPath?.split(/[\\/]/).slice(-2, -1)[0] || '',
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
  const selected =
    state.detectedModels.find(
      item => item.modelPath === current.modelPath && item.projectorPath === current.projectorPath,
    ) || state.detectedModels[0];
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
  state.llmFollowChosen = true;
  renderLLMList();
}
/**
 * « Vos LLM » (0.6.656, maquette du 05/12): one line a LLM, the one of the chat lit. The round, its name, one badge
 * (LOCAL or CLOUD), in mono what it is (« 35 B (3 B actifs) · Q4_K_M · 20,1 Go », or how a service is linked), its
 * icon Réglages. The services connected and the servers at an address after the local LLMs (remote-llm-ui.mjs). A list
 * longer than its room goes by pages (« 1 / 2 », two arrows, Page précédente / suivante at the keyboard): it never
 * scrolls.
 */
/** What the lines of « Vos LLM » are drawn from: drawn anew when it changes (updateControls). */
function llmListKey() {
  return [$('detected-model').disabled, $('detected-model').value, (state.detectedModels || []).length].join('|');
}
function renderLLMList() {
  const list = $('llm-list'),
    chosen = $('detected-model').value,
    off = $('detected-model').disabled;
  state.llmListKey = llmListKey();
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
    // (0.6.790) What refused its choice (the chat taken back from a remote model), in the place of its mono line.
    const key = 'local:' + item.id,
      refused = state.remoteUI?.refused?.(key) || '',
      said = node('span', 'llm-path', refused || localLine(item, state.llmFacts?.[llmServerId(item)]));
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
    row.append(pick, settings);
    return row;
  });
  const lines = [...rows, ...(state.remoteUI?.lines?.(off) ?? [])];
  state.llmLines = lines;
  paintAccountWay();
  if (!lines.length) {
    list.replaceChildren(node('p', 'settings-note llm-empty', 'Aucun LLM pour l’instant : ajoutez-en un.'));
    if ($('llm-pages')) $('llm-pages').hidden = true;
    return;
  }
  // The page of the line lit, when the list is drawn anew; (0.6.790) of the line just added, marked a moment.
  const per = Math.max(1, state.llmPerPage || lines.length),
    found = state.llmFound && Date.now() < state.llmFound.until ? state.llmFound.key : '',
    foundAt = found ? lines.findIndex(line => line.dataset?.line === found) : -1;
  if (foundAt >= 0) {
    lines[foundAt].classList.add('is-found');
    state.llmFollowChosen = false;
    state.llmListPage = Math.floor(foundAt / per);
  } else if (state.llmFollowChosen) {
    const at = lines.findIndex(line => line.classList?.contains?.('is-chosen'));
    state.llmListPage = at > 0 ? Math.floor(at / per) : 0;
  }
  const { page, pages, from, to } = listPage(lines.length, per, state.llmListPage || 0);
  state.llmListPage = page;
  // (0.6.732) Drawn anew with the focus in it (back from the page of a LLM, a fit to the room): the focus stays on the
  // control of the same name; (0.6.790) on the round of the same line (a round clicked, its line drawn anew).
  const active = document.activeElement,
    inside = Boolean(active && list.contains?.(active)),
    held = inside ? active.getAttribute?.('aria-label') : null,
    heldLine = inside && !held ? active.closest?.('[data-line]')?.dataset.line : null;
  list.replaceChildren(...lines.slice(from, to));
  if (held) [...list.querySelectorAll('[aria-label]')].find(item => item.getAttribute('aria-label') === held)?.focus();
  else if (heldLine) roundOfLine(heldLine)?.focus({ preventScroll: true });
  // (0.6.790) The line just added takes the focus once, as soon as its round can (greyed while the page works).
  if (foundAt >= 0 && state.llmFound.focus && !roundOfLine(found)?.disabled) {
    roundOfLine(found)?.focus({ preventScroll: true });
    state.llmFound.focus = false;
  }
  if ($('llm-pages')) {
    $('llm-pages').hidden = pages < 2;
    $('llm-page-count').textContent = `${page + 1} / ${pages}`;
    $('llm-page-prev').disabled = page === 0;
    $('llm-page-next').disabled = page === pages - 1;
  }
  scheduleLLMFit();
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
/** Another page of « Vos LLM » (`step`: -1 or 1). */
function turnLLMPage(step) {
  const per = Math.max(1, state.llmPerPage || (state.llmLines || []).length),
    { page, pages } = listPage((state.llmLines || []).length, per, (state.llmListPage || 0) + step);
  if (pages < 2 || page === state.llmListPage) return false;
  state.llmFollowChosen = false;
  state.llmListPage = page;
  renderLLMList();
  return true;
}
/**
 * How many lines of « Vos LLM » hold in the room the page leaves them (the window, its other groups): measured once
 * drawn, the list drawn again only when that number changes. Nothing to measure in a page not shown.
 */
let llmFitting = 0;
function scheduleLLMFit() {
  if (llmFitting || typeof requestAnimationFrame !== 'function') return;
  llmFitting = requestAnimationFrame(() => {
    llmFitting = 0;
    fitLLMList();
  });
}
function fitLLMList() {
  const list = $('llm-list'),
    body = $('settings-body'),
    page = list?.closest?.('[data-settings-page]') || $('settings-panel-ai'),
    lines = state.llmLines || [];
  if (!$('settings').open || !body?.getBoundingClientRect || !page?.getClientRects?.().length || !lines.length) return;
  // In layout pixels (offsetHeight): the window may still be scaled by its opening.
  const style = getComputedStyle(body),
    inner = body.clientHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom),
    pager = $('llm-pages'),
    pagerHeight = pager && !pager.hidden ? pager.offsetHeight : 0,
    row = list.firstElementChild?.offsetHeight || 47,
    slack = inner - page.offsetHeight,
    room = list.offsetHeight + pagerHeight + slack;
  const per = linesThatHold(lines.length, room, row, pagerHeight || 40);
  if (per === state.llmPerPage) return;
  state.llmPerPage = per;
  renderLLMList();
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
    tokenControls.setValues(values);
    computeControls.setValues(values);
  } catch {
    // Values the page cannot show (written by hand): those of the configuration.
    tokenControls.setValues(state.config);
    computeControls.setValues(state.config);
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
function rememberLLMValues() {
  let values;
  try {
    values = { ...tokenControls.values(), ...computeControls.values() };
  } catch (error) {
    // Said once the field is left (a number of layers that is none).
    return error;
  }
  const item = (state.detectedModels || []).find(entry => entry.id === state.llmPageId),
    id = llmServerId(item);
  if (!id) return;
  state.llmDrafts ??= {};
  if (sameMemory(values, state.llmValues?.[id] ?? memoryOf(state.config))) delete state.llmDrafts[id];
  else state.llmDrafts[id] = values;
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
  if (
    !confirm(
      'Retirer « ' +
        item.name +
        ' » de la liste ? Les fichiers sont conservés.' +
        (item.modelPath === state.config.modelPath ? ' Le modèle actif sera arrêté.' : ''),
    )
  )
    return;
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
    // The model may stop and start again: the settings wait for it, as for « Démarrer ».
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
/** The settings left: closed at once (nothing asked), and what they held in hand kept. */
function leaveSettings() {
  const kept = settingsKept();
  if ($('settings').open) $('settings').close();
  return kept;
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
 * it leaves nothing: its media with it (server.mjs, eraseConversation). (0.6.871) The takes deleted alone are in it too,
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
    ].sort((a, b) => String(b.deletedAt).localeCompare(String(a.deletedAt)));
  } catch {
    return;
  }
  list.replaceChildren(
    ...items.map(item => {
      const row = node('li', 'history-trash-item'),
        what = node('span', 'history-trash-what'),
        back = node('button', 'history-trash-restore', 'Restaurer'),
        erase = node('button', 'history-trash-erase', 'Supprimer définitivement');
      if (item.kind === 'take') row.dataset.kind = 'take';
      what.append(
        node('span', 'history-trash-title', item.title || 'Sans titre'),
        node(
          'span',
          'history-trash-why',
          item.kind === 'take'
            ? `${item.from ? `De « ${item.from} »` : 'Prise supprimée'} · ${shortDate(item.deletedAt)}`
            : `${TRASH_REASONS[item.reason] ?? 'Supprimée'} · ${shortDate(item.deletedAt)}`,
        ),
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
  // (0.6.661) On its line of Application, how many wait there. (0.6.871) The takes counted apart.
  const conversations = items.filter(item => item.kind !== 'take').length,
    takes = items.length - conversations,
    said = [
      conversations ? `${conversations} ${conversations > 1 ? 'conversations' : 'conversation'}` : '',
      takes ? `${takes} ${takes > 1 ? 'prises' : 'prise'}` : '',
    ].filter(Boolean);
  $('history-trash-count').textContent = items.length ? `${said.join(', ')} · vidées après 30 jours` : 'Vide';
}
async function restoreFromTrash(item) {
  try {
    if (item.kind === 'take') {
      await api('takes/restore', { conversationId: item.conversationId, id: item.id });
      $('live-status').textContent = `${item.title} restaurée.`;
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
  if ($('settings').open || state.setupOpen) return;
  filePickerController?.abort();
  workflowsUI.cancelSettings();
  const session = (state.settingsSession = (state.settingsSession || 0) + 1);
  state.settingsLoading = true;
  state.settingsReady = false;
  state.environmentAsked = false;
  $('config-error').hidden = true;
  settingsSearch.reset();
  $('settings').showModal();
  $('settings').scrollTop = 0;
  $('settings-body').scrollTop = 0;
  settingsTabs.opened();
  updateControls();
  // (0.6.650) The amount of the month at the right of « Cloud », and the update of Moodix at the bottom left: looked
  // for at the launch, and again here when the last look is ten minutes old.
  void showCloudAmount();
  if (Date.now() - (state.updatesChecked || 0) > 600000) void checkUpdates({ refresh: true });
  // (0.6.662) A llama.cpp more recent: a dot at the right of Application, its button on the line of the engines.
  void checkLlamaNews();
  // The bin of the history, read each time (0.6.103).
  void refreshTrash();
  // (0.6.452) The dictation: its model, a download under way, its settings.
  // (0.6.800) What the settings were still keeping when they closed is kept first: read before, they would show
  // what it was about to replace.
  const kept = settingsAutosave.flush();
  void kept.then(() => dictationUI.load()).then(() => state.paintGraphicsCards?.());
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

async function shutdownApplication({ confirmed = false } = {}) {
  if (state.closingApp || (!confirmed && $('shutdown-app').disabled)) return;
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
    notice(error.message);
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
  if (state.closingApp || (!confirmed && $('restart-app').disabled)) return;
  // (0.6.800) The settings save themselves: what they hold in hand is kept before the server restarts.
  const kept = settingsKept();
  const token = state.token;
  state.closingApp = true;
  updateControls();
  try {
    await kept;
    if (!(await persistConversation()))
      throw Error('La conversation n’a pas été sauvegardée. L’application reste ouverte.');
    await historyWrite;
    $('settings').close();
    $('update-title').textContent = 'Redémarrage';
    $('update-dialog').dataset.mode = 'restart';
    $('update-failure').hidden = true;
    $('update-progress').hidden = false;
    $('update-progress').textContent = 'Redémarrage de l’application…';
    $('update-dialog').showModal();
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
          state.updateReload = true;
          location.reload();
          return;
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
    throw Error('Redémarrage non confirmé. Si Moodix ne revient pas, relancez-le avec Lancer-Windows.cmd.');
  } catch (error) {
    state.closingApp = false;
    $('update-dialog').close();
    $('update-title').textContent = 'Mise à jour';
    notice(error.message);
  } finally {
    updateControls();
  }
}

/**
 * « Démarrer » / « Arrêter » of Paramètres › Application › Ordinateur et moteurs (greyed without a LLM to start:
 * engineControls); `stopOnly`: « Arrêter le LLM » of the page of a LLM.
 */
async function toggleEngine(stopOnly = false) {
  if (state.operation) return;
  const running = ['loading', 'ready', 'stopping'].includes(state.status.state);
  state.operation = true;
  updateControls();
  try {
    state.status = await (await api(running || stopOnly ? 'stop' : 'start', {})).json();
    if (running) $('config-error').hidden = true;
    notice('');
  } catch (error) {
    notice(error.message);
  } finally {
    state.operation = false;
    await refreshStatus();
  }
}

function resizePrompt() {
  $('prompt').style.height = 'auto';
  $('prompt').style.height = `${Math.min($('prompt').scrollHeight, 180)}px`;
  updateControls();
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
    box.append(preview);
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

/** « #ref3 » written in the message where the cursor is. */
function writeReference(label) {
  const box = $('prompt'),
    written = withReference(box.value, label, box.selectionStart ?? box.value.length, box.selectionEnd ?? undefined);
  box.value = written.text;
  box.setSelectionRange?.(written.caret, written.caret);
  resizePrompt();
}
/** « #ref3 » taken out of the message with its attachment. */
function unwriteReference(label) {
  $('prompt').value = withoutReference($('prompt').value, label);
  resizePrompt();
}

/**
 * Images and videos dropped, pasted or chosen in the message box: each is kept as a reference of
 * the project, and « #ref3 » is written in the message. A video is named so; an image is shown to
 * the model in the message as well, when it can see (its projector of vision).
 */
async function addFiles(files) {
  if (!files.length) return;
  // A work goes on in another conversation (0.6.81): joined at its end, said so.
  if (state.work && !shownHere(state.work.conversationId)) return notice(workHeld());
  // Dropped or pasted while a creation is made (the « + » stays within reach): said, not lost in silence.
  if (state.status.toolJob && !state.generating)
    return notice(
      state.status.toolJob.blocked
        ? 'Libérez d’abord la carte graphique pour joindre un fichier.'
        : 'Attendez la fin de la génération en cours pour joindre un fichier.',
    );
  if (
    state.projectWorking ||
    state.status.toolJob ||
    (state.generating && !state.studio?.proposing?.()) ||
    state.preparing ||
    state.loadingHistory
  )
    return;
  // (0.6.551) Joined while a proposal of Moodix waits in the Studio: it is for the message that answers it.
  if (files.filter(file => !isVideo(file)).length + state.images.length > 64)
    return notice('Vous pouvez joindre 64 images au maximum par message.');
  state.preparing = true;
  updateControls();
  const project = state.projectId || 'inbox',
    images = [];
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
      const before = state.images,
        refs = [...before.map(image => image.ref), ...images.map(item => item.reference.label)],
        ids = [...before.map(image => image.resource), ...images.map(item => item.reference.id)];
      // (0.6.292) The images the history already keeps (a message taken back by « Modifier », a conversation
      // opened again) stay as they are, their file with them. Prepared again with the others, one whose copy was
      // not made yet refused the whole lot (« Utilisez une image locale… », the new image left out though its
      // « #ref » was written), and one that had its copy lost its original for it (`file`, `view`). Their copy is
      // made again when the message leaves, for the number of images it has then (fillCopies).
      const made = (
          await prepareImages([...before.filter(image => !image.file), ...images.map(item => item.file)], {
            among: before.length + images.length,
          })
        )[Symbol.iterator](),
        kept = ({ url, ...image }) => image;
      state.images = [...before, ...images].map((image, index) => {
        const next = index < before.length && image.file ? kept(image) : made.next().value;
        return refs[index] ? { ...next, ref: refs[index], resource: ids[index] } : next;
      });
    }
    notice('');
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
 * The chat on its last line, at once. The area scrolls smoothly (moodix.css) for the reader; done
 * so here, it stopped above an answer that grew meanwhile, and its steps read as the reader
 * scrolling up (onscroll), which then left the chat above its end.
 */
function pinChat(area) {
  if (area.scrollTo) area.scrollTo({ top: area.scrollHeight, behavior: 'instant' });
  else area.scrollTop = area.scrollHeight;
}

function renderText(target, text) {
  target.classList.add('markdown');
  target.innerHTML = markdownToHtml(text);
  // « #ref3 » marked: its picture under the pointer.
  markReferences(target, node);
}

function userMessage(text, images, videos = []) {
  const article = node('article', 'message user');
  article.setAttribute('aria-label', 'Votre message');
  if (videos.length) {
    const previews = node('div', 'message-videos');
    for (const video of videos) {
      const resource = assetsUI.resource(video.id);
      if (resource?.originalUrl) {
        // Played by the player of a take (take-player.mjs, 0.6.97), never the browser's.
        const box = node('div', 'message-video'),
          player = node('video');
        player.preload = 'none';
        player.playsInline = true;
        player.src = resource.originalUrl;
        if (resource.previewUrl) player.poster = resource.previewUrl;
        player.setAttribute('aria-label', `${video.label} · ${video.name}`);
        box.append(player, clipPlayer({ node, video: player, label: 'Lecteur · ' + video.label, what: 'la vidéo', length: resource.duration }).element);
        previews.append(box);
      } else previews.append(node('span', 'message-video-missing', `▶ ${video.label} · ${video.name}`));
    }
    article.append(previews);
  }
  if (images.length) {
    const previews = node('div', 'message-images');
    for (const [index, image] of images.entries()) {
      const img = node('img');
      // The stored original when there is one; the model's copy is not what the user attached.
      img.src = image.view || image.url;
      img.alt = image.name;
      img.decoding = 'async';
      // Each under its label, « RÉF. 1 »: a file joined to a message is a reference of the project (the subjects
      // of a proposal say « SUJET 1 » since 0.6.190).
      const figure = node('figure', 'message-ref');
      figure.append(img, node('figcaption', '', `RÉF. ${index + 1}`));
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
  $('messages').append(article);
  return article;
}

/**
 * Under the last exchange: « Modifier » on what the user sent, « Régénérer » on the reply.
 * Drawn again whenever the conversation shown changes. Nothing copies a whole message: copying
 * belongs to the quotes and the code blocks of a reply (copy.mjs), and stays there.
 */
function turnActions() {
  for (const row of document.querySelectorAll('#messages .message-actions')) row.remove();
  // Not while a reply is being written, nor for a message the application wrote itself; nor while a
  // take of it is followed again after a reload (0.6.82): its message is not over.
  if (
    state.generating ||
    (state.work?.kind === 'follow' && shownHere(state.work.conversationId)) ||
    lastExchange(state.messages) < 0
  )
    return;
  const action = (label, glyph, title, onclick) => {
    const control = node('button', 'message-action');
    control.type = 'button';
    control.title = title;
    control.append(icon(glyph), node('span', '', label));
    control.onclick = onclick;
    const row = node('div', 'message-actions');
    row.append(control);
    return row;
  };
  const sent = [...document.querySelectorAll('#messages .message.user')].at(-1),
    // The last message (0.6.99: the line said under the thread of takes no longer in it is none).
    reply = [...document.querySelectorAll('#messages > .message')].at(-1);
  sent?.append(
    action('Modifier', 'edit', 'Reprendre ce message dans la zone de texte ; sa réponse est retirée', () =>
      takeBack(false),
    ),
  );
  // Not under a reply whose takes are made and only the words of Moodix are to come (0.6.99: the chat
  // model not back after a creation): « Régénérer » would only make them again.
  if (reply?.classList.contains('assistant') && !reply.querySelector('.message-waiting.is-failed') && reply.dataset?.regenerate !== 'no')
    reply.append(
      action('Régénérer', 'update', 'Renvoyer le même message pour obtenir une autre réponse', () => takeBack(true)),
    );
}
/** Takes back the last message the user wrote: to edit it, or to send it again as it is. */
async function takeBack(resend) {
  if (state.generating || state.preparing || state.loadingHistory || state.status.toolJob)
    return notice('Attendez la fin de la réponse ou de la génération en cours.');
  // (0.6.455) Nor while the dictation listens or writes in the box: its words went after the message taken back, and
  // « Régénérer » could let the conversation set aside go for a message that did not leave.
  if (state.dictation?.busy('chat')) return notice(DICTATING);
  const index = lastExchange(state.messages);
  if (index < 0) return;
  const draft = savedUser(state.messages[index]),
    waiting = $('prompt').value.trim();
  if (resend && (waiting || state.images.length || state.videos.length))
    return notice('Envoyez ou effacez d’abord le message en cours d’écriture.');
  // The takes of the exchange that leaves, asked first (0.6.99): « Régénérer » after « Le moteur n’est
  // pas prêt » took the ten images of a series out of their conversation without a word (they stayed in
  // the Pellicule and in `output`). « Non »: nothing changes.
  const question = leavingQuestion(state.messages.slice(index + 1));
  if (question && !confirm(question)) return;
  // « Régénérer » begins a work (0.6.90): asked once nothing here stops it, before its last exchange
  // leaves the page. Not when its message would not leave (« Envoyer » greyed, no model chosen): a
  // « oui » let the conversation set aside go for nothing; the message waits in the box, as before,
  // and asks once it is sent.
  const leaves =
    !state.sendHeld && Boolean(state.status?.remote || (state.config?.enginePath && state.config?.modelPath));
  if (resend && leaves && !mayBeginBeside()) return;
  // Kept as a conversation whose last message is still being written: opened again, that
  // message comes back in the message box.
  state.archiveSnapshot = { messages: state.messages.slice(0, index + 1), incomplete: true };
  state.messages = state.messages.slice(0, index);
  state.images = [...draft.images, ...state.images];
  state.videos = [...draft.videos, ...state.videos];
  $('prompt').value = draft.text + (waiting ? '\n\n' + waiting : '');
  generationUI.clear(state.aside?.nodes);
  $('messages').replaceChildren();
  renderTranscript(state.messages);
  turnActions();
  // Its message in the box, said where the thread ends (0.6.103): « Modifier » on its only exchange
  // left the welcome of a new conversation.
  unsentNote();
  renderAttachments();
  resizePrompt();
  updateControls();
  contextMeter.schedule();
  await persistConversation();
  if (resend) {
    // Sent again as it was: the label chosen for the next message is not for it.
    state.resent = true;
    $('chat-form').requestSubmit();
    state.resent = false;
  } else $('prompt').focus();
}
/** `host`: where a new message goes (the page of its conversation, on screen or set aside). */
function assistantMessage(parent = null, host = null) {
  const article = parent?.article || node('article', 'message assistant');
  article.setAttribute('aria-label', 'Réponse du modèle');
  let header = null;
  if (!parent) {
    header = node('div', 'message-header');
    const avatar = node('span', 'message-avatar');
    avatar.setAttribute('aria-hidden', 'true');
    avatar.append(...moodixMark());
    header.append(avatar, node('span', 'message-name', 'Moodix'));
    article.append(header);
  }
  // Its reflection (reflection.mjs; reflexion-maquette.md): « · RÉFLEXION 3 S » on the line of the
  // signature, its text under it. A later step of the same turn has its label on a line of its own.
  const thought = reflection({ node, onChange: () => scrollToBottom() }),
    reasoning = thought.element,
    summary = thought.label,
    thoughts = thought.content;
  if (header) header.append(summary);
  else {
    const line = node('div', 'reasoning-line');
    line.append(summary);
    article.append(line);
  }
  const body = node('div', 'message-body');
  const note = node('div', 'message-note');
  // The cards of a step go under its words (17/11: a video proposed after a reference was read
  // stood above the text that proposed it). A later step of the turn takes the grid of the turn
  // while it is empty, moved under its words; a grid of its own once that one holds a card.
  const kept = parent && !parent.generations.children?.length ? parent.generations : null,
    generations = kept || node('div', 'generation-grid');
  kept?.remove?.();
  article.append(reasoning, body, note, generations);
  if (!parent) (host ?? $('messages')).append(article);
  return { article, reasoning, summary, thoughts, thought, body, note, generations };
}
/**
 * How long a turn took (« 17.3 s », « 1:56 »): at the top right of its message (16/11), on the line of its
 * takes when it has some (moodix.css: `data-time` on their grid), else on the line of « MOODIX ».
 */
function turnTime(view, started) {
  // As the lengths are written (16/11): « 17.3 s » under a minute, « 1:56 » past it.
  const took = (performance.now() - started) / 1000,
    text = took >= 59.95 ? thoughtTime(took) : `${took.toFixed(1)} s`;
  view.note.textContent = text;
  view.note.classList?.add('is-time');
  // On the line of the last takes of the turn: a step may have a grid of its own (assistantMessage).
  const grids = [...(view.article?.querySelectorAll?.('.generation-grid[data-takes]') ?? [])];
  (grids.at(-1) ?? view.generations)?.setAttribute?.('data-time', text);
}

/** The creations of the project of the conversation open, the newest first (as the Studio reads them). */
async function projectTakes() {
  const route =
    'project-gallery/' + encodeURIComponent(state.projectId || 'inbox') + '?images=0' +
    (state.conversationId ? '&conversation=' + encodeURIComponent(state.conversationId) : '');
  return (await (await api(route)).json()).runs ?? [];
}
/**
 * Whether a creation asked in this turn is set in the Studio of its conversation. (0.6.551, the mock-up of 1/12)
 * Asked in the Chat too: no card in the Chat any more, the Studio is where it is set, lit, and answered; the Chat
 * keeps its receipt (generation-ui.mjs, a card of the Studio). Where the page may go for it: mayLead.
 */
// (0.6.677, cloud-moteur) Une création CLOUD attend son accord dans la fenêtre de confirmation, avec son prix.
const setInStudio = request =>
  !request.cloud && Boolean(state.studio?.accepts?.(request.tool || request.call?.function?.name));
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
/**
 * (0.6.552) A proposal that asked a question, declined by its answer: its result keeps the question, read again in
 * the message (renderTranscript), and by the model, which knows the next message answers it.
 */
function withQuestion(content, question) {
  if (typeof question !== 'string' || !question) return content;
  try {
    const data = JSON.parse(content);
    if (data && typeof data === 'object' && data.status === 'denied') return JSON.stringify({ ...data, question });
  } catch {
    // (Not a result of a call: kept as it is.)
  }
  return content;
}
/**
 * (0.6.551) The result of a creation set in the Studio from the Chat says so (`studio`), as one asked from the Studio:
 * read again, the conversation shows it as its receipt (renderTranscript), as it was shown when it was made.
 */
function studioResult(content) {
  try {
    const data = JSON.parse(content);
    if (data && typeof data === 'object' && !data.studio && (data.run_id || Array.isArray(data.images)))
      return JSON.stringify({ ...data, studio: true });
  } catch {
    // (Not a result of a take: kept as it is.)
  }
  return content;
}
// What stood over the card when the model wrote nothing (before 0.6.551): taken out of what the Studio says.
const PLAN_FALLBACK =
  'Voici ce que je propose : la carte ci-dessous montre la durée, le format et le prompt. Modifiez ce que vous ' +
  'voulez, puis appuyez sur « Générer » si cela vous convient ; rien ne part sans votre accord.';
// The same when the proposal is set in the Studio: there is no card under those words.
const PLAN_FALLBACK_STUDIO =
  'Voici ce que je propose : le Studio montre la durée, le format et le prompt. Modifiez ce que vous ' +
  'voulez, puis appuyez sur « Générer » si cela vous convient ; rien ne part sans votre accord.';
/**
 * The words of Moodix over the card of a video it proposes, as they may stand there: never « here is
 * the video » (nothing is made yet: the chat model wrote it more than once), never nothing.
 * `inStudio`: the proposal is set in the Studio, not on a card.
 */
function planWords(text, inStudio = false) {
  const said = String(text || '').trim(),
    made = /\bvid[ée]o\b[^.!?\n]{0,40}\b(?:est|a été)\s+(?:prête|faite|générée|créée|terminée|envoyée)\b/i,
    here = /\b(?:voici|voil[àa])\s+(?:la|ta|votre|une)\s+vid[ée]o\b|\bhere(?:'s|’s| is)\s+(?:the|your|a)\s+video\b/i;
  if (said && !made.test(said) && !(said.length < 160 && here.test(said))) return said;
  return inStudio ? PLAN_FALLBACK_STUDIO : PLAN_FALLBACK;
}
/**
 * The words Moodix AI wrote for a proposal it sets in the Studio, said there at the top of the screen
 * while its pointer works and while it waits (0.6.95): its message with the call, as the chat shows
 * it, without the line the page puts in place of nothing (planWords). '' when it wrote nothing of its
 * own: the Studio then says the proposal in a sentence of the application (studio-explain.mjs).
 */
function saidFor(messages, call) {
  if (!call?.id) return '';
  const message = messages.findLast(item => item?.role === 'assistant' && item.tool_calls?.some(made => made?.id === call.id));
  let said = spokenText(typeof message?.content === 'string' ? message.content : '');
  for (const line of [PLAN_FALLBACK_STUDIO, PLAN_FALLBACK]) said = said.replace(line, '');
  return said.trim();
}
/**
 * (0.6.551) « Modifier la proposition » of a take that failed: its proposal set in the Studio, as any proposal now
 * (the card of the Chat is gone), the Studio brought on screen as it was asked by a click. Resolves the decision.
 */
async function proposeInStudio(proposal, abort) {
  const answer = state.studio.propose(proposal, abort, { show: true });
  updateControls();
  try {
    return await answer;
  } finally {
    updateControls();
  }
}

// (0.6.510, maquette « du Chat à la Bobine » du 28/11) A film asked in the Chat is handed over to the Bobine: its
// receipt (public/film-card.mjs), drawn from the result of its call, which the conversation keeps; « Film · non
// posé » until it is laid (0.6.553: the card « Proposition · Film » before). Those on the page, to say again what
// they wait for and where their bobine is at.
const filmsShown = new Set();
const projectNamed = id =>
  !id || id === 'inbox' ? 'Sans projet' : (state.projects || []).find(entry => entry.id === id)?.name || 'Sans projet';
/** The name of the new bobine of a film: the name of its conversation (his answer of 28/11). */
const filmName = talkId => titleOf(talkId) || 'Film';
/** What the cards of the films say again, without a request: their names, what they wait for (updateControls). */
function tuneFilms() {
  for (const shown of filmsShown)
    if (shown.card.isConnected === false) filmsShown.delete(shown);
    else shown.tune?.();
}
/** The receipts read their bobine again: the Chat is back on screen, a take of the Bobine was made. */
function refreshFilms() {
  for (const shown of filmsShown) if (shown.card.isConnected !== false) void shown.refresh?.();
}
/**
 * The result of a call changed by its card (sent to the Bobine, cancelled) is kept: now, unless a reply of this
 * conversation is being written, which keeps the same messages at its end.
 */
async function keepFilm(talkId) {
  const talk = holderOf(talkId);
  if (state.generating && (state.work?.conversationId ?? state.conversationId) === talkId) return;
  if (!talk.messages?.length) return;
  talk.archiveSnapshot = { messages: [...talk.messages], incomplete: false };
  await persistConversation(talkId);
}
/**
 * A film of the Chat laid in a new bobine of the project of the conversation, named after it, where Moodix AI lays
 * the film (public/montage.mjs, film); the result of the call keeps it, and the page goes to the Bobine. While the
 * Bobine creates a take it cannot open another bobine: the page stays here, the receipt says what waits.
 * (0.6.553) At once in the turn (no card any more), or by « Poser dans la Bobine » of a receipt. `show`: false when
 * the Bobine is not to come on screen (mayLead). (0.6.710) No summary over a field of the Bobine any more: the
 * conversation says it.
 */
async function sendFilm(message, talkId, { show = true } = {}) {
  const data = filmOf(message.content);
  if (data?.status !== 'film_proposed') return;
  if (state.updating || state.closingApp || state.loadingHistory)
    throw new Error('Moodix est occupé : réessayez dans un instant.');
  const project = holderOf(talkId).projectId || 'inbox',
    held = state.studio.heldProject();
  if (held && held !== project)
    throw new Error('Une création est en cours dans un autre projet : montez ce film après elle.');
  // (0.6.558, relecture B1) The Bobine lays it in the project shown: another one opened during the answer, it is not
  // laid there (its bobine came in P2, named after this conversation of P1). It stays « non posé » in its
  // conversation, its receipt offering it again there.
  if ((state.projectId || 'inbox') !== project) return;
  const reel = state.studio.bobine(),
    waits = reel.filmWait().kind === 'bobine',
    bobine = await reel.film({ request: data.request, name: filmName(talkId) });
  message.content = JSON.stringify(filmSent(data.request, bobine));
  await keepFilm(talkId);
  if (!waits && show) showBobine();
}
/** « Ouvrir la bobine » of a receipt: its bobine in the Bobine, as a card of the Archives opens one (openBobine). */
async function openFilm({ bobine, request }) {
  if (state.updating || state.closingApp || state.loadingHistory) return;
  const held = state.studio.heldProject();
  if (held && held !== bobine.project)
    return notice(
      'Une création est en cours dans un autre projet : cette bobine s’ouvrira après elle, d’un nouveau clic.',
    );
  if ((state.projectId || 'inbox') !== bobine.project) await newConversation(bobine.project);
  if ((state.projectId || 'inbox') !== bobine.project) return;
  state.studio.bobine().filmAgain({ id: bobine.id, request });
  showBobine();
}
/** Where the film of a receipt is at when its bobine is still empty; '' once it has takes, or nothing to say. */
function filmQueued(bobine) {
  const reel = state.studio.bobine();
  if (reel.state().arranging?.bobine === bobine.id) return 'Moodix AI pose les plans';
  if (!reel.filmQueued(bobine.id)) return '';
  return reel.filmWait().kind ? 'Après la création en cours' : 'À ouvrir pour poser les plans';
}
/**
 * The card or the receipt of the film the result `message` of a call keeps, under the words of `view`; nothing for
 * any other result. Whether one was drawn.
 */
function showFilm(view, message, talkId = state.conversationId) {
  if (!filmOf(message?.content)) return false;
  const host = view.generations;
  let shown = null;
  const drop = () => {
    if (!shown) return;
    filmsShown.delete(shown);
    shown.card.remove();
    shown = null;
  };
  const draw = () => {
    drop();
    const data = filmOf(message.content);
    if (!data) return;
    shown =
      data.status === 'film_sent'
        ? filmReceipt({
            host,
            node,
            data,
            projectName: projectNamed,
            read: async bobine => (await api(`montages/${encodeURIComponent(bobine.project)}/${bobine.id}`)).json(),
            making: bobine => {
              const at = state.studio.bobine().state();
              // (Said again at each take of its series made: the receipt reads its bobine again then.)
              const going = at.montage?.id === bobine.id && (at.making || at.filling);
              return going ? 'prise ' + (at.filling?.done ?? 0) : '';
            },
            queued: filmQueued,
            open: () => void openFilm(data),
          })
        : // (0.6.553) Not laid: its receipt « Film · non posé », « Poser dans la Bobine » (no card any more).
          filmUnplaced({
            host,
            node,
            data,
            send: async () => {
              await sendFilm(message, talkId);
              draw();
            },
          });
    filmsShown.add(shown);
  };
  draw();
  return true;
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
  view.generations.append(node('p', 'missing-say', sentence));
  missingFileCard({
    host: view.generations,
    request,
    node,
    icon,
    api,
    // The conversation has not moved: the message goes again by itself. Written in meanwhile (or
    // something running, or a draft in the box): the card offers to take the request up again.
    onReady: () => {
      // (0.6.475) The file there: the Studio and the Bobine read their models again, as when the settings close (the
      // list of the Bobine said it missing until the next reading of the Studio).
      state.studio?.invalidate?.({ tools: true });
      const index = lastExchange(state.messages);
      if (state.conversationId !== conversationId || index < 0 || JSON.stringify(state.messages[index].content) !== asked)
        return false;
      if (state.generating || state.preparing || state.status.toolJob) return false;
      if ($('prompt').value.trim() || state.images.length || state.videos.length) return false;
      // Not by itself when it would cost the conversation set aside (0.6.90): the card offers it, the
      // question comes with the user's click.
      if (asideAtStake()) return false;
      // Nor when takes would leave with its exchange (0.6.99): never taken away by itself. The card
      // offers « Reprendre la demande », which sends it as a new message.
      if (leavingQuestion(state.messages.slice(index + 1))) return false;
      void takeBack(true);
      return true;
    },
    // « Reprendre la demande »: the same message, sent as a new one.
    onResume: () => {
      if (state.conversationId !== conversationId) return notice('Ouvrez la conversation de cette demande.');
      if (state.generating || state.preparing || state.status.toolJob)
        return notice('Attendez la fin de la réponse ou de la génération en cours.');
      if ($('prompt').value.trim() || state.images.length || state.videos.length)
        return notice('Envoyez ou effacez d’abord le message en cours d’écriture.');
      const draft = savedUser(original);
      $('prompt').value = draft.text;
      state.images = [...draft.images];
      state.videos = [...draft.videos];
      renderAttachments();
      resizePrompt();
      state.resent = true;
      $('chat-form').requestSubmit();
      state.resent = false;
    },
  });
  scrollToBottom();
}
/**
 * A take that failed, made again (etats-maquette.md, 52): « Relancer » runs its proposal again with
 * the same settings at once (the click confirms it); « Modifier la proposition » shows its card first,
 * without a count. In the message where it failed; the conversation keeps the call and its result.
 */
async function againTake(failed, { edit = false, figure = null, container }) {
  if (state.generating || state.preparing || state.loadingHistory || state.status.toolJob)
    return notice(workHeld() || 'Attendez la fin de la réponse ou de la génération en cours.');
  if (!mayBeginBeside()) return;
  state.generating = true;
  // Its conversation, wherever the user is when it ends (0.6.81).
  const talkId = state.conversationId,
    work = beginWork('again', talkId);
  let endTurn;
  state.turnEnded = new Promise(resolve => {
    endTurn = resolve;
  });
  turnActions();
  state.controller = new AbortController();
  const signal = state.controller.signal,
    history = [...state.messages];
  updateControls();
  try {
    const asked = { requestId: failed.requestId, ...(edit ? { edit: true } : {}) },
      request = await (await api('tools/again', asked, { signal })).json();
    // (0.6.558, relecture A2) To be changed first: it waits for « Générer » whatever the settings (held by the server).
    if (edit) request.autoAllow = false;
    figure?.remove();
    // (0.6.551) « Modifier la proposition »: set in the Studio, followed there; a model the Studio has not (an
    // action on a take) asks in the window of confirmation.
    const inStudio = edit && setInStudio(request);
    const generation = generationUI.mount(container, request);
    // Its call is kept before its take is made (0.6.82, take-recovery.mjs).
    const begun = holderOf(talkId);
    begun.archiveSnapshot = {
      messages: archiveMessages([...history, { role: 'assistant', content: '', tool_calls: [request.call] }]),
      incomplete: false,
    };
    await persistConversation(talkId);
    let result;
    try {
      result = await workflowsUI.requestTool(
        request,
        signal,
        (progress, fraction, preview, time) => {
          generation.progress(progress, fraction, preview, time);
          if (inStudio) state.studio.follow(progress, fraction, preview, time);
          scrollToBottom();
        },
        image => generation.image(image),
        {
          conversationId: talkId,
          ...(inStudio ? { approve: proposeInStudio } : edit ? {} : { confirmed: true }),
        },
      );
      generation.finish(result);
      if (inStudio) void state.studio.settled(result);
    } catch (error) {
      if (inStudio) void state.studio.settled({ error: signal.aborted ? 'Génération arrêtée.' : error.message });
      if (signal.aborted) generation.withdraw();
      else generation.failed(error.message);
      throw error;
    }
    history.push(
      { role: 'assistant', content: '', tool_calls: [request.call] },
      { role: 'tool', tool_call_id: request.call.id, content: result.content },
    );
    if (result.record || result.failed) state.status = await (await api('status')).json();
  } catch (error) {
    if (!signal.aborted) notice(error.message);
  } finally {
    // Stopped: kept once the server has handed the card back (generationOver, 0.6.84); where its
    // conversation is then (the user may have opened another meanwhile).
    await generationOver(talkId);
    const talk = holderOf(talkId);
    if (history.length > (talk.messages?.length ?? 0)) {
      talk.messages = archiveMessages(history);
      talk.archiveSnapshot = { messages: [...talk.messages], incomplete: false };
      await persistConversation(talkId);
    } else if (talk.archiveSnapshot && talk.archiveSnapshot.messages.length !== (talk.messages?.length ?? 0)) {
      // Stopped or failed: its call kept as it started goes again, as before (nothing was made of it).
      talk.archiveSnapshot = { messages: [...(talk.messages ?? [])], incomplete: false };
      await persistConversation(talkId);
    }
    state.generating = false;
    state.controller = null;
    endTurn();
    endWork(work);
    state.studio?.invalidate?.();
    turnActions();
    updateControls();
  }
}

/**
 * Output buttons. Prolonger writes a line the model understands in the composer, for the user to
 * finish. Upscale and Interpoler run the same proposal a model call would, without a model reply:
 * the user confirms it, the result joins the conversation as an ordinary tool call. (0.6.256) Since the
 * lot 4 of the Studio, the buttons of a take send those two to their page there instead (actOnOutput);
 * this way is kept as it was, to come back to it by sending them here again.
 */
async function runOutputAction(record, index, action) {
  // The take by its number when it has one (the model finds it by it: « la prise 12 »).
  const take = record.outputs?.[index]?.take,
    reference = Number.isInteger(take) ? `la prise ${take}` : `la sortie ${record.id}` + (index ? ` (sortie ${index + 1})` : '');
  // (0.6.240) « Changer la caméra » is set by hand in the Studio: the take goes there, its tool open.
  if (action === 'refilm')
    return void closeChat()
      .then(() => revealStudio())
      .then(() => studioUI.refilm(record));
  // Prolonger and Animer write the start of a request, for the user to finish.
  if (action === 'extend' || action === 'animate') {
    const line =
      action === 'extend' ? `Prolonge ${reference} : ` : `Anime ${reference} : `,
      prompt = $('prompt');
    prompt.value = line + (prompt.value.trim() ? '\n\n' + prompt.value : '');
    resizePrompt();
    prompt.focus();
    prompt.setSelectionRange(line.length, line.length);
    return;
  }
  if (state.generating || state.preparing || state.loadingHistory || state.status.toolJob)
    return notice(workHeld() || 'Attendez la fin de la réponse ou de la génération en cours.');
  if (record.conversationId !== state.conversationId) return notice('Ouvrez la conversation de ce résultat.');
  if (!mayBeginBeside()) return;
  const video = record.mediaType === 'video',
    text =
      action === 'upscale'
        ? `Upscale de ${reference}.`
        : `Interpoler ${reference} pour une vidéo plus fluide.`,
    history = [...state.messages, { role: 'user', content: text }];
  state.generating = true;
  // Its conversation, wherever the user is when it ends (0.6.81).
  const talkId = state.conversationId,
    work = beginWork('action', talkId);
  turnActions();
  state.controller = new AbortController();
  const signal = state.controller.signal;
  updateControls();
  $('welcome').hidden = true;
  userMessage(text, []);
  const view = assistantMessage();
  view.body.replaceChildren();
  state.stickToBottom = true;
  scrollToBottom();
  try {
    const request = await (
      await api(
        'tools/action',
        {
          conversationId: state.conversationId,
          name: action,
          arguments: {
            source: { output: record.id, ...(index ? { index } : {}) },
            intention:
              action === 'upscale' ? `Agrandir ${video ? 'la vidéo' : 'l’image'}.` : 'Rendre la vidéo plus fluide.',
          },
        },
        { signal },
      )
    ).json();
    history.push({ role: 'assistant', content: '', tool_calls: [request.call] });
    view.generation = true;
    const generation = generationUI.mount(view.generations, request);
    // Its line and its call are kept before its take is made (0.6.82, take-recovery.mjs).
    const begun = holderOf(talkId);
    begun.archiveSnapshot = { messages: archiveMessages(history), incomplete: false };
    await persistConversation(talkId);
    let result;
    try {
      result = await workflowsUI.requestTool(
        request,
        signal,
        (progress, fraction, preview, time) => {
          generation.progress(progress, fraction, preview, time);
          scrollToBottom();
        },
        image => generation.image(image),
        // The click on Upscale or Interpoler is the confirmation: no second question. No model
        // runs here, so the result does not say that images of the output are attached.
        { confirmed: true, review: false, conversationId: talkId },
      );
      generation.finish(result);
    } catch (error) {
      // Stopped by the user: said once, by the line of the message (not again by the take, in the
      // browser's words).
      if (signal.aborted) generation.withdraw();
      else generation.fail(error.message);
      history.push({
        role: 'tool',
        tool_call_id: request.call.id,
        content: JSON.stringify({ status: 'error', message: signal.aborted ? 'Génération arrêtée.' : error.message }),
      });
      throw error;
    }
    history.push({ role: 'tool', tool_call_id: request.call.id, content: result.content });
    if (result.record || result.failed) state.status = await (await api('status')).json();
    // (0.6.464) Made, the card alone held after it: its take says so (madeHeld), not the engine's words here.
    view.note.textContent = result.denied ? 'Action annulée.' : result.failed && !madeHeld(result.error) ? result.error || '' : '';
  } catch (error) {
    view.note.textContent = signal.aborted ? 'Opération interrompue à votre demande.' : error.message;
    if (!signal.aborted) {
      view.note.classList.add('error');
      notice(error.message);
    }
  } finally {
    // Stopped: kept once the server has handed the card back (generationOver, 0.6.84); where its
    // conversation is then.
    await generationOver(talkId);
    const talk = holderOf(talkId);
    if (history.length > (talk.messages?.length ?? 0) + 1) {
      talk.messages = archiveMessages(history);
      talk.archiveSnapshot = { messages: [...talk.messages], incomplete: false };
      await persistConversation(talkId);
    }
    state.generating = false;
    // Its controller ends with it: kept, « Interrompre » aborted it again in place of cancelling
    // the next creation of the Studio.
    state.controller = null;
    endWork(work);
    state.studio?.invalidate?.();
    turnActions();
    updateControls();
  }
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
  // never keeps them (lib/history.mjs), and kept here they went to the model again at every message of the page.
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
    kept = state.archiveSnapshot,
    last = kept?.incomplete ? kept.messages?.at(-1) : null,
    waiting = Boolean(state.conversationId) && last?.role === 'user' && !last.internal && state.messages.at(-1)?.role !== 'user';
  if (waiting)
    thread.append(
      node('p', 'unsent-note' + (called ? ' is-called' : ''), 'Votre dernier message attend dans la zone de saisie : il n’est pas encore parti.'),
    );
  $('welcome').hidden = state.messages.length > 0 || waiting;
  return waiting;
}
/** That line out of the thread (the message sent at last); the thread. */
function dropUnsentNote() {
  const thread = $('messages');
  for (const line of [...(thread.children ?? [])].filter(child => child.classList?.contains?.('unsent-note'))) line.remove();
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
 * conversation, left, is set aside (`state.aside`) with its page alive, its messages and its draft;
 * opened again, it comes back as it was, and the miniature of the chat shows the work everywhere
 * else (work-miniature.mjs). What a work writes goes to its own conversation, on screen or set
 * aside, never to the one the user looks at.
 */
/** Who holds the fields of conversation `id` now (conversationId, projectId, messages, archiveSnapshot…). */
function holderOf(id) {
  if (id && state.aside?.conversationId === id) return state.aside;
  if (!id || state.conversationId === id) return state;
  // Neither (gone meanwhile): nothing of it is written.
  return { conversationId: id };
}
/** Where the messages of conversation `id` are: the page's, or those set aside with it. */
const messagesOf = id => (id && state.aside?.conversationId === id ? state.aside.nodes : $('messages'));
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
    named(state.aside?.conversationId === id ? state.aside.title : '') ||
    named((state.historyItems || []).find(item => item.id === id)?.title) ||
    (state.work?.conversationId === id ? state.work.title : '') ||
    (state.miniature?.work?.conversationId === id ? state.miniature.work.title : '') ||
    ''
  );
}
/**
 * Why nothing else can be made now, in the user's words, when a work goes on in another conversation
 * than the one shown (0.6.81): one creation at a time, and the chat model is taken; '' otherwise.
 * A generation the page does not follow (begun before a reload) is said too.
 */
function workHeld({ short = false } = {}) {
  const work = state.work,
    job = state.status?.toolJob;
  if (work && !shownHere(work.conversationId)) {
    // `short`: the line of the message box, whose name of the model would give way to a long one
    // (moodix.css, « The bar of the chat stays on one line »); the miniature names the conversation.
    // (Non-breaking spaces inside the guillemets: a line never begins with « » ».)
    const name = `« ${titleOf(work.conversationId) || 'Nouvelle conversation'} »`;
    if (state.studio?.proposing?.())
      return short ? 'Moodix attend votre accord ailleurs' : `Moodix attend votre accord dans ${name} : répondez-lui d’abord.`;
    // (0.6.466) Between two requests of the queue of the Studio too: no take on the server for a second.
    if ((job && !job.blocked) || (work.kind === 'studio' && state.studio?.queueHolds?.()))
      return short ? 'Génération en cours ailleurs' : `Génération en cours dans ${name} : attendez sa fin.`;
    return short ? 'Moodix répond ailleurs' : `Moodix répond dans ${name} : attendez la fin de sa réponse.`;
  }
  if (!work && job && !job.blocked && job.conversationId && !shownHere(job.conversationId)) {
    const name = titleOf(job.conversationId);
    return (name ? `Génération en cours dans « ${name} »` : 'Génération en cours') + (short ? '' : ' : attendez sa fin.');
  }
  return '';
}
/**
 * (0.6.474) Where the work workHeld says is, for the line of the message box to lead there (backToWork): the page's
 * own, else the generation of the server it does not follow (its Studio when the Studio makes it); null when none.
 */
function awayWork() {
  if (state.work && !shownHere(state.work.conversationId)) return state.work;
  const job = state.status?.toolJob;
  if (!job?.conversationId || shownHere(job.conversationId)) return null;
  return { conversationId: job.conversationId, studio: job.studio === true };
}
/**
 * A work begins in the conversation on screen (or in `conversationId`, the Studio's). `title`: the
 * name it will have, for a conversation that has none yet (its first message).
 */
function beginWork(kind, conversationId = state.conversationId, title = '') {
  const work = { kind, conversationId, title: titleOf(conversationId) || title };
  state.work = work;
  state.miniature?.begin(work);
  updateControls();
  return work;
}
/** It ends: the page is free for the next one; the miniature keeps its end while the user is away. */
function endWork(work) {
  if (!work || state.work !== work) return;
  state.work = null;
  state.miniature?.end();
  updateControls();
  // Written by another tab while this work went on (0.6.103): its conversation read again now, and any
  // other whose save was refused meanwhile.
  for (const id of [...(state.staleIds ?? [])]) {
    state.staleIds.delete(id);
    void readAgain(id);
  }
}
/**
 * The take of the Chat being made in the conversation of the work (0.6.96), as its card tells it
 * (generation-ui.mjs, onLive): its request, its step, its fraction, its picture so far, how long it has
 * been in the making as the server counts it (`time`, 0.6.93); `running` once the generator has it,
 * `ended` once over. The Studio of that conversation, its other view, shows it (studio.mjs, watch).
 * Not a creation of the Studio (its card `compact`): the Studio follows those itself.
 */
function chatTake(event) {
  const work = state.work;
  if (!work || event.compact) return;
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
  if (state.aside?.conversationId === id && untitled(state.aside.title)) {
    state.aside.title = title;
    state.miniature?.rename(title);
  }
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
  if (!force && (!state.work || state.work.conversationId !== state.conversationId)) return false;
  // One at a time: one set aside before (its work over) leaves the page, saved as it was; what was
  // being written in it comes back when it is opened again (0.6.88: it went with it).
  if (state.aside) keepDraft({ id: state.aside.conversationId, projectId: state.aside.projectId, ...state.aside.draft });
  dropAside();
  const nodes = document.createDocumentFragment();
  nodes.append(...$('messages').childNodes);
  state.aside = {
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
  };
  return true;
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
/**
 * Whether the conversation set aside may leave the page (0.6.87): another is set aside in its place,
 * or the miniature that leads back to it is closed. Without the history it cannot be opened again:
 * asked first, as « Recommencer » asks; it left without a word before.
 */
function asideMayGo() {
  const aside = state.aside;
  if (!aside || state.saveHistory || !aside.messages?.length) return true;
  return confirm(
    `« ${titleOf(aside.conversationId) || UNTITLED} » n’est pas enregistrée (historique désactivé) : elle sera effacée de la page. Continuer ?`,
  );
}
/**
 * A work begins in the conversation shown while the one set aside, without the history, waits there
 * (0.6.90): the miniature that led back to it goes to the new work, and nothing else leads to it.
 * Asked first, as when another is set aside in its place; it leaves the page once the user says so.
 */
function mayBeginBeside() {
  if (!asideAtStake()) return true;
  const aside = state.aside;
  if (!asideMayGo()) return false;
  dropAside();
  // Nor the miniature that led to it (its click read a conversation the history does not keep).
  if (state.miniature?.work?.conversationId === aside.conversationId) state.miniature.forget();
  return true;
}
/** Whether a work begun in the conversation shown would leave the one set aside out of reach (0.6.90). */
function asideAtStake() {
  const aside = state.aside;
  return Boolean(aside) && aside.conversationId !== state.conversationId && !state.saveHistory && aside.messages?.length > 0;
}
/** The conversation set aside leaves the page (another set aside, deleted, the history cleared). */
function dropAside() {
  if (!state.aside) return;
  generationUI.drop?.(state.aside.nodes);
  state.aside = null;
}
/** Back to the conversation set aside: its page, its messages and its draft, as they were left. */
function takeBackAside(kept = state.aside) {
  if (state.aside === kept) state.aside = null;
  // The cards of the page left go (those of a conversation set aside meanwhile stay with it); those
  // set aside come back with their page.
  generationUI.drop?.($('messages'));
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
 * words: « Il appuierait une seule fois au lieu de 2 »). What holds a message besides (a reply under way, a work in
 * another conversation, the history being read) still holds it: the words are written, nothing leaves.
 */
function sendAfterDictation() {
  const pressedIn = state.conversationId ?? '';
  state.dictation.sendAfter(
    'chat',
    state.sendHeld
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
  // (0.6.558, relecture B2) The answer to a question of the Studio (answerQuestion): its words alone, not the box's.
  const answer = typeof event.answer === 'string' ? event.answer.trim() : null,
    origin = state.conversationId;
  // Its proposal gone, an answer that could not leave: back in the box of the Chat, or said, never lost in silence.
  const unsent = () => {
    if (answer === null) return;
    if (shownHere(origin) && !$('prompt').value.trim()) {
      $('prompt').value = answer;
      updateControls();
    } else notice('Votre réponse n’est pas partie : « ' + answer + ' ».');
  };
  // (0.6.514) The arrow pressed while the dictation listens or writes in the box: it ends, and the message leaves
  // after it. Sent from elsewhere (« Reprendre la demande »): nothing, as before, while its words are to come.
  if (answer === null && state.dictation?.busy('chat'))
    return event.submitter === $('send') ? sendAfterDictation() : undefined;
  // One work at a time (0.6.81): written in another conversation, the message waits for its end.
  if (state.work && !shownHere(state.work.conversationId)) return notice(workHeld());
  if (answer === null ? $('send').disabled : state.sendHeld) {
    // (0.6.466, B3) Written while a creation is made here (a take, the queue of the Studio): the message waits, and
    // Entrée says why. It said nothing.
    const written = answer || $('prompt').value.trim() || state.images.length || state.videos.length,
      making = (state.status?.toolJob && !state.status.toolJob.blocked) || state.studio?.queueHolds?.();
    if (written && making) notice(state.studio?.queueReason?.() || 'Le chat attend la fin de la génération en cours.');
    return;
  }
  if (state.generating) {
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
    await state.turnEnded;
    if (state.generating) return unsent();
    // Another conversation opened while that turn ended, or the box emptied (0.6.332): what the box holds now
    // is not this message (the draft of the other one left in it). Its own waits in the draft of its conversation.
    const empty = !$('prompt').value.trim() && !state.images.length && !state.videos.length;
    if (!shownHere(written) || (answer === null && empty)) return unsent();
  }
  // A remote model chosen (remote-llm-ui.mjs) needs neither engine nor file.
  // (0.6.774) What is missing said where it is set (model-ready.mjs): the LLM in Moodix AI, its engine in Application.
  if (!state.status?.remote && (!state.config.enginePath || !state.config.modelPath)) {
    const missing = beforeSending(state.config, state.status);
    unsent();
    notice(missing.said);
    openSettings();
    return settingsTabs.select(missing.tab);
  }
  state.preparing = true;
  updateControls();
  try {
    if (!(await assetsUI.flush())) {
      unsent();
      notice('La description de ressource n’a pas été enregistrée. Réessayez avant l’envoi.');
      return;
    }
  } finally {
    state.preparing = false;
    updateControls();
  }
  // Without the history, the conversation set aside would be reached no more (0.6.90): asked before
  // anything of the message is kept or shown, so that a « non » leaves nothing (its images copied, the
  // identifier of a conversation not begun, under which its draft was kept then).
  if (!mayBeginBeside()) return unsent();
  // (0.6.595) The shortcuts under the box went, and the label they put at its start with them.
  const text = answer ?? $('prompt').value.trim();
  state.conversationId ||= crypto.randomUUID();
  // The conversation of this turn: the user may open another page meanwhile (0.6.81); what the turn
  // writes goes to it, on screen or set aside (`talk()`), never to the one shown.
  const talkId = state.conversationId,
    talk = () => holderOf(talkId);
  let images;
  state.preparing = true;
  updateControls();
  try {
    images = await storeAttachments(answer !== null ? [] : state.images, state.conversationId);
  } catch (error) {
    notice(`Image jointe non enregistrée : ${error.message}`);
    return;
  } finally {
    state.preparing = false;
    updateControls();
  }
  const videos = answer !== null ? [] : state.videos;
  const content = userContent(withVideos(text, videos), images);
  // (The line of a message that waited in the box goes: this one leaves, 0.6.103. Not for an answer: it stays.)
  if (answer === null) dropUnsentNote();
  const history = [...state.messages, { role: 'user', content }],
    userView = userMessage(text, images, videos);
  state.conversationInstructions ??= state.messages.length ? '' : state.globalInstructions || '';
  const turnId = crypto.randomUUID();
  // The take on the Studio's screen as the user writes, when the Studio is the view: a model told
  // it (server.mjs, a capable one) reads « celle-ci » as that take. The same at every request of the turn.
  // (0.6.602) What the user looked at last (a take clicked in the Prises, on the bobine, in the Archives), else the
  // take on the screen of the Studio. (0.6.811) Only while it is on the screen: once it no longer is (its picture
  // under a grey veil beside the dictation), it is said apart (`lookedBefore`) and the screen is the Studio's.
  const studioScreen = state.view === 'studio' ? (state.studio?.screenTake?.() ?? null) : null,
    { screen, before: lookedBefore } = state.corner?.sent(studioScreen) ?? { screen: studioScreen, before: null },
    // Asked from the Studio: its creations are made with the LoRAs the Studio shows, the whole turn,
    // wherever the user goes meanwhile.
    fromStudio = state.view === 'studio';
  talk().archiveSnapshot = { messages: [...archiveMessages(history)], incomplete: true };
  let view = assistantMessage(),
    output = '',
    reasoning = '',
    finishReason = '',
    complete = false,
    lastRender = 0,
    lastArchive = 0,
    usedTool = false,
    // After an output the assistant has not seen, it may only chain another tool: any text is withheld.
    silent = false,
    // The proposal of a video whose words Moodix is writing, its card to come under them.
    planFor = null;
  state.generating = true;
  // A conversation begun with this message is named after it in the miniature, as it will be.
  const work = beginWork('turn', talkId, state.messages.length ? '' : conversationTitle(text).slice(0, 120));
  let endTurn;
  state.turnEnded = new Promise(resolve => {
    endTurn = resolve;
  });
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
  state.waitingForModel = true;
  state.controller = new AbortController();
  state.stickToBottom = true;
  const signal = state.controller.signal;
  contextMeter.pause();
  resizePrompt();
  notice('');
  scrollToBottom();
  state.onChatSent?.();
  // What a message keeps of the reflection of Moodix: its text, and how long it took once known.
  const thoughtOf = (view, reasoning) =>
    reasoning
      ? { reasoning_content: reasoning, ...(view?.thought?.seconds?.() ? { reasoning_seconds: view.thought.seconds() } : {}) }
      : {};
  function snapshot() {
    return {
      messages: [
        ...archiveMessages(history),
        ...(output || reasoning ? [{ role: 'assistant', content: output, ...thoughtOf(view, reasoning) }] : []),
      ],
      incomplete: true,
    };
  }
  function render() {
    if (silent) return;
    // « Réflexion en cours… »: the mark of Moodix AI thinks with it, until the answer is written.
    markThinking(view, Boolean(view.waiting) && !output);
    if (view.thought) view.thought.show(reasoning, Boolean(output));
    else {
      view.reasoning.hidden = !reasoning;
      view.thoughts.textContent = reasoning;
    }
    if (output) renderText(view.body, output);
    else view.body.replaceChildren();
    // The takes it names, small under its words, as soon as it names them (those of its project:
    // not while another conversation is shown, 0.6.81).
    if (shownHere(talkId)) citedTakes.show(view, output);
    scrollToBottom();
    lastRender = performance.now();
    talk().archiveSnapshot = snapshot();
    if ((output || reasoning) && performance.now() - lastArchive > 2000 && !state.savingHistory) {
      lastArchive = performance.now();
      persistConversation(talkId);
    }
  }
  /**
   * The chat model back on the card after a creation (0.6.99): at once when it is ready, else waited
   * for under its step, « Le modèle se charge » beside « MOODIX », as long as the server gives it to come
   * back (5 minutes, lib/tool-runtime.mjs). False when it is not back by then. A stop of the user stops it.
   */
  async function backAfterCreation() {
    if (state.status?.state === 'ready') return true;
    const waiting = modelLoading(view, 'Vos prises sont prêtes. Moodix AI revient sur la carte graphique pour vous répondre.'),
      limit = new AbortController(),
      stop = () => limit.abort(signal.reason);
    signal.addEventListener('abort', stop, { once: true });
    const clock = setTimeout(() => limit.abort(), 5 * 60 * 1000);
    try {
      await waitForModel(api, limit.signal, status => {
        state.status = status;
        if (status.state !== 'ready') waiting.show();
        updateControls();
      });
      // (Another tab may have taken the conversation up meanwhile, 0.6.103: marked, the turn ends below.)
      await takenElsewhere(talkId);
      return true;
    } catch (error) {
      if (signal.aborted) throw error;
      return false;
    } finally {
      clearTimeout(clock);
      signal.removeEventListener('abort', stop);
      waiting.stop();
    }
  }
  /**
   * The turn over after its creation, without the words of Moodix (0.6.99): its takes stay as they are,
   * one line says when it answers, and no « Régénérer » under it (it would only make them again).
   */
  function quietEnd() {
    complete = true;
    view.silent = true;
    view.body.replaceChildren(node('div', 'message-step', 'Moodix répondra à votre prochain message.'));
    if (view.article?.dataset) view.article.dataset.regenerate = 'no';
    turnTime(view, started);
  }
  /** The turn over on its creation, without a word of Moodix: it did not see it, or said nothing of it. */
  function silentEnd() {
    output = '';
    reasoning = '';
    view.silent = true;
    view.body.replaceChildren();
    view.reasoning.hidden = true;
    view.thought?.hide();
    complete = true;
    turnTime(view, started);
  }
  const started = performance.now(),
    loading = modelLoading(view);
  try {
    // Moodix waits: its Éclipse breathes; the model loading, its line says so (etats-maquette.md, 51).
    view.body.replaceChildren();
    markThinking(view, true);
    // (Rust server) The turn led by the server, shown here as it comes (tours.mjs); the end below as always.
    if (state.tours) {
      await tourParLeServeur({
        api,
        fil: state.fil,
        ui: toursUI,
        signal,
        talkId,
        view,
        history,
        content,
        projectId: talk().projectId,
        screen,
        lookedBefore,
        fromStudio,
        thinking: state.thinking,
        instructions: state.conversationInstructions,
        revision: state.revisions?.get(talkId),
        // The verbs its Studio takes now: a proposal of this turn is set there (setInStudio).
        studio: CREATION_VERBS.filter(verb => state.studio?.accepts?.(verb)),
        started,
        loading,
        poser: changed => {
          if ('output' in changed) ({ output, reasoning, complete, usedTool, view } = changed);
          if ('waitingForModel' in changed) state.waitingForModel = changed.waitingForModel;
        },
      });
      return;
    }
    if (!(await persistConversation(talkId)))
      throw Error(
        // (Refused because another tab wrote it since: it is read again once this turn is over, 0.6.103.)
        state.staleIds?.has(talkId)
          ? 'Cette conversation a changé dans un autre onglet : votre message n’est pas parti.'
          : 'Impossible de sauvegarder ce message. Vérifiez le dossier history ou désactivez l’historique.',
      );
    let waited = false;
    await waitForModel(api, signal, status => {
      state.status = status;
      if (status.state !== 'ready') {
        waited = true;
        loading.show();
      }
      updateControls();
    });
    loading.stop();
    // Waited for (0.6.103): another tab may have taken the conversation up meanwhile (Moodix opened again
    // during a long loading). The message is not sent by itself then: back in the box, the conversation
    // read again once this turn is over (endWork).
    const taken = waited && (await takenElsewhere(talkId));
    if (taken)
      throw Error(
        taken === 'job'
          ? 'Un autre onglet crée dans cette conversation : votre message n’est pas parti.'
          : 'Cette conversation a changé dans un autre onglet : votre message n’est pas parti.',
      );
    state.waitingForModel = false;
    updateControls();
    let allowTools = true,
      iterations = 0,
      invalidCalls = 0,
      resourceReads = 0,
      briefing = false,
      // (0.6.943) What was made in this turn that the user has Moodix AI look at: { record, images, callId }. Shown to
      // it together once it asks for nothing more (`looking`), without a tool. Shown one by one with its tools at hand,
      // and told to adapt its prompt « si une correction est utile », an image led to another.
      toLook = [],
      looking = false,
      // The creations its next words are the analysis of, kept with each (saveReview).
      reviewed = [],
      // A creation was made in this turn: the chat model comes back from the card before its next words (0.6.99).
      afterCreation = false,
      // (0.6.557) A request asked again with its reflection cut (`reasked`, once a turn); the next one is
      // to be (`cutReflection`).
      reasked = false,
      cutReflection = false;
    while (true) {
      signal.throwIfAborted();
      let request = null,
        // A model that wants a tool it was not given (after a failure, a refusal, the limit, or
        // while generation is unavailable) writes its call as text: that markup is never shown.
        leaked = false;
      // The Éclipse of the answer breathes until its first words (logo.md, Respiration).
      view.body.replaceChildren();
      view.waiting = true;
      markThinking(view, true);
      // After a creation, the chat model comes back from the card (0.6.99): waited for as at the start of
      // a message (« Le modèle se charge… »), within the 5 minutes the server gives it. Asked at once, a
      // local model still loading answered « Le moteur n’est pas prêt » in red under the ten images of a
      // series, and « Régénérer » took them away. Not back: the turn ends there, quietly, its takes kept.
      if (afterCreation && !(await backAfterCreation())) {
        quietEnd();
        break;
      }
      // Written by another tab during this turn (0.6.103: a save of it refused, or the conversation taken
      // up there while the model came back): nothing more is asked of the model on this older copy.
      if (state.staleIds?.has(talkId)) {
        quietEnd();
        break;
      }
      // Attached images of a reopened conversation get their compressed copy from the original.
      await fillCopies(history, { api, conversationId: talkId, signal });
      // (0.6.557) Whether the local model reflects for this request, as chatRequest and the line below ask it.
      const quietNow = cutReflection,
        reflected =
          !(silent || briefing || quietNow) && !state.status?.remote && state.thinking !== false;
      cutReflection = false;
      let response;
      try {
        response = await api(
          'chat',
          {
            ...chatRequest(history, allowTools, resourceReads < 8, talk()),
            // Only deciding whether to chain another tool: thinking would cost seconds for nothing shown.
            // A plan put to the user before a video is a few lines: no thinking either.
            // (0.6.557) Nor the request asked again after a reflection stopped by the limit of the output.
            ...(silent || briefing || quietNow ? { thinking: false } : {}),
            ...(screen ? { screen } : {}),
            ...(lookedBefore ? { lookedBefore } : {}),
            // A creation asked from the Studio is made with the LoRAs the Studio shows; from the Chat, with those saved for its model.
            ...(fromStudio ? { inStudio: true } : {}),
            conversationId: talkId,
            turnId,
          },
          { signal },
        );
      } catch (error) {
        // Gone again between the two (0.6.99): the same quiet end, never an error under its takes.
        if (!afterCreation || error.status !== 503) throw error;
        quietEnd();
        break;
      }
      // References too little used for the model's list were removed from the disk: said.
      const removed = response.headers?.get?.('X-References-Removed');
      if (removed) {
        try {
          notice(removedNotice(JSON.parse(decodeURIComponent(removed))));
        } catch {
          // Unreadable: the list of references is refreshed all the same.
        }
        void assetsUI.refresh().catch(() => {});
      }
      await readSSE(response.body, chunk => {
        // The gauge of the message box is that of the conversation shown.
        if (shownHere(talkId)) contextMeter.observe(chunk);
        if (chunk.local_tool_request) request = chunk.local_tool_request;
        // The first or last image of a video, kept by the server as a reference of the project
        // (`stills`): the list of the references is read again, so that the page knows it.
        if (chunk.local_tool_request?.stills?.length) void assetsUI.refresh().catch(() => {});
        const choice = chunk.choices?.[0],
          delta = choice?.delta || {};
        if (!leaked) output += delta.content || '';
        if (!leaked) {
          // With tools on offer, only what is unmistakably a call (a reply may quote the tags). (0.6.596) Never one
          // shown in code, as an example: backticks not closed yet are code until the rest comes (callAt).
          const cut = callAt(output, allowTools ? CALL_WRITTEN : ANY_CALL_WRITTEN, { open: true });
          if (cut >= 0) {
            output = output.slice(0, cut).trimEnd();
            leaked = true;
          }
        }
        reasoning += delta.reasoning_content || '';
        if (choice?.finish_reason) finishReason = choice.finish_reason;
        if (performance.now() - lastRender > 55) render();
      });
      // (0.6.596) Written whole: backticks left open are text, as Markdown shows them; a call after them is cut.
      if (!leaked) {
        const cut = callAt(output, allowTools ? CALL_WRITTEN : ANY_CALL_WRITTEN);
        if (cut >= 0) {
          output = output.slice(0, cut).trimEnd();
          leaked = true;
        }
      }
      // The stream ended: the Éclipse rests (a tool, or the answer written).
      view.waiting = false;
      markThinking(view, false);
      // (While it writes its words over a card, nothing is said in their place: planWords has its own. Nor of what it
      // was shown, where no creation was asked.)
      if (leaked && !output && !planFor && !looking) {
        output = allowTools
          ? 'Je n’ai pas pu lancer cet outil : la génération est peut-être indisponible en ce moment (voir les réglages). Renvoyez votre demande pour que je réessaie.'
          : 'Je ne peux pas lancer d’autre génération dans ce message. Renvoyez votre demande pour que je réessaie.';
      }
      if (silent && !request) {
        if (!toLook.length) {
          silentEnd();
          break;
        }
        // (0.6.943) Nothing more to make: what it made is shown to it now, with no tool left. (The last four: more
        // copies are more than a local context holds, as those of a series.)
        const shown = toLook.splice(0).slice(-4);
        for (const { callId } of shown) {
          const told = history.find(message => message.role === 'tool' && message.tool_call_id === callId);
          if (told) told.content = shownResult(told.content);
        }
        history.push({
          role: 'user',
          internal: true,
          content: [
            { type: 'text', text: lookNote(shown.map(item => item.record)) },
            ...shown.flatMap(item => item.images).map(url => ({ type: 'image_url', image_url: { url } })),
          ],
        });
        reviewed = shown.map(item => item.record);
        looking = true;
        silent = false;
        allowTools = false;
        resourceReads = 8;
        output = reasoning = finishReason = '';
        talk().archiveSnapshot = { messages: [...archiveMessages(history)], incomplete: true };
        await persistConversation(talkId);
        continue;
      }
      silent = false;
      render();
      if (
        reviewed.length &&
        !['resource', 'output', 'outputs', 'invalid'].includes(request?.kind) &&
        output.trim() &&
        finishReason !== 'length'
      ) {
        try {
          for (const record of reviewed)
            await workflowsUI.saveReview(record, output, request ? 'correction_requested' : 'reviewed');
          // One analysis per take (0.6.337): the words after a call sent back (« retry ») wrote over it.
          reviewed = [];
        } catch (error) {
          notice(`Analyse de galerie non enregistrée : ${error.message}`);
        }
      }
      // Moodix has just said what the video it proposes will be: its words join the call they are
      // about (the note it was given for them leaves the conversation), and the card comes under them.
      let resumed = false;
      if (!request && planFor) {
        const held = planFor;
        planFor = null;
        ({ allowTools, resourceReads } = held);
        briefing = false;
        if (history.at(-1)?.role === 'tool' && history.at(-1).tool_call_id === held.request.call.id) history.pop();
        // After what it had written with its call, if anything (`lead`, still on the page above them).
        const words = [held.lead.trim(), planWords(output.slice(held.lead.length), setInStudio(held.request, talkId))].filter(Boolean).join('\n\n');
        if (words !== output) {
          output = words;
          render();
        }
        const calling = history.at(-1);
        calling.content = words;
        calling.planned = true;
        output = '';
        reasoning = '';
        request = held.request;
        // It came with its words: it waits for the user. Set in the Studio, the pointer rests on
        // « Générer » whatever the settings allow; a video starts by itself only when this very
        // proposal comes back after the user answered it in words (lib/video-brief.mjs).
        request.autoAllow = false;
        resumed = true;
        talk().archiveSnapshot = { messages: [...archiveMessages(history)], incomplete: true };
        await persistConversation(talkId);
      }
      // (0.6.557) The local model stopped by the limit of its output while it still reflected: not a word of an
      // answer, no call (1/12: a simple question, 282 s of reflection, then « Aucune réponse finale reçue. »). The
      // same request once more, its reflection cut (server.mjs, lib/llm-profiles.mjs for a model that reads another
      // word): its answer is the one shown and kept, never the reflection lost. Once a turn: its own limit reached
      // too, the turn ends as before.
      const onlyReflected = finishReason === 'length' && !output.trim() && Boolean(reasoning.trim());
      if (!request && reflected && !reasked && !leaked && onlyReflected) {
        reasked = cutReflection = true;
        output = reasoning = finishReason = '';
        view.reasoning.hidden = true;
        view.thought?.hide();
        view.note.textContent = 'Réflexion trop longue : Moodix AI répond sans réfléchir…';
        talk().archiveSnapshot = snapshot();
        continue;
      }
      if (!request) {
        if (looking && !output.trim()) {
          silentEnd();
          break;
        }
        complete = true;
        if (finishReason === 'length') view.note.textContent = 'Limite de sortie atteinte.';
        else {
          turnTime(view, started);
          // (0.6.557) Answered without its reflection, which went past the limit: said beside its time.
          if (reasked) view.note.textContent = 'Répondu sans réflexion · ' + view.note.textContent;
        }
        break;
      }
      // (0.6.558, relecture A9) Asked again, it ended by a call: the note of its reflection cut is no longer true.
      if (reasked && view.note.textContent.startsWith('Réflexion trop longue')) view.note.textContent = '';
      await historyWrite;
      // Nor a creation (0.6.103): a save of this answer was refused, another tab having written the
      // conversation meanwhile. Its words stay; the conversation is read again once the turn is over.
      if (state.staleIds?.has(talkId)) {
        if (request.requestId) void api('tools/cancel', { requestId: request.requestId }).catch(() => {});
        break;
      }
      usedTool = true;
      if (!resumed) {
        // It thought and called a tool without a word: its reflection is over all the same.
        view.thought?.end();
        history.push({
          role: 'assistant',
          content: output,
          ...thoughtOf(view, reasoning),
          tool_calls: [request.call],
        });
        if (!output) view.body.replaceChildren();
        output = '';
        reasoning = '';
      }
      // A video the user has not had under their eyes yet (lib/video-brief.mjs): Moodix says in a few
      // sentences what the clip will be, then the proposal is put to them, and waits. In the Chat
      // (16/11) its card comes under those words; in the Studio (17/11) the pointer sets it and rests
      // on « Générer »: the plan used to come alone there, and the user had to write « go » to it.
      if (!resumed && request.brief && request.requestId && !request.missing) {
        const note = setInStudio(request, talkId) ? request.studioBrief : request.cardBrief;
        if (note) {
          history.push({
            role: 'tool',
            tool_call_id: request.call.id,
            content: JSON.stringify({ status: 'waiting_for_user', message: note }),
          });
          // Its words go on in the same place, over where the card will come (after what it wrote
          // with its call, if anything).
          const lead = String(history.at(-2)?.content || '').trim() ? history.at(-2).content.trimEnd() + '\n\n' : '';
          planFor = { request, allowTools, resourceReads, lead };
          allowTools = false;
          resourceReads = 8;
          briefing = true;
          output = lead;
          finishReason = '';
          continue;
        }
      }
      if (request.kind === 'retry') {
        // Sent back before any generation with what to improve: the model makes its call again.
        history.push({
          role: 'tool',
          tool_call_id: request.call.id,
          content: JSON.stringify({ status: 'nothing_generated', message: request.message }),
        });
        talk().archiveSnapshot = { messages: [...archiveMessages(history)], incomplete: true };
        await persistConversation(talkId);
        finishReason = '';
        continue;
      }
      if (request.kind === 'invalid') {
        // Refused before any read or generation: the model learns why and may correct its call;
        // after a second refusal it must answer without tools, so a turn can never loop.
        invalidCalls++;
        history.push({
          role: 'tool',
          tool_call_id: request.call.id,
          content: JSON.stringify({
            status: 'error',
            message: request.message,
            note: 'Appel refusé avant toute génération. Corrige les arguments sans inventer d’identifiant, ou réponds sans outil.',
          }),
        });
        if (invalidCalls >= 2) {
          allowTools = false;
          resourceReads = 8;
        }
        // (0.6.460) In the user's words (transcript.mjs, refusedLine): the refusal is the model's to read.
        view.note.textContent = refusedLine(request.message);
        talk().archiveSnapshot = { messages: [...archiveMessages(history)], incomplete: true };
        await persistConversation(talkId);
        view = assistantMessage(view);
        finishReason = '';
        continue;
      }
      if (request.kind === 'remarks' || request.kind === 'choice') {
        // (0.6.603, l'atelier, étape 3) Remarks about several takes, or a doubt between two: a block « Compris » in the
        // conversation (compris.mjs), whose answer is the result of the call; then Moodix AI goes on.
        iterations++;
        view.generation = true;
        const said = await state.corner.askTakes({ view, request, signal });
        history.push({ role: 'tool', tool_call_id: request.call.id, content: JSON.stringify(said) });
        talk().archiveSnapshot = { messages: [...archiveMessages(history)], incomplete: true };
        await persistConversation(talkId);
        view = assistantMessage(view);
        finishReason = '';
        continue;
      }
      if (request.kind === 'mark') {
        // (0.6.944) A mark the user asked for: set as on a tile, shown at once wherever the take is (take-tile.mjs).
        iterations++;
        view.generation = true;
        const kept = [];
        for (const { take, id, index, conversationId, ...marks } of request.takes)
          if (await keepMark(api, { id, conversationId, outputs: { [index]: marks } }, index, request.change, notice))
            kept.push(take);
        const result = {
          role: 'tool',
          tool_call_id: request.call.id,
          content: JSON.stringify(
            kept.length
              ? {
                  status: 'marked',
                  takes: kept,
                  mark: request.mark,
                  ...(request.remove ? { removed: true } : {}),
                  message: 'C’est fait : dis-le à l’utilisateur en une phrase.',
                }
              : { status: 'error', message: 'L’avis n’a pas pu être gardé.' },
          ),
        };
        history.push(result);
        view.note.textContent = callNote(request.call, result);
        talk().archiveSnapshot = { messages: [...archiveMessages(history)], incomplete: true };
        await persistConversation(talkId);
        view = assistantMessage(view);
        finishReason = '';
        continue;
      }
      if (request.kind === 'film') {
        // (0.6.510) A film longer than one clip: nothing is made here. Its card proposes to put it together in the
        // Bobine and waits without holding the turn, which ends there; what the conversation keeps of it draws the
        // same card again (showFilm). Its words: the model's, else a sentence of the application.
        iterations++;
        view.generation = true;
        const calling = history.at(-1);
        // (0.6.511) Nor its words for the clip it had asked in place of a film (`own`: handed over by the application).
        if (request.own || !spokenText(typeof calling.content === 'string' ? calling.content : '').trim()) {
          calling.content = request.own ? FILM_SAID : REEL_SAID;
          renderText(view.body, calling.content);
        }
        const kept = {
          role: 'tool',
          tool_call_id: request.call.id,
          content: JSON.stringify(filmProposed(request.request)),
        };
        history.push(kept);
        // (0.6.710, Léo le 05/12) Asked in the small window of the Studio: laid on the bobine open, by the passage of
        // the field the fil had until 0.6.643, in a block « Compris » (filmHere). The Chat keeps its new bobine,
        // (0.6.945) unless the user speaks of theirs (« la suite de ma bobine »): laid on it, the Studio brought there.
        if (state.corner?.film && ((fromStudio && state.view === 'studio') || (request.here && (await toBobine(talkId))))) {
          try {
            state.corner.film({ view, request: request.request, kept, talkId });
          } catch (error) {
            notice(error.message);
          }
          scrollToBottom();
          complete = true;
          break;
        }
        // (0.6.553, the mock-up of 1/12, f1) No card: laid at once in a new bobine, the Bobine brought on screen when
        // nothing is taken from the user (mayLead), its takes lit; « Créer » waits.
        // Not laid (a creation in another project): its receipt « Film · non posé » offers it again.
        try {
          await sendFilm(kept, talkId, { show: mayLead(talkId) });
        } catch (error) {
          notice(error.message);
        }
        showFilm(view, kept, talkId);
        scrollToBottom();
        complete = true;
        break;
      }
      if (request.kind === 'character') {
        // A character to put in a video with no image of them: the application makes the image
        // (the pointer, in the Studio), the user keeps it or has another made, then the
        // replacement runs with it. The chat model leaves the card to the image as for any
        // creation, and comes back once it is kept to write the prompt of the video from it.
        iterations++;
        let outcome;
        try {
          outcome = await replaceWithCharacter(request, { view, signal, talkId, words: saidFor(history, request.call) });
        } catch (error) {
          // Stopped, or failed before its end: its call keeps a result, as any other creation.
          history.push({
            role: 'tool',
            tool_call_id: request.call.id,
            content: JSON.stringify(
              signal.aborted
                ? {
                    status: 'cancelled',
                    message:
                      'L’utilisateur a arrêté ce remplacement avant la fin : rien n’a été produit. S’il demande de recommencer, refais le même appel d’outil.',
                  }
                : { status: 'error', message: error.message },
            ),
          });
          throw error;
        }
        history.push({ role: 'tool', tool_call_id: request.call.id, content: outcome.content });
        if (outcome.record) state.status = await (await api('status')).json();
        complete = true;
        break;
      }
      if (request.kind === 'output') {
        resourceReads++;
        // Its images are already in this turn: reading it again would only loop.
        if (history.some(message => message.outputId === request.runId + '/' + request.outputIndex)) {
          history.push({
            role: 'tool',
            tool_call_id: request.call.id,
            content: JSON.stringify({
              status: 'already_loaded',
              run_id: request.runId,
              output_index: request.outputIndex,
              note: 'Les images de cette sortie sont déjà jointes à ce tour. Réponds à l’utilisateur à partir d’elles, sans la relire.',
            }),
          });
          resourceReads = 8;
          talk().archiveSnapshot = { messages: [...archiveMessages(history)], incomplete: true };
          await persistConversation(talkId);
          view = assistantMessage(view);
          finishReason = '';
          continue;
        }
        view.note.textContent = 'Consultation de la sortie…';
        // (0.6.944) Its conversation, when it is another one of the project (« mes favoris », « la prise 12 »).
        const conversationId = request.conversationId ?? talkId;
        try {
          const read = async () =>
            (
              await api(
                'gallery/read',
                { conversationId, runId: request.runId, outputIndex: request.outputIndex },
                { signal },
              )
            ).json();
          let result = await read();
          // Its copy dates from an earlier session: make it again from the original file.
          if (!result.images.length && result.metadata.status === 'unavailable') {
            view.note.textContent = 'Préparation d’une copie compressée de la sortie…';
            try {
              await remakeOutputCopy({
                api,
                conversationId,
                runId: request.runId,
                index: request.outputIndex ?? 0,
                signal,
              });
              result = await read();
            } catch (error) {
              if (signal.aborted) throw error;
            }
          }
          history.push({ role: 'tool', tool_call_id: request.call.id, content: JSON.stringify(result.metadata) });
          if (result.images.length) {
            reviewed = [{ id: request.runId, conversationId }];
            const outputId = request.runId + '/' + request.outputIndex;
            if (!history.some(message => message.outputId === outputId))
              history.push({
                role: 'user',
                internal: true,
                outputId,
                content: [
                  {
                    type: 'text',
                    text:
                      'Copie compressée de la sortie ' +
                      outputId +
                      '. ' +
                      result.metadata.note +
                      ' Pixels temporaires pour ce tour uniquement.',
                  },
                  ...result.images.map(url => ({ type: 'image_url', image_url: { url } })),
                ],
              });
          }
          view.note.textContent = result.images.length ? 'Sortie consultée.' : 'Copie visuelle indisponible.';
        } catch (error) {
          history.push({
            role: 'tool',
            tool_call_id: request.call.id,
            content: JSON.stringify({ status: 'error', message: error.message }),
          });
          resourceReads = 8;
          if (signal.aborted) throw error;
          view.note.textContent = error.message;
        }
        talk().archiveSnapshot = { messages: [...archiveMessages(history)], incomplete: true };
        await persistConversation(talkId);
        view = assistantMessage(view);
        finishReason = '';
        continue;
      }
      if (request.kind === 'outputs') {
        // (0.6.112) Several takes looked at in one call: what each is, and one picture of them all
        // (contact-sheet.mjs), where each used to take a request and a picture of its own.
        resourceReads++;
        const numbers = request.takes.map(item => item.take),
          outputId = 'takes/' + numbers.join(',');
        if (history.some(message => message.outputId === outputId)) {
          history.push({
            role: 'tool',
            tool_call_id: request.call.id,
            content: JSON.stringify({
              status: 'already_loaded',
              takes: numbers,
              note: 'L’image de ces prises est déjà jointe à ce tour. Réponds à l’utilisateur à partir d’elle, sans les relire.',
            }),
          });
          resourceReads = 8;
          talk().archiveSnapshot = { messages: [...archiveMessages(history)], incomplete: true };
          await persistConversation(talkId);
          view = assistantMessage(view);
          finishReason = '';
          continue;
        }
        view.note.textContent = 'Consultation des prises…';
        try {
          const read = async item =>
            (
              await api(
                'gallery/read',
                { conversationId: item.conversationId ?? talkId, runId: item.runId, outputIndex: item.outputIndex },
                { signal },
              )
            ).json();
          const looked = [];
          for (const item of request.takes) {
            let result;
            try {
              result = await read(item);
            } catch (error) {
              if (signal.aborted) throw error;
              // (0.6.871) One erased for good meanwhile: said for it alone, the others read.
              looked.push({ item, result: { metadata: { status: 'error', message: error.message }, images: [] } });
              continue;
            }
            // Its copy dates from an earlier session: made again from the original file.
            if (!result.images.length && result.metadata.status === 'unavailable')
              try {
                await remakeOutputCopy({
                  api,
                  conversationId: item.conversationId ?? talkId,
                  runId: item.runId,
                  index: item.outputIndex ?? 0,
                  signal,
                });
                result = await read(item);
              } catch (error) {
                if (signal.aborted) throw error;
              }
            looked.push({ item, result });
          }
          const seen = looked.filter(({ result }) => result.images.length);
          let sheet = '';
          if (seen.length)
            try {
              sheet = await contactSheet(seen.map(({ item, result }) => ({ label: 'PRISE ' + item.take, url: result.images[0] })));
            } catch {
              // No sheet could be drawn: their pictures follow one by one, as a single take's does.
            }
          history.push({
            role: 'tool',
            tool_call_id: request.call.id,
            content: JSON.stringify({
              status: seen.length ? 'loaded' : 'unavailable',
              takes: looked.map(({ item, result }) => {
                const { status, run_id, output_index, note, ...facts } = result.metadata;
                return { take: item.take, ...facts, ...(result.images.length ? {} : { picture: 'unavailable' }) };
              }),
              note: seen.length
                ? 'One picture follows: these takes side by side, each under its number (« PRISE n »). Compressed copies; a video is shown by its first sampled frame, without motion or audio. Do not infer what a take shows from its prompt alone.'
                : 'No picture of these takes is available: only their settings are known.',
            }),
          });
          if (seen.length)
            history.push({
              role: 'user',
              internal: true,
              outputId,
              content: [
                {
                  type: 'text',
                  text:
                    'Planche des prises ' +
                    seen.map(({ item }) => item.take).join(', ') +
                    ' : chaque image sous son numéro. Copies compressées, pixels temporaires pour ce tour uniquement.',
                },
                ...(sheet ? [sheet] : seen.map(({ result }) => result.images[0])).map(url => ({ type: 'image_url', image_url: { url } })),
              ],
            });
          view.note.textContent = seen.length
            ? 'Prises consultées · ' + numbers.map(number => 'PRISE ' + number).join(', ')
            : 'Copies visuelles indisponibles.';
        } catch (error) {
          history.push({
            role: 'tool',
            tool_call_id: request.call.id,
            content: JSON.stringify({ status: 'error', message: error.message }),
          });
          resourceReads = 8;
          if (signal.aborted) throw error;
          view.note.textContent = error.message;
        }
        talk().archiveSnapshot = { messages: [...archiveMessages(history)], incomplete: true };
        await persistConversation(talkId);
        view = assistantMessage(view);
        finishReason = '';
        continue;
      }
      if (request.kind === 'resource') {
        const ids = request.resourceIds || [request.resourceId];
        resourceReads += ids.length;
        view.body.replaceChildren(node('span', 'pending-message', 'Ressource · ' + request.workflowName));
        view.note.textContent = 'Consultation des références…';
        try {
          const response = await (
              await api('resources/read', request.resourceIds ? { ids } : { id: request.resourceId }, { signal })
            ).json(),
            selected = response.resources || [response];
          const metadata = selected.map(resource => ({
            id: resource.id,
            label: resource.label,
            name: resource.name,
            description: resource.description,
            type: resource.mime,
            width: resource.width,
            height: resource.height,
            duration: resource.duration,
            frameTimes: resource.frames.map(frame => frame.time),
          }));
          history.push({
            role: 'tool',
            tool_call_id: request.call.id,
            content: JSON.stringify({
              // Shown before a generation the model asked for: said first, so it is not taken for a result.
              ...(request.note ? { status: 'nothing_generated', message: request.note } : { status: 'loaded' }),
              resources: metadata,
              note: 'Pixels disponibles uniquement dans ce tour. Relire les ressources pour une comparaison visuelle ultérieure.',
            }),
          });
          for (const [index, resource] of selected.entries())
            if (!history.some(message => message.resourceId === resource.id))
              history.push({
                role: 'user',
                internal: true,
                resourceId: resource.id,
                content: [
                  {
                    type: 'text',
                    text:
                      'Référence visuelle ' +
                      JSON.stringify(metadata[index]) +
                      '. Les images suivantes appartiennent uniquement à cette référence. Copies temporaires pour ce tour ; pour une vidéo, images représentatives sans audio.',
                  },
                  ...resource.frames.map(frame => ({ type: 'image_url', image_url: { url: frame.url } })),
                ],
              });
          view.note.textContent =
            'Références consultées · ' + selected.map(resource => resource.label || resource.name).join(', ');
        } catch (error) {
          history.push({
            role: 'tool',
            tool_call_id: request.call.id,
            content: JSON.stringify({ status: 'error', message: error.message }),
          });
          resourceReads = 8;
          if (signal.aborted) throw error;
          view.note.textContent = error.message;
        }
        talk().archiveSnapshot = { messages: [...archiveMessages(history)], incomplete: true };
        await persistConversation(talkId);
        view = assistantMessage(view);
        finishReason = '';
        continue;
      }
      if (request.missing) {
        // Its workflow lacks a file (etats-maquette.md, 53): Moodix says it in a sentence, the card
        // offers the download, and the message goes again once the file is there. The turn ends here.
        view.generation = true;
        missingFile(view, request, history, talkId);
        history.push({
          role: 'tool',
          tool_call_id: request.call.id,
          content: JSON.stringify({
            status: 'missing_file',
            workflow: request.workflowName,
            message:
              'Il manque un fichier à ce workflow : l’application propose de le télécharger, puis renvoie la demande. N’écris rien de plus.',
          }),
        });
        complete = true;
        break;
      }
      iterations++;
      view.generation = true;
      // From the Studio (its agent's chat), a creation is set in the Studio: Moodix AI sets it there
      // and « Générer » is the user's answer, or it starts by itself as the settings allow.
      // (0.6.551) From the Chat too: set in the Studio of its conversation, its receipt in the message (a card of the
      // Studio); the page goes there only as mayLead allows.
      const viaStudio = setInStudio(request, talkId);
      const generation = generationUI.mount(view.generations, request, { compact: viaStudio });
      // (0.6.603, l'atelier, étape 3) What Moodix AI understood, in the small window, in place of its receipt.
      const compris = viaStudio
        ? (state.corner?.compris({ view, request, words: saidFor(history, request.call) }) ?? null)
        : null;
      // A video is commented by the model only when the user chose it in the settings: the
      // reload and the analysis take about a minute. An image too, by its own choice. Otherwise
      // the creation ends the turn; a sound always does. Never the images of a series: every copy
      // went to the model in one message (up to twenty: more than a local context holds), and what
      // it wrote was kept as the analysis of the last one alone. It looks at one when asked to.
      const review = state.generation?.reviewVideos === true,
        lookAtImage = !request.mediaType && state.generation?.reviewImages === true && !request.series,
        // (0.6.943) By the request: the record of an image has no `mediaType`, and no image was ever looked at.
        wanted = request.mediaType === 'video' ? review : lookAtImage;
      // Made from the Studio, the generator keeps its models for the next creation, and the chat
      // model comes back with the next message: unless it has a creation to look at (one that sees images).
      // (0.6.551) Asked in the Chat and set in the Studio: the chat model comes back after it, as in the Chat before.
      const kept = fromStudio && viaStudio && !(wanted && seesImages());
      let result,
        // The image in hand was made at once, the Studio of its conversation not on screen (0.6.88).
        away = false;
      // A creation run on its card: the same for each image of a series (image-series.mjs).
      const runOn = (proposal, card) =>
        workflowsUI.requestTool(
          proposal,
          signal,
          (progress, fraction, preview, time) => {
            // (With how long it has been in the making, as the server counts it: 0.6.93.)
            card.progress(progress, fraction, preview, time);
            compris?.progress(progress, fraction);
            // Made at once while the user was elsewhere, it is followed by its Studio once that is on
            // screen again, as after a reload (0.6.88), with the settings it is made with (0.6.96).
            if (viaStudio && away && shownHere(talkId) && state.view === 'studio' && state.studio.followAgain?.(proposal))
              away = false;
            if (viaStudio && !away) state.studio.follow(progress, fraction, preview, time);
            scrollToBottom();
          },
          image => card.image(image),
          {
            review,
            reviewImages: lookAtImage,
            // Its take is this conversation's, wherever the user is when it is made.
            conversationId: talkId,
            ...(viaStudio
              ? {
                  approve: async (proposal, abort) => {
                    // What goes by itself (an image of a series the user asked for, a creation allowed
                    // in the settings) while the Studio of its conversation is not on screen is made at
                    // once, as in the Chat (0.6.88). Waiting for the user to come back stopped the series
                    // as long as they were elsewhere, and its proposal expired after 15 minutes; set in
                    // the Studio, it took the page back there from the Pellicule at each image. Not a
                    // video whose prompt the pointer writes from the character (`scene`).
                    // (0.6.538) An image of a series too only as the server says (its first one waits when
                    // « lancer seules les images » is off).
                    // (0.6.551) Asked in the Chat of its conversation, it is set in the Studio, brought on screen
                    // (mayLead), and starts there; only elsewhere is it made at once, without the Studio.
                    const lead = (shownHere(talkId) && state.view === 'studio') || mayLead(talkId);
                    away = !lead && !proposal.scene && proposal.autoAllow === true;
                    if (away) {
                      // With the LoRAs of the user its Studio has for that conversation, as « Générer »
                      // adds them there (studio.mjs, edits): left out, the images made meanwhile had none,
                      // and the Studio, set from the last of them, emptied its list.
                      const verb = proposal.tool || proposal.call?.function?.name,
                        target = verb === 'create_image' ? 'image' : verb === 'create_video' ? 'video' : null,
                        styles = target ? state.studio?.stylesFor?.(talkId, target) : null;
                      if (styles && JSON.stringify(styles) !== JSON.stringify(proposal.styles ?? [])) {
                        const revised = await (
                          await api(
                            'tools/revise',
                            { requestId: proposal.requestId, approvalToken: proposal.approvalToken, edits: { styles } },
                            { signal: abort },
                          )
                        ).json();
                        Object.assign(proposal, revised);
                      }
                      // (0.6.538) Started by itself: the server decides (« auto »).
                      return 'auto';
                    }
                    // In the Studio of this conversation (0.6.87): the user may have opened another
                    // meanwhile (an image of a series asked from the Studio); the proposal waits for
                    // them there, as runForTurn's. Set in the Studio of the one shown, it took its
                    // drafts and put this conversation's take on its screen.
                    // (0.6.551) Its receipt in the Chat says what it waits for (« Attend « Générer » »).
                    // (0.6.558, relecture B4) With its question: « Attend votre réponse », the question shown.
                    card.waiting?.(proposal.autoAllow !== true, proposal.question || request.question || '');
                    await backHere(talkId, abort);
                    // With the words Moodix wrote for it, said at the top of the Studio (0.6.95).
                    // Not brought on screen when the user was elsewhere: it waits there for its receipt.
                    const said = saidFor(history, request.call),
                      answer = state.studio.propose(proposal, abort, { said, show: lead });
                    compris?.waiting(proposal);
                    updateControls();
                    try {
                      const decision = await answer;
                      if (decision === 'deny') compris?.finished({ denied: true });
                      else compris?.running();
                      return decision;
                    } finally {
                      card.waiting?.(false);
                      updateControls();
                    }
                  },
                  studio: kept,
                }
              : // (0.6.551) No Studio to set it in: an image at once, as in the Chat before; a video or a sound in
                // the window of confirmation (no card in the Chat any more).
                request.mediaType
                ? {}
                : { confirmed: true }),
          },
        );
      const settle = outcome => {
        // Made at once away from its Studio (0.6.88): put on its screen only when that is on screen;
        // otherwise read again when it is shown next, as a take of the Chat (it is another's screen).
        if (viaStudio && (!away || (shownHere(talkId) && state.view === 'studio'))) void state.studio.settled(outcome);
        // Made from the Chat: the Studio reads its takes again when it is shown next (its Sortie and
        // its screen did not know of the take until another conversation was opened).
        else if (outcome.record) state.studio?.invalidate?.();
      };
      // The result of the call in the conversation: one for its call at any time. A series keeps
      // what it has made so far after each image, which the next result takes the place of.
      const answer = given => {
        // (0.6.551) Set in the Studio from the Chat: kept so (studioResult), its receipt drawn again when read back.
        const content = withQuestion(viaStudio && !kept ? studioResult(given) : given, request.question);
        const last = history.at(-1);
        if (last?.role === 'tool' && last.tool_call_id === request.call.id) last.content = content;
        else history.push({ role: 'tool', tool_call_id: request.call.id, content });
      };
      // Its call is kept before its take is made (0.6.82): the page reloaded or closed meanwhile, the
      // conversation knows of it, and the page that shows it next finds its take (take-recovery.mjs).
      talk().archiveSnapshot = { messages: [...archiveMessages(history)], incomplete: true };
      await persistConversation(talkId);
      try {
        result = await runOn(request, generation);
        generation.finish(result);
        compris?.finished(result);
        settle(result);
        // Several images asked in one call: the others now, one after another, without the model.
        if (request.series && result.record && !result.denied && !result.failed)
          result = await runSeries(request, result, {
            api,
            signal,
            mount: proposal => generationUI.mount(view.generations, proposal, { compact: viaStudio }),
            run: runOn,
            settle,
            // Saved after each image: closed in the middle of a series, the application shows the
            // images made so far when the conversation is opened again (their `run_id`).
            keep: async made => {
              answer(made);
              talk().archiveSnapshot = { messages: [...archiveMessages(history)], incomplete: true };
              await persistConversation(talkId);
            },
          });
        // A series that goes no further than its first image (refused, failed): the server is told,
        // lets its prompts go, and the chat model its image may have left out is back before the
        // model is written to.
        else if (request.series) await api('tools/series', { series: request.series.id, end: true }).catch(() => {});
      } catch (error) {
        // (The same when its first image is stopped or breaks: runSeries says it for the next ones.)
        if (request.series && !error.series) void api('tools/series', { series: request.series.id, end: true }).catch(() => {});
        // (The same for its failure: one made away from its Studio leaves the Studio shown alone, 0.6.88.)
        if (viaStudio && (!away || (shownHere(talkId) && state.view === 'studio')))
          void state.studio.settled({ error: signal.aborted ? 'Génération arrêtée.' : error.message });
        // Stopped or broken after the first image of a series: its card said it, and the result of
        // the call says what was made (the first card stays as it is).
        if (error.series) {
          answer(error.series);
          throw error;
        }
        // Stopped by the user: the take goes and the message says it, once, in French (16/11: the
        // take repeated it in the browser's words); failed: the take veiled, to make again (52).
        if (signal.aborted) generation.withdraw();
        else generation.failed(error.message);
        compris?.failed(signal.aborted ? '' : error.message);
        history.push({
          role: 'tool',
          tool_call_id: request.call.id,
          content: JSON.stringify(
            signal.aborted
              ? {
                  status: 'cancelled',
                  message:
                    'L’utilisateur a arrêté cette génération avant la fin : rien n’a été produit. S’il demande de recommencer, refais le même appel d’outil.',
                }
              : { status: 'error', message: error.message },
          ),
        });
        throw error;
      }
      answer(result.content);
      if (result.record || result.failed) state.status = await (await api('status')).json();
      const look = wanted && Boolean(result.record) && !result.failed,
        // (0.6.943) Said here of a model that sees no image, where it was asked to say it in its own words.
        blind = look && !seesImages() ? 'Pas regardée : ce modèle de chat ne voit pas les images.' : '';
      if (kept && !result.denied) {
        // The creation is on the Studio's screen; the chat model stays unloaded until the next message.
        if (blind) view.note.textContent = blind;
        complete = true;
        break;
      }
      if (look && !blind && result.images.length)
        toLook.push({ record: result.record, images: result.images, callId: request.call.id });
      if (result.denied) {
        // Refused in the confirmation window: the turn ends there, without an analysis of the
        // refusal. The model keeps it in its context for what the user asks next.
        // (0.6.552) Its question, answered by the next message: said in the message, which said nothing else.
        if (request.question && !output.trim()) view.body.textContent = request.question;
        complete = true;
        break;
      }
      // (`late`: the last image of a series made, what followed it went wrong, 0.6.99.)
      if ((result.failed || result.late) && state.status.state !== 'ready') {
        // Nothing made and the model cannot come back now (the card held, 54): the take says what
        // failed; the turn ends there, without the same words again in red.
        if (!result.record) {
          complete = true;
          break;
        }
        // Made, and the chat model not back within its 5 minutes (0.6.99): the takes stay, nothing in red
        // under them (« L’image est disponible dans la galerie, mais le modèle n’a pas redémarré. »
        // before); Moodix answers the next message. (Kept by the end of the turn, below.)
        view = assistantMessage(view);
        quietEnd();
        break;
      }
      // A take that failed says why on itself (52): no second line under the message.
      // (0.6.464) (Made, the card alone held after it: the take says so, madeHeld.)
      // (0.6.493) An image of Moodix AI made at once, without a card: what its routing says under its message (an image
      // not sent, the one it starts from), as its tool promises the model the user is told (relecture, M2).
      const routed =
        result.record && !result.failed && !request.mediaType && (!viaStudio || away)
          ? (request.notes ?? []).join(' ')
          : '';
      view.note.textContent =
        result.failed && result.record && !madeHeld(result.error)
          ? result.error || 'Analyse indisponible.'
          : [routed, blind].filter(Boolean).join(' ');
      if (result.denied || result.failed || result.stopped || iterations >= (state.generation?.maxIterations || 10)) allowTools = false;
      // After a refusal or a failure the model explains it: it does not go on inspecting outputs.
      if (result.denied || result.failed) resourceReads = 8;
      // Not seen (yet, when the user has it looked at): its text would only repeat what the user sees.
      silent = Boolean(result.record && !result.failed);
      talk().archiveSnapshot = { messages: [...archiveMessages(history)], incomplete: true };
      await persistConversation(talkId);
      view = assistantMessage(view);
      finishReason = '';
      afterCreation = true;
    }
  } catch (error) {
    const canceled = signal.aborted,
      // Its first save refused, another tab having written the conversation since (0.6.103): the message
      // goes back to the box, the conversation is read again once the turn is over (endWork).
      stale = Boolean(state.staleIds?.has(talkId)),
      // The model did not come (51): the message stays in the thread, the line says why.
      unloaded = !canceled && !stale && state.waitingForModel && !(output || reasoning || usedTool);
    loading.stop();
    if (unloaded) {
      loading.fail(error.message || 'Le modèle n’a pas démarré.', () => void takeBack(true));
      talk().messages = archiveMessages(history);
      talk().archiveSnapshot = { messages: [...talk().messages], incomplete: false };
    } else if (output || reasoning || usedTool) {
      render();
      view.note.textContent = canceled ? 'Opération interrompue à votre demande.' : error.message;
      if (!canceled) view.note.classList.add('error');
    } else if (shownHere(talkId)) {
      userView.remove();
      view.article.remove();
      $('prompt').value = text + ($('prompt').value ? `\n\n${$('prompt').value}` : '');
      state.images = images;
      // The videos joined come back with it (the text kept their « #ref », not their chip).
      state.videos = videos;
      renderAttachments();
      // Kept on the disk as the last message of the conversation, said where its thread ends (0.6.103):
      // « Annuler le message en attente » on its first message brought the welcome back.
      unsentNote();
    } else {
      // Its conversation set aside meanwhile (0.6.81): the draft goes back there, not in the one shown.
      userView.remove();
      view.article.remove();
      const draft = talk().draft;
      if (draft) Object.assign(draft, { text: text + (draft.text ? `\n\n${draft.text}` : ''), images, videos });
    }
    if (!canceled && !unloaded) notice(error.message || 'La connexion a été interrompue.');
  } finally {
    // Stopped or failed while Moodix wrote its words over a card: the card never came. What it had
    // written stays on its call (once, and on the page); the note for those words (« a card shows
    // this proposal ») leaves for the result of a proposal that was never shown, and the proposal
    // the server kept for the card is let go.
    let unshown = false;
    if (planFor) {
      const { request } = planFor;
      planFor = null;
      if (history.at(-1)?.role === 'tool' && history.at(-1).tool_call_id === request.call.id) history.pop();
      if (history.at(-1)?.tool_calls) history.at(-1).content = output.trim();
      history.push({
        role: 'tool',
        tool_call_id: request.call.id,
        content: JSON.stringify({
          status: 'cancelled',
          message:
            'La réponse a été interrompue avant que cette proposition soit montrée à l’utilisateur : rien n’a été produit. S’il la redemande, refais le même appel d’outil.',
        }),
      });
      void api('tools/cancel', { requestId: request.requestId }).catch(() => {});
      unshown = Boolean(output.trim());
      output = '';
      reasoning = '';
    }
    // (0.6.290) The model answered with nothing at all (no word, no thought, no tool): an answer all the same,
    // an empty one. Left out, the user's message was in no list: the next message erased it from the
    // conversation and from the disk, « Régénérer » under the empty bubble sent the message before it and
    // erased this one everywhere, and the conversation opened again put it back in the message box.
    const nothing = complete && !output && !reasoning && !usedTool;
    // (Rust server) Kept by the server as it went: its copy is the conversation's now.
    if (state.tours) await keptByServer(talkId, { output, reasoning, usedTool, nothing, complete, view, text, images, videos });
    else if (output || reasoning || usedTool || nothing) {
      if (output || reasoning || nothing) {
        render();
        if (!output) view.body.replaceChildren(node('div', 'text-block', 'Aucune réponse finale reçue.'));
        view.thought?.end();
        history.push({ role: 'assistant', content: output, ...thoughtOf(view, reasoning) });
      } else if (usedTool && !view.generation && !view.silent && !unshown)
        view.body.replaceChildren(
          node('div', 'text-block', complete ? 'Aucune réponse finale reçue.' : 'Opération interrompue.'),
        );
      talk().messages = archiveMessages(history);
      talk().archiveSnapshot = { messages: [...archiveMessages(history)], incomplete: !complete };
      // Named once, by its first message, as the history names it (persistConversation gives its
      // name back): at every turn the bar took the whole text of the last message, and lost the name
      // the user had given. (Its own conversation, set aside or not, 0.6.81.)
      // (0.6.408) Without words, by what was joined: a video alone was « Une image à explorer ».
      const joined = videos.length && !images.length ? 'Une vidéo à explorer' : 'Une image à explorer';
      nameHere(talkId, conversationTitle(text).slice(0, 120) || joined);
    }
    // The turn is over, answered, failed or stopped: the mark is at rest, its thought timed.
    view.thought?.end();
    markThinking(view, false);
    // A creation stopped: kept once the server has handed the card back (generationOver, 0.6.84).
    if (usedTool) await generationOver(talkId);
    if (!state.tours) await persistConversation(talkId);
    // The conversation this turn was in: another may be opened before its name is asked.
    const answered = talkId;
    state.generating = false;
    state.waitingForModel = false;
    state.controller = null;
    endTurn();
    endWork(work);
    turnActions();
    resizePrompt();
    if (!state.tours) await refreshStatus();
    // (0.6.842) A remote model refused for its account during this turn (its plan ended, its session expired): its
    // models are read again (the server keeps them ten minutes when all is well), and the pill greys with the reason.
    if (state.status?.remote) void state.modelChoice?.refresh();
    contextMeter.schedule();
    // The message box is that of the conversation shown: the keyboard goes there only if it is this one.
    if (shownHere(talkId)) $('prompt').focus();
    // Answered: its name in a few words, asked beside it (the pictures still in their copies here).
    if (complete) void nameConversation(history, answered);
  }
}

/** (Rust server) The verbs of a creation (lib/tasks.json): those the Studio takes are said with a turn. */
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
 * (Rust server) A proposal of a turn the server leads, shown and decided as sendMessage did (its card, the Studio, the
 * window of confirmation, its question), its creation followed to its end. The server writes its result in the
 * conversation and goes on with the model: the page only shows. Resolves with what the line under the message says.
 */
async function creationOfTurn({ view, request, tourId, talkId, signal, fromStudio, words = '' }) {
  view.generation = true;
  const viaStudio = setInStudio(request, talkId);
  const generation = generationUI.mount(view.generations, request, { compact: viaStudio });
  const history = [{ role: 'assistant', content: words, tool_calls: [request.call] }];
  const compris = viaStudio ? (state.corner?.compris({ view, request, words: saidFor(history, request.call) }) ?? null) : null;
  const review = state.generation?.reviewVideos === true,
    lookAtImage = !request.mediaType && state.generation?.reviewImages === true && !request.series,
    wanted = request.mediaType === 'video' ? review : lookAtImage;
  const kept = fromStudio && viaStudio && !(wanted && seesImages());
  const decide = body => api(`tours/${tourId}/reponse`, body);
  let result,
    away = false;
  const settle = outcome => {
    if (viaStudio && (!away || (shownHere(talkId) && state.view === 'studio'))) void state.studio.settled(outcome);
    else if (outcome.record) state.studio?.invalidate?.();
  };
  try {
    result = await workflowsUI.requestTool(
      request,
      signal,
      (progress, fraction, preview, time) => {
        generation.progress(progress, fraction, preview, time);
        compris?.progress(progress, fraction);
        if (viaStudio && away && shownHere(talkId) && state.view === 'studio' && state.studio.followAgain?.(request))
          away = false;
        if (viaStudio && !away) state.studio.follow(progress, fraction, preview, time);
        scrollToBottom();
      },
      image => generation.image(image),
      {
        review,
        reviewImages: lookAtImage,
        conversationId: talkId,
        execute: body => decide({ decision: 'execute', ...body }),
        decline: decision => decide({ decision, requestId: request.requestId }),
        ...(viaStudio
          ? {
              approve: async (proposal, abort) => {
                const lead = (shownHere(talkId) && state.view === 'studio') || mayLead(talkId);
                away = !lead && !proposal.scene && proposal.autoAllow === true;
                if (away) return 'auto';
                generation.waiting?.(proposal.autoAllow !== true, proposal.question || request.question || '');
                await backHere(talkId, abort);
                const said = saidFor(history, request.call),
                  answer = state.studio.propose(proposal, abort, { said, show: lead });
                compris?.waiting(proposal);
                updateControls();
                try {
                  const decision = await answer;
                  if (decision === 'deny') compris?.finished({ denied: true });
                  else compris?.running();
                  return decision;
                } finally {
                  generation.waiting?.(false);
                  updateControls();
                }
              },
              studio: kept,
            }
          : request.mediaType
            ? {}
            : { confirmed: true }),
      },
    );
  } catch (error) {
    if (viaStudio && (!away || (shownHere(talkId) && state.view === 'studio')))
      void state.studio.settled({ error: signal.aborted ? 'Génération arrêtée.' : error.message });
    if (signal.aborted) generation.withdraw();
    else generation.failed(error.message);
    compris?.failed(signal.aborted ? '' : error.message);
    return { failed: true, error: error.message, note: '' };
  }
  generation.finish(result);
  compris?.finished(result);
  settle(result);
  if (result.denied && request.question && !view.body.textContent.trim()) view.body.textContent = request.question;
  const look = wanted && Boolean(result.record) && !result.failed,
    blind = look && !seesImages() ? 'Pas regardée : ce modèle de chat ne voit pas les images.' : '';
  const routed =
    result.record && !result.failed && !request.mediaType && (!viaStudio || away) ? (request.notes ?? []).join(' ') : '';
  const note =
    result.failed && result.record && !madeHeld(result.error)
      ? result.error || 'Analyse indisponible.'
      : [routed, blind].filter(Boolean).join(' ');
  return { ...result, note };
}
/**
 * (Rust server) What a turn of the server needs of the page to show it as sendMessage showed it (tours.mjs): the
 * same blocks, lines and cards.
 */
const toursUI = {
  creation: args => creationOfTurn(args),
  /**
   * A step of the application itself in a turn (the image of a character, then the replacement with it), shown as
   * replaceWithCharacter showed it (runForTurn); decided by the turn. Its failure is the server's to say.
   */
  async etape({ view, request, tourId, talkId, signal, words = '' }) {
    const character = request.purpose === 'character';
    try {
      return await runForTurn(request, {
        view,
        signal,
        auto: character,
        talkId,
        said: character ? '' : words,
        purpose: character ? 'character' : '',
        decide: body => api(`tours/${tourId}/reponse`, body),
      });
    } catch (error) {
      return { failed: true, error: error.message };
    }
  },
  /** The image of a character checked in the Studio of its conversation (« OK », « Autre image », « Annuler »). */
  async verifierPersonnage({ record, talkId, signal }) {
    await backHere(talkId, signal);
    return state.studio.checkCharacter(record, signal);
  },
  /** The creation of a turn made while this page was away (reloaded): its card, followed to its end, as take-recovery did. */
  async suivre({ view, request, talkId }) {
    view.generation = true;
    const viaStudio = setInStudio(request, talkId);
    const card = generationUI.mount(view.generations, request, { compact: viaStudio });
    // Acceptée, elle peut mettre un moment à partir (le moteur démarre) : attendue.
    let job = null;
    for (let essai = 0; essai < 240 && !(job?.id && job.callId === request.call?.id); essai++) {
      if (essai) await new Promise(resolve => setTimeout(resolve, 500));
      job = await (await api('tools/job')).json().catch(() => null);
    }
    if (!job?.id || job.callId !== request.call?.id) return card.withdraw();
    if (viaStudio && shownHere(talkId)) state.studio?.followAgain?.(request);
    try {
      const result = await workflowsUI.followTool(
        job,
        request,
        new AbortController().signal,
        (progress, fraction, preview, time) => {
          card.progress(progress, fraction, preview, time);
          if (viaStudio) state.studio?.follow?.(progress, fraction, preview, time);
          scrollToBottom();
        },
        image => card.image(image),
        { review: false, reviewImages: false, studio: viaStudio, conversationId: talkId },
      );
      card.finish(result);
      if (viaStudio) void state.studio?.settled?.(result);
      else if (result.record) state.studio?.invalidate?.();
    } catch (error) {
      card.failed(error.message);
      if (viaStudio) void state.studio?.settled?.({ error: error.message });
    }
  },
  modelLoading: (view, text) => modelLoading(view, text),
  missingFile: (view, request, history, talkId) => missingFile(view, request, history, talkId),
  quietEnd: view => {
    view.silent = true;
    view.body.replaceChildren(node('div', 'message-step', 'Moodix répondra à votre prochain message.'));
    if (view.article?.dataset) view.article.dataset.regenerate = 'no';
  },
  assistantMessage: parent => assistantMessage(parent),
  renderText: (target, text) => renderText(target, text),
  markThinking: (view, thinking) => markThinking(view, thinking),
  scrollToBottom: () => scrollToBottom(),
  shownHere: id => shownHere(id),
  notice: message => notice(message),
  turnTime: (view, started) => turnTime(view, started),
  node: (...args) => node(...args),
  removedNotice: removed => removedNotice(removed),
  referencesChanged: () => void assetsUI.refresh().catch(() => {}),
  askTakes: args => state.corner.askTakes(args),
  get citedTakes() {
    return citedTakes;
  },
  get contextMeter() {
    return contextMeter;
  },
  /** A film handed over to the Bobine, as sendMessage laid it (its card, its bobine); its result kept afterwards. */
  async film({ view, request, kept, talkId }) {
    const fromStudio = state.view === 'studio';
    if (state.corner?.film && ((fromStudio && state.view === 'studio') || (request.here && (await toBobine(talkId))))) {
      try {
        state.corner.film({ view, request: request.request, kept, talkId });
      } catch (error) {
        notice(error.message);
      }
      scrollToBottom();
      state.filmGarde = { talkId, kept };
      return;
    }
    try {
      await sendFilm(kept, talkId, { show: mayLead(talkId) });
    } catch (error) {
      notice(error.message);
    }
    showFilm(view, kept, talkId);
    scrollToBottom();
    state.filmGarde = { talkId, kept };
  },
};
/** (Rust server) A turn of conversation `id` the server leads without this page: followed, then read again. */
async function followServerTurn(id) {
  let work = null;
  try {
    await reprendreLeTour({
      api,
      fil: state.fil,
      ui: toursUI,
      conversationId: id,
      debut: () => {
        state.generating = true;
        work = beginWork('turn', id);
        turnActions();
        updateControls();
      },
      fin: () => {
        state.generating = false;
        if (work) endWork(work);
        updateControls();
      },
      relire: async conversationId => {
        const kept = await conversationGardee(api, conversationId);
        (state.revisions ??= new Map()).set(conversationId, kept.revision);
        if (!shownHere(conversationId)) return;
        // Opened while the turn went on, its message was put back in the box as one not sent: it was sent.
        const sent = kept.messages.findLast(message => message.role === 'user' && !message.internal);
        if (sent && $('prompt').value.trim() === savedUser(sent).text.trim()) {
          $('prompt').value = '';
          state.images = [];
          state.videos = [];
          renderAttachments();
          resizePrompt();
        }
        state.messages = kept.messages;
        state.archiveSnapshot = { messages: kept.messages, incomplete: kept.incomplete };
        rerender(conversationId);
      },
    });
  } catch (error) {
    notice(error.message);
  }
}
/**
 * (Rust server) The end of a turn the server led: its copy of the conversation becomes the page's (the message put
 * back in the box left out, as when it is opened), and a film laid meanwhile keeps its result.
 */
async function keptByServer(talkId, { output, reasoning, usedTool, nothing, complete, view, text, images, videos }) {
  if (usedTool && !output && !reasoning && !nothing && !view.generation && !view.silent)
    view.body.replaceChildren(node('div', 'text-block', complete ? 'Aucune réponse finale reçue.' : 'Opération interrompue.'));
  if (!state.saveHistory) return;
  let kept;
  try {
    kept = await conversationGardee(api, talkId);
  } catch {
    return;
  }
  const messages = kept.messages,
    last = messages.at(-1),
    waits = kept.incomplete && last?.role === 'user' && !last.internal;
  (state.revisions ??= new Map()).set(talkId, kept.revision);
  const film = state.filmGarde?.talkId === talkId ? state.filmGarde.kept : null;
  state.filmGarde = null;
  const sent = film && filmOf(film.content)?.status === 'film_sent';
  if (sent) for (const message of messages) if (message.role === 'tool' && message.tool_call_id === film.tool_call_id) message.content = film.content;
  holderOf(talkId).messages = waits ? messages.slice(0, -1) : messages;
  holderOf(talkId).archiveSnapshot = { messages: [...messages], incomplete: kept.incomplete };
  if (sent) await persistConversation(talkId);
  if (output || reasoning || usedTool || nothing) {
    const joined = videos.length && !images.length ? 'Une vidéo à explorer' : 'Une image à explorer';
    nameHere(talkId, conversationTitle(text).slice(0, 120) || joined);
  }
}

function alignConversation() {
  if (typeof ResizeObserver !== 'function') return;
  const area = $('chat-area');
  const sync = () =>
    document.documentElement.style.setProperty(
      '--chat-scrollbar',
      Math.max(0, area.offsetWidth - area.clientWidth) + 'px',
    );
  new ResizeObserver(sync).observe(area);
  sync();
}

alignConversation();

// (0.6.92: no « ● Studio » in the message box of the Studio's chat any more, nor what showed it.)

/**
 * A proposal of the application itself in a chat turn (the image of a character, then its
 * replacement): set in the Studio by the pointer and started at once, followed by a card in the
 * conversation. Returns the result, as for a creation of the chat. `said`, `purpose`: what the Studio
 * says of it at the top of its screen meanwhile (0.6.95, studio.mjs propose). (Rust server) `decide`: the turn the
 * server leads decides it (`/api/tours/{id}/reponse`), as tours.mjs does for any proposal.
 */
async function runForTurn(proposal, { view, signal, auto = false, talkId = state.conversationId, said = '', purpose = '', decide = null }) {
  // The image of a character starts at once (the user checks it right after); the video itself
  // starts alone only as the settings of the Studio's agent say (16/11), else on « Générer ».
  if (auto) proposal.autoAllow = true;
  // The pointer sets it in the Studio of its conversation: left meanwhile, it waits for the user to
  // come back there (0.6.81), the miniature says so.
  await backHere(talkId, signal);
  view.generation = true;
  const generation = generationUI.mount(view.generations, proposal, { compact: true });
  try {
    const result = await workflowsUI.requestTool(
      proposal,
      signal,
      (progress, fraction, preview, time) => {
        generation.progress(progress, fraction, preview, time);
        state.studio.follow(progress, fraction, preview, time);
        scrollToBottom();
      },
      image => generation.image(image),
      {
        review: false,
        reviewImages: false,
        conversationId: talkId,
        ...(decide
          ? {
              execute: body => decide({ decision: 'execute', ...body }),
              decline: decision => decide({ decision, requestId: proposal.requestId }),
            }
          : {}),
        approve: async (asked, abort) => {
          // Left again before its answer: set when the user is back in its conversation.
          await backHere(talkId, abort);
          const answer = state.studio.propose(asked, abort, { said, purpose });
          updateControls();
          try {
            // (0.6.538) The image of a character is the application's own step, started at once (16/11): not
            // left to the settings of the agent (« auto »).
            const decision = await answer;
            return auto && decision === 'auto' ? 'once' : decision;
          } finally {
            updateControls();
          }
        },
        studio: true,
      },
    );
    generation.finish(result);
    void state.studio.settled(result);
    return result;
  } catch (error) {
    void state.studio.settled({ error: signal.aborted ? 'Génération arrêtée.' : error.message });
    // Stopped by the user: said once, by the message (not again by the take, in the browser's words).
    if (signal.aborted) generation.withdraw();
    else generation.fail(error.message);
    throw error;
  }
}

/**
 * A character put in a video when there is no image of them (replace_character with
 * `character`): their image made in the Studio, checked by the user (« OK », « Autre image »,
 * « Annuler »), then the replacement with it. Returns { content, record } for the model's call.
 * `words`: what Moodix wrote with its call, said at the top of the Studio with the replacement (0.6.95).
 */
async function replaceWithCharacter(request, { view, signal, talkId = state.conversationId, words = '' }) {
  const said = text => (view.note.textContent = text);
  // Asked in the conversation of the turn and in its project, wherever the user is meanwhile.
  const action = async (name, args) =>
    (
      await api('tools/action', {
        conversationId: talkId,
        project: holderOf(talkId).projectId || 'inbox',
        studio: true,
        name,
        arguments: args,
      })
    ).json();
  if (!state.studio) throw Error('Le Studio est indisponible : impossible de faire l’image du personnage.');
  let prompt = request.imagePrompt,
    image = null;
  for (let tries = 0; tries < 20 && !image; tries++) {
    said('Image du personnage…');
    const size = state.studio.imageSize?.(request.sourceSize) ?? null;
    // (Said in the Studio as the image of the character, to be checked before the replacement, 0.6.95.)
    const made = await runForTurn(await action('create_image', { prompt, ...(size ?? {}) }), { view, signal, auto: true, talkId, purpose: 'character' });
    if (!made.record) {
      said(made.error || 'L’image du personnage n’a pas pu être faite.');
      return { content: JSON.stringify({ status: 'error', message: made.error || 'Image du personnage non faite.' }) };
    }
    said('Ce personnage vous convient ? Répondez dans le Studio : OK, Autre image ou Annuler.');
    // Checked in the Studio of its conversation: left meanwhile, when the user is back there.
    await backHere(talkId, signal);
    const answer = await state.studio.checkCharacter(made.record, signal);
    if (answer.decision === 'cancel') {
      said('Remplacement annulé.');
      return {
        content: JSON.stringify({
          status: 'cancelled',
          message:
            'L’utilisateur a annulé le remplacement après avoir vu l’image du personnage : la vidéo n’a pas été faite. ' +
            `L’image reste dans la conversation (run_id ${made.record.id}). Ne relance rien sans nouvelle demande.`,
          character_image: { output: made.record.id },
        }),
      };
    }
    if (answer.decision === 'again') {
      prompt = answer.prompt || prompt;
      continue;
    }
    image = made.record;
  }
  if (!image) return { content: JSON.stringify({ status: 'cancelled', message: 'Trop d’images refaites.' }) };
  said('');
  const proposal = await action('replace_character', { ...request.replace, reference: { output: image.id } });
  // Its prompt is written in the Studio from the video and the image kept, with what the user
  // asked (the pointer's wand: the chat model comes back for it).
  proposal.scene = { asked: request.asked ?? '' };
  const result = await runForTurn(proposal, { view, signal, talkId, said: words });
  if (!result.record) return { content: result.content ?? JSON.stringify({ status: 'error', message: result.error }) };
  // Said to the model with its result: the image of the character it can use again.
  const content = JSON.parse(result.content);
  content.character_image = { output: image.id };
  return { content: JSON.stringify(content), record: result.record };
}

/**
 * A creation made in the Studio, followed like those of the chat and written in the
 * conversation: a line for the model (the user made it by hand), its call and its result. The
 * conversation shows it as a card.
 */
async function runInStudio(proposal, { signal, onProgress, conversationId = state.conversationId, bobine = false, bobinePlace = null }) {
  // (0.6.180) Where it was asked, as the model reads it: « Studio · Vidéo : … », or « Bobine · Vidéo : … ».
  const [place, note] = bobine ? ['Bobine', BOBINE_NOTE] : ['Studio', STUDIO_NOTE];
  // The conversation the Studio asked it in: written there wherever the user is meanwhile (0.6.81).
  const talkId = conversationId;
  if (shownHere(talkId)) $('welcome').hidden = true;
  const view = assistantMessage(null, messagesOf(talkId));
  view.body.replaceChildren();
  view.generation = true;
  const generation = generationUI.mount(view.generations, proposal, { compact: true });
  const kinds = { image: 'Image', video: 'Vidéo', audio: 'Son' };
  // (0.6.528) An object in 3D is said as what it is, never « Image ».
  kinds.object = 'Objet 3D';
  // Its line and its call are kept as it starts (0.6.82): the page reloaded meanwhile, the conversation
  // exists, in its project, and the page that shows it next finds its take (take-recovery.mjs). Taken
  // back when nothing is made: a creation of the Studio that fails says nothing in the conversation.
  const begun = holderOf(talkId),
    before = [...(begun.messages ?? [])],
    // As it was before (0.6.87): what it kept saved (a message taken back into the box with
    // « Modifier » leaves no message in the page, but one in the history), and whether it existed.
    // Only a conversation begun for this very creation leaves the history when it makes nothing:
    // one emptied by « Modifier » was deleted with its takes.
    previous = begun.archiveSnapshot,
    existed = state.historyItems.some(item => item.id === talkId),
    // Its last message, put back in the message box (« Modifier », a conversation opened again): kept
    // on the disk after the creation, as take-recovery keeps it (0.6.88). Left out, it was only in the
    // box from the start of the creation: lost with a page reloaded meanwhile, or once it was made.
    pending = previous?.incomplete ? previous.messages?.at(-1) : null,
    unsent = pending?.role === 'user' && !pending.internal && before.at(-1)?.role !== 'user' ? [pending] : [];
  if (!before.length) begun.conversationInstructions ??= state.globalInstructions || '';
  // (0.6.477, N11) A prompt of boxes (MOSS Image) is said by its caption and how many boxes, never by their JSON.
  const told = layoutSaid(String(proposal.plan?.prompt || proposal.args?.prompt || ''));
  begun.archiveSnapshot = {
    messages: [
      ...archiveMessages([
        ...before,
        {
          role: 'user',
          internal: true,
          content:
            `${place} · ${kinds[proposal.mediaType || 'image'] ?? 'Image'} : ${told}`.slice(0, 4000) +
            '\n\n' +
            note,
        },
        { role: 'assistant', content: '', tool_calls: [layoutCall(proposal.call)] },
      ]),
      ...unsent,
    ],
    incomplete: unsent.length > 0,
  };
  await persistConversation(talkId);
  const takeBack = async () => {
    // (0.6.469) Not by a page that goes away: its requests fail, the creation goes on at the server, and its
    // conversation, begun for it, must be there for the page found again (take-recovery.mjs).
    if (state.leaving) return;
    // Stopped: once the server has handed the card back, it allows the save (generationOver, 0.6.84).
    await generationOver(talkId);
    const talk = holderOf(talkId);
    talk.archiveSnapshot = previous?.messages?.length ? previous : { messages: [...before], incomplete: false };
    if (talk.archiveSnapshot.messages.length) await persistConversation(talkId);
    else if (!existed) await forgetConversation(talkId);
    // Shown, its thread ends as before it (0.6.333): a new one had lost its welcome, the page left empty.
    if (shownHere(talkId)) unsentNote();
  };
  let result,
    found = false;
  try {
    result = await workflowsUI.requestTool(
      proposal,
      signal,
      (progress, fraction, preview, time) => {
        generation.progress(progress, fraction, preview, time);
        onProgress(progress, fraction, preview, time);
      },
      image => generation.image(image),
      // (0.6.181) `bobinePlace`: its place in its bobine, kept by the server with its job and its take.
      { confirmed: true, review: false, studio: true, conversationId: talkId, ...(bobinePlace ? { bobine: bobinePlace } : {}) },
    );
    generation.finish(result);
  } catch (error) {
    view.article.remove();
    // A stop (or a fault) that came once its take was saved, the server still handing the card back:
    // the take is kept and shown (0.6.86). Taken back with its line before, a conversation begun for
    // it left the history with the take, which left the Pellicule.
    await generationOver(talkId);
    let made = null;
    try {
      made = takesOf((await (await api(`gallery/${encodeURIComponent(talkId)}?images=0`)).json()).runs, proposal.call.id).at(-1) ?? null;
    } catch {}
    if (!made) {
      await takeBack();
      throw error;
    }
    result = { record: made, content: takeContent(made, { request: proposal, studio: true }), images: [], failed: false, error: '' };
    found = true;
  }
  // Nothing made, nothing to tell: the Studio says why.
  if (!result.record) {
    view.article.remove();
    await takeBack();
    return result;
  }
  const prompt = layoutSaid(String(proposal.plan?.prompt || proposal.args?.prompt || result.record.prompt || '')),
    said = `${place} · ${kinds[result.record.mediaType || 'image'] ?? 'Image'} : ${prompt}`.slice(0, 4000);
  const talk = holderOf(talkId);
  // A conversation begun in the Studio still gets the global instructions with its first message.
  if (!talk.messages?.length) talk.conversationInstructions ??= state.globalInstructions || '';
  talk.messages = archiveMessages([
    ...(talk.messages ?? []),
    {
      role: 'user',
      internal: true,
      content: said + '\n\n' + note,
    },
    { role: 'assistant', content: '', tool_calls: [layoutCall(proposal.call)] },
    { role: 'tool', tool_call_id: proposal.call.id, content: result.content },
  ]);
  talk.archiveSnapshot = { messages: [...talk.messages, ...unsent], incomplete: unsent.length > 0 };
  // Named by its prompt alone, as the server names it (the pill of the title bar says the mode).
  const named = conversationTitle(said).slice(0, 120);
  if (named) nameHere(talkId, named);
  // A take found after its stop: drawn from the conversation, its card having gone.
  if (found) rerender(talkId);
  if (shownHere(talkId)) turnActions();
  await persistConversation(talkId);
  contextMeter.schedule();
  return result;
}

const tokenControls = setupTokenControls($);
const computeControls = setupComputeControls($);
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
    // (0.6.661) Application: the line of the engines says how they are (the versions read once a session).
    if (name === 'application' && $('settings').open) {
      void checkComponents();
      void loadSystemInfo();
      // (Cartes graphiques) What another tab changed meanwhile (« Où » of the dictation, the LLM chosen).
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
    if (panel === 'application' && page === 'systeme' && $('settings').open) void checkComponents();
    if (panel === 'cloud') state.cloudUI?.shown(page);
    // (0.6.656) « Vos LLM » shown: as many lines as its room holds.
    if (panel === 'ai' && !page) scheduleLLMFit();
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
    if (panel === 'application' && page === 'systeme' && $('settings').open) void computerLive.open();
    else if (computerLive.running) computerLive.close();
  },
  onGo: name => settingsTabs.select(name, { focus: true }),
});
// (0.6.663) « Votre ordinateur · en direct » (computer-live.mjs).
const computerLive = setupComputerLive({ $, node, api });
/** (0.6.661) What this computer is (its card for the line of the engines): read once a session. */
async function loadSystemInfo() {
  if (state.systemSession === state.settingsSession) return;
  state.systemSession = state.settingsSession;
  try {
    state.systemInfo = await (await api('system?brief=1')).json();
    showEngines();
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
  if (tab && page) settingsPages.open(tab, page);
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
dismissSettingsOnOutsideClick($('settings'), () => requestSettingsClose());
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
// Closed during a work (0.6.81): the miniature leaves the settings for its corner at once.
$('settings').addEventListener('close', () => state.miniature && syncMiniature());
// (0.6.663) Closed: the computer is no longer measured.
$('settings').addEventListener('close', () => computerLive.close());
const projectUI = setupProjectNavigation({
  $,
  state,
  node,
  icon,
  api,
  openConversation: id => {
    requestSettingsClose(() => loadConversation(id));
  },
  // From the Pellicule, the welcome in that project, with the passage of the views (as the logo).
  newConversation: id => {
    if (state.view === 'library') return goHome(id);
    requestSettingsClose(() => newConversation(id));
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
});
const assetsUI = setupAssets({
  api,
  state,
  node,
  icon,
  notice,
  onChange: () => contextMeter.schedule(),
  onBusy: () => updateControls(),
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
      project = projectId === 'inbox' ? 'Sans projet' : (state.projects || []).find(entry => entry.id === projectId)?.name || 'Sans projet';
    // (0.6.611) Its parts apart too: the window of a take writes them each in its colour.
    return {
      conversation: project + ' / ' + (item?.title || 'Nouvelle conversation'),
      project,
      title: item?.title || titleOf(record.conversationId) || 'Nouvelle conversation',
      projectId,
      open: () => requestSettingsClose(() => loadConversation(record.conversationId)),
    };
  },
  // (0.6.612) The actions of the bar of its window: those that open their page in the Studio, the window closed, as
  // before (actOnTake; « Changer la caméra » of an image: turnInStudio); Animer and Refaire made at once, the window
  // open (makeFromWindow).
  actions: {
    act: (record, index, id) => {
      $('original-dialog').close();
      if (id === 'turn') turnInStudio(record, index);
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
  icon,
  api,
  // `around`: the takes shown, which ‹ › of the take opened go through.
  // (0.6.811) Opened there, it is what the user looks at: said by the window itself (assetsUI, onShown).
  viewOutput: (record, index, blob, around) => assetsUI.viewOutput(record, index, blob, around),
  openConversation: id => requestSettingsClose(() => loadConversation(id)),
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
// The takes a reply names (« la prise 12 », « #ref4 »), small under its words; a click opens one.
const citedTakes = setupCitedTakes({
  node,
  icon,
  load: () => projectTakes(),
  project: () => state.projectId || 'inbox',
  references: () => projectReferences(),
  viewOutput: (record, index, blob, around) => assetsUI.viewOutput(record, index, blob, around),
});
// (0.6.937) The panel of the bar chooses what the Archives show, there.
projectUI.useArchives(libraryUI.threadChoice);
// (0.6.623) A take shown in its window over the Archives: its star, its opinion, a take made from it (Refaire, Animer)
// are said by the sheet once the window closes, read again.
$('original-dialog').addEventListener('close', () => {
  if (state.view === 'library') void libraryUI.refresh();
});
/**
 * (0.6.256, lot 4 of the Studio) A button of a take: Agrandir and Interpoler prepare their page in the Studio, as
 * « Changer la caméra » does (the take in hand, its button waits there); the others as before (runOutputAction).
 */
function actOnOutput(record, index, action) {
  if (CAST_KINDS[action]) return castInWindow(record, index, CAST_KINDS[action]);
  if (action !== 'upscale' && action !== 'interpolate') return runOutputAction(record, index, action);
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
/**
 * (0.6.612) Why « Animer » or « Refaire » of the window of a take waits now, '' when it can go: one creation at a time,
 * never under an answer of Moodix AI; Animer with a chat model that sees images (it writes the prompt from the image).
 */
function windowMakeHeld(kind) {
  const job = state.status?.toolJob;
  if (state.generating && !job && !state.work) return 'Moodix AI répond : attendez la fin de sa réponse.';
  if (state.generating || job || state.work || state.studio?.holds?.())
    return workHeld() || 'Attendez la fin de la génération en cours.';
  if (state.preparing || state.loadingHistory || state.updating || state.closingApp)
    return 'Attendez la fin de l’opération en cours.';
  if (kind === 'animate' && !seesImages())
    return 'Le modèle de chat ne voit pas les images : choisissez-en un qui les voit pour animer.';
  return '';
}
/**
 * (0.6.612) « Animer » and « Refaire » of the window of a take (media-window.mjs; claude_design/fenetre-media-plan.md,
 * § 4 and § 5): made at once, without a question, in the conversation of the take (opened behind the window when it is
 * not the one shown), written there as a creation of the Studio (runInStudio); the window stays open and follows it
 * (`onProgress`). Animer first brings the chat model back when the Studio let it go: it writes the prompt from the
 * image. Resolves with the take made, null when nothing was made (stopped); a refusal is thrown in the user's words.
 */
async function makeFromWindow(kind, record, index, { onProgress = () => {} } = {}) {
  const held = windowMakeHeld(kind);
  if (held) throw Error(held);
  const talkId = record.conversationId;
  if (!talkId) throw Error('Cette prise n’est dans aucune conversation.');
  if (!shownHere(talkId)) {
    await loadConversation(talkId);
    if (!shownHere(talkId)) throw Error('Ouvrez d’abord la conversation de cette prise.');
  }
  if (!mayBeginBeside()) return null;
  state.generating = true;
  const work = beginWork('action', talkId);
  state.controller = new AbortController();
  const signal = state.controller.signal;
  turnActions();
  updateControls();
  try {
    if (kind === 'animate') {
      onProgress('Moodix AI regarde l’image…', null);
      await waitForModel(api, signal, status => {
        state.status = status;
        updateControls();
      });
    }
    const proposal = await (
      await api(
        kind === 'animate' ? 'tools/animate' : 'tools/remake',
        { conversationId: talkId, project: state.projectId || 'inbox', id: record.id, ...(index ? { index } : {}) },
        { signal },
      )
    ).json();
    if (proposal.missing)
      throw Error(`${proposal.workflowName || 'Son modèle'} n’est pas sur cet ordinateur : téléchargez-le d’abord.`);
    const result = await runInStudio(proposal, { signal, conversationId: talkId, onProgress });
    if (result.record || result.failed) state.status = await (await api('status')).json();
    if (result.record) return result.record;
    if (result.cancelled || signal.aborted) return null;
    throw Error(result.error || 'La génération a échoué.');
  } catch (error) {
    if (signal.aborted) return null;
    throw error;
  } finally {
    state.generating = false;
    // Its controller ends with it, as after an action on a take (runOutputAction).
    state.controller = null;
    endWork(work);
    state.studio?.invalidate?.();
    turnActions();
    updateControls();
  }
}
const actionButtons = outputActions({
  api,
  node,
  onDetails: (record, index) => assetsUI.viewOutput(record, index),
  onAction: (record, index, action) => actOnOutput(record, index, action),
  // « Afficher dans le Studio »: the take on the Studio's screen; the prompt and the settings stay.
  onShow: record => showInStudio(record),
});
function showInStudio(record) {
  void closeChat()
    .then(() => revealStudio())
    .then(() => record && studioUI.show(record));
}
// (0.6.452) The dictation (public/dictation.mjs): its microphone at the left of « Envoyer », and in the Studio and
// the Bobine, which it is handed to. While it listens or writes, nothing is sent (updateControls).
state.dictation = setupDictation({ api, icon, notice });
// (0.6.455) Its box holds the draft of the conversation shown: another one opened during « Transcription… », the words
// are said rather than written in its draft.
state.dictation.adopt($('dictate'), 'chat', { scope: () => state.conversationId ?? '' });
state.dictation.watch(() => updateControls());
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
 * the LLM in use runs (a service, a server at an address, or here with its « Où il tourne »), where the dictation runs
 * (« Où » of its page), and whether the generation runs here by default (the table of the usages the settings read at
 * their opening, Paramètres › Modèles). Drawn again with them, while the settings are open.
 */
function paintGraphicsCards() {
  if (!$('settings')?.open) return;
  const remote = state.status?.remote,
    active = (state.detectedModels || []).find(item => item.id === $('detected-model')?.value),
    facts = active ? state.llmFacts?.[llmServerId(active)] : null;
  graphicsUI.show({
    cards: namedCards(state.systemInfo?.gpus),
    llm: {
      place: remote ? (remote.leaves === false ? 'address' : 'cloud') : 'local',
      gpuLayers: Number.isInteger(state.config?.gpuLayers) ? state.config.gpuLayers : 999,
      need: Number(facts?.bytes) || 0,
    },
    dictation: dictationUI.where(),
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
  // (0.6.907) The Distribution of the project in hand changed: read again for the tiles of the Archives.
  onCast: () => {
    state.castRead?.delete(state.projectId || 'inbox');
    libraryUI.castChanged();
  },
  dictation: state.dictation,
  assets: assetsUI,
  viewOutput: (record, index) => assetsUI.viewOutput(record, index),
  castInWindow: (record, index, kind) => castInWindow(record, index, kind),
  waitForModel: (...args) => waitForModel(...args),
  // A chat answer in progress keeps the model: the Studio waits for it.
  gpuBlocked: () => Boolean(state.status.toolJob?.blocked),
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
    (state.generating || state.status.busy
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
  elsewhere: () =>
    workHeld() ||
    (state.work && shownHere(state.work.conversationId) && !state.studio?.holds?.()
      ? state.status.toolJob
        ? 'Génération en cours dans cette conversation : attendez sa fin.'
        : 'Moodix répond : attendez la fin de sa réponse.'
      : ''),
  nameOf: id => titleOf(id),
  // The pointer of Moodix AI sets the Studio: the places of the page wait for it (2 to 3 s).
  onLock: () => updateControls(),
  onChange: () => refreshStatus(),
  conversation: () => state.conversationId,
  // The Sortie of the Studio shows the creations of the whole project.
  project: () => state.projectId || 'inbox',
  ensureConversation: async () => (state.conversationId ||= crypto.randomUUID()),
  run: runInStudio,
  // (0.6.602) Over the Studio, the small window stays open: the Studio is seen beside it.
  reveal: () =>
    state.view === 'studio' && document.body.dataset.chat === 'open'
      ? Promise.resolve()
      : closeChat().then(() => revealStudio()),
  stopTurn: () => state.controller?.abort(),
  afterMove,
  // (0.6.602, l'atelier, étape 2) A take made, said by the pill of the conversation in the bar; what the user looks at,
  // the context of what is said.
  onMade: record => state.corner?.made(record),
  onLooked: looked => state.corner?.looked(looked && { ...looked, from: 'studio' }),
  // (0.6.811) Its screen changed: what was looked at is on it, or no longer (its picture under a grey veil).
  onScreen: () => state.corner?.screen(),
  // (0.6.841) A take deleted (the Prises, the Archives, its window): no longer the one looked at.
  onRemoved: record => state.corner?.removed(record),
  // (0.6.540) « ‹ Chat » of the summary of a proposal: back to its conversation.
  openConversation: () => showChat(),
  // (0.6.552) The answer to the question of Moodix AI over « Générer »: a message of the conversation, alone (0.6.558).
  answer: text => answerQuestion(text),
  // A mode chosen while the Studio is not on screen: the Studio opens, in that mode.
  openStudio: () => showStudio(),
  // A take of its Chat being made (0.6.96): in the Studio of that conversation, its screen and its settings.
  making: () => (state.work?.take && shownHere(state.work.conversationId) ? state.work.take : null),
  // (0.6.253) « Générer » greyed and pressed: its bubble at once.
  sayTip: element => helpTips.show(element),
  // (0.6.478) Drawn again: the window at the bottom right says its queue, and lies under its settings.
  onQueue: () => syncMiniature(),
  // (0.6.466) Its queue, kept in this tab with its identity (studio-queue.mjs): found again by this tab reloaded only.
  queueStorage: (() => {
    try {
      return sessionStorage;
    } catch {
      return null;
    }
  })(),
  tab: TAB,
});
state.studio = studioUI;
const generationUI = setupGenerationUI({
  api,
  node,
  actions: actionButtons,
  openOutput: (record, index, blob) => assetsUI.viewOutput(record, index, blob),
  onResize: scrollToBottom,
  // « Ouvrir » on a card: the creation on the Studio's screen.
  onOpen: record => showInStudio(record),
  // A take that failed: « Relancer », « Modifier la proposition » (etats-maquette.md, 52).
  onAgain: (request, options) => void againTake(request, options),
  // Each take being made, as it goes: the miniature of the chat follows it (0.6.81), the Studio of its
  // conversation one of its Chat (0.6.96).
  onLive: event => {
    state.miniature?.take(event);
    chatTake(event);
  },
});
/**
 * The miniature of the chat (0.6.81): while a work goes on, in the corner of every page where it is
 * not seen; a click brings back to its conversation, where it is followed: its Studio when the
 * Studio holds it (a take made there), else its Chat.
 */
function backToWork(work) {
  if (!work?.conversationId) return;
  // (A creation of the Studio followed again after a reload too, 0.6.86: `studio`.)
  const toStudio = Boolean(state.studio?.holds?.()) || work.kind === 'studio' || work.studio === true;
  requestSettingsClose(async () => {
    if (!shownHere(work.conversationId)) await loadConversation(work.conversationId);
    if (!shownHere(work.conversationId)) return;
    if (toStudio) showStudio();
    else showChat();
  });
}
const miniature = setupMiniature({
  node,
  icon,
  mark: () => moodixMark()[0],
  open: work => backToWork(work),
  // Closed while it leads to the conversation set aside, without the history: that one goes with it,
  // once the user said so (it cannot be opened again from anywhere).
  mayClose: work => state.aside?.conversationId !== work?.conversationId || asideMayGo(),
  onClosed: work => {
    if (!state.saveHistory && state.aside?.conversationId === work?.conversationId) dropAside();
  },
  // (0.6.478) Its list of the queue of the Studio, from any page: a line taken out, « Reprendre », « Vider la file »,
  // « Libérer le GPU »; the name of its conversation and a request that failed lead to the Studio of that conversation
  // (the failed one with its settings given back there).
  onRemove: id => state.studio?.queueRemove?.(id),
  onResume: id => state.studio?.queueResume?.(id),
  onClear: id => state.studio?.queueClear?.(id),
  onRecover: () => void recoverGPU().then(() => state.studio?.render?.()),
  onOpenQueue: id => toQueueStudio(id),
  onTakeBack: (entry, id) => toQueueStudio(id, () => state.studio?.queueTakeBack?.(entry)),
});
document.body?.append?.(miniature.element);
state.miniature = miniature;
// (0.6.478) Its place in the Studio (under the settings) and over the input of the chat follow the size of the page.
window.addEventListener?.('resize', () => syncMiniature());
/** (0.6.478) The Studio of the conversation of a queue, then `then` there (a request that failed given back). */
function toQueueStudio(id, then = () => {}) {
  if (!id) return;
  requestSettingsClose(async () => {
    if (!shownHere(id)) await loadConversation(id);
    if (!shownHere(id)) return;
    showStudio();
    then();
  });
}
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
});
workflowsReady = true;
/** The conversation shown, drawn again from its messages (a result written meanwhile): its views by place. */
function rerender(id) {
  if (!shownHere(id)) return null;
  generationUI.clear(state.aside?.nodes);
  $('messages').replaceChildren();
  citedTakes.forget();
  // A call whose take the server still makes keeps waiting for its card, as at the opening.
  const views = renderTranscript(state.messages, false, { waiting: state.recovery?.waiting(id, state.messages) });
  turnActions();
  // (Its message unsent said where the thread ends, 0.6.103.)
  unsentNote();
  scrollToBottom();
  return views;
}
/**
 * A creation made while no page followed it (0.6.82): its call gets what it made when its
 * conversation is shown, or its card follows it there; a reload comes back where the tab was.
 */
state.recovery = setupTakeRecovery({
  api,
  state,
  holderOf,
  shownHere,
  // (Rust server) The server writes what the calls of its turns made: the page only shows them.
  persistConversation: id => (state.tours ? Promise.resolve(true) : persistConversation(id)),
  generationUI,
  workflowsUI,
  beginWork,
  endWork,
  rerender,
  // (Found after a reload: said so to the server and its journal, 0.6.103.)
  forget: id => forgetConversation(id, 'recovery-empty'),
  loadConversation,
  newConversation,
  showStudio,
  showLibrary,
  showBobine,
  renderNavigation: () => projectUI.render(),
  scrollToBottom,
  node,
  tab: TAB,
  onChange: () => {
    turnActions();
    void refreshStatus();
  },
});
// (0.6.469) Shown again as it was left (the browser kept it): it is here again, its requests are its own again.
window.addEventListener('pageshow', event => {
  if (!event.persisted) return;
  state.leaving = false;
  state.studio?.leaving?.(false);
});
window.addEventListener('pagehide', () => {
  // (0.6.469) The page goes away (reloaded, closed): from here its requests fail by themselves. What they asked for
  // goes on at the server: nothing is cancelled nor taken back for it (generation-runtime.mjs, takeBack).
  state.leaving = true;
  // (0.6.470) The queue of the Studio kept in this tab stays as it is now (studio-queue.mjs, leaving).
  state.studio?.leaving?.(true);
  state.recovery.rememberTab();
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
      saved = await keepSettings({ generation: JSON.parse(sent) });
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
// (0.6.452) The language, the place and the words of the dictation; its microphone, in this browser.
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
// folders of the generation: GENERATION_SWITCHES and GENERATION_FOLDERS, beside updateControls.)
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
for (const id of GENERATION_SWITCHES) $(id)?.addEventListener?.('change', () => void keepSetting('generation'));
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
  // Alone in its page, its name is the title: its line says its state only (moodix.css).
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
    // (0.6.730) Génération: « Une création cloud · Jamais sans votre accord », only while an account creates.
    $('generation-cloud').hidden = !summary?.creating;
    // The accounts that create changed (their switch, a key): Modèles reads its table and their catalogues again.
    const creating = (summary?.accounts ?? [])
      .filter(account => account.creations && account.connected)
      .map(account => account.id)
      .join();
    if (summary && state.cloudCreating !== undefined && creating !== state.cloudCreating && workflowsReady)
      void workflowsUI.refresh({ settings: false }).catch(() => {});
    if (summary) state.cloudCreating = creating;
    // (0.6.746) The CLOUD creations lost from view, as the server says them now (lostCloud).
    if (summary) state.cloudLost = Promise.resolve(summary.lostCalls ?? {});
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
setupCopy($('messages'), {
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
  if ((await changePreferences({ saveHistory: enabled })) && enabled) {
    await persistConversation();
    if (state.conversationId) {
      state.loadingHistory = true;
      updateControls();
      try {
        await api('gallery/persist', { conversationId: state.conversationId });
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
  // (0.6.102) A workflow saved meanwhile: the Studio reads its tools at once and shows what changed
  // (its settings of the last take stay for the rest), where it waited to come on screen again.
  if (workflowsUI.takeChanges?.()) void state.studio?.workflowsSaved?.();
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
$('settings-open').onclick = openSettings;
$('detected-model').onchange = chooseDetectedModel;
$('add-llm').onclick = addLLM;
$('remove-llm').onclick = removeLLM;
// (0.6.656) « Vos LLM » by pages: the two arrows, and Page précédente / suivante in the list.
$('llm-page-prev').onclick = () => turnLLMPage(-1);
$('llm-page-next').onclick = () => turnLLMPage(1);
$('llm-list').addEventListener('keydown', event => {
  const step = event.key === 'PageDown' ? 1 : event.key === 'PageUp' ? -1 : 0;
  if (step && turnLLMPage(step)) {
    event.preventDefault();
    $('llm-list').querySelector('button')?.focus();
  }
});
globalThis.addEventListener?.('resize', () => {
  scheduleLLMFit();
  // (0.6.731) « Vos comptes » of Paramètres › Cloud, in pages as « Vos LLM ».
  state.cloudUI?.fit?.();
});
// (0.6.657) The memory and the computing of the LLM whose page is open, in hand for it as they change. (0.6.800) Kept
// once a slider is let go, at a choice of « Où il tourne »; the number of layers, once its field is left
// (settingsFields).
for (const id of ['context-size', 'output-tokens', 'gpu-layers'])
  $(id).addEventListener('input', () => rememberLLMValues());
for (const id of ['context-size', 'output-tokens']) $(id).addEventListener('change', () => keepLLMMemory());
$('compute-segments').addEventListener('click', () => queueMicrotask(() => keepLLMMemory()));
$('llm-name').addEventListener('input', () => {
  if ($('llm-page-title')) $('llm-page-title').textContent = $('llm-name').value.trim() || 'Nouveau LLM';
});
$('llm-stop').onclick = () => (isGreyed($('llm-stop')) ? undefined : toggleEngine(true));
$('api-remove').onclick = async () => {
  const item = state.addressItem;
  if (!item || (await state.remoteUI?.remove(item.id)) === false) return;
  if (!state.remoteUI?.editing?.()) settingsPages?.open?.('ai', '');
};
$('settings-update-install').onclick = installUpdate;
// (0.6.651) The round button of the bottom left: Moodix looks for a version at once (16/11 removed it; 05/12 wants it).
$('settings-update-check').onclick = () => void checkUpdates({ refresh: true });
/** « Libérer le GPU » (the composer, the Studio): the engine of the last generation lets the card go. */
async function recoverGPU() {
  try {
    await api('tools/recover', {});
  } catch (error) {
    notice(error.message);
  }
  await refreshStatus();
}
$('composer-recover').onclick = () => void recoverGPU();
// (0.6.474) Its bubble, the one of the button of the Studio: it had none, nor any words beside it.
$('composer-recover').dataset.tip = HELD_TIP;
// Nothing stops an update while it installs; failed, Échap or a click beside the panel closes it (56).
$('update-dialog').addEventListener('cancel', event => {
  if (!$('update-dialog').classList.contains('is-failed')) event.preventDefault();
});
$('update-dialog').addEventListener('click', event => {
  if (event.target === $('update-dialog') && $('update-dialog').classList.contains('is-failed')) $('update-dialog').close();
});
$('update-retry').onclick = () => void installUpdate({ confirmed: true });
$('shutdown-app').onclick = shutdownApplication;
$('restart-app').onclick = restartApplication;
$('settings-close').onclick = () => requestSettingsClose();
// (0.6.800) No « Enregistrer »: nothing is submitted (Entrée in a field keeps that field, settings-autosave.mjs).
$('settings-form').onsubmit = event => event.preventDefault();
// (0.6.802) Greyed, a button of « Ordinateur et moteurs » only says why (its bubble).
$('settings-stop').onclick = () => (isGreyed($('settings-stop')) ? undefined : toggleEngine());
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
// (0.6.662) « Mettre à jour llama.cpp » on the line of the engines: on the line of llama.cpp, where it goes on.
$('engines-llama').onclick = () => {
  settingsPages.open('application', 'systeme');
  void installLlama();
};
$('notice-close').onclick = () => notice('');
$('prompt').oninput = resizePrompt;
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
  if (event.target?.closest?.('button, a, input, select, textarea, label, .attachments > *')) return;
  $('prompt').focus();
});
// (0.6.474) The line of the box that names a work of another conversation (updateControls): a click on it, or Entrée,
// opens that conversation, its Studio when the Studio makes it (backToWork), not the text of the box.
function followAway(event) {
  const work = workHeld() ? awayWork() : null;
  if (!work) return;
  event.preventDefault?.();
  event.stopPropagation?.();
  backToWork(work);
}
$('compose-state').onclick = followAway;
$('compose-state').onkeydown = event => (event.key === 'Enter' || event.key === ' ' ? followAway(event) : undefined);
$('cancel').onclick = () => {
  if (state.controller) state.controller.abort();
  // (0.6.466) Between two requests of the queue of the Studio, no take on the server: the Studio stops it (all pause).
  else if (!state.status.toolJob && state.studio?.queueHolds?.()) state.studio.stopQueue();
  else api('tools/cancel', { jobId: state.status.toolJob?.id }).catch(error => notice(error.message));
};
// The model and its reflection in the bar of the chat (17/11): the reflection of the local model,
// or the model and the effort of a remote one, kept by the server as the last choice.
/** The name of the local model, as the top bar says it: the one given in « Vos LLM », else its file. */
function localModelName() {
  const model = (state.models || []).find(item => item.modelPath === state.config?.modelPath);
  return (
    model?.name ||
    (state.config?.modelPath ? state.config.modelPath.split(/[\\/]/).pop().replace(/\.gguf$/i, '') : 'Aucun LLM')
  );
}
state.modelChoice = setupModelChoice({
  $,
  api,
  node,
  getStatus: () => state.status,
  getThinking: () => state.thinking,
  getLocalName: () => localModelName(),
  // « Changer de modèle… », « Changer de service… »: Paramètres › Moodix AI, where they are chosen.
  openModels: () => {
    openSettings();
    settingsTabs.select('ai');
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
/**
 * The library (the Pellicule since 0.6.0), a page of its own outside a conversation: every creation,
 * those of one project (`project`) or of every one. The conversation is kept first.
 */
function showLibrary({ project } = {}) {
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
      const held = state.status?.toolJob && (!state.historyDirty || state.work?.conversationId === state.conversationId);
      if (!(await assetsUI.flush()) || !(held || (await persistConversation()))) return;
      await switchView('library', () => {
        // (0.6.841, Léo le 05/12) The small window open over the Studio stays open over the Archives, where it was
        // (hostChat): it was folded on the way. From the Chat, there is none.
        if (!['studio', 'library'].includes(state.view)) delete document.body.dataset.chat;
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
        void libraryUI.show({ project });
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
 * (0.6.945) The bobine open brought on screen for takes asked in the Chat, when nothing is taken from the user
 * (mayLead): true once it is there, read. Else its film goes to a bobine of its own, as any of the Chat.
 */
async function toBobine(talkId) {
  if (!mayLead(talkId)) return false;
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
// (0.6.937) The light background of the rail under the tab of the view, which glides to the tab chosen (moodix.css,
// top-line). (0.6.942) The word of the tab lights with it, at the press: it waited for the page to change (120 ms).
const TABS = { chat: 'chat-open', studio: 'studio-open', library: 'library-open' };
function tabLine(kind = state.view || 'chat') {
  for (const [view, id] of Object.entries(TABS)) $(id)?.setAttribute('aria-current', view === kind ? 'page' : 'false');
  const tab = $(TABS[kind]),
    line = $('top-line');
  if (!tab || !line || !tab.offsetWidth) return;
  line.hidden = false;
  line.style.transform = `translateX(${Math.round(tab.offsetLeft + (tab.offsetWidth - line.offsetWidth) / 2)}px)`;
}
globalThis.addEventListener?.('resize', () => tabLine());
// The view that leaves fades (120 ms), then the one that comes appears (200 ms).
const VIEW_OUT = 120,
  VIEW_IN = 200;
/**
 * From one view to another (Chat, Studio, Pellicule), one transition, the same in both directions
 * (16/11): the view that leaves fades (opacity 1 → 0, 120 ms), then the one that comes appears
 * (opacity 0 → 1 and 6 px upwards, 200 ms): never two views together, no zoom, nothing opaque on
 * them; the light, the grain and the top bar do not move, the line under the tab glides to the new
 * one. With reduced motion, or a page out of sight, the view changes at once. In the Studio, the bar
 * still opens into the chat (`open`) and the chat folds back into it (`close`), by the browser's
 * view transitions (`data-switch`). Resolves once the page shows the change.
 */
function switchView(kind, apply) {
  // (0.6.148) Leaving the Bobine (the Studio since 0.6.600): nothing goes on playing there, what is not kept yet is.
  if (!['studio', 'open', 'close'].includes(kind) && state.view === 'studio') void state.studio?.bobine?.().leave();
  const folding = kind === 'open' || kind === 'close';
  if (!folding) {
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
  const animate =
      typeof document.startViewTransition === 'function' &&
      // (0.6.906) Over the Archives as over the Studio: the small window opens over both, and only the Studio moved.
      ['studio', 'library'].includes(state.view) &&
      document.visibilityState === 'visible' &&
      !globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  if (!animate) {
    apply();
    return Promise.resolve();
  }
  const root = document.documentElement;
  root.dataset.switch = kind;
  const transition = document.startViewTransition(apply),
    end = () => {
      if (root.dataset.switch === kind) delete root.dataset.switch;
    };
  // What can wait (the gallery, the Studio drawn again) waits for the end of the move: drawn while
  // the page moves, it made the movement stutter.
  const moving = transition.finished.then(end, end);
  state.moving = moving;
  void moving.then(() => {
    if (state.moving === moving) state.moving = null;
  });
  transition.ready.catch(() => {});
  return transition.updateCallbackDone;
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
      // (0.6.510) The receipts of the films say where their bobine is at now.
      refreshFilms();
      // Back on its last lines at once: the chat grows back from the last answer, not from its top.
      state.stickToBottom = true;
      const area = $('chat-area');
      if (area.scrollTo) area.scrollTo({ top: area.scrollHeight, behavior: 'instant' });
      else scrollToBottom();
      $('prompt').focus();
    });
  });
}
/**
 * In the Studio the chat is folded into the bar at the bottom. Opened, it comes over everything,
 * in the middle of the window, on its last lines. Resolves once the page shows it.
 */
function openChat() {
  // (0.6.911) In the Chat too, over a take open there (takeOpened).
  const over = ['studio', 'library'].includes(state.view) || mediaDialog.open;
  if (!over || document.body.dataset.chat === 'open') return Promise.resolve();
  return switchView('open', () => {
    unsendChat();
    document.body.dataset.chat = 'open';
    // (0.6.602) The small window: where it was, or under the pill the first time; its failure seen now.
    state.corner?.opened(true);
    const area = $('chat-area');
    if (area.scrollTo) area.scrollTo({ top: area.scrollHeight, behavior: 'instant' });
    $('prompt').focus({ preventScroll: true });
  });
}
/**
 * The chat folds back into « Agent »: Moodix AI sets the Studio, or Échap, or a click beside it
 * (`refocus`: the keyboard goes back to the button).
 */
function closeChat({ refocus = false } = {}) {
  if (document.body.dataset.chat !== 'open') return Promise.resolve();
  return switchView('close', () => {
    delete document.body.dataset.chat;
    unsendChat();
    state.corner?.opened(false);
    if (refocus) $('agent-open')?.focus({ preventScroll: true });
  });
}
/**
 * A message sent from the chat opened over the Studio: the conversation comes to the middle of the
 * window, and stays there as the answer grows, its message box going down (moodix.css,
 * data-chat-sent). It moves by `translate` only, which the graphics card draws by itself.
 */
let chatCentring = null;
function centreChat() {
  const panel = $('chat-panel'),
    room = panel.offsetParent?.clientHeight || window.innerHeight;
  panel.style.setProperty('--chat-lift', Math.max(0, (room - 64 - panel.offsetHeight) / 2) + 'px');
}
function chatSent() {
  if (state.view !== 'studio' || document.body.dataset.chat !== 'open' || document.body.dataset.chatSent) return;
  const panel = $('chat-panel'),
    room = panel.offsetParent?.clientHeight || window.innerHeight;
  // From where it stands (the middle of its message box on the middle of the window, 32 px from
  // the foot of the room once sent), without a jump; then down to the middle as a whole.
  panel.style.transition = 'none';
  panel.style.setProperty('--chat-lift', Math.max(0, room / 2 - 95 - 32) + 'px');
  document.body.dataset.chatSent = 'true';
  void panel.offsetHeight;
  panel.style.removeProperty('transition');
  centreChat();
  watchChatCentring();
}
/** Centred again as the answer grows or the window changes size. */
function watchChatCentring() {
  if (chatCentring || typeof ResizeObserver !== 'function') return;
  chatCentring = new ResizeObserver(() => {
    if (document.body.dataset.chatSent) centreChat();
  });
  chatCentring.observe($('chat-panel'));
  window.addEventListener('resize', () => {
    if (document.body.dataset.chatSent) centreChat();
  });
}
function unsendChat() {
  delete document.body.dataset.chatSent;
  $('chat-panel').style.removeProperty('--chat-lift');
}
state.onChatSent = chatSent;
// (0.6.900) A window open over the page (the Paramètres, a question; not the window of a take), said on the body: the
// small window of the chat dims behind it (moodix.css). The sheets read it by `body:has(dialog:modal…)`, and whatever
// changed in the page then had the style of all of it computed again (16 000 elements, 95 ms, with 400 takes).
if (typeof MutationObserver === 'function') {
  const dialogs = [...document.querySelectorAll('dialog')],
    watcher = new MutationObserver(() => {
      if (dialogs.some(dialog => dialog.id !== 'original-dialog' && dialog.matches(':modal'))) document.body.dataset.behind = 'window';
      else delete document.body.dataset.behind;
    });
  for (const dialog of dialogs) watcher.observe(dialog, { attributes: true, attributeFilter: ['open'] });
}

$('chat-scrim').onclick = () => void closeChat({ refocus: true });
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
$('library-open').onclick = () => goTo('library', () => showLibrary());
/**
 * The logo, from any view (16/11): the accueil, a new conversation in the project in hand (the one
 * the Pellicule shows, when it shows one), or in `chosen` (« + Nouvelle conversation » of the
 * Pellicule).
 */
function goHome(chosen = null) {
  // (0.6.591) Nothing on the screens of the first launch: the page of every day comes with « Commencer ».
  if (state.setupOpen) return;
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
// (0.6.584) The Éclipse of the title bar of the window of Moodix (desktop/dist/bar.html): the bar does not command
// the page, the window asks it here (desktop/src/main.rs, accueil: `window.moodixAccueil`).
globalThis.moodixAccueil = () => goHome();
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
      state.studio?.queueHolds?.() ||
      state.studio?.bobine?.()?.creating?.(),
  );
};
$('chat-open').onclick = () => goTo('chat', showChat);
async function newConversation(projectId = state.projectId || 'inbox') {
  // Begun while a work goes on too (0.6.81): the conversation it goes on in is set aside, alive.
  if (state.projectWorking || state.preparing || state.loadingHistory) return;
  state.loadingHistory = true;
  updateControls();
  try {
    // A conversation that cannot be saved must not trap the user in it.
    if (
      !(await saveBeforeLeaving()) &&
      !confirm('Cette conversation n’a pas pu être enregistrée. En commencer une nouvelle quand même ?')
    )
      return;
    // Its work going on, it is set aside, not erased: the miniature brings it back.
    const going = Boolean(state.work) && state.work.conversationId === state.conversationId;
    if (
      !state.saveHistory &&
      state.messages.length &&
      !going &&
      !confirm('Recommencer effacera cette conversation de la page. Continuer ?')
    )
      return;
    // Set aside in place of another, without the history: that one is lost, asked first (0.6.87).
    if (going && !asideMayGo()) return;
    // What was written in the one left, when it is not set aside with it: back when it is opened again.
    // (One not begun yet is begun again: « Nouvelle conversation » empties it, as it always did.)
    if (!setAside() && state.conversationId) keepDraft();
    state.projectId = typeof projectId === 'string' ? projectId : 'inbox';
    leaveLibrary();
    state.messages = [];
    state.images = [];
    state.videos = [];
    state.conversationId = null;
    rememberConversation(null);
    state.conversationInstructions = null;
    state.archiveSnapshot = null;
    state.historyDirty = false;
    $('prompt').value = '';
    generationUI.clear(state.aside?.nodes);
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
    resizePrompt();
    // (0.6.595) The examples of the welcome again, from the first (unless a draft given back stops them at once).
    state.promptExamples?.reset();
    state.studio?.conversationChanged?.();
  } finally {
    state.loadingHistory = false;
    updateControls();
    contextMeter.schedule();
    $('prompt').focus();
  }
}
document.addEventListener('keydown', event => {
  if (event.key !== 'Escape' || event.defaultPrevented || document.querySelector('dialog:modal')) return;
  // The small window of the chat folds back into Moodix AI; over a take, only with the focus in it.
  if (document.body.dataset.chat === 'open' && (!mediaDialog.open || $('chat-panel').contains(event.target)))
    void closeChat({ refocus: true });
  // (0.6.911) A take open, the focus beside its window (Moodix AI in the bar): it closes, as from the window itself.
  else if (mediaDialog.open) assetsUI.closeWindow();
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
$('chat-form').ondragover = event => {
  event.preventDefault();
  $('chat-form').classList.add('dragging');
};
$('chat-form').ondragleave = event => {
  if (!$('chat-form').contains(event.relatedTarget)) $('chat-form').classList.remove('dragging');
};
$('chat-form').ondrop = event => {
  event.preventDefault();
  $('chat-form').classList.remove('dragging');
  addFiles([...event.dataTransfer.files]);
};
document.addEventListener('dragover', event => event.preventDefault());
document.addEventListener('drop', event => event.preventDefault());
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
    if (state.stickToBottom && area.clientHeight) pinChat(area);
  });
  keep.observe(area);
  keep.observe($('messages'));
}
keepChatAtBottom();
window.addEventListener('beforeunload', event => {
  if (state.updateReload) return;
  if (
    assetsUI.hasDraft() ||
    state.resourceWorking ||
    state.generating ||
    // Not for a creation alone (of the Studio, or followed again): reloaded, the page follows it again
    // (0.6.82). Moodix writing, a card waiting for the user, a series still to make would be lost.
    // Without the history, nothing is found again: asked for those too.
    (state.work && (!['studio', 'follow'].includes(state.work.kind) || !state.saveHistory)) ||
    // (0.6.466, B1) The requests of the queue of the Studio: kept by a reload (paused), lost with the tab.
    state.studio?.queueWaits?.() > 0 ||
    state.savingHistory ||
    state.historyDirty ||
    $('prompt').value.trim() ||
    state.images.length ||
    state.videos.length ||
    (!state.saveHistory && state.messages.length) ||
    // The one set aside too (0.6.88): it is found nowhere else either.
    (!state.saveHistory && state.aside?.messages?.length)
  ) {
    event.preventDefault();
    event.returnValue = '';
  }
});

// ------------------------------------------------------------------ (0.6.602) l'atelier, étape 2: the conversation
// Its pill at the top right of the Studio and of the Archives (its place kept, unseen, in the Chat), the dictation
// beside it; the small window it opens is the chat of the conversation over the page (#chat-panel), moved by its head,
// sized by its edges.
const pill = setupPill({
  node,
  icon,
  onOpen: () => void (document.body.dataset.chat === 'open' ? closeChat() : openChat()),
});
/**
 * (0.6.937, maquette « la barre du haut ») The chat Moodix AI is one capsule of one width: at the left « Moodix AI » (or
 * what it has to say, its left edge going out), a line, then the microphone and a fixed case for the picture of what is
 * looked at, empty when nothing is. While one dictates: the bin and the time at the left, the wave in the place of the
 * microphone; its width does not move.
 */
const corner = node('div', 'conv-corner'),
  atelierMic = node('button', 'conv-dictate'),
  atelierTrash = node('button', 'conv-dictate-cancel'),
  // (0.6.892) What the microphone shows, made once: its wave moves by its bars, never by being drawn again (drawn
  // again a dozen times a second under the pointer, its bubble never had the time to come).
  micIcon = icon('mic'),
  micWave = node('span', 'conv-wave'),
  dictateClock = node('span', 'conv-clock'),
  emptyCase = node('span', 'conv-look is-empty'),
  rule = node('span', 'conv-rule');
for (let at = 0; at < 6; at++) micWave.append(node('i'));
atelierMic.type = atelierTrash.type = 'button';
atelierTrash.append(icon('trash'), dictateClock);
atelierTrash.setAttribute('aria-label', 'Annuler la dictée');
atelierTrash.title = 'Annuler la dictée';
atelierTrash.hidden = true;
emptyCase.setAttribute('aria-hidden', 'true');
rule.setAttribute('aria-hidden', 'true');
corner.append(atelierTrash, pill.element, rule, atelierMic);
const convWindow = setupConvWindow({
  panel: $('chat-panel'),
  handle: $('conv-head'),
  edges: [...document.querySelectorAll('#chat-panel .conv-edge')],
});
let done = null,
  seenFailure = '';
/**
 * (0.6.602) The pill and the dictation in the bar (#top-agent): the Studio, the Archives. (0.6.937) Always there, at one
 * place: in the Chat unseen (moodix.css), its place kept, so that the wheel of the Paramètres never moves.
 */
$('top-agent').replaceChildren(corner);
/** (0.6.602) What the pill says now (conversation-corner.mjs, pillView): composed here, no model asked. */
function sayPill() {
  sayCompris();
  // (0.6.811) The page changed, perhaps: what was looked at is on the screen or no longer, in the Chat too.
  sayLook();
  // (0.6.711) The window folded by going to the Chat or the Archives: the input has the words of the page again (the
  // Chat said « Que créer ? » after the Studio; planche Invites: « Que voulez-vous faire ? » there).
  if (document.body?.dataset?.chat !== 'open' && windowWords && $('prompt')?.placeholder === windowWords) sayInput();
  // (0.6.911) In the Chat, only over a take open there (takeOpened).
  if (state.view === 'chat' && !$('original-dialog').open) return;
  pill.show(
    pillView({
      title: $('conversation-title')?.textContent || '',
      answering: Boolean(state.generating),
      step: state.waitingForModel ? 'Le modèle se charge…' : 'Moodix AI répond',
      activity: takesAsked(state.studio?.activity?.() ?? {}),
      done,
      seenFailure,
    }),
  );
  // While it works, or for its second of colours: said again a few times a second, until it rests.
  if (['working', 'done'].includes(pill.element.dataset.state) && !pillTimer)
    pillTimer = setTimeout(() => {
      pillTimer = null;
      sayPill();
    }, 400);
}
let pillTimer = null;

/** (0.6.603) A block « Compris » asking in the conversation lights the pill, as a proposal does. */
function takesAsked(activity) {
  if (!askingTakes || activity.proposing) return activity;
  return {
    ...activity,
    proposing:
      askingTakes.kind === 'remarks'
        ? { words: 'vos remarques' }
        : { question: askingTakes.question, take: askingTakes.takes?.[0] ?? null },
  };
}
/** (0.6.602) A take made: « Prise 184 créée », the pill lit for a second (moodix.css). */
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
  // (Said while one speaks: what follows is about it.)
  state.dictation?.atelier?.context?.(dictationContext());
  sayInput();
  sayAtelierMic();
}
/** (0.6.811) The page shown or the screen of the Studio changed: what was looked at is on the screen, or no longer. */
function sayLook() {
  const now = lookedOn();
  if (now === lookedShown) return;
  lookedShown = now;
  state.dictation?.atelier?.context?.(dictationContext());
  sayInput();
  sayAtelierMic();
}
/**
 * (0.6.811) The picture of what was looked at last, in a button of the dictation (`frame`: the pill's, the input's, one
 * node each, kept from one drawing to the next): in colours while it is on the screen, under a grey veil once it no
 * longer is (moodix.css, .conv-look.is-before); its bubble says which. Null when there is none to show.
 */
function lookPicture(frame) {
  if (!looked?.thumb && looked?.media !== 'audio') {
    delete frame.dataset.look;
    return null;
  }
  const key =[looked.thumb, looked.media, looked.take, lookedShown].join('|');
  if (frame.dataset.look === key) return frame;
  frame.dataset.look = key;
  frame.className = 'conv-look' + (looked.thumb ? '' : ' conv-dictate-sound') + (lookedShown ? '' : ' is-before');
  if (looked.thumb) {
    const picture = node('img', 'conv-dictate-picture');
    // (0.6.841) A picture that cannot be read (its take deleted elsewhere, its file gone): none, never a broken one.
    const of = looked;
    picture.onerror = () => {
      if (looked !== of) return;
      looked = { ...of, thumb: '' };
      sayInput();
      sayAtelierMic();
    };
    picture.src = looked.thumb;
    picture.alt = '';
    frame.replaceChildren(picture);
  } else frame.replaceChildren(icon('wave'));
  frame.title = lookedBubble(looked, lookedShown);
  return frame;
}
const pillLook = node('span', 'conv-look'),
  inputLook = node('span', 'conv-look');
/** (0.6.602) In the small window, « Joindre » is its « + » (the Chat keeps its picture). */
function sayAttach(windowed) {
  $('attach').querySelector('use')?.setAttribute('href', windowed ? '#i-plus' : '#i-image');
  // (0.6.712, planche ConvEtapes) Its name there: « Joindre un média ».
  $('attach').setAttribute('aria-label', windowed ? 'Joindre un média' : 'Joindre une image ou une vidéo');
}
const dictationContext = () =>
  lookedShown && Number.isInteger(looked?.take)
    ? { key: 'take:' + looked.take, label: `Prise ${looked.take}`, take: looked.take }
    : null;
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
  prompt.placeholder = windowWords ?? chatPlaceholder;
  // The picture of what is looked at, stuck to the microphone of the input (moodix.css). (0.6.811) In the page Chat
  // too (it had none there), under its veil; a node of its own, for its bubble.
  const mic = $('dictate'),
    picture = lookPicture(inputLook);
  mic.classList.toggle('has-look', Boolean(picture));
  if (!picture) inputLook.remove();
  else if (picture.parentNode !== mic) mic.append(picture);
}
/**
 * (0.6.602) The dictation of the atelier: one button, the microphone and the case of what is looked at. (0.6.937) While
 * it listens, its wave of six bars in the place of the microphone; the bin and the time at the left of the capsule, in
 * the place of « Moodix AI »; nothing changes width. Clicked again, it sends; the bin cancels all. It never sends by
 * itself and never opens the conversation.
 */
function sayAtelierMic() {
  const atelier = state.dictation?.atelier,
    phase = atelier?.state?.() ?? 'idle',
    listening = phase === 'listening' || phase === 'starting',
    writing = phase === 'writing';
  if (listening) {
    const levels = atelier.levels?.() ?? [];
    for (let at = 0; at < 6; at++)
      micWave.children[at].style.height = Math.round(4 + 14 * Math.min(1, levels.at(-1 - at) ?? 0)) + 'px';
  }
  if (listening || writing) {
    const time = clock(atelier.seconds?.() ?? 0);
    if (dictateClock.textContent !== time) dictateClock.textContent = time;
  }
  // (0.6.811) In colours while it is on the screen, under a grey veil once it no longer is; its own bubble. (0.6.937)
  // An empty case when nothing is: the capsule keeps its width.
  // (0.6.906) What leaves is taken away and what comes is put in its place, the rest untouched (`put`).
  put(atelierMic, [listening ? micWave : micIcon, lookPicture(pillLook) ?? emptyCase]);
  // (Greyed with why when it cannot start: no model of the dictation, another dictation under way.)
  const why = !atelier ? 'La dictée n’est pas disponible ici.' : listening || writing ? '' : (atelier.why?.() ?? ''),
    words = writing ? 'Transcription…' : listening ? 'Envoyer' : 'Dicter',
    tip = writing ? words : listening ? 'Envoyer ce que vous venez de dire à Moodix AI' : 'Dicter à Moodix AI';
  atelierMic.setAttribute('aria-label', words);
  // (Its bubble: help-tips.mjs takes the title; written only when it changes.)
  if (atelierMic.dataset.tip !== (why || tip)) atelierMic.title = why || tip;
  atelierMic.setAttribute('aria-disabled', String(Boolean(why) || writing));
  atelierMic.classList.toggle('is-listening', listening);
  atelierTrash.hidden = !(listening || writing);
  pill.element.hidden = listening || writing;
  corner.classList.toggle('is-dictating', listening || writing);
  // (Its wave moves while it listens.)
  if (listening && !waving) {
    waving = true;
    requestAnimationFrame(function wave() {
      if (state.dictation?.atelier?.state?.() !== 'listening') return void (waving = false);
      sayAtelierMic();
      setTimeout(() => requestAnimationFrame(wave), 80);
    });
  }
}
let waving = false;
atelierMic.onclick = async () => {
  const atelier = state.dictation?.atelier;
  if (!atelier) return notice('La dictée n’est pas disponible ici.');
  const phase = atelier.state(),
    why = phase === 'idle' ? (atelier.why?.() ?? '') : '';
  // (Greyed, it still answers: why, at its click.)
  if (why) return notice(why);
  if (phase === 'listening') {
    const result = await atelier.send();
    sayAtelierMic();
    const text = dictatedText(result);
    if (!text) return;
    // (Sent as a message of the conversation; the small window is not opened.)
    await sendMessage({ preventDefault() {}, answer: text });
    return;
  }
  if (phase !== 'idle') return;
  let seen = '';
  try {
    seen = localStorage.getItem(TIP_KEY) ?? '';
  } catch {
    // (Shown each time without the browser's storage.)
  }
  if (!seen) showAtelierTip();
  await atelier.start(dictationContext());
  sayAtelierMic();
};
atelierTrash.onclick = () => {
  state.dictation?.atelier?.cancel?.();
  sayAtelierMic();
};
state.dictation?.watch?.(() => sayAtelierMic());
/** (0.6.602) The first time only: what the dictation of the atelier does, and « Compris ». */
function showAtelierTip() {
  const bubble = node('div', 'conv-tip glass-menu');
  bubble.setAttribute('role', 'dialog');
  bubble.setAttribute('aria-label', 'La dictée');
  const ok = node('button', 'conv-tip-ok', 'Compris');
  ok.type = 'button';
  ok.onclick = () => {
    try {
      localStorage.setItem(TIP_KEY, 'seen');
    } catch {
      // (Shown again next time.)
    }
    bubble.remove();
    atelierMic.focus?.({ preventScroll: true });
  };
  bubble.append(node('p', 'conv-tip-text', TIP), ok);
  corner.append(bubble);
}
sayAtelierMic();
// The head of the small window: « Ouvrir dans Chat », « Réduire »; (0.6.893) the name of the conversation is in the
// bar, its head is all for moving it.
// (0.6.841) « Ouvrir dans Chat » over the window of a media: that window closes first, the Chat is the page.
$('conv-to-chat').onclick = () => {
  assetsUI.closeWindow();
  void closeChat().then(() => showChat());
};
$('conv-fold').onclick = () => void closeChat({ refocus: true });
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
  const before = host === chatHome ? $('chat-scrim') : null,
    area = $('chat-area'),
    top = area.scrollTop,
    held = panel.contains(document.activeElement) ? document.activeElement : null;
  let moved = false;
  if (typeof host.moveBefore === 'function') {
    try {
      host.moveBefore(panel, before);
      moved = true;
    } catch {
      // (Refused: moved as below.)
    }
  }
  if (!moved) host.insertBefore(panel, before);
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
  for (const part of [document.querySelector('.workspace'), $('top-fil'), document.querySelector('.top-places'), $('settings-open')])
    part.inert = open;
  if (!open && state.view === 'chat') void closeChat();
}
if (typeof MutationObserver === 'function') {
  new MutationObserver(() => {
    takeOpened();
    // (What is looked at is on the screen while its window shows it, and no longer once it closes; from the Chat,
    // Moodix AI itself comes and goes with it.)
    sayPill();
  }).observe(mediaDialog, { attributes: true, attributeFilter: ['open'] });
  // (The Chat made the page, the small window folded by any way: back in the page.)
  new MutationObserver(hostChat).observe(document.body, { attributes: true, attributeFilter: ['data-chat'] });
}
// (0.6.920, son retour du 14/12) A take open: a press on the bar of Moodix closes it, as a press beside its window does
// (settings-controls.mjs, dismissSettingsOnOutsideClick: pressed and released there, never the second click of a double
// one), but on Moodix AI, which stays in reach over it, and on a notice.
{
  const kept = target => target?.closest?.('#top-agent, #notice, #first-launch');
  let pressed = false;
  $('top').addEventListener('pointerdown', event => {
    pressed = mediaDialog.open && !kept(event.target);
  });
  $('top').addEventListener('click', event => {
    if (pressed && mediaDialog.open && event.detail < 2 && !kept(event.target)) mediaDialog.close();
    pressed = false;
  });
}
/** (0.6.602) The small window opened (or folded): its head, its « + », its words, its failure seen. */
function windowOpened(open) {
  $('conv-head').hidden = !open;
  sayAttach(open);
  hostChat();
  if (open) {
    // (0.6.711, planche ConvPastille) 8 px under the pill.
    convWindow.place(Math.round(($('agent-open')?.getBoundingClientRect?.().bottom ?? 54) + 8));
    seenFailure = state.studio?.activity?.()?.failure?.text ?? seenFailure;
  }
  sayInput();
  sayPill();
}
// ------------------------------------------------------------------ (0.6.603) l'atelier, étape 3: « Compris »
// What Moodix AI understood before a creation it set in the Studio, in the small window, in place of its receipt
// (compris.mjs; the page Chat keeps its receipt, moodix.css). Its settings are those of the Studio, which it changes.
const comprisShown = new Set();
/** « Lancer directement »: the setting « lancer seules » of Paramètres for that kind; a sound always asks. */
function autoOf(kind) {
  if (kind === 'image') return { on: state.generation?.autoAllow === true, tip: 'Pour toutes vos créations' };
  if (kind === 'video') return { on: state.generation?.autoAllowVideos !== false, tip: 'Pour toutes vos créations' };
  const off = kind === 'audio' ? 'Un son demande toujours votre accord.' : 'Elle demande toujours votre accord.';
  return { on: false, off };
}
/** Switched in a block: the same data as Paramètres; it counts from the next creation, never stops what runs. */
async function setAuto(kind, on) {
  try {
    const saved = await (await api('auto-launch', { media: kind, on })).json();
    if (saved.generation) state.generation = saved.generation;
    if ($('generation-auto')) $('generation-auto').checked = state.generation?.autoAllow === true;
    if ($('generation-auto-video')) $('generation-auto-video').checked = state.generation?.autoAllowVideos !== false;
  } catch (error) {
    notice(error.message);
  }
  for (const entry of comprisShown) entry.block.update({ auto: autoOf(entry.kind) });
}
function comprisFor({ view, request, words }) {
  const kind = request.mediaType || 'image',
    entry = { kind, live: true, said: '' };
  entry.block = setupCompris({
    node,
    icon,
    words: words || request.call?.function?.arguments?.prompt || 'Une création dans le Studio',
    question: request.question || '',
    auto: autoOf(kind),
    onSetting: (key, value) => {
      state.studio?.setProposalSetting?.(key, value);
      sayCompris();
    },
    onAuto: on => void setAuto(kind, on),
    onCancel: () => state.studio?.decline?.(),
    onValidate: () => void state.studio?.go?.(),
    onStop: () => state.studio?.stopQueue?.(),
  });
  const receipt = view.generations.lastElementChild;
  view.generations.insertBefore(entry.block.element, receipt ?? null);
  comprisShown.add(entry);
  const done = () => {
    entry.live = false;
    comprisShown.delete(entry);
  };
  return {
    waiting: proposal => {
      entry.block.update({
        state: proposal?.question || request.question ? 'question' : 'waiting',
        settings: state.studio?.proposalSettings?.() ?? [],
        auto: autoOf(kind),
      });
      entry.said = '';
    },
    running: () => entry.block.update({ state: 'running', fraction: null, step: '' }),
    progress: (step, fraction) =>
      entry.block.update({
        state: 'running',
        step: [step, Number.isFinite(fraction) ? Math.round(fraction * 100) + ' %' : ''].filter(Boolean).join(' · '),
        fraction,
      }),
    finished: result => {
      entry.block.update({
        state: result?.denied ? 'declined' : result?.record ? 'done' : 'failed',
        why: result?.failed ? String(result.failed) : '',
      });
      done();
    },
    failed: why => {
      entry.block.update({ state: why ? 'failed' : 'stopped', why });
      done();
    },
  };
}
/** The settings of the blocks that wait follow the Studio (a choice made there, or in their menu). */
function sayCompris() {
  const settings = state.studio?.proposalSettings?.() ?? [],
    said = JSON.stringify(settings);
  for (const entry of comprisShown) {
    if (!['waiting', 'question'].includes(entry.block.state) || entry.said === said) continue;
    entry.said = said;
    entry.block.update({ settings });
  }
}
/**
 * (0.6.710, Léo le 05/12 : « ça n'a rien à faire dans le studio », planches ConvPastille, ConvEtapes) A film or a suite
 * asked in the small window of the Studio: laid on the bobine open by the passage the field of the fil had until
 * 0.6.643 (montage.mjs, arrange : /api/montages/arrange), in a block « Compris » of the conversation: the request, its
 * ring and « Arrêter » while Moodix AI writes the takes (the pill says « Écrit les prises »); then what it laid,
 * folded, and « 9 prises créées » under it. Nothing is generated: « Créer » waits in the Studio. The result of the
 * call says where the takes are (filmSent), and its receipt shows it in the page Chat.
 */
const WORKING = { loading: 'Le modèle se charge…', waiting: 'Attend la fin en cours' };
function filmHere({ view, request, kept, talkId }) {
  const reel = state.studio.bobine(),
    bobine = reel.state().montage,
    block = setupCompris({
      node,
      icon,
      words: request,
      auto: { hidden: true },
      onStop: () => reel.stopArranging(),
    }),
    step = said => block.update({ state: 'running', fraction: null, step: said });
  kept.content = JSON.stringify(
    filmSent(request, { project: state.projectId || 'inbox', id: bobine.id, name: bobine.name }),
  );
  view.generations.append(block.element);
  step('Écrit les prises');
  const after = line => {
    block.element.after(line);
    scrollToBottom();
  };
  void reel
    .arrange(request, {
      onStatus: status => {
        step(WORKING[status] ?? 'Écrit les prises');
        sayPill();
      },
    })
    .then(outcome => {
      // (Its receipt too, for the page Chat, once its bobine is kept: the small window shows the block in its place.)
      if (outcome.bobine) showFilm(view, kept, talkId);
      if (outcome.stopped) return block.update({ state: 'stopped' });
      if (outcome.problem || !(outcome.count || outcome.filled)) {
        const why = outcome.problem || firstWords(outcome.say) || 'Moodix AI n’a rien posé.';
        block.update({ state: 'failed', why });
        return after(doneLine({ node, icon: null, text: why, failed: true }));
      }
      const made = [
        outcome.count ? `${outcome.count} ${outcome.count > 1 ? 'prises créées' : 'prise créée'}` : '',
        outcome.filled ? `${outcome.filled} ${outcome.filled > 1 ? 'textes écrits' : 'texte écrit'}` : '',
      ]
        .filter(Boolean)
        .join(' · ');
      block.update({ state: 'done', words: filmSummary({ say: outcome.say, count: outcome.count }) });
      const line = doneLine({ node, icon, text: made });
      // (What was adjusted as it was laid, in its bubble.)
      if (outcome.notes?.length) line.title = outcome.notes.join('\n');
      after(line);
      done = { text: made, at: Date.now() };
      sayPill();
      setTimeout(sayPill, DONE_MS + 30);
    })
    .finally(() => sayPill());
  sayPill();
}
/** The first sentence of `text`, for a line. */
const firstWords = text => String(text ?? '').trim().split(/(?<=[.!?…])\s/)[0] ?? '';
/**
 * (0.6.603) A block « Compris » that asks (remarks about several takes, a doubt between two): drawn in the conversation
 * with the pictures of those takes; its answer, as the model reads it. The pill lights meanwhile.
 * (0.6.943) Declined under a status of its own: « cancelled » is a creation stopped, whose words a large model is not
 * given (lib/model-wording.mjs, ORDERED).
 */
let askingTakes = null;
async function askTakes({ view, request, signal }) {
  const runs = await projectTakes().catch(() => []),
    byTake = new Map();
  for (const run of runs)
    for (const output of run.outputs ?? [])
      if (Number.isInteger(output.take))
        byTake.set(output.take, { thumb: output.thumbUrl || output.previewUrl || '', media: run.mediaType || 'image' });
  askingTakes = request;
  sayPill();
  try {
    const answer = await new Promise(resolve => {
      const block =
        request.kind === 'remarks'
          ? setupRemarks({
              node,
              items: request.items.map(item => ({ ...item, ...byTake.get(item.take) })),
              onAnswer: resolve,
            })
          : setupChoice({
              node,
              question: request.question,
              takes: request.takes.map(take => ({ take, ...byTake.get(take) })),
              onAnswer: resolve,
            });
      view.generations.append(block.element);
      const gone = () => block.answer(request.kind === 'remarks' ? false : null);
      signal?.addEventListener?.('abort', gone, { once: true });
      scrollToBottom();
    });
    if (request.kind === 'remarks')
      return answer.validated
        ? { status: 'validated', items: answer.items, message: 'L’utilisateur a validé : agis selon ces lignes.' }
        : {
            status: 'not_validated',
            message: 'L’utilisateur a annulé : ne fais rien de ces remarques, demande-lui ce qu’il veut.',
          };
    return Number.isInteger(answer.take)
      ? { status: 'chosen', take: answer.take, message: `L’utilisateur a choisi la prise ${answer.take}.` }
      : { status: 'not_chosen', message: 'L’utilisateur n’a pas choisi.' };
  } finally {
    askingTakes = null;
    sayPill();
  }
}
state.corner = {
  askTakes,
  compris: comprisFor,
  film: filmHere,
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

try {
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
  // (Rust server) Its turns led by it, its state said on its fil: followed instead of asked every second.
  state.tours = initial.tours === true;
  if (state.tours) {
    // Refused with its key, the server started again: its new key taken (serverRestarted), the fil goes on.
    state.fil = setupFil({
      cle: () => state.token,
      onTrou: () => void refreshStatus(),
      onRefus: () => (state.updating || state.closingApp ? Promise.resolve(false) : serverRestarted()),
    });
    state.fil.ecouter('etat', status => void refreshStatus(status));
    state.fil.ecouter('conversation', ({ id, revision }) => {
      if (Number.isInteger(revision)) (state.revisions ??= new Map()).set(id, revision);
      // Written by the server, not by this page: the list learns of it (a reload comes back to it, rememberTab).
      if (!(state.historyItems ?? []).some(item => item.id === id)) void refreshHistory().catch(() => {});
    });
    suivreLesAvis(state.fil);
  }
  // (0.6.591) The first launch under way at an earlier launch (« open »), and the room kept, which it shows.
  state.setup = initial.preferences?.setup ?? '';
  state.roomPreferences = { room: initial.preferences?.room, watermark: initial.preferences?.watermark };
  state.version = initial.version || '';
  tabLine();
  // The configuration is known: the page of the first launch may show (updateControls).
  state.booted = true;
  if (initial.version) $('settings-version').textContent = initial.version;
  void checkUpdates();
  // The room and the watermark kept (Paramètres › Interface), on the page from the start.
  interfaceUI.load(initial.preferences?.room, initial.preferences?.watermark);
  state.saveHistory = initial.preferences?.saveHistory === true;
  // (0.6.601) The bar and its right part are known now (the server's answer): shown at once in the window of Moodix,
  // where the pieces of the home come as they are ready (piecesReady). The first launch is shown alone, whole.
  performance.mark?.('moodix:bootstrap');
  updateControls();
  piecesReady(...(state.setupOpen ? PIECES : ['barre', 'capsule']));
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
  if (!(await state.recovery.resumeTab())) welcomeInLastProject();
  // A creation being made in another conversation: followed there, the miniature shows it (0.6.82).
  await state.recovery.followElsewhere();
  if (initial.warning) notice(initial.warning);
  contextMeter.schedule();
  updateControls();
  // (0.6.601) The fil and the message box: the home is usable, without waiting for the Studio read ahead (below), the
  // recent conversations or the model. Then the recent ones, their pictures there.
  piecesReady('fil', 'saisie');
  void recentReady();
  // The Studio read ahead: drawn whole the first time it comes on screen.
  void firstScreens();
} catch (error) {
  // Nothing is left waiting: each action then says itself what it could not do.
  tokenKnown();
  notice(error.message);
  updateControls();
  screensReady();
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
 * as it comes, in 0.5 s and 8 px from below (moodix.css), and takes the page as usable once the first four are there;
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
  shown: () => !$('welcome').hidden && document.body.dataset.view === 'chat',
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
  attributeFilter: ['data-view'],
});
new MutationObserver(() => promptExamples.refresh()).observe(document.documentElement, {
  attributes: true,
  attributeFilter: ['data-montre', 'data-scene'],
});
followWelcome();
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
setupReferencePicker({
  input: $('prompt'),
  host: document.body,
  anchor: $('chat-form'),
  node,
  references: projectReferences,
  onPick: (item, typed) => {
    const box = $('prompt'),
      written = withReference(box.value, item.label, typed.start, box.selectionStart ?? box.value.length);
    box.value = written.text;
    box.setSelectionRange?.(written.caret, written.caret);
    resizePrompt();
  },
});
setupReferencePeek({
  root: $('messages'),
  page: document,
  node,
  lookup: number => projectReferences().find(item => item.reference === number) ?? null,
});
// An error nobody caught: said in a notice instead of a button that does nothing.
setupUnexpectedErrors({ notice, quiet: () => state.updating || state.closingApp });
setInterval(() => {
  if (!document.hidden && !state.tours) refreshStatus();
}, 1200);
document.addEventListener('visibilitychange', () => {
  document.documentElement.dataset.pageHidden = String(document.hidden);
  if (!document.hidden) refreshStatus();
});
