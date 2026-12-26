/**
 * Une maquette ouverte dans son cadre enfermé (`sandbox="allow-scripts"`, sa politique vient du serveur) : elle ne peut que
 * tourner et envoyer des messages, dont l'appelant lit les champs qu'il attend.
 *
 *   const cadre = ouvrirUneMaquette({ hote, adresse, nom, largeur, hauteur, place, surArret, surMessage, surPret });
 *   cadre.fermer();
 *
 * `hote` : l'élément qui la contient, à la page ; `nom` : `<conversation>/<numéro>` ; `place` : où l'on en était dans la version
 * d'avant (`cadre.place` de celle-là), ce que sonde.js y a écrit et qu'elle seule relit. Rien n'est rendu (`null`) quand elle est
 * notée arrêtée (gardes.mjs) : `rouvrir: true` au clic de l'utilisateur seulement.
 *
 * La page lui demande un signe chaque seconde. Après cinq secondes de silence, elle est fermée et `surArret` dit pourquoi :
 * `'boucle'` (son script tourne sans fin) ou `'partie'` (elle a voulu ouvrir une autre page). Le navigateur fait tourner toutes
 * les maquettes ensemble, à part de la page : quand l'une boucle, les autres se taisent aussi. Toutes se ferment alors, puis
 * les autres se rouvrent. Si le navigateur ne lâche pas celle qui boucle, `surArret('figees')` : aucune ne s'ouvre plus avant
 * qu'Axolithe soit fermé et rouvert, et aucune n'est notée.
 */
import { noeud } from '../../composants/noeud.mjs';
import { estArretee, noterArretee, oublierArretee } from './gardes.mjs';

const CHAQUE = 1000,
  SILENCE = 5000,
  RELANCES = 3,
  ESSAIS = 20,
  /** Ce qu'une maquette peut faire garder de sa place, au plus. */
  PLACE_MAX = 65_536,
  VIDE = '/apercu/vide';

const ouvertes = new Set();
let veille = null,
  dernierTour = 0,
  // Le navigateur arrête ce qui boucle : rien ne s'ouvre avant (une promesse).
  menage = null,
  // Il ne l'a pas fait : à redemander avant d'en ouvrir une autre.
  figees = false,
  // Quand une maquette a été fermée par sa vue : si les autres se taisent depuis, c'est elle qui boucle.
  fermeeLe = -Infinity;

const attendre = ms => new Promise(ok => setTimeout(ok, ms));
const iframe = (adresse, { largeur = 1, hauteur = 1, ...traits }) => {
  // Enfermé avant d'avoir une adresse.
  const cadre = noeud('iframe', {
    sandbox: 'allow-scripts',
    referrerpolicy: 'no-referrer',
    style: `width:${largeur}px;height:${hauteur}px;border:0`,
    ...traits,
  });
  cadre.src = adresse;
  return cadre;
};

/** Une page vide s'ouvre-t-elle à côté des maquettes, en `ms` au plus ? Non : l'une d'elles boucle. */
function videSOuvre(ms) {
  const cadre = iframe(VIDE, { 'aria-hidden': 'true', tabindex: '-1' });
  Object.assign(cadre.style, { position: 'fixed', left: '0', top: '0', opacity: '0', pointerEvents: 'none' });
  return new Promise(ok => {
    cadre.addEventListener('load', () => ok(true));
    void attendre(ms).then(() => ok(false));
    document.body.append(cadre);
  }).finally(() => cadre.remove());
}
/**
 * Toutes les maquettes fermées, le navigateur garde celle qui boucle, et la suivante gèlerait avec elle. Un cadre vide ouvert
 * puis fermé la lui fait arrêter (mesuré : attendre cinq secondes sans lui ne suffit pas) ; le suivant s'ouvre, et tout se
 * rouvre après lui.
 */
function nettoyer() {
  menage ??= (async () => {
    figees = !(await videSOuvre(300));
    for (let essai = 1; figees && essai < ESSAIS; essai++) {
      await attendre(200);
      figees = !(await videSOuvre(300));
    }
    menage = null;
    for (const cadre of [...ouvertes].filter(({ element }) => !element)) {
      if (!figees) {
        monter(cadre);
        continue;
      }
      oublierArretee(cadre.nom);
      retirer(cadre);
      cadre.surArret?.('figees');
    }
  })();
}

function monter(cadre) {
  cadre.relances++;
  cadre.vecue = false;
  cadre.signe = performance.now();
  cadre.element = iframe(cadre.adresse, { classe: 'apercu-cadre', title: cadre.titre, name: cadre.place, largeur: cadre.largeur, hauteur: cadre.hauteur });
  cadre.element.addEventListener('load', () => {
    cadre.prete = true;
    cadre.envoyer({ quoi: 'vie' });
    cadre.surPret?.();
  });
  cadre.prete = false;
  cadre.hote.append(cadre.element);
}
function demonter(cadre) {
  cadre.element?.remove();
  cadre.element = null;
}

/** Un message d'une maquette : cru pour sa provenance seulement. */
function entendre({ source, data }) {
  const cadre = [...ouvertes].find(ouverte => ouverte.element && ouverte.element.contentWindow === source);
  if (!cadre || !data || typeof data !== 'object' || data.axolithe !== 'apercu') return;
  cadre.signe = performance.now();
  // Une fois chargée, elle répond : elle ne boucle pas en s'ouvrant.
  if (cadre.prete && data.quoi === 'vie' && !cadre.vecue) {
    cadre.vecue = true;
    cadre.relances = 1;
    oublierArretee(cadre.nom);
  }
  if (data.quoi === 'place') {
    if (typeof data.place === 'string' && data.place.length <= PLACE_MAX) cadre.place = data.place;
  } else if (data.quoi !== 'vie') cadre.surMessage?.(data);
}

/** Celle qui boucle, parmi les muettes : celle qui n'a jamais répondu, sinon celle où l'utilisateur est, sinon la dernière. */
function fautives(muettes) {
  if (muettes.every(cadre => cadre.signe <= fermeeLe)) return [];
  const jamais = muettes.filter(cadre => !cadre.vecue);
  if (jamais.length) return jamais.filter(cadre => cadre.relances === 1 || cadre.relances >= RELANCES);
  return [muettes.find(cadre => cadre.element === document.activeElement) ?? muettes.at(-1)];
}
function arreter(cadre, raison) {
  noterArretee(cadre.nom);
  retirer(cadre);
  cadre.surArret?.(raison);
}

let jugement = false;
async function juger() {
  jugement = true;
  const saine = await videSOuvre(1000);
  jugement = false;
  const montees = [...ouvertes].filter(cadre => cadre.element),
    muettes = montees.filter(cadre => performance.now() - cadre.signe > SILENCE);
  if (!muettes.length) return;
  // Les autres maquettes tournent : celles-ci ne bouclent pas, elles ne sont plus là.
  if (saine) return void muettes.forEach(cadre => arreter(cadre, 'partie'));
  const arretees = fautives(muettes);
  fermeeLe = -Infinity;
  montees.forEach(demonter);
  nettoyer();
  for (const cadre of arretees) arreter(cadre, 'boucle');
}

function veiller() {
  const ici = performance.now(),
    // La page elle-même a dormi (cachée, l'ordinateur en veille) : leur silence n'en dit rien.
    dormi = document.hidden || ici - dernierTour > 3 * CHAQUE;
  dernierTour = ici;
  let muette = false;
  for (const cadre of ouvertes) {
    if (!cadre.element) continue;
    if (dormi) cadre.signe = ici;
    muette ||= ici - cadre.signe > SILENCE;
    cadre.envoyer({ quoi: 'vie' });
  }
  if (muette && !jugement) void juger();
}

function retirer(cadre) {
  demonter(cadre);
  ouvertes.delete(cadre);
  if (ouvertes.size) return;
  clearInterval(veille);
  veille = null;
  window.removeEventListener('message', entendre);
}

export function ouvrirUneMaquette({ hote, adresse, nom, largeur, hauteur, titre = 'Maquette', place = '', rouvrir = false, surArret, surMessage, surPret }) {
  // (Notée aussi le temps de s'ouvrir : la même s'ouvre ailleurs dans cette page, elle ne s'est pas arrêtée.)
  if (!rouvrir && estArretee(nom) && ![...ouvertes].some(autre => autre.nom === nom)) return null;
  const cadre = {
    hote, adresse, nom, largeur, hauteur, titre, place, surArret, surMessage, surPret,
    // Combien de fois elle a été ouverte sans avoir encore répondu : la première, ou rouverte après une autre.
    relances: 0,
    element: null,
    envoyer: message => cadre.element?.contentWindow?.postMessage({ axolithe: 'apercu', ...message }, '*'),
    fermer: () => {
      if (!ouvertes.has(cadre)) return;
      // Fermée avant d'avoir répondu : rien ne dit qu'elle boucle.
      if (!cadre.vecue) oublierArretee(nom);
      retirer(cadre);
      fermeeLe = performance.now();
      nettoyer();
    },
  };
  // Notée le temps de s'ouvrir : si elle gèle la page, elle l'est encore au rechargement.
  noterArretee(nom);
  if (!ouvertes.size) {
    window.addEventListener('message', entendre);
    dernierTour = performance.now();
    veille = setInterval(veiller, CHAQUE);
  }
  ouvertes.add(cadre);
  if (figees) nettoyer();
  if (!menage) monter(cadre);
  return cadre;
}
