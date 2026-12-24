/**
 * L'historique : une conversation enregistrée, à la révision que la page a lue ; relue quand une autre fenêtre ou le serveur l'a
 * écrite ; son nom, et la liste que la barre montre.
 */
import { savedUser } from '../chat/fil/relire.mjs';
import { estUneNote } from '../chat/remettre.mjs';
import { withoutCopies } from '../session-copies.mjs';
import { closedCalls, STUDIO_LINE } from '../transcript.mjs';
import { untitled } from './registre.mjs';

/** The conversation open last, kept by the browser: its project is the one of the next launch. */
export const LAST_CONVERSATION = 'moodix.lastConversation';

export function enregistrement(moodix) {
  const {
    $, state, api, notice, tourVivant, asideOf, updateControls, holderOf, turnOf, workIn, keepDraft, shownHere, answering,
    renderAttachments, noterRevision,
  } = moodix;
  let historyWrite = Promise.resolve();
  /** La fin de ce que l'historique est en train d'écrire. */
  const historiqueEcrit = () => historyWrite;
  /** What the bar says of the projects and the conversations, the panel open included (project-navigation.mjs). */
  function renderHistory() {
    moodix.projectUI.render();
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
      moodix.projectUI.render();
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
      if (state.disablingHistory) await historiqueEcrit();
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
  function rememberConversation(id) {
    // Une maquette ouverte vit avec la sienne.
    moodix.assetsUI.quitterLaMaquette(id);
    try {
      if (id) localStorage.setItem(LAST_CONVERSATION, id);
      else localStorage.removeItem(LAST_CONVERSATION);
    } catch {
      // Without the browser's storage, the next launch is in « Default project ».
    }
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
          void moodix.projectUI.refresh().catch(error => notice('Projets indisponibles : ' + error.message));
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
        moodix.projectUI.sync();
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
      moodix.dropAside(id);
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
      noterRevision(id, record.revision);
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
      const views = moodix.rerender(id, { live });
      if (live) void moodix.followServerTurn(id, live, views);
      setConversationTitle(record.title);
      if (dit)
        notice(
          'Cette conversation a changé dans un autre onglet : elle a été rechargée.' +
            (written ? ' Ce que vous écriviez est resté dans la zone de saisie.' : ''),
        );
      // As when it is opened: the takes of this tab that the copy of the other no longer names, said with « Les remettre ».
      void moodix.suivreCelleQuiSeFait(id);
      void moodix.offerDetached(id);
    } catch (error) {
      if (dit) notice(error.message);
    }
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
  /** La conversation `id` dessinée de nouveau, telle que la page l'a ; mise de côté, à son retour. */
  function redessiner(id) {
    const aside = asideOf(id);
    if (aside) aside.redraw = true;
    else if (state.conversationId === id) moodix.rerender(id);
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
  return {
    historiqueEcrit, renderHistory, setConversationTitle, nameConversation, refreshHistory, changePreferences,
    rememberConversation, noterGardee, dejaGardee, persistConversation, readAgain, saveBeforeLeaving, redessiner,
    ecriteAuServeur,
  };
}
