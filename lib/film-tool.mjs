import { problem } from './engine.mjs';

/**
 * (0.6.510, maquette « du Chat à la Bobine » du 28/11) A film asked in the Chat is handed over to the Bobine: longer
 * than one clip, it is put together there, one shot a take. The chat model calls this tool in place of `create_video`;
 * nothing is generated, nothing touches the graphics card. (0.6.553) The page lays it at once in a new bobine,
 * where Moodix AI lays the shots in takes to create (lib/arrange.mjs), and the Chat keeps a receipt
 * (public/film-card.mjs); it was a card « Proposition · Film » before. The card proposed one clip of 14 s for « un
 * film de 30 secondes en trois plans » until then (27/11), with a note that named the Bobine and no way to it.
 */
export const FILM_TOOL = 'make_film';
/** The longest request the Bobine takes in its field (public/montage.mjs: its `maxLength`). */
export const FILM_REQUEST = 2000;
/**
 * (0.6.461) A video asked this many seconds longer than its model makes at once is a film, not a clip: its card says
 * where a film is made (lib/tool-catalog.mjs, route), and the chat hands it over to the Bobine.
 */
export const FILM_BEYOND = 2;

const parameters = said => ({
  type: 'object',
  properties: { request: { type: 'string', minLength: 3, maxLength: FILM_REQUEST, description: said } },
  required: ['request'],
  additionalProperties: false,
});
/**
 * (0.6.943) The clips a new video can be (`clips` of the definitions, lib/tool-catalog.mjs): `name`, the model it goes
 * to when the user names none, `longest`, its longest clip in seconds, `others`, the models the user may name ({ name,
 * longest }). Those of another length (as `said` gives it) by theirs, the longest first: « 14.38 with MiniMax H3 or
 * pi H3, 5.06 with Wan 2.2 ».
 */
function byLength({ longest, others }, said = seconds => seconds) {
  const named = new Map();
  for (const other of [...others].sort((a, b) => b.longest - a.longest))
    if (said(other.longest) !== said(longest))
      named.set(said(other.longest), [...(named.get(said(other.longest)) ?? []), other.name]);
  return [...named].map(([seconds, names]) => ({
    seconds,
    words: `${seconds} with ${names.length > 1 ? names.slice(0, -1).join(', ') + ' or ' + names.at(-1) : names[0]}`,
  }));
}
/** How long one clip is, as a capable model reads it in the length of `create_video`. */
export function clipWords(clips) {
  const named = byLength(clips).map(item => item.words);
  return (
    `One clip is ${clips.longest} seconds at most here` +
    (named.length ? ` with ${clips.name}, the model used when the user names none (${named.join(', ')})` : '') +
    `; up to ${FILM_BEYOND} seconds more are brought back to it. A longer film does not fit in one clip: call ` +
    `${FILM_TOOL} for it, never this tool.`
  );
}
/** « more than 12 seconds in all »: what is a film here, with the models that make longer clips when one is named. */
function beyond(clips) {
  if (!clips) return '';
  const film = seconds => Math.floor(seconds + FILM_BEYOND),
    here = film(clips.longest),
    longer = byLength(clips, film).filter(item => item.seconds > here).map(item => item.words);
  return ` (more than ${here} seconds in all${longer.length ? `; ${longer.join(', ')} when the user names it` : ''})`;
}

/**
 * The tool as the chat model is given it: `capable`, the words of a large remote model (lib/model-wording.mjs);
 * `clips`, how long one clip is here, when it is known (above).
 */
export function filmToolFor({ capable = false, clips = null } = {}) {
  return {
    type: 'function',
    function: {
      name: FILM_TOOL,
      description: capable
        ? 'Hand a film over to the Bobine, the editing page of the application, in place of create_video: when the ' +
          `user asks for a film longer than one clip${beyond(clips)}, in one shot or in several. Nothing is ` +
          'generated: a new bobine opens, where the shots are laid one take each, for the user ' +
          'to read and create. One short clip, even with several shots, stays a create_video.'
        : `A film longer than one clip${beyond(clips)}: call this, never create_video. Nothing is generated. ` +
          'The Bobine opens, the editing page of the application, where the film is laid ' +
          'shot by shot.',
      parameters: parameters(
        capable
          ? 'What the user asks for, whole, in their own words and their own language: the subject, the length, ' +
            'the shots, the look. Not a prompt: the Bobine writes the shots.'
          : 'What the user asks for, whole, in their own words and their own language. Not a prompt.',
      ),
    },
  };
}

/** The words of a message of the user, without its pictures. */
function wordsOf(content) {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content
    .filter(part => part?.type === 'text' && typeof part.text === 'string')
    .map(part => part.text)
    .join('\n');
}
/** What the user wrote last (never a message the application wrote in their name: `internal`). */
export function lastAsked(messages) {
  const list = Array.isArray(messages) ? messages : [],
    said = list.findLast(message => message?.role === 'user' && !message.internal);
  return wordsOf(said?.content).trim();
}

/**
 * The request the page is sent for a film (`local_tool_request`, kind « film »): the call, and what goes in the field
 * of the Bobine. `own`: the model called `create_video` for a clip much longer than one take (the net of 0.6.461); its
 * prompt is the first shot in English, so the words of the user go instead. A call without a request has them too.
 */
export function filmRequest(call, messages, { own = false } = {}) {
  let given = '';
  if (!own)
    try {
      const args = JSON.parse(call?.function?.arguments ?? '{}');
      if (typeof args?.request === 'string') given = args.request.trim();
    } catch {
      given = '';
    }
  const request = (given.length >= 3 ? given : lastAsked(messages)).slice(0, FILM_REQUEST).trim();
  if (request.length < 3) throw problem('request doit dire le film demandé, dans les mots de l’utilisateur.', 400);
  // (0.6.511) `own` said to the page: what the model wrote with its call is about one clip (« Un clip de 45 secondes
  // avec son, pour MiniMax H3 Omni. », his real trial of 28/11), and the page says the film in its place.
  return { kind: 'film', call, request, ...(own ? { own: true } : {}) };
}
