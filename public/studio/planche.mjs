/**
 * La planche-contact des prises : chacune à son vrai format, dans une ou deux colonnes ; la suivante va toujours sous la
 * colonne la plus courte. Ici, le calcul seul : où va chaque prise, et lesquelles sont à l'écran.
 */
export const ECART = 8;
/** Sous cette largeur de panneau, une seule colonne (bords.mjs, PRISES.deux). */
const DEUX = 200;
/** Le format d'une tuile : celui de la prise, sans rien d'illisible ni d'interminable ; un son, une bande ; un objet, un carré. */
export function formatDeTuile(record, index = record?.outputIndex ?? 0) {
  const media = record?.mediaType || 'image';
  if (media === 'audio') return 2.2;
  if (media === 'object') return 1;
  const sortie = record?.outputs?.[index] ?? {},
    [large, haut] = sortie.width > 0 && sortie.height > 0 ? [sortie.width, sortie.height] : [record?.parameters?.width, record?.parameters?.height];
  if (!(large > 0 && haut > 0)) return media === 'video' ? 16 / 9 : 1;
  return Math.min(2.6, Math.max(0.5, large / haut));
}
/** `{ colonnes, large, haut, places: [{ x, y, large, haut }] }` pour ces formats, dans cette largeur. */
export function poserLesPrises(formats, largeur) {
  const colonnes = largeur >= DEUX ? 2 : 1,
    large = Math.max(1, (largeur - ECART * (colonnes - 1)) / colonnes),
    bas = Array(colonnes).fill(0),
    places = formats.map(format => {
      const colonne = bas.indexOf(Math.min(...bas)),
        haut = Math.round(large / format),
        place = { x: colonne * (large + ECART), y: bas[colonne], large, haut };
      bas[colonne] += haut + ECART;
      return place;
    });
  return { colonnes, large, haut: Math.max(0, ...bas) - (formats.length ? ECART : 0), places };
}
/** Les rangs des prises à l'écran, et d'un écran au-dessus et au-dessous. */
export function aLEcran({ places }, haut, hauteur) {
  const de = haut - hauteur,
    a = haut + 2 * hauteur,
    rangs = [];
  places.forEach((place, rang) => place.y + place.haut >= de && place.y <= a && rangs.push(rang));
  return rangs;
}
