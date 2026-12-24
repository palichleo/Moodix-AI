/** Remettre les fichiers comme avant une réponse de Moodix, et les rétablir (public/chat/remettre.mjs, demandes/remise.mjs). */
import assert from 'node:assert/strict';
import test from 'node:test';
import { demandesDuChat } from '../public/chat/demandes/demandes.mjs';
import { ecartDit, iconeDite, laissesDits, questionDite } from '../public/chat/demandes/remise.mjs';
import { estUneNote, remisesDuChat } from '../public/chat/remettre.mjs';
import { leBouton, poserPage } from './fixtures/page.mjs';

const REMETTRE = 'Remettre les fichiers comme avant cette réponse',
  RETABLIR = 'Rétablir les fichiers de cette réponse';
const laisses = (raison, nombre) => Array.from({ length: nombre }, (_, rang) => ({ nom: nombre === 1 ? 'notes.txt' : `f${rang}.txt`, chemin: `C:\\x\\f${rang}.txt`, raison }));
const prevision = (plus = {}) => ({ sens: 'remettre', reviennent: 0, deplaces: 0, retires: [], laisses: [], commande: false, ...plus });
const textes = prevu => questionDite(prevu).lignes.map(ligne => ligne.texte);

test('chaque raison de ne pas bouger : le nom d’un fichier seul, sinon leur nombre, accordé', () => {
  for (const [raison, un, plusieurs] of [
    ['change', 'a changé depuis : il ne bouge pas.', 'ont changé depuis : ils ne bougent pas.'],
    ['reponse-suivante', 'ne bouge pas : changé par une réponse suivante, à remettre d’abord.', 'ne bougent pas : changés par une réponse suivante, à remettre d’abord.'],
    ['absent', 'n’est plus là.', 'ne sont plus là.'],
    ['place-prise', 'ne bouge pas : un autre fichier est à sa place.', 'ne bougent pas : un autre fichier est à leur place.'],
    ['trop-gros', 'ne bouge pas : plus de 10 Mo, pas gardé.', 'ne bougent pas : plus de 10 Mo, pas gardés.'],
    ['trop-ancien', 'ne bouge pas : trop ancien, plus gardé.', 'ne bougent pas : trop anciens, plus gardés.'],
    ['pas-garde', 'n’a pas pu être gardé : il ne bouge pas.', 'n’ont pas pu être gardés : ils ne bougent pas.'],
    ['interrompu', 'ne bouge pas : Moodix a été coupé pendant ce changement.', 'ne bougent pas : Moodix a été coupé pendant ces changements.'],
    ['disque-absent', 'ne bouge pas : son disque n’est pas branché.', 'ne bougent pas : leur disque n’est pas branché.'],
    ['refuse', 'ne bouge pas : refusé par le système.', 'ne bougent pas : refusés par le système.'],
    // Une raison que cette page ne connaît pas encore.
    ['neuve', 'ne peut pas bouger.', 'ne peuvent pas bouger.'],
  ]) {
    assert.deepEqual(laissesDits(laisses(raison, 1)), [{ texte: `notes.txt ${un}`, bulle: 'C:\\x\\f0.txt' }]);
    assert.deepEqual(laissesDits(laisses(raison, 2)), [{ texte: `2 fichiers ${plusieurs}`, bulle: 'f0.txt\nf1.txt' }]);
    assert.equal(laissesDits(laisses(raison, 214))[0].texte, `214 fichiers ${plusieurs}`);
  }
  assert.deepEqual(laissesDits([]), []);
  // Une ligne par raison ; une longue liste de noms est comptée.
  assert.deepEqual(laissesDits([...laisses('change', 2), ...laisses('absent', 1)]).map(ligne => ligne.texte), ['2 fichiers ont changé depuis : ils ne bougent pas.', 'notes.txt n’est plus là.']);
  assert.equal(laissesDits(laisses('change', 214))[0].bulle.split('\n').at(-1), 'et 202 autres');
  assert.equal(laissesDits(laisses('change', 13))[0].bulle.split('\n').length, 13);
});

test('la question : ce qui revient, ce qui est retiré, ce qui ne bouge pas, au singulier et au pluriel', () => {
  const revient = (reviennent, deplaces, sens = 'remettre') => textes(prevision({ sens, reviennent, deplaces, laisses: laisses('change', 1) })).slice(0, -1);
  assert.deepEqual([0, 1, 2, 214].map(nombre => revient(nombre, nombre)), [[], ['1 fichier revient à sa place.'], ['2 fichiers reviennent à leur place.'], ['214 fichiers reviennent à leur place.']]);
  assert.deepEqual([1, 2, 214].map(nombre => revient(nombre, 0)[0]), ['1 fichier redevient comme avant.', '2 fichiers redeviennent comme avant.', '214 fichiers redeviennent comme avant.']);
  // Un seul n'a pas seulement changé de place : la phrase vaut pour tous.
  assert.deepEqual(revient(5, 4), ['5 fichiers redeviennent comme avant.']);
  assert.deepEqual([1, 212].map(nombre => revient(nombre, nombre, 'retablir')[0]), ['1 fichier redevient comme après cette réponse.', '212 fichiers redeviennent comme après cette réponse.']);

  const dessin = questionDite(prevision({ reviennent: 212, deplaces: 212, retires: ['sommaire.csv'], laisses: laisses('change', 2) }));
  assert.deepEqual([dessin.titre, dessin.oui, dessin.empeche], [REMETTRE + ' ?', 'Remettre', '']);
  assert.deepEqual(dessin.lignes.map(({ icone, texte }) => [icone, texte]), [
    ['annule', '212 fichiers reviennent à leur place.'],
    ['moins', 'sommaire.csv, créé par Moodix, est retiré.'],
    ['x', '2 fichiers ont changé depuis : ils ne bougent pas.'],
  ]);
  assert.deepEqual(questionDite(prevision({ retires: ['a', 'b', 'c', 'd'] })).lignes, [{ icone: 'moins', texte: '4 fichiers créés par Moodix sont retirés.', bulle: 'a\nb\nc\nd' }]);
  assert.equal(textes(prevision({ reviennent: 1, commande: true })).at(-1), 'Ce que ses commandes ont changé d’autre ne revient pas.');

  const retablir = questionDite(prevision({ sens: 'retablir', reviennent: 212 }));
  assert.deepEqual([retablir.titre, retablir.oui, retablir.lignes[0].icone], [RETABLIR + ' ?', 'Rétablir', 'retabl']);
  // Rien ne peut revenir : la raison grise le bouton.
  assert.equal(questionDite(prevision({ laisses: laisses('change', 1) })).empeche, 'notes.txt a changé depuis : il ne bouge pas.');
  // Un nom de fichier ne retourne pas la phrase.
  assert.equal(textes(prevision({ retires: ['a\u202eb'] }))[0], 'a‹U+202E›b, créé par Moodix, est retiré.');
});

test('un mot de plus seulement si le résultat n’est pas celui annoncé', () => {
  const prevu = prevision({ reviennent: 3, deplaces: 3, laisses: laisses('change', 1) });
  assert.equal(ecartDit(prevu, { revenus: 3, laisses: laisses('change', 1) }), '');
  assert.equal(ecartDit(prevu, { revenus: 2, laisses: [...laisses('change', 1), { nom: 'b.txt', chemin: 'C:\\b.txt', raison: 'absent' }] }), '2 fichiers reviennent à leur place. b.txt n’est plus là.');
  assert.equal(ecartDit(prevision({ reviennent: 1, retires: ['s.csv'] }), { revenus: 2, laisses: [] }), '');
  assert.equal(ecartDit(prevision({ reviennent: 1, retires: ['s.csv'] }), { revenus: 0, laisses: laisses('refuse', 2) }), '2 fichiers ne bougent pas : refusés par le système.');
});

const fichier = (plus = {}) => ({ quoi: 'modifie', nom: 'notes.txt', chemin: 'C:\\x\\notes.txt', etat: 'fait', raison: null, ...plus });
test('l’icône d’une réponse : absente, Remettre, Rétablir, ou grisée avec sa raison', () => {
  assert.equal(iconeDite({ fichiers: [], commande: true }), null);
  assert.deepEqual(iconeDite({ fichiers: [fichier()], aRemettre: 1, aRetablir: 0 }), { sens: 'remettre', icone: 'annule', nom: REMETTRE, empeche: '' });
  assert.deepEqual(iconeDite({ fichiers: [fichier()], aRemettre: 0, aRetablir: 1 }), { sens: 'retablir', icone: 'retabl', nom: RETABLIR, empeche: '' });
  assert.equal(iconeDite({ fichiers: [fichier()], aRemettre: 1, aRetablir: 2 }).sens, 'remettre');
  assert.equal(iconeDite({ fichiers: [fichier()], aRemettre: 1, aRetablir: 2 }, true).sens, 'retablir');
  const grise = iconeDite({ fichiers: [fichier({ raison: 'trop-gros' }), fichier({ nom: 'b', raison: 'trop-gros' })], aRemettre: 0, aRetablir: 0 });
  assert.deepEqual([grise.sens, grise.empeche], ['remettre', '2 fichiers ne bougent pas : plus de 10 Mo, pas gardés.']);
});

const NOTE = { role: 'user', internal: true, content: 'Note from Moodix, not written by the user: the user undid the file changes of an earlier answer of yours.' };
test('la note du serveur se reconnaît ; un message de l’utilisateur qui la recopie n’en est pas une', () => {
  assert.equal(estUneNote(NOTE), true);
  for (const autre of [{ ...NOTE, internal: undefined }, { ...NOTE, role: 'assistant' }, { ...NOTE, content: 'Studio · Image : un phare' }, { ...NOTE, content: [] }, null]) assert.equal(estUneNote(autre), false);
});

const appelle = (id, nom) => ({ role: 'assistant', content: '', tool_calls: [{ id, function: { name: nom, arguments: '{}' } }] });
const reponse = (plus = {}) => ({ id: 'r1', appels: ['call_1'], commande: false, aRemettre: 1, aRetablir: 0, fichiers: [fichier()], ...plus });

/** Le fil d'une conversation, deux réponses, et un serveur : `routes` dit ce que chaque adresse rend (une erreur se lève). */
function chat(t, { routes = {}, messages = [{ role: 'user', content: 'Range.' }, appelle('call_1', 'move'), { role: 'assistant', content: 'C’est rangé.' }] } = {}) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  t.after(() => t.mock.timers.reset());
  const page = poserPage(t),
    [zone, fil, racine, ou] = Array.from({ length: 4 }, () => document.createElement('div'));
  page.corps.append(zone, ou);
  zone.append(fil, racine);
  const etat = { conversation: 'c1', messages, routes: { 'changements/c1': { reponses: [reponse()] }, ...routes } },
    demandees = [],
    notes = [],
    avis = [],
    demandes = demandesDuChat({ racine, zone, ou, montree: talkId => talkId === etat.conversation, repondre: async () => {} });
  const remises = remisesDuChat({
    api: async (route, corps) => {
      demandees.push(corps ? `POST ${route}` : route);
      const rend = etat.routes[route];
      if (rend instanceof Error || rend === undefined) throw rend ?? new Error('Route inconnue : ' + route);
      return { json: async () => (rend.then ? rend : structuredClone(rend)) };
    },
    fil,
    conversation: () => etat.conversation,
    messages: () => etat.messages,
    demandes,
    noter: (id, ecrit) => notes.push([id, ecrit]),
    notice: mots => avis.push(mots),
  });
  /** Une réponse dans le fil, et la rangée de ses gestes. */
  const article = (...appels) => {
    const un = document.createElement('article'),
      rangee = document.createElement('div'),
      copie = document.createElement('button');
    un.className = 'message assistant';
    rangee.className = 'message-actions';
    copie.setAttribute('aria-label', 'Copier la réponse');
    rangee.append(copie);
    un.append(rangee);
    fil.append(un);
    remises.suit(un, { appels: () => new Set(appels) });
    return un;
  };
  return {
    etat, remises, demandees, notes, avis, racine, fil, article,
    icone: un => un.querySelector('.bouton-icone'),
    noms: un => un.querySelectorAll('button').map(bouton => bouton.getAttribute('aria-label')),
    dit: () => racine.querySelectorAll('p').map(ligne => ligne.textContent),
    async suivre(libre = true) {
      remises.suivre({ libre });
      await souffle();
    },
  };
}
const souffle = async () => {
  for (let tour = 0; tour < 10; tour++) await new Promise(setImmediate);
};

test('l’icône vient sous la réponse qui a changé des fichiers, après les autres gestes, qui ne bougent pas', async t => {
  const { article, icone, noms, suivre, demandees, etat, remises } = chat(t),
    sans = article('call_0'),
    avec = article('call_1'),
    copie = avec.querySelector('button');
  await suivre();
  assert.deepEqual(demandees, ['changements/c1']);
  assert.deepEqual([noms(sans), noms(avec)], [['Copier la réponse'], ['Copier la réponse', REMETTRE]]);
  assert.equal(avec.querySelector('button'), copie);
  assert.equal(icone(avec).querySelector('use').getAttribute('href'), '#k-annule');
  // Redessinés, les gestes la retrouvent sans rien redemander.
  await suivre();
  assert.equal(demandees.length, 1);
  // Une réponse commence : elle part ; finie, avec un appel de plus, tout est relu.
  await suivre(false);
  assert.deepEqual(noms(avec), ['Copier la réponse']);
  etat.messages = [...etat.messages, appelle('call_2', 'write')];
  etat.routes['changements/c1'] = { reponses: [reponse({ aRemettre: 0, aRetablir: 1 })] };
  await suivre();
  assert.equal(demandees.length, 2);
  assert.deepEqual([noms(avec).at(-1), icone(avec).querySelector('use').getAttribute('href')], [RETABLIR, '#k-retabl']);
  // Relue après une remise faite ailleurs : elle n'a plus de fichier à elle, l'icône disparaît.
  etat.routes['changements/c1'] = { reponses: [reponse({ fichiers: [], commande: true })] };
  await remises.relire('c1');
  assert.deepEqual(noms(avec), ['Copier la réponse']);
});

test('sans appel d’outil d’agent, rien n’est demandé au serveur ; la conversation rouverte est relue', async t => {
  const page = chat(t, { messages: [{ role: 'user', content: 'Un phare.' }, appelle('c', 'create_image')] });
  page.article('c');
  await page.suivre();
  assert.deepEqual(page.demandees, []);
  page.etat.messages = [appelle('call_1', 'shell')];
  await page.suivre();
  Object.assign(page.etat, { conversation: 'c2', messages: [] });
  page.remises.regarder();
  Object.assign(page.etat, { conversation: 'c1', messages: [appelle('call_1', 'shell')] });
  await page.suivre();
  assert.deepEqual(page.demandees, ['changements/c1', 'changements/c1']);
});

test('coupée par un message livré en route, la réponse a son icône sous son dernier morceau', async t => {
  const page = chat(t, { routes: { 'changements/c1': { reponses: [reponse({ appels: ['call_1', 'call_2'] })] } } }),
    debut = page.article('call_1'),
    fin = page.article('call_2');
  await page.suivre();
  assert.deepEqual([page.noms(debut).length, page.noms(fin).at(-1)], [1, REMETTRE]);
});

test('un serveur qui ne sait pas répondre : aucune icône, aucun avis', async t => {
  const muet = chat(t, { routes: { 'changements/c1': new Error('404') } }),
    seul = muet.article('call_1');
  await muet.suivre();
  assert.deepEqual([muet.noms(seul), muet.avis], [['Copier la réponse'], []]);
});

test('grisée, sa bulle dit la raison et un clic ne demande rien', async t => {
  const page = chat(t, { routes: { 'changements/c1': { reponses: [reponse({ aRemettre: 0, fichiers: [fichier({ raison: 'trop-ancien' })] })] } } }),
    avec = page.article('call_1');
  await page.suivre();
  const bouton = page.icone(avec);
  assert.deepEqual([bouton.getAttribute('aria-disabled'), bouton.dataset.tip], ['true', 'notes.txt ne bouge pas : trop ancien, plus gardé.']);
  bouton.click();
  await souffle();
  assert.equal(page.demandees.length, 1);
});

const PREVU = 'changements/c1/r1?sens=remettre';
test('Remettre : la question, puis « Fichiers remis » un instant, puis « Rétablir »', async t => {
  const page = chat(t, { routes: {
      [PREVU]: { reviennent: 212, deplaces: 212, retires: ['sommaire.csv'], laisses: laisses('change', 2), commande: false },
      // Deux restent « à remettre » pour le serveur, qui ne regarde pas le disque : c'est pourtant « Rétablir » qui sert.
      'changements/c1/r1/remettre': { revenus: 213, laisses: laisses('change', 2), reponses: [reponse({ aRemettre: 2, aRetablir: 213 })], message: NOTE, revision: 7 },
    } }),
    avec = page.article('call_1');
  await page.suivre();
  page.icone(avec).click();
  await souffle();
  assert.equal(page.racine.querySelector('.demande').getAttribute('aria-label'), REMETTRE + ' ?');
  assert.deepEqual(page.dit(), ['212 fichiers reviennent à leur place.', 'sommaire.csv, créé par Moodix, est retiré.', '2 fichiers ont changé depuis : ils ne bougent pas.']);
  assert.equal(document.activeElement, page.racine.querySelector('.demande'), 'le clavier va à la question, sur aucune réponse');
  leBouton(page.racine, 'Remettre').click();
  leBouton(page.racine, 'Remettre').onclick();
  await souffle();
  assert.deepEqual(page.demandees.filter(route => route.startsWith('POST')), ['POST changements/c1/r1/remettre']);
  assert.deepEqual(page.notes, [['c1', { revision: 7, ajoutes: [NOTE] }]]);
  assert.equal(page.racine.hidden, true);
  assert.deepEqual([page.icone(avec).dataset.tip, page.icone(avec).querySelector('use').getAttribute('href')], ['Fichiers remis', '#k-coche']);
  // Les gestes redessinés pendant ce temps le disent toujours.
  await page.suivre();
  assert.equal(page.icone(avec).dataset.tip, 'Fichiers remis');
  t.mock.timers.tick(1600);
  assert.deepEqual([page.icone(avec).dataset.tip, page.icone(avec).querySelector('use').getAttribute('href')], [RETABLIR, '#k-retabl']);
  assert.deepEqual(page.avis, []);
});

test('rouverte après une remise en partie : le disque dit que seul « Rétablir » sert encore', async t => {
  const page = chat(t, { routes: { 'changements/c1': { reponses: [reponse({ aRemettre: 2, aRetablir: 213 })] }, [PREVU]: { reviennent: 0, deplaces: 0, retires: [], laisses: laisses('change', 2) } } }),
    avec = page.article('call_1');
  await page.suivre();
  assert.equal(page.noms(avec).at(-1), RETABLIR);
  page.etat.routes[PREVU] = { reviennent: 2, deplaces: 0, retires: [], laisses: [] };
  await page.remises.relire('c1');
  assert.equal(page.noms(avec).at(-1), REMETTRE);
});

test('« Laisser » ne fait rien ; rien ne peut revenir, « Remettre » est grisé avec la raison', async t => {
  const page = chat(t, { routes: { [PREVU]: { reviennent: 0, deplaces: 0, retires: [], laisses: laisses('absent', 1) } } }),
    avec = page.article('call_1');
  await page.suivre();
  page.icone(avec).click();
  await souffle();
  const oui = leBouton(page.racine, 'Remettre');
  assert.deepEqual([oui.getAttribute('aria-disabled'), oui.dataset.tip], ['true', 'notes.txt n’est plus là.']);
  oui.click();
  leBouton(page.racine, 'Laisser').click();
  await souffle();
  assert.equal(page.racine.hidden, true);
  assert.equal(page.demandees.some(route => route.startsWith('POST')), false);
});

test('la question part quand une réponse commence, quand la conversation change, quand sa réponse n’est plus là', async t => {
  const page = chat(t, { routes: { [PREVU]: prevision({ reviennent: 1 }) } }),
    avec = page.article('call_1'),
    poser = async () => {
      page.icone(avec).click();
      await souffle();
      assert.equal(page.racine.hidden, false);
    };
  await page.suivre();
  await poser();
  await page.suivre(false);
  assert.equal(page.racine.hidden, true);
  await page.suivre();
  await poser();
  page.etat.conversation = 'c2';
  page.remises.regarder();
  page.etat.conversation = 'c1';
  await page.suivre();
  assert.equal(page.racine.hidden, true, 'revenue, elle ne l’attend pas');
  await poser();
  // Une remise faite dans une autre fenêtre : ce qu'elle annonçait n'est plus sûr.
  await page.remises.relire('c1');
  assert.equal(page.racine.hidden, true);
  // Une réponse conduite d'une autre fenêtre, là seulement où est la question.
  await poser();
  page.remises.repond('c2');
  assert.equal(page.racine.hidden, false);
  page.remises.repond('c1');
  assert.equal(page.racine.hidden, true);
  await poser();
  avec.remove();
  await page.suivre();
  assert.equal(page.racine.hidden, true);
  // La prévision arrive après le départ : aucune question.
  let rendre;
  page.fil.append(avec);
  await page.suivre();
  page.etat.routes[PREVU] = new Promise(dire => (rendre = dire));
  page.icone(avec).click();
  await souffle();
  await page.suivre(false);
  rendre(prevision({ reviennent: 1 }));
  await souffle();
  assert.equal(page.racine.hidden, true);
});

test('une erreur du serveur est dite, et la question se laisse presser de nouveau', async t => {
  const page = chat(t, { routes: { [PREVU]: prevision({ reviennent: 1 }), 'changements/c1/r1/remettre': new Error('Moodix répond encore.') } }),
    avec = page.article('call_1');
  await page.suivre();
  page.icone(avec).click();
  await souffle();
  leBouton(page.racine, 'Remettre').click();
  await souffle();
  assert.deepEqual(page.avis, ['Moodix répond encore.']);
  assert.equal(page.racine.hidden, false);
  page.etat.routes['changements/c1/r1/remettre'] = { revenus: 1, laisses: [], reponses: [reponse({ aRemettre: 0, aRetablir: 1 })], message: NOTE, revision: null };
  leBouton(page.racine, 'Remettre').click();
  await souffle();
  assert.equal(page.racine.hidden, true);
  assert.equal(page.notes.length, 1);
  // La prévision refusée : dite aussi, sans question.
  t.mock.timers.tick(1600);
  page.icone(avec).click();
  await souffle();
  assert.equal(page.avis.length, 2);
  assert.equal(page.racine.hidden, true);
});
