/** La fiche d'un membre fermée sur un nom refusé : le nom d'avant revient, le reste de ce qu'on y a écrit est gardé. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { setupDistribution } from '../public/distribution.mjs';

class Element {
  constructor(tag, className = '', text = '') {
    Object.assign(this, { tagName: tag.toUpperCase(), className, text, children: [], dataset: {}, style: {}, hidden: false });
    this.classList = { add() {}, remove() {}, toggle() {}, contains: () => false };
  }
  append(...items) {
    this.children.push(...items.filter(Boolean));
  }
  replaceChildren(...items) {
    this.children = items.filter(Boolean);
  }
  replaceWith() {}
  remove() {}
  before() {}
  focus() {}
  setAttribute() {}
  removeAttribute() {}
  addEventListener() {}
  querySelector(voulu) {
    return tous(this).find(un => un !== this && un.className.split(' ').includes(voulu.slice(1))) ?? null;
  }
}
const tous = racine => [racine, ...racine.children.flatMap(un => (un instanceof Element ? tous(un) : []))];
const tour = () => new Promise(fini => setTimeout(fini, 5));

/** Deux lieux au serveur, « Le phare » et « La digue » ; la fiche du phare ouverte dans la fenêtre de son image. */
async function ouverte(options = {}) {
  const membre = (id, name) => ({ id, kind: 'place', name, aliases: [], always: '', pictures: [], voice: null }),
    serveur = [membre('phare', 'Le phare'), membre('digue', 'La digue')],
    dits = [],
    envois = [],
    page = { projet: 'inbox' };
  const api = async (route, corps) => {
    if (route !== 'distribution/save') return { json: async () => ({ members: structuredClone(serveur) }) };
    envois.push(corps.project);
    await null;
    if (serveur.some(un => un.id !== corps.member.id && un.name === corps.member.name)) throw new Error(`« ${corps.member.name} » nomme déjà un autre membre.`);
    const rang = serveur.findIndex(un => un.id === corps.member.id);
    serveur[rang] = structuredClone(corps.member);
    return { json: async () => serveur[rang] };
  };
  const cast = setupDistribution({
    api,
    node: (tag, className, text) => new Element(tag, className, text),
    icon: nom => new Element('svg', nom),
    notice: mot => dits.push(mot),
    project: () => page.projet,
    runs: () => [],
    page: null,
    timers: { set: () => 1, clear() {} },
    ...options,
  });
  cast.projectChanged();
  await tour();
  const hote = new Element('div');
  cast.openSheet('phare', { host: hote });
  const champ = classe => hote.querySelector('.' + classe);
  const ecrire = (classe, texte) => {
    champ(classe).value = texte;
    champ(classe).oninput();
  };
  const boutons = () => tous(hote).filter(un => un.tagName === 'BUTTON');
  return { cast, boutons, serveur, dits, envois, page, champ, ecrire, nom: () => cast.members().find(un => un.id === 'phare').name };
}

test('un nom déjà pris, puis « Toujours » écrit et la fiche fermée : « Toujours » est gardé, le nom d’avant revient', async () => {
  const f = await ouverte();
  f.ecrire('cast-sheet-name', 'La digue');
  f.champ('cast-sheet-name').onblur();
  await tour();
  f.ecrire('cast-field-always', 'white lighthouse');
  f.champ('cast-field-always').onblur();
  await tour();
  f.cast.closeSheet();
  await tour();
  assert.deepEqual([f.serveur[0].name, f.serveur[0].always, f.nom()], ['Le phare', 'white lighthouse', 'Le phare']);
});

test('un nom déjà pris et la fiche fermée aussitôt : le refus est dit, la page ne garde pas ce nom', async () => {
  const f = await ouverte();
  f.ecrire('cast-sheet-name', 'La digue');
  f.champ('cast-sheet-name').onblur();
  f.cast.closeSheet();
  await tour();
  assert.deepEqual([f.nom(), f.dits], ['Le phare', ['« La digue » nomme déjà un autre membre.']]);
});

test('un autre projet choisi juste après avoir écrit : gardé dans le projet du membre', async () => {
  const f = await ouverte();
  f.ecrire('cast-field-always', 'white lighthouse');
  f.page.projet = 'autre';
  f.cast.projectChanged();
  await tour();
  assert.deepEqual([f.envois, f.serveur[0].always], [['inbox'], 'white lighthouse']);
});

test('ce qu’on écrit pour décrire un personnage reste quand la fiche se redessine et quand la création rate', async () => {
  let faite = null;
  const f = await ouverte({ create: async () => faite ?? Promise.reject(new Error('Mémoire vidéo insuffisante.')), bound: () => 'plan' }),
    presser = mot => f.boutons().find(un => un.children.some(enfant => enfant.text === mot)).onclick(),
    ecrit = () => f.champ('cast-describe-words')?.value;
  presser('La décrire');
  f.ecrire('cast-describe-words', 'An old lighthouse on a cliff');
  // Posé dans la prise réglée à gauche : toute la fiche est refaite.
  presser('Mettre dans la prise réglée');
  await tour();
  assert.equal(ecrit(), 'An old lighthouse on a cliff');
  presser('Créer l’image');
  await tour();
  assert.deepEqual([f.dits.at(-1), ecrit()], ['Mémoire vidéo insuffisante.', undefined]);
  presser('La décrire');
  assert.equal(ecrit(), 'An old lighthouse on a cliff');
  faite = { id: 'i1', conversationId: 'c1', mediaType: 'image', outputs: [{}] };
  presser('Créer l’image');
  await tour();
  assert.deepEqual(f.serveur[0].pictures, [{ conversationId: 'c1', runId: 'i1', output: 0 }]);
});
