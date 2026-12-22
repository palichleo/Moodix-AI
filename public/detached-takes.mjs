import { INTERRUPTED, interrupted, seriesContent } from './image-series.mjs';
import { takeContent } from './take-content.mjs';
import { STUDIO_LINE, closedCalls, isCreation } from './transcript.mjs';
import { layoutSaid } from './layout-boxes.mjs';

const studioLine = message =>
  message?.role === 'user' && message.internal === true && typeof message.content === 'string' && STUDIO_LINE.test(message.content);

/** How many takes a call asks for: the images of its `series` and its first one; one otherwise. */
export function askedOf(call) {
  try {
    const args = JSON.parse(call?.function?.arguments ?? '');
    return call.function.name === 'create_image' && Array.isArray(args?.series) && args.series.length
      ? args.series.length + 1
      : 1;
  } catch {
    return 1;
  }
}

/**
 * The creations of a conversation whose result does not say what they made: a call left without one
 * (closedCalls gives it « unanswered »), or a series kept between two of its images. Each:
 * { index, result, call, asked, made, studio } — where the call is, where its result is (-1: none),
 * how many takes it asks, the takes its result already names, whether the Studio made it.
 */
export function openCalls(messages = []) {
  const open = [];
  for (const [index, message] of messages.entries()) {
    if (message?.role !== 'assistant' || !Array.isArray(message.tool_calls)) continue;
    const call = message.tool_calls.find(isCreation);
    if (typeof call?.id !== 'string' || !call.id) continue;
    let result = -1;
    for (let next = index + 1; messages[next]?.role === 'tool'; next++) if (messages[next].tool_call_id === call.id) result = next;
    let data = null;
    try {
      if (result >= 0) data = JSON.parse(messages[result].content);
    } catch {}
    const asked = askedOf(call),
      unanswered = result < 0 || (data?.status === 'cancelled' && data.unanswered === true),
      between = asked > 1 && Array.isArray(data?.images) && INTERRUPTED.test(String(data.message ?? ''));
    if (!unanswered && !between) continue;
    open.push({
      index,
      result,
      call,
      asked,
      made: between ? data.images.map(image => image?.run_id).filter(id => typeof id === 'string') : [],
      studio: studioLine(messages[index - 1]),
    });
  }
  return open;
}

/** The takes of a call among those of its conversation (`runs`, as /api/gallery lists them), the oldest first. */
export const takesOf = (runs, callId) =>
  (runs ?? [])
    .filter(run => run?.callId === callId)
    .sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)));

/**
 * The result of an open call once its takes are known (`records`, the oldest first), as its
 * turn would have given it: nothing was shown to the model, which did not see them.
 */
export function recoveredContent(open, records) {
  if (open.asked > 1)
    return seriesContent(
      records.map(record => takeContent(record, { request: { call: open.call } })),
      open.asked,
      records.length < open.asked ? { stopped: interrupted(records.length, open.asked) } : {},
    );
  return takeContent(records.at(-1), { request: { call: open.call }, studio: open.studio });
}

/** Where the call `callId` is in `messages`, and its result (-1: none). */
function placeOf(messages, callId) {
  const at = messages.findIndex(message => message?.role === 'assistant' && message.tool_calls?.some(call => call?.id === callId));
  let result = -1;
  if (at >= 0) for (let next = at + 1; messages[next]?.role === 'tool'; next++) if (messages[next].tool_call_id === callId) result = next;
  return { at, result };
}

/** `messages` with `content` as the result of the call `callId` (null when the call is not there). */
export function withResult(messages, callId, content) {
  const list = [...messages],
    { at, result } = placeOf(list, callId);
  if (at < 0) return null;
  const answer = { role: 'tool', tool_call_id: callId, content };
  if (result >= 0) list[result] = answer;
  else list.splice(at + 1, 0, answer);
  return list;
}


/**
 * The takes a conversation no longer shows (0.6.99). An exchange taken back (« Régénérer »,
 * « Modifier ») took its call and the result that named its takes; a tab left on an older copy wrote
 * it over. The takes stay in the conversation's gallery and in `output`, but nothing of the thread
 * names them: ten images of a series « disappeared » from a conversation after a restart (18/11).
 */

// What a call of the model may be called by, as the history keeps it (lib/native-messages.mjs).
const CALL_ID = /^[-A-Za-z0-9_]{1,128}$/;
// The longest prompt of a series (lib/tasks.json): what a call put back says of each image.
const PROMPT_MAX = 3000;

/** Every identifier of a take a result names: its own, those of a series, a character made for it. */
function namedTakes(messages) {
  const named = new Set();
  for (const message of messages ?? []) {
    if (message?.role !== 'tool' || typeof message.content !== 'string') continue;
    let result = null;
    try {
      result = JSON.parse(message.content);
    } catch {
      continue;
    }
    if (typeof result?.run_id === 'string') named.add(result.run_id);
    for (const image of Array.isArray(result?.images) ? result.images : []) if (typeof image?.run_id === 'string') named.add(image.run_id);
    if (typeof result?.character_image?.output === 'string') named.add(result.character_image.output);
  }
  return named;
}

/**
 * The takes of `runs` (the conversation's gallery, as /api/gallery lists it) that no message of
 * `messages` names, by the call they were made for: [{ callId, call, records, detached }], `call` the
 * call when it is still in the conversation (its result names fewer takes than it made), `records`
 * every take of that call the oldest first, `detached` how many of them nothing names. Left out:
 * takes without the identifier of their call (made before 0.6.82); those of tools/action (« action… »:
 * made by hand in the Studio, which writes its own line, or images of a character let go on purpose);
 * those of a call still open, which the Chat shows by itself (chat/creations/relire.mjs).
 */
export function detachedTakes(messages = [], runs = []) {
  const named = namedTakes(messages),
    open = new Set(openCalls(closedCalls(messages ?? [])).map(item => item.call.id)),
    calls = new Map();
  for (const message of messages ?? [])
    for (const call of Array.isArray(message?.tool_calls) ? message.tool_calls : []) if (typeof call?.id === 'string') calls.set(call.id, call);
  const counts = new Map();
  for (const run of runs ?? []) {
    const callId = run?.callId;
    if (typeof run?.id !== 'string' || typeof callId !== 'string' || !CALL_ID.test(callId) || callId.startsWith('action')) continue;
    if (open.has(callId) || named.has(run.id)) continue;
    counts.set(callId, (counts.get(callId) ?? 0) + 1);
  }
  return [...counts].map(([callId, detached]) => ({ callId, call: calls.get(callId) ?? null, records: takesOf(runs, callId), detached }));
}

/**
 * `messages` with the takes of `group` back in them: the result of its call written again with all
 * its takes when the call is still there; else its call and its result after the last message, as
 * the call was made (a series: its first prompt, then the others).
 */
export function reattached(messages, group) {
  const records = group.records;
  if (group.call) {
    const asked = Math.max(askedOf(group.call), records.length);
    return withResult(messages, group.callId, recoveredContent({ asked, call: group.call, studio: false }, records)) ?? messages;
  }
  // (0.6.555) An object in 3D by its own verb (create_object), never as an image.
  const media = records[0]?.mediaType || 'image',
    name = { video: 'create_video', audio: 'create_audio', object: 'create_object' }[media] ?? 'create_image',
    // (0.6.477, N11) A take made with boxes by its caption and how many boxes, never their JSON.
    prompts = records.map(record => String(layoutSaid(record.prompt) ?? '').slice(0, PROMPT_MAX)),
    call = {
      id: group.callId,
      type: 'function',
      function: { name, arguments: JSON.stringify({ prompt: prompts[0], ...(prompts.length > 1 ? { series: prompts.slice(1) } : {}) }) },
    };
  return [
    ...messages,
    { role: 'assistant', content: '', tool_calls: [call] },
    { role: 'tool', tool_call_id: call.id, content: recoveredContent({ asked: records.length, call, studio: false }, records) },
  ];
}

/** « 10 prises », « 1 prise ». */
export const takesWord = count => `${count} prise${count > 1 ? 's' : ''}`;

/**
 * The takes the results of `messages` name, by kind: what « Régénérer », « Modifier » or « Réessayer »
 * would take out of the conversation with them.
 */
export function takesIn(messages) {
  const kinds = new Map();
  for (const message of messages ?? []) {
    if (message?.role !== 'tool' || typeof message.content !== 'string') continue;
    let result = null;
    try {
      result = JSON.parse(message.content);
    } catch {
      continue;
    }
    const media = result?.media_type === 'video' ? 'video' : result?.media_type === 'audio' ? 'audio' : 'image';
    // (0.6.528) An object in 3D is counted as what it is.
    const kind = result?.media_type === 'object' ? 'object' : media;
    if (typeof result?.run_id === 'string') kinds.set(result.run_id, kind);
    for (const image of Array.isArray(result?.images) ? result.images : []) if (typeof image?.run_id === 'string') kinds.set(image.run_id, 'image');
    if (typeof result?.character_image?.output === 'string') kinds.set(result.character_image.output, 'image');
  }
  return [...kinds.values()];
}

/**
 * The question asked before an exchange holding takes leaves the conversation, in its words: « Cette
 * réponse a 10 images : elles quitteront la conversation et resteront dans la Pellicule. Continuer ? »;
 * '' when it holds none.
 */
export function leavingQuestion(messages) {
  const kinds = takesIn(messages);
  if (!kinds.length) return '';
  const count = kinds.length,
    one = count === 1,
    same = kinds.every(kind => kind === kinds[0]) ? kinds[0] : null,
    // « un son » is the only masculine one: « il quittera », « ils resteront ».
    masculine = same === 'audio',
    noun = same === 'video' ? 'vidéo' : same === 'audio' ? 'son' : same === 'image' ? 'image' : 'prise',
    pronoun = masculine || same === 'object' ? (one ? 'il' : 'ils') : one ? 'elle' : 'elles',
    // (0.6.528) « un objet 3D », « 2 objets 3D »: masculine too.
    named = same === 'object' ? (one ? 'objet 3D' : 'objets 3D') : `${noun}${one ? '' : 's'}`;
  return (
    `Cette réponse a ${count} ${named} : ${pronoun} ${one ? 'quittera' : 'quitteront'} la conversation ` +
    `et ${one ? 'restera' : 'resteront'} dans les Archives. Continuer ?`
  );
}
