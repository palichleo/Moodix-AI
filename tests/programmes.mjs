/**
 * Les programmes que l'agent laisse tourner (public/chat/programmes.mjs) : leurs mots, la bande au-dessus de la saisie, ce que
 * le fil en dit dans le désordre, leur arrêt, et la question avant qu'Axolithe se ferme.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { ligneDuProgramme, programmesDuChat, questionDuDepart, tempsDit } from '../public/chat/programmes.mjs';
import { phraseDe } from '../public/chat/demandes/accords.mjs';
import { bulle, etapeLue, ligneDite } from '../public/chat/trace/etapes.mjs';
import { attendre, leBouton, poserPage } from './fixtures/page.mjs';

const DEPART = Date.parse('2026-12-24T09:00:00.000Z');
const vue = (numero, plus = {}) => ({
  conversation: 'c1', numero, commande: `node site-${numero}.mjs`, dossier: 'F:\\site', automatique: false, etat: 'en-cours', cause: null, code: null,
  derniere: '', adresse: null, depuis: new Date(DEPART).toISOString(), fini: null, ...plus,
});
const finie = (numero, plus = {}) => vue(numero, { etat: 'fini', code: 0, fini: new Date(DEPART + 1000).toISOString(), ...plus });
/** Une conversation où l'agent a lancé une commande, et une où il n'a jamais servi. */
const AVEC = [{ role: 'user', content: 'Lance.' }, { role: 'assistant', content: '', tool_calls: [{ id: 'a', function: { name: 'shell', arguments: '{}' } }] }],
  SANS = [{ role: 'user', content: 'Bonjour.' }, { role: 'assistant', content: 'Bonjour.', tool_calls: [{ id: 'b', function: { name: 'create_image', arguments: '{}' } }] }];

/** La bande dans sa page. `reponses(route, corps)` : ce que le serveur répond. */
function monde(t, { reponses = () => ({ programmes: [] }), joint = () => true } = {}) {
  const { $, corps } = poserPage(t),
    appels = [],
    dits = [],
    ecouteurs = {};
  let heure = DEPART + 5000,
    battre = null,
    rang = 0,
    saisies = 0;
  const racine = $('programmes');
  const programmes = programmesDuChat({
    racine,
    api: async (route, envoye) => {
      appels.push(route);
      const dit = await reponses(route, envoye);
      return { json: async () => dit };
    },
    notice: mots => dits.push(mots),
    saisir: () => saisies++,
    joint,
    maintenant: () => heure,
    chaque: faire => ((battre = faire), () => (battre = null)),
  });
  programmes.brancher({ ecouter: (genre, rappel) => (ecouteurs[genre] = rappel) });
  const lignes = () => racine.querySelectorAll('.programme');
  return {
    programmes, racine, corps, appels, dits, lignes,
    /** Un événement du fil : le suivant, ou celui de ce numéro. */
    dire: (dite, numero = ++rang) => ecouteurs.programme(dite, (rang = Math.max(rang, numero)) && numero),
    trou: () => ecouteurs.trou({}, null),
    avancer: ms => ((heure += ms), battre?.()),
    bat: () => battre !== null,
    saisies: () => saisies,
    textes: () => lignes().map(ligne => ['nom', 'dit', 'temps'].map(part => ligne.querySelector('.programme-' + part).textContent)),
    carre: rangee => lignes()[rangee].querySelector('.programme-arret'),
    question: () => corps.querySelector('.question'),
  };
}

test('depuis quand il tourne : des secondes, des minutes, puis des heures', () => {
  const minute = 60_000;
  assert.deepEqual(
    [0, 40_900, 59_999, minute, 12 * minute + 30_000, 60 * minute - 1, 60 * minute, 125 * minute, 26 * 60 * minute + 10 * minute].map(tempsDit),
    ['0 s', '40 s', '59 s', '1 min', '12 min', '59 min', '1 h 00', '2 h 05', '26 h 10'],
  );
  // L'horloge reculée, une date illisible : jamais « -3 s » ni « NaN ».
  assert.deepEqual([tempsDit(-3000), tempsDit(NaN)], ['0 s', '']);
});

test('sa ligne : l’adresse annoncée sans « http:// », sinon la dernière ligne ; rien d’inventé', () => {
  const dit = plus => {
    const ligne = ligneDuProgramme(vue(1, plus), DEPART + 40_000);
    return [ligne.commande, ligne.lien, ligne.dit, ligne.temps];
  };
  assert.deepEqual(dit({ commande: 'npx serve .', adresse: 'http://localhost:4173/', derniere: 'Accepting connections' }), ['npx serve .', 'http://localhost:4173/', 'localhost:4173', '40 s']);
  assert.equal(dit({ adresse: 'http://localhost:8888/tree/?token=ab12' })[2], 'localhost:8888/tree/?token=ab12');
  assert.deepEqual(dit({ derniere: 'vacances-064.mp4, terminée' }).slice(1, 3), ['', 'vacances-064.mp4, terminée']);
  assert.deepEqual(dit({ derniere: '' }).slice(1, 3), ['', '']);
  // Une adresse écrite dans la dernière ligne n'est que du texte ; et le champ `adresse` n'ouvre rien d'autre que du web.
  assert.deepEqual(dit({ derniere: 'Local: http://localhost:3000' }).slice(1, 3), ['', 'Local: http://localhost:3000']);
  assert.equal(dit({ adresse: 'javascript:alert(1)', derniere: 'x' })[1], '');
  // Ce qui ne se voit pas ou retourne les lettres est montré, comme dans une autorisation.
  assert.equal(dit({ derniere: 'ok \u202egpj.exe' })[2], 'ok ‹U+202E›gpj.exe');
  // Plusieurs lignes : la première, et toutes dans la bulle.
  const longue = ligneDuProgramme(vue(1, { commande: 'cd site\nnpx serve .' }), DEPART);
  assert.deepEqual([longue.commande, longue.entiere], ['cd site …', 'cd site\nnpx serve .']);
});

test('la bande : absente sans programme, une ligne chacun, dans l’ordre où ils sont partis', async t => {
  const { programmes, racine, dire, textes, lignes, avancer, bat } = monde(t);
  programmes.suivre('c1', SANS);
  assert.deepEqual([racine.hidden, bat()], [true, false]);
  dire(vue(2, { derniere: 'vacances-064.mp4' }));
  dire(vue(1, { commande: 'npx serve .', adresse: 'http://localhost:4173/' }));
  assert.equal(racine.hidden, false);
  assert.deepEqual(textes(), [['npx serve .', 'localhost:4173', '5 s'], ['node site-2.mjs', 'vacances-064.mp4', '5 s']]);
  const lien = lignes()[0].querySelector('a');
  assert.deepEqual(['href', 'target', 'rel'].map(nom => lien.getAttribute(nom)), ['http://localhost:4173/', '_blank', 'noopener noreferrer']);
  assert.equal(lignes()[1].querySelector('a'), null);
  // Le temps avance sans qu'on touche au lien ni au bouton : ils peuvent être sous la souris.
  const bouton = lignes()[0].querySelector('.programme-arret');
  avancer(12 * 60_000);
  dire(vue(1, { commande: 'npx serve .', adresse: 'http://localhost:4173/', derniere: 'GET /' }));
  assert.deepEqual(textes()[0], ['npx serve .', 'localhost:4173', '12 min']);
  assert.ok(lignes()[0].querySelector('a') === lien && lignes()[0].querySelector('.programme-arret') === bouton);
  // Une autre conversation : les siens seulement ; de retour, les premiers.
  programmes.suivre('c2', SANS);
  assert.deepEqual([racine.hidden, lignes().length, bat()], [true, 0, false]);
  dire(vue(1, { conversation: 'c2', commande: 'ffmpeg' }));
  assert.deepEqual(textes().map(([nom]) => nom), ['ffmpeg']);
  programmes.suivre('c1', AVEC);
  assert.equal(lignes().length, 2);
  dire(finie(1));
  dire(vue(2, { etat: 'arrete', cause: 'modele' }));
  assert.deepEqual([racine.hidden, lignes().length, bat()], [true, 0, false]);
});

test('un texte coupé, une commande de plusieurs lignes : en entier dans la bulle ; sinon, pas de bulle', t => {
  const { programmes, dire, lignes } = monde(t);
  programmes.suivre('c1', AVEC);
  const longue = 'node '.repeat(60).trim();
  dire(vue(1, { commande: longue, derniere: 'fini' }));
  dire(vue(2, { commande: 'cd site\nnpx serve .' }));
  const nom = lignes()[0].querySelector('.programme-nom'),
    dit = lignes()[0].querySelector('.programme-dit');
  nom.dire('pointerover');
  assert.equal(nom.dataset.tip, undefined);
  nom.scrollWidth = 900;
  nom.clientWidth = 284;
  nom.dire('pointerover');
  dit.dire('pointerover');
  assert.deepEqual([nom.dataset.tip, dit.dataset.tip], [longue, undefined]);
  const plusieurs = lignes()[1].querySelector('.programme-nom');
  plusieurs.dire('pointerover');
  assert.equal(plusieurs.dataset.tip, 'cd site\nnpx serve .');
});

test('ce qu’un programme écrit reste du texte', t => {
  const { programmes, dire, lignes } = monde(t);
  programmes.suivre('c1', AVEC);
  dire(vue(1, { commande: '<b>x</b>', derniere: '<a href="http://ailleurs.example">ici</a>' }));
  assert.equal(lignes()[0].querySelector('.programme-dit').textContent, '<a href="http://ailleurs.example">ici</a>');
  assert.deepEqual([lignes()[0].querySelector('a'), lignes()[0].querySelector('b')], [null, null]);
});

test('des événements en double ou dans le désordre ne ramènent ni un programme fini, ni une ligne d’avant', t => {
  const { programmes, dire, textes, racine } = monde(t);
  programmes.suivre('c1', AVEC);
  dire(vue(1, { derniere: 'trois' }), 13);
  dire(vue(1, { derniere: 'deux' }), 12);
  dire(vue(1, { derniere: 'trois' }), 13);
  assert.deepEqual(textes().map(([, dit]) => dit), ['trois']);
  dire(finie(1), 15);
  dire(vue(1, { derniere: 'quatre' }), 14);
  dire(finie(1), 15);
  assert.equal(racine.hidden, true);
  // Un événement sans forme ne casse rien.
  dire({}, 16);
  dire(null, 17);
  assert.equal(racine.hidden, true);
});

test('à l’ouverture d’une conversation : relue si l’agent y a lancé une commande, jamais sinon', async t => {
  const { programmes, appels, textes, racine } = monde(t, { reponses: () => ({ programmes: [finie(1), vue(2, { derniere: 'ici' })] }) });
  programmes.suivre('c0', SANS);
  programmes.suivre(null, []);
  await attendre();
  assert.deepEqual(appels, []);
  programmes.suivre('c1', AVEC);
  programmes.suivre('c1', AVEC);
  await attendre();
  assert.deepEqual(appels, ['programmes?conversation=c1']);
  assert.deepEqual(textes(), [['node site-2.mjs', 'ici', '5 s']]);
  // Ses messages arrivés après elle (une page qui se rouvre) comptent aussi.
  programmes.suivre('c3', []);
  programmes.suivre('c3', AVEC);
  await attendre();
  assert.deepEqual([appels.at(-1), racine.hidden], ['programmes?conversation=c3', true]);
  // Rouverte, relue.
  programmes.suivre('c1', AVEC);
  await attendre();
  assert.equal(appels.filter(route => route === 'programmes?conversation=c1').length, 2);
});

test('une relecture partie avant un événement ne l’efface pas ; le serveur muet ne change rien', async t => {
  let rendre;
  const { programmes, dire, textes, trou, racine } = monde(t, { reponses: () => new Promise((oui, non) => (rendre = { oui, non })) });
  programmes.suivre('c1', AVEC);
  dire(vue(3, { derniere: 'nouveau' }));
  dire(vue(1, { derniere: 'fil' }));
  dire(finie(2));
  rendre.oui({ programmes: [vue(1, { derniere: 'avant' }), vue(2)] });
  await attendre();
  assert.deepEqual(textes().map(([nom, dit]) => [nom, dit]), [['node site-1.mjs', 'fil'], ['node site-3.mjs', 'nouveau']]);
  // Le fil revient après une coupure : ce qui n'y tourne plus part, et un serveur relancé recompte ses événements.
  trou();
  rendre.oui({ programmes: [finie(1), vue(3, { derniere: 'relu' })] });
  await attendre();
  dire(vue(3, { derniere: 'premier événement' }), 1);
  assert.deepEqual(textes().map(([, dit]) => dit), ['premier événement']);
  trou();
  rendre.non(new Error('Axolithe ne répond pas.'));
  await attendre();
  assert.equal(racine.hidden, false);
});

test('« Arrêter ce programme » : tout de suite, grisé pendant l’arrêt, puis la ligne part', async t => {
  let rendre;
  const { programmes, appels, dire, carre, question } = monde(t, { reponses: () => new Promise((oui, non) => (rendre = { oui, non })) });
  programmes.suivre('c1', SANS);
  dire(vue(1));
  dire(vue(2));
  assert.deepEqual([carre(0).getAttribute('aria-label'), carre(0).dataset.tip], ['Arrêter ce programme', 'Arrêter ce programme']);
  carre(0).focus();
  carre(0).click();
  carre(0).click();
  assert.deepEqual([appels, question()], [['programmes/c1/1/arreter'], null]);
  assert.deepEqual([carre(0).getAttribute('aria-disabled'), carre(0).dataset.tip, carre(1).getAttribute('aria-disabled')], ['true', 'Arrêt en cours…', null]);
  // Sa dernière ligne arrive pendant ce temps, vous passez par une autre conversation : toujours grisé.
  dire(vue(1, { derniere: 'au revoir' }));
  programmes.suivre('c2', SANS);
  programmes.suivre('c1', SANS);
  assert.equal(carre(0).getAttribute('aria-disabled'), 'true');
  rendre.oui({ programmes: [] });
  await attendre();
});

test('l’arrêt : le clavier revient à la saisie, jamais au carré suivant ; une erreur se dit et rend le bouton', async t => {
  let rendre;
  const { programmes, dire, carre, lignes, racine, dits, saisies } = monde(t, { reponses: () => new Promise((oui, non) => (rendre = { oui, non })) });
  programmes.suivre('c1', SANS);
  dire(vue(1));
  dire(vue(2));
  carre(0).focus();
  carre(0).click();
  rendre.oui({ programme: vue(1, { etat: 'arrete', cause: 'utilisateur' }) });
  await attendre();
  assert.deepEqual([lignes().length, document.activeElement === carre(0), dits, saisies()], [1, false, [], 1]);
  carre(0).focus();
  carre(0).click();
  rendre.non(new Error('Axolithe ne répond pas.'));
  await attendre();
  assert.deepEqual([dits, carre(0).getAttribute('aria-disabled'), carre(0).dataset.tip], [['Axolithe ne répond pas.'], null, 'Arrêter ce programme']);
  // Il finit de lui-même pendant le clic : sa ligne part, et l'erreur qui suit n'apprend plus rien.
  carre(0).click();
  dire(finie(2));
  assert.deepEqual([racine.hidden, saisies()], [true, 2]);
  rendre.non(new Error('introuvable'));
  await attendre();
  assert.equal(dits.length, 1);
});

test('avant de fermer : la commande seule, ou leur nombre ; « Redémarrer » de même', () => {
  assert.equal(questionDuDepart([]), null);
  assert.deepEqual(questionDuDepart([vue(1, { commande: 'npx serve .' })]), ['Fermer Axolithe ?', { mots: '« npx serve . » tourne encore : il s’arrêtera aussi.', oui: 'Fermer', non: 'Annuler', entree: true }]);
  assert.deepEqual(questionDuDepart([vue(1), vue(2)], { redemarrer: true, seul: true }), ['Redémarrer Axolithe ?', { mots: '2 programmes tournent encore : ils s’arrêteront aussi.', oui: 'Redémarrer', non: 'Annuler', entree: false }]);
  const [, { mots }] = questionDuDepart([vue(1, { commande: 'x'.repeat(5000) })]);
  assert.ok(mots.includes('x…') && mots.length < 350);
});

test('avant de fermer : tous ceux d’Axolithe comptent, une seule question à la fois, rien quand rien ne tourne', async t => {
  let tournent = [];
  const { programmes, appels, question } = monde(t, { reponses: () => ({ programmes: tournent }) });
  assert.equal(await programmes.laisserPartir(), true);
  assert.deepEqual([appels, question()], [['programmes'], null]);
  tournent = [vue(1, { conversation: 'ailleurs', commande: 'npx serve .' })];
  const reponse = programmes.laisserPartir();
  await attendre();
  assert.equal(question().textContent, 'Fermer Axolithe ?« npx serve . » tourne encore : il s’arrêtera aussi.AnnulerFermer');
  assert.equal(await programmes.laisserPartir(), false, 'un second clic ne la pose pas deux fois');
  leBouton(question(), 'Annuler').click();
  assert.equal(await reponse, false);
  // Un redémarrage déjà accepté ne la repose pas, sauf pour un programme parti depuis.
  const acceptes = new Set(),
    oui = programmes.laisserPartir({ redemarrer: true, acceptes });
  await attendre();
  leBouton(question(), 'Redémarrer').click();
  assert.equal(await oui, true);
  assert.equal(await programmes.laisserPartir({ redemarrer: true, acceptes }), true);
  tournent.push(vue(2));
  const encore = programmes.laisserPartir({ redemarrer: true, acceptes });
  await attendre();
  assert.match(question().textContent, /^Redémarrer Axolithe \?2 programmes/);
  leBouton(question(), 'Annuler').click();
  assert.equal(await encore, false);
});

test('Axolithe redémarre de lui-même pendant qu’une question est posée : il attend sa réponse, au lieu de s’annuler', async t => {
  const { programmes, question, corps } = monde(t, { reponses: () => ({ programmes: [vue(1)] }) });
  const croix = programmes.laisserPartir();
  await attendre();
  const redemarre = programmes.laisserPartir({ redemarrer: true, seul: true });
  await attendre();
  assert.equal(corps.querySelectorAll('.question').length, 1);
  leBouton(question(), 'Annuler').click();
  assert.equal(await croix, false);
  await attendre();
  assert.match(question().textContent, /^Redémarrer Axolithe/);
  assert.equal(document.activeElement, question(), 'Entrée ne répond pas oui');
  leBouton(question(), 'Redémarrer').click();
  assert.equal(await redemarre, true);
});

test('un serveur qui ne répond jamais ne retient pas la fermeture : trois secondes, et rien de connu ne tourne', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { programmes, appels } = monde(t, { reponses: () => new Promise(() => {}) });
  let rendu = null;
  void programmes.laisserPartir().then(dit => (rendu = dit));
  assert.equal(programmes.questionOuverte(), true);
  await new Promise(setImmediate);
  t.mock.timers.tick(2999);
  await new Promise(setImmediate);
  assert.deepEqual([appels, rendu], [['programmes'], null]);
  t.mock.timers.tick(1);
  await new Promise(setImmediate);
  assert.deepEqual([rendu, programmes.questionOuverte()], [true, false]);
  t.mock.timers.reset();
});

test('le serveur ne répond pas : ce que la page sait ; coupé, Axolithe se ferme sans question', async t => {
  let la = true;
  const { programmes, dire, question } = monde(t, { reponses: () => Promise.reject(new Error('non')), joint: () => la });
  programmes.suivre('c1', SANS);
  dire(vue(1, { commande: 'npx serve .' }));
  const reponse = programmes.laisserPartir();
  await attendre();
  assert.match(question().textContent, /« npx serve \. »/);
  leBouton(question(), 'Fermer').click();
  assert.equal(await reponse, true);
  la = false;
  assert.equal(await programmes.laisserPartir(), true);
});

test('l’autorisation d’une commande lancée pour durer le dit, en plus du reste', () => {
  const demande = { kind: 'accord', genre: 'commande', raison: 'commande', detail: 'npx serve .' };
  assert.equal(phraseDe(demande), 'Peut modifier des fichiers.');
  assert.equal(phraseDe({ ...demande, continue: true }), 'Peut modifier des fichiers. Continuera après la réponse, jusqu’à ce que vous l’arrêtiez.');
  assert.equal(phraseDe({ ...demande, continue: false }), 'Peut modifier des fichiers.');
});

test('dans la trace, l’arrêt d’un programme se lit « Arrêté » et sa commande', () => {
  const etape = etapeLue({ genre: 'arrete', ms: 300, resume: 'npx serve .' }),
    { icone, verbe, objet } = ligneDite(etape);
  assert.deepEqual([icone, verbe, objet, bulle(etape)], ['carre', 'Arrêté', 'npx serve .', 'Arrêté · npx serve . · < 1 s']);
  assert.equal(ligneDite({ ...etape, vivante: true }).verbe, 'Arrête');
});

test('trois programmes à la vue, les autres défilent dans la bande seule', async () => {
  const feuille = (await readFile(new URL('../public/chat/programmes.css', import.meta.url), 'utf8')).replace(/\r\n/g, '\n');
  assert.match(feuille, /\.programmes \{[^}]*max-height: calc\(3 \* var\(--programme\)\);[^}]*overflow: hidden auto;/);
});
