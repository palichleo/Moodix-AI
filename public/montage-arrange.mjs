/**
 * (0.6.161) The arranger of the Bobine, its version for measuring (claude_design/arrangeur/CONTRAT.md):
 * the user writes a request in the Bobine (« crée une vidéo sur le thème de l’espace », « invente la
 * suite »), a chat model is asked apart from the chat and answers a plan, an `Arrangement`, in JSON:
 *   { say, fill: [{ block, text }], add: [{ text, seconds, link, start, end } | { take, seconds }] }
 * The server reads that plan (axolithe-agent, passages/arrangeur). Here it is laid on the bobine:
 * takes to create added after its end, each against the one before it, the takes of the project it
 * names laid as they are, and the text of the takes to create that have none written. Nothing the user
 * laid is taken out, moved or changed. Every repair is said in a sentence, in the words of the screen
 * (« bloc 3 », « prise 12 »), never with an identifier.
 */
import {
  MONTAGE_LIMITS,
  TODO_LIMITS,
  isTodo,
  linkOf,
  montageSeconds,
  placed,
  shownSeconds,
  takeSeconds,
  trackOf,
  withItemChanged,
  withPhotoIn,
  withTake,
  withTodoDrawn,
} from './montage-model.mjs';

/** What a plan holds at most: takes added, texts written, then the length of what it says and of a text. */
export const ARRANGE_LIMITS = Object.freeze({ add: 24, fill: 24, say: 400, text: 600 });

const clamp = (value, low, high) => Math.min(high, Math.max(low, value));

/**
 * A text of the plan, trimmed and cut to `most` characters; '' when it is none. (0.6.161) The prompt
 * shows the form of the plan with « ... » in place of its texts, and a weak model copies it: a text of
 * dots, « … » and spaces only is no text.
 */
const PLACEHOLDER = /^[\s.…]*$/;
const textOf = (value, most) => {
  const text = typeof value === 'string' ? value.trim().slice(0, most).trim() : '';
  return PLACEHOLDER.test(text) ? '' : text;
};
/** « 1er », « 2e »: an element of the plan as a sentence says it. */
const nth = number => (number === 1 ? '1er' : number + 'e');

// ------------------------------------------------------------------ the plan laid
/** What a take to create that was laid may go on from (linkOf): never 'loose' nor 'cut'. */
const SUITES = ['suite', 'last', 'wait'];

/**
 * (0.6.161) No function of the model marks a take to create as a suite but withEndPulled, from the end
 * of a video pulled by hand: the mark is set here as it sets it, and linkOf says whether it holds.
 */
const suited = (montage, id) => ({
  ...montage,
  plans: montage.plans.map(plan => (plan.id === id ? { ...plan, todo: { ...plan.todo, suite: true } } : plan)),
});

/**
 * Why the take to create laid after the end of `montage` cannot go on from what is before it. (Said next
 * to the instants of that take: no number of block, which the screen does not show.)
 */
function whyNoSuite(montage, lengthOf) {
  const before = montage.plans.at(-1);
  // (0.6.198) « une nouvelle prise », as the Bobine names what it lays (« un nouveau plan » before).
  if (!before) return 'Rien avant elle à continuer : c’est une nouvelle prise, pas une suite.';
  if (before.kind === 'image') return 'Une image est avant elle, une suite ne la continue pas : c’est une nouvelle prise.';
  if (!(lengthOf(before.source) > 0)) return 'La durée de la vidéo d’avant n’est pas connue : c’est une nouvelle prise, pas une suite.';
  return 'La vidéo d’avant est coupée avant sa fin : c’est une nouvelle prise, pas une suite.';
}

/** Une prise que le plan nomme : son numéro dans le projet, ou, d'un autre projet, sa source. */
const estPrise = nommee => Number.isInteger(nommee) || Boolean(nommee?.runId);

/** A length brought back within `low` and `high`, as a note says it. */
const brought = (wanted, kept, low, what) =>
  `Durée ramenée de ${shownSeconds(wanted)} à ${shownSeconds(kept)}, le plus ${wanted < low ? 'court' : 'long'} pour ${what}.`;

/**
 * A take to create laid after the end of `montage`: its length within what a take to create can be,
 * its photos when they are images of the project, a suite when it can go on from what is before it
 * (a start photo wins: it is a new shot that starts on it). `{ montage, id }`.
 */
function todoLaid(montage, item, { recordOf, nomDe, newId, tell, lengthOf }) {
  const id = newId(),
    text = textOf(item.text, ARRANGE_LIMITS.text),
    wanted = Number.isFinite(item.seconds) ? item.seconds : null,
    seconds = clamp(wanted ?? TODO_LIMITS.usual, TODO_LIMITS.shortest, TODO_LIMITS.longest);
  // (0.6.190) « image », no longer « photo », in what is said to the user.
  const photoOf = (nommee, label) => {
    if (!estPrise(nommee)) return null;
    const record = recordOf(nommee),
      number = nomDe(nommee);
    if (!record) tell(id, `La prise ${number} n’est pas dans ce projet : pas d’image de ${label}.`);
    else if (trackOf(record) !== 'image') tell(id, `La prise ${number} n’est pas une image : elle ne peut pas être son image de ${label}.`);
    else return record;
    return null;
  };
  const start = photoOf(item.start, 'début'),
    end = photoOf(item.end, 'fin');
  let suite = item.link === 'suite';
  if (suite && start) {
    tell(id, `Elle commence sur la prise ${nomDe(item.start)} : une suite ne commence pas sur une image, c’est une nouvelle prise.`);
    suite = false;
  }
  // (Without a length, the usual one, unsaid: it is no repair.)
  if (wanted !== null && wanted !== seconds) tell(id, brought(wanted, seconds, TODO_LIMITS.shortest, 'une prise à créer'));
  let next = withTodoDrawn(montage, { id, at: montageSeconds(montage), seconds }).montage;
  next = withItemChanged(next, id, { prompt: text });
  if (start) next = withPhotoIn(next, start, id, 'start').montage;
  if (end) next = withPhotoIn(next, end, id, 'end').montage;
  if (suite) {
    const tried = suited(next, id);
    if (SUITES.includes(linkOf(tried, id, lengthOf).kind)) next = tried;
    else tell(id, whyNoSuite(montage, lengthOf));
  }
  return { montage: next, id };
}

/**
 * A take of the project laid as it is after the end of `montage`: a video whole, an image for its
 * `seconds` (STILL_SECONDS by default). A sound, or a take that is not of the project, is not laid:
 * said (of no take of the bobine), and undefined.
 */
function takeLaid(montage, { take: nommee, seconds }, { recordOf, nomDe, newId, tell }) {
  const record = recordOf(nommee),
    take = nomDe(nommee),
    track = record ? trackOf(record) : null;
  if (!record) return void tell(null, `La prise ${take} n’est pas dans ce projet : elle n’est pas posée.`);
  // (0.6.528) An object in 3D is never laid on the bobine: said as what it is.
  if (track === 'object')
    return void tell(null, `La prise ${take} est un objet 3D : elle n’est pas posée sur la bobine.`);
  if (track !== 'video' && track !== 'image') return void tell(null, `La prise ${take} est un son : elle n’est pas posée sur la bobine.`);
  const id = newId();
  let next = withTake(montage, record, { id });
  const plan = () => next.plans.at(-1);
  if (track === 'video') {
    const shown = plan().to - plan().from;
    if (!takeSeconds(record)) tell(id, `La durée de la prise ${take} n’est pas connue : posée pour ${shownSeconds(shown)}.`);
    else if (Number.isFinite(seconds) && Math.abs(seconds - shown) >= 0.05) tell(id, `La prise ${take} est une vidéo : posée entière (${shownSeconds(shown)}).`);
    return { montage: next, id };
  }
  // (Without seconds it stays as withTake lays it, STILL_SECONDS, unsaid.)
  if (Number.isFinite(seconds)) {
    // (Its length as a hand gives it: within what the bobine keeps of a plan.)
    next = withItemChanged(next, id, { to: seconds });
    if (seconds < MONTAGE_LIMITS.shortest || seconds > MONTAGE_LIMITS.longest) tell(id, brought(seconds, plan().to, MONTAGE_LIMITS.shortest, 'une image'));
  }
  return { montage: next, id };
}

/**
 * `montage` with the plan `arrangement` (as readArrangement gives it) laid on it: `{ montage, added,
 * filled, notes }`.
 * - `fill` first, on the blocks as they are (block n: the n-th plan of the film, holes not counted): the
 *   text of a take to create that has none. One that has its text keeps it;
 * - then `add`, from the end of the bobine, each against the one before it, in the order of the plan;
 * - `takes`: the records of the project, a take named by `outputs[0].take`; one of another project, by its source:
 *   `priseDe(source)` gives its record, `nomDe(source)` its number with its project (« 12 (Le renard) »); `newId()`: a new identifier;
 *   `lengthOf(source)`: the length of a video of the project in seconds, or null (as for linkOf).
 * `added`, `filled`: the identifiers of the plans laid and written; `notes`: each repair, `{ id, text }`
 * (0.6.161, the page shows it next to the instants of its take): `id`, the take of the returned bobine
 * it is about (laid, or aimed at by `fill`), null when it is about none (a block that is not there, a
 * take not laid, a limit); `text`, a sentence read alone, without a number of block (the screen shows
 * none). The same montage when nothing could be laid nor written.
 */
export function withArrangement(montage, arrangement, { takes = [], newId, lengthOf = () => null, priseDe = () => null, nomDe = () => '' } = {}) {
  const notes = [],
    tell = (id, text) => notes.push({ id, text }),
    added = [],
    filled = [],
    records = Array.isArray(takes) ? takes : [],
    recordOf = nommee =>
      Number.isInteger(nommee) ? (records.find(record => record?.outputs?.[0]?.take === nommee) ?? null) : priseDe(nommee),
    fill = Array.isArray(arrangement?.fill) ? arrangement.fill : [],
    add = Array.isArray(arrangement?.add) ? arrangement.add : [],
    context = { recordOf, nomDe: nommee => (Number.isInteger(nommee) ? nommee : nomDe(nommee)), newId, tell, lengthOf };
  let next = placed(montage);
  const blocks = next.plans;
  for (const item of fill.slice(0, ARRANGE_LIMITS.fill)) {
    const block = item?.block,
      plan = Number.isInteger(block) && block > 0 ? blocks[block - 1] : null,
      text = textOf(item?.text, ARRANGE_LIMITS.text);
    if (!plan) tell(null, 'Un texte était écrit pour une prise qui n’est pas sur la bobine : laissé de côté.');
    else if (!isTodo(plan)) tell(plan.id, 'Ce n’est pas une prise à créer : le texte écrit pour elle est laissé de côté.');
    else if (filled.includes(plan.id)) tell(plan.id, 'Deux textes lui étaient donnés : seul le premier est écrit.');
    else if ((plan.todo.prompt ?? '').trim()) tell(plan.id, 'Elle a déjà son texte : gardé tel quel.');
    else if (!text) tell(plan.id, 'Le texte donné est vide : rien n’est écrit.');
    else {
      next = withItemChanged(next, plan.id, { prompt: text });
      filled.push(plan.id);
    }
  }
  if (fill.length > ARRANGE_LIMITS.fill)
    tell(
      null,
      `Le plan écrivait ${fill.length} textes : les ${fill.length - ARRANGE_LIMITS.fill} derniers sont laissés de côté (${ARRANGE_LIMITS.fill} au plus).`,
    );
  const laid = add.slice(0, ARRANGE_LIMITS.add);
  for (const [index, item] of laid.entries()) {
    if (next.plans.length >= MONTAGE_LIMITS.plans) {
      const left = laid.length - index;
      tell(
        null,
        `La bobine est pleine (${MONTAGE_LIMITS.plans} prises) : ` +
          (left > 1 ? `les ${left} dernières prises du plan ne sont pas posées.` : 'la dernière prise du plan n’est pas posée.'),
      );
      break;
    }
    const step = estPrise(item?.take)
      ? takeLaid(next, item, context)
      : textOf(item?.text, ARRANGE_LIMITS.text)
        ? todoLaid(next, item, context)
        : void tell(null, `Le ${nth(index + 1)} ajout du plan n’a ni texte ni prise : il n’est pas posé.`);
    if (!step) continue;
    next = step.montage;
    added.push(step.id);
  }
  if (add.length > ARRANGE_LIMITS.add)
    tell(
      null,
      `Le plan ajoutait ${add.length} prises : les ${add.length - ARRANGE_LIMITS.add} dernières sont laissées de côté (${ARRANGE_LIMITS.add} au plus).`,
    );
  return { montage: added.length || filled.length ? next : montage, added, filled, notes };
}
