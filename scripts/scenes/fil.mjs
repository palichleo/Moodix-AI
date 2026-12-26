/** Étape 3, le fil du Chat : ce qu'Axolithe fait pendant une réponse, sa trace, son plan, ses sous-agents, sa réponse finie. */
import { conversation as garder, recharger } from './chat.mjs';

export const TOUR = 'essai',
  U = 'Améliore la page d’accueil et ajoute une galerie.';
const SITE = 'Le site vitrine';

// ---------- ce que la conversation garde
/** La seule conversation du serveur : celle de la situation. */
async function conversation(a, titre, messages, plus) {
  await a.poster('/api/history/clear', { confirm: true });
  return garder(a, titre, messages, plus);
}
let rang = 0;
/** Un appel du modèle et ce qu'il a rendu ; `etape` : ce que le serveur en a dit. */
const fait = (nom, args, resultat, etape) => {
  const id = `appel-${++rang}`;
  return { appel: { id, type: 'function', function: { name: nom, arguments: JSON.stringify(args) } }, resultat: { role: 'tool', tool_call_id: id, content: resultat }, etape: { ms: 200, ...etape } };
};
/** Un passage du modèle : ses mots, ses appels, leurs résultats. */
export const passage = (texte, faits = [], plus = {}) => {
  const { avant = [], ...reste } = plus;
  return [
    { role: 'assistant', content: texte, ...(faits.length ? { tool_calls: faits.map(un => un.appel) } : {}), etapes: [...avant, ...faits.map(un => un.etape)], ...reste },
    ...faits.map(un => un.resultat),
  ];
};
export const pensee = (texte, secondes) => ({ genre: 'pense', ms: secondes * 1000, resume: texte.split('\n')[0] });
const PENSEE = 'L’utilisateur veut un avis sur le site. Je commence par regarder la structure du dossier, puis je lis la page d’accueil et la feuille de style.\nIl faudra vérifier que le titre est bien lisible sur fond sombre, et que le logo a un texte alternatif.';
const LU = fait('read', { path: 'index.html' }, '1: <header class="hero">\n2:   <img src="images/logo.png">\n3:   <h1>Atelier Lumen</h1>\n4: </header>\n\n(End - 4 lines in total)', { genre: 'lit', resume: 'index.html' }),
  FEUILLE = fait('read', { path: 'src/style.css' }, '1: .hero h1 {\n2:   font-size: 2rem;\n3: }\n\n(End - 3 lines in total)', { genre: 'lit', resume: 'src/style.css' }),
  CHERCHE = fait('glob', { pattern: '**/*' }, 'index.html\nsrc/style.css\nimages/logo.png', { genre: 'cherche', resume: '**/*' }),
  ECRIT = fait('edit', { path: 'src/style.css', oldString: '.hero h1 {\n  font-size: 2rem;\n}', newString: '.hero h1 {\n  font-size: 4.5rem;\n  letter-spacing: -0.02em;\n}' }, 'Edited src/style.css (1 replacement)', { genre: 'ecrit', resume: 'src/style.css', plus: 2, moins: 1 }),
  BUILD = fait('shell', { command: 'npm run build' }, '> site-vitrine@1.2.0 build\n> node build.mjs\n\nImages : 12 sur 12\nTerminé en 17,8 s\n\n[exit code 0, 18.0 s]', { genre: 'commande', resume: 'npm run build', ms: 18_000, issue: 'fini' });
const DEBUT = [{ role: 'user', content: U }, ...passage('', [CHERCHE, LU, FEUILLE], { reasoning_content: PENSEE, avant: [pensee(PENSEE, 25)] })];
export const SUIVI = [...DEBUT, ...passage('Le titre est trop discret. Je l’agrandis, puis je vérifie que le site se construit.', [ECRIT])];
/** Les étapes que le serveur dit finies, telles que ces messages les gardent. */
const etapesDe = messages => messages.flatMap(message => message.etapes ?? []);

/** La conversation `messages` ouverte, avec une réponse que le serveur conduit encore : `tour`, son état. */
export async function enCours(a, messages, tour = {}, { titre = SITE, pendant } = {}) {
  await a.poster('/api/preferences', { saveHistory: true });
  const id = await conversation(a, titre, messages),
    vue = { id: TOUR, conversationId: id, etat: 'modele', texte: '', raisonnement: '', note: '', attente: null, creation: null, fin: null, etape: null, ms: 34_000, ...tour, etapes: [...etapesDe(messages), ...(tour.etapes ?? [])] };
  await a.remplacer('/api/tours?conversation=', { tour: vue });
  await a.remplacer(`/api/tours/${TOUR}`, vue);
  await pendant?.(id, vue);
  await ouvrir(a);
  return { id, vue, dire: evenement => a.dire(TOUR, id, evenement), etat: plus => a.dire(TOUR, id, { quoi: 'etat', etat: 'modele', tour: { ...vue, ...plus } }) };
}
/** La page relancée, puis la conversation la plus récente ouverte. */
export async function ouvrir(a, combien = 1) {
  await recharger(a);
  // La page revient d'elle-même à la conversation qu'elle montrait : l'accueil d'abord, puis la plus récente.
  await a.attendre(`document.querySelector('.resume-item, #messages > *')`, 12_000);
  await a.pause(500);
  if (await a.js(`document.querySelectorAll('#messages > *').length`)) await a.clic('.onglet-plus, [aria-label^="Nouvelle conversation"]');
  await a.attendre(`document.querySelector('.resume-item')?.checkVisibility()`, 8_000);
  await a.clic('.resume-item');
  await a.attendre(`document.querySelectorAll('#messages > *').length >= ${combien}`, 8_000);
  await a.souris(8, 400);
  await a.pause(500);
}
const LIMITE = 'Web search rate limited: the free limit of Exa is reached for now.';
/** Une réponse finie, telle que la conversation la garde ; `incomplete` : son dernier message attend dans la saisie. */
export async function finie(a, messages, titre = SITE, { incomplete = false } = {}) {
  await a.poster('/api/preferences', { saveHistory: true });
  await conversation(a, titre, messages, { incomplete });
  await ouvrir(a, 2);
}
const RANGE = 'Range les images du site.';
/** La même conversation dans le petit chat, par-dessus le Studio. */
export async function auPetitChat(a) {
  await a.clic('#studio-open');
  await a.pause(1500);
  await a.clic('#agent-open');
  await a.attendre(`document.body.dataset.chat === 'open'`, 4_000);
  await a.souris(8, 400);
  await a.pause(900);
}
/** La trace de la dernière réponse. */
const ouvrirLaTrace = async a => {
  await a.attendre(`document.querySelector('.message.assistant > .tete')`, 8_000);
  await a.js(`[...document.querySelectorAll('.message.assistant > .tete')].at(-1).click()`);
  await a.pause(500);
};
const RECHERCHE = { requete: 'galerie photo css grid responsive', finie: true, resultats: [
  { adresse: 'https://developer.mozilla.org/fr/docs/Web/CSS/CSS_grid_layout', site: 'developer.mozilla.org', titre: 'Grilles CSS', extrait: 'Le module CSS Grid Layout découpe une page en grandes régions, et place les éléments en rangées et en colonnes. Avec auto-fit et minmax, le nombre de colonnes suit la largeur sans media query.' },
  { adresse: 'https://css-tricks.com/complete-guide-css-grid-layout/', site: 'css-tricks.com', titre: 'Guide complet des grilles', extrait: 'Un tour des propriétés du conteneur, puis de celles des éléments.' },
  { adresse: 'https://web.dev/articles/one-line-layouts', site: 'web.dev', titre: 'Des galeries adaptatives', extrait: 'Réserver la place de chaque image évite les sauts pendant le chargement.' },
] };
/** Ce que l'outil en rend au modèle. */
const TROUVE = RECHERCHE.resultats.map(({ adresse, titre, extrait }) => `## [${titre}](${adresse})\n\n${extrait.replace('. Avec', '.\n\nAvec')}`).join('\n\n');
const PLAN = ['Lire la page d’accueil', 'Agrandir le titre', 'Ajouter une section Galerie avec le logo', 'Vérifier le rendu avec la commande de build'];
export const PLONG = ['Lire la page d’accueil', 'Agrandir le titre', 'Ajouter la galerie', 'Écrire build.mjs', 'Optimiser les images en AVIF et WebP', 'Ajouter le texte alternatif de chaque image', 'Créer la page Contact avec un formulaire', 'Vérifier le contraste de chaque bouton', 'Tester sur mobile, tablette et grand écran', 'Préparer le script de mise en ligne', 'Relire les textes avec le client', 'Mettre en ligne et vérifier les liens', 'Envoyer le récapitulatif au client'];
/** Un plan dont l'étape `ici` se fait. */
export const taches = (plan, ici) => plan.map((texte, i) => ({ texte, etat: i < ici ? 'faite' : i === ici ? 'en-cours' : 'a-faire' }));
/** Des sous-agents lancés : `[nom, tour ou résultat]`. Un tour : il travaille encore ; un texte : ce que l'appel a rendu. */
const VERIFICATIONS = 'Je confie quatre vérifications à des sous-agents.';
export const rendu = (id, etat, texte) => `<task id="${id}" state="${etat}">\n<task_${etat === 'completed' ? 'result' : 'error'}>\n${texte}\n</task_${etat === 'completed' ? 'result' : 'error'}>\n</task>`;
function delegues(mots, siens) {
  const lances = siens.map(([nom, suite, ms]) => ({ ...fait('task', { description: nom, prompt: `Vérifie : ${nom}.`, subagent_type: 'general' }, '', {}), suite, ms, id: crypto.randomUUID() }));
  return {
    messages: [
      { role: 'assistant', content: mots, tool_calls: lances.map(un => un.appel), etapes: [] },
      ...lances.filter(un => typeof un.suite === 'function').map(un => ({ ...un.resultat, content: un.suite(un.id) })),
    ],
    vus: lances.map(un => ({ conversationId: un.id, appel: un.appel.id, tour: typeof un.suite === 'function' ? null : { id: `tour-de-${un.id}`, etat: 'outil', ms: 9000, ...un.suite }, bilan: un.ms ? { ms: un.ms } : null })),
  };
}
/** La demande qu'un sous-agent fait passer par la conversation principale. */
export const ACCORD = {
  kind: 'accord',
  id: 'accord-1',
  genre: 'commande',
  qui: 'Préparer la mise en ligne',
  detail: 'mkdir -p images/2026 && mv images/*.png images/2026/',
  raison: 'commande',
  toujours: 'commande',
};
const FAIT = (etape, plus) => ({ etape: { ms: 1000, ...etape }, ...plus }),
  A_VENIR = FAIT({ genre: 'attend', resume: 'son tour' });
export async function avecSousAgents(a, mots, siens, tour = {}, ouverte = enCours) {
  const { messages, vus } = delegues(mots, siens);
  await a.remplacer('/api/sous-agents?conversation=', { sousAgents: vus });
  return { vus, ...(await ouverte(a, [...SUIVI, ...messages], { ms: 56_000, etat: 'outil', ...tour })) };
}
const GALERIE = [...SUIVI, { role: 'assistant', content: 'J’ajoute maintenant la galerie.', etapes: [] }];

export default {
  // Une longue réponse : la frise garde sa place, ses premiers traits sortent.
  longue: Object.assign(
    a => enCours(a, [...DEBUT, ...Array.from({ length: 60 }, () => passage('', [LU, ECRIT], { avant: [pensee('Je continue.', 3)] })).flat()], { ms: 512_000, etape: { genre: 'commande', resume: 'npm run build', ms: 7000 } }),
    { seule: true },
  ),
  pense: a => enCours(a, [{ role: 'user', content: U }], { ms: 4000, etape: { genre: 'pense', ms: 4000 }, raisonnement: 'Je commence par regarder la structure du dossier…' }),
  pensee: async a => {
    await enCours(a, [{ role: 'user', content: U }], { ms: 9000, etape: { genre: 'pense', ms: 9000 }, raisonnement: PENSEE });
    await ouvrirLaTrace(a);
    await a.js(`document.querySelector('.trace .ligne').click()`);
    await a.pause(400);
  },
  lit: a => enCours(a, [{ role: 'user', content: U }, ...passage('Je regarde d’abord comment le site est organisé.', [CHERCHE], { reasoning_content: PENSEE, avant: [pensee(PENSEE, 25)] })], { ms: 27_000, etape: { genre: 'lit', resume: 'index.html', ms: 300, appel: LU.appel.id } }),
  ecrit: a => enCours(a, [...DEBUT, { role: 'assistant', content: 'Le titre est trop discret. Je l’agrandis, puis je vérifie que le site se construit.', etapes: [] }], { ms: 29_000, etape: { genre: 'ecrit', resume: 'src/style.css', ms: 400 } }),
  lance: async a => {
    const { dire } = await enCours(a, SUIVI, { ms: 41_000, etape: { genre: 'commande', resume: 'npm run build', ms: 7000, appel: BUILD.appel.id, sortie: '> site-vitrine@1.2.0 build\n> node build.mjs\n\nLecture de 3 pages…\nindex.html      4,1 ko\ngalerie.html    2,8 ko\nImages : 12 sur 12\nÉcriture dans dist/\n' } });
    // Les vitesses d'un modèle local, dites avec chaque morceau.
    await dire({ quoi: 'morceau', morceau: { choices: [{ delta: {} }], timings: { prompt_n: 2400, prompt_ms: 1900, prompt_per_second: 1264, predicted_n: 90, predicted_ms: 2400, predicted_per_second: 37.4 } } });
  },
  echec: async a => {
    const rate = fait('shell', { command: 'npm run build' }, 'Error: Cannot find module \'F:\\Projets\\site-vitrine\\build.mjs\'\n\n[exit code 1, 1.0 s]', { genre: 'commande', resume: 'npm run build', ms: 1000, issue: 'echec', code: 1 });
    await enCours(a, [...SUIVI, ...passage('', [rate])], { ms: 37_000, etape: { genre: 'pense', ms: 3000 }, raisonnement: 'Le fichier build.mjs manque. Je l’écris, puis je relance.' });
    await ouvrirLaTrace(a);
  },
  refus: async a => {
    const refuse = fait('write', { path: 'F:\\Documents\\notes.md', content: '# Notes' }, 'The user refused this write.', { genre: 'ecrit', resume: 'F:\\Documents\\notes.md', issue: 'refuse' });
    await finie(a, [...SUIVI, ...passage('', [refuse]), { role: 'assistant', content: 'D’accord, je ne touche pas à ce fichier. Je garde les notes dans le dossier du site.', etapes: [], bilan: { ms: 41_000, lus: 912, ecrits: 63.4 } }]);
    await ouvrirLaTrace(a);
  },
  web: a => enCours(a, GALERIE, { ms: 45_000, etape: { genre: 'cherche', resume: RECHERCHE.requete, ms: 2000, recherche: { requete: RECHERCHE.requete } } }),
  webpage: async a => {
    const cherche = fait('websearch', { query: RECHERCHE.requete }, TROUVE, { genre: 'cherche', resume: RECHERCHE.requete, ms: 4000, recherche: RECHERCHE });
    await enCours(a, [...SUIVI, ...passage('J’ajoute maintenant la galerie.', [cherche])], { ms: 52_000, etape: { genre: 'pense', ms: 3000 }, raisonnement: 'La grille avec auto-fit suffit, sans script.' });
    await ouvrirLaTrace(a);
  },
  webvide: async a => {
    const vide = fait('websearch', { query: 'atelier lumen photographe nuit lyon' }, 'No results.', { genre: 'cherche', resume: 'atelier lumen photographe nuit lyon', ms: 2000, recherche: { requete: 'atelier lumen photographe nuit lyon', finie: true, resultats: [] } });
    await enCours(a, [...SUIVI, ...passage('', [vide])], { ms: 48_000, etape: { genre: 'cherche', resume: 'atelier lumen lyon', ms: 2000, recherche: { requete: 'atelier lumen lyon' } } });
    await ouvrirLaTrace(a);
  },
  webko: async a => {
    const refuse = fait('websearch', { query: RECHERCHE.requete }, `Error: ${LIMITE}`, { genre: 'cherche', resume: RECHERCHE.requete, ms: 1000, issue: 'echec', recherche: { requete: RECHERCHE.requete, erreur: LIMITE } });
    await enCours(a, [...SUIVI, ...passage('', [refuse])], { ms: 48_000, etape: { genre: 'pense', ms: 2000 }, raisonnement: 'Je fais sans : la grille CSS suffit.' });
    await ouvrirLaTrace(a);
  },
  plan: a => enCours(a, GALERIE, { ms: 45_000, taches: taches(PLAN, 2), etape: { genre: 'ecrit', resume: 'src/galerie.html', ms: 1000 } }),
  planlong: a =>
    enCours(a, [{ role: 'user', content: 'Prépare toute la mise en ligne du site.' }, ...DEBUT.slice(1), ...passage('Les quatre premières étapes sont faites. Je passe aux images.', [ECRIT, BUILD])], {
      ms: 192_000,
      taches: taches(PLONG, 4),
      etape: { genre: 'commande', resume: 'node images.mjs --avif --webp', ms: 5000 },
    }),
  compact: async a => {
    await enCours(a, [{ role: 'user', content: 'Continue le travail sur la galerie, on a beaucoup parlé.' }], { ms: 6000, etape: { genre: 'allege', ms: 4000, compact: { avant: 119_000, sur: 28_000, fenetre: 131_072 } } });
    await ouvrirLaTrace(a);
  },
  compactfin: async a => {
    await enCours(a, [{ role: 'user', content: 'Continue le travail sur la galerie, on a beaucoup parlé.' }], {
      ms: 21_000,
      etapes: [
        {
          genre: 'allege',
          ms: 14_000,
          compact: {
            avant: 119_000,
            apres: 32_000,
            fenetre: 131_072,
            gardes: ['Votre demande', 'Le plan en cours', 'Les 6 derniers échanges', 'src/galerie.html tel qu’il est'],
            retires: ['La lecture de index.html', 'La recherche « h1 »', 'La sortie de npm run build', 'Deux anciennes pensées'],
          },
        },
      ],
      etape: { genre: 'ecrit', resume: 'src/galerie.html', ms: 1000 },
    });
    await ouvrirLaTrace(a);
  },
  fini: a =>
    finie(a, [
      ...SUIVI,
      ...passage('', [BUILD]),
      { role: 'assistant', content: 'Le titre est plus grand, la galerie est en place et le site se construit. Il reste à ajouter vos photos dans `images/2026`.', etapes: [pensee('Tout est en place.', 2)], bilan: { ms: 108_000, lus: 915, ecrits: 64.2 } },
    ]),
  tracefin: async a => {
    await finie(a, [...SUIVI, ...passage('', [BUILD]), { role: 'assistant', content: 'Le titre est plus grand, la galerie est en place et le site se construit. Il reste à ajouter vos photos dans `images/2026`.', etapes: [], bilan: { ms: 108_000, lus: 915, ecrits: 64.2 } }]);
    await ouvrirLaTrace(a);
  },
  'r-texte': a =>
    finie(a, [
      { role: 'user', content: 'Regarde le site et dis-moi ce que tu en penses.' },
      ...DEBUT.slice(1),
      {
        role: 'assistant',
        content:
          'Le site est clair et se charge vite. Trois points méritent d’être repris, du plus visible au plus discret.\n\n## Ce que je changerais\n\n- Le titre est **trop petit** : 2rem sur un écran large se perd.\n- Le logo n’a pas de texte alternatif.\n- La galerie manque : la page s’arrête après l’en-tête.\n\n| Élément | Aujourd’hui | Proposé |\n|---|---|---|\n| Titre | 2rem | 4,5rem |\n| Logo | sans texte | « Atelier Lumen » |\n| Images | PNG | AVIF et WebP |\n\n```css\n.hero h1 {\n  font-size: 4.5rem;\n  letter-spacing: -0.02em;\n}\n```\n\n> La lumière d’abord, le reste ensuite.\n\nDites-moi si je commence par le titre, ou voyez [la documentation](https://developer.mozilla.org/).',
        etapes: [pensee('Je résume.', 3)],
        bilan: { ms: 52_000, lus: 880, ecrits: 61 },
      },
    ]),
  agents: a =>
    avecSousAgents(
      a,
      VERIFICATIONS,
      [
        ['Audit des couleurs', FAIT({ genre: 'lit', resume: 'src/style.css' })],
        ['Accessibilité du titre', FAIT({ genre: 'pense' }, { etat: 'modele' })],
        ['Images manquantes', A_VENIR],
        ['Préparer la mise en ligne', A_VENIR],
      ],
      { taches: taches(PLAN, 3) },
    ),
  agentsfin: a =>
    avecSousAgents(
      a,
      'Je confie cinq vérifications à des sous-agents.',
      [
        ['Accessibilité du titre', id => rendu(id, 'completed', 'Un seul h1, le h2 de la galerie suit'), 25_000],
        ['Images manquantes', id => rendu(id, 'error', 'Le dossier images/2025 n’existe pas'), 8000],
        ['Audit des couleurs', id => rendu(id, 'error', 'The user stopped this subagent.'), 12_000],
        ['Vérifier les liens', FAIT({ genre: 'lit', resume: 'galerie.html' })],
        ['Préparer la mise en ligne', FAIT({ genre: 'commande', resume: 'mkdir -p images/2026', accord: true }, { etat: 'attente' })],
      ],
      { taches: taches(PLAN, 3), etat: 'attente', etape: { genre: 'attend', resume: 'commande', accord: true, ms: 3000 }, attente: ACCORD },
    ),
  agentmsg: async a => {
    const { id, vus } = await avecSousAgents(a, VERIFICATIONS, [
      ['Accessibilité du titre', FAIT({ genre: 'lit', resume: 'galerie.html' })],
      ['Audit des couleurs', A_VENIR],
    ]);
    await a.dire(TOUR, id, { quoi: 'message-du-sous-agent', conversation: vus[0].conversationId, qui: 'Accessibilité du titre', texte: 'Le h1 est seul, mais la galerie n’a pas encore de h2 : je regarde la suite.' });
  },
  agentvue: async a => {
    const { vus } = await avecSousAgents(a, VERIFICATIONS, [['Accessibilité du titre', id => rendu(id, 'completed', 'La hiérarchie est correcte.'), 25_000]], {}, async (a, messages) => ({
      id: await finie(a, [...messages, { role: 'assistant', content: 'Les vérifications sont faites.', etapes: [], bilan: { ms: 91_000 } }]),
    }));
    await a.remplacer(`/api/history/${vus[0].conversationId}`, {
      id: vus[0].conversationId,
      messages: [
        { role: 'user', content: 'You are a subagent spawned by another session.\nVérifie : Accessibilité du titre.' },
        ...passage('', [LU, FEUILLE], { avant: [pensee('Je lis la page puis la feuille de style.', 4)] }),
        { role: 'assistant', content: 'La hiérarchie est correcte : un seul `h1`, et le `h2` de la galerie suit.', etapes: [pensee('Tout est en ordre.', 2)], bilan: { ms: 25_000 } },
      ],
    });
    await ouvrirLaTrace(a);
    await a.clic('.sous-agent .ligne');
    await a.pause(600);
  },
  imagelue: a => {
    const regarde = fait('read', { path: 'images/phare-nuit.png' }, 'Image read successfully', { genre: 'lit', resume: 'images/phare-nuit.png', ms: 2000 });
    return enCours(a, [{ role: 'user', content: 'Regarde phare-nuit.png et dis-moi ce qu’on y voit.' }], { ms: 5000, etape: { ...regarde.etape, appel: regarde.appel.id } }).then(() => ouvrirLaTrace(a));
  },
  revoit: async a => {
    await enCours(a, [{ role: 'user', content: U }], {
      ms: 6000,
      etapes: [{ genre: 'inconnu', resume: 'open_browser', ms: 100, issue: 'echec' }],
      etape: { genre: 'pense', resume: 'Je revois ma demande', ms: 2000 },
    });
    await ouvrirLaTrace(a);
  },
  studio2: async a => {
    await enCours(a, [{ role: 'user', content: RANGE }, ...passage('Je déplace les douze images.', [LU, FEUILLE], { avant: [pensee('Je regarde où sont les images.', 3)] })], {
      ms: 9000,
      etape: { genre: 'commande', resume: 'mkdir -p images/2026', ms: 2000, appel: 'appel-petit' },
    }, { titre: 'Le phare, de nuit' });
    await auPetitChat(a);
  },
  studio3: async a => {
    await finie(a, [
      { role: 'user', content: RANGE },
      ...passage('', [LU, fait('shell', { command: 'mkdir -p images/2026' }, '[exit code 0, 3.0 s]', { genre: 'commande', resume: 'mkdir -p images/2026', ms: 3000, issue: 'fini' })], { avant: [pensee('Je regarde où sont les images.', 3)] }),
      { role: 'assistant', content: 'Les douze images sont dans `images/2026`.', etapes: [pensee('C’est fait.', 1)], bilan: { ms: 22_000 } },
    ], 'Le phare, de nuit');
    await auPetitChat(a);
  },
  petittrace: async a => {
    await enCours(a, SUIVI, { ms: 41_000, etape: { genre: 'commande', resume: 'npm run build', ms: 7000, appel: BUILD.appel.id, sortie: '> site-vitrine@1.2.0 build\n> node build.mjs\n\nLecture de 3 pages…\nindex.html      4,1 ko\n' }, taches: taches(PLAN, 2) });
    await auPetitChat(a);
    await ouvrirLaTrace(a);
  },
  file: async a => {
    await enCours(a, SUIVI, { ms: 41_000, etape: { genre: 'commande', resume: 'npm run build', ms: 7000 } }, {
      pendant: id => a.remplacer('/api/arrivees', { arrivees: [{ id: 'arrivee-1', conversationId: id, message: { role: 'user', content: 'Garde aussi les anciens noms dans un fichier.' } }] }),
    });
  },
};
