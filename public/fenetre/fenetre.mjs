/**
 * La barre de la fenêtre commande la fenêtre : son vide la déplace (un double-clic l'agrandit ou la rend), Réduire,
 * Agrandir ou Restaurer, Fermer.
 *
 * Seulement dans la fenêtre de Moodix (`html[data-fenetre]`, posé par rust/crates/moodix-app/src/fenetre/cadre.js) :
 * la page y monte jusqu'en haut de la fenêtre et a cinq droits sur elle, et rien d'autre (mod.rs, droits_de_la_page).
 * Les trois boutons sont ceux de la barre du démarrage (dist/bar.html), au même dessin et à la même place : au relais,
 * rien ne change.
 */

/** Ce qu'un appui dans la barre fait de la fenêtre : rien sur un bouton, les onglets ou ce qui est ouvert, agrandir au second clic, sinon la déplacer. */
export function dragFor(event) {
  if (event.button !== 0) return null;
  if (event.target?.closest?.('button, a, input, textarea, select, [role="tab"], [data-no-drag], [popover]')) return null;
  return event.detail === 2 ? 'agrandir' : 'deplacer';
}

/**
 * Les boutons branchés sur la fenêtre. Rien dans un navigateur : ils y restent cachés. Rend la fenêtre commandée, ou
 * null (le contrôle d'interface : un navigateur qui se dit la fenêtre).
 */
export function setupWindowBar({ doc = document, win = globalThis } = {}) {
  const root = doc.documentElement,
    bar = doc.getElementById('window-bar'),
    fenetre = win.__TAURI__?.window?.getCurrentWindow?.();
  if (!bar || !root.dataset.fenetre || !fenetre) return null;
  const agrandir = doc.getElementById('window-maximize');
  // Agrandie ou non : la fenêtre le dit à la page (cadre.js, `data-fenetre` « plein » ou « cadre »), et la page le
  // relit à son ouverture.
  const etat = () => {
    const grande = root.dataset.fenetre === 'plein';
    bar.dataset.etat = grande ? 'agrandie' : 'normale';
    agrandir.title = grande ? 'Restaurer' : 'Agrandir';
    agrandir.setAttribute('aria-label', agrandir.title);
  };
  new win.MutationObserver(etat).observe(root, { attributes: true, attributeFilter: ['data-fenetre'] });
  etat();
  fenetre
    .isMaximized?.()
    .then(grande => win.moodixCadre?.(grande))
    .catch(() => {});
  doc.getElementById('window-minimize').onclick = () => fenetre.minimize();
  agrandir.onclick = () => fenetre.toggleMaximize();
  doc.getElementById('window-close').onclick = () => fenetre.close();
  bar.addEventListener('mousedown', event => {
    const geste = dragFor(event);
    if (geste === 'agrandir') fenetre.toggleMaximize();
    else if (geste === 'deplacer') fenetre.startDragging();
  });
  // Grisés quand la fenêtre n'est pas devant, comme ceux de Windows.
  const devant = () => (bar.dataset.active = String(doc.hasFocus()));
  win.addEventListener('focus', devant);
  win.addEventListener('blur', devant);
  devant();
  return fenetre;
}
