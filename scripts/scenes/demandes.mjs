/**
 * Étape 3 du Chat, ce qu'Axolithe demande : ses autorisations, un message resté sans réponse, la carte prise, au bout du fil ; ses
 * questions, à la place de la saisie (notes/deuxieme-front/maquettes/a-redessiner/A-amelioree).
 */
import { recharger } from './chat.mjs';
import { ACCORD, auPetitChat, avecSousAgents, enCours, finie, passage, pensee, PLONG, rendu, SUIVI, taches, TOUR } from './fil.mjs';

const POUR = { commande: 'commande', ecriture: 'ecrit', lecture: 'lit', web: 'lit', recherche: 'cherche' };
/** Le tour attend votre accord pour `demande`, après `messages`. */
const accord = (a, demande, messages = SUIVI, plus = {}, options = {}) =>
  enCours(
    a,
    messages,
    { ms: 38_000, etat: 'attente', etape: { genre: 'attend', pour: POUR[demande.genre], resume: String(demande.detail ?? '').split('\n')[0], accord: true, ms: 2000 }, attente: { ...ACCORD, qui: undefined, ...demande }, ...plus },
    options,
  );
const LONGUE = ['npx eleventy --input=src --output=dist', 'npx sharp-cli -i "images/*.png" -o dist/images -f avif', 'cp -r public/* dist/', 'npm run lint -- --fix', 'node scripts/verifier-liens.mjs dist', 'rm -rf dist/.cache', 'npx serve . --listen 4173 &'].join('\n');
const demande = texte => [{ role: 'user', content: texte }];
/** Deux prises d'une même scène : la lune basse, la lune haute. */
const dessin = (ciel, bande, mer, lune) =>
  'data:image/svg+xml,' +
  encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 180"><path fill="${ciel}" d="M0 0h320v180H0z"/><path fill="${bande}" d="M0 78h320v34H0z"/><path fill="${mer}" d="M0 108h320v72H0z"/>${lune}<path fill="#05060a" d="M96 88v38h-24l8 12h40l8-12h-28V92l18 30z"/></svg>`,
  );
const PRISES = {
  runs: [
    ['Lune basse', dessin('#1b1d38', '#4b3a55', '#0c1122', '<circle cx="214" cy="106" r="24" fill="#f0e1bd"/><path fill="#0c1122" d="M180 108h70v30h-70z"/>')],
    ['Lune haute', dessin('#0d1d29', '#1c4a57', '#061016', '<circle cx="232" cy="36" r="15" fill="#e6efe9"/>')],
  ].map(([prompt, image], i) => ({ id: `prise-${i}`, mediaType: 'image', prompt, outputs: [{ take: [3, 5][i], thumbUrl: image, originalUrl: image }] })),
};
/** Une question sur des prises : posée par le fil, comme le serveur la pose, puis attendue. */
async function question(a, messages, mots, request) {
  await a.remplacer('/api/project-gallery/', PRISES);
  const { dire, vue } = await enCours(a, messages, { ms: 9000, texte: mots });
  await dire({ quoi: 'appel', demande: request });
  await a.pause(500);
  await dire({ quoi: 'etat', etat: 'attente', tour: { ...vue, etat: 'attente', texte: mots, attente: request, etape: { genre: 'attend', resume: '', reponse: true, ms: 1000 } } });
  await a.pause(700);
}
const REPRENDS = demande('Reprends mes deux dernières prises avec mes remarques.'),
  LONGUE_REMARQUE = 'Plus sombre, avec la lumière qui vient de la gauche et le ciel moins blanc derrière le phare ; garder le bateau où il est, sans rien changer aux vagues, et rendre la pierre un peu plus chaude vers le bas.';
const compris = a =>
    question(a, REPRENDS, 'J’ai relu vos remarques.', {
      kind: 'remarks',
      items: [
        { take: 3, understood: 'La lune plus basse, presque sur l’eau.' },
        { take: 5, understood: 'Garder la barque, enlever les nuages.' },
      ],
    }),
  laquelle = a => question(a, REPRENDS, 'Voici les deux, refaites.', { kind: 'choice', question: 'Laquelle préférez-vous ?', takes: [3, 5] });
/** « Continuer ? », quand une réponse s'allonge. */
const suite = (a, plus = {}) =>
  enCours(a, [...demande('Prépare toute la mise en ligne du site.'), ...passage('Le script de mise en ligne est prêt. Il me reste trois étapes.')], {
    ms: 2_520_000,
    etat: 'attente',
    taches: taches(PLONG, 10),
    etape: { genre: 'attend', resume: '', accord: true, ms: 1000 },
    attente: { kind: 'continuer', id: 'suite', reponses: 400, ...plus },
  }).then(() => a.pause(700));
/** Tapé dans la case, lettre à lettre. */
async function ecrire(a, texte) {
  await a.clic('#prompt');
  for (const lettre of texte) await a.touche(lettre);
  await a.pause(300);
}
/** Une réponse qui échoue avant son premier mot : `fin`, ce que le serveur en dit. */
async function sansReponse(a, texte, fin, titre) {
  const { id, vue, dire } = await enCours(a, demande(texte), { ms: 2000 }, { titre });
  await a.remplacer('/api/tours?conversation=', { tour: null });
  await a.remplacer(`/api/tours/${TOUR}`, { ...vue, etat: 'echec', fin });
  await dire({ quoi: 'etat', etat: 'echec', tour: { ...vue, etat: 'echec', fin } });
  await a.attendre(`document.querySelector('#demandes .demande')`, 6000);
  await a.pause(600);
  return id;
}

/** La page relancée pendant qu'une création arrêtée tient encore la carte. */
async function cartePrise(a) {
  const vrai = await a.js(`fetch('/api/bootstrap').then(r => r.json())`),
    toolJob = { id: 'job-1', state: 'error', blocked: true, conversationId: null, type: 'image' };
  await a.remplacer('/api/bootstrap', { ...vrai, status: { ...vrai.status, toolJob } });
  await a.remplacer('/api/status', { ...vrai.status, toolJob });
  await recharger(a);
}

export default {
  'a-cmd': a => accord(a, { genre: 'commande', detail: 'npm run build' }),
  'a-long': a => accord(a, { genre: 'commande', detail: LONGUE }),
  'a-ecrit': a => accord(a, { genre: 'ecriture', outil: 'write', lieu: 'dehors', raison: 'dehors', detail: 'F:\\Documents\\notes.md', toujours: 'ecriture-dossier', dossier: 'F:\\Documents' }),
  'a-lit': a => accord(a, { genre: 'lecture', outil: 'read', lieu: 'dehors', raison: 'dehors', detail: 'F:\\Clients\\brief-lumen.pdf', toujours: 'lecture-dossier', dossier: 'F:\\Clients' }, demande('Compare le brief du client avec le site.')),
  'a-tout': a => accord(a, { genre: 'ecriture', outil: 'write', lieu: 'partout', raison: 'sans-workspace', detail: 'F:\\Photos\\2026\\', toujours: null, unique: true }, demande('Range mes photos par date.')),
  'a-page': a => accord(a, { genre: 'web', outil: 'webfetch', lieu: 'dehors', raison: 'adresse', detail: 'developer.mozilla.org', adresse: 'https://developer.mozilla.org/fr/docs/Web/CSS/CSS_grid_layout', toujours: 'site' }),
  'a-rech': a => accord(a, { genre: 'recherche', outil: 'websearch', lieu: 'dehors', raison: 'niveau', detail: 'galerie photo css grid responsive', toujours: 'recherche' }),
  'a-suite': a => suite(a),
  'a-suite-mots': Object.assign(
    async a => {
      await suite(a);
      await ecrire(a, 'Finis d’abord la page Contact.');
    },
    { seule: true },
  ),
  // Un sous-agent attendait votre accord quand Axolithe s'est fermé.
  'a-suite-agent': Object.assign(a => suite(a, { reponses: undefined, qui: 'Trouver les exports' }), { seule: true }),
  'a-file': a =>
    accord(a, { genre: 'commande', detail: 'mkdir -p images/2026 && mv images/*.png images/2026/' }, SUIVI, {}, {
      pendant: id => a.remplacer('/api/arrivees', { arrivees: [{ id: 'arrivee-1', conversationId: id, message: { role: 'user', content: 'Garde aussi les anciens noms dans un fichier.' } }] }),
    }),
  'q-compris': compris,
  // Douze, le plus que le modèle puisse relire : elles défilent dans leur bloc.
  'q-compris-douze': Object.assign(a => question(a, REPRENDS, 'J’ai relu vos remarques.', { kind: 'remarks', items: Array.from({ length: 12 }, (_, i) => ({ take: i + 1, understood: i % 4 ? 'Garder la barque.' : LONGUE_REMARQUE })) }), { seule: true }),
  'q-choix': laquelle,
  'q-choix-visee': Object.assign(
    async a => {
      await laquelle(a);
      await a.survol('.interroge-image:nth-child(2)');
      await a.pause(500);
    },
    { seule: true },
  ),
  // Un sous-agent demande, la conversation principale le montre.
  agentsfin: a =>
    avecSousAgents(
      a,
      'Je confie deux vérifications à des sous-agents.',
      [
        ['Accessibilité du titre', id => rendu(id, 'completed', 'Un seul h1, le h2 de la galerie suit'), 25_000],
        ['Préparer la mise en ligne', { etat: 'attente', etape: { genre: 'commande', resume: 'mkdir -p images/2026', accord: true, ms: 1000 } }],
      ],
      { etat: 'attente', etape: { genre: 'attend', resume: 'commande', accord: true, ms: 3000 }, attente: ACCORD },
    ),
  'x-moteur': a => sansReponse(a, 'Note mes idées de galerie.', { code: 'moteur', erreur: 'Le moteur s’est arrêté.' }, 'Idées de galerie'),
  'x-ctx': a => sansReponse(a, 'Résume tout le dossier en détail.', { code: 'contexte', contexte: 32_768, maximum: 262_144, erreur: 'La conversation ne tient plus.' }, 'Le brief'),
  // La carte prise par une création arrêtée : dans le fil, au-dessus de la saisie de l'accueil, dans le petit chat.
  carte: Object.assign(
    async a => {
      await finie(a, [...demande('Range les images du site.'), ...passage('C’est rangé.', [], { etapes: [pensee('Je range.', 2)] })], 'Le site vitrine');
      await cartePrise(a);
      await a.clic('.resume-item, .onglet');
      await a.attendre(`document.querySelector('#demandes .demande') && document.querySelector('#messages .message')`, 8000);
      await a.pause(600);
    },
    { seule: true },
  ),
  'carte-accueil': Object.assign(
    async a => {
      await a.poster('/api/history/clear', { confirm: true });
      await cartePrise(a);
      await a.attendre(`document.querySelector('#demandes .demande')`, 8000);
      await a.pause(600);
    },
    { seule: true },
  ),
  // Le petit chat.
  'petit-cmd': Object.assign(
    async a => {
      await accord(a, { genre: 'commande', detail: 'npm run build' });
      await auPetitChat(a);
    },
    { seule: true },
  ),
  ...Object.fromEntries(
    [['petit-suite', suite], ['petit-compris', compris], ['petit-choix', laquelle]].map(([nom, scene]) => [
      nom,
      Object.assign(
        async a => {
          await scene(a);
          await auPetitChat(a);
        },
        { seule: true },
      ),
    ]),
  ),
  'petit-moteur': Object.assign(
    async a => {
      await sansReponse(a, 'Note mes idées de galerie.', { code: 'moteur', erreur: 'Le moteur s’est arrêté.' }, 'Idées de galerie');
      await auPetitChat(a);
    },
    { seule: true },
  ),
  // Rouverte après coup : le message sans réponse le dit encore.
  sansreponse: async a => {
    await finie(a, [...demande('Range les images du site.'), ...passage('C’est rangé.', [], { etapes: [pensee('Je range.', 2)] }), ...demande('Et les vidéos ?')], 'Le phare, de nuit');
  },
};
