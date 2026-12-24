import { planWords, studioResult } from './fixtures/contrats.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';
import * as sessionCopies from '../public/session-copies.mjs';
import * as chatVideos from '../public/chat-videos.mjs';
import * as transcript from '../public/transcript.mjs';
import { noeud } from '../public/composants/noeud.mjs';
import { estUnSousAgent } from '../public/chat/sous-agents.mjs';
import { estUneLecture, lecturesDuChat } from '../public/chat/lectures.mjs';
import { tourGarde } from '../public/chat/trace/appels.mjs';
import { traceDeReponse } from '../public/chat/trace/trace.mjs';
import { maquettesDuChat } from '../public/chat/apercu/maquettes.mjs';
import { placeVide } from '../public/chat/creations/cadres.mjs';
import { creationGardee } from '../public/chat/creations/relecture.mjs';
import { suitesDesCreations } from '../public/chat/creations/suites.mjs';
import { attendre, leBouton, poserPage } from './fixtures/page.mjs';
const call = {
  id: 'call_1',
  type: 'function',
  function: { name: 'create_image', arguments: '{"prompt":"cat"}' },
};
const source = await readFile(new URL('../public/app.js', import.meta.url), 'utf8');

/**
 * A conversation read back as the page draws it (app.js, renderTranscript), its replies made by the page itself.
 * `runs` : each take put back, with the answer it is in; `failures` : each creation that failed, and why.
 * (What each call kept is read by the real chat/creations/relecture.mjs; its drawing: tests/creations.mjs.)
 */
function readBack(t, messages, options = {}, outils = {}, { films = { relire: () => false, aSaPrise: () => false }, status = {}, versions = [] } = {}) {
  const { $ } = poserPage(t),
    runs = [],
    failures = [],
    // Chaque création relue, et si sa réponse la fait encore.
    relues = [],
    context = {
      ...sessionCopies,
      ...chatVideos,
      ...transcript,
      $,
      noeud,
      traceDeReponse,
      tourGarde,
      estUnSousAgent,
      estUneLecture,
      outilsDeTrace: () => ({ dire() {}, ...outils }),
      node: (tag, className, text) => Object.assign(document.createElement(tag), { className: className ?? '', textContent: text ?? '' }),
      placeVide,
      state: {
        conversationId: 'saved',
        status,
        lectures: lecturesDuChat({ api: async () => ({ json: async () => ({}) }) }),
        maquettes: maquettesDuChat({ api: async () => ({ json: async () => ({ versions }) }) }),
        creations: {
          relire({ view, appel, resultat, vivante }) {
            relues.push([appel.id, vivante]);
            const { etat, prises, erreur, forme } = creationGardee(appel, resultat);
            for (const run of prises) runs.push({ article: view.article, run });
            if (etat === 'ratee') failures.push([{ callId: appel.id, mediaType: forme.media }, erreur]);
            return Boolean(etat);
          },
        },
        // (Aucun film ici, sauf donné : film-du-chat.mjs.)
        films,
      },
      savedUser: message => ({ text: message.content, images: [], videos: [] }),
      userMessage() {},
      renderText: (element, text) => (element.textContent = text),
      lostCloud() {},
      citedTakes: { show() {} },
    },
    piece = (from, to) => source.slice(source.indexOf(from), source.indexOf(to));
  runInNewContext(
    piece('function assistantMessage(', '/** The creations of the project of the conversation open') +
      // (Les appels qui se font encore, le fil relu, et ce que chaque appel a donné sous les mots de sa réponse.)
      piece('const quiSeFont = ', '/**\n * (0.6.746, relecture 2, D-2)'.replaceAll('\n', source.includes('\r\n') ? '\r\n' : '\n')) +
      ';this.draw=renderTranscript;',
    context,
  );
  const views = context.draw(messages, false, options);
  return { views, runs, failures, relues, replies: $('messages').children };
}
/** What a reply shows, in its order: its words, and the line of what it does. */
const shown = reply =>
  reply.children
    .filter(child => !child.hidden && child.textContent && (child.classList.contains('message-body') || child.classList.contains('etape')))
    .map(child => child.textContent);
/** The lines of its trace, opened. */
function lines(reply) {
  const [head, trace] = reply.children;
  if (trace.hidden) head.click();
  return trace.children.map(line => ['verbe', 'objet', 'bout'].map(part => line.querySelector('.ligne-' + part).textContent).join(' · '));
}

test('restoring repeated model call IDs associates each generation with its following result', t => {
  const messages = [
    { role: 'assistant', content: '', tool_calls: [call] },
    { role: 'tool', tool_call_id: call.id, content: JSON.stringify({ run_id: 'first' }) },
    { role: 'assistant', content: '', tool_calls: [call] },
    { role: 'tool', tool_call_id: call.id, content: JSON.stringify({ run_id: 'second' }) },
  ];
  assert.deepEqual(readBack(t, messages).runs.map(made => made.run), ['first', 'second']);
  assert.deepEqual(readBack(t, [messages[0], messages[2], messages[3]]).runs.map(made => made.run), ['second']);
});

test('restored generations share a response until the next real user message', t => {
  const { replies, runs } = readBack(t, [
    { role: 'user', content: 'Two pictures' },
    ...[1, 2].flatMap(index => [
      { role: 'assistant', content: index === 1 ? 'Plan before generation' : '', tool_calls: [call] },
      { role: 'tool', tool_call_id: call.id, content: JSON.stringify({ run_id: 'run' + index }) },
      { role: 'user', internal: true, content: 'Compressed analysis' },
    ]),
    { role: 'assistant', content: 'Done' },
    { role: 'user', content: 'Another image' },
    { role: 'assistant', content: '', tool_calls: [call] },
    { role: 'tool', tool_call_id: call.id, content: JSON.stringify({ run_id: 'run3' }) },
    // Several images made in one call (its `series`), the last of which failed: those made come back.
    { role: 'user', content: 'Three more' },
    { role: 'assistant', content: '', tool_calls: [call] },
    {
      role: 'tool',
      tool_call_id: call.id,
      content: JSON.stringify({
        status: 'partial',
        images: [{ status: 'success', run_id: 'run4' }, { status: 'success', run_id: 'run5' }, { status: 'error' }],
      }),
    },
  ]);
  assert.equal(replies.length, 3);
  assert.equal(runs[0].article, runs[1].article);
  assert.notEqual(runs[1].article, runs[2].article);
  assert.deepEqual(runs.map(made => made.run), ['run1', 'run2', 'run3', 'run4', 'run5']);
  assert.deepEqual(shown(replies[0]), ['Plan before generation', 'Done']);
});

test('(22/12) les plans d’un film, que le serveur écrit aussi dans la conversation, n’y laissent aucun bloc vide', t => {
  const plan = id => [
      { role: 'user', internal: true, content: `Bobine · Vidéo : ${id}` },
      { role: 'assistant', content: '', tool_calls: [{ ...call, id, function: { name: 'create_video', arguments: '{"prompt":"x"}' } }] },
      { role: 'tool', tool_call_id: id, content: JSON.stringify({ status: 'success', run_id: id }) },
    ],
    films = { relire: ({ appel }) => appel.function.name === 'make_film', aSaPrise: (talkId, ligne) => /^Bobine/.test(ligne?.content ?? '') },
    film = { ...call, function: { name: 'make_film', arguments: '{}' } },
    messages = [
      { role: 'user', content: 'Un film' },
      { role: 'assistant', content: '', tool_calls: [film] },
      { role: 'tool', tool_call_id: call.id, content: '{}' },
      ...plan('p1'),
      ...plan('p2'),
      { role: 'user', content: 'Merci' },
      { role: 'assistant', content: 'De rien.' },
    ];
  const { replies } = readBack(t, messages, {}, {}, { films });
  assert.equal(replies.length, 2);
  assert.deepEqual(shown(replies[1]), ['De rien.']);
});

test('(22/12) la création que sa réponse fait encore est laissée à son tour ; lancée à la main, elle se relit, même en train de se faire', t => {
  const messages = [
      { role: 'user', internal: true, content: 'Studio · Image : Un phare' },
      { role: 'assistant', content: '', tool_calls: [call] },
      { role: 'tool', tool_call_id: call.id, content: JSON.stringify({ status: 'queued' }) },
    ],
    relues = (options, status) => readBack(t, messages, options, {}, { status }).relues;
  assert.deepEqual(relues({ live: { creation: { call } } }), [[call.id, true]]);
  assert.deepEqual(relues({ live: { attente: { call } } }), [[call.id, true]]);
  // Quittée puis rouverte pendant qu'elle se faisait, la conversation la sautait : son cadre et sa prise manquaient.
  assert.deepEqual(relues({}, { toolJob: { callId: call.id } }), [[call.id, false]]);
});

// (0.6.551) Brought on screen only where it steals nothing.
test('(0.6.551) what a turn makes comes on screen only where it steals nothing (mayLead)', async () => {
  const text = source.replace(/\r\n/g, '\n'),
    from = text.indexOf('function mayLead('),
    helpers = text.slice(from, text.indexOf('\n}', from) + 2);
  const settings = { open: false },
    document = { activeElement: null },
    state = { view: 'chat', conversationId: 'c', studio: { accepts: name => name !== 'make_film' } },
    context = {
      state,
      document,
      $: id => (id === 'settings' ? settings : null),
      shownHere: id => state.conversationId === id,
      spokenText: words => words,
    };
  runInNewContext(helpers + '\nthis.mayLead = mayLead;', context);
  // From the Chat or the Studio of its conversation it comes on screen; never elsewhere.
  assert.equal(context.mayLead('c'), true);
  state.view = 'studio';
  assert.equal(context.mayLead('c'), true);
  assert.equal(context.mayLead('other'), false, 'another conversation shown');
  for (const view of ['bobine', 'archives', 'models']) {
    state.view = view;
    assert.equal(context.mayLead('c'), false, view);
  }
  state.view = 'chat';
  settings.open = true;
  assert.equal(context.mayLead('c'), false, 'the settings open');
  settings.open = false;
  // Something being typed in a field: it waits there (an empty field steals nothing).
  document.activeElement = { matches: () => true, value: 'Non, plutôt' };
  assert.equal(context.mayLead('c'), false);
  document.activeElement = { matches: () => true, value: ' ' };
  assert.equal(context.mayLead('c'), true);
  // Its result read again shows its receipt.
  assert.equal(JSON.parse(studioResult('{"status":"success","run_id":"r"}')).studio, true);
  assert.equal(studioResult('{"status":"denied"}'), '{"status":"denied"}');
  // Its words: a real plan stays; « here is the video » and nothing do not.
  const plan = 'Voici la vidéo que je propose : l’éléphant marche vers la caméra pendant cinq secondes, puis lève sa trompe, et la lumière baisse doucement sur la savane. Cela vous convient ?';
  assert.equal(planWords(plan), plan);
  for (const wrong of ['', '  ', 'Voici la vidéo de l’éléphant dansant.', 'Here is your video!', 'La vidéo est prête, regardez-la.'])
    assert.match(planWords(wrong, true), /^Voici ce que je propose : le Studio montre/);
});

test('(21/12) a picture sent says its number in the project, never its place in the message', async () => {
  const node = (tag, className = '', textContent = '') => ({
      tag,
      className,
      textContent,
      children: [],
      append(...items) {
        this.children.push(...items);
      },
      setAttribute() {},
    }),
    context = { node, state: {}, $: () => node('div'), markReferences: body => body, vignette: img => img };
  const from = source.indexOf('function userMessage(');
  runInNewContext(source.slice(from, source.indexOf('/**', from)) + '\nthis.userMessage = userMessage;', context);
  const article = context.userMessage('Mélange #ref5 et #ref2.', [{ url: 'a', ref: '#ref5' }, { url: 'b', ref: '#ref2' }, { url: 'c' }]);
  assert.deepEqual(
    article.children[0].children.map(figure => figure.children.map(child => child.textContent || child.tag)),
    [['img', '#ref5'], ['img', '#ref2'], ['img']],
  );
});

const shell = (id, command) => ({ id, type: 'function', function: { name: 'shell', arguments: JSON.stringify({ command }) } });

test('(23/12) une maquette relue reprend sa place, sous les mots du message qui l’a montrée en dernier', async t => {
  const montre = (id, version) => ({ genre: 'montre', ms: 40, resume: 'a.html', appel: id, apercu: { etat: 'affichee', nom: 'a.html', numero: version, version, largeur: 1280, hauteur: 800, defauts: 0 } }),
    appel = id => ({ id, type: 'function', function: { name: 'preview', arguments: '{"path":"a.html"}' } }),
    { replies, failures } = readBack(
      t,
      [
        { role: 'user', content: 'Une page.' },
        { role: 'assistant', content: 'La voici.', tool_calls: [appel('un')], etapes: [montre('un', 1)] },
        { role: 'tool', tool_call_id: 'un', content: 'a.html (version 1, 1280x800) is shown to the user.' },
        { role: 'assistant', content: 'Je corrige.', tool_calls: [appel('deux')], etapes: [montre('deux', 2)] },
        { role: 'tool', tool_call_id: 'deux', content: 'a.html (version 2, 1280x800) is shown to the user.' },
        { role: 'assistant', content: 'C’est fait.', etapes: [], bilan: { ms: 900 } },
      ],
      {},
      {},
      { versions: [1, 2].map(numero => ({ numero, version: numero, nom: 'a.html', chemin: 'C:\\a.html', images: { '1280x800': '/image/' + numero } })) },
    );
  await attendre();
  const suite = replies[0].children.filter(child => /message-body|maquettes/.test(child.className) && child.textContent).map(child => (/maquettes/.test(child.className) ? child.querySelector('.maquette-nom').textContent : child.textContent));
  assert.deepEqual(suite, ['La voici.', 'Je corrige.', 'Maquette · a.html · v2', 'C’est fait.']);
  assert.deepEqual(failures, []);
});

test('(24/12) une lecture de fichiers relue : son bloc au bout de sa réponse, et la réponse à sa fin est une autre', t => {
  const messages = [
      { role: 'user', content: 'Le total ?' },
      { role: 'assistant', content: '', tool_calls: [{ id: 'lit', type: 'function', function: { name: 'ask_each_file', arguments: '{}' } }] },
      { role: 'tool', tool_call_id: 'lit', content: 'Reading 1 has started: 11 files, in the background.' },
      { role: 'assistant', content: 'Je lis.', bilan: { ms: 6000 } },
      { role: 'user', content: 'Un mot à mon comptable.' },
      { role: 'assistant', content: 'Bonjour.', bilan: { ms: 4000 } },
      { role: 'user', internal: true, suite: true, content: '<moodix_reading number="1">\nThe reading is over.\n</moodix_reading>' },
      { role: 'assistant', content: 'Le total est de 12 €.', bilan: { ms: 41_000 } },
    ],
    suite = reponse => reponse.children.filter(un => !un.hidden && /message-body|lecture/.test(un.className) && (un.textContent || un.className === 'lecture')).map(un => (un.className === 'lecture' ? un.querySelector('.lecture-carres').children.length : un.textContent)),
    { replies, failures } = readBack(t, messages);
  assert.deepEqual(replies.map(suite), [['Je lis.', 11], ['Bonjour.'], ['Le total est de 12 €.']]);
  assert.deepEqual(replies.map(reponse => reponse.querySelector('.tete-duree').textContent), ['6 s', '4 s', '41 s']);
  assert.deepEqual(failures, []);
  // Sa réponse s'écrit encore : le bloc est tout au bout, après l'étape qui se fait ; les mots suivants viennent au-dessus.
  const enCours = readBack(t, messages.slice(0, 3), { live: {} }).replies[0];
  assert.equal(enCours.children.at(-1).className, 'lecture');
});

test('(21/12) a conversation read back keeps in its trace each step its agent ran, with what it did; its words stay alone in the thread', t => {
  const { replies, failures } = readBack(t, [
    { role: 'user', content: 'Où sont mes images ?' },
    { role: 'assistant', content: 'Je cherche.', tool_calls: [shell('a', 'find . -name "*.png"')] },
    { role: 'tool', tool_call_id: 'a', content: './a.png' },
    { role: 'assistant', content: 'Encore une.', tool_calls: [shell('b', 'rm a.png'), shell('c', 'ls')] },
    { role: 'tool', tool_call_id: 'b', content: 'Error: the user did not allow this shell call (execute). Do not retry it unchanged.' },
    { role: 'tool', tool_call_id: 'c', content: 'a.png' },
    {
      role: 'assistant',
      content: 'Fini.',
      // (Une création ratée dans la même réponse, avec des mots : sa carte d'échec quand même.)
      tool_calls: [{ id: 'd', type: 'function', function: { name: 'create_video', arguments: '{}' } }],
      etapes: [
        { genre: 'commande', ms: 3200, resume: 'find . -name "*.png"' },
        { genre: 'commande', ms: 0, resume: 'rm a.png', issue: 'refuse' },
        { genre: 'commande', ms: 400, resume: 'ls' },
      ],
      bilan: { ms: 9000 },
    },
    { role: 'tool', tool_call_id: 'd', content: JSON.stringify({ status: 'error', message: 'La mémoire a manqué.' }) },
  ]);
  assert.equal(replies.length, 1);
  const [reply] = replies;
  assert.deepEqual(shown(reply), ['Je cherche.', 'Encore une.', 'Fini.'], 'folded: its words');
  assert.equal(reply.querySelector('.tete-duree').textContent, '9 s');
  assert.deepEqual(lines(reply), ['Lancé · find . -name "*.png" · 3 s', 'Lancer · rm a.png · Refusé', 'Lancé · ls · < 1 s']);
  // Each opens on what it did; the one refused does not.
  const [found, refused, listed] = reply.children[1].children;
  found.querySelector('button').click();
  listed.querySelector('button').click();
  assert.deepEqual([found, listed].map(line => line.querySelector('.puits').textContent), ['$ find . -name "*.png"./a.png', '$ lsa.png']);
  assert.equal(refused.querySelector('button').disabled, true);
  // Sa création ratée : sa carte, ce qui a raté, et l'appel que « Relancer » redemandera.
  assert.deepEqual(JSON.parse(JSON.stringify(failures)), [[{ callId: 'd', mediaType: 'video' }, 'La mémoire a manqué.']]);
});

test('(21/12) read back while its turn goes on (the page reloaded), the turn goes on in that very answer', async t => {
  const { views, replies } = readBack(
      t,
      [
        { role: 'user', content: 'Où sont mes images ?' },
        { role: 'assistant', content: 'Encore.', tool_calls: [shell('b', 'npm test'), shell('c', 'ls')] },
        { role: 'tool', tool_call_id: 'b', content: 'ok 1' },
      ],
      { live: true },
      { lire: async id => ({ id, genre: 'commande', nom: 'shell', arguments: JSON.stringify({ command: 'ls' }), resultat: 'a.png' }) },
    ),
    { trace } = [...views.values()].at(-1),
    test = { genre: 'commande', ms: 900, resume: 'npm test', appel: 'b' },
    list = { genre: 'commande', ms: 0, resume: 'ls', appel: 'c' };
  trace.montrer([test], list, 900);
  assert.deepEqual(shown(replies[0]), ['Encore.', 'Lancels< 1 s'], 'what it does now, in the thread, once');
  // Its call has no result yet: it is under way, not stopped.
  assert.deepEqual(lines(replies[0]), ['Lancé · npm test · 1 s', 'Lance · ls · < 1 s']);
  assert.deepEqual(shown(replies[0]), ['Encore.'], 'its trace open: said there only');
  // Over: what it gave is read at the server, not from the conversation read on the way.
  trace.montrer([test, { ...list, ms: 400 }], null, 1300);
  await attendre();
  assert.deepEqual(lines(replies[0]), ['Lancé · npm test · 1 s', 'Lancé · ls · < 1 s']);
  assert.equal(replies[0].children[1].children[1].querySelector('.puits').textContent, '$ lsa.png');
  assert.equal(replies.length, 1);
});

test('« Refaire » a failed creation: at once, or asked under its frame since Moodix started again; « Modifier » asks first, in the Chat', async t => {
  poserPage(t);
  for (const [bouton, reproposed, expected] of [
    ['Refaire', false, false],
    ['Refaire', true, true],
    ['Modifier', false, true],
    ['Modifier', true, true],
  ]) {
    const sent = [],
      menees = [],
      { noter } = suitesDesCreations({
        api: async (route, content) => {
          sent.push([route, { ...content }]);
          return { json: async () => ({ call: { id: 'n' }, ...(reproposed ? { reproposed } : {}) }) };
        },
        notice: text => assert.fail(text),
        aLaMain: async made => (menees.push(made), {}),
      }),
      view = document.createElement('div'),
      place = placeVide();
    view.append(place);
    noter(place, 'La mémoire a manqué.', { appel: 'a', talkId: 'c1' });
    leBouton(view, bouton).click();
    await attendre();
    assert.deepEqual(sent, [['tools/again', { conversationId: 'c1', callId: 'a', remplace: true }]]);
    assert.deepEqual(
      menees.map(made => [made.talkId, made.montrer]),
      [['c1', expected]],
      JSON.stringify({ bouton, reproposed }),
    );
  }
});
