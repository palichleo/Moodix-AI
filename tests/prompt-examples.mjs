import assert from 'node:assert/strict';
import test from 'node:test';
import { EXAMPLES, HINT, PACE, nextStep, setupPromptExamples } from '../public/prompt-examples.mjs';

/** A page as far as the examples use it, with a clock moved by hand. */
function page({ still = false, value = '', held } = {}) {
  let now = 0,
    timers = [];
  const listeners = {};
  const element = (extra = {}) => {
    const classes = new Set();
    return {
      hidden: false,
      style: {},
      dataset: {},
      children: [],
      textContent: '',
      classList: {
        add: name => classes.add(name),
        remove: name => classes.delete(name),
        contains: name => classes.has(name),
      },
      replaceChildren(...children) {
        this.children = children;
      },
      append(...children) {
        this.children.push(...children);
      },
      setAttribute() {},
      ...extra,
    };
  };
  const document = {
    hidden: false,
    createElement: () => element(),
    createElementNS: () => element(),
    addEventListener: (type, listener) => ((listeners[type] ??= []).push(listener)),
  };
  const prompt = element({
    value,
    placeholder: HINT,
    offsetTop: 18,
    offsetLeft: 15,
    offsetWidth: 728,
    ownerDocument: document,
    addEventListener: (type, listener) => ((listeners['prompt:' + type] ??= []).push(listener)),
  });
  const view = {
    setTimeout: (run, wait) => {
      const id = timers.length + 1;
      timers.push({ id, at: now + wait, run });
      return id;
    },
    clearTimeout: id => (timers = timers.filter(timer => timer.id !== id)),
    matchMedia: () => ({ matches: still }),
    getComputedStyle: () => ({ padding: '2px 9px', fontSize: '16px', lineHeight: '24px' }),
    addEventListener() {},
  };
  const nodes = { prompt, layer: element(), words: element(), icon: element() };
  let welcome = true;
  const examples = setupPromptExamples({ ...nodes, shown: () => welcome, held, view });
  return {
    ...nodes,
    examples,
    timers: () => timers.length,
    /** The clock moved by `ms`, every timer due run in its turn. */
    advance(ms) {
      const end = now + ms;
      for (;;) {
        const due = timers.filter(timer => timer.at <= end).sort((a, b) => a.at - b.at)[0];
        if (!due) break;
        timers = timers.filter(timer => timer !== due);
        now = due.at;
        due.run();
      }
      now = end;
    },
    type(text) {
      prompt.value += text;
      for (const listener of listeners['prompt:input'] ?? []) listener();
    },
    setWelcome(on) {
      welcome = on;
      examples.refresh();
    },
  };
}

test('(0.6.595) the examples in their order, each written letter by letter, held, erased fast, then the next', () => {
  assert.deepEqual(
    EXAMPLES.map(example => example.kind),
    ['video', 'reel', 'image', 'sound', 'object'],
  );
  assert.equal(
    EXAMPLES[0].text,
    'Un chat qui danse sur un toit de Paris au coucher du soleil, caméra qui tourne lentement autour de lui',
  );
  assert.equal(EXAMPLES[4].text, 'Un objet 3D de la théière de cette photo, en céramique craquelée');
  assert.deepEqual([PACE.letter, PACE.hold], [42, 1900]);
  // One letter at a time, every 42 ms; the whole held 1,9 s; erased two letters at a time; then the next.
  assert.deepEqual(nextStep({ index: 0, shown: 3, phase: 'type' }), {
    at: { index: 0, shown: 4, phase: 'type' },
    wait: 42,
  });
  const whole = EXAMPLES[0].text.length;
  assert.deepEqual(nextStep({ index: 0, shown: whole, phase: 'type' }), {
    at: { index: 0, shown: whole, phase: 'hold' },
    wait: 1900,
  });
  assert.equal(nextStep({ index: 0, shown: whole, phase: 'hold' }).at.phase, 'erase');
  assert.equal(nextStep({ index: 0, shown: 9, phase: 'erase' }).at.shown, 7);
  assert.deepEqual(nextStep({ index: 4, shown: 0, phase: 'erase' }).at, { index: 0, shown: 0, phase: 'type' });

  const ui = page();
  // Over the box, never in it: its words are empty, its hint gone while they are written.
  assert.deepEqual([ui.layer.hidden, ui.prompt.placeholder, ui.icon.dataset.kind], [false, '', 'video']);
  assert.equal(ui.layer.style.top, '18px');
  // The first letter after 400 ms, then one every 42 ms.
  ui.advance(PACE.first + 8 * PACE.letter);
  assert.equal(ui.words.textContent, 'Un chat q');
  assert.equal(ui.prompt.value, '', 'nothing written in the box');
  // To the next: the icon changes with it.
  ui.advance(whole * PACE.letter + PACE.hold + 60 * PACE.erase + PACE.next + PACE.letter);
  assert.equal(ui.icon.dataset.kind, 'reel');
  assert.ok(EXAMPLES[1].text.startsWith(ui.words.textContent));
});

test('(0.6.595) the first letter stops the examples, the icon folds; a new conversation brings them back', () => {
  const ui = page();
  ui.advance(1000);
  ui.type('U');
  const folded = () => ui.icon.classList.contains('is-folded');
  assert.deepEqual([ui.layer.hidden, folded(), ui.prompt.placeholder], [true, true, HINT]);
  assert.equal(ui.timers(), 0, 'no timer left running');
  // Erased: nothing comes back in this conversation.
  ui.prompt.value = '';
  ui.type('');
  ui.advance(5000);
  assert.deepEqual([ui.layer.hidden, ui.icon.classList.contains('is-folded')], [true, true]);
  // A conversation opened (the welcome hidden), then a new one: the examples again, from the first.
  ui.setWelcome(false);
  assert.deepEqual([ui.layer.hidden, ui.icon.hidden], [true, true]);
  ui.setWelcome(true);
  assert.deepEqual([ui.layer.hidden, folded(), ui.examples.state().index], [false, false, 0]);
  // « Nouvelle conversation » from the welcome itself, after a letter: again too.
  ui.type('x');
  ui.prompt.value = '';
  ui.examples.reset();
  assert.deepEqual([ui.layer.hidden, ui.icon.classList.contains('is-folded')], [false, false]);
});

test('(0.6.595) a draft stops them at once; the dictation keeps its words in the box; less motion: still', () => {
  const draft = page({ value: 'Un renard' });
  assert.deepEqual([draft.layer.hidden, draft.prompt.placeholder, draft.timers()], [true, HINT, 0]);
  // The dictation listening (« Parlez… » in the box): its words stay, no example over them.
  const dictation = page();
  dictation.prompt.placeholder = 'Parlez…';
  dictation.examples.refresh();
  assert.deepEqual([dictation.layer.hidden, dictation.prompt.placeholder], [true, 'Parlez…']);
  dictation.prompt.placeholder = '';
  dictation.examples.refresh();
  assert.equal(dictation.layer.hidden, false);
  // Less motion asked: the first example whole, nothing moves.
  const still = page({ still: true });
  assert.deepEqual([still.layer.hidden, still.words.textContent, still.timers()], [false, EXAMPLES[0].text, 0]);
});

test('(0.6.601) held by the scene of the start: the box empty, no example nor icon; let go, the first letter at once', () => {
  let holding = true;
  const ui = page({ held: () => holding });
  // Held (desktop/dist/scene.js: until 0.5 s after the box comes): nothing over the box, nothing under it, no hint.
  assert.deepEqual([ui.layer.hidden, ui.icon.hidden, ui.prompt.placeholder, ui.timers()], [true, true, '', 0]);
  ui.advance(5000);
  assert.equal(ui.words.textContent, '');
  // Let go: the first example from its start, its icon with it, its first letter at once (the wait was the scene).
  holding = false;
  ui.examples.refresh();
  assert.deepEqual([ui.layer.hidden, ui.icon.hidden, ui.icon.dataset.kind, ui.prompt.placeholder], [false, false, 'video', '']);
  ui.advance(0);
  assert.equal(ui.words.textContent, 'U');
  ui.advance(PACE.letter);
  assert.equal(ui.words.textContent, 'Un');
  // Words typed while it held: no example then.
  holding = true;
  const typed = page({ held: () => holding });
  typed.type('Bonjour');
  holding = false;
  typed.examples.refresh();
  typed.advance(1000);
  assert.deepEqual([typed.layer.hidden, typed.words.textContent], [true, '']);
});
