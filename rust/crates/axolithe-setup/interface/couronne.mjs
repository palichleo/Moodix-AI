/**
 * La couronne de l'installateur : une seule toile, de la taille de la fenêtre, sous le texte. Son dessin et son état sont
 * ceux d'Axolithe (/vivant/eclipse.mjs) ; ici, quand la dessiner, et à quel prix.
 *
 * Pleine cadence pendant un mouvement, 30 images par seconde quand elle vit seulement, aucune quand la fenêtre est
 * réduite ou qu'elle est éteinte. Une machine qui ne suit pas la dessine moins fine, puis moins souvent, puis plus du tout :
 * il reste une image fixe, refaite seulement quand quelque chose change. La même sans carte graphique, et avec « moins
 * d'animations » (mais dessinée par la carte).
 */
import * as astre from '/vivant/eclipse.mjs';
import { ajouter, preparer } from '/vivant/gl.mjs';

const PLEINE = 1000 / 60,
  LOGICIEL = /swiftshader|basic render|llvmpipe|softpipe|software/i;
/** Ce qu'on en demande à la machine : la finesse (1 : deux à trois pixels dessinés pour un), les images par seconde au repos. */
export const ALLURES = [
  { finesse: 1, repos: 30 },
  { finesse: 0.75, repos: 30 },
  { finesse: 0.5, repos: 30 },
  { finesse: 0.5, repos: 15 },
];

/**
 * Une image est venue `ecart` ms après la précédente, attendue après `vise`. `j` : { retard, allure }. Plus d'une seconde de
 * retard d'affilée : l'allure d'après, ou l'image fixe tout de suite quand la machine est loin du compte. Rend vrai quand
 * l'allure change ; `ALLURES[j.allure]` n'existe plus : l'image fixe.
 */
export function juger(j, ecart, vise) {
  const k = 1 - Math.exp(-ecart / 800);
  j.retard += ((ecart > vise * 1.3 + 5 ? 1 : 0) - j.retard) * k;
  if (j.retard < 0.8) return false;
  j.allure = ecart > 4 * vise ? ALLURES.length : j.allure + 1;
  j.retard = 0;
  return true;
}
/** Combien de pixels dessinés pour un de la page : deux au moins, trois au plus ; jamais moins d'un, même ralentie. */
export const finesse = (echelle, part = 1) => Math.max(1, Math.min(3, Math.max(2, echelle || 1)) * part);

/** `toile` : le canvas de la page. `suivre(etat)` : après chaque pas, pour ce qui l'accompagne (le nombre). */
export function poserCouronne(toile, { suivre = () => {}, vue = globalThis } = {}) {
  const page = vue.document,
    calme = vue.matchMedia?.('(prefers-reduced-motion: reduce)') ?? { matches: false },
    e = astre.eclipse(),
    j = { retard: 0, allure: 0 },
    // Une toile ordinaire, à la même place : l'image fixe, et l'anneau en attendant la carte. (Dessinée par le processeur :
    // elle non plus n'attend pas la carte.)
    peinte = toile.cloneNode();
  let carte = null, // { voiles, bords } : les deux dessins, prêts
    figee = false, // l'image fixe, pour de bon ou jusqu'au retour de la carte
    image = null,
    travail = null,
    demande = 0,
    minuterie = 0,
    dernier = 0,
    images = 0,
    ouverte = 0,
    taille = { l: 0, h: 0 };

  function ouvrir() {
    ouverte = vue.performance.now();
    let voiles = null,
      bords = null;
    const rate = () => {
      figee = true;
      reveiller();
    };
    const pret = () => {
      if (!voiles || !bords) return;
      carte = { voiles, bords, nappe: null };
      toile.hidden = false;
      peinte.hidden = true;
      figee = false;
      reveiller();
    };
    preparer(toile, astre.VOILES.fragment, astre.VOILES.valeurs, { alpha: true, premultipliedAlpha: true }, fait => ((voiles = fait) ? pret() : rate()), vue);
    // Les deux se préparent ensemble (sans carte graphique, le premier a déjà dit non).
    const gl = figee ? null : toile.getContext('webgl');
    // La « carte » est le processeur lui-même : il a une installation à écrire.
    if (gl && LOGICIEL.test(gl.getParameter(gl.getExtension('WEBGL_debug_renderer_info')?.UNMASKED_RENDERER_WEBGL ?? gl.RENDERER))) {
      j.allure = ALLURES.length;
      gl.getExtension('WEBGL_lose_context')?.loseContext();
      return rate();
    }
    if (gl) ajouter(gl, astre.BORDS.fragment, astre.BORDS.valeurs, fait => ((bords = fait) ? pret() : rate()), vue);
  }
  function figer() {
    carte = null;
    figee = true;
    toile.hidden = true;
    peinte.hidden = false;
    reveiller();
  }

  // ---------------------------------------------------------------------------------- dessiner
  function ajuster(une, fin) {
    const l = Math.round(taille.l * fin),
      h = Math.round(taille.h * fin);
    if (une.width !== l || une.height !== h) {
      une.width = l;
      une.height = h;
    }
    return l / taille.l;
  }
  function dessiner() {
    if (!taille.l) return;
    images++;
    if (carte) {
      const fin = ajuster(toile, finesse(vue.devicePixelRatio, ALLURES[j.allure]?.finesse));
      return astre.tracerEnDeux(carte, e, fin, toile.height, 1);
    }
    // (Elle ne sert presque jamais : seulement si la carte ne peut pas, ou tarde.)
    if (!image && (figee || (ouverte && vue.performance.now() - ouverte > 300))) {
      image = new vue.Image();
      image.onload = () => ((image.prete = true), reveiller());
      image.src = astre.IMAGE;
    }
    const fin = ajuster(peinte, Math.min(2, vue.devicePixelRatio || 1)),
      c = peinte.getContext('2d', { willReadFrequently: true });
    c.clearRect(0, 0, peinte.width, peinte.height);
    astre.peindre(c, e, fin, image?.prete ? image : null, (large, haut) => {
      travail ??= page.createElement('canvas');
      if (travail.width !== large || travail.height !== haut) {
        travail.width = large;
        travail.height = haut;
      }
      return { toile: travail, d: travail.getContext('2d') };
    });
  }

  // ---------------------------------------------------------------------------------- quand
  const immobile = () => figee || calme.matches;
  function tour(heure) {
    demande = 0;
    if (page.hidden) return;
    if (immobile()) {
      astre.poser(e);
      dessiner();
      return suivre(e);
    }
    const vise = astre.bouge(e) ? PLEINE : 1000 / ALLURES[j.allure].repos,
      ecart = heure - dernier;
    if (dernier && ecart < vise - 3) return suite(vise, heure);
    if (dernier && carte && juger(j, ecart, vise) && !ALLURES[j.allure]) {
      carte.voiles.gl.getExtension('WEBGL_lose_context')?.loseContext();
      return figer();
    }
    astre.pas(e, dernier ? Math.min(0.1, ecart / 1000) : 0.016);
    dernier = heure;
    dessiner();
    suivre(e);
    // Éteinte : plus rien ne vit, jusqu'au prochain changement.
    if (astre.morte(e)) dernier = 0;
    else suite(vise, heure);
  }
  /** Entre deux images, elle dort : elle ne se réveille pas à chaque image de l'écran. */
  function suite(vise, heure) {
    const attente = dernier + vise - heure;
    if (attente < 20) demande = vue.requestAnimationFrame(tour);
    else minuterie = vue.setTimeout(() => ((minuterie = 0), (demande = vue.requestAnimationFrame(tour))), attente - 13);
  }
  function reveiller() {
    if (page.hidden) return;
    if (minuterie) {
      vue.clearTimeout(minuterie);
      minuterie = 0;
    }
    demande ||= vue.requestAnimationFrame(tour);
  }
  const changer = geste => (...quoi) => {
    geste(e, ...quoi);
    reveiller();
  };

  toile.hidden = true;
  peinte.removeAttribute('id');
  toile.after(peinte);
  toile.addEventListener('webglcontextlost', evenement => {
    evenement.preventDefault();
    if (carte) figer();
  });
  toile.addEventListener('webglcontextrestored', () => ALLURES[j.allure] && ouvrir());
  page.addEventListener('visibilitychange', () => {
    dernier = 0;
    if (!page.hidden) return reveiller();
    vue.clearTimeout(minuterie);
    vue.cancelAnimationFrame(demande);
    minuterie = demande = 0;
  });
  calme.addEventListener?.('change', () => ((dernier = 0), reveiller()));
  new vue.ResizeObserver(([{ contentRect: boite }]) => {
    taille = { l: boite.width, h: boite.height };
    reveiller();
  }).observe(toile.parentElement);
  // La carte prépare son dessin une fois la première image à l'écran : ouvrir la sienne tient la page 150 ms.
  let ouvert = false;
  const uneFois = () => {
    if (ouvert) return;
    ouvert = true;
    ouvrir();
  };
  vue.setTimeout(uneFois, 400);
  if (vue.PerformanceObserver) new vue.PerformanceObserver(() => vue.setTimeout(uneFois)).observe({ type: 'paint', buffered: true });

  return {
    placer: changer(astre.placer),
    avancer: changer(astre.avancer),
    eclairer: changer(astre.eclairer),
    finir: changer(astre.finir),
    /** L'avancée voulue ; null : entière. */
    but: () => e.but,
    finit: () => e.finit,
    calme: immobile,
    /** Pour les essais et la mesure. */
    etat: () => ({ dessin: carte ? 'carte' : figee ? 'image' : 'attend', allure: j.allure, images, tourne: Boolean(demande || minuterie), fin: carte ? toile.width / (taille.l || 1) : 0, ...e }),
  };
}
