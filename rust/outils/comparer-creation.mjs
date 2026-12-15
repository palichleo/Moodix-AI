// Compare le travail que le moteur Python reçoit d'une création, ancien serveur (lib/tool-runtime.mjs : request,
// revise, execute, #prepareJob) contre moodix-create (Createur : proposer, reviser, accepter), au caractère près, sur
// une grille de propositions : chaque workflow livré et chacun de ses verbes, texte seul, avec images, vidéo de début et
// de fin, suite d'une vidéo, LoRA, formats, durées, graines, caméra, distribution, séries, changements sur la carte.
// Les deux côtés ont le même registre factice (chaque fichier là, sous un chemin factice) et le même moteur factice ;
// seuls le nom du fichier à venir, les copies des entrées et l'identifiant du travail, tirés au hasard, sont rendus
// égaux. Rien ne se lance sur la carte.
//
//   node rust/outils/comparer-creation.mjs <programme> <dossier de travail>
//
// <programme> : rust/target/…/examples/comparer_creation(.exe) (cargo build -p moodix-create --example comparer_creation).

import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { randomUUID } from 'node:crypto';

const [programme, travail] = process.argv.slice(2);
const racine = resolve(import.meta.dirname, '..', '..');
const lib = name => pathToFileURL(join(racine, 'lib', name)).href;
const { NativeWorkflowCatalog } = await import(lib('native-workflows.mjs'));
const { ToolRuntime } = await import(lib('tool-runtime.mjs'));
const { family } = await import(lib('families.mjs'));

const faux = process.platform === 'win32' ? 'C:\\faux' : '/faux';
rmSync(travail, { recursive: true, force: true });
mkdirSync(travail, { recursive: true });
const utilisateur = join(travail, 'workflows');
mkdirSync(utilisateur, { recursive: true });

const C = '11111111-1111-4111-8111-111111111111',
  I1 = '22222222-2222-4222-8222-222222222222',
  V1 = '33333333-3333-4333-8333-333333333333';
const livres = readdirSync(join(racine, 'runner', 'workflows'))
  .filter(nom => nom.endsWith('.json'))
  .sort()
  .map(nom => JSON.parse(readFileSync(join(racine, 'runner', 'workflows', nom), 'utf8')));
const ltx = livres.find(w => w.pipeline === 'ltx25').id,
  krea = livres.find(w => w.pipeline === 'krea2').id;

// Les deux prises d'où partent les entrées : une image, une vidéo de LTX 2.5.
const prises = [
  {
    id: I1,
    conversationId: C,
    workflowId: krea,
    workflowName: 'Krea 2',
    prompt: 'Une image',
    parameters: { pipeline: 'krea2', width: 1024, height: 768 },
    provider: 'native',
    createdAt: '2026-12-15T10:00:00.000Z',
    outputs: [{ source: { filename: 'i1.png', subfolder: 'image', type: 'output' }, take: 1, width: 1024, height: 768 }],
  },
  {
    mediaType: 'video',
    id: V1,
    conversationId: C,
    workflowId: ltx,
    workflowName: 'LTX 2.5',
    prompt: 'Une vidéo',
    parameters: { pipeline: 'ltx25', width: 768, height: 512, frames: 121, fps: 24 },
    provider: 'native',
    createdAt: '2026-12-15T10:01:00.000Z',
    outputs: [{ source: { filename: 'v1.mp4', subfolder: 'video', type: 'output' }, take: 2, width: 768, height: 512 }],
  },
];
const fichiersDesPrises = { [I1]: ['image', 'i1.png', 'image/png'], [V1]: ['video', 'v1.mp4', 'video/mp4'] };

// Les cas de la grille.
const cas = [];
const image = { output: I1 },
  video = { output: V1 };
for (const w of livres) {
  const manifeste = family(w.pipeline);
  for (const verbe of manifeste.tasks ?? []) {
    const base = { prompt: 'Un renard roux dans la neige, lumière du matin', workflow: w.id, seed: 11 };
    const ajouter = (variante, args, edits) => cas.push({ nom: `${w.pipeline} · ${verbe} · ${variante}`, verbe, args, ...(edits ? { edits } : {}) });
    const roles = Object.fromEntries(w.references.map(r => [r.role, true]));
    if (verbe === 'upscale' || verbe === 'interpolate') {
      ajouter('source', { workflow: w.id, seed: 5, source: w.mediaType === 'video' ? video : image });
      continue;
    }
    if (verbe === 'create_object') {
      ajouter('une image', { workflow: w.id, seed: 3, images: [image] });
      ajouter('une image seule', { workflow: w.id, seed: 3, images: image });
      continue;
    }
    if (verbe === 'extend_video') {
      ajouter('suite', { ...base, source: video });
      ajouter('suite 6 s', { ...base, source: video, duration: 6 });
      continue;
    }
    if (verbe === 'replace_character' || verbe === 'refilm_video') {
      ajouter('sans entrée (refus)', base);
      if (verbe === 'refilm_video') {
        const clip = { workflow: w.id, seed: 7, source: video };
        ajouter('caméra tenue', { ...clip, camera: { azimuth: 30, elevation: 10 } });
        ajouter('mouvement et pivot', { ...clip, camera: { azimuth: -40, elevation: 15, distance: 1 }, camera_start: { azimuth: 0, elevation: 0 }, pivot: { x: 0.4, y: 0.6 } });
        ajouter('taille choisie', { ...clip, camera: { azimuth: 30, elevation: 10 }, size: { width: 512, height: 352 } });
        ajouter('caméra changée sur la carte', { ...clip, camera: { azimuth: 30, elevation: 10 } }, { camera: { azimuth: -20, elevation: 5 }, camera_start: { azimuth: 10, elevation: 0 } });
        ajouter('taille changée sur la carte (refus)', { ...clip, camera: { azimuth: 30, elevation: 10 } }, { width: 512 });
        ajouter('taille trop grande (refus)', { ...clip, camera: { azimuth: 30, elevation: 10 }, size: { width: 1024, height: 704 } });
        ajouter('autre forme (refus)', { ...clip, camera: { azimuth: 30, elevation: 10 }, size: { width: 512, height: 512 } });
        ajouter('hors des bornes (refus)', { ...clip, camera: { azimuth: 120, elevation: 10 } });
        ajouter('trop près (refus)', { ...clip, camera: { azimuth: 1, elevation: 1 } });
        ajouter('sans caméra (refus)', clip);
        ajouter('image (refus)', { ...clip, source: image, camera: { azimuth: 30, elevation: 10 } });
        ajouter('distance (refus)', { ...clip, camera: { azimuth: 30, elevation: 10, distance: 1.5 } });
      }
      continue;
    }
    ajouter('texte seul', base);
    ajouter('graine 0', { ...base, seed: 0 });
    if (w.mediaType === 'video') {
      ajouter('16:9 et 5 s', { ...base, format: '16:9', duration: 5 });
      ajouter('9:16 et 30 s', { ...base, format: '9:16', duration: 30 });
      ajouter('caméra', { ...base, camera: 'dolly_in', camera_speed: 'slow' });
      ajouter('distribution', { ...base, cast: [{ name: 'Léa', always: 'cheveux roux, manteau vert' }] });
      if (roles.start_image) ajouter('image de début', { ...base, start_image: image });
      if (roles.start_image && roles.end_image) ajouter('début et fin', { ...base, start_image: image, end_image: image });
      if (roles.msr_image || roles.reference_image) ajouter('sujet', { ...base, reference: [image] });
      ajouter('version finale', base, { stage: 'final' });
      ajouter('prompt changé', base, { prompt: 'Un loup gris sous la pluie' });
    } else if (w.mediaType === 'image') {
      ajouter('16:9 (ignoré)', { ...base, format: '16:9' });
      ajouter('taille changée', base, { width: 1344, height: 768 });
      if (roles.img2img || roles.edit_image) ajouter('image à modifier', { ...base, source: image });
      if (roles.reference_image) ajouter('référence', { ...base, source: image, reference: [image] });
      ajouter('série (première)', { ...base, series: ['Un chat'] });
      if (manifeste.parameters?.angle !== undefined || ['krea2', 'moss', 'qwen_image_edit'].includes(w.pipeline))
        ajouter('angle', { ...base, camera: 'angle:front:high:wide' });
    } else if (w.mediaType === 'audio') {
      ajouter('durée 8 s', { ...base, duration: 8 });
    }
    const assistant = (w.loras ?? []).find(l => l.enabled?.policy === 'model');
    if (assistant) ajouter('LoRA', { ...base, loras: { [assistant.id]: { enabled: true, strength: 0.6 } } });
  }
}

// Demandées par Moodix AI (pas de la main de l'utilisateur) : le routeur choisit le modèle, la carte d'une vidéo garde ce
// qu'il ne prend pas.
const chat = (nom, verbe, args) => cas.push({ nom: 'Moodix AI · ' + nom, verbe, args, chat: true });
chat('vidéo, texte seul', 'create_video', { prompt: 'Un phare dans la tempête', seed: 21 });
chat('vidéo, 7 s', 'create_video', { prompt: 'Un phare dans la tempête', seed: 21, duration: 7 });
chat('vidéo depuis une image', 'create_video', { prompt: 'Le renard court', seed: 21, start_image: image });
chat('vidéo, sujets', 'create_video', { prompt: 'Le renard court', seed: 21, reference: [image, image] });
chat('suite', 'extend_video', { prompt: 'La suite', seed: 21, source: video });
chat('image, texte seul', 'create_image', { prompt: 'Un phare', seed: 21 });
chat('image, une référence', 'create_image', { prompt: 'Le même en hiver', seed: 21, reference: [image] });
chat('image à modifier', 'create_image', { prompt: 'Le même en hiver', seed: 21, source: image });
chat('son', 'create_audio', { prompt: 'Le vent dans les pins', seed: 21 });
chat('agrandir', 'upscale', { source: image, seed: 21 });

// L'ancien côté : ToolRuntime sur le vrai catalogue (registre factice), une galerie et un moteur factices.
const registre = {
  async resolve(id, { kind }) {
    return { id, path: join(faux, kind, id), kind };
  },
  async pick(role) {
    return { path: join(faux, 'auto', role), automatic: true };
  },
};
const capacites = Object.fromEntries(livres.map(w => [w.pipeline, { ready: true }]));
const catalogue = new NativeWorkflowCatalog(utilisateur, {
  assets: registre,
  builtin: join(racine, 'runner', 'workflows'),
  capabilities: capacites,
});
let recu = null;
const client = {
  status: async () => ({ idle: true }),
  stage: async () => ({ path: 'COPIE' }),
  upload: async () => ({ path: 'COPIE' }),
  preflight: async () => ({ ok: true }),
  run: async job => {
    recu = job;
    return {
      jobId: job.id,
      outputs: [{ filename: job.outputName + '.png', subfolder: 'image', type: 'output', width: 1, height: 1 }],
      metadata: { parameters: job.parameters },
    };
  },
  free: async () => ({ released: true }),
};
const faites = [];
const galerie = {
  async get(conversationId, id) {
    const prise = prises.find(p => p.id === id && p.conversationId === conversationId);
    if (!prise) throw Object.assign(new Error('Entrée ou copie d’analyse introuvable.'), { status: 404 });
    return structuredClone(prise);
  },
  async list(conversationId) {
    return { runs: faites.filter(r => r.conversationId === conversationId) };
  },
  async put(record) {
    faites.push(record);
    return record;
  },
};
const runtime = new ToolRuntime({
  engine: { local: false, busy: false, state: 'stopped' },
  catalog: catalogue,
  gallery: galerie,
  resources: null,
  getConfig: () => ({ enabled: true, autoAllow: false, autoAllowVideos: true, maxIterations: 100 }),
  engineConfig: () => ({}),
  clientFactory: () => client,
  sourceMedia: async ref => {
    const [, nom, mime] = fichiersDesPrises[ref.output_id] ?? [];
    const prise = prises.find(p => p.id === ref.output_id);
    return { path: nom, mime, name: 'Prise ' + prise?.outputs[0].take, info: { size: 10 }, handle: { close: async () => {} } };
  },
});

function normaliserTravail(job) {
  if (job.outputName !== undefined) job.outputName = 'SORTIE';
  if (job.id !== undefined) job.id = 'TRAVAIL';
  for (const reference of job.references ?? []) if (reference.path !== undefined) reference.path = 'COPIE';
  return job;
}
function normaliserProposition(vue) {
  vue.requestId = 'R';
  vue.approvalToken = 'J';
  if (vue.series?.id) vue.series.id = 'S';
  if (/^call_[0-9a-f]{24}$/.test(vue.call?.id ?? '')) vue.call.id = 'APPEL';
  return vue;
}
function normaliserFiche(fiche) {
  fiche.id = 'PRISE';
  fiche.createdAt = 'QUAND';
  if (/^call_[0-9a-f]{24}$/.test(fiche.callId ?? '')) fiche.callId = 'APPEL';
  for (const cle of ['generation_duration_ms', 'runner_duration_ms', 'generation_time']) if (fiche.parameters?.[cle] !== undefined) fiche.parameters[cle] = 'T';
  // Rangée comme la galerie la garde (`record()` de lib/gallery.mjs, `reordonner` de moodix-store) : l'ordre de ses clés,
  // la source d'une sortie réduite à son fichier.
  const cles = ['mediaType', 'id', 'conversationId', 'workflowId', 'workflowName', 'prompt', 'parameters', 'provider', 'comfyUrl', 'createdAt', 'outputs', 'analysis', 'callId', 'bobine'];
  const rangee = Object.fromEntries(cles.filter(cle => fiche[cle] !== undefined).map(cle => [cle, fiche[cle]]));
  rangee.outputs = (rangee.outputs ?? []).map(({ take, ...sortie }) => ({
    ...(sortie.source ? { source: { filename: 'SORTIE', subfolder: sortie.source.subfolder, type: 'output' } } : {}),
    ...(sortie.width !== undefined ? { width: sortie.width, height: sortie.height } : {}),
  }));
  return rangee;
}
function normaliser(texte) {
  const { travail, proposition, fiche } = JSON.parse(texte);
  return JSON.stringify({ travail: normaliserTravail(travail), proposition: normaliserProposition(proposition), fiche: normaliserFiche(fiche) });
}

async function ancien(un) {
  recu = null;
  try {
    const appel = {
      id: 'call_comparaison00000000001',
      type: 'function',
      function: { name: un.verbe, arguments: JSON.stringify(un.args) },
    };
    let proposee = await runtime.request([appel], { conversationId: C, turnId: randomUUID(), messages: [], byHand: !un.chat });
    if (proposee.kind || proposee.missing) return 'AUTRE ' + (proposee.kind ?? 'missing');
    if (un.edits)
      proposee = await runtime.revise({ requestId: proposee.requestId, approvalToken: proposee.approvalToken, edits: un.edits });
    await runtime.execute({ requestId: proposee.requestId, permission: 'once', approvalToken: proposee.approvalToken, studio: true });
    await runtime.finished;
    if (!recu) return 'RIEN ' + (runtime.status()?.error ?? '');
    return normaliser(JSON.stringify({ travail: recu, proposition: proposee, fiche: faites.at(-1) }));
  } catch (erreur) {
    return 'REFUS ' + erreur.message;
  }
}

const resultats = [];
for (const un of cas) resultats.push(await ancien(un));
writeFileSync(join(travail, 'cas.json'), JSON.stringify({ conversation: C, prises, fichiers: fichiersDesPrises, cas }));
const nouveaux = execFileSync(programme, [join(travail, 'cas.json'), join(travail, 'nouveau')], {
  maxBuffer: 1 << 30,
  encoding: 'utf8',
})
  .split('\n')
  .map(ligne => (ligne.startsWith('{') ? normaliser(ligne) : ligne));
let pareils = 0;
const ecarts = [];
for (const [rang, un] of cas.entries()) {
  if (nouveaux[rang] === resultats[rang]) pareils++;
  else ecarts.push({ nom: un.nom, ancien: resultats[rang], nouveau: nouveaux[rang] });
}
const faits = resultats.filter(r => r.startsWith('{')).length,
  refus = resultats.filter(r => r.startsWith('REFUS ')).length;
console.log(`${pareils} / ${cas.length} cas identiques au caractère près (${faits} travaux envoyés au moteur, ${refus} refus de l'ancien code)`);
writeFileSync(join(travail, 'ecarts.json'), JSON.stringify(ecarts, null, 2));
if (ecarts.length) {
  console.log(`${ecarts.length} écarts : ${join(travail, 'ecarts.json')}`);
  for (const ecart of ecarts.slice(0, 5)) console.log('-', ecart.nom, '\n  ancien :', ecart.ancien.slice(0, 300), '\n  nouveau:', String(ecart.nouveau).slice(0, 300));
}
process.exit(0);
