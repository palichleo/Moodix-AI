/**
 * Le dessin de la découpe : un seul SVG, sous les boutons d'une barre, avec le noir de la barre, chaque forme qui dépasse
 * du bloc et leur trait. Qui est ouvert et où va chaque forme : à qui s'en sert (decoupe.mjs, decoupe-onglets.mjs).
 */
import { FORME, RIEN, court, mesures, traces } from './decoupe-forme.mjs';

const SVG = 'http://www.w3.org/2000/svg';

/** Rend { dessin (à poser dans `barre`), vues, forme, tracer }. */
export function dessiner(barre, { page = document, vue = globalThis } = {}) {
  const fait = (nom, traits = {}, ...enfants) => {
      const element = page.createElementNS(SVG, nom);
      for (const [trait, valeur] of Object.entries(traits)) element.setAttribute(trait, valeur);
      element.append(...enfants);
      return element;
    },
    // Un dégradé d'ivoire, du haut de la forme au bas de la barre.
    degrade = (id, ...marches) =>
      fait(
        'linearGradient',
        { id, gradientUnits: 'userSpaceOnUse', x1: 0, x2: 0, y1: FORME.barre - FORME.haut, y2: FORME.barre },
        ...marches.map(([offset, force]) => fait('stop', { offset, 'stop-opacity': force })),
      ),
    noir = fait('path', { class: 'decoupe-noir' }),
    trait = fait('path', { class: 'decoupe-trait', stroke: 'url(#decoupe-ligne)' }),
    toutes = fait('g'),
    dessin = fait(
      'svg',
      { class: 'decoupe', 'aria-hidden': 'true' },
      fait(
        'defs',
        {},
        degrade('decoupe-voile', [0, 0.1], [0.55, 0.055], [1, 0]),
        degrade('decoupe-ligne', [0, 0.3], [0.6, 0.15], [1, 0.1]),
      ),
      noir,
      toutes,
      trait,
    );
  /** Un attribut n'est touché que s'il change : rien n'est redessiné pour rien. */
  const mettre = (element, nom, valeur) =>
    element.getAttribute(nom) === String(valeur) || element.setAttribute(nom, valeur);

  /** Élément → sa forme : { h, v, vers, a, versA, matiere, de, fin, dessin }. */
  const vues = new Map();
  /** La forme d'un endroit, encore dans le bloc la première fois. */
  function forme(element) {
    let sienne = vues.get(element);
    if (sienne) return sienne;
    const dessinee = fait(
      'g',
      { display: 'none' },
      fait('path', { class: 'decoupe-noir' }),
      fait('path', { class: 'decoupe-panneau' }),
      fait('path', { fill: 'url(#decoupe-voile)' }),
    );
    toutes.append(dessinee);
    sienne = { h: 0, v: 0, vers: 0, a: 1, versA: 1, matiere: 'fond', on: false, dessin: dessinee };
    vues.set(element, sienne);
    return sienne;
  }
  /** `bord(element, cadre)` : la rangée qui le coupe quand elle défile, { de, a }, ou rien. */
  function tracer(bord = () => undefined) {
    const cadre = barre.getBoundingClientRect();
    if (!cadre.width) return;
    const m = mesures(vue.devicePixelRatio || 1),
      places = [];
    for (const [element, forme] of vues) {
      if (forme.h > RIEN && element.isConnected) {
        const boite = element.getBoundingClientRect();
        Object.assign(forme, {
          de: boite.left - cadre.left,
          fin: boite.right - cadre.left,
        });
      }
      if (forme.h > RIEN && forme.fin > forme.de)
        places.push({
          forme,
          de: forme.de,
          a: forme.fin,
          h: m.monte(forme.h),
          bord: element.isConnected ? bord(element, cadre) : undefined,
        });
      else mettre(forme.dessin, 'display', 'none');
    }
    const fini = traces(places, cadre.width, m);
    mettre(noir, 'd', fini.noir);
    mettre(trait, 'd', fini.trait);
    mettre(trait, 'stroke-width', m.trait);
    const dessinees = new Set();
    for (const { forme, d } of fini.formes) {
      dessinees.add(forme);
      const [fond, panneau] = forme.dessin.children;
      mettre(forme.dessin, 'display', 'inline');
      for (const une of forme.dessin.children) mettre(une, 'd', d);
      mettre(fond, 'opacity', forme.matiere === 'panneau' ? 0 : court(1 - forme.a));
      mettre(panneau, 'opacity', forme.matiere === 'panneau' ? 1 : 0);
    }
    for (const { forme } of places) if (!dessinees.has(forme)) mettre(forme.dessin, 'display', 'none');
    if (!barre.classList.contains('decoupee')) barre.classList.add('decoupee');
  }
  return { dessin, vues, forme, tracer };
}
