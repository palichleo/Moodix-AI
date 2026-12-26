/**
 * Où l'on en est dans une maquette, gardé d'une version à la suivante et quand la page d'Axolithe se relance. L'écran choisi
 * vaut pour toutes les versions du même fichier ; le reste (sa page, ce qui a défilé, ce qui y est écrit, son code ouvert), tant
 * que la vue reste ouverte.
 */
const CLE = 'axolithe.maquette';

const cleDe = ({ conversationId, maquette }) => `${conversationId}|${maquette.chemin}`;

function lue() {
  try {
    const garde = JSON.parse(sessionStorage.getItem(CLE));
    return garde && typeof garde === 'object' ? garde : null;
  } catch {
    return null;
  }
}
function garder(garde) {
  try {
    if (garde) sessionStorage.setItem(CLE, JSON.stringify(garde));
    else sessionStorage.removeItem(CLE);
  } catch {
    // Sans place pour le noter, la vue ne se rouvre pas au rechargement.
  }
}

/** Celle qui était ouverte quand la page s'est relancée, une seule fois : `{ conversation, numero, derniere }`. */
export function ouverteAvant(conversation) {
  const garde = lue();
  return garde?.conversation === conversation && Number.isInteger(garde.numero) ? garde : null;
}

export function repriseDesMaquettes() {
  const ecrans = new Map(),
    avant = lue();
  if (avant?.fichier && avant.ecran) ecrans.set(avant.fichier, avant.ecran);
  let ici = null,
    laisse = null;
  /** `derniere` : celle qu'on regarde est la plus récente. */
  function noter() {
    const { record, derniere } = ici,
      fichier = cleDe(record);
    garder({ conversation: record.conversationId, numero: record.maquette.numero, derniere, fichier, ecran: ecrans.get(fichier) });
  }
  return {
    /** L'écran choisi pour ce fichier, parmi `ecrans`. Le sien, quand l'utilisateur n'a rien choisi. */
    ecran: (record, siens) => siens.find(({ id }) => id === ecrans.get(cleDe(record))),
    choisir(ecran) {
      if (ecran.id === 'sienne') ecrans.delete(cleDe(ici.record));
      else ecrans.set(cleDe(ici.record), ecran.id);
      noter();
    },
    /** Une version s'affiche. Rend où l'on en était dans celle d'avant, si c'est le même fichier. */
    arriver(record, derniere) {
      ici = { record, derniere };
      noter();
      const suite = laisse?.fichier === cleDe(record) ? laisse : null;
      laisse = null;
      return suite;
    },
    /** Elle s'en va : pour une autre (`encore`), ou avec la vue. */
    partir(ou, encore) {
      laisse = encore ? { fichier: cleDe(ici.record), ...ou } : null;
      if (!encore) garder(null);
      ici = null;
    },
  };
}
