/**
 * Une création lancée à la main : du Studio, d'une bobine, ou de la fenêtre d'une prise (« Animer », « Refaire »).
 */
import { askMenu } from '../glass-menu.mjs';
import { accepterLePrix } from '../prix.mjs';

// La résolution est choisie avant de quitter la prise. Annuler laisse la fenêtre en place.
const ANIMATE_KEY = 'axolithe-animer-resolution';

export function creationsALaMain(axolithe) {
  const {
    $, state, node, api, notice, waitForModel, shownHere, assistantMessage, messagesOf, unsentNote, turnActions,
    loadConversation, mayBeginBeside, beginWork, updateControls, closeChat, revealStudio, syncGenerating, endWork,
  } = axolithe;
  // (0.6.92: no « ● Studio » in the message box of the Studio's chat any more, nor what showed it.)

  /**
   * Une création lancée du Studio ou d'une bobine (`bobine`) : faite tout de suite, montrée aussi dans la conversation où
   * elle a été demandée. Le serveur l'y écrit lui-même quand elle finit, réussie ou ratée ; arrêtée, il n'en reste rien.
   */
  async function runInStudio(proposal, { signal, onProgress, conversationId: talkId = state.conversationId, bobine = false, bobinePlace = null }) {
    const { requestId, approvalToken, cloud } = proposal,
      arreter = () => void api('tools/cancel', { requestId }).catch(() => {});
    if (cloud && !(await accepterLePrix(proposal, signal))) {
      arreter();
      return { record: null, denied: true };
    }
    if (shownHere(talkId)) $('welcome').hidden = true;
    const view = assistantMessage(null, { host: messagesOf(talkId), talkId, aLaMain: true }),
      // (La page qui s'en va ne l'arrête pas : elle continue au serveur.)
      couper = () => state.leaving || arreter();
    signal.addEventListener('abort', couper, { once: true });
    try {
      const fin = await state.creations.duStudio({
        view,
        request: proposal,
        talkId,
        signal,
        dire: ({ texte, fraction, apercu, temps }) => onProgress(texte, fraction, apercu, temps),
        partir: async () =>
          (
            await api(
              'tools/execute',
              {
                requestId,
                approvalToken,
                permission: 'once',
                studio: true,
                trace: bobine ? 'bobine' : 'studio',
                ...(bobinePlace ? { bobine: bobinePlace } : {}),
                ...(cloud ? { cloudAgreement: cloud.agreement } : {}),
              },
              { signal },
            )
          ).json(),
      });
      if (fin.depense) return { record: null, cancelled: true, error: fin.depense };
      if (!fin.stopped) return { record: fin.record ?? null, failed: Boolean(fin.failed), error: fin.error ?? '' };
      view.article.remove();
      // Son fil finit comme avant elle : une conversation neuve retrouve son accueil.
      if (shownHere(talkId)) unsentNote();
      return { record: null, cancelled: true };
    } finally {
      signal.removeEventListener('abort', couper);
      if (shownHere(talkId)) turnActions();
      axolithe.contextMeter.schedule();
    }
  }
  /** (0.6.612) Whether the chat model sees images: its projector of vision, or its connection (remote-llm-ui.mjs). */
  const seesImages = () =>
    state.status?.remote ? state.status.remote.vision === true : Boolean(state.config?.projectorPath);
  /** What « Animer » and « Refaire » wait for: an answer, a creation, the chat model coming back to the card. */
  const windowMakeWaits = () =>
    Boolean(
      state.generating || state.status?.toolJob || state.work || state.preparing || state.loadingHistory || state.studio?.holds?.(),
    );
  /**
   * (0.6.612) Why « Animer » or « Refaire » of the window of a take cannot be pressed, '' when it can. (Léo, 16/12: « on
   * doit pouvoir cliquer dessus instantanément, quitte à ce que ça se mette dans une file d'attente ») Never because of
   * what is under way: pressed, it waits its turn (makeFromWindow). Animer asks a chat model that sees images.
   */
  function windowMakeHeld(kind) {
    if (state.updating || state.closingApp) return 'Attendez la fin de l’opération en cours.';
    if (kind === 'animate' && !seesImages())
      return 'Le modèle de chat ne voit pas les images : choisissez-en un qui les voit pour animer.';
    return '';
  }
  async function askAnimateResolution() {
    const chosen = await askMenu({
      node,
      anchor: document.activeElement,
      label: 'Résolution de la vidéo',
      chosen: localStorage.getItem(ANIMATE_KEY) || '720p',
      choices: [
        { id: '480p', label: '480p · rapide' },
        { id: '720p', label: '720p' },
        { id: '1080p', label: '1080p · plus long' },
      ],
    });
    if (chosen) localStorage.setItem(ANIMATE_KEY, chosen);
    return chosen;
  }
  async function makeFromWindow(kind, record, index, { onProgress = () => {} } = {}) {
    const held = windowMakeHeld(kind);
    if (held) throw Error(held);
    // Animer: its resolution first (it was always made as a small draft), the last one chosen under the keys.
    const animate = kind === 'animate';
    const resolution = animate ? await askAnimateResolution() : '';
    if (animate && !resolution) return null;
    const talkId = record.conversationId;
    if (!talkId) throw Error('Cette prise n’est dans aucune conversation.');
    if (animate && $('original-dialog').open) $('original-dialog').close();
    // Its turn: what is under way ends first, the page stays free meanwhile.
    for (let said = false; windowMakeWaits(); said = true) {
      if (!said) {
        if (animate) notice('En attente…');
        else onProgress('En attente…', null);
      }
      if (state.closingApp) return null;
      await new Promise(resolve => setTimeout(resolve, 300));
    }
    if (!shownHere(talkId)) {
      await loadConversation(talkId);
      if (!shownHere(talkId)) throw Error('Ouvrez d’abord la conversation de cette prise.');
    }
    if (!(await mayBeginBeside())) return null;
    // (21/12) Une création : une à la fois (state.creating).
    state.creating = state.generating = true;
    const project = state.projectId || 'inbox';
    const work = beginWork(animate ? 'studio' : 'action', talkId);
    // Préparée ici : une page rechargée avant que le serveur l'ait ne la ferait pas.
    if (work) work.aPartir = true;
    state.controller = new AbortController();
    const signal = state.controller.signal;
    turnActions();
    updateControls();
    let following = false;
    try {
      if (animate) {
        await closeChat();
        await revealStudio();
        if (signal.aborted || !shownHere(talkId)) return null;
        following = axolithe.studioUI.followAgain(null, { animate: { record, index } });
        if (!following) throw Error(axolithe.studioUI.finishBlocked() || 'Attendez la fin de la génération en cours.');
        onProgress = axolithe.studioUI.follow;
        onProgress('Axolithe regarde l’image…', null);
        await waitForModel(api, signal, status => {
          state.status = status;
          updateControls();
        });
      }
      let proposal = await (
        await api(
          animate ? 'tools/animate' : 'tools/remake',
          { conversationId: talkId, project, id: record.id, ...(index ? { index } : {}) },
          { signal },
        )
      ).json();
      if (proposal.missing)
        throw Error(`${proposal.workflowName || 'Son modèle'} n’est pas sur cet ordinateur : téléchargez-le d’abord.`);
      const edits = resolution ? await axolithe.studioUI.resolutionEdits(proposal, resolution) : null;
      if (edits)
        proposal = await (
          await api('tools/revise', { requestId: proposal.requestId, approvalToken: proposal.approvalToken, edits }, { signal })
        ).json();
      if (following) axolithe.studioUI.followRequest(proposal);
      // Dans la file, le serveur la garde ; un service, lui, la reçoit aussitôt.
      const partie = () => work && (work.aPartir = false);
      if (proposal.cloud) partie();
      const result = await axolithe.creerParLaFile(proposal, { signal, conversationId: talkId, project, onProgress, onQueued: partie });
      if (following) {
        following = false;
        await axolithe.studioUI.settled(result);
      }
      if (result.record || result.failed) state.status = await (await api('status')).json();
      if (result.record) return result.record;
      if (result.cancelled || signal.aborted) return null;
      // Animer: the Studio, which followed it, said its failure under its screen (settled).
      throw Object.assign(Error(result.error || 'La génération a échoué.'), { shown: animate });
    } catch (error) {
      if (following) {
        await axolithe.studioUI.settled({ error: signal.aborted ? 'Génération arrêtée.' : error.message });
        error.shown = true;
      }
      if (signal.aborted) return null;
      throw error;
    } finally {
      state.creating = false;
      syncGenerating();
      state.controller = null;
      endWork(work);
      if (!animate) state.studio?.invalidate?.();
      turnActions();
      updateControls();
    }
  }
  return { runInStudio, seesImages, windowMakeHeld, makeFromWindow };
}
