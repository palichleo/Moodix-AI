// Compare ce que l'utilisateur voit et ce que le moteur Python reçoit d'une création, ancien serveur
// (lib/tool-runtime.mjs : request, revise, execute, again, remake) contre moodix-create (Createur : proposer, reviser,
// accepter, relancer, refaire), au caractère près, ÉTAPE PAR ÉTAPE. Chaque cas est une suite d'étapes sur la même
// proposition : la demande, puis des changements sur sa carte (modèle, rôles, images ajoutées, déplacées, retirées,
// prompt, taille, durée, graine, version, LoRA, caméra…), « Générer », « Relancer », « Modifier la proposition »,
// « Refaire », une nouvelle demande sur la prise faite (brouillon promu, suite, vidéo d'origine). Après chaque étape :
// la proposition montrée, ou le refus et ses mots ; à « Générer », le travail reçu par le moteur et la fiche de la prise.
//
// Trois parts : la grille (chaque workflow livré et chacun de ses verbes, une révision au plus), des suites écrites à
// la main pour chaque façon de changer une proposition, et des suites tirées au hasard (graine fixe : rejouables), de
// 2 à 6 révisions chacune. Deux mondes : tout prêt ; et un où pi H3 attend son moteur (téléchargement offert depuis la
// carte) et Wan 2.2 n'a pas le matériel qu'il faut.
//
// Les deux côtés ont le même registre factice (chaque fichier là, sous un chemin factice) et le même moteur factice ;
// seuls le nom du fichier à venir, les copies des entrées, les identifiants tirés au hasard (travail, demande, jeton,
// prises faites) et la graine tirée par « Refaire » sont rendus égaux. Rien ne se lance sur la carte.
//
//   node rust/outils/comparer-creation.mjs <programme> <dossier de travail> [nombre de suites tirées] [graine]
//
// <programme> : rust/target/…/examples/comparer_creation(.exe) (cargo build -p moodix-create --example comparer_creation).

import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { open } from 'node:fs/promises';
import { crc32, deflateSync } from 'node:zlib';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { randomUUID } from 'node:crypto';

const [programme, travail, tiragesDits, graineDite] = process.argv.slice(2);
const TIRAGES = Number(tiragesDits ?? 520),
  GRAINE = Number(graineDite ?? 1512);
const racine = resolve(import.meta.dirname, '..', '..');
const lib = name => pathToFileURL(join(racine, 'lib', name)).href;
const { NativeWorkflowCatalog } = await import(lib('native-workflows.mjs'));
const { ToolRuntime } = await import(lib('tool-runtime.mjs'));
const { family } = await import(lib('families.mjs'));
const { GenerationService } = await import(lib('generation-service.mjs'));

const faux = process.platform === 'win32' ? 'C:\\faux' : '/faux';
rmSync(travail, { recursive: true, force: true });
mkdirSync(travail, { recursive: true });

const C = '11111111-1111-4111-8111-111111111111',
  I1 = '22222222-2222-4222-8222-222222222222',
  V1 = '33333333-3333-4333-8333-333333333333',
  // Une image que l'utilisateur nomme dans sa demande (« #ref1 ») et qu'aucune proposition ne prend.
  R1 = '44444444-4444-4444-8444-444444444444',
  // Une autre conversation du projet, et une vidéo qui y a été faite.
  C2 = '55555555-5555-4555-8555-555555555555',
  V2 = '66666666-6666-4666-8666-666666666666';
const livres = readdirSync(join(racine, 'runner', 'workflows'))
  .filter(nom => nom.endsWith('.json'))
  .sort()
  .map(nom => JSON.parse(readFileSync(join(racine, 'runner', 'workflows', nom), 'utf8')));
const id = pipeline => livres.find(w => w.pipeline === pipeline).id;
const LTX = id('ltx25'),
  KREA = id('krea2'),
  MINIMAX = id('minimax_h3'),
  PI = id('pi_h3'),
  WAN = id('wan22'),
  QWEN = id('qwen_image_edit'),
  REFILM = id('ltx25_refilm'),
  UPSCALE_VIDEO = id('realesrgan_video'),
  RIFE = id('rife'),
  MOSS = id('moss');
const LORA_LTX = livres.find(w => w.id === LTX).loras.find(l => l.enabled?.policy === 'model').id;

// Les deux prises d'où partent les entrées : une image, une vidéo de LTX 2.5.
const prises = [
  {
    id: I1,
    conversationId: C,
    workflowId: KREA,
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
    workflowId: LTX,
    workflowName: 'LTX 2.5',
    prompt: 'Une vidéo',
    parameters: { pipeline: 'ltx25', width: 768, height: 512, frames: 121, fps: 24 },
    provider: 'native',
    createdAt: '2026-12-15T10:01:00.000Z',
    outputs: [{ source: { filename: 'v1.mp4', subfolder: 'video', type: 'output' }, take: 2, width: 768, height: 512 }],
  },
  {
    mediaType: 'video',
    id: V2,
    conversationId: C2,
    workflowId: LTX,
    workflowName: 'LTX 2.5',
    prompt: 'Une vidéo d’ailleurs',
    parameters: { pipeline: 'ltx25', width: 512, height: 768, frames: 97, fps: 24 },
    provider: 'native',
    createdAt: '2026-12-15T10:02:00.000Z',
    outputs: [{ source: { filename: 'v2.mp4', subfolder: 'video', type: 'output' }, take: 3, width: 512, height: 768 }],
  },
];
const fichiersDesPrises = { [I1]: ['image', 'i1.png', 'image/png'], [V1]: ['video', 'v1.mp4', 'video/mp4'], [V2]: ['video', 'v2.mp4', 'video/mp4'] };
// Les images jointes à un message du Chat : une en paysage gardée en original (son fichier dans la conversation), une en
// portrait dont le modèle n'a que la copie.
function png(largeur, hauteur) {
  const morceau = (genre, donnees) => {
    const tete = Buffer.alloc(8);
    tete.writeUInt32BE(donnees.length, 0);
    tete.write(genre, 4, 'ascii');
    const fin = Buffer.alloc(4);
    fin.writeUInt32BE(crc32(Buffer.concat([tete.subarray(4), donnees])), 0);
    return Buffer.concat([tete, donnees, fin]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(largeur, 0);
  ihdr.writeUInt32BE(hauteur, 4);
  ihdr.set([8, 2, 0, 0, 0], 8);
  const lignes = Buffer.alloc((largeur * 3 + 1) * hauteur);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), morceau('IHDR', ihdr), morceau('IDAT', deflateSync(lignes)), morceau('IEND', Buffer.alloc(0))]);
}
const PIECE = 'original-' + 'ab'.repeat(32) + '.png',
  PAYSAGE = png(640, 360),
  PORTRAIT = png(360, 640);
const MESSAGES = [
  {
    role: 'user',
    content: [
      { type: 'text', text: 'Avec ces deux images' },
      { type: 'image_url', image_url: { url: 'data:image/png;base64,' + PAYSAGE.toString('base64') }, file: PIECE },
      { type: 'image_url', image_url: { url: 'data:image/png;base64,' + PORTRAIT.toString('base64') } },
    ],
  },
];
// Les LoRA que l'utilisateur a gardés pour trois modèles (« Enregistrer » du Studio) : l'un dans son dossier, l'autre parti.
const STYLE = 'mon-style.safetensors';
const PREREGLAGES = {
  models: Object.fromEntries(
    [LTX, KREA, PI].map(w => [w, { styles: [{ name: STYLE, strength: 0.7 }, { name: 'parti.safetensors', strength: 1 }], savedAt: '2026-12-15T09:00:00.000Z' }]),
  ),
};

const appel = (verbe, args, plus = {}) => ({ op: 'appel', verbe, args, ...plus });
const reviser = edits => ({ op: 'reviser', edits });
const ACCEPTER = { op: 'accepter' },
  RELANCER = { op: 'relancer' },
  MODIFIER = { op: 'relancer', modifier: true },
  REFAIRE = { op: 'refaire' };

// --- La grille : chaque workflow livré, chacun de ses verbes, une révision au plus ------------------------------------

const grille = [];
const image = { output: I1 },
  video = { output: V1 };
for (const w of livres) {
  const manifeste = family(w.pipeline);
  for (const verbe of manifeste.tasks ?? []) {
    const base = { prompt: 'Un renard roux dans la neige, lumière du matin', workflow: w.id, seed: 11 };
    const ajouter = (variante, args, edits) =>
      grille.push({
        nom: `${w.pipeline} · ${verbe} · ${variante}`,
        etapes: [appel(verbe, args), ...(edits ? [reviser(edits)] : []), ACCEPTER],
      });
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
const chat = (nom, verbe, args) => grille.push({ nom: 'Moodix AI · ' + nom, etapes: [appel(verbe, args, { chat: true }), ACCEPTER] });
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

// --- Les suites écrites à la main --------------------------------------------------------------------------------------

const P = 'Un renard roux dans la neige, lumière du matin';
// La version finale du dernier brouillon fait (`reuse_output`) : comme Moodix AI la demande.
const PROMU = { reuse_output: '$PRISE', stage: 'final', intention: 'La version finale du brouillon.', prompt: P };
const cite = [{ id: R1, label: '#ref1', reference: 1 }];
const aLaMain = [];
const suite = (nom, ...etapes) => aLaMain.push({ nom, etapes });
const parChat = (verbe, args, plus = {}) => appel(verbe, args, { chat: true, ...plus });

// Changer de modèle sur la carte d'une vidéo de Moodix AI : la graine tapée, la durée, la taille, la version, les images.
suite('modèle : graine, version, durée gardées', parChat('create_video', { prompt: P, seed: 21, duration: 7 }), reviser({ seed: 99 }), reviser({ stage: 'final' }), reviser({ workflow: MINIMAX }), reviser({ workflow: PI }), reviser({ workflow: LTX }), ACCEPTER);
suite('modèle : durée choisie sur la carte', parChat('create_video', { prompt: P, seed: 21 }), reviser({ frames: 49 }), reviser({ workflow: PI }), reviser({ workflow: LTX }), ACCEPTER);
suite('modèle : taille choisie sur la carte', parChat('create_video', { prompt: P, seed: 21, format: '9:16' }), reviser({ width: 1280, height: 704 }), reviser({ workflow: MINIMAX }), reviser({ workflow: LTX }), ACCEPTER);
suite('modèle : prompt et version avec le modèle', parChat('create_video', { prompt: P, seed: 21 }), reviser({ workflow: PI, prompt: 'Un loup gris', stage: 'final' }), reviser({ workflow: LTX, seed: 5 }), ACCEPTER);
suite('modèle : sans version (Wan 2.2) puis avec', parChat('create_video', { prompt: P, seed: 21, start_image: image }), reviser({ stage: 'final' }), reviser({ workflow: WAN }), reviser({ workflow: PI }), ACCEPTER);
suite('modèle : image de début tenue et grisée', parChat('create_video', { prompt: P, seed: 21, start_image: image, reference: [image, image] }), reviser({ workflow: MINIMAX }), reviser({ remove: { held: 0 } }), reviser({ workflow: LTX }), ACCEPTER);
suite('modèle : grisée puis remise', parChat('create_video', { prompt: P, seed: 21, start_image: image, reference: [image] }), reviser({ workflow: MINIMAX }), reviser({ workflow: LTX }), reviser({ workflow: PI }), reviser({ workflow: LTX }), ACCEPTER);
suite('modèle : sujets ajoutés puis retirés', parChat('create_video', { prompt: P, seed: 21, reference: [image, image] }), reviser({ workflow: MINIMAX }), reviser({ add: { role: 'reference', source: image } }), reviser({ remove: { input: 0 } }), reviser({ workflow: WAN }), reviser({ workflow: LTX }), ACCEPTER);
suite('modèle : avec une image ajoutée (refus)', parChat('create_video', { prompt: P, seed: 21 }), reviser({ workflow: PI, add: { role: 'start_image', source: image } }), reviser({ workflow: PI, loras: {} }), reviser({ workflow: 'inconnu' }), ACCEPTER);
suite('modèle : d’une proposition de la main (refus)', appel('create_video', { prompt: P, seed: 21, workflow: LTX }), reviser({ workflow: PI }), reviser({ workflow: LTX }), ACCEPTER);
suite('modèle : suite de Moodix AI', parChat('extend_video', { prompt: P, seed: 21, source: video }), reviser({ workflow: MINIMAX }), reviser({ workflow: PI }), reviser({ frames: 97 }), reviser({ workflow: LTX }), ACCEPTER);
suite('modèle : son changé', parChat('create_video', { prompt: P, seed: 21 }), reviser({ audio: false }), reviser({ workflow: PI }), reviser({ workflow: LTX }), ACCEPTER);
// Les LoRA gardés pour un modèle, pris par une demande du Chat : ceux du modèle choisi, jamais ceux de l'autre.
suite('gardés : vidéo, modèle changé', parChat('create_video', { prompt: P, seed: 21 }, { saved: true }), reviser({ workflow: MINIMAX }), reviser({ workflow: PI }), reviser({ prompt: 'Autre' }), reviser({ workflow: LTX }), ACCEPTER, RELANCER, ACCEPTER, REFAIRE, ACCEPTER);
suite('gardés : image, puis choisis à la main', parChat('create_image', { prompt: P, seed: 21 }, { saved: true }), reviser({ width: 1344, height: 768 }), reviser({ styles: [] }), reviser({ prompt: 'Autre' }), ACCEPTER, MODIFIER, reviser({ styles: [{ name: STYLE }] }), ACCEPTER);
suite('gardés : jamais pour une suite', parChat('extend_video', { prompt: P, seed: 21, source: video }, { saved: true }), reviser({ workflow: MINIMAX }), reviser({ workflow: LTX }), ACCEPTER);
// Les images jointes au message.
const joint = (verbe, args) => parChat(verbe, args, { messages: MESSAGES });
suite('jointe : début d’une vidéo, modèle changé', joint('create_video', { prompt: P, seed: 21, start_image: { image: 0 } }), reviser({ prompt: 'Autre' }), reviser({ workflow: MINIMAX }), reviser({ workflow: LTX }), reviser({ stage: 'final' }), ACCEPTER, RELANCER, ACCEPTER, REFAIRE, ACCEPTER);
suite('jointe : sujet devenu image de début, le format la suit', joint('create_video', { prompt: P, seed: 21, reference: [{ image: 0 }] }), reviser({ references: [{ index: 0, role: 'start_image' }] }), reviser({ stage: 'final' }), reviser({ references: [{ index: 0, role: 'msr_image' }] }), ACCEPTER, MODIFIER, ACCEPTER);
suite('jointe : portrait sans fichier', joint('create_video', { prompt: P, seed: 21, start_image: { image: 1 } }), reviser({ workflow: PI }), reviser({ add: { role: 'end_image', source: image } }), ACCEPTER, REFAIRE, ACCEPTER);
suite('jointe : deux sujets, puis l’un en début', joint('create_video', { prompt: P, seed: 21, reference: [{ image: 0 }, { image: 1 }] }), reviser({ references: [{ index: 1, role: 'start_image' }] }), reviser({ workflow: MINIMAX }), reviser({ remove: { held: 0 } }), ACCEPTER);
suite('jointe : agrandie', joint('upscale', { source: { image: 0 }, seed: 21 }), ACCEPTER, REFAIRE, ACCEPTER);
suite('jointe : image à modifier', joint('create_image', { prompt: 'Le même en hiver', seed: 21, source: { image: 0 } }), reviser({ width: 1344, height: 768 }), reviser({ remove: { input: 0 } }), ACCEPTER, RELANCER, ACCEPTER);
suite('jointe : une image qui n’existe pas', joint('create_video', { prompt: P, seed: 21, start_image: { image: 5 } }), joint('create_image', { prompt: P, seed: 21, source: { image: 1 } }), ACCEPTER);
// Une suite que personne n'a demandée : proposée comme la vidéo qu'elle représente ; une suite demandée.
const dit = texte => ({ messages: [{ role: 'user', content: texte }] });
suite('suite non demandée : une nouvelle vidéo', parChat('extend_video', { prompt: P, seed: 21, source: video }, dit('Fais une vidéo d’un phare la nuit')), reviser({ prompt: 'Autre' }), reviser({ workflow: MINIMAX }), reviser({ workflow: LTX }), ACCEPTER, RELANCER, ACCEPTER, REFAIRE, ACCEPTER);
suite('suite non demandée : d’une image', parChat('extend_video', { prompt: P, seed: 21, source: image }, dit('Un phare')), ACCEPTER);
suite('suite demandée', parChat('extend_video', { prompt: P, seed: 21, source: video }, dit('Fais la suite de la prise 2')), reviser({ frames: 97 }), reviser({ workflow: MINIMAX }), ACCEPTER);
suite('suite : d’une vidéo faite ici, en version finale', appel('create_video', { prompt: P, seed: 11, workflow: LTX, stage: 'final' }), ACCEPTER, parChat('extend_video', { prompt: P, seed: 21, source: { output: '$PRISE' } }, dit('Continue cette vidéo')), reviser({ workflow: MINIMAX }), reviser({ workflow: LTX }), ACCEPTER, REFAIRE, ACCEPTER);
suite('suite : d’une vidéo agrandie faite ici', appel('create_video', { prompt: P, seed: 11, workflow: PI }), ACCEPTER, appel('upscale', { workflow: UPSCALE_VIDEO, seed: 5, source: { output: '$PRISE' } }), ACCEPTER, parChat('extend_video', { prompt: P, seed: 21, source: { output: '$PRISE' } }, dit('La suite')), reviser({ workflow: LTX }), ACCEPTER);
// La maquette du Studio : jamais sans image de début.
suite('maquette', appel('create_video', { prompt: P, seed: 11, workflow: LTX, maquette: true }), appel('create_video', { prompt: P, seed: 11, workflow: LTX, maquette: true, start_image: image }), reviser({ remove: { input: 0 } }), reviser({ prompt: 'Autre' }), reviser({ add: { role: 'end_image', source: image } }), ACCEPTER, appel('create_video', { prompt: P, seed: 11, workflow: LTX, maquette: 'oui' }));
// Une vidéo faite dans une autre conversation du projet.
suite('autre conversation : suite', appel('extend_video', { prompt: P, seed: 11, workflow: LTX, source: { output: V2, conversation: C2 } }), reviser({ prompt: 'Autre' }), reviser({ frames: 97 }), ACCEPTER, REFAIRE, ACCEPTER);
suite('autre conversation : de Moodix AI', parChat('extend_video', { prompt: P, seed: 21, source: { output: V2, conversation: C2 } }), reviser({ workflow: MINIMAX }), reviser({ workflow: LTX }), ACCEPTER, RELANCER, ACCEPTER);
suite('autre conversation : agrandie, puis suite', appel('upscale', { workflow: UPSCALE_VIDEO, seed: 5, source: { output: V2, conversation: C2 } }), ACCEPTER, appel('extend_video', { prompt: P, seed: 11, workflow: LTX, source: { output: '$PRISE' } }), ACCEPTER);
suite('autre conversation : ajoutée sur la carte', appel('create_video', { prompt: P, seed: 11, workflow: LTX }), reviser({ add: { role: 'start_image', source: { output: V2, conversation: C2 } } }), reviser({ add: { role: 'reference', source: { output: I1, conversation: C } } }), ACCEPTER);
// Les rôles, les images ajoutées, déplacées, retirées.
suite('rôles : sujets en début puis fin', appel('create_video', { prompt: P, seed: 11, workflow: LTX, reference: [image, image] }), reviser({ references: [{ index: 0, role: 'start_image' }] }), reviser({ references: [{ index: 1, role: 'end_image' }] }), reviser({ remove: { input: 0 } }), reviser({ add: { role: 'start_image', source: image } }), ACCEPTER);
suite('rôles : deux à la fois, puis plus de place', appel('create_video', { prompt: P, seed: 11, workflow: LTX, reference: [image, image] }), reviser({ references: [{ index: 0, role: 'start_image' }, { index: 1, role: 'start_image' }] }), reviser({ references: [{ index: 0, role: 'start' }, { index: 1, role: 'end' }] }), reviser({ references: [{ index: 0, role: 'msr_image' }] }), reviser({ references: [{ index: 5, role: 'msr_image' }] }), ACCEPTER);
suite('rôles : de Moodix AI, sujets devenus début', parChat('create_video', { prompt: P, seed: 21, reference: [image, image] }), reviser({ references: [{ index: 0, role: 'start_image' }] }), reviser({ workflow: PI }), reviser({ workflow: LTX }), ACCEPTER);
suite('ajout : chaque case, puis remplacée', appel('create_video', { prompt: P, seed: 11, workflow: LTX, start_image: image }), reviser({ add: { role: 'start_image', source: image } }), reviser({ add: { role: 'end_image', source: image } }), reviser({ add: { role: 'reference', source: image } }), reviser({ add: { role: 'msr_image', source: image } }), reviser({ add: { role: 'reference', source: image } }), ACCEPTER);
suite('ajout : une vidéo, une case inconnue, une source vide', appel('create_video', { prompt: P, seed: 11, workflow: LTX }), reviser({ add: { role: 'start_image', source: video } }), reviser({ add: { role: 'source_video', source: video } }), reviser({ add: { role: 'nulle_part', source: image } }), reviser({ add: { role: 'start_image', source: {} } }), reviser({ add: { role: 'start_image', source: { output: I1, index: 3 } } }), ACCEPTER);
suite('ajout : ensemble refusé (MiniMax)', appel('create_video', { prompt: P, seed: 11, workflow: MINIMAX, reference: [image] }), reviser({ add: { role: 'source_video', source: video } }), reviser({ add: { role: 'reference', source: image } }), reviser({ add: { role: 'reference', source: image } }), reviser({ add: { role: 'reference', source: image } }), ACCEPTER);
suite('suite : rien à la fin, la vidéo reste', appel('extend_video', { prompt: P, seed: 11, workflow: LTX, source: video }), reviser({ add: { role: 'end_image', source: image } }), reviser({ add: { role: 'start_image', source: image } }), reviser({ add: { role: 'reference', source: image } }), reviser({ remove: { input: 0 } }), reviser({ prompt: 'La suite sous la pluie' }), reviser({ width: 512, height: 512 }), ACCEPTER);
suite('retrait : de chaque façon', appel('create_video', { prompt: P, seed: 11, workflow: LTX, start_image: image, end_image: image, reference: [image] }), reviser({ remove: { input: 1 } }), reviser({ remove: { input: 7 } }), reviser({ remove: { held: 0 } }), reviser({ remove: { input: 0, held: 0 } }), reviser({ remove: 'tout' }), reviser({ remove: { input: 0 } }), reviser({ remove: { input: 0 } }), ACCEPTER);
suite('image : modifier puis retirer', appel('create_image', { prompt: P, seed: 11, workflow: KREA }), reviser({ denoise: 0.5 }), reviser({ add: { role: 'img2img', source: image } }), reviser({ denoise: 0.65 }), reviser({ remove: { input: 0 } }), reviser({ width: 1344, height: 768 }), ACCEPTER);
suite('Qwen-Image-Edit : références', appel('create_image', { prompt: 'Le même en hiver', seed: 11, workflow: QWEN, source: image }), reviser({ add: { role: 'reference', source: image } }), reviser({ add: { role: 'reference', source: image } }), reviser({ add: { role: 'reference', source: image } }), reviser({ references: [{ index: 1, role: 'edit_image' }] }), reviser({ remove: { input: 0 } }), reviser({ width: 1024, height: 1024 }), ACCEPTER);
suite('format : suit l’image de début', appel('create_video', { prompt: P, seed: 11, workflow: LTX, format: '9:16' }), reviser({ add: { role: 'start_image', source: image } }), reviser({ stage: 'final' }), reviser({ remove: { input: 0 } }), reviser({ stage: 'draft' }), ACCEPTER);
suite('format : taille tapée puis image de début', appel('create_video', { prompt: P, seed: 11, workflow: PI }), reviser({ width: 704, height: 1280 }), reviser({ add: { role: 'start_image', source: image } }), reviser({ stage: 'final' }), ACCEPTER);
// Prompt, taille, durée, graine, version, options.
suite('réglages : prompt, durée, graine, taille, version', appel('create_video', { prompt: P, seed: 11, workflow: LTX }), reviser({ prompt: '   ' }), reviser({ prompt: 'Un loup gris sous la pluie' }), reviser({ frames: 49 }), reviser({ seed: 5 }), reviser({ width: 1280, height: 704 }), reviser({ stage: 'final' }), reviser({ seed: 11 }), ACCEPTER);
suite('réglages : hors des bornes', appel('create_video', { prompt: P, seed: 11, workflow: LTX }), reviser({ frames: 100000 }), reviser({ frames: 50 }), reviser({ width: 'large' }), reviser({ steps: 3 }), reviser({ stage: 'ultra' }), reviser({ inconnu: 1 }), ACCEPTER);
suite('réglages : retour à la valeur du profil', appel('create_image', { prompt: P, seed: 11, workflow: KREA }), reviser({ width: 1344, height: 768 }), reviser({ width: 1024, height: 1024 }), reviser({ seed: 12 }), reviser({ seed: 11 }), ACCEPTER);
suite('réglages : son', appel('create_audio', { prompt: 'Le vent', seed: 11, workflow: id('acestep15') }), reviser({ seconds: 20 }), reviser({ prompt: 'La mer' }), reviser({ seed: 3 }), ACCEPTER);
suite('réglages : version sans profil (refus)', appel('create_video', { prompt: P, seed: 11, workflow: WAN, start_image: image }), reviser({ stage: 'final' }), reviser({ prompt: 'Autre chose' }), ACCEPTER);
suite('réglages : prompt fixé, modifications invalides', appel('upscale', { workflow: id('realesrgan_image'), seed: 5, source: image }), reviser({ prompt: 'x' }), reviser([]), reviser({ stage: 'final' }), ACCEPTER);
// LoRA de l'assistant et LoRA de l'utilisateur.
suite('LoRA : ajout, force, retrait, absent', appel('create_video', { prompt: P, seed: 11, workflow: LTX, reference: [image] }), reviser({ loras: { [LORA_LTX]: { enabled: true, strength: 0.6 } } }), reviser({ loras: { [LORA_LTX]: { enabled: true, strength: 1.2 } } }), reviser({ loras: { [LORA_LTX]: { enabled: false } } }), reviser({ loras: {} }), reviser({ loras: { absent: { enabled: true } } }), reviser({ loras: [] }), ACCEPTER);
suite('LoRA : sans sujet', appel('create_video', { prompt: P, seed: 11, workflow: LTX }), reviser({ loras: { [LORA_LTX]: { enabled: true } } }), reviser({ add: { role: 'reference', source: image } }), ACCEPTER);
suite('styles : choisis, retirés, invalides', appel('create_image', { prompt: P, seed: 11, workflow: KREA }), reviser({ styles: [{ name: 'mon-style.safetensors', strength: 0.8 }] }), reviser({ styles: [{ name: 'a' }, { name: 'b' }, { name: 'c' }, { name: 'd' }] }), reviser({ styles: [{ name: 'x', strength: 9 }] }), reviser({ styles: [] }), ACCEPTER);
suite('styles : gardé jusqu’à « Générer », puis relancé', appel('create_video', { prompt: P, seed: 11, workflow: LTX }), reviser({ styles: [{ name: 'mon-style.safetensors', strength: 0.5 }] }), reviser({ prompt: 'Autre' }), ACCEPTER, RELANCER, ACCEPTER, REFAIRE, ACCEPTER);
suite('styles : un LoRA absent du dossier', appel('create_image', { prompt: P, seed: 11, workflow: KREA }), reviser({ styles: [{ name: 'absent.safetensors' }] }), ACCEPTER, reviser({ styles: [] }), RELANCER, ACCEPTER);
suite('styles : sur un modèle qui n’en prend pas', appel('upscale', { workflow: id('seedvr2'), seed: 5, source: image }), reviser({ styles: [{ name: 'mon-style.safetensors' }] }), ACCEPTER);
// Caméra, Distribution.
suite('caméra : prompt allongé', appel('create_video', { prompt: P, seed: 11, workflow: LTX, camera: 'dolly_in', camera_speed: 'slow' }), reviser({ prompt: 'Un loup gris. '.repeat(30) }), reviser({ stage: 'final' }), reviser({ camera: 'orbit_left' }), ACCEPTER);
suite('caméra : de Moodix AI, modèle changé', parChat('create_video', { prompt: P, seed: 21, camera: 'pan_left' }), reviser({ workflow: MINIMAX }), reviser({ workflow: LTX }), ACCEPTER);
suite('distribution : prompt changé', appel('create_video', { prompt: P, seed: 11, workflow: LTX, cast: [{ name: 'Léa', always: 'cheveux roux, manteau vert' }] }), reviser({ prompt: 'Léa marche' }), reviser({ cast: [] }), ACCEPTER);
suite('angle : image', appel('create_image', { prompt: P, seed: 11, workflow: KREA, camera: 'angle:front:high:wide' }), reviser({ prompt: 'Autre' }), reviser({ width: 768, height: 1344 }), ACCEPTER);
suite('caméra filmée de nouveau : changée sur la carte', appel('refilm_video', { workflow: REFILM, seed: 7, source: video, camera: { azimuth: 30, elevation: 10 } }), reviser({ camera: { azimuth: -20, elevation: 5 } }), reviser({ camera_start: { azimuth: 10, elevation: 0 } }), reviser({ camera_start: null }), reviser({ pivot: { x: 0.5, y: 0.5 } }), reviser({ camera: { azimuth: 200, elevation: 5 } }), reviser({ width: 512 }), reviser({ add: { role: 'start_image', source: image } }), reviser({ prompt: 'Le même plan' }), ACCEPTER);
// Une image nommée laissée de côté.
suite('nommée : laissée de côté, puis images changées', parChat('create_image', { prompt: P, seed: 21 }, { cited: cite }), reviser({ prompt: 'Autre' }), reviser({ add: { role: 'img2img', source: image } }), reviser({ remove: { input: 0 } }), ACCEPTER);
suite('nommée : vidéo de Moodix AI', parChat('create_video', { prompt: P, seed: 21, reference: [image] }, { cited: cite }), reviser({ workflow: MINIMAX }), reviser({ add: { role: 'start_image', source: image } }), reviser({ workflow: LTX }), ACCEPTER);
suite('nommée : par un modèle qui ne prend pas d’image', appel('create_video', { prompt: P, seed: 11, workflow: LTX }, { cited: cite }), reviser({ prompt: 'Autre' }), ACCEPTER);
// Une image grisée d'une image de Moodix AI (dite dans ses notes).
suite('Moodix AI · image : une référence non prise', parChat('create_image', { prompt: 'Le même en hiver', seed: 21, reference: [image] }), reviser({ prompt: 'Le même au printemps' }), reviser({ add: { role: 'img2img', source: image } }), ACCEPTER);
// Brouillon promu, vidéo d'origine retrouvée, suite.
suite('brouillon promu', appel('create_video', { prompt: P, seed: 11, workflow: LTX }), ACCEPTER, appel('create_video', PROMU), reviser({ stage: 'draft' }), reviser({ prompt: 'Autre' }), reviser({ frames: 49 }), reviser({ seed: 4 }), ACCEPTER, RELANCER, ACCEPTER, REFAIRE, ACCEPTER);
suite('brouillon promu : appel invalide', appel('create_video', { prompt: P, seed: 11, workflow: LTX, frames: 49 }), ACCEPTER, appel('create_video', { ...PROMU, prompt: 'Un autre prompt', duration: 9 }), appel('create_video', { ...PROMU, intention: '' }), appel('create_video', { ...PROMU, seed: 3 }), appel('create_video', { ...PROMU, reuse_output: I1 }), appel('create_video', { workflow: LTX, reuse_output: '$PRISE', stage: 'final', prompt: 'x' }), appel('create_video', { workflow: LTX, reuse_output: '$PRISE', stage: 'draft' }), appel('create_video', { workflow: PI, reuse_output: '$PRISE', stage: 'final' }), appel('create_video', { workflow: LTX, reuse_output: R1, stage: 'final' }));
suite('brouillon promu par Moodix AI', parChat('create_video', { prompt: P, seed: 21 }), ACCEPTER, parChat('create_video', PROMU), reviser({ workflow: PI }), reviser({ prompt: 'Autre' }), ACCEPTER, MODIFIER, reviser({ seed: 1 }), ACCEPTER);
suite('brouillon d’une suite, promu', appel('extend_video', { prompt: P, seed: 11, workflow: LTX, source: video }), ACCEPTER, appel('create_video', PROMU), reviser({ add: { role: 'reference', source: image } }), ACCEPTER);
suite('origine : suite d’une vidéo agrandie', appel('upscale', { workflow: UPSCALE_VIDEO, seed: 5, source: video }), ACCEPTER, appel('extend_video', { prompt: P, seed: 11, workflow: LTX, source: { output: '$PRISE' } }), reviser({ prompt: 'La suite' }), reviser({ frames: 97 }), ACCEPTER, REFAIRE, ACCEPTER);
suite('origine : agrandie puis adoucie', appel('upscale', { workflow: UPSCALE_VIDEO, seed: 5, source: video }), ACCEPTER, appel('interpolate', { workflow: RIFE, seed: 5, source: { output: '$PRISE' } }), ACCEPTER, parChat('extend_video', { prompt: P, seed: 21, source: { output: '$PRISE' } }), reviser({ workflow: MINIMAX }), reviser({ workflow: LTX }), ACCEPTER);
suite('origine : adoucie, suite de Moodix AI', appel('interpolate', { workflow: RIFE, seed: 5, source: video }), ACCEPTER, parChat('extend_video', { prompt: P, seed: 21, source: { output: '$PRISE' } }), ACCEPTER, RELANCER, ACCEPTER);
suite('suite : d’une suite faite', appel('extend_video', { prompt: P, seed: 11, workflow: LTX, source: video }), reviser({ stage: 'final' }), ACCEPTER, appel('extend_video', { prompt: P, seed: 11, workflow: LTX, source: { output: '$PRISE' } }), ACCEPTER);
suite('suite à la main, avec une image de fin', appel('extend_video', { prompt: P, seed: 11, workflow: LTX, source: video, end_image: image }), reviser({ remove: { input: 1 } }), ACCEPTER);
suite('image d’une image : elle-même', appel('create_video', { prompt: P, seed: 11, workflow: LTX, start_image: { output: I1, frame: 'last' } }), appel('create_video', { prompt: P, seed: 11, workflow: LTX, start_image: { output: I1, frame: 'milieu' } }), reviser({ prompt: 'Autre' }), ACCEPTER);
suite('styles : brouillon promu', appel('create_video', { prompt: P, seed: 11, workflow: LTX }), reviser({ styles: [{ name: STYLE, strength: 0.4 }] }), ACCEPTER, appel('create_video', PROMU), reviser({ prompt: 'Autre' }), ACCEPTER);
suite('gardés : brouillon promu par Moodix AI', parChat('create_video', { prompt: P, seed: 21 }, { saved: true }), ACCEPTER, parChat('create_video', PROMU, { saved: true }), reviser({ workflow: PI }), reviser({ workflow: LTX }), ACCEPTER);
suite('suite : de l’image d’une vidéo faite', appel('create_video', { prompt: P, seed: 11, workflow: LTX }), ACCEPTER, appel('create_video', { prompt: P, seed: 11, workflow: LTX, start_image: { output: '$PRISE', frame: 'last' } }), reviser({ prompt: 'Autre' }), ACCEPTER);
// « Relancer », « Modifier », « Refaire » d'une prise faite par chacune de ces voies.
suite('image : relancer, modifier, refaire', appel('create_image', { prompt: P, seed: 11, workflow: KREA }), reviser({ width: 1344, height: 768 }), ACCEPTER, RELANCER, ACCEPTER, MODIFIER, reviser({ prompt: 'Un loup' }), reviser({ seed: 9 }), ACCEPTER, REFAIRE, reviser({ width: 1024, height: 1024 }), ACCEPTER, REFAIRE, ACCEPTER);
suite('vidéo : modèle changé, puis refaite', parChat('create_video', { prompt: P, seed: 21, reference: [image] }), reviser({ workflow: MINIMAX }), reviser({ seed: 3 }), ACCEPTER, RELANCER, reviser({ workflow: LTX }), ACCEPTER, REFAIRE, ACCEPTER, MODIFIER, reviser({ stage: 'final' }), ACCEPTER);
suite('vidéo : images déplacées, puis refaite', appel('create_video', { prompt: P, seed: 11, workflow: LTX, reference: [image, image] }), reviser({ references: [{ index: 0, role: 'start_image' }] }), reviser({ loras: { [LORA_LTX]: { enabled: true, strength: 0.7 } } }), ACCEPTER, REFAIRE, reviser({ remove: { input: 0 } }), ACCEPTER, RELANCER, ACCEPTER);
suite('caméra filmée de nouveau : refaite', appel('refilm_video', { workflow: REFILM, seed: 7, source: video, camera: { azimuth: -40, elevation: 15, distance: 1 }, camera_start: { azimuth: 0, elevation: 0 }, pivot: { x: 0.4, y: 0.6 } }), reviser({ camera: { azimuth: -20, elevation: 5 } }), ACCEPTER, REFAIRE, reviser({ camera_start: null }), ACCEPTER, MODIFIER, ACCEPTER);
suite('série : première image, puis relancée', appel('create_image', { prompt: P, seed: 11, workflow: KREA, series: ['Un chat', 'Un chien'] }), reviser({ prompt: 'Un renard' }), ACCEPTER, RELANCER, ACCEPTER, REFAIRE, ACCEPTER);
suite('son : relancer, refaire', appel('create_audio', { prompt: 'Le vent', seed: 11, workflow: id('moss_sfx') }), ACCEPTER, RELANCER, ACCEPTER, REFAIRE, ACCEPTER);
suite('objet : refaire', appel('create_object', { workflow: id('trellis2'), seed: 3, images: [image] }), ACCEPTER, REFAIRE, ACCEPTER, MODIFIER, reviser({ seed: 4 }), ACCEPTER);
suite('agrandir : refaire', appel('upscale', { workflow: id('seedvr2'), seed: 5, source: image }), ACCEPTER, REFAIRE, ACCEPTER, RELANCER, ACCEPTER);
suite('MOSS : refaire', appel('create_image', { prompt: P, seed: 11, workflow: MOSS }), reviser({ width: 1344, height: 768 }), ACCEPTER, REFAIRE, ACCEPTER);
suite('Qwen-Image-Edit : refaire', appel('create_image', { prompt: 'Le même en hiver', seed: 11, workflow: QWEN, source: image, reference: [image] }), ACCEPTER, REFAIRE, reviser({ remove: { input: 1 } }), ACCEPTER);
suite('relancer et refaire sans rien de fait', RELANCER, REFAIRE, appel('create_image', { prompt: P, seed: 11, workflow: KREA }), RELANCER, REFAIRE, ACCEPTER);
suite('après « Générer », la carte ne change plus', appel('create_image', { prompt: P, seed: 11, workflow: KREA }), ACCEPTER, { op: 'reviser_l_acceptee', edits: { prompt: 'Trop tard' } }, RELANCER, { op: 'reviser_l_acceptee', edits: { prompt: 'Toujours trop tard' } }, ACCEPTER);

// Le monde où pi H3 attend son moteur (offert depuis la carte) et Wan 2.2 n'a pas la carte qu'il faut.
const manque = [];
const enManque = (nom, ...etapes) => manque.push({ nom, etapes });
enManque('télécharger : depuis la carte', parChat('create_video', { prompt: P, seed: 21, duration: 7 }), reviser({ seed: 99 }), reviser({ workflow: PI }), ACCEPTER, reviser({ prompt: 'Autre' }), reviser({ workflow: LTX }), ACCEPTER);
enManque('télécharger : grisé, puis un autre', parChat('create_video', { prompt: P, seed: 21, start_image: image }), reviser({ workflow: WAN }), reviser({ workflow: PI }), reviser({ workflow: MINIMAX }), reviser({ workflow: PI }), reviser({ workflow: MINIMAX }), ACCEPTER);
enManque('télécharger : demandé directement', appel('create_video', { prompt: P, seed: 11, workflow: PI }), parChat('create_video', { prompt: P, seed: 21, workflow: PI }), appel('create_video', { prompt: P, seed: 11, workflow: WAN, start_image: image }));
enManque('télécharger : puis relancer et refaire', parChat('create_video', { prompt: P, seed: 21 }), reviser({ workflow: PI }), reviser({ workflow: MINIMAX }), ACCEPTER, RELANCER, reviser({ workflow: PI }), reviser({ workflow: LTX }), ACCEPTER, REFAIRE, ACCEPTER);

// --- Les deux côtés ----------------------------------------------------------------------------------------------------

// L'ancien côté : ToolRuntime sur le vrai catalogue (registre factice), une galerie et un moteur factices.
function ancienMonde(dossier, capacitesDites = {}, offre = null) {
  const utilisateur = join(dossier, 'workflows');
  mkdirSync(utilisateur, { recursive: true });
  // Les LoRA de l'utilisateur : un seul, dans le dossier lu par le service de génération (ownJob) ; le même côté Rust.
  const loras = join(dossier, 'loras');
  mkdirSync(loras, { recursive: true });
  writeFileSync(join(loras, STYLE), 'un lora');
  // Ce que le service de génération fait d'un travail avant le moteur (generation-service.mjs, ownJob : les LoRA de
  // l'utilisateur trouvés dans leur dossier), avec ses vraies lignes.
  const pieces = join(dossier, 'history');
  mkdirSync(join(pieces, C), { recursive: true });
  writeFileSync(join(pieces, C, PIECE), PAYSAGE);
  const service = { foldersOf: () => [loras], icLoras: [], maquette: null };
  const propre = job => GenerationService.prototype.ownJob.call(service, job);
  const registre = {
    async resolve(id, { kind }) {
      return { id, path: join(faux, kind, id), kind };
    },
    async pick(role) {
      return { path: join(faux, 'auto', role), automatic: true };
    },
  };
  const capacites = { ...Object.fromEntries(livres.map(w => [w.pipeline, { ready: true }])), ...capacitesDites };
  const catalogue = new NativeWorkflowCatalog(utilisateur, {
    assets: registre,
    builtin: join(racine, 'runner', 'workflows'),
    capabilities: capacites,
  });
  const monde = { recu: null, faites: [], compteur: 0 };
  const client = {
    status: async () => ({ idle: true }),
    stage: async () => ({ path: 'COPIE' }),
    upload: async () => ({ path: 'COPIE' }),
    preflight: async job => {
      await propre(job);
      return { ok: true };
    },
    run: async job => {
      job = await propre(job);
      monde.recu = job;
      return {
        jobId: job.id,
        // Une vidéo en MP4 dans son dossier, le reste en PNG, à la taille demandée (1 × 1 quand le travail n'en dit
        // pas) : le moteur factice du côté Rust fait de même.
        outputs: [
          {
            ...(job.mediaType === 'video'
              ? { filename: job.outputName + '.mp4', subfolder: 'video' }
              : { filename: job.outputName + '.png', subfolder: 'image' }),
            type: 'output',
            width: Number.isInteger(job.parameters?.width) ? job.parameters.width : 1,
            height: Number.isInteger(job.parameters?.height) ? job.parameters.height : 1,
          },
        ],
        metadata: { parameters: job.parameters },
      };
    },
    free: async () => ({ released: true }),
  };
  const toutes = () => [...prises, ...monde.faites];
  const galerie = {
    async get(conversationId, id) {
      const prise = toutes().find(p => p.id === id && p.conversationId === conversationId);
      if (!prise) throw Object.assign(new Error('Entrée ou copie d’analyse introuvable.'), { status: 404 });
      return structuredClone(prise);
    },
    async list(conversationId) {
      return { runs: monde.faites.filter(r => r.conversationId === conversationId) };
    },
    // Numérotée comme la galerie numérote une prise (lib/takes.mjs, moodix-store) : le compteur du projet, qui ne
    // compte que les numéros qu'il donne (les deux prises de départ ont le leur).
    async put(record) {
      const rangee = { ...record, outputs: record.outputs.map(o => ({ ...o, take: o.take ?? ++monde.compteur })) };
      monde.faites.push(rangee);
      return structuredClone(rangee);
    },
  };
  const introuvable = async () => {
    throw Object.assign(new Error('Ressource introuvable.'), { status: 404 });
  };
  const mime = nom => (nom.endsWith('.mp4') ? 'video/mp4' : nom.endsWith('.png') ? 'image/png' : 'application/octet-stream');
  monde.runtime = new ToolRuntime({
    engine: { local: false, busy: false, state: 'stopped' },
    catalog: catalogue,
    gallery: galerie,
    getConfig: () => ({ enabled: true, autoAllow: false, autoAllowVideos: true, maxIterations: 1000 }),
    engineConfig: () => ({}),
    clientFactory: () => client,
    offerOf: async () => structuredClone(offre),
    // Comme celui de server.mjs : ceux gardés pour ce modèle, ceux dont le fichier est là et les autres.
    savedStyles: async id => {
      const gardes = PREREGLAGES.models[id]?.styles ?? [];
      if (!gardes.length) return [];
      const listes = new Set(readdirSync(loras));
      return { kept: gardes.filter(style => listes.has(style.name)), missing: gardes.filter(style => !listes.has(style.name)) };
    },
    // Comme celui de server.mjs : la prise lue dans la galerie, son fichier, son nom.
    sourceMedia: async (ref, conversationId) => {
      if (ref.attachment) {
        // Comme history.attachment : le fichier gardé dans le dossier de la conversation.
        const handle = await open(join(pieces, conversationId, ref.attachment), 'r');
        return { handle, info: await handle.stat(), mime: 'image/png', name: 'Image jointe' };
      }
      if (ref.resource_id) await introuvable();
      const record = await galerie.get(ref.output_conversation ?? conversationId, ref.output_id),
        sortie = record.outputs[ref.output_index ?? 0];
      if (record.provider !== 'native' || !sortie?.source) throw new Error('Le fichier original de ce résultat est indisponible.');
      const nom = sortie.source.filename;
      return { path: nom, mime: mime(nom), name: Number.isInteger(sortie.take) ? 'Prise ' + sortie.take : record.workflowName, info: { size: 10 }, handle: { close: async () => {} } };
    },
    // Aucune référence dans le projet ; l'image d'une vidéo ne se lit pas (le moteur factice écrit des images).
    resources: { activeRecord: introuvable, readActive: introuvable, stillOf: async () => null, keepStill: introuvable },
    extractStill: async () => {
      throw new Error('le fichier de cette vidéo est illisible');
    },
  });
  return monde;
}

const remplacer = (valeur, faites) => {
  if (typeof valeur === 'string' && valeur.startsWith('$PRISE')) {
    const rang = valeur.slice(6);
    return (rang ? faites[Number(rang) - 1] : faites.at(-1)) ?? valeur;
  }
  if (Array.isArray(valeur)) return valeur.map(v => remplacer(v, faites));
  if (valeur && typeof valeur === 'object') return Object.fromEntries(Object.entries(valeur).map(([k, v]) => [k, remplacer(v, faites)]));
  return valeur;
};
const rendue = vue => (vue.kind || vue.missing ? { k: 'AUTRE', v: vue } : { k: 'P', v: vue });

// Une étape sur l'ancien côté ; `jeu` : ce qui est en cours dans le cas (la proposition montrée, celle acceptée, les
// prises faites).
async function etapeAncienne(monde, jeu, etape) {
  const rt = monde.runtime;
  const essayer = async faire => {
    try {
      return await faire();
    } catch (erreur) {
      return { k: 'REFUS', t: erreur.message };
    }
  };
  switch (etape.op) {
    case 'appel': {
      jeu.courante = null;
      const call = {
        id: 'call_comparaison00000000001',
        type: 'function',
        function: { name: etape.verbe, arguments: JSON.stringify(remplacer(etape.args, jeu.prises)) },
      };
      return essayer(async () => {
        const vue = await rt.request([call], { conversationId: C, turnId: randomUUID(), messages: etape.messages ?? [], byHand: !etape.chat, cited: etape.cited ?? [], saved: etape.saved === true });
        const dite = rendue(vue);
        if (dite.k === 'P') jeu.courante = vue;
        return dite;
      });
    }
    case 'reviser':
    case 'reviser_l_acceptee': {
      const vue = etape.op === 'reviser' ? jeu.courante : jeu.acceptee;
      if (!vue) return { k: 'SANS' };
      return essayer(async () => {
        const revue = await rt.revise({ requestId: vue.requestId, approvalToken: vue.approvalToken, edits: remplacer(etape.edits, jeu.prises) });
        jeu.courante = revue;
        return { k: 'P', v: revue };
      });
    }
    case 'accepter': {
      const vue = jeu.courante;
      if (!vue) return { k: 'SANS' };
      jeu.courante = null;
      monde.recu = null;
      const avant = monde.faites.length;
      // Refusée, la proposition est peut-être encore là, ou partie (l'étape suivante le dit) ; acceptée, elle se relance.
      jeu.acceptee = vue;
      try {
        await rt.execute({ requestId: vue.requestId, permission: 'once', approvalToken: vue.approvalToken, studio: true });
      } catch (erreur) {
        jeu.courante = vue;
        return { k: 'REFUS', t: erreur.message };
      }
      await rt.finished;
      if (!monde.recu) return { k: 'RIEN', t: rt.status()?.error ?? '' };
      const fiche = monde.faites.length > avant ? monde.faites.at(-1) : null;
      if (fiche) jeu.prises.push(fiche.id);
      return { k: 'T', v: { travail: monde.recu, fiche } };
    }
    case 'relancer': {
      if (!jeu.acceptee) return { k: 'SANS' };
      return essayer(async () => {
        const vue = await rt.again({ requestId: jeu.acceptee.requestId, edit: etape.modifier === true });
        jeu.courante = vue;
        return { k: 'P', v: vue };
      });
    }
    case 'refaire': {
      if (!jeu.prises.length) return { k: 'SANS' };
      jeu.courante = null;
      return essayer(async () => {
        const vue = await rt.remake({ conversationId: C, id: jeu.prises.at(-1) });
        const dite = rendue(vue);
        if (dite.k === 'P') jeu.courante = vue;
        return dite;
      });
    }
    default:
      throw new Error('étape inconnue : ' + etape.op);
  }
}

// Le côté Rust ne connaît pas « reviser_l_acceptee » : c'est la même révision, sur la proposition acceptée.
function pourRust(cas) {
  return cas.map(un => ({ ...un, etapes: un.etapes.map(e => (e.op === 'reviser_l_acceptee' ? { ...e, op: 'reviser', acceptee: true } : e)) }));
}

// --- Les suites tirées au hasard ----------------------------------------------------------------------------------------

// Un tirage rejouable (mulberry32).
function tirage(graine) {
  let a = graine >>> 0;
  const suivant = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const entier = (min, max) => min + Math.floor(suivant() * (max - min + 1));
  const un = liste => liste[Math.floor(suivant() * liste.length)];
  const pese = choix => {
    const total = choix.reduce((s, [p]) => s + p, 0);
    let r = suivant() * total;
    for (const [p, quoi] of choix) if ((r -= p) < 0) return quoi;
    return choix.at(-1)[1];
  };
  return { suivant, entier, un, pese };
}

const TAILLES = [[1024, 1024], [1344, 768], [768, 1344], [1280, 704], [704, 1280], [512, 512], [832, 480], [768, 512], [1920, 1088]];
const PROMPTS = ['Un loup gris sous la pluie', 'Le même, de nuit', '', '   ', 'Une ville. '.repeat(200), 'Léa court vers la mer'];
const SOURCES = [image, video, { output: '$PRISE' }, { output: I1, index: 2 }, { output: V2, conversation: C2 }, { resource: R1 }, {}];
const ROLES = ['start_image', 'end_image', 'reference', 'msr_image', 'img2img', 'edit_image', 'reference_image', 'source_video', 'source', 'start', 'end', 'nulle_part'];

// Un réglage de la carte changé, d'après ce qu'elle dit de lui (`plan.editable.parameters`).
function valeurDe(t, item) {
  if (item.key === 'width' || item.key === 'height') {
    const [l, h] = t.un(TAILLES);
    return t.suivant() < 0.7 ? { width: l, height: h } : { [item.key]: item.key === 'width' ? l : h };
  }
  const hors = t.suivant() < 0.12;
  if (item.choices) return { [item.key]: hors ? 'aucun' : t.un(item.choices) };
  switch (item.type) {
    case 'boolean':
      return { [item.key]: hors ? 'oui' : !item.value };
    case 'integer': {
      const pas = item.multipleOf ?? 1,
        min = item.min ?? 0,
        max = item.max ?? Math.max(min + 100, (item.value ?? 0) * 2);
      if (hors) return { [item.key]: t.un([max + pas, min - pas, 1.5, item.value + 1]) };
      // (La graine montrée peut être celle tirée par « Refaire », propre à chaque côté.)
      if (t.suivant() < 0.15 && item.key !== 'seed') return { [item.key]: item.value };
      return { [item.key]: min + pas * t.entier(0, Math.max(0, Math.floor((max - min) / pas))) };
    }
    case 'number': {
      const min = item.min ?? 0,
        max = item.max ?? 10;
      if (hors) return { [item.key]: t.un([max + 1, min - 1, 'beaucoup']) };
      return { [item.key]: Math.round((min + t.suivant() * (max - min)) * 100) / 100 };
    }
    default:
      return { [item.key]: hors ? 12 : 'autre' };
  }
}

// Le changement suivant sur la carte `vue` : tiré parmi ce qu'elle offre, avec de temps en temps ce qu'elle refuse.
function changement(t, vue) {
  const plan = vue.plan ?? {},
    editable = plan.editable ?? {},
    references = plan.references ?? [],
    tenues = vue.held ?? [],
    modeles = vue.models ?? [];
  const choix = [
    [8, () => ({ prompt: t.un(PROMPTS) })],
    [14, () => (editable.parameters?.length ? valeurDe(t, t.un(editable.parameters)) : { seed: t.entier(0, 99) })],
    [6, () => ({ seed: t.un([t.entier(0, 99), -1, 2 ** 60, 'x']) })],
    [editable.stages?.length ? 6 : 1, () => ({ stage: t.suivant() < 0.85 && editable.stages?.length ? t.un(editable.stages) : 'ultra' })],
    [
      references.length ? 8 : 1,
      () => {
        const index = t.entier(0, Math.max(0, references.length - (t.suivant() < 0.9 ? 1 : 0)));
        const deux = references.length > 1 && t.suivant() < 0.25;
        // Un des rôles que la carte offre à cette entrée (`plan.editable.references`), parfois un autre.
        const un = i => ({ index: i, role: t.suivant() < 0.8 && (editable.references?.[i] ?? []).length ? t.un(editable.references[i]).role : t.un(ROLES) });
        return { references: deux ? [un(0), un(1)] : [un(index)] };
      },
    ],
    // Une image dans une des cases de la carte (`inputRoles`), parfois ailleurs ; une image le plus souvent.
    [
      10,
      () => {
        const role = t.suivant() < 0.8 && vue.inputRoles?.length ? t.un(vue.inputRoles) : t.un(ROLES);
        const source = t.suivant() < 0.7 ? (/video/.test(role) ? video : image) : t.un(SOURCES);
        return { add: { role, source } };
      },
    ],
    [references.length || tenues.length ? 9 : 1, () => ({ remove: tenues.length && t.suivant() < 0.4 ? { held: t.entier(0, tenues.length) } : { input: t.entier(0, references.length) } })],
    [modeles.length ? 14 : 1, () => ({ workflow: modeles.length && t.suivant() < 0.9 ? t.un(modeles).workflowId : t.un([KREA, 'inconnu']) })],
    [modeles.length ? 2 : 0, () => ({ workflow: t.un(modeles).workflowId, ...t.un([{ prompt: t.un(PROMPTS) }, { stage: 'final' }, { seed: 7 }, { add: { role: 'reference', source: image } }]) })],
    [3, () => ({ loras: t.un([{ [LORA_LTX]: { enabled: true, strength: t.un([0.3, 0.6, 1, 2.5]) } }, { [LORA_LTX]: { enabled: false } }, {}, { absent: { enabled: true } }, [], 'x']) })],
    [2, () => ({ styles: t.un([[{ name: 'mon-style.safetensors', strength: 0.8 }], [{ name: 'mon-style.safetensors' }], [], [{ name: 'absent.safetensors' }], [{ name: 'x', strength: 9 }], 'x']) })],
    [vue.args?.camera !== undefined || plan.parameters?.camera !== undefined ? 4 : 0, () => t.un([{ camera: { azimuth: t.entier(-60, 60), elevation: t.entier(-10, 30) } }, { camera_start: null }, { camera_start: { azimuth: 0, elevation: 0 } }, { pivot: { x: 0.3, y: 0.7 } }, { camera: 'orbit_left' }])],
    [2, () => t.un([{}, { references: 'x' }, { add: { role: 3 } }, { remove: null }, { width: 'large' }, { cast: [] }, { frames: null }])],
  ];
  return t.pese(choix.filter(([p]) => p > 0).map(([p, f]) => [p, f]))();
}

// Les demandes d'où partent les suites tirées : la première étape de chaque cas de la grille et des suites écrites.
function departs(cas) {
  return cas.map(un => un.etapes[0]).filter(e => e?.op === 'appel' && !JSON.stringify(e.args).includes('$PRISE'));
}

// Joue une suite tirée sur l'ancien côté, en tirant chaque étape d'après ce que l'ancien code vient de montrer.
async function tirerUneSuite(monde, t, depart, nom) {
  const etapes = [depart],
    resultats = [];
  const jeu = { courante: null, acceptee: null, prises: [] };
  resultats.push(await etapeAncienne(monde, jeu, depart));
  const revisions = t.entier(2, 6);
  let faites = 0;
  while (faites < revisions) {
    let etape;
    if (!jeu.courante) {
      if (!jeu.acceptee && !jeu.prises.length) break;
      etape = t.pese([[4, RELANCER], [3, MODIFIER], [3, REFAIRE], [1, ACCEPTER]]);
    } else {
      const r = t.suivant();
      if (r < 0.1) etape = ACCEPTER;
      else {
        etape = reviser(changement(t, jeu.courante));
        faites++;
      }
    }
    etapes.push(etape);
    resultats.push(await etapeAncienne(monde, jeu, etape));
  }
  if (jeu.courante) {
    etapes.push(ACCEPTER);
    resultats.push(await etapeAncienne(monde, jeu, ACCEPTER));
    if (jeu.acceptee && t.suivant() < 0.3) {
      const apres = t.un([RELANCER, MODIFIER, REFAIRE]);
      etapes.push(apres);
      resultats.push(await etapeAncienne(monde, jeu, apres));
      if (jeu.courante) {
        etapes.push(ACCEPTER);
        resultats.push(await etapeAncienne(monde, jeu, ACCEPTER));
      }
    }
  }
  return { un: { nom, etapes }, resultats, prises: jeu.prises };
}

// Les écarts voulus : un défaut de l'ancien code que le nouveau n'a pas recopié (rust/PORTAGE.md le dit).
const VOULUS = [
  {
    pourquoi: '« Refaire » d’une prise partie d’une image jointe au Chat reprend son original (l’ancien code le refusait toujours)',
    op: 'refaire',
    ancien: texte => texte === 'REFUS La référence demandée par le modèle est introuvable.',
    nouveau: texte => texte.startsWith('P ') && texte.includes('"attachment":"original-'),
  },
];

// --- La comparaison ----------------------------------------------------------------------------------------------------

function normaliserTravail(job) {
  if (job.outputName !== undefined) job.outputName = 'SORTIE';
  if (job.id !== undefined) job.id = 'TRAVAIL';
  for (const reference of job.references ?? []) if (reference.path !== undefined) reference.path = 'COPIE';
  for (const lora of job.loras ?? []) if (String(lora.id).startsWith('style-')) lora.path = 'STYLE';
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
  if (!fiche) return fiche;
  fiche.id = 'PRISE';
  fiche.createdAt = 'QUAND';
  if (/^call_[0-9a-f]{24}$/.test(fiche.callId ?? '')) fiche.callId = 'APPEL';
  for (const cle of ['generation_duration_ms', 'runner_duration_ms', 'generation_time']) if (fiche.parameters?.[cle] !== undefined) fiche.parameters[cle] = 'T';
  // Rangée comme la galerie la garde (`record()` de lib/gallery.mjs, `reordonner` de moodix-store) : l'ordre de ses clés,
  // la source d'une sortie réduite à son fichier, son numéro gardé.
  const cles = ['mediaType', 'id', 'conversationId', 'workflowId', 'workflowName', 'prompt', 'parameters', 'provider', 'comfyUrl', 'createdAt', 'outputs', 'analysis', 'callId', 'bobine'];
  const rangee = Object.fromEntries(cles.filter(cle => fiche[cle] !== undefined).map(cle => [cle, fiche[cle]]));
  rangee.outputs = (rangee.outputs ?? []).map(({ take, ...sortie }) => ({
    take,
    ...(sortie.source ? { source: { filename: 'SORTIE', subfolder: sortie.source.subfolder, type: 'output' } } : {}),
    ...(sortie.width !== undefined ? { width: sortie.width, height: sortie.height } : {}),
  }));
  return rangee;
}
// Les étapes d'un cas, rendues comparables : les identifiants des prises faites dans le cas nommés par leur rang, leurs
// numéros comptés depuis le début du cas (`numero` : le dernier donné avant lui), la graine tirée par « Refaire » nommée.
// Un écart dans un cas (une prise de plus d'un côté) ne décale ainsi pas les numéros de tous les suivants.
function normaliserCas(etapes, faites, ops, numero) {
  const depuis = Math.max(numero, 3);
  const tirees = new Set();
  return etapes.map((etape, rang) => {
    let texte;
    if (etape.k === 'P' || etape.k === 'AUTRE') {
      // Une graine tirée au hasard, de chaque côté la sienne : une demande dont l'appel n'en dit pas (« Refaire », une
      // suite que personne n'a demandée, devenue une nouvelle vidéo), sur 53 bits (une graine reprise, d'un brouillon
      // par exemple, reste comparée).
      const graine = etape.v.plan?.parameters?.seed;
      const tiree = ['appel', 'refaire'].includes(ops[rang]) && etape.k === 'P' && !/"seed"/.test(etape.v.call?.function?.arguments ?? '');
      if (tiree && Number.isSafeInteger(graine) && graine > 2 ** 32) tirees.add(graine);
      texte = etape.k + ' ' + JSON.stringify(normaliserProposition(structuredClone(etape.v)));
    } else if (etape.k === 'T') {
      const v = structuredClone(etape.v);
      texte = 'T ' + JSON.stringify({ travail: normaliserTravail(v.travail), fiche: normaliserFiche(v.fiche) });
    } else texte = etape.k + (etape.t !== undefined ? ' ' + etape.t : '');
    for (const [n, id] of faites.entries()) texte = texte.replaceAll(id, 'PRISE' + (n + 1));
    texte = texte.replace(/(\bPrise |\bPRISE |\bprise |"take":)(\d+)/g, (tout, avant, n) => {
      if (Number(n) <= depuis) return tout;
      return avant === '"take":' ? `${avant}"+${Number(n) - numero}"` : `${avant}+${Number(n) - numero}`;
    });
    for (const graine of tirees) texte = texte.replace(new RegExp(`(?<![0-9])${graine}(?![0-9])`, 'g'), '"TIREE"');
    return texte;
  });
}

async function comparer(nomDuMonde, capacites, offre, cas, tirees) {
  const dossier = join(travail, nomDuMonde);
  mkdirSync(dossier, { recursive: true });
  const monde = ancienMonde(join(dossier, 'ancien'), capacites, offre);
  const anciens = [];
  for (const un of cas) {
    const jeu = { courante: null, acceptee: null, prises: [] };
    const resultats = [],
      numero = monde.compteur;
    for (const etape of un.etapes) resultats.push(await etapeAncienne(monde, jeu, etape));
    anciens.push({ resultats, prises: jeu.prises, numero });
  }
  // Les suites tirées : sur le même ancien côté, à la suite des autres.
  const tous = [...cas];
  if (tirees) {
    const t = tirage(tirees.graine);
    const pool = departs([...cas, ...tirees.departsEnPlus]);
    for (let n = 0; n < tirees.nombre; n++) {
      const depart = t.un(pool);
      const numero = monde.compteur;
      const joue = await tirerUneSuite(monde, t, depart, `tirée ${n + 1} (${depart.verbe}${depart.chat ? ', Moodix AI' : ''})`);
      tous.push(joue.un);
      anciens.push({ resultats: joue.resultats, prises: joue.prises, numero });
    }
  }
  writeFileSync(join(dossier, 'cas.json'), JSON.stringify({ conversation: C, prises, fichiers: fichiersDesPrises, capacites, offre, style: STYLE, prereglages: PREREGLAGES, pieces: { [PIECE]: PAYSAGE.toString('base64') }, cas: pourRust(tous) }));
  const lignes = execFileSync(programme, [join(dossier, 'cas.json'), join(dossier, 'nouveau')], { maxBuffer: 1 << 30, encoding: 'utf8' })
    .split('\n')
    .filter(Boolean)
    .map(ligne => JSON.parse(ligne));
  let etapes = 0,
    pareilles = 0,
    laissees = 0;
  const voulus = [];
  const ecarts = [],
    lues = [];
  for (const [rang, un] of tous.entries()) {
    const ops = un.etapes.map(e => e.op);
    const ancien = normaliserCas(anciens[rang].resultats, anciens[rang].prises, ops, anciens[rang].numero),
      nouveau = normaliserCas(lignes[rang].etapes, lignes[rang].prises, ops, lignes[rang].numero);
    lues.push({ nom: un.nom, etapes: un.etapes, ancien });
    for (const [n, texte] of ancien.entries()) {
      etapes++;
      if (texte === nouveau[n]) {
        pareilles++;
        continue;
      }
      const voulu = VOULUS.find(v => v.op === un.etapes[n].op && v.ancien(texte) && v.nouveau(String(nouveau[n])));
      if (voulu) voulus.push({ nom: un.nom, etape: n, pourquoi: voulu.pourquoi });
      else ecarts.push({ nom: un.nom, etape: n, op: un.etapes[n], avant: un.etapes.slice(0, n), ancien: texte, nouveau: nouveau[n] });
      // Après un écart, la suite du cas ne se compare plus (elle part d'ailleurs).
      laissees += ancien.length - n - 1;
      break;
    }
  }
  // Ce que l'ancien code a rendu, étape par étape : de quoi voir ce que les suites ont essayé.
  writeFileSync(join(dossier, 'anciens.json'), JSON.stringify(lues, null, 1));
  return { nomDuMonde, cas: tous.length, etapes, pareilles, laissees, ecarts, voulus, anciens };
}

const PI_MANQUE = { ready: false, engine: true, reason: 'Le moteur de génération de pi H3 est à installer.' },
  WAN_SANS_CARTE = { ready: false, hardware: true, reason: 'Une carte NVIDIA plus récente est nécessaire.' },
  OFFRE = { complete: true, files: [{ name: 'pi-h3.safetensors', bytes: 1000 }], bytes: 1000, left: 0, needsToken: false, page: '', engine: { bytes: 2000 } };

const demi = Math.round(TIRAGES * 0.8);
const resultats = [
  await comparer('grille', {}, null, grille, null),
  await comparer('suites', {}, null, aLaMain, { nombre: demi, graine: GRAINE, departsEnPlus: grille }),
  await comparer('manque', { pi_h3: PI_MANQUE, wan22: WAN_SANS_CARTE }, OFFRE, manque, { nombre: TIRAGES - demi, graine: GRAINE + 1, departsEnPlus: [...aLaMain, ...grille].filter(un => un.etapes[0]?.chat) }),
];
let toutes = 0,
  pareilles = 0,
  voulus = 0,
  cas = 0,
  ecarts = [];
for (const r of resultats) {
  const faits = r.anciens.flatMap(a => a.resultats).filter(e => e.k === 'T').length,
    refus = r.anciens.flatMap(a => a.resultats).filter(e => e.k === 'REFUS').length;
  console.log(
    `${r.nomDuMonde} : ${r.cas} cas, ${r.pareilles} / ${r.etapes} étapes identiques au caractère près (${faits} travaux envoyés au moteur, ${refus} refus de l'ancien code), ` +
      `${r.ecarts.length} cas avec un écart, ${r.voulus.length} avec un écart voulu, ${r.laissees} étapes non comparées après un écart`,
  );
  for (const v of r.voulus) console.log(`  écart voulu · ${v.nom} · étape ${v.etape} : ${v.pourquoi}`);
  toutes += r.etapes;
  pareilles += r.pareilles;
  voulus += r.voulus.length;
  cas += r.cas;
  ecarts = ecarts.concat(r.ecarts.map(e => ({ monde: r.nomDuMonde, ...e })));
}
console.log(`En tout : ${cas} cas, ${pareilles} / ${toutes} étapes identiques, ${ecarts.length} cas avec un écart, ${voulus} avec un écart voulu.`);
writeFileSync(join(travail, 'ecarts.json'), JSON.stringify(ecarts, null, 2));
if (ecarts.length) {
  console.log(`Écarts : ${join(travail, 'ecarts.json')}`);
  for (const ecart of ecarts.slice(0, 5))
    console.log('-', ecart.monde, '·', ecart.nom, '· étape', ecart.etape, JSON.stringify(ecart.op).slice(0, 200), '\n  ancien :', ecart.ancien.slice(0, 300), '\n  nouveau:', String(ecart.nouveau).slice(0, 300));
}
process.exit(0);
