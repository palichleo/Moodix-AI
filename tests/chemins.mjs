import assert from 'node:assert/strict';
import test from 'node:test';
import { estUnChemin, setupChemins } from '../public/chat/chemins.mjs';
import { markdownToHtml } from '../public/markdown.mjs';

test('a path of the computer is told from an address, a type and a fraction', () => {
  for (const chemin of [
    'F:/Moodix/Conversations/resources/8915231d-.../source.png',
    'F:\\Moodix\\a b',
    'C:/x.txt:12:5',
    'css/style.css',
    'src\\lib.rs#L12',
    'public/chat/',
    './a.md',
  ])
    assert.ok(estUnChemin(chemin), chemin);
  for (const texte of [
    'https://exemple.fr/a.html',
    'mailto:a@b.fr',
    'text/html',
    'a/b',
    'style.css',
    '\\\\serveur\\x',
    '//serveur/x',
    '/api/tours',
    'node scripts/x.mjs',
    'F:dossier',
    'v1.2/3.4',
    '',
    'a|b/c.txt',
  ])
    assert.ok(!estUnChemin(texte), texte);
});

test('a path in a reply is marked for a click, in code and in a link, never nested', () => {
  assert.match(
    markdownToHtml('Voir `css/style.css`.'),
    /<code class="chemin" role="link" tabindex="0">css\/style\.css<\/code>/,
  );
  assert.match(markdownToHtml('`text/html`'), /<code>text\/html<\/code>/);
  assert.match(
    markdownToHtml('[l’image](<F:/a b/c.png>)'),
    /<a class="chemin" role="link" tabindex="0" data-chemin="F:\/a b\/c\.png">l’image<\/a>/,
  );
  assert.equal(markdownToHtml('[`a/c.png`](F:/a/c.png)').match(/class="chemin"/g).length, 1);
  assert.equal(markdownToHtml('[`a/c.png`](https://exemple.fr)').includes('class="chemin"'), false);
});

test('le même chemin, redessiné sous le pointeur, n’est demandé qu’une fois ; un clic ouvre toujours', async () => {
  const ecoute = {},
    demandes = [],
    chemin = texte => {
      const element = { dataset: {}, textContent: texte, matches: () => false, closest: () => element, classList: { remove() {} }, removeAttribute() {} };
      return element;
    };
  setupChemins({
    root: { addEventListener: (type, faire) => (ecoute[type] = faire) },
    demander: async (ou, ouvrir) => {
      demandes.push([ou, ouvrir]);
      if (ou.startsWith('X:')) throw new Error('Rien à ce chemin sur cet ordinateur.');
      return { dossier: 'F:\\a' };
    },
  });
  // La réponse s'écrit : trois éléments de suite pour le même chemin.
  const tous = [chemin('F:/a/b.png'), chemin('F:/a/b.png'), chemin('F:/a/b.png')];
  for (const target of tous) ecoute.pointerover({ target });
  await new Promise(fini => setTimeout(fini));
  assert.deepEqual(demandes, [['F:/a/b.png', false]]);
  assert.deepEqual(tous.map(element => element.dataset.tip), Array(3).fill('Ouvrir F:\\a'));
  ecoute.click({ target: tous[2], preventDefault() {} });
  assert.deepEqual(demandes.at(-1), ['F:/a/b.png', true]);
  // Il ne mène nulle part : sa bulle dit pourquoi.
  const absent = chemin('X:/rien.png');
  ecoute.pointerover({ target: absent });
  await new Promise(fini => setTimeout(fini));
  assert.equal(absent.dataset.tip, 'Rien à ce chemin sur cet ordinateur.');
});
