/**
 * What a conversation read back from the history shows of the model's tool calls. The results
 * kept in the history are written for the model (« Ne réessaie pas sans nouvelle demande ») :
 * the user is told in a few words what happened instead.
 */
import { layoutCaption, layoutTitle } from './layout-boxes.mjs';

// The same mark as while a reply arrives: only what is unmistakably a call written as text.
const CALL_AS_TEXT = /<tool_call>\s*(?:<function=|\{)|(?:^|\n)<function=\w+>/;
// (0.6.596) The same for the page while a reply arrives (public/app.js); without tools on offer, any of the tags.
export const CALL_WRITTEN = CALL_AS_TEXT;
export const ANY_CALL_WRITTEN = /<tool_call>|<function=/;
const MADE = {
  create_image: 'Image',
  create_video: 'Vidéo',
  extend_video: 'Suite de la vidéo',
  replace_character: 'Personnage remplacé',
  create_audio: 'Son',
  upscale: 'Agrandissement',
  interpolate: 'Interpolation',
  // (0.6.510) A film handed over to the Bobine (lib/film-tool.mjs).
  make_film: 'Film',
  // (0.6.555) An object in 3D made in the Studio: its take is named « Objet 3D · Prise 3 » (no prompt).
  create_object: 'Objet 3D',
};
// (0.6.506) What a call makes, in the words of the page: also how a take asked without a prompt is named
// (« Agrandissement · #ref1 », lib/tool-runtime.mjs), where the name of its function was written before.
export const madeName = name => MADE[name] ?? String(name ?? '');
const LOOKED = {
  local_read_output: 'A regardé une création précédente.',
  local_read_resource: 'A regardé une ressource de la bibliothèque.',
};
/** « prise 2 », « prises 2, 3 et 5 ». */
const takesSaid = takes =>
  `prise${takes.length > 1 ? 's' : ''} ` +
  (takes.length > 1 ? takes.slice(0, -1).join(', ') + ' et ' + takes.at(-1) : takes[0]);
// (0.6.943) What Moodix AI asked about takes in a block « Compris » (lib/remarks-tool.mjs), from its answer: no
// creation was asked, and none is said interrupted. (0.6.944) And the mark it set on takes (lib/marked-takes.mjs).
const ABOUT_TAKES = {
  confirm_remarks: ({ status, items }) => {
    const said = status === 'validated' && Array.isArray(items) ? items : [],
      takes = said.map(item => item?.take).filter(Number.isInteger);
    return takes.length ? `Remarques validées : ${takesSaid(takes)}.` : 'Remarques laissées sans suite.';
  },
  ask_between: ({ take }) => (Number.isInteger(take) ? `Prise ${take} choisie.` : 'Question laissée sans réponse.'),
  mark_takes: ({ takes = [], mark, removed }) => {
    if (!takes.length) return 'Avis laissé comme il était.';
    const said = takesSaid(takes),
      s = takes.length > 1 ? 's' : '';
    if (mark === 'favorite') return `P${said.slice(1)} ${removed ? `retirée${s} des` : `ajoutée${s} aux`} favoris.`;
    const from = s ? 'des' : 'de la',
      on = s ? 'sur les' : 'sur la';
    return `« ${mark === 'like' ? 'J’aime' : 'Je n’aime pas'} » ${removed ? `retiré ${from}` : `posé ${on}`} ${said}.`;
  },
};
/** Whether `call` was about takes, not a creation: its line goes under the words written with it. */
/**
 * A creation that failed with nothing made, read back in its conversation: what failed (its card says it, « Relancer »
 * under it). Null for anything else: stopped by the user, declined, sent back to the model before anything ran, made.
 */
export function creationFailed(call, result) {
  const name = call?.function?.name ?? '';
  if (name === 'make_film' || !(name in MADE || /^(?:comfy_)?generate_(?:image|video)$|^refilm_video$/.test(name))) return null;
  let data = null;
  try {
    if (result?.role === 'tool' && result.tool_call_id === call.id) data = JSON.parse(result.content);
  } catch {}
  if (data?.status !== 'error' || data.run_id || String(data.note ?? '').startsWith(REFUSED)) return null;
  // (Before 22/12, the page wrote a stopped « Upscale » so.)
  if (data.message === 'Génération arrêtée.') return null;
  return String(data.message || 'La génération a échoué.');
}
/** What a call makes, for its card (`mediaType`): nothing for an image, as in a proposal. */
export function mediaOfCall(call) {
  const name = call?.function?.name ?? '';
  if (/audio/.test(name)) return 'audio';
  if (/object/.test(name)) return 'object';
  return /video|replace_character|interpolate/.test(name) ? 'video' : undefined;
}
export const aboutTakes = call => Object.hasOwn(ABOUT_TAKES, call?.function?.name ?? '');

/**
 * What a creation that failed tells the model while its message is answered: no tool is left for
 * that message, the model says what failed…
 */
export const FAILED_NOTE =
  'La génération a échoué et rien n’a été produit. Aucun outil n’est disponible pour la suite de ce message : explique l’échec à l’utilisateur en une ou deux phrases, sans écrire d’appel d’outil. Il relancera s’il le souhaite.';
/**
 * … and what is left of it once the user has written again. Kept as it was, « no tool, no call » was
 * read at each later message, when the tools are back: asked anything, the model answered « je
 * relance » and called nothing (16/11), and a creation made in the Studio never had the message that
 * consigne was for (the chat model stays unloaded after it).
 */
export const FAILED_SETTLED =
  'La génération a échoué et rien n’a été produit. Si l’utilisateur demande de recommencer, refais le même appel d’outil.';
const inJSON = text => JSON.stringify(text).slice(1, -1);
/**
 * What is left of the message that showed the model the copies of a take (« analyser les images ») once
 * the user has written again (0.6.342): its copies are for its turn (app.js, archiveMessages; the disk
 * never keeps them), and « Voici les copies réduites… » was read at every later message with none there.
 */
export const COPIES_SETTLED =
  'Les copies réduites de cette génération ont été regardées pour son analyse ; ' +
  'elles ne font plus partie de ce contexte.';
const COPIES = 'Voici les copies réduites de';
/**
 * (0.6.943) What the model is told with the copies of what it made in its turn (`records`), when the user has it look
 * at each image or video: what to say, and that a correction is the user's to ask (app.js: no tool is left to it then).
 */
export function lookNote(records) {
  const takes = records.flatMap(record => record.outputs ?? []).map(output => output?.take).filter(Number.isInteger),
    video = records.some(record => record.mediaType === 'video');
  return (
    `${COPIES} ce que tu viens de créer${takes.length ? ` (PRISE ${takes.join(', PRISE ')})` : ''}. ` +
    (video
      ? 'Une vidéo est une planche d’images numérotées, avec leur temps : ni son mouvement ni son son ne s’y voient. '
      : '') +
    'Dis à l’utilisateur, dans sa langue et en deux ou trois phrases, ce que tu y vois et ce qui s’écarte de sa ' +
    'demande. Tu ne peux rien créer dans cette réponse : une correction utile, propose-la, il décidera.'
  );
}
/**
 * (0.6.943) The result of a creation (`content`) once the model was shown its copy: what its note says of one it has
 * not seen (write nothing of it, end without a word) goes, how to change it later stays (generation-runtime.mjs,
 * takeContent).
 */
const UNSEEN = / Tu ne l’as pas vue : .*?(?= Pour la changer ensuite|$)/s;
export function shownResult(content) {
  const result = JSON.parse(content);
  if (typeof result.note === 'string') result.note = result.note.replace(UNSEEN, '');
  return JSON.stringify(result);
}
// What a message says when it is words alone: one that still holds its copies says what is true, and stays.
const wordsOf = content =>
  typeof content === 'string'
    ? content
    : Array.isArray(content) && content.every(part => part?.type === 'text')
      ? content.map(part => part.text).join('')
      : '';
/** The messages as the model reads them: the consigne of a failure before the user's last message, settled. */
export function settledNotes(messages) {
  const last = messages.findLastIndex(message => message?.role === 'user' && !message.internal),
    now = inJSON(FAILED_NOTE);
  return messages.map((message, index) =>
    index < last && message?.role === 'tool' && typeof message.content === 'string' && message.content.includes(now)
      ? { ...message, content: message.content.replace(now, inJSON(FAILED_SETTLED)) }
      : index < last && message?.role === 'user' && message.internal && wordsOf(message.content).includes(COPIES)
        ? { ...message, content: COPIES_SETTLED }
        : message,
  );
}

// How the result of a call sent back before anything ran begins its note (app.js, `invalid`).
const REFUSED = 'Appel refusé avant toute génération.';
/**
 * (0.6.460) What the user reads under a call the application sent back to the model before anything ran (app.js,
 * `invalid`; callNote, read back): that Moodix AI went over its request again, and for the images they named and
 * it left out, which ones. What the model is told is for the model, its arguments and an order: « Appel d’outil
 * refusé : L’utilisateur cite #ref9 ({"ref": 9}), … Refais l’appel… » was read by the user, word for word.
 * « A revu », not « a refait »: sent back a second time, the model answers without a tool (app.js).
 */
export function refusedLine(message) {
  // The images left out (lib/cited-resources.mjs, citedMessage; « transmise » before 0.6.460): their labels.
  const cited = /^L’utilisateur cite (.+?) : ce qu’il cite n’est pas transmise? à l’outil/.exec(String(message ?? '')),
    labels = cited?.[1].match(/#ref\d+/g) ?? [];
  if (!labels.length) return 'Moodix AI a revu sa demande.';
  const list = labels.length > 1 ? labels.slice(0, -1).join(', ') + ' et ' + labels.at(-1) : labels[0];
  return `Moodix AI a revu sa demande : ${list} n’y ${labels.length > 1 ? 'étaient' : 'était'} pas.`;
}

/** What a call left without its result is given in its place: nothing was made of it. */
export const UNANSWERED =
  'Cette demande n’a pas abouti : rien n’a été produit. Si l’utilisateur la redemande, refais le même appel d’outil.';
/**
 * The messages with every call followed by its result. A call left without one (the page closed
 * while its card waited for an answer, a creation stopped before its result was written) made the
 * conversation refused at every message (« Résultat d’outil manquant. »), with no way out but
 * taking the last message back: it is given the result of a demand that came to nothing.
 */
export function closedCalls(messages) {
  const closed = [];
  for (const [index, message] of messages.entries()) {
    closed.push(message);
    if (message?.role !== 'assistant' || !Array.isArray(message.tool_calls) || !message.tool_calls.length) continue;
    // Its results follow it at once, one for each call.
    const answered = new Set();
    for (let next = index + 1; messages[next]?.role === 'tool'; next++) answered.add(messages[next].tool_call_id);
    for (const call of message.tool_calls)
      if (!answered.has(call?.id))
        closed.push({
          role: 'tool',
          tool_call_id: call?.id,
          content: JSON.stringify({ status: 'cancelled', unanswered: true, message: UNANSWERED }),
        });
  }
  return closed;
}

/** A saved reply without the tool call the model wrote as text instead of making it. */
export function spokenText(content) {
  if (typeof content !== 'string') return '';
  const cut = callAt(content);
  return (cut < 0 ? content : content.slice(0, cut)).trimEnd();
}

/**
 * (0.6.596) Where a call written as text begins (-1: none), out of the code of the reply: a call shown as an example
 * in a block of code (``` or ~~~) or between backticks is none. Cut there, the example went, and the whole rest of
 * the reply with it, on the screen and in the history. `open`: while the reply still arrives, backticks not closed
 * yet are code (their end is to come); once it is written, they are read as Markdown reads them, as text.
 */
export function callAt(text, pattern = CALL_AS_TEXT, { open = false } = {}) {
  const code = codeRanges(text, open),
    search = new RegExp(pattern.source, pattern.flags.includes('g') ? pattern.flags : pattern.flags + 'g');
  for (const match of text.matchAll(search)) {
    // (`(?:^|\n)` takes the line break before it: the call itself begins after it.)
    const at = match.index + (match[0].startsWith('\n') ? 1 : 0);
    if (!code.some(([from, to]) => at >= from && at < to)) return match.index;
  }
  return -1;
}

/** The places of `text` that are code: its fenced blocks, then what is between backticks out of them. */
function codeRanges(text, open) {
  const ranges = [],
    plain = [];
  let offset = 0,
    fence = null,
    start = 0,
    plainStart = 0;
  for (const line of text.split('\n')) {
    const end = offset + line.length + 1,
      mark = /^ {0,3}(`{3,}|~{3,})/.exec(line);
    if (fence) {
      // Closed by a line of the same mark, as long or longer, and nothing else.
      if (mark && mark[1][0] === fence[0] && mark[1].length >= fence.length && !line.slice(mark[0].length).trim()) {
        ranges.push([start, end]);
        fence = null;
        plainStart = end;
      }
    } else if (mark && !(mark[1][0] === '`' && line.slice(mark[0].length).includes('`'))) {
      fence = mark[1];
      start = offset;
      plain.push([plainStart, offset]);
    }
    offset = end;
  }
  // A block never closed goes to the end, as Markdown shows it.
  if (fence) ranges.push([start, text.length + 1]);
  else plain.push([plainStart, text.length]);
  for (const [from, to] of plain) {
    const runs = [...text.slice(from, to).matchAll(/`+/g)];
    for (let index = 0; index < runs.length; index++) {
      const length = runs[index][0].length,
        close = runs.findIndex((run, other) => other > index && run[0].length === length);
      if (close >= 0) {
        ranges.push([from + runs[index].index, from + runs[close].index + length]);
        index = close;
      } else if (open) {
        ranges.push([from + runs[index].index, to + 1]);
        break;
      }
    }
  }
  return ranges;
}

/** (20/12) Les outils de l'agent (moodix-outils) : leur résultat est un texte pour le modèle, leurs étapes le disent. */
export const AGENT_TOOLS = Object.freeze(['read', 'glob', 'grep', 'edit', 'write', 'shell', 'webfetch', 'websearch', 'task']);
/** (20/12) Le plan de travail du modèle (moodix-outils, `todowrite`) : montré à part, il ne laisse pas de ligne non plus. */
export const PLAN_TOOL = 'todowrite';
/**
 * Un appel qui crée : tout outil qui n'est ni de l'agent, ni un lecteur de la bibliothèque (`local_…`), les noms des
 * versions d'avant compris.
 */
export function isCreation(call) {
  const name = call?.function?.name ?? '';
  return Boolean(name) && !name.startsWith('local_') && !AGENT_TOOLS.includes(name) && name !== PLAN_TOOL;
}

/**
 * One line for a tool call that left nothing to show, from the call and its saved result; empty
 * when the result is shown as a media, or when the model explains itself in its next message.
 */
export function callNote(call, result) {
  const name = call?.function?.name ?? '';
  // Un appel de l'agent ne laisse pas de ligne : ce n'est pas une génération, sa frise dit ce qu'il a fait.
  if (AGENT_TOOLS.includes(name) || name === PLAN_TOOL) return '';
  let data = null;
  try {
    if (result?.role === 'tool' && result.tool_call_id === call.id) data = JSON.parse(result.content);
  } catch {}
  if (name.startsWith('local_')) return data && /loaded$/.test(data.status ?? '') ? (LOOKED[name] ?? '') : '';
  if (aboutTakes(call) && data?.status !== 'error') return ABOUT_TAKES[name](data ?? {});
  const made = MADE[name] ?? 'Génération';
  if (!data) return `${made} : génération interrompue.`;
  if (data.run_id) return '';
  // A series of images: those made are shown under the message.
  if (Array.isArray(data.images) && data.images.some(image => typeof image?.run_id === 'string')) return '';
  // Declined: nothing is left of it (16/11); « Annuler » of a card leaves its own line (app.js).
  if (data.status === 'denied') return '';
  // The image of the character Moodix AI made, seen and declined: nothing was stopped midway.
  if (data.status === 'cancelled' && data.character_image) return 'Remplacement annulé à la vérification du personnage.';
  // Left without a result (closedCalls): nothing was stopped midway, nothing was made.
  if (data.status === 'cancelled' && data.unanswered) return `${made} : demande restée sans suite.`;
  if (data.status === 'cancelled') return `${made} : génération arrêtée avant la fin.`;
  // (0.6.460) Sent back to the model before anything ran (app.js, `invalid`): the line the user read then.
  if (data.status === 'error' && String(data.note ?? '').startsWith(REFUSED)) return refusedLine(data.message);
  if (data.status === 'error')
    return `${made} : génération non aboutie` + (data.message ? ` (${String(data.message).replace(/\.$/, '')}).` : '.');
  // A file lacked (its card « Il manque un fichier » gone with the page, 0.6.339): read back, the bubble was empty.
  if (data.status === 'missing_file')
    return `${made} : il manque un fichier` + (data.workflow ? ` à ${data.workflow}` : '') + ', rien n’a été généré.';
  return '';
}

// What the application writes for the user when a button under a creation is pressed (app.js,
// runOutputAction): « Upscale de la prise 4. » (0.6.612; « Agrandir et affiner la prise 4. » before), « Interpoler
// la sortie 1a2b… pour une vidéo plus fluide. »; « Upscale de la sortie … » before 0.6.0. Not a message to take back
// or send again.
const TAKEN = '(?:la prise \\d+|la sortie [0-9a-f]{8}-)';
const DIRECT_ACTION = new RegExp(
  `^(?:(?:Upscale|Interpolation) de la sortie [0-9a-f]{8}-|` +
    `(?:Agrandir et affiner|Upscale de) ${TAKEN}|Interpoler ${TAKEN})`,
);
// What it writes for the model when the user makes something in the Studio, or (0.6.180) in the Bobine:
// « Studio · Image : un renard », « Bobine · Vidéo : il lève les yeux ».
// (0.6.555) « Studio · Objet 3D : Objet 3D · #ref1 »: without it, the whole line and its note named the conversation.
export const STUDIO_LINE = /^(?:Studio|Bobine) · (?:Image|Vidéo|Son|Objet 3D) : /;
// The words it adds after that line, for the model only: not what the user reads.
export const STUDIO_NOTE = '(Créée dans le Studio : l’utilisateur a réglé et lancé cette génération lui-même.)';
export const BOBINE_NOTE = '(Créée dans la Bobine, le montage : l’utilisateur a écrit et lancé cette prise lui-même.)';
/** Whether `tail` is one of those notes, or its beginning (a title keeps 120 characters). */
const noteBegun = tail => [STUDIO_NOTE, BOBINE_NOTE].some(note => note.startsWith(tail));
/**
 * A title without those words, even cut short (a title keeps 120 characters): « Studio · Image :
 * un renard », not the line and the note joined (the titles saved before 0.5.125).
 */
export function withoutStudioNote(text) {
  const value = String(text ?? '');
  if (!STUDIO_LINE.test(value)) return value;
  const at = value.lastIndexOf('\n\n(');
  return (at >= 0 && noteBegun(value.slice(at + 2)) ? value.slice(0, at) : value).trimEnd();
}
/**
 * What names a conversation from a message: its words; for a creation of the Studio, its prompt
 * alone (0.5.126), without « Studio · Image : » (the pill of the title bar says the mode) and
 * without the words added for the model. Empty when the Studio was given no prompt.
 */
export function conversationTitle(text) {
  // (0.6.712) A message of the small window named by its words: « [Dictée 0:42] » and « [Prise 183] » are marks of the
  // page (conversation-corner.mjs), said « Prise 183 ».
  const value = String(text ?? '')
    .replace(/^\[Dictée \d+:\d\d\]\s*/, '')
    .replace(/\[Prise (\d+)\]/g, 'Prise $1');
  // (0.6.477) A prompt of boxes (MOSS Image) is named by its caption, never by its JSON (public/layout-boxes.mjs).
  if (!STUDIO_LINE.test(value)) return layoutCaption(value);
  const prompt = value.replace(STUDIO_LINE, ''),
    at = prompt.lastIndexOf('\n\n(');
  return layoutTitle((at >= 0 && noteBegun(prompt.slice(at + 2)) ? prompt.slice(0, at) : prompt).trim());
}
const written = message =>
  typeof message.content === 'string'
    ? message.content
    : (message.content ?? [])
        .filter(part => part.type === 'text')
        .map(part => part.text)
        .join('\n');

/**
 * Where the last message the user wrote sits, when it can be taken back to be edited or sent
 * again; -1 when there is none, or when the application wrote it itself.
 */
export function lastExchange(messages) {
  for (let index = messages.length - 1; index >= 0; index--) {
    const message = messages[index];
    // A creation of the Studio came after it: taking the message back would take that away too.
    if (message.role === 'user' && message.internal && STUDIO_LINE.test(written(message))) return -1;
    if (message.role !== 'user' || message.internal) continue;
    return DIRECT_ACTION.test(written(message)) ? -1 : index;
  }
  return -1;
}
