/**
 * Le fond suit la page : quelle lumière est choisie (room.mjs, `data-lighting`), où l'on est, ce qu'Axolithe fait. Il lit
 * ce que la page dit déjà d'elle-même (ses attributs) ; `dire` lui donne le reste.
 */
import { poserEssence } from './essence.mjs';
import { preparerLeVif } from './vif.mjs';

/** Où l'on est : chat, archives, studio, prise, reglages, interface. */
export function lieuDeLaPage(corps, reglages) {
  if (corps.dataset.take === 'open') return 'prise';
  if (reglages?.open) return reglages.dataset.tab === 'interface' ? 'interface' : 'reglages';
  return { studio: 'studio', library: 'archives' }[corps.dataset.view] ?? 'chat';
}

export function setupFond({ page = document, vue = globalThis } = {}) {
  const racine = page.documentElement,
    corps = page.body,
    reglages = page.getElementById('settings'),
    essence = poserEssence(page.getElementById('room-essence'), page.getElementById('room-essence-peinte'), vue);
  let dit = { etat: 'repos', vide: true };
  function suivre() {
    essence.mettre(racine.dataset.lighting === 'essence');
    essence.figer(racine.dataset.creation === 'true');
    essence.suivre({ lieu: lieuDeLaPage(corps, reglages), ...dit });
    // L'anodisée lit la même chose dans fond.css.
    const fond = dit.etat === 'repos' && dit.vide ? 'vide' : dit.etat;
    if (racine.dataset.fond !== fond) racine.dataset.fond = fond;
  }
  const regard = new vue.MutationObserver(suivre);
  regard.observe(racine, { attributes: true, attributeFilter: ['data-lighting', 'data-creation'] });
  regard.observe(corps, { attributes: true, attributeFilter: ['data-view', 'data-take'] });
  if (reglages) regard.observe(reglages, { attributes: true, attributeFilter: ['open', 'data-tab'] });
  suivre();
  // La matière des signes, une fois la page ouverte et au repos : le premier message n'attend rien.
  vue.setTimeout(() => (vue.requestIdleCallback ?? vue.setTimeout)(preparerLeVif), 1500);
  return {
    /** Ce que fait la conversation montrée : `etat` (travail, demande, repos) et si elle est encore vide. */
    dire({ etat, vide }) {
      if (etat === dit.etat && vide === dit.vide) return;
      dit = { etat, vide };
      suivre();
    },
    etat: essence.etat,
  };
}
