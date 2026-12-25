/** Ce que les demandes disent de la même façon : un nombre et son nom, un texte où rien ne se cache. */

/** « 1 fichier », « 214 fichiers ». */
export const compte = (nombre, mot) => `${Number(nombre).toLocaleString('fr-FR')} ${mot}${nombre > 1 ? 's' : ''}`;

/**
 * Les signes qui ne se voient pas ou retournent l'ordre des lettres, dits par leur numéro : ce qui se lit est ce qui sera
 * fait. Aussi ceux qui ne prennent aucune place : ils changent une commande, ou cachent un texte dans un fichier. (La tabulation
 * reste, et ce qui compose un émoji.)
 */
const CACHES = /[\p{Cc}\p{Default_Ignorable_Code_Point}\p{Zl}\p{Zp}]/gu,
  COMPOSE = /(?<=\p{Emoji})\ufe0f|(?<=[\p{Extended_Pictographic}\p{Emoji_Modifier}\ufe0f])\u200d(?=\p{Extended_Pictographic})/uy;
const garde = (ligne, rang) => {
  COMPOSE.lastIndex = rang;
  return ligne[rang] === '\t' || COMPOSE.test(ligne);
};
export const visible = ligne => ligne.replace(CACHES, (signe, rang) => (garde(ligne, rang) ? signe : `‹U+${signe.codePointAt(0).toString(16).toUpperCase().padStart(4, '0')}›`));
