/**
 * Le format et la taille de ce qui sera fait : le cadre lui-même, à l'échelle, dont on tire le coin (format.css). La
 * direction donne le format, la distance la taille. Chaque point est une taille que le modèle sait faire ; celles
 * qu'il refuse sont plus faibles et disent pourquoi. Dessous : les mots de la taille, « Tourner le cadre », les huit
 * formats. Fermé, c'est un bouton : la silhouette, le format, les pixels.
 *
 * Rien n'est calculé ici : les tailles viennent de qui l'emploie (le Studio, la bobine), qui les tient de formats.mjs et
 * des limites du modèle. Une taille hors de leurs listes (`outside` : celle d'une prise) ne change pas l'échelle.
 */
import { boutonIcone } from '../composants/bouton.mjs';
import { eteindre, noeud } from '../composants/noeud.mjs';
import { closePopup, openPopup } from '../glass-menu.mjs';
import { sizeLabel } from '../formats.mjs';

/** La place du dessin, en pixels ; sa marge en haut et à droite ; à combien d'un point la souris le nomme. */
export const CADRE = { largeur: 364, hauteur: 232, marge: 12, pres: 12 };
const SVG = 'http://www.w3.org/2000/svg';
const points = taille => taille.width * taille.height;
const memeTaille = (a, b) =>
  Boolean(a && b) && (a.fixed ? Boolean(b.fixed) : !b.fixed && a.width === b.width && a.height === b.height);
export const megapixels = taille =>
  (points(taille) / 1e6).toLocaleString('fr-FR', { minimumFractionDigits: points(taille) < 1e6 ? 2 : 1, maximumFractionDigits: points(taille) < 1e6 ? 2 : 1 }) + ' Mpx';
/** Ce que dit la bulle d'une taille : ses pixels ; refusée, pourquoi. */
export const motsDeTaille = taille =>
  taille?.fixed ? (taille.label ?? '') : taille?.width > 0 ? [sizeLabel(taille), taille.off].filter(Boolean).join(' · ') : '';
/** Une silhouette de ce rapport, d'une surface donnée. */
const silhouette = (rapport, surface) => ({ width: Math.round(Math.sqrt(surface * rapport)), height: Math.round(Math.sqrt(surface / rapport)) });

/**
 * Tous les points de `modele`, à leur place, le coin du bas à gauche à zéro : { echelle, points: [{ format, taille, x, y,
 * libre }] }. L'échelle est celle du modèle, la même quel que soit le format choisi ; nulle sans pixels (un modèle
 * payant choisit lui-même sa taille).
 */
export function poserLesPoints(modele) {
  const tous = [];
  for (const format of [...(modele?.formats ?? [])].sort((a, b) => a.ratio - b.ratio)) {
    const vus = new Set();
    for (const taille of [...(modele.sizes?.(format.id) ?? [])].sort((a, b) => points(a) - points(b))) {
      const cle = taille.width + 'x' + taille.height;
      if (taille.fixed || !(taille.width > 0 && taille.height > 0) || vus.has(cle)) continue;
      vus.add(cle);
      tous.push({ format: format.id, taille, libre: !format.off && !taille.off });
    }
  }
  const comptes = tous.filter(un => !un.taille.outside);
  if (!comptes.length) return { echelle: 0, points: [] };
  const plus = cote => Math.max(...comptes.map(un => un.taille[cote])),
    echelle = Math.min((CADRE.largeur - CADRE.marge) / plus('width'), (CADRE.hauteur - CADRE.marge) / plus('height'));
  return { echelle, points: tous.map(un => ({ ...un, x: un.taille.width * echelle, y: un.taille.height * echelle })) };
}
/** Le point le plus proche d'un endroit du dessin, parmi ceux qu'on peut choisir (ou tous). */
export function pointProche(liste, { x, y }, { tous = false, max = Infinity } = {}) {
  let mieux = null;
  for (const un of liste) {
    if (!tous && !un.libre) continue;
    const loin = Math.hypot(un.x - x, un.y - y);
    if (loin < max && (!mieux || loin < mieux.loin)) mieux = { ...un, loin };
  }
  return mieux;
}
/** Le format du cadre tourné, ou pourquoi il ne tourne pas. */
export function formatTourne(modele) {
  const ici = modele?.formats?.find(un => un.id === modele.format);
  if (!ici || Math.abs(ici.ratio - 1) < 0.02) return { raison: 'Un carré ne se tourne pas.' };
  const autre = modele.formats.find(un => Math.abs(un.ratio * ici.ratio - 1) < 0.02);
  if (!autre) return { raison: `Pas de ${ici.id.split(':').reverse().join(':')}.` };
  return autre.off ? { raison: autre.off } : { format: autre.id };
}

/**
 * Le bouton et son panneau : `element` se pose dans une barre, `update(modele)` à chaque dessin de l'hôte.
 * `modele` : { formats: [{ id, ratio, off }], format, size, sizeText, sizes(id), held, tip, label, image }.
 * `onPick(format, taille, { live })` : une taille choisie (`live` pendant qu'on tire ; la même revient à la fin sans).
 * `onFormat(format)` : un format seul, l'hôte garde la surface. `onVise(rapport | null)` : un format sous la souris.
 */
export function cadreDuFormat({ onPick, onFormat, onVise, view = globalThis }) {
  const marque = noeud('i', { classe: 'format-marque', 'aria-hidden': 'true' }),
    rapport = noeud('span'),
    mesure = noeud('span', { classe: 'format-mesure' }),
    face = noeud('button', { classe: 'neuf format-bouton mono', type: 'button', 'aria-haspopup': 'dialog', 'aria-expanded': 'false' }, marque, rapport, mesure),
    element = noeud('div', { classe: 'format-choix' }, face);
  let modele = null,
    ouvert = false,
    tenu = null, // { format, taille } pendant qu'on tire
    dessin = null, // { points } du modèle en main, refait quand il change
    vues = null, // les éléments du panneau, faits à la première ouverture
    remet = false;
  const pose = () => (dessin ??= poserLesPoints(modele));
  const choisi = () => tenu ?? (modele ? { format: modele.format, taille: modele.size } : null);
  const dire = taille => (taille?.fixed ? taille.label : sizeLabel(taille));

  function peindreLeBouton() {
    const pris = choisi(),
      trait = silhouette(modele?.formats?.find(un => un.id === pris?.format)?.ratio ?? 1, 130),
      texte = tenu ? dire(pris.taille) : (modele?.sizeText ?? dire(modele?.size));
    marque.style.width = trait.width + 'px';
    marque.style.height = trait.height + 'px';
    rapport.textContent = pris?.format ?? '';
    mesure.textContent = texte || '';
    face.disabled = !modele || Boolean(modele.held);
    if (ouvert) delete face.dataset.tip;
    // (Ouvert, il ne dit rien : sa bulle passait sous le panneau.)
    face.title = ouvert ? '' : modele?.held || modele?.tip || '';
    face.setAttribute('aria-label', [modele?.tip, [pris?.format, texte].filter(Boolean).join(' · ')].filter(Boolean).join(' : '));
    face.setAttribute('aria-expanded', String(ouvert));
  }

  // ------------------------------------------------------------------ le panneau
  function faire() {
    if (vues) return vues;
    const trace = document.createElementNS(SVG, 'svg'),
      image = noeud('img', { alt: '', draggable: 'false' }),
      cadre = noeud('div', { classe: 'format-cadre' }, image),
      coin = noeud('i', { classe: 'format-coin' }),
      bulle = noeud('span', { classe: 'format-bulle mono', 'aria-hidden': 'true' }),
      champ = noeud('div', { classe: 'format-champ', tabindex: '0', role: 'group', 'aria-roledescription': 'cadre à tirer par le coin' }, trace, cadre, coin, bulle),
      nom = noeud('b'),
      taille = noeud('span', { classe: 'mono' }),
      surface = noeud('span', { classe: 'mono format-surface' }),
      tourne = boutonIcone({ icone: 'pivote', nom: 'Tourner le cadre', action: () => { const { format } = formatTourne(modele); if (format) onFormat?.(format); } }),
      formats = noeud('div', { classe: 'format-liste', role: 'group', 'aria-label': 'Formats' }),
      panneau = noeud('div', { classe: 'neuf panneau format-panneau', role: 'dialog', 'aria-label': 'Format et taille' }, champ, noeud('div', { classe: 'format-mots' }, nom, taille, surface, tourne), formats);
    trace.setAttribute('viewBox', `0 0 ${CADRE.largeur} ${CADRE.hauteur}`);
    trace.setAttribute('aria-hidden', 'true');
    bulle.hidden = true;
    champ.addEventListener('pointerdown', prendre);
    champ.addEventListener('pointermove', bouger);
    champ.addEventListener('pointerup', lacher);
    champ.addEventListener('pointercancel', lacher);
    champ.addEventListener('pointerleave', () => !tenu && montrer(null));
    champ.addEventListener('keydown', touches);
    vues = { panneau, champ, trace, cadre, image, coin, bulle, nom, taille, surface, tourne, formats, trait: null };
    return vues;
  }
  /** Les rayons et les points : une fois par modèle. */
  function tracer() {
    const v = vues;
    if (v.trait === pose()) return;
    v.trait = pose();
    const parFormat = new Map();
    for (const un of v.trait.points) parFormat.set(un.format, [...(parFormat.get(un.format) ?? []), un]);
    v.trace.replaceChildren(
      ...[...parFormat].map(([id, liste]) => {
        const groupe = document.createElementNS(SVG, 'g'),
          rayon = document.createElementNS(SVG, 'path'),
          bout = liste.at(-1);
        groupe.setAttribute('data-format', id);
        rayon.setAttribute('d', `M0 ${CADRE.hauteur}L${bout.x.toFixed(1)} ${(CADRE.hauteur - bout.y).toFixed(1)}`);
        groupe.append(
          rayon,
          ...liste.map(un => {
            const point = document.createElementNS(SVG, 'rect');
            for (const [cle, valeur] of Object.entries({ x: (un.x - 1.5).toFixed(1), y: (CADRE.hauteur - un.y - 1.5).toFixed(1), width: 3, height: 3 })) point.setAttribute(cle, valeur);
            if (!un.libre) point.setAttribute('class', 'refuse');
            return point;
          }),
        );
        return groupe;
      }),
    );
    v.formats.replaceChildren(
      ...[...modele.formats]
        .sort((a, b) => a.ratio - b.ratio)
        .map(un => {
          const trait = silhouette(un.ratio, 150),
            bouton = noeud(
              'button',
              {
                type: 'button',
                data: { format: un.id },
                onclick: () => !un.off && un.id !== modele.format && onFormat?.(un.id),
                onpointerenter: () => !un.off && onVise?.(un.ratio),
                onpointerleave: () => onVise?.(null),
              },
              noeud('i', { style: `width:${trait.width}px;height:${trait.height}px` }),
              un.id,
            );
          if (un.off) eteindre(bouton, un.off);
          return bouton;
        }),
    );
  }
  function peindre() {
    peindreLeBouton();
    if (!ouvert || !vues || !modele) return;
    tracer();
    const v = vues,
      pris = choisi(),
      { echelle } = pose(),
      fixe = !echelle || !(pris?.taille?.width > 0),
      // (Sans pixels connus : la silhouette du format, au milieu de l'échelle.)
      vue = fixe
        ? silhouette(modele.formats.find(un => un.id === pris?.format)?.ratio ?? 1, 14000)
        : { width: Math.min(CADRE.largeur, pris.taille.width * echelle), height: Math.min(CADRE.hauteur, pris.taille.height * echelle) };
    v.cadre.style.width = v.coin.style.left = vue.width.toFixed(1) + 'px';
    v.cadre.style.height = v.coin.style.bottom = vue.height.toFixed(1) + 'px';
    v.coin.hidden = fixe;
    v.champ.classList.toggle('fixe', fixe);
    v.image.hidden = !modele.image;
    if (modele.image && v.image.getAttribute('src') !== modele.image) v.image.src = modele.image;
    for (const groupe of v.trace.children) groupe.classList.toggle('choisi', groupe.dataset.format === pris?.format);
    for (const bouton of v.formats.children) bouton.setAttribute('aria-pressed', String(bouton.dataset.format === pris?.format));
    v.nom.textContent = pris?.format ?? '';
    v.taille.textContent = dire(pris?.taille) || modele.sizeText || '';
    v.surface.textContent = pris?.taille?.width > 0 ? megapixels(pris.taille) : '';
    v.champ.setAttribute('aria-label', `${modele.label ?? 'Format et taille'} : ${[v.nom.textContent, v.taille.textContent].filter(Boolean).join(' · ')}`);
    eteindre(v.tourne, formatTourne(modele).raison ?? '');
  }

  // ------------------------------------------------------------------ la souris et le clavier
  const endroit = evenement => {
    const boite = vues.champ.getBoundingClientRect(),
      zoom = CADRE.largeur / Math.max(1, boite.width);
    return { x: (evenement.clientX - boite.left) * zoom, y: CADRE.hauteur - (evenement.clientY - boite.top) * zoom };
  };
  function montrer(point) {
    const { bulle } = vues;
    bulle.hidden = !point;
    if (!point) return;
    bulle.textContent = motsDeTaille(point.taille);
    bulle.style.left = point.x + 'px';
    bulle.style.bottom = point.y + 12 + 'px';
  }
  function suivre(evenement) {
    const point = pointProche(pose().points, endroit(evenement));
    if (!point || (tenu.format === point.format && memeTaille(tenu.taille, point.taille))) return;
    tenu = { format: point.format, taille: point.taille, bouge: true };
    peindre();
    onPick?.(tenu.format, tenu.taille, { live: true });
  }
  function prendre(evenement) {
    if (evenement.button > 0 || modele?.held || !pose().points.length) return;
    evenement.preventDefault();
    vues.champ.focus({ preventScroll: true, focusVisible: false });
    vues.champ.setPointerCapture?.(evenement.pointerId);
    vues.champ.classList.add('tire');
    montrer(null);
    tenu = { format: modele.format, taille: modele.size };
    suivre(evenement);
  }
  const bouger = evenement => (tenu ? suivre(evenement) : montrer(pointProche(pose().points, endroit(evenement), { tous: true, max: CADRE.pres })));
  function lacher(evenement) {
    vues?.champ.classList.remove('tire');
    if (!tenu) return;
    const pris = tenu;
    tenu = null;
    // Le geste interrompu : ce que l'hôte montrait revient à ce qui est choisi.
    if (evenement.type === 'pointercancel') {
      if (pris.bouge && modele?.size) onPick?.(modele.format, modele.size, { live: true });
    } else if (pris.bouge) onPick?.(pris.format, pris.taille, { live: false });
    peindre();
  }
  /** ← → la taille voisine dans le format, ↑ ↓ le format voisin, Début et Fin les bouts ; jamais une taille refusée. */
  function touches(evenement) {
    if (!modele || modele.held) return;
    const libres = pose().points.filter(un => un.format === modele.format && un.libre).map(un => un.taille),
      ici = modele.size?.width > 0 ? points(modele.size) : null,
      taille = {
        ArrowRight: () => (ici === null ? null : libres.find(une => points(une) > ici)),
        ArrowLeft: () => (ici === null ? null : libres.filter(une => points(une) < ici).at(-1)),
        Home: () => libres[0],
        End: () => libres.at(-1),
      }[evenement.key],
      sens = { ArrowUp: -1, ArrowDown: 1 }[evenement.key];
    if (!taille && !sens) return;
    // (Ce ne sont pas les touches du lecteur, dessous.)
    evenement.preventDefault();
    evenement.stopPropagation();
    montrer(null);
    if (sens) {
      const rangs = [...modele.formats].sort((a, b) => a.ratio - b.ratio),
        depuis = rangs.findIndex(un => un.id === modele.format),
        suite = sens > 0 ? rangs.slice(depuis + 1) : rangs.slice(0, Math.max(0, depuis)).reverse(),
        vers = suite.find(un => !un.off);
      if (vers) onFormat?.(vers.id);
      return;
    }
    const voulue = taille();
    if (voulue && !memeTaille(voulue, modele.size)) onPick?.(modele.format, voulue, { live: false });
  }

  // ------------------------------------------------------------------ ouvrir et fermer
  function placer() {
    openPopup(faire().panneau, face, { prefer: 'above', align: 'end', gap: 8, view });
  }
  function ouvrir() {
    if (!modele || modele.held) return;
    ouvert = true;
    const { panneau } = faire();
    if (!panneau.isConnected) element.append(panneau);
    peindre();
    placer();
    onVise?.(null);
  }
  function close({ refocus = false } = {}) {
    if (!ouvert) return;
    if (tenu) lacher({ type: 'pointercancel' });
    ouvert = false;
    onVise?.(null);
    montrer(null);
    closePopup(vues.panneau);
    peindreLeBouton();
    if (refocus) face.focus?.();
  }
  face.onclick = () => (ouvert ? close() : ouvrir());
  document.addEventListener?.('pointerdown', evenement => {
    if (ouvert && !evenement.composedPath?.().includes(element) && !element.contains(evenement.target)) close();
  }, true);
  document.addEventListener?.('keydown', evenement => {
    if (!ouvert || evenement.key !== 'Escape') return;
    evenement.preventDefault();
    evenement.stopPropagation();
    close({ refocus: true });
  }, true);
  view.addEventListener?.('resize', () => close());

  return {
    element,
    face,
    get open() {
      return ouvert;
    },
    get dragging() {
      return Boolean(tenu);
    },
    close,
    /** L'hôte se redessine autour : les mêmes éléments, ouvert ou non comme il était, le clavier où il était. */
    update(neuf) {
      modele = neuf;
      dessin = null;
      const actif = document.activeElement,
        avait = actif && element.contains?.(actif) ? actif : null,
        contour = Boolean(avait?.matches?.(':focus-visible'));
      // (La lumière de Moodix AI posée la dernière fois : l'hôte la remet si elle y est encore.)
      delete face.dataset.aiLit;
      if (ouvert && (!modele || modele.held)) close();
      peindre();
      if (remet || (!ouvert && !avait)) return;
      remet = true;
      queueMicrotask(() => {
        remet = false;
        if (!element.isConnected) return;
        if (ouvert && !vues.panneau.matches(':popover-open')) placer();
        if (!avait || document.activeElement === avait) return;
        // (Un format vient d'être refait avec le modèle : son bouton neuf prend la suite.)
        const vers = avait.isConnected ? avait : vues?.formats.querySelector(`[data-format="${avait.dataset.format}"]`);
        vers?.focus?.({ preventScroll: true, focusVisible: contour });
      });
    },
  };
}
