/**
 * Axolithe hésite sur vos prises : il vous relit ce qu'il a compris de vos remarques, à corriger dans le texte, ou vous
 * demande laquelle vous vouliez dire. Deux questions, à la place de la saisie (question.mjs).
 */
import { icone, noeud } from '../../composants/noeud.mjs';
import { wholeWhenCut } from '../../help-tips.mjs';
import { blocDeQuestion } from './question.mjs';

const ICONES = { audio: 'son', video: 'film', object: 'objet' };
/** L'image d'une prise ; un son, un objet sans image : son icône. */
const vue = ({ thumb, media }) => (thumb ? noeud('img', { src: thumb, alt: '', loading: 'lazy' }) : icone(ICONES[media] ?? 'cree'));
/** Une seule réponse, quoi qu'on presse ; `bloc()` : la question, qui se fige. */
function uneFois(bloc, repondre) {
  let faite = false;
  return reponse => {
    if (faite) return;
    faite = true;
    bloc().occuper(true);
    repondre(reponse);
  };
}

/**
 * Ce qu'il a compris, une prise par ligne. `prises` : `{take, understood, thumb, media}` ; `repondre({validated, items})`,
 * une fois : les textes tels que vous les laissez.
 */
export function blocDesRemarques({ prises, repondre }) {
  const textes = prises.map(({ take, understood }) => {
    const texte = noeud('textarea', { classe: 'interroge-texte', rows: '1', maxlength: '200', 'aria-label': `Ce qu’Axolithe a compris de la prise ${take}` });
    texte.value = understood;
    return texte;
  });
  const dire = uneFois(
    () => bloc,
    validated => {
      for (const texte of textes) texte.setAttribute('readonly', '');
      repondre({ validated, items: prises.map(({ take }, rang) => ({ take, understood: textes[rang].value.trim() || '—' })) });
    },
  );
  const bloc = blocDeQuestion({
    nom: 'C’est bien ça ?',
    phrase: ['C’est bien ça ?'],
    precision: 'Corrigez dans le texte',
    corps: noeud(
      'div',
      { classe: 'interroge-remarques defile' },
      ...prises.map((prise, rang) =>
        noeud(
          'label',
          { classe: 'interroge-remarque' },
          noeud('span', { classe: 'interroge-vignette' }, vue(prise), noeud('span', { classe: 'interroge-numero mono', texte: `Prise ${prise.take}` })),
          textes[rang],
        ),
      ),
    ),
    reponses: [
      { mot: 'C’est ça', action: () => dire(true) },
      { mot: 'Non, pas ça', sortie: true, action: () => dire(false) },
    ],
  });
  return bloc;
}

/**
 * Laquelle ? Un clic sur une prise répond. Vos mots aussi : aucune n'est alors choisie, et le modèle les lit juste après.
 * `prises` : `{take, mots, thumb, media}` (`mots` : ce qu'elle montre) ; `repondre({take})`, une fois, `{}` pour aucune.
 */
export function blocDuChoix({ question, prises, repondre }) {
  const titre = question || 'Laquelle préférez-vous ?',
    dire = uneFois(() => bloc, take => repondre(Number.isInteger(take) ? { take } : {})),
    aucune = () => dire(null);
  const bloc = blocDeQuestion({
    nom: titre,
    phrase: [titre],
    images: prises.map(prise => ({
      nom: [`Prise ${prise.take}`, prise.mots].filter(Boolean).join(' : '),
      vue: [vue(prise), noeud('span', { classe: 'etiquette' }, `Prise ${prise.take}`, prise.mots ? noeud('span', { classe: 'coupe', texte: prise.mots }) : null)],
      action: () => dire(prise.take),
    })),
    reponses: [{ mot: prises.length === 2 ? 'Aucune des deux' : 'Aucune', sortie: true, action: aucune }],
    enMots: aucune,
  });
  // Coupé, ce qu'elle montre se lit en entier dans sa bulle.
  for (const image of bloc.element.querySelectorAll('.interroge-image')) if (image.querySelector('.coupe')) wholeWhenCut(image, image.querySelector('.coupe'));
  return bloc;
}
