/** Le bilan d'un tour de Moodix, sous sa réponse (public/bilan.mjs ; maquette « Moodix 2 », MdFin). */
import assert from 'node:assert/strict';
import test from 'node:test';
import { bilanDuTour, bilanLu, pied, vitesseDite } from '../public/bilan.mjs';

class Element {
  constructor(tag = '', className = '', text = '') {
    Object.assign(this, { tag, className, textContent: text, children: [], attributes: {}, hidden: false });
  }
  append(...items) {
    this.children.push(...items);
  }
  setAttribute(name, value) {
    this.attributes[name] = String(value);
  }
}
const node = (...args) => new Element(...args);
function monter() {
  const ligne = pied({ node, icon: nom => node('svg', 'i-' + nom) }),
    [temps, vitesses] = ligne.element.children,
    [lus, ecrits] = vitesses.children;
  return { ligne, temps, vitesses, lus, ecrits };
}

test('une vitesse se dit comme la maquette : « 1 760 », « 58 »', () => {
  assert.equal(vitesseDite(58), '58');
  assert.equal(vitesseDite(1760).replace(/\s/g, ' '), '1 760');
  assert.equal(vitesseDite(60.6), '61');
});

test('un bilan ne dit que ce que le serveur sait ; rien, il n’y a pas de bilan', () => {
  assert.deepEqual(bilanLu({ ms: 72000, lus: 1760, ecrits: 58 }), { ms: 72000, lus: 1760, ecrits: 58 });
  assert.deepEqual(bilanLu({ ms: 4000 }), { ms: 4000, lus: null, ecrits: null });
  assert.deepEqual(bilanLu({ ms: -1, lus: 'vite', ecrits: 58 }), { ms: null, lus: null, ecrits: 58 });
  for (const rien of [null, undefined, {}, { ms: 'x' }, 'non']) assert.equal(bilanLu(rien), null);
});

test('sous la réponse : son temps à gauche, les vitesses du modèle à droite, chacune avec sa flèche et sa bulle', () => {
  const { ligne, temps, vitesses, lus, ecrits } = monter();
  assert.equal(ligne.element.className, 'turn-foot');
  assert.equal(ligne.element.hidden, true, 'rien avant la fin du tour');
  ligne.montrer({ ms: 72000, lus: 1760, ecrits: 58 });
  assert.equal(ligne.element.hidden, false);
  assert.equal(temps.textContent, '1 min 12');
  assert.equal(lus.attributes['data-way'], 'in');
  assert.equal(lus.attributes['data-tip'], 'Tokens d’entrée par seconde');
  assert.equal(lus.children[0].className, 'i-arrow');
  assert.equal(lus.children[1].textContent.replace(/\s/g, ' '), '1 760');
  assert.equal(ecrits.attributes['data-way'], 'out');
  assert.equal(ecrits.attributes['data-tip'], 'Tokens de sortie par seconde');
  assert.equal(ecrits.children[1].textContent, '58');
  assert.ok(!temps.hidden && !vitesses.hidden && !lus.hidden && !ecrits.hidden);
});

test('un service qui ne dit pas ses vitesses n’a que son temps ; un tour repris, que ses vitesses ; sans bilan, pas de ligne', () => {
  const { ligne, temps, vitesses, lus, ecrits } = monter();
  ligne.montrer({ ms: 4200 });
  assert.equal(temps.textContent, '4 s');
  assert.equal(vitesses.hidden, true);
  // Seule la vitesse d'écriture est dite : l'autre n'est pas montrée, jamais « 0 ».
  ligne.montrer({ ecrits: 61 });
  assert.equal(temps.hidden, true);
  assert.ok(!vitesses.hidden && lus.hidden && !ecrits.hidden);
  assert.equal(ecrits.children[1].textContent, '61');
  // Une conversation d'avant, ou un tour sans rien de su.
  ligne.montrer(undefined);
  assert.equal(ligne.element.hidden, true);
  ligne.montrer({ ms: 300 });
  assert.equal(temps.textContent, '< 1 s');
  assert.ok(!ligne.element.hidden && !temps.hidden);
});

test('le bilan d’un tour relu : celui de son dernier message de Moodix, avant le message suivant de l’utilisateur', () => {
  const messages = [
    { role: 'user', content: 'Un phare.' },
    { role: 'assistant', content: '', tool_calls: [{}] },
    { role: 'tool', content: '{}' },
    { role: 'assistant', content: 'Voilà.', bilan: { ms: 72000, lus: 1760, ecrits: 58 } },
    { role: 'user', content: 'Merci.' },
    { role: 'assistant', content: 'Avec plaisir.', bilan: { ms: 900 } },
    { role: 'user', content: 'Encore.' },
    { role: 'assistant', content: 'Sans bilan.' },
  ];
  assert.deepEqual(bilanDuTour(messages, 1), { ms: 72000, lus: 1760, ecrits: 58 });
  assert.deepEqual(bilanDuTour(messages, 5), { ms: 900 });
  assert.equal(bilanDuTour(messages, 7), null);
});
