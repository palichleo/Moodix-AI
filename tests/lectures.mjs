/**
 * La même question posée à chaque fichier (public/chat/lectures.mjs) : ses carrés, ses mots, ses boutons, ce que le fil en dit dans
 * le désordre, sa place dans la conversation, et l'accord d'envoyer des fichiers à un modèle en ligne.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { objetDe, phraseDe, titreDe, toujoursDit } from '../public/chat/demandes/accords.mjs';
import { carresDe, estUneLecture, lectureCommencee, lecturesDuChat, motsDeLaLecture, resteDit } from '../public/chat/lectures.mjs';
import { bilanDuTour, departDuBloc } from '../public/chat/trace/etapes.mjs';
import { isCreation, ouvreUnTour } from '../public/transcript.mjs';
import { vueDuTourEnCours } from '../public/tours.mjs';
import { attendre, leBouton, poserPage } from './fixtures/page.mjs';

const vue = (plus = {}) => {
  const etats = plus.etats ?? 'oo?x......';
  return {
    conversation: 'c1', numero: 1, etat: 'en-cours', raison: '', attend: '', dossier: 'Factures', total: etats.length,
    faits: etats.length - (etats.split('.').length - 1), ecartes: 0, etats, ms: 412_000, resteMs: 360_000, ...plus,
  };
};
const RESULTAT = { role: 'tool', content: 'Reading 1 has started: 10 files, in the background. Tell the user in one sentence.\n2 files cannot be read and are set aside:\n- a.png: It is an image' };

/** Le bloc de la lecture 1 de « c1 ». `reponses(route)` : ce que le serveur répond. */
function monde(t, { reponses = () => ({ lectures: [] }) } = {}) {
  const { corps } = poserPage(t),
    appels = [],
    dits = [],
    finies = [],
    ecouteurs = {};
  let rang = 0,
    mesurer = null;
  const lectures = lecturesDuChat({
    api: async (route, envoye) => {
      appels.push(route + (envoye ? ' ' + JSON.stringify(envoye) : ''));
      const dit = await reponses(route);
      return { json: async () => dit };
    },
    notice: mots => dits.push(mots),
    quandFinie: id => finies.push(id),
    view: { ResizeObserver: class { constructor(faire) { mesurer = width => faire([{ contentRect: { width } }]); } observe() {} } },
  });
  lectures.brancher({ ecouter: (genre, rappel) => (ecouteurs[genre] = rappel) });
  const bloc = lectures.deLAppel('c1', RESULTAT);
  corps.append(bloc);
  return {
    lectures, bloc, corps, appels, dits, finies,
    dire: (dite, numero = ++rang) => ecouteurs.lecture(dite, (rang = Math.max(rang, numero)) && numero),
    trou: () => ecouteurs.trou({}, null),
    largeur: pixels => mesurer(pixels),
    carres: () => bloc.querySelector('.lecture-carres').children.map(un => un.className),
    mots: () => ['strong', '.lecture-dossier', '.lecture-bout', '.lecture-raison'].map(ou => bloc.querySelector(ou).textContent),
    boutons: () => bloc.querySelectorAll('button').filter(un => !un.hidden && un.style.visibility !== 'hidden').map(un => un.textContent),
  };
}

test('un carré par fichier : lu, à revoir, illisible, en cours, à venir', () => {
  assert.deepEqual(carresDe('oo?x..', 100, true), { par: 1, carres: ['fait', 'fait', 'doute', 'rate', 'ici', ''] });
  // Retenue ou en pause : aucun n'est en train d'être lu.
  assert.deepEqual(carresDe('oo?x..', 100).carres.slice(-2), ['', '']);
  assert.deepEqual(carresDe('ooo', 100, true).carres, ['fait', 'fait', 'fait']);
});

test('trop de fichiers : un carré en vaut plusieurs, le plus préoccupant s’y voit, et il n’est lu que quand tous le sont', () => {
  assert.deepEqual(carresDe('ooo' + 'o?o' + '?xo' + 'oo.' + '...', 5), { par: 3, carres: ['fait', 'doute', 'rate', '', ''] });
  assert.deepEqual(carresDe('ooo' + 'oo.' + '..', 3, true).carres, ['fait', 'ici', '']);
  for (const [total, places, par] of [[11, 456, 1], [378, 456, 1], [456, 456, 1], [457, 456, 2], [4000, 456, 9], [10_000, 456, 22], [378, 200, 2]]) {
    const dit = carresDe('.'.repeat(total), places);
    assert.equal(dit.par, par, `${total} dans ${places}`);
    assert.equal(dit.carres.length, Math.ceil(total / par));
    assert.ok(dit.carres.length <= places);
  }
});

test('le temps qui reste', () => {
  assert.deepEqual([null, 4000, 29_000, 60_000, 538_000, 3_590_000, 3_900_000].map(resteDit), ['', 'encore 10 s', 'encore 30 s', 'encore 1 min', 'encore 9 min', 'encore 1 h 00', 'encore 1 h 05']);
});

test('chaque état en peu de mots, et ce qui se fait alors', () => {
  const dit = plus => {
    const { titre, bout, bulle, raison, principal, arretable } = motsDeLaLecture(vue(plus));
    return [titre, bout, bulle, raison, principal?.mot, arretable];
  };
  assert.deepEqual(dit({}), ['4 sur 10', 'encore 6 min', '', '', 'Mettre en pause', false]);
  assert.deepEqual(dit({ attend: 'reponse' }), ['4 sur 10', 'attend son tour', 'Moodix fait autre chose d’abord.', '', 'Mettre en pause', false]);
  assert.deepEqual(dit({ attend: 'creation' }).slice(1, 3), ['attend la création', '']);
  assert.deepEqual(dit({ attend: 'service' }).slice(1, 3), ['attend l’autre modèle', 'Vos fichiers ne partent pas chez celui-ci.']);
  // Le modèle fermé : elle ne l'ouvre pas d'elle-même, « Reprendre » l'ouvre.
  assert.deepEqual(dit({ attend: 'modele' }).slice(4), ['Reprendre', true]);
  assert.deepEqual(dit({ etat: 'pause' }), ['4 sur 10', 'en pause', '', '', 'Reprendre', true]);
  assert.equal(dit({ etat: 'pause', raison: 'Le dossier n’est plus là.' })[3], 'Le dossier n’est plus là.');
  assert.deepEqual(dit({ etat: 'arretee' }), ['4 sur 10', 'arrêté', '', '', 'Ouvrir le tableau', false]);
  assert.deepEqual(dit({ etat: 'finie', etats: 'ooo?', ms: 684_000 }), ['4 fichiers lus', '11 min 24', '', '', 'Ouvrir le tableau', false]);
  // Un fichier illisible n'est pas dit lu.
  assert.equal(dit({ etat: 'finie', etats: 'ooox' })[0], '3 sur 4 lus');
  assert.equal(motsDeLaLecture(vue({ etat: 'finie', etats: 'xx' })).principal.eteint, 'Aucun fichier n’a été lu.');
  assert.equal(motsDeLaLecture(vue({ etats: 'o'.repeat(1200) + '.'.repeat(2800) })).titre, '1 200 sur 4 000'.replaceAll(' 2', '\u202f2').replace('4 0', '4\u202f0'));
});

test('la bulle des carrés dit ce qu’ils sont, et combien de fichiers chacun vaut', () => {
  assert.deepEqual(motsDeLaLecture(vue({ ecartes: 34 }), 9).legende.split('\n'), ['3 lus', '1 à revoir', '1 illisible', '6 à lire', '34 laissés de côté', 'Un carré vaut 9 fichiers']);
  assert.equal(motsDeLaLecture(vue({ etats: 'o', etat: 'finie' })).legende, '1 lu');
});

test('le résultat de l’appel dit déjà la taille du bloc : rien ne saute quand le serveur répond', async t => {
  assert.deepEqual(lectureCommencee(RESULTAT.content), { numero: 1, total: 10 });
  assert.deepEqual([undefined, 'Error: No file to read.', '{"status":"cancelled"}'].map(lectureCommencee), [null, null, null]);
  const { lectures, bloc, carres, mots, boutons, appels } = monde(t, { reponses: () => ({ lectures: [vue({ etat: 'pause' })] }) });
  assert.deepEqual([carres().length, mots()[0], boutons()], [10, '10 fichiers', []]);
  const premier = bloc.querySelector('.lecture-carres').children[0];
  await lectures.relire('c1');
  assert.deepEqual([appels, carres().length, mots(), boutons()], [['lectures?conversation=c1'], 10, ['4 sur 10', '« Factures »', 'en pause', ''], ['Reprendre', 'Arrêter']]);
  // Les carrés ne sont pas refaits : l'un d'eux peut être sous la souris.
  assert.equal(bloc.querySelector('.lecture-carres').children[0], premier);
  // Le même bloc pour la conversation redessinée ; rien pour un appel qui n'a rien commencé.
  assert.equal(lectures.deLAppel('c1', RESULTAT), bloc);
  assert.equal(lectures.deLAppel('c1', undefined), null);
});

test('une lecture restée sur un autre ordinateur n’a pas de bloc ; le serveur muet, il reste', async t => {
  let muet = true;
  const { lectures, bloc } = monde(t, { reponses: () => { if (muet) throw new Error('parti'); return { lectures: [] }; } });
  await lectures.relire('c1');
  assert.equal(bloc.hidden, false);
  muet = false;
  await lectures.relire('c1');
  assert.equal(bloc.hidden, true);
});

test('le fil la fait avancer ; un événement en retard ou d’une autre conversation n’y change rien', async t => {
  let repondre;
  const { lectures, dire, trou, mots, carres, appels, finies } = monde(t, { reponses: () => new Promise(suite => (repondre = suite)) });
  dire(vue({ etats: 'oooo......' }), 5);
  dire(vue({ etats: 'oo........' }), 4);
  dire(vue({ conversation: 'c2', etats: 'ooooooooo.' }), 6);
  dire(vue({ numero: 2, etats: 'ooooooooo.' }), 7);
  assert.deepEqual([mots()[0], carres()[4]], ['4 sur 10', 'ici']);
  // Un trou du fil, d'un serveur qui recompte ses événements : relue ; un événement arrivé pendant ce temps est plus récent.
  trou();
  dire(vue({ etats: 'ooooooo...' }), 1);
  repondre({ lectures: [vue({ etats: 'ooooo.....' })] });
  await attendre();
  assert.deepEqual([appels, mots()[0]], [['lectures?conversation=c1'], '7 sur 10']);
  assert.deepEqual(finies, []);
  dire(vue({ etat: 'finie', etats: 'oooooooooo' }), 2);
  dire(vue({ etat: 'finie', etats: 'oooooooooo' }), 3);
  assert.deepEqual([finies, mots()[0]], [['c1'], '10 fichiers lus']);
  await lectures.relire('c3');
  assert.equal(appels.length, 1);
});

test('déjà finie quand la conversation s’ouvre : personne n’est attendu', async t => {
  const { lectures, finies, mots } = monde(t, { reponses: () => ({ lectures: [vue({ etat: 'finie', etats: 'oooooooooo' })] }) });
  await lectures.relire('c1');
  assert.deepEqual([mots()[0], finies], ['10 fichiers lus', []]);
});

test('pause, reprendre, arrêter : le même bouton garde le clavier, et la réponse suffit', async t => {
  let etat = 'en-cours';
  const { bloc, dire, appels, boutons, corps } = monde(t, {
    reponses: route => ({ lecture: vue({ etat: (etat = { pause: 'pause', reprendre: 'en-cours', arreter: 'arretee' }[route.split('/').at(-1)]) }) }),
  });
  dire(vue());
  const principal = bloc.querySelector('.lecture-principal');
  principal.focus();
  principal.click();
  // Un second clic pendant la demande ne part pas.
  principal.click();
  await attendre();
  assert.deepEqual([appels, boutons(), document.activeElement === principal], [['lectures/c1/1/pause {}'], ['Reprendre', 'Arrêter'], true]);
  principal.click();
  await attendre();
  assert.deepEqual([appels.at(-1), boutons()], ['lectures/c1/1/reprendre {}', ['Mettre en pause']]);
  principal.click();
  await attendre();
  const arreter = leBouton(corps, 'Arrêter');
  arreter.focus();
  arreter.click();
  await attendre();
  // « Arrêter » parti, le clavier va au bouton qui reste.
  assert.deepEqual([appels.at(-1), boutons(), document.activeElement === principal], ['lectures/c1/1/arreter {}', ['Ouvrir le tableau'], true]);
  principal.click();
  await attendre();
  assert.equal(appels.at(-1), 'lectures/c1/1/ouvrir {}');
});

test('le modèle fermé : « Reprendre » passe par la pause, qui seule l’ouvre', async t => {
  const { bloc, dire, appels } = monde(t, { reponses: route => ({ lecture: vue(route.endsWith('pause') ? { etat: 'pause' } : {}) }) });
  dire(vue({ attend: 'modele' }));
  bloc.querySelector('.lecture-principal').click();
  await attendre(5);
  assert.deepEqual(appels, ['lectures/c1/1/pause {}', 'lectures/c1/1/reprendre {}']);
});

test('un refus du serveur se dit, et le bouton sert encore', async t => {
  const { bloc, dire, dits, boutons } = monde(t, { reponses: () => { throw new Error('Le serveur ne répond pas.'); } });
  dire(vue());
  bloc.querySelector('.lecture-principal').click();
  await attendre();
  assert.deepEqual([dits, boutons(), bloc.getAttribute('aria-busy')], [['Le serveur ne répond pas.'], ['Mettre en pause'], 'false']);
});

test('un tableau vide est grisé avec sa raison', async t => {
  const { bloc, dire, appels } = monde(t);
  dire(vue({ etat: 'arretee', etats: '..........' }));
  const principal = bloc.querySelector('.lecture-principal');
  assert.deepEqual([principal.getAttribute('aria-disabled'), principal.dataset.tip], ['true', 'Aucun fichier n’a été lu.']);
  principal.click();
  await attendre();
  assert.deepEqual(appels, []);
});

test('un chat plus étroit : autant de rangées au plus, des carrés qui valent davantage', t => {
  const { lectures, corps, largeur } = monde(t),
    bloc = lectures.neuve(vue({ numero: 2, etats: '.'.repeat(378) }));
  corps.append(bloc);
  const combien = () => bloc.querySelector('.lecture-carres').children.length;
  assert.equal(combien(), 378);
  largeur(300);
  assert.equal(combien(), 189);
  // Caché, il ne se mesure pas : il garde ses rangées.
  largeur(0);
  assert.equal(combien(), 189);
  largeur(692);
  assert.equal(combien(), 378);
  // Déjà montrée : pas un second bloc.
  assert.equal(lectures.neuve(vue({ numero: 2 })), null);
});

test('un nom de dossier reste du texte, ses signes cachés montrés', t => {
  const { dire, mots, bloc } = monde(t);
  dire(vue({ dossier: '<b>a</b>\u202e' }));
  assert.equal(mots()[1], '« <b>a</b>‹U+202E› »');
  assert.equal(bloc.querySelector('b'), null);
});

// ---------- sa place dans la conversation
const APPEL = { role: 'assistant', content: '', tool_calls: [{ id: 'a', function: { name: 'ask_each_file', arguments: '{}' } }] },
  AVIS = { role: 'user', internal: true, content: '<moodix_reading number="1">\nThe reading is over.\n</moodix_reading>' };

test('l’outil n’est pas une création', () => {
  assert.ok(estUneLecture(APPEL.tool_calls[0]));
  assert.equal(isCreation(APPEL.tool_calls[0]), false);
});

test('la réponse à la fin d’une lecture est la sienne : ni son temps ni ses étapes ne vont à celle d’avant', () => {
  const messages = [
    { role: 'user', content: 'Le total ?' }, APPEL, { ...RESULTAT, tool_call_id: 'a' }, { role: 'assistant', content: 'Je lis.', bilan: { ms: 6000 } },
    { role: 'user', content: 'Un mot pour mon comptable.' }, { role: 'assistant', content: 'Bonjour.', etapes: [{ genre: 'pense', ms: 1 }], bilan: { ms: 4000 } },
    AVIS, { role: 'assistant', content: 'Le total est de 12 €.', bilan: { ms: 41_000 } },
  ];
  assert.equal(ouvreUnTour(AVIS, 6, messages), true);
  assert.equal(bilanDuTour(messages, 5).ms, 4000);
  assert.equal(bilanDuTour(messages, 7).ms, 41_000);
  assert.deepEqual(departDuBloc(messages.slice(0, 7)), { debut: 0, avant: 0, posees: 0 });
  // Reprise en route : elle ne continue pas « Bonjour. ».
  assert.equal(vueDuTourEnCours(new Map([[3, 'je lis'], [5, 'bonjour']]), messages.slice(0, 7)), null);
});

test('l’avis arrivé pendant une réponse ne la coupe pas ; un autre message interne non plus', () => {
  const messages = [{ role: 'user', content: 'Et ça ?' }, APPEL, { ...RESULTAT, tool_call_id: 'a' }, AVIS, { role: 'assistant', content: 'Voilà.', bilan: { ms: 9000 } }];
  assert.equal(ouvreUnTour(AVIS, 3, messages), false);
  assert.equal(bilanDuTour(messages, 1).ms, 9000);
  assert.equal(ouvreUnTour({ role: 'user', internal: true, content: 'Studio · Image : un renard' }, 0, []), false);
});

// ---------- l'accord d'envoyer
test('des fichiers qui partent chez un modèle en ligne : une phrase, sans « Toujours »', () => {
  const demande = { kind: 'accord', outil: 'ask_each_file', genre: 'envoi', raison: 'envoi', lieu: 'dedans', fichiers: 378, detail: 'Factures', toujours: null, unique: false };
  assert.deepEqual(objetDe(demande), { verbe: 'Envoyer', lignes: ['378 fichiers de « Factures » au modèle en ligne'], mono: false });
  assert.deepEqual([titreDe(demande), phraseDe(demande), toujoursDit(demande)], ['Autoriser l’envoi de ces fichiers ?', '', '']);
  assert.deepEqual(objetDe({ ...demande, detail: 'F:/Compta/2026/Factures' }), { verbe: 'Envoyer', lignes: ['378 fichiers de « Factures » au modèle en ligne'], mono: false, bulle: 'F:/Compta/2026/Factures' });
  assert.equal(objetDe({ ...demande, detail: '.' }).lignes[0], '378 fichiers au modèle en ligne');
});
