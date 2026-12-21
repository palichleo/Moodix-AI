/**
 * Le bloc des pages du web lues par l'agent (21/12, maquette de Léo « MdRecherche ») : sur le gabarit du bloc d'une
 * commande et du bloc « Compact », dans le corps de la réponse, là où l'agent a commencé à lire.
 * - En-tête sur une ligne : le signe du web, « Lit » (« Cherche » quand une recherche le commence, plus tard) avec le
 *   reflet des étapes en cours, puis ce qu'il vise en discret (le site d'une page seule, la requête d'une recherche).
 *   Fini, il est replié sur cette ligne, une petite flèche à droite ; un clic le déplie, un autre le replie.
 * - La rangée des sites lus : une pastille chacun, son icône (sinon son initiale) et son domaine. Le dernier arrive à
 *   gauche (une courte entrée) et reste le plus clair ; les précédents glissent à droite et s'estompent ; au-delà de
 *   quatre, les plus anciens passent dans « +N ». Une page qui n'a pas été lue garde sa pastille, grisée, sa raison en
 *   bulle. Pas de défilement : la rangée coupe ce qui ne tient pas.
 * - La page en cours : un cadre avec son icône, son titre, son domaine à droite, et une fine ligne qui glisse sous
 *   l'en-tête tant qu'elle se lit ; dessous, le début de son texte tel que le modèle l'a reçu, sans mise en forme du
 *   site, sur une hauteur fixe qui se fond vers le bas ; le code en police fixe.
 *
 * Rien n'est inventé : le texte montré est celui de la page (souvent en anglais, parfois avec ses menus), et un site
 * sans icône a son initiale. Les icônes viennent du serveur de Moodix (`/api/web/icone/{site}`), jamais du site.
 * Réduction des animations : ni entrée, ni ligne qui glisse.
 *
 * (21/12, étape 2) Une recherche (`websearch`, par Exa) commence un bloc : « Cherche » et la requête en en-tête,
 * « Recherche par Exa » dans sa bulle ; ses résultats entrent dans la rangée (le premier à gauche, son début de texte
 * dans le cadre) ; les pages lues ensuite les rejoignent. Pendant la recherche, le cadre dit « Recherche par Exa… »
 * avec sa ligne de chargement ; refusée, sa raison et l'erreur exacte ; rien trouvé, « Aucun résultat ». Replié :
 * « 6 sites · requête ». Une icône n'est demandée que pour un site lu, jamais pour un simple résultat.
 */

/** Les pastilles montrées avant « +N ». */
export const VISIBLES = 4;

/** Le site d'une adresse : son hôte sans `www.`, en minuscules ; '' si ce n'en est pas une. */
export function siteDe(adresse) {
  try {
    return new URL(String(adresse)).hostname.replace(/^www\./, '').toLowerCase();
  } catch {
    return '';
  }
}

/**
 * La limite gratuite d'Exa : le début que Moodix écrit lui-même quand il la reconnaît à la forme de la réponse d'Exa
 * (un 429, ou son marqueur `ai.exa/rateLimited`), jamais la phrase d'Exa.
 */
export const estUneLimite = erreur => /^Web search rate limited/.test(String(erreur ?? ''));

/** Pourquoi une page n'a pas été lue, en quelques mots, d'après l'erreur exacte que le modèle a lue. */
export function raisonDite(erreur) {
  const texte = String(erreur ?? '');
  if (!texte) return '';
  // (étape 2) Les refus d'Exa.
  if (estUneLimite(texte)) return 'Limite gratuite d’Exa atteinte';
  if (/^Web search authentication failed/.test(texte)) return 'Exa refuse cette connexion';
  const exa = /^Web search request failed \(HTTP (\d+)\)/.exec(texte);
  if (exa) return exa[1] === '403' ? 'Exa refuse cette connexion' : `Exa a répondu ${exa[1]}`;
  if (/answered in an unexpected form/.test(texte)) return 'Le service de recherche a changé : Moodix doit être mis à jour';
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

/** (étape 2) Une étape qui cherche sur le web. */
export const estUneRecherche = etape => etape?.genre === 'cherche' && Boolean(rechercheLue(etape.recherche));

/**
 * Les groupes de pages d'un tour : les étapes qui lisent une page, à la suite les unes des autres ; une réflexion ou
 * l'attente de votre accord entre deux ne coupe pas le groupe, toute autre étape le coupe. Chaque groupe :
 * `{pages: [{adresse, site, titre?, extrait?, erreur?, enCours?}]}`, une page lue deux fois (avant et après votre
 * accord) une seule fois, à sa dernière place.
 *
 * (étape 2) Une recherche commence toujours un groupe : `{requete, recherche: {enCours?, erreur?, finie}, pages}`, ses
 * résultats d'abord (`resultat: true`, rangés pour que le premier soit le plus récent : à gauche, dans le cadre).
 * Demandée, une recherche commence, attend votre accord, puis se fait : un seul groupe.
 */
export function groupesDePages(etapes) {
  const groupes = [];
  let courant = null;
  for (const etape of Array.isArray(etapes) ? etapes : []) {
    if (estUneRecherche(etape)) {
      const recherche = rechercheLue(etape.recherche);
      const reprise = courant?.recherche && !courant.recherche.finie && !courant.pages.length && courant.requete === recherche.requete;
      if (!reprise) groupes.push((courant = { pages: [] }));
      courant.requete = recherche.requete;
      courant.recherche = {
        finie: recherche.finie,
        ...(etape.enCours && !recherche.finie ? { enCours: true } : {}),
        ...(recherche.erreur ? { erreur: recherche.erreur } : {}),
      };
      courant.pages = recherche.resultats
        .map((trouve, rang) => ({
          adresse: trouve.adresse,
          site: trouve.site,
          ...(trouve.titre ? { titre: trouve.titre } : {}),
          ...(rang === 0 && recherche.extrait ? { extrait: recherche.extrait } : {}),
          resultat: true,
        }))
        .reverse();
    } else if (estUnePage(etape)) {
      if (!courant) groupes.push((courant = { pages: [] }));
      const page = { ...pageLue(etape.web), ...(etape.enCours ? { enCours: true } : {}) };
      const deja = courant.pages.findIndex(p => p.adresse === page.adresse && !p.titre && !p.extrait && !p.erreur);
      if (deja >= 0) courant.pages.splice(deja, 1);
      courant.pages.push(page);
    } else if (etape?.genre !== 'pense' && etape?.genre !== 'attend') courant = null;
  }
  return groupes;
}

/**
 * La ligne d'un bloc replié : « Lit · docs.rs » pour une page, « 3 sites » pour plusieurs. Une page qui n'a pas été lue
 * le dit : sa raison quand elle est seule (« Page introuvable (404) · docs.rs »), sinon leur nombre.
 */
export function repliDit(pages) {
  const toutes = Array.isArray(pages) ? pages : [],
    sites = [...new Set(toutes.map(page => page.site))];
  if (!sites.length) return '';
  if (toutes.length === 1 && toutes[0].erreur) return `${raisonDite(toutes[0].erreur)} · ${sites[0]}`;
  return [sites.length === 1 ? sites[0] : `${sites.length} sites`, nonLues(toutes)].filter(Boolean).join(' · ');
}

/** « 1 page non lue », « 2 pages non lues », ou rien. */
function nonLues(pages) {
  const nombre = (pages ?? []).filter(page => page.erreur).length;
  return nombre ? `${nombre} ${nombre > 1 ? 'pages non lues' : 'page non lue'}` : '';
}

/**
 * (étape 2) La ligne d'un groupe replié : « 6 sites · requête » après une recherche (« Aucun résultat · requête », ou
 * sa raison quand elle a été refusée), sinon celle des pages (`repliDit`).
 */
export function repliDuGroupe(groupe) {
  if (!groupe?.requete) return repliDit(groupe?.pages);
  const sites = new Set((groupe.pages ?? []).map(page => page.site)).size;
  const debut = sites
    ? `${sites} ${sites > 1 ? 'sites' : 'site'}`
    : groupe.recherche?.erreur
      ? raisonDite(groupe.recherche.erreur)
      : groupe.recherche?.enCours || !groupe.recherche?.finie
        ? ''
        : 'Aucun résultat';
  return [debut, nonLues(groupe.pages), groupe.requete].filter(Boolean).join(' · ');
}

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
 * Une ligne de markdown telle qu'elle se montre dans le cadre de la page, à l'écran seulement : un lien par son texte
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

/** Un paragraphe du cadre : son texte en ligne (`enLigne`), le code en police fixe. */
function paragraphe(node, bloc) {
  const morceaux = enLigne(bloc.texte),
    classe = bloc.titre ? 'web-page-heading' : '';
  if (!morceaux.some(morceau => morceau.code)) return node('p', classe, morceaux.map(morceau => morceau.texte).join(''));
  const p = node('p', classe);
  p.append(...morceaux.map(morceau => node(morceau.code ? 'code' : 'span', morceau.code ? 'web-page-mono' : '', morceau.texte)));
  return p;
}

/**
 * Le bloc. `icone(site)` rend l'adresse de l'icône d'un site (une promesse ; rien : son initiale). `dire({pages,
 * enCours})` le met à jour : pendant la lecture, il est déplié ; fini, il se replie une fois (puis suit vos clics).
 */
export function blocDePages({
  node,
  icon = () => node('span'),
  icone = () => Promise.resolve(null),
  // (21/12) Ouvre Paramètres › Cloud sur la clé d'Exa (la limite gratuite atteinte).
  ouvrirExa = () => {},
}) {
  const element = node('div', 'command-block web-block'),
    entete = node('button', 'command-block-head compact-block-head web-block-head'),
    signe = node('span', 'command-block-icon web-block-icon'),
    verbe = node('span', 'command-block-verb', 'Lit'),
    cible = node('span', 'web-block-target'),
    fleche = node('span', 'compact-block-chevron web-block-chevron'),
    corps = node('div', 'web-block-body'),
    rangee = node('div', 'web-sites'),
    cadre = node('section', 'web-page'),
    tete = node('div', 'web-page-head'),
    cadreIcone = node('span', 'web-site-icon'),
    titre = node('span', 'web-page-title'),
    domaine = node('span', 'web-page-site'),
    chargement = node('span', 'web-page-load'),
    texte = node('div', 'web-page-text');
  element.setAttribute('role', 'group');
  element.setAttribute('aria-label', 'Pages du web');
  entete.type = 'button';
  signe.append(icon('globe'));
  fleche.append(icon('chevron'));
  entete.append(signe, verbe, cible, fleche);
  rangee.setAttribute('role', 'list');
  rangee.setAttribute('aria-label', 'Sites lus');
  cadre.setAttribute('aria-label', 'Page consultée');
  chargement.append(node('span', 'web-page-load-bar'));
  tete.append(cadreIcone, titre, domaine, chargement);
  cadre.append(tete, texte);
  corps.append(rangee, cadre);
  element.append(entete, corps);
  let ouvert = true,
    enCours = false,
    premiers = [],
    // Ce qui est dessiné : la frise redit l'état chaque seconde, rien n'est refait s'il n'a pas changé.
    dessine = '',
    // Ce qu'il montre : de quoi dire sa ligne repliée quand le tour s'arrête.
    montre = { pages: [] };
  // Les icônes déjà demandées, par site (une promesse chacune).
  const icones = new Map();
  /**
   * Le signe d'un site dans `place` : son initiale, puis son icône quand le serveur l'a. Elle n'est demandée qu'une
   * fois une de ses pages lue (`lu`) : avant, le serveur ne l'a pas encore.
   */
  function signeDuSite(place, site, lu) {
    place.replaceChildren(node('span', 'web-site-initial', site.slice(0, 1).toUpperCase()));
    place.dataset.site = site;
    if (!lu && !icones.has(site)) return;
    if (!icones.has(site)) icones.set(site, Promise.resolve(icone(site)).catch(() => null));
    icones.get(site).then(adresse => {
      if (!adresse || place.dataset.site !== site) return;
      const image = node('img', 'web-site-favicon');
      image.alt = '';
      image.src = adresse;
      place.replaceChildren(image);
    });
  }
  const plier = () => {
    corps.hidden = !ouvert;
    entete.setAttribute('aria-expanded', String(ouvert));
    entete.setAttribute('data-tip', ouvert ? 'Replier' : 'Voir les pages lues');
    fleche.hidden = enCours;
  };
  entete.onclick = () => {
    if (enCours) return;
    ouvert = !ouvert;
    plier();
  };
  plier();
  return {
    element,
    /** Le bloc déplié (pour les essais). */
    ouvert: () => ouvert,
    dire({ pages, enCours: travaille = false, requete = '', recherche = null } = {}) {
      const lues = Array.isArray(pages) ? pages.filter(page => page?.site) : [];
      if (!lues.length && !requete) return;
      const cle = JSON.stringify([lues, travaille, requete, recherche]);
      if (cle === dessine) return;
      dessine = cle;
      montre = { pages: lues, requete, recherche };
      // Une icône seulement pour un site lu, jamais pour un simple résultat d'une recherche.
      const luDe = site => lues.some(page => page.site === site && !page.resultat && (page.titre || page.extrait));
      if (travaille && !enCours) ouvert = true;
      if (!travaille && enCours) ouvert = false;
      enCours = travaille;
      if (travaille) element.setAttribute('data-current', '');
      else element.removeAttribute('data-current');
      // Une recherche : « Cherche », sa requête tant qu'elle travaille, et qui cherche dans la bulle.
      if (signe.dataset.signe !== (requete ? 'search' : 'globe')) {
        signe.dataset.signe = requete ? 'search' : 'globe';
        signe.replaceChildren(icon(signe.dataset.signe));
      }
      verbe.textContent = requete ? 'Cherche' : 'Lit';
      cible.textContent = requete && travaille ? requete : repliDuGroupe({ requete, recherche, pages: lues });
      if (requete) cible.dataset.tip = `Recherche par Exa · ${requete}`;
      else {
        delete cible.dataset.tip;
        cible.title = lues.length === 1 ? lues[0].adresse : lues.map(page => page.site).join(', ');
      }
      // La rangée : la dernière page à gauche ; une même page relue n'y est qu'une fois.
      const sites = [];
      for (const page of [...lues].reverse()) if (!sites.some(vue => vue.site === page.site)) sites.push(page);
      const montres = sites.length > VISIBLES ? sites.slice(0, VISIBLES - 1) : sites;
      const nouveaux = montres.filter(page => !premiers.includes(page.site)).map(page => page.site);
      rangee.replaceChildren(
        ...montres.map((page, age) => {
          const pastille = node('span', 'web-site'),
            place = node('span', 'web-site-icon');
          pastille.setAttribute('role', 'listitem');
          pastille.dataset.age = String(age);
          if (travaille && age === 0 && nouveaux.includes(page.site)) pastille.classList.add('is-new');
          if (page.erreur) {
            pastille.classList.add('is-failed');
            pastille.dataset.tip = raisonDite(page.erreur);
          } else pastille.dataset.tip = page.titre ? `${page.titre} · ${page.site}` : page.site;
          signeDuSite(place, page.site, luDe(page.site));
          pastille.append(place, node('span', 'web-site-name', page.site));
          return pastille;
        }),
        ...(sites.length > montres.length
          ? [
              (() => {
                const plus = node('span', 'web-site web-site-more', `+${sites.length - montres.length}`);
                plus.setAttribute('role', 'listitem');
                plus.dataset.tip = sites.slice(montres.length).map(page => page.site).join(', ');
                return plus;
              })(),
            ]
          : []),
      );
      premiers = montres.map(page => page.site);
      // Une recherche sans résultat encore (en cours), refusée ou vide : le cadre le dit, à la même hauteur.
      if (!lues.length) {
        // Elle se fait, ou attend votre accord.
        const cherche = travaille && !recherche?.finie;
        cadreIcone.replaceChildren();
        titre.textContent = cherche
          ? 'Recherche par Exa…'
          : recherche?.erreur
            ? raisonDite(recherche.erreur)
            : recherche?.finie
              ? 'Aucun résultat'
              : 'Recherche arrêtée';
        titre.title = requete;
        domaine.textContent = '';
        chargement.hidden = !cherche;
        cadre.classList.toggle('is-failed', Boolean(recherche?.erreur));
        // Refusée : ce que vous pouvez faire (la limite gratuite : une clé d'Exa), puis l'erreur exacte, en petit.
        const action = [];
        if (estUneLimite(recherche?.erreur)) {
          const ligne = node('p', 'web-page-action'),
            lien = node('button', 'web-page-link', 'Paramètres › Cloud');
          lien.type = 'button';
          lien.onclick = () => ouvrirExa();
          ligne.append(node('span', '', 'Ajoutez une clé d’Exa gratuite dans '), lien, node('span', '', '.'));
          action.push(ligne);
        }
        texte.replaceChildren(...(recherche?.erreur ? [...action, node('p', 'web-page-error', recherche.erreur)] : []));
        plier();
        return;
      }
      // La page en cours : la dernière.
      const page = lues.at(-1);
      const charge = travaille && Boolean(page.enCours) && !page.titre && !page.extrait && !page.erreur;
      signeDuSite(cadreIcone, page.site, luDe(page.site));
      titre.textContent = page.titre ?? (page.erreur ? raisonDite(page.erreur) : page.adresse);
      titre.title = page.adresse;
      domaine.textContent = page.site;
      chargement.hidden = !charge;
      cadre.classList.toggle('is-failed', Boolean(page.erreur));
      // Sa hauteur est fixe, vide pendant le chargement : rien ne saute quand le texte arrive.
      texte.replaceChildren(
        ...(page.erreur
          ? [node('p', 'web-page-error', page.erreur)]
          : blocsDuTexte(page.extrait).map(bloc =>
              bloc.code ? node('pre', 'web-page-code', decode(bloc.texte)) : paragraphe(node, bloc),
            )),
      );
      plier();
    },
    /** Le tour s'est arrêté pendant la lecture : plus de chargement, replié sur ce qui a été lu. */
    arreter() {
      if (!enCours) return;
      enCours = false;
      ouvert = false;
      dessine = '';
      element.removeAttribute('data-current');
      chargement.hidden = true;
      cible.textContent = repliDuGroupe(montre);
      plier();
    },
  };
}
