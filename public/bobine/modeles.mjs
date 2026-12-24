/**
 * Le modèle de chaque prise à créer : le sien, celui qu'elle a par défaut, ce qu'il sait faire (images, sujets, suites), ce
 * qu'il refuse et pourquoi, et s'il est sur cet ordinateur. `b` : la bobine (montage.mjs).
 */
import { creationOf, isTodo, orList, partsOf, subjectsTaken, takesPhoto, withItemChanged } from '../montage-model.mjs';

// (0.6.461, Bobine Pro, B04) The model of a take to create that has none of its own (« Oui, LTX 2.5 », 20/11), and where
// this browser keeps the one last chosen in a card.
export const DEFAULT_MODEL = 'ltx25';
const MODEL_KEY = 'moodix.bobine.model';

export function setupModeles(b) {
  // (0.6.461, Bobine Pro, B04) The model last chosen in a card (its family): a new take to create is made with it.
  // (0.6.464) Null while none was: a new take has the model of a take by default (defaultFamily).
  let lastModel = rememberedModel();
  // (0.6.148) The model of each kind of take to create, as the server would choose it: { name, missing }.
  const models = new Map();
  // (0.6.346) The models said missing, asked again the next time they are looked at (doubt).
  const doubted = new Set();
  // (0.6.152) What the model of the takes makes at once: what a take to create is cut by.
  // (0.6.461, Bobine Pro, B04) Its own model's: `extend_video` false for one that makes no suite (pi H3, Wan 2.2).
  const limits = plan => {
    const family = familyOf(plan),
      model = videoOf(family);
    return { create_video: b.longestFor('create_video', family), extend_video: model && !model.extend_video ? false : b.longestFor('extend_video', family) };
  };
  /**
   * (0.6.461, Bobine Pro, B04) The family of the model a take to create is made with: its own, else the one a take has by
   * default (defaultFamily). (0.6.464, relecture des lots 5 et 6, n° 8) Its own only when the server lists it: one this
   * version does not know (a file written by hand or by a newer version, a family whose workflows are gone) left the card
   * without its list, and the take went to the model the server chose. It stays in the file.
   */
  const familyOf = (plan, within = b.montage) => {
    const own = isTodo(plan) && plan.todo.model;
    return own && (!(b.videoModels() ?? []).length || videoOf(own)) ? own : defaultFamily(plan, within);
  };
  // (0.6.464) The model each take to create has by default, by take, as last read (defaultFamily).
  const defaults = new WeakMap();
  /** That model as the server lists it (videoModels); null when it is not listed. */
  const videoOf = family => (b.videoModels() ?? []).find(model => model.family === family) ?? null;
  /** (0.6.461) The models that make suites, by their names (« LTX 2.5 », « MiniMax H3 »): those a suite is offered. */
  const extenders = () => (b.videoModels() ?? []).filter(model => model.extend_video && !model.extend_video.unavailable).map(model => model.name);
  /**
   * (0.6.461) What the model of a take to create can do (montage-model.mjs creationOf): its name, the reason this computer
   * cannot run it, what it takes for a new clip and for a suite (how many of each role; null: it does not make it), and
   * the models that make suites. Null when the server does not list it: nothing is refused nor left out then.
   */
  const abilities = plan => {
    const model = videoOf(familyOf(plan));
    return model
      ? {
          name: model.name,
          unavailable: model.create_video?.unavailable ?? '',
          takes: { create_video: model.create_video?.roles ?? null, extend_video: model.extend_video?.roles ?? null },
          extenders: extenders(),
        }
      : null;
  };
  /** (0.6.461) The name of the model of a take to create, as its card says it: its family's (« MiniMax H3 »), else the server's answer. */
  const modelName = plan => videoOf(familyOf(plan))?.name ?? modelOf(plan.id)?.name ?? '';
  /**
   * (0.6.464, relecture des lots 5 et 6, n° 1) The model of a take to create that has none of its own: LTX 2.5 when it
   * is ready here (« Oui, LTX 2.5 », 20/11); else the first model ready that makes it as it is (fits); else LTX 2.5,
   * its download offered (the only one that would). LTX 2.5 lacking its files, a take nobody had chosen a model for
   * offered its download while MiniMax H3, ready, made it: never a download while a model ready makes the same thing
   * without being named. Kept by take and by bobine (familyOf is asked at every turn).
   */
  function defaultFamily(plan, within = b.montage) {
    const listed = b.videoModels() ?? [];
    if (!isTodo(plan) || !listed.length) return DEFAULT_MODEL;
    const verb = verbOf(plan),
      ready = model => Boolean(model[verb]) && !model[verb].missing && !model[verb].unavailable;
    if (listed.some(model => model.family === DEFAULT_MODEL && ready(model))) return DEFAULT_MODEL;
    const known = defaults.get(plan);
    if (known?.within === within && known.listed === listed) return known.family;
    const family = listed.find(model => model.family !== DEFAULT_MODEL && ready(model) && fits(plan, model.family, within))?.family ?? DEFAULT_MODEL;
    defaults.set(plan, { within, listed, family });
    return family;
  }
  /**
   * (0.6.464, relecture des lots 5 et 6, n° 1 et 2) Whether the model `family` makes the take to create `plan` (of
   * `within`) as it is: it makes its verb (a suite, a suite), takes its images and its subjects, and refuses it for none
   * of its own reasons (creationOf, with a text to try when it has none, as modelOf does; a reason of the bobine, a suite
   * waiting for the take before it, is not the model's).
   */
  function fits(plan, family, within = b.montage) {
    if (!videoOf(family)?.[verbOf(plan)]) return false;
    const tried = { ...plan, todo: { ...plan.todo, model: family, ...((plan.todo.prompt ?? '').trim() ? {} : { prompt: 'Prise.' }) } },
      probe = { ...within, plans: within.plans.map(item => (item.id === plan.id ? tried : item)) };
    if (['start', 'end'].some(side => plan.photos?.[side] && notTaken(tried, side))) return false;
    if ((plan.todo.subjects?.length ?? 0) > subjectsTaken(abilities(tried), verbOf(tried))) return false;
    const own = creationOf(probe, plan.id, b.lengthOf, { limits, abilities }).reason;
    return !own || own === creationOf(probe, plan.id, b.lengthOf).reason;
  }
  /**
   * (0.6.461) The model last chosen in a card, as this browser keeps it. (0.6.464) Null when none was: LTX 2.5 named
   * for every take laid, though it was not here.
   */
  function rememberedModel() {
    try {
      const family = b.page?.localStorage?.getItem?.(MODEL_KEY);
      return typeof family === 'string' && /^[a-z0-9_]{1,40}$/.test(family) ? family : null;
    } catch {
      return null;
    }
  }
  /**
   * (0.6.461, Bobine Pro, B04) `next` with its new takes to create (laid by a gesture, by Moodix AI, absent from `from`)
   * made with the model last chosen; not LTX 2.5 while a take has it by default (it has no model of its own then).
   * (0.6.464, relecture des lots 5 et 6, n° 2) Only to a take it makes as it is (fits): MiniMax H3 was given an image laid
   * as « une nouvelle prise, qui part de cette image », and left that image out; Wan 2.2 a take laid with a click, without
   * an image, and refused it. That take has the model it has by default.
   */
  function stamped(next, from = b.montage) {
    if (!lastModel || !videoOf(lastModel) || !next?.plans) return next;
    const known = new Set((from?.plans ?? []).map(plan => plan.id));
    let touched = false;
    const plans = next.plans.map(plan => {
      if (!isTodo(plan) || plan.todo.model || known.has(plan.id)) return plan;
      if ((lastModel === DEFAULT_MODEL && defaultFamily(plan, next) === DEFAULT_MODEL) || !fits(plan, lastModel, next)) return plan;
      touched = true;
      return { ...plan, todo: { ...plan.todo, model: lastModel } };
    });
    return touched ? { ...next, plans } : next;
  }
  /**
   * (0.6.148) The model a take to create would be made with: asked to the server once for each kind of
   * take (its verb and its inputs, never its text), kept, and said in its line. Null while it is asked.
   */
  function modelOf(id) {
    const plan = b.itemOf(id);
    // (0.6.347) Not for a take made meanwhile (its line still drawn, sayModels): read as one to create, it
    // threw, and the answer of the server just come for its kind was thrown away with it, asked again later.
    if (!plan || !isTodo(plan) || !b.estimate) return null;
    const probe = plan.todo.prompt.trim() ? b.montage : withItemChanged(b.montage, id, { prompt: 'Prise.' }),
      wanted = creationOf(probe, id, b.lengthOf, { limits, abilities });
    if (wanted.reason) return null;
    let args;
    try {
      args = b.argsOf(wanted, familyOf(plan));
    } catch {
      return null;
    }
    const { prompt: _prompt, intention: _intention, duration: _duration, ...inputs } = args,
      key = JSON.stringify([wanted.verb, inputs, b.filmSize()]),
      known = models.get(key),
      // (0.6.346) Said missing before (doubt): asked again, and said as it was until the server answers.
      again = doubted.delete(key);
    if (known && !again) return known === 'asking' ? null : known;
    if (!known) models.set(key, 'asking');
    void Promise.resolve(b.estimate({ verb: wanted.verb, args: { ...args, prompt: 'Prise.' }, size: b.filmSize() }))
      .then(seen => {
        // (0.6.153) A model this computer lacks: what its download is (files, size), from the server.
        models.set(key, { name: seen?.workflowName ?? '', missing: Boolean(seen?.missing), offer: seen?.missing && typeof seen.missing === 'object' ? seen.missing : null });
        // (0.6.600) No « À créer » any more: the names on the bobine, and the panel told of its take (its family).
        sayModels();
        b.tellElement();
      })
      // (Not known now, the chat model answering say: asked again the next time.)
      .catch(() => models.delete(key));
    return known && known !== 'asking' ? known : null;
  }
  function sayModels() {
    for (const [id, span] of b.live.pieceModels ?? []) {
      const plan = b.itemOf(id),
        name = plan && isTodo(plan) ? modelName(plan) : '';
      if (name && span.textContent !== name) span.textContent = name;
    }
  }
  /** (0.6.210) A take to create that goes on from the video before it: it has no start of its own. */
  const isSuite = plan => Boolean(plan.todo.suite) && !plan.photos?.start;
  /**
   * (0.6.461, Bobine Pro, B04) Why the model of a take to create does not take its image of `side` ('start', 'end'): it
   * stays in its card, greyed with this reason, and is not sent ('' when it takes it, or when its model is not known).
   */
  function notTaken(plan, side) {
    const able = abilities(plan);
    if (!able || takesPhoto(plan, side, able, partsOf(plan, limits(plan)).count)) return '';
    return `${able.name} ne prend pas d’${side === 'start' ? 'image de début' : 'image de fin'} : elle reste là, mais n’est pas envoyée.`;
  }
  /**
   * (0.6.461, Bobine Pro, B04) Why an image of `side` ('start', 'end') is not laid in a take to create, its model not
   * taking it, with the models that do: « MiniMax H3 ne prend pas d’image de début : choisissez LTX 2.5, pi H3 ou
   * Wan 2.2. » ('' when it takes it, or when its model is not known). What « + » of its card says; (0.6.475) its place
   * on the track Images too, greyed with these words, and an image dropped there is refused with them.
   */
  function untaken(plan, side) {
    const able = abilities(plan),
      count = partsOf(plan, limits(plan)).count;
    if (!able || takesPhoto(plan, side, able, count)) return '';
    const role = side + '_image',
      verb = side === 'start' || !(isSuite(plan) || count > 1) ? 'create_video' : 'extend_video',
      takers = (b.videoModels() ?? []).filter(item => (item[verb]?.roles?.[role]?.count ?? 0) > 0),
      others = orList(takers.map(item => item.name)),
      what = side === 'start' ? 'image de début' : 'image de fin';
    return `${able.name} ne prend pas d’${what}${others ? ' : choisissez ' + others : ''}.`;
  }
  /**
   * (0.6.475) Why the image `laid` puts in a take to create already in the bobine (withPhoto: `{ montage, chosen }`)
   * would not be sent: the model that take has now does not take it there (untaken). '' otherwise, and for a take laid
   * with it, whose model is one that takes it (stamped). Dropped on the track beside its places, it went there anyway.
   */
  function unsentPhoto(laid) {
    const before = b.itemOf(laid.chosen),
      after = laid.montage.plans.find(plan => plan.id === laid.chosen);
    if (!isTodo(before) || !isTodo(after)) return '';
    const key = source => JSON.stringify(source ?? null),
      changed = which => Boolean(after.photos?.[which]) && key(after.photos[which]) !== key(before.photos?.[which]),
      side = ['start', 'end'].find(changed);
    return side ? untaken({ ...after, todo: { ...after.todo, model: familyOf(before) } }, side) : '';
  }
  /** (0.6.462, Bobine Pro, B05) The verb the first part of a take to create is asked with: a suite continues its video. */
  const verbOf = plan => (isSuite(plan) ? 'extend_video' : 'create_video');
  /** (0.6.462) How many subjects a model of the list takes with `verb` (subjectsTaken); none for one this computer cannot run. */
  const subjectsOf = (model, verb) => (model?.[verb] && !model[verb].unavailable ? subjectsTaken({ takes: { [verb]: model[verb].roles } }, verb) : 0);
  /**
   * (0.6.462, Bobine Pro, B05) Why the model of a take to create takes no subject ('' when it takes some, or when it is not
   * known): without their LoRA (a workflow of LTX 2.5 that lacks it), in a suite beside the video it continues (LTX 2.5:
   * its engine does not put them together), or never (pi H3, Wan 2.2). The models that take some are named.
   */
  function noSubject(plan) {
    const able = abilities(plan),
      verb = verbOf(plan);
    if (!able || subjectsTaken(able, verb) > 0) return '';
    const others = orList((b.videoModels() ?? []).filter(item => item.family !== familyOf(plan) && subjectsOf(item, verb) > 0).map(item => item.name));
    if (able.takes?.[verb]?.reference?.lora === false) return `${able.name} : un sujet demande son LoRA, que son workflow n’a pas.${others ? ' Pour des sujets : ' + others + '.' : ''}`;
    if (verb === 'extend_video' && subjectsTaken(able, 'create_video') > 0)
      return `${able.name} ne prend pas de sujet dans une suite.${others ? ' Pour une suite avec des sujets : ' + others + '.' : ''}`;
    return `${able.name} ne prend pas de sujet${others ? ' : choisissez ' + others : ''}.`;
  }
  /**
   * (0.6.462, Bobine Pro, B05) Why the subject `at` of a take to create is not sent ('' when it is): its model takes none, or
   * fewer. It stays in its card, greyed with this reason, as an image its model does not take (notTaken).
   */
  function subjectLeft(plan, at) {
    const none = noSubject(plan);
    if (none) return none + ' Il reste là, mais n’est pas envoyé.';
    const able = abilities(plan),
      taken = subjectsTaken(able, verbOf(plan));
    return at < taken ? '' : `${able.name} prend ${taken} sujet${taken > 1 ? 's' : ''} au plus : celui-ci reste là, mais n’est pas envoyé.`;
  }
  const modelMissing = id => Boolean(modelOf(id)?.missing);
  /**
   * (0.6.346) A model said missing may be there now, downloaded in Paramètres › Modèles or from a card of the
   * chat: what the server said of it was kept until the page was loaded again (« LTX 2.5 n’est pas sur cet
   * ordinateur », « Télécharger · 20,0 Go »). Asked again the next time it is looked at (modelOf). A
   * model said there is not asked again.
   */
  function doubt() {
    for (const [key, known] of models) if (known?.missing) doubted.add(key);
  }
  /**
   * (0.6.464, relecture des lots 5 et 6, n° 9) The models that make videos read again (relist), then shown as they are now.
   */
  function relisted() {
    void Promise.resolve()
      .then(() => b.relist())
      .then(() => {
        if (b.root && b.montage) sayModels();
      })
      .catch(() => {});
  }
  /**
   * (0.6.510) The new takes to create of a film of the Chat (absent from `from`) made with LTX 2.5 by name, when the
   * server lists it and it makes them as they are: named, a take keeps it whatever is ready here (its download is
   * offered when its files are not there), where one left to its default went to the first model ready.
   */
  function chatStamped(next, from = b.montage) {
    if (!videoOf(DEFAULT_MODEL) || !next?.plans) return next;
    const known = new Set((from?.plans ?? []).map(plan => plan.id));
    let touched = false;
    const plans = next.plans.map(plan => {
      if (!isTodo(plan) || plan.todo.model || known.has(plan.id) || !fits(plan, DEFAULT_MODEL, next)) return plan;
      touched = true;
      return { ...plan, todo: { ...plan.todo, model: DEFAULT_MODEL } };
    });
    return touched ? { ...next, plans } : next;
  }
  /** Le modèle choisi pour une prise à créer : les suivantes sont posées avec lui, et ce navigateur s'en souvient. */
  function retenir(family) {
    lastModel = family;
    try {
      b.page?.localStorage?.setItem?.(MODEL_KEY, family);
    } catch {
      // (Not kept in this browser: the page keeps it while it lives.)
    }
  }
  return { limits, familyOf, videoOf, abilities, modelName, stamped, chatStamped, modelOf, modelMissing, sayModels, notTaken, untaken, unsentPhoto, verbOf, subjectLeft, doubt, relisted, retenir };
}
