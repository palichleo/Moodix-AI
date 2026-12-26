/**
 * Les maquettes dans la page (public/chat/apercu/) : celle que le modèle fait vérifier (dessin.mjs), celle qui tourne sans fin
 * (cadre.mjs, gardes.mjs), et son relevé dit en français (releve.mjs).
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { estArretee, noterArretee, oublierArretee } from '../public/chat/apercu/gardes.mjs';
import { dessinLu, verifierLesMaquettes } from '../public/chat/apercu/dessin.mjs';
import { ouvrirUneMaquette } from '../public/chat/apercu/cadre.mjs';
import { releveDit } from '../public/chat/apercu/releve.mjs';
import { appelsDuTour } from '../public/chat/trace/appels.mjs';
import { contenuDit } from '../public/chat/trace/contenu.mjs';
import { etapeLue, ligneDite } from '../public/chat/trace/etapes.mjs';
import { poserPage } from './fixtures/page.mjs';

/** Une petite mémoire de navigateur, comme `localStorage`. */
function poserMemoire() {
  const garde = new Map();
  globalThis.localStorage = { getItem: cle => garde.get(cle) ?? null, setItem: (cle, valeur) => garde.set(cle, valeur) };
  return garde;
}

let heure = 0;
/** Une page, des cadres dont on choisit la réponse, et une horloge qu'on avance à la main. */
function poserFenetre(essai, repond = () => {}, fige = () => false) {
  poserPage(essai);
  const ecoutes = new Set(),
    horloges = new Map();
  // (Comme dans une page, l'heure ne recule jamais, d'un essai au suivant non plus.)
  let maintenant = (heure += 1_000_000),
    rang = 0;
  const vrai = { document: globalThis.document.createElement, set: globalThis.setInterval, clear: globalThis.clearInterval, apres: globalThis.setTimeout, perf: globalThis.performance, window: globalThis.window };
  document.hidden = false;
  document.createElement = balise => {
    const element = vrai.document.call(document, balise);
    if (balise === 'iframe') {
      element.gestesDuCadre = {};
      element.addEventListener = (nom, geste) => (element.gestesDuCadre[nom] = geste);
      // La page vide des maquettes s'ouvre, sauf quand l'une d'elles boucle (`fige`).
      setTimeout(() => element.src === '/apercu/vide' && !fige() && element.gestesDuCadre.load(), 50);
      element.contentWindow = { postMessage: message => element.parentElement && repond(element, message, data => ecoutes.forEach(ecoute => ecoute({ source: element.contentWindow, data }))) };
    }
    return element;
  };
  globalThis.window = { addEventListener: (_, ecoute) => ecoutes.add(ecoute), removeEventListener: (_, ecoute) => ecoutes.delete(ecoute) };
  Object.defineProperty(globalThis, 'performance', { value: { now: () => maintenant }, configurable: true });
  globalThis.setInterval = (geste, ms) => (horloges.set(++rang, { geste, ms, quand: maintenant + ms, encore: true }), rang);
  globalThis.setTimeout = (geste, ms) => (horloges.set(++rang, { geste, ms, quand: maintenant + ms }), rang);
  globalThis.clearInterval = id => horloges.delete(id);
  return {
    ecoutes,
    dire: (source, data) => ecoutes.forEach(ecoute => ecoute({ source, data })),
    async avancer(ms) {
      for (const fin = maintenant + ms; maintenant < fin; ) {
        maintenant += 100;
        for (const [id, horloge] of [...horloges])
          if (horloge.quand <= maintenant) {
            if (horloge.encore) horloge.quand = maintenant + horloge.ms;
            else horloges.delete(id);
            horloge.geste();
          }
        await new Promise(ok => setImmediate(ok));
      }
    },
    async rendre() {
      await this.avancer(12_000);
      globalThis.setInterval = vrai.set;
      globalThis.setTimeout = vrai.apres;
      globalThis.clearInterval = vrai.clear;
      Object.defineProperty(globalThis, 'performance', { value: vrai.perf, configurable: true });
      globalThis.window = vrai.window;
    },
  };
}
const ouvrir = (nom, plus = {}) => ouvrirUneMaquette({ hote: document.body, adresse: `/apercu/${nom}?key=x`, nom, largeur: 1280, hauteur: 800, ...plus });
const charger = cadre => cadre.element.gestesDuCadre.load();

test('ce qu’une maquette dit d’elle-même : seulement les champs attendus, dans leurs formes', () => {
  const png = 'data:image/png;base64,AAAA';
  assert.deepEqual(
    dessinLu({
      quoi: 'dessin',
      autorise: true,
      etat: 'accordee',
      releve: { hauteur: 900, plus: 1, defauts: [{ genre: 'petit', ligne: 4, px: 9, quoi: 'p', texte: 'x'.repeat(900), html: '<b>' }, null, { genre: 7, ligne: '4', px: 1.5, fois: -2 }] },
      image: png,
      erreur: 3,
    }),
    {
      etat: 'vue',
      releve: {
        hauteur: 900,
        defauts: [
          { genre: 'petit', ligne: 4, px: 9, fois: 0, quoi: 'p', texte: 'x'.repeat(300), valeur: '' },
          { genre: '', ligne: 0, px: 0, fois: 0, quoi: '', texte: '', valeur: '' },
          { genre: '', ligne: 0, px: 0, fois: 0, quoi: '', texte: '', valeur: '' },
        ],
      },
      image: png,
      erreur: '',
    },
  );
  assert.equal(dessinLu({ releve: { defauts: Array(500).fill({}) } }).releve.defauts.length, 60);
  assert.equal(dessinLu({ releve: { defauts: [] }, image: 'data:image/svg+xml,<svg onload=x>' }).image, '');
  for (const faux of [null, {}, { releve: null }, { releve: { defauts: 'non' } }]) assert.deepEqual(dessinLu(faux), { etat: 'impossible' });
});

test('une maquette à vérifier : une seule page la prend, dans un cadre qui ne se voit pas, et rend ce qu’elle a vu', async t => {
  poserPage(t);
  const demandes = [];
  let ecoute,
    ouverte,
    laPause = new Promise(() => {});
  const api = async (chemin, corps) => {
    demandes.push([chemin, corps]);
    return { json: async () => ({ prise: !chemin.includes('deja') }) };
  };
  verifierLesMaquettes({
    fil: { ecouter: (genre, geste) => (assert.equal(genre, 'apercu'), (ecoute = geste)) },
    api,
    attendre: () => laPause,
    ouvrir: options => {
      ouverte = options;
      return { envoyer: message => (ouverte.demandee = message), fermer: () => (ouverte.fermee = true) };
    },
  });
  const demande = { id: 'd1', conversationId: 'c', numero: 3, largeur: 390, hauteur: 844, adresse: '/apercu/c/3?key=x' };
  const laisser = () => new Promise(ok => setImmediate(ok));
  ecoute({ ...demande, id: 'deja' });
  // Une adresse d'ailleurs ne s'ouvre pas.
  ecoute({ ...demande, adresse: 'https://exemple.com/' });
  await laisser();
  assert.equal(ouverte, undefined);
  assert.deepEqual(demandes, [['apercus/dessins/deja/prendre', {}]]);
  ecoute(demande);
  await laisser();
  assert.deepEqual([ouverte.nom, ouverte.rouvrir, ouverte.largeur], ['c/3', true, 390]);
  const coulisse = ouverte.hote;
  assert.equal(coulisse.getAttribute('aria-hidden'), 'true');
  assert.ok(coulisse.hasAttribute('inert') && coulisse.isConnected);
  ouverte.surPret();
  assert.deepEqual(ouverte.demandee, { quoi: 'dessine', demande: 'd1' });
  // La réponse à une autre demande, ou sans demande, ne compte pas.
  ouverte.surMessage({ quoi: 'dessin', demande: 'autre', releve: { defauts: [] } });
  ouverte.surMessage({ quoi: 'accord', demande: 'd1' });
  await laisser();
  assert.equal(demandes.length, 2);
  ouverte.surMessage({ quoi: 'dessin', demande: 'd1', releve: { hauteur: 10, defauts: [] }, image: '' });
  await laisser();
  assert.deepEqual(demandes.at(-1), ['apercus/dessins/d1', { etat: 'vue', releve: { hauteur: 10, defauts: [] }, image: '', erreur: '' }]);
  assert.ok(ouverte.fermee && !coulisse.isConnected);
  // Elle tourne sans fin : dite arrêtée.
  ecoute({ ...demande, id: 'd2' });
  await laisser();
  ouverte.surArret('boucle');
  await laisser();
  assert.deepEqual(demandes.at(-1), ['apercus/dessins/d2', { etat: 'arretee' }]);
  // La page est cachée : rien ne s'y dessine, elle le dit sans l'ouvrir.
  document.hidden = true;
  const avant = ouverte;
  laPause = Promise.resolve();
  ecoute({ ...demande, id: 'd4' });
  await laisser();
  await laisser();
  assert.deepEqual(demandes.slice(-2), [['apercus/dessins/d4/prendre', {}], ['apercus/dessins/d4', { etat: 'cachee' }]]);
  assert.equal(ouverte, avant);
  document.hidden = false;
  laPause = new Promise(() => {});
  ecoute({ ...demande, id: 'd3' });
  await laisser();
  ouverte.surArret('partie');
  await laisser();
  assert.deepEqual(demandes.at(-1), ['apercus/dessins/d3', { etat: 'partie' }]);
});

test('arrivée la fenêtre réduite, son image se fait au retour', async t => {
  poserPage(t);
  const ecoutes = {},
    retours = new Set(),
    faites = [],
    relues = [],
    envois = [];
  Object.assign(document, { hidden: true, addEventListener: (_, geste) => retours.add(geste), removeEventListener: (_, geste) => retours.delete(geste) });
  verifierLesMaquettes({
    fil: { ecouter: (genre, geste) => (ecoutes[genre] = geste) },
    api: async (chemin, corps) => (envois.push([chemin, corps]), { json: async () => ({ prise: true }) }),
    versions: { illustrer: async (...quoi) => void faites.push(quoi), changees: async id => void relues.push(id) },
    attendre: async () => {},
  });
  ecoutes.apercu({ id: 'd1', conversationId: 'c', numero: 3, largeur: 390, hauteur: 844, adresse: '/apercu/c/3?key=x' });
  for (let i = 0; i < 4; i++) await new Promise(ok => setImmediate(ok));
  assert.deepEqual(envois.at(-1), ['apercus/dessins/d1', { etat: 'cachee' }]);
  retours.forEach(geste => geste());
  assert.deepEqual(faites, []);
  document.hidden = false;
  retours.forEach(geste => geste());
  await new Promise(ok => setImmediate(ok));
  assert.deepEqual([faites, retours.size], [[['c', 3, { largeur: 390, hauteur: 844 }]], 0]);
  // Le serveur dit que des versions ont changé, ou le fil a perdu des événements.
  ecoutes.maquettes({ conversationId: 'c' });
  ecoutes.trou({});
  assert.deepEqual(relues, ['c', undefined]);
});

test('une maquette s’ouvre enfermée, et n’est crue que pour sa provenance', async t => {
  poserMemoire();
  const fenetre = poserFenetre(t, (_, message, dire) => message.quoi === 'vie' && dire({ axolithe: 'apercu', quoi: 'vie' }));
  try {
    const recus = [],
      cadre = ouvrir('c/1', { surMessage: message => recus.push(message.quoi) });
    assert.equal(cadre.element.getAttribute('sandbox'), 'allow-scripts');
    assert.equal(cadre.element.src, '/apercu/c/1?key=x');
    // Tant qu'elle n'a pas répondu, elle est notée : si elle gelait la page, elle ne se rouvrirait pas au rechargement.
    assert.ok(estArretee('c/1'));
    charger(cadre);
    assert.ok(!estArretee('c/1'));
    fenetre.dire({}, { axolithe: 'apercu', quoi: 'ailleurs' });
    fenetre.dire(cadre.element.contentWindow, { quoi: 'sans marque' });
    fenetre.dire(cadre.element.contentWindow, 'texte');
    fenetre.dire(cadre.element.contentWindow, { axolithe: 'apercu', quoi: 'dessin' });
    assert.deepEqual(recus, ['dessin']);
    // Où l'on en est, gardé sans être lu ; trop long, ou autre chose qu'un texte : rien.
    for (const place of ['ici', { a: 1 }, 'x'.repeat(70_000)]) fenetre.dire(cadre.element.contentWindow, { axolithe: 'apercu', quoi: 'place', place });
    assert.deepEqual([cadre.place, recus.length], ['ici', 1]);
    await fenetre.avancer(60_000);
    assert.ok(cadre.element, 'elle répond : elle reste');
    cadre.fermer();
    assert.equal(fenetre.ecoutes.size, 0);
    cadre.fermer();
  } finally {
    await fenetre.rendre();
  }
});

/** Trois maquettes dont l'une, quand `fautive()` le dit, gèle les autres avec elle. */
function troisMaquettes(t) {
  poserMemoire();
  const etat = { boucle: null, arrets: [] };
  etat.fenetre = poserFenetre(
    t,
    (_, message, dire) => !etat.boucle?.element && message.quoi === 'vie' && dire({ axolithe: 'apercu', quoi: 'vie' }),
    () => Boolean(etat.boucle?.element),
  );
  etat.ouvrir = nom => ouvrir(nom, { surArret: raison => etat.arrets.push([nom, raison]) });
  etat.bonnes = ['c/1', 'c/2'].map(etat.ouvrir);
  etat.bonnes.forEach(charger);
  return etat;
}

test('une maquette qui tourne sans fin est arrêtée ; les autres, gelées avec elle, se rouvrent', async t => {
  const etat = troisMaquettes(t),
    { fenetre, bonnes, arrets } = etat;
  try {
    await fenetre.avancer(2000);
    etat.boucle = etat.ouvrir('c/3');
    await fenetre.avancer(8000);
    assert.deepEqual(arrets, [['c/3', 'boucle']]);
    assert.equal(etat.boucle.element, null);
    await fenetre.avancer(1000);
    for (const bonne of bonnes) assert.ok(bonne.element, 'rouverte');
    bonnes.forEach(charger);
    await fenetre.avancer(30_000);
    assert.equal(arrets.length, 1);
    assert.ok(!estArretee('c/1') && estArretee('c/3'));
    assert.equal(document.querySelectorAll('iframe').length, 2, 'aucun cadre vide ne reste');
    // Au rechargement, elle ne se relance pas toute seule ; au clic, si.
    assert.equal(ouvrir('c/3'), null);
    const rouverte = ouvrir('c/3', { rouvrir: true });
    assert.ok(rouverte?.element);
    [...bonnes, rouverte].forEach(cadre => cadre.fermer());
    await fenetre.avancer(1000);
  } finally {
    await fenetre.rendre();
  }
});

test('la même maquette ouverte deux fois, vérifiée hors de l’écran et regardée : aucune n’est crue arrêtée, sauf si elle l’est', async t => {
  poserMemoire();
  let muette = false;
  const arrets = [],
    fenetre = poserFenetre(t, (_, message, dire) => !muette && message.quoi === 'vie' && dire({ axolithe: 'apercu', quoi: 'vie' }), () => muette && Boolean(document.querySelectorAll('.apercu-cadre').length));
  try {
    const ouvrirIci = nom => ouvrir(nom, { surArret: raison => arrets.push([nom, raison]) }),
      verifiee = ouvrirIci('c/2'),
      regardee = ouvrirIci('c/2');
    assert.ok(verifiee?.element && regardee?.element, 'la vue s’ouvre pendant la vérification');
    [verifiee, regardee].forEach(charger);
    verifiee.fermer();
    await fenetre.avancer(20_000);
    assert.deepEqual([arrets, estArretee('c/2'), Boolean(regardee.element)], [[], false, true]);
    regardee.fermer();
    await fenetre.avancer(1000);
    // Elle boucle : arrêtée des deux côtés, et notée.
    muette = true;
    [ouvrirIci('c/3'), ouvrirIci('c/3')].forEach(cadre => assert.ok(cadre));
    await fenetre.avancer(9000);
    assert.deepEqual([arrets, estArretee('c/3'), ouvrir('c/3')], [[['c/3', 'boucle'], ['c/3', 'boucle']], true, null]);
    muette = false;
    await fenetre.avancer(2000);
  } finally {
    await fenetre.rendre();
  }
});

test('la fautive fermée avant d’être jugée : aucune autre n’est arrêtée à sa place, la suivante attend son tour', async t => {
  const etat = troisMaquettes(t),
    { fenetre, bonnes, arrets } = etat;
  try {
    await fenetre.avancer(2000);
    etat.boucle = etat.ouvrir('c/3');
    await fenetre.avancer(3000);
    // Le navigateur la fait tourner encore, tant que les autres sont là.
    const fermee = etat.boucle;
    etat.boucle = { element: true };
    fermee.fermer();
    const suivante = etat.ouvrir('c/4');
    assert.equal(suivante.element, null, 'elle attend que le navigateur ait arrêté la fautive');
    await fenetre.avancer(3500);
    etat.boucle = null;
    await fenetre.avancer(4000);
    assert.deepEqual(arrets, []);
    [...bonnes, suivante].forEach(charger);
    await fenetre.avancer(20_000);
    assert.deepEqual(arrets, []);
    for (const cadre of [...bonnes, suivante]) assert.ok(cadre.element);
    [...bonnes, suivante].forEach(cadre => cadre.fermer());
  } finally {
    await fenetre.rendre();
  }
});

test('le navigateur ne lâche pas celle qui boucle : les autres ne sont pas accusées, et s’ouvrent dès qu’il l’a fait', async t => {
  const etat = troisMaquettes(t),
    { fenetre, arrets } = etat;
  try {
    await fenetre.avancer(2000);
    etat.boucle = etat.ouvrir('c/3');
    await fenetre.avancer(5500);
    etat.boucle = { element: true };
    await fenetre.avancer(13_000);
    assert.deepEqual(arrets, [['c/3', 'boucle'], ['c/1', 'figees'], ['c/2', 'figees']]);
    assert.ok(!estArretee('c/1') && !estArretee('c/2'));
    const essai = etat.ouvrir('c/1');
    assert.equal(essai.element, null);
    etat.boucle = null;
    await fenetre.avancer(1000);
    assert.ok(essai.element);
    charger(essai);
    essai.fermer();
  } finally {
    await fenetre.rendre();
  }
});

test('une maquette qui a voulu ouvrir une autre page est fermée ; les autres restent', async t => {
  poserMemoire();
  let partie = null;
  const fenetre = poserFenetre(t, (cadre, message, dire) => cadre !== partie && message.quoi === 'vie' && dire({ axolithe: 'apercu', quoi: 'vie' }));
  try {
    const arrets = [],
      [bonne, autre] = ['c/1', 'c/2'].map(nom => ouvrir(nom, { surArret: raison => arrets.push([nom, raison]) }));
    [bonne, autre].forEach(charger);
    const sien = bonne.element;
    partie = autre.element;
    await fenetre.avancer(8000);
    assert.deepEqual(arrets, [['c/2', 'partie']]);
    assert.equal(bonne.element, sien, 'jamais refermée');
    bonne.fermer();
  } finally {
    await fenetre.rendre();
  }
});

test('la page cachée ou l’ordinateur en veille : leur silence n’arrête aucune maquette', async t => {
  poserMemoire();
  let parle = true;
  const fenetre = poserFenetre(t, (_, message, dire) => parle && message.quoi === 'vie' && dire({ axolithe: 'apercu', quoi: 'vie' }));
  try {
    const cadre = ouvrir('c/1');
    charger(cadre);
    parle = false;
    document.hidden = true;
    await fenetre.avancer(60_000);
    assert.ok(cadre.element);
    document.hidden = false;
    parle = true;
    await fenetre.avancer(20_000);
    assert.ok(cadre.element);
    cadre.fermer();
  } finally {
    await fenetre.rendre();
  }
});

test('la note des maquettes arrêtées : bornée, et une mémoire illisible n’arrête rien', () => {
  const garde = poserMemoire();
  for (let i = 0; i < 80; i++) noterArretee(`c/${i}`);
  assert.ok(!estArretee('c/29') && estArretee('c/30') && estArretee('c/79'));
  oublierArretee('c/79');
  assert.ok(!estArretee('c/79'));
  garde.set('axolithe.apercus.arretees', '{');
  assert.ok(!estArretee('c/30'));
  globalThis.localStorage = { getItem() { throw new Error('fermée'); }, setItem() { throw new Error('fermée'); } };
  noterArretee('c/1');
  assert.ok(!estArretee('c/1'));
});

const VUE = `accueil.html (version 2, 1280x800) is shown to the user.
4 problems found: The whole page is 1640 px high.
- line 7: not loaded: https://fonts.googleapis.com/css2 (no network and no other file here: put it inline)
- line 42: <button.cta> "Commencer" text cut off by 18 px
- line 57: <p.note> "Mis à jour" low contrast: 2.1:1 instead of 4.5:1, #9ca3af on #ffffff (+2 alike)
- <small> text too small: 9 px`;

test('la ligne d’une maquette dans la trace, et son relevé dit en français', () => {
  const etape = apercu => ligneDite({ nombre: 1, ...etapeLue({ genre: 'montre', ms: 0, resume: 'site/accueil.html', apercu }) });
  const dite = apercu => { const { icone, verbe, bout } = etape(apercu); return [icone, verbe, bout]; };
  const vue = { etat: 'affichee', nom: 'accueil.html', numero: 3, version: 2, largeur: 1280, hauteur: 800 };
  assert.deepEqual(dite({ ...vue, defauts: 4 }), ['plein', 'Montré', '4 défauts · < 1 s']);
  assert.deepEqual(dite({ ...vue, defauts: 1 }).at(-1), '1 défaut · < 1 s');
  assert.deepEqual(dite({ ...vue, defauts: 0 }).at(-1), 'Aucun défaut · < 1 s');
  assert.deepEqual(dite({ ...vue, erreur: 'x' }).at(-1), 'Pas vérifiée · < 1 s');
  assert.deepEqual(dite({ ...vue, etat: 'arretee' }).at(-1), 'Arrêtée · < 1 s');
  // Rien d'autre que l'étape n'est nécessaire au bloc, après un rechargement.
  assert.deepEqual(etapeLue({ genre: 'montre', ms: 1, resume: 'a', apercu: vue }).apercu, vue);

  const dit = resultat => contenuDit({ ...etapeLue({ genre: 'montre', ms: 1, resume: 'accueil.html' }), contenu: { arguments: '{}', resultat, image: null } });
  assert.deepEqual(dit(VUE)[0].lignes, [
    ['', 'ligne 7 : pas chargé : https://fonts.googleapis.com/css2'],
    ['', 'ligne 42, « Commencer » : texte coupé de 18 px'],
    ['', 'ligne 57, « Mis à jour » : contraste trop faible : 2,1 au lieu de 4,5 (#9ca3af sur #ffffff) (et 2 de plus)'],
    ['', 'small : texte trop petit : 9 px'],
  ]);
  assert.deepEqual(dit('a.html (version 1, 1280x800) is shown to the user.\nNo layout problem found.')[0].lignes, [['discret', 'Aucun défaut.']]);
  assert.deepEqual(dit('Error: File not found: a.html')[0].lignes, [['fort', 'File not found: a.html']]);
  // Une ligne inconnue reste telle quelle.
  assert.deepEqual(releveDit('- something new'), [['', '- something new']]);
  const tour = appelsDuTour([
    { role: 'assistant', tool_calls: [{ id: 'a', function: { name: 'preview', arguments: '{"path":"a.html"}' } }] },
    { role: 'tool', tool_call_id: 'a', content: 'ok' },
  ], 0);
  assert.equal(tour[0]?.genre, 'montre');
});
