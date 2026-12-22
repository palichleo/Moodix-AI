/**
 * Un objet 3D dans son cadre : son image, jusqu'à ce qu'on le prenne ; il se tourne alors à la main. Son fichier n'est lu
 * qu'à ce moment, et rendu quand il sort de l'écran. Sans bouger, un clic l'ouvre en grand.
 */
import { mountViewer } from '../../object-viewer.mjs';
import { suivreLaVue } from './vue.mjs';

/** En dessous, en pixels, c'est un clic. */
const GLISSE = 4;
/** Ce que fait une flèche. */
const PAS = { ArrowLeft: [-24, 0], ArrowRight: [24, 0], ArrowUp: [0, -24], ArrowDown: [0, 24] };

export function objetATourner({ cadre, ouvrir }, adresse, { monter = mountViewer } = {}) {
  let pris = null,
    bouge = 0,
    vue = null,
    lecture = null;
  function lire() {
    lecture ??= monter(cadre, adresse).then(
      prete => {
        vue = prete;
        // La main reste sur le bouton : la molette, elle, fait défiler la conversation.
        vue.canvas.tabIndex = -1;
        vue.canvas.setAttribute('aria-hidden', 'true');
        cadre.classList.add('tourne');
      },
      () => void (lecture = null),
    );
    return lecture;
  }
  suivreLaVue(cadre, vu => {
    if (vu || !vue) return;
    vue.close();
    vue = lecture = null;
    cadre.classList.remove('tourne');
  });
  const { onclick } = ouvrir;
  // Le clic suit le relâchement : celui d'un objet qu'on vient de tourner n'ouvre rien.
  ouvrir.onclick = evenement => {
    const tourne = bouge >= GLISSE;
    bouge = 0;
    if (!tourne) onclick?.(evenement);
  };
  ouvrir.addEventListener('dragstart', evenement => evenement.preventDefault());
  ouvrir.addEventListener('pointerdown', evenement => {
    if (evenement.button) return;
    pris = [evenement.clientX, evenement.clientY];
    bouge = 0;
    ouvrir.setPointerCapture?.(evenement.pointerId);
  });
  ouvrir.addEventListener('pointermove', evenement => {
    if (!pris) return;
    const x = evenement.clientX - pris[0],
      y = evenement.clientY - pris[1];
    bouge = Math.max(bouge, Math.hypot(x, y));
    if (bouge < GLISSE) return;
    pris = [evenement.clientX, evenement.clientY];
    void lire();
    vue?.turn(x, y);
  });
  ouvrir.addEventListener('pointerup', () => (pris = null));
  ouvrir.addEventListener('pointercancel', () => {
    pris = null;
    bouge = 0;
  });
  ouvrir.addEventListener('keydown', evenement => {
    const pas = PAS[evenement.key];
    if (!pas) return;
    evenement.preventDefault();
    void lire().then(() => vue?.turn(...pas));
  });
}
