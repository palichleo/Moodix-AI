import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';
import { quoteText } from '../public/copy.mjs';
import { markdownToHtml } from '../public/markdown.mjs';

test('copy actions belong to quotes and fenced code, while ordinary prose and lists have none', () => {
  assert.doesNotMatch(
    markdownToHtml('### Titre\n\nUne réponse **normale**.\n\n- un élément\n- un autre'),
    /copy-button|data-copy-/,
  );
  const quote = markdownToHtml('> *Un prompt à copier.*');
  assert.match(
    quote,
    /<blockquote[^>]*><div class="copy-content"><p><em>Un prompt à copier\.<\/em><\/p><\/div><button[^>]*data-copy-quote/,
  );
  const code = markdownToHtml('```js\nconst x = "<tag>";\n```');
  assert.match(code, /<div class="code-block copy-block"><div class="copy-content">/);
  assert.match(code, /<pre><code>const x = &quot;&lt;tag&gt;&quot;;<\/code><\/pre><\/div><button[^>]*data-copy-code/);
  // One icon, its name said in its bubble and to a screen reader.
  assert.match(quote, /aria-label="Copier la citation" title="Copier"><svg class="icone petite" aria-hidden="true"><use href="#k-copie"\/><\/svg><\/button>/);
});

test('quoted text retains paragraphs and line breaks without copying labels or Markdown formatting', () => {
  const text = value => ({ nodeType: 3, textContent: value });
  const element = (tagName, children = [], copyUI = false) => ({
    nodeType: 1,
    tagName,
    childNodes: children,
    matches: () => copyUI,
  });
  const content = element('DIV', [
    element('P', [text('Un '), element('EM', [text('prompt')]), text(' complet.')]),
    element('P', [text('Ligne deux'), element('BR'), text('Ligne trois')]),
    element('BUTTON', [text('Copier')], true),
    element('SPAN', [text('javascript')], true),
  ]);
  assert.equal(quoteText(content).trim(), 'Un prompt complet.\n\nLigne deux\nLigne trois');
});
