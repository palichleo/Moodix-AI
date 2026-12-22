// Une page de rien, pour les modules qui font leurs éléments (public/composants/) : ce qu'ils en demandent, pas plus.
export class Element {
  constructor(tag = 'div', className = '', text = '') {
    Object.assign(this, { tag, className, textContent: text, children: [], attributes: {}, dataset: {}, style: {}, value: '', disabled: false });
    const marques = (this.marks = new Set());
    this.classList = {
      toggle: (nom, mis) => (mis ? marques.add(nom) : marques.delete(nom)),
      add: nom => marques.add(nom),
    };
  }
  append(...items) {
    this.children.push(...items);
  }
  replaceChildren(...items) {
    this.children = items;
  }
  setAttribute(nom, valeur) {
    this.attributes[nom] = String(valeur);
  }
  getAttribute(nom) {
    return this.attributes[nom] ?? null;
  }
  removeAttribute(nom) {
    delete this.attributes[nom];
  }
  focus() {
    globalThis.document.activeElement = this;
  }
}

/** La page de ces essais, posée sur `globalThis.document` le temps de l'essai, et ses éléments par identifiant. */
export function fausseLaPage(t) {
  const avant = globalThis.document,
    nodes = new Map(),
    page = {
      activeElement: null,
      createElement: tag => new Element(tag),
      createElementNS: (_, tag) => new Element(tag),
    };
  globalThis.document = page;
  t.after(() => {
    globalThis.document = avant;
  });
  const $ = id => {
    if (!nodes.has(id)) nodes.set(id, new Element('div', id));
    return nodes.get(id);
  };
  /** Ce que dit un élément : ses mots, ou ceux de ses enfants. */
  const dit = element => element.textContent || element.children.map(dit).join('');
  return { page, $, node: (...args) => new Element(...args), dit };
}
