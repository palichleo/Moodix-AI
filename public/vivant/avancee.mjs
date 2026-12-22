/**
 * Une création qui se fait, la même partout : le métal couvre sa place et s'ouvre par le milieu sur l'image qui vient ;
 * où elle en est, en bas, au centre, dans son petit carré noir. Jamais le nom du modèle.
 *
 *   const suite = avancee(cadre, { image });      // `cadre` : l'élément positionné ; `image` : l'<img> sous le métal
 *   suite.dire({ mot: 'Chargement' });            // tant qu'elle ne compte pas encore
 *   suite.dire({ fraction: 0.43, apercu });       // `apercu` : l'adresse de l'image qu'elle a jusque-là
 *   await suite.finir(adresse);                   // l'image finie passe sous le métal, qui s'en va avant 100 %
 */
import { noeud } from '../composants/noeud.mjs';
import { avancer, vif } from './vif.mjs';

/** Le chiffre et l'image suivent l'avancée aussi vite que le métal (vif.mjs), fois par seconde. */
const VITESSE = 4;
/** À cette distance, l'avancée est arrivée. */
const PRES = 0.004;
/** Le flou de l'image au départ, en pixels. */
const FLOU = 14;
/** Au plus, en millisecondes : la lecture de l'image finie, puis l'ouverture (une fenêtre cachée ne dessine pas). */
const LECTURE = 1500,
  OUVERTURE = 3000;
/** Le temps que le pourcentage met à s'effacer (signe.css). */
const EFFACE = 450;

/** L'image de cette adresse, lue et prête à se peindre ; lente ou absente, elle n'arrête pas la fin. */
async function prete(adresse) {
  if (typeof Image !== 'function') return;
  const image = new Image();
  image.src = adresse;
  await Promise.race([image.decode().catch(() => {}), new Promise(suite => setTimeout(suite, LECTURE))]);
}

/** `petit` : dans une vignette ou un plan de film. `flou` : celui de l'image au départ. */
export function avancee(cadre, { image = null, petit = false, flou = FLOU, mot = 'Chargement' } = {}) {
  const calme = matchMedia('(prefers-reduced-motion: reduce)'),
    metal = vif('metal', { p: 0 }),
    compteur = noeud('span', {
      classe: petit ? 'pourcentage petit' : 'pourcentage',
      role: 'progressbar',
      'aria-label': 'Avancée de la création',
      'aria-valuemin': '0',
      'aria-valuemax': '100',
    });
  let but = 0,
    ici = 0,
    compte = false,
    dit = '',
    peinte = '',
    demande = 0,
    avant = 0,
    partie = false,
    auBout = () => {};
  cadre.append(metal, compteur);
  ecrire(mot);

  function ecrire(texte) {
    if (texte === dit) return;
    dit = texte;
    compteur.textContent = texte;
    compteur.setAttribute('aria-valuetext', texte);
    if (compte) compteur.setAttribute('aria-valuenow', String(Math.round(ici * 100)));
  }
  function peindre() {
    if (compte) ecrire(`${Math.round(ici * 100)}\u00a0%`);
    if (!image) return;
    const reste = 1 - ici,
      filtre = reste ? `blur(${(flou * reste ** 1.3).toFixed(1)}px)` : '';
    if (filtre === peinte) return;
    peinte = filtre;
    image.style.filter = filtre;
    image.style.transform = reste ? `scale(${(1 + 0.05 * reste).toFixed(3)})` : '';
  }
  function pas(heure) {
    const part = 1 - Math.exp((-VITESSE * Math.min(100, heure - avant)) / 1000);
    avant = heure;
    demande = 0;
    ici = Math.abs(but - ici) <= PRES ? but : ici + (but - ici) * part;
    peindre();
    if (ici === but) auBout();
    else demande = requestAnimationFrame(pas);
  }
  /** Vers `but`, en glissant ; d'un coup avec « moins d'animations », ou `net`. */
  function glisser(net = calme.matches) {
    avancer(metal, but, { net });
    if (net || ici === but) {
      if (demande) cancelAnimationFrame(demande);
      demande = 0;
      ici = but;
      peindre();
      auBout();
    } else if (!demande) {
      avant = performance.now();
      demande = requestAnimationFrame(pas);
    }
  }
  function montrer(adresse) {
    if (!image || !adresse) return;
    image.hidden = false;
    // (Le navigateur garde l'image d'avant jusqu'à ce que la suivante soit là.)
    if (image.getAttribute('src') !== adresse) image.src = adresse;
  }
  function partir() {
    partie = true;
    if (demande) cancelAnimationFrame(demande);
    demande = 0;
    metal.remove();
  }
  peindre();

  return {
    /** `fraction` de 0 à 1 ; sans elle, `mot` dit pourquoi. Un nouvel essai peut la faire reculer. */
    dire({ fraction = null, mot = '', apercu = '' } = {}) {
      if (partie) return;
      montrer(apercu);
      compte = Number.isFinite(fraction);
      if (!compte) return void (mot && ecrire(mot));
      but = Math.min(1, Math.max(0, fraction));
      glisser();
    },
    /** Faite : `adresse`, son image. Rend la main quand le métal n'est plus là. */
    async finir(adresse = '') {
      if (partie) return;
      if (adresse) await prete(adresse);
      if (partie) return;
      montrer(adresse);
      but = 1;
      compte = true;
      await new Promise(suite => {
        const secours = setTimeout(() => glisser(true), OUVERTURE);
        auBout = () => {
          clearTimeout(secours);
          suite();
        };
        glisser();
      });
      if (partie) return;
      partir();
      compteur.classList.add('part');
      setTimeout(() => compteur.remove(), EFFACE);
    },
    /** Ratée ou arrêtée : plus rien d'elle sur son cadre. */
    arreter() {
      if (partie) return;
      partir();
      compteur.remove();
      if (!image) return;
      image.hidden = true;
      image.removeAttribute('src');
      image.style.filter = image.style.transform = '';
    },
    /** Jusqu'où le métal est ouvert, de 0 à 1. */
    ou: () => ici,
  };
}
