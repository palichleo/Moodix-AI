/**
 * L'ancien nom d'Axolithe, « Moodix » (jusqu'à la 0.7.349) : tout ce que la page en sait encore tient ici. Son jumeau dans
 * le programme : `ancien_nom` (rust/crates/axolithe-core).
 *
 * Lu avant tout le reste (app.js) : ce que la page gardait dans le navigateur change de nom, et la fenêtre d'une version
 * d'avant, encore ouverte autour de la page neuve le temps d'une mise à jour, l'entend et est entendue.
 */

/** Le même texte sous l'ancien nom. */
export const avant = texte => texte.replaceAll('Axolithe', 'Moodix').replaceAll('axolithe', 'moodix');

/** Ce texte commence par `debut`, sous l'un ou l'autre nom : ce qui est déjà écrit dans une conversation ne se réécrit pas. */
export const commencePar = (texte, debut) => texte.startsWith(debut) || texte.startsWith(avant(debut));

/** Ce qui tient la fiche des créations d'avant (media-info.mjs). */
export const MOT = 'moodix';
export const MORCEAU = 'MDIX';
export const BOITE = 'moodix.creation!';

/** Ce que la page a gardé sous l'ancien nom prend celui d'aujourd'hui. Rien ne prend la place de ce qui est déjà là. */
export function reprendre(stockage) {
  for (const cle of Object.keys(stockage)) {
    if (!cle.startsWith(MOT)) continue;
    const neuve = 'axolithe' + cle.slice(MOT.length);
    if (stockage.getItem(neuve) === null) stockage.setItem(neuve, stockage.getItem(cle));
    stockage.removeItem(cle);
  }
}

/** Ce que la fenêtre d'avant donne à la page (`moodixFermer`…), sous le nom que la page lui connaît. */
export function entendre(page) {
  for (const nom of Object.keys(page)) {
    if (/^moodix[A-Z]/.test(nom)) page['axolithe' + nom.slice(MOT.length)] ??= page[nom];
  }
}

/** Ce que la page donne à la fenêtre : sous le nom d'aujourd'hui, et sous l'ancien pour une fenêtre d'avant. */
export function donner(page, nom, fait) {
  page[nom] = page[avant(nom)] = fait;
}

// Dans la page seulement : ces mots servent aussi aux outils de fabrication (rust/outils).
if (globalThis.document) {
  for (const nom of ['localStorage', 'sessionStorage']) {
    try {
      if (globalThis[nom]) reprendre(globalThis[nom]);
    } catch {
      // Un navigateur qui ne garde rien : rien à reprendre.
    }
  }
  entendre(globalThis);
}
