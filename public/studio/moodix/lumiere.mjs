/**
 * Ce que Moodix AI a réglé reste éclairé jusqu’à ce que l’utilisateur le change.
 */
export function lumiere(studio) {
  const { etat, $, onLock, conversation } = studio;
  // What a setting is to Moodix AI (`data-ai`): the field it may set. (0.6.539) The fields it set wear a fixed light,
  // put on once the Studio is drawn (lightUp).
  function aiTarget(element, key) {
    element.dataset.ai = key;
    etat.aimed.push([element, key]);
    return element;
  }
  // (0.6.539) Where the light of a field is seen: its line, its block, its case (the mock-up of 1/12).
  const LIT_HOSTS =
    '.studio-prompt-field, .studio-set-block, .studio-bar-line, .studio-set-line, .studio-field, ' +
    '.studio-slot, .kind-tabs, .studio-span';
  /**
   * (0.6.539) What a proposal of Moodix AI set, from the arguments of its call (never from what differs): its kind, its
   * prompt, and what the call named (model, format, length, size, seed, settings, the images it put in their cases).
   */
  function litFor(current, workflow) {
    const { request, values } = current,
      args = calledArgs(request),
      named = key => args[key] !== undefined && args[key] !== null,
      keys = new Set(['kind']);
    if (String(values.prompt ?? '').trim()) keys.add('prompt');
    if (named('workflow') || named('workflow_id')) keys.add('model');
    // (What its workflow fixes is no choice of Moodix AI, named or not: never lit, 0.6.102.)
    if (named('format') && values.sizeFree) keys.add('ratio');
    if ([args.duration, args.seconds].some(Number.isFinite) && values.framesFree && workflow.lengths)
      keys.add('duration');
    if (['width', 'height', 'size', 'resolution'].some(named) && values.sizeFree) keys.add('size');
    if (named('seed') && values.seedFree) keys.add('seed');
    for (const setting of workflow.settings ?? [])
      if (named(setting.key) && values.settingsFree[setting.key]) keys.add('setting-' + setting.key);
    for (const entry of studio.referenceInputs(values.references)) keys.add(`slot:${entry.role}-${entry.index}`);
    // (0.6.540) Its summary, kept at the top of the screen as long as its light is shown.
    const made = { conversation: conversation(), mode: current.mode, keys, explain: current.explain ?? null };
    // (0.6.554) The length of a continuation stays its own: « Générer » lets go of the clip (`extending`).
    made.length = etat.extending ? 'extension' : 'length';
    // What each one is set to: changed since, by the user or by anything else, it is lit no more (lightUp).
    made.values = new Map([...keys].map(key => [key, litValue(made, key)]));
    return made;
  }
  /** (0.6.539) The call as the model wrote it: the arguments of the request are those the server completed. */
  const calledArgs = request => (request.call ? argsOf(request.call) : (request.args ?? {}));
  /** The arguments of a call as the model wrote them; {} when they cannot be read. */
  function argsOf(call) {
    try {
      const args = JSON.parse(call?.function?.arguments || '{}');
      return args && typeof args === 'object' ? args : {};
    } catch {
      return {};
    }
  }
  /** (0.6.539) What a lit field holds now in the draft of its mode (`key` of litFor). */
  function litValue(shown, key) {
    const draft = studio.drafts[shown.mode];
    if (key === 'kind') return shown.mode;
    if (key === 'prompt') return draft.prompt;
    if (key === 'model') return draft.workflow;
    if (key === 'ratio') return draft.format;
    if (key === 'size') return draft.size;
    if (key === 'duration') return draft[shown.length ?? (etat.extending ? 'extension' : 'length')];
    if (key === 'seed') return draft.seed;
    if (key.startsWith('setting-')) return JSON.stringify(draft.settings[draft.workflow]?.[key.slice(8)] ?? null);
    const [, role, index] = key.match(/^slot:(.+)-(\d+)$/) ?? [],
      item = role ? draft.inputs[role]?.[Number(index)] : null;
    return JSON.stringify(item?.source ?? item?.preview ?? null);
  }
  const litShown = () => (etat.lit && etat.lit.mode === etat.mode && etat.lit.conversation === conversation() ? etat.lit : null);
  /** The fields of this drawing that Moodix AI set: their name a little clearer, nothing laid over them. */
  function lightUp() {
    const shown = litShown();
    for (const key of shown?.keys ?? []) if (litValue(shown, key) !== shown.values.get(key)) shown.keys.delete(key);
    for (const [element, key] of etat.aimed.splice(0)) {
      if (!shown?.keys.has(key)) continue;
      const host = element.closest?.(LIT_HOSTS) ?? element;
      if (host.dataset.aiLit) continue;
      host.dataset.aiLit = key;
    }
  }
  /** (0.6.539) The user changed a lit field (`event`): its light goes at once, the others stay. */
  function unlight(event) {
    const host = event.target?.closest?.('[data-ai-lit]'),
      key = host?.dataset?.aiLit;
    if (!etat.lit || !key) return;
    etat.lit.keys.delete(key);
    delete host.dataset.aiLit;
  }
  function lockStudio(on) {
    const changed = etat.aiWorking !== on;
    etat.aiWorking = on;
    const view = $('studio-view');
    if (view) view.inert = on;
    // The page holds its places too meanwhile (0.6.81): Moodix AI sets the Studio on screen.
    if (changed) onLock(on);
  }
  return { aiTarget, litFor, litShown, lightUp, unlight, lockStudio };
}
