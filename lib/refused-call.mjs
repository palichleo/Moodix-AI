/**
 * (0.6.513) A call the engine of the chat could not read again, read here. The llama-server of Ollama refuses an
 * answer whose call is whole and right when the model wrote an optional parameter before a required one (`workflow`
 * before `intention` in a `create_video`: three refusals in six tries of « une vidéo de 8 secondes… avec MiniMax H3 »,
 * his real trial of 28/11; seen on 19/11 too). Its error says where it stopped and gives the rest of what the model
 * wrote, the call itself: « Failed to parse input at pos 397: <tool_call><function=create_video><parameter=prompt>… ».
 * The user read « Le moteur n’a pas su lire la réponse du modèle. Renvoyez votre message. », and sending it again
 * failed as often.
 *
 * The call is read from that text, each parameter given the type its tool declares; the server then goes on as if
 * the engine had read it. Nothing is guessed: a tool that was not offered, a call cut before its end, a parameter the
 * tool does not have or a value that is not of its type give null, and the user is told as before.
 */
const START = /^Failed to parse input at pos \d+: /;

/** The types a parameter may have, as its schema says them (`type`, a list of them, or those of its `anyOf`). */
function typesOf(schema) {
  if (!schema || typeof schema !== 'object') return [];
  const own = Array.isArray(schema.type) ? schema.type : schema.type ? [schema.type] : [];
  return [...own, ...(schema.anyOf ?? schema.oneOf ?? []).flatMap(typesOf)];
}
/** The value of a parameter written as text, in the type its schema asks for; `undefined` when it is none of them. */
function valueOf(text, schema) {
  const types = typesOf(schema),
    said = text.trim();
  if (types.includes('null') && said === 'null') return null;
  if (types.includes('boolean') && (said === 'true' || said === 'false')) return said === 'true';
  if ((types.includes('number') || types.includes('integer')) && /^-?\d+(\.\d+)?$/.test(said)) {
    const number = Number(said);
    if (types.includes('number') || Number.isInteger(number)) return number;
  }
  if (types.includes('object') || types.includes('array'))
    try {
      const read = JSON.parse(said);
      if (read && typeof read === 'object' && Array.isArray(read) === !types.includes('object')) return read;
      if (read && typeof read === 'object' && types.includes('object') && types.includes('array')) return read;
    } catch {
      // (Not JSON: a string, if the parameter may be one.)
    }
  // A string as the model wrote it between its tags: the line breaks around it are the template's, not its own.
  if (types.includes('string') || !types.length) return text.replace(/^\r?\n/, '').replace(/\r?\n$/, '');
  return undefined;
}

/** The first call of the text as the model's template writes it: `{ name, parameters: [[key, text]] }`, or null. */
function written(text) {
  const open = text.indexOf('<tool_call>'),
    close = text.indexOf('</tool_call>', open);
  if (open < 0 || close < 0) return null;
  const body = text.slice(open + '<tool_call>'.length, close).trim();
  // « <function=name><parameter=key>value</parameter>…</function> » (Qwen).
  const tagged = /^<function=([-\w]+)>([\s\S]*)<\/function>$/.exec(body);
  if (tagged) {
    const parameters = [],
      each = /<parameter=([-\w]+)>([\s\S]*?)<\/parameter>/g;
    let rest = tagged[2],
      found;
    while ((found = each.exec(tagged[2]))) {
      parameters.push([found[1], found[2]]);
      rest = rest.replace(found[0], '');
    }
    // (Anything else between its parameters is not a call this reads.)
    return rest.trim() ? null : { name: tagged[1], parameters };
  }
  // « {"name": …, "arguments": {…}} » (Hermes).
  try {
    const read = JSON.parse(body);
    const given = read?.arguments;
    if (typeof read?.name === 'string' && given && typeof given === 'object' && !Array.isArray(given))
      return { name: read.name, arguments: read.arguments };
  } catch {
    // (Neither.)
  }
  return null;
}

/**
 * The call the engine refused, `{ name, arguments }` (its arguments as JSON text), read from the message of its error;
 * null when it cannot be read with certainty. `definitions`: the tools the request offered. `expected`: the name of
 * the call the engine had begun to read, when it had ('': any tool offered).
 */
export function refusedCall(message, definitions = [], expected = '') {
  const text = String(message ?? '');
  if (!START.test(text)) return null;
  const call = written(text.replace(START, ''));
  if (!call || (expected && call.name !== expected)) return null;
  const tool = definitions.find(item => item?.function?.name === call.name)?.function;
  if (!tool) return null;
  const properties = tool.parameters?.properties ?? {},
    args = {};
  if (call.arguments) {
    for (const key of Object.keys(call.arguments)) if (!(key in properties)) return null;
    Object.assign(args, call.arguments);
  } else
    for (const [key, said] of call.parameters) {
      if (!(key in properties) || key in args) return null;
      const value = valueOf(said, properties[key]);
      if (value === undefined) return null;
      args[key] = value;
    }
  for (const key of tool.parameters?.required ?? []) if (!(key in args)) return null;
  return { name: call.name, arguments: JSON.stringify(args) };
}
