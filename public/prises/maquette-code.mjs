/** Le code d'une maquette, par-dessus elle : ses lignes numérotées, comme son relevé les nomme. */
import { bouton } from '../composants/bouton.mjs';
import { noeud } from '../composants/noeud.mjs';

/** `zone` : la couche de la prise ; `notice(texte)`. */
export function codeDeLaMaquette({ zone, notice, copier = texte => navigator.clipboard.writeText(texte) }) {
  let couche = null;
  return {
    ouvert: () => Boolean(couche),
    /** Où en est sa lecture. */
    defile: () => couche?.firstElementChild.scrollTop ?? 0,
    /** `suite` : il était déjà ouvert sur la version d'avant ; là où l'on en était, sans prendre le clavier. */
    montrer(code, suite = null) {
      this.fermer();
      const lignes = code.replace(/\r\n?/g, '\n').replace(/\n$/, '').split('\n').length;
      couche = noeud(
        'div',
        { classe: suite ? 'maquette-code' : 'maquette-code neuf' },
        noeud(
          'div',
          { classe: 'maquette-code-texte defile', tabindex: '0', role: 'region', 'aria-label': 'Le code de la maquette' },
          noeud('pre', { classe: 'maquette-lignes', 'aria-hidden': 'true', texte: Array.from({ length: lignes }, (_, rang) => rang + 1).join('\n') }),
          noeud('pre', { texte: code }),
        ),
        bouton({
          mot: 'Copier',
          icone: 'copie',
          classe: 'maquette-copier',
          action: () => void copier(code).then(() => notice('Code copié.'), () => notice('Le code n’a pas pu être copié.')),
        }),
      );
      zone.append(couche);
      if (suite) couche.firstElementChild.scrollTop = suite.defile;
      else couche.firstElementChild?.focus({ preventScroll: true });
    },
    fermer() {
      couche?.remove();
      couche = null;
    },
  };
}
