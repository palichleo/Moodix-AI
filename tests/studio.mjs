import { ballFor, ballOf } from '../public/camera-gesture.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
const STUDIO_ID = '57ad1000-0000-4000-8000-000000000001';
import { setupCitedTakes } from '../public/cited-takes.mjs';
import { node } from '../public/page/dessins.mjs';
import { creationsALaMain } from '../public/studio/creer.mjs';
import { assembler, poserLeMonde } from './fixtures/moodix.mjs';

// (0.6.506) The engine of a new installation as the server says it on Windows (measured on 27/11): « 2,1 Go ».
const ENGINE = 2_300_676_470;

/** The project each file dropped in the Studio was kept in (« #ref3 » of that project). */
const importedInto = [];

test('the wand of the Studio hands over its start image; a model blind to images is said (0.6.589)', async () => {
  const clip = {
    id: 'v',
    name: 'Clip',
    verb: 'create_video',
    limits: sizes,
    size: { width: 768, height: 448 },
    settings: [],
    seeded: true,
    roles: { start_image: { count: 1, media: ['image'], many: false } },
  };
  let answer = { prompt: 'An astronaut on the Moon raises his hand.', seen: 1 };
  const page = await studioPage({ create_video: [clip] }, { 'studio/enrich': () => answer });
  const { body, asked, restore } = page;
  try {
    page.mode('video');
    const wand = () => body.find('studio-enrich-go')[0],
      enriched = () => asked.filter(([route]) => route === 'studio/enrich');
    page.prompt().value = 'il lève la main';
    page.prompt().oninput();
    body.find('studio-slot')[0].ondrop({
      preventDefault() {},
      stopPropagation() {},
      dataTransfer: { files: [{ name: 'lune.png', type: 'image/png' }], setData() {} },
    });
    await new Promise(resolve => setTimeout(resolve, 5));
    await wand().onclick();
    await settle();
    assert.deepEqual(enriched().at(-1)[1], {
      prompt: 'il lève la main',
      verb: 'create_video',
      inputs: [{ role: 'start_image', source: { resource: 'r1' } }],
      conversationId: 'c1',
    });
    assert.equal(page.prompt().value, 'An astronaut on the Moon raises his hand.');
    // A model of chat that does not see images: written from the words, and said.
    answer = { prompt: 'A young man raises his hand.', unseen: 'blind' };
    page.prompt().value = 'il lève la main';
    page.prompt().oninput();
    await wand().onclick();
    await settle();
    assert.match(page.notices.at(-1), /texte seul : ce modèle de chat ne voit pas les images/);
  } finally {
    restore();
  }
});

test('a character replaced in a video: its model among the videos, a video and an image handed over, who is who', async () => {
  const clip = {
      id: 'v',
      name: 'Clip',
      verb: 'create_video',
      limits: sizes,
      size: { width: 768, height: 448 },
      settings: [],
      seeded: true,
      roles: { start_image: { count: 1, media: ['image'], many: false } },
    },
    scail = {
      id: 's',
      name: 'SCAIL-2',
      verb: 'replace_character',
      follows: true,
      seeded: true,
      roles: {
        source: { count: 1, media: ['video'], many: false, required: true },
        reference: { count: 1, media: ['image'], many: false, required: true },
      },
      settings: [
        { key: 'subject', type: 'string', maxLength: 200, default: 'person' },
        { key: 'reference_subject', type: 'string', maxLength: 200, default: 'person' },
      ],
    };
  const page = await studioPage(
    { create_video: [clip], replace_character: [scail] },
    {
      'tools/action': () => ({ requestId: 'q', plan: { parameters: {} } }),
      'tools/execute': () => ({ id: 'j', state: 'error', error: 'rien' }),
      'studio/enrich': () => ({ prompt: 'A woman in a white top wipes an apple in an orchard.', seen: true }),
    },
  );
  const { body, asked, notices, restore } = page;
  try {
    page.mode('video');
    const wand = () => body.find('studio-enrich-go')[0],
      enriched = () => asked.filter(([route]) => route === 'studio/enrich');
    // (0.6.201) The plateau is one block without a name: its rows are named.
    const blocks = () => [...body.find('studio-frames'), ...body.find('studio-pieces')].map(group => group.attributes['aria-label']),
      slots = () => body.find('studio-slot'),
      event = files => ({ preventDefault() {}, stopPropagation() {}, dataTransfer: { files, setData() {} } }),
      drop = async (index, file) => {
        slots()[index].ondrop(event([file]));
        await new Promise(resolve => setTimeout(resolve, 5));
      },
      generate = async () => {
        await body.find('studio-go')[0].onclick();
        await settle();
      },
      sent = () => asked.filter(([route]) => route === 'tools/action');
    // Both models in the one list of the videos; the first is the one that makes a clip.
    const pick = body.find('studio-model-pick')[0];
    assert.equal(pick.children.length, 2);
    assert.deepEqual(blocks(), ['Image de début']);
    pick.value = 's';
    pick.onchange();
    // Its inputs: the video and the character. No rare setting but the seed.
    assert.deepEqual(blocks(), ['Vidéo à suivre et personnage']);
    assert.deepEqual(
      body.find('studio-slot-pick').map(pick => pick.attributes['aria-label']),
      ['Ajouter la vidéo à suivre', 'Ajouter l’image du personnage'],
    );
    // (0.6.201, capture 97) The two on one row of the plateau, their words under them; no title. (0.6.204) The
    // plateau alone: « Qui est qui » left the column, each of its two fields is in the window of its piece.
    // (Its model just chosen: it says so for a moment, « is-flash ».)
    assert.deepEqual(
      body.find('studio-input-block').map(block => block.className.replace(' is-flash', '')),
      ['studio-input-block studio-plateau'],
    );
    assert.deepEqual(body.find('studio-piece-word').map(word => word.textContent), ['À suivre', 'Personnage']);
    assert.deepEqual(body.find('studio-input-title'), []);
    assert.equal(page.prompt().placeholder, 'Décrivez la vidéo avec votre personnage…');
    // (0.6.204) No window for a piece that is not given, and no block « Qui est qui » under the plateau.
    const pane = () => body.find('studio-piece-window'),
      who = () => pane()[0].find('studio-field'),
      cases = () => body.find('studio-slot-pick');
    assert.deepEqual([body.find('studio-who').length, pane().length], [0, 0]);
    assert.deepEqual(cases().map(pick => [pick.attributes['aria-haspopup'], pick.attributes['aria-expanded']]), [[undefined, undefined], [undefined, undefined]]);
    assert.equal(body.find('studio-rare')[0].children.length, 1);
    // The wand writes the prompt from the video and the character: it waits for both, not for words.
    assert.equal(wand().disabled, true);
    assert.equal(wand().title, 'Ajoutez d’abord la vidéo et le personnage');
    await wand().onclick();
    assert.equal(enriched().length, 0);
    // What the model cannot do without is asked for in plain words, nothing is sent. (0.6.253) In the bubble of
    // « Générer » greyed and pressed (generer-maquette.md), no longer on a line under it.
    page.prompt().value = 'Une femme en haut blanc mange une pomme dans un verger.';
    page.prompt().oninput();
    await generate();
    assert.match(page.said.at(-1), /Ajoutez la vidéo à suivre/);
    assert.equal(sent().length, 0);
    // An image is not a video: the slot says so and stays empty.
    await drop(0, { name: 'photo.png', type: 'image/png' });
    assert.match(notices.at(-1), /attend une vidéo/);
    await drop(0, { name: 'clip.mp4', type: 'video/mp4' });
    assert.match(slots()[0].className, /is-filled/);
    // Kept as a reference of the project of the conversation (Conversations here).
    assert.equal(importedInto.at(-1), 'inbox');
    await generate();
    assert.match(page.said.at(-1), /Ajoutez l’image du personnage/);
    await drop(1, { name: 'clip.mp4', type: 'video/mp4' });
    assert.match(notices.at(-1), /attend une image/);
    await drop(1, { name: 'perso.png', type: 'image/png' });
    // (0.6.204, capture 97) A click on the video given opens its small window, hung under it: its whole name,
    // « Qui remplacer », what it is, « Changer… » and « Retirer ». One window at a time.
    assert.deepEqual(cases().map(pick => [pick.attributes['aria-haspopup'], pick.attributes['aria-expanded']]), [['dialog', 'false'], ['dialog', 'false']]);
    cases()[0].onclick();
    assert.deepEqual(cases().map(pick => pick.attributes['aria-expanded']), ['true', 'false']);
    assert.deepEqual(body.find('studio-piece').map(piece => /is-open/.test(piece.className)), [true, false]);
    assert.deepEqual(
      [pane().length, pane()[0].attributes.role, pane()[0].attributes['aria-label'], pane()[0].children[0].className, pane()[0].children[0].textContent],
      [1, 'dialog', 'Vidéo à suivre', 'studio-window-title', 'Vidéo à suivre'],
    );
    const fields = () => who().map(field => [field.children[0].textContent, field.children[1].value, field.children[1].placeholder, field.children[1].dataset.ai]);
    assert.deepEqual(fields(), [['Qui remplacer', 'person', 'girl, handkerchief', 'setting-subject']]);
    const foot = () => pane()[0].find('studio-window-foot')[0].children.map(part => [part.className, part.textContent || part.children[0].textContent]);
    assert.deepEqual(foot(), [
      ['studio-window-said', '#ref1 · clip.mp4'],
      ['studio-window-button', 'Changer…'],
      ['studio-window-button', 'Retirer'],
    ]);
    // Each says what it is for in its « ? », as the settings do: at once under the pointer.
    const tipOf = field => field.children[0].children.find(child => /help-tip/.test(child.className)),
      first = tipOf(who()[0]);
    // (0.6.205) Its help beside the window: above its « ? », it covered the name of the window.
    assert.deepEqual([first.textContent, first.tabIndex, first.attributes.role, first.dataset.tipSide], ['?', 0, 'img', 'right']);
    assert.match(first.dataset.help, /« penguin ».*\n.*« girl, handkerchief »/s);
    assert.equal(first.attributes['aria-label'], 'Aide : ' + first.dataset.help);
    // The name and its « ? », nothing else (0.6.92: no mark « Moodix AI peut régler ce paramètre »).
    assert.equal(who()[0].children[0].children.length, 1);
    // The character: its own window, « Qui dessiner »; that of the video is closed.
    cases()[1].onclick();
    assert.deepEqual(cases().map(pick => pick.attributes['aria-expanded']), ['false', 'true']);
    assert.deepEqual([pane().length, pane()[0].attributes['aria-label']], [1, 'Personnage']);
    assert.deepEqual(fields(), [['Qui dessiner', 'person', 'woman', 'setting-reference_subject']]);
    assert.match(tipOf(who()[0]).dataset.help, /décor de l’image est laissé de côté/);
    // A click on its case again closes it.
    cases()[1].onclick();
    assert.deepEqual([pane().length, cases()[1].attributes['aria-expanded']], [0, 'false']);
    // Both given: the wand is ready, even with nothing typed, and hands the two over.
    page.prompt().value = '';
    page.prompt().oninput();
    assert.equal(wand().disabled, false);
    // Drawn again (another model and back), the wand is still ready: the page itself says so.
    page.studio.render();
    assert.equal(wand().disabled, false);
    assert.match(wand().title, /^Écrire le prompt d’après la vidéo et le personnage/);
    await generate();
    // (0.6.253) In the bubble of « Générer » greyed and pressed, no longer on a line under it.
    assert.match(page.said.at(-1), /cliquez sur la baguette/);
    await wand().onclick();
    await settle();
    assert.deepEqual(enriched().at(-1)[1], {
      prompt: '',
      verb: 'replace_character',
      source: { resource: 'r1' },
      reference: { resource: 'r2' },
      // A video or a character made in the conversation is found there.
      conversationId: 'c1',
    });
    assert.equal(page.prompt().value, 'A woman in a white top wipes an apple in an orchard.');
    // Typed in the window of the video; the Studio drawn again meanwhile (a step of a work elsewhere, another
    // format), the window is still open with what was typed.
    cases()[0].onclick();
    const subject = who()[0].children[1];
    subject.value = 'girl, handkerchief';
    subject.oninput();
    page.studio.render();
    assert.deepEqual([pane().length, who()[0].children[1].value], [1, 'girl, handkerchief']);
    await generate();
    const [, action] = sent().at(-1);
    assert.equal(action.name, 'replace_character');
    // The video and the character each alone (not a list); who is drawn is left to its default.
    assert.deepEqual(action.arguments, {
      prompt: 'A woman in a white top wipes an apple in an orchard.',
      intention: 'Personnage remplacé, demandé dans le Studio.',
      source: { resource: 'r1' },
      reference: { resource: 'r2' },
      subject: 'girl, handkerchief',
    });
    // Back to the model of the clips: its own inputs, and its own verb.
    body.find('studio-model-pick')[0].value = 'v';
    body.find('studio-model-pick')[0].onchange();
    // (0.6.202) The video and the character given stay, greyed, for the model that takes them; one line says so.
    assert.deepEqual(blocks(), ['Image de début', 'Gardées pour un autre modèle']);
    assert.deepEqual(
      body.find('studio-kept')[0].children.map(piece => [piece.children[1].textContent, piece.children[0].children[0].title]),
      [
        ['À suivre', 'Vidéo à suivre gardée : Clip ne la prend pas.'],
        ['Sujet', 'Sujet 1 gardé : Clip ne le prend pas.'],
      ],
    );
    assert.equal(body.find('studio-plateau-note')[0].children.at(-1).textContent, 'La vidéo à suivre et le sujet ne partiront pas avec Clip.');
    await generate();
    assert.equal(sent().at(-1)[1].name, 'create_video');
    assert.deepEqual(['source' in sent().at(-1)[1].arguments, 'reference' in sent().at(-1)[1].arguments], [false, false]);
  } finally {
    restore();
  }
});

test('the page module loads and offers the sizes of a format', async () => {
  const { sizeChoices } = await import('../public/studio/valeurs.mjs');
  const limits = { width: { min: 256, max: 2048, multipleOf: 32 }, height: { min: 256, max: 2048, multipleOf: 32 } };
  const { sizes, nearest } = sizeChoices({ limits }, '16:9', 768 * 448);
  assert.ok(sizes.length > 2);
  assert.ok(sizes.every(size => size.width > size.height && size.width % 32 === 0 && size.height % 32 === 0));
  assert.ok(Math.abs(nearest.width * nearest.height - 768 * 448) < 768 * 448 * 0.4);
});

test('Krea 2 offers its own sizes in the Studio, two smaller ones less and two larger ones more; another model the common ones (0.6.92)', async () => {
  // As lib/tool-catalog.mjs gives them: the limits of the family, its pipeline as `family`.
  const any = { width: { min: 64, max: 4096, multipleOf: 8 }, height: { min: 64, max: 4096, multipleOf: 8 } },
    model = (id, name, family) => ({
      id,
      name,
      family,
      direct: true,
      seeded: true,
      roles: {},
      limits: any,
      size: { width: 1024, height: 1024 },
      settings: [],
    }),
    clip = { ...model('v', 'LTX 2.5', 'ltx25'), direct: false, limits: sizes, size: { width: 768, height: 448 } };
  const page = await studioPage({
    create_image: [model('k', 'Krea 2', 'krea2'), model('m', 'MOSS Image', 'moss')],
    create_video: [clip],
  });
  const { body, restore } = page;
  // (0.6.518) What « ··· » of the resolution offers: the bar of sizes gave way to the named resolutions.
  const offered = () => resolutionShown(body).offered,
    shown = () => resolutionShown(body).size,
    each = (...list) => list.map(([width, height]) => `${width} × ${height}`),
    common = each([512, 288], [768, 448], [1024, 576], [1344, 768], [1600, 896], [1920, 1088]);
  try {
    // Krea 2 in 1:1 at its own size, 1024 × 1024 as before; from 768 × 768 to 2048 × 2048.
    assert.equal(shown(), '1024 × 1024');
    assert.deepEqual(offered(), each([768, 768], [1024, 1024], [1280, 1280], [1536, 1536], [1792, 1792], [2048, 2048]));
    assert.deepEqual(
      [body.find('studio-bar-size')[0].children.find(option => option.value === 'size:768x768')?.textContent,
        body.find('studio-bar-size')[0].children.find(option => option.value === 'size:768x768')?.dataset.note],
      // (0.6.865) Its pixels, no « 0,75K »: an image has no usual name beside them.
      ['768 × 768', ''],
    );
    chooseFormat(body, '16:9');
    assert.equal(shown(), '1344 × 768');
    assert.deepEqual(offered(), each([1024, 576], [1344, 768], [1600, 896], [1920, 1088], [2240, 1248], [2560, 1440]));
    // MOSS Image: the common sizes, the same limits; (0.6.518) and its 2K, computed on its grid (the list stops at
    // 1920 × 1088), 1K kept as it was in 16:9.
    const pick = body.find('studio-model-pick')[0];
    pick.value = 'm';
    pick.onchange();
    assert.deepEqual(offered(), [...common, '2728 × 1536']);
    assert.deepEqual([shown(), resolutionShown(body).named], ['1344 × 768', '1K']);
    // (0.6.586) Not written beside « Résolution »: (0.6.600) beside its name in the list under the screen only.
    const [menu] = body.find('studio-bar-size'),
      lit = menu.children.find(option => option.value === menu.value);
    assert.deepEqual([lit.textContent, lit.dataset.note], ['1344 × 768', '']);
    // A video model: the common sizes it accepts.
    page.mode('video');
    assert.deepEqual(offered(), common);
    assert.deepEqual(
      [body.find('studio-bar-size')[0].children.find(option => option.value === 'size:512x288')?.textContent,
        body.find('studio-bar-size')[0].children.find(option => option.value === 'size:512x288')?.dataset.note],
      // (0.6.865) No « 288p », a name nobody uses: its pixels alone.
      ['512 × 288', ''],
    );
  } finally {
    restore();
  }
});

// A named one kept across a format and a model, its size computed for each, one a model does not make greyed with why.
test('(0.6.518) the resolution is chosen apart from the format', async () => {
  // As lib/tool-catalog.mjs gives them: MiniMax H3 (a grid of 32, 2048 px at most), Wan 2.2 (16, 1280 px at most).
  const wan = { width: { min: 256, max: 1280, multipleOf: 16 }, height: { min: 256, max: 1280, multipleOf: 16 } },
    model = (id, name, family, limits) => ({
      id,
      name,
      family,
      media: 'video',
      direct: false,
      seeded: true,
      roles: {},
      limits,
      size: { width: 768, height: 448 },
      settings: [],
    });
  const page = await studioPage({
    create_image: [still],
    create_video: [model('m', 'MiniMax H3', 'minimax_h3', sizes), model('w', 'Wan 2.2', 'wan22', wan)],
  });
  const { body, restore } = page;
  const shown = () => resolutionShown(body),
    format = id => chooseFormat(body, id),
    pick = id => {
      const list = body.find('studio-model-pick')[0];
      list.value = id;
      list.onchange();
    };
  try {
    page.mode('video');
    // MiniMax H3 starts at its draft, which is 480p; the three named ones, then (0.6.600) the other sizes of the list.
    assert.deepEqual([shown().size, shown().named], ['768 × 448', '480p']);
    assert.deepEqual(
      shown().chips.map(([name, off]) => [name, off]),
      [
        ['480p', false],
        ['720p', false],
        ['1080p', false],
      ],
    );
    assert.equal(shown().chips[2][2], 'Plus long à générer');
    // No cran chosen by hand: each model at the size it starts from, as before 0.6.518. Wan 2.2 at 768 × 448 (its
    // times are measured there), which is not its 480p (848 × 480): « ··· » lit, not a cran that would change it.
    pick('w');
    assert.deepEqual([shown().size, shown().named], ['768 × 448', '···']);
    format('9:16');
    assert.deepEqual([shown().size, shown().named], ['448 × 768', '···']);
    format('16:9');
    pick('m');
    assert.deepEqual([shown().size, shown().named], ['768 × 448', '480p']);
    // 1080p, then 9:16: 1088 × 1920 (the defect seen on 30/11: it gave back 448 × 768, the draft of the model).
    shown().choose({ id: '1080p' });
    assert.equal(shown().size, '1920 × 1088');
    format('9:16');
    assert.deepEqual([shown().size, shown().named], ['1088 × 1920', '1080p']);
    format('16:9');
    // Wan 2.2 does not make 1080p: greyed with why, the nearest it makes taken, at its own size (1280 × 720).
    pick('w');
    assert.deepEqual([shown().size, shown().named], ['1280 × 720', '720p']);
    assert.deepEqual(shown().chips[2], ['1080p', true, 'Wan 2.2 fait au plus 1280 px de côté.']);
    // (Its own 768 × 448 among them, beside its 480p: one can go back to it.)
    assert.deepEqual(shown().offered, ['512 × 288', '768 × 448', '848 × 480', '1024 × 576', '1280 × 720']);
    assert.deepEqual(shown().off, [
      ['1600 × 896', 'Wan 2.2 fait au plus 1280 px de côté.'],
      ['1920 × 1088', 'Wan 2.2 fait au plus 1280 px de côté.'],
    ]);
    // A greyed one changes nothing. Back to MiniMax H3, the 1080p asked comes back.
    shown().choose({ id: '1080p' });
    assert.equal(shown().size, '1280 × 720');
    pick('m');
    assert.equal(shown().size, '1920 × 1088');
    // The 480p of Wan 2.2 is its own 848 × 480; that of MiniMax H3 its draft.
    pick('w');
    shown().choose({ id: '480p' });
    assert.equal(shown().size, '848 × 480');
    // (Lot 286) Each model is found as it was left: MiniMax H3 keeps the 1080p set on it, whatever Wan 2.2 was asked.
    pick('m');
    assert.equal(shown().size, '1920 × 1088');
    shown().choose({ id: '480p' });
    assert.equal(shown().size, '768 × 448');
    // A size of « ··· » that is none of the three: « ··· » lit; another format keeps its points.
    shown().choose({ size: '1024 × 576' });
    assert.deepEqual([shown().size, shown().named], ['1024 × 576', '···']);
    format('1:1');
    assert.deepEqual([shown().size, shown().named], ['768 × 768', '720p']);
  } finally {
    restore();
  }
});

test('revenir à un modèle retrouve ce qu’on y avait réglé : format, taille, graine (lot 286)', async () => {
  const model = (id, name, family) => ({
    id,
    name,
    family,
    media: 'video',
    direct: true,
    seeded: true,
    roles: {},
    limits: sizes,
    size: { width: 768, height: 448 },
    settings: [],
  });
  const page = await studioPage({
    create_image: [still],
    create_video: [model('a', 'LTX 2.5', 'ltx25'), model('b', 'MiniMax H3', 'minimax_h3'), model('c', 'Autre', 'autre')],
  });
  const { body, restore } = page;
  const shown = () => resolutionShown(body),
    format = () => body.find('studio-bar-format')[0].value,
    seed = () => body.find('studio-seed')[0].children[1],
    type = value => {
      seed().value = value;
      seed().oninput();
    },
    pick = id => {
      const list = body.find('studio-model-pick')[0];
      list.value = id;
      list.onchange();
    };
  try {
    page.mode('video');
    body.find('studio-more-pill')[0].onclick();
    // Sur le premier : une taille de la liste et une graine tapées.
    shown().choose({ size: '1024 × 576' });
    type('42');
    // Sur le second : un autre format, une résolution nommée, une autre graine.
    pick('b');
    chooseFormat(body, '9:16');
    shown().choose({ id: '480p' });
    const [second, sien] = [shown().size, format()];
    type('7');
    // Chacun retrouve les siens, autant de fois qu'on y revient.
    for (let tour = 0; tour < 2; tour++) {
      pick('a');
      assert.deepEqual([shown().size, format(), seed().value], ['1024 × 576', '16:9', '42']);
      pick('b');
      assert.deepEqual([shown().size, format(), seed().value], [second, sien, '7']);
    }
    // Un modèle jamais pris en main garde ce qui suit d'un modèle à l'autre : le format, la résolution nommée.
    pick('c');
    assert.deepEqual([format(), shown().named], [sien, '480p']);
  } finally {
    restore();
  }
});

test('the format frame keeps the ratio and fits its box, wide or tall', async () => {
  const { frameSize } = await import('../public/studio/valeurs.mjs');
  const box = { width: 264, height: 176 };
  assert.deepEqual(frameSize(16 / 9, box), { width: 264, height: 149 });
  assert.deepEqual(frameSize(9 / 16, box), { width: 99, height: 176 });
  assert.deepEqual(frameSize(1, box), { width: 176, height: 176 });
  for (const ratio of [16 / 9, 4 / 3, 3 / 2, 1, 2 / 3, 3 / 4, 9 / 16]) {
    const size = frameSize(ratio, box);
    assert.ok(size.width <= box.width && size.height <= box.height);
    assert.ok(Math.abs(size.width / size.height / ratio - 1) < 0.02);
  }
});

test('a proposal of Moodix AI read in the Studio’s terms, with what the assistant may change', async () => {
  const { proposedValues } = await import('../public/studio/valeurs.mjs');
  const offered = [
    { id: 'ltx', name: 'LTX 2.5', settings: [] },
    { id: 'minimax', name: 'MiniMax H3 Omni', settings: [{ key: 'language' }] },
  ];
  const values = proposedValues(
    {
      tool: 'create_video',
      workflowName: 'MiniMax H3 Omni',
      resolution: { width: 768, height: 448 },
      plan: {
        prompt: 'Un renard se lève',
        stage: 'draft',
        parameters: { width: 768, height: 448, frames: 125, fps: 24, seed: 42, language: 'fr' },
        editable: {
          prompt: true,
          parameters: [
            { key: 'frames', type: 'integer', value: 125, choices: [125, 193] },
            // « Fixe » in the workflow: shown, never changed by the pointer.
            { key: 'width', type: 'integer', value: 768, locked: 'Fixé par le workflow' },
            { key: 'height', type: 'integer', value: 448, locked: 'Fixé par le workflow' },
            { key: 'seed', type: 'integer', value: 42 },
          ],
          references: [[{ role: 'start_image' }, { role: 'reference' }]],
        },
        references: [{ role: 'start_image', resource_id: 'r1', label: 'Renard' }],
      },
    },
    offered,
  );
  assert.equal(values.workflow, 'minimax');
  assert.equal(values.prompt, 'Un renard se lève');
  assert.equal(values.promptFree, true);
  assert.equal(values.format, '16:9');
  assert.equal(values.size, '768x448');
  assert.equal(values.sizeFree, false);
  assert.ok(Math.abs(values.seconds - 125 / 24) < 1e-9);
  assert.equal(values.framesFree, true);
  assert.deepEqual(values.framesChoices, [125, 193]);
  assert.equal(values.seed, 42);
  assert.deepEqual(values.settings, { language: 'fr' });
  assert.deepEqual(values.settingsFree, { language: false });
  assert.equal(values.references.length, 1);
  assert.equal(values.source, null);
  // A continuation: its added length is counted after the overlap with its clip.
  const more = proposedValues(
    {
      tool: 'extend_video',
      workflowName: 'LTX 2.5',
      plan: {
        prompt: 'La suite',
        parameters: { width: 512, height: 288, frames: 73, fps: 24, overlap_frames: 25 },
        editable: { prompt: true, parameters: [] },
        references: [{ role: 'source_video', output_id: 'clip' }],
      },
    },
    offered,
  );
  assert.equal(more.source, 'clip');
  assert.equal(more.seconds, 2);
  assert.deepEqual(more.references, []);
});

test('another mode stops following the size of the frame it leaves', async () => {
  // Just enough of a page for the Studio to draw itself.
  class Element {
    children = [];
    style = {};
    dataset = {};
    classList = { toggle() {}, add() {}, remove() {} };
    append(...nodes) {
      this.children.push(...nodes);
    }
    prepend(...nodes) {
      this.children.unshift(...nodes);
    }
    replaceChildren(...nodes) {
      this.children = nodes;
    }
    add(option) {
      this.children.push(option);
    }
    setAttribute() {}
    removeAttribute() {}
    querySelector() {
      return new Element();
    }
    querySelectorAll() {
      return [];
    }
  }
  const page = Object.fromEntries(['studio-view', 'studio-kinds', 'studio-body'].map(id => [id, new Element()]));
  const observers = [];
  const globals = {
    document: { createElement: () => new Element(),
      createElementNS: () => new Element(),
      getElementById: id => page[id] ?? null, querySelector: () => null },
    Option: class {
      constructor(text, value) {
        Object.assign(this, { textContent: text, value, dataset: {} });
      }
    },
    ResizeObserver: class {
      constructor(callback) {
        Object.assign(this, { callback, watched: null });
        observers.push(this);
      }
      observe(target) {
        this.watched = target;
      }
      disconnect() {
        this.watched = null;
      }
    },
  };
  const before = Object.fromEntries(Object.keys(globals).map(key => [key, globalThis[key]]));
  Object.assign(globalThis, globals);
  try {
    const { setupStudio } = await import('../public/studio.mjs');
    const limits = { width: { min: 256, max: 2048, multipleOf: 32 }, height: { min: 256, max: 2048, multipleOf: 32 } };
    const workflow = (id, media) => ({
      id,
      name: id,
      roles: {},
      limits,
      size: { width: 1024, height: 576 },
      settings: [],
      seeded: true,
      media,
    });
    const info = {
      enabled: true,
      styles: [],
      tools: { create_image: [workflow('i', 'image')], create_video: [workflow('v', 'video')] },
    };
    const studio = setupStudio({
      api: async route => ({ json: async () => (route === 'studio' ? info : { runs: [] }) }),
      node: () => new Element(),
      icon: () => new Element(),
      notice() {},
      assets: {},
      viewOutput() {},
      waitForModel: async () => {},
      blocked: () => '',
      onChange() {},
      conversation: () => 'c1',
    });
    await studio.open();
    // No page of three choices any more: the Studio opens on a mode, Image first.
    assert.equal(page['studio-body'].dataset.mode, 'image');
    // (0.6.555) Objet 3D, the fourth. (0.6.600) Vidéo first: Vidéo · Image · Son · 3D.
    assert.deepEqual(
      page['studio-kinds'].children.map(tab => tab.dataset.mode),
      ['video', 'image', 'audio', 'object'],
    );
    const following = observers.at(-1);
    assert.ok(following.watched, 'the frame follows its stage');
    page['studio-kinds'].children[0].onclick();
    assert.equal(page['studio-body'].dataset.mode, 'video');
    // Still watched, the stage left was reported once more as it went.
    assert.equal(following.watched, null);
    assert.equal(observers.filter(observer => observer.watched).length, 1);
  } finally {
    Object.assign(globalThis, before);
  }
});

/**
 * (0.6.518) The resolution of the Studio as it is read: the exact size in hand, the named resolution chosen (480p ·
 * 720p · 1080p, 1K · 1,5K · 2K; « ··· » for a size of the list that is none of them, as « ··· » was lit), each named
 * one with whether it is greyed and its bubble, the sizes the model makes (`offered`, by their points), those greyed
 * with why (`off`), and the place of the one in hand in the list (`at`, `of`). (0.6.600) Read in the list
 * « Résolution » under the screen (select.studio-bar-size): the named ones first, then the other sizes of the format.
 */
function resolutionShown(body) {
  const [menu] = body.find('studio-bar-size'),
    options = menu?.children ?? [],
    named = option => String(option.value).startsWith('step:'),
    // (0.6.865) Each line its pixels (« 768 × 448 »), the usual name of a video size in its note (« 480p »).
    px = option => (named(option) || String(option.value).startsWith('size:') ? option.textContent : ''),
    step = option => String(option.value).slice(5),
    points = text => text.split(' × ').reduce((product, side) => product * Number(side), 1),
    chosen = options.find(option => option.value === menu?.value) ?? null,
    sized = options.filter(option => px(option)).sort((a, b) => points(px(a)) - points(px(b)));
  return {
    size: (chosen && px(chosen)) || null,
    named:
      !chosen || chosen.value === 'held' ? (chosen?.textContent ?? null) : named(chosen) ? step(chosen) : '···',
    chips: options.filter(named).map(option => [step(option), Boolean(option.disabled), option.title ?? '']),
    offered: sized.filter(option => !option.disabled).map(px),
    off: sized.filter(option => option.disabled).map(option => [px(option), option.title]),
    at: sized.indexOf(chosen),
    of: sized.length,
    /** Chooses the named resolution `id`, or (`size`: « 512 × 288 ») another size of the list. */
    choose: ({ id, size }) => {
      menu.value = id ? 'step:' + id : 'size:' + size.replace(' × ', 'x');
      menu.onchange();
    },
  };
}
/** (0.6.600) The format of what will be made, chosen in its list under the screen (select.studio-bar-format). */
const chooseFormat = (body, id) => {
  const [menu] = body.find('studio-bar-format');
  menu.value = id;
  menu.onchange();
};
/** (0.6.600) The formats that list offers, in its order. (0.6.866) Those it lists greyed are not offered. */
const formatsOffered = body =>
  (body.find('studio-bar-format')[0]?.children ?? []).filter(option => !option.disabled).map(option => option.value);
/** (0.6.866) The formats it lists greyed, with why. */
const formatsGreyed = body =>
  (body.find('studio-bar-format')[0]?.children ?? []).filter(option => option.disabled).map(option => [option.value, option.title]);

/** A page that remembers what each element is, with the Studio set up in it; `routes` answers its requests. */
// The view of the Studio a test set up last: locked (`inert`) while Moodix AI lays a proposal out (settle).
let lastView = null;
/** Une création qui se fait, telle que l'essai la voit : sa couche dans son cadre, et ce qu'on lui a dit (`vu`). */
const enCoursVu = node => ({ depart = '', petit = false } = {}) => {
  const couche = Object.assign(node('div', 'en-cours'), { vu: { depart, petit } });
  return {
    poser: cadre => cadre.children?.includes(couche) || cadre.append?.(couche),
    dire: dit => void Object.assign(couche.vu, dit),
    arreter: () => couche.remove(),
  };
};
async function studioPage(tools, routes = {}, options = {}) {
  // (0.6.600) Where each element was put, as a page knows it (not compared: not enumerable).
  const adopt = (parent, nodes) => {
    for (const child of nodes)
      if (child instanceof Element)
        Object.defineProperty(child, 'parentNode', { value: parent, writable: true, configurable: true });
  };
  class Element {
    constructor(tag = '', className = '', textContent = '') {
      Object.assign(this, { tag, className, textContent, children: [], style: {}, dataset: {} });
      // (0.6.600) What its classes say (the menu of a take of the Prises looks for its first entry not greyed).
      this.classList = {
        toggle() {},
        add() {},
        remove() {},
        contains: name => String(this.className).split(' ').includes(name),
      };
      // (0.6.261) An image as a browser has it (options.pageAddress): an empty address reads as the address of the page.
      if (tag === 'img' && options.pageAddress) {
        let address;
        Object.defineProperty(this, 'src', {
          enumerable: true,
          get: () => (address === undefined ? '' : address === '' ? options.pageAddress : address),
          set: value => (address = String(value)),
        });
      }
    }
    append(...nodes) {
      adopt(this, nodes);
      this.children.push(...nodes);
    }
    prepend(...nodes) {
      adopt(this, nodes);
      this.children.unshift(...nodes);
    }
    replaceChildren(...nodes) {
      adopt(this, nodes);
      this.children = nodes;
    }
    add(option) {
      this.children.push(option);
    }
    /** (0.6.600) As a page does it: the question of Moodix AI goes under the prompt this way. */
    remove() {
      if (!this.parentNode) return;
      this.parentNode.children = this.parentNode.children.filter(child => child !== this);
      this.parentNode = null;
    }
    insertBefore(child, before) {
      adopt(this, [child]);
      const at = before ? this.children.indexOf(before) : -1;
      if (at < 0) this.children.push(child);
      else this.children.splice(at, 0, child);
      return child;
    }
    get nextSibling() {
      const list = this.parentNode?.children ?? [],
        at = list.indexOf(this);
      return at < 0 ? null : (list[at + 1] ?? null);
    }
    get lastChild() {
      return this.children.at(-1) ?? null;
    }
    /** (0.6.600) The choices of a list (the format and the resolution under the screen). */
    get options() {
      return this.children;
    }
    setAttribute(name, value) {
      (this.attributes ??= {})[name] = value;
    }
    removeAttribute(name) {
      delete this.attributes?.[name];
    }
    getAttribute(name) {
      return this.attributes?.[name] ?? null;
    }
    after(...nodes) {
      const list = this.parentNode?.children;
      if (!list) return;
      adopt(this.parentNode, nodes);
      list.splice(list.indexOf(this) + 1, 0, ...nodes);
    }
    matches() {
      return false;
    }
    focus() {}
    contains(element) {
      return this === element || this.children.some(child => child instanceof Element && child.contains(element));
    }
    querySelector(selector) {
      // (0.6.600) Elements looked for by their tags alone are found (the clip or the sound the bar under the screen
      // reads); any other selector, an element of no use as before.
      if (/^[a-z]+(, *[a-z]+)*$/.test(String(selector))) {
        const tags = String(selector).split(',').map(tag => tag.trim()),
          under = element =>
            element.children.flatMap(child => (child instanceof Element ? [child, ...under(child)] : []));
        return under(this).find(element => tags.includes(element.tag)) ?? null;
      }
      return new Element();
    }
    querySelectorAll() {
      return [];
    }
    addEventListener(type, listener) {
      (this.listeners ??= {})[type] = listener;
    }
    click() {
      this.clicks = (this.clicks ?? 0) + 1;
    }
    /** Every element under this one whose classes include `name`. */
    find(name) {
      return this.children.flatMap(child =>
        child instanceof Element
          ? [...(child.className.split(' ').includes(name) ? [child] : []), ...child.find(name)]
          : [],
      );
    }
  }
  // (0.6.600) The page « Studio » (#atelier, which screen shows).
  const page = Object.fromEntries(
    ['studio-view', 'studio-kinds', 'studio-body', 'ai-status', 'ai-takeover', 'atelier'].map(id => [
      id,
      new Element(),
    ]),
  );
  lastView = page['studio-view'];
  // What the page itself listens to: keys pressed with the focus on no field.
  const pageKeys = [],
    pagePointers = [];
  const globals = {
    document: {
      getElementById: id => page[id] ?? null,
      // A setting Moodix AI sets (options.targets): somewhere on the page. (options.querySelector:
      // the page a test lays out itself, 0.6.102.)
      querySelector: options.querySelector
        ? options.querySelector
        : options.targets
        ? () => ({
            getBoundingClientRect: () => ({ left: 100, top: 100, width: 40, height: 40 }),
            scrollIntoView() {},
            style: { setProperty() {} },
            // « Générer » itself, while a creation it started runs.
            classList: { toggle() {} },
            querySelector: () => null,
            setAttribute() {},
          })
        : () => null,
      // (0.6.600) Where the menu of a take of the Prises goes (its tile is in no block of the Studio).
      body: new Element('body'),
      createElement: tag => new Element(tag),
      createElementNS: (_space, tag) => new Element(tag),
      addEventListener: (type, listener) =>
        type === 'keydown' ? pageKeys.push(listener) : type === 'pointerdown' && pagePointers.push(listener),
    },
    Option: class {
      constructor(text, value) {
        Object.assign(this, { textContent: text, value, dataset: {} });
      }
    },
    ResizeObserver: undefined,
  };
  const before = Object.fromEntries(Object.keys(globals).map(key => [key, globalThis[key]]));
  Object.assign(globalThis, globals);
  const { setupStudio } = await import('../public/studio.mjs'),
    { capacites, poser } = await import('../public/camera/geste.mjs');
  // (22/12) The plateau of the camera (public/camera/plateau.mjs) draws on a canvas, which this page has not: what the
  // Studio tells it (`told`), and a hand on it (`hand`, a ball), kept as the real one keeps it (geste.mjs, poser).
  const tables = [],
    makePlateau = asked => {
      const table = Object.assign(new Element('section', 'plateau'), { told: { ...asked }, aimed: 0 });
      let ball = poser(asked.boule, capacites(asked));
      Object.assign(table, {
        boule: () => ball,
        mettre: now => {
          Object.assign(table.told, now);
          if ('boule' in now) ball = poser(now.boule, capacites(table.told));
        },
        fermer: () => (table.closed = true),
        viser: () => table.aimed++,
        hand: next => {
          ball = poser(next, capacites(table.told));
          table.told.change(ball);
        },
        done: () => table.told.termine(ball),
      });
      tables.push(table);
      return table;
    };
  const asked = [],
    notices = [],
    revealed = [],
    said = [];
  let imported = 0;
  const runs = options.runs ?? [];
  // Sans `run` à lui, l'essai répond à « tools/execute » et « tools/job », et la création se suit là, comme par la file.
  const directRun = async (proposed, { signal, onStart, onProgress }) => {
    const serve = async (route, sent) => (asked.push([route, sent]), (await routes[route]?.(sent)) ?? {});
    let job = await serve('tools/execute', { requestId: proposed.requestId, permission: 'once', studio: true });
    onStart?.();
    for (const id = job.id; !['done', 'error', 'cancelled'].includes(job.state); ) {
      onProgress(job.progress || 'Génération…', job.fraction ?? null, job.previewUrl ?? null, job.elapsed ?? null);
      await new Promise(resolve => setTimeout(resolve, 0));
      if (signal.aborted) return { record: null, cancelled: true };
      job = await serve('tools/job');
      if (job?.id !== id) return { record: null, failed: true, error: 'La génération suivie a été remplacée par une autre tâche.' };
    }
    return job.record ? { record: job.record } : { record: null, cancelled: job.state === 'cancelled', error: job.error };
  };
  const studio = setupStudio({
    api: async (route, body) => {
      asked.push([route, body]);
      // (0.6.480) The generation engine while it is not ready (options.engine), as the server says it when asked; the
      // answer given late when the test wants (options.studioLate). The tools then as they were when asked, a copy as
      // a server gives (the Studio compares what it read before with what it reads).
      const engine = route === 'studio' ? options.engine?.() : null,
        listed = route === 'studio' && (options.engine || options.studioLate) ? structuredClone(tools) : tools;
      if (route === 'studio') await options.studioLate?.();
      return {
        json: async () =>
          route === 'studio'
            ? {
                enabled: true,
                styles: options.styles ?? ['a.safetensors', 'b.safetensors'],
                tools: listed,
                // (0.6.461) The models of the Bobine, one by family (videoModels), when the test gives them.
                ...(options.video ? { video: options.video } : {}),
                presets: options.presets ?? {},
                ...(engine ? { engine } : {}),
                ...options.suite,
              }
            : (route.startsWith('gallery/') || route.startsWith('project-gallery/')) && options.gallery
              ? // (0.6.301) Its answers as the test gives them, late when it wants.
                options.gallery(route)
              : route.startsWith('gallery/') || route.startsWith('project-gallery/')
              ? {
                  runs: route.includes(STUDIO_ID) ? (options.legacy ?? []) : runs,
                  ...(options.nextTake ? { nextTake: options.nextTake } : {}),
                }
              : (routes[route]?.(body) ?? {}),
      };
    },
    node: (tag, className, text) => new Element(tag, className, text),
    icon: glyph => (options.dessine?.(glyph), Object.assign(new Element('svg'), { glyph })),
    notice: text => notices.push(text),
    // Each file dropped becomes a reference of the project, with its own preview.
    assets: {
      importFiles: async (files, kept) => {
        // (0.6.325) As the test gives it, late when it wants.
        if (options.importFiles) return options.importFiles(files, kept);
        importedInto.push(kept?.project);
        return files.map(file => ({
          id: 'r' + ++imported,
          label: '#ref' + imported,
          name: file.name,
          previewUrl: '/preview/' + file.name,
          width: 1280,
          height: 720,
        }));
      },
      resource: options.resource ?? (id => ({ previewUrl: '/preview/' + id })),
    },
    viewOutput: options.viewOutput ?? (() => {}),
    waitForModel: options.waitForModel ?? (async () => {}),
    blocked: () => '',
    onChange() {},
    // `null`: a conversation not begun; nothing said, « c1 ».
    conversation: () => (options.conversation?.() === null ? null : (options.conversation?.() ?? 'c1')),
    ...(options.project ? { project: options.project } : {}),
    ensureConversation: async () => options.conversation?.() ?? 'c1',
    reveal: () => revealed.push(true),
    pace: 0,
    makePlateau,
    enCours: enCoursVu((tag, className) => new Element(tag, className)),
    run: options.run ?? directRun,
    ...(options.openStudio ? { openStudio: options.openStudio } : {}),
    // (0.6.253) The bubble shown at once by « Générer » greyed and pressed: what it says then.
    sayTip: element => said.push(element.title),
    // What else a test gives it (0.6.81: onWork, elsewhere, nameOf).
    ...(options.extra ?? {}),
  });
  if (options.open !== false) await studio.open();
  return {
    studio,
    page,
    body: page['studio-body'],
    asked,
    notices,
    revealed,
    said,
    pageKeys,
    pagePointers,
    /** The plateau of the camera on the screen, undefined when it is closed. */
    table: () => page['studio-body'].find('plateau')[0],
    tables,
    runs,
    // (Une bobine encore en train de se lire se dessine après la fin de l'essai : ses éléments se font, nulle part.)
    restore: () => Object.assign(globalThis, before, { document: before.document ?? { createElement: tag => new Element(tag), createElementNS: (_space, tag) => new Element(tag) } }),
    /** Opens a mode by its tab ('image', 'video', 'audio', 'object'): (0.6.600) Vidéo · Image · Son · 3D since. */
    mode: id => page['studio-kinds'].children.find(tab => tab.dataset.mode === id).onclick(),
    /** The prompt of the Entrée block. */
    prompt: () => page['studio-body'].find('studio-prompt-field')[0].children[0],
  };
}
const sizes = { width: { min: 256, max: 2048, multipleOf: 32 }, height: { min: 256, max: 2048, multipleOf: 32 } };
/**
 * What the page had begun is done: 15 ms, then (0.6.415) as long as Moodix AI lays a proposal out, the Studio
 * locked meanwhile (`inert`), up to a second more. The 15 ms alone did not always suffice on a busy computer:
 * the proposal not laid yet, its model was not the one expected, and a « Générer » clicked on the locked Studio
 * answered nothing, the test waiting for good (and the tests after it in the file given up with it).
 */
const settle = async () => {
  await new Promise(resolve => setTimeout(resolve, 15));
  for (let at = 0; at < 500 && lastView?.inert; at++) await new Promise(resolve => setTimeout(resolve, 2));
};
/**
 * What the screen shows: an image, or a clip, in a box of its own with the player of a take (0.6.97). (0.6.600) A
 * clip or a sound in a box with its position at its foot (its reading under the screen).
 */
const screenOf = shown =>
  /\bstudio-frame-(clip|sound)\b/.test(String(shown?.className ?? '')) ? shown.children[0] : shown;
/**
 * (0.6.600, Studio et Bobine réunis) The Sortie is no longer drawn: the takes of the project are the Prises of the
 * bobine, on the same page (public/montage.mjs). Its tiles, drawn again; the tile of a take.
 */
const prises = page => page.studio.bobine().desk().find('montage-take');
const priseOf = (page, id) => prises(page).find(tile => tile.dataset.id === id);
// (0.6.841) A tile of the Prises is the tile of the Archives (public/take-tile.mjs): the button of its picture, which
// says its name; its number alone at its top left.
const pictureOf = tile => tile.find('library-pick')[0];
const numberOf = tile => tile.find('library-number-text')[0]?.textContent;
/**
 * (0.6.600) The menu of a take of the Prises, opened by a right click on its tile (studio/prises/menu.mjs, takeMenu): every action
 * of the Sortie of before. Its entries, their words, and the one of a word.
 */
const takeMenuOf = (page, id) => {
  const tile = priseOf(page, id);
  tile.oncontextmenu({ preventDefault() {} });
  const menu = globalThis.document.body.find('studio-take-menu').at(-1),
    entries = () => menu.find('glass-menu-item');
  return {
    tile,
    menu,
    words: () => entries().map(entry => entry.children[0]?.textContent),
    entry: word => entries().find(entry => entry.children[0]?.textContent === word),
  };
};

test('Image, Vidéo and Son at the top of the screen: icons named, there from the start, opening the Studio in their mode', async () => {
  const image = { id: 'i', name: 'Image', roles: {}, limits: sizes, size: { width: 1024, height: 1024 }, settings: [] },
    video = { id: 'v', name: 'Clip', roles: {}, limits: sizes, size: { width: 768, height: 448 }, settings: [] };
  const opened = [];
  const { page, body, restore } = await studioPage(
    { create_image: [image], create_video: [video] },
    {},
    { open: false, openStudio: () => opened.push(true) },
  );
  try {
    // Drawn before the Studio is ever opened: the sidebar shows them from the Chat too.
    const tabs = page['studio-kinds'].children;
    assert.deepEqual(
      tabs.map(tab => [tab.attributes.role, tab.attributes['aria-label'], tab.dataset.tip, tab.children.length]),
      [
        // (0.6.600, Studio et Bobine réunis) Vidéo first, at the top of the panel of creation: Vidéo · Image · Son ·
        // 3D.
        ['tab', 'Vidéo', 'Vidéo', 2],
        ['tab', 'Image', 'Image', 2],
        ['tab', 'Son', 'Son', 2],
        // (0.6.555) Objet 3D, after Son (capture 1a of objets-3d-30-11).
        ['tab', 'Objet 3D', 'Objet 3D', 2],
      ],
      'an icon each, its name for screen readers and in its tooltip',
    );
    // (Maquette du 22/12) L'icône, puis le mot : seul celui de la page choisie se voit (studio/colonne.css).
    assert.deepEqual(
      tabs.map(tab => [tab.children[0].children[0].attributes.href, tab.children[1].textContent]),
      [['#k-anime', 'Vidéo'], ['#k-cree', 'Image'], ['#k-son', 'Son'], ['#k-objet', '3D']],
    );
    assert.equal(tabs[1].attributes['aria-selected'], 'true');
    // From the Chat: the mode is chosen as the selector of the Studio did, and the Studio opens.
    tabs[0].onclick();
    assert.equal(body.dataset.mode, 'video');
    assert.equal(opened.length, 1);
    // In the Studio: the mode changes, nothing else opens.
    globalThis.document.body.dataset = { view: 'studio' };
    tabs[1].onclick();
    assert.equal(body.dataset.mode, 'image');
    assert.equal(opened.length, 1);
    // The arrows go from one mode to the next, along the row or down the column.
    page['studio-kinds'].onkeydown({ key: 'ArrowDown', preventDefault() {} });
    assert.equal(body.dataset.mode, 'audio');
    page['studio-kinds'].onkeydown({ key: 'ArrowLeft', preventDefault() {}, stopPropagation() {} });
    assert.equal(body.dataset.mode, 'image');
    page['studio-kinds'].onkeydown({ key: 'ArrowLeft', preventDefault() {}, stopPropagation() {} });
    assert.equal(body.dataset.mode, 'video');
    // (0.6.148) No fourth mode any more: the Bobine (ex-Montage) is a page of its own. The arrows go
    // round the three: before Image is Son, after Son is Image. (0.6.555) The four. (0.6.600) Before Vidéo is 3D.
    assert.equal(tabs.length, 4);
    page['studio-kinds'].onkeydown({ key: 'ArrowLeft', preventDefault() {}, stopPropagation() {} });
    assert.equal(body.dataset.mode, 'object');
    assert.deepEqual(tabs.map(tab => tab.attributes['aria-selected']), ['false', 'false', 'false', 'true']);
    page['studio-kinds'].onkeydown({ key: 'ArrowRight', preventDefault() {}, stopPropagation() {} });
    assert.equal(body.dataset.mode, 'video');
    assert.doesNotMatch(String(body.children[0].className), /is-montage/);
  } finally {
    restore();
  }
});

test('the last creation stays on the screen; another conversation starts from an empty screen', async () => {
  const workflow = {
    id: 'w',
    name: 'Image',
    roles: {},
    limits: sizes,
    direct: true,
    size: { width: 1024, height: 1024 },
    settings: [],
    seeded: true,
  };
  const made = { id: 'r1', prompt: 'un phare', outputs: [{ originalUrl: '/media/generated/phare' }] };
  const opened = [];
  let conversation = 'c1';
  const page = await studioPage(
    { create_image: [workflow] },
    {
      'tools/action': () => ({ requestId: 'q', plan: { parameters: {} } }),
      'tools/execute': () => {
        // The creation is made at once, and listed by the gallery from then on.
        page.runs.unshift(made);
        return { id: 'j', state: 'done', record: made };
      },
    },
    { viewOutput: record => opened.push(record.id), conversation: () => conversation },
  );
  const { body, studio, asked, restore } = page;
  try {
    assert.deepEqual(body.find('studio-frame-result'), [], 'an empty screen to begin with');
    page.prompt().value = 'un phare';
    page.prompt().oninput();
    await body.find('studio-go')[0].onclick();
    // Made in the conversation, as a creation of its Studio.
    const [, action] = asked.find(([route]) => route === 'tools/action');
    assert.equal(action.conversationId, 'c1');
    assert.equal(action.studio, true);
    // (0.6.624) One take asked: no versions to pile.
    assert.equal(action.versions, undefined);
    assert.equal(asked.find(([route]) => route === 'tools/execute')[1].studio, true);
    const [kept] = body.find('studio-frame-result');
    assert.equal(kept.tag, 'img');
    assert.equal(kept.src, '/media/generated/phare');
    assert.match(body.find('studio-frame')[0].className, /has-result/);
    // A click shows it whole, with its settings.
    kept.onclick();
    assert.deepEqual(opened, ['r1']);
    // (0.6.600) In the Prises of the page (the Sortie of before), « Supprimer » in its menu; on the screen still after
    // a visit of the chat.
    assert.deepEqual(prises(page).map(tile => tile.dataset.id), ['r1']);
    assert.ok(takeMenuOf(page, 'r1').entry('Supprimer'));
    // A creation is shown as it is, with no grain over it. No title on the blocks: their colour says what they are for.
    assert.deepEqual(body.find('picture-grain'), []);
    assert.deepEqual(body.find('studio-block-title'), []);
    await studio.open();
    assert.equal(body.find('studio-frame-result').length, 1);
    // Another conversation: its own Studio, an empty screen.
    conversation = 'c2';
    page.runs.length = 0;
    await studio.open();
    assert.deepEqual(body.find('studio-frame-result'), []);
    assert.deepEqual(prises(page), []);
  } finally {
    restore();
  }
});

test('« Ouvrir » on a card puts the creation on the screen of its mode', async () => {
  const video = {
    id: 'v',
    name: 'Clip',
    roles: {},
    limits: sizes,
    size: { width: 768, height: 448 },
    settings: [],
    seeded: true,
  };
  const clip = { id: 'c', mediaType: 'video', prompt: 'un renard', outputs: [{ originalUrl: '/clip.mp4' }] },
    picture = { id: 'p', prompt: 'un terrier', outputs: [{ originalUrl: '/p.png' }] };
  const opened = [];
  const page = await studioPage(
    { create_video: [video] },
    {},
    { runs: [picture, clip], viewOutput: record => opened.push(record.id) },
  );
  const { studio, body, restore } = page;
  try {
    // The Studio opens on the mode of the newest take of the conversation: an image.
    assert.equal(body.dataset.mode, 'image');
    studio.show(clip);
    assert.equal(body.dataset.mode, 'video');
    const [box] = body.find('studio-frame-result'),
      shown = screenOf(box);
    assert.equal(shown.tag, 'video');
    // Never the browser's controls (0.6.97). (0.6.600, EcranBarres) No player of a take over it any more: a click on
    // the clip reads it, its position at the foot of the frame, its reading in the middle of the bar under the screen.
    assert.ok(!shown.controls);
    assert.deepEqual([body.find('take-player').length, box.find('studio-seek').length], [0, 1]);
    let played = 0;
    shown.play = () => {
      played++;
      return Promise.resolve();
    };
    shown.paused = true;
    shown.onclick();
    assert.equal(played, 1, 'a clip plays on the screen');
    body.find('studio-transport')[0].find('studio-play')[0].onclick();
    assert.equal(played, 2, 'and from the bar under the screen');
    assert.ok(!shown.controls);
    // (0.6.821, his feedback of 05/12) Shown whole, its line of progress over its foot, the time gone by and its length
    // at its sides (take-player.mjs, screenProgress). The screen takes the keys of its player when it is pressed: the
    // space bar, ← →, Origine and Fin; a button in the hand of the keyboard keeps its own.
    assert.deepEqual(
      box.find('screen-progress').map(line => line.children.map(child => child.tag)),
      [['span', 'input', 'span']],
    );
    const [preview] = body.find('is-preview'),
      key = (name, target = preview) => {
        let taken = false;
        preview.onkeydown({ key: name, target, currentTarget: preview, preventDefault: () => (taken = true) });
        return taken;
      };
    assert.equal(preview.tabIndex, -1);
    Object.assign(shown, { duration: 6, currentTime: 2 });
    assert.deepEqual([key(' '), played], [true, 3]);
    assert.deepEqual([key('ArrowRight'), shown.currentTime], [true, 3]);
    assert.deepEqual([key('End'), shown.currentTime], [true, 6]);
    assert.deepEqual([key('ArrowLeft'), shown.currentTime], [true, 5]);
    assert.deepEqual([key('Home'), shown.currentTime], [true, 0]);
    assert.deepEqual([key(' ', { tagName: 'BUTTON' }), key('a'), played], [false, false, 3]);
    // « Ouvrir » (« Voir en grand » of the player before): the take in its window, from the menu of its take.
    takeMenuOf(page, 'c').entry('Ouvrir').onclick();
    assert.deepEqual(opened, ['c']);
  } finally {
    restore();
  }
});

test('la scène prend le format de la prise montrée, son numéro dessus ; pendant une création, celui qui vient', async () => {
  const video = { id: 'v', name: 'Clip', roles: {}, limits: sizes, size: { width: 768, height: 448 }, settings: [], seeded: true };
  // Une vidéo carrée pendant que 16:9 est choisi pour la suivante : le cadre est carré (maquette du 22/12).
  const clip = {
    id: 'c',
    mediaType: 'video',
    prompt: 'un renard',
    outputs: [{ originalUrl: '/clip.mp4', take: 4 }],
    parameters: { width: 512, height: 512, frames: 145, fps: 24 },
  };
  let page = await studioPage({ create_video: [video] }, {}, { runs: [clip] });
  try {
    const { studio, body } = page;
    studio.show(clip);
    const [frame] = body.find('studio-frame');
    const [width, height] = [frame.style.width, frame.style.height].map(value => parseFloat(value));
    assert.ok(Math.abs(width / height - 1) < 0.02, `une prise carrée (${width} × ${height})`);
    const [label] = body.find('studio-frame-label');
    assert.equal(label.textContent, 'PRISE 4');
    assert.equal(label.className, 'studio-frame-label is-take');
    // The same take is what Moodix AI is told the user has on their screen (app.js, `screen`).
    assert.deepEqual(studio.screenTake(), { take: 4, media: 'video' });
    // The readout says the format chosen, which the screen has.
    assert.match(body.find('studio-readout')[0].textContent, /^16:9/);
  } finally {
    page.restore();
  }
  // While a take is made: the number it will have (the counter of the project), in the accent.
  const image = { id: 'w', name: 'Image', roles: {}, limits: sizes, direct: true, size: { width: 1024, height: 1024 }, settings: [], seeded: true };
  let finish;
  page = await studioPage(
    { create_image: [image] },
    {
      'tools/action': () => ({ requestId: 'q', plan: { parameters: {} } }),
      'tools/execute': () => ({ id: 'j', state: 'running', progress: 'Génération…' }),
      'tools/job': () =>
        new Promise(resolve => {
          finish = () => resolve({ id: 'j', state: 'error', error: 'rien' });
        }),
    },
    { runs: [{ id: 'p', prompt: 'un phare', outputs: [{ originalUrl: '/p.png', take: 30 }] }], nextTake: 32 },
  );
  try {
    const { body } = page;
    page.prompt().value = 'un phare';
    page.prompt().oninput();
    const made = body.find('studio-go')[0].onclick();
    // Asked for its state after a pause of the Studio (0,7 s).
    for (let tries = 0; !finish && tries < 120; tries++) await settle();
    const [label] = body.find('studio-frame-label');
    assert.equal(label.textContent, 'PRISE 32', 'its counter, not the last take + 1 (a take deleted keeps its number)');
    assert.equal(label.className, 'studio-frame-label is-take is-coming');
    // A take being made is not one the user can speak of yet.
    assert.equal(page.studio.screenTake(), null);
    finish();
    await made;
    await settle();
    assert.equal(body.find('studio-frame-label')[0].textContent, 'PRISE 30', 'done: the last take again');
    assert.deepEqual(page.studio.screenTake(), { take: 30, media: 'image' });
  } finally {
    page.restore();
  }
});

// (0.6.600) The Sortie is gone: its strips and its cards of sounds became the tiles of the Prises, all alike, their
// number and the icon of their kind (public/montage.mjs).
test('in the Prises a clip and a sound are tiles of their kind, named by the number of their take', async () => {
  const video = { id: 'v', name: 'Clip', roles: {}, limits: sizes, size: { width: 768, height: 448 }, settings: [], seeded: true },
    sound = { id: 'a', name: 'ACE-Step', roles: {}, settings: [{ key: 'seconds', default: 30 }] },
    runs = [
      {
        id: 'song',
        mediaType: 'audio',
        workflowName: 'ACE-Step 1.5',
        prompt: 'Brume d’automne\nau piano',
        outputs: [{ originalUrl: '/song.wav', take: 9 }],
        parameters: { seconds: 105 },
      },
      { id: 'rain', mediaType: 'audio', workflowName: 'MOSS-SFX', prompt: 'La pluie', outputs: [{ originalUrl: '/rain.wav' }], parameters: { seconds: 8 } },
      {
        id: 'clip',
        mediaType: 'video',
        prompt: 'un renard',
        outputs: [{ originalUrl: '/clip.mp4', thumbUrl: '/clip.jpg', take: 7 }],
        parameters: { width: 448, height: 768, frames: 145, fps: 24 },
      },
    ];
  const page = await studioPage({ create_video: [video], create_audio: [sound] }, {}, { runs });
  try {
    // The Prises show them all, whatever the mode (16/11).
    page.mode('video');
    const shown = () =>
      prises(page).map(tile => [
        tile.dataset.id,
        tile.dataset.kind,
        pictureOf(tile).attributes['aria-label'],
        numberOf(tile),
      ]);
    assert.deepEqual(shown(), [
      ['song', 'music', 'Prise 9, son', '9'],
      ['rain', 'effects', 'Création, son', ''],
      ['clip', 'video', 'Prise 7, vidéo', '7'],
    ]);
    page.mode('audio');
    assert.equal(shown().length, 3);
  } finally {
    page.restore();
  }
});

test('the creations of the former Studio are no longer shown, nothing chooses them; empty, the Prises say so', async () => {
  const image = { id: 'w', name: 'Image', roles: {}, limits: sizes, size: { width: 1024, height: 1024 }, settings: [] };
  const old = { id: 'o', prompt: 'avant', outputs: [{ originalUrl: '/old.png' }] };
  const page = await studioPage({ create_image: [image] }, {}, { legacy: [old] });
  const { body, restore } = page;
  try {
    // moodix-design.md 7 bis 7: no « Cette conversation / Ancien Studio »; their files stay in output.
    assert.deepEqual(body.find('studio-source-pick'), []);
    // (0.6.600) What the Prises of the page will hold (the Sortie of before), in words alone.
    assert.deepEqual(prises(page), []);
    const [empty] = page.studio.bobine().desk().find('montage-none');
    assert.equal(empty.textContent, 'Aucune prise dans ce projet.');
  } finally {
    restore();
  }
});

// (0.6.600) The Sortie is no longer drawn (its badges, its strip that the wheel scrolled, its kinds, the take shown
// ringed, its bin): the takes are the Prises of the bobine, whose tile opens by a right click the menu of the actions
// the Sortie had (studio/prises/menu.mjs, takeMenu).
test('the menu of a take of the Prises: the actions of the Sortie; (0.6.920) « Supprimer » puts it in the bin at once', async () => {
  const image = {
      id: 'i',
      name: 'Image',
      styled: true,
      limits: sizes,
      size: { width: 1024, height: 1024 },
      settings: [],
      seeded: true,
      roles: { source: { count: 1, media: ['image'] } },
    },
    video = {
      id: 'v',
      name: 'Clip',
      styled: true,
      limits: sizes,
      size: { width: 768, height: 448 },
      settings: [],
      seeded: true,
      roles: { start_image: { count: 1, media: ['image'] }, reference: { count: 2, media: ['image'] } },
      exclusive: [['start_image'], ['reference']],
    },
    runs = [
      {
        id: 'p2',
        prompt: 'un phare',
        outputs: [{ originalUrl: '/p2.png' }],
        parameters: { width: 1024, height: 1024 },
      },
      {
        id: 'c2',
        mediaType: 'video',
        prompt: 'la suite',
        outputs: [{ originalUrl: '/c2.mp4' }],
        parameters: { references: [{ role: 'source_video', output_id: 'c1' }] },
      },
      {
        id: 'p1',
        prompt: 'un renard',
        outputs: [{ originalUrl: '/p1.png' }],
        parameters: { width: 1024, height: 1024 },
      },
      { id: 'c1', mediaType: 'video', prompt: 'un renard qui court', outputs: [{ originalUrl: '/c1.mp4' }] },
    ];
  const opened = [];
  const page = await studioPage(
    { create_image: [image], create_video: [video] },
    {},
    { runs, viewOutput: record => opened.push(record.id) },
  );
  const { body, restore, mode, asked } = page;
  try {
    // A clip: « Prolonger », « Ouvrir » (the same view, « Détails » before 0.6.198), « Supprimer ».
    let menu = takeMenuOf(page, 'c2');
    assert.deepEqual([menu.menu.attributes.role, menu.menu.attributes['aria-label']], ['menu', 'Actions · Création']);
    assert.deepEqual(menu.words(), ['Ouvrir', 'Mettre dans la bobine', 'Prolonger', 'Upscale', 'Interpoler', 'Refaire', 'Copier le prompt', 'Télécharger', 'Supprimer']);
    menu.entry('Ouvrir').onclick();
    assert.deepEqual(opened, ['c2']);
    // A reply of the chat named a take (cited-takes.mjs): the project was read for it, once.
    let reads = 0;
    const cited = setupCitedTakes({
        node: () => assert.fail('nothing to draw'),
        icon: () => null,
        load: async () => (reads++, []),
        project: () => 'p1',
        references: () => [],
        viewOutput() {},
      }),
      reply = { body: {} };
    cited.show(reply, 'la prise 99');
    await settle();
    cited.show(reply, 'la prise 99.');
    await settle();
    assert.equal(reads, 1);
    // « Supprimer »: it goes, nothing asked (in the bin of Paramètres for 30 days); the menu closes.
    menu = takeMenuOf(page, 'c2');
    menu.entry('Supprimer').onclick();
    assert.deepEqual([menu.menu.hidden, menu.menu.find('studio-item-confirm')], [true, []]);
    await settle();
    assert.equal(asked.find(([route]) => route === 'studio/delete')[1].id, 'c2');
    // What the replies read of the project is forgotten with it: the next one that names a take
    // reads the project again, and no longer draws the take deleted.
    cited.show(reply, 'la prise 99.');
    await settle();
    assert.equal(reads, 2);

    // « Animer »: (0.6.256, lot 4) the picture goes to the start (« Début ») of the first video model that takes one,
    // in place of the one there: never to its references any more (the video did not start from it).
    const start = () => body.find('studio-slot').find(tile => tile.dataset.slot === 'start_image-0')?.children[0]?.children[0]?.src ?? null,
      subjects = () => body.find('studio-slot').filter(tile => tile.dataset.slot?.startsWith('reference-') && tile.className.includes('is-filled')).length;
    mode('image');
    takeMenuOf(page, 'p2').entry('Animer').onclick();
    assert.equal(body.dataset.mode, 'video');
    assert.deepEqual([start(), subjects()], ['/p2.png', 0]);
    mode('image');
    takeMenuOf(page, 'p2').entry('Animer').onclick();
    assert.deepEqual([start(), subjects()], ['/p2.png', 0], 'there already: the same');
    mode('image');
    takeMenuOf(page, 'p1').entry('Animer').onclick();
    assert.deepEqual([start(), subjects()], ['/p1.png', 0], 'in place of the one there');
    // An image's menu keeps « Modifier » (a model of images takes one to start from); (0.6.600, his choice 13 of 04/12)
    // « Changer d’angle » of an image too, greyed with why without Qwen Image Edit.
    mode('image');
    const words = takeMenuOf(page, 'p2');
    // (Maquette du 22/12) Toujours le même ordre : la voir, la changer, la distribution, la garder.
    assert.deepEqual(words.words(), ['Ouvrir', 'Mettre dans la bobine', 'Modifier', 'Changer d’angle', 'Upscale', 'Animer', 'Personnage', 'Lieu', 'Refaire', 'Copier le prompt', 'Télécharger', 'Supprimer']);
    assert.equal(words.entry('Changer d’angle').attributes['aria-disabled'], 'true');
    // (0.6.928, Léo le 14/12) The same menu from the Archives (a right click there, app.js): an action of the Studio runs
    // through `act` (the Studio of the conversation of the take brought on screen first); « Ouvrir » opens it at once;
    // « Supprimer » tells `gone` once the take went.
    const ran = [],
      went = [],
      hooks = { act: run => (ran.push('act'), run()), gone: record => went.push(record.id) },
      entryOf = word => globalThis.document.body.find('studio-take-menu').at(-1).find('glass-menu-item').find(entry => entry.children[0]?.textContent === word),
      anchor = priseOf(page, 'p1');
    mode('image');
    page.studio.takeMenu(runs.find(run => run.id === 'p1'), anchor, anchor, hooks);
    entryOf('Animer').onclick();
    assert.deepEqual([ran, start()], [['act'], '/p1.png']);
    page.studio.takeMenu(runs.find(run => run.id === 'p1'), anchor, anchor, hooks);
    entryOf('Ouvrir').onclick();
    assert.deepEqual([ran, opened.at(-1)], [['act'], 'p1']);
    page.studio.takeMenu(runs.find(run => run.id === 'p1'), anchor, anchor, hooks);
    entryOf('Supprimer').onclick();
    for (let n = 0; n < 20 && !went.length; n++) await settle();
    assert.deepEqual([ran, went], [['act'], ['p1']]);
  } finally {
    restore();
  }
});

// (0.6.194, audit of 21/11) The gestures of the menus of the Studio, as those of the other menus.
const menuImage = {
  id: 'i',
  name: 'Image',
  styled: true,
  limits: sizes,
  size: { width: 1024, height: 1024 },
  settings: [],
  seeded: true,
  roles: { source: { count: 1, media: ['image'] } },
};

test('the menu of a take closes on a press beside it, at Tab and at Échap, the focus back on its take (0.6.194)', async () => {
  // (A6: its focus gone, or never in it, the menu of a right click stayed open whatever was clicked; only
  // Échap closed it, with its focus still in it.) (0.6.600) The menu of a take of the Prises, as the Sortie's was.
  const page = await studioPage(
    { create_image: [menuImage] },
    {},
    {
      runs: [
        {
          id: 'p1',
          prompt: 'un phare',
          outputs: [{ originalUrl: '/p1.png' }],
          parameters: { width: 1024, height: 1024 },
        },
      ],
    },
  );
  const { restore, pagePointers } = page;
  try {
    const press = target => pagePointers.forEach(listener => listener({ target }));
    let { tile, menu } = takeMenuOf(page, 'p1');
    const [entry] = menu.find('glass-menu-item');
    menu.contains = node => node === entry;
    // A press in it (one of its actions): it stays.
    press(entry);
    assert.equal(menu.hidden, false);
    // Beside it, anywhere on the page: closed at once where it is (the click goes to what was pressed).
    press({});
    assert.equal(menu.hidden, true);
    // The focus gone to another control (Tab): closed, the focus left where it went.
    ({ menu } = takeMenuOf(page, 'p1'));
    menu.onkeydown({ key: 'Tab', preventDefault() {} });
    assert.equal(menu.hidden, true);
    // Échap: closed, the focus back on its take.
    let focused = 0;
    ({ tile, menu } = takeMenuOf(page, 'p1'));
    // (0.6.841) On the button of its picture: its tile is no button any more.
    pictureOf(tile).focus = () => focused++;
    menu.onkeydown({ key: 'Escape', preventDefault() {}, stopPropagation() {} });
    assert.deepEqual([menu.hidden, focused], [true, 1]);
  } finally {
    restore();
  }
});

// (0.6.600) « ··· » of the formats is gone: the format is one of our lists under the screen (select.studio-bar-format),
// which closes with Échap as every list does (glass-menu.mjs, tests/glass-menu.mjs).

// (0.6.600) The captions of the Sortie (« ↳ SUITE », « ↳ INTERPOLÉE », « ↳ AGRANDIE », their lengths, « suite de la
// prise 23 » to a screen reader) are gone with it: a tile of the Prises says three things and nothing else, its
// picture, « Prise n » and the icon of its kind (his rule of 04/12, public/montage.mjs).

test('(0.6.198) a take is said « Prise n », as its badge shows it; « Ouvrir » and « Animer » say what the bar of a take says', async () => {
  // (Vérification du 21/11, B1, B3, B4) Its badge said « PRISE 4 », its bubble and its name « Clip #4 », its
  // place in the Sortie; its menu « Détails » for the page « Ouvrir » opens everywhere else; « Animer · en faire
  // une vidéo » beside « Animer : une vidéo qui part de cette prise » on the bar of the screen. (0.6.600) Its tile in
  // the Prises, its menu there.
  const image = { id: 'w', name: 'Image', roles: {}, limits: sizes, size: { width: 1024, height: 1024 }, settings: [] },
    video = { id: 'v', name: 'Clip', roles: { start_image: { count: 1, media: ['image'] } }, limits: sizes, size: { width: 768, height: 448 }, settings: [] },
    runs = [
      {
        id: 'c2',
        mediaType: 'video',
        prompt: 'la suite',
        parameters: { frames: 121, fps: 24, references: [{ role: 'source_video', output_id: 'c1' }] },
        outputs: [{ originalUrl: '/c2.mp4', take: 9 }],
      },
      { id: 'p1', prompt: 'un phare', parameters: { width: 1024, height: 1024 }, outputs: [{ originalUrl: '/p1.png', thumbUrl: '/p1.jpg', take: 8 }] },
      { id: 'c1', mediaType: 'video', prompt: 'un renard qui court', outputs: [{ originalUrl: '/c1.mp4', take: 4 }] },
    ];
  const opened = [];
  const page = await studioPage(
    { create_image: [image], create_video: [video] },
    {},
    { runs, viewOutput: record => opened.push(record.id) },
  );
  const { restore } = page;
  try {
    assert.deepEqual(
      ['c1', 'c2', 'p1'].map(id => pictureOf(priseOf(page, id)).attributes['aria-label']),
      ['Prise 4, vidéo', 'Prise 9, vidéo', 'Prise 8, image'],
    );
    // Its menu: « Ouvrir », with the words of the bar of a take, opens its page.
    const { menu, entry } = takeMenuOf(page, 'p1'),
      entries = menu.find('glass-menu-item');
    assert.equal(menu.attributes['aria-label'], 'Actions · Prise 8');
    assert.deepEqual(
      entries.map(item => [item.children[0].textContent, item.dataset.tip]),
      [
        ['Ouvrir', 'Ouvrir : l’original, ses paramètres, Télécharger'],
        ['Mettre dans la bobine', 'Au bout de la bobine ouverte'],
        // (0.6.600, his choice 13 of 04/12) Greyed without a model that turns the view of an image here.
        ['Changer d’angle', 'Aucun modèle ne sait changer l’angle d’une image ici : il faut Qwen Image Edit.'],
        ['Upscale', 'Upscale : agrandir et affiner les détails'],
        ['Animer', 'Animer : une vidéo qui part de cette prise'],
        // (0.6.690, D4) La distribution du projet.
        ['Personnage', 'Dans la distribution du projet : son nom, écrit dans le texte d’une prise à créer, y joint cette image'],
        ['Lieu', 'Dans la distribution du projet : son nom, écrit dans le texte d’une prise à créer, y joint cette image'],
        ['Refaire', 'Cette prise est trop ancienne : ses réglages n’ont pas tous été gardés.'],
        ['Copier le prompt', ''],
        ['Télécharger', ''],
        ['Supprimer', 'Supprimer (la prise va 30 jours dans la corbeille)'],
      ],
    );
    // Their bubbles beside the menu (help-tips.mjs): above its line, that of « Ouvrir » covered the line before.
    assert.ok(entries.every(item => item.dataset.tipSide === 'left'));
    entry('Ouvrir').onclick();
    assert.deepEqual(opened, ['p1']);
    // Its name: « Prise 4 ».
    const clip = takeMenuOf(page, 'c1');
    assert.equal(clip.menu.attributes['aria-label'], 'Actions · Prise 4');
  } finally {
    restore();
  }
});

test('(0.6.198) the Studio says « modèle » where it said « workflow »: a seed of the model, its LoRA always on, no model of sound', async () => {
  // (Vérification du 21/11, A8) « Seed : … ou vide pour celle du workflow. », « LoRA du workflow », « Force fixée
  // dans Workflows », « Aucun workflow de son prêt ».
  const krea = {
    id: 'k',
    name: 'Krea 2',
    family: 'krea2',
    seedFixed: 7,
    roles: {},
    limits: sizes,
    direct: true,
    size: { width: 1024, height: 1024 },
    settings: [],
    loras: [
      { id: 'grain', name: 'film_grain', description: 'Grain de film', assistant: true, on: false, strength: { min: 0, max: 1.5, default: 0.8 } },
      { id: 'net', name: 'net', description: '', assistant: false, on: true, strength: { value: 1 } },
    ],
  };
  const page = await studioPage({ create_image: [krea] }, { 'tools/action': () => ({ requestId: 'q', plan: { parameters: {} } }) });
  const { body, restore } = page;
  try {
    // Its LoRA always on: its padlock and its strength say where they are set.
    const net = body.find('studio-lora-row')[1],
      [lock] = net.find('studio-lora-lock');
    assert.deepEqual(
      [lock.attributes['aria-label'], lock.title, net.find('studio-bar-value')[0].title],
      ['LoRA du modèle', 'LoRA du modèle : réglé dans Paramètres › Création', 'Force fixée dans Paramètres › Création'],
    );
    // A seed the model fixes: what to type instead of a wrong one.
    body.find('studio-more-pill')[0].onclick();
    const seed = body.find('studio-seed')[0].children[1];
    // (Des chiffres seulement : le signe ne s'écrit pas.)
    seed.value = '-3';
    seed.oninput();
    assert.equal(seed.value, '3');
    seed.value = '99999999999999999999';
    seed.oninput();
    page.prompt().value = 'un phare';
    page.prompt().oninput();
    // (0.6.474) The line under the screen, above the buttons, is there before anything is said in it: its place kept
    // (studio/scene.css), so that « Générer » does not go up under the pointer when a failure comes. (0.6.600) Above the bar
    // under the screen.
    const under = () => body.find('studio-under'),
      order = () => body.find('is-preview')[0].children[0].children.map(child => child.className.split(' ')[0]);
    assert.equal(under().length, 1);
    assert.deepEqual(under()[0].children, []);
    assert.deepEqual(order().slice(-3), ['studio-under', 'player-line', 'studio-screen-bar']);
    await body.find('studio-go')[0].onclick();
    assert.equal(body.find('studio-error')[0]?.textContent, 'Seed : un entier positif, ou vide pour celle du modèle.');
    assert.equal(under().length, 1);
    assert.deepEqual(
      under()[0].children.map(line => line.className),
      ['studio-error'],
      'said in that line, not under it',
    );
    // Cut at the width of the window (studio/scene.css), whole in its bubble as the pointer comes on it; whole, none.
    const [said] = under()[0].children;
    Object.assign(said, { scrollWidth: 900, clientWidth: 400 });
    said.listeners.pointerover();
    assert.equal(said.dataset.tip, 'Seed : un entier positif, ou vide pour celle du modèle.');
    said.scrollWidth = 400;
    said.listeners.pointerover();
    assert.equal(said.dataset.tip, undefined);
    // Son, without a model of sound: (0.6.474) where they are downloaded, Paramètres › Création, not a folder.
    page.mode('audio');
    assert.equal(
      body.find('asset-empty')[0]?.textContent,
      'Aucun modèle de son prêt : téléchargez les modèles de musique et de bruitages dans Paramètres › Création.',
    );
  } finally {
    restore();
  }
});

test('(0.6.147) a take of a conversation left goes, its Studio as left', async () => {
  const krea = { id: 'k', name: 'Krea 2', seeded: true, roles: {}, limits: sizes, size: { width: 1024, height: 1024 }, settings: [] },
    made = (id, conversationId, prompt, take, more = {}) => ({
      id,
      conversationId,
      workflowId: 'k',
      mediaType: 'image',
      prompt,
      parameters: { width: 1024, height: 1024 },
      outputs: [{ originalUrl: `/${id}.png`, thumbUrl: `/${id}.jpg`, take }],
      ...more,
    }),
    // The newest first; take 6 was deleted: the take 7 is the second of the Prises.
    all = [
      made('b2', 'c2', 'une barque', 9),
      made('a3', 'c1', 'un phare la nuit', 7, { montages: ['Le pêcheur'] }),
      made('a2', 'c1', 'un phare au matin', 5),
    ];
  let conversation = 'c1';
  const page = await studioPage({ create_image: [krea] }, {}, { runs: all, conversation: () => conversation, project: () => 'p1' });
  const { studio, asked, restore } = page;
  try {
    // What the user writes in « c1 » stays there while « c2 » is shown.
    page.prompt().value = 'un phare sous la pluie';
    page.prompt().oninput();
    conversation = 'c2';
    studio.conversationChanged();
    await settle();
    assert.equal(page.prompt().value, 'une barque');
    // The newest take of « c1 » goes from the Pellicule, by the Studio's own deletion.
    all.splice(1, 1);
    assert.equal(await studio.remove(made('a3', 'c1', 'un phare la nuit', 7)), true);
    assert.deepEqual(asked.find(([route]) => route === 'studio/delete')[1], { id: 'a3', conversationId: 'c1' });
    // Back in « c1 »: as it was left, not with the settings of the take before the one deleted.
    conversation = 'c1';
    studio.conversationChanged();
    await settle();
    assert.equal(page.prompt().value, 'un phare sous la pluie');
  } finally {
    restore();
  }
});

test('an image dragged to another slot changes role; a move that would not combine is refused', async () => {
  const video = {
    id: 'v',
    name: 'Clip',
    styled: true,
    limits: sizes,
    size: { width: 768, height: 448 },
    settings: [],
    seeded: true,
    // As MiniMax: a start and an end, or references, never both.
    exclusive: [['start_image', 'end_image'], ['reference']],
    roles: {
      start_image: { count: 1, media: ['image'] },
      end_image: { count: 1, media: ['image'] },
      reference: { count: 2, media: ['image'] },
    },
  };
  const { body, restore, mode } = await studioPage({ create_video: [video] });
  try {
    mode('video');
    const slots = () => body.find('studio-slot'),
      shown = () => slots().map(tile => (tile.className.includes('is-filled') ? tile.children[0].children[0].src : '')),
      event = files => ({ preventDefault() {}, stopPropagation() {}, dataTransfer: { files, setData() {} } }),
      drop = async (index, name) => {
        slots()[index].ondrop(event([{ name }]));
        await new Promise(resolve => setTimeout(resolve, 5));
      },
      drag = (from, to) => {
        slots()[from].children[0].ondragstart(event([]));
        slots()[to].ondrop(event([]));
      };
    assert.equal(slots().length, 3, 'start, end, and one empty reference slot at a time');

    await drop(0, 'a.png');
    assert.deepEqual(shown(), ['/preview/a.png', '', '']);
    // References do not combine with a start image: their slots say so, and still take the move.
    assert.match(slots()[2].className, /is-blocked/);
    drag(0, 2);
    assert.deepEqual(shown(), ['', '', '/preview/a.png', '']);
    assert.doesNotMatch(slots()[2].className, /is-blocked/);
    assert.match(slots()[0].className, /is-blocked/);

    // To the end slot, then a start image beside it: the two swap when one is dropped on the other.
    drag(2, 1);
    await drop(0, 'b.png');
    assert.deepEqual(shown(), ['/preview/b.png', '/preview/a.png', '']);
    drag(0, 1);
    assert.deepEqual(shown(), ['/preview/a.png', '/preview/b.png', '']);

    // A reference beside an end image is what the model cannot take: nothing moves, and it is said.
    drag(0, 2);
    assert.deepEqual(shown(), ['/preview/a.png', '/preview/b.png', '']);
    assert.match(body.find('studio-error')[0].textContent, /ne se combine pas avec : Image de fin/);
  } finally {
    restore();
  }
});

test('(0.6.202) what is given that the model in hand does not take stays on the plateau, greyed, with one line, and does not go', async () => {
  // (Capture 96: an end image and a subject given to LTX 2.5, then Wan 2.2, which takes a start image only. They
  // were gone from the page without a word, kept in the draft.)
  const lengths = { seconds: [121 / 24], standard: 121 / 24 },
    base = { limits: sizes, size: { width: 768, height: 448 }, settings: [], seeded: true, lengths },
    image = { count: 1, media: ['image'] },
    ltx = { ...base, id: 'l', name: 'LTX 2.5', roles: { start_image: image, end_image: image, reference: { count: 3, media: ['image'] } } },
    wan = { ...base, id: 'w', name: 'Wan 2.2', roles: { start_image: image } },
    // (No model of today takes an end without a start: the line of time is drawn for one all the same.)
    endOnly = { ...base, id: 'e', name: 'Fin seule', roles: { end_image: image } },
    scail = {
      ...base,
      id: 's',
      name: 'SCAIL-2',
      verb: 'replace_character',
      follows: true,
      roles: { source: { count: 1, media: ['video'], many: false }, reference: { count: 1, media: ['image'], many: false } },
    };
  const page = await studioPage(
    { create_video: [ltx, wan, endOnly], replace_character: [scail] },
    { 'tools/action': () => ({ requestId: 'q', plan: { parameters: {} } }), 'tools/execute': () => ({ id: 'j', state: 'error', error: 'rien' }) },
  );
  const { body, asked, notices, restore } = page;
  try {
    page.mode('video');
    const slots = () => body.find('studio-slot'),
      // Each piece: its word, whether it is greyed (the piece and its case).
      pieces = () => body.find('studio-piece').map(piece => [piece.children[1].textContent, /is-off/.test(piece.className), /is-off/.test(piece.children[0].className)]),
      note = () => body.find('studio-plateau-note').map(line => [line.attributes.role, line.children.length, line.children.at(-1).textContent]),
      event = files => ({ preventDefault() {}, stopPropagation() {}, dataTransfer: { files, setData() {} } }),
      drop = async (index, name) => {
        slots()[index].ondrop(event([{ name }]));
        await new Promise(resolve => setTimeout(resolve, 5));
      },
      model = id => {
        const pick = body.find('studio-model-pick')[0];
        pick.value = id;
        pick.onchange();
      },
      sent = async () => {
        await body.find('studio-go')[0].onclick();
        await settle();
        return asked.findLast(([route]) => route === 'tools/action')[1].arguments;
      };
    page.prompt().value = 'Un phare';
    page.prompt().oninput();
    // (The subject first: what is greyed is said in the order of the plateau, not in the order it was given.)
    await drop(2, 'sujet.png');
    await drop(0, 'debut.png');
    await drop(1, 'fin.png');
    // LTX 2.5 takes them all: nothing greyed, no line.
    assert.deepEqual(pieces(), [['Début', false, false], ['Fin', false, false], ['Sujet', false, false], ['Sujet', false, false]]);
    assert.deepEqual(note(), []);

    // Wan 2.2: the end and the subject stay, greyed, and one line says that they will not go.
    model('w');
    assert.deepEqual(pieces(), [['Début', false, false], ['Fin', true, true], ['Sujet', true, true]]);
    assert.deepEqual(note(), [['note', 2, 'L’image de fin et le sujet ne partiront pas avec Wan 2.2.']]);
    // The end at its end of the line of time, the subject after the pieces of the model, in a group of its own.
    assert.deepEqual(body.find('studio-frames')[0].children.map(part => part.className.split(' ')[0]), ['studio-piece', 'studio-span', 'studio-piece']);
    assert.deepEqual(body.find('studio-swap'), [], 'no swap with an end this model does not take');
    assert.deepEqual(body.find('studio-kept').map(row => [row.attributes.role, row.attributes['aria-label'], row.children.length]), [['group', 'Gardées pour un autre modèle', 1]]);
    // Each says why in its tooltip and aloud, and on a click; it has no name for a hand that carries a take (it
    // lights up for none), takes no drop, keeps its picture, its badge and its ×.
    const off = () => slots().slice(1);
    assert.deepEqual(
      off().map(tile => [tile.children[0].title, tile.children[0].attributes['aria-label'], tile.children[0].attributes['aria-disabled'], tile.dataset.media, tile.dataset.name, tile.ondrop, tile.ondragover]),
      [
        ['Image de fin gardée : Wan 2.2 ne la prend pas.', 'Image de fin gardée : Wan 2.2 ne la prend pas.', 'true', undefined, undefined, null, null],
        ['Sujet 1 gardé : Wan 2.2 ne le prend pas.', 'Sujet 1 gardé : Wan 2.2 ne le prend pas.', 'true', undefined, undefined, null, null],
      ],
    );
    assert.deepEqual(off().map(tile => [tile.children[0].children[0].src, tile.find('studio-slot-badge')[0].textContent, tile.find('studio-slot-remove').length]), [
      ['/preview/fin.png', '', 1],
      ['/preview/sujet.png', '@1', 1],
    ]);
    off()[0].children[0].onclick();
    assert.equal(notices.at(-1), 'Image de fin gardée : Wan 2.2 ne la prend pas.');
    // Sent with Wan 2.2: its start image, neither the end nor the subject.
    const withWan = await sent();
    assert.deepEqual([Boolean(withWan.start_image), 'end_image' in withWan, 'reference' in withWan], [true, false, false]);

    // Back to LTX 2.5: nothing greyed, no line, and both go.
    model('l');
    assert.deepEqual(pieces(), [['Début', false, false], ['Fin', false, false], ['Sujet', false, false], ['Sujet', false, false]]);
    assert.deepEqual(note(), []);
    const withLtx = await sent();
    assert.deepEqual([Boolean(withLtx.start_image), Boolean(withLtx.end_image), withLtx.reference?.length], [true, true, 1]);

    // A model with no line of time (a character put in a video): the start, the end after its own pieces; its
    // character is the subject given. One alone: « ne partira pas ».
    model('s');
    assert.deepEqual(pieces(), [['À suivre', false, false], ['Personnage', false, false], ['Début', true, true], ['Fin', true, true]]);
    assert.deepEqual(note(), [['note', 2, 'L’image de début et l’image de fin ne partiront pas avec SCAIL-2.']]);
    // × on a greyed piece takes it away for good; the line follows.
    slots()[2].find('studio-slot-remove')[0].onclick();
    assert.deepEqual(pieces(), [['À suivre', false, false], ['Personnage', false, false], ['Fin', true, true]]);
    assert.deepEqual(note(), [['note', 2, 'L’image de fin ne partira pas avec SCAIL-2.']]);
    // A greyed piece dragged to a case of the model takes that role (the end becomes the start of Wan 2.2).
    model('w');
    assert.deepEqual(pieces(), [['Début', false, false], ['Fin', true, true], ['Sujet', true, true]]);
    slots()[1].children[0].ondragstart(event([]));
    slots()[0].ondrop(event([]));
    assert.deepEqual(pieces(), [['Début', false, false], ['Sujet', true, true]]);
    assert.equal(slots()[0].children[0].children[0].src, '/preview/fin.png');
    assert.deepEqual(note(), [['note', 2, 'Le sujet ne partira pas avec Wan 2.2.']]);
    // More subjects than the model takes: those past its most, « les sujets ».
    model('l');
    await drop(3, 'deux.png');
    model('s');
    assert.deepEqual(pieces(), [['À suivre', false, false], ['Personnage', false, false], ['Début', true, true], ['Sujet', true, true]]);
    assert.equal(slots()[3].children[0].title, 'Sujet 2 gardé : SCAIL-2 ne le prend pas.');
    assert.deepEqual(note(), [['note', 2, 'L’image de début et le sujet ne partiront pas avec SCAIL-2.']]);
    // Two subjects this model does not take: « les sujets ».
    model('w');
    assert.deepEqual(pieces(), [['Début', false, false], ['Sujet', true, true], ['Sujet', true, true]]);
    assert.deepEqual(note(), [['note', 2, 'Les sujets ne partiront pas avec Wan 2.2.']]);
    assert.deepEqual(slots().slice(1).map(tile => tile.find('studio-slot-badge')[0].textContent), ['@1', '@2']);
    // The first dragged to the start, emptied: the one left is « Sujet 1 », no hole is kept before it.
    slots()[0].find('studio-slot-remove')[0].onclick();
    slots()[1].children[0].ondragstart(event([]));
    slots()[0].ondrop(event([]));
    assert.deepEqual(pieces(), [['Début', false, false], ['Sujet', true, true]]);
    assert.deepEqual(
      [slots()[0].children[0].children[0].src, slots()[1].children[0].children[0].src, slots()[1].children[0].title, slots()[1].find('studio-slot-badge')[0].textContent],
      ['/preview/sujet.png', '/preview/deux.png', 'Sujet 1 gardé : Wan 2.2 ne le prend pas.', '@1'],
    );
    // × on a subject kept takes it away for good too: nothing greyed is left, nor the line.
    slots()[1].find('studio-slot-remove')[0].onclick();
    assert.deepEqual(pieces(), [['Début', false, false]]);
    assert.deepEqual(note(), []);
    // A model that takes an end only: the start given keeps its end of the line of time, greyed.
    model('e');
    assert.deepEqual(pieces(), [['Début', true, true], ['Fin', false, false]]);
    assert.deepEqual(body.find('studio-frames')[0].children.map(part => part.className.split(' ')[0]), ['studio-piece', 'studio-span', 'studio-piece']);
    assert.deepEqual(note(), [['note', 2, 'L’image de début ne partira pas avec Fin seule.']]);
  } finally {
    restore();
  }
});

test('les entrées suivent le modèle : chacune a son cadre ou son mot à l’écran, et rien d’autre n’est montré', async () => {
  // Il n’y a plus de liste « Ajouter » : tout ce que le modèle en main prend se voit, ce qu’il ne prend pas ne se montre pas.
  const image = { count: 1, media: ['image'] },
    shape = { limits: sizes, size: { width: 768, height: 448 }, settings: [], seeded: true },
    moss = { ...shape, id: 'm', name: 'MOSS Image', family: 'moss', roles: {} },
    krea = { ...shape, id: 'k', name: 'Krea 2', family: 'krea2', roles: { source: { ...image, many: false } } },
    // (One this computer cannot run, listed first.)
    turbo = { ...krea, id: 't', name: 'Krea 2 Turbo', unavailable: 'Krea 2 Turbo demande une carte graphique NVIDIA.' },
    // (One that takes subjects only, listed before LTX 2.5.)
    omni = { ...shape, id: 'o', name: 'MiniMax H3 Omni', family: 'minimax_h3', lengths: { seconds: [121 / 24], standard: 121 / 24 }, roles: { reference: { count: 2, media: ['image'] } } },
    ltx = { ...shape, id: 'l', name: 'LTX 2.5', family: 'ltx25', lengths: { seconds: [121 / 24], standard: 121 / 24 }, roles: { reference: { count: 3, media: ['image'] }, end_image: image, start_image: image } },
    // (As MiniMax H3: a start image or subjects, never both.)
    either = { ...shape, id: 'h', name: 'L’un ou l’autre', lengths: { seconds: [121 / 24], standard: 121 / 24 }, exclusive: [['start_image'], ['reference']], roles: { start_image: image, reference: { count: 2, media: ['image'] } } },
    scail = {
      ...shape,
      id: 's',
      name: 'Wan 2.1 SCAIL-2',
      family: 'wan_scail2',
      verb: 'replace_character',
      follows: true,
      roles: { source: { count: 1, media: ['video'], many: false }, reference: { count: 1, media: ['image'], many: false } },
    },
    sfx = { id: 'x', name: 'Bruitages (MOSS-SoundEffect v2)', family: 'moss_sfx', roles: {}, settings: [] },
    ace = { id: 'a', name: 'Musique (ACE-Step 1.5 XL)', family: 'acestep15', roles: {}, settings: [{ key: 'lyrics', type: 'string', maxLength: 4000 }] };
  const page = await studioPage(
    { create_image: [moss, turbo, krea], create_video: [omni, ltx, either], replace_character: [scail], create_audio: [sfx, ace] },
    { 'tools/action': () => ({ requestId: 'q', plan: { parameters: {} } }), 'tools/execute': () => new Promise(() => {}) },
  );
  const { body, restore } = page;
  try {
    const picker = page.page['studio-view'].children.find(child => child.tag === 'input'),
      model = id => {
        const chosen = body.find('studio-model-pick')[0];
        chosen.value = id;
        chosen.onchange();
      },
      // Chaque entrée : sa place, son mot, ce que son bouton dit, si elle est donnée.
      shown = () => body.find('studio-piece').map(piece => {
        const [tile] = piece.find('studio-slot');
        return [tile.dataset.slot, piece.find('studio-piece-word')[0].textContent, /is-filled/.test(tile.className)];
      }),
      ask = at => body.find('studio-slot-pick')[at].onclick(),
      give = async (name, type = 'image/png') => {
        picker.files = [{ name, type }];
        await picker.onchange();
        await new Promise(resolve => setTimeout(resolve, 5));
      };
    // MOSS Image ne prend aucune image : aucune entrée, aucun « + ».
    assert.deepEqual([shown(), body.find('studio-add'), body.find('studio-plateau')], [[], [], []]);
    model('k');
    assert.deepEqual(shown(), [['source-0', 'Image à modifier', false]]);
    ask(0);
    assert.deepEqual([picker.clicks, picker.accept], [1, 'image/png,image/jpeg,image/webp']);
    await give('visage.png');
    assert.deepEqual(shown(), [['source-0', 'Image à modifier', true]]);

    page.mode('video');
    // Des sujets seulement : ni Début ni Fin, même éteints.
    model('o');
    assert.deepEqual(shown(), [['reference-0', 'Sujet', false]]);
    model('l');
    assert.deepEqual(shown(), [['start_image-0', 'Début', false], ['end_image-0', 'Fin', false], ['reference-0', 'Sujet', false]]);
    ask(1);
    await give('fin.png');
    // Un sujet donné, la place du suivant vient ; au troisième, il n'y en a plus.
    for (const name of ['un.png', 'deux.png', 'trois.png']) {
      ask(body.find('studio-slot-pick').length - 1);
      await give(name);
    }
    assert.deepEqual(shown(), [
      ['start_image-0', 'Début', false],
      ['end_image-0', 'Fin', true],
      ['reference-0', 'Sujet', true],
      ['reference-1', 'Sujet', true],
      ['reference-2', 'Sujet', true],
    ]);
    assert.deepEqual(body.find('studio-references')[0].find('studio-slot').map(tile => tile.children[0].children[0].src), ['/preview/un.png', '/preview/deux.png', '/preview/trois.png']);
    // Un début ou des sujets, jamais les deux : la place reste et dit pourquoi elle ne prend rien.
    model('h');
    const [start] = body.find('studio-slot').filter(tile => tile.dataset.slot === 'start_image-0');
    assert.match(start.className, /is-blocked/);
    assert.equal(start.children[0].title, 'Ne se combine pas avec : Sujet');
    // SCAIL-2 : la vidéo à suivre (les fichiers de vidéos), puis son personnage, déjà donné.
    model('s');
    assert.deepEqual(shown().slice(0, 2), [['source-0', 'À suivre', false], ['reference-0', 'Personnage', true]]);
    ask(0);
    assert.equal(picker.accept, 'video/mp4,video/webm');

    // Son : aucune image ; les paroles d'une musique dans ses réglages, pas ailleurs.
    page.mode('audio');
    model('x');
    const under = element => [element, ...(element.children ?? []).flatMap(child => (child?.children ? under(child) : []))],
      lyrics = (root = body) => under(root).filter(element => element.dataset?.ai === 'setting-lyrics').length;
    assert.deepEqual([shown(), lyrics()], [[], 0]);
    model('a');
    assert.deepEqual([lyrics(), lyrics(body.find('studio-settings-window')[0])], [1, 1]);
  } finally {
    restore();
  }
});

test('(0.6.477) « Boîtes »: added by « Ajouter », drawn by a gesture, described, sent as their layout', async () => {
  const { LAYOUT_HINT } = await import('../public/layout-editor.mjs');
  const { layoutPrompt, layoutUnread } = await import('../public/layout-boxes.mjs');
  const shape = { limits: sizes, size: { width: 1024, height: 1024 }, settings: [], seeded: true },
    moss = { ...shape, id: 'm', name: 'MOSS Image', family: 'moss', layout: true, roles: {} },
    krea = { ...shape, id: 'k', name: 'Krea 2', family: 'krea2', roles: {} };
  const page = await studioPage(
    { create_image: [moss, krea] },
    {
      'tools/action': () => ({ requestId: 'q', plan: { parameters: { width: 1024, height: 1024 } } }),
      'tools/execute': () => ({ id: 'j', state: 'error', error: 'rien' }),
    },
  );
  const { body, studio, asked, said, pageKeys, restore } = page;
  // (What a gesture draws meanwhile leaves the frame as the browser takes it away.)
  Object.getPrototypeOf(body).remove = function () {
    this.removed = true;
  };
  try {
    const model = id => {
        const chosen = body.find('studio-model-pick')[0];
        chosen.value = id;
        chosen.onchange();
      },
      piece = () => body.find('studio-boxes')[0],
      count = () => body.find('studio-boxes-count')[0]?.textContent,
      windows = () => body.find('studio-piece-window').map(found => found.attributes['aria-label']),
      layers = () => body.find('studio-layout').map(found => found.className),
      go = () => body.find('studio-go')[0],
      sent = async () => {
        await go().onclick();
        await settle();
        return asked.findLast(([route]) => route === 'tools/action')[1].arguments;
      };
    // The frame where the boxes are drawn, laid out as a page lays it out: 512 px square, at 100, 50.
    const RECT = { left: 100, top: 50, width: 512, height: 512, right: 612, bottom: 562 },
      canvas = () => {
        const [root] = body.find('studio-layout').filter(found => /is-drawing/.test(found.className));
        return Object.assign(root.children[0], { getBoundingClientRect: () => RECT, querySelector: () => null });
      },
      // A gesture of the hand, in fractions of the frame: pressed, moved, released.
      drag = (from, to) => {
        const frame = canvas(),
          at = ([x, y]) => ({ pointerId: 1, clientX: RECT.left + x * RECT.width, clientY: RECT.top + y * RECT.height });
        frame.onpointerdown({ ...at(from), button: 0, target: { closest: () => null }, preventDefault() {} });
        frame.onpointermove(at([(from[0] + to[0]) / 2, (from[1] + to[1]) / 2]));
        frame.onpointermove(at(to));
        frame.onpointerup(at(to));
      };
    // MOSS Image: « Boîtes », (0.6.600, his choice 10 of 04/12) a line of the window of the Réglages, no longer a
    // choice of « Ajouter »; not on the plateau yet, nothing over the frame.
    const boxesRow = () => body.find('studio-settings-window')[0]?.find('studio-boxes-set')[0],
      row = () => {
        const [label, put] = boxesRow().children;
        return [label.textContent, put.children[0]?.textContent, put.disabled, put.title];
      },
      putBoxes = () => {
        body.find('studio-settings-pick')[0].onclick();
        boxesRow().children[1].onclick();
      };
    assert.equal(body.find('studio-model-pick')[0].value, 'm');
    assert.deepEqual(row(), ['Boîtes', 'Ajouter', false, undefined]);
    assert.deepEqual([piece(), layers()], [undefined, []]);
    // Chosen (B20): its piece, its count, its window open; the empty frame says what to do, ready to be drawn in.
    putBoxes();
    assert.deepEqual(
      [piece().className, piece().children[1].textContent, count(), windows()],
      ['studio-piece studio-boxes is-open', 'Boîtes', '0', ['Boîtes']],
    );
    assert.equal(body.find('studio-boxes-window')[0].find('studio-boxes-said')[0].textContent, LAYOUT_HINT);
    assert.deepEqual(
      [body.find('studio-blank-title')[0]?.textContent, body.find('studio-blank-text')[0]?.textContent],
      ['Tracez une boîte.', 'Appuyez, glissez, relâchez.'],
    );
    assert.deepEqual(layers(), ['studio-layout is-drawing is-blank']);
    assert.deepEqual(row(), [
      'Boîtes',
      'déjà posées',
      true,
      'Les boîtes sont déjà posées : cliquez sur leur case pour les changer.',
    ]);
    // Drawn (B21, B22): box 1 where the hand went, its window open beside it; the frame says nothing any more.
    drag([0.25, 0.25], [0.75, 0.5]);
    assert.deepEqual([count(), windows(), body.find('studio-blank-title')], ['1', ['Boîte 1'], []]);
    const place = box => [box.className, ...['left', 'top', 'width', 'height'].map(side => box.style[side])];
    assert.deepEqual(body.find('studio-layout-box').map(place), [
      ['studio-layout-box is-chosen', '25%', '25%', '50%', '25%'],
    ]);
    // A prompt and a box without its description (B24): « Créer » greyed, why in its tooltip; pressed, said.
    page.prompt().value = 'A minimalist travel poster.';
    page.prompt().oninput();
    studio.render();
    assert.deepEqual([go().disabled, go().title, windows()], [true, 'Décrivez la boîte 1 pour créer', ['Boîte 1']]);
    await go().onclick();
    await settle();
    assert.deepEqual(
      [said.at(-1), asked.filter(([route]) => route === 'tools/action').length],
      ['Décrivez la boîte 1 pour créer', 0],
    );
    // Described in its window: « Créer » lit; sent, the prompt is their layout at the size made (lot 2).
    const [field] = body.find('studio-box-window')[0].find('studio-box-field');
    assert.deepEqual(
      [field.children[0].textContent, field.children[1].placeholder],
      ['Description', 'Ce qu’on voit dans cette boîte : la chose, sa matière, ses couleurs'],
    );
    field.children[1].value = 'A red hot-air balloon.';
    field.children[1].oninput();
    studio.render();
    assert.equal(go().disabled, false);
    const balloon = { x: 0.25, y: 0.25, w: 0.5, h: 0.25, label: 'object', caption: 'A red hot-air balloon.' },
      laid = layoutPrompt('A minimalist travel poster.', [balloon], { width: 1024, height: 1024 }),
      withMoss = await sent();
    assert.deepEqual([withMoss.workflow, withMoss.prompt], ['m', laid]);
    assert.deepEqual(JSON.parse(withMoss.prompt).items, [
      { label: 'object', caption: 'A red hot-air balloon.', bbox: [-256, -256, 0, 256] },
    ]);
    // Krea 2 does not read them (B25, B28): the piece greyed, the boxes greyed over the frame, the line under the
    // plateau; its window says why; no line « Boîtes » in its Réglages; sent, the prompt alone.
    model('k');
    assert.match(piece().className, /is-off/);
    assert.deepEqual(body.find('studio-layout-box').map(box => box.className), ['studio-layout-box is-greyed']);
    assert.deepEqual(
      body.find('studio-plateau-note').map(line => line.children.at(-1).textContent),
      [layoutUnread('Krea 2', 1)],
    );
    assert.equal(boxesRow(), undefined);
    piece().children[0].children[0].onclick();
    assert.deepEqual(
      body.find('studio-boxes-window').map(pane => [pane.className, pane.find('studio-boxes-said')[0].textContent]),
      [['neuf panneau studio-piece-window studio-boxes-window is-greyed', layoutUnread('Krea 2', 1, { window: true })]],
    );
    pageKeys.forEach(listener => listener({ key: 'Escape', target: {}, preventDefault() {} }));
    studio.render();
    assert.deepEqual(windows(), []);
    const withKrea = await sent();
    assert.deepEqual([withKrea.workflow, withKrea.prompt], ['k', 'A minimalist travel poster.']);
    // Back to MOSS Image, then « Retirer » (its ×, N8): the piece leaves the plateau and the frame, its box kept;
    // the prompt goes alone; its line says the box kept, « Ajouter » puts it back with its words.
    model('m');
    assert.doesNotMatch(piece().className, /is-off/);
    piece().children[0].children[1].onclick();
    assert.deepEqual([piece(), layers(), body.find('studio-plateau-note')], [undefined, [], []]);
    assert.deepEqual(
      [...row(), boxesRow().find('glass-menu-note')[0]?.textContent],
      ['Boîtes', 'Ajouter', false, undefined, '1 boîte gardée'],
    );
    assert.equal((await sent()).prompt, 'A minimalist travel poster.');
    putBoxes();
    assert.deepEqual([count(), windows()], ['1', ['Boîtes']]);
    assert.deepEqual(
      body
        .find('studio-boxes-window')[0]
        .find('studio-boxes-line')
        .map(line => line.children[0].attributes['aria-label']),
      ['Boîte 1 · Objet · A red hot-air balloon.'],
    );
    assert.equal((await sent()).prompt, laid);
  } finally {
    delete Object.getPrototypeOf(body).remove;
    restore();
  }
});

// (0.6.477, B31, N9) Its caption, « Boîtes · 3 », its eye over the picture; the boxes over it while their window
// is open.
test('(0.6.477) a take made with boxes comes back in the Studio with them', async () => {
  const { layoutPrompt } = await import('../public/layout-boxes.mjs');
  const { proposedValues } = await import('../public/studio/valeurs.mjs');
  const shape = { limits: sizes, size: { width: 1024, height: 1024 }, settings: [], seeded: true },
    moss = { ...shape, id: 'm', name: 'MOSS Image', family: 'moss', layout: true, roles: {} },
    title = { label: 'text', caption: 'Large dark-blue uppercase title.', text: 'EXPLORE' },
    poster = [
      { x: 0.25, y: 0.0625, w: 0.5, h: 0.125, ...title },
      { x: 0.3125, y: 0.3125, w: 0.375, h: 0.5, label: 'object', caption: 'A flat blue mountain illustration.' },
      { x: 0.0625, y: 0.625, w: 0.125, h: 0.1875, label: 'character', caption: 'A small hiker with a red backpack.' },
    ],
    prompt = layoutPrompt('A minimalist travel poster.', poster, { width: 1024, height: 1024 }),
    record = {
      id: 'poster',
      conversationId: 'c1',
      workflowId: 'm',
      mediaType: 'image',
      prompt,
      parameters: { seed: 418920355, width: 1024, height: 1024 },
      outputs: [{ originalUrl: '/poster.png', take: 6, width: 1024, height: 1024 }],
    },
    opened = [];
  // A proposal of Moodix AI made with boxes: its caption in the prompt, its boxes on their piece.
  const plan = { prompt, parameters: { width: 1024, height: 1024 } },
    proposed = proposedValues({ tool: 'create_image', plan }, [moss]);
  assert.deepEqual(
    [proposed.prompt, proposed.boxes.map(box => [box.label, box.x, box.y, box.w, box.h])],
    ['A minimalist travel poster.', poster.map(box => [box.label, box.x, box.y, box.w, box.h])],
  );
  const page = await studioPage(
    { create_image: [moss] },
    {
      'tools/action': () => ({ requestId: 'q', plan: { parameters: { width: 1024, height: 1024 } } }),
      'tools/execute': () => ({ id: 'j', state: 'error', error: 'rien' }),
    },
    { runs: [record], viewOutput: shown => opened.push(shown.id) },
  );
  const { body, studio, asked, pageKeys, restore } = page;
  const eye = () => body.find('take-eye-button')[0],
    click = { preventDefault() {}, stopPropagation() {} };
  try {
    const piece = () => body.find('studio-boxes')[0],
      layers = () => body.find('studio-layout').map(found => [found.className, Boolean(found.hidden)]),
      windows = () => body.find('studio-piece-window').map(found => found.attributes['aria-label']),
      go = () => body.find('studio-go')[0];
    // Its prompt is its caption, never the JSON; its picture named so; its boxes back on their piece.
    assert.equal(page.prompt().value, 'A minimalist travel poster.');
    assert.equal(body.find('studio-frame-result')[0].alt, 'A minimalist travel poster.');
    assert.deepEqual(
      [body.find('studio-boxes-count')[0].textContent, piece().children[0].children[0].attributes['aria-label']],
      ['3', 'Boîtes · 3'],
    );
    // Over its picture, the eye alone (B31): pressed, the three boxes in thin lines; nothing to draw in.
    assert.deepEqual(layers(), [['studio-layout is-eye', false]]);
    assert.deepEqual(
      [eye().attributes['aria-pressed'], eye().title],
      ['true', 'Ce que le modèle a reçu : les 3 boîtes. Cliquez pour voir l’image seule.'],
    );
    assert.deepEqual(body.find('take-eye-box').map(line => line.hidden), [false, false, false]);
    // A click on the eye: the picture alone, its page not opened; a click on the picture opens it.
    eye().onclick(click);
    assert.deepEqual(
      [eye().attributes['aria-pressed'], body.find('take-eye-box').map(line => line.hidden), opened],
      ['false', [true, true, true], []],
    );
    body.find('studio-frame-result')[0].onclick();
    assert.deepEqual(opened, ['poster']);
    eye().onclick(click);
    // Their window opened by their case (N9): the boxes of the draft over the picture, to change; the eye hidden.
    piece().children[0].children[0].onclick();
    assert.deepEqual(layers(), [['studio-layout is-eye', true], ['studio-layout is-drawing', false]]);
    assert.deepEqual(windows(), ['Boîtes']);
    const shown = body.find('studio-layout-box');
    assert.deepEqual(shown.map(box => box.dataset.index), ['0', '1', '2']);
    // A click on box 2 (pressed and released on it): its window, beside it; Échap closes it in place, the eye back
    // over the picture.
    const [drawing] = body.find('studio-layout').filter(found => /is-drawing/.test(found.className)),
      frame = Object.assign(drawing.children[0], {
        getBoundingClientRect: () => ({ left: 100, top: 50, width: 512, height: 512, right: 612, bottom: 562 }),
        querySelector: () => null,
      }),
      on = { pointerId: 1, clientX: 356, clientY: 306 },
      target = { closest: name => (name === '.studio-layout-box' ? shown[1] : null) };
    frame.onpointerdown({ ...on, button: 0, target, preventDefault() {} });
    frame.onpointerup(on);
    assert.deepEqual(windows(), ['Boîte 2']);
    pageKeys.forEach(listener => listener({ key: 'Escape', target: {}, preventDefault() {} }));
    assert.deepEqual(layers(), [['studio-layout is-eye', false], ['studio-layout is-drawing', true]]);
    studio.render();
    assert.deepEqual([layers(), windows()], [[['studio-layout is-eye', false]], []]);
    // Made again: the same layout goes, at the size of the take.
    assert.equal(go().disabled, false);
    await go().onclick();
    await settle();
    assert.equal(asked.findLast(([route]) => route === 'tools/action')[1].arguments.prompt, prompt);
  } finally {
    // (The eye is pressed for the whole page: as it was for the tests after this one.)
    if (eye()?.attributes['aria-pressed'] === 'false') eye().onclick(click);
    restore();
  }
});

test('(0.6.204) the window of a piece closes at a press beside it, at Échap, with its piece, for the list « Ajouter »; under a proposal its images are those of Moodix AI', async () => {
  const image = { count: 1, media: ['image'] },
    shape = { limits: sizes, size: { width: 768, height: 448 }, settings: [], seeded: true, lengths: { seconds: [121 / 24], standard: 121 / 24 } },
    ltx = { ...shape, id: 'l', name: 'LTX 2.5', roles: { start_image: image, end_image: image, reference: { count: 3, media: ['image'] } } },
    wan = { ...shape, id: 'w', name: 'Wan 2.2', roles: { start_image: image } },
    still = { id: 'i', name: 'Image', roles: { source: { ...image, many: false } }, limits: sizes, size: { width: 1024, height: 1024 }, settings: [] },
    scail = { ...shape, id: 's', name: 'SCAIL-2', verb: 'replace_character', follows: true, roles: { source: { count: 1, media: ['video'], many: false }, reference: { ...image, many: false } } };
  let page = await studioPage(
    { create_image: [still], create_video: [ltx, wan], replace_character: [scail] },
    { 'tools/action': () => ({ requestId: 'q', plan: { parameters: {} } }), 'tools/execute': () => new Promise(() => {}) },
  );
  try {
    const { body, studio, pagePointers, pageKeys } = page;
    page.mode('video');
    const pane = () => body.find('studio-piece-window').map(found => found.attributes['aria-label']),
      open = index => body.find('studio-slot-pick')[index].onclick(),
      model = id => {
        const pick = body.find('studio-model-pick')[0];
        pick.value = id;
        pick.onchange();
      },
      press = target => {
        pagePointers.forEach(listener => listener({ target }));
        // (Closed without drawing the Studio again, a press being a click too: seen once it is drawn.)
        studio.render();
      };
    for (const [index, name] of [[0, 'debut.png'], [1, 'fin.png']]) {
      body.find('studio-slot')[index].ondrop({ preventDefault() {}, stopPropagation() {}, dataTransfer: { files: [{ name }], setData() {} } });
      await new Promise(resolve => setTimeout(resolve, 5));
    }
    open(1);
    assert.deepEqual(pane(), ['Image de fin']);
    // A press on its piece (its case, its window) leaves it open; beside it, it closes.
    press({ closest: selector => (selector === '.studio-piece.is-open' ? {} : null) });
    assert.deepEqual(pane(), ['Image de fin']);
    press({ closest: () => null });
    assert.deepEqual(pane(), []);
    // Échap closes it, and is taken: nothing else hears it.
    open(0);
    assert.deepEqual(pane(), ['Image de début']);
    let taken = 0;
    pageKeys.forEach(listener => listener({ key: 'Escape', target: {}, preventDefault: () => taken++ }));
    studio.render();
    assert.deepEqual([pane(), taken], [[], 1]);
    open(1);
    assert.deepEqual(pane(), ['Image de fin']);
    // Another model, which does not take its piece: closed, and not open again back with the first.
    model('w');
    assert.deepEqual(pane(), []);
    model('l');
    assert.deepEqual(pane(), []);
    // Another mode: closed.
    open(0);
    page.mode('image');
    page.mode('video');
    assert.deepEqual(pane(), []);
    // « Retirer » on a subject: its window goes with it, it does not pass to the subject that takes its place.
    const drop = async (index, name) => {
      body.find('studio-slot')[index].ondrop({ preventDefault() {}, stopPropagation() {}, dataTransfer: { files: [{ name }], setData() {} } });
      await new Promise(resolve => setTimeout(resolve, 5));
    };
    await drop(2, 'un.png');
    await drop(3, 'deux.png');
    open(2);
    assert.deepEqual(pane(), ['Sujet 1']);
    body.find('studio-window-foot')[0].children.find(part => part.children[0]?.textContent === 'Retirer').onclick();
    assert.deepEqual([pane(), body.find('studio-references')[0].find('studio-slot')[0].children[0].children[0].src], [[], '/preview/deux.png']);
    // A piece dragged to another case leaves no window behind: its case given again, none opens by itself.
    body.find('studio-slot')[1].find('studio-slot-remove')[0].onclick();
    open(0);
    assert.deepEqual(pane(), ['Image de début']);
    body.find('studio-slot')[0].children[0].ondragstart({ preventDefault() {}, stopPropagation() {}, dataTransfer: { files: [], setData() {} } });
    body.find('studio-slot')[1].ondrop({ preventDefault() {}, stopPropagation() {}, dataTransfer: { files: [], setData() {} } });
    assert.deepEqual([pane(), body.find('studio-slot').slice(0, 2).map(tile => /is-filled/.test(tile.className))], [[], [false, true]]);
    await drop(0, 'debut.png');
    assert.deepEqual(pane(), []);
    // Another mode where the piece of the same place is given too (the image to modify of Image, the video to
    // follow of Vidéo): the window does not pass from one to the other.
    model('s');
    body.find('studio-slot')[0].ondrop({ preventDefault() {}, stopPropagation() {}, dataTransfer: { files: [{ name: 'clip.mp4', type: 'video/mp4' }], setData() {} } });
    await new Promise(resolve => setTimeout(resolve, 5));
    assert.match(body.find('studio-slot')[0].className, /is-filled/);
    page.mode('image');
    await drop(0, 'photo.png');
    open(0);
    assert.deepEqual(pane(), ['Image à modifier']);
    page.mode('video');
    assert.deepEqual([body.find('studio-model-pick')[0].value, pane()], ['s', []]);
    model('l');
    // (0.6.466) While a take of the Studio is made, its window stays: the next request is set meanwhile.
    open(0);
    page.prompt().value = 'Un phare';
    page.prompt().oninput();
    void body.find('studio-go')[0].onclick();
    await settle();
    assert.deepEqual(
      [body.find('studio-stop').length, pane(), body.find('studio-slot-pick')[0].disabled],
      [1, ['Image de début'], false],
    );
  } finally {
    page.restore();
  }
  // Under a proposal of Moodix AI: the window of its image opens, « Changer… » greyed with why, no « Retirer ».
  const { clip, request } = proposalOf();
  request.plan.references = [{ role: 'start_image', roleLabel: 'Image de début', preview: '/debut.jpg' }];
  page = await studioPage({ create_video: [clip] }, {});
  try {
    const answer = page.studio.propose(request, new AbortController().signal);
    await settle();
    assert.equal(page.studio.proposing(), true);
    page.body.find('studio-slot-pick')[0].onclick();
    const foot = page.body.find('studio-window-foot')[0].children;
    // (16/12) The images of a proposal change as any other: « Changer… » and « Retirer » answer.
    assert.deepEqual(
      foot.slice(1).map(part => [part.textContent || part.children[0].textContent, Boolean(part.disabled)]),
      [
        ['Changer…', false],
        ['Retirer', false],
      ],
    );
    page.studio.decline();
    assert.equal(await answer, 'deny');
  } finally {
    page.restore();
  }
});

test('une fin que le modèle ne prend pas n’est pas montrée, ni sous une proposition ni dans une suite', async () => {
  const greyed = body => [body.find('studio-plateau-note').length, body.find('studio-piece').filter(piece => /is-off/.test(piece.className)).length];
  const end = body => body.find('studio-slot').find(tile => tile.dataset.slot === 'end_image-0');
  // A proposal whose image has a role its model has not (an end image, for a model that takes a start only): its
  // note says that it does not go, the plateau does not say it a second time.
  const { clip, request } = proposalOf();
  request.plan.references = [{ role: 'end_image', roleLabel: 'Image de fin', preview: '/fin.jpg' }];
  request.notes = ['L’image de fin ne part pas avec Clip.'];
  let page = await studioPage({ create_video: [clip] }, {});
  try {
    const answer = page.studio.propose(request, new AbortController().signal);
    await settle();
    assert.equal(page.studio.proposing(), true);
    assert.deepEqual(page.body.find('studio-proposal-note').map(note => note.textContent), ['L’image de fin ne part pas avec Clip.']);
    assert.deepEqual([greyed(page.body), end(page.body)], [[0, 0], undefined]);
    page.studio.decline();
    assert.equal(await answer, 'deny');
  } finally {
    page.restore();
  }
  // A continuation: the start image given for a new clip is no part of it, and is not said to stay behind.
  const { tools, runs } = continuing();
  page = await studioPage(tools, {}, { runs });
  try {
    page.mode('video');
    page.body.find('studio-slot')[0].ondrop({ preventDefault() {}, stopPropagation() {}, dataTransfer: { files: [{ name: 'debut.png' }], setData() {} } });
    await new Promise(resolve => setTimeout(resolve, 5));
    assert.match(page.body.find('studio-slot')[0].className, /is-filled/);
    prolonger(page).onclick();
    // La vidéo prend la place du début ; la fin, qu'il ne prend pas, n'est pas là.
    assert.deepEqual(greyed(page.body), [0, 0]);
    assert.deepEqual(page.body.find('studio-slot').map(tile => tile.dataset.slot), ['source-0']);
  } finally {
    page.restore();
  }
});

test('the plateau (0.6.201): one block without a title, a word under each piece, start and end on a line of time, subjects numbered without holes', async () => {
  const lengths = { seconds: [121 / 24, 193 / 24, 241 / 24], standard: 121 / 24 },
    video = {
      id: 'v',
      name: 'Clip',
      styled: true,
      limits: sizes,
      size: { width: 768, height: 448 },
      settings: [],
      seeded: true,
      lengths,
      exclusive: [['start_image', 'end_image'], ['reference']],
      roles: {
        start_image: { count: 1, media: ['image'] },
        end_image: { count: 1, media: ['image'] },
        reference: { count: 3, media: ['image'] },
      },
    },
    // A model that takes a start image only.
    other = { ...video, id: 'w', name: 'Autre', exclusive: [], roles: { start_image: { count: 1, media: ['image'] } } };
  const { body, restore, mode } = await studioPage({ create_video: [video, other] });
  try {
    mode('video');
    const slots = () => body.find('studio-slot'),
      picks = () => body.find('studio-slot-pick'),
      shown = () => slots().map(tile => (tile.className.includes('is-filled') ? tile.children[0].children[0].src : '')),
      badges = () => body.find('studio-slot-badge').map(badge => badge.textContent),
      event = files => ({ preventDefault() {}, stopPropagation() {}, dataTransfer: { files, setData() {} } }),
      drop = async (index, name) => {
        slots()[index].ondrop(event([{ name }]));
        await new Promise(resolve => setTimeout(resolve, 5));
      },
      model = id => {
        const pick = body.find('studio-model-pick')[0];
        pick.value = id;
        pick.onchange();
      };
    // (0.6.201, captures 93 and 108) One block, the plateau, where there were two with their titles (« Début et
    // fin », « Sujets »): the start and the end on its first row, the subjects on the next; no « is-flash » yet.
    const plateau = () => body.find('studio-input-block'),
      [frames] = body.find('studio-frames'),
      [references] = body.find('studio-references');
    assert.deepEqual(plateau().map(block => block.className), ['studio-input-block studio-plateau']);
    assert.deepEqual(plateau()[0].children.map(row => row.className), ['studio-plateau-row studio-frames', 'studio-plateau-row']);
    assert.deepEqual(body.find('studio-input-title'), []);
    assert.equal(frames.attributes['aria-label'], 'Début et fin');
    // (0.6.190) « Sujets », no longer « Références »: the case receives a character, an object or a place
    // (#ref and « Références du projet » are files, and keep their name).
    assert.equal(references.attributes['aria-label'], 'Sujets');
    // (0.6.201, his decision of 21/11) A word under each piece, for the eye: its button says its whole name aloud.
    const words = () => body.find('studio-piece').map(piece => piece.children.map(part => part.className.split(' ')[0] + ':' + part.textContent).at(-1));
    assert.deepEqual(words(), ['studio-piece-word:Début', 'studio-piece-word:Fin', 'studio-piece-word:Sujet']);
    assert.deepEqual(body.find('studio-piece-word').map(word => word.attributes['aria-hidden']), ['true', 'true', 'true']);
    assert.deepEqual(body.find('studio-piece').map(piece => /is-empty/.test(piece.className)), [true, true, true]);
    assert.deepEqual(
      picks().map(pick => pick.attributes['aria-label']),
      ['Ajouter l’image de début', 'Ajouter l’image de fin', 'Ajouter le sujet 1'],
    );
    assert.equal(picks()[1].title, 'Image de fin (facultatif) · glisser, coller ou cliquer');
    // (0.6.201) Which subject it is of how many, in the tooltip of the empty case: « n/3 » is gone from the block.
    assert.equal(picks()[2].title, 'Sujet 1 sur 3 : personnage, objet ou décor · glisser, coller ou cliquer');
    assert.deepEqual(body.find('studio-references-count'), []);
    // (0.6.893) What each case takes, for the hand that carries a take over it: it lights up, its word does not change
    // (it was named « DÉBUT », « CHANGER » in capitals in the place of its word).
    assert.deepEqual(slots().map(tile => [tile.dataset.media, tile.dataset.name]), [['image', undefined], ['image', undefined], ['image', undefined]]);
    // Vides, un « + » chacun, que le cadre de Début et de Fin cache sous leur mot (studio/colonne.css).
    assert.deepEqual(picks().map(pick => pick.children[0].children[0].attributes.href), ['#k-plus', '#k-plus', '#k-plus']);

    // The length set, on the line.
    const [time] = body.find('studio-span-time');
    assert.equal(time.children[0].textContent, '05.04 S');
    // (0.6.861) A video with three lengths: one duration control, the sliding pill — the bar of
    // Réglages is gone. Moved to the longest by its keys: the line follows at once, without
    // drawing the Studio again.
    assert.equal(body.find('studio-bar').filter(item => item.dataset.ai === 'duration').length, 0);
    time.onkeydown({ key: 'End', preventDefault() {}, stopPropagation() {} });
    assert.equal(time.children[0].textContent, '10.04 S');

    // A start image: its picto stays, small, in a badge; the former swap button is gone.
    await drop(0, 'a.png');
    assert.equal(slots()[0].find('studio-slot-badge').length, 1);
    assert.equal(picks()[0].attributes['aria-label'], 'Image de début · #ref1 · a.png');
    assert.equal(picks()[0].title, 'Image de début · glissez-la vers un autre emplacement pour changer son rôle');
    assert.deepEqual(body.find('studio-swap'), []);
    assert.deepEqual(shown(), ['/preview/a.png', '', '']);

    // A piece given is no longer « is-empty » (its word a little lighter then).
    assert.deepEqual(body.find('studio-piece').map(piece => /is-empty/.test(piece.className)), [false, true, true]);
    // Taken back, then subjects one at a time, numbered; the empty case says which one it is of the three.
    slots()[0].find('studio-slot-remove')[0].onclick();
    await drop(2, 'b.png');
    await drop(3, 'c.png');
    assert.deepEqual(badges(), ['@1', '@2']);
    assert.equal(picks()[4].title, 'Sujet 3 sur 3 : personnage, objet ou décor · glisser, coller ou cliquer');
    assert.deepEqual(words().slice(2), ['studio-piece-word:Sujet', 'studio-piece-word:Sujet', 'studio-piece-word:Sujet']);
    assert.match(picks()[2].attributes['aria-label'], /^Sujet 1 · /);
    // (0.6.190) « glissez-le » : the subject, no longer « la » of « la référence ».
    assert.equal(picks()[2].title, 'Sujet 1 · glissez-le vers un autre emplacement pour changer son rôle');
    assert.equal(picks()[4].attributes['aria-label'], 'Ajouter le sujet 3');
    assert.equal(slots().length, 5, 'start, end, two references and one empty slot');
    // @1 taken back: the next one becomes @1, no hole.
    body.find('studio-references')[0].find('studio-slot-remove')[0].onclick();
    assert.deepEqual(badges(), ['@1']);
    assert.equal(
      body.find('studio-references')[0].find('studio-slot')[0].children[0].children[0].src,
      '/preview/c.png',
    );
    assert.equal(picks()[3].title, 'Sujet 2 sur 3 : personnage, objet ou décor · glisser, coller ou cliquer');

    // Another model: its plateau says so for a moment (a light line); the unsupported end stays greyed.
    model('w');
    assert.equal(plateau().length, 1);
    // (0.6.202) The subject kept, which this model does not take, after its own pieces, and the line that says so.
    assert.deepEqual(
      plateau()[0].children.map(row => [row.className, row.attributes?.['aria-label']]),
      [
        ['studio-plateau-row studio-frames', 'Début et fin'],
        ['studio-plateau-row', undefined],
        ['studio-plateau-note', undefined],
      ],
    );
    assert.match(plateau()[0].className, /is-flash/);
    // (Pas de Fin : ce modèle ne la prend pas. Le sujet gardé reste, grisé.)
    assert.deepEqual(words(), ['studio-piece-word:Début', 'studio-piece-word:Sujet']);
    assert.deepEqual(body.find('studio-swap'), []);
    assert.equal(body.find('studio-span-time')[0].children[0].textContent, '10.04 S');
    // Back: the reference kept comes back with it.
    model('v');
    assert.deepEqual(badges(), ['@1']);
  } finally {
    restore();
  }
});

test('the screen: its format and length at the top left, no « i » (a click in the Sortie shows the details)', async () => {
  const video = {
      id: 'v',
      name: 'Clip',
      styled: true,
      limits: sizes,
      size: { width: 768, height: 448 },
      settings: [],
      seeded: true,
      stages: true,
      lengths: { seconds: [121 / 24, 193 / 24], standard: 121 / 24 },
      roles: {},
      loras: [{ id: 'grain', name: 'Grain', assistant: false, on: true, strength: { value: 0.8 } }],
    },
    image = {
      id: 'i',
      name: 'Image',
      styled: true,
      limits: sizes,
      size: { width: 1024, height: 1024 },
      settings: [],
      seeded: true,
      roles: {},
    },
    sound = {
      id: 's',
      name: 'Bruitages',
      roles: {},
      settings: [{ key: 'seconds', type: 'number', min: 1, max: 30, default: 10 }],
    },
    clip = {
      id: 'c',
      mediaType: 'video',
      prompt: 'un renard',
      workflowId: 'v',
      workflowName: 'Clip',
      parameters: {
        width: 512,
        height: 288,
        frames: 124,
        fps: 24,
        stage: 'draft',
        loras: [{ id: 'grain', strength: 0.8 }],
        styles: [{ name: 'sub\\light.safetensors', strength: 1 }],
      },
      outputs: [{ originalUrl: '/clip.mp4' }],
    };
  const { studio, body, restore, mode } = await studioPage(
    { create_image: [image], create_video: [video], create_audio: [sound] },
    {},
    { runs: [clip] },
  );
  try {
    const readout = () => body.find('studio-readout')[0].textContent;
    // The Studio opened on the mode of the last take, a clip (16/11). An image: its format; a sound:
    // its length; a clip: both (« BROUILLON » is in Détails now).
    assert.equal(body.dataset.mode, 'video');
    mode('image');
    assert.equal(readout(), '1:1');
    mode('audio');
    assert.equal(readout(), '10.00 S');
    mode('video');
    assert.equal(readout(), '16:9 - 05.04 S');
    // No « i » on the screen, nothing it opened.
    studio.show(clip);
    assert.deepEqual(body.find('studio-details-go'), []);
    assert.deepEqual(body.find('studio-details'), []);
  } finally {
    restore();
  }
});

test('the floppy disk keeps the settings of the model; chosen again, it is as it was left; nothing « Fixe » is kept', async () => {
  const lengths = { seconds: [121 / 24, 193 / 24, 241 / 24], standard: 121 / 24 },
    free = {
      id: 'h',
      name: 'H3',
      styled: true,
      direct: true,
      seeded: true,
      limits: sizes,
      size: { width: 768, height: 448 },
      settings: [],
      lengths,
      roles: {},
      loras: [
        { id: 'msr', name: 'MSR', assistant: true, on: false, strength: { min: 0, max: 2, default: 1 } },
        { id: 'net', name: 'Net', assistant: false, on: true, strength: { value: 0.7 } },
      ],
    },
    // Length, size and seed fixed in Workflows: no bar, no seed, nothing of them kept.
    fixed = {
      id: 'f',
      name: 'Fixe',
      styled: true,
      direct: false,
      seeded: false,
      limits: sizes,
      size: { width: 768, height: 448 },
      settings: [],
      roles: {},
    };
  const posted = [];
  const { body, restore, mode } = await studioPage(
    { create_video: [free, fixed] },
    {
      'studio/preset': request => {
        posted.push(request);
        return { workflow: request.workflow, preset: { ...request.preset, savedAt: 'maintenant' } };
      },
    },
  );
  try {
    mode('video');
    const disk = () => body.find('studio-save')[0],
      // (0.6.861) The duration of a video with three lengths: the sliding pill, no bar of Réglages.
      duration = () => body.find('studio-span-time')[0],
      model = id => {
        const pick = body.find('studio-model-pick')[0];
        pick.value = id;
        pick.onchange();
      };
    // Au pied du panneau des réglages, son nom écrit ; discret d'abord.
    assert.deepEqual([body.find('studio-settings-window')[0].children.at(-1), disk().children[0].textContent], [disk(), 'Garder ces réglages']);
    assert.equal(disk().dataset.state, 'still');
    assert.match(disk().attributes['aria-label'], /^Enregistrer ces réglages pour H3/);
    // A setting moved: a light pill. (0.6.861) The duration moves by the keys of the pill.
    duration().onkeydown({ key: 'ArrowRight', preventDefault() {}, stopPropagation() {} });
    assert.equal(disk().dataset.state, 'changed');
    // A seed and the LoRA left to the assistant, then saved: what is free, nothing else.
    body.find('studio-more-pill')[0].onclick();
    const seed = body.find('studio-seed')[0].children[1];
    seed.value = '42';
    seed.oninput();
    body.find('studio-lora-switch')[0].checked = true;
    body.find('studio-lora-switch')[0].onchange();
    await disk().onclick();
    await settle();
    const [first] = posted;
    assert.equal(first.workflow, 'h');
    assert.equal(first.preset.length, 193 / 24);
    assert.equal(first.preset.seed, '42');
    assert.equal(first.preset.format, '16:9');
    assert.deepEqual(first.preset.styles, []);
    assert.deepEqual(first.preset.loras, { msr: { on: true, strength: 1 } }, 'the LoRA fixed in Workflows is not kept');
    // Just saved: the check.
    assert.equal(disk().dataset.state, 'saved');
    assert.match(disk().attributes['aria-label'], /^Réglages enregistrés pour H3/);

    // Changed again, then another model: its own, nothing saved for it yet. (0.6.861) By the keys.
    duration().onkeydown({ key: 'End', preventDefault() {}, stopPropagation() {} });
    model('f');
    assert.equal(disk().dataset.state, 'still');
    await disk().onclick();
    await settle();
    assert.deepEqual(Object.keys(posted[1].preset), ['styles'], 'length, size and seed fixed: none of them kept');
    // Back to H3: as it was left (lot 286), the length moved after the saving too, and the disk says it is not kept;
    // the rest as saved. (0.6.861) The length of the pill, its raw value.
    model('h');
    assert.equal(duration().attributes['aria-valuenow'], String(241 / 24));
    assert.equal(duration().attributes['aria-valuetext'], '10.04 S');
    assert.equal(body.find('studio-seed')[0].children[1].value, '42');
    assert.equal(body.find('studio-lora-switch')[0].checked, true);
    assert.equal(disk().dataset.state, 'changed');
  } finally {
    restore();
  }
});

test('the settings saved for a model come back the first time the Studio shows it', async () => {
  const video = {
    id: 'h',
    name: 'H3',
    styled: true,
    direct: true,
    seeded: true,
    limits: sizes,
    size: { width: 768, height: 448 },
    settings: [],
    lengths: { seconds: [121 / 24, 193 / 24, 241 / 24], standard: 121 / 24 },
    roles: {},
  };
  const { body, restore, mode } = await studioPage(
    { create_video: [video] },
    {},
    {
      presets: {
        h: { length: 241 / 24, seed: '7', styles: [{ name: 'b.safetensors', strength: 0.5 }], savedAt: 'hier' },
      },
    },
  );
  try {
    mode('video');
    // (0.6.861) The duration of a video with three lengths: the sliding pill, no bar of Réglages.
    const duration = body.find('studio-span-time')[0];
    assert.equal(duration.attributes['aria-valuetext'], '10.04 S');
    assert.equal(body.find('studio-seed')[0].children[1].value, '7');
    assert.equal(body.find('studio-lora-row').length, 1);
  } finally {
    restore();
  }
});

test('a model this computer cannot run is greyed in the list with its reason, and never generates', async () => {
  const reason = 'Krea2 demande une carte graphique NVIDIA : son pilote n’en voit aucune sur cet ordinateur.';
  const model = (id, more = {}) => ({
    id,
    name: id,
    roles: {},
    limits: sizes,
    direct: true,
    size: { width: 1024, height: 1024 },
    settings: [],
    seeded: true,
    ...more,
  });
  const routes = { 'tools/action': () => ({ requestId: 'q', plan: { parameters: {} } }) };
  const started = asked => asked.filter(([route]) => route === 'tools/action').length;
  // Another model can run: it is the one in hand, the other is greyed in the list, its reason in its bubble.
  // (0.6.200) Nothing under the list: the model chosen can run (check of 21/11, overload, problem 8).
  let studio = await studioPage({ create_image: [model('moss'), model('krea', { unavailable: reason })] }, routes);
  try {
    const [usable, greyed] = studio.body.find('studio-model-pick')[0].children;
    assert.equal(usable.disabled, undefined);
    assert.deepEqual([greyed.disabled, greyed.title], [true, reason]);
    assert.deepEqual(studio.body.find('studio-model-note'), []);
    // « Générer » waits for a prompt only (55), not for the model greyed in the list.
    assert.deepEqual(
      [studio.body.find('studio-go')[0].disabled, studio.body.find('studio-go')[0].title],
      [true, 'Décrivez d’abord votre image.'],
    );
    studio.prompt().value = 'un phare';
    studio.prompt().oninput();
    studio.studio.render();
    assert.equal(studio.body.find('studio-go')[0].disabled, false);
  } finally {
    studio.restore();
  }
  // No other model: it is shown all the same, « Générer » greyed and saying why.
  studio = await studioPage({ create_image: [model('krea', { unavailable: reason })] }, routes);
  try {
    const go = studio.body.find('studio-go')[0];
    assert.deepEqual([go.disabled, go.title], [true, reason]);
    assert.equal(studio.body.find('studio-model-note')[0].textContent, reason);
    // Asked all the same (Ctrl + Entrée, or the button reached otherwise): nothing starts, and
    // the reason is said.
    studio.prompt().value = 'un phare';
    studio.prompt().oninput();
    studio.page['studio-view'].onkeydown({ key: 'Enter', ctrlKey: true, preventDefault() {} });
    await settle();
    await go.onclick();
    await settle();
    assert.equal(started(studio.asked), 0);
    // (0.6.253) In the bubble of « Générer » greyed, at once, as generer-maquette.md has it (a notice before).
    assert.equal(studio.said.at(-1), reason);
  } finally {
    studio.restore();
  }
  // (0.6.200) None can run (a computer without an NVIDIA card): under the list, the reason of the one in hand
  // alone, one sentence; the others greyed in the list, each its reason in its bubble. The four were said there.
  const other = 'MOSS Image demande une carte graphique NVIDIA : son pilote n’en voit aucune sur cet ordinateur.';
  studio = await studioPage({ create_image: [model('krea', { unavailable: reason }), model('moss', { unavailable: other })] }, routes);
  try {
    const options = studio.body.find('studio-model-pick')[0].children;
    assert.deepEqual(studio.body.find('studio-model-note').map(note => note.textContent), [reason]);
    assert.deepEqual(options.map(option => [option.disabled, option.title]), [[true, reason], [true, other]]);
  } finally {
    studio.restore();
  }
});

/**
 * (0.6.480) A model not on this computer, as lib/tool-catalog.mjs tells it to the Studio (studio({ offers })): greyed
 * for the router (`unavailable`), what it is for (`does`), and what to download for it (`missing`). `ready`: it is
 * there.
 */
const FREE = { name: 'Apache-2.0', url: 'https://www.apache.org/licenses/LICENSE-2.0', limits: '', restricted: false };
const absentModel = (id, name, { ready = false, bytes = 19e9, license = FREE, ...more } = {}) => ({
  id,
  name,
  roles: {},
  limits: sizes,
  direct: true,
  size: { width: 1024, height: 1024 },
  settings: [],
  seeded: true,
  does: 'Photos, illustrations, retouche d’une image.',
  ...(ready
    ? {}
    : {
        unavailable: `Fichier introuvable pour « Modèle » : ${id}.safetensors.`,
        missing: {
          workflowId: id,
          files: [{ role: 'model', file: id + '.safetensors', size: bytes, license }],
          bytes,
          left: bytes,
          needsToken: false,
          page: '',
        },
      }),
  ...more,
});
/** (0.6.480) Waits for what the page does by itself (a download followed once a second): thirty seconds at most, a machine may be under load. */
const untilSeen = async (done, ms = 30000) => {
  for (const end = Date.now() + ms; !done() && Date.now() < end; )
    await new Promise(resolve => setTimeout(resolve, 20));
  return done();
};
const labelOf = control => control?.find('studio-go-label')[0]?.textContent;

test('a model not on this computer: the Studio whole, « Télécharger · 17,7 Go » in the place of « Générer », then « Générer » again, the prompt kept (0.6.480)', async () => {
  const tools = { create_image: [absentModel('krea', 'Krea 2')] };
  let job = null;
  const page = await studioPage(tools, {
    'downloads/start': body => ({ state: 'running', workflowId: body.id, name: 'Krea 2', received: 0, total: 19e9 }),
    downloads: () => ({ job }),
  });
  try {
    const { body, asked, said } = page;
    const started = () => asked.filter(([route]) => route === 'downloads/start' || route === 'tools/action');
    // (Capture of 27/11: one grey sentence.) The Studio whole: its prompt, its screen, its settings and its Sortie.
    // (0.6.600) Its panel of creation (the settings in its window) and its screen.
    assert.equal(body.find('asset-empty').length, 0);
    assert.equal(body.find('studio-prompt-field').length, 1);
    assert.equal(body.find('studio-block').length, 2);
    // The model named in amber, what it is for, then « Pas sur cet ordinateur · 17,7 Go ».
    const [name] = body.find('studio-model-name');
    assert.deepEqual([name.textContent, name.className], ['Krea 2', 'studio-model-name is-absent']);
    const [note] = body.find('studio-absent-note');
    assert.deepEqual(
      [note.textContent, note.children.map(part => [part.className, part.textContent])],
      ['Photos, illustrations, retouche d’une image. ', [['studio-absent-size', 'Pas sur cet ordinateur · 17,7 Go']]],
    );
    // « Télécharger · 17,7 Go » in the glass of « Générer », its licence in its bubble; « × n » gone. (0.6.600)
    // Moodix AI at the top left of the page.
    const [get] = body.find('studio-get');
    assert.deepEqual(
      [labelOf(get), get.title, get.disabled, get.children[0].glyph],
      ['Télécharger · 17,7 Go', 'Licence : Apache-2.0. En téléchargeant, vous l’acceptez.', false, 'download'],
    );
    assert.deepEqual([body.find('studio-go').length, body.find('studio-tries').length], [1, 0]);
    // What it lacks, in amber above the buttons (0.6.474: in the line kept there).
    assert.deepEqual(
      body.find('studio-absent-line').map(line => line.textContent),
      ['Krea 2 n’est pas sur cet ordinateur.'],
    );
    // The prompt is written meanwhile; the keys of « Générer » never download: why, in the bubble.
    page.prompt().value = 'un phare dans la tempête';
    page.prompt().oninput();
    page.page['studio-view'].onkeydown({ key: 'Enter', ctrlKey: true, preventDefault() {} });
    await settle();
    assert.equal(said.at(-1), 'Krea 2 n’est pas sur cet ordinateur : téléchargez-le d’abord.');
    assert.deepEqual(started(), []);
    // Pressed: downloaded (a free licence: nothing to confirm), its bar in the glass, « Arrêter » at its right.
    await body.find('studio-get')[0].onclick();
    await settle();
    assert.deepEqual(started(), [['downloads/start', { id: 'krea' }]]);
    const [bar] = body.find('studio-get');
    assert.deepEqual(
      [bar.attributes.role, labelOf(bar), body.find('studio-stop').length],
      ['progressbar', '0 / 17,7 Go', 1],
    );
    assert.deepEqual(
      body.find('studio-absent-line').map(line => line.textContent),
      ['Krea 2 se télécharge : « Créer » revient à la fin.'],
    );
    // As it goes: its figures in the same button, the Studio not drawn again.
    job = { state: 'running', workflowId: 'krea', name: 'Krea 2', received: 3.4 * 1024 ** 3, total: 19e9 };
    assert.ok(await untilSeen(() => labelOf(bar) === '3,4 / 17,7 Go'), labelOf(bar));
    assert.equal(body.find('studio-get')[0], bar);
    // There: « Générer » again, lit, the prompt as it was written; nothing said in amber any more.
    tools.create_image = [absentModel('krea', 'Krea 2', { ready: true })];
    job = { state: 'done', workflowId: 'krea', name: 'Krea 2', received: 19e9, total: 19e9 };
    assert.ok(await untilSeen(() => body.find('studio-get').length === 0));
    const [go] = body.find('studio-go');
    assert.deepEqual([labelOf(go), go.disabled, page.prompt().value], ['Créer', false, 'un phare dans la tempête']);
    assert.deepEqual([body.find('studio-absent-line').length, body.find('studio-absent-note').length], [0, 0]);
    assert.ok(asked.some(([route]) => route === 'studio'));
  } finally {
    page.restore();
  }
});

test('the folder of the models not found: said in place of « pas sur cet ordinateur », « Télécharger » greyed with it, everything back with the folder', async () => {
  const phrase = 'Dossier des modèles introuvable : E:\\Modèles. Son disque est-il branché ?';
  const tools = { create_image: [absentModel('krea', 'Krea 2')] };
  let missing = '';
  const page = await studioPage(
    tools,
    { 'downloads/start': () => assert.fail('nothing is downloaded') },
    { extra: { missingFolder: () => missing } },
  );
  try {
    const { body, said } = page;
    const lines = () => body.find('studio-absent-line').map(line => line.textContent),
      note = () => body.find('studio-absent-size').map(line => line.textContent);
    assert.deepEqual(lines(), ['Krea 2 n’est pas sur cet ordinateur.']);
    // The disk unplugged: the tools the same, the words change all the same.
    missing = 'E:\\Modèles';
    await page.studio.modelsFolderChanged();
    assert.deepEqual([lines(), note()], [[phrase], [phrase]]);
    const [get] = body.find('studio-get');
    assert.deepEqual([labelOf(get), get.disabled, get.title], ['Télécharger · 17,7 Go', true, phrase]);
    // Its line has no bubble of its own: cut, it is whole in its bubble (wholeWhenCut).
    assert.equal(body.find('studio-absent-line')[0].title || '', '');
    await get.onclick();
    await settle();
    assert.equal(said.at(-1), phrase);
    // The keys of « Créer » say the same.
    page.page['studio-view'].onkeydown({ key: 'Enter', ctrlKey: true, preventDefault() {} });
    await settle();
    assert.equal(said.at(-1), phrase);
    // Back: « Créer » again, without a word of the folder.
    missing = '';
    tools.create_image = [absentModel('krea', 'Krea 2', { ready: true })];
    await page.studio.modelsFolderChanged();
    assert.deepEqual([body.find('studio-get').length, lines(), note()], [0, [], []]);
    assert.equal(labelOf(body.find('studio-go')[0]), 'Créer');
  } finally {
    page.restore();
  }
  // The engine alone lacks, its files all here: the folder changes nothing to say.
  const engine = absentModel('krea', 'Krea 2');
  Object.assign(engine.missing, { files: [], bytes: 0, left: 0, engine: { bytes: ENGINE } });
  const alone = await studioPage(
    { create_image: [engine] },
    {},
    { extra: { missingFolder: () => 'E:\\Modèles' } },
  );
  try {
    assert.deepEqual(
      alone.body.find('studio-absent-line').map(line => line.textContent),
      ['Les fichiers de Krea 2 sont là : il manque le moteur de génération.'],
    );
    assert.equal(alone.body.find('studio-get')[0].disabled, false);
  } finally {
    alone.restore();
  }
});

test('a model whose source asks for an account: « Télécharger » greyed, where its token goes said under it (0.6.480)', async () => {
  const ltx = absentModel('ltx', 'LTX 2.5', { bytes: 41e9, does: 'Vidéos et prolongations.' });
  Object.assign(ltx.missing, { needsToken: true, page: 'https://huggingface.co/Lightricks/LTX-2' });
  const page = await studioPage(
    { create_video: [ltx] },
    { 'downloads/start': () => assert.fail('nothing is downloaded') },
  );
  try {
    page.mode('video');
    // (0.6.479) Where the token is made, as the Bobine and the card of the chat say it.
    const whole =
      'LTX 2.5 demande un compte Hugging Face : acceptez sa licence sur https://huggingface.co/Lightricks/LTX-2 ' +
      'avec ce compte, créez un jeton de lecture sur huggingface.co/settings/tokens, ' +
      'puis enregistrez votre jeton dans Paramètres › Cloud › Hugging Face.';
    const [get] = page.body.find('studio-get');
    assert.deepEqual([labelOf(get), get.disabled, get.title], ['Télécharger · 38,2 Go', true, whole]);
    const [line] = page.body.find('studio-absent-line');
    assert.deepEqual(
      [line.textContent, line.title],
      ['LTX 2.5 demande un compte Hugging Face : Paramètres › Cloud › Hugging Face.', whole],
    );
    // Pressed all the same: why, in its bubble; nothing is downloaded.
    await get.onclick();
    await settle();
    assert.equal(page.said.at(-1), whole);
    assert.equal(page.asked.filter(([route]) => route.startsWith('downloads')).length, 0);
  } finally {
    page.restore();
  }
});

test('a licence with conditions is read on the screen before anything is downloaded, refused or accepted (0.6.480)', async () => {
  const license = {
    name: 'Krea 2 Community License',
    url: 'https://example.invalid/krea-2-licence',
    limits: 'Usage commercial réservé aux structures de moins d’un million de dollars de revenus.',
    restricted: true,
  };
  let job = null;
  const page = await studioPage(
    { create_image: [absentModel('krea', 'Krea 2', { license })] },
    {
      'downloads/start': body => ({ state: 'running', workflowId: body.id, received: 0, total: 19e9 }),
      downloads: () => ({ job }),
    },
  );
  try {
    const { body, asked } = page;
    const starts = () => asked.filter(([route]) => route === 'downloads/start');
    assert.equal(
      body.find('studio-get')[0].title,
      'Licence : Krea 2 Community License (à conditions). En téléchargeant, vous l’acceptez.',
    );
    await body.find('studio-get')[0].onclick();
    await settle();
    // Nothing downloaded: its licence on the screen, « J’ai lu, télécharger » in the place of « Télécharger ».
    assert.deepEqual(starts(), []);
    const [pane] = body.find('studio-license-pane');
    assert.deepEqual(
      [pane.find('license-name')[0].textContent, pane.find('license-limits')[0].textContent],
      [license.name, license.limits],
    );
    assert.equal(labelOf(body.find('studio-get')[0]), 'J’ai lu, télécharger · 17,7 Go');
    // The line above the buttons stays: nothing moves under the pointer.
    assert.deepEqual(
      body.find('studio-absent-line').map(line => line.textContent),
      ['Krea 2 n’est pas sur cet ordinateur.'],
    );
    // Refused: as it was, nothing downloaded.
    pane.find('studio-decline')[0].onclick();
    assert.deepEqual(
      [body.find('studio-license-pane').length, labelOf(body.find('studio-get')[0])],
      [0, 'Télécharger · 17,7 Go'],
    );
    assert.deepEqual(starts(), []);
    // Read and accepted: downloaded, the licence said accepted to the server.
    await body.find('studio-get')[0].onclick();
    await settle();
    await body.find('studio-get')[0].onclick();
    await settle();
    assert.deepEqual(starts(), [['downloads/start', { id: 'krea', accepted: true }]]);
    assert.equal(body.find('studio-license-pane').length, 0);
    // Stopped (« Arrêter »): « Télécharger » again, what is left of it read again with the tools.
    body.find('studio-stop')[0].onclick();
    job = { state: 'cancelled', workflowId: 'krea' };
    assert.ok(await untilSeen(() => body.find('studio-stop').length === 0));
    assert.ok(asked.some(([route]) => route === 'downloads/cancel'));
    assert.equal(labelOf(body.find('studio-get')[0]), 'Télécharger · 17,7 Go');
  } finally {
    page.restore();
  }
});

test('a ready model stays the one in hand; one not on this computer is chosen by hand, and waits for another download (0.6.480)', async () => {
  let job = null;
  const page = await studioPage(
    { create_image: [absentModel('moss', 'MOSS Image', { ready: true }), absentModel('krea', 'Krea 2')] },
    { downloads: () => ({ job }) },
  );
  try {
    const { body } = page;
    // The ready one in hand, « Générer »; the other in the list, never greyed there, its name alone on the face.
    assert.equal(body.find('studio-get').length, 0);
    const pick = body.find('studio-model-pick')[0];
    assert.equal(pick.className, 'studio-model-pick');
    assert.deepEqual(
      pick.children.map(option => [option.textContent, option.disabled, option.title, option.dataset.face]),
      [
        ['MOSS Image', undefined, undefined, undefined],
        ['Krea 2 · pas sur cet ordinateur', undefined, '17,7 Go à télécharger', 'Krea 2'],
      ],
    );
    // Chosen: in hand, in amber, « Télécharger » in the place of « Générer », and it stays so drawn again.
    pick.value = 'krea';
    pick.onchange();
    page.studio.render();
    assert.deepEqual(
      [body.find('studio-model-pick')[0].value, body.find('studio-model-pick')[0].className],
      ['krea', 'studio-model-pick is-absent'],
    );
    assert.equal(labelOf(body.find('studio-get')[0]), 'Télécharger · 17,7 Go');
    // Another model downloads (from Paramètres › Création): « Télécharger » greyed, and why, until its end.
    job = { state: 'running', workflowId: 'other', name: 'MiniMax H3 Omni', received: 1, total: 2 };
    page.studio.invalidate({ tools: true });
    await page.studio.prefetch();
    page.studio.render();
    assert.ok(await untilSeen(() => body.find('studio-get')[0]?.disabled === true));
    const waiting = 'MiniMax H3 Omni se télécharge : attendez sa fin.';
    assert.equal(body.find('studio-get')[0].title, waiting);
    assert.deepEqual(body.find('studio-absent-line').map(line => line.textContent), [waiting]);
    job = { state: 'done', workflowId: 'other', name: 'MiniMax H3 Omni' };
    assert.ok(await untilSeen(() => body.find('studio-get')[0]?.disabled === false));
    assert.deepEqual(
      body.find('studio-absent-line').map(line => line.textContent),
      ['Krea 2 n’est pas sur cet ordinateur.'],
    );
  } finally {
    page.restore();
  }
});

test('while the generation engine starts, the Studio says so in the place of « Générer », never « Aucun modèle prêt », and is whole once ready (0.6.480)', async () => {
  let engine = { state: 'starting' };
  const tools = {};
  const page = await studioPage(tools, {}, { engine: () => engine });
  try {
    const { body } = page;
    const words = () => body.find('studio-engine-go').map(labelOf);
    // (27/11: « Aucun modèle prêt : vérifiez Paramètres › Création » for ten seconds, on a computer that has them all.)
    assert.deepEqual(words(), ['Le moteur démarre…']);
    assert.equal(body.find('asset-empty').length, 0);
    assert.deepEqual(
      body.find('sr-only').map(said => [said.textContent, said.attributes.role]),
      [['Le moteur de génération démarre…', 'status']],
    );
    // Its blocks as they will be (0.6.600: the panel and the screen);
    // nothing to press.
    assert.deepEqual([body.find('studio-block').length, body.find('studio-go').length], [2, 0]);
    // (22/12) Dessinés comme le Studio prêt (studio/colonne.css, studio/scene.css), pas en boutons nus du navigateur.
    assert.deepEqual([body.find('colonne').length, body.find('scene').length], [1, 1]);
    // In each mode.
    page.mode('audio');
    assert.deepEqual(words(), ['Le moteur démarre…']);
    page.mode('image');
    // Installed the first time: said so.
    engine = { state: 'installing' };
    page.studio.invalidate({ tools: true });
    await page.studio.prefetch();
    assert.deepEqual(words(), ['Installation du moteur…']);
    // Its keys make nothing meanwhile (they asked generate(), whose « Aucun modèle prêt » stayed under the Studio).
    page.page['studio-view'].onkeydown({ key: 'Enter', ctrlKey: true, preventDefault() {} });
    await settle();
    assert.equal(page.asked.filter(([route]) => route === 'generate' || route === 'tools/action').length, 0);
    // Ready: the Studio whole, « Générer », and nothing failed meanwhile.
    engine = null;
    tools.create_image = [absentModel('krea', 'Krea 2', { ready: true })];
    page.studio.invalidate({ tools: true });
    await page.studio.prefetch();
    assert.deepEqual(
      [words(), labelOf(body.find('studio-go')[0]), body.find('studio-error').length],
      [[], 'Créer', 0],
    );
  } finally {
    page.restore();
  }
});

test('la page rouverte, le modèle en ligne par défaut pas encore lu : ni « Télécharger », ni « Créer » d’un autre à sa place', async () => {
  const ATTENDRE = 'Votre modèle en ligne arrive : un instant.',
    enLigne = absentModel('cloud:seedream', 'Seedream', {
      ready: true,
      cloud: { account: 'runware', accountName: 'Runware', formats: ['16:9'], prices: { unit: 'image', by: { '|16:9': 0.04 } } },
    });
  for (const pret of [false, true]) {
    const local = absentModel('krea', 'Krea 2', { ready: pret }),
      suite = { cloudLater: true, cloudAwaited: { create_image: 'cloud:seedream' } },
      tools = { create_image: [local] },
      page = await studioPage(tools, { 'tools/action': () => ({ requestId: 'q', plan: { parameters: {} } }) }, { suite });
    const bouton = () => page.body.find('studio-go')[0],
      presser = async () => {
        bouton().onclick?.({ detail: 1 });
        await settle();
        return page.asked.filter(([route]) => /^(tools\/action|workflow-models)/.test(route)).length;
      };
    try {
      page.mode('image');
      page.prompt().value = 'Un phare dans la nuit.';
      page.prompt().oninput();
      page.studio.render();
      assert.deepEqual([labelOf(bouton()), bouton().title, await presser()], ['Créer', ATTENDRE, 0], pret ? 'prêt' : 'à télécharger');
      // Il arrive : le sien.
      tools.create_image = [enLigne, local];
      Object.assign(suite, { cloudLater: undefined, cloudAwaited: undefined });
      page.studio.invalidate({ tools: true });
      await page.studio.prefetch();
      assert.notEqual(bouton().title, ATTENDRE);
      assert.equal(await presser(), 1);
      const [, demande] = page.asked.find(([route]) => route === 'tools/action');
      assert.equal(JSON.stringify(demande).includes('cloud:seedream'), true);
    } finally {
      page.restore();
    }
  }
});

test('a paid creation this page does not follow (reloaded meanwhile): « Créer » with a CLOUD model waits, and says why', async () => {
  const WHY = 'Une création payante est en cours : attendez sa fin.',
    cloud = absentModel('cloud:seedance-2-0-mini', 'Seedance 2.0 Mini', {
      ready: true,
      cloud: { account: 'runware', accountName: 'Runware', formats: ['16:9'], prices: { unit: 'image', by: { '|16:9': 0.04 } } },
    });
  let paying = WHY;
  const page = await studioPage(
    { create_image: [cloud] },
    { 'tools/action': () => ({ requestId: 'q', plan: { parameters: {} } }) },
    { extra: { paying: () => paying } },
  );
  const press = async () => {
    page.studio.render();
    const [go] = page.body.find('studio-go');
    go.onclick?.({ detail: 1 });
    await settle();
    return [page.asked.filter(([route]) => route === 'tools/action').length, go.title === WHY];
  };
  try {
    page.mode('image');
    page.prompt().value = 'A red cat asleep on a window sill.';
    page.prompt().oninput();
    assert.deepEqual(await press(), [0, true]);
    paying = '';
    assert.equal((await press())[0], 1);
  } finally {
    page.restore();
  }
});

test('(0.6.767) while the engine starts, « Créer » with a CLOUD model waits for nothing; a local one waits', async () => {
  // (RAPPORT-STUDIO of 05/12: « Créer » waited for the engine of this computer, which a CLOUD creation never uses.)
  const engine = { state: 'starting' },
    cloud = absentModel('cloud:seedance-2-0-mini', 'Seedance 2.0 Mini', {
      ready: true,
      cloud: {
        account: 'openrouter',
        accountName: 'OpenRouter',
        formats: ['16:9'],
        prices: { unit: 'image', by: { '|16:9': 0.04 } },
      },
    }),
    local = absentModel('ltx', 'LTX 2.5', { ready: true });
  for (const [models, held] of [
    [[cloud, local], false],
    [[local, cloud], true],
  ]) {
    const routes = { 'tools/action': () => ({ requestId: 'q', plan: { parameters: {} } }) };
    const page = await studioPage({ create_image: models }, routes, { engine: () => engine });
    try {
      page.mode('image');
      page.prompt().value = 'A red cat asleep on a window sill.';
      page.prompt().oninput();
      page.studio.render();
      // (0.6.866) Every format listed under the screen, those it does not make greyed with why, never hidden.
      if (models[0] === cloud) {
        assert.deepEqual(formatsOffered(page.body), ['16:9']);
        assert.equal(formatsGreyed(page.body).length, 7);
        assert.deepEqual(formatsGreyed(page.body)[0], ['9:16', 'Seedance 2.0 Mini ne fait pas le format 9:16.']);
      }
      const [go] = page.body.find('studio-go');
      go.onclick?.({ detail: 1 });
      await settle();
      const asked = page.asked.filter(([route]) => route === 'tools/action').length;
      assert.equal(asked === 0, held, `${models[0].name}: ${go.title}`);
      assert.equal(/Le moteur de génération démarre/.test(go.title ?? ''), held, `${models[0].name}: ${go.title}`);
    } finally {
      page.restore();
    }
  }
});

test('(0.6.767) a CLOUD take opened again puts its model in hand', async () => {
  // (RAPPORT-STUDIO of 05/12: its `workflowId` is « cloud-seedance-… », the Studio's « cloud:seedance-… »: the first
  // model of the list was put in hand.)
  const cloud = absentModel('cloud:seedream-5-5', 'Seedream 5.5', {
      ready: true,
      cloud: { account: 'openrouter', formats: [], prices: { unit: 'image', by: { '|': 0.03 } } },
    }),
    local = absentModel('krea', 'Krea 2', { ready: true });
  const made = {
    id: 'r1',
    prompt: 'A red cat.',
    workflowId: 'cloud-seedream-5-5',
    workflowName: 'Seedream 5.5',
    parameters: { cloud: { where: 'CLOUD', model: 'Seedream 5.5', modelId: 'cloud:seedream-5-5' } },
    outputs: [{ originalUrl: '/r1.png', thumbUrl: '' }],
  };
  const page = await studioPage({ create_image: [local, cloud] }, {}, { runs: [made] });
  try {
    page.studio.show(made);
    assert.equal(page.body.find('studio-model-pick')[0].value, 'cloud:seedream-5-5');
    // A take of this computer: its model, as before.
    page.studio.show({ ...made, id: 'r2', workflowId: 'krea', workflowName: 'Krea 2', parameters: {} });
    assert.equal(page.body.find('studio-model-pick')[0].value, 'krea');
  } finally {
    page.restore();
  }
});

// (Une lecture à cheval sur le démarrage : aucun modèle encore, et plus rien qui dise que le moteur démarre.)
for (const said of [{ state: 'starting' }, null])
test('the Studio is drawn whole once its engine is ready, even when a reading under way said ' + (said ? 'it still started (0.6.480)' : 'no model and nothing of it'), async () => {
  let engine = { state: 'starting' },
    gate = null;
  const tools = {};
  const page = await studioPage(tools, {}, { engine: () => engine, studioLate: () => gate });
  try {
    assert.equal(page.body.find('studio-engine-go').length, 1);
    // A reading begins while the engine starts (the Studio opened again, a minute gone by), and answers late.
    let answer;
    gate = new Promise(resolve => (answer = resolve));
    engine = said;
    page.studio.invalidate({ tools: true });
    const first = page.studio.prefetch();
    // The engine is ready meanwhile: app.js asks for the tools again (refreshStatus), and shares that reading.
    engine = null;
    gate = null;
    tools.create_image = [absentModel('krea', 'Krea 2', { ready: true })];
    page.studio.invalidate({ tools: true });
    const second = page.studio.prefetch();
    answer();
    await Promise.all([first, second]);
    assert.equal(page.body.find('studio-engine-go').length, 0);
    assert.equal(labelOf(page.body.find('studio-go')[0]), 'Créer');
  } finally {
    page.restore();
  }
});

test('the engine stopped or failed, no model ready: that is said, not « vérifiez Paramètres › Création » (0.6.480)', async () => {
  let engine = { state: 'unavailable', error: 'Python est introuvable.' };
  const tools = {};
  const page = await studioPage(tools, {}, { engine: () => engine });
  try {
    const said = () => page.body.find('asset-empty').map(line => line.textContent);
    assert.deepEqual(said(), ['Moteur de génération indisponible : Python est introuvable.']);
    engine = { state: 'stopped' };
    page.studio.invalidate({ tools: true });
    await page.studio.prefetch();
    assert.deepEqual(said(), [
      'Moteur de génération arrêté : « Vérifier l’environnement », dans Paramètres › Application, le prépare.',
    ]);
    // (22/12) Au milieu de l'écran, dans le Studio comme il sera : seule, la phrase laissait des boutons nus autour.
    assert.deepEqual([page.body.find('colonne').length, page.body.find('scene').length], [1, 1]);
    assert.equal(page.body.find('studio-stage')[0].children[0].className, 'asset-empty');
    // A model not on this computer all the same (a new installation): the Studio whole, its download offered.
    tools.create_image = [absentModel('krea', 'Krea 2')];
    page.studio.invalidate({ tools: true });
    await page.studio.prefetch();
    assert.deepEqual([said(), labelOf(page.body.find('studio-get')[0])], [[], 'Télécharger · 17,7 Go']);
  } finally {
    page.restore();
  }
});

test('(0.6.474) a model not on this computer: what it lacks in the line kept above the buttons, one sentence at a time, and the engine that starts keeps that line', async () => {
  // (0.6.480 said it after the bar: « Télécharger » stood 39.5 px higher than « Générer ». Without that line, the screen
  // of « Le moteur démarre… » was 23 px taller than the Studio once ready.)
  const order = body => body.find('is-preview')[0].children[0].children.map(child => child.className.split(' ')[0]),
    said = body => body.find('studio-under')[0].children.map(line => [line.className, line.textContent]);
  let job = null;
  const page = await studioPage(
    { create_image: [absentModel('krea', 'Krea 2')] },
    {
      'downloads/start': body => ({ state: 'running', workflowId: body.id, name: 'Krea 2', received: 0, total: 19e9 }),
      downloads: () => ({ job }),
    },
  );
  try {
    const { body } = page;
    // (0.6.600) Above the bar under the screen.
    assert.deepEqual(order(body).slice(-3), ['studio-under', 'player-line', 'studio-screen-bar']);
    assert.deepEqual(said(body), [['studio-absent-line', 'Krea 2 n’est pas sur cet ordinateur.']]);
    // A failure (Ctrl+E, nothing written): said in its place, one sentence in a line one line high.
    page.page['studio-view'].onkeydown({ key: 'e', ctrlKey: true, preventDefault() {} });
    await settle();
    assert.deepEqual(said(body), [['studio-error', 'Écrivez d’abord quelques mots.']]);
    // « Télécharger » pressed: the download is what the line says now.
    await body.find('studio-get')[0].onclick();
    await settle();
    assert.deepEqual(said(body), [['studio-absent-line', 'Krea 2 se télécharge : « Créer » revient à la fin.']]);
    // It fails: why, in the same line, nothing after the buttons.
    job = { state: 'error', workflowId: 'krea', error: 'Réseau injoignable.' };
    assert.ok(await untilSeen(() => said(body)[0]?.[0] === 'studio-error'));
    assert.deepEqual(said(body), [['studio-error', 'Téléchargement impossible : Réseau injoignable.']]);
    assert.deepEqual(order(body).slice(-3), ['studio-under', 'player-line', 'studio-screen-bar']);
  } finally {
    page.restore();
  }
  // An account asked: the line keeps its own bubble, the whole sentence, the pointer on it or not.
  const ltx = absentModel('ltx', 'LTX 2.5', { bytes: 41e9 });
  Object.assign(ltx.missing, { needsToken: true, page: 'https://huggingface.co/Lightricks/LTX-2' });
  const account = await studioPage(
    { create_video: [ltx] },
    { 'downloads/start': () => assert.fail('nothing is downloaded') },
  );
  try {
    account.mode('video');
    const [line] = account.body.find('studio-under')[0].children,
      whole = line.title;
    assert.equal(line.className, 'studio-absent-line');
    assert.match(whole, /^LTX 2\.5 demande un compte Hugging Face : acceptez sa licence/);
    // (help-tips.mjs makes a title a bubble of ours.) Not cut: the bubble stays all the same.
    line.dataset.tip = whole;
    Object.assign(line, { scrollWidth: 400, clientWidth: 400 });
    line.listeners?.pointerover?.();
    assert.equal(line.dataset.tip, whole);
  } finally {
    account.restore();
  }
  // The engine that starts: the line there, empty, between the screen and its bar. (0.6.600) The page as it will be
  // once ready, its two blocks (shell), « Créer » waiting at the foot of the prompt, Moodix AI at the top left.
  const starting = await studioPage({}, {}, { engine: () => ({ state: 'starting' }) });
  try {
    assert.equal(starting.body.find('studio-engine-go').length, 1);
    assert.deepEqual(order(starting.body).slice(-2), ['studio-under', 'studio-screen-bar']);
    assert.deepEqual(said(starting.body), []);
    assert.deepEqual(
      [
        starting.body.find('studio-block').length,
        starting.body.find('studio-prompt-foot')[0].find('studio-engine-go').length,
      ],
      [2, 1],
    );
  } finally {
    starting.restore();
  }
});

test('(0.6.479) new installation: the engine counted, alone when the files are here, « Préparation… »', async () => {
  // (27/11, the computer of a friend: Qwen-Image-Edit downloaded, « Générer » answered « Moteur de génération
  // arrêté ». Never the screen of the engine that starts beside its download.)
  const engineOffer = { bytes: ENGINE },
    krea = absentModel('krea', 'Krea 2'),
    qwen = absentModel('qwen', 'Qwen-Image-Edit'),
    tools = { create_image: [krea, qwen] };
  krea.missing.engine = engineOffer;
  Object.assign(qwen.missing, { files: [], bytes: 0, left: 0, engine: engineOffer });
  let engine = null,
    job = null;
  const page = await studioPage(
    tools,
    {
      'downloads/start': body =>
        (job = {
          state: 'running',
          workflowId: body.id,
          name: 'Qwen-Image-Edit',
          received: 0,
          total: ENGINE,
          engine: 'preparing',
          current: 'Préparation du moteur',
        }),
      downloads: () => ({ job }),
    },
    { engine: () => engine },
  );
  try {
    const { body } = page,
      line = () => body.find('studio-absent-line').map(said => said.textContent),
      alone =
        'Les fichiers sont là : il manque le moteur de génération de Moodix, environ 2,1 Go, ' +
        'installé une seule fois pour tous les modèles.';
    // Its files and the engine its click prepares: counted in its button, said in its bubble.
    const [get] = body.find('studio-get');
    assert.deepEqual(
      [labelOf(get), get.title],
      [
        'Télécharger · 19,8 Go',
        'Licence : Apache-2.0. En téléchargeant, vous l’acceptez. Le moteur de génération de Moodix se télécharge ' +
          'avec : environ 2,1 Go, une seule fois pour tous les modèles.',
      ],
    );
    assert.equal(body.find('studio-absent-size')[0].textContent, 'Pas sur cet ordinateur · 19,8 Go');
    const pick = body.find('studio-model-pick')[0];
    assert.deepEqual(
      pick.children.map(option => [option.textContent, option.title]),
      [
        ['Krea 2 · pas sur cet ordinateur', '19,8 Go à télécharger'],
        ['Qwen-Image-Edit · il manque le moteur', '2,1 Go à télécharger'],
      ],
    );
    // Its files all here: the engine alone, never « pas sur cet ordinateur ».
    pick.value = 'qwen';
    pick.onchange();
    page.studio.render();
    const [only] = body.find('studio-get');
    assert.deepEqual([labelOf(only), only.title], ['Télécharger · 2,1 Go', alone]);
    assert.equal(body.find('studio-absent-size')[0].textContent, 'Il manque le moteur de génération · 2,1 Go');
    assert.deepEqual(line(), ['Les fichiers de Qwen-Image-Edit sont là : il manque le moteur de génération.']);
    assert.equal(body.find('studio-absent-line')[0].title, alone);
    page.page['studio-view'].onkeydown({ key: 'Enter', ctrlKey: true, preventDefault() {} });
    await settle();
    assert.equal(page.said.at(-1), alone);
    // Pressed: the engine is prepared at once, uv untelling its bytes: « Préparation… », as a take of unknown advance.
    await body.find('studio-get')[0].onclick();
    await settle();
    // The engine installs meanwhile: the tools read again say so, and the Studio stays as it is.
    engine = { state: 'installing' };
    page.studio.invalidate({ tools: true });
    await page.studio.prefetch();
    page.studio.render();
    assert.equal(body.find('studio-engine-go').length, 0);
    const [bar] = body.find('studio-get');
    assert.deepEqual(
      [labelOf(bar), bar.attributes['aria-label'], bar.attributes['aria-valuenow'], body.find('studio-stop').length],
      ['Préparation…', 'Préparation du moteur de génération', undefined, 1],
    );
    const installs = 'Le moteur de génération s’installe, une seule fois : « Créer » revient à la fin.';
    assert.deepEqual([line(), bar.title], [[installs], installs]);
    // Its keys say what it does, not that the engine starts.
    page.page['studio-view'].onkeydown({ key: 'Enter', ctrlKey: true, preventDefault() {} });
    await settle();
    assert.equal(page.said.at(-1), installs);
    // It starts: said in the same button, the Studio not drawn again.
    job = { ...job, current: 'Démarrage du moteur' };
    assert.ok(await untilSeen(() => labelOf(bar) === 'Démarrage…'), labelOf(bar));
    assert.deepEqual(line(), ['Le moteur de génération démarre : « Créer » revient à la fin.']);
    assert.equal(bar.attributes['aria-label'], 'Démarrage du moteur de génération');
    // Ready: « Générer ».
    engine = null;
    tools.create_image = [absentModel('krea', 'Krea 2'), absentModel('qwen', 'Qwen-Image-Edit', { ready: true })];
    job = { state: 'done', workflowId: 'qwen', name: 'Qwen-Image-Edit', engine: 'ready' };
    assert.ok(await untilSeen(() => body.find('studio-get').length === 0));
    assert.deepEqual([labelOf(body.find('studio-go')[0]), body.find('studio-engine-go').length], ['Créer', 0]);
  } finally {
    page.restore();
  }
});

test('(0.6.479) an engine prepared by a download begun elsewhere: in « Télécharger », no second screen', async () => {
  const qwen = absentModel('qwen', 'Qwen-Image-Edit'),
    job = {
      state: 'running',
      workflowId: 'qwen',
      name: 'Qwen-Image-Edit',
      received: 0,
      total: ENGINE,
      engine: 'preparing',
      current: 'Préparation du moteur',
    };
  Object.assign(qwen.missing, { files: [], bytes: 0, left: 0, engine: { bytes: ENGINE } });
  const page = await studioPage(
    { create_image: [qwen] },
    { downloads: () => ({ job }) },
    { engine: () => ({ state: 'installing' }) },
  );
  try {
    // (Begun in Paramètres › Création: « Installation du moteur… », nothing to press, until it is found.)
    assert.ok(await untilSeen(() => page.body.find('studio-get').length === 1));
    assert.deepEqual(
      [page.body.find('studio-engine-go').length, labelOf(page.body.find('studio-get')[0])],
      [0, 'Préparation…'],
    );
    // A page of the Studio without a model: the screen of the engine, as before.
    page.mode('audio');
    assert.equal(page.body.find('studio-engine-go').length, 1);
  } finally {
    page.restore();
  }
});

test('(0.6.506) Agrandir of a model whose files are here: « Télécharger · 2,1 Go » for its engine', async () => {
  // 27/11: « Agrandir » greyed, « Aucun modèle ne sait agrandir une image. », while SeedVR2 waited for the engine of a
  // new installation alone. Lit now (tools/actions, `engine`): its page says what it lacks and brings it, as the Studio
  // does for a model to make an image with.
  const image = {
      id: 'w',
      name: 'Image',
      roles: {},
      limits: sizes,
      direct: true,
      size: { width: 1024, height: 1024 },
      settings: [],
      seeded: true,
    },
    waiting = (id, name, finish) => ({
      id,
      name,
      media: 'image',
      verb: 'upscale',
      roles: { source: { count: 1, media: ['image'], required: true } },
      settings: [],
      finish,
      unavailable: 'Le moteur de génération n’est pas encore installé.',
      missing: { workflowId: id, files: [], bytes: 0, left: 0, needsToken: false, page: '', engine: { bytes: ENGINE } },
    }),
    seedvr = waiting('sv', 'Upscale SeedVR2', { key: 'scale', choices: [2, 4], standard: 2 }),
    esrgan = waiting('es', 'Upscale rapide (Real-ESRGAN ×4)', { factor: 4 });
  let job = { state: 'idle' };
  const page = await studioPage(
    { create_image: [image], upscale: [seedvr, esrgan] },
    {
      'tools/actions': () => ({ upscale: [], engine: { upscale: { image: 'Upscale SeedVR2' } } }),
      'downloads/start': body =>
        (job = { state: 'running', workflowId: body.id, name: 'Upscale SeedVR2', received: 0, total: ENGINE }),
      downloads: () => ({ job }),
    },
    { runs: [{ id: 'a', conversationId: 'c1', prompt: 'un phare', outputs: [{ originalUrl: '/a.png', take: 1 }] }] },
  );
  const { body, asked, restore } = page;
  const rail = name => body.find('studio-bar-acts')[0]?.find('output-action-' + name)[0],
    lines = () => body.find('studio-absent-line').map(line => line.textContent),
    alone =
      'Les fichiers sont là : il manque le moteur de génération de Moodix, environ 2,1 Go, ' +
      'installé une seule fois pour tous les modèles.';
  try {
    await settle();
    assert.equal(rail('upscale').disabled, false);
    rail('upscale').onclick();
    assert.equal(body.find('studio-finish').length, 1);
    // SeedVR2 in hand, its factor as when it is there; « Télécharger · 2,1 Go » in the place of « ▶ Agrandir ».
    const [get] = body.find('studio-get');
    assert.deepEqual([labelOf(get), get.title], ['Télécharger · 2,1 Go', alone]);
    assert.deepEqual(lines(), ['Les fichiers de Upscale SeedVR2 sont là : il manque le moteur de génération.']);
    assert.equal(body.find('studio-absent-size')[0].textContent, 'Il manque le moteur de génération · 2,1 Go');
    assert.deepEqual(
      body.find('studio-finish-chip').map(chip => [chip.children[0].textContent, chip.attributes['aria-checked']]),
      [
        ['× 2', 'true'],
        ['× 4', 'false'],
      ],
    );
    // The other, chosen in its list: in hand, waiting for the same engine.
    const pick = body.find('studio-model-pick')[0];
    assert.deepEqual(
      pick.children.map(option => option.textContent),
      ['Upscale SeedVR2 · il manque le moteur', 'Upscale rapide (Real-ESRGAN ×4) · il manque le moteur'],
    );
    pick.value = 'es';
    pick.onchange();
    assert.deepEqual(
      [body.find('studio-finish-factor')[0]?.textContent, lines()],
      ['× 4', ['Les fichiers de Upscale rapide (Real-ESRGAN ×4) sont là : il manque le moteur de génération.']],
    );
    body.find('studio-model-pick')[0].value = 'sv';
    body.find('studio-model-pick')[0].onchange();
    // Pressed: the engine downloaded for it; what comes back at its end is « Agrandir », the button of this page.
    await body.find('studio-get')[0].onclick();
    await settle();
    assert.deepEqual(
      asked.filter(([route]) => route === 'downloads/start').map(([, sent]) => sent),
      [{ id: 'sv' }],
    );
    assert.deepEqual(lines(), ['Upscale SeedVR2 se télécharge : « Upscale » revient à la fin.']);
    job = { ...job, engine: 'preparing', current: 'Préparation du moteur' };
    const installs = 'Le moteur de génération s’installe, une seule fois : « Upscale » revient à la fin.';
    assert.ok(await untilSeen(() => lines()[0] === installs), lines()[0]);
  } finally {
    restore();
  }
});

test('(0.6.479) why a download failed stays with its model, never said on another page of the Studio', async () => {
  const page = await studioPage(
    { create_image: [absentModel('krea', 'Krea 2')], create_video: [absentModel('ltx', 'LTX 2.5', { bytes: 41e9 })] },
    {
      'downloads/start': () => {
        throw new Error('Pas assez de place.');
      },
    },
  );
  try {
    const said = () => page.body.find('studio-under')[0].children.map(line => [line.className, line.textContent]);
    await page.body.find('studio-get')[0].onclick();
    await settle();
    assert.deepEqual(said(), [['studio-error', 'Téléchargement impossible : Pas assez de place.']]);
    page.mode('video');
    assert.deepEqual(said(), [['studio-absent-line', 'LTX 2.5 n’est pas sur cet ordinateur.']]);
    page.mode('image');
    assert.deepEqual(said(), [['studio-absent-line', 'Krea 2 n’est pas sur cet ordinateur.']]);
  } finally {
    page.restore();
  }
});

test('a proposal of Moodix AI is never set with a model said not on this computer: the tools are read again (0.6.480)', async () => {
  // The tools were read before the download of Clip ended: not on this computer, they said. Moodix AI proposes it.
  const { clip, request } = proposalOf(),
    other = absentModel('h3', 'MiniMax H3 Omni'),
    absent = { ...clip, unavailable: 'Fichier introuvable pour « Modèle » : v.safetensors.' },
    tools = { create_video: [other, { ...absent, missing: absentModel('v', 'Clip').missing }] };
  // (A copy at each reading, as a server gives.)
  const page = await studioPage(tools, {}, { studioLate: () => {} });
  try {
    const { body, asked } = page,
      read = () => asked.filter(([route]) => route === 'studio').length,
      before = read();
    tools.create_video = [clip, other];
    // (24/12) Refused, the Studio is back in the mode it had: Vidéo.
    page.mode('video');
    const answer = page.studio.propose(request, new AbortController().signal);
    await settle();
    assert.deepEqual([read() - before, page.studio.proposing(), body.find('studio-get').length], [1, true, 0]);
    // Refused: « Générer » in its place, with a model that is here. « Télécharger » for MiniMax H3 Omni came back there.
    page.studio.decline();
    assert.equal(await answer, 'deny');
    assert.deepEqual([labelOf(body.find('studio-go')[0]), body.find('studio-get').length], ['Créer', 0]);
  } finally {
    page.restore();
  }
});

/**
 * (0.6.188) The page as it is laid out, for what follows the prompt without drawing the Studio again
 * (goable): « Générer » there is the one drawn last.
 */
const laidOutGo = selector =>
  selector === '#studio-view .studio-go' ? (globalThis.document.getElementById('studio-body')?.find('studio-go')[0] ?? null) : null;
/**
 * (0.6.600) The bubble of « Créer » (« Générer » before) with nothing missing: its word and its keys. As a key is typed
 * (goable), the page still says « Générer » there: only its keys are read then (GO_TYPED), its word in the test set
 * aside below.
 */
const GO_READY = /^Créer \((Ctrl|⌘)\+Entrée\)$/,
  GO_TYPED = / \((Ctrl|⌘)\+Entrée\)$/;
// (0.6.600) The bubble of « Créer » says « Créer » with its keys as the prompt is typed (goable), as form() draws it.
test('(0.6.600) as the prompt is typed, the bubble of « Créer » says « Créer » with its keys', async () => {
  const image = { id: 'i', name: 'Image', roles: {}, limits: sizes, size: { width: 1024, height: 1024 }, settings: [], seeded: true };
  const page = await studioPage({ create_image: [image] }, {}, { querySelector: laidOutGo });
  try {
    page.prompt().value = 'un phare';
    page.prompt().oninput();
    assert.match(page.body.find('studio-go')[0].title, GO_READY);
  } finally {
    page.restore();
  }
});
/** (0.6.188) Wan 2.2 as lib/tool-catalog.mjs tells it to the Studio: its start image is required (runner/families/wan22.json). */
const wanStudio = () => ({
  id: 'wan',
  name: 'Wan 2.2',
  verb: 'create_video',
  limits: sizes,
  size: { width: 768, height: 448 },
  settings: [],
  seeded: true,
  roles: {
    start_image: { count: 1, media: ['image'], many: false, required: true },
    end_image: { count: 0, media: [], many: false },
    reference: { count: 0, media: [], many: true },
  },
  inputs: { start_image: 'start_image' },
});

test('« Générer » is greyed while an input its model cannot do without is missing: its tooltip says which, it comes back once given (0.6.188)', async () => {
  // (0.6.188, capture 96) It stayed lit, and said what was missing only once pressed (request). What cannot be done
  // is greyed with its reason written: the sentence request() says. SCAIL-2 needs the video and the character; the
  // image to modify of Krea 2 is optional. Each as lib/tool-catalog.mjs tells it to the Studio.
  const scail = {
      id: 's',
      name: 'SCAIL-2',
      verb: 'replace_character',
      follows: true,
      seeded: true,
      roles: {
        source: { count: 1, media: ['video'], many: false, required: true },
        reference: { count: 1, media: ['image'], many: false, required: true },
      },
      inputs: { driving_video: 'source', reference_image: 'reference' },
      settings: [
        { key: 'subject', type: 'string', maxLength: 200, default: 'person' },
        { key: 'reference_subject', type: 'string', maxLength: 200, default: 'person' },
      ],
    },
    krea = {
      id: 'k',
      name: 'Krea 2',
      verb: 'create_image',
      direct: true,
      limits: sizes,
      size: { width: 1024, height: 1024 },
      settings: [],
      seeded: true,
      roles: { source: { count: 1, media: ['image'], many: false }, reference: { count: 0, media: [], many: true } },
      inputs: { img2img: 'source' },
    };
  const page = await studioPage(
    { create_image: [krea], create_video: [wanStudio()], replace_character: [scail] },
    { 'tools/action': () => ({ requestId: 'q', plan: { parameters: {} } }) },
    { querySelector: laidOutGo },
  );
  const { body, asked, said, restore } = page;
  const go = () => body.find('studio-go')[0],
    shown = () => [go().disabled, go().title],
    ready = GO_READY,
    type = text => {
      page.prompt().value = text;
      page.prompt().oninput();
    },
    drop = async (index, file) => {
      body.find('studio-slot')[index].ondrop({ preventDefault() {}, stopPropagation() {}, dataTransfer: { files: [file], setData() {} } });
      await settle();
    },
    started = () => asked.filter(([route]) => route === 'tools/action').length;
  try {
    page.mode('video');
    assert.equal(body.find('studio-model-pick')[0].value, 'wan');
    // Nothing typed: the prompt is asked for first, as request() asks for it (55). (0.6.253) « Décrivez d’abord
    // votre vidéo. » (generer-maquette.md), no longer « Écrivez un prompt pour générer ».
    assert.deepEqual(shown(), [true, 'Décrivez d’abord votre vidéo.']);
    // Typed, it stays greyed while the start image is missing, and says so: as typed (goable, which lit it from the
    // prompt alone), drawn again, and one key more.
    type('Le vieux pêcheur lève lentement les yeux vers le large');
    assert.deepEqual(shown(), [true, 'Ajoutez l’image de début.']);
    page.studio.render();
    assert.deepEqual(shown(), [true, 'Ajoutez l’image de début.']);
    type('Le vieux pêcheur lève lentement les yeux vers le large.');
    assert.deepEqual(shown(), [true, 'Ajoutez l’image de début.']);
    // Asked all the same (Ctrl + Entrée): nothing starts, the sentence is said. (0.6.253) In the bubble of « Générer »
    // at once, as a press on it says it (generer-maquette.md), no longer on a line under it (request).
    page.page['studio-view'].onkeydown({ key: 'Enter', ctrlKey: true, preventDefault() {} });
    await settle();
    assert.equal(started(), 0);
    assert.deepEqual([said.at(-1), body.find('studio-error')], ['Ajoutez l’image de début.', []]);
    // The image dropped on its case (the Studio is drawn again): lit, and typing keeps it so. Taken back: greyed again.
    await drop(0, { name: 'pecheur.png', type: 'image/png' });
    assert.match(body.find('studio-slot')[0].className, /is-filled/);
    // (What was asked for is given: its sentence is gone from under the button. It stayed there, the button lit.)
    assert.deepEqual(body.find('studio-error'), []);
    assert.equal(go().disabled, false);
    assert.match(go().title, ready);
    type('Le vieux pêcheur lève les yeux.');
    assert.equal(go().disabled, false);
    assert.match(go().title, GO_TYPED);
    body.find('studio-slot-remove')[0].onclick();
    assert.deepEqual(shown(), [true, 'Ajoutez l’image de début.']);

    // SCAIL-2: the video to follow, then the image of the character.
    const pick = body.find('studio-model-pick')[0];
    pick.value = 's';
    pick.onchange();
    assert.deepEqual(shown(), [true, 'Ajoutez la vidéo à suivre.']);
    type('Une femme en haut blanc mange une pomme dans un verger.');
    assert.deepEqual(shown(), [true, 'Ajoutez la vidéo à suivre.']);
    await drop(0, { name: 'clip.mp4', type: 'video/mp4' });
    assert.deepEqual(shown(), [true, 'Ajoutez l’image du personnage.']);
    type('Une femme en haut blanc mange une pomme.');
    assert.deepEqual(shown(), [true, 'Ajoutez l’image du personnage.']);
    await drop(1, { name: 'perso.png', type: 'image/png' });
    assert.equal(go().disabled, false);
    assert.match(go().title, ready);

    // Krea 2: its image to modify is optional, never asked for.
    page.mode('image');
    type('Un phare dans la brume');
    assert.equal(go().disabled, false);
    assert.match(go().title, GO_TYPED);
    page.studio.render();
    assert.deepEqual([go().disabled, /is-filled/.test(body.find('studio-slot')[0].className)], [false, false]);
    assert.match(go().title, ready);
  } finally {
    restore();
  }
});

test('typing does not light « Générer » greyed while the page is held a moment (0.6.188)', async () => {
  // (Read by the sub-agent of lot 3, 21/11.) The form greys it and says why (0.6.81); a key lit it again from the
  // prompt alone, its tooltip back to « Générer »: its click was refused all the same.
  let why = 'Attendez la fin de l’opération en cours.';
  const image = { id: 'i', name: 'Image', roles: {}, limits: sizes, size: { width: 1024, height: 1024 }, settings: [], seeded: true };
  const page = await studioPage({ create_image: [image] }, {}, { querySelector: laidOutGo, extra: { blocked: () => why } });
  try {
    const go = () => page.body.find('studio-go')[0],
      type = words => {
        page.prompt().value = words;
        page.prompt().oninput();
      };
    type('un phare');
    page.studio.render();
    assert.deepEqual([go().disabled, go().title], [true, why]);
    type('un phare dans la tempête');
    assert.deepEqual([go().disabled, go().title], [true, why]);
    // Over: the Studio is drawn again (busyChanged, 0.6.86), and what is typed lights it as before.
    why = '';
    page.studio.busyChanged();
    type('un phare');
    assert.equal(go().disabled, false);
    assert.match(go().title, GO_TYPED);
  } finally {
    page.restore();
  }
});

test('« Générer » is not greyed for an input a proposal of Moodix AI puts itself, a character being checked, the clip of a continuation; typing leaves « Libérer le GPU » alone (0.6.188)', async () => {
  // A proposal puts its images itself, as it writes its prompt (55): its « Générer » is the answer. Refused, the
  // Studio is the user's again, and so is the rule.
  const { clip, request } = proposalOf();
  clip.roles.start_image.required = true;
  let page = await studioPage({ create_video: [clip] }, {}, { querySelector: laidOutGo });
  try {
    page.mode('video');
    ecrire(page, 'mon texte');
    const answer = page.studio.propose(request, new AbortController().signal);
    await settle();
    assert.equal(page.studio.proposing(), true);
    assert.equal(/is-filled/.test(page.body.find('studio-slot')[0].className), false);
    const go = page.body.find('studio-go')[0];
    assert.equal(go.disabled, false);
    assert.match(go.title, /^Créer la proposition de Moodix AI \((Ctrl|⌘)\+Entrée\)$/);
    page.studio.decline();
    assert.equal(await answer, 'deny');
    assert.equal(page.prompt().value, 'mon texte');
    assert.deepEqual([page.body.find('studio-go')[0].disabled, page.body.find('studio-go')[0].title], [true, 'Ajoutez l’image de début.']);
  } finally {
    page.restore();
  }

  // A character waits for its check: from Vidéo, « Générer » brings its question back (it is no answer there).
  const image = { id: 'k', name: 'Krea 2', verb: 'create_image', direct: true, roles: {}, limits: sizes, size: { width: 1024, height: 1024 }, settings: [] },
    runs = [{ id: 'made', conversationId: 'c1', workflowId: 'k', prompt: 'A full-length photo of a player', parameters: {}, outputs: [{ originalUrl: '/made.png', thumbUrl: '/made.jpg' }] }];
  page = await studioPage({ create_image: [image], create_video: [wanStudio()] }, {}, { runs, querySelector: laidOutGo });
  try {
    const check = page.studio.checkCharacter(runs[0], new AbortController().signal);
    await settle();
    page.mode('video');
    page.prompt().value = 'une mouette au-dessus du port';
    page.prompt().oninput();
    page.studio.render();
    assert.equal(page.body.find('studio-go')[0].disabled, false);
    await page.body.find('studio-go')[0].onclick();
    await settle();
    assert.deepEqual([page.body.dataset.mode, page.body.find('studio-check-question').length], ['image', 1]);
    await page.body.find('studio-go')[0].onclick();
    assert.equal((await check).decision, 'ok');
  } finally {
    page.restore();
  }

  // A continuation: its clip is the one continued, never asked for (its source is required by extend_video).
  const more = continuing();
  page = await studioPage(more.tools, {}, { runs: more.runs, querySelector: laidOutGo });
  try {
    prolonger(page).onclick();
    assert.equal(page.body.find('studio-go-label')[0].textContent, 'Créer');
    page.prompt().value = 'il s’arrête';
    page.prompt().oninput();
    assert.equal(page.body.find('studio-go')[0].disabled, false);
    page.studio.render();
    assert.equal(page.body.find('studio-go')[0].disabled, false);
    assert.match(page.body.find('studio-go')[0].title, GO_READY);
  } finally {
    page.restore();
  }

  // A creation under way (one followed again after a reload): its bar says it, nothing of an input.
  page = await studioPage({ create_video: [wanStudio()] }, {});
  try {
    page.mode('video');
    page.prompt().value = 'Le vieux pêcheur lève les yeux';
    page.prompt().oninput();
    page.studio.followAgain();
    const go = page.body.find('studio-go')[0];
    assert.deepEqual([go.disabled, page.body.find('studio-go-label')[0].textContent], [true, 'Créer']);
    assert.notEqual(go.title, 'Ajoutez l’image de début.');
    await page.studio.settled({ record: null });
    assert.deepEqual([page.body.find('studio-go')[0].disabled, page.body.find('studio-go')[0].title], [true, 'Ajoutez l’image de début.']);
  } finally {
    page.restore();
  }

  // The card held by the last creation (54): « Libérer le GPU » takes the place of « Générer », and what is typed
  // does not touch it (goable found it under the name of « Générer »). (0.6.455) Nor a dictation in the prompt, which
  // greys « Générer » (goable, at its start and its end, without drawing the Studio again).
  let speaking = false,
    followed = null;
  const dictation = {
    mic: () => null,
    busy: where => speaking && where === 'studio',
    watch: follow => {
      followed = follow;
    },
  };
  page = await studioPage(
    { create_video: [wanStudio()] },
    {},
    { querySelector: laidOutGo, extra: { gpuBlocked: () => true, dictation } },
  );
  try {
    page.mode('video');
    const free = () => page.body.find('studio-go')[0],
      held = 'La carte graphique est restée prise par la dernière génération : la libérer';
    assert.match(free().className, /studio-recover/);
    assert.deepEqual([free().disabled, free().title], [undefined, held]);
    page.prompt().value = 'Le vieux pêcheur lève les yeux';
    page.prompt().oninput();
    assert.deepEqual([free().disabled, free().title], [undefined, held]);
    page.prompt().value = '';
    page.prompt().oninput();
    assert.deepEqual([free().disabled, free().title], [undefined, held]);
    speaking = true;
    followed();
    assert.deepEqual([free().disabled, free().title], [undefined, held]);
    speaking = false;
    followed();
    assert.deepEqual([free().disabled, free().title], [undefined, held]);
  } finally {
    page.restore();
  }
});

test('Ctrl + Entrée generates from anywhere in the Studio, and the button says so in its tooltip', async () => {
  const image = {
    id: 'w',
    name: 'Image',
    roles: {},
    limits: sizes,
    direct: true,
    size: { width: 1024, height: 1024 },
    settings: [],
    seeded: true,
  };
  const studio = await studioPage(
    { create_image: [image] },
    {
      'tools/action': () => ({ requestId: 'q', plan: { parameters: {} } }),
      'tools/execute': () => ({ id: 'j', state: 'error', error: 'rien' }),
    },
  );
  const { page, body, asked, said, pageKeys, restore } = studio;
  try {
    const key = (overrides = {}) => ({ key: 'Enter', ctrlKey: true, preventDefault() {}, ...overrides }),
      started = () => asked.filter(([route]) => route === 'tools/action').length;
    // « Créer » (0.6.600: « Générer » and its triangle before), its word alone; the keys in its tooltip, no more
    // « Ctrl ↵ » in the button.
    const go = body.find('studio-go')[0];
    assert.deepEqual(
      go.children.map(part => [part.className, part.textContent]),
      [
        ['studio-go-label', 'Créer'],
        ['studio-go-bar', ''],
      ],
    );
    // Nothing typed, it is greyed and says why (55); a prompt typed, the keys are in its tooltip.
    assert.deepEqual([go.disabled, go.title], [true, 'Décrivez d’abord votre image.']);
    studio.prompt().value = 'un phare';
    studio.prompt().oninput();
    studio.studio.render();
    assert.match(body.find('studio-go')[0].title, GO_READY);
    studio.prompt().value = '';
    studio.prompt().oninput();
    // Nothing typed: a prompt is asked for, nothing starts. (0.6.253) In the bubble of « Générer », as a press on
    // it greyed says it, no longer on a line under it.
    page['studio-view'].onkeydown(key());
    await settle();
    assert.equal(started(), 0);
    assert.deepEqual([said.at(-1), body.find('studio-error')], ['Décrivez d’abord votre image.', []]);
    studio.prompt().value = 'un phare';
    studio.prompt().oninput();
    // Entrée alone is a line in the prompt.
    page['studio-view'].onkeydown(key({ ctrlKey: false }));
    assert.equal(started(), 0);
    // The message box of the chat sends with Entrée: the key is not the Studio's there.
    page['studio-view'].onkeydown(key({ target: { id: 'prompt' } }));
    assert.equal(started(), 0);
    page['studio-view'].onkeydown(key());
    await settle();
    const [, sent] = asked.find(([route]) => route === 'tools/action');
    // What is typed is what is sent: no style line is added any more.
    assert.equal(sent.arguments.prompt, 'un phare');

    // After a click beside the fields the focus is on none: the key reaches the page itself, and
    // generates too, but only while the Studio is the view on screen.
    const onPage = () => pageKeys.forEach(listener => listener({ ...key(), target: document.body }));
    assert.equal(started(), 1);
    onPage();
    assert.equal(started(), 1, 'the Studio is not on screen');
    page['studio-view'].offsetParent = {};
    onPage();
    await settle();
    assert.equal(started(), 2);
    // A key pressed in a field of another view is not the Studio's.
    pageKeys.forEach(listener => listener({ ...key(), target: {} }));
    assert.equal(started(), 2);
  } finally {
    restore();
  }
});

test('« Moodix AI » (« Agent » before), at the top left of the page, opens the chat as the band at the foot did', async () => {
  const image = {
    id: 'w',
    name: 'Image',
    roles: {},
    limits: sizes,
    direct: true,
    size: { width: 1024, height: 1024 },
    settings: [],
    seeded: true,
  };
  const { body, restore } = await studioPage({ create_image: [image] });
  try {
    const group = body.find('studio-go-group')[0],
      go = body.find('studio-go')[0];
    // (0.6.888) The Studio makes no button of its own for Moodix AI (its pill is in the bar): [« − 1 + » | « Créer »]
    // at the foot of the prompt.
    const [glass] = body.find('studio-go-glass'),
      [tries] = body.find('studio-tries');
    assert.deepEqual([group.children, glass.children, body.find('studio-agent')], [[tries, glass], [go], []]);
    assert.equal(tries.attributes['aria-label'], 'Nombre de versions');
    assert.deepEqual(tries.find('studio-tries-count').map(count => count.textContent), ['1']);
    // (0.6.454) The number alone, no × before it (27/11, « je veux juste le numero »), between one less and one more.
    assert.deepEqual(
      tries.children.map(child => child.attributes?.['aria-label'] ?? child.className),
      ['Une version de moins', 'studio-tries-count', 'Une version de plus'],
    );
    // No colour along a foot any more; (0.6.600) no Sortie.
    assert.deepEqual([body.find('moodix-rule').length, body.find('is-output').length], [0, 0]);
  } finally {
    restore();
  }
});

test('(0.6.255) the actions of the take stand at the right of the media (0.6.868; under the screen in 0.6.600); each has its bubble (0.6.820), the reason of one greyed under its words; held while a take is made; none for a sound or a clip continued', async () => {
  const image = { id: 'w', name: 'Image', roles: {}, limits: sizes, direct: true, size: { width: 1024, height: 1024 }, settings: [], seeded: true },
    sound = { id: 's', name: 'Bruitages', roles: {}, settings: [] };
  const held = [];
  const page = await studioPage(
    { create_image: [image], create_video: [wanStudio()], create_audio: [sound], extend_video: [{ ...wanStudio(), verb: 'extend_video' }] },
    {
      'tools/actions': () => ({ upscale: ['image', 'video'], extend_video: ['video'], refilm_video: ['video'] }),
      'tools/action': () => ({ requestId: 'q', plan: { parameters: {} } }),
      'tools/execute': () => {
        // While it is made: the actions of the take on the screen, each greyed with why (0.6.466, D7: held before).
        const row = rail()[0];
        held.push([row?.inert, row?.className, ...named().map(([, , greyed, title]) => [greyed, title])]);
        return { id: 'j', state: 'error', error: 'rien' };
      },
    },
    {
      runs: [
        { id: 'a', conversationId: 'c1', prompt: 'un phare', outputs: [{ originalUrl: '/a.png', take: 1 }] },
        { id: 'c', conversationId: 'c1', mediaType: 'video', workflowId: 'wan', prompt: 'la mer', outputs: [{ originalUrl: '/c.mp4', take: 2 }] },
        { id: 's', conversationId: 'c1', mediaType: 'audio', workflowId: 's', prompt: 'des vagues', outputs: [{ originalUrl: '/s.wav', take: 3 }] },
      ],
    },
  );
  const { body, restore } = page;
  const rail = () => body.find('studio-bar-acts')[0]?.find('output-actions') ?? [],
    buttons = () => rail()[0]?.find('output-action') ?? [],
    named = () => buttons().map(button => [button.className.split(' ')[1], button.children[1].textContent, button.disabled, button.title]);
  try {
    await settle();
    // An image: « Changer d’angle » (0.6.600, his choice 13 of 04/12: greyed with why without Qwen Image Edit),
    // « Agrandir », « Animer », in icons at the left of the bar under the screen; « Créer » keeps its glass alone.
    assert.equal(body.dataset.mode, 'image');
    assert.equal(rail().length, 1);
    assert.deepEqual(body.find('studio-go-group')[0].find('output-action'), []);
    // (0.6.820, Léo on 05/12: « on n'a aucune indication sur ce qu'ils font ») Icons alone there: each says what it
    // does in its bubble, the words of the same action in the Chat; greyed, why under them.
    const reangle = 'Aucun modèle ne sait changer l’angle d’une image ici : il faut Qwen Image Edit.',
      edit = 'Modifier : repartir de cette image\nAucun modèle ne sait modifier une image.',
      words = [
        'Changer d’angle : la même image, vue d’un autre angle',
        'Upscale : agrandir et affiner les détails',
        'Animer : une vidéo qui part de cette prise',
        'En objet 3D : un objet à tourner, fait de cette image',
      ];
    assert.deepEqual(named(), [
      ['output-action-edit', 'Modifier', true, edit],
      ['output-action-reangle', 'Changer d’angle', true, words[0] + '\n' + reangle],
      ['output-action-upscale', 'Upscale', false, words[1]],
      ['output-action-animate', 'Animer', true, words[2] + '\nAucun modèle vidéo ne part d’une image.'],
      // (0.6.555, capture 1f) « Objet 3D », greyed with why while no model of that page is here.
      ['output-action-object', 'Objet 3D', true, words[3] + '\nAucun modèle ne fait d’objet 3D ici.'],
    ]);
    // Its words are still said to a screen reader.
    assert.equal(buttons()[2].attributes['aria-label'], 'Upscale : agrandir et affiner les détails');
    // (0.6.261) Greyed, it still answers, as « Générer »: by aria-disabled (Tab reaches it), its reason in its bubble
    // at its click, nothing done (« Animer » went to Vidéo meanwhile).
    assert.deepEqual([buttons()[3].attributes['aria-disabled'], buttons()[2].attributes['aria-disabled']], ['true', undefined]);
    buttons()[3].onclick();
    await settle();
    assert.deepEqual([page.said, body.dataset.mode], [[words[2] + '\nAucun modèle vidéo ne part d’une image.'], 'image']);
    // Greyed while a take is made, why in its bubble (0.6.466, D7: the form is free, they wait), lit again at its end.
    page.prompt().value = 'un phare';
    page.prompt().oninput();
    await body.find('studio-go')[0].onclick();
    await settle();
    const waits = 'Attendez la fin de la génération en cours.';
    // (0.6.555) « Objet 3D » too, and (0.6.600) « Changer d’angle » of an image.
    assert.deepEqual(held, [[false, 'output-actions', [true, edit], ...words.map(said => [true, said + '\n' + waits])]]);
    // Lit again: the words alone.
    assert.equal(named()[2][3], words[1]);
    assert.equal(rail()[0].inert, false);
    assert.deepEqual(
      named().map(([, , greyed]) => greyed),
      [true, true, false, true, true],
    );
    // A clip: its four, in that order.
    page.mode('video');
    await settle();
    assert.deepEqual(
      named().map(([, name, greyed]) => [name, greyed]),
      [
        ['Prolonger', false],
        ['Changer d’angle', false],
        ['Upscale', false],
        ['Interpoler', true],
      ],
    );
    // Continued: its actions go (as they went from the bar before 0.6.255).
    buttons()[0].onclick();
    assert.equal(prolonged(body).length, 1);
    assert.deepEqual(rail(), []);
    // A sound: none.
    page.mode('audio');
    await settle();
    assert.deepEqual([body.dataset.mode, rail()], ['audio', []]);
  } finally {
    restore();
  }
});

test('(0.6.256) « Agrandir » prepares its page and waits for « ▶ Agrandir »: the take in « À agrandir », the prompt greyed, the model and its size; made, glued to its take; left by ×, by its button, by another page', async () => {
  const image = { id: 'w', name: 'Image', roles: {}, limits: sizes, direct: true, size: { width: 1024, height: 1024 }, settings: [], seeded: true },
    finishing = (id, name, finish) => ({ id, name, media: 'image', verb: 'upscale', roles: { source: { count: 1, media: ['image'], required: true } }, settings: [], finish }),
    seedvr = finishing('sv', 'Upscale SeedVR2', { key: 'scale', choices: [2, 4], standard: 2 }),
    esrgan = finishing('es', 'Upscale rapide (Real-ESRGAN ×4)', { factor: 4 });
  const seen = [];
  const page = await studioPage(
    // (A model of clips first: not offered for an image.)
    { create_image: [image], create_video: [wanStudio()], upscale: [{ ...finishing('ev', 'Upscale vidéo (Real-ESRGAN ×2)', { factor: 2 }), media: 'video' }, seedvr, esrgan] },
    {
      'tools/actions': () => ({ upscale: ['image'] }),
      'tools/action': () => ({ requestId: 'q', plan: { parameters: {} } }),
      'tools/execute': () => {
        // While it is made: the take on the screen, veiled with its band; (0.6.600) the take to come first in the
        // Prises.
        const frame = page.body.find('studio-frame')[0];
        seen.push([frame.className.includes('is-finishing'), frame.find('studio-finish-band').length, screenOf(page.body.find('studio-frame-result')[0])?.src]);
        seen.push(prises(page).map(tile => [tile.className, numberOf(tile)]));
        const record = {
          id: 'u',
          conversationId: 'c1',
          prompt: 'un phare',
          parameters: { pipeline: 'seedvr2', references: [{ role: 'source_image', output_id: 'a' }] },
          outputs: [{ originalUrl: '/u.png', take: 2, width: 4096, height: 4096 }],
        };
        page.runs.unshift(record);
        return { id: 'j', state: 'done', record };
      },
    },
    { runs: [{ id: 'a', conversationId: 'c1', prompt: 'un phare', outputs: [{ originalUrl: '/a.png', take: 1, width: 1024, height: 1024 }] }] },
  );
  const { body, asked, restore } = page;
  const rail = name => body.find('studio-bar-acts')[0]?.find('output-action-' + name)[0],
    sent = () => asked.filter(([route]) => route === 'tools/action'),
    chips = () => body.find('studio-finish-chip').map(chip => [chip.children[0].textContent, chip.attributes['aria-checked']]),
    size = () => body.find('studio-finish-result')[0]?.textContent,
    goWord = () => body.find('studio-go-label')[0].textContent;
  try {
    await settle();
    page.prompt().value = 'un phare au loin';
    page.prompt().oninput();
    // Pressed: nothing made, its page.
    rail('upscale').onclick();
    assert.equal(sent().length, 0, 'it waits for its button');
    const [piece] = body.find('studio-finish');
    assert.equal(piece.find('studio-piece-word')[0].textContent, 'À upscaler');
    assert.equal(piece.find('studio-slot-pick')[0].title, 'À upscaler · PRISE 1 · IMAGE');
    // Its prompt greyed, empty, why under the pointer; the prompt of Image kept in its draft.
    const field = body.find('studio-prompt-field')[0];
    assert.deepEqual([page.prompt().disabled, page.prompt().value, field.className.includes('is-needless'), field.title], [true, '', true, 'Upscale n’a pas besoin de prompt.']);
    assert.equal(body.find('studio-enrich').length, 0);
    // « ▶ Agrandir », lit; the button of the take pressed.
    assert.deepEqual([goWord(), body.find('studio-go')[0].disabled], ['Upscale', false]);
    assert.deepEqual([rail('upscale').className.includes('is-on'), rail('upscale').attributes['aria-pressed']], [true, 'true']);
    // At the right: the model, « Taille » × 2 · × 4, the size it gives; no format, no LoRA, no « Plus de réglages ».
    // (0.6.600) Its factor and its size in the window of the Réglages, alone there; the format and the resolution under
    // the screen greyed, why in their bubble.
    assert.equal(body.find('studio-model-pick')[0].value, 'sv');
    assert.deepEqual([chips(), size()], [[['× 2', 'true'], ['× 4', 'false']], '2048 × 2048']);
    const [settings] = body.find('studio-settings-window');
    assert.deepEqual([settings.find('studio-lora-block').length, settings.find('studio-set-rare').length], [0, 0]);
    assert.equal(settings.find('studio-finish-chip').length, 2);
    const kept = 'Elle garde le format et la taille de sa prise.';
    assert.deepEqual(
      ['studio-bar-format', 'studio-bar-size'].map(name => [body.find(name)[0].disabled, body.find(name)[0].title]),
      [
        [true, kept],
        [true, kept],
      ],
    );
    body.find('studio-finish-chip')[1].onclick();
    assert.deepEqual([chips(), size()], [[['× 2', 'false'], ['× 4', 'true']], '4096 × 4096']);
    // Real-ESRGAN: its factor alone, said by its name.
    const pick = body.find('studio-model-pick')[0];
    pick.value = 'es';
    pick.onchange();
    assert.deepEqual([chips(), body.find('studio-finish-factor')[0]?.textContent, size()], [[], '× 4', '4096 × 4096']);
    pick.value = 'sv';
    body.find('studio-model-pick')[0].onchange.call(pick);
    // Left by its ×: Image as it was, its model and its prompt.
    body.find('studio-finish')[0].find('studio-slot-remove')[0].onclick();
    assert.deepEqual([body.find('studio-finish').length, goWord(), page.prompt().value, body.find('studio-model-name')[0]?.textContent ?? body.find('studio-model-pick')[0]?.value], [0, 'Créer', 'un phare au loin', 'Image']);
    // Left by its button pressed again, and by another page of the Studio.
    rail('upscale').onclick();
    rail('upscale').onclick();
    assert.equal(body.find('studio-finish').length, 0);
    rail('upscale').onclick();
    page.mode('video');
    page.mode('image');
    assert.equal(body.find('studio-finish').length, 0);
    // Made: the take, the model of the page named, its factor (× 4 chosen before: the page starts again from × 2).
    rail('upscale').onclick();
    body.find('studio-finish-chip')[1].onclick();
    await body.find('studio-go')[0].onclick();
    await settle();
    const [, action] = sent().at(-1);
    assert.equal(action.name, 'upscale');
    assert.deepEqual(action.arguments, { source: { output: 'a' }, workflow: 'sv', intention: 'Agrandir l’image.', scale: 4 });
    assert.deepEqual(seen, [
      [true, 1, '/a.png'],
      [
        ['library-tile montage-take is-coming', '2'],
        ['library-tile montage-take', '1'],
      ],
    ]);
    // Its page left, the take agrandie on the screen, (0.6.600) first in the Prises.
    assert.equal(body.find('studio-finish').length, 0);
    assert.equal(screenOf(body.find('studio-frame-result')[0]).src, '/u.png');
    assert.deepEqual(prises(page).map(tile => tile.dataset.id), ['u', 'a']);
  } finally {
    restore();
  }
});

test('(0.6.256) « Animer » always starts the video from the image: its Début with the first model that takes one, on the screen at half its light, its format greyed, the cursor in the prompt', async () => {
  const image = { id: 'w', name: 'Image', roles: {}, limits: sizes, direct: true, size: { width: 1024, height: 1024 }, settings: [], seeded: true },
    // The first video model takes subjects only: the picture goes to the next one, which starts from it.
    subjects = { id: 'h3', name: 'MiniMax H3', verb: 'create_video', limits: sizes, size: { width: 768, height: 448 }, settings: [], seeded: true, roles: { reference: { count: 3, media: ['image'], many: true } } };
  // (0.6.261) Refused the first time, made the second.
  let tried = 0;
  const page = await studioPage(
    { create_image: [image], create_video: [subjects, wanStudio()] },
    {
      'tools/actions': () => ({ animate: ['image'] }),
      'tools/action': () => ({ requestId: 'q', plan: { parameters: {} } }),
      'tools/execute': () => {
        if (!tried++) return { id: 'j', state: 'error', error: 'rien' };
        const record = { id: 'v', conversationId: 'c1', mediaType: 'video', workflowId: 'wan', prompt: 'la mer monte', outputs: [{ originalUrl: '/v.mp4', thumbUrl: '/v.jpg', take: 2 }] };
        page.runs.unshift(record);
        return { id: 'j', state: 'done', record };
      },
    },
    { runs: [{ id: 'a', conversationId: 'c1', prompt: 'un phare', outputs: [{ originalUrl: '/a.png', take: 1, width: 768, height: 1344 }] }] },
  );
  const { body, restore } = page;
  const start = () => body.find('studio-slot').find(tile => tile.dataset.slot === 'start_image-0')?.children[0]?.children[0]?.src ?? null,
    // (0.6.600) The format under the screen, its list.
    format = () => body.find('studio-bar-format')[0],
    // (0.6.600) « − 1 + » at the left of « Créer » (« × n ⌄ » before).
    tries = () => body.find('studio-tries')[0],
    count = () => tries().find('studio-tries-count')[0].textContent;
  try {
    await settle();
    // « 3 » in Image: back to one in Vidéo.
    tries().children[2].onclick();
    tries().children[2].onclick();
    assert.equal(count(), '3');
    body.find('studio-bar-acts')[0].find('output-action-animate')[0].onclick();
    assert.equal(body.dataset.mode, 'video');
    assert.equal(body.find('studio-model-pick')[0].value, 'wan');
    assert.deepEqual([start(), count()], ['/a.png', '1']);
    // On the screen: the picture at half its light, « DÉBUT » at its top left; no actions under it (no take on it).
    assert.equal(body.find('studio-frame-start')[0]?.src, '/a.png');
    assert.equal(body.find('studio-frame-label')[0].textContent, 'DÉBUT');
    assert.deepEqual(body.find('studio-bar-acts')[0].children, []);
    // Its format, greyed and why; the prompt waits for the movement.
    assert.deepEqual(
      [format().value, format().disabled, format().title],
      ['9:16', true, 'Le format suit l’image de début.'],
    );
    chooseFormat(body, '16:9');
    assert.equal(format().value, '9:16');
    assert.equal(page.prompt().placeholder, 'Décrivez le mouvement…');
    // A prompt written before in Vidéo is kept.
    page.mode('image');
    page.mode('video');
    page.prompt().value = 'la mer monte';
    page.prompt().oninput();
    page.mode('image');
    body.find('studio-bar-acts')[0].find('output-action-animate')[0].onclick();
    assert.equal(page.prompt().value, 'la mer monte');
    // (0.6.261) Refused: the picture stays on the screen under « DÉBUT », its format greyed (it went as the video left).
    await body.find('studio-go')[0].onclick();
    await settle();
    assert.deepEqual([body.find('studio-frame-start').length, body.find('studio-frame-label')[0]?.textContent, body.find('studio-error')[0]?.textContent], [1, 'DÉBUT', 'rien']);
    assert.equal(format().disabled, true);
    // Made: the screen is the take's again (the picture stays its Début).
    await body.find('studio-go')[0].onclick();
    await settle();
    assert.deepEqual([body.find('studio-frame-start').length, start()], [0, '/a.png']);
  } finally {
    restore();
  }
});

test('(0.6.256) « Interpoler » prepares its page as Agrandir: « À interpoler », « Images » × 2 · × 4 and the images a second it gives', async () => {
  const rife = {
    id: 'rife',
    name: 'Interpoler (RIFE 4.26)',
    media: 'video',
    verb: 'interpolate',
    roles: { source: { count: 1, media: ['video'], required: true } },
    settings: [],
    finish: { key: 'multiplier', choices: [2, 4], standard: 2 },
  };
  const page = await studioPage(
    { create_image: [], create_video: [wanStudio()], interpolate: [rife] },
    { 'tools/actions': () => ({ interpolate: ['video'] }), 'tools/action': () => ({ requestId: 'q', plan: { parameters: {} } }), 'tools/execute': () => ({ id: 'j', state: 'error', error: 'rien' }) },
    { runs: [{ id: 'c', conversationId: 'c1', mediaType: 'video', prompt: 'la mer', parameters: { fps: 24, frames: 121 }, outputs: [{ originalUrl: '/c.mp4', take: 4 }] }] },
  );
  const { body, asked, restore } = page;
  try {
    page.mode('video');
    await settle();
    body.find('studio-bar-acts')[0].find('output-action-interpolate')[0].onclick();
    assert.equal(body.find('studio-finish')[0].find('studio-piece-word')[0].textContent, 'À interpoler');
    assert.equal(body.find('studio-prompt-field')[0].title, 'Interpoler n’a pas besoin de prompt.');
    // Lit without a prompt: it needs none.
    assert.deepEqual([body.find('studio-go-label')[0].textContent, body.find('studio-go')[0].disabled, page.prompt().value], ['Interpoler', false, '']);
    assert.match(body.find('studio-go')[0].title, /^Interpoler \((Ctrl|⌘)\+Entrée\)$/);
    assert.equal(body.find('studio-finish-line')[0].children[0].textContent, 'Images');
    assert.equal(body.find('studio-finish-result')[0].textContent, '48 images par seconde');
    body.find('studio-finish-chip')[1].onclick();
    assert.equal(body.find('studio-finish-result')[0].textContent, '96 images par seconde');
    await body.find('studio-go')[0].onclick();
    await settle();
    const [, action] = asked.findLast(([route]) => route === 'tools/action');
    assert.deepEqual([action.name, action.arguments], ['interpolate', { source: { output: 'c' }, workflow: 'rife', intention: 'Rendre la vidéo plus fluide.', multiplier: 4 }]);
    // Not made: its page stays, its reason said.
    assert.deepEqual([body.find('studio-finish').length, body.find('studio-error')[0]?.textContent], [1, 'rien']);
  } finally {
    restore();
  }
});

test('(0.6.261) the size the page Agrandir says is the one its engine makes: SeedVR2 held to 8192, Real-ESRGAN reduced to an even side, a half rounded as Python does', async () => {
  const { roundHalfEven } = await import('../public/studio/valeurs.mjs');
  assert.deepEqual([4680.5, 4681.5, 803.5, 2.4, 2.6].map(roundHalfEven), [4680, 4682, 804, 2, 3]);
  const finishing = (id, name, media, finish) => ({ id, name, media, verb: 'upscale', roles: { source: { count: 1, media: [media], required: true } }, settings: [], finish }),
    seedvr = finishing('sv', 'Upscale SeedVR2', 'image', { key: 'scale', choices: [2, 4], standard: 2, maxSide: 8192 }),
    clips = finishing('ev', 'Upscale vidéo (Real-ESRGAN ×2)', 'video', { factor: 2, maxSide: 3840, even: true });
  const page = await studioPage(
    { create_image: [still], create_video: [wanStudio()], upscale: [clips, seedvr] },
    { 'tools/actions': () => ({ upscale: ['image', 'video'] }) },
    {
      runs: [
        { id: 'a', conversationId: 'c1', prompt: 'un phare', outputs: [{ originalUrl: '/a.png', take: 1, width: 2688, height: 1536 }] },
        { id: 'c', conversationId: 'c1', mediaType: 'video', workflowId: 'wan', prompt: 'la mer', outputs: [{ originalUrl: '/c.mp4', thumbUrl: '/c.jpg', take: 2, width: 3440, height: 1440 }] },
      ],
    },
  );
  const { body, restore } = page;
  const size = () => body.find('studio-finish-result')[0]?.textContent,
    upscale = () => body.find('studio-bar-acts')[0].find('output-action-upscale')[0].onclick();
  try {
    await settle();
    upscale();
    // × 2: 5376 × 3072, under 8192, as it is; × 4: 10752 × 6144 held to 8192 (8192 × 4681.14…), as SeedVR2 makes it.
    assert.equal(size(), '5376 × 3072');
    body.find('studio-finish-chip')[1].onclick();
    assert.equal(size(), '8192 × 4681');
    // A clip of 3440 × 1440, × 2, held to 3840: 1607.4 brought to an even side, 1608 (1607 said before).
    page.mode('video');
    await settle();
    upscale();
    assert.equal(size(), '3840 × 1608');
  } finally {
    restore();
  }
});

test('(0.6.261) « Animer »: the nearest format the model makes for a picture of none of the list, « DÉBUT » for a file put on the screen too', async () => {
  const be = value => {
      const bytes = Buffer.alloc(4);
      bytes.writeUInt32BE(value);
      return bytes;
    },
    chunk = (type, data) => Buffer.concat([be(data.length), Buffer.from(type, 'ascii'), data, be(0)]),
    photo = new File([Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', Buffer.alloc(13)), chunk('IEND', Buffer.alloc(0))])], 'photo.png', { type: 'image/png' });
  const page = await studioPage(
    { create_image: [still], create_video: [wanStudio()] },
    {
      'tools/actions': () => ({ animate: ['image'] }),
      'tools/action': () => ({ requestId: 'q', plan: { parameters: {} } }),
      'tools/execute': () => ({ id: 'j', state: 'error', error: 'rien' }),
    },
    { runs: [{ id: 'a', conversationId: 'c1', prompt: 'un phare', outputs: [{ originalUrl: '/a.png', take: 1, width: 1280, height: 800 }] }], project: () => 'p1' },
  );
  const { body, asked, restore } = page;
  const format = () => body.find('studio-bar-format')[0],
    animate = () => body.find('studio-bar-acts')[0].find('output-action-animate')[0].onclick(),
    // (The size chosen in the Studio goes with its changes to the plan.)
    sentSize = () => asked.findLast(([route]) => route === 'tools/revise')?.[1].edits ?? {};
  try {
    await settle();
    // Vidéo in 9:16 before.
    page.mode('video');
    chooseFormat(body, '9:16');
    page.mode('image');
    // A picture of 1280 × 800 (16:10, none of the list): the nearest format the model makes, 3:2 (9:16 kept before).
    animate();
    assert.equal(body.dataset.mode, 'video');
    page.prompt().value = 'la mer monte';
    page.prompt().oninput();
    await body.find('studio-go')[0].onclick();
    await settle();
    const sent = sentSize();
    assert.equal(sent.width / sent.height, 3 / 2, JSON.stringify(sent));
    // A file of the computer put on the screen of Image (kept as a reference of the project): « DÉBUT » as for a take.
    page.mode('image');
    body.find('studio-stage')[0].ondrop({ preventDefault() {}, stopPropagation() {}, dataTransfer: { files: [photo], types: ['Files'] } });
    for (let tries = 0; tries < 40 && screenOf(body.find('studio-frame-result')[0])?.src !== '/preview/photo.png'; tries++) await settle();
    assert.equal(screenOf(body.find('studio-frame-result')[0])?.src, '/preview/photo.png');
    animate();
    assert.deepEqual(
      [body.dataset.mode, body.find('studio-frame-start')[0]?.src, body.find('studio-frame-label')[0]?.textContent, body.find('studio-bar-acts')[0].children.length, page.prompt().placeholder],
      ['video', '/preview/photo.png', 'DÉBUT', 0, 'Décrivez le mouvement…'],
    );
    // Its format, 16:9 (the file is of 1280 × 720), greyed and why.
    assert.deepEqual(
      [format().value, format().disabled, format().title],
      ['16:9', true, 'Le format suit l’image de début.'],
    );
  } finally {
    restore();
  }
});

test('(0.6.261) a take of the Chat made larger keeps the draft of Image as it is; the page Agrandir of a take stays once another take comes on its screen', async () => {
  const seedvr = { id: 'sv', name: 'Upscale SeedVR2', media: 'image', verb: 'upscale', roles: { source: { count: 1, media: ['image'], required: true } }, settings: [], finish: { key: 'scale', choices: [2, 4], standard: 2 } };
  let take = null;
  const page = await studioPage(
    { create_image: [still], upscale: [seedvr] },
    { 'tools/actions': () => ({ upscale: ['image'] }) },
    { runs: [{ id: 'a', conversationId: 'c1', workflowId: 'w', prompt: 'un phare', outputs: [{ originalUrl: '/a.png', take: 1, width: 1024, height: 1024 }] }], extra: { making: () => take } },
  );
  const { body, studio, restore } = page;
  globalThis.document.body.dataset = { view: 'studio' };
  const source = () => body.find('studio-slot').find(tile => tile.dataset.slot === 'source_image-0' && tile.className.includes('is-filled'));
  try {
    await settle();
    page.prompt().value = 'mon brouillon';
    page.prompt().oninput();
    // Asked in the Chat, followed here: Image, its draft as it was (lot 4 emptied its prompt for the whole take).
    const request = {
      requestId: 'q',
      approvalToken: 't',
      tool: 'upscale',
      mediaType: 'image',
      workflowName: 'Upscale SeedVR2',
      call: { id: 'call', type: 'function', function: { name: 'upscale', arguments: '{}' } },
      plan: { parameters: { scale: 2 }, references: [{ role: 'source_image', output_id: 'a' }], editable: { parameters: [], references: [] } },
    };
    take = chatTakeOf(request, { label: 'Agrandissement…' });
    studio.watch();
    assert.equal(studio.busy(), true);
    assert.deepEqual([body.dataset.mode, page.prompt().value, source()], ['image', 'mon brouillon', undefined]);
    Object.assign(take, { running: false, ended: { type: 'failed', record: null, message: 'rien' } });
    studio.watch();
    assert.equal(studio.busy(), false);
    // The page Agrandir of the take 1 open, a take of the Chat made meanwhile (PRISE 2): the page stays the user's.
    body.find('studio-bar-acts')[0].find('output-action-upscale')[0].onclick();
    assert.equal(body.find('studio-finish').length, 1);
    const made = { id: 'b', conversationId: 'c1', workflowId: 'w', prompt: 'un bateau', outputs: [{ originalUrl: '/b.png', take: 2, width: 1024, height: 1024 }] };
    take = chatTakeOf({ ...request, requestId: 'q2', tool: 'create_image', workflowName: 'Autre' }, { label: 'Génération…' });
    studio.watch();
    page.runs.unshift(made);
    Object.assign(take, { running: false, ended: { type: 'done', record: made, message: '' } });
    studio.watch();
    await settle();
    assert.deepEqual([body.find('studio-finish').length, body.find('studio-go-label')[0].textContent], [1, 'Upscale']);
  } finally {
    restore();
  }
});

test('(0.6.261) the case of a clip without its miniature shows the sign of a clip, not a broken image (« À interpoler », « À prolonger »)', async () => {
  const rife = { id: 'rife', name: 'Interpoler (RIFE 4.26)', media: 'video', verb: 'interpolate', roles: { source: { count: 1, media: ['video'], required: true } }, settings: [], finish: { key: 'multiplier', choices: [2, 4], standard: 2 } };
  const page = await studioPage(
    { create_image: [], create_video: [wanStudio()], interpolate: [rife], extend_video: [{ ...wanStudio(), verb: 'extend_video' }] },
    { 'tools/actions': () => ({ interpolate: ['video'], extend_video: ['video'] }) },
    {
      runs: [{ id: 'c', conversationId: 'c1', mediaType: 'video', workflowId: 'wan', prompt: 'la mer', parameters: { fps: 24 }, outputs: [{ take: 4 }] }],
      pageAddress: 'http://127.0.0.1:8787/',
    },
  );
  const { body, restore } = page;
  const shown = piece => body.find(piece)[0].find('studio-slot-pick')[0].children.map(child => child.glyph ?? child.tag);
  try {
    page.mode('video');
    await settle();
    body.find('studio-bar-acts')[0].find('output-action-interpolate')[0].onclick();
    assert.deepEqual(shown('studio-finish'), ['video', 'span']);
    body.find('studio-finish')[0].find('studio-slot-remove')[0].onclick();
    body.find('studio-bar-acts')[0].find('output-action-extend')[0].onclick();
    assert.deepEqual(shown('studio-prolong'), ['video', 'span']);
  } finally {
    restore();
  }
});

test('(0.6.253) « Générer » greyed still answers: pressed or its keys, its reason in its bubble, the prompt lit with the cursor in it, or the case of the image missing; nothing is made', async () => {
  const image = { id: 'w', name: 'Image', roles: {}, limits: sizes, direct: true, size: { width: 1024, height: 1024 }, settings: [], seeded: true };
  // What a press lights: the field of the prompt, the case of the start image; where the cursor goes.
  const lit = [],
    focused = [],
    element = name => ({
      classList: { add: name2 => lit.push([name, name2]), remove() {} },
      focus: () => focused.push(name),
      offsetWidth: 0,
    }),
    field = element('prompt'),
    slot = element('start_image'),
    cursor = element('cursor'),
    querySelector = selector =>
      selector === '#studio-view .studio-prompt-field'
        ? field
        : selector === '#studio-view .studio-slot[data-slot="start_image-0"]'
          ? slot
          : selector === '#studio-prompt'
            ? cursor
            : null;
  const page = await studioPage(
    { create_image: [image], create_video: [wanStudio()] },
    { 'tools/action': () => ({ requestId: 'q', plan: { parameters: {} } }), 'tools/execute': () => ({ id: 'j', state: 'error', error: 'rien' }) },
    { querySelector },
  );
  const { body, asked, said, restore } = page;
  const go = () => body.find('studio-go')[0],
    started = () => asked.filter(([route]) => route === 'tools/action').length;
  try {
    // Nothing typed: greyed for the eye and screen readers (aria-disabled), not for the pointer: it still answers.
    assert.deepEqual([go().disabled, go().attributes['aria-disabled'], go().title], [true, 'true', 'Décrivez d’abord votre image.']);
    await go().onclick();
    await settle();
    assert.equal(started(), 0);
    assert.deepEqual([said, lit, focused], [['Décrivez d’abord votre image.'], [['prompt', 'is-called']], ['cursor']]);
    // Vidéo, its own words; a prompt typed, the start image missing: its keys light its case, not the prompt.
    page.mode('video');
    assert.equal(go().title, 'Décrivez d’abord votre vidéo.');
    page.prompt().value = 'Le vieux pêcheur lève les yeux.';
    page.prompt().oninput();
    lit.length = focused.length = 0;
    page.page['studio-view'].onkeydown({ key: 'Enter', ctrlKey: true, preventDefault() {} });
    await settle();
    assert.equal(started(), 0);
    assert.deepEqual([said.at(-1), lit, focused], ['Ajoutez l’image de début.', [['start_image', 'is-called']], []]);
    // A prompt in Image: lit, it generates, nothing said in a bubble.
    page.mode('image');
    page.prompt().value = 'un phare';
    page.prompt().oninput();
    page.studio.render();
    assert.deepEqual([go().disabled, go().attributes?.['aria-disabled']], [false, undefined]);
    const before = said.length;
    await go().onclick();
    await settle();
    assert.deepEqual([started(), said.length], [1, before]);
  } finally {
    restore();
  }
});

// « 1/3 » beside « Générer ensuite » (0.6.466); one again on another page of the Studio; a failure ends the series.
test('(0.6.254) « 3 »: three takes one after the other, the same settings and a new seed for each', async () => {
  const image = { id: 'w', name: 'Image', roles: {}, limits: sizes, direct: true, size: { width: 1024, height: 1024 }, settings: [], seeded: true };
  let made = 0,
    fails = 0;
  const labels = [];
  const page = await studioPage(
    { create_image: [image], create_video: [wanStudio()] },
    {
      'tools/action': () => ({ requestId: 'q' + (made + 1), plan: { parameters: {} } }),
      'tools/execute': () => {
        // What « Créer » says while this one is made: « Créer ensuite », which try at its right (0.6.466).
        labels.push(
          ['studio-go-label', 'studio-avance-mot'].map(name => page.body.find(name)[0]?.textContent).join(' '),
        );
        if (fails && made + 1 === fails) return { id: 'j', state: 'error', error: 'rien' };
        const record = { id: 'r' + ++made, conversationId: 'c1', prompt: 'un phare', outputs: [{ originalUrl: `/r${made}.png`, take: made }] };
        page.runs.unshift(record);
        return { id: 'j', state: 'done', record };
      },
    },
    { runs: [] },
  );
  const { body, asked, restore } = page;
  const sent = () => asked.filter(([route]) => route === 'tools/action').map(([, action]) => action.arguments),
    tries = () => body.find('studio-tries')[0],
    // (0.6.600, his choice 8 of 04/12) « − 1 + » at the left of « Créer » (« × n ⌄ » and its list before): the count
    // between one less and one more.
    count = () => tries().find('studio-tries-count')[0].textContent,
    choose = wanted => {
      while (Number(count()) < wanted) tries().children[2].onclick();
      while (Number(count()) > wanted) tries().children[0].onclick();
    };
  try {
    // 1 to 4: one less greyed at 1, one more at 4; (0.6.454) its number alone (no × before it).
    const steps = () => [tries().children[0].disabled, count(), tries().children[2].disabled];
    assert.deepEqual(steps(), [true, '1', false]);
    choose(4);
    assert.deepEqual(steps(), [false, '4', true]);
    tries().children[2].onclick();
    assert.equal(count(), '4');
    choose(3);
    assert.deepEqual(steps(), [false, '3', false]);
    // A seed named: the first take has it, the two others one each of their own.
    body.find('studio-more-pill')[0].onclick();
    const seed = body.find('studio-seed')[0].children[1];
    seed.value = '42';
    seed.oninput();
    page.prompt().value = 'un phare';
    page.prompt().oninput();
    await body.find('studio-go')[0].onclick();
    await settle();
    const seeds = sent().map(args => args.seed);
    assert.deepEqual([made, sent().map(args => args.prompt), seeds[0]], [3, ['un phare', 'un phare', 'un phare'], 42]);
    assert.ok(seeds.slice(1).every(value => Number.isSafeInteger(value) && value >= 0 && value !== 42), String(seeds));
    assert.notEqual(seeds[1], seeds[2]);
    assert.deepEqual(labels, [1, 2, 3].map(at => `Créer ensuite ${at}/3 · Préparation…`));
    // Three takes in the Prises; the count stays for the next « Créer ».
    assert.deepEqual([page.runs.map(record => record.id), count()], [['r3', 'r2', 'r1'], '3']);
    // A failure: its reason said, the others go on (each is a creation of the file).
    fails = made + 2;
    await body.find('studio-go')[0].onclick();
    await settle();
    assert.deepEqual([made, sent().length, body.find('studio-error')[0]?.textContent], [4, 6, 'rien']);
    // Another page of the Studio, and back: one try again.
    page.mode('video');
    assert.equal(count(), '1');
    page.mode('image');
    assert.equal(count(), '1');
    // Chosen again, the same page chosen again: kept (only a visit).
    choose(2);
    page.mode('image');
    assert.equal(count(), '2');
  } finally {
    restore();
  }
});

test('(0.6.260) « − 1 + » is at one and greyed where « Créer » makes one take (the page Agrandir, a proposal of Moodix AI), and back to one whatever changes the page', async () => {
  const image = { id: 'w', name: 'Image', roles: {}, limits: sizes, direct: true, size: { width: 1024, height: 1024 }, settings: [], seeded: true },
    seedvr = { id: 'sv', name: 'Upscale SeedVR2', media: 'image', verb: 'upscale', roles: { source: { count: 1, media: ['image'], required: true } }, settings: [], finish: { key: 'scale', choices: [2, 4], standard: 2 } };
  const clip = { id: 'c', conversationId: 'c1', mediaType: 'video', workflowId: 'wan', prompt: 'la mer', outputs: [{ originalUrl: '/c.mp4', take: 2, width: 832, height: 480 }] };
  const page = await studioPage(
    { create_image: [image], create_video: [wanStudio()], upscale: [seedvr] },
    {
      'tools/actions': () => ({ upscale: ['image'] }),
      'tools/action': () => ({ requestId: 'q', plan: { parameters: {} } }),
      'tools/execute': () => ({ id: 'j', state: 'error', error: 'rien' }),
    },
    { runs: [clip, { id: 'a', conversationId: 'c1', prompt: 'un phare', outputs: [{ originalUrl: '/a.png', take: 1, width: 1024, height: 1024 }] }] },
  );
  const { body, asked, said, restore } = page;
  const tries = () => body.find('studio-tries')[0],
    // (0.6.600, his choice 8 of 04/12) « − 1 + » at the left of « Créer » (« × n ⌄ » and its list before): the count
    // between one less and one more.
    count = () => tries().find('studio-tries-count')[0].textContent,
    choose = wanted => {
      while (Number(count()) < wanted) tries().children[2].onclick();
      while (Number(count()) > wanted) tries().children[0].onclick();
    },
    sent = () => asked.filter(([route]) => route === 'tools/action'),
    held = () => [count(), tries().children[0].disabled, tries().children[2].disabled, tries().title];
  try {
    await settle();
    page.mode('image');
    choose(3);
    // The page Agrandir: at one, greyed, why in its bubble; one enlargement.
    body.find('studio-bar-acts')[0].find('output-action-upscale')[0].onclick();
    const once = 'Upscale fait une seule prise : la même, faite deux fois, donne la même image.';
    assert.deepEqual(held(), ['1', true, true, once]);
    tries().children[2].onclick();
    await settle();
    assert.deepEqual([count(), said.at(-1)], ['1', once]);
    await body.find('studio-go')[0].onclick();
    await settle();
    assert.deepEqual(sent().map(([, action]) => action.name), ['upscale']);
    // « Afficher dans le Studio » of a clip: another page, one try again.
    body.find('studio-finish')[0].find('studio-slot-remove')[0].onclick();
    choose(3);
    page.studio.show(clip);
    assert.equal(count(), '1');
  } finally {
    restore();
  }
  // Under a proposal of Moodix AI: at one, greyed; made, still one.
  const { clip: model, request } = proposalOf();
  const proposed = await studioPage({ create_video: [model] }, {});
  try {
    proposed.mode('video');
    const pick = () => proposed.body.find('studio-tries')[0];
    pick().children[2].onclick();
    pick().children[2].onclick();
    assert.equal(pick().find('studio-tries-count')[0].textContent, '3');
    // (0.6.820) « − » and « + » are icons alone: their words in their bubble.
    assert.deepEqual([pick().children[0].title, pick().children[2].title], ['Une version de moins', 'Une version de plus']);
    const answer = proposed.studio.propose(request, new AbortController().signal);
    await settle();
    assert.deepEqual(
      [pick().find('studio-tries-count')[0].textContent, Boolean(pick().children[2].disabled)],
      ['1', false],
    );
    proposed.studio.decline();
    assert.equal(await answer, 'deny');
  } finally {
    proposed.restore();
  }
});

// (0.6.600) « × n ⌄ » and its list are gone (« − 1 + », his choice 8 of 04/12): no list to close once a creation goes.

test('(0.6.260) « Libérer le GPU » is in the glass of « Générer », as before 0.6.253', async () => {
  const page = await studioPage({ create_video: [wanStudio()] }, {}, { extra: { gpuBlocked: () => true } });
  try {
    page.mode('video');
    const group = page.body.find('studio-go-group')[0],
      [glass] = group.children;
    assert.deepEqual([group.children.length, glass.className, glass.children.map(child => child.className)], [1, 'studio-go-glass', ['studio-go studio-recover']]);
  } finally {
    page.restore();
  }
});

test('(0.6.463) the card held after a take that was made: neither « Échec » nor « Rien n’a été enregistré »', async () => {
  // (The engine could not say the card was free again after a retouch that had worked, 8 MiB left there: the Studio
  // said « ÉCHEC … Rien n’a été enregistré » over a take that was in its Sortie.)
  let made = true;
  const held = { gpuBlocked: () => true, gpuMade: () => made };
  const page = await studioPage({ create_video: [wanStudio()] }, {}, { extra: held });
  const { body, restore } = page;
  const shown = () => [
    body.find('studio-failed-chip').length,
    body.find('studio-held-kicker')[0]?.textContent,
    body.find('studio-held-text')[0]?.children.map(line => line.textContent),
  ];
  try {
    page.mode('video');
    assert.deepEqual(shown(), [
      0,
      'Carte prise',
      ['La carte graphique est restée prise par la dernière génération.', ' La prise est faite : elle est dans les Prises.'],
    ]);
    // « Libérer le GPU » is still the only thing to do.
    assert.match(body.find('studio-go')[0].className, /studio-recover/);
    // Nothing made: as before.
    made = false;
    page.studio.render();
    assert.deepEqual(shown(), [
      1,
      'Arrêtée',
      ['La carte graphique est restée prise par la dernière génération.', ' Rien n’a été enregistré.'],
    ]);
  } finally {
    restore();
  }
});

test('(0.6.456) the card held after a take that failed: the Studio says why under its screen, held and once free', async () => {
  const image = {
    id: 'w',
    name: 'Image',
    roles: {},
    limits: sizes,
    direct: true,
    size: { width: 1024, height: 1024 },
    settings: [],
    seeded: true,
  };
  const cause = 'La carte graphique n’a pas assez de mémoire pour cette image (1024 × 1024).';
  // As the server says it (lib/tool-runtime.mjs, #handBackGpu), and its status while the card is held (app.js).
  const error = `${cause} Libération du moteur de génération non confirmée : GPU cleanup incomplete`;
  let held = false;
  const page = await studioPage(
    { create_image: [image] },
    {
      'tools/action': () => ({ requestId: 'q', plan: { parameters: {} } }),
      'tools/execute': () => ({ id: 'j', state: 'error', error }),
    },
    { extra: { gpuBlocked: () => held, gpuError: () => (held ? error : '') } },
  );
  const { body, restore } = page;
  const veil = () => body.find('studio-held-text')[0]?.children.map(line => line.textContent) ?? null,
    lines = () => body.find('studio-error').map(line => line.textContent);
  try {
    page.prompt().value = 'un phare';
    page.prompt().oninput();
    await body.find('studio-go')[0].onclick();
    await settle();
    // The engine did not say it let the card go: « ÉCHEC » and what holds the card on the screen (54), and under it
    // why the take failed, as for any failure, without what the server added for the card held. (A screen of 9:16 is
    // 150 px wide at 1280 × 720: the reason went out of it.)
    held = true;
    page.studio.render();
    assert.equal(body.find('studio-failed-chip')[0]?.textContent, 'Échec');
    assert.deepEqual(veil(), [
      'La carte graphique est restée prise par la dernière génération.',
      ' Rien n’a été enregistré.',
    ]);
    assert.deepEqual(lines(), [cause]);
    // « Libérer le GPU » did: the same reason, alone.
    held = false;
    page.studio.render();
    assert.deepEqual([veil(), lines()], [null, [cause]]);
  } finally {
    restore();
  }
});

test('(0.6.253) while the chat answers, « Générer » waits greyed with its reason, and comes back at its end; Moodix AI stays at hand', async () => {
  const image = { id: 'w', name: 'Image', roles: {}, limits: sizes, direct: true, size: { width: 1024, height: 1024 }, settings: [], seeded: true };
  const reason = 'Attendez la fin de la réponse en cours.';
  let busy = reason;
  const page = await studioPage(
    { create_image: [image] },
    { 'tools/action': () => ({ requestId: 'q', plan: { parameters: {} } }), 'tools/execute': () => ({ id: 'j', state: 'error', error: 'rien' }) },
    { extra: { blocked: () => busy } },
  );
  const { body, asked, said, notices, restore } = page;
  const go = () => body.find('studio-go')[0],
    started = () => asked.filter(([route]) => route === 'tools/action').length;
  try {
    page.prompt().value = 'un phare';
    page.prompt().oninput();
    page.studio.render();
    assert.deepEqual([go().disabled, go().title], [true, reason]);
    await go().onclick();
    await settle();
    assert.deepEqual([started(), said.at(-1), notices], [0, reason, []]);
    // The answer ended: told by the page (busyChanged), the Studio is drawn again, « Générer » lit.
    busy = '';
    page.studio.busyChanged();
    assert.equal(go().disabled, false);
    assert.match(go().title, GO_READY);
    await go().onclick();
    await settle();
    assert.equal(started(), 1);
    // The chat answers again (a message sent from the Chat, the Studio drawn): greyed again, at once.
    busy = reason;
    page.studio.busyChanged();
    assert.deepEqual([go().disabled, go().title], [true, reason]);
  } finally {
    restore();
  }
});

test('« Enrichir le prompt » names the family of the model in hand: Qwen-Image-Edit is asked an instruction (0.6.282)', async () => {
  const edit = {
    id: 'q',
    name: 'Qwen-Image-Edit',
    family: 'qwen_image_edit',
    roles: { source: { count: 1, media: ['image'], required: true } },
    limits: sizes,
    size: { width: 1024, height: 1024 },
    settings: [],
    seeded: true,
  };
  const studio = await studioPage(
    { create_image: [edit] },
    { 'studio/enrich': () => ({ prompt: 'Make the car of Picture 1 red; the rest stays as it is.' }) },
  );
  const { body, asked, restore } = studio;
  try {
    studio.prompt().value = 'la voiture en rouge';
    studio.prompt().oninput();
    await body.find('studio-enrich-go')[0].onclick();
    assert.deepEqual(asked.find(([route]) => route === 'studio/enrich')[1], {
      prompt: 'la voiture en rouge',
      verb: 'create_image',
      family: 'qwen_image_edit',
    });
    assert.equal(studio.prompt().value, 'Make the car of Picture 1 red; the rest stays as it is.');
  } finally {
    restore();
  }
});

test('(24/12) un seul fichier de LoRA : ajouté une fois, « Ajouter un autre » ne se propose plus', async () => {
  const image = { id: 'w', name: 'Image', styled: true, roles: {}, limits: sizes, direct: true, size: { width: 1024, height: 1024 }, settings: [], seeded: true };
  const { body, restore } = await studioPage({ create_image: [image] }, {}, { styles: ['a.safetensors'] });
  try {
    body.find('studio-lora-plus')[0].onclick();
    assert.equal(body.find('studio-lora-row').length, 1);
    assert.deepEqual(body.find('studio-lora-plus'), []);
  } finally {
    restore();
  }
});

test('« Améliorer le prompt » rewrites what is typed, which can be taken back; three LoRAs at most', async () => {
  const image = {
    id: 'w',
    name: 'Image',
    styled: true,
    roles: {},
    limits: sizes,
    direct: true,
    size: { width: 1024, height: 1024 },
    settings: [],
    seeded: true,
  };
  // The chat model answers when the test says (answer): meanwhile, the wand says it is at work.
  let answer = null;
  const studio = await studioPage(
    { create_image: [image] },
    {
      'studio/enrich': ({ prompt }) =>
        new Promise(resolve => (answer = () => resolve({ prompt: 'A lighthouse at dusk. (' + prompt + ')' }))),
    },
    // Trois fichiers : un LoRA ne s'ajoute pas deux fois.
    { styles: ['a.safetensors', 'b.safetensors', 'c.safetensors'] },
  );
  const { body, asked, restore } = studio;
  try {
    const wand = () => body.find('studio-enrich-go')[0];
    // « Enrichir », the word of the Bobine too (21/11). (0.6.600, PlanVideo, his choice 9 of 04/12) « Améliorer le
    // prompt », two sparks: its name for screen readers, in it and on it.
    assert.deepEqual(
      [wand().children.at(-1).textContent, wand().attributes['aria-label'], wand().children[0].glyph],
      ['Améliorer le prompt', 'Améliorer le prompt', 'sparks'],
    );
    // Fewer than three letters: the wand waits, and says why.
    assert.equal(wand().disabled, true);
    assert.equal(wand().title, 'Écrivez d’abord quelques mots');

    // Nothing typed: nothing is asked of the model.
    await wand().onclick();
    assert.equal(asked.filter(([route]) => route === 'studio/enrich').length, 0);
    assert.match(body.find('studio-error')[0].textContent, /quelques mots/);
    studio.prompt().value = 'un';
    studio.prompt().oninput();
    await wand().onclick();
    assert.equal(asked.filter(([route]) => route === 'studio/enrich').length, 0);

    studio.prompt().value = 'un phare';
    studio.prompt().oninput();
    // Ready: it says what it does, and its keys.
    studio.studio.render();
    assert.match(wand().title, /^Améliorer le prompt avec Moodix AI \((Ctrl|⌘)\+E\)$/);
    const asking = body.find('studio-enrich-go')[0].onclick();
    await settle();
    // At work: greyed, its name and its tooltip say what Moodix AI is doing.
    assert.deepEqual(
      [wand().children.at(-1).textContent, wand().attributes['aria-label'], wand().title, wand().disabled],
      ['Amélioration du prompt…', 'Amélioration du prompt…', 'Moodix AI enrichit votre texte…', true],
    );
    answer();
    await asking;
    assert.deepEqual(asked.find(([route]) => route === 'studio/enrich')[1], {
      prompt: 'un phare',
      verb: 'create_image',
    });
    assert.equal(studio.prompt().value, 'A lighthouse at dusk. (un phare)');
    // What was typed is one click away.
    const back = body.find('studio-enrich')[0].children.find(child => child.className === 'studio-link');
    back.onclick();
    assert.equal(studio.prompt().value, 'un phare');
    assert.equal(body.find('studio-enrich')[0].children.length, 1);

    // The seed is rare: (0.6.600) in the window of the Réglages, under its icon named for screen readers (« Plus de
    // réglages » before), closed at first.
    const [more] = body.find('studio-more-pill');
    assert.equal(more.attributes['aria-label'], 'Réglages de Image');
    assert.equal(body.find('studio-rare')[0].hidden, true);
    more.onclick();
    assert.equal(body.find('studio-rare')[0].hidden, false);
    assert.equal(body.find('studio-seed').length, 1);
    // (0.6.206, captures 110 and 111) Its lines in a window of glass named as its pill, not in a block of the
    // column: (0.6.600) nothing grows when it opens; « Garder ces réglages » at its foot.
    // (Shown above the page once it is laid out, showMore: hidden in the line until then.)
    const [pane] = body.find('studio-more-window');
    assert.deepEqual(
      [pane.className, pane.attributes.role, pane.attributes['aria-label'], pane.children.map(part => [part.className, part.hidden])],
      [
        'neuf panneau studio-more-window studio-settings-window',
        'dialog',
        'Réglages de Image',
        [
          ['studio-rare', false],
          ['studio-save', undefined],
        ],
      ],
    );
    assert.deepEqual(
      [body.find('studio-more-pill')[0].attributes['aria-haspopup'], body.find('studio-more-pill')[0].attributes['aria-expanded'], body.find('studio-more-pill')[0].className],
      ['dialog', 'true', 'studio-settings-pick studio-more-pill is-open'],
    );
    // The LoRAs in their own block: a line each, and no fourth, which is said.
    for (let added = 0; added < 3; added++) body.find('studio-lora-plus')[0].onclick();
    assert.equal(body.find('studio-lora-row').length, 3);
    assert.equal(body.find('studio-lora-note')[0].textContent, 'Trois LoRA, c’est le maximum.');
    assert.deepEqual(body.find('studio-lora-plus'), []);
    body.find('studio-lora-drop')[0].onclick();
    assert.equal(body.find('studio-lora-row').length, 2);
    assert.equal(body.find('studio-lora-plus').length, 1);
  } finally {
    restore();
  }
});

test('Ctrl+E improves the prompt from the Studio; an image pasted or dropped on its column goes to the first free slot', async () => {
  const video = {
    id: 'v',
    name: 'Clip',
    styled: true,
    limits: sizes,
    size: { width: 768, height: 448 },
    settings: [],
    seeded: true,
    exclusive: [['start_image', 'end_image'], ['reference']],
    roles: {
      start_image: { count: 1, media: ['image'] },
      end_image: { count: 1, media: ['image'] },
      reference: { count: 2, media: ['image'] },
    },
  };
  const studio = await studioPage(
    { create_video: [video], create_audio: [{ id: 's', name: 'Son', roles: {}, settings: [] }] },
    { 'studio/enrich': ({ prompt }) => ({ prompt: 'Better: ' + prompt }) },
    { querySelector: selector => selector === '#studio-view .studio-enrich-go'
        ? globalThis.document.getElementById('studio-body')?.find('studio-enrich-go')[0] : null },
  );
  const { page, body, asked, notices, restore, mode } = studio;
  try {
    mode('video');
    const improved = () => asked.filter(([route]) => route === 'studio/enrich').length,
      key = (overrides = {}) => ({ key: 'e', ctrlKey: true, preventDefault() {}, ...overrides });
    studio.prompt().value = 'un bateau';
    studio.prompt().oninput();
    // In the message box of the chat, Ctrl+E is not the Studio's.
    page['studio-view'].onkeydown(key({ target: { id: 'prompt' } }));
    await settle();
    assert.equal(improved(), 0);
    page['studio-view'].onkeydown(key());
    await settle();
    assert.equal(improved(), 1);
    assert.equal(studio.prompt().value, 'Better: un bateau');

    // Pasted, then dropped on the column: the first free slots, in their order.
    const write = body.find('studio-write')[0],
      file = name => ({ name, type: 'image/png' }),
      shown = () =>
        body
          .find('studio-slot')
          .map(tile => (tile.className.includes('is-filled') ? tile.children[0].children[0].src : ''));
    let stopped = 0;
    write.onpaste({ clipboardData: { files: [file('a.png')] }, preventDefault: () => stopped++ });
    await settle();
    assert.equal(stopped, 1, 'the image is not pasted as text');
    assert.deepEqual(shown(), ['/preview/a.png', '', '']);
    body.find('studio-write')[0].ondrop({ dataTransfer: { files: [file('b.png')] }, preventDefault() {} });
    await settle();
    // The references do not combine with a start image: the end takes it.
    assert.deepEqual(shown(), ['/preview/a.png', '/preview/b.png', '']);
    body.find('studio-write')[0].onpaste({ clipboardData: { files: [file('c.png')] }, preventDefault() {} });
    await settle();
    assert.equal(notices.at(-1), 'Toutes les cases d’images sont prises.');
    // Text pasted stays text.
    stopped = 0;
    body.find('studio-write')[0].onpaste({ clipboardData: { files: [] }, preventDefault: () => stopped++ });
    assert.equal(stopped, 0);
    // (0.6.331) Text that comes with a picture of itself (cells of Excel) too: the picture takes no case.
    const before = notices.length;
    body.find('studio-write')[0].onpaste({
      clipboardData: { files: [file('cells.png')], getData: type => (type === 'text/plain' ? 'a\tb' : '') },
      preventDefault: () => stopped++,
    });
    await settle();
    assert.deepEqual([stopped, notices.length], [0, before]);

    // Le son se corrige avec la même baguette et le même raccourci.
    mode('audio');
    studio.prompt().value = 'pluie';
    studio.prompt().oninput();
    assert.equal(body.find('studio-enrich-go')[0].disabled, false);
    page['studio-view'].onkeydown(key());
    await settle();
    assert.equal(improved(), 2);
    assert.equal(studio.prompt().value, 'Better: pluie');
    assert.equal(asked.filter(([route]) => route === 'studio/enrich').at(-1)[1].verb, 'create_audio');
    body.find('studio-enrich')[0].find('studio-link')[0].onclick();
    assert.equal(studio.prompt().value, 'pluie');
  } finally {
    restore();
  }
});

test('the LoRAs of a model do not follow to a model of another family, and come back with theirs', async () => {
  const image = (id, name, family) => ({
    id,
    name,
    family,
    styled: true,
    roles: {},
    limits: sizes,
    direct: true,
    size: { width: 1024, height: 1024 },
    settings: [],
    seeded: true,
  });
  const studio = await studioPage(
    {
      create_image: [
        image('k', 'Krea 2', 'krea2'),
        image('k2', 'Krea 2 rétro', 'krea2'),
        image('m', 'MOSS Image', 'moss'),
      ],
    },
    {
      'tools/action': () => ({ requestId: 'q', plan: { parameters: {} } }),
      'tools/execute': () => ({ id: 'j', state: 'error', error: 'rien' }),
    },
  );
  const { body, asked, restore } = studio;
  try {
    const model = to => {
        const control = body.find('studio-model-pick')[0];
        control.value = to;
        control.onchange();
      },
      generate = async () => {
        studio.prompt().value = 'une affiche';
        studio.prompt().oninput();
        await body.find('studio-go')[0].onclick();
        await settle();
        return asked.filter(([route]) => route === 'tools/action').at(-1)[1];
      };
    body.find('studio-lora-plus')[0].onclick();
    body.find('studio-lora-plus')[0].onclick();
    assert.equal(body.find('studio-lora-row').length, 2);

    // Another workflow of the same family keeps them.
    model('k2');
    assert.equal(body.find('studio-lora-row').length, 2);

    // MOSS Image: none of Krea 2's LoRAs is shown, and none is sent.
    model('m');
    assert.equal(body.find('studio-lora-row').length, 0);
    assert.deepEqual([body.find('studio-lora-note'), body.find('studio-lora-plus').length], [[], 1]);
    const sent = await generate();
    assert.equal(sent.arguments.workflow ?? 'm', 'm');
    assert.equal(sent.styles, undefined);

    // One of its own, then back to Krea 2: each family finds its own again.
    body.find('studio-lora-plus')[0].onclick();
    model('k');
    assert.equal(body.find('studio-lora-row').length, 2);
    assert.equal((await generate()).styles.length, 2);
    model('m');
    assert.equal(body.find('studio-lora-row').length, 1);
  } finally {
    restore();
  }
});

/** A video workflow with three lengths and a proposal of Moodix AI for it. */
function proposalOf({ prompt = 'Un renard se lève', frames = 121 } = {}) {
  const clip = {
    id: 'v',
    name: 'Clip',
    roles: { start_image: { count: 1, media: ['image'] } },
    limits: sizes,
    size: { width: 768, height: 448 },
    final: { width: 1344, height: 768 },
    stages: true,
    seeded: true,
    lengths: { seconds: [121 / 24, 193 / 24, 241 / 24], standard: 121 / 24 },
    settings: [],
  };
  const request = {
    requestId: 'q',
    approvalToken: 't',
    tool: 'create_video',
    mediaType: 'video',
    workflowName: 'Clip',
    resolution: { width: 768, height: 448 },
    call: { id: 'call', type: 'function', function: { name: 'create_video', arguments: '{}' } },
    plan: {
      prompt,
      stage: 'draft',
      parameters: { prompt, width: 768, height: 448, frames, fps: 24, seed: 7 },
      editable: {
        prompt: true,
        stages: ['draft', 'final'],
        parameters: [
          { key: 'frames', type: 'integer', value: frames, choices: [121, 193, 241] },
          { key: 'width', type: 'integer', value: 768 },
          { key: 'height', type: 'integer', value: 448 },
          { key: 'seed', type: 'integer', value: 7 },
        ],
        references: [],
      },
      references: [],
    },
  };
  return { clip, request };
}

/** A suite of tool calls recorded (tests/fixtures), replayed without a language model. */
async function recordedProposal() {
  const { readFile } = await import('node:fs/promises');
  return JSON.parse(await readFile(new URL('./fixtures/moodix-ai-studio.json', import.meta.url), 'utf8'));
}
/** The Studio of the replay: LTX 2.5 after MiniMax H3 Omni, and the take 1 of the project. */
function replayStudio() {
  const ltx = {
      id: 'ltx',
      name: 'LTX 2.5',
      roles: {
        start_image: { count: 1, media: ['image'] },
        end_image: { count: 1, media: ['image'] },
        reference: { count: 2, media: ['image'] },
      },
      limits: sizes,
      size: { width: 768, height: 448 },
      stages: true,
      seeded: true,
      lengths: { seconds: [121 / 24, 145 / 24, 193 / 24], standard: 121 / 24 },
      settings: [],
    },
    minimax = { ...ltx, id: 'h3', name: 'MiniMax H3 Omni' },
    portrait = {
      id: 'd91877b3-e6e4-4cf8-ae95-49665e6aa1ae',
      prompt: 'Un portrait',
      outputs: [{ take: 1, thumbUrl: '/portrait.webp', originalUrl: '/portrait.png', width: 1024, height: 1024 }],
    };
  return { tools: { create_video: [minimax, ltx] }, runs: [portrait] };
}
const until = async (check, tries = 400) => {
  for (let at = 0; at < tries && !check(); at++) await new Promise(resolve => setTimeout(resolve, 2));
};
/** (0.6.539) What wears the light of Moodix AI on the page of a test: the keys of the fields it set. */
function litOf({ page }) {
  const walk = element => (Array.isArray(element?.children) ? [element, ...element.children.flatMap(walk)] : [element]);
  // (The bar of the modes is in the head of the screen, in the body: once.)
  const elements = new Set([page['studio-kinds'], ...walk(page['studio-body'])]);
  return [...elements].map(element => element?.dataset?.aiLit).filter(Boolean);
}
/** (0.6.539) A proposal set and waiting for the user: the Studio theirs again (not inert), its light on. */
const setAndWaiting = studio => () =>
  studio.studio.proposing() && studio.page['studio-view'].inert === false && litOf(studio).length > 0;

test('(0.6.539) a recorded proposal replayed: set at once, what its call named lit, « Générer » waits', async () => {
  const recorded = await recordedProposal(),
    { tools, runs } = replayStudio();
  const studio = await studioPage(tools, {}, { runs, targets: true });
  const { body, asked, restore } = studio;
  try {
    const answer = studio.studio.propose(structuredClone(recorded.request), new AbortController().signal);
    await until(setAndWaiting(studio));
    // No pointer any more (the mock-up of 1/12): the mode, the model, the prompt, the take in its case, the
    // format, the length, all set at once, each known as set by Moodix AI.
    assert.deepEqual(litOf(studio).sort(), ['duration', 'kind', 'model', 'prompt', 'ratio', 'slot:start_image-0']);
    // (Léo, 16/12: « le logo apparaît partout, c'est horrible ») Nothing laid over them: « Créer » alone is lit.
    assert.equal(body.find('ai-lit').length + body.find('ai-lit-mark').length, 0);
    assert.equal(body.find('is-asked').length, 1);
    assert.equal(studio.page['ai-cursor'], undefined);
    assert.equal(body.dataset.mode, 'video');
    assert.equal(studio.prompt().value, recorded.request.plan.prompt);
    assert.equal(body.find('studio-slot')[0].children[0].children[0].src, '/portrait.webp');
    // (0.6.861) The length of a video set by Moodix AI: the sliding pill wears the light, no bar.
    const duration = body.find('studio-span-time')[0];
    assert.equal(duration.attributes['aria-valuetext'], '06.04 S');
    // It waits, « Refuser » beside « Générer »; nothing starts by itself.
    assert.equal(body.find('studio-decline').length, 1);
    assert.equal(asked.filter(([route]) => route.startsWith('tools/')).length, 0);
    studio.studio.decline();
    assert.equal(await answer, 'deny');
    // Declined: nothing of it is lit any more.
    assert.deepEqual(litOf(studio), []);
    assert.equal(body.find('is-asked').length, 0);
  } finally {
    restore();
  }
});

test('a model that cannot do without a subject asks for « un sujet »; Moodix AI lays a take there « comme sujet » (0.6.190)', async () => {
  // (0.6.190) The case that receives a character, an object or a place is a « Sujet », no longer a « Référence »
  // (#ref and « Références du projet » are files, and keep their name).
  const omni = {
    id: 'omni',
    name: 'MiniMax H3 Omni',
    verb: 'create_video',
    limits: sizes,
    size: { width: 768, height: 448 },
    settings: [],
    seeded: true,
    roles: { reference: { count: 3, media: ['image'], many: true, required: true } },
  };
  const page = await studioPage({ create_video: [omni] }, {}, { querySelector: laidOutGo });
  try {
    page.mode('video');
    page.prompt().value = 'Le vieux pêcheur lève les yeux vers le large.';
    page.prompt().oninput();
    const [go] = page.body.find('studio-go');
    assert.deepEqual([go.disabled, go.title], [true, 'Ajoutez un sujet.']);
  } finally {
    page.restore();
  }
  // A take Moodix AI lays in that case: the case of the subject wears its light (0.6.539).
  const recorded = await recordedProposal(),
    { tools, runs } = replayStudio();
  Object.assign(recorded.request.plan.references[0], { input: 'subject-1', role: 'msr_image', roleLabel: 'Sujet' });
  const replay = await studioPage(tools, {}, { runs, targets: true });
  try {
    const answer = replay.studio.propose(structuredClone(recorded.request), new AbortController().signal);
    await until(setAndWaiting(replay));
    assert.ok(litOf(replay).includes('slot:reference-0'), litOf(replay).join(' | '));
    assert.equal(replay.body.find('studio-references')[0].find('studio-slot')[0].children[0].children[0].src, '/portrait.webp');
    replay.studio.decline();
    assert.equal(await answer, 'deny');
  } finally {
    replay.restore();
  }
});

test('while Moodix AI sets the Studio nothing answers; set, a field changed loses its light alone', async () => {
  const recorded = await recordedProposal(),
    { tools, runs } = replayStudio();
  const studio = await studioPage(tools, {}, { runs, targets: true });
  const { body, page, restore } = studio;
  const view = page['studio-view'];
  // (0.6.861) The duration of a video with three lengths: the sliding pill, no bar of Réglages.
  const duration = () => body.find('studio-span-time')[0];
  try {
    const answer = studio.studio.propose(structuredClone(recorded.request), new AbortController().signal);
    // Locked (inert: the page gives it no click, no key, no drop) until it is set, in one go.
    assert.equal(view.inert, true);
    const early = { closest: () => page['studio-kinds'] };
    view.listeners.input({ isTrusted: true, type: 'input', target: early });
    await until(setAndWaiting(studio));
    assert.equal(studio.prompt().value, recorded.request.plan.prompt);
    assert.equal(duration().attributes['aria-valuetext'], '06.04 S');
    assert.ok(litOf(studio).includes('kind'), 'a touch while it was set took nothing away');
    // Set: nothing is locked any more, the settings answer. (0.6.539) The field changed loses its light at once,
    // the others keep theirs; one changed by a script (not the user) keeps it until it is drawn again.
    assert.equal(view.inert, false);
    const onDuration = { closest: () => duration() };
    view.listeners.input({ isTrusted: false, type: 'input', target: onDuration });
    assert.ok(litOf(studio).includes('duration'));
    view.listeners.input({ isTrusted: true, type: 'input', target: onDuration });
    assert.deepEqual(litOf(studio).sort(), ['kind', 'model', 'prompt', 'ratio', 'slot:start_image-0']);
    // (0.6.861) By the keys of the pill: the length moves to the next one.
    duration().onkeydown({ key: 'ArrowRight', preventDefault() {}, stopPropagation() {} });
    assert.equal(duration().attributes['aria-valuetext'], '08.04 S');
    // Drawn again, what was changed stays out, the rest stays lit.
    studio.studio.render();
    assert.deepEqual(litOf(studio).sort(), ['kind', 'model', 'prompt', 'ratio', 'slot:start_image-0']);
    // Changed however it was (here the prompt written, then the Studio drawn): its light goes as it is drawn.
    studio.prompt().value = 'Un autre plan.';
    studio.prompt().oninput();
    studio.studio.render();
    assert.deepEqual(litOf(studio).sort(), ['kind', 'model', 'ratio', 'slot:start_image-0']);
    studio.studio.decline();
    assert.equal(await answer, 'deny');
    assert.equal(view.inert, false);
  } finally {
    restore();
  }
});

test('the Studio held by a proposal of another conversation answers none of its keys there (0.6.87)', async () => {
  // « Studio occupé » shown in the place of everything: Ctrl + Entrée still answered the proposal
  // waiting in the other conversation, a video started without being on screen.
  const { clip, request } = proposalOf();
  let shown = 'c1';
  const studio = await studioPage({ create_video: [clip] }, {}, { conversation: () => shown });
  const { body, restore } = studio;
  try {
    const answer = studio.studio.propose(request, new AbortController().signal);
    await settle();
    assert.equal(studio.studio.proposing(), true);
    shown = 'c2';
    studio.studio.conversationChanged();
    assert.equal(body.find('studio-away').length, 1);
    let answered = false;
    void answer.then(() => (answered = true));
    studio.page['studio-view'].onkeydown({ key: 'Enter', ctrlKey: true, preventDefault() {} });
    await settle();
    assert.equal(answered, false);
    assert.equal(studio.studio.proposing(), true);
    // Back in its conversation: its keys answer it.
    shown = 'c1';
    studio.studio.conversationChanged();
    studio.page['studio-view'].onkeydown({ key: 'Enter', ctrlKey: true, preventDefault() {} });
    assert.equal(await answer, 'once');
  } finally {
    restore();
  }
});

test('a take just made stays its conversation’s until it is on its screen: the status read meanwhile does not move it (0.6.87)', async () => {
  // Its takes read again while the page read its status (every 1.2 s, letGo): the Studio went to the
  // conversation shown, and the take of the other came on its screen.
  const image = { id: 'w', name: 'Image', roles: {}, limits: sizes, size: { width: 1024, height: 1024 }, settings: [] };
  let shown = 'c1';
  const studio = await studioPage({ create_image: [image] }, {}, { conversation: () => shown });
  const { restore } = studio;
  try {
    // Followed again after a reload, held by its conversation; another one shown meanwhile.
    studio.studio.followAgain();
    shown = 'c2';
    studio.studio.conversationChanged();
    assert.equal(studio.studio.heldFor(), 'c1');
    const record = {
      id: 'r1',
      conversationId: 'c1',
      mediaType: 'image',
      workflowId: 'w',
      workflowName: 'Image',
      prompt: 'un phare',
      parameters: {},
      outputs: [{ originalUrl: '/r1.png', thumbUrl: '/r1.jpg', take: 9 }],
    };
    const done = studio.studio.settled({ record });
    studio.studio.letGo();
    assert.equal(studio.studio.heldFor(), 'c1', 'still its own while its take comes to its screen');
    await done;
    await settle();
    assert.equal(studio.studio.heldFor(), null, 'then the one shown');
    assert.equal(studio.studio.screenTake(), null, 'without the take of the other');
  } finally {
    restore();
  }
});

test('Moodix AI sets its proposal in the Studio and waits: « Générer » is the answer, with the user’s changes', async () => {
  const { clip, request } = proposalOf();
  const studio = await studioPage(
    { create_video: [clip] },
    { 'tools/revise': ({ edits }) => ({ requestId: 'q2', approvalToken: 't2', revised: edits }) },
  );
  const { body, asked, revealed, restore } = studio;
  try {
    assert.equal(studio.studio.accepts('create_video'), true);
    assert.equal(studio.studio.accepts('upscale'), false);
    const answer = studio.studio.propose(request, new AbortController().signal);
    await settle();
    // The Studio came on screen, in Vidéo, with what the pointer set.
    assert.equal(revealed.length, 1);
    assert.equal(body.dataset.mode, 'video');
    assert.equal(studio.prompt().value, 'Un renard se lève');
    // (0.6.861) The lengths of the model on the sliding pill, step by step: the one proposed,
    // written as it is made — no bar of Réglages.
    const duration = () => body.find('studio-span-time')[0];
    assert.equal(duration().attributes['aria-valuenow'], String(121 / 24));
    assert.equal(duration().attributes['aria-valuetext'], '05.04 S');
    assert.equal(studio.studio.proposing(), true);
    // Nothing starts by itself: the pointer stops on « Générer », beside a way to decline.
    assert.equal(asked.filter(([route]) => route.startsWith('tools/')).length, 0);
    assert.equal(body.find('studio-decline').length, 1);
    // The user lengthens it by the keys of the pill, then generates: the change goes first.
    const length = duration();
    length.onkeydown({ key: 'ArrowRight', preventDefault() {}, stopPropagation() {} });
    assert.equal(length.attributes['aria-valuetext'], '08.04 S');
    await body.find('studio-go')[0].onclick();
    assert.equal(await answer, 'once');
    assert.deepEqual(asked.find(([route]) => route === 'tools/revise')[1], {
      requestId: 'q',
      approvalToken: 't',
      edits: { frames: 193 },
    });
    // The proposal now is the revised one, and the generation is followed by the chat turn.
    assert.equal(request.requestId, 'q2');
    assert.equal(studio.studio.proposing(), false);
    assert.equal(studio.studio.busy(), true);
    studio.studio.follow('Génération…', 0.42);
    // (0.6.540) Its summary in the place of the step while its take is made (the button says how far it is).
    assert.equal(body.find('studio-progress')[0].hidden, true);
    assert.equal(body.find('studio-explain').length, 1);
    await studio.studio.settled({ record: null, error: 'Mémoire insuffisante.' });
    assert.equal(studio.studio.busy(), false);
    assert.match(body.find('studio-error')[0].textContent, /Mémoire insuffisante/);
    // The seed drawn for the proposal was its own: a creation by hand draws again.
    assert.equal(body.find('studio-seed')[0].children[1].value, '');
  } finally {
    restore();
  }
});

test('while a take is made the Studio says beside its step how long since its go, as the server counts it (0.6.93)', async () => {
  const image = { id: 'w', name: 'Image', roles: {}, limits: sizes, size: { width: 1024, height: 1024 }, settings: [] };
  const studio = await studioPage({ create_image: [image] });
  const { body, restore } = studio;
  try {
    // A creation the server makes for a page reloaded since: its time is the server's, from the go.
    studio.studio.followAgain();
    const time = () => body.find('studio-elapsed')[0];
    assert.equal(time().textContent, '');
    assert.equal(time().attributes?.['aria-hidden'], 'true', 'not read aloud every second with the step');
    studio.studio.follow('Génération · 5/8', 0.42, null, { ms: 72000, running: true });
    assert.equal(time().textContent, '1 min 12 s');
    // Its file written: its time, which no longer moves.
    studio.studio.follow('Libération du moteur de génération…', 0.95, null, { ms: 73400, running: false });
    assert.equal(time().textContent, '1 min 13 s');
    await studio.studio.settled({ record: null, error: 'Mémoire insuffisante.' });
    assert.equal(body.find('studio-elapsed').length, 0, 'nothing in the making, no time');
    // The next one counts from its own go, not from the last one's.
    studio.studio.followAgain();
    studio.studio.follow('Génération · 1/8', 0.1, null, { ms: 3000, running: true });
    assert.equal(time().textContent, '3 s');
    await studio.studio.settled({ record: null, error: 'Arrêtée.' });
  } finally {
    restore();
  }
});

test('(0.6.200) while a take is made the bubble of its line says its step and its time, the words of the line of the step', async () => {
  // (Check of 21/11, overload, problem 3: it said « Générer (Ctrl+Entrée) » under « EN COURS · 40 % ».) Said in
  // place as the step goes on, the button not drawn again; drawn again, the same words.
  const image = { id: 'w', name: 'Image', roles: {}, limits: sizes, size: { width: 1024, height: 1024 }, settings: [] },
    // (« Générer » as it is laid out, its bar too: progress() writes in it.)
    laidOut = selector => {
      const go = laidOutGo(selector);
      if (go) go.style.setProperty ??= () => {};
      return go;
    };
  const page = await studioPage({ create_image: [image] }, {}, { querySelector: laidOut });
  const { body, studio, restore } = page;
  try {
    const go = () => body.find('studio-go')[0],
      row = () => body.find('studio-avance')[0],
      step = () => body.find('studio-progress')[0].textContent;
    page.prompt().value = 'un phare';
    page.prompt().oninput();
    // Followed again after a reload: its step, its time not known yet.
    studio.followAgain();
    assert.deepEqual([step(), row().title], ['Génération en cours…', 'Génération en cours…']);
    const drawn = go();
    studio.follow('Génération · 5/8', 0.42, null, { ms: 72000, running: true });
    assert.deepEqual([go() === drawn, row().title], [true, 'Génération · 5/8 · 1 min 12 s']);
    // Drawn again: the words of its line, « Génération · 5/8 » and « 1 min 12 s ».
    studio.render();
    assert.deepEqual([step(), body.find('studio-elapsed')[0].textContent, row().title], ['Génération · 5/8', '1 min 12 s', 'Génération · 5/8 · 1 min 12 s']);
    // A second later, by the count alone (no word from the server meanwhile): in its bubble too.
    const again = go();
    for (let at = 0; at < 150 && body.find('studio-elapsed')[0].textContent === '1 min 12 s'; at++) await new Promise(resolve => setTimeout(resolve, 20));
    // (Une ou plusieurs secondes : une machine chargée en saute.)
    const later = body.find('studio-elapsed')[0].textContent;
    assert.match(later, /^1 min (1[3-9]|[2-5]\d) s$/);
    assert.deepEqual([go() === again, row().title], [true, `Génération · 5/8 · ${later}`]);
    // Its file written: its time, which no longer moves.
    studio.follow('Libération du moteur de génération…', 0.95, null, { ms: 73400, running: false });
    assert.equal(row().title, 'Libération du moteur de génération… · 1 min 13 s');
    // Over: « Générer » again, with its keys.
    await studio.settled({ record: null, error: 'Arrêtée.' });
    assert.equal(row(), undefined);
    assert.match(go().title, GO_READY);
  } finally {
    restore();
  }
});

test('a proposal left as it is goes as it is; declined, it is answered « deny »', async () => {
  const { clip, request } = proposalOf();
  const studio = await studioPage({ create_video: [clip] });
  const { body, asked, restore } = studio;
  try {
    let answer = studio.studio.propose(request, new AbortController().signal);
    await settle();
    await body.find('studio-go')[0].onclick();
    assert.equal(await answer, 'once');
    assert.equal(asked.filter(([route]) => route === 'tools/revise').length, 0, 'nothing changed: nothing revised');
    await studio.studio.settled({ record: null });

    const second = proposalOf({ prompt: 'Un phare la nuit' });
    answer = studio.studio.propose(second.request, new AbortController().signal);
    await settle();
    assert.equal(studio.prompt().value, 'Un phare la nuit');
    body.find('studio-decline')[0].onclick();
    assert.equal(await answer, 'deny');
    assert.equal(studio.studio.proposing(), false);
    assert.deepEqual(body.find('studio-decline'), []);

    // A new message in the chat declines it too; a stopped turn takes it away.
    const third = proposalOf();
    answer = studio.studio.propose(third.request, new AbortController().signal);
    await settle();
    assert.equal(studio.studio.decline(), true);
    assert.equal(await answer, 'deny');
    const stopped = new AbortController();
    answer = studio.studio.propose(proposalOf().request, stopped.signal);
    await settle();
    stopped.abort();
    await assert.rejects(answer);
    assert.equal(studio.studio.proposing(), false);
  } finally {
    restore();
  }
});

test('the pointer only sets what the workflow leaves to the assistant', async () => {
  const { clip, request } = proposalOf({ frames: 193 });
  // « Fixe » in the workflow: the length is not the assistant's.
  request.plan.editable.parameters = request.plan.editable.parameters.filter(item => item.key !== 'frames');
  clip.lengths = null;
  const studio = await studioPage({ create_video: [clip] });
  const { body, restore } = studio;
  try {
    const answer = studio.studio.propose(request, new AbortController().signal);
    await settle();
    // No length to set: none is shown, none is sent. (0.6.861) No bar of Réglages, no pill either.
    assert.deepEqual(
      body.find('studio-bar').filter(bar => bar.dataset.ai === 'duration'),
      [],
    );
    assert.deepEqual(body.find('studio-span-time'), []);
    await body.find('studio-go')[0].onclick();
    assert.equal(await answer, 'once');
  } finally {
    restore();
  }
});

test('the Studio reads its tools once at a time, and its creations only when something changed', async () => {
  const image = { id: 'w', name: 'Image', roles: {}, limits: sizes, size: { width: 1024, height: 1024 }, settings: [] };
  const { clip, request } = proposalOf();
  const studio = await studioPage({ create_image: [image], create_video: [clip] }, {}, { open: false });
  const { asked, restore } = studio;
  const tools = () => asked.filter(([route]) => route === 'studio').length,
    galleries = () =>
      asked.filter(([route]) => /^(project-)?gallery\//.test(route)).map(([route]) => route);
  try {
    // A proposal arrives as the Studio opens: one reading of the tools for both.
    const opening = studio.studio.open(),
      answer = studio.studio.propose(request, new AbortController().signal);
    await opening;
    await settle();
    assert.equal(tools(), 1);
    studio.studio.decline();
    await answer;
    // Its creations, without the copies kept for the model.
    assert.ok(galleries().length >= 1);
    assert.ok(galleries().every(route => /\?images=0(&|$)/.test(route)));
    // Going to the chat and back reads nothing again.
    const read = galleries().length;
    await studio.studio.open();
    await studio.studio.open();
    assert.equal(galleries().length, read);
    assert.equal(tools(), 1);
    // Something made from the chat: its creations are read again at the next opening.
    studio.studio.invalidate();
    await studio.studio.open();
    assert.equal(galleries().length, read + 1);
    // The settings closed: the tools too, in the background.
    studio.studio.invalidate({ tools: true });
    await studio.studio.open();
    await settle();
    assert.equal(tools(), 2);
  } finally {
    restore();
  }
});

// (0.6.600) The pictures of the Sortie kept from one drawing to the next: no Sortie any more (the Prises are the
// bobine's, public/montage.mjs).
test('drawn again, the Studio keeps what its screen shows', async () => {
  const image = { id: 'w', name: 'Image', roles: {}, limits: sizes, size: { width: 1024, height: 1024 }, settings: [] };
  const made = {
    id: 'r1',
    mediaType: 'image',
    prompt: 'un phare',
    outputs: [{ originalUrl: '/phare', thumbUrl: '/phare.jpg' }],
  };
  const { studio, body, restore } = await studioPage({ create_image: [image] }, {}, { runs: [made] });
  try {
    studio.show(made);
    const [shown] = body.find('studio-frame-result');
    studio.render();
    assert.equal(body.find('studio-frame-result')[0], shown);
  } finally {
    restore();
  }
});

/** A workflow that brings two LoRAs: one left to the assistant (off by default), one always on. */
const withLoras = workflow => ({
  ...workflow,
  loras: [
    {
      id: 'grain',
      name: 'film_grain',
      description: 'Grain de film',
      assistant: true,
      on: false,
      strength: { min: 0, max: 1.5, default: 0.8 },
    },
    { id: 'net', name: 'net', description: '', assistant: false, on: true, strength: { value: 1 } },
  ],
});

test('the LoRAs of the workflow show in the Studio: those of the assistant are switched there and go with the creation', async () => {
  const workflow = withLoras({
    id: 'w',
    name: 'Krea 2',
    family: 'krea2',
    roles: {},
    limits: sizes,
    direct: true,
    size: { width: 1024, height: 1024 },
    settings: [],
  });
  const page = await studioPage(
    { create_image: [workflow] },
    {
      'tools/action': () => ({ requestId: 'q', plan: { parameters: {} } }),
      'tools/execute': () => ({ id: 'j', state: 'error', error: 'arrêt' }),
    },
  );
  const { body, asked, restore } = page;
  try {
    // In the LoRA block, first, one line each, a padlock in place of ×.
    const rows = body.find('studio-lora-row');
    assert.equal(rows.length, 2);
    assert.match(rows[0].className, /is-off/, 'off by default, as the workflow says');
    assert.equal(rows[1].find('studio-lora-lock').length, 1);
    // A switch only for the one left to the assistant; « Activé » in Workflows is always applied,
    // its strength fixed there: its bar greyed.
    assert.equal(body.find('studio-lora-switch').length, 1);
    assert.equal(rows[1].find('studio-bar')[0].disabled, true);
    const [grain] = body.find('studio-lora-switch');
    grain.checked = true;
    grain.onchange();
    page.prompt().value = 'un renard';
    page.prompt().oninput();
    await body.find('studio-go')[0].onclick();
    const [, action] = asked.find(([route]) => route === 'tools/action');
    // As the model would give it; the LoRA fixed in the workflow is not the creation's to set.
    assert.deepEqual(action.arguments.loras, { grain: { enabled: true, strength: 0.8 } });
  } finally {
    restore();
  }
});

test('a proposal of Moodix AI switches the LoRAs of the workflow as it has them; changed here, they go with « Générer »', async () => {
  const { clip, request } = proposalOf();
  request.plan.loras = [
    { id: 'grain', strength: 1.2 },
    { id: 'net', strength: 1 },
  ];
  const studio = await studioPage(
    { create_video: [withLoras(clip)] },
    { 'tools/revise': ({ edits }) => ({ requestId: 'q2', approvalToken: 't2', revised: edits }) },
  );
  const { body, asked, restore } = studio;
  try {
    const answer = studio.studio.propose(request, new AbortController().signal);
    await settle();
    const [grain] = body.find('studio-lora-switch');
    assert.equal(grain.checked, true, 'on, as Moodix AI has it');
    assert.equal(body.find('studio-lora-row')[0].find('studio-bar-value')[0].textContent, '1,20');
    // The user switches it off before generating: the change goes with the answer.
    grain.checked = false;
    grain.onchange();
    await body.find('studio-go')[0].onclick();
    assert.equal(await answer, 'once');
    assert.deepEqual(asked.find(([route]) => route === 'tools/revise')[1].edits, {
      loras: { grain: { enabled: false } },
    });
  } finally {
    restore();
  }
});

test('a replacement proposed in the chat is set in the Studio: model, video, character, who is who', async () => {
  const scail = {
      id: 's',
      name: 'SCAIL-2',
      verb: 'replace_character',
      follows: true,
      seeded: true,
      roles: {
        source: { count: 1, media: ['video'], many: false, required: true },
        reference: { count: 1, media: ['image'], many: false, required: true },
      },
      settings: [
        { key: 'subject', type: 'string', maxLength: 200, default: 'person' },
        { key: 'reference_subject', type: 'string', maxLength: 200, default: 'person' },
      ],
    },
    clip = { id: 'v', name: 'Clip', verb: 'create_video', limits: sizes, size: { width: 768, height: 448 }, settings: [], roles: {} },
    runs = [
      {
        id: 'penguin',
        mediaType: 'video',
        prompt: 'un pingouin vole',
        outputs: [{ originalUrl: '/penguin.mp4', thumbUrl: '/penguin.jpg', width: 672, height: 672 }],
      },
      { id: 'player', prompt: 'un joueur', outputs: [{ originalUrl: '/player.png', thumbUrl: '/player.jpg' }] },
    ];
  const prompt = 'A volleyball player flies over the ice.';
  const request = {
    requestId: 'q',
    approvalToken: 't',
    tool: 'replace_character',
    mediaType: 'video',
    autoAllow: true,
    workflowName: 'SCAIL-2',
    call: { id: 'call', type: 'function', function: { name: 'replace_character', arguments: '{}' } },
    plan: {
      prompt,
      parameters: { prompt, width: 672, height: 672, frames: 121, fps: 24, seed: 3, subject: 'penguin', reference_subject: 'man' },
      editable: {
        prompt: true,
        parameters: [
          { key: 'subject', type: 'string', value: 'penguin' },
          { key: 'reference_subject', type: 'string', value: 'man' },
          { key: 'seed', type: 'integer', value: 3 },
          { key: 'width', type: 'integer', value: 672, locked: 'La vidéo prend la forme de celle qu’elle suit.' },
        ],
        references: [[], []],
      },
      // The slots' own roles, and the roles the verb gives them.
      references: [
        { input: 'video', role: 'driving_video', as: 'source', output_id: 'penguin', roleLabel: 'Vidéo à suivre' },
        { input: 'character', role: 'reference_image', as: 'reference', output_id: 'player', roleLabel: 'Personnage' },
      ],
    },
  };
  const studio = await studioPage({ create_video: [clip], replace_character: [scail] }, {}, { runs, targets: true });
  const { body, restore } = studio;
  try {
    assert.equal(studio.studio.accepts('replace_character'), true);
    const answer = studio.studio.propose(request, new AbortController().signal);
    // Allowed in the settings: set at once, then started (« auto », the server deciding: 0.6.538).
    assert.equal(await answer, 'auto');
    // (0.6.539) What it set stays lit while its take is made: its kind, its prompt, the video and the character.
    assert.deepEqual(litOf(studio).sort(), ['kind', 'prompt', 'slot:reference-0', 'slot:source-0']);
    assert.equal(body.dataset.mode, 'video');
    const pick = body.find('studio-model-pick')[0];
    assert.equal(pick.value, 's');
    // The video in its slot, the character in theirs, each with its picture.
    const tiles = body.find('studio-slot');
    assert.deepEqual(
      tiles.map(tile => tile.children[0].children[0]?.src),
      ['/penguin.jpg', '/player.jpg'],
    );
    // (0.6.204) Who is who, set by the proposal, read in the window of each piece: no window is left open by the
    // pointer, and none opens while its take is made.
    assert.deepEqual([body.find('studio-who').length, body.find('studio-piece-window').length], [0, 0]);
    body.find('studio-slot-pick')[0].onclick();
    assert.equal(body.find('studio-piece-window').length, 0, 'the take is being made');
    await studio.studio.settled({ record: null, error: 'Arrêtée.' });
    // (0.6.539) Stopped: what it had set keeps its light (the mock-up, c4).
    assert.deepEqual(litOf(studio).sort(), ['kind', 'prompt', 'slot:reference-0', 'slot:source-0']);
    const set = index => {
      body.find('studio-slot-pick')[index].onclick();
      return body.find('studio-piece-window')[0].find('studio-field').map(field => [field.children[0].textContent, field.children[1].value]);
    };
    assert.deepEqual([set(0), set(1)], [[['Qui remplacer', 'penguin']], [['Qui dessiner', 'man']]]);
    // What each is, at the foot of its window: a take by its number; a clip by its length once it is known.
    const what = index => {
      if (body.find('studio-slot-pick')[index].attributes['aria-expanded'] !== 'true') body.find('studio-slot-pick')[index].onclick();
      return body.find('studio-window-said')[0].textContent;
    };
    assert.deepEqual([what(0), what(1)], ['PRISE 2 · VIDÉO', 'PRISE 1 · IMAGE']);
    runs[0].parameters = { frames: 161, fps: 24 };
    studio.studio.render();
    assert.equal(what(0), 'PRISE 2 · 06.71 S');
    assert.equal(studio.prompt().value, prompt);
    // The screen has the shape of the video followed.
    assert.equal(body.find('studio-readout')[0]?.textContent ?? '1:1', '1:1');
  } finally {
    restore();
  }
  // (0.6.205) A proposal that waits for « Générer »: who is who set, the window of the last piece set is left
  // open, where the user sees its value (as « Plus de réglages » was for a setting of its own).
  const waiting = await studioPage({ create_video: [clip], replace_character: [scail] }, {}, { runs, targets: true });
  try {
    const answer = waiting.studio.propose({ ...structuredClone(request), autoAllow: false }, new AbortController().signal);
    await until(setAndWaiting(waiting), 1500);
    assert.deepEqual(
      waiting.body.find('studio-piece-window').map(pane => [pane.attributes['aria-label'], pane.find('studio-field')[0].children[1].value]),
      [['Personnage', 'man']],
    );
    // (0.6.206) Who is who is no setting of « Plus de réglages »: its window is not opened for it.
    assert.deepEqual(
      [waiting.body.find('studio-more-window')[0].hidden, waiting.body.find('studio-more-pill')[0].attributes['aria-expanded']],
      [true, 'false'],
    );
    waiting.studio.decline();
    assert.equal(await answer, 'deny');
  } finally {
    waiting.restore();
  }
  // (0.6.539) Who is who left as its model has it (« person »): no window opens over the Studio for it.
  const plain = await studioPage({ create_video: [clip], replace_character: [scail] }, {}, { runs, targets: true });
  try {
    const asked = structuredClone(request);
    Object.assign(asked, { autoAllow: false });
    Object.assign(asked.plan.parameters, { subject: 'person', reference_subject: 'person' });
    for (const item of asked.plan.editable.parameters) if (item.type === 'string') item.value = 'person';
    const answer = plain.studio.propose(asked, new AbortController().signal);
    await until(setAndWaiting(plain), 1500);
    assert.equal(plain.body.find('studio-piece-window').length, 0);
    plain.studio.decline();
    assert.equal(await answer, 'deny');
  } finally {
    plain.restore();
  }
});

test('the character Moodix AI made is checked: OK keeps it, « Autre image » has another made, « Annuler » stops', async () => {
  const krea = {
      id: 'k',
      name: 'Krea 2',
      verb: 'create_image',
      direct: true,
      limits: sizes,
      size: { width: 1024, height: 1024 },
      settings: [],
      roles: {},
    },
    runs = [{ id: 'made', prompt: 'A full-length photo of a player', outputs: [{ originalUrl: '/made.png', thumbUrl: '/made.jpg' }] }];
  const studio = await studioPage({ create_image: [krea] }, {}, { runs });
  const { body, revealed, restore } = studio;
  try {
    let check = studio.studio.checkCharacter(runs[0], new AbortController().signal);
    await settle();
    assert.equal(body.dataset.mode, 'image');
    assert.ok(revealed.length >= 1, 'the Studio comes on screen');
    assert.equal(studio.studio.proposing(), true);
    assert.equal(body.find('studio-check-question')[0].textContent, 'Ce personnage vous convient ?');
    assert.equal(body.find('studio-go-label')[0].textContent, 'OK');
    // The question on a line of its own, above its three answers.
    assert.match(body.find('studio-go-group')[0].className, /is-checking/);
    assert.deepEqual(
      body.find('studio-go-group')[0].children.map(child => child.className),
      ['studio-check-question', 'secondary studio-decline', 'secondary studio-again', 'primary studio-go'],
    );
    // The prompt of the screen, changed or not, is the one of the next image.
    studio.prompt().value = 'A full-length photo of a player in red';
    studio.prompt().oninput();
    body.find('studio-again')[0].onclick();
    assert.deepEqual(await check, { decision: 'again', prompt: 'A full-length photo of a player in red' });
    assert.equal(body.find('studio-check-question').length, 0);
    check = studio.studio.checkCharacter(runs[0], new AbortController().signal);
    await settle();
    await body.find('studio-go')[0].onclick();
    assert.equal((await check).decision, 'ok');
    check = studio.studio.checkCharacter(runs[0], new AbortController().signal);
    await settle();
    body.find('studio-decline')[0].onclick();
    assert.equal((await check).decision, 'cancel');
    // A new message in the chat cancels it too; a stopped turn stops it.
    check = studio.studio.checkCharacter(runs[0], new AbortController().signal);
    assert.equal(studio.studio.decline(), true);
    assert.equal((await check).decision, 'cancel');
    const stopped = new AbortController();
    check = studio.studio.checkCharacter(runs[0], stopped.signal);
    stopped.abort();
    await assert.rejects(check);
    assert.equal(studio.studio.proposing(), false);
  } finally {
    restore();
  }
});

test('a replacement whose character Moodix AI just made: the pointer has its prompt written from the video and that image', async () => {
  const scail = {
      id: 's',
      name: 'SCAIL-2',
      verb: 'replace_character',
      follows: true,
      seeded: true,
      roles: {
        source: { count: 1, media: ['video'], many: false, required: true },
        reference: { count: 1, media: ['image'], many: false, required: true },
      },
      settings: [
        { key: 'subject', type: 'string', maxLength: 200, default: 'person' },
        { key: 'reference_subject', type: 'string', maxLength: 200, default: 'person' },
      ],
    },
    runs = [
      {
        id: 'penguin',
        mediaType: 'video',
        prompt: 'un pingouin vole',
        outputs: [{ originalUrl: '/penguin.mp4', thumbUrl: '/penguin.jpg', width: 672, height: 672 }],
      },
      { id: 'player', prompt: 'une joueuse', outputs: [{ originalUrl: '/player.png', thumbUrl: '/player.jpg' }] },
    ];
  runs[1].outputs.push({ originalUrl: '/second-player.png', thumbUrl: '/second-player.jpg' });
  const drafted = 'A volleyball player takes the place of the penguin.',
    written =
      'A young woman in a navy volleyball jersey and black shorts flies over snowy peaks, arms spread wide, ' +
      'under a pale winter sky.';
  const proposal = () => ({
    requestId: 'q',
    approvalToken: 't',
    tool: 'replace_character',
    mediaType: 'video',
    autoAllow: true,
    workflowName: 'SCAIL-2',
    call: { id: 'call', type: 'function', function: { name: 'replace_character', arguments: '{}' } },
    plan: {
      prompt: drafted,
      parameters: { prompt: drafted, width: 672, height: 672, frames: 121, fps: 24, seed: 3 },
      editable: { prompt: true, parameters: [{ key: 'seed', type: 'integer', value: 3 }], references: [[], []] },
      references: [
        { input: 'video', role: 'driving_video', as: 'source', output_id: 'penguin', roleLabel: 'Vidéo à suivre' },
        { input: 'character', role: 'reference_image', as: 'reference', output_id: 'player', output_index: 1, roleLabel: 'Personnage' },
      ],
    },
    // Set by the page for a character it has just made: what the user asked.
    scene: { asked: 'remplace le pingouin par une joueuse de volley' },
  });
  let studio = await studioPage(
    { replace_character: [scail] },
    {
      'studio/enrich': () => ({ prompt: written, seen: true }),
      'tools/revise': ({ edits }) => ({ requestId: 'q2', approvalToken: 't2', revised: edits }),
    },
    { runs },
  );
  try {
    // (Allowed in the settings: started by itself, « auto », 0.6.538.)
    assert.equal(await studio.studio.propose(proposal(), new AbortController().signal), 'auto');
    // The chat model sees the video and the character where they were made, with what the user
    // asked and the prompt of Moodix AI as a draft.
    assert.deepEqual(studio.asked.find(([route]) => route === 'studio/enrich')[1], {
      prompt: 'remplace le pingouin par une joueuse de volley',
      draft: drafted,
      verb: 'replace_character',
      source: { output: 'penguin' },
      reference: { output: 'player', index: 1 },
      conversationId: 'c1',
    });
    assert.equal(studio.prompt().value, written);
    // What it wrote is what is made.
    assert.deepEqual(studio.asked.find(([route]) => route === 'tools/revise')[1].edits, { prompt: written });
  } finally {
    studio.restore();
  }
  // The chat model cannot write it: the prompt of Moodix AI is made, and the Studio says why.
  studio = await studioPage(
    { replace_character: [scail] },
    {
      'studio/enrich': () => {
        throw Error('Ce modèle de chat ne voit pas les images.');
      },
    },
    { runs },
  );
  try {
    assert.equal(await studio.studio.propose(proposal(), new AbortController().signal), 'auto');
    assert.equal(studio.notices.at(-1), 'Prompt de Moodix AI gardé : Ce modèle de chat ne voit pas les images.');
    assert.equal(studio.prompt().value, drafted);
    assert.equal(studio.asked.filter(([route]) => route === 'tools/revise').length, 0);
  } finally {
    studio.restore();
  }
  // A proposal of the chat itself (its own image given): its prompt, already written, is not
  // written again.
  studio = await studioPage({ replace_character: [scail] }, {}, { runs });
  try {
    const { scene, ...given } = proposal();
    assert.equal(await studio.studio.propose(given, new AbortController().signal), 'auto');
    assert.equal(studio.asked.filter(([route]) => route === 'studio/enrich').length, 0);
  } finally {
    studio.restore();
  }
});

test('the screen is the conversation’s, the Prises the project’s: a new conversation shows the takes of its project beside, none on the screen', async () => {
  const image = { id: 'w', name: 'Image', roles: { source: { count: 1, media: ['image'] } }, limits: sizes, size: { width: 1024, height: 1024 }, settings: [] },
    taken = { id: 'a', conversationId: 'c1', prompt: 'un phare', outputs: [{ originalUrl: '/a.png', thumbUrl: '/a.jpg', take: 3 }] },
    elsewhere = { id: 'b', conversationId: 'c2', prompt: 'une falaise', outputs: [{ originalUrl: '/b.png', thumbUrl: '/b.jpg', take: 4 }] },
    inProject = { p1: [elsewhere, taken], p2: [] };
  let conversation = 'c1',
    project = 'p1';
  const page = await studioPage({ create_image: [image] }, {}, { runs: [], conversation: () => conversation, project: () => project });
  const { body, studio, restore, runs } = page;
  // (0.6.600) The Prises of the bobine, on the same page (the Sortie under the screen before).
  const items = () => prises(page).map(tile => tile.dataset.id),
    onScreen = () => screenOf(body.find('studio-frame-result')[0])?.src ?? null,
    // (0.6.253) What the empty screen says, line by line.
    blankSaid = () => body.find('studio-blank').flatMap(blank => blank.children.filter(line => !line.hidden).map(line => line.textContent)),
    go = async (to, into = project) => {
      conversation = to;
      project = into;
      runs.splice(0, runs.length, ...inProject[into]);
      studio.conversationChanged();
      await settle();
    };
  try {
    await go('c1');
    // In the Prises, every take of the project, the newest first; on the screen, the one of this conversation.
    assert.deepEqual(items(), ['b', 'a']);
    assert.equal(onScreen(), '/a.png');
    // A new conversation of the project (no identifier yet): the same takes in the Prises, the screen empty.
    await go(null);
    assert.deepEqual(items(), ['b', 'a']);
    assert.equal(body.find('studio-frame')[0].className.includes('is-empty'), true);
    // (0.6.198) Not « Votre première prise » above the takes of its project: the next one will be the PRISE 5.
    // (0.6.253, generer-maquette.md, A00) No sentence any more, first or next: the format and the size to come.
    assert.deepEqual(blankSaid(), ['À créer']);
    // Another conversation of the project: its own take on the screen, the same Prises.
    await go('c2');
    assert.deepEqual(items(), ['b', 'a']);
    assert.equal(onScreen(), '/b.png');
    // Another project: its own takes (none), the Studio empty (etats-maquette.md, 55); its first take to come.
    await go('c9', 'p2');
    assert.deepEqual(items(), []);
    assert.equal(body.find('studio-frame')[0].className.includes('is-empty'), true);
    assert.deepEqual(blankSaid(), ['À créer']);
  } finally {
    restore();
  }
});

test('a conversation opened sets the Studio as its last take was made: model, prompt, format, settings, LoRAs, inputs; never its seed', async () => {
  const krea = {
      id: 'k',
      name: 'Krea 2',
      family: 'krea2',
      seeded: true,
      direct: true,
      styled: true,
      roles: { source: { count: 1, media: ['image'] }, reference: { count: 2, media: ['image'], many: true } },
      inputs: { source_image: 'source', reference_image: 'reference' },
      limits: sizes,
      size: { width: 1024, height: 1024 },
      settings: [{ key: 'steps', type: 'number', min: 1, max: 50, default: 8 }],
      loras: [{ id: 'detail', name: 'Détail', on: false, assistant: true, strength: { min: 0, max: 2, default: 1 } }],
    },
    moss = { id: 'm', name: 'MOSS Image', family: 'moss', seeded: true, roles: {}, limits: sizes, size: { width: 1024, height: 1024 }, settings: [] },
    made = (id, conversationId, prompt, parameters, more = {}) => ({
      id,
      conversationId,
      workflowId: 'k',
      prompt,
      parameters: { width: 1024, height: 1024, seed: 111, ...parameters },
      outputs: [{ originalUrl: `/${id}.png`, thumbUrl: `/${id}.jpg` }],
      ...more,
    }),
    // The newest first, as the gallery lists them.
    all = [
      // Made from an image of the conversation, a reference of the project that is gone, and a take deleted.
      made('wide', 'c2', 'une plage en hiver', {
        width: 1344,
        height: 768,
        steps: 12,
        seed: 4242,
        seed_given: true,
        loras: [{ id: 'detail', strength: 1.5 }],
        styles: [{ name: 'a.safetensors', strength: 0.7 }, { name: 'gone.safetensors', strength: 1 }],
        references: [
          { input: 'edit', role: 'source_image', output_id: 'first' },
          { input: 'subject-1', role: 'reference_image', resource_id: 'kept' },
          { input: 'subject-2', role: 'reference_image', resource_id: 'erased' },
        ],
      }),
      made('first', 'c2', 'une plage', {}),
      // An enlargement, made by no model of the mode: the take before it gives the settings.
      made('large', 'c1', '', { width: 2048, height: 2048 }, { workflowId: 'upscaler' }),
      made('tall', 'c1', 'un phare la nuit', { width: 768, height: 1344, steps: 20 }),
    ];
  let conversation = 'c1';
  const page = await studioPage(
    { create_image: [moss, krea] },
    {
      'tools/action': () => ({ requestId: 'q', plan: { parameters: {} } }),
      'tools/execute': () => ({ id: 'j', state: 'error', error: 'rien' }),
    },
    {
      runs: all,
      conversation: () => conversation,
      project: () => 'p1',
      resource: id => (id === 'kept' ? { id, label: '#ref2', name: 'visage.png', previewUrl: '/preview/kept', width: 800, height: 600 } : null),
    },
  );
  const { body, studio, asked, restore } = page;
  const slots = () => body.find('studio-slot').map(tile => tile.children[0].children[0]?.src ?? null),
    sent = async () => {
      await body.find('studio-go')[0].onclick();
      await settle();
      return asked.findLast(([route]) => route === 'tools/action')[1].arguments;
    };
  try {
    // « c1 »: on the screen its newest take (the enlargement); the settings of the last one a model made.
    assert.equal(body.find('studio-frame-result')[0].src, '/large.png');
    assert.equal(page.prompt().value, 'un phare la nuit');
    let args = await sent();
    assert.equal(args.workflow, 'k', 'its model, not the first of the list');
    assert.deepEqual([args.width, args.height, args.steps], [768, 1344, 20]);
    assert.equal(args.seed, undefined, 'its seed was drawn: another is drawn');
    assert.equal(args.source, undefined);
    // What the user writes there stays, there.
    page.prompt().value = 'un phare au matin';
    page.prompt().oninput();
    // « c2 »: the settings of its last take, its inputs in their cases; the reference that is gone
    // leaves its case empty, said in the Studio.
    conversation = 'c2';
    studio.conversationChanged();
    await settle();
    assert.equal(page.prompt().value, 'une plage en hiver');
    assert.deepEqual(slots(), ['/first.jpg', '/preview/kept', null]);
    // Its LoRA whose file left the folder is not put back either, and named: what the Studio shows
    // is not all that made the take.
    assert.equal(
      body.find('studio-error')[0].textContent,
      'Une image utilisée pour la dernière prise n’existe plus : sa case est restée vide. Un LoRA de la dernière prise n’est plus dans le dossier loras : gone.',
    );
    args = await sent();
    assert.deepEqual([args.width, args.height, args.steps, args.seed], [1344, 768, 12, undefined], 'jamais le seed d’une prise, même nommé (Léo, 22/12)');
    assert.deepEqual(args.source, { output: 'first' });
    assert.deepEqual(args.reference, [{ resource: 'kept' }]);
    assert.deepEqual(args.loras, { detail: { enabled: true, strength: 1.5 } });
    // The LoRA of the user that is still in its folder, not the one that left it.
    assert.deepEqual(asked.findLast(([route]) => route === 'tools/action')[1].styles, [{ name: 'a.safetensors', strength: 0.7 }]);
    // Back in « c1 »: as it was left (no take made in it since), not the settings of « c2 ».
    conversation = 'c1';
    studio.conversationChanged();
    await settle();
    assert.equal(page.prompt().value, 'un phare au matin');
    args = await sent();
    assert.deepEqual([args.width, args.height, args.steps, args.seed], [768, 1344, 20, undefined]);
    assert.equal(args.loras?.detail?.enabled ?? false, false);
    // « Afficher dans le Studio » on a take made with LoRAs that left the folder: each named by its
    // file, without its folder nor « .safetensors »; the one still there is put back.
    const styled = styles => made('styled', 'c1', 'un phare', { styles });
    studio.show(
      styled([
        { name: 'styles\\70sSCiFiKrea2Raw.safetensors', strength: 0.8 },
        { name: 'a.safetensors', strength: 0.6 },
        { name: 'old/gone.safetensors', strength: 1 },
      ]),
    );
    assert.equal(body.find('studio-error')[0].textContent, '2 LoRA de cette prise ne sont plus dans le dossier loras : 70sSCiFiKrea2Raw, gone.');
    await sent();
    assert.deepEqual(asked.findLast(([route]) => route === 'tools/action')[1].styles, [{ name: 'a.safetensors', strength: 0.6 }]);
    studio.show(styled([{ name: 'styles\\70sSCiFiKrea2Raw.safetensors', strength: 0.8 }]));
    assert.equal(body.find('studio-error')[0].textContent, 'Un LoRA de cette prise n’est plus dans le dossier loras : 70sSCiFiKrea2Raw.');
    // All of them still there: nothing to say.
    studio.show(styled([{ name: 'a.safetensors', strength: 1 }]));
    assert.deepEqual(body.find('studio-error'), []);
  } finally {
    restore();
  }
});

test('a take made from the chat since the Studio was last seen sets it again; one it made itself does not, nor what is written there', async () => {
  const image = { id: 'w', name: 'Image', roles: {}, limits: sizes, size: { width: 1024, height: 1024 }, settings: [] },
    take = (id, prompt) => ({ id, conversationId: 'c1', workflowId: 'w', prompt, parameters: { width: 1024, height: 1024 }, outputs: [{ originalUrl: `/${id}.png`, thumbUrl: `/${id}.jpg` }] });
  const page = await studioPage(
    { create_image: [image] },
    {
      'tools/action': () => ({ requestId: 'q', plan: { parameters: {} } }),
      'tools/execute': () => ({ id: 'j', state: 'done', record: { id: 'b' } }),
    },
    { runs: [take('a', 'un renard')], project: () => 'p1' },
  );
  const { body, studio, runs, restore } = page;
  try {
    assert.equal(page.prompt().value, 'un renard');
    // Made here, with another prompt: the Studio keeps what the user goes on writing.
    page.prompt().value = 'un renard dans la neige';
    page.prompt().oninput();
    runs.unshift(take('b', 'un renard dans la neige'));
    await body.find('studio-go')[0].onclick();
    await settle();
    page.prompt().value = 'un renard qui court';
    page.prompt().oninput();
    await studio.open();
    assert.equal(page.prompt().value, 'un renard qui court');
    // Made from the chat meanwhile: on the screen when the Studio comes back, the next one written there stays.
    runs.unshift(take('c', 'un lièvre'));
    studio.invalidate();
    await studio.open();
    assert.deepEqual([page.prompt().value, body.find('studio-frame-result')[0].src], ['un renard qui court', '/c.png']);
    // Nothing written since the last take: the Studio takes the settings of the new one.
    runs.unshift(take('d', 'un renard qui court'));
    await body.find('studio-go')[0].onclick();
    await settle();
    runs.unshift(take('e', 'un lièvre'));
    studio.invalidate();
    await studio.open();
    assert.deepEqual([page.prompt().value, body.find('studio-frame-result')[0].src], ['un lièvre', '/e.png']);
  } finally {
    restore();
  }
});

test('ce qui est écrit au Studio reste : une création qui finit pendant qu’on est ailleurs, un onglet neuf qu’on quitte, une page rechargée', async () => {
  const image = { id: 'w', name: 'Image', roles: {}, limits: sizes, size: { width: 1024, height: 1024 }, settings: [] },
    take = (id, prompt) => ({ id, conversationId: 'c1', workflowId: 'w', prompt, parameters: { width: 1024, height: 1024 }, outputs: [{ originalUrl: `/${id}.png`, thumbUrl: `/${id}.jpg` }] });
  let ici = 'c1';
  const page = await studioPage(
    { create_image: [image] },
    { 'tools/action': () => ({ requestId: 'q', plan: { parameters: {} } }), 'tools/execute': () => ({ id: 'j', state: 'done', record: { id: 'b' } }) },
    { runs: [take('a', 'un renard')], conversation: () => ici, project: () => 'p1' },
  );
  const { body, studio, runs, restore } = page,
    ecrire = mots => {
      page.prompt().value = mots;
      page.prompt().oninput();
    },
    aller = async vers => {
      ici = vers;
      studio.conversationChanged();
      await settle();
    };
  try {
    // La suivante, écrite pendant que la première se crée ; on revient une fois celle-ci faite.
    ecrire('un renard dans la neige');
    await body.find('studio-go')[0].onclick();
    await settle();
    ecrire('le même, qui saute');
    await aller(null);
    runs.unshift(take('b', 'un renard dans la neige'));
    assert.equal(page.prompt().value, '');
    // L'onglet neuf : ce qu'on y écrit l'attend aussi.
    ecrire('une idée neuve');
    await aller('c1');
    assert.equal(page.prompt().value, 'le même, qui saute');
    await aller(null);
    assert.equal(page.prompt().value, 'une idée neuve');
    // Rechargée : la page suivante rend chacun à sa place, avant même d'avoir lu les prises.
    const garde = JSON.parse(JSON.stringify(studio.garder()));
    ecrire('');
    await aller('c1');
    ecrire('');
    studio.reprendre(garde);
    assert.equal(page.prompt().value, 'le même, qui saute');
    await aller(null);
    assert.equal(page.prompt().value, 'une idée neuve');
  } finally {
    restore();
  }
});

test('des prises arrivées d’ailleurs (une création payante d’avant un rechargement) : le Studio à l’écran les montre', async () => {
  const image = { id: 'w', name: 'Image', roles: {}, limits: sizes, size: { width: 1024, height: 1024 }, settings: [] },
    take = id => ({ id, conversationId: 'c1', workflowId: 'w', prompt: 'un phare', parameters: { width: 1024, height: 1024 }, outputs: [{ originalUrl: `/${id}.png`, thumbUrl: `/${id}.jpg` }] });
  const page = await studioPage({ create_image: [image] }, {}, { runs: [take('a')], project: () => 'p1' });
  const { body, studio, runs, restore } = page,
    vue = globalThis.document.body.dataset.view;
  try {
    runs.unshift(take('b'));
    globalThis.document.body.dataset.view = 'studio';
    studio.arrivees();
    await settle();
    assert.equal(body.find('studio-frame-result')[0].src, '/b.png');
  } finally {
    globalThis.document.body.dataset.view = vue;
    restore();
  }
});

test('the size a take was made at is the one shown, outside the lists too: asked in the Chat, of no format, of a proposal answered (0.6.92)', async () => {
  // Krea 2 makes any multiple of 8: the Chat asks sizes that no list of the Studio has (1920 × 1080).
  const any = { width: { min: 64, max: 4096, multipleOf: 8 }, height: { min: 64, max: 4096, multipleOf: 8 } },
    krea = {
      id: 'k',
      name: 'Krea 2',
      family: 'krea2',
      direct: true,
      seeded: true,
      roles: {},
      limits: any,
      size: { width: 1024, height: 1024 },
      settings: [],
    },
    take = (id, width, height) => ({
      id,
      conversationId: 'c1',
      workflowId: 'k',
      prompt: 'un phare',
      parameters: { width, height, seed: 3 },
      outputs: [{ originalUrl: `/${id}.png`, thumbUrl: `/${id}.jpg` }],
    }),
    // Moodix AI proposes a portrait of 1080 × 1920 from the chat of the Studio.
    proposed = {
      requestId: 'p',
      approvalToken: 't',
      tool: 'create_image',
      workflowName: 'Krea 2',
      resolution: { width: 1080, height: 1920 },
      call: { id: 'call-p', type: 'function', function: { name: 'create_image', arguments: '{}' } },
      plan: {
        prompt: 'un phare la nuit',
        parameters: { prompt: 'un phare la nuit', width: 1080, height: 1920, seed: 7 },
        editable: {
          prompt: true,
          stages: [],
          parameters: [
            { key: 'width', type: 'integer', value: 1080 },
            { key: 'height', type: 'integer', value: 1920 },
            { key: 'seed', type: 'integer', value: 7 },
          ],
          references: [],
        },
        references: [],
      },
    };
  const page = await studioPage(
    { create_image: [krea] },
    {
      'tools/action': () => ({ requestId: 'q', plan: { parameters: {} } }),
      'tools/execute': () => ({ id: 'j', state: 'error', error: 'rien' }),
    },
    { runs: [take('a', 1920, 1080)], project: () => 'p1' },
  );
  const { body, studio, asked, runs, restore } = page;
  // (0.6.518) The size the line « Résolution » says, and the place of it among the sizes of its « ··· ».
  const size = () => resolutionShown(body).size,
    place = () => [resolutionShown(body).at, resolutionShown(body).of],
    // The format chosen, (0.6.600) in its list under the screen.
    format = () => body.find('studio-bar-format')[0]?.value,
    sent = async () => {
      await body.find('studio-go')[0].onclick();
      await settle();
      const { width, height } = asked.findLast(([route]) => route === 'tools/action')[1].arguments;
      return [width, height];
    };
  try {
    // Asked in the Chat at 1920 × 1080: shown so among the sizes of 16:9, by its pixels (before
    // 1920 × 1088), and made so again; not the size of the list nearest to 1024 × 1024 (1344 × 768).
    assert.equal(size(), '1920 × 1080');
    assert.deepEqual(place(), [3, 7]);
    // (0.6.518) None of the named resolutions: « ··· » lit in their place.
    assert.equal(resolutionShown(body).named, '···');
    assert.equal(format(), '16:9');
    assert.deepEqual(await sent(), [1920, 1080]);
    // 1280 × 800 (16:10): no format is that, the nearest one (3:2) in place of « ··· », and its very
    // size; not the format and the size of the take before.
    runs.unshift(take('b', 1280, 800));
    studio.invalidate();
    await studio.open();
    assert.equal(size(), '1280 × 800');
    assert.equal(format(), '3:2');
    assert.deepEqual(await sent(), [1280, 800]);
    // Another format chosen: a size of its list (the nearest by its points), and nothing else in « ··· ».
    chooseFormat(body, '1:1');
    assert.equal(size(), '1024 × 1024');
    assert.equal(resolutionShown(body).of, 6);
    // Proposed by Moodix AI at 1080 × 1920, then answered: its size stays once its take is made.
    const answer = studio.propose(proposed, new AbortController().signal);
    await settle();
    assert.equal(size(), '1080 × 1920');
    await body.find('studio-go')[0].onclick();
    assert.equal(await answer, 'once');
    runs.unshift(take('c', 1080, 1920));
    await studio.settled({ record: { id: 'c' } });
    assert.equal(body.find('studio-frame-result')[0].src, '/c.png');
    assert.equal(size(), '1080 × 1920');
    assert.equal(format(), '9:16');
    assert.deepEqual(await sent(), [1080, 1920]);
    // A proposal of no format (1280 × 800) is read with the nearest one: the format in hand stayed.
    const { proposedValues } = await import('../public/studio/valeurs.mjs'),
      wide = { ...proposed.plan, parameters: { ...proposed.plan.parameters, width: 1280, height: 800 } };
    assert.deepEqual(
      ['format', 'size'].map(key => proposedValues({ ...proposed, plan: wide }, [krea])[key]),
      ['3:2', '1280x800'],
    );
  } finally {
    restore();
  }
});

test('the Prises are the project’s: the creations of its other conversations dragged into a slot become inputs', async () => {
  const scail = {
      id: 's',
      name: 'SCAIL-2',
      verb: 'replace_character',
      follows: true,
      seeded: true,
      roles: {
        source: { count: 1, media: ['video'], many: false, required: true },
        reference: { count: 1, media: ['image'], many: false, required: true },
      },
      settings: [],
    },
    runs = [
      // Made in another conversation of the project.
      {
        id: 'clip',
        conversationId: 'other',
        mediaType: 'video',
        prompt: 'une fille cueille une pomme',
        outputs: [{ originalUrl: '/clip.mp4', thumbUrl: '/clip.jpg', width: 896, height: 512 }],
      },
      { id: 'face', conversationId: 'c1', prompt: 'un joueur', outputs: [{ originalUrl: '/face.png', thumbUrl: '/face.jpg' }] },
    ];
  const page = await studioPage(
    { replace_character: [scail] },
    {
      'tools/action': () => ({ requestId: 'q', plan: { parameters: {} } }),
      'tools/execute': () => ({ id: 'j', state: 'error', error: 'rien' }),
    },
    { runs, project: () => 'p1' },
  );
  const { body, asked, notices, restore } = page;
  try {
    // Read for the whole project, with the open conversation.
    assert.ok(asked.some(([route]) => route === 'project-gallery/p1?images=0&conversation=c1'));
    page.mode('video');
    // (0.6.600) A take of the Prises of the bobine carried into a case of the panel (the Sortie before).
    const items = () => prises(page),
      slots = () => body.find('studio-slot'),
      event = { preventDefault() {}, stopPropagation() {}, dataTransfer: { files: [], setData() {} } },
      carry = (item, slot) => {
        items()[item].ondragstart(event);
        slots()[slot].ondrop(event);
      };
    // The whole project (16/11: the takes are shared in it): the clip of another conversation and
    // the image of this one.
    assert.equal(items().length, 2);
    // An image is not the video to follow; the clip is.
    carry(1, 0);
    assert.match(notices.at(-1), /attend une vidéo/);
    assert.doesNotMatch(slots()[0].className, /is-filled/);
    carry(0, 0);
    carry(1, 1);
    assert.deepEqual(
      slots().map(tile => tile.children[0].children[0]?.src),
      ['/clip.jpg', '/face.jpg'],
    );
    page.prompt().value = 'A young man picks an apple.';
    page.prompt().oninput();
    await body.find('studio-go')[0].onclick();
    await settle();
    // The clip keeps its conversation: the server finds it there.
    const [, action] = asked.findLast(([route]) => route === 'tools/action');
    assert.deepEqual(action.arguments.source, { output: 'clip', conversation: 'other' });
    assert.deepEqual(action.arguments.reference, { output: 'face' });
  } finally {
    restore();
  }
});

test('a click on an empty case opens the files of the computer, on a piece given its small window with « Changer… » and « Retirer » (0.6.204)', async () => {
  const image = {
      id: 'w',
      name: 'Image',
      roles: { source: { count: 1, media: ['image'], many: false } },
      limits: sizes,
      size: { width: 1024, height: 1024 },
      settings: [],
    },
    runs = [{ id: 'face', conversationId: 'c1', prompt: 'un joueur', outputs: [{ originalUrl: '/face.png', thumbUrl: '/face.jpg' }] }];
  const page = await studioPage({ create_image: [image] }, {}, { runs, project: () => 'p1' });
  const { body, restore } = page;
  try {
    const picker = page.page['studio-view'].children.find(child => child.tag === 'input'),
      slot = () => body.find('studio-slot')[0];
    assert.equal(picker.clicks ?? 0, 0);
    slot().find('studio-slot-pick')[0].onclick();
    assert.equal(picker.clicks, 1, 'the files of the computer, at once');
    assert.equal(picker.accept, 'image/png,image/jpeg,image/webp');
    assert.equal(body.find('studio-input-block').length, 1, 'nothing opens under the inputs');
    // (0.6.201, capture 99) The image to modify alone on the plateau, its word under it; its row named whole.
    assert.deepEqual(body.find('studio-piece-word').map(word => word.textContent), ['Image à modifier']);
    assert.deepEqual(body.find('studio-pieces').map(row => row.attributes['aria-label']), ['Image à modifier']);
    // The file chosen fills the case. (0.6.204, capture 99) A click on it opens its small window, no longer the
    // files at once: its name, what it is, and at its foot « Changer… » and « Retirer ». Nothing to set with it.
    picker.files = [{ name: 'visage.png', type: 'image/png' }];
    await picker.onchange();
    await settle();
    assert.match(slot().className, /is-filled/);
    const pane = () => body.find('studio-piece-window'),
      foot = () => pane()[0].find('studio-window-foot')[0].children,
      press = name => foot().find(part => part.children[0]?.textContent === name);
    slot().find('studio-slot-pick')[0].onclick();
    assert.deepEqual([picker.clicks, pane().length], [1, 1]);
    assert.deepEqual(pane()[0].children.map(part => part.className), ['studio-window-title', 'studio-window-foot']);
    assert.deepEqual([pane()[0].children[0].textContent, foot()[0].textContent], ['Image à modifier', '#ref1 · visage.png']);
    assert.deepEqual(foot().slice(1).map(part => [part.children[0].textContent, part.disabled, part.title]), [
      ['Changer…', false, undefined],
      ['Retirer', undefined, undefined],
    ]);
    // « Changer… »: the files of the computer for this case, its window closed.
    press('Changer…').onclick();
    assert.deepEqual([picker.clicks, picker.accept], [2, 'image/png,image/jpeg,image/webp']);
    page.studio.render();
    assert.equal(pane().length, 0);
    picker.files = [{ name: 'autre.png', type: 'image/png' }];
    await picker.onchange();
    await settle();
    assert.equal(slot().children[0].children[0].src, '/preview/autre.png');
    // A take of the project carried into the case (0.6.600: from the Prises) says its number at the foot of its window.
    const carried = { preventDefault() {}, stopPropagation() {}, dataTransfer: { files: [], setData() {} } };
    prises(page)[0].ondragstart(carried);
    slot().ondrop(carried);
    slot().find('studio-slot-pick')[0].onclick();
    assert.equal(foot()[0].textContent, 'PRISE 1 · IMAGE');
    // « Retirer »: the case empty again, its window gone with it.
    press('Retirer').onclick();
    assert.deepEqual([/is-filled/.test(slot().className), pane().length], [false, 0]);
    // Its × takes it back the same way, its window open or not.
    picker.files = [{ name: 'visage.png', type: 'image/png' }];
    slot().find('studio-slot-pick')[0].onclick();
    await picker.onchange();
    await settle();
    slot().find('studio-slot-pick')[0].onclick();
    assert.equal(pane().length, 1);
    slot().find('studio-slot-remove')[0].onclick();
    assert.deepEqual([/is-filled/.test(slot().className), pane().length], [false, 0]);
    // Given again: no window left open from before.
    slot().find('studio-slot-pick')[0].onclick();
    await picker.onchange();
    await settle();
    assert.deepEqual([/is-filled/.test(slot().className), pane().length], [true, 0]);
  } finally {
    restore();
  }
});

// (0.6.600) The round buttons « Prolonger » and « Animer » on the pictures of the Sortie, and its button that chose the
// kind shown, are gone with it: a tile of the Prises holds no button (its actions in its menu, takeMenu), their kinds
// chosen by « Tout ⌄ » of the Prises (public/montage.mjs, tests/montage-ui.mjs).

// ------------------------------------------------------------------ a creation looked at on the screen (16/11)
const lookModels = () => {
  const krea = {
      id: 'k',
      name: 'Krea 2',
      family: 'krea2',
      seeded: true,
      direct: true,
      roles: { source: { count: 1, media: ['image'] } },
      inputs: { img2img: 'source' },
      limits: sizes,
      size: { width: 1024, height: 1024 },
      settings: [{ key: 'steps', type: 'number', min: 1, max: 50, default: 8 }],
    },
    clip = {
      id: 'v',
      name: 'Clip',
      family: 'ltx25',
      seeded: true,
      direct: true,
      roles: { start_image: { count: 1, media: ['image'] } },
      inputs: { start_image: 'start_image' },
      limits: sizes,
      size: { width: 768, height: 448 },
      lengths: { seconds: [121 / 24, 193 / 24], standard: 121 / 24 },
      settings: [],
    };
  const sound = { id: 's', name: 'Bruitages', roles: {}, settings: [{ key: 'seconds', type: 'number', min: 1, max: 30, default: 10 }] };
  return { create_image: [krea], create_video: [clip], create_audio: [sound] };
};
const lookRuns = () => [
  {
    id: 'film',
    conversationId: 'c2',
    mediaType: 'video',
    workflowId: 'v',
    workflowName: 'Clip',
    prompt: 'un renard court dans la neige',
    parameters: { width: 1344, height: 768, frames: 193, fps: 24, seed: 777, references: [{ role: 'start_image', output_id: 'fox' }] },
    outputs: [{ originalUrl: '/film.mp4', thumbUrl: '/film.jpg', take: 9 }],
  },
  {
    id: 'fox',
    conversationId: 'c1',
    workflowId: 'k',
    workflowName: 'Krea 2',
    prompt: 'un renard',
    parameters: { width: 768, height: 1344, steps: 20, seed: 4242 },
    outputs: [{ originalUrl: '/fox.png', thumbUrl: '/fox.jpg', take: 3 }],
  },
];
const dropOn = (page, transfer) =>
  page.body.find('studio-stage')[0].ondrop({ preventDefault() {}, stopPropagation() {}, dataTransfer: transfer });
const seedOf = async page => {
  await page.body.find('studio-go')[0].onclick();
  await settle();
  return page.asked.findLast(([route]) => route === 'tools/action')[1].arguments;
};
const lookRoutes = {
  'tools/action': () => ({ requestId: 'q', plan: { parameters: {} } }),
  'tools/execute': () => ({ id: 'j', state: 'error', error: 'rien' }),
};

test('a take dropped on the screen is shown there with all that made it but its seed (« Plus de réglages » left closed, 0.6.206); « Revenir » gives the Studio back', async () => {
  const page = await studioPage(lookModels(), lookRoutes, { runs: lookRuns(), project: () => 'p1' });
  const { body, studio, restore } = page;
  const back = () => body.find('studio-look-back')[0],
    onScreen = () => screenOf(body.find('studio-frame-result')[0])?.src ?? null,
    slots = () => body.find('studio-slot').map(tile => tile.children[0].children[0]?.src ?? null);
  try {
    // The conversation « c1 »: its image on the screen, its settings (not its seed: it was drawn).
    assert.equal(body.dataset.mode, 'image');
    assert.equal(onScreen(), '/fox.png');
    assert.equal(back(), undefined, 'nothing looked at: no way back');
    page.prompt().value = 'mon idée en cours';
    page.prompt().oninput();
    assert.equal(body.find('studio-rare')[0].hidden, true);
    // The clip of another conversation of the project, dragged from the Prises (0.6.600, the Sortie before) to the
    // screen.
    const transfer = { files: [], types: [], setData() {} };
    priseOf(page, 'film').ondragstart({ dataTransfer: transfer });
    const stage = body.find('studio-stage')[0],
      over = { preventDefault: () => (over.taken = true), dataTransfer: transfer };
    stage.ondragover(over);
    assert.equal(over.taken, true, 'the screen takes it');
    dropOn(page, transfer);
    // Its kind is open, it is on the screen, and the Studio is as it was to make it.
    assert.equal(body.dataset.mode, 'video');
    assert.equal(onScreen(), '/film.mp4');
    assert.equal(page.prompt().value, 'un renard court dans la neige');
    // (Pas de place « Fin » : son modèle n'en prend pas.)
    assert.deepEqual(slots(), ['/fox.jpg'], 'its start image back');
    // (0.6.206) « Plus de réglages » is not opened for it any more: a window now, it would hide the take
    // looked at. Its seed is not taken back.
    assert.equal(body.find('studio-rare')[0].hidden, true, '« Plus de réglages » left closed');
    assert.equal(body.find('studio-seed')[0].children[1].value, '', 'jamais le seed d’une prise (Léo, 22/12)');
    // The actions of that take, on the bar under the screen.
    assert.ok(body.find('output-actions')[0].children.length > 0);
    let args = await seedOf(page);
    assert.deepEqual([args.width, args.height, args.seed], [1344, 768, undefined], 'tout sauf son seed');
    assert.ok(Math.abs(args.duration - 193 / 24) < 1e-9);
    // « Revenir », (0.6.600) its icon on the line of the model, its words in its bubble: the clip leaves, the Studio is
    // as before.
    assert.deepEqual(
      [back().children.at(-1).glyph, back().attributes['aria-label']],
      ['undo', 'Revenir à mes réglages : retirer ce média de l’écran'],
    );
    assert.match(back().title, /remettre vos réglages d’avant/);
    back().onclick();
    assert.equal(body.dataset.mode, 'image');
    assert.equal(onScreen(), '/fox.png');
    assert.equal(page.prompt().value, 'mon idée en cours');
    assert.equal(body.find('studio-rare')[0].hidden, true);
    assert.equal(back(), undefined);
    args = await seedOf(page);
    assert.deepEqual([args.width, args.height, args.steps, args.seed], [768, 1344, 20, undefined]);
    // « Afficher dans le Studio », from the chat: the same.
    studio.show(lookRuns()[0]);
    assert.equal(body.dataset.mode, 'video');
    assert.equal(page.prompt().value, 'un renard court dans la neige');
    assert.ok(back());
    // Looked at twice in a row: « Revenir » still leads to the Studio of before the first.
    studio.show(lookRuns()[1]);
    assert.equal(page.prompt().value, 'un renard');
    assert.equal((await seedOf(page)).seed, undefined);
    back().onclick();
    assert.equal(page.prompt().value, 'mon idée en cours');
    // An image of a case is not a creation to look at: the screen leaves it.
    const slotDrag = { preventDefault: () => (slotDrag.taken = true), dataTransfer: { types: [], files: [] } };
    body.find('studio-stage')[0].ondragover(slotDrag);
    assert.equal(slotDrag.taken, undefined);
  } finally {
    restore();
  }
});

test('a file dropped on the screen: one Moodix made says what made it, whatever its name; one from elsewhere changes no setting', async () => {
  const { boiteMp4, morceauPng } = await import('./fixtures/fiche.mjs');
  const be = value => {
      const bytes = Buffer.alloc(4);
      bytes.writeUInt32BE(value);
      return bytes;
    },
    box = (type, data) => Buffer.concat([be(8 + data.length), Buffer.from(type, 'ascii'), data]),
    film = Buffer.concat([box('ftyp', Buffer.from('isomiso2', 'latin1')), box('mdat', Buffer.alloc(32))]),
    signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    picture = sheet => Buffer.concat([signature, box2('IHDR', Buffer.alloc(13)), ...(sheet ? [morceauPng(sheet)] : []), box2('IEND', Buffer.alloc(0))]),
    box2 = (type, data) => Buffer.concat([be(data.length), Buffer.from(type, 'ascii'), data, be(0)]),
    file = (bytes, name, type) => new File([bytes], name, { type });
  const page = await studioPage(lookModels(), lookRoutes, { runs: lookRuns(), project: () => 'p1' });
  const { body, notices, restore } = page;
  const back = () => body.find('studio-look-back')[0],
    onScreen = () => screenOf(body.find('studio-frame-result')[0])?.src ?? null,
    drop = async dropped => {
      dropOn(page, { files: [dropped], types: ['Files'] });
      await settle();
    };
  try {
    page.prompt().value = 'mon idée en cours';
    page.prompt().oninput();
    // A clip of this project, renamed on the disk: its sheet names it; it is that take.
    await drop(file(Buffer.concat([film, boiteMp4({ moodix: 1, id: 'film', mediaType: 'video' })]), 'vacances (1).mp4', 'video/mp4'));
    assert.equal(body.dataset.mode, 'video');
    assert.equal(onScreen(), '/film.mp4', 'the take itself, not a copy of the file');
    assert.equal(page.prompt().value, 'un renard court dans la neige');
    assert.equal((await seedOf(page)).seed, undefined);
    back().onclick();
    // An image Moodix made elsewhere (another project, another computer): kept as a reference of the
    // project, shown from there, with what its sheet says made it.
    const elsewhere = { moodix: 1, id: 'ailleurs', mediaType: 'image', workflowId: 'k', workflowName: 'Krea 2', prompt: 'un phare', parameters: { width: 1344, height: 768, steps: 30, seed: 99 } };
    await drop(file(picture(elsewhere), 'phare.png', 'image/png'));
    assert.equal(body.dataset.mode, 'image');
    assert.equal(onScreen(), '/preview/phare.png');
    assert.equal(page.prompt().value, 'un phare');
    assert.equal(body.find('studio-rare')[0].hidden, true);
    let made = await seedOf(page);
    assert.deepEqual([made.width, made.height, made.steps, made.seed], [1344, 768, 30, undefined], 'jamais son seed');
    // Its actions take it as a reference of the project.
    assert.ok(body.find('output-actions')[0].children.length > 0);
    back().onclick();
    assert.equal(page.prompt().value, 'mon idée en cours');
    // Made with a model this installation does not have: said, the settings untouched.
    await drop(file(picture({ ...elsewhere, workflowId: 'inconnu', workflowName: 'Flux 3' }), 'flux.png', 'image/png'));
    assert.equal(page.prompt().value, 'mon idée en cours');
    assert.equal(body.find('studio-error')[0].textContent, 'Créé avec Flux 3, qui n’est pas disponible ici : vos réglages sont restés tels quels.');
    back().onclick();
    // A photo from elsewhere: on the screen, and nothing of the settings changes.
    await drop(file(picture(null), 'photo.png', 'image/png'));
    assert.equal(onScreen(), '/preview/photo.png');
    assert.equal(page.prompt().value, 'mon idée en cours');
    assert.equal(body.find('studio-rare')[0].hidden, true);
    assert.equal(body.find('studio-error').length, 0);
    made = await seedOf(page);
    assert.deepEqual([made.steps, made.seed], [20, undefined], 'the settings of before');
    assert.ok(back());
    back().onclick();
    assert.equal(onScreen(), '/fox.png');
    // A sound: its kind opens, it plays from the file itself; no action on a sound.
    const made0 = [],
      given = [],
      urls = { create: URL.createObjectURL, revoke: URL.revokeObjectURL };
    URL.createObjectURL = blob => (made0.push(blob), 'blob:son');
    URL.revokeObjectURL = address => given.push(address);
    try {
      await drop(file(Buffer.from('RIFF\x24\0\0\0WAVEfmt ', 'latin1'), 'pluie.wav', 'audio/wav'));
      assert.equal(body.dataset.mode, 'audio');
      back().onclick();
      assert.deepEqual(given, ['blob:son'], 'the address of the file given back');
    } finally {
      URL.createObjectURL = urls.create;
      URL.revokeObjectURL = urls.revoke;
    }
    // Neither an image, a clip nor a sound: said, nothing changes.
    await drop(file(Buffer.from('%PDF-1.7'), 'notes.pdf', 'application/pdf'));
    assert.match(notices.at(-1), /ni une image, ni une vidéo, ni un son/);
    assert.equal(back(), undefined);
  } finally {
    restore();
  }
  // A kind no model makes here has no screen to open: said, nothing changes, nothing is kept.
  const { create_image } = lookModels(),
    alone = await studioPage({ create_image }, lookRoutes, { runs: [lookRuns()[1]], project: () => 'p1' });
  try {
    dropOn(alone, { files: [file(Buffer.from('RIFF\x24\0\0\0WAVEfmt ', 'latin1'), 'pluie.wav', 'audio/wav')], types: ['Files'] });
    await settle();
    assert.equal(alone.notices.at(-1), 'Aucun modèle de son n’est prêt : ce média ne peut pas être montré dans le Studio.');
    assert.equal(alone.body.dataset.mode, 'image');
    assert.equal(alone.body.find('studio-look-back').length, 0);
  } finally {
    alone.restore();
  }
});

// (0.6.600) The reading under the screen (mediaTransport) listens to the clip beside the handler screenMedia gave it:
// the shape of a clip read (--media-ratio) and its size (measuredOnScreen) are taken once its file is read.
test('(0.6.600) the shape of a clip on the screen is taken from the clip once it is read', async () => {
  // That shape is said by the Studio: from the record at once, from the picture once it is read.
  const video = { id: 'v', name: 'Clip', roles: {}, limits: sizes, size: { width: 768, height: 448 }, settings: [] },
    clip = { id: 'c', mediaType: 'video', prompt: 'un renard', outputs: [{ originalUrl: '/clip.mp4' }], parameters: { width: 768, height: 448, frames: 121, fps: 24 } };
  const page = await studioPage({ create_video: [video] }, {}, { runs: [clip] });
  try {
    // (A clip: its box takes the shape, read from the clip in it, 0.6.97.)
    const [box] = page.body.find('studio-frame-result'),
      shown = screenOf(box),
      said = [];
    box.style.setProperty = (name, value) => said.push([name, value]);
    shown.videoWidth = 1024;
    shown.videoHeight = 1024;
    shown.onloadedmetadata();
    assert.deepEqual(said, [['--media-ratio', '1.0000']]);
  } finally {
    page.restore();
  }
});

test('Moodix AI continues a clip of the disk (« #ref1 »): the Studio shows that clip being continued, not the empty cases of a new video', async () => {
  // As the application describes them: a new video with LTX 2.5 takes a start, an end and references;
  // a continuation takes its clip alone.
  const create = {
      id: 'ltx',
      name: 'LTX 2.5',
      verb: 'create_video',
      roles: { start_image: { count: 1, media: ['image'] }, end_image: { count: 1, media: ['image'] }, reference: { count: 2, media: ['image'], many: true } },
      exclusive: [['source'], ['reference']],
      limits: sizes,
      size: { width: 768, height: 448 },
      stages: true,
      seeded: true,
      lengths: { seconds: [121 / 24, 145 / 24], standard: 121 / 24 },
      settings: [],
    },
    extend = {
      ...create,
      verb: 'extend_video',
      roles: { source: { count: 1, media: ['video'], many: false, required: true }, reference: { count: 0, media: [], many: true } },
      lengths: { seconds: [4, 5, 6], standard: 5 },
    },
    view = { id: '5126b40d', name: 'view.mp4', label: '#ref1', width: 1152, height: 2048, originalUrl: '/media/view/original', previewUrl: '/media/view/preview' },
    request = {
      requestId: 'q1',
      approvalToken: 't1',
      tool: 'extend_video',
      mediaType: 'video',
      workflowName: 'LTX 2.5',
      resolution: { width: 1152, height: 2048 },
      call: { id: 'call1', type: 'function', function: { name: 'extend_video', arguments: '{}' } },
      plan: {
        prompt: 'The video ends with a cut to a distant staircase climbing through clouds.',
        stage: 'draft',
        parameters: { width: 1152, height: 2048, frames: 129, fps: 24, seed: 5936987926593958, overlap_frames: 9 },
        editable: { prompt: true, stages: [], parameters: [{ key: 'frames', type: 'integer', value: 129 }], references: [[]] },
        references: [{ input: 'source', role: 'source_video', as: 'source', resource_id: '5126b40d', label: '#ref1 · view.mp4', roleLabel: 'Vidéo à prolonger' }],
        loras: [],
      },
    };
  const page = await studioPage(
    { create_video: [create], extend_video: [extend] },
    {},
    { runs: [], targets: true, resource: id => (id === view.id ? view : null) },
  );
  const { body, studio, restore } = page;
  try {
    const answer = studio.propose(structuredClone(request), new AbortController().signal);
    await until(setAndWaiting(page));
    assert.equal(body.dataset.mode, 'video');
    // The clip continued is named, and on the screen: it is not a take of the Sortie. (0.6.198) A video
    // without a number of take: « Suite de la vidéo » (« Suite du clip » before). (0.6.207) On its piece, the
    // first of the plateau, and in the window of that piece.
    assert.deepEqual(prolonged(body), ['À prolonger · view.mp4']);
    assert.equal(prolongWindow(body).about, 'Suite de la vidéo : view.mp4');
    const shown = screenOf(body.find('studio-frame-result')[0]);
    assert.deepEqual([shown.tag, shown.src, shown.poster], ['video', '/media/view/original', '/media/view/preview']);
    assert.equal(body.find('studio-go-label')[0].textContent, 'Créer');
    // The clip replaces the start slot, and the unsupported end stays visible and disabled.
    const titles = body.find('studio-piece-word').map(title => title.textContent);
    assert.deepEqual(body.find('studio-slot').map(tile => tile.dataset.slot), ['source-0']);
    assert.deepEqual(titles, ['À prolonger']);
    assert.equal(page.prompt().value, request.plan.prompt);
    // (0.6.113) A continuation the user did not want (« modifie cette prise », 19/11): no format to
    // choose in it, and no way out but « Refuser ». « Nouvelle vidéo », (0.6.207) at the foot of the window
    // of the clip, refuses it and leaves its prompt for a new video, whose format is the user's to set.
    // No « Retirer » nor × there: its clip is that of Moodix AI.
    // (0.6.518) Shown greyed, why in their bubble (maquette « format et résolution », capture 4a): they went before.
    // (0.6.600) In their lists under the screen.
    const [format] = body.find('studio-bar-format'),
      [size] = body.find('studio-bar-size');
    assert.deepEqual([format.disabled, size.disabled], [true, true], 'a continuation has the format of its clip');
    assert.match(format.title, /^Une suite garde le format et la taille de sa vidéo/);
    assert.equal(size.title, format.title);
    assert.deepEqual([prolongWindow(body).ways, body.find('studio-prolong')[0].find('studio-slot-remove').length], [['Retirer'], 1]);
    // Taken away: a new video, the proposal still there to make with what is on the screen.
    prolongWindow(body).way('Retirer').onclick();
    assert.deepEqual(prolonged(body), []);
    assert.equal(body.find('studio-go-label')[0].textContent, 'Créer');
    assert.equal(page.prompt().value, request.plan.prompt, 'its prompt stays');
    assert.equal(body.find('studio-bar-format')[0].disabled, false, 'the format can be chosen again');
    assert.equal(studio.proposing(), true);
    studio.decline();
    assert.equal(await answer, 'deny');
  } finally {
    restore();
  }
});

test('a proposal without images shows empty cases: an image left there by the user is not part of what will be made', async () => {
  const recorded = await recordedProposal(),
    { tools, runs } = replayStudio();
  // The same proposal, with no image at all.
  const request = structuredClone(recorded.request);
  request.plan.references = [];
  request.plan.editable.references = [];
  const page = await studioPage(tools, {}, { runs, targets: true });
  const { body, studio, restore } = page;
  const filled = () => body.find('studio-slot').filter(tile => tile.className.includes('is-filled')).map(tile => tile.dataset.slot);
  try {
    // The user had put the take of the project as a start image, by hand.
    page.mode('video');
    const event = { preventDefault() {}, stopPropagation() {}, dataTransfer: { files: [], types: [], setData() {} } };
    prises(page)[0].ondragstart(event);
    body.find('studio-slot')[0].ondrop(event);
    assert.equal(filled().length, 1);
    const answer = studio.propose(request, new AbortController().signal);
    await until(setAndWaiting(page));
    assert.deepEqual(filled(), [], 'nothing shown that the proposal does not use');
    assert.equal(litOf(page).some(key => key.startsWith('slot:')), false);
    studio.decline();
    assert.equal(await answer, 'deny');
  } finally {
    restore();
  }
});

test('a clip of the disk is continued with the model chosen in the Studio, which is said to the server', async () => {
  const roles = { source: { count: 1, media: ['video'], many: false, required: true }, reference: { count: 0, media: [], many: true } },
    lengths = { seconds: [4, 5, 6], standard: 5 },
    base = { limits: sizes, size: { width: 768, height: 448 }, seeded: true, settings: [], lengths },
    create = [
      { ...base, id: 'h3', name: 'MiniMax H3 Omni', verb: 'create_video', roles: {} },
      { ...base, id: 'ltx', name: 'LTX 2.5', verb: 'create_video', roles: {} },
    ],
    extend = create.map(model => ({ ...model, verb: 'extend_video', roles }));
  const page = await studioPage(
    { create_video: create, extend_video: extend },
    {
      'tools/actions': () => ({ extend_video: ['video'] }),
      'tools/action': () => ({ requestId: 'q', plan: { parameters: {} } }),
      'tools/execute': () => ({ id: 'j', state: 'error', error: 'rien' }),
    },
    { runs: [], project: () => 'p1' },
  );
  const { body, asked, restore } = page;
  try {
    // A video of the computer dropped on the screen: kept as a reference of the project.
    const film = Buffer.concat([Buffer.from([0, 0, 0, 16]), Buffer.from('ftypisomiso2'), Buffer.from([0, 0, 0, 12]), Buffer.from('mdat'), Buffer.alloc(4)]);
    page.mode('video');
    body.find('studio-stage')[0].ondrop({ preventDefault() {}, stopPropagation() {}, dataTransfer: { files: [new File([film], 'view.mp4', { type: 'video/mp4' })], types: ['Files'] } });
    await settle();
    assert.equal(screenOf(body.find('studio-frame-result')[0]).src, '/preview/view.mp4');
    // « Prolonger », on the bar of the screen.
    await settle();
    const extendIt = body.find('output-action-extend')[0];
    assert.ok(extendIt, 'the action is offered for a clip of the disk');
    extendIt.onclick();
    assert.deepEqual(prolonged(body), ['À prolonger · view.mp4']);
    assert.equal(prolongWindow(body).about, 'Suite de la vidéo : view.mp4');
    assert.equal(body.find('studio-go-label')[0].textContent, 'Créer');
    // No model made this clip: the list of the models that can continue one, to choose from.
    const [model] = body.find('studio-model-pick');
    assert.ok(model, 'the model is chosen');
    model.value = 'ltx';
    model.onchange();
    page.prompt().value = 'La caméra recule et découvre la vallée.';
    page.prompt().oninput();
    await body.find('studio-go')[0].onclick();
    await settle();
    const [, action] = asked.findLast(([route]) => route === 'tools/action');
    assert.equal(action.name, 'extend_video');
    assert.deepEqual(action.arguments.source, { resource: 'r1' });
    assert.equal(action.arguments.workflow, 'ltx', 'the model chosen, not the first of the list');
  } finally {
    restore();
  }
  // A clip made here keeps the model that made it: not chosen, not named (the server knows it).
  const made = { id: 'c', mediaType: 'video', workflowId: 'ltx', prompt: 'un renard', outputs: [{ originalUrl: '/c.mp4', thumbUrl: '/c.jpg' }] };
  const own = await studioPage(
    { create_video: create, extend_video: extend },
    { 'tools/action': () => ({ requestId: 'q', plan: { parameters: {} } }), 'tools/execute': () => ({ id: 'j', state: 'error', error: 'rien' }) },
    { runs: [made] },
  );
  try {
    prolonger(own, 'c').onclick();
    assert.equal(prolonged(own.body).length, 1);
    assert.equal(own.body.find('studio-model-pick').length, 0);
    own.prompt().value = 'Il saute.';
    own.prompt().oninput();
    await own.body.find('studio-go')[0].onclick();
    await settle();
    const [, action] = own.asked.findLast(([route]) => route === 'tools/action');
    assert.deepEqual([action.arguments.source, action.arguments.workflow], [{ output: 'c' }, undefined]);
  } finally {
    own.restore();
  }
});

test('what a proposal of Moodix AI says of itself is read in the Studio, at the head of its column, while it waits', async () => {
  const recorded = await recordedProposal(),
    { tools, runs } = replayStudio();
  const request = structuredClone(recorded.request),
    note = '#ref2 n’est pas transmise : LTX 2.5 ne prend pas d’image pour la suite d’une vidéo. Le générateur ne la verra pas, seul le prompt peut la décrire.';
  request.notes = [note, 'Durée ajoutée : 10 s → 8 s, la plus proche que LTX 2.5 permet.'];
  const page = await studioPage(tools, {}, { runs, targets: true });
  const { body, studio, restore } = page;
  const notes = () => body.find('studio-proposal-note').map(line => line.textContent);
  try {
    assert.deepEqual(notes(), [], 'nothing to say without a proposal');
    const answer = studio.propose(request, new AbortController().signal);
    await until(setAndWaiting(page));
    assert.deepEqual(notes(), request.notes);
    // In the column of the inputs, before the prompt: read without scrolling it.
    const [write] = body.find('studio-write')[0].find('studio-block-body'),
      at = name => write.children.findIndex(child => String(child.className).includes(name));
    assert.ok(at('studio-proposal-note') >= 0 && at('studio-proposal-note') < at('studio-prompt-field'), 'above the prompt');
    studio.decline();
    assert.equal(await answer, 'deny');
    assert.deepEqual(notes(), [], 'gone with the proposal');
  } finally {
    restore();
  }
});

// (0.6.547) « trop de texte, c'est chiant »: a note of a few words, the rest in the bubble under the pointer.
test('a note of a proposal says its few words in the Studio and the rest under the pointer', async () => {
  const recorded = await recordedProposal(),
    { tools, runs } = replayStudio();
  const request = structuredClone(recorded.request),
    kept = 'Prompt de Moodix AI : à relire.',
    why =
      'Gardé tel que Moodix AI l’a écrit (le modèle de chat ne voit pas les images) : ' +
      'il doit décrire ce que la vidéo montre.';
  request.notes = [kept, 'Durée ajoutée : 10 s → 8 s, la plus proche que LTX 2.5 permet.'];
  request.noteTips = { [kept]: why };
  const page = await studioPage(tools, {}, { runs, targets: true });
  const { body, studio, restore } = page;
  try {
    const answer = studio.propose(request, new AbortController().signal);
    await until(setAndWaiting(page));
    const lines = body.find('studio-proposal-note');
    assert.deepEqual(
      lines.map(line => [line.textContent, line.dataset.tip]),
      [[kept, why], [request.notes[1], undefined]],
    );
    studio.decline();
    assert.equal(await answer, 'deny');
  } finally {
    restore();
  }
});

/**
 * What the head of the screen says of a proposal (studio-explain.mjs): who, then what (its non-breaking
 * spaces read as spaces); null without one.
 */
const explained = body => {
  const [line] = body.find('studio-screen')[0]?.find('studio-explain') ?? [];
  return line
    ? [line.find('studio-explain-who')[0].textContent, line.find('studio-explain-said')[0].textContent.replace(/ /g, ' ')]
    : null;
};

test('(0.6.540) the summary of Moodix AI stands in the middle of the screen until its take is made', async () => {
  // In the Chat its words come over the card; in the Studio the settings moved under a long prompt,
  // and nothing said what was meant unless the chat of the Agent was opened again.
  const recorded = await recordedProposal(),
    { tools, runs } = replayStudio();
  // An image model too: the Studio opens in Image with its screen, then goes to Vidéo for the proposal.
  tools.create_image = [{ id: 'k', name: 'Krea 2', roles: {}, limits: sizes, size: { width: 1024, height: 1024 }, settings: [] }];
  const page = await studioPage(tools, {}, { runs, targets: true });
  const { body, studio, restore } = page;
  try {
    assert.equal(explained(body), null, 'nothing to say without a proposal');
    let answer = studio.propose(structuredClone(recorded.request), new AbortController().signal, { said: recorded.content });
    await until(setAndWaiting(page));
    // Its first sentence (the mock-up of 1/12: one sentence), as French sets it: « : » never alone on a line.
    const first = 'Je règle le Studio : LTX 2.5, le portrait en image de début, 6 secondes en 9:16.';
    assert.deepEqual(explained(body), ['Moodix AI', first]);
    assert.match(body.find('studio-explain-said')[0].textContent, /Studio : LTX 2\.5/);
    // (16/12) In the middle of the screen, without « ‹ Chat »: the bar goes there.
    assert.equal(body.find('studio-explain-back').length, 0);
    assert.equal(body.find('studio-screen')[0].find('studio-explain').length, 1);
    assert.equal(body.find('studio-progress')[0].hidden, true);
    // Refused: it goes with the proposal.
    studio.decline();
    assert.equal(await answer, 'deny');
    assert.equal(explained(body), null);

    // Another proposal says its own words; a word of Markdown is read as plain text, its list left out.
    answer = studio.propose(structuredClone(recorded.request), new AbortController().signal, {
      said: '**Plan fixe** de 6 s : la neige tombe, elle lève la tête.\n\n- la neige ;\n- la tête.',
    });
    await until(setAndWaiting(page));
    const words = 'Plan fixe de 6 s : la neige tombe, elle lève la tête.';
    assert.deepEqual(explained(body), ['Moodix AI', words]);
    // Its words cut on their two lines: whole in its bubble, nothing to unfold.
    const [line] = body.find('studio-explain-text');
    assert.equal(line.dataset.tip, undefined, 'nothing cut, no bubble');
    Object.assign(line, { scrollHeight: 120, clientHeight: 38 });
    studio.render();
    assert.equal(line.dataset.tip.replace(/ /g, ' '), words);
    assert.equal(body.find('studio-explain-text')[0], line, 'the same line from one drawing to the next');
    // « Générer »: it stays while its take is made, with the light (the mock-up, a2), in the place of the step.
    await body.find('studio-go')[0].onclick();
    assert.equal(await answer, 'once');
    assert.deepEqual(explained(body), ['Moodix AI', words]);
    assert.equal(body.find('studio-progress')[0].hidden, true);
    // Made: it goes with the light.
    const record = {
      id: 'r1',
      conversationId: 'c1',
      mediaType: 'video',
      workflowId: 'ltx',
      workflowName: 'LTX 2.5',
      prompt: 'neige',
      parameters: {},
      outputs: [{ originalUrl: '/r1.mp4', thumbUrl: '/r1.jpg', take: 9 }],
    };
    await studio.settled({ record });
    assert.equal(explained(body), null);
    assert.equal(litOf(page).length, 0);
  } finally {
    restore();
  }
});

test('(0.6.551) « vas-y » to the proposal that waits is its « Générer »; nothing waits, nothing goes', async () => {
  const recorded = await recordedProposal(),
    { tools, runs } = replayStudio();
  const page = await studioPage(tools, {}, { runs, targets: true });
  try {
    assert.deepEqual(await page.studio.go(), { gone: true });
    const answer = page.studio.propose(structuredClone(recorded.request), new AbortController().signal);
    await until(setAndWaiting(page));
    assert.deepEqual(await page.studio.go(), { went: true });
    assert.equal(await answer, 'once');
    assert.deepEqual(await page.studio.go(), { gone: true });
  } finally {
    page.restore();
  }
});

test('(0.6.558) « vas-y » said before the proposal is set waits for it, never past « Générer » greyed', async () => {
  // (Relecture B3) Said at once, it found no values yet: false, and the Chat declined the proposal. Set, it went
  // past what greys « Générer » (its model not ready here).
  const recorded = await recordedProposal(),
    { tools, runs } = replayStudio();
  const page = await studioPage(tools, {}, { runs, targets: true });
  try {
    const answer = page.studio.propose(structuredClone(recorded.request), new AbortController().signal),
      early = page.studio.go();
    assert.equal(page.studio.asking(), false);
    assert.deepEqual(await early, { went: true });
    assert.equal(await answer, 'once');
  } finally {
    page.restore();
  }
  const greyed = replayStudio();
  for (const workflow of greyed.tools.create_video)
    workflow.unavailable = 'Ce modèle n’est pas prêt sur cet ordinateur.';
  const held = await studioPage(greyed.tools, {}, { runs: greyed.runs, targets: true });
  try {
    let answered = false;
    void held.studio
      .propose(structuredClone(recorded.request), new AbortController().signal)
      .then(() => (answered = true), () => (answered = true));
    assert.deepEqual(await held.studio.go(), { why: 'Ce modèle n’est pas prêt sur cet ordinateur.' });
    await new Promise(resolve => setTimeout(resolve, 20));
    assert.equal(answered, false, 'it still waits for « Générer »');
    assert.equal(held.studio.proposing(), true);
  } finally {
    held.restore();
  }
});

test('(0.6.558) under a proposal of Moodix AI, no relief is made for its image: its video is made without a guide', async () => {
  // (Relecture B6) Lit under a proposal of LTX 2.5: its scene was made, but « Générer » makes the video without it.
  const recorded = await recordedProposal(),
    { tools, runs } = replayStudio();
  Object.assign(tools.create_video[1], { family: 'ltx25', camera: true });
  const page = await studioPage(tools, {}, { runs, targets: true });
  try {
    const answer = page.studio.propose(structuredClone(recorded.request), new AbortController().signal);
    await until(setAndWaiting(page));
    assert.equal(page.table(), undefined);
    assert.equal(page.asked.some(([route]) => route === 'studio/scene'), false);
    page.studio.decline();
    assert.equal(await answer, 'deny');
  } finally {
    page.restore();
  }
});

test('(0.6.554) a creation by hand after a proposal stopped: the summary and the light of Moodix AI go', async () => {
  // (Review of 1/12, point 1) Stopped, they stay (the mock-up, c4); the user then wrote a prompt of their own and
  // pressed « Générer »: during their creation the head of the screen still said the summary of Moodix AI, and
  // « Arrêter » its word, for good if it failed.
  const image = { id: 'w', name: 'Image', roles: {}, limits: sizes, direct: true, size: { width: 1024, height: 1024 },
    settings: [], seeded: true };
  let finish;
  const page = await studioPage(
    { create_image: [image] },
    {
      'tools/action': () => ({ requestId: 'q2', plan: { parameters: {} } }),
      'tools/execute': () => ({ id: 'j', state: 'running', progress: 'Génération…' }),
      'tools/job': () => new Promise(resolve => (finish = () => resolve({ id: 'j', state: 'error', error: 'rien' }))),
    },
    { runs: [] },
  );
  try {
    const prompt = 'Un chat roux dort sur un toit de Paris.',
      args = JSON.stringify({ prompt, intention: 'Un chat roux sur un toit.' });
    const request = {
      requestId: 'q',
      approvalToken: 't',
      tool: 'create_image',
      autoAllow: true,
      workflowName: 'Image',
      args: { workflow_id: 'w' },
      call: { id: 'call', type: 'function', function: { name: 'create_image', arguments: args } },
      plan: { prompt, parameters: { prompt, width: 1024, height: 1024, seed: 3 },
        editable: { prompt: true, parameters: [] }, references: [] },
    };
    assert.equal(await page.studio.propose(request, new AbortController().signal), 'auto');
    await page.studio.settled({ record: null, error: 'Génération arrêtée.' });
    const said = () => page.body.find('studio-explain-said')[0]?.textContent ?? '';
    assert.match(said(), /chat roux/, 'stopped: its summary stays');
    page.prompt().value = 'Un phare dans la tempête.';
    page.prompt().oninput();
    const made = page.body.find('studio-go')[0].onclick();
    for (let tries = 0; !finish && tries < 120; tries++) await settle();
    assert.ok(finish, 'the creation by hand began');
    assert.doesNotMatch(said(), /chat roux/, 'the summary of the proposal no longer heads the screen');
    assert.equal(litOf(page).length, 0, 'nothing lit');
    finish();
    await made;
  } finally {
    page.restore();
  }
});

test('(0.6.554) a proposal held by the server after « Générer » waits on screen for « Générer » again', async () => {
  // (Review of 1/12, point 5) A setting changed between the proposal and its start: the server holds it (409,
  // `held`), the page proposes it again. The Studio still said « Préparation… » of the
  // first « Générer », which answered nothing any more.
  const recorded = await recordedProposal(),
    { tools, runs } = replayStudio();
  const page = await studioPage(tools, {}, { runs, targets: true });
  const { body, studio, restore } = page;
  try {
    const first = studio.propose(structuredClone(recorded.request), new AbortController().signal);
    await until(setAndWaiting(page));
    await body.find('studio-go')[0].onclick();
    assert.equal(await first, 'once');
    const heldBack = Object.assign(structuredClone(recorded.request), { autoAllow: false, askedAgain: true }),
      again = studio.propose(heldBack, new AbortController().signal);
    await until(setAndWaiting(page));
    assert.ok(studio.proposing());
    await body.find('studio-go')[0].onclick();
    let guard;
    const late = new Promise(resolve => (guard = setTimeout(() => resolve('rien'), 30000)));
    assert.equal(await Promise.race([again, late]).finally(() => clearTimeout(guard)), 'once', '« Générer » answers it');
  } finally {
    restore();
  }
});

test('(0.6.554) the light of a continuation stays on its length while its take is made', async () => {
  // (Review of 1/12, point 6) « Générer » let go of the clip continued (`extending`): the light read the length of a
  // new video, and went out at once, when it stays during the creation. (An image joined to the message leaves its
  // case at « Générer », releaseInputs: its light has nothing left to be on.)
  const extend = {
      id: 'ltx',
      name: 'LTX 2.5',
      verb: 'extend_video',
      roles: { source: { count: 1, media: ['video'], many: false, required: true } },
      limits: sizes,
      size: { width: 768, height: 448 },
      stages: true,
      seeded: true,
      lengths: { seconds: [4, 5, 6], standard: 5 },
      settings: [],
    },
    create = { ...extend, verb: 'create_video', roles: { start_image: { count: 1, media: ['image'] } },
      lengths: { seconds: [121 / 24, 145 / 24], standard: 121 / 24 } },
    clip = { id: 'clip', prompt: 'Un phare', mediaType: 'video', workflowId: 'ltx',
      parameters: { width: 768, height: 448, frames: 121, fps: 24 },
      outputs: [{ take: 4, thumbUrl: '/clip.webp', originalUrl: '/clip.mp4', width: 768, height: 448 }] },
    request = {
      requestId: 'q1',
      approvalToken: 't1',
      tool: 'extend_video',
      mediaType: 'video',
      workflowName: 'LTX 2.5',
      resolution: { width: 768, height: 448 },
      call: { id: 'c1', type: 'function', function: { name: 'extend_video', arguments: '{"duration":4}' } },
      plan: {
        prompt: 'The beam of the lighthouse sweeps the sea.',
        stage: 'draft',
        parameters: { width: 768, height: 448, frames: 105, fps: 24, seed: 5, overlap_frames: 9 },
        editable: { prompt: true, stages: [], parameters: [{ key: 'frames', type: 'integer', value: 105 }],
          references: [[]] },
        references: [{ input: 'source', role: 'source_video', as: 'source', output_id: 'clip', output_index: 0,
          take: 4, label: 'Prise 4', roleLabel: 'Vidéo à prolonger' }],
        loras: [],
      },
    };
  const page = await studioPage({ create_video: [create], extend_video: [extend] }, {},
    { runs: [clip], targets: true });
  const { body, studio, restore } = page;
  try {
    const answer = studio.propose(structuredClone(request), new AbortController().signal);
    await until(setAndWaiting(page));
    assert.ok(litOf(page).includes('duration'), litOf(page).join(' | '));
    await body.find('studio-go')[0].onclick();
    assert.equal(await answer, 'once');
    studio.render();
    assert.ok(litOf(page).includes('duration'), 'its length stays lit while it is made: ' + litOf(page).join(' | '));
  } finally {
    restore();
  }
});

test('(0.6.552) the question of Moodix AI over « Générer »: its answer typed, kept, sent as a message', async () => {
  const recorded = await recordedProposal(),
    { tools, runs } = replayStudio(),
    answers = [];
  const page = await studioPage(tools, {}, { runs, targets: true, extra: { answer: text => answers.push(text) } });
  const { body, studio, restore } = page;
  const asked = () => body.find('studio-ask')[0] ?? null;
  try {
    // Without a question: nothing over « Générer ».
    let answer = studio.propose(structuredClone(recorded.request), new AbortController().signal, {});
    await until(setAndWaiting(page));
    assert.equal(asked(), null);
    studio.decline();
    assert.equal(await answer, 'deny');
    // With one: its sentence and its field, (0.6.600) under the prompt, over the pieces (between the line under the
    // screen and the bar of « Générer » before).
    const question = 'Plutôt au couchant, comme la prise 3, ou en plein jour ?';
    answer = studio.propose({ ...structuredClone(recorded.request), question }, new AbortController().signal, {});
    await until(setAndWaiting(page));
    const box = asked(),
      [field] = body.find('studio-prompt-field'),
      holder = body.find('studio-block-body').find(block => block.children.includes(field)),
      names = holder.children.map(child => child.className);
    assert.ok(box, 'the question is shown');
    assert.equal(box.attributes['aria-label'], 'Question de Moodix AI');
    assert.equal(box.find('studio-ask-text')[0].textContent, question);
    assert.equal(holder.children.indexOf(box), holder.children.indexOf(field) + 1, names.join(' | '));
    const [words] = box.find('studio-ask-words'),
      [send] = box.find('studio-ask-send');
    assert.equal(words.id, 'studio-ask-words');
    assert.equal(words.placeholder, 'Répondre…');
    // Empty: the arrow greyed, its reason in its bubble; nothing sent.
    assert.equal(send.disabled, true);
    assert.equal(send.title, 'Écrivez ou dites votre réponse');
    send.onclick();
    assert.deepEqual(answers, []);
    // Typed: kept from one drawing to the next.
    words.value = 'Au couchant';
    words.oninput();
    assert.equal(send.disabled, false);
    studio.render();
    const [again] = asked().find('studio-ask-words');
    assert.equal(again.value, 'Au couchant');
    // Entrée sends it, as a message of the conversation; Maj + Entrée does not.
    let prevented = 0;
    again.onkeydown({ key: 'Enter', shiftKey: true, preventDefault: () => prevented++ });
    assert.deepEqual(answers, []);
    again.onkeydown({ key: 'Enter', preventDefault: () => prevented++ });
    assert.deepEqual(answers, ['Au couchant']);
    assert.equal(prevented, 1);
    // « Générer » still answers too: pressed, the question goes with the proposal.
    await body.find('studio-go')[0].onclick();
    assert.equal(await answer, 'once');
    assert.equal(asked(), null, 'nothing asked while its take is made');
  } finally {
    restore();
  }
});

test('(0.6.558) the field of the question is emptied once its answer has left only', async () => {
  // (Relecture B2) Emptied before: « Envoyer » greyed, the answer disappeared from it without a word.
  const recorded = await recordedProposal(),
    { tools, runs } = replayStudio();
  let leaves = false;
  const answers = [];
  const answer = async text => (answers.push(text), leaves);
  const page = await studioPage(tools, {}, { runs, targets: true, extra: { answer } });
  const words = () => page.body.find('studio-ask')[0].find('studio-ask-words')[0];
  try {
    const question = 'Plutôt au couchant, ou en plein jour ?';
    void page.studio.propose({ ...structuredClone(recorded.request), question }, new AbortController().signal, {});
    await until(setAndWaiting(page));
    words().value = 'Au couchant';
    words().oninput();
    words().onkeydown({ key: 'Enter', preventDefault() {} });
    await settle();
    assert.deepEqual(answers, ['Au couchant']);
    assert.equal(words().value, 'Au couchant', 'not left: kept');
    page.studio.render();
    assert.equal(words().value, 'Au couchant', 'kept from one drawing to the next');
    leaves = true;
    words().onkeydown({ key: 'Enter', preventDefault() {} });
    await settle();
    assert.deepEqual(answers, ['Au couchant', 'Au couchant']);
    assert.equal(words().value, '');
    page.studio.render();
    assert.equal(words().value, '');
    page.studio.decline();
  } finally {
    page.restore();
  }
});

test('(0.6.540) the summary: the call, the first sentence, else the Studio', async () => {
  const { summaryOf, firstSentence } = await import('../public/studio-explain.mjs');
  const call = args => ({ call: { function: { name: 'create_video', arguments: JSON.stringify(args) } } });
  const astronaut = 'Une astronaute marche sur Mars au couchant.',
    request = { ...call({ prompt: 'x', intention: astronaut }), mediaType: 'video' };
  const spaced = text => text.replace(/ /g, ' ');
  // The intention a video asks for (« shown on the card of the proposal »), before any word of the message.
  const voice = 'Autre chose.\n\nEt encore.';
  assert.deepEqual(summaryOf({ said: voice, request }), { words: astronaut, spoken: true });
  // `resume`, were the tools to ask for it (not asked today), before the intention.
  const resumed = summaryOf({ request: call({ resume: 'Un phare la nuit.', intention: 'Autre.' }) });
  assert.equal(resumed.words, 'Un phare la nuit.');
  // An intention left empty: the next one, the first sentence of its words, and only it.
  const image = { tool: 'create_image', workflowName: 'Krea 2', call: { function: { arguments: '{"intention":""}' } } };
  const voiced = summaryOf({
    said: 'Un phare seul sur sa falaise.\n\nUn phare, la nuit, en tempête.',
    request: image,
  });
  assert.deepEqual(voiced, { words: 'Un phare seul sur sa falaise.', spoken: true });
  // The first sentence of its words, set as French sets it.
  const told = summaryOf({ said: 'Je fais 4 affiches : Mars, un phare. Dites « Générer ».', request: image });
  assert.equal(spaced(told.words), 'Je fais 4 affiches : Mars, un phare.');
  // No true sentence (a list, « Voici : », two words, a code): the sentence of the application, « Proposition ».
  const square = { ...image, plan: { parameters: { width: 1024, height: 1024 } } },
    plain = { words: 'Une image en 1:1 avec Krea 2.', spoken: false };
  for (const said of ['', 'Voici :\n- un phare', 'D’accord.', '```json\n{}\n```'])
    assert.deepEqual(summaryOf({ said, request: square }), plain, said);
  // A call that cannot be read is no summary either.
  const unread = { tool: 'create_video', call: { function: { arguments: '{' } } };
  assert.equal(summaryOf({ request: unread }).words, 'Une vidéo.');
  const shot = 'Une vidéo de 6.5 s, puis la caméra recule.';
  assert.equal(firstSentence(shot + ' Ensuite rien.'), shot);
});

test('when Moodix AI wrote nothing the Studio says the proposal in a sentence of its own, from the proposal (0.6.95)', async () => {
  const recorded = await recordedProposal(),
    { tools, runs } = replayStudio();
  const page = await studioPage(tools, {}, { runs, targets: true });
  const { body, studio, restore } = page;
  try {
    // (The local model often calls its tool without a word: nothing is asked of it for this.)
    const answer = studio.propose(structuredClone(recorded.request), new AbortController().signal);
    await until(setAndWaiting(page));
    assert.deepEqual(explained(body), ['Proposition', 'Une vidéo de 6 secondes en 9:16 avec LTX 2.5, qui part de la prise 1.']);
    studio.decline();
    assert.equal(await answer, 'deny');
  } finally {
    restore();
  }
  // The sentence of each kind of proposal: its length, its format, its model, what it starts from.
  const { proposalSentence, plainWords } = await import('../public/studio-explain.mjs');
  const take = (n, role, more = {}) => ({ label: 'Prise ' + n, role, ...more });
  const video = (references, parameters = { width: 768, height: 448, frames: 121, fps: 24 }) => ({
    tool: 'create_video',
    mediaType: 'video',
    workflowName: 'LTX 2.5',
    plan: { parameters, references },
  });
  assert.equal(
    proposalSentence(video([take(2, 'start_image'), take(3, 'end_image'), { label: '#ref1', role: 'msr_image' }])),
    'Une vidéo de 5 secondes en 16:9 avec LTX 2.5, qui part de la prise 2 et finit sur la prise 3, avec #ref1 comme sujet.',
  );
  assert.equal(
    proposalSentence(video([take(4, 'end_image'), take(5, 'msr_image'), take(6, 'msr_image')])),
    'Une vidéo de 5 secondes en 16:9 avec LTX 2.5, qui finit sur la prise 4, avec la prise 5 et la prise 6 comme sujets.',
  );
  // A continuation: what it adds, its frames less those it takes again from the clip.
  assert.equal(
    proposalSentence({
      tool: 'extend_video',
      mediaType: 'video',
      workflowName: 'LTX 2.5',
      plan: { parameters: { width: 768, height: 448, frames: 105, fps: 24, overlap_frames: 9 }, references: [take(7, 'source_video')] },
    }),
    'La suite de la prise 7 : 4 secondes de plus avec LTX 2.5.',
  );
  assert.equal(
    proposalSentence({
      tool: 'replace_character',
      mediaType: 'video',
      workflowName: 'Wan 2.1 SCAIL-2',
      plan: {
        parameters: { width: 672, height: 672 },
        references: [take(8, 'driving_video', { as: 'source' }), take(9, 'reference_image', { as: 'reference' })],
      },
    }),
    'Le personnage de la prise 8 remplacé par celui de la prise 9, avec Wan 2.1 SCAIL-2.',
  );
  const image = { tool: 'create_image', workflowName: 'Krea 2', resolution: { width: 1024, height: 1024 } };
  assert.equal(proposalSentence(image), 'Une image en 1:1 avec Krea 2.');
  assert.equal(
    proposalSentence({ ...image, plan: { references: [{ label: 'Image 1', role: 'img2img', as: 'source' }] } }),
    'Une image en 1:1 avec Krea 2, qui modifie l’image jointe.',
  );
  assert.equal(proposalSentence({ ...image, series: { index: 2, total: 5 } }), 'Une image en 1:1 avec Krea 2 (image 2 sur 5).');
  assert.equal(
    proposalSentence({ ...image, resolution: { width: 448, height: 768 } }, { purpose: 'character' }),
    'L’image du personnage en 9:16 avec Krea 2 : vous la verrez avant le remplacement.',
  );
  assert.equal(
    proposalSentence({ tool: 'create_audio', mediaType: 'audio', workflowName: 'Bruitages', plan: { parameters: { seconds: 1 } } }),
    'Un son de 1 seconde avec Bruitages.',
  );
  // What is not known is left out rather than guessed.
  assert.equal(proposalSentence({ tool: 'create_video', mediaType: 'video' }), 'Une vidéo.');
  assert.equal(plainWords('## Le plan\n\n1. **Début** : `neige`\n2. [la fin](https://x)'), 'Le plan Début : neige la fin');
});

test('the empty screen says how to begin, but not while Moodix AI sets the Studio nor while its proposal waits (0.6.101)', async () => {
  // It said « laissez Moodix AI régler le Studio avec la moitié droite du bouton » as it did so. (0.6.253,
  // generer-maquette.md, A00) It says how to begin no more at all, nor where the take comes: the format and the size
  // to come, alone, in place. A hint is now a line of the empty screen other than that one.
  const recorded = await recordedProposal(),
    { tools, runs } = replayStudio();
  let page = null;
  // (0.6.200) What is shown of it: its lines are drawn hidden, and shown again in place (sayBlank).
  const shownHints = () =>
    page
      ? page.body
          .find('studio-blank')
          .flatMap(blank => blank.children)
          .filter(line => line.className !== 'studio-blank-size' && !line.hidden).length
      : null;
  page = await studioPage(tools, {}, { runs, targets: true });
  const { body, studio, restore } = page;
  const size = () => body.find('studio-blank-size').map(line => [line.textContent, line.hidden]);
  try {
    page.mode('video');
    const answer = studio.propose(structuredClone(recorded.request), new AbortController().signal, { said: recorded.content });
    await until(setAndWaiting(page));
    // (0.6.539) Set at once, then while it waits: nothing more than the size (what is proposed is said at the top
    // of the screen).
    assert.equal(shownHints(), 0);
    // (0.6.253) The format and the size Moodix AI set, under its prompt: what will be made.
    assert.deepEqual(size(), [['À créer', false]]);
    studio.decline();
    assert.equal(await answer, 'deny');
    // The Studio the user's again: its prompt and its case empty as before the proposal (24/12), the size alone.
    assert.deepEqual(shownHints(), 0);
    assert.equal(page.prompt().value, '');
    assert.equal(body.find('studio-slot-remove').length, 0);
    assert.deepEqual([shownHints(), size().length], [0, 1]);
  } finally {
    restore();
  }
});

test('(0.6.200) in a project without takes, how to begin is not said either while Moodix AI sets the Studio nor while its proposal waits', async () => {
  // (Above, a project with a take, where it is not said at all.) The proposal recorded, without the take it carries.
  const recorded = await recordedProposal(),
    { tools } = replayStudio(),
    request = structuredClone(recorded.request),
    call = JSON.parse(request.call.function.arguments);
  delete call.start_image;
  delete request.plan.references;
  request.call.function.arguments = JSON.stringify(call);
  let page = null;
  // (0.6.253) How to begin is said no more (generer-maquette.md, A00): what the empty screen says, line by line.
  const shownHints = () =>
    page ? page.body.find('studio-blank').flatMap(blank => blank.children.filter(line => !line.hidden).map(line => line.textContent)) : null;
  // The Studio opens on an image model, its screen empty: how to begin is said there.
  const image = { id: 'k', name: 'Krea 2', verb: 'create_image', direct: true, roles: {}, inputs: {}, limits: sizes, settings: [] };
  page = await studioPage({ create_image: [image], ...tools }, {}, { runs: [], targets: true });
  const { body, studio, restore } = page;
  try {
    assert.deepEqual([body.dataset.mode, shownHints()], ['image', ['À créer']]);
    const answer = studio.propose(request, new AbortController().signal, { said: recorded.content });
    await until(setAndWaiting(page));
    // Set, « À créer » alone, no sentence.
    assert.deepEqual(shownHints(), ['À créer']);
    // Refused: (24/12) back in Image, its prompt empty, the format and the size of the Studio of the user.
    studio.decline();
    assert.equal(await answer, 'deny');
    assert.equal(page.prompt().value, '');
    assert.deepEqual([body.dataset.mode, shownHints()], ['image', ['À créer']]);
  } finally {
    restore();
  }
});

test('(0.6.200) the empty screen says where the take comes only while nothing is begun: the first one with how to begin, the next one alone; (0.6.253) the format and the size to come, alone, but over a clip continued, a sound, an error', async () => {
  // (Check of 21/11, overload, problem 1: the title, how to begin and « 16:9 · 512 × 288 » in 11 px stayed under a
  // prompt written, an image given, a clip continued, an error, over the wave of a sound.) Shown and taken away
  // in place: a key does not draw the Studio again.
  const image = {
      id: 'k',
      name: 'Krea 2',
      verb: 'create_image',
      direct: true,
      roles: { source: { count: 1, media: ['image'], many: false } },
      inputs: { img2img: 'source' },
      limits: sizes,
      size: { width: 1024, height: 1024 },
      settings: [],
      seeded: true,
    },
    // (A model without a case for it: what is put in its case for another is not given to this one.)
    plain = { ...image, id: 'p', name: 'Image simple', roles: {}, inputs: {} },
    sound = { id: 's', name: 'Bruitages', roles: {}, settings: [{ key: 'seconds', type: 'number', min: 1, max: 30, default: 10 }] },
    // (0.6.253, generer-maquette.md, A00) Every line of the empty screen: no sentence any more, the format and the
    // size to come, in mono (12 px, no longer 11), a prompt written or an image given; not under an error, over a
    // sound, over a clip continued.
    shown = body =>
      body
        .find('studio-blank')
        .flatMap(blank => blank.children)
        .filter(line => !line.hidden)
        .map(line => line.textContent),
    FIRST = ['À créer'];
  let page = await studioPage(
    { create_image: [image, plain], create_audio: [sound] },
    { 'tools/action': () => ({ requestId: 'q', plan: { parameters: {} } }), 'tools/execute': () => ({ id: 'j', state: 'error', error: 'rien' }) },
    { runs: [] },
  );
  try {
    const { body } = page,
      type = words => {
        page.prompt().value = words;
        page.prompt().oninput();
      };
    // A project without takes, nothing written, nothing given: (0.6.253) the format and the size to come, alone.
    assert.deepEqual([shown(body), body.find('studio-blank-size').length], [FIRST, 1]);
    // A prompt written: the same, in place (the same screen, the same field, the same line), from the first key.
    const frame = body.find('studio-frame')[0],
      field = page.prompt(),
      line = body.find('studio-blank-size')[0];
    type('U');
    assert.deepEqual([shown(body), body.find('studio-blank-size')[0] === line], [FIRST, true]);
    type('');
    assert.deepEqual([shown(body), body.find('studio-frame')[0] === frame, page.prompt() === field], [FIRST, true, true]);
    // An image given to modify, another model, the image taken back: what will be made, each time.
    body.find('studio-slot')[0].ondrop({ preventDefault() {}, stopPropagation() {}, dataTransfer: { files: [{ name: 'phare.png', type: 'image/png' }], setData() {} } });
    await settle();
    assert.deepEqual(shown(body), FIRST);
    const pick = model => {
      body.find('studio-model-pick')[0].value = model;
      body.find('studio-model-pick')[0].onchange();
    };
    pick('p');
    assert.deepEqual(shown(body), FIRST);
    pick('k');
    assert.deepEqual(shown(body), FIRST);
    body.find('studio-slot-remove')[0].onclick();
    assert.deepEqual(shown(body), FIRST);
    // A creation that failed: nothing while its reason is said under « Générer », its prompt taken away or not.
    type('Un phare');
    await body.find('studio-go')[0].onclick();
    await settle();
    assert.equal(body.find('studio-error').length, 1);
    type('');
    assert.deepEqual(shown(body), []);
    // Son: over its wave, nothing.
    page.mode('audio');
    assert.deepEqual([body.find('studio-bars').length, shown(body)], [1, []]);
  } finally {
    page.restore();
  }
  // A project with takes, in a conversation without any: (0.6.253) the size alone, « Votre prochaine prise » no more.
  // A clip of it continued (« Prolonger »), its prompt not written yet: nothing (its banner says what is made).
  const more = continuing();
  for (const record of more.runs) record.conversationId = 'c0';
  page = await studioPage(more.tools, {}, { runs: more.runs });
  try {
    assert.deepEqual(shown(page.body), ['À créer']);
    prolonger(page).onclick();
    assert.deepEqual(
      [page.body.dataset.mode, page.body.find('studio-frame')[0].className.includes('is-empty'), prolonged(page.body).length, shown(page.body)],
      ['video', true, 1, []],
    );
  } finally {
    page.restore();
  }
});

test('the prompt of a proposal keeps the place of any prompt: never folded, no arrow', async () => {
  const recorded = await recordedProposal(),
    { tools, runs } = replayStudio();
  const page = await studioPage(tools, {}, { runs, targets: true });
  const { body, studio, restore } = page,
    shape = () => body.find('studio-prompt-field')[0].className;
  try {
    page.mode('video');
    const usual = shape(),
      answer = studio.propose(structuredClone(recorded.request), new AbortController().signal, { said: recorded.content });
    await until(setAndWaiting(page));
    assert.equal(shape(), usual);
    assert.equal(page.prompt().value, recorded.request.plan.prompt);
    studio.decline();
    assert.equal(await answer, 'deny');
  } finally {
    restore();
  }
});

/** An image model, a video model and what continues a clip, with a clip and an image of the conversation. */
function continuing({ more = true } = {}) {
  const image = { id: 'k', name: 'Krea 2', verb: 'create_image', direct: true, roles: {}, limits: sizes, size: { width: 1024, height: 1024 }, settings: [] },
    clip = {
      id: 'v',
      name: 'LTX 2.5',
      verb: 'create_video',
      seeded: true,
      roles: { start_image: { count: 1, media: ['image'] } },
      limits: sizes,
      size: { width: 768, height: 448 },
      lengths: { seconds: [121 / 24, 193 / 24, 241 / 24], standard: 121 / 24 },
      settings: [],
    },
    // What it adds to a clip: its frames less those it takes again (9).
    extend = { ...clip, verb: 'extend_video', roles: { source: { count: 1, media: ['video'], required: true } }, lengths: { seconds: [112 / 24, 184 / 24, 232 / 24], standard: 112 / 24 } },
    runs = [
      // The newest of the conversation is an image: the Studio opens in Image.
      { id: 'fox', conversationId: 'c1', workflowId: 'k', prompt: 'un renard', parameters: { width: 1024, height: 1024 }, outputs: [{ originalUrl: '/fox.png', thumbUrl: '/fox.jpg', take: 2 }] },
      { id: 'film', conversationId: 'c1', mediaType: 'video', workflowId: 'v', prompt: 'un renard court', parameters: { width: 1344, height: 768, frames: 121, fps: 24 }, outputs: [{ originalUrl: '/film.mp4', thumbUrl: '/film.jpg', take: 1 }] },
    ];
  return { tools: { create_image: [image], create_video: [clip], ...(more ? { extend_video: [extend] } : {}) }, runs };
}
// (0.6.600) « Prolonger » of a clip: in the menu of its take in the Prises (on its tile in the Sortie before).
const prolonger = (page, id = 'film') => takeMenuOf(page, id).entry('Prolonger');
// (0.6.600) « Changer d’angle » of a clip: there too (the second round button of its tile in the Sortie before).
const cameraOf = (page, id = 'film') => takeMenuOf(page, id).entry('Changer d’angle');
/**
 * (0.6.207, captures 98 and 98b) The clip a continuation goes on from, the first piece of its plateau: what its
 * case says (« À prolonger · PRISE 1 · 05.04 S »), none out of a continuation. A banner above the prompt before.
 */
const prolonged = body => body.find('studio-prolong').map(piece => piece.find('studio-slot-pick')[0].title);
/** Its window, opened by a click on its case when it is not: what it continues, the buttons of its foot. */
const prolongWindow = body => {
  const [piece] = body.find('studio-prolong');
  if (!piece.find('studio-piece-window').length) piece.find('studio-slot-pick')[0].onclick();
  const [pane] = body.find('studio-prolong')[0].find('studio-piece-window');
  return {
    pane,
    about: pane.find('studio-window-about')[0]?.textContent ?? null,
    way: name => pane.find('studio-window-button').find(way => way.children[0].textContent === name),
    ways: pane.find('studio-window-button').map(way => way.children[0].textContent),
  };
};

test('« Prolonger » on a clip of the Prises opens Vidéo with its clip as the first piece, « À prolonger » (0.6.207), from Image too; greyed with its reason when nothing continues a video', async () => {
  const { tools, runs } = continuing();
  let page = await studioPage(
    tools,
    { 'tools/action': () => ({ requestId: 'q', plan: { parameters: {} } }), 'tools/execute': () => ({ id: 'j', state: 'error', error: 'rien' }) },
    { runs },
  );
  try {
    const { body, asked } = page;
    // In Image, the Prises show the whole project: the clip is there, « Prolonger » in its menu (0.6.600).
    assert.equal(body.dataset.mode, 'image');
    assert.equal(prolonger(page).attributes['aria-disabled'], undefined);
    prolonger(page).onclick();
    // A continuation is made in Vidéo, no format to choose. (0.6.207, captures 98 and 98b) No banner above the
    // prompt any more: its clip is the first piece of the plateau, in the place of the start of a new video,
    // the length it adds on its line of time, no « ⇄ ». (0.6.198) The clip by the number of its take.
    assert.equal(body.dataset.mode, 'video');
    assert.deepEqual([body.find('studio-extending'), prolonged(body)], [[], ['À prolonger · PRISE 1 · 05.04 S']]);
    const [frames] = body.find('studio-frames'),
      [piece] = body.find('studio-prolong');
    assert.deepEqual(
      [frames.attributes['aria-label'], frames.children.map(part => part.className.split(' ').slice(0, 2).join(' ')), body.find('studio-swap').length],
      ['Vidéo à prolonger et fin', ['studio-piece studio-prolong', 'studio-span is-both'], 0],
    );
    assert.equal(body.find('studio-span-time')[0].children[0].textContent, '04.67 S');
    const [tile, word] = piece.children,
      [pick] = piece.find('studio-slot-pick');
    assert.deepEqual(
      [tile.className, tile.dataset.slot, tile.dataset.media, tile.ondrop, word.textContent, word.attributes['aria-hidden']],
      ['studio-slot is-filled', 'source-0', undefined, undefined, 'À prolonger', 'true'],
    );
    assert.deepEqual(
      [pick.attributes['aria-label'], pick.attributes['aria-haspopup'], pick.attributes['aria-expanded'], pick.children[0].src, pick.find('studio-slot-badge')[0].children[0].glyph],
      ['À prolonger · PRISE 1 · 05.04 S', 'dialog', 'false', '/film.jpg', 'forward'],
    );
    // Its window: what it continues, in the words of its banner of before; what it is; « Retirer », no
    // « Changer… » (no file is chosen for the clip of a continuation).
    const opened = prolongWindow(body);
    assert.deepEqual(
      [opened.pane.attributes['aria-label'], opened.pane.children.map(part => part.className), opened.about, opened.ways],
      ['À prolonger', ['studio-window-title', 'studio-window-about', 'studio-window-foot'], 'Suite de la prise 1 : un renard court', ['Retirer']],
    );
    assert.equal(opened.pane.find('studio-window-said')[0].textContent, 'PRISE 1 · 05.04 S');
    assert.equal(body.find('studio-go-label')[0].textContent, 'Créer');
    // « Retirer » leaves the continuation, as « Annuler » of the banner did; so does the × of its case.
    opened.way('Retirer').onclick();
    assert.deepEqual([prolonged(body), body.find('studio-go-label')[0].textContent, body.find('studio-piece-window').length], [[], 'Créer', 0]);
    page.mode('image');
    prolonger(page).onclick();
    assert.equal(prolonged(body).length, 1);
    body.find('studio-prolong')[0].find('studio-slot-remove')[0].onclick();
    assert.deepEqual([prolonged(body), body.find('studio-go-label')[0].textContent], [[], 'Créer']);
    page.mode('image');
    prolonger(page).onclick();
    page.prompt().value = 'il s’arrête';
    page.prompt().oninput();
    await body.find('studio-go')[0].onclick();
    await settle();
    const [, action] = asked.find(([route]) => route === 'tools/action');
    assert.equal(action.name, 'extend_video');
    assert.deepEqual(action.arguments.source, { output: 'film' });
    // Image is as it was: its formats, « Créer ».
    page.mode('image');
    assert.equal(body.find('studio-bar-format')[0].disabled, false);
    assert.equal(body.find('studio-go-label')[0].textContent, 'Créer');
    assert.deepEqual(prolonged(body), []);
  } finally {
    page.restore();
  }
  // No workflow continues a video: « Prolonger » is greyed and says why (in its bubble, 0.6.600: in the menu of its
  // take); pressed, the Studio stays.
  const alone = continuing({ more: false });
  alone.runs.reverse();
  page = await studioPage(alone.tools, {}, { runs: alone.runs });
  try {
    const { body } = page;
    assert.equal(body.dataset.mode, 'video');
    const main = prolonger(page);
    assert.equal(main.attributes['aria-disabled'], 'true');
    assert.match(main.className, /is-off/);
    assert.match(main.dataset.tip, /Aucun modèle ne sait prolonger une vidéo\./);
    main.onclick();
    assert.equal(body.find('studio-go').length, 1, 'the Studio is still there');
    assert.equal(prises(page).length, 2);
    assert.deepEqual(prolonged(body), []);
  } finally {
    page.restore();
  }
});

/** The continuation of the clip of `continuing()`, as Moodix AI proposes it: 193 frames, 9 of them taken again. */
function continuation() {
  const prompt = 'Le renard s’arrête et regarde la caméra';
  return {
    requestId: 'q',
    approvalToken: 't',
    tool: 'extend_video',
    mediaType: 'video',
    workflowName: 'LTX 2.5',
    resolution: { width: 1344, height: 768 },
    call: { id: 'call', type: 'function', function: { name: 'extend_video', arguments: '{}' } },
    plan: {
      prompt,
      stage: 'final',
      parameters: { prompt, width: 1344, height: 768, frames: 193, fps: 24, overlap_frames: 9, seed: 7 },
      editable: {
        prompt: true,
        stages: [],
        parameters: [
          { key: 'frames', type: 'integer', value: 193, choices: [121, 193, 241] },
          { key: 'width', type: 'integer', value: 1344, locked: 'Une continuation garde la taille de sa vidéo source.' },
          { key: 'height', type: 'integer', value: 768, locked: 'Une continuation garde la taille de sa vidéo source.' },
          { key: 'seed', type: 'integer', value: 7 },
        ],
        references: [[]],
      },
      references: [{ input: 'source', role: 'source_video', as: 'source', roleLabel: 'Vidéo à prolonger', label: 'Prise 1', output_id: 'film' }],
    },
  };
}

test('(0.6.207) a continuation keeps its end image last; Moodix AI sets in the window of its clip', async () => {
  const { tools, runs } = continuing();
  // (As LTX 2.5 continues a clip: an end image it may take, the images taken again from its clip. A start image
  // named among its roles is none of a continuation: its clip is its start.)
  Object.assign(tools.extend_video[0], {
    inputs: { source_video: 'source' },
    roles: { ...tools.extend_video[0].roles, start_image: { count: 1, media: ['image'] }, end_image: { count: 1, media: ['image'] } },
    settings: [{ key: 'overlap_frames', type: 'integer', choices: [1, 9, 17], default: 9, onlyWith: { role: 'source_video' } }],
  });
  const page = await studioPage(tools, {}, { runs, targets: true });
  const { body, studio, restore } = page;
  try {
    page.mode('video');
    prolonger(page).onclick();
    const [frames] = body.find('studio-frames');
    assert.deepEqual(
      [frames.attributes['aria-label'], frames.children.map(part => part.className.split(' ').slice(0, 2).join(' ')), body.find('studio-piece-word').map(word => word.textContent)],
      [
        'Vidéo à prolonger et fin',
        ['studio-piece studio-prolong', 'studio-span is-both', 'studio-piece is-empty'],
        ['À prolonger', 'Fin'],
      ],
    );
    assert.deepEqual(body.find('studio-swap'), []);
    studio.render();
    // A proposal that sets « Images de chevauchement »: the window of « À prolonger » is opened for it and left
    // open, where the user sees the value.
    const proposal = continuation();
    proposal.plan.parameters.overlap_frames = 17;
    proposal.plan.editable.parameters.push({ key: 'overlap_frames', type: 'integer', value: 17, choices: [1, 9, 17] });
    const answer = studio.propose(proposal, new AbortController().signal);
    await until(setAndWaiting(page));
    const opened = body.find('studio-prolong')[0].find('studio-piece-window');
    assert.deepEqual(
      [opened.map(pane => pane.attributes['aria-label']), opened[0]?.find('studio-field')[0].children[1].value, body.find('studio-more-pill')[0]?.attributes['aria-expanded'] ?? 'false'],
      [['À prolonger'], '17', 'false'],
    );
    studio.decline();
    assert.equal(await answer, 'deny');
  } finally {
    restore();
  }
});

test('(0.6.251) après un changement de caméra fait ici, la barre de la taille dit le temps que cet ordinateur vient de mettre', async () => {
  // (Essai réel du 23/11 : la barre ne disait rien avant que le Studio soit rouvert, ses outils n'étant pas relus.)
  const { tools, runs } = continuing(),
    refilm = { made: [] },
    film = { id: 'r', name: 'Changer d’angle (LTX 2.5)', verb: 'refilm_video', family: 'ltx25_refilm', roles: { source: { count: 1, media: ['video'], required: true } }, settings: [], refilm },
    made = { id: 'again', conversationId: 'c1', mediaType: 'video', workflowId: 'r', prompt: 'un renard court', parameters: { width: 1024, height: 576, frames: 121, fps: 24, refilm: { camera: { azimuth: 30, elevation: 10, distance: 1 } } }, outputs: [{ originalUrl: '/again.mp4', thumbUrl: '/again.jpg', take: 5 }] },
    page = await studioPage(
      { ...tools, refilm_video: [film] },
      {
        'tools/action': () => ({ requestId: 'q', plan: { parameters: {} } }),
        // (The server keeps what the creation took: its next reading of the tools says it.)
        'tools/execute': () => (page.runs.unshift(made), refilm.made.push({ pixels: 1024 * 576, frames: 121, seconds: 272 }), { id: 'j', state: 'done', record: made }),
      },
      { runs },
    );
  const { body, asked } = page,
    second = () => cameraOf(page),
    said = () => body.find('studio-refilm-said')[0],
    read = () => asked.filter(([route]) => route === 'studio').length;
  try {
    page.mode('video');
    second().onclick();
    await settle();
    // Never made here: nothing to say, and its tools are not read again for it.
    assert.deepEqual([said().hidden, read()], [true, 1]);
    page.page['studio-view'].onkeydown({ key: 'Enter', ctrlKey: true, preventDefault() {} });
    await settle();
    assert.deepEqual([body.find('studio-refilm').length, read()], [0, 1]);
    // The camera of that clip changed again: its tools are read again, and the bar says what it took here.
    second().onclick();
    await settle();
    assert.deepEqual([read(), said().hidden, said().textContent, said().dataset.warn], [2, false, 'Environ 4 min 30 sur cet ordinateur.', 'false']);
    // (Read once: not again at each change of camera.)
    page.table().told.annule();
    second().onclick();
    await settle();
    assert.equal(read(), 2);
  } finally {
    page.restore();
  }
});

test('(0.6.244) a continuation Moodix AI proposes of the clip whose camera was being changed is a continuation', async () => {
  // (Before: the clip stayed « À refilmer », its camera beside it, under a proposal that continues it.)
  const { tools, runs } = continuing(),
    film = { id: 'r', name: 'Changer d’angle (LTX 2.5)', verb: 'refilm_video', family: 'ltx25_refilm', roles: { source: { count: 1, media: ['video'], required: true } }, settings: [] };
  Object.assign(tools.extend_video[0], { inputs: { source_video: 'source' } });
  const page = await studioPage({ ...tools, refilm_video: [film] }, {}, { runs, targets: true });
  const { body, studio, restore } = page;
  try {
    page.mode('video');
    cameraOf(page).onclick();
    assert.deepEqual([body.find('studio-refilm').length, body.find('studio-go-label')[0].textContent], [1, 'Créer']);
    const answer = studio.propose(continuation(), new AbortController().signal);
    await until(setAndWaiting(page));
    assert.deepEqual([body.find('studio-refilm').length, page.table(), prolonged(body).length], [0, undefined, 1]);
    assert.match(prolonged(body)[0], /^À prolonger · /);
    studio.decline();
    assert.equal(await answer, 'deny');
  } finally {
    restore();
  }
});

test('a continuation proposed by Moodix AI stays one while it waits: another mode visited, « Prolonger » on another clip, « Revenir »', async () => {
  const { tools, runs } = continuing();
  runs.push({ id: 'other', conversationId: 'c1', mediaType: 'video', workflowId: 'v', prompt: 'une mouette', parameters: { width: 768, height: 448, frames: 121, fps: 24 }, outputs: [{ originalUrl: '/other.mp4', thumbUrl: '/other.jpg', take: 0 }] });
  const sent = [];
  const page = await studioPage(tools, { 'tools/revise': ({ edits }) => (sent.push(edits), { requestId: 'q2', approvalToken: 't2' }) }, { runs });
  const { body, studio, restore } = page;
  const shown = () => ({
    banner: prolonged(body)[0] ?? null,
    go: body.find('studio-go-label')[0].textContent,
    // (0.6.518) A continuation shows its format greyed (the one of its clip): counted are those that can be chosen.
    // (0.6.600) In its list under the screen.
    formats: (list => (list && !list.disabled ? list.children.length : 0))(body.find('studio-bar-format')[0]),
    // (0.6.861) The length of a continuation: the sliding pill on the pieces line, no bar of Réglages.
    duration: body.find('studio-span-time')[0]?.attributes['aria-valuetext'],
  });
  try {
    // The image of the conversation is looked at first: « Revenir » is offered.
    studio.show(runs[0]);
    assert.equal(body.find('studio-look-back').length, 1);
    const answer = studio.propose(continuation(), new AbortController().signal);
    const proposed = { banner: 'À prolonger · PRISE 1 · 05.04 S', go: 'Créer', formats: 0, duration: '07.67 S' };
    // (0.6.204: until the pointer has set it all and given the Studio back, not a fixed 15 ms: with the whole
    // suite running beside it, its length was not always set yet, once in three runs.)
    await until(() => shown().duration === proposed.duration && page.page['studio-view'].inert === false);
    await settle();
    assert.deepEqual(shown(), proposed);
    // The other modes still work by hand: the user looks at Image, then comes back.
    page.mode('image');
    assert.deepEqual(prolonged(body), []);
    // No way back to the settings of before while it waits: they would come under the proposal.
    assert.deepEqual(body.find('studio-look-back'), []);
    page.mode('video');
    assert.deepEqual(shown(), proposed, 'still the continuation of its clip');
    assert.equal(body.find('studio-decline').length, 1);
    // « Prolonger » on another clip is held, and says why (0.6.600: in its bubble, in the menu of its take).
    const other = prolonger(page, 'other');
    assert.equal(other.attributes['aria-disabled'], 'true');
    assert.match(other.dataset.tip, /\nMoodix AI est en train de proposer$/);
    other.onclick();
    assert.deepEqual(shown(), proposed);
    // Nothing touched: nothing is sent as a change of the user.
    await body.find('studio-go')[0].onclick();
    assert.equal(await answer, 'once');
    assert.deepEqual(sent, []);
    await studio.settled({ record: null });
    // Answered: the way back is offered again.
    assert.equal(body.find('studio-look-back').length, 1);
  } finally {
    restore();
  }
});

test('the images of a proposal change role as the server offers, said by its own names; answered, they are the user’s and move freely', async () => {
  const recorded = await recordedProposal(),
    { tools, runs } = replayStudio(),
    sent = [];
  const page = await studioPage(tools, { 'tools/revise': ({ edits }) => (sent.push(edits), { requestId: 'q2', approvalToken: 't2' }) }, { runs });
  const { body, studio, restore } = page;
  const event = files => ({ preventDefault() {}, stopPropagation() {}, dataTransfer: { files, setData() {} } }),
    drag = (from, to) => {
      body.find('studio-slot')[from].children[0].ondragstart(event([]));
      body.find('studio-slot')[to].ondrop(event([]));
    },
    shown = () => body.find('studio-slot').map(tile => tile.children[0].children[0]?.src ?? null),
    error = () => body.find('studio-error')[0]?.textContent ?? null,
    // The pointer has set the whole proposal (several short waits, which a busy machine stretches:
    // « Générer » pressed before its end sent the size the Studio had as a change of the user).
    rested = async () => {
      for (let turn = 0; turn < 8; turn++) await settle();
    };
  try {
    // The fixture lists the roles as the server does (lib/tool-runtime.mjs, referenceRoles): by the
    // names of the slots of the family, « msr_image » for a reference of LTX 2.5.
    assert.deepEqual(
      recorded.request.plan.editable.references[0].map(choice => choice.role),
      ['start_image', 'end_image', 'msr_image'],
    );
    let answer = studio.propose(structuredClone(recorded.request), new AbortController().signal);
    await rested();
    assert.deepEqual(shown(), ['/portrait.webp', null, null]);
    // To « Sujet »: a role the server offers, under its own name.
    drag(0, 2);
    assert.equal(error(), null);
    assert.deepEqual(shown(), [null, null, '/portrait.webp', null]);
    await body.find('studio-go')[0].onclick();
    assert.equal(await answer, 'once');
    // Said to the server by the name it gave that role.
    assert.deepEqual(sent, [{ references: [{ index: 0, role: 'msr_image' }] }]);
    await studio.settled({ record: null });
    // Answered: the image is the user's, it goes where they put it.
    drag(2, 0);
    assert.equal(error(), null);
    assert.deepEqual(shown(), ['/portrait.webp', null, null]);
    drag(0, 1);
    assert.equal(error(), null);
    assert.deepEqual(shown(), [null, '/portrait.webp', null]);
    // Declined instead: (24/12) the image is back where the user had it, and goes where they put it.
    answer = studio.propose(structuredClone(recorded.request), new AbortController().signal);
    await rested();
    assert.deepEqual(shown(), ['/portrait.webp', null, null]);
    studio.decline();
    assert.equal(await answer, 'deny');
    assert.deepEqual(shown(), [null, '/portrait.webp', null]);
    drag(1, 0);
    assert.equal(error(), null);
    assert.deepEqual(shown(), ['/portrait.webp', null, null]);
    // A role the server does not offer its image: dragged there all the same, the Studio makes it by itself.
    const narrow = structuredClone(recorded.request);
    narrow.plan.editable.references = [[{ role: 'start_image', label: 'Image de début' }]];
    answer = studio.propose(narrow, new AbortController().signal);
    await rested();
    drag(0, 1);
    assert.equal(error(), null);
    assert.deepEqual(shown(), [null, '/portrait.webp', null]);
    studio.decline();
    assert.equal(await answer, 'deny');
  } finally {
    restore();
  }
});

test('a proposal that starts from an image joined to the message shows it in its slot; answered, nothing without a source is left to send', async () => {
  const { tools } = continuing();
  const page = await studioPage(
    tools,
    { 'tools/action': () => ({ requestId: 'h', plan: { parameters: {} } }), 'tools/execute': () => ({ id: 'j', state: 'error', error: 'rien' }) },
    { runs: [] },
  );
  const { body, studio, asked, restore } = page;
  const prompt = 'La mer monte';
  // As lib/tool-runtime.mjs resolves an image joined to the message: neither a take nor a reference.
  const joined = () => ({
    requestId: 'q',
    approvalToken: 't',
    tool: 'create_video',
    mediaType: 'video',
    workflowName: 'LTX 2.5',
    resolution: { width: 768, height: 448 },
    call: { id: 'call', type: 'function', function: { name: 'create_video', arguments: '{}' } },
    plan: {
      prompt,
      parameters: { prompt, width: 768, height: 448, frames: 121, fps: 24, seed: 7 },
      editable: { prompt: true, parameters: [], references: [[{ role: 'start_image', label: 'Image de début' }]] },
      references: [
        { input: 'start', image: 0, attachment: 'a1b2.png', original: true, label: 'Image 1', role: 'start_image', as: 'start_image', roleLabel: 'Image de début', preview: '/media/attachments/c1/a1b2.png' },
      ],
    },
  });
  const tile = () => body.find('studio-slot')[0];
  try {
    let answer = studio.propose(joined(), new AbortController().signal);
    await settle();
    // Its picture, the one the server gives for the card of the proposal.
    assert.match(tile().className, /is-filled/);
    assert.equal(tile().children[0].children[0].src, '/media/attachments/c1/a1b2.png');
    await body.find('studio-go')[0].onclick();
    assert.equal(await answer, 'once');
    await studio.settled({ record: null });
    // Answered: the Studio cannot name that image (no take, no reference): its slot is empty again.
    assert.doesNotMatch(tile().className, /is-filled/);
    page.prompt().value = 'La mer monte encore';
    page.prompt().oninput();
    await body.find('studio-go')[0].onclick();
    await settle();
    const [, action] = asked.findLast(([route]) => route === 'tools/action');
    assert.equal('start_image' in action.arguments, false, 'no input without a source is sent');
    // Refused instead: the same.
    answer = studio.propose(joined(), new AbortController().signal);
    await settle();
    assert.match(tile().className, /is-filled/);
    studio.decline();
    assert.equal(await answer, 'deny');
    assert.doesNotMatch(tile().className, /is-filled/);
  } finally {
    restore();
  }
});

test('on a proposal, the size chosen is what is made: its format and its size go with « final » when it is one', async () => {
  const sent = [];
  // As the server answers (lib/tool-runtime.mjs, revise): another version keeps the format of the
  // size given with it and takes the size of its own profile; a size alone is taken as it is.
  const revise = ({ edits }) => {
    sent.push(edits);
    const size = !edits.stage
      ? { width: edits.width, height: edits.height }
      : edits.width < edits.height
        ? { width: 768, height: 1344 }
        : { width: 1344, height: 768 };
    return { requestId: 'q' + sent.length, approvalToken: 't' + sent.length, plan: { stage: edits.stage ?? 'draft', parameters: size } };
  };
  const { clip } = proposalOf();
  const page = await studioPage({ create_video: [clip] }, { 'tools/revise': revise });
  const { body, studio, restore } = page;
  // (0.6.518) A size of « ··· » of the resolution (the bar of sizes gave way to the named resolutions).
  const size = () => resolutionShown(body).size,
    choose = shown => resolutionShown(body).choose({ size: shown }),
    proposed = async () => {
      const { request } = proposalOf(),
        answer = studio.propose(request, new AbortController().signal);
      await settle();
      assert.equal(size(), '768 × 448');
      return { request, answer };
    },
    generated = async ({ request, answer }) => {
      await body.find('studio-go')[0].onclick();
      assert.equal(await answer, 'once');
      await studio.settled({ record: null });
      return [sent.splice(0), request.requestId];
    };
  try {
    // A smaller draft: its size, nothing else.
    let waiting = await proposed();
    choose('512 × 288');
    assert.deepEqual(await generated(waiting), [[{ width: 512, height: 288 }], 'q1']);
    // Another format and a size that is a final: both go with « final », and the server gives them.
    // (0.6.518) No resolution chosen by hand: in another format, the size nearest the model's own, 448 × 768.
    waiting = await proposed();
    chooseFormat(body, '9:16');
    assert.equal(size(), '448 × 768');
    resolutionShown(body).choose({ id: '720p' });
    assert.equal(size(), '768 × 1344');
    assert.deepEqual(await generated(waiting), [[{ width: 768, height: 1344, stage: 'final' }], 'q1']);
    // A final larger than its profile: the server answers with the size of the profile, the size
    // chosen is asked again alone, and what is generated is that last proposal.
    waiting = await proposed();
    choose('1920 × 1088');
    assert.equal(size(), '1920 × 1088');
    assert.deepEqual(await generated(waiting), [
      [
        { width: 1920, height: 1088, stage: 'final' },
        { width: 1920, height: 1088 },
      ],
      'q2',
    ]);
  } finally {
    restore();
  }
});

// (0.6.518) What Moodix AI sets is made as it says: its size is not brought to a named resolution, even one in hand.
test('(0.6.518) the size of a proposal stays as it is, beside a resolution chosen by hand before it', async () => {
  const { clip, request } = proposalOf(),
    wide = { width: 1024, height: 576 };
  Object.assign(request, { resolution: wide });
  Object.assign(request.plan.parameters, wide);
  for (const item of request.plan.editable.parameters) if (item.key in wide) item.value = wide[item.key];
  const page = await studioPage({ create_video: [clip] });
  const { body, studio, restore } = page;
  const shown = () => [resolutionShown(body).size, resolutionShown(body).named];
  try {
    page.mode('video');
    resolutionShown(body).choose({ id: '720p' });
    assert.deepEqual(shown(), ['1344 × 768', '720p']);
    const answer = studio.propose(request, new AbortController().signal);
    await settle();
    // 1024 × 576, none of the three: « ··· » lit, not its 480p nor the 720p chosen before.
    assert.deepEqual(shown(), ['1024 × 576', '···']);
    await body.find('studio-go')[0].onclick();
    assert.equal(await answer, 'once');
    await studio.settled({ record: null });
    await settle();
    assert.deepEqual(shown(), ['1024 × 576', '···']);
  } finally {
    restore();
  }
});

test('what comes back late is not written elsewhere: a prompt improved for a conversation left, a file imported once another mode is shown', async () => {
  const krea = { id: 'k', name: 'Krea 2', verb: 'create_image', direct: true, roles: { source: { count: 1, media: ['image'] } }, limits: sizes, size: { width: 1024, height: 1024 }, settings: [] },
    scail = {
      id: 's',
      name: 'SCAIL-2',
      verb: 'replace_character',
      follows: true,
      roles: { source: { count: 1, media: ['video'], required: true }, reference: { count: 1, media: ['image'], required: true } },
      settings: [],
    },
    runs = [
      { id: 't2', conversationId: 'c2', workflowId: 'k', prompt: 'la prise de la conversation 2', parameters: { width: 1024, height: 1024 }, outputs: [{ originalUrl: '/t2.png', thumbUrl: '/t2.jpg', take: 1 }] },
    ];
  let conversation = 'c1',
    answer = null;
  const page = await studioPage(
    { create_image: [krea], replace_character: [scail] },
    {
      'studio/enrich': () => new Promise(resolve => (answer = resolve)),
      'tools/action': () => ({ requestId: 'q', plan: { parameters: {} } }),
      'tools/execute': () => ({ id: 'j', state: 'error', error: 'rien' }),
    },
    { runs, conversation: () => conversation },
  );
  const { body, studio, notices, asked, restore } = page;
  const event = files => ({ preventDefault() {}, stopPropagation() {}, dataTransfer: { files, setData() {} } }),
    slots = () => body.find('studio-slot').map(tile => [tile.dataset.slot, tile.children[0].children[0]?.src ?? null]);
  try {
    // « Enrichir le prompt » in the first conversation; the chat model takes its time.
    page.prompt().value = 'un chat roux';
    page.prompt().oninput();
    void body.find('studio-enrich-go')[0].onclick();
    await settle();
    assert.equal(typeof answer, 'function');
    // Meanwhile the second conversation is opened: its Studio is set at once, as its last take was made.
    conversation = 'c2';
    studio.conversationChanged();
    await settle();
    assert.equal(page.prompt().value, 'la prise de la conversation 2');
    answer({ prompt: 'Un chat roux assis sur un mur de pierre, lumière dorée.' });
    await settle();
    // The answer is for the conversation left: nothing of it here, and it is said.
    assert.equal(page.prompt().value, 'la prise de la conversation 2');
    assert.deepEqual(body.find('studio-enrich')[0].find('studio-link'), [], 'no « Revenir à mon texte » either');
    assert.equal(notices.at(-1), 'Prompt non enrichi : la conversation ou le mode a changé entre-temps.');
    assert.equal(studio.busy(), false);
    // The first conversation comes back as it was left.
    conversation = 'c1';
    studio.conversationChanged();
    await settle();
    assert.equal(page.prompt().value, 'un chat roux');
    // Asked and answered in the same conversation and mode: written, as before.
    void body.find('studio-enrich-go')[0].onclick();
    await settle();
    answer({ prompt: 'Un chat roux, de près.' });
    await settle();
    assert.equal(page.prompt().value, 'Un chat roux, de près.');

    // A clip given to « Vidéo à suivre »; before its copy ends, the user is in Image, where a slot
    // has the same name (the image to modify).
    page.mode('video');
    assert.deepEqual(slots(), [['source-0', null], ['reference-0', null]]);
    body.find('studio-slot')[0].ondrop(event([{ name: 'danse.mp4', type: 'video/mp4' }]));
    page.mode('image');
    await settle();
    assert.deepEqual(slots(), [['source-0', null]], 'not the image to modify');
    assert.match(notices.at(-1), /^Vidéo gardée dans les références du projet, mais pas placée/);
    await body.find('studio-go')[0].onclick();
    await settle();
    assert.equal('source' in asked.findLast(([route]) => route === 'tools/action')[1].arguments, false);
    // Nor in another conversation.
    body.find('studio-slot')[0].ondrop(event([{ name: 'a.png', type: 'image/png' }]));
    conversation = 'c2';
    studio.conversationChanged();
    await settle();
    assert.deepEqual(slots(), [['source-0', null]]);
    // Given and copied with nothing changed meanwhile: in its slot.
    body.find('studio-slot')[0].ondrop(event([{ name: 'b.png', type: 'image/png' }]));
    await settle();
    assert.deepEqual(slots(), [['source-0', '/preview/b.png']]);
  } finally {
    restore();
  }
});

test('a creation looked at leaves with its conversation: the Studio kept is the one of before, its seed does not follow; a sound of the disk gives its address back with its place on the screen', async () => {
  let conversation = 'c1';
  const runs = lookRuns();
  const page = await studioPage(lookModels(), lookRoutes, { runs, project: () => 'p1', conversation: () => conversation });
  const { body, studio, restore } = page;
  const back = () => body.find('studio-look-back').length,
    seed = () => body.find('studio-seed')[0].children[1].value;
  try {
    page.mode('video');
    page.prompt().value = 'mon idée de vidéo';
    page.prompt().oninput();
    assert.equal(seed(), '');
    // The clip of another conversation is looked at: its settings, not its seed; a way back.
    studio.show(runs[0]);
    assert.equal(page.prompt().value, 'un renard court dans la neige');
    assert.equal(seed(), '');
    assert.equal(back(), 1);
    // A conversation not begun, in the same project: the look is over, nothing of it follows.
    conversation = null;
    studio.conversationChanged();
    await settle();
    assert.equal(back(), 0);
    assert.equal(page.prompt().value, '');
    assert.equal(seed(), '', 'the seed of a take only looked at is not the one of the next takes');
    // The conversation left comes back as it was before the look.
    conversation = 'c1';
    studio.conversationChanged();
    await settle();
    assert.equal(body.dataset.mode, 'video');
    assert.equal(page.prompt().value, 'mon idée de vidéo');
    assert.equal(seed(), '');
    assert.equal(back(), 0);
    // The same when the page says « another conversation » for the one in hand (renamed in the fil).
    studio.show(runs[0]);
    assert.equal(back(), 1);
    studio.conversationChanged();
    await settle();
    assert.equal(page.prompt().value, 'mon idée de vidéo');
    assert.equal(seed(), '');
    assert.equal(back(), 0);
    assert.deepEqual(body.find('studio-frame-result'), [], 'the clip looked at left the screen');
  } finally {
    restore();
  }
  // A sound of the disk on the screen plays from an address made for it.
  const made = { id: 'new', conversationId: 'c1', workflowId: 'k', prompt: 'un phare', parameters: { width: 1024, height: 1024 }, outputs: [{ originalUrl: '/new.png', thumbUrl: '/new.jpg', take: 4 }] };
  const sounds = await studioPage(
    lookModels(),
    {
      'tools/action': () => ({ requestId: 'q', plan: { parameters: {} } }),
      'tools/execute': () => (sounds.runs.unshift(made), { id: 'j', state: 'done', record: made }),
    },
    { runs: [] },
  );
  const given = [],
    urls = { create: URL.createObjectURL, revoke: URL.revokeObjectURL };
  let count = 0;
  URL.createObjectURL = () => 'blob:son' + ++count;
  URL.revokeObjectURL = address => given.push(address);
  try {
    const drop = async name => {
        dropOn(sounds, { files: [new File([Buffer.from('RIFF\x24\0\0\0WAVEfmt ', 'latin1')], name, { type: 'audio/wav' })], types: ['Files'] });
        await settle();
      },
      onScreen = () => sounds.body.find('studio-frame-result').map(shown => screenOf(shown).src);
    await drop('pluie.wav');
    assert.equal(sounds.body.dataset.mode, 'audio');
    assert.deepEqual(onScreen(), ['blob:son1']);
    // Another one in its place: the address of the first is given back.
    await drop('vent.wav');
    assert.deepEqual(onScreen(), ['blob:son2']);
    assert.deepEqual(given, ['blob:son1']);
    // A take made in Image ends the look: the sound leaves the screen of Son with its address.
    sounds.mode('image');
    sounds.prompt().value = 'un phare';
    sounds.prompt().oninput();
    await sounds.body.find('studio-go')[0].onclick();
    await settle();
    assert.deepEqual(onScreen(), ['/new.png']);
    assert.deepEqual(given, ['blob:son1', 'blob:son2']);
    sounds.mode('audio');
    assert.deepEqual(onScreen(), [], 'no player left on an address given back');
  } finally {
    Object.assign(URL, { createObjectURL: urls.create, revokeObjectURL: urls.revoke });
    sounds.restore();
  }
});

test('(0.6.474) a conversation not begun put in another project keeps its prompt and its inputs; a new one of that project has none', async () => {
  // (Étude du 27/11, défaut 3.) Another project chosen in the fil moves the conversation not begun there (app.js,
  // projectUI: `moved`): its Studio was emptied as for another conversation, what was written lost, there and back.
  const { editor } = reviewed;
  let project = 'p1';
  const page = await studioPage(
    { create_image: [editor] },
    {},
    { runs: [], conversation: () => null, project: () => project },
  );
  const { body, studio, restore } = page;
  const source = () =>
    body.find('studio-slot').find(slot => slot.dataset.slot === 'source-0')?.children[0]?.children[0]?.src ?? null;
  try {
    page.prompt().value = 'Un phare dans la tempête, la nuit';
    page.prompt().oninput();
    const files = [{ name: 'a.png', type: 'image/png' }];
    body.find('studio-slot')[0].ondrop({ preventDefault() {}, stopPropagation() {}, dataTransfer: { files } });
    await settle();
    assert.equal(source(), '/preview/a.png');
    project = 'p2';
    studio.conversationChanged({ moved: true });
    await settle();
    assert.deepEqual([page.prompt().value, source()], ['Un phare dans la tempête, la nuit', '/preview/a.png']);
    // Back in the first project: the same.
    project = 'p1';
    studio.conversationChanged({ moved: true });
    await settle();
    assert.deepEqual([page.prompt().value, source()], ['Un phare dans la tempête, la nuit', '/preview/a.png']);
    // « Nouvelle conversation » in another project is another conversation: its Studio empty, as before.
    project = 'p2';
    studio.conversationChanged();
    await settle();
    assert.deepEqual([page.prompt().value, source()], ['', null]);
  } finally {
    restore();
  }
});

test('a proposal made with a model of another family shelves the LoRAs of the family left; they come back with their model', async () => {
  const krea = { id: 'k', name: 'Krea 2', verb: 'create_image', family: 'krea2', styled: true, seeded: true, direct: true, roles: {}, limits: sizes, size: { width: 1024, height: 1024 }, settings: [] },
    moss = { ...krea, id: 'm', name: 'MOSS Image', family: 'moss' };
  const page = await studioPage(
    { create_image: [krea, moss] },
    { 'tools/action': () => ({ requestId: 'h', plan: { parameters: {} } }), 'tools/execute': () => ({ id: 'j', state: 'error', error: 'rien' }) },
  );
  const { body, studio, asked, restore } = page;
  const loras = () => body.find('studio-lora-pick').map(pick => pick.value),
    byHand = async () => {
      await body.find('studio-go')[0].onclick();
      await settle();
      const [, action] = asked.findLast(([route]) => route === 'tools/action');
      return [action.arguments.workflow, action.styles ?? []];
    };
  try {
    // A LoRA made for Krea 2, added by hand.
    body.find('studio-lora-plus')[0].onclick();
    assert.deepEqual(loras(), ['a.safetensors']);
    // Moodix AI proposes an image with MOSS Image.
    const answer = studio.propose(
      {
        requestId: 'q',
        approvalToken: 't',
        tool: 'create_image',
        workflowName: 'MOSS Image',
        resolution: { width: 1024, height: 1024 },
        call: { id: 'call', type: 'function', function: { name: 'create_image', arguments: '{}' } },
        plan: { prompt: 'un phare', parameters: { prompt: 'un phare', width: 1024, height: 1024, seed: 3 }, editable: { prompt: true, parameters: [] }, references: [] },
      },
      new AbortController().signal,
    );
    await settle();
    assert.equal(body.find('studio-model-pick')[0].value, 'm');
    await body.find('studio-go')[0].onclick();
    assert.equal(await answer, 'once');
    await studio.settled({ record: null });
    // The Studio stays on MOSS Image, without the LoRA of the other family: none goes with it.
    assert.equal(body.find('studio-model-pick')[0].value, 'm');
    assert.deepEqual(loras(), []);
    assert.deepEqual(await byHand(), ['m', []]);
    // Krea 2 chosen again: its LoRA is back.
    const pick = body.find('studio-model-pick')[0];
    pick.value = 'k';
    pick.onchange();
    assert.deepEqual(loras(), ['a.safetensors']);
    assert.deepEqual(await byHand(), ['k', [{ name: 'a.safetensors', strength: 1 }]]);
  } finally {
    restore();
  }
});

test('a proposal whose model has a fixed length keeps it: the length left by another model is no change of the user', async () => {
  const { clip, request } = proposalOf({ frames: 241 });
  // Its length is « Fixe » in Configuration › Workflows: no list of lengths, no bar; the server
  // still lists `frames` among what the user may change on the card (editableParameters).
  const fixed = { ...clip, id: 'b', lengths: undefined },
    free = { ...clip, id: 'a', name: 'Libre' };
  const sent = [];
  const page = await studioPage({ create_video: [free, fixed] }, { 'tools/revise': ({ edits }) => (sent.push(edits), { requestId: 'q2', approvalToken: 't2' }) });
  const { body, studio, restore } = page;
  // (0.6.861) The length of a free model: the sliding pill on the pieces line, no bar of Réglages.
  const duration = () => body.find('studio-span-time').filter(pill => pill.dataset?.ai === 'duration');
  try {
    // Vidéo was shown with the other model: its length (05.04 S) is in the draft.
    page.mode('video');
    assert.equal(duration()[0].attributes['aria-valuetext'], '05.04 S');
    const answer = studio.propose(request, new AbortController().signal);
    await settle();
    assert.equal(body.find('studio-model-pick')[0].value, 'b');
    assert.deepEqual(duration(), [], 'no length to set');
    // Nothing touched: nothing is sent, the 241 frames proposed are made.
    await body.find('studio-go')[0].onclick();
    assert.equal(await answer, 'once');
    assert.deepEqual(sent, []);
  } finally {
    restore();
  }
});

test('while a character waits for its check, « Générer » from another mode is no answer: the question comes back', async () => {
  const { tools } = continuing(),
    runs = [{ id: 'made', conversationId: 'c1', workflowId: 'k', prompt: 'A full-length photo of a player', parameters: {}, outputs: [{ originalUrl: '/made.png', thumbUrl: '/made.jpg' }] }];
  const page = await studioPage(tools, { 'tools/action': () => ({ requestId: 'h', plan: { parameters: {} } }) }, { runs });
  const { body, studio, notices, asked, restore } = page;
  try {
    let answered = null;
    const check = studio.checkCharacter(runs[0], new AbortController().signal);
    void check.then(answer => (answered = answer));
    await settle();
    assert.equal(body.find('studio-check-question').length, 1);
    // The user goes to Vidéo: no question there, the button reads « Générer ».
    page.mode('video');
    assert.equal(body.find('studio-check-question').length, 0);
    assert.equal(body.find('studio-go-label')[0].textContent, 'Créer');
    page.prompt().value = 'une mouette au-dessus du port';
    page.prompt().oninput();
    await body.find('studio-go')[0].onclick();
    await settle();
    // Not taken for « OK », and nothing generated: the question is back, in Image.
    assert.equal(answered, null);
    assert.equal(asked.filter(([route]) => route === 'tools/action').length, 0);
    assert.equal(body.dataset.mode, 'image');
    assert.equal(body.find('studio-check-question').length, 1);
    assert.equal(notices.at(-1), 'Ce personnage vous convient ? Répondez d’abord : OK, Autre image ou Annuler.');
    // There, « OK » (the same button) keeps the character.
    await body.find('studio-go')[0].onclick();
    assert.deepEqual((await check).decision, 'ok');
  } finally {
    restore();
  }
});

test('« Modifier » chooses a model that takes an image when the one in hand takes none; held while Moodix AI proposes an image', async () => {
  const moss = { id: 'm', name: 'MOSS Image', verb: 'create_image', family: 'moss', direct: true, roles: {}, limits: sizes, size: { width: 1024, height: 1024 }, settings: [] },
    krea = { ...moss, id: 'k', name: 'Krea 2', family: 'krea2', roles: { source: { count: 1, media: ['image'] } } },
    runs = [{ id: 'fox', conversationId: 'c1', workflowId: 'x', prompt: 'un renard', parameters: {}, outputs: [{ originalUrl: '/fox.png', thumbUrl: '/fox.jpg', take: 3 }] }];
  const page = await studioPage({ create_image: [moss, krea] }, {}, { runs });
  const { body, studio, restore } = page;
  // (0.6.600) In the menu of its take in the Prises (of its tile in the Sortie before).
  const modify = () => takeMenuOf(page, 'fox').entry('Modifier'),
    slots = () => body.find('studio-slot').map(tile => tile.children[0].children[0]?.src ?? null);
  try {
    // MOSS Image is in hand: it takes no image. Krea 2 does.
    assert.equal(body.find('studio-model-pick')[0].value, 'm');
    assert.deepEqual(slots(), []);
    modify().onclick();
    // The model that takes it is chosen, the image is in its slot.
    assert.equal(body.find('studio-model-pick')[0].value, 'k');
    assert.deepEqual(slots(), ['/fox.jpg']);
    // While Moodix AI proposes an image, the slots are those of its proposal: held, and said (in its bubble).
    const answer = studio.propose(
      {
        requestId: 'q',
        approvalToken: 't',
        tool: 'create_image',
        workflowName: 'Krea 2',
        resolution: { width: 1024, height: 1024 },
        call: { id: 'call', type: 'function', function: { name: 'create_image', arguments: '{}' } },
        plan: { prompt: 'un phare', parameters: { prompt: 'un phare', width: 1024, height: 1024, seed: 3 }, editable: { prompt: true, parameters: [] }, references: [] },
      },
      new AbortController().signal,
    );
    await settle();
    assert.deepEqual(slots(), [null], 'the slots of the proposal: it has no image');
    const held = modify();
    assert.deepEqual(
      [held.attributes['aria-disabled'], held.dataset.tip],
      ['true', 'Moodix AI est en train de proposer'],
    );
    held.onclick();
    assert.deepEqual(slots(), [null]);
    studio.decline();
    assert.equal(await answer, 'deny');
  } finally {
    restore();
  }
  // No model takes an image to modify: « Modifier » is not offered.
  const alone = await studioPage({ create_image: [moss] }, {}, { runs });
  try {
    assert.deepEqual(takeMenuOf(alone, 'fox').words(), ['Ouvrir', 'Mettre dans la bobine', 'Changer d’angle', 'Upscale', 'Personnage', 'Lieu', 'Refaire', 'Copier le prompt', 'Télécharger', 'Supprimer']);
  } finally {
    alone.restore();
  }
});

test('the LoRAs of the user show on a proposal of Moodix AI and go with « Générer »; with none in the Studio, none is sent', async () => {
  const krea = { id: 'k', name: 'Krea 2', verb: 'create_image', family: 'krea2', styled: true, seeded: true, direct: true, roles: {}, limits: sizes, size: { width: 1024, height: 1024 }, settings: [] },
    sent = [];
  const page = await studioPage(
    { create_image: [krea] },
    {
      'tools/revise': ({ edits }) => (
        sent.push(edits), { requestId: 'q' + sent.length, approvalToken: 't' + sent.length, ...(edits.styles?.length ? { styles: edits.styles } : {}) }
      ),
    },
  );
  const { body, studio, restore } = page;
  const loras = () => body.find('studio-lora-pick').map(pick => pick.value),
    proposed = id =>
      studio.propose(
        {
          requestId: id,
          approvalToken: 't-' + id,
          tool: 'create_image',
          workflowName: 'Krea 2',
          resolution: { width: 1024, height: 1024 },
          call: { id: 'call-' + id, type: 'function', function: { name: 'create_image', arguments: '{}' } },
          plan: { prompt: 'un phare', parameters: { prompt: 'un phare', width: 1024, height: 1024, seed: 3 }, editable: { prompt: true, parameters: [] }, references: [] },
        },
        new AbortController().signal,
      );
  try {
    // A LoRA the user added by hand, then Moodix AI proposes an image with the same model.
    body.find('studio-lora-plus')[0].onclick();
    const first = proposed('a');
    await settle();
    // It shows on the proposal (it was hidden there, and the image was made without it).
    assert.deepEqual(loras(), ['a.safetensors']);
    await body.find('studio-go')[0].onclick();
    assert.equal(await first, 'once');
    assert.deepEqual(sent, [{ styles: [{ name: 'a.safetensors', strength: 1 }] }]);
    await studio.settled({ record: null });
    // Taken out on the next proposal: nothing to say to the server, which has none for it.
    const second = proposed('b');
    await settle();
    assert.deepEqual(loras(), ['a.safetensors']);
    body.find('studio-lora-drop')[0].onclick();
    assert.deepEqual(loras(), []);
    await body.find('studio-go')[0].onclick();
    assert.equal(await second, 'once');
    assert.equal(sent.length, 1, 'no LoRA in the Studio: nothing revised');
  } finally {
    restore();
  }
});

test('an image of a series the user asked for goes by itself, the setting off; lit while it is made', async () => {
  const krea = { id: 'k', name: 'Krea 2', verb: 'create_image', family: 'krea2', seeded: true, direct: true, roles: {}, limits: sizes, size: { width: 1024, height: 1024 }, settings: [] };
  const page = await studioPage({ create_image: [krea] }, {}, { runs: [], targets: true });
  const { studio, restore } = page;
  try {
    const answer = studio.propose(
      {
        requestId: 'q2',
        approvalToken: 't',
        tool: 'create_image',
        workflowName: 'Krea 2',
        // Marked so by the server for every image of a series after a first one started (0.6.538, next).
        autoAllow: true,
        series: { id: 's', index: 2, total: 3 },
        resolution: { width: 1024, height: 1024 },
        call: { id: 'call', type: 'function', function: { name: 'create_image', arguments: '{}' } },
        plan: { prompt: 'a whale', parameters: { prompt: 'a whale', width: 1024, height: 1024, seed: 3 }, editable: { prompt: true, parameters: [] }, references: [] },
      },
      new AbortController().signal,
    );
    // No « Générer » to press: it starts once set (« auto », the server deciding: 0.6.538).
    assert.equal(await answer, 'auto');
    // (0.6.539) What it set stays lit while it is made.
    assert.deepEqual(litOf(page).sort(), ['kind', 'prompt']);
    // Made: its light goes.
    const made = { id: 'r9', mediaType: 'image', prompt: 'a whale', parameters: {} };
    made.outputs = [{ originalUrl: '/r9.png' }];
    await studio.settled({ record: made });
    assert.deepEqual(litOf(page), []);
    assert.deepEqual(page.body.find('studio-stop-word'), []);
  } finally {
    restore();
  }
});

test('(0.6.538) the first image of a series waits for « Générer » when the server says so', async () => {
  const size = { width: 1024, height: 1024 },
    krea = { id: 'k', name: 'Krea 2', verb: 'create_image', family: 'krea2', seeded: true, direct: true, roles: {} };
  Object.assign(krea, { limits: sizes, size, settings: [] });
  const options = { runs: [], targets: true },
    { studio, body, restore } = await studioPage({ create_image: [krea] }, {}, options);
  try {
    let answered = null;
    const answer = studio.propose(
      {
        requestId: 'q1',
        approvalToken: 't',
        tool: 'create_image',
        workflowName: 'Krea 2',
        autoAllow: false,
        series: { id: 's', index: 1, total: 3 },
        resolution: size,
        call: { id: 'call', type: 'function', function: { name: 'create_image', arguments: '{}' } },
        plan: {
          prompt: 'a whale',
          parameters: { prompt: 'a whale', ...size, seed: 3 },
          editable: { prompt: true, parameters: [] },
          references: [],
        },
      },
      new AbortController().signal,
    );
    void answer.then(decision => (answered = decision));
    await settle();
    assert.equal(answered, null, 'nothing starts by itself');
    assert.equal(body.find('studio-stop').length, 0);
    await body.find('studio-go')[0].onclick();
    assert.equal(await answer, 'once');
  } finally {
    restore();
  }
});

/**
 * Krea 2 as the Studio is told of it (lib/tool-catalog.mjs, studio): its denoise left to the
 * assistant between 0.6 and 0.7, read by the model only with an image to modify.
 */
const kreaWithDenoise = () => ({
  id: 'k',
  name: 'Krea 2',
  verb: 'create_image',
  family: 'krea2',
  seeded: true,
  direct: true,
  styled: true,
  roles: { source: { count: 1, media: ['image'], many: false } },
  inputs: { img2img: 'source' },
  limits: sizes,
  size: { width: 1024, height: 1024 },
  settings: [{ key: 'denoise', type: 'number', min: 0.6, max: 0.7, default: 0.6, onlyWith: { role: 'img2img', otherwise: 1 } }],
  loras: [],
});
const denoiseBar = body => body.find('studio-bar').find(bar => bar.dataset.ai === 'setting-denoise');
/**
 * « Débruitage » as the Studio shows it: its value, whether it answers, what its tip says (under the
 * pointer and on the focus: no line under it any more, 0.6.92), read by screen readers too.
 * (0.6.205, capture 99) It lives in the window of the image to modify, opened here by a click on its case
 * when it is not, and nowhere else: null while no image is given (not read, so not shown; it was greyed
 * under « Plus de réglages », « Sert seulement avec une image à modifier. »).
 */
const denoiseShown = body => {
  assert.deepEqual(
    body.find('studio-rare').flatMap(rare => rare.find('studio-fine')),
    [],
    'never under « Plus de réglages »',
  );
  if (!/is-filled/.test(body.find('studio-slot')[0]?.className ?? '')) {
    assert.deepEqual([body.find('studio-fine').length, denoiseBar(body)], [0, undefined], 'no bar without its image');
    return null;
  }
  if (!body.find('studio-piece-window').length) body.find('studio-slot-pick')[0].onclick();
  const [line] = body.find('studio-piece-window')[0].find('studio-fine'),
    tip = line.find('studio-bar-line')[0].title;
  assert.deepEqual(line.find('studio-fine-note'), [], 'no line under the bar');
  assert.equal(line.find('sr-only')[0]?.textContent, tip, 'what its tip says, for screen readers');
  assert.doesNotMatch(line.className, /is-idle/);
  return [denoiseBar(body).attributes['aria-valuetext'], !denoiseBar(body).disabled, tip];
};
/** The bar moved to `place` (its hundredths from 0,60), its window opened for it. */
const setDenoise = (body, place) => {
  denoiseShown(body);
  denoiseBar(body).value = String(place);
  denoiseBar(body).oninput();
};
const DENOISE_HELP = '0,6 garde la composition et change l’ambiance ; 0,7 laisse la composition changer.';
const pasteImage = async (body, name = 'a.png') => {
  body.find('studio-write')[0].onpaste({ clipboardData: { files: [{ name, type: 'image/png' }] }, preventDefault() {} });
  await settle();
};
const handRoutes = {
  'tools/action': () => ({ requestId: 'q', plan: { parameters: {} } }),
  'tools/execute': () => ({ id: 'j', state: 'error', error: 'rien' }),
};

test('« Débruitage » of Krea 2 in the window of the image to modify (0.6.205): nowhere while no image is given, live with one, sent by hand only then', async () => {
  const page = await studioPage({ create_image: [kreaWithDenoise()] }, handRoutes);
  const { body, asked, restore } = page;
  const sent = async () => {
    await body.find('studio-go')[0].onclick();
    await settle();
    return asked.findLast(([route]) => route === 'tools/action')[1].arguments;
  };
  try {
    page.prompt().value = 'un escalier la nuit';
    page.prompt().oninput();
    body.find('studio-more-pill')[0].onclick();
    // No image to modify: the engine does not read it, the Studio does not show it (a setting is shown where
    // it is read): no bar, under « Plus de réglages » or elsewhere, and nothing says « Sert seulement… ».
    assert.equal(denoiseShown(body), null);
    assert.deepEqual(body.find('studio-rare')[0].find('is-idle'), []);
    let args = await sent();
    assert.deepEqual([args.source, args.denoise], [undefined, undefined]);
    // An image put in « image à modifier »: its window has the bar, from 0,60 to 0,70 by hundredths, which
    // says what its ends do in its tip; no mark of what Moodix AI may set (0.6.92).
    await pasteImage(body);
    assert.match(body.find('studio-slot')[0].className, /is-filled/);
    assert.deepEqual(denoiseShown(body), ['0,60', true, DENOISE_HELP]);
    const [pane] = body.find('studio-piece-window');
    assert.deepEqual(pane.children.map(part => part.className), ['studio-window-title', 'studio-fine', 'studio-window-foot']);
    // Its help beside the window (as the reason of a greyed choice of a list): above the bar, it covered the
    // name of the window.
    assert.equal(pane.find('studio-bar-line')[0].dataset.tipSide, 'right');
    assert.equal(pane.find('studio-bar-label')[0].textContent, 'Débruitage');
    assert.deepEqual(body.find('ai-mark'), []);
    assert.deepEqual([denoiseBar(body).min, denoiseBar(body).max], ['0', '10']);
    // Left as it is, the workflow's own value is used: nothing to send. Moved, it goes with « Générer ».
    args = await sent();
    assert.deepEqual([args.source, args.denoise], [{ resource: 'r1' }, undefined]);
    setDenoise(body, 5);
    assert.deepEqual(denoiseShown(body), ['0,65', true, DENOISE_HELP]);
    args = await sent();
    assert.deepEqual([args.source, args.denoise], [{ resource: 'r1' }, 0.65]);
    setDenoise(body, 10);
    assert.equal((await sent()).denoise, 0.7);
    // The image taken back: no bar any more, its value kept, and no longer sent.
    body.find('studio-slot-remove')[0].onclick();
    assert.equal(denoiseShown(body), null);
    args = await sent();
    assert.deepEqual([args.source, args.denoise], [undefined, undefined]);
    await pasteImage(body, 'b.png');
    assert.deepEqual(denoiseShown(body), ['0,70', true, DENOISE_HELP]);
    assert.equal((await sent()).denoise, 0.7);
  } finally {
    restore();
  }
});

test('a decimal setting between two close bounds is a bar; a wider one, or one fixed in its workflow, is not', async () => {
  const krea = kreaWithDenoise();
  // (A workflow of the user's: the denoise fixed there is no setting of the Studio at all.)
  const fixed = { ...kreaWithDenoise(), id: 'f', name: 'Krea fixe', settings: [{ key: 'steps', type: 'number', min: 1, max: 50, default: 8 }] };
  const { body, restore } = await studioPage({ create_image: [krea, fixed] });
  try {
    body.find('studio-more-pill')[0].onclick();
    // (0.6.205: the denoise is read with the image to modify, its bar is in the window of that image.)
    await pasteImage(body);
    assert.deepEqual(denoiseShown(body), ['0,60', true, DENOISE_HELP]);
    assert.equal(body.find('studio-fine').length, 1);
    const pick = body.find('studio-model-pick')[0];
    pick.value = 'f';
    pick.onchange();
    // (Its window stays open: this model takes the image too, with nothing to set with it.)
    assert.deepEqual([body.find('studio-piece-window').length, body.find('studio-fine').length], [1, 0]);
    assert.equal(denoiseBar(body), undefined);
    assert.equal(body.find('studio-rare')[0].find('studio-field').length, 1, 'its steps, in their field as before');
    // Its name alone, without the mark of Moodix AI (0.6.92).
    assert.deepEqual(body.find('studio-rare')[0].find('studio-label')[0].children, []);
  } finally {
    restore();
  }
});

test('(0.6.205) a setting the engine reads with one piece alone is set in the window of that piece; one read with two, or with none, stays under « Plus de réglages »', async () => {
  // (Capture 109, his answer 7 of 21/11: « Influence de l’image de fin » in the window of the end of LTX 2.5; that
  // of the start by symmetry. « Compression des images (CRF) » is read with either: it stays where it was.)
  const image = { count: 1, media: ['image'] },
    ltx = {
      id: 'l',
      name: 'LTX 2.5',
      family: 'ltx25',
      seeded: true,
      limits: sizes,
      size: { width: 768, height: 448 },
      lengths: { seconds: [121 / 24], standard: 121 / 24 },
      roles: { start_image: image, end_image: image },
      settings: [
        { key: 'start_strength', type: 'number', min: 0, max: 1, default: 1, onlyWith: { role: 'start_image' } },
        { key: 'end_strength', type: 'number', min: 0, max: 1, default: 1, onlyWith: { role: 'end_image' } },
        { key: 'image_compression', type: 'integer', min: 0, max: 51, default: 33, onlyWith: { roles: ['start_image', 'end_image'] } },
        // (Read with a clip to continue, which a new video has not: no piece of this model, it stays here.)
        { key: 'overlap_frames', type: 'integer', choices: [1, 9, 17], default: 9, onlyWith: { role: 'source_video' } },
        // (A bar read with either image: under « Plus de réglages » too, greyed there while neither is given.)
        { key: 'blend', type: 'number', min: 0, max: 1, default: 0.5, onlyWith: { roles: ['start_image', 'end_image'] } },
        { key: 'steps', type: 'integer', min: 1, max: 50, default: 8 },
      ],
    };
  const page = await studioPage({ create_video: [ltx] }, handRoutes);
  const { body, asked, restore } = page;
  try {
    page.mode('video');
    body.find('studio-more-pill')[0].onclick();
    // Each line of « Plus de réglages » by its name, and whether it is greyed: (0.6.600) its block of the window of the
    // Réglages, under the length.
    const rare = () => body.find('studio-set-rare')[0].children.map(line => [(line.find('studio-bar-label')[0] ?? line.find('studio-label')[0]).textContent, /is-idle/.test(line.className)]),
      pane = () => body.find('studio-piece-window')[0],
      bars = () => (pane()?.find('studio-fine') ?? []).map(line => [line.find('studio-bar-label')[0].textContent, line.find('studio-bar')[0].dataset.ai, line.find('studio-bar')[0].attributes['aria-valuetext']]),
      drop = async (index, name) => {
        body.find('studio-slot')[index].ondrop({ preventDefault() {}, stopPropagation() {}, dataTransfer: { files: [{ name }], setData() {} } });
        await new Promise(resolve => setTimeout(resolve, 5));
      },
      sent = async () => {
        await body.find('studio-go')[0].onclick();
        await settle();
        return asked.findLast(([route]) => route === 'tools/action')[1].arguments;
      };
    page.prompt().value = 'Un phare';
    page.prompt().oninput();
    // Nothing given: the two influences are nowhere; the compression, read with a start or an end, is greyed.
    assert.deepEqual(rare(), [['Compression des images (CRF)', true], ['Images de chevauchement', true], ['blend', true], ['Étapes', false], ['Seed', false]]);
    // (Its reason above its line, as every tip of the column: only a bar in a window says it beside the window.)
    const [greyed] = body.find('studio-set-rare')[0].find('studio-bar-line');
    assert.deepEqual([greyed.title, greyed.dataset.tipSide], ['Sert seulement avec l’entrée « Image de début » ou « Image de fin ».', undefined]);
    assert.deepEqual(body.find('studio-fine').length, 1);
    // The start given: its window has its influence, on a bar; the compression is read now.
    await drop(0, 'debut.png');
    body.find('studio-slot-pick')[0].onclick();
    assert.deepEqual([pane().attributes['aria-label'], bars()], ['Image de début', [['Influence de l’image de début', 'setting-start_strength', '1,00']]]);
    assert.deepEqual(pane().children.map(part => part.className), ['studio-window-title', 'studio-fine', 'studio-window-foot']);
    assert.deepEqual(rare(), [['Compression des images (CRF)', false], ['Images de chevauchement', true], ['blend', false], ['Étapes', false], ['Seed', false]]);
    // The end given: its own window, its own influence.
    await drop(1, 'fin.png');
    body.find('studio-slot-pick')[1].onclick();
    assert.deepEqual([pane().attributes['aria-label'], bars()], ['Image de fin', [['Influence de l’image de fin', 'setting-end_strength', '1,00']]]);
    // Moved, it goes with « Générer »; the start, left as it is, sends nothing of its own.
    const [bar] = pane().find('studio-bar');
    bar.value = '50';
    bar.oninput();
    let args = await sent();
    assert.deepEqual([args.end_strength, 'start_strength' in args, Boolean(args.end_image)], [0.5, false, true]);
    // The end taken back: its influence is no longer sent, nor shown anywhere.
    body.find('studio-slot')[1].find('studio-slot-remove')[0].onclick();
    args = await sent();
    assert.deepEqual(['end_strength' in args, 'end_image' in args, body.find('studio-piece-window').length], [false, false, 0]);
  } finally {
    restore();
  }
  // (0.6.207) In a continuation, what is read with its clip is set in the window of that clip, « À prolonger »,
  // no longer under « Plus de réglages ».
  const { tools, runs } = continuing();
  Object.assign(tools.extend_video[0], {
    inputs: { source_video: 'source' },
    settings: [{ key: 'overlap_frames', type: 'integer', choices: [1, 9, 17], default: 9, onlyWith: { role: 'source_video' } }],
  });
  const suite = await studioPage(tools, {}, { runs });
  try {
    suite.mode('video');
    prolonger(suite).onclick();
    assert.deepEqual(suite.body.find('studio-rare').flatMap(rare => rare.find('studio-field')), []);
    assert.deepEqual(
      prolongWindow(suite.body).pane.find('studio-field').map(line => [line.find('studio-label')[0].textContent, /is-idle/.test(line.className), line.children[1].value]),
      [['Images de chevauchement', false, '9']],
    );
  } finally {
    suite.restore();
  }
});

test('(0.6.205) a proposal of Moodix AI that sets a bar of « Plus de réglages » opens it; one set with a piece does not', async () => {
  const krea = kreaWithDenoise();
  krea.settings.push({ key: 'shift', type: 'number', min: 0, max: 1, default: 0.5 });
  const page = await studioPage({ create_image: [krea] }, {}, { runs: [], targets: true });
  const { body, studio, restore } = page;
  try {
    const proposal = kreaProposal({ denoise: 0.7 });
    proposal.plan.parameters.shift = 0.8;
    proposal.plan.editable.parameters.push({ key: 'shift', type: 'number', value: 0.8, min: 0, max: 1 });
    const answer = studio.propose(proposal, new AbortController().signal);
    await until(setAndWaiting(page));
    const shift = body.find('studio-bar').find(bar => bar.dataset.ai === 'setting-shift');
    assert.deepEqual(
      [body.find('studio-more-pill')[0].attributes['aria-expanded'], body.find('studio-rare')[0].hidden, shift.attributes['aria-valuetext']],
      ['true', false, '0,80'],
    );
    // (Its help above it, as every bar of the column: only a bar in a window says it beside the window.)
    assert.equal(body.find('studio-rare')[0].find('studio-bar-line')[0].dataset.tipSide, undefined);
    // « Débruitage » is not among them: in the window of its image, set first. (0.6.206)
    // One thing open at a time: that window closed for « Plus de réglages », the last one set.
    assert.deepEqual(body.find('studio-rare')[0].find('studio-bar').map(bar => bar.dataset.ai), ['setting-shift']);
    assert.deepEqual(body.find('studio-piece-window'), []);
    body.find('studio-slot-pick')[0].onclick();
    assert.deepEqual(
      [body.find('studio-piece-window').map(pane => pane.find('studio-bar')[0].attributes['aria-valuetext']), body.find('studio-rare')[0].hidden],
      [['0,70'], true],
    );
    studio.decline();
    assert.equal(await answer, 'deny');
  } finally {
    restore();
  }
  // The other way round (a model whose settings come in that order), the bar of « Plus de réglages » first,
  // then the one of the piece: that window is the one left open, « Plus de réglages » closed for it.
  const reversed = kreaWithDenoise();
  reversed.settings.unshift({ key: 'shift', type: 'number', min: 0, max: 1, default: 0.5 });
  const other = await studioPage({ create_image: [reversed] }, {}, { runs: [], targets: true });
  try {
    const proposal = kreaProposal({ denoise: 0.62 });
    proposal.plan.parameters.shift = 0.3;
    proposal.plan.editable.parameters.push({ key: 'shift', type: 'number', value: 0.3, min: 0, max: 1 });
    const answer = other.studio.propose(proposal, new AbortController().signal);
    await until(setAndWaiting(other));
    assert.deepEqual(
      [
        other.body.find('studio-piece-window').map(pane => pane.find('studio-bar')[0].attributes['aria-valuetext']),
        other.body.find('studio-rare')[0].hidden,
        other.body.find('studio-more-pill')[0].attributes['aria-expanded'],
      ],
      [['0,62'], true, 'false'],
    );
    other.studio.decline();
    assert.equal(await answer, 'deny');
  } finally {
    other.restore();
  }
});

test('(0.6.206) « Plus de réglages » is a window: it closes at a press outside the Réglages and at Échap, one thing open at a time; the pointer of Moodix AI opens it for any of its settings', async () => {
  // (Captures 110 and 111. Under its pill, its lines made the column of the Réglages scroll.)
  const krea = kreaWithDenoise();
  krea.settings.push({ key: 'steps', type: 'integer', min: 1, max: 50, default: 8 });
  const page = await studioPage({ create_image: [krea] }, {});
  const { body, studio, pagePointers, pageKeys, restore } = page;
  try {
    // (0.6.600) The window of the Réglages under its icon: its lines shown (the window itself is shown above the page
    // once laid out, showMore).
    const pill = () => body.find('studio-more-pill')[0],
      open = () => [!body.find('studio-rare')[0].hidden, pill().attributes['aria-expanded']],
      press = target => {
        pagePointers.forEach(listener => listener({ target }));
        // (Closed without drawing the Studio again, a press being a click too: seen once it is drawn.)
        studio.render();
      },
      // (A key as the page hears it: once taken, `defaultPrevented` says so to those that hear it after.)
      key = (name, target = {}) => {
        const event = {
          key: name,
          target,
          taken: 0,
          defaultPrevented: false,
          preventDefault() {
            this.taken++;
            this.defaultPrevented = true;
          },
        };
        pageKeys.forEach(listener => listener(event));
        studio.render();
        return event.taken;
      };
    assert.deepEqual(open(), [false, 'false']);
    pill().onclick();
    assert.deepEqual(open(), [true, 'true']);
    // A press in the Réglages leaves it open (a format changed with it open, as when its lines were under its
    // pill); a press anywhere else closes it. (0.6.600) In its window or on its icon.
    press({ closest: selector => (selector === '.studio-settings-window, .studio-settings-pick' ? {} : null) });
    assert.deepEqual(open(), [true, 'true']);
    press({ closest: () => null });
    assert.deepEqual(open(), [false, 'false']);
    // Échap closes it and is taken; a list open in it takes Échap first. (0.6.600: no « ··· » of the formats any more.)
    pill().onclick();
    assert.equal(key('Escape', { closest: selector => (selector === '[role="listbox"]' ? {} : null) }), 0);
    assert.deepEqual(open(), [true, 'true']);
    assert.equal(key('Escape'), 1);
    assert.deepEqual(open(), [false, 'false']);
    assert.equal(key('Escape'), 0, 'nothing open: left to the page');
    // One thing open at a time: the window of a piece closes for it, and it for the window of a piece.
    await pasteImage(body);
    body.find('studio-slot-pick')[0].onclick();
    assert.equal(body.find('studio-piece-window').length, 1);
    pill().onclick();
    assert.deepEqual([open(), body.find('studio-piece-window').length], [[true, 'true'], 0]);
    body.find('studio-slot-pick')[0].onclick();
    assert.deepEqual([open(), body.find('studio-piece-window').length], [[false, 'false'], 1]);
    pill().onclick();
    pill().onclick();
    assert.deepEqual(open(), [false, 'false']);
    // One Échap closes one thing for the window of a piece too.
    body.find('studio-slot-pick')[0].onclick();
    assert.deepEqual([key('Escape'), body.find('studio-piece-window').length], [1, 0]);
  } finally {
    restore();
  }
  // A proposal that sets a field of it (« Étapes »): the window is opened for it, where the user sees the value.
  const proposed = await studioPage({ create_image: [krea] }, {}, { runs: [], targets: true });
  try {
    const proposal = kreaProposal({ image: false });
    proposal.plan.parameters.steps = 12;
    proposal.plan.editable.parameters.push({ key: 'steps', type: 'integer', value: 12, min: 1, max: 50 });
    const answer = proposed.studio.propose(proposal, new AbortController().signal);
    await until(setAndWaiting(proposed));
    const steps = proposed.body.find('studio-rare')[0].find('studio-field').map(line => [line.find('studio-label')[0].textContent, line.children[1].value]);
    assert.deepEqual(
      [proposed.body.find('studio-rare')[0].hidden, proposed.body.find('studio-more-pill')[0].attributes['aria-expanded'], steps],
      [false, 'true', [['Étapes', '12']]],
    );
    proposed.studio.decline();
    assert.equal(await answer, 'deny');
  } finally {
    proposed.restore();
  }
  // The length of a sound is on the bar of Durée, never among them (one rule for its lines and for the pointer).
  const sound = {
      id: 's',
      name: 'Bruitages',
      roles: {},
      seeded: true,
      settings: [
        { key: 'seconds', type: 'number', min: 1, max: 30, default: 10 },
        { key: 'steps', type: 'integer', min: 1, max: 50, default: 8 },
      ],
    },
    audio = await studioPage({ create_audio: [sound] }, {});
  try {
    audio.mode('audio');
    audio.body.find('studio-more-pill')[0].onclick();
    assert.deepEqual(
      audio.body
        .find('studio-set-rare')[0]
        .children.map(line => (line.find('studio-bar-label')[0] ?? line.find('studio-label')[0]).textContent),
      ['Étapes', 'Seed'],
    );
  } finally {
    audio.restore();
  }
});

/** A proposal of Moodix AI for Krea 2, as lib/tool-runtime.mjs describes it: with an image to modify, or none. */
function kreaProposal({ denoise = 0.7, image = true, id = 'q' } = {}) {
  const prompt = 'The same staircase at night.';
  return {
    requestId: id,
    approvalToken: 't-' + id,
    tool: 'create_image',
    workflowName: 'Krea 2',
    resolution: { width: 1024, height: 1024 },
    call: { id: 'call-' + id, type: 'function', function: { name: 'create_image', arguments: '{}' } },
    plan: {
      prompt,
      // Without an image the job says the denoise really used, 1, and lists no such setting.
      parameters: { prompt, width: 1024, height: 1024, seed: 7, steps: 8, denoise: image ? denoise : 1 },
      editable: {
        prompt: true,
        stages: [],
        parameters: [
          { key: 'width', type: 'integer', value: 1024 },
          { key: 'height', type: 'integer', value: 1024 },
          { key: 'seed', type: 'integer', value: 7 },
          ...(image ? [{ key: 'denoise', type: 'number', value: denoise, min: 0.6, max: 0.7 }] : []),
        ],
        references: image ? [[{ role: 'img2img', label: 'Image à modifier' }]] : [],
      },
      references: image
        ? [{ input: 'source', resource_id: 'kept', role: 'img2img', as: 'source', roleLabel: 'Image à modifier', label: '#ref2' }]
        : [],
    },
  };
}

test('Moodix AI sets « Débruitage », lit when named; changed, it goes with « Générer »; no image, none', async () => {
  const page = await studioPage(
    { create_image: [kreaWithDenoise()] },
    { 'tools/revise': ({ edits }) => ({ requestId: 'q2', approvalToken: 't2', revised: edits }) },
    { runs: [], targets: true },
  );
  const { body, studio, asked, restore } = page;
  const revisions = () => asked.filter(([route]) => route === 'tools/revise').map(([, sent]) => sent.edits);
  try {
    // 0.7 proposed with its image, named by its call: the bar is set, as its other settings, and lit (0.6.539).
    const named = kreaProposal({ denoise: 0.7 });
    named.call.function.arguments = JSON.stringify({ prompt: named.plan.prompt, denoise: 0.7 });
    let answer = studio.propose(named, new AbortController().signal);
    await until(setAndWaiting(page));
    assert.ok(litOf(page).includes('setting-denoise'), litOf(page).join(' | '));
    // (0.6.205) The window of the image to modify was opened for it, and is left open: the user sees the value
    // set. « Plus de réglages » stays closed: it is not there.
    assert.deepEqual(body.find('studio-piece-window').map(pane => pane.attributes['aria-label']), ['Image à modifier']);
    assert.equal(body.find('studio-more-pill')[0].attributes['aria-expanded'], 'false');
    assert.match(body.find('studio-slot')[0].className, /is-filled/);
    assert.deepEqual(denoiseShown(body), ['0,70', true, DENOISE_HELP]);
    // The user lowers it before « Générer »: sent as their change, and nothing else.
    setDenoise(body, 6);
    await body.find('studio-go')[0].onclick();
    assert.equal(await answer, 'once');
    assert.deepEqual(revisions(), [{ denoise: 0.66 }]);
    await studio.settled({ record: null });

    // Proposed at the value the Studio shows already, its call naming nothing: nothing lit, nothing to send.
    answer = studio.propose(kreaProposal({ denoise: 0.66, id: 'r' }), new AbortController().signal);
    await until(setAndWaiting(page));
    assert.equal(litOf(page).includes('setting-denoise'), false, litOf(page).join(' | '));
    await body.find('studio-go')[0].onclick();
    assert.equal(await answer, 'once');
    assert.equal(revisions().length, 1);
    await studio.settled({ record: null });

    // A proposal without an image to modify (its job says 1): the Studio keeps its own value, shown
    // nowhere (no image, no bar), and sends nothing of it.
    answer = studio.propose(kreaProposal({ image: false, id: 's' }), new AbortController().signal);
    await until(setAndWaiting(page));
    assert.equal(litOf(page).includes('setting-denoise'), false);
    assert.equal(denoiseShown(body), null);
    await body.find('studio-go')[0].onclick();
    assert.equal(await answer, 'once');
    assert.equal(revisions().length, 1);
  } finally {
    restore();
  }
});

test('the settings of a take: one made without an image does not give its denoise of 1 to the Studio, one made from an image gives its own back', async () => {
  const take = (id, denoise, references = []) => ({
    id,
    conversationId: 'c1',
    workflowId: 'k',
    prompt: 'un escalier',
    parameters: { width: 1024, height: 1024, seed: 5, denoise, references },
    outputs: [{ originalUrl: `/${id}.png`, thumbUrl: `/${id}.jpg` }],
  });
  const from = [{ input: 'source', role: 'img2img', resource_id: 'kept' }];
  // The newest first: the conversation opens on a take made from nothing.
  const page = await studioPage({ create_image: [kreaWithDenoise()] }, handRoutes, {
    runs: [take('alone', 1)],
    resource: id => ({ id, label: '#ref2', name: 'escalier.png', previewUrl: '/preview/' + id, width: 1024, height: 1024 }),
  });
  const { body, studio, asked, restore } = page;
  try {
    body.find('studio-more-pill')[0].onclick();
    // Its record says 1 (the picture was made from nothing): no setting, and no bar without an image.
    assert.equal(denoiseShown(body), null);
    // A take made from an image at 0.65: its image back in its case, its denoise on the bar.
    studio.show(take('edited', 0.65, from));
    assert.match(body.find('studio-slot')[0].className, /is-filled/);
    assert.deepEqual(denoiseShown(body), ['0,65', true, DENOISE_HELP]);
    await body.find('studio-go')[0].onclick();
    await settle();
    const args = asked.findLast(([route]) => route === 'tools/action')[1].arguments;
    assert.deepEqual([args.source, args.denoise], [{ resource: 'kept' }, 0.65]);
    // A take made from nothing looked at after it: no bar; the Studio keeps 0,65 (not 1, nor 0,70), seen
    // again once an image is given.
    studio.show(take('alone', 1));
    assert.doesNotMatch(body.find('studio-slot')[0].className, /is-filled/);
    assert.equal(denoiseShown(body), null);
    await pasteImage(body);
    assert.deepEqual(denoiseShown(body), ['0,65', true, DENOISE_HELP]);
    // One made from an image by an older workflow, at a denoise beyond the bounds of today: the nearest.
    studio.show(take('older', 0.75, from));
    assert.deepEqual(denoiseShown(body), ['0,70', true, DENOISE_HELP]);
    studio.show(take('lower', 0.5, from));
    assert.deepEqual(denoiseShown(body), ['0,60', true, DENOISE_HELP]);
  } finally {
    restore();
  }
});

test('« Enregistrer » keeps « Débruitage » with the other settings of the model, the case empty or not, and gives it back within its bounds', async () => {
  const posted = [];
  const save = {
    'studio/preset': request => {
      posted.push(request);
      return { workflow: request.workflow, preset: { ...request.preset, savedAt: 'maintenant' } };
    },
  };
  const first = await studioPage({ create_image: [kreaWithDenoise()] }, save);
  try {
    const { body } = first,
      disk = () => body.find('studio-save')[0];
    body.find('studio-more-pill')[0].onclick();
    // Not set yet: the disk is quiet. Set with an image: something to save.
    assert.equal(disk().dataset.state, 'still');
    await pasteImage(body);
    assert.equal(disk().dataset.state, 'still', 'an image in its case is no setting of the model');
    setDenoise(body, 5);
    assert.equal(disk().dataset.state, 'changed');
    // The image taken back, then saved: kept all the same, a setting of the model.
    body.find('studio-slot-remove')[0].onclick();
    assert.equal(denoiseShown(body), null);
    await disk().onclick();
    await settle();
    assert.deepEqual(posted[0], {
      workflow: 'k',
      preset: { format: '1:1', size: '1024x1024', seed: '', styles: [], settings: { denoise: 0.65 } },
    });
    assert.equal(disk().dataset.state, 'saved');
  } finally {
    first.restore();
  }
  // Never set: nothing of it is kept (the workflow's own value is used).
  const untouched = await studioPage({ create_image: [kreaWithDenoise()] }, save);
  try {
    await untouched.body.find('studio-save')[0].onclick();
    await settle();
    assert.deepEqual(Object.keys(posted[1].preset), ['format', 'size', 'seed', 'styles']);
  } finally {
    untouched.restore();
  }
  // Given back the first time the model is shown: at that value on its bar, once an image is given.
  const shownWith = async settings => {
    const page = await studioPage({ create_image: [kreaWithDenoise()] }, save, {
      presets: {
        k: { format: '1:1', size: '1024x1024', seed: '7', styles: [], ...(settings ? { settings } : {}), savedAt: 'hier' },
      },
    });
    try {
      page.body.find('studio-more-pill')[0].onclick();
      assert.equal(page.body.find('studio-seed')[0].children[1].value, '7');
      assert.equal(denoiseShown(page.body), null);
      await pasteImage(page.body);
      return [...denoiseShown(page.body), page.body.find('studio-save')[0].dataset.state];
    } finally {
      page.restore();
    }
  };
  assert.deepEqual(await shownWith({ denoise: 0.68 }), ['0,68', true, DENOISE_HELP, 'still']);
  // Saved when the workflow allowed more: within the bounds of today (no longer what is saved).
  assert.deepEqual(await shownWith({ denoise: 0.9 }), ['0,70', true, DENOISE_HELP, 'changed']);
  // Settings saved before the denoise was one of them: its default, and nothing « changed ».
  assert.deepEqual(await shownWith(null), ['0,60', true, DENOISE_HELP, 'still']);
});

/** Every element under `root` (its controls too, whatever their class). */
const under = root => [root, ...(root.children ?? []).flatMap(child => (child && typeof child === 'object' ? under(child) : []))];
/** A take of the Chat as the page tells the Studio of it (app.js, chatTake): its request, its step. */
const chatTakeOf = (request, step = {}) => ({ request, running: true, label: '', fraction: null, preview: null, ended: null, ...step });
const still = { id: 'w', name: 'Image', roles: {}, limits: sizes, direct: true, size: { width: 1024, height: 1024 }, settings: [], seeded: true };
const lighthouse = {
  id: 'r1',
  conversationId: 'c1',
  mediaType: 'video',
  workflowId: 'v',
  workflowName: 'Clip',
  prompt: 'Un phare dans la tempête',
  parameters: { width: 768, height: 448, frames: 121, fps: 24, seed: 7 },
  outputs: [{ originalUrl: '/r1.mp4', thumbUrl: '/r1.jpg', take: 3 }],
};

test('a take asked in the Chat is followed on the screen of the Studio, the panel left to the user (0.6.96, 22/12)', async () => {
  // Chat and Studio are two views of one conversation: during a take asked in the Chat its Studio
  // showed it nowhere (its screen empty, the settings of before, the miniature in its corner).
  const { clip, request } = proposalOf({ prompt: 'Un phare dans la tempête' });
  let take = null;
  const stopped = [];
  const page = await studioPage({ create_image: [still], create_video: [clip] }, {}, { extra: { making: () => take, stopTurn: () => stopped.push(true) } });
  const { body, studio } = page;
  const ai = key => under(body).find(item => item.dataset?.ai === key);
  try {
    // What the user was writing in it, in Image.
    page.prompt().value = 'mon brouillon';
    page.prompt().oninput();
    // Asked, not begun (a card waiting in the Chat): nothing to follow.
    take = chatTakeOf(request, { running: false });
    studio.watch();
    assert.equal(studio.busy(), false);
    // Begun: its screen follows it, and how long since its go; the panel is not touched.
    Object.assign(take, { running: true, label: 'Génération · 3/8', fraction: 0.4, preview: '/media/job-preview/j/3', time: { ms: 12400, running: true } });
    studio.watch();
    assert.equal(studio.busy(), true);
    assert.deepEqual([body.dataset.mode, page.prompt().value], ['image', 'mon brouillon']);
    assert.equal(body.find('studio-progress')[0].textContent, 'Génération · 3/8');
    assert.equal(body.find('studio-elapsed')[0]?.textContent, '12 s', 'its time, as its card counts it (0.6.93)');
    // « Créer ensuite »: what is written goes after it; « Arrêter » stops it with its turn.
    assert.deepEqual([body.find('studio-go')[0].disabled, body.find('studio-go-label')[0].textContent], [false, 'Créer ensuite']);
    body.find('studio-stop')[0].onclick();
    assert.deepEqual(stopped, [true]);
    // It does not hold the Studio: the conversation's.
    assert.equal(studio.holds(), false);
    assert.equal(studio.heldFor(), null);
    // Its next step, as it comes (nothing new: nothing drawn again).
    Object.assign(take, { label: 'Génération · 5/8', time: { ms: 75200, running: true } });
    studio.watch();
    studio.render();
    assert.equal(body.find('studio-progress')[0].textContent, 'Génération · 5/8');
    assert.equal(body.find('studio-elapsed')[0]?.textContent, '1 min 15 s');
    const drawn = body.find('studio-go')[0];
    studio.watch();
    assert.equal(body.find('studio-go')[0], drawn);
    // Over while the Studio is not on screen: as it was, then its take with its settings once it comes.
    page.runs.push(lighthouse);
    Object.assign(take, { running: false, ended: { type: 'done', record: lighthouse, message: '' } });
    studio.watch();
    assert.equal(studio.busy(), false);
    assert.equal(body.dataset.mode, 'image');
    assert.equal(page.prompt().value, 'mon brouillon');
    assert.equal(body.find('studio-elapsed').length, 0, 'no count without a take being made');
    await studio.open();
    assert.equal(body.dataset.mode, 'video');
    assert.equal(page.prompt().value, 'Un phare dans la tempête');
    assert.deepEqual(studio.screenTake(), { take: 3, media: 'video' });
    // Its seed drawn again, as for any take (it was not named).
    assert.equal(ai('seed').value, '');
  } finally {
    page.restore();
  }
});

test('the take of the Chat followed with the Studio on screen: another conversation meanwhile, then its take there at once, or why it failed (0.6.96)', async () => {
  const { clip, request } = proposalOf({ prompt: 'Un phare' });
  let take = null,
    shown = 'c1';
  const page = await studioPage(
    { create_image: [still], create_video: [clip] },
    {},
    { conversation: () => shown, extra: { making: () => (shown === 'c1' ? take : null) } },
  );
  const { body, studio } = page;
  globalThis.document.body.dataset = { view: 'studio' };
  try {
    take = chatTakeOf(request, { label: 'Génération · 1/8', fraction: 0.1 });
    studio.watch();
    assert.equal(studio.busy(), true);
    // Another conversation shown: its own Studio (not « Studio occupé »: the take holds it not).
    shown = 'c2';
    studio.conversationChanged();
    await settle();
    assert.equal(studio.busy(), false);
    assert.equal(body.find('studio-away').length, 0);
    assert.equal(page.prompt().value, '');
    // Back in c1: followed again, as it is now.
    Object.assign(take, { label: 'Génération · 5/8', fraction: 0.6 });
    shown = 'c1';
    studio.conversationChanged();
    await settle();
    assert.equal(studio.busy(), true);
    assert.equal(body.find('studio-progress')[0].textContent, 'Génération · 5/8');
    assert.equal(page.prompt().value, '', 'le panneau reste celui de l’utilisateur');
    // Made under the user's eyes: on the screen at once.
    page.runs.push({ ...lighthouse, prompt: 'Un phare' });
    Object.assign(take, { running: false, ended: { type: 'done', record: lighthouse, message: '' } });
    studio.watch();
    for (let tries = 0; !studio.screenTake() && tries < 40; tries++) await settle();
    assert.deepEqual(studio.screenTake(), { take: 3, media: 'video' });
    assert.equal(studio.busy(), false);
    // The next one fails: why, under its screen, as for a creation of the Studio.
    take = chatTakeOf({ ...request }, { label: 'Génération · 2/8', fraction: 0.2 });
    studio.watch();
    Object.assign(take, { running: false, ended: { type: 'failed', record: null, message: 'La mémoire vidéo a manqué.' } });
    studio.watch();
    assert.equal(studio.busy(), false);
    assert.equal(body.find('studio-error')[0]?.textContent, 'La mémoire vidéo a manqué.');
    // Never over a proposal of Moodix AI waiting in it.
    const answer = studio.propose({ ...request, requestId: 'q3' }, new AbortController().signal);
    await settle();
    take = chatTakeOf({ ...request }, { label: 'Génération · 1/8' });
    studio.watch();
    assert.equal(studio.proposing(), true);
    assert.equal(studio.busy(), false);
    studio.decline();
    assert.equal(await answer, 'deny');
  } finally {
    page.restore();
  }
});

test('followed again with its request, the Studio shows the settings it is made with; its take, its own (0.6.96)', async () => {
  // After a reload, or an image of a series made while the Studio was not on screen: the screen
  // followed it with the settings of the last take (or of the image before it).
  const { clip, request } = proposalOf({ prompt: 'Un phare' });
  const page = await studioPage({ create_video: [clip] });
  const { body, studio } = page;
  const ai = key => under(body).find(item => item.dataset?.ai === key);
  try {
    assert.equal(studio.followAgain(request), true);
    assert.equal(studio.heldFor(), 'c1');
    assert.equal(body.dataset.mode, 'video');
    assert.equal(page.prompt().value, 'Un phare');
    assert.equal(ai('seed').value, '7');
    // Made: the settings of its take, its seed drawn again (it was not named).
    page.runs.push({ ...lighthouse, prompt: 'Un phare' });
    await studio.settled({ record: lighthouse });
    assert.equal(page.prompt().value, 'Un phare');
    assert.equal(ai('seed').value, '');
    assert.deepEqual(studio.screenTake(), { take: 3, media: 'video' });
    // Nothing made: the seed of before back. (Its size shown as it is made, though not one of the list.)
    studio.followAgain({
      ...request,
      resolution: { width: 800, height: 448 },
      plan: { ...request.plan, parameters: { ...request.plan.parameters, width: 800, height: 448, seed: 9 } },
    });
    assert.equal(ai('seed').value, '9');
    // (0.6.518) None of the named resolutions: « ··· » lit, the size said as it is.
    assert.deepEqual([resolutionShown(body).size, resolutionShown(body).named], ['800 × 448', '···']);
    await studio.settled({ error: 'La génération a échoué.' });
    assert.equal(ai('seed').value, '');
  } finally {
    page.restore();
  }
});

/** (0.6.461) The models of the bobine, one by family: LTX 2.5, its workflow « v ». */
const ltxBobine = (roles = { start_image: { count: 1 } }) => [
  { family: 'ltx25', name: 'LTX 2.5', create_video: { id: 'v', name: 'Clip', roles, longest: 10.042 } },
];

test('what is being written in another mode stays when a take is made in the conversation, by the Bobine or by the Chat (0.6.192)', async () => {
  // (Found by the check of 21/11.) The conversation has an image already; the user writes a prompt in Image,
  // without making it. A video is made meanwhile (a take of the Bobine since 0.6.177, a take of the Chat since
  // 0.6.96): the Studio took the settings of the last take of every mode, and the old image came over what
  // was being typed. Only the mode of the take new to it now.
  const photo = { id: 'p1', conversationId: 'c0', mediaType: 'image', prompt: 'Un pêcheur', parameters: {}, outputs: [{ take: 3, originalUrl: '/media/p1', thumbUrl: '/thumb/p1' }] },
    clip = { id: 'v9', conversationId: 'c1', mediaType: 'video', workflowId: 'v', workflowName: 'Clip', prompt: 'Il lève les yeux.', parameters: { frames: 121, fps: 24 }, outputs: [{ take: 9, originalUrl: '/media/v9' }] },
    video = { id: 'v', name: 'Clip', roles: {}, limits: sizes, size: { width: 768, height: 448 }, settings: [], seeded: true },
    image = { id: 'i', name: 'Image', roles: {}, limits: sizes, size: { width: 1024, height: 1024 }, settings: [], seeded: true },
    older = { id: 'i1', conversationId: 'c1', workflowId: 'i', workflowName: 'Image', prompt: 'Une vieille image', parameters: { width: 1024, height: 1024 }, outputs: [{ take: 1, originalUrl: '/media/i1' }] };
  const draft = page => {
    page.mode('image');
    page.prompt().value = 'mon brouillon';
    page.prompt().oninput();
  };
  // A take of the Bobine.
  const kept = [],
    stored = {
      schemaVersion: 1, id: 'm1', name: 'Film', format: '16:9', width: 1344, height: 768, fps: 24, sounds: [],
      plans: [{ id: 'a', kind: 'video', todo: { prompt: 'Il lève les yeux.' }, from: 0, to: 5, frame: 'fit', volume: 1, photos: { start: { conversationId: 'c0', runId: 'p1', output: 0 } } }],
      createdAt: '2026-11-20T03:00:00.000Z',
      updatedAt: '2026-11-20T03:00:00.000Z',
    };
  const routes = new Proxy({}, {
    get: (_, route) =>
      typeof route !== 'string'
        ? undefined
        : route === 'tools/action'
          ? body => (body.estimate ? { workflowName: 'LTX 2.5', seconds: 5.042 } : proposalOf({ prompt: body.arguments.prompt }).request)
          : route === 'montages/save'
            ? body => (kept.push(body.montage), { ...body.montage, createdAt: 'a', updatedAt: 'b' })
            : /^montages\/m1$/.test(route)
              ? () => stored
              : /^montages$/.test(route)
                ? () => ({ montages: [{ id: 'm1', name: 'Film' }] })
                : undefined,
  });
  const runs = [older, photo];
  let page = await studioPage({ create_image: [image], create_video: [video] }, routes, {
    runs,
    // (0.6.461) The models of the bobine, one by family: the panel shows its take with the model of its family.
    video: ltxBobine(),
    run: async () => {
      runs.unshift(clip);
      return { record: clip };
    },
  });
  try {
    const desk = page.studio.bobine().desk();
    await until(() => desk.find('montage-piece').length === 1);
    draft(page);
    // (0.6.600) The take to create chosen on the timeline, set in the panel of creation, made by its « Créer ».
    desk.find('montage-piece')[0].onclick({ detail: 1 });
    assert.deepEqual([page.body.dataset.mode, page.prompt().value], ['video', 'Il lève les yeux.']);
    await page.body.find('studio-go')[0].onclick();
    await until(() => kept.some(montage => !montage.plans[0].todo));
    await until(() => page.body.dataset.mode === 'image');
    // Made, the panel lets it go: Image as it was being written (0.6.177: the Studio showed the take in Vidéo).
    assert.deepEqual([page.body.dataset.mode, page.prompt().value], ['image', 'mon brouillon']);
    page.mode('video');
    page.mode('image');
    assert.equal(page.prompt().value, 'mon brouillon');
  } finally {
    page.restore();
  }
  // A take of the Chat, the Studio not on screen: read when it opens.
  const { clip: chatClip, request } = proposalOf({ prompt: 'Un phare dans la tempête' });
  let take = null;
  const made = { id: 'r1', conversationId: 'c1', mediaType: 'video', workflowId: chatClip.id, workflowName: chatClip.name, prompt: 'Un phare dans la tempête', parameters: { width: 768, height: 448, frames: 121, fps: 24 }, outputs: [{ take: 2, originalUrl: '/media/r1' }] },
    chatRuns = [older];
  page = await studioPage({ create_image: [image], create_video: [chatClip] }, {}, { runs: chatRuns, extra: { making: () => take } });
  try {
    draft(page);
    take = chatTakeOf(request, { running: true });
    page.studio.watch();
    chatRuns.unshift(made);
    Object.assign(take, { running: false, ended: { type: 'done', record: made, message: '' } });
    page.studio.watch();
    await page.studio.open();
    assert.deepEqual([page.body.dataset.mode, page.prompt().value], ['video', 'Un phare dans la tempête']);
    page.mode('image');
    assert.equal(page.prompt().value, 'mon brouillon');
  } finally {
    page.restore();
  }
});

test('followed again before its tools are read (a page just reloaded), the Studio shows the settings of the take once they are (0.6.184)', async () => {
  // (Seen on the card on 21/11: the page reloaded during a take of the Bobine follows its job at once,
  // before the Studio has read its models. It stayed in Image, « En cours · 20 % » under the form of an
  // image, while LTX 2.5 made a video: what 0.6.96 and 0.6.177 had put right for a page that stays.)
  const { clip, request } = proposalOf({ prompt: 'Un phare' });
  const image = { id: 'i', name: 'Image', roles: {}, limits: sizes, size: { width: 1024, height: 1024 }, settings: [], seeded: true };
  const page = await studioPage({ create_image: [image], create_video: [clip] }, {}, { open: false });
  const { studio } = page;
  try {
    assert.equal(studio.followAgain(request), true);
    // Its tools read (the Studio opens, or reads ahead as the page does at launch): in Vidéo, its text, its seed.
    await studio.open();
    const ai = key => under(page.body).find(item => item.dataset?.ai === key);
    assert.deepEqual([page.body.dataset.mode, page.prompt().value, ai('seed').value, studio.busy()], ['video', 'Un phare', '7', true]);
    // Made: the settings of its take, as when its request was shown at once.
    page.runs.push({ ...lighthouse, prompt: 'Un phare' });
    await studio.settled({ record: lighthouse });
    assert.deepEqual([page.prompt().value, ai('seed').value, studio.screenTake()], ['Un phare', '', { take: 3, media: 'video' }]);
  } finally {
    page.restore();
  }
  // Read ahead by the page (prefetch), the Studio not on screen: the same, drawn when it comes.
  const ahead = await studioPage({ create_image: [image], create_video: [clip] }, {}, { open: false });
  try {
    ahead.studio.followAgain(request);
    await ahead.studio.prefetch();
    await ahead.studio.open();
    assert.deepEqual([ahead.body.dataset.mode, ahead.prompt().value], ['video', 'Un phare']);
    // Nothing made: the seed of before back, as for a request shown at once.
    const ai = key => under(ahead.body).find(item => item.dataset?.ai === key);
    await ahead.studio.settled({ error: 'La génération a échoué.' });
    assert.equal(ai('seed').value, '');
  } finally {
    ahead.restore();
  }
  // Its tools read, but before the engine was ready: no model of video is offered yet (the first reading of a
  // page). Nothing can be shown then; read again with its model, its settings are.
  const tools = { create_image: [image], create_video: [] };
  const early = await studioPage(tools);
  try {
    early.studio.followAgain(request);
    assert.equal(early.body.dataset.mode, 'image');
    tools.create_video = [clip];
    // (0.6.192) Read ahead by the page once the engine is ready (app.js: invalidate, then prefetch, never open):
    // drawn there. Nothing drew it while the take went on, and the Studio stayed in Image under « En cours ».
    early.studio.invalidate({ tools: true });
    await early.studio.prefetch();
    assert.deepEqual([early.body.dataset.mode, early.prompt().value], ['video', 'Un phare']);
  } finally {
    early.restore();
  }
});

test('drawn again, Réglages and Entrée stay where they were scrolled to; « Plus de réglages », a window, scrolls nothing (0.6.206)', async () => {
  // (0.6.102) Each drawing sent them back to their top, as the Sortie was before (0.6.92): a LoRA
  // switched, a setting changed, « Plus de réglages » opened at the foot of a long column.
  const blocks = new Map();
  let desk = null;
  // The page as it is laid out: each block of the desk on the page now, its scroll its own.
  const querySelector = selector => {
    const now = globalThis.document.getElementById('studio-body')?.children[0] ?? null;
    if (now !== desk) {
      desk = now;
      blocks.clear();
    }
    if (!blocks.has(selector))
      blocks.set(selector, {
        scrollTop: 0,
        scrollLeft: 0,
        into: [],
        scrollIntoView(options) {
          this.into.push(options);
        },
      });
    return blocks.get(selector);
  };
  const image = {
    id: 'w',
    name: 'Image',
    roles: {},
    limits: sizes,
    size: { width: 1024, height: 1024 },
    seeded: true,
    settings: [{ key: 'steps', type: 'integer', min: 1, max: 50, default: 8 }],
  };
  const page = await studioPage({ create_image: [image] }, {}, { querySelector });
  // (24/12) Les réglages sont une fenêtre, dont les lignes défilent.
  const settings = '#studio-view .studio-settings-window > .studio-rare',
    input = '#studio-view .studio-block.is-input',
    rare = '#studio-view .studio-rare';
  try {
    querySelector(settings).scrollTop = 140;
    querySelector(input).scrollTop = 60;
    page.studio.render();
    assert.notEqual(desk, null);
    assert.deepEqual([querySelector(settings).scrollTop, querySelector(input).scrollTop], [140, 60]);
    // (0.6.206) Opened: a window over the preview, the column is not scrolled to it (under its pill, it was
    // brought into sight, 0.6.102).
    page.body.find('studio-more-pill')[0].onclick();
    assert.equal(page.body.find('studio-rare')[0].hidden, false);
    assert.deepEqual([querySelector(rare).into, querySelector('#studio-view .studio-more-pill').into], [[], []]);
    assert.equal(querySelector(settings).scrollTop, 140);
    // Drawn again open (a setting changed): it stays where the user scrolled, nothing is brought.
    querySelector(settings).scrollTop = 300;
    page.studio.render();
    assert.deepEqual([querySelector(rare).into, querySelector(settings).scrollTop], [[], 300]);
    // Closed: nothing brought either.
    page.body.find('studio-more-pill')[0].onclick();
    assert.deepEqual(querySelector(rare).into, []);
  } finally {
    page.restore();
  }
});

test('a take to create of the bobine is made as a take of the Studio is, which follows it as it does a take of the Chat (0.6.142, 0.6.148, 0.6.177)', async () => {
  // (0.6.148) The Bobine (ex-Montage) is a page of its own beside the Studio, no fourth mode of it; the
  // Studio holds it all the same, because it creates its takes as its own. « Créer 1 prise » makes it at once.
  // (0.6.177, « studio ne suit pas exactement ce que fait bobine […] ça affiche Krea2 dans studio ») The Studio
  // stayed in the mode it was left in, a choice of the time the montage was one of its modes: it now follows
  // the take, in Vidéo with what it is made with, then shows it made, as for a take asked in the Chat.
  // (0.6.600, Studio et Bobine réunis, lot 4) No « À créer » any more: the take to create chosen on the timeline is set
  // in the panel of creation of the page, the bobine on the screen; « Créer » there makes it. Made, the panel lets it
  // go.
  // (The photo is a take of another conversation of the project: named as the Studio names such a take.)
  const photo = { id: 'p1', conversationId: 'c0', mediaType: 'image', prompt: 'Un pêcheur', parameters: {}, outputs: [{ take: 3, originalUrl: '/media/p1', thumbUrl: '/thumb/p1' }] },
    clip = { id: 'v9', conversationId: 'c1', mediaType: 'video', workflowId: 'v', workflowName: 'Clip', prompt: 'Il lève les yeux.', parameters: { frames: 121, fps: 24 }, outputs: [{ take: 9, originalUrl: '/media/v9' }] },
    video = { id: 'v', name: 'Clip', roles: { start_image: { count: 1, media: ['image'] }, end_image: { count: 1, media: ['image'] } }, limits: sizes, size: { width: 768, height: 448 }, settings: [], seeded: true },
    image = { id: 'i', name: 'Image', roles: {}, limits: sizes, size: { width: 1024, height: 1024 }, settings: [], seeded: true },
    // (0.6.461) The models of the bobine: the panel shows its take with the model of its family.
    models = ltxBobine({ start_image: { count: 1 }, end_image: { count: 1 }, reference: { count: 3 } });
  const page = async (outcome, extra = {}) => {
    const runs = [photo],
      kept = [],
      stored = {
        schemaVersion: 1, id: 'm1', name: 'Film', format: '16:9', width: 1344, height: 768, fps: 24, sounds: [],
        plans: [{ id: 'a', kind: 'video', todo: { prompt: 'Il lève les yeux.' }, from: 0, to: 5, frame: 'fit', volume: 1, photos: { start: { conversationId: 'c0', runId: 'p1', output: 0 } } }],
        // (0.6.181) When it was last kept: a take made since, that no page laid, is laid at its place.
        createdAt: '2026-11-20T03:00:00.000Z',
        updatedAt: '2026-11-20T03:00:00.000Z',
      };
    const routes = new Proxy({}, {
      get: (_, route) =>
        typeof route !== 'string'
          ? undefined
          : route === 'tools/action'
            ? body => (body.estimate ? { workflowName: 'LTX 2.5', seconds: 5.042 } : (asking.push(studio.body.dataset.mode), proposalOf({ prompt: body.arguments.prompt }).request))
            : route === 'tools/execute' && outcome.job
              ? () => outcome.job
            : route === 'montages/save'
              ? body => (kept.push(body.montage), { ...body.montage, createdAt: 'a', updatedAt: 'b' })
              : /^montages\/m1$/.test(route)
                ? () => stored
                : /^montages$/.test(route)
                  ? () => ({ montages: [{ id: 'm1', name: 'Film' }] })
                  : undefined,
    });
    const seen = [],
      // (0.6.177) The mode the Studio shows as the take is asked to the server.
      asking = [];
    let desk = null;
    const studio = await studioPage({ create_image: [image], create_video: [video] }, routes, {
      runs,
      video: models,
      // (`job`: no run of the page, the Studio asks the server itself and follows its job, as before 0.5.x.)
      run: outcome.job ? undefined : async (proposed, hooks) => {
        // (0.6.176) A run of the test's own: stopped by its signal, as the page's is.
        if (outcome.run) return outcome.run(proposed, hooks);
        // (0.6.182) With how long it has been in the making, as the server counts it.
        hooks.onProgress('Étape 2 sur 8', 0.25, null, { ms: 71800, running: true });
        seen.push({
          mode: studio.body.dataset.mode,
          prompt: studio.prompt().value,
          // (0.6.180) Said to the page: it writes « Bobine · Vidéo : … » in the conversation, for the model.
          bobine: hooks.bobine,
          // (0.6.181) And where its take goes there, for the server to keep with it.
          place: hooks.bobinePlace,
          // (0.6.600) The bobine on the screen, the take « En cours » on its track.
          screen: studio.page.atelier.dataset.screen,
          pieces: desk.find('montage-piece').map(piece => piece.children[0].textContent),
        });
        if (outcome.record) runs.push(outcome.record);
        return outcome;
      },
      extra,
    });
    desk = studio.studio.bobine().desk();
    await until(() => desk.find('montage-piece').length === 1);
    const actions = () => studio.asked.filter(([route]) => route === 'tools/action').map(([, sent]) => sent),
      // (0.6.600) The take to create chosen on the timeline: set in the panel of creation.
      choose = () => desk.find('montage-piece')[0].onclick({ detail: 1 }),
      go = () => studio.body.find('studio-go')[0];
    return { ...studio, desk, kept, seen, asking, actions, runs, choose, go };
  };
  let studio = await page({ record: clip });
  try {
    const { body, page: view, desk, kept, seen, asking, actions, choose, go } = studio;
    // The Studio: (0.6.600) Vidéo · Image · Son · 3D again, in its mode.
    assert.deepEqual(view['studio-kinds'].children.map(tab => tab.dataset.mode), ['video', 'image', 'audio', 'object']);
    assert.equal(body.dataset.mode, 'image');
    // What the user was writing in the Studio, in Image.
    studio.prompt().value = 'mon brouillon';
    studio.prompt().oninput();
    // Chosen on the timeline: in Vidéo, its text, its link at the left of the line of the model, the bobine on the
    // screen.
    choose();
    assert.deepEqual(
      [
        body.dataset.mode,
        studio.prompt().value,
        body.find('studio-reel-link-go')[0].children[0].textContent,
        view.atelier.dataset.screen,
      ],
      ['video', 'Il lève les yeux.', '↳ Début de la bobine', 'reel'],
    );
    // The model of the take, asked once to the server without making anything: in the conversation, as
    // its creation will be, its text left out (it does not choose the model).
    await until(() => actions().length === 1);
    assert.deepEqual(actions(), [
      { conversationId: 'c1', project: actions()[0].project, studio: true, name: 'create_video', estimate: true, size: { width: 1344, height: 768 }, arguments: { prompt: 'Prise.', intention: 'Prise d’une bobine, demandée dans la Bobine.', duration: 5, workflow: 'v', format: '16:9', start_image: { output: 'p1', conversation: 'c0' } } },
    ]);
    assert.deepEqual([desk.find('montage-piece')[0].children[0].textContent, body.find('studio-go-label')[0].textContent], ['', 'Créer']);
    await go().onclick();
    await until(() => kept.some(montage => !montage.plans[0].todo));
    // Asked as the Studio asks a clip: in the conversation, for the project, by the user's own hand, at the size of the film.
    const sent = actions().at(-1);
    assert.deepEqual([sent.conversationId, sent.studio, sent.name, sent.estimate, sent.size], ['c1', true, 'create_video', undefined, { width: 1344, height: 768 }]);
    assert.deepEqual(sent.arguments, { prompt: 'Il lève les yeux.', intention: 'Prise d’une bobine, demandée dans la Bobine.', duration: 5, workflow: 'v', format: '16:9', start_image: { output: 'p1', conversation: 'c0' } });
    // While it is made the bobine says it on the take; the Studio follows it, in Vidéo, with the text it is made with
    // (0.6.177: it showed Image and the draft of an image).
    assert.deepEqual(seen, [{ mode: 'video', prompt: 'Il lève les yeux.', bobine: true, place: { id: 'm1', plan: 'a', from: 0 }, screen: 'reel', pieces: ['En cours'] }]);
    // (In Vidéo from its first instant, before the server has said what it is made with.)
    assert.deepEqual(asking, ['video']);
    // Made: the take to create is the take made, kept as such.
    await until(() => desk.find('montage-piece')[0].children[0].textContent === 'Prise 9');
    assert.deepEqual([kept.at(-1).plans[0].source, kept.at(-1).plans[0].todo], [{ conversationId: 'c1', runId: 'v9', output: 0 }, undefined]);
    // (0.6.600) The panel lets it go: what the user was writing in Image is there again; the take made is at its place
    // on the bobine, on the screen.
    assert.deepEqual([body.dataset.mode, studio.prompt().value, view.atelier.dataset.screen, body.find('studio-reel-link').length], ['image', 'mon brouillon', 'reel', 0]);
  } finally {
    studio.restore();
  }
  // Made by a model the Studio does not list (its settings cannot be taken): on the screen all the same, (0.6.600) a
  // click on it in the Prises.
  studio = await page({ record: { ...clip, id: 'v10', workflowId: 'x', workflowName: 'Autre modèle', outputs: [{ take: 10, originalUrl: '/media/v10', thumbUrl: '/thumb/v10' }] } });
  try {
    const { desk, choose, go } = studio;
    choose();
    await go().onclick();
    await until(() => desk.find('montage-piece')[0].children[0].textContent === 'Prise 10');
    // (0.6.841) Carried from the Prises to the screen of the bobine and dropped there (a click opens it in the window of
    // a take now).
    const carried = priseOf(studio, 'v10');
    carried.ondragstart({ dataTransfer: { setData() {} } });
    desk.find('montage-stage')[0].ondrop({ preventDefault() {} });
    carried.ondragend();
    assert.deepEqual(
      [studio.page.atelier.dataset.screen, studio.studio.screenTake()],
      ['media', { take: 10, media: 'video' }],
    );
    // (0.6.820, his feedback of 05/12) That take on the screen: the space bar reads it there (it read the bobine
    // hidden behind it); the ruler of the bobine pressed brings the bobine back on the screen.
    const shown = screenOf(studio.body.find('studio-frame-result')[0]),
      key = name => desk.onkeydown({ key: name, target: { tagName: 'DIV' }, preventDefault() {} });
    let played = 0;
    Object.assign(shown, { paused: true, play: () => (played++, Promise.resolve()) });
    key(' ');
    assert.deepEqual(
      [played, studio.studio.bobine().state().playing, studio.page.atelier.dataset.screen],
      [1, false, 'media'],
    );
    desk.find('montage-ruler')[0].onpointerdown({ clientX: 10, button: 0, stopPropagation() {} });
    assert.equal(studio.page.atelier.dataset.screen, 'reel');
  } finally {
    studio.restore();
  }
  // (0.6.909, Léo le 13/12 : « quand on clique sur cette image-là, que ça nous mette dans l'onglet image… et que si on
  // génère à partir de ça, ça génère l'image ») The empty place « Fin » of the take to create, clicked on the track:
  // the panel in Image, its link at the left of the model; « Créer » makes an image as the Studio makes one, laid in
  // that place of the bobine, and the link goes.
  const still = { id: 'i7', conversationId: 'c1', mediaType: 'image', workflowId: 'i', workflowName: 'Image', prompt: 'La mer.', parameters: {}, outputs: [{ take: 7, originalUrl: '/media/i7', thumbUrl: '/thumb/i7' }] };
  studio = await page({ record: still });
  try {
    const { body, desk, kept, actions, go } = studio;
    studio.choose();
    await until(() => body.find('studio-slot').some(tile => tile.dataset.slot === 'end_image-0'));
    body.find('studio-slot').find(tile => tile.dataset.slot === 'end_image-0').children[0].onclick();
    globalThis.document.body.find('studio-take-menu').at(-1).children.find(entry => entry.children[0].textContent === 'Créer cette image').onclick();
    assert.deepEqual([body.dataset.mode, body.find('studio-reel-link-go')[0].children[0].textContent], ['image', '↳ Image de fin · début de la bobine']);
    studio.prompt().value = 'La mer.';
    studio.prompt().oninput();
    await go().onclick();
    await until(() => kept.some(montage => montage.plans[0].photos?.end));
    assert.deepEqual(
      [kept.at(-1).plans[0].photos, actions().at(-1).name, body.dataset.mode, body.find('studio-reel-link').length],
      [{ start: { conversationId: 'c0', runId: 'p1', output: 0 }, end: { conversationId: 'c1', runId: 'i7', output: 0 } }, 'create_image', 'image', 0],
    );
  } finally {
    studio.restore();
  }
  // Refused by the engine: said (0.6.600) under the prompt of the panel, where the take stays set, « Échec » on its
  // track, in amber; it can be tried again.
  studio = await page({ record: null, error: 'Mémoire vidéo insuffisante.' });
  try {
    const { body, desk, choose, go } = studio;
    choose();
    await go().onclick();
    await until(() => studio.studio.bobine().state().failed.size === 1);
    await settle();
    assert.deepEqual(
      [
        body.find('studio-reel-failed').map(line => line.textContent),
        desk.find('montage-piece').map(piece => [piece.className, piece.children[0].textContent]),
      ],
      [['Échec · Mémoire vidéo insuffisante.'], [['montage-piece is-todo is-failed', 'Échec']]],
    );
    assert.deepEqual([body.find('studio-go-label')[0].textContent, go().disabled, body.dataset.mode], ['Créer', false, 'video']);
  } finally {
    studio.restore();
  }
  // (0.6.176, audit of 21/11) A stop is a stop, wherever it comes from. « Arrêter » of the Studio during a
  // take of the Bobine, or « Interrompre la réponse » of the Chat (the server then says it cancelled): the
  // take was noted « Échec · Génération arrêtée. » (or « annulée »), where the Bobine's own « Arrêter » notes nothing.
  for (const outcome of [
    { run: (proposed, { signal }) => new Promise((resolve, reject) => signal.addEventListener('abort', () => reject(new Error('aborted')))), stop: true },
    { record: null, failed: true, error: 'Génération arrêtée.', cancelled: true },
    { job: { id: 'j', state: 'cancelled', error: 'Génération arrêtée.' } },
  ]) {
    studio = await page(outcome);
    try {
      const { body, desk, choose, go } = studio,
        bobine = studio.studio.bobine();
      choose();
      void go().onclick();
      if (outcome.stop) {
        await until(() => body.find('studio-stop').length === 1 && studio.asked.some(([route, sent]) => route === 'tools/action' && !sent.estimate));
        await settle();
        body.find('studio-stop')[0].onclick();
      }
      await until(() => !bobine.state().filling && !bobine.state().making);
      await settle();
      assert.deepEqual(
        [bobine.state().failed.size, body.find('studio-reel-failed').length, desk.find('montage-piece')[0].children[0].textContent, body.find('studio-go-label')[0].textContent],
        [0, 0, '', 'Créer'],
      );
      assert.deepEqual(body.find('studio-error'), []);
    } finally {
      studio.restore();
    }
  }
  // (0.6.175, audit of 21/11) One creation at a time, and said: while a take of the Chat was made, or
  // Moodix answered, « Créer » stayed lit; the Studio refused its click without a word, and the take was
  // noted « Échec · La création n'a pas pu commencer. » (0.6.600) « Créer » of the panel, the take set there.
  const { request } = proposalOf({ prompt: 'Un phare dans la tempête' });
  let take = null,
    elsewhere = '',
    allowed = true;
  studio = await page({ record: clip }, { making: () => take, elsewhere: () => elsewhere, mayBegin: () => (allowed ? true : Promise.resolve(false)) });
  try {
    const { notices, actions, choose, go } = studio,
      shown = () => [go().disabled, go().title];
    choose();
    assert.deepEqual(shown(), [false, 'Créer (Ctrl+Entrée)']);
    // A take of the Chat of this conversation, which the Studio follows: « Créer » waits for its end, and says so.
    take = chatTakeOf(request);
    studio.studio.watch();
    studio.studio.busyChanged();
    assert.deepEqual(shown(), [true, 'Génération en cours dans cette conversation : attendez sa fin.']);
    take = null;
    studio.studio.watch();
    studio.studio.busyChanged();
    assert.deepEqual(shown(), [false, 'Créer (Ctrl+Entrée)']);
    // What greys « Créer » for a take of the page greys it for a take of the bobine: Moodix answering in this
    // conversation.
    elsewhere = 'Moodix répond : attendez la fin de sa réponse.';
    studio.studio.busyChanged();
    assert.deepEqual(shown(), [true, elsewhere]);
    elsewhere = '';
    studio.studio.busyChanged();
    assert.deepEqual(shown(), [false, 'Créer (Ctrl+Entrée)']);
    // The user says no to what the creation would cost (a conversation set aside): nothing is made, and
    // nothing has failed; the take is still to create.
    allowed = false;
    const before = actions().length;
    await go().onclick();
    await settle();
    await until(() => !studio.studio.bobine().state().filling);
    assert.deepEqual(
      [
        actions().length,
        studio.studio.bobine().state().failed.size,
        studio.body.find('studio-reel-failed').length,
        go().disabled,
        notices,
      ],
      [before, 0, 0, false, []],
    );
  } finally {
    studio.restore();
  }
  // (0.6.181, audit of 21/11, A5) The page reloaded while a take of the Bobine is made: the server kept
  // where it goes with its job, and the page follows that job again (the page reloaded hands the Studio its
  // proposal). The Bobine says « En cours » on that take as the Studio counts; made, the take is laid at its place. It
  // stayed « à créer », its take in « Prises ».
  studio = await page({ record: clip });
  try {
    const { desk, kept, runs } = studio,
      place = { id: 'm1', plan: 'a', from: 0 },
      said = () => desk.find('montage-piece').map(piece => [piece.className, piece.children[0].textContent]);
    // (The Studio is the page shown, the bobine with it: it tells it when the takes of the project are read again.)
    globalThis.document.body.dataset = { view: 'studio' };
    assert.equal(studio.studio.followAgain({ ...request, bobine: place }), true);
    assert.deepEqual(said(), [['montage-piece is-todo is-making', 'En cours']]);
    studio.studio.follow('Étape 4 sur 8', 0.5, null, { ms: 48000, running: true });
    assert.deepEqual(said(), [['montage-piece is-todo is-making', 'En cours']]);
    const made = { ...clip, createdAt: '2026-11-20T03:05:00.000Z', bobine: place };
    runs.push(made);
    await studio.studio.settled({ record: made });
    await until(() => kept.some(montage => !montage.plans[0].todo));
    assert.deepEqual([desk.find('montage-piece')[0].children[0].textContent, kept.at(-1).plans[0].source], ['Prise 9', { conversationId: 'c1', runId: 'v9', output: 0 }]);
  } finally {
    studio.restore();
  }
});

test('the bobine asks each take to its own model by its name, LTX 2.5 unless another was chosen, and names nothing else (0.6.151, 0.6.461)', async () => {
  // (« Oui, LTX 2.5 », 20/11: a take drawn had gone to the model the server prefers.)
  const photo = { id: 'p1', conversationId: 'c0', mediaType: 'image', prompt: 'Un pêcheur', parameters: {}, outputs: [{ take: 3, originalUrl: '/media/p1', thumbUrl: '/thumb/p1' }] },
    image = { id: 'i', name: 'Image', roles: {}, limits: sizes, size: { width: 1024, height: 1024 }, settings: [], seeded: true },
    clip = { id: 'v', name: 'MiniMax H3 Omni', family: 'minimax_h3', roles: {}, limits: sizes, size: { width: 768, height: 448 }, settings: [], seeded: true },
    ltx = { id: 'l', name: 'LTX 2.5', family: 'ltx25', roles: {}, limits: sizes, size: { width: 768, height: 448 }, settings: [], seeded: true, lengths: { seconds: [0.375, 5.042, 10.042], standard: 5.042 } },
    // (0.6.461, Bobine Pro, B04) The models of the Bobine, one by family (lib/tool-catalog.mjs videoModels): the workflow
    // of each verb, what it takes, the longest it makes at once (0.6.152: a take longer is made in equal parts).
    roles = (start, end, subjects) => ({ start_image: { count: start }, end_image: { count: end }, reference: { count: subjects } }),
    suiteRoles = (end, subjects) => ({ source: { count: 1, required: true }, reference: { count: subjects }, end_image: { count: end } }),
    ltxModel = { family: 'ltx25', name: 'LTX 2.5', sound: true, create_video: { id: 'l', name: 'LTX 2.5', roles: roles(1, 1, 2), longest: 10.042 }, extend_video: { id: 'l', name: 'LTX 2.5', roles: suiteRoles(1, 0), longest: 9.667 } },
    minimax = { family: 'minimax_h3', name: 'MiniMax H3', sound: true, create_video: { id: 'v', name: 'MiniMax H3 Omni', roles: roles(0, 0, 3), longest: 14.375 }, extend_video: { id: 'v', name: 'MiniMax H3 Omni', roles: suiteRoles(0, 3), longest: 13.458 } },
    stored = (model, bare) => ({
      schemaVersion: 1, id: 'm1', name: 'Film', format: '16:9', width: 1344, height: 768, fps: 24, sounds: [],
      plans: [{ id: 'a', at: 0, kind: 'video', todo: { prompt: 'Il lève les yeux.', ...(model ? { model } : {}) }, from: 0, to: 12, frame: 'fit', volume: 1, ...(bare ? {} : { photos: { start: { conversationId: 'c0', runId: 'p1', output: 0 } } }) }],
    }),
    absent = { ...ltxModel, create_video: { ...ltxModel.create_video, missing: true } };
  // (0.6.600) How many parts the take is made in: « 2 × 06.00 s » in its line of « À créer » before.
  for (const [video, model, named, duration, parts, start, bare = false] of [
    // LTX 2.5 here: twelve seconds in two parts of six, from its image of start.
    [[ltxModel, minimax], undefined, 'l', 6, 2, true],
    // (0.6.464, relecture des lots 5 et 6, n° 1) Not on this computer, and MiniMax H3, here, does not take the image of
    // start: LTX 2.5 named all the same, the only one that makes the take as it is; the server offers its download.
    [[absent, minimax], undefined, 'l', 6, 2, true],
    // Without its image: MiniMax H3, here, makes it as it is; no download is offered for LTX 2.5, which nobody named.
    [[absent, minimax], undefined, 'v', 12, 1, false, true],
    // MiniMax H3 chosen in its card: one part (it makes 14,375 s at once), without the image of start it does not take.
    [[ltxModel, minimax], 'minimax_h3', 'v', 12, 1, false],
    // No list of the models: nothing named, the server chooses; nobody knows what it makes at once, in one part.
    [null, undefined, undefined, 12, 1, true],
  ]) {
    const routes = new Proxy({}, {
      get: (_, route) =>
        typeof route !== 'string'
          ? undefined
          : route === 'tools/action'
            ? () => ({ workflowName: 'LTX 2.5' })
            : /^montages\/m1$/.test(route)
              ? () => stored(model, bare)
              : /^montages$/.test(route)
                ? () => ({ montages: [{ id: 'm1', name: 'Film' }] })
                : undefined,
    });
    const studio = await studioPage({ create_image: [image], create_video: [clip, ltx] }, routes, { runs: [photo], ...(video ? { video } : {}) });
    try {
      const desk = studio.studio.bobine().desk(),
        bobine = studio.studio.bobine();
      // (0.6.600) The take to create chosen on the timeline, set in the panel of creation: its model asked then.
      await until(() => desk.find('montage-piece').length === 1);
      desk.find('montage-piece')[0].onclick({ detail: 1 });
      await until(() => studio.asked.some(([route]) => route === 'tools/action'));
      const [, sent] = studio.asked.find(([route]) => route === 'tools/action');
      assert.equal(sent.arguments.workflow, named, JSON.stringify([video?.map(item => item.name + (item.create_video?.missing ? ' (absent)' : '')), model, bare]));
      assert.deepEqual(
        [sent.arguments.duration, bobine.element('a').parts, Boolean(sent.arguments.start_image)],
        [duration, parts, start],
      );
    } finally {
      studio.restore();
    }
  }
});

test('regarder une prise à créer de la bobine ne l’écrit pas ; son image de début, à la corbeille, lui reste jusqu’à ce qu’elle soit créée ou qu’une autre la remplace', async () => {
  const video = { id: 'v', name: 'Clip', roles: { start_image: { count: 1, media: ['image'] } }, limits: sizes, size: { width: 768, height: 448 }, settings: [], seeded: true },
    debut = { conversationId: 'c0', runId: 'partie', output: 0 },
    plan = (id, at) => ({ id, at, kind: 'video', todo: { prompt: 'Il lève les yeux.' }, from: 0, to: 5, frame: 'fit', volume: 1, photos: { start: debut } }),
    stored = { schemaVersion: 1, id: 'm1', name: 'Film', format: '16:9', width: 1344, height: 768, fps: 24, sounds: [], plans: [plan('a', 0), plan('b', 5)], updatedAt: 'a' };
  const routes = new Proxy({}, {
    get: (_, route) =>
      typeof route !== 'string'
        ? undefined
        : route === 'tools/action'
          ? () => ({ workflowName: 'Clip', requestId: 'q', plan: { parameters: {} } })
          : route === 'tools/execute'
            ? () => ({ id: 'j', state: 'error', error: 'La mémoire a manqué.' })
            : route === 'montages/save'
              ? body => ({ ...body.montage, createdAt: 'a', updatedAt: 'b' })
              : /^montages\/m1$/.test(route)
                ? () => stored
                : /^montages$/.test(route)
                  ? () => ({ montages: [{ id: 'm1', name: 'Film' }] })
                  : undefined,
  });
  const famille = { family: 'ltx25', name: 'Clip', sound: true, create_video: { id: 'v', name: 'Clip', roles: video.roles, longest: 10 }, extend_video: null },
    page = await studioPage({ create_video: [video] }, routes, { runs: [], video: [famille] });
  try {
    const bobine = page.studio.bobine(),
      desk = bobine.desk(),
      attendre = ms => new Promise(suite => setTimeout(suite, ms)),
      debuts = () => bobine.state().montage.plans.map(item => item.photos?.start?.runId);
    await until(() => desk.find('montage-piece').length === 2);
    for (const at of [0, 1]) {
      desk.find('montage-piece')[at].onclick({ detail: 1 });
      // (Ce que le panneau change se garde un peu après : 300 ms, puis 500.)
      await attendre(400);
    }
    assert.deepEqual([debuts(), page.asked.some(([route]) => route === 'montages/save'), bobine.state().past], [['partie', 'partie'], false, 0]);
    // Son texte changé : l'image lui reste.
    page.prompt().value = 'Il regarde la mer.';
    page.prompt().oninput();
    await attendre(400);
    assert.deepEqual([debuts(), bobine.state().montage.plans[1].todo.prompt], [['partie', 'partie'], 'Il regarde la mer.']);
    // « Créer » : telle que le panneau la montre, sans image.
    await page.body.find('studio-go')[0].onclick();
    await until(() => bobine.state().failed.size === 1 && !bobine.state().filling);
    assert.deepEqual(debuts(), ['partie', undefined]);
  } finally {
    page.restore();
  }
});

test('the wand of the bobine: the chat model brought back, with what can stop the wait, then asked as the wand of the Studio (0.6.153)', async () => {
  // (Seen in the real page, 20/11: the wait for the chat model was given no signal, and the wand said
  // « Cannot read properties of undefined (reading 'throwIfAborted') ».) (0.6.600, his choice 9 of 04/12) The wand of
  // the bobine is gone: « Améliorer le prompt » of the panel, for the take to create set there, one at a time.
  const photo = { id: 'p1', conversationId: 'c0', mediaType: 'image', prompt: 'Un pêcheur', parameters: {}, outputs: [{ take: 3, originalUrl: '/media/p1', thumbUrl: '/thumb/p1' }] },
    // (Its model takes an image of start, as LTX 2.5: the panel hands it over with the text.)
    video = { id: 'v', name: 'Clip', roles: { start_image: { count: 1, media: ['image'] } }, limits: sizes, size: { width: 768, height: 448 }, settings: [], seeded: true },
    image = { id: 'i', name: 'Image', roles: {}, limits: sizes, size: { width: 1024, height: 1024 }, settings: [], seeded: true },
    stored = {
      schemaVersion: 1, id: 'm1', name: 'Film', format: '16:9', width: 1344, height: 768, fps: 24, sounds: [],
      plans: [{ id: 'a', at: 0, kind: 'video', todo: { prompt: 'Il lève les yeux.' }, from: 0, to: 5, frame: 'fit', volume: 1, photos: { start: { conversationId: 'c0', runId: 'p1', output: 0 } } }],
    },
    seen = [];
  const routes = new Proxy({}, {
    get: (_, route) =>
      typeof route !== 'string'
        ? undefined
        : route === 'studio/enrich'
          ? () => ({ prompt: 'Gros plan : il lève lentement les yeux.' })
          : route === 'tools/action'
            ? () => ({ workflowName: 'LTX 2.5' })
            : route === 'montages/save'
              ? body => ({ ...body.montage, createdAt: 'a', updatedAt: 'b' })
              : /^montages\/m1$/.test(route)
                ? () => stored
                : /^montages$/.test(route)
                  ? () => ({ montages: [{ id: 'm1', name: 'Film' }] })
                  : undefined,
  });
  const studio = await studioPage({ create_image: [image], create_video: [video] }, routes, {
    runs: [photo],
    // (0.6.461) The models of the bobine: the panel shows its take with the model of its family.
    video: ltxBobine(),
    waitForModel: async (api, signal) => void seen.push(typeof signal?.throwIfAborted),
  });
  try {
    const desk = studio.studio.bobine().desk(),
      bobine = studio.studio.bobine();
    await until(() => desk.find('montage-piece').length === 1);
    desk.find('montage-piece')[0].onclick({ detail: 1 });
    await studio.body.find('studio-enrich-go')[0].onclick();
    // Its text in the panel, then on the take of the bobine, a moment after (syncElement).
    await until(() => bobine.element('a')?.prompt === 'Gros plan : il lève lentement les yeux.');
    assert.equal(studio.prompt().value, 'Gros plan : il lève lentement les yeux.');
    assert.equal(bobine.element('a').prompt, 'Gros plan : il lève lentement les yeux.');
    assert.deepEqual(seen, ['function']);
    const [, sent] = studio.asked.find(([route]) => route === 'studio/enrich');
    // (0.6.589) With its start image, named in the conversation shown.
    assert.deepEqual(sent, {
      prompt: 'Il lève les yeux.',
      verb: 'create_video',
      inputs: [{ role: 'start_image', source: { conversation: 'c0', output: 'p1' } }],
      conversationId: 'c1',
    });
  } finally {
    studio.restore();
  }
});

test('a request of the conversation (0.6.710; written in the bobine before): the chat model is brought back, then asked its plan with the bobine as the page has it (0.6.162)', async () => {
  const photo = { id: 'p1', conversationId: 'c0', mediaType: 'image', prompt: 'Un pêcheur', parameters: {}, outputs: [{ take: 3, originalUrl: '/media/p1', thumbUrl: '/thumb/p1' }] },
    video = { id: 'v', name: 'Clip', roles: {}, limits: sizes, size: { width: 768, height: 448 }, settings: [], seeded: true },
    image = { id: 'i', name: 'Image', roles: {}, limits: sizes, size: { width: 1024, height: 1024 }, settings: [], seeded: true },
    order = [];
  const routes = new Proxy({}, {
    get: (_, route) =>
      typeof route !== 'string'
        ? undefined
        : route === 'montages/arrange'
          ? () => (order.push('arrange'), { arrangement: { say: 'Une prise.', fill: [], add: [{ text: 'Le pêcheur lève les yeux.', seconds: 4, link: 'cut', start: 3, end: null }] }, problems: [] })
          : route === 'tools/action'
            ? () => ({ workflowName: 'LTX 2.5', seconds: 5.042 })
            : route === 'montages/save'
              ? body => ({ ...body.montage, createdAt: 'a', updatedAt: 'b' })
              : /^montages$/.test(route)
                ? () => ({ montages: [] })
                : undefined,
  });
  const studio = await studioPage({ create_image: [image], create_video: [video] }, routes, { runs: [photo], waitForModel: async () => void order.push('model') });
  const { asked } = studio;
  try {
    const desk = studio.studio.bobine().desk();
    await until(() => desk.find('bobine-side').length === 1);
    // (0.6.710) Asked from the small window of the conversation (app.js, filmHere).
    const outcome = await studio.studio.bobine().arrange('Une prise qui part de la prise 3.');
    // The chat model first (it may have left the card for a creation), then the request, with the
    // project, the conversation open (its takes are of the project even before it is kept) and the bobine.
    assert.deepEqual(order, ['model', 'arrange']);
    const [, sent] = asked.find(([route]) => route === 'montages/arrange');
    assert.deepEqual(Object.keys(sent).sort(), ['conversationId', 'montage', 'previous', 'project', 'request']);
    assert.deepEqual([sent.project, sent.conversationId, sent.request, sent.previous, sent.montage.plans.length, sent.montage.schemaVersion], ['inbox', 'c1', 'Une prise qui part de la prise 3.', [], 0, 1]);
    // Its plan is laid by the page: a take to create that starts on the photo of the project; nothing is made.
    // (0.6.600) Its text is the take's, on the bobine (« À créer » before).
    assert.deepEqual([outcome.count, outcome.say], [1, 'Une prise.']);
    const [laid] = studio.studio.bobine().state().montage.plans;
    assert.deepEqual([laid.todo.prompt, laid.photos?.start?.runId], ['Le pêcheur lève les yeux.', 'p1']);
    assert.equal(asked.filter(([route, body]) => route === 'tools/action' && !body.estimate).length, 0);
  } finally {
    studio.restore();
  }
});

test('the Éclipse of the bobine (0.6.710: no button any more, askAgent): the chat model is brought back, then asked what happens in the take, in the conversation (0.6.146, 0.6.148)', async () => {
  const photo = { id: 'p1', conversationId: 'c0', mediaType: 'image', prompt: 'Un pêcheur', parameters: {}, outputs: [{ take: 3, originalUrl: '/media/p1', thumbUrl: '/thumb/p1' }] },
    video = { id: 'v', name: 'Clip', roles: {}, limits: sizes, size: { width: 768, height: 448 }, settings: [], seeded: true },
    image = { id: 'i', name: 'Image', roles: {}, limits: sizes, size: { width: 1024, height: 1024 }, settings: [], seeded: true },
    stored = {
      schemaVersion: 1, id: 'm1', name: 'Film', format: '16:9', width: 1344, height: 768, fps: 24, sounds: [],
      plans: [{ id: 'a', kind: 'video', todo: { prompt: '' }, from: 0, to: 5, frame: 'fit', volume: 1, photos: { start: { conversationId: 'c0', runId: 'p1', output: 0 } } }],
    },
    order = [];
  const routes = new Proxy({}, {
    get: (_, route) =>
      typeof route !== 'string'
        ? undefined
        : route === 'montages/describe'
          ? () => (order.push('describe'), { prompt: 'An old fisherman lifts his eyes towards the sea.' })
          : route === 'tools/action'
            ? () => ({ workflowName: 'LTX 2.5', seconds: 5.042 })
            : route === 'montages/save'
              ? body => ({ ...body.montage, createdAt: 'a', updatedAt: 'b' })
              : /^montages\/m1$/.test(route)
                ? () => stored
                : /^montages$/.test(route)
                  ? () => ({ montages: [{ id: 'm1', name: 'Film' }] })
                  : undefined,
  });
  const studio = await studioPage({ create_image: [image], create_video: [video] }, routes, { runs: [photo], waitForModel: async () => void order.push('model') });
  const { asked } = studio;
  try {
    // (0.6.600) The Éclipse in the middle of the fil of the bobine (« À créer » before): « Moodix AI écrit les prises
    // sans texte ».
    const desk = studio.studio.bobine().desk(),
      bobine = studio.studio.bobine();
    await until(() => bobine.element('a') !== null && bobine.element('a') !== undefined);
    void bobine.askAgent();
    await until(() => bobine.element('a')?.prompt === 'An old fisherman lifts his eyes towards the sea.');
    // The chat model first (it may have left the card for a creation), then the request, in the
    // conversation: the take of another conversation of the project is named with its own.
    assert.deepEqual(order, ['model', 'describe']);
    const [, sent] = asked.find(([route]) => route === 'montages/describe');
    assert.deepEqual(sent, { verb: 'create_video', seconds: 5, start: { output: 'p1', conversation: 'c0' }, conversationId: 'c1' });
    // Its text is the text of the take; nothing is made.
    assert.equal(asked.filter(([route, body]) => route === 'tools/action' && !body.estimate).length, 0);
    // (0.6.148) A take made or removed elsewhere while the Bobine is shown: the Studio reads the takes
    // of the project again, and the Bobine shows them as they are now.
    assert.equal(desk.find('library-number-text').length, 1);
    // (0.6.600) The bobine is under the Studio now.
    globalThis.document.body.dataset = { view: 'studio' };
    studio.runs.push({ id: 'p2', conversationId: 'c0', mediaType: 'image', prompt: 'La mer', parameters: {}, outputs: [{ take: 4, originalUrl: '/media/p2', thumbUrl: '/thumb/p2' }] });
    studio.studio.invalidate();
    await studio.studio.open();
    await until(() => desk.find('library-number-text').length === 2);
    assert.deepEqual(desk.find('library-number-text').map(tile => tile.textContent), ['3', '4']);
  } finally {
    studio.restore();
  }
});

/** (22/12) The line of the camera in the column of the images: what it says, its button, its switch, its ×. */
function lineOf(body) {
  const block = body.find('studio-camera-block')[0],
    part = name => block?.find('camera-block-' + name)[0],
    [open, name, toggle] = ['open', 'name', 'switch'].map(part);
  return {
    block,
    open,
    toggle,
    remove: part('remove'),
    name,
    // Its name, what the model makes of it, and why in its bubble.
    said: name && [name.textContent, name.dataset.state, open.dataset.tip ?? ''],
    on: toggle?.attributes['aria-checked'] === 'true',
  };
}
test('(0.6.257, 22/12) the camera before a video: its line under the images, its switch, the plateau in the place of the take, what is sent; greyed under a model that does not take it', async () => {
  // (Maquette « toute l'interface », fiche § 8) The ball, its window and the cube are gone: one line that says what is
  // set, and the plateau (public/camera/). What it gives the model is what the ball gave (tests/camera-gesture.mjs).
  const image = { count: 1, media: ['image'] },
    shape = {
      limits: sizes,
      size: { width: 768, height: 448 },
      settings: [],
      seeded: true,
      lengths: { seconds: [121 / 24], standard: 121 / 24 },
    },
    // (As the server describes them: `camera` for a new video of LTX 2.5 and of Wan 2.2.)
    ltx = {
      ...shape,
      id: 'l',
      name: 'LTX 2.5',
      family: 'ltx25',
      camera: true,
      roles: { start_image: image, end_image: image, reference: { count: 3, media: ['image'] } },
    },
    wan = { ...shape, id: 'w', name: 'Wan 2.2', family: 'wan22', camera: true, roles: { start_image: image } },
    omni = {
      ...shape,
      id: 'o',
      name: 'MiniMax H3 Omni',
      family: 'minimax_h3',
      roles: { reference: { count: 2, media: ['image'] } },
    },
    // A model that reads the camera itself: its own list, its settings set by `tools/revise` (its piece « Caméra » and
    // its small scenes of 0.6.211 are gone: it has the same ball).
    reads = {
      ...shape,
      id: 'c',
      name: 'Wan 2.2 Caméra',
      family: 'wan22_camera',
      camera: { moves: ['dolly_in', 'pan_left'], speed: true },
      roles: { start_image: image },
    },
    still = { id: 'i', name: 'Krea 2', family: 'krea2', roles: {}, limits: sizes, size: { width: 1024, height: 1024 }, settings: [] },
    // A take made with a camera, as its record keeps it: its prompt as written, the choice and the sentence beside it.
    made = {
      id: 'r1',
      mediaType: 'video',
      workflowId: 'l',
      workflowName: 'LTX 2.5',
      prompt: 'Le phare s’allume.',
      createdAt: '2026-11-22T10:00:00.000Z',
      parameters: {
        width: 768,
        height: 448,
        frames: 121,
        fps: 24,
        seed: 7,
        camera: { move: 'tilt_up', speed: 'fast' },
        camera_prompt: 'The camera quickly tilts up.',
      },
      outputs: [{ take: 4, originalUrl: '/v/4.mp4', thumbUrl: '/t/4.webp' }],
    },
    plain = {
      ...made,
      id: 'r2',
      prompt: 'La mer.',
      parameters: { width: 768, height: 448, frames: 121, fps: 24, seed: 8 },
      outputs: [{ take: 5, originalUrl: '/v/5.mp4', thumbUrl: '/t/5.webp' }],
    };
  const routes = {
    'tools/action': () => ({ requestId: 'q', approvalToken: 't', plan: { parameters: {} } }),
    'tools/revise': () => ({ requestId: 'q2', plan: { parameters: {} } }),
    'tools/execute': () => ({ id: 'j', state: 'error', error: 'rien' }),
  };
  const page = await studioPage({ create_image: [still], create_video: [ltx, wan, omni, reads] }, routes, { runs: [made, plain] });
  const { body, studio, asked, notices, restore } = page;
  try {
    page.mode('video');
    const now = () => lineOf(body),
      model = id => {
        const chosen = body.find('studio-model-pick')[0];
        chosen.value = id;
        chosen.onchange();
      },
      sent = () => asked.filter(([route]) => route === 'tools/action').at(-1)[1].arguments,
      camera = () => [sent().camera, sent().camera_speed],
      revised = () => asked.filter(([route]) => route === 'tools/revise').at(-1)?.[1].edits,
      generate = async () => {
        page.page['studio-view'].onkeydown({ key: 'Enter', ctrlKey: true, preventDefault() {} });
        await settle();
      },
      // The plateau, opened by its line when it is closed; a hand on it.
      table = () => page.table() ?? (now().open.onclick(), page.table()),
      hand = (move, speed = 'normal') => table().hand(ballFor({ move, speed })),
      escape = () => page.pageKeys.forEach(listen => listen({ key: 'Escape', target: globalThis.document.body, preventDefault() {}, stopPropagation() {} }));
    // The Studio opens on the settings of the newest take of its conversation: its camera with them, sent as it was.
    assert.deepEqual([now().on, now().name.textContent, page.prompt().value], [true, 'Panoramique vers le haut, rapide', 'Le phare s’allume.']);
    await generate();
    assert.deepEqual(camera(), ['tilt_up', 'fast']);

    // One line under the plateau of the images: its button (the name of the movement), its switch.
    assert.deepEqual(body.find('studio-inputs')[0].children.map(block => block.className.split(' ').slice(0, 3).join(' ')), [
      'studio-input-block studio-plateau',
      'neuf studio-camera-block camera-ligne',
    ]);
    assert.deepEqual([now().block.attributes['aria-label'], now().open.children[1].textContent, now().open.dataset.ai], ['Caméra', 'Caméra', 'camera-move']);
    assert.deepEqual([now().toggle.attributes.role, now().toggle.attributes['aria-label'], now().toggle.title], ['switch', 'Caméra choisie', 'Désactiver : le modèle choisit']);
    // Off: nothing of it is sent; on again, as it was. The screen is not drawn again for it.
    const frame = body.find('studio-frame')[0];
    now().toggle.onclick();
    assert.deepEqual([now().said, now().on, now().toggle.title], [['Au choix du modèle', 'model', ''], false, 'Activer']);
    assert.equal(body.find('studio-frame')[0], frame);
    await generate();
    assert.deepEqual(camera(), [undefined, undefined]);
    now().toggle.onclick();
    assert.equal(now().name.textContent, 'Panoramique vers le haut, rapide');
    now().toggle.onclick();

    // Its button opens the plateau over the take, which waits behind it; opening it chooses nothing.
    now().open.onclick();
    const first = page.table();
    assert.deepEqual([first.told.cas, first.told.modele, first.told.guide, first.told.relief, first.aimed], ['video', 'LTX 2.5', false, null, 1]);
    assert.deepEqual([now().on, now().open.attributes['aria-expanded']], [false, 'true']);
    assert.ok(first.parentNode.children.every(child => child === first || child.inert));
    // A gesture chooses it: a panoramic, slow, then fast, as the menu gave them. Nothing is written in the prompt.
    hand('pan_left', 'slow');
    assert.deepEqual([now().on, now().said], [true, ['Panoramique gauche, lent', 'ok', '']]);
    assert.equal(page.table(), first, 'the same plateau, its gesture not cut');
    // Drawn again meanwhile: the same plateau still, with what it was told.
    studio.render();
    assert.deepEqual([page.table() === first, first.told.boule.aim.x < 0], [true, true]);
    await generate();
    assert.deepEqual([...camera(), sent().prompt, page.prompt().value], ['pan_left', 'slow', 'Le phare s’allume.', 'Le phare s’allume.']);
    // The creation gone, the screen shows it: the plateau is closed, its memory given back.
    assert.deepEqual([page.table(), first.closed], [undefined, true]);
    hand('dolly_in');
    await generate();
    assert.deepEqual(camera(), ['dolly_in', 'normal']);
    hand('handheld');
    await generate();
    assert.deepEqual(camera(), ['handheld', undefined]);
    // « Terminé »: closed, kept; Échap the same. Without a gesture, « Terminé » chooses what is shown: a still camera.
    table().done();
    assert.deepEqual([page.table(), now().name.textContent], [undefined, 'À l’épaule']);
    table();
    escape();
    assert.deepEqual([page.table(), now().name.textContent], [undefined, 'À l’épaule']);
    table().hand(null);
    now().toggle.onclick();
    assert.equal(page.table(), undefined, 'forgotten: nothing left to set');
    table().done();
    assert.deepEqual([now().on, now().name.textContent], [true, 'Plan fixe']);
    await generate();
    assert.deepEqual(camera(), ['static', undefined]);
    // Another kind than the video, or a take looked at: the plateau leaves the screen.
    table();
    page.mode('image');
    assert.deepEqual([page.table(), body.find('studio-camera-block').length], [undefined, 0]);
    page.mode('video');
    assert.equal(page.table(), undefined);
    table();
    studio.show(plain);
    assert.deepEqual([page.table(), now().on, now().name.textContent], [undefined, false, 'Au choix du modèle']);
    studio.show(made);
    assert.deepEqual([page.prompt().value, now().name.textContent], ['Le phare s’allume.', 'Panoramique vers le haut, rapide']);
    // (0.6.212) One made with a movement the words do not hold since then: its prompt, the camera off, none sent.
    studio.show({ ...made, id: 'r3', parameters: { ...made.parameters, camera: { move: 'orbit_left', speed: 'slow' }, camera_prompt: 'The camera orbits.' } });
    assert.deepEqual([page.prompt().value, now().on], ['Le phare s’allume.', false]);
    // (22/12) One guided by the relief of its image: the plateau opens on its very camera, all its movements.
    const guided = ballOf({ end: { azimuth: 37, elevation: 0, distance: 1 }, shift: { x: 0, y: 20 }, effect: 'handheld' });
    studio.show({ ...made, id: 'r4', parameters: { ...made.parameters, camera: undefined, guide: 'x', guide_camera: guided } });
    assert.equal(now().on, true);
    assert.deepEqual(ballOf(table().told.boule), guided);
    studio.show(made);

    // Wan 2.2: the same line, the same words. Wan 2.2 Caméra reads the camera itself: what is not in its list is said
    // (why in the bubble) and not sent; its two settings as the menu set them.
    model('w');
    assert.deepEqual(now().said, ['Panoramique vers le haut, rapide', 'ok', '']);
    model('c');
    assert.deepEqual(now().said.slice(1), ['off', 'Wan 2.2 Caméra ne fait pas ce mouvement : la vidéo partira sans.']);
    await generate();
    assert.deepEqual([sent().camera, revised()?.camera], [undefined, undefined]);
    hand('pan_left');
    assert.deepEqual(table().told.camera, { moves: ['dolly_in', 'pan_left'], speed: true });
    assert.deepEqual(now().said, ['Panoramique gauche', 'ok', '']);
    await generate();
    assert.deepEqual([revised().camera, revised().camera_speed, 'camera' in sent()], ['pan_left', 1, false]);
    // (Capture 96) A model that does not take it: the line kept, greyed, why in its bubble, its × in place of the switch;
    // a line under the pieces says it will not go; nothing of it is sent.
    table();
    model('o');
    assert.deepEqual([page.table(), now().toggle, now().remove.attributes['aria-label'], now().open.disabled], [undefined, undefined, 'Retirer', true]);
    assert.deepEqual(now().said, ['Panoramique gauche', 'off', 'Caméra gardée : MiniMax H3 Omni ne la prend pas.']);
    now().open.onclick();
    assert.deepEqual([page.table(), notices.at(-1)], [undefined, 'Caméra gardée : MiniMax H3 Omni ne la prend pas.']);
    assert.deepEqual(body.find('studio-plateau-note').map(line => line.children[1].textContent), ['La caméra ne partira pas avec MiniMax H3 Omni.']);
    await generate();
    assert.deepEqual(camera(), [undefined, undefined]);
    model('l');
    assert.deepEqual(now().said, ['Panoramique gauche', 'ok', '']);
    // Its × takes it away, and the line with it; back under LTX 2.5 off, its switch brings it back.
    model('o');
    now().remove.onclick();
    assert.deepEqual([body.find('studio-camera-block').length, body.find('studio-plateau-note').length], [0, 0]);
    model('l');
    assert.equal(now().on, false);
    now().toggle.onclick();
    assert.equal(now().name.textContent, 'Panoramique gauche');

    // An image of start: the plateau stands on it. (Its relief is not made here: a page without 3D.)
    body.find('studio-slot').find(tile => tile.dataset.slot === 'start_image-0').children[0].onclick();
    const picker = page.page['studio-view'].children.find(child => child.tag === 'input');
    picker.files = [{ name: 'debut.png', type: 'image/png' }];
    await picker.onchange();
    await settle();
    assert.equal(table().told.relief.adresse, '/preview/debut.png');
  } finally {
    restore();
  }
});

test('(0.6.211, 0.6.257, 22/12) the camera is for a new video made by hand: no line in a continuation, off under a proposal of Moodix AI; it is back after them', async () => {
  // A continuation starts from its clip alone, and a proposal has the pieces Moodix AI chose: the camera the user
  // had set is neither shown nor sent there, and waits for the next video made by hand.
  const { tools, runs } = continuing();
  // (Its two tools with the camera, to see that the Studio itself leaves it out of a continuation: the server
  // gives it to a new video only.)
  for (const tool of [...tools.create_video, ...tools.extend_video]) tool.camera = true;
  let page = await studioPage(
    tools,
    { 'tools/action': () => ({ requestId: 'q', plan: { parameters: {} } }), 'tools/execute': () => ({ id: 'j', state: 'error', error: 'rien' }) },
    { runs },
  );
  try {
    const { body, asked } = page,
      sent = () => asked.filter(([route]) => route === 'tools/action').at(-1)[1],
      generate = async () => {
        page.page['studio-view'].onkeydown({ key: 'Enter', ctrlKey: true, preventDefault() {} });
        await settle();
      };
    page.mode('video');
    lineOf(body).open.onclick();
    page.table().hand(ballFor({ move: 'pan_left', speed: 'normal' }));
    assert.equal(lineOf(body).name.textContent, 'Panoramique gauche');
    // « Prolonger »: its clip, no camera, the plateau closed; nothing of it is sent.
    prolonger(page).onclick();
    assert.deepEqual([prolonged(body).length, page.table(), body.find('studio-camera-block').length, body.find('studio-plateau-note').length], [1, undefined, 0, 0]);
    page.prompt().value = 'Il se lève.';
    page.prompt().oninput();
    await generate();
    assert.deepEqual([sent().name, 'camera' in sent().arguments, 'camera_speed' in sent().arguments], ['extend_video', false, false]);
    // The continuation left: the camera is in its line again, as it was set, and goes with a new video.
    prolongWindow(body).way('Retirer').onclick();
    assert.deepEqual([prolonged(body).length, lineOf(body).name.textContent, page.table()], [0, 'Panoramique gauche', undefined]);
    await generate();
    assert.deepEqual([sent().name, sent().arguments.camera, sent().arguments.camera_speed], ['create_video', 'pan_left', 'normal']);
  } finally {
    page.restore();
  }
  // Under a proposal of Moodix AI: the line stays in its place, off, free to set; refused, the camera is back.
  const { clip, request } = proposalOf();
  page = await studioPage({ create_video: [{ ...clip, camera: true }] }, {});
  try {
    page.mode('video');
    lineOf(page.body).toggle.onclick();
    assert.equal(lineOf(page.body).on, true);
    const answer = page.studio.propose(request, new AbortController().signal);
    await settle();
    assert.deepEqual([page.studio.proposing(), page.body.find('studio-camera-block').length, lineOf(page.body).on], [true, 1, false]);
    page.studio.decline();
    assert.equal(await answer, 'deny');
    assert.equal(lineOf(page.body).on, true);
  } finally {
    page.restore();
  }
});

test('(0.6.521, 22/12) the angle of an image: the same line and the same plateau, its angle named and amber (never tried), sent as the angle of the list', async () => {
  // Krea 2 and MOSS Image make an image from where the camera stands (`angle`, its pose at the start of the ball);
  // Qwen-Image-Edit shows its image from another angle (`turn`, the new angle at its end).
  const square = { limits: sizes, size: { width: 1024, height: 1024 }, settings: [] },
    image = { count: 1, media: ['image'] },
    krea = { ...square, id: 'k', name: 'Krea 2', family: 'krea2', camera: 'angle', roles: {} },
    qwen = { ...square, id: 'q', name: 'Qwen-Image-Edit', family: 'qwen_image_edit', camera: 'turn', roles: { source: image } },
    plain = { ...square, id: 'z', name: 'Z-Image', family: 'zimage', roles: {} },
    still = { ...square, id: 'v', name: 'LTX 2.5', family: 'ltx25', camera: true, roles: { start_image: image } };
  const page = await studioPage(
    { create_image: [krea, qwen, plain], create_video: [still] },
    { 'tools/action': () => ({ requestId: 'q', plan: { parameters: {} } }), 'tools/execute': () => ({ id: 'j', state: 'error', error: 'rien' }) },
    { runs: [] },
  );
  const { body, asked, restore } = page;
  try {
    page.mode('image');
    const now = () => lineOf(body),
      table = () => page.table() ?? (now().open.onclick(), page.table()),
      at = (azimuth, elevation = 0, distance = 1) => {
        const pose = { azimuth, elevation, distance };
        table().hand({ start: pose, end: pose });
      },
      model = id => {
        const chosen = body.find('studio-model-pick')[0];
        chosen.value = id;
        chosen.onchange();
      },
      sent = () => asked.filter(([route]) => route === 'tools/action').at(-1)[1].arguments,
      generate = async () => {
        page.page['studio-view'].onkeydown({ key: 'Enter', ctrlKey: true, preventDefault() {} });
        await settle();
      };
    page.prompt().value = 'Un phare dans la brume';
    page.prompt().oninput();
    model('k');
    assert.deepEqual([now().block.attributes['aria-label'], now().open.children[1].textContent, now().toggle.attributes['aria-label']], ['Angle', 'Angle', 'Angle choisi']);
    now().toggle.onclick();
    // As it is made without it: « Face », nothing to say, nothing sent.
    assert.deepEqual(now().said, ['Face', 'ok', '']);
    await generate();
    assert.deepEqual([sent().prompt, 'camera' in sent()], ['Un phare dans la brume', false]);
    // The camera to the right of the subject: its angle, why in its bubble. Between two angles, the nearest one.
    at(50);
    assert.deepEqual([table().told.cas, now().said], ['image', ['3/4 droit', 'warn', 'Pas toujours suivi par Krea 2.']]);
    at(45, 30, 1.6);
    assert.deepEqual(now().said, ['3/4 droit, plongée, plan large', 'warn', 'Pas toujours suivi par Krea 2.']);
    await generate();
    assert.deepEqual([sent().prompt, sent().camera, 'camera_speed' in sent()], ['Un phare dans la brume', 'angle:front_right:elevated:wide', false]);
    // Qwen-Image-Edit: the same angle, now the one to show its image from.
    model('q');
    assert.deepEqual(now().said, ['3/4 droit, plongée, plan large', 'warn', 'Pas toujours suivi par Qwen-Image-Edit.']);
    await generate();
    assert.equal(sent().camera, 'turn:front_right:elevated:wide');
    // (22/12) Its image and an angle are enough: nothing to write. Behind the subject, or back at the front, there is
    // nothing to ask: « Créer » is greyed again, and says what is missing.
    // (Drawn again: the fake page has no selector for the button as the hand moves.)
    const go = () => (page.studio.render(), body.find('studio-go')[0]),
      count = () => asked.filter(([route]) => route === 'tools/action').length;
    body.find('studio-slot')[0].find('studio-slot-pick')[0].onclick();
    const picker = page.page['studio-view'].children.find(child => child.tag === 'input');
    picker.files = [{ name: 'phare.png', type: 'image/png' }];
    await picker.onchange();
    await settle();
    at(45, 30, 1.6);
    page.prompt().value = '';
    page.prompt().oninput();
    assert.equal(go().disabled, false);
    await generate();
    assert.deepEqual([sent().prompt, sent().camera], ['3/4 droit, plongée, plan large', 'turn:front_right:elevated:wide']);
    const before = count();
    for (const side of [180, 0]) {
      at(side);
      assert.deepEqual([go().disabled, go().title], [true, 'Tournez la caméra, ou décrivez ce qui change.']);
      await generate();
      assert.equal(count(), before);
    }
    at(-45);
    assert.equal(go().disabled, false);
    page.prompt().value = 'Un phare dans la brume';
    page.prompt().oninput();
    // Back to the front, at its distance: nothing to say to the model.
    at(0);
    assert.deepEqual(now().said, ['Face', 'ok', '']);
    await generate();
    assert.equal('camera' in sent(), false);
    // Under a model of images that takes no camera: kept, greyed, its line under the pieces; nothing of it sent.
    at(-90);
    assert.equal(now().name.textContent, 'Profil gauche');
    model('z');
    assert.deepEqual([page.table(), now().open.disabled, now().said], [undefined, true, ['Profil gauche', 'off', 'Angle gardé : Z-Image ne le prend pas.']]);
    assert.deepEqual(body.find('studio-plateau-note').map(line => line.children[1].textContent), ['L’image à modifier et la caméra ne partiront pas avec Z-Image.']);
    await generate();
    assert.equal('camera' in sent(), false);
    // The camera of a video is its own: under LTX 2.5, off.
    page.mode('video');
    assert.deepEqual(now().said, ['Au choix du modèle', 'model', '']);
  } finally {
    restore();
  }
});

test('(0.6.240, 22/12) « Changer d’angle » d’une vidéo faite : son bouton sur un clip, le clip seul sous le prompt, le plateau sur l’écran, ce qui est envoyé', async () => {
  // A clip filmed again from a camera placed by hand, by a model made for it (verb refilm_video): the same angle from
  // the start to the end, or two, the camera going from the first to the second.
  const { tools, runs } = continuing(),
    routes = { 'tools/action': () => ({ requestId: 'q', plan: { parameters: {} } }), 'tools/execute': () => ({ id: 'j', state: 'error', error: 'rien' }) },
    // What the server says its model holds: how far its bars go, its two zones (ellipses), how near the camera of
    // the clip nothing is made.
    bounds = {
      azimuth: { min: -90, max: 90 },
      elevation: { min: -35, max: 45 },
      distance: { min: 0.5, max: 2 },
      zones: { safe: { azimuth: 45, up: 30, down: 20 }, maybe: { azimuth: 90, up: 45, down: 35 } },
      near: 5,
    },
    // (0.6.600) In the menu of its take in the Prises (the second round button of its tile in the Sortie before).
    second = page => [cameraOf(page)].filter(Boolean);
  // Without a model that films a video again: no button of it on a clip.
  let page = await studioPage(tools, routes, { runs });
  try {
    page.mode('video');
    assert.equal(second(page).length, 0);
  } finally {
    page.restore();
  }
  // With one that lacks its files: the button greyed, with why (in its bubble); pressed, it changes nothing.
  const film = { id: 'r', name: 'LTX 2.5', verb: 'refilm_video', family: 'ltx25', roles: { source: { count: 1, media: ['video'], required: true } }, settings: [], refilm: bounds };
  page = await studioPage({ ...tools, refilm_video: [{ ...film, unavailable: 'Fichier absent : crossview-warp.safetensors.' }] }, routes, { runs });
  try {
    page.mode('video');
    const [held] = second(page);
    assert.deepEqual(
      [held.className, held.attributes['aria-disabled'], held.dataset.tip],
      [
        'glass-menu-item is-off',
        'true',
        'Changer d’angle : la même scène, vue d’un autre angle\nFichier absent : crossview-warp.safetensors.',
      ],
    );
    held.onclick();
    assert.equal(page.body.find('studio-refilm').length, 0);
  } finally {
    page.restore();
  }

  page = await studioPage({ ...tools, refilm_video: [film] }, routes, { runs });
  try {
    const { body, asked } = page,
      sent = () => asked.filter(([route]) => route === 'tools/action').at(-1)[1],
      count = () => asked.filter(([route]) => route === 'tools/action').length,
      generate = async () => {
        page.page['studio-view'].onkeydown({ key: 'Enter', ctrlKey: true, preventDefault() {} });
        await settle();
      },
      at = (azimuth, elevation = 0, distance = 1) => ({ azimuth, elevation, distance }),
      hand = (start, end = start) => page.table().hand({ start, end }),
      go = () => body.find('studio-go')[0],
      lit = 'Créer (Ctrl+Entrée)';
    page.mode('video');
    // On an image, (0.6.600) the « Changer d’angle » of an image (Qwen Image Edit), greyed here without it.
    assert.equal(cameraOf(page, 'fox').dataset.tip, 'Aucun modèle ne sait changer l’angle d’une image ici : il faut Qwen Image Edit.');
    // Its entry in the menu of the clip, beside « Prolonger »: its name, its words under the pointer.
    assert.deepEqual(takeMenuOf(page, 'film').words().slice(2, 4), ['Prolonger', 'Changer d’angle']);
    const [button] = second(page);
    assert.deepEqual([button.className, button.dataset.tip], ['glass-menu-item', 'Changer d’angle : la même scène, vue d’un autre angle']);
    button.onclick();
    // Under the prompt, the clip alone « À refilmer »: no line of time, no other case, no line « Caméra ».
    const [row] = body.find('studio-refilm');
    assert.deepEqual([row.className, row.attributes['aria-label'], row.children.map(piece => piece.find('studio-piece-word')[0].textContent)], [
      'studio-plateau-row studio-frames studio-refilm', 'Vidéo à refilmer', ['À refilmer'],
    ]);
    const clip = body.find('studio-prolong')[0];
    assert.match(clip.find('studio-slot-pick')[0].title, /^À refilmer · /);
    assert.deepEqual([clip.find('studio-slot-badge')[0].children[0].glyph, clip.find('studio-slot-remove')[0].attributes['aria-label']], ['camera', 'Retirer la vidéo à refilmer']);
    assert.deepEqual(['studio-span', 'studio-add', 'studio-camera-block'].map(name => body.find(name).length), [0, 0, 0]);
    // On the screen at once, the plateau: the picture of the clip, its number, what its model holds, both its ends.
    const { told } = page.table();
    assert.deepEqual([told.cas, told.mouvement, told.refilm, told.relief, page.table().aimed], ['prise', true, bounds, { adresse: runs[1].outputs[0].thumbUrl }, 1]);
    assert.match(told.titre, /^Changer d’angle, prise \d+$/);
    // « Générer » is « Changer d’angle », lit without a prompt: the clip says what is filmed.
    // Its field is empty and closed: the prompt of the video being written is neither shown nor sent.
    assert.deepEqual(
      [body.find('studio-go-label')[0].textContent, go().disabled, page.prompt().placeholder, page.prompt().value, page.prompt().disabled],
      ['Créer', false, 'Rien à écrire : seule la caméra change.', '', true],
    );
    // The angle shown at the start is the one that would be sent.
    const shown = page.table().boule().start;
    assert.equal(go().title, lit);
    // The camera of the clip itself: nothing is made of it. Greyed, why in the bubble, in place; its keys make nothing.
    const near = 'Trop près de la caméra de la vidéo : à si peu d’écart, le modèle se comporte mal.',
      table = page.table(),
      before = count();
    hand(at(0));
    assert.deepEqual([go().disabled, go().title, page.table() === table], [true, near, true]);
    await generate();
    assert.deepEqual([count(), page.said.at(-1), page.table() === table], [before, near, true]);
    // (Drawn again, « Créer » of the plateau says the same.)
    page.studio.render();
    assert.equal(page.table().told.empeche, near);
    // The same angle from the start to the end: one pose sent; no prompt, no length, no camera of a new video.
    hand(shown);
    assert.deepEqual([go().disabled, go().title], [false, lit]);
    await generate();
    assert.equal(sent().name, 'refilm_video');
    assert.deepEqual(sent().arguments.camera, shown);
    assert.deepEqual(
      [sent().arguments.intention, JSON.stringify(sent().arguments.source).includes('film'), ...['camera_start', 'prompt', 'duration', 'camera_speed'].map(key => key in sent().arguments)],
      ['Angle changé, demandé dans le Studio.', true, false, false, false, false],
    );
    // Not made (« rien », here): the plateau is back as it was, and says why.
    assert.deepEqual([page.table().boule().start, page.table().told.avis], [shown, 'rien']);
    // Its end moved: both are sent. « Créer » of the plateau is the one of the Studio.
    hand(at(-45), at(45));
    page.table().done();
    await settle();
    assert.deepEqual([sent().name, sent().arguments.camera_start, sent().arguments.camera], ['refilm_video', at(-45), at(45)]);
    // « Annuler »: a new video again, the prompt being written back in its field.
    second(page)[0].onclick();
    page.table().told.annule();
    assert.deepEqual(
      [body.find('studio-refilm').length, page.table(), body.find('studio-go-label')[0].textContent, page.prompt().value, page.prompt().disabled ?? false],
      [0, undefined, 'Créer', 'un renard court', false],
    );
    prolonger(page).onclick();
    assert.deepEqual([prolonged(body).length, page.table(), body.find('studio-go-label')[0].textContent], [1, undefined, 'Créer']);
    assert.match(prolonged(body)[0], /^À prolonger · /);
    await generate();
    assert.equal(sent().name, 'extend_video');
    // (0.6.244) « Prolonger » of the clip whose camera is being changed, without « Annuler » first: a continuation.
    second(page)[0].onclick();
    assert.deepEqual([page.table().boule().start, page.table().boule().end], [at(-45), at(45)]);
    prolonger(page).onclick();
    assert.deepEqual([prolonged(body).length, page.table(), body.find('studio-refilm').length, body.find('studio-go-label')[0].textContent], [1, undefined, 0, 'Créer']);
    second(page)[0].onclick();
    assert.deepEqual([body.find('studio-refilm').length, body.find('studio-go-label')[0].textContent], [1, 'Créer']);
    // Nothing written at all: it is made all the same (the clip says what is filmed).
    page.table().told.annule();
    page.prompt().value = '';
    page.prompt().oninput();
    second(page)[0].onclick();
    const last = count();
    await generate();
    assert.deepEqual([count(), sent().name, 'prompt' in sent().arguments], [last + 1, 'refilm_video', false]);
  } finally {
    page.restore();
  }
});

test('(0.6.250) « Changer d’angle » : la taille à laquelle le clip est refilmé se choisit ; plus grand est dit plus long, jamais refusé', async () => {
  // (His words of 23/11: « je veux que l’user puisse choisir sa resolution d’entrée […] ne pas griser les grande
  // resolution, juste mettre un triger warning », then « la durée ne sera pas la meme en fonction des pc, donc
  // generalise »: the time said is the one this computer took, never one measured elsewhere.)
  const { tools, runs } = continuing(),
    routes = { 'tools/action': () => ({ requestId: 'q', plan: { parameters: {} } }), 'tools/execute': () => ({ id: 'j', state: 'error', error: 'rien' }) },
    film = refilm => ({ id: 'r', name: 'Changer d’angle (LTX 2.5)', verb: 'refilm_video', family: 'ltx25_refilm', roles: { source: { count: 1, media: ['video'], required: true } }, settings: [], refilm }),
    // (0.6.600) In the menu of its take in the Prises (the second button of its tile in the Sortie before).
    second = (page, id = 'film') => cameraOf(page, id),
    looked = body => {
      const bar = body.find('studio-bar').find(item => item.dataset.ai === 'refilm-size'),
        [said] = body.find('studio-refilm-said');
      return { bar, said, now: [bar.max, bar.value, bar.attributes['aria-valuetext'], said.hidden ? '' : said.textContent, said.dataset.warn] };
    },
    move = (body, place) => {
      const { bar } = looked(body);
      bar.value = String(place);
      bar.oninput();
      return looked(body).now;
    };
  runs.push({ id: 'bare', conversationId: 'c1', mediaType: 'video', workflowId: 'v', prompt: 'un phare', parameters: { frames: 121, fps: 24 }, outputs: [{ originalUrl: '/b.mp4', thumbUrl: '/b.jpg', take: 4 }] });
  // (A smaller clip of the project: 768 × 448.)
  runs.push({ id: 'small', conversationId: 'c1', mediaType: 'video', workflowId: 'v', prompt: 'une mouette', parameters: { width: 768, height: 448, frames: 121, fps: 24 }, outputs: [{ originalUrl: '/s.mp4', thumbUrl: '/s.jpg', take: 3 }] });

  // A computer that never changed a camera. The clip is 1344 × 768, 5 s: its bar offers the sizes of its format
  // up to its own, and starts on the one advised (1024 × 576), with nothing said under it.
  let page = await studioPage({ ...tools, refilm_video: [film({})] }, routes, { runs });
  try {
    const { body, asked } = page,
      sent = () => asked.filter(([route]) => route === 'tools/action').at(-1)[1],
      generate = async () => {
        page.page['studio-view'].onkeydown({ key: 'Enter', ctrlKey: true, preventDefault() {} });
        await settle();
      },
      go = () => body.find('studio-go')[0];
    page.mode('video');
    second(page).onclick();
    assert.deepEqual(looked(body).now, ['3', '2', '1024 × 576', '', 'false']);
    // (Its line is not there while it says nothing.)
    assert.equal(looked(body).said.hidden, true);
    const [block] = body.find('studio-refilm-size');
    assert.deepEqual(
      [block.className, block.find('studio-bar-line')[0].title, block.find('studio-bar-label')[0].textContent, block.find('studio-bar-notch').length, looked(body).said.attributes.role],
      ['studio-set-block studio-set-shape studio-refilm-size', 'La vidéo est ramenée à cette taille avant d’être refilmée. Plus grand : plus long.', 'Résolution', 4, 'status'],
    );
    // (In the place of the format and the length of a new video: neither is offered for a clip filmed again.)
    assert.deepEqual([body.find('studio-formats').length, body.find('studio-bar').filter(item => ['size', 'duration'].includes(item.dataset.ai)).length], [0, 0]);
    // Its own size, larger: said longer, in the colour of a warning, by how much. Never refused: the button stays lit.
    assert.deepEqual(move(body, 3), ['3', '3', '1344 × 768', 'Plus long à cette taille : environ 2 fois le temps de 1024 × 576.', 'true']);
    assert.deepEqual([go().disabled, body.find('studio-go-label')[0].textContent, looked(body).said.hidden], [false, 'Créer', false]);
    await generate();
    assert.deepEqual([sent().name, sent().arguments.size], ['refilm_video', { width: 1344, height: 768 }]);
    // The smallest: nothing to warn of. Sent as chosen.
    second(page).onclick();
    assert.deepEqual(looked(body).now, ['3', '3', '1344 × 768', 'Plus long à cette taille : environ 2 fois le temps de 1024 × 576.', 'true'], 'kept while the clip is the same');
    assert.deepEqual(move(body, 0), ['3', '0', '512 × 288', '', 'false']);
    await generate();
    assert.deepEqual(sent().arguments.size, { width: 512, height: 288 });
    // Another clip starts again from what suits it: a clip of 768 × 448 on its own size, the largest it has.
    second(page, 'small').onclick();
    assert.deepEqual(looked(body).now, ['1', '1', '768 × 448', '', 'false']);
    await generate();
    assert.deepEqual(sent().arguments.size, { width: 768, height: 448 });
    // A clip whose size is not known (a file from elsewhere): no bar, and no size is sent; the server takes its own.
    second(page, 'bare').onclick();
    assert.deepEqual([body.find('studio-refilm-size').length, body.find('studio-refilm').length], [0, 1]);
    await generate();
    assert.deepEqual([sent().name, 'size' in sent().arguments], ['refilm_video', false]);
  } finally {
    page.restore();
  }

  // A computer that has changed a camera before (768 × 448, 121 frames, in 113 s): it says how long it would
  // take, and starts on the largest size within its patience (60 s of work for a second of video).
  page = await studioPage({ ...tools, refilm_video: [film({ made: [{ pixels: 768 * 448, frames: 121, seconds: 113 }], patience: 60 })] }, routes, { runs });
  try {
    const { body } = page;
    page.mode('video');
    second(page).onclick();
    assert.deepEqual(looked(body).now, ['3', '2', '1024 × 576', 'Environ 3 min 10 sur cet ordinateur.', 'false']);
    assert.deepEqual(move(body, 1), ['3', '1', '768 × 448', 'Environ 1 min 50 sur cet ordinateur.', 'false']);
    // Beyond its patience: a warning, with the time. The button stays lit.
    assert.deepEqual(move(body, 3), ['3', '3', '1344 × 768', 'Long à cette taille : environ 6 min sur cet ordinateur.', 'true']);
    assert.equal(body.find('studio-go')[0].disabled, false);
  } finally {
    page.restore();
  }
  // A slower computer (the same change of camera in 400 s): it starts lower, and warns sooner.
  page = await studioPage({ ...tools, refilm_video: [film({ made: [{ pixels: 768 * 448, frames: 121, seconds: 400 }] })] }, routes, { runs });
  try {
    const { body } = page;
    page.mode('video');
    second(page).onclick();
    assert.deepEqual(looked(body).now, ['3', '0', '512 × 288', 'Environ 2 min 50 sur cet ordinateur.', 'false']);
    assert.deepEqual(move(body, 1), ['3', '1', '768 × 448', 'Long à cette taille : environ 7 min sur cet ordinateur.', 'true']);
  } finally {
    page.restore();
  }
});

test('(0.6.258) an image made larger: its size at its bottom right, a loupe of 200 px at 100 % under the pointer (the image it was made from at the left), « Comparer » to take it away; none for another image, none while it is made larger again', async () => {
  const image = { id: 'w', name: 'Image', roles: {}, limits: sizes, direct: true, size: { width: 1024, height: 1024 }, settings: [], seeded: true },
    seedvr = { id: 'sv', name: 'Upscale SeedVR2', media: 'image', verb: 'upscale', roles: { source: { count: 1, media: ['image'], required: true } }, settings: [], finish: { key: 'scale', choices: [2, 4], standard: 2 } };
  const original = { id: 'a', conversationId: 'c1', prompt: 'un phare', outputs: [{ originalUrl: '/a.png', take: 1, width: 1024, height: 1024 }] },
    // (Its settings say what was asked of the model, the size of the image it was made from: its output says its own.)
    larger = (id, from, url) => ({
      id,
      conversationId: 'c1',
      prompt: 'un phare',
      parameters: { pipeline: 'seedvr2', width: 1024, height: 1024, references: [{ role: 'source_image', output_id: from, output_index: 0 }] },
      outputs: [{ originalUrl: url, take: 2, width: 2048, height: 2048 }],
    });
  const seen = [];
  const page = await studioPage(
    { create_image: [image], upscale: [seedvr] },
    {
      'tools/actions': () => ({ upscale: ['image'] }),
      'tools/action': () => ({ requestId: 'q', plan: { parameters: {} } }),
      'tools/execute': () => {
        // Made larger again: veiled, neither its loupe nor its size meanwhile.
        const frame = page.body.find('studio-frame')[0];
        seen.push([frame.className.includes('is-finishing'), frame.find('studio-loupe').length, frame.find('studio-frame-size').length]);
        return { id: 'j', state: 'error', error: 'rien' };
      },
    },
    { runs: [larger('u', 'a', '/u.png'), original] },
  );
  const { body, restore } = page;
  const frame = () => body.find('studio-frame')[0],
    loupe = () => body.find('studio-loupe')[0],
    compare = () => body.find('studio-bar-acts')[0]?.find('output-action-compare')[0],
    images = () => loupe().find('studio-loupe-half').map(half => half.children[0]),
    move = (clientX, clientY, pointerType = 'mouse') => {
      const picture = body.find('studio-frame-result')[0];
      picture.getBoundingClientRect = () => ({ left: 100, top: 50, width: 400, height: 400 });
      frame().getBoundingClientRect = () => ({ left: 92, top: 42, width: 416, height: 416 });
      frame().onpointermove({ clientX, clientY, pointerType });
    };
  try {
    await settle();
    assert.equal(screenOf(body.find('studio-frame-result')[0]).src, '/u.png');
    // Its size, from its output (not the size it was asked from).
    const [size] = body.find('studio-frame-size');
    assert.deepEqual([size.textContent, size.hidden], ['2048 × 2048', false]);
    // The loupe, hidden until the pointer comes: the image it was made from at the left, the one made larger at the right.
    // (0.6.262) Above the page (popover), never cut by the frame: placed in the window.
    assert.deepEqual([loupe().hidden, loupe().attributes['aria-hidden'], loupe().attributes.popover], [true, 'true', 'manual']);
    let lifted = false;
    Object.assign(loupe(), {
      matches: selector => selector === ':popover-open' && lifted,
      showPopover: () => void (lifted = true),
      hidePopover: () => void (lifted = false),
    });
    assert.deepEqual(
      loupe().find('studio-loupe-half').map(half => half.className),
      ['studio-loupe-half is-before', 'studio-loupe-half is-after'],
    );
    assert.deepEqual(images().map(item => item.src), ['/a.png', '/u.png']);
    assert.equal(loupe().find('studio-loupe-line').length, 1);
    // « Comparer », the last of the actions of the take (0.6.600: in the bar under the screen), pressed.
    const rail = body.find('studio-bar-acts')[0].find('output-actions')[0];
    assert.equal(rail.children.at(-1), compare());
    assert.deepEqual([compare().children[1].textContent, compare().attributes['aria-pressed']], ['Comparer', 'true']);
    assert.match(compare().attributes['aria-label'], /l’originale à gauche, l’agrandie à droite/);
    // Under the pointer, at the middle of the image and a quarter of its height: centred on it, at 100 % (2048 px).
    move(300, 150);
    assert.deepEqual([loupe().hidden, lifted], [false, true]);
    assert.equal(loupe().style.transform, 'translate(200px, 50px)');
    for (const item of images())
      assert.deepEqual([item.style.width, item.style.height, item.style.transform], ['2048px', '2048px', 'translate(-924px, -412px)']);
    // Out of the image (its frame around it): hidden; by touch, none.
    move(96, 150);
    assert.deepEqual([loupe().hidden, lifted], [true, false]);
    move(300, 150, 'touch');
    assert.equal(loupe().hidden, true);
    // « Comparer » released: no loupe, said in place (the focus stays on it); pressed again, it comes back.
    move(300, 150);
    const pressed = compare();
    pressed.onclick();
    assert.deepEqual([compare(), pressed.attributes['aria-pressed'], loupe().hidden], [pressed, 'false', true]);
    assert.match(pressed.attributes['aria-label'], /remettre la loupe/);
    move(300, 150);
    assert.equal(loupe().hidden, true);
    pressed.onclick();
    move(300, 150);
    assert.deepEqual([pressed.attributes['aria-pressed'], loupe().hidden], ['true', false]);
    // Made larger again: neither meanwhile.
    rail.find('output-action-upscale')[0].onclick();
    await body.find('studio-go')[0].onclick();
    await settle();
    assert.deepEqual(seen, [[true, 0, 0]]);
  } finally {
    restore();
  }
  // The image it was made from gone from the project: its size alone, no loupe, no « Comparer ». Another image: none.
  // (0.6.262) A photo of the computer made larger (put on the screen, kept as a reference: its source is the
  // reference): compared with it while it is in the project; its size alone once it is not.
  const fromFile = {
    id: 'f',
    conversationId: 'c1',
    prompt: '',
    parameters: { pipeline: 'seedvr2', width: 1024, height: 1024, references: [{ role: 'source_image', resource_id: 'r9' }] },
    outputs: [{ originalUrl: '/f.png', take: 3, width: 2048, height: 2048 }],
  };
  for (const [runs, wanted, resource = undefined, before = undefined] of [
    [[larger('v', 'gone', '/v.png')], [1, 0, false]],
    [[original], [0, 0, false]],
    [[fromFile], [1, 1, true], id => (id === 'r9' ? { id, originalUrl: '/ref/r9.png', previewUrl: '/preview/r9.webp' } : null), '/ref/r9.png'],
    [[fromFile], [1, 0, false], () => null],
  ]) {
    const other = await studioPage({ create_image: [image], upscale: [seedvr] }, { 'tools/actions': () => ({ upscale: ['image'] }) }, { runs, ...(resource ? { resource } : {}) });
    try {
      await settle();
      assert.deepEqual(
        [other.body.find('studio-frame-size').length, other.body.find('studio-loupe').length, Boolean(other.body.find('studio-bar-acts')[0]?.find('output-action-compare')[0])],
        wanted,
      );
      if (before)
        assert.deepEqual(other.body.find('studio-loupe-half').map(half => half.children[0].src), [before, '/f.png'], 'the reference at the left, the image made larger at the right');
    } finally {
      other.restore();
    }
  }
});

// ------------------------------------------------------------------ relecture du 25/11 (rapport 4)
// What the tests below share: a model that interpolates, one that makes bigger, one that edits an image, two takes.
const reviewed = {
  rife: { id: 'rife', name: 'Interpoler (RIFE 4.26)', media: 'video', verb: 'interpolate', family: 'rife', roles: { source: { count: 1, media: ['video'], required: true } }, settings: [], finish: { key: 'multiplier', choices: [2, 4], standard: 2 } },
  seedvr: { id: 'sv', name: 'Upscale SeedVR2', media: 'image', verb: 'upscale', family: 'seedvr2', roles: { source: { count: 1, media: ['image'], required: true } }, settings: [], finish: { key: 'scale', choices: [2, 4], standard: 2 } },
  editor: { id: 'k', name: 'Krea 2', family: 'krea2', verb: 'create_image', seeded: true, direct: true, limits: sizes, size: { width: 1024, height: 1024 }, settings: [], roles: { source: { count: 1, media: ['image'], many: false }, reference: { count: 0, media: [], many: true } } },
  clip: { id: 'c', conversationId: 'c1', mediaType: 'video', workflowId: 'wan', prompt: 'la mer', parameters: { fps: 24, frames: 121, width: 768, height: 448 }, outputs: [{ originalUrl: '/c.mp4', thumbUrl: '/c.jpg', take: 4 }] },
  image: (id, take) => ({ id, conversationId: 'c1', workflowId: 'w', prompt: 'un phare', parameters: { width: 1024, height: 1024 }, outputs: [{ originalUrl: `/${id}.png`, thumbUrl: `/${id}.jpg`, take, width: 1024, height: 1024 }] }),
};

test('« Animer » and « Modifier » of a take leave the page « Agrandir » or « Interpoler » open before them (0.6.298)', async () => {
  // (Report 4, point 2. The same medium kept the page open: its button still said « Interpoler », the image went
  // in a case of the draft hidden behind it, and the click seemed to do nothing.)
  const { rife, seedvr, editor, clip, image } = reviewed,
    shown = body => ({
      mode: body.dataset.mode,
      finish: body.find('studio-finish').length,
      go: body.find('studio-go-label')[0].textContent,
    });
  const interpolating = await studioPage(
    { create_image: [still], create_video: [wanStudio()], interpolate: [rife] },
    { 'tools/actions': () => ({ interpolate: ['video'], animate: ['image'] }) },
    { runs: [clip, image('a', 1)] },
  );
  try {
    const { body } = interpolating;
    interpolating.mode('video');
    await settle();
    body.find('studio-bar-acts')[0].find('output-action-interpolate')[0].onclick();
    assert.deepEqual(shown(body), { mode: 'video', finish: 1, go: 'Interpoler' });
    // « Animer » of an image of the Prises (0.6.600: in the menu of its take): the page Vidéo, the image at its start.
    takeMenuOf(interpolating, 'a').entry('Animer').onclick();
    assert.deepEqual(shown(body), { mode: 'video', finish: 0, go: 'Créer' });
    assert.equal(body.find('studio-frame-start')[0]?.src, '/a.jpg');
  } finally {
    interpolating.restore();
  }
  const growing = await studioPage(
    { create_image: [editor], upscale: [seedvr] },
    { 'tools/actions': () => ({ upscale: ['image'] }) },
    { runs: [image('b', 2), image('a', 1)] },
  );
  try {
    const { body } = growing;
    await settle();
    body.find('studio-bar-acts')[0].find('output-action-upscale')[0].onclick();
    assert.deepEqual(shown(body), { mode: 'image', finish: 1, go: 'Upscale' });
    // « Modifier » of another image, from its menu: the page Image, that image in « Image à modifier ».
    takeMenuOf(growing, 'a').entry('Modifier').onclick();
    assert.deepEqual(shown(body), { mode: 'image', finish: 0, go: 'Créer' });
    const source = body.find('studio-slot').find(slot => slot.dataset.slot === 'source-0');
    assert.ok(source.className.includes('is-filled'));
  } finally {
    growing.restore();
  }
});

test('(0.6.474) « Animer » and « Prolonger » asked from the viewer of the Sortie or from the Archives: what the buttons of the screen do', async () => {
  // (Étude du 27/11, défaut 1.) Through the Chat, a line was written in its box, out of sight, and the Studio went to
  // the newest take of the conversation: here a sound, in Son. Asked as the Studio comes on screen (app.js,
  // actInStudio), its takes being read: read and settled first, the newest take does not come over the picture.
  const { clip, image } = reviewed,
    noise = {
      id: 'n',
      conversationId: 'c1',
      mediaType: 'audio',
      workflowId: 's',
      prompt: 'des vagues',
      outputs: [{ originalUrl: '/n.wav', take: 6 }],
    },
    shown = body => [
      body.dataset.mode,
      body.find('studio-frame-start')[0]?.src ?? null,
      body.find('studio-go-label')[0]?.textContent,
    ];
  const page = await studioPage(
    {
      create_image: [still],
      create_video: [wanStudio()],
      create_audio: [{ id: 's', name: 'Bruitages', roles: {}, settings: [] }],
      extend_video: [{ ...wanStudio(), verb: 'extend_video' }],
    },
    { 'tools/actions': () => ({ animate: ['image'], extend_video: ['video'] }) },
    { runs: [noise, clip, image('a', 1)], open: false },
  );
  const { body, studio, restore } = page;
  try {
    assert.equal(typeof studio.act, 'function');
    // From the Archives: the Studio comes on screen (open) and is asked at once, its tools and its takes unread.
    const opening = studio.open();
    const batch = { ...image('a', 1), outputs: [image('a', 1).outputs[0], image('b', 2).outputs[0]], outputIndex: 1 };
    await studio.act(batch, 'animate');
    await opening;
    await settle();
    assert.deepEqual(shown(body), ['video', '/b.jpg', 'Créer']);
    // From the viewer of the Sortie, the Studio on screen in Son: the page Vidéo, the picture in « Début ».
    page.mode('audio');
    await studio.act(image('a', 1), 'animate');
    await settle();
    assert.deepEqual(shown(body), ['video', '/a.jpg', 'Créer']);
    // « Prolonger » of a clip: its suite in Vidéo, as from the bar of the screen.
    page.mode('image');
    await studio.act(clip, 'extend');
    await settle();
    assert.deepEqual([body.dataset.mode, body.find('studio-go-label')[0]?.textContent], ['video', 'Créer']);
  } finally {
    restore();
  }
});

test('a file dropped or pasted on the column never goes to a case the page does not draw (0.6.299)', async () => {
  // (Report 4, point 3. On « Agrandir » the image was imported as a reference of the project, nothing changed on
  // screen and no word was said; it came back later as « Image à modifier » of the page behind.)
  const { seedvr, editor, image } = reviewed,
    png = name => ({ name, type: 'image/png' }),
    mp4 = name => ({ name, type: 'video/mp4' }),
    drop = (body, file) => body.find('studio-write')[0].ondrop({ preventDefault() {}, dataTransfer: { files: [file] } }),
    paste = (body, file) => body.find('studio-write')[0].onpaste({ preventDefault() {}, clipboardData: { files: [file] } }),
    filled = body => body.find('studio-slot').filter(slot => slot.className.includes('is-filled')).map(slot => slot.dataset.slot),
    NO_FILE = 'Cette page part d’une prise des Prises : elle ne prend pas de fichier.';
  const growing = await studioPage(
    { create_image: [editor], upscale: [seedvr] },
    { 'tools/actions': () => ({ upscale: ['image'] }) },
    { runs: [image('a', 1)] },
  );
  try {
    const { body, notices } = growing;
    await settle();
    body.find('studio-bar-acts')[0].find('output-action-upscale')[0].onclick();
    const before = importedInto.length;
    drop(body, png('photo.png'));
    paste(body, png('collée.png'));
    drop(body, mp4('film.mp4'));
    await settle();
    // Nothing imported, and why said each time; the page is still « Agrandir ».
    assert.deepEqual([importedInto.length - before, notices, body.find('studio-finish').length], [0, [NO_FILE, NO_FILE, NO_FILE], 1]);
    // The page left: the case of the page behind it is as it was, empty.
    body.find('studio-finish')[0].find('studio-slot-remove')[0].onclick();
    assert.deepEqual(filled(body), []);
    // There, as before: the image dropped goes to its case.
    drop(body, png('photo.png'));
    await settle();
    assert.deepEqual([importedInto.length - before, filled(body)], [1, ['source-0']]);
  } finally {
    growing.restore();
  }

  // « Prolonger »: the clip it goes on from is the take chosen, never a file dropped; an image goes to a case it draws.
  const { tools, runs } = continuing(),
    [extend] = tools.extend_video;
  extend.roles = { ...extend.roles, end_image: { count: 1, media: ['image'] } };
  const going = await studioPage(tools, {}, { runs });
  try {
    const { body, notices } = going;
    prolonger(going).onclick();
    assert.deepEqual(prolonged(body), ['À prolonger · PRISE 1 · 05.04 S']);
    const before = importedInto.length;
    drop(body, mp4('autre.mp4'));
    await settle();
    assert.deepEqual(
      [importedInto.length - before, notices.at(-1), prolonged(body)],
      [0, 'Cette page part de la prise choisie dans les Prises : elle ne prend pas d’autre vidéo.', ['À prolonger · PRISE 1 · 05.04 S']],
    );
    drop(body, png('fin.png'));
    await settle();
    // (The clip it goes on from is drawn as its first piece, the case « source » of the page: still that take.)
    assert.deepEqual(
      [importedInto.length - before, filled(body), prolonged(body)],
      [1, ['source-0', 'end_image-0'], ['À prolonger · PRISE 1 · 05.04 S']],
    );
    // Its only case of an image taken: said as such, and nothing goes behind the clip.
    drop(body, png('autre.png'));
    await settle();
    assert.deepEqual([importedInto.length - before, notices.at(-1)], [1, 'Toutes les cases d’images sont prises.']);
  } finally {
    going.restore();
  }
});

test('a take deleted leaves nothing of it in the Studio: neither the take it looked at nor a case it filled (0.6.300)', async () => {
  // (Report 4, point 8.) Laid at the start of a video by « Animer », then deleted: its case stayed filled, and
  // « Générer » sent a take that was gone.
  const { clip, image } = reviewed,
    deleting = all => ({ 'studio/delete': body => (all.splice(all.findIndex(item => item.id === body.id), 1), {}) }),
    start = body => body.find('studio-slot').find(slot => slot.dataset.slot === 'start_image-0');
  const all = [image('a', 1)];
  const laid = await studioPage(
    { create_image: [still], create_video: [wanStudio()] },
    { ...deleting(all), 'tools/action': () => ({ requestId: 'q', plan: { parameters: {} } }), 'tools/execute': () => ({ id: 'j', state: 'error', error: 'rien' }) },
    { runs: all },
  );
  try {
    const { body, studio, asked, notices } = laid;
    await settle();
    // (0.6.600) « Animer » in the menu of its take in the Prises (on its tile in the Sortie before).
    takeMenuOf(laid, 'a').entry('Animer').onclick();
    assert.deepEqual([body.dataset.mode, start(body).className.includes('is-filled')], ['video', true]);
    await studio.remove(all[0]);
    await settle();
    assert.deepEqual([start(body).className.includes('is-filled'), notices.at(-1)], [false, 'La prise supprimée a été retirée de sa case.']);
    laid.prompt().value = 'la mer monte';
    laid.prompt().oninput();
    await body.find('studio-go')[0].onclick();
    await settle();
    // (Whether the model can go without it or asks for another image first: the one that is gone is never sent.)
    const sent = asked.filter(([route]) => route === 'tools/action').map(([, asking]) => asking.arguments?.start_image?.output);
    assert.equal(sent.includes('a'), false);
  } finally {
    laid.restore();
  }

  // Looked at (« Afficher dans le Studio »), then deleted: the next take made in the Chat chooses the mode again.
  const modeAfter = async looked => {
    const takes = [image('a', 1)];
    const page = await studioPage(
      { create_image: [still], create_video: [{ ...wanStudio(), id: 'wan' }] },
      deleting(takes),
      { runs: takes },
    );
    try {
      await settle();
      if (looked) {
        page.studio.show(takes[0]);
        await page.studio.remove(takes[0]);
      }
      takes.unshift({ ...clip, id: 'v1' });
      page.studio.invalidate();
      await page.studio.open();
      await settle();
      return page.body.dataset.mode;
    } finally {
      page.restore();
    }
  };
  assert.deepEqual([await modeAfter(false), await modeAfter(true)], ['video', 'video']);

  // Deleted from another conversation of the project, or while another take is looked at: the case it filled is
  // empty when the Studio comes back to it.
  const animate = page => takeMenuOf(page, 'a').entry('Animer').onclick();
  let conversation = 'c1';
  // (A clip made after it stays in its conversation: the Studio comes back to it as it was left.)
  const takes = [clip, image('a', 1)],
    elsewhere = await studioPage(
      { create_image: [still], create_video: [{ ...wanStudio(), id: 'wan' }] },
      deleting(takes),
      { runs: takes, conversation: () => conversation, project: () => 'p1' },
    );
  try {
    const { body, studio } = elsewhere;
    await settle();
    animate(elsewhere);
    assert.equal(start(body).className.includes('is-filled'), true);
    conversation = 'c2';
    studio.conversationChanged();
    await settle();
    await studio.remove({ ...takes[1] });
    conversation = 'c1';
    studio.conversationChanged();
    await settle();
    assert.deepEqual([body.dataset.mode, start(body).className.includes('is-filled')], ['video', false]);
  } finally {
    elsewhere.restore();
  }
  const pair = [image('b', 2), image('a', 1)],
    looking = await studioPage({ create_image: [still], create_video: [wanStudio()] }, deleting(pair), { runs: pair });
  try {
    const { body, studio } = looking;
    await settle();
    animate(looking);
    studio.show(pair[0]);
    await studio.remove(pair[1]);
    await settle();
    body.find('studio-look-back')[0].onclick();
    assert.deepEqual([body.dataset.mode, start(body).className.includes('is-filled')], ['video', false]);
  } finally {
    looking.restore();
  }
});

test('the takes of a place left while they were read are never shown in the one the page is on (0.6.301)', async () => {
  // (Report 4, point 6. Two conversations opened one after the other, the first answered last: the Sortie of
  // the second showed the takes of the project of the first, and opening the Studio did not read them again.)
  // (0.6.600) The Prises of the page, the Sortie of before.
  let conversation = 'c1',
    project = 'p1';
  const waiting = new Map(),
    take = (id, conversationId, prompt) => ({ id, conversationId, workflowId: 'w', prompt, parameters: { width: 1024, height: 1024 }, outputs: [{ originalUrl: `/${id}.png`, take: 1 }] }),
    place = route => /project-gallery\/(p\d)/.exec(route)?.[1];
  const page = await studioPage(
    { create_image: [still] },
    {},
    {
      conversation: () => conversation,
      project: () => project,
      gallery: route =>
        place(route) === 'p1'
          ? { runs: [take('a1', 'c1', 'projet 1')] }
          : new Promise(resolve => waiting.set(place(route), resolve)),
    },
  );
  try {
    const { studio, asked } = page,
      sortie = () => prises(page).map(tile => tile.dataset.id),
      reads = () => asked.filter(([route]) => route.startsWith('project-gallery/')).length;
    await settle();
    assert.deepEqual(sortie(), ['a1']);
    conversation = 'c2';
    project = 'p2';
    studio.conversationChanged();
    conversation = 'c3';
    project = 'p3';
    studio.conversationChanged();
    await settle();
    assert.deepEqual([...waiting.keys()], ['p2', 'p3']);
    // The project the page is on answers first, the one it left after it.
    waiting.get('p3')({ runs: [take('a3', 'c3', 'projet 3')] });
    await settle();
    waiting.get('p2')({ runs: [take('a2', 'c2', 'projet 2')] });
    await settle();
    assert.deepEqual(sortie(), ['a3']);
    // Nothing to read again: what is shown is what was read for this place.
    const before = reads();
    await studio.open();
    await settle();
    assert.deepEqual([sortie(), reads() - before], [['a3'], 0]);
  } finally {
    page.restore();
  }
});

// ------------------------------------------------------------------ lot 3 du 25/11 (rapport 4)
/** The seed of the page (« Plus de réglages » opened for it), the clip it continues, the words of « Générer ». */
const reviewedShown = body => {
  if (!body.find('studio-seed').length) body.find('studio-more-pill')[0].onclick();
  const [seed] = body.find('studio-seed'),
    [go] = body.find('studio-go-label');
  return { seed: seed.children[1].value, suite: prolonged(body), go: go.textContent };
};

test('a proposal stopped with its turn gives back its seed and its clip, as declined (0.6.316)', async () => {
  // (Report 4, point 1. « Arrêter » during « Préparation… » of a proposal changed, then « Générer » on it: the seed 7
  // of the proposal stayed, hidden under « Plus de réglages », for every creation by hand after it, and the page
  // still said « Générer la suite ».)
  const { tools, runs } = continuing();
  const waiting = await studioPage(tools, {}, { runs });
  try {
    waiting.mode('video');
    const { body, studio } = waiting,
      turn = new AbortController(),
      answer = studio.propose(continuation(), turn.signal);
    await until(() => body.find('studio-decline').length === 1);
    assert.equal(reviewedShown(body).seed, '7');
    turn.abort();
    await assert.rejects(answer);
    await studio.settled({ error: 'Génération arrêtée.' });
    assert.deepEqual(reviewedShown(body), { seed: '', suite: [], go: 'Créer' });
  } finally {
    waiting.restore();
  }
  let revised;
  const turn = new AbortController(),
    sending = await studioPage(
      tools,
      { 'tools/revise': () => new Promise(resolve => (revised = resolve)) },
      { runs, extra: { stopTurn: () => turn.abort() } },
    );
  try {
    sending.mode('video');
    const { body, studio } = sending,
      answer = studio.propose(continuation(), turn.signal);
    await until(() => body.find('studio-decline').length === 1);
    sending.prompt().value = 'Le renard saute dans la neige';
    sending.prompt().oninput();
    const going = body.find('studio-go')[0].onclick();
    await settle();
    body.find('studio-stop')[0].onclick();
    revised({ requestId: 'q2', approvalToken: 't2', plan: { parameters: {} } });
    await assert.rejects(answer);
    await going;
    await studio.settled({ error: 'Génération arrêtée.' });
    assert.deepEqual(reviewedShown(body), { seed: '', suite: [], go: 'Créer' });
  } finally {
    sending.restore();
  }
});

/** « Changer d’angle » as the catalog gives it (`follows`, lib/tool-catalog.mjs), and its page opened on a clip. */
const refilmer = {
  id: 'r',
  name: 'Changer d’angle (LTX 2.5)',
  verb: 'refilm_video',
  family: 'ltx25_refilm',
  follows: true,
  roles: { source: { count: 1, media: ['video'], required: true } },
  settings: [],
};
const refilmOn = (page, id = 'film') => {
  page.mode('video');
  cameraOf(page, id).onclick();
};

test('Ctrl+E rewrites no hidden prompt: neither on « Agrandir » nor on « Changer d’angle » (0.6.317)', async () => {
  // (Report 4, point 4. On « Agrandir » the key sent the prompt of Image, hidden behind the page, and wrote it again;
  // on « Changer d’angle » it said « Ajoutez d’abord la vidéo et le personnage. », as the title of its wand.)
  const { seedvr, editor, image } = reviewed,
    sent = [],
    routes = { 'studio/enrich': body => (sent.push(body), { prompt: 'A lighthouse in the fog, enriched.' }) },
    ctrlE = page => page.page['studio-view'].onkeydown({ key: 'e', ctrlKey: true, preventDefault() {}, target: {} });
  const growing = await studioPage(
    { create_image: [editor], upscale: [seedvr] },
    { ...routes, 'tools/actions': () => ({ upscale: ['image'] }) },
    { runs: [image('a', 1)] },
  );
  try {
    const { body } = growing;
    await settle();
    growing.prompt().value = 'un phare dans la brume';
    growing.prompt().oninput();
    body.find('studio-bar-acts')[0].find('output-action-upscale')[0].onclick();
    ctrlE(growing);
    await settle();
    body.find('studio-finish')[0].find('studio-slot-remove')[0].onclick();
    assert.deepEqual([sent.length, growing.prompt().value], [0, 'un phare dans la brume']);
  } finally {
    growing.restore();
  }
  const { tools, runs } = continuing(),
    filming = await studioPage({ ...tools, refilm_video: [refilmer] }, routes, { runs });
  try {
    const { body } = filming;
    refilmOn(filming);
    assert.deepEqual([body.find('studio-refilm').length, body.find('studio-enrich-go').length], [1, 0]);
    ctrlE(filming);
    await settle();
    assert.deepEqual([sent.length, body.find('studio-error').map(line => line.textContent)], [0, []]);
  } finally {
    filming.restore();
  }
});

test('the tries of a series « − n + » on a continuation draw their seed for its own model (0.6.319)', async () => {
  // (Report 4, point 7. Its model has a seed « Fixe », the one of Vidéo none: the page left the continuation after
  // the first try, the next one read the model of Vidéo and went with no new seed, the same as the first.)
  const { tools, runs } = continuing(),
    [, film] = runs;
  tools.extend_video[0] = { ...tools.extend_video[0], id: 'x', seeded: false, seedFixed: 5 };
  let made = 0;
  const take = () => ({
    ...film,
    id: 'n' + ++made,
    workflowId: 'x',
    outputs: [{ originalUrl: `/n${made}.mp4`, take: 10 + made }],
  });
  const page = await studioPage(
    tools,
    {
      'tools/action': () => ({ requestId: 'q' + (made + 1), approvalToken: 't', plan: { parameters: {} } }),
      'tools/revise': ({ requestId, edits }) => ({ requestId: requestId + 'b', plan: { parameters: edits } }),
      'tools/execute': () => {
        const record = take();
        page.runs.unshift(record);
        return { id: 'j', state: 'done', record };
      },
    },
    { runs },
  );
  const { body, asked } = page;
  try {
    page.mode('video');
    prolonger(page).onclick();
    page.prompt().value = 'Le renard saute';
    page.prompt().oninput();
    // (0.6.600) « + » of « − 1 + »: two versions.
    body.find('studio-tries')[0].children[2].onclick();
    assert.equal(body.find('studio-tries-count')[0].textContent, '2');
    await body.find('studio-go')[0].onclick();
    await until(() => made === 2);
    await settle();
    const [first] = asked.filter(([route]) => route === 'tools/action').map(([, sent]) => sent.arguments),
      revised = asked.filter(([route]) => route === 'tools/revise').map(([, sent]) => sent.edits);
    assert.equal(first.seed, undefined);
    assert.equal(revised.length, 1, 'the second try has a seed of its own');
    assert.ok(Number.isSafeInteger(revised[0].seed) && revised[0].seed !== 5);
  } finally {
    page.restore();
  }
});

// The screen keeps the shape of the take.
test('the format stays free during a take of the Studio, for the next request (0.6.466)', async () => {
  // (Report 4, point 9, 0.6.320: opened before Ctrl+Entrée, 4:3 changed the frame of the screen during the take; they
  // were greyed then. 0.6.466: the form is free for the next request, the screen shows the take as it was asked.)
  let done;
  const page = await studioPage(
    { create_image: [still] },
    {
      'tools/action': () => ({ requestId: 'q', plan: { parameters: {} } }),
      'tools/execute': () => new Promise(resolve => (done = resolve)),
    },
  );
  try {
    // (0.6.600) The format in its list under the screen (its chips and « ··· » before).
    const { body } = page,
      checked = () => body.find('studio-bar-format')[0].value;
    page.prompt().value = 'un phare';
    page.prompt().oninput();
    page.page['studio-view'].onkeydown({ key: 'Enter', ctrlKey: true, preventDefault() {}, target: {} });
    await settle();
    const before = checked(),
      [menu] = body.find('studio-bar-format'),
      readout = () => body.find('studio-readout')[0]?.textContent;
    assert.deepEqual([body.find('studio-stop').length, menu.disabled, formatsOffered(body).includes('4:3'), readout()], [1, false, true, before]);
    chooseFormat(body, '4:3');
    assert.deepEqual([checked(), readout()], ['4:3', before]);
    done({ id: 'j', state: 'error', error: 'rien' });
    await settle();
    // Once it is over, the screen is the form's.
    assert.equal(readout(), '4:3');
  } finally {
    page.restore();
  }
});

test('« Revenir » gives back « Changer d’angle » as it was, not a continuation of its clip (0.6.321)', async () => {
  // (Report 4, new point N3 of the sorting: what « Revenir » and the end of a take of the Chat followed give back
  // kept the clip in hand, not that its camera was being changed. « Prolonger » of that clip while another take was
  // looked at, then « Revenir »: « À prolonger », « Générer la suite ».)
  const { tools, runs } = continuing();
  const page = await studioPage({ ...tools, refilm_video: [refilmer] }, {}, { runs });
  try {
    const { body, studio } = page,
      shown = () => [body.find('studio-refilm').length, body.find('studio-go-label')[0].textContent];
    refilmOn(page);
    assert.deepEqual(shown(), [1, 'Créer']);
    studio.show(runs[0]);
    prolonger(page).onclick();
    assert.deepEqual(prolonged(body), ['À prolonger · PRISE 1 · 05.04 S']);
    body.find('studio-look-back')[0].onclick();
    assert.deepEqual(shown(), [1, 'Créer']);
  } finally {
    page.restore();
  }
});

test('the × of « À refilmer » leaves its change of camera: a continuation is one again (0.6.322)', async () => {
  // (Report 4, point 10, its part `leave`: left by its ×, the clip stayed the one filmed again for the page, and a
  // continuation of that clip followed from the Chat was shown « À refilmer ».)
  const { tools, runs } = continuing();
  const page = await studioPage({ ...tools, refilm_video: [refilmer] }, {}, { runs });
  try {
    const { body } = page;
    refilmOn(page);
    body.find('studio-prolong')[0].find('studio-slot-remove')[0].onclick();
    assert.equal(body.find('studio-refilm').length, 0);
    prolonger(page).onclick();
    assert.deepEqual([body.find('studio-refilm').length, prolonged(body)], [0, ['À prolonger · PRISE 1 · 05.04 S']]);
  } finally {
    page.restore();
  }
});


test('« Arrêter » before the server has answered cancels there the request it was making (0.6.324)', async () => {
  // (Report 4, point 11. Pressed during « Préparation… », before tools/action answered: the request stayed waiting on
  // the server for its 15 minutes, among the 32 it keeps. Pressed during tools/revise: the one the revision made.)
  let answer;
  const later = () => new Promise(resolve => (answer = resolve)),
    asking = { requestId: 'q', approvalToken: 't', plan: { parameters: {} } },
    sent = asked =>
      asked.filter(([route]) => route.startsWith('tools/')).map(([route, body]) => [route, body.requestId ?? null]),
    stopped = async (page, given) => {
      page.prompt().value = 'un phare';
      page.prompt().oninput();
      const going = page.body.find('studio-go')[0].onclick();
      await settle();
      page.body.find('studio-stop')[0].onclick();
      answer(given);
      await going;
      await settle();
      return sent(page.asked);
    };
  const acting = await studioPage({ create_image: [still] }, { 'tools/action': later, 'tools/cancel': () => ({}) });
  try {
    assert.deepEqual(await stopped(acting, asking), [['tools/action', null], ['tools/cancel', 'q']]);
  } finally {
    acting.restore();
  }
  // (A seed « Fixe » changed by the user goes as a change of the request: tools/revise.)
  const revising = await studioPage(
    { create_image: [{ ...still, id: 'f', seeded: false, seedFixed: 7 }] },
    { 'tools/action': () => asking, 'tools/revise': later, 'tools/cancel': () => ({}) },
  );
  try {
    revising.body.find('studio-more-pill')[0].onclick();
    const [seed] = revising.body.find('studio-seed');
    seed.children[1].value = '42';
    seed.children[1].oninput();
    assert.deepEqual(await stopped(revising, { ...asking, requestId: 'q2' }), [
      ['tools/action', null],
      ['tools/revise', 'q'],
      ['tools/cancel', 'q'],
      ['tools/cancel', 'q2'],
    ]);
  } finally {
    revising.restore();
  }
});

test('a file dropped on the screen is not shown in a conversation opened during its import (0.6.325)', async () => {
  // (Report 4, point 13, its true half: the copy of a file takes a moment; c2 opened meanwhile, the file dropped in c1
  // was shown on the screen of c2, with « Revenir ».)
  let conversation = 'c1',
    imported;
  const photo = new File([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])], 'photo.png', { type: 'image/png' }),
    resource = { id: 'r9', label: '#ref9', name: 'photo.png', previewUrl: '/preview/photo.png' };
  const page = await studioPage(
    { create_image: [still] },
    {},
    {
      runs: [reviewed.image('a', 1)],
      conversation: () => conversation,
      importFiles: () => new Promise(resolve => (imported = resolve)),
    },
  );
  try {
    const { body, studio, notices } = page;
    await settle();
    dropOn(page, { files: [photo], types: ['Files'] });
    await until(() => imported);
    conversation = 'c2';
    studio.conversationChanged();
    await settle();
    imported([{ ...resource, originalUrl: '/photo.png', width: 1280, height: 720 }]);
    await settle();
    assert.deepEqual(
      [screenOf(body.find('studio-frame-result')[0])?.src === '/photo.png', body.find('studio-look-back').length],
      [false, 0],
    );
    assert.equal(
      notices.at(-1),
      'Fichier gardé dans les références du projet, mais pas montré : la conversation a changé entre-temps.',
    );
  } finally {
    page.restore();
  }
});

test('the model of a request is found by its identifier, not by a name two models bear (0.6.326)', async () => {
  // (Report 4, point 14. Two workflows of the user named « Mon modèle », the request naming the second by its
  // identifier, as the server routes it: the Studio showed the first, without the seed the second takes.)
  const first = { ...still, id: 'w1', name: 'Mon modèle', seeded: false },
    request = {
      requestId: 'q',
      approvalToken: 't',
      tool: 'create_image',
      workflowName: 'Mon modèle',
      args: { workflow_id: 'w2', prompt: 'un phare' },
      resolution: { width: 1024, height: 1024 },
      call: { id: 'call', type: 'function', function: { name: 'create_image', arguments: '{}' } },
      plan: {
        prompt: 'un phare',
        parameters: { prompt: 'un phare', width: 1024, height: 1024, seed: 3 },
        editable: { prompt: true, parameters: [{ key: 'seed', type: 'integer', value: 3 }] },
        references: [],
      },
    };
  const page = await studioPage(
      { create_image: [first, { ...first, id: 'w2', seeded: true }] },
      {},
      { targets: true },
    );
  try {
    const { body, studio } = page,
      seed = () => {
        if (!body.find('studio-seed').length) body.find('studio-more-pill')[0]?.onclick();
        return body.find('studio-seed')[0]?.children[1]?.value ?? null;
      },
      shown = () => [body.find('studio-model-pick')[0].value, seed()];
    // Proposed by Moodix AI.
    const answer = studio.propose(request, new AbortController().signal);
    await until(setAndWaiting(page));
    assert.deepEqual(shown(), ['w2', '3']);
    studio.decline();
    await answer;
  } finally {
    page.restore();
  }
});

test('the words of Moodix AI keep a size written with a star, « 1024*1024 » (0.6.328)', async () => {
  // (Report 4, detail d6: « Je fais une image en 1024*1024 et 512*512. » was said « en 10241024 et 512512 », its
  // stars taken for those of italics.)
  const { plainWords } = await import('../public/studio-explain.mjs');
  assert.equal(plainWords('Je fais une image en 1024*1024 et 512*512.'), 'Je fais une image en 1024*1024 et 512*512.');
  assert.equal(plainWords('un *renard* roux de 3*4 m'), 'un renard roux de 3*4 m');
});

test('(0.6.450) a size the card of this computer cannot make is greyed on the page Agrandir, with why: its factor struck, the note under the size, « Agrandir » greyed when no size is left', async () => {
  // What the engine says of an RTX 4070 SUPER of 12 Go (runner/pipelines/seedvr2.py, reach): on it 5120 × 5120 was
  // made and 6144 × 6144 was not (26/11).
  const card = 35320320,
    spec = { key: 'scale', choices: [2, 4], standard: 2, maxSide: 8192, maxPixels: card },
    why = (factor, side) => `× ${factor} donnerait ${side} × ${side} : c’est trop pour la mémoire de la carte graphique de cet ordinateur.`;
  /** The page Agrandir of a square image of `side` under SeedVR2 as `finish` says it, read by `look`. */
  const opened = async (side, finish, look) => {
    const page = await studioPage(
      {
        create_image: [still],
        create_video: [wanStudio()],
        upscale: [{ id: 'sv', name: 'Upscale SeedVR2', media: 'image', verb: 'upscale', roles: { source: { count: 1, media: ['image'], required: true } }, settings: [], finish }],
      },
      {
        'tools/actions': () => ({ upscale: ['image'] }),
        'tools/action': () => ({ requestId: 'q', plan: { parameters: {} } }),
        'tools/execute': () => {
          const record = { id: 'u', conversationId: 'c1', prompt: 'un phare', parameters: { pipeline: 'seedvr2', references: [{ role: 'source_image', output_id: 'a' }] }, outputs: [{ originalUrl: '/u.png', take: 2, width: side * 2, height: side * 2 }] };
          page.runs.unshift(record);
          return { id: 'j', state: 'done', record };
        },
      },
      { runs: [{ id: 'a', conversationId: 'c1', prompt: 'un phare', outputs: [{ originalUrl: '/a.png', take: 1, width: side, height: side }] }] },
    );
    const { body, asked, notices, said, restore } = page;
    try {
      await settle();
      body.find('studio-bar-acts')[0].find('output-action-upscale')[0].onclick();
      await look({
        body,
        notices,
        said,
        chips: () => body.find('studio-finish-chip').map(chip => [chip.attributes['aria-label'], chip.attributes['aria-checked'], chip.className.includes('is-off'), chip.attributes['aria-disabled'] ?? null, chip.title ?? null]),
        size: () => body.find('studio-finish-result')[0]?.textContent,
        note: () => body.find('studio-finish-note').map(note => [note.textContent, note.attributes.role]),
        go: () => body.find('studio-go')[0],
        sent: () => asked.filter(([route]) => route === 'tools/action').map(([, action]) => action.arguments),
      });
    } finally {
      restore();
    }
  };
  // 1024 × 1024: 2048 and 4096 of side, both made on this card. Nothing is greyed, nothing is said.
  await opened(1024, spec, async ({ chips, size, note, go }) => {
    assert.deepEqual(chips(), [
      ['× 2', 'true', false, null, null],
      ['× 4', 'false', false, null, null],
    ]);
    assert.deepEqual([size(), note(), go().disabled], ['2048 × 2048', [], false]);
  });
  // 1280 × 1280, × 4: 5120 × 5120, the largest made on this card. Not greyed.
  await opened(1280, spec, async ({ chips, note }) => assert.deepEqual([chips().map(chip => chip[2]), note()], [[false, false], []]));
  // 1536 × 1536, × 4: 6144 × 6144, which this card did not make. Greyed, with why.
  await opened(1536, spec, async ({ chips, note }) => assert.deepEqual([chips().map(chip => chip[2]), note()], [[false, true], [[why(4, 6144), 'note']]]));
  // 2048 × 2048: × 4 would be 8192 × 8192. Greyed and said, × 2 stays; pressed, it says why and changes nothing.
  await opened(2048, spec, async ({ body, notices, chips, size, note, go, sent }) => {
    const drawn = [
      ['× 2', 'true', false, null, null],
      ['× 4, indisponible. ' + why(4, 8192), 'false', true, 'true', why(4, 8192)],
    ];
    assert.deepEqual(chips(), drawn);
    assert.deepEqual([size(), note(), go().disabled], ['4096 × 4096', [[why(4, 8192), 'note']], false]);
    body.find('studio-finish-chip')[1].onclick();
    assert.deepEqual([notices.at(-1), chips(), size()], [why(4, 8192), drawn, '4096 × 4096']);
    await go().onclick();
    await settle();
    assert.deepEqual(sent(), [{ source: { output: 'a' }, workflow: 'sv', intention: 'Agrandir l’image.', scale: 2 }]);
  });
  // The factor the model starts from is the one refused: the page starts from the one this card makes.
  await opened(2048, { ...spec, standard: 4 }, async ({ chips, size, go, sent }) => {
    assert.deepEqual([chips().map(chip => chip[1]), size()], [['true', 'false'], '4096 × 4096']);
    await go().onclick();
    await settle();
    assert.equal(sent().at(-1).scale, 2);
  });
  // 4096 × 4096: × 2 and × 4 (held to 8192) are both beyond it. None chosen, the smallest said, « Agrandir » greyed
  // with why; pressed, its reason in its bubble and nothing asked.
  await opened(4096, spec, async ({ said, chips, size, note, go, sent }) => {
    assert.deepEqual(chips().map(chip => chip.slice(1, 4)), [
      ['false', true, 'true'],
      ['false', true, 'true'],
    ]);
    // (No size is said as the one to come: the note names the one that cannot be.)
    assert.deepEqual([size(), note()], [undefined, [[why(2, 8192), 'note']]]);
    assert.deepEqual([go().disabled, go().title], [true, why(2, 8192)]);
    await go().onclick();
    await settle();
    assert.deepEqual([sent(), said.at(-1)], [[], why(2, 8192)]);
  });
  // A factor the model fixes (no choice on the page): said and greyed the same.
  await opened(2048, { ...spec, choices: [4], standard: 4 }, async ({ body, chips, note, go }) => {
    assert.deepEqual([chips(), body.find('studio-finish-factor')[0]?.textContent], [[], '× 4']);
    assert.deepEqual([note(), go().disabled, go().title], [[[why(4, 8192), 'note']], true, why(4, 8192)]);
  });
  // The largest side the user holds the model to (4096) brings × 4 back within reach: not greyed.
  await opened(2048, { ...spec, maxSide: 4096 }, async ({ chips, note }) => assert.deepEqual([chips().map(chip => chip[2]), note()], [[false, false], []]));
  // Exactly what the card makes is made; a pixel more is not.
  await opened(1024, { ...spec, maxPixels: 4096 * 4096 }, async ({ chips }) => assert.deepEqual(chips().map(chip => chip[2]), [false, false]));
  await opened(1024, { ...spec, maxPixels: 4096 * 4096 - 1 }, async ({ chips }) => assert.deepEqual(chips().map(chip => chip[2]), [false, true]));
  // A model that has its factor without a setting, were its engine to say what the card makes of it.
  await opened(2048, { factor: 4, maxPixels: card }, async ({ body, said, note, go, sent }) => {
    assert.deepEqual([body.find('studio-finish-factor')[0]?.textContent, note(), body.find('studio-finish-result').length], ['× 4', [[why(4, 8192), 'note']], 0]);
    assert.deepEqual([go().disabled, go().title], [true, why(4, 8192)]);
    await go().onclick();
    await settle();
    assert.deepEqual([sent(), said.at(-1)], [[], why(4, 8192)]);
  });
  await opened(1024, { factor: 4, maxPixels: card }, async ({ note, go }) => assert.deepEqual([note(), go().disabled], [[], false]));
  // The memory of the card not known: nothing is greyed, as before.
  const { maxPixels, ...unknown } = spec;
  assert.equal(maxPixels, card);
  await opened(4096, unknown, async ({ chips, note, go }) => {
    assert.deepEqual(chips(), [
      ['× 2', 'true', false, null, null],
      ['× 4', 'false', false, null, null],
    ]);
    assert.deepEqual([note(), go().disabled], [[], false]);
  });
});

// ------------------------------------------------------------------ « Créer ensuite » : la file du serveur
/**
 * Un Studio de Krea 2, Clip et Bruitages (lookModels) dont les créations passent par une file, comme celle du serveur
 * (studio/lancer.mjs) : proposées, elles y attendent leur tour et se font l'une après l'autre. `takes` : celles qui se sont
 * faites ou se font ({ verb, args, conversationId }) ; `waiting()` : celles qui attendent, par leur prompt ; `finish()` finit
 * celle qui se fait (`{ error }` : ratée). Arrêtée, elle finit comme au serveur. `routes(route)` : ce que le serveur répond.
 */
async function queueStudio(options = {}, routes = () => undefined) {
  const takes = [],
    line = [],
    // Les ratées, qui gardent leur ligne.
    ratees = [],
    runs = options.runs ?? [],
    media = { create_video: 'video', create_audio: 'audio' };
  let made = 0,
    asked = 0;
  const action = body =>
    body.estimate
      ? { workflowName: 'LTX 2.5', seconds: 5.042 }
      : { requestId: 'q' + ++asked, approvalToken: 'a' + asked, plan: { parameters: {} }, asked: { name: body.name, arguments: body.arguments } };
  const answer = route => routes(route) ?? (route === 'tools/action' ? action : undefined);
  const table = new Proxy({}, { get: (_, route) => (typeof route !== 'string' ? undefined : answer(route)) });
  const next = () => {
    if (file.pause || takes.some(take => !take.over)) return;
    const take = line.shift();
    if (!take) return;
    takes.push(take);
    take.start();
  };
  const over = (take, outcome) => {
    if (take.over) return;
    take.over = true;
    if (line.includes(take)) line.splice(line.indexOf(take), 1);
    if (outcome.failed) ratees.push({ id: take.id, etat: 'echec', erreur: outcome.error });
    take.resolve(outcome);
    queueMicrotask(next);
  };
  const file = {
    max: 20,
    enCours: () => takes.find(take => !take.over) ?? null,
    attendent: () => line,
    elements: () => [...takes.filter(take => !take.over), ...line, ...ratees],
    retirer: async id => void ratees.splice(ratees.findIndex(une => une.id === id), 1),
    pleine: () => line.length >= 20,
  };
  const page = await studioPage(options.tools ?? lookModels(), table, {
    ...options,
    runs,
    extra: { file, ...(options.extra ?? {}) },
    run: (proposed, hooks) =>
      new Promise(resolve => {
        const take = {
          id: hooks.element?.id ?? 'f' + (takes.length + line.length + 1),
          verb: proposed?.asked.name,
          args: proposed?.asked.arguments,
          element: hooks.element ?? null,
          conversationId: hooks.conversationId,
          resolve,
          over: false,
          start: () => hooks.onStart?.(),
          says: (...said) => hooks.onProgress(...said),
        };
        line.push(take);
        hooks.onQueued?.(take.id);
        hooks.signal.addEventListener('abort', () => over(take, { record: null, cancelled: true }));
        next();
      }),
  });
  const { body } = page;
  return {
    ...page,
    file,
    takes,
    waiting: () => line.map(take => take.args.prompt),
    finish(outcome = null) {
      const take = takes.find(item => !item.over);
      if (outcome?.error) return over(take, { record: null, failed: true, error: outcome.error });
      made += 1;
      const record = {
        id: 'r' + made,
        conversationId: take.conversationId,
        mediaType: media[take.verb] ?? 'image',
        prompt: take.args?.prompt ?? '',
        parameters: {},
        outputs: [{ take: made, originalUrl: `/r${made}` }],
      };
      runs.unshift(record);
      over(take, outcome?.made ? { record: null, made: true } : { record });
    },
    type: text => {
      page.prompt().value = text;
      page.prompt().oninput();
    },
    go: () => body.find('studio-go')[0],
    press: () => body.find('studio-go')[0].onclick({ detail: 1 }),
    /** Ctrl+Entrée in the Studio. */
    keys: () => page.page['studio-view'].onkeydown({ key: 'Enter', ctrlKey: true, preventDefault() {}, target: {} }),
    label: () => body.find('studio-go-label')[0]?.textContent,
    /** Où en est celle qui se fait, sur la ligne au-dessus. */
    how: () => body.find('studio-avance-mot')[0]?.textContent,
    /** The line under the screen. */
    line: () => body.find('studio-error')[0]?.textContent ?? '',
    /** (0.6.600) The format chosen in its list under the screen. */
    format: text => chooseFormat(body, text),
    asks: () => takes.map(take => take.args.prompt),
  };
}
const NEXT_WORDS = 'Créer ensuite : cette demande attendra la fin de celle en cours (Ctrl+Entrée)',
  WAND_PAUSED = 'Moodix AI est en pause pendant la génération.',
  STILL_HERE = 'Génération en cours dans cette conversation : attendez sa fin.';

test('« Créer ensuite » : pendant une création le panneau reste libre, ce qui est écrit part à la suite, une fois', async () => {
  const page = await queueStudio();
  const { body, said, takes, restore } = page;
  try {
    page.type('un phare');
    page.press();
    await until(() => takes.length === 1);
    assert.deepEqual(
      [page.page['studio-kinds'].children.map(tab => tab.disabled), page.label(), page.go().disabled, page.go().title, body.find('studio-stop').length],
      [[false, false, false, false], 'Créer ensuite', false, NEXT_WORDS, 1],
    );
    assert.deepEqual([body.find('studio-enrich-go')[0].disabled, body.find('studio-enrich-go')[0].title], [true, WAND_PAUSED]);
    // Demandée telle qu'elle est écrite maintenant : la suite n'y change rien.
    page.type('un bateau');
    page.press();
    page.type('une île au loin');
    await until(() => page.waiting().length === 1);
    assert.deepEqual(page.waiting(), ['un bateau']);
    // Ctrl + Entrée de même ; le second clic d'un double clic ne demande rien de plus.
    page.keys();
    page.go().onclick({ detail: 2 });
    await until(() => page.waiting().length === 2);
    await settle();
    assert.deepEqual(page.waiting(), ['un bateau', 'une île au loin']);
    // Rien d'écrit : grisé, et pourquoi.
    page.type('');
    page.studio.render();
    page.press();
    await settle();
    assert.deepEqual([page.go().disabled, said.at(-1), page.waiting().length], [true, 'Décrivez d’abord votre image.', 2]);
    // Finie : la suivante se fait, dans l'ordre ; le panneau garde ce qui s'y écrit.
    page.type('un brouillon');
    page.finish();
    await until(() => takes.length === 2);
    await settle();
    assert.deepEqual([page.asks(), page.waiting(), page.prompt().value, page.label()], [['un phare', 'un bateau'], ['une île au loin'], 'un brouillon', 'Créer ensuite']);
  } finally {
    restore();
  }
});

test('la file pleine : « Créer ensuite » est grisé et le dit', async () => {
  const page = await queueStudio();
  try {
    page.type('un phare');
    page.press();
    for (let at = 0; at < 20; at++) page.press();
    await until(() => page.waiting().length === 20);
    page.studio.render();
    const full = 'La file est pleine : 20 créations attendent.';
    assert.deepEqual([page.go().disabled, page.go().title], [true, full]);
    page.press();
    await settle();
    assert.deepEqual([page.said.at(-1), page.waiting().length], [full, 20]);
  } finally {
    page.restore();
  }
});

test('trois créations de sorte différente : la scène montre celle qui se fait, le panneau ne bouge pas', async () => {
  const page = await queueStudio();
  const { body, takes, restore } = page;
  const readout = () => body.find('studio-readout')[0]?.textContent;
  try {
    page.mode('video');
    page.type('la mer');
    page.format('9:16');
    const film = readout();
    page.mode('audio');
    page.type('des vagues');
    const sound = readout();
    page.mode('image');
    page.type('un phare');
    page.press();
    await until(() => takes.length === 1);
    page.mode('video');
    page.press();
    page.mode('audio');
    page.press();
    await until(() => page.waiting().length === 2);
    page.mode('video');
    page.format('16:9');
    page.mode('image');
    page.type('un brouillon');
    page.finish();
    await until(() => takes.length === 2);
    await settle();
    // La vidéo, en 9:16 comme elle a été demandée.
    assert.deepEqual([takes[1].verb, takes[1].args.width < takes[1].args.height, readout(), body.dataset.mode, page.prompt().value], ['create_video', true, film, 'image', 'un brouillon']);
    page.finish();
    await until(() => takes.length === 3);
    await settle();
    assert.deepEqual([takes[2].verb, readout(), page.prompt().value], ['create_audio', sound, 'un brouillon']);
    page.finish();
    await until(() => page.label() === 'Créer');
    assert.deepEqual([body.dataset.mode, page.prompt().value], ['image', 'un brouillon']);
  } finally {
    restore();
  }
});

test('« − 3 + » : trois créations dans la file, empilées ensemble, le panneau libre tout de suite', async () => {
  const page = await queueStudio();
  try {
    const more = page.body.find('studio-tries')[0].children[2];
    more.onclick();
    page.body.find('studio-tries')[0].children[2].onclick();
    page.type('un phare');
    page.press();
    await until(() => page.takes.length === 1 && page.waiting().length === 2);
    const sent = page.asked.filter(([route]) => route === 'tools/action').map(([, body]) => body);
    assert.equal(new Set(sent.map(body => body.versions)).size, 1, 'empilées ensemble dans les Archives');
    assert.ok(sent[0].versions);
    assert.deepEqual([page.label(), page.how()], ['Créer ensuite', '1/3 · Préparation…']);
    page.takes[0].says('Génération', 0.46);
    page.studio.render();
    assert.equal(page.how(), '1/3 · 46 %');
  } finally {
    page.restore();
  }
});

test('une création ratée le dit sous la scène, celle d’après se fait ; arrêtée, la suivante part', async () => {
  const page = await queueStudio();
  const { takes, body } = page;
  try {
    page.type('A');
    page.press();
    await until(() => takes.length === 1);
    page.finish({ error: 'Mémoire vidéo insuffisante.' });
    await until(() => page.label() === 'Créer');
    assert.match(page.line(), /Mémoire vidéo insuffisante\./);
    // Avec d'autres à la suite, sa ligne reste dans la file (studio/file.mjs) : rien sous la scène.
    for (const words of ['B', 'C', 'D']) {
      page.type(words);
      page.press();
    }
    await until(() => page.waiting().length === 2);
    page.finish({ error: 'Mémoire vidéo insuffisante.' });
    await until(() => takes.length === 3);
    await settle();
    assert.equal(page.line(), '');
    body.find('studio-stop')[0].onclick();
    await until(() => takes.length === 4);
    assert.deepEqual(page.asks(), ['A', 'B', 'C', 'D']);
    page.finish();
    await until(() => page.label() === 'Créer');
  } finally {
    page.restore();
  }
});

test('« Modifier » une création ratée de la file : ses réglages reviennent, avec ce qui l’a fait rater ; « Revenir » rend les autres', async () => {
  const page = await queueStudio();
  const { body, restore } = page,
    { reprise } = page.studio;
  try {
    page.type('une image trop grande');
    page.press();
    await until(() => page.takes.length === 1);
    page.type('mon brouillon');
    page.finish({ error: 'Mémoire vidéo insuffisante.' });
    await until(() => page.label() === 'Créer');
    const [ratee] = page.file.elements();
    assert.equal(ratee.etat, 'echec');
    assert.equal(reprise.empeche(ratee), '');
    reprise.faire(ratee);
    await settle();
    assert.deepEqual([page.prompt().value, page.line(), page.file.elements()], ['une image trop grande', 'Mémoire vidéo insuffisante.', []]);
    body.find('studio-look-back')[0].onclick();
    await settle();
    assert.equal(page.prompt().value, 'mon brouillon');
    // Sa ligne partie, plus rien n'en est gardé. Du Chat, d'un plan, d'une page rechargée : la raison, jamais un geste muet.
    page.studio.fileChanged();
    assert.match(reprise.empeche(ratee), /^Ses réglages ne sont pas dans cette page/);
    assert.match(reprise.empeche({ id: 'x', origine: 'chat' }), /^Demandée dans le Chat/);
    assert.match(reprise.empeche({ id: 'x', bobine: { id: 'b' } }), /^Un plan se change sur sa bobine/);
  } finally {
    restore();
  }
});

test('une autre conversation ouverte pendant la file : le Studio est à elle, les créations vont dans la leur', async () => {
  let shown = 'c1';
  const page = await queueStudio({ conversation: () => shown });
  const { body, takes, restore } = page;
  try {
    page.type('A');
    page.press();
    await until(() => takes.length === 1);
    page.type('B');
    page.press();
    await until(() => page.waiting().length === 1);
    shown = 'c2';
    page.studio.conversationChanged();
    await settle();
    assert.deepEqual([body.find('studio-away').length, page.studio.heldFor(), page.prompt().value], [0, null, '']);
    page.finish();
    await until(() => takes.length === 2);
    assert.deepEqual(takes.map(take => take.conversationId), ['c1', 'c1']);
    page.type('C');
    page.press();
    await until(() => page.waiting().length === 1);
    page.finish();
    await until(() => takes.length === 3);
    assert.equal(takes[2].conversationId, 'c2');
  } finally {
    restore();
  }
});

test('« Refaire » du menu d’une prise : la même demande, à la suite des autres, dans sa conversation', async () => {
  const fox = { id: 'fox', conversationId: 'c7', mediaType: 'image', provider: 'native', prompt: 'un renard', parameters: { replay_args: { workflow_id: 'k' } }, outputs: [{ take: 1, originalUrl: '/fox.png' }] };
  const page = await queueStudio({ runs: [fox] }, route => (route === 'tools/remake' ? body => ({ requestId: 'r1', approvalToken: 'a', plan: { parameters: {} }, asked: { name: 'create_image', arguments: { prompt: body.id } } }) : undefined));
  try {
    page.type('mon brouillon');
    takeMenuOf(page, 'fox').entry('Refaire').onclick();
    await until(() => page.takes.length === 1);
    assert.deepEqual(page.asked.find(([route]) => route === 'tools/remake')[1], { conversationId: 'c7', project: page.asked.find(([route]) => route === 'tools/remake')[1].project, id: 'fox' });
    assert.deepEqual([page.takes[0].conversationId, page.prompt().value, page.label()], ['c7', 'mon brouillon', 'Créer ensuite']);
  } finally {
    page.restore();
  }
});

test('une création que la page n’a pas demandée (Relancer, une page rechargée) est suivie sur la scène', async () => {
  let element = null;
  const page = await queueStudio({ extra: { unknown: () => element, project: () => 'inbox' } });
  try {
    page.type('mon brouillon');
    element = { id: 'e1', etat: 'encours', media: 'video', projet: 'inbox', conversationId: 'c1', prompt: 'la mer' };
    page.studio.fileChanged();
    element = null;
    await until(() => page.takes.length === 1);
    assert.deepEqual([page.takes[0].element.id, page.label(), page.prompt().value], ['e1', 'Créer ensuite', 'mon brouillon']);
    page.takes[0].says('Génération', 0.5);
    page.studio.render();
    assert.equal(page.how(), '50 %');
    page.takes[0].verb = 'create_video';
    page.finish({ made: true });
    await until(() => page.label() === 'Créer');
    assert.equal(page.prompt().value, 'mon brouillon');
  } finally {
    page.restore();
  }
});

test('(0.6.466, B2) a project with no take of the kind shown: the one being made is drawn', async () => {
  // (0.6.600) The take being made is first in the Prises of the page, its number already.
  const coming = page =>
      prises(page)
        .filter(tile => tile.className.includes('is-coming'))
        .map(tile => tile.attributes['aria-label']),
    none = page => page.studio.bobine().desk().find('montage-none').map(line => line.textContent);
  const page = await queueStudio({ runs: [] });
  try {
    const { takes } = page;
    assert.deepEqual([none(page), coming(page)], [['Aucune prise dans ce projet.'], []]);
    page.type('un phare');
    page.press();
    await until(() => takes.length === 1);
    assert.deepEqual([none(page), coming(page)], [[], ['Prise 1, en cours de création']]);
  } finally {
    page.restore();
  }
  // Only a video in the project, the Prises showing the images (« Images » of their « Tout ⌄ »): the same.
  const clip = {
    id: 'v1',
    conversationId: 'c1',
    mediaType: 'video',
    prompt: 'la mer',
    outputs: [{ take: 1, originalUrl: '/v1.mp4' }],
  };
  const other = await queueStudio({ runs: [clip] });
  try {
    const { takes } = other;
    await settle();
    other.mode('image');
    const desk = other.studio.bobine().desk();
    desk.find('menu-choix')[0].onclick();
    desk.find('menu-lignes').at(-1).children.find(line => line.children[0]?.textContent === 'Images').onclick();
    assert.deepEqual([none(other), coming(other)], [['Aucune prise de ce type.'], []]);
    other.type('un phare');
    other.press();
    await until(() => takes.length === 1);
    assert.deepEqual([none(other), coming(other)], [[], ['Prise 2, en cours de création']]);
  } finally {
    other.restore();
  }
});

test('(0.6.600) a take of the bobine set in the panel waits for the take of the Studio', async () => {
  const photo = { id: 'p1', conversationId: 'c0', mediaType: 'image', prompt: 'Un pêcheur', parameters: {}, outputs: [{ take: 3, originalUrl: '/media/p1', thumbUrl: '/thumb/p1' }] },
    stored = {
      schemaVersion: 1, id: 'm1', name: 'Film', format: '16:9', width: 1344, height: 768, fps: 24, sounds: [],
      plans: [{ id: 'a', kind: 'video', todo: { prompt: 'Il lève les yeux.' }, from: 0, to: 5, frame: 'fit', volume: 1, photos: { start: { conversationId: 'c0', runId: 'p1', output: 0 } } }],
      createdAt: '2026-11-20T03:00:00.000Z',
      updatedAt: '2026-11-20T03:00:00.000Z',
    },
    montages = route =>
      route === 'montages/save'
        ? body => ({ ...body.montage, createdAt: 'a', updatedAt: 'b' })
        : /^montages\/m1$/.test(route)
          ? () => stored
          : /^montages$/.test(route)
            ? () => ({ montages: [{ id: 'm1', name: 'Film' }] })
            : undefined,
    video = ltxBobine();
  const page = await queueStudio({ runs: [photo], video }, montages);
  try {
    const { takes } = page,
      desk = page.studio.bobine().desk();
    await until(() => desk.find('montage-piece').length === 1);
    // A take of the Studio; then the take of the bobine set in the panel.
    page.type('un phare');
    page.press();
    await until(() => takes.length === 1);
    desk.find('montage-piece')[0].onclick({ detail: 1 });
    page.studio.busyChanged();
    assert.equal(page.go().disabled, true);
    assert.equal(page.go().title, STILL_HERE);
    page.press();
    await settle();
    assert.deepEqual(page.waiting(), []);
  } finally {
    page.restore();
  }
});

// (0.6.527) Objets 3D, lot 2: an object in 3D in the Sortie, as on capture 1b of objets-3d-30-11.
const objectTake = {
  id: 'o',
  mediaType: 'object',
  workflowName: 'TRELLIS',
  prompt: 'un champignon',
  parameters: { seed: 1, detail: 'normal' },
  outputs: [{ take: 4, originalUrl: '/objet.glb', pictureUrl: '/objet.png', thumbUrl: '/objet.png' }],
};
const objectTool = { id: 'w', name: 'Image', roles: {}, limits: sizes, direct: true, settings: [] };
objectTool.size = { width: 1024, height: 1024 };
// (0.6.600) In the Prises of the page (the Sortie before): the icon of its kind in place of « 3D ».
test('(0.6.527) an object in the Prises: its picture, never its GLB; the icon of its kind', async () => {
  const picture = { id: 'p', prompt: 'un champignon', outputs: [{ take: 1, originalUrl: '/p.png', width: 1024 }] },
    opened = [],
    image = objectTool;
  const page = await studioPage(
    { create_image: [image] },
    {},
    { runs: [objectTake, picture], viewOutput: record => opened.push(record.id) },
  );
  const { restore } = page;
  try {
    const tile = priseOf(page, 'o');
    assert.deepEqual([tile.dataset.kind, pictureOf(tile).attributes['aria-label']], ['object', 'Prise 4, objet 3D']);
    const [shown] = pictureOf(tile).children;
    assert.deepEqual([shown.tag, shown.src], ['img', '/objet.png']);
    // (0.6.841) Its number alone, (0.6.923) the full pictogram of an object in 3D before it, as in the Archives.
    assert.deepEqual(numberOf(tile), '4');
    assert.deepEqual(tile.find('library-kind')[0].children.map(item => item.children[0].attributes.href), ['#k-objet', '#k-objet']);
    // Neither « Animer » nor « Prolonger » in its menu. « Ouvrir » opens its window.
    const menu = takeMenuOf(page, 'o');
    assert.deepEqual(menu.words(), ['Ouvrir', 'Copier le prompt', 'Télécharger', 'Supprimer']);
    menu.entry('Ouvrir').onclick();
    assert.deepEqual(opened, ['o']);
  } finally {
    restore();
  }
});

test('(0.6.528) an object is never on the screen of the Studio nor in a case of an image', async () => {
  const image = {
      id: 'w',
      name: 'Image',
      roles: { source: { count: 1, media: ['image'], many: false } },
      limits: sizes,
      size: { width: 1024, height: 1024 },
      settings: [],
    },
    picture = { id: 'p', conversationId: 'c1', prompt: 'un joueur', outputs: [{ take: 1, originalUrl: '/p.png' }] },
    runs = [picture, { ...objectTake, conversationId: 'c1' }],
    page = await studioPage({ create_image: [image] }, {}, { runs }),
    { body, notices, restore } = page;
  try {
    const slot = () => body.find('studio-slot')[0];
    // Carried into a case of an image, or on the screen without a model of its page (22/12: the screen takes it
    // otherwise): refused with why; the case empty, the screen as it was.
    const carried = { preventDefault() {}, stopPropagation() {}, dataTransfer: { files: [], setData() {}, types: [] } },
      tile = priseOf(page, 'o');
    assert.equal(tile.draggable, true);
    notices.length = 0;
    tile.ondragstart(carried);
    slot().ondrop(carried);
    tile.ondragstart(carried);
    body.find('studio-stage')[0].ondrop(carried);
    assert.deepEqual(
      [notices.length, /is-filled/.test(slot().className), body.find('studio-frame-object').length],
      [2, false, 0],
    );
    // « Afficher dans le Studio » from elsewhere: refused, nothing of the Studio changed.
    // (0.6.555) Its page Objet 3D shows it now; without a model of that page here, refused with why.
    const none = 'Aucun modèle d’objet 3D n’est prêt : ce média ne peut pas être montré dans le Studio.';
    notices.length = 0;
    page.studio.show(objectTake);
    assert.deepEqual(notices, [none]);
    page.studio.render();
    assert.equal(body.find('studio-look-back').length, 0, 'no « Revenir »: nothing was looked at');
  } finally {
    restore();
  }
});

// (0.6.555) Objets 3D, lot 4: the page Objet 3D of the Studio (captures 1a to 1f of objets-3d-30-11).
const trellisTool = {
  id: 't',
  name: 'TRELLIS',
  media: 'object',
  verb: 'create_object',
  family: 'trellis',
  seeded: true,
  roles: { source: { count: 1, media: ['image'], many: false, required: true } },
  inputs: { source_image: 'source' },
  loras: [],
  settings: [{ key: 'detail', type: 'string', choices: ['light', 'normal', 'fine'], default: 'normal', fixed: true }],
};
const BACKGROUND = 'Le fond de cette image n’est pas uni : prenez une image sur fond uni, ou détourée.';
test('(0.6.555) Objet 3D: no prompt, one image, « Finesse », the object shown; a busy image greyed', async () => {
  const picture = {
      id: 'p',
      conversationId: 'c1',
      prompt: 'un champignon',
      outputs: [{ take: 1, originalUrl: '/p.png' }],
    },
    other = { id: 'q', conversationId: 'c1', prompt: 'un établi', outputs: [{ take: 2, originalUrl: '/q.png' }] },
    made = { ...objectTake, id: 'o', conversationId: 'c1', workflowId: 't', prompt: 'Objet 3D · Prise 2' };
  let refuse = true;
  const page = await studioPage(
    { create_image: [objectTool], create_object: [trellisTool] },
    {
      'tools/action': () => ({ requestId: 'r', approvalToken: 'k', plan: { parameters: { detail: 'normal' } } }),
      'tools/revise': () => ({ requestId: 'r2', approvalToken: 'k2', plan: { parameters: { detail: 'fine' } } }),
      'tools/execute': () => {
        if (refuse) return { id: 'j', state: 'error', error: BACKGROUND };
        page.runs.unshift(made);
        return { id: 'j', state: 'done', record: made };
      },
    },
    { runs: [other, picture] },
  );
  const { body, asked, restore } = page;
  const go = () => body.find('studio-go')[0],
    carried = { preventDefault() {}, stopPropagation() {}, dataTransfer: { files: [], setData() {}, types: [] } },
    // (0.6.600) An image carried from the Prises (the Sortie before).
    put = id => {
      priseOf(page, id).ondragstart(carried);
      body.find('studio-slot')[0].ondrop(carried);
    };
  try {
    page.mode('object');
    assert.equal(body.dataset.mode, 'object');
    // La zone de création contient directement l’image et les commandes, sans champ de texte.
    const field = body.find('studio-prompt-field')[0];
    assert.match(field.className, /is-object/);
    assert.doesNotMatch(field.className, /has-enrich/);
    assert.equal(field.find('studio-slot').length, 1);
    assert.equal(field.find('studio-go')[0], go());
    assert.equal(field.children.some(child => child.id === 'studio-prompt'), false);
    // One case, « Image »; the cube on the empty screen; « Générer » greyed until an image is given (1a).
    assert.deepEqual(body.find('studio-piece-word').map(word => word.textContent), ['Image']);
    assert.ok(body.find('studio-blank')[0].children.some(child => child.glyph === 'cube'));
    assert.match(body.find('studio-frame')[0].className, /is-object/);
    assert.deepEqual([go().disabled, go().title], [true, 'Donnez d’abord une image.']);
    // « Finesse »: three words, « Normale » to begin with, no figure; nothing of it under « ··· » (0.6.600: among the
    // rare lines of the window of the Réglages, where it is with the length).
    const line = () => body.find('studio-detail-line')[0],
      chips = () => line().find('studio-cran');
    assert.equal(line().find('studio-bar-label')[0].textContent, 'Finesse');
    assert.deepEqual(
      chips().map(chip => [chip.children[0].textContent, chip.attributes['aria-checked']]),
      [
        ['Légère', 'false'],
        ['Normale', 'true'],
        ['Fine', 'false'],
      ],
    );
    assert.ok(chips().every(chip => !/\d/.test(chip.title)));
    assert.deepEqual(body.find('studio-set-rare').flatMap(block => block.find('studio-detail-line')), []);
    chips()[2].onclick();
    assert.equal(chips()[2].attributes['aria-checked'], 'true');
    // An image of the Prises in its case: « Créer » lit. Pressed: its image and its fineness, no prompt.
    put('p');
    assert.equal(go().disabled, false);
    await go().onclick();
    await settle();
    const [, action] = asked.find(([route]) => route === 'tools/action');
    assert.deepEqual([action.name, action.arguments], ['create_object', { source: { output: 'p' } }]);
    assert.deepEqual(asked.find(([route]) => route === 'tools/revise')[1].edits, { detail: 'fine' });
    // Refused for its background (1e): « Générer » greyed with why while that image is in its case.
    assert.deepEqual([go().disabled, go().title], [true, BACKGROUND]);
    put('q');
    assert.equal(go().disabled, false);
    put('p');
    assert.equal(go().disabled, true);
    put('q');
    // Made: the object on the whole screen, its picture until its GLB is read, « PRISE 4 » at its top left (1b).
    refuse = false;
    await go().onclick();
    await settle();
    const [shown] = body.find('studio-frame-object');
    assert.ok(shown, 'the object on the screen');
    assert.equal(shown.children[0].src, '/objet.png');
    assert.match(body.find('studio-frame')[0].className, /has-result/);
    assert.equal(body.find('studio-frame-label')[0].textContent, 'PRISE 4');
    // (0.6.600) Under it, « Recentrer la vue » and « Tourner tout seul », waiting for its viewer; no action of a take.
    const [turns] = body.find('studio-object-tools');
    assert.deepEqual(
      turns.children.map(button => [button.attributes['aria-label'], button.disabled]),
      [
        ['Recentrer la vue', true],
        ['Tourner tout seul', true],
      ],
    );
    const acts = body.find('studio-bar-acts')[0].find('output-action');
    assert.ok(acts.every(button => !/output-action-/.test(button.className)));
  } finally {
    restore();
  }
});

test('(0.6.555) « Objet 3D » in the column of an image: the page Objet 3D with that image in its case', async () => {
  const picture = {
    id: 'p',
    conversationId: 'c1',
    prompt: 'un champignon',
    outputs: [{ take: 1, originalUrl: '/p.png' }],
  };
  const page = await studioPage(
    { create_image: [objectTool], create_object: [trellisTool] },
    { 'tools/actions': () => ({ create_object: ['image'] }) },
    { runs: [picture] },
  );
  const { body, restore } = page;
  try {
    assert.equal(body.dataset.mode, 'image');
    await settle();
    page.studio.render();
    await settle();
    const [gesture] = body.find('output-action-object');
    assert.equal(gesture.children.at(-1).textContent, 'Objet 3D');
    assert.equal(gesture.disabled, false);
    gesture.onclick();
    assert.equal(body.dataset.mode, 'object');
    assert.match(body.find('studio-slot')[0].className, /is-filled/);
    assert.equal(body.find('studio-go')[0].disabled, false);
  } finally {
    restore();
  }
});
test('(0.6.722) the reply of LTX 2.5: a case for a sound, a WAV dropped there kept as a take and sent as « dialogue »', async () => {
  const ltx = {
    id: 'l',
    name: 'LTX 2.5',
    verb: 'create_video',
    limits: sizes,
    size: { width: 768, height: 448 },
    settings: [],
    seeded: true,
    roles: {
      start_image: { count: 1, media: ['image'], many: false },
      dialogue: { count: 1, media: ['audio'], many: false },
    },
  };
  const imported = 'voice/import?' + new URLSearchParams({ conversationId: 'c1', project: 'inbox', name: 'replique.wav' });
  const page = await studioPage(
    { create_video: [ltx] },
    {
      [imported]: () => ({ record: { id: 'a1', conversationId: 'c1', mediaType: 'audio', prompt: 'replique', outputs: [{}] } }),
      'tools/action': () => ({ requestId: 'q', plan: { parameters: {} } }),
      'tools/execute': () => ({ id: 'j', state: 'error', error: 'rien' }),
    },
  );
  const { body, asked, notices, restore } = page;
  try {
    page.mode('video');
    const reply = () => body.find('studio-slot').find(tile => tile.dataset.slot === 'dialogue-0');
    assert.ok(reply(), 'its case');
    assert.equal(reply().dataset.media, 'audio');
    assert.equal(reply().children[0].attributes['aria-label'], 'Ajouter la réplique');
    // Not among the choices of « Ajouter », which are for images and videos.
    // A WAV dropped on it: kept as a take of sound by the server, then put in its case, its picto in place of a picture.
    reply().ondrop({ preventDefault() {}, stopPropagation() {}, dataTransfer: { files: [{ name: 'replique.wav', type: 'audio/wav' }], setData() {} } });
    await settle();
    assert.deepEqual(notices, []);
    assert.ok(asked.some(([route]) => route === imported));
    assert.ok(reply().className.includes('is-filled'));
    assert.equal(reply().children[0].children[0].glyph, 'wave');
    // A picture is refused there, in words.
    reply().ondrop({ preventDefault() {}, stopPropagation() {}, dataTransfer: { files: [{ name: 'a.png', type: 'image/png' }], setData() {} } });
    await settle();
    assert.deepEqual(notices, ['Cette case attend un son WAV.']);
    page.prompt().value = 'She says it';
    page.prompt().oninput?.();
    await body.find('studio-go')[0].onclick();
    await settle();
    const [, sent] = asked.find(([route]) => route === 'tools/action');
    assert.deepEqual(sent.arguments.dialogue, { output: 'a1' });
  } finally {
    restore();
  }
});
test('(0.6.742, relecture) the case « Réplique » of a take of the bobine is greyed with its reason', async () => {
  // (Found by the review of 06/12: the bobine keeps no reply. A WAV dropped there was taken, then lost once the take
  // was set again, and never sent.)
  const roles = {
      start_image: { count: 1, media: ['image'], many: false },
      dialogue: { count: 1, media: ['audio'], many: false },
    },
    video = {
      id: 'v',
      name: 'LTX 2.5',
      verb: 'create_video',
      roles,
      limits: sizes,
      size: { width: 768, height: 448 },
      settings: [],
      seeded: true,
    },
    stored = {
      schemaVersion: 1, id: 'm1', name: 'Film', format: '16:9', width: 1344, height: 768, fps: 24, sounds: [],
      plans: [{ id: 'a', kind: 'video', todo: { prompt: 'Elle parle.' }, from: 0, to: 5, frame: 'fit', volume: 1 }],
      createdAt: '2026-12-06T03:00:00.000Z',
      updatedAt: '2026-12-06T03:00:00.000Z',
    };
  const routes = new Proxy({}, {
    get: (_, route) =>
      typeof route !== 'string'
        ? undefined
        : route === 'tools/action'
          ? () => ({ workflowName: 'LTX 2.5', seconds: 5.042 })
          : route === 'montages/save'
            ? body => ({ ...body.montage, createdAt: 'a', updatedAt: 'b' })
            : /^montages\/m1$/.test(route)
              ? () => stored
              : /^montages$/.test(route)
                ? () => ({ montages: [{ id: 'm1', name: 'Film' }] })
                : undefined,
  });
  const page = await studioPage({ create_video: [video] }, routes, { video: ltxBobine(roles) });
  const { body, notices, restore } = page;
  try {
    const desk = page.studio.bobine().desk();
    await until(() => desk.find('montage-piece').length === 1);
    const reply = () => body.find('studio-slot').find(tile => tile.dataset.slot === 'dialogue-0');
    // The Studio on its own: the case takes a sound.
    page.mode('video');
    assert.ok(!reply().className.includes('is-off'));
    // The take of the bobine set in the panel: greyed, its reason in its bubble and on a click; nothing dropped there.
    desk.find('montage-piece')[0].onclick({ detail: 1 });
    await until(() => body.find('studio-reel-link').length === 1);
    assert.ok(reply().className.includes('is-off'));
    const said = 'Une prise de la bobine ne prend pas de réplique : détachez-la (×) pour la créer avec un son.';
    assert.equal(reply().children[0].title, said);
    reply().children[0].onclick();
    assert.equal(notices.at(-1), said);
    assert.equal(reply().ondrop, null);
  } finally {
    restore();
  }
});

test('(0.6.841) a take to create of the bobine set in the panel: the number of the take its words name, and no other', async () => {
  const { lookOfElement } = await import('../public/studio/valeurs.mjs');
  const look = (words, more = {}) => lookOfElement({ id: 'p1', words, ...more });
  // What montage.mjs writes (elementOf): « ↳ Suite de la 86 », « ↳ Après la 97 », and for a sound « ↳ Après la 97 ».
  assert.deepEqual(look('↳ Suite de la 86', { suite: true }), {
    todo: true,
    media: 'video',
    take: null,
    suite: 86,
    after: null,
    id: 'p1',
    thumb: '',
  });
  assert.deepEqual(look('↳ Après la 97'), { todo: true, media: 'video', take: null, suite: null, after: 97, id: 'p1', thumb: '' });
  assert.equal(look('↳ Après la 97', { sound: true }).after, 97);
  assert.equal(look('↳ Après la 97', { sound: true }).media, 'audio');
  assert.equal(look('↳ Après la 1203  ').after, 1203, 'spaces after it');
  // Its words name no take: none (« Et la prise à créer ? »).
  for (const words of ['↳ Début de la bobine', '↳ Après la prise à créer', '↳ Suite de sa vidéo', '↳ Après le son à créer', ''])
    assert.deepEqual([look(words).after, look(words, { suite: true }).suite], [null, null], words);
  // Figures that are not the number of a take: the instant of a sound, the name of a file brought, a date.
  for (const words of ['↳ À 0:12', '↳ À 1:05.50', '↳ Après IMG_2031', '↳ Après phare 2', '↳ Suite de plage-2024'])
    assert.deepEqual([look(words).after, look(words, { suite: true }).suite], [null, null], words);
  assert.deepEqual(lookOfElement(null), { todo: true, media: 'video', take: null, suite: null, after: null, id: '', thumb: '' });
});

/**
 * (0.6.874) The bobine of an empty Studio and its way back: his captures of 12/12. In Image, nothing chosen, the screen
 * empty; the bobine on the screen, then the way back put on the screen the last take of the project (made in another
 * conversation). « Ça doit rester sans image si je n'ai pas choisi d'image avant. » (0.6.895) The way back is a type
 * clicked at the left: the buttons « Voir la bobine » and « Voir l’image 3 » are gone.
 */
const emptyReel = {
  schemaVersion: 1, id: 'm1', name: 'Film', format: '2:3', width: 768, height: 1152, fps: 24, plans: [], sounds: [],
  createdAt: '2026-12-12T03:00:00.000Z', updatedAt: '2026-12-12T03:00:00.000Z',
};
const reelRoutes = (stored = emptyReel) =>
  new Proxy({}, {
    get: (_, route) =>
      typeof route !== 'string'
        ? undefined
        : route === 'montages/save'
          ? body => ({ ...body.montage, createdAt: 'a', updatedAt: 'b' })
          : /^montages\/m1$/.test(route)
            ? () => stored
            : /^montages$/.test(route)
              ? () => ({ montages: [{ id: 'm1', name: 'Film' }] })
              : undefined,
  });

test('(0.6.874) the bobine gives back the screen it was left from, empty when nothing was on it; never a take not chosen; (0.6.895) by a type clicked at the left, no button', async () => {
  const image = { id: 'i', name: 'Image', roles: {}, limits: sizes, size: { width: 1024, height: 1024 }, settings: [], seeded: true },
    video = { id: 'v', name: 'Clip', roles: {}, limits: sizes, size: { width: 768, height: 448 }, settings: [], seeded: true },
    // The last take of the project, in another conversation: never chosen in this one.
    elsewhere = { id: 'p3', conversationId: 'c0', mediaType: 'image', prompt: 'Un phare', parameters: {}, outputs: [{ take: 3, originalUrl: '/media/p3', thumbUrl: '/thumb/p3' }] },
    runs = [elsewhere];
  const studio = await studioPage({ create_image: [image], create_video: [video] }, reelRoutes(), { runs });
  try {
    const { body, page: view } = studio,
      // (Drawn again when the takes are read again: asked each time.)
      desk = () => studio.studio.bobine().desk();
    await until(() => desk().find('montage-stage').length === 1);
    // (The bobine comes on the screen by a click on its track: what that click calls.)
    const toReel = () => studio.studio.lookAtBobine(),
      empty = () => body.find('studio-frame-result').length === 0 && studio.studio.screenTake() === null;
    studio.mode('image');
    assert.ok(empty(), 'an empty screen in Image');
    toReel();
    assert.equal(view.atelier.dataset.screen, 'reel');
    // No button on either screen any more.
    assert.deepEqual([desk().find('montage-back'), body.find('studio-to-reel'), body.find('studio-screen-corner')], [[], [], []]);
    // Its type clicked again at the left: the empty screen given back, no take put on it.
    studio.mode('image');
    assert.equal(view.atelier.dataset.screen, 'media');
    assert.ok(empty(), 'the empty screen given back, no take put on it');
    // Another type clicked while the bobine is on the screen: its own page, its screen empty.
    toReel();
    studio.mode('video');
    assert.deepEqual([view.atelier.dataset.screen, empty()], ['media', true]);
    // Image again from the bobine: its screen given back empty.
    toReel();
    studio.mode('image');
    assert.deepEqual([view.atelier.dataset.screen, empty()], ['media', true]);
    // A take of this conversation listed meanwhile (the bobine made it, the list was read again): the screen given back
    // empty stays so; it was the last of the page before.
    runs.unshift({ ...elsewhere, id: 'p4', conversationId: 'c1', outputs: [{ take: 4, originalUrl: '/media/p4', thumbUrl: '/thumb/p4' }] });
    await studio.studio.open();
    assert.ok(empty(), 'no take came by itself on the screen given back empty');
    // A take chosen (carried from the Prises to the screen): left for the bobine, its type gives it back.
    const carried = priseOf(studio, 'p3');
    carried.ondragstart({ dataTransfer: { setData() {} } });
    desk().find('montage-stage')[0].ondrop({ preventDefault() {} });
    carried.ondragend();
    assert.deepEqual(studio.studio.screenTake(), { take: 3, media: 'image' });
    toReel();
    assert.equal(view.atelier.dataset.screen, 'reel');
    studio.mode('image');
    assert.deepEqual([view.atelier.dataset.screen, studio.studio.screenTake()], ['media', { take: 3, media: 'image' }]);
    // (0.6.907, Léo le 13/12 : « des fois j'ai l'image du média alors que je suis plus du tout dans la timeline »)
    // Another type clicked while that image is on the screen: the screen of a type shows a take of that type, or
    // nothing; the image stayed on the screen of Vidéo.
    studio.mode('video');
    assert.deepEqual([view.atelier.dataset.screen, empty()], ['media', true]);
  } finally {
    studio.restore();
  }
});

test('(0.6.874) the empty bobine has the empty frame of the Studio: black, the format and the size in the middle, no Éclipse', async () => {
  const image = { id: 'i', name: 'Image', roles: {}, limits: sizes, size: { width: 1024, height: 1024 }, settings: [], seeded: true };
  const studio = await studioPage({ create_image: [image] }, reelRoutes(), { runs: [] });
  try {
    const desk = studio.studio.bobine().desk();
    await until(() => desk.find('format-mesure')[0]?.textContent === '768 × 1152');
    const [frame] = desk.find('montage-frame'),
      [blank] = desk.find('montage-blank');
    // Son format et sa taille sont sur le bouton du format, dessous ; l'écran du Studio dit « À créer ».
    assert.deepEqual([frame.dataset.empty, blank.hidden, desk.find('format-bouton')[0].children[1].textContent, desk.find('format-mesure')[0].textContent], ['true', false, '2:3', '768 × 1152']);
    assert.equal(studio.body.find('studio-blank-size')[0].textContent, 'À créer');
  } finally {
    studio.restore();
  }
  // (0.6.893) A take to create that starts from nothing: the same empty frame, its format and its size in the middle.
  const laid = await studioPage(
    { create_image: [image] },
    reelRoutes({ ...emptyReel, plans: [{ id: 'a', kind: 'video', todo: { prompt: 'Il lève les yeux.' }, from: 0, to: 5, frame: 'fit', volume: 1 }] }),
    { runs: [] },
  );
  try {
    const desk = laid.studio.bobine().desk();
    await until(() => desk.find('montage-piece').length === 1);
    assert.deepEqual([desk.find('montage-frame')[0].dataset.empty, desk.find('format-mesure')[0].textContent], ['true', '768 × 1152']);
  } finally {
    laid.restore();
  }
});

test('a proposal of an image keeps the cases of the panel as they are, « Image à modifier » too', async () => {
  const { request } = proposalOf(),
    edit = { id: 'e', name: 'Edit', roles: { source: { count: 1, media: ['image'] }, reference: { count: 2, media: ['image'] } }, limits: sizes, size: { width: 1024, height: 1024 }, settings: [] };
  Object.assign(request, { tool: 'create_image', mediaType: 'image', workflowName: 'Edit' });
  request.call.function.name = 'create_image';
  request.plan.parameters = { prompt: 'Un chat', width: 1024, height: 1024, seed: 7 };
  request.plan.editable.parameters = [];
  const page = await studioPage({ create_image: [edit] });
  const words = () => page.body.find('studio-piece-word').map(item => item.textContent);
  try {
    page.mode('image');
    const usual = words(),
      answer = page.studio.propose(request, new AbortController().signal);
    await settle();
    assert.equal(page.studio.proposing(), true);
    assert.ok(usual.length > 0);
    assert.deepEqual(words(), usual);
    page.studio.decline();
    assert.equal(await answer, 'deny');
  } finally {
    page.restore();
  }
});

test('a proposal only fills the Studio: an image added, another model: what is on the screen is made, as by hand', async () => {
  const { clip, request } = proposalOf(),
    other = { ...clip, id: 'w', name: 'Autre', roles: { start_image: { count: 1, media: ['image'] } } };
  Object.assign(request, { workflowId: 'v', workflowName: 'Clip' });
  // (The server refuses it once asked: what was asked is what is checked.)
  const page = await studioPage({ create_video: [clip, other] }, {
    'tools/action': () => {
      throw Error('assez');
    },
  });
  const { body, asked, studio } = page;
  try {
    const answer = studio.propose(request, new AbortController().signal);
    await settle();
    // Nothing is held: the model, the cases, « Ajouter ».
    assert.equal(body.find('studio-model-pick')[0].disabled, false);
    assert.equal(body.find('studio-slot')[0].className.includes('is-off'), false);
    const modele = body.find('studio-model-pick')[0];
    modele.value = 'w';
    modele.onchange();
    page.prompt().value = 'Un loup, pas un renard';
    page.prompt().oninput();
    const go = body.find('studio-go')[0].onclick();
    assert.equal(await answer, 'deny', 'the proposal is let go');
    await go;
    const [, made] = asked.find(([route]) => route === 'tools/action') ?? [];
    assert.deepEqual([made?.arguments.workflow, made?.arguments.prompt], ['w', 'Un loup, pas un renard']);
  } finally {
    page.restore();
  }
});

test('the resolution chosen for Animer: the size of that step in the format of the proposal', async () => {
  const { clip, request } = proposalOf(),
    page = await studioPage({ create_video: [clip] });
  try {
    const edits = await page.studio.resolutionEdits(request, '720p');
    assert.ok(edits.height >= 660 && edits.height <= 780, JSON.stringify(edits));
    assert.ok(edits.width > edits.height);
    assert.equal(edits.stage, 'final');
    assert.equal(await page.studio.resolutionEdits(request, '480p'), null, 'made so already');
  } finally {
    page.restore();
  }
});

test('Animer ouvre le Studio et suit la vidéo sans confirmation ; la conversation, elle, est écrite par le serveur', async t => {
  const { clip, request } = proposalOf({ prompt: lighthouse.prompt });
  const source = {
    id: 'image', conversationId: 'c1', mediaType: 'image',
    outputs: [1, 2, 4].map(take => ({ originalUrl: '/' + take + '.png', take })),
  };
  const page = await studioPage({ create_image: [still], create_video: [clip] }, {}, { runs: [source] });
  const { body, studio } = page;
  // Le navigateur retrouve par son id la ligne du Studio à chaque nouvelle étape.
  Object.defineProperty(page.page, 'studio-progress', { get: () => body.find('studio-progress')[0] });
  const startImage = () => body.find('studio-slot').find(tile => tile.dataset.slot === 'start_image-0')?.children[0]?.children[0]?.src;
  studio.watchTake(source);
  studio.lookAtBobine();
  const dialog = { open: true, close() { this.open = false; } };
  const state = {
    studio, view: 'archives', historyItems: [{ id: 'c1' }], messages: [{ role: 'user', content: 'Une image' }], config: { projectorPath: 'vision.gguf' },
    // Ce qui occupe la page un instant : la prise est déjà refermée, et rien n'a commencé.
    get preparing() {
      if (!waiting) return false;
      assert.equal(dialog.open, false);
      assert.equal(state.generating, undefined);
      waiting = false;
      return true;
    },
  };
  let resolution = null, made = 0, fail = false, ratee = false, size, waiting = false, retirees = 0;
  const notices = [], accueils = [], parties = [];
  const noop = () => {};
  const context = {
    state, studioUI: studio, node,
    notice: message => notices.push(message),
    shownHere: id => id === 'c1', mayBeginBeside: () => true,
    $: id => id === 'original-dialog' ? dialog : {}, closeChat: noop,
    revealStudio: () => { state.view = 'studio'; }, beginWork: noop, endWork: noop,
    updateControls: noop, turnActions: noop, waitForModel: async () => {
      assert.equal(dialog.open, false);
      assert.equal(state.view, 'studio');
      assert.equal(page.page.atelier.dataset.screen, 'media');
      assert.equal(body.find('studio-stop').length, 1);
      assert.equal(startImage(), '/4.png', 'image visible dès la préparation');
      if (fail === 'stop') state.controller.abort();
      if (fail) throw Error('Modèle indisponible');
    },
    api: async (route, data) => {
      if (route === 'status') return { json: () => ({}) };
      if (route === 'tools/animate') {
        assert.deepEqual([data.conversationId, data.id, data.index], ['c1', 'image', 2]);
        return { json: () => request };
      }
      if (route === 'tools/execute') {
        parties.push({ ...data });
        return { json: () => ({}) };
      }
      assert.equal(route, 'tools/revise');
      const { stage, width, height } = data.edits;
      assert.equal(stage, 'final');
      size = { width, height };
      return { json: () => ({ ...request, resolution: size, plan: { ...request.plan, stage, parameters: { ...request.plan.parameters, ...size } } }) };
    },
  };
  // La création elle-même est menée comme celles du Chat (chat/creations/, tests/creations.mjs) : ici, ce que la page
  // lui donne à envoyer et à dire.
  state.creations = {
    duStudio: async ({ talkId, request: proposal, signal, partir, dire }) => {
      made++;
      assert.equal(talkId, 'c1');
      await partir();
      // Sans confirmation : partie d'un seul accord, du Studio.
      assert.deepEqual(parties.at(-1), { requestId: proposal.requestId, approvalToken: proposal.approvalToken, permission: 'once', studio: true, trace: 'studio' });
      if (ratee) return ratee === 'stop' ? { stopped: true } : { failed: true, error: 'Mémoire insuffisante' };
      assert.equal(signal.aborted, false);
      assert.equal(studio.proposing(), false);
      assert.equal(body.dataset.mode, 'video');
      assert.equal(page.prompt().value, lighthouse.prompt);
      assert.equal(startImage(), '/4.png', 'image conservée après la révision');
      assert.deepEqual(proposal.resolution, size);
      assert.equal(resolutionShown(body).size, size.width + ' × ' + size.height);
      const grid = studio.bobine().desk().find('montage-grid')[0];
      grid.isConnected = true;
      dire({ texte: 'Étape 3 sur 8', fraction: 0.375, apercu: '/premiere.png' });
      const tile = grid.find('montage-take')[0];
      assert.equal(tile.find('en-cours')[0].vu.apercu, '/premiere.png');
      dire({ texte: 'Étape 4 sur 8', fraction: 0.5, apercu: '/suivante.png', temps: { ms: 12000, running: true } });
      assert.equal(grid.find('montage-take')[0] === tile, true, 'la vignette reste en place');
      assert.equal(tile.find('en-cours')[0].vu.apercu, '/suivante.png');
      assert.equal(body.find('studio-progress')[0].textContent, 'Étape 4 sur 8');
      assert.equal(body.find('studio-elapsed')[0].textContent, '12 s');
      const record = { ...lighthouse, parameters: { ...lighthouse.parameters, ...size } };
      page.runs.push(record);
      return { record };
    },
  };
  Object.assign(context, {
    messagesOf: noop,
    assistantMessage: () => ({ article: { remove: () => retirees++ } }),
    unsentNote: () => accueils.push('accueil'),
    contextMeter: { schedule: noop },
    // (21/12) « Quelque chose tourne », recalculé à la fin d'une création : aucune réponse ici.
    syncGenerating: () => (state.generating = Boolean(state.creating)),
  });
  try {
    const choisies = new Map();
    poserLeMonde({ localStorage: { getItem: cle => choisies.get(cle) ?? null, setItem: (cle, valeur) => choisies.set(cle, valeur) } }, t);
    assembler(context, creationsALaMain);
    context.creerParLaFile = context.runInStudio;
    globalThis.document.removeEventListener ??= noop;
    // La liste des résolutions s'ouvre aussitôt : `resolution` y est choisie, ou Échap la ferme.
    const make = (...args) => {
      const faite = context.makeFromWindow(...args),
        menu = globalThis.document.body.find('studio-take-menu').at(-1),
        choix = menu.find('glass-menu-item').find(un => un.textContent.startsWith(resolution));
      if (choix) choix.onclick();
      else menu.onkeydown({ key: 'Escape', preventDefault() {}, stopPropagation() {} });
      return faite;
    };
    assert.equal(await make('animate', source, 2), null);
    assert.equal(dialog.open, true, 'fermer le menu laisse la prise ouverte');
    assert.equal(made, 0);
    resolution = '720p';
    waiting = true;
    const result = await make('animate', source, 2);
    assert.deepEqual(notices, ['En attente…']);
    assert.equal(result.id, lighthouse.id);
    assert.equal(startImage(), '/4.png', 'image conservée à la fin');
    assert.equal(made, 1);
    assert.deepEqual(studio.screenTake(), { take: 3, media: 'video' });
    // La page n'écrit rien dans la conversation : le serveur le fait, et le dit sur son fil (ecriteAuServeur).
    assert.deepEqual(state.messages, [{ role: 'user', content: 'Une image' }]);
    assert.equal(studio.holds(), false);
    page.prompt().value = 'Texte à conserver';
    page.prompt().oninput();
    fail = true;
    await assert.rejects(make('animate', source, 2), /Modèle indisponible/);
    assert.equal(page.prompt().value, 'Texte à conserver');
    assert.equal(startImage(), '/4.png');
    assert.equal(studio.holds(), false);
    assert.equal(state.generating, false);
    fail = 'stop';
    assert.equal(await make('animate', source, 2), null);
    assert.equal(studio.holds(), false);
    assert.equal(state.controller, null);
    assert.equal(page.prompt().value, 'Texte à conserver');
    assert.equal(made, 1);
    assert.equal(retirees, 0);
    // (22/12) Partie puis arrêtée : sa réponse s'en va du fil, qui finit comme avant elle. Ratée : elle reste, et la
    // page dit pourquoi (au Studio, qui la suivait).
    fail = false;
    ratee = 'stop';
    assert.equal(await make('animate', source, 2), null);
    assert.deepEqual([made, retirees, accueils.length], [2, 1, 1]);
    ratee = true;
    await assert.rejects(make('animate', source, 2), error => error.message === 'Mémoire insuffisante' && error.shown === true);
    assert.deepEqual([made, retirees, accueils.length], [3, 1, 1]);
    assert.equal(studio.holds(), false);
  } finally {
    page.restore();
  }
});

test('Animer depuis la barre du Studio confie la prise affichée à la création automatique', async () => {
  const calls = [];
  const page = await studioPage(
    { create_image: [still], create_video: [proposalOf().clip] },
    { 'tools/actions': () => ({ animate: ['image'] }) },
    {
      runs: [{ id: 'a', conversationId: 'c1', mediaType: 'image', prompt: 'Un phare', outputs: [{ originalUrl: '/a.png', take: 1 }] }],
      extra: { onAnimate: record => calls.push(record.id) },
    },
  );
  try {
    await settle();
    page.body.find('studio-bar-acts')[0].find('output-action-animate')[0].onclick();
    assert.deepEqual(calls, ['a']);
    assert.equal(page.body.dataset.mode, 'image', 'la résolution est choisie avant de changer de mode');
  } finally {
    page.restore();
  }
});

test('(22/12) une mise à jour attend la création qui se fait, jamais celle que la file du serveur garde pour après', async () => {
  const page = await queueStudio();
  try {
    assert.equal(page.studio.finit(), false);
    page.type('un phare');
    page.press();
    assert.equal(page.studio.finit(), true);
    await until(() => page.takes.length === 1);
    page.type('un bateau');
    page.press();
    await until(() => page.waiting().length === 1);
    assert.equal(page.studio.finit(), true);
    // Le redémarrage est annoncé : le serveur ne lance plus rien.
    page.file.pause = true;
    page.finish();
    await until(() => !page.studio.finit());
    assert.deepEqual(page.waiting(), ['un bateau']);
  } finally {
    page.restore();
  }
});

test('« Changer d’angle » avec un modèle qui garde la forme de l’image : l’écran prend cette forme, pas un carré', async () => {
  const krea = { id: 'k', name: 'Krea 2', seeded: true, roles: {}, limits: sizes, size: { width: 1024, height: 1024 }, settings: [] },
    qwen = { id: 'q', name: 'Qwen-Image-Edit', seeded: true, camera: 'turn', roles: { source: { count: 1, media: ['image'], required: true } }, settings: [] },
    prise = { id: 'r1', conversationId: 'c1', mediaType: 'image', prompt: 'le phare', parameters: { width: 768, height: 1344 }, outputs: [{ take: 1, originalUrl: '/r1' }] },
    page = await studioPage({ create_image: [krea, qwen] }, {}, { runs: [prise] });
  try {
    await page.studio.act(prise, 'reangle');
    await settle();
    assert.equal(page.body.find('studio-readout')[0]?.textContent, '9:16');
  } finally {
    page.restore();
  }
});

test('Son : « Bruitages » et « Musique », une touche par sorte ; le bouton du modèle dit son nom seul', async () => {
  const seconds = { key: 'seconds', type: 'number', min: 1, max: 30, default: 8 },
    sfx = { id: 'x', name: 'Bruitages (MOSS-SoundEffect v2)', roles: {}, settings: [seconds] },
    absent = { id: 'm', name: 'Musique (Autre)', roles: {}, settings: [seconds], unavailable: 'Il manque la carte.' },
    ace = { id: 'a', name: 'Musique (ACE-Step 1.5 XL)', roles: {}, settings: [seconds] },
    page = await studioPage({ create_audio: [sfx, absent, ace] }),
    touches = () => page.body.find('modele-sorte').map(une => [une.textContent, une.attributes['aria-pressed']]);
  try {
    page.mode('audio');
    assert.deepEqual(touches(), [['Bruitages', 'true'], ['Musique', 'false']]);
    page.body.find('modele-sorte')[1].onclick();
    assert.deepEqual(touches(), [['Bruitages', 'false'], ['Musique', 'true']]);
    assert.equal(page.body.find('modele-bouton')[0].attributes['aria-label'], 'Modèle : ACE-Step 1.5 XL');
  } finally {
    page.restore();
  }
});

test('les gestes sur le lecteur de la bobine portent leur dessin, ceux du jeu « k- » (22/12 : quatre carrés vides)', async () => {
  const video = { id: 'v', name: 'Clip', verb: 'create_video', roles: {}, limits: sizes, size: { width: 768, height: 448 }, settings: [], seeded: true },
    take = { id: 'v9', conversationId: 'c1', mediaType: 'video', workflowId: 'v', workflowName: 'Clip', prompt: 'La mer', parameters: { frames: 121, fps: 24 }, outputs: [{ take: 1, originalUrl: '/media/v9' }] },
    stored = {
      schemaVersion: 1, id: 'm1', name: 'Film', format: '16:9', width: 768, height: 448, fps: 24, sounds: [],
      plans: [{ id: 'a', kind: 'video', source: { conversationId: 'c1', runId: 'v9', output: 0 }, from: 0, to: 5, frame: 'fit', volume: 1 }],
      createdAt: '2026-11-20T03:00:00.000Z', updatedAt: '2026-11-20T03:00:00.000Z',
    };
  const routes = new Proxy({}, {
    get: (_, route) =>
      route === 'tools/actions'
        ? () => ({ upscale: ['video'], extend_video: ['video'], refilm_video: ['video'], interpolate: ['video'] })
        : /^montages\/m1$/.test(String(route))
          ? () => stored
          : /^montages$/.test(String(route))
            ? () => ({ montages: [{ id: 'm1', name: 'Film' }] })
            : undefined,
  });
  // Le dessin de l'application (jeu « i- ») : il n'a aucun de ceux des gestes d'une prise.
  const demandes = [];
  const page = await studioPage({ create_video: [video] }, routes, {
    runs: [take],
    video: ltxBobine(),
    dessine: nom => demandes.push(nom),
  });
  try {
    const desk = page.studio.bobine().desk();
    await until(() => desk.find('montage-piece').length === 1);
    desk.find('montage-piece')[0].onclick({ detail: 1 });
    await until(() => page.body.find('output-action').length > 0);
    await settle();
    assert.ok(page.body.find('output-action').length > 0, 'aucun geste');
    assert.deepEqual(demandes.filter(nom => ['prol', 'angle', 'upsc', 'fluid'].includes(nom)), []);
  } finally {
    page.restore();
  }
});

test('les LoRA de même nom se disent avec leur dossier ; un LoRA gardé dont le fichier a disparu est nommé', async () => {
  const video = { id: 'h', name: 'Clip', styled: true, settings: [], roles: {}, size: { width: 768, height: 448 } };
  const page = await studioPage(
    { create_video: [video] },
    {},
    {
      styles: ['ltx\\detail.safetensors', 'wan\\detail.safetensors', 'seul\\grain.safetensors'],
      presets: {
        h: { styles: [{ name: 'wan\\detail.safetensors', strength: 1 }, { name: 'gone.safetensors', strength: 1 }], savedAt: 'hier' },
      },
    },
  );
  try {
    page.mode('video');
    assert.equal(page.notices.at(-1), 'Un LoRA de vos réglages gardés n’est plus dans le dossier loras : gone.');
    const [row] = page.body.find('studio-lora-row'),
      [list] = row.children;
    assert.deepEqual(list.children.map(option => option.text ?? option.textContent), [
      'detail (ltx)',
      'detail (wan)',
      'grain',
    ]);
    assert.equal(list.title, 'detail (wan)');
  } finally {
    page.restore();
  }
});

// (24/12) Ce que l'utilisateur écrit ou dépose pendant qu'autre chose arrive.
const deuxPages = () => {
  const roles = { start_image: { count: 1, media: ['image'], many: false } };
  return {
    create_image: [{ id: 'i', name: 'Image', verb: 'create_image', roles: { source: { count: 3, media: ['image'], many: true } }, limits: sizes, size: { width: 1024, height: 1024 }, settings: [], seeded: true }],
    create_video: [{ id: 'v', name: 'Clip', verb: 'create_video', roles, limits: sizes, size: { width: 768, height: 448 }, settings: [], seeded: true }],
  };
};
const ecrire = (page, texte) => {
  page.prompt().value = texte;
  page.prompt().oninput();
};
const enAttente = () => {
  let rendre;
  const promesse = new Promise(resolve => (rendre = resolve));
  return { promesse, rendre };
};

test('enrichir : ce qui est écrit dans le prompt pendant ce temps reste', async () => {
  const attente = enAttente(),
    page = await studioPage(deuxPages(), { 'studio/enrich': () => attente.promesse });
  try {
    ecrire(page, 'un phare la nuit');
    const enrichi = page.body.find('studio-enrich-go')[0].onclick();
    await settle();
    ecrire(page, 'un phare la nuit, sous la neige');
    attente.rendre({ prompt: 'A lighthouse at night.' });
    await enrichi;
    await settle();
    assert.equal(page.prompt().value, 'un phare la nuit, sous la neige');
    assert.match(page.notices.at(-1), /Prompt non enrichi : vous l’avez changé entre-temps/);
  } finally {
    page.restore();
  }
});

test('enrichir deux fois : « Revenir à mon texte » rend le texte de l’utilisateur', async () => {
  let fois = 0;
  const page = await studioPage(deuxPages(), { 'studio/enrich': () => ({ prompt: 'A lighthouse, take ' + ++fois }) }),
    baguette = () => page.body.find('studio-enrich-go')[0].onclick(),
    retour = () => page.body.find('studio-enrich')[0].find('studio-link')[0];
  try {
    ecrire(page, 'un phare la nuit');
    await baguette();
    await baguette();
    assert.equal(page.prompt().value, 'A lighthouse, take 2');
    retour().onclick();
    assert.equal(page.prompt().value, 'un phare la nuit');
    // Changé à la main après un enrichissement : c'est ce texte-là qui revient.
    await baguette();
    ecrire(page, 'A lighthouse, en hiver');
    await baguette();
    retour().onclick();
    assert.equal(page.prompt().value, 'A lighthouse, en hiver');
  } finally {
    page.restore();
  }
});

test('enrichir : une autre conversation ouverte pendant que le texte s’écrit garde le sien', async () => {
  let ici = 'c1';
  const boite = { value: '', scrollTop: 0, scrollHeight: 0 },
    page = await studioPage(
      deuxPages(),
      { 'studio/enrich': () => ({ prompt: 'A lighthouse at night, in the rain, seen from the sea.' }) },
      { conversation: () => ici, querySelector: choix => (/data-ai="prompt"/.test(choix) ? boite : null), extra: { pace: 1 } },
    ),
    avant = globalThis.matchMedia;
  globalThis.matchMedia = () => ({ matches: false });
  try {
    ecrire(page, 'un phare la nuit');
    const enrichi = page.body.find('studio-enrich-go')[0].onclick();
    for (let at = 0; at < 200 && !boite.value; at++) await new Promise(resolve => setTimeout(resolve, 2));
    assert.ok(boite.value, 'le texte s’écrit');
    ecrire(page, boite.value + 'x');
    await enrichi;
    assert.equal(page.prompt().value, 'A lighthouse at night, in the rain, seen from the sea.');
    page.body.find('studio-enrich')[0].find('studio-link')[0].onclick();
    assert.equal(page.prompt().value, 'un phare la nuit');
    boite.value = '';
    const encore = page.body.find('studio-enrich-go')[0].onclick();
    for (let at = 0; at < 200 && !boite.value; at++) await new Promise(resolve => setTimeout(resolve, 2));
    ici = 'c2';
    page.studio.conversationChanged();
    await encore;
    await settle();
    assert.equal(page.prompt().value, '');
    ici = 'c1';
    page.studio.conversationChanged();
    await settle();
    assert.equal(page.prompt().value, 'un phare la nuit');
  } finally {
    if (avant) globalThis.matchMedia = avant;
    else delete globalThis.matchMedia;
    page.restore();
  }
});

test('enrichir, puis regarder une prise : son prompt n’est pas remplacé, « Revenir » rend le texte', async () => {
  const attente = enAttente(),
    prise = { id: 'p', prompt: 'une forêt', mediaType: 'image', workflowId: 'i', parameters: {}, outputs: [{ originalUrl: '/p' }] },
    page = await studioPage(deuxPages(), { 'studio/enrich': () => attente.promesse });
  try {
    ecrire(page, 'un phare la nuit');
    const enrichi = page.body.find('studio-enrich-go')[0].onclick();
    await settle();
    page.studio.show(prise);
    attente.rendre({ prompt: 'A lighthouse at night.' });
    await enrichi;
    await settle();
    assert.equal(page.prompt().value, 'une forêt');
  } finally {
    page.restore();
  }
});

test('une image importée pendant qu’une prise de la bobine se met dans le panneau ne va pas dans cette prise', async () => {
  const roles = { start_image: { count: 1, media: ['image'], many: false } },
    attente = enAttente(),
    enregistres = [],
    stocke = {
      schemaVersion: 1, id: 'm1', name: 'Film', format: '16:9', width: 1344, height: 768, fps: 24, sounds: [],
      plans: [{ id: 'a', kind: 'video', todo: { prompt: 'Elle parle.' }, from: 0, to: 5, frame: 'fit', volume: 1 }],
      createdAt: '2026-12-06T03:00:00.000Z',
      updatedAt: '2026-12-06T03:00:00.000Z',
    },
    routes = new Proxy({}, {
      get: (_, route) =>
        typeof route !== 'string'
          ? undefined
          : route === 'tools/action'
            ? () => ({ workflowName: 'LTX 2.5', seconds: 5.042 })
            : route === 'montages/save'
              ? body => (enregistres.push(body.montage), { ...body.montage, createdAt: 'a', updatedAt: 'b' })
              : /^montages\/m1$/.test(route)
                ? () => stocke
                : /^montages$/.test(route)
                  ? () => ({ montages: [{ id: 'm1', name: 'Film' }] })
                  : undefined,
    }),
    page = await studioPage({ create_video: deuxPages().create_video }, routes, { video: ltxBobine(roles), importFiles: () => attente.promesse });
  try {
    const { body } = page,
      desk = page.studio.bobine().desk(),
      debut = () => body.find('studio-slot').find(tile => tile.dataset.slot === 'start_image-0');
    await until(() => desk.find('montage-piece').length === 1);
    page.mode('video');
    debut().ondrop({ preventDefault() {}, stopPropagation() {}, dataTransfer: { files: [{ name: 'a.png', type: 'image/png' }] } });
    desk.find('montage-piece')[0].onclick({ detail: 1 });
    await until(() => body.find('studio-reel-link').length === 1);
    attente.rendre([{ id: 'r1', label: '#ref1', name: 'a.png', previewUrl: '/a.png', width: 1280, height: 720 }]);
    await settle();
    assert.doesNotMatch(debut().className, /is-filled/);
    assert.match(page.notices.at(-1), /Image gardée.*une autre prise est dans le panneau/);
  } finally {
    page.restore();
  }
});

test('un format choisi dans une conversation ne compte pas comme choisi au retour dans une autre', async () => {
  let ici = 'c1';
  const page = await studioPage({ create_video: [{ ...deuxPages().create_video[0], direct: true }] }, {
      'tools/action': () => ({ requestId: 'q', plan: { parameters: {} } }),
      'tools/execute': () => ({ id: 'j', state: 'error', error: 'rien' }),
    }, {
      conversation: () => ici,
      importFiles: async () => [{ id: 'r1', label: '#ref1', name: 'a.png', previewUrl: '/a.png', width: 768, height: 1344 }],
    }),
    prise = { id: 'p', prompt: 'une forêt', mediaType: 'video', workflowId: 'v', parameters: { width: 768, height: 448 }, outputs: [{ originalUrl: '/p' }] },
    aller = async id => {
      ici = id;
      page.studio.conversationChanged();
      await settle();
    };
  try {
    page.mode('video');
    ecrire(page, 'un phare');
    page.runs.length = 0;
    await aller('c2');
    // Les réglages de la prise de c2 : son format est choisi, là.
    page.runs.push({ ...prise, conversationId: 'c2' });
    await page.studio.refresh?.();
    await aller('c3');
    await aller('c2');
    page.runs.length = 0;
    await aller('c1');
    page.body.find('studio-slot')[0].ondrop({ preventDefault() {}, stopPropagation() {}, dataTransfer: { files: [{ name: 'a.png', type: 'image/png' }] } });
    await settle();
    ecrire(page, 'un phare');
    await page.body.find('studio-go')[0].onclick();
    await settle();
    const envoye = page.asked.filter(([route]) => route === 'tools/action').at(-1)[1],
      { width, height } = envoye.arguments;
    assert.ok(height > width, `${width} × ${height}`);
  } finally {
    page.restore();
  }
});

test('une proposition remplit le prompt : le texte de l’utilisateur est à un clic pendant elle et après « Générer » ; refusée, il revient seul', async () => {
  const { clip, request } = proposalOf(),
    page = await studioPage({ create_video: [clip] }, {});
  try {
    page.mode('video');
    ecrire(page, 'mon long texte à moi');
    const lien = () => page.body.find('studio-enrich')[0].find('studio-link')[0];
    let reponse = page.studio.propose(request, new AbortController().signal);
    await settle();
    assert.notEqual(page.prompt().value, 'mon long texte à moi');
    lien().onclick();
    assert.equal(page.prompt().value, 'mon long texte à moi');
    page.studio.decline();
    assert.equal(await reponse, 'deny');
    assert.deepEqual([page.prompt().value, lien()], ['mon long texte à moi', undefined]);
    // Refusée telle quelle : il revient seul, et le bouton s'en va.
    reponse = page.studio.propose(proposalOf().request, new AbortController().signal);
    await settle();
    page.studio.decline();
    assert.equal(await reponse, 'deny');
    assert.deepEqual([page.prompt().value, lien()], ['mon long texte à moi', undefined]);
    // Acceptée : il reste à un clic.
    reponse = page.studio.propose(proposalOf().request, new AbortController().signal);
    await settle();
    await page.body.find('studio-go')[0].onclick();
    assert.equal(await reponse, 'once');
    await page.studio.settled({ record: null });
    assert.equal(page.prompt().value, 'Un renard se lève');
    lien().onclick();
    assert.equal(page.prompt().value, 'mon long texte à moi');
  } finally {
    page.restore();
  }
});

// (24/12) Une proposition refusée, ou arrêtée, rend le Studio d'avant elle : images et réglages.
const avantRefus = async ({ exclusive, routes = {}, plus = [] } = {}) => {
  const { clip, request } = proposalOf(),
    image = { count: 1, media: ['image'] },
    roles = { start_image: image, end_image: image, reference: { count: 2, media: ['image'], many: true } },
    reglage = { key: 'force', label: 'Force', type: 'number', min: 0, max: 10, step: 1, default: 1 },
    propose = withLoras({ ...clip, roles, settings: [reglage], family: 'ltx25', styled: true, exclusive }),
    autre = { ...clip, id: 'w', name: 'Autre', roles, settings: [], family: 'autre', styled: true, exclusive },
    prise = id => ({ id, conversationId: 'c1', prompt: id, outputs: [{ originalUrl: '/' + id + '.png', thumbUrl: '/' + id + '.png', take: 1, width: 1024, height: 576 }] });
  Object.assign(request, { workflowId: 'v', workflowName: 'Clip' });
  request.plan.references = [{ output_id: 'p', role: 'start_image', as: 'start_image', label: 'Image 1' }];
  request.plan.editable.references = [[{ role: 'start_image', label: 'Début' }, { role: 'end_image', label: 'Fin' }]];
  request.plan.editable.parameters.push({ key: 'force', type: 'number', value: 7 });
  request.plan.loras = [{ id: 'grain', strength: 1.2 }];
  Object.assign(request.plan.parameters, { frames: 193, force: 7 });
  const page = await studioPage({ create_video: [autre, propose], ...plus }, routes, { runs: ['a', 'b', 'c', 'p'].map(prise) }),
    { body, studio } = page;
  await settle();
  page.mode('video');
  const evenement = () => ({ preventDefault() {}, stopPropagation() {}, dataTransfer: { files: [], types: [], setData() {} } }),
    aide = {
      page,
      request,
      body,
      studio,
      poser: (id, place) => {
        priseOf(page, id).ondragstart(evenement());
        body.find('studio-slot').find(tile => tile.dataset.slot === place).ondrop(evenement());
      },
      modele: id => {
        const [liste] = body.find('studio-model-pick');
        liste.value = id;
        liste.onchange();
      },
      essais: nombre => {
        for (let at = 1; at < nombre; at++) body.find('studio-tries')[0].children[2].onclick();
      },
      images: () => Object.fromEntries(body.find('studio-slot').filter(tile => tile.className.includes('is-filled')).map(tile => [tile.dataset.slot, tile.children[0].children[0].src])),
      vu: () => ({
        texte: page.prompt().value,
        images: aide.images(),
        modele: body.find('studio-model-pick')[0].value,
        format: body.find('studio-bar-format')[0].value,
        taille: resolutionShown(body).size,
        duree: body.find('studio-span-time')[0].children[0].textContent,
        loras: body.find('studio-lora-pick').map(liste => liste.value),
        essais: body.find('studio-tries-count')[0].textContent,
      }),
      proposer: async (plus = {}, signal = new AbortController().signal) => {
        const reponse = studio.propose(Object.assign(request, plus), signal);
        await settle();
        return { reponse };
      },
    };
  return aide;
};
/** Ce que l'utilisateur avait : ses deux images, un autre modèle et son LoRA, un format, trois versions. */
const garnir = aide => {
  ecrire(aide.page, 'mon texte');
  aide.modele('w');
  aide.body.find('studio-lora-plus')[0].onclick();
  aide.poser('a', 'start_image-0');
  aide.poser('b', 'end_image-0');
  chooseFormat(aide.body, '9:16');
  aide.essais(3);
  return aide.vu();
};

test('une proposition refusée, ou arrêtée, rend les images et les réglages d’avant', async () => {
  for (const fin of ['refusée', 'arrêtée']) {
    const aide = await avantRefus();
    try {
      const avant = garnir(aide),
        arret = new AbortController(),
        { reponse } = await aide.proposer({}, arret.signal);
      assert.deepEqual(avant.images, { 'start_image-0': '/a.png', 'end_image-0': '/b.png' });
      assert.deepEqual([avant.modele, avant.format, avant.essais, avant.loras.length], ['w', '9:16', '3', 1]);
      const pose = aide.vu();
      assert.deepEqual([pose.images, pose.modele, pose.format, pose.taille, pose.loras, pose.essais], [{ 'start_image-0': '/p.png' }, 'v', '16:9', '768 × 448', [], '1']);
      assert.notEqual(pose.duree, avant.duree);
      if (fin === 'refusée') {
        aide.studio.decline();
        assert.equal(await reponse, 'deny');
      } else {
        arret.abort();
        await assert.rejects(reponse);
      }
      assert.deepEqual(aide.vu(), avant, fin);
    } finally {
      aide.page.restore();
    }
  }
});

test('une proposition refusée rend les réglages et les LoRA du modèle, un par un', async () => {
  const aide = await avantRefus();
  try {
    aide.modele('v');
    const [grain] = aide.body.find('studio-lora-switch');
    const avant = [grain.checked, aide.body.find('studio-lora-row')[0].find('studio-bar-value')[0]?.textContent];
    const { reponse } = await aide.proposer();
    assert.equal(aide.body.find('studio-lora-row')[0].find('studio-bar-value')[0].textContent, '1,20');
    aide.studio.decline();
    assert.equal(await reponse, 'deny');
    assert.deepEqual([aide.body.find('studio-lora-switch')[0].checked, aide.body.find('studio-lora-row')[0].find('studio-bar-value')[0]?.textContent], avant);
  } finally {
    aide.page.restore();
  }
});

test('ce que l’utilisateur change pendant la proposition reste après son refus', async () => {
  const aide = await avantRefus();
  try {
    const avant = garnir(aide),
      { reponse } = await aide.proposer();
    // Son format, et son image de fin ; l'image de début est encore celle de la proposition.
    chooseFormat(aide.body, '1:1');
    aide.poser('c', 'end_image-0');
    ecrire(aide.page, 'Un renard, la nuit');
    const choisi = aide.vu();
    aide.studio.decline();
    assert.equal(await reponse, 'deny');
    const apres = aide.vu();
    assert.deepEqual([apres.texte, apres.format, apres.taille], ['Un renard, la nuit', '1:1', choisi.taille]);
    aide.body.find('studio-enrich')[0].find('studio-link')[0].onclick();
    assert.equal(aide.page.prompt().value, 'mon texte');
    assert.deepEqual(apres.images, { 'start_image-0': '/a.png', 'end_image-0': '/c.png' });
    assert.deepEqual([apres.modele, apres.duree, apres.loras], [avant.modele, avant.duree, avant.loras]);
  } finally {
    aide.page.restore();
  }
});

test('au refus, une image d’avant dont la case est prise va dans une autre ; celle qui ne va pas avec les nouvelles ne revient pas', async () => {
  for (const [exclusive, avant, apres] of [
    [undefined, { a: 'reference-0' }, { 'reference-0': '/c.png', 'reference-1': '/a.png' }],
    [[['start_image', 'end_image'], ['reference']], { a: 'start_image-0' }, { 'reference-0': '/c.png' }],
  ]) {
    const aide = await avantRefus({ exclusive });
    try {
      for (const [id, place] of Object.entries(avant)) aide.poser(id, place);
      const { reponse } = await aide.proposer();
      // L'image de la proposition retirée, puis la sienne posée.
      aide.body.find('studio-slot-remove')[0].onclick();
      aide.poser('c', 'reference-0');
      aide.studio.decline();
      assert.equal(await reponse, 'deny');
      assert.deepEqual(aide.images(), apres);
    } finally {
      aide.page.restore();
    }
  }
});

test('deux propositions de suite, puis un refus : le Studio d’avant la première', async () => {
  const aide = await avantRefus();
  try {
    const avant = garnir(aide);
    for (const prompt of ['Un renard', 'Un renard sous la neige']) {
      const arret = new AbortController(),
        { reponse } = await aide.proposer({ plan: { ...aide.request.plan, prompt } }, arret.signal);
      assert.equal(aide.vu().modele, 'v');
      // La première laisse la place à la seconde, comme un réglage changé dans le Chat (demander.mjs).
      if (prompt === 'Un renard') {
        arret.abort();
        await assert.rejects(reponse);
      } else {
        aide.studio.decline();
        assert.equal(await reponse, 'deny');
      }
    }
    assert.deepEqual(aide.vu(), avant);
  } finally {
    aide.page.restore();
  }
});

test('une proposition acceptée, ici ou dans le Chat, garde ce qu’elle a mis ; rendue sans être faite puis refusée, le Studio d’avant revient', async () => {
  const { ACCEPTEE } = await import('../public/creation-mots.mjs');
  for (const ou of ['Studio', 'Chat']) {
    const aide = await avantRefus();
    try {
      const avant = garnir(aide),
        arret = new AbortController(),
        { reponse } = await aide.proposer({}, arret.signal),
        pose = aide.vu();
      if (ou === 'Studio') {
        await aide.body.find('studio-go')[0].onclick();
        assert.equal(await reponse, 'once');
        await aide.studio.settled({ record: null });
      } else {
        arret.abort(ACCEPTEE);
        await assert.rejects(async () => reponse, raison => raison === ACCEPTEE);
      }
      assert.deepEqual(aide.vu(), pose, ou);
      const encore = await aide.proposer({ askedAgain: true });
      aide.studio.decline();
      assert.equal(await encore.reponse, 'deny');
      assert.deepEqual(aide.vu(), avant, ou);
    } finally {
      aide.page.restore();
    }
  }
});

test('une image d’avant mise à la corbeille pendant la proposition ne revient pas, sans erreur', async () => {
  const aide = await avantRefus();
  try {
    garnir(aide);
    const { reponse } = await aide.proposer(),
      { runs } = aide.page;
    runs.splice(runs.findIndex(({ id }) => id === 'a'), 1);
    await aide.studio.remove({ id: 'a', conversationId: 'c1' });
    aide.studio.decline();
    assert.equal(await reponse, 'deny');
    assert.deepEqual(aide.images(), { 'end_image-0': '/b.png' });
    assert.equal(aide.body.find('studio-error').length, 0);
  } finally {
    aide.page.restore();
  }
});

test('la vidéo que l’utilisateur prolongeait revient quand la proposition est refusée', async () => {
  const { tools, runs } = continuing(),
    page = await studioPage(tools, {}, { runs });
  try {
    prolonger(page).onclick();
    const avant = prolonged(page.body);
    assert.equal(avant.length, 1);
    const { request } = proposalOf();
    request.workflowName = 'LTX 2.5';
    const reponse = page.studio.propose(request, new AbortController().signal);
    await settle();
    assert.deepEqual(prolonged(page.body), []);
    page.studio.decline();
    assert.equal(await reponse, 'deny');
    assert.deepEqual(prolonged(page.body), avant);
  } finally {
    page.restore();
  }
});

/** Le Studio, et un serveur qui rend une proposition revue avec ce qu'on lui change (tools/revise). */
const revue = async ({ routes = {}, prix = () => undefined, ...options } = {}) => {
  const envoyes = [],
    revoir = ({ edits }) => {
      envoyes.push(edits);
      const plan = structuredClone(aide.request.plan);
      if (edits.prompt) plan.prompt = edits.prompt;
      for (const [cle, valeur] of Object.entries(edits)) if (cle in plan.parameters) plan.parameters[cle] = valeur;
      return { requestId: 'q' + envoyes.length, approvalToken: 't' + envoyes.length, plan, ...(prix() ? { cloud: { accountName: 'Essai', priceLabel: prix() } } : {}) };
    },
    aide = await avantRefus({ ...options, routes: { 'tools/revise': revoir, ...routes } });
  return Object.assign(aide, { envoyes, revoir });
};
/** Le Studio et la demande du Chat, ensemble (demander.mjs) : chacun sa page. `presser` : un bouton, puis une ligne de son menu. */
const auChat = async (t, options) => {
  const { leBouton, poserPage } = await import('./fixtures/page.mjs'),
    corps = poserPage(t).corps,
    duChat = globalThis.document,
    { quiDemande } = await import('../public/chat/creations/demander.mjs'),
    aide = await revue(options),
    duStudio = globalThis.document,
    dits = [],
    ouvertures = [];
  t.after(() => aide.page.restore());
  let bloc = null;
  const poser = pose => {
    corps.replaceChildren(pose.element);
    bloc = pose;
    globalThis.document = duStudio;
  };
  const demande = () => {
    globalThis.document = duChat;
    return quiDemande({
      api: async (_route, corps) => ({ json: async () => aide.revoir(corps) }),
      studio: () => aide.studio,
      ouvrirLeStudio: async () => ouvertures.push(true),
      lancerSeul: async () => {},
      notice: texte => dits.push(texte),
    })({
      ou: { poser, changer: poser, retirer() {} },
      request: Object.assign(aide.request, {
        choix: [
          { cle: 'duree', mot: '8 s', liste: [{ mot: '8 s', choisi: true }, { mot: '5 s', change: { frames: 121 } }] },
          { cle: 'format', mot: '16:9', liste: [{ mot: '16:9', choisi: true }, { mot: '9:16', change: { width: 448, height: 768 } }] },
        ],
      }),
      signal: new AbortController().signal,
      redessiner: () => (globalThis.document = duChat),
      dansLeStudio: async () => {},
    });
  };
  return Object.assign(aide, {
    dits,
    ouvertures,
    demande,
    mots: () => bloc.element.querySelectorAll('.bouton').map(un => un.textContent),
    presser: async (...noms) => {
      for (const nom of noms) {
        const bouton = leBouton(bloc.element, nom);
        // (Un menu s'ouvre dans la page du Chat ; ses boutons parlent au Studio.)
        if (!bouton.classList.contains('bouton')) globalThis.document = duChat;
        bouton.onclick({});
        globalThis.document = duStudio;
      }
      for (let tour = 0; tour < 4; tour++) await settle();
    },
  });
};
/** Ce que l'utilisateur change au Studio, sans refuser. */
const retoucher = aide => {
  ecrire(aide.page, 'Un renard, la nuit');
  chooseFormat(aide.body, '1:1');
  const [grain] = aide.body.find('studio-lora-switch');
  grain.checked = false;
  grain.onchange();
  return aide.vu();
};

test('sans refus, ce que l’utilisateur a changé est créé, et reste à l’écran', async () => {
  const aide = await revue();
  try {
    garnir(aide);
    const { reponse } = await aide.proposer(),
      choisi = retoucher(aide);
    await aide.body.find('studio-go')[0].onclick();
    assert.equal(await reponse, 'once');
    const [parti] = aide.envoyes;
    assert.deepEqual([parti.prompt, parti.width, parti.height, parti.loras.grain.enabled], ['Un renard, la nuit', ...choisi.taille.split(' × ').map(Number), false]);
    assert.equal(parti.width, parti.height);
    await aide.studio.settled({ record: null });
    assert.deepEqual(aide.vu(), choisi);
  } finally {
    aide.page.restore();
  }
});

test('sans refus, une image changée : la création part avec elle, et elle reste à l’écran', async () => {
  const aide = await revue({ routes: { 'tools/action': () => ({ requestId: 'h', plan: { parameters: {} } }), 'tools/execute': () => ({ id: 'j', state: 'error', error: 'rien' }) } });
  try {
    garnir(aide);
    const { reponse } = await aide.proposer();
    retoucher(aide);
    aide.poser('c', 'start_image-0');
    const choisi = aide.vu();
    await aide.body.find('studio-go')[0].onclick();
    assert.equal(await reponse, 'deny');
    await settle();
    const { arguments: args } = aide.page.asked.findLast(([route]) => route === 'tools/action')[1];
    assert.deepEqual([args.prompt, args.start_image, args.workflow], ['Un renard, la nuit', { output: 'c' }, 'v']);
    assert.deepEqual(aide.vu(), choisi);
  } finally {
    aide.page.restore();
  }
});

test('un réglage changé dans le Chat garde ce que l’utilisateur a changé au Studio ; « Créer » du Chat le crée', async t => {
  const aide = await auChat(t);
  garnir(aide);
  const reponse = aide.demande();
  await settle();
  const pose = aide.vu(),
    choisi = retoucher(aide);
  await aide.presser('Durée : 8 s', '5 s');
  assert.deepEqual(aide.envoyes, [{ frames: 121 }]);
  assert.notEqual(aide.vu().duree, pose.duree);
  assert.deepEqual({ ...aide.vu(), duree: pose.duree }, { ...choisi, duree: pose.duree });
  await aide.presser('Créer');
  assert.equal(await reponse, 'creer');
  assert.deepEqual([aide.envoyes[1].prompt, aide.envoyes[1].width === aide.envoyes[1].height, 'frames' in aide.envoyes[1]], ['Un renard, la nuit', true, false]);
  assert.deepEqual([aide.request.plan.prompt, aide.request.plan.parameters.frames], ['Un renard, la nuit', 121]);
  assert.equal(aide.vu().texte, 'Un renard, la nuit');
});

test('un réglage changé dans le Chat : son image, son modèle et ses versions restent ; le format choisi dans le Chat l’emporte ; refusée, le Studio d’avant', async t => {
  const aide = await auChat(t);
  const avant = garnir(aide),
    reponse = aide.demande();
  await settle();
  chooseFormat(aide.body, '1:1');
  aide.poser('c', 'end_image-0');
  aide.modele('w');
  aide.essais(2);
  await aide.presser('Format : 16:9', '9:16');
  const vu = aide.vu();
  assert.deepEqual([vu.format, vu.modele, vu.essais, vu.images], ['9:16', 'w', '2', { 'start_image-0': '/p.png', 'end_image-0': '/c.png' }]);
  await aide.presser('Refuser');
  assert.equal(await reponse, 'refuser');
  assert.deepEqual([aide.vu().texte, aide.vu().images], [avant.texte, { 'start_image-0': '/a.png', 'end_image-0': '/c.png' }]);
});

test('un réglage changé dans le Chat, rien au Studio, puis un refus : le Studio d’avant la première', async t => {
  const aide = await auChat(t),
    avant = garnir(aide),
    reponse = aide.demande();
  await settle();
  await aide.presser('Durée : 8 s', '5 s');
  await aide.presser('Refuser');
  assert.equal(await reponse, 'refuser');
  assert.deepEqual(aide.vu(), avant);
});

test('« Créer » du Chat : une image changée au Studio part avec la création ; sans texte, rien ne part et il dit pourquoi', async t => {
  const aide = await auChat(t, { routes: { 'tools/action': () => ({ requestId: 'h', plan: { parameters: {} } }), 'tools/execute': () => ({ id: 'j', state: 'error', error: 'rien' }) } });
  garnir(aide);
  const reponse = aide.demande();
  await settle();
  aide.poser('c', 'start_image-0');
  ecrire(aide.page, '');
  await aide.presser('Créer');
  assert.equal(aide.dits.length, 1);
  assert.equal(aide.studio.proposing(), true);
  ecrire(aide.page, 'Un renard, la nuit');
  await aide.presser('Créer');
  assert.equal(await reponse, 'refuser');
  await settle();
  const { arguments: args } = aide.page.asked.findLast(([route]) => route === 'tools/action')[1];
  assert.deepEqual([args.prompt, args.start_image], ['Un renard, la nuit', { output: 'c' }]);
});

test('payante, changée au Studio : « Créer » du Chat ne part pas à un autre prix que le sien', async t => {
  let prix = '0,42 $';
  const aide = await auChat(t, { prix: () => prix });
  aide.request.cloud = { accountName: 'Essai', priceLabel: prix };
  const reponse = aide.demande();
  await settle();
  ecrire(aide.page, 'Un renard, la nuit');
  prix = '0,84 $';
  await aide.presser('Créer · 0,42 $');
  assert.equal(aide.studio.proposing(), true);
  assert.equal(aide.mots()[0], 'Créer · 0,84 $');
  assert.equal(aide.vu().texte, 'Un renard, la nuit');
  await aide.presser('Créer · 0,84 $');
  assert.equal(await reponse, 'creer');
  assert.equal(aide.request.plan.prompt, 'Un renard, la nuit');
});

test('payante, une image changée au Studio : « Créer » du Chat ouvre le Studio, rien ne part', async t => {
  const aide = await auChat(t);
  aide.request.cloud = { accountName: 'Essai', priceLabel: '0,42 $' };
  aide.demande();
  await settle();
  aide.poser('c', 'start_image-0');
  await aide.presser('Créer · 0,42 $');
  assert.deepEqual([aide.ouvertures.length, aide.dits.length, aide.studio.proposing(), aide.envoyes], [1, 1, true, []]);
  assert.equal(aide.page.asked.some(([route]) => route === 'tools/action'), false);
  aide.studio.decline();
});

test('rendue par le serveur, puis acceptée de nouveau : le texte changé la première fois part encore', async () => {
  const aide = await revue();
  try {
    const { reponse } = await aide.proposer();
    ecrire(aide.page, 'Un renard, la nuit');
    await aide.body.find('studio-go')[0].onclick();
    assert.equal(await reponse, 'once');
    const encore = await aide.proposer({ askedAgain: true });
    assert.equal(aide.vu().texte, 'Un renard, la nuit');
    await aide.body.find('studio-go')[0].onclick();
    assert.equal(await encore.reponse, 'once');
    assert.equal(aide.request.plan.prompt, 'Un renard, la nuit');
    assert.equal(aide.envoyes.length, 1);
  } finally {
    aide.page.restore();
  }
});

test('refusée, au Studio ou d’une autre page, le mode d’avant revient avec la vidéo prolongée ; pas si l’utilisateur en a changé', async () => {
  const image = {
    requestId: 'i', approvalToken: 't', tool: 'create_image', mediaType: 'image', workflowName: 'Krea 2',
    resolution: { width: 1024, height: 1024 },
    call: { id: 'call', type: 'function', function: { name: 'create_image', arguments: '{}' } },
    plan: { prompt: 'un phare', parameters: { prompt: 'un phare', width: 1024, height: 1024 }, editable: { prompt: true, parameters: [] }, references: [] },
  };
  for (const cas of ['simple', 'arrêtée', 'il a changé de mode', 'hors du Studio']) {
    const { tools, runs } = continuing(),
      page = await studioPage(tools, {}, { runs });
    try {
      prolonger(page).onclick();
      const avant = prolonged(page.body),
        arret = new AbortController(),
        reponse = page.studio.propose(structuredClone(image), arret.signal);
      await settle();
      assert.equal(page.body.dataset.mode, 'image');
      if (cas === 'il a changé de mode') {
        page.mode('video');
        page.mode('image');
      }
      if (cas === 'hors du Studio') globalThis.document.body.dataset.view = 'library';
      if (cas === 'arrêtée') {
        arret.abort();
        await assert.rejects(reponse);
      } else {
        page.studio.decline();
        assert.equal(await reponse, 'deny');
      }
      const revient = cas !== 'il a changé de mode';
      assert.deepEqual([page.body.dataset.mode, prolonged(page.body)], revient ? ['video', avant] : ['image', []], cas);
    } finally {
      page.restore();
    }
  }
});

// ------------------------------------------------------------------ ce que l'utilisateur prépare ne change pas en silence
/** Krea 2, Clip, sa suite : `film`, une vidéo de la conversation, et `phare`, une image. */
const outilsDeSuite = () => {
    const outils = lookModels(),
      [clip] = outils.create_video;
    return { ...outils, extend_video: [{ ...clip, verb: 'extend_video', roles: { source: { count: 1, media: ['video'], required: true } } }] };
  },
  prisesDeSuite = () => [
    { id: 'film', conversationId: 'c1', mediaType: 'video', provider: 'native', workflowId: 'v', prompt: 'la mer', parameters: { width: 768, height: 448, replay_args: { workflow_id: 'v' } }, outputs: [{ take: 2, originalUrl: '/film.mp4', thumbUrl: '/film.jpg' }] },
    { id: 'phare', conversationId: 'c1', mediaType: 'image', provider: 'native', workflowId: 'k', prompt: 'un phare', parameters: { width: 1024, height: 1024, replay_args: { workflow_id: 'k' } }, outputs: [{ take: 1, originalUrl: '/phare.png' }] },
  ],
  refaite = route => (route === 'tools/remake' ? body => ({ requestId: 'r1', approvalToken: 'a', plan: { parameters: {} }, asked: { name: 'create_image', arguments: { prompt: body.id } } }) : undefined),
  /** Le mot des cases remplies : « À prolonger » quand une vidéo se prolonge. */
  casesDites = ({ body }) => body.find('studio-prolong').map(piece => piece.find('studio-piece-word')[0].textContent);

test('une vidéo qu’on prolonge reste celle qu’on prolonge quand une création qu’on n’a pas demandée d’ici finit', async () => {
  // « Refaire » d'une autre prise, puis un plan que le serveur fait (Relancer, une page rechargée).
  let element = null;
  const page = await queueStudio({ tools: outilsDeSuite(), runs: prisesDeSuite(), extra: { unknown: () => element, project: () => 'inbox' } }, refaite);
  try {
    takeMenuOf(page, 'film').entry('Prolonger').onclick();
    page.type('puis la tempête');
    assert.deepEqual(casesDites(page), ['À prolonger']);
    takeMenuOf(page, 'phare').entry('Refaire').onclick();
    await until(() => page.takes.length === 1);
    page.finish();
    await until(() => page.label() === 'Créer');
    assert.deepEqual([casesDites(page), page.prompt().value], [['À prolonger'], 'puis la tempête']);
    element = { id: 'e1', etat: 'encours', media: 'video', projet: 'inbox', conversationId: 'c1', prompt: 'un plan' };
    page.studio.fileChanged();
    element = null;
    await until(() => page.takes.length === 2);
    page.finish({ made: true });
    await until(() => page.label() === 'Créer');
    assert.deepEqual(casesDites(page), ['À prolonger']);
    page.press();
    await until(() => page.takes.length === 3);
    assert.deepEqual([page.takes[2].verb, page.takes[2].args.source], ['extend_video', { output: 'film' }]);
  } finally {
    page.restore();
  }
});

test('« Revenir » rend toujours les réglages d’avant, une création qu’on n’a pas demandée d’ici finie entre-temps', async () => {
  const page = await queueStudio({ tools: outilsDeSuite(), runs: prisesDeSuite() }, refaite);
  try {
    page.mode('image');
    page.type('mon brouillon');
    page.studio.show(page.runs.find(run => run.id === 'phare'));
    assert.equal(page.prompt().value, 'un phare');
    takeMenuOf(page, 'phare').entry('Refaire').onclick();
    await until(() => page.takes.length === 1);
    page.finish();
    await until(() => page.label() === 'Créer');
    page.body.find('studio-look-back')[0].onclick();
    assert.equal(page.prompt().value, 'mon brouillon');
  } finally {
    page.restore();
  }
});

test('« Modifier » une création ratée, puis « Revenir » : une prise du Chat arrive ensuite, le Studio la montre', async () => {
  const page = await queueStudio({ runs: prisesDeSuite() });
  try {
    page.type('trop grand');
    page.press();
    await until(() => page.takes.length === 1);
    page.finish({ error: 'Mémoire vidéo insuffisante.' });
    await until(() => page.label() === 'Créer');
    page.studio.reprise.faire(page.file.elements()[0]);
    page.body.find('studio-look-back')[0].onclick();
    page.runs.unshift({ id: 'chat', conversationId: 'c1', workflowId: 'k', prompt: 'un lièvre', parameters: { width: 1024, height: 1024 }, outputs: [{ take: 3, originalUrl: '/chat.png' }] });
    page.studio.invalidate();
    await page.studio.open();
    assert.equal(page.body.find('studio-frame-result')[0].src, '/chat.png');
  } finally {
    page.restore();
  }
});

/** Un Studio dont la bobine a une prise à créer, « Il lève les yeux. », réglée dans le panneau. */
async function plaqueDeLaBobine({ plans, ...options } = {}) {
  const stored = {
      schemaVersion: 1, id: 'm1', name: 'Film', format: '16:9', width: 1344, height: 768, fps: 24, sounds: [],
      plans: plans ?? [{ id: 'a', kind: 'video', todo: { prompt: 'Il lève les yeux.' }, from: 0, to: 5, frame: 'fit', volume: 1 }],
      createdAt: '2026-12-24T03:00:00.000Z',
      updatedAt: '2026-12-24T03:00:00.000Z',
    },
    garde = [];
  const page = await queueStudio({ tools: outilsDeSuite(), video: ltxBobine(), runs: prisesDeSuite(), ...options }, route =>
    route === 'montages/save'
      ? body => (garde.push(body.montage), { ...body.montage, createdAt: 'a', updatedAt: 'b' })
      : /^montages\/m1$/.test(route)
        ? () => stored
        : /^montages$/.test(route)
          ? () => ({ montages: [{ id: 'm1', name: 'Film' }] })
          : undefined,
  );
  const desk = page.studio.bobine().desk();
  await until(() => desk.find('montage-piece').length === 1);
  return {
    ...page,
    garde,
    regler: async () => {
      desk.find('montage-piece')[0].onclick({ detail: 1 });
      await until(() => page.body.find('studio-reel-link').length === 1);
    },
    texte: () => page.studio.bobine().element('a').prompt,
  };
}

test('« Modifier » une création ratée pendant qu’une prise de la bobine est dans le panneau : cette prise garde son texte', async () => {
  const page = await plaqueDeLaBobine();
  try {
    page.mode('video');
    page.type('une vidéo trop longue');
    page.press();
    await until(() => page.takes.length === 1);
    page.finish({ error: 'Mémoire vidéo insuffisante.' });
    await until(() => page.label() === 'Créer');
    page.type('mon brouillon');
    await page.regler();
    page.studio.reprise.faire(page.file.elements()[0]);
    assert.deepEqual([page.prompt().value, page.body.find('studio-reel-link').length], ['une vidéo trop longue', 0]);
    await new Promise(resolve => setTimeout(resolve, 350));
    assert.equal(page.texte(), 'Il lève les yeux.');
    page.body.find('studio-look-back')[0].onclick();
    assert.equal(page.prompt().value, 'mon brouillon');
  } finally {
    page.restore();
  }
});

test('Moodix redémarre pendant qu’une prise de la bobine est dans le panneau : ce qui était écrit dans Vidéo revient, pas elle', async () => {
  const page = await plaqueDeLaBobine();
  try {
    page.mode('video');
    page.type('mon brouillon');
    page.mode('image');
    await page.regler();
    const garde = JSON.parse(JSON.stringify(page.studio.garder())),
      [, gardee] = garde.laisses.find(([cle]) => cle === 'c1');
    assert.deepEqual([gardee.mode, gardee.drafts.video.prompt], ['image', 'mon brouillon']);
    // Et la prise reste réglée dans le panneau : garder ne change rien à l'écran.
    assert.equal(page.prompt().value, 'Il lève les yeux.');
  } finally {
    page.restore();
  }
});

test('une prise mise à la corbeille ne revient pas avec « Revenir », ni quand la prise de la bobine quitte le panneau', async () => {
  const page = await plaqueDeLaBobine();
  try {
    takeMenuOf(page, 'film').entry('Prolonger').onclick();
    page.studio.show(page.runs.find(run => run.id === 'phare'));
    await page.studio.remove(page.runs.find(run => run.id === 'film'));
    page.body.find('studio-look-back')[0].onclick();
    assert.deepEqual(casesDites(page), []);
    page.runs.push(...prisesDeSuite().filter(run => run.id === 'film'));
    await page.studio.open();
    takeMenuOf(page, 'film').entry('Prolonger').onclick();
    await page.regler();
    await page.studio.remove(page.runs.find(run => run.id === 'film'));
    page.body.find('studio-reel-link').at(0);
    page.mode('image');
    page.mode('video');
    assert.deepEqual(casesDites(page), []);
  } finally {
    page.restore();
  }
});

test('le menu d’une prise pendant une création : ce qui en ferait une autre est grisé, et dit pourquoi', async () => {
  const page = await queueStudio({ tools: outilsDeSuite(), runs: prisesDeSuite() });
  const etats = (id, mots) => mots.map(mot => {
      const entree = takeMenuOf(page, id).entry(mot);
      return [mot, entree.attributes['aria-disabled'] ?? null, /Attendez la fin de la génération en cours\./.test(entree.dataset.tip)];
    });
  try {
    const video = ['Prolonger'],
      image = ['Modifier', 'Animer'];
    assert.deepEqual([...etats('film', video), ...etats('phare', image)], [...video, ...image].map(mot => [mot, null, false]));
    page.type('un phare');
    page.press();
    await until(() => page.takes.length === 1);
    assert.deepEqual([...etats('film', video), ...etats('phare', image)], [...video, ...image].map(mot => [mot, 'true', true]));
    // « Ouvrir » et « Supprimer » ne font aucune prise.
    assert.equal(takeMenuOf(page, 'phare').entry('Ouvrir').attributes['aria-disabled'], undefined);
  } finally {
    page.restore();
  }
});

test('« Animer » garde le modèle choisi dans Vidéo quand il part d’une image', async () => {
  const wan = { ...wanStudio(), id: 'wan2', name: 'Wan 2.2 Caméra' };
  const page = await studioPage({ create_image: lookModels().create_image, create_video: [wanStudio(), wan] }, { 'tools/actions': () => ({ animate: ['image'] }) }, { runs: prisesDeSuite() });
  try {
    page.mode('video');
    const choix = () => page.body.find('studio-model-pick')[0];
    choix().value = 'wan2';
    choix().onchange();
    page.mode('image');
    takeMenuOf(page, 'phare').entry('Animer').onclick();
    assert.deepEqual([page.body.dataset.mode, choix().value], ['video', 'wan2']);
  } finally {
    page.restore();
  }
});

test('une prise arrivée d’ailleurs ne défait pas la suite qu’on prépare, et ne change pas la page', async () => {
  const page = await queueStudio({ tools: outilsDeSuite(), runs: prisesDeSuite() }),
    vue = globalThis.document.body.dataset.view;
  try {
    takeMenuOf(page, 'film').entry('Prolonger').onclick();
    page.runs.unshift({ id: 'autre', conversationId: 'c1', workflowId: 'k', prompt: 'un lièvre', parameters: { width: 1024, height: 1024 }, outputs: [{ take: 3, originalUrl: '/autre.png' }] });
    globalThis.document.body.dataset.view = 'studio';
    page.studio.arrivees();
    await settle();
    assert.deepEqual([page.body.dataset.mode, casesDites(page)], ['video', ['À prolonger']]);
  } finally {
    globalThis.document.body.dataset.view = vue;
    page.restore();
  }
});

test('« Prolonger » du menu d’une prise pendant qu’une prise de la bobine est dans le panneau : elle le quitte, sans rien perdre', async () => {
  const page = await plaqueDeLaBobine();
  try {
    await page.regler();
    takeMenuOf(page, 'film').entry('Prolonger').onclick();
    assert.deepEqual([page.body.find('studio-reel-link').length, casesDites(page)], [0, ['À prolonger']]);
    page.type('puis la tempête');
    await new Promise(resolve => setTimeout(resolve, 350));
    assert.equal(page.texte(), 'Il lève les yeux.');
  } finally {
    page.restore();
  }
});

test('« Revenir » rend aussi la page « Agrandir » d’avant', async () => {
  const outils = { ...lookModels(), upscale: [{ id: 'u', name: 'SeedVR2', verb: 'upscale', media: 'image', roles: { source: { count: 1, media: ['image'], required: true } }, settings: [], finish: { factor: 2 } }] },
    page = await queueStudio({ tools: outils, runs: prisesDeSuite() }, route => (route === 'tools/actions' ? () => ({ upscale: ['image'] }) : undefined));
  const cas = () => page.body.find('studio-finish').length;
  try {
    page.studio.finish(page.runs.find(run => run.id === 'phare'), 'upscale');
    assert.equal(cas(), 1);
    page.studio.show(page.runs.find(run => run.id === 'film'));
    assert.equal(cas(), 0);
    page.body.find('studio-look-back')[0].onclick();
    assert.equal(cas(), 1);
  } finally {
    page.restore();
  }
});

test('une action pressée sur la bobine, puis sa page quittée : une autre création de la même image n’y remplace rien', async () => {
  const angle = { id: 'q', name: 'Qwen Image Edit', camera: 'turn', roles: { source: { count: 1, media: ['image'] } }, limits: sizes, direct: true, size: { width: 1024, height: 1024 }, settings: [] },
    outils = { ...outilsDeSuite(), create_image: [...lookModels().create_image, angle] },
    plans = [{ id: 'p', kind: 'image', source: { conversationId: 'c1', runId: 'phare', output: 0 }, from: 0, to: 3, frame: 'fit', volume: 1 }];
  /** Le Studio, la bobine à l'écran sur l'image du phare, « Changer d'angle » pressé là. */
  const presse = async suite => {
    const page = await plaqueDeLaBobine({ tools: outils, plans });
    page.runs.find(run => run.id === 'phare').outputs[0].take = 7;
    try {
      page.studio.lookAtBobine();
      const geste = () => page.studio.bobine().desk().find('output-action-reangle')[0];
      await until(() => geste());
      geste().onclick();
      assert.equal(page.body.dataset.mode, 'image');
      suite(page);
      await until(() => page.takes.length === 1);
      page.finish();
      page.runs[0].parameters = { references: [{ role: 'source_image', output_id: 'phare' }] };
      await until(() => page.label() === 'Créer');
      await settle();
      return page.studio.bobine().desk().find('montage-piece').map(piece => piece.children[0].textContent);
    } finally {
      page.restore();
    }
  };
  // Demandé là : l'image vue d'un autre angle prend la place de la première.
  assert.deepEqual(await presse(page => void (page.type('de côté'), page.press())), ['Prise 1']);
  // Quitté pour Vidéo, la même image en « Début » : la vidéo est une prise à part.
  assert.deepEqual(
    await presse(page => {
      page.mode('video');
      const debut = page.body.find('studio-slot').find(tile => tile.dataset.slot === 'start_image-0');
      priseOf(page, 'phare').ondragstart({ dataTransfer: { setData() {} } });
      debut.ondrop({ preventDefault() {}, stopPropagation() {}, dataTransfer: { files: [], setData() {} } });
      page.type('la mer monte');
      page.press();
    }),
    ['Prise 7'],
  );
});

test('un fichier déposé sur la scène, une création lancée pendant qu’il se copie : pourquoi il n’est pas montré est dit', async () => {
  let copie = null;
  const page = await queueStudio({ importFiles: () => new Promise(fini => (copie = fini)) });
  try {
    page.type('un phare');
    page.body.find('studio-stage')[0].ondrop({ preventDefault() {}, dataTransfer: { types: ['Files'], files: [{ name: 'photo.png', type: 'image/png' }] } });
    await until(() => copie);
    page.press();
    await until(() => page.takes.length === 1);
    copie([{ id: 'r1', label: '#ref1', name: 'photo.png', previewUrl: '/photo.png', width: 10, height: 10 }]);
    await settle();
    assert.equal(page.notices.at(-1), 'Une création est en cours : attendez sa fin pour en regarder une autre.');
  } finally {
    page.restore();
  }
});
