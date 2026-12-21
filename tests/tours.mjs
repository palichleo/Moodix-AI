/** Un tour conduit par le serveur, montré par la page (public/tours.mjs) : ce que le fil dit, et ce qu'il en reste. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { reprendreLeTour, tourParLeServeur, tourVivant, vueDuTourEnCours } from '../public/tours.mjs';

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
    poses = [],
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
    poser: change => poses.push(change),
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
  return { vues, reste: lignes.size, demandes, poses };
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

test('« En attente » laisse place à la réponse dès que le modèle répond, pas avant', async () => {
  const contexte = { quoi: 'etat', etat: 'contexte', tour: {} },
    modele = { quoi: 'etat', etat: 'modele', tour: {} },
    attente = ({ poses }) => poses.filter(change => 'waitingForModel' in change).map(change => change.waitingForModel);
  assert.deepEqual(attente(await tour([contexte, fin])), []);
  assert.deepEqual(attente(await tour([contexte, modele, fin])), [false]);
});

/** Un tour repris (la page rechargée) : ce que la page a demandé au serveur, et ce que `relire` a reçu. */
async function repris(etatDuServeur, faire = async () => {}) {
  const fil = fauxFil(),
    { ui } = page(),
    demandes = [],
    relus = [],
    ordre = [],
    controleur = new AbortController(),
    api = async route => {
      demandes.push(route);
      const vivant = { tour: { id: 't1', etat: 'modele' } },
        corps = route === 'tours?conversation=c1' ? vivant : { etat: etatDuServeur };
      return { json: async () => corps };
    };
  const tour = await tourVivant(api, 'c1');
  const fini = reprendreLeTour({
    api,
    fil,
    ui,
    conversationId: 'c1',
    tour,
    signal: controleur.signal,
    debut: () => ordre.push('debut'),
    fin: () => ordre.push('fin'),
    relire: async (id, dit) => {
      ordre.push('relire');
      relus.push({ id, ...dit });
    },
  });
  await new Promise(resolve => setTimeout(resolve, 5));
  await faire({ fil, controleur });
  await fini;
  return { demandes, relus, ordre };
}

test('« Interrompre » sur un tour repris l’arrête au serveur, et la page le dit arrêté ici', async () => {
  const { demandes, relus, ordre } = await repris('modele', async ({ fil, controleur }) => {
    controleur.abort();
    await new Promise(resolve => setTimeout(resolve, 5));
    fil.dire({ quoi: 'etat', etat: 'interrompu', tour: { etat: 'interrompu', fin: {} } });
  });
  assert.ok(demandes.includes('tours/t1/arreter'));
  assert.ok(!demandes.includes('tools/cancel'));
  assert.deepEqual(relus, [{ id: 'c1', arrete: true }]);
  assert.deepEqual(ordre, ['debut', 'fin', 'relire']);
});

test('un tour repris fini avant que la page n’écoute est relu à sa fin, sans rester occupé', async () => {
  const { demandes, relus } = await repris('fini');
  assert.ok(demandes.includes('tours/t1'));
  assert.deepEqual(relus, [{ id: 'c1', arrete: false }]);
});

test('un tour repris continue dans la réponse où ce qu’il a déjà fait est dessiné, sans second en-tête', async () => {
  const messages = [
      { role: 'user', content: 'Avant.' },
      { role: 'assistant', content: 'Réponse d’avant.' },
      { role: 'user', content: 'Lance.' },
      { role: 'assistant', content: 'Je lance.', tool_calls: [] },
      { role: 'tool', content: 'ok' },
      { role: 'user', internal: true, content: 'Copies.' },
      { role: 'assistant', content: 'Encore.', tool_calls: [] },
    ],
    vues = new Map([[1, 'avant'], [3, 'premiere'], [6, 'derniere']]);
  assert.equal(vueDuTourEnCours(vues, messages), 'derniere');
  // Rien d'écrit encore dans ce tour : une réponse neuve, jamais celle d'avant.
  assert.equal(vueDuTourEnCours(new Map([[1, 'avant']]), messages.slice(0, 3)), null);
  assert.equal(vueDuTourEnCours(null, undefined), null);
  const fil = fauxFil(),
    { ui, vue } = page(),
    parents = [];
  const fini = reprendreLeTour({
    api: async () => ({ json: async () => ({ etat: 'modele' }) }),
    fil,
    ui: new Proxy(ui, { get: (moi, nom) => (nom === 'assistantMessage' ? parent => (parents.push(parent), vue()) : moi[nom]) }),
    conversationId: 'c1',
    tour: { id: 't1', etat: 'modele' },
    vue: 'derniere',
    debut() {},
    fin() {},
    relire: async () => {},
  });
  fil.dire({ quoi: 'etat', etat: 'fini', tour: { etat: 'fini', fin: {} } });
  await fini;
  assert.deepEqual(parents, ['derniere']);
});

test('un tour fini ou un serveur muet ne se reprend pas', async () => {
  const repond = corps => async () => ({ json: async () => corps });
  assert.equal(await tourVivant(repond({ tour: { id: 't1', etat: 'fini' } }), 'c1'), null);
  assert.equal(await tourVivant(repond({ tour: null }), 'c1'), null);
  assert.equal(
    await tourVivant(async () => {
      throw new Error('coupé');
    }, 'c1'),
    null,
  );
  const vivant = { id: 't1', etat: 'attente' };
  assert.deepEqual(await tourVivant(repond({ tour: vivant }), 'c1'), vivant);
});
