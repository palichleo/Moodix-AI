/** Ce qui se dit d'une création, dans le Chat comme dans le Studio. */
import { cloudTake } from './studio-cloud.mjs';

/** Une prise dont le fichier a été supprimé à la main. */
export const DELETED = 'Fichier supprimé du dossier de sortie.';
/** (0.6.747, relecture 2, R2-10) A CLOUD take billed more than agreed (studio-cloud.mjs, cloudTake); null otherwise. */
export const overOf = record => {
  const cloud = cloudTake(record);
  return cloud?.over ? cloud : null;
};
/** Pourquoi une proposition s'arrête au Studio quand elle est acceptée ailleurs que là : dans le Chat, d'une autre fenêtre. */
export const ACCEPTEE = 'acceptée';
/** … et quand la même y revient aussitôt, un réglage changé dans le Chat. */
export const REMPLACEE = 'remplacée';
// The card held by the last generation (54): the same words in the chat and in the Studio.
export const HELD_WORDS = 'La carte graphique est restée prise par la dernière génération.';
// (0.6.456) What the server adds to the reason of a take that failed when the card stays held after it
// (axolithe-create/execution.rs).
export const UNRELEASED = 'Libération du moteur de génération non confirmée';
/**
 * Why a take failed, without what the server added when the card stayed held after it: said with « ÉCHEC »
 * while the card is held (« Arrêtée » and HELD_WORDS alone hid it), and alone once the card is free again,
 * as the server says it then (recover).
 */
export function heldCause(message = '') {
  const text = String(message ?? '').trim(),
    at = text.indexOf(UNRELEASED);
  return (at < 0 ? text : text.slice(0, at)).trim();
}
/**
 * (0.6.464) A take made, the card alone held after it (nothing else failed): what its card says, in place of the
 * engine's own words (« Libération du moteur de génération non confirmée : GPU cleanup incomplete: 0.008 GiB
 * still allocated » under a picture that was there). '' for anything else that failed.
 */
export const MADE_HELD = HELD_WORDS + ' La prise est faite.';
export function madeHeld(message = '') {
  const text = String(message ?? '');
  return text.includes(UNRELEASED) && !heldCause(text) ? MADE_HELD : '';
}
