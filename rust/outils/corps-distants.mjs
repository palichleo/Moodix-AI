// Ce que l'ancien serveur envoie aux fournisseurs distants, capturé sur 127.0.0.1 : le corps exact, l'adresse et les
// en-têtes utiles de chaque requête, pour des demandes qui couvrent les outils, les images, la réflexion, les appels
// passés, les réponses longues, les demandes brèves et les formes allégées. Le fichier écrit est relu par les essais
// de moodix-agent (distants/essais_corps.rs), qui envoient les mêmes demandes par le code Rust et comparent au
// caractère près. Aucun appel ne sort de cet ordinateur.
//
//   node rust/outils/corps-distants.mjs <dossier de @anthropic-ai/sdk> [fichier écrit]
//
// La bibliothèque de Claude n'est pas dans le dépôt : donnez le dossier d'une copie installée (lue, jamais écrite),
// par exemple <dossier de Moodix>/node_modules/@anthropic-ai/sdk.

import http from 'node:http';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const [sdk, sortie = resolve(import.meta.dirname, '..', 'crates', 'moodix-agent', 'src', 'distants', 'essais', 'corps-anciens.json')] =
  process.argv.slice(2);
if (!sdk) {
  console.error('Donnez le dossier de @anthropic-ai/sdk.');
  process.exit(2);
}
const racine = resolve(import.meta.dirname, '..', '..');
const lib = nom => import(pathToFileURL(join(racine, 'lib', nom)).href);
const { remoteRequest } = await lib('chat-model.mjs');
const { ChatGPTAccount } = await lib('chatgpt.mjs');
const { ClaudeAccess } = await lib('claude.mjs');

// Le faux fournisseur : il garde chaque requête et répond comme un vrai, par chemin. Les mêmes règles sont écrites
// dans l'essai Rust.
const recues = [];
const ENTETES = ['content-type', 'authorization', 'accept', 'anthropic-version', 'anthropic-beta'];
const faux = http.createServer(async (req, res) => {
  const morceaux = [];
  for await (const morceau of req) morceaux.push(morceau);
  const brut = Buffer.concat(morceaux).toString('utf8');
  const entetes = Object.fromEntries(ENTETES.filter(nom => req.headers[nom] !== undefined).map(nom => [nom, req.headers[nom]]));
  recues.push({ methode: req.method, chemin: req.url, entetes, corps: brut });
  const corps = brut ? JSON.parse(brut) : {};
  const json = (valeur, statut = 200) => {
    res.writeHead(statut, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(valeur));
  };
  const sse = evenements => {
    res.writeHead(200, { 'Content-Type': 'text/event-stream' });
    for (const [nom, valeur] of evenements) res.write(`${nom ? `event: ${nom}\n` : ''}data: ${typeof valeur === 'string' ? valeur : JSON.stringify(valeur)}\n\n`);
    res.end();
  };
  if (req.url.startsWith('/compatible/')) {
    if (corps.model === 'refuse-champs' && 'temperature' in corps) return json({ message: 'Extra inputs are not permitted' }, 422);
    if (corps.model === 'refuse-force' && 'reasoning' in corps) return json({ error: { message: 'Provider returned error' } }, 400);
    if (!corps.stream) return json({ choices: [{ index: 0, message: { role: 'assistant', content: 'Bonjour' }, finish_reason: 'stop' }] });
    return sse([
      [null, { choices: [{ index: 0, delta: { content: 'Bonjour' } }] }],
      [null, { choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] }],
      [null, '[DONE]'],
    ]);
  }
  if (req.url.startsWith('/chatgpt/')) {
    if (corps.model === 'refuse-resume' && corps.reasoning?.summary)
      return json({ error: { message: 'Unsupported parameter: reasoning.summary' } }, 400);
    return sse([
      ['response.output_text.delta', { type: 'response.output_text.delta', delta: 'Bonjour' }],
      ['response.completed', { type: 'response.completed', response: { usage: { input_tokens: 3, output_tokens: 1 } } }],
    ]);
  }
  if (req.url.startsWith('/anthropic/')) {
    return sse([
      ['message_start', { type: 'message_start', message: { id: 'msg_1', type: 'message', role: 'assistant', content: [], model: corps.model, usage: { input_tokens: 3, output_tokens: 1 } } }],
      ['content_block_start', { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } }],
      ['content_block_delta', { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'Bonjour' } }],
      ['content_block_stop', { type: 'content_block_stop', index: 0 }],
      ['message_delta', { type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 2 } }],
      ['message_stop', { type: 'message_stop' }],
    ]);
  }
  json({ error: { message: 'inconnu' } }, 404);
});
await new Promise(ok => faux.listen(0, '127.0.0.1', ok));
const base = `http://127.0.0.1:${faux.address().port}`;

// ——— Les demandes : ce que chatPayload fait, avec ce qui rend un texte difficile à recopier ———

const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl6rLkAAAAASUVORK5CYII=';
const JPEG = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4n';
const consigne =
  'Tu es Moodix AI, l’assistant créatif de Moodix. Réponds en français, avec des phrases courtes.\n\n' +
  '« Une image » se crée avec create_image ; une vidéo avec create_video — jamais les deux à la fois.\n' +
  'Caractères à recopier tels quels : é è ê à ù ç œ Œ ß ñ 日本語 🙂 👩‍🎨     \u0007 \t "guillemets" \\ / </script> ’ « » … — –';
const outils = [
  {
    type: 'function',
    function: {
      name: 'create_image',
      description: 'Crée une image (ou une série, jusqu’à 20) à partir d’un prompt en anglais. « Prompt » : la scène entière.',
      parameters: {
        type: 'object',
        properties: {
          prompt: { type: 'string', description: 'La scène, en anglais, trois à six phrases.' },
          count: { type: 'integer', minimum: 1, maximum: 20 },
          aspect: { type: 'string', enum: ['16:9', '1:1', '9:16'] },
          references: { type: 'array', items: { type: 'object', properties: { ref: { type: 'integer' } }, required: ['ref'] } },
        },
        required: ['prompt'],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'local_read_output',
      description: 'Regarde une prise par son numéro.',
      parameters: { type: 'object', properties: { take: { type: 'integer' } }, required: ['take'] },
    },
  },
  { type: 'function', function: { name: 'sans_parametres', description: 'Un outil sans schéma.' } },
];
const longue = ('La lumière du soir glisse sur l’eau ; un bateau rouge traverse la baie. ' + '🙂 é ’ « » ').repeat(60);
const appel = (id, nom, args) => ({ id, type: 'function', function: { name: nom, arguments: args } });
const conversation = [
  { role: 'system', content: consigne },
  { role: 'user', content: 'Bonjour ! Crée un bateau rouge, s’il te plaît.' },
  {
    role: 'assistant',
    content: 'Je le crée.',
    reasoning_content: 'L’utilisateur veut une image : create_image.',
    tool_calls: [appel('call_1', 'create_image', '{"prompt":"A red boat crossing a calm bay at dawn","count":1}')],
  },
  { role: 'tool', tool_call_id: 'call_1', content: '{"status":"success","take":3,"prompt":"A red boat"}' },
  { role: 'assistant', content: 'Voici la prise 3.' },
  {
    role: 'user',
    content: [
      { type: 'text', text: 'Regarde celle-ci et celle-là :' },
      { type: 'image_url', image_url: { url: PNG } },
      { type: 'image_url', image_url: { url: JPEG } },
      { type: 'image_url', image_url: { url: 'https://example.com/photo.webp' } },
      { type: 'text', text: '   ' },
    ],
  },
  {
    role: 'assistant',
    content: '',
    tool_calls: [appel('call_2', 'local_read_output', '{"take":3}')],
  },
  { role: 'tool', tool_call_id: 'call_2', content: '{"status":"error","error":"La prise 3 n’existe plus."}' },
  { role: 'user', internal: true, content: [{ type: 'text', text: 'Voici la copie de la prise.' }] },
  { role: 'system', content: 'Note de Moodix : la prise 3 est dans la corbeille.' },
  { role: 'assistant', content: longue },
  { role: 'user', content: 'Anime-la maintenant, en 5 s.' },
];
const reglages = {
  stream: true,
  stream_options: { include_usage: true },
  temperature: 0.7,
  top_p: 0.95,
  top_k: 20,
  max_tokens: 4096,
  reasoning_format: 'deepseek',
  chat_template_kwargs: { enable_thinking: true },
  tools: outils,
  tool_choice: 'auto',
  parallel_tool_calls: false,
};
const corps = (messages, extra = {}) => ({ messages, ...reglages, ...extra });
const simple = [{ role: 'user', content: 'Bonjour, qui es-tu ?' }];
const appelsBizarres = [
  { role: 'system', content: 'S' },
  { role: 'user', content: 'x' },
  {
    role: 'assistant',
    content: [{ type: 'text', text: 'Partie un' }, { type: 'image_url', image_url: { url: PNG } }, { type: 'text', text: 'Partie deux' }],
    tool_calls: [
      appel('functions_create_image_0', 'create_image', '{"b":1,"2":"deux","a":{"10":0,"1":1}}'),
      appel('call_vide', 'sans_parametres', ''),
      appel('call_casse', 'create_image', '{"prompt": "coupé'),
    ],
  },
  { role: 'tool', tool_call_id: 'functions_create_image_0', content: '' },
  { role: 'tool', tool_call_id: 'call_vide', content: [{ type: 'text', text: 'ligne 1' }, { type: 'text', text: 'ligne 2' }] },
  { role: 'tool', tool_call_id: 'call_casse', content: 'Appel de fonction invalide.' },
];
const titre = {
  messages: [
    { role: 'system', content: 'You name conversations.' },
    { role: 'user', content: 'Un renard court dans la neige' },
  ],
  stream: false,
  max_tokens: 40,
  temperature: 0.2,
  reasoning_format: 'deepseek',
  chat_template_kwargs: { enable_thinking: false },
};

const cas = [];
const compatible = (nom, connexion, entree, { breve = false, niveau = 0 } = {}) =>
  cas.push({ nom, fournisseur: 'compatible', connexion, entree, breve, niveau });
const chatgpt = (nom, reglage, entree, { breve = false } = {}) => cas.push({ nom, fournisseur: 'chatgpt', reglage, entree, breve });
const claude = (nom, reglage, entree, { breve = false } = {}) => cas.push({ nom, fournisseur: 'claude', reglage, entree, breve });

const service = (preset, model, effort = '') => ({ preset, model, key: 'cle-du-juge-0123456789', effort });
for (const preset of ['custom', 'openrouter', 'openai', 'mistral', 'ollama']) {
  compatible(`${preset} · conversation entière`, service(preset, 'modele-x', 'high'), corps(conversation));
  compatible(`${preset} · demande brève`, service(preset, 'modele-x', 'high'), titre, { breve: true });
}
compatible('openrouter · réflexion coupée', service('openrouter', 'm', 'high'), corps(simple, { chat_template_kwargs: { enable_thinking: false } }));
compatible('openrouter · sans force', service('openrouter', 'm'), corps(simple));
compatible('custom · sans clé', { ...service('custom', 'm'), key: '' }, corps(simple, { stream: false }));
compatible('custom · appels bizarres', service('custom', 'm'), corps(appelsBizarres));
compatible('custom · champs refusés, deux formes', service('custom', 'refuse-champs', 'high'), corps(conversation));
compatible('openrouter · force refusée, trois formes', service('openrouter', 'refuse-force', 'high'), corps(simple));
compatible('openrouter · forme légère gardée', service('openrouter', 'm', 'high'), corps(conversation), { niveau: 2 });
compatible('custom · niveau 1 gardé', service('custom', 'm'), corps(simple), { niveau: 1 });

chatgpt('chatgpt · conversation entière', { model: 'gpt-x', effort: 'high', quick: 'minimal' }, corps(conversation));
chatgpt('chatgpt · réflexion coupée', { model: 'gpt-x', effort: 'high', quick: 'minimal' }, corps(simple, { chat_template_kwargs: { enable_thinking: false } }));
chatgpt('chatgpt · réflexion coupée sans force connue', { model: 'gpt-x', effort: 'high', quick: '' }, corps(simple, { chat_template_kwargs: { enable_thinking: false } }));
chatgpt('chatgpt · demande brève', { model: 'gpt-x', effort: 'high', quick: 'low' }, titre, { breve: true });
chatgpt('chatgpt · sans outils ni force', { model: 'gpt-x', effort: '', quick: '' }, { messages: simple, stream: true });
chatgpt('chatgpt · appels bizarres', { model: 'gpt-x', effort: 'low', quick: '' }, corps(appelsBizarres));
chatgpt('chatgpt · résumé refusé', { model: 'refuse-resume', effort: 'high', quick: '' }, corps(conversation));
chatgpt('chatgpt · non diffusé', { model: 'gpt-x', effort: 'medium', quick: '' }, corps(simple, { stream: false }));

for (const model of ['claude-opus-5-5', 'claude-haiku-5-5'])
  claude(`${model} · conversation entière`, { model, effort: 'high', quick: '' }, corps(conversation));
claude('claude · réflexion coupée', { model: 'claude-sonnet-5-5', effort: 'max', quick: 'medium' }, corps(simple, { chat_template_kwargs: { enable_thinking: false } }));
claude('claude · force inconnue', { model: 'claude-fable-5-2', effort: 'énorme', quick: '' }, corps(simple));
claude('claude · demande brève', { model: 'claude-opus-5-5', effort: 'high', quick: '' }, titre, { breve: true });
claude('claude · non diffusé', { model: 'claude-haiku-5-5', effort: 'low', quick: '' }, corps(conversation, { stream: false }));
claude('claude · appels bizarres', { model: 'claude-haiku-5-5', effort: 'low', quick: '' }, corps(appelsBizarres));
claude('claude · commence par Moodix', { model: 'claude-haiku-5-5', effort: 'low', quick: '' }, corps([{ role: 'assistant', content: 'Bonjour' }, { role: 'user', content: 'Salut' }]));

// ——— L'ancien code, contre le faux fournisseur ———

const dossier = mkdtempSync(join(tmpdir(), 'moodix-corps-distants-'));
writeFileSync(join(dossier, 'chatgpt-account.json'), JSON.stringify({ access_token: 'jeton-du-juge', expires_at: Date.now() + 3_600_000 }));
const compte = new ChatGPTAccount({ dataDir: dossier, api: `${base}/chatgpt/v1`, issuer: `${base}/chatgpt` });
// La racine que lit ClaudeAccess.status() : le package.json et node_modules à côté de la bibliothèque.
const racineSdk = dirname(dirname(dirname(resolve(sdk))));
const claudeAcces = new ClaudeAccess({
  root: racineSdk,
  baseURL: `${base}/anthropic`,
  load: () => import(pathToFileURL(join(resolve(sdk), 'index.mjs')).href),
});

async function vider(reponse) {
  if (reponse.body) for await (const _ of reponse.body);
}
const resultats = [];
for (const un of cas) {
  const avant = recues.length;
  try {
    if (un.fournisseur === 'compatible') {
      const connexion = { ...un.connexion, baseUrl: `${base}/compatible/v1` };
      await vider(await remoteRequest(connexion, structuredClone(un.entree), { level: un.niveau, brief: un.breve }));
    } else if (un.fournisseur === 'chatgpt') {
      await vider(await compte.respond(structuredClone(un.entree), { ...un.reglage, brief: un.breve }));
    } else {
      await vider(
        await claudeAcces.respond(structuredClone(un.entree), { ...un.reglage, key: 'cle-du-juge-0123456789', brief: un.breve }),
      );
    }
  } catch (erreur) {
    console.error(`${un.nom} : ${erreur.message}`);
    process.exitCode = 1;
  }
  resultats.push({ ...un, envoyes: recues.slice(avant) });
}
faux.close();
rmSync(dossier, { recursive: true, force: true });
writeFileSync(sortie, JSON.stringify(resultats, null, 1) + '\n');
console.log(`${resultats.length} demandes, ${recues.length} requêtes capturées → ${sortie}`);
