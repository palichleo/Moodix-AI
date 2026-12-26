/**
 * Le menu du modèle (public/model-choice.mjs ; maquette « Axolithe 2 », MdMenus et MdModelMenu, corrigée par Léo le
 * 20/12) : une seule fenêtre, RÉCENTS, LOCAL, GRATUIT, CLOUD, un service ouvert dans la même fenêtre, les niveaux en
 * pied, le fondu seulement quand il reste des modèles plus bas.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { effortName, effortState, quantOf, setupModelChoice, shortName, unusableOf } from '../public/model-choice.mjs';

const settled = async (times = 8) => {
  for (let i = 0; i < times; i++) await new Promise(resolve => setImmediate(resolve));
};

/** Un nœud de page, autant que le menu s'en sert : un arbre, des sélecteurs simples, le focus. */
class FakeNode {
  constructor(page, tag = 'div', className = '', text = '') {
    Object.assign(this, { page, tag, className, textContent: text, children: [], parent: null, hidden: false });
    Object.assign(this, { dataset: {}, style: {}, attributes: {}, listeners: {}, value: '' });
    Object.assign(this, { scrollTop: 0, scrollHeight: 0, clientHeight: 0 });
  }
  get ownerDocument() {
    return this.page;
  }
  get parentNode() {
    return this.parent;
  }
  get classList() {
    const self = this;
    return {
      toggle(name, on) {
        const names = new Set(self.className.split(/\s+/).filter(Boolean));
        if (on ?? !names.has(name)) names.add(name);
        else names.delete(name);
        self.className = [...names].join(' ');
      },
      contains: name => self.className.split(/\s+/).includes(name),
    };
  }
  setAttribute(name, value) {
    this.attributes[name] = String(value);
  }
  getAttribute(name) {
    return this.attributes[name] ?? null;
  }
  hasAttribute(name) {
    return name in this.attributes;
  }
  removeAttribute(name) {
    delete this.attributes[name];
  }
  append(...nodes) {
    for (const item of nodes) {
      item.parent = this;
      this.children.push(item);
    }
  }
  replaceChildren(...nodes) {
    for (const child of this.children) child.parent = null;
    this.children = [];
    this.append(...nodes);
    if (this.page.activeElement && !this.page.body.contains(this.page.activeElement)) this.page.activeElement = this.page.body;
  }
  contains(other) {
    for (let at = other; at; at = at.parent) if (at === this) return true;
    return false;
  }
  *walk() {
    for (const child of this.children) {
      yield child;
      yield* child.walk();
    }
  }
  /** `tag`, `.classe`, `[attr="valeur"]`, `:not([attr])`, enchaînés. */
  matches(selector) {
    const parts = selector.match(/:not\(\[[^\]]+\]\)|\[[^\]]+\]|\.[\w-]+|^[\w-]+/g) ?? [];
    return parts.every(part => {
      if (part.startsWith(':not([')) return !this.hasAttribute(part.slice(6, -2));
      if (part.startsWith('[')) {
        const [, name, value] = /^\[([\w-]+)(?:="(.*)")?\]$/.exec(part);
        const key = name.startsWith('data-') ? name.slice(5).replace(/-(\w)/g, (_, l) => l.toUpperCase()) : null;
        const have = key ? this.dataset[key] : this.attributes[name];
        return value === undefined ? have !== undefined : have === value;
      }
      if (part.startsWith('.')) return this.className.split(/\s+/).includes(part.slice(1));
      return this.tag === part;
    });
  }
  querySelectorAll(selector) {
    return [...this.walk()].filter(item => item.matches(selector));
  }
  querySelector(selector) {
    return this.querySelectorAll(selector)[0] ?? null;
  }
  addEventListener(type, listener, capture = false) {
    (this.listeners[type] ??= []).push({ listener, capture: Boolean(capture) });
  }
  removeEventListener(type, listener, capture = false) {
    this.listeners[type] = (this.listeners[type] ?? []).filter(item => item.listener !== listener || item.capture !== Boolean(capture));
  }
  focus() {
    this.page.activeElement = this;
  }
  click() {
    this.onclick?.();
  }
  setSelectionRange() {}
}
/** Un clic (le pointeur pressé) sur `target` : la page d'abord (capture). */
function pointer(page, target) {
  for (const { listener, capture } of page.listeners.pointerdown ?? []) if (capture) listener({ target });
}
/** Une touche pressée là où est le focus : la page d'abord (capture). */
function press(page, key) {
  const event = { key, target: page.activeElement ?? page.body, stopped: false, preventDefault() {}, stopPropagation() { this.stopped = true; } };
  for (const { listener, capture } of page.listeners.keydown ?? []) if (capture && !event.stopped) listener(event);
}

const LOCALS = [
  { id: 'p1', name: 'DeepSeek-V4-Pro-Qwen3.5-9B', modelPath: 'F:\\LLMs\\DeepSeek\\deepseek-9b-Q6_K.gguf' },
  { id: 'p2', name: 'MiMo 9B', modelPath: 'F:\\LLMs\\MiMo\\mimo-9b-Q8_0.gguf' },
  { id: 'p3', name: 'NemoChonk Nano 95B', modelPath: 'F:\\LLMs\\Nemo\\nemo-IQ3_XXS.gguf' },
];
const CONNECTIONS = [
  { id: 'c-claude', preset: 'claude', name: 'Claude', baseUrl: 'https://api.anthropic.com/v1', model: 'claude-sonnet-5-5', hasKey: true },
  { id: 'c-router', preset: 'openrouter', name: 'OpenRouter', baseUrl: 'https://openrouter.ai/api/v1', model: 'x', hasKey: true },
];
const CLAUDE_MODELS = [
  { id: 'claude-sonnet-5-5', name: 'Claude Sonnet 5.5', efforts: ['low', 'medium', 'high', 'max'] },
  { id: 'claude-opus-5-5', name: 'Claude Opus 5.5', efforts: ['low', 'medium', 'high', 'max'] },
  { id: 'claude-haiku-5-5', name: 'Claude Haiku 5.5', efforts: [] },
];
const ROUTER_MODELS = [
  { id: 'deepseek/deepseek-v3.2:free', name: 'DeepSeek V3.2' },
  { id: 'qwen/qwen3-coder:free', name: 'Qwen3 Coder' },
  { id: 'openai/gpt-6', name: 'GPT-6' },
];

/** Le menu dans une page à lui ; `api` répond comme le serveur. */
function monter({ status = { state: 'ready', remote: null, busy: false }, locals: gardes = LOCALS, trouves = [], faits, localPath = gardes[0].modelPath, recents = [], connections = CONNECTIONS, thinking = 'medium', unusable = '', hold = null, refuse = 0, enPanne = '' } = {}) {
  const locals = [...gardes];
  const page = new FakeNode(null, '#document');
  page.page = page;
  page.activeElement = null;
  page.body = new FakeNode(page, 'body');
  page.body.parent = page;
  const ids = {};
  ids['model-choice'] = new FakeNode(page, 'button', 'model-choice');
  for (const id of ['model-choice-text', 'effort-choice-text']) {
    ids[id] = new FakeNode(page, 'span');
    ids['model-choice'].append(ids[id]);
  }
  ids['model-choice-menu'] = new FakeNode(page, 'div', 'model-menu');
  ids['model-choice-menu'].hidden = true;
  page.body.append(ids['model-choice'], ids['model-choice-menu']);
  let current = status,
    path = localPath,
    reflecting = thinking,
    kept = recents;
  const asked = [];
  const api = async (route, body) => {
    asked.push([route, body]);
    if (route === 'remote') return Response.json({ connections, active: current.remote?.id ?? null });
    if (route === 'models') return Response.json({ models: locals, detected: trouves, facts: faits });
    if (route === 'models/add') {
      locals.push(trouves.find(item => item.modelPath === body.modelPath));
      return Response.json({ models: locals });
    }
    if (route === 'remote/models') {
      // Un service lent (`hold` : ce qu'il attend), ou qui refuse ses `refuse` premières lectures.
      await hold?.();
      if (refuse > 0) {
        refuse--;
        throw Error('Le service ne répond pas.');
      }
      return Response.json({ models: body.id === 'c-router' ? ROUTER_MODELS : CLAUDE_MODELS });
    }
    if (route.startsWith('remote/options')) {
      const model = current.remote.model;
      return Response.json({ options: { model, effort: current.remote.effort, efforts: CLAUDE_MODELS.find(item => item.id === model)?.efforts ?? [], models: current.remote.id === 'c-router' ? ROUTER_MODELS : CLAUDE_MODELS, ...(unusable ? { error: unusable, unusable } : {}) } });
    }
    if (route === 'remote/select') {
      const connection = connections.find(item => item.id === body.id);
      current = { ...current, remote: connection ? { id: connection.id, name: connection.name, model: connection.model, effort: '' } : null };
      return Response.json({ status: current });
    }
    if (route === 'remote/choice') {
      // Son service ne répond pas : rien ne change sur le serveur.
      if (enPanne) throw Error(enPanne);
      const connection = connections.find(item => item.id === body.id);
      if (connection) current = { ...current, remote: { id: connection.id, name: connection.name, model: connection.model, effort: '' } };
      current = { ...current, remote: { ...current.remote, ...(body.model ? { model: body.model } : {}), ...(body.effort ? { effort: body.effort } : {}) } };
      const model = current.remote.model;
      return Response.json({
        status: current,
        options: { model, effort: current.remote.effort, efforts: CLAUDE_MODELS.find(item => item.id === model)?.efforts ?? [], models: CLAUDE_MODELS },
      });
    }
    if (route === 'models/select') {
      if (enPanne) throw Error(enPanne);
      path = locals.find(item => item.id === body.id).modelPath;
      current = { ...current, state: 'stopped', ...(body.chat ? { remote: null } : {}) };
      return Response.json({ config: { modelPath: path }, modelName: locals.find(item => item.id === body.id).name, status: current });
    }
    throw Error('inattendu : ' + route);
  };
  const local = [],
    said = [];
  const control = setupModelChoice({
    $: id => ids[id],
    api,
    node: (tag, className = '', text = '') => new FakeNode(page, tag, className, text),
    icon: name => new FakeNode(page, 'svg', 'i-' + name),
    getStatus: () => current,
    getThinking: () => reflecting,
    setThinking: on => (reflecting = on),
    getLocalName: () => locals.find(item => item.modelPath === path)?.name ?? '',
    getLocals: () => [],
    getLocalPath: () => path,
    getRecents: () => kept,
    setRecents: async next => (kept = next),
    onLocal: selected => local.push(selected),
    onStatus: next => (current = next),
    notice: text => said.push(text),
  });
  const root = ids['model-choice-menu'];
  const texts = () =>
    root
      .querySelector('.model-menu-list')
      .children.map(item => (item.tag === 'button' ? item.children.filter(c => c.tag === 'span' && c.textContent).map(c => c.textContent).join(' · ') : item.textContent))
      .map(text => text.trim());
  const levels = () => root.querySelectorAll('.model-menu-level').map(item => item.textContent + (item.getAttribute('aria-checked') === 'true' ? '*' : ''));
  const key = value => root.querySelector(`[data-key="${value}"]`);
  return { page, control, root, asked, said, texts, levels, key, ids, local, status: () => current, recents: () => kept, thinking: () => reflecting, path: () => path };
}

test('la quantification d’un LLM se lit dans le nom de son fichier', () => {
  assert.equal(quantOf('F:\\LLMs\\x\\deepseek-9b-Q6_K.gguf'), 'Q6_K');
  assert.equal(quantOf('/m/Qwen3.6-27B-Q4_K_M.gguf'), 'Q4_K_M');
  assert.equal(quantOf('nemo-IQ3_XXS.gguf'), 'IQ3_XXS');
  assert.equal(quantOf('mimo-9b-q8_0.gguf'), 'Q8_0');
  assert.equal(quantOf('model-BF16.gguf'), 'BF16');
  assert.equal(quantOf('modele.gguf'), '');
  assert.equal(quantOf(''), '');
  // (20/12) Un modèle en plusieurs fichiers.
  assert.equal(quantOf('F:\\LLMs\\Qwen4-35B-A3B-essai-UD-Q3_K_XL-00001-of-00003.gguf'), 'Q3_K_XL');
});

test('(Léo le 20/12) le nom court d’un LLM : sans la quantification que le menu dit déjà à sa droite', () => {
  assert.equal(shortName('Qwen4-35B-A3B-Essai-Q4_K_M', 'Q4_K_M'), 'Qwen4-35B-A3B-Essai');
  assert.equal(shortName('Swift-1.5-Qwen3.8-27B-GSQ-RCO-IQ3_XXS', 'IQ3_XXS'), 'Swift-1.5-Qwen3.8-27B-GSQ-RCO');
  assert.equal(shortName('qwen4-strata.q4', 'Q4'), 'qwen4-strata');
  // Rien à retirer : une autre quantification, aucune, ou le nom entier.
  assert.equal(shortName('DeepSeek-V4-Pro-Qwen3.5-9B', 'Q6_K'), 'DeepSeek-V4-Pro-Qwen3.5-9B');
  assert.equal(shortName('MiMo 9B', ''), 'MiMo 9B');
  assert.equal(shortName('Q4_K_M', 'Q4_K_M'), 'Q4_K_M');
  assert.equal(shortName('ModeleQ4', 'Q4'), 'ModeleQ4', 'une quantification collée au nom en fait partie');
});

test('(Léo le 20/12) des noms lisibles : le LLM sans sa quantification répétée, un modèle distant par son nom, jamais par son identifiant', async () => {
  const locals = [{ id: 'q', name: 'Qwen4-35B-A3B-Essai-Q4_K_M', modelPath: 'F:\\LLMs\\Qwen4-35B-A3B-Essai-Q4_K_M.gguf' }, ...LOCALS.slice(1)];
  // Un récent gardé par son identifiant (choisi quand la liste n'avait que des identifiants).
  const ui = monter({ locals, recents: [{ kind: 'remote', id: 'c-router', model: 'qwen/qwen3-coder:free', name: 'qwen/qwen3-coder:free', note: 'OpenRouter' }] });
  // La pastille : le nom court ; le nom entier dans sa bulle et pour qui l'entend.
  assert.equal(ui.ids['model-choice-text'].textContent, 'Qwen4-35B-A3B-Essai');
  assert.match(ui.ids['model-choice'].getAttribute('aria-label'), /^Modèle local : Qwen4-35B-A3B-Essai-Q4_K_M\./);
  ui.ids['model-choice'].onclick();
  await settled();
  assert.deepEqual(ui.texts().slice(0, 5), ['Récents', 'Qwen4-35B-A3B-Essai · Q4_K_M', 'Qwen3 Coder · OpenRouter', 'Sur cet ordinateur', 'Qwen4-35B-A3B-Essai · Q4_K_M']);
  // Le nom entier au survol.
  assert.equal(ui.key('local:q').dataset.tip, 'Qwen4-35B-A3B-Essai-Q4_K_M · Q4_K_M');
  assert.equal(ui.key('recent:local:q').dataset.tip, 'Qwen4-35B-A3B-Essai-Q4_K_M · Q4_K_M');
  // Son service ouvert : le récent par son nom, en tête.
  ui.key('service:c-router').onclick();
  await settled();
  assert.deepEqual(ui.texts().slice(0, 2), ['OpenRouter', 'Qwen3 Coder']);
  // Un modèle distant en usage, la page à peine ouverte (sa liste pas encore lue) : la pastille dit son nom gardé.
  const distant = monter({
    status: { state: 'ready', busy: false, remote: { id: 'c-router', name: 'OpenRouter', model: 'qwen/qwen3-coder:free', effort: '' } },
    recents: [{ kind: 'remote', id: 'c-router', model: 'qwen/qwen3-coder:free', name: 'Qwen3 Coder', note: 'OpenRouter' }],
  });
  assert.equal(distant.ids['model-choice-text'].textContent, 'Qwen3 Coder');
});

test('une seule fenêtre : RÉCENTS (celui en usage d’abord), SUR CET ORDINATEUR avec la quantification, GRATUIT d’OpenRouter, CLOUD par service', async () => {
  const ui = monter({ recents: [{ kind: 'remote', id: 'c-claude', model: 'claude-opus-5-5', name: 'Claude Opus 5.5', note: 'Claude' }, { kind: 'local', id: 'gone', name: 'Effacé', note: '' }] });
  ui.ids['model-choice'].onclick();
  await settled();
  assert.equal(ui.root.hidden, false);
  assert.deepEqual(ui.texts(), [
    'Récents',
    'DeepSeek-V4-Pro-Qwen3.5-9B · Q6_K',
    'Claude Opus 5.5 · Claude',
    'Sur cet ordinateur',
    'DeepSeek-V4-Pro-Qwen3.5-9B · Q6_K',
    'MiMo 9B · Q8_0',
    'NemoChonk Nano 95B · IQ3_XXS',
    'Gratuit',
    'DeepSeek V3.2 · OpenRouter',
    'Qwen3 Coder · OpenRouter',
    'Cloud',
    'Claude',
    'OpenRouter',
  ]);
  // Le modèle en usage est coché ; un service ouvre sa liste (chevron) ; le nom entier en bulle.
  assert.equal(ui.key('local:p1').getAttribute('aria-checked'), 'true');
  assert.equal(ui.key('service:c-claude').getAttribute('aria-haspopup'), 'menu');
  assert.equal(ui.key('service:c-claude').querySelector('.i-droite')?.tag, 'svg');
  assert.equal(ui.key('local:p3').dataset.tip, 'NemoChonk Nano 95B · IQ3_XXS');
  // En pied, sans mot devant : les quatre niveaux du modèle local, le choisi marqué.
  assert.deepEqual(ui.levels(), ['Instant', 'Low', 'Medium*', 'High']);
  assert.equal(ui.root.querySelector('.model-menu-levels').getAttribute('role'), 'radiogroup');
  // Sans OpenRouter : pas de GRATUIT ; sans service : CLOUD dit où en ajouter un.
  const seul = monter({ connections: [] });
  seul.ids['model-choice'].onclick();
  await settled();
  assert.ok(!seul.texts().includes('Gratuit'));
  assert.deepEqual(seul.texts().slice(-2), ['Cloud', 'Aucun service connecté : Paramètres › Axolithe.']);
});

test('(Léo le 23/12) un LLM trouvé dans un dossier est dans la liste, comme dans les Paramètres ; choisi, il est gardé puis pris', async () => {
  const neuf = { id: 'neuf', name: 'NemoChonk-Nano-95B-IQ3_XXS', modelPath: 'F:\\LLMs\\NemoChonk-Nano-95B-IQ3_XXS.gguf', projectorPath: '' };
  const ui = monter({ trouves: [neuf, { ...LOCALS[0] }] });
  ui.ids['model-choice'].onclick();
  await settled();
  // Chacun une fois, celui déjà gardé compris.
  const locaux = [...ui.root.walk()].map(noeud => noeud.dataset.key ?? '').filter(cle => cle.startsWith('local:'));
  assert.deepEqual(locaux, [...LOCALS.map(item => 'local:' + item.id), 'local:neuf']);
  ui.key('local:neuf').onclick();
  await settled();
  assert.deepEqual(
    ui.asked.filter(([route]) => /^models\/(add|select)$/.test(route)),
    [
      ['models/add', { name: neuf.name, modelPath: neuf.modelPath, projectorPath: '' }],
      ['models/select', { id: 'neuf' }],
    ],
  );
  assert.equal(ui.key('local:neuf').getAttribute('aria-checked'), 'true');
  assert.equal(ui.path(), neuf.modelPath);
});

test('un LLM dont le fichier a disparu est grisé avec sa raison, jamais choisi', async () => {
  const ui = monter({ faits: { p1: { bytes: 1 }, p2: null } });
  ui.ids['model-choice'].onclick();
  await settled();
  const [, disparu] = LOCALS;
  assert.deepEqual([ui.key('local:p2').getAttribute('aria-disabled'), ui.key('local:p2').dataset.tip], ['true', 'Fichier introuvable : ' + disparu.modelPath]);
  assert.equal(ui.key('local:p1').getAttribute('aria-disabled'), null);
  ui.key('local:p2').onclick();
  await settled();
  assert.ok(!ui.asked.some(([route]) => route === 'models/select'));
});

test('un LLM local choisi : comme dans les Paramètres, l’ancien quitte la carte, il devient récent, la fenêtre reste ouverte', async () => {
  const ui = monter();
  ui.ids['model-choice'].onclick();
  await settled();
  // Un clic donne le focus à la ligne, puis la choisit.
  ui.key('local:p2').focus();
  ui.key('local:p2').onclick();
  await settled();
  assert.deepEqual(
    ui.asked.filter(([route]) => !['remote', 'remote/models', 'models'].includes(route)),
    [['models/select', { id: 'p2' }]],
  );
  assert.equal(ui.path(), LOCALS[1].modelPath);
  assert.equal(ui.local.length, 1);
  // (Léo le 20/12) La fenêtre reste ouverte et montre le choix ; le focus reste sur la ligne choisie, et rien ne
  // bouge : RÉCENTS reste tel qu'il était jusqu'à la fermeture.
  assert.equal(ui.root.hidden, false);
  assert.equal(ui.key('local:p2').getAttribute('aria-checked'), 'true');
  assert.equal(ui.key('local:p1').getAttribute('aria-checked'), 'false');
  assert.equal(ui.page.activeElement, ui.key('local:p2'));
  assert.deepEqual(ui.texts().slice(0, 3), ['Récents', 'DeepSeek-V4-Pro-Qwen3.5-9B · Q6_K', 'Sur cet ordinateur']);
  assert.equal(ui.ids['model-choice-text'].textContent, 'MiMo 9B');
  // Il devient récent, et celui qu'il remplace aussi (il était utilisé).
  assert.deepEqual(ui.recents(), [
    { kind: 'local', id: 'p2', name: 'MiMo 9B', note: 'Q8_0' },
    { kind: 'local', id: 'p1', name: 'DeepSeek-V4-Pro-Qwen3.5-9B', note: 'Q6_K' },
  ]);
  // Un clic à côté la ferme ; rouverte, RÉCENTS a le nouveau en tête.
  pointer(ui.page, ui.page.body);
  assert.equal(ui.root.hidden, true);
  ui.ids['model-choice'].onclick();
  await settled();
  assert.deepEqual(ui.texts().slice(0, 4), ['Récents', 'MiMo 9B · Q8_0', 'DeepSeek-V4-Pro-Qwen3.5-9B · Q6_K', 'Sur cet ordinateur']);
  // Le même, choisi de nouveau : rien n'est demandé, la fenêtre reste ouverte.
  const avant = ui.asked.length;
  ui.key('local:p2').onclick();
  await settled();
  assert.equal(ui.asked.filter(([route]) => route === 'models/select').length, 1);
  assert.ok(ui.asked.length >= avant);
  assert.equal(ui.root.hidden, false);
  // Un modèle distant en usage : le chat lui est repris dans la même demande.
  const distant = monter({ status: { state: 'ready', busy: false, remote: { id: 'c-claude', name: 'Claude', model: 'claude-sonnet-5-5', effort: 'high' } } });
  distant.ids['model-choice'].onclick();
  await settled();
  distant.key('local:p3').onclick();
  await settled();
  assert.deepEqual(distant.asked.filter(([route]) => route.endsWith('select')), [['models/select', { id: 'p3', chat: true }]]);
  assert.equal(distant.status().remote, null);
  // Refusée : c'est dit, et le modèle distant répond toujours.
  const refusee = monter({
    enPanne: 'Attendez la fin de l’opération en cours.',
    status: { state: 'ready', busy: false, remote: { id: 'c-claude', name: 'Claude', model: 'claude-sonnet-5-5', effort: 'high' } },
  });
  refusee.ids['model-choice'].onclick();
  await settled();
  refusee.key('local:p3').onclick();
  await settled();
  assert.deepEqual(refusee.said, ['Attendez la fin de l’opération en cours.']);
  assert.equal(refusee.status().remote.id, 'c-claude');
});

test('un modèle choisi chez un service en panne : l’erreur est dite, le chat garde son modèle d’avant', async () => {
  const ui = monter({ enPanne: 'Le service ne répond pas.' });
  ui.ids['model-choice'].onclick();
  await settled();
  ui.key('service:c-claude').onclick();
  await settled();
  ui.key('remote:c-claude:claude-opus-5-5').onclick();
  await settled();
  assert.deepEqual(ui.said, ['Le service ne répond pas.']);
  assert.equal(ui.status().remote, null);
  assert.equal(ui.ids['model-choice-text'].textContent, LOCALS[0].name);
  assert.deepEqual(ui.recents(), []);
});

test('un service s’ouvre dans la même fenêtre, ses récents d’abord, une flèche pour revenir ; un modèle choisi fait de lui le service du chat', async () => {
  const ui = monter({ recents: [{ kind: 'remote', id: 'c-claude', model: 'claude-haiku-5-5', name: 'Claude Haiku 5.5', note: 'Claude' }] });
  ui.ids['model-choice'].onclick();
  await settled();
  ui.key('service:c-claude').onclick();
  await settled();
  assert.deepEqual(ui.texts(), ['Claude', 'Claude Haiku 5.5', '', 'Claude Sonnet 5.5', 'Claude Opus 5.5']);
  assert.equal(ui.key('back').getAttribute('aria-label'), 'Revenir à la liste des modèles');
  assert.equal(ui.key('back').querySelector('.i-droite')?.tag, 'svg');
  // ← (ou la flèche) revient ; Échap aussi, avant de fermer.
  ui.key('remote:c-claude:claude-opus-5-5').focus();
  press(ui.page, 'ArrowLeft');
  assert.equal(ui.texts()[0], 'Récents');
  assert.equal(ui.page.activeElement, ui.key('service:c-claude'));
  ui.key('service:c-claude').onclick();
  await settled();
  press(ui.page, 'Escape');
  assert.equal(ui.root.hidden, false);
  assert.equal(ui.texts()[0], 'Récents');
  // Un modèle de ce service : il devient celui du chat (le local quitte la carte), puis son modèle.
  ui.key('service:c-claude').onclick();
  await settled();
  ui.key('remote:c-claude:claude-opus-5-5').onclick();
  await settled();
  assert.deepEqual(
    ui.asked.filter(([route]) => ['remote/select', 'remote/choice'].includes(route)),
    [['remote/choice', { id: 'c-claude', model: 'claude-opus-5-5' }]],
  );
  // La fenêtre reste sur ce service, le modèle choisi coché, les lignes à leur place.
  assert.equal(ui.root.hidden, false);
  assert.deepEqual(ui.texts(), ['Claude', 'Claude Haiku 5.5', '', 'Claude Sonnet 5.5', 'Claude Opus 5.5']);
  assert.equal(ui.key('remote:c-claude:claude-opus-5-5').getAttribute('aria-checked'), 'true');
  assert.equal(ui.ids['model-choice-text'].textContent, 'Claude Opus 5.5');
  assert.deepEqual(ui.recents()[0], { kind: 'remote', id: 'c-claude', model: 'claude-opus-5-5', name: 'Claude Opus 5.5', note: 'Claude' });
  // En pied, aussitôt : ses niveaux à lui, dans la langue du service ; un niveau choisi laisse la fenêtre ouverte.
  assert.deepEqual(ui.levels(), ['Low', 'Medium', 'High', 'Max']);
  ui.key('effort:max').onclick();
  await settled();
  assert.deepEqual(ui.asked.at(-1), ['remote/choice', { effort: 'max' }]);
  assert.equal(ui.ids['effort-choice-text'].textContent, 'Max');
  assert.equal(ui.root.hidden, false);
  assert.deepEqual(ui.levels(), ['Low', 'Medium', 'High', 'Max*']);
  // Un clic dans la fenêtre ou sur la pastille ne la ferme pas par le pointeur ; à côté, si.
  pointer(ui.page, ui.key('effort:max'));
  assert.equal(ui.root.hidden, false);
  pointer(ui.page, ui.page.body);
  assert.equal(ui.root.hidden, true);
});

test('les niveaux du modèle local en pied, choisis sans fermer la fenêtre ; un modèle distant sans réglage le dit, grisé', async () => {
  const ui = monter();
  ui.ids['model-choice'].onclick();
  await settled();
  ui.key('thinking:false').onclick();
  assert.equal(ui.thinking(), false);
  assert.equal(ui.root.hidden, false);
  assert.deepEqual(ui.levels(), ['Instant*', 'Low', 'Medium', 'High']);
  assert.equal(ui.ids['effort-choice-text'].textContent, 'Instant');
  const haiku = monter({ status: { state: 'ready', busy: false, remote: { id: 'c-claude', name: 'Claude', model: 'claude-haiku-5-5', effort: '' } } });
  haiku.ids['model-choice'].onclick();
  await settled();
  assert.deepEqual(haiku.levels(), []);
  assert.equal(haiku.root.querySelector('.model-menu-levels-none').textContent, 'Ce modèle ne propose pas de réglage de la réflexion.');
});

test('(23/12) un niveau que la table ne connaît pas prend sa majuscule ; ← → passent d’un niveau à l’autre', async () => {
  assert.equal(effortName('ultra'), 'Ultra');
  assert.equal(effortName('persistent'), 'Persistent');
  assert.equal(effortName('xhigh'), 'Extra high');
  assert.equal(effortState({ remote: { model: 'm', effort: 'ultra' } }, null, true).label, 'Ultra');
  const ui = monter();
  ui.ids['model-choice'].onclick();
  await settled();
  ui.key('thinking:false').focus();
  press(ui.page, 'ArrowRight');
  assert.equal(ui.page.activeElement.dataset.key, 'thinking:low');
  press(ui.page, 'ArrowLeft');
  press(ui.page, 'ArrowLeft');
  assert.equal(ui.page.activeElement.dataset.key, 'thinking:true');
});

test('pendant une réponse ou une génération, chaque modèle est grisé avec sa raison, et rien n’est demandé', async () => {
  const ui = monter({ status: { state: 'ready', busy: true, remote: null } });
  ui.ids['model-choice'].onclick();
  await settled();
  const mimo = ui.key('local:p2');
  assert.equal(mimo.getAttribute('aria-disabled'), 'true');
  assert.equal(mimo.dataset.tip, 'Attendez la fin de la réponse ou de la génération en cours.');
  mimo.onclick();
  await settled();
  assert.ok(!ui.asked.some(([route]) => route === 'models/select'));
  assert.equal(ui.root.hidden, false);
});

test('un service qui ne peut plus servir : la pastille, ses modèles et ses niveaux grisés avec la raison ; les autres restent choisissables', async () => {
  const raison = 'Votre compte ChatGPT ne peut pas servir ici : il faut un abonnement ChatGPT Plus ou Pro.';
  const ui = monter({ status: { state: 'ready', busy: false, remote: { id: 'c-claude', name: 'Claude', model: 'claude-sonnet-5-5', effort: 'high' } }, unusable: raison });
  await settled();
  // La pastille : son nom toujours dit, grisée, la raison dans sa bulle et pour qui l'entend, à la place du niveau.
  assert.equal(ui.ids['model-choice'].classList.contains('is-off'), true);
  assert.equal(ui.ids['model-choice'].dataset.tip, 'Modèle : Claude Sonnet 5.5 · Claude · ' + raison);
  assert.equal(ui.ids['model-choice'].getAttribute('aria-label'), 'Modèle : Claude Sonnet 5.5 · Claude. ' + raison);
  // Grisée, jamais fermée : sa fenêtre s'ouvre ; ses modèles et ses niveaux sont grisés avec la raison, dite une fois.
  ui.ids['model-choice'].onclick();
  await settled();
  ui.key('service:c-claude').onclick();
  await settled();
  const sien = ui.key('remote:c-claude:claude-opus-5-5');
  assert.deepEqual([sien.getAttribute('aria-disabled'), sien.dataset.tip], ['true', raison]);
  assert.equal(ui.root.querySelectorAll('.model-menu-error').filter(item => item.textContent === raison).length, 1);
  sien.onclick();
  await settled();
  assert.ok(!ui.asked.some(([route]) => route === 'remote/choice'));
  assert.ok(ui.root.querySelectorAll('.model-menu-level').every(item => item.getAttribute('aria-disabled') === 'true'));
  // Un modèle local reste choisissable : c'est la façon d'en sortir.
  press(ui.page, 'Escape');
  assert.equal(ui.key('local:p2').getAttribute('aria-disabled'), null);
  // Le modèle local n'est jamais « hors service » ici, quoi qu'on ait lu avant.
  assert.equal(unusableOf({ remote: null }, { unusable: raison }), '');
  assert.equal(unusableOf({ remote: { id: 'c1' } }, { unusable: raison }), raison);
  assert.equal(unusableOf({ remote: { id: 'c1' } }, { error: 'Pas de réseau.' }), '');
});

test('la liste se fond dans le pied seulement s’il reste des modèles plus bas', async () => {
  const ui = monter();
  ui.ids['model-choice'].onclick();
  await settled();
  const list = ui.root.querySelector('.model-menu-list');
  const fondu = () => list.hasAttribute('data-more');
  Object.assign(list, { scrollHeight: 600, clientHeight: 330, scrollTop: 0 });
  for (const { listener } of list.listeners.scroll) listener();
  assert.equal(fondu(), true);
  list.scrollTop = 270;
  for (const { listener } of list.listeners.scroll) listener();
  assert.equal(fondu(), false, 'en fin de liste, pas de fondu');
});

test('au clavier : ↓ ↑ d’une ligne à l’autre, → ouvre un service, Échap ferme et rend le focus à la pastille', async () => {
  const ui = monter();
  ui.ids['model-choice'].onclick();
  await settled();
  assert.equal(ui.page.activeElement, ui.key('recent:local:p1'), 'le modèle en usage a le focus, en tête des récents');
  press(ui.page, 'ArrowDown');
  assert.equal(ui.page.activeElement.dataset.key, 'local:p1', 'le suivant : le même dans LOCAL');
  press(ui.page, 'ArrowUp');
  press(ui.page, 'ArrowUp');
  assert.equal(ui.page.activeElement.dataset.key.startsWith('thinking:'), true, '↑ depuis le premier : le dernier, en pied');
  ui.key('service:c-claude').focus();
  press(ui.page, 'ArrowRight');
  await settled();
  assert.equal(ui.texts()[0], 'Claude');
  press(ui.page, 'Escape');
  press(ui.page, 'Escape');
  assert.equal(ui.root.hidden, true);
  assert.equal(ui.page.activeElement, ui.ids['model-choice']);
});

test('(Léo le 20/12) la liste de chaque service lue une fois, dès l’ouverture, et gardée : un service ouvert la montre aussitôt', async () => {
  const ui = monter();
  const lues = () => ui.asked.filter(([route]) => route === 'remote/models').map(([, body]) => body.id);
  ui.ids['model-choice'].onclick();
  await settled();
  assert.deepEqual(lues().sort(), ['c-claude', 'c-router'], 'chaque service lu à l’ouverture');
  ui.key('service:c-claude').onclick();
  assert.equal(ui.root.querySelector('.model-menu-loading'), null, 'aucune attente : sa liste est déjà là');
  assert.deepEqual(ui.texts().slice(1), ['Claude Sonnet 5.5', 'Claude Opus 5.5', 'Claude Haiku 5.5']);
  press(ui.page, 'Escape');
  press(ui.page, 'Escape');
  assert.equal(ui.root.hidden, true);
  // Rouverte : rien n'est relu.
  ui.ids['model-choice'].onclick();
  await settled();
  ui.key('service:c-router').onclick();
  await settled();
  assert.deepEqual(lues().sort(), ['c-claude', 'c-router']);
  // Le service en usage : sa liste est celle de ses options, lues avec la page, jamais redemandée.
  const distant = monter({ status: { state: 'ready', busy: false, remote: { id: 'c-claude', name: 'Claude', model: 'claude-sonnet-5-5', effort: 'high' } } });
  await settled();
  distant.ids['model-choice'].onclick();
  await settled();
  assert.deepEqual(distant.asked.filter(([route]) => route === 'remote/models').map(([, body]) => body.id), ['c-router']);
  distant.key('service:c-claude').onclick();
  assert.deepEqual(distant.texts().slice(1), ['Claude Sonnet 5.5', 'Claude Opus 5.5', 'Claude Haiku 5.5']);
});

test('(Léo le 20/12) ce qui se lit encore attend derrière une fine barre ; un refus du service est dit, et relu à l’ouverture suivante', async () => {
  let release;
  const lent = new Promise(resolve => (release = resolve));
  const ui = monter({ hold: () => lent });
  ui.ids['model-choice'].onclick();
  await settled();
  const attente = () => ui.root.querySelector('.model-menu-loading');
  // GRATUIT attend sa liste : une barre, nommée pour qui l'entend, et pas de texte nu.
  assert.equal(attente()?.getAttribute('role'), 'progressbar');
  assert.equal(attente().getAttribute('aria-label'), 'Lecture des modèles');
  assert.equal(attente().querySelector('.model-menu-loading-track')?.getAttribute('aria-hidden'), 'true');
  ui.key('service:c-claude').onclick();
  await settled();
  assert.equal(attente()?.getAttribute('aria-label'), 'Lecture des modèles');
  release();
  await settled();
  assert.equal(attente(), null);
  assert.deepEqual(ui.texts().slice(1), ['Claude Sonnet 5.5', 'Claude Opus 5.5', 'Claude Haiku 5.5']);
  // Un service qui refuse (à l'ouverture, puis ouvert : il est relu aussitôt) : sa raison, en clair ; relu à
  // l'ouverture suivante, sa liste vient.
  const refus = monter({ connections: [CONNECTIONS[0]], refuse: 2 });
  refus.ids['model-choice'].onclick();
  await settled();
  refus.key('service:c-claude').onclick();
  await settled();
  assert.equal(refus.root.querySelector('.model-menu-error')?.textContent, 'Le service ne répond pas.');
  press(refus.page, 'Escape');
  press(refus.page, 'Escape');
  refus.ids['model-choice'].onclick();
  await settled();
  refus.key('service:c-claude').onclick();
  await settled();
  assert.equal(refus.root.querySelector('.model-menu-error'), null);
  assert.deepEqual(refus.texts().slice(1), ['Claude Sonnet 5.5', 'Claude Opus 5.5', 'Claude Haiku 5.5']);
});

test('(22/12, la maquette) la recherche, toujours en tête : cet ordinateur, puis chaque service ; Entrée prend le premier', async () => {
  const ui = monter();
  ui.ids['model-choice'].onclick();
  await settled();
  const champ = ui.root.querySelector('.model-menu-filter'),
    cherche = mots => {
      champ.value = mots;
      for (const { listener } of champ.listeners.input) listener();
    };
  assert.equal(champ.placeholder, 'Chercher un modèle');
  // Une lettre tapée depuis une ligne va dans la recherche.
  press(ui.page, 'c');
  assert.equal(ui.page.activeElement, champ);
  cherche('claude OPUS');
  assert.deepEqual(ui.texts(), ['Claude', 'Claude Opus 5.5']);
  cherche('o');
  assert.deepEqual(ui.texts(), ['Sur cet ordinateur', 'DeepSeek-V4-Pro-Qwen3.5-9B · Q6_K', 'MiMo 9B · Q8_0', 'NemoChonk Nano 95B · IQ3_XXS', 'Claude', 'Claude Sonnet 5.5', 'Claude Opus 5.5', 'OpenRouter', 'Qwen3 Coder', 'GPT-6']);
  // La liste redessinée, le champ garde le focus et son texte.
  assert.deepEqual([ui.page.activeElement, champ.value], [champ, 'o']);
  cherche('aucun nom pareil');
  assert.deepEqual(ui.texts(), ['Aucun modèle à ce nom.']);
  // Échap vide la recherche ; de nouveau, il ferme.
  press(ui.page, 'Escape');
  assert.deepEqual([ui.root.hidden, champ.value, ui.texts()[0]], [false, '', 'Récents']);
  cherche('mimo');
  press(ui.page, 'Enter');
  await settled();
  assert.deepEqual(ui.asked.filter(([route]) => route === 'models/select'), [['models/select', { id: 'p2' }]]);
  press(ui.page, 'Escape');
  press(ui.page, 'Escape');
  assert.equal(ui.root.hidden, true);
  // Rouvert : rien n'est resté dans la recherche.
  ui.ids['model-choice'].onclick();
  await settled();
  assert.deepEqual([champ.value, ui.texts()[0]], ['', 'Récents']);
});

test('(23/12) l’adresse d’un service changée : la liste rapide relit ses modèles', async () => {
  const connections = CONNECTIONS.map(item => ({ ...item }));
  const ui = monter({ connections });
  const reads = () => ui.asked.filter(([route, body]) => route === 'remote/models' && body.id === connections[0].id).length;
  const open = async () => {
    ui.ids['model-choice'].onclick();
    await settled();
    ui.control.close();
  };
  await open();
  await open();
  assert.equal(reads(), 1);
  connections[0].baseUrl = 'http://127.0.0.1:9/v1';
  await open();
  assert.equal(reads(), 2);
});
