/** « À vous » : une demande attend plus bas dans le fil, hors de vue. Un clic y mène. */
import { bouton } from '../../composants/bouton.mjs';
import { signe } from '../../composants/signe.mjs';

/** `racine` : la demande (file.mjs) ; `zone` : ce qui défile ; `ou` : où poser le bouton, au-dessus de la saisie. */
export function rappelDeDemande({ racine, zone, ou }) {
  const element = bouton({
      mot: 'À vous',
      classe: 'rappel',
      action: () => {
        zone.scrollTo({ top: zone.scrollHeight, behavior: 'smooth' });
        // Le bouton s'en va : le clavier va à la demande, sur aucune de ses réponses.
        racine.firstElementChild?.focus({ preventScroll: true });
      },
    }),
    marque = signe('a-vous');
  // (Son mot le dit déjà.)
  marque.setAttribute('aria-hidden', 'true');
  element.prepend(marque);
  element.hidden = true;
  ou.append(element);
  let enVue = true;
  const suivre = () => (element.hidden = racine.hidden || enVue);
  new IntersectionObserver(
    entrees => {
      enVue = entrees.at(-1).isIntersecting;
      suivre();
    },
    { root: zone },
  ).observe(racine);
  return { element, suivre };
}
