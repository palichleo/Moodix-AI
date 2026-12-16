/** Un tour conduit par le serveur, montré par la page (public/tours.mjs) : ce que le fil dit, et ce qu'il en reste. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tourParLeServeur } from '../public/tours.mjs';

/** Le fil du serveur : `dire` envoie un événement du tour à la page. */
function fauxFil() {
  const ecoutes = new Map();
  return {
    ecouter(nom, faire) {
      ecoutes.set(nom, faire);
      return () => ecoutes.delete(nom);
    },
    dire: evenement => ecoutes.get('tour')?.({ id: 't1', conversationId: 'c1', ...evenement }),
  };
}

/** Les lignes « Le modèle se charge » encore là : une par `modelLoading` montrée et pas arrêtée. */
function page() {
  const lignes = new Set();
  const modelLoading = () => {
    const ligne = {};
    return { show: () => lignes.add(ligne), stop: () => lignes.delete(ligne), fail() {} };
  };
  const vue = () => ({ body: { replaceChildren() {} }, note: {}, reasoning: {}, thoughts: {}, article: {} });
  const ui = new Proxy(
    { modelLoading, assistantMessage: vue, shownHere: () => true, node: () => ({}), citedTakes: { show() {} } },
    { get: (moi, nom) => moi[nom] ?? (() => undefined) },
  );
  return { lignes, modelLoading, ui, vue };
}

async function tour(evenements, { signal = new AbortController().signal } = {}) {
  const fil = fauxFil(),
    { lignes, modelLoading, ui, vue } = page(),
    demandes = [],
    api = async (route, body) => {
      demandes.push({ route, body });
      return { json: async () => ({ id: 't1' }) };
    },
    vues = [];
  const fini = tourParLeServeur({
    api,
    fil,
    ui,
    signal,
    talkId: 'c1',
    view: vue(),
    history: [],
    content: 'un chat qui vole',
    loading: modelLoading(),
    started: 0,
    poser() {},
  }).catch(() => {});
  // Les événements se lisent un par un, dans l'ordre : le temps de les lire après chacun.
  const lire = () => new Promise(resolve => setTimeout(resolve, 5));
  await lire();
  for (const evenement of evenements) {
    fil.dire(evenement);
    await lire();
    vues.push(lignes.size);
  }
  await fini;
  return { vues, reste: lignes.size, demandes };
}

const apres = { quoi: 'attend-modele', apres: true },
  fin = { quoi: 'etat', etat: 'fini', tour: { etat: 'fini', fin: {} } };

test('après une création, le modèle qui revient se dit sur une seule ligne, retirée dès qu’il est là', async () => {
  // Le serveur le redit à chaque progrès du chargement : douze fois chez l'utilisateur, douze chronomètres sans fin.
  const { vues, reste } = await tour([...Array(12).fill(apres), { quoi: 'etat', etat: 'modele', tour: {} }, fin]);
  assert.deepEqual(vues.slice(0, 12), Array(12).fill(1));
  assert.equal(vues[12], 0);
  assert.equal(reste, 0);
});

test('le tour fini, échoué ou sans un mot de plus ne laisse aucune ligne de chargement', async () => {
  for (const suite of [
    [fin],
    [{ quoi: 'etat', etat: 'echec', tour: { etat: 'echec', fin: { erreur: 'non' } } }],
    [{ quoi: 'fin-discrete', nouvelle: true }, fin],
    [{ quoi: 'suite', note: '' }, fin],
  ]) {
    const { vues, reste } = await tour([apres, apres, ...suite]);
    assert.equal(vues[1], 1);
    assert.equal(vues[2], 0, JSON.stringify(suite[0]));
    assert.equal(reste, 0);
  }
});

test('un message déclenche un seul tour, même si le serveur échoue après le début de la réponse', async () => {
  for (const suite of [[fin], [{ quoi: 'etat', etat: 'echec', tour: { etat: 'echec', fin: { erreur: 'coupure' } } }]]) {
    const { demandes } = await tour([apres, ...suite]);
    assert.deepEqual(demandes.map(item => item.route), ['tours']);
    assert.equal(demandes[0].body.conversationId, 'c1');
    assert.deepEqual(demandes[0].body.message, { role: 'user', content: 'un chat qui vole' });
  }
});
