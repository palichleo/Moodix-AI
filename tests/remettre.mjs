/** Remettre les fichiers comme avant une réponse de Moodix, et les rétablir (public/chat/remettre.mjs, demandes/remise.mjs). */
import assert from 'node:assert/strict';
import test from 'node:test';
import { demandesDuChat } from '../public/chat/demandes/demandes.mjs';
import { dossierDe, listeDesFichiers } from '../public/chat/demandes/fichiers.mjs';
import { blocDeRemise, ecartDit, groupesDe, iconeDite, laissesDits, suiteDite } from '../public/chat/demandes/remise.mjs';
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
    ['interrompu', 'ne bouge pas : Moodix a été coupé pendant ce changement.', 'ne bougent pas : Moodix a été coupé pendant ces changements.'],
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
  assert.equal(suiteDite(prevision({ retires: ['a'] })), 'Il sera supprimé : Moodix l’a créé');
  assert.equal(suiteDite(prevision({ retires: ['a', 'b'] })), 'Ils seront supprimés : Moodix les a créés');
  assert.equal(suiteDite(prevision({ retires: ['a', 'b'], laisses: laisses('change', 1) })), 'Ils seront supprimés, sauf 1 : Moodix les a créés');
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
    '1 sera supprimé : créé par Moodix', '  sommaire.csv',
    '2 reviennent à leur place', '  2026\\a.pdf › scan1.pdf', '  2026\\b.pdf › scan2.pdf',
    '1 redevient comme avant', '  notes.txt',
  ]);
  // Chacun dit son chemin entier dans sa bulle.
  assert.deepEqual(question.querySelectorAll('li').slice(1, 3).map(rang => rang.dataset.tip), [la + 'sommaire.csv', `${la}2026\\a.pdf\n${la}scan1.pdf`]);
  const titres = plus => groupesDe(prevision(), Array.from({ length: 2 }, () => un('x', plus))).map(groupe => groupe.titre);
  assert.deepEqual([titres({ quoi: 'cree' }), titres({}), groupesDe(prevision(), [range('a', 'b')])[0].titre], [['2 seront supprimés : créés par Moodix'], ['2 redeviennent comme avant'], '1 revient à sa place']);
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
  return {
    etat, remises, demandees, notes, avis, racine, texte, fil, article,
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
  const page = chat(t, { routes: { [PREVU]: prevision({ reviennent: 1 }), 'changements/c1/r1/remettre': new Error('Moodix répond encore.') } }),
    avec = page.article('call_1');
  await page.suivre();
  page.icone(avec).click();
  await souffle();
  page.reponse('Remettre').click();
  await souffle();
  assert.deepEqual(page.avis, ['Moodix répond encore.']);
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
