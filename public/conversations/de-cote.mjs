/**
 * Les conversations mises de côté : quittées pendant qu'une réponse ou une création y continue, leur page reste vivante
 * (`state.asides`) et revient comme elle était.
 */
import { UNTITLED } from './registre.mjs';

export function conversationsDeCote(axolithe) {
  const {
    $, state, demander, asideOf, workIn, allAsides, keepDraft, shownHere, titleOf, rememberConversation,
    setConversationTitle,
  } = axolithe;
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
   * The conversation on screen is left while its work goes on: set aside as it is, alive. `force`: without
   * a work of it (0.6.103: without the history, the one shown leaving for the one set aside).
   */
  function setAside(force = false) {
    // (21/12) Sa création, ou la réponse qu'Axolithe y écrit (workIn).
    if (!state.conversationId || (!force && !workIn(state.conversationId))) return false;
    // One set aside before (its work over) leaves the page, saved as it was; what was being written in it comes back
    // when it is opened again (0.6.88: it went with it). (21/12) Plusieurs à la fois : seules celles que plus rien ne
    // retient partent ; celle où Axolithe répond encore, ou une création se fait, reste avec sa page vivante.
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
   * (21/12) Seulement celles que plus rien ne retient : une conversation où Axolithe répond encore reste.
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
  return { setAside, pruneAsides, asideMayGo, lostAsides, mayBeginBeside, asideAtStake, dropAside, takeBackAside };
}
