/**
 * Ce que l'utilisateur a réglé sur un modèle, retrouvé en y revenant (lot 286). Un modèle ne garde que ce qui a changé
 * pendant qu'il était en main : le reste suit d'un modèle à l'autre, comme le format et la résolution nommée.
 */

const champs = (...noms) => ({
  lire: draft => Object.fromEntries(noms.map(nom => [nom, draft[nom]])),
  ecrire: (draft, valeur) => Object.assign(draft, valeur),
});
/** Ce que le brouillon range déjà par modèle (les réglages gardés d'un modèle passeraient sinon dessus au retour). */
const range = cle => ({
  lire: (draft, id) => draft[cle][id],
  ecrire: (draft, valeur, id) => void (draft[cle][id] = valeur),
});
const REGLAGES = {
  format: champs('format', 'formatChosen'),
  // Une taille n'a de sens que dans son format : ils reviennent ensemble.
  taille: champs('format', 'size', 'resolution', 'sized'),
  duree: champs('length'),
  ajout: champs('extension'),
  graine: champs('seed'),
  styles: champs('styles'),
  loras: range('workflowLoras'),
  autres: range('settings'),
};
/** Une suite garde le format et la taille de sa vidéo : ceux du brouillon ne sont pas ceux de son modèle. */
const DE_LA_VIDEO = ['format', 'taille'];

/** Le modèle `id` est à l'écran : ce qu'il montre en arrivant, noté une fois. */
export function noterLArrivee(draft, id) {
  if (draft.arrivee?.id === id) return;
  const valeurs = Object.fromEntries(Object.entries(REGLAGES).map(([nom, reglage]) => [nom, reglage.lire(draft, id)]));
  draft.arrivee = { id, valeurs: structuredClone(valeurs) };
}

/** On quitte le modèle `id` : ce qui a changé depuis son arrivée est à lui. `suite` : une vidéo est prolongée. */
export function retenir(draft, id, suite) {
  if (draft.arrivee?.id !== id) return;
  const siens = (draft.parModele[id] ??= {});
  for (const [nom, reglage] of Object.entries(REGLAGES)) {
    if (suite && DE_LA_VIDEO.includes(nom)) continue;
    const valeur = reglage.lire(draft, id);
    if (nom in siens || JSON.stringify(valeur) !== JSON.stringify(draft.arrivee.valeurs[nom]))
      siens[nom] = structuredClone(valeur);
  }
}

/** Le modèle `id` revient : ce qu'on y avait réglé passe devant ce qui suit d'un modèle à l'autre. */
export function rendreLesSiens(draft, id, suite) {
  for (const [nom, valeur] of Object.entries(draft.parModele[id] ?? {}))
    if (!(suite && DE_LA_VIDEO.includes(nom))) REGLAGES[nom].ecrire(draft, structuredClone(valeur), id);
}
