/**
 * La file des créations, telle que le serveur la tient (`GET /api/file`) : commune au Chat, au Studio et aux bobines,
 * elle continue la page fermée. Ici, ce que la page en sait et ce qu'elle lui demande ; puis son bloc, en tête des prises.
 */
import { bouton, boutonIcone } from '../composants/bouton.mjs';
import { icone, noeud } from '../composants/noeud.mjs';
import { signe } from '../composants/signe.mjs';

const VIDE = { pause: false, max: 20, elements: [] };
/** Chaque création de la file, d'où qu'elle vienne, montre l'icône de ce qu'elle fait. */
export const ICONES = { video: 'play', image: 'cree', audio: 'son', object: 'objet' };

/**
 * `suivre(fil)` : le fil du serveur (fil.mjs) la redit à chaque changement. `ecouter(rappel)` : appelé avec la file quand
 * elle a changé ; rend de quoi ne plus écouter.
 */
export function fileDesCreations({ api }) {
  const rappels = new Set();
  let vue = VIDE,
    dite = '';
  function recevoir(neuve) {
    if (!Array.isArray(neuve?.elements)) return vue;
    const mots = JSON.stringify(neuve);
    vue = neuve;
    if (mots !== dite) {
      dite = mots;
      for (const rappel of rappels) rappel(vue);
    }
    return vue;
  }
  const demander = async (route, corps) => recevoir(await (await api(route, corps)).json());
  const lire = () => demander('file').catch(() => vue);
  return {
    lire,
    ecouter(rappel) {
      rappels.add(rappel);
      return () => rappels.delete(rappel);
    },
    suivre(fil) {
      fil.ecouter('creations', recevoir);
      fil.ecouter('trou', () => void lire());
      return lire();
    },
    get pause() {
      return vue.pause;
    },
    get max() {
      return vue.max;
    },
    elements: () => vue.elements,
    attendent: () => vue.elements.filter(un => un.etat === 'attend'),
    enCours: () => vue.elements.find(un => un.etat === 'encours') ?? null,
    /** Comme le serveur compte (`places`) : un film pour une, celle qui se fait comprise ; ni un échec, ni celle qu'une réponse conduit. */
    pleine() {
      const prises = vue.elements.filter(un => un.etat !== 'echec' && !un.tour);
      return new Set(prises.map(un => un.bobine?.id ?? un.id)).size >= vue.max;
    },
    /**
     * Une création au bout de la file. Rend `{ element }`, ou `{ element: null, proposition }` quand un fichier lui manque.
     * `corps` : ce que prend `POST /api/tools/action`, ou une proposition déjà montrée (`requestId`, `approvalToken`).
     */
    async ajouter(corps) {
      const rendu = await (await api('file', corps)).json();
      await lire();
      return rendu;
    },
    pauser: pause => demander('file/pause', { pause }),
    retirer: id => demander('file/retirer', { id }),
    relancer: id => demander('file/relancer', { id }),
    vider: () => demander('file/vider', {}),
    filmer: (projet, id, conversationId) => demander('file/film', { projet, id, conversationId }),
  };
}

/** « 3 en attente », « 2 en attente, en pause », « En pause ». Rien à dire : ''. */
export function motsDeLaFile({ pause, elements }) {
  const attendent = elements.filter(un => un.etat === 'attend').length;
  return [attendent ? `${attendent} en attente` : '', pause && attendent ? 'en pause' : ''].filter(Boolean).join(', ');
}

/**
 * Le bloc de la file (file.css), caché quand rien n'attend ni n'a raté. `rater(erreur)` : une demande refusée.
 * `titreDe(conversation)` : son nom, dans la bulle d'une ligne. `reprise()` : `{ faire(un), empeche(un) }`, « Modifier » une
 * création ratée, ou pourquoi elle ne se modifie pas d'ici.
 */
export function blocDeLaFile({ file, titreDe = () => '', rater = () => {}, reprise = () => null }) {
  const mots = noeud('span', { role: 'status' }),
    pauser = boutonIcone({ icone: 'pause', nom: 'Mettre en pause', action: () => faire(file.pauser(!file.pause)) }),
    vider = boutonIcone({ icone: 'x', nom: 'Vider la file', action: () => faire(file.vider()) }),
    tete = noeud('div', { classe: 'file-tete' }, mots, pauser, vider),
    lignes = noeud('div', { classe: 'file-lignes defile', role: 'list' }),
    element = noeud('section', { classe: 'neuf file-studio', 'aria-label': 'File des créations' }, tete, lignes);
  const faire = demande => demande.catch(erreur => rater(erreur));
  function ligne(un) {
    const rate = un.etat === 'echec',
      prompt = un.prompt?.trim() || un.workflowName || '',
      dite = [prompt, [un.workflowName, un.origine === 'chat' && titreDe(un.conversationId)].filter(Boolean).join(' · ')],
      modifier = rate ? reprise() : null;
    return noeud(
      'div',
      { classe: 'file-ligne', role: 'listitem', data: { id: un.id, etat: un.etat } },
      rate ? signe('rate') : icone(ICONES[un.media] ?? 'cree', 'petite'),
      noeud('span', { classe: 'coupe', texte: prompt, 'data-tip': (rate ? [un.erreur, ...dite] : dite).filter(Boolean).join('\n') }),
      rate && bouton({ mot: 'Relancer', sorte: 'doux', action: () => faire(file.relancer(un.id)) }),
      modifier && boutonIcone({ icone: 'ecrit', nom: 'Modifier', action: () => modifier.faire(un), eteint: modifier.empeche(un) }),
      // Celle d'une réponse en cours s'arrête avec sa réponse.
      !(un.origine === 'chat' && un.tour) && boutonIcone({ icone: 'x', nom: 'Retirer', action: () => faire(file.retirer(un.id)) }),
    );
  }
  let montre = '';
  function peindre() {
    const elements = file.elements().filter(un => un.etat !== 'encours'),
      cle = JSON.stringify([file.pause, elements]);
    if (cle === montre) return;
    montre = cle;
    element.hidden = !elements.length;
    mots.textContent = motsDeLaFile({ pause: file.pause, elements }) || (elements.length > 1 ? `${elements.length} ratées` : 'Une ratée');
    const reprendre = file.pause;
    pauser.firstElementChild?.replaceWith(icone(reprendre ? 'play' : 'pause'));
    pauser.setAttribute('aria-label', reprendre ? 'Reprendre' : 'Mettre en pause');
    pauser.dataset.tip = pauser.getAttribute('aria-label');
    // Le clavier reste où il était, une ligne en moins au-dessus.
    const tenue = lignes.contains(document.activeElement) ? [...lignes.children].findIndex(une => une.contains(document.activeElement)) : -1;
    lignes.replaceChildren(...elements.map(ligne));
    if (tenue >= 0) (lignes.children[Math.min(tenue, lignes.children.length - 1)]?.querySelector('.bouton-icone') ?? vider).focus?.();
  }
  const oublier = file.ecouter(peindre);
  peindre();
  return Object.assign(element, { oublier, peindre });
}
