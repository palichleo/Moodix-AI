/**
 * Ce qu'une conversation rouverte garde d'une création : son appel, et le résultat que le modèle lit. Rien ici ne touche
 * la page : creations.mjs la dessine.
 */
import { creationFailed, mediaOfCall } from '../../transcript.mjs';
import { argumentsDe } from './serie.mjs';

const lire = texte => {
  try {
    return JSON.parse(texte) ?? {};
  } catch {
    return {};
  }
};
/** Une série que personne n'a fait échouer : arrêtée par vous, coupée entre deux prises, ou en cours (`axolithe-agent`, serie.rs). */
const ARRET = /arrêtée par l’utilisateur|interrompue avant sa fin|^Série en cours/,
  /** … ou dont la suivante attend encore : c'est ce que le serveur écrit après chacune. */
  EN_ROUTE = /interrompue avant sa fin|^Série en cours/;
/** Combien de prises un appel demande. */
const demandees = appel => {
  const { series } = argumentsDe(appel);
  return Array.isArray(series) ? series.length + 1 : 1;
};

/**
 * `appel` et le message `resultat` qui y répond. Rend `{ etat, forme, prises, personnage, nombre, enRoute, erreur, refaire,
 * part }` :
 * - `etat` : `faite`, `partie` (une série arrêtée en route), `ratee`, `refusee`, `arretee`, `sans-reponse`, `attend`
 *   (dans la file), ou '' quand il n'y a rien à montrer d'elle ;
 * - `prises` : leurs identifiants, dans l'ordre ; `personnage` : celui de l'image faite d'abord pour lui ;
 * - `nombre` : celles d'une série, d'après son résultat (on a pu le choisir sur sa demande), sinon son appel ; `enRoute` :
 *   partielle, elle se fait peut-être encore.
 */
export function creationGardee(appel, resultat) {
  const sien = resultat?.role === 'tool' && resultat.tool_call_id === appel.id ? resultat : null,
    dit = lire(sien?.content),
    { width: largeur, height: hauteur } = dit.parameters ?? {},
    garde = {
      etat: '',
      forme: { media: dit.media_type && dit.media_type !== 'image' ? dit.media_type : (mediaOfCall(appel) ?? 'image'), largeur, hauteur },
      prises: [],
      personnage: typeof dit.character_image?.output === 'string' ? dit.character_image.output : '',
      nombre: Math.max(dit.asked ?? 1, sien?.reprise?.total ?? 1, demandees(appel)),
      enRoute: false,
      erreur: '',
      refaire: sien?.refaire ?? null,
      part: sien?.part ?? 0,
    };
  if (typeof dit.run_id === 'string') return { ...garde, etat: 'faite', prises: [dit.run_id] };
  if (Array.isArray(dit.images)) garde.prises = dit.images.map(image => image?.run_id).filter(id => typeof id === 'string');
  if (garde.prises.length) {
    if (dit.status !== 'partial') return { ...garde, etat: 'faite' };
    const ratee = dit.images.find(image => image?.status === 'error' && !image.run_id)?.message;
    return { ...garde, etat: 'partie', enRoute: !ratee && EN_ROUTE.test(dit.message), erreur: String(ratee || (ARRET.test(dit.message) ? '' : (dit.message ?? ''))) };
  }
  const erreur = sien ? creationFailed(appel, sien) : null;
  if (erreur !== null) return { ...garde, etat: 'ratee', erreur };
  switch (dit.status) {
    case 'queued':
      return { ...garde, etat: 'attend' };
    // Refusée en écrivant autre chose : rien n'en reste, comme quand cela s'est passé.
    case 'denied':
      return { ...garde, etat: dit.cancelled === 'card' ? 'refusee' : '' };
    case 'cancelled':
      return { ...garde, etat: dit.unanswered ? 'sans-reponse' : garde.personnage ? '' : 'arretee' };
    default:
      return sien ? garde : { ...garde, etat: 'sans-reponse' };
  }
}
