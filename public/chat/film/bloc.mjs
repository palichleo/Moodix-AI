/**
 * Le film pendant qu'il s'écrit, attend ou se crée : le bloc noir, son titre, une ligne par plan. Une croix l'arrête, au bout
 * du titre, là quand on y vient.
 */
import { boutonIcone } from '../../composants/bouton.mjs';
import { icone, noeud } from '../../composants/noeud.mjs';
import { wholeWhenCut } from '../../help-tips.mjs';
import { garnir } from './garnir.mjs';
import { duree, plansDits } from './mots.mjs';
import { ligneDePlan } from './plan.mjs';

/** `arreter()` : ses plans quittent la file ; le reste : les gestes d'une ligne (plan.mjs). */
export function blocDuFilm({ arreter, ...gestes }) {
  const nom = noeud('span', { classe: 'film-nom coupe' }),
    compte = noeud('span', { classe: 'film-compte' }),
    total = noeud('span', { classe: 'mono film-total' }),
    croix = boutonIcone({ icone: 'x', nom: 'Arrêter', taille: 'petite', classe: 'film-arret', action: arreter }),
    plans = noeud('ol', { classe: 'film-plans' }),
    element = noeud('div', { classe: 'film-bloc' }, noeud('div', { classe: 'film-tete' }, icone('film', 'petite'), nom, compte, total, croix), plans),
    lignes = new Map();
  /** Les trous de la bobine : le film dure plus que la somme de ses plans. */
  let trous = 0;
  wholeWhenCut(nom);
  const totaliser = () => (total.textContent = duree([...lignes.values()].reduce((somme, ligne) => somme + ligne.secondes(), Math.max(0, trous))));

  return {
    element,
    /**
     * La vue du serveur. `ecrit` : Axolithe en écrit encore, le nombre de plans n'est pas su ; `arretable` : il y a quoi arrêter.
     * Rend les ouvertures du métal qui durent encore.
     */
    mettre({ name, plans: siens, secondes = 0, durees }, { ecrit = false, arretable = false } = {}) {
      nom.textContent = name;
      compte.textContent = ecrit ? '' : plansDits(siens.length);
      croix.hidden = !arretable;
      trous = secondes - siens.reduce((somme, plan) => somme + (plan.secondes ?? 0), 0);
      for (const id of [...lignes.keys()]) if (!siens.some(plan => plan.id === id)) lignes.delete(id);
      const fins = siens.map(plan => {
        if (!lignes.has(plan.id)) lignes.set(plan.id, ligneDePlan({ ...gestes, arrive: ecrit, bouger: totaliser }));
        return lignes.get(plan.id).mettre(plan, durees);
      });
      garnir(plans, siens.map(plan => lignes.get(plan.id).element));
      totaliser();
      return fins.filter(Boolean);
    },
    /** Où en est le plan `id`, qui se crée ; ce qu'il attend, s'il attend son tour. */
    dire: (id, ou) => lignes.get(id)?.dire(ou),
    attendre: (id, phrase) => lignes.get(id)?.attendre(phrase),
  };
}
