import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readdir, readFile, writeFile, rm } from 'node:fs/promises';
import { setupSettingsGuard } from '../public/settings-guard.mjs';
import { setupCopy } from '../public/copy.mjs';
import { contextBudget, setupContextMeter } from '../public/context-meter.mjs';
function element() {
  return {
    open: false,
    disabled: false,
    textContent: '',
    hidden: false,
    dataset: {},
    style: {
      setProperty(name, value) {
        this[name] = value;
      },
    },
    attributes: {},
    setAttribute(name, value) {
      this.attributes[name] = String(value);
    },
    removeAttribute(name) {
      delete this.attributes[name];
    },
    listeners: {},
    addEventListener(name, fn) {
      (this.listeners[name] ??= []).push(fn);
    },
    emit(name, event = {}) {
      for (const fn of this.listeners[name] || []) fn(event);
    },
    showModal() {
      this.open = true;
    },
    close() {
      this.open = false;
      this.emit('close');
    },
  };
}
// (0.6.800) The settings save themselves (tests/settings-autosave.mjs): they close at once, whatever was changed, and
// what waited for them to close goes on. No « Continuer », « Abandonner » nor « Enregistrer » to answer.
function settings() {
  const dialog = element(),
    order = [];
  const guard = setupSettingsGuard({
    dialog,
    close: () => {
      order.push('in hand kept');
      dialog.close();
    },
  });
  dialog.addEventListener('close', () => order.push('closed'));
  dialog.showModal();
  return { guard, dialog, order };
}
test('settings close silently, changed or not: nothing is asked', () => {
  const ui = settings();
  ui.guard.requestClose();
  assert.equal(ui.dialog.open, false);
  assert.deepEqual(ui.order, ['in hand kept', 'closed']);
});
test('settings Escape closes them at once, and what waited for the close goes on after it', () => {
  const ui = settings();
  let prevented = false;
  ui.dialog.emit('cancel', {
    preventDefault() {
      prevented = true;
    },
  });
  assert.equal(prevented, true);
  assert.equal(ui.dialog.open, false);
  const later = settings();
  later.guard.requestClose(() => later.order.push('after'));
  assert.deepEqual(later.order, ['in hand kept', 'closed', 'after']);
  // Already closed: what waits is not held back.
  later.guard.requestClose(() => later.order.push('again'));
  assert.deepEqual(later.order.slice(3), ['again']);
});
/** The sign of a « Copier » button. */
function drawing() {
  const sign = element();
  sign.getAttribute = name => sign.attributes[name] ?? null;
  sign.setAttribute('href', '#k-copie');
  return sign;
}
test('copying a quote uses its text and copying code excludes labels and fence markers', async () => {
  for (const code of [false, true]) {
    const root = element(),
      sign = drawing(),
      button = element(),
      writes = [],
      announcements = [];
    root.contains = target => target === button;
    button.querySelector = () => sign;
    button.hasAttribute = () => code;
    button.closest = () => ({
      querySelector: () =>
        code
          ? { textContent: '<div>é & **literal**</div>' }
          : { nodeType: 3, textContent: 'Un prompt en texte simple.' },
    });
    setupCopy(root, { writeText: async text => writes.push(text), announce: text => announcements.push(text) });
    await root.listeners.click[0]({ target: { closest: () => button } });
    assert.deepEqual(writes, [code ? '<div>é & **literal**</div>' : 'Un prompt en texte simple.']);
    // Its sign a check, « Copié » in its bubble.
    assert.deepEqual([sign.getAttribute('href'), button.dataset.tip], ['#k-coche', 'Copié']);
    assert.match(announcements[0], /copié/);
  }
});
test('clipboard failure never reports success and restores the button', async () => {
  const root = element(),
    button = element(),
    sign = drawing(),
    announcements = [];
  root.contains = () => true;
  button.querySelector = () => sign;
  button.hasAttribute = () => true;
  button.closest = () => ({ querySelector: () => ({ textContent: 'code' }) });
  setupCopy(root, {
    writeText: async () => {
      throw Error('Denied');
    },
    announce: text => announcements.push(text),
  });
  await root.listeners.click[0]({ target: { closest: () => button } });
  assert.equal(button.disabled, false);
  assert.deepEqual([sign.getAttribute('href'), button.dataset.tip], ['#k-copie', undefined]);
  assert.match(announcements[0], /indisponible/);
});
test('context gauge fills only with used tokens, regardless of response reservation', () => {
  assert.equal(contextBudget({ used: 0, capacity: 65536, reserved: 32768 }).occupied, 0);
  assert.equal(contextBudget({ used: 8192, capacity: 65536, reserved: 32768 }).occupied, 12.5);
  assert.equal(contextBudget({ used: 5000, capacity: 10000, reserved: 4096 }).warning, '');
  assert.equal(contextBudget({ used: 9000, capacity: 10000, reserved: 0 }).warning, 'near');
  assert.equal(contextBudget({ used: 10000, capacity: 10000, reserved: 0 }).warning, 'full');
  const unknown = contextBudget({ used: null, capacity: 8192, reserved: 4096 });
  assert.equal(unknown.used, null);
  assert.equal(unknown.occupied, 0);
  assert.equal(unknown.warning, '');
});

test('(0.6.454) the bubble of the ring: the share in whole percents, the tokens in mono, the warning in amber; how it is counted for screen readers alone', () => {
  // agent-studio-maquette.md (25/11): « Contexte utilisé : 18 % », then « ≈ 1 475 / 8 192 tokens », then at 90 % and
  // more « Contexte presque rempli. », at 100 % « Contexte saturé. ».
  const box = element();
  let result = {};
  const meter = setupContextMeter({
    $: () => box,
    api: async () => Response.json(result),
    getRequest: () => null,
    getConfig: () => ({ contextSize: 8192 }),
    isReady: () => false,
    isBusy: () => false,
  });
  const said = (prompt_tokens, completion_tokens = 0) => {
    meter.observe({ usage: { prompt_tokens, completion_tokens } });
    return [box.title.split('\n'), box.dataset.tipLines, box.dataset.warning, box.style['--context-used']];
  };
  const tokens = value => new Intl.NumberFormat('fr-FR').format(value) + ' / 8 192 tokens';
  assert.deepEqual(said(1475), [['Contexte utilisé : 18 %', tokens(1475)], 'plain mono', '', String((100 * 1475) / 8192)]);
  // Never « 90 % » before the amber, nor « 100 % » before it is full: whole percents counted down.
  assert.deepEqual(said(7372).slice(0, 3), [['Contexte utilisé : 89 %', tokens(7372)], 'plain mono', '']);
  assert.deepEqual(said(7373).slice(0, 3), [['Contexte utilisé : 90 %', tokens(7373), 'Contexte presque rempli.'], 'plain mono warn', 'near']);
  assert.deepEqual(said(8191).slice(0, 3), [['Contexte utilisé : 99 %', tokens(8191), 'Contexte presque rempli.'], 'plain mono warn', 'near']);
  assert.deepEqual(said(8000, 900), [['Contexte utilisé : 100 %', tokens(8900), 'Contexte saturé.'], 'plain mono warn', 'full', '100']);
  // How it is counted: no more in the bubble, still for screen readers.
  assert.match(box.attributes['aria-valuetext'], /^Contexte utilisé : 8.900 \/ 8.192 tokens \(100 %\)\. Messages envoyés et réponses, avec les consignes et outils inclus dans cette conversation\. Contexte saturé\.$/);
  assert.doesNotMatch(box.title, /Messages envoyés/);
});

test('(0.6.454) the bubble of the ring says « ≈ » or « ≥ » before an estimate; without a count, one line', async () => {
  const box = element();
  let answer = {};
  const meter = setupContextMeter({
    $: () => box,
    api: async () => Response.json(answer),
    getRequest: () => ({ messages: [{ role: 'user', content: 'Sent' }] }),
    getConfig: () => ({ contextSize: 8192 }),
    isReady: () => true,
    isBusy: () => false,
    delay: 0,
  });
  const count = async value => {
    answer = value;
    meter.schedule();
    await new Promise(resolve => setTimeout(resolve, 10));
    return [box.title, box.dataset.tipLines];
  };
  assert.deepEqual(await count({ used: 1475, precision: 'estimated' }), ['Contexte utilisé : 18 %\n≈ 1 475 / 8 192 tokens', 'plain mono']);
  assert.deepEqual(await count({ used: 1475, precision: 'text-only' }), ['Contexte utilisé : 18 %\n≥ 1 475 / 8 192 tokens', 'plain mono']);
  assert.match(box.attributes['aria-valuetext'], /le coût des images est inconnu/);
  assert.deepEqual(await count({}), ['Contexte utilisé : comptage indisponible.', 'plain']);
  assert.match(box.attributes['aria-valuetext'], /^Contexte utilisé : comptage indisponible\. Le comptage nécessite un moteur prêt et compatible\.$/);
  meter.pause();
});

test('the context gauge is its ring alone: no figure beside it (16/11); the share stays in its bubble', async () => {
  const box = { style: { setProperty: (name, value) => (box.style[name] = value) }, dataset: {}, setAttribute() {}, removeAttribute() {} };
  let asked = [];
  setupContextMeter({
    $: id => (asked.push(id), id === 'context-meter' ? box : null),
    api: async () => ({ json: async () => ({}) }),
    getRequest: () => null,
    getConfig: () => ({ contextSize: 10000 }),
    isReady: () => false,
    isBusy: () => false,
  }).observe({ usage: { prompt_tokens: 2000, completion_tokens: 500 } });
  assert.deepEqual(asked, ['context-meter']);
  // (0.6.454) The share from 0 to 100, without a unit: the arcs of the ring are drawn on a length of 100.
  assert.equal(box.style['--context-used'], '25');
  assert.equal(box.title, 'Contexte utilisé : 25 %\n2 500 / 10 000 tokens');
});

test('no text of the interface is too small to be read: 11 px at least, 10,5 px for spaced capitals only', async () => {
  // Every sheet of the page. 12 px is the size of a figure (style/valeurs.css, --t-mono), 11 its size in a small tile.
  // One exception, decided on 16/11: the small capitals of the labels, 10,5 px as in the maquette, always with their
  // spacing.
  const page = new URL('../public/', import.meta.url),
    names = (await readdir(page, { recursive: true })).map(name => name.replaceAll('\\', '/')).filter(name => name.endsWith('.css') && !name.startsWith('vendor/')),
    small = [];
  let sizes = 0,
    labels = 0;
  for (const name of names) {
    const sheet = (await readFile(new URL(name, page), 'utf8')).replace(/\/\*[\s\S]*?\*\//g, '');
    for (const [, selector, body] of sheet.matchAll(/([^{};]+)\{([^{}]*)\}/g))
      // By `font-size` or by the `font` shorthand, whose size comes after its style and its weight.
      for (const [, size] of body.matchAll(/(?:^|[;\s])font(?:-size)?:\s*(?:(?:italic|normal|bold|\d{3}|var\(--[\w-]+\))\s+)*(?:clamp\()?([\d.]+)px/g)) {
        sizes++;
        const label = Number(size) === 10.5 && /letter-spacing:/.test(body) && /text-transform: uppercase/.test(body);
        if (label) labels++;
        else if (Number(size) < 11) small.push(`${name} : ${selector.trim()} ${size}`);
      }
  }
  assert.deepEqual(small, []);
  assert.ok(sizes > 100 && labels > 5, `${sizes} tailles lues, ${labels} petites capitales`);
  assert.match(await readFile(new URL('style/valeurs.css', page), 'utf8'), /--t-mono: 12px;/);
});

test('the context meter ignores stale counts; its details are in its tooltip', async () => {
  const nodes = new Map(),
    $ = id => {
      if (!nodes.has(id)) nodes.set(id, element());
      return nodes.get(id);
    };
  const calls = [];
  let ready = true;
  const meter = setupContextMeter({
    $,
    api: (_route, body, options) => new Promise(resolve => calls.push({ body, options, resolve })),
    getRequest: () => ({ messages: [{ role: 'user', content: 'Sent' }] }),
    getConfig: () => ({ contextSize: 8192, maxOutputTokens: 4096 }),
    isReady: () => ready,
    isBusy: () => false,
    delay: 0,
  });
  const tick = () => new Promise(resolve => setTimeout(resolve, 8));
  meter.schedule();
  await tick();
  meter.schedule();
  await tick();
  assert.equal(calls[0].options.signal.aborted, true);
  calls[1].resolve(Response.json({ used: 6000, precision: 'text-only' }));
  await tick();
  assert.match($('context-meter').title, /≥.*6/);
  assert.equal($('context-meter').dataset.warning, '');
  assert.equal($('context-meter').attributes['aria-valuenow'], '6000');
  calls[0].resolve(Response.json({ used: 1, precision: 'exact' }));
  await tick();
  assert.match($('context-meter').title, /6/);
  ready = false;
  meter.schedule();
  await tick();
  assert.equal(calls.length, 2);
  assert.equal($('context-meter').attributes['aria-valuenow'], '6000');
  meter.pause();
});

test('a new conversation resets the gauge to zero and never counts an unsent draft', async () => {
  const nodes = new Map(),
    $ = id => {
      if (!nodes.has(id)) nodes.set(id, element());
      return nodes.get(id);
    };
  let request = null,
    id = null,
    calls = 0;
  const meter = setupContextMeter({
    $,
    api: async () => {
      calls++;
      return Response.json({ used: 1024, precision: 'exact' });
    },
    getRequest: () => request,
    getConversation: () => id,
    getConfig: () => ({ contextSize: 8192, maxOutputTokens: 4096 }),
    isReady: () => true,
    isBusy: () => false,
    delay: 0,
  });
  meter.schedule();
  await new Promise(resolve => setTimeout(resolve, 8));
  assert.equal(calls, 0);
  assert.equal($('context-meter').style['--context-used'], '0');
  id = 'first';
  request = { messages: [{ role: 'user', content: 'Sent' }] };
  meter.schedule();
  await new Promise(resolve => setTimeout(resolve, 8));
  assert.equal(calls, 1);
  assert.equal($('context-meter').style['--context-used'], '12.5');
  meter.observe({ usage: { prompt_tokens: 1024, completion_tokens: 1024 } });
  assert.equal($('context-meter').style['--context-used'], '25');
  id = null;
  request = null;
  meter.schedule();
  assert.equal($('context-meter').style['--context-used'], '0');
  assert.equal($('context-meter').attributes['aria-valuenow'], '0');
  assert.equal(calls, 1);
  meter.pause();
});

test('the whole box of the chat is where one writes: a click outside its buttons goes to the text (16/11)', async () => {
  const { readFile } = await import('node:fs/promises');
  const { runInNewContext } = await import('node:vm');
  const app = (await readFile(new URL('../public/app.js', import.meta.url), 'utf8')).replace(/\r\n/g, '\n'),
    from = app.indexOf("$('chat-form').addEventListener('click'"),
    source = app.slice(from, app.indexOf('});', from) + 3);
  let click,
    focused = 0;
  const nodes = {
    'chat-form': { addEventListener: (type, listener) => type === 'click' && (click = listener) },
    prompt: { focus: () => focused++ },
  };
  runInNewContext(source, { $: id => nodes[id] });
  // What is under the pointer: itself or one of its parents is a button, a field, an attachment… or not.
  const on = inside => ({ target: { closest: selector => (inside && selector.split(', ').includes(inside) ? {} : null) } });
  click(on(null));
  assert.equal(focused, 1, 'the edge of the box, the row of its tools');
  for (const control of ['button', 'textarea', 'input', 'label', '.attachments > *']) click(on(control));
  assert.equal(focused, 1, 'a button keeps its own job');
});


/** L'ajout de fichiers de la saisie, tel qu'app.js le porte, avec une préparation que l'essai retient. */
async function ajoutDeFichiers() {
  const { readFile } = await import('node:fs/promises');
  const { runInNewContext } = await import('node:vm');
  const app = (await readFile(new URL('../public/app.js', import.meta.url), 'utf8')).replace(/\r\n/g, '\n'),
    source = app.slice(app.indexOf('function addFiles'), app.indexOf('function scrollToBottom'));
  const attente = [],
    state = { images: [], videos: [], projectId: 'p' },
    avis = [''];
  let numero = 0;
  const addFiles = runInNewContext(source + 'addFiles;', {
    state,
    busyHere: () => Boolean(state.repond),
    isVideo: () => false,
    seesImages: () => true,
    notice: mot => avis.push(mot),
    updateControls: () => {},
    renderAttachments: () => {},
    writeReference: () => {},
    assetsUI: { importFiles: async ([file]) => {
      if (file.name === 'notes.txt') return avis.push('notes.txt : format refusé'), [];
      return [{ id: file.name, label: '#ref' + ++numero, name: file.name }];
    } },
    prepareImages: items => new Promise(fini => attente.push(() => fini(items.map(item => ({ name: item.name, url: item.name }))))),
  });
  const preparer = async () => {
    await new Promise(fini => setImmediate(fini));
    attente.shift()();
    await new Promise(fini => setImmediate(fini));
  };
  return { state, addFiles, preparer, dit: () => avis.at(-1), jointes: () => Array.from(state.images, image => image.name + ' ' + image.ref) };
}

test('une image retirée pendant que la suivante se prépare ne revient pas, et la suivante reste', async () => {
  const { state, addFiles, preparer, jointes } = await ajoutDeFichiers();
  const premiere = addFiles([{ name: 'rouge' }]);
  await preparer();
  await premiere;
  const seconde = addFiles([{ name: 'verte' }]);
  await new Promise(fini => setImmediate(fini));
  state.images.splice(0, 1);
  await preparer();
  await seconde;
  assert.deepEqual(jointes(), ['verte #ref2']);
});

test('une image collée pendant qu’une autre se prépare est jointe après elle', async () => {
  const { addFiles, preparer, jointes } = await ajoutDeFichiers();
  const deux = [addFiles([{ name: 'une' }]), addFiles([{ name: 'deux' }])];
  await preparer();
  await preparer();
  await Promise.all(deux);
  assert.deepEqual(jointes(), ['une #ref1', 'deux #ref2']);
});

test('déposé ou collé pendant une réponse ou un chargement, un fichier dit pourquoi il n’est pas joint', async () => {
  for (const [retenue, attendu] of [['repond', 'Joindre attend la fin de la réponse.'], ['loadingHistory', 'Moodix finit autre chose : joignez ce fichier dans un instant.']]) {
    const { state, addFiles, jointes, dit } = await ajoutDeFichiers();
    state[retenue] = true;
    await addFiles([{ name: 'une' }]);
    assert.deepEqual([jointes(), dit()], [[], attendu]);
  }
});

test('ce qu’un fichier refusé dit reste à l’écran, et les autres sont joints', async () => {
  const { addFiles, preparer, jointes, dit } = await ajoutDeFichiers();
  const ajout = addFiles([{ name: 'notes.txt' }, { name: 'une' }]);
  await preparer();
  await ajout;
  assert.deepEqual(jointes(), ['une #ref1']);
  assert.equal(dit(), 'notes.txt : format refusé');
});

test('un texte tiré dans une saisie s’y pose ; un fichier ou un lien lâché ailleurs ne remplace pas la page', async () => {
  const { readFile } = await import('node:fs/promises');
  const { runInNewContext } = await import('node:vm');
  const app = (await readFile(new URL('../public/app.js', import.meta.url), 'utf8')).replace(/\r\n/g, '\n'),
    source = app.slice(app.indexOf('const texteDansUneSaisie'), app.indexOf("$('chat-area').onscroll"));
  const form = { classList: { add() {}, remove() {} } },
    page = {},
    ajoutes = [];
  runInNewContext(source, {
    $: () => form,
    document: { addEventListener: (sorte, ecoute) => (page[sorte] = ecoute) },
    addFiles: files => ajoutes.push(files),
  });
  const lache = (dansLaSaisie, types) => {
    let retenu = false;
    const event = {
      preventDefault: () => (retenu = true),
      target: { closest: () => (dansLaSaisie ? {} : null) },
      dataTransfer: { types, files: [] },
    };
    if (dansLaSaisie) form.ondrop(event);
    page.drop(event);
    return retenu;
  };
  assert.equal(lache(true, ['text/plain']), false, 'le texte se pose dans la saisie');
  assert.equal(lache(true, ['Files']), true, 'un fichier se joint, la page reste');
  assert.equal(lache(false, ['text/uri-list']), true, 'un lien lâché à côté ne remplace pas la page');
});
