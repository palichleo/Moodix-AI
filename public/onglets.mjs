/**
 * (21/12, les onglets en haut) Les onglets de la barre de la fenêtre : la liste des conversations ouvertes, leur ordre
 * et l'onglet ouvert. Rien que des données : ni page, ni serveur. Rien n'y suppose qu'une seule conversation travaille
 * à la fois : un onglet ne dit que quelle conversation il montre.
 *
 * Un onglet : `cle` (la sienne, jamais réutilisée), `id` (la conversation, ou null tant qu'elle n'est pas créée : au
 * premier message ou à la première prise), `projet` (son projet), `vue` (ce qu'il montre de l'intérieur : null
 * aujourd'hui ; demain la conversation d'un sous-agent, avec retour et Échap — sous-agents-plan.md, § 8.3). Un onglet
 * est celui d'une conversation principale : jamais d'onglet pour une conversation qui a un parent. Les fonctions rendent un nouvel état, jamais ne
 * changent celui reçu.
 *
 * Les règles (maquette des onglets ; décisions du 21/12) :
 * - une conversation n'a jamais deux onglets ;
 * - × ferme l'onglet ; l'ouvert fermé, celui de gauche s'ouvre (celui de droite s'il était le premier) ; le dernier
 *   fermé, une nouvelle conversation dans son projet le remplace ;
 * - « + » ouvre une nouvelle conversation dans le projet de l'onglet ouvert, dans un nouvel onglet à la fin ; s'il y a
 *   déjà un onglet de nouvelle conversation dans ce projet, il va à lui ;
 * - une conversation ouverte d'ailleurs (le panneau) va à son onglet, ou en prend un nouveau, à la fin ; l'onglet ouvert
 *   d'une nouvelle conversation encore vide lui laisse sa place.
 */

export const CLE = 'moodix.onglets.ouverts';

let compte = 0;
/** Une clé neuve pour un onglet. */
const nouvelleCle = () => 'o' + Date.now().toString(36) + '-' + (++compte).toString(36);

/** Un état : au moins un onglet, et l'ouvert parmi eux. */
function sain(liste, ouvert, projet = 'inbox') {
  if (!liste.length) liste = [{ cle: nouvelleCle(), id: null, projet, vue: null }];
  if (!liste.some(onglet => onglet.cle === ouvert)) ouvert = liste[0].cle;
  return { liste, ouvert };
}

/** L'état de départ : un onglet de nouvelle conversation dans `projet`. */
export function depart(projet = 'inbox') {
  return sain([], null, projet);
}

/** L'onglet ouvert. */
export const ouvert = etat => etat.liste.find(onglet => onglet.cle === etat.ouvert);

/**
 * La page montre la conversation `id` (null : une nouvelle) dans `projet` : l'onglet qui la montre devient l'ouvert.
 * `cree` : elle vient d'être créée dans l'onglet ouvert (son premier message, sa première prise) ; `vide` : l'onglet
 * ouvert montrait une nouvelle conversation où rien n'était écrit.
 */
export function suivre(etat, { id = null, projet = 'inbox', cree = false, vide = false } = {}) {
  const ici = ouvert(etat),
    change = (cible, champs) => ({ liste: etat.liste.map(o => (o === cible ? { ...o, ...champs } : o)), ouvert: cible.cle });
  if (id) {
    const sien = etat.liste.find(onglet => onglet.id === id);
    if (sien) return change(sien, { projet });
    if (ici && ici.id === null && (cree || vide)) return change(ici, { id, projet });
    const neuf = { cle: nouvelleCle(), id, projet, vue: null };
    return { liste: [...etat.liste, neuf], ouvert: neuf.cle };
  }
  if (ici && ici.id === null) return change(ici, { projet });
  return nouvelle(etat, projet);
}

/** « + » : une nouvelle conversation dans `projet` ; l'onglet vide de ce projet s'il en a un, sinon un neuf, à la fin. */
export function nouvelle(etat, projet = ouvert(etat)?.projet ?? 'inbox') {
  const vide = etat.liste.find(onglet => onglet.id === null && onglet.projet === projet);
  if (vide) return { liste: etat.liste, ouvert: vide.cle };
  const neuf = { cle: nouvelleCle(), id: null, projet, vue: null };
  return { liste: [...etat.liste, neuf], ouvert: neuf.cle };
}

/** Va à l'onglet `cle`. */
export function aller(etat, cle) {
  return etat.liste.some(onglet => onglet.cle === cle) ? { liste: etat.liste, ouvert: cle } : etat;
}

/** Ferme l'onglet `cle` (rien n'est supprimé : la conversation reste dans le panneau). */
export function fermer(etat, cle) {
  const ou = etat.liste.findIndex(onglet => onglet.cle === cle);
  if (ou < 0) return etat;
  const parti = etat.liste[ou],
    liste = etat.liste.filter(onglet => onglet !== parti);
  if (etat.ouvert !== cle) return { liste, ouvert: etat.ouvert };
  if (!liste.length) return depart(parti.projet);
  return { liste, ouvert: liste[Math.max(0, ou - 1)].cle };
}

/** L'onglet suivant (`pas` 1) ou précédent (-1), en tournant. */
export function voisin(etat, pas = 1) {
  const ou = etat.liste.findIndex(onglet => onglet.cle === etat.ouvert),
    n = etat.liste.length;
  return { liste: etat.liste, ouvert: etat.liste[(((ou + pas) % n) + n) % n].cle };
}

/**
 * La conversation `id` supprimée : son onglet se ferme ; celui de la page (elle devient une nouvelle conversation, à
 * sa place : app.js, putInBin) devient celui d'une nouvelle conversation.
 */
export function retiree(etat, id) {
  const sien = etat.liste.find(onglet => onglet.id === id);
  if (!sien) return etat;
  if (sien.cle !== etat.ouvert) return fermer(etat, sien.cle);
  return { liste: etat.liste.map(o => (o === sien ? { ...o, id: null } : o)), ouvert: etat.ouvert };
}

/** La conversation `id` déplacée dans `projet` : son onglet reste, il dit le nouveau projet. */
export function deplacee(etat, id, projet) {
  return { liste: etat.liste.map(o => (o.id === id ? { ...o, projet } : o)), ouvert: etat.ouvert };
}

/** Le projet `projet` supprimé : ses conversations vont dans le projet par défaut. */
export function projetRetire(etat, projet) {
  return { liste: etat.liste.map(o => (o.projet === projet ? { ...o, projet: 'inbox' } : o)), ouvert: etat.ouvert };
}

/**
 * Ce qui sort à droite d'un onglet (maquette des onglets ; décision 3 du 21/12), de ce que la page sait de sa
 * conversation : `travaille` (Moodix AI y travaille : un tour, une création), `attend` (il attend une réponse : une
 * question, une proposition, un accord), `nonVu` (fini pendant que l'onglet n'était pas ouvert), `rate` (une prise
 * ratée), `vignette` (l'adresse de la dernière prise). Le rond qui tourne cache la vignette ; quand il attend, rien ne
 * tourne : le petit carré ivoire, comme pour ce qui est fini et pas encore vu ; ambre pour une prise ratée seulement.
 */
export function sortie({ travaille = false, attend = false, nonVu = false, rate = false, vignette = '' } = {}) {
  const rond = travaille && !attend;
  return {
    rond,
    vignette: rond ? '' : vignette || '',
    carre: rate ? 'ambre' : attend || nonVu ? 'ivoire' : '',
  };
}

/**
 * L'activité d'une conversation après `champs` (travaille, attend, rate) : finie, ou ratée, pendant que son onglet n'est
 * pas ouvert (`ouverte` faux), elle n'est pas encore vue.
 */
export function apres(avant = {}, champs = {}, ouverte = false) {
  const suite = { ...avant, ...champs };
  if ((avant.travaille || avant.attend) && !suite.travaille && !suite.attend && !ouverte) suite.nonVu = true;
  return suite;
}

/** Ce que dit un tour de Moodix AI de son état (tours.mjs) : il travaille, il attend l'utilisateur, ou il a fini. */
export function selonLeTour(etat) {
  if (['fini', 'interrompu', 'echec'].includes(etat)) return { travaille: false, attend: false };
  if (etat === 'attente') return { travaille: false, attend: true };
  return { travaille: true, attend: false };
}

/**
 * Ce que disent tous les tours d'une conversation et de sa descendance (`etats` : l'état de chacun) : elle travaille si
 * l'un d'eux travaille, elle attend si l'un d'eux attend l'utilisateur. Plusieurs peuvent tourner à la fois (des
 * sous-agents, demain) : l'onglet les compte tous.
 */
export function selonLesTours(etats = []) {
  const vus = [...etats].map(selonLeTour);
  return { travaille: vus.some(vu => vu.travaille), attend: vus.some(vu => vu.attend) };
}

/** L'onglet d'un tour : celui de sa conversation, ou de sa conversation principale quand le fil dit son `parent`. */
export const ongletDuTour = evenement => evenement?.racine || evenement?.parent || evenement?.conversationId || null;

/** Les échecs déjà vus, gardés au redémarrage : par conversation, l'appel de la création ratée (`echec` de la liste). */
export const CLE_VUS = 'moodix.onglets.echecs-vus';
export function lireVus(stockage = globalThis.localStorage) {
  try {
    const garde = JSON.parse(stockage?.getItem?.(CLE_VUS) ?? 'null');
    return new Map(Object.entries(garde && typeof garde === 'object' ? garde : {}).filter(([, appel]) => typeof appel === 'string'));
  } catch {
    return new Map();
  }
}
export function garderVus(vus, stockage = globalThis.localStorage) {
  try {
    stockage?.setItem?.(CLE_VUS, JSON.stringify(Object.fromEntries(vus)));
  } catch {
    // (Sans stockage : gardés pour cette page seulement.)
  }
}

/** Ce qui est gardé au redémarrage. */
export function garder(etat, stockage = globalThis.localStorage) {
  try {
    stockage?.setItem?.(CLE, JSON.stringify({ liste: etat.liste.map(({ cle, id, projet, vue = null }) => ({ cle, id, projet, vue })), ouvert: etat.ouvert }));
  } catch {
    // (Sans stockage : gardés pour cette page seulement.)
  }
}

/** Ce qui a été gardé, remis en état ; rien de lisible : null. */
export function relire(stockage = globalThis.localStorage) {
  try {
    const garde = JSON.parse(stockage?.getItem?.(CLE) ?? 'null');
    if (!garde || !Array.isArray(garde.liste)) return null;
    const vus = new Set(),
      liste = [];
    for (const o of garde.liste) {
      if (!o || typeof o !== 'object' || typeof o.cle !== 'string' || vus.has(o.cle)) continue;
      const id = typeof o.id === 'string' && o.id ? o.id : null;
      if (id && liste.some(onglet => onglet.id === id)) continue;
      vus.add(o.cle);
      liste.push({ cle: o.cle, id, projet: typeof o.projet === 'string' && o.projet ? o.projet : 'inbox', vue: o.vue ?? null });
    }
    return liste.length ? sain(liste, garde.ouvert) : null;
  } catch {
    return null;
  }
}
