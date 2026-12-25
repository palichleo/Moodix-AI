/**
 * Une prise supprimée part de partout dans le Studio.
 */
import { forgetCitedTakes } from '../../cited-takes.mjs';

export function retirer(studio) {
  const { etat, api, notice, onRemoved, refresh, render, conversation, kept, drafts, leftDrafts } = studio;
  /** (0.6.300) The cases of these drafts (one a mode) that hold the take `id`, emptied: whether one was. */
  function withoutTake(set, id, outputIndex) {
    let found = false;
    for (const draft of Object.values(set ?? {}))
      for (const list of Object.values(draft?.inputs ?? {}))
        (list ?? []).forEach((input, index) => {
          if (input?.source?.output !== id || (outputIndex !== undefined && (input.source.index ?? 0) !== outputIndex)) return;
          list[index] = null;
          found = true;
        });
    return found;
  }
  /**
   * A take leaves its conversation (its file stays in output): the one deletion of the page, that of
   * the Sortie and of the Pellicule (0.6.147, take-delete.mjs). Whether it went: refused, it says why.
   */
  async function remove(record) {
    return (await removeAll([record])).length === 1;
  }
  /**
   * (0.6.623) Several takes leave their conversations (« Supprimer » of the choice of the Archives): each by the same
   * deletion, the Studio read again once at the end. Resolves with those that went; a refusal stops there, said.
   */
  async function removeAll(records) {
    const gone = [];
    try {
      for (const record of records) {
        await forgetTake(record);
        gone.push(record);
      }
      if (gone.length) {
        await refresh();
        // A take deleted here leaves the settings in hand as they are (not those of the take before it).
        studio.settledHere();
      }
    } catch (error) {
      notice(error.message);
    }
    render();
    return gone;
  }
  /**
   * (0.6.623) A take gone from the server, then from what the page held of it. Thrown when the server refuses it; once
   * it is gone, what goes wrong after is said, the take gone all the same.
   */
  async function forgetTake(record) {
    const where = record.conversationId ?? conversation(), index = record.outputIndex;
    // A creation of another conversation of the project leaves that conversation.
    await api('studio/delete', { id: record.id, conversationId: where, ...(index !== undefined ? { outputIndex: index } : {}) });
    onRemoved(record);
    try {
      // A later reply of the chat that names it no longer draws it from what was read before.
      forgetCitedTakes();
      const matches = take => take?.id === record.id && (index === undefined || (take.outputIndex ?? 0) === index);
      if (matches(etat.extending)) etat.extending = null;
      if (matches(etat.finishing?.record)) etat.finishing = null;
      for (const key of Object.keys(kept)) {
        if (!matches(kept[key])) continue;
        delete kept[key];
        if (etat.pinned === record.id) etat.pinned = null;
      }
      for (const key of Object.keys(etat.looked?.kept ?? {})) if (matches(etat.looked.kept[key])) delete etat.looked.kept[key];
      // (0.6.300) Nor anything else of it. Looked at (« Afficher dans le Studio »), it kept the Studio on it:
      // the next take of the Chat no longer chose the mode. Laid in a case (« Animer », « Modifier », dropped
      // there), its case stayed filled, and « Générer » sent a take that was gone, refused by the server.
      // (In the drafts in hand, in those the page goes back to after a look, in those of the other conversations.)
      // (Et dans ce que rendraient un refus, « Revenir », la prise de la bobine qui quitte le panneau.)
      const cotes = [etat.proposal?.avant, etat.proposal?.reprise?.avant, etat.reprise?.avant, etat.looked, etat.freeDraft].filter(Boolean);
      for (const cote of cotes) {
        if (matches(cote.extending)) cote.extending = null;
        if (matches(cote.finishing?.record)) cote.finishing = null;
      }
      const emptied = [drafts, etat.looked?.drafts, cotes.map(cote => cote.draft), ...[...leftDrafts.values()].map(left => left.drafts)].map(set =>
        withoutTake(set, record.id, index),
      );
      if (emptied[0]) notice('La prise supprimée a été retirée de sa case.');
      // (0.6.147) The newest take of a conversation left, whose Studio is kept as it was left: it comes
      // back so, not with the settings of the take before it (as settledHere does for the one in hand).
      const left = leftDrafts.get(where);
      if (left?.newest === record.id) {
        const { runs: remaining = [] } = await (await api(`gallery/${encodeURIComponent(where)}?images=0`)).json();
        // (0.6.583) Not one whose file was deleted by hand: the Sortie no longer shows it.
        left.newest =
          remaining.find(run => run.conversationId === where && !run.gone)?.id ?? null;
      }
    } catch (error) {
      notice(error.message);
    }
  }
  return { remove, removeAll };
}
