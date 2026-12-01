// (0.6.523) La conversation vocale (public/voice-mode.mjs, public/voice-out.mjs, public/voice-words.mjs): what can be
// tried without a microphone nor a voice. The real page goes through it in scripts/check-ui.mjs, muted, with the
// microphone of the browser and the voice counted (engine 'silent').
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  NOT_MADE,
  PAGE_SAID,
  START_PHRASE,
  VOICE_NOTE,
  creationPhrase,
  earlyPhrase,
  cutter,
  firstSentence,
  isStop,
  pageAsked,
  shortAnswer,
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
  assert.equal(creationPhrase({ tool: 'create_image', autoAllow: true }), 'Je lance l’image.');
  const series = { id: 's', index: 1, total: 4 };
  assert.equal(creationPhrase({ tool: 'create_image', series, autoAllow: true }), 'Je lance les 4 images.');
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
  assert.equal(turn.ended({ tool: 'create_image', autoAllow: true, call: { function: { name: 'create_image' } } }), '');
  // (0.6.556) What the Studio shows of it first: the sentence of the application here (the model wrote no words).
  assert.deepEqual(said, ['Une image.', 'Je lance l’image.']);
  assert.equal(turn.made, true);
  // The answer after the image: its own line.
  turn.next();
  streamed(turn, 'VOIX : L’image est là.\n\nUn renard dans la neige.');
  turn.ended(null);
  assert.deepEqual(said, ['Une image.', 'Je lance l’image.', 'L’image est là.']);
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
  assert.deepEqual(said, ['Une vidéo.', 'La vidéo attend votre accord.']);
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

// (0.6.547) Relecture du mode vocal, D9 to D12, and the phrase said at the name of a call (point 3 of the night).
test('D12 · an image waits as the server says, a series too', () => {
  assert.equal(creationPhrase({ tool: 'create_image', autoAllow: false }), 'L’image attend votre accord.');
  assert.equal(creationPhrase({ tool: 'create_image' }), 'L’image attend votre accord.');
  const series = { total: 4 };
  const waits = 'Les 4 images attendent votre accord.';
  assert.equal(creationPhrase({ tool: 'create_image', autoAllow: false, series }), waits);
  assert.equal(creationPhrase({ tool: 'create_image', autoAllow: true, series }), 'Je lance les 4 images.');
});

/** An answer streamed in pieces of 4 characters, then ended: what is shown, what is said. */
function answered(answer, request = null) {
  const said = [],
    turn = voiceTurn({ say: text => said.push(text) });
  turn.next();
  const shown = streamed(turn, answer, 4) + turn.ended(request);
  return { shown, said, turn };
}

test('D9 · a short answer all on its line is shown too', () => {
  const { shown, said } = answered('VOIX : Avec plaisir, dites-moi ce que vous voulez créer.');
  assert.deepEqual(said, ['Avec plaisir, dites-moi ce que vous voulez créer.']);
  assert.equal(shown, 'Avec plaisir, dites-moi ce que vous voulez créer.');
  assert.equal(answered('VOIX : Bien sûr.\n').shown, 'Bien sûr.', 'its newline written');
  assert.equal(answered('VOIX : Je lance.\n', { tool: 'create_image', autoAllow: true }).shown, '', 'not over a call');
});

test('D10 · a line that never ends is the answer, shown whole', () => {
  const long = 'VOIX : ' + 'Voici une réponse écrite d’un seul tenant sans retour à la ligne. '.repeat(10),
    { shown, said } = answered(long);
  assert.equal(shown, long.slice('VOIX : '.length));
  const sentence = 'Voici une réponse écrite d’un seul tenant sans retour à la ligne.';
  assert.deepEqual(said, [sentence + ' ' + sentence]);
});

test('D11 · a call written as text after the line: the line is not said, the page’s words are', () => {
  const { said, shown, turn } = answered(
    'VOIX : Voici une image d’un renard dans la neige.\n\n' +
      '<tool_call>\n{"name": "create_image", "arguments": {}}\n</tool_call>',
  );
  assert.deepEqual(said, []);
  assert.match(shown, /^<tool_call>/, 'on screen as before (app.js cuts it there)');
  turn.told('Je n’ai pas pu lancer cet outil : la génération est peut-être indisponible. Renvoyez votre demande.');
  assert.deepEqual(said, ['Je n’ai pas pu lancer cet outil : la génération est peut-être indisponible.']);
  // Text that only begins with « < » is no call.
  assert.deepEqual(answered('VOIX : Oui.\n\n<b>gras</b> et la suite.').said, ['Oui.']);
});

test('the name of a call is said at once, what became of it after; a creation not made is corrected', () => {
  assert.equal(earlyPhrase('create_image'), 'Je prépare l’image.');
  assert.equal(earlyPhrase('create_video'), 'Je prépare la vidéo.');
  assert.equal(earlyPhrase('read_resource'), null);
  const said = [],
    turn = voiceTurn({ say: text => said.push(text) });
  turn.next();
  streamed(turn, 'VOIX : Voici un renard.\n');
  turn.called('create_image');
  turn.called('create_image');
  assert.deepEqual(said, ['Je prépare l’image.'], 'at once, once');
  turn.ended({ tool: 'create_image', autoAllow: false });
  turn.close();
  assert.deepEqual(said, ['Je prépare l’image.', 'Une image.', 'L’image attend votre accord.']);
  // Refused (a call sent back), then nothing more: corrected in a word.
  const refused = [],
    again = voiceTurn({ say: text => refused.push(text) });
  again.next();
  again.called('create_image');
  again.ended({ kind: 'invalid', call: {}, message: 'prompt manquant' });
  again.next();
  again.called('create_image');
  again.ended({ kind: 'invalid', call: {}, message: 'prompt manquant' });
  again.close();
  assert.deepEqual(refused, ['Je prépare l’image.', NOT_MADE]);
  // Stopped by « stop », or explained by the model since: no correction.
  const stopped = [],
    halted = voiceTurn({ say: text => stopped.push(text) });
  halted.next();
  halted.called('create_image');
  halted.close({ stopped: true });
  assert.deepEqual(stopped, ['Je prépare l’image.']);
  const explained = [],
    told = voiceTurn({ say: text => explained.push(text) });
  told.next();
  told.called('create_image');
  told.ended({ kind: 'invalid', call: {} });
  told.next();
  streamed(told, 'VOIX : Je ne peux pas utiliser cette image.\n\nElle est trop petite.');
  told.ended();
  told.close();
  assert.deepEqual(explained, ['Je prépare l’image.', 'Je ne peux pas utiliser cette image.']);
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

// (0.6.556) Lot 7 of PLAN.md of 1/12: what the voice says of a proposal shown, the pages asked, the short answers.
test('lot 7 · a proposal: the summary the screen shows, then its question, or what it waits for', () => {
  const call = (args, name = 'create_video') => ({ function: { name, arguments: JSON.stringify(args) } });
  const video = { tool: 'create_video', mediaType: 'video', autoAllow: false };
  const shown = answered('VOIX : Voici la vidéo du phare.\n', {
    ...video,
    call: call({ resume: 'Un phare la nuit.' }),
  });
  assert.deepEqual(shown.said, ['Un phare la nuit.', 'La vidéo attend votre accord.'], 'never its line');
  const asked = answered('', {
    ...video,
    question: 'Plutôt de jour ou de nuit ?',
    call: call({ resume: 'Un phare.' }),
  });
  assert.deepEqual(asked.said, ['Un phare.', 'Plutôt de jour ou de nuit ?'], 'its question in the place of the wait');
  // Words of the model: their first sentence, as at the top of the Studio.
  const told = answered('VOIX : Une vidéo.\n\nUn phare dans la tempête, la caméra recule. Puis la mer.', {
    ...video,
    call: call({}),
  });
  // Its line said already, words came after it: nothing more on top of it but what it waits for.
  assert.deepEqual(told.said, ['Une vidéo.', 'La vidéo attend votre accord.']);
  const plain = answered('Un phare dans la tempête, la caméra recule. Puis la mer.', { ...video, call: call({}) });
  assert.deepEqual(plain.said, ['Un phare dans la tempête, la caméra recule.', 'La vidéo attend votre accord.']);
});
test('lot 7 · « Je prépare l’image. » then nothing that says it again; what it teaches is said', () => {
  const said = [],
    turn = voiceTurn({ say: text => said.push(text) }),
    image = { tool: 'create_image', workflowName: 'Krea 2', call: { function: { name: 'create_image' } } };
  turn.next();
  turn.called('create_image');
  turn.ended({ ...image, autoAllow: true });
  turn.close();
  assert.deepEqual(said, ['Je prépare l’image.', 'Une image avec Krea 2.'], '« Je lance l’image. » taught nothing');
  const waits = [],
    other = voiceTurn({ say: text => waits.push(text) });
  other.next();
  other.called('create_image');
  other.ended({ ...image, autoAllow: false });
  assert.deepEqual(waits, ['Je prépare l’image.', 'Une image avec Krea 2.', 'L’image attend votre accord.']);
  // Without its name said first, it is said that it starts.
  assert.deepEqual(answered('', { ...image, autoAllow: true }).said, ['Une image avec Krea 2.', 'Je lance l’image.']);
});
test('lot 7 · a film: the words of the model only, then that it waits', () => {
  const film = { kind: 'film', call: { function: { name: 'make_film', arguments: '{}' } } };
  assert.deepEqual(answered('', film).said, ['Le film attend votre accord.']);
  assert.deepEqual(answered('Un film de voyage en trois plans au bord de la mer.', film).said, [
    'Un film de voyage en trois plans au bord de la mer.',
    'Le film attend votre accord.',
  ]);
  assert.deepEqual(answered('VOIX : Trois plans.\n\nUn film de voyage.', film).said, [
    'Trois plans.',
    'Le film attend votre accord.',
  ]);
});
test('lot 7 · the pages asked alone, never a request that names one', () => {
  const asked = {
    'Ouvre la bobine.': 'bobine',
    'Va dans le studio.': 'studio',
    'Retourne au chat.': 'chat',
    'Montre les archives.': 'library',
    'Montre-moi la Bobine, s’il te plaît.': 'bobine',
    'Moodix, ouvre le studio.': 'studio',
    'Reviens au chat.': 'chat',
    // As the dictation wrote them (outil/banc-nav.mjs).
    'Retournons chat.': 'chat',
    'bas dans le chat.': 'chat',
    'Pass à la bobine.': 'bobine',
  };
  for (const [text, page] of Object.entries(asked)) assert.equal(pageAsked(text), page, text);
  for (const text of [
    'J’aimerais faire une vidéo avec beaucoup de séquences.',
    'Ouvre la bobine et fais un film de trois plans.',
    'Dans le studio, fais une image d’un chat.',
    'Montre-moi une image du chat de la voisine.',
    'Va dans la forêt avec la caméra.',
    'La bobine.',
    '',
  ])
    assert.equal(pageAsked(text), '', text);
  assert.equal(PAGE_SAID.bobine, 'Voici la Bobine.');
});
test('(0.6.558) « Montre-moi le chat » is the animal of a take: a request, as phrases of its kind', () => {
  // (Relecture A4) It opened the page Chat, « Voici le Chat. », and the request never left.
  for (const text of [
    'Montre-moi le chat.',
    'Regarde le chat.',
    'Affiche le chat.',
    'Montre-moi une bobine de fil.',
    'Le studio de Paul.',
    'Montre-moi le studio de Paul.',
    'Regarde la bobine de fil.',
  ])
    assert.equal(pageAsked(text), '', text);
  for (const [text, page] of [
    ['Va au chat.', 'chat'],
    ['Retourne dans le chat.', 'chat'],
    ['Ouvre le chat.', 'chat'],
    ['Montre-moi la bobine.', 'bobine'],
    ['Regarde le studio.', 'studio'],
  ])
    assert.equal(pageAsked(text), page, text);
});
test('D8 · the short answers, never a noise written by the dictation', () => {
  for (const text of ['Oui.', 'oui', 'Non.', 'Ok.', 'vas-y', 'D’accord.', "d'accord."])
    assert.equal(shortAnswer(text), true, text);
  for (const text of ['Oh.', 'Hmm.', 'Buzzy.', 'Oui, mais plus tard.', ''])
    assert.equal(shortAnswer(text), false, text);
});
