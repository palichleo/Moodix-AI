import test from 'node:test';
import assert from 'node:assert/strict';
import { MARK_TOOL, markRequest, markToolFor, markedTakes, markedText, marksAsked } from '../lib/marked-takes.mjs';
import { listedSources } from '../lib/listed-takes.mjs';
import { outputTool, outputToolFor, takesToRead } from '../lib/output-tools.mjs';

// (0.6.944) The favourites of the user and what they like or not, told to the chat model when they speak of them, and
// only then (lib/marked-takes.mjs). Its server: tests/model-wording.mjs; the Bobine: tests/arrange-prompt.mjs.
const user = content => ({ role: 'user', content }),
  asked = text => marksAsked([user(text)]),
  F = 'favorite',
  L = 'like',
  D = 'dislike';

test('what the user says of their favourites, of what they like and do not like is heard; a remark is none of it', () => {
  const said = {
    [F]: [
      'Montre-moi mes favoris',
      '[Dictée 0:08] Alors, mon favori, tu le refais de nuit',
      'Fais un film avec mes préférées',
      'Mets de la musique sur ma vidéo préférée',
      'reprends celle que je préfère',
      'prends mes coups de cœur',
      'Animate my favorite one',
      'use the starred takes',
    ],
    [L]: [
      'refais une image dans le style de celles que j’aime',
      "les images de renard que j'ai bien aimées",
      'toutes les prises « J’aime »',
      'ceux que j’ai likés',
      'celui qui me plaît',
      'celles qui m’ont plu',
      'make more like the ones I liked',
    ],
    [D]: [
      'oublie celles que je n’aime pas',
      'pas comme celles que j’aime pas',
      'les images que je n’ai pas aimées',
      'les prises « Je n’aime pas »',
      'celles qui ne me plaisent pas',
      'évite ce que je n’aime pas',
      'skip the images I don’t like',
    ],
    [[F, D]]: ['un film avec mes favoris, sans celles que je n’aime pas'],
    [[L, D]]: ['avec celles que j’aime, sans celles que j’aime pas'],
    [[F, L, D]]: ['Fais une image selon mes goûts', 'une image qui me plairait', 'tiens compte de mes avis'],
    '': [
      'j’aime bien cette image, refais-la plus sombre',
      'Je n’aime pas, recommence',
      'ce que j’aime pas, c’est le fond',
      '[Prise 12] Celle-là, j’aime bien. [Prise 13] Trop claire.',
      'il y a un truc que j’aime pas dans le ciel',
      'trop sombre à mon goût',
      'je préfère la 12',
      'favorise les plans larges',
      'quel est ton film préféré ?',
      'make it look like a painting',
      'un ciel étoilé au-dessus de la mer',
    ],
  };
  for (const [marks, texts] of Object.entries(said))
    for (const text of texts) assert.equal(asked(text).join(), marks, text);
  // As the page sends it: in parts, with pictures; never what the application wrote in their name.
  const parts = [
    { type: 'image_url', image_url: { url: 'data:' } },
    { type: 'text', text: 'comme mes favoris' },
  ];
  assert.deepEqual(marksAsked([user(parts)]), [F]);
  assert.deepEqual(marksAsked([user('Bonjour.'), { ...user('mes favoris'), internal: true }]), []);
  assert.deepEqual([marksAsked(undefined), marksAsked([])], [[], []]);
  // « Et les vidéos ? » goes on from the message before it, not from the one before that.
  const talk = [user('Montre-moi mes favoris'), { role: 'assistant', content: 'PRISE 4.' }, user('Et les vidéos ?')];
  assert.deepEqual(marksAsked(talk), [F]);
  assert.deepEqual(marksAsked([...talk, user('Merci, un phare maintenant.')]), []);
});

const take = (number, more = {}) => ({
  take: number,
  id: `${String(number).padStart(8, '0')}-0000-4000-8000-000000000000`,
  index: 0,
  conversationId: 'c1',
  mediaType: 'image',
  prompt: `Prompt ${number}.`,
  ...more,
});
const favorite = { favorite: true },
  liked = { opinion: 'like' },
  disliked = { opinion: 'dislike' };
const numbers = sections => sections.map(({ mark, takes, total }) => [mark, takes.map(item => item.take), total]);

test('the takes of a mark: the newest first, so many of each kind, each once, never one in the bin', () => {
  const takes = [
    take(1, favorite),
    take(2, { ...favorite, mediaType: 'video' }),
    take(3, { ...favorite, ...liked }),
    take(4, liked),
    take(5, disliked),
    take(6),
    take(7, { ...favorite, trashed: true }),
  ];
  assert.deepEqual(markedTakes(takes, []), []);
  assert.deepEqual(numbers(markedTakes(takes, [F])), [[F, [3, 2, 1], 3]]);
  assert.deepEqual(numbers(markedTakes(takes, [L])), [[L, [4, 3], 2]]);
  assert.deepEqual(numbers(markedTakes(takes, [F, L, D])), [
    [F, [3, 2, 1], 3],
    [L, [4], 1],
    [D, [5], 1],
  ]);
  // So many of each kind: a video older than many images is still there.
  assert.deepEqual(numbers(markedTakes(takes, [F], { per: 1 })), [[F, [3, 2], 3]]);
  // « Mes préférées » may be their « J'aime », when no take has a star; and the other way round.
  assert.deepEqual(numbers(markedTakes([take(4, liked), take(5)], [F])), [
    [F, [], 0],
    [L, [4], 1],
  ]);
  assert.deepEqual(numbers(markedTakes([take(4, favorite)], [L])), [
    [F, [4], 1],
    [L, [], 0],
  ]);
  assert.deepEqual(numbers(markedTakes([take(5, disliked)], [F])), [[F, [], 0]]);
});

test('what each model is told of them: their numbers, their prompt; none is said, and where there are some', () => {
  const sections = markedTakes([take(3, { ...favorite, ...liked, mediaType: 'video' }), take(5, disliked)], [F, L, D]);
  assert.equal(
    markedText(sections, { place: 'Voyage' }),
    '\n\n[What the user thinks of the takes of the project « Voyage », added by Moodix: the newest first, each with the ' +
      'prompt that made it. Favourites: PRISE 3 (video, liked too) "Prompt 3.". Liked: no take. Not liked: PRISE 5 (image) ' +
      '"Prompt 5.".]',
  );
  assert.equal(
    markedText(sections, { wording: 'rails' }),
    '\n\n[Avis de l’utilisateur sur ses prises de « Sans projet », ajoutés par Moodix : les plus récentes d’abord, avec le ' +
      'prompt qui a fait chacune. Favoris : PRISE 3 (vidéo, J’aime aussi) « Prompt 3. ». J’aime : aucune prise. Je n’aime ' +
      'pas : PRISE 5 (image) « Prompt 5. ». Nomme une prise par son numéro.]',
  );
  assert.equal(markedText([]), '');
  // None here: the projects that hold some, for « aucun favori » not to be said of them all.
  const none = markedTakes([take(1)], [F]),
    elsewhere = {
      favorite: [
        { name: 'Léonida', count: 4 },
        { name: 'Phare', count: 2 },
      ],
    };
  assert.match(
    markedText(none, { elsewhere }),
    /Favourites: no take \(4 in « Léonida », 2 in « Phare »; takes of another project cannot be used here\)\.\]$/,
  );
  const local = markedText(none, { wording: 'rails', place: 'Voyage', elsewhere });
  assert.match(
    local,
    /Favoris : aucune prise \(4 dans « Léonida », 2 dans « Phare » ; celles d’un autre projet ne servent pas ici\)\./,
  );
  // Many: said so, and their prompts share the room there is. Few: more of each is told.
  const long = 'A lighthouse on a cliff at dusk, "warm" light [35 mm], '.repeat(12),
    many = Array.from({ length: 40 }, (_, at) => take(at + 1, { ...favorite, prompt: long })),
    told = markedText(markedTakes(many, [F], { per: 8 }), { wording: 'rails' }),
    one = markedText(markedTakes([take(1, { ...favorite, prompt: long })], [F]));
  assert.match(
    told,
    /Favoris \(40 en tout, les plus récentes de chaque type ici\) : PRISE 40 \(image\) « A lighthouse/,
  );
  assert.equal(told.match(/PRISE \d+/g).length, 8);
  assert.ok(told.length < 2000 + 700, `${told.length} characters`);
  assert.ok(one.length > 400 && one.length < 600, `${one.length} characters`);
  assert.doesNotMatch(told + one, /35 mm\]|"warm"|00000001/);
});

test('the local model may pass and look at the takes it is told of, of another conversation too', () => {
  const runs = [{ id: take(50).id, outputs: [{ take: 50 }], parameters: {} }],
    old = take(2, { ...favorite, conversationId: 'c2' }),
    sound = take(3, { ...favorite, conversationId: 'c2', mediaType: 'audio' }),
    takes = [take(1, { conversationId: 'c2' }), old, sound, ...Array.from({ length: 40 }, (_, at) => take(at + 11))],
    messages = [user('Anime mes favoris')];
  // Too old to be among the latest listed, unless the message is told of it.
  assert.equal(
    listedSources({ runs, takes, messages }).takes.some(item => item.take === 2),
    false,
  );
  const listed = listedSources({ runs, takes, messages, marked: [2, 3] });
  assert.deepEqual(
    [2, 3].map(number => listed.takes.some(item => item.take === number)),
    [true, true],
  );
  // (A sound has nothing to look at.)
  assert.deepEqual(listed.read, [old]);
  // One of another conversation named by its number too; those of this conversation are read as they were.
  assert.deepEqual(listedSources({ runs, takes, messages: [user('Regarde la prise 1.')] }).read, [takes[0]]);
  assert.equal(listedSources({ runs, takes, messages: [user('Regarde la prise 50.')] }).read, undefined);
  const tool = outputToolFor(runs, listed.read);
  assert.deepEqual(tool.function.parameters.properties.takes.items.enum, [2, 50]);
  assert.match(tool.function.description, /^Look at takes of the project /);
  // A new conversation has none of its own, and the tool as it was without them.
  assert.deepEqual(outputToolFor([], listed.read).function.parameters.properties.takes.items.enum, [2]);
  assert.equal(outputToolFor([], []), null);
  assert.match(outputToolFor(runs).function.description, /^Look at takes of this conversation /);
  assert.equal(outputTool.function.name, 'local_read_output');
  // Read where it is: its conversation is said, for who reads it.
  assert.deepEqual(takesToRead({ takes: [2, 50] }, runs, { takes }), [
    { take: 2, runId: old.id, outputIndex: 0, mediaType: 'image', conversationId: 'c2' },
    { take: 50, runId: runs[0].id, outputIndex: 0, mediaType: 'image', workflowName: undefined },
  ]);
  assert.throws(() => takesToRead({ takes: [99] }, runs, { takes }), /La prise 99 n’existe pas dans ce projet/);
});

test('the tool that sets a mark is offered when the message asks for it, and only then', () => {
  for (const text of [
    'Mets la prise 2 dans mes favoris',
    'ajoute-la aux favoris',
    'mets-la en favori',
    'Retire la prise 4 de mes favoris',
    'Mets un « J’aime » à la prise 3',
    'mets « Je n’aime pas » sur la 5',
    'rajoute la 7 dans les favoris',
    'add take 2 to my favorites',
    'like la 3',
  ])
    assert.equal(markToolFor([user(text)])?.function.name, MARK_TOOL, text);
  for (const text of [
    'Montre-moi mes favoris',
    'Fais un film avec mes favoris',
    'Mets de la musique sur ma vidéo préférée',
    'ajoute de la neige à mon image préférée',
    'passe en revue mes favoris',
    'j’aime bien la 3',
  ])
    assert.equal(markToolFor([user(text)]), null, text);
  // Of the last message alone, what the user wrote.
  assert.equal(markToolFor([user('mets-la en favori'), user('Merci.')]), null);
  assert.equal(markToolFor([user('Merci.'), { ...user('mets-la en favori'), internal: true }]), null);
  assert.equal(markToolFor(undefined), null);
  const of = capable => markToolFor([user('mets-la en favori')], { capable }).function;
  assert.deepEqual(of(true).parameters, of(false).parameters);
  assert.notEqual(of(true).description, of(false).description);
});

test('a call of it: its takes found, what to change; a number that is none, or nothing to change, said to the model', () => {
  const takes = [
      take(1, favorite),
      take(2),
      take(3, { ...liked, conversationId: 'c2', index: 1 }),
      take(4, { trashed: true }),
    ],
    ask = args =>
      markRequest({ id: 'x', function: { name: MARK_TOOL, arguments: JSON.stringify(args) } }, takes, new Set([9]));
  const set = ask({ takes: [2, 3, 2], mark: 'favorite' });
  assert.deepEqual([set.kind, set.mark, set.remove, set.change], ['mark', 'favorite', false, { favorite: true }]);
  assert.deepEqual(set.takes, [
    { take: 2, id: take(2).id, index: 0, conversationId: 'c1' },
    { take: 3, id: take(3).id, index: 1, conversationId: 'c2', opinion: 'like' },
  ]);
  assert.deepEqual(ask({ takes: [1], mark: 'favorite', remove: true }).change, { favorite: false });
  assert.deepEqual(ask({ takes: [3], mark: 'dislike' }).change, { opinion: 'dislike' });
  assert.deepEqual(ask({ takes: [3], mark: 'like', remove: true }).change, { opinion: null });
  // One of them is already so: the others are still to change.
  assert.equal(ask({ takes: [1, 2], mark: 'favorite' }).takes.length, 2);
  for (const [args, said] of [
    [{ takes: [1], mark: 'favorite' }, /C’est déjà ainsi/],
    [{ takes: [2], mark: 'like', remove: true }, /C’est déjà ainsi/],
    [{ takes: [8], mark: 'like' }, /La prise 8 n’existe pas dans ce projet/],
    [{ takes: [4], mark: 'like' }, /La prise 4 n’existe pas dans ce projet/],
    [{ takes: [9], mark: 'like' }, /La prise 9 a été supprimée définitivement/],
    [{ takes: [], mark: 'like' }, /mark_takes demande/],
    [{ takes: ['2'], mark: 'like' }, /mark_takes demande/],
    [{ takes: [2], mark: 'love' }, /mark_takes demande/],
  ])
    assert.throws(
      () => ask(args),
      error => error.status === 400 && said.test(error.message),
      JSON.stringify(args),
    );
  assert.throws(() => markRequest({ function: { name: MARK_TOOL, arguments: '{' } }, takes), /mark_takes demande/);
});
