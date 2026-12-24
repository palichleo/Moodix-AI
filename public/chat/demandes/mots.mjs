/** Ce que les demandes disent de la même façon : un nombre et son nom, un texte où rien ne se cache. */

/** « 1 fichier », « 214 fichiers ». */
export const compte = (nombre, mot) => `${Number(nombre).toLocaleString('fr-FR')} ${mot}${nombre > 1 ? 's' : ''}`;

/**
 * Les signes qui ne se voient pas ou retournent l'ordre des lettres, dits par leur numéro : ce qui se lit est ce qui sera
 * fait. (La tabulation reste.)
 */
const CACHES = /[\p{Cc}\u202a-\u202e\u2066-\u2069]/gu;
export const visible = ligne => ligne.replace(CACHES, signe => (signe === '\t' ? signe : `‹U+${signe.codePointAt(0).toString(16).toUpperCase().padStart(4, '0')}›`));
