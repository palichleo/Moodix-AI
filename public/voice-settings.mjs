/**
 * (0.6.525) Paramètres › Moodix AI › Voix: the voice of the conversation vocale (Pocket TTS, « Estelle »), installed
 * or taken away at once, as the model of the dictation is (public/dictation-settings.mjs): « Télécharger » with its
 * licence under the pointer, « Annuler » while it comes, « Retirer » asked first. Nothing to keep at « Enregistrer ».
 * Greyed with its reason where it cannot run (neither Windows nor Linux on x64). Until it is installed, the
 * conversation vocale speaks with the voice of the system.
 */
import { sizeText } from './missing-file.mjs';

const REMOVE_QUESTION = size =>
  `Retirer la voix de cet ordinateur ? Ses fichiers (${size}) sont effacés : la conversation vocale reprend la voix ` +
  'du système.';
// CC-BY-4.0 as the page writes it.
const licenseName = license => String(license?.name || 'CC-BY-4.0').replace(/^CC-BY-4\.0$/, 'CC BY 4.0');
export const licenseTip = license =>
  licenseName(license) === 'CC BY 4.0'
    ? 'Licence CC BY 4.0 : usage personnel et commercial permis, en citant Kyutai.'
    : `Licence ${licenseName(license)}.`;
// What lib/model-downloads.mjs says while the environment of the voice is made (lib/voice.mjs, its `progress`).
const PREPARING = 'Préparation de la voix';

/** What the line « Voix » says: to download (its size), downloading (how far), being prepared, installed. */
export function voiceLine(status) {
  const model = status?.model ?? {},
    job = status?.job ?? {};
  if (job.state === 'running') {
    if (job.current === PREPARING) return 'Préparation de la voix…';
    const total = Number(job.total) || 0,
      received = Math.min(total, Number(job.received) || 0),
      share = total ? Math.floor((received / total) * 100) : 0;
    return `Téléchargement : ${share} % · ${sizeText(received)} sur ${sizeText(total)}`;
  }
  if (status?.installed) return `Estelle, de Kyutai · installée · ${sizeText(model.bytes)}`;
  // Its size unknown (the server not read): never « 1 Mo à télécharger ».
  const left = Number(model.left || model.bytes) || 0;
  return `Estelle, de Kyutai · ${left ? `${sizeText(left)} à télécharger · ` : ''}${licenseName(model.license)}`;
}

export function setupVoiceSettings({
  $,
  api,
  // The conversation vocale (public/voice-mode.mjs): told once the voice came or left.
  voice = null,
  confirmFn = text => globalThis.confirm(text),
  wait = ms => new Promise(resolve => setTimeout(resolve, ms)),
}) {
  let status = null,
    acting = false,
    following = false,
    said = '';
  const section = $('voice-settings');
  if (!section) return { load: async () => {}, close() {} };
  const get = $('voice-get');
  get.onclick = () => void act();

  function paint() {
    const installed = Boolean(status?.installed),
      running = status?.job?.state === 'running',
      // Greyed, not hidden: why it cannot be installed on this computer, under the pointer.
      off = Boolean(status && status.available === false && !installed);
    $('voice-model').textContent = voiceLine(status);
    get.textContent = running ? 'Annuler' : installed ? 'Retirer' : 'Télécharger';
    get.title = off ? status.why || '' : running || installed ? '' : licenseTip(status?.model?.license);
    if (!get.title && get.dataset) delete get.dataset.tip;
    if (off) get.setAttribute('aria-disabled', 'true');
    else get.removeAttribute('aria-disabled');
    get.disabled = acting || !status;
    const line = said || (status?.job?.state === 'error' ? status.job.error : '') || status?.engine?.error || '';
    $('voice-state').textContent = line;
    $('voice-state').hidden = !line;
  }

  async function read() {
    status = await (await api('voice')).json();
    return status;
  }
  /** Opened: what the server says; an installation under way is followed again. */
  async function load() {
    said = '';
    try {
      await read();
    } catch (error) {
      status = null;
      said = error.message;
    }
    paint();
    if (status?.job?.state === 'running') void follow();
  }
  /** « Télécharger », « Annuler », « Retirer »: at once. */
  async function act() {
    if (!status || acting || get.getAttribute('aria-disabled') === 'true') return;
    const running = status.job?.state === 'running';
    if (status.installed && !running && !confirmFn(REMOVE_QUESTION(sizeText(status.model?.bytes)))) return;
    acting = true;
    said = '';
    paint();
    try {
      const route = running ? 'voice/cancel' : status.installed ? 'voice/remove' : 'voice/download';
      status = await (await api(route, {})).json();
    } catch (error) {
      said = error.message;
    } finally {
      acting = false;
    }
    paint();
    void voice?.refresh?.();
    if (status?.job?.state === 'running') void follow();
  }
  /** The installation as it goes, while the settings are open. */
  async function follow() {
    if (following) return;
    following = true;
    try {
      while ($('settings')?.open !== false) {
        await wait(700);
        await read();
        paint();
        if (status.job?.state !== 'running') break;
      }
    } catch (error) {
      said = error.message;
      paint();
    } finally {
      following = false;
    }
    void voice?.refresh?.();
  }

  return { load, close() {} };
}
