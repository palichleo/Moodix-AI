/**
 * Comment une étape de l'agent a fini, en un mot (21/12) : la liste des étapes, la carte, la bulle d'un trait et le bloc
 * d'une commande le disent tous par ici. Le serveur garde le fait avec l'étape : `issue` (`refuse`, `echec`, `delai`,
 * `arrete`) et `code`, celui d'une commande en échec. Une étape qui a fait ce qu'elle devait, ou d'une conversation
 * d'avant, n'en a pas : elle garde son verbe.
 */
const MOTS = { refuse: 'Refusé', echec: 'Échec', delai: 'Échec', arrete: 'Arrêté' };

/** « Refusé », « Échec », « Arrêté », ou rien quand l'étape a fait ce qu'elle devait. */
export const motDeLIssue = etape => MOTS[etape?.issue] ?? '';

/** Ce qui l'explique, en peu de mots : « code 1 », « délai dépassé », ou rien. */
export const motifDeLIssue = etape =>
  etape?.issue === 'delai' ? 'délai dépassé' : etape?.issue === 'echec' && Number.isInteger(etape.code) ? `code ${etape.code}` : '';
