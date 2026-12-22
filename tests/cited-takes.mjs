import test from 'node:test';
import assert from 'node:assert/strict';
import { gestesDesPrises } from '../public/chat/creations/gestes.mjs';
import { prisesDuFil } from '../public/chat/creations/prise.mjs';
import { citedIn, forgetCitedTakes, MOST, setupCitedTakes } from '../public/cited-takes.mjs';
import { leBouton, poserPage } from './fixtures/page.mjs';

const takes = text => citedIn(text).map(item => (item.kind === 'take' ? item.number : '#ref' + item.number));

test('a reply names takes by their number and references by « #refN », in its order, each once', () => {
  assert.deepEqual(takes('Voici la prise 12, faite à partir de #ref4.'), [12, '#ref4']);
  assert.deepEqual(takes('PRISE 3 et Prise 7 ; la prise n° 9, la prise #10, take 11'), [3, 7, 9, 10, 11]);
  // Lists and ranges.
  assert.deepEqual(takes('Les prises 12, 14 et 15 sont prêtes.'), [12, 14, 15]);
  assert.deepEqual(takes('Les prises 3 à 5, puis la 8.'), [3, 4, 5]);
  assert.deepEqual(takes('prises 2-4 ou la prise 6'), [2, 3, 4, 6]);
  // Each once; at most a few.
  assert.deepEqual(takes('la prise 12… encore la prise 12, et #ref1 puis #ref1'), [12, '#ref1']);
  assert.equal(citedIn('prises 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11').length, MOST);
  // Not a take: another word, a number that comes first, a « prise » without its number.
  assert.deepEqual(takes('une emprise 3, 12 prises, une prise de vue en 9:16, #ref, #refX'), []);
  assert.deepEqual(takes(''), []);
});

test('a number that is a length, a format, a size, a count or a day is not a take; a verb is not « take »', () => {
  // The verb, not the noun.
  assert.deepEqual(takes('La caméra takes 3 seconds'), []);
  assert.deepEqual(takes('It takes 5 steps'), []);
  // A definition, a format.
  assert.deepEqual(takes('une prise 4K'), []);
  assert.deepEqual(takes('une prise 16:9'), []);
  assert.deepEqual(takes('une prise 1080p, une prise 3,5 mm, une prise 3D'), []);
  // What follows a take is not always another take.
  assert.deepEqual(takes('La prise 12 - 16:9, 6 s'), [12]);
  assert.deepEqual(takes('La prise 3, 6 secondes'), [3]);
  assert.deepEqual(takes('prise 5, 24 fps'), [5]);
  assert.deepEqual(takes('prise 3 ou 4 secondes'), [3]);
  assert.deepEqual(takes('la prise 3 au 12 mars'), [3]);
  assert.deepEqual(takes('Prise 4 – 1280 × 720'), [4]);
  assert.deepEqual(takes('La prise 12 - 2 personnages'), [12]);
  // Not across a line: the dash of a list under it.
  assert.deepEqual(takes('Voici la prise 3\n- 2 personnages'), [3]);
  assert.deepEqual(takes('Voici la prise 3\r\n- 2 personnages'), [3]);
  assert.deepEqual(takes('les prises 3,\n4 personnages'), [3]);
  // After one take, a comma then a number that a word follows is a count, not another take.
  assert.deepEqual(takes('la prise 3, 2 personnages'), [3]);
  assert.deepEqual(takes('La prise 3, 3 plans et un travelling.'), [3]);
  assert.deepEqual(takes('take 3, 2 characters'), [3]);
  assert.deepEqual(takes('la prise 3, 4, 2 personnages'), [3, 4]);
  assert.deepEqual(takes('la prise 3, 4 et plus'), [3]);
  // A list plainly one: another number joined after it, or nothing more on its line.
  assert.deepEqual(takes('la prise 3, 4 et 7'), [3, 4, 7]);
  assert.deepEqual(takes('prise 3, 4'), [3, 4]);
  assert.deepEqual(takes('la prise 3, 4.'), [3, 4]);
  assert.deepEqual(takes('(prise 3, 4) puis la suite'), [3, 4]);
  assert.deepEqual(takes('la prise 3, 4, 7 ou 9'), [3, 4, 7, 9]);
  assert.deepEqual(takes('la prise 3, 4\npersonnages'), [3, 4]);
  // A take named after the comma is one, whatever follows; several takes are a list already.
  assert.deepEqual(takes('la prise 3, la 4 est plus nette'), [3, 4]);
  assert.deepEqual(takes('la prise 3, prise 4 ensuite'), [3, 4]);
  assert.deepEqual(takes('les prises 3, 4 sont prêtes'), [3, 4]);
  // Still takes.
  assert.deepEqual(takes('la prise 12'), [12]);
  assert.deepEqual(takes('les prises 3 à 5'), [3, 4, 5]);
  assert.deepEqual(takes('prises 3, 4 et 7'), [3, 4, 7]);
  assert.deepEqual(takes('prise 3 et 4'), [3, 4]);
  assert.deepEqual(takes('PRISE 12'), [12]);
  assert.deepEqual(takes('#ref4'), ['#ref4']);
  assert.deepEqual(takes('take 3 and take 5'), [3, 5]);
  assert.deepEqual(takes('prises 3-5'), [3, 4, 5]);
  assert.deepEqual(takes('prises 3 – 5'), [3, 4, 5]);
  // Words that only begin like a unit or a month; a full stop, a comma, an apostrophe after the number.
  assert.deepEqual(takes('La prise 3 s’ouvre, la prise 4 se termine, la prise 5 mais pas la prise 6.'), [3, 4, 5, 6]);
  assert.deepEqual(takes('la prise 7 minimale, la prise 8 secondaire, la prise 9 parfaite'), [7, 8, 9]);
});

test('code is not read: a block between fences, a word between backticks', () => {
  assert.deepEqual(takes('Voici la prise 2.\n```json\n{ "note": "prise 12, #ref4" }\n```\nEt la prise 3.'), [2, 3]);
  assert.deepEqual(takes('Le réglage `prise 9` et `#ref2`, puis la prise 4.'), [4]);
  // A block still being written (no closing fence yet).
  assert.deepEqual(takes('La prise 5.\n```\nprise 6'), [5]);
  // Nothing joins over a piece of code.
  assert.deepEqual(takes('prises 3, `x` 4'), [3]);
});

const run = (id, take, extra = {}) => ({
  id,
  mediaType: 'image',
  prompt: 'Un phare ' + take,
  outputs: [{ take, width: 768, height: 1344, originalUrl: `/media/${id}`, thumbUrl: `/thumb/${id}` }],
  ...extra,
});
const tick = () => new Promise(resolve => setTimeout(resolve, 0));

/** The page, and the takes cited drawn by the frames of the thread (chat/creations/prise.mjs), as in app.js. */
function page(t, options) {
  const { corps } = poserPage(t),
    // The frames keep their format in a property of their style.
    create = document.createElement;
  document.createElement = name => {
    const element = create(name);
    element.style.setProperty = (key, value) => (element.style[key] = value);
    return element;
  };
  const api = async route => {
      throw new Error('No request expected: ' + route);
    },
    cited = setupCitedTakes({
      poserLaPrise: prisesDuFil({ api, ouvrir: () => assert.fail('opened as a take of the thread'), poserLesGestes: gestesDesPrises({ api, agir() {}, versStudio() {} }) }),
      project: () => 'p1',
      references: () => [],
      viewOutput: () => {},
      ...options,
    });
  /** A reply in the thread. */
  const reply = () => {
    const message = document.createElement('div'),
      body = document.createElement('div');
    message.append(body);
    corps.append(message);
    return { body, message };
  };
  return { cited, reply };
}
const strip = view => view.message.querySelector('.citees');
/** The name written in each frame. */
const labels = view => strip(view)?.children.map(item => item.querySelector('.creation-nom').textContent);
const picture = item => item.querySelector('img').src;

test('under a reply, the takes it names small, at their format; a click opens one; read once, not at each piece', async t => {
  let loads = 0,
    runs = [run('a', 12), run('b', 14, { mediaType: 'video', outputs: [{ take: 14, originalUrl: '/media/b' }] }), run('c', 3, { mediaType: 'audio' })];
  const opened = [],
    { cited, reply } = page(t, {
      load: async () => (loads++, runs),
      references: () => [{ reference: 4, name: 'phare.png', previewUrl: '/ref/4', id: 'r4' }],
      viewOutput: (record, index, blob, around) => opened.push([record.id, index, around.list().map(item => item.id), around.at()]),
    });
  const view = reply();
  cited.show(view, 'Je prépare la prise 12');
  // The project read first.
  assert.ok(!view.cited);
  await tick();
  assert.equal(loads, 1);
  const row = strip(view);
  assert.equal(view.message.children[1], row, 'under the words');
  assert.equal(row.getAttribute('aria-label'), 'Prises citées dans cette réponse');
  assert.deepEqual(labels(view), ['Prise 12']);
  const [first] = row.children;
  assert.equal(picture(first), '/thumb/a');
  assert.equal(first.style['--ratio'], (768 / 1344).toFixed(4));
  assert.deepEqual([first.getAttribute('aria-label'), first.querySelector('img').alt], ['Prise 12 · Image', 'Un phare 12']);
  // Small: it leads to the Studio, none of its gestures under it.
  assert.deepEqual(first.querySelector('.creation-gestes').querySelectorAll('button').map(button => button.getAttribute('aria-label')), ['Ouvrir dans le Studio']);
  // The reply goes on: the same pictures are not drawn again, the project not read again.
  cited.show(view, 'Je prépare la prise 12 pour vous');
  assert.equal(row.children[0], first);
  // It names more: a clip, a sound, a reference, a take the project does not have.
  cited.show(view, 'La prise 12, la prise 14, la prise 3, #ref4 et la prise 99.');
  await tick();
  assert.deepEqual(labels(view), ['Prise 12', 'Prise 14', 'Prise 3', '#ref4']);
  assert.equal(loads, 2, 'read again once for the number it did not know');
  const [, clip, sound, reference] = row.children;
  assert.deepEqual([clip.querySelector('video').getAttribute('src'), clip.querySelector('video').getAttribute('preload')], ['/media/b', 'metadata']);
  assert.equal(clip.style['--ratio'], (16 / 9).toFixed(4));
  assert.ok(sound.querySelector('.creation-son'));
  assert.equal(sound.querySelector('.creation-nom use').getAttribute('href'), '#k-son');
  assert.equal(reference.balise, 'figure');
  assert.equal(picture(reference), '/ref/4');
  assert.equal(reference.getAttribute('aria-label'), '#ref4 · phare.png');
  // A take opened, ‹ › through those of this reply.
  leBouton(clip, 'Voir en grand : Prise 14').click();
  assert.deepEqual(opened, [['b', 0, ['a', 'b', 'c'], 1]]);
  // The missing number is not asked again at each piece of the reply.
  cited.show(view, 'La prise 12, la prise 14, la prise 3, #ref4 et la prise 99. Fin.');
  await tick();
  assert.equal(loads, 2);
  // A reply that names nothing: no row.
  cited.show(view, 'Rien à montrer.');
  assert.equal(strip(view), null);
  assert.equal(view.cited, null);
});

test('a take made since the project was read is found by reading it again', async t => {
  let runs = [run('a', 12)];
  const { cited, reply } = page(t, { load: async () => runs });
  cited.show(reply(), 'la prise 12');
  await tick();
  runs = [run('b', 13), run('a', 12)];
  const after = reply();
  cited.show(after, 'Voici la prise 13.');
  await tick();
  assert.deepEqual(labels(after), ['Prise 13']);
});

test('a conversation of another project opened while the first project is being read: its takes are read for it', async t => {
  let here = 'p1';
  const reads = [],
    { cited, reply } = page(t, {
      // Each read answers when the test says so.
      load: () => new Promise(resolve => reads.push({ project: here, resolve })),
      project: () => here,
    });
  const first = reply();
  cited.show(first, 'la prise 12');
  assert.deepEqual(reads.map(read => read.project), ['p1']);
  // The other project, before the answer: a read of its own (its numbers waited 8 s for nothing).
  here = 'p2';
  const second = reply();
  cited.show(second, 'la prise 12 et la prise 7');
  assert.deepEqual(reads.map(read => read.project), ['p1', 'p2']);
  // The same project asked again meanwhile: no third read.
  cited.show(second, 'la prise 12 et la prise 7.');
  assert.equal(reads.length, 2);
  // The answer of the first project comes late: its take 12 is not that of this conversation.
  reads[0].resolve([run('a', 12)]);
  await tick();
  assert.equal(labels(second), undefined);
  assert.equal(labels(first), undefined);
  reads[1].resolve([run('b', 12), run('c', 7)]);
  await tick();
  assert.deepEqual(labels(second), ['Prise 12', 'Prise 7']);
  assert.equal(picture(strip(second).children[0]), '/thumb/b');
  // Back to the first project at once: its numbers are asked again, not held back as asked in vain.
  here = 'p1';
  cited.show(first, 'la prise 12');
  assert.deepEqual(reads.map(read => read.project), ['p1', 'p2', 'p1']);
  reads[2].resolve([run('a', 12)]);
  await tick();
  assert.equal(picture(strip(first).children[0]), '/thumb/a');
});

test('forgotten (a conversation opened again), a take deleted since is no longer drawn', async t => {
  let runs = [run('a', 12), run('b', 13)],
    loads = 0;
  const { cited, reply } = page(t, { load: async () => (loads++, runs) });
  const before = reply();
  cited.show(before, 'Les prises 12 et 13.');
  await tick();
  assert.deepEqual(labels(before), ['Prise 12', 'Prise 13']);
  // Take 13 deleted in the Pellicule; without forgetting, it is still drawn from what was read.
  runs = [run('a', 12)];
  const stale = reply();
  cited.show(stale, 'Les prises 12 et 13.');
  await tick();
  assert.deepEqual(labels(stale), ['Prise 12', 'Prise 13']);
  assert.equal(loads, 1);
  // The conversation opened again: read again, the take gone is not shown.
  cited.forget();
  const after = reply();
  cited.show(after, 'Les prises 12 et 13.');
  assert.equal(labels(after), undefined);
  await tick();
  assert.equal(loads, 2);
  assert.deepEqual(labels(after), ['Prise 12']);
  // A take deleted while the conversation stays open (the Sortie of the Studio says so to every set
  // of the page): the next reply reads the project again.
  runs = [];
  forgetCitedTakes();
  const later = reply();
  cited.show(later, 'La prise 12.');
  assert.equal(labels(later), undefined);
  await tick();
  assert.equal(loads, 3);
  assert.equal(labels(later), undefined);
});

test('(0.6.528) an object in 3D named by a reply: its picture, never its GLB; said « Objet 3D »', async t => {
  forgetCitedTakes();
  const object = run('o', 21, {
      mediaType: 'object',
      outputs: [{ take: 21, originalUrl: '/media/o.glb', pictureUrl: '/picture/o', thumbUrl: '' }],
    }),
    { cited, reply } = page(t, { load: async () => [object], project: () => 'p3' }),
    view = reply();
  cited.show(view, 'Voici la prise 21.');
  await tick();
  const [tile] = strip(view).children;
  assert.equal(picture(tile), '/picture/o');
  assert.ok(tile.tous().every(element => element.src !== '/media/o.glb'));
  assert.equal(tile.getAttribute('aria-label'), 'Prise 21 · Objet 3D');
  forgetCitedTakes();
});

test('une réponse ne répète pas en vignettes les prises qu’elle a faites elle-même (22/12) ; au message suivant, elles se citent', async t => {
  const runs = [run('a', 12), run('b', 13)],
    { cited, reply } = page(t, { load: async () => runs });
  const faite = reply(),
    cadre = document.createElement('div');
  cadre.dataset.prise = 'a';
  faite.message.append(cadre);
  const view = reply();
  faite.message.className = view.message.className = 'message assistant';
  cited.show(view, 'Voici les prises 12 et 13.');
  await tick();
  assert.deepEqual(labels(view), ['Prise 13']);
  // Après votre message, la réponse suivante n'a rien fait : elle montre ce qu'elle nomme.
  const vous = document.createElement('div');
  vous.className = 'message user';
  view.message.parentElement.append(vous);
  const suite = reply();
  suite.message.className = 'message assistant';
  cited.show(suite, 'La prise 12 vous plaît-elle ?');
  await tick();
  assert.deepEqual(labels(suite), ['Prise 12']);
});
