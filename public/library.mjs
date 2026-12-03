/**
 * The Archives (named the Pellicule until 0.6.148; pellicule-maquette.md, captures 30 to 34): every
 * creation of every project, images,
 * clips and sounds, the newest at the top left. Its head is one line (pellicule-fil-maquette.md,
 * captures 35 to 39): the fil « projet / conversation » of the Chat and the Studio, which the
 * navigation (project-navigation.mjs) puts there and whose menus choose the project and the
 * conversation shown, through `count` and `choose`; then the number of takes; Tout · Images ·
 * Vidéos · Sons at the right. The takes are a contact sheet by day (« AUJOURD'HUI · 16 NOV. »),
 * each in its own format at one height; a sound is a card that plays. Under the pointer, a veil
 * with its prompt and where and when it was made. A click shows it whole with its details and its
 * actions (0.6.566: none on the take itself any more); on its conversation, opens it.
 * (0.6.147) At its top left, the bin of the Sortie of the Studio: any take goes, after the Studio's
 * question asked on it (take-delete.mjs), by the Studio's own deletion.
 * (0.6.154, capture 92) The bobines « Enregistrer » put there take their place in the days too, at the
 * date they were put there, each a card of its own (a strip of film); « Bobines » among the kinds. A
 * click opens one again in the Bobine. They are not takes: « 32 PRISES » does not count them.
 */
import { DELETE_TIP, deleteQuestion } from './take-delete.mjs';
import { healThumbnail, thumbnailOf } from './thumbnails.mjs';
import { stillClip } from './take-player.mjs';
import { takeSeconds } from './take-length.mjs';
import { layoutCaption } from './layout-boxes.mjs';
import { reelNameFound, takeFound } from './montage-model.mjs';
import { OBJECT_KIND, OBJECT_MARK, objectPicture } from './objects.mjs';

export const KINDS = [
  { id: 'all', icon: 'grid', label: 'Tout' },
  { id: 'image', icon: 'image', label: 'Images' },
  { id: 'video', icon: 'video', label: 'Vidéos' },
  { id: 'audio', icon: 'wave', label: 'Sons' },
  { id: 'object', icon: 'cube', label: 'Objets 3D' },
  { id: 'bobine', icon: 'reel', label: 'Bobines' },
];
// (0.6.198) What a take is, as its filter says it (« Vidéos »): « Vidéo », no longer « Clip ».
const NAMES = { image: 'Image', video: 'Vidéo', audio: 'Son', object: OBJECT_KIND };
/** The height of a row of the sheet; a take is as wide as its format makes it at that height. */
const ROW = 204;

/** The kind of a creation: its media type, or what its first file says. */
export function mediaOf(record) {
  if (record.mediaType === 'video' || record.mediaType === 'audio') return record.mediaType;
  // (0.6.527) An object in 3D: shown by its picture, « 3D » at its bottom right (objects.mjs).
  if (record.mediaType === 'object') return 'object';
  const output = outputOf(record);
  const mime = String(output.mime ?? output.source?.mime ?? '');
  if (mime.startsWith('video/')) return 'video';
  if (mime.startsWith('audio/')) return 'audio';
  return 'image';
}

/** The creations a filter keeps. */
export function filtered(runs, { project = 'all', media = 'all', conversation = 'all' } = {}) {
  return runs.filter(
    run =>
      (project === 'all' || (run.projectId || 'inbox') === project) &&
      (media === 'all' || mediaOf(run) === media) &&
      (conversation === 'all' || run.conversationId === conversation),
  );
}

/** A length as everywhere (« 06.04 S » under a minute, « 1:45 » beyond). */
export function lengthText(seconds) {
  if (!(seconds > 0)) return '';
  const shown = Math.round(seconds * 100) / 100;
  if (shown < 60) return shown.toFixed(2).padStart(5, '0') + ' S';
  // Rounded before it is cut in minutes (0.6.280): 119.6 s is « 2:00 », not « 1:60 ».
  const total = Math.round(seconds);
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}
/**
 * (0.6.596) The file a tile shows: a run of several takes (a batch) is shown take by take, each with its place in
 * the run (`outputIndex`, refresh). Only the first was shown, « 1 prise » for two, the second never opened.
 */
const outputOf = record => record.outputs?.[record.outputIndex ?? 0] ?? {};
/** The runs of the server, a batch as one entry per take. */
const byTake = runs =>
  runs.flatMap(record =>
    (record.outputs ?? []).flatMap((output, outputIndex) =>
      output.gone || output.removed ? [] : [record.outputs.length === 1 ? record : { ...record, outputIndex }]),
  );
/** The length of a creation, from its settings: a clip continued is as long as its file (take-length.mjs). */
const secondsOf = takeSeconds;
/** The shape of a creation, width over height: its file, its settings, or that of its kind. */
const ratioOf = (record, media) => {
  const output = outputOf(record),
    width = output.width ?? record.parameters?.width,
    height = output.height ?? record.parameters?.height;
  if (width > 0 && height > 0) return width / height;
  return media === 'video' ? 16 / 9 : 1;
};
function shortDate(value, now = new Date()) {
  if (!value) return '';
  const date = new Date(value);
  return date.toLocaleDateString('fr-FR', {
    day: 'numeric', month: 'short', year: date.getFullYear() === now.getFullYear() ? undefined : 'numeric',
  });
}
/** The day of a creation, as the sheet groups them (local time), and its words. */
function dayOf(value, now = new Date()) {
  if (!value) return { key: 'unknown', label: 'Sans date' };
  const date = new Date(value),
    key = date.getFullYear() + '-' + (date.getMonth() + 1) + '-' + date.getDate(),
    short = shortDate(date, now),
    today = new Date(now.getFullYear(), now.getMonth(), now.getDate()),
    that = new Date(date.getFullYear(), date.getMonth(), date.getDate()),
    days = Math.round((today - that) / 86400000);
  return { key, label: days === 0 ? 'Aujourd’hui · ' + short : days === 1 ? 'Hier · ' + short : short };
}

export function setupLibrary({
  $,
  state,
  node,
  icon,
  api,
  viewOutput,
  openConversation,
  newConversation,
  onFilter = () => {},
  // (0.6.147) `remove(record)`: the take leaves its conversation (the Studio's deletion); whether it
  // went. Without it, no bin. `busy()`: why nothing can be deleted now ('' when it can), said by `notice`.
  remove = null,
  busy = () => '',
  notice = () => {},
  // (0.6.154) `openBobine({ project, id })`: a bobine of the Archives opened again in the Bobine.
  openBobine = null,
}) {
  const filter = { project: 'all', media: 'all', conversation: 'all' };
  const search = $('library-search');
  search.oninput = () => {
    unask();
    paintGrid();
  };
  search.onkeydown = event => {
    if (event.key !== 'Escape' || !search.value) return;
    event.preventDefault?.();
    event.stopPropagation?.();
    search.value = '';
    search.oninput();
  };
  let runs = [],
    // (0.6.154) The bobines put in the Archives, of every project: { id, name, format, project, archived }.
    bobines = [],
    version = 0,
    failed = '',
    playing = null, // { audio, button }: the sound that plays
    asking = null; // { kept, question }: the take whose deletion waits for its answer
  // The tiles drawn, kept from one drawing to the next (another filter, a project renamed):
  // their pictures are not loaded again.
  const cards = new Map();
  const projects = () => (state.projects?.length ? state.projects : [{ id: 'inbox', name: 'Conversations' }]);
  // Outside any project: « Sans projet » (0.6.0), whatever the stored name of the group.
  const projectName = id =>
    (id || 'inbox') === 'inbox' ? 'Sans projet' : (projects().find(project => project.id === id)?.name ?? 'Sans projet');
  const titleOf = id =>
    (state.historyItems || []).find(item => item.id === id)?.title ?? (id === state.conversationId ? 'Nouvelle conversation' : 'Conversation');

  /**
   * A project gone (deleted) shows every project again; a conversation gone, or no more of the
   * project, every conversation of it. The kinds at the right of the head.
   */
  function paintFilters() {
    const gone = filter.project !== 'all' && !projects().some(project => project.id === filter.project);
    if (gone) Object.assign(filter, { project: 'all', conversation: 'all' });
    if (
      filter.conversation !== 'all' &&
      !(state.historyItems || []).some(
        item => item.id === filter.conversation && (filter.project === 'all' || (item.projectId || 'inbox') === filter.project),
      )
    )
      filter.conversation = 'all';
    const kinds = $('library-kinds'),
      choices = KINDS.filter(kind => kind.id !== 'object' || runs.some(record => mediaOf(record) === 'object'));
    if (!choices.some(kind => kind.id === filter.media)) filter.media = 'all';
    kinds.replaceChildren(
      ...choices.map(kind => {
        const choice = node('button', 'library-kind');
        choice.type = 'button';
        choice.dataset.kind = kind.id;
        choice.setAttribute('role', 'radio');
        choice.setAttribute('aria-checked', String(filter.media === kind.id));
        choice.setAttribute('aria-label', kind.label);
        choice.title = kind.label;
        choice.tabIndex = filter.media === kind.id ? 0 : -1;
        // Only the one chosen says its name (as Image · Vidéo · Son in the Studio).
        choice.append(icon(kind.icon), node('span', 'library-kind-name', kind.label));
        choice.onclick = () => choose({ media: kind.id });
        return choice;
      }),
    );
    // ← → move between the kinds, as in a group of radio buttons.
    kinds.onkeydown = event => {
      const step = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 }[event.key];
      if (!step) return;
      event.preventDefault();
      const at = choices.findIndex(kind => kind.id === filter.media),
        next = choices[(at + step + choices.length) % choices.length];
      choose({ media: next.id });
      kinds.querySelector?.('[aria-checked="true"]')?.focus?.();
    };
    return gone;
  }
  function paintTotal(takes, reels) {
    const parts = [];
    if (takes || (!reels && filter.media !== 'bobine')) parts.push(takes + (takes > 1 ? ' prises' : ' prise'));
    if (reels || filter.media === 'bobine') parts.push(reels + (reels > 1 ? ' bobines' : ' bobine'));
    $('library-total').textContent = parts.join(' · ');
  }
  /** A sound plays in its card; another one stops it. */
  function play(record, button) {
    if (playing?.button === button) {
      playing.audio.pause();
      playing.button.classList.remove('is-playing');
      playing = null;
      return;
    }
    if (playing) {
      playing.audio.pause();
      playing.button.classList.remove('is-playing');
    }
    const audio = node('audio');
    audio.src = outputOf(record).originalUrl || '';
    audio.onended = () => {
      button.classList.remove('is-playing');
      if (playing?.audio === audio) playing = null;
    };
    playing = { audio, button, key: keyOf(record) };
    button.classList.add('is-playing');
    void audio.play?.()?.catch?.(() => button.classList.remove('is-playing'));
  }
  /** The sound that plays stops (the Pellicule left, its card gone from the sheet). */
  function hush() {
    playing?.audio.pause();
    playing?.button.classList.remove('is-playing');
    playing = null;
  }
  /**
   * A tile: the picture alone (a click shows it whole), at its format; the length of a clip at its
   * bottom right; a sound, a card (« PRISE n » and its kind, its stripes, ▶, its name and length).
   * Over its foot, under the pointer or the keyboard's focus: its prompt, then where it was made (a
   * click opens it) and when.
   */
  function build(record) {
    const media = mediaOf(record),
      output = outputOf(record),
      at = record.outputIndex ?? 0,
      card = node('article', 'library-tile' + (media === 'audio' ? ' is-sound' : '')),
      kept = { card, record };
    card.dataset.id = record.id;
    card.dataset.media = media;
    if (media !== 'audio') card.style?.setProperty?.('--ratio', ratioOf(record, media).toFixed(4));
    const pick = node('button', 'library-pick');
    pick.type = 'button';
    pick.onclick = () =>
      viewOutput(kept.record, kept.record.outputIndex ?? 0, undefined, {
        list: () => shownList(),
        at: () => shownList().indexOf(kept.record),
      });
    kept.pick = pick;
    kept.media = media;
    if (media === 'audio') {
      const head = node('span', 'library-sound-head'),
        wave = node('span', 'library-wave');
      head.setAttribute('aria-hidden', 'true');
      // (0.6.348) Its number written by tile, at each reading.
      kept.number = node('span', '');
      head.append(
        kept.number,
        node('span', '', /musi|ace-?step|song/i.test(record.workflowName || '') ? 'MUSIQUE' : 'BRUITAGE'),
      );
      wave.setAttribute('aria-hidden', 'true');
      pick.append(head, wave);
      const foot = node('div', 'library-sound-foot'),
        listen = node('button', 'library-listen'),
        name = String(record.prompt || 'Son').split('\n')[0].slice(0, 60);
      listen.type = 'button';
      listen.setAttribute('aria-label', 'Écouter');
      listen.title = 'Écouter';
      listen.onclick = () => play(kept.record, listen);
      foot.append(listen, node('span', 'library-sound-name', [name, lengthText(secondsOf(record))].filter(Boolean).join(' · ')));
      kept.foot = foot;
    } else if (media === 'object') {
      // (0.6.527) Its picture, never its GLB.
      const picture = node('img');
      Object.assign(picture, { alt: '', loading: 'lazy', decoding: 'async', src: objectPicture(output) });
      pick.append(picture);
    } else if (output.thumbUrl || media === 'image') {
      const picture = node('img');
      Object.assign(picture, { alt: '', loading: 'lazy', decoding: 'async', src: output.thumbUrl || output.originalUrl || '' });
      // Served whole: a thumbnail is kept for the next time. That of a clip found black: made again.
      if (!output.thumbUrl) picture.onload = () => void thumbnailOf(api, record, at, picture);
      else if (media === 'video') picture.onload = () => void healThumbnail(api, kept.record, at, picture);
      pick.append(picture);
    } else {
      // Its first picture only, of which a thumbnail is made for the next time; never a player of
      // the browser, not even from its menu (0.6.97): a click shows the take in its window.
      const clip = stillClip(node('video'));
      Object.assign(clip, { muted: true, preload: 'metadata', playsInline: true, src: (output.originalUrl || '') + '#t=0.1' });
      clip.onloadeddata = () => void thumbnailOf(api, record, at, clip);
      pick.append(clip);
    }
    // On a clip, its length only (« 06.04 S »), at its bottom right.
    // (0.6.527) On an object in 3D, « 3D » at the same place.
    const length = media === 'video' ? lengthText(secondsOf(record)) : media === 'object' ? OBJECT_MARK : '';
    if (length) {
      const badge = node('span', 'library-length', length);
      badge.setAttribute('aria-hidden', 'true');
      pick.append(badge);
    }
    // Said whole by the label of the picture: what the veil shows is for the eyes only, but its
    // button that opens the conversation.
    // (0.6.477) A take made with boxes (MOSS Image) by its caption, never by their JSON.
    const veil = node('div', 'library-veil'),
      said = node('p', 'library-prompt', layoutCaption(record.prompt) || NAMES[media] || 'Création'),
      meta = node('p', 'library-meta');
    if (media !== 'audio') {
      kept.number = node('span', 'library-number');
      kept.number.setAttribute('aria-hidden', 'true');
      veil.append(kept.number);
    }
    said.setAttribute('aria-hidden', 'true');
    if (record.legacy || record.unsaved) {
      // The Studio of before had no conversation, one never saved cannot be opened.
      meta.append(node('span', 'library-from', record.legacy ? 'Sans conversation' : 'Conversation non enregistrée'));
    } else {
      const from = node('button', 'library-from');
      from.type = 'button';
      from.onclick = () => openConversation(kept.record.conversationId);
      meta.append(from);
      kept.from = from;
    }
    const dot = node('span', 'library-dot', '·'),
      when = node('time', 'library-date', shortDate(record.createdAt));
    dot.setAttribute('aria-hidden', 'true');
    when.setAttribute('aria-hidden', 'true');
    if (record.createdAt) when.dateTime = record.createdAt;
    meta.append(dot, when);
    veil.append(said, meta);
    card.append(pick, veil);
    if (kept.foot) card.append(kept.foot);
    // (0.6.566) No action on the take itself: they are at the foot of its window, once it is opened.
    // (0.6.147) The bin at its top left, under the pointer, as in the Sortie of the Studio: on every
    // take, those of the Studio of before and of a conversation never saved too.
    if (remove) {
      const bin = node('button', 'library-del');
      bin.type = 'button';
      bin.append(icon('trash'));
      // (Its name written by tile, at each reading.)
      bin.onclick = () => ask(kept);
      kept.bin = bin;
      held(kept);
      // Greyed during a generation, why under the pointer: said again when the pointer comes.
      card.addEventListener?.('pointerenter', () => held(kept));
      card.append(bin);
    }
    return kept;
  }
  /** Why the bin of a take is greyed now ('' when it is not), said on it. */
  function held(kept) {
    const why = busy() || '';
    kept.bin.setAttribute('aria-disabled', why ? 'true' : 'false');
    kept.bin.title = why ? DELETE_TIP + '\n' + why : DELETE_TIP;
    return why;
  }
  /** The question of the Studio, on the take: one at a time; ✕ (or Échap) keeps it. */
  function ask(kept) {
    const why = held(kept);
    if (why) return void notice(why);
    unask();
    const question = deleteQuestion({
      node,
      icon,
      record: kept.record,
      media: kept.media,
      name: kept.name,
      onKeep: () => {
        unask();
        kept.bin.focus?.();
      },
      onDelete: () => void erase(kept),
    });
    asking = { kept, question };
    kept.card.append(question);
    question.querySelector?.('.studio-confirm-no')?.focus?.();
  }
  function unask() {
    asking?.question.remove();
    asking = null;
  }
  /** The light bin: the take goes; the one after it has the focus, or the one before it at the end. */
  async function erase(kept) {
    unask();
    const at = shown.indexOf(kept.record);
    if (!(await remove(kept.record))) return;
    await refresh();
    const next = shown[at] ?? shown[at - 1];
    if (next) cards.get(keyOf(next))?.pick.focus?.();
  }
  const keyOf = record => [record.conversationId, record.id, record.outputIndex ?? 0, outputOf(record).originalUrl || ''].join('|');
  // (0.6.154) A bobine: drawn again when it is put in the Archives again.
  // (0.6.160) And when the picture of one of its takes comes (a clip whose small picture was just made).
  // (0.6.444) And when the bobine its click opens changes: its length, its takes, its format (the width of its card),
  // said by the server of the bobine as it is now (lib/montages.mjs `archivedSummary`).
  const reelKey = bobine =>
    ['bobine', bobine.project, bobine.id, bobine.archived.at, bobine.name, bobine.format, ...reelPictures(bobine)]
      .concat(bobine.archived.seconds, bobine.archived.plans)
      .join('|');
  /** (0.6.154) The bobines the filter keeps: of the project shown, every conversation, the kind « Tout » or « Bobines ». */
  const reelsShown = ({ conversation, project, media } = filter) =>
    conversation !== 'all' || (media !== 'all' && media !== 'bobine')
      ? []
      : bobines.filter(bobine => project === 'all' || bobine.project === project);
  /** The picture of a take a bobine names, if it is still among the creations. */
  // (0.6.160) Its small picture; without one, the file itself only when it is an image. The kind is that
  // of the creation (mediaOf): the outputs of the sheet say no `mime`, and the address of a clip without
  // its small picture was put in a picture, drawn broken.
  const pictureOf = source => {
    const run = runs.find(run => run.id === source.runId && run.conversationId === source.conversationId && (run.outputIndex ?? 0) === (source.output ?? 0)),
      output = run && outputOf(run);
    return output?.thumbUrl || (output && mediaOf(run) === 'image' ? output.originalUrl : '') || '';
  };
  /** The pictures of the first takes of a bobine, as its card shows them ('' : an empty place). */
  const reelPictures = bobine => bobine.archived.pictures.slice(0, 2).map(pictureOf);
  /**
   * (0.6.154, capture 92) A bobine put in the Archives: a strip of film, its holes along it, the pictures
   * of its first takes, « BOBINE », its name, its length and its number of takes. A click opens it again
   * in the Bobine.
   */
  function reel(bobine) {
    const key = reelKey(bobine);
    if (cards.has(key)) return cards.get(key).card;
    const { archived } = bobine,
      [wide, high] = String(bobine.format || '16:9').split(':').map(Number),
      cells = Math.max(1, Math.min(2, archived.pictures.length)),
      card = node('article', 'library-tile is-bobine'),
      pick = node('button', 'library-pick'),
      strip = node('span', 'library-reel'),
      count = archived.plans + (archived.plans > 1 ? ' prises' : ' prise'),
      length = lengthText(archived.seconds);
    card.dataset.media = 'bobine';
    card.dataset.id = bobine.id;
    // As wide as its pictures at the height of the row, inside the holes of the strip.
    card.style?.setProperty?.('--ratio', Math.min(3.2, Math.max(0.8, (cells * (wide > 0 && high > 0 ? wide / high : 16 / 9) * (ROW - 32)) / ROW)).toFixed(4));
    strip.setAttribute('aria-hidden', 'true');
    const urls = reelPictures(bobine);
    for (let at = 0; at < cells; at++) {
      const url = urls[at] ?? '';
      if (!url) {
        strip.append(node('span', 'library-reel-blank'));
        continue;
      }
      const picture = node('img');
      Object.assign(picture, { alt: '', loading: 'lazy', decoding: 'async', src: url });
      strip.append(picture);
    }
    const said = node('span', 'library-reel-said');
    said.setAttribute('aria-hidden', 'true');
    said.append(
      node('span', 'library-reel-label', 'Bobine'),
      node('span', 'library-reel-name', bobine.name),
      node('span', 'library-reel-meta', [length, count].filter(Boolean).join(' · ')),
    );
    pick.type = 'button';
    pick.setAttribute('aria-label', [`Bobine ${bobine.name}`, length, count, 'enregistrée le ' + shortDate(archived.at), 'l’ouvrir dans la Bobine'].filter(Boolean).join(' · '));
    pick.onclick = () => openBobine?.({ project: bobine.project, id: bobine.id });
    pick.append(strip, said);
    card.append(pick);
    cards.set(key, { card, pick });
    return card;
  }
  function tile(record) {
    const key = keyOf(record);
    let kept = cards.get(key);
    if (!kept) cards.set(key, (kept = build(record)));
    kept.record = record;
    // Its project said only when every project is shown.
    const where = record.legacy
      ? 'Sans conversation'
      : record.unsaved
        ? 'Conversation non enregistrée'
        : (filter.project === 'all' ? projectName(record.projectId) + ' · ' : '') + titleOf(record.conversationId);
    if (kept.from) {
      kept.from.textContent = where;
      kept.from.setAttribute('aria-label', 'Ouvrir la conversation : ' + titleOf(record.conversationId));
    }
    // For a screen reader, everything at once: its take (its kind without one), its prompt, where it was made and when.
    const take = outputOf(record).take;
    // (0.6.348) Its number may change from one reading to the next (its conversation gone to another project, a
    // project deleted): the card is kept, « PRISE 7 » stayed at the head of a sound and on its bin.
    if (kept.number) kept.number.textContent = Number.isInteger(take) ? 'PRISE ' + take : kept.media === 'audio' ? 'SON' : '';
    if (kept.bin) {
      // (0.6.198) « Prise 12 », as its badge says it (« Image #12 » before); without a number, what it is.
      kept.name = Number.isInteger(take) ? 'Prise ' + take : (NAMES[kept.media] ?? 'Création');
      kept.bin.setAttribute('aria-label', 'Supprimer · ' + kept.name);
    }
    kept.pick.setAttribute(
      'aria-label',
      [
        Number.isInteger(take) ? 'Prise ' + take : (NAMES[kept.media] ?? 'Création'),
        layoutCaption(record.prompt) || '',
        where,
        shortDate(record.createdAt),
      ]
        .filter(Boolean)
        .join(' · '),
    );
    return kept.card;
  }
  // The creations shown, in their order: what the arrows of a take opened go through.
  let shown = [];
  const shownList = () => shown;
  /** The contact sheet: a section a day, its line and its number, its takes in a row that wraps. */
  function paintGrid() {
    const words = search.value.trim();
    shown = filtered(runs, filter);
    if (words) shown = shown.filter(record => takeFound(record, words));
    // The card of the sound that plays leaves the sheet (another kind chosen, another project): it
    // stops. It went on with nothing on screen to stop it.
    if (playing && !shown.some(record => keyOf(record) === playing.key)) hush();
    // (0.6.154) The bobines among the takes, at the date they were put in the Archives.
    const reels = words ? reelsShown().filter(bobine => reelNameFound(bobine.name, words)) : reelsShown(),
      dated = [...shown.map(record => ({ at: record.createdAt ?? '', record })), ...reels.map(bobine => ({ at: bobine.archived.at, bobine }))];
    if (reels.length) dated.sort((a, b) => String(b.at).localeCompare(String(a.at)));
    const days = [];
    for (const item of dated) {
      const day = dayOf(item.at);
      if (days.at(-1)?.key !== day.key) days.push({ ...day, records: [] });
      days.at(-1).records.push(item);
    }
    $('library-grid').replaceChildren(
      ...days.map(day => {
        const section = node('section', 'library-day'),
          head = node('div', 'library-day-head'),
          row = node('div', 'library-row');
        head.append(
          node('span', 'library-day-label', day.label),
          node('span', 'library-day-rule'),
          node('span', 'library-day-count', String(day.records.length)),
        );
        head.setAttribute('aria-hidden', 'true');
        section.setAttribute('aria-label', day.label);
        row.append(...day.records.map(item => (item.bobine ? reel(item.bobine) : tile(item.record))));
        section.append(head, row);
        return section;
      }),
    );
    paintTotal(shown.length, reels.length);
    const empty = $('library-empty');
    empty.hidden = dated.length > 0;
    if (dated.length) return empty.replaceChildren();
    if (!failed && words) {
      empty.replaceChildren(node('p', 'library-note', `Aucune création ne correspond à « ${words} ».`));
      return;
    }
    // A project with nothing in it (capture 39): its sentence, and one way to begin.
    if (!failed && filter.project !== 'all' && filter.media === 'all' && filter.conversation === 'all') {
      empty.replaceChildren(
        node('p', 'library-empty-title', 'Rien dans ce projet pour l’instant.'),
        node('p', 'library-empty-text', 'Les images, les vidéos et les sons faits dans ce projet arrivent ici, la dernière en haut à gauche.'),
      );
      const begin = node('button', 'library-door');
      begin.type = 'button';
      begin.append(icon('plus'), node('span', '', 'Nouvelle conversation'));
      begin.setAttribute('aria-label', 'Nouvelle conversation dans ' + projectName(filter.project));
      begin.onclick = () => newConversation(filter.project);
      empty.append(begin);
      return;
    }
    empty.replaceChildren(
      node(
        'p',
        'library-note',
        failed
          ? 'Archives illisibles : ' + failed
          : filter.media === 'bobine'
            ? 'Aucune bobine ici : « Enregistrer », dans la Bobine, en range une dans les Archives.'
            : filter.media !== 'all' || filter.conversation !== 'all'
            ? 'Aucune création de ce type ici.'
            : 'Aucune création pour l’instant. Les images, vidéos et sons faits dans le Studio ou dans un chat arrivent ici.',
      ),
    );
  }
  function render() {
    const gone = paintFilters();
    paintGrid();
    if (gone) onFilter({ ...filter });
  }
  function choose(change) {
    // Another filter: a question left open is not found again later on a take that comes back.
    unask();
    Object.assign(filter, change);
    // Another project: every conversation of it.
    if ('project' in change && !('conversation' in change)) filter.conversation = 'all';
    render();
    onFilter({ ...filter });
  }
  /** The creations again, from the server (every conversation, and the one open if not saved yet). */
  async function refresh() {
    const asked = ++version,
      open = state.conversationId
        ? `&conversation=${encodeURIComponent(state.conversationId)}&project=${encodeURIComponent(state.projectId || 'inbox')}`
        : '';
    try {
      const result = await (await api('library?images=0' + open)).json();
      if (asked !== version) return;
      runs = byTake(result.runs ?? []);
      bobines = (result.bobines ?? []).filter(bobine => bobine?.archived);
      failed = '';
    } catch (error) {
      if (asked !== version) return;
      runs = [];
      bobines = [];
      failed = error.message;
    }
    // Only the tiles of these creations are kept; a question on one gone goes with it.
    const keys = new Set([...runs.map(keyOf), ...bobines.map(reelKey)]);
    for (const key of [...cards.keys()]) if (!keys.has(key)) cards.delete(key);
    if (asking && !keys.has(keyOf(asking.kept.record))) unask();
    render();
  }
  return {
    /** Reopen the current selection, or start a fresh view of an explicitly requested project. */
    async show({ project } = {}) {
      unask();
      if (project !== undefined) Object.assign(filter, { project, media: 'all', conversation: 'all' });
      render();
      // The fil at its head says it at once.
      onFilter({ ...filter });
      await refresh();
    },
    refresh,
    render,
    filter: () => ({ ...filter }),
    /**
     * The fil in the Pellicule (its menus): a project or a conversation chosen there narrows the
     * sheet (`{ project }`, `{ conversation }`); it opens nothing.
     */
    choose,
    /**
     * How many takes a line of the menus of the fil stands for: those of the kind shown, of a
     * project (`all`: every one) or of a conversation; `media` another kind.
     */
    count: ({ project = 'all', conversation = 'all', media = filter.media } = {}) =>
      filtered(runs, { project, conversation, media }).length + reelsShown({ project, conversation, media }).length,
    /** Leaving the Pellicule: the sound that plays stops. */
    hush,
  };
}
