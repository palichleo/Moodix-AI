/**
 * Une prise faite, dans son cadre : son nom dedans, ses gestes dessous. Un clic sur l'image l'ouvre en grand ; une vidéo
 * et un son se lisent là ; un objet se tourne à la main ; un upscale montre l'image d'avant sous le pointeur.
 */
import { noeud } from '../../composants/noeud.mjs';
import { comparedSource, imageCompare, loadSource } from '../../image-compare.mjs';
import { layoutCaption } from '../../layout-boxes.mjs';
import { OBJECT_KIND, objectPicture } from '../../objects.mjs';
import { clipPlayer } from '../../take-player.mjs';
import { takeSeconds } from '../../take-length.mjs';
import { thumbnailOf } from '../../thumbnails.mjs';
import { objetATourner } from './objet.mjs';
import { sonALire } from './son.mjs';
import { suivreLaVue } from './vue.mjs';

export const NOMS = { image: 'Image', video: 'Vidéo', audio: 'Son', object: OBJECT_KIND };
/** L'image d'avant et le lecteur se dessinent encore avec les éléments de l'ancienne page. */
const element = (balise, classe = '', texte = '') => noeud(balise, { classe: classe || null, texte: texte || null });
/** « Prise 12 » ; sans numéro, ce qu'elle est. */
export const nomDe = (record, index = 0) => {
  const numero = record.outputs?.[index]?.take;
  return Number.isInteger(numero) ? `Prise ${numero}` : (NOMS[record.mediaType] ?? NOMS.image);
};
/** La petite image d'une prise, gardée par le serveur ; '' quand il n'y en a pas encore. */
export const petiteImage = (record, index = 0) => {
  const sortie = record.outputs?.[index] ?? {};
  return record.mediaType === 'object' ? objectPicture(sortie) : sortie.analysisDataUrl || sortie.thumbUrl || '';
};
/** La forme de son cadre (cadre.mjs). */
export function formeDe(record, index = 0) {
  const sortie = record.outputs?.[index] ?? {},
    reglages = record.parameters ?? {};
  return {
    media: record.mediaType ?? 'image',
    largeur: record.mediaType === 'object' ? 1 : (sortie.width ?? reglages.width),
    hauteur: record.mediaType === 'object' ? 1 : (sortie.height ?? reglages.height),
    secondes: takeSeconds(record),
  };
}

/** L'image montrée est assez fine pour la taille où elle se dessine. */
const assezFine = image => image.naturalWidth >= image.clientWidth * (globalThis.devicePixelRatio || 1) * 0.9;

/**
 * `api` ; `ouvrir(record, index)` : la vue des prises ; `menu(record, index, ancre)` : le clic droit ; `poserLesGestes`
 * (gestes.mjs). Rend `poser(cadre, record, index, { relue, citee })`. `relue` : elle revient d'une conversation rouverte, et
 * ne se lit que quand on la voit ; `citee(record, index)` : nommée dans une réponse, petite, elle s'ouvre par là.
 */
export function prisesDuFil({ api, ouvrir, menu = () => {}, poserLesGestes }) {
  function uneImage({ image, ouvrir: bouton }, record, index) {
    const sortie = record.outputs?.[index] ?? {},
      petite = petiteImage(record, index),
      source = comparedSource(record);
    // La petite suffit presque toujours : l'original pèse plusieurs Mo.
    const affiner = () => {
      if (sortie.originalUrl && image.naturalWidth && !assezFine(image)) image.src = sortie.originalUrl;
    };
    if (petite)
      suivreLaVue(bouton, vu => {
        if (!vu) return;
        if (image.complete && image.naturalWidth) affiner();
        else image.addEventListener('load', affiner, { once: true });
      });
    else image.addEventListener('load', () => void thumbnailOf(api, record, index, image), { once: true });
    if (source) imageCompare({ node: element, host: bouton, load: signal => loadSource(api, record, source, signal) });
    return petite || sortie.originalUrl || '';
  }
  function uneVideo({ cadre, ouvrir: bouton }, record, index) {
    const sortie = record.outputs?.[index] ?? {},
      petite = petiteImage(record, index),
      // Rien n'est lu avant ▶ ; sans petite image, la première de la vidéo la remplace, et il s'en fait une.
      video = noeud('video', { playsinline: true, preload: petite ? 'none' : 'metadata', src: sortie.originalUrl ?? '', 'aria-hidden': 'true' }),
      lecteur = clipPlayer({ node: element, video, label: `Lecteur · ${nomDe(record, index)}`, length: takeSeconds(record) ?? 0, neuf: true });
    if (!petite) video.addEventListener('loadeddata', () => void thumbnailOf(api, record, index, video), { once: true });
    bouton.append(video);
    cadre.append(lecteur.element);
    // Hors de l'écran, elle s'arrête et rend ce qu'elle a lu.
    let lue = false;
    video.addEventListener('play', () => (lue = true));
    suivreLaVue(cadre, vu => {
      if (vu || !lue) return;
      lue = false;
      video.pause();
      video.load();
    });
    return petite;
  }

  return function poser(cadre, record, index = 0, { relue = false, citee = null } = {}) {
    const media = record.mediaType ?? 'image',
      sortie = record.outputs?.[index] ?? {},
      nom = nomDe(record, index),
      dit = layoutCaption(record.prompt ?? '');
    cadre.former(formeDe(record, index));
    cadre.etat('faite');
    // Ce que sa réponse montre en grand, elle ne le redit pas en vignette (cited-takes.mjs).
    if (!citee) cadre.element.dataset.prise = record.id;
    cadre.element.setAttribute('aria-label', [nom, NOMS[media]].filter((mot, rang, tous) => tous.indexOf(mot) === rang).join(' · '));
    cadre.nommer({ nom, modele: citee ? '' : (record.workflowName ?? ''), dessin: media });
    poserLesGestes(cadre.gestes, record, index, { studio: Boolean(citee) });
    cadre.cadre.addEventListener('contextmenu', evenement => {
      evenement.preventDefault();
      menu(record, index, cadre.cadre);
    });
    if (media === 'audio') {
      cadre.cadre.append(sonALire({ sortie, secondes: takeSeconds(record), nom }));
      return;
    }
    const { image, ouvrir: bouton } = cadre;
    image.alt = dit || nom;
    if (relue) Object.assign(image, { decoding: 'async', loading: 'lazy' });
    const adresse = media === 'video' ? uneVideo(cadre, record, index) : media === 'object' ? petiteImage(record, index) : uneImage(cadre, record, index);
    image.hidden = !adresse;
    if (adresse && image.getAttribute('src') !== adresse) image.src = adresse;
    bouton.disabled = false;
    bouton.setAttribute('aria-label', `Voir en grand : ${nom}`);
    bouton.onclick = () => (citee ?? ouvrir)(record, index);
    if (media === 'object' && sortie.originalUrl) objetATourner(cadre, sortie.originalUrl);
  };
}
