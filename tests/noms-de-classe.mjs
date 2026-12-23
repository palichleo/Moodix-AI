/**
 * (23/12) Un nom de classe n'habille qu'un endroit. Toutes les feuilles servent la même page : une règle « .nom » écrite pour
 * le Studio vaut aussi dans le Chat, dès qu'une pièce y pose ce nom pour dire autre chose. C'était « en-cours » : la vitesse
 * d'une réponse qui s'écrit prenait la couche noire d'une création du Studio, et recouvrait la réponse entière.
 *
 * Un nom partagé se dit donc avec son endroit (« .tete-vitesses > .en-cours »), ou devient propre à lui. Les composants, la
 * base et le vivant sont faits pour servir partout ; les fichiers posés à la racine de la page n'ont pas d'endroit.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { readdirSync, readFileSync } from 'node:fs';

const page = new URL('../public/', import.meta.url),
  fichiers = readdirSync(page, { recursive: true }).map(nom => String(nom).replaceAll('\\', '/')),
  lire = nom => readFileSync(new URL(nom, page), 'utf8'),
  endroit = nom => nom.slice(0, Math.max(0, nom.lastIndexOf('/'))),
  PARTOUT = /^(composants|style|vivant)(\/|$)/,
  /** Un film de la conversation se dit et se garde comme ses créations : il reprend leurs rangées exprès. */
  EXPRES = ['creation-dite', 'creation-actes'];

/** Ce qui est entre parenthèses, même les unes dans les autres, ne sépare pas deux sélecteurs. */
function sansParentheses(texte) {
  const suite = texte.replace(/\([^()]*\)/g, '');
  return suite === texte ? texte : sansParentheses(suite);
}
/** nom → les feuilles qui l'habillent tout seul. */
function habilles() {
  const noms = new Map();
  for (const feuille of fichiers.filter(nom => nom.endsWith('.css')))
    for (const [, tete] of lire(feuille)
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .matchAll(/([^{};]+)\{/g))
      for (const [, nom] of sansParentheses(tete).matchAll(/(?:^|,)\s*\.([\w-]+)\s*(?=,|$)/g))
        noms.set(nom, (noms.get(nom) ?? new Set()).add(feuille));
  return noms;
}
/** Les noms qu'un module pose sur ses éléments. */
const poses = texte =>
  new Set(
    [...texte.matchAll(/(?:classe:|className\s*=)([^,;}\n]*)|classList\.\w+\(([^)\n]*)/g)].flatMap(([, un, autre]) =>
      [...(un ?? autre).matchAll(/(['"`])([^'"`]*)\1/g)].flatMap(([, , mots]) => mots.split(/\s+/)),
    ),
  );

test('un nom de classe habillé tout seul n’est posé que dans son endroit', () => {
  const noms = habilles(),
    modules = fichiers.filter(nom => nom.endsWith('.mjs') && endroit(nom)),
    croises = [];
  for (const module of modules)
    for (const nom of poses(lire(module))) {
      const siens = [...(noms.get(nom) ?? [])];
      if (!siens.length || EXPRES.includes(nom)) continue;
      const ici = endroit(module) + '/';
      // Son endroit : le même dossier, ou l'un dans l'autre (chat et chat/film).
      if (
        siens.some(
          feuille => PARTOUT.test(feuille) || ici.startsWith(endroit(feuille) + '/') || feuille.startsWith(ici),
        )
      )
        continue;
      croises.push(`« .${nom} » est habillé par ${siens.join(', ')}, et ${module} le pose pour autre chose`);
    }
  assert.ok(noms.size > 300 && modules.length > 80, 'les feuilles et les modules sont bien lus');
  assert.ok(noms.has('studio-en-cours') && poses(lire('chat/trace/tete.mjs')).has('en-cours'), 'et leurs noms aussi');
  assert.deepEqual(croises, []);
});
