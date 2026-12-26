/**
 * Les mots et les listes du Studio : ses quatre sortes de création, leurs rôles, ce que chaque page attend.
 */
import { OBJECT_KIND } from '../objects.mjs';

export const MODES = [
  // (0.6.600, Studio et Bobine réunis) Vidéo first: Vidéo · Image · Son · 3D, at the top of the panel of creation.
  {
    id: 'video',
    verb: 'create_video',
    label: 'Vidéo',
    icon: 'video',
    output: 'Timeline',
    none: 'Aucune vidéo pour l’instant',
  },
  {
    id: 'image',
    verb: 'create_image',
    label: 'Image',
    icon: 'image',
    output: 'Images',
    none: 'Aucune image pour l’instant',
  },
  { id: 'audio', verb: 'create_audio', label: 'Son', icon: 'wave', output: 'Sons', none: 'Aucun son pour l’instant' },
  // (0.6.555, objets 3D lot 4) An object made from one image (TRELLIS): no prompt, its image and its fineness.
  {
    id: 'object',
    verb: 'create_object',
    label: OBJECT_KIND,
    icon: 'cube',
    output: 'Objets 3D',
    none: 'Aucun objet 3D pour l’instant',
  },
];
export const MODE_OF_VERB = {
  create_image: 'image',
  create_video: 'video',
  extend_video: 'video',
  replace_character: 'video',
  create_audio: 'audio',
  create_object: 'object',
};
/**
 * (0.6.555) The page Objet 3D: what « Générer » waits for, the word of its case. The engine
 * refuses an image whose background is not plain before the card is used (runner/objects/cutout.py, REFUSED): that
 * image keeps « Générer » greyed, the reason in its bubble, until another is given (objectHeld). (0.6.573) Only
 * a workflow of one's own without the file of BiRefNet still refuses so: the shipped one cuts any background.
 */
export const OBJECT_PAGE = {
  missing: 'Donnez d’abord une image.',
  word: 'Image',
  refused: /fond de cette image n’est pas uni/,
};
export const promptless = mode => mode === 'object';
/** Les icônes des quatre pages, celles de la maquette. */
export const ICONES = { video: 'anime', image: 'cree', audio: 'son', object: 'objet' };
// (0.6.555) What each fineness keeps, in the bubble of its chip: words, no count of faces (« trop de texte »).
export const DETAIL_TIPS = {
  light: 'Légère : un fichier léger, qui s’ouvre partout ; moins de détails.',
  normal: 'Normale : les détails gardés.',
  fine: 'Fine : plus de détails ; un fichier lourd.',
  // (0.6.575) The mesh as TRELLIS makes it, nothing taken away.
  // (0.6.578) With a texture, TRELLIS.2 keeps 2 million faces at the most (runner/pipelines/trellis2.py).
  max: 'Maximale : le plus de détails ; un fichier très lourd.',
};
export const ROLES = {
  source: 'Image à modifier',
  start_image: 'Image de début',
  end_image: 'Image de fin',
  // (0.6.190) « Sujet », no longer « Référence »: the case receives a character, an object or a place;
  // #ref and « Références du projet » are files, and keep their name.
  reference: 'Sujet',
  // (0.6.722) The reply of LTX 2.5: a sound the video says (runner/video/dialogue.py).
  dialogue: 'Réplique',
};
// Each input image says what it is with a picto (axolithe-design.md 13), and (0.6.201, his decision of 21/11:
// « des mots sous les pièces, en 12 px ») with a word under it (WORDS). Its whole name is in its tooltip
// and for screen readers. A subject shows « @ », and « @1 » once given.
export const PICTO = { source: 'edit', start_image: 'start', end_image: 'end', dialogue: 'wave' };
export const ADD = {
  source: 'Ajouter l’image à modifier',
  start_image: 'Ajouter l’image de début',
  end_image: 'Ajouter l’image de fin',
};
/**
 * (0.6.253, generer-maquette.md) What the bubble of « Générer » says without a prompt: what to describe first,
 * by the page (« Écrivez un prompt pour générer » before).
 */
export const BLANK_WHY = {
  image: 'Décrivez d’abord votre image.',
  video: 'Décrivez d’abord votre vidéo.',
  audio: 'Décrivez d’abord votre son.',
};
/**
 * (0.6.256, lot 4) The pages Agrandir and Interpoler: the word of the case of their take, of their button, why their
 * prompt is greyed, what their factor is called, the first step said while they work, the mark of what they made in
 * the Sortie, and what is said to the server of the request.
 */
export const FINISH = {
  upscale: {
    word: 'À upscaler',
    go: 'Upscale',
    needless: 'Upscale n’a pas besoin de prompt.',
    line: 'Taille',
    step: 'Upscale…',
    badge: '↳ AGRANDIE',
    glyph: 'act-upscale',
    intention: media => `Agrandir ${media === 'video' ? 'la vidéo' : 'l’image'}.`,
    // (0.6.260) Why « × n » is greyed on its page: the same take made larger twice is the same take.
    once: 'Upscale fait une seule prise : la même, faite deux fois, donne la même image.',
  },
  interpolate: {
    word: 'À interpoler',
    go: 'Interpoler',
    needless: 'Interpoler n’a pas besoin de prompt.',
    line: 'Images',
    step: 'Interpolation…',
    badge: '↳ INTERPOLÉE',
    glyph: 'act-interpolate',
    intention: () => 'Rendre la vidéo plus fluide.',
    once: 'Interpoler fait une seule prise : la même vidéo interpolée deux fois donne la même vidéo.',
  },
};
export const VIDEO_TYPES = ['video/mp4', 'video/webm'];
// (0.6.722) The reply of LTX 2.5, a WAV (axolithe-engines/voix.rs).
export const SOUND_TYPES = ['audio/wav', 'audio/x-wav', 'audio/wave', '.wav'];
// (0.6.742) Why the case « Réplique » is greyed for a take of the bobine.
export const BOBINE_REPLY = 'Une prise de la bobine ne prend pas de réplique : détachez-la (×) pour la créer avec un son.';
export const MAX_STYLES = 3;
// The key that goes with Entrée to generate, as the keyboard names it.
export const MODIFIER = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform || '') ? '⌘' : 'Ctrl';
// (0.6.201) The word under a piece of the plateau (capture 93), by its role: what it is for, in a word or two.
// The video a character is put in says « À suivre », its character « Personnage » (capture 97). (0.6.209)
// `WORDS` is the table of public/pieces.mjs: the card of the Chat and the line of the Bobine read it too.
// (0.6.202) A piece given that the model in hand does not take, as the line under the plateau names it
// (capture 96): « L’image de fin et le sujet ne partiront pas avec Wan 2.2. ».
export const KEPT = {
  start_image: 'l’image de début',
  end_image: 'l’image de fin',
  source: 'l’image à modifier',
  camera: 'la caméra',
  dialogue: 'la réplique',
};
// (0.6.600) « Changer la caméra » of an image without a model that turns the view of an image here.
export const REANGLE_NONE = 'Aucun modèle ne sait changer l’angle d’une image ici : il faut Qwen Image Edit.';
export const EDIT_NONE = 'Aucun modèle ne sait modifier une image.';
export const PROPOSE = 'Axolithe est en train de proposer';
// The box the format frame fits in before its stage is laid out.
export const FRAME = { width: 264, height: 176 };
// The tools of the Studio are read again in the background past this age.
export const TOOLS_TTL_MS = 60000;
// (0.6.773) The cases and the Caméra under the prompt: they scroll in themselves when the panel is too short.
export const INPUTS = '#studio-view .studio-block.is-input .studio-inputs';
// (0.6.775) The text of the prompt, which fades at its foot only while text is left under it.
export const PROMPT_TEXT = '#studio-view .studio-block.is-input .studio-prompt-field > textarea';
// Les lignes de la fenêtre des réglages, qui défilent quand la place manque dessous (showMore).
export const REGLAGES = '#studio-view .studio-settings-window > .studio-rare';
// (0.6.102) What scrolls in itself in the Studio, kept where it was from one drawing to the next:
// the column of Entrée (the block, studio/colonne.css), les lignes des réglages.
export const SCROLLED = [
  REGLAGES,
  '#studio-view .studio-block.is-input',
  '#studio-view .studio-block.is-input > .studio-block-body',
  // (0.6.773) The cases and the Caméra under the prompt, which scroll in themselves when they do not fit.
  INPUTS,
];
// (0.6.175) What is said where a creation waits for the end of another one of this conversation.
export const BUSY_HERE = 'Génération en cours dans cette conversation : attendez sa fin.';
// (0.6.466) The wand while a take is made: the model of the chat has left the card for it (B4: greyed, silent).
export const WAND_HELD = 'Axolithe est en pause pendant la génération.';
// (0.6.600) How far « Reculer » and « Avancer » of the bar under the screen go, as the arrows of the player of a
// take.
export const STEP_SECONDS = 1;
export const EN_CHEMIN = 'Votre modèle en ligne arrive : un instant.';
export const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp'];
export const NEXT_TIP = `Créer ensuite : cette demande attendra la fin de celle en cours (${MODIFIER}+Entrée)`;
// (D7) What makes a take from the one on the screen, while a take of the Studio is made.
export const RAIL_HELD = 'Attendez la fin de la génération en cours.';
export const KIND = { video: 'Clip', image: 'Image', audio: 'Son' };
export const KIND_OF = { audio: 'de son', video: 'de vidéo', image: 'd’image', object: 'd’objet 3D' };
