/**
 * Les parties de la page (app.js), posées comme la page les pose, avec ce que l'essai leur donne.
 *
 *   const axolithe = assembler({ $, state, api, notice }, registre, brouillons);   // ce qui est donné l'emporte sur ce que rend une partie
 *   poserLeMonde({ fetch, setTimeout }, t);                                      // les noms du navigateur, remis à la fin de `t`
 */
export function assembler(axolithe, ...parties) {
  for (const partie of parties)
    for (const [nom, valeur] of Object.entries(partie(axolithe))) if (!(nom in axolithe)) axolithe[nom] = valeur;
  return axolithe;
}

// Ce que valaient les noms remplacés, avant le premier essai qui les a pris.
const avant = new Map();
/** Les noms du navigateur que la page lit (`document`, `fetch`, `setTimeout`…) deviennent ceux de `noms`, jusqu'à la fin de l'essai `t`. */
export function poserLeMonde(noms, t = null) {
  for (const [nom, value] of Object.entries(noms)) {
    if (!avant.has(nom)) avant.set(nom, Object.getOwnPropertyDescriptor(globalThis, nom));
    Object.defineProperty(globalThis, nom, { value, configurable: true, writable: true, enumerable: true });
  }
  t?.after(() => {
    for (const [nom, descripteur] of avant)
      if (descripteur) Object.defineProperty(globalThis, nom, descripteur);
      else delete globalThis[nom];
    avant.clear();
  });
}
