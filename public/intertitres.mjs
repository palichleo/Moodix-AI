/**
 * (21/12, les onglets en haut, étape 3) Les intertitres du panneau des projets : sous un projet ouvert, ses
 * conversations rangées par leur dernière activité (décision 18) — AUJOURD’HUI, CETTE SEMAINE (depuis lundi), PLUS TÔT
 * EN DÉCEMBRE (le mois en cours), puis un par mois : NOVEMBRE, OCTOBRE… et l'année quand ce n'est pas celle-ci. Seuls
 * ceux qui ont des conversations sont montrés.
 */
export const MOIS = ['JANVIER', 'FÉVRIER', 'MARS', 'AVRIL', 'MAI', 'JUIN', 'JUILLET', 'AOÛT', 'SEPTEMBRE', 'OCTOBRE', 'NOVEMBRE', 'DÉCEMBRE'];

const jour = date => new Date(date.getFullYear(), date.getMonth(), date.getDate());

/** L'intertitre d'une conversation active pour la dernière fois à `quand` (ISO), vu à `maintenant`. */
export function intertitre(quand, maintenant = new Date()) {
  const date = new Date(quand);
  if (!quand || Number.isNaN(date.getTime())) return 'PLUS ANCIENNES';
  const aujourdhui = jour(maintenant),
    lundi = new Date(aujourdhui);
  lundi.setDate(aujourdhui.getDate() - ((aujourdhui.getDay() + 6) % 7));
  const ce = jour(date);
  if (ce >= aujourdhui) return 'AUJOURD’HUI';
  if (ce >= lundi) return 'CETTE SEMAINE';
  if (date.getFullYear() === maintenant.getFullYear() && date.getMonth() === maintenant.getMonth())
    return 'PLUS TÔT EN ' + MOIS[date.getMonth()];
  return MOIS[date.getMonth()] + (date.getFullYear() === maintenant.getFullYear() ? '' : ' ' + date.getFullYear());
}

/** Les conversations rangées sous leurs intertitres, les plus récentes d'abord : [{ titre, conversations }]. */
export function parIntertitres(conversations, quand = c => c.when, maintenant = new Date()) {
  const rangees = [...conversations].sort((a, b) => String(quand(b) || '').localeCompare(String(quand(a) || '')));
  const groupes = [];
  for (const conversation of rangees) {
    const titre = intertitre(quand(conversation), maintenant);
    if (groupes.at(-1)?.titre !== titre) groupes.push({ titre, conversations: [] });
    groupes.at(-1).conversations.push(conversation);
  }
  return groupes;
}
