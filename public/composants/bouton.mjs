/**
 * Les trois boutons, le mot nu, et l'icône seule (bouton.css).
 *
 *   bouton({ mot: 'Créer', sorte: 'clair', action })                 oui · creux (le défaut) · clair · doux
 *   bouton({ mot: 'Refaire', icone: 'refaire', action, eteint: 'Axolithe crée déjà.' })
 *   boutonIcone({ icone: 'x', nom: 'Fermer', action })
 */
import { eteindre, eteint, icone as dessin, noeud } from './noeud.mjs';

const SORTES = ['oui', 'creux', 'clair', 'doux'];

/** `eteint` : la raison pour laquelle il est indisponible. `bulle` : ce qu'il faut dire de plus que son mot. */
export function bouton({ mot, icone = '', sorte = 'creux', action, eteint: raison = '', bulle = '', classe = '' }) {
  if (!SORTES.includes(sorte)) throw new Error(`Bouton inconnu : ${sorte}`);
  const element = noeud(
    'button',
    { classe: ['neuf bouton', sorte, classe].filter(Boolean).join(' '), type: 'button', data: bulle ? { tip: bulle, nom: bulle } : {} },
    icone && dessin(icone),
    noeud('span', { texte: mot }),
  );
  element.onclick = evenement => !eteint(element) && action?.(evenement);
  if (raison) eteindre(element, raison);
  return element;
}

/** Une icône seule : `nom` est lu à voix haute, et montré dans sa bulle. */
export function boutonIcone({ icone, nom, action, taille = '', eteint: raison = '', classe = '' }) {
  if (!nom) throw new Error('Une icône seule a toujours un nom.');
  const element = noeud(
    'button',
    { classe: ['neuf bouton-icone', classe].filter(Boolean).join(' '), type: 'button', 'aria-label': nom, data: { tip: nom, nom } },
    dessin(icone, taille),
  );
  element.onclick = evenement => !eteint(element) && action?.(evenement);
  if (raison) eteindre(element, raison);
  return element;
}
