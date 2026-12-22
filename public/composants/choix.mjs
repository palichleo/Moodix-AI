/**
 * Quelques mots en ligne, un seul choisi (choix.css) :
 *   choix({ nom: 'Mouvement', choix: [{ id: 'fige', mot: 'Figé' }, { id: '24', mot: '24 i/s' }], choisi: '24', change })
 * Au clavier : un seul arrêt, les flèches passent de l'un à l'autre. Au-delà de cinq mots, prenez le menu.
 */
import { eteindre, eteint, icone, noeud } from './noeud.mjs';

export function choix({ nom, choix: liste, choisi = null, change }) {
  if (!nom) throw new Error('Un choix a toujours un nom.');
  const boutons = liste.map(({ id, mot, icone: signe, eteint: raison }) => {
      const element = noeud('button', { type: 'button', role: 'radio', data: { id } }, signe && icone(signe), noeud('span', { texte: mot }));
      element.onclick = () => prendre(element);
      if (raison) eteindre(element, raison);
      return element;
    }),
    rangee = noeud('div', { classe: 'neuf choix', role: 'radiogroup', 'aria-label': nom }, ...boutons);
  rangee.mettre = id => {
    let arret = false;
    for (const element of boutons) {
      const oui = element.dataset.id === String(id);
      element.setAttribute('aria-checked', String(oui));
      element.tabIndex = oui ? 0 : -1;
      arret ||= oui;
    }
    if (!arret && boutons[0]) boutons[0].tabIndex = 0;
  };
  function prendre(element) {
    if (eteint(element) || element.getAttribute('aria-checked') === 'true') return;
    rangee.mettre(element.dataset.id);
    change?.(element.dataset.id);
  }
  rangee.onkeydown = evenement => {
    const pas = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[evenement.key],
      ici = boutons.indexOf(document.activeElement);
    if (!pas || ici < 0) return;
    evenement.preventDefault();
    for (let i = 1; i <= boutons.length; i++) {
      const suivant = boutons[(ici + pas * i + boutons.length * i) % boutons.length];
      if (eteint(suivant)) continue;
      suivant.focus();
      return prendre(suivant);
    }
  };
  rangee.mettre(choisi);
  return rangee;
}
