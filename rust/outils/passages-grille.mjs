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
  return cas;
}
