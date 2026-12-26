/**
 * Les formules d'une réponse : lues dans le texte du modèle (public/formules.mjs, par public/markdown.mjs), puis dessinées par
 * KaTeX (public/composants/formule.mjs). Avant, « 2*3*3 » se lisait « 233 », et les barres comme les « _ » disparaissaient.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { markdownToHtml } from '../public/markdown.mjs';
import { quoteText } from '../public/copy.mjs';

const rendre = html => html.replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&quot;', '"').replaceAll('&#39;', "'").replaceAll('&amp;', '&');
/** Les formules d'un texte mis en forme : leur code, tel que le modèle l'a écrit ; « seule » devant celle qui a sa ligne. */
const formules = (texte, options) =>
  [...markdownToHtml(texte, options).matchAll(/<span class="formule([^"]*)">([^<]*)<\/span>/g)].map(([, sorte, code]) => (sorte ? sorte.trim() + ' ' : '') + rendre(code));
/** Le texte sans ses formules. */
const autour = (texte, options) => rendre(markdownToHtml(texte, options).replace(/<span class="formule[^"]*">[^<]*<\/span>/g, '§').replace(/<[^>]+>/g, ''));

test('les quatre écritures d’une formule gardent leur code entier', () => {
  for (const code of ['$2*3*3 - 5*3 = 0$', '$x_{1} + x_{2}$', '$\\frac{-b \\pm \\sqrt{\\Delta}}{2a}$', '\\( u_{n+1} = 2u_{n} + 3 \\)', '$|x| < 3$', '$a \\_ b$', '$~x~$', '$n$', '$AB$', '$AB + CD$', '$-1$'])
    assert.deepEqual(formules(`On a ${code} donc oui.`), [code], code);
  for (const code of ['$$\\Delta = b^2 - 4ac$$', '\\[ x_{1} = \\frac{5 - 7}{4} \\]', '$$\na\n= b\n- c\n$$', '\\[\n\\begin{pmatrix} 1 & 2 \\\\ 3 & 4 \\end{pmatrix}\n\\]', '$$\n\nx = 2\n\n$$', '$$\\begin{aligned}\nx &= 1 \\\\[4pt]\ny &= 2\n\\end{aligned}$$'])
    assert.deepEqual(formules(`Voici :\n\n${code}\n\nVoilà.`), ['seule ' + code], code);
  for (const suite of ['ième terme', 'e terme', 'ième', '-ième', 'th term']) assert.deepEqual(formules(`Le $n$${suite}`), ['$n$'], suite);
  // Écrite dans la phrase, elle a sa ligne quand même, avec le point qui la suit.
  assert.deepEqual(formules('Le discriminant vaut $$\\Delta = 49$$. Donc'), ['seule $$\\Delta = 49$$.']);
  assert.equal(autour('Le discriminant vaut $$\\Delta = 49$$. Donc'), 'Le discriminant vaut § Donc');
});

test('une formule va partout où va le texte : gras, titre, liste, citation, tableau', () => {
  assert.equal(markdownToHtml('**Soit $a*b*c$ et $x_1$**'), '<p><strong>Soit <span class="formule">$a*b*c$</span> et <span class="formule">$x_1$</span></strong></p>');
  assert.match(markdownToHtml('## Calcul de $x_1$'), /<h2>Calcul de <span class="formule">\$x_1\$<\/span><\/h2>/);
  assert.match(markdownToHtml('- $a_1$\n- $b_1$'), /<li><span class="formule">\$a_1\$<\/span><\/li><li>/);
  // Ses lignes ne sont ni une liste, ni un titre, ni une citation.
  assert.equal(markdownToHtml('1. On pose\n   $$\n   x\n   = 2\n   $$\n2. Puis').match(/<li>/g).length, 2);
  assert.deepEqual(formules('> On a\n> $$\n> x = 2\n> $$\n> donc.'), ['seule $$\nx = 2\n$$']);
  const tableau = markdownToHtml('| Cas | Valeur |\n| --- | --- |\n| $|x| = 1$ | \\(a|b\\) |\n| b | 2 |');
  assert.equal(tableau.match(/<td>/g).length, 4);
  assert.match(tableau, /<td><span class="formule">\$\|x\| = 1\$<\/span><\/td><td><span class="formule">\\\(a\|b\\\)<\/span><\/td>/);
});

test('ce qui n’est pas une formule reste tel quel', () => {
  for (const [texte, montre] of [
    ['Il coûte 5 $ et 10 $.'],
    ['Entre 5$ et 10$ par mois, ou 5$/mois et 10$/mois.'],
    ['It costs $5 and $10, or $5-$10, US$5 and US$6.'],
    ['Il coûte $5 (soit 4,50 €) ou 5$'],
    ['$5 ou 10$'],
    ['Mets $HOME/$USER et $PATH dans la commande.'],
    ['Un \\$ tout seul, puis \\$5 et \\$6.', 'Un $ tout seul, puis $5 et $6.'],
    ['Un $ perdu, et un $x sans fin.'],
    ['Une note \\[1\\] et une case \\[x\\] cochée.', 'Une note [1] et une case [x] cochée.'],
    ['C:\\Program Files\\(x86)\\Axolithe', 'C:\\Program Files(x86)\\Axolithe'],
    ['Une parenthèse \\( qui ne se ferme pas.', 'Une parenthèse ( qui ne se ferme pas.'],
    ['Un premier $a\n\net un second b$ paragraphe.', 'Un premier $aet un second b$ paragraphe.'],
    ['$$ $$ et \\(\\)', '$$ $$ et ()'],
  ]) {
    assert.deepEqual(formules(texte), [], texte);
    assert.equal(autour(texte), montre ?? texte);
  }
});

test('dans du code, un lien ou un chemin, rien n’est une formule', () => {
  for (const texte of ['Tape `echo $HOME$` ici', '```sh\necho $a$ \\(b\\)\n$$\nx\n$$\n```', '- pas\n  ```\n  $x$\n  ```', '> ```\n> $x$\n> ```', '~~~\n$x$', '`` `$x$` ``'])
    assert.deepEqual(formules(texte), [], texte);
  assert.match(markdownToHtml('```\n$x_1$ \\(a\\)\n```'), /<code>\$x_1\$ \\\(a\\\)<\/code>/);
  // Une citation finie ferme le code qu'elle avait ouvert.
  assert.deepEqual(formules('> ```\n> $a$\n\nPuis $b$.'), ['$b$']);
  assert.match(markdownToHtml('[voir](https://exemple.org/?a=$x$)'), /href="https:\/\/exemple\.org\/\?a=\$x\$"/);
  // Un accent grave perdu n'emporte pas les formules qui suivent.
  assert.deepEqual(formules('Un ` perdu puis $x$.'), ['$x$']);
});

test('pendant que le modèle écrit : jamais le code d’une formule pas finie, et tout le reste à sa place', () => {
  const vivante = { vivante: true },
    texte = 'On a $\\frac{a}{b}$ puis\n\n$$\n\\Delta = b^2\n$$\n\net \\(x_1\\), \\[ y \\] enfin 3 $ et `$c$`.';
  let faites = 0;
  for (let fin = 1; fin <= texte.length; fin++) {
    const debut = texte.slice(0, fin),
      mots = autour(debut, vivante);
    assert.doesNotMatch(mots.replaceAll('`', '').replace(/\$c\$?/, ''), /\\|frac|Delta|_1|\$(?! ?(?:et?\b|$))/, JSON.stringify(debut));
    const ici = formules(debut, vivante).filter(une => !/en-suspens/.test(une)).length;
    assert.ok(ici >= faites, `une formule finie s’en va : ${JSON.stringify(debut)}`);
    faites = ici;
  }
  assert.equal(faites, 4);
  // Sa place est gardée, sans son code.
  assert.equal(markdownToHtml('Soit $\\frac{a', vivante), '<p>Soit <span class="formule en-suspens"></span></p>');
  assert.equal(markdownToHtml('Soit\n\n$$\nx = ', vivante), '<p>Soit</p><p><span class="formule seule en-suspens"></span></p>');
  // Un prix n'est pas pris pour une formule qui commence, au-delà d'un mot ; un code ouvert non plus.
  assert.equal(autour('Il coûte $5 par mois et', vivante), 'Il coûte $5 par mois et');
  assert.equal(autour('Tape `echo $HOME', vivante), 'Tape `echo $HOME');
  // La réponse finie : le code jamais refermé se montre, tel qu'il a été écrit.
  assert.equal(autour('Soit $$\\frac{a'), 'Soit $$\\frac{a');
});

test('une formule sans fin ne ralentit pas le texte', () => {
  const debut = performance.now();
  markdownToHtml('$x '.repeat(20_000) + '\\( \\[ $$ '.repeat(5_000));
  assert.ok(performance.now() - debut < 1500, `${Math.round(performance.now() - debut)} ms`);
});

test('« Copier la réponse » rend le code de la formule, une fois', () => {
  const texte = mots => ({ nodeType: 3, textContent: mots, childNodes: [] }),
    element = (tagName, enfants, plus = {}) => ({ nodeType: 1, tagName, childNodes: enfants, textContent: enfants.map(un => un.textContent).join(''), matches: () => false, dataset: {}, ...plus }),
    formule = element('SPAN', [texte('Δ=49'), texte('\\Delta = 49'), texte('Δ=49')], { matches: quoi => quoi === '.formule', dataset: { source: '$\\Delta = 49$' } });
  assert.equal(quoteText(element('P', [texte('Il vaut '), formule, texte('.')])).trim(), 'Il vaut $\\Delta = 49$.');
});

// ---------- KaTeX, et la page qui le reçoit
const { dessinerLesFormules, enTex, raisonDite } = existsSync(new URL('../public/composants/formule.mjs', import.meta.url)) ? await import('../public/composants/formule.mjs') : {};

test('ce que KaTeX reçoit : la formule sans ses bornes, « 3,14 » et « 2*3 » comme on les lit', () => {
  for (const [source, tex] of [
    ['$x^2$', 'x^2'],
    ['$$ x $$', ' x '],
    ['\\( x \\)', ' x '],
    ['$$\\Delta = 49$$.', '\\Delta = 49\\text{.}'],
    // Un nombre à virgule.
    ['$\\pi \\approx 3,14$', '\\pi \\approx 3{,}14'],
    ['$\\frac{3,5}{2}$', '\\frac{3{,}5}{2}'],
    ['$10^{-2,5}$', '10^{-2{,}5}'],
    ['$1500 \\times (1 + 0,032)^{22}$', '1500 \\times (1 + 0{,}032)^{22}'],
    ['$f(\\frac{3,5}{2})$', 'f(\\frac{3{,}5}{2})'],
    // Une étoile entre deux nombres multiplie ; une convolution, un dual gardent la leur, comme un texte.
    ['$2*3*3 - 5 * 3$', '2\\times 3\\times 3 - 5\\times 3'],
    ...['$f*g$', '$a^*$', '$2*x$', '$\\mathbb{R}^*$', '$\\text{2*3}$', '$\\operatorname{s2*3}(x)$'].map(une => [une, une.slice(1, -1)]),
    // Une liste, un couple, un intervalle, un indice : leur virgule sépare.
    ...['$f(1, 2)$', '$f(1,2)$', '$[0, 1]$', '$[0,1]$', '$]0,1[$', '$\\{1,2,3\\}$', '$a_{1,2}$', '$i = 1,2,3$', '$i = 1,2,\\dots,n$', '$(0,5)$', '$x_1,x_2$'].map(une => [une, une.slice(1, -1)]),
  ])
    assert.equal(enTex(source), tex, source);
});

/** Le peu de page que KaTeX demande : de quoi garder ce qu'il dessine, sans rien calculer. */
class Noeud {
  constructor(nom) {
    Object.assign(this, { nodeName: nom, tagName: nom.toUpperCase(), nodeType: 1, childNodes: [], attributs: {}, style: {}, dataset: {}, className: '' });
  }
  get classList() {
    const lire = () => new Set(this.className.split(' ').filter(Boolean)),
      ecrire = noms => (this.className = [...noms].join(' '));
    return { contains: nom => lire().has(nom), add: (...noms) => ecrire(new Set([...lire(), ...noms])), remove: nom => ecrire([...lire()].filter(un => un !== nom)) };
  }
  get children() {
    return this.childNodes.filter(un => un.nodeType === 1);
  }
  get firstElementChild() {
    return this.children[0] ?? null;
  }
  get textContent() {
    return this.childNodes.map(un => un.textContent).join('');
  }
  set textContent(texte) {
    this.childNodes = texte ? [{ nodeType: 3, textContent: texte }] : [];
  }
  setAttribute(nom, valeur) {
    this.attributs[nom] = String(valeur);
  }
  getAttribute(nom) {
    return this.attributs[nom] ?? null;
  }
  removeAttribute(nom) {
    delete this.attributs[nom];
  }
  appendChild(un) {
    this.childNodes.push(...(un.nodeName === '#fragment' ? un.childNodes : [un]));
    return un;
  }
  append(...tous) {
    for (const un of tous) this.appendChild(typeof un === 'string' ? { nodeType: 3, textContent: un } : un);
  }
  replaceChildren(...tous) {
    this.childNodes = [];
    this.append(...tous);
  }
  cloneNode() {
    const copie = new Noeud(this.nodeName);
    Object.assign(copie, { className: this.className, style: { ...this.style }, attributs: { ...this.attributs }, childNodes: this.childNodes.map(un => un.cloneNode?.(true) ?? { ...un }) });
    return copie;
  }
  tous() {
    return this.children.flatMap(un => [un, ...un.tous()]);
  }
  querySelectorAll(quoi) {
    if (quoi === '[data-trait]') return this.tous().filter(un => un.getAttribute('data-trait') !== null);
    const noms = quoi.split('.').filter(Boolean);
    return this.tous().filter(un => noms.every(nom => un.classList.contains(nom)));
  }
}
/** Une page de rien, où les formules `sources` attendent d'être dessinées. */
function page(t, sources) {
  const avant = [globalThis.document, globalThis.self, globalThis.console.warn],
    plaintes = [],
    appels = { feuilles: 0, polices: [] },
    racine = new Noeud('div');
  globalThis.self = globalThis;
  globalThis.console.warn = (...mots) => plaintes.push(mots.join(' '));
  globalThis.document = {
    compatMode: 'CSS1Compat',
    createElement: nom => new Noeud(nom),
    createElementNS: (_, nom) => new Noeud(nom),
    createDocumentFragment: () => new Noeud('#fragment'),
    createTextNode: texte => ({ nodeType: 3, textContent: texte }),
    head: { append: feuille => (appels.feuilles++, queueMicrotask(() => feuille.onload())) },
    fonts: { load: async police => void appels.polices.push(police) },
  };
  t.after(() => ([globalThis.document, globalThis.self, globalThis.console.warn] = avant));
  for (const source of sources) {
    const place = new Noeud('span');
    place.className = /^(\$\$|\\\[)/.test(source) ? 'formule seule' : 'formule';
    place.textContent = source;
    racine.append(place);
  }
  return { racine, plaintes, appels, places: racine.children };
}
/** KaTeX chargé pour de bon, quelle que soit la machine : le même fichier que la page, puis ce qui l’attendait. */
const charge = async () => {
  await import('../public/vendor/katex/katex.min.js');
  for (let tour = 0; tour < 5; tour++) await new Promise(setImmediate);
};

test('KaTeX se charge à la première formule, une seule fois ; en attendant, son code ne se voit pas', async t => {
  const { racine, places, plaintes, appels } = page(t, ['$x^2$', '$$\\frac{a}{b}$$']);
  let tard = 0;
  dessinerLesFormules(new Noeud('div'));
  assert.equal(appels.feuilles, 0, 'aucune formule : rien ne se charge');
  dessinerLesFormules(racine, { quandTard: () => tard++ });
  assert.ok(places.every(place => place.classList.contains('en-suspens')));
  await charge();
  assert.deepEqual([appels.feuilles, tard], [1, 1]);
  for (const [place, source] of [[places[0], '$x^2$'], [places[1], '$$\\frac{a}{b}$$']]) {
    assert.equal(place.dataset.source, source);
    assert.ok(!place.classList.contains('en-suspens'));
    // Ce qu'un lecteur d'écran lit (MathML), et le dessin, qu'il ne lit pas.
    assert.equal(place.querySelectorAll('.katex-mathml').length, 1);
    assert.equal(place.querySelectorAll('.katex-html')[0].attributs['aria-hidden'], 'true');
  }
  // Alignée à gauche, sans la marge de KaTeX.
  assert.deepEqual([places[1].firstElementChild.style.margin, places[1].firstElementChild.firstElementChild.style.paddingLeft], ['0px', '0px']);
  // Chargé, il dessine tout de suite, et plus personne n'est prévenu.
  const suite = page(t, ['$y$']);
  dessinerLesFormules(suite.racine, { quandTard: () => tard++ });
  assert.equal(suite.places[0].querySelectorAll('.katex').length, 1);
  assert.deepEqual([suite.appels.feuilles, tard, plaintes, suite.plaintes], [0, 1, [], []]);
});

test('le dessin gardé n’est jamais celui de la page : il retiendrait la conversation quittée', async t => {
  const premiere = page(t, ['$q_7$']);
  dessinerLesFormules(premiere.racine);
  await charge();
  premiere.places[0].firstElementChild.className = 'de la page';
  const suite = page(t, ['$q_7$']);
  dessinerLesFormules(suite.racine);
  assert.equal(suite.places[0].firstElementChild.className, 'katex');
});

test('fausse, elle montre son code intact et sa raison ; les autres ne sont pas touchées', async t => {
  const fausses = { '$\\foo{x}$': 'Commande inconnue : \\foo', '$\\frac{a}{b$': 'Formule inachevée', '$$\\begin{truc} a \\end{truc}$$': 'Formule mal écrite', '$x^2^3$': 'Formule mal écrite' },
    { racine, places } = page(t, [...Object.keys(fausses), '$x$']);
  dessinerLesFormules(racine);
  await charge();
  for (const [rang, [source, raison]] of Object.entries(fausses).entries()) {
    const place = places[rang];
    assert.ok(place.classList.contains('fausse'), source);
    assert.equal(place.textContent, source);
    assert.ok(place.firstElementChild.dataset.tip.startsWith(raison), place.firstElementChild.dataset.tip);
  }
  assert.equal(places.at(-1).querySelectorAll('.katex').length, 1);
  assert.equal(raisonDite({ rawMessage: 'autre chose' }), 'Formule mal écrite.');
});

test('rien de dangereux ne sort d’une formule, et aucune ne tourne sans fin', async t => {
  const refusees = ['$\\href{javascript:alert(1)}{x}$', '$\\url{https://exemple.org}$', '$\\includegraphics{https://exemple.org/a.png}$', '$\\htmlClass{pris}{x}$', '$\\htmlStyle{position:fixed}{x}$', '$\\htmlData{a=b}{x}$', '$\\def\\a{\\a\\a}\\a$', '$\\errmessage{x} y$', '$\\message{x} y$', '$' + '{'.repeat(20_000) + 'x' + '}'.repeat(20_000) + '$'],
    { racine, places, plaintes } = page(t, [...refusees, '$\\rule{9999em}{9999em}$', '$\\text{prix en €, été, 日本}$', '$é + €$']),
    debut = performance.now();
  dessinerLesFormules(racine);
  await charge();
  assert.ok(performance.now() - debut < 3000);
  for (const [rang, source] of refusees.entries()) {
    assert.ok(places[rang].classList.contains('fausse'), source.slice(0, 60));
    assert.equal(places[rang].textContent, source);
  }
  assert.ok(racine.tous().every(un => !['A', 'IMG', 'SCRIPT', 'IFRAME'].includes(un.tagName)));
  // Une taille démesurée est ramenée à une taille raisonnable.
  const tailles = places[refusees.length].tous().flatMap(un => Object.values(un.style)).map(parseFloat).filter(Number.isFinite);
  assert.ok(Math.max(...tailles) <= 30, String(Math.max(...tailles)));
  assert.deepEqual(plaintes, []);
});

test('aucun attribut « style » : la page les refuse, et le dirait dans la console', async t => {
  const { racine, places } = page(t, ['$\\vec{u}$', '$$\\begin{cases} x \\\\ y \\\\ z \\\\ t \\end{cases}$$', '$\\pmb{x}$', '$\\fcolorbox{red}{white}{x}$', '$\\sqrt{x}$']);
  dessinerLesFormules(racine);
  await charge();
  assert.ok(places.every(place => place.querySelectorAll('.katex').length === 1));
  assert.deepEqual(racine.tous().filter(un => un.getAttribute('style') !== null || un.getAttribute('data-trait') !== null), []);
  // La flèche garde sa largeur, posée par le script.
  assert.equal(places[0].tous().find(un => un.nodeName === 'svg').style.width, '0.471em');
});

test('KaTeX tient dans la page : chaque fichier posé sert, sa licence et celle de ses polices sont à côté', () => {
  const dossier = new URL('../public/vendor/katex/', import.meta.url),
    lire = nom => readFileSync(new URL(nom, dossier), 'utf8'),
    poses = readdirSync(dossier, { recursive: true }).map(nom => String(nom).replaceAll('\\', '/')).filter(nom => nom !== 'fonts').sort(),
    polices = [...new Set([...lire('katex.min.css').matchAll(/fonts\/[\w-]+\.woff2/g)].map(([nom]) => nom))];
  assert.equal(polices.length, 20);
  assert.deepEqual(poses, ['fonts/OFL-KaTeX.txt', 'katex.LICENSE', 'katex.min.css', 'katex.min.js', ...polices].sort());
  assert.match(lire('katex.LICENSE'), /MIT License/);
  assert.match(lire('fonts/OFL-KaTeX.txt'), /Design Science[\s\S]*SIL OPEN FONT LICENSE Version 1\.1/);
  // Rien de lui n'est demandé à l'ouverture d'Axolithe.
  for (const nom of ['index.html', 'style/style.css', 'app.js', 'markdown.mjs']) assert.doesNotMatch(readFileSync(new URL('../public/' + nom, import.meta.url), 'utf8'), /vendor\/katex/, nom);
});
