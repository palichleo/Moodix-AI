import { formatOf } from './formats.mjs';

/**
 * What Moodix AI understood, said at the top of the Studio's screen while the proposal waits for « Générer »
 * (0.6.95), and while its take is made (0.6.540). In the Chat the user reads the words of Moodix over the card of
 * the proposal; in the Studio nothing said what was meant unless they opened the chat of the Agent again.
 *
 * (0.6.540) One sentence, the summary of the mock-up of 1/12 (summaryOf): what the call says of itself, the line
 * « VOIX : », the first sentence of the words of Moodix AI; when there is none (the local model often calls its
 * tool without a word), the application says the proposal itself, from what it holds. Nothing more is asked of
 * the model for it: the local chat model follows long instructions badly, what must hold comes from the
 * application.
 */

/** The words of the model as one paragraph of plain text: without the marks of Markdown. */
export function plainWords(text) {
  return (
    String(text ?? '')
      // A block of code says nothing to read here; an image, a link: their words only.
      .replace(/```[\s\S]*?(?:```|$)/g, ' ')
      .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
      .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
      // Headings, quotes, the marks of a list, at the start of their line.
      .replace(/^[ \t]{0,3}#{1,6}[ \t]+/gm, '')
      .replace(/^[ \t]*>[ \t]?/gm, '')
      .replace(/^[ \t]*(?:[-*+•]|\d{1,2}[.)])[ \t]+/gm, '')
      // Bold, italics written with stars, code within a line: the words they hold.
      .replace(/(\*\*|__)(?=\S)([\s\S]*?\S)\1/g, '$2')
      // (0.6.328) Never a star between two figures: « en 1024*1024 et 512*512 » was said « en 10241024 et 512512 ».
      .replace(/(?<!\d)\*(?=\S)([^*\n]*?\S)\*(?!\d)/g, '$1')
      .replace(/`([^`\n]+)`/g, '$1')
      .replace(/\s+/g, ' ')
      .trim()
  );
}

/**
 * The spaces of French as the page sets them: a guillemet, a colon, a question mark never alone at the
 * start or the end of a line (the model writes ordinary spaces there: « Dites « / Générer » »).
 */
const typeset = text => String(text).replace(/«\s+/g, '« ').replace(/\s+([»:;?!])/g, ' $1');

/** A length as a sentence says it: « 6 secondes » (6.04 s made: the card says 6 too). */
const seconds = value => {
  const count = Math.max(1, Math.round(Number(value)));
  return count + (count > 1 ? ' secondes' : ' seconde');
};
/**
 * An input as a sentence names it: a take (« Prise 4 », the name the server gives it), a reference of
 * the project (« #ref2 »), an image joined to the message (« Image 1 »), or its own name.
 */
function named(ref) {
  const label = String(ref?.label ?? '').trim(),
    take = /^prise\s+(\d+)$/i.exec(label),
    joined = /^image\s+(\d+)$/i.exec(label);
  if (take) return 'la prise ' + take[1];
  if (joined) return joined[1] === '1' ? 'l’image jointe' : 'l’image jointe ' + joined[1];
  if (/^#ref\d+$/i.test(label)) return label;
  // (Non-breaking spaces inside the guillemets: a line never begins with « » ».)
  return label ? `« ${label} »` : '';
}
/** « a », « a et b », « a, b et c ». */
const listed = items => (items.length < 2 ? (items[0] ?? '') : items.slice(0, -1).join(', ') + ' et ' + items.at(-1));
// (0.6.190) « comme sujet », no longer « en référence »: the inputs a creation looks at are its subjects.
const asReferences = refs =>
  refs.length ? `, avec ${listed(refs.map(ref => named(ref) || 'une image'))} comme sujet${refs.length > 1 ? 's' : ''}` : '';

/**
 * The sentence of the application for a proposal (`request`: what the server sent, local_tool_request):
 * its kind, its length, its format, its model and what it starts from, in the words of its card.
 * `purpose`: 'character', the image of a character the application makes before a replacement.
 */
export function proposalSentence(request = {}, { purpose = '' } = {}) {
  const verb = request.tool || request.call?.function?.name || '',
    plan = request.plan || {},
    parameters = plan.parameters || {},
    references = plan.references || [],
    format = formatOf(
      request.resolution?.width ?? parameters.width,
      request.resolution?.height ?? parameters.height,
    )?.id,
    model = String(request.workflowName || '').trim(),
    shape = format ? ' en ' + format : '',
    by = model ? ' avec ' + model : '',
    source = references.find(ref => ref.role === 'source_video'),
    fps = parameters.fps > 0 ? parameters.fps : null,
    // A continuation adds its frames less those it takes again from the clip (as the Studio counts them).
    overlap = source && Number.isFinite(parameters.overlap_frames) ? parameters.overlap_frames : 0,
    length = fps && Number.isFinite(parameters.frames) ? Math.max(0, parameters.frames - overlap) / fps : null;
  if (verb === 'extend_video')
    return `La suite de ${named(source) || 'la vidéo'}${length ? ' : ' + seconds(length) + ' de plus' : ''}${by}.`;
  if (verb === 'replace_character') {
    const video = references.find(ref => ref.as === 'source' || /video/.test(String(ref.role))),
      character = references.find(ref => ref !== video && (ref.as === 'reference' || ref.role === 'reference_image'));
    return (
      `Le personnage de ${named(video) || 'la vidéo'} remplacé par celui de ${named(character) || 'l’image'}` +
      (model ? ', avec ' + model : '') +
      '.'
    );
  }
  if (verb === 'create_audio' || request.mediaType === 'audio')
    return `Un son${Number(parameters.seconds) > 0 ? ' de ' + seconds(parameters.seconds) : ''}${by}.`;
  if (verb === 'create_video' || request.mediaType === 'video') {
    const start = references.find(ref => ref.role === 'start_image'),
      end = references.find(ref => ref.role === 'end_image'),
      refs = references.filter(ref => ref !== start && ref !== end && ref !== source);
    let said = `Une vidéo${length ? ' de ' + seconds(length) : ''}${shape}${by}`;
    if (start && end) said += `, qui part de ${named(start) || 'une image'} et finit sur ${named(end) || 'une image'}`;
    else if (start) said += `, qui part de ${named(start) || 'une image'}`;
    else if (end) said += `, qui finit sur ${named(end) || 'une image'}`;
    return said + asReferences(refs) + '.';
  }
  // An image: the one it changes (its source), the others it looks at.
  const changed = references.find(ref => ref.as === 'source' || ['source', 'img2img', 'source_image'].includes(ref.role)),
    refs = references.filter(ref => ref !== changed);
  let said = (purpose === 'character' ? 'L’image du personnage' : 'Une image') + shape + by;
  if (changed) said += `, qui modifie ${named(changed) || 'une image'}`;
  said += asReferences(refs);
  if (request.series?.total > 1) said += ` (image ${request.series.index} sur ${request.series.total})`;
  if (purpose === 'character') said += ' : vous la verrez avant le remplacement';
  return said + '.';
}

// ------------------------------------------------------------------ the summary (0.6.540)
/** The arguments of the call as the model wrote them ({} when they cannot be read). */
function argumentsOf(request) {
  try {
    const args = JSON.parse(request?.call?.function?.arguments || '{}');
    return args && typeof args === 'object' ? args : {};
  } catch {
    return {};
  }
}
/** The line « VOIX : » at the head of the words of the model (voice-mode.mjs asks it for), without its marks. */
const VOICE_HEAD = /^\s*(?:[*_]{1,2})?\s*voix\s*(?:[*_]{1,2})?\s*[:：]\s*(?:[*_]{1,2})?[ \t]*/i;
function voiceLine(said) {
  const found = VOICE_HEAD.exec(String(said ?? ''));
  if (!found) return '';
  return plainWords(String(said).slice(found[0].length).split('\n')[0].replace(/[*_]+\s*$/, ''));
}
/**
 * The first sentence of the words of the model, in plain words, when it is a true one: of its first line, not a
 * list, a title, a quote or a code, not one that ends on « : », nor of fewer than three words (« Voici : »,
 * « D’accord. »); '' otherwise. A sentence ends on . ! ? … before a capital or a guillemet.
 */
export function firstSentence(said) {
  const start = String(said ?? '').trimStart();
  if (/^(?:[-*+•]\s|#|>|\||```|\d{1,2}[.)]\s)/.test(start)) return '';
  const words = plainWords(start.split('\n')[0]),
    first = words.split(/(?<=[.!?…])\s+(?=[«"(A-ZÀ-ÖØ-Þ])/u)[0]?.trim() ?? '';
  if (!first || /:\s*$/.test(first) || first.split(/\s+/).length < 3) return '';
  return first;
}
/**
 * (0.6.540) The summary of a proposal at the top of the Studio (PLAN.md of 1/12, part 4), in this order: what the
 * call says of itself (`resume`, then `intention`, which a video asks for: « shown on the card »), the line
 * « VOIX : » of the words of Moodix AI, their first sentence; else the sentence of the application. `spoken`:
 * false for that last one, headed « Proposition » (the application speaks, not Moodix AI).
 */
export function summaryOf({ said = '', request = {}, purpose = '' } = {}) {
  const args = argumentsOf(request),
    own = ['resume', 'intention'].map(key => (typeof args[key] === 'string' ? plainWords(args[key]) : '')),
    words = own.find(Boolean) || voiceLine(said) || firstSentence(said);
  if (words) return { words: typeset(words), spoken: true };
  return { words: typeset(proposalSentence(request, { purpose })), spoken: false };
}

/**
 * (0.6.553, the mock-up of 1/12, f1) The summary of a film of the Chat over the field of the Bobine: the words of
 * Moodix AI in the Chat for its call (`said`: its line « VOIX : », its first sentence), else the first sentence of what
 * the Bobine's Moodix AI said as it laid it (`say`), else the number of its plans.
 */
export function filmSummary({ said = '', call = null, say = '', count = 0 } = {}) {
  const { words, spoken } = summaryOf({ said, request: { call } });
  if (spoken) return words;
  const own = firstSentence(say);
  return typeset(own || `Un film en ${count} plan${count > 1 ? 's' : ''}.`);
}

/**
 * The line at the top of the screen for a proposal (0.6.540, the mock-up of 1/12): « ‹ Chat », which goes back to
 * the conversation, then who says it and its summary, on two lines at most beside Image · Vidéo · Son, where the
 * step under way is said during a creation by hand. Two lines keep the head of the screen at its height: the
 * screen does not move when a proposal comes or goes. Cut, its words are whole in its bubble; nothing unfolds,
 * nothing fades.
 *
 * Made once for a proposal and moved from one drawing of the Studio to the next. `said`: the words of Moodix AI for
 * it, '' when it wrote none; `onBack`: « ‹ Chat » pressed.
 */
export function explanation({ node, icon, said = '', request = {}, purpose = '', onBack = () => {} }) {
  const { words, spoken } = summaryOf({ said, request, purpose }),
    box = node('div', 'studio-explain' + (spoken ? '' : ' is-sentence')),
    back = node('button', 'studio-explain-back'),
    line = node('p', 'studio-explain-text');
  line.id = 'studio-explain-text';
  back.type = 'button';
  back.dataset.tip = 'Revenir à la conversation';
  back.setAttribute('aria-label', 'Revenir à la conversation');
  if (icon) back.append(icon('chevron'));
  back.append(node('span', 'studio-explain-back-word', 'Chat'));
  back.onclick = () => onBack();
  // Who says it: Moodix AI for its own words; « Proposition » for the sentence of the application, as
  // the card of the Chat heads it (« PROPOSITION · VIDÉO · LTX 2.5 »).
  // (A space between them: read aloud, « Moodix AI » is not one word with the first of its words.)
  const who = node('span', 'studio-explain-who', spoken ? 'Moodix AI' : 'Proposition');
  line.append(who, ' ', node('span', 'studio-explain-said', words));
  box.append(back, line);
  let watch = null;
  /** Whether its words go past its two lines: only then are they whole in its bubble. */
  function measure() {
    const cut = line.scrollHeight > line.clientHeight + 1;
    box.classList?.toggle?.('is-cut', cut);
    if (cut) line.dataset.tip = words;
    else delete line.dataset.tip;
  }
  // Measured again when its width changes (the window).
  if (typeof ResizeObserver === 'function') {
    watch = new ResizeObserver(() => measure());
    watch.observe(line);
  }
  return { element: box, measure, words, dispose: () => watch?.disconnect() };
}

/**
 * The prompt of a proposal folded to its first lines while Moodix AI sets it and while it waits
 * (0.6.95): what it understood, at the top of the screen, is read first, and the images and the
 * settings under the prompt stay in sight. Cut, it fades at its foot under a round arrow, as the prompt
 * of a take opened (0.6.59); the arrow, or a click in it to write, shows it whole. `state`: { open,
 * cut } of the proposal, kept from one drawing to the next (the box is drawn again at each step of the
 * pointer, its arrow too: drawn as it was last measured, it does not blink). `onToggle`: the arrow
 * pressed; the Studio is drawn again with the state changed. Returns what measures it once on the page.
 */
export function foldPrompt({ node, icon, field, box, state, onToggle = () => {} }) {
  const more = node('button', 'studio-prompt-more');
  more.type = 'button';
  if (icon) more.append(icon('chevron'));
  const paint = () => {
    field.classList?.toggle?.('is-folded', !state.open);
    field.classList?.toggle?.('is-cut', !state.open && state.cut);
    more.hidden = !(state.open || state.cut);
    const text = state.open ? 'Replier le prompt' : 'Voir tout le prompt';
    more.title = text;
    more.setAttribute('aria-label', text);
    more.setAttribute('aria-expanded', String(state.open));
  };
  const measure = () => {
    if (!state.open) state.cut = box.scrollHeight > box.clientHeight + 1;
    paint();
  };
  more.onclick = () => {
    state.open = !state.open;
    onToggle();
  };
  // A click in it to write (or the focus brought there): shown whole at once, where it is: drawn
  // again, the box would lose the focus and the place of the caret.
  box.onfocus = () => {
    if (state.open) return;
    state.open = true;
    paint();
  };
  field.append(more);
  paint();
  return measure;
}

/**
 * (0.6.551) « vas-y », and only that, to a proposal that waits for « Générer » (typed, or said in the conversation
 * vocale, which sends it as typed): its « Générer » (app.js, sendMessage). Any other words answer it as a message.
 */
// (0.6.560, his trial of 1/12 in the conversation vocale) « vas-y génère pour voir », « ouais vas-y vas-y génère »,
// « vas-y génère, génère » were taken for messages: the proposal was declined, Moodix AI wrote it all again and it
// waited again. Words of going (one at least) among words of accord and small words, and nothing else.
const GOES = ['vas y', 'allez y', 'go', 'lance', 'lance la', 'lance le', 'lance ça', "c'est parti", 'génère', 'genere'],
  GOES_MORE = ['génère la', 'génère le', 'génère ça', 'générer', 'tu peux y aller', 'on y va', 'envoie'],
  AROUND = ['oui', 'ouais', 'ok', 'okay', "d'accord", 'parfait', 'super', 'bon', 'allez', 'alors', 'maintenant'],
  AROUND_MORE = ['stp', "s'il te plaît", "s'il vous plaît", 'pour voir', 'tu peux', 'la vidéo', "l'image", 'le film'],
  SMALL = ['le son', 'la génération', 'donc', 'bah', 'ben', 'hein', 'merci', 'voilà', "c'est bon"];
const phrases = list => list.map(item => item.split(' ')).sort((a, b) => b.length - a.length),
  GO_PHRASES = phrases([...GOES, ...GOES_MORE]),
  OTHER_PHRASES = phrases([...AROUND, ...AROUND_MORE, ...SMALL]);
export function saysGo(text) {
  const words = String(text ?? '')
    .toLowerCase()
    .replace(/’/g, "'")
    .replace(/[-.,;:!?…«»"]+/g, ' ')
    .split(/\s+/)
    .filter(Boolean);
  if (!words.length || words.length > 14) return false;
  const at = (list, from) => list.find(phrase => phrase.every((word, index) => words[from + index] === word));
  let goes = false;
  for (let index = 0; index < words.length; ) {
    const go = at(GO_PHRASES, index),
      found = go ?? at(OTHER_PHRASES, index);
    if (!found) return false;
    goes ||= Boolean(go);
    index += found.length;
  }
  return goes;
}
/**
 * (0.6.558, relecture A3) An accord alone: « Oui. », « OK. », « D’accord. », « Ouais. », « Parfait. ». To a proposal
 * that waits without a question, it is a « vas-y » (the voice says « La vidéo attend votre accord. »: answered so, it
 * was declined); to a question, it is the answer (app.js, sendMessage).
 */
const YES =
  /^(?:oui|ouais|ok|okay|d[’']accord|parfait|bien sûr)(?:[\s,]+(?:oui|ok|d[’']accord|merci|parfait))*[\s.!…]*$/iu;
export const saysYes = text => YES.test(String(text ?? '').trim());
