/**
 * Au bout de la ligne de « MOODIX » (public/bilan.mjs) : les vitesses du modèle pendant qu'il répond, puis le temps de
 * la réponse à leur place (corrigé par Léo le 20/12).
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { bilanDuTour, bilanLu, cote, vitesseDite, vitessesLues } from '../public/bilan.mjs';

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
  const bout = cote({ node, icon: nom => node('svg', 'i-' + nom) }),
    [lus, ecrits, temps] = bout.element.children;
  const dit = () =>
    bout.element.hidden
      ? null
      : bout.element.children
          .filter(part => !part.hidden)
          .map(part => (part === temps ? temps.textContent : part.children[1].textContent).replace(/\s/g, ' '));
  return { bout, lus, ecrits, temps, dit };
}
const timings = (lus, ecrits) => ({ prompt_n: 880, prompt_per_second: lus, predicted_n: 29, predicted_per_second: ecrits });

test('une vitesse se dit comme la maquette : « 1 760 », « 58 »', () => {
  assert.equal(vitesseDite(58), '58');
  assert.equal(vitesseDite(1760).replace(/\s/g, ' '), '1 760');
  assert.equal(vitesseDite(60.6), '61');
});

test('ce que disent un morceau du moteur et un bilan : seulement ce qui est su', () => {
  assert.deepEqual(vitessesLues(timings(1759.9, 58.2)), { lus: 1759.9, ecrits: 58.2 });
  assert.deepEqual(vitessesLues({ prompt_per_second: 0, predicted_per_second: 61 }), { lus: null, ecrits: 61 });
  for (const rien of [null, undefined, {}, { prompt_per_second: 'vite' }, { predicted_per_second: -1 }]) assert.equal(vitessesLues(rien), null);
  assert.equal(bilanLu({ ms: 42000 }), 42000);
  // Un bilan d'une version d'avant, avec les vitesses : son temps seul.
  assert.equal(bilanLu({ ms: 42000, lus: 3200, ecrits: 73 }), 42000);
  for (const rien of [null, undefined, {}, { ms: 'x' }, { ms: -1 }, { lus: 3200 }]) assert.equal(bilanLu(rien), null);
});

test('pendant la réponse, les vitesses du modèle, chacune avec sa flèche et sa bulle ; la réponse finie, son temps à leur place', () => {
  const { bout, lus, ecrits, temps, dit } = monter();
  assert.equal(bout.element.className, 'turn-side');
  assert.equal(dit(), null, 'rien avant le premier morceau qui les dit');
  assert.equal(lus.attributes['data-way'], 'in');
  assert.equal(lus.attributes['data-tip'], 'Tokens d’entrée par seconde');
  assert.equal(lus.children[0].className, 'i-arrow');
  assert.equal(ecrits.attributes['data-way'], 'out');
  assert.equal(ecrits.attributes['data-tip'], 'Tokens de sortie par seconde');
  bout.vitesses(timings(3200.4, 70));
  assert.deepEqual(dit(), ['3 200', '70']);
  // Chaque morceau les redit ; une qu'il ne dit pas garde la dernière.
  bout.vitesses({ predicted_per_second: 73.2 });
  assert.deepEqual(dit(), ['3 200', '73']);
  // La réponse finie : son temps seul, et plus jamais une vitesse.
  bout.montrer({ ms: 42000 });
  assert.deepEqual(dit(), ['42 s']);
  assert.ok(lus.hidden && ecrits.hidden && !temps.hidden);
  bout.vitesses(timings(1, 1));
  assert.deepEqual(dit(), ['42 s']);
});

test('un service qui ne dit pas ses vitesses n’a rien pendant la réponse ; sans bilan, rien à la fin', () => {
  const { bout, dit } = monter();
  bout.vitesses(undefined);
  bout.vitesses({});
  assert.equal(dit(), null);
  bout.montrer({ ms: 72000 });
  assert.deepEqual(dit(), ['1 min 12']);
  // Une conversation d'avant, ou un tour repris après un arrêt du serveur : rien.
  const autre = monter();
  autre.bout.vitesses(timings(100, 10));
  autre.bout.montrer(undefined);
  assert.equal(autre.dit(), null);
});

test('le bilan d’un tour relu : celui de son dernier message de Moodix, avant le message suivant de l’utilisateur', () => {
  const messages = [
    { role: 'user', content: 'Un phare.' },
    { role: 'assistant', content: '', tool_calls: [{}] },
    { role: 'tool', content: '{}' },
    { role: 'assistant', content: 'Voilà.', bilan: { ms: 72000 } },
    { role: 'user', content: 'Merci.' },
    { role: 'assistant', content: 'Avec plaisir.', bilan: { ms: 900 } },
    { role: 'user', content: 'Encore.' },
    { role: 'assistant', content: 'Sans bilan.' },
  ];
  assert.deepEqual(bilanDuTour(messages, 1), { ms: 72000 });
  assert.deepEqual(bilanDuTour(messages, 5), { ms: 900 });
  assert.equal(bilanDuTour(messages, 7), null);
});
