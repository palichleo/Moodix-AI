import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import * as sessionCopies from '../public/session-copies.mjs';

// The top bar of « Salle obscure » (0.6.0), which takes the place of the sidebar (sidebar-rows.mjs
// before): what those tests checked of the places, the library and the model, now on the top bar.
const read = async name => (await readFile(new URL('../public/' + name, import.meta.url), 'utf8')).replace(/\r\n/g, '\n');

test('the top bar: the Éclipse alone (the accueil), then Chat · Studio · Archives, then the model and the gear; no sidebar', async () => {
  const html = await read('index.html'),
    top = html.slice(html.indexOf('<header id="top"'), html.indexOf('</header>', html.indexOf('<header id="top"')));
  assert.ok(top.length > 100);
  const order = ['id="brand-home"', 'aria-label="Accueil" title="Accueil"><svg class="brand-eclipse"', 'id="chat-open"', 'id="studio-open"', 'id="library-open"', 'id="toggle-engine"', 'id="engine-name"', 'id="settings-open"'].map(
    mark => top.indexOf(mark),
  );
  assert.ok(order.every((at, index) => at > 0 && (index === 0 || at > order[index - 1])), 'in this order');
  // (0.6.584) The Éclipse alone, without the word « Moodix » (maquette « le cadre de la fenêtre », 2/12): fuller
  // than the mark (radii 15.2 and 14), in currentColor; its ring at 70 % and 1.6 px (18/11).
  assert.doesNotMatch(html, /top-name|brand-word|>odix</);
  assert.match(
    top,
    /<a id="brand-home" class="top-brand" href="\/" aria-label="Accueil" title="Accueil"><svg class="brand-eclipse" viewBox="0 0 32 32" aria-hidden="true"><circle cx="16" cy="16" r="15\.2" fill="none" stroke="currentColor" stroke-opacity="0\.7" stroke-width="1\.6" vector-effect="non-scaling-stroke"\/><path d="M2\.01 10\.06A15\.2 15\.2 0 1 0 29\.99 10\.06A14 14 0 0 1 2\.01 10\.06Z" fill="currentColor"\/><\/svg><\/a>/,
  );
  assert.doesNotMatch(top, /top-mark|eclipse-ring|eclipse\.svg/);
  // (0.6.148) The Bobine (ex-Montage) beside the Studio, the Archives (ex-Pellicule) after it. (0.6.600) The Bobine
  // under the Studio, one page (#atelier): no tab of its own any more.
  assert.match(
    top,
    /<button id="studio-open" type="button" class="top-place" aria-controls="atelier">Studio<\/button>/,
  );
  assert.doesNotMatch(top, /bobine-open/);
  assert.match(top, /<button id="library-open" type="button" class="top-place" aria-controls="library-view">Archives<\/button>/);
  // No sidebar, no drawer, no button « Nouveau chat » any more: the fil holds the conversations.
  assert.doesNotMatch(html, /id="sidebar"|id="navigation-open"|id="new-chat"|id="sidebar-toggle"|class="mdx-filet"|sidebar-state\.js/);
  // No home page (0.5.123), nothing left of « Fichiers ».
  assert.doesNotMatch(html, /id="home-view"|id="project-grid"|<symbol id="i-home"/);
  assert.doesNotMatch(html, /all-files|assets-panel|resource-file|Ressources/);
  assert.match(html, /<symbol id="i-power" viewBox="0 0 24 24"><path d="M12 3\.5v7\.5"\/><path d="M6\.6 6\.8a7\.6 7\.6 0 1 0 10\.8 0"\/><\/symbol>/);
  // (0.6.884) The fil in the bar itself, right after the mark, with the bobine's own (its name, undo, redo): until
  // then it was in the window, before the pages, and a fixed position laid it over the bar.
  assert.match(html, /<header id="top" class="top-bar"><div id="top-fil" class="top-fil"><a id="brand-home" class="top-brand"[^]*?<\/a><div class="top-fil-thread"><nav id="thread" class="thread" aria-label="Projet et conversation">[^]*?<\/nav><\/div><div id="bobine-fil" class="bobine-fil"><\/div><\/div>/);
  assert.ok(html.indexOf('<nav id="thread"') < html.indexOf('<div class="workspace">'));
  assert.doesNotMatch(html, /bobine-head|bobine-thread|atelier-agent/);
  const css = await read('moodix.css');
  // 72 px high, the three places in the middle; the Éclipse 18 px, in a box of 32 × 30 lit like the buttons of the
  // title bar of the window.
  assert.match(css, /\.top-bar \{[^}]*grid-template-columns: minmax\(0, 1fr\) auto minmax\(0, 1fr\);[^}]*height: 72px;[^}]*padding: 0 36px;/);
  assert.match(css, /\n\.brand-eclipse \{\n {2}display: block;\n {2}width: 18px;\n {2}height: 18px;\n {2}overflow: visible;\n\}/);
  assert.match(css, /\n\.top-brand \{[^}]*width: 32px;\n {2}height: 30px;\n {2}margin: 0 5px 0 -7px;/);
  assert.match(css, /\.top-brand:hover,\n\.top-brand:focus-visible \{\n {2}background: rgba\(238, 232, 222, 0\.07\);\n\}/);
  assert.doesNotMatch(css, /\.top-mark|\.top-name/);
  // In the window of Moodix (desktop/src/main.rs, `data-fenetre` on <html>), the Éclipse is in its title bar: the
  // one of the bar takes no room (0.6.892: the places are in the middle by the two equal parts beside them). The page
  // in its frame: its corners and its line over all.
  assert.match(css, /\nhtml\[data-fenetre\] \.top-brand \{\n {2}display: none;\n\}/);
  assert.match(
    css,
    /\nhtml\[data-fenetre='cadre'\]::after \{\n {2}content: '';\n {2}position: fixed;\n {2}inset: 0;\n {2}z-index: 2147483647;\n {2}border-radius: 10px;\n {2}box-shadow:\n {4}0 0 0 10px var\(--room-bg\),\n {4}inset 0 0 0 1px rgba\(238, 232, 222, 0\.06\);\n {2}pointer-events: none;\n\}/,
  );
  // One line under the tab of the view, which glides to the tab chosen (16/11); (0.6.892) at the bottom of the bar.
  assert.match(css, /\.top-line \{[^}]*bottom: 0;[^}]*width: 64px;[^}]*height: 1\.5px;[^}]*transition: transform 0\.2s cubic-bezier\(0\.2, 0\.7, 0\.2, 1\);/);
  assert.match(html, /<span id="top-line" class="top-line" aria-hidden="true" hidden><\/span>/);
});

test('(0.6.625) the Archives: a page of its own, the panel of filters at its left, its number of takes', async () => {
  const html = await read('index.html'),
    app = await read('app.js'),
    navigation = await read('project-navigation.mjs'),
    css = await read('moodix.css');
  // (0.6.621) Its line of the page, whole: the month of the sheet is its last element.
  const page = html.match(/<section id="library-view"[^\r\n]*/)?.[0] ?? '';
  // Its name for a screen reader only: no title, no pills any more (pellicule-fil-maquette.md).
  assert.match(page, /^<section id="library-view" class="library-view" aria-labelledby="library-heading"><h1 id="library-heading" class="sr-only">Archives<\/h1><aside id="library-filters"/);
  // Its head (the pill of the conversation); (0.6.625) the panel of filters: its title, « Tout remettre », the search,
  // its sections; (0.6.621) then the line above the sheet (the projects shown, the number of takes), the bar of the
  // choice, the sheet, and the month that follows the handle of its bar.
  const order = [
    'id="library-filters"',
    'id="library-reset"',
    'id="library-search"',
    'id="library-sections"',
    'id="library-all"',
    'id="library-shown"',
    'id="library-total"',
    'id="library-zoom"',
    'id="library-bar"',
    'id="library-grid"',
    'id="library-empty"',
    'id="library-when"',
  ].map(mark => page.indexOf(mark));
  assert.ok(order.every((at, index) => at > 0 && (index === 0 || at > order[index - 1])), 'in this order');
  // (0.6.623) First on it, the box that chooses every take shown, or lets all go: three states; after it, the bar of
  // the choice (its place in the order of the keys, before the sheet; at the foot of the page for the eyes).
  // (0.6.830) Last on it, at its right: the cursor of the height of the rows, without a word, named by its bubble.
  assert.match(
    page,
    /<div class="library-line"><button id="library-all" class="library-all" type="button" role="checkbox" aria-checked="false" aria-label="Tout choisir ou tout désélectionner" data-tip="Tout choisir ou tout désélectionner">[^]*?<\/button><span id="library-shown" class="library-shown" hidden><\/span><span id="library-total" class="library-total" role="status">0 prise<\/span><input id="library-zoom" class="library-zoom" type="range" min="120" max="320" step="8" value="160" aria-label="Taille des vignettes" data-tip="Taille des vignettes \(Ctrl \+ molette\)"><\/div><div id="library-bar" class="library-bar" hidden><\/div><section class="library-creations"/,
  );
  assert.match(css, /\.library-zoom \{[^}]*width: 104px;[^}]*margin: 0 8px 0 auto;/);
  // (0.6.830, capture 30) The field of the search: one outline, that of the whole field, none of its own inside.
  assert.match(css, /\.library-find:focus-within \{\s*outline: 2px solid #eee8de;/);
  assert.match(css, /\.library-find \.library-find-words:is\(:focus, :focus-visible\) \{\s*outline: none;\s*box-shadow: none;/);
  // (0.6.830) The play of a clip and the cube of an object in the middle of their tile: never the pointer's.
  // (0.6.841) The rules of the tile of a take are written for the Archives and for the Prises of the Studio at once:
  // one tile, one CSS.
  assert.match(css, /:is\(#library-view, #bobine-view\) \.library-sign \{[^}]*grid-row: 2;[^}]*justify-self: center;[^}]*pointer-events: none;/);
  assert.doesNotMatch(css.match(/:is\(#library-view, #bobine-view\) \.library-sign[^{]*\{[^}]*\}/g).join('\n'), /translate/);
  // What is written over a take asks nothing of each tile as the sheet scrolls: no container to question; « J'aime »
  // and « Je n'aime pas » made when they can be seen, their room kept until then.
  assert.doesNotMatch(css.match(/:is\(#library-view, #bobine-view\) \.library-(sign|sound)[^{]*\{[^}]*\}/g).join('\n'), /container-type/);
  assert.match(css, /:is\(#library-view, #bobine-view\) \.library-foot:not\(\.has-opinions\)::after \{[^}]*width: calc\(2 \* var\(--mark\)\);/);
  // (0.6.830) The marks of a tile: under the pointer or the keyboard, never left in sight by a click of the mouse.
  // (0.6.843) « En faire un personnage » and « En faire un lieu » of an image come with them.
  assert.match(
    css,
    /\.library-tile:is\(:hover, :has\(:focus-visible\)\)\s+:is\(\.library-star, \.library-like, \.library-dislike, \.library-cast-mark\),/,
  );
  assert.doesNotMatch(css, /\.library-tile:is\(:hover, :focus-within\)/);
  assert.match(page, /<div id="library-when" class="library-when" aria-hidden="true"><\/div><\/section>$/);
  // (0.6.625) « FILTRES », « Tout remettre » hidden until a filter is on, then the search (« Prompt, numéro… »).
  assert.match(
    page,
    /<aside id="library-filters" class="library-filters" aria-labelledby="library-filters-title"><div class="library-filters-head"><h2 id="library-filters-title" class="library-filters-title">Filtres<\/h2><button id="library-reset" class="library-reset" type="button" hidden>Tout remettre<\/button><\/div><label class="library-find">/,
  );
  assert.match(
    page,
    /<input id="library-search" class="library-find-words" type="search" aria-label="Rechercher dans les Archives : prompt, numéro, modèle, conversation ou bobine" aria-controls="library-grid" placeholder="Prompt, numéro…"/,
  );
  assert.doesNotMatch(html, /library-kinds|thread-shown/);
  assert.doesNotMatch(page, /<select|library-pill|library-projects|library-conversations|library-title/, 'no more pills nor title');
  // The fil is one element, put there by its module: (0.6.148) in the head of the Studio; (0.6.625) never in the
  // Archives any more, whose panel chooses the projects shown.
  assert.equal(html.split('<nav id="thread"').length, 2, 'the same fil, not a copy');
  // (0.6.884) It is not carried from the Chat to the head of the Studio any more: it stays in the bar.
  assert.doesNotMatch(navigation, /settle\(|bobine-thread|insertBefore\(thread/);
  assert.doesNotMatch(navigation, /useLibrary|shelf\(|library\.choose|thread-shown/);
  assert.doesNotMatch(app, /useLibrary/);
  assert.match(app, /\$\('library-open'\)\.onclick = \(\) => showLibrary\(\);/);
  // The logo opens the accueil (16/11: a new conversation of the project, from any view).
  assert.match(app, /\$\('brand-home'\)\.onclick = event => \{\n {2}event\.preventDefault\(\);\n {2}goHome\(\);/);
  // (0.6.584) The Éclipse of the title bar of the window does the same, asked by the window (main.rs, accueil).
  assert.match(app, /\nglobalThis\.moodixAccueil = \(\) => goHome\(\);\n/);
  assert.match(html, /<body data-view="chat">/);
  assert.match(app, /\n {2}view: 'chat',\n/);
  assert.match(navigation, /\$\('library-open'\)\?\.setAttribute\('aria-current', state\.view === 'library' \? 'page' : 'false'\);/);
  assert.match(navigation, /'#thread button,#chat-open,#studio-open,#library-open'/);
  assert.match(css, /body\[data-view='library'\] \.library-view \{\n {2}display: flex;/);
  assert.match(css, /\.library-note \{\n {2}margin: 0;\n {2}color: var\(--text-2\);/);
  assert.match(css, /body\[data-view='library'\] \.chat-area,\nbody\[data-view='library'\] \.composer-region \{/);
  // Its own scroll; the sheet by day, each take at its format on rows of 196 px (capture 31).
  assert.match(css, /body\[data-view='library'\] \.library-view \{[^}]*overflow-y: auto;/);
  // (0.6.474) The sheet alone scrolls, under the head, which stays at the top with the fil and the kinds (étude du
  // 27/11, défaut 8: they went up with the sheet). Its bar at the right edge of the window, the foot kept for the
  // miniature of a work.
  // (0.6.625) Two columns under its head: the panel of filters (248 px, 20 px from the edges of the page and from its
  // foot), the line and the sheet 32 px at its right.
  assert.match(
    css,
    /body\[data-view='library'\] #library-view \{\n {2}overflow-y: hidden;\n {2}padding: 18px 0 0 20px;\n[^}]*display: grid;\n {2}grid-template-columns: 248px minmax\(0, 1fr\);\n[^}]*grid-template-columns: round\(clamp\(216px, 132px \+ 8vw, 288px\), 1px\) minmax\(0, 1fr\);\n {2}grid-template-rows: auto auto minmax\(0, 1fr\);\n {2}column-gap: 32px;\n\}/,
  );
  // (0.6.841) No head any more (it held the pill of the conversation until 0.6.810): its first row is empty.
  assert.doesNotMatch(css + html, /library-head\b/);
  assert.match(css, /#library-view > \.library-filters \{\n {2}grid-column: 1;\n {2}grid-row: 2 \/ 4;\n {2}margin-bottom: 20px;\n\}/);
  assert.match(
    css,
    /#library-view > \.library-creations \{\n {2}grid-column: 2;\n {2}grid-row: 3;\n {2}min-height: 0;\n {2}padding: 8px 36px 48px 0;\n/,
  );
  // (0.6.624) 8 px at the top of the sheet, 8 px less under the line above it: room for the edges of a pile.
  assert.match(css, /\.library-line \{[^}]*margin: 0 36px 8px 0;/);
  assert.match(css, /#library-view > \.library-creations \{[^}]*overflow-y: auto;/);
  // (Merged with 0.6.478) Under the window at the bottom right, however tall it is with the queue of the Studio, and
  // 56 px more (280 px fixed, as 224 + 56, left the last row under a window that lists the queue).
  const sheet = css.match(
    /body\[data-work-mini~='corner'\] #library-view > \.library-creations \{\n {2}(.*);/,
  );
  assert.equal(sheet?.[1], 'padding-bottom: calc(var(--work-mini-height, 224px) + 56px)');
  // (0.6.567) As before the 0.6.566, which he took back: a space between the takes, rounded, their line at rest.
  // (0.6.622, maquette D1) Its filet ivory at 16 %, at 42 % under the pointer, corners of 8; its focus ring 2 px ivory.
  assert.match(css, /:is\(#library-view, #bobine-view\) \.library-tile::after \{[^}]*box-shadow: inset 0 0 0 1px rgba\(238, 232, 222, 0\.16\);/);
  assert.match(css, /:is\(#library-view, #bobine-view\) \.library-tile:hover::after \{\n {2}box-shadow: inset 0 0 0 1px rgba\(238, 232, 222, 0\.42\);/);
  assert.match(css, /:is\(#library-view, #bobine-view\) \.library-pick:focus-visible \{\n {2}outline: 2px solid #eee8de;/);
  // (0.6.621) Each take at the place the sheet gives it (library.mjs, justify): no row of the page sizes them any more.
  assert.doesNotMatch(css, /\.library-row|\.library-day|flex: var\(--ratio, 1\) 1 calc\(/);
  assert.match(css, /#library-view #library-grid \.library-tile \{[^}]*position: absolute;[^}]*width: var\(--tile-w, 160px\);/);
  // (0.6.566) No action on a take of the Archives: its bin alone, the rest once it is opened.
  assert.doesNotMatch(css, /#library-view \.library-tile \.output-actions|@container library-tile/);
  assert.doesNotMatch(css, /\.library-pill|\.library-project-more|\.library-title|\.library-doors/);
  // (0.6.625) Nothing left of the fil nor of the kinds in the head of the Archives. The panel of filters: a card of
  // glass, corners of 14, an ivory edge at 7 %; its title in mono 11 px, « Tout remettre » lilac; the titles of its
  // sections in mono 10.5 px, 22 px above and 9 px under; lines of 29 px (the name 13 px, the number mono 11 px), the
  // chosen ones ivory on ivory at 8 %; FORMAT in chips, one without a take paler; « Sans projet » in italics; the
  // picture of a project 22 px, grey until it is chosen.
  assert.doesNotMatch(css, /\.thread\[data-scope='all'\]|\.thread-choice-count|\.thread-menu\.is-shelf|\.library-kind\b|\.library-thread/);
  // (0.6.870, « on a l'impression que c'est tout collé, peut-être trop arrondi aussi ») No card: a hairline at its right.
  const filters = css.match(/\n\.library-filters \{[^}]*\}/)[0];
  assert.match(filters, /border-right: 1px solid rgba\(238, 232, 222, 0\.08\);/);
  assert.doesNotMatch(filters, /border-radius|background|box-shadow/);
  // Its search stays, its sections scroll under it.
  assert.match(css, /\.library-sections \{[^}]*overflow: hidden auto;/);
  assert.match(css, /\.library-filters-title \{[^}]*font: 400 11px\/1 var\(--font-mono\);[^}]*text-transform: uppercase;/);
  assert.match(css, /\.library-reset \{[^}]*color: #eee8de;/);
  assert.match(css, /\n\.library-section-title \{\n {2}margin: var\(--air\) 0 10px 8px;[^}]*font: 400 10\.5px\/1 var\(--font-mono\);/);
  assert.match(css, /\.library-choice \{[^}]*height: var\(--row\);[^}]*font: 400 13\.5px\/1 var\(--font-ui\);/);
  // (0.6.870) What is chosen is ivory; it has a ground only once its section filters.
  assert.match(css, /\.library-choice:is\(\[aria-checked='true'\], \[aria-checked='mixed'\]\) \{\n {2}color: #eee8de;\n\}/);
  assert.match(
    css,
    /:is\(\.library-section\.is-filtered, \.library-talks-window\) \.library-choice\[aria-checked='true'\] \{\n {2}background: rgba\(238, 232, 222, 0\.08\);/,
  );
  assert.match(css, /\.library-choice-count \{[^}]*font: 400 11px\/1 var\(--font-mono\);/);
  assert.match(css, /\.library-chip \{[^}]*font: 400 11px\/1 var\(--font-mono\);/);
  assert.match(css, /\.library-chip\.is-empty \{\n {2}opacity: 0\.45;/);
  assert.match(css, /\.library-cover \{[^}]*width: 22px;[^}]*opacity: 0\.7;/);
  // (0.6.870, « quand l'image elle est blanche, on les voit pas ») The marks of a take on the dark pane of its number, in
  // the Archives and (0.6.871) in the Studio: the ground of the drawing itself, which so is in its middle; nothing
  // blurred behind it (thousands of takes scroll).
  const pane = css.match(
    /\n:is\(#library-view, #bobine-view\) :is\(\.library-star, \.library-like, \.library-dislike, \.library-cast-mark\) svg \{[^}]*\}/,
  )[0];
  assert.match(pane, /width: var\(--pane\);\n {2}height: var\(--pane\);\n {2}padding: var\(--pane-air\);/);
  assert.match(pane, /background: rgba\(7, 6, 9, 0\.74\);/);
  assert.doesNotMatch(pane, /blur|filter/);
  // (0.6.871, « ça part vers la gauche ») A number in the middle of its label: no space after its last figure.
  const label = css.match(/\n:is\(#library-view, #bobine-view\) \.library-number \{[^}]*\}/)[0];
  assert.match(label, /min-width: 20px;[^}]*justify-content: center;/);
  assert.doesNotMatch(label, /letter-spacing/);
  // (0.6.623) No bin on a take any more: it is chosen, then « Supprimer » in the bar of the choice; a take chosen, its
  // label in lilac and a lilac filet of 2 px.
  assert.doesNotMatch(css, /\.library-del\b/);
  assert.match(css, /#library-view \.library-tile\.is-chosen \.library-number \{\n {2}background: #eee8de;/);
  assert.match(css, /#library-view \.library-tile\.is-chosen::after \{\n {2}box-shadow: inset 0 0 0 2px #eee8de;/);
  assert.match(css, /\.library-bar \{[^}]*bottom: 28px;[^}]*height: 52px;[^}]*background: #161615;/);
  // (0.6.830) In the middle of the takes, in the column of the sheet: never on the panel of filters.
  assert.match(css, /#library-view > \.library-bar \{\s*grid-column: 2;\s*left: calc\(50% - 22px\);/);
  // (0.6.830) While takes are chosen, a narrow tile that is no favorite gives the room of its star to its number.
  assert.match(
    css,
    /#library-grid\.is-choosing \.library-tile\.is-narrow:not\(\.is-favorite\) \.library-star \{\s*display: none;/,
  );
  // (0.6.622) Nothing written on a tile but its number, its kind, its star and « Je n'aime pas »: its prompt, where and
  // when it was made in its fiche, under it.
  assert.doesNotMatch(css, /\.library-veil|\.library-prompt|\.library-meta|\.library-listen|\.library-sound-head/);
  assert.match(css, /:is\(#library-view, #bobine-view\) \.library-number \{[^}]*height: 20px;[^}]*background: rgba\(7, 6, 9, 0\.74\);[^}]*font: 400 11px\/1 var\(--font-mono\);/);
  assert.match(css, /#library-view \.library-fiche \{[^}]*width: min\(320px, 100%\);[^}]*pointer-events: none;/);
  assert.match(css, /\.library-fiche-prompt \{[^}]*-webkit-line-clamp: 3;/);
  assert.doesNotMatch(css, /library-words|library-top|project-empty/);
  // Nothing left of the home page in the sheet.
  assert.doesNotMatch(css, /home-view|\.home-header|project-card|project-cover|project-grid|#home-open|data-view='home'/);
});

test('a page of its own: the conversation kept first, then the library on screen, on a project or on all', async () => {
  const source = await readFile(new URL('../public/app.js', import.meta.url), 'utf8'),
    state = { status: {}, view: 'chat' },
    shown = [];
  let rendered = 0;
  const context = {
    libraryUI: { show: options => shown.push(options) },
    ...sessionCopies,
    state,
    document: { body: { dataset: { chat: 'open' } } },
    $: () => ({ setAttribute() {} }),
    updateControls() {},
    notice() {},
    sayInput() {},
    assetsUI: { flush: async () => true },
    persistConversation: async () => true,
    requestSettingsClose: action => action(),
    projectUI: { render: () => rendered++ },
  };
  runInNewContext(
    source.slice(source.indexOf('function showLibrary('), source.indexOf('async function newConversation(')) +
      ';this.page=showLibrary;',
    context,
  );
  await context.page();
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(state.view, 'library');
  assert.equal(state.libraryProject, 'all');
  assert.equal(rendered, 1);
  assert.equal(context.document.body.dataset.chat, undefined);
  // On a project: the library on it.
  await context.page({ project: 'p1' });
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(state.view, 'library');
  assert.equal(state.libraryProject, 'p1');
  assert.deepEqual(
    shown.map(options => options.project),
    [undefined, 'p1'],
  );
  // (0.6.841, Léo le 05/12) From the Studio, the small window of the conversation stays open over the Archives (it
  // was folded on the way); from the Chat, above, there is none.
  state.view = 'studio';
  context.document.body.dataset.chat = 'open';
  await context.page();
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(state.view, 'library');
  assert.equal(context.document.body.dataset.chat, 'open');
});

test('the model in its capsule: one icon ⏻ whatever its state, a dot says it, its name beside; the gear wears the update', async () => {
  const css = await read('moodix.css'),
    app = await read('app.js'),
    html = await read('index.html');
  assert.match(app, /\$\('toggle-engine'\)\.replaceChildren\(icon\('power'\)\);/);
  assert.doesNotMatch(app, /icon\(paused \|\| running \? 'stop' : 'play'\)/);
  // Its name and tooltip as before.
  assert.match(app, /\$\('toggle-engine'\)\.setAttribute\('aria-label', engineLabel\);\n {2}\$\('toggle-engine'\)\.title = engineLabel;/);
  // The name of the model beside it, from the library of models, or its file.
  assert.match(app, /\$\('engine-name'\)\.textContent =\n {4}model\?\.name \|\|/);
  assert.match(css, /#top \.engine-button::after \{[^}]*top: 5px;[^}]*right: 5px;[^}]*width: 6px;[^}]*height: 6px;/);
  assert.match(css, /#top \.engine-button\.is-running::after \{\n {2}background: #78c08f;/);
  // (0.6.281) Amber: the colour of the alert (#e0a35c, written before it, never acted).
  assert.match(css, /#top \.engine-button\.is-running\.is-busy::after,\n#top \.engine-button\.is-paused::after \{\n {2}background: var\(--alert\);/);
  assert.match(css, /:root \{\n  --alert: #e7b76a;\n\}/);
  // While the model loads, its dot breathes; still with less motion asked.
  assert.match(css, /#top \.engine-button\.is-running\.is-busy::after \{\n {2}animation: mdx-engine-wait 1\.6s ease-in-out infinite;/);
  assert.match(css, /@media \(prefers-reduced-motion: reduce\) \{\n {2}#top \.engine-button\.is-running\.is-busy::after \{\n {4}animation: none;/);
  // (0.6.595) A box of 36 px, corners of 8: the switch, the name alone (« ChatGPT », « Claude », the local model),
  // a filet, the gear. No badge « Distant » (amber is for the alerts): where the messages go is in the bubble of the
  // name.
  assert.match(css, /\.top-capsule \{[^}]*height: 36px;/);
  assert.match(css, /\.top-engine-name \{[^}]*font: 500 14px\/1\.2 var\(--font-ui\);/);
  assert.doesNotMatch(html + css + app, /engine-remote|top-engine-remote|>Distant</);
  assert.match(app, /if \(s\.remote\?\.leaves\) \$\('engine-name'\)\.dataset\.tip = `Modèle de chat distant : vos messages partent chez \$\{goesTo\}\.`;/);
  // A dot of the accent, 7 px, on the gear when an update is there.
  assert.match(css, /#top \.top-settings\.has-update::after \{[^}]*width: 7px;[^}]*height: 7px;[^}]*background: var\(--accent\);/);
  assert.match(app, /opener\.classList\.toggle\('has-update', state\.updateAvailable\);/);
});

test('the window of the pencil: its name, its project in a menu, drawn like the window of a project', async () => {
  const html = await read('index.html'),
    css = await read('moodix.css');
  const dialog = html.match(/<dialog id="conversation-dialog"[^]*?<\/dialog>/)?.[0] ?? '';
  assert.match(dialog, /<h2 id="conversation-dialog-title">Renommer ou déplacer la conversation<\/h2>/);
  assert.match(dialog, /<label for="conversation-name">Nom<\/label><input id="conversation-name" type="text" maxlength="120"/);
  // « Projet » is a menu, not a field to type in.
  // A menu as those of the fil (16/11), the select hidden keeping the choice.
  assert.match(dialog, /<label for="conversation-project-button">Projet<\/label><div class="project-picker"><button type="button" id="conversation-project-button" class="project-picker-button" aria-haspopup="listbox"/);
  // Its own class: a menu of the fil (« .thread-menu ») is one open over the page.
  assert.match(dialog, /<div id="conversation-project-menu" class="project-picker-menu" role="listbox"/);
  assert.match(dialog, /<select id="conversation-project" hidden aria-hidden="true" tabindex="-1"><\/select>/);
  assert.match(dialog, /<button id="conversation-save" type="submit" class="primary">Enregistrer<\/button>/);
  // Centred and framed as the window of a project: the same rules, not a copy of them.
  assert.match(css, /#project-dialog,\n#conversation-dialog \{\n {2}position: fixed;\n {2}inset: 0;\n {2}margin: auto;/);
  assert.match(css, /#project-dialog footer,\n#conversation-dialog footer \{\n {2}display: flex;/);
  assert.match(css, /#project-name,\n#conversation-name,\n#conversation-project-button \{\n {2}min-height: 42px;/);
});

test('nothing left of the panel of files in the styles', async () => {
  for (const name of ['moodix.css']) {
    const css = (await read(name)).replace(/\/\*[^]*?\*\//g, '');
    assert.doesNotMatch(css, /assets-panel|assets-tabs|asset-pane|#resource-|\.resource-|files-button|data-files|resources-grid/, name);
  }
});

test('the welcome: no logo, no title (0.6.562); a box of glass, which says « Écrivez à Moodix… » when no example is written over it', async () => {
  const html = await read('index.html'),
    css = await read('moodix.css');
  const welcome = html.slice(html.indexOf('<div id="welcome"'), html.indexOf('<form class="composer"'));
  // (0.6.562, his word of 1/12: « Racontez-moi votre idée, ça dégage ») No title above the box: the fil, then the box.
  assert.equal(welcome.trim(), '<div id="welcome" class="welcome"></div>');
  assert.doesNotMatch(html, /Racontez-moi|welcome-logo|mdx-white/);
  // (0.6.595) Its fixed hint went: examples are written over it on the welcome of the Chat (prompt-examples.mjs,
  // tests/prompt-examples.mjs); « Écrivez à Moodix… » in a conversation, in the Studio, once they stop.
  assert.match(html, /<textarea id="prompt" rows="1" maxlength="100000" placeholder="Écrivez à Moodix…"><\/textarea>/);
  assert.doesNotMatch(html + (await read('app.js')), /quelques mots suffisent/);
  // Being written in: its border of 1 px a little lighter, no ring around it; the box of glass.
  assert.match(css, /\.composer:has\(textarea:focus-visible\),\n\.composer:focus-within \{\n {2}outline: none;/);
  assert.match(css, /:root:not\(\[data-theme='light'\]\) #chat-form\.composer \{[^}]*background: var\(--glass\);/);
  assert.match(css, /:root:not\(\[data-theme='light'\]\) #chat-form\.composer:focus-within \{\n {2}border-color: rgba\(238, 232, 222, 0\.17\);/);
  // Joindre of 34 px (corners of 8), Envoyer of 38 px (corners of 10).
  assert.match(css, /#chat-form #attach \{[^}]*width: 34px;[^}]*height: 34px;/);
  assert.match(css, /#chat-form \.send-button \{[^}]*width: 38px;[^}]*height: 38px;/);
  // (0.6.454) The share of the context is a ring in the bar of the box (the test after this one): nothing left of the
  // line under the box, hidden until the pointer came over the box.
  assert.doesNotMatch(css, /context-track|#chat-form:hover ~ \.context-meter/);
  // (0.6.595) Nothing left of the shortcuts under the box, nor of the label they put in it.
  assert.doesNotMatch(css, /\.suggestions|suggestion-rule|\.prompt-label/);
  // (The fil was just above the box until « Scope » put it in the bar; its rule there went with its move, 0.6.884.)
  assert.doesNotMatch(css, /\.workspace > \.thread/);
  assert.match(css, /\.workspace :where\(#chat-panel\):has\(> :where\(#chat-area\) > #messages:empty\) \.composer-region \{[^}]*padding: 0 0 96px;[^}]*overflow: visible;/);
  // The icon folds in 0,45 s, still when less motion is asked.
  assert.match(css, /\.prompt-icon \{[^}]*height: 96px;[^}]*transition: height 0\.45s cubic-bezier\(0\.2, 0\.8, 0\.2, 1\);/);
  assert.match(css, /\.prompt-icon\.is-folded \{\n {2}height: 0;\n\}/);
  assert.match(css, /@media \(prefers-reduced-motion: reduce\) \{\n {2}\.prompt-icon \{\n {4}transition: none;\n {2}\}\n {2}\.prompt-icon :is\(\.pi-perfo, \.pi-frames, \.pi-sun, \.pi-bars span, \.pi-cube, \.pi-reel\) \{\n {4}animation: none;/);
  // Its caret never blinks: no animation on it.
  assert.doesNotMatch(css, /\.prompt-example-caret \{[^}]*animation/);
});

test('(0.6.454) the share of the context is a ring at the left of the dictation, in the bar of the box of the Chat and of the Studio', async () => {
  // agent-studio-maquette.md (25/11): at the left of Envoyer; 27/11, the micro there: « donc le contexte à gauche de dictée ».
  const html = await read('index.html'),
    css = await read('moodix.css');
  const tools = html.slice(html.indexOf('<div class="send-tools">'), html.indexOf('</form>'));
  const order = [...tools.matchAll(/ id="([\w-]+)"/g)].map(([, id]) => id);
  // (0.6.569) The conversation vocale is gone, its button with it: the ring, then the dictation.
  assert.deepEqual(order, ['compose-state', 'composer-recover', 'cancel', 'context-meter', 'dictate', 'send']);
  // Still a progress bar for screen readers and the keyboard; nothing of it left under the box.
  assert.match(tools, /<div id="context-meter" class="context-meter" role="progressbar" tabindex="0" aria-label="Contexte utilisé dans cette conversation" aria-valuemin="0">/);
  assert.equal(html.match(/id="context-meter"/g).length, 1);
  assert.doesNotMatch(html, /context-track/);
  // 20 px, a stroke of 2: its ground, then two arcs from its foot to its top, one by the right, one by the left, each
  // of a length of 100.
  const ring = tools.slice(tools.indexOf('<svg class="context-ring"'), tools.indexOf('</svg>', tools.indexOf('<svg class="context-ring"')));
  assert.match(ring, /viewBox="0 0 20 20" aria-hidden="true"><circle class="context-ring-ground" cx="10" cy="10" r="9"\/>/);
  assert.deepEqual(
    [...ring.matchAll(/<path class="context-ring-fill" pathLength="100" d="([^"]+)"\/>/g)].map(([, path]) => path),
    ['M10 19A9 9 0 0 1 10 1', 'M10 19A9 9 0 0 0 10 1'],
  );
  const rule = selector => css.match(new RegExp('\\n' + selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + ' \\{[^}]*\\}'))?.[0] ?? '';
  // In a room of 34 × 34, 4 px from the micro (the bar puts 13 between its tools).
  assert.match(rule('#chat-form .context-meter'), /width: 34px;\n {2}height: 34px;[^}]*margin-right: -9px;[^}]*cursor: help;/);
  assert.match(rule('.context-ring'), /width: 20px;\n {2}height: 20px;/);
  assert.match(rule('.context-ring circle,\n.context-ring path'), /fill: none;\n {2}stroke-width: 2;/);
  assert.match(rule('.context-ring-ground'), /stroke: rgba\(238, 232, 222, 0\.13\);/);
  // Filled from its foot by the share (0 to 100, without a unit: context-meter.mjs), in 0,6 s; none with less motion.
  assert.match(
    rule('.context-ring-fill'),
    /stroke: rgba\(238, 232, 222, 0\.6\);\n {2}stroke-linecap: butt;\n {2}stroke-dasharray: 100 100;\n {2}stroke-dashoffset: calc\(100 - var\(--context-used, 0\)\);\n {2}transition:\n {4}stroke-dashoffset 0\.6s ease,/,
  );
  assert.match(css, /@media \(prefers-reduced-motion: reduce\) \{\n {2}\.context-ring-fill \{\n {4}transition: none;/);
  // Amber from 90 %, the one colour of alert.
  assert.match(css, /\n\.context-meter\[data-warning='near'\] \.context-ring-fill,\n\.context-meter\[data-warning='full'\] \.context-ring-fill \{\n {2}stroke: var\(--alert\);/);
  assert.match(css, /--alert: #e7b76a;/);
  // None before the first message; none while something runs: « 42 % » in its place, at the left of Interrompre.
  assert.match(css, /\n\.workspace :where\(#chat-panel\):has\(> :where\(#chat-area\) > #messages:empty\) \.context-meter \{\n {2}display: none;/);
  assert.match(css, /\n#chat-form \.send-tools:has\(> #cancel:not\(\[hidden\]\)\) > \.context-meter \{\n {2}display: none;/);
  // Its bubble: the tokens in mono under the share, the warning in amber (help-tips.mjs).
  assert.match(rule('.help-line.is-mono'), /font: 400 12px\/1\.6 var\(--font-mono\);/);
  assert.match(rule('.help-line.is-warn'), /color: var\(--alert\);/);
});

test('(0.6.454) Moodix AI opened in the Studio before the first message: no panel, the box alone is the window', async () => {
  // agent-studio-maquette.md, A (25/11): the panel of 700 px held the box alone, its glass in the glass of the panel, over
  // an empty band. The box takes the glass and the shadow of the panel, at the size it has in a conversation.
  const css = await read('moodix.css');
  // (0.6.900) What reads the empty conversation is its panel, no longer the whole page (see the sheet).
  const page = "body[data-view='studio'][data-chat='open'] .workspace",
    empty = ':has(> :where(#chat-area) > #messages:empty)',
    at = page + ' :where(#chat-panel)' + empty;
  const rule = selector => {
    const start = css.indexOf('\n' + selector + ' {');
    return start < 0 ? '' : css.slice(start, css.indexOf('}', start));
  };
  const panel = rule(page + ' > .chat-panel' + empty),
    box = rule(":root:not([data-theme='light']) " + at + ' #chat-form.composer');
  for (const part of ['padding-top: 0;', 'border-color: transparent;', 'background: transparent;', 'box-shadow: none;'])
    assert.ok(panel.includes(part), part);
  // The middle of the box (122 px high) on the middle of the window.
  assert.match(panel, /--chat-foot: calc\(50% - 61px\);/);
  assert.match(rule(at + ' .composer-region'), /padding-bottom: 0;/);
  for (const part of [
    'min-height: 100px;',
    'padding-top: 16px;',
    'border-color: rgba(238, 232, 222, 0.17);',
    'background: rgba(16, 16, 15, 0.86);',
    'box-shadow: 0 30px 90px rgba(0, 0, 0, 0.5);',
  ])
    assert.ok(box.includes(part), part);
  assert.match(rule(at + ' #chat-form .composer-tools'), /margin-top: 10px;/);
  // The same box in a conversation: as high, its tools as far.
  assert.match(css, /\.workspace :where\(#chat-panel\):not\(:has\(> :where\(#chat-area\) > #messages:empty\)\) #chat-form\.composer \{\n {2}min-height: 100px;\n {2}padding-top: 16px;/);
  assert.match(css, /\.workspace :where\(#chat-panel\):not\(:has\(> :where\(#chat-area\) > #messages:empty\)\) #chat-form \.composer-tools \{\n {2}margin-top: 10px;/);
});

test('the logo opens the accueil, a new conversation in the project in hand, from any view (16/11)', async () => {
  const app = await read('app.js'),
    source = app.slice(app.indexOf('function goHome('), app.indexOf("$('brand-home').onclick"));
  for (const [view, libraryProject, project] of [
    ['studio', undefined, 'p1'],
    ['chat', undefined, 'p1'],
    // The Pellicule of one project: the accueil of that project; of all of them, the conversation's.
    ['library', 'p2', 'p2'],
    ['library', 'all', 'p1'],
  ]) {
    const state = { view, projectId: 'p1', libraryProject },
      done = [];
    const context = {
      state,
      document: { body: { dataset: { chat: 'open' } } },
      requestSettingsClose: run => run(),
      switchView: async (kind, apply) => {
        done.push(['view', kind]);
        apply();
      },
      projectUI: { render() {} },
      updateControls() {},
      newConversation: async into => done.push(['new', into]),
    };
    runInNewContext(source + '\nthis.goHome = goHome;', context);
    context.goHome();
    await new Promise(resolve => setTimeout(resolve, 0));
    assert.deepEqual(done, [['view', 'chat'], ['new', project]], view);
    // « + Nouvelle conversation » of the Pellicule: the welcome in the project it names.
    done.length = 0;
    state.view = view;
    context.goHome('p3');
    await new Promise(resolve => setTimeout(resolve, 0));
    assert.deepEqual(done, [['view', 'chat'], ['new', 'p3']], view + ', a project named');
    assert.equal(state.view, 'chat');
    assert.equal(context.document.body.dataset.chat, undefined, 'the chat of the Studio is folded');
  }
  // Nothing while the application updates or closes.
  const busy = { state: { view: 'studio', updating: true }, requestSettingsClose: () => assert.fail('not while it updates') };
  runInNewContext(source + '\nthis.goHome = goHome;', busy);
  busy.goHome();
});

test('the Éclipse of the top bar is a filled shape: not the stroke of the pictures of the bar', async () => {
  const { readFile } = await import('node:fs/promises');
  const css = await readFile(new URL('../public/moodix.css', import.meta.url), 'utf8');
  // (More specific than `.top-bar svg`, which gives every picture of the bar a stroke of 1.7.)
  assert.match(css, /\.top-brand \.brand-eclipse \{\r?\n  stroke: none;\r?\n\}/);
});

test('a very narrow window: the Éclipse alone never goes over « Chat »', async () => {
  const css = await read('moodix.css');
  // 520 px or less: 12 px on each side, two gaps of 8 px, the three places in the middle (some 190 px); each side
  // column has half of what is left, the Éclipse 32 px with its box (7 px of it over the margin).
  assert.match(css, /@media \(max-width: 520px\) \{\n {2}\.top-bar \{\n {4}padding: 0 12px;\n {2}\}/);
  assert.match(css, /@media \(max-width: 760px\) \{\n {2}\.top-bar \{\n {4}gap: 8px;/);
  const side = width => (width - 2 * 12 - 2 * 8 - 190) / 2;
  assert.ok(side(320) >= 32 - 7);
  // No rule left for the word, nor for 400 px.
  assert.doesNotMatch(css, /@media \(max-width: 400px\)/);
});
