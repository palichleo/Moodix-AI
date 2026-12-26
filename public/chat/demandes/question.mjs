/**
 * Axolithe vous interroge : la question prend la place de la saisie, qui s'ouvre vers le haut (saisie.mjs). Une phrase, puis une
 * ligne par réponse : un mot, et ce qu'il entraîne. Un seul fond clair va de l'une à l'autre, sous la souris ou le clavier.
 *
 * Rien ne répond à votre place : au départ aucune réponse n'est visée, et une question qui arrive d'elle-même n'entend ni touche
 * ni clic le temps d'être vue (`SOURDE`) : ils étaient pour la saisie.
 */
import { eteint, noeud } from '../../composants/noeud.mjs';

const SOURDE = 700;
/** Une réponse d'une ligne ; trop nombreuses, la dernière visible est coupée au milieu de ses lettres. */
const LIGNE = 40,
  MI_LETTRES = 25;

/**
 * `nom` : la question, lue à voix haute. `phrase` : du texte et, s'il le faut, `{mot, ouvre}`, un mot qui ouvre au-dessus d'elle ce
 * que `ouvre()` dessine. `precision` : en gris, après elle. `corps` : ce qu'elle montre encore. `images` : des réponses à voir,
 * `{nom, vue, action}`. `reponses` : `{mot, suite, action, sortie, eteint}` (`sortie` : celle d'Échap ; `eteint` : pourquoi elle ne
 * peut pas servir, dit à la place de `suite`). `enMots()` : on peut aussi écrire, et voici ce que la question reçoit alors. `arret` :
 * « Arrêter » reste à portée ; faux, une réponse arrête déjà. `duClic` : elle vient de votre geste.
 */
export function blocDeQuestion({ nom, phrase, precision = '', corps = null, images = [], reponses, enMots = null, arret = true, duClic = false }) {
  let visee = null,
    liste = null,
    occupe = false,
    arrivee = -Infinity,
    // Ce qui change sa hauteur se fait par là : la saisie suit en douceur (saisie.mjs).
    bouger = faire => faire();
  const sourde = () => performance.now() - arrivee < SOURDE,
    entend = () => !occupe && !sourde(),
    touches = [...images, ...reponses].map((un, rang) => (un.sortie ? 'Échap' : rang < 9 ? String(rang + 1) : '')),
    choix = [...images.map(dessinerLImage), ...reponses.map((une, rang) => dessinerLaReponse(une, images.length + rang))],
    sortie = choix.findIndex(un => un.sortie),
    compte = noeud('span', { classe: 'interroge-compte', hidden: true }),
    fond = noeud('span', { classe: 'interroge-fond', 'aria-hidden': 'true' }),
    // Sous un filet, ce qui ne fait rien ; quand on peut écrire, le filet est au-dessus de la case.
    filet = () => noeud('hr', { classe: 'interroge-filet' }),
    lignes = noeud('div', { classe: 'interroge-lignes defile' }, fond, ...choix.slice(images.length).flatMap(un => (un.sortie && !enMots ? [filet(), un.element] : [un.element]))),
    lien = phrase.find(morceau => typeof morceau !== 'string'),
    ouvrir = lien && noeud('button', { classe: 'interroge-lien', type: 'button', 'aria-expanded': 'false', texte: lien.mot, onclick: () => montrerLaListe(!liste) }),
    element = noeud(
      'section',
      { classe: 'interroge', role: 'group', tabindex: '-1', 'aria-label': nom },
      noeud(
        'div',
        { classe: 'interroge-tete' },
        noeud('p', { classe: 'interroge-phrase' }, ...phrase.map(morceau => (morceau === lien ? ouvrir : morceau)), precision ? noeud('span', { classe: 'interroge-precision', texte: precision }) : null),
        compte,
      ),
      corps,
      images.length > 0 && noeud('div', { classe: 'interroge-images' }, ...choix.slice(0, images.length).map(un => un.element)),
      lignes,
      enMots && filet(),
    );

  function dessinerLImage({ nom: dit, vue, action }, rang) {
    const marque = noeud('span', { classe: 'etiquette interroge-touche mono', 'aria-hidden': 'true', texte: touches[rang] });
    return { action, element: noeud('button', { classe: 'interroge-image', type: 'button', 'aria-label': dit, onclick: () => repondre(rang) }, ...vue, marque) };
  }
  function dessinerLaReponse({ mot, suite = '', action, sortie: derniere = false, eteint: raison = '' }, rang) {
    const dite = raison || suite;
    return {
      action,
      sortie: derniere,
      ligne: true,
      element: noeud(
        'button',
        { classe: derniere && !enMots ? 'interroge-reponse discrete' : 'interroge-reponse', type: 'button', 'aria-disabled': raison ? 'true' : null, onclick: () => repondre(rang) },
        noeud('span', { classe: 'interroge-dit' }, noeud('span', { classe: 'interroge-mot', texte: mot }), dite ? noeud('span', { classe: 'interroge-suite', texte: dite }) : null),
        noeud('span', { classe: 'interroge-touche mono', 'aria-hidden': 'true', texte: touches[rang] }),
      ),
    };
  }

  function repondre(rang) {
    const un = choix[rang];
    if (!un || !entend() || eteint(un.element)) return;
    viser(rang);
    un.action();
  }

  // ---------- ce qui est visé
  /** Le fond clair apparaît sur sa ligne, puis glisse de l'une à l'autre. */
  function poserLeFond() {
    const un = choix[visee];
    if (!un?.ligne) return void fond.removeAttribute('data-vu');
    fond.style.translate = `0 ${un.element.offsetTop}px`;
    fond.style.height = un.element.offsetHeight + 'px';
    if (fond.hasAttribute('data-vu')) return;
    void fond.offsetHeight;
    fond.setAttribute('data-vu', '');
  }
  function viser(rang) {
    if (rang === visee) return;
    choix[visee]?.element.removeAttribute('data-visee');
    visee = rang;
    choix[visee]?.element.setAttribute('data-visee', '');
    poserLeFond();
  }
  const rangDe = cible => {
    const rang = choix.findIndex(un => un.element.contains(cible));
    return rang < 0 ? null : rang;
  };
  // (Elle arrive sous une souris immobile : rien n'est visé tant qu'elle ne bouge pas.)
  element.addEventListener('pointermove', ({ target, movementX, movementY }) => (movementX || movementY) && viser(rangDe(target) ?? rangDe(document.activeElement)));
  element.addEventListener('pointerleave', () => viser(rangDe(document.activeElement)));
  element.addEventListener('focusin', ({ target }) => {
    const rang = rangDe(target);
    if (rang !== null) {
      viser(rang);
      if (target.matches(':focus-visible')) element.dataset.clavier = '1';
    } else if (target !== element) viser(null);
  });

  // ---------- le clavier
  /** D'une réponse à l'autre, en rond. */
  function avancer(pas) {
    const rang = visee === null ? (pas > 0 ? 0 : choix.length - 1) : (visee + pas + choix.length) % choix.length;
    element.dataset.clavier = '1';
    choix[rang].element.focus({ preventScroll: true });
    viser(rang);
    choix[rang].element.scrollIntoView?.({ block: 'nearest' });
  }
  /** Ce que fait cette touche ; null : ce qu'elle ferait sans la question. */
  function gesteDe({ key, code, shiftKey, ctrlKey, metaKey, altKey, target }) {
    const texte = target.closest?.('textarea'),
      dansLaListe = Boolean(liste?.contains(target));
    // Dans un texte, la première fois, Échap rend seulement le clavier aux réponses.
    if (key === 'Escape') return liste ? () => montrerLaListe(false) : texte ? () => element.focus({ preventScroll: true }) : () => repondre(sortie);
    const pas = { ArrowDown: 1, ArrowUp: -1, ...(images.length ? { ArrowRight: 1, ArrowLeft: -1 } : {}) }[key];
    if (pas) return dansLaListe || texte?.value ? null : () => avancer(pas);
    // Un texte à relire : Entrée l'accepte, avec Maj elle va à la ligne. (Dans la saisie, elle envoie : app.js.)
    if (key === 'Enter' && texte) return !shiftKey && element.contains(texte) ? () => repondre(images.length) : null;
    if (key === 'Enter' || key === ' ') return rangDe(target) !== null || (key === 'Enter' && target === element) ? () => repondre(visee) : null;
    if (texte || ctrlKey || metaKey || altKey) return null;
    // (Le « 1 » d'un clavier français se tape sans Maj, sauf là où l'on peut écrire : son signe y reste un signe.)
    const rang = Number(/^[1-9]$/.test(key) ? key : !enMots && /^Digit([1-9])$/.exec(code)?.[1]) - 1;
    return choix[rang] && !choix[rang].sortie ? () => repondre(rang) : null;
  }
  /** Une touche dans le cadre ; `ecrire()` : le clavier va à la saisie, où la lettre s'écrit. */
  function touche(evenement, ecrire) {
    if (evenement.isComposing || evenement.defaultPrevented) return;
    const { key, target, ctrlKey, metaKey, altKey } = evenement,
      geste = gesteDe(evenement),
      lettre = !geste && enMots && key?.length === 1 && key !== ' ' && !ctrlKey && !metaKey && !altKey && !target.closest?.('textarea');
    if (!geste && !lettre) return;
    if (!lettre || sourde()) evenement.preventDefault();
    if (!sourde()) (geste ?? ecrire)();
  }

  // ---------- ce que le mot ouvre, et la place des réponses
  function montrerLaListe(oui) {
    const tenait = liste?.contains(document.activeElement);
    bouger(() => {
      liste?.remove();
      liste = oui ? noeud('div', { classe: 'interroge-ouvert' }, lien.ouvre(), filet()) : null;
      if (liste) element.prepend(liste);
      ouvrir.setAttribute('aria-expanded', String(oui));
      mesurer();
    });
    if (tenait) ouvrir.focus({ preventScroll: true });
  }
  const zones = [corps, lignes].filter(zone => zone?.classList.contains('defile')),
    // (Pas `scrollHeight` : ce qui arrive glisse encore de quelques pixels, et passerait pour ce qui déborde.)
    basDe = ({ lastElementChild: dernier }) => dernier.offsetTop + dernier.offsetHeight;
  /** Ce qui défile dans son bloc : il en reste au-dessus, au-dessous de ce qui se voit. */
  function voir() {
    for (const zone of zones) {
      zone.toggleAttribute('data-avant', zone.scrollTop > 3);
      zone.toggleAttribute('data-apres', basDe(zone) - zone.clientHeight - zone.scrollTop > 3);
    }
  }
  for (const zone of zones) zone.addEventListener('scroll', voir);
  function mesurer() {
    lignes.style.maxHeight = '';
    // Toujours une réponse entière, et de quoi voir qu'il y en a une autre.
    lignes.style.minHeight = Math.min(basDe(lignes), LIGNE + MI_LETTRES) + 'px';
    const place = lignes.clientHeight,
      suivantes = choix.filter(un => un.ligne).slice(1),
      coupe = basDe(lignes) > place + 1 && suivantes.map(un => un.element.offsetTop + MI_LETTRES).findLast(bas => bas <= place);
    if (coupe) lignes.style.maxHeight = coupe + 'px';
    voir();
    poserLeFond();
  }

  return {
    element,
    nom,
    /** Elle prend la place de la saisie : comment. */
    saisie: { mots: Boolean(enMots), arret, duClic },
    enMots,
    /** Elle est à l'écran ; venue d'elle-même, elle n'entend rien encore. */
    arrive(faireBouger) {
      bouger = faireBouger;
      if (!duClic) arrivee = performance.now();
      mesurer();
    },
    /** Elle peut recevoir une réponse : vue, et pas déjà répondue. */
    entend,
    touche,
    /** Le chat a changé de taille. */
    mesurer,
    /** On écrit : plus aucune réponse n'est visée. */
    ecrit() {
      viser(null);
      delete element.dataset.clavier;
    },
    /** « 1 sur 2 » : d'autres demandes attendent après elle. */
    compter(rang, total) {
      compte.hidden = total < 2;
      compte.textContent = total < 2 ? '' : `${rang} sur ${total}`;
    },
    /** Sa réponse est partie : elle ne se donne pas deux fois. */
    occuper(oui) {
      occupe = oui;
      element.setAttribute('aria-busy', String(oui));
    },
  };
}
