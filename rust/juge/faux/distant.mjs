// Faux fournisseur distant du juge sur 127.0.0.1 (d'après tests/fixtures/fake-cloud.mjs et fake-anthropic.mjs) : un
// service compatible OpenAI sous /v1, l'API Messages de Claude sous /anthropic (ce que l'ancien serveur vise par ses
// options et le nouveau par MOODIX_FOURNISSEURS, compilation de mise au point), que les deux serveurs joignent comme un vrai. Aucun appel ne sort de
// l'ordinateur, rien n'est payé. Il garde le corps exact de chaque requête (`journal/distant/NNNN.json`).
import http from 'node:http';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { script } from './commun.mjs';

/**
 * Lance le faux fournisseur ; `{ adresse, base, fermer }`. Une seule adresse pour tous les services distants
 * (`MOODIX_FOURNISSEURS`) : `/openrouter` et `/runware` passent aux faux services de création cloud (`cloud`, leur
 * adresse, faux/cloud.mjs) quand le scénario les demande.
 */
export async function lancerDistant(journal, { cloud = null } = {}) {
  const dossier = join(journal, 'distant');
  mkdirSync(dossier, { recursive: true });
  let recues = 0;
  const serveur = http.createServer(async (req, res) => {
    const morceaux = [];
    for await (const morceau of req) morceaux.push(morceau);
    if (cloud && /^\/(openrouter|runware)\//.test(req.url)) return relayer(cloud, req, res, Buffer.concat(morceaux));
    const brut = Buffer.concat(morceaux).toString('utf8');
    recues += 1;
    writeFileSync(join(dossier, String(recues).padStart(4, '0') + '.json'), JSON.stringify({ methode: req.method, adresse: req.url, corps: brut }));
    if (req.headers.authorization !== 'Bearer cle-du-juge') {
      res.writeHead(401, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ error: { message: 'Clé refusée.' } }));
    }
    if (req.url.startsWith('/anthropic/')) return claude(req, res, brut);
    if (req.method === 'GET' && req.url.endsWith('/models')) {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ object: 'list', data: [{ id: 'juge-1', object: 'model' }, { id: 'juge-2', object: 'model' }] }));
    }
    if (req.method === 'POST' && req.url.endsWith('/chat/completions')) {
      const corps = JSON.parse(brut || '{}');
      const texte = 'Réponse du faux fournisseur.';
      // Le même jeu que le faux llama-server : un appel d'outil lu dans les mots de l'utilisateur.
      const joue = script(corps);
      if (corps.stream && joue.appel) {
        res.writeHead(200, { 'Content-Type': 'text/event-stream' });
        const appel = { index: 0, id: 'call_juge' + recues, type: 'function', function: { name: joue.appel.nom, arguments: joue.appel.arguments } };
        res.write(`data: ${JSON.stringify({ choices: [{ index: 0, delta: { tool_calls: [appel] } }] })}\n\n`);
        res.write(`data: ${JSON.stringify({ choices: [{ index: 0, delta: {}, finish_reason: 'tool_calls' }], usage: { prompt_tokens: 12, completion_tokens: 4 } })}\n\n`);
        return res.end('data: [DONE]\n\n');
      }
      if (corps.stream) {
        res.writeHead(200, { 'Content-Type': 'text/event-stream' });
        res.write(`data: ${JSON.stringify({ choices: [{ index: 0, delta: { content: texte } }] })}\n\n`);
        res.write(`data: ${JSON.stringify({ choices: [{ index: 0, delta: {}, finish_reason: 'stop' }], usage: { prompt_tokens: 12, completion_tokens: 4 } })}\n\n`);
        return res.end('data: [DONE]\n\n');
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ choices: [{ index: 0, message: { role: 'assistant', content: texte }, finish_reason: 'stop' }] }));
    }
    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end('{"error":{"message":"inconnu"}}');
  });
  await new Promise(ok => serveur.listen(0, '127.0.0.1', ok));
  return {
    adresse: `http://127.0.0.1:${serveur.address().port}/v1`,
    base: `http://127.0.0.1:${serveur.address().port}`,
    fermer: () => new Promise(ok => serveur.close(ok)),
  };
}

/** L'API Messages et l'API Models de Claude, comme Moodix les lit. */
function claude(req, res, brut) {
  const json = (valeur, statut = 200) => {
    res.writeHead(statut, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(valeur));
  };
  if (req.url.startsWith('/anthropic/v1/models'))
    return json({
      data: [
        {
          type: 'model',
          id: 'claude-opus-5-5',
          display_name: 'Claude Opus 5.5',
          max_input_tokens: 1000000,
          capabilities: { thinking: { types: { adaptive: { supported: true } } }, image_input: { supported: true } },
        },
      ],
      has_more: false,
    });
  if (req.url.startsWith('/anthropic/v1/messages')) {
    const corps = JSON.parse(brut || '{}');
    res.writeHead(200, { 'Content-Type': 'text/event-stream' });
    for (const evenement of [
      { type: 'message_start', message: { id: 'msg_1', type: 'message', role: 'assistant', content: [], model: corps.model, usage: { input_tokens: 12, output_tokens: 1 } } },
      { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
      { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'Réponse du faux fournisseur.' } },
      { type: 'content_block_stop', index: 0 },
      { type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 4 } },
      { type: 'message_stop' },
    ])
      res.write(`event: ${evenement.type}\ndata: ${JSON.stringify(evenement)}\n\n`);
    return res.end();
  }
  json({ type: 'error', error: { type: 'not_found_error', message: 'Not found' } }, 404);
}

/** Une demande passée telle quelle aux faux services de création cloud, leur réponse rendue telle quelle. */
async function relayer(cloud, req, res, corps) {
  const reponse = await fetch(cloud + req.url, {
    method: req.method,
    headers: Object.fromEntries(Object.entries(req.headers).filter(([nom]) => !['host', 'connection', 'content-length'].includes(nom))),
    ...(corps.length ? { body: corps } : {}),
    redirect: 'manual',
  });
  const octets = Buffer.from(await reponse.arrayBuffer());
  res.writeHead(reponse.status, { 'Content-Type': reponse.headers.get('content-type') ?? 'application/octet-stream' });
  res.end(octets);
}
