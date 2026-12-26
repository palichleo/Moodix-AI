/**
 * Les projets : le panneau sous le dossier de la barre. Une recherche ; chaque projet avec le chemin de son dossier en
 * gris et son « + », ses trois dernières conversations, puis « Voir les 5 autres » ; en bas, « Nouveau projet ».
 * « / » veut dire « dans » : il est devant chaque conversation. À droite d'elle, sa dernière prise et son signe, les
 * mêmes que dans son onglet.
 *
 * Au survol (ou au clic droit), « … » donne le menu d'une ligne : Renommer, sur place ; Déplacer, dans un autre projet ;
 * Supprimer. Une question prend la place de la ligne : supprimer, et déplacer quand ses prises changent de numéro.
 *
 * Sous le projet par défaut, les dossiers où l'agent a travaillé sans projet : « En faire un projet ».
 *
 * Ce qu'il montre et ce que fait un geste viennent de `hote` (project-navigation.mjs) :
 *   projets()            [{ id, nom, dossier, defaut }]
 *   conversations(id)    [{ id, nom, projet, quand, tenue }]     tenue : pas encore gardée, ni nom ni place à changer
 *   travaux()            [{ dossier, dit, chemin }]
 *   dit(id)              { signe, vignette }
 *   ouverte(id), ouvrir(id), commencer(projet), tenu(), refus()   refus : pourquoi rien ne se déplace ni ne se supprime
 *   creer(nom), nommerProjet(id, nom), supprimerProjet(id), enProjet(dossier)
 *   nommer(id, nom), deplacer(id, projet), supprimer(id), numeros(id, projet)   numeros : la phrase, ou ''
 *   chercher(mots)       [{ conversation, extrait: [[texte, trouvé]] }]     dans ce qui a été dit ; sans lui, les noms seuls
 *   dire(texte), montre()
 */
import { bouton, boutonIcone } from '../composants/bouton.mjs';
import { champ } from '../composants/champ.mjs';
import { ouvrirMenu } from '../composants/menu.mjs';
import { eteindre, eteint, icone, noeud } from '../composants/noeud.mjs';
import { basculer, fermer, ouvertIci, panneau } from '../composants/panneau.mjs';
import { signe } from '../composants/signe.mjs';
import { wholeWhenCut } from '../help-tips.mjs';
import { rechercheDite } from './recherche-dite.mjs';
import { surPlace } from './surplace.mjs';

/** Les conversations montrées sous un projet, avant « Voir les autres ». */
const PREMIERES = 3;
/** Ce qu'une recherche montre en entier, au plus : au-delà, chaque lettre tapée redessinait des milliers de lignes. */
const TROUVEES = 200;
const nu = texte =>
  String(texte ?? '')
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .trim();
/** « Voir les 5 autres », « Voir l'autre conversation ». */
export const autresDites = n => (n > 1 ? `Voir les ${n} autres` : 'Voir l’autre conversation');

/**
 * Ce qui se montre des conversations d'un projet : les trois dernières actives, et celle de l'onglet ouvert ; toutes si
 * `tout`. `reste` : combien d'autres attendent derrière « Voir les autres » ; `suivante` : la première d'entre elles.
 */
export function montrees(conversations, { tout = false, ouverte = () => false } = {}) {
  const rangees = [...conversations].sort((a, b) => String(b.quand || '').localeCompare(String(a.quand || ''))),
    premieres = rangees.filter((une, i) => i < PREMIERES || ouverte(une.id));
  return { liste: tout ? rangees : premieres, reste: rangees.length - premieres.length, suivante: rangees.find(une => !premieres.includes(une)) };
}

/**
 * Chaque projet et celles de ses conversations dont le nom contient `cherche` (déjà sans accents ; vide : toutes).
 * `toutes` : la recherche en trouve assez peu pour les montrer sans « Voir les autres ». `dites` : les conversations où
 * cela a été dit, la meilleure d'abord ; celles que leur nom ne montrait pas vont `apres`, et les projets qu'elles seules
 * amènent sous les autres : une réponse qui arrive ne déplace pas une ligne déjà lue.
 */
export function trouver(projets, conversationsDe, cherche, dites = []) {
  const rang = new Map(dites.map((id, place) => [id, place]));
  const groupes = projets.map(un => {
    const siennes = conversationsDe(un.id);
    if (!cherche) return { un, trouvees: siennes, apres: [] };
    return {
      un,
      trouvees: siennes.filter(une => nu(une.nom).includes(cherche)),
      apres: siennes.filter(une => rang.has(une.id) && !nu(une.nom).includes(cherche)).sort((a, b) => rang.get(a.id) - rang.get(b.id)),
    };
  });
  if (cherche) groupes.sort((a, b) => Number(!a.trouvees.length) - Number(!b.trouvees.length));
  return { groupes, toutes: Boolean(cherche) && groupes.reduce((somme, { trouvees }) => somme + trouvees.length, 0) <= TROUVEES };
}

export function poserProjets(hote) {
  /** Ce qui est ouvert : { element, liste, pied, vide, cherche, tout, travaux, question, nomme, menu, pieces }. */
  let vu = null;

  // ------------------------------------------------------------------------------------ les pièces d'une ligne
  /** Un signe ou une image, le même élément d'un dessin à l'autre : rien ne se recharge ni ne repart. */
  function piece(cle, faire) {
    const element = vu.pieces.get(cle) ?? faire();
    vu.gardees.set(cle, element);
    return element;
  }
  function image(id, adresse) {
    return piece(`i:${id}:${adresse}`, () => {
      const element = noeud('img', { classe: 'projets-vignette', alt: '', loading: 'lazy', decoding: 'async', src: adresse });
      element.onerror = () => (element.hidden = true);
      return element;
    });
  }
  const ligne = (cle, classe, ...enfants) => noeud('div', { classe: 'projets-ligne ' + classe, data: { cle } }, ...enfants);
  /** « … », et le clic droit sur toute la ligne. */
  function gestes(rang, nom, lignes) {
    const points = boutonIcone({
      icone: 'points',
      nom,
      classe: 'projets-gestes',
      action: () => {
        ouvrirMenu(points, lignes(), { nom, ferme: () => vu && ((vu.menu = false), vu.attend && dessiner()) });
        vu.menu = Boolean(points.menuOuvert);
      },
    });
    rang.append(points);
    rang.oncontextmenu = evenement => {
      evenement.preventDefault();
      points.click();
    };
  }
  /** La question qui prend la place de la ligne `cle`. */
  function question(cle, texte, mot, action) {
    const garder = bouton({ mot: 'Garder', sorte: 'doux', action: () => ((vu.question = null), dessiner(cle)) }),
      oui = bouton({
        mot,
        action: async () => {
          eteindre(garder, 'En cours');
          eteindre(oui, 'En cours');
          // Sa place parmi les lignes de sa sorte, avant qu'elle parte.
          const sorte = cle.startsWith('p:') ? 'projet' : 'une',
            avant = [...vu.liste.querySelectorAll('.projets-ligne')],
            place = avant.slice(0, avant.indexOf(rang)).filter(une => une.classList.contains(sorte)).length;
          try {
            await action();
          } catch (erreur) {
            hote.dire(erreur.message);
          }
          if (!vu) return;
          vu.question = null;
          dessiner(cle);
          // Partie avec ce qu'elle nommait : le clavier passe à celle qui prend sa place, sinon à la dernière.
          const lignes = [...vu.liste.querySelectorAll('.projets-ligne')];
          if (lignes.some(une => une.dataset.cle === cle)) return;
          const memes = lignes.filter(une => une.classList.contains(sorte));
          dessiner((memes[place] ?? memes.at(-1))?.dataset.cle);
        },
      }),
      rang = ligne(cle, 'projets-question', noeud('span', { texte }), garder, oui);
    rang.onkeydown = evenement => {
      if (evenement.key !== 'Escape') return;
      evenement.preventDefault();
      evenement.stopPropagation();
      garder.click();
    };
    return rang;
  }
  const demander = (cle, faire) => {
    vu.question = { cle, faire };
    dessiner(cle);
  };
  /** Le nom de la ligne `cle`, écrit à sa place. */
  const nommer = (cle, valeur, max, garde) => {
    vu.nomme = { cle, valeur, max, garde };
    dessiner(cle);
  };
  function saisie({ cle, valeur, max, garde }) {
    const bloc = surPlace({
      nom: 'Nom',
      valeur,
      max,
      garde: nom => Promise.resolve(garde(nom)).catch(erreur => hote.dire(erreur.message)),
      fini: clavier => {
        if (!vu) return;
        vu.nomme = null;
        dessiner(clavier ? cle : null);
      },
    });
    vu.saisie = bloc;
    return ligne(cle, 's-ecrit', bloc);
  }
  const speciale = cle => (vu.question?.cle === cle ? vu.question.faire() : vu.nomme?.cle === cle ? saisie(vu.nomme) : null);

  // ------------------------------------------------------------------------------------ les lignes
  function projet(un) {
    const cle = 'p:' + un.id;
    const autre = speciale(cle);
    if (autre) return autre;
    const chemin = un.dossier && noeud('span', { classe: 'projets-chemin coupe', texte: un.dossier, data: { tip: un.dossier } }),
      nom = noeud('span', { classe: 'coupe', texte: un.nom }),
      rang = ligne(cle, 'projet', icone('dossier'), noeud('span', { classe: 'projets-tete' }, nom, chemin));
    wholeWhenCut(nom);
    if (!un.defaut)
      gestes(rang, `Renommer ou supprimer ${un.nom}`, () => [
        { mot: 'Renommer', icone: 'ecrit', action: () => nommer(cle, un.nom, 80, nom => hote.nommerProjet(un.id, nom)) },
        { mot: 'Supprimer', icone: 'corb', eteint: hote.refus(), action: () => demander(cle, () => question(cle, `Supprimer « ${un.nom} » ?`, 'Supprimer', () => hote.supprimerProjet(un.id))) },
      ]);
    rang.append(
      boutonIcone({
        icone: 'plus',
        taille: 'petite',
        nom: 'Nouvelle conversation dans ' + un.nom,
        classe: 'projets-plus',
        action: () => {
          if (hote.tenu()) return;
          clore();
          hote.commencer(un.id);
        },
      }),
    );
    return rang;
  }
  /** `extrait` : le passage où les mots cherchés ont été dits, en morceaux `[texte, trouvé]`. */
  function conversation(une, extrait) {
    const cle = 'c:' + une.id;
    const autre = speciale(cle);
    if (autre) return autre;
    const ouverte = hote.ouverte(une.id),
      dit = hote.dit(une.id),
      nom = noeud('span', { classe: 'coupe', texte: une.nom }),
      passage = extrait && noeud('span', { classe: 'projets-extrait coupe' }, ...extrait.map(([texte, trouve]) => (trouve ? noeud('b', { texte }) : texte))),
      corps = noeud(
        'button',
        { classe: 'projets-corps', type: 'button', 'aria-current': ouverte ? 'true' : null },
        noeud('span', { classe: 'projets-dans', 'aria-hidden': 'true', texte: '/' }),
        nom,
        noeud('span', { classe: 'projets-case' }, dit.vignette && image(une.id, dit.vignette)),
        noeud('span', { classe: 'projets-case projets-signe' }, dit.signe && piece(`s:${une.id}:${dit.signe}`, () => signe(dit.signe))),
        passage,
      ),
      rang = ligne(cle, passage ? 'une avec-extrait' : 'une', corps);
    // Un nom ou un passage coupé se lit en entier au survol.
    corps.addEventListener('pointerover', () => {
      const coupes = [nom, passage].filter(un => un && un.scrollWidth > un.clientWidth + 1);
      if (coupes.length) corps.dataset.tip = coupes.map(un => un.textContent).join(' · ');
      else delete corps.dataset.tip;
    });
    corps.onclick = () => {
      if (hote.tenu()) return;
      clore();
      hote.ouvrir(une.id);
    };
    if (!une.tenue) gestes(rang, `Renommer, déplacer ou supprimer ${une.nom}`, () => gestesDe(une, cle));
    return rang;
  }
  function gestesDe(une, cle) {
    const refus = hote.refus();
    return [
      { mot: 'Renommer', icone: 'ecrit', action: () => nommer(cle, une.nom, 120, nom => hote.nommer(une.id, nom)) },
      { mot: 'Supprimer', icone: 'corb', eteint: refus, action: () => demander(cle, () => question(cle, `Supprimer « ${une.nom} » ?`, 'Supprimer', () => hote.supprimer(une.id))) },
      null,
      { intitule: 'Déplacer dans' },
      ...hote.projets().map(un => ({
        mot: un.nom,
        choisi: un.id === une.projet,
        eteint: un.id === une.projet ? '' : refus,
        action: () => un.id !== une.projet && void deplacer(une, un, cle),
      })),
    ];
  }
  /** Ses prises prennent la suite des numéros de l'autre projet : c'est dit avant (règle du 16/11). */
  async function deplacer(une, vers, cle) {
    const faire = () => hote.deplacer(une.id, vers.id),
      phrase = await hote.numeros(une.id, vers.id);
    if (!vu) return;
    if (phrase) return demander(cle, () => question(cle, phrase, 'Déplacer', faire));
    try {
      await faire();
    } catch (erreur) {
      hote.dire(erreur.message);
    }
    if (vu) dessiner(cle);
  }
  /** « Voir les autres » et « Réduire » ; `suivante` : la première que l'ouverture découvre, où va le clavier. */
  function autres(cle, mot, tout, suivante) {
    const corps = noeud('button', { classe: 'projets-corps', type: 'button', 'aria-expanded': String(tout) }, noeud('span', { classe: 'coupe', texte: tout ? 'Réduire' : mot }), icone('chev', 'petite'));
    corps.onclick = () => {
      if (tout) vu.tout.delete(cle);
      else vu.tout.add(cle);
      dessiner(tout ? cle : suivante);
    };
    return ligne(cle, 'autres', corps);
  }
  /** Les dossiers où l'agent a travaillé sans projet. */
  function travaux() {
    const liste = hote.travaux();
    if (!liste.length) return [];
    const tout = vu.tout.has('t'),
      mot = liste.length > 1 ? `Voir ses ${liste.length} dossiers` : 'Voir son dossier';
    return [
      ...(tout
        ? liste.map(un =>
            ligne(
              'd:' + un.dossier,
              'travail',
              icone('dossier', 'petite'),
              noeud('span', { classe: 'projets-tete', data: { tip: un.chemin } }, noeud('span', { classe: 'coupe', texte: un.dossier }), un.dit && noeud('span', { classe: 'projets-chemin coupe', texte: un.dit })),
              bouton({
                mot: 'En faire un projet',
                sorte: 'doux',
                action: async () => {
                  try {
                    const fait = await hote.enProjet(un.dossier);
                    if (vu) dessiner(fait?.id ? 'p:' + fait.id : null);
                  } catch (erreur) {
                    hote.dire(erreur.message);
                  }
                },
              }),
            ),
          )
        : []),
      autres('t', mot, tout, 'd:' + liste[0].dossier),
    ];
  }

  // ------------------------------------------------------------------------------------ le dessin
  /** La liste entière, et le clavier sur la ligne `vers` (sinon là où il était). */
  function dessiner(vers = null) {
    if (!vu) return;
    vu.attend = false;
    const { liste } = vu,
      tenait = liste.contains(document.activeElement) ? document.activeElement.closest('.projets-ligne')?.dataset.cle : null,
      haut = liste.scrollTop,
      cherche = nu(vu.cherche),
      lignes = [],
      dites = (cherche && vu.dites?.resultats()) || { trouvees: [], attend: false },
      extraits = new Map(dites.trouvees.map(une => [une.conversation, une.extrait])),
      { groupes, toutes } = trouver(hote.projets(), hote.conversations, cherche, [...extraits.keys()]);
    vu.saisie = null;
    vu.gardees = new Map();
    const montree = une => conversation(une, extraits.get(une.id));
    for (const { un, trouvees, apres } of groupes) {
      if (cherche && !trouvees.length && !apres.length) continue;
      const cle = 'v:' + un.id,
        tout = toutes || vu.tout.has(cle),
        { liste: vues, reste, suivante } = montrees(trouvees, { tout, ouverte: hote.ouverte });
      lignes.push(
        noeud(
          'section',
          { classe: 'projets-groupe', 'aria-label': un.nom },
          projet(un),
          ...vues.map(montree),
          reste > 0 && !toutes && autres(cle, autresDites(reste), tout, 'c:' + suivante.id),
          ...apres.map(montree),
          ...(un.defaut && !cherche ? travaux() : []),
        ),
      );
    }
    liste.replaceChildren(...lignes);
    vu.pieces = vu.gardees;
    // « Rien trouvé » seulement quand le serveur a répondu : d'ici là, rien.
    vu.vide.textContent = cherche ? 'Rien trouvé.' : 'Aucune conversation';
    vu.vide.classList.toggle('projets-rien', Boolean(cherche));
    vu.vide.hidden = lignes.length > 0 || dites.attend;
    liste.scrollTop = haut;
    if (vu.saisie) return vu.saisie.commencer();
    const rang = (vers ?? tenait) && [...liste.querySelectorAll('.projets-ligne')].find(une => une.dataset.cle === (vers ?? tenait));
    if (rang) (rang.querySelector('.projets-corps, .bouton') ?? rang.querySelector('button'))?.focus();
  }
  /** En bas : « Nouveau projet », et son nom à sa place. */
  function pied(clavier = false) {
    const neuf = noeud('button', { classe: 'projets-nouveau', type: 'button' }, icone('plus', 'petite'), 'Nouveau projet');
    neuf.onclick = () => {
      if (hote.tenu()) return;
      const nom = surPlace({
        nom: 'Nom du projet',
        invite: 'Nom du projet',
        garde: async voulu => {
          try {
            const fait = await hote.creer(voulu);
            // Une recherche en cours le cacherait.
            if (vu) vu.cherche = vu.recherche.value = '';
            if (vu) dessiner(fait?.id ? 'p:' + fait.id : null);
          } catch (erreur) {
            hote.dire(erreur.message);
          }
        },
        fini: touche => vu && pied(touche && !vu.liste.contains(document.activeElement)),
      });
      vu.pied.replaceChildren(nom);
      nom.commencer();
    };
    vu.pied.replaceChildren(neuf);
    if (clavier) neuf.focus();
  }

  // ------------------------------------------------------------------------------------ ouvrir, fermer
  function clore() {
    if (vu) fermer(vu.element);
  }
  function ouvrir(ancre) {
    if (vu) return clore();
    if (hote.tenu()) return;
    const recherche = champ({
        invite: 'Chercher une conversation',
        icone: 'cherche',
        recherche: true,
        ecrit: texte => {
          vu.cherche = texte;
          vu.dites?.taper(texte);
          vu.question = vu.nomme = null;
          dessiner();
        },
      }),
      liste = noeud('div', { classe: 'projets-liste defile' }),
      vide = noeud('p', { classe: 'projets-vide', texte: 'Aucune conversation', hidden: true }),
      bas = noeud('div', { classe: 'projets-pied' }),
      element = panneau({ nom: 'Projets et conversations', classe: 'projets' });
    element.append(recherche, liste, vide, bas);
    element.addEventListener('keydown', fleches);
    document.body.append(element);
    const dites = hote.chercher ? rechercheDite({ chercher: hote.chercher, arrivee: () => vu?.dites === dites && redessiner() }) : null;
    vu = { element, liste, vide, pied: bas, recherche: recherche.saisie, cherche: '', dites, tout: new Set(), question: null, nomme: null, menu: false, attend: false, pieces: new Map(), gardees: new Map() };
    pied();
    dessiner();
    basculer(element, ancre, {
      // Contre la barre, le pied de la forme sur lui : il commence 30 px avant l'icône (decoupe.mjs).
      aligne: 'start',
      ecart: 0,
      decale: -30,
      ferme() {
        vu = null;
        element.remove();
      },
    });
    // (Le bouton vient de le fermer : il ne se rouvre pas.)
    if (!ouvertIci(element)) {
      vu = null;
      return element.remove();
    }
    recherche.saisie.focus();
    hote.montre?.();
  }
  /** Les flèches vont d'une ligne à l'autre. */
  function fleches(evenement) {
    const pas = { ArrowDown: 1, ArrowUp: -1 }[evenement.key];
    if (!pas || evenement.defaultPrevented || evenement.target.closest('[role="menu"]')) return;
    const corps = [...vu.element.querySelectorAll('.projets-corps, .projets-nouveau')].filter(un => !eteint(un)),
      ici = corps.indexOf(evenement.target.closest('.projets-ligne')?.querySelector('.projets-corps') ?? evenement.target);
    if (evenement.target.matches('input') && !evenement.target.closest('.champ')?.parentElement?.matches('.projets')) return;
    if (!corps.length) return;
    evenement.preventDefault();
    corps[ici < 0 ? (pas > 0 ? 0 : corps.length - 1) : Math.max(0, Math.min(corps.length - 1, ici + pas))].focus();
  }
  /** Ce qu'il montre a changé (une prise faite, un nom changé ailleurs) : redessiné, sauf ce qu'on est en train d'y faire. */
  function redessiner() {
    if (!vu) return;
    if (vu.menu) vu.attend = true;
    else if (!vu.nomme && !vu.question) dessiner();
  }
  return { ouvrir, fermer: clore, ouvert: () => Boolean(vu), redessiner };
}
