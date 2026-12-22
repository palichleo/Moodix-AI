/** Les chapitres d'une conversation (public/chat/chapitres.mjs ; comportement fixé le 20/12). */
import assert from 'node:assert/strict';
import test from 'node:test';
import { chapitres, debutDit, dernierEntre, espacement } from '../public/chat/chapitres.mjs';

class Element {
  constructor(tag = '', className = '', text = '') {
    Object.assign(this, { tag, className, textContent: text, children: [], attributes: {}, dataset: {}, style: { setProperty: (k, v) => (this.style[k] = v) }, hidden: false });
    Object.assign(this, { listeners: {}, rect: { top: 0, left: 0, width: 0, height: 0 }, scrollTop: 0, clientHeight: 0 });
  }
  get classList() {
    const self = this;
    return {
      add: name => self.classList.toggle(name, true),
      remove: name => self.classList.toggle(name, false),
      contains: name => self.className.split(/\s+/).includes(name),
      toggle(name, on) {
        const names = new Set(self.className.split(/\s+/).filter(Boolean));
        if (on ?? !names.has(name)) names.add(name);
        else names.delete(name);
        self.className = [...names].join(' ');
      },
    };
  }
  append(...items) {
    this.children.push(...items);
  }
  replaceChildren(...items) {
    this.children = items;
  }
  setAttribute(name, value) {
    this.attributes[name] = String(value);
  }
  removeAttribute(name) {
    delete this.attributes[name];
  }
  addEventListener(type, listener) {
    this.listeners[type] = listener;
  }
  getBoundingClientRect() {
    return this.rect;
  }
  querySelector(selector) {
    return selector === '.message-body' ? (this.children.find(child => child.className === 'message-body') ?? null) : null;
  }
  querySelectorAll(selector) {
    assert.equal(selector, ':scope > .message.user');
    return this.children.filter(child => child.className === 'message user');
  }
  scrollTo(where) {
    this.scrolled = where;
  }
}
const node = (...args) => new Element(...args);

/** Une conversation de `textes`, chaque échange 400 px plus bas que le précédent, dans une zone de 600 px. */
function monter(textes, { gauche = 200, calme = false } = {}) {
  const zone = node('main', 'chat-area'),
    messages = node('div', 'messages');
  zone.rect = { top: 56, left: 0, width: 1200, height: 600 };
  zone.clientHeight = 600;
  messages.rect = { top: 56, left: gauche, width: 760, height: 0 };
  textes.forEach((texte, rang) => {
    const article = node('article', 'message user'),
      reponse = node('article', 'message assistant');
    article.append(node('div', 'message-body', texte));
    // Sa place, la zone défilée de `zone.scrollTop`.
    Object.defineProperty(article, 'rect', { get: () => ({ top: 56 + rang * 400 - zone.scrollTop, left: gauche, width: 760, height: 40 }) });
    messages.append(article, reponse);
  });
  // Un délai qui passe aussitôt : le suivi est fait avant que le délai ne soit noté (0 : plus rien n'attend).
  const view = { setTimeout: run => (run(), 0) };
  const colonne = chapitres({ node, zone, messages, view, calme: () => calme });
  return { colonne, zone, messages, traits: () => colonne.element.children };
}

test('le début d’un message, sur une ligne, 80 caractères au plus', () => {
  assert.equal(debutDit('  Un phare\n\nau crépuscule. '), 'Un phare au crépuscule.');
  assert.equal(debutDit('a'.repeat(100)).length, 80);
  assert.ok(debutDit('a'.repeat(100)).endsWith('…'));
  assert.equal(debutDit(undefined), '');
});

test('(21/12) le dernier échange entré dans la zone : le dernier commencé au-dessus du bas de la zone', () => {
  assert.equal(dernierEntre([0, 400, 800], 13), 0);
  assert.equal(dernierEntre([0, 400, 800], 588), 1);
  assert.equal(dernierEntre([0, 400, 800], 5000), 2);
  assert.equal(dernierEntre([100, 400], 13), 0, 'au-dessus du premier : le premier');
});

test('les traits se resserrent avant de défiler : 8 px entre eux au plus, 2 au moins', () => {
  assert.deepEqual(espacement(5, 568), { ecart: 8, defile: false });
  assert.deepEqual(espacement(100, 568), { ecart: 3, defile: false });
  assert.deepEqual(espacement(300, 568), { ecart: 2, defile: true });
});

test('un trait par échange, le dernier entré dans la zone choisi ; aucune colonne avant deux échanges', () => {
  const seul = monter(['Un seul message.']);
  assert.equal(seul.colonne.element.hidden, true);
  const { colonne, traits } = monter(['Fais-moi un phare.', 'Plus sombre.', 'Merci !']);
  assert.equal(colonne.element.tag, 'nav');
  assert.equal(colonne.element.attributes['aria-label'], 'Chapitres');
  assert.equal(colonne.element.hidden, false);
  assert.equal(traits().length, 3);
  assert.ok(traits().every(trait => trait.tag === 'button' && trait.type === 'button'));
  assert.deepEqual(traits().map(trait => trait.dataset.tip), ['Fais-moi un phare.', 'Plus sombre.', 'Merci !']);
  assert.equal(traits()[1].attributes['aria-label'], 'Échange 2 : Plus sombre.');
  // La zone (600 px) montre le premier et le deuxième : le deuxième est le dernier entré.
  assert.deepEqual(traits().map(trait => trait.classList.contains('is-current')), [false, true, false]);
  assert.equal(traits()[1].attributes['aria-current'], 'true');
  // À 28 px du bord gauche de la zone, à sa hauteur moins 16 px en haut et en bas.
  assert.deepEqual([colonne.element.style.left, colonne.element.style.top, colonne.element.style.height], ['28px', '72px', '568px']);
  assert.equal(colonne.element.style['--chapter-gap'], '8px');
});

test('il suit le défilement ; un clic amène son échange en haut de la zone, sans glisser avec le mouvement réduit', () => {
  const { zone, traits } = monter(['Un.', 'Deux.', 'Trois.']);
  zone.scrollTop = 420;
  zone.listeners.scroll();
  assert.deepEqual(traits().map(trait => trait.classList.contains('is-current')), [false, false, true]);
  assert.equal(traits()[1].attributes['aria-current'], undefined);
  zone.scrollTop = 0;
  zone.listeners.scroll();
  traits()[2].onclick();
  assert.deepEqual(zone.scrolled, { top: 788, behavior: 'smooth' });
  // Le trait cliqué reste choisi pendant que la zone défile vers lui, même si un échange plus bas entre dans la zone.
  traits()[0].onclick();
  zone.listeners.scroll();
  assert.deepEqual(traits().map(trait => trait.classList.contains('is-current')), [true, false, false]);
  // L'utilisateur fait défiler lui-même : la règle reprend.
  zone.listeners.wheel();
  assert.deepEqual(traits().map(trait => trait.classList.contains('is-current')), [false, true, false]);
  const calme = monter(['Un.', 'Deux.'], { calme: true });
  calme.traits()[1].onclick();
  assert.equal(calme.zone.scrolled.behavior, 'instant');
});

test('sans la place à gauche de la conversation, pas de colonne ; avec beaucoup d’échanges, elle défile dans son bloc', () => {
  const etroit = monter(['Un.', 'Deux.'], { gauche: 40 });
  assert.equal(etroit.colonne.element.hidden, true);
  const long = monter(Array.from({ length: 300 }, (_, rang) => `Message ${rang + 1}.`));
  assert.equal(long.colonne.element.classList.contains('is-scrolling'), true);
  assert.equal(long.colonne.element.style.height, '568px', 'jamais plus haute que la zone');
  assert.equal(long.colonne.element.style['--chapter-gap'], '2px');
});
