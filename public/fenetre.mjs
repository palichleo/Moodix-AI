/**
 * (21/12, les onglets en haut, étape 1) La barre de la fenêtre, dessinée par la page : 40 px en haut, la zone qui
 * déplace la fenêtre (un double-clic l'agrandit ou la rend), Réduire · Agrandir/Restaurer · Fermer.
 *
 * Seulement dans la fenêtre de Moodix (`html[data-fenetre]`, posé par rust/crates/moodix-app/src/fenetre/cadre.js) :
 * la page y monte jusqu'en haut de la fenêtre et a cinq droits sur elle, et rien d'autre (mod.rs, droits_de_la_page).
 * Les trois boutons sont ceux de la barre de la fenêtre (dist/bar.html), au même dessin et à la même place : pendant le
 * démarrage, c'est elle qu'on voit au-dessus de l'écran de démarrage, et au relais rien ne change.
 */

/**
 * Les icônes de Windows (dessin A de la barre de la fenêtre), en pixels de l'écran à l'échelle `e` : 10 px fois
 * l'échelle (arrondi), un trait d'un pixel (deux à 200 %), posées sur la grille des pixels ; le carré de derrière de
 * Restaurer rentré d'un demi-pixel. `taille` : leur côté en px de la page.
 */
export function windowIcons(e = 1) {
  const n = Math.round(10 * e),
    t = Math.max(1, Math.floor(e)),
    h = t / 2,
    o = Math.round(2 * e),
    f = n - o,
    r = e,
    q = 1.5 * e,
    arc = (x, y) => `A${q} ${q} 0 0 1 ${x} ${y}`;
  return {
    pixels: n,
    trait: t,
    taille: n / e,
    formes: {
      reduire: `<path d="M0 ${Math.floor(n / 2) + h}h${n}"/>`,
      agrandir: `<rect x="${h}" y="${h}" width="${n - t}" height="${n - t}" rx="${r}"/>`,
      restaurer:
        `<rect x="${h}" y="${o + h}" width="${f - t}" height="${f - t}" rx="${r}"/>` +
        `<path d="M${o + h} ${o + h}V${h + q}${arc(o + h + q, h)}H${n - h - q}${arc(n - h, h + q)}` +
        `V${f - h - q}${arc(n - h - q, f - h)}"/>`,
      fermer: `<path d="M${h} ${h}L${n - h} ${n - h}M${n - h} ${h}L${h} ${n - h}"/>`,
    },
  };
}

/** Ce qu'un appui dans la barre fait de la fenêtre : rien sur un bouton, agrandir au second clic, sinon la déplacer. */
export function dragFor(event) {
  if (event.button !== 0) return null;
  if (event.target?.closest?.('button, a, input, textarea, select, [role="tab"], [data-no-drag]')) return null;
  return event.detail === 2 ? 'agrandir' : 'deplacer';
}

/**
 * La barre dans la page : ses boutons dessinés et branchés sur la fenêtre. Rien dans un navigateur (pas de fenêtre à
 * commander) : la barre y reste cachée. Rend la fenêtre commandée, ou null (sans elle, la barre est dessinée sans rien
 * commander : le contrôle d'interface, dans un navigateur qui se dit la fenêtre).
 */
export function setupWindowBar({ doc = document, win = globalThis } = {}) {
  const root = doc.documentElement,
    bar = doc.getElementById('window-bar'),
    fenetre = win.__TAURI__?.window?.getCurrentWindow?.();
  if (!bar || !root.dataset.fenetre) return null;
  // Nettes à toute échelle de Windows (100, 125, 150 %), et suivies quand elle change.
  let echelle = null;
  const icones = () => {
    const e = win.devicePixelRatio || 1,
      { pixels, trait, taille, formes } = windowIcons(e);
    root.style.setProperty('--window-icon', taille + 'px');
    for (const svg of bar.querySelectorAll('.window-button svg')) {
      svg.setAttribute('viewBox', `0 0 ${pixels} ${pixels}`);
      svg.style.strokeWidth = trait;
      svg.innerHTML = formes[svg.dataset.forme];
    }
    echelle?.removeEventListener('change', icones);
    echelle = win.matchMedia?.(`(resolution: ${e}dppx)`) ?? null;
    echelle?.addEventListener('change', icones);
  };
  icones();
  if (!fenetre) return null;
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
