/**
 * Ce qu'une prise montre d'elle sur la piste : ses images tout du long, et l'onde de son son, lues une fois au serveur (deux à
 * la fois). `b` : la bobine (montage.mjs).
 */
import { framesAlong, takeSeconds, waveMask } from '../montage-model.mjs';

// (0.6.459, Bobine Pro, B01) Two pixels between two takes of the timeline (four before); a picture of a take every 62,
// as high (studio/bobine.css).
export const GAP = 2;
const FRAME = 44;

export function setupFilms(b) {
  // (0.6.459, Bobine Pro, B01) The films of the takes the timeline shows (filmFor), by their address without its key:
  // { film } once read, { asking } while it is, { failed } when it could not be (asked again when the page is opened
  // again); two asked at once. The waves drawn of them, by take and what of it is shown (waveOf).
  const films = new Map(),
    filmsWanted = [],
    masks = new Map();
  let filmsAsked = 0;
  /** The address of the film of the output of a take, without its key: what its film is kept by; '' without one. */
  const filmKey = output => (typeof output?.filmUrl === 'string' ? output.filmUrl.split('?')[0] : '');
  /**
   * The film of the output of a take once read, { rate, sound, levels, frames, stripUrl }, else null. Asked to the
   * server the first time (two at once): its pieces are painted when it comes (paintPiece), nothing else is drawn again.
   */
  function filmFor(output) {
    const key = filmKey(output);
    if (!key || typeof b.takeFilm !== 'function') return null;
    const known = films.get(key);
    if (known) return known.film ?? null;
    films.set(key, { asking: true });
    filmsWanted.push({ key, url: output.filmUrl });
    askFilms();
    return null;
  }
  function askFilms() {
    while (filmsAsked < 2 && filmsWanted.length) {
      const { key, url } = filmsWanted.shift();
      filmsAsked++;
      void Promise.resolve()
        .then(() => b.takeFilm(url))
        .then(read => {
          const levels = Array.isArray(read?.levels) ? read.levels.map(Number) : [],
            frames = Number.isInteger(read?.frames) && read.frames > 0 && typeof read?.stripUrl === 'string' ? read.frames : 0;
          films.set(key, { film: { rate: Number(read?.rate) || 12, sound: read?.sound === true && levels.length > 0, levels, frames, stripUrl: frames ? read.stripUrl : '' } });
        })
        // (Not read: its piece keeps its thumbnail, without a wave.)
        .catch(() => films.set(key, { failed: true }))
        .finally(() => {
          filmsAsked--;
          for (const entry of b.live.films?.get(key) ?? []) paintPiece(entry);
          askFilms();
        });
    }
  }
  /** The wave of `film` for what the piece of `item` shows of it, `width` pixels wide (waveMask), kept: a take dragged does not draw it again. */
  function waveOf(film, item, width) {
    const most = width > 0 ? Math.min(600, Math.max(24, Math.ceil(width / 2))) : 160,
      key = [filmKey(b.outputOf(item.source)), item.from, item.to, most].join('|');
    let mask = masks.get(key);
    if (mask === undefined) {
      if (masks.size >= 400) masks.clear();
      mask = waveMask(film.levels, { rate: film.rate, from: item.from, to: item.to, most });
      masks.set(key, mask);
    }
    return mask;
  }
  /**
   * What a take shows on its piece of the timeline (`entry`: { item, record, frames, wave }, as the timeline laid them):
   * its pictures along it, one every 62 px (those of its strip once read; its thumbnail until then, and for an image),
   * and the wave of its sound under them (a sound: on all of it), flat when it has none.
   */
  function paintPiece(entry) {
    const { item, record, frames, wave } = entry;
    const film = filmFor(b.outputOf(item.source)),
      width = b.laneWidth > 0 ? (b.laneWidth * (item.to - item.from)) / b.span() - GAP : 0;
    if (wave) {
      const still = item.kind === 'image',
        mask = !still && film?.sound ? waveOf(film, item, width) : '';
      wave.dataset.state = mask ? 'sound' : still || (film && !film.sound) ? 'flat' : '';
      wave.style.setProperty?.('--wave', mask || 'none');
    }
    if (!frames || !(width > 0)) return;
    const picture = b.pictureOf(record),
      strip = film?.frames ? film : null,
      // (Mesurée une fois pour toutes par paintFilms : relue ici, chaque plan faisait refaire la mise en page.)
      side = b.laneSide || FRAME,
      along = framesAlong({ width, side, from: item.from, to: item.to, seconds: record ? takeSeconds(record) : 0, frames: strip?.frames ?? 0 }),
      peinte = [side, strip?.stripUrl ?? picture, along].join('|');
    if (entry.peinte === peinte) return;
    entry.peinte = peinte;
    frames.replaceChildren(
      ...along.map(index => {
        const cell = b.node('span', 'montage-piece-frame');
        cell.style.width = side + 'px';
        if (index >= 0) {
          cell.style.backgroundImage = `url("${strip.stripUrl}")`;
          cell.style.backgroundSize = `${strip.frames * side}px ${side}px`;
          cell.style.backgroundPosition = `${-index * side}px 0`;
        } else if (picture) cell.style.backgroundImage = `url("${picture}")`;
        return cell;
      }),
    );
  }
  /** La page rouverte : ceux qui n'ont pas pu être lus sont redemandés. */
  function relireLesFilms() {
    for (const [key, known] of films) if (known.failed) films.delete(key);
  }
  return { filmKey, paintPiece, relireLesFilms };
}
