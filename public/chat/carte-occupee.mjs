/**
 * Un autre programme occupe la carte du modèle : la page le dit là où elle dit ses avis, une fois le modèle ouvert.
 * L'utilisateur le ferme quand il l'a lu ; rouvert sans ce programme, le modèle l'efface.
 */

/** `dire(texte)` montre l'avis (vide : l'efface) ; `montre()` : celui qui est affiché. Rend ce qui suit l'état du modèle. */
export function suivreLaCarteOccupee({ dire, montre }) {
  let dit = '';
  return ({ state, cardTaken = '' } = {}) => {
    if (state !== 'ready' || cardTaken === dit) return;
    if (cardTaken) dire(cardTaken);
    else if (montre() === dit) dire('');
    dit = cardTaken;
  };
}
