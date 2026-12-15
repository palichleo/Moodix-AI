// Les faux services de création cloud du juge : ceux des essais de l'ancien serveur (tests/fixtures/fake-cloud.mjs,
// OpenRouter et Runware, leurs catalogues), sur 127.0.0.1. Aucun appel ne sort de l'ordinateur, rien n'est payé. À la
// fermeture, ce que chacun a reçu est gardé (`journal/cloud/NNNN.json` : méthode, chemin, clé, corps), pour comparer
// ce que les deux serveurs envoient.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fakeOpenRouter, fakeRunware } from '../../../tests/fixtures/fake-cloud.mjs';

/** Lance les deux faux services ; `{ adresses, fermer }` (leurs ports sont normalisés avant de comparer). */
export async function lancerCloud(journal) {
  const openrouter = await fakeOpenRouter({ polls: 0 }),
    runware = await fakeRunware({ polls: 0 });
  return {
    adresses: { openrouter: openrouter.base, runware: runware.base, 'runware-catalogue': runware.catalogBase },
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
      await Promise.all([openrouter.close(), runware.close()]);
    },
  };
}
