/**
 * L'envoi d'un message : ce qui le retient, ce qui part au serveur, et ce que devient le fil s'il n'aboutit pas.
 */
import { withVideos } from '../../chat-videos.mjs';
import { rangDe } from '../../memoire/fil.mjs';
import { beforeSending } from '../../model-ready.mjs';
import { withoutCopies } from '../../session-copies.mjs';
import { saysGo, saysYes } from '../../studio-explain.mjs';
import { conversationTitle } from '../../transcript.mjs';
import { savedUser } from '../fil/relire.mjs';
import { textesColles } from './colles.mjs';
import { archiveMessages, CREATION_VERBS } from '../tour.mjs';
import { userContent } from './joindre.mjs';

export function envoi(axolithe) {
  const {
    $, state, api, notice, partir, tourParLeServeur, shownHere, updateControls, sendAfterDictation, repondreEnMots,
    peutAttendre, mettreEnAttente, busyHere, turnOf, ceQuiManque, mayBeginBeside, holderOf, storeAttachments, dropUnsentNote,
    renderTranscript, userMessage, assistantMessage, beginTurn, titleOf, syncGenerating, turnActions, renderAttachments,
    scrollToBottom, modelLoading, toursUI, repartie, rendreLesMessages, remettreDansLaSaisie, unsentNote, keptByServer,
    redessiner, endTurn, readAgain, bloquer, worksOver, nameConversation, suivreLaSuite,
  } = axolithe;
  /**
   * (0.6.552) The answer to the question of Axolithe over « Générer »: a message of the conversation (it declines the proposal that waits, sendMessage; the model proposes again with it). (0.6.558, relecture B2)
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
    // Le démarrage n'a pas encore remis à l'écran la conversation gardée : le message part juste après, dans celle-là.
    if (!state.demarree) return void (state.envoiAttendu = true);
    // (0.6.558, relecture B2) The answer to a question of the Studio (answerQuestion): its words alone, not the box's.
    // `refaire` : le message que « Régénérer » renvoie (takeBack) ; la saisie n'y est pour rien non plus.
    const { refaire = null } = event,
      renvoye = refaire && savedUser(refaire),
      answer = renvoye ? renvoye.text : typeof event.answer === 'string' ? event.answer.trim() : null,
      origin = state.conversationId;
    // Its proposal gone, an answer that could not leave: back in the box of the Chat, or said, never lost in silence.
    // (Renvoyé, il est toujours dans le fil, sa réponse avec lui.)
    const unsent = () => {
      if (answer === null || refaire) return;
      if (shownHere(origin) && !$('prompt').value.trim()) {
        $('prompt').value = answer;
        updateControls();
      } else notice('Votre réponse n’est pas partie : « ' + answer + ' ».');
    };
    // (0.6.514) The arrow pressed while the dictation listens or writes in the box: it ends, and the message leaves
    // after it. Sent from elsewhere (« Reprendre la demande »): nothing, as before, while its words are to come.
    if (answer === null && state.dictation?.busy('chat'))
      return event.submitter === $('send') ? sendAfterDictation() : undefined;
    const question = answer === null ? state.demandes.question() : null;
    if (question?.saisie.mots) {
      if (question.entend()) return void repondreEnMots(question);
      // (Arrivée à l'instant, elle n'a pas été lue : ces mots partent comme avant elle, et avec une image ils ne partaient pas.)
      if (state.images.length || state.videos.length) return;
    }
    // (21/12) La vue d'un sous-agent ouverte : le message va à lui (sa boîte s'il travaille), jamais à Axolithe.
    if (answer === null && state.vueSousAgent?.ouverte()) {
      const text = $('prompt').value.trim();
      if (text) void state.vueSousAgent.envoyer(text);
      return;
    }
    // « Vas-y », « oui » : la création qu'Axolithe propose part, comme par son bouton. Payante, elle ne part que de lui.
    const proposee = state.demandes.enCours();
    if (answer === null && proposee?.demande.kind === 'creation' && !state.images.length && !state.videos.length) {
      const mots = $('prompt').value;
      if (saysGo(mots) || (saysYes(mots) && !proposee.demande.question)) {
        if (proposee.demande.payante) return notice('Une création payante part de son bouton, qui dit son prix.');
        $('prompt').value = '';
        updateControls();
        return proposee.bloc.accepter();
      }
    }
    // (21/12) Écrit pendant qu'Axolithe répond ici : le message attend au serveur (« EN ATTENTE ») et part avant sa
    // prochaine réponse, même en plein travail. Le texte seul : une image ou une vidéo attend la fin de la réponse.
    if (answer === null && peutAttendre()) return void mettreEnAttente();
    if (answer === null ? $('send').disabled : state.sendHeld) return;
    // (21/12) Axolithe répond ici, ou une création de la page tourne (busyHere) : la réponse d'une autre conversation
    // ne la retient pas.
    if (busyHere()) {
      // A proposal of Axolithe waits in the Studio: this message answers it instead, and it goes (Axolithe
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
      // (21/12) La fin de la réponse de cette conversation (son tour) ; jamais celle d'une autre conversation.
      await turnOf(written)?.ended;
      if (busyHere()) return unsent();
      // Another conversation opened while that turn ended, or the box emptied (0.6.332): what the box holds now
      // is not this message (the draft of the other one left in it). Its own waits in the draft of its conversation.
      const empty = !$('prompt').value.trim() && !state.images.length && !state.videos.length;
      if (!shownHere(written) || (answer === null && empty)) return unsent();
    }
    // A remote model chosen (remote-llm-ui.mjs) needs neither engine nor file.
    // (0.6.774) What is missing said where it is set (model-ready.mjs): the LLM in Axolithe, its engine in Application.
    if (!state.status?.remote && (!state.config.enginePath || !state.config.modelPath)) {
      unsent();
      return ceQuiManque(beforeSending(state.config, state.status));
    }
    state.preparing = true;
    updateControls();
    try {
      if (!(await axolithe.assetsUI.flush())) {
        unsent();
        notice('La description de ressource n’a pas été enregistrée. Réessayez avant l’envoi.');
        return;
      }
      // Without the history, the conversation set aside would be reached no more (0.6.90): asked before
      // anything of the message is kept or shown, so that a « non » leaves nothing (its images copied, the
      // identifier of a conversation not begun, under which its draft was kept then).
      if (!(await mayBeginBeside())) return unsent();
    } finally {
      state.preparing = false;
      updateControls();
    }
    // (0.6.595) The shortcuts under the box went, and the label they put at its start with them.
    const text = answer ?? $('prompt').value.trim();
    state.conversationId ||= state.createdHere = crypto.randomUUID();
    // The conversation of this turn: the user may open another page meanwhile (0.6.81); what the turn
    // writes goes to it, on screen or set aside (`talk()`), never to the one shown.
    const talkId = state.conversationId,
      talk = () => holderOf(talkId);
    let images;
    state.preparing = true;
    updateControls();
    try {
      images = await storeAttachments(renvoye ? renvoye.images : answer !== null ? [] : state.images, state.conversationId);
    } catch (error) {
      notice(`Image jointe non enregistrée : ${error.message}`);
      return;
    } finally {
      state.preparing = false;
      updateControls();
    }
    // (La conversation relue pendant ce temps : le message d'ici n'est plus le sien.)
    if (refaire && !state.messages.includes(refaire)) return;
    const videos = renvoye ? renvoye.videos : answer !== null ? [] : state.videos;
    const content = refaire ? refaire.content : userContent(withVideos(text, videos), images);
    // (The line of a message that waited in the box goes: this one leaves, 0.6.103. Not for an answer: it stays.)
    if (answer === null) dropUnsentNote();
    state.demandes.debloquer(talkId);
    // Le premier message : la saisie de l'accueil descend, ses mots s'envolent dans leur bulle (chat/passage.mjs).
    const passer = partir({ saisie: $('chat-form'), texte: $('prompt'), fil: $('messages'), recentes: $('resume') });
    // Renvoyé : sa réponse quitte le fil tout de suite, la conversation quand le serveur a pris la demande (`recu`).
    const avant = refaire ? state.messages.slice(0, state.messages.indexOf(refaire)) : state.messages;
    if (refaire) {
      $('messages').replaceChildren();
      renderTranscript(avant);
    }
    // Ce qui a été collé et l'est resté part avec le message (`colle`) ; un message renvoyé garde le sien.
    const colle = refaire ? refaire.colle : answer === null ? axolithe.colles?.prendre($('prompt').value, text) : event.colle,
      demande = { role: 'user', content, ...(colle?.length ? { colle } : {}) };
    let history = [...avant, demande];
    const userView = userMessage(text, images, videos);
    state.conversationInstructions ??= state.messages.length ? '' : state.globalInstructions || '';
    // The take on the Studio's screen as the user writes, when the Studio is the view: a model told
    // it (a capable one) reads « celle-ci » as that take. The same at every request of the turn.
    // (0.6.602) What the user looked at last (a take clicked in the Prises, on the bobine, in the Archives), else the
    // take on the screen of the Studio. (0.6.811) Only while it is on the screen: once it no longer is (its picture
    // under a grey veil beside the dictation), it is said apart (`lookedBefore`) and the screen is the Studio's.
    const studioScreen = state.view === 'studio' ? (state.studio?.screenTake?.() ?? null) : null,
      { screen, before: lookedBefore } = state.corner?.sent(studioScreen) ?? { screen: studioScreen, before: null },
      // Asked from the Studio: its creations are made with the LoRAs the Studio shows, the whole turn,
      // wherever the user goes meanwhile.
      fromStudio = state.view === 'studio';
    if (!refaire) talk().archiveSnapshot = { messages: [...archiveMessages(history)], incomplete: true };
    let view = assistantMessage(),
      output = '',
      reasoning = '',
      complete = false,
      usedTool = false;
    view.trace.situer?.(rangDe(history, history.length - 1));
    // (21/12) Son tour dans le registre, plus un travail de la page (state.work) : une autre conversation reçoit son
    // message pendant celui-ci. Son arrêt, son modèle attendu et sa fin sont les siens. Pas encore au serveur
    // (`atServer`) : la page écrit encore la conversation.
    const controller = new AbortController(),
      tour = beginTurn(talkId, controller);
    tour.atServer = false;
    // Le message n'est que dans la page tant que le serveur n'a pas rendu le tour.
    tour.aPartir = true;
    tour.recu = new Promise(recu => (tour.dejaRecu = recu));
    tour.waitingForModel = true;
    // A conversation begun with this message is named after it, as it will be.
    tour.title = titleOf(talkId) || (state.messages.length ? '' : conversationTitle(text).slice(0, 120));
    syncGenerating();
    updateControls();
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
    state.stickToBottom = true;
    const signal = controller.signal;
    axolithe.contextMeter.pause();
    updateControls();
    notice('');
    scrollToBottom();
    passer();
    const loading = modelLoading(view);
    // Ce qui a empêché toute réponse ; renvoyé, mais jamais arrivé au serveur : rien n'y a changé ; la conversation changée
    // ailleurs, à relire avant ; mis en attente derrière la réponse demandée d'une autre fenêtre.
    let blocage = null,
      intacte = false,
      stale = false,
      enAttente = null;
    try {
      view.trace.commencer();
      // (21/12) Au serveur désormais, où l'était state.serverTurns : il écrit la conversation.
      tour.atServer = true;
      // (20/12) Un modèle distant : ce que l'agent lit et la copie des créations partent chez son service, dit une fois.
      await state.workspace?.avertir?.();
      await tourParLeServeur({
        api,
        fil: state.fil,
        ui: toursUI,
        signal,
        talkId,
        view,
        history,
        messages: state.saveHistory ? null : withoutCopies(refaire ? state.messages : avant),
        regenerer: Boolean(refaire),
        content,
        colle: demande.colle,
        projectId: talk().projectId,
        screen,
        lookedBefore,
        fromStudio,
        thinking: state.thinking,
        instructions: talk().conversationInstructions,
        revision: state.revisions?.get(talkId),
        // Demandée du Studio : les verbes qu'il prend, pour y préparer ce qu'Axolithe propose. Du Chat, tout se fait dans le Chat.
        studio: fromStudio ? CREATION_VERBS.filter(verb => state.studio?.accepts?.(verb)) : null,
        loading,
        recu: ({ conversation }) => {
          tour.aPartir = false;
          tour.dejaRecu();
          if (!conversation) return;
          repartie(talkId, conversation);
          history = conversation.messages;
          if (shownHere(talkId)) turnActions();
        },
        poser: changed => {
          if ('output' in changed) ({ output, reasoning, complete, usedTool, view } = changed);
          // « Annuler le message en attente » gives way to « Interrompre la réponse » once the model answers.
          // (21/12) Celui de son tour : la boîte de sa conversation le dit, pas celle d'une autre.
          if ('waitingForModel' in changed && tour.waitingForModel !== changed.waitingForModel) {
            tour.waitingForModel = changed.waitingForModel;
            updateControls();
          }
        },
      });
    } catch (error) {
      // Arrêtée d'une autre fenêtre : arrêtée tout de même, pas coupée.
      const canceled = signal.aborted || Boolean(error.fin?.arrete);
      // Refused, another tab having written the conversation since (0.6.103): the message goes back to the box, the
      // conversation is read again once the turn is over (worksOver).
      if (error.stale) (state.staleIds ??= new Set()).add(talkId);
      stale = Boolean(state.staleIds?.has(talkId));
      enAttente = error.enAttente ?? null;
      intacte = Boolean(refaire) && tour.aPartir;
      // Rien reçu, et ce n'est pas vous qui l'avez arrêté : le message reste dans le fil, un bloc dit pourquoi et débloque.
      if (!canceled && !stale && !enAttente && !intacte && !(output || reasoning || usedTool)) blocage = error;
      loading.stop();
      // (21/12) Interrompu : ce qui attendait revient dans la saisie, puis, avant, le message lui-même s'il n'est pas parti.
      // (Arrêtée d'ailleurs, ce qui attendait revient à la saisie de la fenêtre qui l'a arrêtée.)
      if (signal.aborted) await rendreLesMessages(talkId);
      if (enAttente) {
        userView.remove();
        view.article.remove();
        state.arrivees.ajouter(enAttente);
      } else if (intacte) {
        // (Redessinée à la fin, telle qu'elle était.)
      } else if (blocage) {
        view.article.remove();
        talk().messages = archiveMessages(history);
        talk().archiveSnapshot = { messages: [...talk().messages], incomplete: false };
      } else if (output || reasoning || usedTool || (canceled && error.fin?.rendu === false)) {
        // (Une création arrêtée le dit elle-même. Rien reçu, mais un message livré entre-temps : tous restent dans le fil.)
        view.note.textContent = !canceled ? error.message : view.arretDit ? '' : 'Interrompu.';
        if (!canceled) view.note.classList.add('error');
      } else if (shownHere(talkId)) {
        userView.remove();
        view.article.remove();
        // The videos joined come back with it (the text kept their « #ref », not their chip).
        remettreDansLaSaisie(talkId, { text, images, videos, colles: textesColles(text, colle) });
        // Kept on the disk as the last message of the conversation, said where its thread ends (0.6.103):
        // « Annuler le message en attente » on its first message brought the welcome back.
        unsentNote();
      } else {
        // Its conversation set aside meanwhile (0.6.81): the draft goes back there, not in the one shown.
        userView.remove();
        view.article.remove();
        remettreDansLaSaisie(talkId, { text, images, videos, colles: textesColles(text, colle) });
      }
      if (!canceled && !blocage && !enAttente) notice(error.message || 'La connexion a été interrompue.');
    } finally {
      // The turn is over at the server: this page writes its conversation again.
      // (21/12) Plus au serveur, ici où sortait state.serverTurns : persistConversation écrit de nouveau. Il reste au
      // registre jusqu'à sa fin (plus bas) : sa conversation attend encore.
      tour.atServer = false;
      const nothing = complete && !output && !reasoning && !usedTool;
      if (!stale && !enAttente && !intacte) await keptByServer(talkId, { output, reasoning, usedTool, nothing, complete, reste: Boolean(blocage), parti: !tour.aPartir, content, colle: demande.colle, view, text, images, videos });
      // (Arrêtée au moment où sa création finissait, sa prise est là ; coupée avec Axolithe, elle se refait.)
      if (state.creations.aRedessiner(holderOf(talkId).messages ?? [])) redessiner(talkId);
      // The conversation this turn was in: another may be opened before its name is asked.
      const answered = talkId;
      // (21/12) Sa fin : hors du registre, `ended` tenu (un message envoyé sur sa proposition l'attendait).
      endTurn(talkId, tour);
      if (intacte) {
        redessiner(talkId);
        // (Sa réponse s'est peut-être seulement perdue en route : le tour qui se ferait quand même est suivi.)
        if (state.saveHistory && !stale) void readAgain(talkId, { dit: false });
      }
      if (blocage) bloquer(talkId, { erreur: blocage.message, ...blocage.fin });
      syncGenerating();
      worksOver();
      turnActions();
      updateControls();
      // (0.6.842) A remote model refused for its account during this turn (its plan ended, its session expired): its
      // models are read again (the server keeps them ten minutes when all is well), and the pill greys with the reason.
      if (state.status?.remote) void state.modelChoice?.refresh();
      axolithe.contextMeter.schedule();
      // The message box is that of the conversation shown: the keyboard goes there only if it is this one.
      if (shownHere(talkId)) $('prompt').focus();
      // Answered: its name in a few words, asked beside it (the pictures still in their copies here).
      if (complete) void nameConversation(history, answered);
      // (21/12) Interrompue alors qu'elle finissait : ils reviennent aussi dans la saisie.
      if (signal.aborted) await rendreLesMessages(answered);
      // (22/12) La réponse qu'il attend : la conversation relue, et elle suivie ici.
      if (enAttente) void readAgain(answered, { dit: false });
      // (21/12) Des messages restés en attente : la réponse qu'ils lancent au serveur est suivie ici.
      else if (state.arrivees?.de(answered).length) void suivreLaSuite(answered);
    }
  }
  return { answerQuestion, sendMessage };
}
