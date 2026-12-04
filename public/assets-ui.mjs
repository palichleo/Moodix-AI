import { comparedSource, imageCompare, loadSource } from './image-compare.mjs';
import { prepareResource } from './resource-preparation.mjs';
import { dismissSettingsOnOutsideClick } from './settings-controls.mjs';
import { formatOf } from './formats.mjs';
import { setupTakePlayer } from './take-player.mjs';
import { generationTime, takeTime } from './generation-time.mjs';
import { takeSeconds } from './take-length.mjs';
import { cameraLabel, cameraOf, cameraSentence } from './camera.mjs';
import { orbitLabel, orbitOf } from './camera-orbit.mjs';
import { LAYOUT_NAMES, layoutCaption, layoutOf } from './layout-boxes.mjs';
import { takeBoxes, takeEye } from './take-eye.mjs';
import { mountViewer } from './object-viewer.mjs';
import { detailWord, objectPicture } from './objects.mjs';
import { tintOf } from './thumbnails.mjs';

const NBSP = String.fromCharCode(0xa0);
/** (0.6.477, B33) A box of a take in « Plus de détails »: the words of a text box between « », then its description. */
const boxLine = item =>
  [item.label === 'text' && item.text ? `«${NBSP}${item.text}${NBSP}»` : '', item.caption].filter(Boolean).join(' · ');

/**
 * The references and the large view of a creation. No panel any more (0.5.106): a reference is
 * kept as it comes, from a case of the Studio or the message box of a chat, in the project of the
 * conversation (« #ref1 », « #ref2 »… there); the model knows those of its project.
 */
export function setupAssets({
  api,
  state,
  node,
  notice,
  onChange = () => {},
  onBusy = () => {},
  prepare = prepareResource,
  // Where a take was made (« test / Renard en pull bleu ») and how to open it; null when unknown.
  describe = () => null,
  // The actions of a take, as in the conversation (output-actions.mjs), at the foot of its panel.
  takeActions = null,
}) {
  const $ = id => document.getElementById(id);
  let items = [],
    working = 0,
    locked = false,
    refreshVersion = 0,
    viewController,
    viewVersion = 0,
    objectURL,
    comparison = null,
    // (0.6.477) The eye of a take made with boxes (take-eye.mjs), and what follows the size of its stage.
    eyeOver = null,
    eyeWatch = null,
    // (0.6.528) The viewer of an object in 3D shown (object-viewer.mjs).
    viewer = null,
    ready = false,
    activity = Promise.resolve();
  const size = value => (value >= 1024 ** 2 ? (value / 1024 ** 2).toFixed(1) + ' Mo' : Math.ceil(value / 1024) + ' Ko');
  const duration = value =>
    value >= 60
      ? Math.floor(value / 60) + ':' + String(Math.floor(value % 60)).padStart(2, '0')
      : (Math.round(value * 100) / 100).toFixed(2).padStart(5, '0') + ' S';
  function sync() {
    const changed = state.resourceWorking !== working > 0;
    state.resourceWorking = working > 0;
    if (ready && changed) onBusy();
  }
  /** Every reference, of every project (a message shows those it names, wherever it now is). */
  async function refresh() {
    const version = ++refreshVersion,
      result = await (await api('resources')).json();
    if (version !== refreshVersion) return;
    items = result.resources;
  }
  /** Keeps files as references of `project` and returns them, in their order (those kept). */
  async function importFiles(files, { project = 'inbox' } = {}) {
    const imported = [];
    if (working || locked || !files.length) return imported;
    let done;
    activity = new Promise(resolve => {
      done = resolve;
    });
    working++;
    sync();
    try {
      for (const file of files) {
        let uploaded;
        try {
          const prepared = await prepare(file);
          uploaded = await (
            await api('resources/upload', file, {
              raw: true,
              headers: {
                'Content-Type': prepared.mime,
                'X-Resource-Name': encodeURIComponent(file.name),
                'X-Resource-Project': project,
              },
            })
          ).json();
          // The same file already kept in this project: that reference, as it is.
          const resource = uploaded.existing
            ? uploaded
            : await (await api('resources/update', { id: uploaded.id, patch: { prepared } })).json();
          items = [...items.filter(item => item.id !== resource.id), resource];
          imported.push(resource);
        } catch (error) {
          if (uploaded && !uploaded.existing) await api('resources/delete', { id: uploaded.id }).catch(() => {});
          notice(`${file.name} : ${error.message}`);
        }
      }
    } finally {
      working--;
      sync();
      onChange();
      done();
    }
    return imported;
  }

  // The player of a take opened: none of the browser's controls (take-player.mjs).
  const player = setupTakePlayer({ host: $('take-player'), node });
  /**
   * (0.6.598) The originals of the takes opened, the last ones (‹ › back to one: not read again), each with its picture
   * decoded apart, until the window closes: { blob, url, decoded }.
   */
  const originals = new Map(),
    ORIGINALS = 4;
  function remember(key, kept) {
    originals.delete(key);
    originals.set(key, kept);
    for (const [old, gone] of originals) {
      if (originals.size <= ORIGINALS) break;
      originals.delete(old);
      URL.revokeObjectURL(gone.url);
    }
  }
  function forget() {
    for (const kept of originals.values()) URL.revokeObjectURL(kept.url);
    originals.clear();
    nearby = [];
    conversationsRead.clear();
  }
  /**
   * (0.6.610) The takes of a conversation, read once while the window is open: the pieces of a take (its start image,
   * its subjects…) that are not among those shown, by their picture and their number.
   */
  const conversationsRead = new Map();
  function takesOf(conversationId) {
    if (!conversationsRead.has(conversationId))
      conversationsRead.set(
        conversationId,
        Promise.resolve()
          .then(() => api(`gallery/${encodeURIComponent(conversationId)}?images=0`))
          .then(response => response.json())
          .then(result => (Array.isArray(result?.runs) ? result.runs : []))
          .catch(() => []),
      );
    return conversationsRead.get(conversationId);
  }
  // (0.6.598) The thumbnails of the takes beside the one shown, read ahead for ‹ › to show them at once.
  let nearby = [];
  /**
   * (0.6.598) Its window opening: the page behind it blurs for 0.24 s (moodix.css, « mise au point »). Its original is
   * put in after it, the browser then free to draw it; at once with fewer animations, in the light theme (no blur),
   * or in a page that does not lay out.
   */
  const OPENING = 240;
  let openedAt = 0;
  function opened() {
    const calm =
      !globalThis.matchMedia ||
      matchMedia('(prefers-reduced-motion: reduce)').matches ||
      document.documentElement?.dataset?.theme === 'light';
    const left = calm ? 0 : openedAt + OPENING - performance.now();
    return left > 0 ? new Promise(resolve => setTimeout(resolve, left)) : Promise.resolve();
  }
  /**
   * (0.6.598) What the stage shows while the original comes: `still` (its thumbnail, its picture of the chat) as its
   * own picture, else the gradient of `colors` (thumbnails.mjs, tintOf), or of its kind, under the grain.
   */
  function paintStill(still, colors, media) {
    const stage = $('media-stage');
    stage.classList.toggle('is-video', media === 'video');
    if (still) {
      stage.style.setProperty?.('--media-still', `url("${String(still).replace(/["\\\n]/g, encodeURIComponent)}")`);
      stage.classList.add('has-still');
      return;
    }
    stage.classList.add('is-tinted');
    const four = tintOf(colors);
    for (const [at, color] of (four ?? []).entries()) stage.style.setProperty?.('--tint-' + (at + 1), color);
  }
  function cleanStill() {
    const stage = $('media-stage');
    stage.classList.remove('has-still', 'is-tinted', 'is-video');
    for (const name of ['--media-still', '--tint-1', '--tint-2', '--tint-3', '--tint-4'])
      stage.style.removeProperty?.(name);
    $('original-image').classList.remove('is-coming');
  }
  function cleanViewer() {
    player.detach();
    $('media-download').onclick = null;
    viewVersion++;
    viewController?.abort();
    $('original-video').onloadedmetadata = null;
    $('original-video').onerror = null;
    $('original-video').removeAttribute('poster');
    $('original-video').classList.remove('is-audio');
    $('original-video').pause();
    $('original-video').removeAttribute('src');
    $('original-video').load();
    $('original-image').removeAttribute('src');
    $('original-image').onload = null;
    cleanStill();
    if (comparison) {
      comparison.dispose();
      comparison = null;
      $('original-frame').style.removeProperty('--compare-ratio');
    }
    // (0.6.598) Its address is that of the original kept (`originals`): given up when the window closes.
    objectURL = null;
    eyeOver?.element.remove?.();
    eyeOver = null;
    // (0.6.528) An object in 3D: its viewer goes, its canvas and what WebGL held with it.
    viewer?.close();
    viewer = null;
    $('media-stage').querySelector?.('.media-object')?.remove();
    $('media-stage').classList?.remove('is-object');
  }
  $('original-close').onclick = () => $('original-dialog').close();
  $('original-dialog').addEventListener('close', cleanViewer);
  $('original-dialog').addEventListener('close', forget);
  // Beside the take and its panel closes it, in the margins of its window too: the window keeps its
  // width (1180 px), a narrow take (9:16) leaves wide empty margins in it (17/11). Not the take, its
  // panel nor the arrows.
  // Where ‹ and › stand, shown or not, a few pixels more around. › clicked up to the last take is
  // hidden under the pointer: the next click at the same place, on the window itself, closed the take.
  // Read from the arrows themselves while they are shown (`stood`: how far each reaches from its
  // side of the window, how far above and under the middle of its height), so that a change of
  // moodix.css is followed; until one was measured, what « .media-step » says there: 40 px wide
  // and high, 4 px from a side of the window, at the middle of its height.
  const ARROWS = ['media-prev', 'media-next'],
    AROUND = 4,
    stood = {};
  function noteArrows() {
    const box = $('original-dialog').getBoundingClientRect(),
      middle = (box.top + box.bottom) / 2;
    ARROWS.forEach((id, right) => {
      const rect = $(id).hidden ? null : $(id).getBoundingClientRect?.();
      // (Laid out only: an arrow of a window not shown yet has no size.)
      if (rect?.width > 0 && rect.height > 0)
        stood[id] = { reach: right ? box.right - rect.left : rect.right - box.left, above: middle - rect.top, below: rect.bottom - middle };
    });
    return { box, middle };
  }
  const onArrow = event => {
    const { box, middle } = noteArrows(),
      x = event?.clientX,
      y = event?.clientY;
    if (!(x >= box.left && x <= box.right)) return false;
    return ARROWS.some((id, right) => {
      const { reach, above, below } = stood[id] ?? { reach: 44, above: 20, below: 20 };
      return (right ? box.right - x : x - box.left) <= reach + AROUND && y >= middle - above - AROUND && y <= middle + below + AROUND;
    });
  };
  dismissSettingsOnOutsideClick($('original-dialog'), undefined, {
    empty: (target, event) =>
      (target === $('original-dialog') || Boolean(target?.classList?.contains('media-details-layout'))) && !onArrow(event),
  });
  // ‹ › and the arrows of the keyboard go from one take to the next of what was shown.
  let around = null,
    shownTake = null;
  /** Where a take is among those shown: by itself once moved to, by what opened it the first time. */
  const placeOf = (list, record) => (list.includes(record) ? list.indexOf(record) : (around?.at?.() ?? -1));
  function step(by) {
    const list = around?.list?.() ?? [],
      at = placeOf(list, shownTake),
      next = list[at + by];
    // (0.6.596) A take of a batch shown by itself (the Archives): its own picture, not the first of its run.
    if (next) void viewOutput(next, next.outputIndex ?? 0, undefined, around);
  }
  $('media-prev').onclick = () => step(-1);
  $('media-next').onclick = () => step(1);
  $('original-dialog').addEventListener('keydown', event => {
    // The space plays the clip or the sound shown, or pauses it, the window itself in hand (0.6.97).
    if (event.key === ' ' && event.target === $('original-dialog') && player.toggle()) return void event.preventDefault();
    const typing = /^(INPUT|TEXTAREA|SELECT|VIDEO)$/.test(event.target?.tagName ?? '');
    if (typing || !around) return;
    if (event.key === 'ArrowLeft') step(-1);
    else if (event.key === 'ArrowRight') step(1);
  });
  $('media-copy').onclick = () => {
    const text = $('media-prompt').textContent;
    if (text) void navigator.clipboard?.writeText(text).then(() => notice('Prompt copié.'), () => {});
  };
  // The prompt of a take opened takes the room its panel leaves it (17/11): cut, it fades into a
  // blur at its foot, where a round arrow shows it whole (the panel then scrolls, its actions
  // staying at its foot); the arrow, turned up, folds it again. Measured again when the panel
  // changes size: the window resized, « Plus de détails » opened.
  let promptOpen = false,
    promptWatch = null;
  function fitPrompt() {
    const row = $('media-prompt-row'),
      prompt = $('media-prompt'),
      more = $('media-prompt-more'),
      full = prompt.scrollHeight || 0;
    row.classList.toggle('is-open', promptOpen);
    // Its whole height, for a short prompt to keep it (moodix.css: three lines at least otherwise).
    row.style?.setProperty?.('--prompt-height', full + 'px');
    // The panel as tall as its prompt asks, up to its limit (moodix.css: 80dvh). Its height is
    // otherwise that of the picture beside it: next to a wide clip, room was left unused under the
    // window while the prompt kept three lines.
    const panel = row.parentElement;
    if (panel?.style) {
      panel.style.minHeight = '';
      const natural =
        panel.scrollHeight - row.offsetHeight + (promptOpen ? row.offsetHeight : full) + (panel.offsetHeight - panel.clientHeight);
      if (natural > 0) panel.style.minHeight = `min(80dvh, ${Math.ceil(natural)}px)`;
    }
    const cut = !promptOpen && full > (row.clientHeight || 0) + 1;
    row.classList.toggle('is-cut', cut);
    more.hidden = !(cut || promptOpen);
    const said = promptOpen ? 'Replier le prompt' : 'Voir tout le prompt';
    more.title = said;
    more.setAttribute('aria-label', said);
    more.setAttribute('aria-expanded', String(promptOpen));
  }
  $('media-prompt-more').onclick = () => {
    promptOpen = !promptOpen;
    fitPrompt();
    // Folded again: the panel back at its head, where the prompt is.
    const panel = $('media-prompt-row').parentElement;
    if (!promptOpen && panel) panel.scrollTop = 0;
  };
  /**
   * A line of its settings (Modèle, Format…), or of « Plus de détails » (`more`). (0.6.610) A value on one line
   * (`one`: every line of the settings, a name of file in « Plus de détails »): cut by « … » when it is longer than
   * the panel, whole in its bubble. The panel never grows wider, nothing goes past its side.
   */
  function row(label, value, { more = false, one = !more } = {}) {
    const said = value === undefined || value === null ? 'Non disponible' : String(value),
      title = node('dt', '', label),
      content = node('dd', one ? 'is-value' : '', said);
    if (one) content.title = said;
    $(more ? 'media-more-list' : 'media-metadata').append(title, content);
    return content;
  }
  /** A creation, its name for screen readers only: its file is in « Fichier ». */
  function begin(name) {
    cleanViewer();
    $('original-name').textContent = name;
    $('original-name').classList.add('sr-only');
    $('media-metadata').replaceChildren();
    $('media-more-list').replaceChildren();
    $('media-error').textContent = '';
    $('original-image').hidden = true;
    $('original-video').hidden = true;
    $('media-download').disabled = false;
    if (!$('original-dialog').open) {
      $('original-dialog').showModal();
      openedAt = globalThis.performance?.now() ?? 0;
      // The take itself in hand, not its player: ‹ › and the arrows go to the next one (a video
      // focused would take them to move in its time).
      $('original-dialog').focus?.();
    }
    return viewVersion;
  }
  function download(url, name) {
    $('media-download').onclick = () => {
      const link = node('a');
      link.href = url;
      link.download = name;
      link.click();
    };
  }
  const playerOf = () => player;
  /** The stage at the shape of the take (moodix.css: as large as the window allows, no band). */
  function shape(width, height) {
    if (width > 0 && height > 0) $('media-stage').style.setProperty?.('--media-ratio', (width / height).toFixed(4));
  }
  /**
   * What a take was made from, by role: [label, references], in their order
   * (« Image de début : PRISE 1 »; capture 33 of 16/11: the prompt of a clip made from a picture
   * speaks of the scene asked, the clip may keep the picture).
   */
  function inputsOf(parameters, media = 'image') {
    const names = {
        start_image: 'Image de début',
        end_image: 'Image de fin',
        source_video: 'Vidéo suivie',
        source: 'Image modifiée',
        // (0.6.190, capture 107) The case that receives a character, an object or a place: « Sujet », no longer
        // « Référence ». What a take modifies, enlarges or follows is named so, never a subject.
        msr_image: 'Sujet',
        reference_image: 'Sujet',
        img2img: 'Image modifiée',
        source_image: 'Image agrandie',
        driving_video: 'Vidéo suivie',
        // (0.6.245) The clip a take films again from another camera (« Changer la caméra »).
        refilm_source: 'Vidéo refilmée',
      },
      lines = new Map();
    for (const ref of parameters.references ?? []) {
      if (!ref?.output_id) continue;
      // (0.6.190) A role this page does not know: an input, not a guess.
      // (0.6.528) The image an object in 3D was made from (capture 2a): never « agrandie ».
      const started = media === 'object' && ref.role === 'source_image',
        label = (started ? 'Image de départ' : names[ref.role]) ?? 'Entrée';
      lines.set(label, [...(lines.get(label) ?? []), ref]);
    }
    return [...lines];
  }
  /**
   * (0.6.610) The pieces of one role (« Sujet » three times, « Image de début »): small pictures of 24 px with their
   * number, side by side, going to the line; the line grows in height, never in width. Each opens its take. The take
   * of a piece is found among those shown, else among the takes of its conversation (read once).
   */
  function pieces(label, refs, record, list, version) {
    const title = node('dt', '', label),
      content = node('dd', 'media-pieces');
    $('media-metadata').append(title, content);
    for (const ref of refs) {
      const chip = node('button', 'media-piece'),
        picture = node('img', 'media-piece-picture'),
        number = node('span', 'media-piece-number', '·'),
        index = Number.isInteger(ref.output_index) ? ref.output_index : 0;
      chip.type = 'button';
      chip.disabled = true;
      picture.alt = '';
      picture.decoding = 'async';
      chip.append(picture, number);
      content.append(chip);
      const fill = made => {
        if (version !== viewVersion) return;
        const output = made?.outputs?.[index],
          take = output?.take,
          here = Boolean(output && !output.removed && !output.gone),
          name = Number.isInteger(take) ? 'Prise ' + take : 'Une création';
        number.textContent = Number.isInteger(take) ? String(take) : '·';
        chip.title = here ? name : name + ' · introuvable';
        chip.setAttribute('aria-label', here ? `Ouvrir la ${name.toLowerCase()} (${label})` : `${name} introuvable`);
        const clip = ['video', 'audio'].includes(made?.mediaType),
          still = here ? output.thumbUrl || output.pictureUrl || (clip ? '' : output.originalUrl || '') : '';
        if (still) picture.src = still;
        chip.disabled = !here;
        chip.onclick = () => {
          if (!here) return;
          const opened = list.includes(made) ? made : { ...made, outputIndex: index };
          void viewOutput(opened, index, undefined, list.includes(made) ? around : null);
        };
      };
      const shown =
        list.find(item => item.id === ref.output_id && (item.outputIndex ?? 0) === index) ??
        list.find(item => item.id === ref.output_id);
      if (shown) fill(shown);
      else
        void takesOf(ref.output_conversation || record.conversationId).then(runs =>
          fill(runs.find(run => run.id === ref.output_id) ?? null),
        );
    }
  }
  /**
   * (0.6.528) An object in 3D in the window of its take (capture 2a): the object itself, to turn with the pointer,
   * on the whole stage; its picture while its GLB comes, and in its place when this browser cannot show it.
   * « Télécharger » gives its GLB.
   */
  async function showObject(record, output, version) {
    const stage = $('media-stage'),
      host = node('div', 'media-object'),
      picture = $('original-image'),
      still = objectPicture(output);
    stage.classList?.add('is-object');
    shape(1, 1);
    if (still) {
      picture.src = still;
      picture.hidden = false;
    }
    stage.append(host);
    download(output.originalUrl, output.source.filename);
    $('media-download').disabled = !output.originalUrl;
    try {
      const shown = await mountViewer(host, output.originalUrl, { signal: viewController.signal });
      if (version !== viewVersion) return void shown.close();
      viewer = shown;
      picture.hidden = true;
      $('media-error').textContent = '';
    } catch (error) {
      if (version !== viewVersion || error?.name === 'AbortError') return;
      host.remove();
      $('media-error').textContent = error.message || 'Objet indisponible.';
    }
  }
  async function viewOutput(record, index, originalBlob, context = null) {
    const output = record.outputs[index],
      version = begin(output.source.filename),
      media = ['video', 'audio', 'object'].includes(record.mediaType) ? record.mediaType : 'image',
      parameters = record.parameters ?? {};
    viewController = new AbortController();
    // Its head: « PRISE 31 · VIDÉO » and « 2 / 46 »; « PRISE 31 » on the take too.
    around = context;
    shownTake = record;
    const list = context?.list?.() ?? [],
      at = context ? placeOf(list, record) : -1,
      take = Number.isInteger(output.take) ? 'PRISE ' + output.take : '',
      kind = { image: 'IMAGE', video: 'VIDÉO', audio: 'SON', object: 'OBJET 3D' }[media];
    $('media-title').textContent = [take, kind].filter(Boolean).join(' · ');
    $('media-position').textContent = at >= 0 && list.length ? `${at + 1} / ${list.length}` : '';
    $('media-take').textContent = take;
    $('media-take').hidden = !take || media === 'audio';
    // What has the focus, read before the arrows change: hidden, an arrow is no longer said to have it.
    const held = document.activeElement;
    // Where the arrows stand, read before one is hidden (onArrow).
    noteArrows();
    $('media-prev').hidden = !(at > 0);
    $('media-next').hidden = !(at >= 0 && at < list.length - 1);
    // (0.6.598) The thumbnails of the takes beside it, read ahead.
    if (typeof Image === 'function')
      nearby = [list[at - 1], list[at + 1]]
        .map(near => near?.outputs?.[near.outputIndex ?? 0]?.thumbUrl)
        .filter(Boolean)
        .map(url => Object.assign(new Image(), { decoding: 'async', src: url }));
    // The arrow that had the focus is gone (the first take, the last one): the take itself takes it.
    // Left on the page, the focus sent the keys there, and ← → no longer reached this window.
    if ([$('media-prev'), $('media-next')].some(arrow => arrow.hidden && arrow === held)) $('original-dialog').focus?.();
    // Where it was made: a click opens the conversation.
    const where = describe(record);
    $('media-conversation').textContent = where?.conversation ?? '';
    // (0.6.610) On one line, cut by « … » when it is long: whole in its bubble.
    $('media-conversation').title = where?.conversation ?? '';
    $('media-conversation').hidden = !where?.conversation;
    $('media-conversation').onclick = () => {
      $('original-dialog').close();
      where?.open?.();
    };
    // The prompt whole, with Copier.
    const expanded = parameters.expanded_prompt,
      // (0.6.477, lot 6 of claude_design/bbox) A take made with boxes (MOSS Image): its caption, never their JSON.
      laid = media === 'image' ? layoutOf(record.prompt) : null,
      words = layoutCaption(record.prompt);
    $('media-prompt').textContent = words || '';
    // Another take: its prompt folded, at the room it has.
    promptOpen = false;
    $('media-copy').hidden = !words;
    // Its lines (capture 33): Modèle, Format, Résolution, Durée, Seed, Date, in mono.
    const width = output.width ?? parameters.width,
      height = output.height ?? parameters.height,
      stage = $('media-stage'),
      seconds = takeSeconds({ parameters });
    // The stage at the shape of the take, known from its record, then from its file.
    stage.classList.toggle('is-audio', media === 'audio');
    if (media !== 'audio' && width > 0 && height > 0) shape(width, height);
    else stage.style.removeProperty?.('--media-ratio');
    row('Modèle', record.workflowName);
    // (0.6.528) An object in 3D has neither a format nor a size in pixels, nor a length.
    const flat = media !== 'audio' && media !== 'object';
    if (flat) row('Format', width && height ? (formatOf(width, height)?.id ?? 'Autre') : null);
    const resolution = !flat ? null : row('Résolution', width && height ? `${width} × ${height}` : null);
    // (0.6.477, his decision 2 of 21/11, B32) How many boxes it was made with; each one in « Plus de détails ».
    if (laid?.items.length) row('Boîtes', String(laid.items.length));
    const length = media === 'image' || media === 'object' ? null : row('Durée', seconds ? duration(seconds) : null);
    for (const [label, refs] of inputsOf(parameters, media)) pieces(label, refs, record, list, version);
    // (0.6.528) The fineness it was made at, in words (capture 2a: « Finesse · Normale »).
    if (media === 'object') row('Finesse', detailWord(parameters.detail) || null);
    // (0.6.211, capture 107) The camera it was made with, after what it was made from: « Travelling avant, lent ».
    // (0.6.222) Read by the model itself (Wan 2.2 Caméra), it is two of its settings: named the same way.
    const camera = cameraLabel(cameraOf(parameters));
    if (camera) row('Caméra', camera);
    // (0.6.244) A clip filmed again from another camera (« Changer la caméra »): the camera placed by hand, as
    // its tool names it (« Fixe, 30° · 10° », « 0° · 0° → 30° · 10° »: degrees to the right, degrees above).
    const refilmed = orbitOf(parameters);
    if (refilmed) row('Caméra changée', orbitLabel(refilmed).replace(/^./, first => first.toUpperCase()));
    // The LoRAs the user had added, by their file, with their strength. (0.6.610) One a line, each cut by « … » when it
    // is longer than the panel, whole in its bubble.
    if (Array.isArray(parameters.styles) && parameters.styles.length) {
      const named = parameters.styles.map(style => {
          const file = String(style?.name ?? '').split(/[\\/]/).pop().replace(/\.safetensors$/i, '');
          return `${file} · ${String(style?.strength ?? 1).replace('.', ',')}`;
        }),
        lines = row('LoRA', named.join('\n'), { one: false });
      lines.classList?.add('media-lines');
      lines.replaceChildren(...named.map(text => Object.assign(node('span', '', text), { title: text })));
    }
    row('Seed', parameters.seed);
    const created = record.createdAt && new Date(record.createdAt);
    row('Date', created ? created.toLocaleString('fr-FR', {
      day: 'numeric', month: 'short', year: created.getFullYear() === new Date().getFullYear() ? undefined : 'numeric',
      hour: '2-digit', minute: '2-digit',
    }) : null);
    // How long it took to make (0.6.93), never « Durée » (the length of a clip): from its go to its
    // file. A take of before kept the engine's time alone: named so, never passed off as the whole.
    const took = takeTime(record);
    if (took && !took.whole) row('Temps du moteur', generationTime(took.ms));
    else row('Temps de génération', took ? generationTime(took.ms) : 'Non mesuré');
    // « Plus de détails »: the workflow, the version, the prompt made better, the file…
    if (media === 'video') row('Version', parameters.stage === 'draft' ? 'Brouillon vidéo' : 'Vidéo finale', { more: true });
    // (0.6.477, B33) Its boxes first, one a line (its type, its words, its description), then their prompt whole, as
    // the model read it.
    if (laid?.items.length) {
      laid.items.forEach((item, at) =>
        row(`Boîte ${at + 1} · ${LAYOUT_NAMES[item.label]}`, boxLine(item), { more: true }),
      );
      row('Prompt des boîtes (lu par le modèle)', record.prompt, { more: true });
    }
    // What came before the engine (the checks, its sources, the chat model leaving the card), then the
    // engine itself (its models loaded, the computation, the file written).
    if (took?.whole && took.prepare !== undefined) row('Temps de préparation', generationTime(took.prepare), { more: true });
    if (took?.whole && took.engine !== undefined) row('Temps du moteur', generationTime(took.engine), { more: true });
    // (0.6.198) In the words of the Studio and of the page of a model: « Enrichir », « Prompt enrichi ». Only an
    // image is enriched (the text encoder of Krea 2).
    if (expanded) row('Prompt enrichi (utilisé pour l’image)', expanded, { more: true });
    // (0.6.211) What the application added after the prompt for the camera: the sentence the model was given
    // (kept with the take; one made before it is known has only its choice, said above).
    // (Nothing was added to the prompt of a model that reads the camera itself.)
    if (camera && typeof parameters.camera !== 'string') row('Ajouté au prompt (caméra)', parameters.camera_prompt || cameraSentence(parameters.camera), { more: true });
    if (parameters.expandPrompt !== undefined) row('Enrichir le prompt', expanded ? 'Activé' : 'Désactivé', { more: true });
    // Its file as it lies in the output folder: in its sub-folder (image/, video/, son/) when it has
    // one (a take of before them has none). Downloaded under its name alone.
    const folder = String(output.source.subfolder ?? '').replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
    row('Fichier', folder ? `${folder}/${output.source.filename}` : output.source.filename, { more: true, one: true });
    row('Identifiant', record.id, { more: true, one: true });
    const other = Object.fromEntries(
      Object.entries(parameters).filter(
        ([key]) => !['seed', 'prompt', 'workflow_id', 'expanded_prompt', 'expandPrompt', 'generation_time'].includes(key),
      ),
    );
    // (0.6.477, B33) The prompt of its boxes is said above: not a second time in its settings.
    for (const key of laid ? ['replay_args', 'user_overrides'] : []) {
      if (other[key]?.prompt !== record.prompt) continue;
      const { prompt: _same, ...rest } = other[key];
      other[key] = rest;
    }
    if (Object.keys(other).length) row('Paramètres', JSON.stringify(other, null, 2), { more: true });
    if (record.analysis?.text) row('Analyse du modèle', record.analysis.text, { more: true });
    // (0.6.477, B32) The eye of a take made with boxes, at the top right of its picture (take-eye.mjs); its numbers
    // put where they are read once the page is laid out, and again when the stage changes size.
    const boxed = media === 'image' ? takeBoxes(record) : null;
    if (boxed) {
      eyeOver = takeEye({ node, boxes: boxed.boxes });
      stage.append(eyeOver.element);
      globalThis.requestAnimationFrame?.(() => eyeOver?.tidy());
      if (!eyeWatch && globalThis.ResizeObserver) {
        eyeWatch = new ResizeObserver(() => eyeOver?.tidy());
        eyeWatch.observe(stage);
      }
    }
    // Its lines are there: the room left to the prompt is known (and once the page is laid out).
    fitPrompt();
    globalThis.requestAnimationFrame?.(fitPrompt);
    if (!promptWatch && globalThis.ResizeObserver) {
      promptWatch = new ResizeObserver(fitPrompt);
      promptWatch.observe($('media-metadata').parentElement ?? $('media-metadata'));
    }
    // Télécharger, then the actions of the take, in icons.
    $('media-take-actions').replaceChildren(...(takeActions ? [takeActions(record, index)] : []));
    $('media-download').disabled = true;
    $('media-error').textContent = 'Chargement de l’original…';
    if (media === 'object') return void showObject(record, output, version);
    if (record.mediaType === 'audio') {
      // A sound plays in the same player, as a bar of controls without a picture.
      const player = $('original-video'),
        takePlayer = playerOf();
      player.classList.add('is-audio');
      player.hidden = false;
      player.preload = 'metadata';
      player.src = output.originalUrl || '';
      player.onloadedmetadata = () => {
        if (version === viewVersion) {
          if (length && Number.isFinite(player.duration)) length.textContent = duration(player.duration);
          $('media-error').textContent = '';
        }
      };
      player.onerror = () => {
        if (version === viewVersion) $('media-error').textContent = 'Son indisponible ou format non pris en charge.';
      };
      takePlayer.attach(player, { audio: true });
      download(output.originalUrl, output.source.filename);
      $('media-download').disabled = false;
      return;
    }
    if (record.mediaType === 'video') {
      const video = $('original-video'),
        // (0.6.598) Its thumbnail as its poster (the browser holds it), its picture of the chat before it; without
        // either, the gradient behind it until its first picture comes.
        poster = output.analysisDataUrl || output.thumbUrl;
      video.hidden = false;
      video.preload = 'metadata';
      video.src = output.originalUrl || '';
      if (poster) video.poster = poster;
      else paintStill('', output.colors, 'video');
      video.onloadedmetadata = () => {
        if (version === viewVersion) {
          resolution.textContent = video.videoWidth + ' × ' + video.videoHeight;
          shape(video.videoWidth, video.videoHeight);
          if (length && Number.isFinite(video.duration)) length.textContent = duration(video.duration);
          $('media-error').textContent = '';
        }
      };
      video.onerror = () => {
        if (version === viewVersion)
          $('media-error').textContent = 'Vidéo indisponible ou codec non pris en charge par le navigateur.';
      };
      row('Analyse du modèle', 'Images compressées échantillonnées, sans audio.', { more: true });
      playerOf().attach(video);
      download(output.originalUrl, output.source.filename);
      $('media-download').disabled = false;
      return;
    }
    // (0.6.598) At once, its thumbnail (or its picture of the chat), else the gradient of its colors: the stage was
    // empty until the original came, during the opening of the window.
    paintStill(output.analysisDataUrl || output.thumbUrl, output.colors, 'image');
    // The same before/after comparison as in the chat, at the size of the view.
    const source = comparedSource(record);
    if (source) {
      const frame = $('original-frame');
      if (output.width && output.height) frame.style.setProperty('--compare-ratio', String(output.width / output.height));
      comparison = imageCompare({ node, host: frame, load: signal => loadSource(api, record, source, signal) });
    }
    try {
      // (0.6.598) Its original read first of all (`priority`), decoded apart, kept for ‹ › to come back to it; put in
      // once the window is open and it is decoded, over its thumbnail, in a tenth of a second (moodix.css).
      const key = `${record.conversationId}/${record.id}/${index}`;
      let kept = originals.get(key);
      if (!kept) {
        const blob =
          originalBlob ||
          (await (
            await api(`gallery/${record.conversationId}/${record.id}/${index}`, undefined, {
              signal: viewController.signal,
              priority: 'high',
            })
          ).blob());
        if (version !== viewVersion || !$('original-dialog').open) return;
        kept = originals.get(key) ?? { blob, url: URL.createObjectURL(blob) };
      }
      remember(key, kept);
      row('Type', kept.blob.type || 'image', { more: true });
      row('Taille', size(kept.blob.size), { more: true });
      objectURL = kept.url;
      download(objectURL, output.source.filename);
      $('media-download').disabled = false;
      if (!kept.decoded && typeof Image === 'function') {
        const picture = Object.assign(new Image(), { decoding: 'async', src: kept.url });
        kept.decoded = picture.decode().then(
          () => picture,
          () => null,
        );
      }
      const picture = await kept.decoded;
      await opened();
      if (version !== viewVersion || !$('original-dialog').open) return;
      const img = $('original-image'),
        sized = (width, height) => {
          if (version !== viewVersion || !width) return;
          if (comparison) $('original-frame').style.setProperty('--compare-ratio', String(width / height));
          resolution.textContent = `${width} × ${height}`;
          shape(width, height);
          $('media-error').textContent = '';
        };
      img.onload = () => sized(img.naturalWidth, img.naturalHeight);
      img.classList.add('is-coming');
      img.src = objectURL;
      img.hidden = false;
      if (picture) sized(picture.naturalWidth, picture.naturalHeight);
      // Its style read with the picture still clear, for the fade to start from it.
      void img.offsetWidth;
      img.classList.remove('is-coming');
    } catch (error) {
      if (version !== viewVersion) return;
      $('media-error').textContent = 'Original indisponible : ' + error.message;
      if (output.analysisDataUrl) {
        $('original-image').src = output.analysisDataUrl;
        $('original-image').hidden = false;
        $('media-error').textContent += ' · Aperçu compressé affiché.';
      }
    }
  }
  sync();
  ready = true;
  return {
    refresh,
    viewOutput,
    /** Waits for the references being kept. */
    async flush() {
      await activity;
      return true;
    },
    setBusy(value) {
      locked = value;
      sync();
    },
    importFiles,
    /** A reference by its id, or null (removed since). */
    resource: id => items.find(item => item.id === id) ?? null,
    /** The references of a project, ready, by their number (« # » in the message box). */
    references: (project = 'inbox') =>
      items
        .filter(item => (item.project || 'inbox') === project && item.ready)
        .sort((a, b) => a.reference - b.reference),
    hasDraft: () => false,
  };
}
