/**
 * (0.6.659) Paramètres › Moodix AI › Ajouter un LLM (maquette du 05/12, planches « Ajouter un LLM » et « Un LLM qui
 * demande un llama.cpp plus récent »):
 * - CONSEILLÉ POUR CET ORDINATEUR (0.6.660): the LLM of lib/llm-advice.json in the version that holds in this card, to
 *   download from Moodix; « Mettre à jour llama.cpp » in the place of « Télécharger » when the llama.cpp in use is too
 *   old for it, the download started once it is updated. Nothing advised (the table holds only what its publisher puts
 *   out): the block is not shown.
 * - three gestures (0.6.790), each a row clicked whole: « Un fichier .gguf » (parametres/llm/garder.mjs, addLLM: the window of the
 *   system, the file added at once), its folder an icon beside it; « Un compte », a sub-page of Moodix AI where an
 *   account is connected (0.6.791, parametres/comptes.mjs openAccountPage: the fiches of remote-llm-ui.mjs; before, a page of
 *   Paramètres › Cloud), whose « ‹ » comes back here; « Un serveur à une adresse » (the editor of « Autre service »,
 *   remote-llm-ui.mjs). What is connected already is in « Vos LLM », not repeated here.
 */
import { EN_COURS } from './parametres/llama.mjs';

const POLL_MS = 700;

/** « 3,1 / 7,4 Go »: what is downloaded of what. */
export function progressText(received, total) {
  const go = bytes => (bytes / 1024 ** 3).toLocaleString('fr-FR', { maximumFractionDigits: 1 });
  return `${go(Math.min(received, total))} / ${go(total)} Go`;
}

/** Under the name of the LLM advised: for which card, its size, its quantification, its bytes and its licence. */
export function adviceLine(advice) {
  const card = advice.card && !advice.lenteur ? `votre carte (${Math.round(advice.card / 1024 ** 3)} Go)` : 'votre processeur';
  const go = `${(advice.bytes / 1024 ** 3).toLocaleString('fr-FR', { maximumFractionDigits: 1 })} Go`;
  const licence = advice.license?.name ? `Licence ${advice.license.name}` : '';
  return { lead: `La version pour ${card} : `, mono: [advice.params, advice.quant, go, licence].filter(Boolean).join(' · ') };
}

export function setupLlmAdd({ $, api, node, icon, onAddAccount = () => {}, onDone = () => {} }) {
  const block = $('llm-advice'),
    card = $('llm-advice-card');
  let view = { advice: null, job: { state: 'idle' } },
    llama = null,
    said = '',
    polling = false,
    afterLlama = false;

  function button(text, className, onclick, glyph = '') {
    const element = node('button', className);
    element.type = 'button';
    if (glyph) element.append(icon(glyph));
    element.append(text);
    element.onclick = onclick;
    return element;
  }
  function paint() {
    const advice = view.advice;
    if (block) block.hidden = !advice;
    if (!advice || !card) return;
    const job = view.job ?? {},
      downloading = job.state === 'running',
      updating = Boolean(llama && EN_COURS.includes(llama.state)),
      line = adviceLine(advice),
      head = node('div', 'llm-advice-head'),
      logo = node('span', 'llm-advice-logo'),
      text = node('div', 'llm-advice-text'),
      title = node('div', 'llm-advice-name'),
      sub = node('div', 'llm-advice-sub');
    logo.append(icon('star'));
    title.append(advice.name, node('span', 'llm-badge', 'LOCAL'), node('span', 'llm-badge is-accent', 'CONSEILLÉ'));
    sub.append(line.lead, node('span', 'llm-advice-mono', line.mono));
    text.append(title, sub);
    head.append(logo, text);
    if (advice.present) head.append(node('span', 'llm-advice-done', 'Dans vos LLM'));
    else if (downloading) {
      const progress = node('div', 'llm-advice-progress'),
        bar = node('div', 'llm-advice-bar'),
        fill = node('span');
      fill.style.width = `${job.total ? Math.floor((100 * job.received) / job.total) : 0}%`;
      bar.append(fill);
      progress.append(node('div', 'llm-advice-mono', progressText(job.received || 0, job.total || 0)), bar);
      head.append(progress, button('Annuler', 'settings-head-button', () => void cancel()));
    } else if (advice.needsLlama || updating) {
      const update = button(updating ? 'Mise à jour…' : 'Mettre à jour llama.cpp', 'primary llm-advice-go', () =>
        void updateLlama(), 'update');
      update.disabled = updating;
      head.append(update);
    } else {
      const go = button('Télécharger', 'primary llm-advice-go', () => void download(), 'download');
      go.title = advice.folder ?? '';
      head.append(go);
    }
    const parts = [head];
    if (advice.needsLlama && !advice.present) {
      const warn = node('div', 'llm-advice-warn');
      warn.append(icon('info'), node('span', '', ''));
      warn.lastChild.append(
        `${advice.name} demande llama.cpp `,
        node('span', 'llm-advice-mono', `b${advice.minBuild}`),
        ' ou plus récent. Le vôtre est le ',
        node('span', 'llm-advice-mono', `b${advice.build}`),
        '. Le téléchargement démarre après la mise à jour.',
      );
      parts.push(warn);
    }
    // Sans carte : dit avant le téléchargement qu'il sera lent à répondre.
    if (advice.lenteur && !advice.present) {
      const slow = node('div', 'llm-advice-warn');
      slow.append(icon('info'), node('span', '', advice.lenteur));
      parts.push(slow);
    }
    const error = said || (job.state === 'error' ? job.error : '') || (llama?.state === 'error' ? llama.error : '');
    if (error) parts.push(node('p', 'config-error llm-advice-error', error));
    card.replaceChildren(...parts);
  }
  async function load() {
    try {
      view = await (await api('llm/advice')).json();
      said = '';
    } catch {
      view = { advice: null, job: { state: 'idle' } };
    }
    paint();
    if (view.job?.state === 'running') void follow();
    return view;
  }
  async function follow() {
    if (polling) return;
    polling = true;
    try {
      while ($('settings')?.open !== false) {
        await new Promise(resolve => setTimeout(resolve, POLL_MS));
        view = await (await api('llm/advice')).json();
        if (afterLlama || EN_COURS.includes(llama?.state)) llama = await (await api('llama')).json();
        // llama.cpp updated: the download asked starts.
        if (afterLlama && llama && !EN_COURS.includes(llama.state)) {
          afterLlama = false;
          if (llama.state === 'done' && view.advice && !view.advice.needsLlama) {
            paint();
            await download();
            return;
          }
        }
        paint();
        if (view.job?.state !== 'running' && !afterLlama) break;
      }
      if (view.job?.state === 'done') onDone();
    } catch (error) {
      said = error.message;
      paint();
    } finally {
      polling = false;
    }
  }
  async function download() {
    said = '';
    try {
      view = { ...view, job: await (await api('llm/advice/download', {})).json() };
    } catch (error) {
      said = error.message;
    }
    paint();
    if (view.job?.state === 'running') void follow();
  }
  async function cancel() {
    try {
      view = await (await api('llm/advice/cancel', {})).json();
    } catch (error) {
      said = error.message;
    }
    paint();
  }
  async function updateLlama() {
    said = '';
    try {
      llama = await (await api('llama/install', {})).json();
      afterLlama = true;
    } catch (error) {
      said = error.message;
    }
    paint();
    void follow();
  }

  // (0.6.791) « Un compte »: the page of the accounts, in Moodix AI (the page says where: app.js).
  if ($('llm-add-account')) $('llm-add-account').onclick = () => onAddAccount();

  return { load, paint, view: () => view };
}
