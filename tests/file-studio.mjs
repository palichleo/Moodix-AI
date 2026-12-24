/** La file des créations, vue de la page (public/studio/file.mjs) : le serveur la tient. */
import assert from 'node:assert/strict';
import test from 'node:test';
import { blocDeLaFile, fileDesCreations, motsDeLaFile } from '../public/studio/file.mjs';
import { attendre, poserPage } from './fixtures/page.mjs';

const un = (id, plus = {}) => ({ id, etat: 'attend', conversationId: 'c1', projet: 'inbox', media: 'image', workflowName: 'Krea 2', prompt: 'Le phare ' + id, origine: 'studio', ...plus });

/** Un serveur qui tient une file, comme `POST /api/file/…` ; ses événements vont à la page. */
function serveur(elements = []) {
  const vue = { pause: false, max: 3, elements },
    demandes = [],
    ecoutes = {},
    gestes = {
      'file/pause': ({ pause }) => (vue.pause = pause),
      'file/retirer': ({ id }) => (vue.elements = vue.elements.filter(e => e.id !== id)),
      'file/relancer': ({ id }) => (vue.elements = vue.elements.map(e => (e.id === id ? { ...e, etat: 'attend', erreur: undefined } : e))),
      'file/vider': () => (vue.elements = vue.elements.filter(e => e.etat === 'encours')),
    };
  const api = async (route, corps) => {
    if (corps) demandes.push([route, corps]);
    if (route === 'file' && corps) {
      const element = un('neuve', { prompt: corps.arguments.prompt });
      vue.elements = [...vue.elements, element];
      return { json: async () => ({ element }) };
    }
    if (route === 'file/retirer' && corps.id === 'refusee') throw new Error('Elle est partie.');
    gestes[route]?.(corps);
    return { json: async () => structuredClone(vue) };
  };
  return { api, vue, demandes, fil: { ecouter: (genre, rappel) => (ecoutes[genre] = rappel) }, dire: genre => ecoutes[genre](structuredClone(vue)) };
}

test('la page suit la file du serveur : à l’ouverture, à chaque événement, après un trou', async () => {
  const s = serveur([un('a', { etat: 'encours', jobId: 'j1' }), un('b')]),
    file = fileDesCreations(s),
    vues = [];
  file.ecouter(vue => vues.push(vue.elements.length));
  await file.suivre(s.fil);
  assert.deepEqual([file.enCours().id, file.attendent().map(e => e.id), file.pleine()], ['a', ['b'], false]);
  s.vue.elements.push(un('c'), un('d'));
  s.dire('creations');
  assert.equal(file.pleine(), true);
  // La même chose redite ne redessine rien.
  s.dire('creations');
  assert.deepEqual(vues, [2, 4]);
  s.vue.elements = [];
  s.dire('trou');
  await attendre();
  assert.deepEqual([vues, file.enCours()], [[2, 4, 0], null]);
});

test('la file est pleine quand le serveur la dit pleine : un film compte pour une, ni un échec ni celle d’une réponse', async () => {
  const plan = id => un(id, { bobine: { projet: 'inbox', id: 'film', plan: id } }),
    s = serveur([...['p1', 'p2', 'p3', 'p4'].map(plan), un('r', { etat: 'echec' }), un('t', { tour: true })]),
    file = fileDesCreations(s);
  await file.lire();
  assert.equal(file.pleine(), false);
  s.vue.elements.push(un('x', { etat: 'encours' }), un('y'));
  await file.lire();
  assert.equal(file.pleine(), true);
});

test('une création mise dans la file part telle que demandée, et la file la montre aussitôt', async () => {
  const s = serveur(),
    file = fileDesCreations(s),
    corps = { name: 'create_image', arguments: { prompt: 'Le phare' }, conversationId: 'c1', project: 'inbox' };
  assert.equal((await file.ajouter(corps)).element.id, 'neuve');
  assert.deepEqual(s.demandes, [['file', corps]]);
  assert.deepEqual(file.attendent().map(e => e.prompt), ['Le phare']);
});

test('le bloc : combien attendent, la pause, une croix par ligne, vider ; rien n’attend : il n’est pas là', async t => {
  poserPage(t);
  const s = serveur([un('a', { etat: 'encours' }), un('b'), un('c', { media: 'video' })]),
    file = fileDesCreations(s);
  await file.suivre(s.fil);
  const bloc = blocDeLaFile({ file }),
    lignes = () => [...bloc.querySelectorAll('.file-ligne')].map(e => e.dataset.id),
    [pause, vider] = bloc.querySelector('.file-tete').querySelectorAll('.bouton-icone');
  assert.deepEqual([bloc.hidden, bloc.querySelector('.file-tete').textContent, lignes()], [false, '2 en attente', ['b', 'c']]);
  pause.onclick();
  await attendre();
  assert.deepEqual([bloc.querySelector('.file-tete').textContent, pause.getAttribute('aria-label')], ['2 en attente, en pause', 'Reprendre']);
  bloc.querySelector('.file-ligne .bouton-icone').onclick();
  await attendre();
  assert.deepEqual(lignes(), ['c']);
  vider.onclick();
  await attendre();
  assert.equal(bloc.hidden, true);
  assert.deepEqual(s.demandes.map(([route]) => route), ['file/pause', 'file/retirer', 'file/vider']);
});

test('une création ratée reste, avec sa raison, jusqu’à « Relancer » ou sa croix ; un refus du serveur se dit', async t => {
  poserPage(t);
  const s = serveur([un('r', { etat: 'echec', erreur: 'La carte manque de mémoire.' }), un('refusee')]),
    file = fileDesCreations(s),
    dites = [];
  await file.suivre(s.fil);
  const bloc = blocDeLaFile({ file, rater: erreur => dites.push(erreur.message) }),
    [ratee, autre] = bloc.querySelectorAll('.file-ligne');
  assert.match(ratee.querySelector('.coupe').dataset.tip, /^La carte manque de mémoire\.\nLe phare r/);
  autre.querySelector('.bouton-icone').onclick();
  await attendre();
  assert.deepEqual(dites, ['Elle est partie.']);
  ratee.querySelector('.bouton').onclick();
  await attendre();
  assert.deepEqual(s.demandes.at(-1), ['file/relancer', { id: 'r' }]);
  assert.equal(motsDeLaFile(file.pause ? {} : { pause: false, elements: file.elements() }), '2 en attente');
});

test('« Modifier » une ratée : au Studio de la reprendre ; quand il ne peut pas, grisé avec sa raison', async t => {
  poserPage(t);
  const s = serveur([un('a', { etat: 'echec', erreur: 'Trop grande.' }), un('b', { etat: 'echec', erreur: 'Trop grande.' }), un('c')]),
    file = fileDesCreations(s),
    reprises = [];
  await file.suivre(s.fil);
  const bloc = blocDeLaFile({ file, reprise: () => ({ faire: une => reprises.push(une.id), empeche: une => (une.id === 'b' ? 'Demandée dans le Chat.' : '') }) }),
    crayons = [...bloc.querySelectorAll('.file-ligne')].map(ligne => ligne.querySelector('[aria-label="Modifier"]'));
  assert.deepEqual(crayons.map(un => un && [un.dataset.tip, un.getAttribute('aria-disabled')]), [['Modifier', null], ['Demandée dans le Chat.', 'true'], null]);
  for (const crayon of crayons) crayon?.onclick();
  assert.deepEqual(reprises, ['a']);
});
