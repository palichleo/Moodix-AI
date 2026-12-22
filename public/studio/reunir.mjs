/**
 * Une bobine changée des deux côtés : dans cette page et au serveur, qui y pose les prises qu'il fait, et où le Chat et une
 * autre fenêtre écrivent aussi. Rien n'est lu ni gardé ici.
 */
import { isTodo, placed } from '../montage-model.mjs';

const PRES = 0.002;
const longueur = plan => plan.to - (plan.from ?? 0);
const fin = plan => plan.at + longueur(plan);
const millieme = secondes => Math.round(secondes * 1000) / 1000;

/** Ce qu'une valeur dit, quel que soit l'ordre de ses clés ; ce que le serveur ne garde pas (vide, faux) n'est rien. */
function dite(valeur) {
  if (Array.isArray(valeur)) return valeur.length ? valeur.map(une => dite(une) ?? null) : undefined;
  if (valeur && typeof valeur === 'object') {
    const cles = Object.keys(valeur).sort().flatMap(cle => (dite(valeur[cle]) === undefined ? [] : [[cle, dite(valeur[cle])]]));
    return cles.length ? Object.fromEntries(cles) : undefined;
  }
  return valeur === null || valeur === false || valeur === '' ? undefined : valeur;
}
const pareil = (un, autre) => JSON.stringify(dite(un)) === JSON.stringify(dite(autre));
/** Un plan ou un son sans son instant ; ce que le serveur écrit en plus compte pour ce qu'il vaut. */
const contenu = ({ at, id, frame = 'fit', volume = 1, from = 0, ...reste }) => ({ ...reste, frame, volume, from });
const intact = (un, autre) => pareil(contenu(un), contenu(autre));
/**
 * Ce qui est demandé d'un plan à créer : changé, la prise faite avant ne le montre plus. Sans ce que la page y range
 * d'elle-même : les images de la Distribution, le guide de sa caméra (la même règle au serveur, `film/plans.rs`).
 */
const demande = ({ todo = {}, photos, ...plan }) => {
  const { studio, subjects = [], cast: { given = [], hand, off } = {}, ...reste } = todo,
    { args, edits, styles } = studio?.extra ?? {};
  return { ...reste, prompt: (todo.prompt ?? '').trim(), sujets: subjects.filter(un => !given.some(donne => pareil(un, donne))), hand, off, args, edits, styles, photos, secondes: millieme(longueur(plan)) };
};

/** Chaque réglage tel que l'a mis celui des deux qui l'a changé ; tous les deux : comme ici. */
function reglages(base = {}, ici = {}, la = {}) {
  const rendus = {};
  for (const cle of new Set([...Object.keys(la), ...Object.keys(ici)])) {
    const valeur = pareil(ici[cle], base[cle]) ? la[cle] : cle === 'todo' && la.todo && ici.todo ? reglages(base.todo, ici.todo, la.todo) : ici[cle];
    if (valeur !== undefined) rendus[cle] = valeur;
  }
  return rendus;
}
/** Un plan changé des deux côtés. Fait d'un côté pendant que l'autre changeait ce qu'il demande : il est à refaire, sa prise en attendant. */
function plan(base, ici, la) {
  if (isTodo(ici) === isTodo(la)) return reglages(base, ici, la);
  const [fait, voulu] = isTodo(ici) ? [la, ici] : [ici, la];
  if (pareil(demande(voulu), demande(base))) return { ...fait, frame: voulu.frame ?? fait.frame, volume: voulu.volume ?? fait.volume };
  return { ...voulu, replaces: { source: fait.source, from: fait.from ?? 0, to: fait.to } };
}

/** Les plans (ou les sons) des deux côtés réunis ; `de` : pour chacun, la bobine dont il garde l'instant. */
function listes(base, ici, la, cle, mele) {
  const [avant, mienne, sienne] = [base, ici, la].map(bobine => new Map((bobine[cle] ?? []).map(un => [un.id, un]))),
    neufs = [...sienne.values()].filter(un => !avant.has(un.id) && !mienne.has(un.id)),
    de = new Map(),
    rendus = [];
  const garder = (un, a) => rendus.push(un) && de.set(un.id, a);
  for (const [id, mien] of mienne) {
    const depart = avant.get(id),
      sien = sienne.get(id);
    if (!sien) {
      // Ajouté ici, ou changé ici et retiré là. (La même prise posée des deux côtés : une fois.)
      const double = !depart && mien.source && neufs.some(un => pareil(un.source, mien.source));
      if (!double && (!depart || !intact(mien, depart))) garder(mien, ici);
      continue;
    }
    if (!depart) {
      garder(mien, ici);
      continue;
    }
    const deplace = !pareil(mien.at, depart.at),
      un = intact(sien, depart) ? mien : intact(mien, depart) ? sien : mele(depart, mien, sien),
      at = deplace ? mien.at : sien.at;
    garder(un.at === at ? un : { ...un, at }, deplace ? ici : la);
  }
  for (const un of neufs) garder(un, la);
  return { rendus, de };
}

/** Les plans dans l'ordre du film ; ceux qui touchaient celui d'avant le touchent encore, sa longueur changée de l'autre côté. */
function colles(plans, de) {
  return [...plans].sort((un, autre) => un.at - autre.at).reduce((poses, un) => {
    const avant = poses.at(-1),
      version = de.get(un.id).plans,
      rang = version.findIndex(autre => autre.id === un.id),
      voisin = version[rang - 1],
      colle = avant && voisin?.id === avant.id && Math.abs(version[rang].at - fin(voisin)) < PRES;
    return [...poses, colle ? { ...un, at: millieme(fin(avant)) } : un];
  }, []);
}

/**
 * La bobine telle qu'elle doit être quand la page montre `ici` et que le serveur a `la`, toutes deux venues de `base` : ce
 * qu'un seul des deux a changé, posé ou retiré vaut ; ce que les deux ont changé reste comme ici.
 */
export function reunir(base, ici, la) {
  if (!base || !la || base.id !== ici.id || la.id !== ici.id) return ici;
  [base, ici, la] = [base, ici, la].map(placed);
  const forme = ({ format, width, height }) => ({ format, width, height }),
    { rendus: plans, de } = listes(base, ici, la, 'plans', plan),
    { rendus: sounds } = listes(base, ici, la, 'sounds', reglages);
  return placed({
    ...la,
    name: ici.name === base.name ? la.name : ici.name,
    ...forme(pareil(forme(ici), forme(base)) ? la : ici),
    plans: colles(plans, de),
    sounds,
  });
}
/** Deux versions d'une bobine montrent la même chose : rien à garder de l'une dans l'autre. */
export const memeBobine = (une, autre) => {
  const vue = ({ name, format, width, height, plans = [], sounds = [] }) => [name, format, width, height, ...[plans, sounds].map(liste => liste.map(un => [un.id, un.at, contenu(un)]))];
  return pareil(vue(placed(une)), vue(placed(autre)));
};
