/**
 * L'écran d'un film. Deux vidéos se relaient : le plan suivant attend derrière, sur sa première image, et ne passe devant
 * qu'une fois prêt. Jamais de noir entre deux plans, sauf un trou de la bobine.
 */
import { noeud } from '../../composants/noeud.mjs';
import { stillClip } from '../../take-player.mjs';

/** À moins de tant de sa place, en secondes, une vidéo y est. */
const PRES = 0.05;

function unRelais() {
  const video = stillClip(noeud('video', { playsinline: true, preload: 'auto', 'aria-hidden': 'true' })),
    ici = {
      video,
      plan: '',
      /** L'image de cet instant est là. */
      pret: () => video.readyState >= 2 && !video.seeking,
      aller(secondes) {
        if (Math.abs((video.currentTime || 0) - secondes) > PRES) video.currentTime = secondes;
      },
      charger(plan) {
        ici.plan = plan.id;
        video.style.objectFit = plan.remplir ? 'cover' : 'contain';
        video.src = plan.adresse;
        video.currentTime = plan.de;
      },
      rendre() {
        video.pause();
        video.removeAttribute('src');
        video.load();
      },
    };
  return ici;
}

export function ecranDuFilm() {
  const fixe = noeud('img', { alt: '', decoding: 'sync' }),
    noir = noeud('span', { classe: 'film-noir' }),
    element = noeud('span', { classe: 'film-ecran', hidden: true });
  let relais = [],
    devant = null;
  function passer(celui) {
    if (devant === celui) return;
    devant?.classList.remove('devant');
    celui.classList.add('devant');
    devant = celui;
    for (const { video } of relais) if (video !== celui) video.pause();
  }
  const ici = {
    element,
    /** Le relais où est ce plan. Il ne prend jamais la place de ce qu'on voit. */
    tenir(plan) {
      const la = relais.find(un => un.plan === plan.id);
      if (la) return la;
      const libre = relais.find(un => un.video !== devant);
      libre.charger(plan);
      return libre;
    },
    /** Le plan d'après, lu d'avance, sur sa première image. */
    preparer(plan) {
      if (plan?.genre === 'video') ici.tenir(plan).aller(plan.de);
      else if (plan && devant !== fixe) fixe.src = plan.adresse;
    },
    /** Ce plan passe devant ; sans plan, un trou : du noir. */
    montrer(plan) {
      if (plan?.genre === 'video') return passer(ici.tenir(plan).video);
      if (!plan) return passer(noir);
      fixe.style.objectFit = plan.remplir ? 'cover' : 'contain';
      if (fixe.getAttribute('src') !== plan.adresse) fixe.src = plan.adresse;
      passer(fixe);
    },
    arreter: () => relais.forEach(({ video }) => video.pause()),
    ouvrir() {
      if (relais.length) return;
      relais = [unRelais(), unRelais()];
      element.replaceChildren(...relais.map(un => un.video), fixe, noir);
      element.hidden = false;
    },
    /** Rend tout ce qu'il a lu. */
    rendre() {
      relais.forEach(un => un.rendre());
      devant?.classList.remove('devant');
      relais = [];
      devant = null;
      fixe.removeAttribute('src');
      element.replaceChildren();
      element.hidden = true;
    },
  };
  return ici;
}
