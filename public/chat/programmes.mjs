/**
 * Les programmes que l'agent laisse tourner (un site ouvert, une longue conversion) : leurs lignes dans la bande au-dessus de la
 * saisie (bande.mjs) ; et la question avant qu'Axolithe se ferme, puisqu'ils s'arrêtent avec lui, comme les agents en fond.
 *
 * Ils viennent du serveur (rust/ARCHITECTURE.md § 7) : l'événement `programme` du fil dit celui qui part, change ou finit ;
 * `GET /api/programmes?conversation=` les relit à l'ouverture d'une conversation et quand le fil revient. Ce qu'un programme
 * écrit est écrit par n'importe qui : du texte, et un lien seulement pour l'adresse que le serveur a reconnue (`adresse`).
 */
import { demander } from '../composants/question.mjs';
import { bandeDuChat } from './bande.mjs';
import { compte, visible } from './demandes/mots.mjs';

/** L'outil qui lance une commande : une conversation où il n'a jamais servi n'a aucun programme. */
const OUTIL = 'shell';
const ARRETER = 'Arrêter ce programme';
/** Dans la question, une commande plus longue finit par « … ». */
const COMMANDE_MAX = 300;
/** Avant de fermer, le serveur a ce temps pour dire ce qui tourne ; sans réponse, ce que la page en sait. */
const REPONSE = 3000;

/** Depuis quand il tourne : « 40 s », « 12 min », « 2 h 05 ». */
export function tempsDit(ms) {
  if (!Number.isFinite(ms)) return '';
  const secondes = Math.max(0, Math.floor(ms / 1000)),
    minutes = Math.floor(secondes / 60);
  if (secondes < 60) return `${secondes} s`;
  return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, '0')}`;
}

const lignesDe = texte => String(texte ?? '').trim().split(/\r\n|\r|\n/).map(visible);
/** Une commande sur une ligne : la première, suivie de « … » s'il y en a d'autres. */
function surUneLigne(commande) {
  const [premiere, ...reste] = lignesDe(commande);
  return reste.length ? `${premiere.trimEnd()} …` : premiere;
}

/**
 * Ce que sa ligne dit : `commande` (`entiere` : toutes ses lignes), `lien` et son `dit` (l'adresse sans « http:// »), ou sa
 * dernière ligne, et depuis quand il tourne.
 */
export function ligneDuProgramme(vue, maintenant = Date.now()) {
  const lien = /^https?:\/\//i.test(vue.adresse ?? '') ? vue.adresse : '';
  return {
    commande: surUneLigne(vue.commande),
    entiere: lignesDe(vue.commande).join('\n'),
    lien,
    dit: visible(lien ? lien.replace(/^https?:\/\//i, '').replace(/^([^/?#]+)\/$/, '$1') : String(vue.derniere ?? '').trim()),
    temps: tempsDit(maintenant - Date.parse(vue.depuis)),
  };
}

/** Ce qui s'arrêterait avec Axolithe, en une phrase : le nom d'un seul, le compte de plusieurs. */
function ceQuiSArrete(programmes, agents) {
  const tous = programmes.length + agents.length;
  if (tous > 1) {
    const comptes = [agents.length && compte(agents.length, 'agent'), programmes.length && compte(programmes.length, 'programme')].filter(Boolean);
    return `${comptes.join(' et ')} ${programmes.length ? 'tournent' : 'travaillent'} encore : ils s’arrêteront aussi.`;
  }
  if (agents.length) return `L’agent « ${visible(agents[0].nom)} » travaille encore : il s’arrêtera aussi.`;
  const commande = surUneLigne(programmes[0].commande),
    dite = commande.length > COMMANDE_MAX ? commande.slice(0, COMMANDE_MAX - 1) + '…' : commande;
  return `« ${dite} » tourne encore : il s’arrêtera aussi.`;
}
/**
 * La question avant de fermer ou de redémarrer Axolithe, telle que `demander` la prend (`seul` : aucun geste ne l'amène ; `agents` : ceux
 * en fond, `{nom}`) ; null quand rien ne tourne.
 */
export function questionDuDepart(programmes, { redemarrer = false, seul = false, agents = [] } = {}) {
  if (!programmes.length && !agents.length) return null;
  const quoi = redemarrer ? 'Redémarrer' : 'Fermer';
  return [`${quoi} Axolithe ?`, { mots: ceQuiSArrete(programmes, agents), oui: quoi, non: 'Annuler', entree: !seul }];
}

const EN_COURS = 'en-cours';
const cleDe = vue => `${vue.conversation}/${vue.numero}`;
/** Ce que dit `promesse`, si le serveur le dit à temps (`REPONSE`). */
const aTemps = promesse => Promise.race([promesse, new Promise((_, non) => setTimeout(non, REPONSE).unref?.())]);

/**
 * Les programmes dans la `bande` au-dessus de la saisie (ou la leur, dans `racine`). `api(route, corps, options)` comme la page ;
 * `notice` dit une erreur ; `saisir()` rend le clavier à la saisie ; `joint()` : le serveur répond ; `agents()` : ceux en fond, dans
 * toutes les conversations, qu'Axolithe arrêterait aussi en se fermant ; `maintenant` et `chaque`, l'horloge.
 */
export function programmesDuChat({
  racine,
  api,
  notice = () => {},
  saisir,
  joint = () => true,
  agents = async () => [],
  maintenant = () => Date.now(),
  chaque,
  bande = bandeDuChat({ racine, saisir, chaque }),
}) {
  // Ceux qui tournent, par leur clé : `{vue, rang, recu}` ; `rang` : le numéro de l'événement qui l'a dit, `recu` : quand.
  const vivants = new Map(),
    // Un programme fini ne repart pas : ce qu'on en apprend ensuite est en retard.
    finis = new Set(),
    // Les conversations où l'agent a lancé une commande : les seules que l'on relit.
    conversations = new Set(),
    // La dernière relecture demandée de chacune.
    relectures = new Map();
  let ici = null,
    lus = null,
    combien = 0,
    horloge = 0,
    demandee = null;

  /** Ce que le serveur dit d'un programme ; `rang` : celui de l'événement, null pour une réponse. Vrai : quelque chose a changé. */
  function apprendre(vue, rang = null) {
    if (!vue?.conversation || !Number.isInteger(vue.numero)) return false;
    const cle = cleDe(vue),
      connu = vivants.get(cle);
    if (vue.etat !== EN_COURS) {
      finis.add(cle);
      return vivants.delete(cle);
    }
    if (finis.has(cle) || (connu && rang !== null && rang <= connu.rang)) return false;
    conversations.add(vue.conversation);
    vivants.set(cle, { vue, rang: rang ?? connu?.rang ?? -1, recu: ++horloge });
    return true;
  }

  /** Ceux de la conversation montrée, dans l'ordre où ils sont partis. */
  function lignes() {
    const siens = [...vivants].filter(([, { vue }]) => vue.conversation === ici).sort(([, un], [, autre]) => un.vue.numero - autre.vue.numero),
      heure = maintenant();
    return siens.map(([cle, { vue }]) => {
      const { commande, entiere, ...ligne } = ligneDuProgramme(vue, heure);
      return { cle, nom: commande, entier: entiere, signe: EN_COURS, ...ligne };
    });
  }

  async function arreter(cle) {
    const connu = vivants.get(cle);
    if (!connu) return;
    const { conversation, numero } = connu.vue;
    try {
      apprendre((await (await api(`programmes/${encodeURIComponent(conversation)}/${numero}/arreter`, {})).json())?.programme);
    } catch (erreur) {
      // (Fini pendant ce temps : c'est ce que vous vouliez.)
      if (vivants.has(cle)) notice(erreur?.message ?? String(erreur));
    }
  }
  const peindre = bande.source({ arret: ARRETER, mono: true, lignes, arreter });

  /** Ceux de `conversation` relus au serveur, si l'agent y a travaillé. Un événement arrivé pendant ce temps est plus récent. */
  async function relire(conversation = ici) {
    if (!conversation || !conversations.has(conversation)) return;
    const depart = horloge,
      relecture = {};
    relectures.set(conversation, relecture);
    let recus;
    try {
      recus = (await (await api(`programmes?conversation=${encodeURIComponent(conversation)}`)).json())?.programmes ?? [];
    } catch {
      return;
    }
    if (relectures.get(conversation) !== relecture) return;
    const la = new Set(recus.map(cleDe));
    for (const [cle, { vue, recu }] of vivants) if (vue.conversation === conversation && recu <= depart && !la.has(cle)) vivants.delete(cle);
    for (const vue of recus) if (vue.etat !== EN_COURS || !(vivants.get(cleDe(vue))?.recu > depart)) apprendre(vue);
    peindre();
  }

  /** Tous ceux qui tournent, toutes conversations comprises. */
  async function tous() {
    try {
      // (Le délai court pour tout, la clé de la page reprise comprise : jamais une fermeture qui attend sans fin.)
      const lus = await aTemps(api('programmes').then(reponse => reponse.json()));
      return (lus?.programmes ?? []).filter(vue => vue.etat === EN_COURS);
    } catch {
      return [...vivants.values()].map(({ vue }) => vue);
    }
  }

  return {
    /** La conversation montrée et ses messages : appelée à chaque changement de la page, elle ne relit qu'à son ouverture. */
    suivre(conversation, messages = []) {
      const change = conversation !== ici;
      let aRelire = change && conversations.has(conversation);
      if (conversation && !conversations.has(conversation) && (change || messages !== lus || messages.length !== combien)) {
        aRelire = messages.some(message => message?.tool_calls?.some?.(appel => appel?.function?.name === OUTIL));
        if (aRelire) conversations.add(conversation);
      }
      ici = conversation;
      lus = messages;
      combien = messages.length;
      if (change) peindre();
      if (aRelire) void relire(conversation);
    },
    relire,
    /** La question du départ (fermer, redémarrer) est posée, ou va l'être. */
    questionOuverte: () => demandee !== null,
    /** Le fil de la page, quand il est prêt. */
    brancher(fil) {
      fil.ecouter('programme', (vue, rang) => apprendre(vue, rang) && vue.conversation === ici && peindre());
      // Des événements perdus, ou un autre serveur, qui recompte les siens : seul ce qu'il redit est sûr.
      fil.ecouter('trou', () => {
        for (const [cle, connu] of vivants) {
          if (connu.vue.conversation === ici) connu.rang = -1;
          else vivants.delete(cle);
        }
        void relire();
      });
    },
    /**
     * Axolithe va se fermer, ou redémarrer (`redemarrer`) : faux s'il doit rester ouvert. Rien ne tourne : vrai, sans question.
     * `acceptes` : une mise à jour, et ceux dont l'arrêt a déjà été accepté pour elle (elle attend la fin des agents d'elle-même) ;
     * `seul` : Axolithe le demande de lui-même, sans geste. Déjà posée, un second clic ne la repose pas ; Axolithe, lui, attend sa réponse.
     */
    async laisserPartir({ redemarrer = false, acceptes = null, seul = false } = {}) {
      while (demandee) {
        if (!seul) return false;
        await demandee;
      }
      if (!joint()) return true;
      let finir;
      demandee = new Promise(suite => (finir = suite));
      try {
        const [tournent, travaillent] = await Promise.all([tous(), acceptes ? [] : aTemps(agents()).catch(() => [])]);
        if (!travaillent.length && tournent.every(vue => acceptes?.has(cleDe(vue)))) return true;
        const oui = await demander(...questionDuDepart(tournent, { redemarrer, seul, agents: travaillent }));
        if (oui) for (const vue of tournent) acceptes?.add(cleDe(vue));
        return oui;
      } finally {
        demandee = null;
        finir();
      }
    },
  };
}
