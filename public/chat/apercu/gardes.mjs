/**
 * Les maquettes qui ne se rouvrent pas toutes seules : celles que la page a arrêtées, et celle dont l'ouverture n'a pas abouti
 * (sous Mac et Linux, une boucle sans fin gèle toute la page : au rechargement, elle est encore notée ici).
 * Une maquette se nomme `<conversation>/<numéro>`.
 */
const CLE = 'axolithe.apercus.arretees',
  MAX = 50;

function lues() {
  try {
    const noms = JSON.parse(localStorage.getItem(CLE) ?? '[]');
    return Array.isArray(noms) ? noms.filter(nom => typeof nom === 'string') : [];
  } catch {
    return [];
  }
}
function garder(noms) {
  try {
    localStorage.setItem(CLE, JSON.stringify(noms.slice(-MAX)));
  } catch {
    // Sans place pour le noter, elle se rouvrira : rien d'autre n'en dépend.
  }
}

export const estArretee = nom => lues().includes(nom);
export const noterArretee = nom => garder([...lues().filter(autre => autre !== nom), nom]);
export const oublierArretee = nom => {
  if (estArretee(nom)) garder(lues().filter(autre => autre !== nom));
};
