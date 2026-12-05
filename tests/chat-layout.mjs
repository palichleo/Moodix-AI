import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';
import { quoteText } from '../public/copy.mjs';
import { markdownToHtml } from '../public/markdown.mjs';
import * as sessionCopies from '../public/session-copies.mjs';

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
  assert.match(quote, /class="sr-only">Copier/);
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

test('conversation alignment follows scrollbar changes and handles the hidden welcome scroller', async () => {
  const source = await readFile(new URL('../public/app.js', import.meta.url), 'utf8');
  const start = source.indexOf('function alignConversation()'),
    end = source.indexOf('\nalignConversation();', start) + '\nalignConversation();'.length;
  let update, observed;
  const values = [];
  const area = { offsetWidth: 900, clientWidth: 890 };
  const context = {
    ...sessionCopies,
    $: id => {
      assert.equal(id, 'chat-area');
      return area;
    },
    document: { documentElement: { style: { setProperty: (key, value) => values.push([key, value]) } } },
    ResizeObserver: class {
      constructor(callback) {
        update = callback;
      }
      observe(target) {
        observed = target;
      }
    },
  };
  runInNewContext(source.slice(start, end), context);
  assert.equal(observed, area);
  assert.deepEqual(values.at(-1), ['--chat-scrollbar', '10px']);
  area.clientWidth = 900;
  update();
  assert.deepEqual(values.at(-1), ['--chat-scrollbar', '0px']);
  area.offsetWidth = 0;
  area.clientWidth = 0;
  update();
  assert.deepEqual(values.at(-1), ['--chat-scrollbar', '0px']);
  area.offsetWidth = 420;
  area.clientWidth = 414;
  update();
  assert.deepEqual(values.at(-1), ['--chat-scrollbar', '6px']);
});

test('(0.6.595) a new conversation writes examples over the box: no shortcuts, no label at its start', async () => {
  const html = await readFile(new URL('../public/index.html', import.meta.url), 'utf8'),
    app = (await readFile(new URL('../public/app.js', import.meta.url), 'utf8')).replace(/\r\n/g, '\n'),
    server = await readFile(new URL('../server.mjs', import.meta.url), 'utf8');
  // « Créer une image · Tourner un plan · Composer un son » went, and the label they put in the box with them.
  assert.doesNotMatch(html, /class="suggestions"|suggestion-rule|data-prompt=|data-label=|prompt-label/);
  assert.doesNotMatch(app, /promptLabel|prompt-label|event\.label/);
  // The examples: a layer over the box that readers by voice do not hear (the box keeps its fixed label), and the
  // icon under the box; the words of the box are its hint, never an example.
  assert.match(html, /<label class="sr-only" for="prompt">Message à Moodix<\/label><textarea id="prompt" rows="1" maxlength="100000" placeholder="Écrivez à Moodix…"><\/textarea><div id="prompt-example" class="prompt-example" aria-hidden="true" hidden>/);
  assert.match(html, /<\/form><div id="prompt-icon" class="prompt-icon" aria-hidden="true" hidden><\/div>/);
  assert.match(server, /\['\/prompt-examples\.mjs', \['prompt-examples\.mjs', 'text\/javascript; charset=utf-8'\]\],/);
  assert.match(app, /shown: \(\) => !\$\('welcome'\)\.hidden && document\.body\.dataset\.view === 'chat',/);
});

test('the bar of the chat stays on one line: the name of the model gives way first, then the sentence at the right', async () => {
  const css = (await readFile(new URL('../public/moodix.css', import.meta.url), 'utf8')).replace(/\r\n/g, '\n'),
    from = css.indexOf('@media (min-width: 521px) {\n  #chat-form .composer-tools {'),
    bar = css.slice(from, css.indexOf('\n}\n', from));
  assert.ok(from > 0 && bar.length > 200);
  // One line: the left side takes what the right side leaves, and nothing in it but the pill
  // shrinks by itself; « Joindre » and the buttons at the right keep their width.
  assert.match(bar, /#chat-form \.composer-options \{\n {4}flex: 0 1 auto;\n {4}flex-wrap: nowrap;\n {2}\}/);
  assert.match(bar, /#chat-form #attach,\n {2}#chat-form \.send-tools > button \{\n {4}flex: none;\n {2}\}/);
  // (0.6.92) No « ● Studio » in the box of the chat of the Studio any more: nor what drew it.
  const [html, app] = await Promise.all(
    ['index.html', 'app.js'].map(name => readFile(new URL('../public/' + name, import.meta.url), 'utf8')),
  );
  for (const source of [css, html, app]) assert.doesNotMatch(source, /composer-context|mode-dot/);
  // (0.6.595) One pill, « GPT-6.1 Terra Medium ⌄ »: its name cut short, its level never.
  assert.match(css, /#chat-form #model-choice \{[^}]*flex: 0 1 auto;[^}]*min-width: 0;[^}]*max-width: 320px;[^}]*margin-left: 4px;/);
  assert.match(css, /#chat-form #model-choice \.model-choice-effort \{\n {2}flex: none;/);
  assert.match(css, /\.model-choice-text \{\n {2}min-width: 0;\n {2}overflow: hidden;\n {2}text-overflow: ellipsis;/);
  assert.doesNotMatch(css + html, /effort-choice\b(?!-)/);
  // The sentence at the right is cut short, in the room its side has.
  assert.match(bar, /#chat-form \.compose-state \{\n {4}flex: 0 1 auto;\n {4}min-width: 0;\n {4}padding: 3px 0;\n {4}overflow: hidden;\n {4}text-overflow: ellipsis;\n {4}white-space: nowrap;\n {2}\}/);
  // (0.6.474) Said of a work of another conversation, it leads there (app.js, awayWork): a link under the pointer.
  assert.match(css, /#chat-form \.compose-state\.is-link \{\n {2}cursor: pointer;\n\}/);
  assert.match(
    css,
    /#chat-form \.compose-state\.is-link:hover,\n#chat-form \.compose-state\.is-link:focus-visible \{\n {2}color: var\(--text-1\);/,
  );
  assert.match(css, /#chat-form \.compose-state\.is-link:focus-visible \{[^}]*text-decoration: underline;/);
  // What the left side keeps at the least: « Joindre », 4 px, the pill down to 150 px; the same in the Studio.
  const JOIN = 34,
    GAP = 4,
    PILL = 150,
    BETWEEN = 10,
    left = Number(bar.match(/#chat-form \.composer-tools \{\n {4}--bar-left: (\d+)px;/)[1]);
  assert.equal(left, JOIN + GAP + PILL);
  assert.doesNotMatch(bar, /--bar-left: (?!188px)/, 'one --bar-left for every bar');
  assert.match(css, /#chat-form \.composer-tools \{[^}]*gap: 10px;/);
  assert.match(bar, /#chat-form \.send-tools \{\n {4}max-width: calc\(100% - 10px - var\(--bar-left\)\);\n {2}\}/);
  // The widths those rules give to a bar `width` px wide: the right side first (never more than the bar less
  // what the left side keeps), the pill in the rest.
  const lay = ({ width, pill, sentence, buttons }) => {
    const natural = JOIN + GAP + pill,
      right = Math.min(sentence + buttons, width - BETWEEN - left),
      options = Math.min(natural, width - BETWEEN - right);
    return { pill: options - JOIN - GAP, sentence: right - buttons, room: width - BETWEEN - right - options };
  };
  // The longest of each: a pill at its 320 px, « Proposition dans le Studio · un message la refuse » (353 px),
  // then 13 px and « Envoyer » (38 px).
  const longest = { pill: 320, sentence: 353, buttons: 13 + 38 };
  // The box of the chat, 760 px: 728 px inside. The sentence whole, the pill in 276 px.
  assert.deepEqual(lay({ width: 728, ...longest }), { pill: 276, sentence: 353, room: 0 });
  // The panel of the Agent over the Studio, 626 px inside: the sentence whole, the pill in 174 px, one line.
  assert.deepEqual(lay({ width: 626, ...longest }), { pill: 174, sentence: 353, room: 0 });
  // Nothing said at the right (the box at rest): nothing is cut, room is left.
  assert.deepEqual(lay({ width: 626, ...longest, sentence: 0 }), { pill: 320, sentence: 0, room: 207 });
  // A window of 520 px or less keeps its second line (the pill narrower), as before.
  assert.match(css, /\.composer-options \{\n {2}min-width: 0;\n {2}flex-wrap: wrap;\n {2}row-gap: 6px;\n\}/);
  assert.match(css, /@media \(max-width: 520px\) \{\n {2}#chat-form #model-choice \{\n {4}max-width: 200px;/);
});

test('under a message, only the last exchange can be taken back: nothing copies a whole message', async () => {
  const source = await readFile(new URL('../public/app.js', import.meta.url), 'utf8');
  const actions = source.slice(source.indexOf('function turnActions('), source.indexOf('async function takeBack('));
  // Copying stays where the first test of this file puts it: the quotes and the code blocks.
  assert.deepEqual(
    [...actions.matchAll(/action\('([^']+)'/g)].map(match => match[1]),
    ['Modifier', 'Régénérer'],
  );
  assert.doesNotMatch(actions, /clipboard|Copier/);
});

test('the interface names its places in French: Chat, Studio, Bobine, Archives; no « Créations », no « Fichiers »', async () => {
  const html = await readFile(new URL('../public/index.html', import.meta.url), 'utf8'),
    app = await readFile(new URL('../public/app.js', import.meta.url), 'utf8');
  // « Pellicule » in the texts only (0.6.0): the routes, the modules and the data keep « library ».
  assert.match(html, /id="chat-open"[^>]*>Chat<\/button>/);
  assert.match(html, /id="studio-open"[^>]*>Studio<\/button>/);
  // (0.6.148) « Bobine » (ex-Montage) beside the Studio, « Archives » (ex-Pellicule). (0.6.600) The Bobine under the
  // Studio, one page: named there, no tab of its own.
  assert.match(
    html,
    /<section id="atelier" [^>]*aria-label="Studio"[^>]*><section id="bobine-view" [^>]*aria-label="Bobine">/,
  );
  assert.doesNotMatch(html, /id="bobine-open"/);
  assert.match(html, /id="library-open"[^>]*>Archives<\/button>/);
  assert.doesNotMatch(html, />(Pellicule|Montage)</);
  assert.doesNotMatch(html, />Bibliothèque</);
  // No home page any more (0.5.123): a project opens in the library.
  assert.doesNotMatch(html, /id="home-open"|id="home-view"|>Accueil</);
  // The references are kept from the Studio and the chats of a project: no panel of files.
  assert.doesNotMatch(html, /id="all-files"|id="assets-panel"|assets-resources-tab/);
  // The creations are in the Sortie of the Studio, shared by the project.
  assert.doesNotMatch(html, /assets-output-tab|output-pane|gallery-list/);
  // The English names they replace are gone from what the user reads.
  assert.doesNotMatch(html, />Home<|All files|>Output</);
  assert.doesNotMatch(app, /'Day'|'Night'/);
});

test('no panel of files to open: no button, no tab of creations to keep up to date', async () => {
  const app = await readFile(new URL('../public/app.js', import.meta.url), 'utf8');
  assert.doesNotMatch(app, /openFiles|all-files|assets-close|showCreations|renderGallery/);
});
