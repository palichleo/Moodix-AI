/**
 * Ce qu'Axolithe a rangé (`move`) : une étape d'écriture dont la ligne dit un départ et une arrivée, et combien d'autres. Le
 * serveur l'écrit « départ → arrivée (+213) ».
 */
import { argumentsLus } from './appels.mjs';

const FLECHE = ' → ';
/** Le serveur coupe là ce qu'une étape vise (axolithe-store, `etapes::RESUME_MAX`) : le nombre des autres a pu partir avec la fin. */
const COUPE = 160;
/** Pourquoi un déplacement ne s'est pas fait, d'après ce que l'outil en a dit au modèle. */
const SAUTES = { 'destination already exists': 'son nom est déjà pris', 'source not found': 'n’existe pas' };

export const estUnRangement = contenu => contenu?.nom?.toLowerCase() === 'move';
/** Les déplacements demandés : `[{de, vers}]` ; vide : ce n'est pas un rangement, ou son appel n'est pas là. */
function demandes(contenu) {
  const { moves } = estUnRangement(contenu) ? argumentsLus(contenu) : {};
  return (Array.isArray(moves) ? moves : []).map(un => ({ de: String(un?.from ?? un?.source ?? un?.src ?? ''), vers: String(un?.to ?? un?.destination ?? un?.dest ?? '') }));
}

/** `{de, vers, autres, coupe}`, quand cette étape range ; sinon null. `coupe` : la fin manque, et peut-être d'autres fichiers. */
export function rangementDe(etape) {
  // (Un fichier écrit dit ses lignes, ou son propre outil.)
  if (etape?.genre !== 'ecrit' || Number.isInteger(etape.plus) || (etape.contenu && !estUnRangement(etape.contenu))) return null;
  const [premier, ...suite] = demandes(etape.contenu);
  if (premier) return { ...premier, autres: suite.length };
  const resume = etape.resume ?? '',
    [, de, vers, autres] = /^(.+?) → (.+?)(?: \(\+(\d+)\))?$/.exec(resume) ?? [];
  if (!de) return null;
  const coupe = !autres && resume.length >= COUPE;
  return { de, vers: coupe ? vers.replace(/ \(\+?\d*$/, '') : vers, autres: Number(autres ?? 0), ...(coupe ? { coupe } : {}) };
}
/** « scan.pdf → 2026\scan.pdf et 213 autres » ; coupé, « … » : rien ne dit qu'il est seul. */
export const rangementDit = ({ de, vers, autres, coupe = false }) => de + FLECHE + vers + (coupe ? '…' : '') + (autres ? ` et ${autres.toLocaleString('fr-FR')} autre${autres > 1 ? 's' : ''}` : '');

/** Chaque déplacement sur sa ligne, pour la trace ouverte ; ceux que l'outil dit sautés, en gris, avec leur raison. */
export function lignesRangees(contenu) {
  // (L'outil n'en nomme que vingt, et compte les autres.)
  const [, tus = 0] = /^… and (\d+) more skipped\.$/m.exec(contenu?.resultat ?? '') ?? [];
  const sautes = new Map(
    [...String(contenu?.resultat ?? '').matchAll(/^- (.+): ([^:\n]+)$/gm)].map(([, lequel, raison]) => [lequel, SAUTES[raison] ?? 'n’a pas bougé']),
  );
  const lignes = demandes(contenu).map(({ de, vers }) => {
    const raison = sautes.get(`${de.trim()} -> ${vers.trim()}`);
    return raison ? ['discret', `${de}${FLECHE}${vers} : ${raison}`] : ['', de + FLECHE + vers];
  });
  return [...lignes, ...(tus ? [['discret', `${tus} de ces fichiers n’${tus > 1 ? 'ont' : 'a'} pas bougé non plus.`]] : [])];
}
