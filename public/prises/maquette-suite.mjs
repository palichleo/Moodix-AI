/**
 * Ce que la vue des prises montre quand de nouvelles versions d'une maquette arrivent. Elle suit si l'on regarde la plus récente,
 * ou celle que contient le fichier ; sinon elle reste où elle est.
 *
 * Les versions sont celles d'un même fichier, la plus récente d'abord (chat/apercu/versions.mjs).
 */

/** Le numéro de celle que le fichier contient ; changé depuis sans être montré, celle qu'il contenait (`avant`). */
export const celleDuFichier = (versions, avant = null) => versions.find(({ actuelle }) => actuelle)?.numero ?? avant;

/**
 * La version où aller, ou rien. `regardee` : le numéro de celle à l'écran ; `fichier` : `celleDuFichier` d'`avant`. Ce que
 * contenait le fichier avant un retour devient aussi une version (`remplacee`) : personne n'y est mené.
 */
export function versionASuivre({ avant, apres, regardee, fichier }) {
  const [neuve] = apres,
    derniere = avant[0]?.numero,
    suivait = regardee === fichier;
  if (neuve && neuve.numero !== derniere && neuve.origine !== 'remplacee') return suivait || regardee === derniere ? neuve : null;
  // Rien de neuf, mais le fichier est redevenu l'une des autres.
  const actuelle = apres.find(version => version.actuelle);
  return suivait && actuelle && actuelle.numero !== regardee ? actuelle : null;
}
