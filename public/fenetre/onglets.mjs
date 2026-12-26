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
 * - un onglet se tire à une autre place de la rangée ;
 * - une conversation ouverte d'ailleurs (le panneau) va à son onglet, ou en prend un nouveau, à la fin ; l'onglet ouvert
 *   d'une nouvelle conversation encore vide lui laisse sa place.
 */

export const CLE = 'axolithe.onglets.ouverts';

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

/** L'onglet `cle` tiré à la place `vers` de la rangée. */
export function ranger(etat, cle, vers) {
  const tire = etat.liste.find(onglet => onglet.cle === cle);
  if (!tire) return etat;
  const liste = etat.liste.filter(onglet => onglet !== tire);
  liste.splice(Math.max(0, Math.min(liste.length, vers)), 0, tire);
  return { liste, ouvert: etat.ouvert };
}

/**
 * La conversation `id` supprimée : son onglet se ferme ; celui de la page (elle devient une nouvelle conversation, à
 * sa place : conversations/corbeille.mjs, putInBin) devient celui d'une nouvelle conversation.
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
 * Le signe d'une conversation (composants/signe.mjs), de ce que la page sait d'elle : `travaille` (un tour, une
 * création), `attend` (une question, une proposition, un accord), `nonVu` (fini pendant que son onglet n'était pas
 * ouvert ; 'arrete' : arrêté), `rate` (raté, pas encore vu). '' : rien à dire, sa dernière prise prend la place.
 */
export function signeDe({ travaille = false, attend = false, nonVu = false, rate = false } = {}) {
  if (attend) return 'a-vous';
  if (travaille) return 'en-cours';
  if (rate) return 'rate';
  return nonVu === 'arrete' ? 'arrete' : nonVu ? 'non-vu' : '';
}

/**
 * L'activité d'une conversation après `champs` (travaille, attend, rate, et `fin` : comment elle s'est arrêtée) : finie
 * pendant que son onglet n'est pas ouvert (`ouverte` faux), elle n'est pas encore vue.
 */
export function apres(avant = {}, { fin = '', ...champs } = {}, ouverte = false) {
  const suite = { ...avant, ...champs };
  if ((avant.travaille || avant.attend) && !suite.travaille && !suite.attend && !ouverte) {
    suite.nonVu = fin === 'interrompu' ? 'arrete' : true;
    if (fin === 'echec') suite.rate = true;
  }
  return suite;
}

const FINIS = ['fini', 'interrompu', 'echec'];
/**
 * Ce que disent tous les tours d'une conversation et de sa descendance (`etats` : l'état de chacun, le dernier changé à
 * la fin) : elle travaille si l'un d'eux travaille, elle attend si l'un d'eux attend l'utilisateur ; `fin` : comment le
 * dernier s'est arrêté, une fois tous arrêtés. `file` (une création acceptée qui attend derrière une autre) travaille :
 * rien n'est attendu de vous.
 */
export function selonLesTours(etats = []) {
  const tous = [...etats],
    vivants = tous.filter(etat => !FINIS.includes(etat));
  return {
    travaille: vivants.some(etat => etat !== 'attente'),
    attend: vivants.includes('attente'),
    ...(tous.length && !vivants.length ? { fin: tous.at(-1) } : {}),
  };
}

/** L'onglet d'un tour : celui de sa conversation, ou de sa conversation principale quand le fil dit son `parent`, ou qu'il est en fond. */
export const ongletDuTour = evenement => evenement?.racine || evenement?.parent || evenement?.tour?.fond?.principale || evenement?.conversationId || null;

/** Les échecs déjà vus, gardés au redémarrage : par conversation, l'appel de la création ratée (`echec` de la liste). */
export const CLE_VUS = 'axolithe.onglets.echecs-vus';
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
