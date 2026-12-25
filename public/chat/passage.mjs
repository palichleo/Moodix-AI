/**
 * De l'accueil à la conversation : la même saisie. Vos mots s'envolent dans leur bulle pendant qu'elle descend et se
 * resserre ; les conversations récentes s'enfoncent ; la réponse arrive au milieu.
 *
 * `partir()` se demande juste avant que la page change, et rend ce qui joue le passage une fois qu'elle a changé, dans le
 * même tour : rien ne se voit entre les deux. Hors de l'accueil, ou avec « moins d'animations », il ne se passe rien.
 */
import { direSiVide } from './vide.mjs';

const PASSE = 'cubic-bezier(.5,0,.1,1)',
  DOUX = 'cubic-bezier(.3,.9,.2,1)';

export function partir({ page = document, saisie, texte, fil, recentes }) {
  const vue = page.defaultView,
    avant = fil.childElementCount === 0 && saisie.getBoundingClientRect?.();
  if (!avant?.height || !saisie.animate || vue.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return () => {};
  const mots = texte.getBoundingClientRect(),
    taille = parseFloat(vue.getComputedStyle(texte).fontSize);
  return () => {
    direSiVide(fil);
    const apres = saisie.getBoundingClientRect(),
      va = (element, images, reglages) => element?.animate(images, { duration: 720, easing: PASSE, fill: 'backwards', ...reglages });
    va(saisie, [
      {
        width: avant.width + 'px',
        height: avant.height + 'px',
        // (Centrée, elle change de largeur des deux côtés à la fois : seule la hauteur se rattrape.)
        transform: `translateY(${avant.bottom - apres.bottom}px)`,
      },
      { width: apres.width + 'px', height: apres.height + 'px', transform: 'none' },
    ]);
    va(texte.parentElement, [{ opacity: 0 }, { opacity: 1 }], { duration: 300, delay: 420, easing: 'ease-out' });
    const bulle = fil.querySelector('.message.user .message-body');
    if (bulle) {
      const la = bulle.getBoundingClientRect(),
        style = vue.getComputedStyle(bulle),
        echelle = taille / parseFloat(style.fontSize);
      va(
        bulle,
        [
          {
            transform: `translate(${mots.left - la.left - parseFloat(style.paddingLeft)}px, ${mots.top - la.top - parseFloat(style.paddingTop)}px) scale(${echelle})`,
            transformOrigin: '0 0',
            backgroundColor: 'transparent',
          },
          { transform: 'none', transformOrigin: '0 0' },
        ],
        { duration: 600, easing: DOUX },
      );
    }
    va(
      fil.lastElementChild?.contains(bulle) ? null : fil.lastElementChild,
      [
        { opacity: 0, transform: 'translateY(14px)' },
        { opacity: 1, transform: 'none' },
      ],
      { duration: 460, easing: DOUX, delay: 380 },
    );
    if (recentes && !recentes.hidden) {
      recentes.classList.add('part');
      vue.setTimeout(() => recentes.classList.remove('part'), 440);
    }
  };
}
