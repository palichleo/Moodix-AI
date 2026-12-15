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
  return cas;
}
