/**
 * Ce qui s'écrit dans la saisie de chaque conversation : gardé quand on la quitte, rendu quand on y revient.
 */
import { savedUser } from '../chat/fil/relire.mjs';

/**
 * Where the draft of a conversation is kept: its identifier; one not begun yet, by its project, given
 * to the next one begun there (0.6.88: written in a new conversation while another worked, it was
 * lost when the miniature brought the user back).
 */
export function leftKey(id, projectId) {
  return id || `new:${projectId || 'inbox'}`;
}

export function brouillons(axolithe) {
  const { $, state, shownHere, renderAttachments, updateControls, asideOf } = axolithe;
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
  function remettreDansLaSaisie(talkId, { text = '', images = [], videos = [], colles = [] }, ici = shownHere(talkId)) {
    // Ce qui y avait été collé le reste.
    axolithe.colles?.reprendre(colles);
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
        colles: rendus.flatMap(asked => asked.colles ?? []),
      },
      ici,
    );
  }
  /** What the message box of the conversation shown holds, as keepDraft keeps it. */
  function shownDraft() {
    return { id: state.conversationId, projectId: state.projectId, text: $('prompt').value, images: state.images, videos: state.videos };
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
  return { keepDraft, remettreDansLaSaisie, rendreLesMessages, draftLeft, brouillonDuProjetRetire };
}
