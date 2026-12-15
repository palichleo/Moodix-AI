import { citedIn } from '../public/cited-takes.mjs';

/**
 * (0.6.100) The earlier creations of the conversation the tools of the small local model list one by one: the takes of
 * local_read_output (lib/output-tools.mjs), the drafts that may be made in full, and, of a result whose takes have no
 * number, its run_id in every role (lib/tool-catalog.mjs). Every creation made since the conversation began was listed,
 * 41 000 characters of tools after 40 of them (18/11). Those listed, in the order they had:
 * - the last LISTED creations of each kind (image, video, sound) of the conversation;
 * - those the last exchange writes (from the user's message before the last one): a series just made,
 *   a creation to go on from in the same turn;
 * - those the user's last message names by their number (« la prise 3 », « prises 4 à 6 »,
 *   public/cited-takes.mjs), and the take on the screen of the Studio (`screen`);
 * - what the creations kept were made from (the image a video started on, to make it again).
 * (0.6.946) As a source, any take of the project is passed by its number, without a list. A large model is given no
 * list at all (its tools are the same at every request): this is not asked for it.
 */
export const LISTED = 8;

const UUID = /[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}/g;
const kindOf = item => item?.mediaType || 'image';
const said = message => message?.role === 'user' && !message.internal;

/** The texts of a message where an identifier or a number may be written: its words, its calls. */
function textsOf(message) {
  const texts = [];
  if (typeof message?.content === 'string') texts.push(message.content);
  else if (Array.isArray(message?.content))
    for (const part of message.content) if (part?.type === 'text' && typeof part.text === 'string') texts.push(part.text);
  for (const call of Array.isArray(message?.tool_calls) ? message.tool_calls : [])
    if (typeof call?.function?.arguments === 'string') texts.push(call.function.arguments);
  return texts;
}

/**
 * The take numbers the user's last message names, with the take on the screen of the Studio and (0.6.811) the one
 * looked at before it, no longer on screen (`before`): the page sent both as `screen` until then. (0.6.944) And those
 * the message is told of by what the user thinks of them (`marked`: « mes favoris », lib/marked-takes.mjs).
 */
function namedNumbers(messages, screen, before, marked) {
  const numbers = new Set(marked);
  for (const text of textsOf(messages.findLast(said)))
    for (const item of citedIn(text)) if (item.kind === 'take') numbers.add(item.number);
  for (const seen of [screen, before]) if (Number.isInteger(seen?.take)) numbers.add(seen.take);
  return numbers;
}

/** The identifiers the last exchange writes: from the user's message before the last one to the end. */
function namedIds(messages) {
  const users = messages.flatMap((message, index) => (said(message) ? [index] : []));
  const ids = new Set();
  for (const message of messages.slice(users.length > 1 ? users.at(-2) : 0))
    for (const text of textsOf(message)) for (const [id] of text.matchAll(UUID)) ids.add(id);
  return ids;
}

/**
 * What the tools of the local model list: `runs`, the creations of the conversation, the newest first
 * (as lib/gallery.mjs lists them); `takes`, those of the project ({ take, id, mediaType, … }, in
 * the order of their numbers); `messages`, the conversation as the page sends it; `screen`, the take
 * on the screen of the Studio ({ take, media }, lib/model-wording.mjs, screenOf); `before`, the one
 * looked at before, no longer on screen (the same shape); `marked`, numbers told with the message. The same arrays,
 * those kept only, in their order. `per`: how many creations of each kind.
 * (0.6.944) `read`, when there are some: the takes of other conversations of the project that the message names or is
 * told of, which have a picture: the model may look at them too (lib/output-tools.mjs, outputToolFor).
 */
export function listedSources(
  { runs = [], takes = [], messages = [], screen = null, before = null, marked = [] } = {},
  { per = LISTED } = {},
) {
  const list = Array.isArray(messages) ? messages : [],
    numbers = namedNumbers(list, screen, before, marked),
    ids = namedIds(list),
    kept = new Set(),
    counted = {};
  for (const run of runs) {
    counted[kindOf(run)] = (counted[kindOf(run)] ?? 0) + 1;
    if (
      counted[kindOf(run)] <= per ||
      ids.has(run.id) ||
      (run.outputs ?? []).some(output => numbers.has(output?.take))
    )
      kept.add(run.id);
  }
  // What the creations kept were made from in this conversation.
  const own = new Map(runs.map(run => [run.id, run]));
  for (const id of [...kept])
    for (const reference of own.get(id)?.parameters?.references ?? [])
      if (own.has(reference?.output_id)) kept.add(reference.output_id);
  const read = takes.filter(
    take => numbers.has(take?.take) && !own.has(take.id) && ['image', 'video'].includes(kindOf(take)),
  );
  return {
    runs: runs.filter(run => kept.has(run.id)),
    ...(read.length ? { read } : {}),
  };
}
