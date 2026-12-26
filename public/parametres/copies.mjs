/**
 * Les anciennes copies de modèles (`<données>/model-cache`) : Axolithe n'en fait plus et ne les ouvre plus. Une ligne de
 * Paramètres › Application dit la place qu'elles prennent ; elles ne sont effacées que sur un clic confirmé. Sans
 * copie, pas de ligne.
 */
import { bouton } from '../composants/bouton.mjs';

const giga = bytes =>
  bytes >= 1024 ** 3
    ? (bytes / 1024 ** 3).toLocaleString('fr-FR', { maximumFractionDigits: 1 }) + ' Go'
    : Math.max(1, Math.round(bytes / 1024 ** 2)).toLocaleString('fr-FR') + ' Mo';

export function setupModelCopies({ $, api, notice }) {
  let view = null;

  function paint(asking = false) {
    const block = $('model-copies'),
      copies = view?.copies ?? [];
    block.hidden = !copies.length;
    if (!copies.length) return;
    const orphans = copies.filter(copy => !copy.sourcePresent).length;
    $('model-copies-size').textContent = asking
      ? orphans
        ? `${orphans === 1 ? 'Une n’a' : orphans + ' n’ont'} plus son original : effacée pour de bon. Les autres ont leur original.`
        : 'Vos modèles d’origine restent.'
      : `${giga(view.bytes)}${copies.length > 1 ? ' · ' + copies.length + ' copies' : ''}`;
    const actions = $('model-copies-actions');
    if (!asking) {
      actions.replaceChildren(bouton({ mot: 'Effacer', action: () => paint(true) }));
      return;
    }
    const yes = bouton({ mot: 'Effacer ' + giga(view.bytes), action: () => void erase() }),
      no = bouton({ mot: 'Annuler', sorte: 'doux', action: () => paint() });
    actions.replaceChildren(no, yes);
    no.focus?.();
  }

  async function erase() {
    try {
      view = await (await api('models/copies/effacer', { names: view.copies.map(copy => copy.name) })).json();
      paint();
    } catch (error) {
      notice(error.message);
      await load();
    }
  }

  async function load() {
    try {
      view = await (await api('models/copies')).json();
    } catch {
      view = null;
    }
    paint();
  }

  return { load };
}
