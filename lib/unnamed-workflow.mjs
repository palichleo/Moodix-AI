/**
 * (0.6.512) The model of a video of the Chat is the application's choice (LTX 2.5, his decision of 27/11; another one
 * in the list of its card) unless the user names one. The local chat model names one all the same: asked for « une
 * vidéo de 8 secondes d’un renard », it passed the workflow of MiniMax H3 Omni in its call, and the card proposed that
 * model (his real trial of 28/11), though its tool says « when the user names it ». The instruction is not followed:
 * the application looks itself. A workflow passed for a video that the user's own messages do not name is left out
 * of the call, which is then routed as if none had been passed.
 */
const VERBS = new Set(['create_video', 'extend_video']);
/** Letters and digits alone, without accents nor case: « MiniMax H3 » and « minimax-h3 » are the same. */
const plain = text =>
  String(text ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '');
/** The words of a message of the user, without its pictures. */
function wordsOf(content) {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content
    .filter(part => part?.type === 'text' && typeof part.text === 'string')
    .map(part => part.text)
    .join('\n');
}
/**
 * Whether what the user wrote in this conversation names the model `names` (its family, its workflow: « MiniMax H3 »,
 * « MiniMax H3 Omni »): one of them whole, however it is spaced (« minimax h3 », « LTX-2.5 »), or its first word when
 * it is a name of its own (« minimax », five letters at least; « wan » or « ltx » as a word of their own).
 */
export function namesModel(messages, names) {
  const said = (Array.isArray(messages) ? messages : [])
      .filter(message => message?.role === 'user' && !message.internal)
      .map(message => wordsOf(message.content))
      .join('\n'),
    joined = plain(said),
    lower = said.toLowerCase();
  for (const name of names.filter(Boolean)) {
    if (plain(name).length >= 3 && joined.includes(plain(name))) return true;
    const first = plain(String(name).trim().split(/\s+/)[0]);
    if (first.length >= 5 && joined.includes(first)) return true;
    if (first.length >= 3 && new RegExp(`(^|[^a-z0-9])${first}([^a-z0-9]|$)`).test(lower)) return true;
  }
  return false;
}
/**
 * The arguments of a call (their text) without the workflow of a video the user did not name. `models`: the models
 * that make videos, as the catalog lists them (`videoModels`: `[{ name, create_video: { id, name }, extend_video }]`).
 * Anything else comes back as it is: another verb, no workflow passed, one the list does not know (the router says
 * so), arguments that cannot be read.
 */
export function withoutUnnamedWorkflow(text, verb, messages, models) {
  if (!VERBS.has(verb)) return text;
  let args;
  try {
    args = JSON.parse(text);
  } catch {
    return text;
  }
  if (!args || typeof args !== 'object' || typeof args.workflow !== 'string') return text;
  const model = (models ?? []).find(item =>
    [item.create_video, item.extend_video].some(
      entry => entry && (entry.id === args.workflow || entry.name === args.workflow),
    ),
  );
  if (!model) return text;
  if (namesModel(messages, [model.name, model.create_video?.name, model.extend_video?.name])) return text;
  const { workflow: _workflow, ...rest } = args;
  return JSON.stringify(rest);
}
