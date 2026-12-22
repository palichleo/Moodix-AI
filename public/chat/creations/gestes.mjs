/**
 * Sous une prise : des boutons, et rien d'autre. À gauche ceux de l'écran du Studio, à droite « Ouvrir dans le Studio ».
 * Chacun est une icône, son nom se déroule au survol. Impossible ici : grisé, sa raison dans sa bulle.
 */
import { bouton } from '../../composants/bouton.mjs';
import { eteindre, eteint, noeud } from '../../composants/noeud.mjs';
import { ACTIONS, lacksEngine } from '../../output-actions.mjs';

/** Dans l'ordre. `verbe` : sous quel nom le serveur dit ce que les modèles d'ici savent faire. */
export const GESTES = {
  image: [
    { id: 'edit', mot: 'Modifier', icone: 'ecrit', verbe: 'edit', sinon: 'Aucun modèle ne sait modifier une image.' },
    { id: 'reangle', mot: 'Changer d’angle', icone: 'angle', verbe: 'turn', sinon: 'Aucun modèle ne sait changer l’angle d’une image ici : il faut Qwen Image Edit.' },
    { id: 'upscale', mot: 'Upscale', icone: 'upsc', verbe: 'upscale' },
    { id: 'animate', mot: 'Animer', icone: 'animer', verbe: 'animate' },
    { id: 'object', mot: 'En objet 3D', icone: 'objet', verbe: 'create_object' },
  ],
  video: [
    { id: 'extend', mot: 'Prolonger', icone: 'prol', verbe: 'extend_video' },
    { id: 'refilm', mot: 'Changer d’angle', icone: 'angle', verbe: 'refilm_video' },
    { id: 'upscale', mot: 'Upscale', icone: 'upsc', verbe: 'upscale' },
    { id: 'interpolate', mot: 'Interpoler', icone: 'fluid', verbe: 'interpolate' },
  ],
};
/** Ce que le serveur a dit reste vrai cinq secondes : un modèle peut arriver, le moteur se relancer. */
const FRAIS = 5000;

/** Pourquoi ce geste ne peut pas se faire ici, d'après `dites` (`GET /api/tools/actions`) ; '' quand il se peut. */
export function raisonDe({ id, verbe, sinon }, media, dites) {
  // Pas encore dit : on ne grise pas pour rien.
  if (!dites?.[verbe]) return '';
  const moteur = dites.engine?.[verbe]?.[media];
  if (dites[verbe].includes(media)) return '';
  if (moteur) return lacksEngine(moteur);
  return sinon ?? ACTIONS.find(action => action.id === id)?.missing?.(media) ?? 'Aucun modèle ne sait le faire ici.';
}

/** Un geste : son icône, son nom qui se déroule ; quand il n'en a pas la place (creations.css), sa bulle le dit. */
export function boutonDeGeste({ mot, icone }, action, classe = '') {
  const element = bouton({ mot, icone, sorte: 'doux', classe: `creation-geste ${classe}`.trim(), action }),
    nom = element.lastElementChild,
    dire = () => {
      if (eteint(element)) return;
      if (globalThis.getComputedStyle?.(nom).display === 'none') element.dataset.tip = mot;
      else delete element.dataset.tip;
    };
  element.setAttribute('aria-label', mot);
  element.addEventListener('pointerover', dire);
  element.addEventListener('focusin', dire);
  return element;
}

/**
 * `api` ; `agir(record, index, id)` ; `versStudio(record, index)` ; `empeche(id, record)` : une autre raison de ne pas
 * pouvoir (le modèle de chat ne voit pas les images), ou ''.
 */
export function gestesDesPrises({ api, agir, versStudio, empeche = () => '' }) {
  let dites = null,
    lue = 0,
    lecture = null;
  function lire() {
    if (lecture && Date.now() - lue < FRAIS) return lecture;
    lue = Date.now();
    lecture = Promise.resolve()
      .then(() => api('tools/actions'))
      .then(reponse => reponse.json())
      .then(neuves => void (dites = neuves))
      .catch(() => {});
    return lecture;
  }
  /** Les boutons de la prise `index` de `record`, posés dans `gestes` ; `studio` : « Ouvrir dans le Studio » seulement. */
  return function poser(gestes, record, index, { studio = false } = {}) {
    const media = record.mediaType ?? 'image',
      faits = (studio ? [] : (GESTES[media] ?? [])).map(geste => [geste, boutonDeGeste(geste, () => agir(record, index, geste.id))]),
      dire = () => {
        for (const [geste, element] of faits) eteindre(element, raisonDe(geste, media, dites) || empeche(geste.id, record));
      };
    gestes.replaceChildren(
      noeud('div', { classe: 'creation-actes' }, ...faits.map(([, element]) => element)),
      boutonDeGeste({ mot: 'Ouvrir dans le Studio', icone: 'studio' }, () => versStudio(record, index), 'studio'),
    );
    gestes.hidden = false;
    dire();
    if (!faits.length) return;
    void lire().then(dire);
    gestes.addEventListener('pointerenter', () => void lire().then(dire));
  };
}
