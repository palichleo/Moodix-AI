import { isTodo, montageSeconds } from './montage-model.mjs';
import { symbol } from './video-plan.mjs';

/**
 * (0.6.510, maquette « du Chat à la Bobine » du 28/11, variantes A) A film asked in the Chat: the card that proposes
 * to put it together in the Bobine, then its receipt.
 * - The card « Proposition · Film »: the request as it will go in the field of the Bobine, the new bobine it goes to
 *   (« Space › Un film d’astronaute · neuve »), « Annuler » and « Monter dans la Bobine ». It never starts by itself
 *   and holds nothing: the turn is over when it comes, and it can be answered later, after a reload too.
 * - While a creation goes on, its button is « Monter après la création » and its note says what waits for what.
 * - Clicked, it becomes a receipt of one line, « Film · Dans la Bobine », which says where the bobine is at and
 *   opens it again.
 * Both are drawn from what the conversation keeps as the result of the call (`filmOf`): the same card comes back
 * when the conversation is read again.
 */

/** What the conversation keeps of a film proposed, for the model and for the card drawn again. */
export const filmProposed = request => ({
  status: 'film_proposed',
  request,
  message:
    'Une carte propose à l’utilisateur de monter ce film dans la Bobine, la page de montage : rien n’est créé ici. ' +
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

/** « Monter dans la Bobine », « Ouvrir la bobine »: the glass button of a card, the reel in place of ▶. */
function reelButton(node, said) {
  const go = node('button', 'proposal-go film-go'),
    word = node('span', 'proposal-go-word', said);
  go.type = 'button';
  go.setAttribute('aria-label', said);
  go.append(symbol(node, 'reel', 'film-go-icon'), word);
  return { go, word };
}

/**
 * The card « Proposition · Film » in `host`.
 * - `data`: what the conversation keeps (`filmProposed`).
 * - `place()`: { project, name }, the names of the project and of the bobine it would make, as they are now.
 * - `wait()`: { kind, said }, why the film would wait (public/montage.mjs, filmWait).
 * - `send()`: the click; resolves once the bobine is made (the card is then replaced by whoever asked), rejects with
 *   why it could not be: said in the card, which stays.
 * - `cancel()`: « Annuler ».
 * Gives { card, tune() }: `tune` says again the names and what it waits for (cheap: no request).
 */
export function filmCard({ host, node, data, place, wait = () => ({ kind: '', said: '' }), send, cancel }) {
  const card = node('section', 'proposal-card film-card'),
    head = node('header', 'proposal-head'),
    body = node('div', 'proposal-body'),
    grid = node('div', 'proposal-grid'),
    row = node('div', 'proposal-field'),
    where = node('span', 'film-card-value'),
    note = node('p', 'field-help proposal-note'),
    problem = node('p', 'field-help proposal-note film-card-problem'),
    foot = node('footer', 'proposal-foot'),
    back = node('button', 'proposal-cancel', 'Annuler'),
    { go, word } = reelButton(node, 'Monter dans la Bobine');
  card.setAttribute('aria-label', 'Proposition de Moodix');
  card.tabIndex = -1;
  card.dataset.phase = 'waiting';
  back.type = 'button';
  const status = node('p', 'proposal-status', 'En attente de votre accord');
  head.append(node('p', 'proposal-title', 'Proposition · Film'), status);
  row.append(node('span', '', 'Bobine'), where);
  grid.append(row);
  problem.setAttribute('role', 'alert');
  problem.hidden = true;
  body.append(node('blockquote', 'film-card-ask', data.request), grid, note, problem);
  foot.append(back, go);
  card.append(head, body, foot);
  let sending = false;
  function tune() {
    const { project, name } = place(),
      held = wait(),
      label = held.kind ? 'Monter après la création' : 'Monter dans la Bobine',
      said =
        held.kind === 'bobine'
          ? `${held.said} La bobine neuve s’ouvrira à la fin, et Moodix AI y posera les plans.`
          : held.kind === 'outside'
            ? `${held.said} La bobine neuve s’ouvre tout de suite ; Moodix AI y posera les plans dès la fin.`
            : 'Moodix AI y posera les plans en prises à créer. Rien ne se crée avant « Créer » dans la Bobine.';
    where.replaceChildren(node('span', '', `${project} › ${name}`), node('em', '', ' · neuve'));
    if (word.textContent !== label) word.textContent = label;
    go.setAttribute('aria-label', label);
    if (note.textContent !== said) note.textContent = said;
    go.disabled = back.disabled = sending;
  }
  go.onclick = async () => {
    if (sending) return;
    sending = true;
    problem.hidden = true;
    tune();
    try {
      await send();
    } catch (error) {
      problem.textContent = error?.message || 'La bobine n’a pas pu être créée.';
      problem.hidden = false;
    }
    sending = false;
    if (card.isConnected !== false) tune();
  };
  back.onclick = () => {
    if (!sending) cancel();
  };
  tune();
  host.append(card);
  return { card, tune };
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
