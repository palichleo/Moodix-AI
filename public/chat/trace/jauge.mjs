/**
 * Un allègement de la conversation : ce qui est gardé et ce qui est retiré, sur la fenêtre du modèle. Rien n'est inventé :
 * tant que le résumé s'écrit, ce qui partira n'est pas chiffré ; sans fenêtre connue, il n'y a pas de maximum.
 */
import { noeud } from '../../composants/noeud.mjs';
import { vif } from '../../vivant/vif.mjs';

/** « 118 k » : des tokens en milliers. */
export const milliers = tokens => `${Math.ceil((Number(tokens) || 0) / 1000)} k`;

/** « 118 k → 31 k », ou la taille d'avant seule tant que celle d'après n'est pas connue. */
export const tailles = compact =>
  Number.isFinite(compact?.apres) ? `${milliers(compact.avant)} → ${milliers(compact.apres)}` : milliers(compact?.avant);

const compris = (valeur, haut) => (Number.isFinite(valeur) ? Math.min(Math.max(0, valeur), haut) : null);
/**
 * Les parts de la jauge, en tokens : `garde`, `retire`, `reste` (la place libre de la fenêtre) et `fenetre`, ou null quand
 * elle n'est pas connue. Pendant un résumé, `garde` est ce qui l'est à coup sûr (`sur`), `retire` ce qui peut partir.
 */
export function parts(compact) {
  const avant = Math.max(0, Number(compact?.avant) || 0),
    garde = compris(compact?.apres, avant) ?? compris(compact?.sur, avant) ?? 0,
    fenetre = Number.isFinite(compact?.fenetre) && compact.fenetre > 0 ? compact.fenetre : null;
  return { garde, retire: avant - garde, reste: Math.max(0, (fenetre ?? avant) - avant), fenetre };
}

const lignes = textes => (Array.isArray(textes) ? textes : []).filter(texte => typeof texte === 'string' && texte).map(texte => noeud('li', { texte }));

export function jauge({ compact, vivante }) {
  const { garde, retire, reste, fenetre } = parts(compact),
    su = Number.isFinite(compact.apres),
    trait = noeud(
      'div',
      { classe: 'jauge-trait', 'aria-hidden': 'true' },
      noeud('span', { classe: 'garde', style: `flex-grow: ${garde}` }),
      vivante ? vif('filet') : noeud('span', { classe: 'retire' }),
      noeud('span', { classe: 'reste', style: `flex-grow: ${reste}` }),
    );
  trait.children[1].style.flexGrow = String(retire);
  const resume = String(compact.resume ?? '')
    .split('\n')
    .filter(ligne => ligne.trim())
    // Ses rubriques (« ## Goal ») en titres.
    .map(ligne => (ligne.startsWith('## ') ? noeud('p', { classe: 'titre', texte: ligne.slice(3) }) : noeud('p', { texte: ligne })));
  return noeud(
    'div',
    { classe: 'prose jauge' },
    noeud(
      'div',
      {},
      trait,
      noeud(
        'div',
        { classe: 'jauge-mots' },
        noeud('span', { classe: 'gardes', texte: garde ? `${milliers(garde)} gardés` : '' }),
        noeud('span', { texte: su ? `${milliers(retire)} retirés` : '' }),
        noeud('span', { texte: fenetre ? `${milliers(fenetre)} au plus` : '' }),
      ),
    ),
    compact.gardes?.length || compact.retires?.length
      ? noeud('div', { classe: 'jauge-listes' }, noeud('ul', { classe: 'gardes' }, ...lignes(compact.gardes)), noeud('ul', { classe: 'retires' }, ...lignes(compact.retires)))
      : null,
    ...resume,
  );
}
