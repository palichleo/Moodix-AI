/**
 * La recherche dans ce qui a été dit, à côté de celle des noms : elle part un instant après la dernière lettre et ne
 * retient jamais la frappe ; une réponse en retard n'en remplace pas une plus récente.
 */
const nu = texte =>
  String(texte ?? '')
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase();
/** En attendant le serveur, un passage d'avant reste tant qu'il porte encore ce qui est tapé. */
const porte = ({ extrait }, mots) => {
  const tout = nu((extrait ?? []).map(([texte]) => texte).join(''));
  return nu(mots)
    .split(/\s+/)
    .every(mot => tout.includes(mot));
};
/**
 * Une lettre seule d'un alphabet est partout : le serveur n'est pas dérangé pour elle. En chinois, en japonais ou en
 * coréen, un seul signe dit déjà un mot : il se cherche.
 */
const UN_MOT = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;
const tropCourt = mots => [...mots].length < 2 && !UN_MOT.test(mots);

/**
 * `chercher(mots)` : `[{conversation, extrait: [[texte, trouvé]]}]`, la meilleure d'abord. `arrivee()` : une réponse est
 * là, à montrer. `attente` : le temps sans frappe avant de demander.
 */
export function rechercheDite({ chercher, arrivee, attente = 150, plusTard = setTimeout, annuler = clearTimeout }) {
  let mots = '',
    pour = '',
    trouvees = [],
    demande = 0,
    minuterie;
  return {
    taper(texte) {
      const voulus = texte.trim();
      if (voulus === mots) return;
      mots = voulus;
      const mienne = ++demande;
      annuler(minuterie);
      if (tropCourt(mots)) {
        [pour, trouvees] = [mots, []];
        return;
      }
      minuterie = plusTard(async () => {
        const lues = await chercher(voulus).catch(() => []);
        if (mienne !== demande) return;
        [pour, trouvees] = [voulus, lues];
        arrivee();
      }, attente);
    },
    /** Ce qui se montre maintenant, et `attend` : le serveur n'a pas encore répondu pour ce qui est tapé. */
    resultats() {
      const attend = pour !== mots;
      return { trouvees: attend ? trouvees.filter(une => porte(une, mots)) : trouvees, attend };
    },
  };
}
