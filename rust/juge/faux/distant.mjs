// Faux fournisseur distant du juge : un service compatible OpenAI sur 127.0.0.1 (d'après tests/fixtures/fake-cloud.mjs
// et fake-anthropic.mjs), que les deux serveurs joignent par son adresse comme un vrai. Aucun appel ne sort de
// l'ordinateur, rien n'est payé. Il garde le corps exact de chaque requête (`journal/distant/NNNN.json`).
import http from 'node:http';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

/** Lance le faux fournisseur ; `{ adresse, fermer }`. */
export async function lancerDistant(journal) {
  const dossier = join(journal, 'distant');
  mkdirSync(dossier, { recursive: true });
  let recues = 0;
  const serveur = http.createServer(async (req, res) => {
    const morceaux = [];
    for await (const morceau of req) morceaux.push(morceau);
    const brut = Buffer.concat(morceaux).toString('utf8');
    recues += 1;
    writeFileSync(join(dossier, String(recues).padStart(4, '0') + '.json'), JSON.stringify({ methode: req.method, adresse: req.url, corps: brut }));
    if (req.headers.authorization !== 'Bearer cle-du-juge') {
      res.writeHead(401, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ error: { message: 'Clé refusée.' } }));
    }
    if (req.method === 'GET' && req.url.endsWith('/models')) {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ object: 'list', data: [{ id: 'juge-1', object: 'model' }, { id: 'juge-2', object: 'model' }] }));
    }
    if (req.method === 'POST' && req.url.endsWith('/chat/completions')) {
      const corps = JSON.parse(brut || '{}');
      const texte = 'Réponse du faux fournisseur.';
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
    fermer: () => new Promise(ok => serveur.close(ok)),
  };
}
