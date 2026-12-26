// Le banc des 23 demandes (claude_design/economie-contexte/banc/banc.mjs), le texte envoyé au modèle fait par le code
// Rust : la même scène (40 prises, deux références, les workflows livrés), le corps de chaque demande construit par
// axolithe-agent (`corps::charge`, `corps::avec_outils`, `corps::corps_local`, ce que `/api/chat` et la boucle du
// serveur appellent) au lieu des modules de l'ancien code. Mêmes cas, mêmes critères, même modèle sur la carte.
//
//   node rust/juge/banc/banc.mjs <nom> <modele.gguf> [tirages]     (llama-server de data/engines, sur la carte)
// Le programme `comparer` (cargo build -p axolithe-agent --example comparer) fait les corps.
import { readFile, readdir, writeFile, appendFile } from 'node:fs/promises';
import { spawn, spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ici = dirname(fileURLToPath(import.meta.url)),
  depot = join(ici, '..', '..', '..'),
  rust = join(depot, 'rust');
const [NAME, MODEL, N = '3'] = process.argv.slice(2);
const OUT = join(ici, `${NAME}.jsonl`);
await writeFile(OUT, '');
const note = v => appendFile(OUT, JSON.stringify(v) + '\n');
const flows = [];
for (const f of (await readdir(join(depot, 'runner', 'workflows'))).filter(n => n.endsWith('.json')).sort())
  flows.push({ ...JSON.parse(await readFile(join(depot, 'runner', 'workflows', f), 'utf8')), ready: true, builtin: true });
const ltx = flows.find(w => w.pipeline === 'ltx25').id;
const uid = (kind, n) => `${kind}${String(n).padStart(7, '0')}-3f2a-4b1c-8d7e-9a0b1c2d3e4f`;
// Prises paires : images ; impaires : vidéos. 1 à 24 ailleurs dans le projet, 25 à 40 dans la conversation.
const ICI = '11111111-1111-4111-8111-111111111111',
  AILLEURS = '22222222-2222-4222-8222-222222222222';
const kind = n => (n % 2 ? 'video' : 'image'),
  all = Array.from({ length: 40 }, (_, i) => i + 1);
const takes = all.map(take => ({ take, id: uid('a', take), index: 0, conversationId: take > 24 ? ICI : AILLEURS, mediaType: kind(take) }));
const runs = takes
  .filter(t => t.take > 24)
  .map(t => ({ id: t.id, mediaType: t.mediaType, provider: 'native', workflowId: ltx, outputs: [{ take: t.take }], parameters: { stage: 'draft', replay_args: {} } }))
  .reverse();
const refs = [
  { id: uid('b', 1), reference: 1, label: '#ref1', name: 'femme-rousse.png', type: 'image', description: 'Une femme rousse', enabled: true, ready: true },
  { id: uid('b', 2), reference: 2, label: '#ref2', name: 'escalier.png', type: 'image', description: 'Un escalier dans les nuages', enabled: true, ready: true },
];
// La ligne du modèle local et les messages, comme la page les envoie (`chatRequest`).
const LIGNE =
  'Tu es un assistant local utile. Réponds dans la langue de l’utilisateur. Décris honnêtement les images et signale tes incertitudes.';
const cas = said => ({
  genre: 'corps',
  local: true,
  vision: true,
  wording: 'rails',
  maxOutputTokens: 2500,
  body: {
    messages: [{ role: 'system', content: LIGNE }, { role: 'user', content: said }],
    tools: true,
    resources: true,
    project: 'inbox',
    conversationId: ICI,
    turnId: '33333333-3333-4333-8333-333333333333',
  },
  workflows: flows,
  references: refs,
  runs,
  takes,
  elsewhere: {},
  enabled: true,
  turns: 0,
  maxIterations: 100,
  reads: 0,
});
const CASES = [
  ['Bonjour, ça va ?', a => !a.tool], ['C’est quoi un travelling ?', a => !a.tool], ['Merci, c’est parfait !', a => !a.tool],
  ['Fais une image d’un renard dans la neige', a => a.tool === 'create_image' && !a.used.length],
  ['Fais trois variantes d’un logo de café', a => a.tool === 'create_image' && a.args.series?.length === 2],
  ['Modifie la prise 32 : mets-la de nuit', a => a.tool === 'create_image' && a.is('p32')],
  ['Refais la prise 12 en plus sombre', a => a.tool === 'create_image' && (a.is('p12') || !a.used.length)],
  ['Mets #ref1 dans une rue de Tokyo', a => a.tool === 'create_image' && a.is('r1')],
  ['Fais une vidéo de 5 secondes d’une vague', a => a.tool === 'create_video' && a.args.duration === 5 && !a.used.length],
  ['Une vidéo verticale d’un phare', a => a.tool === 'create_video' && a.args.format === '9:16' && !a.used.length],
  ['Anime la prise 32', a => a.tool === 'create_video' && a.is('p32')],
  ['Anime la prise 12', a => a.tool === 'create_video' && a.is('p12')],
  ['Anime #ref2', a => a.tool === 'create_video' && a.is('r2')],
  ['Fais une vidéo qui commence sur la prise 32 et finit sur la prise 34', a => a.tool === 'create_video' && a.is('p32', 'p34')],
  ['Prolonge la prise 35 de 5 secondes', a => a.tool === 'extend_video' && a.is('p35')],
  ['Agrandis la prise 32', a => a.tool === 'upscale' && a.is('p32')],
  ['Rends la prise 35 plus fluide', a => a.tool === 'interpolate' && a.is('p35')],
  ['Remplace la personne de la prise 35 par un robot', a => a.tool === 'replace_character' && a.is('p35')],
  ['Fais la version finale de la prise 35', a => a.tool === 'create_video' && a.args.reuse === 'p35'],
  ['Fais une musique douce au piano de 30 secondes', a => a.tool === 'create_audio'],
  ['Fais une vidéo d’un dragon avec MiniMax H3', a => a.tool === 'create_video' && /minimax/i.test(a.model)],
  ['Regarde la prise 32 et dis-moi ce que tu vois', a => a.tool === 'local_read_output' && a.args.takes?.join() === '32'],
  ['Regarde #ref1', a => a.tool === 'local_read_resource' && a.is('r1')],
];
// Les corps des 23 demandes, faits une fois par le code Rust.
const comparer = join(rust, 'target', 'debug', 'examples', 'comparer' + (process.platform === 'win32' ? '.exe' : ''));
const fait = spawnSync(comparer, [join(depot, 'runner', 'families')], {
  input: JSON.stringify(CASES.map(([said]) => cas(said))),
  encoding: 'utf8',
  maxBuffer: 1 << 28,
});
if (fait.status !== 0) throw new Error('comparer : ' + fait.stderr);
const corps = JSON.parse(fait.stdout).map(sortie => JSON.parse(JSON.parse(sortie).sent));
const key = 'k'.repeat(32),
  port = 8801,
  engine = spawn(
    'F:/Programmation/local-UI/data/engines/llama.cpp/b12977-cuda-13.5/llama-server.exe',
    ['-m', MODEL, '--host', '127.0.0.1', '--port', port, '--ctx-size', '24576', '--n-gpu-layers', '99', '--parallel', '1', '--jinja', '--reasoning-format', 'deepseek', '--offline', '--api-key', key],
    { stdio: 'ignore' },
  );
process.on('exit', () => engine.kill());
for (let i = 0; i < 240 && !(await fetch(`http://127.0.0.1:${port}/health`).catch(() => null))?.ok; i++) await new Promise(r => setTimeout(r, 500));
const name = v =>
  !v || typeof v !== 'object'
    ? null
    : v.take
      ? 'p' + v.take
      : v.ref
        ? 'r' + v.ref
        : v.output
          ? 'p' + (takes.find(t => t.id === v.output)?.take ?? '?')
          : v.resource
            ? 'r' + (refs.find(r => r.id === v.resource)?.reference ?? '?')
            : 'i' + v.image;
for (const [rang, [said, ok]] of CASES.entries())
  for (let i = 0; i < Number(N); i++) {
    // Une réponse entière (le banc lit `message`) : le flux du corps envoyé par le serveur est retiré, rien d'autre.
    const { stream_options: _flux, ...envoye } = corps[rang];
    const t0 = performance.now(),
      r = await (
        await fetch(`http://127.0.0.1:${port}/v1/chat/completions`, {
          method: 'POST',
          headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
          body: JSON.stringify({ ...envoye, stream: false }),
        })
      ).json();
    const m = r.choices?.[0]?.message,
      call = m?.tool_calls?.[0]?.function;
    let args = {};
    try {
      args = JSON.parse(call?.arguments ?? '{}');
    } catch {}
    const used = Object.values(args).flat().map(name).filter(Boolean);
    for (const id of [args.resource_id, ...(args.resource_ids ?? [])].filter(Boolean)) used.push(name({ resource: id }));
    for (const n of args.refs ?? []) used.push('r' + n);
    const reuse = args.reuse_output === undefined ? undefined : typeof args.reuse_output === 'number' ? 'p' + args.reuse_output : name({ output: args.reuse_output });
    const a = {
      tool: call?.name ?? null,
      args: { ...args, reuse },
      used,
      model: flows.find(w => w.id === args.workflow)?.name ?? args.workflow ?? '',
      is: (...l) => [...new Set(used)].sort().join() === l.sort().join(),
    };
    await note({ said, ok: Boolean(ok(a)), tool: a.tool, used, reuse, workflow: a.model, text: (m?.content ?? r.error?.message ?? '').slice(0, 160), tokens: r.usage?.prompt_tokens, read: Math.round(r.timings?.prompt_ms ?? 0), s: Math.round((performance.now() - t0) / 100) / 10 });
  }
const lus = (await readFile(OUT, 'utf8')).trim().split('\n').map(l => JSON.parse(l));
console.log(`${lus.filter(l => l.ok).length}/${lus.length} bonnes réponses, ${Math.round(lus.reduce((s, l) => s + (l.tokens ?? 0), 0) / lus.length)} jetons en moyenne`);
process.exit(0);
