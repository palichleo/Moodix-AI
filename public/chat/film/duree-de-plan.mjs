/** La durée d'un plan : réglable tant qu'il n'est ni fait ni en train de se faire, fixe ensuite. Le même geste qu'au Studio. */
import { noeud } from '../../composants/noeud.mjs';
import { dureeReglable } from '../../studio/duree.mjs';
import { duree } from './mots.mjs';

/** Entre deux durées du geste, en secondes : le serveur rend ensuite la plus proche que le modèle sache faire. */
const PAS = 0.25;
/** Elle part une fois la main posée, en millisecondes. */
const POSEE = 350;

/** Une touche qui mène d'une durée à la suivante. */
const TOUCHE = /^(Arrow|Page)/;

/** Les durées du geste, de la plus courte à la plus longue que le modèle fasse. */
export function dureesDuGeste({ min, max }) {
  const rondes = [];
  for (let une = (Math.floor(min / PAS) + 1) * PAS; une < max; une += PAS) rondes.push(une);
  return [...new Set([min, ...rondes, max])];
}

/** `regler(secondes)` : au serveur ; rend vrai une fois le film relu, faux s'il a refusé ; `bouger()` : elle change sous la main. */
export function dureeDePlan({ regler, bouger }) {
  const element = noeud('span', { classe: 'film-duree' });
  let sienne = 0,
    // Celle qu'on veut, tant que le serveur ne l'a pas rendue ; `depart` : l'envoi qui s'en charge.
    voulue = null,
    depart = null,
    // Voulue d'une touche ; entre quoi et quoi.
    aTouche = false,
    liste = [],
    reglage = null;
  const tenue = () => ['tire', 'ecrite'].some(nom => reglage?.classList.contains(nom));

  /** D'une touche, elle change toujours : rendue à celle d'avant, on la demande plus loin, deux fois plus à chaque essai. */
  async function demander(envoi) {
    const avant = sienne,
      sens = Math.sign(voulue - avant),
      bout = sens > 0 ? liste.at(-1) : liste[0];
    let pris = await regler(voulue);
    for (let plus = PAS; pris && aTouche && depart === envoi && sienne === avant && voulue !== bout; plus *= 2) {
      voulue = sens > 0 ? Math.min(bout, voulue + plus) : Math.max(bout, voulue - plus);
      pris = await regler(voulue);
    }
  }
  function envoyer() {
    clearTimeout(depart);
    const envoi = (depart = setTimeout(async () => {
      await demander(envoi);
      // Changée encore pendant ce temps : la suivante est déjà en route.
      if (depart !== envoi) return;
      depart = voulue = null;
      if (!tenue()) reglage?.mettre(sienne);
      bouger();
    }, POSEE));
  }
  return {
    element,
    /** Telle qu'on la voit. */
    secondes: () => voulue ?? sienne,
    fixe(secondes) {
      clearTimeout(depart);
      depart = voulue = reglage = null;
      sienne = secondes;
      element.replaceChildren(noeud('span', { classe: 'mono', texte: duree(secondes) }));
    },
    /** `durees` : ce que le modèle sait faire (`{ min, max }`), une fois su. */
    reglable(secondes, nom, durees) {
      liste = durees ? dureesDuGeste(durees) : [secondes];
      sienne = secondes;
      if (!reglage) {
        reglage = dureeReglable({ nom, liste, valeur: secondes, dit: duree, change: neuve => ((voulue = neuve), bouger()), fini: envoyer });
        reglage.addEventListener('keydown', ({ key }) => (aTouche = TOUCHE.test(key)));
        reglage.addEventListener('pointerdown', () => (aTouche = false));
        element.replaceChildren(reglage);
      } else if (!tenue()) {
        if (!depart) voulue = null;
        reglage.mettre(voulue ?? secondes, liste);
      }
      reglage.setAttribute('aria-label', nom);
    },
  };
}
