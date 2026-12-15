import { layoutCaption } from '../public/layout-boxes.mjs';
import { problem } from './engine.mjs';
import { CAPABLE, KINDS } from './model-wording.mjs';

/**
 * (0.6.944) What the user thinks of their takes: the star (« Favoris »), « J’aime », « Je n’aime pas »
 * (lib/gallery.mjs, mark). The chat model is told of it when the user speaks of it (« anime mon favori », « dans le
 * style de celles que j’aime »), and only then: given at every message, what they liked once would be made again and
 * again. The application reads their words itself: a tool would be one more definition for the local model to read at
 * every request, and a small one does not always call it.
 */
export const MARKS = ['favorite', 'like', 'dislike'];

// A take as the user calls it, with three words at most after it (« les images de renard que j'aime »). The mark must
// be said of takes: « ce que j'aime pas, c'est le fond », « j'aime bien, garde la lumière » are remarks.
const TAKE =
  String.raw`(?<!\p{L})(?:celles?|ceux|celui|images?|photos?|vidéos?|videos?|clips?|prises?|plans?|sons?|` +
  String.raw`musiques?|objets?|essais?|versions?|créations?)(?: [\p{L}\p{N}'-]+){0,3}?`;
// The same in English (« the ones I like », « images that I liked »).
const ONES =
  String.raw`(?<!\p{L})(?:ones?|those|takes?|images?|pictures?|videos?|shots?|clips?)` +
  String.raw`(?: that)? i (?:really )?`;
// The name of the mark itself, as the page writes it (« mes J'aime », « les prises « Je n'aime pas » »).
const NAMED = String.raw`(?<!\p{L})(?:mes|les|des|un|en|prises?|images?|vidéos?|marquée?s?) (?:["«“] ?)?`;
const words = (...patterns) => patterns.map(pattern => new RegExp(pattern, 'gu'));
const SAID = {
  dislike: words(
    TAKE + String.raw` que (?:je n'|j')(?:aime (?:\p{L}+ )?(?:pas|plus)|ai (?:\p{L}+ )?pas (?:\p{L}+ )?aimé)`,
    TAKE + String.raw` que (?:je déteste|j'ai détesté)`,
    TAKE + String.raw` qui (?:ne )?(?:me pla[iî]\p{L}*|m'(?:a|ont)) pas`,
    NAMED + String.raw`je n'aime pas(?!\p{L})`,
    String.raw`(?:évite|oublie|écarte|enlève|sans)\p{L}* (?:tout )?ce que (?:je n'|j')aime pas`,
    ONES + String.raw`(?:don't|do not|didn't|did not) like`,
    String.raw`(?<!\p{L})disliked?(?!\p{L})`,
  ),
  like: words(
    TAKE + String.raw` que j'(?:ai |avais )?(?:(?:bien|vraiment|beaucoup|le plus) )?(?:aim|ador|liké)`,
    TAKE + String.raw` qui (?:me pla[iî]|m'(?:a|ont) (?:bien |vraiment )?plu)`,
    NAMED + String.raw`j'aime(?!\p{L})`,
    ONES + String.raw`(?:like|love)d?(?!\p{L})`,
    String.raw`(?<!\p{L})(?:likée?s?|(?:mes|les|my) likes)(?!\p{L})`,
  ),
  favorite: words(
    // (Not « favorise les plans larges ».)
    String.raw`(?<!\p{L})(?:favori(?:s|te|tes|to|tos|ta|tas)?|favourites?|starred)(?!\p{L})`,
    // « mon image préférée », « celle que je préfère »; not « je préfère la 12 », nor « ton film préféré ».
    String.raw`(?<!\p{L})(?:mon|ma|mes)(?: [\p{L}\p{N}'-]+){0,3}? (?:préférée?s?|preferees?)(?!\p{L})`,
    TAKE + String.raw` que (?:je préfère|j'ai préféré)`,
    String.raw`(?<!\p{L})coups? de c(?:œ|oe)ur(?!\p{L})`,
  ),
};
// What they like as a whole: the three are told.
const TASTES =
  /(?<!\p{L})(?:mes go[uû]ts|mes avis|my tastes?|qui (?:pourrait )?me plai(?:se|ra|ront|rait|raient|re))(?!\p{L})/u;

// A mark to set or to take off: « mets la prise 2 dans mes favoris », « retire-la des favoris », « mets un « J'aime » à la
// 3 ». Not « mets de la musique sur ma vidéo préférée », nor « fais un film avec mes favoris ».
const MARKING = new RegExp(
  String.raw`(?<!\p{L})(?:me(?:ts?|ttre|ttez)|r?ajout|marqu|pass|class|gard|retir|enl[eè]v|ôt|add|put|mark|remove)\p{L}*` +
    String.raw`(?:[ -][^.!?]{0,80}?)?[ -]` +
    String.raw`(?:(?:en|aux?|dans|des?|comme|parmi|un|une|le|as|to|from) (?:(?:mes|les|vos|my|the) )?["«“]? ?|["«“] ?)` +
    String.raw`(?:favori|favourite|coups? de c|j'aime|je n'aime pas)` +
    String.raw`|(?<!\p{L})(?:un)?(?:like|star)r? (?:la |le |les |take |this |it)`,
  'u',
);

/** The words of a message, on one line, as they are looked for: lower case, one kind of apostrophe. */
function plain(message) {
  const content = message?.content,
    text =
      typeof content === 'string'
        ? content
        : (Array.isArray(content) ? content : [])
            .map(part => (typeof part?.text === 'string' ? part.text : ''))
            .join(' ');
  return text.normalize('NFC').toLowerCase().replace(/[’ʼ´]/g, "'").replace(/\s+/g, ' ');
}

/**
 * The marks the user speaks of in their last message, or in the one before it (« montre-moi mes favoris », then « et
 * les vidéos ? »): some of MARKS, in their order, none most of the time.
 */
export function marksAsked(messages) {
  const asked = new Set();
  for (const message of (Array.isArray(messages) ? messages : [])
    .filter(item => item?.role === 'user' && !item.internal)
    .slice(-2)) {
    let text = plain(message);
    if (TASTES.test(text)) for (const mark of MARKS) asked.add(mark);
    // (« Celles que j'aime pas » holds « celles que j'aime »: what is not liked is read first, and taken out.)
    for (const [mark, patterns] of Object.entries(SAID))
      for (const pattern of patterns) {
        const left = text.replace(pattern, ' ');
        if (left !== text) asked.add(mark);
        text = left;
      }
  }
  return MARKS.filter(mark => asked.has(mark));
}

/**
 * The tool that sets a mark, or takes it off: offered when the last message asks for it (a local model given fewer tools
 * follows them better), null otherwise. Without it, told it could not, Qwen3.5 9B answered « J'ai ajouté la PRISE 2 à
 * tes favoris » all the same. `capable`: the words of a large remote model (lib/model-wording.mjs).
 */
export const MARK_TOOL = 'mark_takes';
export function markToolFor(messages, { capable = false } = {}) {
  const last = (Array.isArray(messages) ? messages : []).findLast(item => item?.role === 'user' && !item.internal);
  if (!last || !MARKING.test(plain(last))) return null;
  return {
    type: 'function',
    function: {
      name: MARK_TOOL,
      description: capable
        ? 'Set a mark of the user on takes of the project, or take it off, when they ask for it: favorite (the star, ' +
          '« Favoris »), like (« J’aime ») or dislike (« Je n’aime pas »); a take has one of these last two at most. ' +
          'Nothing is generated.'
        : 'Set or remove the mark the user asks for on takes: favorite (« Favoris »), like (« J’aime »), dislike ' +
          '(« Je n’aime pas »). Nothing is generated.',
      parameters: {
        type: 'object',
        properties: {
          takes: {
            type: 'array',
            items: { type: 'integer', minimum: 1 },
            minItems: 1,
            maxItems: MOST_MARKED,
            description: 'The numbers of the takes (« Prise n »).',
          },
          mark: { type: 'string', enum: MARKS },
          remove: { type: 'boolean', description: 'true to take the mark off.' },
        },
        required: ['takes', 'mark'],
        additionalProperties: false,
      },
    },
  };
}
const MOST_MARKED = 50;

/**
 * What the page is sent (`local_tool_request`) for a call of it: the takes found in the project (`takes`: server.mjs,
 * projectTakes) with the marks they have, and what to change; refused, in words the model is told, for a number that is
 * none, or when there is nothing left to change (a model that made its call again would do so without end).
 */
export function markRequest(call, takes, erased = new Set()) {
  let args = null;
  try {
    args = JSON.parse(call?.function?.arguments ?? '');
  } catch {
    // (Said below.)
  }
  const numbers = [...new Set(Array.isArray(args?.takes) ? args.takes : [])],
    remove = args?.remove === true;
  if (
    !MARKS.includes(args?.mark) ||
    !numbers.length ||
    numbers.length > MOST_MARKED ||
    numbers.some(number => !Number.isInteger(number) || number < 1)
  )
    throw problem(`${MARK_TOOL} demande des numéros de prise (takes) et un avis (mark) : ${MARKS.join(', ')}.`, 400);
  const found = numbers.map(number => {
    const take = takes.find(item => item.take === number && !item.trashed);
    if (take) return take;
    if (erased.has(number)) throw problem(`La prise ${number} a été supprimée définitivement.`, 400);
    throw problem(`La prise ${number} n’existe pas dans ce projet.`, 400);
  });
  if (found.every(take => hasMark(take, args.mark) !== remove))
    throw problem('C’est déjà ainsi, rien à changer : dis-le à l’utilisateur en une phrase.', 400);
  return {
    kind: 'mark',
    call,
    mark: args.mark,
    remove,
    change: args.mark === 'favorite' ? { favorite: !remove } : { opinion: remove ? null : args.mark },
    takes: found.map(({ take, id, index, conversationId, favorite, opinion }) => ({
      take,
      id,
      index,
      conversationId,
      ...(favorite ? { favorite } : {}),
      ...(opinion ? { opinion } : {}),
    })),
  };
}

/** Whether a take, or an output of the gallery, has a mark. */
export const hasMark = (take, mark) => (mark === 'favorite' ? take.favorite === true : take.opinion === mark);

/**
 * The takes of the project that have the marks `asked`: [{ mark, takes, total }], the newest first, `per` of each kind
 * (image, video, sound, object) at most, each take once. `takes`: those of the project, as the server numbers them
 * (server.mjs, projectTakes); one in the bin is left out. Asked for their favourites alone, with none, their « J’aime »
 * are told too, and the other way round: « mes préférées » may be either.
 */
export function markedTakes(takes, asked, { per = 12 } = {}) {
  if (!asked.length) return [];
  const own = takes.filter(take => !take.trashed).sort((a, b) => b.take - a.take),
    some = mark => own.some(take => hasMark(take, mark)),
    wanted = new Set(asked);
  for (const [one, other] of [
    ['favorite', 'like'],
    ['like', 'favorite'],
  ])
    if (wanted.has(one) && !some(one) && some(other)) wanted.add(other);
  const told = new Set();
  return MARKS.filter(mark => wanted.has(mark)).map(mark => {
    const all = own.filter(take => hasMark(take, mark) && !told.has(take)),
      counted = {},
      kept = all.filter(take => (counted[take.mediaType] = (counted[take.mediaType] ?? 0) + 1) <= per);
    for (const take of all) told.add(take);
    return { mark, takes: kept, total: all.length };
  });
}

// How much of the prompt that made a take is told: all of them share `budget` characters, `most` each at most.
const LENGTHS = { capable: { budget: 6000, most: 300 }, rails: { budget: 2000, most: 160 } };
const LEAST = 60;
/** The prompt of a take as what it shows, on one line, cut at a word. */
function about(take, length) {
  const text = layoutCaption(take.prompt)
    .replace(/\s+/g, ' ')
    .replace(/["«»[\]]/g, '')
    .trim();
  if (text.length <= length) return text;
  return text.slice(0, length).replace(/[\s,;:.]*\s\S*$/, '') + '…';
}

/** « 4 in « Léonida », 2 in « Phare » »: the other projects, with how many takes each. */
const each = (places, where) => places.map(({ name, count }) => `${count} ${where} « ${name} »`).join(', ');
const WORDS = {
  capable: {
    open: place =>
      'What the user thinks of the takes of ' +
      (place ? `the project « ${place} »` : '« Sans projet » (those of no project)') +
      ', added by Moodix',
    order: ': the newest first, each with the prompt that made it',
    marks: { favorite: 'Favourites', like: 'Liked', dislike: 'Not liked' },
    kinds: KINDS,
    // (Of a favourite told with those of its other mark.)
    both: { like: 'liked too', dislike: 'yet not liked' },
    none: 'no take',
    cut: total => ` (${total} in all, the newest of each kind here)`,
    away: places => ` (${each(places, 'in')}; takes of another project cannot be used here)`,
    colon: ': ',
    about: text => ` "${text}"`,
    close: '',
    empty: '',
  },
  // (For the local model: what is to be known of them in the same breath, as its other notes say it. Never how a tool
  // takes one, which its definition says: Qwen3.5 9B wrote « {"take": 4} » to the user under each of them.)
  rails: {
    open: place =>
      'Avis de l’utilisateur sur ses prises ' +
      (place ? `du projet « ${place} »` : 'de « Sans projet »') +
      ', ajoutés par Moodix',
    order: ' : les plus récentes d’abord, avec le prompt qui a fait chacune',
    marks: { favorite: 'Favoris', like: 'J’aime', dislike: 'Je n’aime pas' },
    kinds: { image: 'image', video: 'vidéo', audio: 'son', object: 'objet 3D' },
    both: { like: 'J’aime aussi', dislike: 'pourtant Je n’aime pas' },
    none: 'aucune prise',
    cut: total => ` (${total} en tout, les plus récentes de chaque type ici)`,
    away: places => ` (${each(places, 'dans')} ; celles d’un autre projet ne servent pas ici)`,
    colon: ' : ',
    about: text => ` « ${text} »`,
    close: ' Nomme une prise par son numéro.',
    // (Told of none here and some elsewhere, Qwen3.5 9B drew a table of takes it made up.)
    empty: ' Dis-le en une phrase, sans citer ni inventer de prise.',
  },
};

/**
 * What the chat model is told of them, at the end of the user's last message; '' when they asked for nothing.
 * `sections`: markedTakes; `place`: the name of the project, '' for « Sans projet »; `elsewhere`: the other projects
 * that hold takes of a mark this one has none of ({ favorite: [{ name, count }] }), or « aucune » is said of them all.
 */
export function markedText(sections, { wording = CAPABLE, place = '', elsewhere = {} } = {}) {
  if (!sections.length) return '';
  const said = WORDS[wording === CAPABLE ? 'capable' : 'rails'],
    { budget, most } = LENGTHS[wording === CAPABLE ? 'capable' : 'rails'],
    count = sections.reduce((sum, section) => sum + section.takes.length, 0),
    length = Math.max(LEAST, Math.min(most, Math.floor(budget / Math.max(1, count))));
  const lines = sections.map(({ mark, takes, total }) => {
    const places = elsewhere[mark] ?? [];
    if (!takes.length)
      return said.marks[mark] + said.colon + said.none + (places.length ? said.away(places) : '') + '.';
    const list = takes.map(take => {
      const shown = about(take, length),
        other = mark === 'favorite' && sections.some(section => section.mark === take.opinion),
        what = (said.kinds[take.mediaType] ?? said.kinds.image) + (other ? ', ' + said.both[take.opinion] : '');
      return `PRISE ${take.take} (${what})` + (shown ? said.about(shown) : '');
    });
    return said.marks[mark] + (total > takes.length ? said.cut(total) : '') + said.colon + list.join(' ; ') + '.';
  });
  const [order, close] = count ? [said.order, said.close] : ['', said.empty];
  return `\n\n[${said.open(place)}${order}. ${lines.join(' ')}${close}]`;
}
