// Ce qui change d'une fois à l'autre, remplacé par un nom fixe avant de comparer : identifiants, dates, ports,
// jetons, empreintes, durées, dossiers temporaires. Le reste se compare tel quel. Rejouer l'ancien serveur contre
// lui-même (`--stabilite`) prouve que ces règles suffisent : tout doit y être identique.

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;
const DATE = /\d{4}-\d{2}-\d{2}T\d{2}[:-]\d{2}[:-]\d{2}(?:[.-]\d{1,6})?Z/g;
const HEX64 = /\b[0-9a-f]{64}\b/g;
const PORT = /(127\.0\.0\.1|localhost):\d{2,5}/g;
// L'identifiant d'un appel fait par l'application (une action du Studio, un appel refait) : 24 chiffres tirés au hasard.
const APPEL = /\b(action|call_)[0-9a-f]{24}\b/g;
// Les clés dont la valeur change à chaque lancement ou à chaque mesure, quelle qu'elle soit.
const CLES_VARIABLES = new Set([
  'pid',
  'token',
  'installationId',
  'sourceRevision',
  'version',
  'elapsed',
  'ms',
  'took',
  'lancement',
]);

/** Un contexte par serveur et par scénario : les identifiants y sont numérotés dans l'ordre où ils apparaissent. */
export function contexte(chemins) {
  // Les plus longs d'abord : un dossier n'est jamais remplacé à moitié par un de ses parents.
  const remplacements = [];
  for (const [chemin, nom] of chemins)
    for (const forme of new Set([chemin, chemin.replaceAll('\\', '/'), chemin.replaceAll('/', '\\')]))
      remplacements.push([forme, nom]);
  remplacements.sort((a, b) => b[0].length - a[0].length);
  return { ids: new Map(), remplacements };
}

export function texte(valeur, ctx) {
  // Un demi-caractère seul (un émoji coupé), que Node garde et que Rust ne sait pas garder, devient « � » des deux
  // côtés (moodix-core/src/json.rs).
  let resultat = valeur.toWellFormed();
  for (const [chemin, nom] of ctx.remplacements) resultat = resultat.split(chemin).join(nom);
  resultat = resultat.replace(UUID, id => {
    const cle = id.toLowerCase();
    if (!ctx.ids.has(cle)) ctx.ids.set(cle, `<id-${ctx.ids.size + 1}>`);
    return ctx.ids.get(cle);
  });
  return resultat.replace(APPEL, '<appel>').replace(DATE, '<date>').replace(HEX64, '<hex64>').replace(PORT, '$1:<port>');
}

/** `valeur` (déjà lue en JSON) normalisée. `erreur` : le corps d'une erreur, dont la clé `code` (ajoutée par le
 * nouveau serveur, rust/ARCHITECTURE.md § 3) est retirée. */
export function valeur(donnee, ctx, cle = null) {
  if (cle !== null && CLES_VARIABLES.has(cle) && donnee !== null && donnee !== '') return `<${cle}>`;
  if (typeof donnee === 'string') return texte(donnee, ctx);
  if (Array.isArray(donnee)) return donnee.map(element => valeur(element, ctx));
  if (donnee && typeof donnee === 'object') {
    const objet = {};
    for (const [nom, element] of Object.entries(donnee)) objet[texte(nom, ctx)] = valeur(element, ctx, nom);
    if (typeof objet.error === 'string' && typeof objet.code === 'string') delete objet.code;
    return objet;
  }
  return donnee;
}

/** La première différence entre deux valeurs normalisées (l'ordre des clés ne compte pas), ou null. */
export function difference(a, b, chemin = '') {
  if (Object.is(a, b)) return null;
  if (typeof a !== typeof b || a === null || b === null || Array.isArray(a) !== Array.isArray(b) || typeof a !== 'object')
    return { chemin: chemin || '(racine)', ancien: a, nouveau: b };
  if (Array.isArray(a)) {
    if (a.length !== b.length) return { chemin: chemin + '.length', ancien: a.length, nouveau: b.length };
    for (let rang = 0; rang < a.length; rang++) {
      const ecart = difference(a[rang], b[rang], `${chemin}[${rang}]`);
      if (ecart) return ecart;
    }
    return null;
  }
  for (const nom of new Set([...Object.keys(a), ...Object.keys(b)])) {
    if (!(nom in a) || !(nom in b)) return { chemin: `${chemin}.${nom}`, ancien: a[nom], nouveau: b[nom] };
    const ecart = difference(a[nom], b[nom], `${chemin}.${nom}`);
    if (ecart) return ecart;
  }
  return null;
}
