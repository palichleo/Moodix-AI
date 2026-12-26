/**
 * Les mots de la mémoire, les mêmes dans la réflexion et dans les Paramètres : où sert un souvenir, de quand il est.
 */
export const OU_DIT = { conversation: 'Cette conversation', projet: 'Ce projet', partout: 'Partout' };

/** Le nom d'un projet tel que la page le montre. */
export const nomDuProjet = (projets, id) =>
  id === 'inbox' ? 'Default project' : ((projets ?? []).find(projet => projet.id === id)?.name ?? 'Default project');

/**
 * Où sert `souvenir`, vu d'une conversation du projet `ici` : un souvenir rangé dans un autre projet le nomme, « Ce
 * projet » y serait faux.
 */
export function lieuDit(souvenir, { ici = '', projets = [] } = {}) {
  if (souvenir?.ou === 'projet' && ici && souvenir.projet && souvenir.projet !== ici) return nomDuProjet(projets, souvenir.projet);
  return OU_DIT[souvenir?.ou] ?? '';
}

/** Le souvenir d'une étape `retient` est-il oublié ? Le souvenir le dit ; sinon ce qui a été fait. */
export const oubliee = etape => (typeof etape?.souvenir?.oublie === 'boolean' ? etape.souvenir.oublie : etape?.fait === 'oublie');
/** Un plus récent a pris sa place : le serveur le dit, et plus aucun geste ne lui ferait rien. */
export const remplacee = etape => etape?.souvenir?.remplace === true;
/** Il ne sert plus : oublié, ou remplacé. */
export const perdue = etape => oubliee(etape) || remplacee(etape);

export const compte = nombre => `${nombre} ${nombre > 1 ? 'souvenirs' : 'souvenir'}`;

/** « Partout, ce projet » : les endroits d'où viennent les souvenirs rappelés. */
export function lieuxDits(souvenirs) {
  return ['partout', 'projet', 'conversation']
    .filter(ou => souvenirs.some(un => un.ou === ou))
    .map((ou, rang) => (rang ? OU_DIT[ou].toLowerCase() : OU_DIT[ou]))
    .join(', ');
}

const lue = iso => {
  const date = new Date(iso);
  return iso && !Number.isNaN(date.getTime()) ? date : null;
};
/** « 12 octobre », avec l'année quand ce n'est pas celle d'aujourd'hui ; '' sans date. */
export function jourDit(iso, maintenant = new Date()) {
  const date = lue(iso);
  if (!date) return '';
  return date.toLocaleDateString('fr-FR', {
    day: 'numeric',
    month: 'long',
    ...(date.getFullYear() === maintenant.getFullYear() ? {} : { year: 'numeric' }),
  });
}
/** De quand est un souvenir : « à l’instant », « il y a 5 min », « hier », puis sa date. */
export function quandDit(iso, maintenant = new Date()) {
  const date = lue(iso);
  if (!date) return '';
  const minutes = Math.floor((maintenant - date) / 60000),
    minuit = une => new Date(une.getFullYear(), une.getMonth(), une.getDate()).getTime(),
    jours = Math.round((minuit(maintenant) - minuit(date)) / 86400000);
  if (minutes < 1) return 'à l’instant';
  if (minutes < 60) return `il y a ${minutes} min`;
  if (jours <= 0) return `il y a ${Math.floor(minutes / 60)} h`;
  return jours === 1 ? 'hier' : jourDit(iso, maintenant);
}
