/**
 * Les sous-agents dans la conversation principale (maquette MdSousAgents ; sous-agents-plan.md § 6 et § 9 ; 21/12).
 * Moodix AI appelle l'outil `task` : là où l'appel est dans sa réponse, un bloc par sous-agent (son logo, son nom, son
 * état à droite), les uns sous les autres. Un clic ouvre sa vue, dans l'onglet de la conversation principale
 * (vue-sous-agent.mjs). Un message qu'un sous-agent écrit en route s'affiche aussitôt sous les blocs (message-agent.mjs).
 *
 * L'état vient du tour du sous-agent, suivi sur le fil par sa conversation, et de la demande d'accord que la
 * conversation principale pose à son nom ; une conversation rouverte le relit dans le résultat de l'appel (`<task …>`)
 * et dans `GET /api/sous-agents` :
 * - il travaille : son logo et son nom en blanc, un cercle qui tourne à droite ;
 * - il attend son tour (derrière une autre réponse, ou la fin d'une création) : logo et nom en gris clair, rien à
 *   droite, la bulle le dit ;
 * - il attend votre accord : la pastille jaune ;
 * - fini : la pastille blanche, le nom en gris ; arrêté par vous : la même, bulle « Arrêté » (pas une erreur) ;
 * - en échec : la pastille rouge, l'erreur dans la bulle ; interrompu par un redémarrage : rouge, « Interrompu ».
 */
import { wholeWhenCut } from './help-tips.mjs';
import { MOODIX, messageDAgent } from './message-agent.mjs';

/** Le nom de l'outil qui lance un sous-agent. */
export const OUTIL = 'task';
/** Ce que le résultat dit d'un sous-agent arrêté par l'utilisateur (moodix-outils, `sous_agent::rendu`). */
export const ARRETE_PAR_VOUS = 'The user stopped this subagent.';
/** Ce que Moodix écrit d'un sous-agent coupé en route (Moodix fermé), sans qu'il ait été arrêté. */
export const COUPE = 'Interrupted before it finished. To continue its work, call task again with this id as task_id.';

const FINIS = ['fini', 'interrompu', 'echec'];

/** La bulle de chaque état. */
export const BULLES = {
  travaille: 'Travaille',
  'son-tour': 'En attente de son tour',
  accord: 'Attend votre accord',
  fini: 'Terminé',
  arrete: 'Arrêté',
  echec: 'Échec',
  interrompu: 'Interrompu',
};
/** Ce qu'une étape « attend » d'un sous-agent dit quand il attend son tour (moodix-boucle, `etape` en cours). */
const SON_TOUR = 'son tour';
const LA_CREATION = 'la fin de la création';

/** Un appel de l'outil des sous-agents. */
export const estUnSousAgent = appel => appel?.function?.name === OUTIL;

/** Ce que l'appel demande : `{nom, genre, consigne, reprend}` (la `description` est son nom). */
export function argumentsDuSousAgent(appel) {
  let lus = {};
  try {
    lus = JSON.parse(appel?.function?.arguments || '{}') ?? {};
  } catch {
    lus = {};
  }
  const texte = valeur => (typeof valeur === 'string' ? valeur.trim() : '');
  return {
    nom: texte(lus.description) || 'Sous-agent',
    genre: texte(lus.subagent_type) || 'general',
    consigne: texte(lus.prompt),
    reprend: texte(lus.task_id) || null,
  };
}

/** Ce qui est entre `<balise>` et sa fin (sans les retours à la ligne qui les bordent) ; une fin coupée : jusqu'au bout. */
function entre(texte, balise, depuis = 0) {
  const ouverte = texte.indexOf(`<${balise}>`, depuis);
  if (ouverte < 0) return null;
  const debut = ouverte + balise.length + 2;
  const fin = texte.lastIndexOf(`</${balise}>`);
  const dedans = texte.slice(debut, fin > debut ? fin : undefined);
  return dedans.replace(/^\n/, '').replace(/\n$/, '');
}

/**
 * Le résultat d'un appel `task` (`<task id="…" state="completed|error">[<task_messages>…]<task_result|task_error>…`),
 * lu : `{conversationId, fini, arrete, erreur, resultat, messages}` ; `messages` : ce que le sous-agent a écrit en
 * route, tel quel ('' sans). Un sous-agent jamais parti (`Error: …`) : en échec, sans conversation. Rien d'autre (un
 * appel resté sans résultat) : null.
 */
export function lireLeRapport(contenu) {
  const texte = typeof contenu === 'string' ? contenu : '';
  const tete = /^\s*<task id="([^"]*)" state="([^"]*)">/.exec(texte);
  if (!tete) {
    if (!texte.startsWith('Error: ')) return null;
    return { conversationId: '', fini: false, arrete: false, erreur: texte.slice(7).trim(), resultat: '', messages: '' };
  }
  let messages = '',
    suite = tete[0].length;
  const ouverts = texte.indexOf('<task_messages>', suite);
  if (ouverts >= 0) {
    // Leur fin : la dernière avant le rapport (un message peut citer la balise).
    const rapport = Math.max(texte.lastIndexOf('<task_result>'), texte.lastIndexOf('<task_error>'));
    const fin = texte.lastIndexOf('</task_messages>', rapport >= 0 ? rapport : undefined);
    const debut = ouverts + '<task_messages>'.length;
    messages = texte
      .slice(debut, fin > debut ? fin : undefined)
      .replace(/^\n/, '')
      .replace(/\n$/, '');
    suite = fin > debut ? fin : texte.length;
  }
  const fini = tete[2] === 'completed';
  const resultat = fini ? (entre(texte.replace(/\n<\/task>\s*$/, ''), 'task_result', suite) ?? '') : '';
  const erreur = fini ? '' : (entre(texte.replace(/\n<\/task>\s*$/, ''), 'task_error', suite) ?? '').trim();
  return { conversationId: tete[1], fini, arrete: !fini && erreur === ARRETE_PAR_VOUS, erreur, resultat, messages };
}

/** Une erreur dite dans la bulle : sur une ligne, pas plus de 200 caractères. */
const erreurDite = erreur => {
  const ligne = String(erreur ?? '')
    .replace(/\s+/g, ' ')
    .trim();
  return ligne.length > 200 ? ligne.slice(0, 199) + '…' : ligne;
};
const dit = (etat, detail = '') => ({ etat, bulle: detail ? `${BULLES[etat]} · ${detail}` : BULLES[etat] });

/**
 * L'état d'un bloc. `tour` : la vue du tour du sous-agent (le fil, `GET /api/sous-agents`) ; `rapport` : le résultat de
 * son appel lu (`lireLeRapport`) ; `accord` : la conversation principale pose une demande d'accord à son nom ;
 * `vivante` : la réponse principale tourne encore. Rend `{etat, bulle}`.
 */
export function etatDuSousAgent({ tour = null, rapport = null, accord = false, vivante = false } = {}) {
  if (rapport) {
    if (rapport.fini) return dit('fini');
    if (rapport.arrete) return dit('arrete');
    if (rapport.erreur === COUPE) return dit('interrompu');
    return dit('echec', erreurDite(rapport.erreur));
  }
  if (tour && FINIS.includes(tour.etat)) {
    if (tour.etat === 'fini') return dit('fini');
    // Arrêté pendant que la page le suivait : par vous (« Arrêter »), ou avec la réponse principale.
    if (tour.etat === 'interrompu') return dit('arrete');
    return dit('echec', erreurDite(tour.fin?.erreur));
  }
  if (accord || tour?.etape?.accord === true || (tour?.etat === 'attente' && tour.attente?.kind === 'accord')) return dit('accord');
  if (tour) {
    const etape = tour.etape;
    if (etape?.genre === 'attend' && etape.resume === SON_TOUR) return dit('son-tour');
    if (etape?.genre === 'attend' && etape.resume === LA_CREATION)
      return { etat: 'son-tour', bulle: 'En attente de la fin de la création' };
    return dit('travaille');
  }
  // Ni tour, ni rapport : il vient d'être lancé (la réponse tourne), sinon un redémarrage l'a interrompu.
  return dit(vivante ? 'travaille' : 'interrompu');
}

/** Le bloc d'un sous-agent : un bouton, `dire({etat, bulle})` le met à jour. */
export function blocDeSousAgent({ node, icon = () => node('span'), nom, ouvrir = () => {} }) {
  const element = node('button', 'sous-agent');
  element.type = 'button';
  element.setAttribute('aria-label', `Ouvrir le sous-agent ${nom}`);
  const logo = node('span', 'sous-agent-logo');
  logo.setAttribute('aria-hidden', 'true');
  logo.append(icon('sous-agent'));
  const nomDit = node('span', 'sous-agent-nom', nom);
  // Coupé : entier dans sa bulle, qui prend alors la place de celle de l'état.
  wholeWhenCut(nomDit);
  const signe = node('span', 'sous-agent-etat');
  signe.setAttribute('role', 'img');
  element.append(logo, nomDit, signe);
  element.onclick = () => ouvrir();
  return {
    element,
    dire({ etat, bulle }) {
      element.dataset.etat = etat;
      // La bulle de l'état sur tout le bloc : « En attente de son tour » n'a rien à droite à survoler.
      element.dataset.tip = bulle;
      signe.setAttribute('aria-label', bulle);
    },
  };
}

/**
 * Les sous-agents des réponses montrées. `fil` : le fil des événements (fil.mjs) ; `api(chemin)` comme la page ;
 * `ouvrir(fiche)` ouvre la vue d'un sous-agent ; `rendre(cible, texte)` met un message en forme.
 *
 * Une fiche par appel `task` : `{appel, conversationId, nom, genre, consigne, principale, tour, rapport, bloc}`.
 */
export function registreDesSousAgents({
  node,
  icon = () => node('span'),
  fil = null,
  api = null,
  ouvrir = () => {},
  rendre = null,
}) {
  const parAppel = new Map(),
    // La conversation d'un sous-agent → sa dernière fiche (`task_id` en reprend une : le dernier appel la suit).
    parConversation = new Map(),
    // La conversation principale → le nom du sous-agent dont elle pose la demande d'accord (null : aucune).
    accords = new Map(),
    // Les conversations principales dont la réponse tourne.
    vivantes = new Set();

  const etatDe = fiche =>
    etatDuSousAgent({
      tour: fiche.tour,
      rapport: fiche.rapport,
      accord: Boolean(fiche.nom) && accords.get(fiche.principale) === fiche.nom,
      vivante: vivantes.has(fiche.principale),
    });
  const repeindre = fiche => fiche.bloc?.dire(etatDe(fiche));
  const deLaPrincipale = principale => [...parAppel.values()].filter(fiche => fiche.principale === principale);

  function fiche(appel, champs = {}) {
    const lue = parAppel.get(appel) ?? {
      appel,
      conversationId: null,
      nom: '',
      genre: '',
      consigne: '',
      principale: null,
      tour: null,
      rapport: null,
      bloc: null,
    };
    for (const [cle, valeur] of Object.entries(champs))
      if (valeur !== undefined && valeur !== null && valeur !== '') lue[cle] = valeur;
    parAppel.set(appel, lue);
    if (lue.conversationId) parConversation.set(lue.conversationId, lue);
    return lue;
  }

  /** Le bloc de `fiche` dans la réponse `view` : avec ceux de la même réponse, posé là où elle en est. */
  function poser(view, lue) {
    const bloc = blocDeSousAgent({ node, icon, nom: lue.nom, ouvrir: () => lue.conversationId && ouvrir(lue) });
    lue.bloc = bloc;
    if (!view.groupeSousAgents) {
      const groupe = node('div', 'sous-agents');
      groupe.setAttribute('role', 'group');
      groupe.setAttribute('aria-label', 'Sous-agents');
      view.groupeSousAgents = groupe;
      view.placer(groupe);
    }
    view.groupeSousAgents.append(bloc.element);
    repeindre(lue);
    return bloc;
  }

  /** Un message d'un sous-agent à Moodix AI, sous les blocs : le bloc suivant ouvre un nouveau groupe. */
  function poserLeMessage(view, nom, texte) {
    const element = messageDAgent({ node, icon, de: { nom }, vers: MOODIX, texte, rendre });
    view.placer(element);
    view.groupeSousAgents = null;
    return element;
  }

  /** Le fil : l'état de chaque sous-agent suivi par sa conversation, et la demande d'accord posée à son nom. */
  function brancher(lefil) {
    lefil?.ecouter?.('tour', evenement => {
      if (evenement?.quoi !== 'etat') return;
      const sienne = parConversation.get(evenement.conversationId);
      if (sienne) {
        sienne.tour = { ...(evenement.tour ?? {}), etat: evenement.etat };
        repeindre(sienne);
      }
      const principale = evenement.conversationId;
      if (!deLaPrincipale(principale).length) return;
      const qui =
        evenement.etat === 'attente' && typeof evenement.tour?.attente?.qui === 'string'
          ? evenement.tour.attente.qui.trim()
          : null;
      accords.set(principale, qui);
      if (FINIS.includes(evenement.etat)) vivantes.delete(principale);
      else vivantes.add(principale);
      for (const lue of deLaPrincipale(principale)) repeindre(lue);
    });
    // Des événements perdus (le fil coupé, le serveur relancé) : relus.
    lefil?.ecouter?.('trou', () => {
      for (const principale of new Set([...parAppel.values()].map(lue => lue.principale).filter(Boolean)))
        void relire(principale);
    });
  }
  brancher(fil);

  /** Les sous-agents de `principale` relus au serveur : leur conversation et leur tour (une page rechargée). */
  async function relire(principale) {
    if (!api || !principale) return;
    let lus = [];
    try {
      lus = (await (await api(`sous-agents?conversation=${encodeURIComponent(principale)}`)).json())?.sousAgents ?? [];
    } catch {
      return;
    }
    for (const lu of lus) {
      if (!lu?.appel || !parAppel.has(lu.appel)) continue;
      const lue = fiche(lu.appel, { conversationId: lu.conversationId, principale });
      lue.tour = lu.tour ?? lue.tour;
      repeindre(lue);
    }
  }

  return {
    /** (Le fil) Un sous-agent démarre dans la réponse `view` de `talkId` : son bloc, là où la réponse en est. */
    annonce({ view, talkId, evenement }) {
      if (!evenement?.appel) return;
      vivantes.add(talkId);
      const deja = parAppel.get(evenement.appel)?.bloc;
      const lue = fiche(evenement.appel, {
        conversationId: evenement.conversation,
        nom: evenement.nom,
        genre: evenement.genre,
        principale: talkId,
      });
      if (deja?.element?.isConnected) repeindre(lue);
      else poser(view, lue);
    },
    /** (Le fil) Un sous-agent écrit à Moodix AI pendant son travail : montré aussitôt sous les blocs. */
    message({ view, evenement }) {
      if (typeof evenement?.texte !== 'string' || !evenement.texte.trim()) return null;
      const lue = parConversation.get(evenement.conversation);
      return poserLeMessage(view, String(evenement.qui || lue?.nom || 'Sous-agent'), evenement.texte);
    },
    /**
     * Une réponse relue (une conversation ouverte, la page rechargée) : les appels `task` de son message, chacun avec
     * son résultat (`{appel, resultat}`), en blocs ; puis ce que leurs sous-agents ont écrit en route.
     */
    depuisLesAppels({ view, talkId, appels, vivante = false }) {
      if (vivante) vivantes.add(talkId);
      const ecrits = [];
      for (const { appel, resultat } of appels) {
        if (!estUnSousAgent(appel) || !appel.id) continue;
        const demande = argumentsDuSousAgent(appel),
          rapport = lireLeRapport(resultat?.content);
        const lue = fiche(appel.id, {
          conversationId: rapport?.conversationId || demande.reprend,
          nom: demande.nom,
          genre: demande.genre,
          consigne: demande.consigne,
          principale: talkId,
        });
        lue.rapport = rapport;
        poser(view, lue);
        if (rapport?.messages) ecrits.push([lue.nom, rapport.messages]);
      }
      for (const [nom, texte] of ecrits) poserLeMessage(view, nom, texte);
    },
    /** La réponse de `principale` tourne (ou plus) : un bloc sans tour ni rapport travaille, ou a été interrompu. */
    principale(principale, { vivante }) {
      if (vivante) vivantes.add(principale);
      else vivantes.delete(principale);
      for (const lue of deLaPrincipale(principale)) repeindre(lue);
    },
    relire,
    /** Le fil de la page, quand il est prêt (créé après le registre). */
    brancher,
    /** La fiche du sous-agent de la conversation `conversationId`. */
    de: conversationId => parConversation.get(conversationId) ?? null,
    /** La fiche de l'appel `appel` (les essais). */
    parAppel: appel => parAppel.get(appel) ?? null,
    /** L'état montré d'une fiche (les essais). */
    etatDe,
  };
}
