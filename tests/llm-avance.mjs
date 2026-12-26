/** « Vos LLM » lue d'avance (page/demarrage.mjs, lireLesLLMEnAvance) : la page dessinée et au repos, jamais avant, jamais sous des Paramètres ouverts. */
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { demarrage } from '../public/page/demarrage.mjs';
import { memoryOf, modelesLocaux } from '../public/parametres/llm/modele.mjs';
import { assembler, poserLeMonde } from './fixtures/axolithe.mjs';
import { poserPage } from './fixtures/page.mjs';

// (Le démarrage de la page la demande.)
assert.match(await readFile(new URL('../public/app.js', import.meta.url), 'utf8'), /^ {2}lireLesLLMEnAvance\(\);\r?$/m);

/** Le démarrage de la page, tenu à la main : `dessinee()`, puis `repos()`. */
async function demarrer(t, settingsSession = 0) {
  const { $ } = poserPage(t),
    lues = [],
    mises = [],
    etat = { settingsSession, config: {} };
  let repos;
  document.documentElement = $('racine');
  poserLeMonde({ requestIdleCallback: (rappel, { timeout }) => ((repos = rappel), assert.ok(timeout <= 2000)) }, t);
  const axolithe = assembler(
    {
      $,
      state: etat,
      node: () => $('choix'),
      api: async route => (lues.push(route), { json: async () => ({ models: [{ id: 'un' }] }) }),
      renderLLMList: () => mises.push(etat.models.map(un => un.id)),
    },
    modelesLocaux,
    demarrage,
  );
  axolithe.lireLesLLMEnAvance();
  const passer = () => new Promise(setImmediate);
  await passer();
  return { lues, mises, etat, dessinee: async () => (axolithe.screensReady(), passer()), repos: async () => (repos?.(), passer()), attendRepos: () => Boolean(repos) };
}

test('la liste des LLM ne retarde pas l’ouverture : lue une fois la page dessinée, puis au repos', async t => {
  const page = await demarrer(t);
  assert.deepEqual([page.lues, page.attendRepos()], [[], false]);
  await page.dessinee();
  assert.deepEqual([page.lues, page.attendRepos()], [[], true]);
  await page.repos();
  assert.deepEqual([page.lues, page.mises.length], [['models'], 1]);
});

test('les Paramètres ouverts entre-temps la lisent eux-mêmes', async t => {
  const page = await demarrer(t);
  await page.dessinee();
  page.etat.settingsSession = 1;
  await page.repos();
  assert.deepEqual([page.lues, page.mises], [[], []]);
});

test('la page d’un LLM : le bloc « Contexte », trouvé aussi par « mémoire », sans réglage de ses bits', async () => {
  const html = await readFile(new URL('../public/index.html', import.meta.url), 'utf8'),
    page = html.slice(html.indexOf('data-settings-page="llm"'), html.indexOf('data-settings-page="ajout"')),
    blocs = [...page.matchAll(/data-settings-section="([^"]*)"/g)].map(([, nom]) => nom);
  assert.ok(blocs.includes('Contexte') && !blocs.includes('Mémoire'), blocs.join());
  const bloc = page.slice(page.indexOf('data-settings-section="Contexte"')).split('</section>')[0];
  assert.match(bloc, /<h3>Contexte<\/h3>/);
  assert.match(bloc, /data-settings-keywords="[^"]*mémoire/);
  assert.match(bloc, />Contexte total<[^]*>Sortie maximale</);
  assert.doesNotMatch(page, /Mémoire de la conversation|llm-kv/);
  assert.match(html, /data-settings-section="Mémoire"><h3>Mémoire</, 'le bloc des souvenirs garde son nom');
  // Gardé par une version d'avant : ni montré, ni renvoyé.
  assert.deepEqual(memoryOf({ contextSize: 8192, gpuLayers: 999, kvCache: 'f16', mtp: 'never' }), {
    contextSize: 8192,
    maxOutputTokens: null,
    gpuLayers: 999,
    mtp: 'never',
  });
});
