// The context of a local LLM (rust/crates/axolithe-models/src/contexte.rs): never under 32 K, the first choice, which
// is also the one of an LLM never set; up to what the model says it takes (`contextMax` of its facts), 1 M at most
// and for a model that does not say.
export const CONTEXT_SIZES = Object.freeze([32768, 65536, 131072, 262144, 524288, 1048576]);
export const OUTPUT_LIMITS = Object.freeze([1024, 2048, 4096, 8192, 16384, 32768]);
// « Automatique » (`null`, axolithe-models/src/sortie.rs) : ce que le contexte laisse, 32 000 tokens au plus. Le défaut, au bout
// de l'échelle : aucun nombre ne laisse une réponse aussi longue dans tous les contextes.
const AUTO = null;
const format = value => (value === AUTO ? 'Automatique' : `${new Intl.NumberFormat('fr-FR').format(value)} tokens`);
// One scale for both (parametres-maquette.md, captures 41 and 42): 1 K · 2 K · … · 1 M, a column
// of 40 px each; the round handle of 14 px.
// Une échelle de même largeur pour les deux curseurs (maquette) : ses crans à intervalles égaux.
const SCALE = 348,
  EDGE = 29,
  THUMB = 14;
const short = tokens => {
  if (tokens === AUTO) return 'Auto';
  const [amount, unit] = tokens >= 1048576 ? [tokens / 1048576, 'M'] : [tokens / 1024, 'K'];
  return (Number.isInteger(amount) ? String(amount) : amount.toFixed(1).replace('.', ',')) + '\u202f' + unit;
};
/** The contexts a model can be given: the choices up to what it takes, and that last one itself. */
export function contextsUpTo(contextMax) {
  const [least, most] = [CONTEXT_SIZES[0], CONTEXT_SIZES.at(-1)],
    top = Number.isInteger(contextMax) ? Math.min(most, Math.max(least, contextMax)) : most;
  return [...new Set([...CONTEXT_SIZES.filter(tokens => tokens <= top), top])];
}

/**
 * The notches of a control on the scale: its rail (in the accent up to the value), a notch of 6 px
 * and its label for each of `labels`, the value's label lit. The range of the page lies over its notches,
 * its steps on theirs. `selected`: the rank of the value (one between two notches: a continuous control).
 */
function drawScale(control, marks, labels, selected) {
  const step = labels.length > 1 ? (SCALE - 2 * EDGE) / (labels.length - 1) : 0,
    start = EDGE,
    at = index => start + index * step;
  control.style.setProperty('--notch-left', start - THUMB / 2 + 'px');
  control.style.setProperty('--notch-width', (labels.length - 1) * step + THUMB + 'px');
  const page = marks?.ownerDocument;
  if (!page?.createElement) return;
  const make = (className, style = {}, text = '') => {
    const element = page.createElement('span');
    element.className = className;
    element.textContent = text;
    Object.assign(element.style, style);
    return element;
  };
  const parts = [
    make('notch-rail', { left: at(0) + 'px', width: (labels.length - 1) * step + 'px' }),
    make('notch-rail is-lit', { left: at(0) + 'px', width: selected * step + 'px' }),
  ];
  labels.forEach((label, index) => {
    parts.push(
      make('notch' + (index <= selected ? ' is-lit' : ''), { left: at(index) + 'px' }),
      make('notch-label' + (index === selected ? ' is-chosen' : ''), { left: at(index) + 'px' }, label),
    );
  });
  marks.replaceChildren(...parts);
}

export function setupTokenControls($) {
  const context = $('context-size'),
    output = $('output-tokens');
  let contexts = [...CONTEXT_SIZES],
    outputs = [...OUTPUT_LIMITS, AUTO];
  function value(control, choices) {
    const rank = Number(control.value);
    return rank in choices ? choices[rank] : choices[0];
  }
  function display(control, text, tokens) {
    $(text).textContent = format(tokens);
    control.setAttribute('aria-valuetext', format(tokens));
    const span = Number(control.max) - Number(control.min);
    control.style.setProperty('--range-progress', `${span ? (100 * Number(control.value)) / span : 0}%`);
  }
  // (The smallest context holds the largest output: one never limits the other.)
  function sync() {
    const size = value(context, contexts),
      limit = value(output, outputs);
    display(context, 'context-value', size);
    display(output, 'output-value', limit);
    drawScale(context, $('context-marks'), contexts.map(short), contexts.indexOf(size));
    drawScale(output, $('output-marks'), outputs.map(short), outputs.indexOf(limit));
  }
  /**
   * `contextMax`: what the model of these values takes at most (its facts), the scale of the context ending there;
   * without it, the largest choice. A context kept beyond it stays shown, never changed in silence: the engine says
   * « Hors contexte » when it starts.
   */
  function setValues({ contextSize = CONTEXT_SIZES[0], maxOutputTokens = AUTO, contextMax } = {}) {
    if (
      !Number.isInteger(contextSize) ||
      contextSize < CONTEXT_SIZES[0] ||
      contextSize > CONTEXT_SIZES.at(-1) ||
      (maxOutputTokens !== AUTO &&
        (!Number.isInteger(maxOutputTokens) || maxOutputTokens < 128 || maxOutputTokens > OUTPUT_LIMITS.at(-1)))
    )
      throw new Error('Limites de tokens invalides.');
    contexts = [...new Set([...contextsUpTo(contextMax), contextSize])].sort((a, b) => a - b);
    outputs = [...new Set([...OUTPUT_LIMITS, maxOutputTokens ?? OUTPUT_LIMITS[0]])].sort((a, b) => a - b).concat(AUTO);
    for (const [control, choices, tokens] of [
      [context, contexts, contextSize],
      [output, outputs, maxOutputTokens],
    ]) {
      control.min = '0';
      control.max = String(choices.length - 1);
      control.step = '1';
      control.value = String(choices.indexOf(tokens));
    }
    sync();
  }
  context.oninput = sync;
  output.oninput = sync;
  setValues();
  return {
    setValues,
    values: () => ({ contextSize: value(context, contexts), maxOutputTokens: value(output, outputs) }),
  };
}

/** Les crans de la température, de 0 à 2, et ce que les flèches et la poignée sautent : cinq centièmes. */
const TEMPERATURES = ['0', '0,5', '1', '1,5', '2'],
  PAS = 5;
/**
 * La température d'un LLM local (`Temperature`, axolithe-models/src/reglages.rs), tenue en centièmes. « Automatique » : la poignée est à
 * celle qu'Axolithe prend pour ce modèle ; la bouger en choisit une, « Rétablir » rend l'automatique.
 */
export function setupTemperatureControl($) {
  const saisie = $('llm-temperature'),
    retablir = $('temperature-auto');
  let automatique = 70,
    choisie = false;
  const dite = centiemes => new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 2 }).format(centiemes / 100);
  function montrer() {
    const centiemes = Number(saisie.value),
      mots = choisie ? dite(centiemes) : `Automatique · ${dite(centiemes)}`;
    $('temperature-value').textContent = mots;
    saisie.setAttribute('aria-valuetext', mots);
    retablir.hidden = !choisie;
    drawScale(saisie, $('temperature-marks'), TEMPERATURES, centiemes / 50);
  }
  function mettre(centiemes) {
    // (Une valeur écrite à la main entre deux sauts reste la sienne : la glissière ne l'arrondit pas.)
    saisie.step = String(centiemes % PAS ? 1 : PAS);
    saisie.value = String(centiemes);
    montrer();
  }
  /** `temperature` : « auto » ou la sienne ; `automatic` : celle qu'Axolithe prend pour ce modèle (ses faits). */
  function setValues({ temperature = 'auto', automatic = 0.7 } = {}) {
    automatique = Math.round(automatic * 100);
    choisie = temperature !== 'auto';
    mettre(choisie ? Math.round(temperature * 100) : automatique);
  }
  saisie.oninput = () => {
    choisie = true;
    montrer();
  };
  setValues();
  return {
    setValues,
    values: () => ({ temperature: choisie ? Number(saisie.value) / 100 : 'auto' }),
    /** « Rétablir » : l'automatique de ce modèle. */
    retablir() {
      choisie = false;
      mettre(automatique);
      saisie.focus?.();
    },
  };
}

export function setupComputeControls($) {
  const mode = $('compute-mode'),
    layers = $('gpu-layers'),
    // The choices of the select as a small group (capture 41), the select keeping the value.
    group = $('compute-segments'),
    choices = group?.ownerDocument
      ? [...mode.options].map(option => {
          const choice = group.ownerDocument.createElement('button');
          choice.type = 'button';
          choice.className = 'settings-segment';
          choice.textContent = option.textContent;
          choice.dataset.value = option.value;
          choice.setAttribute('role', 'radio');
          if (option.value === 'custom') choice.title = 'GPU · un nombre de couches choisi';
          choice.onclick = () => {
            mode.value = option.value;
            sync();
            if (option.value === 'custom') layers.focus?.();
          };
          return choice;
        })
      : [];
  if (choices.length) group.replaceChildren(...choices);
  function sync() {
    const custom = mode.value === 'custom';
    $('custom-layers-field').hidden = !custom;
    layers.disabled = !custom;
    layers.required = custom;
    for (const choice of choices) choice.setAttribute('aria-checked', String(choice.dataset.value === mode.value));
  }
  function values() {
    const text = mode.value === 'custom' ? layers.value.trim() : mode.value;
    const gpuLayers = Number(text);
    if (!text || !Number.isInteger(gpuLayers) || gpuLayers < 0 || gpuLayers > 999)
      throw new Error('Le nombre de couches GPU doit être compris entre 0 et 999.');
    return { gpuLayers };
  }
  function setValues({ gpuLayers = 999 } = {}) {
    mode.value = [0, 999].includes(gpuLayers) ? String(gpuLayers) : 'custom';
    layers.value = String(gpuLayers);
    sync();
  }
  mode.onchange = sync;
  setValues();
  return { setValues, values };
}

/**
 * A window closed by a click beside it: pressed and released outside its box. `empty(element, event)`:
 * an element of the window that counts as beside it too (a part of its box with nothing in it), at
 * the point of the event.
 */
export function dismissSettingsOnOutsideClick(dialog, requestClose = () => dialog.close(), { empty = () => false } = {}) {
  let startedOutside = false;
  const beyond = event => {
    const bounds = dialog.getBoundingClientRect();
    return (
      event.target === dialog &&
      (event.clientX < bounds.left ||
        event.clientX > bounds.right ||
        event.clientY < bounds.top ||
        event.clientY > bounds.bottom)
    );
  };
  // What is under the pointer when it is released. A press in an empty part released on what the
  // window shows (a drag, a selection of text ended on the text) sends its click to what holds both,
  // an empty part again: the element at that point says where it really ended.
  const releasedOn = event => globalThis.document?.elementFromPoint?.(event.clientX, event.clientY) ?? event.target;
  dialog.addEventListener('pointerdown', event => {
    startedOutside = beyond(event) || empty(event.target, event);
  });
  dialog.addEventListener('pointercancel', () => {
    startedOutside = false;
  });
  // (0.6.194, audit of 21/11, B13) The second click of a double click (or a third) never closes it: the
  // first one opened it. A sound double-clicked in the Studio or the Archives showed its take, and the
  // second click, beside its narrow window, closed it at once.
  const again = event => event.detail >= 2;
  dialog.addEventListener('click', event => {
    if (startedOutside && !again(event) && (beyond(event) || (empty(event.target, event) && empty(releasedOn(event), event)))) requestClose();
    startedOutside = false;
  });
  dialog.addEventListener('close', () => {
    startedOutside = false;
  });
}
