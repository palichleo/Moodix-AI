/** Ce qu'on lit en ouvrant une ligne de la trace (contenu.mjs), le web (web.mjs), un allègement (jauge.mjs), et leur dessin (puits.mjs). */
import assert from 'node:assert/strict';
import test from 'node:test';
import { changements, contenuDit, extraitsDe, phraseDite } from '../public/chat/trace/contenu.mjs';
import { etapeLue } from '../public/chat/trace/etapes.mjs';
import { jauge, milliers, parts, tailles } from '../public/chat/trace/jauge.mjs';
import { puits } from '../public/chat/trace/puits.mjs';
import { blocsDuTexte, enLigne, raisonDite, siteDe } from '../public/chat/trace/web.mjs';
import { attendre, poserPage } from './fixtures/page.mjs';

/** Une étape finie avec son appel ; ce que sa ligne ouverte montre. */
const lue = (etape, args, resultat, plus = {}) => contenuDit({ ...etapeLue({ ms: 1, resume: '', ...etape }), contenu: { arguments: JSON.stringify(args ?? {}), resultat, image: null, ...plus } });
const lignes = blocs => blocs[0].lignes;

test('une commande : ce qui a été lancé, puis ce qu’elle a écrit ; ratée, les lignes de l’erreur ressortent', () => {
  assert.deepEqual(lignes(lue({ genre: 'commande' }, { command: 'cd outils\nnpm test' }, '12 réussis\n\n(no output, exit code 0, 2.0 s)')), [
    ['fort', '$ cd outils'],
    ['fort', '  npm test'],
    ['', '12 réussis'],
    ['discret', 'Rien d’écrit.'],
  ]);
  assert.deepEqual(lignes(lue({ genre: 'commande', issue: 'echec', code: 1 }, { cmd: 'cargo test' }, 'running 2 tests\nerror: no such file\n\n[exit code 1, 2.1 s]')), [
    ['fort', '$ cargo test'],
    ['', 'running 2 tests'],
    ['fort', 'error: no such file'],
    ['discret', 'code de sortie 1'],
  ]);
  // Une commande qui écrit « Error: » a tourné : c'est ce qu'elle a écrit, pas un refus d'Axolithe.
  assert.deepEqual(lignes(lue({ genre: 'commande', issue: 'echec', code: 2 }, { command: 'x' }, 'Error: bad flag\n[exit code 2, 0.1 s]')).slice(1), [
    ['fort', 'Error: bad flag'],
    ['discret', 'code de sortie 2'],
  ]);
  assert.deepEqual(lignes(lue({ genre: 'commande', issue: 'arrete' }, { command: 'npm start' }, 'Error: Command stopped by the user.')).slice(1), [['discret', 'Arrêtée par vous.']]);
  // Ses couleurs de terminal ne se lisent pas.
  assert.deepEqual(lignes(lue({ genre: 'commande', issue: 'echec', code: 1 }, { command: 'x' }, '\u001b[1;31mraté\u001b[0m [1m]\n[exit code 1, 0.1 s]')).slice(1), [
    ['', 'raté [1m]'],
    ['discret', 'code de sortie 1'],
  ]);
  // Elle tourne : ce que le serveur en a déjà entendu ; son appel n'est pas encore gardé.
  assert.deepEqual(contenuDit({ genre: 'commande', ms: 1, resume: 'npm test', appel: 'a', vivante: true, sortie: 'ok 1\nok 2' }), [
    { sorte: 'journal', lignes: [['fort', '$ npm test'], ['', 'ok 1'], ['', 'ok 2']] },
  ]);
});

test('un fichier lu, sans ses numéros de ligne ; une image regardée ; l’erreur exacte quand il n’a pas pu l’être', () => {
  const fichier = { genre: 'lit', resume: 'src/main.rs' };
  assert.deepEqual(lignes(lue(fichier, { path: 'src/main.rs' }, '1: fn main() {\n2:     go();\n3: }\n\n(End - 3 lines in total)')), [
    ['', 'fn main() {'],
    ['', '    go();'],
    ['', '}'],
    ['discret', '3 lignes'],
  ]);
  assert.deepEqual(lignes(lue(fichier, {}, '1: a\n\n[Output truncated. Continue reading with offset: 1201]')).at(-1), ['discret', 'La suite n’a pas été lue, à partir de 1201.']);
  assert.deepEqual(lignes(lue(fichier, {}, 'Error: File not found: src/main.rs')), [['fort', 'File not found: src/main.rs']]);
  const image = { type: 'image_url', image_url: { url: 'data:image/png;base64,x' } };
  assert.deepEqual(lue({ genre: 'lit', resume: 'F:\\photos\\phare.png' }, {}, 'Image.', { image }), [{ sorte: 'image', image, legende: 'phare.png' }]);
});

test('un fichier écrit : ce qui change, ligne à ligne ; neuf, tout est ajouté', () => {
  const edite = lue({ genre: 'ecrit', resume: 'a.css' }, { oldString: 'a {\n  color: red;\n}', newString: 'a {\n  color: blue;\n  margin: 0;\n}' }, 'Edited.');
  assert.deepEqual(lignes(edite), [['', 'a {'], ['moins', '  color: red;'], ['plus', '  color: blue;'], ['plus', '  margin: 0;'], ['', '}']]);
  assert.deepEqual(lignes(lue({ genre: 'ecrit' }, { file_path: 'a', content: 'un\ndeux\n' }, 'Wrote.')), [['plus', 'un'], ['plus', 'deux']]);
  assert.deepEqual(lignes(lue({ genre: 'ecrit', issue: 'echec' }, { oldString: 'x', newString: 'y' }, 'Error: oldString was not found.')), [['fort', 'oldString was not found.']]);
  // Les lignes communes du milieu sont retrouvées ; rien ne se perd, dans un sens ni dans l'autre.
  const avant = 'un\ndeux\ntrois\nquatre\ncinq',
    apres = 'un\n2\ntrois\nquatre bis\nquatre\n5',
    suite = changements(avant, apres);
  assert.deepEqual(suite, [['', 'un'], ['moins', 'deux'], ['plus', '2'], ['', 'trois'], ['plus', 'quatre bis'], ['', 'quatre'], ['moins', 'cinq'], ['plus', '5']]);
  assert.equal(suite.filter(([sorte]) => sorte !== 'plus').map(([, ligne]) => ligne).join('\n'), avant);
  assert.equal(suite.filter(([sorte]) => sorte !== 'moins').map(([, ligne]) => ligne).join('\n'), apres);
  assert.deepEqual(changements('', 'a'), [['moins', ''], ['plus', 'a']]);
  // De très longs textes ne se comparent pas ligne à ligne au milieu : tout part, tout arrive.
  const long = Array.from({ length: 400 }, (_, rang) => 'a' + rang).join('\n'),
    autre = Array.from({ length: 400 }, (_, rang) => 'b' + rang).join('\n');
  assert.equal(changements(long, autre).length, 800);
});

test('un rangement ouvert : chaque déplacement ; ceux qui n’ont pas bougé en gris, avec leur raison', () => {
  const moves = ['a', 'b', 'c', 'd'].map(nom => ({ from: nom + '.pdf', to: `2026/${nom}.pdf` })),
    range = resultat => lignes(lue({ genre: 'ecrit', resume: 'a.pdf → 2026/a.pdf (+3)' }, { moves }, resultat, { nom: 'move' }));
  assert.deepEqual(range('Moved all 4.'), ['a', 'b', 'c', 'd'].map(nom => ['', `${nom}.pdf → 2026/${nom}.pdf`]));
  assert.deepEqual(range('Moved 1 of 4. Skipped 3:\n- a.pdf -> 2026/a.pdf: destination already exists\n- b.pdf -> 2026/b.pdf: source not found\n- c.pdf -> 2026/c.pdf: in use by another program'), [
    ['discret', 'a.pdf → 2026/a.pdf : son nom est déjà pris'],
    ['discret', 'b.pdf → 2026/b.pdf : n’existe pas'],
    ['discret', 'c.pdf → 2026/c.pdf : n’a pas bougé'],
    ['', 'd.pdf → 2026/d.pdf'],
  ]);
  assert.deepEqual(range('Moved 1 of 4. Skipped 3:\n- a.pdf -> 2026/a.pdf: source not found\n… and 2 more skipped.').at(-1), ['discret', '2 de ces fichiers n’ont pas bougé non plus.']);
});

test('une recherche dans les fichiers : le nom de chaque fichier ressort ; un long contenu dit combien de lignes il reste', () => {
  assert.deepEqual(lignes(lue({ genre: 'cherche', resume: 'TODO' }, { pattern: 'TODO' }, 'src/a.rs:\n  12: // TODO\n\n[More than 100 matching lines. Narrow the pattern, add include, or raise limit.]')), [
    ['fort', 'src/a.rs:'],
    ['', '  12: // TODO'],
    ['discret', 'Plus de 100 lignes : la suite n’est pas montrée.'],
  ]);
  assert.deepEqual(lignes(lue({ genre: 'cherche', resume: '*.rs' }, {}, 'No files match *.rs in F:/x.')), [['discret', 'Aucun fichier.']]);
  const longue = lignes(lue({ genre: 'lit', resume: 'a.txt' }, {}, Array.from({ length: 1500 }, (_, rang) => `${rang + 1}: x`).join('\n')));
  assert.equal(longue.length, 401);
  assert.deepEqual(longue.at(-1)[1].replace(/\s/g, ' '), '1 100 lignes de plus.');
  // D'une commande, c'est la fin : là où elle dit ce qui a raté.
  const bavarde = lignes(lue({ genre: 'commande', resume: 'cargo build', issue: 'echec' }, { command: 'cargo build' }, Array.from({ length: 700 }, (_, rang) => (rang === 699 ? 'error: could not compile' : 'Compiling ' + rang)).join('\n')));
  assert.deepEqual([bavarde.length, bavarde[0][1], bavarde[1][1].replace(/\s/g, ' '), bavarde[2][1], bavarde.at(-1)], [402, '$ cargo build', '300 lignes avant.', 'Compiling 300', ['fort', 'error: could not compile']]);
});

test('les phrases qu’Axolithe ajoute pour le modèle se disent en français ; le reste est du contenu, laissé tel quel', () => {
  for (const [phrase, attendue] of [
    ['(End - 1 line in total)', '1 ligne'],
    ['(End - 14 entries in total)', '14 éléments'],
    ['(empty file)', 'Fichier vide.'],
    ['(empty directory)', 'Dossier vide.'],
    ['No matches for TODO in F:/x.', 'Aucune ligne trouvée.'],
    ['[More than 100 files match. Narrow the pattern or raise limit.]', 'Plus de 100 fichiers : la suite n’est pas montrée.'],
    ['[Pattern is not a valid regular expression; searched as literal text.]', 'Cherché tel quel.'],
    ['[Not searched, larger than 5 MB: a.log, b.log. Read them in sections with offset and limit.]', 'Pas cherché, trop gros : a.log, b.log.'],
    ['[lines 1001-4000 of 5000 cut (90 KB); full output saved to C:\\d\\tool_1a.txt]', 'Lignes 1001-4000 sur 5000 : pas montrées.'],
    ['[12 KB cut; full output saved to C:\\d\\tool_1a.txt]', '12 Ko pas montrés.'],
    ['[exit code unknown, 3.0 s]', 'arrêtée sans code de sortie'],
    ['[Command timed out after 120 s and was stopped. Pass a larger timeout (max 600000 ms) if it needs more time.]', 'Arrêtée au bout de 120 s.'],
    ['[2048 more bytes of output were not captured]', 'La suite n’a pas été gardée.'],
  ])
    assert.equal(phraseDite(phrase), attendue);
  for (const ligne of ['(End of file)', 'exit code 1', '[package]', 'const a = [1, 2];', '']) assert.equal(phraseDite(ligne), null, ligne);
});

test('une page du web : son titre et son texte ; ratée, sa raison puis l’erreur exacte', () => {
  const web = { adresse: 'https://docs.rs/reqwest', site: 'docs.rs', titre: 'reqwest - Rust', extrait: 'Début.' };
  assert.deepEqual(lue({ genre: 'lit', web }, { url: web.adresse }, 'URL: https://docs.rs/reqwest\nTitle: reqwest - Rust\n\n# reqwest\nUn client HTTP.'), [
    { sorte: 'page', titre: 'reqwest - Rust', adresse: web.adresse, blocs: [{ texte: 'reqwest', titre: true }, { texte: 'Un client HTTP.' }] },
  ]);
  // Son appel n'est pas gardé : le début du texte que l'étape a.
  assert.deepEqual(contenuDit(etapeLue({ genre: 'lit', ms: 1, resume: '', web }))[0].blocs, [{ texte: 'Début.' }]);
  const ratee = contenuDit(etapeLue({ genre: 'lit', ms: 1, web: { adresse: 'https://a.test/', site: 'a.test', erreur: 'Request failed with status code: 404 (Not Found)' } }));
  assert.deepEqual(ratee, [
    { sorte: 'prose', paragraphes: ['Page introuvable (404).'] },
    { sorte: 'journal', lignes: [['fort', 'Request failed with status code: 404 (Not Found)']] },
  ]);
});

test('une recherche sur le web : chaque site trouvé, avec ce que le modèle en a lu ; la limite gratuite d’Exa dit où mettre sa clé', () => {
  const resultats = [
    { adresse: 'https://caniuse.com/avif', site: 'caniuse.com', titre: 'AVIF image format' },
    { adresse: 'https://web.dev/avif', site: 'web.dev', titre: 'AVIF' },
  ];
  const rendu = '## [AVIF image format](https://caniuse.com/avif)\nPublished: 2024-01-01\nLe décodage AVIF.\n\n## [AVIF]( https://web.dev/avif )\nUn format.\n';
  assert.deepEqual([...extraitsDe(rendu)], [['https://caniuse.com/avif', 'Le décodage AVIF.'], ['https://web.dev/avif', 'Un format.']]);
  const [{ sorte, sites }] = lue({ genre: 'cherche', recherche: { requete: 'avif', resultats, finie: true } }, {}, rendu);
  assert.equal(sorte, 'sites');
  assert.deepEqual(sites.map(({ site, titre, blocs }) => [site, titre, blocs]), [
    ['caniuse.com', 'AVIF image format', [{ texte: 'Le décodage AVIF.' }]],
    ['web.dev', 'AVIF', [{ texte: 'Un format.' }]],
  ]);
  const refusee = erreur => contenuDit(etapeLue({ genre: 'cherche', ms: 1, recherche: { requete: 'x', erreur } }));
  assert.deepEqual(refusee('Web search rate limited: You’ve hit Exa’s free MCP rate limit.'), [{ sorte: 'cle' }]);
  assert.deepEqual(refusee('Web search request failed (HTTP 403)').map(bloc => bloc.sorte), ['prose', 'journal']);
});

test('ce qui ne s’ouvre pas, et ce qui est encore au serveur', () => {
  assert.deepEqual(contenuDit({ genre: 'commande', ms: 1, resume: 'rm a', issue: 'refuse' }), []);
  assert.deepEqual(contenuDit({ genre: 'genere', ms: 1, resume: 'Krea 2' }), []);
  assert.deepEqual(contenuDit({ genre: 'pense', ms: 1, resume: 'Jetée.' }), []);
  assert.deepEqual(contenuDit({ genre: 'pense', ms: 1, resume: '', texte: 'Un.\n\nDeux.' }), [{ sorte: 'prose', paragraphes: ['Un.', 'Deux.'] }]);
  assert.deepEqual(contenuDit({ genre: 'lit', ms: 1, resume: 'a.rs', appel: 'a7' }), [{ sorte: 'attente', appel: 'a7' }]);
});

test('le site d’une adresse, et pourquoi une page ou une recherche n’a pas abouti, en quelques mots', () => {
  assert.deepEqual([siteDe('https://WWW.Docs.rs/reqwest'), siteDe('pas une adresse')], ['docs.rs', '']);
  for (const [erreur, raison] of [
    ['Request failed with status code: 404 (Not Found)', 'Page introuvable (404)'],
    ['Request failed with status code: 500 (Internal Server Error)', 'Le site a répondu 500'],
    ['Request timed out after 30 s', 'Le site n’a pas répondu à temps'],
    ['Refused: this address is on this computer or its local network (192.168.1.1). Only public web addresses can be fetched.', 'Adresse de cet ordinateur ou de la maison'],
    ['The site answered with a bot check (HTTP 403): only a person…', 'Le site demande une vérification humaine'],
    ['the user did not allow this webfetch call (fetch). Do not retry it unchanged.', 'Refusée par vous'],
    ['Unsupported fetched file content type: application/pdf', 'Type de fichier non lu'],
    ['autre chose', 'Page non lue'],
    ['', ''],
    ['Web search rate limited (HTTP 429)', 'Limite gratuite d’Exa atteinte'],
    ['Web search authentication failed (HTTP 401)', 'Exa refuse cette connexion'],
    ['Web search request failed (HTTP 403)', 'Exa refuse cette connexion'],
    ['Web search request failed (HTTP 502)', 'Exa a répondu 502'],
    ['Web search failed: the search service answered in an unexpected form (tool web_search_exa not found)', 'Le service de recherche a changé : Axolithe doit être mis à jour'],
    ['Web search failed: Free tier limit reached', 'Exa n’a pas pu chercher'],
    ['web_search_exa request timed out', 'Exa n’a pas répondu à temps'],
    ['Unable to search the web: dns error', 'Exa injoignable'],
  ])
    assert.equal(raisonDite(erreur), raison, erreur);
});

test('le texte d’une page se lit : ses titres à part, son code en bloc, un lien par son texte, sans adresse ni entités', () => {
  assert.deepEqual(blocsDuTexte('# Titre\nUne ligne\nqui continue.\n\n```\nlet x = 1;\nlet y = 2;\n```\nFin.'), [
    { texte: 'Titre', titre: true },
    { texte: 'Une ligne qui continue.' },
    { code: true, texte: 'let x = 1;\nlet y = 2;' },
    { texte: 'Fin.' },
  ]);
  assert.deepEqual(blocsDuTexte(''), []);
  assert.deepEqual(blocsDuTexte('- [un](https://a.test/)\n- deux\nsuite'), [
    { texte: '• [un](https://a.test/)', element: true },
    { texte: '• deux', element: true },
    { texte: 'suite' },
  ]);
  // La ligne de la capture de Léo (21/12) : une page de DuckDuckGo.
  assert.deepEqual(
    enLigne('[GitHub - gefydev/spotifust: Lightweight Spotify client built from ...](https://duckduckgo.com/l/?uddg=https%3A%2F%2Fgithub.com%2Fgefydev%2Fspotifust&amp;rut=01f0553389)'),
    [{ texte: 'GitHub - gefydev/spotifust: Lightweight Spotify client built from ...' }],
  );
  assert.deepEqual(enLigne('Voir [Rust](https://en.wikipedia.org/wiki/Rust_(programming_language) "Rust – English") et Tom &amp; Jerry.'), [{ texte: 'Voir Rust et Tom & Jerry.' }]);
  assert.deepEqual(enLigne('Le **client** appelle `canvas.toBlob()` puis \\<b\\>.'), [{ texte: 'Le client appelle ' }, { texte: 'canvas.toBlob()', code: true }, { texte: ' puis <b>.' }]);
  assert.deepEqual(enLigne('![logo](/i.png) a * b * c'), [{ texte: 'logo a * b * c' }]);
});

test('un allègement : ce qui est gardé et retiré, sur la fenêtre du modèle ; rien n’est chiffré avant d’être su', t => {
  poserPage(t);
  assert.deepEqual([milliers(118_000), milliers(30_100)], ['118 k', '31 k']);
  assert.deepEqual([tailles({ avant: 118_000, apres: 31_000 }), tailles({ avant: 90_000 })], ['118 k → 31 k', '90 k']);
  assert.deepEqual(parts({ avant: 118_000, apres: 31_000, fenetre: 128_000 }), { garde: 31_000, retire: 87_000, reste: 10_000, fenetre: 128_000 });
  // Sans fenêtre connue : pas de maximum. Pendant un résumé : ce qui est gardé à coup sûr, le reste peut partir.
  assert.deepEqual(parts({ avant: 40_000, apres: 10_000 }), { garde: 10_000, retire: 30_000, reste: 0, fenetre: null });
  assert.deepEqual(parts({ avant: 90_000, sur: 30_000, fenetre: 120_000 }), { garde: 30_000, retire: 60_000, reste: 30_000, fenetre: 120_000 });
  const mots = bloc => bloc.querySelector('.jauge-mots').children.map(mot => mot.textContent),
    fini = jauge({ compact: { avant: 118_000, apres: 31_000, fenetre: 128_000, gardes: ['Vos 6 messages'], retires: ['3 lectures déjà relues'], resume: '## Goal\nExport WebP.' } });
  assert.deepEqual(mots(fini), ['31 k gardés', '87 k retirés', '128 k au plus']);
  assert.deepEqual([fini.querySelector('ul.gardes').textContent, fini.querySelector('ul.retires').textContent], ['Vos 6 messages', '3 lectures déjà relues']);
  // Le résumé écrit par le modèle se lit dessous, ses rubriques en titres.
  assert.deepEqual(fini.querySelectorAll('p').map(ligne => [ligne.className, ligne.textContent]), [['titre', 'Goal'], ['', 'Export WebP.']]);
  const enCours = jauge({ compact: { avant: 90_000 }, vivante: true });
  assert.deepEqual(mots(enCours), ['', '', '']);
  assert.ok(enCours.querySelector('canvas.filet'), 'ce qui part se voit partir');
});

test('un puits redit ne refait que ce qui a changé : votre sélection et votre place restent', t => {
  poserPage(t);
  const dedans = puits({});
  dedans.dire([{ sorte: 'journal', lignes: [['fort', '$ npm test'], ['', 'ok 1']] }]);
  const [journal] = dedans.element.children,
    [premiere, seconde] = journal.children;
  dedans.dire([{ sorte: 'journal', lignes: [['fort', '$ npm test'], ['', 'ok 1'], ['', 'ok 2']] }]);
  assert.equal(dedans.element.children[0], journal);
  assert.deepEqual([journal.children[0], journal.children[1]], [premiere, seconde]);
  assert.deepEqual(journal.children.map(ligne => [ligne.className, ligne.textContent]), [['fort', '$ npm test'], ['', 'ok 1'], ['', 'ok 2']]);
  // Vous lisez plus haut : le texte qui arrive ne vous descend pas ; en bas, il se suit.
  Object.assign(journal, { scrollHeight: 400, clientHeight: 100, scrollTop: 40 });
  dedans.dire([{ sorte: 'journal', lignes: [['fort', '$ npm test'], ['', 'ok 1'], ['', 'ok 2'], ['', 'ok 3']] }]);
  assert.equal(journal.scrollTop, 40);
  journal.scrollTop = 300;
  dedans.dire([{ sorte: 'journal', lignes: [['fort', '$ npm test'], ['', 'ok 1']] }]);
  assert.deepEqual([journal.scrollTop, journal.children.length], [400, 2]);
  // Un autre genre de contenu prend sa place ; ce qui n'est plus dit s'en va.
  dedans.dire([{ sorte: 'prose', paragraphes: ['Page introuvable (404).'] }, { sorte: 'journal', lignes: [['fort', 'x']] }]);
  assert.deepEqual(dedans.element.children.map(bloc => bloc.className), ['prose defile', 'journal defile']);
  dedans.dire([]);
  assert.equal(dedans.element.children.length, 0);
});

test('les sites trouvés : un clic montre le sien ; son icône vient d’Axolithe ; sans clé Exa, un lien mène aux Paramètres', async t => {
  poserPage(t);
  const demandes = [];
  let ouvert = 0;
  const dedans = puits({ iconeDuSite: async site => (demandes.push(site), site === 'web.dev' ? 'blob:web.dev' : null), ouvrirExa: () => ouvert++ }),
    site = (nom, titre, texte) => ({ site: nom, titre, adresse: `https://${nom}/`, blocs: blocsDuTexte(texte) });
  dedans.dire([{ sorte: 'sites', sites: [site('caniuse.com', 'AVIF image format', 'Le décodage `AVIF`.'), site('web.dev', 'AVIF', '## Un format\nLu.')] }]);
  const [rangee, texte] = dedans.element.children[0].children,
    [premier, second] = rangee.children;
  assert.deepEqual([rangee.getAttribute('aria-label'), premier.textContent, second.textContent], ['Sites trouvés par Exa', 'Ccaniuse.com', 'Wweb.dev']);
  assert.deepEqual([premier.getAttribute('aria-pressed'), second.getAttribute('aria-pressed'), texte.textContent], ['true', 'false', 'AVIF image formatLe décodage AVIF.']);
  assert.equal(texte.querySelector('code').textContent, 'AVIF');
  second.click();
  assert.deepEqual([premier.getAttribute('aria-pressed'), second.getAttribute('aria-pressed'), texte.textContent], ['false', 'true', 'AVIFUn formatLu.']);
  assert.deepEqual(texte.querySelectorAll('p').map(ligne => ligne.className), ['titre', 'titre', '']);
  await attendre();
  assert.deepEqual(demandes, ['caniuse.com', 'web.dev']);
  // Pas d'icône connue : son initiale reste.
  assert.equal(premier.querySelector('img'), null);
  assert.equal(second.querySelector('img').getAttribute('src'), 'blob:web.dev');
  dedans.dire([{ sorte: 'cle' }]);
  assert.match(dedans.element.textContent, /^Exa n’accepte plus de recherche gratuite pour le moment\. Une clé Exa lève cette limite : Paramètres, Cloud\.$/);
  dedans.element.querySelector('button').click();
  assert.equal(ouvert, 1);
});
