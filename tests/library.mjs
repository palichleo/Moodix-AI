import test from 'node:test';
import assert from 'node:assert/strict';
import {
  LOWEST,
  NARROWEST,
  OPINIONS,
  ROW,
  ROW_MAX,
  ROW_MIN,
  WHEN_MS,
  facetsOf,
  justify,
  layoutSheet,
  mediaOf,
  monthOf,
  opinionShown,
  pilesOf,
  rowOf,
} from '../public/prises/rangees.mjs';
import { setupLibrary } from '../public/prises/archives.mjs';
import { setupGrille } from '../public/prises/grille.mjs';
import { setupFiltersFold, FOLD_KEY } from '../public/prises/filtres.mjs';
import { lengthText } from '../public/take-tile.mjs';
import { deleteWords, montageWords } from '../public/take-delete.mjs';
import { setupChoix } from '../public/prises/choix.mjs';
import { setupTuiles } from '../public/prises/tuile.mjs';
import { Element, fausseLaPage } from './faux/page.mjs';
import { filmStrip, completeStrip, stripRatio } from '../public/reel-pictures.mjs';

test('la bande de chaque bobine montre ses seules prises, sans vide ni limite de trois ou quatre', () => {
  const node = (tag, className) => ({
    tag, className, children: [], setAttribute() {},
    append(child) { this.children.push(child); },
  });
  for (const name of ['library-reel', 'bobine-menu-strip']) {
    for (const urls of [[], ['1'], ['1', '2'], ['v1', 'v2', 'v1', 'v3', 'v4', 'v5', 'v6', 'v7']]) {
      const strip = filmStrip(node, name, urls);
      assert.equal(strip.className, name);
      assert.deepEqual(strip.children.flatMap(row => row.children.map(image => [image.tag, image.src])),
        urls.map(url => ['img', url]));
      assert.ok(strip.children.every(row => row.children.length > 0));
    }
  }
  assert.ok(stripRatio(200, 1) < stripRatio(200, 2));
  assert.ok(stripRatio(200, 2) < stripRatio(200, 3));
  assert.equal(stripRatio(200, 3), stripRatio(200, 12));
});

test('une vidéo sans vignette rejoint la bande à sa place, même si le plan est répété', async () => {
  const film = { mediaType: 'video', outputIndex: 1, outputs: [{ thumbUrl: '/autre' }, { originalUrl: '/film' }] };
  const still = { outputs: [{ thumbUrl: '/image' }] };
  const stripe = [film, still, film];
  const shots = [];
  const drawn = await completeStrip(stripe, async (record, index) => {
    shots.push([record.outputs[index].originalUrl, index]);
    return '/extrait';
  });
  assert.deepEqual(shots, [['/film', 1]]);
  assert.deepEqual(drawn, ['/extrait', '/image', '/extrait']);
});

test('a length rounded up to the next minute is said with it: « 2:00 », never « 1:60 » (0.6.280)', () => {
  assert.deepEqual([6.04, 59.996, 75, 119.4, 119.6].map(lengthText), ['06.04 S', '1:00', '1:15', '1:59', '2:00']);
});

test('a creation is of its media type, or of what its file says; (0.6.625) the filters of the panel keep it', () => {
  assert.equal(mediaOf({ mediaType: 'video' }), 'video');
  assert.equal(mediaOf({ mediaType: 'audio' }), 'audio');
  assert.equal(mediaOf({ outputs: [{ source: { mime: 'video/webm' } }] }), 'video');
  assert.equal(mediaOf({ outputs: [{ mime: 'audio/flac' }] }), 'audio');
  assert.equal(mediaOf({ outputs: [{}] }), 'image');
  const runs = [
    { id: 'a', projectId: 'p1', conversationId: 'c1' },
    { id: 'b', projectId: 'inbox', conversationId: 'c2', mediaType: 'video' },
    // Without a project: « Default project » (0.6.0).
    { id: 'c', conversationId: 'c3', mediaType: 'audio' },
  ];
  // What the panel reads of each: its project and its kind.
  assert.deepEqual(runs.map(run => [facetsOf(run).projects, facetsOf(run).kinds]), [['p1', 'image'], ['inbox', 'video'], ['inbox', 'audio']]);
  // (0.6.830) AVIS: the marks of a take, none, one or two; its format (a sound has none).
  const marked = [
    { id: 'liked', outputs: [{ favorite: true, width: 1344, height: 768 }] },
    { id: 'disliked', mediaType: 'video', outputs: [{ favorite: true, opinion: 'dislike', width: 768, height: 1344 }] },
    { id: 'plain', mediaType: 'audio', outputs: [{}] },
  ];
  assert.deepEqual(marked.map(run => facetsOf(run).opinions), [['favorite'], ['favorite', 'dislike'], []]);
  assert.deepEqual(marked.map(run => facetsOf(run).formats), ['16:9', '9:16', '']);
});

test('(0.6.896) AVIS, every combination of its three lines: none chosen shows all, else only the takes with a mark chosen', () => {
  // Every take a person can make: no mark, each mark alone, the star with each opinion (one opinion at most).
  const takes = {
    none: {},
    star: { favorite: true },
    like: { opinion: 'like' },
    dislike: { opinion: 'dislike' },
    'star+like': { favorite: true, opinion: 'like' },
    'star+dislike': { favorite: true, opinion: 'dislike' },
  };
  const runs = Object.entries(takes).map(([id, marks]) => ({ id, outputs: [marks] })),
    shown = chosen => {
      const marks = chosen?.length ? new Set(chosen) : null;
      return runs.filter(run => opinionShown(marks, facetsOf(run).opinions)).map(run => run.id);
    },
    all = Object.keys(takes);
  assert.deepEqual(OPINIONS.map(item => [item.id, item.label]), [
    ['favorite', 'Favoris'],
    ['like', 'J’aime'],
    ['dislike', 'Je n’aime pas'],
  ]);
  // None chosen: everything, the takes without a mark too (his word of 13/12: « par défaut tout désélectionné »).
  assert.deepEqual([shown(null), shown([])], [all, all]);
  // The three chosen: every take that has a mark, never one without.
  assert.deepEqual(shown(['favorite', 'like', 'dislike']), all.slice(1));
  // Two of them.
  assert.deepEqual(shown(['favorite', 'like']), ['star', 'like', 'star+like', 'star+dislike']);
  assert.deepEqual(shown(['favorite', 'dislike']), ['star', 'dislike', 'star+like', 'star+dislike']);
  assert.deepEqual(shown(['like', 'dislike']), ['like', 'dislike', 'star+like', 'star+dislike']);
  // One alone: its takes only; a favorite that is « J'aime » too is there under either.
  assert.deepEqual(shown(['favorite']), ['star', 'star+like', 'star+dislike']);
  assert.deepEqual(shown(['like']), ['like', 'star+like']);
  assert.deepEqual(shown(['dislike']), ['dislike', 'star+dislike']);
  // The rule itself.
  assert.equal(opinionShown(new Set(['favorite', 'like', 'dislike']), []), false);
  assert.equal(opinionShown(new Set(['favorite']), ['favorite']), true);
  assert.equal(opinionShown(new Set(), []), true);
  assert.equal(opinionShown(null, []), true);
});

test('(0.6.147) the question of a take: its number, else what it is; the montages that use it', () => {
  // (0.6.198) « la prise 12 », as its badge says it (« #12 » before).
  assert.equal(deleteWords({ outputs: [{ take: 12 }] }, 'image'), 'Supprimer la prise 12\u00a0?');
  // Without a number of take: what it is (« cette vidéo », as the filters say « Vidéos »; « ce clip » before 0.6.198).
  assert.deepEqual(
    ['image', 'video', 'audio', undefined].map(media => deleteWords({ outputs: [{}] }, media)),
    ['Supprimer cette image\u00a0?', 'Supprimer cette vidéo\u00a0?', 'Supprimer ce son\u00a0?', 'Supprimer cette création\u00a0?'],
  );
  assert.equal(montageWords(undefined), '');
  assert.equal(montageWords([]), '');
  assert.equal(montageWords(['Le pêcheur']), 'Elle sert dans la bobine « Le pêcheur »');
  assert.equal(montageWords(['Bis', 'Le pêcheur']), 'Elle sert dans 2 bobines : « Bis », « Le pêcheur »');
  // (0.6.623) Several takes asked at once (the choice of the Archives): where they serve, without « Elle sert ».
  assert.equal(montageWords(['Le pêcheur'], true), 'Dans la bobine « Le pêcheur »');
});

// (0.6.598) The sheet laid out by the page, as the rows of prises/tuile.css place the takes.
test('(0.6.621, maquette « l-archives ») the sheet: rows from one edge to the other at 160 px give or take 15 %, 6 px apart, the last from the left', () => {
  const items = (...ratios) => ratios.map((ratio, at) => ({ key: 'k' + at, ratio }));
  // Seven squares in 1 000 px: six in a row from one edge to the other (162 px), the seventh alone at 160 px, in the
  // left; 6 px between the rows. Each edge rounded on its own: 6 px exactly between two takes.
  const seven = justify(items(1, 1, 1, 1, 1, 1, 1), 1000);
  assert.deepEqual(seven.lines.map(line => [line.top, line.height, line.cells.length]), [[0, 162, 6], [168, 160, 1]]);
  assert.deepEqual(
    seven.lines[0].cells.map(cell => [cell.x, cell.w]),
    [[0, 162], [168, 161], [335, 162], [503, 162], [671, 161], [838, 162]],
  );
  assert.deepEqual(seven.lines[1].cells.map(cell => [cell.x, cell.w]), [[0, 160]]);
  assert.equal(seven.height, 328);
  // A take wider than the sheet: alone, as wide as it, lower. Nothing: no row.
  assert.deepEqual(justify(items(7), 500).lines.map(line => [line.height, line.cells[0].x, line.cells[0].w]), [[71, 0, 500]]);
  assert.deepEqual(justify([], 1000), { lines: [], height: 0 });
  // 2 000 takes of every format at three widths: each full row from one edge to the other, 6 px exactly between two
  // takes, about 160 px high; 6 px between two rows; the last at 160 px, from the left; the order kept.
  const ratios = [16 / 9, 9 / 16, 1, 4 / 3, 3 / 4, 3 / 2, 2 / 3, 21 / 9];
  let seed = 7;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (const width of [944, 1252, 1576]) {
    const many = Array.from({ length: 2000 }, (_, at) => ({ key: at, ratio: ratios[Math.floor(random() * ratios.length)] })),
      { lines, height } = justify(many, width),
      wrong = [];
    assert.deepEqual(lines.flatMap(line => line.cells.map(cell => cell.item.key)), many.map(item => item.key));
    lines.forEach((line, at) => {
      const last = at === lines.length - 1,
        end = line.cells.at(-1);
      line.cells.slice(1).forEach((cell, n) => {
        if (cell.x - (line.cells[n].x + line.cells[n].w) !== 6) wrong.push('écart dans la rangée ' + at);
      });
      if (!last && (line.cells[0].x !== 0 || end.x + end.w !== width)) wrong.push('bords de la rangée ' + at);
      if (!last && (line.height < 128 || line.height > 192)) wrong.push('rangée de ' + line.height + ' px');
      if (last && (line.height !== 160 || line.cells[0].x !== 0)) wrong.push('dernière');
      if (at && line.top !== lines[at - 1].top + lines[at - 1].height + 6) wrong.push('entre les rangées ' + at);
    });
    assert.deepEqual(wrong, [], String(width));
    const near = lines.slice(0, -1).filter(line => Math.abs(line.height - 160) <= 24).length;
    assert.ok(near >= (lines.length - 1) * 0.97, `${near} rangées sur ${lines.length - 1} à 15 % de 160 px`);
    assert.equal(height, lines.at(-1).top + 160);
  }
  // 10 000 takes in a few milliseconds (less than 150 here) of its own work: a clock would count the others' too, on a
  // machine under load.
  const lots = Array.from({ length: 10000 }, () => ({ ratio: ratios[Math.floor(random() * ratios.length)] })),
    started = process.cpuUsage();
  justify(lots, 1576);
  const { user, system } = process.cpuUsage(started);
  assert.ok((user + system) / 1000 < 150, `${(user + system) / 1000} ms`);
  // Each take its place among them all (for a screen reader), and where it is.
  const sheet = layoutSheet(items(1, 1, 1, 1, 1, 1, 1), 1000),
    found = sheet.byKey.get('k6');
  assert.deepEqual([sheet.size, found.cell.x, found.line.index, found.cell.item.position], [7, 0, 1, 7]);
});

test('(0.6.830) no take narrower than 64 px at the height of its row, none lower than 96 px alone in its row', () => {
  assert.deepEqual([NARROWEST, LOWEST], [64, 96]);
  const items = (...ratios) => ratios.map((ratio, at) => ({ key: 'k' + at, ratio }));
  // A strip of 1:6 among squares, rows of 120 px: laid 64 px wide for 120 px high (its picture cut by its tile), not
  // 20 px.
  const strip = layoutSheet(items(1, 1 / 6, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1), 1180, 120),
    thin = strip.byKey.get('k1');
  assert.ok(thin.cell.w / thin.line.height >= 64 / 120 - 0.02, `${thin.cell.w} × ${thin.line.height}`);
  assert.ok(thin.cell.w >= 54);
  // A panorama of 30:1, 1 180 px wide: alone in its row, 96 px high, not 39.
  const wide = layoutSheet(items(30, 1), 1180, 160).byKey.get('k0');
  assert.deepEqual([wide.line.cells.length, wide.cell.w, wide.line.height], [1, 1180, 96]);
  // The formats of Moodix are laid as they are at every height of row.
  for (const row of [120, 160, 320]) {
    const formats = [9 / 16, 9 / 16, 21 / 9, 9 / 16, 1, 16 / 9, 9 / 16, 9 / 16, 3 / 4, 21 / 9, 9 / 16],
      sheet = layoutSheet(items(...formats), 1180, row);
    for (const line of sheet.lines.slice(0, -1))
      for (const cell of line.cells)
        assert.ok(Math.abs(cell.w / line.height - cell.item.ratio) < 0.03, `${row} : ${cell.w} × ${line.height}`);
  }
});

test('(0.6.624) a pile: the takes of a run, the versions of a request of the Studio, the « Refaire » of one', () => {
  const take = (conversationId, id, parameters = {}, outputIndex) => ({
    conversationId,
    id,
    ...(outputIndex === undefined ? {} : { outputIndex }),
    parameters,
  });
  const records = [
    // Two takes of one run, made together.
    take('c1', 'run', {}, 0),
    take('c1', 'run', {}, 1),
    // Three versions of one request of the Studio (« − 1 + »); another request of the same prompt stays alone.
    take('c1', 'v1', { versions: 'q1', prompt: 'un phare' }),
    take('c1', 'v2', { versions: 'q1', prompt: 'un phare' }),
    take('c1', 'v3', { versions: 'q1', prompt: 'un phare' }),
    take('c1', 'alone', { versions: 'q2', prompt: 'un phare' }),
    // The same request said in another conversation: not the same one.
    take('c2', 'w1', { versions: 'q1' }),
    // « Refaire » of the second take of the run, then « Refaire » of that one: in the pile of the run.
    take('c1', 'again', { remade_from: { output_id: 'run', output_index: 1 } }),
    take('c1', 'again2', { remade_from: { output_id: 'again' } }),
    // Made again from a take of another conversation: with it; from a take no longer there: alone.
    take('c2', 'away', { remade_from: { output_id: 'v2', output_conversation: 'c1' } }),
    take('c1', 'lost', { remade_from: { output_id: 'gone' } }),
  ];
  const run = 'c1/again/0',
    versions = 'c1/v1/0',
    wanted = [
      ['c1/run/0', run],
      ['c1/run/1', run],
      ['c1/v1/0', versions],
      ['c1/v2/0', versions],
      ['c1/v3/0', versions],
      ['c1/again/0', run],
      ['c1/again2/0', run],
      ['c2/away/0', versions],
    ];
  assert.deepEqual([...pilesOf(records)].sort(), wanted.sort());
  // The same piles whatever the order of the takes; a try that is not read any more does not hold the others.
  assert.deepEqual([...pilesOf([...records].reverse())].sort(), wanted.sort());
  // (Without it, the run is a pile of its own two takes, its second « Refaire » alone.)
  assert.deepEqual(
    [...pilesOf(records.filter(record => record.id !== 'again'))].sort(),
    [
      ['c1/run/0', 'c1/run/0'],
      ['c1/run/1', 'c1/run/0'],
      ...wanted.filter(([id]) => !/again|run/.test(id)),
    ].sort(),
  );
  assert.deepEqual([...pilesOf([])], []);
});

test('(0.6.624) a row with the tries of a pile unfolded has room under it for their line', () => {
  const items = [{ ratio: 1 }, { ratio: 1, foot: 22 }, { ratio: 1 }, { ratio: 1 }];
  // Three squares a row in 500 px: the first row holds a try, 22 px more under it; the last one none.
  const { lines, height } = justify(items, 500);
  assert.deepEqual(lines.map(line => [line.top, line.height, line.foot]), [[0, 163, 22], [191, 160, 0]]);
  assert.equal(height, 191 + 160);
  // At the end of the sheet too.
  assert.equal(justify([{ ratio: 1, foot: 22 }], 400).height, 182);
});

test('(Léo le 20/12) la colonne des filtres se replie et se déplie par son bouton : repliée au départ, gardée, un point quand un filtre est actif', () => {
  const kept = new Map(),
    storage = { getItem: key => kept.get(key) ?? null, setItem: (key, value) => kept.set(key, String(value)), removeItem: key => kept.delete(key) };
  const element = () => ({
    dataset: {},
    attributes: {},
    setAttribute(name, value) {
      this.attributes[name] = String(value);
    },
    getAttribute(name) {
      return this.attributes[name] ?? null;
    },
  });
  let on = false;
  const panel = element(),
    button = element(),
    fold = setupFiltersFold({ panel, button, storage, active: () => on });
  // Repliée au départ : la tête seule ; le bouton dit qu'il déplie.
  assert.equal(panel.dataset.folded, '');
  assert.equal(fold.open(), false);
  assert.deepEqual([button.getAttribute('aria-expanded'), button.getAttribute('aria-label'), button.dataset.tip], ['false', 'Déplier les filtres', 'Déplier les filtres']);
  assert.equal('active' in button.dataset, false);
  // Un filtre actif, repliée : le point, et le bouton le dit.
  on = true;
  fold.paint();
  assert.equal(button.dataset.active, '');
  assert.equal(button.getAttribute('aria-label'), 'Déplier les filtres : un filtre est actif');
  // Dépliée par le bouton : gardée par le navigateur.
  button.onclick();
  assert.equal('folded' in panel.dataset, false);
  assert.deepEqual([button.getAttribute('aria-expanded'), button.getAttribute('aria-label')], ['true', 'Replier les filtres']);
  assert.equal(kept.get(FOLD_KEY), 'ouverts');
  // Une autre ouverture de la page la retrouve dépliée ; repliée de nouveau, plus rien n'est gardé.
  const again = setupFiltersFold({ panel: element(), button: element(), storage });
  assert.equal(again.open(), true);
  button.onclick();
  assert.equal(panel.dataset.folded, '');
  assert.equal(kept.has(FOLD_KEY), false);
  // Un navigateur qui ne garde rien : repliée, et rien ne casse.
  const refuses = { getItem() { throw Error('non'); }, setItem() { throw Error('non'); }, removeItem() { throw Error('non'); } },
    sans = setupFiltersFold({ panel: element(), button: element(), storage: refuses });
  assert.equal(sans.open(), false);
});

test('(Léo, 22/12) depuis le Studio, la colonne des filtres s’ouvre pour cette visite seulement : rien n’est gardé, et la visite suivante la retrouve comme laissée', () => {
  const kept = new Map(),
    storage = { getItem: key => kept.get(key) ?? null, setItem: (key, value) => kept.set(key, String(value)), removeItem: key => kept.delete(key) },
    element = () => ({ dataset: {}, setAttribute() {} }),
    panel = element(),
    button = element(),
    fold = setupFiltersFold({ panel, button, storage });
  fold.unfold();
  assert.deepEqual([fold.open(), 'folded' in panel.dataset, kept.has(FOLD_KEY)], [true, false, false]);
  fold.restore();
  assert.deepEqual([fold.open(), panel.dataset.folded], [false, '']);
  // Le bouton pressé pendant la visite : c'est son choix, la visite suivante le garde.
  fold.unfold();
  button.onclick();
  fold.restore();
  assert.equal(fold.open(), false);
  button.onclick();
  fold.restore();
  assert.deepEqual([fold.open(), kept.get(FOLD_KEY)], [true, 'ouverts']);
  // Déjà ouverte par lui : la visite n'y change rien.
  fold.unfold();
  fold.restore();
  assert.equal(fold.open(), true);
});

test('la grille posée de zéro ne met que l’écran dans la page, puis le reste aux images suivantes', () => {
  // Une page réduite à ce que la grille touche : mille prises carrées, un écran de 600 px de haut.
  const element = () => ({
    style: { setProperty() {} }, classList: { toggle() {}, add() {}, remove() {} }, children: [], scrollTop: 0,
    setAttribute() {}, addEventListener() {}, contains: () => false, append() {}, prepend() {},
    replaceChildren(...children) { this.children = children; },
  });
  const grid = element(), box = Object.assign(element(), { clientHeight: 600 }), pieces = { 'library-grid': grid };
  Object.assign(grid, { clientWidth: 900, offsetTop: 0, parentElement: box });
  const a = {
    $: id => (pieces[id] ??= element()), node: element, row: 180, cards: new Map(), opened: new Map(),
    tile(record, key) {
      if (!this.cards.has(key)) this.cards.set(key, { card: element() });
      return this.cards.get(key);
    },
    paintChosen() {}, hideFiche() {}, watcher: () => null, unwant() {},
  };
  const images = [], avant = globalThis.requestAnimationFrame;
  globalThis.requestAnimationFrame = suite => images.push(suite);
  try {
    setupGrille(a);
    a.model = Array.from({ length: 1000 }, (_, n) => ({ key: 'p' + n, ratio: 1, record: {} }));
    a.loaded = true;
    const tout = () => { while (images.length) images.shift()(); return grid.children.length; };
    a.relayout(false);
    const premier = grid.children.length, ensuite = tout();
    assert.ok(premier * 2 <= ensuite, `l’écran d’abord : ${premier} tuiles, puis ${ensuite}`);
    // Rouverte ou filtrée : de nouveau l'écran d'abord, les tuiles lointaines sorties avant la mise en page.
    a.relayout(false);
    assert.equal(grid.children.length, premier);
    assert.equal(tout(), ensuite);
    // Une prise arrivée, un avis donné (même place gardée) : rien ne sort de la page.
    a.relayout(true);
    assert.equal(grid.children.length, ensuite);
  } finally {
    globalThis.requestAnimationFrame = avant;
  }
});

test('une recherche reprend la feuille de son haut, comme un filtre : descendue, on voyait les plus anciennes trouvées', () => {
  // Une page de rien : chaque pièce est demandée par son nom, les prises ne sont pas encore lues.
  const element = () => ({
    value: '', style: { setProperty() {} }, classList: { toggle() {}, add() {}, remove() {} }, dataset: {}, children: [],
    setAttribute() {}, getAttribute: () => null, removeAttribute() {}, addEventListener() {}, contains: () => false,
    append() {}, prepend() {}, replaceChildren() {}, querySelector: () => null, querySelectorAll: () => [],
  });
  const pieces = {}, $ = id => (pieces[id] ??= element()), box = { ...element(), scrollTop: 4000, clientHeight: 600 };
  Object.assign($('library-grid'), { parentElement: box, clientWidth: 900, offsetTop: 0 });
  // (Les dessins des Archives sont faits par la page.)
  const avant = globalThis.document;
  globalThis.document = { createElement: element, createElementNS: element, createTextNode: element };
  try {
    setupLibrary({ $, state: {}, node: element, api: async () => {}, storage: null });
  } finally {
    globalThis.document = avant;
  }
  $('library-search').value = 'phare';
  $('library-search').oninput();
  assert.equal(box.scrollTop, 0);
});

// Le choix des Archives, seul : ce que choix.mjs demande à la page.
function choixSeul(t, { removeAll } = {}) {
  const { $, page } = fausseLaPage(t),
    node = (...args) => {
      const element = new Element(...args);
      element.remove = () => (element.gone = true);
      return element;
    },
    records = [30, 29, 28].map(id => ({ id, conversationId: 'c', outputs: [{ take: id, originalUrl: '/f' + id }] })),
    focused = [];
  const a = {
    $, node, icon: () => node('svg'), notice() {}, busy: () => '', removeAll,
    keyOf: record => String(record.id),
    model: records.map(record => ({ key: String(record.id), record })),
    grid: node('div'), inPage: new Map(), scroller: () => null, hideFiche() {},
    refresh: async () => {}, focusKey: key => focused.push(key),
  };
  const heard = {};
  $('library-bar').addEventListener = (type, listener) => (heard[type] = listener);
  setupChoix(a);
  const bar = $('library-bar'),
    all = element => [element, ...element.children.flatMap(all)],
    act = name => all(bar).find(element => element.dataset.act === name),
    question = () => all(bar).find(element => element.className === 'studio-item-confirm' && !element.gone),
    yes = () => all(question()).find(element => element.className === 'studio-confirm-yes');
  return { a, $, page, node, records, focused, heard, act, question, yes, pick: id => a.toggle({ key: String(id) }) };
}

test('le choix changé, la question « Supprimer » ouverte s’en va : une prise laissée ne part pas', t => {
  const asked = [],
    seul = choixSeul(t, { removeAll: async records => (asked.push(records.map(record => record.id)), records) });
  for (const id of [30, 29, 28]) seul.pick(id);
  seul.act('remove').onclick();
  assert.ok(seul.question());
  seul.pick(28);
  assert.equal(seul.question(), undefined);
  // Redemandée, elle porte sur ce qui est choisi ; la feuille redessinée sans changement la laisse.
  seul.act('remove').onclick();
  seul.a.keepShown();
  seul.yes().onclick();
  assert.deepEqual(asked, [[30, 29]]);
});

test('après une suppression, la main prise ailleurs y reste ; sinon la prise suivante la reçoit', async t => {
  let pendant = () => {};
  const seul = choixSeul(t, { removeAll: async records => (pendant(), (seul.a.model = seul.a.model.filter(item => !records.includes(item.record))), records) }),
    supprimer = async id => {
      seul.pick(id);
      seul.act('remove').onclick();
      seul.yes().onclick();
      await new Promise(fini => setTimeout(fini));
    };
  await supprimer(30);
  assert.deepEqual(seul.focused, ['29']);
  pendant = () => (seul.page.activeElement = seul.node('input'));
  await supprimer(29);
  assert.deepEqual(seul.focused, ['29']);
});

test('Échap sur la bande du choix lâche tout, comme son × le dit', t => {
  const seul = choixSeul(t);
  seul.pick(30);
  let prevented = false;
  seul.heard.keydown({ key: 'Escape', preventDefault: () => (prevented = true), stopPropagation() {} });
  assert.deepEqual([prevented, seul.$('library-bar').hidden, seul.page.activeElement === seul.$('library-all')], [true, true, true]);
});

test('une prise supprimée par son menu : la main à celle qui prend sa place', async t => {
  const { $, node, page } = fausseLaPage(t),
    records = [30, 29, 28].map(take => ({ id: 'r' + take, conversationId: 'c', outputs: [{ take }] })),
    asked = [],
    a = {
      $, node, icon: () => node('svg'), cards: new Map(), owners: new WeakMap(), filter: {}, drawn: 0,
      projectName: () => 'P', titleOf: () => 'C', hideFiche() {}, paintWindow() {}, unwant() {}, leave() {},
      takeMenu: (record, card, pick, hooks) => asked.push(hooks),
      model: records.map(record => ({ key: record.id, record })),
      refresh: async () => {
        a.model = a.model.filter(item => item.record !== records[1]);
      },
    };
  setupTuiles(a);
  const tiles = new Map(records.map(record => [record.id, a.tile(record, record.id)]));
  tiles.get('r29').card.oncontextmenu({ preventDefault() {} });
  asked[0].gone();
  await new Promise(fini => setTimeout(fini));
  assert.equal(page.activeElement, tiles.get('r28').pick);
});
