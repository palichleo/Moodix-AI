/**
 * (23/12) Le contrôle d'interface en parts (scripts/check-ui.mjs) : l'une après l'autre, ses cinq cents étapes prenaient six à huit
 * minutes à chaque enregistrement. Elles passent en PARTS parts en même temps, chacune avec son navigateur, son serveur, son port
 * et ses données neuves.
 *
 * Le contrôle qu'on lance compile le serveur, fait la première part et lance les autres (`lancer`). Une part finie lui remet son
 * bilan sans rien dire (`remettre`) ; il l'ajoute au sien (`reunir`) et dit le tout, comme s'il avait tout fait. Une part qui
 * s'arrête en route n'a pas de bilan : le contrôle échoue.
 *
 * `node scripts/check-ui.mjs --part=2` : cette part seule, pour travailler ; elle ne note jamais que le contrôle a passé.
 *
 * Une étape nouvelle se met dans la part de ce qu'elle regarde, entre `if (part(n)) {` et son `}` (tests/check-ui-parts.mjs refuse
 * celle qui n'est dans aucune). Une part repart d'une page neuve : ce que ses étapes demandent, elle se le donne.
 */
import { spawn } from 'node:child_process';

export const PARTS = 4;
const demandee = process.argv.find(mot => mot.startsWith('--part='))?.slice('--part='.length);
/** La part que fait ce programme ; `SEULE` quand on la lui a demandée (à la main, ou par le contrôle qui l'a lancée). */
export const PART = Number(demandee ?? 1),
  SEULE = demandee !== undefined,
  LANCEE = SEULE && Boolean(process.send);
if (!Number.isInteger(PART) || PART < 1 || PART > PARTS) throw new Error(`Une part va de 1 à ${PARTS} : --part=${demandee}`);

export const part = numero => numero === PART;

/** Les autres parts. `ensemble` : tout de suite ; sinon l'une après l'autre, quand leurs bilans sont demandés (une mesure du temps). */
export function lancer(fichier, programme, { ensemble }) {
  const enfants = [];
  const une = numero => {
    const enfant = spawn(process.execPath, [fichier, ...process.argv.slice(2), `--part=${numero}`], {
        env: { ...process.env, AXOLITHE_CHECK_SERVEUR: programme },
        stdio: ['ignore', 'inherit', 'inherit', 'ipc'],
        serialization: 'advanced',
        windowsHide: true,
      }),
      partie = new Promise(fini => enfant.once('exit', fini).once('error', fini));
    let bilan = null;
    enfant.on('message', recu => (bilan = recu));
    // (Le fil se ferme une fois tout ce qu'il portait lu : après l'arrêt du programme ou avant.)
    const fil = new Promise(fini => enfant.once('disconnect', fini).once('error', fini));
    enfants.push({ enfant, partie });
    return Promise.all([partie, fil]).then(() => ({ numero, bilan }));
  };
  const numeros = Array.from({ length: PARTS }, (_, i) => i + 1).filter(numero => numero !== PART),
    parties = ensemble ? numeros.map(une) : null;
  return {
    async bilans() {
      const recus = [];
      for (const [i, numero] of numeros.entries()) recus.push(await (parties?.[i] ?? une(numero)));
      return recus;
    },
    /** Fermer le fil d'une part la fait finir comme une autre : son navigateur, son serveur et ses dossiers partent avec elle. */
    async arreter() {
      for (const { enfant } of enfants) if (enfant.connected) enfant.disconnect();
      await Promise.all(enfants.map(({ partie }) => partie));
    },
  };
}

/** Dans une part lancée : `finir` quand le contrôle n'est plus là pour recevoir son bilan, même parti avant qu'elle ait commencé. */
export function sansControle(finir) {
  if (!LANCEE) return;
  process.once('disconnect', finir);
  if (!process.connected) finir();
}

export const remettre = bilan => new Promise((fini, rate) => process.send(bilan, erreur => (erreur ? rate(erreur) : fini())));

/** Ajoute `autre` à `mien`, sur place : les nombres s'additionnent, les listes se suivent, un mot gardé reste le premier dit. */
export function ajouter(mien, autre) {
  if (typeof mien === 'number') return mien + autre;
  if (mien instanceof Set) for (const un of autre) mien.add(un);
  else if (mien instanceof Map) for (const [cle, valeur] of autre) mien.set(cle, mien.has(cle) ? ajouter(mien.get(cle), valeur) : valeur);
  else if (Array.isArray(mien)) {
    if (mien.length && mien.every(un => typeof un === 'number')) autre.forEach((valeur, i) => (mien[i] = (mien[i] ?? 0) + valeur));
    else mien.push(...autre);
  } else if (mien && typeof mien === 'object') for (const [cle, valeur] of Object.entries(autre)) mien[cle] = cle in mien ? ajouter(mien[cle], valeur) : valeur;
  return mien;
}

/** Les bilans des autres parts ajoutés à `mien` (results, problems…). Rend les parts qui se sont arrêtées en route. */
export async function reunir(mien, autres) {
  const absentes = [];
  for (const { numero, bilan } of await autres.bilans()) {
    if (!bilan) {
      absentes.push(numero);
      continue;
    }
    const faites = new Set(mien.results.map(([nom]) => nom));
    ajouter(mien, bilan);
    for (const [nom] of bilan.results) if (faites.has(nom)) mien.problems.push([nom, 'part', `cette étape est faite par la part ${numero} et par une autre`]);
  }
  return absentes;
}
