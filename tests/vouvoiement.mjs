import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * (0.6.772, relecture de l'interface) Moodix dit « vous » : aucune phrase montrée ne donne un ordre au singulier
 * (« Consulte le terminal », « Relance l'application »). Trois restaient dans les messages d'erreur du serveur et du
 * moteur, une dans celui d'un GGUF. Lu dans les chaînes du code (entre guillemets ou accents graves), pas dans les
 * commentaires ; une consigne pour le modèle de chat (elle parle de « l'utilisateur ») le tutoie, elle est laissée.
 */
const root = fileURLToPath(new URL('..', import.meta.url));
const SINGULAR = /\b(Consulte|Relance|Vérifie|Choisis|Clique|Réessaie|Essaie|Attends|Redémarre|Installe|Ferme|Ouvre)\s+(le|la|les|l’|l'|un|une|ce|cette|ton|ta|tes|votre|vos|d’abord)\b/;
const strings = /(['`])((?:\\.|(?!\1)[^\\\n])*)\1/g;

async function sources() {
  const files = [join(root, 'server.mjs')];
  for (const folder of ['lib', 'lib/cloud', 'public'])
    for (const name of await readdir(join(root, folder)))
      if (/\.(mjs|js)$/.test(name)) files.push(join(root, folder, name));
  return files;
}

test('les phrases montrées disent « vous », jamais un ordre au singulier', async () => {
  const found = [];
  for (const file of await sources()) {
    const text = await readFile(file, 'utf8');
    for (const line of text.split('\n')) {
      if (/^\s*(\/\/|\*|\/\*)/.test(line)) continue;
      for (const [, , inside] of line.matchAll(strings))
        if (SINGULAR.test(inside) && !/utilisateur/.test(inside)) found.push(file.slice(root.length) + ' : ' + inside.slice(0, 90));
    }
  }
  assert.deepEqual(found, []);
});
