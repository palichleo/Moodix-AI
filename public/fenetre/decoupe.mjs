/**
 * La découpe : la barre du haut est une feuille noire posée sur le bloc de la page. L'endroit ouvert, un onglet ou une
 * icône, y remonte depuis le bloc, d'un seul trait. Quand on change d'endroit, la forme rentre dans le bloc et ressort
 * ailleurs, comme un liquide ; sous la souris, le bord du bloc se soulève un peu.
 *
 * Qui est ouvert se lit de ce que la page dit déjà (`ouQuoi`) : aucun état de plus. Le noir de la barre, les deux coins
 * du haut du bloc et leur trait sont dessinés ici, dans un seul SVG, sous les boutons. L'endroit relié porte
 * « data-relie » (fenetre.css : sa couleur, le trait fin entre deux onglets fermés).
 *
 * Au repos, rien ne tourne : une image est demandée quand quelque chose a bougé, et jusqu'à ce que le ressort soit posé.
 *
 * La géométrie et le ressort sont dans decoupe-forme.mjs, le dessin dans decoupe-dessin.mjs ; ici, le branchement.
 */
import { dessiner } from './decoupe-dessin.mjs';
import { FORME, RIEN, avancer, poser } from './decoupe-forme.mjs';

/**
 * L'endroit ouvert et la matière de sa forme : 'fond' (le noir s'ouvre), 'noir' (au-dessus d'un panneau noir),
 * 'panneau' (celui des Projets). null : la barre arrive encore (le lancement).
 */
export function ouQuoi({ projets, reglages, archives, studio, prise, arrive = () => true }) {
  if (projets) return { lieu: 'projets', matiere: 'panneau' };
  const lieu = reglages ? 'reglages' : archives ? 'archives' : 'onglet';
  if (!arrive(lieu === 'onglet' ? 'fil' : 'barre')) return null;
  // Une prise ouverte est posée sur le fond, d'où qu'elle vienne.
  return { lieu, matiere: reglages || (!prise && (archives || studio)) ? 'noir' : 'fond' };
}

/** Dessine la barre `barre` (#window-bar), et la suit. Avant sa première image, la barre garde son fond (fenetre.css). */
export function poserDecoupe({ barre, page = document, vue = globalThis }) {
  if (typeof vue.ResizeObserver !== 'function' || typeof vue.MutationObserver !== 'function') return null;
  const trouver = id => page.getElementById(id),
    roue = trouver('settings-open'),
    dossier = trouver('thread-pill'),
    grille = trouver('library-open'),
    studio = trouver('studio-open'),
    onglets = trouver('bar-tabs'),
    corps = page.body.dataset,
    racine = page.documentElement.dataset;

  const { dessin, vues, forme: formeDe, tracer: tracerTout } = dessiner(barre, { page, vue }),
    tracer = () => {
      const rangee = onglets.querySelector('.onglets-rangee')?.getBoundingClientRect();
      tracerTout((element, cadre) =>
        rangee && onglets.contains(element) ? { de: rangee.left - cadre.left, a: rangee.right - cadre.left } : undefined,
      );
    };

  // ------------------------------------------------------------------------------------ où va chaque forme
  let vise = null;
  function suivre() {
    const montre = (racine.montre ?? '').split(' '),
      pret = (racine.pret ?? '').split(' '),
      ou = ouQuoi({
        projets: dossier.getAttribute('aria-expanded') === 'true',
        reglages: corps.reglages !== undefined,
        archives: grille.getAttribute('aria-current') === 'page',
        studio: studio.getAttribute('aria-current') === 'page',
        prise: corps.take !== undefined,
        arrive: morceau => racine.scene === undefined || (pret.includes(morceau) && montre.includes(morceau)),
      }),
      ouvert = ou && { projets: dossier, reglages: roue, archives: grille }[ou.lieu],
      relie = ouvert ?? (ou ? onglets.querySelector('.onglet.ouvert') : null),
      endroits = [roue, dossier, grille, ...onglets.querySelectorAll('.onglet')];
    for (const element of endroits) {
      if (element.hasAttribute('data-relie') !== (element === relie))
        element.toggleAttribute('data-relie', element === relie);
      const forme = formeDe(element);
      forme.on = element === relie;
      forme.vers = forme.on ? FORME.haut : element === vise && !element.disabled ? FORME.survol : 0;
      if (forme.on) {
        forme.matiere = ou.matiere;
        forme.versA = ou.matiere === 'fond' ? 1 : 0;
        if (forme.h < 1) forme.a = forme.versA;
      } else if (forme.h < 1) Object.assign(forme, { a: 1, versA: 1, matiere: 'fond' });
    }
    for (const [element, forme] of vues) if (!endroits.includes(element)) partir(element, forme);
  }
  /**
   * Un onglet fermé n'est plus dans la page. Celui qui a pris sa place prend sa forme, où elle en est ; sinon, elle rentre
   * dans le bloc là où elle était.
   */
  function partir(element, forme) {
    const cadre = barre.getBoundingClientRect(),
      milieu = (forme.de + forme.fin) / 2 + cadre.left;
    forme.on = false;
    forme.vers = 0;
    for (const [autre, sienne] of vues) {
      if (autre === element || !autre.isConnected) continue;
      const boite = autre.getBoundingClientRect();
      if (!(milieu > boite.left && milieu < boite.right)) continue;
      if (sienne.h < forme.h)
        Object.assign(sienne, { h: forme.h, v: forme.v, a: forme.a, versA: sienne.on ? sienne.versA : forme.versA });
      forme.h = 0;
    }
    if (forme.h > RIEN) return;
    forme.dessin.remove();
    vues.delete(element);
  }

  // ------------------------------------------------------------------------------------ une image, quand il en faut une
  let prochaine = 0,
    avant = 0,
    change = true;
  const calme = () => vue.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  function image(heure) {
    const dt = Math.min(0.032, avant ? (heure - avant) / 1000 : 0.016);
    prochaine = 0;
    // (Tant que la page s'ouvre, ses onglets se posent : la forme va à sa place sans mouvement.)
    const net = calme() || !(racine.pret ?? '').split(' ').includes('fil');
    if (change) suivre();
    change = false;
    let vivante = false;
    for (const [element, forme] of vues) {
      if (net) poser(forme);
      else if (avancer(forme, dt)) vivante = true;
      if (!element.isConnected && forme.h <= RIEN) partir(element, forme);
    }
    tracer();
    avant = vivante ? heure : 0;
    if (vivante) demander();
  }
  const demander = () => (prochaine ||= vue.requestAnimationFrame(image)),
    dire = () => {
      change = true;
      demander();
    },
    viser = element => {
      if (element === vise) return;
      vise = element;
      dire();
    };

  // ------------------------------------------------------------------------------------ ce qu'elle suit
  const regard = new vue.MutationObserver(dire);
  regard.observe(page.body, { attributes: true, attributeFilter: ['data-reglages', 'data-take'] });
  regard.observe(page.documentElement, {
    attributes: true,
    attributeFilter: ['data-scene', 'data-pret', 'data-montre'],
  });
  regard.observe(dossier, { attributes: true, attributeFilter: ['aria-expanded'] });
  for (const lieu of [grille, studio]) regard.observe(lieu, { attributes: true, attributeFilter: ['aria-current'] });
  // La rangée : un onglet ajouté, fermé, ouvert, tiré.
  let rangee = null;
  const taille = new vue.ResizeObserver(() => (barre.classList.contains('decoupee') ? tracer() : image(0)));
  function regarderRangee() {
    const ici = onglets.querySelector('.onglets-rangee');
    if (ici === rangee) return;
    if (rangee) taille.unobserve(rangee);
    if ((rangee = ici)) taille.observe(rangee);
  }
  new vue.MutationObserver(() => {
    regarderRangee();
    dire();
  }).observe(onglets, { childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'style'] });
  onglets.addEventListener('scroll', demander, { capture: true, passive: true });
  barre.addEventListener('pointerover', evenement =>
    viser(evenement.target.closest?.('.barre-lieux > button, .onglet') ?? null),
  );
  barre.addEventListener('pointerleave', () => viser(null));
  // L'échelle de Windows change sans que la fenêtre change de taille : un autre écran.
  (function echelle() {
    vue
      .matchMedia?.(`(resolution: ${vue.devicePixelRatio || 1}dppx)`)
      .addEventListener?.('change', () => (demander(), echelle()), { once: true });
  })();

  barre.prepend(dessin);
  taille.observe(barre);
  regarderRangee();
  return { demander };
}
