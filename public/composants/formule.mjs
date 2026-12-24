/**
 * Une formule, dessinée par KaTeX (public/vendor/katex) à la place de son code, que markdown.mjs a posé dans la page
 * (`.formule` ; `.seule` : elle a sa ligne ; `.en-suspens` : pas finie). KaTeX ne se charge qu'à la première. Fausse, elle montre
 * son code tel quel, sa raison dans une bulle.
 */
const KATEX = '/vendor/katex/katex.min',
  /** Les polices de presque toutes les formules : prêtes avant le premier dessin, elles ne le font pas bouger ensuite. */
  POLICES = ['1em KaTeX_Main', 'italic 1em KaTeX_Math', '1em KaTeX_Size1', '1em KaTeX_Size2'],
  /** Ce qu'une formule peut demander, au plus : une taille (en « em »), des commandes qui s'appellent. */
  BORNES = { maxSize: 20, maxExpand: 1000 },
  /** Sans endroit où se couper sur tant de signes, une formule dans une phrase défile dans sa place. */
  LARGE = 24,
  GARDEES = 600;

let katex = null,
  chargement = null;
/** Les formules arrivées pendant que KaTeX se charge : `{ places, quandTard }`. */
let enAttente = [];
/** Chaque formule déjà dessinée, à recopier : une réponse qui s'écrit se remet en forme à chaque mot, et rien ne s'y refait. */
const dessins = new Map();

function feuille(adresse) {
  return new Promise((fini, rate) => {
    const lien = Object.assign(document.createElement('link'), { rel: 'stylesheet', href: adresse, onload: fini, onerror: () => rate(new Error(adresse)) });
    document.head.append(lien);
  });
}
async function charger() {
  await Promise.all([feuille(`${KATEX}.css`), import(new URL(`..${KATEX}.js`, import.meta.url).href)]);
  await Promise.all(POLICES.map(police => document.fonts.load(police))).catch(() => {});
  return globalThis.katex;
}

/** Ce que le code d'une formule a autour de lui : ses bornes, et le point qui la suit. */
function sansBornes(source) {
  const deux = /^(?:\$\$|\\[([])/.test(source) ? 2 : 1,
    fin = deux === 2 ? source.lastIndexOf(source.startsWith('$$') ? '$$' : source[1] === '(' ? '\\)' : '\\]') : source.length - 1;
  return [source.slice(deux, fin), source.slice(fin + deux)];
}
/**
 * Ce que les modèles écrivent et que KaTeX, seul, montrerait autrement qu'on ne le lit :
 * - « 3,14 » : il met un blanc après une virgule, parce qu'elle sépare. Elle n'en a pas dans un nombre seul ; dans une parenthèse,
 *   un crochet, un ensemble ou un indice, elle sépare (« f(1,2) », « [0,1] »), sauf dans « + 0,05 » ;
 * - « 2*3 » : entre deux nombres, l'étoile est une multiplication. Ailleurs (« f*g », « a^* »), elle reste une étoile.
 */
function commeOnLesLit(tex) {
  const ouverts = [];
  let commande = '';
  return tex.replace(/\\(?:[a-zA-Z]+|.)|[()[\]{}]|(?<=\d)\s*\*\s*(?=\d)|(?<![\d.,])\d+,\d+(?![\d.]*,|\d*\.\d)/gs, (trouve, ici) => {
    const avant = commande;
    commande = trouve;
    if (trouve.includes('*')) return ouverts.includes('mots') || trouve[0] === '\\' ? trouve : '\\times ';
    if (/^\d/.test(trouve)) {
      const devant = tex.slice(0, ici).trimEnd(),
        colle = /[\](]$|\[$/.test(devant) || /^\s*[\])[]/.test(tex.slice(ici + trouve.length)),
        taux = trouve.startsWith('0,') && /(?:[-+*/=<>]|\\(?:times|cdot|approx|leq?|geq?))$/.test(devant);
      return (ouverts.at(-1) !== '(' && !colle) || taux ? trouve.replace(',', '{,}') : trouve;
    }
    if (/^(?:[([]|\\\{)$/.test(trouve)) ouverts.push('(');
    else if (trouve === '{') ouverts.push(tex[ici - 1] === '_' ? '(' : /^\\(?:text|mbox|operatorname|tag|label)/.test(avant) ? 'mots' : '{');
    else if (/^(?:[)\]}]|\\\})$/.test(trouve)) ouverts.pop();
    return trouve;
  });
}
/** Ce que KaTeX reçoit : la formule sans ses bornes, avec le point de sa phrase. */
export function enTex(source) {
  const [tex, point] = sansBornes(source);
  return commeOnLesLit(tex) + (point ? `\\text{${point}}` : '');
}

/** Pourquoi une formule ne se dessine pas, en une phrase. */
export function raisonDite(erreur) {
  const dite = erreur?.rawMessage ?? '';
  const inconnue = dite.match(/^Undefined control sequence: (\\\S+)/)?.[1];
  if (inconnue) return `Commande inconnue : ${inconnue}`;
  if (erreur?.refusee) return `Commande refusée : ${erreur.refusee}`;
  if (/got 'EOF'|Unexpected end of input/.test(dite)) return 'Formule inachevée.';
  if (erreur instanceof RangeError || /^Too many expansions/.test(dite)) return 'Formule trop longue.';
  return 'Formule mal écrite.';
}

/** Ces commandes écrivent dans la console du navigateur. */
const BAVARDES = /\\(?:(?:err)?message|show)(?![a-zA-Z])/;
/**
 * La formule dessinée dans `modele`, par l'arbre de KaTeX : `katex.render` pose la largeur de quelques traits (une flèche, une grande
 * accolade) par un attribut « style », que la règle de sécurité de la page refuse. Elle se pose ici par le script.
 */
function tracer(tex, options, modele) {
  const arbre = katex.__renderToDomTree(tex, options),
    alleger = noeud => {
      const { attributes, children } = noeud;
      if (attributes?.style) {
        attributes['data-trait'] = attributes.style.replace(/^width:/, '');
        delete attributes.style;
      }
      for (const enfant of children ?? []) alleger(enfant);
    };
  alleger(arbre);
  modele.append(arbre.toNode());
  for (const trait of modele.querySelectorAll('[data-trait]')) {
    // (Ce que lit un lecteur d'écran n'a pas de largeur à lui.)
    if (trait.nodeName === 'svg') trait.style.width = trait.getAttribute('data-trait');
    trait.removeAttribute('data-trait');
  }
}

function dessinDe(source, seule) {
  const cle = (seule ? '= ' : '') + source;
  let dessin = dessins.get(cle);
  if (dessin) return dessin;
  const modele = document.createElement('span');
  let refusee = '';
  dessin = { traces: null, raison: '', large: false };
  try {
    refusee = source.match(BAVARDES)?.[0] ?? '';
    if (!refusee)
      tracer(enTex(source), { ...BORNES, displayMode: seule, fleqn: true, throwOnError: true, strict: false, trust: ({ command }) => ((refusee ||= command), false) }, modele);
    if (refusee) throw Object.assign(new Error(refusee), { refusee });
    if (seule) {
      // À gauche, comme le texte : sans la marge ni le retrait de KaTeX.
      modele.firstElementChild.style.margin = '0px';
      modele.firstElementChild.firstElementChild.style.paddingLeft = '0px';
    } else dessin.large = [...modele.querySelectorAll('.katex-base')].some(un => un.textContent.length > LARGE);
    dessin.traces = [...modele.childNodes];
  } catch (erreur) {
    dessin.raison = raisonDite(erreur);
  }
  if (dessins.size >= GARDEES) dessins.delete(dessins.keys().next().value);
  dessins.set(cle, dessin);
  return dessin;
}

function dessiner(place) {
  const source = place.textContent,
    dessin = dessinDe(source, place.classList.contains('seule')),
    { traces, raison, large } = dessin;
  place.dataset.source = source;
  place.classList.remove('en-suspens');
  if (raison) {
    const code = document.createElement('code');
    code.textContent = source;
    code.dataset.tip = raison;
    place.classList.add('fausse');
    return place.replaceChildren(code);
  }
  if (large) place.classList.add('large');
  // Le premier va dans la page tel quel ; les suivants sont ses copies.
  place.replaceChildren(...(dessin.pose ? traces.map(un => un.cloneNode(true)) : traces));
  dessin.pose = true;
}

/**
 * Dessine les formules de `racine`, que markdown.mjs vient d'y poser. Tout de suite quand KaTeX est là ; sinon, leur place les
 * attend, puis `quandTard()` dit que leur taille a changé.
 */
export function dessinerLesFormules(racine, { quandTard = () => {} } = {}) {
  const toutes = [...racine.querySelectorAll('.formule')];
  if (!toutes.length) return;
  const places = toutes.filter(place => !place.classList.contains('en-suspens'));
  if (katex) return places.forEach(dessiner);
  for (const place of places) place.classList.add('en-suspens');
  enAttente.push({ places, quandTard });
  chargement ??= charger()
    .then(charge => {
      katex = charge;
      return dessiner;
    })
    // Sans lui, leur code se montre tel quel ; la réponse suivante l'essaie de nouveau.
    .catch(() => place => place.classList.remove('en-suspens'))
    .then(faire => {
      const attendues = enAttente;
      enAttente = [];
      chargement = null;
      for (const { places, quandTard } of attendues) {
        places.forEach(faire);
        if (places.length) quandTard();
      }
    });
}
