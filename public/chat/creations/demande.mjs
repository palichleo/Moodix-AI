/**
 * La demande d'une création, au bout du fil : ce qu'Axolithe veut créer, avec quoi, et vos boutons. Une création payante
 * dit son prix, et le compte débité ; elle se demande toujours.
 */
import { blocDeDemande } from '../demandes/bloc.mjs';
import { ligneDesReglages } from './reglages.mjs';

/** Le mot de chaque création ; `plusieurs(n)` : quand il y en a plus d'une. */
const VERBES = {
  create_image: { une: 'Créer une image', plusieurs: n => `Créer ${n} images` },
  create_video: { une: 'Créer une vidéo', plusieurs: n => `Créer ${n} vidéos` },
  replace_character: { une: 'Créer une vidéo', plusieurs: n => `Créer ${n} vidéos` },
  create_audio: { une: 'Créer un son', plusieurs: n => `Créer ${n} sons` },
  create_object: { une: 'Créer un objet 3D', plusieurs: n => `Créer ${n} objets 3D` },
  extend_video: { une: 'Prolonger', plusieurs: n => `Prolonger ${n} fois` },
  refilm_video: { une: 'Changer d’angle', plusieurs: n => `Changer d’angle ${n} fois` },
  upscale: { une: 'Upscale', plusieurs: n => `${n} upscales` },
  interpolate: { une: 'Interpoler', plusieurs: n => `Interpoler ${n} fois` },
};
export const verbeDe = request => request.tool || request.call?.function?.name || 'create_image';
/** Combien il s'en fait d'un coup. */
export const nombreDe = request => request.series?.total ?? 1;

/** « Créer 3 images » ; payante : « Créer une vidéo pour 0,42 $ ». */
export function titreDe(request) {
  const verbe = VERBES[verbeDe(request)] ?? VERBES.create_image,
    nombre = nombreDe(request),
    titre = nombre > 1 ? verbe.plusieurs(nombre) : verbe.une;
  return request.cloud ? `${titre} pour ${request.cloud.priceLabel}` : titre;
}
/** Ce qu'il faut savoir avant de répondre : pourquoi elle n'a pas pu partir, la question d'Axolithe, ce qu'il a adapté, ce que le compte paie. */
export const A_VERIFIER = 'Un réglage a changé depuis : vérifiez avant de créer.';
function phraseDe({ question, notes = [], cloud, askedAgain, refus }) {
  return [
    askedAgain && A_VERIFIER,
    refus,
    question,
    ...notes,
    cloud && `Débité sur votre compte ${cloud.accountName}.`,
    ...(cloud?.limits ?? []),
  ]
    .filter(Boolean)
    .join(' ');
}
/** L'image d'un personnage qu'Axolithe vient de faire, avant de le mettre dans la vidéo. `repondre('ok' | 'again' | 'cancel')`. */
export const demandeDuPersonnage = repondre =>
  blocDeDemande({
    nom: 'Ce personnage vous convient ?',
    titre: 'Ce personnage vous convient ?',
    boutons: [
      { mot: 'OK', sorte: 'oui', action: () => repondre('ok') },
      { mot: 'Autre image', action: () => repondre('again') },
      { mot: 'Annuler', sorte: 'doux', action: () => repondre('cancel') },
    ],
  });
const DIRECT = 'Crée celle-ci, et les prochaines sans demander. Se change dans Paramètres, à « Autorisations ».';

/**
 * `gestes` : `{ creer, refuser, changer(change, cle), versStudio, direct }` ; les deux derniers peuvent manquer. Rend le
 * bloc (demandes/bloc.mjs).
 */
export function demandeDeCreation(request, { creer, refuser, changer, versStudio = null, direct = null }) {
  const nombre = nombreDe(request),
    { cloud } = request,
    creerMot = cloud ? `Créer · ${cloud.priceLabel}` : nombre > 1 ? `Créer les ${nombre}` : 'Créer',
    titre = titreDe(request);
  return blocDeDemande({
    nom: titre,
    titre,
    phrase: phraseDe(request),
    corps: request.choix?.length ? ligneDesReglages(request.choix, changer) : null,
    boutons: [
      { mot: creerMot, sorte: 'oui', action: creer },
      { mot: 'Refuser', action: refuser },
      versStudio && { mot: 'Ouvrir dans le Studio', sorte: 'doux', action: versStudio },
      direct && {
        mot: 'Lancer directement',
        sorte: 'doux',
        classe: 'demande-discret',
        action: direct,
        bulle: DIRECT,
        eteint: cloud ? 'Une création payante se demande toujours.' : '',
      },
    ].filter(Boolean),
  });
}
