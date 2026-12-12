import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

// (0.6.640) The dark glass of the Chat (claude_design/chat-contraste-plan.md): its colours are computed from the room
// chosen, for the six, and its rules hold the page Chat alone, never the small window of the Studio and the Archives.
const sheet = (await readFile(new URL('../public/moodix.css', import.meta.url), 'utf8')).replaceAll('\r\n', '\n');
const HEADER =
  '/* ------------------------------------------------------------------ the dark glass of the Chat (0.6.640) */';
const section = () => {
  const from = sheet.indexOf(HEADER);
  assert.ok(from > 0, 'the section of the dark glass');
  return sheet.slice(from + HEADER.length, sheet.indexOf('/* ------', from + HEADER.length));
};
// Each rule of a piece of the sheet: its selectors (comments out) and its declarations.
const rules = text =>
  [...text.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(([, selector, body]) => ({
    selectors: selector.trim().replace(/\s+/g, ' '),
    body,
  }));
// The rooms as the sheet defines them: their ground and their glass.
const rooms = () => {
  const found = {},
    block = /:root(?:\[data-room='(\w+)'\])?:not\(\[data-theme='light'\]\) \{([^}]*)\}/g;
  for (const [, name, body] of sheet.matchAll(block)) {
    const ground = body.match(/--room-bg: #([0-9a-f]{6});/i),
      glass = body.match(/--room-glass: (\d+), (\d+), (\d+);/);
    if (!ground || !glass) continue;
    found[name ?? 'salle'] = {
      ground: [0, 2, 4].map(at => parseInt(ground[1].slice(at, at + 2), 16)),
      glass: glass.slice(1).map(Number),
    };
  }
  return found;
};
// color-mix in srgb of a colour with black: each channel times the share of the colour.
const mixBlack = (rgb, share) => rgb.map(value => value * share);

test('(0.6.640) the dark glass is the room halved, the bubble its glass at 80 %, in each of the six rooms', () => {
  const tokens = sheet.match(/--room-shade:[^;]+;[\s\S]*?--chat-bubble-blur:[^;]+;/)?.[0] ?? '';
  assert.match(tokens, /--room-shade: color-mix\(in srgb, var\(--room-bg\) 50%, black\);/);
  assert.match(tokens, /--chat-glass: color-mix\(in srgb, var\(--room-shade\) 45%, transparent\);/);
  assert.ok(
    tokens.includes(
      '--chat-bubble: color-mix(in srgb, color-mix(in srgb, rgb(var(--room-glass)) 80%, black) 55%, transparent);',
    ),
  );
  assert.match(tokens, /--chat-glass-line: inset 0 0 0 1px rgba\(238, 232, 222, 0\.1\);/);
  assert.match(tokens, /--chat-glass-blur: blur\(15px\);/);
  // Defined once, where the tokens of the room are taken (dark only), never for one room.
  assert.equal(sheet.split('--chat-glass:').length, 2);
  const found = rooms();
  assert.deepEqual(Object.keys(found).sort(), ['ecran', 'lavande', 'nuit', 'salle', 'tirage', 'velours']);
  // What Léo computed (05/12): Lavande gives 8, 7, 12 and 22, 20, 30; the others the same way (whole parts).
  const expected = {
    // (0.6.875) The room one opens Moodix in is the one of « Scope »: warm greys, no violet (6, 5, 7 and 17, 16, 22 before).
    salle: [[5, 5, 5], [19, 19, 17]],
    ecran: [[11, 10, 13], [25, 24, 30]],
    nuit: [[5, 6, 10], [14, 17, 25]],
    velours: [[9, 5, 8], [24, 15, 20]],
    tirage: [[7, 6, 5], [21, 19, 16]],
    lavande: [[8, 7, 12], [22, 20, 30]],
  };
  for (const [name, { ground, glass }] of Object.entries(found)) {
    const shade = mixBlack(ground, 0.5),
      bubble = mixBlack(glass, 0.8);
    assert.deepEqual([shade.map(Math.floor), bubble.map(Math.floor)], expected[name], name);
    // The bubble is lighter than the glass of the box, in every room: they are never mistaken.
    assert.ok(bubble.reduce((a, b) => a + b) > shade.reduce((a, b) => a + b), name);
  }
});

test('(0.6.640) the dark glass holds the page Chat alone, dark, never the small window of the conversation', () => {
  const all = rules(section());
  assert.ok(all.length >= 12);
  for (const { selectors, body } of all) {
    assert.ok(selectors.startsWith(":root:not([data-theme='light'])"), selectors);
    assert.doesNotMatch(selectors, /#chat-panel|studio|library|bobine/, selectors);
    // Only the capsule of the engine, in the bar of the top that is the same on every page, is outside the Chat.
    if (!selectors.includes('.top-capsule'))
      assert.match(selectors, /^:root:not\(\[data-theme='light'\]\) body\[data-view='chat'\] /, selectors);
    // No fade added, nothing that blinks.
    assert.doesNotMatch(body, /transition|animation/, selectors);
  }
  // The surfaces Léo named, each in the glass. (0.6.880) Without its blur: « Scope » lets none through, and those
  // declarations left the sheet with it.
  const glazed = all.filter(rule => /background: var\(--chat-(glass|bubble)\)/.test(rule.body));
  for (const rule of all) assert.doesNotMatch(rule.body, /backdrop-filter/, rule.selectors);
  const named = glazed.map(rule => rule.selectors).join(' | ');
  for (const surface of [
    '.top-capsule',
    '#chat-form.composer',
    '.generation-card.is-compact.is-receipt',
    '#messages .proposal-card',
    '.message.user .message-body',
    '.resume-item',
    '.pi-film, .pi-picture',
  ])
    assert.ok(named.includes(surface), surface);
  // Send, full: ivory at 14 %, an ivory arrow; its empty state is not touched, nor Interrompre.
  const send = all.find(rule => rule.selectors.endsWith('#chat-form #send:enabled'));
  assert.match(send.body, /background: rgba\(238, 232, 222, 0\.14\);/);
  assert.match(send.body, /color: var\(--ivory\);/);
  assert.ok(!all.some(rule => /#send:disabled|send-button:disabled|#cancel/.test(rule.selectors)));
  // The small lines in the secondary grey of the room.
  const grey = all
    .filter(rule => /color: var\(--grey-1\);/.test(rule.body))
    .map(rule => rule.selectors)
    .join(' ');
  const lines = ['.message-step', '.card-status', '.resume-date', '#thread .thread-project', '.model-choice-effort'];
  for (const line of lines) assert.ok(grey.includes(line), line);
});
