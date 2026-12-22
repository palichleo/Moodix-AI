/** Le carré ambre d'une création ratée, dans l'onglet et dans le panneau des projets (public/barre-onglets.mjs). */
import assert from 'node:assert/strict';
import test from 'node:test';
import { setupTabs } from '../public/barre-onglets.mjs';

class Element {
  constructor(tag, className = '', text = '') {
    Object.assign(this, { tag, className, textContent: text, children: [], dataset: {}, style: {}, scrollWidth: 0, clientWidth: 0 });
    this.classList = { toggle() {}, add() {}, remove() {}, contains: () => false };
  }
  append(...children) {
    this.children.push(...children);
  }
  replaceChildren(...children) {
    this.children = children;
  }
  contains(other) {
    return this === other || this.children.some(child => child.contains?.(other));
  }
  insertAdjacentHTML() {}
  querySelector() {
    return null;
  }
  getBoundingClientRect() {
    return { left: 0, right: 0, width: 0 };
  }
  setAttribute() {}
  addEventListener() {}
  scrollIntoView() {}
}
const attendre = () => new Promise(resolve => setTimeout(resolve, 0));
function laBarre({ historyItems = [], ouverte = null, derniere, garde = new Map() } = {}) {
  const state = { historyItems, conversationId: ouverte, projectId: 'inbox', messages: [] },
    places = new Map(),
    stockage = { getItem: cle => garde.get(cle) ?? null, setItem: (cle, valeur) => garde.set(cle, valeur) },
    barre = setupTabs({
      $: id => places.get(id) ?? places.set(id, new Element('div')).get(id),
      state,
      node: (...args) => new Element(...args),
      ouvrir: async id => void (state.conversationId = id),
      commencer: async () => {},
      derniere,
      stockage,
    });
  // Ce que montrent l'onglet et le panneau des projets (la même fonction) : « ambre », « ivoire » ou rien.
  const carre = id => {
    const point = barre.sortieDe(id).children.find(enfant => enfant.className?.startsWith('bar-tab-dot'));
    return !point ? '' : point.className.includes('is-failed') ? 'ambre' : 'ivoire';
  };
  return { state, barre, carre, garde };
}
const enCours = { id: 'j1', state: 'running', conversationId: 'a' };

test('une création ratée dans un autre onglet : ambre, d’après ce que le serveur dit d’elle une fois finie', async () => {
  for (const [vue, attendu] of [
    [{ id: 'j1', state: 'error' }, 'ambre'],
    // Arrêtée par l'utilisateur, faite, faite puis suivie d'une erreur, ou une autre création : jamais ambre.
    [{ id: 'j1', state: 'cancelled' }, 'ivoire'],
    [{ id: 'j1', state: 'done', record: {} }, 'ivoire'],
    [{ id: 'j1', state: 'error', record: {} }, 'ivoire'],
    [{ id: 'j2', state: 'error' }, 'ivoire'],
    [null, 'ivoire'],
  ]) {
    const { barre, carre } = laBarre({ historyItems: [{ id: 'a' }, { id: 'b' }], ouverte: 'b', derniere: async () => vue });
    barre.statut({ toolJob: enCours });
    // (Finie : l'état du serveur ne dit plus rien d'elle.)
    barre.statut({ toolJob: null });
    await attendre();
    assert.equal(carre('a'), attendu, JSON.stringify(vue));
  }
});

test('ratée pendant que la page n’était pas là : la liste le dit ; vue une fois, l’ambre s’en va et ne revient pas', async () => {
  const garde = new Map(),
    historyItems = [{ id: 'a', echec: 'appel-1' }, { id: 'b', echec: null }],
    un = laBarre({ historyItems, garde });
  assert.equal(un.carre('a'), 'ambre');
  assert.equal(un.carre('b'), '');
  un.state.conversationId = 'a';
  un.barre.sync();
  assert.equal(un.carre('a'), '');
  // La page rechargée ensuite : déjà vu. Une autre création y rate : de nouveau.
  const deux = laBarre({ historyItems, garde, ouverte: 'b' });
  assert.equal(deux.carre('a'), '');
  deux.barre.echec('a', 'appel-2');
  assert.equal(deux.carre('a'), 'ambre');
  deux.barre.echec('a', null);
  assert.equal(deux.carre('a'), '');
  // Dans la conversation ouverte, l'échec est sous les yeux.
  deux.barre.echec('b', 'appel-3');
  assert.equal(deux.carre('b'), '');
  assert.equal(laBarre({ historyItems, garde }).carre('b'), '');
});
