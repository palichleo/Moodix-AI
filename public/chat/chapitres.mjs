/**
 * Les chapitres d'une conversation : à gauche de la zone de lecture, une colonne de petits traits, un par échange
 * (chaque message de l'utilisateur, dans l'ordre). Le trait long et blanc est celui du dernier échange entré dans la
 * zone : il suit le défilement. Un clic sur un trait amène son échange en haut de la zone, et ce trait reste le choisi
 * jusqu'à ce que vous fassiez défiler. Chacun est un bouton, au clavier aussi, avec en bulle le début du message.
 *
 * La colonne paraît à partir de deux échanges, jamais plus haute que la zone : ses traits se resserrent, puis elle
 * défile. Pas de colonne dans le petit chat (reperes.css), ni sans la place de la laisser à gauche de la conversation.
 */

/** Le début d'un message, en bulle : 80 caractères au plus, sur une ligne. */
export function debutDit(texte, max = 80) {
  const ligne = String(texte ?? '').replace(/\s+/g, ' ').trim();
  return ligne.length > max ? ligne.slice(0, max - 1).trimEnd() + '…' : ligne;
}

/**
 * Le rang du dernier échange entré dans la zone : le dernier dont le message commence au-dessus de `ligne` (le bas de la
 * zone). `haut` : où l'un d'eux commence. Ils se suivent : huit lectures suffisent pour deux cents échanges.
 */
export function dernierEntre(echanges, ligne, haut = echange => echange) {
  let avant = 0,
    apres = echanges.length;
  while (apres - avant > 1) {
    const milieu = (avant + apres) >> 1;
    if (haut(echanges[milieu]) <= ligne) avant = milieu;
    else apres = milieu;
  }
  return avant;
}

/**
 * L'écart entre deux traits pour `nombre` traits dans `hauteur` pixels : 8 au plus (la maquette), 2 au moins ; en
 * deçà, la colonne défile dans son bloc (`defile`).
 */
export function espacement(nombre, hauteur, trait = 2) {
  if (nombre < 2) return { ecart: 8, defile: false };
  const ecart = Math.floor((hauteur - nombre * trait) / (nombre - 1));
  if (ecart >= 8) return { ecart: 8, defile: false };
  if (ecart >= 2) return { ecart, defile: false };
  return { ecart: 2, defile: true };
}

/**
 * La colonne. `zone` est la zone de lecture qui défile, `messages` la conversation dedans ; `element` va à côté de la
 * zone, dans le même bloc. `calme` : le mouvement réduit est demandé.
 */
export function chapitres({
  node,
  zone,
  messages,
  view = globalThis,
  calme = () => Boolean(view.matchMedia?.('(prefers-reduced-motion: reduce)').matches),
}) {
  const element = node('nav', 'chat-chapters');
  element.setAttribute('aria-label', 'Chapitres');
  element.hidden = true;
  let echanges = [],
    traits = [],
    courant = -1,
    // Le trait cliqué, choisi jusqu'à ce que l'utilisateur fasse défiler lui-même.
    voulu = null,
    attente = 0;

  const marge = () => 12;
  const boite = element => element.getBoundingClientRect?.() ?? { top: 0, left: 0, width: 0, height: 0 };
  /** Où commence un échange, dans ce que la zone fait défiler. */
  const hautDe = article => boite(article).top - boite(zone).top + zone.scrollTop;
  /** Le dernier échange entré dans la zone de lecture : son trait devient le long trait blanc. */
  function suivre() {
    attente = 0;
    if (!traits.length) return;
    const rang =
      voulu !== null && voulu < traits.length
        ? voulu
        : dernierEntre(echanges, boite(zone).top + zone.clientHeight - marge(), article => boite(article).top);
    if (rang === courant) return;
    traits[courant]?.removeAttribute('aria-current');
    traits[courant]?.classList.remove('is-current');
    courant = rang;
    traits[rang].setAttribute('aria-current', 'true');
    traits[rang].classList.add('is-current');
    // La colonne qui défile garde le trait en cours à l'écran.
    if (element.classList.contains('is-scrolling')) traits[rang].scrollIntoView?.({ block: 'nearest' });
  }
  /** Le défilement suivi toutes les 40 ms au plus (un délai, pas l'image suivante : une page en arrière-plan n'en dessine pas). */
  function bientot() {
    if (attente) return;
    attente = (view.setTimeout ?? setTimeout)(suivre, 40);
  }
  /** Le trait d'un échange : un bouton, sa bulle dit le début du message. */
  function trait(article, rang) {
    const bouton = node('button', 'chat-chapter'),
      debut = debutDit(article.querySelector?.('.message-body')?.textContent ?? article.textContent);
    bouton.type = 'button';
    bouton.dataset.tip = debut || `Échange ${rang + 1}`;
    bouton.setAttribute('aria-label', `Échange ${rang + 1} : ${debut}`);
    bouton.onclick = () => {
      voulu = rang;
      suivre();
      zone.scrollTo?.({ top: Math.max(0, hautDe(article) - marge()), behavior: calme() ? 'instant' : 'smooth' });
    };
    return bouton;
  }
  /** Placée à gauche de la zone (28 px de son bord), à sa hauteur ; cachée quand la conversation n'en laisse pas la place. */
  function placer() {
    // Tout est lu d'abord, puis écrit : une lecture après une écriture referait la mise en page de la conversation.
    const cadre = boite(zone),
      ecartGauche = boite(messages).left - cadre.left,
      place = ecartGauche >= 64 && cadre.width > 0,
      hauteur = Math.max(0, zone.clientHeight - 32);
    if (element.hidden !== (echanges.length < 2 || !place)) element.hidden = !element.hidden;
    if (element.hidden) return;
    const { ecart, defile } = espacement(echanges.length, hauteur);
    element.style.left = `${Math.round(cadre.left + 28)}px`;
    element.style.top = `${Math.round(cadre.top + 16)}px`;
    element.style.height = `${hauteur}px`;
    element.style.setProperty('--chapter-gap', `${ecart}px`);
    element.classList.toggle('is-scrolling', defile);
  }
  /** La conversation a changé : un trait par échange. */
  function lire() {
    echanges = [...messages.querySelectorAll(':scope > .message.user')];
    traits = echanges.map(trait);
    courant = -1;
    voulu = null;
    // (Où sont les échanges, avant que la colonne ne change la page.)
    suivre();
    element.replaceChildren(...traits);
    placer();
    if (element.classList.contains('is-scrolling')) traits[courant]?.scrollIntoView?.({ block: 'nearest' });
  }
  zone.addEventListener?.('scroll', bientot, { passive: true });
  // Ce que l'utilisateur fait défiler lui-même rend la main à la règle (un clic sur un trait fait défiler aussi).
  const libre = () => {
    if (voulu === null) return;
    voulu = null;
    bientot();
  };
  for (const geste of ['wheel', 'touchstart', 'keydown', 'pointerdown']) zone.addEventListener?.(geste, libre, { passive: true });
  const changements = view.MutationObserver ? new view.MutationObserver(() => lire()) : null;
  changements?.observe(messages, { childList: true });
  // Où en est la lecture : la mise en page est faite à cet instant, la lire ne coûte rien.
  const tailles = view.ResizeObserver ? new view.ResizeObserver(() => placer()) : null;
  tailles?.observe(zone);
  view.addEventListener?.('resize', placer);
  lire();
  return { element, lire, suivre, placer };
}
