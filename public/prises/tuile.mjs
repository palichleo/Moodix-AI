/** La tuile d’une prise ou d’une bobine dans la grille des Archives (ses pièces : take-tile.mjs). */
import { pictureLook, sendColors, tintOf } from '../thumbnails.mjs';
import { layoutCaption } from '../layout-boxes.mjs';
import { filmStrip, posterOf } from '../reel-pictures.mjs';
import { castKind, keepMark, lengthText, marked, opinionsOf as tileOpinions, paintMarks as paintTile, paintWave as paintBars, sameTake, shadeOf, soundOf, takeTile, tileParts, watchMarks } from '../take-tile.mjs';
import { NAMES, mediaOf, outputOf, takeId, secondsOf, shortDate } from './rangees.mjs';

export function setupTuiles(a) {
  // (0.6.622) The kind of a take as its fiche writes it, in capitals; a sound by what it is.
  const KIND_WORDS = { image: 'IMAGE', video: 'VIDÉO', object: 'OBJET 3D' };
  const kindWord = (record, media) =>
    media === 'audio'
      ? /musi|ace-?step|song/i.test(record.workflowName || '')
        ? 'MUSIQUE'
        : 'BRUITAGE'
      : KIND_WORDS[media];
  /**
   * (0.6.622) What a tile says of its kind. (0.6.923, maquette « les boutons d'une prise ») A clip, an object: its
   * full pictogram before its number, nothing written (take-tile.mjs, kindOf); a sound, which has no picture: its
   * pictogram and its length at its bottom left; nothing for an image. The length of a clip is in its fiche and in its
   * window.
   */
  /** (0.6.830) The length of a clip or of a sound, as its fiche and the tile of a sound write it ('' for others). */
  const lengthOf = (record, media) =>
    media === 'video' || media === 'audio' ? lengthText(secondsOf(record)) : '';
  /** Where a take was made: its project and its conversation (`joiner` between them), or why it has none. */
  const whereOf = (record, joiner) =>
    record.legacy
      ? 'Sans conversation'
      : record.unsaved
        ? 'Conversation non enregistrée'
        : a.projectName(record.projectId) + joiner + a.titleOf(record.conversationId);
  // (A screen without a pointer: the marks of every tile are made with it.)
  const ALWAYS_SEEN = globalThis.matchMedia?.('(hover: none)')?.matches === true;
  /**
   * (0.6.830) « J'aime » and « Je n'aime pas » of a tile, before its star: made the first time they can be seen (the
   * pointer or the keyboard on the tile, an opinion given), not with the tile. (0.6.924) « En faire un personnage » and
   * « En faire un lieu » left the tile: they are in the window of the image.
   */
  function opinionsOf(kept) {
    // (0.6.841) The same buttons as on a take of the Studio (take-tile.mjs).
    tileOpinions(kept, {
      node: a.node,
      icon: a.icon,
      given: outputOf(kept.record).opinion,
      press: name => void mark(kept, { opinion: outputOf(kept.record).opinion === name ? null : name }),
    });
  }
  /**
   * (0.6.622, maquette D1) A tile, the same for every kind of take: its picture, nothing written on it but, each at its
   * place, its number at its top left, always there (« la prise 147 » can be said aloud without opening it); under the
   * pointer, (0.6.830) the star at its top right, « J'aime » and « Je n'aime pas » at its bottom right (each stays in
   * sight once given). A sound is a square dark tile, its wave in ivory and its name, small and grey, under its
   * number. A click opens the take in its window; half a second under the pointer, its fiche comes under it.
   */
  function build(record) {
    // (0.6.841) Its pieces are those of a take of the Studio (take-tile.mjs): one tile for both.
    const media = mediaOf(record),
      output = outputOf(record),
      // (A sound: its name, its wave and its length, as the tile lays them.)
      sound = media === 'audio' ? soundOf(record) : null,
      kept = Object.assign(takeTile({ node: a.node, icon: a.icon, media, sound, chooses: true }), { record }),
      { card, pick } = kept;
    card.dataset.id = record.id;
    // (0.6.623) Maj + clic: every take from the last chosen; Ctrl + clic, or a click while takes are chosen: this one
    // chosen or let go; else it opens.
    pick.onclick = event => {
      if (event?.shiftKey) return void a.stretch(kept);
      if (event?.ctrlKey || event?.metaKey || a.choosing()) return void a.toggle(kept);
      openTake(kept);
    };
    // (0.6.830) Between its number and its foot, over its picture and never taking the pointer from it: the name and
    // the wave of a sound. Laid out by the tile (prises/tuile.css): nothing of it can stand on what is around it. (0.6.923)
    // The kind of a clip or of an object is said before its number (take-tile.mjs, kindOf).
    // Its wave, read by the server from its file (waveOf) once the tile is on screen: flat until then.
    if (media === 'audio') kept.lacks = Boolean(output.waveUrl);
    else {
      // (0.6.598) Its thumbnail, never its original nor a player of the browser: until it comes, the gradient of the
      // tile (prises/tuile.css), which it covers in a tenth of a second. Without one, it is made from the file, off the page,
      // once the tile is on screen (`lacks`). (0.6.622) An object in 3D: from the picture beside its GLB.
      const picture = a.node('img');
      Object.assign(picture, { alt: '', loading: 'lazy', decoding: 'async' });
      picture.hidden = true;
      picture.onload = () => seen(kept);
      kept.picture = picture;
      pick.append(picture);
      const url = pictureOf(record, media);
      if (url) show(kept, url);
      else kept.lacks = wanting(record, media);
    }
    // (0.6.830) Its foot: « ▣ 3 » of a pile (paintPile) and the kind of a sound at its left, « J'aime » and « Je n'aime
    // pas » at its right (opinionsOf), as in the window of a take; what does not fit beside them goes to a line above.
    // (Its number written by tile, at each reading: it may change, its conversation moved to another project.)
    // (0.6.623) A button: « Choisir la prise 147 ». While takes are chosen, its small box shows, ticked once chosen.
    kept.number.onclick = event => (event?.shiftKey ? a.stretch(kept) : a.toggle(kept));
    // (0.6.830, « bouton like et dislike en bas à droite, le bouton favori en haut à droite, dans tous les médias »)
    // The star, « J'aime » and « Je n'aime pas » of the window of a take (media-window.mjs): the same drawings, the
    // same names, the same marks kept with the take (one opinion at most).
    kept.star.onclick = () => void mark(kept, { favorite: outputOf(kept.record).favorite !== true });
    card.append(...tileParts(kept));
    if (a.castOf) castKind(kept, a.castOf(record), { icon: a.icon });
    if (ALWAYS_SEEN) opinionsOf(kept);
    // (0.6.623) No bin on the take any more: it is chosen, then « Supprimer » in the bar of the choice.
    // (0.6.622) Its fiche, half a second after the pointer came, or the keyboard.
    card.addEventListener?.('pointerenter', () => {
      opinionsOf(kept);
      a.hover(kept);
    });
    card.addEventListener?.('focusin', () => opinionsOf(kept));
    card.addEventListener?.('pointerleave', () => a.unhover(kept));
    // (0.6.928) A right click, or the menu key: the menu of the take of the Studio (its actions, « Ouvrir »,
    // « Supprimer »), not the browser's.
    card.oncontextmenu = event => {
      if (!a.takeMenu) return;
      event.preventDefault?.();
      a.hideFiche();
      a.takeMenu(kept.record, card, pick, { gone: () => void forgotten(kept.key) });
    };
    pick.addEventListener?.('focus', () => pick.matches?.(':focus-visible') && a.hover(kept));
    pick.addEventListener?.('blur', () => a.unhover(kept));
    a.owners.set(card, kept);
    return kept;
  }
  /**
   * (0.6.622) A take opened in its window; the takes shown, which its arrows go through. (0.6.921, son idée du 14/12)
   * They are its thread, the fil and the scene too: the sheet as its filters leave it, across projects with « Tous les
   * projets », within a project, a conversation, « Je n'aime pas », a search… (media-window.mjs, threadFor).
   */
  function openTake(kept) {
    a.hideFiche();
    a.viewOutput(kept.record, kept.record.outputIndex ?? 0, undefined, {
      list: () => a.shownList(),
      at: () => a.shownList().indexOf(kept.record),
      thread: () => a.shownList(),
    });
  }
  /** (0.6.622) The picture of a tile: its thumbnail; an object's, made from the picture beside its GLB, once kept. */
  const pictureOf = (record, media) => {
    const output = outputOf(record);
    if (media === 'object') return output.thumbUrl && output.thumbUrl !== output.pictureUrl ? output.thumbUrl : '';
    return output.thumbUrl || '';
  };
  /**
   * (0.6.598) Whether a take without a thumbnail can have one made from its file (a picture or a clip of Moodix);
   * (0.6.622) an object in 3D from its picture.
   */
  const wanting = (record, media) => {
    const output = outputOf(record);
    if (record.provider !== 'native') return false;
    if (media === 'object') return Boolean(output.pictureUrl);
    return (media === 'image' || media === 'video') && Boolean(output.originalUrl);
  };
  /**
   * (0.6.598) The picture of a tile at `url`. The first time, it covers the gradient once loaded and decoded (seen),
   * at once when the browser already holds it; another one (made again) takes its place once it is there.
   */
  function show(kept, url) {
    if (!kept.picture || kept.src === url) return;
    kept.src = url;
    kept.lacks = false;
    if (a.watching) a.watching.unobserve(kept.card);
    const { picture } = kept;
    picture.hidden = false;
    picture.src = url;
    if (!kept.shown && picture.complete && picture.naturalWidth) {
      kept.shown = true;
      picture.classList.add('is-shown');
    }
  }
  /**
   * (0.6.598) A picture of a tile loaded: shown, decoded first (it fades in over the gradient, prises/tuile.css). What its
   * thumbnail says, read once in a while: black (a clip's, kept before 0.5.125), made again from its clip; its colors,
   * when the server has none, kept with it.
   */
  function seen(kept) {
    const { picture } = kept;
    if (!kept.shown) {
      const done = () => {
        kept.shown = true;
        picture.classList.add('is-shown');
      };
      if (picture.decode) picture.decode().then(done, done);
      else done();
    }
    const record = kept.record,
      output = outputOf(record);
    if (kept.media === 'object' || !output.thumbUrl || kept.src !== output.thumbUrl || tintOf(output.colors)) return;
    idle(() => {
      if (kept.record !== record || tintOf(output.colors)) return;
      const look = pictureLook(picture);
      if (!look) return;
      if (look.blank) return void (kept.media === 'video' && a.want(kept, 'heal'));
      output.colors = look.colors;
      tint(kept, look.colors);
      void sendColors(a.api, record, record.outputIndex ?? 0, look.colors);
    });
  }
  const idle = work =>
    globalThis.requestIdleCallback ? requestIdleCallback(work, { timeout: 1000 }) : setTimeout(work, 0);
  /** (0.6.598) The colors of the gradient of a tile (tintOf), in its variables. */
  function tint(kept, colors) {
    const four = tintOf(colors),
      said = four?.join(',') ?? '';
    if (!four || kept.tint === said) return;
    kept.tint = said;
    four.forEach((color, at) => kept.card.style?.setProperty?.('--tint-' + (at + 1), color));
  }
  /** (0.6.622) The wave of a sound, read by the server from its file (waveOf), drawn in the bars of its tile. */
  async function readWave(kept) {
    const url = outputOf(kept.record).waveUrl;
    if (!url || typeof globalThis.fetch !== 'function') return;
    const answer = await fetch(url);
    if (!answer.ok) return;
    const { levels } = await answer.json();
    kept.lacks = false;
    a.watching?.unobserve(kept.card);
    paintWave(kept, Array.isArray(levels) ? levels : null);
  }
  /** Its levels (from 0 to 1) in its bars, as many as it has; none known: a flat wave. */
  function paintWave(kept, levels) {
    kept.levels = levels;
    paintBars(kept, levels);
  }
  // (0.6.622) ------------------------------------------------- the star and « Je n'aime pas » of a tile
  /** As its take says them (kept with it: moodix-store/prises.rs); the star stays in sight on a favorite. */
  function paintMarks(kept) {
    if (!kept.star) return;
    const output = outputOf(kept.record);
    // (0.6.830) An opinion given is seen: its buttons made now, if they were not.
    if (output.opinion) opinionsOf(kept);
    // (0.6.625) « Je n'aime pas » shown among other takes: paler; (0.6.830) not when AVIS shows them alone.
    paintTile(kept, output, { pale: a.filter.opinions?.size !== 1 });
  }
  /**
   * A star or « Je n'aime pas » pressed on a tile: shown at once, kept with the take (POST /api/gallery/mark, as the
   * window of a take keeps it), put back as it was when the server refuses it, the refusal said. (0.6.841) By the
   * piece the Studio and the window of a take keep theirs with (take-tile.mjs, keepMark): each says it to the others.
   */
  const mark = (kept, change) => keepMark(a.api, kept.record, kept.record.outputIndex ?? 0, change, a.notice);
  /**
   * (0.6.841) A mark given or taken back, here or elsewhere (a take of the Studio, the window of a take): the take of
   * the sheet that is the same one says it at once, its tile drawn again, AVIS counted again.
   */
  a.own = false;
  watchMarks(told => {
    // (The takes chosen marked together: drawn once by who marks them, markAll.)
    if (a.own) return;
    for (const record of a.runs) {
      if (!sameTake(record, told) || (record.outputIndex ?? 0) !== told.index) continue;
      const output = outputOf(record);
      if (output !== told.output) marked(output, told.change);
      // (Shown elsewhere meanwhile: the sheet is drawn from its takes when the Archives come back.)
      if (a.state.view && a.state.view !== 'library') continue;
      const kept = a.cards.get(keyOf(record));
      if (kept?.record === record) {
        paintMarks(kept);
        remarked(kept);
      } else a.paintGrid({ keep: true });
    }
  });
  /**
   * (0.6.624) A pile folded shows its favorite, else its newest: a star given or taken on it may show another one.
   * (0.6.625) The numbers of AVIS follow the marks, and a take « Je n'aime pas » leaves « Tout »: the sheet is drawn
   * again at once, the take where it was on the screen; the focus it had goes to the tile now at its place.
   */
  function remarked(kept) {
    const had = kept.card.contains?.(globalThis.document?.activeElement),
      at = a.model.findIndex(item => item.key === kept.key);
    a.paintGrid({ keep: true, anchor: kept.key });
    if (!had || a.inPage.get(kept.key) === kept) return;
    const now =
      (kept.pile && a.model.find(item => item.pile?.id === kept.pile.id)) || a.model[Math.min(at, a.model.length - 1)];
    if (now?.record) focusKey(now.key);
  }
  /** (0.6.598) A take of the sheet in hand: its row put in the page if it is not, its picture focused. */
  /** Une prise supprimée par son menu : la main à celle qui prend sa place, comme après la bande du choix. */
  async function forgotten(key) {
    const tiles = () => a.model.filter(item => item.record),
      at = tiles().findIndex(item => item.key === key);
    await a.refresh();
    const held = globalThis.document?.activeElement;
    if (at < 0 || (held && held !== globalThis.document.body)) return;
    const next = tiles()[at] ?? tiles().at(-1);
    if (next) focusKey(next.key);
  }
  function focusKey(key) {
    a.focused = key;
    a.paintWindow(true);
    a.cards.get(key)?.pick.focus?.();
  }
  const keyOf = record => [record.conversationId, record.id, record.outputIndex ?? 0, outputOf(record).originalUrl || ''].join('|');
  // (0.6.154) A bobine: drawn again when it is put in the Archives again.
  // (0.6.160) And when the picture of one of its takes comes (a clip whose small picture was just made).
  // (0.6.444) And when the bobine its click opens changes: its length, its takes, its format (the width of its card),
  // said by the server of the bobine as it is now (moodix-store/bobines/mod.rs).
  const reelKey = bobine =>
    ['bobine', bobine.project, bobine.id, bobine.archived.at, bobine.name, bobine.format, ...reelPictures(bobine).map(record => posterOf(record) || takeId(record))]
      .concat(bobine.archived.seconds, bobine.archived.plans)
      .join('|');
  const reelPictures = bobine => bobine.archived.pictures
    .map(source => a.takesById.get(`${source.conversationId}/${source.runId}/${source.output ?? 0}`))
    .filter(Boolean);
  function reel(bobine, key = reelKey(bobine)) {
    let kept = a.cards.get(key);
    if (kept) {
      // (0.6.598) The last seen at the end of the tiles kept.
      a.cards.delete(key);
      a.cards.set(key, kept);
      return kept;
    }
    const { archived } = bobine,
      card = a.node('article', 'library-tile is-bobine'),
      pick = a.node('button', 'library-pick'),
      records = reelPictures(bobine),
      pictures = records.map(posterOf).filter(Boolean),
      strip = filmStrip(a.node, 'library-reel', pictures),
      count = archived.plans + (archived.plans > 1 ? ' prises' : ' prise'),
      length = lengthText(archived.seconds);
    card.dataset.media = 'bobine';
    card.dataset.id = bobine.id;
    // (0.6.923) At its bottom left, as the label of a sound: its pictogram, its name and its length, over the shadow of
    // its foot (take-tile.mjs, shadeOf).
    const said = a.node('span', 'library-type is-reel');
    said.setAttribute('aria-hidden', 'true');
    said.append(a.icon('pl-bob'), a.node('span', 'library-reel-name', [bobine.name, length].filter(Boolean).join(' · ')));
    pick.type = 'button';
    pick.setAttribute(
      'aria-label',
      [`Bobine ${bobine.name}`, length, count, 'enregistrée le ' + shortDate(archived.at), 'l’ouvrir dans le Studio']
        .filter(Boolean)
        .join(' · '),
    );
    pick.dataset.tip = 'Ouvrir dans le Studio';
    // (0.6.623) Never chosen: while takes are, a click on it does nothing.
    pick.onclick = () => void (a.choosing() || a.openBobine?.({ project: bobine.project, id: bobine.id }));
    pick.append(strip);
    card.append(pick, shadeOf(a.node), said);
    kept = { card, pick, key, records, lacks: pictures.length < records.length };
    a.cards.set(key, kept);
    a.owners.set(card, kept);
    return kept;
  }
  /** The tile of a take, kept or made; what it says follows the drawing of the sheet (its filter, its reading). */
  function tile(record, key = keyOf(record)) {
    let kept = a.cards.get(key);
    if (kept) a.cards.delete(key);
    else kept = Object.assign(build(record), { key });
    a.cards.set(key, kept);
    if (kept.record === record && kept.drawn === a.drawn) return kept;
    kept.record = record;
    kept.drawn = a.drawn;
    // Its project said, (0.6.625) unless one project alone is shown.
    const where = record.legacy
      ? 'Sans conversation'
      : record.unsaved
        ? 'Conversation non enregistrée'
        : (a.filter.projects?.size === 1 ? '' : a.projectName(record.projectId) + ' · ') + a.titleOf(record.conversationId);
    // For a screen reader, everything at once: its take (its kind without one), its prompt, where it was made and when.
    const output = outputOf(record),
      take = output.take;
    // (0.6.348) Its number may change from one reading to the next (its conversation gone to another project, a
    // project deleted): the card is kept. (0.6.622) Alone, at its top left; none, none written.
    const number = Number.isInteger(take) ? String(take) : '';
    if (kept.numberText.textContent !== number) {
      kept.numberText.textContent = number;
      // (0.6.623) Without a number, its label shows only while takes are chosen: its box alone.
      const said = number ? 'Choisir la prise ' + number : 'Choisir cette prise';
      kept.number.setAttribute('aria-label', said);
      kept.number.dataset.tip = said;
    }
    kept.number.hidden = !number;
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
    paintMarks(kept);
    // (0.6.598) Its colors and its thumbnail as the server says them now (one made elsewhere since, made again).
    tint(kept, output.colors);
    if (kept.picture) {
      const url = pictureOf(record, kept.media);
      if (url) show(kept, url);
      else if (!kept.src) kept.lacks = wanting(record, kept.media);
    }
    return kept;
  }
  Object.assign(a, { kindWord, lengthOf, whereOf, openTake, pictureOf, show, tint, readWave, paintMarks, focusKey, keyOf, reelKey, reelPictures, reel, tile, wanting });
}
