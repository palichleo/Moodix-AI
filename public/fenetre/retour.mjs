/** La page rechargée revient où elle était : sa conversation, son projet, son lieu, ce qui s'écrivait au Studio. Un nouvel onglet ouvre l'accueil. */
export const CLE = 'axolithe.onglet',
  CLE_STUDIO = 'axolithe.onglet.studio';

/**
 * `etat()` : `{ conversationId, projectId, view }` de la page ; `connue(id)`, `projetConnu(id)` : encore là ; `ouvrir(id)`,
 * `choisirLeProjet(id)`, `montrer(lieu)` ; `studio()` : lui, ses `garder()` et `reprendre()`. Rend `{ garder(), reprendre() }`.
 */
export function retourALOnglet({ etat, connue, projetConnu, ouvrir, choisirLeProjet, montrer, studio = () => null, memoire = globalThis.sessionStorage }) {
  /** Lu une fois. */
  const lire = cle => {
    try {
      const garde = JSON.parse(memoire?.getItem(cle) || 'null');
      memoire?.removeItem(cle);
      return garde;
    } catch {
      return null;
    }
  };
  return {
    /** La page s'en va : ce qu'elle montre, pour celle qui revient dans cet onglet. */
    garder() {
      const { conversationId, projectId, view } = etat();
      try {
        memoire?.setItem(CLE, JSON.stringify({ conversationId: connue(conversationId) ? conversationId : null, projectId, view }));
      } catch {
        // Sans la mémoire de l'onglet, un rechargement ouvre l'accueil.
      }
      try {
        memoire?.setItem(CLE_STUDIO, JSON.stringify(studio()?.garder() ?? null));
      } catch {
        // (À part : trop gros pour elle, le reste revient quand même.)
      }
    },
    /** Vrai quand l'onglet l'avait gardé. */
    async reprendre() {
      const garde = lire(CLE),
        ecrits = lire(CLE_STUDIO);
      if (!garde || typeof garde !== 'object' || etat().conversationId) return false;
      if (ecrits) studio()?.reprendre(ecrits);
      if (connue(garde.conversationId)) await ouvrir(garde.conversationId);
      else if (projetConnu(garde.projectId)) choisirLeProjet(garde.projectId);
      if (garde.view && garde.view !== 'chat') montrer(garde.view);
      return true;
    },
  };
}
