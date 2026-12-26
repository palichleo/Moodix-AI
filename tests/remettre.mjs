/** Remettre les fichiers comme avant une réponse d'Axolithe, et les rétablir (public/chat/remettre.mjs, demandes/remise.mjs). */
import assert from 'node:assert/strict';
import test from 'node:test';
import { demandesDuChat } from '../public/chat/demandes/demandes.mjs';
import { dossierDe, listeDesFichiers } from '../public/chat/demandes/fichiers.mjs';
import { blocDeRemise, blocDuDepart, ecartDit, groupesDe, iconeDite, laissesDits, remisDits, suiteDite } from '../public/chat/demandes/remise.mjs';
import { estUneNote, remisesDuChat } from '../public/chat/remettre.mjs';
import { poserPage } from './fixtures/page.mjs';

const REMETTRE = 'Remettre les fichiers comme avant cette réponse',
  RETABLIR = 'Rétablir les fichiers de cette réponse';
const laisses = (raison, nombre) => Array.from({ length: nombre }, (_, rang) => ({ nom: nombre === 1 ? 'notes.txt' : `f${rang}.txt`, chemin: `C:\\x\\f${rang}.txt`, raison }));
const prevision = (plus = {}) => ({ sens: 'remettre', reviennent: 0, deplaces: 0, retires: [], laisses: [], commande: false, ...plus });
/** Une question, comme elle se lit : sa phrase, puis ses réponses, « le mot · ce qu'il entraîne ». */
const lue = zone => [zone.querySelector('.interroge-phrase').textContent, ...zone.querySelectorAll('.interroge-dit').map(une => une.children.map(part => part.textContent).join(' · '))];
/** Ce que montre « 213 fichiers », une ligne par groupe et par fichier. */
const listee = zone => zone.querySelectorAll('.interroge-groupe').flatMap(groupe => [groupe.querySelector('p').textContent, ...groupe.querySelectorAll('li').map(rang => '  ' + rang.querySelectorAll('.coupe').map(un => un.textContent).join(' › '))]);
const posee = (t, prevu, fichiers = []) => (poserPage(t), blocDeRemise(prevu, fichiers, { remettre() {}, laisser() {} }).element);

test('chaque raison de ne pas bouger : le nom d’un fichier seul, sinon leur nombre, accordé', () => {
  for (const [raison, un, plusieurs] of [
    ['change', 'a changé depuis : il ne bouge pas.', 'ont changé depuis : ils ne bougent pas.'],
    ['reponse-suivante', 'ne bouge pas : changé par une réponse suivante, à remettre d’abord.', 'ne bougent pas : changés par une réponse suivante, à remettre d’abord.'],
    ['absent', 'n’est plus là.', 'ne sont plus là.'],
    ['place-prise', 'ne bouge pas : un autre fichier est à sa place.', 'ne bougent pas : un autre fichier est à leur place.'],
    ['trop-gros', 'ne bouge pas : plus de 10 Mo, pas gardé.', 'ne bougent pas : plus de 10 Mo, pas gardés.'],
    ['trop-ancien', 'ne bouge pas : trop ancien, plus gardé.', 'ne bougent pas : trop anciens, plus gardés.'],
    ['pas-garde', 'n’a pas pu être gardé : il ne bouge pas.', 'n’ont pas pu être gardés : ils ne bougent pas.'],
    ['interrompu', 'ne bouge pas : Axolithe a été coupé pendant ce changement.', 'ne bougent pas : Axolithe a été coupé pendant ces changements.'],
    ['disque-absent', 'ne bouge pas : son disque n’est pas branché.', 'ne bougent pas : leur disque n’est pas branché.'],
    ['refuse', 'ne bouge pas : refusé par le système.', 'ne bougent pas : refusés par le système.'],
    // Une raison que cette page ne connaît pas encore.
    ['neuve', 'ne peut pas bouger.', 'ne peuvent pas bouger.'],
  ]) {
    assert.equal(laissesDits(laisses(raison, 1)), `notes.txt ${un}`);
    for (const nombre of [2, 214]) assert.equal(laissesDits(laisses(raison, nombre)), `${nombre} fichiers ${plusieurs}`);
    // Dans la liste, la raison est au-dessus des siens, tous nommés.
    for (const [nombre, dit] of [[1, un], [2, plusieurs], [214, plusieurs]]) {
      const [groupe, ...autres] = groupesDe(prevision({ laisses: laisses(raison, nombre) }), []);
      assert.deepEqual([groupe.titre, groupe.rangs.length, groupe.rangs[0], autres.length], [`${nombre} fichier${nombre > 1 ? 's' : ''} ${dit.slice(0, -1)}`, nombre, { ici: 'C:\\x\\f0.txt' }, 0]);
    }
  }
  assert.equal(laissesDits([]), '');
  // Une phrase par raison.
  assert.equal(laissesDits([...laisses('change', 2), ...laisses('absent', 1)]), '2 fichiers ont changé depuis : ils ne bougent pas. notes.txt n’est plus là.');
});

test('la question : combien de fichiers, et ce que la réponse entraîne, au singulier et au pluriel', t => {
  const COMMENT = 'Vos fichiers redeviennent comme avant';
  assert.deepEqual(lue(posee(t, prevision({ reviennent: 210, deplaces: 210, retires: ['sommaire.csv'], laisses: laisses('change', 2) }))), ['Remettre les 213 fichiers comme avant cette réponse ?', `Remettre · ${COMMENT}, sauf 2`, 'Ne rien changer']);
  assert.deepEqual(lue(posee(t, prevision({ reviennent: 2 }))).slice(0, 2), ['Remettre les 2 fichiers comme avant cette réponse ?', `Remettre · ${COMMENT}`], 'tout revient : rien à excepter');
  assert.deepEqual(lue(posee(t, prevision({ reviennent: 1 }))).slice(0, 2), ['Remettre le fichier comme avant cette réponse ?', 'Remettre · Votre fichier redevient comme avant']);
  assert.deepEqual(lue(posee(t, prevision({ sens: 'retablir', reviennent: 211, laisses: laisses('absent', 2) }))).slice(0, 2), ['Rétablir les 213 fichiers de cette réponse ?', 'Rétablir · Vos fichiers redeviennent comme après cette réponse, sauf 2']);
  assert.deepEqual(lue(posee(t, prevision({ sens: 'retablir', reviennent: 1 }))).slice(0, 2), ['Rétablir le fichier de cette réponse ?', 'Rétablir · Votre fichier redevient comme après cette réponse']);
  // Rien d'autre que des fichiers créés : les remettre comme avant, c'est les supprimer, et cela se lit sans rien ouvrir.
  assert.equal(suiteDite(prevision({ retires: ['a'] })), 'Il sera supprimé : Axolithe l’a créé');
  assert.equal(suiteDite(prevision({ retires: ['a', 'b'] })), 'Ils seront supprimés : Axolithe les a créés');
  assert.equal(suiteDite(prevision({ retires: ['a', 'b'], laisses: laisses('change', 1) })), 'Ils seront supprimés, sauf 1 : Axolithe les a créés');
  // Rien ne peut revenir : la réponse est grisée, la raison à côté ; un nom de fichier ne retourne pas la phrase.
  const rien = posee(t, prevision({ laisses: [{ nom: 'a\u202eb', chemin: 'C:\\x\\a\u202eb', raison: 'change' }] }));
  assert.deepEqual([lue(rien)[1], rien.querySelector('.interroge-reponse').getAttribute('aria-disabled')], ['Remettre · a‹U+202E›b a changé depuis : il ne bouge pas', 'true']);
});

test('« 213 fichiers » : ce qui ne reviendra pas et pourquoi, ce qui sera supprimé, puis ce qui revient, « maintenant › avant »', t => {
  const la = 'C:\\Factures\\',
    un = (ici, plus = {}) => fichier({ chemin: la + ici, nom: ici.split('\\').at(-1), ...plus }),
    range = (ici, de, plus = {}) => un(ici, { quoi: 'deplace', de: la + de, ...plus }),
    change = { chemin: la + '2026\\c.pdf', nom: 'c.pdf', raison: 'change' },
    fichiers = [range('2026\\a.pdf', 'scan1.pdf'), range('2026\\b.pdf', 'scan2.pdf'), un('2026\\c.pdf'), un('sommaire.csv', { quoi: 'cree' }), un('notes.txt'), un('déjà remis.txt', { etat: 'remis' })],
    prevu = prevision({ reviennent: 3, deplaces: 2, retires: ['sommaire.csv'], laisses: [change], commande: true }),
    question = posee(t, prevu, fichiers);
  assert.equal(question.querySelector('.interroge-liste'), null, 'fermée au départ');
  question.querySelector('.interroge-lien').click();
  assert.deepEqual(listee(question), [
    '1 fichier a changé depuis : il ne bouge pas', '  2026\\c.pdf',
    'Ce que ses commandes ont changé d’autre ne revient pas',
    '1 sera supprimé : créé par Axolithe', '  sommaire.csv',
    '2 reviennent à leur place', '  2026\\a.pdf › scan1.pdf', '  2026\\b.pdf › scan2.pdf',
    '1 redevient comme avant', '  notes.txt',
  ]);
  // Chacun dit son chemin entier dans sa bulle.
  assert.deepEqual(question.querySelectorAll('li').slice(1, 3).map(rang => rang.dataset.tip), [la + 'sommaire.csv', `${la}2026\\a.pdf\n${la}scan1.pdf`]);
  const titres = plus => groupesDe(prevision(), Array.from({ length: 2 }, () => un('x', plus))).map(groupe => groupe.titre);
  assert.deepEqual([titres({ quoi: 'cree' }), titres({}), groupesDe(prevision(), [range('a', 'b')])[0].titre], [['2 seront supprimés : créés par Axolithe'], ['2 redeviennent comme avant'], '1 revient à sa place']);
  // Rétablir : dans l'autre sens, ceux qui ont été remis ; rien n'est supprimé, et ses commandes n'y sont pour rien.
  const retabli = prevision({ sens: 'retablir', reviennent: 2, commande: true });
  assert.deepEqual(groupesDe(retabli, [range('2026\\a.pdf', 'scan1.pdf', { etat: 'remis' }), un('sommaire.csv', { quoi: 'cree', etat: 'en-partie' }), un('notes.txt')]), [
    { titre: '2 redeviennent comme après cette réponse', rangs: [{ ici: la + 'scan1.pdf', apres: la + '2026\\a.pdf' }, { ici: la + 'sommaire.csv' }] },
  ]);
});

test('un fichier est dit depuis le dossier qui les contient tous ; une racine seule reste écrite', t => {
  poserPage(t);
  const dossiers = [
    [['C:\\a\\b\\c.txt', 'C:\\a\\b\\d\\e.txt'], 'C:\\a\\b\\'],
    [['C:\\a\\b\\c.txt'], 'C:\\a\\b\\'],
    [['C:\\a\\bc\\x', 'C:\\a\\bd\\x'], 'C:\\a\\'],
    [['C:\\a.txt', 'C:\\b\\c.txt'], ''],
    [['C:\\a\\x', 'D:\\a\\x'], ''],
    [['/home/moi/a.txt', '/home/moi/b/c.txt'], '/home/moi/'],
    [['/a', '/b/c'], ''],
    [['\\\\serveur\\commun\\a.txt', '\\\\serveur\\commun\\b.txt'], '\\\\serveur\\commun\\'],
    [[], ''],
  ];
  for (const [chemins, dossier] of dossiers) assert.equal(dossierDe(chemins), dossier, chemins.join(' '));
  const liste = listeDesFichiers([{ titre: 'Un', rangs: [{ ici: 'C:\\x\\a\u202eb.txt' }] }]);
  assert.deepEqual([liste.querySelector('.coupe').textContent, liste.querySelector('li').dataset.tip], ['a‹U+202E›b.txt', 'C:\\x\\a‹U+202E›b.txt']);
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

const NOTE = { role: 'user', internal: true, content: 'Note from Axolithe, not written by the user: the user undid the file changes of an earlier answer of yours.' };
test('la note du serveur se reconnaît ; un message de l’utilisateur qui la recopie n’en est pas une', () => {
  assert.equal(estUneNote(NOTE), true);
  for (const autre of [{ ...NOTE, internal: undefined }, { ...NOTE, role: 'assistant' }, { ...NOTE, content: 'Studio · Image : un phare' }, { ...NOTE, content: [] }, null]) assert.equal(estUneNote(autre), false);
});

const appelle = (id, nom) => ({ role: 'assistant', content: '', tool_calls: [{ id, function: { name: nom, arguments: '{}' } }] });
const reponse = (plus = {}) => ({ id: 'r1', appels: ['call_1'], commande: false, aRemettre: 1, aRetablir: 0, fichiers: [fichier()], ...plus });

/** Le fil d'une conversation, deux réponses, et un serveur : `routes` dit ce que chaque adresse rend (une erreur se lève). */
function chat(t, { routes = {}, messages = [{ role: 'user', content: 'Range.' }, appelle('call_1', 'move'), { role: 'assistant', content: 'C’est rangé.' }] } = {}) {
  t.mock.timers.reset();
  t.mock.timers.enable({ apis: ['setTimeout'] });
  t.after(() => t.mock.timers.reset());
  const page = poserPage(t),
    [zone, fil, racine, ou, cadre] = Array.from({ length: 5 }, () => document.createElement('div')),
    texte = document.createElement('textarea');
  page.corps.append(zone, ou);
  zone.append(fil, racine);
  ou.append(cadre);
  cadre.append(texte);
  const etat = { conversation: 'c1', messages, routes: { 'changements/c1': { reponses: [reponse()] }, ...routes } },
    demandees = [],
    notes = [],
    avis = [],
    demandes = demandesDuChat({
      racine, zone, ou, saisie: { cadre, texte }, montree: talkId => talkId === etat.conversation, repondre: async () => {},
      quandChange: (bloc, tenait) => tenait && (bloc?.element ?? texte).focus(),
    });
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
  /** Le fil dessiné de nouveau depuis ses messages, comme la page : sous votre dernier message son crayon, sous la dernière réponse de quoi la refaire. */
  const tracer = async () => {
    fil.replaceChildren();
    let siens = null;
    for (const { role, internal, tool_calls: appels = [] } of etat.messages) {
      if (role === 'user') siens = null;
      if (internal || (role !== 'user' && siens)) {
        for (const { id } of appels) siens?.add(id);
        continue;
      }
      const un = article(),
        geste = role === 'user' ? 'ecrit' : 'refaire';
      un.className = 'message ' + role;
      fil.querySelector(`[data-geste="${geste}"]`)?.removeAttribute('data-geste');
      un.querySelector('button').dataset.geste = geste;
      if (role === 'user') continue;
      const eux = (siens = new Set(appels.map(({ id }) => id)));
      remises.suit(un, { appels: () => eux });
    }
    remises.suivre({ libre: true });
    await souffle();
  };
  return {
    etat, remises, demandees, notes, avis, racine, texte, fil, article, tracer,
    /** Ce qu'on lit dans le fil : `vous`, `Axolithe`, et les lignes grises ; `(pâle)`, `(allumé)`. */
    dit: () => fil.children.map(un => (un.matches('.message') ? (un.matches('.user') ? 'vous' : 'Axolithe') + (un.hasAttribute('data-partirait') ? ' (pâle)' : '') + (un.querySelector('[aria-pressed]') ? ' (allumé)' : '') : un.textContent)).join(' | '),
    icone: un => un.querySelector('.bouton-icone'),
    noms: un => un.querySelectorAll('button').map(bouton => bouton.getAttribute('aria-label')),
    /** La question, à la place de la saisie, et la réponse dont c'est le mot. */
    question: () => cadre.querySelector('.interroge'),
    reponse: mot => cadre.querySelectorAll('.interroge-reponse').find(une => une.querySelector('.interroge-mot').textContent === mot),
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
test('Remettre : la question à la place de la saisie, puis « Fichiers remis » un instant, puis « Rétablir »', async t => {
  const page = chat(t, { routes: {
      [PREVU]: { reviennent: 210, deplaces: 210, retires: ['sommaire.csv'], laisses: laisses('change', 2), commande: false },
      // Deux restent « à remettre » pour le serveur, qui ne regarde pas le disque : c'est pourtant « Rétablir » qui sert.
      'changements/c1/r1/remettre': { revenus: 211, laisses: laisses('change', 2), reponses: [reponse({ aRemettre: 2, aRetablir: 211 })], message: NOTE, revision: 7 },
    } }),
    avec = page.article('call_1');
  await page.suivre();
  page.texte.value = 'Mon brouillon';
  page.icone(avec).click();
  await souffle();
  assert.deepEqual(lue(page.question()), ['Remettre les 213 fichiers comme avant cette réponse ?', 'Remettre · Vos fichiers redeviennent comme avant, sauf 2', 'Ne rien changer']);
  assert.equal(page.racine.hidden, true, 'rien au bout du fil');
  assert.equal(document.activeElement, page.question(), 'le clavier va à la question, sur aucune réponse');
  assert.equal(page.icone(avec).getAttribute('aria-pressed'), 'true', 'l’icône pressée reste allumée');
  // Pressée de nouveau : la même question, rien d'autre n'est demandé.
  const posees = page.demandees.length;
  page.icone(avec).click();
  await souffle();
  assert.equal(page.demandees.length, posees);
  page.reponse('Remettre').click();
  page.reponse('Remettre').click();
  await souffle();
  assert.deepEqual(page.demandees.filter(route => route.startsWith('POST')), ['POST changements/c1/r1/remettre']);
  assert.deepEqual(page.notes, [['c1', { revision: 7, ajoutes: [NOTE] }]]);
  assert.deepEqual([page.question(), page.texte.value, document.activeElement === page.texte], [null, 'Mon brouillon', true], 'la saisie revient, telle qu’elle était');
  assert.equal(page.icone(avec).hasAttribute('aria-pressed'), false);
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

test('« Ne rien changer » ne fait rien ; rien ne peut revenir, « Remettre » est grisé avec la raison', async t => {
  const page = chat(t, { routes: { [PREVU]: { reviennent: 0, deplaces: 0, retires: [], laisses: laisses('absent', 1) } } }),
    avec = page.article('call_1');
  await page.suivre();
  page.icone(avec).click();
  await souffle();
  const oui = page.reponse('Remettre');
  assert.deepEqual([oui.getAttribute('aria-disabled'), oui.querySelector('.interroge-suite').textContent], ['true', 'notes.txt n’est plus là']);
  oui.click();
  assert.notEqual(page.question(), null);
  page.reponse('Ne rien changer').click();
  await souffle();
  assert.deepEqual([page.question(), page.icone(avec).hasAttribute('aria-pressed')], [null, false]);
  assert.equal(page.demandees.some(route => route.startsWith('POST')), false);
});

test('deux réponses : la question de l’une remplace celle de l’autre, une seule icône reste allumée', async t => {
  const page = chat(t, { routes: { 'changements/c1': { reponses: [reponse(), reponse({ id: 'r2', appels: ['call_2'] })] }, [PREVU]: prevision({ reviennent: 1 }), 'changements/c1/r2?sens=remettre': prevision({ reviennent: 2 }) } }),
    [une, autre] = ['call_1', 'call_2'].map(appel => page.article(appel)),
    allumees = () => [une, autre].map(article => page.icone(article).hasAttribute('aria-pressed'));
  await page.suivre();
  page.icone(une).click();
  await souffle();
  page.icone(autre).click();
  await souffle();
  assert.deepEqual([lue(page.question())[0], allumees()], ['Remettre les 2 fichiers comme avant cette réponse ?', [false, true]]);
  // Les gestes redessinés pendant la question la montrent toujours.
  await page.suivre();
  assert.deepEqual(allumees(), [false, true]);
});

test('la question part quand une réponse commence, quand la conversation change, quand sa réponse n’est plus là', async t => {
  const page = chat(t, { routes: { [PREVU]: prevision({ reviennent: 1 }) } }),
    avec = page.article('call_1'),
    poser = async () => {
      page.icone(avec).click();
      await souffle();
      assert.notEqual(page.question(), null);
    };
  await page.suivre();
  await poser();
  await page.suivre(false);
  assert.equal(page.question(), null);
  await page.suivre();
  await poser();
  page.etat.conversation = 'c2';
  page.remises.regarder();
  page.etat.conversation = 'c1';
  await page.suivre();
  assert.deepEqual([page.question(), page.icone(avec).hasAttribute('aria-pressed')], [null, false], 'revenue, elle ne l’attend pas');
  await poser();
  // Une remise faite dans une autre fenêtre : ce qu'elle annonçait n'est plus sûr.
  await page.remises.relire('c1');
  assert.equal(page.question(), null);
  // Une réponse conduite d'une autre fenêtre, là seulement où est la question.
  await poser();
  page.remises.repond('c2');
  assert.notEqual(page.question(), null);
  page.remises.repond('c1');
  assert.equal(page.question(), null);
  await poser();
  avec.remove();
  await page.suivre();
  assert.equal(page.question(), null);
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
  assert.equal(page.question(), null);
});

test('une erreur du serveur est dite, et la question se laisse presser de nouveau', async t => {
  const page = chat(t, { routes: { [PREVU]: prevision({ reviennent: 1 }), 'changements/c1/r1/remettre': new Error('Axolithe répond encore.') } }),
    avec = page.article('call_1');
  await page.suivre();
  page.icone(avec).click();
  await souffle();
  page.reponse('Remettre').click();
  await souffle();
  assert.deepEqual(page.avis, ['Axolithe répond encore.']);
  assert.notEqual(page.question(), null);
  page.etat.routes['changements/c1/r1/remettre'] = { revenus: 1, laisses: [], reponses: [reponse({ aRemettre: 0, aRetablir: 1 })], message: NOTE, revision: null };
  page.reponse('Remettre').click();
  await souffle();
  assert.equal(page.question(), null);
  assert.equal(page.notes.length, 1);
  // La prévision refusée : dite aussi, sans question.
  t.mock.timers.tick(1600);
  page.icone(avec).click();
  await souffle();
  assert.equal(page.avis.length, 2);
  assert.equal(page.question(), null);
});

// ---------- une réponse qui va partir, régénérée ou reprise
const ECRITE = { role: 'assistant', content: 'C’est fait.' },
  VOUS = { role: 'user', content: 'Range.' };
/** Une conversation : une question, puis un rangement (`call_1`), le dernier échange. */
const RANGEE = [{ role: 'user', content: 'Où sont-ils ?' }, { role: 'assistant', content: 'Là.' }, VOUS, appelle('call_1', 'move'), { role: 'tool', tool_call_id: 'call_1', content: 'Moved 1.' }, ECRITE];
/** Les messages depuis `depuis` vont partir : `parti()` dit si la réponse le peut (`undefined` : elle attend encore). */
function partir(page, geste, depuis = 2) {
  let oui;
  void page.remises.avantDePartir({ depuis, geste }).then(dit => (oui = Boolean(dit)));
  return () => oui;
}

test('avant de régénérer, de modifier : combien de fichiers, les annuler ou les garder, au singulier et au pluriel', t => {
  poserPage(t);
  const question = (geste, plus) => lue(blocDuDepart(geste, prevision(plus), [], { annuler() {}, garder() {}, renoncer() {} }).element);
  assert.deepEqual(question('refaire', { reviennent: 211, laisses: laisses('change', 2) }), [
    'Avant de régénérer, que faire des 213 fichiers changés par cette réponse ?',
    'Annuler les changements · Vos fichiers redeviennent comme avant, sauf 2',
    'Garder les changements · Vous ne pourrez plus les annuler',
    'Ne pas régénérer',
  ]);
  assert.deepEqual(question('ecrit', { reviennent: 1 }), [
    'Avant de modifier, que faire du fichier changé par cette réponse ?',
    'Annuler les changements · Votre fichier redevient comme avant',
    'Garder les changements · Vous ne pourrez plus les annuler',
    'Ne pas modifier',
  ]);
  // Un fichier créé seulement : l'annuler, c'est le supprimer.
  assert.equal(question('refaire', { retires: ['a'] })[1], 'Annuler les changements · Il sera supprimé : Axolithe l’a créé');
  const etats = (...tous) => tous.map((etat, rang) => fichier({ etat, chemin: String(rang) }));
  assert.deepEqual(
    [etats('remis'), etats('remis', 'remis'), etats('remis', 'fait', 'en-partie')].map(remisDits),
    ['Votre fichier est comme avant.', 'Vos fichiers sont comme avant.', 'Vos fichiers sont comme avant, sauf 2.'],
  );
});

test('la réponse qui partirait pâlit, l’icône pressée reste allumée ; gardés, ses changements ne sont pas touchés ; renoncé, rien ne part', async t => {
  for (const [geste, allume] of [['refaire', 'vous | Axolithe | vous | Axolithe (pâle) (allumé)'], ['ecrit', 'vous | Axolithe | vous (allumé) | Axolithe (pâle)']]) {
    const page = chat(t, { messages: RANGEE, routes: { [PREVU]: prevision({ reviennent: 1 }) } });
    await page.tracer();
    for (const [mot, part] of [['Garder les changements', true], [geste === 'refaire' ? 'Ne pas régénérer' : 'Ne pas modifier', false]]) {
      const parti = partir(page, geste);
      await souffle();
      assert.deepEqual([page.dit(), parti(), document.activeElement === page.question()], [allume, undefined, true]);
      page.reponse(mot).click();
      await souffle();
      assert.deepEqual([parti(), page.question(), page.dit()], [part, null, 'vous | Axolithe | vous | Axolithe'], mot);
    }
    assert.equal(page.demandees.some(route => route.startsWith('POST')), false);
  }
});

test('annulés : les fichiers sont remis et la note gardée d’abord, la réponse part ensuite ; une ligne du fil le dit, rouverte aussi', async t => {
  const deux = [fichier({ chemin: 'a', appels: ['call_1'], etat: 'remis' }), fichier({ chemin: 'b', appels: ['call_1'] })],
    apres = { reponses: [reponse({ aRemettre: 1, aRetablir: 1, fichiers: deux })] },
    page = chat(t, { messages: RANGEE, routes: { [PREVU]: prevision({ reviennent: 1, laisses: laisses('change', 1) }) } });
  await page.tracer();
  let remis;
  page.etat.routes['changements/c1/r1/remettre'] = new Promise(suite => (remis = () => suite({ revenus: 1, laisses: laisses('change', 1), ...apres, message: NOTE, revision: 7 })));
  const parti = partir(page, 'refaire');
  await souffle();
  page.reponse('Annuler les changements').click();
  await souffle();
  assert.deepEqual([parti(), page.notes, page.question().getAttribute('aria-busy')], [undefined, [], 'true'], 'rien ne part avant');
  remis();
  await souffle();
  assert.deepEqual([parti(), page.notes, page.avis, page.question()], [true, [['c1', { revision: 7, ajoutes: [NOTE] }]], [], null]);
  // La page retire la réponse, garde la note, et le message attend dans la saisie : la ligne est au bout du fil.
  page.etat.messages = [...RANGEE.slice(0, 2), NOTE];
  page.etat.routes['changements/c1'] = apres;
  await page.tracer();
  assert.equal(page.dit(), 'vous | Axolithe | Vos fichiers sont comme avant, sauf 1.');
  // Renvoyé, elle est sous lui, avant même que la conversation le garde ; puis au-dessus de la nouvelle réponse.
  const vous = page.article();
  vous.className = 'message user';
  await page.suivre(false);
  assert.equal(page.dit(), 'vous | Axolithe | vous | Vos fichiers sont comme avant, sauf 1.');
  page.etat.messages = [...page.etat.messages, VOUS, { role: 'assistant', content: 'Autrement.' }];
  await page.tracer();
  const fil = 'vous | Axolithe | vous | Vos fichiers sont comme avant, sauf 1. | Axolithe';
  assert.equal(page.dit(), fil);
  // Rouverte : plus aucun appel d'agent dans la conversation ; sa note suffit pour redemander au serveur.
  const rouverte = chat(t, { messages: page.etat.messages, routes: { 'changements/c1': apres } });
  await rouverte.tracer();
  assert.deepEqual([rouverte.demandees[0], rouverte.dit()], ['changements/c1', fil]);
  // Même pendant qu'une réponse s'y écrit : lue une fois.
  const ecrit = chat(t, { messages: page.etat.messages, routes: { 'changements/c1': apres } });
  ecrit.article().className = 'message user';
  for (let fois = 0; fois < 3; fois++) await ecrit.suivre(false);
  assert.deepEqual([ecrit.demandees.filter(route => route === 'changements/c1').length, ecrit.dit()], [1, 'vous | Vos fichiers sont comme avant, sauf 1.']);
});

test('la remise échoue, ou rien ne revient : la réponse ne part pas, la question reste, et c’est dit', async t => {
  const page = chat(t, { messages: RANGEE, routes: { [PREVU]: prevision({ reviennent: 1 }), 'changements/c1/r1/remettre': new Error('Axolithe ne répond pas.') } });
  await page.tracer();
  const parti = partir(page, 'refaire');
  await souffle();
  page.reponse('Annuler les changements').click();
  await souffle();
  assert.deepEqual([parti(), page.avis, page.question().getAttribute('aria-busy')], [undefined, ['Axolithe ne répond pas.'], 'false']);
  // Le fichier a changé pendant que la question attendait.
  page.etat.routes['changements/c1/r1/remettre'] = { revenus: 0, laisses: laisses('change', 1), reponses: [reponse()], message: null, revision: null };
  page.reponse('Annuler les changements').click();
  await souffle();
  assert.deepEqual([parti(), page.avis.at(-1), page.notes, page.question() !== null], [undefined, 'notes.txt a changé depuis : il ne bouge pas.', [], true]);
  page.reponse('Ne pas régénérer').click();
  await souffle();
  assert.equal(parti(), false);
});

test('rien à perdre : rien n’est demandé', async t => {
  const cas = {
    'déjà remis': { routes: { 'changements/c1': { reponses: [reponse({ aRemettre: 0, aRetablir: 1 })] } } },
    'aucun fichier': { routes: { 'changements/c1': { reponses: [reponse({ aRemettre: 0, fichiers: [], commande: true })] } } },
    'plus rien ne peut revenir': { routes: { [PREVU]: prevision({ laisses: laisses('change', 1) }) } },
    'une autre réponse, qui reste': { depuis: 6, messages: [...RANGEE, { role: 'user', content: 'Merci.' }, { role: 'assistant', content: 'De rien.' }] },
    // Un message glissé en route : le début de la réponse reste, et son icône avec lui.
    'un morceau en reste': { depuis: 6, messages: [...RANGEE, { role: 'user', content: 'Et ça.' }, appelle('call_2', 'write'), ECRITE], routes: { 'changements/c1': { reponses: [reponse({ appels: ['call_1', 'call_2'] })] } } },
    'un serveur muet': { routes: { 'changements/c1': new Error('404') } },
  };
  for (const [nom, { depuis = 2, ...plus }] of Object.entries(cas)) {
    const page = chat(t, { messages: RANGEE, ...plus });
    await page.tracer();
    assert.equal(page.remises.retient(depuis), nom === 'plus rien ne peut revenir', nom);
    const parti = partir(page, 'refaire', depuis);
    await souffle();
    assert.deepEqual([parti(), page.question(), page.avis], [true, null, []], nom);
  }
  // La prévision, elle, ne répond pas : rien ne part sans savoir.
  const page = chat(t, { messages: RANGEE, routes: { [PREVU]: new Error('Axolithe ne répond pas.') } });
  await page.tracer();
  const parti = partir(page, 'refaire');
  await souffle();
  assert.deepEqual([parti(), page.question(), page.avis], [false, null, ['Axolithe ne répond pas.']]);
});

test('une question à la fois : pressée deux fois, c’est la même ; une autre prend sa place, et la réponse ne part pas', async t => {
  const page = chat(t, { messages: RANGEE, routes: { [PREVU]: prevision({ reviennent: 1 }) } });
  await page.tracer();
  const [premiere, seconde] = [partir(page, 'refaire'), partir(page, 'refaire')];
  await souffle();
  page.texte.focus();
  const encore = partir(page, 'refaire');
  await souffle();
  assert.deepEqual([premiere(), seconde(), encore(), document.activeElement === page.question()], [undefined, false, false, true]);
  page.icone(page.fil.children.at(-1)).click();
  await souffle();
  assert.deepEqual([premiere(), lue(page.question())[0], page.dit()], [false, 'Remettre le fichier comme avant cette réponse ?', 'vous | Axolithe | vous | Axolithe (allumé)']);
  const modifier = partir(page, 'ecrit');
  await souffle();
  assert.match(lue(page.question())[0], /^Avant de modifier/);
  // La page continue sous elle : une autre conversation, une réponse qui commence, une remise faite ailleurs.
  const partis = [modifier];
  for (const continuer of [
    () => ((page.etat.conversation = 'c2'), page.remises.regarder(), (page.etat.conversation = 'c1')),
    () => page.suivre(false),
    () => page.remises.repond('c1'),
    () => page.remises.relire('c1'),
  ]) {
    await continuer();
    await souffle();
    assert.deepEqual([partis.at(-1)(), page.question()], [false, null]);
    await page.suivre();
    partis.push(partir(page, 'refaire'));
    await souffle();
    assert.notEqual(page.question(), null);
  }
});

test('deux réponses partiraient ensemble : une question chacune, la dernière d’abord', async t => {
  const deux = [reponse(), reponse({ id: 'r2', appels: ['call_2'] })],
    page = chat(t, {
      messages: [...RANGEE, { role: 'user', internal: true, suite: true, content: 'La suite.' }, appelle('call_2', 'write'), ECRITE],
      routes: { 'changements/c1': { reponses: deux }, [PREVU]: prevision({ reviennent: 1 }), 'changements/c1/r2?sens=remettre': prevision({ reviennent: 3 }) },
    });
  await page.tracer();
  const parti = partir(page, 'refaire');
  await souffle();
  assert.match(lue(page.question())[0], /des 3 fichiers/);
  page.reponse('Garder les changements').click();
  await souffle();
  assert.deepEqual([parti(), lue(page.question())[0]], [undefined, 'Avant de régénérer, que faire du fichier changé par cette réponse ?']);
  page.reponse('Garder les changements').click();
  await souffle();
  assert.equal(parti(), true);
});

test('la première annulée, la seconde question reste, même quand le fil redit la remise qui vient de se faire', async t => {
  const page = chat(t, {
    messages: [...RANGEE, { role: 'user', internal: true, suite: true, content: 'La suite.' }, appelle('call_2', 'write'), ECRITE],
    routes: { 'changements/c1': { reponses: [reponse(), reponse({ id: 'r2', appels: ['call_2'] })] }, [PREVU]: prevision({ reviennent: 1 }), 'changements/c1/r2?sens=remettre': prevision({ reviennent: 3 }),
      'changements/c1/r2/remettre': { revenus: 3, laisses: [], reponses: [reponse(), reponse({ id: 'r2', appels: ['call_2'], aRemettre: 0, aRetablir: 1 })], message: NOTE, revision: 7 } },
  });
  await page.tracer();
  const parti = partir(page, 'refaire');
  await souffle();
  page.reponse('Annuler les changements').click();
  await souffle();
  const seconde = 'Avant de régénérer, que faire du fichier changé par cette réponse ?';
  await page.remises.relire('c1', 7);
  await souffle();
  assert.deepEqual([parti(), page.question() && lue(page.question())[0]], [undefined, seconde]);
  // Une autre, faite ailleurs : ce que la question annonce n'est plus sûr.
  await page.remises.relire('c1', 8);
  await souffle();
  assert.deepEqual([parti(), page.question()], [false, null]);
});

test('la ligne reste où la réponse est partie ; « Remettre » n’en ajoute pas, et n’en déplace aucune', async t => {
  const partie = (id, plus) => reponse({ id, appels: ['parti-' + id], aRemettre: 0, aRetablir: 1, fichiers: [fichier({ chemin: id, etat: 'remis' })], ...plus }),
    gardee = (id, chemin) => partie(id, { aRemettre: 1, aRetablir: 0, fichiers: [fichier({ chemin, etat: 'fait' })] }),
    ici = (id, appel, remis) => reponse({ id, appels: [appel], aRemettre: remis ? 0 : 1, aRetablir: remis ? 1 : 0 }),
    un = appel => [VOUS, appelle(appel, 'write'), ECRITE],
    UNE = 'Votre fichier est comme avant.',
    cas = [
      // Remise d'un clic, encore là : son icône le dit.
      [[...un('call_1'), NOTE], [ici('r1', 'call_1', true)], 'vous | Axolithe'],
      // Régénérée, puis la nouvelle remise d'un clic.
      [[...un('call_1'), NOTE, ...un('call_2'), NOTE], [ici('r1', 'call_1'), partie('r2'), ici('r3', 'call_2', true)], `vous | Axolithe | vous | ${UNE} | Axolithe`],
      // Remise d'un clic, rétablie, puis partie : gardée.
      [[NOTE, NOTE, ...un('call_1')], [partie('r1', { aRemettre: 1, aRetablir: 0 }), ici('r2', 'call_1')], 'vous | Axolithe'],
      // Régénérée deux fois : une seule ligne.
      [[NOTE, NOTE, ...un('call_1')], [partie('r1'), partie('r2'), ici('r3', 'call_1')], 'vous | Vos fichiers sont comme avant. | Axolithe'],
      // Deux fois, à deux endroits.
      [[NOTE, ...un('call_1'), NOTE, ...un('call_2')], [partie('r1'), ici('r2', 'call_1'), partie('r3'), ici('r4', 'call_2')], `vous | ${UNE} | Axolithe | vous | ${UNE} | Axolithe`],
      // Régénérée, puis la suivante partie aussi, ses changements gardés : le même fichier n'est plus comme avant.
      [[NOTE, ...un('call_1')], [partie('r1', { fichiers: [fichier({ chemin: 'a', etat: 'remis' })] }), gardee('r2', 'a'), ici('r3', 'call_1')], 'vous | Axolithe'],
      [[NOTE, ...un('call_1')], [partie('r1', { fichiers: [fichier({ chemin: 'a', etat: 'remis' }), fichier({ chemin: 'b', etat: 'remis' })] }), gardee('r2', 'a'), ici('r3', 'call_1')], 'vous | Vos fichiers sont comme avant, sauf 1. | Axolithe'],
      // Partie sans rien changer d'autre, sa note oubliée : rien à montrer.
      [un('call_1'), [partie('r1'), ici('r2', 'call_1')], 'vous | Axolithe'],
    ];
  for (const [messages, reponses, attendu] of cas) {
    const page = chat(t, { messages, routes: { 'changements/c1': { reponses } } });
    await page.tracer();
    assert.equal(page.dit(), attendu);
    // Redessinés sans que rien ait changé, les gestes n'en ajoutent pas.
    await page.suivre();
    assert.equal(page.dit(), attendu);
  }
});
