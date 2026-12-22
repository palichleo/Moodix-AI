/** Ce qui se dit d'une création qui n'a pas donné ce qu'elle demandait. */
const NOMS = { image: ['Image', 'e'], video: ['Vidéo', 'e'], audio: ['Son', ''], object: ['Objet 3D', ''] };
const nomDe = media => NOMS[media] ?? NOMS.image;

/** « Vidéo arrêtée à 42 %. » ; « Images refusées. » */
export function finDite(media, quoi, { nombre = 1, part = 0 } = {}) {
  const [nom, genre] = nomDe(media),
    pluriel = nombre > 1 ? 's' : '',
    sujet = pluriel ? nom.replace(/^(\p{L}+)/u, '$1s') : nom;
  return `${sujet} ${quoi}${genre}${pluriel}${part > 0 ? ` à ${Math.round(part * 100)}\u00a0%` : ''}.`;
}
/** « Série arrêtée après 2 images sur 4. » */
export function serieDite(media, faites, total) {
  const nom = nomDe(media)[0].toLowerCase();
  return `Série arrêtée après ${faites} ${faites > 1 ? nom + 's' : nom} sur ${total}.`;
}
