/** Les messages en attente (public/arrivees.mjs ; 21/12) : la pastille « EN ATTENTE », Modifier, Retirer. */
import assert from 'node:assert/strict';
import test from 'node:test';
import { avecLeTexte, pastillesEnAttente, texteDe } from '../public/arrivees.mjs';

class Element {
  constructor(tag = '', className = '', text = '') {
    Object.assign(this, { tag, className, textContent: text, children: [], attributes: {}, hidden: false, disabled: false });
    Object.assign(this, { scrollHeight: 0, clientHeight: 0, title: '', type: '', onclick: null });
  }
  get classList() {
    const self = this;
    return {
      add: name => (self.className = [...new Set([...self.className.split(/\s+/).filter(Boolean), name])].join(' ')),
      remove: name => (self.className = self.className.split(/\s+/).filter(n => n && n !== name).join(' ')),
      contains: name => self.className.split(/\s+/).includes(name),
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
  getAttribute(name) {
    return this.attributes[name] ?? null;
  }
  querySelectorAll(selector) {
    const tous = [];
    const visiter = element => {
      for (const enfant of element.children ?? []) {
        if (enfant.tag === selector) tous.push(enfant);
        visiter(enfant);
      }
    };
    visiter(this);
    return tous;
  }
}
const node = (tag, className = '', text = '') => new Element(tag, className, text);
const boutons = racine => racine.querySelectorAll('button');
const ligneDe = racine => racine.children[0];

/** Un faux serveur : la boîte d'une conversation, et ce qui lui est demandé. */
function serveur(attendent = []) {
  const demandes = [];
  let boite = [...attendent];
  const api = async (chemin, corps) => {
    demandes.push([chemin, corps]);
    let rendu = {};
    if (chemin.startsWith('arrivees?')) rendu = { arrivees: boite.filter(a => chemin.endsWith(`=${a.conversationId}`)) };
    else if (chemin.endsWith('/modifier')) {
      const id = Number(chemin.split('/')[1]);
      boite = boite.map(a => (a.id === id ? { ...a, message: corps.message } : a));
      rendu = { arrivee: boite.find(a => a.id === id) };
    } else if (chemin.endsWith('/retirer')) boite = boite.filter(a => a.id !== Number(chemin.split('/')[1]));
    return { json: async () => rendu };
  };
  return { api, demandes, boite: () => boite };
}

const UNE = { id: 1, conversationId: 'c1', message: { role: 'user', content: "Ajoute aussi l'AVIF si c'est simple" } };
const DEUX = { id: 2, conversationId: 'c1', message: { role: 'user', content: 'Et le PNG.' } };
const AILLEURS = { id: 3, conversationId: 'c2', message: { role: 'user', content: 'Ailleurs.' } };
const attendre = () => new Promise(fin => setTimeout(fin, 0));

test('le texte d’un message en attente, et le même message modifié avec ses images gardées', () => {
  assert.equal(texteDe({ content: 'Bonjour' }), 'Bonjour');
  const image = { type: 'image_url', file: 'a.png' };
  const avec = { role: 'user', content: [{ type: 'text', text: 'Avant' }, image] };
  assert.equal(texteDe(avec), 'Avant');
  assert.deepEqual(avecLeTexte(avec, 'Après').content, [{ type: 'text', text: 'Après' }, image]);
  assert.deepEqual(avecLeTexte({ role: 'user', content: 'Avant' }, 'Après'), { role: 'user', content: 'Après' });
});

test('interrompue, ses messages en attente reviennent à la saisie, dans l’ordre ; un retrait refusé les laisse en attente', async () => {
  const racine = node('div'),
    { api, demandes, boite } = serveur([UNE, DEUX, AILLEURS]),
    dits = [];
  let refuse = 2;
  const pastilles = pastillesEnAttente({
    racine,
    node,
    api: async (chemin, corps) => {
      if (chemin === `arrivees/${refuse}/retirer`) throw new Error('Le serveur ne répond pas.');
      return api(chemin, corps);
    },
    montree: id => id === 'c1',
    notice: texte => dits.push(texte),
  });
  await pastilles.charger('c1');
  await pastilles.charger('c2');
  pastilles.ajouter({ id: 'tour-9', conversationId: 'c1', message: { role: 'user', content: 'Déjà lancé.' } });
  // Le second n'est pas retiré : le premier seul revient, l'autre attend encore, au serveur comme à l'écran.
  assert.deepEqual(await pastilles.rendre('c1'), [UNE.message]);
  assert.deepEqual(dits, ['Le serveur ne répond pas.']);
  assert.deepEqual(boite().map(a => a.id), [2, 3]);
  assert.deepEqual(pastilles.de('c1').map(a => a.id), [2, 'tour-9']);
  refuse = null;
  assert.deepEqual(await pastilles.rendre('c1'), [DEUX.message]);
  assert.deepEqual(boite().map(a => a.id), [3], 'l’autre conversation garde le sien');
  // Rien n'attend : rien n'est demandé.
  const avant = demandes.length;
  assert.deepEqual(await pastilles.rendre('c1'), []);
  assert.equal(demandes.length, avant);
});

test('la pastille dit EN ATTENTE, le texte entier dans sa bulle, Modifier et Retirer, pour la conversation montrée', async () => {
  const racine = node('div');
  const { api } = serveur([UNE, AILLEURS]);
  let montree = 'c1';
  const pastilles = pastillesEnAttente({ racine, node, api, montree: id => id === montree });
  assert.equal(racine.hidden, true);
  await pastilles.charger('c1');
  await pastilles.charger('c2');
  assert.equal(racine.hidden, false);
  assert.equal(racine.children.length, 1);
  const [etiquette, texte] = ligneDe(racine).children;
  assert.equal(etiquette.textContent, 'EN ATTENTE');
  assert.equal(texte.textContent, "Ajoute aussi l'AVIF si c'est simple");
  // Sa bulle ne le redit que coupé (wholeWhenCut) : pas de titre posé d'avance.
  assert.equal(texte.title, '');
  assert.deepEqual(
    boutons(racine).map(b => [b.attributes['aria-label'], b.title]),
    [
      ['Modifier', 'Modifier'],
      ['Retirer', 'Retirer'],
    ],
  );
  // Une autre conversation à l'écran : la sienne.
  montree = 'c2';
  pastilles.suivre();
  assert.equal(ligneDe(racine).children[1].textContent, 'Ailleurs.');
  montree = 'c3';
  pastilles.suivre();
  assert.equal(racine.hidden, true);
});

test('Modifier change le texte sur place, Entrée le garde au serveur, Échap annule', async () => {
  const racine = node('div');
  const { api, demandes } = serveur([UNE]);
  const pastilles = pastillesEnAttente({ racine, node, api });
  await pastilles.charger('c1');
  boutons(racine)[0].onclick();
  let champ = ligneDe(racine).children[1];
  assert.equal(champ.tag, 'input');
  assert.equal(champ.value, "Ajoute aussi l'AVIF si c'est simple");
  champ.onkeydown({ key: 'Escape', preventDefault() {} });
  assert.equal(ligneDe(racine).children[1].tag, 'span');
  boutons(racine)[0].onclick();
  champ = ligneDe(racine).children[1];
  champ.onkeydown({ key: 'Enter', preventDefault() {} });
  await attendre();
  await attendre();
  assert.deepEqual(demandes.at(-1), [
    'arrivees/1/modifier',
    { conversationId: 'c1', message: { role: 'user', content: "Ajoute aussi l'AVIF si c'est simple" } },
  ]);
  boutons(racine)[0].onclick();
  champ = ligneDe(racine).children[1];
  champ.value = 'Ajoute le WebP.';
  champ.onkeydown({ key: 'Enter', preventDefault() {} });
  await attendre();
  await attendre();
  assert.equal(ligneDe(racine).children[1].textContent, 'Ajoute le WebP.');
});

test('Retirer l’enlève au serveur ; un refus est dit et la pastille reste', async () => {
  const racine = node('div');
  const dits = [];
  const { api, boite } = serveur([UNE, DEUX]);
  const pastilles = pastillesEnAttente({ racine, node, api, notice: dit => dits.push(dit) });
  await pastilles.charger('c1');
  boutons(racine)[1].onclick();
  await attendre();
  await attendre();
  assert.deepEqual(
    boite().map(a => a.id),
    [2],
  );
  assert.equal(racine.children.length, 1);
  // Parti entre-temps : le serveur le refuse, la page le dit, et la pastille reste.
  const refuse = pastillesEnAttente({
    racine: node('div'),
    node,
    api: async chemin => {
      if (chemin.startsWith('arrivees?')) return { json: async () => ({ arrivees: [DEUX] }) };
      throw new Error('Ce message est déjà parti à Moodix AI.');
    },
    notice: dit => dits.push(dit),
  });
  await refuse.charger('c1');
  refuse.partis([]);
  const autre = node('div');
  const seconde = pastillesEnAttente({
    racine: autre,
    node,
    api: async chemin => {
      if (chemin.startsWith('arrivees?')) return { json: async () => ({ arrivees: [DEUX] }) };
      throw new Error('Ce message est déjà parti à Moodix AI.');
    },
    notice: dit => dits.push(dit),
  });
  await seconde.charger('c1');
  boutons(autre)[1].onclick();
  await attendre();
  await attendre();
  assert.deepEqual(dits, ['Ce message est déjà parti à Moodix AI.']);
  assert.equal(seconde.de('c1').length, 1);
  assert.equal(autre.children.length, 1);
  assert.ok(boutons(autre).every(b => !b.disabled));
});

test('partis au modèle, ils quittent la pastille, dans l’ordre où ils ont été écrits', async () => {
  const racine = node('div');
  const { api } = serveur([UNE, DEUX, AILLEURS]);
  const pastilles = pastillesEnAttente({ racine, node, api });
  await pastilles.charger('c1');
  pastilles.ajouter({ id: 4, conversationId: 'c1', message: { role: 'user', content: 'Encore.' } });
  pastilles.ajouter({ id: 4, conversationId: 'c1', message: { role: 'user', content: 'Encore.' } });
  assert.equal(racine.children.length, 3);
  assert.deepEqual(
    pastilles.partis([2]).map(a => a.id),
    [2],
  );
  assert.deepEqual(
    pastilles.tousPartis('c1').map(a => a.id),
    [1, 4],
  );
  assert.equal(racine.hidden, true);
});
