/**
 * Ce qui travaille sans qu'aucune réponse ne l'attende : une bande au-dessus de la saisie, une ligne chacun, avec de quoi
 * l'arrêter. Une seule sorte de ligne, deux sources : les agents en fond (sous-agents.mjs) et les programmes que l'agent laisse
 * tourner (programmes.mjs).
 */
import { boutonIcone } from '../composants/bouton.mjs';
import { eteindre, noeud } from '../composants/noeud.mjs';
import { signe } from '../composants/signe.mjs';

const ARRET = 'Arrêt en cours…';

/** Un texte coupé se lit en entier dans sa bulle ; `tout()` : ce qu'elle dit quand la ligne n'en montre qu'une partie. */
function bulleEntiere(element, tout = () => element.textContent) {
  element.addEventListener('pointerover', () => {
    if (element.scrollWidth > element.clientWidth + 1 || tout() !== element.textContent) element.dataset.tip = tout();
    else delete element.dataset.tip;
  });
}

/**
 * La ligne dessinée. `arret` : le nom de son carré ; `ouvrir` : ce que fait un clic sur elle, s'il ouvre quelque chose ; `mono` : son
 * nom est une commande. `dire({nom, entier, dit, lien, temps, signe})` la met à jour, `occuper(oui)` : son arrêt est demandé.
 */
function dessinerLaLigne({ arret, arreter, ouvrir = null, mono = false }) {
  let entier = '',
    lien = null,
    montre = '';
  const place = noeud('span', { classe: 'programme-signe' }),
    nom = noeud('span', { classe: mono ? 'programme-nom coupe mono' : 'programme-nom coupe' }),
    dit = noeud('span', { classe: 'programme-dit coupe' }),
    temps = noeud('span', { classe: 'programme-temps' }),
    bouton = boutonIcone({ icone: 'carre', nom: arret, classe: 'programme-arret', action: arreter }),
    corps = noeud(ouvrir ? 'button' : 'div', { classe: 'programme-corps', ...(ouvrir ? { type: 'button', onclick: ouvrir } : {}) }, place, nom, dit, temps),
    element = noeud('div', { classe: 'programme', role: 'group' }, corps, bouton);
  bulleEntiere(nom, () => entier);
  bulleEntiere(dit);
  const ecrire = (ou, texte) => ou.textContent !== texte && (ou.textContent = texte);
  return {
    element,
    dire(ligne) {
      entier = ligne.entier ?? ligne.nom;
      if (montre !== ligne.signe) place.replaceChildren(signe((montre = ligne.signe)));
      ecrire(nom, ligne.nom);
      ecrire(temps, ligne.temps);
      element.setAttribute('aria-label', ligne.nom);
      if (ouvrir) corps.setAttribute('aria-label', [`Ouvrir le sous-agent ${ligne.nom}`, ligne.dit].filter(Boolean).join(', '));
      // Le lien reste le même élément tant que l'adresse ne change pas : il peut être sous la souris.
      if (!ligne.lien) {
        lien = null;
        ecrire(dit, ligne.dit);
      } else if (lien?.getAttribute('href') !== ligne.lien) {
        lien = noeud('a', { href: ligne.lien, target: '_blank', rel: 'noopener noreferrer', texte: ligne.dit });
        dit.replaceChildren(lien);
      }
    },
    occuper: oui => eteindre(bouton, oui ? ARRET : ''),
  };
}

/** `racine` : la bande, au-dessus de la saisie ; `saisir()` rend le clavier à la saisie ; `chaque`, l'horloge. */
export function bandeDuChat({
  racine,
  saisir = () => {},
  chaque = (faire, ms) => {
    const minuterie = setInterval(faire, ms);
    minuterie.unref?.();
    return () => clearInterval(minuterie);
  },
}) {
  const sources = [],
    // Les lignes de la conversation montrée, et celles dont l'arrêt est demandé.
    lignes = new Map(),
    enArret = new Set();
  let arreterLHeure = null;
  racine.hidden = true;

  function peindre() {
    const ici = sources.flatMap(source => source.lignes().map(ligne => ({ source, ligne }))),
      la = new Set(ici.map(({ ligne }) => ligne.cle));
    let clavier = false;
    for (const [cle, dessin] of lignes) {
      if (la.has(cle)) continue;
      clavier ||= dessin.element.contains(document.activeElement);
      dessin.element.remove();
      lignes.delete(cle);
    }
    for (const [rang, { source, ligne }] of ici.entries()) {
      let dessin = lignes.get(ligne.cle);
      if (!dessin) {
        const { arret, mono, ouvrir } = source;
        dessin = dessinerLaLigne({ arret, mono, arreter: () => arreter(source, ligne.cle), ouvrir: ouvrir && (() => ouvrir(ligne.cle)) });
        lignes.set(ligne.cle, dessin);
        racine.insertBefore(dessin.element, racine.children[rang] ?? null);
      }
      dessin.dire(ligne);
      dessin.occuper(enArret.has(ligne.cle));
    }
    racine.hidden = !ici.length;
    // La ligne où était le clavier est partie : la saisie, jamais le carré suivant, qu'une espace tapée presserait.
    if (clavier) saisir();
    if (ici.length) arreterLHeure ??= chaque(peindre, 1000);
    else {
      arreterLHeure?.();
      arreterLHeure = null;
    }
  }

  async function arreter(source, cle) {
    if (enArret.has(cle)) return;
    enArret.add(cle);
    peindre();
    await source.arreter(cle);
    enArret.delete(cle);
    peindre();
  }

  return {
    /**
     * Une source de lignes, après celles déjà là : `lignes()` rend celles de la conversation montrée (`{cle, nom, entier, dit, lien,
     * temps, signe}`), `arreter(cle)` en arrête une et dit lui-même ce qui rate, `arret` : le nom du carré ; `ouvrir(cle)` et `mono` : voir
     * `dessinerLaLigne`. Rend de quoi la redessiner quand elle change.
     */
    source(une) {
      sources.push(une);
      return peindre;
    },
  };
}
