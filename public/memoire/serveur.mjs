/**
 * Ce que la page demande au serveur de la mémoire. Les gestes partent dans l'ordre où vous les faites : deux flèches
 * pressées vite ne laissent pas l'avant-dernier choix au serveur.
 */
export function memoireDuServeur(api) {
  let file = Promise.resolve();
  const aLaSuite = faire => {
    const suite = file.then(faire);
    file = suite.catch(() => {});
    return suite;
  };
  const lu = async (route, corps) => (await api(route, corps)).json();
  const geste = (nom, corps) => aLaSuite(async () => (await lu(`memoire/${nom}`, corps)).souvenir);
  return {
    lire: () => lu('memoire'),
    corriger: (id, texte) => geste('corriger', { id, texte }),
    deplacer: (id, ou, projet) => geste('deplacer', { id, ou, ...(projet ? { projet } : {}) }),
    oublier: id => geste('oublier', { id }),
    remettre: id => geste('remettre', { id }),
    toutOublier: () => aLaSuite(() => lu('memoire/tout-oublier', { confirm: true })),
    /** Les conversations où ces mots ont été dits, la meilleure d'abord : `[{conversation, extrait: [[texte, trouvé]]}]`. */
    chercher: async mots => (await lu('history/search?q=' + encodeURIComponent(mots))).trouvees ?? [],
  };
}
