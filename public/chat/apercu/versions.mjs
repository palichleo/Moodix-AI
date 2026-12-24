/**
 * Les versions des maquettes de chaque conversation, telles que le serveur les donne (`GET /api/apercus/{conversation}`), et ce
 * que les étapes de la conversation savent de chacune : l'écran où elle s'est ouverte, son état, l'appel où est son relevé.
 */
import { regarder } from './dessin.mjs';
import { releveDit } from './releve.mjs';

export const memeEcran = (a, b) => a?.largeur === b?.largeur && a?.hauteur === b?.hauteur;
/** Son image à cette taille d'écran ; `sinon` : une autre fait l'affaire. */
export const imageDe = (version, { largeur, hauteur } = {}, sinon = false) =>
  version?.images?.[`${largeur}x${hauteur}`] ?? (sinon ? Object.values(version?.images ?? {})[0] : '') ?? '';

/** Deux chemins du même fichier. (Sous Windows, la casse ne compte pas.) */
const memeChemin = (a, b) => a === b || (/^(?:[a-z]:|\\\\)/i.test(a) && a.toLowerCase() === String(b).toLowerCase());
/** Les versions du fichier de `numero`, la plus récente d'abord, comme les prises. */
export function duMemeFichier(versions, numero) {
  const elle = versions.find(version => version.numero === numero);
  return elle ? versions.filter(({ chemin }) => memeChemin(chemin, elle.chemin)).reverse() : [];
}

export function versionsDesMaquettes({ api, voir = regarder }) {
  /** conversation → `{ versions, notes, lecture }` ; `notes` : numéro → `{ ecran, etat, erreur, appel, resultat, defauts }`. */
  const connues = new Map(),
    ecoutes = new Set(),
    /** Celles dont l'image se fait. */
    seDessinent = new Set();
  function de(conversation) {
    if (!connues.has(conversation)) connues.set(conversation, { versions: [], notes: new Map(), lecture: null });
    return connues.get(conversation);
  }
  const adresse = (conversation, suite = '') => `apercus/${encodeURIComponent(conversation)}${suite}`;
  function poser(conversation, versions) {
    const siennes = de(conversation),
      change = JSON.stringify(siennes.versions) !== JSON.stringify(versions);
    siennes.versions = versions;
    if (change) for (const ecoute of ecoutes) ecoute(conversation);
    return versions;
  }
  /** Relues ; une lecture déjà partie sert à tous ceux qui la demandent. */
  function lire(conversation) {
    const siennes = de(conversation);
    siennes.lecture ??= Promise.resolve()
      .then(() => api(adresse(conversation)))
      .then(reponse => reponse.json())
      .then(({ versions }) => poser(conversation, Array.isArray(versions) ? versions : []))
      .finally(() => (siennes.lecture = null));
    return siennes.lecture;
  }
  /** Le serveur dit qu'elles ont changé ; une lecture en route a pu partir avant. Sans conversation : toutes celles qu'on connaît. */
  async function changees(conversation) {
    if (conversation === undefined) return void [...connues.keys()].forEach(id => void changees(id));
    const siennes = connues.get(conversation);
    if (!siennes) return;
    await siennes.lecture?.catch(() => {});
    await lire(conversation).catch(() => {});
  }
  const une = (conversation, numero) => de(conversation).versions.find(version => version.numero === numero) ?? null;

  return {
    lire,
    changees,
    /** Celle-ci, si la page la connaît déjà. */
    une,
    /** Celle-ci, avec son image à cet écran quand elle doit en avoir une ; la lecture en route a pu partir avant elle. */
    async avec(conversation, numero, ecran = null) {
      const la = () => {
        const version = une(conversation, numero);
        return version && (!ecran || imageDe(version, ecran)) ? version : null;
      };
      for (let essai = 0; essai < 2 && !la(); essai++) await lire(conversation);
      return une(conversation, numero);
    },
    /** Fait son image à cet écran, quand elle n'en a pas : la page n'avait pas pu la voir, ou l'agent ne l'a pas montrée. */
    async illustrer(conversation, numero, ecran) {
      const cle = `${conversation}/${numero}`,
        version = une(conversation, numero) ?? (await this.avec(conversation, numero));
      if (!version || imageDe(version, ecran) || document.hidden || seDessinent.has(cle)) return;
      seDessinent.add(cle);
      try {
        const { image } = await voir({ nom: cle, adresse: version.adresse, ...ecran, demande: cle });
        if (image) await api(adresse(conversation, `/${numero}/image`), { largeur: ecran.largeur, hauteur: ecran.hauteur, image });
      } finally {
        seDessinent.delete(cle);
      }
    },
    toutes: conversation => de(conversation).versions,
    noter: (conversation, numero, note) => void de(conversation).notes.set(numero, { ...de(conversation).notes.get(numero), ...note }),
    note: (conversation, numero) => de(conversation).notes.get(numero) ?? null,
    /** `ecoute(conversation)` : ses versions ont changé. */
    ecouter: ecoute => (ecoutes.add(ecoute), () => ecoutes.delete(ecoute)),
    /** Le fichier redevient cette version. Rend celle qui garde ce qu'il contenait, s'il le fallait. */
    async revenir(conversation, numero) {
      const { gardee, versions } = await (await api(adresse(conversation, `/${numero}/revenir`), {})).json();
      poser(conversation, versions);
      return gardee ? une(conversation, gardee) : null;
    },
    code: async (conversation, numero) => (await (await api(adresse(conversation, `/${numero}/code`))).json()).code,
    ouvrirLeDossier: (conversation, numero) => api(adresse(conversation, `/${numero}/dossier`), {}),
    /** Son relevé en français, en lignes de journal (releve.mjs) ; rien quand la conversation n'en garde pas. */
    async releve(conversation, numero) {
      const note = de(conversation).notes.get(numero);
      if (!note) return [];
      if (typeof note.resultat !== 'string' && note.appel)
        note.resultat = (await (await api(`history/${encodeURIComponent(conversation)}/appels/${encodeURIComponent(note.appel)}`)).json()).resultat;
      return typeof note.resultat === 'string' ? releveDit(note.resultat) : [];
    },
  };
}
