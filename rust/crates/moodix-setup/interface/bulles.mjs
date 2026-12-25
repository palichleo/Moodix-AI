/**
 * Les bulles : ce qui s'explique sans être indispensable (« data-tip »), et un texte coupé par « … » en entier
 * (« .coupe »). Après un court instant, ou tout de suite si l'on vient d'en lire une ; aussi au clavier. Un clic la ferme,
 * et elle ne revient pas tant que la souris n'a pas bougé.
 */
const ATTENTE = 260,
  ENCORE = 30, // on vient d'en lire une
  AIR = 8;

export function poserBulles(fenetre) {
  const bulle = document.createElement('div');
  bulle.id = 'bulle';
  bulle.setAttribute('role', 'tooltip');
  fenetre.append(bulle);
  let sur = null,
    montree = null,
    presse = null, // où la souris a pressé
    lueA = -Infinity,
    minuterie = 0;

  const vise = element => element?.closest?.('[data-tip], .coupe') ?? null,
    dit = element => element.dataset.tip || (element.scrollWidth > element.clientWidth + 1 ? element.textContent : '');
  function fermer() {
    clearTimeout(minuterie);
    if (!montree) return;
    lueA = performance.now();
    montree.removeAttribute('aria-describedby');
    montree = null;
    bulle.classList.remove('la');
  }
  function montrer(element) {
    fermer();
    const texte = element.isConnected && dit(element);
    if (!texte) return;
    montree = element;
    element.setAttribute('aria-describedby', bulle.id);
    bulle.textContent = texte;
    const ici = element.getBoundingClientRect(),
      large = bulle.offsetWidth,
      haut = bulle.offsetHeight,
      // Au-dessus ; dessous pour les boutons sous le titre, et quand la place manque.
      dessous = ici.top - haut - AIR < 6 || element.closest('.gestes');
    bulle.style.left = `${Math.max(10, Math.min(innerWidth - 10 - large, ici.left + ici.width / 2 - large / 2))}px`;
    bulle.style.top = `${dessous ? ici.bottom + AIR : ici.top - haut - AIR}px`;
    bulle.classList.add('la');
  }
  function survoler(evenement) {
    if (presse) {
      if (Math.hypot(evenement.clientX - presse[0], evenement.clientY - presse[1]) < 5) return;
      presse = sur = null;
    }
    const element = vise(evenement.target);
    if (element === sur) return;
    sur = element;
    fermer();
    if (element) minuterie = setTimeout(() => montrer(element), performance.now() - lueA < 500 ? ENCORE : ATTENTE);
  }
  document.addEventListener('pointerover', survoler);
  document.addEventListener('pointermove', evenement => presse && survoler(evenement));
  document.documentElement.addEventListener('pointerleave', () => ((sur = null), fermer()));
  document.addEventListener(
    'pointerdown',
    evenement => {
      presse = [evenement.clientX, evenement.clientY];
      fermer();
    },
    true,
  );
  document.addEventListener('focusin', evenement => {
    const element = vise(evenement.target);
    if (element && evenement.target.matches(':focus-visible')) montrer(element);
  });
  document.addEventListener('focusout', fermer);
  document.addEventListener('keydown', evenement => evenement.key === 'Escape' && montree && (evenement.preventDefault(), fermer()), true);
  return { fermer, ouverte: () => Boolean(montree) };
}
