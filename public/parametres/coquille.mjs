/**
 * Les Paramètres sont une page sous la barre du haut (21/12), plus une fenêtre par-dessus tout : la roue reste, les
 * onglets aussi, et un clic dessus ramène où l'on était. La page derrière est hors d'atteinte pendant ce temps.
 * `fermer()` : ce que fait la page pour les refermer (le champ en cours d'abord, app.js).
 */
export function setupCoquille({ $, page = document, fermer }) {
  const reglages = $('settings'),
    roue = $('settings-open');

  function apres(ouverte) {
    if (ouverte) page.body.dataset.reglages = '';
    else delete page.body.dataset.reglages;
    const derriere = page.querySelector('.workspace');
    // (Une prise ouverte par-dessus tient déjà la page : elle la tient encore après.)
    if (derriere) derriere.inert = ouverte || page.body.dataset.take !== undefined;
    if (ouverte) roue.setAttribute('aria-current', 'page');
    else roue.removeAttribute('aria-current');
  }
  reglages.addEventListener('close', () => apres(false));

  // Ce qui mène ailleurs, dans la barre, les referme d'abord. (La roue a son propre geste, app.js.)
  $('window-bar').addEventListener(
    'click',
    evenement => {
      if (reglages.open && evenement.target.closest?.('#chat-open, #studio-open, #library-open, .onglet, #tab-new')) fermer();
    },
    true,
  );
  // Un nouvel onglet ou un autre, au clavier, dans la fenêtre d'Axolithe.
  page.addEventListener?.('keydown', evenement => {
    if (!reglages.open || !evenement.ctrlKey || evenement.altKey || !page.documentElement.dataset.fenetre) return;
    if (['tab', 't', 'w'].includes(evenement.key.toLowerCase())) fermer();
  });

  return {
    /** La page montrée, le clavier sur l'onglet choisi (et non sur la recherche). */
    montrer() {
      apres(true);
      reglages.show();
      reglages.querySelector('[role="tab"][aria-selected="true"]')?.focus({ preventScroll: true });
    },
  };
}
