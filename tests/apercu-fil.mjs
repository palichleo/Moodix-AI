/**
 * Les maquettes à l'écran : leurs blocs dans une réponse (public/chat/apercu/bloc.mjs), leurs versions (versions.mjs), et ce que
 * la vue des prises dit et fait d'elles (public/prises/maquette*.mjs).
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { memeFichier, maquettesDeReponse } from '../public/chat/apercu/bloc.mjs';
import { enPrise } from '../public/chat/apercu/maquettes.mjs';
import { erreurDite } from '../public/chat/apercu/mots.mjs';
import { duMemeFichier, imageDe, versionsDesMaquettes } from '../public/chat/apercu/versions.mjs';
import { traceDeReponse } from '../public/chat/trace/trace.mjs';
import { avisDansLaVue } from '../public/prises/avis.mjs';
import { cadreDeLaMaquette } from '../public/prises/maquette-cadre.mjs';
import { codeDeLaMaquette } from '../public/prises/maquette-code.mjs';
import { boiteDeMaquette, celuiDe, ecransDe } from '../public/prises/maquette-ecrans.mjs';
import { bandeDeLaMaquette } from '../public/prises/maquette-gestes.mjs';
import { infosDeLaMaquette } from '../public/prises/maquette-infos.mjs';
import { celleDuFichier, versionASuivre } from '../public/prises/maquette-suite.mjs';
import { BOX } from '../public/take-scene.mjs';
import { attendre, leBouton, poserPage } from './fixtures/page.mjs';

const version = (numero, rang, plus = {}) => ({
  ...{ numero, version: rang, origine: 'montree', nom: 'accueil.html', chemin: 'C:\\travaux\\accueil.html', creeLe: '2026-12-23T10:00:00Z' },
  ...{ actuelle: false, adresse: `/apercu/${numero}/`, images: { '1280x800': `/api/apercus/c1/${numero}/image` }, ...plus },
});
const etape = (appel, apercu, plus = {}) => ({ genre: 'montre', appel, resume: 'accueil.html', ms: 40, apercu, ...plus });
const montree = (appel, numero, rang, plus = {}) =>
  etape(appel, { etat: 'affichee', nom: 'accueil.html', numero, version: rang, largeur: 1280, hauteur: 800, defauts: 0, ...plus });
const refaite = (appel, erreur, plus = {}) => etape(appel, { etat: 'erreur', nom: 'accueil.html', erreur }, { issue: 'echec', ...plus });

/** Une réponse, son bout, et le serveur : `versions` est ce qu'il garde. */
function reponse(t, versions = []) {
  const { corps } = poserPage(t),
    demandes = [],
    ouvertes = [],
    plusTard = [],
    api = async (route, body) => {
      demandes.push([route, body]);
      if (route.endsWith('/revenir')) return { json: async () => ({ gardee: 4, versions: [...versions, version(4, 4, { origine: 'remplacee' })] }) };
      return { json: async () => ({ versions }) };
    },
    connues = versionsDesMaquettes({ api }),
    fin = document.createElement('p');
  corps.append(fin);
  const maquettes = maquettesDeReponse({
    ...{ conversation: 'c1', versions: connues, ouvrir: (...quoi) => ouvertes.push(quoi), poser: element => fin.before(element) },
    plusTard: geste => plusTard.push(geste),
  });
  return {
    ...{ corps, fin, demandes, ouvertes, connues, maquettes },
    blocs: () => corps.querySelectorAll('.maquettes'),
    lignes: () => corps.querySelectorAll('.message-note').filter(ligne => !ligne.hidden).map(ligne => ligne.textContent),
    ecrire: mots => fin.before(Object.assign(document.createElement('p'), { textContent: mots, className: 'mots' })),
    attendre: () => (plusTard.splice(0).forEach(geste => geste()), attendre()),
  };
}
const nomDe = bloc => bloc.querySelector('.maquette-nom').textContent;

test('un seul bloc par fichier et par réponse : la dernière version, là où elle a été montrée', async t => {
  const a = reponse(t, [version(1, 1), version(2, 2)]);
  a.maquettes.dire([montree('un', 1, 1)], true);
  await attendre();
  assert.equal(a.blocs().length, 1);
  assert.match(nomDe(a.blocs()[0]), /^Maquette · accueil\.html · v1$/);
  assert.equal(a.blocs()[0].querySelector('.creation-image img').src, '/api/apercus/c1/1/image');
  a.ecrire('Je corrige.');
  // (Le même fichier, écrit cette fois par son chemin entier.)
  a.maquettes.dire([montree('un', 1, 1), { ...montree('deux', 2, 2), resume: 'C:\\travaux\\accueil.html' }], true);
  await attendre();
  assert.equal(a.blocs().length, 1);
  assert.match(nomDe(a.blocs()[0]), /v2/);
  const suite = a.corps.children.map(element => element.className);
  assert.ok(suite.indexOf('mots') < suite.findIndex(nom => /maquettes/.test(nom)), 'il a suivi la réponse');
  // Un clic l'ouvre dans la vue des prises ; rien ne tourne dans le fil.
  a.blocs()[0].querySelector('.creation-image').onclick();
  assert.deepEqual(a.ouvertes, [[2]]);
  assert.equal(a.corps.querySelectorAll('iframe').length, 0);
});

test('deux fichiers, deux blocs ; un même fichier s’écrit de deux façons', () => {
  assert.ok(memeFichier('atelier/accueil.html', 'C:\\travaux\\Atelier\\accueil.html'));
  assert.ok(memeFichier('./accueil.html', 'accueil.html'));
  assert.ok(!memeFichier('a/accueil.html', 'b/accueil.html'));
  assert.ok(!memeFichier('accueil.html', 'atelier/accueil.html'));
});

test('elle se prépare : dit quand cela dure, sans clignoter, et sans ôter l’image d’avant pour un fichier absent', async t => {
  const a = reponse(t, [version(1, 1)]);
  a.maquettes.dire([etape('un', undefined, { vivante: true })], true);
  assert.equal(a.blocs().length, 0);
  await a.attendre();
  assert.match(a.blocs()[0].textContent, /En préparation/);
  assert.equal(a.blocs()[0].querySelector('.creation-image').disabled, true);
  // Arrêtée avant d'avoir une version : rien ne reste.
  a.maquettes.dire([etape('un', undefined, { issue: 'arrete' })], false);
  assert.deepEqual([a.blocs().length, a.lignes()], [0, []]);
});

test('arrêtée, elle le dit et se rouvre ; pas vérifiée, elle s’ouvre quand même', async t => {
  const a = reponse(t, [version(1, 1, { images: {} })]);
  a.maquettes.dire([montree('un', 1, 1, { etat: 'arretee', defauts: undefined, erreur: 'Arrêtée : son script tournait sans fin.' })], false);
  await attendre();
  assert.match(a.blocs()[0].textContent, /son script tournait sans fin/);
  assert.equal(a.blocs()[0].querySelector('.creation-image').disabled, true);
  leBouton(a.blocs()[0], 'Rouvrir').onclick();
  assert.deepEqual(a.ouvertes, [[1, { rouvrir: true }]]);
  a.maquettes.dire([montree('un', 1, 1, { defauts: undefined, erreur: 'Pas vérifiée : aucune page de Moodix n’était ouverte.' })], false);
  await attendre();
  assert.match(a.blocs()[0].textContent, /Pas vérifiée/);
  assert.doesNotMatch(a.blocs()[0].textContent, /sans fin/);
  assert.ok(!a.blocs()[0].querySelector('.creation-image').disabled);
  assert.ok(leBouton(a.blocs()[0], 'Ouvrir'));
});

test('une erreur est une ligne, à la fin de la réponse, sauf corrigée ensuite', async t => {
  const a = reponse(t, [version(1, 1)]),
    ratee = refaite('un', 'File not found: accueil.html');
  a.maquettes.dire([ratee], true);
  assert.deepEqual(a.lignes(), []);
  a.maquettes.dire([ratee], false);
  assert.deepEqual([a.blocs().length, a.lignes()], [0, ['Maquette pas montrée : accueil.html est introuvable.']]);
  a.maquettes.dire([ratee, montree('deux', 1, 1)], false);
  await attendre();
  assert.deepEqual([a.blocs().length, a.lignes()], [1, []]);
  // Ratée après une version montrée : la version reste.
  a.maquettes.dire([montree('deux', 1, 1), refaite('trois', 'File is empty: accueil.html')], false);
  await attendre();
  assert.deepEqual([a.blocs().length, a.lignes()], [1, []]);
});

test('aucune erreur écrite pour le modèle ne se montre telle quelle', () => {
  const nom = 'a.html';
  for (const [erreur, dite] of [
    ['File not found: x/a.html\n\nDid you mean one of these?\nb.html', 'a.html est introuvable.'],
    ['preview shows .html files only: a.txt', 'a.html n’est pas une page HTML.'],
    ['File is too large to preview (3 MB)', 'a.html est trop lourd, 1 Mo au plus.'],
    ['size must look like 1280x800 (…)', 'la taille d’écran demandée n’est pas possible.'],
    ['Unable to keep the preview: Le disque est plein.', 'a.html n’a pas pu être gardé. Le disque est plein.'],
  ])
    assert.equal(erreurDite({ nom, erreur }, 'echec'), 'Maquette pas montrée : ' + dite);
  assert.equal(erreurDite({ nom, erreur: 'something new in English' }, 'echec'), 'Maquette pas montrée : a.html.');
  assert.equal(erreurDite({}, 'refuse'), 'Maquette refusée.');
});

test('la trace d’une réponse donne ses maquettes, et elles se remettent à leur place à la relecture', async t => {
  const a = reponse(t, [version(1, 1)]),
    trace = traceDeReponse({ nom: 'Moodix', outils: { maquettes: a.maquettes.dire } });
  trace.relire({ bilan: null, pensees: [], etapes: [{ genre: 'lit', resume: 'x', ms: 1, appel: 'zero' }, montree('un', 1, 1)] });
  await attendre();
  assert.equal(a.blocs().length, 1);
  a.ecrire('La voici.');
  a.maquettes.placer('un');
  assert.equal(a.corps.children.at(-2).className.includes('maquettes'), true);
  a.maquettes.placer('zero');
  assert.equal(a.blocs().length, 1);
});

test('les versions : une lecture pour tous, celles du même fichier, la plus récente d’abord', async t => {
  const autre = version(3, 1, { nom: 'b.html', chemin: 'C:\\travaux\\b.html' }),
    a = reponse(t, [version(1, 1), version(2, 2, { chemin: 'c:\\Travaux\\accueil.html' }), autre]),
    changes = [];
  a.connues.ecouter(id => changes.push(id));
  await Promise.all([a.connues.lire('c1'), a.connues.lire('c1')]);
  assert.equal(a.demandes.length, 1);
  await a.connues.lire('c1');
  assert.deepEqual(changes, ['c1']);
  assert.deepEqual(duMemeFichier(a.connues.toutes('c1'), 1).map(({ numero }) => numero), [2, 1]);
  const gardee = await a.connues.revenir('c1', 1);
  assert.deepEqual([gardee.version, a.demandes.at(-1)[0], changes.length], [4, 'apercus/c1/1/revenir', 2]);
  assert.equal(imageDe(version(1, 1), { largeur: 390, hauteur: 844 }), '');
  assert.equal(imageDe(version(1, 1), { largeur: 390, hauteur: 844 }, true), '/api/apercus/c1/1/image');
  const prise = enPrise('c1', version(1, 1), { ecran: { largeur: 390, hauteur: 844 }, etat: 'arretee' });
  assert.deepEqual([prise.mediaType, prise.outputs[0].width, prise.maquette.etat], ['maquette', 390, 'arretee']);
});

test('la vue suit qui regarde la dernière version, ou celle du fichier après un retour ; personne d’autre', () => {
  const avant = [version(3, 3, { actuelle: true }), version(2, 2), version(1, 1)],
    apres = [version(4, 4, { actuelle: true }), ...avant.slice(1)],
    suivie = (regardee, plus = {}) => versionASuivre({ avant, apres, regardee, fichier: celleDuFichier(plus.avant ?? avant), ...plus })?.numero ?? null;
  assert.equal(suivie(3), 4);
  assert.equal(suivie(1), null, 'une ancienne reste à l’écran');
  // Revenu à la version 1, puis changé par Moodix sans être encore montré : c'est toujours elle qu'il suit.
  const revenu = [version(3, 3), version(2, 2), version(1, 1, { actuelle: true })],
    change = [version(3, 3), version(2, 2), version(1, 1)];
  assert.equal(suivie(1, { avant: revenu }), 4);
  assert.equal(celleDuFichier(change, celleDuFichier(revenu)), 1);
  assert.equal(suivie(1, { avant: change, fichier: 1 }), 4);
  assert.equal(suivie(2, { avant: revenu }), null);
  // Le retour lui-même ne mène nulle part : ni la même liste, ni ce que le fichier contenait avant.
  assert.equal(suivie(3, { apres: revenu }), null);
  assert.equal(suivie(3, { apres: [version(4, 4, { origine: 'remplacee' }), ...revenu] }), null);
  assert.equal(suivie(1, { avant: [], fichier: null }), null);
});

test('sa place dans la carte : jamais agrandie, jamais sous son nom, à toute échelle', () => {
  for (const echelle of [0.6, 1, 1.4])
    for (const [largeur, hauteur] of [[390, 844], [820, 1180], [1280, 800], [200, 120], [3840, 2160]]) {
      const { x, y, width, height, part } = boiteDeMaquette({ largeur, hauteur }, echelle);
      assert.ok(part <= 1 && x >= 0 && y * echelle >= 45.9, `${largeur}x${hauteur} à ${echelle}`);
      assert.ok(x + width <= BOX.width + 0.01 && y + height <= BOX.height + 0.01);
      assert.ok(Math.abs(width / height - largeur / hauteur) < 0.001);
    }
  assert.equal(boiteDeMaquette({ largeur: 200, hauteur: 120 }).part, 1);
  assert.equal(ecransDe({ largeur: 390, hauteur: 844 }).length, 3);
  const siens = ecransDe({ largeur: 800, hauteur: 600 });
  assert.deepEqual([siens.length, celuiDe(siens, { largeur: 800, hauteur: 600 }).mot], [4, 'Sa taille']);
});

test('la maquette vivante : une seule, sa taille change sans la rouvrir, arrêtée elle attend un clic', t => {
  poserPage(t);
  const frame = document.createElement('div'),
    ouvertes = [],
    ouvrir = quoi => {
      const cadre = { element: document.createElement('iframe'), ferme: false, fermer: () => (cadre.ferme = true) };
      ouvertes.push({ quoi, cadre });
      return cadre;
    },
    cadre = cadreDeLaMaquette({ frame, ouvrir }),
    maquette = { nom: 'a.html', adresse: '/apercu/1/', etat: 'affichee', erreur: '' };
  cadre.montrer(maquette, 'c1/1', { largeur: 1280, hauteur: 800 }, 0.5);
  cadre.placer({ largeur: 390, hauteur: 844 }, 0.7);
  assert.equal(ouvertes.length, 1);
  assert.deepEqual([ouvertes[0].cadre.largeur, ouvertes[0].cadre.element.style.width, ouvertes[0].quoi.rouvrir], [390, '390px', false]);
  ouvertes[0].quoi.surArret('boucle');
  assert.ok(cadre.arretee());
  assert.equal(frame.querySelectorAll('.maquette-hote').length, 0);
  assert.match(frame.textContent, /son script tournait sans fin/);
  leBouton(frame, 'Rouvrir').onclick();
  assert.deepEqual([ouvertes.length, ouvertes[1].quoi.rouvrir, frame.querySelectorAll('.maquette-arret').length], [2, true, 0]);
  // Une autre la remplace : la première est fermée, et ce qu'elle dit encore ne compte plus.
  cadre.montrer({ ...maquette, etat: 'arretee', erreur: 'Arrêtée : son script tournait sans fin.' }, 'c1/2', { largeur: 1280, hauteur: 800 }, 1);
  assert.deepEqual([ouvertes.length, ouvertes[1].cadre.ferme, cadre.arretee()], [2, true, true]);
  cadre.fermer();
  assert.equal(frame.children.length, 0);
});

test('Échap tapé dans la maquette recule d’un pas dans la vue ; rien d’autre qu’elle ne dit n’a d’effet', t => {
  poserPage(t);
  const frame = document.createElement('div'),
    element = document.createElement('iframe');
  let quoi = null,
    fois = 0;
  const cadre = cadreDeLaMaquette({ frame, surEchap: () => fois++, ouvrir: demande => ((quoi = demande), { element, fermer() {} }) });
  cadre.montrer({ nom: 'a.html', adresse: '/apercu/1/', etat: 'affichee' }, 'c1/1', { largeur: 1280, hauteur: 800 }, 1);
  const { surMessage } = quoi;
  // Le clavier n'est pas chez elle : ce message, elle l'a écrit elle-même.
  surMessage({ quoi: 'echap' });
  assert.equal(fois, 0);
  document.activeElement = element;
  for (const autre of ['touche', 'fermer', 'dessin', undefined]) surMessage({ quoi: autre, key: 'Enter' });
  assert.equal(fois, 0);
  surMessage({ quoi: 'echap' });
  assert.equal(fois, 1);
  cadre.fermer();
  surMessage({ quoi: 'echap' });
  assert.equal(fois, 1);
});

test('la fenêtre cachée : rien ne s’ouvre, la maquette attend son retour', t => {
  poserPage(t);
  const ecoutes = new Set(),
    ouvertes = [],
    frame = document.createElement('div'),
    cadre = cadreDeLaMaquette({ frame, ouvrir: quoi => (ouvertes.push(quoi.nom), { element: null, fermer() {} }) }),
    montrer = nom => cadre.montrer({ nom: 'a.html', adresse: '/apercu/1/', etat: 'affichee' }, nom, { largeur: 1280, hauteur: 800 }, 1),
    revenir = () => [...ecoutes].forEach(ecoute => ecoute());
  Object.assign(document, { hidden: true, addEventListener: (_, ecoute) => ecoutes.add(ecoute), removeEventListener: (_, ecoute) => ecoutes.delete(ecoute) });
  montrer('c1/1');
  montrer('c1/2');
  revenir();
  assert.deepEqual(ouvertes, []);
  document.hidden = false;
  revenir();
  assert.deepEqual([ouvertes, ecoutes.size], [['c1/2'], 0]);
  // Fermée avant le retour : elle ne s'ouvre plus.
  document.hidden = true;
  montrer('c1/3');
  cadre.fermer();
  document.hidden = false;
  revenir();
  assert.deepEqual([ouvertes, ecoutes.size], [['c1/2'], 0]);
});

test('la bande : trois tailles, « Revenir » grisé avec sa raison, « Relancer » et « Ouvrir le dossier » à droite', t => {
  poserPage(t);
  const [milieu, bout] = [document.createElement('div'), document.createElement('div')],
    faits = [],
    dits = [],
    ecrans = ecransDe({ largeur: 1280, hauteur: 800 }),
    gestes = Object.fromEntries(['taille', 'revenir', 'code', 'relancer', 'dossier'].map(nom => [nom, quoi => faits.push(quoi?.id ?? nom)])),
    bande = bandeDeLaMaquette({ milieu, bout, gestes, notice: texte => dits.push(texte) }),
    un = nom => [...milieu.querySelectorAll('button'), ...bout.querySelectorAll('button')].find(bouton => bouton.dataset.action === nom);
  bande.dessiner(ecrans);
  bande.dire({ ecran: ecrans[2], actuelle: true, code: false });
  assert.equal(un('ordinateur').getAttribute('aria-pressed'), 'true');
  assert.equal(un('telephone').getAttribute('aria-pressed'), 'false');
  assert.equal(un('revenir').getAttribute('aria-disabled'), 'true');
  un('revenir').onclick();
  assert.deepEqual([faits, dits], [[], ['Le fichier est déjà à cette version.']]);
  bande.dire({ ecran: ecrans[0], actuelle: false, code: true });
  for (const nom of ['revenir', 'code', 'relancer', 'dossier', 'telephone']) un(nom).onclick();
  assert.deepEqual(faits, ['revenir', 'code', 'relancer', 'dossier', 'telephone']);
  assert.equal(un('code').getAttribute('aria-pressed'), 'true');
  // Redessinée pour une autre version, elle garde le clavier là où il était : sans lui, ← et → ne passent plus.
  document.body.append(milieu, bout);
  document.activeElement = un('revenir');
  const avant = un('revenir');
  let repris = null;
  const focus = Object.getPrototypeOf(avant).focus;
  Object.getPrototypeOf(avant).focus = function () { repris = this; };
  t.after(() => (Object.getPrototypeOf(avant).focus = focus));
  bande.dessiner(ecrans);
  assert.ok(repris === un('revenir') && repris !== avant);
});

test('ce que la vue dit se voit dans la vue, et s’en va seul', t => {
  poserPage(t);
  const element = document.createElement('p'),
    gestes = [],
    avis = avisDansLaVue({ element, plusTard: geste => gestes.push(geste), annuler: () => {} }),
    vu = () => (element.hidden ? '' : element.textContent);
  avis.dire('Un.');
  avis.dire('Deux.');
  assert.equal(vu(), 'Deux.');
  gestes.at(-1)();
  assert.equal(vu(), '');
});

test('Infos : le relevé, l’écran, la date et le chemin ; le code avec ses lignes, en texte', async t => {
  poserPage(t);
  const corps = document.createElement('div'),
    infos = infosDeLaMaquette({ corps }),
    maquette = { ...version(1, 1), ecran: { largeur: 390, hauteur: 844 }, erreur: '' };
  infos.dire({ maquette, creeLe: maquette.creeLe, lignes: [['', 'ligne 3 : texte coupé'], ['discret', '1 image pas chargée']] });
  assert.match(corps.textContent, /1 défaut.*ligne 3 : texte coupé.*390.×.844.*C:\\travaux\\accueil\.html/s);
  infos.dire({ maquette: { ...maquette, origine: 'remplacee' }, creeLe: maquette.creeLe, lignes: [] });
  assert.match(corps.textContent, /avant votre retour/);
  const zone = document.createElement('div'),
    copies = [],
    code = codeDeLaMaquette({ zone, notice: () => {}, copier: async texte => copies.push(texte) });
  code.montrer('<b>un</b>\r\ndeux\r\n');
  assert.equal(zone.querySelector('.maquette-lignes').textContent, '1\n2');
  assert.equal(zone.querySelectorAll('b').length, 0);
  leBouton(zone, 'Copier').onclick();
  assert.deepEqual(copies, ['<b>un</b>\r\ndeux\r\n']);
  code.fermer();
  assert.equal(code.ouvert(), false);
});
