/**
 * Repartir du dernier message (« Régénérer », « Modifier »), et ce qui débloque un message resté sans réponse.
 */
import { leavingQuestion } from '../../detached-takes.mjs';
import { DICTATING } from '../../dictation.mjs';
import { beforeSending } from '../../model-ready.mjs';
import { memoryOf } from '../../parametres/llm/modele.mjs';
import { withoutCopies } from '../../session-copies.mjs';
import { lastExchange } from '../../transcript.mjs';
import { blocageDit } from '../demandes/blocage.mjs';
import { savedUser } from '../fil/relire.mjs';

export function repartir(axolithe) {
  const {
    $, state, api, notice, demander, busyHere, shownHere, mayBeginBeside, persistConversation, updateControls, readAgain,
    noterGardee, holderOf, remettreDansLaSaisie, redessiner, openSettings, llmServerId, activeModel, keepSettings,
    refreshStatus, answering, noterRevision,
  } = axolithe;
  /**
   * Repart du dernier message de l'utilisateur : renvoyé tel quel (« Régénérer »), ou repris dans la saisie (« Modifier »). Ce que la
   * conversation en garde, le serveur seul le décide et l'enregistre (axolithe-boucle, conduite/repartir.rs) : ici, ce qui retient le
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
    if (resend) return void axolithe.sendMessage({ preventDefault() {}, refaire: message });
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
    axolithe.contextMeter.schedule();
    if (shownHere(talkId)) $('prompt').focus();
  }
  /** La conversation telle que le serveur la garde quand on repart de son dernier message : il n'est pas dans le fil, il part ou il attend dans la saisie. */
  function repartie(talkId, { messages, revision }) {
    const talk = holderOf(talkId);
    if (Number.isInteger(revision)) noterRevision(talkId, revision);
    talk.messages = messages.slice(0, -1);
    talk.archiveSnapshot = { messages, incomplete: true };
  }
  /** Ce qui manque pour qu'un message parte (model-ready.mjs), dit là où il se règle. */
  function ceQuiManque({ said, tab }) {
    notice(said);
    openSettings();
    axolithe.settingsTabs.select(tab);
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
        axolithe.settingsTabs.select('application');
        axolithe.settingsPages.open('application', 'journaux', { focus: true });
      },
      nouvelle: () => void axolithe.autreConversation(),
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
    if (!tour && resteSeul(id) && !state.demandes?.bloquee(id)) bloquer(id, bloque?.fin ?? { erreur: 'Axolithe n’a pas répondu.' });
  }
  return { takeBack, repartie, ceQuiManque, bloquer, sansReponse };
}
