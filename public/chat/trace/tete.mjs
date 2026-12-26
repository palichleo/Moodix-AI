/**
 * La ligne d'Axolithe en tête d'une réponse : la goutte tant qu'il travaille (au repos, ou quand il vous attend, l'Éclipse),
 * son nom, la frise, le temps, les tokens par seconde en entrée et en sortie, en direct puis en moyenne. Un clic ouvre la
 * trace, un autre la referme. Pendant que son modèle se charge, elle le dit à la place de la frise.
 */
import { noeud, icone } from '../../composants/noeud.mjs';
import { vif } from '../../vivant/vif.mjs';
import { tempsDit } from './etapes.mjs';
import { frise } from './frise.mjs';

/** Une vitesse, en tokens par seconde : « 1 760 », « 58 ». */
export const vitesseDite = valeur => Math.round(valeur).toLocaleString('fr-FR');
const positif = valeur => (Number.isFinite(valeur) && valeur > 0 ? valeur : null);
/**
 * Les vitesses que dit un morceau du moteur (`timings`) : `{lus, ecrits}`, chacune ou null ; null s'il n'en dit pas. Un
 * premier jeton n'a pas de vitesse : son temps part de lui (un million par seconde).
 */
export function vitessesLues(timings) {
  const lues = { lus: positif(timings?.prompt_per_second), ecrits: timings?.predicted_n < 2 ? null : positif(timings?.predicted_per_second) };
  return lues.lus === null && lues.ecrits === null ? null : lues;
}

export function teteDeReponse({ nom = 'Axolithe', ouvrir }) {
  const signe = noeud('span', { classe: 'tete-signe' }),
    // Le signet : la réponse a retenu ou changé quelque chose ; sa bulle le dit.
    marque = noeud('span', { classe: 'tete-signet', role: 'img', hidden: true }, icone('signet', 'petite')),
    traits = frise(),
    charge = noeud('span', { classe: 'tete-charge', hidden: true }),
    duree = noeud('span', { classe: 'tete-duree' }),
    vitesse = (dessin, dit) => {
      const nombre = noeud('b');
      return { nombre, element: noeud('span', { data: { tip: dit }, hidden: true }, icone(dessin), nombre) };
    },
    lus = vitesse('descend', 'Tokens d’entrée par seconde'),
    ecrits = vitesse('monte', 'Tokens de sortie par seconde'),
    vitesses = noeud('span', { classe: 'tete-vitesses', hidden: true }, lus.element, ecrits.element, noeud('em', { texte: 'tok/s' })),
    element = noeud(
      'button',
      { type: 'button', classe: 'tete', 'aria-expanded': 'false', 'aria-description': 'Voir ou cacher ce qu’Axolithe a fait', onclick: ouvrir },
      signe,
      noeud('span', { classe: 'tete-nom' }, noeud('span', { classe: 'coupe', texte: nom }), icone('chev', 'petite'), marque),
      traits.element,
      charge,
      duree,
      vitesses,
    );
  let vit = null;

  function poser(part, valeur, enCours) {
    part.element.hidden = valeur === null;
    part.element.classList.toggle('en-cours', enCours);
    if (valeur !== null && part.nombre.textContent !== valeur) part.nombre.textContent = valeur;
  }

  marque.addEventListener?.('animationend', () => marque.classList.remove('naissant'));

  return {
    element,
    frise: traits,
    /** `textes` : les souvenirs de la réponse (aucun : pas de signet) ; `arrive` : il vient d'être pris, il descend à sa place. */
    signet(textes, arrive = false) {
      const dit = textes.join(' ');
      if (dit && marque.hidden && arrive) marque.classList.add('naissant');
      if (!dit) marque.classList.remove('naissant');
      else if (marque.dataset.tip !== dit) {
        marque.dataset.tip = dit;
        marque.setAttribute('aria-label', 'Retenu : ' + dit);
      }
      marque.hidden = !dit;
    },
    /** `vivante` : elle travaille ; `ouvrable` : il y a une trace à ouvrir ; `ms` : son temps, ou null. */
    dire({ vivante, ouvrable, ouverte, ms }) {
      if (vit !== vivante) {
        vit = vivante;
        signe.replaceChildren(vivante ? vif('goutte', { classe: 'grande' }) : icone('eclipse'));
      }
      element.disabled = !ouvrable;
      element.setAttribute('aria-expanded', String(ouverte));
      duree.textContent = ms === null ? '' : tempsDit(ms);
    },
    /** Les vitesses : `lus`, `ecrits` (null : pas connue) ; `sens` : celle qui se fait (`lit`, `ecrit`), rien une fois finie. */
    vitesses({ lus: entree, ecrits: sortie, sens = '' }) {
      poser(lus, entree === null ? null : vitesseDite(entree), sens === 'lit');
      // Pendant sa première lecture, il n'a rien écrit encore : « – ». Ensuite, la dernière connue reste.
      poser(ecrits, sortie !== null ? vitesseDite(sortie) : sens === 'lit' ? '–' : null, sens === 'ecrit');
      vitesses.hidden = lus.element.hidden && ecrits.element.hidden;
      // (Leur largeur n'est réservée que pendant qu'elles bougent : finie, « ↓ 912 » se lit sans trou.)
      vitesses.classList.toggle('en-direct', Boolean(sens));
    },
    /** « Le modèle se charge · 0:42 · 35 % », à la place de la frise ; '' : la frise revient. */
    charge(texte) {
      charge.textContent = texte;
      charge.hidden = !texte;
      traits.element.hidden = Boolean(texte);
    },
  };
}
