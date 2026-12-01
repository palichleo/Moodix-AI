// (0.6.523) La conversation vocale (public/voice-mode.mjs, public/voice-out.mjs, public/voice-words.mjs): what can be
// tried without a microphone nor a voice. The real page goes through it in scripts/check-ui.mjs, muted, with the
// microphone of the browser and the voice counted (engine 'silent').
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  START_PHRASE,
  VOICE_NOTE,
  creationPhrase,
  cutter,
  firstSentence,
  isStop,
  voiceTurn,
  withVoiceNote,
} from '../public/voice-mode.mjs';
import { NO_MEMORY, frenchVoice, outOfMemory, setupVoiceOut, wavHeader } from '../public/voice-out.mjs';
import { SAID_AS, frenchNumber, speakable, trimmed } from '../public/voice-words.mjs';

test('the words of stop count only when nearly alone', () => {
  for (const said of ['Stop.', 'stop', 'Arrête !', 'Arrête-toi.', 'Attends.', 'Chut', 'Tais-toi !', 'Stop, stop.'])
    assert.equal(isStop(said, 0.6), true, said);
  assert.equal(isStop('Fais-moi un panneau stop sous la pluie.', 2.4), false);
  assert.equal(isStop('Arrête la musique maintenant', 1.2), false);
  assert.equal(isStop('Stop.', 1.6), false, 'a long piece is a request');
  assert.equal(isStop('Bonjour.', 0.5), false);
  assert.equal(isStop('', 0.5), false);
});

test('the phrase of a creation is the application’s, never « made », never the name', () => {
  assert.equal(creationPhrase({ tool: 'create_image' }), 'Je lance l’image.');
  const series = { id: 's', index: 1, total: 4 };
  assert.equal(creationPhrase({ tool: 'create_image', series }), 'Je lance les 4 images.');
  assert.equal(creationPhrase({ mediaType: 'video', autoAllow: false }), 'La vidéo attend votre accord.');
  assert.equal(creationPhrase({ mediaType: 'video', autoAllow: true }), 'Je lance la vidéo.');
  assert.equal(creationPhrase({ kind: 'character', call: {} }), 'La vidéo attend votre accord.');
  assert.equal(creationPhrase({ mediaType: 'audio' }), 'Le son attend votre accord.');
  assert.equal(creationPhrase({ mediaType: 'audio', autoAllow: true }), 'Je lance le son.');
  assert.equal(creationPhrase({ kind: 'film' }), 'Le film attend votre accord.');
  assert.equal(creationPhrase({ missing: true }), 'Il manque un fichier pour cette création.');
  for (const kind of ['retry', 'invalid', 'resource', 'output', 'outputs'])
    assert.equal(creationPhrase({ kind }), null);
  assert.equal(creationPhrase(null), null);
  for (const phrase of [START_PHRASE, creationPhrase({ tool: 'create_image' })]) assert.doesNotMatch(phrase, /Moodix/);
  assert.equal(START_PHRASE, 'Que voulez-vous créer ?');
});

test('the consigne goes at the end of the last message of the user, the system message unchanged', () => {
  const system = { role: 'system', content: 'Tu es un assistant local utile.' },
    messages = [
      system,
      { role: 'user', content: 'Bonjour' },
      { role: 'assistant', content: 'Salut' },
      { role: 'user', content: 'Une image' },
    ];
  const sent = withVoiceNote(messages);
  assert.equal(sent[0], system);
  assert.equal(sent[1].content, 'Bonjour');
  assert.equal(sent[3].content, 'Une image' + VOICE_NOTE);
  assert.equal(messages[3].content, 'Une image', 'the conversation keeps its own message');
  const parts = withVoiceNote([
    { role: 'user', content: [{ type: 'text', text: 'Décris' }] },
    { role: 'tool', content: '{}' },
  ]);
  assert.equal(parts[0].content.at(-1).type, 'text');
  assert.match(parts[0].content.at(-1).text, /VOIX/);
  assert.match(VOICE_NOTE, /sans te nommer/);
});

/** The stream of an answer in pieces of `size` characters, as the model writes it. */
function streamed(turn, text, size = 3) {
  let shown = '';
  for (let at = 0; at < text.length; at += size) shown += turn.feed(text.slice(at, at + size));
  return shown;
}

test('the line « VOIX : » is said and never shown, whatever the pieces it comes in', () => {
  for (const size of [1, 2, 5, 64]) {
    const said = [],
      turn = voiceTurn({ say: text => said.push(text) });
    turn.next();
    const answer = 'VOIX : Trois plans pour la suite, au lever du jour.\n\nTrois plans :\n- le ponton',
      shown = streamed(turn, answer, size);
    assert.equal(shown + turn.ended(null), 'Trois plans :\n- le ponton', `pieces of ${size}`);
    assert.deepEqual(said, ['Trois plans pour la suite, au lever du jour.']);
  }
  // Written in bold, or « Voix: ».
  const said = [],
    turn = voiceTurn({ say: text => said.push(text) });
  turn.next();
  assert.equal(streamed(turn, '**VOIX :** Oui, c’est possible.\nVoici comment.') + turn.ended(), 'Voici comment.');
  assert.deepEqual(said, ['Oui, c’est possible.']);
});

test('the line is said at the first text after it, not before', () => {
  const said = [],
    turn = voiceTurn({ say: text => said.push(text) });
  turn.next();
  turn.feed('VOIX : Une réponse.\n');
  assert.deepEqual(said, [], 'held until the next sign');
  turn.feed('\n');
  assert.deepEqual(said, []);
  turn.feed('Le texte');
  assert.deepEqual(said, ['Une réponse.']);
});

test('a call after the line: the application’s phrase in its place', () => {
  const said = [],
    turn = voiceTurn({ say: text => said.push(text) });
  turn.next();
  assert.equal(streamed(turn, 'VOIX : Voici une image d’un renard, comme demandé.\n'), '');
  assert.equal(turn.ended({ tool: 'create_image', call: { function: { name: 'create_image' } } }), '');
  assert.deepEqual(said, ['Je lance l’image.']);
  assert.equal(turn.made, true);
  // The answer after the image: its own line.
  turn.next();
  streamed(turn, 'VOIX : L’image est là.\n\nUn renard dans la neige.');
  turn.ended(null);
  assert.deepEqual(said, ['Je lance l’image.', 'L’image est là.']);
});

test('the words over a card, or withheld, are not said', () => {
  const said = [],
    turn = voiceTurn({ say: text => said.push(text) });
  turn.next();
  streamed(turn, 'VOIX : Je te propose une vidéo.\n');
  turn.ended({ mediaType: 'video', brief: true, call: {} });
  turn.next({ quiet: true });
  const shown = streamed(turn, 'VOIX : Un plan fixe.\n\nUn plan fixe de six secondes.') + turn.ended();
  assert.equal(shown, 'Un plan fixe de six secondes.');
  assert.deepEqual(said, ['La vidéo attend votre accord.']);
});

test('no line: the first true sentence, or nothing', () => {
  const said = [],
    turn = voiceTurn({ say: text => said.push(text) });
  turn.next();
  const answer = 'Oui. Voici les trois plans possibles pour ta scène.';
  assert.equal(streamed(turn, answer) + turn.ended(), answer);
  assert.deepEqual(said, [], '« Oui. » is not a sentence to say, and only the first one is tried');
  turn.next();
  streamed(turn, 'Le pêcheur répare son filet sur le port. Puis il part.');
  turn.ended();
  assert.deepEqual(said, ['Le pêcheur répare son filet sur le port.']);
  assert.equal(firstSentence('Voici la différence entre les deux :'), '');
  assert.equal(firstSentence('- un\n- deux'), '');
  assert.equal(firstSentence('```js\ncode\n```'), '');
});

test('a short answer held as a possible « VOIX » comes back to the screen at its end', () => {
  const turn = voiceTurn();
  turn.next();
  assert.equal(turn.feed('Vo'), '');
  assert.equal(turn.ended(), 'Vo');
  turn.next();
  assert.equal(turn.feed('Voici'), 'Voici');
  turn.next();
  assert.equal(turn.feed('<tool_call>'), '<tool_call>', 'a call is never held');
});

test('the line said is cut to two sentences and 250 characters, closed: nothing said', () => {
  const said = [],
    turn = voiceTurn({ say: text => said.push(text) });
  turn.next();
  streamed(turn, `VOIX : Un. Deux. Trois. ${'long '.repeat(80)}\nTexte`);
  assert.deepEqual(said, ['Un. Deux.']);
  assert.ok(trimmed('mot '.repeat(100)).length <= 251);
  // (0.6.537) The point of a number ends no sentence (his model, essai 2: « LTX 2.5 m’impressionne »).
  assert.equal(trimmed('LTX 2.5 m’impressionne. Ensuite. Fin.'), 'LTX 2.5 m’impressionne. Ensuite.');
  const after = [],
    over = voiceTurn({ say: text => after.push(text) });
  over.close();
  over.next();
  streamed(over, 'VOIX : Rien.\nTexte');
  over.ended();
  assert.deepEqual(after, []);
});

/** Pieces of 40 ms at 16 kHz: `level` each, for `ms`. */
function heard(cut, level, ms) {
  const events = [];
  for (let at = 0; at < ms; at += 40) {
    const event = cut.feed(new Float32Array(640).fill(level), level);
    if (event) events.push(event);
  }
  return events;
}

test('the phrases are cut on 700 ms of silence, the noises left out', () => {
  const cut = cutter();
  assert.deepEqual(heard(cut, 0.001, 1000), []);
  const begun = heard(cut, 0.2, 1200);
  assert.deepEqual(begun.map(event => event.type), ['start']);
  const ended = heard(cut, 0.001, 760);
  assert.equal(ended.length, 1);
  assert.equal(ended[0].type, 'phrase');
  assert.ok(Math.abs(ended[0].seconds - 1.2) < 0.1, `${ended[0].seconds}`);
  // The 300 ms before it was known (its first 160 ms of speech among them) and 200 ms of the silence after it are in
  // what is posted.
  const { length } = ended[0].samples;
  assert.ok(length >= 16000 * 1.5 && length <= 16000 * 1.8, `${length}`);
  // (0.6.537) A click of 40 ms never begins a phrase; « Stop. » (two pieces over the threshold, said by Pocket) is
  // one, which the mode reads only as a word of stop (under 0.4 s).
  heard(cut, 0.001, 400);
  assert.deepEqual([...heard(cut, 0.3, 40), ...heard(cut, 0.001, 800)], []);
  for (const ms of [80, 120]) {
    const word = [...heard(cut, 0.3, ms), ...heard(cut, 0.001, 800)];
    assert.deepEqual(word.map(event => event.type), ['start', 'phrase']);
    assert.ok(word[1].seconds < 0.4, `${word[1].seconds}`);
  }
  // 30 s at most: cut at the next small silence.
  const long = [...heard(cut, 0.2, 31000), ...heard(cut, 0.001, 200)];
  assert.ok(long.some(event => event.type === 'phrase' && event.seconds >= 30 && event.seconds < 31.5));
});

test('the threshold follows the noise of the room', () => {
  const cut = cutter();
  // A room at −30 dB: its noise is not a phrase.
  assert.deepEqual(heard(cut, 0.03, 3000), []);
  assert.deepEqual(heard(cut, 0.3, 400).map(event => event.type), ['start']);
});

test('the words as a voice says them', () => {
  assert.equal(frenchNumber(1280), 'mille deux cent quatre-vingts');
  assert.equal(frenchNumber(71), 'soixante et onze');
  assert.equal(frenchNumber(200), 'deux cents');
  assert.equal(frenchNumber(80000), 'quatre-vingt mille');
  assert.equal(
    speakable('**Moodix AI** fait une vidéo de 6 s en 9:16.'),
    'Moodix fait une vidéo de six secondes en neuf seize.',
  );
  assert.equal(speakable('2,5 fois, 80 %'), 'deux virgule cinq fois, quatre-vingts pour cent');
  assert.equal(speakable('- [un lien](https://x.y) et `code`'), 'un lien et code');
  assert.equal(SAID_AS.length, 1, 'one table, one place');
});

test('the French voice of the system: Hortense, then Julie, then any French one', () => {
  const voices = [
    { name: 'Microsoft Mark', lang: 'en-US' },
    { name: 'Microsoft Paul', lang: 'fr-FR' },
    { name: 'Microsoft Julie', lang: 'fr-FR' },
  ];
  assert.equal(frenchVoice(voices).name, 'Microsoft Julie');
  assert.equal(frenchVoice([...voices, { name: 'Microsoft Hortense', lang: 'fr-FR' }]).name, 'Microsoft Hortense');
  assert.equal(frenchVoice([{ name: 'Mark', lang: 'en-US' }]), null);
});

test('a failure of memory is said as such', () => {
  assert.equal(outOfMemory(new Error('Plus assez de mémoire pour la voix.')), true);
  assert.equal(outOfMemory(new Error('[enforce fail at alloc_cpu.cpp] DefaultCPUAllocator: not enough memory')), true);
  assert.equal(outOfMemory(new Error('Le moteur de la dictée ne répond pas.')), false);
  assert.match(NO_MEMORY, /Le reste continue\.$/);
});

test('the header of the WAV streamed by the voice', () => {
  const bytes = new Uint8Array(44),
    view = new DataView(bytes.buffer),
    word = (at, text) => [...text].forEach((letter, index) => (bytes[at + index] = letter.charCodeAt(0)));
  word(0, 'RIFF');
  word(8, 'WAVE');
  word(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, 24000, true);
  view.setUint16(34, 16, true);
  word(36, 'data');
  view.setUint32(40, 0xffffffff, true);
  assert.deepEqual(wavHeader(bytes), { rate: 24000, start: 44 });
  assert.equal(wavHeader(bytes.subarray(0, 30)), null, 'not whole yet');
  assert.throws(() => wavHeader(new Uint8Array(44)));
});

test('the voice says its phrases one after the other, and « stop » cuts them all', async () => {
  const page = { setTimeout, clearTimeout },
    changes = [],
    out = setupVoiceOut({ page, onchange: speaking => changes.push(speaking) });
  out.prepare('silent', { silentMs: 2 });
  const first = out.say('Que voulez-vous créer ?'),
    second = out.say('Je lance les 4 images.');
  assert.equal(out.speaking(), true);
  assert.equal(await first, true);
  assert.equal(await second, true);
  assert.deepEqual(page.__voiceSaid, ['Que voulez-vous créer ?', 'Je lance les quatre images.']);
  assert.equal(out.speaking(), false);
  out.prepare('silent', { silentMs: 200 });
  const long = out.say('Une phrase longue qui ne sera pas finie.'),
    after = out.say('Celle-ci non plus.');
  out.stop();
  assert.equal(await long, false);
  assert.equal(await after, false);
  assert.equal(out.speaking(), false);
  assert.equal(changes.at(-1), false);
});
