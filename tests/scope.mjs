import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const read = async name => (await readFile(new URL('../' + name, import.meta.url), 'utf8')).replace(/\r\n/g, '\n');
// (0.6.880) « Scope » is melted into moodix.css. (0.6.882) Everything before it is in a cascade layer, `avant`, and it
// wins by standing out of that layer, not by `!important`: its rules are the last section of the sheet, from its
// title on (`above`); what of it is still decided by weight is the end of the layer (`within`).
const WITHIN = '/* ───────── « Scope » (0.6.875), ce qui s\'y décide encore au poids',
  CLOSED = '\n/* Fin de la couche `avant`. */\n}\n',
  ABOVE = '\n/*\n * « Scope » (0.6.875)';
const parts = async () => {
  const css = await read('public/moodix.css'),
    [from, closed, at] = [css.indexOf(WITHIN), css.indexOf(CLOSED), css.indexOf(ABOVE)];
  assert.ok(from > 0 && closed > from && at > closed, 'the two parts of Scope in moodix.css');
  return { css, before: css.slice(0, from), within: css.slice(from, closed), above: css.slice(at + 1) };
};
const scope = async () => {
  const { within, above } = await parts();
  return within + '\n' + above;
};

test('« Scope » is the last section of moodix.css, above the layer of everything before it (0.6.880, 0.6.882)', async () => {
  const [page, server] = await Promise.all(['public/index.html', 'server.mjs'].map(read));
  assert.match(page, /<link rel="stylesheet" href="\/moodix\.css">\n {2}<link rel="stylesheet" href="\/distribution\.css">\n(?! {2}<link rel="stylesheet")/);
  assert.ok(!page.includes('scope.css') && !server.includes('scope.css'));
  await assert.rejects(readFile(new URL('../public/scope.css', import.meta.url)));
  const { css, before, within, above } = await parts();
  // One layer, opened at the head of the sheet and closed just before « Scope »; the other sheet is in it too.
  assert.match(css, /^\/\*[^]*?\*\/\n@layer avant \{\n/);
  assert.equal(css.split('@layer avant {').length, 2);
  assert.ok(css.endsWith(above) && above.length > 8000);
  assert.match(await read('public/distribution.css'), /^\/\*[^]*?\*\/\n@layer avant \{\n[^]*\n\/\* Fin de la couche `avant`\. \*\/\n\}\n$/);
  // Above the layer nothing needs an `!important`: a rule out of a layer wins over every rule in it.
  assert.doesNotMatch(above, /:[^;{}]*!important\s*;/);
  // In the layer, the `!important` of « Scope » that are left are those an older one stands against (a display under
  // [hidden], an outline under :focus-visible, the page dimmed behind a window), and the two that hold for
  // everything: one radius, no blur. 166 before the layer.
  const kept = [...within.matchAll(/^\s*([a-z-]+):[^;]*!important;/gm)].map(found => found[1]);
  assert.ok(kept.length <= 24, String(kept.length));
  assert.deepEqual(
    [...new Set(kept)].sort(),
    ['-webkit-backdrop-filter', 'backdrop-filter', 'background', 'border-radius', 'color', 'display', 'filter', 'opacity', 'outline', 'transform'],
  );
  // (An animation sets the same property on the element, and only an `!important` holds it back: the pill of a
  // creation done.)
  assert.match(within, /#top \.conv-pill,\n#top \.conv-dictate \{\n {2}background: transparent !important;\n\}/);
  // (0.6.885) Two that were held back so and are not any more: the case called by « Créer » greyed lights up again
  // (studio-called), and the line from Début to Fin lost the gradient the code was still sizing.
  assert.match(above, /#atelier \.studio-prompt-field,\n\.workspace #chat-form\.composer,\n\.workspace \.library-find \{\n {2}border-color: transparent;\n {2}background: var\(--scope-field\);\n {2}box-shadow: none;\n\}/);
  assert.match(above, /#atelier \.studio-span-line \{\n {2}background: rgba\(238, 232, 222, 0\.3\);\n\}/);
  assert.doesNotMatch(css, /studio-span-line \{[^}]*linear-gradient/);
  // (0.6.885) The name of the bobine is cut by « … » where the bar has no more room, well before the project's.
  assert.match(above, /#top \.top-fil \.bobine-fil \{\n {2}width: auto;\n {2}flex: 0 100 auto;\n {2}min-width: 0;\n {2}gap: 2px;\n\}/);
  assert.match(css, /#top \.bobine-fil button\.montage-pick\.glass-select \{\n {2}flex: 0 1 auto;\n {2}min-width: 72px;\n {2}max-width: none;\n\}/);
  assert.doesNotMatch(css, /#top \.bobine-fil \.glass-select-text \{\n {2}overflow: visible;/);
  // What it always beat is gone from the rest of the sheet (0.6.880): every blur of an element out of the room,
  // every corner radius of what the one radius covers.
  assert.ok((before.match(/^\s*(?:-webkit-)?backdrop-filter:/gm) ?? []).length <= 8);
  assert.ok((before.match(/^\s*border(?:-[a-z]+-[a-z]+)?-radius:/gm) ?? []).length <= 60);
});

test('« Scope »: one radius, no blur, one matter taken from the room', async () => {
  const css = await scope();
  assert.match(css, /--scope-r: 2px;/);
  // The keys and the fields are a thin white veil: they take the tint of the room in hand (a warm tone on a cold room
  // was what he found ugly, 12/12), and nothing of the page is a surface of its own.
  assert.match(css, /--scope-edge: rgba\(255, 255, 255, 0\.075\);\n {2}--scope-field: rgba\(255, 255, 255, 0\.04\);\n {2}--scope-key: rgba\(255, 255, 255, 0\.07\);/);
  assert.match(css, /--scope-ground: var\(--room-bg\);/);
  assert.doesNotMatch(css, /scope-volet|rgba\(238, 232, 222, 0\.0[0-9]+\)/);
  // Only the default room is recoloured; its accent stays apart from the ivory of the text (the curve of the card,
  // the dots of a state are read by that difference).
  assert.match(css, /\.room-sample\[data-room='salle'\],\n:root:not\(\[data-theme='light'\]\) \{\n {2}--room-bg: #0b0b0a;/);
  const accent = css.match(/--accent: (#[0-9a-f]{6});/)?.[1];
  assert.ok(accent && accent !== '#eee8de');
  assert.doesNotMatch(css, /:root\[data-room=/);
  // What is a circle by nature stays one: the room, the spheres and the rings, a radio button, what spins.
  assert.match(css, /body\n {2}\*:not\(\n {4}:is\(\.room, \.room-dither, \.grain-preview, \[class\*='globe'\], \[class\*='orbit'\], \[class\*='-ring'\], \.llm-radio, \.studio-loupe\),/);
  assert.match(css, /body \*:not\(\.room, \.room \*\) \{\n {2}-webkit-backdrop-filter: none !important;\n {2}backdrop-filter: none !important;\n\}/);
  // Behind a window the page dims: a blur or a scale on it would also move what the bar borrows from it.
  assert.match(css, /:root body:has\(dialog:modal\) :is\(#top, \.workspace\),[^{]*\{\n {2}filter: none !important;\n {2}transform: none !important;\n {2}opacity: 0\.28 !important;\n\}/);
  // The grain never goes on a picture: it is not touched. The lights of the room are only kept on where the page put
  // them out (the bobine on the screen, the Archives: « le fond disparaît, c'est un bug », 12/12), never redrawn.
  assert.doesNotMatch(css, /\.room-(grain|dither)\b[^,{]*\{/);
  assert.match(
    css,
    /:root:not\(\[data-lighting='irisee'\]\) body\[data-view='studio'\]:has\(#atelier\[data-screen='reel'\]\) :is\(\.room-veil, \.room-glow\),\n:root\[data-lighting='irisee'\] body\[data-view='studio'\]:has\(#atelier\[data-screen='reel'\]\) \.room-iris,\n:root:not\(\[data-lighting='irisee'\]\) body\[data-view='library'\] :is\(\.room-veil, \.room-glow\),\n:root\[data-lighting='irisee'\] body\[data-view='library'\] \.room-iris,\n:root\[data-light='plusieurs'\]:not\(\[data-lighting='irisee'\]\) body\[data-view='library'\] \.room-halos,\n:root body\[data-view='library'\] \.room-vignette \{\n {2}display: block !important;\n\}\n:root body\[data-view='library'\] \.room-archives \{\n {2}display: none !important;\n\}/,
  );
});

test('« Scope »: one bar of 44 px of the matter of the room, no black band nor column', async () => {
  const css = await scope();
  assert.match(css, /--scope-bar: 44px;/);
  // No black band, no black column (« ça fait un T », 12/12): the bar is the room, a line under it.
  assert.match(css, /#top\.top-bar \{[^}]*height: var\(--scope-bar\);[^}]*background: transparent;\n {2}box-shadow: inset 0 -1px 0 var\(--scope-edge\);/);
  assert.doesNotMatch(css, /background: var\(--scope-black\)|linear-gradient\(\s*to right/);
  // In the window of Moodix the mark is in the title bar: nothing of the bar leans on it (the bar broke there).
  assert.match(css, /#top\.top-bar::before \{\n {2}content: '';\n {2}order: 1;\n {2}flex: 1 1 auto;\n\}/);
  assert.doesNotMatch(css, /top-brand \{\n {2}margin-right: auto/);
  // Project / conversation (or bobine), undo and redo: in the bar, never under the three places. (0.6.884) In the
  // bar for good (#top-fil, in the page itself): no fixed position lays them there any more.
  assert.match(css, /#top \.top-fil \{\n {2}order: 0;\n {2}flex: none;\n {2}display: flex;[^}]*max-width: calc\(50vw - 190px\);\n {2}height: var\(--scope-bar\);\n {2}margin-left: 9px;\n\}/);
  assert.match(css, /html\[data-fenetre\] #top \.top-brand \{\n {2}display: none;\n\}\nhtml\[data-fenetre\] #top \.top-fil \{\n {2}margin-left: 2px;\n {2}max-width: calc\(50vw - 150px\);\n\}/);
  assert.match(css, /body:not\(\[data-view='studio'\]\) #top \.bobine-fil \{\n {2}display: none;\n\}/);
  assert.doesNotMatch(await read('public/moodix.css'), /position: fixed;[^}]*left: 50px|bobine-head|bobine-thread/);
  // Settings, screen, takes and track laid on the room, lines between them.
  assert.match(css, /#atelier \.studio-block \{\n {2}border: 0;\n {2}background: transparent;\n {2}box-shadow: none;\n\}/);
  // The words under a box and the title of the Camera keep their writing (12 px at least).
  assert.doesNotMatch(css, /studio-piece-word|camera-block-title/);
});

test('the frame of the screen is the scene of the window of a take, lit by the take it shows (0.6.875)', async () => {
  const [studio, css] = await Promise.all([read('public/studio.mjs'), scope()]);
  // The same light as the window of a take (media-light.mjs), made once per take and kept.
  assert.ok(studio.includes("import { LIGHT_SIDE, channelsOf, lightPixels, paintLight } from './media-light.mjs';"));
  assert.match(studio, /const frameLights = new Map\(\);\n {2}function lightFrame\(canvas, record\) \{/);
  assert.match(studio, /if \(frameLights\.has\(key\)\) return void paintLight\(canvas, frameLights\.get\(key\)\);/);
  // A sound has no frame to light; a take being made brings its own picture; the card held keeps its veil.
  assert.match(studio, /if \(media === 'audio'\) return void paintLight\(canvas, null\);/);
  assert.match(studio, /lightFrame\(light, working \|\| gpuBlocked\(\) \? null : last\);\n {4}frame\.append\(\n {6}light,/);
  // Its ground lets the room through (« un gros carré plein, gris », 12/12), for the frame of the bobine too.
  assert.match(css, /#atelier #studio-view \.studio-frame:not\(\.is-audio\),\n#atelier \.montage-frame \{\n {2}background: color-mix\(in srgb, var\(--room-menu\) 42%, transparent\);\n\}/);
  // No line around it: it touches the lines of its zone, and two lines side by side were in each other's way (12/12).
  // The line of a take carried onto it stays its own.
  assert.match(
    css,
    /#atelier #studio-view \.studio-stage:not\(\.is-target\) \.studio-frame:not\(\.is-audio\),\n#atelier \.montage-stage:not\(\.is-target\) > \.montage-frame \{\n {2}outline: 0 !important;\n\}/,
  );
  // Empty, four marks at the middle of its sides and a faint glow, the same for the Studio and the empty bobine; never
  // in its corners, where « PRISE 65 » and « Revenir à la bobine » are laid.
  assert.match(
    css,
    /#atelier #studio-view \.studio-frame\.is-empty > \.studio-frame-fill,\n#atelier #bobine-view \.montage-frame\[data-empty='true'\] > \.montage-blank \{\n {2}--mark: rgba\(255, 255, 255, 0\.34\);\n {2}background:\n {4}linear-gradient\(var\(--mark\), var\(--mark\)\) center top 12px \/ 1px 12px no-repeat,/,
  );
  assert.doesNotMatch(css, /(left|right) 1[0-9]px (top|bottom) 1[0-9]px/);
  assert.match(css, /#bobine-view \.montage-frame \{\n {2}isolation: isolate;\n\}\n#bobine-view \.montage-frame-light \{\n {2}z-index: -1;\n\}/);
  assert.match(css, /#studio-view \.studio-frame-light,\n#bobine-view \.montage-frame-light \{\n {2}position: absolute;\n {2}top: -15%;\n {2}left: -15%;\n {2}width: 130%;\n {2}height: 130%;/);
  // A hole of the bobine stays black, as in the film.
  assert.match(css, /#atelier #bobine-view \.montage-frame\[data-hole='true'\] \{\n {2}background: #000;\n\}/);
});

test('the frame of the bobine is lit by the plan under the head (0.6.875)', async () => {
  const montage = await read('public/montage.mjs');
  assert.ok(montage.includes("import { LIGHT_SIDE, channelsOf, lightPixels, paintLight } from './media-light.mjs';"));
  // Said again only when another take comes under the head: show is called sixty times a second while the film is read.
  assert.match(montage, /function lightScreen\(record\) \{[^]*?if \(media\.lit === key\) return;\n {4}media\.lit = key;/);
  // Nothing under a take being made; by the same take as the room.
  assert.match(montage, /lightScreen\(!busy && seen\?\.source \? recordOf\(seen\.source\) : null\);/);
  assert.match(montage, /frame\.append\(blank, picture, video, caption, words, end, spare, progress\.element, glow\);/);
  assert.match(montage, /media = \{ light: glow, lit: null, video, spare,/);
});
