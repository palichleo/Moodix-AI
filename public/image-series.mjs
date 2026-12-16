/**
 * Several images asked in one call of create_image (« fais 10 images de ce style », 17/11): the
 * model prepares every prompt at once (`series`), the first image is made as any creation, and the
 * others one after another, each proposed by the server (/api/tools/series, lib/tool-runtime.mjs)
 * on a card of its own, without asking the model between two. The model then gets one result for
 * its one call: every take, and where the series stopped if it did.
 */
/**
 * The statuses of a result that say its take was made. « generated »: made, then something failed after it
 * (takeContent, generation-runtime.mjs: the engine not confirmed free, the chat model that does not start
 * again, its copies for the analysis missing). (0.6.312) Read here by all who ask whether a creation was
 * made: four of them knew « success » alone, and took a take that exists for one that was never made.
 */
export const MADE = new Set(['success', 'generated']);
/** The same, in the text of a result nobody parses. */
export const MADE_TEXT = /"status"\s*:\s*"(?:success|generated)"/;

/**
 * The results of the images of a series (their contents, as requestTool gives them) as one.
 * `stopped`: why it has fewer images than asked (ended before its last one, or still being made:
 * what the conversation keeps after each image, until the next result takes its place).
 */
export function seriesContent(contents, total, { stopped = '' } = {}) {
  const results = contents.map(content => {
    try {
      const result = JSON.parse(content);
      return result && typeof result === 'object' ? result : { status: 'error' };
    } catch {
      return { status: 'error', message: String(content) };
    }
  });
  const made = results.filter(result => MADE.has(result.status)),
    first = made[0] ?? results[0] ?? {},
    failure = results.find(result => !MADE.has(result.status));
  // What every image shares (its workflow, its inputs, how takes are named), said once.
  const { run_id, use_as_source, prompt, takes, parameters, status, message, note, ...shared } = first;
  const { seed, ...settings } = parameters ?? {};
  return JSON.stringify({
    status: made.length === total ? 'success' : made.length ? 'partial' : 'error',
    ...shared,
    made: made.length,
    asked: total,
    takes: made.flatMap(result => result.takes ?? []),
    images: results.map(result => ({
      status: result.status,
      // Each image is a creation of its own: the conversation shows it again by this, and the
      // model looks at it by this (left out, a series was gone from its conversation once reopened).
      // Not its prompt: the call holds every one of them, in this order (`prompt`, then `series`).
      ...(typeof result.run_id === 'string' ? { run_id: result.run_id } : {}),
      ...(result.takes ? { takes: result.takes } : {}),
      ...(result.parameters?.seed !== undefined ? { seed: result.parameters.seed } : {}),
      ...(result.message ? { message: result.message } : {}),
    })),
    ...(parameters ? { parameters: settings } : {}),
    ...(stopped ? { message: stopped } : {}),
    // A failure before any image is settled at the next message as any other (transcript.mjs).
    // After some were made, the note of a single image (« rien n’a été produit », then « refais le
    // même appel ») would have the whole series made again, those already there included. The
    // same for any series left with fewer images than asked (stopped by the user, kept unfinished).
    ...(made.length && made.length < total
      ? { note: seriesNote(made.length, total) }
      : failure?.note
        ? { note: failure.note }
        : made.length === total
          ? { note: SERIES_MADE }
          : {}),
  });
}

/**
 * What the model is told of a series made whole. Its images are never handed to it by themselves,
 * even when the user chose that the model looks at each image made: up to twenty copies in one
 * message do not fit in the context of a local model. It looks at one when it is asked to.
 */
export const SERIES_MADE =
  'Images générées et affichées à l’utilisateur. Tu ne les as pas vues : n’écris ni commentaire ni description, ton texte ne serait pas affiché. ' +
  'Si l’utilisateur demande une vérification, consulte une image à la fois avec local_read_output (son run_id, dans images), sans demander son identifiant. Sinon termine sans texte.';

/** What the model is told of a series that stopped midway. */
export const seriesNote = (made, total) =>
  `Série incomplète : ${made} image${made > 1 ? 's' : ''} sur ${total} ${made > 1 ? 'sont faites et montrées' : 'est faite et montrée'} à l’utilisateur, ` +
  'les autres non. Ne refais jamais celles qui existent. Si l’utilisateur demande la suite, appelle l’outil pour celles qui manquent seulement.';

const stoppedAfter = (made, total) =>
  `Série arrêtée par l’utilisateur : ${made} image${made > 1 ? 's' : ''} sur ${total} ${made > 1 ? 'ont été faites' : 'a été faite'}.`;
// What the conversation keeps while the series is made: read only if nothing came after it (the
// application closed or the page reloaded between two images). The same once a page finds the
// images made while none followed it (take-recovery.mjs, 0.6.82).
export const interrupted = (made, total) =>
  `Série interrompue avant sa fin : ${made} image${made > 1 ? 's' : ''} sur ${total} ${made > 1 ? 'ont été faites' : 'a été faite'}.`;
/** A result kept so: the series may have more images made than it says. */
export const INTERRUPTED = /^Série interrompue avant sa fin : /;
