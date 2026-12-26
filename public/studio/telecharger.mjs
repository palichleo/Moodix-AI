/**
 * (0.6.480) Le modèle en main n'est pas sur cet ordinateur : « Télécharger · 17,7 Go » à la place de « Créer », sa licence à lire
 * d'abord, puis sa barre, jusqu'à ce qu'il soit là. Un autre téléchargement en route (les Paramètres, la bobine, le Chat) est suivi
 * aussi : « Télécharger » attend sa fin. Un seul à la fois ; ce qui se fait vit ici, le Studio n'en lit que ce qu'il montre.
 *
 *   const telechargement = telechargementDuModele({ api, node, button, greyable, aiTarget, notice, … });
 *   const { glass, go, line, pane } = telechargement.bouton(modele);
 *
 * `folderGone(manque)` : le dossier des modèles introuvable, dit ; `revient()` : le mot du bouton qui reviendra ; `commence()` : un
 * téléchargement se demande ; `relire()` : un téléchargement est fini, les modèles sont relus ; `redraw()` : le Studio redessiné, la
 * main où elle était ; `pressGo(bouton)` : pressé grisé, il dit pourquoi.
 */
import { engineOnly, engineText, sizeText, withEngine } from '../missing-file.mjs';
import { licenseBlock, restrictedOf } from '../model-licenses.mjs';
import { licenseSentence } from '../models-page.mjs';

/**
 * What a model not on this computer leaves to download, as its button says it (« 17,7 Go »). (0.6.479) With the
 * engine of a new installation, which the same click prepares: « 2,1 Go » for that engine alone ((0.6.506) as
 * measured on 27/11, « 3,0 Go » before).
 */
export const missingSize = workflow =>
  sizeText(withEngine(workflow.missing.left || workflow.missing.bytes, workflow.missing));
export function telechargementDuModele({ api, node, button, greyable, aiTarget, notice, folderGone, revient, commence, relire, redraw, pressGo }) {
  let fetching = null, // { id, name, offer, stage: 'confirm' | 'running', received, total }
    fetchError = '', // pourquoi il n'a pas pu se faire
    fetchOther = '', // le nom d'un autre modèle qui se télécharge
    fetchLive = null, // le bouton et ses mots, tels que dessinés (sayFetch les remplit)
    fetchTimer = null;
  // Les modèles dont on a cherché le téléchargement en route (watchFetch), jusqu'à ce que les outils soient relus.
  const fetchWatched = new Set();
  /** (0.6.479) Whether a download is under way: of the model in hand (`fetching`), or of another (`fetchOther`). */
  const downloading = () => fetching?.stage === 'running' || Boolean(fetchOther);
  /**
   * (0.6.479) What the download in hand does, above its button: its files, then the engine of a new installation
   * (`engine`, from GET /api/downloads), which uv prepares without telling its bytes (sayFetch).
   */
  const fetchSaid = name => {
    // (0.6.506) On the page Agrandir or Interpoler, its own button comes back (the engine alone fetched there).
    const back = `« ${revient()} » revient à la fin.`;
    return fetching?.engine !== 'preparing'
      ? `${name} se télécharge : ${back}`
      : /^Démarrage/.test(fetching.current || '')
        ? `Le moteur de génération démarre : ${back}`
        : `Le moteur de génération s’installe, une seule fois : ${back}`;
  };
  /**
   * Why nothing is made with a model not on this computer, in the bubble of its button (and of the keys of « Générer »,
   * greyedWhy): its download under way, another one meanwhile, the account its source asks for, or what it lacks.
   */
  function missingWhy(workflow) {
    const { name, missing } = workflow,
      mine = fetching?.stage === 'running' && fetching.id === workflow.id,
      other = fetching?.stage === 'running' && !mine ? fetching.name : fetchOther;
    if (mine) return fetchSaid(name);
    if (other) return `${other} se télécharge : attendez sa fin.`;
    if (folderGone(missing)) return folderGone(missing);
    // (0.6.479) Where the token is made, said as the Bobine and the card of the chat say it (« un jeton de lecture »
    // told a beginner nothing, 27/11).
    if (missing.needsToken)
      return (
        `${name} demande un compte Hugging Face : acceptez sa licence${missing.page ? ' sur ' + missing.page : ''} ` +
        'avec ce compte, créez un jeton de lecture sur huggingface.co/settings/tokens, ' +
        'puis enregistrez votre jeton dans Paramètres › Cloud › Hugging Face.'
      );
    // (0.6.479) Its files all here: the engine of a new installation is what it lacks.
    if (engineOnly(missing)) return engineText(missing);
    return `${name} n’est pas sur cet ordinateur : téléchargez-le d’abord.`;
  }
  /**
   * « Télécharger » pressed, as in the Bobine (montage.mjs, download): a licence with conditions is read first on the
   * screen, accepted or refused, and nothing is downloaded before (the server asks for it). Then the download, its bar
   * and its figures in the button (sayFetch), until the model is there (fetched): « Générer » then, the prompt kept.
   */
  async function fetchModel(workflow, { accepted = false } = {}) {
    const offer = workflow?.missing;
    if (!offer || offer.needsToken || fetchOther || fetching?.stage === 'running') return;
    fetchError = '';
    // (0.6.474) Nor what was said of a take before (the line above the buttons says one sentence: form()): the download,
    // or its licence, is what it says now.
    commence();
    if (!accepted && restrictedOf(offer.files).length) {
      fetching = { id: workflow.id, name: workflow.name, offer, stage: 'confirm' };
      return redraw();
    }
    // (0.6.479) With the engine of a new installation, which the server counts in the job too; prepared first when a
    // file is converted by it (`engine` 'preparing' at once, axolithe-models/telechargements.rs).
    const total = withEngine(offer.bytes, offer);
    fetching = { id: workflow.id, name: workflow.name, offer, stage: 'running', received: 0, total };
    redraw();
    try {
      const asked = { id: offer.workflowId, ...(accepted ? { accepted: true } : {}) },
        job = await (await api('downloads/start', asked)).json();
      if (fetching?.id !== workflow.id) return;
      Object.assign(fetching, {
        received: job.received ?? 0,
        total: job.total || total,
        engine: job.engine,
        current: job.current,
      });
    } catch (error) {
      if (fetching?.id === workflow.id) fetching = null;
      fetchError = 'Téléchargement impossible : ' + error.message;
      return redraw();
    }
    sayFetch();
    followLater();
  }
  /** The next look at the download under way (GET /api/downloads), once a second as in the Bobine. */
  function followLater() {
    clearTimeout(fetchTimer);
    fetchTimer = setTimeout(() => void followFetch().catch(() => {}), 1000);
    fetchTimer?.unref?.();
  }
  /**
   * The download made from here as it goes, until the model is there, stopped or failed. Or the one of another model
   * (`fetchOther`: from Paramètres › Modèles, the Bobine, a card of the chat), until its end: « Télécharger » waits.
   */
  async function followFetch() {
    fetchTimer = null;
    const id = fetching?.stage === 'running' ? fetching.offer.workflowId : '';
    if (!id && !fetchOther) return;
    let job;
    try {
      ({ job } = await (await api('downloads')).json());
    } catch {
      return followLater();
    }
    // (An answer of before: the download it was asked for is not the one in hand any more.)
    if ((fetching?.stage === 'running' ? fetching.offer.workflowId : '') !== id) return;
    if (job?.state === 'running' && id && job.workflowId === id) {
      // (0.6.479) And what it does once its files are there: the engine of a new installation being prepared.
      Object.assign(fetching, {
        received: job.received ?? 0,
        total: job.total || fetching.total,
        engine: job.engine,
        current: job.current,
      });
      sayFetch();
      return followLater();
    }
    if (job?.state === 'running') {
      const name = job.name || 'Un autre modèle';
      if (id || fetchOther !== name) {
        fetching = null;
        fetchOther = name;
        redraw();
      }
      return followLater();
    }
    // Its end: there, stopped or failed. What is left of it is read again with the tools.
    if (id && job?.state === 'error') fetchError = 'Téléchargement impossible : ' + job.error;
    fetching = null;
    fetchOther = '';
    await fetched();
  }
  /** A download ended: the tools read again (the model is there now, or what is left of it to fetch), then drawn. */
  async function fetched() {
    await relire();
    redraw();
  }
  /** The bar and the figures of the download in its button (« 3,4 / 17,7 Go »), the Studio not drawn again. */
  function sayFetch() {
    if (!fetchLive || fetching?.stage !== 'running') return;
    const { received = 0, total = 0 } = fetching,
      part = total ? Math.min(1, Math.max(0, received / total)) : 0,
      // (What has come, in the unit of the whole.)
      giga = total >= 1024 ** 3,
      come = !received
        ? '0'
        : giga
          ? (received / 1024 ** 3).toFixed(1).replace('.', ',')
          : Math.round(received / 1024 ** 2).toLocaleString('fr-FR'),
      // (0.6.479) The engine of a new installation, once its files are there: « Préparation… », its bar going and
      // coming (uv does not tell its bytes), as a take whose advance is unknown (progress). In the button alone: the
      // screen of the engine that starts (engineWait) is not drawn meanwhile (form).
      engine = fetching.engine === 'preparing',
      said = fetchSaid(fetching.name);
    fetchLive.button.classList?.toggle('is-indeterminate', engine);
    fetchLive.button.style.setProperty?.('--studio-progress', String(Math.round(part * 1000) / 1000));
    if (engine) fetchLive.button.removeAttribute?.('aria-valuenow');
    else fetchLive.button.setAttribute('aria-valuenow', String(Math.round(part * 100)));
    fetchLive.button.setAttribute(
      'aria-label',
      !engine
        ? 'Téléchargement de ' + fetching.name
        : /^Démarrage/.test(fetching.current || '')
          ? 'Démarrage du moteur de génération'
          : 'Préparation du moteur de génération',
    );
    // (Its first word: the glass under way is 206 px wide, « Arrêter » in it.)
    fetchLive.label.textContent = engine
      ? `${(fetching.current || 'Préparation').split(' ')[0]}…`
      : `${come} / ${sizeText(total)}`;
    // Its bubble and its line above the buttons say what it does.
    fetchLive.button.title = said;
    if (fetchLive.line && fetchLive.line.textContent !== said) fetchLive.line.textContent = said;
  }
  /**
   * A download of this model already under way (from Paramètres › Modèles, the Bobine, a card of the chat), or of
   * another one: followed here. Asked once a model each time the tools are read (`fetchWatched`).
   */
  function watchFetch(workflow) {
    const offer = workflow.missing;
    if (!offer || fetching || fetchOther || fetchWatched.has(workflow.id)) return;
    fetchWatched.add(workflow.id);
    void api('downloads')
      .then(response => response.json())
      .then(({ job } = {}) => {
        if (job?.state !== 'running' || fetching || fetchOther) return;
        const { id, name } = workflow,
          // (0.6.479) With the engine of a new installation, and what the download does (its files, the engine).
          total = job.total || withEngine(offer.bytes, offer);
        if (job.workflowId === offer.workflowId)
          fetching = {
            id,
            name,
            offer,
            stage: 'running',
            received: job.received ?? 0,
            total,
            engine: job.engine,
            current: job.current,
          };
        else fetchOther = job.name || 'Un autre modèle';
        redraw();
        followLater();
      })
      .catch(() => {});
  }
  /**
   * What stands in the place of « Générer » for a model not on this computer (maquette-studio-sans-modele, 27/11), as
   * in the Bobine: « Télécharger · 17,7 Go » in the same glass, its licences in its bubble. One with conditions is
   * read first on the screen (`pane`, « Refuser » under it), and the button says « J’ai lu, télécharger ». Under way,
   * the glass is its bar, « 3,4 / 17,7 Go », « Arrêter » at its right. Greyed, and why, while its source asks for an
   * account or another model downloads. `line`: what it lacks, in amber above the buttons (0.6.474: in the line kept
   * there, form()), or why it could not be.
   */
  function absentGo(workflow) {
    const { name, missing: offer } = workflow,
      size = missingSize(workflow),
      running = fetching?.stage === 'running' && fetching.id === workflow.id,
      held = !running && Boolean(fetching?.stage === 'running' || fetchOther),
      gone = running ? '' : folderGone(offer),
      confirm = !running && !held && !gone && !offer.needsToken && fetching?.stage === 'confirm' && fetching.id === workflow.id,
      glass = node('div', 'studio-go-glass' + (running ? ' is-working' : '')),
      // Greyed, it still answers (greyable): why, in its bubble (pressGo), and nothing is downloaded.
      press = () => (go.disabled ? pressGo(go) : void fetchModel(workflow, { accepted: confirm })),
      go = aiTarget(greyable(button('primary studio-go studio-get', '', press, running ? '' : 'download')), 'generate'),
      words = running ? '' : (confirm ? 'J’ai lu, télécharger · ' : 'Télécharger · ') + size,
      label = node('span', 'studio-go-label', words),
      fill = node('span', 'studio-go-bar');
    fill.setAttribute('aria-hidden', 'true');
    go.append(label, fill);
    // (0.6.479) The engine of a new installation, which the same click prepares, said in its bubble; alone (its files
    // all here), what it is, and its line above the buttons says what lacks: never « pas sur cet ordinateur ».
    const named = licenseSentence(offer.files) || `Télécharger ${name} (${size})`,
      engine = engineText(offer),
      alone = engineOnly(offer);
    go.title = alone ? engine : engine ? `${named.replace(/\.?$/, '.')} ${engine}` : named;
    let line = node(
        'p',
        'studio-absent-line',
        gone ||
          (alone
            ? `Les fichiers de ${name} sont là : il manque le moteur de génération.`
            : `${name} n’est pas sur cet ordinateur.`),
      ),
      pane = null;
    if (engine && !gone) line.title = alone ? engine : `${line.textContent} ${engine}`;
    if (running) {
      // Its bar, its figures (sayFetch), « Arrêter », as a take being made.
      go.disabled = true;
      go.title = missingWhy(workflow);
      go.setAttribute('role', 'progressbar');
      go.setAttribute('aria-valuemin', '0');
      go.setAttribute('aria-valuemax', '100');
      go.setAttribute('aria-label', 'Téléchargement de ' + name);
      const cancel = () => void api('downloads/cancel', {}).catch(error => notice(error.message)),
        halt = button('studio-stop', '', cancel, 'stop');
      halt.setAttribute('aria-label', 'Arrêter le téléchargement');
      halt.title = 'Arrêter le téléchargement';
      glass.append(go, halt);
      line = node('p', 'studio-absent-line', missingWhy(workflow));
      // (0.6.479) Its line too: what the download does changes from its files to the engine (sayFetch). Filled at once:
      // drawn again meanwhile (the tools read again as the engine is prepared), the button stood empty a second.
      fetchLive = { button: go, label, line };
      sayFetch();
    } else {
      glass.append(go);
      if (gone) {
        // Greyed with the reason, its line saying the same.
        go.disabled = true;
        go.title = gone;
      } else if (confirm) {
        // Its licence on the screen, scrolled in itself; the line above the buttons stays (without it the screen grew,
        // and the button went down under the pointer). Refused, nothing is downloaded.
        pane = node('div', 'studio-license-pane');
        const block = licenseBlock({ node, files: offer.files, confirm: true }),
          no = button('secondary studio-decline', 'Refuser', () => ((fetching = null), redraw()));
        no.title = `Ne pas télécharger ${name}`;
        if (block) pane.append(block);
        pane.append(no);
      } else if (held || offer.needsToken) {
        go.disabled = true;
        go.title = missingWhy(workflow);
        // An account: where its token goes, in a line; the whole sentence in its bubble.
        line = node(
          'p',
          'studio-absent-line',
          held ? go.title : `${name} demande un compte Hugging Face : Paramètres › Cloud › Hugging Face.`,
        );
        line.title = go.title;
      } else watchFetch(workflow);
    }
    if (fetchError && !gone) {
      line = node('p', 'studio-error', fetchError);
      line.setAttribute('role', 'alert');
    }
    return { glass, go, line, pane };
  }
  return {
    enCours: downloading,
    pourquoi: missingWhy,
    guetter: watchFetch,
    bouton: absentGo,
    /** Le Studio se redessine : son bouton d'avant n'y est plus. */
    dessine: () => (fetchLive = null),
    /** Une licence à lire pour un autre modèle que celui en main : laissée. */
    enMain(workflow) {
      if (fetching?.stage === 'confirm' && fetching.id !== workflow?.id) fetching = null;
    },
    oublierErreur: () => (fetchError = ''),
    outilsRelus: () => fetchWatched.clear(),
  };
}
