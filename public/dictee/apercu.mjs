/**
 * Les mots pendant qu'on parle, demandés au serveur (axolithe-engines/dictee/direct.rs). La page garde le son qui n'est pas
 * encore figé, le renvoie avec la suite reçue (`next`, qu'elle ne lit pas), et attend ce que le serveur lui dit : une
 * demande à la fois, jamais deux. Ce que le serveur ne sait pas faire, ou plus assez vite, s'arrête ici sans un mot : la
 * dictée montre alors sa voix, et son texte à la fin.
 *
 *   const apercu = creerApercu({ api, page, montrer: mots => … });   // '' : plus rien à montrer
 *   apercu.entendre(echantillons);                                   // à chaque morceau, 16 kHz
 *   apercu.arreter();                                                // la demande en cours est lâchée
 */
const DEBIT = 16000,
  // Le premier mot est rarement fini avant.
  PREMIER = 800,
  // Une fenêtre au plus (direct.rs, SECONDES_DE_FENETRE).
  FENETRE = 15 * DEBIT;

/** Des échantillons (−1 à 1) en PCM 16 bits, en base64. */
export function pcm64(morceaux, longueur) {
  const son = new Int16Array(longueur);
  let rang = 0;
  for (const morceau of morceaux) {
    for (let i = 0; i < morceau.length && rang < longueur; i++) {
      const valeur = Math.max(-1, Math.min(1, morceau[i] || 0));
      son[rang++] = valeur < 0 ? valeur * 0x8000 : valeur * 0x7fff;
    }
    if (rang >= longueur) break;
  }
  const octets = new Uint8Array(son.buffer);
  let texte = '';
  for (let i = 0; i < octets.length; i += 0x8000) texte += String.fromCharCode(...octets.subarray(i, i + 0x8000));
  return btoa(texte);
}

export function creerApercu({ api, montrer, page = globalThis }) {
  let morceaux = [],
    longueur = 0,
    suite = null,
    // Les mots d'avant la fenêtre : ils ne changent plus.
    figes = '',
    demande = null,
    minuterie = null,
    fini = false;

  const plusTard = ms => {
    if (!fini) minuterie = page.setTimeout(() => void passer(), ms);
  };
  /** Les `pris` premiers échantillons sont figés : la page les oublie. */
  function oublier(pris) {
    let reste = Math.min(pris, longueur);
    longueur -= reste;
    while (reste > 0) {
      const premier = morceaux[0];
      if (premier.length <= reste) morceaux.shift();
      else morceaux[0] = premier.subarray(reste);
      reste -= premier.length;
    }
  }
  function arreter() {
    fini = true;
    page.clearTimeout?.(minuterie);
    demande?.abort();
    demande = null;
    morceaux = [];
    longueur = 0;
  }
  async function passer() {
    if (fini) return;
    demande = new AbortController();
    let lu = null;
    try {
      const corps = { sound: pcm64(morceaux, Math.min(longueur, FENETRE)), next: suite };
      lu = await (await api('dictation/live', corps, { signal: demande.signal })).json();
    } catch {
      // Lâchée, ou refusée : plus d'aperçu.
    }
    if (fini) return;
    demande = null;
    if (!lu?.next || lu.stop) {
      arreter();
      return montrer('');
    }
    suite = lu.next;
    oublier(Number(lu.taken) || 0);
    figes = [figes, lu.kept].filter(Boolean).join(' ');
    montrer([figes, lu.text].filter(Boolean).join(' '));
    plusTard(Math.max(100, Number(lu.wait) || 0));
  }

  plusTard(PREMIER);
  return {
    entendre(echantillons) {
      if (fini) return;
      morceaux.push(echantillons);
      longueur += echantillons.length;
    },
    arreter,
  };
}
