// Faux llama-server du juge (d'après tests/fixtures/fake-engine.mjs) : lancé par le relais `llama-server(.exe)`,
// avec les arguments que le serveur donne au vrai. Il ne charge aucun modèle. Il garde le corps exact de chaque
// requête reçue (`AXOLITHE_FAUX_JOURNAL/llama/NNNN.json` : { adresse, corps }), pour comparer au caractère près le
// texte que l'ancien et le nouveau serveur envoient au modèle.
import http from 'node:http';
import { mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { script, surveillerParent } from './commun.mjs';

const args = process.argv.slice(2);
if (args[0] === '--version') {
  // Comme llama-server le dit, sur sa sortie d'erreur.
  console.error('version: 1 (juge)\nbuilt with node');
  process.exit(0);
}
const arg = name => args[args.indexOf(name) + 1];
if (!args.includes('--offline') || arg('--host') !== '127.0.0.1') process.exit(2);
surveillerParent();
const cle = arg('--api-key');
const journal = process.env.AXOLITHE_FAUX_JOURNAL ? join(process.env.AXOLITHE_FAUX_JOURNAL, 'llama') : null;
if (journal) mkdirSync(journal, { recursive: true });
// Relancé sur le même journal (un serveur tué puis relancé) : la suite des numéros, jamais un fichier écrasé.
let recues = journal ? readdirSync(journal).length : 0;
console.log(`Modèle lancé : ${arg('-m')}`);
// Ce que llama.cpp dit de ses couches (`AXOLITHE_FAUX_COUCHES=33/33`) : le serveur y lit si le modèle est entier sur sa
// carte.
if (process.env.AXOLITHE_FAUX_COUCHES) console.error(`load_tensors: offloaded ${process.env.AXOLITHE_FAUX_COUCHES} layers to GPU`);

const evenement = valeur => `data: ${JSON.stringify(valeur)}\n\n`;

const serveur = http.createServer(async (req, res) => {
  // Joint comme un proxy (un service qui n'est pas sur cet ordinateur, rust/juge/coupures.mjs) : l'adresse arrive entière.
  req.url = req.url.replace(/^http:\/\/[^/]+/, '');
  if (req.url === '/health') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end('{"status":"ok"}');
  }
  if (req.headers.authorization !== `Bearer ${cle}`) {
    res.writeHead(401);
    return res.end();
  }
  // Donné comme un modèle en ligne (rust/juge/coupures.mjs) : la liste des siens.
  if (req.method === 'GET' && req.url === '/v1/models') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end('{"object":"list","data":[{"id":"juge"}]}');
  }
  const morceaux = [];
  for await (const morceau of req) morceaux.push(morceau);
  const brut = Buffer.concat(morceaux).toString('utf8');
  if (journal) {
    recues += 1;
    writeFileSync(join(journal, String(recues).padStart(4, '0') + '.json'), JSON.stringify({ adresse: req.url, corps: brut }));
  }
  const corps = JSON.parse(brut);
  if (req.url === '/v1/chat/completions/input_tokens' || req.url === '/tokenize') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ input_tokens: 321 }));
  }
  const reponse = 'Bonjour, je suis le faux modèle du juge.';
  if (corps.stream === false) {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ choices: [{ index: 0, message: { role: 'assistant', content: reponse }, finish_reason: 'stop' }] }));
  }
  res.writeHead(200, { 'Content-Type': 'text/event-stream' });
  // Ses vitesses dans chaque morceau, quand elles sont demandées (`timings_per_token`), comme llama.cpp : l'écriture
  // accélère un peu d'un mot à l'autre.
  const vitesses = mots =>
    corps.timings_per_token
      ? { timings: { prompt_n: 321, prompt_ms: 182.4, prompt_per_second: 1759.9, predicted_n: mots, predicted_ms: mots * 18, predicted_per_second: 52 + mots } }
      : {};
  res.write(evenement({ choices: [{ index: 0, delta: { reasoning_content: 'Je réfléchis. ' } }], ...vitesses(1) }));
  const joue = script(corps);
  if (joue.appel) {
    const appel = { index: 0, id: 'call_juge' + recues, type: 'function', function: { name: joue.appel.nom, arguments: joue.appel.arguments } };
    res.write(evenement({ choices: [{ index: 0, delta: { tool_calls: [appel] } }] }));
    res.write(evenement({ choices: [{ index: 0, delta: {}, finish_reason: 'tool_calls' }] }));
  } else if (joue.film) {
    const dire = content => res.write(evenement({ choices: [{ index: 0, delta: { content } }], ...vitesses(2) }));
    const { plans, mot, fin } = joue.film;
    if (fin === 'vide') dire('Je ne sais pas faire ce film.');
    else {
      dire('{"say":"Voilà le film.","fill":[],"add":[');
      for (let plan = 1; plan <= plans && !res.destroyed; plan++) {
        // Chaque plan en deux morceaux : à moitié écrit, il ne compte pas.
        dire(`${plan > 1 ? ',' : ''}{"text":"${mot} Plan ${plan}, une rue `);
        await new Promise(ok => setTimeout(ok, 400));
        dire('sous la pluie","seconds":3}');
      }
      if (fin === 'coupe') {
        dire(',{"text":"Un plan coupé au mil');
        await new Promise(ok => setTimeout(ok, 400));
        return res.destroy();
      }
      dire(fin === 'casse' ? ',{"text":"Un plan mal écrit","seconds":]}' : ']}');
    }
    res.write(evenement({ choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] }));
  } else if (joue.lent) {
    // Une réponse lente, mot à mot : de quoi couper la page ou le serveur au milieu.
    for (let mot = 0; mot < joue.lent && !res.destroyed; mot++) {
      res.write(evenement({ choices: [{ index: 0, delta: { content: `mot${mot} ` } }], ...vitesses(mot + 2) }));
      await new Promise(ok => setTimeout(ok, 250));
    }
    res.write(evenement({ choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] }));
  } else {
    res.write(evenement({ choices: [{ index: 0, delta: { content: joue.texte ?? reponse } }] }));
    res.write(evenement({ choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] }));
  }
  // Comme llama.cpp à la fin d'une réponse : l'usage, et ses vitesses (`timings`) dans le même morceau.
  res.write(
    evenement({
      choices: [],
      usage: { prompt_tokens: 321, completion_tokens: 9, total_tokens: 330 },
      timings: { cache_n: 0, prompt_n: 321, prompt_ms: 182.4, prompt_per_second: 1759.9, predicted_n: 9, predicted_ms: 155.2, predicted_per_second: 58 },
    }),
  );
  res.end('data: [DONE]\n\n');
});
serveur.listen(Number(arg('--port')), '127.0.0.1');

