/** Le journal de l'installation : la fenêtre l'envoie entier à chaque nouvelle, la page n'y ajoute que ce qui est neuf. */

/** Les lignes gardées à l'écran. */
export const LIGNES = 40;
/** Les lignes de `journal` pas encore montrées : celles d'après les trois dernières de `montrees`. */
export function nouvelles(montrees, journal) {
  const fin = montrees.slice(-3);
  if (!fin.length) return journal;
  for (let i = journal.length; i >= fin.length; i--) if (fin.every((texte, k) => journal[i - fin.length + k] === texte)) return journal.slice(i);
  return journal;
}
