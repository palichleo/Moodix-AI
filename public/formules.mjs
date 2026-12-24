/**
 * Les formules d'un texte du modèle : `$…$`, `$$…$$`, `\(…\)`, `\[…\]`. Elles en sont retirées avant toute mise en forme
 * (markdown.mjs), une marque à leur place : leurs `*`, `_`, `|` et leurs lignes ne sont ni du gras, ni un tableau, ni un titre.
 * Le code n'en a jamais : ni un bloc, ni ce qui est entre accents graves.
 */

/** La marque d'une formule, faite de deux signes qu'aucun texte n'emploie. */
const marque = rang => `\uE000${rang}\uE001`;
export const MARQUES = /\uE000(\d+)\uE001/g;

/** Ce qu'une ligne a devant elle : ses « > », sa puce. */
const DEVANT = String.raw`[ \t>]*(?:(?:[-+*]|\d{1,9}[.)])[ \t]+)*`,
  CLOTURE = new RegExp(`^${DEVANT}(\`{3,}|~{3,})`),
  RIEN_DEVANT = new RegExp(`^${DEVANT}$`),
  LIGNE_VIDE = /\n[ \t>]*\n/,
  RIEN_APRES = /[^\S\n]*(?:\n|$)/y,
  /** Ce qui se regarde juste après une formule : un point, « ième ». Toute la ligne, elle, se relirait à chaque « $ ». */
  JUSTE_APRES = 16;
const lettre = signe => Boolean(signe && /[\p{L}\p{N}]/u.test(signe)),
  /** Ce qu'une formule a presque toujours, et une phrase presque jamais. */
  mathematique = texte => /[\\^_={}+*<>|×·]/.test(texte),
  mots = texte => texte.match(/(?<![\p{L}\p{N}])\p{Ll}{2,}(?![\p{L}\p{N}])/gu) ?? [];

/** Où se ferme `borne` à partir de `depuis` : jamais derrière une barre, qui la rendrait ordinaire. */
function fermeture(texte, borne, depuis) {
  for (let ici = texte.indexOf(borne, depuis); ici >= 0; ici = texte.indexOf(borne, ici + 1)) {
    let barres = 0;
    while (texte[ici - 1 - barres] === '\\') barres++;
    if (barres % 2 === 0) return ici;
  }
  return -1;
}

/** « le $n$ième terme » : ce qui dit un rang se colle à une formule. */
const RANG = /^(?:i?[eè]?m?e?s?|er|ère|nde?|th|st|rd)(?![\p{L}\p{N}])/u;
/** « $…$ » : collé à ce qu'il entoure, sur une ligne, et pas un prix. « 5 $ et 10 $ » reste tel quel. */
function entreDollars(contenu, suite) {
  if (/^\s|\s$/.test(contenu) || LIGNE_VIDE.test(contenu)) return false;
  if (lettre(suite[0]) && (contenu.includes('/') || !RANG.test(suite))) return false;
  if (contenu.includes('\n') && !/\\[a-z]/i.test(contenu)) return false;
  return mathematique(contenu) || !mots(contenu).some(mot => mot.length > 2 || ['et', 'ou', 'à', 'au', 'or', 'to'].includes(mot));
}
/** Pendant que le modèle écrit : ce qui suit un « $ » est-il une formule qui commence ? */
const commence = suite => !LIGNE_VIDE.test(suite) && (/[\\^_={}]/.test(suite) || (mots(suite).length < 2 && !suite.includes('\n')));

/**
 * Le texte, chaque formule remplacée par sa marque, et ses formules : `source` (son code tel qu'il est écrit), `seule` (elle a sa
 * ligne), `attend` (pas finie). `vivante` : le modèle écrit encore ; une formule ouverte et pas refermée est alors `attend`, et son
 * code ne se voit pas. `ouvert` : la suite du texte peut encore changer ce qui est lu ici (du code, une formule pas refermés).
 */
export function releverLesFormules(source, { vivante = false } = {}) {
  const formules = [];
  let ouvert = false;
  const poser = formule => marque(formules.push(formule) - 1);

  function zone(texte, derniere) {
    /** Une borne qui ne se ferme plus nulle part n'est pas cherchée deux fois. */
    const perdues = new Set(),
      fermer = (borne, depuis) => {
        if (perdues.has(borne)) return -1;
        const ici = fermeture(texte, borne, depuis);
        if (ici < 0) perdues.add(borne);
        return ici;
      };
    /** Où commence la ligne de `ici` ; on n'y revient jamais en arrière. */
    let debut = 0,
      saute = texte.indexOf('\n');
    const debutDeLigne = ici => {
      while (saute >= 0 && saute < ici) {
        debut = saute + 1;
        saute = texte.indexOf('\n', debut);
      }
      return debut;
    };
    const rienApres = ici => {
      RIEN_APRES.lastIndex = ici;
      return RIEN_APRES.test(texte);
    };
    let sortie = '',
      i = 0;
    while (i < texte.length) {
      const saut = texte.slice(i).search(/[\\`$]/);
      if (saut < 0) break;
      sortie += texte.slice(i, i + saut);
      i += saut;
      if (texte[i] === '`') {
        const accents = texte.slice(i).match(/^`+/)[0],
          fin = perdues.has(accents) ? -1 : texte.indexOf(accents, i + accents.length);
        if (fin < 0) perdues.add(accents);
        else if (!LIGNE_VIDE.test(texte.slice(i, fin))) {
          sortie += texte.slice(i, fin + accents.length);
          i = fin + accents.length;
          continue;
        }
        // Du code qui s'écrit : il se referme peut-être plus loin.
        if (vivante && derniere && !LIGNE_VIDE.test(texte.slice(i))) break;
        sortie += accents;
        i += accents.length;
        continue;
      }
      const deux = texte.slice(i, i + 2),
        borne = ['$$', '\\(', '\\['].includes(deux) ? deux : texte[i] === '$' ? '$' : '';
      if (!borne) {
        // Une barre au bout de ce qui est écrit : une formule qui s'ouvre, peut-être.
        if (vivante && derniere && deux === '\\') return sortie;
        sortie += deux;
        i += 2;
        continue;
      }
      const seule = borne === '$$' || borne === '\\[',
        depuis = i + borne.length,
        ouverte = borne === '$' ? !lettre(texte[i - 1]) && !/^\s/.test(texte[depuis] ?? '') : true,
        fin = ouverte ? fermer({ '\\(': '\\)', '\\[': '\\]' }[borne] ?? borne, depuis) : -1;
      // (Un seul « $ » ne se ferme jamais après une ligne vide.)
      if (fin < 0 && derniere && borne !== '$') ouvert = true;
      if (fin >= 0) {
        const contenu = texte.slice(depuis, fin),
          apres = fin + borne.length,
          avantElle = texte.slice(debutDeLigne(i), i),
          suite = texte.slice(apres, apres + JUSTE_APRES).split('\n', 1)[0],
          aSaLigne = RIEN_DEVANT.test(avantElle) && rienApres(apres);
        const elle =
          contenu.trim() &&
          (borne === '$'
            ? entreDollars(contenu, suite)
            : (!LIGNE_VIDE.test(contenu.trim()) || (seule && /\\begin\b/.test(contenu))) &&
              // « \[1\] », « \[x\] » dans une phrase : des crochets.
              (borne !== '\\[' || aSaLigne || mathematique(contenu) || /^\s[\s\S]*\s$/.test(contenu)));
        if (elle) {
          const point = seule ? (suite.match(/^[.,;:!?]+(?=\s|$)/)?.[0] ?? '') : '',
            code = texte.slice(i, apres + point.length);
          sortie += poser({ source: code.includes('\n') && avantElle.includes('>') ? code.replace(/\n[ \t]*(?:>[ \t]?)+/g, '\n') : code, seule });
          i = apres + point.length;
          continue;
        }
      } else if (vivante && derniere && ouverte && !(borne === '\\(' && lettre(texte[i - 1]))) {
        const suite = texte.slice(depuis);
        if (borne === '$' ? commence(suite) : !LIGNE_VIDE.test(seule ? suite.trimStart() : suite) || (seule && /\\begin\b/.test(suite))) {
          sortie += poser({ source: '', seule, attend: true });
          return sortie;
        }
      }
      // Rien qu'un signe : « \( » redevient une parenthèse (markdown.mjs), « $ » reste un dollar.
      sortie += borne;
      i = depuis;
    }
    return sortie + texte.slice(i);
  }

  /** Le texte et le code, à tour de rôle. */
  const morceaux = [];
  let code = null;
  for (const ligne of source.split('\n')) {
    // La citation finie ferme le code qu'elle avait ouvert.
    if (code?.cite && !/^\s*>/.test(ligne)) code = null;
    if (code) {
      morceaux.at(-1).lignes.push(ligne);
      const nue = ligne.replace(/^[ \t>]*/, '').trimEnd();
      if (nue.length >= code.signe.length && nue === code.signe[0].repeat(nue.length)) code = null;
      continue;
    }
    const ouvre = ligne.match(CLOTURE);
    if (!ouvre) {
      if (!morceaux.at(-1) || morceaux.at(-1).code) morceaux.push({ code: false, lignes: [] });
      morceaux.at(-1).lignes.push(ligne);
      continue;
    }
    code = { signe: ouvre[1], cite: ligne.slice(0, ouvre[0].length).includes('>') };
    morceaux.push({ code: true, lignes: [ligne] });
  }
  const texte = morceaux.map(({ code, lignes }, rang) => (code ? lignes.join('\n') : zone(lignes.join('\n'), rang === morceaux.length - 1))).join('\n');
  return { texte, formules, ouvert: ouvert || Boolean(code) };
}
