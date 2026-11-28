import { problem } from './engine.mjs';

/**
 * (0.6.510, maquette « du Chat à la Bobine » du 28/11) A film asked in the Chat is handed over to the Bobine: longer
 * than one clip, it is put together there, one shot a take. The chat model calls this tool in place of `create_video`;
 * nothing is generated, nothing touches the graphics card. The page shows the card « Proposition · Film »
 * (public/film-card.mjs), whose button opens a new bobine where Moodix AI lays the shots in takes to create
 * (lib/arrange.mjs). The card proposed one clip of 14 s for « un film de 30 secondes en trois plans » until then
 * (27/11), with a note that named the Bobine and no way to it.
 */
export const FILM_TOOL = 'make_film';
/** The longest request the Bobine takes in its field (public/montage.mjs: its `maxLength`). */
export const FILM_REQUEST = 2000;

const parameters = said => ({
  type: 'object',
  properties: { request: { type: 'string', minLength: 3, maxLength: FILM_REQUEST, description: said } },
  required: ['request'],
  additionalProperties: false,
});
/** « more than 15 seconds in all », when the longest clip of the video models here is known. */
const beyond = longest =>
  Number.isFinite(longest) && longest > 0 ? ` (more than ${Math.round(longest)} seconds in all)` : '';

/**
 * The tool as the chat model is given it: `capable`, the words of a large remote model (lib/model-wording.mjs);
 * `longest`, the longest clip a video model makes here, in seconds (lib/tool-catalog.mjs, `definitions`).
 */
export function filmToolFor({ capable = false, longest = null } = {}) {
  return {
    type: 'function',
    function: {
      name: FILM_TOOL,
      description: capable
        ? 'Hand a film over to the Bobine, the editing page of the application, in place of create_video: when the ' +
          `user asks for a film longer than one clip${beyond(longest)}, in one shot or in several. Nothing is ` +
          'generated: the user gets a card that opens a new bobine, where the shots are laid one take each, for ' +
          'them to read and create. One short clip, even with several shots, stays a create_video.'
        : `A film longer than one clip${beyond(longest)}: call this, never create_video. Nothing is generated. ` +
          'The user gets a card that opens the Bobine, the editing page of the application, where the film is laid ' +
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
