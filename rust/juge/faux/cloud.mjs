// Les faux services de création cloud du juge : ceux des essais de l'ancien serveur (tests/fixtures/fake-cloud.mjs,
// OpenRouter et Runware, leurs catalogues), sur 127.0.0.1, derrière une seule adresse comme le faux fournisseur des
// modèles de chat distants (`AXOLITHE_FOURNISSEURS=http://127.0.0.1:<port>`) : OpenRouter sous `/openrouter`, Runware
// sous `/runware`. Aucun appel ne sort de l'ordinateur, rien n'est payé. À la fermeture, ce que chacun a reçu est
// gardé (`journal/cloud/NNNN.json` : service, méthode, chemin, clé, corps), pour comparer ce que les deux serveurs
// envoient.
import http from 'node:http';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fakeOpenRouter, fakeRunware } from '../../../tests/fixtures/fake-cloud.mjs';

/** Lance les faux services ; `{ base, fermer, recues }` (`recues()` : ce que Runware a reçu jusque-là). `polls` : les suivis
 * pendant lesquels une vidéo reste « processing » (0 : faite aussitôt). */
export async function lancerCloud(journal, { polls = 0 } = {}) {
  const openrouter = await fakeOpenRouter({ polls }),
    runware = await fakeRunware({ polls });
  // Chaque demande passe au faux service de son chemin, sans son préfixe, telle quelle.
  const devant = http.createServer(async (req, res) => {
    const [, prefixe, ...reste] = req.url.split('/');
    const cible = { openrouter: openrouter.origin, runware: runware.origin }[prefixe];
    if (!cible) {
      res.writeHead(404, { 'Content-Type': 'application/json' });
      return res.end('{"error":{"message":"inconnu"}}');
    }
    const morceaux = [];
    for await (const morceau of req) morceaux.push(morceau);
    const reponse = await fetch(cible + '/' + reste.join('/'), {
      method: req.method,
      headers: Object.fromEntries(Object.entries(req.headers).filter(([nom]) => !['host', 'connection', 'content-length'].includes(nom))),
      ...(morceaux.length ? { body: Buffer.concat(morceaux) } : {}),
      redirect: 'manual',
    });
    let corps = Buffer.from(await reponse.arrayBuffer());
    // Le fichier d'une création est sous l'adresse du service lui-même : redit sous celle-ci, la seule que le serveur
    // essayé connaît (une autre adresse sur cet ordinateur, en http, ne serait pas lue).
    if ((reponse.headers.get('content-type') ?? '').includes('json'))
      corps = Buffer.from(corps.toString('utf8').replaceAll(cible, `${base}/${prefixe}`));
    res.writeHead(reponse.status, { 'Content-Type': reponse.headers.get('content-type') ?? 'application/octet-stream' });
    res.end(corps);
  });
  await new Promise(ok => devant.listen(0, '127.0.0.1', ok));
  const base = `http://127.0.0.1:${devant.address().port}`;
  return {
    base,
    recues: () => runware.log.map(({ method, path, body }) => ({ methode: method, chemin: path, corps: body })),
    async fermer() {
      const dossier = join(journal, 'cloud');
      mkdirSync(dossier, { recursive: true });
      const recues = [...openrouter.log.map(ligne => ['openrouter', ligne]), ...runware.log.map(ligne => ['runware', ligne])];
      recues.forEach(([service, { method, path, auth, body }], rang) =>
        writeFileSync(
          join(dossier, String(rang + 1).padStart(4, '0') + '.json'),
          JSON.stringify({ service, methode: method, chemin: path, cle: auth, corps: body }),
        ),
      );
      devant.closeAllConnections();
      await Promise.all([new Promise(ok => devant.close(ok)), openrouter.close(), runware.close()]);
    },
  };
}
