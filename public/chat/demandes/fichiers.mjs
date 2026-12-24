/**
 * Les fichiers dont parle une question, l'un sous l'autre : ce qui ne reviendra pas et pourquoi, ce qui sera supprimé, puis ce qui
 * revient, « maintenant › avant ». Chacun est dit depuis le dossier qui les contient tous ; sa bulle donne le chemin entier.
 */
import { icone, noeud } from '../../composants/noeud.mjs';
import { visible } from './mots.mjs';

/** Une racine seule (« C:\ ») ne se retire pas : le chemin ne dirait plus sur quel disque il est. */
const RACINE = /^(?:[a-z]:)?[\\/]*$/i;

/** Le dossier qui contient tous ces chemins, sa barre au bout ; '' : aucun. */
export function dossierDe(chemins) {
  const morceaux = chemins.map(chemin => chemin.split(/(?<=[\\/])/));
  let combien = 0;
  while (morceaux.length && morceaux.every(un => combien < un.length - 1 && un[combien] === morceaux[0][combien])) combien++;
  const dossier = morceaux[0]?.slice(0, combien).join('') ?? '';
  return RACINE.test(dossier) ? '' : dossier;
}

/** `groupes` : `{titre, rangs: [{ici, apres}]}`, des chemins ; `apres` : où il ira, s'il change de place. */
export function listeDesFichiers(groupes) {
  const depuis = dossierDe(groupes.flatMap(({ rangs }) => rangs.flatMap(({ ici, apres }) => (apres ? [ici, apres] : [ici])))).length,
    court = chemin => noeud('span', { classe: 'coupe', texte: visible(chemin.slice(depuis)) });
  return noeud(
    'div',
    { classe: 'interroge-liste defile' },
    ...groupes.map(({ titre, rangs }) =>
      noeud(
        'div',
        { classe: 'interroge-groupe' },
        noeud('p', { texte: titre }),
        rangs.length > 0 &&
          noeud(
            'ul',
            {},
            ...rangs.map(({ ici, apres = '' }) =>
              noeud('li', { classe: apres ? 'mono va-ailleurs' : 'mono', data: { tip: [ici, apres].filter(Boolean).map(visible).join('\n') } }, court(ici), ...(apres ? [icone('droite', 'petite'), court(apres)] : [])),
            ),
          ),
      ),
    ),
  );
}
