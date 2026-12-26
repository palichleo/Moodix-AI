/**
 * (0.6.800) The settings save themselves: no « Enregistrer », no « Annuler », no question when they close (Léo's
 * feedback on 0.6.780). A switch, a choice, a slider are saved as they change; a field of text or of a number when it
 * is left, at Entrée, and before the settings close: never at each key.
 *
 * Each setting belongs to a part (the consignes, the engine, the generation, the LLM chosen, its memory, the room, the
 * dictation). A part says whether it differs from what is kept (`dirty`), saves itself (`save`, which throws when it
 * is refused) and goes back to what is kept (`revert`). One save at a time, in the order asked: the server refuses a
 * second one while it writes. A save asked twice before it runs is made once (the second finds nothing to save).
 *
 * A save that fails is said (`say`: the notice of the settings) and its part goes back to what is kept: what the page
 * shows is always what Axolithe holds. Nothing is said of a save that went well; `kept` is told it (what the status of the
 * server still says, hidden by `started`, comes back then).
 */
export function setupSettingsAutosave({ say = () => {}, started = () => {}, kept = () => {} } = {}) {
  const parts = new Map();
  let chain = Promise.resolve(),
    waiting = 0;
  /** A part of the settings: `{ dirty(), save(), revert(error), say(error) }` (`say`: where its refusal is said). */
  function part(name, definition) {
    parts.set(name, definition);
  }
  /** The part `name` saved after those asked before it; gives true once kept (or nothing to keep), false refused. */
  function schedule(name) {
    const mine = parts.get(name);
    if (!mine) return Promise.resolve(true);
    waiting++;
    const run = chain.then(async () => {
      try {
        if (!mine.dirty()) return true;
        started(name);
        await mine.save();
        kept(name);
        return true;
      } catch (error) {
        try {
          mine.revert?.(error);
        } catch {
          // What is kept could not be drawn again: the refusal is said all the same.
        }
        (mine.say ?? say)(error, name);
        return false;
      } finally {
        waiting--;
      }
    });
    chain = run;
    return run;
  }
  return {
    part,
    schedule,
    /** Every part that differs from what is kept, saved (the settings close with a field still in hand). */
    all: () => Promise.all([...parts.keys()].map(name => schedule(name))),
    /** Once what was asked is saved (or refused). */
    flush: () => chain,
    /** Nothing waits to be saved. */
    idle: () => waiting === 0,
  };
}

/**
 * The fields saved when they are left and at Entrée: `fields` is `[[element, part], …]`. Their `change` (the browser
 * sends it when a field changed is left) and Entrée ask for their part. `focused()`: the part of the field that has
 * the focus (asked before the settings close, where no `change` comes).
 */
export function watchSettingsFields(fields, schedule, { page = globalThis.document } = {}) {
  const partOf = new Map(fields.filter(([element]) => element));
  for (const [element, name] of partOf) {
    element.addEventListener('change', () => schedule(name));
    // A text on several lines keeps its Entrée.
    if (element.tagName !== 'TEXTAREA')
      element.addEventListener('keydown', event => {
        if (event.key !== 'Enter' || event.isComposing || event.defaultPrevented) return;
        event.preventDefault();
        schedule(name);
      });
  }
  return {
    focused: () => partOf.get(page?.activeElement) ?? null,
  };
}
