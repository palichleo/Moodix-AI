/** La page rechargée revient où elle était : sa conversation, son projet, son lieu. Un nouvel onglet ouvre l'accueil. */
export const CLE = 'moodix.onglet';

/**
 * `etat()` : `{ conversationId, projectId, view }` de la page ; `connue(id)`, `projetConnu(id)` : encore là ; `ouvrir(id)`,
 * `choisirLeProjet(id)`, `montrer(lieu)`. Rend `{ garder(), reprendre() }`.
 */
export function retourALOnglet({ etat, connue, projetConnu, ouvrir, choisirLeProjet, montrer, memoire = globalThis.sessionStorage }) {
  return {
    /** La page s'en va : ce qu'elle montre, pour celle qui revient dans cet onglet. */
    garder() {
      const { conversationId, projectId, view } = etat();
      try {
        memoire?.setItem(CLE, JSON.stringify({ conversationId: connue(conversationId) ? conversationId : null, projectId, view }));
      } catch {
        // Sans la mémoire de l'onglet, un rechargement ouvre l'accueil.
      }
    },
    /** Vrai quand l'onglet l'avait gardé. */
    async reprendre() {
      let garde = null;
      try {
        garde = JSON.parse(memoire?.getItem(CLE) || 'null');
        memoire?.removeItem(CLE);
      } catch {}
      if (!garde || typeof garde !== 'object' || etat().conversationId) return false;
      if (connue(garde.conversationId)) await ouvrir(garde.conversationId);
      else if (projetConnu(garde.projectId)) choisirLeProjet(garde.projectId);
      if (garde.view && garde.view !== 'chat') montrer(garde.view);
      return true;
    },
  };
}
