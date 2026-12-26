import test, { mock } from 'node:test';
import assert from 'node:assert/strict';
import { ligneDeLlama } from '../public/parametres/llama.mjs';

/**
 * The line of llama.cpp in Paramètres › Application › Versions (public/parametres/llama.mjs), as the page follows an
 * installation: `jobs`, one answer of GET /api/llama after the other, the last one again once they are all given;
 * `news`, what GET /api/llama/news says.
 */
async function line(jobs, { refuse = null, news = { stable: null, ours: false, error: '' } } = {}) {
  const element = () => ({ textContent: '', dataset: {}, setAttribute() {} }),
    text = element(),
    go = { ...element(), hidden: true, onclick: null },
    parts = { 'llama-note': text, 'llama-go': go, 'llama-choix': element(), 'llama-sorte': element(), 'engine-locate': element() },
    asked = [],
    bodies = [];
  const { chercher, suivre, installer } = ligneDeLlama({
    $: id => parts[id],
    lire: () => ({ marche: '' }),
    dire() {},
    mot() {},
    marquer() {},
    installee: async () => {},
    tenu: () => false,
    api: async (route, body) => {
      asked.push(body ? 'POST ' + route : 'GET ' + route);
      if (body) bodies.push(body);
      if (refuse?.(route, body)) throw new Error('Le serveur ne répond pas.');
      return { json: async () => (route === 'llama/news' ? news : jobs.length > 1 ? jobs.shift() : jobs[0]) };
    },
  });
  // (The pause between two readings.)
  const pressed = action => async (...args) => {
    const pause = mock.method(globalThis, 'setTimeout', done => setImmediate(done));
    try {
      return await action(...args);
    } finally {
      pause.mock.restore();
    }
  };
  return { text, go, asked, bodies, follow: pressed(suivre), installer: pressed(installer), chercher };
}

test('an installation of llama.cpp that stopped gives its button back, to ask again (0.6.398)', async () => {
  // « …s'est arrêtée là : relancez-la », said the line, its button hidden until the tab was opened again.
  const stopped = 'La connexion a été coupée pendant le téléchargement. L’installation s’est arrêtée là : relancez-la.',
    downloading = { state: 'downloading', step: 'Téléchargement…', received: 1, total: 2 };
  let page = await line([downloading, { state: 'error', error: stopped, ours: false }]);
  await page.follow();
  assert.equal(page.text.textContent, stopped);
  assert.deepEqual([page.go.hidden, page.go.textContent], [false, 'Installer']);
  // Clicked: the installation is asked again, the button hidden while it goes.
  page.asked.length = 0;
  await page.go.onclick();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(page.asked[0], 'POST llama/install');
  // One of ours already in use: the button is the one of an update.
  page = await line([{ state: 'error', error: stopped, ours: true }]);
  await page.follow();
  assert.deepEqual([page.go.hidden, page.go.textContent], [false, 'Mettre à jour']);
});

test('(24/12) l’expérimentale choisie, arrêtée en route, se redemande telle quelle ; sans choix, la stable', async () => {
  const arretee = { state: 'error', error: 'La connexion a été coupée.', ours: true };
  for (const [job, demandee] of [[{ ...arretee, tag: 'b13689' }, { tag: 'b13689' }], [arretee, {}]]) {
    const page = await line([job]);
    await page.follow();
    await page.go.onclick();
    assert.deepEqual(page.bodies.map(corps => ({ ...corps })), [demandee]);
  }
  // Axolithe injoignable pendant l'installation : la même encore, pas la stable à sa place.
  let muet = false;
  const page = await line([{ state: 'downloading', step: 'Téléchargement…', received: 1, total: 2, tag: 'b13689' }], { refuse: route => route === 'llama' && (muet || !(muet = true)) });
  await page.follow();
  assert.deepEqual([page.text.textContent, page.go.hidden], ['Le serveur ne répond pas.', false]);
  await page.go.onclick();
  assert.deepEqual(page.bodies.map(corps => ({ ...corps })), [{ tag: 'b13689' }]);
});

test('while an installation of llama.cpp goes on, its button stays hidden', async () => {
  const page = await line([
    { state: 'downloading', step: 'Téléchargement…', received: 1, total: 2 },
    { state: 'trying', step: 'Essai…' },
    { state: 'error', error: 'Installation annulée.', ours: false },
  ]);
  const seen = [];
  Object.defineProperty(page.go, 'hidden', {
    get: () => seen.at(-1),
    set: value => void seen.push(value),
  });
  await page.follow();
  // Hidden at each step of the installation, shown once it has stopped.
  assert.deepEqual(seen, [true, true, true, false]);
});

test('Axolithe redémarré ou injoignable pendant l’installation : la ligne ne reste pas sur « Installation… », son bouton revient', async () => {
  const repartie = await line([{ state: 'downloading', step: 'Téléchargement…', received: 1, total: 2 }, { state: 'idle' }]);
  await repartie.follow();
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual([repartie.text.textContent, repartie.asked.at(-1)], ['', 'GET llama/news']);
  for (const refuse of [route => route === 'llama', route => route === 'llama/install']) {
    const muette = await line([{ state: 'idle' }], { refuse });
    if (refuse('llama')) await muette.follow();
    else await muette.installer();
    assert.deepEqual([muette.text.textContent, muette.go.hidden], ['Le serveur ne répond pas.', false]);
  }
});

test('l’expérimentale refusée au clic, la stable à jour : le bouton qui revient la redemande, au lieu de ne rien faire', async () => {
  let refusee = true;
  const page = await line([{ state: 'error', error: 'Annulée.', tag: 'b13689', ours: true }], {
    refuse: route => route === 'llama/install' && refusee,
    news: { engine: true, ours: true, installed: 'b13368', stable: { tag: 'b13368' }, error: '' },
  });
  await page.chercher();
  await page.installer('b13689');
  assert.deepEqual([page.text.textContent, page.go.hidden, page.go.textContent], ['Le serveur ne répond pas.', false, 'Mettre à jour']);
  refusee = false;
  await page.go.onclick();
  assert.deepEqual(page.bodies, [{ tag: 'b13689' }, { tag: 'b13689' }]);
});
