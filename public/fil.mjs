/**
 * Le fil d'événements du serveur Rust (`GET /api/events`, rust/ARCHITECTURE.md § 6), suivi par la page quand le
 * serveur conduit les tours de Moodix AI (`tours` de `/api/bootstrap`). Lu par `fetch` (la clé de la page va dans
 * l'en-tête), repris là où il en était après une coupure (`?depuis=`) ; un trou (des événements perdus, un autre
 * lancement) : `onTrou`, la page relit ce qu'elle montre, et chaque `ecouter('trou', …)` l'apprend. Refusé avec la
 * clé de la page (le serveur relancé en a tiré une autre) : `onRefus` la reprend (vrai quand elle a changé), et le
 * fil reprend aussitôt. `onLien` : le serveur ne répond plus, ou répond de nouveau.
 *
 * `ecouter(genre, rappel)` : chaque événement de ce genre, `rappel(donnees, numero)`.
 */
export function setupFil({
  cle,
  onTrou = () => {},
  onRefus = async () => false,
  onLien = () => {},
  attente = ms => new Promise(ok => setTimeout(ok, ms)),
}) {
  const rappels = new Map();
  let dernier = null,
    lancement = null,
    arrete = false,
    lie = true;

  const lien = la => {
    if (lie === la || arrete) return;
    lie = la;
    onLien(la);
  };
  const dire = (genre, donnees, numero) => {
    for (const rappel of rappels.get(genre) ?? []) {
      try {
        rappel(donnees, numero);
      } catch (error) {
        console.error(error);
      }
    }
  };

  /** Des événements perdus : la page relit, et ce qui suit un tour le relit aussi. */
  const trou = () => {
    onTrou();
    dire('trou', {}, null);
  };

  /** Une trame : `event:`, `id:`, `data:`. */
  function lire(trame) {
    let genre = 'message',
      numero = null;
    const donnees = [];
    for (const ligne of trame.split(/\r?\n/)) {
      if (ligne.startsWith(':')) continue;
      if (ligne.startsWith('event:')) genre = ligne.slice(6).trim();
      else if (ligne.startsWith('id:')) numero = Number(ligne.slice(3).trim());
      else if (ligne.startsWith('data:')) donnees.push(ligne.slice(5).trimStart());
    }
    if (!donnees.length) return;
    let valeur;
    try {
      valeur = JSON.parse(donnees.join('\n'));
    } catch {
      return;
    }
    if (genre === 'bonjour') {
      const autre = lancement && valeur.lancement !== lancement;
      lancement = valeur.lancement;
      if (autre) {
        dernier = valeur.dernier;
        trou();
      }
      if (dernier === null) dernier = valeur.dernier;
      return;
    }
    if (genre === 'trou') {
      trou();
      return;
    }
    if (Number.isInteger(numero)) dernier = numero;
    dire(genre, valeur, numero);
  }

  async function suivre() {
    while (!arrete) {
      try {
        const adresse = '/api/events' + (dernier !== null ? `?depuis=${dernier}` : '');
        const reponse = await fetch(adresse, { headers: { Authorization: `Bearer ${cle()}` }, cache: 'no-store' });
        // Le serveur relancé a une autre clé : sans elle, le fil ne reprendrait jamais.
        if (reponse.status === 401 && (await onRefus())) continue;
        if (!reponse.ok || !reponse.body) throw new Error(String(reponse.status));
        lien(true);
        const lecteur = reponse.body.getReader(),
          decodeur = new TextDecoder();
        let tampon = '';
        while (!arrete) {
          const { value, done } = await lecteur.read();
          if (done) break;
          tampon += decodeur.decode(value, { stream: true });
          let fin;
          while ((fin = /\r?\n\r?\n/.exec(tampon))) {
            const trame = tampon.slice(0, fin.index);
            tampon = tampon.slice(fin.index + fin[0].length);
            lire(trame);
          }
        }
      } catch {
        // Le serveur coupé ou relancé : repris un peu plus tard, là où le fil en était.
        lien(false);
      }
      if (!arrete) await attente(1000);
    }
  }

  void suivre();
  return {
    ecouter(genre, rappel) {
      if (!rappels.has(genre)) rappels.set(genre, new Set());
      rappels.get(genre).add(rappel);
      return () => rappels.get(genre)?.delete(rappel);
    },
    arreter() {
      arrete = true;
    },
  };
}
