import assert from 'node:assert/strict';
import test from 'node:test';
import { setupSettingsAutosave, watchSettingsFields } from '../public/settings-autosave.mjs';

// (0.6.800) The settings save themselves (settings-autosave.mjs): one save at a time, a refusal said and taken back.
const deferred = () => {
  let resolve, reject;
  const promise = new Promise((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
};
/** A part that keeps one value: `shown` is what the page shows, `kept` what Axolithe holds. */
function part(queue, name, { gate = null, refuse = null } = {}) {
  const mine = { shown: 'a', kept: 'a', saves: [], reverted: 0, gate, refuse };
  queue.part(name, {
    dirty: () => mine.shown !== mine.kept,
    async save() {
      const sent = mine.shown;
      mine.saves.push(sent);
      if (mine.gate) await mine.gate.promise;
      if (mine.refuse) throw new Error(mine.refuse);
      mine.kept = sent;
    },
    revert() {
      mine.reverted++;
      mine.shown = mine.kept;
    },
  });
  return mine;
}

test('a part changed is saved once; unchanged, or back to what is kept, nothing is sent', async () => {
  const queue = setupSettingsAutosave();
  const room = part(queue, 'room');
  assert.equal(await queue.schedule('room'), true);
  assert.deepEqual(room.saves, []);
  room.shown = 'b';
  assert.equal(await queue.schedule('room'), true);
  assert.deepEqual([room.saves, room.kept], [['b'], 'b']);
  room.shown = 'c';
  room.shown = 'b';
  assert.equal(await queue.schedule('room'), true);
  assert.equal(room.saves.length, 1);
  // A part the settings do not know: nothing to keep.
  assert.equal(await queue.schedule('unknown'), true);
});

test('one save at a time, in the order asked; a part asked twice before it runs is saved once', async () => {
  const queue = setupSettingsAutosave();
  const gate = deferred(),
    first = part(queue, 'first', { gate }),
    second = part(queue, 'second');
  first.shown = 'b';
  second.shown = 'b';
  const asked = [queue.schedule('first'), queue.schedule('second'), queue.schedule('second'), queue.schedule('first')];
  await new Promise(setImmediate);
  // The second waits for the first: the server refuses a save while it writes another.
  assert.deepEqual([first.saves, second.saves, queue.idle()], [['b'], [], false]);
  // Changed again while it waits: what it holds when its turn comes is what is saved.
  second.shown = 'c';
  gate.resolve();
  assert.deepEqual(await Promise.all(asked), [true, true, true, true]);
  assert.deepEqual([first.saves, second.saves, second.kept], [['b'], ['c'], 'c']);
  assert.equal(queue.idle(), true);
  await queue.flush();
});

test('a save refused is said, and its part goes back to what is kept; the others are saved all the same', async () => {
  const said = [],
    started = [],
    kept = [];
  const queue = setupSettingsAutosave({
    say: (error, name) => said.push([name, error.message]),
    started: name => started.push(name),
    kept: name => kept.push(name),
  });
  const engine = part(queue, 'engine', { refuse: 'Un chemin absolu est requis.' }),
    room = part(queue, 'room');
  engine.shown = 'llama-server.exe';
  room.shown = 'lavande';
  const results = await Promise.all([queue.schedule('engine'), queue.schedule('room')]);
  assert.deepEqual(results, [false, true]);
  assert.deepEqual(said, [['engine', 'Un chemin absolu est requis.']]);
  assert.deepEqual([engine.shown, engine.kept, engine.reverted], ['a', 'a', 1]);
  assert.equal(room.kept, 'lavande');
  // `started` (the notice of the last refusal leaves) only when something is really sent.
  assert.deepEqual(started, ['engine', 'room']);
  // `kept` only for a save that went well.
  assert.deepEqual(kept, ['room']);
  await queue.schedule('room');
  assert.deepEqual(started, ['engine', 'room']);
  assert.deepEqual(kept, ['room']);
  // A part says its refusal where it is shown (the page of a LLM), and one that cannot draw itself again is said too.
  const own = [];
  queue.part('llm', {
    dirty: () => true,
    save: async () => {
      throw new Error('Bad GGUF');
    },
    revert() {
      throw new Error('nothing to draw');
    },
    say: error => own.push(error.message),
  });
  assert.equal(await queue.schedule('llm'), false);
  assert.deepEqual([own, said.length], [['Bad GGUF'], 1]);
});

test('`all` saves every part that differs; `flush` waits for what was asked', async () => {
  const queue = setupSettingsAutosave();
  const one = part(queue, 'one'),
    two = part(queue, 'two'),
    three = part(queue, 'three');
  one.shown = 'b';
  three.shown = 'b';
  assert.deepEqual(await queue.all(), [true, true, true]);
  assert.deepEqual([one.saves, two.saves, three.saves], [['b'], [], ['b']]);
  const gate = deferred();
  two.gate = gate;
  two.shown = 'z';
  void queue.schedule('two');
  let flushed = false;
  const waiting = queue.flush().then(() => (flushed = true));
  await new Promise(setImmediate);
  assert.equal(flushed, false);
  gate.resolve();
  await waiting;
  assert.equal(two.kept, 'z');
});

test('a field is kept when it is left and at Entrée, never at each key; a long text keeps its Entrée', () => {
  const field = tagName => ({
    tagName,
    listeners: {},
    addEventListener(name, fn) {
      (this.listeners[name] ??= []).push(fn);
    },
  });
  const name = field('INPUT'),
    text = field('TEXTAREA'),
    page = { activeElement: null },
    asked = [];
  const fields = watchSettingsFields(
    [
      [name, 'llm'],
      [text, 'instructions'],
      [null, 'missing'],
    ],
    part => asked.push(part),
    { page },
  );
  // No listener of `input`: typing asks nothing.
  assert.deepEqual(Object.keys(name.listeners).sort(), ['change', 'keydown']);
  assert.deepEqual(Object.keys(text.listeners), ['change']);
  name.listeners.change[0]();
  text.listeners.change[0]();
  assert.deepEqual(asked, ['llm', 'instructions']);
  const press = (key, extra = {}) => {
    const event = {
      key,
      defaultPrevented: false,
      preventDefault() {
        this.defaultPrevented = true;
      },
      ...extra,
    };
    name.listeners.keydown[0](event);
    return event.defaultPrevented;
  };
  // Entrée keeps the field and never submits the form; another key, or a word being composed, is left.
  assert.equal(press('Enter'), true);
  assert.equal(press('a'), false);
  assert.equal(press('Enter', { isComposing: true }), false);
  assert.deepEqual(asked, ['llm', 'instructions', 'llm']);
  // The field that has the focus when the settings close (no `change` comes from it then).
  assert.equal(fields.focused(), null);
  page.activeElement = text;
  assert.equal(fields.focused(), 'instructions');
  page.activeElement = {};
  assert.equal(fields.focused(), null);
});
