/** L'annonce d'une création finie : quand parler, quoi compter, et sa bulle (public/fenetre/annonce.mjs). */
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { AU_REPOS, DUREE, aAnnoncer, annonceDesCreations, arrivent, fermee, mots, prisesDe, rentre, videe } from '../public/fenetre/annonce.mjs';
import { attendre, poserPage } from './fixtures/page.mjs';

const prise = numero => ({ numero, projet: 'phare' });

test('une prise : « Prise 13 est prête » ; d’autres pendant la bulle : leur nombre, la dernière en vignette', () => {
  let etat = arrivent(AU_REPOS, [prise(13)]);
  assert.deepEqual(etat.bulle, { nombre: 1 });
  etat = arrivent(etat, [prise(14)]);
  assert.deepEqual([etat.bulle.nombre, etat.derniere.numero], [2, 14]);
  assert.deepEqual(mots(1, 13), ['Prise 13', 'est prête', 'l’ouvrir']);
  assert.deepEqual(mots(2, 14), ['2 prises', 'sont prêtes', 'ouvrir la dernière']);
  assert.equal(arrivent(etat, []), etat);
});

test('cinq créations à la suite : une annonce, puis le silence, puis le total à la file vide', () => {
  let etat = rentre(arrivent(AU_REPOS, [prise(1)]), false);
  assert.deepEqual([etat.bulle, etat.point, etat.muet], [null, true, true]);
  for (const numero of [2, 3, 4, 5]) etat = arrivent(etat, [prise(numero)]);
  assert.equal(etat.bulle, null);
  etat = videe(etat);
  assert.deepEqual([etat.bulle.nombre, etat.derniere.numero], [5, 5]);
  // Rentrée, la file vide : la suivante repart de un ; le point reste.
  etat = rentre(etat, true);
  assert.equal(videe(etat), etat);
  assert.deepEqual(arrivent(etat, [prise(6)]).bulle, { nombre: 1 });
  assert.equal(etat.point, true);
});

test('la file vide sans rien de plus (le reste a raté) : aucune seconde annonce', () => {
  const etat = videe(rentre(arrivent(AU_REPOS, [prise(1)]), false));
  assert.deepEqual([etat.bulle, etat.muet, etat.total, etat.point], [null, false, 0, true]);
});

test('la croix : pas de point ; la suite de la file attend la fin', () => {
  let etat = arrivent(fermee(false), [prise(2)]);
  assert.deepEqual([etat.bulle, etat.point], [null, false]);
  assert.deepEqual(videe(etat).bulle, { nombre: 1 });
  assert.deepEqual(arrivent(fermee(true), [prise(2)]).bulle, { nombre: 1 });
});

test('seulement là où la boule se voit, le petit chat fermé, et pas sous les yeux', () => {
  const lieu = (vue, autres) => ({ vue, projet: 'phare', chat: false, prise: false, ...autres });
  assert.equal(aAnnoncer(prise(1), lieu('library')), true);
  assert.equal(aAnnoncer(prise(1), lieu('chat')), false);
  assert.equal(aAnnoncer(prise(1), lieu('chat', { prise: true })), true);
  assert.equal(aAnnoncer(prise(1), lieu('library', { chat: true })), false);
  assert.equal(aAnnoncer(prise(1), lieu('studio')), false, 'le Studio du même projet');
  assert.equal(aAnnoncer(prise(1), lieu('studio', { projet: 'autre' })), true);
  assert.equal(aAnnoncer(prise(1), lieu('studio', { prise: true })), true);
  // Les Paramètres couvrent le Chat comme le Studio : la boule y est, elle le dit.
  for (const vue of ['chat', 'studio']) assert.equal(aAnnoncer(prise(1), lieu(vue, { reglages: true })), true, vue);
  assert.equal(aAnnoncer(prise(1), lieu('chat', { reglages: true, chat: true })), false);
});

test('les prises lues : les retirées et celles sans numéro ne comptent pas ; un son n’a pas de vignette', () => {
  const createdAt = '2026-12-22T10:00:00Z',
    lues = prisesDe(
      [
        { id: 'a', conversationId: 'x', createdAt, mediaType: 'audio', outputs: [{ take: 1, thumbUrl: '/x' }, { take: 2, removed: true }, {}] },
        { id: 'b', conversationId: 'y', createdAt, mediaType: 'video', outputs: [{ take: 3, originalUrl: '/film' }] },
        { id: 'c', conversationId: 'y', createdAt: '2026-12-21T10:00:00Z', outputs: [{ take: 4 }] },
      ],
      Date.parse(createdAt),
      id => (id === 'y' ? 'phare' : 'inbox'),
    );
  assert.deepEqual(
    lues.map(p => [p.cle, p.numero, p.projet, p.image, p.son]),
    [['a/0', 1, 'inbox', '', true], ['b/0', 3, 'phare', '', false]],
  );
});

/** La page : le fil, la conversation qui grandit, une horloge à la main. */
async function monter(t, { lieu = {} } = {}) {
  const { $, passer } = poserPage(t);
  const visibles = [],
    boule = document.createElement('button'),
    hote = $('top'),
    ici = { vue: 'library', projet: 'phare', chat: false, prise: false, ...lieu },
    runs = [{ id: 'ancienne', conversationId: 'conv', createdAt: '2000-01-01T00:00:00Z', mediaType: 'image', outputs: [{ take: 12, thumbUrl: '/12' }] }],
    lues = [],
    fil = new Map(),
    ouvertes = [];
  let arrivees = 0;
  document.addEventListener = (nom, geste) => visibles.push(geste);
  let minuteur = null;
  hote.append(boule);
  const annonce = annonceDesCreations({
    hote,
    boule,
    fil: { ecouter: (genre, rappel) => fil.set(genre, rappel) },
    api: async route => (lues.push(route), { json: async () => (route === 'file' ? { elements: [] } : route.startsWith('gallery/conv/') ? { outputs: [{ thumbUrl: '/tard' }] } : { runs: [...runs] }) }),
    projetDe: () => 'inbox',
    lieu: () => ici,
    ouvrir: (run, rang) => ouvertes.push([run.id, rang]),
    faites: () => arrivees++,
    minuterie: { dans: (rappel, ms) => (minuteur = { rappel, ms }), oublier: un => un === minuteur && (minuteur = null) },
  });
  await attendre();
  let numero = 12;
  const bulle = hote.querySelector('.annonce-bulle');
  return {
    boule,
    bulle,
    hote,
    lues,
    ouvertes,
    ici,
    passer,
    nom: () => bulle.querySelector('.annonce-voir').getAttribute('aria-label'),
    montree: () => !bulle.hidden,
    minuteur: () => minuteur,
    sonne: () => {
      const { rappel } = minuteur;
      minuteur = null;
      rappel();
    },
    cacher: oui => {
      document.hidden = oui;
      for (const geste of visibles) geste();
    },
    file: (...ids) => fil.get('creations')({ elements: ids.map(id => ({ id, etat: 'attend', conversationId: 'conv' })) }),
    arrivees: () => arrivees,
    async cree({ rate = false, video = false } = {}) {
      annonce.etat({ toolJob: { id: 'travail' + numero, conversationId: 'conv' } });
      if (!rate) runs.unshift({ id: 'run' + ++numero, conversationId: 'conv', createdAt: new Date().toISOString(), mediaType: 'image', outputs: [{ take: numero, thumbUrl: '/' + numero }] });
      if (video) Object.assign(runs[0], { mediaType: 'video', outputs: [{ take: numero }] });
      annonce.etat({ toolJob: null });
      await attendre(2);
    },
    voir: annonce.voir,
  };
}

test('rien au chargement ; une création dit « Prise 13 est prête » 9 secondes, puis laisse un point', async t => {
  const page = await monter(t);
  assert.equal(page.montree(), false);
  assert.deepEqual(page.lues, ['file'], 'aucune prise lue au démarrage');
  await page.cree();
  assert.equal(page.lues.at(-1), 'gallery/conv?images=0');
  assert.ok(page.hote.classList.contains('annonce-la'));
  assert.equal(page.montree(), true);
  assert.equal(page.nom(), 'Prise 13 est prête, l’ouvrir');
  assert.equal(page.bulle.querySelector('img').getAttribute('src'), '/13');
  assert.equal(page.bulle.closest('.annonce').getAttribute('role'), 'status');
  assert.equal(page.minuteur().ms, DUREE);
  assert.ok(page.boule.classList.contains('annonce'), 'les ondes');
  page.sonne();
  assert.equal(page.montree(), false);
  assert.equal(page.hote.classList.contains('annonce-la'), false);
  assert.ok(page.boule.classList.contains('nonvu'), 'le point');
  page.boule.click();
  assert.equal(page.boule.classList.contains('nonvu'), false);
});

test('cinq créations de la file : une seule bulle ; un clic ouvre la dernière, sans point', async t => {
  const page = await monter(t);
  page.file('a', 'b', 'c', 'd', 'e');
  for (let n = 0; n < 5; n++) await page.cree();
  assert.equal(page.nom(), '5 prises sont prêtes, ouvrir la dernière');
  page.bulle.querySelector('.annonce-voir').click();
  assert.deepEqual(page.ouvertes, [['run17', 0]]);
  assert.equal(page.montree(), false);
  assert.equal(page.boule.classList.contains('nonvu'), false);
});

test('rentrée avant la fin : silence, puis le total quand la file est vide', async t => {
  const page = await monter(t);
  page.file('a', 'b');
  await page.cree();
  page.sonne();
  await page.cree();
  assert.equal(page.montree(), false);
  page.file();
  await attendre(2);
  assert.equal(page.nom(), '2 prises sont prêtes, ouvrir la dernière');
});

test('une création ratée ou arrêtée n’annonce rien ; la croix ne laisse pas de point', async t => {
  const page = await monter(t);
  await page.cree({ rate: true });
  assert.equal(page.montree(), false);
  await page.cree();
  page.bulle.querySelector('.bouton-icone').click();
  assert.equal(page.montree(), false);
  assert.equal(page.boule.classList.contains('nonvu'), false);
});

test('fenêtre cachée : les 9 secondes ne comptent qu’une fois la page revue', async t => {
  const page = await monter(t);
  page.cacher(true);
  await page.cree();
  assert.equal(page.minuteur(), null);
  page.cacher(false);
  assert.equal(page.minuteur().ms, DUREE);
});

test('le Studio du même projet : rien ; le petit chat ouvert touche la boule', async t => {
  const page = await monter(t, { lieu: { vue: 'studio', projet: 'inbox' } });
  await page.cree();
  assert.equal(page.montree(), false);
  page.ici.projet = 'phare';
  await page.cree();
  page.sonne();
  page.ici.chat = true;
  page.voir();
  assert.equal(page.boule.classList.contains('nonvu'), false);
});

test('moins d’animations : un simple fondu, pas d’ondes (annonce.css)', async () => {
  const style = await readFile(new URL('../public/fenetre/annonce.css', import.meta.url), 'utf8'),
    calme = style.slice(style.indexOf('prefers-reduced-motion: reduce'));
  assert.match(calme, /animation: annonce-fondu/);
  assert.match(calme, /\.boule\.annonce[^{]*::after \{\s*content: none;/);
});

test('une prise arrivée se dit à la page, même sans annonce : les Archives ouvertes la montrent', async t => {
  const page = await monter(t);
  await page.cree();
  assert.equal(page.arrivees(), 1);
  page.ici.chat = true;
  await page.cree();
  assert.equal(page.arrivees(), 2);
  await page.cree({ rate: true });
  assert.equal(page.arrivees(), 2, 'rien de neuf : rien à relire');
});

test('une vidéo sans vignette : la bulle attend celle que les Archives font, et la montre', async t => {
  const page = await monter(t);
  await page.cree({ video: true });
  assert.equal(page.bulle.querySelector('img'), null);
  page.sonne();
  await attendre(2);
  assert.equal(page.bulle.querySelector('img').getAttribute('src'), '/tard');
});
