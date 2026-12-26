/**
 * La mémoire dans la page : les gestes d'un souvenir, l'événement du fil, le bloc et la page des Paramètres. La liste
 * n'est lue que quand son bloc ou sa page s'ouvrent : ouvrir une conversation ne demande rien de plus.
 */
import { wholeWhenCut } from '../help-tips.mjs';
import { oublierDansLesMessages, rangerLaMemoire } from './fil.mjs';
import { listeDeLaMemoire } from './liste.mjs';
import { blocDeLaMemoire } from './reglages.mjs';
import { memoireDuServeur } from './serveur.mjs';

export function memoireDeLaPage(axolithe) {
  const { $, state, api, notice, holderOf, messagesOf, allAsides } = axolithe;
  const serveur = memoireDuServeur(api);
  /** Oubliés (`ids` ; rien : tous) : plus aucun « Rappelé » de la page ne les montre, comme à la réouverture. */
  function sortir(ids) {
    for (const tenue of [state, ...allAsides()]) oublierDansLesMessages(tenue.messages, ids);
    for (const dans of [$('messages'), ...allAsides().map(cote => cote.nodes)])
      for (const article of dans.children ?? []) article.trace?.oublier(ids);
  }
  const gestes = {
    ...serveur,
    async oublier(id) {
      const souvenir = await serveur.oublier(id);
      sortir([id]);
      return souvenir;
    },
    async toutOublier() {
      const rendu = await serveur.toutOublier();
      sortir(null);
      return rendu;
    },
  };
  // « Axolithe / Mémoire » coupé par une fenêtre étroite se lit en entier au survol.
  wholeWhenCut($('memoire-titre'));
  /** Ouvrir une ancienne conversation, depuis la réflexion ou depuis les Paramètres (qui se ferment). */
  function ouvrirConversation(id) {
    if (!(state.historyItems ?? []).some(item => item.id === id)) return notice('Cette conversation n’est plus dans votre historique.');
    if ($('settings').open) axolithe.requestSettingsClose(() => axolithe.openInFace(id));
    else void axolithe.openInFace(id);
  }
  const bloc = blocDeLaMemoire({ $, api, notice, relire: () => relire() }),
    liste = listeDeLaMemoire({ racine: () => $('memoire-liste'), gestes, projets: () => state.projects, notice, ouvrirConversation, change: lue => bloc.dire(lue) });
  let demande = 0;
  async function relire() {
    const mienne = ++demande;
    try {
      const lue = await gestes.lire();
      // Une lecture partie après celle-ci dira mieux.
      if (mienne !== demande) return;
      bloc.dire(lue);
      liste.dire(lue);
    } catch (erreur) {
      notice(erreur.message);
    }
  }
  const memoireUI = {
    gestes,
    ouvrirConversation,
    /** La page `page` d'« Axolithe » est montrée ('' : l'onglet, avec son bloc ; `memoire` : la liste). */
    montree(page) {
      if (page === 'memoire') liste.ouvrir();
      if (page === '' || page === 'memoire') void relire();
    },
    recevoir(evenement) {
      if (evenement?.liste) {
        if ($('settings').open && $('settings').dataset.tab === 'ai') void relire();
        return;
      }
      const { conversation, rang, etapes } = evenement ?? {};
      if (typeof conversation !== 'string' || !Number.isInteger(rang) || !Array.isArray(etapes)) return;
      // Oublié par la conversation (« oublie ça ») ou ailleurs : le serveur le dit ici.
      const oublies = etapes.filter(etape => etape?.souvenir?.oublie === true).map(etape => etape.souvenir.id);
      if (oublies.length) sortir(oublies);
      rangerLaMemoire(
        {
          messages: holderOf(conversation).messages,
          traces: [...(messagesOf(conversation).children ?? [])].map(article => article.trace).filter(Boolean),
        },
        { rang, etapes },
      );
    },
  };
  return { memoireUI };
}
