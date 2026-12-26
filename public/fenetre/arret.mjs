/**
 * Axolithe s'arrête ou redémarre : ce qui n'est pas gardé l'est d'abord ; refusé, il reste ouvert et le dit.
 */
import { creationFinie } from '../conversations/registre.mjs';
import { serveurEnPlace } from '../page/serveur.mjs';
import { compactSession } from './reprise.mjs';

export function arret(axolithe) {
  const {
    $, state, api, notice, demander, settingsKept, updateControls, persistConversation, historiqueEcrit, settingsRefused,
    sessionOfPage, rendreLaSession, rechargerApres,
  } = axolithe;
  /** Ce que la bobine n'a pas encore gardé l'est avant qu'Axolithe s'arrête : refusé, il reste ouvert et le dit. */
  async function bobineGardee() {
    if ((await state.studio?.bobine?.().garder?.()) === false)
      throw Error('La bobine n’a pas été enregistrée. L’application reste ouverte.');
  }
  /** Avant de s'arrêter : les réglages en main (`reglages`), la bobine, puis la conversation. */
  async function toutGarder(reglages) {
    await reglages;
    await bobineGardee();
    if (!(await persistConversation()))
      throw Error('La conversation n’a pas été sauvegardée. L’application reste ouverte.');
    await historiqueEcrit();
  }
  async function shutdownApplication({ confirmed = false } = {}) {
    const retenu = () => state.closingApp || (!confirmed && $('shutdown-app').disabled);
    if (retenu() || (await state.programmes?.laisserPartir()) === false || retenu()) return;
    // (0.6.800) The settings save themselves: what they hold in hand is kept before the server stops.
    const kept = settingsKept();
    const controls = [...document.querySelectorAll('button,input,textarea,select')].map(control => [
      control,
      control.disabled,
    ]);
    state.closingApp = true;
    updateControls();
    try {
      await toutGarder(kept);
      await api('shutdown', {});
      state.connected = false;
      $('settings').close();
      // (0.6.592) Dans la fenêtre d'Axolithe, elle se ferme aussi (desktop/src/main.rs, WATCH et CLOSED).
      if (typeof globalThis.axolitheFermer === 'function') globalThis.axolitheFermer();
      else notice('Application arrêtée. Vous pouvez fermer cet onglet.');
    } catch (error) {
      state.closingApp = false;
      for (const [control, disabled] of controls) control.disabled = disabled;
      // (Les Paramètres, d'où l'on ferme, couvrent l'avis de la page.)
      settingsRefused(error);
    } finally {
      updateControls();
    }
  }
  /**
   * « Redémarrer » (Settings, beside « Fermer l'application »): the application starts again by
   * itself, its server and its model, from the files of its folder. The open conversation, its draft
   * and its images are kept for the page to take back, as after an update; the page loads again
   * from the new instance once it answers.
   */
  async function restartApplication({ confirmed = false } = {}) {
    const retenu = () => state.closingApp || (!confirmed && $('restart-app').disabled);
    if (retenu() || (await state.programmes?.laisserPartir({ redemarrer: true })) === false || retenu()) return;
    // (0.6.800) The settings save themselves: what they hold in hand is kept before the server restarts.
    const kept = settingsKept();
    const token = state.token;
    state.closingApp = true;
    updateControls();
    try {
      await toutGarder(kept);
      $('settings').close();
      // (22/12) La barre en bas à gauche le dit, comme pour une mise à jour.
      state.miseAJour.redemarre(true);
      await api('relaunch', {
        always: true,
        session: compactSession(sessionOfPage()),
      });
      const deadline = Date.now() + 120000;
      // Whether the instance that was to leave is the one that answers still.
      let same = false;
      while (Date.now() < deadline) {
        await new Promise(resolve => setTimeout(resolve, 750));
        try {
          const next = await serveurEnPlace(2000);
          if (next?.token && next.token !== token) {
            // Ce qui a été écrit pendant ce temps.
            await rendreLaSession(next.token, compactSession(sessionOfPage()), true).catch(() => {});
            return rechargerApres();
          }
          same = next?.token === token;
        } catch {
          // Between the two instances: nothing answers for a moment.
          same = false;
        }
      }
      // (0.6.357) It never left: the copy it kept for the page that was to come back is given up. Left there, the
      // next loading of the page took back an older conversation and its draft, « Application redémarrée.
      // Conversation restaurée. », for a restart that never was.
      if (same) await api('updates/session/clear', {}).catch(() => {});
      throw Error('Axolithe n’a pas redémarré. Fermez-le, puis rouvrez-le.');
    } catch (error) {
      state.closingApp = false;
      state.miseAJour.redemarre(false);
      settingsRefused(error);
    } finally {
      updateControls();
    }
  }
  // (0.6.588) Asked by the window of Axolithe when it is closed (desktop/src/main.rs, making): whether a creation is being
  // made or waits for its turn in this page, to go by itself. Closed then, the window stays near the clock until its end,
  // and closes after it; otherwise it closes at once. A take being made (the server says it too), the queue of the
  // Studio, a series of the Bobine, its film being exported. Not an answer of the chat, nor what waits for the user (a
  // proposal, a queue paused).
  const creationsEnCours = () => {
    const job = state.status?.toolJob;
    return Boolean(
      (job && !job.blocked && !creationFinie(job)) ||
        ['studio', 'follow'].includes(state.work?.kind) ||
        state.studio?.bobine?.()?.creating?.(),
    );
  };
  /** Une bobine refusée au disque (plein) serait perdue avec la fenêtre : un dernier essai, puis la question. */
  let bobineDemandee = false;
  const bobineEnQuestion = () => bobineDemandee;
  async function laisserLaBobine() {
    const bobine = state.studio?.bobine?.();
    if (!bobine?.refusee?.()) return true;
    bobineDemandee = true;
    try {
      return (
        (await bobine.garder()) ||
        (await demander('Fermer Axolithe ?', { mots: 'La bobine n’a pas été enregistrée.', oui: 'Fermer' }))
      );
    } finally {
      bobineDemandee = false;
    }
  }
  return { shutdownApplication, restartApplication, creationsEnCours, bobineEnQuestion, laisserLaBobine };
}
