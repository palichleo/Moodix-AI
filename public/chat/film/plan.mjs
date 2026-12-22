/** Un plan du film, sur sa ligne : son numéro, son cadre, ce qui s'y passe, sa durée ; raté, pourquoi, et de quoi le refaire. */
import { bouton } from '../../composants/bouton.mjs';
import { noeud } from '../../composants/noeud.mjs';
import { heldCause } from '../../creation-mots.mjs';
import { layoutCaption } from '../../layout-boxes.mjs';
import { cadreDePlan } from './cadre.mjs';
import { dureeDePlan } from './duree-de-plan.mjs';
import { RATEE } from './mots.mjs';

/**
 * `regler(plan, secondes)`, `refaire(plan)` : au serveur ; `ouvrir(prise)` : en grand ; `vignette(prise)` : l'adresse de son
 * image. `arrive` : il vient d'être écrit.
 */
export function ligneDePlan({ arrive, regler, bouger, ouvrir, refaire, vignette }) {
  let plan = {},
    dit = '',
    fin = null;
  const numero = noeud('span', { classe: 'film-numero mono' }),
    cadre = cadreDePlan({ ouvrir: () => ouvrir(plan.prise) }),
    texte = noeud('p', { classe: 'film-prompt' }),
    raison = noeud('p', { classe: 'film-raison', role: 'status', hidden: true }),
    suite = noeud('div', { classe: 'film-refaire', hidden: true }),
    temps = dureeDePlan({ regler: secondes => regler(plan, secondes), bouger }),
    element = noeud(
      'li',
      { classe: arrive ? 'film-plan arrive' : 'film-plan' },
      numero,
      cadre.element,
      noeud('div', { classe: 'film-dit' }, texte, raison, suite),
      temps.element,
    );
  // Coupé après deux lignes, il est entier dans sa bulle.
  texte.addEventListener('pointerover', () => {
    if (texte.scrollHeight > texte.clientHeight + 1) texte.dataset.tip = texte.textContent;
    else delete texte.dataset.tip;
  });

  function expliquer(phrase = '', geste = null) {
    raison.textContent = phrase;
    raison.hidden = !phrase;
    suite.replaceChildren(...(geste ? [geste] : []));
    suite.hidden = !geste;
  }
  function rate({ erreur, refaire: plus }) {
    const geste = bouton({
      mot: plus ? `Refaire en ${plus.mot}` : 'Refaire',
      sorte: 'doux',
      action: async () => {
        geste.disabled = true;
        await refaire(plan);
        geste.disabled = false;
      },
    });
    expliquer(heldCause(erreur) || RATEE, geste);
  }
  /** Son cadre, d'après son état. Rend la fin de l'ouverture du métal, s'il le couvrait. */
  function encadrer(avant) {
    const { etat, prise, rang } = plan;
    if (etat === 'encours') cadre.creer();
    else if (etat !== 'fait') cadre.vide({ avant: prise?.apercu ?? '', echec: etat === 'echec' });
    else {
      const faite = vignette(prise).then(adresse => cadre.faire(adresse, `plan ${rang}`));
      if (avant === 'encours') return faite.finally(() => (fin = null));
    }
    return null;
  }
  return {
    element,
    secondes: temps.secondes,
    /**
     * Tel que le serveur le dit : rien ne bouge de ce qui n'a pas changé. `durees` : ce que son modèle sait faire. Rend la fin
     * de l'ouverture du métal, tant qu'elle dure.
     */
    mettre(neuf, durees) {
      const mots = JSON.stringify([neuf, durees]);
      if (mots === dit) return fin;
      dit = mots;
      const avant = plan,
        { etat, rang } = (plan = neuf);
      element.dataset.etat = etat;
      numero.textContent = rang;
      if (neuf.prompt !== avant.prompt) texte.textContent = layoutCaption(neuf.prompt) ?? '';
      if (['fait', 'encours'].includes(etat)) temps.fixe(neuf.secondes ?? 0);
      else temps.reglable(neuf.secondes ?? 0, `Durée du plan ${rang}`, durees);
      if (etat === 'echec') rate(neuf);
      else if (etat !== avant.etat) expliquer();
      if (etat !== avant.etat || JSON.stringify(neuf.prise) !== JSON.stringify(avant.prise)) fin = encadrer(avant.etat);
      return fin;
    },
    /** Il attend son tour : ce qu'il attend, sous son prompt. */
    attendre(phrase) {
      if (plan.etat === 'attend') expliquer(phrase);
    },
    dire: cadre.dire,
  };
}
