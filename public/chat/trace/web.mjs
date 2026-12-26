/**
 * Ce qu'Axolithe dit du web : le site d'une adresse, pourquoi une page ou une recherche n'a pas abouti, et le texte reçu
 * mis en paragraphes. Rien n'est inventé : le texte est celui que le modèle a lu.
 */

/** Le site d'une adresse : son hôte sans `www.`, en minuscules ; '' si ce n'en est pas une. */
export function siteDe(adresse) {
  try {
    return new URL(String(adresse)).hostname.replace(/^www\./, '').toLowerCase();
  } catch {
    return '';
  }
}

/**
 * La limite gratuite d'Exa : le début qu'Axolithe écrit lui-même quand il la reconnaît à la forme de la réponse d'Exa
 * (un 429, ou son marqueur `ai.exa/rateLimited`), jamais la phrase d'Exa.
 */
export const estUneLimite = erreur => /^Web search rate limited/.test(String(erreur ?? ''));

/** Pourquoi une page n'a pas été lue, en quelques mots, d'après l'erreur exacte que le modèle a lue. */
export function raisonDite(erreur) {
  const texte = String(erreur ?? '');
  if (!texte) return '';
  // Les refus d'Exa.
  if (estUneLimite(texte)) return 'Limite gratuite d’Exa atteinte';
  if (/^Web search authentication failed/.test(texte)) return 'Exa refuse cette connexion';
  const exa = /^Web search request failed \(HTTP (\d+)\)/.exec(texte);
  if (exa) return exa[1] === '403' ? 'Exa refuse cette connexion' : `Exa a répondu ${exa[1]}`;
  if (/answered in an unexpected form/.test(texte)) return 'Le service de recherche a changé : Axolithe doit être mis à jour';
  if (/^Web search failed: /.test(texte)) return 'Exa n’a pas pu chercher';
  if (/^web_search_exa request timed out/.test(texte)) return 'Exa n’a pas répondu à temps';
  if (/^web_search_exa response exceeded/.test(texte)) return 'Réponse d’Exa trop grande';
  if (/^Unable to search the web/.test(texte)) return 'Exa injoignable';
  if (/^Refused: /.test(texte)) return 'Adresse de cet ordinateur ou de la maison';
  if (/^URL must use http/.test(texte)) return 'Seules les adresses web sont lues';
  if (/^URL must not include credentials/.test(texte)) return 'Adresse avec un mot de passe';
  if (/^the user did not allow/.test(texte)) return 'Refusée par vous';
  if (/^Request timed out/.test(texte)) return 'Le site n’a pas répondu à temps';
  if (/bot check/.test(texte)) return 'Le site demande une vérification humaine';
  const statut = /^Request failed with status code: (\d+)/.exec(texte);
  if (statut) return statut[1] === '404' ? 'Page introuvable (404)' : `Le site a répondu ${statut[1]}`;
  if (/^Response too large/.test(texte)) return 'Page trop grande';
  if (/^Too many redirects/.test(texte)) return 'Trop de redirections';
  if (/^Unsupported fetched image/.test(texte)) return 'Image que ce modèle ne voit pas';
  if (/^Unsupported fetched file/.test(texte)) return 'Type de fichier non lu';
  if (/^Unable to fetch the URL/.test(texte)) return 'Site injoignable';
  return 'Page non lue';
}

/** Une page lue telle que l'étape la garde (`web`), ou rien. */
const pageLue = web =>
  web && typeof web === 'object' && typeof web.adresse === 'string' && typeof web.site === 'string' && web.site
    ? {
        adresse: web.adresse,
        site: web.site,
        ...(typeof web.titre === 'string' && web.titre ? { titre: web.titre } : {}),
        ...(typeof web.extrait === 'string' && web.extrait ? { extrait: web.extrait } : {}),
        ...(typeof web.erreur === 'string' && web.erreur ? { erreur: web.erreur } : {}),
      }
    : null;

/** Une étape qui lit une page du web. */
export const estUnePage = etape => etape?.genre === 'lit' && Boolean(pageLue(etape.web));

/** Une recherche telle que l'étape la garde (`recherche`), ou rien. */
const rechercheLue = recherche =>
  recherche && typeof recherche === 'object' && typeof recherche.requete === 'string' && recherche.requete
    ? {
        requete: recherche.requete,
        resultats: (Array.isArray(recherche.resultats) ? recherche.resultats : []).filter(
          trouve => typeof trouve?.adresse === 'string' && typeof trouve?.site === 'string' && trouve.site,
        ),
        ...(typeof recherche.extrait === 'string' && recherche.extrait ? { extrait: recherche.extrait } : {}),
        ...(typeof recherche.erreur === 'string' && recherche.erreur ? { erreur: recherche.erreur } : {}),
        finie: recherche.finie !== false,
      }
    : null;

/** Une étape qui cherche sur le web. */
export const estUneRecherche = etape => etape?.genre === 'cherche' && Boolean(rechercheLue(etape.recherche));

/** Le début du texte d'une page, en blocs à montrer : `{code: true, texte}` pour un bloc de code, sinon un paragraphe. */
export function blocsDuTexte(extrait) {
  const blocs = [];
  let code = null;
  for (const ligne of String(extrait ?? '').split('\n')) {
    if (/^\s*```/.test(ligne)) {
      if (code) {
        blocs.push({ code: true, texte: code.join('\n') });
        code = null;
      } else code = [];
      continue;
    }
    if (code) {
      code.push(ligne);
      continue;
    }
    const propre = ligne.replace(/^#{1,6}\s+/, '').trim();
    if (!propre) {
      if (blocs.at(-1)?.texte) blocs.push({ texte: '' });
      continue;
    }
    const dernier = blocs.at(-1),
      // Un élément de liste a sa ligne à lui.
      element = /^\s*(?:[-*+]|\d+[.)])\s+/.test(ligne);
    if (element) blocs.push({ texte: `• ${propre.replace(/^(?:[-*+]|\d+[.)])\s+/, '')}`, element: true });
    else if (dernier && !dernier.code && !dernier.titre && !dernier.element && dernier.texte && !/^#{1,6}\s/.test(ligne))
      dernier.texte += ` ${propre}`;
    else blocs.push({ texte: propre, ...(/^#{1,6}\s/.test(ligne) ? { titre: true } : {}) });
  }
  if (code) blocs.push({ code: true, texte: code.join('\n') });
  return blocs.filter(bloc => bloc.texte);
}

/** Les entités HTML que le texte d'une page peut encore porter. */
const ENTITES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: '’', nbsp: '\u00a0', '#39': '’' };
const decode = texte =>
  texte.replace(/&(#\d+|#x[0-9a-f]+|[a-z]+);/gi, (tout, nom) => {
    if (ENTITES[nom.toLowerCase()]) return ENTITES[nom.toLowerCase()];
    const code = nom[0] === '#' ? (nom[1]?.toLowerCase() === 'x' ? parseInt(nom.slice(2), 16) : parseInt(nom.slice(1), 10)) : NaN;
    return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : tout;
  });
/** L'adresse d'un lien markdown, parenthèses comprises (`…/wiki/Rust_(langage)`), et son titre éventuel. */
const LIEN = /(!?)\[([^\]]*)\]\((?:[^()\s]|\([^()\s]*\))*(?:\s+"[^"]*")?\)/g;

/**
 * Une ligne de markdown telle qu'elle se lit dans la trace : un lien par son texte
 * (sans son adresse), une image par son texte, le gras sans ses marques, les échappements retirés, les entités
 * décodées ; le code (`` `x` ``) à part, en police fixe. Des morceaux `{texte, code?}`.
 */
export function enLigne(texte) {
  const morceaux = [];
  String(texte ?? '')
    .split(/(`[^`]+`)/)
    .forEach((partie, rang) => {
      if (!partie) return;
      if (rang % 2) {
        morceaux.push({ texte: decode(partie.slice(1, -1)), code: true });
        return;
      }
      const propre = decode(
        partie
          .replace(LIEN, (_, image, libelle) => libelle)
          .replace(/\*\*(.+?)\*\*/g, '$1')
          .replace(/__(.+?)__/g, '$1')
          .replace(/(^|[\s(])\*(\S(?:.*?\S)?)\*(?=[\s).,;:!?]|$)/g, '$1$2')
          .replace(/\\([\\`*_{}[\]()#+\-.!<>|~])/g, '$1'),
      );
      if (propre) morceaux.push({ texte: propre });
    });
  return morceaux;
}
