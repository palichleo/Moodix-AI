/** L'écran reste léger : ce que le style et la page ne doivent pas se remettre à faire à chaque image. */
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import test from 'node:test';
import { dernierEntre } from '../public/chat/chapitres.mjs';
import { direSiVide, suivreLeFil } from '../public/chat/vide.mjs';
import { sansCurseurPerdu } from '../public/fenetre/curseur.mjs';

const PAGE = new URL('../public/', import.meta.url),
  lire = nom => readFileSync(new URL(nom, PAGE), 'utf8').replace(/\/\*[\s\S]*?\*\//g, ''),
  feuilles = readdirSync(PAGE, { recursive: true })
    .map(nom => nom.replaceAll('\\', '/'))
    .filter(nom => nom.endsWith('.css') && !nom.startsWith('vendor/'));

/** Un élément qui retient ses attributs. */
const element = (plus = {}) => {
  const attributs = new Set();
  return { attributs, toggleAttribute: (nom, oui) => void (oui ? attributs.add(nom) : attributs.delete(nom)), ...plus };
};

test('aucun « :has » sur ce qui tient toute la conversation : tout le Chat serait revu à chaque mot changé', () => {
  for (const nom of feuilles)
    for (const [pris] of lire(nom).matchAll(/(?<![\w-])(#chat-panel|#chat-area|\.chat-area|#messages|\.messages|\.workspace|#atelier\[[^\]]*\]|body)(?::not\()?:has\([^{]*/g))
      // (Seulement pendant une mise à jour, dans les Archives.)
      if (!pris.startsWith('body[data-maj]')) assert.fail(`${nom} : ${pris.trim()}`);
});

test('chaque élément nu qu’axolithe.css habille est rendu au navigateur dans un endroit neuf (style/base.css)', () => {
  const rendus = lire('style/base.css').match(/([^{}]*)\{\s*all: revert;/)[1],
    // (Hors de ses « !important » et de ce qui n'est jamais dans un endroit neuf ; le contour du clavier y est redit.)
    nus = [...lire('axolithe.css').matchAll(/(?:^|[}{])\s*([a-z][^{}@]*?)\s*\{([^{}]*)\}/g)]
      .filter(([, noms, regle]) => !noms.includes(':focus-visible') && !/^\s*$/.test(regle.replace(/[^;]*!important;/g, '')))
      .flatMap(([, noms]) => noms.split(',').map(un => un.trim().match(/^[a-z]+/)?.[0]))
      .filter(nom => nom && !['html', 'body', 'svg', 'dialog', 'from', 'to'].includes(nom));
  assert.ok(nus.includes('button') && nus.includes('select'));
  for (const nom of new Set(nus)) assert.match(rendus, new RegExp(`:where\\(${nom}\\)`), nom);
});

test('le fil vide se dit au corps de la page, une demande à sa zone', () => {
  const corps = element(),
    zone = element(),
    enfants = [],
    suivis = [],
    messages = { ownerDocument: { body: corps }, parentElement: zone, hasChildNodes: () => enfants.length > 0 },
    demandes = { hidden: true };
  globalThis.MutationObserver = class {
    constructor(dire) {
      this.dire = dire;
    }
    observe(cible, quoi) {
      suivis.push([cible, quoi, this.dire]);
    }
  };
  suivreLeFil({ messages, demandes });
  assert.deepEqual([[...corps.attributs], [...zone.attributs]], [['data-fil-vide'], []]);
  enfants.push('un message');
  suivis.find(([cible]) => cible === messages)[2]();
  assert.deepEqual([...corps.attributs], []);
  demandes.hidden = false;
  suivis.find(([cible]) => cible === demandes)[2]();
  assert.deepEqual([...zone.attributs], ['data-demande']);
  // Qui mesure la page dans le même tour n'attend pas.
  enfants.length = 0;
  direSiVide(messages);
  assert.deepEqual([...corps.attributs], ['data-fil-vide']);
  delete globalThis.MutationObserver;
});

test('un clic sur un bouton n’y laisse pas de curseur ; un champ et un texte gardent le leur', () => {
  let clic,
    otes = 0;
  const page = { addEventListener: (_nom, faire) => (clic = faire), activeElement: null, getSelection: () => ({ type: 'Caret', removeAllRanges: () => otes++ }) },
    sur = quoi => clic({ target: { closest: noms => (noms.split(', ').includes(quoi) ? {} : null) } });
  sansCurseurPerdu(page);
  sur('button');
  assert.equal(otes, 1);
  sur('p');
  assert.equal(otes, 1, 'dans un texte');
  page.activeElement = { matches: noms => noms.includes('textarea') };
  sur('button');
  assert.equal(otes, 1, 'pendant qu’on écrit');
});

test('le chapitre en cours se trouve en quelques lectures, même parmi cinq cents échanges', () => {
  const echanges = Array.from({ length: 500 }, (_, rang) => ({ haut: rang * 100 }));
  let lectures = 0;
  assert.equal(dernierEntre(echanges, 31_250, ({ haut }) => (lectures++, haut)), 312);
  assert.ok(lectures <= 9, String(lectures));
});
