/**
 * Une page qui en remplace une autre (une mise à jour, « Redémarrer », un serveur relancé) : ce que la première laisse, ce que
 * la suivante reprend.
 */
import { pasParti } from '../chat/remettre.mjs';
import { brouillonsAilleurs, brouillonsDeRetour, compactSession, placeDuFil, remettreLaPlace } from '../fenetre/reprise.mjs';
import { thinkingLevel } from '../model-choice.mjs';
import { TAB } from '../page/serveur.mjs';
import { closedCalls } from '../transcript.mjs';
import { UNTITLED } from './registre.mjs';

export const RESUME = 'axolithe.reprise';

/** Les images d'un brouillon sans le fichier donné, qui ne s'écrit pas : leur copie, comme après « Redémarrer ». */
const sansFichier = images => (images || []).map(({ source, ...image }) => image);

export function restauration(axolithe) {
  const {
    $, state, api, notice, allAsides, showStudio, showLibrary, openChat, openSettings, renderTranscript, turnActions,
    unsentNote, sansReponse, setConversationTitle, tabLine, renderAttachments, updateControls, renderHistory, scrollToBottom,
    suivreCelleQuiSeFait, offerDetached, loadConversation, noterRevision,
  } = axolithe;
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
      images: sansFichier(state.images),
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
      prise = axolithe.assetsUI.shownTake();
    return {
      messages: state.messages,
      archiveSnapshot: state.archiveSnapshot,
      conversationId: state.conversationId,
      conversationInstructions: state.conversationInstructions,
      prompt: $('prompt').value,
      images: sansFichier(state.images),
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
          images: sansFichier(aside.draft?.images),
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
        if (record) await axolithe.assetsUI.viewOutput(record, page.prise.index ?? 0);
      }
      if (page.chat) openChat();
      if (page.reglages) {
        openSettings();
        axolithe.settingsTabs.select(page.reglages.onglet);
        axolithe.settingsPages.open(page.reglages.onglet, page.reglages.page);
      }
    } catch {
      // La conversation et les brouillons sont déjà là.
    }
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
      // (`aside` : la session gardée par un Axolithe d'avant, qui n'en gardait qu'une.)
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
    if (saved.conversationId && Number.isInteger(saved.revision)) noterRevision(saved.conversationId, saved.revision);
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
    axolithe.contextMeter.schedule();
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
  /** La session telle qu'elle est à l'instant, donnée au serveur qui vient de prendre la suite. */
  function rendreLaSession(token, session, restarted = false) {
    return fetch('/api/updates/session', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', 'X-Axolithe-Tab': TAB },
      body: JSON.stringify({ session, restarted }),
    });
  }
  /** La page suivante vient à la place de celle-ci. */
  function rechargerApres() {
    state.updateReload = true;
    location.reload();
  }
  return { keepForReload, sessionOfPage, reprendreLEndroit, restoreUpdate, resumeAfterRestart, rendreLaSession, rechargerApres };
}
