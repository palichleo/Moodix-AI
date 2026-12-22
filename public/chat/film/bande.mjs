/** La bande des plans d'un film : chacun son image, large comme sa durée ; celui qu'on voit est cerné. Un clic ouvre sa prise. */
import { noeud } from '../../composants/noeud.mjs';
import { layoutCaption } from '../../layout-boxes.mjs';
import { garnir } from './garnir.mjs';

/** `ouvrir(prise)` ; `vignette(prise)` : l'adresse de son image. */
export function bandeDesPlans({ ouvrir, vignette }) {
  const element = noeud('div', { classe: 'film-bande', role: 'group', 'aria-label': 'Plans du film' }),
    parts = new Map();
  function partDe({ rang, prompt, secondes, prise }) {
    const image = noeud('img', { alt: '', decoding: 'async', hidden: true }),
      mots = layoutCaption(prompt),
      nom = mots ? `Plan ${rang} : ${mots}` : `Plan ${rang}`;
    void vignette(prise).then(adresse => {
      image.hidden = !adresse;
      if (adresse) image.src = adresse;
    });
    return noeud(
      'button',
      { classe: 'film-part', type: 'button', 'aria-label': nom, data: { tip: nom }, style: `flex-grow: ${secondes}`, onclick: () => ouvrir(prise) },
      image,
    );
  }
  return {
    element,
    /** Seul un plan qui a changé se redessine. */
    mettre(plans) {
      for (const id of [...parts.keys()]) if (!plans.some(plan => plan.id === id)) parts.delete(id);
      for (const plan of plans) {
        const dit = JSON.stringify(plan);
        if (parts.get(plan.id)?.dit !== dit) parts.set(plan.id, { dit, part: partDe(plan) });
      }
      garnir(element, plans.map(plan => parts.get(plan.id).part));
    },
    /** Celui qu'on voit ; '' : aucun. */
    cerner(id) {
      for (const [un, { part }] of parts) part.classList.toggle('ici', un === id);
    },
  };
}
