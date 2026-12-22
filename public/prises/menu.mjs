/**
 * LE menu d'une prise (« … » ou clic droit), le même partout : les lignes que le Studio donne ({ label, title, off,
 * danger, className, run } ; null : un filet), dessinées par le composant « menu ».
 */
import { ouvrirMenu } from '../composants/menu.mjs';
import { eteindre } from '../composants/noeud.mjs';

const DESSINS = [
  [/^Ouvrir/, 'plein'],
  [/personnage/i, 'perso'],
  [/lieu/i, 'lieu'],
  [/bobine/i, 'film'],
  [/^Modifier|^Retoucher/, 'ecrit'],
  [/angle|caméra/i, 'angle'],
  [/^Upscale|^Agrandir/, 'upsc'],
  [/^Animer/, 'anime'],
  [/3D/, 'objet'],
  [/^Prolonger/, 'prol'],
  [/^Interpoler/, 'fluid'],
  [/^Refaire/, 'refaire'],
  [/^Copier/, 'copie'],
  [/^Télécharger/, 'tele'],
  [/^Détails|^Infos/, 'note'],
  [/^Supprimer/, 'corb'],
];
/** Le dessin d'une ligne, d'après son mot (« » quand aucun ne lui va). */
export const dessinDe = mot => DESSINS.find(([forme]) => forme.test(mot))?.[1] ?? '';

/**
 * Ouvre le menu contre `ancre`, nommé `nom` ; le focus revient à `retour` quand il se ferme. `classe` s'ajoute au menu.
 * Rend le menu, et `null` quand il s'est refermé (un second appui sur la même ancre).
 */
export function menuDUnePrise(ancre, entrees, { nom, retour = ancre, classe = '' } = {}) {
  retour?.focus?.({ preventScroll: true });
  const menu = ouvrirMenu(
    ancre,
    entrees.map(
      entree =>
        entree && {
          mot: entree.label,
          icone: dessinDe(entree.label),
          eteint: entree.off ? entree.title : '',
          action: entree.run,
        },
    ),
    { nom, aligne: 'start' },
  );
  if (!menu) return null;
  if (classe) menu.classList.add(classe);
  const lignes = entrees.filter(Boolean);
  menu.querySelectorAll('button').forEach((ligne, at) => {
    const entree = lignes[at];
    if (entree.className) ligne.classList.add(entree.className);
    if (entree.danger) ligne.classList.add('is-danger');
    if (entree.off) eteindre(ligne, entree.title);
    else if (entree.title) ligne.dataset.tip = entree.title;
    ligne.dataset.tipSide = 'left';
  });
  return menu;
}
