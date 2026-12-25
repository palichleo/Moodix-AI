/**
 * « − 1 + » : combien de versions, et la graine de chacune.
 */
import * as cloudStudio from '../../studio-cloud.mjs';
import { FINISH } from '../mots.mjs';
import { greyable } from '../valeurs.mjs';

export function versions(studio) {
  const { etat, node, sayTip, current, finishOn, drafts, button, render } = studio;
  let triesIn = null;
  const TRIES = [1, 2, 3, 4];
  /** (0.6.260) Back to one try when the page of the Studio is no longer the one it was chosen in. */
  function triesFollowPage() {
    if (triesIn !== etat.mode || cloudStudio.cloudTriesHeld(current())) etat.tries = 1;
    triesIn = etat.mode;
  }
  /**
   * (0.6.260) Why « × n » is greyed, '' when it is not: the page Agrandir (Interpoler) makes one take, as a proposal of
   * Moodix AI does (its « Générer » answers it, once). They made 3 identical enlargements, or showed « × 3 » for one.
   */
  function triesHeld() {
    const finish = finishOn();
    if (finish) return FINISH[finish.verb].once;
    return cloudStudio.cloudTriesHeld(current());
  }
  /**
   * (0.6.254) The next try of a series: what the first asked, with a new seed. The seed the user named goes with
   * the first one only; a model that draws one by itself draws again; a seed « Fixe » of its model is replaced.
   */
  // (0.6.319) The model of the first try (request): a continuation is left once its first try is made, and current()
  // then read the model of Vidéo (a seed « Fixe » of the model of the continuation, and no new seed went).
  function anotherTry(wanted, workflow = wanted.model ?? current()) {
    const seed = Math.floor(Math.random() * 2 ** 31),
      args = { ...wanted.args },
      edits = { ...wanted.edits };
    if ('seed' in args) args.seed = seed;
    else if ('seed' in edits || Number.isSafeInteger(workflow?.seedFixed)) edits.seed = seed;
    // (Sur la bobine, la première seulement.)
    return { ...wanted, args, edits, swap: null };
  }
  /** The seed drawn for a proposal was its own: the next creation by hand draws again, unless the user typed one. */
  function giveBackSeed(answered) {
    const draft = drafts[answered.mode];
    if (answered.values && draft.seed === String(answered.values.seed)) draft.seed = answered.seedBefore ?? '';
    draft.camera ??= answered.cameraBefore ?? null;
  }
  /**
   * (0.6.600, his choice 8) « − 1 + », at the left of « Créer »: how many versions it makes at once, 1 to 4, one after
   * the other, the same settings, a new seed for each (as « × n ⌄ » did). Greyed with why where one only is made
   * (triesHeld).
   */
  function triesStepper() {
    const held = triesHeld(),
      count = held ? 1 : etat.tries,
      box = node('div', 'studio-tries'),
      shown = node('span', 'studio-tries-count', String(count)),
      less = greyable(button('studio-tries-step', '', () => step(-1), 'minus')),
      more = greyable(button('studio-tries-step', '', () => step(1), 'plus'));
    function step(by) {
      if (held) return queueMicrotask(() => sayTip(box));
      const next = Math.min(TRIES.at(-1), Math.max(TRIES[0], etat.tries + by));
      if (next === etat.tries) return;
      etat.tries = next;
      render();
    }
    box.setAttribute('role', 'group');
    box.setAttribute('aria-label', 'Nombre de versions');
    shown.setAttribute('aria-live', 'polite');
    less.setAttribute('aria-label', 'Une version de moins');
    more.setAttribute('aria-label', 'Une version de plus');
    less.disabled = Boolean(held) || count <= TRIES[0];
    more.disabled = Boolean(held) || count >= TRIES.at(-1);
    if (held) box.title = less.title = more.title = held;
    // (0.6.820) Icons alone: their words in their bubble.
    else [less.title, more.title] = ['Une version de moins', 'Une version de plus'];
    box.append(less, shown, more);
    return box;
  }
  return { triesFollowPage, anotherTry, giveBackSeed, triesStepper };
}
