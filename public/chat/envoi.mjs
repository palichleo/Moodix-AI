/**
 * « Que se passe-t-il si j'envoie, et pourquoi est-ce grisé ? » Une seule réponse, lue par le bouton, sa bulle, Entrée et la
 * dictée (page/commandes.mjs, `lEnvoi`) : aucun d'eux ne la refait.
 */
import { HELD_WORDS } from '../creation-mots.mjs';

/** Ce qui retient un message quoi qu'il dise, en une phrase ; '' : rien. */
function ceQuiRetient({ carte, connecte, moteur, operation, repond, ailleurs, propose }) {
  if (carte) return HELD_WORDS;
  if (!connecte) return 'Connexion interrompue';
  if (moteur === 'stopping') return 'Arrêt en cours…';
  if (operation) return 'Attendez la fin de l’opération en cours.';
  // Une proposition attend : le message lui répond, il part.
  return (repond || ailleurs) && !propose ? 'Attendez la fin de la réponse en cours.' : '';
}

/**
 * `carte` : la dernière création la tient encore ; `moteur` : son état ; `operation` : la page est au travail ; `repond` : Axolithe
 * répond ici ; `ailleurs` : le modèle répond à un autre onglet ; `propose` : une proposition attend dans le Studio ; `prend` : la
 * réponse d'ici prend un message de plus ; `ecrit`, `joint` : la saisie a des mots, des images ; `dictee` : elle écoute ou écrit, et
 * ce qu'en dit la flèche ({ occupe, bulle }, sinon { attendre }) ; `question` : elle tient la place de la saisie.
 */
export function etatDeLEnvoi({ prend, ecrit, joint, dictee, question, ...page }) {
  const retenue = ceQuiRetient(page),
    // Écrit pendant qu'Axolithe répond ici : il attend au serveur, et part avant sa prochaine réponse.
    attend = Boolean(prend && ecrit),
    retenu = Boolean(retenue) && !prend,
    // La flèche finit la dictée, et le message part avec ses mots : ils ne sont pas encore là.
    dicte = dictee.occupe && !retenu,
    grise = !attend && (dictee.occupe ? retenu : Boolean(retenue) || !(ecrit || joint));
  return {
    retenue,
    retenu,
    grise,
    cache: !attend && !dicte && page.repond && !page.propose,
    nom: dicte ? dictee.bulle : question ? 'Envoyer la réponse' : 'Envoyer le message',
    bulle:
      (dictee.occupe && (dicte ? dictee.bulle : dictee.attendre)) ||
      (page.carte && HELD_WORDS) ||
      (question && !attend && 'Choisissez une réponse, ou écrivez la vôtre') ||
      (grise && retenue) ||
      'Envoyer (Entrée)',
  };
}
