import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';

const renderer = new URL('../public/markdown.mjs', import.meta.url);

test('model Markdown renders headings, emphasis, lists and literal escapes', async () => {
  assert.ok(existsSync(renderer), 'Le module de rendu Markdown doit exister.');
  const { markdownToHtml } = await import(renderer);
  const html = markdownToHtml(
    '### Composition\n\nUne **structure forte** et une *ambiance calme*.\n\n* **Verticalité :** une silhouette\n* Horizon\n\n1. Première étape\n2. Deuxième étape\n\n\\*texte littéral\\* et `snake_case`',
  );
  assert.match(html, /<h3>Composition<\/h3>/);
  assert.match(html, /<strong>structure forte<\/strong>/);
  assert.match(html, /<em>ambiance calme<\/em>/);
  assert.match(html, /<ul>[\s\S]*<li>[\s\S]*<strong>Verticalité :<\/strong>/);
  assert.match(html, /<ol>[\s\S]*<li>[\s\S]*Première étape/);
  assert.match(html, /\*texte littéral\*/);
  assert.match(html, /<code>snake_case<\/code>/);
});

test('nested lists, quotations, tables and rules keep their structure', async () => {
  const { markdownToHtml } = await import(renderer);
  const html = markdownToHtml(
    '- Parent\n  - Enfant\n- Suite\n\n> Une citation **utile**.\n\n| Nom | Valeur |\n| --- | --- |\n| A | **42** |\n\n---',
  );
  assert.equal((html.match(/<ul>/g) || []).length, 2);
  assert.match(html, /<blockquote[^>]*>[\s\S]*<strong>utile<\/strong>/);
  assert.match(html, /<table>[\s\S]*<th>Nom<\/th>[\s\S]*<td><strong>42<\/strong><\/td>/);
  assert.match(html, /<hr>/);
});

test('code fences preserve HTML and Markdown literally, including while streaming', async () => {
  const { markdownToHtml } = await import(renderer);
  const source = '```html\n<div>**gras** & texte</div>\n';
  const html = markdownToHtml(source);
  assert.match(html, /<pre>[\s\S]*<code>/);
  assert.match(html, /&lt;div&gt;\*\*gras\*\* &amp; texte&lt;\/div&gt;/);
  assert.doesNotMatch(html, /<strong>|<div>/);
  assert.match(markdownToHtml(source + '```'), /&lt;div&gt;/);
});

test('model HTML, unsafe links and image embeds cannot create active content', async () => {
  const { markdownToHtml } = await import(renderer);
  const html = markdownToHtml(
    '# <img src=x onerror=alert(1)>\n\n<script>alert(1)</script>\n\n[Ouvrir](javascript:alert(1)) [Autre](data:text/html,test)\n\n![image](https://example.org/image.png)\n\n[Source](https://example.org/?a=1&b=2)',
  );
  assert.doesNotMatch(html, /<(?:img|script|svg|iframe)\b/i);
  assert.doesNotMatch(html, /href=["'](?:javascript|data):/i);
  assert.match(html, /&lt;img/);
  assert.match(html, /href="https:\/\/example\.org\/\?a=1&amp;b=2"/);
  assert.match(html, /rel="noopener noreferrer"/);
});

test('incomplete emphasis is shown during streaming and completed markers become formatting', async () => {
  const { markdownToHtml } = await import(renderer);
  assert.match(markdownToHtml('### Titre\n\n**en cours'), /\*\*en cours/);
  assert.match(markdownToHtml('### Titre\n\n**en cours**'), /<strong>en cours<\/strong>/);
  assert.equal(markdownToHtml(''), '');
  assert.doesNotMatch(markdownToHtml('snake_case et mot_suivant'), /<em>/);
});

test('a list written right under a line of text never makes it a heading while it comes (0.6.340)', async () => {
  const { markdownToHtml } = await import(renderer);
  // Its first dash, then the space after it: the line before was a heading for a word or two.
  for (const partial of ['Voici trois idées :\n-', 'Voici trois idées :\n- '])
    assert.doesNotMatch(markdownToHtml(partial), /<h\d>/, JSON.stringify(partial));
  assert.equal(markdownToHtml('Voici trois idées :\n- un'), '<p>Voici trois idées :</p><ul><li>un</li></ul>');
  // A line underlined with dashes or equals signs is still a heading.
  assert.equal(markdownToHtml('Titre\n--'), '<h2>Titre</h2>');
  assert.equal(markdownToHtml('Titre\n---'), '<h2>Titre</h2>');
  assert.equal(markdownToHtml('Titre\n==='), '<h1>Titre</h1>');
});

test('une réponse qui s’écrit : son début acquis et sa suite font le même texte que le tout, à chaque signe', async () => {
  const { markdownAuFil, markdownToHtml } = await import(renderer);
  const morceaux = [
    '## Titre\n', 'Un titre\n--\n', 'Une phrase, **du gras**, `du code`\n', 'deux lignes\nqui se suivent\n', '- un\n- deux\n', '- un\n\n- deux\n\n  suite\n', '1. a\n   ```\n   x\n   ```\n2. b\n',
    '```js\nconst x = 1;\n\nconst y = `$$`;\n```\n', '~~~\n# rien\n', '- ```\n', '```\n', '| A | B |\n|---|---|\n| 1 | $x_1$ |\n| 2 | b |\n', '> cité\n> ```\n> a\n', '---\n', '    en retrait\n', '   \n',
    'Soit $x_1$ et 5 $ ou 10 $.\n', '$$\nx = 1\n$$\n', '$$\n\nx = 2\n\n$$\n', '\\[ x_{1} \\]\n', '\\[\n\\begin{aligned}\nx\n\ny\n\\end{aligned}\n\\]\n', '\\( a\n', '\\)\n', '$$\n', '\\[1\\] note\n', 'un ` seul\n', '\\\\ fin\\\n',
  ];
  let graine = 7,
    acquises = 0;
  const hasard = n => (graine = (graine * 48271) % 2147483647) % n;
  for (let tirage = 0; tirage < 80; tirage++) {
    const entier = Array.from({ length: 14 }, () => morceaux[hasard(morceaux.length)] + (hasard(3) ? '\n' : '')).join('');
    let debut = '',
      html = '';
    for (let fin = 1; fin <= entier.length; fin++) {
      const ecrit = entier.slice(0, fin),
        suite = markdownAuFil(ecrit.slice(debut.length));
      assert.equal(html + suite.html, markdownToHtml(ecrit, { vivante: true }), JSON.stringify([debut, ecrit.slice(debut.length)]));
      if (!suite.blocs) continue;
      debut += suite.acquis;
      html = markdownToHtml(debut, { vivante: true });
      acquises++;
    }
  }
  assert.ok(acquises > 100, `${acquises} débuts acquis`);
});
