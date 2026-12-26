/**
 * Axolithe demande à ranger (`move`) : combien de fichiers, dans quel dossier, et ce qui ne bougera pas. Le serveur a déjà
 * regardé (`rangement` de la demande) ; les déplacements eux-mêmes sont dans `ecrit`, un par ligne.
 */
import { compte, visible } from './mots.mjs';

export const estUnRangement = demande => demande.outil === 'move';
const nomDuDossier = chemin => chemin.split(/[\\/]/).filter(Boolean).at(-1) ?? '';

/** Ce qu'il range : `{verbe, lignes, mono, bulle}`, « 214 fichiers dans « Factures » » ; un seul déplacement, lui-même. */
export function rangementDit({ rangement, ecrit, detail = '' }) {
  if (!rangement || rangement.total === 1) return { verbe: 'Ranger', lignes: [visible(ecrit?.texte || detail)], mono: true };
  const { total, dossiers = 0, dossier } = rangement,
    combien = [total - dossiers && compte(total - dossiers, 'fichier'), dossiers && compte(dossiers, 'dossier')].filter(Boolean).join(' et ');
  return {
    verbe: 'Ranger',
    lignes: [dossier ? `${combien} dans « ${visible(nomDuDossier(dossier))} »` : combien],
    mono: false,
    ...(dossier ? { bulle: visible(dossier) } : {}),
  };
}

/** Ce qui ne bougera pas, et que tout pourra revenir. */
export function phraseDuRangement({ rangement }) {
  const { pris = 0, absents = 0, refuses = 0 } = rangement ?? {},
    dire = (nombre, un, plusieurs) => nombre > 0 && `${nombre.toLocaleString('fr-FR')} ${nombre > 1 ? plusieurs : un}`;
  return [
    dire(pris, 'ne bouge pas : son nom est déjà pris.', 'ne bougent pas : leur nom est déjà pris.'),
    dire(absents, 'n’existe pas.', 'n’existent pas.'),
    dire(refuses, 'ne peut pas bouger.', 'ne peuvent pas bouger.'),
    'Tout pourra être remis en place.',
  ]
    .filter(Boolean)
    .join(' ');
}
