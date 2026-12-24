/**
 * (0.6.623) The bar of the choice of several takes, at the foot of the page: « 4 prises choisies », Télécharger · Mettre
 * dans une bobine · Favoris · J'aime · Je n'aime pas · Supprimer, each its icon and its name, then a × that lets go of
 * all; what cannot be done greyed, why under the pointer; « Supprimer » asks above it first. (0.6.928, Léo le 14/12 :
 * « T'as qu'à reprendre le même menu contextuel qu'il y a dans Archive ») One piece for the Archives (library.mjs) and
 * for the Prises of the Studio (montage.mjs), each saying what its acts do (`run`) and why one cannot be done; (« un
 * petit grain […] un petit fond avec des petites couleurs blanches, exactement comme le menu quand on clique sur info
 * […] une prise audio ») the glass of the panel Infos of a sound: its ivory light and the grain of the room, under the
 * words (glassLight), the question of « Supprimer » too.
 */

import { glowMask } from './media-light.mjs';

/** Its acts, in their order: their name for the page, their drawing, their words. */
export const CHOICE_ACTS = [
  ['download', 'download', 'Télécharger'],
  ['bobine', 'reel', 'Mettre dans une bobine'],
  ['favorite', 'star', 'Favoris'],
  ['like', 'like', 'J’aime'],
  ['dislike', 'dislike', 'Je n’aime pas'],
  ['remove', 'trash', 'Supprimer'],
];

/**
 * The light of a glass of the choice (its bar, its question): two glows of ivory, the dithered picture of the glow of a
 * sound as their mask (media-light.mjs, glowMask: made the first time a glass is shown, never when a page opens), and
 * the grain of the room, under what it holds (studio/choix.css, `.choice-light`).
 */
export function glassLight(node) {
  const light = node('span', 'choice-light');
  light.setAttribute('aria-hidden', 'true');
  light.append(node('span', 'choice-glow is-left'), node('span', 'choice-glow is-right'), node('span', 'choice-grain'));
  return light;
}
const lightUp = (light, node) => light.style?.setProperty?.('--glow-mask', glowMask(node));

/**
 * The bar: `element` (the page's own, else a new one), `run(id)` at a press on an act that can be done, `letGo()` at a
 * press on ×. Returns { bar, acts, paint, ask, unask }: `paint(count, { why, pressed })` shows it for `count` takes
 * chosen (hidden for none), each act greyed with its reason (`why[id]`, '' when it can be done) and pressed when all the
 * takes have it (`pressed[id]`); `ask(question, keys)` puts the question of « Supprimer » above it, its light under its
 * words; `unask()` takes it away. `keys` : les prises choisies ; dès que `paint` en dit d'autres, la question s'en va (une prise
 * laissée après elle partait quand même).
 */
export function choiceBar({ node, icon, notice, run, letGo, element = null }) {
  const bar = element ?? node('div', 'library-bar'),
    count = node('span', 'library-bar-count'),
    acts = {},
    light = glassLight(node);
  let asking = null,
    asked = '',
    lit = false;
  const rule = () => {
    const line = node('span', 'library-bar-rule');
    line.setAttribute('aria-hidden', 'true');
    return line;
  };
  for (const [id, glyph, words] of CHOICE_ACTS) {
    const button = (acts[id] = node('button', 'library-act'));
    button.type = 'button';
    button.dataset.act = id;
    button.append(icon(glyph), node('span', '', words));
    button.onclick = () => {
      if (button.getAttribute('aria-disabled') === 'true') return void notice(button.dataset.tip || words);
      run(id);
    };
  }
  const close = node('button', 'library-act is-close');
  close.type = 'button';
  close.append(icon('close'));
  close.setAttribute('aria-label', 'Tout désélectionner');
  close.dataset.tip = 'Tout désélectionner (Échap)';
  close.onclick = () => letGo();
  bar.setAttribute('role', 'toolbar');
  bar.setAttribute('aria-label', 'Prises choisies');
  count.setAttribute('role', 'status');
  bar.append(light, count, rule(), ...CHOICE_ACTS.map(([id]) => acts[id]), rule(), close);
  bar.hidden = true;
  const named = keys => [...keys].sort().join(' ');
  function unask() {
    asking?.remove?.();
    asking = null;
  }
  return {
    bar,
    acts,
    paint(chosen, { why = {}, pressed = {}, keys = [] } = {}) {
      bar.hidden = !chosen;
      if (!chosen || (asking && named(keys) !== asked)) unask();
      if (!chosen) return;
      if (!lit) lightUp(light, node);
      lit = true;
      count.textContent = chosen + (chosen > 1 ? ' prises choisies' : ' prise choisie');
      for (const [id] of CHOICE_ACTS) {
        const button = acts[id],
          reason = why[id] ?? '';
        button.setAttribute('aria-disabled', String(Boolean(reason)));
        if (reason) button.dataset.tip = reason;
        else delete button.dataset.tip;
        if (id in pressed) button.setAttribute('aria-pressed', String(pressed[id] === true));
        else button.removeAttribute?.('aria-pressed');
      }
    },
    ask(question, keys = []) {
      unask();
      asked = named(keys);
      const under = glassLight(node);
      lightUp(under, node);
      question.prepend?.(under);
      asking = question;
      bar.append(question);
      question.querySelector?.('.studio-confirm-no')?.focus?.();
    },
    unask,
  };
}

/**
 * What « Favoris », « J'aime » or « Je n'aime pas » (`kind`) does to the takes chosen (`outputs`): given to all, or
 * taken from all when they all have it already ({ favorite } or { opinion }, as a tile marks one take).
 */
export function choiceChange(outputs, kind) {
  const has = output => (kind === 'favorite' ? output?.favorite === true : output?.opinion === kind),
    all = outputs.length > 0 && outputs.every(has);
  return kind === 'favorite' ? { favorite: !all } : { opinion: all ? null : kind };
}
/** Which of these marks all the takes chosen have: { favorite, like, dislike }. */
export const choicePressed = outputs => ({
  favorite: outputs.length > 0 && outputs.every(output => output?.favorite === true),
  like: outputs.length > 0 && outputs.every(output => output?.opinion === 'like'),
  dislike: outputs.length > 0 && outputs.every(output => output?.opinion === 'dislike'),
});

/**
 * « Télécharger »: one take, its file; several, one ZIP of their files made by the server (POST /api/takes/zip), with
 * the browser's own download in both cases. `outputOf(record)`: the output of a take that is chosen.
 */
export async function downloadTakes(records, { api, node, notice, outputOf }) {
  const files = records.filter(record => outputOf(record)?.originalUrl);
  if (!files.length) return;
  const save = (url, name) => {
    const link = node('a');
    link.href = url;
    link.download = name;
    link.click?.();
  };
  try {
    if (files.length === 1) {
      const output = outputOf(files[0]);
      return save(output.originalUrl, output.source?.filename ?? '');
    }
    const asked = files.map(record => ({ conversationId: record.conversationId, id: record.id, index: record.outputIndex ?? 0 })),
      { url, name } = await (await api('takes/zip', { takes: asked })).json();
    save(url, name);
  } catch (error) {
    notice(error.message);
  }
}
