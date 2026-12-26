/**
 * Toutes les feuilles de la page en un seul texte, dans l'ordre où le navigateur les prend : celles qu'index.html appelle,
 * et les `@import` de style/style.css, chacun dans sa couche. De quoi comparer deux états du style d'un coup, élément par
 * élément : AXOLITHE_CHECK_STYLES (check-ui.mjs) et `cote-a-cote.mjs ecarts`.
 * `lire(chemin)` : le texte d'un fichier de public/ (« style/style.css »), ou sa promesse.
 */
import { posix } from 'node:path';

const sansCommentaires = texte => texte.replace(/\/\*[\s\S]*?\*\//g, '');
/** Une adresse relative à sa feuille devient absolue : le texte réuni n'a plus de place à lui. */
const absolues = (texte, dossier) =>
  texte.replace(/url\((['"]?)(?!data:|#|\/|https?:)([^'")]+)\1\)/g, (_, _guillemet, adresse) => `url('/${posix.join(dossier, adresse)}')`);

/** Les feuilles qu'appelle la page, par leur chemin dans public/. */
export const appelees = page => [...page.matchAll(/<link rel="stylesheet" href="\/([^"]+)"/g)].map(trouve => trouve[1]);

export async function reunies(lire) {
  const morceaux = [];
  for (const feuille of appelees(await lire('index.html'))) {
    const dossier = posix.dirname(feuille),
      texte = await lire(feuille);
    if (!/@import/.test(sansCommentaires(texte))) {
      morceaux.push(absolues(texte, dossier));
      continue;
    }
    for (const [regle, adresse, couche] of sansCommentaires(texte).matchAll(/@layer\s+[^;{]+;|@import\s+url\(['"]?([^'")]+)['"]?\)\s*(?:layer\(([\w.-]+)\))?\s*;/g)) {
      if (!adresse) {
        morceaux.push(regle);
        continue;
      }
      const chemin = posix.join(dossier, adresse),
        dedans = absolues(await lire(chemin), posix.dirname(chemin));
      morceaux.push(couche ? `@layer ${couche} {\n${dedans}\n}` : dedans);
    }
  }
  return morceaux.join('\n').replace(/\r\n/g, '\n');
}
