/**
 * Les sous-agents de Moodix AI (l'outil `task`) : une ligne chacun dans la réponse pendant qu'il travaille, son signe,
 * son nom, ce qu'il fait, son temps ; la réponse finie, dans sa trace, là où ils ont été lancés. Un clic entre dans sa
 * conversation (vue-sous-agent.mjs). Ce qu'un sous-agent écrit à Moodix en route se lit sous sa ligne.
 *
 * L'état vient du tour du sous-agent, suivi sur le fil par sa conversation, et de la demande d'accord que la
 * conversation principale pose à son nom ; une conversation rouverte le relit dans le résultat de l'appel (`<task …>`)
 * et dans `GET /api/sous-agents`.
 */
import { icone, noeud } from '../composants/noeud.mjs';
import { signe } from '../composants/signe.mjs';
import { wholeWhenCut } from '../help-tips.mjs';
import { avecSonChemin, dureeDite, etapeLue, ligneDite } from './trace/etapes.mjs';

/** Le nom de l'outil qui lance un sous-agent. */
const OUTIL = 'task';
/** Ce que le résultat dit d'un sous-agent arrêté par l'utilisateur (moodix-outils, `sous_agent::rendu`). */
export const ARRETE_PAR_VOUS = 'The user stopped this subagent.';
/** Ce que Moodix écrit d'un sous-agent coupé en route (Moodix fermé), sans qu'il ait été arrêté. */
export const COUPE = 'Interrupted before it finished. To continue its work, call task again with this id as task_id.';

const FINIS = ['fini', 'interrompu', 'echec'];

/** Chaque état, en mots. */
const BULLES = {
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

/** Un texte sur une ligne, sans les signes de sa mise en forme : ses premiers mots. */
const surUneLigne = texte => {
  const ligne = String(texte ?? '')
    .split('\n')
    .map(part => part.replace(/^\s*(?:#+|[-*+]|\d+\.|>)\s+/, '').replace(/[*_`]+/g, '').trim())
    .find(Boolean);
  return ligne && ligne.length > 200 ? ligne.slice(0, 199) + '…' : (ligne ?? '');
};
const dit = (etat, bulle = BULLES[etat]) => ({ etat, bulle });

/**
 * L'état d'un sous-agent. `tour` : la vue de son tour (le fil, `GET /api/sous-agents`) ; `rapport` : le résultat de son
 * appel lu (`lireLeRapport`) ; `accord` : la conversation principale pose une demande d'accord à son nom ; `vivante` :
 * la réponse principale tourne encore. Rend `{etat, bulle}`.
 */
export function etatDuSousAgent({ tour = null, rapport = null, accord = false, vivante = false } = {}) {
  if (rapport) {
    if (rapport.fini) return dit('fini');
    if (rapport.arrete) return dit('arrete');
    return dit(rapport.erreur === COUPE ? 'interrompu' : 'echec');
  }
  // Arrêté pendant que la page le suivait : par vous, ou avec la réponse principale.
  if (tour && FINIS.includes(tour.etat)) return dit({ fini: 'fini', interrompu: 'arrete', echec: 'echec' }[tour.etat]);
  if (accord || tour?.etape?.accord === true || (tour?.etat === 'attente' && tour.attente?.kind === 'accord')) return dit('accord');
  if (tour) {
    const etape = tour.etape;
    if (etape?.genre === 'attend' && etape.resume === SON_TOUR) return dit('son-tour');
    if (etape?.genre === 'attend' && etape.resume === LA_CREATION) return dit('son-tour', 'En attente de la fin de la création');
    return dit('travaille');
  }
  // Ni tour, ni rapport : il vient d'être lancé (la réponse tourne), sinon un redémarrage l'a interrompu.
  return dit(vivante ? 'travaille' : 'interrompu');
}

const SIGNES = {
  travaille: 'en-cours',
  'son-tour': 'a-venir',
  accord: 'a-vous',
  fini: 'fait',
  arrete: 'arrete',
  echec: 'rate',
  interrompu: 'arrete',
};
/**
 * Sa ligne : `{signe, objet, bout, fort, bulle}`. L'objet est ce qu'il fait, ce qu'il demande, les premiers mots de son
 * rapport ou son erreur ; le bout, son temps quand il est connu (`ms`). `bulle` : ce que la ligne ne dit pas elle-même.
 * `dossier` : celui où il travaille, dont ses fichiers se nomment.
 */
export function ligneDuSousAgent({ etat, bulle }, { tour = null, rapport = null, ms = null, dossier = '' } = {}) {
  const temps = Number.isFinite(ms) ? dureeDite(ms) : '',
    avec = mot => [mot, temps].filter(Boolean).join(' · '),
    lue = { signe: SIGNES[etat], objet: '', bout: temps, fort: ['accord', 'arrete', 'echec', 'interrompu'].includes(etat), bulle: '' };
  switch (etat) {
    case 'travaille': {
      const etape = avecSonChemin(etapeLue(tour?.etape), dossier),
        faite = etape && ligneDite({ ...etape, vivante: true });
      // Entre deux étapes, son modèle réfléchit ou écrit.
      return { ...lue, objet: !etape || etape.genre === 'pense' ? (tour ? 'Pense' : '') : `${faite.verbe} ${faite.objet}` };
    }
    case 'son-tour':
      return { ...lue, bout: 'À venir', bulle };
    case 'accord':
      return { ...lue, objet: surUneLigne(tour?.etape?.resume), bout: 'Attend', bulle };
    case 'fini':
      return { ...lue, objet: surUneLigne(rapport?.resultat || tour?.texte) };
    case 'arrete':
      return { ...lue, objet: 'Arrêté par vous', bout: avec('Arrêté') };
    case 'echec':
      return { ...lue, objet: surUneLigne(rapport ? rapport.erreur : tour?.fin?.erreur), bout: avec('Échec') };
    default:
      return { ...lue, bout: 'Interrompu' };
  }
}

/** La ligne dessinée ; `dire(ce que rend ligneDuSousAgent)` la met à jour. */
function dessinerLaLigne(nom, ouvrir) {
  const place = noeud('span', { classe: 'ligne-signe' }),
    objet = noeud('span', { classe: 'ligne-objet coupe' }),
    bout = noeud('span', { classe: 'ligne-bout' }),
    nomDit = noeud('span', { classe: 'ligne-verbe coupe', texte: nom }),
    bouton = noeud('button', { type: 'button', classe: 'ligne', onclick: ouvrir }, place, nomDit, objet, bout, noeud('span', { classe: 'ligne-fleche' }, icone('droite', 'petite'))),
    element = noeud('div', { classe: 'etape sous-agent' }, bouton);
  wholeWhenCut(nomDit);
  wholeWhenCut(objet);
  let montre = '';
  return {
    element,
    dire(ligne) {
      if (montre !== ligne.signe) place.replaceChildren(signe((montre = ligne.signe)));
      if (objet.textContent !== ligne.objet) objet.textContent = ligne.objet;
      if (bout.textContent !== ligne.bout) bout.textContent = ligne.bout;
      element.classList.toggle('forte', ligne.fort);
      if (ligne.bulle) bout.dataset.tip = ligne.bulle;
      else delete bout.dataset.tip;
      bouton.setAttribute('aria-label', [`Ouvrir le sous-agent ${nom}`, ligne.objet, ligne.bulle || ligne.bout].filter(Boolean).join(', '));
    },
  };
}
/** Ce qu'un sous-agent écrit à Moodix en route. `rendre(cible, texte)` : mis en forme comme une réponse. */
function dessinerLeMessage(nom, texte, rendre) {
  const corps = noeud('div', { classe: 'texte' });
  if (rendre) rendre(corps, texte);
  else corps.textContent = texte;
  return noeud('div', { classe: 'sous-agent-message', role: 'note', 'aria-label': `${nom}, à Moodix` }, noeud('p', { classe: 'sous-agent-de', texte: `${nom}, à Moodix` }), corps);
}

/**
 * Les sous-agents des réponses montrées. `fil` : le fil des événements (fil.mjs) ; `api(chemin)` comme la page ;
 * `ouvrir(fiche)` ouvre la conversation d'un sous-agent ; `rendre(cible, texte)` met un message en forme ; `dossier()` :
 * celui où ils travaillent ; `now` et `every`, l'horloge.
 *
 * Une fiche par appel `task` : `{appel, conversationId, nom, genre, consigne, principale, tour, recu, rapport, bilan,
 * dansLeFil, dansLaTrace, messages}` ; `recu` : quand la vue de son tour est arrivée ; `messages` : ce qu'il a écrit.
 */
export function registreDesSousAgents({
  fil = null,
  api = null,
  ouvrir = () => {},
  rendre = null,
  dossier = () => '',
  now = () => globalThis.performance?.now?.() ?? Date.now(),
  every = (faire, ms) => {
    const minuterie = globalThis.setInterval?.(faire, ms);
    minuterie?.unref?.();
    return () => globalThis.clearInterval?.(minuterie);
  },
} = {}) {
  const parAppel = new Map(),
    // La conversation d'un sous-agent → sa dernière fiche (`task_id` en reprend une : le dernier appel la suit).
    parConversation = new Map(),
    // La conversation principale → `{appel, nom}` du sous-agent dont elle pose la demande d'accord (null : aucune).
    accords = new Map(),
    // Les conversations principales dont la réponse tourne.
    vivantes = new Set();
  let arreter = null;

  /** La demande d'accord est la sienne : par son appel, deux sous-agents pouvant porter le même nom ; sans lui, par son nom. */
  function demande(fiche) {
    const posee = accords.get(fiche.principale);
    if (!posee) return false;
    return parAppel.has(posee.appel) ? posee.appel === fiche.appel : Boolean(fiche.nom) && posee.nom === fiche.nom;
  }
  const etatDe = fiche =>
    etatDuSousAgent({
      tour: fiche.tour,
      rapport: fiche.rapport,
      accord: demande(fiche),
      // (Ceux d'une réponse d'avant ne tournent plus, même si une autre se fait.)
      vivante: Boolean(fiche.dansLeFil) && vivantes.has(fiche.principale),
    });
  /** Son temps, sans celui où il vous attend : celui que dit le serveur, et ce qui a passé depuis. */
  function tempsDe(fiche, etat) {
    if (etat !== 'travaille') return fiche.tour?.bilan?.ms ?? fiche.bilan?.ms ?? null;
    return Number.isFinite(fiche.tour?.ms) ? fiche.tour.ms + Math.max(0, now() - fiche.recu) : null;
  }
  function repeindre(fiche) {
    const etat = etatDe(fiche),
      ligne = ligneDuSousAgent(etat, { ...fiche, ms: tempsDe(fiche, etat.etat), dossier: dossier() });
    fiche.dansLeFil?.dire(ligne);
    fiche.dansLaTrace?.dire(ligne);
  }
  /** Le temps de ceux qui travaillent avance, chaque seconde, tant qu'il y en a. */
  function battre() {
    const auTravail = [...parAppel.values()].filter(fiche => vivantes.has(fiche.principale) && etatDe(fiche).etat === 'travaille');
    for (const fiche of auTravail) repeindre(fiche);
    if (auTravail.length && !arreter) arreter = every(battre, 1000);
    if (!auTravail.length && arreter) arreter = void arreter();
  }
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
      recu: 0,
      rapport: null,
      bilan: null,
      dansLeFil: null,
      dansLaTrace: null,
      messages: [],
    };
    for (const [cle, valeur] of Object.entries(champs)) if (valeur !== undefined && valeur !== null && valeur !== '') lue[cle] = valeur;
    parAppel.set(appel, lue);
    if (lue.conversationId) parConversation.set(lue.conversationId, lue);
    return lue;
  }
  const nouvelleLigne = lue => dessinerLaLigne(lue.nom, () => lue.conversationId && ouvrir(lue));

  /** Sa ligne dans la réponse `view`, là où elle en est, pendant que la réponse se fait. */
  function poser(view, lue) {
    lue.dansLeFil?.element.remove();
    lue.dansLeFil = nouvelleLigne(lue);
    view.placer(lue.dansLeFil.element);
    repeindre(lue);
  }
  /** La réponse finie, le fil ne garde que ses mots : lignes et messages ne sont plus que dans la trace. */
  function rentrer(principale) {
    for (const lue of deLaPrincipale(principale)) {
      if (!lue.dansLeFil) continue;
      lue.dansLeFil.element.remove();
      lue.dansLeFil = null;
      for (const message of lue.messages) message.remove();
    }
  }
  function principaleVivante(principale, vivante) {
    if (vivante) vivantes.add(principale);
    else if (vivantes.delete(principale)) rentrer(principale);
    for (const lue of deLaPrincipale(principale)) repeindre(lue);
    battre();
  }

  /** Le fil : l'état de chaque sous-agent suivi par sa conversation, et la demande d'accord posée à son nom. */
  function brancher(lefil) {
    lefil?.ecouter?.('tour', evenement => {
      if (!['etat', 'etape'].includes(evenement?.quoi)) return;
      const sienne = parConversation.get(evenement.conversationId);
      if (sienne) {
        sienne.tour = { ...(evenement.tour ?? {}), etat: evenement.etat ?? evenement.tour?.etat };
        sienne.recu = now();
        repeindre(sienne);
      }
      // (L'étape seule a changé : la réponse, elle, en est au même point.)
      if (evenement.quoi === 'etape') return;
      const principale = evenement.conversationId;
      if (deLaPrincipale(principale).length) {
        const qui = evenement.etat === 'attente' && typeof evenement.tour?.attente?.qui === 'string' ? evenement.tour.attente.qui.trim() : null;
        // (L'étape de la conversation principale dit l'appel qui demande.)
        accords.set(principale, qui === null ? null : { appel: evenement.tour.etape?.appel ?? '', nom: qui });
        principaleVivante(principale, !FINIS.includes(evenement.etat));
      } else if (sienne) battre();
    });
    // Des événements perdus (le fil coupé, le serveur relancé) : relus.
    lefil?.ecouter?.('trou', () => {
      for (const principale of new Set([...parAppel.values()].map(lue => lue.principale).filter(Boolean))) void relire(principale);
    });
  }
  brancher(fil);

  /** Les sous-agents de `principale` relus au serveur : leur conversation, leur tour, leur temps (une page rechargée). */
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
      const lue = fiche(lu.appel, { conversationId: lu.conversationId, principale, bilan: lu.bilan });
      if (lu.tour) Object.assign(lue, { tour: lu.tour, recu: now() });
      repeindre(lue);
    }
    battre();
  }

  return {
    /** (Le fil) Un sous-agent démarre dans la réponse `view` de `talkId` : sa ligne, là où la réponse en est. */
    annonce({ view, talkId, evenement }) {
      if (!evenement?.appel) return;
      vivantes.add(talkId);
      const lue = fiche(evenement.appel, {
        conversationId: evenement.conversation,
        nom: evenement.nom,
        genre: evenement.genre,
        principale: talkId,
      });
      if (lue.dansLeFil) repeindre(lue);
      else poser(view, lue);
      view.trace?.delegue(evenement.appel);
      battre();
    },
    /** (Le fil) Un sous-agent écrit à Moodix pendant son travail : montré aussitôt, là où la réponse en est. */
    message({ view, evenement }) {
      if (typeof evenement?.texte !== 'string' || !evenement.texte.trim()) return null;
      const lue = parConversation.get(evenement.conversation),
        element = dessinerLeMessage(String(evenement.qui || lue?.nom || 'Sous-agent'), evenement.texte, rendre);
      // Sous sa ligne, après ce qu'il a déjà écrit ; sa ligne n'est pas là : où la réponse en est.
      const avant = lue?.messages.at(-1) ?? lue?.dansLeFil?.element;
      if (avant?.parentNode) avant.after(element);
      else view.placer(element);
      lue?.messages.push(element);
      return element;
    },
    /**
     * Une réponse relue (une conversation ouverte, la page rechargée) : les appels `task` de son message, chacun avec
     * son résultat (`{appel, resultat}`). `vivante` : elle se fait encore, leurs lignes sont dans la réponse.
     */
    depuisLesAppels({ view, talkId, appels, vivante = false }) {
      if (vivante) vivantes.add(talkId);
      for (const { appel, resultat } of appels) {
        if (!estUnSousAgent(appel) || !appel.id) continue;
        const demande = argumentsDuSousAgent(appel),
          rapport = lireLeRapport(resultat?.content),
          lue = fiche(appel.id, {
            conversationId: rapport?.conversationId || demande.reprend,
            nom: demande.nom,
            genre: demande.genre,
            consigne: demande.consigne,
            principale: talkId,
          });
        Object.assign(lue, { rapport, dansLaTrace: null, messages: rapport?.messages ? [dessinerLeMessage(lue.nom, rapport.messages, rendre)] : [] });
        if (!vivante) continue;
        poser(view, lue);
        for (const message of lue.messages) view.placer(message);
      }
      battre();
    },
    /** Ce que la trace montre de l'appel `appel` : sa ligne, puis, la réponse finie, ce qu'il a écrit. */
    dansLaTrace(appel) {
      const lue = parAppel.get(appel);
      if (!lue) return [];
      lue.dansLaTrace ??= nouvelleLigne(lue);
      repeindre(lue);
      return [lue.dansLaTrace.element, ...(lue.dansLeFil ? [] : lue.messages)];
    },
    /** La réponse de `principale` tourne, ou plus. */
    principale: (principale, { vivante }) => principaleVivante(principale, vivante),
    relire,
    /** Le fil de la page, quand il est prêt (créé après le registre). */
    brancher,
    /** La fiche du sous-agent de la conversation `conversationId`. */
    de: conversationId => parConversation.get(conversationId) ?? null,
  };
}
