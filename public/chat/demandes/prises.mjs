/**
 * Moodix hésite sur vos prises : il vous relit ce qu'il a compris de vos remarques, à corriger dans le texte, ou vous
 * demande laquelle vous vouliez dire.
 */
import { champ } from '../../composants/champ.mjs';
import { icone, noeud } from '../../composants/noeud.mjs';
import { wholeWhenCut } from '../../help-tips.mjs';
import { blocDeDemande } from './bloc.mjs';

const ICONES = { audio: 'son', video: 'film', object: 'objet' };
/** L'image d'une prise ; un son, un objet sans image : son icône. */
const vue = ({ thumb, media }) => (thumb ? noeud('img', { src: thumb, alt: '', loading: 'lazy' }) : icone(ICONES[media] ?? 'cree'));
/** Une seule réponse, quoi qu'on presse. */
function uneFois(repondre) {
  let faite = false;
  return reponse => {
    if (faite) return;
    faite = true;
    repondre(reponse);
  };
}

/**
 * Ce qu'il a compris, une prise par ligne. `prises` : `{take, understood, thumb, media}` ; `repondre({validated, items})`,
 * une fois : les textes tels que vous les laissez.
 */
export function blocDesRemarques({ prises, repondre }) {
  const lignes = prises.map(prise => ({
    prise,
    texte: champ({
      lignes: true,
      valeur: prise.understood,
      traits: { 'aria-label': `Ce que Moodix a compris de la prise ${prise.take}`, maxlength: '200' },
    }),
  }));
  const dire = uneFois(validated => {
    bloc.occuper(true);
    for (const { texte } of lignes) texte.saisie.setAttribute('readonly', '');
    repondre({
      validated,
      items: lignes.map(({ prise, texte }) => ({ take: prise.take, understood: String(texte.saisie.value ?? '').trim() || '—' })),
    });
  });
  const bloc = blocDeDemande({
    nom: 'C’est bien ça ?',
    titre: 'C’est bien ça ?',
    phrase: 'Corrigez directement dans le texte.',
    corps: noeud(
      'div',
      { classe: 'demande-remarques' },
      ...lignes.map(({ prise, texte }) =>
        noeud(
          'div',
          { classe: 'demande-remarque' },
          noeud('span', { classe: 'demande-cadre' }, vue(prise), noeud('span', { classe: 'demande-numero mono', texte: `Prise ${prise.take}` })),
          texte,
        ),
      ),
    ),
    boutons: [
      { mot: 'Valider', sorte: 'oui', action: () => dire(true) },
      { mot: 'Non, pas ça', sorte: 'creux', action: () => dire(false) },
    ],
  });
  /** Répondre d'ailleurs : la réponse arrêtée, « non ». */
  return { ...bloc, repondre: dire };
}

/**
 * Laquelle ? Un clic sur une prise répond. `prises` : `{take, mots, thumb, media}` (`mots` : ce qu'elle montre) ;
 * `repondre({take})`, une fois, `{}` pour aucune.
 */
export function blocDuChoix({ question, prises, repondre }) {
  const titre = question || 'Laquelle préférez-vous ?';
  const dire = uneFois(take => {
    bloc.occuper(true);
    for (const carte of cartes) carte.disabled = true;
    repondre(Number.isInteger(take) ? { take } : {});
  });
  const cartes = prises.map(prise => {
    const mots = prise.mots && noeud('span', { classe: 'coupe', texte: prise.mots });
    const carte = noeud(
      'button',
      {
        classe: 'demande-cadre demande-choix',
        type: 'button',
        'aria-label': [`Prise ${prise.take}`, prise.mots].filter(Boolean).join(' : '),
        onclick: () => dire(prise.take),
      },
      vue(prise),
      noeud('span', { classe: 'etiquette' }, icone(ICONES[prise.media] ?? 'cree', 'petite'), `Prise ${prise.take}`, mots),
    );
    if (mots) wholeWhenCut(carte, mots);
    return carte;
  });
  const bloc = blocDeDemande({
    nom: titre,
    titre,
    corps: noeud('div', { classe: 'demande-prises' }, ...cartes),
    boutons: [{ mot: prises.length === 2 ? 'Aucune des deux' : 'Aucune', sorte: 'creux', action: () => dire(null) }],
  });
  return { ...bloc, repondre: dire };
}
