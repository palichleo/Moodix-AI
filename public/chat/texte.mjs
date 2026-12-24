/**
 * Le texte de Moodix mis en forme (markdown.mjs, texte.css), ses formules dessinées (composants/formule.mjs). Une réponse qui s'écrit
 * se remet en forme à chaque mot : ce qui n'a pas changé reste dans la page, seul le bloc où elle en est se refait. Une longue
 * réponse à formules remettait tout en page à chaque fois, et la page se figeait.
 */
import { dessinerLesFormules } from '../composants/formule.mjs';
import { markdownToHtml } from '../markdown.mjs';

/** Ce que markdown.mjs a écrit pour chaque bloc posé, et pour chaque ligne de ses listes. */
const ecrits = new WeakMap();
const estUneListe = bloc => bloc.tagName === 'UL' || bloc.tagName === 'OL';

function noter(blocs) {
  for (const bloc of blocs) {
    ecrits.set(bloc, bloc.outerHTML);
    if (estUneListe(bloc)) noter(bloc.children);
  }
}
/** Met `neufs` dans `hote`, en y laissant ce qui est déjà pareil. Rend ce qui y entre. */
function accorder(hote, neufs) {
  const la = [...hote.childNodes],
    entres = [];
  let i = 0;
  while (i < neufs.length && la[i] && ecrits.get(la[i]) === ecrits.get(neufs[i])) i++;
  // Une liste qui s'allonge garde ses lignes.
  if (neufs[i] && la[i] && ecrits.has(la[i]) && estUneListe(neufs[i]) && la[i].tagName === neufs[i].tagName && la[i].start === neufs[i].start) {
    ecrits.set(la[i], ecrits.get(neufs[i]));
    entres.push(...accorder(la[i], [...neufs[i].children]));
    i++;
  }
  for (const parti of la.slice(i)) parti.remove();
  const suite = neufs.slice(i);
  hote.append(...suite);
  return [...entres, ...suite];
}

/**
 * Pose `texte` dans `hote`. `vivante` : le modèle écrit encore (une formule pas finie n'y montre pas son code) ; `marquer(bloc)` :
 * ce que la page ajoute à chaque bloc qui entre ; `quandTard()` : des formules ont pris leur taille après coup.
 */
export function poserLeTexte(hote, texte, { vivante = false, marquer = () => {}, quandTard } = {}) {
  const modele = document.createElement('template');
  modele.innerHTML = markdownToHtml(texte, { vivante });
  const neufs = [...modele.content.children];
  noter(neufs);
  for (const bloc of accorder(hote, neufs)) {
    marquer(bloc);
    dessinerLesFormules(bloc, { quandTard });
  }
}
