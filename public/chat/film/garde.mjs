/**
 * Ce que la conversation garde d'un film : sa bobine, jamais une copie. Le résultat de son appel, que
 * le modèle lit aussi.
 */
/**
 * `{ demande, bobine: { projet, id, nom }, erreur }` (`projet` : celui où il a été demandé) ; `bobine` à null : demandé, jamais posé. `null` : ce résultat n'est pas
 * celui d'un film. `erreur` : ce que le serveur dit d'un film arrêté en chemin, et de celui qu'il écrit encore.
 */
export function filmGarde(contenu) {
  let dit = null;
  try {
    dit = typeof contenu === 'string' ? JSON.parse(contenu) : contenu;
  } catch {
    return null;
  }
  const { status, request = '', bobine, erreur = '' } = dit ?? {};
  if (status === 'film_proposed' && request) return { demande: request, bobine: null, erreur: '' };
  if (status !== 'film_sent' || typeof bobine?.id !== 'string') return null;
  return { demande: request, bobine: { projet: bobine.project || 'inbox', id: bobine.id, nom: bobine.name ?? '' }, erreur };
}
/** Le même une fois ses plans posés par la page (ecriture.mjs), mot pour mot ce que le serveur écrit pour les siens. */
export const filmPose = (demande, { projet, id, nom }) => ({
  status: 'film_sent',
  request: demande,
  bobine: { project: projet, id, name: nom },
  message:
    `L’utilisateur a confié ce film à la Bobine, dans la bobine « ${nom} » : ses plans s’y posent en prises ` +
    'à créer, qu’il lit et crée là-bas. Rien n’a été généré dans cette conversation.',
});
