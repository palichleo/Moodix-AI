import { prepareResource } from './resource-preparation.mjs';
import { setupMediaWindow } from './media-window.mjs';

/**
 * The references and the large view of a creation. No panel any more (0.5.106): a reference is
 * kept as it comes, from a case of the Studio or the message box of a chat, in the project of the
 * conversation (« #ref1 », « #ref2 »… there); the model knows those of its project.
 * (0.6.611) The large view is the window of a take (media-window.mjs): `viewOutput` opens it.
 */
export function setupAssets({
  api,
  state,
  node,
  icon,
  notice,
  onChange = () => {},
  onBusy = () => {},
  prepare = prepareResource,
  // Where a take was made ({ project, title, projectId, open }); null when unknown.
  describe = () => null,
  // (0.6.612) What the actions of the bar of the window do (media-window.mjs, `actions`).
  actions = null,
  // (0.6.811) A take shown in the window (media-window.mjs, `onShown`).
  onShown = () => {},
  // (0.6.897) The Distribution, whose sheet is the panel of the window (media-window.mjs, `cast`).
  cast = null,
  // (23/12) Les versions des maquettes du Chat (media-window.mjs, `versions`).
  versions = null,
}) {
  let items = [],
    working = 0,
    locked = false,
    refreshVersion = 0,
    known = () => {},
    ready = false,
    activity = Promise.resolve();
  function sync() {
    const changed = state.resourceWorking !== working > 0;
    state.resourceWorking = working > 0;
    if (ready && changed) onBusy();
  }
  // The references read once: what was drawn before then (a conversation opened as the page starts) completes itself.
  const read = new Promise(resolve => (known = resolve));
  /** Every reference, of every project (a message shows those it names, wherever it now is). */
  async function refresh() {
    const version = ++refreshVersion,
      result = await (await api('resources')).json();
    if (version !== refreshVersion) return;
    items = result.resources;
    known();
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
  // (0.6.611) The window of a take, wherever a take is opened.
  // (0.6.613) Its references by their id: « #ref3 » in « Vient de ».
  const resourceOf = id => items.find(item => item.id === id) ?? null;
  const mediaWindow = setupMediaWindow({ api, node, icon, notice, state, describe, actions, resourceOf, onShown, cast, versions });
  sync();
  ready = true;
  return {
    refresh,
    /**
     * Opens the window of output `index` of `record`; `blob`: its original, read already; `around`: what whoever
     * opens it shows ({ list(), at() }). Resolves once its media is in place.
     */
    viewOutput: (record, index, blob, around) => mediaWindow.view(record, index, blob, around),
    /** The take its window shows, or null. */
    shownTake: () => mediaWindow.shown(),
    /** (23/12) Un mot de la page, redit dans la vue des prises quand elle la couvre. */
    dire: texte => mediaWindow.dire(texte),
    /** (23/12) Les versions des maquettes de cette conversation ont changé : la vue les suit, si elle en montre une. */
    maquettesChangees: conversation => mediaWindow.maquettesChangees(conversation),
    /** La maquette ouverte, à dire avec un message ; rien sans elle. */
    maquetteALEcran: () => mediaWindow.maquetteALEcran(),
    /** La conversation à l'écran est celle-ci : la maquette d'une autre se ferme. */
    quitterLaMaquette: conversation => mediaWindow.quitterLaMaquette(conversation),
    /** (0.6.897) The image its window shows made a character or a place: its sheet in the panel of the window. */
    castShown: kind => mediaWindow.cast(kind),
    /** (0.6.841) Its window closed, when it is open. */
    closeWindow: () => mediaWindow.close(),
    /** Échap, le clavier à côté de la vue : comme dans la vue. */
    reculerDeLaVue: () => mediaWindow.reculer(),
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
    read,
    /** The references of a project, ready, by their number (« # » in the message box). */
    references: (project = 'inbox') =>
      items
        .filter(item => (item.project || 'inbox') === project && item.ready)
        .sort((a, b) => a.reference - b.reference),
    hasDraft: () => false,
  };
}
