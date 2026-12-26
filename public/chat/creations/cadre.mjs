/**
 * Le cadre d'une création dans le fil : vide quand Axolithe la propose, sous le métal pendant qu'elle se fait, son image
 * ensuite. Du début à la fin c'est le même élément : rien ne saute.
 *
 * Sa forme est celle de ce qui sera fait (`cadre` du serveur : media, largeur, hauteur, secondes) ; sa taille à l'écran
 * vient du style (creations.css), d'après sa forme et le nombre de cadres de sa rangée.
 */
import { boutonIcone } from '../../composants/bouton.mjs';
import { icone, noeud } from '../../composants/noeud.mjs';
import { figures } from '../../take-player.mjs';

/** Le dessin de chaque sorte de prise, sur son étiquette. */
const DESSINS = { image: 'cree', video: 'play', audio: 'son', object: 'objet', film: 'film' };
/** « 06.04 S » ; au-delà d'une minute, « 1:05 ». */
export const duree = secondes => (secondes > 0 ? figures(secondes) + (secondes < 60 ? '\u00a0S' : '') : '');
/** Ce que dit un cadre vide : la taille d'une image, la durée d'un son. */
const motDe = ({ media, largeur, hauteur, secondes, image }) =>
  media === 'audio' ? duree(secondes) : media === 'object' || image || !largeur || !hauteur ? '' : `${largeur}\u00a0×\u00a0${hauteur}`;
/** La largeur qu'une forme mérite dans la conversation : un paysage la prend, un portrait s'y range. */
const largeDe = ratio => (ratio > 1.5 ? 560 : ratio > 1.2 ? 420 : ratio >= 0.95 ? 330 : 200);

/** Largeur sur hauteur : sa taille, sinon son format (« 16:9 », ce qu'un service en ligne sait dire), sinon l'usage. */
function ratioDe({ media, largeur, hauteur, format = '' }) {
  const [large, haut] = largeur > 0 && hauteur > 0 ? [largeur, hauteur] : format.split(':').map(Number);
  return large > 0 && haut > 0 ? large / haut : media === 'video' ? 16 / 9 : 1;
}

/** `forme` : `{ media, largeur, hauteur, format, secondes, image }` ; `image` : l'adresse de celle dont une vidéo part. */
export function cadreDeCreation(forme = {}) {
  const image = noeud('img', { alt: '', decoding: 'sync', hidden: true }),
    // L'image se clique et se glisse une fois faite ; le bouton est là dès le départ : elle ne change jamais de place.
    ouvrir = noeud('button', { classe: 'creation-image', type: 'button', disabled: true, 'aria-label': 'Voir en grand' }, image),
    mot = noeud('span', { classe: 'creation-mot mono' }),
    cadre = noeud('div', { classe: 'creation-cadre' }, ouvrir, mot),
    gestes = noeud('div', { classe: 'creation-gestes', hidden: true }),
    element = noeud('figure', { classe: 'creation', role: 'group', data: { etat: 'vide' } }, cadre, gestes);
  let etiquette = null,
    croix = null;

  const ici = {
    element,
    cadre,
    image,
    ouvrir,
    gestes,
    /** Son métal pendant qu'elle se fait (mener.mjs). */
    avancee: null,
    media: 'image',
    /** Sa forme : elle change avec un réglage de la demande, ou une fois la prise faite. */
    former(forme) {
      const { media = 'image' } = forme,
        ratio = ratioDe(forme);
      ici.media = element.dataset.media = media;
      element.style.setProperty?.('--ratio', ratio.toFixed(4));
      element.style.setProperty?.('--large', `${largeDe(ratio)}px`);
      if (element.dataset.etat !== 'vide') return;
      image.hidden = !forme.image;
      if (forme.image) image.src = forme.image;
      else image.removeAttribute('src');
      ici.dire(motDe(forme), 'taille');
    },
    /** Dans un cadre vide, au milieu. `sorte` : `taille`, qu'un petit cadre ne dit pas ; `derriere`, au pied. */
    dire(texte, sorte = '') {
      mot.textContent = texte;
      mot.className = ['creation-mot mono', sorte].filter(Boolean).join(' ');
    },
    /** `vide` · `encours` · `faite` · `ratee`. */
    etat(nom) {
      element.dataset.etat = nom;
      if (nom !== 'vide') ici.dire('');
      if (nom === 'ratee') image.hidden = true;
    },
    /** Une croix, tant qu'elle peut s'arrêter sans arrêter Axolithe ; sans `action`, elle s'en va. */
    arreter(action = null) {
      croix?.remove();
      croix = action && boutonIcone({ icone: 'x', nom: 'Arrêter', taille: 'petite', classe: 'creation-arret', action });
      if (croix) cadre.append(croix);
    },
    /** Dedans, en haut à gauche ; `modele` : quand il y a la place. */
    nommer({ nom, modele = '', dessin = ici.media }) {
      const dite = noeud(
        'span',
        { classe: 'etiquette creation-nom' },
        icone(DESSINS[dessin] ?? 'cree', 'petite'),
        noeud('span', { texte: nom }),
        modele && noeud('span', { classe: 'creation-modele coupe', texte: modele }),
      );
      if (etiquette) etiquette.replaceWith(dite);
      else cadre.append(dite);
      etiquette = dite;
    },
  };
  ici.former(forme);
  return ici;
}
