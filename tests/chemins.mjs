import assert from 'node:assert/strict';
import test from 'node:test';
import { estUnChemin, setupChemins } from '../public/chat/chemins.mjs';
import { markdownToHtml } from '../public/markdown.mjs';

test('a path of the computer is told from an address, a type and a fraction', () => {
  for (const chemin of [
    'F:/Axolithe/Conversations/resources/8915231d-.../source.png',
    'F:\\Axolithe\\a b',
    'C:/x.txt:12:5',
    'css/style.css',
    'src\\lib.rs#L12',
    'public/chat/',
    './a.md',
    'projet-0.7.258/x.js',
    '/f/Axolithe/x',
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
    'exemple.com/page.html',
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
  assert.match(markdownToHtml('[l’image](file:///F:/a/c.png)'), /data-chemin="F:\/a\/c\.png"/);
  assert.ok(!markdownToHtml('[x](file://serveur/a/c.png)').includes('chemin'));
  assert.equal(markdownToHtml('[`a/c.png`](F:/a/c.png)').match(/class="chemin"/g).length, 1);
  assert.equal(markdownToHtml('[F:/a/c.png](F:/a/c.png)').match(/class="chemin"/g).length, 1);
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

test('un chemin entier écrit dans la phrase, sans accents graves, se clique aussi ; sa ponctuation reste dehors', () => {
  const marque = texte => [...markdownToHtml(texte).matchAll(/<span class="chemin" role="link" tabindex="0">([^<]*)<\/span>/g)].map(([, chemin]) => chemin);
  assert.deepEqual(marque('L’image est dans F:/Axolithe/a_b/c_d.png, et **F:\\Axolithe\\_essai** (C:/x/y.txt).'), ['F:/Axolithe/a_b/c_d.png', 'F:\\Axolithe\\_essai', 'C:/x/y.txt']);
  assert.deepEqual(marque('https://exemple.fr/c:/x, http://a/b, note:/x, C: et rien, 12:/5'), []);
});

test('redessiné entre l’appui et le relâchement, le chemin s’ouvre ; une autre conversation demande de nouveau', async () => {
  const ecoute = {},
    demandes = [],
    chemin = isConnected => {
      const element = { isConnected, dataset: {}, textContent: 'src/a.js', matches: () => false, closest: () => element, classList: { remove() {} }, removeAttribute() {} };
      return element;
    };
  let lieu = 'A';
  setupChemins({
    root: { addEventListener: (type, faire) => (ecoute[type] = faire) },
    lieu: () => lieu,
    demander: async (ou, ouvrir) => (demandes.push([lieu, ouvrir]), { dossier: lieu }),
  });
  ecoute.pointerdown({ target: chemin(false), button: 0, clientX: 9, clientY: 9 });
  ecoute.pointerup({ target: null, clientX: 9, clientY: 10 });
  assert.deepEqual(demandes, [['A', true]]);
  // Resté en place : c'est le clic qui ouvre, une seule fois.
  ecoute.pointerdown({ target: chemin(true), button: 0, clientX: 9, clientY: 9 });
  ecoute.pointerup({ target: null, clientX: 9, clientY: 9 });
  // Tiré plus loin : du texte se sélectionne, rien ne s'ouvre.
  ecoute.pointerdown({ target: chemin(false), button: 0, clientX: 9, clientY: 9 });
  ecoute.pointerup({ target: null, clientX: 90, clientY: 9 });
  assert.equal(demandes.length, 1);
  for (lieu of ['A', 'B']) {
    const target = chemin(true);
    ecoute.pointerover({ target });
    await new Promise(fini => setTimeout(fini));
    assert.equal(target.dataset.tip, 'Ouvrir ' + lieu);
  }
});
