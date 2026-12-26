/**
 * Les prises que la bobine ouverte montre et qui sont d'un autre projet que celui où l'on est : une bobine n'est à aucun. Lues par
 * leur conversation (`POST /api/montages/prises`), et seulement celles-là.
 */
import { sourcesOf } from '../montage-model.mjs';

const cleDe = source => source.conversationId + '/' + source.runId;

/** `project()` : le projet où l'on est ; `projectName(id)` ; `runOf(source)` : une prise de ce projet. */
export function setupAilleurs({ api, project, projectName, runOf }) {
  // Par conversation et création : `{ record }`, avec son projet (`projectId`).
  const connues = new Map();
  let demande = 0;
  const sources = montage => sourcesOf(montage).filter(source => source.runId),
    /** Ces prises lues par leur conversation, chacune à sa clé ; une qui n'est plus là manque. */
    demander = async voulues => {
      const { runs = [] } = await (await api('montages/prises', { sources: [...voulues.values()] })).json();
      return new Map(runs.map(record => [record.conversationId + '/' + record.id, record]));
    };
  return {
    /** La prise que nomme `source`, d'où qu'elle soit, telle qu'on l'a lue en dernier. */
    prise: source => connues.get(cleDe(source)) ?? null,
    /** La même par sa création seule, comme le panneau la nomme. */
    parId: id => [...connues.values()].find(record => record.id === id) ?? null,
    toutes: () => [...connues.values()],
    /** Une prise montrée hors de la bobine (les Prises filtrées sur d'autres projets), qu'on vient d'y poser. */
    connaitre(record) {
      if (record?.projectId && record.projectId !== project()) connues.set(record.conversationId + '/' + record.id, record);
    },
    /** Le nom du projet d'une prise quand ce n'est pas celui où l'on est, '' sinon. */
    projetDe: record => (record?.projectId && record.projectId !== project() ? projectName(record.projectId) : ''),
    /** Une prise d'un autre projet ; faux pour une prise d'ici, et pour une qu'on ne connaît pas. */
    dAilleurs(source) {
      const projet = connues.get(cleDe(source))?.projectId;
      return Boolean(projet) && projet !== project();
    },
    /** Celles d'ici que `montage` montre : la bobine reste comme elle est quand on change de projet. */
    retenir(montage) {
      for (const source of sources(montage)) {
        const record = runOf(source);
        if (record) connues.set(cleDe(source), { ...record, projectId: project() });
      }
    },
    /** Celles que ce projet n'a pas, lues ou relues. Rend vrai quand la bobine a autre chose à montrer. */
    async lire(montage) {
      const manquent = new Map(sources(montage).filter(source => !runOf(source)).map(source => [cleDe(source), source]));
      if (!manquent.size) return false;
      const mienne = ++demande,
        lues = await demander(manquent);
      if (mienne !== demande) return false;
      let change = false;
      for (const cle of manquent.keys()) {
        const neuve = lues.get(cle) ?? null;
        if (JSON.stringify(neuve) === JSON.stringify(connues.get(cle) ?? null)) continue;
        change = true;
        if (neuve) connues.set(cle, neuve);
        else connues.delete(cle);
      }
      return change;
    },
    /** Celles que les autres bobines montrent dans leur menu, lues une fois. Rend vrai quand il y en a de neuves. */
    async completer(images) {
      const manquent = new Map(images.filter(source => source?.runId && !runOf(source) && !connues.has(cleDe(source))).map(source => [cleDe(source), source]));
      if (!manquent.size) return false;
      const lues = await demander(manquent);
      for (const [cle, record] of lues) if (!connues.has(cle)) connues.set(cle, record);
      return lues.size > 0;
    },
  };
}
