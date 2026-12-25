/** Au lancement, toutes les prises ne se lisent qu'une fois (public/page/prises-du-depart.mjs). */
import assert from 'node:assert/strict';
import test from 'node:test';
import { prisesDuDepart, prisesDuProjet } from '../public/page/prises-du-depart.mjs';

const prise = (id, conversationId, plus = {}, ...sorties) => ({ id, conversationId, projectId: 'inbox', outputs: sorties.length ? sorties : [{ take: 1 }], ...plus });
const ids = lues => [lues.runs, lues.partialRuns ?? []].map(liste => liste.map(({ id }) => id));

/** Une page dont le serveur rend ces prises ; `demandes` : ce qu'elle lui a demandé. */
function page(runs, { refus = [] } = {}) {
  const demandes = [];
  const api = async (route, ...suite) => {
    demandes.push([route, ...suite].length > 1 ? [route, ...suite] : route);
    if (refus.some(debut => route.startsWith(debut))) throw new Error('non');
    const valeur = route.startsWith('takes/preview') ? { count: 0, first: 12, last: 11 } : route.startsWith('library') ? { runs } : { runs: ['relues'] };
    return { json: async () => valeur };
  };
  return { demandes, depart: prisesDuDepart(api) };
}

test('les prises d’un projet, tirées de toutes : ses conversations et celle qui est ouverte, sans les autres', () => {
  const toutes = [prise('a', 'c1'), prise('b', 'c2', { projectId: 'p' }), prise('c', 'c3', { unsaved: true }), prise('d', 'studio', { legacy: true }), prise('e', 'c1', {}, { gone: true }, { take: 4 })];
  assert.deepEqual(ids(prisesDuProjet(toutes, 'inbox')), [['a'], ['e']]);
  assert.deepEqual(ids(prisesDuProjet(toutes, 'inbox', 'c3')), [['a', 'c'], ['e']]);
  assert.deepEqual(ids(prisesDuProjet(toutes, 'p')), [['b'], []]);
  assert.equal(prisesDuProjet(toutes, 'inbox', 'c2'), null, 'gardée dans un autre projet : relue');
  // Rien de ce que `library` y ajoute ne reste, comme `project-gallery` ne le dit pas.
  assert.deepEqual(prisesDuProjet(toutes, 'inbox', 'c3').runs[1], { id: 'c', conversationId: 'c3', outputs: [{ take: 1 }] });
});

test('une création de plusieurs images dit ses bobines pour elle entière ; dites à moitié, elle est relue', () => {
  const avec = (...listes) => [prise('a', 'c1', {}, ...listes.map((montages, rang) => ({ take: rang, ...(montages ? { montages } : {}) })))];
  assert.deepEqual(prisesDuProjet(avec(['Film'], null), 'inbox').runs, [{ id: 'a', conversationId: 'c1', outputs: [{ take: 0 }, { take: 1 }], montages: ['Film'] }]);
  assert.equal(prisesDuProjet(avec(['Film'], ['Autre']), 'inbox'), null);
});

test('au lancement, le Studio prend ses prises dans ce que la lumière a lu, une seule fois', async () => {
  const { demandes, depart } = page([prise('a', 'c1')]);
  assert.equal((await (await depart.lumiere('library?images=0')).json()).runs.length, 1);
  assert.deepEqual(await (await depart.studio('project-gallery/inbox?images=0&conversation=c1')).json(), { runs: [{ id: 'a', conversationId: 'c1', outputs: [{ take: 1 }] }], nextTake: 12 });
  assert.deepEqual(demandes, ['library?images=0', 'takes/preview?project=inbox&conversation=c1']);
  // Ensuite, et pour tout le reste, le serveur répond.
  assert.deepEqual((await (await depart.studio('project-gallery/inbox?images=0')).json()).runs, ['relues']);
  await depart.studio('gallery/mark', { id: 'a' });
  assert.deepEqual(demandes.slice(2), ['project-gallery/inbox?images=0', ['gallery/mark', { id: 'a' }]]);
});

test('une prise faite depuis, ou une lecture ratée : le Studio relit les siennes', async () => {
  for (const [refus, change] of [[[], true], [['library'], false], [['takes/preview'], false]]) {
    const { depart } = page([prise('a', 'c1')], { refus });
    const lumiere = depart.lumiere('library?images=0').catch(() => 'ratée');
    if (change) depart.oublier();
    assert.deepEqual((await (await depart.studio('project-gallery/inbox?images=0')).json()).runs, ['relues'], String(refus));
    await lumiere;
  }
  // Faite pendant que le Studio attendait la réponse.
  const { depart } = page([prise('a', 'c1')]);
  void depart.lumiere('library?images=0');
  const attendue = depart.studio('project-gallery/inbox?images=0');
  depart.oublier();
  assert.deepEqual((await (await attendue).json()).runs, ['relues']);
});
