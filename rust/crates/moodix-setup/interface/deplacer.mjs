/** La fenêtre se déplace de partout où il n'y a rien à presser ni à lire. Une position par image au plus. */
const PRESSABLE = 'button, a, input, label, .rangs, .onglets, .journal';

export function poserLeDeplacement(envoyer) {
  document.addEventListener('pointerdown', evenement => {
    if (evenement.button !== 0 || evenement.target.closest?.(PRESSABLE)) return;
    const de = [evenement.screenX, evenement.screenY],
      echelle = devicePixelRatio;
    let vers = null;
    const suit = la => {
      if (!vers)
        requestAnimationFrame(() => {
          envoyer({ type: 'deplacer', x: Math.round((vers[0] - de[0]) * echelle), y: Math.round((vers[1] - de[1]) * echelle) });
          vers = null;
        });
      vers = [la.screenX, la.screenY];
    };
    const lache = () => {
      for (const fin of ['pointerup', 'pointercancel']) document.removeEventListener(fin, lache);
      document.removeEventListener('pointermove', suit);
    };
    evenement.preventDefault();
    envoyer({ type: 'saisir' });
    document.documentElement.setPointerCapture(evenement.pointerId);
    document.addEventListener('pointermove', suit);
    for (const fin of ['pointerup', 'pointercancel']) document.addEventListener(fin, lache);
  });
}
