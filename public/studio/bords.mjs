/**
 * Les bords qu'on tire : la largeur des prises, la hauteur de la bobine (bords.css). Rien au repos, un trait quand on
 * s'en approche. Double-clic : replier ou rétablir. Au clavier : flèches, Début, Fin, Entrée. Les tailles sont gardées.
 *
 * Une petite fenêtre : les prises se resserrent, puis la bobine se replie, puis les prises se ferment ; la colonne, la
 * scène et la saisie ne cèdent jamais. Ce que l'utilisateur avait choisi revient avec la place.
 */
import { noeud } from '../composants/noeud.mjs';

export const PRISES = { min: 166, max: 300, deux: 240 },
  BOBINE = { pliee: 40, seuil: 104, min: 150, depart: 216, max: 400 },
  /** Ce que la scène garde toujours. */
  SCENE = { largeur: 560, hauteur: 360 },
  COLONNE = 300;
const borne = (valeur, bas, haut) => Math.min(haut, Math.max(bas, valeur));

/** La hauteur qu'une bobine tirée jusqu'à `voulue` prend : repliée d'un coup sous le seuil. */
export const hauteurDeBobine = voulue => (voulue < BOBINE.seuil ? BOBINE.pliee : Math.round(borne(voulue, BOBINE.min, BOBINE.max)));
export const largeurDesPrises = voulue => Math.round(borne(voulue, PRISES.min, PRISES.max));
/**
 * Ce que les deux panneaux prennent vraiment dans une fenêtre, d'après ce que l'utilisateur a choisi.
 * `prises` à 0 : le panneau est fermé.
 */
export function placer({ largeur, hauteur }, { prises, bobine }) {
  const reste = largeur - COLONNE - SCENE.largeur,
    serrees = reste < PRISES.min ? 0 : Math.min(prises, reste),
    libre = hauteur - SCENE.hauteur;
  return { prises: serrees, bobine: bobine === BOBINE.pliee || libre < BOBINE.min ? BOBINE.pliee : Math.min(bobine, libre) };
}

/**
 * Un bord. `axe` : 'x' (la largeur d'un panneau à droite) ou 'y' (la hauteur d'un panneau en bas) ; `lire()` sa taille,
 * `tirer(taille)` pendant le geste, `garder(taille)` ensuite, `replier()` au double-clic.
 */
export function bord({ axe, nom, bornes, lire, tirer, garder, replier }) {
  const vertical = axe === 'y',
    element = noeud('div', {
      classe: `neuf bord ${vertical ? 'bord-haut' : 'bord-gauche'}`,
      role: 'separator',
      tabindex: '0',
      'aria-orientation': vertical ? 'horizontal' : 'vertical',
      'aria-label': nom,
      'aria-valuemin': bornes[0],
      'aria-valuemax': bornes[1],
    });
  let prise = null;
  const lieu = evenement => (vertical ? evenement.clientY : evenement.clientX),
    mettre = (taille, geste) => {
      geste(taille);
      element.dire();
    };
  element.dire = () => element.setAttribute('aria-valuenow', String(lire()));
  element.onpointerdown = evenement => {
    if (evenement.button) return;
    evenement.preventDefault();
    element.setPointerCapture?.(evenement.pointerId);
    element.classList.add('tire');
    prise = { ou: lieu(evenement), taille: lire(), bouge: false };
  };
  element.onpointermove = evenement => {
    if (!prise) return;
    const ecart = prise.ou - lieu(evenement);
    if (!prise.bouge && Math.abs(ecart) < 3) return;
    prise.bouge = true;
    mettre(prise.taille + ecart, tirer);
  };
  element.onpointerup = element.onpointercancel = evenement => {
    if (!prise) return;
    const { bouge, taille } = prise;
    prise = null;
    element.classList.remove('tire');
    if (evenement.type === 'pointercancel') mettre(taille, tirer);
    else if (bouge) mettre(lire(), garder);
  };
  element.ondblclick = () => (replier(), element.dire());
  element.onkeydown = evenement => {
    const pas = evenement.shiftKey ? 48 : 12,
      [plus, moins] = vertical ? ['ArrowUp', 'ArrowDown'] : ['ArrowLeft', 'ArrowRight'],
      vers = { [plus]: lire() + pas, [moins]: lire() - pas, Home: bornes[0], End: bornes[1] }[evenement.key];
    if (vers === undefined && evenement.key !== 'Enter') return;
    evenement.preventDefault();
    evenement.stopPropagation();
    if (vers === undefined) element.ondblclick();
    else mettre(vers, garder);
  };
  element.dire();
  return element;
}

const CLE = 'axolithe.studio.bords';
/**
 * Les deux bords du Studio, posés dans `racine` : elle porte `--prises` et `--bobine` (en px), `data-prises` ('une',
 * 'deux' ou 'fermees') et `data-bobine` ('pliee' ou 'ouverte'). `change()` : appelé quand une taille a changé.
 * La bobine a deux hauteurs, chacune gardée : ouverte au départ pour une vidéo, repliée pour une image, un son, un objet
 * (`pour(video)`).
 */
export function bordsDuStudio({ racine, prises, bobine, garde = globalThis.localStorage, change = () => {} }) {
  const choisi = { prises: PRISES.max, bobine: BOBINE.depart, avant: BOBINE.depart },
    autre = { bobine: BOBINE.pliee, avant: BOBINE.depart };
  let video = true;
  try {
    const lu = JSON.parse(garde?.getItem(CLE) ?? 'null');
    if (Number.isFinite(lu?.prises)) choisi.prises = largeurDesPrises(lu.prises);
    for (const [ici, la] of [[choisi, lu], [autre, lu?.autres]]) {
      if (Number.isFinite(la?.bobine)) ici.bobine = hauteurDeBobine(la.bobine);
      if (Number.isFinite(la?.avant)) ici.avant = Math.max(BOBINE.min, hauteurDeBobine(la.avant));
    }
  } catch {
    // Illisible : les tailles de départ.
  }
  let vue = null;
  function poser() {
    const { clientWidth: largeur, clientHeight: hauteur } = racine;
    // (Pas encore à l'écran : au premier dessin.)
    const neuve = largeur > 0 && hauteur > 0 ? placer({ largeur, hauteur }, choisi) : choisi;
    if (vue?.prises === neuve.prises && vue?.bobine === neuve.bobine) return;
    vue = { prises: neuve.prises, bobine: neuve.bobine };
    racine.style.setProperty('--prises', vue.prises + 'px');
    racine.style.setProperty('--bobine', vue.bobine + 'px');
    racine.dataset.prises = !vue.prises ? 'fermees' : vue.prises < PRISES.deux ? 'une' : 'deux';
    racine.dataset.bobine = vue.bobine === BOBINE.pliee ? 'pliee' : 'ouverte';
    droite.dire();
    bas.dire();
    change(vue);
  }
  const garder = () => {
      const { prises: largeur, ...ici } = choisi,
        [filme, autres] = video ? [ici, autre] : [autre, ici];
      try {
        garde?.setItem(CLE, JSON.stringify({ prises: largeur, ...filme, autres }));
      } catch {
        // Stockage refusé : gardées le temps de la page.
      }
    },
    larges = taille => ((choisi.prises = largeurDesPrises(taille)), poser()),
    hautes = taille => {
      choisi.bobine = hauteurDeBobine(taille);
      if (choisi.bobine !== BOBINE.pliee) choisi.avant = choisi.bobine;
      poser();
    };
  const droite = bord({
      axe: 'x', nom: 'Largeur du panneau des prises', bornes: [PRISES.min, PRISES.max], lire: () => vue?.prises ?? choisi.prises,
      tirer: larges, garder: taille => (larges(taille), garder()), replier: () => (larges(choisi.prises > PRISES.min ? PRISES.min : PRISES.max), garder()),
    }),
    bas = bord({
      axe: 'y', nom: 'Hauteur de la bobine', bornes: [BOBINE.pliee, BOBINE.max], lire: () => vue?.bobine ?? choisi.bobine,
      // (D'un cran au clavier, une bobine repliée s'ouvre : 12 px de plus la laisseraient sous le seuil.)
      tirer: hautes, garder: taille => (hautes(choisi.bobine === BOBINE.pliee && taille > BOBINE.pliee && taille < BOBINE.seuil ? choisi.avant : taille), garder()),
      replier: () => plier(choisi.bobine !== BOBINE.pliee),
    });
  /** Replie la bobine, ou la rend comme elle était. */
  function plier(oui) {
    choisi.bobine = oui ? BOBINE.pliee : choisi.avant;
    poser();
    garder();
  }
  /** Ce qu'on crée : une vidéo (ou un plan de la bobine), ou autre chose. Chacun retrouve sa hauteur. */
  function pour(filme) {
    if (filme === video) return;
    video = filme;
    const { bobine: haute, avant } = choisi;
    Object.assign(choisi, autre);
    Object.assign(autre, { bobine: haute, avant });
    poser();
  }
  prises.append(droite);
  bobine.append(bas);
  poser();
  if (typeof ResizeObserver === 'function') new ResizeObserver(poser).observe(racine);
  return { poser, plier, pour, pliee: () => vue.bobine === BOBINE.pliee, vue: () => ({ ...vue }) };
}
