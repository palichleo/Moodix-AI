/**
 * Dans le puits d'une ligne de mémoire : ce que le modèle savait en commençant (`Rappelé`), et un souvenir retenu,
 * changé ou oublié, avec d'où il vient et ses gestes. Redit, il ne refait que ce qui a changé : le champ où vous
 * corrigez reste sous vos doigts.
 */
import { bouton } from '../../composants/bouton.mjs';
import { choix } from '../../composants/choix.mjs';
import { noeud } from '../../composants/noeud.mjs';
import { surPlace } from '../../fenetre/surplace.mjs';
import { OU_DIT, oubliee, perdue, remplacee } from '../../memoire/mots.mjs';

export const rappel = {
  faire: () => noeud('ul', { classe: 'prose defile souvenir-liste' }),
  dire(element, { souvenirs }) {
    element.replaceChildren(
      ...souvenirs.map(un =>
        noeud(
          'li',
          { data: un.avant ? { tip: `Avant : ${un.avant}` } : {} },
          noeud('span', { texte: un.texte }),
          noeud('span', { classe: 'souvenir-ou', texte: OU_DIT[un.ou] ?? '' }),
        ),
      ),
    );
  },
};

/** « Ce projet » n'a pas de sens pour une conversation rangée nulle part. */
const HORS_PROJET = 'Cette conversation n’est dans aucun projet.';

/**
 * Le souvenir d'une étape `retient`. `outils` : `memoire` (`corriger(id, texte)`, `deplacer(id, ou)`, `oublier(id)`,
 * `remettre(id)`, chacun rend le souvenir), `souvenirChange(souvenir)`, `dire(erreur)`, `quandChange()`.
 */
function dessiner(element, outils) {
  let etape = null,
    ecrit = false,
    tete = null,
    bas = null,
    dessinTete = '',
    dessinBas = '',
    rangee = null,
    // Ce que le clavier doit retrouver après un geste.
    corrigeur = null,
    remetteur = null;

  /** Un geste : le serveur rend le souvenir, montré aussitôt ; refusé, il est dit et rien ne change. */
  async function agir(geste, ensuite) {
    const tenait = element.contains(document.activeElement);
    try {
      const souvenir = await geste();
      etape = { ...etape, souvenir };
      peindre();
      outils.souvenirChange?.(souvenir);
      if (tenait) ensuite?.();
    } catch (erreur) {
      outils.dire(erreur.message);
      // Le choix revient à ce que le serveur tient.
      peindre();
    }
  }
  const poser = neuf => {
    if (tete) tete.replaceWith(neuf);
    else element.prepend(neuf);
    tete = neuf;
  };
  function laTete() {
    if (ecrit) return;
    const { souvenir, avant } = etape,
      change = avant && !perdue(etape),
      cle = JSON.stringify([souvenir.texte, souvenir.dit, change && avant]);
    if (cle === dessinTete) return;
    dessinTete = cle;
    poser(
      change
        ? noeud('div', { classe: 'prose souvenir-avant' }, noeud('p', { classe: 'moins', texte: avant }), noeud('p', { classe: 'titre', texte: souvenir.texte }))
        : noeud('div', { classe: 'prose' }, noeud('p', { texte: souvenir.dit ? `« ${souvenir.dit} »` : souvenir.texte })),
    );
  }
  /** Le souvenir s'écrit à la place de sa phrase : Entrée ou un clic ailleurs le garde, Échap le laisse. */
  function corriger() {
    if (ecrit) return;
    ecrit = true;
    const { id, texte } = etape.souvenir,
      champ = surPlace({
        nom: 'Corriger ce souvenir',
        valeur: texte,
        max: 240,
        garde: neuf => agir(() => outils.memoire.corriger(id, neuf)),
        fini: clavier => {
          ecrit = false;
          dessinTete = '';
          laTete();
          if (clavier) corrigeur?.focus();
          outils.quandChange?.();
        },
      });
    champ.classList.add('souvenir-champ');
    poser(noeud('div', { classe: 'souvenir-ecrit' }, champ));
    champ.commencer();
    outils.quandChange?.();
  }
  function lesGestes() {
    if (!outils.memoire) return;
    // Remplacé : ni ses gestes ni « Remettre », le plus récent a sa propre ligne.
    if (remplacee(etape)) {
      bas?.remove();
      bas = rangee = null;
      dessinBas = '';
      return;
    }
    const { souvenir, ici = '' } = etape,
      perdu = oubliee(etape),
      // Rangé dans un autre projet que celui-ci : aucun des trois n'est le sien.
      coche = souvenir.ou === 'projet' && souvenir.projet && ici && souvenir.projet !== ici ? '' : souvenir.ou,
      cle = JSON.stringify([perdu, ici]);
    if (cle === dessinBas) return rangee?.mettre(coche);
    dessinBas = cle;
    const geste = faire => () => void faire(souvenir.id);
    let neuf;
    if (perdu) {
      rangee = null;
      remetteur = bouton({
        mot: 'Remettre',
        sorte: 'doux',
        action: geste(id => agir(() => outils.memoire.remettre(id), () => bas.querySelector('[aria-checked="true"], button')?.focus())),
      });
      neuf = noeud('div', { classe: 'souvenir-gestes' }, noeud('span', { classe: 'souvenir-vide' }), remetteur);
    } else {
      rangee = choix({
        nom: 'Où il sert',
        choix: [
          { id: 'conversation', mot: OU_DIT.conversation },
          { id: 'projet', mot: OU_DIT.projet, eteint: ici === 'inbox' ? HORS_PROJET : '' },
          { id: 'partout', mot: OU_DIT.partout },
        ],
        choisi: coche,
        change: ou => void agir(() => outils.memoire.deplacer(souvenir.id, ou)),
      });
      corrigeur = bouton({ mot: 'Corriger', sorte: 'doux', action: corriger });
      neuf = noeud(
        'div',
        { classe: 'souvenir-gestes' },
        rangee,
        corrigeur,
        bouton({ mot: 'Oublier', sorte: 'doux', action: geste(id => agir(() => outils.memoire.oublier(id), () => remetteur?.focus())) }),
      );
    }
    if (bas) bas.replaceWith(neuf);
    else element.append(neuf);
    bas = neuf;
  }
  function peindre() {
    laTete();
    lesGestes();
  }
  return suite => {
    // Un autre souvenir dans la même place : rien de l'ancien ne reste.
    if (etape && etape.souvenir.id !== suite.souvenir.id) dessinTete = dessinBas = '';
    etape = suite;
    peindre();
  };
}

export const souvenir = {
  faire(bloc, outils) {
    const element = noeud('div', { classe: 'souvenir' });
    element.dire = dessiner(element, outils);
    return element;
  },
  dire: (element, { etape }) => element.dire(etape),
};
