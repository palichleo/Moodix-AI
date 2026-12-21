/**
 * (0.6.602, l'atelier, étape 2) The conversation with Moodix AI everywhere but in the Chat: its pill at the top left of
 * the Studio and of the Archives, the dictation beside it, and the small window it opens (the chat of the conversation,
 * #chat-panel, laid over the page). What the pill says is composed here from the state of the page, never asked to the
 * model: no token spent for it (canvas « Studio et Bobine réunis », planches ConvPastille, PastilleEtats, Invites).
 */

/** How long the pill says that a creation is done (« Prise 184 créée », lit, with a tick). */
export const DONE_MS = 1000;
/** Where the place and the size of the small window are kept (its header moves it, its edges size it). */
export const WINDOW_KEY = 'moodix.conversation.window';
/** The bubble shown the first time the dictation of the atelier starts, until « Compris ». */
export const TIP_KEY = 'moodix.dictation.atelierTip';
export const TIP =
  'Naviguez et cliquez librement : Moodix AI garde chaque prise que vous regardez. Recliquez pour envoyer. ' +
  'La corbeille annule tout.';
/** The smallest window: its input and two messages. */
const LEAST = { width: 320, height: 300 };
const MARGIN = 8;

const KIND_WORDS = { image: 'l’image', video: 'la vidéo', audio: 'le son', object: 'l’objet' };

/**
 * What the user looks at, for the text of the input (« Et l’image 183 ? ») and the context of a message: the last
 * media clicked (a take of the Prises, of the bobine, of the screen, of the Archives), or a take to create of the
 * bobine set in the panel (« Et la suite de la 86 ? »). `looked`: { media, take, suite, after, first, todo } or null.
 * `view`: the page (studio, library…).
 */
export function lookedWords(looked, view = 'studio') {
  if (!looked) return view === 'studio' ? 'Que créer ?' : 'Que voulez-vous faire ?';
  if (looked.todo) {
    if (looked.media === 'audio') return Number.isInteger(looked.after) ? `Et le son après la ${looked.after} ?` : 'Et le son à créer ?';
    if (Number.isInteger(looked.suite)) return `Et la suite de la ${looked.suite} ?`;
    if (Number.isInteger(looked.after)) return `Et la prise après la ${looked.after} ?`;
    return 'Et la prise à créer ?';
  }
  const words = KIND_WORDS[looked.media] ?? 'la prise';
  return Number.isInteger(looked.take) ? `Et ${words} ${looked.take} ?` : `Et ${words} ?`;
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
    : (KIND_WORDS[looked.media] ?? 'la prise') + (Number.isInteger(looked.take) ? ' ' + looked.take : '');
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
  const take = Number.isInteger(looked?.take) ? { take: looked.take, media: looked.media } : null,
    screen = (now ? take : null) ?? studioScreen ?? null;
  return { screen, before: !now && take && take.take !== screen?.take ? take : null };
}

/** The mark of a take written in a message at its place (« [Prise 183] »), shown as a chip (markTakes). */
export const takeMark = take => (Number.isInteger(take) ? `[Prise ${take}]` : '');
const TAKE_MARK = /\[Prise (\d+)\]/g;
const DICTATED = /^\[Dictée (\d+:\d\d)\]\s*/;

/** « 0:42 » of a length in seconds. */
export function clock(seconds) {
  const whole = Math.max(0, Math.round(Number(seconds) || 0));
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`;
}

/**
 * The text a dictation of the atelier sends: its length first (« [Dictée 0:42] »), then each piece, the take it was
 * said about before it (« [Prise 183] Celle-là, j’aime bien. »). `result`: { seconds, parts: [{ context, text }] }.
 */
export function dictatedText(result) {
  const parts = (result?.parts ?? [])
    .map(part => {
      const words = String(part?.text ?? '').trim();
      if (!words) return '';
      const mark = Number.isInteger(part?.context?.take) ? takeMark(part.context.take) + ' ' : '';
      return mark + words;
    })
    .filter(Boolean);
  return parts.length ? `[Dictée ${clock(result.seconds)}] ` + parts.join(' ') : '';
}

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
 * - `failed` (a creation failed, not seen yet): « La 71 n’a pas pu être créée », in amber;
 * - `working`: what it does in one line (« Génération »), and how far (`fraction`, its ring);
 * - `rest`: the name of the conversation, in grey.
 * `input`: { title, answering, step, activity: { working, proposing, failure }, done: { text, at }, seenFailure,
 * now }.
 */
export function pillView(input = {}) {
  const now = input.now ?? Date.now(),
    activity = input.activity ?? {},
    title = String(input.title || 'Nouvelle conversation');
  if (input.done?.text && now - input.done.at < DONE_MS) return { state: 'done', text: input.done.text, fraction: 1 };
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

/**
 * The pill (a button, `#agent-open`: what opened the chat over the Studio opens the small window). (0.6.937, maquette
 * « la barre du haut ») At rest, the bubble of the chat and « Moodix AI » (0.6.892: written, so that it reads as what it
 * is and not as a place of the bar). When it has something to say, that alone: its ring that fills while it works, its
 * words (cut by « … » only past its room, whole in its bubble), its « ? », its tick once done.
 */
export function setupPill({ node, icon, onOpen }) {
  const element = node('button', 'conv-pill');
  element.type = 'button';
  element.id = 'agent-open';
  element.setAttribute('aria-controls', 'chat-panel');
  const mark = node('span', 'conv-pill-icon'),
    name = node('span', 'conv-pill-name', 'Moodix AI'),
    words = node('span', 'conv-pill-text'),
    ring = node('span', 'conv-pill-ring'),
    ask = node('span', 'conv-pill-ask', '?'),
    tick = node('span', 'conv-pill-tick');
  ring.setAttribute('aria-hidden', 'true');
  ask.setAttribute('aria-hidden', 'true');
  mark.setAttribute('aria-hidden', 'true');
  tick.setAttribute('aria-hidden', 'true');
  // (21/12, étape 4) The ball: the Éclipse, the logo of Moodix (moodix.css).
  mark.append(icon('eclipse'));
  tick.append(icon('check'));
  element.append(mark, name, ring, words, ask, tick);
  element.onclick = () => onOpen?.();
  let shown = '';
  function show(view) {
    const key = JSON.stringify(view);
    if (key === shown) return;
    shown = key;
    element.dataset.state = view.state;
    // (0.6.894, Léo le 13/12) At rest, its name alone: the name of the conversation is in the bar (it stays in its
    // bubble and in what a screen reader says). What it does is written in the place of its name.
    const rest = view.state === 'rest';
    mark.hidden = name.hidden = !rest;
    words.textContent = rest ? '' : view.text;
    ring.hidden = view.state !== 'working';
    ring.style.setProperty?.('--fill', String(view.fraction ?? 0.25));
    ask.hidden = view.state !== 'waiting' && view.state !== 'question';
    tick.hidden = view.state !== 'done';
    const said = view.state === 'rest' ? `Conversation : ${view.text}` : view.text;
    element.setAttribute('aria-label', said + ' · ouvrir la conversation');
    element.title = view.why ? `${view.text} : ${view.why}` : said;
  }
  return { element, show };
}

/** The window kept on the page: its place and size inside the window of the browser, never out of it. */
export function fitWindow(box, room) {
  const width = Math.max(LEAST.width, Math.min(Number(box?.width) || 420, room.width - 2 * MARGIN)),
    height = Math.max(LEAST.height, Math.min(Number(box?.height) || 560, room.height - 2 * MARGIN)),
    x = Math.max(MARGIN, Math.min(Number.isFinite(box?.x) ? box.x : 24, room.width - width - MARGIN)),
    y = Math.max(MARGIN, Math.min(Number.isFinite(box?.y) ? box.y : 104, room.height - height - MARGIN));
  return { x: Math.round(x), y: Math.round(y), width: Math.round(width), height: Math.round(height) };
}

/**
 * The first place of the window: under the pill, at the left (ConvPastille). (0.6.812, Léo le 05/12: « elle s’ouvre
 * un peu trop grande ») A tenth less than the plate in width (378 for 420) and in height (nine tenths of the way
 * down to the foot of the page). A size the user gave it is kept as it is (setupConvWindow).
 */
export const FIRST = { width: 378, share: 0.9 };
export function firstWindow(room, under = 108) {
  const height = Math.round((room.height - under - 24) * FIRST.share);
  return fitWindow({ x: 24, y: under, width: FIRST.width, height }, room);
}

/** Where `box` goes when its edge `edge` (n, s, e, w, ne, nw, se, sw) is pulled by `dx`, `dy`. */
export function resized(box, edge, dx, dy) {
  let { x, y, width, height } = box;
  if (edge.includes('e')) width += dx;
  if (edge.includes('s')) height += dy;
  if (edge.includes('w')) {
    const next = Math.max(LEAST.width, width - dx);
    x += width - next;
    width = next;
  }
  if (edge.includes('n')) {
    const next = Math.max(LEAST.height, height - dy);
    y += height - next;
    height = next;
  }
  return { x, y, width: Math.max(LEAST.width, width), height: Math.max(LEAST.height, height) };
}

/**
 * The small window: `panel` (#chat-panel) placed by its CSS variables, moved by `handle` (its header), sized by its
 * `edges` ([data-edge]); its place and size kept in `storage` and fitted to the page when it changes.
 */
export function setupConvWindow({ panel, handle, edges = [], storage = globalThis.localStorage, page = globalThis.window }) {
  let box = null;
  const room = () => ({ width: page?.innerWidth || 1280, height: page?.innerHeight || 720 });
  function read() {
    try {
      const kept = JSON.parse(storage?.getItem?.(WINDOW_KEY) ?? 'null');
      return kept && typeof kept === 'object' ? kept : null;
    } catch {
      return null;
    }
  }
  function keep() {
    try {
      storage?.setItem?.(WINDOW_KEY, JSON.stringify(box));
    } catch {
      // (Kept for this page only.)
    }
  }
  function apply() {
    panel.style.setProperty('--conv-x', box.x + 'px');
    panel.style.setProperty('--conv-y', box.y + 'px');
    panel.style.setProperty('--conv-w', box.width + 'px');
    panel.style.setProperty('--conv-h', box.height + 'px');
  }
  // (0.6.711) The top of the pill's foot when the window was placed: what it is kept under.
  let pillFoot = null;
  /** `next` fitted to the page; (0.6.711) one that was under the pill stays under it (shorter), never over it. */
  function fitted(next) {
    const fit = fitWindow(next, room());
    if (!Number.isFinite(pillFoot) || next.y < pillFoot || fit.y >= pillFoot) return fit;
    return fitWindow({ ...fit, y: pillFoot, height: room().height - pillFoot - 24 }, room());
  }
  /** Placed where it was (or under the pill the first time), inside the page. */
  function place(under) {
    const kept = read();
    pillFoot = Number.isFinite(under) ? under : null;
    box = kept ? fitted(kept) : firstWindow(room(), under);
    apply();
  }
  function drag(start, move) {
    return event => {
      if (event.button !== undefined && event.button !== 0) return;
      if (event.target?.closest?.('button') && event.currentTarget === handle) return;
      event.preventDefault?.();
      const from = { x: event.clientX, y: event.clientY, box: { ...box } };
      start?.();
      const moved = next => {
        box = fitWindow(move(from.box, next.clientX - from.x, next.clientY - from.y), room());
        apply();
      };
      const up = () => {
        page.removeEventListener('pointermove', moved);
        page.removeEventListener('pointerup', up);
        panel.classList.remove('is-moving');
        keep();
      };
      panel.classList.add('is-moving');
      page.addEventListener('pointermove', moved);
      page.addEventListener('pointerup', up);
    };
  }
  if (handle) handle.onpointerdown = drag(null, (from, dx, dy) => ({ ...from, x: from.x + dx, y: from.y + dy }));
  for (const edge of edges) edge.onpointerdown = drag(null, (from, dx, dy) => resized(from, edge.dataset.edge, dx, dy));
  page?.addEventListener?.('resize', () => {
    if (!box) return;
    // (0.6.712) A lower page: the window under the pill stays under it (1440 × 900 to 1295 × 733 put it over the pill).
    box = fitted(box);
    apply();
  });
  return { place, box: () => box };
}
