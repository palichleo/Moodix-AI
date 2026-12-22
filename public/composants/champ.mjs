/**
 * Le champ, le même partout (champ.css).
 *
 *   champ({ nom: 'Dossier des images', valeur, mono: true, bout: { mot: 'Localiser', action }, garde: v => … })
 *   champ({ nom: 'Quand il le choisit', lignes: true, valeur, ecrit: v => … })
 *   champ({ invite: 'Chercher un réglage', icone: 'cherche', ecrit })          sans étiquette : l'invite est son nom
 *
 * `ecrit` à chaque lettre ; `garde` quand on a fini (Entrée, ou en quittant le champ) et que la valeur a changé.
 * Échap rend la valeur d'avant (`recherche` : il n'y a rien à rendre, Échap ferme ce qui est autour).
 * Rend le bloc entier ; `.saisie` est le champ lui-même.
 */
import { icone as dessin, noeud } from './noeud.mjs';

export function champ({ nom = '', valeur = '', invite = '', icone = '', lignes = false, mono = false, petit = false, bout = null, recherche = false, ecrit, garde, traits = {} }) {
  if (!nom && !invite && !traits['aria-label']) throw new Error('Un champ a toujours un nom.');
  const saisie = noeud(lignes ? 'textarea' : 'input', {
    ...(lignes ? { rows: 1 } : { type: 'text' }),
    spellcheck: mono ? 'false' : null,
    autocomplete: 'off',
    placeholder: invite || null,
    'aria-label': nom ? null : invite,
    ...traits,
  });
  saisie.value = valeur;
  let avant = valeur;
  const finir = () => {
    if (saisie.value === avant) return;
    avant = saisie.value;
    garde?.(avant);
  };
  saisie.oninput = () => ecrit?.(saisie.value);
  saisie.onblur = finir;
  saisie.onkeydown = evenement => {
    if (evenement.isComposing) return;
    if (evenement.key === 'Enter' && (!lignes || evenement.ctrlKey)) {
      evenement.preventDefault();
      finir();
    } else if (evenement.key === 'Escape' && !recherche && saisie.value !== avant) {
      // Pris ici : la fenêtre autour ne se ferme pas.
      evenement.preventDefault();
      evenement.stopPropagation();
      saisie.value = avant;
      ecrit?.(avant);
    }
  };
  const bloc = noeud(
    // Une étiquette et son champ ; avec un mot au bout, un clic à côté ne doit pas presser ce mot.
    'label',
    { classe: ['neuf champ', mono && 'donnee', petit && 'petit'].filter(Boolean).join(' ') },
    nom && noeud('span', { classe: 'champ-nom', texte: nom }),
    noeud(
      'span',
      { classe: 'champ-creux' },
      icone && dessin(icone),
      saisie,
      bout && noeud('button', { classe: 'champ-bout', type: 'button', texte: bout.mot, onclick: evenement => (evenement.preventDefault(), bout.action?.(evenement)) }),
    ),
  );
  bloc.saisie = saisie;
  /** Une valeur venue d'ailleurs ; pendant qu'on écrit dedans, elle n'est pas prise. */
  bloc.mettre = neuve => {
    if (document.activeElement === saisie && saisie.value !== avant) return;
    saisie.value = avant = neuve;
  };
  return bloc;
}
