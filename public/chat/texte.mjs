/**
 * Le texte d'Axolithe mis en forme (markdown.mjs, texte.css), ses formules dessinées (composants/formule.mjs). Une réponse qui s'écrit
 * se remet en forme à chaque mot : ce qui n'a pas changé reste dans la page, seul le bloc où elle en est se refait. Une longue
 * réponse à formules remettait tout en page à chaque fois, et la page se figeait.
 */
import { dessinerLesFormules } from '../composants/formule.mjs';
import { markdownAuFil, markdownToHtml } from '../markdown.mjs';

/** Ce que markdown.mjs a écrit pour chaque bloc posé, et pour chaque ligne de ses listes et de ses tableaux. */
const ecrits = new WeakMap();
/** Le début de la réponse qui s'écrit, acquis pour de bon : son `code`, et le dernier de ses blocs. */
const acquis = new WeakMap();
const estUnTableau = bloc => bloc.classList.contains('markdown-table'),
  /** Là où s'ajoutent les lignes d'une liste ou d'un tableau ; rien pour un autre bloc. */
  sesLignes = bloc => (bloc.tagName === 'UL' || bloc.tagName === 'OL' ? bloc : estUnTableau(bloc) ? bloc.querySelector('tbody') : null),
  /** Ce qu'une liste ou un tableau garde quand il s'allonge : son genre, son premier numéro, ses titres. */
  enTete = bloc => (estUnTableau(bloc) ? ecrits.get(bloc.querySelector('thead')) : bloc.tagName + bloc.start);

function noter(blocs) {
  for (const bloc of blocs) {
    ecrits.set(bloc, bloc.outerHTML);
    if (estUnTableau(bloc)) noter(bloc.querySelectorAll('thead'));
    noter(sesLignes(bloc)?.children ?? []);
  }
}
/** Met `neufs` dans `hote`, après `apres`, en y laissant ce qui est déjà pareil. Rend ce qui y entre. */
function accorder(hote, neufs, apres = null) {
  const la = [],
    entres = [];
  for (let suivant = apres ? apres.nextSibling : hote.firstChild; suivant; suivant = suivant.nextSibling) la.push(suivant);
  let i = 0;
  while (i < neufs.length && la[i] && ecrits.get(la[i]) === ecrits.get(neufs[i])) i++;
  // Une liste, un tableau qui s'allonge garde ses lignes.
  if (neufs[i] && la[i] && ecrits.has(la[i]) && sesLignes(neufs[i]) && enTete(la[i]) === enTete(neufs[i])) {
    ecrits.set(la[i], ecrits.get(neufs[i]));
    entres.push(...accorder(sesLignes(la[i]), [...sesLignes(neufs[i]).children]));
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
  const modele = document.createElement('template'),
    avant = acquis.get(hote),
    garde = vivante && avant?.dernier.parentNode === hote && texte.startsWith(avant.code) ? avant : null,
    suite = vivante ? markdownAuFil(texte.slice(garde?.code.length ?? 0)) : { html: markdownToHtml(texte), blocs: 0 };
  modele.innerHTML = suite.html;
  const neufs = [...modele.content.children];
  noter(neufs);
  for (const bloc of accorder(hote, neufs, garde?.dernier)) {
    marquer(bloc);
    dessinerLesFormules(bloc, { quandTard });
  }
  if (!vivante) return void acquis.delete(hote);
  if (!suite.blocs) return;
  let dernier = garde ? garde.dernier.nextSibling : hote.firstChild;
  for (let rang = 1; rang < suite.blocs; rang++) dernier = dernier.nextSibling;
  acquis.set(hote, { code: (garde?.code ?? '') + suite.acquis, dernier });
}
