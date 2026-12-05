/**
 * (0.6.603, l'atelier, étape 3) The block « Compris » of the conversation (canvas « Studio et Bobine réunis »,
 * planches ConvEtapes, CompriscCase, DicteeSimple): what Moodix AI understood before a creation, in place of the card
 * of its proposal. Its settings are underlined in dots; a click opens their small menu and sets the choice, without a
 * new message. At its foot, « Lancer directement » (the setting of Paramètres, the same data), « Annuler » and
 * « Valider »; while it is made, its ring at the top right and « Arrêter »; once made, a tick, and it folds into one
 * line that a click opens again.
 * The settings are found by the page in the words of Moodix AI (`marked`): no word of the model is asked for them.
 */
import { closePopup, openPopup } from './glass-menu.mjs';

/**
 * The words of Moodix AI, each setting underlined where they say it (its first time), the others after them:
 * [{ text }, { setting }]. `settings`: [{ key, text }].
 */
export function marked(words, settings = []) {
  const text = String(words ?? '').trim(),
    found = [],
    rest = [];
  for (const setting of settings) {
    const value = String(setting?.text ?? '');
    if (!value) continue;
    const at = text.indexOf(value);
    // (Not inside another one already underlined.)
    if (at >= 0 && !found.some(one => at < one.at + one.setting.text.length && one.at < at + value.length))
      found.push({ at, setting });
    else rest.push(setting);
  }
  found.sort((a, b) => a.at - b.at);
  const parts = [];
  let from = 0;
  for (const { at, setting } of found) {
    if (at > from) parts.push({ text: text.slice(from, at) });
    parts.push({ setting });
    from = at + setting.text.length;
  }
  if (from < text.length) parts.push({ text: text.slice(from) });
  for (const [index, setting] of rest.entries()) {
    parts.push({ text: parts.length ? (index ? ' · ' : (/[.!?…]$/.test(text) ? ' ' : ' · ')) : '' });
    parts.push({ setting });
  }
  return parts.filter(part => part.setting || part.text);
}

/** What its foot shows, in each state: the switch, « Annuler », « Valider », « Arrêter ». */
export function footOf(state) {
  if (state === 'waiting') return { auto: true, cancel: true, validate: true, stop: false };
  if (state === 'question') return { auto: true, cancel: true, validate: false, stop: false };
  if (state === 'running') return { auto: true, cancel: false, validate: false, stop: true };
  return { auto: false, cancel: false, validate: false, stop: false };
}

/** The words of its folded line: « COMPRIS · Un film de 1:30… », cut at 80 characters. */
export const foldedWords = words => {
  const text = String(words ?? '').replace(/\s+/g, ' ').trim();
  return text.length > 80 ? text.slice(0, 79).trimEnd() + '…' : text;
};

/**
 * One block. `words`: what Moodix AI understood; `question`: what it asks first ('' when nothing); `settings`:
 * [{ key, text, choices: [{ value, text, off }] }] (each choice set by `onSetting(key, value)`); `auto`:
 * { on, off: why it cannot be switched, tip }. `onAuto(on)`, `onCancel()`, `onValidate()`, `onStop()`.
 * `update({ state, fraction, step, settings, auto, why })`: waiting, question, running, done, stopped, failed,
 * declined.
 */
export function setupCompris({
  node,
  icon,
  words = '',
  question = '',
  settings = [],
  auto = { on: false },
  onSetting = () => {},
  onAuto = () => {},
  onCancel = () => {},
  onValidate = () => {},
  onStop = () => {},
  page = globalThis.document,
}) {
  const element = node('section', 'compris'),
    head = node('div', 'compris-head'),
    label = node('span', 'compris-label', 'Compris'),
    corner = node('span', 'compris-corner'),
    line = node('p', 'compris-words'),
    asked = node('p', 'compris-question'),
    foot = node('div', 'compris-foot'),
    toggle = node('button', 'compris-auto'),
    knob = node('span', 'compris-auto-knob'),
    toggleWord = node('span', 'compris-auto-word', 'Lancer directement'),
    cancel = node('button', 'compris-cancel', 'Annuler'),
    validate = node('button', 'compris-validate', 'Valider'),
    stop = node('button', 'compris-stop'),
    folded = node('button', 'compris-folded');
  element.setAttribute('aria-label', 'Compris');
  toggle.type = cancel.type = validate.type = stop.type = folded.type = 'button';
  toggle.setAttribute('role', 'switch');
  toggle.append(knob, toggleWord);
  stop.append(icon('stop'), node('span', '', 'Arrêter'));
  head.append(label, corner);
  foot.append(toggle, node('span', 'compris-gap'), cancel, validate, stop);
  element.append(folded, head, line, asked, foot);
  let state = 'waiting',
    current = { settings, auto, fraction: null, step: '', why: '' },
    open = true,
    menu = null;
  function closeMenu() {
    if (!menu) return;
    closePopup(menu.element);
    menu.element.remove?.();
    menu.anchor.setAttribute('aria-expanded', 'false');
    menu = null;
  }
  /** The small menu of a setting: its choices, the one in hand ticked; a choice is set at once. */
  function openMenu(setting, anchor) {
    if (menu?.anchor === anchor) return closeMenu();
    closeMenu();
    const list = node('div', 'glass-menu compris-menu');
    list.setAttribute('role', 'menu');
    list.setAttribute('aria-label', setting.name || setting.text);
    for (const choice of setting.choices ?? []) {
      const item = node('button', 'glass-menu-item' + (choice.off ? ' is-off' : ''));
      item.type = 'button';
      item.setAttribute('role', 'menuitemradio');
      item.setAttribute('aria-checked', String(choice.text === setting.text));
      item.append(node('span', '', choice.text));
      if (choice.text === setting.text) item.append(icon('check'));
      if (choice.off) {
        item.setAttribute('aria-disabled', 'true');
        item.title = choice.off;
      }
      item.onclick = () => {
        if (choice.off) return;
        closeMenu();
        onSetting(setting.key, choice.value);
        anchor.focus?.({ preventScroll: true });
      };
      list.append(item);
    }
    list.onkeydown = event => {
      if (event.key !== 'Escape') return;
      event.preventDefault?.();
      closeMenu();
      anchor.focus?.({ preventScroll: true });
    };
    (page?.body ?? element).append(list);
    anchor.setAttribute('aria-expanded', 'true');
    menu = { element: list, anchor };
    openPopup(list, anchor, { align: 'start' });
    list.querySelector?.('.glass-menu-item:not(.is-off)')?.focus?.();
  }
  page?.addEventListener?.(
    'pointerdown',
    event => {
      if (menu && !menu.element.contains?.(event.target) && !menu.anchor.contains?.(event.target)) closeMenu();
    },
    true,
  );
  function sayWords() {
    const editable = state === 'waiting' || state === 'question';
    line.replaceChildren(
      ...marked(words, current.settings).map(part => {
        if (!part.setting) return part.text;
        if (!editable || !part.setting.choices?.length) return node('span', 'compris-setting is-still', part.setting.text);
        const button = node('button', 'compris-setting', part.setting.text);
        button.type = 'button';
        button.setAttribute('aria-haspopup', 'menu');
        button.setAttribute('aria-expanded', 'false');
        button.title = (part.setting.name ? part.setting.name + ' : ' : '') + 'cliquez pour changer';
        button.onclick = () => openMenu(part.setting, button);
        return button;
      }),
    );
  }
  function sayFoot() {
    const shown = footOf(state),
      on = Boolean(current.auto?.on),
      off = current.auto?.off || '';
    foot.hidden = !open || !Object.values(shown).some(Boolean);
    // (0.6.710) Hidden where nothing is created (a film laid in the bobine: « Créer » waits there).
    toggle.hidden = !shown.auto || Boolean(current.auto?.hidden);
    toggle.setAttribute('aria-checked', String(on));
    toggle.classList.toggle('is-on', on);
    toggle.setAttribute('aria-disabled', String(Boolean(off)));
    toggle.title = off || current.auto?.tip || 'Pour toutes vos créations';
    cancel.hidden = !shown.cancel;
    validate.hidden = !shown.validate;
    stop.hidden = !shown.stop;
  }
  function sayCorner() {
    corner.replaceChildren();
    corner.className = 'compris-corner';
    corner.removeAttribute?.('title');
    if (state === 'running') {
      const ring = node('span', 'compris-ring');
      ring.style.setProperty?.('--fill', String(Number.isFinite(current.fraction) ? current.fraction : 0.08));
      corner.append(ring);
      corner.title = current.step || 'En cours';
      corner.setAttribute('aria-label', current.step || 'En cours');
    } else if (state === 'done') {
      corner.append(icon('check'));
      corner.setAttribute('aria-label', 'Fait');
    } else corner.setAttribute('aria-label', '');
  }
  function sayAll() {
    element.dataset.state = state;
    const closed = ['done', 'declined', 'stopped', 'failed'].includes(state);
    element.classList.toggle('is-folded', closed && !open);
    folded.hidden = !(closed && !open);
    head.hidden = line.hidden = closed && !open;
    asked.hidden = !question || (closed && !open);
    asked.textContent = question;
    const end = state === 'done' ? ' ✓' : state === 'declined' ? ' · Annulé' : state === 'stopped' ? ' · Arrêté' : '';
    folded.replaceChildren(node('span', 'compris-label', 'Compris'), node('span', 'compris-folded-words', foldedWords(words)));
    if (end) folded.append(node('span', 'compris-folded-end' + (state === 'failed' ? ' is-failed' : ''), end.trim()));
    if (state === 'failed') folded.append(node('span', 'compris-folded-end is-failed', 'Échec'));
    folded.title = state === 'failed' && current.why ? current.why : 'Rouvrir';
    folded.setAttribute('aria-expanded', 'false');
    sayWords();
    sayFoot();
    sayCorner();
  }
  toggle.onclick = () => {
    if (current.auto?.off) return;
    onAuto(!current.auto?.on);
  };
  cancel.onclick = () => onCancel();
  validate.onclick = () => onValidate();
  stop.onclick = () => onStop();
  folded.onclick = () => {
    open = true;
    sayAll();
  };
  // A click on its head, once it is over, folds it again.
  head.onclick = () => {
    if (!['done', 'declined', 'stopped', 'failed'].includes(state)) return;
    open = false;
    sayAll();
  };
  sayAll();
  return {
    element,
    update(next = {}) {
      const was = state;
      if (next.state) state = next.state;
      // (0.6.710) What Moodix AI understood, said again once it knows more (a film laid: its own sentence).
      if (typeof next.words === 'string' && next.words.trim()) words = next.words;
      current = {
        settings: next.settings ?? current.settings,
        auto: next.auto ?? current.auto,
        fraction: next.fraction === undefined ? current.fraction : next.fraction,
        step: next.step ?? current.step,
        why: next.why ?? current.why,
      };
      // Over: it folds into its line once (a click opens it again).
      if (was !== state && ['done', 'declined', 'stopped'].includes(state)) open = false;
      if (state !== 'waiting' && state !== 'question') closeMenu();
      sayAll();
    },
    get state() {
      return state;
    },
  };
}

/**
 * (0.6.710, planche ConvPastille) The line under a block « Compris » once its work is done: a tick and what was made,
 * « 9 prises créées », in grey, without a frame.
 */
export function doneLine({ node, icon, text, failed = false }) {
  const line = node('p', 'compris-done' + (failed ? ' is-failed' : ''));
  line.setAttribute('role', 'status');
  if (icon) line.append(icon('check'));
  line.append(node('span', '', text));
  return line;
}

/**
 * (0.6.603) After remarks about several takes (planche ConvEtapes, 3): the takes in a row, in pictures, and under each
 * what Moodix AI understood, to correct in place; at the foot, at the right, « Annuler » · « Valider ».
 * `items`: [{ take, understood, thumb, media }]; `onAnswer({ validated, items })`, once.
 */
export function setupRemarks({ node, items = [], onAnswer = () => {} }) {
  const element = node('section', 'compris is-asking is-remarks'),
    head = node('div', 'compris-head'),
    row = node('div', 'compris-takes'),
    foot = node('div', 'compris-foot'),
    cancel = node('button', 'compris-cancel', 'Annuler'),
    validate = node('button', 'compris-validate', 'Valider'),
    fields = [];
  element.setAttribute('aria-label', 'Compris');
  cancel.type = validate.type = 'button';
  head.append(node('span', 'compris-label', 'Compris'));
  for (const item of items) {
    const figure = node('figure', 'compris-take'),
      picture = node('div', 'compris-take-picture' + (item.media === 'audio' ? ' is-sound' : '')),
      name = node('figcaption', 'compris-take-name', `Prise ${item.take}`),
      field = node('textarea', 'compris-take-words');
    if (item.thumb) {
      const image = node('img');
      image.src = item.thumb;
      image.alt = '';
      picture.append(image);
    }
    field.value = item.understood;
    field.rows = 3;
    field.maxLength = 200;
    field.setAttribute('aria-label', `Ce que Moodix AI a compris de la prise ${item.take}`);
    figure.append(picture, name, field);
    row.append(figure);
    fields.push({ take: item.take, field });
  }
  foot.append(node('span', 'compris-gap'), cancel, validate);
  element.append(head, row, foot);
  let answered = false;
  const answer = validated => {
    if (answered) return;
    answered = true;
    for (const button of [cancel, validate]) button.disabled = true;
    for (const { field } of fields) field.readOnly = true;
    element.dataset.state = validated ? 'done' : 'declined';
    onAnswer({
      validated,
      items: fields.map(({ take, field }) => ({ take, understood: String(field.value ?? '').trim() || '—' })),
    });
  };
  cancel.onclick = () => answer(false);
  validate.onclick = () => answer(true);
  element.dataset.state = 'waiting';
  return { element, answer };
}

/**
 * (0.6.603) In doubt, Moodix AI asks between two takes, shown in pictures: a click on one answers; « Annuler » under
 * them. `takes`: [{ take, thumb, media }]; `onAnswer({ take })` ({} when cancelled), once.
 */
export function setupChoice({ node, question = '', takes = [], onAnswer = () => {} }) {
  const element = node('section', 'compris is-asking is-choice'),
    head = node('div', 'compris-head'),
    asked = node('p', 'compris-question', question),
    row = node('div', 'compris-takes'),
    foot = node('div', 'compris-foot'),
    cancel = node('button', 'compris-cancel', 'Annuler'),
    choices = [];
  element.setAttribute('aria-label', 'Une question de Moodix AI');
  cancel.type = 'button';
  head.append(node('span', 'compris-label', 'Une question'));
  let answered = false;
  const answer = take => {
    if (answered) return;
    answered = true;
    for (const button of [cancel, ...choices]) button.disabled = true;
    element.dataset.state = Number.isInteger(take) ? 'done' : 'declined';
    for (const button of choices) button.classList?.toggle?.('is-chosen', Number(button.dataset.take) === take);
    onAnswer(Number.isInteger(take) ? { take } : {});
  };
  for (const item of takes) {
    const button = node('button', 'compris-take is-choice'),
      picture = node('span', 'compris-take-picture' + (item.media === 'audio' ? ' is-sound' : ''));
    button.type = 'button';
    button.dataset.take = String(item.take);
    if (item.thumb) {
      const image = node('img');
      image.src = item.thumb;
      image.alt = '';
      picture.append(image);
    }
    button.append(picture, node('span', 'compris-take-name', `Prise ${item.take}`));
    button.setAttribute('aria-label', `Prise ${item.take}`);
    button.onclick = () => answer(item.take);
    row.append(button);
    choices.push(button);
  }
  foot.append(node('span', 'compris-gap'), cancel);
  cancel.onclick = () => answer(null);
  element.append(head, asked, row, foot);
  element.dataset.state = 'waiting';
  return { element, answer };
}
