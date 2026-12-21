/** Le bloc des pages du web lues par l'agent (public/web.mjs ; maquette de Léo « MdRecherche »), et sa place dans la frise. */
import assert from 'node:assert/strict';
import test from 'node:test';
import { VISIBLES, blocDePages, blocsDuTexte, enLigne, groupesDePages, raisonDite, repliDit, repliDuGroupe, siteDe } from '../public/web.mjs';
import { frise, resumeDit } from '../public/frise.mjs';

class Element {
  constructor(tag = '', className = '', text = '') {
    Object.assign(this, { tag, className, textContent: text, children: [], attributes: {}, style: {}, dataset: {} });
    Object.assign(this, { hidden: false, title: '', type: '', onclick: null });
  }
  get classList() {
    const self = this;
    const noms = () => self.className.split(/\s+/).filter(Boolean);
    return {
      add: nom => (self.className = [...new Set([...noms(), nom])].join(' ')),
      remove: nom => (self.className = noms().filter(n => n !== nom).join(' ')),
      toggle: (nom, oui) => (oui ? self.classList.add(nom) : self.classList.remove(nom)),
      contains: nom => noms().includes(nom),
    };
  }
  append(...items) {
    this.children.push(...items);
  }
  replaceChildren(...items) {
    this.children = items;
  }
  remove() {}
  setAttribute(name, value) {
    this.attributes[name] = String(value);
  }
  removeAttribute(name) {
    delete this.attributes[name];
  }
}
const node = (...args) => new Element(...args);
const icon = nom => node('svg', 'i-' + nom);
const parties = bloc => {
  const [entete, corps] = bloc.element.children,
    [, verbe, cible, fleche] = entete.children,
    [rangee, cadre] = corps.children,
    [tete, texte] = cadre.children,
    [, titre, domaine, chargement] = tete.children;
  return { entete, verbe, cible, fleche, corps, rangee, cadre, titre, domaine, chargement, texte };
};
const noms = rangee => rangee.children.map(pastille => pastille.children[1]?.textContent ?? pastille.textContent);
const attendre = () => new Promise(fin => setTimeout(fin, 0));

const lue = (site, titre, extrait = 'Le texte.') => ({ adresse: `https://${site}/page`, site, titre, extrait });

test('le site d’une adresse, et pourquoi une page n’a pas été lue, en quelques mots', () => {
  assert.equal(siteDe('https://WWW.Docs.rs/reqwest'), 'docs.rs');
  assert.equal(siteDe('pas une adresse'), '');
  assert.equal(raisonDite('Request failed with status code: 404 (Not Found)'), 'Page introuvable (404)');
  assert.equal(raisonDite('Request failed with status code: 500 (Internal Server Error)'), 'Le site a répondu 500');
  assert.equal(raisonDite('Request timed out after 30 s'), 'Le site n’a pas répondu à temps');
  assert.equal(
    raisonDite('Refused: this address is on this computer or its local network (192.168.1.1). Only public web addresses can be fetched.'),
    'Adresse de cet ordinateur ou de la maison',
  );
  assert.equal(raisonDite('The site answered with a bot check (HTTP 403): only a person…'), 'Le site demande une vérification humaine');
  assert.equal(raisonDite('the user did not allow this webfetch call (fetch). Do not retry it unchanged.'), 'Refusée par vous');
  assert.equal(raisonDite('Unsupported fetched file content type: application/pdf'), 'Type de fichier non lu');
  assert.equal(raisonDite('autre chose'), 'Page non lue');
  assert.equal(raisonDite(''), '');
});

test('les pages lues à la suite font un groupe ; une réflexion ou votre accord entre deux ne le coupent pas', () => {
  const page = (site, plus = {}) => ({ genre: 'lit', ms: 5, resume: `https://${site}/`, web: { adresse: `https://${site}/`, site, ...plus } });
  const etapes = [
    page('a.test', { titre: 'A' }),
    { genre: 'pense', ms: 5, resume: '' },
    // Demandée : la page commence, attend votre accord, puis se lit ; elle n'est montrée qu'une fois.
    page('b.test'),
    { genre: 'attend', ms: 5, resume: 'b.test' },
    page('b.test', { titre: 'B' }),
    { genre: 'lit', ms: 5, resume: 'notes.txt' },
    page('c.test', { erreur: 'Request timed out after 30 s' }),
  ];
  const groupes = groupesDePages(etapes);
  assert.equal(groupes.length, 2);
  assert.deepEqual(groupes[0].pages.map(p => [p.site, p.titre]), [['a.test', 'A'], ['b.test', 'B']]);
  assert.deepEqual(groupes[1].pages.map(p => p.site), ['c.test']);
  assert.equal(repliDit(groupes[0].pages), '2 sites');
  // Une page qui n'a pas été lue le dit, repliée aussi : sa raison, ou leur nombre quand elles sont plusieurs.
  assert.equal(repliDit(groupes[1].pages), 'Le site n’a pas répondu à temps · c.test');
  assert.equal(repliDit([{ site: 'a.test' }, { site: 'b.test' }, ...groupes[1].pages]), '3 sites · 1 page non lue');
  // Dans la liste des étapes, une page dit son titre et son site.
  assert.equal(resumeDit({ ...page('docs.rs', { titre: 'reqwest' }), nombre: 1 }), 'reqwest · docs.rs');
  assert.equal(resumeDit({ ...page('docs.rs'), nombre: 1 }), 'docs.rs');
});

test('le texte d’une page se montre en paragraphes, ses titres à part, son code en bloc', () => {
  assert.deepEqual(blocsDuTexte('# Titre\nUne ligne\nqui continue.\n\n```\nlet x = 1;\nlet y = 2;\n```\nFin.'), [
    { texte: 'Titre', titre: true },
    { texte: 'Une ligne qui continue.' },
    { code: true, texte: 'let x = 1;\nlet y = 2;' },
    { texte: 'Fin.' },
  ]);
  assert.deepEqual(blocsDuTexte(''), []);
});

test('une page qui se lit : sa pastille, son adresse et la ligne de chargement ; lue, son titre et son texte ; finie, repliée', async () => {
  const demandees = [];
  const bloc = blocDePages({ node, icon, icone: site => (demandees.push(site), Promise.resolve(`blob:${site}`)) });
  bloc.dire({ pages: [{ adresse: 'https://docs.rs/reqwest', site: 'docs.rs', enCours: true }], enCours: true });
  let p = parties(bloc);
  assert.equal(p.verbe.textContent, 'Lit');
  assert.equal(p.cible.textContent, 'docs.rs');
  assert.equal(p.corps.hidden, false);
  assert.equal(p.fleche.hidden, true);
  assert.equal(bloc.element.attributes['data-current'], '');
  assert.deepEqual(noms(p.rangee), ['docs.rs']);
  assert.equal(p.titre.textContent, 'https://docs.rs/reqwest');
  assert.equal(p.chargement.hidden, false);
  // La place du texte est là, vide : rien ne saute quand il arrive.
  assert.equal(p.texte.hidden, false);
  assert.deepEqual(p.texte.children, []);
  // Rien n'est demandé au serveur avant que la page soit lue : il n'a pas encore son icône.
  await attendre();
  assert.deepEqual(demandees, []);
  bloc.dire({ pages: [{ ...lue('docs.rs', 'reqwest - Rust', '# reqwest\n\nUn client HTTP.'), enCours: true }], enCours: true });
  p = parties(bloc);
  assert.equal(p.titre.textContent, 'reqwest - Rust');
  assert.equal(p.chargement.hidden, true);
  assert.deepEqual(p.texte.children.map(e => [e.tag, e.textContent]), [['p', 'reqwest'], ['p', 'Un client HTTP.']]);
  await attendre();
  assert.deepEqual(demandees, ['docs.rs']);
  // L'icône est celle que le serveur a gardée, une seule demande par site.
  assert.equal(p.rangee.children[0].children[0].children[0].src, 'blob:docs.rs');
  bloc.dire({ pages: [lue('docs.rs', 'reqwest - Rust', '# reqwest\n\nUn client HTTP.')] });
  p = parties(bloc);
  assert.equal(bloc.element.attributes['data-current'], undefined);
  assert.equal(p.corps.hidden, true);
  assert.equal(p.fleche.hidden, false);
  p.entete.onclick();
  assert.equal(p.corps.hidden, false);
  assert.deepEqual(demandees, ['docs.rs']);
});

test('la rangée : la dernière à gauche, la plus claire, une courte entrée ; au-delà de quatre, « +N » ; une page ratée grisée avec sa raison', () => {
  const bloc = blocDePages({ node, icon });
  const sites = ['a.test', 'b.test', 'c.test'];
  bloc.dire({ pages: sites.map(site => lue(site, site.toUpperCase())), enCours: true });
  let { rangee } = parties(bloc);
  assert.deepEqual(noms(rangee), ['c.test', 'b.test', 'a.test']);
  assert.deepEqual(rangee.children.map(e => e.dataset.age), ['0', '1', '2']);
  assert.ok(rangee.children[0].classList.contains('is-new'));
  // Une même page redite chaque seconde ne refait rien : l'entrée ne se rejoue pas.
  const avant = rangee.children;
  bloc.dire({ pages: sites.map(site => lue(site, site.toUpperCase())), enCours: true });
  assert.equal(parties(bloc).rangee.children, avant);
  const plus = [...sites, 'd.test', 'e.test'].map(site => lue(site, site.toUpperCase()));
  plus.push({ adresse: 'https://f.test/', site: 'f.test', erreur: 'Request failed with status code: 404 (Not Found)' });
  bloc.dire({ pages: plus, enCours: true });
  ({ rangee } = parties(bloc));
  assert.equal(rangee.children.length, VISIBLES);
  assert.deepEqual(noms(rangee), ['f.test', 'e.test', 'd.test', '+3']);
  assert.equal(rangee.children[3].dataset.tip, 'c.test, b.test, a.test');
  assert.ok(rangee.children[0].classList.contains('is-failed'));
  assert.equal(rangee.children[0].dataset.tip, 'Page introuvable (404)');
  // La page en cours est la ratée : sa raison en titre, l'erreur exacte dessous, à la même hauteur.
  const { titre, texte, cadre } = parties(bloc);
  assert.equal(titre.textContent, 'Page introuvable (404)');
  assert.equal(texte.hidden, false);
  assert.deepEqual(texte.children.map(e => e.textContent), ['Request failed with status code: 404 (Not Found)']);
  assert.ok(cadre.classList.contains('is-failed'));
});

test('pendant le tour, la frise pose un bloc par suite de pages, à sa place, sans carte d’étape en plus', () => {
  const places = [];
  const suite = frise({ node, icon, now: () => 0, every: () => () => {}, placer: element => places.push(element) });
  const page = (site, plus = {}) => ({ genre: 'lit', ms: 5, resume: `https://${site}/`, web: { adresse: `https://${site}/`, site, ...plus } });
  suite.montrer([{ genre: 'pense', ms: 5, resume: 'Je cherche.' }], page('a.test'));
  assert.equal(places.length, 1);
  assert.equal(suite.pages().length, 1);
  assert.equal(suite.carte.hidden, true);
  assert.equal(suite.pages()[0].element.attributes['data-current'], '');
  // Lue, puis une autre : le même bloc.
  suite.montrer([page('a.test', { titre: 'A', extrait: 'x' })], page('b.test'));
  assert.equal(places.length, 1);
  assert.deepEqual(noms(parties(suite.pages()[0]).rangee), ['b.test', 'a.test']);
  // Une commande entre deux suites : un second bloc pour la suivante.
  suite.montrer(
    [page('a.test', { titre: 'A' }), page('b.test', { titre: 'B' }), { genre: 'commande', ms: 5, resume: 'ls' }],
    page('c.test'),
  );
  assert.equal(suite.pages().length, 2);
  suite.finir([page('a.test', { titre: 'A' }), page('b.test', { titre: 'B' }), { genre: 'commande', ms: 5, resume: 'ls' }, page('c.test', { titre: 'C' })]);
  assert.ok(suite.pages().every(bloc => bloc.element.attributes['data-current'] === undefined && !bloc.ouvert()));
});

test('arrêté pendant une lecture, sans ses étapes : le bloc s’arrête, sans ligne de chargement, replié', () => {
  const suite = frise({ node, icon, now: () => 0, every: () => () => {}, placer: () => {} });
  suite.montrer([], { genre: 'lit', ms: 5, resume: 'https://a.test/', web: { adresse: 'https://a.test/', site: 'a.test' } });
  const bloc = suite.pages()[0];
  assert.equal(parties(bloc).chargement.hidden, false);
  suite.finir([]);
  assert.equal(bloc.element.attributes['data-current'], undefined);
  assert.equal(parties(bloc).chargement.hidden, true);
  assert.equal(bloc.ouvert(), false);
});

// (21/12, étape 2) Chercher sur le web, par Exa.
const cherche = (requete, plus = {}) => ({ genre: 'cherche', ms: 5, resume: requete, recherche: { requete, resultats: [], finie: true, ...plus } });
const trouves = [
  { adresse: 'https://caniuse.com/avif', site: 'caniuse.com', titre: 'AVIF image format' },
  { adresse: 'https://web.dev/avif', site: 'web.dev', titre: 'AVIF' },
];

test('(étape 2) une recherche commence un groupe : ses résultats, le premier le plus récent, puis les pages lues', () => {
  const page = (site, plus = {}) => ({ genre: 'lit', ms: 5, resume: `https://${site}/`, web: { adresse: `https://${site}/`, site, ...plus } });
  const groupes = groupesDePages([
    page('avant.test', { titre: 'Avant' }),
    // Demandée : elle commence, attend votre accord, puis se fait ; un seul groupe.
    cherche('avif encode', { finie: false }),
    { genre: 'attend', ms: 5, resume: 'avif encode' },
    cherche('avif encode', { resultats: trouves, extrait: 'Le décodage AVIF.' }),
    { genre: 'pense', ms: 5, resume: '' },
    page('caniuse.com', { titre: 'AVIF image format', extrait: 'Lu.' }),
    cherche('webp'),
  ]);
  assert.equal(groupes.length, 3);
  assert.equal(groupes[1].requete, 'avif encode');
  assert.deepEqual(groupes[1].pages.map(p => [p.site, Boolean(p.resultat)]), [['web.dev', true], ['caniuse.com', true], ['caniuse.com', false]]);
  assert.equal(groupes[1].pages[1].extrait, 'Le décodage AVIF.');
  assert.equal(repliDuGroupe(groupes[1]), '2 sites · avif encode');
  assert.equal(repliDuGroupe(groupes[2]), 'Aucun résultat · webp');
  assert.equal(repliDuGroupe(groupesDePages([cherche('x', { erreur: 'Web search rate limited (HTTP 429)' })])[0]), 'Limite gratuite d’Exa atteinte · x');
  assert.equal(repliDuGroupe(groupes[0]), 'avant.test');
  assert.equal(resumeDit({ ...cherche('avif encode', { resultats: trouves }), nombre: 1 }), '2 sites · avif encode');
});

test('(étape 2) chaque refus d’Exa se dit en quelques mots', () => {
  assert.equal(raisonDite('Web search rate limited (HTTP 429)'), 'Limite gratuite d’Exa atteinte');
  assert.equal(raisonDite('Web search rate limited: You’ve hit Exa’s free MCP rate limit.'), 'Limite gratuite d’Exa atteinte');
  assert.equal(raisonDite('Web search authentication failed (HTTP 401)'), 'Exa refuse cette connexion');
  assert.equal(raisonDite('Web search request failed (HTTP 403)'), 'Exa refuse cette connexion');
  assert.equal(raisonDite('Web search request failed (HTTP 502)'), 'Exa a répondu 502');
  assert.equal(raisonDite('Web search failed: the search service answered in an unexpected form (tool web_search_exa not found)'), 'Le service de recherche a changé : Moodix doit être mis à jour');
  assert.equal(raisonDite('Web search failed: Free tier limit reached'), 'Exa n’a pas pu chercher');
  assert.equal(raisonDite('web_search_exa request timed out'), 'Exa n’a pas répondu à temps');
  assert.equal(raisonDite('Unable to search the web: dns error'), 'Exa injoignable');
  assert.equal(raisonDite('the user did not allow this websearch call (search). Do not retry it unchanged.'), 'Refusée par vous');
});

test('(étape 2) le bloc d’une recherche : « Cherche » et la requête, « Recherche par Exa… » ; ses résultats sans icône ; replié « 2 sites · requête »', async () => {
  const demandees = [];
  const bloc = blocDePages({ node, icon, icone: site => (demandees.push(site), Promise.resolve(`blob:${site}`)) });
  const groupe = etapes => groupesDePages(etapes)[0];
  let g = groupe([{ ...cherche('avif encode', { finie: false }), enCours: true }]);
  bloc.dire({ pages: g.pages, enCours: true, requete: g.requete, recherche: g.recherche });
  let p = parties(bloc);
  assert.equal(p.verbe.textContent, 'Cherche');
  assert.equal(p.cible.textContent, 'avif encode');
  assert.equal(p.cible.dataset.tip, 'Recherche par Exa · avif encode');
  assert.equal(p.titre.textContent, 'Recherche par Exa…');
  assert.equal(p.chargement.hidden, false);
  assert.deepEqual(p.rangee.children, []);
  g = groupe([cherche('avif encode', { resultats: trouves, extrait: 'Le décodage AVIF.' })]);
  bloc.dire({ pages: g.pages, enCours: true, requete: g.requete, recherche: g.recherche });
  p = parties(bloc);
  assert.deepEqual(noms(p.rangee), ['caniuse.com', 'web.dev']);
  assert.equal(p.titre.textContent, 'AVIF image format');
  assert.equal(p.chargement.hidden, true);
  assert.deepEqual(p.texte.children.map(e => e.textContent), ['Le décodage AVIF.']);
  await attendre();
  // Un simple résultat n'a pas d'icône : rien n'est demandé.
  assert.deepEqual(demandees, []);
  bloc.dire({ pages: g.pages, requete: g.requete, recherche: g.recherche });
  p = parties(bloc);
  assert.equal(p.cible.textContent, '2 sites · avif encode');
  assert.equal(p.corps.hidden, true);
  // Refusée par la limite gratuite d'Exa : sa cause, ce que vous pouvez faire (le lien vers la clé), puis l'erreur exacte.
  let ouvert = 0;
  const refusee = blocDePages({ node, icon, ouvrirExa: () => ouvert++ });
  const exacte = 'Web search rate limited: You’ve hit Exa’s free MCP rate limit. Create a free Exa account…';
  g = groupe([cherche('x', { erreur: exacte })]);
  refusee.dire({ pages: g.pages, enCours: true, requete: g.requete, recherche: g.recherche });
  p = parties(refusee);
  assert.equal(p.titre.textContent, 'Limite gratuite d’Exa atteinte');
  assert.ok(p.cadre.classList.contains('is-failed'));
  const [action, erreur] = p.texte.children;
  assert.equal(action.className, 'web-page-action');
  assert.deepEqual(action.children.map(e => [e.tag, e.textContent]), [
    ['span', 'Ajoutez une clé d’Exa gratuite dans '],
    ['button', 'Paramètres › Cloud'],
    ['span', '.'],
  ]);
  action.children[1].onclick();
  assert.equal(ouvert, 1);
  assert.deepEqual([erreur.className, erreur.textContent], ['web-page-error', exacte]);
  assert.equal(p.chargement.hidden, true);
  // Un autre refus : sa raison et l'erreur exacte, sans lien.
  const autre = blocDePages({ node, icon });
  g = groupe([cherche('x', { erreur: 'Web search request failed (HTTP 403)' })]);
  autre.dire({ pages: g.pages, requete: g.requete, recherche: g.recherche });
  p = parties(autre);
  assert.equal(p.titre.textContent, 'Exa refuse cette connexion');
  assert.deepEqual(p.texte.children.map(e => e.className), ['web-page-error']);
});

test('(étape 2) dans la frise, la recherche et les pages lues ensuite font un seul bloc, sans carte', () => {
  const places = [];
  const suite = frise({ node, icon, now: () => 0, every: () => () => {}, placer: element => places.push(element) });
  suite.montrer([], cherche('avif encode', { finie: false }));
  assert.equal(places.length, 1);
  assert.equal(suite.carte.hidden, true);
  const lue = { genre: 'lit', ms: 5, resume: 'https://caniuse.com/avif', web: { adresse: 'https://caniuse.com/avif', site: 'caniuse.com' } };
  suite.montrer([cherche('avif encode', { resultats: trouves })], lue);
  assert.equal(places.length, 1);
  assert.equal(parties(suite.pages()[0]).verbe.textContent, 'Cherche');
  suite.finir([cherche('avif encode', { resultats: trouves }), { ...lue, web: { ...lue.web, titre: 'AVIF image format' } }]);
  assert.equal(parties(suite.pages()[0]).cible.textContent, '2 sites · avif encode');
  // Arrêtée sans ses étapes : la ligne repliée dit ce qui avait été trouvé.
  const arretee = frise({ node, icon, now: () => 0, every: () => () => {}, placer: () => {} });
  arretee.montrer([cherche('avif', { resultats: trouves })], lue);
  arretee.finir([]);
  assert.equal(parties(arretee.pages()[0]).cible.textContent, '2 sites · avif');
});

test('(21/12) le texte d’une page se lit à l’écran : un lien par son texte, sans adresse, ni crochets, ni entités', () => {
  // La ligne de la capture de Léo (une page de DuckDuckGo lue par Moodix AI).
  const ligne =
    '[GitHub - gefydev/spotifust: Lightweight Spotify client built from ...](https://duckduckgo.com/l/?uddg=https%3A%2F%2Fgithub.com%2Fgefydev%2Fspotifust&amp;rut=01f0553389)';
  assert.deepEqual(enLigne(ligne), [{ texte: 'GitHub - gefydev/spotifust: Lightweight Spotify client built from ...' }]);
  assert.deepEqual(enLigne('Voir [Rust](https://en.wikipedia.org/wiki/Rust_(programming_language) "Rust – English") et Tom &amp; Jerry.'), [
    { texte: 'Voir Rust et Tom & Jerry.' },
  ]);
  assert.deepEqual(enLigne('Le **client** appelle `canvas.toBlob()` puis \\<b\\>.'), [
    { texte: 'Le client appelle ' },
    { texte: 'canvas.toBlob()', code: true },
    { texte: ' puis <b>.' },
  ]);
  assert.deepEqual(enLigne('![logo](/i.png) a * b * c'), [{ texte: 'logo a * b * c' }]);
  // Une liste : un élément par ligne.
  assert.deepEqual(blocsDuTexte('- [un](https://a.test/)\n- deux\nsuite'), [
    { texte: '• [un](https://a.test/)', element: true },
    { texte: '• deux', element: true },
    { texte: 'suite' },
  ]);
  // Dans le cadre : le texte seul, le code en police fixe ; les titres gardent leur forme.
  const bloc = blocDePages({ node, icon });
  bloc.dire({ pages: [lue('html.duckduckgo.com', 'spotify client', `## ${ligne}\n\nAvec \`cargo\` &amp; Rust.`)] });
  const { texte } = parties(bloc);
  assert.equal(texte.children[0].className, 'web-page-heading');
  assert.equal(texte.children[0].textContent, 'GitHub - gefydev/spotifust: Lightweight Spotify client built from ...');
  assert.deepEqual(texte.children[1].children.map(e => [e.tag, e.className, e.textContent]), [
    ['span', '', 'Avec '],
    ['code', 'web-page-mono', 'cargo'],
    ['span', '', ' & Rust.'],
  ]);
});
