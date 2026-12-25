import test from 'node:test';
import assert from 'node:assert/strict';
import { adviceLine, progressText, setupLlmAdd } from '../public/llm-add.mjs';
import { dictationLine } from '../public/dictation-settings.mjs';

/** (0.6.658-0.6.660) Ajouter un LLM and the line of the dictation, in a page of their own (no browser). */

function fakePage() {
  const nodes = new Map();
  const make = (tag, className = '', text = '') => {
    const element = {
      tag,
      className,
      textContent: text,
      hidden: false,
      disabled: false,
      title: '',
      style: {},
      children: [],
      append(...items) {
        for (const item of items) {
          if (typeof item === 'string') this.textContent += item;
          else this.children.push(item);
        }
      },
      replaceChildren(...items) {
        this.children = [];
        this.append(...items);
      },
      get lastChild() {
        return this.children.at(-1);
      },
    };
    return element;
  };
  const $ = id => {
    if (!nodes.has(id)) nodes.set(id, { ...make('div'), id, open: true });
    return nodes.get(id);
  };
  const node = (tag, className, text) => make(tag, className, text ?? '');
  const icon = name => make('svg', 'icon-' + name);
  const texts = element => [element.textContent, ...element.children.flatMap(texts)].filter(Boolean);
  const buttons = element => [
    ...(element.tag === 'button' ? [element] : []),
    ...element.children.flatMap(buttons),
  ];
  return { $, node, icon, texts, buttons };
}

const GIB = 1024 ** 3;
const advice = (extra = {}) => ({
  name: 'Essai',
  params: '9 B',
  quant: 'Q6_K',
  bytes: 7.4 * GIB,
  card: 12 * GIB,
  present: false,
  needsLlama: false,
  minBuild: null,
  build: null,
  license: { name: 'MIT' },
  folder: 'D:\\Modèles\\LLMs\\Essai',
  ...extra,
});

test('what the block says of the LLM advised: for which card, its size, its quantification, its bytes', () => {
  assert.deepEqual(adviceLine(advice()), {
    lead: 'La version pour votre carte (12 Go) : ',
    mono: '9 B · Q6_K · 7,4 Go · Licence MIT',
  });
  assert.equal(adviceLine(advice({ card: null })).lead, 'La version pour votre processeur : ');
  // A card too small for it: never « votre carte » above « Sans carte graphique adaptée ».
  assert.equal(adviceLine(advice({ card: 6 * GIB, lenteur: 'Sans carte graphique adaptée, …' })).lead, 'La version pour votre processeur : ');
  assert.equal(progressText(3.1 * GIB, 7.4 * GIB), '3,1 / 7,4 Go');
});

test('nothing advised: the block is not shown', async () => {
  const page = fakePage();
  const ui = setupLlmAdd({ ...page, api: async () => Response.json({ advice: null, job: { state: 'idle' } }) });
  await ui.load();
  assert.equal(page.$('llm-advice').hidden, true);
});

test('advised: its licence said before « Télécharger », its folder in its bubble; a download goes to the server', async () => {
  const page = fakePage(),
    asked = [];
  const ui = setupLlmAdd({
    ...page,
    api: async (path, body) => {
      asked.push(path);
      if (path === 'llm/advice/download') return Response.json({ state: 'error', error: 'Pas de réseau' });
      return Response.json({ advice: advice(), job: { state: 'idle' } });
    },
  });
  await ui.load();
  assert.equal(page.$('llm-advice').hidden, false);
  const go = page.buttons(page.$('llm-advice-card')).find(button => /Télécharger/.test(button.textContent));
  assert.ok(go);
  assert.ok(page.texts(page.$('llm-advice-card')).some(text => /Licence MIT/.test(text)));
  assert.match(go.title, /LLMs/);
  assert.ok(page.texts(page.$('llm-advice-card')).includes('CONSEILLÉ'));
  go.onclick();
  await new Promise(resolve => setTimeout(resolve, 5));
  assert.deepEqual(asked, ['llm/advice', 'llm/advice/download']);
  assert.ok(page.texts(page.$('llm-advice-card')).includes('Pas de réseau'));
});

test('a llama.cpp too old: « Mettre à jour llama.cpp » in the place of « Télécharger », and why', async () => {
  const page = fakePage(),
    asked = [];
  const ui = setupLlmAdd({
    ...page,
    api: async path => {
      asked.push(path);
      if (path === 'llama/install') return Response.json({ state: 'error', error: 'Hors ligne' });
      if (path === 'llama') return Response.json({ state: 'error', error: 'Hors ligne' });
      const old = advice({ needsLlama: true, minBuild: 13010, build: 12977 });
      return Response.json({ advice: old, job: { state: 'idle' } });
    },
  });
  await ui.load();
  const card = page.$('llm-advice-card'),
    all = page.buttons(card);
  assert.deepEqual(
    all.map(button => button.textContent),
    ['Mettre à jour llama.cpp'],
  );
  const said = page.texts(card).join(' ');
  assert.match(said, /Essai demande llama\.cpp/);
  assert.match(said, /b13010/);
  assert.match(said, /b12977/);
  all[0].onclick();
  await new Promise(resolve => setTimeout(resolve, 5));
  assert.ok(asked.includes('llama/install'));
});

test('« Un compte » asks the page for the page of the accounts: no button for each (0.6.791)', () => {
  const page = fakePage(),
    asked = [];
  setupLlmAdd({
    ...page,
    api: async () => Response.json({ advice: null }),
    onAddAccount: () => asked.push('accounts'),
  });
  page.$('llm-add-account').onclick();
  assert.deepEqual(asked, ['accounts']);
  // No button of its own for an account: they are in the page it opens (a sub-page of Moodix AI since 0.6.791, the
  // fiches of remote-llm-ui.mjs; a page of Paramètres › Cloud before).
  for (const id of ['llm-add-chatgpt', 'llm-add-claude', 'llm-add-openrouter', 'llm-add-mistral'])
    assert.equal(page.$(id).onclick, undefined);
});

test('the line of the dictation: its settings in a few words, before its model what is left to download', () => {
  const installed = { installed: true, model: { name: 'Qwen3-ASR 1.7B' }, job: { state: 'idle' } };
  assert.deepEqual(dictationLine(installed, { language: 'fr' }, 'Micro par défaut de Windows'), {
    name: 'Qwen3-ASR 1.7B',
    said: 'Français · Micro par défaut de Windows',
  });
  assert.equal(dictationLine(installed, { language: 'auto' }, '').said, 'Automatique');
  const missing = {
    installed: false,
    model: { name: 'Qwen3-ASR 1.7B', bytes: 2.2 * GIB, license: { name: 'Apache-2.0' } },
  };
  assert.match(dictationLine(missing, null, '').said, /^d’Alibaba · 2,2 Go à télécharger · Apache 2\.0$/);
});

test('without a card: the slowness is said before « Télécharger »; with one, nothing', async () => {
  const phrase = 'Sans carte graphique adaptée, la première réponse peut prendre plusieurs minutes.';
  for (const lenteur of [phrase, null]) {
    const page = fakePage();
    const ui = setupLlmAdd({ ...page, api: async () => Response.json({ advice: advice({ lenteur }), job: { state: 'idle' } }) });
    await ui.load();
    assert.equal(page.texts(page.$('llm-advice-card')).includes(phrase), Boolean(lenteur));
  }
});
