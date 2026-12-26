/**
 * La mémoire à l'écran, dans les situations de sa maquette (notes/deuxieme-front/maquette-memoire) : la réflexion, les
 * Paramètres, la page « Mémoire » et la recherche dans ce qui a été dit. Ce que le serveur de la mémoire répond est
 * imité ici.
 */
import { recharger } from './chat.mjs';
import { passage, pensee } from './fil.mjs';

const PROJETS = ['Site vitrine', 'Le phare', 'Voyage au Japon'];
const ids = new Map();
const TITRES = ['Trouver un logo', 'Ranger les images', 'Mise en ligne', 'Le phare, de nuit', 'Trois lumières', 'Itinéraire de dix jours'];
const conversations = new Map();

const lire = (a, route) =>
  a.js(`fetch('/api/bootstrap?brief=1').then(r => r.json()).then(({ token }) => fetch('/api/' + ${JSON.stringify(route)}, { headers: { Authorization: 'Bearer ' + token } })).then(r => r.json())`);
async function projets(a) {
  const { projects: lus } = await lire(a, 'projects');
  for (const nom of PROJETS) {
    let un = lus.find(projet => projet.name === nom);
    if (!un) un = (await a.poster('/api/projects/save', { name: nom })).project;
    ids.set(nom, un.id);
  }
}
async function garder(a, titre, messages, projet) {
  const id = conversations.get(titre) ?? crypto.randomUUID();
  conversations.set(titre, id);
  await a.poster('/api/history/save', { id, messages, incomplete: false, projectId: ids.get(projet) ?? 'inbox' });
  await a.poster('/api/history/rename', { id, title: titre });
  // (Un serveur qui ne connaît pas encore les étapes de la mémoire ne les garde pas : la lecture les redit.)
  const lue = await lire(a, 'history/' + id);
  lue.messages.forEach((message, rang) => messages[rang].etapes && (message.etapes = messages[rang].etapes));
  await a.remplacer('/api/history/' + id, lue);
}

const annee = new Date().getFullYear();
const jour = (mois, quantieme) => new Date(annee, mois - 1, quantieme, 14).toISOString();
/** Les douze souvenirs de la maquette. */
const NOTES = [
  ['court', 'Préfère les réponses courtes.', 'partout', 'Site vitrine', 'Page d’accueil', 0, 'Et réponds plus court, en général.'],
  ['cartes', 'Travaille sur Windows, avec deux cartes graphiques.', 'partout', 'Site vitrine', 'Mise en ligne', jour(12, 3)],
  ['fichiers', 'Veut des noms de fichiers sans accents.', 'partout', 'Site vitrine', 'Ranger les images', jour(12, 2)],
  ['galerie', 'La galerie a quatre colonnes.', 'projet', 'Site vitrine', 'Page d’accueil', 1, 'Finalement, la galerie passe à quatre colonnes.'],
  ['vous', 'Le site vouvoie ses visiteurs.', 'projet', 'Site vitrine', 'Page d’accueil', 2, 'Sur ce site, on vouvoie toujours.'],
  ['accueil', 'Ne toucher qu’à la page d’accueil.', 'conversation', 'Site vitrine', 'Page d’accueil', 3, 'Aujourd’hui, on ne touche qu’à la page d’accueil.'],
  ['webp', 'Les images du site sont en WebP, 1 600 pixels de large au plus.', 'projet', 'Site vitrine', 'Ranger les images', jour(12, 2)],
  ['jeudi', 'La mise en ligne se fait le jeudi soir.', 'projet', 'Site vitrine', 'Mise en ligne', jour(11, 27)],
  ['langues', 'Le site est en français et en anglais.', 'projet', 'Site vitrine', 'Mise en ligne', jour(11, 20)],
  ['vertical', 'Toute la série est en vertical.', 'projet', 'Le phare', 'Le phare, de nuit', jour(11, 28)],
  ['rouge', 'Le phare est rouge et blanc.', 'projet', 'Le phare', 'Trois lumières', jour(11, 26)],
  ['avril', 'Le voyage dure dix jours, en avril.', 'projet', 'Voyage au Japon', 'Itinéraire de dix jours', jour(11, 9)],
];
const souvenirs = () =>
  NOTES.map(([id, texte, ou, projet, titre, le, dit]) => ({
    id,
    texte,
    ou,
    projet: ids.get(projet),
    conversation: conversations.get(titre),
    titre,
    dit: dit ?? texte,
    // (Les neufs datent de l'instant, dans l'ordre où la maquette les range.)
    le: typeof le === 'number' ? new Date(Date.now() - le * 1000).toISOString() : le,
    oublie: false,
  }));
const note = id => souvenirs().find(un => un.id === id);
const retient = (id, plus = {}) => ({ genre: 'retient', ms: 0, resume: note(id).texte, fait: plus.avant ? 'change' : 'retenu', souvenir: note(id), ...plus });
const rappelle = liste => ({ genre: 'rappelle', ms: 0, resume: `${liste.length} souvenirs`, souvenirs: liste.map(id => ({ id, texte: id === 'galerie' ? 'La galerie a trois colonnes.' : note(id).texte, ou: note(id).ou })) });
let rang = 0;
const fait = (nom, args, resultat, etape) => {
  const id = `memoire-${++rang}`;
  return { appel: { id, type: 'function', function: { name: nom, arguments: JSON.stringify(args) } }, resultat: { role: 'tool', tool_call_id: id, content: resultat }, etape: { ms: 200, ...etape } };
};
const P1 = 'Le titre actuel tutoie. Je le remplace par une phrase qui vouvoie, sans toucher aux autres pages.',
  P2 = 'La galerie est réglée dans la feuille de style. Je passe de trois à quatre colonnes.',
  P3 = 'Cette idée de logo vient d’une autre conversation. Je la cherche.';

/** « Page d’accueil » : deux réponses qui retiennent et changent. */
function accueil() {
  const titre = fait('edit', { path: 'index.html', oldString: '<h1>Salut, entre !</h1>', newString: '<h1>Bienvenue à l’Atelier Lumen</h1>' }, 'Edited index.html (1 replacement)', { genre: 'ecrit', resume: 'index.html', plus: 1, moins: 1 }),
    colonnes = fait('edit', { path: 'src/style.css', oldString: 'repeat(3, 1fr)', newString: 'repeat(4, 1fr)' }, 'Edited src/style.css (1 replacement)', { genre: 'ecrit', resume: 'src/style.css', plus: 1, moins: 1 });
  return [
    { role: 'user', content: 'Aujourd’hui, on ne touche qu’à la page d’accueil. Change son titre : sur ce site, on vouvoie toujours.' },
    ...passage('', [titre], { reasoning_content: P1, avant: [rappelle(['cartes', 'fichiers', 'galerie', 'webp', 'jeudi', 'langues']), pensee(P1, 4)] }),
    { role: 'assistant', content: 'Le nouveau titre est « Bienvenue à l’Atelier Lumen ». L’ancien tutoyait.', etapes: [retient('accueil'), retient('vous')], bilan: { ms: 9000, lus: 2140, ecrits: 74 } },
    { role: 'user', content: 'Finalement, la galerie passe à quatre colonnes. Et réponds plus court, en général.' },
    ...passage('', [colonnes], { reasoning_content: P2, avant: [pensee(P2, 2)] }),
    { role: 'assistant', content: 'Quatre colonnes, c’est en place.', etapes: [retient('galerie', { avant: 'La galerie a trois colonnes.' }), retient('court')], bilan: { ms: 5000, lus: 2210, ecrits: 81 } },
  ];
}
const PASSAGE = 'On garde la lampe vue de dessous, en un seul trait. Les deux autres idées faisaient trop enseigne.';
/** « Le logo » : il retrouve une ancienne conversation. */
function logo() {
  const trouvees = [
    { id: conversations.get('Trouver un logo'), titre: 'Trouver un logo', le: jour(10, 12), extrait: PASSAGE },
    { id: conversations.get('Ranger les images'), titre: 'Ranger les images', le: jour(12, 2), extrait: 'logo.png passe de 480 à 36 Ko, sans perte visible.' },
  ];
  const cherche = fait('grep', { pattern: 'logo idée automne' }, 'Trouver un logo', { genre: 'cherche', resume: 'logo idée automne', conversations: trouvees }),
    lu = fait('read', { path: 'conversation' }, PASSAGE, { genre: 'lit', resume: 'Trouver un logo', conversation: trouvees[0] });
  return [
    { role: 'user', content: 'Reprends l’idée de logo qu’on avait trouvée cet automne.' },
    ...passage('', [cherche, lu], { reasoning_content: P3, avant: [rappelle(['court', 'cartes', 'fichiers', 'vous', 'galerie', 'webp', 'jeudi', 'langues']), pensee(P3, 2)] }),
    { role: 'assistant', content: 'La voici, du 12 octobre : une lampe vue de dessous, en un seul trait. Je la dessine ?', bilan: { ms: 7000, lus: 2050, ecrits: 78 } },
  ];
}
const TROUVEES = () => [
  { conversation: conversations.get('Le logo'), extrait: [['Reprends l’idée de ', false], ['logo', true], [' qu’on avait trouvée cet automne.', false]] },
  { conversation: conversations.get('Trouver un logo'), extrait: [['Trois idées de ', false], ['logo', true], [' : une lampe vue de dessous, une fenêtre allumée, un trait', false]] },
  { conversation: conversations.get('Ranger les images'), extrait: [['Le fichier ', false], ['logo', true], ['.png passe de 480 à 36 Ko, sans perte visible.', false]] },
];

/** Tout ce que la situation demande : les projets, les anciennes conversations, puis `montree` (ouverte la dernière). */
async function poser(a, montree = 'Page d’accueil', memoire = {}) {
  await a.poster('/api/preferences', { saveHistory: true });
  await projets(a);
  await a.poster('/api/history/clear', { confirm: true });
  // (Les souvenirs et les messages les nomment : leurs identifiants d'abord.)
  for (const titre of [...TITRES, 'Page d’accueil', 'Le logo']) if (!conversations.has(titre)) conversations.set(titre, crypto.randomUUID());
  for (const titre of ['Ranger les images', 'Trouver un logo']) await garder(a, titre, [{ role: 'user', content: titre }, { role: 'assistant', content: 'Voilà.' }], 'Site vitrine');
  if (montree === 'Page d’accueil') {
    await garder(a, 'Le logo', logo(), 'Site vitrine');
    await garder(a, 'Page d’accueil', accueil(), 'Site vitrine');
  } else {
    await garder(a, 'Page d’accueil', accueil(), 'Site vitrine');
    await garder(a, 'Le logo', logo(), 'Site vitrine');
  }
  const lue = { allumee: true, possible: true, souvenirs: souvenirs(), ...memoire };
  for (const [route, ou] of [['memoire/deplacer', 'partout']]) await a.remplacer('/api/' + route, { souvenir: { ...note('vous'), ou } });
  await a.remplacer('/api/memoire/oublier', { souvenir: { ...note('vous'), oublie: true } });
  await a.remplacer('/api/memoire', lue);
  await a.remplacer('/api/history/search', { trouvees: TROUVEES() });
  await ouvrirLesOnglets(a, montree);
}
async function ouvrirDuPanneau(a, titre) {
  const nom = `[...document.querySelectorAll('.projets-corps .coupe')].find(nom => nom.textContent === ${JSON.stringify(titre)})`;
  await a.clic('#thread-pill');
  await a.attendre(nom, 8_000);
  await a.js(`${nom}.closest('button').click()`);
  await a.attendre(`document.querySelectorAll('#messages > *').length >= 2`, 8_000);
  await a.pause(400);
}
/** Les deux onglets de la maquette, « Page d’accueil » puis « Le logo » ; `montree` devant. */
async function ouvrirLesOnglets(a, montree) {
  await recharger(a);
  await ouvrirDuPanneau(a, 'Page d’accueil');
  await a.clic('.onglet-plus, [aria-label^="Nouvelle conversation"]');
  await ouvrirDuPanneau(a, 'Le logo');
  if (montree !== 'Le logo') await ouvrirDuPanneau(a, montree);
  await a.souris(8, 400);
  await a.pause(500);
}
const teteDe = (a, rang) => a.js(`document.querySelectorAll('.message.assistant > .tete')[${rang}].click()`);
const ligne = (a, objet) => a.js(`[...document.querySelectorAll('.etape > .ligne')].find(ligne => ligne.querySelector('.ligne-objet').textContent === ${JSON.stringify(objet)}).click()`);
/** Le haut du fil, comme les images de la maquette. */
const enHaut = a => a.js(`(() => { let e = document.querySelector('.message'); while (e && !(e.scrollHeight > e.clientHeight + 4 && /auto|scroll/.test(getComputedStyle(e).overflowY))) e = e.parentElement; if (e) e.scrollTop = 0; })()`);
async function deux(a) {
  await poser(a);
  await teteDe(a, 0);
  await teteDe(a, 1);
  await a.pause(400);
}
/** Les Paramètres sur « Moodix AI », au bloc « Mémoire ». */
async function parametres(a, memoire) {
  await poser(a, 'Page d’accueil', memoire);
  await a.clic('#settings-open');
  await a.attendre(`document.getElementById('settings').open`);
  await a.clic('#settings-tab-ai');
  await a.attendre(`document.getElementById('memoire-compte').textContent !== ''`);
  await a.js(`document.getElementById('memoire-compte').closest('.settings-block').scrollIntoView({ block: 'center' })`);
  await a.souris(8, 400);
  await a.pause(600);
}
async function liste(a, memoire) {
  await parametres(a, memoire);
  await a.clic('#memoire-ouvrir');
  await a.attendre(`document.querySelector('#memoire-liste section')`);
  await a.pause(600);
}

export default {
  fermee: a => poser(a),
  ouverte: async a => {
    await deux(a);
    await ligne(a, 'Le site vouvoie ses visiteurs.');
    await a.pause(400);
    await enHaut(a);
  },
  change: async a => {
    await poser(a);
    await teteDe(a, 1);
    await a.pause(300);
    await ligne(a, 'La galerie a quatre colonnes.');
    await a.pause(400);
  },
  rappel: async a => {
    await poser(a);
    await teteDe(a, 0);
    await a.pause(300);
    await ligne(a, '6 souvenirs');
    await a.pause(400);
    await enHaut(a);
  },
  retrouve: async a => {
    await poser(a, 'Le logo');
    await teteDe(a, 0);
    await a.pause(300);
    await ligne(a, 'vos conversations : logo, idée, automne');
    await a.pause(400);
  },
  reglages: a => parametres(a),
  liste: a => liste(a),
  menu: async a => {
    await liste(a);
    await a.clic('[data-souvenir="vous"] [data-role="gestes"]');
    await a.pause(400);
  },
  chercher: async a => {
    await poser(a);
    await a.clic('#thread-pill');
    await a.attendre(`document.querySelector('.projets .champ input')`);
    await a.js(`(() => { const saisie = document.querySelector('.projets .champ input'); saisie.value = 'logo'; saisie.dispatchEvent(new Event('input', { bubbles: true })); })()`);
    await a.attendre(`document.querySelector('.projets-extrait')`);
    await a.pause(500);
  },
  eteinte: a => parametres(a, { allumee: false }),
  sans: a => parametres(a, { allumee: false, possible: false }),
  // Éteinte, la page garde sa liste et le dit ; vide, elle le dit.
  'liste-eteinte': Object.assign(a => liste(a, { allumee: false }), { seule: true }),
  'liste-vide': Object.assign(
    async a => {
      await parametres(a, { souvenirs: [] });
      await a.clic('#memoire-ouvrir');
      await a.attendre(`document.querySelector('#memoire-liste .history-trash-empty')`);
      await a.pause(500);
    },
    { seule: true },
  ),
  'tout-oublier': Object.assign(
    async a => {
      await liste(a);
      await a.js(`document.querySelector('[data-role="tout"]').click()`);
      await a.pause(400);
    },
    { seule: true },
  ),
};
