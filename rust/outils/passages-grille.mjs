// La grille de cas de comparer-passages.mjs : chaque cas nomme une fonction de l'ancien code, ses arguments (en
// JSON), et ce que l'ancien code en rend (`attendu`, ou `{ error }` quand il lève une erreur).

/** Des phrases françaises qui piègent les motifs : accents, casse, blancs de JavaScript, émojis, lettres proches. */
export const PIEGES = [
  '',
  ' ',
  'Un renard qui court dans la neige',
  'Renard dans la neige',
  'DÉSOLÉ, je ne peux pas',
  'Désolées pour le retard : trois chats',
  'désoléſ',
  'désoléK',
  'Désolé',
  'Je  suis désolée',
  'je ne peux pas',
  "I'm sorry",
  'I am sorry',
  'Sorrys and more',
  "I can't",
  'I cannot',
  'As an AI',
  'Titre : « Escalier de pierre ».',
  'TITRE: Chat',
  '**Nom :** Mon chat',
  'Voici le titre : Été indien',
  'Here is the title: Fox',
  'Name: x',
  'Paris : la nuit',
  'Ça va ?',
  'À la plage 🏖️ avec 👨‍👩‍👧',
  '🎬'.repeat(30),
  'é'.repeat(3) + '﻿',
  '﻿ Renard ﻿',
  '\u0085Renard\u0085',
  'Renard dans la neige',
  '<think>x</think>Chat sur un toit',
  '<THINK>x',
  '<think>a</think><think>b',
  'Chat\r\nroux',
  '« Chat » « roux »',
  '"Chat"',
  "'A fox's tail'",
  '“Le phare”',
  '— Le phare —',
  'İstanbul la nuit',
  'Straße in Köln',
  'ǅemal à Sarajevo',
  'ΣΊΣΥΦΟΣ ΣΟΦΟΣ',
  'Un escalier ancien dans les nuages du soir très lointains',
  'Seconds: 6',
  'Durée : 4,5 s',
  'DURÉE: 7',
  'Secondes = 12.',
  'ſeconds: 4',
  'A man says: "Hello."',
  '"Hello," she says. "Come back."',
  'Prompt: a fox',
  'ENRICHED PROMPT : a fox',
  'Final prompt: “A lighthouse at dusk”',
  '1 2 3 4 5 6 7 8 9',
  'prise 12',
  'la prise 3',
  'Take #4',
  'n° 7',
  'bloc 2',
  'block #3',
  '١٢',
  '５',
];

/** Un long texte dont la coupe tombe au milieu d'un émoji, à `rang` unités UTF-16. */
export const coupeDans = (rang, mot = 'a') => mot.repeat(rang - 1) + '🎬' + ' suite';

export async function grille(module) {
  const cas = [];
  const ajouter = (f, fonction, ...a) => {
    let attendu;
    try {
      attendu = fonction(...a);
    } catch (error) {
      attendu = { error: error.message };
    }
    cas.push({ f, a: JSON.parse(JSON.stringify(a, (_key, value) => (value === undefined ? null : value))), attendu });
  };

  // ------------------------------------------------------------------ le nom d'une conversation
  const { shortTitle, titleRequest } = await module('lib/conversation-title.mjs');
  const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl6rLkAAAAASUVORK5CYII=';
  const reponses = [
    ...PIEGES,
    ...PIEGES.map(texte => `<think>réflexion</think>\n${texte}\nAutre ligne`),
    ...PIEGES.map(texte => `Titre : ${texte}.`),
    ...PIEGES.map(texte => `  "${texte}"  `),
  ];
  for (const texte of reponses) ajouter('shortTitle', shortTitle, texte);
  for (const autre of [null, 3, [{ type: 'text', text: 'Renard' }], { text: 'Renard' }]) ajouter('shortTitle', shortTitle, autre);
  const contenus = [
    ...PIEGES,
    coupeDans(2000),
    coupeDans(1999),
    'x'.repeat(2500),
    'Décris les images.',
    ' Décris les images. ',
    'Studio · Image : A red fox in fresh snow\n\n(Créée dans le Studio : l’utilisateur a réglé et lancé cette génération lui-même.)',
    'Studio · Vidéo : \n\n(Créée dans le Studio : l’utilisateur a réglé et lancé cette génération lui-même.)',
    'Bobine · Vidéo : Un phare\n\n(Créée dans la Bobine, le montage : l’utilisateur a écrit et lancé cette prise lui-même.)',
    '[Dictée 0:42] voir la [Prise 183]',
    'Regarde\n[Vidéo jointe : Ref « plage.mp4 » — resource_id 0f8e4a2c-1b3d-4e5f-8a9b-0c1d2e3f4a5b]',
    '{"summary":{"caption":"Une affiche"},"items":[],"bbox_coord_space":"abs_centralized","bbox_format":"yxyx"}',
    null,
    42,
    [],
    [{ type: 'text', text: 'Anime cette image' }, { type: 'image_url', image_url: { url: png } }],
    [{ type: 'image_url', image_url: { url: png } }, { type: 'text', text: 'Décris les images.' }],
    [{ type: 'text', text: 'Un chat' }, { type: 'image_url', image_url: { url: 'a.png' } }],
    [{ type: 'text', text: 'Un' }, { type: 'text', text: ' chat ' }, { type: 'text', text: 3 }],
    [{ type: 'image_url', image_url: { url: 'data:image/jpeg;base64,AAAA==' } }],
    [{ type: 'image_url', image_url: { url: 'data:image/webp;base64,AAAA' } }],
    [{ type: 'image_url', image_url: { url: 'data:image/png;base64,AA AA' } }],
    [{ type: 'image_url', image_url: { url: 7 } }, { type: 'text', text: 'Sept' }],
    [null, 'x', { type: 'text' }],
  ];
  for (const contenu of contenus) for (const vision of [false, true]) ajouter('titleRequest', titleRequest, contenu, { vision });

  // ------------------------------------------------------------------ « Enrichir » du Studio
  const { enrichMessages, enrichedPrompt } = await module('lib/studio.mjs');
  const verbes = ['create_image', 'create_video', 'extend_video', 'replace_character', 'create_audio', 'upscale', 'nope', undefined];
  const familles = ['qwen_image_edit', 'krea2', 'ltx25', 'nope', '__proto__', undefined, 7];
  const images = [
    [],
    [{ role: 'source', url: 'data:image/png;base64,AAAA' }],
    [
      { role: 'start_image', url: 'data:image/png;base64,AAAA' },
      { role: 'reference', url: 'data:image/png;base64,BBBB' },
      { role: 'reference', url: '' },
      { role: 'reference', url: 'data:image/png;base64,DDDD' },
      { role: 'end_image', url: 'data:image/png;base64,CCCC' },
      { role: 'autre', url: 'x' },
      { url: 3 },
      null,
    ],
  ];
  const prompts = ['  un renard dans la neige  ', '', 'À la plage 🏖️', coupeDans(4000), 'x'.repeat(4100), null, 12];
  const souhaits = ['', ' 500 caractères, en anglais ', coupeDans(2000), '\ufeff court \ufeff'];
  for (const verb of verbes)
    for (const family of familles)
      for (const pictures of images)
        for (const [rang, prompt] of prompts.entries())
          ajouter('enrichMessages', enrichMessages, prompt, { verb, family, pictures, preferences: souhaits[rang % souhaits.length] });
  for (const texte of [...PIEGES, ...PIEGES.map(texte => `"${texte}"`), ...PIEGES.map(texte => `<think>a</think>\n'${texte}'\n`), 'x'.repeat(5000), coupeDans(4000), null, 3, ['a', null, 'b'], { a: 1 }])
    ajouter('enrichedPrompt', enrichedPrompt, texte);

  // ------------------------------------------------------------------ « Changer la caméra »
  const refilm = await module('lib/refilm.mjs');
  const { families } = await module('lib/families.mjs');
  const manifestes = Object.values(families()),
    camera = manifestes.find(manifest => manifest.refilm),
    autres = [
      camera,
      { ...camera, refilm: { ...camera.refilm, distance: { min: 0.5, max: 2 }, near: 0, shape: 0.25, sourceFps: { min: 24, max: 30 } } },
      { ...camera, refilm: { zones: { safe: { azimuth: 30, up: 20, down: 20 } }, sourceFps: { min: 0, max: 30 }, shape: -1 }, parameters: { frames: { choices: [97, 121.5] } } },
      { ...camera, refilm: { azimuth: { min: -60, max: 60 }, made: [{ pixels: 1, frames: 2, seconds: 3 }, null] }, parameters: { frames: { choices: [] } } },
    ];
  for (const manifeste of [...manifestes, ...autres, { refilm: [] }, { refilm: 'x' }, {}]) ajouter('refilmBounds', refilm.refilmBounds, manifeste);
  const poses = [
    { azimuth: 30, elevation: 10 },
    { azimuth: 30, elevation: 10, distance: 1 },
    { azimuth: 30, elevation: 10, distance: null },
    { azimuth: 30, elevation: 10, distance: 1.5 },
    { azimuth: 30, elevation: 10, distance: 0.4 },
    { azimuth: 91, elevation: 0 },
    { azimuth: 80, elevation: 40 },
    { azimuth: 3, elevation: 2 },
    { azimuth: 4, elevation: 3 },
    { azimuth: 45, elevation: 30 },
    { azimuth: -45, elevation: -20.5 },
    { azimuth: '30', elevation: 10 },
    { azimuth: 30, elevation: 10, roll: 5 },
    { azimuth: 30 },
    [30, 10],
    'x',
    null,
  ];
  const pivots = [undefined, null, { x: 0.25, y: 0.5 }, { x: 1.5, y: 0.5 }, { x: 0, y: 1 }, { x: '0.5', y: 0.5 }, { x: 0.5 }, { x: 0.5, y: 0.5, z: 1 }, [0.5, 0.5]];
  for (const manifeste of autres)
    for (const fin of poses)
      for (const debut of [undefined, null, { azimuth: 0, elevation: 0 }, { azimuth: 2, elevation: 1 }, { azimuth: 95, elevation: 0 }])
        for (const pivot of pivots.slice(0, debut === undefined ? pivots.length : 3)) {
          const demande = { camera: fin, camera_start: debut, pivot };
          ajouter('refilmCamera', refilm.refilmCamera, demande, refilm.refilmBounds(manifeste));
          cas.at(-1).a[1] = manifeste;
          if (!cas.at(-1).attendu.error) {
            ajouter('refilmParameters', demande => refilm.refilmParameters({ ...refilm.refilmCamera(demande, refilm.refilmBounds(manifeste)), clip: demande.clip }), { ...demande, clip: { width: 1600, height: 896 } }, manifeste);
          }
        }
  const clips = [];
  for (const width of [60, 64, 95, 768, 790, 1080, 1600, 4096, 0, 768.5, null])
    for (const height of [448, 435, 1920, 64])
      for (const [frames, fps] of [[121, 24], [100, 24], [81, 16], [150, 30000 / 1001], [8, 24], [9, 24], [488, 24], [489, 24], [2400, 120], [2401, 48], [121, 7.5], [41, 8], [121, null], [121, 0], [17, 12]])
        clips.push({ width, height, frames, fps });
  for (const manifeste of autres.slice(0, 3)) for (const clip of clips) ajouter('refilmFormat', refilm.refilmFormat, clip, refilm.refilmBounds(manifeste)), (cas.at(-1).a[1] = manifeste);
  const tailles = [undefined, null, { width: 1600, height: 896 }, { width: 1280, height: 704 }, { width: 1600, height: 864 }, { width: 1632, height: 896 }, { width: 896, height: 896 }, { width: 576, height: 1024 }, { width: 1056, height: 1920 }, { width: 1088, height: 1920 }, { width: 64, height: 64 }, { width: 96, height: 64 }, { width: 352, height: 320 }, { width: 1000, height: 576 }, { width: 32, height: 64 }, { width: 1024.5, height: 576 }, { width: '1024', height: 576 }, {}, 'big', { width: 640, height: 352, depth: 1 }];
  for (const manifeste of autres.slice(0, 2))
    for (const [width, height] of [[1600, 896], [790, 435], [1080, 1920], [95, 64], [160, 96], [1000, 1000]])
      for (const size of tailles) {
        const clip = { width, height, frames: 121, fps: 24 };
        ajouter('refilmSize', (size, clip, manifeste) => { const bounds = refilm.refilmBounds(manifeste); return refilm.refilmSize(size, refilm.refilmFormat(clip, bounds), clip, bounds); }, size, clip, manifeste);
      }
  const fiches = [
    { outputs: [{ width: 1536, height: 896 }], parameters: { width: 768, height: 448, frames: 121, fps: 24 } },
    { outputs: [{ width: 1536, height: 896 }], parameters: { frames: 241 } },
    { outputs: [{}], parameters: { frames: 241, fps: 24, continuation: { overlapFrames: 9, sourceFrames: 241, newFrames: 232 } } },
    { parameters: { frames: 81, fps: 16, continuation: { overlapFrames: 9 } } },
    { outputs: [null, { width: 10, height: null }], parameters: { width: 5, fps: 'x' } },
    {},
  ];
  for (const fiche of fiches) for (const rang of [0, 1]) for (const format of [undefined, { width: 768, height: 448, fps: 48 }, { fps: null }]) ajouter('clipOf', refilm.clipOf, fiche, rang, format);
  for (const manifeste of [...manifestes, {}, { template: { parameters: { prompt: { value: null } } } }]) ajouter('refilmPrompt', refilm.refilmPrompt, manifeste);

  // ------------------------------------------------------------------ « Refaire » une prise
  const refaire = await module('lib/remake.mjs');
  const fiches2 = [
    {},
    { provider: 'native', parameters: { replay_args: { workflow_id: 'w', prompt: 'Un renard 🦊', seed: 4, series: 3, reuse_output: 'x', loras: [{ name: 'a', strength: 0.5 }] }, user_overrides: { seed: 9, steps: 8 } } },
    { provider: 'native', parameters: { replay_args: { workflow_id: 7 } } },
    { provider: 'comfy', parameters: { replay_args: { workflow_id: 'w' } } },
    { provider: 'native', parameters: { replay_args: { workflow_id: 'w' }, maquette: { frames: 3 } } },
    { provider: 'native', parameters: { replay_args: 'abc', user_overrides: [1, 2] } },
    { provider: 'native', parameters: { replay_args: null, user_overrides: null } },
    {
      parameters: {
        width: 768,
        height: 448,
        refilm: { camera: { azimuth: 30, elevation: 10, distance: 1 }, camera_start: { azimuth: 0, elevation: 0 }, pivot: { x: 0.5, y: 0.5 } },
        references: [{ role: 'start_image', output_id: 'z' }, { role: 'refilm_source', output_id: 'o', output_index: 2, output_conversation: 'c' }],
      },
    },
    { parameters: { width: 768.5, height: 448, refilm: { camera: [1, 2] }, references: [{ role: 'refilm_source', output_id: 'o', output_index: 0 }] } },
    { parameters: { refilm: { camera: 'abc' }, references: [{ role: 'refilm_source', output_id: '' }] } },
    { parameters: { refilm: {}, references: [{ role: 'refilm_source', output_id: 'o' }] } },
  ];
  for (const fiche of fiches2) {
    ajouter('remakeHeld', refaire.remakeHeld, fiche);
    ajouter('refilmAgain', refaire.refilmAgain, fiche);
    ajouter('remakeArgs', refaire.remakeArgs, fiche);
    ajouter('remakeOverrides', refaire.remakeOverrides, fiche);
  }
  for (const nom of [...Object.keys(families()), 'nope', undefined])
    for (const references of [[], [{ role: 'start_image' }], [{ role: 'source' }], [{ role: 'video' }], [{ role: 'clip' }], [null], [{}]])
      ajouter('remakeVerb', refaire.remakeVerb, { parameters: { references } }, { pipeline: nom });

  // ------------------------------------------------------------------ la maquette
  const maquette = await module('lib/maquette.mjs');
  const imagePng = (width, height, abime = '') => {
    const bytes = Buffer.alloc(45);
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(bytes);
    bytes.writeUInt32BE(13, 8);
    bytes.write(abime || 'IHDR', 12, 'latin1');
    bytes.writeUInt32BE(width, 16);
    bytes.writeUInt32BE(height, 20);
    return bytes;
  };
  const corps = (images, longueur = image => image.length) =>
    Buffer.concat(images.flatMap(image => { const l = Buffer.alloc(4); l.writeUInt32BE(longueur(image)); return [l, image]; }));
  const lots = [
    corps([imagePng(960, 544), imagePng(960, 544), imagePng(960, 544)]),
    corps([imagePng(960, 544)]),
    corps([imagePng(960, 544), imagePng(960, 512)]),
    corps([imagePng(64, 64), imagePng(64, 64)]),
    corps([imagePng(63, 64), imagePng(63, 64)]),
    corps([imagePng(32, 32), imagePng(32, 32)]),
    Buffer.concat([corps([imagePng(960, 544), imagePng(960, 544)]), Buffer.from([0, 0])]),
    Buffer.concat([corps([imagePng(960, 544), imagePng(960, 544)]), Buffer.from([0, 0, 0, 1])]),
    corps([imagePng(960, 544), Buffer.from('not a picture at all, nor a header')]),
    corps([imagePng(960, 544), imagePng(960, 544, 'IDAT')]),
    corps([imagePng(960, 544), imagePng(960, 544)], image => image.length + 10),
    corps([imagePng(960, 544), imagePng(960, 544).subarray(0, 32)]),
    corps(Array.from({ length: 481 }, () => imagePng(64, 64))),
    corps(Array.from({ length: 482 }, () => imagePng(64, 64))),
    Buffer.alloc(0),
  ];
  for (const lot of lots) ajouter('readFrames', octets => { const lu = maquette.readFrames(Buffer.from(octets)); return { frames: lu.frames.length, width: lu.width, height: lu.height }; }, [...lot]);
  for (const source of [{ resource: 'r' }, { resource: 3, output: 'o' }, { output: 'o', index: 1, conversation: 'c' }, { output: 'o', index: 1.5, conversation: 7 }, { output: 'o', index: 0 }, { attachment: 'a' }, {}, null])
    ajouter('sourceRef', maquette.sourceRef, source);

  // ------------------------------------------------------------------ la lecture d'un plan de la Bobine
  const { readArrangement } = await module('public/montage-arrange.mjs');
  for (const reponse of reponsesDePlan()) ajouter('readArrangement', readArrangement, reponse);

  // ------------------------------------------------------------------ l'annonce d'une vidéo
  const { briefMissing, seenBefore } = await module('lib/video-brief.mjs');
  const aleatoire = graine();
  for (let essai = 0; essai < 3000; essai++) {
    const { messages, appel } = conversationAuHasard(aleatoire);
    ajouter('briefMissing', briefMissing, messages, appel, { talked: aleatoire() < 0.5 });
    if (essai % 3 === 0) ajouter('seenBefore', seenBefore, messages, appel);
  }

  // ------------------------------------------------------------------ le prompt d'un personnage mis dans une vidéo
  const scene = await module('lib/scene-prompt.mjs');
  for (const [rang, texte] of [...PIEGES, coupeDans(2000), coupeDans(600), null, 3].entries()) {
    ajouter('sceneMessages', scene.sceneMessages, { frames: ['a', 'b', 'c'].slice(0, rang % 4), character: 'p', asked: texte, draft: PIEGES[(rang + 7) % PIEGES.length] });
    ajouter('characterPrompt', scene.characterPrompt, texte);
    ajouter('characterOf', scene.characterOf, texte);
  }
  for (const texte of [
    'a male volleyball player with short dark hair, a blue jersey and white shorts.',
    'A male volleyball player with short hair, a blue jersey and white shorts replaces the girl.',
    'An old robot, who takes the place of the man',
    'The cat , REPLACING the dog. It rains.',
    'A cat replaceſ the dog',
    'An ant TAKING THE PLACE OF a bee',
    'A dog takes the place ofthe cat',
    'Amélie, who replaces Zoé! Then rain.',
    'A man… replaces? the girl',
    'The end?Next. Sentence\u00a0two',
    'Theodore is here.',
  ]) {
    ajouter('characterPrompt', scene.characterPrompt, texte);
    ajouter('characterOf', scene.characterOf, texte);
  }
  const aleatoire2 = graine(7);
  for (let essai = 0; essai < 1500; essai++) {
    const { messages, source } = remplacementsAuHasard(aleatoire2);
    ajouter('lastReplacement', scene.lastReplacement, messages, source);
    ajouter('askedSince', scene.askedSince, messages);
  }

  // ------------------------------------------------------------------ le texte d'une prise d'après ses images
  const plan = await module('lib/plan-prompt.mjs');
  const bornes = [null, { min: 2, max: 20, standard: 5 }, { min: 1.04, max: 9.96, standard: 5.55 }];
  const avants = ['', 'An old fisherman mends his net.', coupeDans(1200), coupeDans(2000), ' \ufeff '];
  for (const start of ['', 'data:image/jpeg;base64,AAAA'])
    for (const end of ['', 'data:image/jpeg;base64,BBBB'])
      for (const verb of ['create_video', 'extend_video'])
        for (const seconds of [5, 2.04, 0.05, 120, 4.45])
          for (const [rang, lengths] of bornes.entries())
            ajouter('planMessages', plan.planMessages, { start, end, seconds, verb, previous: avants[(rang + seconds * 10) % avants.length | 0] ?? '', preferences: PIEGES[(seconds * 7) | 0] ?? '', different: seconds > 4, lengths });
  const LONG = 'An old fisherman sits on a wooden pier at dawn, mending a net.';
  for (const fin of ['', '\nSeconds: 7', ' Seconds: 45', '\n(Durée : 6,5 s)', '\nDURÉE: 3.', '\nlength=12 sec', '\nſeconds: 7', '\nSeconds: 7 and more', 'Duration: 4.5 seconds)', '\nSecondes : 0', '\nseconds: ١', '(Seconds: 6) (Seconds: 7)', '\nSeconds: 7\n\n']) {
    ajouter('lengthOf', plan.lengthOf, LONG + fin, { min: 2, max: 20, standard: 5 });
    ajouter('lengthOf', plan.lengthOf, fin, { min: 1, max: 10, standard: 5 });
  }
  const phrases = [LONG, LONG.toUpperCase(), 'He stands up slowly and watches the boat leave, one hand raised.', LONG + ' The camera stays still.', '', null, 'two words', 'ΣΊΣΥΦΟΣ ΣΟΦΟΣ ΤΡΙΑ ΛΟΓΙΑ', 'Été 🌞 à la plage, été à la plage', 'İstanbul gece İstanbul gece İstanbul'];
  for (const a of phrases) for (const b of phrases) ajouter('sameWords', plan.sameWords, a, b);

  // ------------------------------------------------------------------ les messages de l'arrangeur de la Bobine
  const { arrangeMessages, castText, retryMessage } = await module('lib/arrange-prompt.mjs');
  const { newMontage, validateMontage } = await module('lib/montages.mjs');
  const aleatoire3 = graine(42);
  for (let essai = 0; essai < 1200; essai++) {
    const donne = arrangementAuHasard(aleatoire3, { newMontage, validateMontage });
    const { lengths, ...options } = donne;
    const lengthOf = lengths ? source => lengths[source?.runId] ?? null : undefined;
    ajouter('arrangeMessages', o => arrangeMessages({ ...o, lengthOf }), { ...options, ...(lengths ? { lengths } : {}) });
  }
  const membres = [
    { name: 'Mia', kind: 'character', aliases: ['la fille', ' ', 'Mia B.'], always: 'A girl of ten with a red coat.' },
    { name: 'Le phare', kind: 'place', always: '' },
    { name: '   ', kind: 'place' },
    { name: 'Zoé 🌸 ' + 'x'.repeat(60), kind: 'monstre', aliases: 'non' },
    null,
    'texte',
    { name: '11111111-1111-4111-8111-111111111111', always: coupeDans(400) },
  ];
  for (let n = 0; n <= membres.length; n++) ajouter('castText', castText, membres.slice(0, n));
  ajouter('castText', castText, Array.from({ length: 70 }, (_, rang) => ({ name: 'M' + rang })));
  for (const raison of [...PIEGES, coupeDans(300), 'Moodix AI n’a pas rendu de plan lisible.', 'Pas fini…', 'Fini !', null])
    for (const simple of [false, true]) ajouter('retryMessage', retryMessage, raison, { simple });

  // ------------------------------------------------------------------ les motifs, un à un, contre ceux de JavaScript
  for (const [nom, motif] of Object.entries(MOTIFS_JS))
    for (const phrase of [...PIEGES, ...PHRASES_MOTIFS])
      ajouter('motif', (_nom, texte) => {
        const trouve = new RegExp(motif.source, motif.flags.replace('g', '')).exec(texte);
        return trouve ? [trouve.index, ...trouve] : null;
      }, nom, phrase);
  return cas;
}

/** Les motifs de l'ancien code, recopiés de lib/ et public/, sous le nom de celui qui les remplace en Rust. */
export const MOTIFS_JS = {
  'titre.image': /^data:image\/(png|jpeg);base64,[A-Za-z0-9+/]+={0,2}$/,
  'titre.reflexion': /<think>[\s\S]*?<\/think>/,
  'titre.annonce': /^[^:]{0,60}\b(?:titre|title|nom|name|voici|here)\b[^:]{0,40}:\s*/i,
  'titre.etiquette': /^(?:\*\*)?(?:titre|title|nom)\s*:\s*/i,
  'titre.autour_large': /^[\s"'«“*#-]+|[\s"'»”*]+$/,
  'titre.ponctuation_finale': /[.!?;:,…]+$/,
  'titre.autour': /^[\s"'«“*]+|[\s"'»”*]+$/,
  'titre.refus': /^(?:je\s+(?:suis\s+)?d[ée]sol[ée]|je\s+ne\s+peux|i(?:'|’| a)m\s+sorry|sorry\b|i\s+can(?:'|’)?(?:no)?t\b|as an ai)/i,
  'studio.reflexion': /<think>[\s\S]*?<\/think>/,
  'studio.etiquette_prompt': /^(?:enriched |rewritten |final )?prompt\s*:\s*/i,
  'lecture.gabarit': /^[\s.…]*$/,
  'lecture.secondes_dites': /^\s*(\d+(?:[.,]\d+)?)\s*(?:s|sec|secs|secondes?|seconds?)?\s*$/i,
  'lecture.nu': /^(?:n[°o]\.?\s*)?#?\s*(\d{1,9})$/,
  'lecture.nomme': /(?:^|[^\p{L}\p{N}])(?:prise|take)\s*(?:n[°o]\.?)?\s*#?\s*(\d{1,9})$/u,
  'lecture.bloc_dit': /^\s*(?:bloc|block)?\s*#?\s*(\d{1,9})\s*$/i,
  'video.vue': /"status"\s*:\s*"(?:denied|waiting_for_user)"|"unanswered"\s*:\s*true/,
  'video.reprise_d_un_brouillon': /"reuse_output"\s*:/,
  'scene.remplace': /[\s,;]+(?:who\s+)?(?:replaces|replacing|takes the place of|taking the place of)\b[\s\S]*$/i,
  'scene.fin_de_phrase': /[.\s]+$/,
  'scene.article': /^(A|An|The)\b/,
  'plan.choisie': new RegExp('\\s*\\(?\\s*(?:seconds?|secondes?|duration|durée|length)\\s*[:=]\\s*(\\d+(?:[.,]\\d+)?)' + '\\s*(?:s|sec|seconds?|secondes?)?\\s*\\)?\\.?\\s*$', 'i'),
  'plan.separateurs': /[^\p{L}\p{N}]+/u,
  'demande.uuid': /[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}/i,
  'demande.dernier_mot': /\s+\S*$/,
  'demande.fin_ponctuee': /[\s,;:.]+$/,
  'demande.fin_de_phrase': /[.!?…]$/,
  'bobine.musique': /musi|ace-?step|song/i,
};

/** Des phrases qui piègent les motifs un à un (en plus de PIEGES). */
const PHRASES_MOTIFS = [
  'data:image/png;base64,AAAA==', 'data:image/jpeg;base64,AA AA', 'data:image/png;base64,AAAA==\n', 'DATA:image/png;base64,AA',
  '<think>a\nb</think>c', '<THINK>a</THINK>', 'Voici un titre : Renard', 'Sure! Here is a title: Fox', 'nominé: x', 'Le nom: Mia', 'Thèse: titre',
  '**Titre** : x', 'titre  :  x', '"«Chat»"', '*# Chat #*', '- Chat -', '…!?', 'Chat,;:', 'je suis  désolée', 'JE NE PEUX', 'i am sorry', 'I’m sorry', 'sorryſ', 'I can’t', 'i cannot', 'i cant.', 'as an ai model',
  'Enriched prompt: x', 'REWRITTEN PROMPT :x', 'final prompt:', 'prompt : x', 'ſinal prompt: x',
  ' . … ', '..x', '4 s', '4,5 secondes', '12 SECS', '4 ſ', '4 \u212a', '٤ s', '  7  ', 'n°12', 'no. 7', '#  8', 'prise 3', 'Take 4', 'surprise 3', 'image prise 12', 'TA\u212aE 3', 'prise ٣',
  'bloc 4', 'BLOCK #4', 'blo\u212a 4', ' 4 ',
  '{"status" : "denied"}', '{"status":"waiting_for_user"}', '"unanswered":\ttrue', '"reuse_output" :', '"reuse_output"\u00a0:',
  'A man, who replaces the girl. Rain.', 'A man REPLACING the girl', 'A cat takes the place ofthe dog', 'A cat replaceſ the dog', 'An ant TAKING THE PLACE OF a bee', 'x ;who takes the place of y',
  'End... ', 'End.\u00a0', 'A cat', 'An apple', 'Another', 'The end', 'Theodore', 'A-ha',
  'Seconds: 6', '(Durée : 6,5 s).', 'DURÉE: 3', 'length = 12 sec)', 'durée: 4 seconds and', 'Seconds: 7\nSeconds: 8',
  'ΣΊΣΥΦΟΣ, σοφός!', 'Été—hiver', '11111111-2222-4333-8444-555555555555', 'ABCDEF01-2222-4333-8444-555555555555x', 'deux  mots \t', 'fin, ; .', 'fin…',
  'MUSIC', 'ace step', 'Ace-Step 1.5', 'Song', 'muſic', 'Musique',
];

/** Une demande à l'arrangeur tirée au hasard : une bobine valide, les prises d'un projet, une demande. */
function arrangementAuHasard(aleatoire, { newMontage, validateMontage }) {
  const choisir = liste => liste[Math.floor(aleatoire() * liste.length)];
  const C = '11111111-1111-4111-8111-111111111111';
  const id = n => `${String(n).padStart(8, '0')}-0000-4000-8000-000000000000`;
  const prompts = [
    'A small red-and-white rocket stands on a launch pad in the desert at sunrise.',
    'The Earth seen from orbit at night, "lights" of the cities.',
    'Un phare 🌊 sous la pluie, 11111111-2222-4333-8444-555555555555 au loin.',
    '{"summary":{"caption":"Une affiche (3 boîtes)"},"items":[],"bbox_coord_space":"abs_centralized","bbox_format":"yxyx"}',
    '',
    'x'.repeat(400),
    coupeDans(160),
    null,
  ];
  const nombre = Math.floor(aleatoire() * 45);
  const takes = [];
  for (let n = 1; n <= nombre; n++) {
    const media = choisir(['image', 'image', 'video', 'video', 'audio', 'object', undefined]);
    const parameters =
      media === 'video'
        ? choisir([{ frames: 121, fps: 24 }, { frames: 241, fps: 24, continuation: { sourceFrames: 121, newFrames: 120 } }, {}, { seconds: '6' }])
        : media === 'audio'
          ? { seconds: choisir([5, 30]) }
          : {};
    const marque = choisir([{}, {}, { favorite: true }, { opinion: 'like' }, { opinion: 'dislike' }, { favorite: true, opinion: 'like' }]);
    takes.push({
      id: id(n),
      conversationId: choisir([C, C, undefined]),
      ...(media ? { mediaType: media } : {}),
      prompt: choisir(prompts),
      parameters,
      workflowName: choisir(['LTX 2.5', 'ACE-Step', 'Song maker', undefined]),
      outputs: [{ take: choisir([n, n, n, 0, null]), ...marque }],
      createdAt: choisir([new Date(Date.UTC(2026, 10, 20, 8) + choisir([n, nombre - n, 3]) * 60000).toISOString(), undefined]),
    });
  }
  const source = n => ({ conversationId: C, runId: id(n), output: choisir([0, 0, 1]) });
  const plans = [];
  let at = 0;
  for (let rang = 0; rang < Math.floor(aleatoire() * 8); rang++) {
    at += choisir([0, 0, 0, 0.04, 0.05, 2]);
    const genre = choisir(['image', 'video', 'todo', 'todo']);
    const n = 1 + Math.floor(aleatoire() * Math.max(1, nombre + 2));
    const seconds = choisir([3, 4, 5, 5.04, 10]);
    if (genre === 'image') plans.push({ id: id(100 + rang), at, kind: 'image', source: source(n), from: 0, to: seconds, frame: 'fit' });
    else if (genre === 'video') {
      const from = choisir([0, 0, 0.05, 1]);
      plans.push({ id: id(100 + rang), at, kind: 'video', source: source(n), from, to: from + seconds, frame: 'fit', volume: 1 });
    } else {
      const photos = choisir([undefined, { start: source(n) }, { end: source(n) }, { start: source(n), end: source(n + 1) }]);
      plans.push({ id: id(100 + rang), at, kind: 'video', todo: { prompt: choisir(['', 'La fusée traverse les nuages.', '  ', coupeDans(240)]), ...(aleatoire() < 0.5 ? { suite: true } : {}) }, from: 0, to: seconds, frame: 'fit', volume: 1, ...(photos ? { photos } : {}) });
    }
    at += seconds;
  }
  let montage;
  try {
    montage = validateMontage({ ...newMontage({ id: id(900), now: '2026-11-20T10:00:00.000Z' }), name: choisir(['Sans titre', 'Premier voyage', 'Le "renard" en hiver 🦊', 'y'.repeat(80)]), plans }, { now: '2026-11-20T10:00:00.000Z' });
  } catch {
    montage = newMontage({ id: id(900), now: '2026-11-20T10:00:00.000Z' });
  }
  const lengths = aleatoire() < 0.5 ? Object.fromEntries(takes.map(take => [take.id, choisir([5, 5.04, 10, null, 0])])) : undefined;
  return {
    montage: choisir([montage, montage, montage, null, { plans: 'x' }]),
    takes: choisir([takes, takes, takes, [...takes, null, 'x']]),
    request: choisir([
      'invente la suite avec un vaisseau qui part de la prise 2, puis la prise 3, et la prise 99',
      'utilise mes favoris',
      'sans celles que je n’aime pas, avec celles que j’aime',
      'montre les prises que je n’aime pas',
      '',
      'pose la prise 5 et la prise 1',
      coupeDans(2000),
      '  plusieurs\n lignes\t ici  ',
      null,
    ]),
    previous: choisir([[], [{ request: 'fais un essai', say: 'Rien posé.' }, { request: 'crée une vidéo', say: 'J’ai posé quatre prises.' }, { request: '  ', say: 'x' }, { request: 'ajoute une image', say: '' }, { request: 'une prise à créer', say: coupeDans(300) }, null]]),
    preferences: choisir(['', 'Des plans courts, en noir et blanc.', coupeDans(2000)]),
    most: choisir([40, 3, 1, 0, 2.5, -4, null]),
    simple: aleatoire() < 0.5,
    cast: choisir([[], [{ name: 'Mia', kind: 'character', aliases: ['la fille'], always: 'A girl of ten.' }, { name: 'Le phare', kind: 'place' }]]),
    ...(lengths ? { lengths } : {}),
  };
}

/** Une conversation de remplacements de personnage tirée au hasard, et la vidéo dont on parle. */
function remplacementsAuHasard(aleatoire) {
  const choisir = liste => liste[Math.floor(aleatoire() * liste.length)];
  const sources = [{ resource: 'd276' }, { resource: 'other' }, { output: 'video-1' }, { output: 'video-1', index: 0 }, { output: 'video-1', index: '1' }, { output: 'video-2', index: 1 }, null, 'x', {}];
  const ids = ['a', 'b', undefined];
  const morceaux = [
    () => ({ role: 'user', content: choisir(['remplace la fille', 'il devrait pleuvoir', '  ', 'Décris les images.']) }),
    () => ({ role: 'user', content: [{ type: 'text', text: choisir([' mets-la en robe rouge ', 'Décris les images.']) }, { type: 'image_url' }, null] }),
    () => ({ role: 'user', internal: true, content: 'Copies.' }),
    () => {
      const id = choisir(ids);
      return { role: 'assistant', content: '', tool_calls: [{ ...(id === undefined ? {} : { id }), function: { name: choisir(['replace_character', 'create_video']), arguments: '{}' } }] };
    },
    () => {
      const id = choisir(ids);
      const resultat = { status: choisir(['success', 'generated', 'error', 'denied']), ...(aleatoire() < 0.8 ? { run_id: choisir(['video-1', 'video-2', null]) } : {}), replace_again: choisir([{ source: choisir(sources), reference: { output: 'image-1' } }, { source: { resource: 'd276' } }, null]) };
      return { role: 'tool', ...(id === undefined ? {} : { tool_call_id: id }), content: aleatoire() < 0.1 ? '{"replace_again": pas du JSON' : JSON.stringify(resultat) };
    },
  ];
  const messages = Array.from({ length: Math.floor(aleatoire() * 9) }, () => choisir(morceaux)());
  return { messages, source: choisir(sources) };
}

/** Un tirage au hasard répétable (mulberry32). */
export function graine(depart = 20261215) {
  let etat = depart >>> 0;
  return () => {
    etat = (etat + 0x6d2b79f5) >>> 0;
    let x = etat;
    x = Math.imul(x ^ (x >>> 15), x | 1);
    x ^= x + Math.imul(x ^ (x >>> 7), x | 61);
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
}

/** Une conversation tirée au hasard parmi les morceaux des essais de lib/video-brief.mjs, et un appel de vidéo. */
function conversationAuHasard(aleatoire) {
  const choisir = liste => liste[Math.floor(aleatoire() * liste.length)];
  const verbes = ['create_video', 'extend_video', 'replace_character', 'create_image', 'upscale'];
  const arguments_ = [
    { prompt: 'A girl on a swing.', duration: 5, start_image: { output: 'run-1' } },
    { start_image: { output: 'run-1' }, duration: 5.0, prompt: 'A girl on a swing.' },
    { prompt: 'A girl on a swing.', duration: 8 },
    { prompt: 'p', reference: [{ output: 'a' }, { output: 'b' }] },
    { prompt: 'p', reference: [{ output: 'b' }, { output: 'a' }] },
    { prompt: 'x', reuse_output: 'run-1' },
  ];
  const ids = ['a', 'b', 'c', undefined, null];
  const statuts = ['denied', 'waiting_for_user', 'success', 'generated', 'cancelled', 'error', 'nothing_generated', 'missing_file'];
  const appelDe = () => {
    const id = choisir(ids);
    return { ...(id === undefined ? {} : { id }), type: 'function', function: { name: choisir(verbes), arguments: aleatoire() < 0.1 ? 'pas du JSON' : JSON.stringify(choisir(arguments_)) } };
  };
  const morceaux = [
    () => ({ role: 'user', content: choisir(['go', 'une vidéo', 'oui vas-y', '  ']) }),
    () => ({ role: 'user', internal: true, content: 'Copies.' }),
    () => ({ role: 'user', content: [{ type: 'text', text: 'une vidéo' }, { type: 'image_url', image_url: { url: 'x' } }] }),
    () => ({ role: 'assistant', content: choisir(['Plan : … Go ?', '', '  ', 'Bonjour !']) }),
    () => ({ role: 'assistant', content: '', tool_calls: [appelDe()] }),
    () => ({ role: 'assistant', content: 'Elle pointe à droite.', planned: choisir([true, false, 'oui']), tool_calls: [appelDe(), appelDe()] }),
    () => ({ role: 'assistant', content: 'x', tool_calls: [] }),
    () => {
      const id = choisir(ids);
      return { role: 'tool', ...(id === undefined ? {} : { tool_call_id: id }), content: JSON.stringify({ status: choisir(statuts), ...(aleatoire() < 0.2 ? { unanswered: true } : {}) }) };
    },
    () => ({ role: 'tool', tool_call_id: choisir(['a', 'b']), content: [{ type: 'text', text: '"status" : "success"' }] }),
  ];
  const longueur = Math.floor(aleatoire() * 10);
  const messages = Array.from({ length: longueur }, () => choisir(morceaux)());
  return { messages, appel: appelDe() };
}

/** Des réponses de modèle à l'arrangeur : bonnes, coupées, bavardes, champs en trop, nombres en texte, boucles. */
export function reponsesDePlan() {
  const noms = ['prise 3', 'Prise 3', 'take 3', '#3', 3, 3.0, 'PRISE #3', ' prise n°3 ', 'prise3', 'image prise 3', 'vidéo prise 3', 'TA\u212aE 3', 'ref2', 'la fusée', 'surprise 3', 'prise 3 de la fusée', 3.5, -1, {}, [], true, null, '', 'none', 'Aucune', 'rien', 'prise ٣', 'prise ３', 'n° 12', 'No. 7', 'take n°4', 'prise 1234567890', '  #  8  '];
  const secondes = [4, 4.5, '4', '4 s', '4,5', '4.5s', '5 secondes', ' 6 sec ', 90, -3, 0, '', 'environ 4 s', 'quatre', '4 min', true, [4], null, '4 ſ', '4 SECS', '4 Seconds', '٤', '1e3', '00012'];
  const liens = ['suite', 'Suite', 'continuation', ' CONTINUE ', 'cut', 'coupe', null, true, 'SUİTE', 'suiTe\n'];
  const blocs = [4, '4', 'bloc 4', 'block #4', '#4', 4.5, -2, 'quatre', null, true, 'BLOC 4', 'blo\u212a 4', '  4  ', '٤'];
  const textes = ['Ce qui se passe.', '  La mer.  ', '...', '…', '. … .', '', 'a'.repeat(700), coupeDans(600), 'Un rond } {', 'Il dit "non".', 3, null, 'Été 🌞 à la plage'];
  const plans = [];
  for (const [rang, nom] of noms.entries()) {
    plans.push({ add: [{ take: nom, seconds: secondes[rang % secondes.length] }] });
    plans.push({ add: [{ text: textes[rang % textes.length], seconds: secondes[(rang + 3) % secondes.length], link: liens[rang % liens.length], start: nom, end: noms[(rang + 5) % noms.length] }] });
  }
  for (const [rang, s] of secondes.entries()) plans.push({ say: 'Ok.', add: [{ text: 'La mer.', seconds: s, link: liens[rang % liens.length] }] });
  for (const [rang, b] of blocs.entries()) plans.push({ say: 'Voilà.', fill: [{ block: b, text: textes[rang % textes.length] }, 'bloc 3', null] });
  plans.push(
    { say: 'J’ai ajouté trois prises.', fill: [{ block: 4, text: 'Dans cette prise.' }], add: [{ text: 'Ce qui se passe.', seconds: 4, link: 'cut', start: 'prise 3', end: null }, { take: 'prise 9', seconds: 3 }] },
    { say: '  ' + 'b'.repeat(500), mood: 'calme', add: [{ text: 'x', camera: 'drone' }], fill: [{ block: 1, text: 'y', color: 'rouge' }] },
    { say: 'Ok', add: 'prise 3', fill: 4 },
    { add: { text: 'La mer.' } },
    { say: 4, add: 'prise 3' },
    { say: coupeDans(400) },
    { say: 'Trop.', add: Array.from({ length: 30 }, (_, rang) => ({ text: 'Plan ' + rang })) },
    { plan: { say: 'Dedans.' } },
    { note: 1 },
  );
  const reponses = [];
  for (const plan of plans) {
    const json = JSON.stringify(plan);
    reponses.push(json, JSON.stringify(plan, null, 2), 'Voici le plan :\n```json\n' + json + '\n```\nBonne création !');
  }
  const json = JSON.stringify(plans.at(-9));
  reponses.push(
    'D’accord. ' + json + ' Voilà ce que je propose.',
    'Je propose {trois plans} : ' + json,
    '{"note": 1} puis ' + json,
    json + '\n' + JSON.stringify({ say: 'Un autre.' }),
    'Plan : {"say": "Il dessine {une étoile} et \\"}\\".", "add": [{"text": "Un rond } {", "seconds": 2}]} Fin.',
    '{"say": "Ok", "add": [{"text": "La mer, au loin.", "seconds": 3,},],}',
    '{"say": "Ok", "add": [{"text": "a , ]", "seconds": 3 ,\n }\t,\r\n] ,}',
    '{"say": "Ok",}',
    // Coupées en route (max_tokens), à chaque dixième de leur longueur.
    ...[0.1, 0.3, 0.5, 0.7, 0.9, 0.99].map(part => json.slice(0, Math.floor(json.length * part))),
    // Des boucles de répétition : un plan qui ne se ferme jamais, ou se ferme après.
    '{"say": "Ok", "add": [' + '{"text": "La mer.", "seconds": 5}, '.repeat(200),
    '{"say": "Ok", "add": [' + '{"text": "La mer.", "seconds": 5}, '.repeat(40) + '{"text": "Fin."}]}',
    'La mer. '.repeat(300),
    '{'.repeat(70) + json,
    '{"a": '.repeat(70) + json,
    '{"say": "\\ud83c\\udfac et \\ud83c"}',
    '{"say": "x", "say": "y"}',
    '{"1": {"say": "un"}, "say": "deux"}',
    '{"say": 1e400}',
    '<think>{"say": "réflexion"}</think>' + json,
    '',
    'Je ne peux pas faire ça.',
    '```json\n```',
    '[1, 2, 3]',
    '{}',
    '{ say: "non" }',
    null,
    42,
    { say: 'Un objet, pas un texte.' },
  );
  return reponses;
}
