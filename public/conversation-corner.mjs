/**
 * (0.6.602, l'atelier, étape 2) The conversation with Moodix AI everywhere but in the Chat: its pill at the top left of
 * the Studio and of the Archives, the dictation beside it, and the small window it opens (the chat of the conversation,
 * #chat-panel, laid over the page). What the pill says is composed here from the state of the page, never asked to the
 * model: no token spent for it (canvas « Studio et Bobine réunis », planches ConvPastille, PastilleEtats, Invites).
 */

/** How long the pill says that a creation is done (« Prise 184 créée », lit, with a tick). */
export const DONE_MS = 1000;

const KIND_WORDS = { image: 'l’image', video: 'la vidéo', audio: 'le son', object: 'l’objet' };
/** « 186 », « 186 (Le renard) » ; rien sans numéro. */
const numero = looked => (Number.isInteger(looked.take) ? ' ' + looked.take + (looked.projet ? ' (' + looked.projet + ')' : '') : '');
/** Le numéro qui la nomme ici, dans un message : une prise d'un autre projet n'en a pas, le sien y désignerait une autre. */
export const numeroIci = looked => (looked && !looked.projet && Number.isInteger(looked.take) ? looked.take : null);

/**
 * What the user looks at, for the text of the input (« Et l’image 183 ? ») and the context of a message: the last
 * media clicked (a take of the Prises, of the bobine, of the screen, of the Archives), or a take to create of the
 * bobine set in the panel (« Et la suite de la 86 ? »). `looked`: { media, take, suite, after, first, todo } or null ;
 * `projet` : le nom du sien quand la prise n'est pas du projet où l'on est.
 * `view`: the page (studio, library…).
 */
export function lookedWords(looked, view = 'studio') {
  if (!looked) return 'Écrivez à Moodix…';
  if (looked.todo) {
    if (looked.media === 'audio') return Number.isInteger(looked.after) ? `Et le son après la ${looked.after} ?` : 'Et le son à créer ?';
    if (Number.isInteger(looked.suite)) return `Et la suite de la ${looked.suite} ?`;
    if (Number.isInteger(looked.after)) return `Et la prise après la ${looked.after} ?`;
    return 'Et la prise à créer ?';
  }
  const words = KIND_WORDS[looked.media] ?? 'la prise';
  return `Et ${words}${numero(looked)} ?`;
}

/**
 * (0.6.811, Léo le 05/12) Is what was looked at last on the screen now? Its picture beside the dictation is in colours
 * then, and under a grey veil once it no longer is. `looked.from`: where it was clicked. A take of the Studio: while
 * the Studio is the page and its screen shows it (`studioShows(looked)`: neither its bobine, nor a creation being
 * made, nor another take). A take opened in the Archives: while the Archives are the page. Never in the Chat.
 * (0.6.841) Wherever it was opened, while the window of a media shows it (`windowShows(looked)`): in the Chat too.
 */
export function lookedOnScreen(looked, view, studioShows = () => false, windowShows = () => false) {
  if (!looked) return false;
  if (windowShows(looked)) return true;
  if (looked.from === 'library') return view === 'library';
  if (looked.from === 'chat') return false;
  return view === 'studio' && Boolean(studioShows(looked));
}

/** The bubble of that picture: « Vous regardez l’image 186 » (`now`), « Vous regardiez l’image 186 » (veiled). */
export function lookedBubble(looked, now) {
  if (!looked) return '';
  const what = looked.todo
    ? looked.media === 'audio'
      ? 'le son à créer'
      : 'la prise à créer'
    : (KIND_WORDS[looked.media] ?? 'la prise') + numero(looked);
  return (now ? 'Vous regardez ' : 'Vous regardiez ') + what;
}

/** The same thing looked at, from the same place (its picture may come later: not compared). */
export function sameLook(a, b) {
  if (!a || !b) return !a && !b;
  return ['media', 'take', 'id', 'todo', 'suite', 'after', 'from'].every(key => (a[key] ?? null) === (b[key] ?? null));
}

/**
 * What a message tells the server of it (POST /api/chat): `screen`, the take on the screen now (the one looked at
 * while it is there, else the one the Studio shows, `studioScreen`, null out of the Studio); `before`, the take looked
 * at last once it is no longer on the screen, when it is another. Each { take, media } or null.
 */
export function lookedSent(looked, now, studioScreen = null) {
  const take = numeroIci(looked) !== null ? { take: looked.take, media: looked.media } : null,
    screen = (now ? take : null) ?? studioScreen ?? null;
  return { screen, before: !now && take && take.take !== screen?.take ? take : null };
}

/** The mark of a take written in a message at its place (« [Prise 183] »), shown as a chip (markTakes). */
export const takeMark = take => (Number.isInteger(take) ? `[Prise ${take}]` : '');
const TAKE_MARK = /\[Prise (\d+)\]/g;
const DICTATED = /^\[Dictée (\d+:\d\d)\]\s*/;

/**
 * In a message of the user: « [Prise 183] » as its chip, and a dictation said by its head (« DICTÉE · 0:42 », its
 * microphone). Outside code and links. Returns `root`.
 */
export function markTakes(root, node, icon = null) {
  const body = root;
  const first = body.firstChild;
  if (first?.nodeType === 3) {
    const said = DICTATED.exec(first.data);
    if (said) {
      first.data = first.data.slice(said[0].length);
      const head = node('span', 'message-dictated');
      if (icon) head.append(icon('mic'));
      head.append(node('span', '', `Dictée · ${said[1]}`));
      body.insertBefore(head, body.firstChild);
    }
  }
  const texts = [];
  const walk = element => {
    for (const child of [...(element.childNodes ?? [])]) {
      if (child.nodeType === 3) {
        if (/\[Prise \d+\]/.test(child.data)) texts.push(child);
      } else if (child.nodeType === 1 && !['CODE', 'PRE', 'A', 'BUTTON'].includes(child.tagName)) walk(child);
    }
  };
  walk(body);
  for (const text of texts) {
    const parts = [];
    let at = 0;
    for (const match of text.data.matchAll(TAKE_MARK)) {
      if (match.index > at) parts.push(text.data.slice(at, match.index));
      const chip = node('span', 'take-chip', `Prise ${match[1]}`);
      chip.dataset.take = match[1];
      parts.push(chip);
      at = match.index + match[0].length;
    }
    if (!parts.length) continue;
    if (at < text.data.length) parts.push(text.data.slice(at));
    text.replaceWith(...parts);
  }
  return root;
}

/**
 * What the pill says, from the state of the page (no model asked):
 * - `done` (a creation finished less than a second ago): « Prise 184 créée », lit, and a tick;
 * - `question` (Moodix AI asks): « Une question sur la 184 », lit, « ? »;
 * - `waiting` (a proposal waits for « Valider »): « À valider : une image », lit, « ? »;
 * - `waiting` too, `asks`: what waits for the user in the thread, in its own words (chat/demandes/);
 * - `failed` (a creation failed, not seen yet): « La 71 n’a pas pu être créée », in amber;
 * - `working`: what it does in one line (« Génération »), and how far (`fraction`, its ring);
 * - `rest`: the name of the conversation, in grey.
 * `input`: { title, answering, step, asks, activity: { working, proposing, failure }, done: { text, at },
 * seenFailure, now }.
 */
export function pillView(input = {}) {
  const now = input.now ?? Date.now(),
    activity = input.activity ?? {},
    title = String(input.title || 'Nouvelle conversation');
  if (input.done?.text && now - input.done.at < DONE_MS) return { state: 'done', text: input.done.text, fraction: 1 };
  if (input.asks) return { state: 'waiting', text: input.asks, fraction: null };
  const proposing = activity.proposing;
  if (proposing?.question) {
    const about = Number.isInteger(proposing.take) ? ` sur la ${proposing.take}` : '';
    return { state: 'question', text: 'Une question' + about, fraction: null };
  }
  if (proposing) return { state: 'waiting', text: 'À valider : ' + (proposing.words || 'une création'), fraction: null };
  const failure = activity.failure;
  if (failure?.text && failure.text !== input.seenFailure) {
    const text = Number.isInteger(failure.take) ? `La ${failure.take} n’a pas pu être créée` : 'La création a échoué';
    return { state: 'failed', text, fraction: null, why: failure.text };
  }
  const working = activity.working;
  if (working) {
    const fraction = Number.isFinite(working.fraction) ? Math.max(0, Math.min(1, working.fraction)) : null;
    return { state: 'working', text: working.label || 'Génération', fraction };
  }
  if (input.answering) return { state: 'working', text: input.step || 'Moodix AI répond', fraction: null };
  return { state: 'rest', text: title, fraction: null };
}
