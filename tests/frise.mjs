/** La frise d'un tour de Moodix (public/frise.mjs ; maquette « Moodix 2 », MdCreation et MdFin). */
import assert from 'node:assert/strict';
import test from 'node:test';
import { bulle, dureeDite, etapesDuTour, frise, regroupees } from '../public/frise.mjs';

class Element {
  constructor(tag = '', className = '') {
    Object.assign(this, { tag, className, children: [], attributes: {}, style: {}, hidden: false });
  }
  replaceChildren(...items) {
    this.children = items;
  }
  setAttribute(name, value) {
    this.attributes[name] = String(value);
  }
}
const node = (...args) => new Element(...args);
/** Une frise avec son horloge : `horloge.a` en ms, `horloge.battre()` la seconde qui passe. */
function monter() {
  const horloge = { a: 0, battre: null, arrets: 0 };
  const suite = frise({
    node,
    now: () => horloge.a,
    every: run => {
      horloge.battre = run;
      return () => {
        horloge.battre = null;
        horloge.arrets++;
      };
    },
  });
  const traits = () => suite.element.children.map(trait => [trait.className, trait.attributes['data-kind'] ?? '', trait.style.flexGrow]);
  return { suite, horloge, traits };
}
const pense = { genre: 'pense', ms: 4000, resume: 'Un phare.' },
  attend = { genre: 'attend', ms: 12000, resume: 'Krea 2' },
  genere = { genre: 'genere', ms: 48000, resume: 'Krea 2' };

test('une durée se dit comme la maquette : « 4 s », « 48 s », « 1 min 12 », et « < 1 s » sous la seconde', () => {
  assert.equal(dureeDite(4000), '4 s');
  assert.equal(dureeDite(48_400), '48 s');
  assert.equal(dureeDite(72_000), '1 min 12');
  assert.equal(dureeDite(62_000), '1 min 02');
  assert.equal(dureeDite(40), '< 1 s');
  assert.equal(dureeDite(undefined), '< 1 s');
});

test('des créations qui se suivent avec le même modèle ne font qu’une étape, avec leur nombre', () => {
  const serie = [pense, attend, genere, genere, genere, { ...genere, ms: 50000 }, { genre: 'pense', ms: 2000, resume: '' }],
    montrees = regroupees(serie);
  assert.deepEqual(
    montrees.map(etape => [etape.genre, etape.ms, etape.nombre]),
    [['pense', 4000, 1], ['attend', 12000, 1], ['genere', 194_000, 4], ['pense', 2000, 1]],
  );
  assert.equal(bulle(montrees[2]), 'Génère · 4 × Krea 2 · 3 min 14');
  assert.equal(bulle(montrees[1]), 'Attend · Krea 2 · 12 s');
  // Une pensée ne dit que son temps : son texte est sous la frise.
  assert.equal(bulle(montrees[0]), 'Pense · 4 s');
  // Un autre modèle, ou une attente entre deux : des étapes à part. Ce qui n'a pas la forme d'une étape est laissé.
  assert.equal(regroupees([genere, { ...genere, resume: 'Autre' }, attend, genere]).length, 4);
  assert.deepEqual(regroupees([{ genre: 'danse', ms: 1 }, { genre: 'lit', ms: -1 }, null, 'lit']), []);
  assert.deepEqual(regroupees(undefined), []);
});

test('sans étape il n’y a pas de frise ; relue, une conversation montre celles de son tour, immobiles', () => {
  const { suite, horloge, traits } = monter();
  assert.equal(suite.element.hidden, true);
  assert.equal(suite.element.attributes.role, 'img');
  assert.equal(suite.element.attributes['aria-label'], 'Déroulé de la réflexion');
  suite.finir([]);
  assert.equal(suite.element.hidden, true, 'une conversation d’avant');
  suite.finir([pense, attend, genere]);
  assert.equal(suite.element.hidden, false);
  assert.deepEqual(traits(), [
    ['turn-step', 'pense', '4000'],
    ['turn-step', 'attend', '12000'],
    ['turn-step', 'genere', '48000'],
  ]);
  assert.equal(suite.element.children[2].attributes['data-tip'], 'Génère · Krea 2 · 48 s');
  assert.equal(horloge.battre, null, 'rien ne bat');
  assert.ok(suite.element.children.every(trait => !('data-current' in trait.attributes)));
});

test('pendant le tour : l’étape en cours bat et s’allonge, un trait pâle dit ce qui reste à venir', () => {
  const { suite, horloge, traits } = monter();
  // Le serveur dit le tour sans étape encore : rien à montrer.
  suite.montrer([], null);
  assert.equal(suite.element.hidden, true);
  // Il attend l'accord depuis trois secondes (la page arrive en cours de route).
  horloge.a = 10_000;
  suite.montrer([pense], { genre: 'attend', ms: 3000, resume: 'Krea 2' });
  assert.deepEqual(traits(), [
    ['turn-step', 'pense', '4000'],
    ['turn-step', 'attend', '3000'],
    ['turn-step-ahead', '', '2000'],
  ]);
  assert.ok('data-current' in suite.element.children[1].attributes);
  horloge.a = 16_000;
  horloge.battre();
  assert.equal(traits()[1][2], '9000');
  assert.equal(traits()[2][2], '3250', 'un quart de ce qui est fait');
  // L'accord donné : la création est en cours ; finie, plus rien ne bat.
  suite.montrer([pense, attend], { genre: 'genere', ms: 0, resume: 'Krea 2' });
  assert.deepEqual(traits().map(trait => trait[1]), ['pense', 'attend', 'genere', '']);
  assert.equal(traits()[2][2], '50', 'à peine commencée, elle a déjà de quoi se voir');
  suite.montrer([pense, attend, genere], null);
  assert.equal(horloge.battre, null);
  assert.deepEqual(traits().map(trait => trait[0]), ['turn-step', 'turn-step', 'turn-step', 'turn-step-ahead']);
  // La fin du tour : ses étapes, sans trait à venir.
  suite.finir([pense, attend, genere]);
  assert.deepEqual(traits().map(trait => trait[1]), ['pense', 'attend', 'genere']);
});

test('entre deux états, la page ouvre une pensée quand la réflexion commence et la ferme à ses mots', () => {
  const { suite, horloge, traits } = monter();
  // Un serveur qui ne dit pas les étapes : aucune pensée n'est inventée.
  suite.pense();
  assert.equal(suite.element.hidden, true);
  suite.montrer([], null);
  horloge.a = 1000;
  suite.pense();
  suite.pense();
  assert.deepEqual(traits().map(trait => trait[1]), ['pense', '']);
  horloge.a = 5000;
  suite.reponse();
  suite.reponse();
  assert.deepEqual(traits(), [
    ['turn-step', 'pense', '4000'],
    ['turn-step-ahead', '', '2000'],
  ]);
  assert.equal(horloge.battre, null);
  // L'état suivant dit ce qu'il en est vraiment : la pensée de la page laisse la place à celle du serveur.
  suite.montrer([{ genre: 'pense', ms: 4100, resume: 'Un phare.' }], null);
  assert.deepEqual(suite.etapes().map(etape => etape.ms), [4100]);
  // Arrêté pendant une pensée que le serveur n'a pas dite : elle reste, avec son temps.
  horloge.a = 6000;
  suite.pense();
  horloge.a = 9000;
  suite.finir();
  assert.deepEqual(suite.etapes().map(etape => etape.ms), [4100, 3000]);
  assert.equal(horloge.battre, null);
  suite.pense();
  assert.equal(suite.etapes().length, 2, 'le tour fini, plus rien ne s’ouvre');
});

test('les étapes d’un tour relu : celles de ses messages de Moodix, jusqu’au message suivant de l’utilisateur', () => {
  const messages = [
    { role: 'user', content: 'Avant.' },
    { role: 'assistant', content: 'Réponse d’avant.', etapes: [{ genre: 'pense', ms: 1000, resume: '' }] },
    { role: 'user', content: 'Un phare.' },
    { role: 'assistant', content: '', tool_calls: [{}], etapes: [pense, attend, genere] },
    { role: 'tool', content: '{}' },
    { role: 'user', internal: true, content: 'Copies.' },
    { role: 'assistant', content: 'Voilà.', etapes: [{ genre: 'pense', ms: 2000, resume: '' }] },
    { role: 'user', content: 'Merci.' },
    { role: 'assistant', content: 'Avec plaisir.' },
  ];
  assert.deepEqual(etapesDuTour(messages, 3).map(etape => etape.genre), ['pense', 'attend', 'genere', 'pense']);
  assert.deepEqual(etapesDuTour(messages, 1).map(etape => etape.ms), [1000]);
  assert.deepEqual(etapesDuTour(messages, 8), [], 'un tour sans étape');
});
