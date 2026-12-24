/**
 * Une petite page pour les essais : des éléments, leurs attributs, leurs gestes et les sélecteurs dont l'interface refaite
 * se sert (composants/, fenetre/). On y cherche et on y presse comme dans la vraie : par le nom, le rôle, le texte.
 */
const chaine = valeur => String(valeur ?? '');
const camel = nom => nom.replace(/-(\w)/g, (_, lettre) => lettre.toUpperCase());

class Element {
  constructor(balise) {
    Object.assign(this, { balise: balise.toLowerCase(), traits: new Map(), children: [], parentElement: null, style: {}, gestes: {}, value: '', scrollTop: 0, scrollLeft: 0, scrollWidth: 0, scrollHeight: 0, clientWidth: 0, clientHeight: 0, offsetWidth: 100, offsetLeft: 0 });
    this.dataset = new Proxy({}, {
      get: (_, nom) => this.traits.get('data-' + chaine(nom).replace(/[A-Z]/g, l => '-' + l.toLowerCase())),
      set: (_, nom, valeur) => (this.setAttribute('data-' + nom.replace(/[A-Z]/g, l => '-' + l.toLowerCase()), valeur), true),
      deleteProperty: (_, nom) => (this.traits.delete('data-' + nom), true),
      has: (_, nom) => this.traits.has('data-' + nom),
    });
    const noms = () => this.className.split(/\s+/).filter(Boolean);
    this.classList = {
      contains: nom => noms().includes(nom),
      add: (...ajoutes) => (this.className = [...new Set([...noms(), ...ajoutes])].join(' ')),
      remove: (...retires) => (this.className = noms().filter(nom => !retires.includes(nom)).join(' ')),
      toggle: (nom, oui = !noms().includes(nom)) => (this.classList[oui ? 'add' : 'remove'](nom), oui),
    };
  }
  // (Comme dans une page : l'attribut et la propriété disent la même chose.)
  get hidden() { return this.traits.has('hidden'); }
  set hidden(oui) { oui ? this.traits.set('hidden', '') : this.traits.delete('hidden'); }
  get disabled() { return this.traits.has('disabled'); }
  set disabled(oui) { oui ? this.traits.set('disabled', '') : this.traits.delete('disabled'); }
  get className() { return this.traits.get('class') ?? ''; }
  set className(valeur) { this.traits.set('class', valeur); }
  get id() { return this.traits.get('id') ?? ''; }
  set id(valeur) { this.traits.set('id', valeur); }
  get placeholder() { return this.traits.get('placeholder') ?? ''; }
  set placeholder(valeur) { this.traits.set('placeholder', valeur); }
  setAttribute(nom, valeur) { this.traits.set(nom, chaine(valeur)); }
  getAttribute(nom) { return this.traits.get(nom) ?? null; }
  hasAttribute(nom) { return this.traits.has(nom); }
  removeAttribute(nom) { this.traits.delete(nom); }
  toggleAttribute(nom, oui = !this.traits.has(nom)) { oui ? this.traits.set(nom, '') : this.traits.delete(nom); return oui; }
  get childNodes() { return this.children; }
  get previousElementSibling() {
    const freres = this.parentElement?.children ?? [];
    return freres.slice(0, freres.indexOf(this)).findLast(enfant => enfant instanceof Element) ?? null;
  }
  get parentNode() { return this.parentElement; }
  get lastElementChild() { return this.children.findLast(enfant => enfant instanceof Element) ?? null; }
  get isConnected() { return this === document.body || Boolean(this.parentElement?.isConnected); }
  get textContent() { return this.children.map(enfant => (typeof enfant === 'string' ? enfant : enfant.textContent)).join(''); }
  set textContent(texte) { this.replaceChildren(...(chaine(texte) ? [chaine(texte)] : [])); }
  append(...enfants) {
    for (const enfant of enfants) {
      if (enfant instanceof Element) { enfant.remove(); enfant.parentElement = this; }
      this.children.push(enfant instanceof Element ? enfant : chaine(enfant));
    }
  }
  prepend(...enfants) {
    const suite = this.children.splice(0);
    this.append(...enfants);
    this.children.push(...suite);
  }
  insertBefore(enfant, avant) {
    if (!avant) return this.append(enfant);
    enfant.remove();
    enfant.parentElement = this;
    this.children.splice(this.children.indexOf(avant), 0, enfant);
  }
  before(...enfants) { for (const enfant of enfants) this.parentElement.insertBefore(enfant, this); }
  replaceWith(autre) {
    this.parentElement.insertBefore(autre, this);
    this.remove();
  }
  replaceChildren(...enfants) {
    for (const enfant of this.children) if (enfant instanceof Element) enfant.parentElement = null;
    this.children = [];
    this.append(...enfants);
  }
  after(...enfants) {
    for (const enfant of enfants) enfant.remove?.();
    const parent = this.parentElement, suite = parent.children.slice(parent.children.indexOf(this) + 1);
    parent.children.length -= suite.length;
    parent.append(...enfants);
    parent.children.push(...suite);
  }
  remove() {
    if (!this.parentElement) return;
    this.parentElement.children = this.parentElement.children.filter(enfant => enfant !== this);
    this.parentElement = null;
  }
  tous() { return this.children.filter(enfant => enfant instanceof Element).flatMap(enfant => [enfant, ...enfant.tous()]); }
  contains(autre) { return autre === this || this.tous().includes(autre); }
  matches(selecteur) { return selecteur.split(',').some(un => suit(this, un.trim().split(/\s+/))); }
  closest(selecteur) { return this.matches(selecteur) ? this : (this.parentElement?.closest(selecteur) ?? null); }
  querySelectorAll(selecteur) { return this.tous().filter(element => element.matches(selecteur)); }
  querySelector(selecteur) { return this.querySelectorAll(selecteur)[0] ?? null; }
  getBoundingClientRect() { return { left: 0, top: 0, right: 100, bottom: 30, width: 100, height: 30 }; }
  addEventListener(nom, geste) { (this.gestes[nom] ??= new Set()).add(geste); }
  removeEventListener(nom, geste) { this.gestes[nom]?.delete(geste); }
  /** Un geste, qui remonte comme dans une page. */
  dire(nom, traits = {}) {
    const evenement = { type: nom, target: this, button: 0, preventDefault() { this.defaultPrevented = true; }, stopPropagation() { this.arrete = true; }, ...traits };
    for (let ici = this; ici && !evenement.arrete; ici = ici.parentElement) {
      ici['on' + nom]?.(evenement);
      for (const geste of [...(ici.gestes[nom] ?? [])]) geste(evenement);
    }
    return evenement;
  }
  click() { if (!this.disabled) this.dire('click'); }
  focus() {
    const avant = document.activeElement;
    if (avant === this) return;
    document.activeElement = this;
    avant?.onblur?.({});
  }
  select() {}
  setSelectionRange(debut, fin) { this.curseur = [debut, fin]; }
  setPointerCapture() {}
  scrollIntoView() {}
  getContext() { return null; }
  showPopover() { this.montre = true; }
  // (Un <dialog> : devant la page ; refermé, le clavier revient où il était, et la page l'apprend ensuite.)
  showModal() {
    this.setAttribute('open', '');
    this.avant = document.activeElement;
    this.querySelector('[autofocus]')?.focus();
  }
  close() {
    if (!this.hasAttribute('open')) return;
    this.removeAttribute('open');
    if (this.avant?.isConnected) this.avant.focus();
    queueMicrotask(() => this.dire('close'));
  }
  hidePopover() {
    for (const geste of [...(this.gestes.beforetoggle ?? [])]) geste({ newState: 'closed' });
    this.montre = false;
  }
}
/** Un élément suit-il cette suite de sélecteurs simples (« .a [b="c"] ») ? */
function suit(element, suite) {
  const dernier = suite.at(-1), simples = dernier.match(/^[\w-]+|\.[\w-]+|#[\w-]+|\[[\w-]+(?:="[^"]*")?\]|:popover-open|:focus-visible/g) ?? [];
  if (simples.join('') !== dernier) throw new Error('Sélecteur que la page d’essai ne connaît pas : ' + dernier);
  const oui = simples.every(un => {
    if (un[0] === '.') return element.classList.contains(un.slice(1));
    if (un[0] === '#') return element.id === un.slice(1);
    if (un === ':popover-open') return Boolean(element.montre);
    if (un === ':focus-visible') return element === document.activeElement;
    if (un[0] !== '[') return element.balise === un;
    const [, nom, valeur] = un.match(/^\[([\w-]+)(?:="([^"]*)")?\]$/);
    return element.hasAttribute(nom) && (valeur === undefined || element.getAttribute(nom) === valeur);
  });
  if (!oui || suite.length === 1) return oui;
  for (let ici = element.parentElement; ici; ici = ici.parentElement) if (suit(ici, suite.slice(0, -1))) return true;
  return false;
}

/** Pose la page le temps de l'essai `t` ; rend `$` (un élément par son identifiant, fait au besoin) et `passer(ms)`, l'heure qui avance. */
export function poserPage(t) {
  const avant = { document: globalThis.document, window: globalThis.window, matchMedia: globalThis.matchMedia, IntersectionObserver: globalThis.IntersectionObserver },
    corps = new Element('body'),
    $ = id => {
      let element = corps.querySelector('#' + id);
      if (!element) {
        element = new Element('div');
        element.id = id;
        corps.append(element);
      }
      return element;
    };
  globalThis.document = {
    body: corps, activeElement: corps, hidden: false,
    createElement: nom => new Element(nom),
    createElementNS: (_, nom) => new Element(nom),
    getElementById: id => corps.querySelector('#' + id),
    querySelectorAll: selecteur => corps.querySelectorAll(selecteur),
    querySelector: selecteur => corps.querySelector(selecteur),
    addEventListener() {}, removeEventListener() {},
  };
  // Ce qui vit (vivant/vif.mjs) regarde s'il se voit : ici, jamais, rien ne se dessine.
  Object.assign(globalThis, { matchMedia: () => ({ matches: true }), IntersectionObserver: class { observe() {} } });
  const { performance } = globalThis, heure = performance.now.bind(performance);
  let plus = 0;
  performance.now = () => heure() + plus;
  globalThis.window = { innerWidth: 1440, innerHeight: 900, addEventListener() {}, removeEventListener() {} };
  t.after(async () => {
    // Ce que l'essai a laissé en route finit dans sa page.
    await attendre(5);
    Object.assign(globalThis, avant);
    performance.now = heure;
  });
  return { $, corps, passer: ms => void (plus += ms) };
}
/** Le bouton dont le nom ou le texte est `nom`, dans `zone`. */
export const leBouton = (zone, nom) => zone.querySelectorAll('button').find(un => un.getAttribute('aria-label') === nom || un.textContent.trim() === nom);
/** Laisse finir ce qui attend. */
export const attendre = (delai = 0) => new Promise(suite => setTimeout(suite, delai));
