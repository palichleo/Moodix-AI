/** « Vos LLM » lue d'avance (app.js, llmsAhead) : la page dessinée et au repos, jamais avant, jamais sous des Paramètres ouverts. */
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';

const source = (await readFile(new URL('../public/app.js', import.meta.url), 'utf8')).replaceAll('\r\n', '\n');
const morceau = debut => {
  const ici = source.indexOf(debut);
  assert.ok(ici >= 0, debut);
  return source.slice(ici, source.indexOf('\n}\n', ici) + 3);
};
const LANCEE = source.match(/void screensDone\b[^\n]*llmsAhead[^\n]*;/)?.[0];

/** Le démarrage de la page, tenu à la main : `dessinee()`, puis `repos()`. */
async function demarrer(settingsSession = 0) {
  const lues = [],
    mises = [],
    etat = { settingsSession };
  let dessinee, repos;
  runInNewContext([morceau('function atRest()'), morceau('async function llmsAhead()'), LANCEE].join('\n'), {
    state: etat,
    screensDone: new Promise(fini => (dessinee = fini)),
    requestIdleCallback: (rappel, { timeout }) => ((repos = rappel), assert.ok(timeout <= 2000)),
    api: async route => (lues.push(route), { json: async () => ({ models: ['un'] }) }),
    applyModelLibrary: liste => mises.push(liste),
  });
  const passer = () => new Promise(setImmediate);
  await passer();
  return { lues, mises, etat, dessinee: async () => (dessinee(), passer()), repos: async () => (repos?.(), passer()), attendRepos: () => Boolean(repos) };
}

test('la liste des LLM ne retarde pas l’ouverture : lue une fois la page dessinée, puis au repos', async () => {
  const page = await demarrer();
  assert.deepEqual([page.lues, page.attendRepos()], [[], false]);
  await page.dessinee();
  assert.deepEqual([page.lues, page.attendRepos()], [[], true]);
  await page.repos();
  assert.deepEqual([page.lues, page.mises.length], [['models'], 1]);
});

test('les Paramètres ouverts entre-temps la lisent eux-mêmes', async () => {
  const page = await demarrer();
  await page.dessinee();
  page.etat.settingsSession = 1;
  await page.repos();
  assert.deepEqual([page.lues, page.mises], [[], []]);
});
