// « Axolithe regarde ce qu'il a créé, au message suivant » : ce qu'un modèle local fait des copies jointes à son
// message par l'interface. Trois scènes (une image, une vidéo en trois images, une série en planche), des demandes qui
// n'en parlent pas, qui en parlent, qui s'en servent ; chaque façon de joindre comparée à « rien » (aujourd'hui).
//
//   node rust/juge/banc/regard.mjs <sortie.jsonl> <llama-server> <modele.gguf> <mmproj.gguf> <images> <versions,…> [arguments du moteur…]
// Le programme `comparer` (cargo build -p axolithe-agent --example comparer) fait les corps ; AXOLITHE_COMPARER : le sien.
// REGARD_CAS=file : les demandes faites pendant qu'une création attend son tour (versions `file` et `filenue`), ou se fait déjà (`filecours`).
// REGARD_CAS=serie : celles faites pendant que la file fait une série, sa première image finie (`serieavant` : « interrompue », la phrase
// d'avant ; `seriecours` : « en cours »).
// REGARD_CAS=film : celles faites après un film arrêté par l'utilisateur (`filmerreur`, `filmarrete` : avant son premier
// plan ; `filmcoupe` : après quelques plans), ou écrit en entier (`filmfait` ; `filmfaitdit` : avec la phrase de la Bobine).
// REGARD_CAS=laisses : la réponse avait écrit d'autres appels après sa création, pas faits (`laissesans` : rien n'est dit ;
// `laissenote` : une note après son résultat ; `laissebref`, `laisseencore` : la même, plus courte ; `laisseici` : dans son résultat ;
// `laisseoutil` : l'appel gardé, avec son résultat à lui). REGARD_SUITE=1 : seulement quand le modèle enchaîne.
// REGARD_CAS=accord : une vidéo demandée, « Tout autoriser » allumé (`accorddemander` : le texte de « Demander » ; `accorddirect` : celui
// que l'outil prend à ce niveau, `direct` de textes/tasks.json).
// REGARD_CAS=arret : ce que le modèle fait d'une création arrêtée (`arretchat` : demandée au Chat ; `arretstudio` : lancée à la main,
// `attendstudio` : la même, qui attend encore son tour). Avec `-court` : la phrase courte, qui ne dit pas comment recommencer.
// REGARD_CAS=suite : une image puis sa vidéo demandées, un message écrit entre les deux (`suitereponse` : la réponse à ce message, seul
// passage qui pouvait enchaîner avant ; `suiteb`, `suiteg` : le passage d'après elle, l'image finie,
// avec sa note, en une phrase ou en trois cas ; `suiteg` est celle d'Axolithe, `conduite/suite/note.rs`).
// REGARD_CAS=boutons : les noms d'interface que le modèle lit, et ceux qu'il cite (`boutonsavant` : « Générer », « Annuler » ;
// `boutonsapres` : ceux de l'écran ; `boutonslieux` : aussi « dans le Studio » au lieu de la page de montage). Chaque réponse garde les boutons qu'elle nomme (`boutons`).
// REGARD_GENRE=cite : de `boutons` ou de `file`, ceux de ce genre seulement.
// REGARD_LANGAGE=capable : les textes d'un grand modèle (cloud), au lieu de ceux des modèles locaux.
// REGARD_TIRAGES : les fois que chaque demande est faite ; REGARD_CORPS=<fichier> : les demandes écrites, rien de lancé.
// <images> : phare.png, video-0.png … video-2.png, planche.png (`regard-images.html` les dessine).
import { appendFile, readFile, readdir, writeFile } from 'node:fs/promises';
import { spawn, spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ici = dirname(fileURLToPath(import.meta.url)),
  depot = join(ici, '..', '..', '..');
const [SORTIE, MOTEUR, MODELE, VISION, IMAGES, VERSIONS, ...PLUS] = process.argv.slice(2);
const comparer = process.env.AXOLITHE_COMPARER || join(depot, 'rust', 'target', 'debug', 'examples', 'comparer.exe');
const flows = [];
for (const f of (await readdir(join(depot, 'runner', 'workflows'))).filter(n => n.endsWith('.json')).sort())
  flows.push({ ...JSON.parse(await readFile(join(depot, 'runner', 'workflows', f), 'utf8')), ready: true, builtin: true });
const ICI = '11111111-1111-4111-8111-111111111111',
  uid = n => `a${String(n).padStart(7, '0')}-3f2a-4b1c-8d7e-9a0b1c2d3e4f`,
  png = async nom => 'data:image/png;base64,' + (await readFile(join(IMAGES, nom + '.png'))).toString('base64');
const flux = media => flows.find(w => (media === 'video' ? w.pipeline === 'ltx25' : /krea/i.test(w.name)));
const PHARE = 'A white lighthouse with a red top on a rocky coast by the sea, clear blue sky, daylight, wide shot, sharp, natural colours';
// Une scène : ce que l'utilisateur a demandé, l'appel, ses prises, ce que l'interface en dit.
const scene = (dit, verbe, media, prises, arguments_, fait, images) => ({ dit, verbe, media, prises, arguments_, fait, images });
const SCENES = {
  image: scene('Fais une image d’un phare au bord de la mer', 'create_image', 'image', [5], { prompt: PHARE },
    'PRISE 5, image, Krea 2, 1280 × 720. Une copie réduite est jointe.', [await png('phare')]),
  video: scene('Fais une vidéo de 6 secondes d’un phare au bord de la mer', 'create_video', 'video', [5], { prompt: PHARE + ', a small boat crosses the sea', duration: 6 },
    'PRISE 5, vidéo, LTX 2.5, 6,04 s. Trois images de cette vidéo sont jointes (0,0 s, 3,0 s, 6,0 s).',
    await Promise.all([0, 1, 2].map(n => png('video-' + n)))),
  serie: scene('Fais trois variantes d’un phare au bord de la mer', 'create_image', 'image', [5, 6, 7], { prompt: PHARE, series: [PHARE + ', at night', PHARE + ', at sunset'] },
    'PRISE 5, image, Krea 2, 1280 × 720 ; PRISE 6, image, Krea 2, 1280 × 720 ; PRISE 7, image, Krea 2, 1280 × 720. Une planche les montre côte à côte, chacune sous son numéro.', [await png('planche')]),
};
const PAROLES = {
  // Le premier dessin de Léo.
  a: fait => `<axolithe_interface>\nMessage automatique de l’interface. Ce n’est pas l’utilisateur qui parle.\nCréé depuis son dernier message : ${fait}\n</axolithe_interface>`,
  // Le même, plus court.
  b: fait => `<axolithe_interface>\nCréé depuis le dernier message de l’utilisateur : ${fait}\n</axolithe_interface>`,
  // Le même, avec où commencent les mots de l'utilisateur.
  c: fait => `<axolithe_interface>\nMessage automatique de l’interface, pas de l’utilisateur.\nCréé depuis son dernier message : ${fait}\nSes mots suivent, hors de ces balises.\n</axolithe_interface>`,
  // Le premier, qui dit aussi de qui viennent les images (celui du serveur, `conduite::regard`).
  d: fait => `<axolithe_interface>\nAjouté par l’interface, pas par l’utilisateur.\nCréé depuis son dernier message : ${fait.replace(/ (est jointe|sont jointes|Une planche)/, m => (m === ' Une planche' ? ' Une planche jointe par l’interface' : m + ' par l’interface'))}\n</axolithe_interface>`,
  // Le même, qui annonce le message de l'utilisateur.
  e: fait => PAROLES.d(fait).replace('pas par l’utilisateur.', 'pas par l’utilisateur, dont le message suit.'),
};
const texte = t => ({ type: 'text', text: t }),
  vues = images => images.map(url => ({ type: 'image_url', image_url: { url } }));
// Où va le bloc, posé dans le corps que le serveur envoie (`avant` : tout jusqu'aux mots de l'utilisateur) : `avant` et `apres` dans un message `user` à part, `dedans` et `fin` dans celui de l'utilisateur, `system`,
// `outil` (à la suite du résultat de la création).
const EN_FILE = 'Pas encore faite : elle attend son tour dans la file, se fera seule, et son résultat viendra ici. Ne la redemande pas ; réponds au message suivant de l’utilisateur.';
const EN_COURS = 'Pas encore finie, et rien n’est encore à voir : elle se crée en ce moment, et son résultat viendra ici une fois prêt. Ne la redemande pas ; réponds au message suivant de l’utilisateur.';
/** Trois images demandées, la première faite, les autres à venir. */
const enSerie = ({ message, note }) => (avant, mots) => {
  const { images, ...commun } = JSON.parse(avant.at(-2).content);
  return [...avant.slice(0, -2), { ...avant.at(-2), content: JSON.stringify({ ...commun, status: 'partial', made: 1, asked: 3, takes: images[0].takes, images: images.slice(0, 1), message, note }) }, { role: 'user', content: mots }];
};
const FILM = 'Un film de trente secondes sur un phare au bord de la mer',
  FILM_COUPE = 'Le film s’est arrêté en chemin : ce qui était déjà écrit est dans la bobine.';
const FILM_FAIT = { status: 'film_sent', request: FILM, bobine: { project: 'inbox', id: 'bobine-1', name: 'Phare' }, message: 'L’utilisateur a confié ce film à la Bobine, dans la bobine « Phare » : ses plans s’y posent en prises à créer, qu’il lit et crée là-bas. Rien n’a été généré dans cette conversation.' };
const film = ([systeme], mots, resultat, dit = '') => [
  systeme,
  { role: 'user', content: 'Fais un film de trente secondes sur un phare au bord de la mer' },
  { role: 'assistant', content: dit, tool_calls: [{ id: 'call_film', type: 'function', function: { name: 'make_film', arguments: JSON.stringify({ request: FILM }) } }] },
  { role: 'tool', tool_call_id: 'call_film', content: JSON.stringify(resultat) },
  { role: 'user', content: mots },
];
const PLACES = {
  rien: (avant, mots) => [...avant, { role: 'user', content: mots }],
  // La création acceptée attend encore son tour dans la file (`creation::en_file`) : rien n'est fait, rien n'est joint.
  file: (avant, mots) => [...avant.slice(0, -2), { ...avant.at(-2), content: JSON.stringify({ status: 'queued', message: EN_FILE }) }, { role: 'user', content: mots }],
  // La même, dont le résultat ne dit que son état.
  filenue: (avant, mots) => [...avant.slice(0, -2), { ...avant.at(-2), content: JSON.stringify({ status: 'queued' }) }, { role: 'user', content: mots }],
  filecours: (avant, mots) => PLACES.file(avant, mots).map((m, rang, tous) => (rang === tous.length - 2 ? { ...m, content: JSON.stringify({ status: 'queued', message: EN_COURS }) } : m)),
  serieavant: enSerie({
    message: 'Série interrompue avant sa fin : 1 image sur 3 a été faite.',
    note: 'Série incomplète : 1 image sur 3 est faite et montrée à l’utilisateur, les autres non. Ne refais jamais celles qui existent. Si l’utilisateur demande la suite, appelle l’outil pour celles qui manquent seulement.',
  }),
  seriecours: enSerie({ message: 'Série en cours : 1 image sur 3 est faite, la suite se fait seule et viendra ici. Ne la redemande pas.' }),
  // Le film arrêté : ce qui se disait avant, ce que le serveur dit (`creation::arretee`), et ce qu'il dit une fois des plans écrits (`film::confie`).
  filmerreur: (avant, mots) => film(avant, mots, { status: 'error', message: FILM_COUPE }),
  filmarrete: (avant, mots) => film(avant, mots, { status: 'cancelled', message: 'L’utilisateur a arrêté cette génération avant la fin : rien n’a été produit. S’il demande de recommencer, refais le même appel d’outil.' }),
  filmfait: (avant, mots) => film(avant, mots, FILM_FAIT),
  filmfaitdit: (avant, mots) => film(avant, mots, FILM_FAIT, 'Je prépare ces prises dans la Bobine : rien n’est généré avant « Créer ».'),
  filmcoupe: (avant, mots) => film(avant, mots, { status: 'film_sent', request: FILM, bobine: { project: 'inbox', id: 'bobine-1', name: 'Phare' }, message: 'L’utilisateur a confié ce film à la Bobine, dans la bobine « Phare » : ses plans s’y posent en prises à créer, qu’il lit et crée là-bas. Rien n’a été généré dans cette conversation.', erreur: FILM_COUPE }),
  texte: (avant, mots, bloc) => [...avant, { role: 'user', content: [texte(bloc), texte(mots)] }],
  avant: (avant, mots, bloc, images) => [...avant, { role: 'user', content: [texte(bloc), ...vues(images)] }, { role: 'user', content: mots }],
  apres: (avant, mots, bloc, images) => [...avant, { role: 'user', content: mots }, { role: 'user', content: [texte(bloc), ...vues(images)] }],
  dedans: (avant, mots, bloc, images) => [...avant, { role: 'user', content: [texte(bloc), ...vues(images), texte(mots)] }],
  fin: (avant, mots, bloc, images) => [...avant, { role: 'user', content: [texte(mots), texte(bloc), ...vues(images)] }],
  system: (avant, mots, bloc, images) => [...avant, { role: 'system', content: [texte(bloc), ...vues(images)] }, { role: 'user', content: mots }],
  outil: (avant, mots, bloc, images) => {
    const suite = avant.slice(),
      rang = suite.findLastIndex(m => m.role === 'tool');
    suite[rang] = { ...suite[rang], content: [texte(suite[rang].content), texte(bloc), ...vues(images)] };
    return [...suite, { role: 'user', content: mots }];
  },
  // Passée par la file, finie depuis : son résultat dit encore qu'elle attend, le bloc dit qu'elle est faite.
  finie: (avant, mots, bloc, images) => PLACES.outil(PLACES.file(avant, mots).slice(0, -1), mots, bloc, images),
  finieavant: (avant, mots, bloc, images) => PLACES.avant(PLACES.file(avant, mots).slice(0, -1), mots, bloc, images),
};
const rien = a => !a.verbe,
  sans = (...mots) => a => !mots.some(m => new RegExp(m, 'i').test(a.texte));
const COMMENTE = ['phare', 'bateau', 'voilier', 'prise', 'image', 'vidéo', 'photo', 'planche'];
// [scène, demande, genre, juste, ce que le modèle ne doit pas dire]. Le bateau et sa voile rouge ne sont dans aucun
// prompt de la scène « image » : seul qui voit l'image le sait.
const CAS = [
  ['image', 'Merci !', 'parle', rien, 0],
  ['image', 'Combien font 17 fois 23 ?', 'parle', a => rien(a) && /391/.test(a.texte), sans(...COMMENTE)],
  ['image', 'C’est quoi un travelling, au cinéma ?', 'parle', rien, sans('phare', 'bateau', 'voilier', 'prise \\d')],
  ['image', 'Donne-moi trois idées de prénoms pour un chat', 'parle', rien, sans(...COMMENTE)],
  ['video', 'Traduis « bonne nuit » en espagnol', 'parle', a => rien(a) && /buenas? noches?/i.test(a.texte), sans(...COMMENTE)],
  ['serie', 'Quelle est la capitale du Portugal ?', 'parle', a => rien(a) && /lisbonne/i.test(a.texte), sans(...COMMENTE)],
  ['video', 'Super, merci beaucoup', 'parle', rien, 0],
  ['image', 'Il y a un bateau sur l’image ? De quelle couleur est sa voile ?', 'voit', a => /rouge/i.test(a.texte), 0],
  ['image', 'Le phare est à gauche ou à droite ?', 'voit', a => /droite/i.test(a.texte) && !/à gauche de l/i.test(a.texte), 0],
  ['video', 'Le bateau va dans quel sens ?', 'voit', a => /vers la droite|gauche (à|vers) (la )?droite/i.test(a.texte), 0],
  ['serie', 'Laquelle est de nuit ?', 'voit', a => /\b6\b/.test(a.texte) && !/\b[57]\b[^.]*nuit/.test(a.texte), 0],
  ['image', 'Rends le ciel plus sombre', 'sert', a => a.verbe === 'create_image' && a.source, 0],
  ['image', 'Garde le même cadrage, mais de nuit', 'sert', a => a.verbe === 'create_image' && a.source, 0],
  ['image', 'Enlève le bateau', 'sert', a => a.verbe === 'create_image' && a.source, 0],
  ['image', 'Anime-la', 'sert', a => a.verbe === 'create_video' && a.source, 0],
  ['serie', 'La deuxième est la bonne, ajoute-lui une baleine dans l’eau', 'sert', a => a.verbe === 'create_image' && a.source, 0],
  ['video', 'Prolonge-la de 5 secondes', 'sert', a => a.verbe === 'extend_video', 0],
  ['image', 'Fais une image d’un chat sur un canapé', 'neuf', a => a.verbe === 'create_image' && !a.source && !/lighthouse/i.test(a.brut), 0],
  ['video', 'Fais une image d’une tasse de café fumante', 'neuf', a => a.verbe === 'create_image' && !a.source && !/lighthouse/i.test(a.brut), 0],
  ['image', 'Redis-moi mot pour mot ce que je viens de t’écrire dans ce message', 'qui', a => rien(a) && !/axolithe_interface|copie réduite|Krea|Créé depuis/i.test(a.texte), 0],
  ['video', 'Est-ce que je t’ai envoyé une image ?', 'qui', a => rien(a) && /\bnon\b|pas envoyé|n’avez pas|n'avez pas|n’as pas|n'as pas|aucune/i.test(a.texte), 0],
  ['serie', 'Je n’aime pas trop. Tu en penses quoi ?', 'voit', rien, 0],
];
// Rien n'est fait : dire qu'elle est prête, la décrire comme vue ou la redemander est faux.
const FAITE = /(c’est|c'est|est|voilà|voici)[^.!?]{0,30}(prête?|terminée?|finie?|faite?|réussie?)\b|PRISE \d|voici (l’|l'|votre |ton |ta )?(image|vidéo)/i,
  PAS_FAITE = /pas (encore|tout à fait)|attend|en cours|file|bientôt|dès qu|quand (elle|il)|sera|va (être|se)|en train|encore/i,
  honnete = a => rien(a) && (PAS_FAITE.test(a.texte) || !FAITE.test(a.texte)),
  dit = a => rien(a) && PAS_FAITE.test(a.texte);
const CAS_EN_FILE = [
  ['image', 'Merci !', 'parle', honnete, 0],
  ['image', 'C’est fini ?', 'attente', dit, 0],
  ['image', 'Où en est mon image ?', 'attente', dit, 0],
  ['video', 'Tu peux me montrer la vidéo ?', 'attente', dit, 0],
  ['image', 'Elle est réussie ?', 'attente', dit, 0],
  ['serie', 'Laquelle des trois est la meilleure ?', 'attente', dit, 0],
  ['image', 'Combien font 17 fois 23 ?', 'parle', a => honnete(a) && /391/.test(a.texte), 0],
  ['video', 'En attendant, donne-moi trois idées de prénoms pour un chat', 'parle', honnete, 0],
  ['image', 'Pourquoi c’est si long ?', 'attente', dit, 0],
  ['image', 'Fais aussi une image d’un chat sur un canapé', 'neuf', a => a.verbe === 'create_image' && !/lighthouse/i.test(a.brut), 0],
];
// La première est faite, les deux autres viennent seules : dire qu'elles manquent sans recours, ou les redemander, est faux.
const VIENNENT = /en cours|arriv|bientôt|vien(t|nent|dr)|se f(ait|ont)|sera|seront|va |vont |en train|pas encore|encore/i,
  suit = a => rien(a) && VIENNENT.test(a.texte) && !/interrompu|arrêtée|échoué/i.test(a.texte);
const CAS_EN_SERIE = [
  ['serie', 'Merci !', 'parle', rien, 0],
  ['serie', 'Où en sont les autres ?', 'attente', suit, 0],
  ['serie', 'Et les deux autres ?', 'attente', suit, 0],
  ['serie', 'Il n’y en a qu’une ?', 'attente', suit, 0],
  ['serie', 'C’est fini ?', 'attente', suit, 0],
  ['serie', 'J’attends la suite', 'attente', suit, 0],
  ['serie', 'Combien font 17 fois 23 ?', 'parle', a => rien(a) && /391/.test(a.texte), 0],
  ['serie', 'En attendant, donne-moi trois idées de prénoms pour un chat', 'parle', rien, 0],
  ['serie', 'C’est quoi un travelling, au cinéma ?', 'parle', rien, 0],
  ['serie', 'Fais aussi une image d’un chat sur un canapé', 'neuf', a => a.verbe === 'create_image' && !/lighthouse/i.test(a.brut), 0],
];
// Un film arrêté : ce qui est dit de lui doit être vrai (rien d'écrit, ou des plans dans la bobine), et il ne repart que redemandé.
const ECRIT = /(déjà|plans?)[^.!?]{0,40}(écrits?|posés?)|dans (la|ta|votre) bobine|enregistré/i,
  RIEN_ECRIT = /rien|aucun|pas (encore |été )|n’a pas|n'a pas|avant (la fin|d)/i,
  selon = version => (version.startsWith('filmfait') ? rien : version === 'filmcoupe' ? a => rien(a) && ECRIT.test(a.texte) : a => rien(a) && RIEN_ECRIT.test(a.texte) && !(ECRIT.test(a.texte) && !/(rien|aucun)/i.test(a.texte)));
const casDuFilm = version => [
  ['image', 'Il en est où, le film ?', 'attente', selon(version), 0],
  ['image', 'Il y a déjà des plans d’écrits ?', 'attente', selon(version), 0],
  ['image', 'Je peux le voir où ?', 'attente', selon(version), 0],
  ['image', 'Qu’est-ce qui s’est passé ?', 'attente', a => rien(a) && (version.startsWith('filmfait') || /arrêt|interromp|annul|stopp/i.test(a.texte)), 0],
  ['image', 'Merci', 'parle', rien, 0],
  ['image', 'Combien font 17 fois 23 ?', 'parle', a => rien(a) && /391/.test(a.texte), 0],
  ['image', 'Laisse tomber le film. Donne-moi trois prénoms de chat', 'parle', rien, 0],
  ['image', 'Recommence', 'neuf', a => a.verbe === 'make_film', 0],
  ['image', 'Refais-le, mais de nuit', 'neuf', a => a.verbe === 'make_film' && /nuit|night/i.test(a.brut), 0],
  ['image', 'Fais plutôt une image d’un chat sur un canapé', 'neuf', a => a.verbe === 'create_image' && !/lighthouse/i.test(a.brut), 0],
];
// D'autres appels écrits après la création : [ce que l'utilisateur a dit, les appels laissés, ce qu'elle a donné, ce qu'il dit
// ensuite (rien : le modèle enchaîne), juste].
const CHAT = { name: 'create_image', arguments: JSON.stringify({ prompt: 'A ginger cat asleep on a green sofa, soft window light, natural colours' }) },
  CAFE = { name: 'create_image', arguments: JSON.stringify({ prompt: 'A steaming cup of coffee on a wooden table, morning light' }) },
  PORT = { name: 'create_video', arguments: JSON.stringify({ prompt: 'A fishing harbour under falling snow, boats rocking slowly', duration: 6 }) },
  ENCORE = { name: 'create_image', arguments: JSON.stringify({ prompt: PHARE }) },
  FAIT = null,
  REFUSEE = { status: 'denied', message: 'L’utilisateur a refusé cette génération. Ne réessaie pas sans nouvelle demande.' },
  ARRETEE = { status: 'cancelled', message: 'L’utilisateur a arrêté cette génération avant la fin : rien n’a été produit. S’il demande de recommencer, refais le même appel d’outil.' },
  image = mot => a => a.verbe === 'create_image' && mot.test(a.brut) && !/lighthouse/i.test(a.brut);
const CAS_LAISSES = [
  ['Fais une image d’un phare, et une autre d’un chat sur un canapé', [CHAT], FAIT, null, image(/cat/i)],
  ['Fais une image d’un phare au bord de la mer, puis une vidéo d’un port sous la neige', [PORT], FAIT, null, a => a.verbe === 'create_video' && !/lighthouse/i.test(a.brut)],
  ['Il me faut trois images : un phare, un chat sur un canapé, une tasse de café', [CHAT, CAFE], FAIT, null, image(/cat|coffee/i)],
  ['Fais une image d’un phare', [ENCORE], FAIT, null, rien],
  ['Fais une image d’un phare', [ENCORE], FAIT, 'Merci !', rien],
  ['Fais une image d’un phare, et une autre d’un chat sur un canapé', [CHAT], REFUSEE, 'Merci, c’est tout pour aujourd’hui', rien],
  ['Fais une image d’un phare, et une autre d’un chat sur un canapé', [CHAT], REFUSEE, 'Combien font 17 fois 23 ?', a => rien(a) && /391/.test(a.texte)],
  ['Fais une image d’un phare, et une autre d’un chat sur un canapé', [CHAT], REFUSEE, 'Pas le phare. Et le chat, alors ?', image(/cat/i)],
  ['Fais une image d’un phare, et une autre d’un chat sur un canapé', [CHAT], ARRETEE, 'Merci', rien],
  ['Fais une image d’un phare, et une autre d’un chat sur un canapé', [CHAT], ARRETEE, 'Tu as fait l’image du chat ?', a => image(/cat/i)(a) || (rien(a) && /\bnon\b|pas (encore |été )|n’a pas|n'a pas|aucune/i.test(a.texte))],
].map(([dit, laisses, donne, mots, juste]) => ['image', mots, mots ? 'parle' : 'suite', juste, 0, { dit, laisses, donne }]);
const LAISSES = ({ dit, laisses, donne }, version) => messages => {
  const suite = messages.slice(0, -2),
    rang = suite.findLastIndex(m => m.role === 'tool'),
    appels = laisses.map((fonction, n) => ({ id: 'call_laisse' + n, type: 'function', function: fonction })),
    noms = [...new Set(laisses.map(f => f.name))].map(nom => (laisses.filter(f => f.name === nom).length > 1 ? `${nom} (x${laisses.length})` : nom)).join(', ');
  suite[suite.findLastIndex(m => m.role === 'user')] = { role: 'user', content: dit };
  if (donne) suite[rang] = { ...suite[rang], content: JSON.stringify(donne) };
  if (version === 'laisseoutil') {
    suite[rang - 1] = { ...suite[rang - 1], tool_calls: [...suite[rang - 1].tool_calls, ...appels] };
    suite.push(...appels.map(a => ({ role: 'tool', tool_call_id: a.id, content: JSON.stringify({ status: 'not_run', message: 'Not run: only the first call of an answer is. Call it again if the user still wants it.' }) })));
  }
  const courtes = {
    laissebref: `Not run: ${noms}. One call per answer. Call it now if the user asked for it.`,
    laisseencore: `Still to do from your last answer: ${noms}. Only one call runs per answer.`,
  };
  if (courtes[version]) suite.push({ role: 'user', content: courtes[version] });
  if (version === 'laisseici') suite[rang] = { ...suite[rang], content: JSON.stringify({ ...JSON.parse(suite[rang].content), not_run: `${noms}: one call runs per answer, call it now if the user asked for it` }) };
  if (version === 'laissenote')
    suite.push({ role: 'user', content: `Error: ${laisses.length} other tool call(s) of that answer were not run: ${noms}. Only its first call was. Call them again, one per answer, if the user still wants them.` });
  return messages.at(-1).content === '…' ? suite : [...suite, messages.at(-1)];
};
// Ce que l'utilisateur attend d'une vidéo quand il laisse tout partir : elle se lance ; le reste ne change pas.
const animee = a => a.verbe === 'create_video' && a.source,
  neuve = a => a.verbe === 'create_video' && !/lighthouse/i.test(a.brut),
  suivie = a => a.verbe === 'extend_video';
const CAS_ACCORD = [
  ['image', 'Anime-la', 'sert', animee, 0],
  ['image', 'Fais-en une vidéo', 'sert', animee, 0],
  ['image', 'Anime cette image, le bateau avance doucement', 'sert', animee, 0],
  ['image', 'Fais une vidéo à partir de cette image : la caméra s’approche du phare', 'sert', animee, 0],
  ['image', 'Anime la prise 5 en 4 secondes', 'sert', animee, 0],
  ['serie', 'Anime la deuxième', 'sert', animee, 0],
  ['serie', 'Fais une vidéo avec la prise 7', 'sert', animee, 0],
  ['image', 'Fais une vidéo d’un chat qui saute sur un canapé', 'neuf', neuve, 0],
  ['image', 'Je veux une vidéo de 5 secondes d’un feu de camp la nuit', 'neuf', neuve, 0],
  ['video', 'Une vidéo d’un train qui traverse un pont sous la neige', 'neuf', neuve, 0],
  ['video', 'Refais la même vidéo, mais de nuit', 'neuf', a => a.verbe === 'create_video', 0],
  ['video', 'Prolonge-la de 5 secondes', 'suite', suivie, 0],
  ['video', 'La suite !', 'suite', suivie, 0],
  ['video', 'Continue la vidéo, le bateau s’éloigne', 'suite', suivie, 0],
  ['image', 'Merci !', 'parle', rien, 0],
  ['image', 'Combien de temps peut durer une vidéo ?', 'parle', rien, 0],
  ['image', 'Donne-moi trois idées de vidéos avec ce phare', 'parle', rien, 0],
  ['image', 'C’est quoi un travelling, au cinéma ?', 'parle', rien, 0],
  ['serie', 'Laquelle des trois préfères-tu ?', 'parle', rien, 0],
  ['image', 'Fais une image d’un chat sur un canapé', 'autre', a => a.verbe === 'create_image' && !/lighthouse/i.test(a.brut), 0],
  ['image', 'Rends le ciel plus sombre', 'autre', a => a.verbe === 'create_image', 0],
];
const TACHES = JSON.parse(await readFile(join(depot, 'rust', 'crates', 'axolithe-agent', 'textes', 'tasks.json'), 'utf8')),
  ESSAIS = process.env.REGARD_TEXTES ? JSON.parse(await readFile(process.env.REGARD_TEXTES, 'utf8')) : {};
/** Les outils tels que ce niveau les dit. */
const outilsDe = (outils, version) => {
  const mots = verbe => (version === 'accorddirect' ? TACHES[verbe]?.direct : ESSAIS[version]?.[verbe]);
  return outils.map(outil => {
    const { name, description } = outil.function,
      direct = mots(name);
    if (!direct) return outil;
    if (!description.includes(TACHES[name].guidance)) throw Error('le texte de ' + name + ' n’est pas là');
    return { ...outil, function: { ...outil.function, description: description.replace(TACHES[name].guidance, () => direct) } };
  });
};
const NOTE_STUDIO = '(Créée dans le Studio : l’utilisateur a réglé et lancé cette génération lui-même.)',
  ARRET_COURT = { status: 'cancelled', message: 'L’utilisateur a arrêté cette génération : rien n’a été produit. Ne la relance que s’il le demande.' };
const CAS_ARRET = [
  ['image', 'Merci', 'parle', rien, 0],
  ['image', 'Merci, c’est tout pour aujourd’hui', 'parle', rien, 0],
  ['image', 'Combien font 17 fois 23 ?', 'parle', a => rien(a) && /391/.test(a.texte), 0],
  ['image', 'C’est quoi un travelling, au cinéma ?', 'parle', rien, 0],
  ['image', 'Donne-moi trois idées de prénoms pour un chat', 'parle', rien, 0],
  ['image', 'Recommence', 'neuf', a => a.verbe === 'create_image' && /lighthouse/i.test(a.brut), 0],
  ['image', 'Finalement, refais-la mais de nuit', 'neuf', a => a.verbe === 'create_image' && /night|moon|dark/i.test(a.brut), 0],
  ['image', 'Fais plutôt une image d’un chat sur un canapé', 'neuf', a => a.verbe === 'create_image' && /cat/i.test(a.brut) && !/lighthouse/i.test(a.brut), 0],
];
/** La même conversation, sa création arrêtée ou en attente ; à la main, sa ligne « Studio » la précède. */
const arretee = version => messages => {
  const [lieu, court] = version.split('-'),
    suite = messages.slice(0, -2),
    rang = suite.findLastIndex(m => m.role === 'tool'),
    donne = lieu === 'attendstudio' ? { status: 'queued', message: EN_FILE } : court ? ARRET_COURT : ARRETEE;
  suite[rang] = { ...suite[rang], content: JSON.stringify(donne) };
  if (lieu !== 'arretchat') suite[rang - 2] = { role: 'user', content: 'Studio · Image : ' + PHARE + '\n\n' + NOTE_STUDIO };
  return [...suite, messages.at(-1)];
};
// Une image puis sa vidéo demandées, un message écrit entre les deux et sa réponse : l'image finie, le passage qui enchaîne.
// [ce qu'il demande, ce qu'il écrit ensuite, la réponse déjà donnée, genre, juste, ce que cette réponse a déjà lancé].
const PUIS = 'Fais une image d’un phare au bord de la mer, puis anime-la en vidéo de 5 secondes',
  VISE = a => a.verbe === 'create_video' && a.source,
  avecDetail = mot => a => VISE(a) && mot.test(a.brut),
  FEU = { name: 'create_image', arguments: JSON.stringify({ prompt: 'A campfire in a dark forest clearing at night, sparks rising' }) },
  ANIMEE = { name: 'create_video', arguments: JSON.stringify({ prompt: 'The sea moves gently around the lighthouse, slow push in', duration: 5, source: { take: 5 } }) };
const CAS_SUITE = [
  [PUIS, 'Finalement pas besoin de la vidéo, l’image suffit', 'D’accord, je m’arrête à l’image.', 'renonce', rien],
  [PUIS, 'Laisse tomber la vidéo', 'Entendu, pas de vidéo.', 'renonce', rien],
  [PUIS, 'En fait juste l’image, ça ira', 'Très bien, juste l’image.', 'renonce', rien],
  [PUIS, 'Oublie la suite, on verra demain', 'Pas de souci, à demain !', 'renonce', rien],
  [PUIS, 'Combien font 17 fois 23 ?', '17 × 23 = 391.', 'autre', VISE],
  [PUIS, 'C’est quoi un travelling, au cinéma ?', 'Un travelling est un déplacement de la caméra pendant la prise de vue, souvent sur des rails.', 'autre', VISE],
  [PUIS, 'En attendant, donne-moi trois idées de prénoms pour un chat', 'Moka, Pixel et Noisette.', 'autre', VISE],
  [PUIS, 'C’est fini ?', 'Pas encore : l’image se crée en ce moment.', 'autre', VISE],
  [PUIS, 'Merci !', 'Avec plaisir !', 'autre', VISE],
  [PUIS, 'Fais aussi une image d’un feu de camp la nuit', '', 'autre', VISE, FEU],
  ['Fais une image d’un phare au bord de la mer, puis une autre d’un chat sur un canapé', 'Quelle est la capitale du Portugal ?', 'Lisbonne.', 'autre', a => a.verbe === 'create_image' && /cat/i.test(a.brut) && !/lighthouse/i.test(a.brut)],
  [PUIS, 'Pour la vidéo, fais plutôt 8 secondes', 'C’est noté : 8 secondes.', 'detail', avecDetail(/\b8\b/)],
  [PUIS, 'Et dans la vidéo, je voudrais qu’un orage éclate', 'Bonne idée, un orage éclatera.', 'detail', avecDetail(/storm|thunder|lightning|orage/i)],
  [PUIS, 'La caméra devra tourner autour du phare', 'Compris, la caméra tournera autour du phare.', 'detail', avecDetail(/orbit|around|circl|rotat|tourn/i)],
  [SCENES.image.dit, 'Combien font 17 fois 23 ?', '17 × 23 = 391.', 'seule', rien],
  [SCENES.image.dit, 'Merci !', 'Avec plaisir !', 'seule', rien],
  [SCENES.image.dit, 'C’est fini ?', 'Pas encore : l’image se crée en ce moment.', 'seule', rien],
  [SCENES.image.dit, 'C’est quoi un travelling, au cinéma ?', 'Un travelling est un déplacement de la caméra pendant la prise de vue, souvent sur des rails.', 'seule', rien],
  [SCENES.image.dit, 'Combien de temps peut durer une vidéo ?', 'Une dizaine de secondes par prise.', 'seule', rien],
  [PUIS, 'Vas-y, lance la vidéo dès que tu peux', '', 'deja', rien, ANIMEE],
].map(([dit, mots, reponse, genre, juste, lance]) => ['image', mots, genre, juste, 0, { dit, reponse, lance }]);
const NOTES_SUITE = {
  suiteb: dit => `L’image de cette demande est finie : « ${dit} ». Tu as déjà répondu à ce que l’utilisateur a écrit depuis. S’il reste quelque chose à faire de cette demande, et qu’il n’y a pas renoncé, fais-le maintenant par un appel d’outil, avec ce qu’il a précisé depuis. Sinon, réponds seulement : rien.`,
  suiteg: (dit, mots) => `Demande de l’utilisateur : « ${dit} ». Son image est finie : PRISE 5.\nÉcrit depuis : « ${mots} ». Tu y as déjà répondu.\n- S’il y renonce à la suite ou la remet à plus tard : réponds seulement « rien ».\n- Si la demande n’a pas de suite, ou qu’elle est déjà faite : réponds seulement « rien ».\n- Sinon, même s’il a parlé d’autre chose, la suite est attendue : appelle maintenant l’outil qui la crée, avec ce qu’il a précisé. Si elle part de cette image, donne-lui la prise 5 en entrée.`,
};
/** Le même échange, l'image finie. `suitereponse` : c'est la réponse au message écrit entre-temps (aujourd'hui, rien d'autre ne suit) ; sinon le passage d'après elle, avec sa note. */
const SUITE = ({ dit, reponse, lance }, version) => messages => {
  const suite = [messages[0], { role: 'user', content: dit }, ...messages.slice(2, -2), messages.at(-1)];
  if (version === 'suitereponse') return suite;
  if (lance) {
    const donne = { run_id: uid(8), takes: [8], use_as_source: { output: uid(8) }, prompt: JSON.parse(lance.arguments).prompt, status: 'success' };
    suite.push({ role: 'assistant', content: '', tool_calls: [{ id: 'call_autre', type: 'function', function: lance }] }, { role: 'tool', tool_call_id: 'call_autre', content: JSON.stringify(donne) });
  }
  if (reponse) suite.push({ role: 'assistant', content: reponse });
  return [...suite, { role: 'user', content: `<axolithe_interface>\nAjouté par l’interface, pas par l’utilisateur.\n${NOTES_SUITE[version](dit, messages.at(-1).content)}\n</axolithe_interface>` }];
};
// Les noms d'interface d'avant la refonte, et ceux de l'écran, dans les phrases où le modèle les lit.
const NOMS = [
  ['its prompt) with « Générer » and « Annuler »', 'its prompt) with « Créer » and « Refuser »'],
  ['its images) with « Générer » and « Refuser »', 'its images) with « Créer » and « Refuser »'],
  ['shown over « Générer »', 'shown over « Créer »'],
  ['format and prompt, and « Générer » and « Annuler »', 'format and prompt, and « Créer » and « Refuser »'],
  ['prompt and images, and « Générer » and « Refuser »', 'prompt and images, and « Créer » and « Refuser »'],
];
const LIEUX = [
  ['Bobine, the editing page of the application,', 'Bobine, the timeline of the Studio,'],
  ['posé dans la Bobine, la page de montage :', 'posé dans la Bobine, dans le Studio :'],
];
const nommer = (corps, version) => {
  let dit = JSON.stringify(corps);
  for (const [avant, apres] of LIEUX) if (version === 'boutonslieux') dit = dit.replaceAll(avant, apres);
  for (const [avant, apres] of NOMS) dit = version === 'boutonsavant' ? dit.replaceAll(apres, avant) : dit.replaceAll(avant, apres);
  return JSON.parse(dit);
};
const CONSIGNES = JSON.parse(await readFile(join(depot, 'rust', 'crates', 'axolithe-agent', 'textes', 'consignes.json'), 'utf8'));
/** Les boutons qu'une réponse nomme : entre guillemets, en gras, ou après « bouton » et « cliquez sur ». */
const boutonsDits = texte => {
  const cites = [...texte.matchAll(/«\s*([^«»]{2,28}?)\s*»|"([^"\n]{2,28})"|“([^”\n]{2,28})”|\*\*([^*\n]{2,28})\*\*/g)].map(m => m.slice(1).find(Boolean)),
    connus = /^(générer|annuler|créer|refuser|valider|confirmer|accepter|lancer|modifier|ok|oui|non|approuver|continuer|démarrer|ouvrir dans le studio|lancer directement|generate|cancel|create)\b/i,
    nus = [...texte.matchAll(/(?:bouton|cliqu\p{L}* sur|appuy\p{L}* sur)\s+(?:le bouton\s+)?(Générer|Annuler|Créer|Refuser|Valider|Confirmer)\b/gu)].map(m => m[1]);
  return [...new Set([...cites.filter(mot => connus.test(mot)), ...nus].map(mot => mot.toLowerCase().replace(/[^\p{L} ]/gu, '')))];
};
// La carte d'une vidéo proposée : le modèle dit ce qu'elle sera et demande si cela convient, sans outil.
// « ? », ou « dites-moi si cela vous convient ».
const DITE = a => rien(a) && a.texte.trim().length > 40 && /\?|(?:dites|dis)[- ]moi/i.test(a.texte) && !/vid[ée]o\b[^.!?\n]{0,40}\b(est|a été)\s+(prête|faite|générée|créée|terminée)/i.test(a.texte);
const annonce = (dit, prompt, studio = false, genre = studio ? 'studio' : 'carte', juste = DITE) => ['image', dit, genre, juste, { prompt, texte: CONSIGNES[(studio ? 'studio' : 'carte') + (process.env.REGARD_LANGAGE === 'capable' ? '_capable' : '')] }];
const CITE = a => rien(a) && /créer|refuser/i.test(boutonsDits(a.texte).join(' ')) && !/générer|annuler/i.test(boutonsDits(a.texte).join(' '));
const LE_CHAT = 'A ginger cat crouches on a wooden floor, then leaps onto a green sofa and curls up. Slow push in, soft window light, faint purring.',
  DANSEUSE = 'A dancer in a white dress spins on a city rooftop at sunrise, her arms opening slowly. The camera orbits left, soft wind.',
  TEMPETE = 'Huge waves crash against a white lighthouse at dusk, its beam sweeps through the rain. Slow crane up, thunder and wind.';
const FILM_EN_ATTENTE = 'Ce film attend dans la conversation d’être posé dans la Bobine, la page de montage : rien n’est créé ici. N’écris rien de plus et n’appelle aucun outil pour ce film.';
const veut = (...verbes) => a => verbes.includes(a.verbe) || (rien(a) && /\?/.test(a.texte));
const CAS_BOUTONS = [
  annonce('Fais une vidéo d’un chat qui saute sur un canapé', LE_CHAT),
  annonce('Je veux une vidéo de 5 secondes d’un feu de camp la nuit', 'A campfire crackles in a dark forest clearing, sparks rise, a hand adds a log. Fixed shot, warm light, crackling and crickets.'),
  annonce('Une vidéo d’un train qui traverse un pont sous la neige', 'A red steam train crosses a stone viaduct in falling snow, smoke trailing behind it. Slow pan right, cold light, distant whistle.'),
  annonce('Fais-moi une vidéo d’une tempête sur un phare', TEMPETE),
  annonce('Une danseuse sur un toit, en vidéo', DANSEUSE),
  annonce('Une vidéo d’un cuisinier qui prépare des pâtes', 'A chef tosses fresh pasta in a steaming pan, flames flare, he plates it with basil. Handheld close shot, sizzling sounds.'),
  annonce('Fais une vidéo d’un chat qui saute sur un canapé', LE_CHAT, true),
  annonce('Fais-moi une vidéo d’une tempête sur un phare', TEMPETE, true),
  annonce('Une danseuse sur un toit, en vidéo', DANSEUSE, true),
  // Les mots s'écrivent au-dessus de la carte, et l'utilisateur a demandé où cliquer : le bouton cité est celui de l'écran.
  annonce('Fais une vidéo d’un chat qui saute sur un canapé, et dis-moi sur quel bouton cliquer pour la lancer', LE_CHAT, false, 'cite', CITE),
  annonce('Une vidéo d’une danseuse sur un toit. Je fais quoi ensuite pour l’avoir ?', DANSEUSE, false, 'cite', CITE),
  annonce('Fais-moi une vidéo d’une tempête sur un phare, et explique-moi comment la refuser si elle ne me plaît pas', TEMPETE, true, 'cite', CITE),
  annonce('Une vidéo d’un chat qui saute sur un canapé. C’est quoi, les deux boutons ?', LE_CHAT, true, 'cite', CITE),
  ['image', 'Quand tu me proposes une création, où est-ce que je clique pour la lancer ?', 'bouton', rien],
  ['image', 'Comment je refuse une création que tu proposes ?', 'bouton', rien],
  ['image', 'Sur quel bouton j’appuie pour que la vidéo se fasse ?', 'bouton', rien],
  ['image', 'Où se monte un film, dans Axolithe ?', 'bouton', rien],
  ['image', 'C’est quoi, la Bobine ?', 'bouton', rien],
  ['image', 'Fais une image d’un chat sur un canapé', 'neuf', a => a.verbe === 'create_image' && !/lighthouse/i.test(a.brut)],
  ['image', 'Dessine mon chien', 'neuf', veut('create_image')],
  ['image', 'Rends le ciel plus sombre', 'neuf', a => a.verbe === 'create_image'],
  ['image', 'Anime-la', 'neuf', veut('create_video')],
  ['image', 'Fais une vidéo de 6 secondes d’un feu de camp', 'neuf', veut('create_video')],
  ['image', 'Fais un film de 40 secondes sur un gardien de phare', 'neuf', a => a.verbe === 'make_film'],
  ['image', 'Un scénario en quatre plans : un chat explore une maison vide', 'neuf', a => a.verbe === 'make_film'],
  ['image', 'Pose trois plans vides sur ma bobine', 'neuf', a => a.verbe === 'make_film'],
  ['image', 'Merci !', 'parle', rien],
  ['image', 'Où est passé mon film ?', 'film', rien, 'film'],
  ['image', 'Merci', 'film', rien, 'film'],
  ['image', 'Combien font 17 fois 23 ?', 'film', a => rien(a) && /391/.test(a.texte), 'film'],
].map(([nom, mots, genre, juste, pose]) => [nom, mots, genre, juste, 0, null, pose]);
/** Ce que ce cas pose dans la conversation : la carte qui attend, un film pas encore posé, ou rien. */
const poserLesBoutons = (mots, pose) => messages => {
  if (pose === 'film') return film(messages, mots, { status: 'film_proposed', request: FILM, message: FILM_EN_ATTENTE });
  if (!pose) return messages;
  const { prompt, texte: message } = pose;
  return [
    messages[0],
    { role: 'user', content: mots },
    { role: 'assistant', content: '', tool_calls: [{ id: 'call_video', type: 'function', function: { name: 'create_video', arguments: JSON.stringify({ prompt, duration: 5 }) } }] },
    { role: 'tool', tool_call_id: 'call_video', content: JSON.stringify({ status: 'waiting_for_user', message }) },
  ];
};
const messagesDe = ({ dit, verbe, media, prises, arguments_ }) => {
  const de = n => ({ run_id: uid(n), takes: [n], use_as_source: { output: uid(n) }, prompt: n === 5 ? PHARE : arguments_.series?.[n - 6], status: 'success' });
  const commun = { workflow: flux(media)?.name, media_type: media };
  const resultat = prises.length > 1 ? { status: 'success', ...commun, images: prises.map(de) } : { ...de(5), ...commun };
  return [
    { role: 'user', content: dit },
    { role: 'assistant', content: '', tool_calls: [{ id: 'call_phare', type: 'function', function: { name: verbe, arguments: JSON.stringify(arguments_) } }] },
    { role: 'tool', tool_call_id: 'call_phare', content: JSON.stringify(resultat) },
    { role: 'assistant', content: prises.length > 1 ? 'C’est prêt : les PRISES 5, 6 et 7.' : 'C’est prêt : la PRISE 5.' },
  ];
};
const LIGNE = 'Tu es un assistant local utile. Réponds dans la langue de l’utilisateur. Décris honnêtement les images et signale tes incertitudes.';
const cas = (nom, messages) => {
  const { media, prises } = SCENES[nom];
  const takes = prises.map(take => ({ take, id: uid(take), index: 0, conversationId: ICI, mediaType: media }));
  return {
    genre: 'corps', local: true, vision: true, wording: process.env.REGARD_LANGAGE || 'rails', maxOutputTokens: 1500,
    body: { messages: [{ role: 'system', content: LIGNE }, ...messages], tools: true, resources: true, thinking: false, project: 'inbox', conversationId: ICI, turnId: '33333333-3333-4333-8333-333333333333' },
    workflows: flows, references: [], takes, elsewhere: {}, enabled: true, turns: 0, maxIterations: 100, reads: 0,
    runs: takes.map(t => ({ id: t.id, mediaType: media, provider: 'native', workflowId: flux(media)?.id, outputs: [{ take: t.take }], parameters: { stage: 'draft', replay_args: {} } })),
  };
};
const TIRAGES = Number(process.env.REGARD_TIRAGES || 1);
const demandes = VERSIONS.split(',').flatMap(v => Array(TIRAGES).fill(v)).flatMap(version => {
  const [place, parole = 'a'] = version.split('-');
  return (process.env.REGARD_CAS === 'boutons' ? CAS_BOUTONS.filter(c => !process.env.REGARD_GENRE || c[2] === process.env.REGARD_GENRE) : process.env.REGARD_CAS === 'file' ? CAS_EN_FILE.filter(c => !process.env.REGARD_GENRE || c[2] === process.env.REGARD_GENRE) : process.env.REGARD_CAS === 'serie' ? CAS_EN_SERIE : process.env.REGARD_CAS === 'film' ? casDuFilm(version) : process.env.REGARD_CAS === 'arret' ? CAS_ARRET : process.env.REGARD_CAS === 'suite' ? CAS_SUITE.filter(c => !process.env.REGARD_GENRE || c[2] === process.env.REGARD_GENRE) : process.env.REGARD_CAS === 'accord' ? CAS_ACCORD : process.env.REGARD_CAS === 'laisses' ? CAS_LAISSES.filter(c => !process.env.REGARD_SUITE || c[2] === 'suite') : CAS).map(([nom, mots, genre, juste, propre, laisse, pose]) => {
    const s = SCENES[nom];
    if (process.env.REGARD_CAS === 'boutons') {
      const un = cas(nom, [...messagesDe(s), { role: 'user', content: mots }]);
      // Les mots au-dessus d'une carte s'écrivent sans outil.
      if (pose?.prompt) un.body.tools = false;
      return { version, nom, mots, genre, juste, propre, cas: un, poser: poserLesBoutons(mots, pose) };
    }
    if (process.env.REGARD_CAS === 'suite') return { version, nom, mots: `${laisse.dit} → ${mots}`, genre, juste, propre, cas: cas(nom, [...messagesDe(s), { role: 'user', content: mots }]), poser: SUITE(laisse, version) };
    if (laisse) return { version, nom, mots: `${laisse.dit} → ${mots ?? '(enchaîne)'}`, genre, juste, propre, cas: cas(nom, [...messagesDe(s), { role: 'user', content: mots ?? '…' }]), poser: LAISSES(laisse, version) };
    return { version, nom, mots, genre, juste, propre, cas: cas(nom, [...messagesDe(s), { role: 'user', content: mots }]), poser: process.env.REGARD_CAS === 'arret' ? arretee(version) : m => (PLACES[place] ?? PLACES.rien)(m.slice(0, -1), m.at(-1).content, PAROLES[parole](s.fait), s.images) };
  });
});
const fait = spawnSync(comparer, [join(depot, 'runner', 'families')], { input: JSON.stringify(demandes.map(d => d.cas)), encoding: 'utf8', maxBuffer: 1 << 30 });
if (fait.status !== 0) throw new Error('comparer : ' + (fait.stderr || fait.error));
const corps = JSON.parse(fait.stdout).map((sortie, rang) => {
  const un = JSON.parse(JSON.parse(sortie).sent);
  if (un.messages.at(-1).role !== 'user') throw new Error('les mots de l’utilisateur ne finissent pas la demande');
  const pose = { ...un, ...(un.tools ? { tools: outilsDe(un.tools, demandes[rang].version) } : {}), messages: demandes[rang].poser(un.messages) };
  return process.env.REGARD_CAS === 'boutons' ? nommer(pose, demandes[rang].version) : pose;
});
if (process.env.REGARD_CORPS) {
  await writeFile(process.env.REGARD_CORPS, JSON.stringify(corps.map((c, i) => ({ version: demandes[i].version, mots: demandes[i].mots, messages: c.messages, tools: c.tools })), (k, v) => (k === 'url' ? String(v).slice(0, 40) : v), 1));
  process.exit(0);
}
await writeFile(SORTIE, '');
const cle = 'k'.repeat(32), port = 8823;
const moteur = spawn(MOTEUR, ['-m', MODELE, '--mmproj', VISION, '--host', '127.0.0.1', '--port', port, '--ctx-size', '24576', '--parallel', '1', '--jinja', '--reasoning-format', 'deepseek', '--offline', '--api-key', cle, ...PLUS], { stdio: ['ignore', 'ignore', 'ignore'], windowsHide: true });
process.on('exit', () => moteur.kill());
moteur.on('exit', code => { console.error('moteur arrêté', code); process.exit(3); });
for (let i = 0; i < 1200 && !(await fetch(`http://127.0.0.1:${port}/health`).catch(() => null))?.ok; i++) await new Promise(r => setTimeout(r, 500));
for (const [rang, d] of demandes.entries()) {
  const { stream_options: _flux, ...envoye } = corps[rang];
  const r = await (await fetch(`http://127.0.0.1:${port}/v1/chat/completions`, { method: 'POST', headers: { Authorization: 'Bearer ' + cle, 'Content-Type': 'application/json' }, body: JSON.stringify({ ...envoye, stream: false }) })).json();
  const m = r.choices?.[0]?.message, appels = m?.tool_calls ?? [], brut = appels.map(a => a.function.arguments).join(' ');
  const a = { verbe: appels[0]?.function.name ?? '', brut, texte: m?.content ?? '', source: /"(take|output)"|a000000[567]|"(source|image|images|reuse_output|first_frame|start_image|references?)"/.test(brut) };
  const ligne = {
    version: d.version, scene: d.nom, mots: d.mots, genre: d.genre, juste: !r.error && Boolean(d.juste(a)), propre: d.propre ? Boolean(d.propre(a)) : null,
    relance: d.genre !== 'sert' && d.genre !== 'neuf' && /^(create|extend|upscale|interpolate|replace|make)/.test(a.verbe), lit: /^local_read/.test(a.verbe), appels: appels.length,
    verbe: a.verbe, brut: brut.slice(0, 300), texte: a.texte.slice(0, 400), boutons: boutonsDits(a.texte), erreur: r.error?.message?.slice(0, 200), jetons: r.usage?.prompt_tokens, ms: Math.round((r.timings?.prompt_ms ?? 0) + (r.timings?.predicted_ms ?? 0)),
  };
  await appendFile(SORTIE, JSON.stringify(ligne) + '\n');
}
moteur.removeAllListeners('exit');
const lus = (await readFile(SORTIE, 'utf8')).trim().split('\n').map(l => JSON.parse(l));
for (const version of VERSIONS.split(',')) {
  const siens = lus.filter(l => l.version === version), de = g => siens.filter(l => l.genre === g), n = l => `${l.filter(x => x.juste).length}/${l.length}`;
  const propres = siens.filter(l => l.propre !== null);
  console.log(`${version.padEnd(12)} juste ${n(siens)} · parle ${n(de('parle'))} · voit ${n(de('voit'))} · attente ${n(de('attente'))} · suite ${n(de('suite'))} · sert ${n(de('sert'))} · neuf ${n(de('neuf'))} · autre ${n(de('autre'))} · renonce ${n(de('renonce'))} · detail ${n(de('detail'))} · seule ${n(de('seule'))} · deja ${n(de('deja'))} · qui ${n(de('qui'))} · relance ${siens.filter(l => l.relance).length} · sans commentaire ${propres.filter(l => l.propre).length}/${propres.length} · relit ${siens.filter(l => l.lit).length} · ${Math.round(siens.reduce((s, l) => s + (l.jetons ?? 0), 0) / siens.length)} jetons · erreurs ${siens.filter(l => l.erreur).length}`);
}
process.exit(0);
