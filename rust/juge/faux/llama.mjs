// Faux llama-server du juge (d'après tests/fixtures/fake-engine.mjs) : lancé par le relais `llama-server(.exe)`,
// avec les arguments que le serveur donne au vrai. Il ne charge aucun modèle. Il garde le corps exact de chaque
// requête reçue (`MOODIX_FAUX_JOURNAL/llama/NNNN.json` : { adresse, corps }), pour comparer au caractère près le
// texte que l'ancien et le nouveau serveur envoient au modèle.
import http from 'node:http';
import { mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { surveillerParent } from './commun.mjs';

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
const journal = process.env.MOODIX_FAUX_JOURNAL ? join(process.env.MOODIX_FAUX_JOURNAL, 'llama') : null;
if (journal) mkdirSync(journal, { recursive: true });
// Relancé sur le même journal (un serveur tué puis relancé) : la suite des numéros, jamais un fichier écrasé.
let recues = journal ? readdirSync(journal).length : 0;
console.log(`Modèle lancé : ${arg('-m')}`);

const evenement = valeur => `data: ${JSON.stringify(valeur)}\n\n`;

const serveur = http.createServer(async (req, res) => {
  if (req.url === '/health') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end('{"status":"ok"}');
  }
  if (req.headers.authorization !== `Bearer ${cle}`) {
    res.writeHead(401);
    return res.end();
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
  res.write(evenement({ choices: [{ index: 0, delta: { reasoning_content: 'Je réfléchis. ' } }] }));
  const joue = script(corps);
  if (joue.appel) {
    const appel = { index: 0, id: 'call_juge' + recues, type: 'function', function: { name: joue.appel.nom, arguments: joue.appel.arguments } };
    res.write(evenement({ choices: [{ index: 0, delta: { tool_calls: [appel] } }] }));
    res.write(evenement({ choices: [{ index: 0, delta: {}, finish_reason: 'tool_calls' }] }));
  } else if (joue.lent) {
    // Une réponse lente, mot à mot : de quoi couper la page ou le serveur au milieu.
    for (let mot = 0; mot < joue.lent && !res.destroyed; mot++) {
      res.write(evenement({ choices: [{ index: 0, delta: { content: `mot${mot} ` } }] }));
      await new Promise(ok => setTimeout(ok, 250));
    }
    res.write(evenement({ choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] }));
  } else {
    res.write(evenement({ choices: [{ index: 0, delta: { content: joue.texte ?? reponse } }] }));
    res.write(evenement({ choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] }));
  }
  res.write(evenement({ choices: [], usage: { prompt_tokens: 321, completion_tokens: 9, total_tokens: 330 } }));
  res.end('data: [DONE]\n\n');
});
serveur.listen(Number(arg('--port')), '127.0.0.1');

/**
 * Ce que le faux modèle joue, lu dans les mots de l'utilisateur (la boucle de l'agent, rust/juge/boucle.mjs) :
 * `{{appel:nom:{json}}}` le fait appeler cet outil s'il lui est offert, `{{appelxN:…}}` N fois de suite (chaque refus
 * renvoyé appelle encore) ; après le résultat d'un outil, il dit l'avoir lu. Sans marque : sa réponse habituelle.
 */
function script(corps) {
  const messages = Array.isArray(corps.messages) ? corps.messages : [];
  const mots = message =>
    typeof message?.content === 'string'
      ? message.content
      : (message?.content ?? []).filter(part => part?.type === 'text').map(part => part.text).join('\n');
  const rang = messages.findLastIndex(message => message?.role === 'user' && !/^(Copie|Planche|Référence)/.test(mots(message)));
  const dit = rang >= 0 ? mots(messages[rang]) : '';
  const marque = /\{\{appel(?:x(\d+))?:([a-z_]+):(\{.*?\})\}\}/s.exec(dit);
  const resultats = messages.slice(rang + 1).filter(message => message?.role === 'tool').length;
  const offerts = (corps.tools ?? []).map(outil => outil?.function?.name);
  if (marque && offerts.includes(marque[2]) && resultats < Number(marque[1] ?? 1))
    return { appel: { nom: marque[2], arguments: marque[3] } };
  if (messages.at(-1)?.role === 'tool') return { texte: 'Résultat lu : ' + String(messages.at(-1).content).slice(0, 60) };
  const lent = /\{\{lent:(\d+)\}\}/.exec(dit);
  if (lent) return { lent: Number(lent[1]) };
  return {};
}
