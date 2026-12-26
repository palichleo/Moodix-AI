/**
 * Les commandes du formulaire : un bouton, un champ, une glissière ; une ligne coupée, entière dans sa bulle.
 */
import { wholeWhenCut } from '../../help-tips.mjs';

export function champs(studio) {
  const { etat, node, icon, locked, aiTarget } = studio;
  const button = (className, text, onclick, glyph) => {
    const control = node('button', className);
    control.type = 'button';
    if (glyph) control.append(icon(glyph));
    if (text) control.append(node('span', '', text));
    control.onclick = onclick;
    return control;
  };
  function field(label, control, { help, tip, side = '', wide = false } = {}) {
    const wrapper = node('label', 'studio-field' + (wide ? ' is-wide' : '')),
      title = node('span', 'studio-label', label);
    // « ? » at the right of the name: its help at once under the pointer or on focus, as in the
    // settings (public/help-tips.mjs). A click on it does not go to the field.
    if (tip) {
      const ask = node('span', 'help-tip studio-tip', '?');
      ask.tabIndex = 0;
      ask.setAttribute('role', 'img');
      ask.setAttribute('aria-label', 'Aide : ' + tip);
      ask.dataset.help = tip;
      // (0.6.205) `side`: beside the window it is in, where above its « ? » it covered the name of the window.
      if (side) ask.dataset.tipSide = side;
      ask.onclick = event => event.preventDefault();
      title.append(ask);
    }
    wrapper.append(title, control);
    if (help) wrapper.append(node('small', 'field-help', help));
    return wrapper;
  }
  function select(choices, value, onchange) {
    const control = node('select');
    for (const [key, text] of choices) control.add(new Option(text, String(key)));
    control.value = String(value);
    control.onchange = () => onchange(control.value);
    return control;
  }
  function textarea(value, rows, placeholder, oninput) {
    const control = node('textarea');
    control.rows = rows;
    control.value = value;
    control.placeholder = placeholder;
    control.oninput = () => oninput(control.value);
    return control;
  }
  /** Whether the workflow takes images in this role. */
  const takesImages = (workflow, role) =>
    Boolean(workflow.roles?.[role]?.count && workflow.roles[role].media.includes('image'));
  /** Whether the workflow takes a video in this role (the one a character is replaced in). */
  const takesVideo = (workflow, role) =>
    Boolean(workflow.roles?.[role]?.count && workflow.roles[role].media.includes('video'));
  /** (0.6.722) Whether the workflow takes a sound in this role: the reply of LTX 2.5. */
  const takesSound = (workflow, role) =>
    Boolean(workflow.roles?.[role]?.count && workflow.roles[role].media.includes('audio'));
  /**
   * A thin bar (2 px, its handle 8 px) over `count` choices, at `index`: its filled part in the
   * gradient of all the bars, as far as `share(index)` between its ends (the gradient spreads over
   * the whole bar, only the part travelled shows); `notches` for a bar of a few choices, those
   * passed in the colour of their place. Returns the bar and its value, written by `text`.
   */
  function slider({ label, key, count, index, share, text, onInput, notches = false, disabled = false }) {
    const track = node('div', 'studio-bar-track' + (notches ? ' has-notches' : '')),
      bar = node('input', 'studio-bar'),
      value = node('output', 'studio-bar-value', text(index));
    bar.type = 'range';
    bar.min = '0';
    bar.max = String(Math.max(0, count - 1));
    bar.step = '1';
    bar.value = String(index);
    bar.disabled = disabled || locked();
    bar.setAttribute('aria-label', label);
    if (key) aiTarget(bar, key);
    const marks = [];
    if (notches && count > 1)
      for (let at = 0; at < count; at++) {
        const mark = node('span', 'studio-bar-notch');
        mark.setAttribute('aria-hidden', 'true');
        mark.style.left = `calc(4px + ${at / (count - 1)} * (100% - 8px))`;
        marks.push(mark);
      }
    const show = place => {
      bar.style.setProperty?.('--fill', String(share(place)));
      value.textContent = text(place);
      bar.setAttribute('aria-valuetext', text(place));
      marks.forEach((mark, at) => {
        mark.style.background = at <= place ? 'rgb(238, 232, 222)' : '';
        mark.classList.toggle('is-passed', at <= place);
      });
    };
    show(index);
    bar.oninput = () => {
      const place = Number(bar.value);
      show(place);
      onInput(place);
      studio.paintSave();
    };
    track.append(bar, ...marks);
    return { track, value };
  }
  /** One line « label — thin bar — value » (axolithe-design.md 8, 9). */
  function barLine(label, options) {
    const row = node('div', 'studio-bar-line'),
      { track, value } = slider({ label, ...options });
    row.append(node('span', 'studio-bar-label', label), track, value);
    return row;
  }
  function message(text) {
    // (22/12) Le Studio comme il sera, et la raison au milieu de l'écran : seule, elle laissait des boutons nus.
    const panel = node('div', 'studio-desk is-empty');
    panel.append(...studio.shell(null, text));
    return panel;
  }
  /**
   * A block of the Studio: what it holds, in its body. No grain of its own any more: the grain of the
   * room is behind the glass, never over a picture (reference-maquettes.md).
   */
  function grained(block) {
    const body = node('div', 'studio-block-body');
    body.append(...block.children);
    block.replaceChildren(body);
    return block;
  }
  /**
   * (0.6.474) A sentence of the line above the buttons, cut at its end (.studio-under): whole in its bubble when it is
   * cut (help-tips.mjs, wholeWhenCut). A sentence with a bubble of its own keeps it, which says more than the line: the
   * account asked for (0.6.480).
   */
  function wholeInBubble(line) {
    if (!line.title) wholeWhenCut(line);
  }
  /**
   * (0.6.773) The cases under the prompt, when they scroll: their foot fades while there is more to see under it
   * (studio/colonne.css, is-more), said again as they scroll and as the panel changes height. Said at once on each drawing, so
   * that nothing blinks while a take is made.
   */
  // (0.6.775) The text of the prompt too: its foot fades only while text is left under it (studio/colonne.css), said again as
  // it is written in (the keys, the dictation, a prompt improved, a proposal set), as it scrolls and changes height.
  const moreWatches = new Map();
  function moreBelow(zone, key = 'inputs') {
    moreWatches.get(key)?.disconnect();
    moreWatches.delete(key);
    if (!zone?.classList) return;
    const say = () => zone.classList.toggle('is-more', zone.scrollTop + zone.clientHeight < zone.scrollHeight - 1);
    // (22/12) La surveillance le dit elle-même, avant que l'image ne soit dessinée : le demander ici referait la mise en page.
    if (typeof ResizeObserver !== 'function') say();
    zone.addEventListener?.('scroll', say, { passive: true });
    if (key === 'prompt') zone.addEventListener?.('input', say);
    if (typeof ResizeObserver === 'function') {
      const watch = new ResizeObserver(say);
      watch.observe(zone);
      moreWatches.set(key, watch);
    }
  }
  function scrollAgain(selector, at) {
    const block = etat.tops[at] ? document.querySelector?.(selector) : null;
    if (block) block.scrollTop = etat.tops[at];
  }
  return {
    button, field, select, textarea, takesImages, takesVideo, takesSound, slider, barLine, message, grained,
    wholeInBubble, moreBelow, scrollAgain,
  };
}
