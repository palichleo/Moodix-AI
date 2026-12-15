// Compare le texte envoyé au modèle de chat par l'ancien code (Node) et par moodix-agent (Rust), au caractère près.
//
//   node rust/outils/comparer-agent.mjs <programme comparer> <dossier de travail>
//
// <programme comparer> : cargo build -p moodix-agent --example comparer (rust/target/…/examples/comparer(.exe)).
// Le corps entier passe par le vrai code de l'ancien serveur : `chatPayload`, `withoutImages`, `projectOf` et
// `includeTools` sont lus dans server.mjs et évalués avec, à la place de l'état du serveur, les données du cas
// (prises, références, workflows, réglages). Le reste vient des modules de lib/ et de public/ tels quels.
// Dit le nombre de cas et de différences par genre ; chaque différence est écrite dans le dossier de travail.

import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const [programme, travail] = process.argv.slice(2);
if (!programme || !travail) throw new Error('usage : comparer-agent.mjs <programme comparer> <dossier de travail>');
mkdirSync(travail, { recursive: true });
const racine = resolve(import.meta.dirname, '..', '..');
const module = async chemin => import(pathToFileURL(join(racine, chemin)).href);

const { problem } = await module('lib/engine.mjs');
const { MAX_CONVERSATION_MESSAGES } = await module('lib/history.mjs');
const { nativeFields, uniqueCallIds } = await module('lib/native-messages.mjs');
const { projectId } = await module('lib/projects.mjs');
const { citedNumbers } = await module('lib/cited-resources.mjs');
const wording = await module('lib/model-wording.mjs');
const { resourceCatalogPrompt, capableResourceTool, localResourceTool } = await module('lib/resources.mjs');
const marked = await module('lib/marked-takes.mjs');
const { LISTED, listedSources } = await module('lib/listed-takes.mjs');
const { callsByNumber } = await module('lib/takes.mjs');
const { chatImageUrls } = await module('lib/tool-runtime.mjs');
const film = await module('lib/film-tool.mjs');
const { takeToolsFor, namedTakes } = await module('lib/remarks-tool.mjs');
const { imagesAsked, withImagesAsked } = await module('lib/images-asked.mjs');
const { capableOutputTool, outputToolFor } = await module('lib/output-tools.mjs');
const { ToolCatalog } = await module('lib/tool-catalog.mjs');
const { localRequest } = await module('lib/llm-profiles.mjs');
const { remoteBody, lighterBody } = await module('lib/chat-model.mjs');
const { unaskedSuite } = await module('lib/unasked-suite.mjs');
const { citedIn } = await module('public/cited-takes.mjs');
const { closedCalls, settledNotes, FAILED_NOTE, UNANSWERED } = await module('public/transcript.mjs');
const { seriesContent, SERIES_MADE, interrupted } = await module('public/image-series.mjs');
const { ModelDirector } = await module('lib/model-director.mjs');
const { ModelChoices } = await module('lib/model-choices.mjs');

// ——— Le vrai code de l'ancien serveur, lu dans ses fichiers ———
const serveur = readFileSync(join(racine, 'server.mjs'), 'utf8').replace(/\r\n/g, '\n');
/** Le texte d'une fonction : de `debut` à la ligne qui la ferme, à son indentation. */
function source(texte, debut, fin) {
  const de = texte.indexOf(debut);
  if (de < 0) throw new Error('introuvable : ' + debut);
  const a = texte.indexOf(fin, de);
  return texte.slice(de, a + fin.length);
}
const evaluer = (noms, texte, valeurs) => new Function(...noms, `return (${texte.replace(/;\s*$/, '')});`)(...valeurs);
const withoutImages = evaluer([], source(serveur, 'function withoutImages(', '\n}\n'), []);
const chatPayload = evaluer(
  ['MAX_CONVERSATION_MESSAGES', 'problem', 'nativeFields', 'uniqueCallIds'],
  source(serveur, 'function chatPayload(', '\n}\n'),
  [MAX_CONVERSATION_MESSAGES, problem, nativeFields, uniqueCallIds],
);
const projectOf = evaluer(['projectId'], source(serveur, 'const projectOf = value => {', '\n  };\n').replace('const projectOf = ', ''), [projectId]);
const texteInclude = source(serveur, 'async function includeTools(', '\n  }\n');
const profils = readFileSync(join(racine, 'lib', 'llm-profiles.mjs'), 'utf8').replace(/\r\n/g, '\n');
const PROFILES = evaluer(['inklingPlacement', 'moePlacement'], source(profils, '{\n  inkling2_loop', '\n};\n'), [() => {}, () => {}]);

let dossiers = 0;
/** Le vrai ModelDirector, avec les choix du cas (dans un fichier, lu par ModelChoices) et un faux service cloud. */
function directeur(cas) {
  const dossier = join(travail, 'choix', String(++dossiers));
  mkdirSync(dossier, { recursive: true });
  if (cas.choices) writeFileSync(join(dossier, 'model-choices.json'), JSON.stringify(cas.choices));
  const cloud = {
    creating: async () => Boolean(cas.creating),
    models: async () => structuredClone(cas.cloudModels ?? []),
    // Le prix de chaque modèle : celui de son premier compte ; un catalogue qui ne se lit pas (pricesFail) n'en
    // donne aucun.
    priceAll: async entries => {
      if (cas.pricesFail) throw new Error('catalogue illisible');
      for (const entry of entries)
        if (Number.isFinite(entry.routes?.[0]?.price)) Object.assign(entry, { priceFrom: entry.routes[0].price, priceLabel: 'dès ' + entry.routes[0].price });
    },
    readingCatalogs: () => false,
  };
  return new ModelDirector({ workflows: { list: async () => structuredClone(cas.workflows) }, choices: new ModelChoices(dossier), cloud });
}

/** `includeTools` du serveur, avec à la place de son état celui du cas. */
function includeTools(cas) {
  const deps = {
    projectOf,
    citedNumbers,
    wordingOf: wording.wordingOf,
    chat: { connection: cas.preset ? { preset: cas.preset } : null, vision: cas.vision },
    CAPABLE: wording.CAPABLE,
    capableMessages: wording.capableMessages,
    localResults: wording.localResults,
    resources: { catalog: async () => structuredClone(cas.references), prune: async () => [] },
    resourceCatalogPrompt,
    generation: { config: { enabled: cas.enabled, maxIterations: cas.maxIterations }, syncCapabilities() {} },
    namedProjects: new Map(),
    gallery: { list: async () => ({ runs: structuredClone(cas.runs) }) },
    projectTakes: async () => structuredClone(cas.takes),
    marksAsked: marked.marksAsked,
    markedTakes: marked.markedTakes,
    LISTED,
    markedText: marked.markedText,
    projectName: async () => cas.projectName,
    markedElsewhere: async missing =>
      Object.fromEntries(missing.filter(mark => cas.elsewhere[mark]).map(mark => [mark, cas.elsewhere[mark]])),
    callsByNumber,
    takesContext: wording.takesContext,
    listedSources,
    screenOf: wording.screenOf,
    runtime: {
      turns: new Map([[cas.body.turnId, cas.turns]]),
      tools: new ToolCatalog({ list: async () => structuredClone(cas.workflows) }),
    },
    director: directeur(cas),
    chatImageUrls,
    filmToolFor: film.filmToolFor,
    takeToolsFor,
    markToolFor: marked.markToolFor,
    withImagesAsked,
    imagesAsked,
    readsOf: () => cas.reads,
    READS_PER_TURN: 8,
    capableResourceTool,
    capableOutputTool,
    localResourceTool,
    outputToolFor,
  };
  return evaluer(Object.keys(deps), texteInclude, Object.values(deps));
}

// ——— Des données à la demande, toujours les mêmes ———
let graine = 20261215;
const hasard = () => {
  graine = (graine + 0x6d2b79f5) | 0;
  let t = Math.imul(graine ^ (graine >>> 15), 1 | graine);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const un = liste => liste[Math.floor(hasard() * liste.length)];
const uuid = (n, sorte = 1) =>
  `${String(sorte).repeat(8).slice(0, 8)}-${(n % 65536).toString(16).padStart(4, '0')}-4${String(sorte).repeat(3).slice(0, 3)}-8${(n >> 16).toString(16).padStart(3, '0')}-${n.toString(16).padStart(12, '0')}`;
const PNG =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl6rLkAAAAASUVORK5CYII=';
const JPEG = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAMCAgICAgMCAgIDAwMDBAYEBAQEBAgGBgUGCQgKCgkICQkKDA8MCgsOCwkJDRENDg8QEBEQCgwSExIQEw8QEBD/';
const PROMPTS = [
  'Un renard roux dans la neige, lumière dorée du soir 🦊',
  'A lighthouse on a cliff at dusk, waves crashing, 35mm film look, « Phare » written in white.',
  'Portrait d’une femme âgée, rides marquées, châle bleu, fond sombre, éclairage Rembrandt — très détaillé.',
  'Ville futuriste sous la pluie, néons roses et cyan, reflets sur l’asphalte. "Quoted" [crochets] et 😀😀.',
  'Un chat',
  'x'.repeat(400) + ' fin',
  '{"bbox_format":"yxyx","bbox_coord_space":"abs_centralized","items":[],"summary":{"caption":"Une affiche de concert"}}',
];

/** Un projet de `nombre` prises, dont `ici` dans la conversation ouverte. */
function projet(nombre, { ici = Math.min(nombre, 12), avis = true, sans_numero = 0 } = {}) {
  const conversation = uuid(1, 5),
    autres = [uuid(2, 5), uuid(3, 5)],
    workflows = ['fefb88eb-8311-4409-b636-6efbb42e952c', 'e06b6ac9-0d3f-4538-b9ff-bf41cf3ef38f', '8a2e5baf-0c02-4077-b36c-482b4e54bb13'],
    sortes = ['image', 'image', 'video', 'audio', 'object'],
    creations = [],
    prises = [];
  let numero = 0;
  for (let rang = 0; rang < nombre; rang++) {
    const sorte = un(sortes),
      id = uuid(1000 + rang, 3),
      sienne = rang >= nombre - ici,
      nb = sorte === 'image' && hasard() < 0.2 ? 2 : 1,
      outputs = [];
    for (let k = 0; k < nb; k++) {
      const sortie = { filename: `take-${rang}-${k}.png`, subfolder: '', type: 'output' };
      if (sans_numero && rang < sans_numero) outputs.push(sortie);
      else {
        sortie.take = ++numero;
        if (avis && hasard() < 0.15) sortie.favorite = true;
        if (avis && hasard() < 0.2) sortie.opinion = un(['like', 'dislike']);
        if (hasard() < 0.05) sortie.trashed = true;
        if (hasard() < 0.03) sortie.removed = true;
        outputs.push(sortie);
      }
    }
    const creation = {
      id,
      conversationId: sienne ? conversation : un(autres),
      provider: hasard() < 0.9 ? 'native' : 'comfy',
      ...(sorte === 'image' ? {} : { mediaType: sorte }),
      workflowId: un(workflows),
      workflowName: un(['Krea 2', 'LTX 2.5', 'MiniMax H3']),
      prompt: un(PROMPTS),
      parameters: {
        ...(sorte === 'video' ? { stage: un(['draft', 'final']), ...(hasard() < 0.5 ? { replay_args: { prompt: 'x' } } : {}) } : {}),
        ...(creations.length && hasard() < 0.2 ? { references: [{ input: 'start_image', output_id: creations.at(-1).id }] } : {}),
      },
      createdAt: new Date(Date.UTC(2026, 10, 17, 10, rang)).toISOString(),
      outputs,
    };
    creations.push(creation);
    outputs.forEach((sortie, index) => {
      if (!Number.isInteger(sortie.take) || creation.provider !== 'native') return;
      prises.push({
        take: sortie.take,
        id,
        index,
        conversationId: creation.conversationId,
        mediaType: sorte,
        prompt: creation.prompt,
        ...(sortie.favorite ? { favorite: true } : {}),
        ...(sortie.opinion ? { opinion: sortie.opinion } : {}),
        ...(sortie.trashed ? { trashed: true } : {}),
      });
    });
  }
  const siennes = creations.filter(c => c.conversationId === conversation).reverse();
  return { conversation, runs: siennes, takes: prises.sort((a, b) => a.take - b.take) };
}

/** Des références du projet ; `longues` : assez de texte pour que la liste du modèle se range. */
function references(nombre, { longues = false } = {}) {
  return Array.from({ length: nombre }, (_, rang) => {
    const video = rang % 3 === 2;
    return {
      id: uuid(rang + 1, 7),
      reference: rang + 1,
      label: `#ref${rang + 1}`,
      name: video ? `plan-${rang}.mp4` : `photo ${rang} é.png`,
      description: longues ? 'Une description très longue de la référence, écrite par l’utilisateur. '.repeat(40) : rang % 2 ? 'Un escalier' : '',
      type: video ? 'video' : 'image',
      width: 1024,
      height: video ? 576 : 1024,
      ...(video ? { duration: 4.5, frameTimes: [0, 2.25, 4.4] } : {}),
      uses: rang % 4,
      usedAt: new Date(Date.UTC(2026, 10, rang % 28 + 1)).toISOString(),
    };
  });
}

/** Les workflows livrés, avec ce que le catalogue dit de chacun. */
const livres = readdirSync(join(racine, 'runner', 'workflows'))
  .filter(nom => nom.endsWith('.json'))
  .sort()
  .map(nom => JSON.parse(readFileSync(join(racine, 'runner', 'workflows', nom), 'utf8')));
const railsImage = JSON.parse(readFileSync(join(racine, 'tests', 'fixtures', 'rails-wording.json'), 'utf8'));
const ENSEMBLES = {
  tous: () => livres.map(w => ({ ...w, ready: true, builtin: true })),
  aucun: () => [],
  krea: () =>
    livres.map(w => (w.pipeline === 'krea2' ? { ...w, ready: true, builtin: true } : { ...w, ready: false, builtin: true, unavailableKind: 'files' })),
  moteur: () => livres.map(w => ({ ...w, ready: false, builtin: true, unavailableKind: 'engine' })),
  materiel: () =>
    livres.map((w, rang) => (rang % 3 ? { ...w, ready: true, builtin: true } : { ...w, ready: false, builtin: true, unavailableKind: 'hardware', unavailableReason: 'Pas de carte NVIDIA.' })),
  sans_video: () => livres.map(w => ({ ...w, ready: true, builtin: true, ...(w.mediaType === 'video' ? { enabled: false } : {}) })),
  doubles: () => [
    ...livres.map(w => ({ ...w, ready: true, builtin: true })),
    ...livres.slice(0, 4).map(w => ({ ...w, id: w.id.replace(/^./, 'f'), ready: true, builtin: false, description: undefined })),
  ],
  musique: () =>
    livres.map(w => (['acestep15', 'moss_sfx'].includes(w.pipeline) ? (w.pipeline === 'moss_sfx' ? { ...w, ready: true, builtin: true } : { ...w, ready: false, builtin: true, unavailableKind: 'files' }) : { ...w, ready: true, builtin: true })),
};

// ——— Les phrases : celles des essais de l'ancien code, et d'autres, pièges compris ———
function phrasesDesEssais() {
  const trouvees = new Set();
  for (const fichier of [
    'marked-takes.mjs',
    'images-asked.mjs',
    'film.mjs',
    'unasked-suite.mjs',
    'cited-takes.mjs',
    'cited-resources.mjs',
    'remarks-tool.mjs',
    'listed-takes.mjs',
    'model-wording.mjs',
    'thin-prompt.mjs',
    'proposal-question.mjs',
  ]) {
    const texte = readFileSync(join(racine, 'tests', fichier), 'utf8');
    for (const [, , dit] of texte.matchAll(/(['"`])((?:(?!\1)[^\\\n]|\\.){4,400})\1/g))
      if (/\s/.test(dit) && /\p{L}/u.test(dit) && !dit.includes('${')) trouvees.add(dit.replace(/\\(['"`\\])/g, '$1').replace(/\\n/g, '\n'));
  }
  return [...trouvees];
}
const QUELQUES = [
  'Montre-moi mes favoris', 'et les vidéos ?', 'Anime mon favori', 'dans le style de celles que j’aime', 'sans celles que je n’aime pas',
  'Celles que j\'aime pas', 'ce que j\'aime pas, c\'est le fond', 'J\'aime bien, garde la lumière', 'Mets la prise 2 dans mes favoris',
  'retire-la des favoris', 'mets un « J’aime » à la 3', 'mets de la musique sur ma vidéo préférée', 'fais un film avec mes favoris',
  'favorise les plans larges', 'je préfère la 12', 'ton film préféré', 'mon image préférée', 'celle que je préfère', 'mes coups de cœur',
  'les images que j\'ai vraiment adorées', 'the ones I like', 'images that I liked', 'those I didn\'t like', 'my favourites please', 'starred takes',
  'qui pourrait me plaire ?', 'selon mes goûts', 'mes avis', 'unstar la prise 4', 'like this', 'Fais trois variantes d\'un logo', '10 images de ce style',
  'une dizaine d’images de chats', 'mes trois images', 'une image avec trois chats', 'fais 3 vidéos', 'deux fonds d’écran', 'QUATRE PORTRAITS',
  '25 images de plage', 'fais 1 image', 'ref 2 images', 'avec deux photos au mur', '#3 images', 'trois versions finales', 'cinq essais rapides',
  'une douzaine de dessins', 'vingt illustrations', 'deux images puis anime-les', 'Pose trois prises dans la bobine', 'la suite de ma bobine',
  'invente un scénario en cinq plans', 'crée les prises d\'une pub, sans les générer', 'prépare quatre plans vides', 'fais une image pour ma bobine',
  'ajoute de la musique à la bobine', 'exporte la bobine', 'complète la timeline', 'Fais la suite', 'continue la vidéo', 'prolonge de 5 secondes',
  'Modifie cette prise, je veux un dézoom lent', 'oui', 'ok mais plus lent', 'plus long', 'étends le plan', 'keep going', 'go on please',
  'la prise 12', 'prises 3 à 5', 'prises 12, 14 et 15', 'la prise 3, 2 personnages', 'La prise 12 - 16:9, 6 s', 'prises 3-5', 'prise n° 7',
  'prise #8', 'emprise 3', 'take 4', 'it takes 3 seconds', 'la prise 4K', 'prise 3 mars', 'PRISE 9 et la 10', 'prises 1 – 3', '_prise 5',
  '𝐀prise 6', 'la prise 7.5', 'la prise 3, la 4', 'anime #ref1 et #ref2', 'les refs 5 et 6', 'la référence 3', 'Réf 2 et 16:9', 'ref 1 et 8 s',
  'anime #ref1, 8', '[Prise 183] trop sombre [Prise 184] parfait', '[Prise 2] [Prise 2]', '[Prise 7] plus comme celle d’avant',
  '```\nprise 4\n```', 'voir `prise 5`', 'Ça me plaît pas', 'les vidéos qui ne me plaisent pas', 'celles qui m’ont plu',
  'Les créations que j’avais aimées', 'oublie tout ce que je n’aime pas', 'marque la 5 comme « je n’aime pas »', 'enlève le j’aime de la 2',
  'Fais trois images', 'Fais trois images', 'deux\u0085images', 'trois﻿images', 'ＴＲＯＩＳ images', 'troisième image',
  'fais 007 images', 'fais 3images', 'fais trois images de façon à ce que', 'une vingtaine de visuels', 'mes favoris !', 'Mes FAVORIS',
];
function phrasesFabriquees() {
  const sujets = ['un renard', 'la mer', 'un logo de café', 'ma grand-mère', 'un robot 🤖', 'Noël à Montréal', 'l’été'],
    debuts = ['Fais', 'fais-moi', 'Peux-tu faire', 'Je voudrais', 'Crée', 'Génère', 'Montre-moi', 'Propose'],
    nombres = ['deux', 'trois', 'quatre', '5', '12', 'une dizaine d’', 'vingt', '30', 'six'],
    choses = ['images', 'photos', 'variantes', 'portraits', 'affiches', 'versions', 'propositions', 'vidéos', 'sons'],
    avis = ['de mes favoris', 'que j’aime', 'que je n’aime pas', 'qui me plaisent', 'que j’ai likées', ''],
    fins = ['', ' dans la bobine', ' pour la timeline', ', sans les générer', ' puis anime-les', ' de la prise 4', ' comme #ref2'];
  const phrases = [];
  for (let i = 0; i < 340; i++)
    phrases.push(`${un(debuts)} ${un(nombres)} ${un(choses)} ${un(sujets)} ${un(avis)}${un(fins)}`.replace(/\s+/g, ' ').trim());
  return phrases;
}

// ——— Les conversations, comme la page les envoie ———
const LOCAL_LINE = wording.LOCAL_LINE;
function conversation({ projet: p, dernier, longue = false, images = 0, echec = false, serie = false, consignes = '' }) {
  const messages = [{ role: 'system', content: LOCAL_LINE + (consignes ? '\n\nContexte fourni par l’utilisateur au démarrage de cette conversation :\n' + consignes : '') }];
  let appel = 0;
  const tour = (dit, nom, args, resultat) => {
    const id = `call_${++appel}_${nom}`;
    messages.push({ role: 'user', content: dit });
    messages.push({ role: 'assistant', content: '', tool_calls: [{ id, type: 'function', function: { name: nom, arguments: JSON.stringify(args) } }] });
    messages.push({ role: 'tool', tool_call_id: id, content: JSON.stringify(resultat) });
  };
  for (const run of (longue ? p.runs : p.runs.slice(0, 3)).slice().reverse()) {
    const takes = run.outputs.map(o => o.take).filter(Number.isInteger);
    tour(
      `Fais ${run.mediaType ?? 'une image'} : ${run.prompt.slice(0, 80)}`,
      run.mediaType === 'video' ? 'create_video' : 'create_image',
      { prompt: run.prompt, ...(run.parameters.references ? { start_image: { output: run.parameters.references[0].output_id } } : {}), ...(run.mediaType === 'video' ? { duration: 5.0, intention: 'Un plan.' } : {}) },
      {
        status: 'success',
        run_id: run.id,
        takes,
        takes_note: 'Pour l’utilisateur, ces prises s’appellent « PRISE n ».',
        use_as_source: { output: run.id },
        workflow: run.workflowName,
        prompt: run.prompt,
        workflow_id: run.workflowId,
        workflow_digest: 'abc',
        media_type: run.mediaType ?? 'image',
        parameters: { seed: 7, width: 1024, height: 1024, cfg: 1.0, fps: 24.0 },
        outputs: run.outputs.map(o => ({ filename: o.filename })),
        note: 'Image générée et affichée à l’utilisateur. Tu ne l’as pas vue : n’écris ni commentaire ni description.',
      },
    );
  }
  if (echec) tour('Refais-la', 'create_image', { prompt: 'Un renard' }, { status: 'error', message: 'Échec du moteur.', note: FAILED_NOTE });
  if (serie)
    tour('Trois variantes', 'create_image', { prompt: 'A', series: ['B', 'C'] }, JSON.parse(seriesContent([JSON.stringify({ status: 'success', run_id: uuid(9, 3), takes: [1], parameters: { seed: 3 } })], 3, { stopped: interrupted(1, 3) })));
  if (longue) {
    messages.push({ role: 'user', content: 'Une remarque ?' });
    messages.push({ role: 'assistant', content: 'Voici ce que je propose.', reasoning_content: 'je réfléchis…' });
    messages.push({ role: 'user', content: 'Merci ! 😀' });
    messages.push({ role: 'assistant', content: 'De rien.' });
    messages.push({ role: 'user', content: 'Regarde ça', internal: true });
    messages.push({ role: 'assistant', content: 'Vu.' });
  }
  const contenu = images
    ? [{ type: 'text', text: dernier }, ...Array.from({ length: images }, (_, i) => ({ type: 'image_url', image_url: { url: i % 2 ? JPEG : PNG } }))]
    : dernier;
  messages.push({ role: 'user', content: contenu });
  return messages;
}

// ——— Les cas ———
const cas = [];
for (const x of [0, -0, 1, 1.5, 0.1, 0.2 + 0.1, 1e21, 1e20, 1e-7, 1e-6, 123e-20, 2 ** 53, 2 ** 53 + 2, -1e300, 14.38, 10.04, 1 / 3, 5e-324, 4.5, 100, 25.0, 0.000123, 1234567.891])
  cas.push({ genre: 'nombre', x });
for (const texte of ['5.0', '[1e2, 1E-7, -0, 0.5]', '{"b":1,"10":2,"2":3,"a":{"1":0}}', '12345678901234567890', '"\\u0001\\u001f\\u2028é😀"', '{"x":[1.0,2.50,3e0]}', '{"a":1,"a":2}'])
  cas.push({ genre: 'json', texte });

const phrases = [...phrasesDesEssais(), ...QUELQUES, ...phrasesFabriquees()];
for (const dit of phrases) {
  cas.push({ genre: 'phrase', messages: [{ role: 'user', content: dit }] });
  cas.push({ genre: 'phrase', messages: [{ role: 'user', content: 'Voici une première demande.' }, { role: 'assistant', content: 'Je prolonge la prise 59 ?' }, { role: 'user', content: dit }] });
}

const DISPONIBLES = {
  generique: undefined,
  neuf: { images: 0, resources: [], takes: [], outputs: [] },
  riche: {
    images: 2,
    resources: [
      { id: uuid(1, 7), type: 'image', reference: 1 },
      { id: uuid(2, 7), type: 'video', reference: 2 },
    ],
    takes: [
      { take: 1, mediaType: 'image' },
      { take: 2, mediaType: 'video' },
      { take: 3, mediaType: 'video' },
    ],
    outputs: [
      { id: uuid(3, 3), mediaType: 'video', count: 1, workflowId: 'e06b6ac9-0d3f-4538-b9ff-bf41cf3ef38f', draft: true, take: 2, numbered: true },
      { id: uuid(4, 3), mediaType: 'image', count: 2, workflowId: 'fefb88eb-8311-4409-b636-6efbb42e952c', draft: false },
    ],
  },
  sans_numeros: {
    images: 1,
    resources: [{ id: uuid(5, 7), type: 'video' }],
    takes: [],
    outputs: [{ id: uuid(6, 3), mediaType: 'video', count: 3, workflowId: 'e06b6ac9-0d3f-4538-b9ff-bf41cf3ef38f', draft: true }],
  },
};
for (const [nom, workflows] of Object.entries(ENSEMBLES))
  for (const available of Object.values(DISPONIBLES))
    for (const formulation of ['rails', 'capable'])
      cas.push({ genre: 'definitions', ensemble: nom, workflows: workflows(), available, wording: formulation });

for (const p of [projet(3), projet(40)]) {
  for (const echec of [false, true]) {
    const messages = conversation({ projet: p, dernier: 'Et maintenant ?', echec, serie: true });
    cas.push({ genre: 'page', messages, empty: false, global: '' });
    cas.push({ genre: 'page', messages: messages.slice(0, 1), empty: true, global: 'Tout en noir et blanc.' });
    cas.push({ genre: 'page', messages: messages.slice(0, -4), conversationInstructions: 'Ton chaleureux 🌞', empty: false, global: 'X' });
  }
}
for (const [contents, total, stopped] of [
  [[JSON.stringify({ status: 'success', run_id: 'r1', takes: [1], parameters: { seed: 1, w: 2 }, workflow: 'Krea 2', note: 'n' })], 1, ''],
  [[JSON.stringify({ status: 'success', run_id: 'r1', takes: [1], parameters: { seed: 1 } }), JSON.stringify({ status: 'error', message: 'Échec', note: 'note' })], 3, ''],
  [['pas du json', '42'], 2, 'Arrêtée'],
  [[JSON.stringify({ status: 'generated', run_id: 'r1', takes: [4, 5] }), JSON.stringify({ status: 'success', run_id: 'r2', takes: [6] })], 2, ''],
])
  cas.push({ genre: 'serie', contents, total, stopped });

// ——— Les choix faits : un modèle par usage, un compte qui crée, un modèle absent ———
const usageVideo = (roles, extra = {}) => ({ roles, media: Object.fromEntries(Object.keys(roles).map(r => [r, ['image']])), apart: [], needs: [], fromComputer: { video: true, audio: true }, durations: { min: 5, max: 10 }, formats: ['16:9', '9:16'], ...extra });
const NUAGES = [
  { name: 'ByteDance: Seedance 1.0 Pro', account: 'runware', providerModel: 'bytedance:2@1', price: 0.14, maker: 'ByteDance', media: 'video', description: 'Vidéo nette, mouvements amples.', uses: { create_video: usageVideo({ start_image: 1 }) }, limits: ['no-nsfw'] },
  { name: 'ByteDance: Seedance 1.0 Pro', account: 'fal', providerModel: 'fal-ai/seedance', price: 0.2, media: 'video', description: 'Vidéo nette.', uses: { create_video: usageVideo({ start_image: 1, end_image: 1 }, { durations: { min: 3, max: 12 } }) }, realPeople: false, limits: ['no-nsfw', 'eu'] },
  { name: 'Black Forest Labs: FLUX.1 Kontext [pro]', account: 'runware', providerModel: 'bfl:3@1', price: 0.04, media: 'image', description: 'Retouche fidèle d’une image.', uses: { create_image: { roles: { source: 1, reference: 3 }, media: { source: ['image'], reference: ['image'] }, apart: [], needs: [], fromComputer: { video: false, audio: true }, durations: null, formats: null } } },
  { name: 'Google: Veo 3.1', account: 'runware', providerModel: 'google:3@1', media: 'video', description: 'Vidéo avec son.', uses: { create_video: usageVideo({ start_image: 1, reference: 3 }, { apart: [['start_image'], ['reference']] }), extend_video: usageVideo({ source: 1 }, { fromComputer: { video: false, audio: true }, needs: ['source'] }) }, sound: true },
  { name: 'ElevenLabs: Sound Effects', account: 'fal', providerModel: 'fal-ai/elevenlabs', price: 0.002, media: 'audio', description: 'sound effects, short clips, no music', uses: { create_audio: { roles: {}, media: {}, apart: [], needs: [], fromComputer: { video: true, audio: true }, durations: null, formats: null } } },
];
const SEEDANCE = 'cloud:seedance-1-0-pro', FLUX = 'cloud:flux-1-kontext-pro', VEO = 'cloud:veo-3-1', SFX = 'cloud:sound-effects';
const CHOIX = {
  rien: null,
  image_moss: { defaults: { image: '3d6f1a8c-2b7e-4f59-9c41-8e0a5d2b7c36' } },
  video_cloud: { defaults: { video: SEEDANCE, image_edit: FLUX }, added: [SEEDANCE, FLUX, VEO, SFX] },
  mots: { words: { 'fefb88eb-8311-4409-b636-6efbb42e952c': '  Mon modèle préféré pour les portraits 📷.  ', [VEO]: 'Pour les plans avec dialogue.' }, added: [VEO] },
  animer_implicite: { defaults: { animate: 'eaec4e2f-0649-4e56-9bd9-809dc9390452', video: 'e06b6ac9-0d3f-4538-b9ff-bf41cf3ef38f', sound: SFX }, added: [SFX] },
  perdu: { defaults: { video: VEO, extend: 'inconnu-123', nope: 'x' }, added: [] },
  hors_offre: { defaults: { video: SEEDANCE }, added: [SEEDANCE, VEO], offered: { [SEEDANCE]: false } },
  edition: { defaults: { image_edit: 'a7601a5d-e43b-4f4e-8871-2d9dc7138bd9', upscale: '5e1b8c3a-9d2f-4a6e-b7c4-1f0d6e3a9b85' }, words: { ['a7601a5d-e43b-4f4e-8871-2d9dc7138bd9']: 'x'.repeat(2500) } },
};
const DEMANDES = [
  { verb: 'create_image', args: { prompt: 'Un renard' } },
  { verb: 'create_image', args: { prompt: 'Retouche', source: { take: 1 } } },
  { verb: 'create_image', args: { prompt: 'Mélange', source: { take: 1 }, reference: [{ take: 2 }, { take: 3 }, { take: 4 }, { take: 5 }] } },
  { verb: 'create_video', args: { prompt: 'Un plan', duration: 5, intention: 'x' } },
  { verb: 'create_video', args: { prompt: 'Anime', start_image: { take: 1 }, intention: 'x' } },
  { verb: 'create_video', args: { prompt: 'Deux', start_image: { take: 1 }, reference: [{ take: 2 }], intention: 'x' } },
  { verb: 'create_video', args: { prompt: 'Nommé', workflow: 'Seedance 1.0 Pro', intention: 'x' } },
  { verb: 'create_video', args: { prompt: 'Nommé local', workflow: 'LTX 2.5' } },
  { verb: 'create_video', args: { prompt: 'Inconnu', workflow: 'Sora' } },
  { verb: 'extend_video', args: { prompt: 'Suite', source: { take: 2, media: 'video' } } },
  { verb: 'create_audio', args: { prompt: 'Un bruit de pluie' } },
  { verb: 'upscale', args: { source: { take: 1 } } },
  { verb: 'create_video', args: { prompt: 'Brouillon', reuse_output: 3 } },
  { verb: 'create_image', args: { prompt: 'À la main', source: { take: 1 } }, byHand: true },
  { verb: 'refilm_video', args: { source: { take: 2, media: 'video' } }, byHand: true },
];
for (const [nomChoix, choices] of Object.entries(CHOIX))
  for (const ensemble of ['tous', 'krea', 'moteur', 'aucun', 'sans_video'])
    for (const [creating, pricesFail] of [[false, false], [true, false], [true, true]]) {
      if (!choices && !creating) continue;
      cas.push({ genre: 'directeur', choixNom: nomChoix, choices, ensemble, workflows: ENSEMBLES[ensemble](), cloudModels: creating ? NUAGES : [], creating, pricesFail, demandes: DEMANDES, available: DISPONIBLES.riche, wording: un(['rails', 'capable']) });
    }

// Le corps entier, sur une grille.
const PROJETS = { 0: projet(0), 1: projet(1), 40: projet(40), 300: projet(300, { ici: 30 }), anciens: projet(12, { sans_numero: 4 }), sans_avis: projet(40, { avis: false }) };
const REFERENCES = { aucune: [], deux: references(2), trente: references(30), rangees: references(60, { longues: true }) };
const DERNIERS = [
  'Fais une image d’un renard dans la neige.',
  'Montre-moi mes favoris',
  'dans le style de celles que j’aime, sans celles que je n’aime pas',
  'Fais trois variantes d’un logo de café ☕',
  'Pose trois prises dans la bobine',
  'Anime la prise 3 avec #ref1 et #ref2',
  'Mets la prise 2 dans mes favoris',
  '[Prise 4] trop sombre, [Prise 5] parfait',
  'Une vidéo de 30 secondes en trois plans',
  'Regarde les prises 1, 2 et 3',
  '   ',
];
const FORMES = [
  { wording: 'rails' },
  { wording: 'rails', profile: 'inkling2_loop' },
  { wording: 'rails', profile: 'qwen4exp' },
  { wording: 'capable', preset: 'claude' },
  { wording: 'capable', preset: 'openrouter', model: 'x/y', effort: 'high', level: 0 },
  { wording: 'capable', preset: 'chatgpt' },
  { wording: 'rails', preset: 'openai', model: 'gpt', effort: '', level: 1 },
  { wording: 'rails', preset: 'mistral', model: 'm', effort: 'low', level: 2 },
];
let n = 0;
for (const [nomProjet, p] of Object.entries(PROJETS))
  for (const [nomRefs, refs] of Object.entries(REFERENCES))
    for (const dernier of DERNIERS)
      for (const decalage of [0, 3]) {
        n++;
        const forme = FORMES[(n + decalage) % FORMES.length],
          vision = n % 5 !== 0,
          images = n % 7 === 0 ? 2 : 0;
        const body = {
          messages: conversation({ projet: p, dernier, longue: n % 3 === 0, images, echec: n % 4 === 0, serie: n % 6 === 0, consignes: n % 2 ? 'Tout en noir et blanc.' : '' }),
          conversationId: p.conversation,
          turnId: '66666666-6666-4666-8666-666666666666',
          thinking: n % 3 !== 1,
          project: nomProjet === '0' ? 'inbox' : uuid(4, 9),
          ...(n % 4 === 1 ? { screen: { take: 2, media: 'video' } } : {}),
          ...(n % 6 === 1 ? { lookedBefore: { take: 1, media: 'image' } } : {}),
          ...(n % 11 === 0 ? { tools: false } : {}),
          ...(n % 13 === 0 ? { resources: false } : {}),
        };
        const ensemble = Object.keys(ENSEMBLES)[n % Object.keys(ENSEMBLES).length];
        cas.push({
          genre: 'corps',
          ...forme,
          local: !forme.preset,
          vision,
          body,
          references: refs,
          runs: p.runs,
          takes: p.takes,
          projectName: nomProjet === '0' ? '' : 'Léonida « été »',
          elsewhere: n % 2 ? { favorite: [{ name: 'Phare', count: 4 }], dislike: [{ name: 'Sans projet', count: 2 }] } : {},
          ensemble,
          workflows: ENSEMBLES[ensemble](),
          enabled: n % 17 !== 0,
          maxIterations: 5,
          turns: n % 19 === 0 ? 5 : 1,
          reads: n % 23 === 0 ? 8 : n % 3,
          maxOutputTokens: 4096,
          ...(n % 3 === 0 ? { choices: Object.values(CHOIX)[(n / 3) % 8], creating: n % 2 === 0, cloudModels: n % 2 === 0 ? NUAGES : [] } : {}),
        });
      }
// La demande de rails-wording.json (0.6.39), telle que le serveur l'a envoyée : l'essai e2e de l'ancien code.
const railsCas = {
  genre: 'corps',
  wording: 'rails',
  local: true,
  vision: false,
  body: {
    messages: [
      { role: 'system', content: LOCAL_LINE + '\n\nContexte fourni par l’utilisateur au démarrage de cette conversation :\nTout en noir et blanc.' },
      ...railsImage.request.messages.slice(1).map(m => ({ ...m })),
    ],
    conversationId: '55555555-5555-4555-8555-555555555555',
    turnId: '66666666-6666-4666-8666-666666666666',
    thinking: false,
    project: 'inbox',
  },
  references: [],
  runs: [],
  takes: [],
  projectName: '',
  elsewhere: {},
  // Le workflow que l'essai enregistre (tests/model-wording.mjs, localMoodix), prêt.
  workflows: [
    {
      schemaVersion: 1,
      id: 'rails-image',
      name: 'Image locale',
      description: 'Creer une image',
      enabled: true,
      pipeline: 'krea2',
      mediaType: 'image',
      components: Object.fromEntries(['model', 'textEncoder', 'tokenizer', 'vae'].map(k => [k, { policy: 'fixed', asset: k }])),
      parameters: {
        prompt: { policy: 'model', type: 'string' },
        seed: { policy: 'fixed', value: 5 },
        width: { policy: 'fixed', value: 512 },
        height: { policy: 'fixed', value: 512 },
        steps: { policy: 'fixed', value: 8 },
        cfg: { policy: 'fixed', value: 1 },
        denoise: { policy: 'fixed', value: 1 },
      },
      loras: [],
      references: [],
      ready: true,
    },
  ],
  enabled: true,
  maxIterations: 5,
  turns: 0,
  reads: 0,
  maxOutputTokens: 4096,
};
cas.push(railsCas);

// ——— L'ancien code ———
async function ancien(un) {
  switch (un.genre) {
    case 'nombre':
      return String(un.x);
    case 'json':
      return JSON.stringify(JSON.parse(un.texte));
    case 'phrase': {
      const dernier = un.messages.at(-1).content;
      const call = { id: 'call_1', type: 'function', function: { name: 'extend_video', arguments: '{"prompt":"x"}' } };
      let filmDit = null;
      try {
        filmDit = film.filmRequest({ function: { arguments: '' } }, un.messages);
        filmDit = { ...filmDit, call: null };
      } catch {
        filmDit = null;
      }
      return JSON.stringify({
        marks: marked.marksAsked(un.messages),
        markTool: marked.markToolFor(un.messages) !== null,
        images: imagesAsked(un.messages),
        reel: film.asksForReel(un.messages),
        film: filmDit,
        suite: unaskedSuite(un.messages, call),
        cited: citedIn(dernier),
        refs: citedNumbers(un.messages),
        named: namedTakes(dernier),
        takeTools: takeToolsFor(un.messages).length,
      });
    }
    case 'definitions': {
      const tools = await new ToolCatalog({ list: async () => structuredClone(un.workflows) }).definitions(un.available, { wording: un.wording });
      return JSON.stringify({ tools, clips: tools.clips ?? null });
    }
    case 'page': {
      const conversationInstructions = un.conversationInstructions;
      const context = conversationInstructions ?? (un.empty ? un.global || '' : '');
      const instructions = context ? '\n\nContexte fourni par l’utilisateur au démarrage de cette conversation :\n' + context : '';
      return JSON.stringify([{ role: 'system', content: LOCAL_LINE + instructions }, ...settledNotes(closedCalls(un.messages))]);
    }
    case 'serie':
      return seriesContent(un.contents, un.total, { stopped: un.stopped });
    case 'directeur': {
      const d = directeur(un),
        table = await d.table(),
        firsts = await d.firsts(),
        steers = [];
      for (const demande of un.demandes)
        try {
          steers.push(
            await d.steer({ verb: demande.verb, args: structuredClone(demande.args), byHand: Boolean(demande.byHand), mediaOf: async source => source.media ?? 'image' }),
          );
        } catch (error) {
          steers.push('ERREUR ' + error.message);
        }
      const tools = await new ToolCatalog({ list: async () => structuredClone(un.workflows) }).definitions(un.available, { wording: un.wording }),
        adapted = await d.adapt(tools, { available: un.available, capable: un.wording === 'capable' });
      return JSON.stringify({ table, firsts, steers, tools: adapted, clips: adapted.clips ?? null });
    }
    case 'corps': {
      let payload;
      try {
        payload = chatPayload(!un.local && !un.vision ? withoutImages(un.body) : un.body, un.vision, un.maxOutputTokens);
      } catch (error) {
        return 'ERREUR ' + error.message;
      }
      const definitions = await includeTools(un)(payload, un.body);
      let filmDit = null;
      if (un.wording !== 'capable' && film.asksForReel(un.body.messages) && definitions.some(item => item.function.name === film.FILM_TOOL)) {
        const args = JSON.stringify({ request: film.lastAsked(un.body.messages).slice(0, film.FILM_REQUEST) }),
          call = { id: 'call_film', type: 'function', function: { name: film.FILM_TOOL, arguments: args } };
        try {
          filmDit = film.filmRequest(call, un.body.messages);
        } catch (error) {
          filmDit = error.message;
        }
      }
      const envoye = !un.preset
        ? localRequest(un.profile ? PROFILES[un.profile] : null, payload)
        : ['chatgpt', 'claude'].includes(un.preset)
          ? payload
          : lighterBody(remoteBody(payload, { preset: un.preset, model: un.model, effort: un.effort }), un.level);
      return JSON.stringify({ sent: JSON.stringify(envoye), film: filmDit });
    }
  }
  throw new Error('genre inconnu ' + un.genre);
}

const attendus = [];
for (const un of cas) attendus.push(await ancien(un));
// La demande du fichier de référence (0.6.39) et celle que l'ancien code refait ici sont la même : la lecture de
// includeTools dans server.mjs est fidèle.
{
  const rejouee = JSON.parse(JSON.parse(attendus.at(-1)).sent),
    reference = railsImage.request;
  const pareil = JSON.stringify({ messages: rejouee.messages, tools: rejouee.tools, tool_choice: rejouee.tool_choice }) === JSON.stringify(reference);
  console.log(`Référence rails-wording.json rejouée par l'ancien code : ${pareil ? 'identique' : 'DIFFÉRENTE'}`);
}

const entree = join(travail, 'cas.json');
writeFileSync(entree, JSON.stringify(cas));
const sortie = execFileSync(programme, [join(racine, 'runner', 'families')], {
  input: readFileSync(entree),
  maxBuffer: 1 << 30,
}).toString('utf8');
const obtenus = JSON.parse(sortie);
{
  const envoye = JSON.parse(JSON.parse(obtenus.at(-1)).sent),
    pareil = JSON.stringify({ messages: envoye.messages, tools: envoye.tools, tool_choice: envoye.tool_choice }) === JSON.stringify(railsImage.request);
  console.log(`Référence rails-wording.json refaite par moodix-agent : ${pareil ? 'identique' : 'DIFFÉRENTE'}`);
}

const parGenre = {};
let differences = 0;
const ecarts = [];
cas.forEach((un, rang) => {
  const compte = (parGenre[un.genre] ??= { cas: 0, differences: 0 });
  compte.cas++;
  if (obtenus[rang] !== attendus[rang]) {
    compte.differences++;
    differences++;
    ecarts.push({ rang, genre: un.genre, entree: un.genre === 'phrase' ? un.messages.at(-1).content : un.genre === 'corps' ? un.body.messages.at(-1).content : un, attendu: attendus[rang], obtenu: obtenus[rang] });
  }
});
writeFileSync(join(travail, 'ecarts.json'), JSON.stringify(ecarts, null, 1));
for (const [genre, { cas: nombre, differences: d }] of Object.entries(parGenre)) console.log(`${genre} : ${nombre} cas, ${d} différence(s)`);
console.log(`En tout : ${cas.length} cas, ${differences} différence(s). Phrases : ${phrases.length}.`);
if (ecarts.length) {
  const premier = ecarts[0];
  let a = 0;
  while (a < premier.attendu.length && premier.attendu[a] === premier.obtenu[a]) a++;
  console.log(`Premier écart (${premier.genre}, cas ${premier.rang}) au caractère ${a} :`);
  console.log('  attendu :', JSON.stringify(premier.attendu.slice(Math.max(0, a - 120), a + 160)));
  console.log('  obtenu  :', JSON.stringify(premier.obtenu.slice(Math.max(0, a - 120), a + 160)));
}
process.exitCode = differences ? 1 : 0;
