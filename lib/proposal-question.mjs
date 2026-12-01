/**
 * (0.6.552, the mock-up of 1/12, c1 and c2) The question of Moodix AI on a proposal: one sentence (`question`, an
 * argument of the tools of a creation), asked over « Générer » in the Studio. While it is asked, nothing starts,
 * whatever the settings: the answer of the user, typed or said, goes as a message of the conversation, and the model
 * makes its call again (then the start follows the settings). One question per proposal: one asked again right after
 * its answer is let go, and the proposal is set as it is.
 */
// The verbs of a creation that may ask one (lib/tool-catalog.mjs offers it with them).
export const QUESTIONED = new Set([
  'create_image',
  'create_video',
  'extend_video',
  'replace_character',
  'create_audio',
]);
// Longer than this is no question of one sentence: let go.
export const QUESTION_MAX = 240;

function argumentsOf(call) {
  try {
    const args = JSON.parse(String(call?.function?.arguments ?? ''));
    return args && typeof args === 'object' ? args : {};
  } catch {
    return {};
  }
}
/** The question a call asks, as it may be shown: one sentence, trimmed; '' when there is none. */
export function questionIn(call) {
  if (!QUESTIONED.has(call?.function?.name)) return '';
  const asked = argumentsOf(call).question;
  if (typeof asked !== 'string') return '';
  const said = asked.replace(/\s+/g, ' ').trim();
  return said && said.length <= QUESTION_MAX ? said : '';
}
const fromUser = message => message?.role === 'user' && !message.internal;
/**
 * Whether the proposal the user answered last asked a question already: the last call of Moodix before their last
 * message. Its answer is that message; a second question would ask it again.
 */
export function questionAsked(messages) {
  if (!Array.isArray(messages)) return false;
  const last = messages.findLastIndex(fromUser);
  for (let index = last - 1; index >= 0; index--) {
    const message = messages[index];
    if (fromUser(message)) return false;
    if (message?.role === 'assistant' && Array.isArray(message.tool_calls) && message.tool_calls.length)
      return message.tool_calls.some(call => questionIn(call) !== '');
  }
  return false;
}
/** The question to put with this call, or '' (none, or one already asked before the user's answer). */
export const questionFor = (messages, call) => (questionAsked(messages) ? '' : questionIn(call));
