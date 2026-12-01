import { isTodo, montageSeconds } from './montage-model.mjs';
import { symbol } from './video-plan.mjs';

/**
 * (0.6.510, maquette « du Chat à la Bobine » du 28/11, variantes A) A film asked in the Chat, in the Chat: its
 * receipt of one line, « Film · Dans la Bobine », which says where the bobine is at and opens it again.
 * (0.6.553, the mock-up of 1/12) No card « Proposition · Film » any more: the film is laid at once in a new bobine
 * (app.js, sendFilm), where its takes wait for « Créer ». One that could not be laid, or a card of before read
 * again, is a receipt « Film · non posé » with « Poser dans la Bobine » (filmUnplaced).
 * Both are drawn from what the conversation keeps as the result of the call (`filmOf`): the same receipt comes back
 * when the conversation is read again.
 */

/** What the conversation keeps of a film not laid yet, for the model and for the receipt drawn again. */
export const filmProposed = request => ({
  status: 'film_proposed',
  request,
  message:
    'Ce film attend dans la conversation d’être posé dans la Bobine, la page de montage : rien n’est créé ici. ' +
    'N’écris rien de plus et n’appelle aucun outil pour ce film.',
});
/** The same once the user has sent it to the Bobine: its bobine, { project, id, name }. */
export const filmSent = (request, bobine) => ({
  status: 'film_sent',
  request,
  bobine,
  message:
    `L’utilisateur a confié ce film à la Bobine, dans la bobine « ${bobine.name} » : ses plans s’y posent en prises ` +
    'à créer, qu’il lit et crée là-bas. Rien n’a été généré dans cette conversation.',
});
/** « Annuler » of the card: declined as any card is (transcript: « Proposition annulée. »). */
export const filmDeclined = () => ({
  status: 'denied',
  cancelled: 'card',
  message: 'L’utilisateur a annulé cette proposition de film. Ne la refais pas sans nouvelle demande.',
});
/** The film a result of a call keeps (`film_proposed`, `film_sent`), or null: any other result. */
export function filmOf(content) {
  try {
    const data = typeof content === 'string' ? JSON.parse(content) : content;
    if (data?.status === 'film_proposed' && typeof data.request === 'string') return data;
    if (data?.status === 'film_sent' && typeof data.bobine?.id === 'string') return data;
  } catch {
    // (Not a result of ours.)
  }
  return null;
}
/** What Moodix says over the card when the model wrote nothing with its call. */
export const FILM_SAID = 'Un film de cette longueur se monte dans la Bobine, un plan par prise.';

const plural = (count, one, many = one + 's') => `${count} ${count > 1 ? many : one}`;
/** « 30 s », « 1 min 05 s »: how long the bobine is, as the receipt says it. */
function lasting(seconds) {
  const whole = Math.round(seconds);
  return whole < 60 ? `${whole} s` : `${Math.floor(whole / 60)} min ${String(whole % 60).padStart(2, '0')} s`;
}
/**
 * What the receipt says of its bobine as the disk has it: `state` at the top right (« 3 prises à créer », « 1 prise
 * créée sur 3 », « 3 prises créées »; `making`: one of its takes is being created now), and `facts` after its name
 * (« 3 plans · 30 s »).
 */
export function receiptWords(montage, { making = false } = {}) {
  const plans = montage?.plans ?? [],
    todo = plans.filter(isTodo).length,
    made = plans.length - todo;
  if (!plans.length) return { state: 'Aucune prise pour l’instant', facts: '' };
  const state = making && todo
    ? `Prise ${made + 1} sur ${plans.length} en cours`
    : !made
      ? plural(todo, 'prise') + ' à créer'
      : todo
        ? `${plural(made, 'prise créée', 'prises créées')} sur ${plans.length}`
        : plural(made, 'prise créée', 'prises créées');
  return { state, facts: `${plural(plans.length, 'plan')} · ${lasting(montageSeconds(montage))}` };
}

/** « Poser dans la Bobine », « Ouvrir la bobine »: the glass button of a card, the reel in place of ▶. */
function reelButton(node, said) {
  const go = node('button', 'proposal-go film-go'),
    word = node('span', 'proposal-go-word', said);
  go.type = 'button';
  go.setAttribute('aria-label', said);
  go.append(symbol(node, 'reel', 'film-go-icon'), word);
  return { go, word };
}

/**
 * (0.6.553, the mock-up of 1/12) The receipt of a film not laid in the Bobine, in `host`: « Film · non posé », its
 * request on one line (whole in its bubble), « Poser dans la Bobine ». A film of the Chat is laid at once (no card
 * any more); this one could not be (a creation in another project, Moodix busy), or was proposed before 0.6.553 and
 * never sent (its card, read again, is this receipt).
 * - `data`: what the conversation keeps (`filmProposed`).
 * - `send()`: the click; resolves once the bobine is made (the receipt is then replaced by whoever asked), rejects
 *   with why it could not be: said on its line, the receipt stays.
 * Gives { card, tune() } (`tune`: nothing to say again without a request).
 */
export function filmUnplaced({ host, node, data, send }) {
  const card = node('section', 'proposal-card film-receipt is-unplaced'),
    row = node('div', 'film-receipt-row'),
    main = node('div', 'film-receipt-main'),
    head = node('div', 'proposal-head'),
    state = node('p', 'proposal-status'),
    line = node('span', 'film-receipt-where', data.request),
    { go } = reelButton(node, 'Poser dans la Bobine');
  card.setAttribute('aria-label', 'Un film à poser dans la Bobine');
  card.tabIndex = -1;
  card.dataset.phase = 'waiting';
  state.setAttribute('role', 'status');
  line.title = data.request;
  head.append(node('p', 'proposal-title', 'Film · non posé'), state);
  main.append(head, line);
  row.append(main, go);
  card.append(row);
  let sending = false;
  go.onclick = async () => {
    if (sending) return;
    sending = true;
    go.disabled = true;
    line.textContent = data.request;
    try {
      await send();
    } catch (error) {
      // (Why, in the place of its request: the request is in the bubble still.)
      line.textContent = error?.message || 'La bobine n’a pas pu être créée.';
    }
    sending = false;
    go.disabled = false;
  };
  host.append(card);
  return { card, tune: () => {} };
}

/**
 * The receipt of a film sent to the Bobine, in `host`: « Film · Dans la Bobine », where its bobine is at, its place
 * and what it holds, « Ouvrir la bobine ».
 * - `data`: what the conversation keeps (`filmSent`).
 * - `projectName(id)`: the name of its project as it is now.
 * - `read(bobine)`: the bobine as the disk has it; rejects with `status` 404 when it is gone.
 * - `making(bobine)`: '' or, while its takes are being created, a word that changes at each take made.
 * - `queued(bobine)`: '' or why its plans are not asked yet (a creation going on).
 * - `open()`: its button.
 * Gives { card, refresh(), tune() }: `refresh` reads the bobine again (the Chat comes back on screen); `tune` says
 * again where it is at without a request, and reads it again only when a take of it began or ended.
 */
export function filmReceipt({ host, node, data, projectName, read, making = () => '', queued = () => '', open }) {
  const card = node('section', 'proposal-card film-receipt'),
    row = node('div', 'film-receipt-row'),
    main = node('div', 'film-receipt-main'),
    head = node('div', 'proposal-head'),
    state = node('p', 'proposal-status'),
    line = node('span', 'film-receipt-where'),
    { go } = reelButton(node, 'Ouvrir la bobine');
  card.setAttribute('aria-label', 'La bobine du film');
  card.tabIndex = -1;
  card.dataset.phase = 'done';
  state.setAttribute('aria-live', 'polite');
  head.append(node('p', 'proposal-title', 'Film · Dans la Bobine'), state);
  main.append(head, line);
  row.append(main, go);
  card.append(row);
  let gone = false,
    asked = 0,
    // The bobine as last read, and what `making` said then.
    last = null,
    seen = '';
  const say = (words, facts = '') => {
    if (state.textContent !== words) state.textContent = words;
    const where = `${projectName(data.bobine.project)} › ${data.bobine.name}`;
    line.replaceChildren(node('span', '', where), ...(facts ? [node('em', '', ' · ' + facts)] : []));
    line.title = where + (facts ? ' · ' + facts : '');
  };
  function tell() {
    if (gone || !last) return;
    const words = receiptWords(last, { making: Boolean(making(data.bobine)) }),
      waiting = !last.plans?.length && queued(data.bobine);
    say(waiting || words.state, words.facts);
  }
  async function refresh() {
    const mine = ++asked;
    seen = making(data.bobine);
    try {
      const montage = await read(data.bobine);
      if (mine !== asked) return;
      gone = false;
      last = montage;
      // (Its name as the bobine has it now: renamed in the Bobine since.)
      if (typeof montage.name === 'string' && montage.name) data.bobine.name = montage.name;
      tell();
      go.setAttribute('aria-disabled', 'false');
      delete go.dataset.tip;
    } catch (error) {
      if (mine !== asked) return;
      // Gone (set aside in the Bobine): said, its button greyed with why. Not read for another reason: left as it was.
      if (error?.status !== 404) return void (state.textContent ||= 'Bobine non lue');
      gone = true;
      say('Bobine supprimée');
      go.setAttribute('aria-disabled', 'true');
      go.dataset.tip = 'Cette bobine n’existe plus.';
    }
  }
  go.onclick = () => {
    if (!gone) open();
  };
  function tune() {
    if (making(data.bobine) !== seen) return void refresh();
    tell();
  }
  say('');
  host.append(card);
  void refresh();
  return { card, refresh, tune };
}
