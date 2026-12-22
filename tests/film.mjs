/** Un film du Chat, une fois fini : il se lit comme une seule vidéo (public/chat/film/lecteur.mjs), telle que sa bobine est. */
import assert from 'node:assert/strict';
import test from 'node:test';
import { poserPage } from './fixtures/page.mjs';
import { filmALire } from '../public/chat/film/a-lire.mjs';
import { FilmALire } from '../public/chat/film/lecteur.mjs';
import { duree } from '../public/chat/film/mots.mjs';
import { volumes } from '../public/chat/film/volume.mjs';

/** Laisse finir tout ce qui n'attend pas l'heure. */
const souffle = async () => {
  for (let tour = 0; tour < 20; tour++) await new Promise(setImmediate);
};

/** Une page dont les vidéos et les sons ont ce qu'un navigateur en donne ; `faits` : ceux qui y sont nés. */
function pageQuiLit(t) {
  poserPage(t);
  const { createElement } = document,
    faits = [];
  document.createElement = nom => {
    const element = createElement(nom);
    if (nom !== 'video' && nom !== 'audio') return element;
    faits.push(element);
    Object.assign(element, {
      paused: true, ended: false, seeking: false, readyState: 0, currentTime: 0, volume: 1, error: null, lus: [],
      play: async () => void (element.paused = false),
      pause: () => void (element.paused = true),
      load: () => element.lus.push('load'),
    });
    // Un autre fichier : tout est à relire.
    return Object.defineProperty(element, 'src', {
      get: () => element.getAttribute('src'),
      set(adresse) {
        element.setAttribute('src', adresse);
        Object.assign(element, { readyState: 0, currentTime: 0, error: null, paused: true });
      },
    });
  };
  return faits;
}
/** Un écran qui avance quand l'essai le dit : `passer(ms)`, une image toutes les 20 ms. */
function ecran(t) {
  const demandees = [],
    avant = [globalThis.requestAnimationFrame, globalThis.cancelAnimationFrame];
  let heure = 1000;
  globalThis.requestAnimationFrame = geste => demandees.push(geste);
  globalThis.cancelAnimationFrame = () => void demandees.splice(0);
  t.after(() => ([globalThis.requestAnimationFrame, globalThis.cancelAnimationFrame] = avant));
  return {
    enAttente: () => demandees.length,
    /** `videos()` : celles qui jouent avancent d'autant. */
    passer(ms, videos) {
      for (let reste = ms; reste > 0; reste -= 20) {
        heure += 20;
        for (const video of videos()) if (!video.paused) video.currentTime += 0.02;
        for (const geste of demandees.splice(0)) geste(heure);
      }
    },
  };
}
const FILM = {
  secondes: 7,
  plans: [
    { id: 'un', genre: 'video', debut: 0, fin: 2, de: 1, volume: 0.5, remplir: false, adresse: '/media/un' },
    { id: 'deux', genre: 'video', debut: 2, fin: 3, de: 0, volume: 1, remplir: true, adresse: '/media/deux' },
    { id: 'image', genre: 'image', debut: 3, fin: 4, de: 0, volume: 1, remplir: false, adresse: '/media/image' },
    // (Un trou d'une seconde.)
    { id: 'trois', genre: 'video', debut: 5, fin: 7, de: 0, volume: 1, remplir: false, adresse: '/media/trois' },
  ],
  sons: [{ id: 'son', debut: 1, fin: 6, de: 10, volume: 0.8, adresse: '/media/son' }],
};
/** Le film sur son lecteur ; `videos()` : ses deux vidéos ; `prets()` : leur image est là ; `devant()` : ce qu'on voit. */
function monter(t) {
  const faits = pageQuiLit(t),
    horloge = ecran(t),
    dits = [],
    lecteur = new FilmALire({ lire: async () => structuredClone(FILM), secondes: FILM.secondes }),
    videos = () => lecteur.ecran.querySelectorAll('video');
  for (const quoi of ['play', 'pause', 'ended', 'emptied', 'durationchange', 'error']) lecteur.addEventListener(quoi, () => dits.push(quoi));
  return {
    faits,
    lecteur,
    dits,
    videos,
    prets: () => videos().forEach(video => (video.readyState = 4)),
    passer: ms => horloge.passer(ms, videos),
    enAttente: horloge.enAttente,
    devant: () => lecteur.ecran.querySelector('.devant'),
  };
}

test('deux vidéos se relaient sans noir ; les images fixes, un trou, la fin ; relu, il repart du début', async t => {
  const { lecteur, dits, videos, prets, passer, devant } = monter(t);
  assert.deepEqual([lecteur.paused, lecteur.currentTime, Math.round(lecteur.duration), videos().length], [true, 0, 7, 0], 'rien n’est lu avant ▶');
  await lecteur.play();
  passer(20);
  const [une, autre] = videos();
  assert.deepEqual([une.src, une.currentTime, devant()], ['/media/un', 1, null], 'pas prête : rien ne passe devant');
  prets();
  passer(40);
  assert.deepEqual([devant() === une, une.paused, une.volume], [true, false, 0.5]);
  assert.deepEqual([autre.src, autre.paused], ['/media/deux', true], 'le plan d’après attend derrière');

  // À la coupe, l'autre n'est pas prête : la première garde sa dernière image, et tout l'attend.
  autre.readyState = 0;
  passer(2400);
  assert.deepEqual([devant() === une, une.paused, lecteur.currentTime], [true, true, 2]);
  prets();
  passer(40);
  assert.deepEqual([devant() === autre, autre.style.objectFit, lecteur.plan], [true, 'cover', 'deux']);
  passer(1000);
  assert.deepEqual([devant().balise, devant().src, lecteur.plan], ['img', '/media/image', 'image']);
  passer(1000);
  assert.deepEqual([devant().className.includes('film-noir'), lecteur.plan, videos().every(video => video.paused)], [true, '', true]);
  prets();
  passer(1000);
  assert.equal(devant().src, '/media/trois');
  passer(2200);
  assert.deepEqual([lecteur.ended, lecteur.paused, lecteur.currentTime, lecteur.plan], [true, true, 7, '']);
  assert.deepEqual(dits, ['play', 'durationchange', 'pause', 'ended']);

  await lecteur.play();
  prets();
  passer(20);
  assert.deepEqual([lecteur.ended, lecteur.currentTime < 0.1, devant().src], [false, true, '/media/un']);
  // Le plan qui attend est de nouveau sur sa première image, pas là où il s'était arrêté.
  prets();
  passer(20);
  assert.deepEqual(videos().map(video => [video.src, video.currentTime < 1.1]).sort(), [['/media/deux', true], ['/media/un', true]]);
});

test('ses sons suivent la bobine : à leur instant, à leur volume, et se taisent avec elle', async t => {
  const { faits, lecteur, prets, passer } = monter(t);
  await lecteur.play();
  passer(20);
  prets();
  passer(500);
  const son = faits.find(un => un.balise === 'audio');
  assert.deepEqual([son.src, son.paused], ['/media/son', true], 'lu d’avance, il attend son instant');
  passer(700);
  assert.deepEqual([son.paused, son.volume], [false, 0.8]);
  assert.ok(Math.abs(son.currentTime - (10 + lecteur.currentTime - 1)) < 0.4);
  lecteur.muted = true;
  passer(40);
  assert.equal(son.volume, 0);
  lecteur.pause();
  assert.equal(son.paused, true);
});

test('aller à un instant, à l’arrêt : l’image de cet instant ; hors de l’écran, il rend tout et revient au début', async t => {
  const { lecteur, dits, videos, prets, passer, devant, enAttente } = monter(t);
  lecteur.currentTime = 6;
  await souffle();
  passer(20);
  prets();
  passer(20);
  assert.deepEqual([devant().src, devant().currentTime, devant().paused, lecteur.currentTime], ['/media/trois', 1, true, 6]);
  assert.equal(enAttente(), 0, 'à l’arrêt, plus rien ne tourne');
  lecteur.currentTime = 3.5;
  await souffle();
  passer(20);
  assert.equal(devant().src, '/media/image');
  lecteur.currentTime = 99;
  assert.equal(lecteur.currentTime, 7);
  await souffle();
  const rendues = videos();
  await lecteur.play();
  lecteur.rendre();
  assert.deepEqual([rendues.every(video => video.lus.includes('load') && video.src === null), videos().length, lecteur.ecran.hidden], [true, 0, true]);
  assert.deepEqual([lecteur.paused, lecteur.currentTime, dits.at(-1)], [true, 0, 'emptied']);
});

test('la fenêtre cachée, il se met en pause ; un film illisible le dit, et ▶ reste là', async t => {
  const { lecteur, dits, passer } = monter(t),
    ecoutes = {};
  document.addEventListener = (nom, geste) => (ecoutes[nom] = geste);
  await lecteur.play();
  passer(20);
  document.hidden = true;
  ecoutes.visibilitychange();
  assert.equal(lecteur.paused, true);
  const perdu = new FilmALire({ lire: async () => Promise.reject(new Error('Absent.')), secondes: 3 });
  perdu.addEventListener('error', () => dits.push('perdu'));
  await perdu.play();
  assert.deepEqual([perdu.paused, dits.at(-1)], [true, 'perdu']);
});

test('un plan dont le fichier n’est plus là : un noir de sa durée, et la suite', async t => {
  const { lecteur, videos, prets, passer, devant } = monter(t);
  await lecteur.play();
  passer(20);
  videos()[0].error = { code: 4 };
  passer(60);
  assert.deepEqual([devant().classList.contains('film-noir'), lecteur.plan], [true, 'un']);
  prets();
  passer(2100);
  assert.equal(devant().src, '/media/deux');
});

test('au-delà de 100 %, un volume passe par un gain de la page ; sans lui, il reste à 100', t => {
  const gains = [],
    avant = globalThis.AudioContext;
  t.after(() => (globalThis.AudioContext = avant));
  globalThis.AudioContext = class {
    createGain = () => (gains.push({ gain: { value: 1 }, connect() {} }), gains.at(-1));
    createMediaElementSource = () => ({ connect() {} });
    close = async () => {};
  };
  const table = volumes(),
    [doux, fort] = [{ volume: 1 }, { volume: 1 }];
  table.regler(doux, 0.4);
  assert.deepEqual([doux.volume, gains.length], [0.4, 0], 'rien de plus tant qu’aucun ne le demande');
  table.regler(fort, 1.5);
  assert.deepEqual([fort.volume, gains[0].gain.value], [1, 1.5]);
  table.regler(fort, 0);
  assert.equal(gains[0].gain.value, 0);
  table.fermer();
  globalThis.AudioContext = undefined;
  table.regler(fort, 2);
  assert.equal(fort.volume, 1);
});

test('ce qu’il joue : chaque plan à sa place, ses trous, ses sons d’une prise ou apportés', async () => {
  const bobine = {
      plans: [
        { id: 'plan1', at: 0, from: 1, to: 3, kind: 'video', frame: 'fill', volume: 0.4, source: {} },
        { id: 'plan2', at: 3, from: 0, to: 2, kind: 'image', frame: 'fit', source: {} },
      ],
      sounds: [
        { id: 's1', at: 0.5, from: 0, to: 4, volume: 1.5, source: { conversationId: 'c1', runId: 'r7', output: 0 } },
        { id: 's2', at: 1, from: 2, to: 3, source: { file: 'pluie.wav' } },
        { id: 's3', at: 2, from: 0, to: 1, source: { conversationId: 'c1', runId: 'parti' } },
        { id: 's4', at: 2, from: 0, to: 5, todo: { prompt: 'Un ressac' } },
      ],
    },
    reponses = {
      'montages/p1/b1': bobine,
      'montage-sounds/p1': { sounds: [{ file: 'pluie.wav', originalUrl: '/son/pluie' }] },
      'gallery/c1/r7': { outputs: [{ originalUrl: '/media/r7' }] },
    },
    api = async adresse => {
      if (!reponses[adresse]) throw new Error('Absente.');
      return { json: async () => reponses[adresse] };
    };
  const film = await filmALire(api, { projet: 'p1', id: 'b1', plans: [{ id: 'plan1', prise: { adresse: '/media/1' } }, { id: 'plan2', prise: null }] });
  assert.equal(film.secondes, 5);
  assert.deepEqual(film.plans, [
    { id: 'plan1', genre: 'video', debut: 0, fin: 2, de: 1, volume: 0.4, remplir: true, adresse: '/media/1' },
    { id: 'plan2', genre: 'image', debut: 3, fin: 5, de: 0, volume: 1, remplir: false, adresse: '' },
  ]);
  assert.deepEqual(film.sons, [
    { id: 's1', debut: 0.5, fin: 4.5, de: 0, volume: 1.5, adresse: '/media/r7' },
    { id: 's2', debut: 1, fin: 2, de: 2, volume: 1, adresse: '/son/pluie' },
  ]);
});

test('une durée se dit au centième, avec son unité jusqu’à la minute', () => {
  assert.deepEqual([8, 8.04, 28.04, 59.996, 65.5].map(duree), ['08.00\u00a0S', '08.04\u00a0S', '28.04\u00a0S', '1:00.00', '1:05.50']);
});
