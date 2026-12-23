import assert from 'node:assert/strict';
import test from 'node:test';
import {
  AUTO_TIP,
  REASONS,
  automatic,
  blockModel,
  cardSize,
  generationPlace,
  gpuChoices,
  namedCards,
  placement,
  shareTip,
  sharedCards,
  shortCardName,
} from '../public/graphics-cards.mjs';
import { setupGraphicsCards } from '../public/graphics-cards-ui.mjs';

// Paramètres › Application › Cartes graphiques (claude_design/cartes-graphiques: maquette V3, Léo's prompt of 11/12).
const MIB = 1024 * 1024;
const RTX3090 = { id: 'GPU-3090', name: 'RTX 3090', memory: 24576 * MIB, computeCap: 8.6 },
  RTX4070 = { id: 'GPU-4070', name: 'RTX 4070 SUPER', memory: 12282 * MIB, computeCap: 8.9 },
  RTX4090 = { id: 'GPU-4090', name: 'RTX 4090', memory: 24564 * MIB, computeCap: 8.9 },
  GTX1080 = { id: 'GPU-1080', name: 'GTX 1080 Ti', memory: 11264 * MIB, computeCap: 6.1 };
/** A LLM of `need` bytes: the groups of cards that hold them together are enough (0: nobody knows). */
const local = (gpuLayers = 999, need = 0) => {
  const known = [RTX3090, RTX4070, RTX4090, GTX1080],
    groups = Array.from({ length: 2 ** known.length - 1 }, (_, mask) => known.filter((_, rank) => (mask + 1) & (1 << rank)));
  const holds = group => group.reduce((sum, card) => sum + card.memory, 0) >= need;
  return { place: 'local', gpuLayers, enough: need ? groups.filter(holds).map(group => group.map(card => card.id)) : null };
};
const onCpu = { place: 'cpu', card: { available: true } };
const context = (gpus, llm = local(), dictation = onCpu) => ({ cards: namedCards(gpus), llm, dictation });
/** A line as a sentence: each segment, [x] chosen, [a] taken in Automatique, [g] greyed; its sign. */
const said = row =>
  row.name +
  ': ' +
  row.segments.map(item => item.label + (item.checked ? '[x]' : '') + (item.auto ? '[a]' : '') + (item.reason ? '[g]' : '')).join(' | ') +
  (row.note ? ` {${row.note.kind}}` : '');

test('the cards are named short, their memory in Go, identical ones numbered in their order, never told by their name', () => {
  assert.equal(shortCardName('NVIDIA GeForce RTX 4070 SUPER'), 'RTX 4070 SUPER');
  assert.equal(shortCardName('NVIDIA RTX A6000'), 'RTX A6000');
  assert.equal(cardSize(12282 * MIB), '12 Go');
  assert.equal(cardSize(24576 * MIB), '24 Go');
  assert.equal(cardSize(0), '');
  const twins = namedCards([
    { id: 'GPU-a', name: 'NVIDIA GeForce RTX 3090', memory: 24576 * MIB, computeCap: 8.6 },
    { id: 'GPU-b', name: 'RTX 4070 SUPER', memory: 12282 * MIB },
    { id: 'GPU-c', name: 'NVIDIA GeForce RTX 3090', memory: 24576 * MIB, computeCap: 8.6 },
    // No identifier, or one that is no identifier: not a card the page can name.
    { name: 'RTX 3060', memory: 12288 * MIB },
    { id: 'deux mots', name: 'RTX 3060', memory: 12288 * MIB },
  ]);
  assert.deepEqual(
    twins.map(card => [card.id, card.name, card.size, card.computeCap]),
    [
      ['GPU-a', 'RTX 3090 #1', '24 Go', 8.6],
      ['GPU-b', 'RTX 4070 SUPER', '12 Go', null],
      ['GPU-c', 'RTX 3090 #2', '24 Go', 8.6],
    ],
  );
  assert.deepEqual(namedCards(null), []);
});

test('the choices kept: Automatique by default, a card by its identifier with its name, nothing else', () => {
  assert.deepEqual(gpuChoices(), { generation: 'auto', llm: 'auto', dictation: 'auto', cards: {} });
  assert.deepEqual(gpuChoices({ generation: 'cpu', llm: 'all', dictation: '<script>', extra: 1, cards: [] }), {
    generation: 'cpu',
    llm: 'all',
    dictation: 'auto',
    cards: {},
  });
  // The name of a card chosen is kept with it (said where it is no longer there); those of cards not chosen go.
  assert.deepEqual(
    gpuChoices({
      generation: 'GPU-3090',
      llm: 'GPU-9999',
      cards: { 'GPU-3090': { name: ' RTX 3090 ', memory: 24576 * MIB }, 'GPU-4070': { name: 'RTX 4070 SUPER', memory: 1 } },
    }),
    {
      generation: 'GPU-3090',
      llm: 'GPU-9999',
      dictation: 'auto',
      cards: { 'GPU-3090': { name: 'RTX 3090', memory: 24576 * MIB }, 'GPU-9999': { name: 'Carte graphique', memory: 0 } },
    },
  );
  assert.deepEqual(gpuChoices('n’importe quoi'), gpuChoices());
});

test('Automatique, two cards and a local LLM: the largest to the generation, the smallest to the LLM (maquette V3)', () => {
  assert.deepEqual(automatic(context([RTX3090, RTX4070])), { generation: ['GPU-3090'], llm: ['GPU-4070'], dictation: ['cpu'] });
  // Whatever their order.
  assert.deepEqual(automatic(context([RTX4070, RTX3090])).generation, ['GPU-3090']);
  // A LLM larger than the smallest card: the card that holds it, shared with the generation then.
  assert.deepEqual(automatic(context([RTX3090, RTX4070], local(999, 18 * 1024 * MIB))).llm, ['GPU-3090']);
  // Larger than every card: llama.cpp spreads it over them.
  assert.deepEqual(automatic(context([RTX3090, RTX4070], local(999, 30 * 1024 * MIB))).llm, ['GPU-3090', 'GPU-4070']);
  // Its « Où il tourne » on the processor: no card kept for it; the generation keeps one card, its engine does not
  // split a model over several yet.
  assert.deepEqual(automatic(context([RTX3090, RTX4070], local(0))), {
    generation: ['GPU-3090'],
    llm: ['cpu'],
    dictation: ['cpu'],
  });
});

test('Automatique, three cards: the fewest that are enough for the LLM, the card of the generation last', () => {
  const llm = need => automatic(context([RTX4090, RTX4070, GTX1080], local(999, need * 1024 * MIB))).llm;
  assert.deepEqual(llm(9), ['GPU-1080']);
  assert.deepEqual(llm(11.5), ['GPU-4070']);
  assert.deepEqual(llm(20), ['GPU-4070', 'GPU-1080']);
  assert.deepEqual(llm(23.5), ['GPU-4090']);
  assert.deepEqual(llm(34), ['GPU-4090', 'GPU-1080']);
  assert.deepEqual(llm(40), ['GPU-4090', 'GPU-4070', 'GPU-1080']);
  assert.deepEqual(llm(90), ['GPU-4090', 'GPU-4070', 'GPU-1080']);
  // Reckoned for other cards than those shown: as when nobody knows.
  assert.deepEqual(automatic(context([RTX3090, RTX4070], { place: 'local', enough: [['GPU-parti']] })).llm, ['GPU-4070']);
});

test('Automatique with a LLM elsewhere, one card, an old card, no card, and the dictation as it runs today', () => {
  for (const place of ['cloud', 'address'])
    assert.deepEqual(automatic(context([RTX3090, RTX4070], { place })), {
      generation: ['GPU-3090'],
      llm: [],
      dictation: ['cpu'],
    });
  assert.deepEqual(automatic(context([RTX4070])), { generation: ['GPU-4070'], llm: ['GPU-4070'], dictation: ['cpu'] });
  // A card older than the RTX 20 never generates (PyTorch for CUDA 13); the LLM takes it.
  assert.deepEqual(automatic(context([RTX4070, GTX1080])), { generation: ['GPU-4070'], llm: ['GPU-1080'], dictation: ['cpu'] });
  assert.deepEqual(automatic(context([])), { generation: ['cpu'], llm: ['cpu'], dictation: ['cpu'] });
  // « Où » of the dictation on the card: one card, the one the LLM does not keep it from, its own when it runs here.
  const onCard = { place: 'gpu', card: { available: true } };
  assert.deepEqual(automatic(context([RTX3090, RTX4070], local(), onCard)).dictation, ['GPU-4070']);
  assert.deepEqual(automatic(context([RTX3090, RTX4070], local(999, 18 * 1024 * MIB), onCard)).dictation, ['GPU-3090']);
  // The LLM elsewhere or on the processor: the smallest card.
  assert.deepEqual(automatic(context([RTX4090, RTX3090, RTX4070], { place: 'cloud' }, onCard)).dictation, ['GPU-4070']);
  assert.deepEqual(automatic(context([RTX3090, RTX4070], local(0), onCard)).dictation, ['GPU-4070']);
  // Spread over every card, the LLM: the smallest of them.
  assert.deepEqual(automatic(context([RTX3090, RTX4070], local(999, 30 * 1024 * MIB), onCard)).dictation, ['GPU-4070']);
  assert.deepEqual(automatic(context([RTX4070], local(), onCard)).dictation, ['GPU-4070']);
  // « Où » in Automatique: where it is now, the processor when it rests or when no card has the room.
  const guest = now => ({ place: 'auto', now, card: { available: true } });
  assert.deepEqual(automatic(context([RTX3090, RTX4070], local(), guest('GPU-4070'))).dictation, ['GPU-4070']);
  assert.deepEqual(automatic(context([RTX3090, RTX4070], local(), guest(false))).dictation, ['cpu']);
  assert.deepEqual(automatic(context([RTX4070], local(), guest(true))).dictation, ['GPU-4070']);
  assert.deepEqual(
    automatic(context([RTX3090], local(), { place: 'gpu', card: { available: false, reason: 'Pas de llama.cpp.' } })).dictation,
    ['cpu'],
  );
});

test('the block of the maquette V3: two cards, everything in Automatique', () => {
  assert.deepEqual(blockModel(context([RTX3090, RTX4070])).map(said), [
    'Génération: Automatique[x] | RTX 3090[a] | RTX 4070 SUPER | Les deux[g] | Processeur[g]',
    'LLM: Automatique[x] | RTX 3090 | RTX 4070 SUPER[a] | Les deux | Processeur',
    'Dictée: Automatique[x] | RTX 3090 | RTX 4070 SUPER | Les deux[g] | Processeur[a]',
  ]);
  const [generation, , dictation] = blockModel(context([RTX3090, RTX4070]));
  assert.deepEqual(
    generation.segments.filter(item => item.card).map(item => [item.label, item.sub]),
    [
      ['RTX 3090', '24 Go'],
      ['RTX 4070 SUPER', '12 Go'],
    ],
  );
  assert.equal(generation.segments.at(-1).reason, REASONS.generationCpu);
  // (D3) The engine of the generation does not split a model yet: « Les deux » greyed, said simply.
  assert.equal(generation.segments.find(item => item.value === 'all').reason, REASONS.generationAll);
  assert.equal(dictation.segments.find(item => item.value === 'all').reason, REASONS.dictationAll);
});

test('(Léo, 12/12) one card: the same three lines without « Les deux », the sign of sharing', () => {
  const rows = blockModel(context([RTX4070]));
  assert.deepEqual(rows.map(said), [
    'Génération: Automatique[x] | RTX 4070 SUPER[a] | Processeur[g]',
    'LLM: Automatique[x] | RTX 4070 SUPER[a] | Processeur {shared}',
    'Dictée: Automatique[x] | RTX 4070 SUPER | Processeur[a]',
  ]);
  assert.equal(rows[1].note.tip, shareTip(['RTX 4070 SUPER']));
  assert.match(rows[1].note.tip, /partagent la RTX 4070 SUPER\. Pendant une création sur cet ordinateur, Moodix AI s’arrête, puis revient/);
  // No card at all: the lines are there all the same, without « Les deux » either.
  assert.deepEqual(blockModel(context([])).map(row => row.segments.map(item => item.value).join(' ')), [
    'auto cpu',
    'auto cpu',
    'auto cpu',
  ]);
  // « Les deux » kept from two cards, one left: Automatique chosen in its place, on the page as for the engines.
  const kept = gpuChoices({ generation: 'all', llm: 'all', dictation: 'all' });
  assert.deepEqual(blockModel(context([RTX4070]), kept).map(said), [
    'Génération: Automatique[x] | RTX 4070 SUPER[a] | Processeur[g]',
    'LLM: Automatique[x] | RTX 4070 SUPER[a] | Processeur {shared}',
    'Dictée: Automatique[x] | RTX 4070 SUPER | Processeur[a]',
  ]);
  assert.deepEqual(placement(context([RTX4070]), kept), placement(context([RTX4070])));
  assert.deepEqual(placement(context([]), kept), { generation: ['cpu'], llm: ['cpu'], dictation: ['cpu'] });
  assert.deepEqual(blockModel(context([]), kept)[1].segments.map(item => item.checked), [true, false]);
  // Two cards again: « Les deux » is back, chosen as it was kept.
  assert.equal(blockModel(context([RTX3090, RTX4070]), kept)[1].segments.find(item => item.value === 'all').checked, true);
});

test('three cards: « Toutes », the same structure; a LLM in the cloud: its line greyed, its choice kept, one card to the generation', () => {
  assert.deepEqual(blockModel(context([RTX4090, RTX3090, RTX4070])).map(said), [
    'Génération: Automatique[x] | RTX 4090 | RTX 3090[a] | RTX 4070 SUPER | Toutes[g] | Processeur[g]',
    'LLM: Automatique[x] | RTX 4090 | RTX 3090 | RTX 4070 SUPER[a] | Toutes | Processeur',
    'Dictée: Automatique[x] | RTX 4090 | RTX 3090 | RTX 4070 SUPER | Toutes[g] | Processeur[a]',
  ]);
  const cloud = blockModel(context([RTX3090, RTX4070], { place: 'cloud' }), { llm: 'GPU-4070' });
  assert.deepEqual(cloud.map(said).slice(0, 2), [
    'Génération: Automatique[x] | RTX 3090[a] | RTX 4070 SUPER | Les deux[g] | Processeur[g]',
    'LLM: Automatique[g] | RTX 3090[g] | RTX 4070 SUPER[x][g] | Les deux[g] | Processeur[g] {cloud}',
  ]);
  assert.equal(cloud[1].note.tip, REASONS.cloud);
  assert.equal(blockModel(context([RTX3090, RTX4070], { place: 'address' }))[1].note.tip, REASONS.address);
});

test('chosen by hand: it comes first, the sign of sharing when the LLM is put on the card of the generation', () => {
  const choices = gpuChoices({ llm: 'GPU-3090' });
  // (23/12) A picture is made on the other card, the LLM stays open: both cards of the generation are marked.
  assert.deepEqual(blockModel(context([RTX3090, RTX4070]), choices).map(said).slice(0, 2), [
    'Génération: Automatique[x] | RTX 3090[a] | RTX 4070 SUPER[a] | Les deux[g] | Processeur[g]',
    'LLM: Automatique | RTX 3090[x] | RTX 4070 SUPER | Les deux | Processeur {shared}',
  ]);
  assert.deepEqual(sharedCards(context([RTX3090, RTX4070]), choices), ['RTX 3090']);
  // « Les deux » kept for the generation from before: it cannot be taken, Automatique stands in for it.
  assert.deepEqual(sharedCards(context([RTX3090, RTX4070]), gpuChoices({ generation: 'all' })), []);
  // The generation put on the 4070 by hand: the LLM in Automatique takes the other card, nothing is shared.
  assert.deepEqual(sharedCards(context([RTX3090, RTX4070]), gpuChoices({ generation: 'GPU-4070' })), []);
  assert.deepEqual(sharedCards(context([RTX3090, RTX4070]), gpuChoices({ generation: 'GPU-4070', llm: 'GPU-4070' })), ['RTX 4070 SUPER']);
  assert.deepEqual(sharedCards(context([RTX3090, RTX4070])), []);
  assert.deepEqual(sharedCards(context([RTX3090, RTX4070], { place: 'cloud' }), choices), []);
  assert.match(shareTip(['RTX 3090 #1', 'RTX 3090 #2']), /partagent les cartes RTX 3090 #1 et RTX 3090 #2\./);
});

test('a card the generation cannot use, a card chosen that is no longer there: greyed, each with its reason', () => {
  const old = blockModel(context([RTX4070, GTX1080]));
  assert.deepEqual(old.map(said).slice(0, 2), [
    'Génération: Automatique[x] | RTX 4070 SUPER[a] | GTX 1080 Ti[g] | Les deux[g] | Processeur[g]',
    'LLM: Automatique[x] | RTX 4070 SUPER | GTX 1080 Ti[a] | Les deux | Processeur',
  ]);
  assert.equal(old[0].segments[2].reason, REASONS.generationCard);
  assert.equal(old[0].segments[3].reason, REASONS.oneForGeneration);
  // The RTX 3090 chosen for the generation, gone: still named on every line, greyed, chosen on its own; Moodix does as
  // in Automatique meanwhile, and shows what it takes.
  const gone = blockModel(context([RTX4070]), { generation: 'GPU-3090', cards: { 'GPU-3090': { name: 'RTX 3090', memory: 1 } } });
  // (Léo, 12/12) One card detected: no « Les deux », the card gone counts for nothing there.
  assert.deepEqual(gone.map(said), [
    'Génération: Automatique | RTX 4070 SUPER[a] | RTX 3090[x][g] | Processeur[g]',
    'LLM: Automatique[x] | RTX 4070 SUPER[a] | RTX 3090[g] | Processeur {shared}',
    'Dictée: Automatique[x] | RTX 4070 SUPER | RTX 3090[g] | Processeur[a]',
  ]);
  assert.deepEqual([gone[0].segments[2].sub, gone[0].segments[2].reason], ['non détectée', REASONS.missing]);
  // The dictation without a llama.cpp made for a card: its cards greyed with what its page says.
  const dictation = blockModel(context([RTX3090], local(), { place: 'cpu', card: { available: false, reason: 'Installez-la.' } }))[2];
  assert.equal(dictation.segments[1].reason, 'Installez-la.');
});

test('(Léo, 11/12) the generation in the cloud by default: no card kept for it, the LLM takes both (one if it fits), a cloud on its line', () => {
  const table = (defaults, ready = true) => ({
    usages: Object.entries(defaults).map(([id, model]) => ({ id, default: { id: model } })),
    models: [
      { id: 'krea2', where: 'local', ready },
      { id: 'seedance', where: 'cloud', ready: true },
    ],
  });
  assert.equal(generationPlace(null), 'local', 'not read yet: as before');
  assert.equal(generationPlace(table({ image: 'krea2', video: 'seedance' })), 'local');
  assert.equal(generationPlace(table({ image: 'seedance', video: 'seedance' })), 'cloud');
  // A local model by default whose files are not here: nothing runs on a card.
  assert.equal(generationPlace(table({ image: 'krea2', video: 'seedance' }, false)), 'cloud');
  const cloudy = { ...context([RTX3090, RTX4070]), generation: { place: 'cloud' } };
  // « Il prend les 2 » : its size unknown, or larger than any card alone.
  assert.deepEqual(automatic(cloudy), { generation: [], llm: ['GPU-3090', 'GPU-4070'], dictation: ['cpu'] });
  assert.deepEqual(automatic({ ...cloudy, llm: local(999, 30 * 1024 * MIB) }).llm, ['GPU-3090', 'GPU-4070']);
  // « Sauf s'il en a besoin que d'une » : its files fit on one card, the largest of those.
  assert.deepEqual(automatic({ ...cloudy, llm: local(999, 8 * 1024 * MIB) }).llm, ['GPU-3090']);
  assert.deepEqual(automatic({ ...cloudy, cards: namedCards([RTX4070, RTX3090, RTX4090]), llm: local(999, 20 * 1024 * MIB) }).llm, ['GPU-3090']);
  const rows = blockModel(cloudy);
  assert.deepEqual(rows.map(said).slice(0, 2), [
    'Génération: Automatique[x] | RTX 3090 | RTX 4070 SUPER | Les deux[g] | Processeur[g] {cloud}',
    'LLM: Automatique[x] | RTX 3090 | RTX 4070 SUPER | Les deux[a] | Processeur',
  ]);
  assert.equal(rows[0].note.tip, REASONS.generationCloud);
  // Still set by hand (a local model chosen for a creation): kept; the LLM in Automatique takes the other card, and the
  // sign of sharing comes when the LLM is put on it by hand.
  assert.deepEqual(blockModel(cloudy, { generation: 'GPU-3090' }).map(said).slice(0, 2), [
    'Génération: Automatique | RTX 3090[x] | RTX 4070 SUPER | Les deux[g] | Processeur[g] {cloud}',
    'LLM: Automatique[x] | RTX 3090 | RTX 4070 SUPER[a] | Les deux | Processeur',
  ]);
  assert.deepEqual(blockModel(cloudy, { generation: 'GPU-3090', llm: 'GPU-3090' }).map(said)[1], 'LLM: Automatique | RTX 3090[x] | RTX 4070 SUPER | Les deux | Processeur {shared}');
  assert.match(shareTip(['RTX 3090']), /Pendant une création sur cet ordinateur, Moodix AI s’arrête/);
});

test('(D1) where each engine runs: the choice of its line when it can be taken, else what the page marks in Automatique', () => {
  const two = context([RTX3090, RTX4070]);
  assert.deepEqual(placement(two), { generation: ['GPU-3090'], llm: ['GPU-4070'], dictation: ['cpu'] });
  // What the page marks is what is run, line by line.
  for (const choices of [
    gpuChoices(),
    gpuChoices({ llm: 'GPU-3090' }),
    gpuChoices({ generation: 'GPU-4070', dictation: 'GPU-3090' }),
    gpuChoices({ llm: 'cpu', dictation: 'cpu' }),
  ]) {
    const taken = placement(two, choices);
    for (const row of blockModel(two, choices)) {
      const shown = row.segments.filter(item => (item.checked && !item.reason && item.value !== 'auto') || item.auto);
      // (23/12) The second mark of the generation: where a picture is made beside the LLM, a choice of each creation.
      const values = shown.filter(item => row.id !== 'generation' || shown.length === 1 || item.value === taken.generation[0]).map(item => item.value);
      assert.deepEqual(values.includes('all') ? ['GPU-3090', 'GPU-4070'] : values, taken[row.id], row.id);
    }
  }
  assert.deepEqual(placement(two, gpuChoices({ llm: 'all', dictation: 'GPU-3090' })), {
    generation: ['GPU-3090'],
    llm: ['GPU-3090', 'GPU-4070'],
    dictation: ['GPU-3090'],
  });
  // « Les deux » for the generation, kept from before: Automatique. A card gone: Automatique. An old card: never.
  assert.deepEqual(placement(two, gpuChoices({ generation: 'all' })).generation, ['GPU-3090']);
  assert.deepEqual(placement(two, gpuChoices({ generation: 'GPU-9999', llm: 'GPU-9999' })).llm, ['GPU-4070']);
  assert.deepEqual(placement(context([RTX4070, GTX1080]), gpuChoices({ generation: 'GPU-1080' })).generation, ['GPU-4070']);
  // The LLM elsewhere: nothing; the generation in the cloud by default: none kept, a creation here takes the largest.
  assert.deepEqual(placement(context([RTX3090, RTX4070], { place: 'cloud' })).llm, []);
  assert.deepEqual(placement({ ...two, generation: { place: 'cloud' } }).generation, ['GPU-3090']);
  // One card: it, for each; none: the processor.
  assert.deepEqual(placement(context([RTX4070])), { generation: ['GPU-4070'], llm: ['GPU-4070'], dictation: ['cpu'] });
  assert.deepEqual(placement(context([])), { generation: ['cpu'], llm: ['cpu'], dictation: ['cpu'] });
});

test('(Léo, 23/12) a picture is made on the card the open LLM does not use: both cards marked, each says for what, the sign too', () => {
  const large = local(999, 18 * 1024 * MIB),
    marks = (cards, llm, choices) => blockModel(context(cards, llm), choices)[0].segments.filter(item => item.auto).map(item => item.label),
    two = blockModel(context([RTX3090, RTX4070], large));
  assert.deepEqual(two.map(said).slice(0, 2), [
    'Génération: Automatique[x] | RTX 3090[a] | RTX 4070 SUPER[a] | Les deux[g] | Processeur[g]',
    'LLM: Automatique[x] | RTX 3090[a] | RTX 4070 SUPER | Les deux | Processeur {shared}',
  ]);
  const tip = at => two[0].segments[at].autoTip;
  assert.match(tip(1), /les vidéos et les objets 3D/);
  assert.match(tip(2), /les images et les sons quand Moodix AI est ouvert/);
  assert.equal(two[1].segments[1].autoTip, AUTO_TIP);
  assert.match(two[1].note.tip, /Pendant une vidéo ou un objet 3D, Moodix AI s’arrête, puis revient\. Les images se font sur la RTX 4070 SUPER/);
  // The LLM on the small card: every creation is already beside it. On both: it leaves them, as before.
  assert.deepEqual(marks([RTX3090, RTX4070], local()), ['RTX 3090']);
  assert.deepEqual(marks([RTX3090, RTX4070], local(999, 30 * 1024 * MIB)), ['RTX 3090']);
  assert.match(blockModel(context([RTX3090, RTX4070], local(999, 30 * 1024 * MIB)))[1].note.tip, /Pendant une création sur cet ordinateur/);
  // A card chosen by hand for the generation, a LLM elsewhere, a card that cannot generate, one card: nothing more.
  assert.deepEqual(marks([RTX3090, RTX4070], large, gpuChoices({ generation: 'GPU-3090' })), []);
  assert.deepEqual(marks([RTX3090, RTX4070], { place: 'cloud' }), ['RTX 3090']);
  assert.deepEqual(marks([RTX3090, GTX1080], large), ['RTX 3090']);
  assert.deepEqual(marks([RTX3090], large), ['RTX 3090']);
});

test('Automatique follows the choices made by hand: the LLM against the generation in effect, the dictation after the LLM in effect', () => {
  const two = context([RTX3090, RTX4070], local(), { place: 'gpu', card: { available: true } });
  // Every line in Automatique: what `automatic` takes, unchanged.
  assert.deepEqual(placement(two), automatic(two));
  assert.deepEqual(placement(two, gpuChoices({ generation: 'GPU-4070' })), { generation: ['GPU-4070'], llm: ['GPU-3090'], dictation: ['GPU-3090'] });
  assert.deepEqual(placement(two, gpuChoices({ generation: 'GPU-4070', llm: 'GPU-3090' })), {
    generation: ['GPU-4070'],
    llm: ['GPU-3090'],
    dictation: ['GPU-3090'],
  });
  // The LLM put by hand on the card the generation would take: the generation comes first, it keeps it.
  assert.deepEqual(placement(two, gpuChoices({ llm: 'GPU-3090' })), { generation: ['GPU-3090'], llm: ['GPU-3090'], dictation: ['GPU-3090'] });
  assert.deepEqual(placement(two, gpuChoices({ llm: 'cpu' })).dictation, ['GPU-4070']);
  const cloudy = { ...two, generation: { place: 'cloud' } };
  assert.deepEqual(placement(cloudy, gpuChoices({ generation: 'GPU-3090' })).llm, ['GPU-4070']);
  assert.deepEqual(placement(cloudy).llm, ['GPU-3090', 'GPU-4070']);
  assert.deepEqual(placement(two, gpuChoices({ generation: 'GPU-9999' })), automatic(two));
  // What the block marks in Automatique is what is run.
  const rows = blockModel(two, gpuChoices({ generation: 'GPU-4070' }));
  assert.deepEqual(rows.map(said), [
    'Génération: Automatique | RTX 3090 | RTX 4070 SUPER[x] | Les deux[g] | Processeur[g]',
    'LLM: Automatique[x] | RTX 3090[a] | RTX 4070 SUPER | Les deux | Processeur',
    'Dictée: Automatique[x] | RTX 3090[a] | RTX 4070 SUPER | Les deux[g] | Processeur',
  ]);
});

/** A page of a few elements, enough for the block. */
class Element {
  constructor(tag = 'div', className = '', text = '') {
    Object.assign(this, { tag, className, textContent: text, children: [], attributes: {}, dataset: {}, hidden: false });
    const marks = (this.marks = new Set(String(className).split(' ').filter(Boolean)));
    this.classList = { toggle: (name, on) => (on ? marks.add(name) : marks.delete(name)), contains: name => marks.has(name) };
    this.style = { setProperty: (name, value) => (this.style[name] = value) };
    this.listeners = {};
  }
  append(...items) {
    this.children.push(...items);
  }
  replaceChildren(...items) {
    this.children = items;
  }
  setAttribute(name, value) {
    this.attributes[name] = String(value);
  }
  getAttribute(name) {
    return this.attributes[name] ?? null;
  }
  removeAttribute(name) {
    delete this.attributes[name];
  }
  addEventListener(type, listener) {
    this.listeners[type] = listener;
  }
}

test('the block on the page: three lines, a choice kept at once with the preferences, a greyed segment does nothing', async () => {
  const box = new Element('div', 'gpu-rows'),
    sent = [],
    told = [];
  const ui = setupGraphicsCards({
    $: id => (id === 'gpu-rows' ? box : null),
    node: (...args) => new Element(...args),
    icon: name => new Element('svg', 'icon-' + name),
    api: async (route, body) => (sent.push([route, body]), Response.json({ preferences: { saveHistory: true, gpus: body.gpus } })),
    onChange: () => told.push('changed'),
  });
  ui.load(undefined);
  ui.show(context([RTX3090, RTX4070]));
  assert.equal(box.children.length, 3);
  const line = row => box.children.find(item => item.dataset.row === row),
    buttons = row => line(row).children[1].children,
    button = (row, value) => buttons(row).find(item => item.dataset.value === value);
  assert.deepEqual(box.children.map(item => item.children[0].children[0].textContent), ['Génération', 'LLM', 'Dictée']);
  const group = line('llm').children[1];
  assert.deepEqual([group.attributes.role, group.attributes['aria-labelledby'], group.style['--gpu-count']], [
    'radiogroup',
    'gpu-name-llm',
    '5',
  ]);
  assert.deepEqual(
    buttons('generation').map(item => [item.attributes.role, item.attributes['aria-checked']]),
    [
      ['radio', 'true'],
      ['radio', 'false'],
      ['radio', 'false'],
      ['radio', 'false'],
      ['radio', 'false'],
    ],
  );
  assert.equal(button('generation', 'GPU-3090').attributes['aria-label'], 'RTX 3090, 24 Go, pris en Automatique');
  assert.equal(button('generation', 'GPU-3090').dataset.tip, AUTO_TIP);
  assert.ok(button('generation', 'GPU-3090').classList.contains('is-auto'));
  // Processeur cannot generate: greyed, said why, and a click does nothing.
  const cpu = button('generation', 'cpu');
  assert.deepEqual([cpu.attributes['aria-disabled'], cpu.dataset.tip], ['true', REASONS.generationCpu]);
  cpu.onclick();
  assert.deepEqual([told, ui.dirty()], [[], false]);
  // The LLM on the RTX 3090: chosen, kept with the name of the card, and the sign of sharing beside its name.
  button('llm', 'GPU-3090').onclick();
  assert.deepEqual(told, ['changed']);
  assert.equal(ui.dirty(), true);
  assert.equal(button('llm', 'GPU-3090').attributes['aria-checked'], 'true');
  const sign = line('llm').children[0].children[1];
  assert.deepEqual([sign.hidden, sign.dataset.kind, sign.attributes.role], [false, 'shared', 'img']);
  assert.equal(sign.children[0].className, 'icon-shared');
  await ui.save();
  assert.deepEqual(sent, [
    ['preferences', { gpus: { generation: 'auto', llm: 'GPU-3090', dictation: 'auto', cards: { 'GPU-3090': { name: 'RTX 3090', memory: 24576 * MIB } } } }],
  ]);
  assert.equal(ui.dirty(), false);
  // The LLM in the cloud: its line out of reach, the choice kept; back here, it is shown again as it was.
  const before = box.children[0];
  ui.show({ llm: { place: 'cloud' } });
  assert.equal(box.children[0], before, 'the same segments: only their states change');
  assert.equal(button('llm', 'GPU-3090').attributes['aria-disabled'], 'true');
  assert.equal(button('llm', 'GPU-3090').attributes['aria-checked'], 'true');
  assert.deepEqual([sign.dataset.kind, sign.children[0].className], ['cloud', 'icon-cloud']);
  // (Léo, 11/12) The line is « LLM » whatever it runs on: the cloud for a service only, a globe for a server at an address.
  assert.equal(line('llm').children[0].children[0].textContent, 'LLM');
  ui.show({ llm: { place: 'address' } });
  assert.deepEqual([sign.dataset.kind, sign.children[0].className], ['address', 'icon-globe']);
  ui.show({ llm: local() });
  assert.equal(button('llm', 'GPU-3090').attributes['aria-disabled'], undefined);
  // A save refused: what is kept shown again.
  button('llm', 'auto').onclick();
  ui.revert();
  assert.equal(button('llm', 'GPU-3090').attributes['aria-checked'], 'true');
  // A third card: the lines made again, « Toutes ».
  ui.show({ cards: namedCards([RTX4090, RTX3090, RTX4070]) });
  assert.notEqual(box.children[0], before);
  assert.equal(button('generation', 'all').children[0].textContent, 'Toutes');
  // (Léo, 12/12) One card: no « Les deux » on any line, the others share the width (the LLM back in Automatique, so
  // that no card gone stays named).
  button('llm', 'auto').onclick();
  ui.show({ cards: namedCards([RTX4070]) });
  for (const row of ['generation', 'llm', 'dictation']) {
    assert.equal(button(row, 'all'), undefined, row);
    assert.equal(line(row).children[1].style['--gpu-count'], '3');
  }
  ui.show({ cards: [] });
  assert.deepEqual(buttons('llm').map(item => item.dataset.value), ['auto', 'cpu']);
});
