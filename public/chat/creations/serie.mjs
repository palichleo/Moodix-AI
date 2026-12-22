/** Une série : ce qui distingue chaque image des autres, dit dans son cadre vide. */

/** Au-delà, ce n'est plus un mot sous lequel la reconnaître. */
const LONG = 28;

/** Le verbe et ses arguments, tels que le modèle les a écrits. */
export function argumentsDe(appel) {
  try {
    return JSON.parse(appel?.function?.arguments || '{}') ?? {};
  } catch {
    return {};
  }
}
/** « le soir », « dans la brume », « de jour » : ce que chaque texte a, une fois retiré ce qu'ils ont tous. `[]` : rien de court. */
export function ceQuiLesDistingue(textes) {
  if (textes.length < 2 || textes.some(texte => typeof texte !== 'string')) return [];
  const mots = textes.map(texte => texte.trim().replace(/\.$/, '').split(/\s+/)),
    [premier] = mots,
    court = Math.min(...mots.map(un => un.length)),
    pareils = de => mots.every(un => de(un) === de(premier));
  let debut = 0,
    fin = 0;
  while (debut < court && pareils(un => un[debut])) debut++;
  while (fin < court - debut && pareils(un => un.at(-1 - fin))) fin++;
  const dits = mots.map(un => un.slice(debut, un.length - fin).join(' ').replace(/^[,;:]\s*|[,;:]$/g, ''));
  return dits.every(dit => dit && dit.length <= LONG) ? dits : [];
}
/** Les mots de chaque cadre d'une série proposée ; `[]` : leur taille les dira. */
export function motsDeLaSerie(request) {
  const { prompt, series } = argumentsDe(request.call);
  return Array.isArray(series) && series.length ? ceQuiLesDistingue([prompt, ...series]) : [];
}
