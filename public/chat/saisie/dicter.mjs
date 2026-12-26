/**
 * Une dictée du Chat : elle part à sa fin, et ses mots vont à sa conversation même quand on l'a quittée.
 */
import { withVideos } from '../../chat-videos.mjs';
import { thinkingLevel } from '../../model-choice.mjs';
import { copiesDe } from '../../tours.mjs';
import { textesColles } from './colles.mjs';
import { userContent } from './joindre.mjs';

export function dicteeDuChat(axolithe) {
  const { $, state, api, notice, lEnvoi, updateControls, asideOf, draftLeft, keepDraft, holderOf, storeAttachments, remettreDansLaSaisie } = axolithe;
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
      lEnvoi().retenu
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
   * dictation says its words then. What was typed and joined when it was sent, kept as its draft since, leaves with them:
   * `placer` puts them in it.
   */
  function dictatedAway(id, words, placer) {
    const item = (state.historyItems || []).find(entry => entry.id === id && !entry.parent);
    if (!id || !item || !state.saveHistory) return false;
    const aside = asideOf(id),
      { text = '', images = [], videos = [] } = aside?.draft ?? draftLeft(id) ?? {},
      sent = { text: placer(text), images, videos };
    if (aside) aside.draft = { text: '', images: [], videos: [] };
    void (async () => {
      try {
        const content = userContent(withVideos(sent.text, videos), await storeAttachments(images, id)),
          colle = axolithe.colles?.prendre(sent.text, sent.text) ?? [],
          message = { role: 'user', content, ...(colle.length ? { colle } : {}) };
        sent.colles = textesColles(sent.text, colle);
        const read = await (
          await api('tours', {
            conversationId: id,
            project: holderOf(id).projectId || item.projectId || 'inbox',
            message,
            copies: await copiesDe([message], { api, conversationId: id }),
            film: true,
            thinking: thinkingLevel(state.thinking),
          })
        ).json();
        if (read?.enAttente) state.arrivees.ajouter(read.enAttente);
      } catch (error) {
        remettreDansLaSaisie(id, sent);
        notice(`${error?.message || error} Votre dictée n’est pas partie : « ${words} ».`);
      }
    })();
    return true;
  }
  return { sendAfterDictation, dicteeGardee, dictatedAway };
}
