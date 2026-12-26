/**
 * Une rangée d'onglets reliée au bloc qui la suit, avec la découpe de la barre d'Axolithe (decoupe-forme.mjs) : l'onglet
 * ouvert (« aria-selected ») remonte du bloc, le bord se soulève un peu sous la souris. Au repos, rien ne tourne.
 */
import { dessiner } from './decoupe-dessin.mjs';
import { FORME, avancer, poser } from './decoupe-forme.mjs';

export function relierOnglets(rangee, { page = document, vue = globalThis } = {}) {
  const { dessin, vues, forme, tracer } = dessiner(rangee, { page, vue }),
    calme = () => vue.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  let vise = null,
    prochaine = 0,
    avant = 0;
  function suivre() {
    for (const onglet of rangee.querySelectorAll('[role="tab"]')) {
      const ouvert = onglet.getAttribute('aria-selected') === 'true';
      forme(onglet).vers = ouvert ? FORME.haut : onglet === vise ? FORME.survol : 0;
    }
  }
  function image(heure) {
    const dt = Math.min(0.032, avant ? (heure - avant) / 1000 : 0.016);
    prochaine = 0;
    let vivante = false;
    for (const une of vues.values())
      if (calme()) poser(une);
      else if (avancer(une, dt)) vivante = true;
    tracer();
    avant = vivante ? heure : 0;
    if (vivante) demander();
  }
  const demander = () => (prochaine ||= vue.requestAnimationFrame(image)),
    viser = onglet => {
      if (onglet === vise) return;
      vise = onglet;
      suivre();
      demander();
    },
    regard = new vue.MutationObserver(() => (suivre(), demander())),
    taille = new vue.ResizeObserver(() => tracer());

  // (Qui compare la rangée à une autre laisse le dessin où il est.)
  dessin.dataset.fixe = '';
  rangee.prepend(dessin);
  // À l'arrivée, l'onglet ouvert est déjà en place.
  suivre();
  for (const une of vues.values()) poser(une);
  tracer();
  regard.observe(rangee, { subtree: true, attributes: true, attributeFilter: ['aria-selected'] });
  taille.observe(rangee);
  rangee.addEventListener('pointerover', evenement => viser(evenement.target.closest?.('[role="tab"]') ?? null));
  rangee.addEventListener('pointerleave', () => viser(null));
  return {
    arreter() {
      vue.cancelAnimationFrame(prochaine);
      regard.disconnect();
      taille.disconnect();
    },
  };
}
