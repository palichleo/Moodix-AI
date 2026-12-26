/**
 * Ce qui se voit : la couronne, et l'écran autour d'elle. Elle est toujours là, au milieu, et monte ou descend d'un écran
 * à l'autre ; le texte la suit. Un écran (ecrans.mjs, entretien.mjs, modele.mjs) rend :
 *
 *   place     « grande », des boutons sous le titre ; « basse », rien dessous ; « moyenne », une liste ; « petite », un bloc
 *   lumiere   1, 'attend' (elle couve) ou 0 (éteinte) ; 1 par défaut
 *   avance    () => de 0 à 1, relue à chaque nouvelle sans refaire l'écran ; `garde` : elle reste là, sans nombre
 *   etape     () => la phrase sous le titre, relue elle aussi ; `suivi` : ce que l'écran met à jour lui-même (le journal)
 *   titre, phrase, suite, liste, gestes      la colonne sous la couronne
 *   bloc, bas, coin, retour, valider          le reste de la fenêtre
 *   gele      des fichiers s'écrivent : la croix s'efface
 */
import { relierOnglets } from '/fenetre/decoupe-onglets.mjs';
import { accorderDedans } from './accorder.mjs';
import { poserCouronne } from './couronne.mjs';
import { noeud } from './pieces.mjs';

/** Le centre du disque, son rayon, le haut du titre. (Les mêmes titres dans installeur.css : leur taille.) */
export const PLACES = { grande: [166, 76, 322], basse: [206, 76, 362], moyenne: [116, 42, 196], petite: [72, 25, 112] };
const MILIEU = 430,
  PART = 170; // ce qui s'en va (installeur.css, « part »)

const $ = id => document.getElementById(id);
let ecran = null,
  onglets = null;

export const couronne = poserCouronne($('couronne'), { suivre: suivreLeDisque });
// Dès la première image, avant de savoir quel écran montrer : elle couve, là où presque tous la mettent.
const [Y, R] = PLACES.grande;
couronne.placer(MILIEU, Y, R, { net: true });
couronne.eclairer('attend');

/** Le nombre : la valeur de la lumière, au centre du disque, à sa taille. */
function suivreLeDisque({ ici, p, but }) {
  const nombre = $('nombre'),
    dit = ecran?.avance && !ecran.garde && but !== null ? String(Math.round(p * 100)) : '',
    ou = `translate(${(ici.x - 80).toFixed(1)}px, ${(ici.y - 80).toFixed(1)}px) scale(${(ici.r / 76).toFixed(3)})`;
  if (nombre.textContent !== dit) nombre.textContent = dit;
  if (nombre.style.transform !== ou) nombre.style.transform = ou;
}

/** Montre `suivant`. `neuf` : un autre écran, qui vient ; sinon le même, avec ce qui a changé. */
export function montrer(suivant, neuf) {
  const premier = !ecran;
  ecran = suivant;
  const [y, r, titre] = PLACES[ecran.place],
    fenetre = $('fenetre');
  fenetre.dataset.place = ecran.place;
  couronne.placer(MILIEU, y, r);
  couronne.eclairer(ecran.lumiere ?? 1);
  const colonne = [
    noeud('h1', { texte: ecran.titre, tabindex: -1 }),
    (ecran.phrase || ecran.etape) && noeud('p', { classe: 'phrase' }, ...[ecran.etape?.() ?? ecran.phrase].flat()),
    ecran.suite && noeud('p', { classe: 'phrase suite', texte: ecran.suite }),
    ecran.liste,
    ecran.gestes && noeud('div', { classe: 'gestes' }, ...ecran.gestes.filter(Boolean)),
  ];
  poser($('colonne'), colonne, neuf, `${titre}px`);
  poser($('bloc'), [ecran.bloc].flat(), neuf);
  poser($('bas'), ecran.bas ?? [], neuf);
  poser($('coin'), [ecran.coin], neuf);
  poser($('pied'), ecran.retour || ecran.valider ? [noeud('span', {}, ecran.retour), noeud('span', {}, ecran.valider)] : [], neuf);
  $('fermer').disabled = Boolean(ecran.gele);
  relier();
  suivre();
  suivreLeDisque(couronne.etat());
  if (neuf) $('colonne').querySelector('h1').focus({ preventScroll: true });
  // La fenêtre s'ouvre avec son écran déjà écrit : rien n'y arrive en retard.
  if (premier) for (const zone of document.querySelectorAll('.vient')) zone.classList.remove('vient');
}

/** Ce qui avance, sans refaire l'écran : la lumière, son nombre, une phrase. */
export function suivre() {
  if (!ecran) return;
  const avance = ecran.avance?.() ?? null;
  if (avance !== null) couronne.avancer(avance, { net: Boolean(ecran.garde) });
  // (Après un échec, elle s'éteint où elle en était.)
  else if (couronne.but() !== null && !couronne.finit() && ecran.lumiere !== 0) couronne.avancer(null);
  if (ecran.etape) {
    const phrase = $('colonne').querySelector('.phrase'),
      dit = ecran.etape();
    if (phrase.textContent !== dit) phrase.textContent = dit;
  }
  ecran.suivi?.();
  // Petite, au-dessus d'un bloc, elle ramène à l'installation.
  const nombre = $('nombre'),
    lien = ecran.place === 'petite' && avance !== null && !ecran.garde;
  nombre.disabled = !lien;
  nombre.setAttribute('aria-hidden', String(!lien));
}

/** `contenu` dans une zone. Un autre écran : ce qui y était s'efface, le neuf vient de dessous. */
function poser(zone, contenu, neuf, haut) {
  const suivant = noeud('div', {}, ...contenu.filter(Boolean)),
    pareil = memes(zone, suivant);
  if (!neuf || pareil) accorderDedans(zone, suivant);
  else {
    if (zone.firstChild && !couronne.calme()) {
      const part = zone.cloneNode(true);
      part.removeAttribute('id');
      part.inert = true;
      part.classList.remove('vient');
      part.classList.add('part');
      zone.before(part);
      setTimeout(() => part.remove(), PART);
    }
    zone.replaceChildren(...suivant.childNodes);
    zone.classList.remove('vient');
    zone.style.transition = 'none';
  }
  if (haut) zone.style.translate = `0 ${haut}`;
  if (neuf && !pareil) {
    void zone.offsetWidth;
    zone.style.transition = '';
    zone.classList.add('vient');
  }
}
const memes = (un, autre) => un.childNodes.length === autre.childNodes.length && [...un.childNodes].every((enfant, i) => enfant.isEqualNode(autre.childNodes[i]));

/** Les services : l'onglet ouvert est relié à son bloc, comme dans Axolithe. */
function relier() {
  const rangee = $('bloc').querySelector('.onglets');
  if (rangee === onglets?.rangee) return;
  onglets?.arreter();
  onglets = rangee && { rangee, ...relierOnglets(rangee) };
}
