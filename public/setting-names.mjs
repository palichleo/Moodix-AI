/**
 * The name of each setting of a workflow as Paramètres › Modèles shows it (native-workflow-ui.mjs),
 * and of the values it shows by a word. (0.6.94) Read by the server too: a value it refuses, or a
 * value it needs and is not given, is said under that same name (axolithe-models/workflows/mod.rs), never by
 * its key in English (« steps is required »). (0.6.102) So is a value it leaves aside or brings within
 * its limits (the notes of axolithe-agent/catalogue.rs), and a setting of the Studio that has no name of its own.
 * (0.6.198) And on the card of a proposal in the Chat, which had a table of its own (« Force des
 * références », « Graine », « Cadence (i/s) »): `settingName` below. The settings of the subjects say
 * « sujets », as their cases (« … des références MSR » before); the sound is « Son » (« Audio »).
 */
export const SETTING_NAMES = {
  prompt: 'Prompt',
  negative_prompt: 'Prompt négatif',
  seed: 'Seed',
  width: 'Largeur',
  height: 'Hauteur',
  steps: 'Étapes',
  cfg: 'Guidage',
  denoise: 'Débruitage',
  expandPrompt: 'Prompt enrichi',
  frames: 'Images vidéo',
  fps: 'Images par seconde',
  audio: 'Son',
  stage: 'Brouillon / finale',
  start_strength: 'Influence de l’image de début',
  end_strength: 'Influence de l’image de fin',
  image_compression: 'Compression des images (CRF)',
  overlap_frames: 'Images de chevauchement',
  // (0.6.721) The reply of LTX 2.5 (runner/video/dialogue.py).
  follow_sound: 'Suivre le son',
  msr_frames: 'Durée latente des sujets',
  msr_strength: 'Influence des sujets',
  tile: 'Taille des tuiles (px, 0 = entière)',
  max_side: 'Plus grand côté de sortie (px, 0 = libre)',
  multiplier: 'Multiplicateur d’images',
  mode: 'Mode',
  lyrics: 'Paroles',
  seconds: 'Durée (secondes)',
  language: 'Langue des paroles',
  guidance_scale: 'Guidage',
  shift: 'Décalage (shift)',
  attention: 'Attention',
  sparse_attention: 'Attention creuse',
  sparse_keep: 'Part gardée par l’attention creuse (%)',
  sparse_start: 'Début de l’attention creuse',
  scale: 'Agrandissement par passe',
  passes: 'Passes',
  color_correction: 'Correction des couleurs',
  subject: 'Qui remplacer (en anglais)',
  reference_subject: 'Qui est le personnage (en anglais)',
  step_lora_strength: 'Intensité du LoRA d’étapes',
  identity_lora_strength: 'Intensité du LoRA d’identité',
  // (0.6.242) « Changer la caméra (LTX 2.5) »: the lens the clip is taken to have been filmed with, and the IC-LoRA.
  hfov: 'Angle de champ supposé (degrés)',
  lora_strength: 'Intensité du LoRA CrossView-Warp',
  // (0.6.555) The fineness of an object in 3D (TRELLIS), and its values below (« Maximale »: 0.6.575).
  detail: 'Finesse',
  // (0.6.576) The side of its texture (0: the colours on its vertices).
  texture: 'Texture',
  // (0.6.577) The grid of TRELLIS.2: 512, or 1024 for more details.
  quality: 'Qualité',
};
export const CHOICE_NAMES = { draft: 'Brouillon', final: 'Vidéo finale', smooth: 'Fluide', slow_motion: 'Ralenti' };
Object.assign(CHOICE_NAMES, { light: 'Légère', normal: 'Normale', fine: 'Fine', max: 'Maximale' });
/** (0.6.576) The values of a setting said in words where its number alone says too little, by its key. */
export const VALUE_NAMES = { texture: { 0: 'Sans', 2048: '2048 px', 4096: '4096 px' } };
/** (0.6.577) What a setting chosen in a list does, in the bubble of its line in the panel of the Studio. */
export const SETTING_TIPS = {
  quality: '512 : plus rapide. 1024 : plus de détails, deux à trois fois plus long, davantage pour un gros plan.',
};
/**
 * (0.6.198) Where a request is written, its field has a short name beside it, the Studio's since
 * 0.6.102 (« Durée (s) », « Qui remplacer »): the Studio and the card of a proposal show the same.
 * The server's sentences keep the long one (« Durée (secondes) : … »).
 */
const SHORT_NAMES = { seconds: 'Durée (s)', language: 'Langue', subject: 'Qui remplacer', reference_subject: 'Qui dessiner' };
/** A setting by its name on a screen: never by its key (« steps »). */
export const settingName = key => SHORT_NAMES[key] ?? SETTING_NAMES[key] ?? key;
/**
 * (0.6.128) What is part of a request: written or chosen at each creation, by the user in the Studio
 * or by Axolithe in the chat (the prompt, the size, the length, the version, the words of a song,
 * who is who, how much an upscale enlarges, how much of an image to modify is redone). Everything
 * else a model declares is a setting of the model: Axolithe gives it a value, the user alone changes
 * it (Paramètres › Modèles for good, the Studio for one creation), and Axolithe never does.
 * Decisions of 19/11: « étape et guidage doivent toujours être réglables, mais jamais Axolithe.
 * […] C’est valable pour tous les réglages. », then « le débruitage, la résolution, le temps doivent
 * encore être choisis par Axolithe » while the model is offered to it (« Proposé à Axolithe »).
 */
export const ASKED = new Set([
  'prompt',
  'lyrics',
  'language',
  'seconds',
  'seed',
  'width',
  'height',
  'frames',
  'denoise',
  'stage',
  'subject',
  'reference_subject',
  'scale',
  'passes',
  'max_side',
  'multiplier',
  'mode',
]);
export const isSetting = name => !ASKED.has(name);
/**
 * What a setting does, in a sentence, where its family says nothing of it (`help`, `note`): the « ? »
 * at the end of its line in the page of a model.
 */
export const SETTING_HELP = {
  steps: 'Nombre de passes de calcul. Plus il y en a, plus la création est longue.',
  cfg: 'À quel point la création suit le prompt. Trop haut, les couleurs saturent.',
  guidance_scale: 'À quel point la création suit le prompt.',
  shift: 'Répartit les étapes entre la composition d’ensemble (plus haut) et les détails (plus bas).',
  negative_prompt: 'Ce que les créations de ce modèle doivent éviter.',
  fps: 'Images par seconde des vidéos créées.',
  audio: 'Les vidéos sont créées avec leur son.',
};
