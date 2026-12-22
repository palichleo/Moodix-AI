/** Un son, là où il est : lire, son onde (un clic ou les flèches y vont), sa durée. */
import { icone, noeud } from '../../composants/noeud.mjs';
import { STEP } from '../../take-player.mjs';
import { waveLevels } from '../../take-tile.mjs';
import { duree } from './cadre.mjs';

/** Les traits de l'onde, et leur hauteur, en pixels. */
const TRAITS = 62,
  HAUT = 44,
  BAS = 4;

/** `niveaux` (de 0 à 1) ramenés au nombre de traits : le plus fort de chaque part. Sans eux, une onde plate. */
export function hauteurs(niveaux, traits = TRAITS) {
  if (!niveaux?.length) return Array(traits).fill(BAS);
  // Un son très bas le reste : son onde ne prend pas toute la hauteur.
  const fort = Math.max(0.5, ...niveaux);
  return Array.from({ length: traits }, (_, rang) => {
    const debut = Math.floor((rang * niveaux.length) / traits),
      part = niveaux.slice(debut, Math.max(debut + 1, Math.floor(((rang + 1) * niveaux.length) / traits)));
    return Math.max(BAS, Math.round((HAUT * Math.max(...part)) / fort));
  });
}

/** `sortie` : `{ originalUrl, waveUrl }` ; `nom` : « Prise 6 ». */
export function sonALire({ sortie, secondes, nom }) {
  const son = noeud('audio', { preload: 'none', src: sortie.originalUrl ?? '' }),
    lire = noeud('button', { classe: 'creation-lire', type: 'button' }, icone('play')),
    traits = hauteurs(null).map(haut => noeud('span', { style: `height:${haut}px` })),
    onde = noeud('div', { classe: 'creation-onde', role: 'slider', tabindex: '0', 'aria-label': `Position dans ${nom}`, 'aria-valuemin': '0' }, ...traits),
    temps = noeud('span', { classe: 'creation-temps mono' }),
    longueur = () => (Number.isFinite(son.duration) && son.duration > 0 ? son.duration : (secondes ?? 0));
  let voulu = null,
    dessine = null;

  function dire() {
    const total = longueur(),
      ici = voulu ?? son.currentTime ?? 0,
      joue = son.paused === false,
      part = total ? ici / total : 0;
    if (dessine !== joue) {
      dessine = joue;
      lire.replaceChildren(icone(joue ? 'pause' : 'play'));
      lire.setAttribute('aria-label', joue ? `Mettre ${nom} en pause` : `Lire ${nom}`);
    }
    traits.forEach((trait, rang) => trait.classList.toggle('lu', part > 0 && rang / TRAITS < part));
    temps.textContent = duree(joue || ici ? ici || 0.001 : total);
    onde.setAttribute('aria-valuemax', String(Math.round(total * 100) / 100));
    onde.setAttribute('aria-valuenow', String(Math.round(ici * 100) / 100));
    onde.setAttribute('aria-valuetext', `${duree(ici) || '00.00 S'} sur ${duree(total)}`);
  }
  /** À cet endroit, même avant que le son soit lu. */
  function aller(secondes) {
    const la = Math.min(longueur(), Math.max(0, secondes));
    if (son.readyState > 0) son.currentTime = la;
    else {
      voulu = la;
      son.preload = 'metadata';
      son.load();
    }
    dire();
  }
  const basculer = () => (son.paused === false ? son.pause() : void son.play()?.catch?.(() => {}));
  lire.onclick = basculer;
  onde.onclick = evenement => {
    const place = onde.getBoundingClientRect();
    aller(((evenement.clientX - place.left) / place.width) * longueur());
  };
  onde.onkeydown = evenement => {
    const pas = { ArrowLeft: -STEP, ArrowDown: -STEP, ArrowRight: STEP, ArrowUp: STEP }[evenement.key];
    if (evenement.key === ' ') basculer();
    else if (evenement.key === 'Home') aller(0);
    else if (evenement.key === 'End') aller(longueur());
    else if (pas) aller((voulu ?? son.currentTime ?? 0) + pas);
    else return;
    evenement.preventDefault();
  };
  son.addEventListener('loadedmetadata', () => {
    if (voulu !== null) son.currentTime = voulu;
    voulu = null;
    dire();
  });
  for (const quand of ['timeupdate', 'play', 'pause', 'ended']) son.addEventListener(quand, dire);
  void waveLevels(sortie.waveUrl).then(niveaux => {
    if (niveaux) hauteurs(niveaux).forEach((haut, rang) => (traits[rang].style.height = `${haut}px`));
  });
  dire();
  return noeud('div', { classe: 'creation-son' }, lire, onde, temps, son);
}
