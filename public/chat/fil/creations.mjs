/**
 * Les créations dans le fil : celle qui se fait encore, celles qui n'y sont plus, un geste d'une prise.
 */
import { bouton } from '../../composants/bouton.mjs';
import { noeud } from '../../composants/noeud.mjs';
import { detachedTakes, reattached, takesWord } from '../../detached-takes.mjs';
import { indexed } from '../../studio/gestes.mjs';
import { formeDe, petiteImage } from '../creations/prise.mjs';
import { pasParti } from '../remettre.mjs';
import { archiveMessages } from '../tour.mjs';
import { creationFinie } from '../../conversations/registre.mjs';

export function creationsDuFil(axolithe) {
  const {
    $, state, api, notice, waitForModel, answering, shownHere, assistantMessage, scrollToBottom, workIn, rerender,
    persistConversation, holderOf, turnOf, updateControls,
  } = axolithe;
  /**
   * (0.6.746, relecture 2, D-2) A CLOUD creation that went to its service and was lost from view when Axolithe stopped
   * (GET /api/cloud, `lostCalls`): its call says so, as Paramètres › Cloud does. Never what stops a conversation from being
   * drawn. `Map(appel → phrase)`.
   */
  const creationsPerdues = () =>
    (state.cloudLost ??= Promise.resolve()
      .then(() => api('cloud'))
      .then(answer => answer.json())
      .then(summary => new Map(Object.entries(summary?.lostCalls ?? {})))
      .catch(() => new Map()));
  /**
   * Une création lancée à la main qui se fait encore dans la conversation `id`, ou y attend dans la file, et que cette page ne
   * suit pas (rechargée, ou lancée d'un autre onglet) : son cadre au bout du fil. Celle d'une réponse est suivie par son tour.
   */
  async function suivreCelleQuiSeFait(id) {
    if (!id || answering(id)) return;
    const lire = adresse => api(adresse).then(reponse => reponse.json()).catch(() => null),
      [travail, file] = await Promise.all([lire('tools/job'), lire('file')]);
    if (!shownHere(id) || answering(id)) return;
    const ecrits = new Set(state.messages.flatMap(message => message.tool_calls ?? []).map(appel => appel?.id)),
      demandes = (file?.elements ?? [])
        .filter(({ conversationId, callId, etat, bobine }) => conversationId === id && callId && etat !== 'echec' && !bobine)
        .map(({ callId, media }) => ({ call: { id: callId }, cadre: { media } }));
    // (Le plan d'un film que cette conversation montre s'y suit déjà.)
    const duFilm = state.films.tient(id, travail?.proposal?.bobine?.id);
    if (travail?.callId && travail.conversationId === id && !duFilm && !creationFinie(travail)) {
      const rang = demandes.findIndex(({ call }) => call.id === travail.callId),
        sienne = { ...travail.proposal, call: travail.proposal?.call ?? { id: travail.callId } };
      if (rang < 0) demandes.unshift(sienne);
      else demandes[rang] = sienne;
    }
    for (const request of demandes)
      if (!ecrits.has(request.call.id) && !state.creations.suit(request.call.id))
        void state.creations.suivre({ view: assistantMessage(null, { aLaMain: true }), request, talkId: id, seule: true, auStudio: request.studio === true });
    if (demandes.length) scrollToBottom();
  }
  /**
   * Takes of the conversation shown that no message shows any more (0.6.99): an exchange taken back
   * (« Régénérer », « Modifier »: until 0.6.99 they said nothing of the takes they took away), or a tab
   * left on an older copy that wrote it over. Ten images of a series were in `output` and in the
   * Pellicule, and no longer in their conversation. A quiet line at the foot of the thread says so;
   * « Les remettre » writes their call and its result back from their records (detached-takes.mjs).
   * Not while a creation of this conversation is being made (its take is there before its result) or a
   * reply is written, here or in another tab; never for takes made by hand in the Studio, deleted, or
   * of a call still open (chat/creations/relire.mjs shows those).
   */
  async function offerDetached(id = state.conversationId) {
    if (!id || !state.saveHistory) return;
    let runs;
    try {
      // (0.6.583) Not those whose file was deleted by hand: put back, they would only say so.
      const read = await (await api(`gallery/${encodeURIComponent(id)}?images=0`)).json();
      runs = (read.runs ?? []).filter(run => !run.gone);
    } catch {
      return;
    }
    const job = state.status?.toolJob;
    if (
      !shownHere(id) ||
      state.generating ||
      workIn(id) ||
      state.status?.busy ||
      (job && job.conversationId === id && !creationFinie(job))
    )
      return;
    const groups = detachedTakes(state.messages, runs);
    if (!groups.length) return;
    const count = groups.reduce((sum, group) => sum + group.detached, 0),
      line = noeud(
        'p',
        { classe: 'note-du-fil' },
        noeud('span', { texte: `${takesWord(count)} de cette conversation ${count > 1 ? 'ne sont' : 'n’est'} plus dans le fil.` }),
        bouton({ mot: 'Les remettre', action: () => void putBack(id, groups, line) }),
      );
    $('messages').append(line);
  }
  /** « Les remettre » (0.6.99): the takes of `groups` written back in their conversation, still the one shown. */
  async function putBack(id, groups, line) {
    if (!shownHere(id) || state.generating || state.work) return;
    // Its last message left unsent in the message box (loadConversation) stays the last one.
    const last = pasParti(state.archiveSnapshot, state.messages),
      unsent = last ? [last] : [];
    let messages = state.messages;
    for (const group of groups) messages = reattached(messages, group);
    state.messages = messages;
    state.archiveSnapshot = { messages: [...archiveMessages(messages), ...unsent], incomplete: unsent.length > 0 };
    line.remove();
    rerender(id);
    await persistConversation(id);
  }
  /** The creations of the project of the conversation open, the newest first (as the Studio reads them). */
  async function projectTakes(talkId = state.conversationId) {
    const route =
      'project-gallery/' + encodeURIComponent(holderOf(talkId).projectId || state.projectId || 'inbox') + '?images=0' +
      (talkId ? '&conversation=' + encodeURIComponent(talkId) : '');
    return (await (await api(route)).json()).runs ?? [];
  }
  /**
   * (0.6.551) Whether a proposal of this turn may bring the Studio on screen (PLAN.md, part 3: the view is never
   * stolen): only from the Chat or the Studio of its own conversation, the settings closed, nothing being typed in a
   * field. Else it is set off screen, and waits for its receipt to open it.
   */
  function mayLead(talkId) {
    if (!shownHere(talkId) || !['chat', 'studio'].includes(state.view) || $('settings')?.open) return false;
    const field = document.activeElement;
    const typed = field?.matches?.(
      'textarea, input:not([type]), input[type="text"], input[type="search"], [contenteditable="true"]',
    );
    return !(typed && String(field.value ?? field.textContent ?? '').trim());
  }
  /** Le résultat d'un appel changé par la page (un film écrit au Studio), gardé dans sa conversation une fois sa réponse finie. */
  async function garderLeResultat(talkId, appel, contenu) {
    await turnOf(talkId)?.ended;
    const talk = holderOf(talkId),
      sien = message => message.role === 'tool' && message.tool_call_id === appel,
      change = messages => messages.map(message => (sien(message) ? { ...message, content: JSON.stringify(contenu) } : message));
    if (!talk.messages?.some(sien)) return;
    talk.messages = change(talk.messages);
    talk.archiveSnapshot = talk.archiveSnapshot
      ? { ...talk.archiveSnapshot, messages: change(talk.archiveSnapshot.messages) }
      : { messages: [...talk.messages], incomplete: false };
    await persistConversation(talkId);
  }
  /**
   * « Animer », « Upscale », « Interpoler » une prise du Chat : la création se fait là, au bout du fil ; sa demande dit ses
   * réglages, et vous la lancez.
   */
  async function creerDeLaPrise(record, index, action) {
    const talkId = record.conversationId,
      source = { output: record.id, ...(index ? { index } : {}) },
      commun = { conversationId: talkId, project: holderOf(talkId).projectId || state.projectId || 'inbox' },
      anime = action === 'animate',
      forme = { ...formeDe(record, index), image: petiteImage(record, index), ...(anime ? { media: 'video', secondes: 0 } : {}) };
    if (!shownHere(talkId)) return notice('Ouvrez la conversation de ce résultat.');
    const view = assistantMessage(null, { aLaMain: true });
    state.stickToBottom = true;
    const fin = await state.creations.dUnePrise({
      view,
      talkId,
      forme,
      mot: anime ? 'Axolithe regarde l’image…' : '',
      async proposer(signal) {
        if (!anime) {
          const intention = action === 'upscale' ? `Agrandir ${record.mediaType === 'video' ? 'la vidéo' : 'l’image'}.` : 'Rendre la vidéo plus fluide.';
          return (await api('tools/action', { ...commun, name: action, arguments: { source, intention } }, { signal })).json();
        }
        await waitForModel(api, signal, status => {
          state.status = status;
          updateControls();
        });
        return (await api('tools/animate', { ...commun, id: record.id, ...(index ? { index } : {}) }, { signal })).json();
      },
    });
    if (fin.refusee) view.article.remove();
  }
  /** Un geste d'une prise du Chat : ce qui se crée sans rien écrire se fait dans le Chat ; le reste ouvre le Studio, où l'on règle. */
  function gesteDuFil(record, index, id) {
    if (['animate', 'upscale', 'interpolate'].includes(id)) return void creerDeLaPrise(record, index, id);
    if (id === 'reangle') return axolithe.turnInStudio(record, index);
    const prise = indexed(record, index);
    axolithe.inStudioOf(prise, () => (id === 'refilm' ? axolithe.studioUI.refilm(prise) : axolithe.studioUI.act(prise, id)));
  }
  return {
    creationsPerdues, suivreCelleQuiSeFait, offerDetached, projectTakes, mayLead, garderLeResultat, gesteDuFil,
  };
}
