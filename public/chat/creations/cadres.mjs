/** La place des créations d'une réponse : leurs cadres côte à côte, retrouvés par la création qui les remplit. */
import { noeud } from '../../composants/noeud.mjs';
import { cadreDeCreation } from './cadre.mjs';

/** place → Map(création → ses cadres, dans l'ordre). */
const rangees = new WeakMap();

export const placeVide = () => noeud('div', { classe: 'creations' });

function ranger(place) {
  const nombre = place.children.length;
  place.dataset.rang = String(nombre === 4 ? 2 : Math.min(3, Math.max(1, nombre)));
}
export function ajouter(place, forme = {}) {
  const cadre = cadreDeCreation(forme);
  place.append(cadre.element);
  ranger(place);
  return cadre;
}
export function oter(place, cadre) {
  cadre.element.remove();
  ranger(place);
}
/** Un cadre retiré, remis là où il était : au bout, où il s'arrêtait. */
export function remettre(place, cadre) {
  place.append(cadre.element);
  ranger(place);
}
export const cadresDe = (place, cle) => rangees.get(place)?.get(cle) ?? [];
/** La création `cle` va se refaire : ce qu'elle a déjà donné reste, et ses prochains cadres sont neufs. */
export const oublier = (place, cle) => void rangees.get(place)?.delete(cle);

/**
 * Les cadres de la création `cle`, un par prise qui se fera (`nombre`), à sa forme. Ceux qui sont déjà là sont repris ;
 * un cadre qui montre quelque chose ne change plus. `mots` : ce qui distingue chacun, à la place de sa taille.
 */
export function placer(place, cle, { forme, nombre = 1, mots = [] }) {
  const ici = rangees.get(place) ?? new Map(),
    cadres = ici.get(cle) ?? [];
  rangees.set(place, ici.set(cle, cadres));
  while (cadres.length < nombre) cadres.push(ajouter(place, forme));
  while (cadres.length > nombre && cadres.at(-1).element.dataset.etat === 'vide') oter(place, cadres.pop());
  cadres.forEach((cadre, rang) => {
    if (cadre.element.dataset.etat !== 'vide') return;
    cadre.former(forme);
    if (mots.length === nombre) cadre.dire(mots[rang]);
  });
  return cadres;
}
/** Les cadres qui n'ont rien donné s'en vont : ceux de `cle`, ou de toute la place, `sauf` ceux qui attendent encore. */
export function vider(place, cle, sauf = () => false) {
  for (const [une, cadres] of rangees.get(place) ?? [])
    if (cle === undefined ? !sauf(une) : une === cle)
      for (const cadre of [...cadres])
        if (['vide', 'encours'].includes(cadre.element.dataset.etat)) {
          cadres.splice(cadres.indexOf(cadre), 1);
          oter(place, cadre);
        }
}
