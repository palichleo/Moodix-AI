/**
 * Un seul nom (Léo, 26/12) : ce que l'utilisateur lit dit « en ligne » (« modèle en ligne », « création en ligne »). « Cloud »
 * ne reste que comme étiquette (« · CLOUD », « (CLOUD) ») et comme nom de la rubrique des Paramètres. Ne sont pas lus par lui,
 * donc pas regardés : les commentaires, les
 * mots de recherche des Paramètres, les journaux et les essais du code, les noms.
 */
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const depot = fileURLToPath(new URL('..', import.meta.url));
const VARIANTE =
  /(?:\b(?:LLM|chat|service|en)|mod[eè]les?(?: de chat)?|cr[ée]ations?|d[ée]penses|vid[ée]os?|images?|\bson|prise|\})\s+(?:(?:du|dans le|sur le) )?(?:cloud\b|distante?s?\b)/i;

const fichiers = (dossier, garde) =>
  readdirSync(join(depot, dossier), { recursive: true })
    .map(nom => `${dossier}/${nom.replaceAll('\\', '/')}`)
    .filter(garde);

/** Les lignes qu'on lit : sans les commentaires, les journaux, ni les mots de recherche (un attribut, ou une liste de mots seule). */
const lues = texte =>
  texte
    .replace(/\/\*[\s\S]*?\*\/|<!--[\s\S]*?-->/g, bloc => bloc.replace(/[^\n]/g, ''))
    .split(/\r?\n/)
    .map(ligne => ligne.replace(/(^|\s)\/\/.*$/, '').replace(/^\s*#(?![^#]*\]\().*$/, '').replace(/data-settings-keywords="[^"]*"/g, ''))
    .map(ligne => (/^\s*'[a-zà-ÿ0-9. ]+',?$|tracing::|assert/.test(ligne) ? '' : ligne));

test('aucune variante de « en ligne » dans un texte que l’utilisateur lit', () => {
  const regardes = [
    ...fichiers('public', nom => /\.(html|mjs|js)$/.test(nom) && !nom.includes('/vendor/')),
    ...fichiers('rust/crates/axolithe-setup/interface', nom => /\.(html|mjs)$/.test(nom)),
    ...fichiers('rust/crates', nom => /^rust\/crates\/[^/]+\/src\/.*\.rs$/.test(nom) && !/essais/.test(nom)),
    'rust/crates/axolithe-core/textes/fr.toml',
    'rust/outils/notes-de-version.md',
    'README.md',
    'DISTRIBUTION.md',
  ];
  assert.ok(regardes.length > 300, `${regardes.length} fichiers : le parcours a perdu quelque chose`);
  const trouvees = regardes.flatMap(nom =>
    lues(readFileSync(join(depot, nom), 'utf8')).flatMap((ligne, i) => (VARIANTE.test(ligne) ? [`${nom}:${i + 1} : ${ligne.match(VARIANTE)[0]}`] : [])),
  );
  assert.deepEqual(trouvees, []);
});
