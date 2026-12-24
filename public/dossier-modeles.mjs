/**
 * Le dossier des modèles introuvable (son disque débranché), tel que le serveur le dit (`modelsFolderMissing`) : la
 * même phrase en avis en haut à droite, sous le champ de Paramètres › Création › Localiser mes modèles et au Studio.
 */
export const dossierIntrouvable = chemin => `Dossier des modèles introuvable : ${chemin}. Son disque est-il branché ?`;

/**
 * L'avis est dit une fois par disparition, effacé au retour du dossier s'il est encore celui affiché (`montre()`), jamais
 * un autre. `changer(chemin)` : le reste de la page se redit. Rend ce qui suit l'état du serveur.
 */
export function suivreLeDossierDesModeles({ dire, montre, changer }) {
  let dit = '';
  return ({ modelsFolderMissing: chemin = '' } = {}) => {
    if (chemin === dit) return;
    if (chemin) dire(dossierIntrouvable(chemin));
    else if (montre() === dossierIntrouvable(dit)) dire('');
    dit = chemin;
    changer(chemin);
  };
}
