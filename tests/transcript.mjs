import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';
import {
  BOBINE_NOTE,
  COPIES_SETTLED,
  FAILED_NOTE,
  FAILED_SETTLED,
  STUDIO_LINE,
  STUDIO_NOTE,
  AGENT_TOOLS,
  callNote,
  creationFailed,
  isCreation,
  mediaOfCall,
  conversationTitle,
  lastExchange,
  refusedLine,
  settledNotes,
  spokenText,
} from '../public/transcript.mjs';
import * as chatVideos from '../public/chat-videos.mjs';
import { imageReference } from '../public/reference-tokens.mjs';
import { leavingQuestion } from '../public/detached-takes.mjs';
import { pasParti } from '../public/chat/remettre.mjs';
import { beforeSending } from '../public/model-ready.mjs';
import { withoutCopies } from '../public/session-copies.mjs';

const call = (name, id = 'c1') => ({ id, type: 'function', function: { name, arguments: '{}' } });
const result = (content, id = 'c1') => ({ role: 'tool', tool_call_id: id, content: JSON.stringify(content) });

test('a call the model wrote as text is not read back from the history', () => {
  const leaked =
    '<tool_call> <function=create_video> <parameter=prompt> A ghost ship </parameter> </function> </tool_call>';
  assert.equal(spokenText(leaked), '');
  assert.equal(spokenText('Je lance la vidéo.\n\n' + leaked), 'Je lance la vidéo.');
  assert.equal(spokenText('Voici.\n<function=create_image>{"prompt":"x"}'), 'Voici.');
  assert.equal(spokenText('Voici. [TOOL_CALLS]create_image[ARGS]{"prompt":"x"}'), 'Voici.');
  assert.equal(spokenText('La marque [TOOL_CALLS] annonce un appel.'), 'La marque [TOOL_CALLS] annonce un appel.');
  // A reply may quote the tags: only what is unmistakably a call is cut.
  const quoted = 'La balise `<tool_call>` entoure un appel.';
  assert.equal(spokenText(quoted), quoted);
  assert.equal(spokenText(''), '');
  assert.equal(spokenText(undefined), '');
  for (const example of [
    'Exemple : `<tool_call>{"name":"test"}</tool_call>`.',
    'Exemple :\n````xml\n<tool_call>\n<function=test>\n```\n````',
    'Exemple :\n~~~xml\n<function=test>\n~~~',
  ]) {
    const reply = example + '\nLa suite.';
    assert.equal(spokenText(reply), reply);
    assert.equal(spokenText(reply + '\n' + leaked), reply);
  }
});

test('a generation that left no media is told in the user’s words, not the model’s', () => {
  assert.equal(
    callNote(call('create_video'), result({ status: 'error', message: 'Génération arrêtée.' })),
    'Vidéo : génération non aboutie (Génération arrêtée).',
  );
  assert.equal(
    callNote(
      call('create_image'),
      result({
        status: 'denied',
        message: 'L’utilisateur a refusé cette génération. Ne réessaie pas sans nouvelle demande.',
      }),
    ),
    // Declined: nothing is left of it (16/11); « Annuler » of a card has its line drawn by app.js.
    '',
  );
  assert.equal(
    callNote(call('upscale'), result({ status: 'cancelled', message: 'L’utilisateur a arrêté cette génération…' })),
    'Agrandissement : génération arrêtée avant la fin.',
  );
  // The image of a character Moodix AI made, seen and declined by the user.
  assert.equal(
    callNote(
      call('replace_character'),
      result({ status: 'cancelled', message: 'L’utilisateur a annulé…', character_image: { output: 'image-1' } }),
    ),
    'Remplacement annulé à la vérification du personnage.',
  );
  // Stopped before any result was kept, or a result that belongs to another call.
  assert.equal(callNote(call('create_audio'), undefined), 'Son : génération interrompue.');
  assert.equal(
    callNote(call('extend_video'), result({ status: 'success' }, 'other')),
    'Suite de la vidéo : génération interrompue.',
  );
  assert.equal(callNote(call('old_verb'), result({ status: 'error' })), 'Génération : génération non aboutie.');
});

test('a creation that failed is told apart, read back: not one stopped, declined, made, or sent back to the model', () => {
  const ratee = result({ status: 'error', message: 'La mémoire vidéo a manqué.', note: 'La génération a échoué.' });
  assert.equal(creationFailed(call('create_image'), ratee), 'La mémoire vidéo a manqué.');
  assert.equal(creationFailed(call('refilm_video'), result({ status: 'error' })), 'La génération a échoué.');
  assert.equal(creationFailed(call('generate_image'), ratee), 'La mémoire vidéo a manqué.');
  for (const other of [
    result({ status: 'cancelled', message: 'Génération arrêtée.' }),
    result({ status: 'error', message: 'Génération arrêtée.' }),
    result({ status: 'denied' }),
    result({ status: 'success', run_id: 'r1' }),
    result({ status: 'error', message: '…', note: 'Appel refusé avant toute génération. Corrige les arguments.' }),
    result({ status: 'error' }, 'other'),
    undefined,
  ])
    assert.equal(creationFailed(call('create_image'), other), null);
  for (const name of ['shell', 'make_film', 'mark_takes', 'local_read_output']) assert.equal(creationFailed(call(name), ratee), null, name);
  assert.deepEqual(
    ['create_image', 'create_video', 'refilm_video', 'create_audio', 'create_object', 'upscale'].map(name => mediaOfCall(call(name))),
    [undefined, 'video', 'video', 'audio', 'object', undefined],
  );
});
test('nothing is said of a call whose result is shown or explained right after', () => {
  // The media itself is shown.
  assert.equal(callNote(call('create_image'), result({ status: 'success', run_id: 'r1' })), '');
  // The model then says why nothing was generated, or puts its plan to the user.
  assert.equal(callNote(call('create_video'), result({ status: 'nothing_generated', message: '…' })), '');
  assert.equal(callNote(call('create_video'), result({ status: 'waiting_for_user', message: '…' })), '');
});

test('looking at an earlier creation or at a resource leaves nothing in the reply: the trace says it', () => {
  for (const name of ['local_read_output', 'local_read_resource'])
    for (const status of ['loaded', 'already_loaded', 'nothing_generated'])
      assert.equal(callNote(call(name), result({ status, run_id: 'r1' })), '');
  assert.equal(callNote(call('local_read_output'), undefined), '');
});

test('un appel de l’agent n’est jamais pris pour une création : la page connaît les mêmes outils que le serveur', async () => {
  const serveur = await readFile(new URL('../rust/crates/moodix-store/src/messages.rs', import.meta.url), 'utf8'),
    noms = [...serveur.match(/OUTILS_D_AGENT[^[]*\[&?s?t?r?\]?[^[]*\[([^\]]*)\]/)[1].matchAll(/"(\w+)"/g)].map(nom => nom[1]);
  assert.ok(noms.length > 10);
  assert.deepEqual([...AGENT_TOOLS].sort(), noms.sort());
  for (const nom of noms) assert.equal(callNote(call(nom), undefined), '', nom);
});

test('the last message the user wrote can be taken back, not one the application wrote', () => {
  const user = content => ({ role: 'user', content }),
    reply = { role: 'assistant', content: 'Voici.' };
  assert.equal(lastExchange([]), -1);
  assert.equal(lastExchange([user('bonjour'), reply]), 0);
  assert.equal(lastExchange([user('un'), reply, user('deux'), reply]), 2);
  // What the model is told between two tools is not a message of the user.
  assert.equal(lastExchange([user('un'), reply, { role: 'user', internal: true, content: 'note' }]), 0);
  // A message with an image: its text parts are read.
  assert.equal(
    lastExchange([
      user([
        { type: 'text', text: 'anime-la' },
        { type: 'image_url', file: 'a.png' },
      ]),
    ]),
    0,
  );
  // The buttons under a creation write their own message: nothing to edit or to send again.
  const id = 'e7e4ac1a-2bef-4c7f-adf8-fce2835dcdd6';
  assert.equal(lastExchange([user('un'), reply, user(`Upscale de la sortie ${id}.`), reply]), -1);
  assert.equal(lastExchange([user(`Interpolation de la sortie ${id} pour une vidéo plus fluide.`)]), -1);
  // A creation of the Studio came after it: taking the message back would take that away too.
  const studio = { role: 'user', internal: true, content: 'Studio · Vidéo : un renard\n\n(Créée dans le Studio.)' };
  assert.equal(lastExchange([user('un'), reply, studio, { role: 'assistant', content: '' }]), -1);
  assert.equal(lastExchange([studio, { role: 'assistant', content: '' }, user('plus long'), reply]), 2);
});

// (21/12) `busy`: what runs — 'answer' (Moodix AI answers in this conversation, its turn in the registry), 'creation' (a
// creation of the page, one at a time), 'elsewhere' (Moodix AI answers in another conversation only); false: nothing.
// `fichiers` : ce que dit chat/remettre.mjs des fichiers changés par la réponse qui partirait (vrai : elle le peut), et ce qui arrive
// dans la page pendant sa question ; sans lui, rien n'est demandé.
async function page(messages, { prompt = '', busy = false, yes = true, pendant = () => {}, bloque, fichiers, dictee = false, garde, refus } = {}) {
  const source = await readFile(new URL('../public/app.js', import.meta.url), 'utf8');
  const fields = { prompt: { value: prompt, focus() {} }, welcome: {}, messages: { replaceChildren() {} } };
  const done = [],
    debloquees = [],
    bloques = [];
  let enregistree = true;
  const context = {
    ...chatVideos,
    imageReference,
    lastExchange,
    withoutCopies,
    beforeSending,
    // The takes of the exchange taken back are said first (0.6.99); `yes`: the user's answer.
    leavingQuestion,
    // (`pendant` : ce qui arrive dans la page pendant que la question attend.)
    demander: async (titre, { mots }) => (done.push('question : ' + mots), pendant(context.state), yes),
    state: {
      conversationId: 'c1',
      messages,
      images: [],
      videos: [],
      status: { toolJob: busy === 'creation' ? { id: 'j1' } : null },
      config: { enginePath: 'moteur', modelPath: 'modele' },
      saveHistory: true,
      generating: Boolean(busy),
      turns: new Map(busy === 'answer' ? [['c1', {}]] : busy === 'elsewhere' ? [['c2', {}]] : []),
      // Le bloc d'un message resté sans réponse s'en va avec lui (chat/demandes/).
      demandes: { debloquer: id => debloquees.push(id), bloquee: id => bloques.some(([une]) => une === id) },
      dictation: { busy: () => dictee },
      ...(fichiers && { remises: { avantDePartir: async ({ depuis, geste }) => (done.push(`fichiers : ${geste} depuis ${depuis}`), fichiers(context)) } }),
    },
    DICTATING: 'La dictée n’a pas encore écrit son texte.',
    $: id => fields[id] ?? (fields[id] = { requestSubmit: () => done.push('envoi') }),
    notice: text => done.push('avis : ' + text),
    redessiner: () => done.push('affiche ' + context.state.messages.length),
    holderOf: () => context.state,
    noterGardee() {},
    readAgain: async id => void done.push('relit ' + id),
    openSettings: () => done.push('réglages'),
    settingsTabs: { select() {} },
    // (Ce que « Régénérer » renvoie : sendMessage a ses propres essais, tests/repartir.mjs.)
    sendMessage: async ({ refaire }) => void done.push('renvoie ' + (refaire.content[0].text ?? refaire.content)),
    // Nothing set aside beside it (0.6.90): « Régénérer » may begin.
    mayBeginBeside: () => true,
    bloquer: (id, raison) => bloques.push([id, raison.erreur]),
    // Le serveur : ce qu'il garde quand on repart d'un message (`garde` ; sinon, ce qui le précède), ce message le dernier.
    api: async (route, corps) => {
      done.push(route);
      if (route !== 'tours/modifier') return { json: async () => ({ tour: null, bloque }) };
      if (refus) throw refus;
      const restent = garde ?? context.state.messages.slice(0, lastExchange(context.state.messages));
      return { json: async () => ({ conversation: { id: corps.conversationId, revision: 8, messages: [...restent, corps.message] } }) };
    },
    shownHere: id => id === 'c1',
    // The line of a message waiting in the box (0.6.103), drawn by the page.
    unsentNote() {},
    turnActions() {},
    renderAttachments() {},
    updateControls() {},
    contextMeter: { schedule() {} },
    persistConversation: async () => (done.push('enregistre'), enregistree),
  };
  // The functions that read a saved message back, or see one without an answer, then the one under test.
  const whole = name => source.slice(source.indexOf(name), source.indexOf('\n}', source.indexOf(name)) + 2);
  runInNewContext(
    whole('function savedUser(') +
      whole('function remettreDansLaSaisie(') +
      whole('const resteSeul =').split('\n')[0] + '\n' +
      whole('async function sansReponse(') +
      source.slice(source.indexOf('async function takeBack('), source.indexOf('function assistantMessage(')) +
      // (21/12) The registry of turns (busyHere, answering…).
      source.slice(source.indexOf('function beginTurn('), source.indexOf('function beginWork(')) +
      ';this.takeBack=takeBack;this.sansReponse=sansReponse;',
    context,
  );
  return { ...context, fields, done, debloquees, bloques, gardeeAuServeur: oui => (enregistree = oui) };
}
const exchange = () => [
  { role: 'user', content: 'premier' },
  { role: 'assistant', content: 'un' },
  {
    role: 'user',
    content: [
      { type: 'text', text: 'second' },
      { type: 'image_url', file: 'a.png', view: '/a' },
    ],
  },
  { role: 'assistant', content: '', tool_calls: [{ id: 'c', function: { name: 'create_image' } }] },
  { role: 'tool', tool_call_id: 'c', content: '{"run_id":"r"}' },
];

test('un message resté sans réponse est dit une fois ; pas celui d’un bouton, ni pendant que Moodix répond', async () => {
  const seul = [{ role: 'user', content: 'Améliore le titre.' }],
    dits = async (messages, options) => {
      const { sansReponse, bloques } = await page(messages, options);
      await Promise.all([sansReponse('c1'), sansReponse('c1')]);
      return JSON.parse(JSON.stringify(bloques));
    };
  assert.deepEqual(await dits(seul), [['c1', 'Moodix n’a pas répondu.']]);
  // La raison que le serveur a gardée, même après un redémarrage.
  assert.deepEqual(await dits(seul, { bloque: { fin: { erreur: 'ChatGPT refuse la clé.', code: 'cle-refusee' } } }), [['c1', 'ChatGPT refuse la clé.']]);
  assert.deepEqual(await dits(seul, { busy: 'answer' }), []);
  assert.deepEqual(await dits([]), []);
  assert.deepEqual(await dits(exchange()), []);
  // Le bouton d'une prise écrit son propre message : il n'a rien à relancer ni à retirer.
  assert.deepEqual(await dits([{ role: 'user', content: 'Upscale de la sortie e7e4ac1a-2bef-4c7f-adf8-fce2835dcdd6.' }]), []);
});

test('« Modifier » puts the last message back in the message box and removes its reply', async () => {
  const { state, fields, done, debloquees, takeBack } = await page(exchange(), { prompt: 'déjà écrit' });
  await takeBack(false);
  assert.deepEqual(debloquees, ['c1']);
  assert.equal(state.messages.length, 2);
  assert.equal(fields.prompt.value, 'second\n\ndéjà écrit');
  assert.deepEqual(JSON.parse(JSON.stringify(state.images)), [
    { name: 'Image enregistrée 1', file: 'a.png', view: '/a' },
  ]);
  // Saved as a message still being written: reopened, it comes back as a draft.
  assert.equal(state.archiveSnapshot.incomplete, true);
  assert.equal(state.archiveSnapshot.messages.length, 3);
  assert.equal(state.archiveSnapshot.messages.at(-1).role, 'user');
  // Its reply had an image: said first, in the user's words (0.6.99).
  assert.deepEqual(done, [
    'question : Cette réponse a 1 image : elle quittera la conversation et restera dans les Archives.',
    'tours/modifier',
    'affiche 2',
  ]);
  assert.equal(state.revisions.get('c1'), 8);
});

test('« Régénérer » sends the same message again, unless another one is being written', async () => {
  const again = await page(exchange());
  await again.takeBack(true);
  // Rien ne quitte la page, ni la saisie n'est touchée, avant que le serveur ait pris la demande.
  assert.deepEqual([again.fields.prompt.value, again.state.messages.length], ['', 5]);
  assert.deepEqual(again.done.slice(1), ['renvoie second']);
  assert.match(again.done[0], /^question : Cette réponse a 1 image/);
  const writing = await page(exchange(), { prompt: 'autre chose' });
  await writing.takeBack(true);
  assert.equal(writing.state.messages.length, 5, 'nothing is removed');
  assert.equal(writing.fields.prompt.value, 'autre chose');
  assert.match(writing.done[0], /^avis : Envoyez ou effacez/);
});

test('nothing is taken back while a reply or a generation is running', async () => {
  for (const busy of ['answer', 'creation']) {
    const { state, done, takeBack } = await page(exchange(), { busy });
    await takeBack(true);
    assert.equal(state.messages.length, 5, busy);
    assert.match(done[0], /^avis : Attendez la fin/, busy);
  }
});

test('(21/12) a reply of another conversation does not hold « Régénérer » here: each conversation its own', async () => {
  const { done, takeBack } = await page(exchange(), { busy: 'elsewhere' });
  await takeBack(true);
  assert.deepEqual(done.slice(1), ['renvoie second']);
});

test('« Modifier » and « Régénérer » say first the takes that would leave with the reply; « Non » changes nothing (0.6.99)', async () => {
  for (const resend of [false, true]) {
    const kept = await page(exchange(), { prompt: resend ? '' : 'déjà écrit', yes: false });
    await kept.takeBack(resend);
    assert.equal(kept.state.messages.length, 5, 'nothing is taken back');
    assert.equal(kept.state.archiveSnapshot, undefined, 'nothing is saved');
    assert.equal(kept.fields.prompt.value, resend ? '' : 'déjà écrit');
    assert.deepEqual(kept.done, [
      'question : Cette réponse a 1 image : elle quittera la conversation et restera dans les Archives.',
    ]);
  }
  // Une réponse commencée pendant que la question attendait : « oui » n'enlève plus rien.
  const tard = await page(exchange(), { pendant: state => state.turns.set('c1', {}) });
  await tard.takeBack(false);
  assert.equal(tard.state.messages.length, 5);
  assert.match(tard.done.at(-1), /^avis : Attendez la fin/);
  // A reply of words alone leaves without a question.
  const words = await page([
    { role: 'user', content: 'premier' },
    { role: 'assistant', content: 'un' },
  ]);
  await words.takeBack(false);
  assert.deepEqual(words.done, ['tours/modifier', 'affiche 0']);
});

test('les fichiers changés par la réponse : demandés en dernier, avant que rien ne parte ; renoncé, rien ne change', async () => {
  const IMAGES = 'question : Cette réponse a 1 image : elle quittera la conversation et restera dans les Archives.';
  for (const [resend, geste, apres] of [[true, 'refaire', ['renvoie second']], [false, 'ecrit', ['tours/modifier', 'affiche 2']]]) {
    const parti = await page(exchange(), { fichiers: () => true });
    await parti.takeBack(resend);
    assert.deepEqual(parti.done, [IMAGES, `fichiers : ${geste} depuis 2`, ...apres]);
    const renonce = await page(exchange(), { fichiers: () => false });
    await renonce.takeBack(resend);
    assert.deepEqual([renonce.done, renonce.state.messages.length, renonce.state.archiveSnapshot, renonce.fields.prompt.value, renonce.debloquees], [[IMAGES, `fichiers : ${geste} depuis 2`], 5, undefined, '', []]);
  }
});

test('ce qui refusait déjà le geste passe avant : rien n’est demandé sur les fichiers', async () => {
  for (const [plus, avis] of [
    [{ busy: 'answer' }, /^avis : Attendez la fin/],
    [{ busy: 'creation' }, /^avis : Attendez la fin/],
    [{ dictee: true }, /^avis : La dictée/],
    [{ prompt: 'autre chose' }, /^avis : Envoyez ou effacez/],
    [{ yes: false }, /^question : Cette réponse a 1 image/],
  ]) {
    const { done, state, takeBack } = await page(exchange(), { ...plus, fichiers: () => true });
    await takeBack(true);
    assert.equal(done.length, 1);
    assert.match(done[0], avis);
    assert.equal(state.messages.length, 5);
  }
});

test('la page a continué sous la question des fichiers : rien ne part, et ce qui y a été ajouté reste', async () => {
  // Une réponse commence.
  const occupee = await page(exchange(), { fichiers: ({ state }) => (state.turns.set('c1', {}), true) });
  await occupee.takeBack(false);
  assert.match(occupee.done.at(-1), /^avis : Attendez la fin/);
  assert.equal(occupee.state.messages.length, 5);
  // Une image jointe d'ailleurs : elle ne part pas avec le message renvoyé ; reprendre le message la garde.
  const jointe = ({ state }) => (state.images.push({ name: 'croquis.png' }), true),
    refaire = await page(exchange(), { fichiers: jointe });
  await refaire.takeBack(true);
  assert.match(refaire.done.at(-1), /^avis : Envoyez ou effacez/);
  assert.equal(refaire.state.messages.length, 5);
  const modifier = await page(exchange(), { prompt: 'déjà écrit', fichiers: jointe });
  await modifier.takeBack(false);
  assert.equal(modifier.fields.prompt.value, 'second\n\ndéjà écrit');
  assert.deepEqual(Array.from(modifier.state.images, image => image.name), ['Image enregistrée 1', 'croquis.png']);
});

// (Ce qui reste d'une conversation dont on repart : rust/crates/moodix-boucle/src/conduite/repartir/essais.rs.)
test('la page montre ce que le serveur garde, tel quel : la note d’une remise, la fin d’un programme', async () => {
  const garde = [
      ...exchange().slice(0, 2),
      { role: 'user', internal: true, content: 'Note from Moodix, not written by the user: the user undid…' },
      { role: 'user', internal: true, content: '<moodix_program>\nx\n</moodix_program>' },
    ],
    { state, takeBack } = await page(exchange(), { garde });
  await takeBack(false);
  assert.deepEqual([...state.messages], garde);
  assert.deepEqual([state.archiveSnapshot.messages.length, state.archiveSnapshot.incomplete], [5, true]);
  assert.equal(state.archiveSnapshot.messages.at(-1).internal, undefined, 'le message repris reste le dernier');
});

test('« Modifier » refusé par le serveur : rien ne bouge, c’est dit ; changée ailleurs, la conversation est relue', async () => {
  for (const [refus, apres] of [
    [new Error('Moodix ne répond pas.'), ['avis : Moodix ne répond pas.']],
    [Object.assign(new Error('Changée ailleurs.'), { stale: true }), ['avis : Changée ailleurs.', 'relit c1']],
  ]) {
    const { state, fields, done, debloquees, takeBack } = await page(exchange(), { refus, prompt: 'déjà écrit' });
    await takeBack(false);
    assert.deepEqual(done.slice(1), ['tours/modifier', ...apres]);
    assert.deepEqual([state.messages.length, state.archiveSnapshot, fields.prompt.value, state.preparing, debloquees.length], [5, undefined, 'déjà écrit', false, 0]);
  }
});

test('ce qui n’est encore que dans la page va d’abord au serveur ; il ne peut pas l’y mettre : rien ne part', async () => {
  for (const [resend, geste] of [[true, ['renvoie second']], [false, ['tours/modifier', 'affiche 2']]])
    for (const garde of [true, false]) {
      const une = await page(exchange());
      une.state.historyDirty = true;
      une.gardeeAuServeur(garde);
      await une.takeBack(resend);
      assert.deepEqual(une.done.slice(1), ['enregistre', ...(garde ? geste : [])]);
      if (!garde) assert.equal(une.state.messages.length, 5);
    }
});

test('« Régénérer » quand rien ne peut partir : la réponse reste, et ce qui manque est dit', async () => {
  const occupe = await page(exchange());
  occupe.state.sendHeld = true;
  await occupe.takeBack(true);
  assert.match(occupe.done.join(), /^avis : Attendez la fin/);
  const sans = await page(exchange());
  sans.state.config = {};
  await sans.takeBack(true);
  assert.match(sans.done.join(' ; '), /^avis : Choisissez votre LLM .* ; réglages$/);
  for (const { state } of [occupe, sans]) assert.equal(state.messages.length, 5);
});

test('le message resté dans la saisie se reconnaît, même quand une note de Moodix est la dernière', () => {
  const NOTE = { role: 'user', internal: true, content: 'Note from Moodix, not written by the user: x' },
    AVIS = { role: 'user', internal: true, content: '<moodix_program>\nx\n</moodix_program>' },
    vous = { role: 'user', content: 'Encore' },
    un = [{ role: 'user', content: 'Un' }, { role: 'assistant', content: 'Un.' }];
  for (const notes of [[], [NOTE], [AVIS], [NOTE, AVIS]])
    assert.equal(pasParti({ incomplete: true, messages: [...un, ...notes, vous] }, [...un, ...notes]), vous);
  // Entier, il n'attend pas ; encore dans le fil, sans réponse, il n'est pas dans la saisie.
  assert.equal(pasParti({ incomplete: false, messages: [...un, vous] }, un), null);
  assert.equal(pasParti({ incomplete: true, messages: [...un, vous] }, [...un, vous]), null);
  assert.equal(pasParti(null, un), null);
});

test('a title begun in the Studio is named without the words added for the model, even cut short', () => {
  const line = 'Studio · Image : un renard dans la neige';
  // Titles keep 120 characters: the note cut anywhere, even right after its parenthesis.
  for (const cut of [0, 1, 5, 30, STUDIO_NOTE.length - 1, STUDIO_NOTE.length])
    assert.equal(conversationTitle(line + '\n\n' + STUDIO_NOTE.slice(0, cut)), 'un renard dans la neige', String(cut));
  // Other words in parentheses are the user's.
  assert.match(conversationTitle(line + '\n\n(une précision)'), /^un renard dans la neige\s+\(une précision\)$/);
});

test('a conversation is named by its words; a creation of the Studio by its prompt alone', () => {
  assert.equal(conversationTitle('Studio · Vidéo : un renard\n\n' + STUDIO_NOTE), 'un renard');
  assert.equal(conversationTitle('Studio · Image : caca'), 'caca');
  assert.equal(conversationTitle('Studio · Son : \n\n' + STUDIO_NOTE), '', 'no prompt: no name');
  assert.equal(conversationTitle('Studio · Image : un lac\n\n' + STUDIO_NOTE.slice(0, 12)), 'un lac');
  assert.equal(conversationTitle('Bonjour, Studio · Image : rien'), 'Bonjour, Studio · Image : rien');
  // (0.6.180) A take asked in the Bobine is written so for the model (« Bobine · Vidéo : … », with its own
  // note): read as a line of the Studio is, its prompt alone names the conversation.
  const take = 'Bobine · Vidéo : He raises his eyes.';
  assert.deepEqual([STUDIO_LINE.test(take), STUDIO_LINE.test('Studio · Vidéo : un renard'), STUDIO_LINE.test('Bobine : un renard')], [true, true, false]);
  assert.equal(conversationTitle(take + '\n\n' + BOBINE_NOTE), 'He raises his eyes.');
  assert.equal(conversationTitle(take + '\n\n' + BOBINE_NOTE.slice(0, 20)), 'He raises his eyes.');
  assert.notEqual(BOBINE_NOTE, STUDIO_NOTE);
  // (0.6.555) An object in 3D of the Studio (its real trial of 01/12): named by its words, never its note.
  assert.equal(conversationTitle('Studio · Objet 3D : Objet 3D · #ref1\n\n' + STUDIO_NOTE), 'Objet 3D · #ref1');
  assert.equal(conversationTitle(undefined), '');
});

test('(0.6.477) a creation made with boxes names its conversation by its caption, never by its JSON', async () => {
  const { layoutPrompt, layoutSaid } = await import('../public/layout-boxes.mjs');
  const boxes = [
      { x: 0, y: 0, w: 0.5, h: 0.5, caption: 'A mountain.' },
      { x: 0.5, y: 0.5, w: 0.5, h: 0.5, caption: 'A hiker.' },
    ],
    prompt = layoutPrompt('Une affiche de voyage', boxes, { width: 1024, height: 1024 });
  // The line the model reads says its caption and how many boxes (app.js, runInStudio): the name is the caption.
  assert.equal(conversationTitle(`Studio · Image : ${layoutSaid(prompt)}\n\n${STUDIO_NOTE}`), 'Une affiche de voyage');
  assert.equal(conversationTitle(`Studio · Image : ${prompt}\n\n${STUDIO_NOTE}`), 'Une affiche de voyage');
  // The prompt alone, as the Studio names a conversation begun for it (onWork).
  assert.equal(conversationTitle(prompt), 'Une affiche de voyage');
});

test('the consigne of a creation that failed is for the message it failed in, not for the next ones', () => {
  const failed = { role: 'tool', tool_call_id: 'c1', content: JSON.stringify({ status: 'error', message: 'La carte graphique n’a pas assez de mémoire.', note: FAILED_NOTE }) },
    asked = { role: 'user', content: 'prolonge cette vidéo' },
    call = { role: 'assistant', content: '', tool_calls: [{ id: 'c1', type: 'function', function: { name: 'extend_video', arguments: '{}' } }] };
  // While its message is answered (the model explains, its tools off), it reads the consigne whole.
  const during = [asked, call, failed];
  assert.deepEqual(settledNotes(during), during);
  // What the application adds for the model in that message is not the user writing again.
  const looking = [...during, { role: 'user', internal: true, content: 'Voici les copies réduites…' }];
  assert.deepEqual(settledNotes(looking), looking);
  // The user writes again: « no tool is left, write no call » is no longer said; what failed, and
  // what to do when asked to make it again, still are.
  const after = settledNotes([...during, { role: 'user', content: 'test' }]),
    kept = JSON.parse(after[2].content);
  assert.equal(kept.note, FAILED_SETTLED);
  assert.equal(kept.message, 'La carte graphique n’a pas assez de mémoire.');
  assert.doesNotMatch(after[2].content, /Aucun outil|sans écrire d’appel/);
  assert.match(kept.note, /refais le même appel d’outil/);
  assert.equal(failed.content.includes('Aucun outil'), true, 'the history itself is left as it was');
  assert.deepEqual([after[0], after[1], after[3]], [asked, call, { role: 'user', content: 'test' }]);
  // Any other result is left alone; nothing to read, nothing to settle.
  const done = { role: 'tool', tool_call_id: 'c2', content: JSON.stringify({ status: 'success', note: 'Image générée.' }) };
  assert.deepEqual(settledNotes([asked, done, asked]), [asked, done, asked]);
  assert.deepEqual(settledNotes([]), []);
});

test('a creation that lacked a file is told when read back: its message is never an empty bubble (0.6.339)', () => {
  // As sendMessage keeps it, its card (« Il manque un fichier · Vidéo · LTX 2.5 ») gone with the page.
  const lacking = workflow => ({
    status: 'missing_file',
    ...(workflow ? { workflow } : {}),
    message: 'Il manque un fichier à ce workflow : l’application propose de le télécharger, puis renvoie la demande.',
  });
  assert.equal(
    callNote(call('create_video'), result(lacking('LTX 2.5'))),
    'Vidéo : il manque un fichier à LTX 2.5, rien n’a été généré.',
  );
  assert.equal(callNote(call('create_audio'), result(lacking())), 'Son : il manque un fichier, rien n’a été généré.');
});

test('the copies an analysis showed are said gone once their turn is over, never announced again (0.6.342)', () => {
  const asked = { role: 'user', content: 'Un renard dans la neige' },
    made = [call('create_image'), result({ status: 'success', run_id: 'r1' })],
    exchange = [asked, { role: 'assistant', content: '', tool_calls: [made[0]] }, made[1]],
    announced = 'Voici les copies réduites des sorties du workflow, dans le même ordre. Les originaux affichés…',
    picture = { type: 'image_url', image_url: { url: 'data:image/png;base64,AAA' } },
    looking = { role: 'user', internal: true, content: [{ type: 'text', text: announced }, picture] },
    // As the page keeps it after its turn (app.js, archiveMessages) and the disk (lib/history.mjs): no copy.
    kept = { role: 'user', internal: true, content: [{ type: 'text', text: announced }] },
    analysed = { role: 'assistant', content: 'Le renard est net.' },
    next = { role: 'user', content: 'Et en hiver ?' };
  // In its turn, the model reads it whole, its copy with it.
  const during = [...exchange, looking, analysed];
  assert.deepEqual(settledNotes(during), during);
  // At the next message, what is left of it says the copies are gone; nothing else changes.
  const after = settledNotes([...exchange, kept, analysed, next]);
  assert.deepEqual(after[3], { role: 'user', internal: true, content: COPIES_SETTLED });
  assert.deepEqual([...after.slice(0, 3), after[4], after[5]], [...exchange, analysed, next]);
  // A video looked at (its frames announced first), the same.
  const frames = { ...kept, content: [{ type: 'text', text: 'Vidéo : les images suivantes sont… ' + announced }] };
  assert.equal(settledNotes([...exchange, frames, analysed, next])[3].content, COPIES_SETTLED);
  // Its copy still there (a page of an earlier version): what it says is true, it stays.
  assert.deepEqual(settledNotes([...exchange, looking, analysed, next])[3], looking);
  // A creation of the Studio, a message without copies: never touched.
  const studio = { role: 'user', internal: true, content: 'Studio · Image : un renard\n\n' + STUDIO_NOTE };
  assert.deepEqual(settledNotes([studio, next])[0], studio);
});

test('(0.6.943) what Moodix AI asked about takes is said by its answer, never as a creation stopped', () => {
  const asked = (name, data) => {
    const made = { id: 'c1', type: 'function', function: { name, arguments: '{}' } };
    return callNote(made, data && { role: 'tool', tool_call_id: 'c1', content: JSON.stringify(data) });
  };
  const items = takes => takes.map(take => ({ take, understood: 'x' }));
  assert.equal(asked('confirm_remarks', { status: 'validated', items: items([7]) }), 'Remarques validées : prise 7.');
  assert.equal(asked('confirm_remarks', { status: 'validated', items: items([7, 9, 12]) }), 'Remarques validées : prises 7, 9 et 12.');
  assert.equal(asked('ask_between', { status: 'chosen', take: 9 }), 'Prise 9 choisie.');
  // Declined, left by a page that closed (closedCalls), or without any result.
  for (const left of [{ status: 'not_validated' }, { status: 'cancelled', unanswered: true }, null])
    assert.equal(asked('confirm_remarks', left), 'Remarques laissées sans suite.');
  for (const left of [{ status: 'not_chosen' }, { status: 'cancelled', unanswered: true }, null])
    assert.equal(asked('ask_between', left), 'Question laissée sans réponse.');
  // (0.6.944) A mark it set, or took off.
  const marked = (takes, mark, more) => asked('mark_takes', { status: 'marked', takes, mark, ...more });
  assert.equal(marked([2], 'favorite'), 'Prise 2 ajoutée aux favoris.');
  assert.equal(marked([2, 5], 'favorite', { removed: true }), 'Prises 2 et 5 retirées des favoris.');
  assert.equal(marked([2], 'like'), '« J’aime » posé sur la prise 2.');
  assert.equal(marked([2, 5, 7], 'dislike', { removed: true }), '« Je n’aime pas » retiré des prises 2, 5 et 7.');
  assert.equal(asked('mark_takes', null), 'Avis laissé comme il était.');
  // Sent back to the model before the user saw anything: the line of any call sent back.
  const refused = { status: 'error', message: 'items doit donner…', note: 'Appel refusé avant toute génération. Corrige…' };
  for (const name of ['confirm_remarks', 'mark_takes']) assert.equal(asked(name, refused), 'Moodix AI a revu sa demande.');
});

test('un appel de l’agent relu ne se dit pas « génération interrompue »', () => {
  const appel = { id: 'call_0', function: { name: 'shell', arguments: '{"command":"npm test"}' } };
  assert.equal(callNote(appel, { role: 'tool', tool_call_id: 'call_0', content: '(no output, exit code 0, 0.1 s)' }), '');
  assert.equal(callNote({ ...appel, function: { name: 'write' } }, undefined), '');
  // (23/12) Une maquette non plus : relue, elle passait pour une création laissée sans réponse.
  assert.equal(isCreation({ ...appel, function: { name: 'preview' } }), false);
  // Un rangement non plus.
  assert.equal(callNote({ ...appel, function: { name: 'move' } }, { role: 'tool', tool_call_id: 'call_0', content: 'Moved all 3.' }), '');
  assert.equal(isCreation({ ...appel, function: { name: 'move' } }), false);
  // Le plan de travail du modèle non plus : il se montre à part.
  assert.equal(callNote({ ...appel, function: { name: 'todowrite' } }, { role: 'tool', tool_call_id: 'call_0', content: 'Todos cleared' }), '');
  // Une création sans résultat le dit toujours.
  assert.equal(callNote({ id: 'c', function: { name: 'create_image' } }, undefined), 'Image : génération interrompue.');
});
