/**
 * Les chapitres d'une conversation (maquette « Moodix 2 », MdCreation, MdModele, V3Travail ; comportement fixé le
 * 20/12) : à gauche de la zone de lecture, une colonne de petits traits, un par échange (chaque message de
 * l'utilisateur, dans l'ordre). Celui de l'échange en haut de la zone de lecture est le long trait ambre ; il suit le
 * défilement. Un clic sur un trait amène son échange en haut de la zone ; chaque trait est un bouton, au clavier aussi,
 * avec en bulle le début du message. La colonne ne paraît qu'à partir de deux échanges et jamais plus haute que la
 * zone : ses traits se resserrent, puis elle défile dans son bloc. Pas de colonne dans le petit chat du Studio et des
 * Archives (moodix.css), ni quand la conversation n'a pas la place de la laisser à sa gauche.
 */

/** Le début d'un message, en bulle : 80 caractères au plus, sur une ligne. */
export function debutDit(texte, max = 80) {
  const ligne = String(texte ?? '').replace(/\s+/g, ' ').trim();
  return ligne.length > max ? ligne.slice(0, max - 1).trimEnd() + '…' : ligne;
}

/** Le rang de l'échange en haut de la zone : le dernier dont le message commence au-dessus de cette ligne. */
export function echangeEnHaut(hauts, ligne) {
  let rang = 0;
  for (let i = 0; i < hauts.length; i++) if (hauts[i] <= ligne) rang = i;
  return rang;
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
    attente = 0;

  const marge = () => 12;
  const boite = element => element.getBoundingClientRect?.() ?? { top: 0, left: 0, width: 0, height: 0 };
  /** Où commence un échange, dans ce que la zone fait défiler. */
  const hautDe = article => boite(article).top - boite(zone).top + zone.scrollTop;
  /** L'échange en haut de la zone de lecture : son trait devient le long trait ambre. */
  function suivre() {
    attente = 0;
    if (!traits.length) return;
    const rang = echangeEnHaut(
      echanges.map(article => hautDe(article)),
      zone.scrollTop + marge() + 1,
    );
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
      zone.scrollTo?.({ top: Math.max(0, hautDe(article) - marge()), behavior: calme() ? 'instant' : 'smooth' });
    };
    return bouton;
  }
  /** Placée à gauche de la zone (28 px de son bord), à sa hauteur ; cachée quand la conversation n'en laisse pas la place. */
  function placer() {
    const cadre = boite(zone),
      ecartGauche = boite(messages).left - cadre.left,
      place = ecartGauche >= 64 && cadre.width > 0;
    element.hidden = echanges.length < 2 || !place;
    if (element.hidden) return;
    const hauteur = Math.max(0, zone.clientHeight - 32),
      { ecart, defile } = espacement(echanges.length, hauteur);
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
    element.replaceChildren(...traits);
    placer();
    suivre();
  }
  zone.addEventListener?.('scroll', bientot, { passive: true });
  const changements = view.MutationObserver ? new view.MutationObserver(() => lire()) : null;
  changements?.observe(messages, { childList: true });
  const tailles = view.ResizeObserver ? new view.ResizeObserver(() => placer()) : null;
  tailles?.observe(zone);
  view.addEventListener?.('resize', placer);
  lire();
  return { element, lire, suivre, placer };
}
