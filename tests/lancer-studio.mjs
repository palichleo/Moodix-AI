/** Une création laissée à la file du serveur, puis suivie jusqu'à sa prise (public/studio/lancer.mjs). */
import assert from 'node:assert/strict';
import test from 'node:test';
import { fileDesCreations } from '../public/studio/file.mjs';
import { parLaFile } from '../public/studio/lancer.mjs';

const PROPOSITION = { requestId: 'q1', approvalToken: 'a1' },
  OU = { conversationId: 'c1', project: 'inbox' },
  tic = () => new Promise(suite => setImmediate(suite));

/** Un serveur : sa file, son dernier travail, et le fil qui dit la file à chaque changement (`dire`). */
function serveur({ refuse = null, partieAvant = false } = {}) {
  const demandes = [],
    fil = { ecouter: (nom, rappel) => (fil[nom] = rappel) },
    s = { demandes, vue: { pause: false, max: 20, elements: [] }, job: null, dire: () => fil.creations(structuredClone(s.vue)) };
  const api = async (route, corps) => {
    if (corps) demandes.push([route, corps]);
    if (route === 'tools/job') return { json: async () => structuredClone(s.job) };
    if (route === 'file' && corps) {
      if (refuse) throw new Error(refuse);
      const element = { id: 'e' + (s.vue.elements.length + 1), etat: 'attend', projet: corps.project, origine: corps.trace };
      s.vue.elements.push(element);
      return { json: async () => ({ element: { ...element } }) };
    }
    if (route === 'file/retirer' && partieAvant) {
      commence(s, { id: 'j1', state: 'running' });
      throw new Error('Cette création n’est plus dans la file.');
    }
    if (route === 'file/retirer') s.vue.elements = s.vue.elements.filter(un => un.id !== corps.id);
    return { json: async () => structuredClone(s.vue) };
  };
  s.file = fileDesCreations({ api });
  void s.file.suivre(fil);
  s.page = parLaFile({ api, file: s.file, pause: () => tic() });
  return s;
}
/** Celle qui se crée : son travail, l'élément en cours. */
function commence(s, job) {
  Object.assign(s.vue.elements[0], { etat: 'encours', jobId: job.id });
  s.job = job;
  s.dire();
}

test('laissée à la file, suivie à son tour, sa prise rendue', async () => {
  const s = serveur(),
    dits = [];
  let enFile = 0,
    partie = 0;
  const finie = s.page.run(PROPOSITION, { ...OU, onQueued: () => enFile++, onStart: () => partie++, onProgress: (...dit) => dits.push(dit) });
  await tic();
  await tic();
  assert.deepEqual(s.demandes[0], ['file', { ...PROPOSITION, trace: 'studio', ...OU }]);
  assert.deepEqual([enFile, partie], [1, 0]);
  commence(s, { id: 'j1', state: 'running', phase: 'chargement' });
  await tic();
  s.job = { id: 'j1', state: 'running', progress: '3 sur 8', fraction: 0.4, previewUrl: '/p.jpg', elapsed: { ms: 900 } };
  while (dits.length < 3) await tic();
  assert.deepEqual([partie, dits[0], dits.at(-1)], [1, ['Chargement', null, null, null], ['3 sur 8', 0.4, '/p.jpg', { ms: 900 }]]);
  s.job = { id: 'j1', state: 'done', record: { id: 'r1' } };
  s.vue.elements = [];
  s.dire();
  assert.deepEqual(await finie, { record: { id: 'r1' } });
});

test('une prise de bobine dit d’où elle vient et où elle va', async () => {
  const s = serveur(),
    place = { id: 'm1', plan: 'p2', from: 0 };
  void s.page.run(PROPOSITION, { ...OU, bobine: true, bobinePlace: place });
  await tic();
  assert.deepEqual(s.demandes[0][1], { ...PROPOSITION, trace: 'bobine', ...OU, bobine: place });
});

test('ratée : sa raison ; refusée par la file : la page le sait', async () => {
  const s = serveur(),
    finie = s.page.run(PROPOSITION, OU);
  await tic();
  Object.assign(s.vue.elements[0], { etat: 'echec', erreur: 'La mémoire a manqué.' });
  s.dire();
  assert.deepEqual(await finie, { record: null, failed: true, error: 'La mémoire a manqué.' });
  await assert.rejects(serveur({ refuse: 'La file est pleine.' }).page.run(PROPOSITION, OU), /La file est pleine/);
});

test('arrêtée : retirée si elle attend, coupée si elle se crée ; la prise déjà faite est gardée', async () => {
  const attend = serveur(),
    premier = new AbortController(),
    retiree = attend.page.run(PROPOSITION, { ...OU, signal: premier.signal });
  await tic();
  premier.abort();
  assert.deepEqual(await retiree, { record: null, cancelled: true });
  assert.ok(attend.demandes.some(([route, corps]) => route === 'file/retirer' && corps.id === 'e1'));
  for (const [job, rendu] of [
    [{ id: 'j1', state: 'cancelled' }, { record: null, cancelled: true }],
    [{ id: 'j1', state: 'cancelled', record: { id: 'r1' } }, { record: null, cancelled: true }],
    [{ id: 'j1', state: 'done', record: { id: 'r1' } }, { record: { id: 'r1' } }],
  ]) {
    const s = serveur(),
      arret = new AbortController(),
      finie = s.page.run(PROPOSITION, { ...OU, signal: arret.signal });
    await tic();
    commence(s, { id: 'j1', state: 'running' });
    await tic();
    arret.abort();
    while (!s.demandes.some(([route]) => route === 'tools/cancel')) await tic();
    assert.deepEqual(s.demandes.find(([route]) => route === 'tools/cancel')[1], { jobId: 'j1' });
    s.job = job;
    s.vue.elements = [];
    s.dire();
    assert.deepEqual(await finie, rendu);
  }
});

test('arrêtée à l’instant où elle part : la file ne la retire plus, elle est coupée', async () => {
  const s = serveur({ partieAvant: true }),
    arret = new AbortController(),
    finie = s.page.run(PROPOSITION, { ...OU, signal: arret.signal });
  await tic();
  arret.abort();
  for (let tours = 0; tours < 40 && !s.demandes.some(([route]) => route === 'tools/cancel'); tours++) await tic();
  assert.deepEqual(s.demandes.filter(([route]) => route === 'tools/cancel').map(([, corps]) => corps), [{ jobId: 'j1' }]);
  s.job = { id: 'j1', state: 'cancelled' };
  s.vue.elements = [];
  s.dire();
  assert.deepEqual(await finie, { record: null, cancelled: true });
});

test('la suivante déjà partie : la prise est faite, son travail ne se lit plus', async () => {
  const s = serveur(),
    finie = s.page.run(PROPOSITION, OU);
  await tic();
  commence(s, { id: 'j1', state: 'running' });
  await tic();
  s.job = { id: 'j2', state: 'running' };
  s.vue.elements = [{ id: 'e9', etat: 'encours', jobId: 'j2', projet: 'inbox', origine: 'studio' }];
  s.dire();
  assert.deepEqual(await finie, { record: null, made: true });
});

test('celle que personne ne suit ici est dite : ni une des nôtres, ni une du Chat', async () => {
  const s = serveur();
  await tic();
  s.vue.elements = [{ id: 'e7', etat: 'encours', projet: 'inbox', origine: 'chat' }];
  s.dire();
  assert.equal(s.page.inconnue(), null);
  s.vue.elements = [{ id: 'e8', etat: 'encours', jobId: 'j8', projet: 'inbox', origine: 'studio' }];
  s.dire();
  assert.equal(s.page.inconnue().id, 'e8');
  s.job = { id: 'j8', state: 'done', record: { id: 'r8' } };
  const suivie = s.page.run(null, { element: s.page.inconnue() });
  assert.equal(s.page.inconnue(), null);
  await tic();
  s.vue.elements = [];
  s.dire();
  assert.deepEqual(await suivie, { record: { id: 'r8' } });
});

test('le cadre de ce qui se crée (largeur, hauteur) est dit une fois, dès que le serveur le connaît', async () => {
  const s = serveur(),
    cadres = [],
    cadre = { media: 'video', largeur: 768, hauteur: 448 };
  let dits = 0;
  const finie = s.page.run(PROPOSITION, { ...OU, onForme: un => cadres.push(un), onProgress: () => dits++ });
  await tic();
  commence(s, { id: 'j1', state: 'running', fraction: 0.1, proposal: { cadre } });
  while (dits < 3) await tic();
  s.job = { id: 'j1', state: 'done', record: { id: 'r1' } };
  s.vue.elements = [];
  s.dire();
  await finie;
  assert.deepEqual(cadres, [cadre]);
});
