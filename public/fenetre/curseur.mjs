/**
 * Un clic sur une image ou un bouton y laisse un curseur d'écriture, que rien ne montre. Le navigateur en cherche la place à
 * chaque image, dans toute la page quand elle est derrière une fenêtre : la moitié du travail, une prise ouverte. Il s'en va
 * donc ; celui d'un champ reste, et celui d'un texte, d'où Maj + clic étend une sélection.
 */
export function sansCurseurPerdu(page = document) {
  page.addEventListener(
    'click',
    ({ target }) => {
      if (!target.closest?.('button, img, video, canvas') || page.activeElement?.matches('input, textarea, [contenteditable]')) return;
      const choix = page.getSelection();
      if (choix?.type === 'Caret') choix.removeAllRanges();
    },
    { capture: true },
  );
}
