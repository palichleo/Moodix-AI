/**
 * Ce que vous avez collé dans la saisie, tant que c'est resté tel quel : le message le dit au serveur (`colle`, des
 * places en unités UTF-16), qui n'en retient rien que vous ne disiez. Un collage retouché n'en est plus un.
 */
const GARDES = 30;

/** La place du collage dans `valeur` : la sienne, sinon la plus proche (la saisie relue, un texte remis devant). */
function ou({ texte, debut }, valeur) {
  if (valeur.startsWith(texte, debut)) return debut;
  let mieux = -1;
  for (let la = valeur.indexOf(texte); la >= 0; la = valeur.indexOf(texte, la + 1))
    if (mieux < 0 || Math.abs(la - debut) < Math.abs(mieux - debut)) mieux = la;
  return mieux;
}

export function suiviDesColles() {
  // (Ceux d'une autre conversation, dont le brouillon attend, restent ici : ils ne sont pas dans la saisie montrée.)
  let colles = [],
    // Ceux qu'on a effacés ou retouchés : « Annuler » les rend tels quels, sans le dire comme un collage.
    effaces = [];
  function ajouter(brut, debut) {
    const texte = brut.trim();
    if (!texte) return;
    colles.push({ texte, debut: debut + brut.length - brut.trimStart().length });
    if (colles.length > GARDES) colles.shift();
  }
  /** La saisie passée de `avant` (sa sélection commençait à `debut`) à `apres`, le curseur en `curseur`. */
  function editer({ avant, apres, debut, curseur, colle = false, annule = false }) {
    const de = Math.min(debut, curseur),
      jusqu = avant.length - (apres.length - curseur);
    // (« Annuler » ne dit pas ainsi ce qu'il a changé : les collages se retrouvent alors par leur texte.)
    if (jusqu >= de && apres.startsWith(avant.slice(0, de)) && apres.endsWith(avant.slice(jusqu)))
      colles = colles.filter(une => {
        const ici = ou(une, avant);
        if (ici < 0) return true;
        if (ici + une.texte.length <= de) une.debut = ici;
        else if (ici >= jusqu) une.debut = ici + apres.length - avant.length;
        else {
          effaces = [...effaces, une].slice(-GARDES);
          return false;
        }
        return true;
      });
    if (colle) ajouter(apres.slice(de, curseur), de);
    if (!annule) return;
    const rendus = effaces.filter(une => apres.includes(une.texte));
    effaces = effaces.filter(une => !rendus.includes(une));
    colles = [...colles, ...rendus].slice(-GARDES);
  }
  /**
   * Le message `envoye`, pris de la saisie `valeur`, part : les places `[debut, fin]` de ce qui y était collé, qui
   * quittent la saisie avec lui.
   */
  function prendre(valeur, envoye = valeur.trim()) {
    const decalage = Math.max(0, valeur.indexOf(envoye)),
      places = [];
    colles = colles.filter(une => {
      const ici = ou(une, valeur);
      if (ici < 0) return true;
      const debut = Math.max(0, ici - decalage),
        fin = Math.min(envoye.length, ici + une.texte.length - decalage);
      if (fin > debut) places.push([debut, fin]);
      return false;
    });
    places.sort((a, b) => a[0] - b[0]);
    return places.reduce((jointes, [debut, fin]) => {
      const derniere = jointes.at(-1);
      if (derniere && debut <= derniere[1]) derniere[1] = Math.max(derniere[1], fin);
      else jointes.push([debut, fin]);
      return jointes;
    }, []);
  }
  return {
    editer,
    prendre,
    /** Un message remis dans la saisie : ce qui y était collé le reste. */
    reprendre(textes = []) {
      for (const texte of textes) ajouter(texte, 0);
    },
    ecouter(saisie) {
      let avant = null,
        deplace = false;
      // Vos propres mots tirés d'un endroit de la saisie à un autre : rien n'y entre du dehors.
      saisie.addEventListener?.('dragstart', () => (deplace = true));
      saisie.addEventListener?.('dragend', () => (deplace = false));
      saisie.addEventListener?.('beforeinput', () => (avant = { valeur: saisie.value, debut: saisie.selectionStart }));
      saisie.addEventListener?.('input', evenement => {
        if (!avant) return;
        const sorte = String(evenement.inputType ?? ''),
          // Lâché à la souris d'ailleurs (une page, une réponse) : vous ne l'avez pas plus écrit que collé.
          colle = sorte.startsWith('insertFromPaste') || (sorte === 'insertFromDrop' && !deplace);
        const annule = sorte.startsWith('history');
        editer({ avant: avant.valeur, apres: saisie.value, debut: avant.debut, curseur: saisie.selectionEnd, colle, annule });
        avant = null;
      });
    },
  };
}
/** Les textes collés d'un message, d'après ses places : de quoi les reprendre s'il revient dans la saisie. */
export const textesColles = (texte, places) => (Array.isArray(places) ? places.map(([debut, fin]) => texte.slice(debut, fin)) : []);
