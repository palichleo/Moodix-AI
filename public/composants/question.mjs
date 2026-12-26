/**
 * Une question d'Axolithe : elle remplace celles du navigateur, qui arrêtaient toute la page et n'avaient rien d'elle. Ce qui
 * la pose attend la réponse, puis regarde de nouveau si la suite est toujours possible (la page a continué dessous) :
 *
 *   if (!(await demander('Retirer la clé Exa ?', { mots: 'La recherche continue sans clé.', oui: 'Retirer' }))) return;
 *
 * Entrée répond oui, Échap non ; le clavier revient ensuite là où il était. Venue d'elle-même (`entree: false`), pas d'un
 * geste : Entrée ne répond rien, elle peut finir une phrase que l'on tapait. Son dessin : panneau.css, « .question ».
 */
import { bouton } from './bouton.mjs';
import { noeud } from './noeud.mjs';

let posees = 0;

/** Rend vrai pour `oui`, faux pour `non` et pour Échap. */
export function demander(titre, { mots = '', oui = 'Continuer', non = 'Annuler', entree = true } = {}) {
  const id = `question-${++posees}`,
    accepter = bouton({ mot: oui, sorte: 'clair', action: () => repondre(true) }),
    refuser = bouton({ mot: non, sorte: 'doux', action: () => repondre(false) }),
    fenetre = noeud(
      'dialog',
      { classe: 'neuf question', 'aria-labelledby': id, 'aria-describedby': mots ? `${id}-mots` : null },
      noeud('h2', { id, texte: titre }),
      mots && noeud('p', { id: `${id}-mots`, texte: mots }),
      noeud('div', { classe: 'question-gestes' }, refuser, accepter),
    );
  let reponse = false;
  function repondre(dit) {
    reponse = dit;
    fenetre.close();
  }
  if (entree) accepter.setAttribute('autofocus', '');
  else fenetre.setAttribute('tabindex', '-1');
  return new Promise(suite => {
    // (Fermée aussi par Échap : c'est non.)
    fenetre.addEventListener('close', () => {
      fenetre.remove();
      suite(reponse);
    });
    document.body.append(fenetre);
    fenetre.showModal();
    // (Le navigateur l'aurait mis sur « Annuler ».)
    if (!entree) fenetre.focus();
  });
}
