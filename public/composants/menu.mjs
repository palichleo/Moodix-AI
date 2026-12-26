/**
 * Le menu : un panneau de lignes (menu.css). Un seul dessin pour « … », le clic droit et les listes.
 *
 *   ouvrirMenu(bouton, [{ mot: 'Renommer', icone: 'ecrit', action }, null, { mot: 'Supprimer', icone: 'corb', action }])
 *   menuChoix({ nom: 'Autorisations', choix: [{ id: 'demander', mot: 'Demander' }, …], choisi, change })
 *
 * Une ligne : `mot`, `icone`, `note` (en mono, à droite), `dit` (une précision, dessous), `bulle`, `choisi` (true ou false : un choix), `eteint` (la raison) et
 * `action` ; null : un filet ; { intitule } : le nom d'un groupe. Au clavier : flèches, Début, Fin, la première lettre,
 * Entrée, Échap.
 */
import { wholeWhenCut } from '../help-tips.mjs';
import { eteint, eteindre, icone, noeud } from './noeud.mjs';
import { fermer, ouvertIci, ouvrir, panneau, vientDeFermer } from './panneau.mjs';

function ligne(une, menu) {
  if (!une) return noeud('hr');
  if (une.intitule) return noeud('p', { classe: 'intitule', texte: une.intitule });
  const mot = noeud('span', { classe: 'menu-mot', texte: une.mot }, une.dit && noeud('span', { classe: 'menu-dit', texte: une.dit }));
  const element = noeud(
    'button',
    { type: 'button', role: une.choisi === undefined ? 'menuitem' : 'menuitemradio', 'aria-checked': une.choisi === undefined ? null : String(Boolean(une.choisi)), tabindex: -1 },
    une.icone && icone(une.icone),
    mot,
    une.note && noeud('span', { classe: 'menu-note', texte: une.note }),
  );
  if (une.bulle) element.dataset.tip = une.bulle;
  if (une.eteint) eteindre(element, une.eteint);
  // Coupé par la largeur du menu, il se lit en entier au survol ; une ligne qui a sa bulle ou sa raison la garde.
  if (!une.bulle && !une.eteint) wholeWhenCut(element, mot, une.mot);
  element.onclick = () => {
    if (eteint(element)) return;
    fermer(menu);
    une.action?.();
  };
  return element;
}

/**
 * Ouvre un menu contre `ancre` ; un second appel sur la même ancre le ferme. Rend le menu. `dans` : où le poser, quand ce
 * qui entoure l'ancre est redessiné pendant qu'il est ouvert.
 */
export function ouvrirMenu(ancre, lignes, { nom = '', aligne = 'end', ferme = null, dans = null } = {}) {
  if (ancre.menuOuvert && ouvertIci(ancre.menuOuvert)) return void fermer(ancre.menuOuvert);
  if (vientDeFermer(ancre)) return;
  const menu = panneau({ nom: nom || ancre.getAttribute('aria-label') || ancre.textContent.trim() || 'Menu', classe: 'menu-lignes', role: 'menu' });
  menu.append(...lignes.map(une => ligne(une, menu)));
  menu.onkeydown = evenement => {
    const boutons = [...menu.querySelectorAll('button')],
      ici = boutons.indexOf(document.activeElement),
      aller = { ArrowDown: ici + 1, ArrowUp: ici < 0 ? -1 : ici - 1, Home: 0, End: -1 }[evenement.key];
    if (evenement.key === 'Tab') return void fermer(menu);
    let vers = aller === undefined ? null : boutons.at(aller % boutons.length);
    if (!vers && evenement.key.length === 1 && !evenement.ctrlKey && !evenement.metaKey) {
      const lettre = evenement.key.toLocaleLowerCase('fr'),
        suite = [...boutons.slice(ici + 1), ...boutons.slice(0, ici + 1)];
      vers = suite.find(element => element.querySelector('.menu-mot')?.textContent.trim().toLocaleLowerCase('fr').startsWith(lettre));
    }
    if (!vers) return;
    evenement.preventDefault();
    vers.focus();
  };
  const tenait = document.activeElement;
  ancre.setAttribute('aria-haspopup', 'menu');
  dans?.append(menu);
  ouvrir(menu, ancre, {
    aligne,
    ferme() {
      const dedans = menu.contains(document.activeElement) || document.activeElement === document.body;
      ancre.menuOuvert = null;
      menu.remove();
      if (dedans) (tenait?.isConnected ? tenait : ancre).focus?.({ preventScroll: true });
      ferme?.();
    },
  });
  ancre.menuOuvert = menu;
  (menu.querySelector('[aria-checked="true"]') ?? menu.querySelector('button'))?.focus({ preventScroll: true });
  return menu;
}

/** Une liste où l'on choisit : le bouton dit le choix fait, le menu montre les autres. */
export function menuChoix({ nom, choix, choisi = null, change, aligne = 'end' }) {
  if (!nom) throw new Error('Une liste a toujours un nom.');
  const mot = noeud('span', { classe: 'coupe' }),
    element = noeud('button', { classe: 'neuf menu-choix', type: 'button', 'aria-haspopup': 'menu', 'aria-expanded': 'false' }, mot, icone('chev', 'petite'));
  let pris = choisi;
  element.mettre = id => {
    pris = id;
    mot.textContent = choix.find(un => un.id === id)?.mot ?? '';
    element.setAttribute('aria-label', `${nom} : ${mot.textContent}`);
  };
  element.onclick = () => {
    if (eteint(element)) return;
    ouvrirMenu(
      element,
      choix.map(un => ({
        ...un,
        choisi: un.id === pris,
        action: () => {
          if (un.id === pris) return;
          element.mettre(un.id);
          change?.(un.id);
        },
      })),
      { nom, aligne },
    );
  };
  element.mettre(choisi);
  return element;
}
