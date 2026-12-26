/**
 * Quelle conversation est montrée, laquelle est de côté, et ce qui travaille dans chacune : une réponse (le registre des tours) ou
 * une création de la page (`state.work`, une à la fois). La conversation quittée pendant ce temps garde sa page vivante
 * (`state.asides`) : ce qu'un travail écrit va à la sienne, montrée ou de côté, jamais à celle qu'on regarde.
 */

/** The title of a conversation before its first message gives it one (« Nouveau chat » from 0.5.109 to
 * 0.5.129, the words of the fil again since 0.6.0). */
export const UNTITLED = 'Nouvelle conversation';
export const untitled = title => title === UNTITLED || title === 'Nouveau chat';
/** Une création du serveur (`toolJob`) est-elle finie : faite, ratée ou arrêtée ? */
export const creationFinie = job => ['done', 'error', 'cancelled'].includes(job.state);

export function registre(axolithe) {
  const { $, state } = axolithe;
  /** Who holds the fields of conversation `id` now (conversationId, projectId, messages, archiveSnapshot…). */
  function holderOf(id) {
    // (21/12) Celle mise de côté parmi plusieurs (state.asides).
    const aside = asideOf(id);
    if (aside) return aside;
    if (!id || state.conversationId === id) return state;
    // Neither (gone meanwhile): nothing of it is written.
    return { conversationId: id };
  }
  /** La révision de la conversation `id` que cette page a lue : ce qu'elle enregistre part de là. */
  const noterRevision = (id, revision) => (state.revisions ??= new Map()).set(id, revision);
  /**
   * Where the messages of conversation `id` are: the page's, or those set aside with it. (21/12) Ni montrée ni mise de
   * côté (sa page a quitté celle-ci) : une page à part que personne ne voit, jamais celle de la conversation montrée.
   */
  const messagesOf = id => asideOf(id)?.nodes ?? (shownHere(id) ? $('messages') : document.createDocumentFragment());
  /** Whether conversation `id` is the one on screen. */
  const shownHere = id => !id || state.conversationId === id;
  /**
   * The name of a conversation as the page knows it, a real one first (not « Nouvelle conversation »,
   * see `untitled`); before it has one, the name its work in progress gives it (its first message, the
   * prompt of the Studio); '' otherwise.
   */
  function titleOf(id) {
    const named = title => (title && !untitled(title) ? title : '');
    return (
      named(shownHere(id) ? $('conversation-title').textContent : '') ||
      named(asideOf(id)?.title ?? '') ||
      named((state.historyItems || []).find(item => item.id === id)?.title) ||
      (state.work?.conversationId === id ? state.work.title : '') ||
      // (21/12) Le nom que lui donne la réponse en cours (son premier message), un tour n'étant plus state.work.
      turnOf(id)?.title ||
      ''
    );
  }
  /**
   * Why nothing else can be made now, in the user's words, when a work goes on in another conversation
   * than the one shown (0.6.81): one creation at a time; '' otherwise.
   * A generation the page does not follow (begun before a reload) is said too.
   * (21/12) Plus la réponse d'Axolithe dans une autre conversation : chacune a la sienne (le registre des tours), et
   * son onglet la dit. Sa proposition qui attend dans le Studio, si : le Studio n'en tient qu'une (proposalAway).
   */
  function workHeld() {
    const work = state.work,
      job = state.status?.toolJob,
      // (Non-breaking spaces inside the guillemets: a line never begins with « » ».)
      named = id => `« ${titleOf(id) || UNTITLED} »`,
      waits = id => `Axolithe attend votre accord dans ${named(id)} : répondez-lui d’abord.`;
    if (work && !shownHere(work.conversationId)) {
      const name = named(work.conversationId);
      if (state.studio?.proposing?.()) return waits(work.conversationId);
      // (21/12) Une création : « Génération en cours », jamais plus « Axolithe répond » (un tour n'est plus state.work).
      // (0.6.466) Between two requests of the queue of the Studio too: no take on the server for a second.
      return `Génération en cours dans ${name} : attendez sa fin.`;
    }
    const away = proposalAway();
    if (away) return waits(away);
    if (!work && job && !job.blocked && job.conversationId && !shownHere(job.conversationId)) {
      const name = titleOf(job.conversationId);
      return (name ? `Génération en cours dans « ${name} »` : 'Génération en cours') + ' : attendez sa fin.';
    }
    return '';
  }
  /** La création payante que le serveur fait, dans quelque conversation que ce soit : une à la fois. */
  const payingJob = () => {
    const job = state.status?.toolJob;
    return job?.cloud && !creationFinie(job) ? job : null;
  };
  /**
   * (21/12) La conversation dont une proposition attend dans le Studio quand ce n'est pas celle montrée (le Studio n'en
   * tient qu'une : une réponse d'ailleurs l'y a posée), sinon null.
   */
  function proposalAway() {
    if (!state.studio?.proposing?.()) return null;
    const id = state.studio.heldFor?.();
    return id && !shownHere(id) ? id : null;
  }
  // (21/12) Le registre des tours : la réponse qu'Axolithe écrit dans une conversation, une au plus par
  // conversation (le serveur en conduit plusieurs à la fois). Un tour n'est pas un travail de la page (state.work, une
  // création à la fois) : une conversation reçoit un message pendant qu'une autre répond. Son arrêt, son modèle attendu
  // et sa fin sont les siens (plus de state.controller, state.waitingForModel ni state.turnEnded pour lui).
  /**
   * (21/12) Un tour commence dans la conversation `id` : son arrêt (`controller`, celui donné, sinon un nouveau),
   * sa fin (`ended`, tenue par `finir`), le modèle attendu (`waitingForModel`), le serveur qui le conduit
   * (`atServer` : la page n'écrit pas la conversation pendant ce temps), le nom qu'il donne à une conversation qui n'en
   * a pas (`title`). Rendu, pour être fini par endTurn.
   */
  function beginTurn(id, controller = new AbortController()) {
    let finir;
    const ended = new Promise(resolve => (finir = resolve)),
      tour = { controller, ended, finir, waitingForModel: false, atServer: true, title: '' };
    (state.turns ??= new Map()).set(id, tour);
    return tour;
  }
  /** (21/12) Le tour `tour` de la conversation `id` (par défaut le sien) finit : sa fin tenue, il sort du registre. */
  function endTurn(id, tour = turnOf(id)) {
    if (!tour) return;
    tour.finir();
    // Un tour plus récent de la même conversation reste.
    if (state.turns?.get(id) !== tour) return;
    state.turns.delete(id);
    state.sousAgents?.principale(id, { vivante: false });
  }
  /** (21/12) Le tour en cours dans la conversation `id`, sinon null. */
  function turnOf(id) {
    return (id && state.turns?.get(id)) || null;
  }
  /** (21/12) Axolithe répond-il dans la conversation `id` (par défaut celle montrée) ? */
  function answering(id = state.conversationId) {
    return Boolean(turnOf(id));
  }
  /** (21/12) Un tour en cours, dans n'importe quelle conversation. */
  function anyTurn() {
    return Boolean(state.turns?.size);
  }
  /**
   * Le modèle répond à quelqu'un, d'ici ou d'un autre onglet. Pas pour des agents en fond : ils ne retiennent rien, et vous laissent
   * passer entre deux réponses.
   */
  function leModeleRepond() {
    return Boolean(state.status?.busy) && !state.sousAgents?.enFond();
  }
  /**
   * (21/12) La boîte du chat de la conversation montrée attend-elle : Axolithe y répond. Ni la réponse d'une autre
   * conversation, ni une création, ici ou ailleurs : le serveur donne la carte à chacun à son tour.
   */
  function busyHere() {
    return answering();
  }
  /** (21/12) Un travail de la page dans la conversation `id` : sa création (state.work), ou la réponse qu'elle reçoit. */
  function workIn(id) {
    return Boolean(id) && (state.work?.conversationId === id || answering(id));
  }
  /** (21/12) state.generating, « quelque chose tourne », recalculé à chaque début et fin d'une réponse ou d'une création. */
  function syncGenerating() {
    state.generating = anyTurn() || Boolean(state.creating);
  }
  // (21/12) Les conversations mises de côté, plusieurs à la fois (state.asides, leur id → ce qui en est gardé) : une
  // conversation quittée pendant sa réponse ou sa création garde sa page vivante, même quand une autre répond aussi.
  /** (21/12) Ce qui est gardé de la conversation `id` mise de côté, sinon null. */
  function asideOf(id) {
    return (id && state.asides?.get(id)) || null;
  }
  /** (21/12) Toutes les conversations mises de côté, de la plus ancienne à la dernière. */
  function allAsides() {
    return [...(state.asides?.values() ?? [])];
  }
  /**
   * A work begins in the conversation on screen (or in `conversationId`, the Studio's). `title`: the
   * name it will have, for a conversation that has none yet (its first message).
   */
  function beginWork(kind, conversationId = state.conversationId, title = '') {
    const work = { kind, conversationId, title: titleOf(conversationId) || title };
    state.work = work;
    axolithe.updateControls();
    return work;
  }
  /** It ends: the page is free for the next one. */
  function endWork(work) {
    if (!work || state.work !== work) return;
    state.work = null;
    worksOver();
  }
  /** (21/12) Une création ou une réponse finie : les commandes le disent, et ce qu'un autre onglet a écrit est relu. */
  function worksOver() {
    // (21/12) Celles mises de côté dont le travail est fini quittent la page (avec l'historique).
    axolithe.pruneAsides();
    axolithe.updateControls();
    // Written by another tab while this work went on (0.6.103): its conversation read again now, and any
    // other whose save was refused meanwhile. (21/12) Encore occupée par un autre travail : relue à la fin de celui-ci.
    for (const id of [...(state.staleIds ?? [])]) {
      state.staleIds.delete(id);
      void axolithe.readAgain(id);
    }
  }
  /**
   * The take of the Chat being made in the conversation of the work (0.6.96), as its frame tells it
   * (chat/creations/): its request, its step, its fraction, its picture so far, how long it has
   * been in the making as the server counts it (`time`, 0.6.93); `running` once the generator has it,
   * `ended` once over. The Studio of that conversation, its other view, shows it (studio/axolithe/suivre.mjs, watch).
   */
  function chatTake(event) {
    // (21/12) Celle d'une réponse : dans le tour de sa conversation.
    const work = turnOf(event.conversationId);
    if (!work) return;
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
    if (shownHere(id)) return axolithe.setConversationTitle(title, { unnamed: true });
    const aside = asideOf(id);
    if (aside && untitled(aside.title)) aside.title = title;
  }
  /** Resolves once conversation `id` is on screen: a step that needs its Studio waits for the user. */
  function backHere(id, signal) {
    if (shownHere(id)) return Promise.resolve();
    // Stopped already (0.6.336): its « abort » never comes again, and the miniature said « vous attend » until
    // the user came back.
    if (signal?.aborted) return Promise.reject(signal.reason || new DOMException('Annulé', 'AbortError'));
    if (state.work) state.work.waits = true;
    axolithe.updateControls();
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
        axolithe.updateControls();
      }
      signal?.addEventListener?.('abort', abort, { once: true });
    });
  }
  return {
    holderOf, messagesOf, shownHere, titleOf, workHeld, payingJob, proposalAway, beginTurn, endTurn, turnOf, answering,
    anyTurn, leModeleRepond, busyHere, workIn, syncGenerating, asideOf, allAsides, beginWork, endWork, worksOver, chatTake,
    nameHere, backHere, noterRevision,
  };
}
