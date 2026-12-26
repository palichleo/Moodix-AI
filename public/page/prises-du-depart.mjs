/**
 * Toutes les prises ne se lisent qu'une fois au lancement : la lumière de la salle les demande (`library`), le Studio prend dans
 * la même réponse celles de son projet (`project-gallery` les relisait, 2 Mo de plus pour 2 000 prises).
 */

/**
 * Les prises d'un projet parmi celles de tous, comme `project-gallery` les rend (axolithe-server/routes/donnees.rs) : celles de ses
 * conversations et de celle qui est ouverte, `gone` à part. null : elles ne peuvent pas en être tirées à l'identique.
 */
export function prisesDuProjet(toutes, projet, conversation = '') {
  const runs = [],
    partialRuns = [];
  for (const { projectId, legacy, unsaved, ...prise } of toutes) {
    const siennes = projectId === projet && !legacy && !unsaved;
    if (!siennes && prise.conversationId !== conversation) continue;
    // (Ouverte ici, gardée dans un autre projet : le serveur sait si c'est encore le cas.)
    if (!siennes && !unsaved) return null;
    if (prise.outputs.length > 1) {
      // Les bobines où elle sert : par image dans `library`, pour la création entière ici, les dernières changées d'abord.
      const listes = prise.outputs.map(sortie => sortie.montages ?? []).filter(noms => noms.length),
        toutesSes = [...new Set(listes.flat())];
      if (listes.some(noms => noms.length !== toutesSes.length)) return null;
      if (toutesSes.length) prise.montages = toutesSes;
      prise.outputs = prise.outputs.map(({ montages: _montages, ...sortie }) => sortie);
    }
    (prise.outputs[0]?.gone === undefined ? runs : partialRuns).push(prise);
  }
  return { runs, ...(partialRuns.length ? { partialRuns } : {}) };
}

const reponse = valeur => ({ json: async () => valeur });

/** `lumiere` et `studio` : l'`api` de la page, pour ces deux-là. `oublier` : une prise a changé, ou le lancement est fini. */
export function prisesDuDepart(api) {
  let lues = null;
  const oublier = () => (lues = null);
  return {
    lumiere(route) {
      lues = api(route).then(lue => lue.json());
      return lues.then(reponse);
    },
    async studio(...demande) {
      const [, projet, conversation = ''] = lues && demande.length === 1 ? (/^project-gallery\/([^?]+)\?images=0(?:&conversation=(.*))?$/.exec(demande[0]) ?? []) : [];
      if (!projet) return api(...demande);
      // (Le numéro de la prochaine prise du projet ; la route veut une conversation, une qui n'existe pas quand aucune n'est ouverte.)
      const numero = `takes/preview?project=${projet}&conversation=${conversation || crypto.randomUUID()}`,
        [toutes, numeros] = await Promise.all([lues, api(numero).then(lue => lue.json())]).catch(() => []),
        siennes = lues && toutes ? prisesDuProjet(toutes.runs ?? [], decodeURIComponent(projet), conversation) : null;
      oublier();
      return siennes && Number.isInteger(numeros.first) ? reponse({ ...siennes, nextTake: numeros.first }) : api(...demande);
    },
    oublier,
  };
}
