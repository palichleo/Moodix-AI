/**
 * Le bloc « Mémoire » de Paramètres › Moodix AI : l'interrupteur, et combien il y a de souvenirs.
 */
import { quandDit } from './mots.mjs';

/** « le dernier à l’instant », « le dernier hier », « le dernier le 3 décembre ». */
function dernierDit(souvenirs, maintenant) {
  const quand = quandDit(souvenirs[0]?.le, maintenant);
  return quand && (/^\d/.test(quand) ? `le dernier le ${quand}` : `le dernier ${quand}`);
}
export const compteDit = (souvenirs, maintenant) =>
  souvenirs.length ? [souvenirs.length, dernierDit(souvenirs, maintenant)].filter(Boolean).join(' · ') : 'Aucun';

export function blocDeLaMemoire({ $, api, notice, relire }) {
  return {
    /** `lue` : ce que dit `GET /api/memoire`. */
    dire(lue) {
      const mise = $('memoire-mise');
      mise.disabled = !lue.possible;
      mise.checked = Boolean(lue.possible && lue.allumee);
      const note = $('memoire-mise-note');
      note.hidden = Boolean(lue.possible);
      note.textContent = note.hidden ? '' : 'Éteint : vos conversations ne sont pas conservées';
      $('memoire-compte').textContent = compteDit(lue.souvenirs ?? []);
      mise.onchange = async () => {
        try {
          await api('preferences', { memory: mise.checked });
        } catch (erreur) {
          notice(erreur.message);
        }
        await relire();
      };
    },
  };
}
