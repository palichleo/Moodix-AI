/**
 * Ouvrir une conversation, en commencer une : celle qu'on quitte est enregistrée, ou mise de côté si elle travaille.
 */
import { savedUser } from '../chat/fil/relire.mjs';
import { estUnSousAgent } from '../chat/sous-agents.mjs';
import { closedCalls } from '../transcript.mjs';
import { leftKey } from './brouillons.mjs';
import { LAST_CONVERSATION } from './enregistrer.mjs';
import { UNTITLED } from './registre.mjs';

export function ouverture(axolithe) {
  const {
    $, state, api, notice, demander, tourVivant, unsentNote, scrollToBottom, updateControls, saveBeforeLeaving, pruneAsides,
    asideOf, workIn, asideMayGo, lostAsides, setAside, keepDraft, takeBackAside, rerender, turnActions, renderAttachments,
    answering, draftLeft, rememberConversation, noterGardee, renderTranscript, sansReponse, setConversationTitle,
    suivreCelleQuiSeFait, offerDetached, followServerTurn, remettreDansLaSaisie, noterRevision,
  } = axolithe;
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
    axolithe.projectUI.render();
  }
  /**
   * The Chat in place of the Pellicule, for a conversation opened or begun from there (the Studio on
   * screen stays): as by its tab, the background of the rail goes under « Chat ».
   */
  function leaveLibrary() {
    if (state.view === 'studio') return;
    state.view = 'chat';
    axolithe.tabLine();
  }
  async function loadConversation(id, { behind = false } = {}) {
    // (0.6.907, Léo le 13/12 : « il faut pas que ça nous change… dans les archives ») `behind`: asked from the window of
    // a take, for what is done there: the page behind it stays where it is, the Archives too.
    const leave = behind ? () => {} : leaveLibrary;
    // Any conversation opens while a work goes on (0.6.81): the one it goes on in is set aside, alive.
    if (!state.projectWorking && !state.preparing && !state.loadingHistory && id === state.conversationId) {
      leave();
      axolithe.projectUI.render();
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
    let setNow = false,
      aLacher = null;
    // Where what is written in the one shown is kept, if it is left (keepDraft).
    const from = leftKey(state.conversationId, state.projectId);
    try {
      // (22/12) L'autre s'ouvre sans attendre que celle-ci soit enregistrée : elle reste de côté, entière, jusqu'à ce qu'elle
      // le soit (retainsAside). Si elle ne peut pas l'être, l'avis le dit, et elle est toujours là quand on y revient.
      const quittee = state.conversationId,
        enregistree = saveBeforeLeaving(),
        attendue = Boolean(quittee) && state.historyDirty;
      if (attendue) aLacher = enregistree;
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
        axolithe.projectUI.render();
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
      noterRevision(id, record.revision);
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
      axolithe.citedTakes.forget();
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
      // L'autre montrée : enregistrée plus tôt, celle qu'on quitte passait encore pour la conversation montrée, et restait.
      void aLacher?.then(() => pruneAsides());
      updateControls();
      axolithe.contextMeter.schedule();
      // (Not from a panel opened meanwhile: the projects.)
      if (!document.activeElement?.closest?.('.panneau')) $('prompt').focus();
    }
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
      axolithe.contextMeter.schedule();
      // (Not from a panel opened meanwhile: the projects.)
      if (!document.activeElement?.closest?.('.panneau')) $('prompt').focus();
    }
  }
  return { welcomeInLastProject, loadConversation, autreConversation, newConversation };
}
