/**
 * La bande du bas quand la vue des prises montre une maquette : son écran, « Revenir à cette version », « Voir le code » ; à
 * droite, « Relancer » et « Ouvrir le dossier ». Les mêmes boutons que ceux d'une prise (vue.css).
 */
import { icone, noeud } from '../composants/noeud.mjs';
import { tailleDite } from './maquette-ecrans.mjs';

const dessin = nom => {
  const svg = icone(nom);
  svg.setAttribute('class', 'media-glyph');
  return svg;
};
/** La forme d'un écran, à ses proportions, dans un carré de 16. */
export function formeDe({ largeur, hauteur }) {
  const cote = Math.max(largeur, hauteur),
    px = valeur => `${Math.max(6, Math.round((16 * valeur) / cote))}px`;
  return noeud('i', { classe: 'media-tile-shape maquette-forme', style: `width:${px(largeur)};height:${px(hauteur)}` });
}
function action({ id, mot, dit = mot, signe, geste, bout = false }) {
  const nom = noeud('span', { classe: 'media-action-name media-word', texte: mot }),
    marque = noeud('span', { classe: 'media-action-mark' }, signe);
  return noeud(
    'button',
    { type: 'button', classe: bout ? 'media-edge is-start' : 'media-action', data: { action: id }, title: dit, 'aria-label': dit.replace('\n', '. '), onclick: geste },
    marque,
    bout ? noeud('span', { classe: 'media-edge-word' }, nom) : nom,
  );
}
/** Indisponible : grisé, sa raison dans sa bulle et au clic. */
function griser(element, mot, raison) {
  const dit = raison ? `${mot}\n${raison}` : mot;
  element.title = dit;
  element.setAttribute('aria-label', dit.replace('\n', '. '));
  element.setAttribute('aria-disabled', String(Boolean(raison)));
  element.classList.toggle('is-off', Boolean(raison));
}
const REVENIR = 'Revenir à cette version';

/** `milieu`, `bout` : les deux places de la bande ; `gestes` : `taille(ecran)`, `revenir()`, `code()`, `relancer()`, `dossier()`. */
export function bandeDeLaMaquette({ milieu, bout, gestes, notice }) {
  let boutons = [],
    revenir = null,
    code = null,
    raison = '';
  return {
    dessiner(ecrans) {
      // (Refaits, le clavier reste sur le même : ← et → n'y passent qu'avec lui.)
      const ici = document.activeElement,
        tenu = milieu.contains(ici) || bout.contains(ici) ? ici.dataset.action : '';
      boutons = ecrans.map(ecran => [
        ecran,
        action({ id: ecran.id, mot: ecran.mot, dit: `${ecran.mot} · ${tailleDite(ecran)}`, signe: formeDe(ecran), geste: () => gestes.taille(ecran) }),
      ]);
      revenir = action({ id: 'revenir', mot: REVENIR, signe: dessin('annule'), geste: () => (raison ? notice(raison) : gestes.revenir()) });
      code = action({ id: 'code', mot: 'Voir le code', signe: dessin('lance'), geste: () => gestes.code() });
      milieu.replaceChildren(
        noeud('div', { classe: 'media-bar-group', role: 'group', 'aria-label': 'Taille de l’écran' }, ...boutons.map(([, element]) => element)),
        noeud('span', { classe: 'media-bar-dot', 'aria-hidden': 'true' }),
        noeud('div', { classe: 'media-bar-group' }, revenir, code),
      );
      bout.replaceChildren(
        action({ id: 'relancer', mot: 'Relancer', signe: dessin('refaire'), geste: () => gestes.relancer(), bout: true }),
        action({ id: 'dossier', mot: 'Ouvrir le dossier', signe: dessin('dossier'), geste: () => gestes.dossier(), bout: true }),
      );
      if (tenu) [...milieu.querySelectorAll('button'), ...bout.querySelectorAll('button')].find(bouton => bouton.dataset.action === tenu)?.focus({ preventScroll: true });
    },
    /** `ecran` : celui qui est choisi ; `actuelle` : le fichier est déjà cette version ; `code` : son code est montré. */
    dire({ ecran, actuelle, code: ouvert }) {
      for (const [un, element] of boutons) element.setAttribute('aria-pressed', String(un === ecran));
      raison = actuelle ? 'Le fichier est déjà à cette version.' : '';
      griser(revenir, REVENIR, raison);
      code.setAttribute('aria-pressed', String(ouvert));
    },
  };
}
