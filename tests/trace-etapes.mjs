/** Les étapes d'une réponse d'Axolithe : ce que chacune dit sur sa ligne (etapes.mjs), et l'appel qui l'a faite (appels.mjs). */
import assert from 'node:assert/strict';
import test from 'node:test';
import { appelsDuTour, argumentsLus, avecLeursAppels, tourGarde } from '../public/chat/trace/appels.mjs';
import {
  aSaLigne,
  avecDelegations,
  avecLeursTextes,
  avecSonChemin,
  bilanDuTour,
  bulle,
  cheminDit,
  delegationsDuTour,
  departDuBloc,
  dureeDite,
  etapeLue,
  etapesDuTour,
  ligneDite,
  motifDit,
  paragraphes,
  penseesDuTour,
  regroupees,
  tempsDit,
  traitDe,
  vousAttend,
} from '../public/chat/trace/etapes.mjs';

/** Une étape finie, sur sa ligne : son icône ou son signe, son verbe, ce qu'elle vise, son bout. */
const dite = etape => {
  const { icone, signe, verbe, objet, bout } = ligneDite({ nombre: 1, ...etapeLue(etape) });
  return [icone || signe, verbe, objet, bout];
};
const page = (site, plus = {}) => ({ genre: 'lit', ms: 300, resume: `https://${site}/`, web: { adresse: `https://${site}/`, site, ...plus } });
const cherche = (requete, plus = {}) => ({ genre: 'cherche', ms: 4000, resume: requete, recherche: { requete, resultats: [], finie: true, ...plus } });
const trouves = [
  { adresse: 'https://caniuse.com/avif', site: 'caniuse.com', titre: 'AVIF image format' },
  { adresse: 'https://web.dev/avif', site: 'web.dev', titre: 'AVIF' },
];

test('une durée : « < 1 s », « 48 s », « 1 min 12 » ; le temps d’une réponse part de « 0 s »', () => {
  assert.deepEqual([4000, 48_400, 72_000, 62_000, 40, undefined].map(dureeDite), ['4 s', '48 s', '1 min 12', '1 min 02', '< 1 s', '< 1 s']);
  assert.deepEqual([0, 400, 27_000, 108_000, -5].map(tempsDit), ['0 s', '0 s', '27 s', '1 min 48', '0 s']);
});

test('un fichier se nomme depuis le dossier du projet ; ailleurs, un long chemin perd son milieu, jamais son nom', () => {
  const projet = 'F:\\Projets\\site-vitrine';
  for (const [chemin, dossier, attendu] of [
    ['F:\\Projets\\site-vitrine\\css\\style.css', projet, 'css/style.css'],
    // Windows ne regarde ni les majuscules ni le sens des barres.
    ['f:/projets/Site-Vitrine/index.html', projet + '\\', 'index.html'],
    [projet, projet, 'site-vitrine'],
    // Un dossier voisin dont le nom commence pareil n'est pas dedans.
    ['F:\\Projets\\site-vitrine-2\\index.html', projet, 'F:\\Projets\\site-vitrine-2\\index.html'],
    ['F:\\Documents\\tarifs.txt', projet, 'F:\\Documents\\tarifs.txt'],
    ['C:\\Users\\moi\\Documents\\Clients\\2026\\menuiserie\\tarifs.txt', '', 'C:\\…\\menuiserie\\tarifs.txt'],
    ['\\\\serveur\\partage\\Clients\\2026\\menuiserie\\devis\\tarifs.txt', '', '\\\\serveur\\partage\\…\\devis\\tarifs.txt'],
    ['/home/moi/documents/clients/2026/menuiserie/tarifs.txt', '', '/…/menuiserie/tarifs.txt'],
    // Déjà court, un motif cherché, un mot : tels quels.
    ['css/style.css', projet, 'css/style.css'],
    ['**/*.mjs', projet, '**/*.mjs'],
    ['', projet, ''],
  ])
    assert.equal(cheminDit(chemin, dossier), attendu, chemin);
  const lu = etapeLue({ genre: 'lit', ms: 10, resume: projet + '\\phare.png' }),
    ligne = ligneDite({ nombre: 1, ...avecSonChemin(lu, projet) });
  assert.deepEqual([ligne.verbe, ligne.objet, ligne.entier], ['Regardé', 'phare.png', projet + '\\phare.png'], 'son chemin entier reste dans la bulle');
  // Une commande n'est pas un chemin, une page non plus ; aucune étape, rien.
  for (const autre of [etapeLue({ genre: 'commande', ms: 10, resume: projet + '\\essais.cmd' }), etapeLue(page('docs.rs')), null]) assert.equal(avecSonChemin(autre, projet), autre);
});

test('chaque genre d’étape finie : son icône, son verbe, ce qu’elle vise, son temps', () => {
  for (const [etape, attendu] of [
    [{ genre: 'pense', ms: 4000, resume: 'Un phare.' }, ['pense', 'Pensé', 'Un phare.', '4 s']],
    [{ genre: 'lit', ms: 300, resume: 'src/main.rs' }, ['lit', 'Lu', 'src/main.rs', '< 1 s']],
    [{ genre: 'lit', ms: 1000, resume: 'C:/images/phare.PNG' }, ['lit', 'Regardé', 'C:/images/phare.PNG', '1 s']],
    [{ genre: 'cherche', ms: 300, resume: '*.png' }, ['cherche', 'Cherché', '*.png', '< 1 s']],
    [{ genre: 'commande', ms: 2000, resume: 'npm test' }, ['lance', 'Lancé', 'npm test', '2 s']],
    [{ genre: 'ecrit', ms: 10, resume: 'a.rs', plus: 2, moins: 1 }, ['ecrit', 'Écrit', 'a.rs', '+2 −1']],
    [{ genre: 'ecrit', ms: 10, resume: 'neuf.rs', plus: 12, moins: 0 }, ['ecrit', 'Écrit', 'neuf.rs', '+12']],
    // Une conversation d'avant ne dit pas combien de lignes : son temps.
    [{ genre: 'ecrit', ms: 3000, resume: 'a.rs' }, ['ecrit', 'Écrit', 'a.rs', '3 s']],
    [{ genre: 'allege', ms: 400, resume: '119 k → 32 k', compact: { avant: 118_400, apres: 31_200 } }, ['allege', 'Allégé', 'la conversation', '119 k → 32 k']],
    [{ genre: 'genere', ms: 48_000, resume: 'Krea 2' }, ['cree', 'Créé', 'Krea 2', '48 s']],
    [{ genre: 'attend', ms: 12_000, resume: 'son tour' }, ['a-venir', 'Attendu', 'son tour', '12 s']],
    [page('docs.rs', { titre: 'reqwest' }), ['web', 'Lu', 'reqwest · docs.rs', '< 1 s']],
    [page('docs.rs'), ['web', 'Lu', 'docs.rs', '< 1 s']],
    [cherche('avif encode', { resultats: trouves }), ['web', 'Cherché', 'avif encode', '2 sites · 4 s']],
    [cherche('avif', { resultats: trouves.slice(1) }), ['web', 'Cherché', 'avif', '1 site · 4 s']],
    [cherche('webp'), ['web', 'Cherché', 'webp', 'Aucun résultat · 4 s']],
    [{ genre: 'inconnu', ms: 0, resume: 'danse', issue: 'echec' }, ['rate', 'Appelé', 'un outil qui n’existe pas', 'Échec']],
  ])
    assert.deepEqual(dite(etape), attendu, JSON.stringify(etape));
  // Ce qui n'a pas la forme d'une étape n'en est pas une.
  for (const rien of [{ genre: 'danse', ms: 1 }, { genre: 'constructor', ms: 1 }, null, 'lit']) assert.equal(etapeLue(rien), null);
});

test('un rangement : « Rangé », son départ, son arrivée, et combien d’autres', () => {
  const range = (resume, plus = {}) => ({ nombre: 1, ...etapeLue({ genre: 'ecrit', ms: 300, resume, ...plus }) }),
    mots = etape => [ligneDite(etape).verbe, ligneDite(etape).objet];
  assert.deepEqual(dite(range('a.pdf → 2026\\a.pdf (+213)')), ['ecrit', 'Rangé', 'a.pdf → 2026\\a.pdf et 213 autres', '< 1 s']);
  assert.deepEqual(mots(range('a.pdf → b.pdf (+1)')), ['Rangé', 'a.pdf → b.pdf et 1 autre']);
  assert.deepEqual(mots(range('a.pdf → b.pdf')), ['Rangé', 'a.pdf → b.pdf']);
  assert.deepEqual(mots({ ...range('a.pdf → b.pdf'), vivante: true }), ['Range', 'a.pdf → b.pdf']);
  assert.deepEqual(mots(range('a.pdf → b.pdf', { issue: 'refuse' })), ['Ranger', 'a.pdf → b.pdf']);
  assert.equal(bulle(range('a.pdf → b.pdf (+2)')), 'Rangé · a.pdf → b.pdf et 2 autres · < 1 s');
  // Un fichier dont le nom porte une flèche a été écrit, pas rangé : ses lignes comptées, ou son outil, le disent.
  assert.equal(ligneDite(range('a → b.txt', { plus: 1, moins: 0 })).verbe, 'Écrit');
  assert.equal(ligneDite({ ...range('a → b.txt'), contenu: { nom: 'write', arguments: '{}' } }).verbe, 'Écrit');
  // Trop long pour l'étape, son appel dit le reste.
  const contenu = { nom: 'move', arguments: JSON.stringify({ moves: [{ from: 'long.pdf', to: 'x/long.pdf' }, { from: 'b', to: 'c' }] }) };
  assert.deepEqual(mots({ ...range('long.pdf → x/lon'), contenu }), ['Rangé', 'long.pdf → x/long.pdf et 1 autre']);
  // Coupé par le serveur à 160 signes, sans son appel : « … », jamais un seul fichier qui serait le tout, ni un nombre faux.
  const long = 'C:\\' + 'x'.repeat(200) + ' (+213)';
  for (const bout of ['', ' ', ' (', ' (+', ' (+2', ' (+21', ' (+213']) {
    const vers = long.slice(0, 160 - 'a.pdf → '.length - bout.length),
      coupee = range('a.pdf → ' + vers + bout);
    assert.equal(coupee.resume.length, 160);
    assert.equal(ligneDite(coupee).objet.replace(/\s…$/, '…'), 'a.pdf → ' + vers + '…', JSON.stringify(bout));
  }
  // Ses 160 signes tombent juste après le nombre : il est entier.
  assert.match(ligneDite(range('a.pdf → ' + long.slice(0, 145) + ' (+213)')).objet, /x et 213 autres$/);
  // Ses chemins se nomment depuis le dossier du projet ; entiers, ils restent dans la bulle.
  const ligne = ligneDite(avecSonChemin(range('F:\\Factures\\a.pdf → F:\\Factures\\2026\\a.pdf (+4)'), 'F:\\Factures'));
  assert.deepEqual([ligne.objet, ligne.entier], ['a.pdf → 2026/a.pdf et 4 autres', 'F:\\Factures\\a.pdf → F:\\Factures\\2026\\a.pdf et 4 autres']);
});

test('l’étape qui se fait parle au présent ; la pensée qui s’écrit montre où elle en est', () => {
  const enCours = etape => dite({ ...etape }) && ligneDite({ nombre: 1, ...etapeLue(etape), texte: etape.texte, accord: etape.accord, reponse: etape.reponse, vivante: true });
  const mots = etape => {
    const { icone, signe, verbe, objet, bout } = enCours(etape);
    return [icone || signe, verbe, objet, bout];
  };
  assert.deepEqual(mots({ genre: 'commande', ms: 6000, resume: 'npm test' }), ['lance', 'Lance', 'npm test', '6 s']);
  assert.deepEqual(mots({ genre: 'lit', ms: 1000, resume: 'a.webp' }), ['lit', 'Regarde', 'a.webp', '1 s']);
  assert.deepEqual(mots({ genre: 'pense', ms: 2000, resume: '', texte: 'Un phare.\n\nHorizon bas.\n' }), ['pense', 'Pense', 'Horizon bas.', '2 s']);
  assert.deepEqual(mots({ genre: 'pense', ms: 2000, resume: '' }), ['pense', 'Pense', '', '2 s']);
  assert.deepEqual(mots(cherche('avif', { finie: false })), ['web', 'Cherche', 'avif', '4 s']);
  // Qui est attendu, puis pour quoi.
  assert.deepEqual(mots({ genre: 'attend', ms: 3000, resume: 'npm test', accord: true }), ['a-vous', 'Attend', 'votre accord · npm test', '3 s']);
  assert.deepEqual(mots({ genre: 'attend', ms: 3000, resume: '', reponse: true }), ['a-vous', 'Attend', 'votre réponse', '3 s']);
  assert.deepEqual(mots({ genre: 'attend', ms: 3000, resume: 'la fin de la création' }), ['a-venir', 'Attend', 'la fin de la création', '3 s']);
});

test('une étape qui n’a pas fait ce qu’elle devait le dit : son signe, son mot, son motif, et jamais « lancé » pour ce qui ne l’a pas été', () => {
  const lue = etape => ({ nombre: 1, ...etapeLue(etape) });
  const refusee = lue({ genre: 'ecrit', ms: 10, resume: 'C:/a.txt', issue: 'refuse' });
  assert.deepEqual([dite(refusee), ligneDite(refusee).barre, ligneDite(refusee).fort], [['refuse', 'Écrire', 'C:/a.txt', 'Refusé'], true, true]);
  for (const [etape, attendu, motif] of [
    [{ genre: 'commande', ms: 2000, resume: 'npm test', issue: 'echec', code: 1 }, ['rate', 'Lancé', 'npm test', 'Échec · 2 s'], 'code 1'],
    [{ genre: 'commande', ms: 120_000, resume: 'npm run build', issue: 'delai' }, ['rate', 'Lancé', 'npm run build', 'Délai dépassé · 2 min 00'], ''],
    [{ genre: 'commande', ms: 4000, resume: 'npm start', issue: 'arrete' }, ['arrete', 'Lancé', 'npm start', 'Arrêté · 4 s'], ''],
    [{ genre: 'commande', resume: 'npm start', issue: 'arrete' }, ['arrete', 'Lancé', 'npm start', 'Arrêté'], ''],
    [{ ...page('a.test', { erreur: 'Request failed with status code: 404' }), issue: 'echec' }, ['rate', 'Lu', 'a.test', 'Échec · < 1 s'], 'Page introuvable (404)'],
    // Une conversation d'avant n'avait pas d'issue : l'erreur de la page, ou de la recherche, la dit.
    [cherche('x', { erreur: 'Web search rate limited (HTTP 429)' }), ['rate', 'Cherché', 'x', 'Échec · 4 s'], 'Limite gratuite d’Exa atteinte'],
    [page('a.test', { erreur: 'the user did not allow this webfetch call (fetch).' }), ['refuse', 'Lire', 'a.test', 'Refusé'], ''],
    // Une issue inconnue n'en est pas une.
    [{ genre: 'cherche', ms: 300, resume: '*.png', issue: 'danse' }, ['cherche', 'Cherché', '*.png', '< 1 s'], ''],
  ]) {
    assert.deepEqual(dite(etape), attendu, JSON.stringify(etape));
    assert.equal(motifDit(lue(etape)), motif, JSON.stringify(etape));
  }
  // Une commande de plusieurs lignes tient sur la sienne.
  assert.equal(dite({ genre: 'commande', ms: 1000, resume: 'cd outils \nfor f in *.png; do\n  echo "$f"\ndone' })[2], 'cd outils …');
});

test('la frise : le trait de chaque étape, et sa bulle', () => {
  const lue = etape => ({ nombre: 1, ...etapeLue(etape) });
  const etapes = [
    { genre: 'pense', ms: 4000, resume: 'Un phare.' },
    { genre: 'lit', ms: 300, resume: 'a.rs' },
    { genre: 'genere', ms: 48_000, resume: 'Krea 2' },
    { genre: 'attend', ms: 12_000, resume: 'npm test' },
    { genre: 'commande', ms: 2000, resume: 'npm test', issue: 'echec', code: 1 },
  ].map(lue);
  assert.deepEqual(etapes.map(traitDe), ['pense', 'agit', 'cree', 'attend', 'rate']);
  // Une pensée ne dit que son temps : son texte est dans la trace.
  assert.deepEqual(etapes.map(bulle), ['Pensé · 4 s', 'Lu · a.rs · < 1 s', 'Créé · Krea 2 · 48 s', 'Attendu · npm test · 12 s', 'Lancé · npm test · Échec · 2 s · code 1']);
});

test('des créations qui se suivent avec le même modèle n’en font qu’une, avec leur nombre ; une page demandée puis lue n’est là qu’une fois', () => {
  const lues = etapes => etapes.map(etapeLue),
    genere = { genre: 'genere', ms: 48_000, resume: 'Krea 2' };
  const serie = regroupees(lues([genere, genere, genere, { ...genere, ms: 50_000 }, { genre: 'pense', ms: 2000, resume: '' }]));
  assert.deepEqual(serie.map(etape => [etape.genre, etape.ms, etape.nombre]), [['genere', 194_000, 4], ['pense', 2000, 1]]);
  assert.equal(bulle(serie[0]), 'Créé · 4 × Krea 2 · 3 min 14');
  // Un autre modèle, une attente entre deux, une création ratée : des étapes à part.
  assert.equal(regroupees(lues([genere, { ...genere, resume: 'Autre' }, { genre: 'attend', ms: 1, resume: '' }, genere, { ...genere, issue: 'echec' }])).length, 5);
  // Demandée, elle attend votre accord, puis se fait : l'étape d'avant l'accord s'efface.
  const demandee = regroupees(
    lues([page('b.test'), { genre: 'attend', ms: 5, resume: 'b.test' }, page('b.test', { titre: 'B' }), cherche('avif', { finie: false }), { genre: 'attend', ms: 5, resume: 'avif' }, cherche('avif', { resultats: trouves })]),
  );
  assert.deepEqual(demandee.map(etape => etape.genre), ['attend', 'lit', 'attend', 'cherche']);
  // Une autre page, ou une recherche jamais faite, reste.
  assert.equal(regroupees(lues([page('a.test'), page('b.test', { titre: 'B' })])).length, 2);
});

test('votre accord et votre réponse n’ont pas de ligne dans la trace ; son tour et la fin d’une création, si', () => {
  assert.equal(vousAttend({ genre: 'attend', accord: true }), true);
  assert.equal(vousAttend({ genre: 'attend', reponse: true }), true);
  assert.equal(vousAttend({ genre: 'attend', resume: 'son tour' }), false);
  assert.deepEqual(
    [{ genre: 'attend', resume: 'npm test' }, { genre: 'attend', resume: 'son tour' }, { genre: 'attend', resume: 'la fin de la création' }, { genre: 'delegue' }, { genre: 'lit' }].map(aSaLigne),
    [false, true, true, false, true],
  );
});

test('chaque pensée retrouve son texte entier par son début, dans l’ordre du tour', () => {
  const etapes = [
    { genre: 'pense', ms: 1, resume: 'Je réfléchis.' },
    { genre: 'lit', ms: 1, resume: 'a.rs' },
    { genre: 'pense', ms: 2, resume: 'Je réfléchis.' },
    { genre: 'pense', ms: 3, resume: 'Autre chose.' },
    { genre: 'pense', ms: 4, resume: '' },
  ];
  assert.deepEqual(
    avecLeursTextes(etapes, ['Je réfléchis.\nPremière.', 'Je   réfléchis.\nSeconde.', '   ', null]).map(etape => etape.texte),
    ['Je réfléchis.\nPremière.', undefined, 'Je   réfléchis.\nSeconde.', undefined, undefined],
  );
  // Un résumé coupé par le serveur (160 caractères) retrouve quand même son texte.
  const long = 'a'.repeat(300);
  assert.equal(avecLeursTextes([{ genre: 'pense', ms: 1, resume: 'a'.repeat(160) }], [long])[0].texte, long);
  // Une étape sans temps n'est pas finie ; une liste qui n'en est pas une est vide.
  assert.deepEqual(avecLeursTextes([{ genre: 'lit', resume: 'a.rs' }]), []);
  assert.deepEqual(avecLeursTextes('rien'), []);
  assert.deepEqual(paragraphes('Un.\n\n\nDeux.\n  \nTrois.  '), ['Un.', 'Deux.', 'Trois.']);
});

/** Un tour gardé : une commande, une création, un sous-agent, puis la réponse. */
const appel = (id, name, args) => ({ id, type: 'function', function: { name, arguments: JSON.stringify(args) } });
const CONVERSATION = [
  { role: 'user', content: 'Avant.' },
  { role: 'assistant', content: 'Réponse d’avant.', reasoning_content: 'Avant.', etapes: [{ genre: 'pense', ms: 1000, resume: '' }], bilan: { ms: 900 } },
  { role: 'user', content: 'Un phare.' },
  { role: 'assistant', content: '', reasoning_content: 'Un phare.\nSur une falaise.', tool_calls: [appel('a', 'shell', { command: 'ls' }), appel('s', 'task', { description: 'Traductions' })], etapes: [{ genre: 'pense', ms: 4000, resume: 'Un phare.' }, { genre: 'commande', ms: 200, resume: 'ls' }] },
  { role: 'tool', tool_call_id: 'a', content: 'a.png' },
  { role: 'tool', tool_call_id: 's', content: '<task id="c1" state="completed">' },
  { role: 'user', internal: true, content: 'Copies.' },
  { role: 'assistant', content: 'Voilà.', reasoning_content: 'Fini.', etapes: [{ genre: 'pense', ms: 2000, resume: 'Fini.' }], bilan: { ms: 72_000, lus: 3200, ecrits: 73 } },
  { role: 'user', content: 'Merci.' },
  { role: 'assistant', content: 'Avec plaisir.' },
];

test('un tour relu : ses étapes, ses pensées, son bilan et ses sous-agents, jusqu’au message suivant de l’utilisateur', () => {
  assert.deepEqual(etapesDuTour(CONVERSATION, 3).map(etape => etape.genre), ['pense', 'commande', 'pense']);
  assert.deepEqual(penseesDuTour(CONVERSATION, 3), ['Un phare.\nSur une falaise.', 'Fini.']);
  assert.deepEqual(bilanDuTour(CONVERSATION, 3), { ms: 72_000, lus: 3200, ecrits: 73 });
  assert.deepEqual([bilanDuTour(CONVERSATION, 1), bilanDuTour(CONVERSATION, 9)], [{ ms: 900 }, null]);
  assert.deepEqual([etapesDuTour(CONVERSATION, 9), penseesDuTour(CONVERSATION, 9)], [[], []]);
  assert.deepEqual(delegationsDuTour(CONVERSATION, 3), [{ appel: 's', apres: 2 }]);
  // Le sous-agent a sa place parmi les étapes, là où il a été lancé ; le serveur qui la dit déjà l'emporte.
  const etapes = etapesDuTour(CONVERSATION, 3);
  assert.deepEqual(avecDelegations(etapes, [{ appel: 's', apres: 2 }]).map(etape => etape.genre), ['pense', 'commande', 'delegue', 'pense']);
  const dites = [...etapes, { genre: 'delegue', ms: 9, appels: ['s'] }];
  assert.equal(avecDelegations(dites, [{ appel: 's', apres: 2 }]), dites);
  assert.deepEqual(Object.keys(tourGarde(CONVERSATION, 3)), ['etapes', 'pensees', 'appels', 'delegations', 'bilan']);
});

test('(23/12) la suite d’une création, commencée par sa note, a ses étapes et ses appels à elle', () => {
  const etape = resume => ({ genre: 'commande', ms: 100, resume }),
    messages = note => [
      { role: 'user', content: 'Et la météo ?' },
      { role: 'assistant', content: 'Il pleut.', tool_calls: [appel('a', 'shell', { command: 'meteo' })], etapes: [etape('meteo')], bilan: { ms: 900 } },
      { role: 'user', internal: true, content: '…', ...note },
      { role: 'assistant', content: '', tool_calls: [appel('b', 'shell', { command: 'ls' })], etapes: [etape('ls')], bilan: { ms: 300 } },
    ],
    lu = (conversation, depuis) => [etapesDuTour(conversation, depuis).map(etape => etape.resume), appelsDuTour(conversation, depuis).map(appel => appel.id)];
  assert.deepEqual(lu(messages({ suite: true }), 1), [['meteo'], ['a']]);
  assert.deepEqual(lu(messages({ suite: true }), 3), [['ls'], ['b']]);
  // Une autre note d'Axolithe ne coupe pas la réponse.
  assert.deepEqual(lu(messages({}), 1), [['meteo', 'ls'], ['a', 'b']]);
  assert.deepEqual(departDuBloc(messages({ suite: true })), { debut: 0, avant: 0, posees: 1 });
});

test('les appels du tour, avec ce qu’ils ont rendu ; les arguments d’autres outils se lisent aussi', () => {
  assert.deepEqual(argumentsLus({ arguments: '{"old_string":"a","newString":"b"}' }), { oldstring: 'a', newstring: 'b' });
  for (const rien of [undefined, { arguments: '{' }, { arguments: 'null' }, {}]) assert.deepEqual(argumentsLus(rien), {});
  const image = { type: 'image_url', image_url: { url: 'data:…' } };
  const appels = appelsDuTour(
    [
      { role: 'assistant', tool_calls: [appel('a', 'Bash', { cmd: 'ls' }), appel('b', 'read', { path: 'a.png' }), appel('c', 'shell', { command: 'npm start' }), appel('d', 'create_image', {})] },
      { role: 'tool', tool_call_id: 'a', content: 'a.png' },
      { role: 'tool', tool_call_id: 'b', content: 'Image.' },
      { role: 'user', internal: true, imageLue: 'b', content: [{ type: 'text', text: '…' }, image] },
      { role: 'tool', tool_call_id: 'c', content: '{"status":"cancelled","unanswered":true}' },
      { role: 'user', content: 'Suite' },
      { role: 'assistant', tool_calls: [appel('e', 'grep', { pattern: 'x' })] },
    ],
    0,
  );
  assert.deepEqual(
    appels.map(({ id, genre, resultat, image }) => [id, genre, resultat, Boolean(image)]),
    // La commande close par Axolithe lui-même n'a rien rendu ; une création n'est pas un appel d'agent.
    [['a', 'commande', 'a.png', false], ['b', 'lit', 'Image.', true], ['c', 'commande', null, false]],
  );
});

test('chaque étape retrouve SON appel : par celui que dit le serveur, sinon par sa ligne ; jamais celui d’une autre', () => {
  const fait = (id, command, resultat) => ({ id, nom: 'shell', genre: 'commande', arguments: JSON.stringify({ command }), resultat, image: null });
  // Deux fois la même commande : le serveur dit laquelle.
  const dites = avecLeursAppels([{ genre: 'commande', ms: 1, resume: 'ls', appel: 'b' }, { genre: 'commande', ms: 1, resume: 'ls', appel: 'a' }], [fait('a', 'ls', '1'), fait('b', 'ls', '2')]);
  assert.deepEqual(dites.map(etape => etape.contenu.resultat), ['2', '1']);
  // Une conversation d'avant : par ce que dit sa ligne, dans l'ordre. L'accord refusé garde sa place.
  const refus = 'Error: the user did not allow this shell call (execute). Do not retry it unchanged.';
  const avant = avecLeursAppels(
    [
      { genre: 'attend', ms: 9, resume: 'rm a' },
      { genre: 'commande', ms: 1, resume: 'rm a', issue: 'refuse' },
      { genre: 'commande', ms: 2000, resume: 'npm test', issue: 'echec', code: 1 },
      { genre: 'lit', ms: 1, resume: 'C:/projet/src/main.rs' },
      { genre: 'commande', ms: 5, resume: 'jamais dite' },
    ],
    [fait('a', 'rm a', refus), fait('b', 'npm test', 'sortie'), { id: 'c', nom: 'read', genre: 'lit', arguments: '{"file_path":"src/main.rs"}', resultat: '1: fn', image: null }],
  );
  assert.deepEqual(avant.map(etape => etape.contenu?.id ?? null), [null, 'a', 'b', 'c', null]);
});

test('ce que le tour a laissé en route : la commande coupée est dite arrêtée, celle qui attendait votre accord n’est jamais partie', () => {
  const fait = (id, command, resultat) => ({ id, nom: 'shell', genre: 'commande', arguments: JSON.stringify({ command }), resultat, image: null });
  const coupee = avecLeursAppels([{ genre: 'commande', ms: 5, resume: 'ls' }], [fait('a', 'ls', 'a.png'), fait('b', 'npm start', null)]);
  assert.deepEqual(coupee.map(etape => [etape.resume, etape.issue]), [['ls', undefined], ['npm start', 'arrete']]);
  assert.equal(avecLeursAppels([{ genre: 'attend', ms: 5, resume: 'rm a' }], [fait('a', 'rm a', null)]).length, 1);
  // Arrêté pendant la première, la seconde n'a pas commencé.
  assert.equal(avecLeursAppels([{ genre: 'commande', ms: 5, resume: 'npm run build', issue: 'arrete' }], [fait('a', 'npm run build', 'Error: Command stopped by the user.'), fait('b', 'git push', null)]).length, 1);
  // Une conversation d'avant les étapes les tient toutes de ses appels ; refusée, elle le dit ; redemandée à l'identique,
  // Axolithe ne l'a pas faite.
  const ancienne = avecLeursAppels(
    [],
    [
      fait('a', 'ls', 'a.png'),
      fait('b', 'rm a', 'Error: the user did not allow this shell call (execute).'),
      fait('c', 'ls', 'Error: this exact call was already made.'),
      { id: 'd', nom: 'glob', genre: 'cherche', arguments: '{"pattern":"*.rs"}', resultat: 'a.rs', image: null },
    ],
  );
  assert.deepEqual(ancienne.map(etape => [etape.genre, etape.resume, etape.issue ?? '']), [['commande', 'ls', ''], ['commande', 'rm a', 'refuse'], ['cherche', '*.rs', '']]);
  assert.ok(ancienne.every(etape => etape.ms === null), 'son temps n’est pas connu : rien n’est inventé');
});

test('une référence ou une prise regardée se dit « Regardé », un fichier « Lu »', () => {
  for (const resume of ['#ref1', '#img2, #ref3', 'PRISE 3, PRISE 4', 'Prise · Z-Image', 'Prise']) assert.equal(dite({ genre: 'lit', ms: 900, resume })[1], 'Regardé', resume);
  for (const resume of ['notes.md', 'Prises.txt', '#refs']) assert.equal(dite({ genre: 'lit', ms: 900, resume })[1], 'Lu', resume);
});
