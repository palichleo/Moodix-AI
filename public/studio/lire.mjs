/**
 * Ce que le serveur sait : les modèles, les prises de la conversation et du projet ; et quand le relire.
 */
import * as cloudStudio from '../studio-cloud.mjs';
import { MODES, TOOLS_TTL_MS } from './mots.mjs';
import { modeOf } from './valeurs.mjs';

export function lire(studio) {
  const {
    etat, api, notice, afterMove, unknown, conversation, where, project, enChemin, render, forget, redraw, drafts,
    leftDrafts, startSize,
  } = studio;
  let seenConversation; // the conversation the creations were read for
  let toolsAt = 0;
  /** The number of a creation in the Sortie: the first made is #1, the newest the largest. */
  function numberOf(record) {
    // One count for all the creations of the Sortie, images, clips and sounds together: counted
    // kind by kind, an image, a clip and a sound were each « #1 » side by side.
    const at = etat.runs.findIndex(item => item.id === record.id);
    return at < 0 ? null : etat.runs.length - at;
  }
  async function refresh() {
    if (!etat.info) return;
    const id = conversation(),
      // (0.6.301) Where these takes are read for, said before the request: its answer is dropped when the page
      // is elsewhere by then (the reading of that place is on its way). Two conversations opened one after the
      // other, the first answered last: the Sortie showed the takes of the first project in the second, which
      // could be continued or deleted there, and nothing read them again.
      asked = where();
    seenConversation = id;
    // Without the copies kept for the model (a storyboard per clip): the Studio shows the files.
    // Those of the whole project, the open conversation with them.
    const route = `project-gallery/${encodeURIComponent(project())}?images=0` + (id ? '&conversation=' + id : '');
    const read = await (await api(route)).json();
    if (where() !== asked) return;
    etat.runs = read.runs ?? [];
    etat.partialRuns = read.partialRuns ?? [];
    etat.nextTake = Number.isInteger(read.nextTake) ? read.nextTake : null;
    etat.runsFor = asked;
    etat.runsStale = false;
    // (0.6.148) The bobine shows the takes of the project too: one made or removed is shown there. (0.6.600) Under the
    // Studio now.
    if (globalThis.document?.body?.dataset?.view === 'studio') studio.montage.refreshed();
  }
  /**
   * Reads the tools of the Studio (the server checks the files of every workflow: most of a
   * second). Two callers at once (a proposal arriving as the Studio opens) share one request.
   */
  function load() {
    etat.loading ??= api('studio')
      .then(response => response.json())
      .then(value => {
        etat.info = value;
        etat.unreadable = '';
        toolsAt = Date.now();
        etat.toolsStale = false;
        // (0.6.480) A model said missing is looked for again among the downloads under way (watchFetch).
        studio.telechargement.outilsRelus();
        // (0.6.184) A work followed again before they were read: its settings, now (drawn by who asked).
        studio.showLate();
        // La création que la file faisait déjà quand la page s'est ouverte.
        if (unknown()) studio.fileChanged();
        // (0.6.714) A CLOUD catalogue still being read: the tools read again a moment later.
        cloudStudio.cloudAgain(value, () => {
          etat.toolsStale = true;
          void prefetch();
        });
        if (etat.attendait && !enChemin()) {
          etat.attendait = false;
          render();
        }
      })
      .finally(() => {
        etat.loading = null;
      });
    return etat.loading;
  }
  /**
   * The Studio comes on screen. Its tools are read the first time, then again in the background
   * when the settings were closed since or a minute went by (the page shows them meanwhile, and
   * is drawn again only if they changed). The creations are read again only for another
   * conversation, or when something was made elsewhere: switching views costs nothing.
   */
  async function open() {
    // Another conversation: what was on the screen belonged to the one before.
    if (seenConversation !== undefined && seenConversation !== conversation()) forget();
    render();
    const drawn = shown();
    try {
      if (!etat.info) await load();
      else if (etat.toolsStale || Date.now() - toolsAt > TOOLS_TTL_MS) {
        const before = JSON.stringify(etat.info);
        void load()
          .then(async () => {
            if (JSON.stringify(etat.info) === before || etat.ai) return;
            await afterMove();
            render();
          })
          .catch(() => {});
      }
      if (etat.runsStale || etat.runsFor !== where() || seenConversation !== conversation()) await refresh();
    } catch (error) {
      if (!etat.info) etat.unreadable = error.message;
      notice('Studio indisponible : ' + error.message);
    }
    // A take of the Chat being made, that the Studio could not follow before its tools were read
    // (0.6.96): followed from now (settle waits for its end).
    if (!etat.working) studio.watch();
    const set = studio.settle();
    // Drawn again only if what it shows has changed, once the page has stopped moving.
    await afterMove();
    if (set || shown() !== drawn) render();
  }
  /** What the Studio shows of what it reads: its tools and creations, from where. */
  const shown = () => JSON.stringify([etat.info, etat.runs, etat.unreadable]);
  /**
   * Reads ahead, as the page opens (app.js): its tools, most of the wait the first time, and the
   * creations of the conversation. The Studio is then drawn whole the first time it comes on screen.
   * Again once the generation engine is ready: until then no workflow is.
   */
  async function prefetch() {
    try {
      const before = etat.info && JSON.stringify(etat.info),
        // (0.6.192) A work followed again whose request waits for its model to be shown (showLate, 0.6.184).
        waiting = Boolean(etat.working?.asked);
      if (!etat.info || etat.toolsStale) {
        // (0.6.480) A reading under way as the engine got ready was asked before it was (load shares it): its answer has
        // the models of before (none), and nothing drew the Studio again (« Aucun modèle prêt » for good). Once more.
        const shared = Boolean(etat.loading);
        await load();
        if (shared) await load();
      }
      if (etat.runsStale || etat.runsFor !== where() || seenConversation !== conversation()) await refresh();
      // (0.6.192) Shown now that its model is read (the engine was not ready at the first reading): drawn.
      // Nothing drew it while the take went on, and the Studio stayed in Image under « En cours ».
      if (studio.settle() || (waiting && etat.working && !etat.working.asked)) render();
      // Read again (the engine is ready): drawn again if what it offers changed.
      if (before && JSON.stringify(etat.info) !== before && !etat.ai && !etat.working) {
        await afterMove();
        render();
      }
    } catch {
      // Said when the Studio opens, which reads them again.
    }
  }
  /**
   * The folder of the models gone or back (dossier-modeles.mjs): the tools read again, and the Studio drawn again even
   * when they are the same, its words depending on it.
   */
  async function modelsFolderChanged() {
    studio.telechargement.oublierErreur();
    invalidate({ tools: true });
    await prefetch();
    if (!etat.info || etat.ai) return;
    await afterMove();
    redraw();
  }
  /**
   * Something changed elsewhere: a creation made from the chat (its creations are read again at
   * the next opening), or the settings (`tools`: its workflows too).
   */
  function invalidate({ tools = false } = {}) {
    etat.runsStale = true;
    if (tools) etat.toolsStale = true;
    // (0.6.346) The Bobine asks again for the models it said missing: one may have been downloaded there.
    if (tools) studio.montage.toolsChanged();
  }
  /** When the user last changed each part of each workflow, as tools read so tell it: { id → { part: time } }. */
  const changesOf = value => {
    const map = new Map();
    for (const list of Object.values(value?.tools ?? {}))
      for (const item of list ?? []) if (item?.changed) map.set(item.id, item.changed);
    return map;
  };
  /**
   * (0.6.102) The parts of workflow `id` just changed in Paramètres (`parts`: a setting by its key,
   * `lora:<id>`, `profiles`) in every draft the Studio keeps (the conversation in hand, those left):
   * each takes the workflow's value now, the rest stays.
   */
  function freshen(id, parts) {
    const sets = [drafts, ...[...leftDrafts.values()].map(left => left.drafts)];
    for (const set of sets)
      for (const item of MODES) {
        const draft = set[item.id],
          models = modelsOf(item.id),
          workflow = models.find(model => model.id === id);
        if (!draft || !workflow) continue;
        for (const part of parts)
          if (part.startsWith('lora:')) delete draft.workflowLoras?.[id]?.[part.slice(5)];
          else delete draft.settings?.[id]?.[part];
        // What the Studio sets for the model in hand: its size, its length, its seed.
        if ((draft.workflow ?? models.find(model => !model.unavailable)?.id) !== id) continue;
        if (workflow.limits && ['width', 'height', 'stage', 'profiles'].some(part => parts.has(part)))
          startSize(workflow, draft);
        if (parts.has('frames')) Object.assign(draft, { length: null, extension: null });
        if (parts.has('seed')) draft.seed = '';
      }
  }
  /**
   * (0.6.102) A workflow was saved in Paramètres › Workflows (or set back, deleted, shown again) and
   * the settings closed: the Studio reads its tools at once, where it waited to come on screen again
   * and kept meanwhile what the workflow no longer has; and what was just changed there (a policy, a
   * value) takes, for that setting only, the place of what the last take gave (« le plus récent des
   * deux »): a setting turned « Fixe » shows its value, a default its new one. The rest stays, and
   * nothing moves when nothing changed. A work holding the Studio (a take made, a proposal of Moodix
   * AI, a character checked) keeps the settings it has: they are its own.
   */
  async function workflowsSaved() {
    const before = etat.info;
    etat.toolsStale = true;
    try {
      await load();
    } catch {
      return;
    }
    if (!before || !etat.info || JSON.stringify(before) === JSON.stringify(etat.info)) return;
    const was = changesOf(before);
    if (!(etat.working || etat.proposal || etat.ai || etat.checking || etat.settling))
      for (const [id, parts] of changesOf(etat.info)) {
        const fresh = Object.keys(parts).filter(part => was.get(id)?.[part] !== parts[part]);
        if (fresh.length) freshen(id, new Set(fresh));
      }
    await afterMove();
    render();
  }
  /** The models a mode offers, whatever is being continued: its own and, for a video, those that follow one. */
  const modelsOf = id => [
    // (0.6.527) None for a kind the Studio has no mode for (an object in 3D, the newest take of a conversation).
    ...(etat.info?.tools?.[modeOf(id)?.verb] ?? []),
    ...(id === 'video' ? (etat.info?.tools?.replace_character ?? []) : []),
  ];
  return { numberOf, refresh, load, open, prefetch, modelsFolderChanged, invalidate, workflowsSaved, modelsOf };
}
