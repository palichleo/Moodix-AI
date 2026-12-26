/**
 * L'état d'Axolithe, lu au serveur, et ce que chaque commande de la page en fait : allumée, ou grisée avec sa raison.
 */
import { suivreLaCarteOccupee } from '../chat/carte-occupee.mjs';
import { etatDeLEnvoi } from '../chat/envoi.mjs';
import { HELD_WORDS } from '../creation-mots.mjs';
import { DICTATING } from '../dictation.mjs';
import { suivreLeDossierDesModeles } from '../dossier-modeles.mjs';
import { labels } from '../parametres/moteurs.mjs';

export function commandes(axolithe) {
  const {
    $, state, api, notice, leModeleRepond, busyHere, payingJob, llmPageIsActive, turnOf, proposalAway, anyTurn, avisMontre,
    serverRestarted,
  } = axolithe;
  function updateControls() {
    const s = state.status;
    axolithe.projectUI.sync();
    // Ce qu'Axolithe demande suit la conversation montrée ; la puce Workspace, le projet montré.
    // (21/12) La vue d'un sous-agent se ferme quand une autre conversation est montrée (avant ses demandes, qui la suivent).
    state.vueSousAgent?.suivre(state.conversationId);
    state.remises?.regarder();
    state.demandes?.suivre();
    state.arrivees?.suivre();
    state.programmes?.suivre(state.conversationId, state.messages);
    state.sousAgents?.suivre(state.conversationId);
    state.plan?.suivre();
    state.workspace?.peindre?.();
    if (state.workspace && state.agentReadFor !== (state.projectId || 'inbox')) {
      state.agentReadFor = state.projectId || 'inbox';
      void state.workspace.lire();
    }
    if (state.placeAsked) axolithe.goAsked();
    // (0.6.602) The pill of the conversation says what goes on now.
    state.corner?.say();
    const toolBusy = !!s.toolJob,
      occupe = leModeleRepond();
    // A generation runs (the model's answer or a take): the room stops its grain, so that the page
    // takes nothing from the GPU while it works (vivant/fond.css).
    document.documentElement.dataset.generating = String(Boolean(state.generating || toolBusy));
    // Le fond (vivant/fond.mjs) : il coule quand Axolithe travaille ici, ralentit quand il vous attend.
    document.documentElement.dataset.creation = String(toolBusy);
    state.fond?.dire({
      etat: state.demandes?.enCours() || state.studio?.proposing?.() ? 'demande' : busyHere() || state.creating ? 'travail' : 'repos',
      vide: !$('welcome').hidden,
    });
    // The card held by the last generation: « Libérer le GPU » where it is seen (the thread, the
    // Studio drawn again when that changes).
    const held = Boolean(s.toolJob?.blocked);
    state.demandes?.carte(held, { dit: HELD_WORDS, liberer: () => axolithe.recoverGPU() });
    // Une création payante que le Studio ne suit pas (la page rechargée pendant elle) le retient aussi.
    const paying = Boolean(payingJob());
    if (held !== Boolean(state.gpuHeld) || paying !== Boolean(state.payingHeld)) {
      state.gpuHeld = held;
      state.payingHeld = paying;
      state.studio?.render?.();
    }
    const running = ['loading', 'ready', 'stopping'].includes(s.state);
    const text = state.connected ? labels[s.state] || 'État inconnu' : 'Connexion interrompue';
    $('settings-status').textContent = text;
    $('history-enabled').checked = state.saveHistory;
    $('history-enabled').disabled =
      state.savingPreferences || state.clearingHistory || toolBusy || state.generating || !state.connected;
    $('history-clear').disabled =
      toolBusy ||
      !state.connected ||
      state.generating ||
      state.preparing ||
      state.savingHistory ||
      state.savingPreferences ||
      state.loadingHistory ||
      ['loading', 'stopping'].includes(s.state);
    $('history-delete-confirm').disabled = state.clearingHistory;
    $('history-delete-cancel').disabled = state.clearingHistory;
    // To the bin, 30 days (0.6.103): « Supprimer définitivement » is the bin's own, for one conversation.
    $('history-delete-confirm').textContent = state.clearingHistory ? 'Mise à la corbeille…' : 'Mettre à la corbeille';
    const settingsLocked =
      state.settingsLoading ||
      state.settingsReady === false ||
      state.generationSettingsWorking ||
      toolBusy ||
      state.operation ||
      state.generating ||
      !state.connected;
    // (0.6.657) The memory and the computing of a LLM are locked while it runs, those of the others not.
    $('config-fields').disabled = settingsLocked || (running && llmPageIsActive());
    // Sa température part avec chaque réponse : elle se règle aussi pendant qu'il tourne.
    $('llm-answer-fields').disabled = settingsLocked;
    if ($('llm-stop')) $('llm-stop').hidden = !(running && llmPageIsActive());
    // (0.6.802) The engine of the chat, in Application › Ordinateur et moteurs: its group is no longer locked as a
    // whole (« Arrêter » was in it, and could never be pressed); each button is greyed for its own reason, said in
    // its bubble (engineControls, below).
    $('shutdown-app').disabled =
      state.projectWorking ||
      state.resourceWorking ||
      state.closingApp ||
      state.updating ||
      state.operation ||
      state.generating ||
      occupe ||
      toolBusy ||
      state.savingPreferences ||
      state.clearingHistory ||
      state.generationSettingsWorking ||
      !state.connected;
    $('restart-app').disabled = $('shutdown-app').disabled;
    // (0.6.911, Léo le 14/12) The model is no longer started or stopped from the top bar: a message sent starts it
    // (model-ready.mjs), « Arrêter » is beside it in Paramètres › Axolithe.
    axolithe.engineControls({ running });
    // (22/12) La saisie est libre tant qu'Axolithe ne répond pas dans cette conversation : une création qui se fait, ici ou
    // ailleurs, ne la retient pas, le serveur donne la carte à chacun à son tour.
    const busy = busyHere(),
      waiting = Boolean(turnOf(state.conversationId)?.waitingForModel),
      // A proposal waits in the Studio: a new message declines it.
      proposing = Boolean(state.studio?.proposing?.()) && !proposalAway();
    // Une question à la place de la saisie (chat/demandes/question.mjs) : Envoyer est au bout de ses réponses.
    const question = state.demandes?.question(),
      envoi = lEnvoi();
    // Whether a message would not leave now, whatever it says (0.6.90): « Régénérer » asks nothing then
    // (takeBack), its question would let the conversation set aside go for a message that stays.
    state.sendHeld = Boolean(envoi.retenue);
    $('send').disabled = envoi.grise;
    $('send').hidden = envoi.cache;
    if ($('send').getAttribute?.('aria-label') !== envoi.nom) $('send').setAttribute?.('aria-label', envoi.nom);
    if ($('send').dataset && $('send').dataset.tip !== envoi.bulle) $('send').dataset.tip = envoi.bulle;
    // Interrompre only while Axolithe answers here (16/11). A proposal waiting for the user runs nothing: a new message
    // declines it. (0.6.466) With requests of the Studio after it: what it does to them (they wait for « Reprendre »).
    $('cancel').hidden = proposing || !busy;
    const cancelLabel = waiting
      ? 'Annuler le message en attente'
      : 'Interrompre la réponse';
    $('cancel').setAttribute('aria-label', cancelLabel);
    $('cancel').title = cancelLabel;
    // The model and its reflection, chosen in the bar of the chat (model-choice.mjs): never while it answers.
    $('model-choice').disabled = state.generating || toolBusy || !state.connected;
    if ($('model-choice').disabled) state.modelChoice?.close?.();
    state.modelChoice?.render();
    // A proposal of Axolithe waits: an image may go with the message that answers it (in its conversation).
    $('attach').disabled = (busy && !proposing) || state.preparing || state.loadingHistory;
    // Grisé, il dit pourquoi, à la place de ce qu'il joint.
    const joindre = busy && !proposing ? 'Joindre attend la fin de la réponse.' : 'Joindre une image (PNG, JPEG) ou une vidéo (MP4, WebM)';
    if ($('attach').dataset && $('attach').dataset.tip !== joindre) $('attach').dataset.tip = joindre;
    $('prompt').disabled = state.loadingHistory;
    // (Axolithe répond ici : sa ligne, dans le fil, dit ce qu'il fait ; la carte restée prise aussi, avec de quoi la libérer.)
    $('compose-state').textContent = held
      ? ''
      : state.preparing
        ? 'Préparation des images…'
        : !busy && s.state === 'loading'
          ? 'Le modèle se charge…'
          : '';
    const generationHeld =
      s.busy || toolBusy || state.generating || state.operation || state.settingsLoading || !state.connected;
    axolithe.workflowsUI.setBusy(generationHeld);
    axolithe.holdGenerationSettings(
      generationHeld,
      toolBusy
        ? 'Attendez la fin de la création en cours.'
        : s.busy || state.generating
          ? 'Attendez la fin de la réponse en cours.'
          : '',
    );
    const logs = s.logs?.join('\n') || 'Les journaux apparaîtront au démarrage.';
    if ($('engine-logs').textContent !== logs) $('engine-logs').textContent = logs;
    if (s.error && $('config-error').hidden) {
      $('config-error').textContent = s.error;
      $('config-error').hidden = false;
    }
    axolithe.assetsUI.setBusy(state.generating || s.busy || toolBusy || state.updating || state.closingApp);
    if (state.closingApp)
      for (const control of document.querySelectorAll('button,input,textarea,select')) control.disabled = true;
    $('add-llm').disabled =
      state.settingsLoading ||
      state.operation ||
      state.generating ||
      state.generationSettingsWorking ||
      toolBusy ||
      !state.connected ||
      !state.settingsReady;
    $('global-instructions').disabled = $('add-llm').disabled;
    state.remoteUI?.lock($('add-llm').disabled);
    $('detected-model').disabled = $('add-llm').disabled || ['loading', 'stopping'].includes(s.state);
    $('llm-fields').disabled = $('add-llm').disabled || ['loading', 'stopping'].includes(s.state);
    $('remove-llm').disabled =
      $('detected-model').disabled ||
      !state.detectedModels?.some(item => item.id === state.llmPageId && item.id !== 'current');
    if (state.llmListKey && state.llmListKey !== axolithe.llmListKey()) axolithe.renderLLMList();
    // While a work goes on (0.6.81): the Paramètres say what they lock.
    const working = Boolean(state.work || state.generating || toolBusy);
    if ($('settings-held')) $('settings-held').hidden = !working || held;
    // (The creations' UI is made after the page's first run.)
    if (state.studio) {
      // A work the Studio held, over: left meanwhile, the Studio follows the page (it says it itself
      // at each end; asked again here, it changes nothing).
      state.studio.letGo?.();
      // The take of the Chat the Studio follows, over or no longer shown (0.6.96): it says it at once.
      state.studio.watch?.();
      // What greys « Générer » changed (a work began or ended): the Studio says it at once (0.6.86).
      state.studio.busyChanged?.();
    }
    // (Cartes graphiques) The LLM in use changed place (a service chosen, back here, « Où il tourne »): the block follows.
    // Never locked by a work under way (the prompt of 11/12, §9).
    state.paintGraphicsCards?.();
    // (21/12) La vue d'un sous-agent ouverte : la saisie lui écrit, le modèle et « Joindre » grisés avec leur raison.
    state.vueSousAgent?.peindre();
    // Sa réponse ne se cherche pas : Envoyer reste, grisé tant que rien n'est écrit ; Arrêter aussi, sauf quand l'une d'elles le fait.
    if (question) {
      $('send').hidden = false;
      $('cancel').hidden ||= !question.saisie.arret;
    }
  }
  /** Ce qui se passe si l'on envoie maintenant, et pourquoi le bouton est grisé (chat/envoi.mjs). */
  function lEnvoi() {
    const s = state.status;
    return etatDeLEnvoi({
      carte: Boolean(s.toolJob?.blocked),
      connecte: state.connected,
      moteur: s.state,
      operation: state.projectWorking || state.preparing || state.operation || state.loadingHistory,
      repond: busyHere(),
      // (21/12) Le modèle occupé par les réponses de cette page n'attend pas : le serveur les reçoit, chacune à sa place.
      ailleurs: leModeleRepond() && !anyTurn(),
      propose: Boolean(state.studio?.proposing?.()) && !proposalAway(),
      prend: axolithe.reponseQuiPrend(),
      ecrit: Boolean($('prompt').value.trim()),
      joint: state.images.length > 0 || state.videos.length > 0,
      dictee: state.dictation?.busy('chat')
        ? { occupe: true, bulle: state.dictation.sendTip?.('chat') || DICTATING, attendre: DICTATING }
        : { occupe: false },
      question: Boolean(state.demandes?.question()),
    });
  }
  const carteOccupee = suivreLaCarteOccupee({ dire: notice, montre: avisMontre });
  // Le dossier des modèles disparu ou revenu : l'avis, les Paramètres, puis le Studio et la Bobine relus.
  const dossierDesModeles = suivreLeDossierDesModeles({
    dire: notice,
    montre: avisMontre,
    changer: chemin => {
      axolithe.workflowsUI.modelsFolderMissing(chemin);
      void state.studio?.modelsFolderChanged?.();
      if ($('settings').open) void axolithe.workflowsUI.refresh({ settings: false }).catch(() => {});
    },
  });
  let statusRefreshing = false;
  async function refreshStatus(given = null) {
    if (statusRefreshing || state.updating || state.closingApp) return;
    statusRefreshing = true;
    try {
      const previous = state.status.state;
      const runnerBefore = state.status.runner?.state;
      const wasConnected = state.connected;
      const jobBefore = state.status.toolJob?.id;
      // The server was out of reach: back, it may be another one (restarted, a new key). The key is
      // asked for first, so that the question is not refused (0.5.128).
      if (!wasConnected && state.token) await serverRestarted();
      // The state said by its fil, as it changes: nothing to ask.
      state.status = given ?? (await (await api('status', undefined, { signal: AbortSignal.timeout(5000) })).json());
      axolithe.workflowsUI.updateRunner?.(state.status.runner);
      // A generation has just ended: the room takes the light of the new take (room.mjs).
      if (jobBefore && state.status.toolJob?.id !== jobBefore) state.onTakeDone?.();
      // The generation engine has just become ready: the Studio reads again what it offers. (0.6.503) Or it changed
      // otherwise: installed by the « Télécharger » of a model (« Préparation du moteur »), started, stopped or failed
      // on the way. The Studio says so, and « Reprendre » waits while it starts (studio/moteur.mjs, engineStarts): it said what
      // it had read before, the engine stopped. (Not a worker coming back after a take stopped: nothing changes then.)
      const runner = state.status.runner;
      if (runner?.state !== runnerBefore && (runner?.state === 'ready' || !runner?.recovering)) {
        state.studio?.invalidate?.({ tools: true });
        void state.studio?.prefetch?.();
      }
      state.connected = true;
      if (previous !== state.status.state || !wasConnected) axolithe.contextMeter.schedule();
      if (state.status.state !== previous) {
        $('live-status').textContent = labels[state.status.state];
        if (state.status.state === 'error')
          notice(state.status.error || 'Le moteur s’est arrêté. Consultez la configuration.');
      }
      carteOccupee(state.status);
      dossierDesModeles(state.status);
    } catch {
      state.connected = false;
      axolithe.contextMeter.schedule();
    } finally {
      statusRefreshing = false;
    }
    updateControls();
  }
  return { updateControls, lEnvoi, dossierDesModeles, refreshStatus };
}
