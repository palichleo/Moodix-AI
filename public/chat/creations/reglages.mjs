/**
 * Les réglages d'une création proposée : ses mots, soulignés quand un clic les change. C'est le serveur qui dit lesquels,
 * dans quel ordre, et ce qu'il faut lui renvoyer : la page ne connaît aucun modèle.
 */
import { ouvrirMenu } from '../../composants/menu.mjs';
import { noeud } from '../../composants/noeud.mjs';

const NOMS = { modele: 'Modèle', format: 'Format', taille: 'Taille', duree: 'Durée', son: 'Son', finesse: 'Finesse', nombre: 'Nombre' };

/** `choix` : `[{ cle, mot, eteint, liste: [{ mot, choisi, change, eteint }] }]` ; `changer(change, cle)`. */
export function ligneDesReglages(choix, changer) {
  const un = ({ cle, mot, eteint = '', liste = [] }) => {
    const nom = NOMS[cle] ?? '';
    // Une seule valeur possible : le mot seul, et pourquoi dans sa bulle.
    if (!liste.length) return noeud('span', { classe: 'creation-reglage', texte: mot, data: { cle, ...(eteint ? { tip: eteint } : {}) } });
    const bouton = noeud('button', {
      classe: 'creation-reglage change',
      type: 'button',
      texte: mot,
      'aria-label': nom ? `${nom} : ${mot}` : mot,
      'aria-haspopup': 'menu',
      data: { cle },
    });
    bouton.onclick = () =>
      ouvrirMenu(
        bouton,
        liste.map(valeur => ({
          mot: valeur.mot,
          choisi: Boolean(valeur.choisi),
          eteint: valeur.eteint ?? '',
          action: () => valeur.change && !valeur.choisi && changer(valeur.change, cle),
        })),
        { nom, aligne: 'start' },
      );
    return bouton;
  };
  return noeud('div', { classe: 'creation-reglages', role: 'group', 'aria-label': 'Réglages' }, ...choix.map(un));
}
