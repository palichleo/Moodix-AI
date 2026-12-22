/**
 * Une durée qui se règle en maintenant la souris et en glissant : à droite plus, à gauche moins ; un trait dit où l'on
 * est. Un simple clic : au clavier. La même dans la colonne du Studio et pour chaque plan (duree.css).
 *
 *   dureeReglable({ nom: 'Durée', liste: [0.7, 1.04, …], valeur, change: secondes => … })
 *
 * `liste` : ce que le modèle sait faire, du plus court au plus long ; une durée écrite prend la plus proche.
 * `change` est appelé pendant qu'on glisse, à chaque durée ; `fini`, une fois lâchée ou écrite.
 */
import { eteindre, eteint, noeud } from '../composants/noeud.mjs';

/** Toute l'étendue du modèle tient dans ce geste, en pixels ; en dessous de tant, c'est un clic. */
export const ETENDUE = 220,
  CLIC = 3;
const AIDE = 'Glissez, ou cliquez pour l’écrire';

/** La durée de la liste la plus proche de `secondes`. */
export const plusProche = (liste, secondes) =>
  liste.reduce((mieux, une) => (Math.abs(une - secondes) < Math.abs(mieux - secondes) ? une : mieux), liste[0]);
/** Où mène un glissé de `pixels` parti de `depart`. */
export const glissee = (liste, depart, pixels) => plusProche(liste, depart + (pixels / ETENDUE) * (liste.at(-1) - liste[0]));
/** « 6,04 », « 6.04 s », « 1:05 » : des secondes ; autre chose : null. */
export function lireLaDuree(texte) {
  const lu = /^(?:(\d+):)?(\d+(?:[.,]\d*)?|[.,]\d+)\s*s?$/i.exec(String(texte).trim());
  return lu ? Number(lu[1] ?? 0) * 60 + Number(lu[2].replace(',', '.')) : null;
}

export function dureeReglable({ nom = 'Durée', liste, valeur, dit, change, fini, eteint: raison = '', classe = '' }) {
  const mot = noeud('span'),
    part = noeud('b'),
    trait = noeud('i', { classe: 'duree-trait', 'aria-hidden': 'true' }, part),
    element = noeud('span', { classe: ['neuf duree mono', classe].filter(Boolean).join(' '), role: 'slider', tabindex: '0', 'aria-label': nom, data: { nom: AIDE, tip: AIDE } }, mot, trait);
  let prise = null,
    champ = null;
  element.mettre = (secondes, neuve = liste) => {
    liste = neuve;
    valeur = secondes;
    mot.textContent = dit(valeur);
    const avance = liste.at(-1) > liste[0] ? (valeur - liste[0]) / (liste.at(-1) - liste[0]) : 1;
    part.style.width = (100 * Math.max(0, Math.min(1, avance))).toFixed(1) + '%';
    for (const [cle, dite] of [['min', liste[0]], ['max', liste.at(-1)], ['now', valeur], ['text', mot.textContent]]) element.setAttribute('aria-value' + cle, String(dite));
  };
  const prendre = secondes => {
    if (secondes === valeur) return false;
    element.mettre(secondes);
    change?.(secondes);
    return true;
  };
  element.onpointerdown = evenement => {
    if (evenement.button || champ || eteint(element)) return;
    evenement.preventDefault();
    evenement.stopPropagation();
    element.focus({ preventScroll: true, focusVisible: false });
    element.setPointerCapture?.(evenement.pointerId);
    prise = { x: evenement.clientX, valeur, bouge: false };
  };
  element.onpointermove = evenement => {
    if (!prise) return;
    const pixels = evenement.clientX - prise.x;
    if (!prise.bouge && Math.abs(pixels) < CLIC) return;
    prise.bouge = true;
    element.classList.add('tire');
    prendre(glissee(liste, prise.valeur, pixels));
  };
  element.onpointerup = element.onpointercancel = evenement => {
    if (!prise) return;
    const { bouge, valeur: avant } = prise;
    prise = null;
    element.classList.remove('tire');
    if (evenement.type === 'pointercancel') return void prendre(avant);
    if (!bouge) ecrire();
    else if (valeur !== avant) fini?.(valeur);
  };
  element.onkeydown = evenement => {
    if (champ || eteint(element)) return;
    const ici = liste.indexOf(plusProche(liste, valeur)),
      vers = { ArrowLeft: ici - 1, ArrowDown: ici - 1, ArrowRight: ici + 1, ArrowUp: ici + 1, PageDown: ici - 5, PageUp: ici + 5, Home: 0, End: liste.length - 1 }[evenement.key];
    if (vers === undefined && !/^[\d.,]$/.test(evenement.key) && evenement.key !== 'Enter') return;
    evenement.preventDefault();
    evenement.stopPropagation();
    if (vers === undefined) return ecrire(evenement.key === 'Enter' ? '' : evenement.key);
    if (prendre(liste[Math.max(0, Math.min(liste.length - 1, vers))])) fini?.(valeur);
  };
  /** Un champ à la place du mot : Entrée ou un clic ailleurs prend la durée, Échap la laisse. */
  function ecrire(debut = '') {
    champ = noeud('input', { type: 'text', inputmode: 'decimal', 'aria-label': `${nom}, en secondes`, value: debut || String(valeur).replace('.', ',') });
    champ.value = champ.getAttribute('value');
    element.classList.add('ecrite');
    element.append(champ);
    champ.focus();
    if (!debut) champ.select?.();
    const fermer = garde => {
      if (!champ) return;
      const lue = garde ? lireLaDuree(champ.value) : null,
        avait = document.activeElement === champ;
      champ.remove();
      champ = null;
      element.classList.remove('ecrite');
      if (avait) element.focus({ preventScroll: true });
      if (lue !== null && prendre(plusProche(liste, lue))) fini?.(valeur);
    };
    champ.onpointerdown = evenement => evenement.stopPropagation();
    champ.onblur = () => fermer(true);
    champ.onkeydown = evenement => {
      evenement.stopPropagation();
      if (evenement.key !== 'Enter' && evenement.key !== 'Escape') return;
      evenement.preventDefault();
      fermer(evenement.key === 'Enter');
    };
  }
  element.mettre(valeur);
  if (raison) eteindre(element, raison);
  return element;
}
