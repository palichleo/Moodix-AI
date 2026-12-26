import test from 'node:test';
import assert from 'node:assert/strict';
import {
  accordBody,
  accordMissing,
  accordPoints,
  accountsOf,
  amountOf,
  money,
  setupCloudSettings,
  spendingOf,
} from '../public/cloud-settings.mjs';

/**
 * (0.6.685) Paramètres › Cloud : la liste des comptes, la page d'un compte, l'accord de la première activation, les
 * dépenses du mois et le montant de l'onglet (public/cloud-settings.mjs). Le serveur est celui du contrat
 * (claude_design/cloud/CONTRAT.md) ; ici, ses réponses sont écrites à la main.
 */
const ACCORD = [
  'Chaque création est payée par ce compte : son prix est montré, puis votre accord est demandé, à chaque fois.',
  'Une vidéo lancée ne peut plus être arrêtée : elle sera payée, même si Moodix cesse de la suivre.',
  'Le prompt et les images données partent chez ce service, puis chez le fabricant du modèle.',
  'Il faut avoir 18 ans.',
  'Un plafond de dépenses par mois, tenu par Moodix pour les créations.',
];
const account = (id, name, extra = {}) => ({
  id,
  name,
  keyFrom: id === 'openrouter' ? 'remote' : 'own',
  connected: false,
  serves: [],
  creations: false,
  accord: null,
  cap: null,
  spent: { today: 0, week: 0, month: 0, ever: 0 },
  spentLabel: { today: '0,00 $', week: '0,00 $', month: '0,00 $' },
  remaining: null,
  data: { training: 'deny', visible: false },
  privacy: id === 'openrouter' ? ['training', 'visible'] : [],
  reads: '',
  region: id === 'openrouter' ? 'États-Unis' : '',
  tried: false,
  ...extra,
});
const emptyCloud = () => ({
  month: { usd: 0, label: '0,00 $' },
  totals: { today: 0, week: 0, month: 0 },
  creating: false,
  accord: ACCORD,
  caps: [10, 25, 50, null],
  accounts: [account('openrouter', 'OpenRouter'), account('runware', 'Runware')],
});
const emptyRemote = () => ({ connections: [], active: null, presets: {}, chatgpt: {}, openrouter: {}, claude: {} });

test('sans aucun compte : aucune ligne à soi, tout est à ajouter, et « 0,00 $ »', () => {
  const { mine, offers } = accountsOf({ cloud: emptyCloud(), remote: emptyRemote(), hf: false });
  assert.deepEqual(mine, []);
  assert.deepEqual(
    offers.map(item => item.id),
    ['chatgpt', 'claude', 'openrouter', 'exa', 'runware', 'huggingface'],
  );
  assert.equal(amountOf(emptyCloud()), '0,00 $');
  // Le serveur muet : le montant reste « 0,00 $ ».
  assert.equal(amountOf(null), '0,00 $');
  assert.deepEqual(spendingOf(emptyCloud()), []);
});

test('chaque compte dit à quoi il sert et son état, jamais une adresse e-mail', () => {
  const cloud = emptyCloud();
  cloud.accounts[0] = account('openrouter', 'OpenRouter', {
    connected: true,
    creations: true,
    accord: { at: '2026-12-05T08:00:00Z', cap: 20 },
    cap: 20,
    remaining: 13.4,
    spent: { today: 1.15, week: 3.9, month: 6.6, ever: 6.6 },
    spentLabel: { today: '1,15 $', week: '3,90 $', month: '6,60 $' },
  });
  cloud.month = { usd: 6.6, label: '6,60 $' };
  const remote = {
    ...emptyRemote(),
    connections: [
      { id: 'c1', preset: 'openrouter', name: 'OpenRouter', baseUrl: 'https://openrouter.ai/api/v1', hasKey: true },
      { id: 'c2', preset: 'mistral', name: 'Mistral', baseUrl: 'https://api.mistral.ai/v1', hasKey: true },
      // Un serveur sur cet ordinateur n'est pas un compte.
      { id: 'c3', preset: 'ollama', name: 'Ollama', baseUrl: 'http://localhost:11434/v1', hasKey: false },
    ],
    chatgpt: { connected: true, email: 'quelqu.un@example.com', plan: 'plus' },
  };
  const { mine, offers } = accountsOf({ cloud, remote, hf: true });
  const by = Object.fromEntries(mine.map(item => [item.id, item]));
  assert.deepEqual(Object.keys(by), ['chatgpt', 'openrouter', 'service:c2', 'huggingface']);
  assert.equal(by.chatgpt.state, 'Abonnement · connecté');
  assert.ok(!JSON.stringify(mine).includes('example.com'), 'aucune adresse e-mail');
  assert.deepEqual(by.openrouter.badges, [
    { text: 'MOODIX AI', on: true },
    { text: 'CRÉATIONS', on: true },
  ]);
  assert.equal(by.openrouter.state, 'Compte · connecté · il reste 13,40 $ sur 20 $');
  assert.equal(by['service:c2'].state, 'Clé · enregistrée');
  assert.deepEqual(by.huggingface.badges, [{ text: 'TÉLÉCHARGEMENTS', on: true }]);
  assert.equal(by.huggingface.state, 'Jeton · enregistré');
  assert.deepEqual(
    offers.map(item => item.id),
    ['claude', 'exa', 'runware'],
  );
  // (21/12) Exa : après les comptes de Moodix AI, gratuit et facultatif.
  assert.deepEqual(offers[1].badges, [{ text: 'MOODIX AI', on: true }]);
  assert.equal(offers[1].state, 'Clé · aucune');
  assert.equal(offers[1].offer, 'La recherche web, gratuit et facultatif');
  // Runware ne crée pas encore : son badge est éteint.
  assert.deepEqual(offers[2].badges, [{ text: 'CRÉATIONS', on: false }]);
  // Les dépenses du mois : une ligne par compte payant connecté ; leur total est le montant de l'onglet.
  assert.deepEqual(spendingOf(cloud), [
    { id: 'openrouter', name: 'OpenRouter', month: '6,60 $', share: 0.33, rest: 'il reste 13,40 $ sur 20 $' },
  ]);
  assert.equal(amountOf(cloud), '6,60 $');
});

test('Runware dit aussi ce qui reste de son plafond, comme OpenRouter', () => {
  // (0.6.770, relecture de l'interface) Les deux lignes de VOS COMPTES disaient leur état différemment.
  const cloud = emptyCloud();
  cloud.accounts[1] = account('runware', 'Runware', { connected: true, creations: true, cap: 10, remaining: 9.59 });
  const { mine } = accountsOf({ cloud, remote: emptyRemote(), hf: false });
  assert.equal(mine.find(item => item.id === 'runware').state, 'Clé · enregistrée · il reste 9,59 $ sur 10 $');
  cloud.accounts[1] = account('runware', 'Runware', { connected: true, creations: false, cap: 10, remaining: 9.59 });
  const again = accountsOf({ cloud, remote: emptyRemote() }).mine;
  assert.equal(again.find(item => item.id === 'runware').state, 'Clé · enregistrée');
});

test('l’accord de la première activation n’est complet qu’avec les 18 ans, les points lus et un plafond choisi', () => {
  assert.deepEqual(accordMissing({}), ['vos 18 ans', 'votre accord sur ces points', 'un plafond']);
  assert.equal(accordBody({ adult: true, understood: true }), null, 'aucun plafond choisi');
  assert.equal(accordBody({ adult: true, understood: false, cap: 10, capChosen: true }), null);
  assert.equal(accordBody({ adult: false, understood: true, cap: 10, capChosen: true }), null);
  assert.equal(accordBody({ adult: true, understood: true, cap: 30, capChosen: true }), null, 'plafond inconnu');
  assert.deepEqual(accordBody({ adult: true, understood: true, cap: null, capChosen: true }), {
    adult: true,
    understood: true,
    cap: null,
  });
  const points = accordPoints(ACCORD, { name: 'OpenRouter', region: 'États-Unis' });
  assert.equal(points.length, 3);
  assert.match(points[0].text, /payée par votre compte OpenRouter/);
  assert.equal(points[1].warm, true);
  assert.match(points[2].text, /partent chez OpenRouter \(États-Unis\)/);
  assert.equal(money(0.004), '0,004 $');
});

// ------------------------------------------------------------------ la page, sur un faux document
class Element {
  constructor(tag = 'div', className = '', text) {
    Object.assign(this, { tagName: tag.toUpperCase(), className: className || '', children: [], hidden: false });
    Object.assign(this, { disabled: false, dataset: {}, style: {}, attributes: {}, parent: null });
    if (text !== undefined) this.text = String(text);
    this.classList = {
      contains: name => this.className.split(' ').includes(name),
      add: name => (this.className = `${this.className} ${name}`.trim()),
    };
  }
  get textContent() {
    return (this.text ?? '') + this.children.map(child => child.textContent).join(' ');
  }
  set textContent(value) {
    this.text = String(value);
    this.children = [];
  }
  append(...children) {
    for (const child of children) {
      child.parent?.children.splice(child.parent.children.indexOf(child), 1);
      child.parent = this;
      this.children.push(child);
    }
  }
  prepend(child) {
    this.append(child);
    this.children.unshift(this.children.pop());
  }
  replaceChildren(...children) {
    this.children = [];
    this.append(...children);
  }
  setAttribute(name, value) {
    this.attributes[name] = String(value);
  }
  getAttribute(name) {
    return this.attributes[name] ?? null;
  }
  get all() {
    return this.children.flatMap(child => [child, ...child.all]);
  }
  querySelector(selector) {
    return this.all.find(item => item.classList.contains(selector.slice(1))) ?? null;
  }
  click() {
    if (!this.disabled) this.onclick?.();
  }
}
const find = (root, text, tag = 'BUTTON') =>
  root.all.find(item => item.tagName === tag && (item.text === text || item.attributes['aria-label'] === text));
const settle = () => new Promise(resolve => setTimeout(resolve, 5));

function page({ cloud, remote = emptyRemote(), hf = false, remoteUI = null, onGo = () => {}, routes = {} }) {
  const calls = [],
    amounts = [],
    pages = { home: new Element(), account: new Element(), add: new Element() };
  const state = { cloud, remote, hf };
  const ui = setupCloudSettings({
    pages,
    node: (tag, className, text) => new Element(tag, className, text),
    icon: name => new Element('svg', 'icon-' + name),
    onAmount: label => amounts.push(label),
    remoteUI,
    onGo,
    demander: async () => true,
    api: async (route, body) => {
      calls.push({ route, body });
      if (route === 'cloud') return Response.json(state.cloud);
      if (route === 'remote') return Response.json(state.remote);
      if (route === 'downloads') return Response.json({ hasToken: state.hf });
      if (route === 'cloud/spent' && !routes[route])
        return Response.json({ reads: { today: 1, week: 2, month: 3, limitRemaining: 7 } });
      if (route === 'cloud/creations') {
        // Le serveur du contrat : l'accord exigé la première fois.
        const target = state.cloud.accounts.find(item => item.id === body.account);
        if (body.on && !target.accord && !(body.accord?.adult && body.accord?.understood))
          return Response.json({ error: 'L’accord est nécessaire' }, { status: 400 });
        Object.assign(target, { creations: body.on, accord: target.accord ?? { at: 'x', cap: body.accord.cap } });
        if (body.accord) target.cap = body.accord.cap;
        return Response.json({ accounts: state.cloud.accounts });
      }
      // (0.6.746) Les routes d'un essai : « J'ai vu », « Retrouver ».
      if (routes[route]) return routes[route](body, state);
      throw Error('route inattendue ' + route);
    },
  });
  return { ui, pages, calls, amounts, state };
}

test('la page : sans compte, la planche « aucun compte » et le montant « 0,00 $ »', async () => {
  const { ui, pages, amounts } = page({ cloud: emptyCloud() });
  await ui.load();
  assert.match(pages.home.textContent, /Aucun compte connecté/);
  assert.match(pages.home.textContent, /Ce qu’un compte apporte/);
  assert.ok(!/Dépenses/.test(pages.home.textContent), 'pas de dépenses sans compte payant');
  assert.deepEqual(amounts, ['0,00 $']);
  // Hugging Face : « Coller un jeton » ouvre sa page, le champ du jeton prêt.
  find(pages.home, 'Coller un jeton').click();
  assert.equal(ui.page(), 'account');
  assert.match(pages.account.textContent, /Hugging Face/);
  assert.ok(pages.account.all.some(item => item.attributes['aria-label'] === 'Jeton Hugging Face'));
});

test('l’interrupteur des créations ne s’allume pas sans l’accord complet', async () => {
  const cloud = emptyCloud();
  cloud.accounts[1] = account('runware', 'Runware', { connected: true });
  const { ui, pages, calls } = page({ cloud });
  await ui.load();
  assert.match(pages.home.textContent, /Vos comptes/);
  assert.match(pages.home.textContent, /Dépenses de/);
  find(pages.home, 'Réglages de Runware').click();
  await settle();
  const toggle = find(pages.account, 'Créer des images, des vidéos et des sons');
  assert.equal(toggle.attributes['aria-checked'], 'false');
  toggle.click();
  // La carte d'accord, à la place de la page ; rien n'est parti.
  assert.ok(ui.accord());
  assert.match(pages.account.textContent, /Une vidéo lancée ne peut plus être arrêtée/);
  assert.equal(calls.filter(call => call.route === 'cloud/creations').length, 0);
  const agree = () => find(pages.account, 'Activer les créations en ligne');
  assert.equal(agree().getAttribute('aria-disabled'), 'true');
  assert.match(agree().title, /18 ans.*plafond/);
  agree().click();
  assert.ok(ui.accord(), 'grisé : son clic ne fait rien');
  // Les 18 ans et les points lus, sans plafond : toujours grisé.
  const checks = pages.account.all.filter(item => item.tagName === 'INPUT');
  for (const box of checks) {
    box.checked = true;
    box.onchange();
  }
  assert.equal(agree().getAttribute('aria-disabled'), 'true');
  find(pages.account, '25 $').click();
  assert.equal(agree().getAttribute('aria-disabled'), null);
  agree().click();
  await settle();
  const sent = calls.filter(call => call.route === 'cloud/creations');
  assert.deepEqual(sent, [
    {
      route: 'cloud/creations',
      body: { account: 'runware', on: true, accord: { adult: true, understood: true, cap: 25 } },
    },
  ]);
  assert.equal(ui.accord(), null);
  assert.equal(find(pages.account, 'Créer des images, des vidéos et des sons').attributes['aria-checked'], 'true');
  // Éteint puis rallumé : l'accord est donné, il n'est plus redemandé.
  find(pages.account, 'Créer des images, des vidéos et des sons').click();
  await settle();
  find(pages.account, 'Créer des images, des vidéos et des sons').click();
  await settle();
  assert.equal(ui.accord(), null);
  assert.deepEqual(
    calls.filter(call => call.route === 'cloud/creations').map(call => call.body.on),
    [true, false, true],
  );
});

test('OpenRouter connecté dit quel compte, par l’étiquette de sa clé : la liste et sa page (lot 286)', async () => {
  const cloud = emptyCloud();
  cloud.accounts[0] = account('openrouter', 'OpenRouter', { connected: true });
  const remote = {
    ...emptyRemote(),
    connections: [
      { id: 'c1', preset: 'openrouter', name: 'OpenRouter', baseUrl: 'https://openrouter.ai/api/v1', hasKey: true },
    ],
  };
  let label = 'sk-or-v1-abc...789';
  const routes = { 'cloud/spent': () => Response.json({ reads: { label, today: 1, week: 2, month: 3 } }) };
  const { ui, pages, calls } = page({ cloud, remote, routes });
  await ui.load();
  await settle();
  assert.match(pages.home.textContent, /Compte · connecté · sk-or-v1-abc\.\.\.789/);
  ui.open('openrouter');
  await settle();
  assert.match(pages.account.textContent, /Connecté · sk-or-v1-abc\.\.\.789/);
  assert.equal(calls.filter(call => call.route === 'cloud/spent').length, 1, 'une seule lecture');
  // Une autre clé connectée : relue, jamais l'étiquette d'avant.
  label = 'sk-or-v1-def...012';
  ui.changed();
  await settle();
  assert.match(pages.account.textContent, /Connecté · sk-or-v1-def\.\.\.012/);
  assert.ok(!/abc\.\.\.789/.test(pages.account.textContent));
});

test('la page d’OpenRouter : ses dépenses, ce que dit OpenRouter à part, « Vos données »', async () => {
  const cloud = emptyCloud();
  cloud.accounts[0] = account('openrouter', 'OpenRouter', {
    connected: true,
    spent: { today: 0.5, week: 0.5, month: 0.5, ever: 0.5 },
    spentLabel: { today: '0,50 $', week: '0,50 $', month: '0,50 $' },
  });
  const remote = {
    ...emptyRemote(),
    connections: [
      { id: 'c1', preset: 'openrouter', name: 'OpenRouter', baseUrl: 'https://openrouter.ai/api/v1', hasKey: true },
    ],
  };
  const { ui, pages, calls } = page({ cloud, remote });
  await ui.load();
  ui.open('openrouter');
  await settle();
  const text = pages.account.textContent;
  assert.match(text, /Ce mois-ci\s*0,50 \$/);
  assert.match(text, /Sans plafond/);
  assert.match(text, /Selon OpenRouter, chat compris/);
  assert.match(text, /mois 3,00 \$/);
  assert.match(text, /Refuser que les fabricants apprennent de vos images/);
  assert.match(text, /Apparaître dans les classements publics d’OpenRouter/);
  assert.equal(calls.filter(call => call.route === 'cloud/spent').length, 1, 'lu une fois');
  const refuse = find(pages.account, 'Refuser que les fabricants apprennent de vos images');
  assert.equal(refuse.attributes['aria-checked'], 'true', 'refusé par défaut');
});

test('la page d’un compte prend la fiche de Moodix AI par son nom, jamais par son rang (0.6.730)', async () => {
  const said = [],
    gone = [];
  // Les fiches de remote-llm-ui.mjs, dans un autre ordre qu'avant : un service d'abord, un titre au milieu.
  const fiche = (name, label) => {
    const row = new Element('div', 'llm-row'),
      pick = new Element('button', 'llm-pick'),
      actions = new Element('div', 'provider-actions'),
      leave = new Element('button', 'text-button', label);
    row.dataset.account = name;
    pick.onclick = () => said.push('choisi ' + name);
    leave.onclick = () => said.push(label + ' ' + name);
    actions.append(leave);
    row.append(pick, actions);
    return row;
  };
  const service = () => {
    const row = new Element('div', 'llm-row is-api');
    row.dataset.account = 'service:s1';
    for (const name of ['llm-pick', 'llm-edit', 'llm-remove']) row.append(new Element('button', name));
    return row;
  };
  const remoteUI = {
    rows: () => [
      service(),
      new Element('p', 'llm-group', 'Autres services'),
      fiche('openrouter', 'Se déconnecter'),
      fiche('claude', 'Changer la clé'),
      fiche('chatgpt', 'Se déconnecter'),
    ],
    openService: id => (said.push('éditeur ' + id), true),
  };
  const remote = {
    ...emptyRemote(),
    connections: [
      { id: 'c1', preset: 'claude', name: 'Claude', baseUrl: 'https://api.anthropic.com/v1', hasKey: true },
      { id: 's1', preset: 'mistral', name: 'Mistral', baseUrl: 'https://api.mistral.ai/v1', model: 'm', hasKey: true },
    ],
  };
  const { ui, pages } = page({ cloud: emptyCloud(), remote, remoteUI, onGo: tab => gone.push(tab) });
  await ui.load();
  await ui.open('claude');
  find(pages.account, 'Changer la clé').click();
  find(pages.account, 'Choisir').click();
  assert.deepEqual(said, ['Changer la clé claude', 'choisi claude']);
  await ui.open('service:s1');
  find(pages.account, 'Modifier').click();
  assert.deepEqual(gone, ['ai'], 'vers Moodix AI…');
  assert.equal(said.at(-1), 'éditeur s1', '…l’éditeur de ce service ouvert dans sa sous-page');
});

test('(0.6.791) les pages de Cloud sont les siennes : « ‹ Cloud », tout ce qui s’ajoute', async () => {
  const cloud = emptyCloud();
  cloud.accounts[0] = account('openrouter', 'OpenRouter', { connected: true });
  const remote = {
    ...emptyRemote(),
    connections: [{ id: 'o1', preset: 'openrouter', name: 'OpenRouter', baseUrl: 'https://openrouter.ai/api/v1' }],
  };
  const { ui, pages } = page({ cloud, remote });
  await ui.load();
  const back = box => box.all.find(item => item.classList.contains('settings-back'));
  // « Ajouter un compte » : tout ce qui s'ajoute, « ‹ Cloud », que le cadre des Paramètres mène (data-settings-back).
  // Plus d'origine « Moodix AI » (0.6.790) : les comptes de chat ont leur page dans Moodix AI, Cloud n'y mène plus.
  ui.go('add', { name: 'Ajouter un LLM', back: () => assert.fail('Cloud ne ramène dans aucun autre onglet') });
  for (const offered of [/ChatGPT/, /Claude/, /Runware/, /Hugging Face/, /Mistral, OpenAI, Groq/])
    assert.match(pages.add.textContent, offered);
  assert.equal(back(pages.add).attributes['aria-label'], 'Revenir à Cloud');
  assert.match(back(pages.add).textContent, /Cloud/);
  assert.equal('settingsBack' in back(pages.add).dataset, true);
  // La page d'un compte : « ‹ Cloud » aussi, le compte montré dit (app.js : l'adresse d'un service ouverte d'ici).
  await ui.open('openrouter', false, { name: 'Moodix AI', back: () => assert.fail('pas d’autre onglet') });
  assert.deepEqual([ui.page(), ui.current()], ['account', 'openrouter']);
  assert.equal(back(pages.account).attributes['aria-label'], 'Revenir à Cloud');
  assert.equal('settingsBack' in back(pages.account).dataset, true);
  ui.go('');
  assert.deepEqual([ui.page(), ui.current()], ['', '']);
});

// ------------------------------------------------------------------ finitions du cloud (0.6.746)
const lineOf = (root, seen) => root.all.find(item => item.dataset?.seen === seen) ?? null;

test('(D-1) le registre mis de côté : une ligne dans Cloud, « J’ai vu », et la ligne part', async () => {
  // Sans compte connecté : le refus (409) renvoie ici, la ligne doit y être quand même.
  const cloud = emptyCloud();
  cloud.setAside = {
    file: 'cloud-spending.bad-2026-12-05.json',
    at: '2026-12-05T10:00:00Z',
    said:
      'Le registre des dépenses en ligne ne se lisait plus : il est gardé de côté (data/cloud-spending.bad-2026-12-05' +
      '.json). Les créations en ligne attendent que vous l’ayez vu, dans Paramètres › Cloud.',
  };
  const { ui, pages, calls } = page({
    cloud,
    routes: {
      'cloud/spending/seen': (body, state) => {
        delete state.cloud.setAside;
        return Response.json(state.cloud);
      },
    },
  });
  await ui.load();
  const line = lineOf(pages.home, 'set-aside');
  assert.ok(line, 'la ligne du registre mis de côté');
  assert.match(pages.home.textContent, /À voir/);
  assert.match(line.textContent, /Registre des dépenses mis de côté/);
  // Sa phrase entière dans sa bulle (le nom du fichier gardé compris).
  assert.equal(line.title, cloud.setAside.said);
  find(line, 'J’ai vu').click();
  await settle();
  await settle();
  assert.deepEqual(calls.find(call => call.route === 'cloud/spending/seen').body, {});
  assert.equal(lineOf(pages.home, 'set-aside'), null);
  assert.ok(!/À voir/.test(pages.home.textContent));
});

test('(D-2) une création perdue de vue : sa phrase, « Retrouver » (dit sur sa ligne), « J’ai vu »', async () => {
  const cloud = emptyCloud();
  cloud.accounts[0] = account('openrouter', 'OpenRouter', { connected: true });
  const said = 'Une vidéo demandée en ligne était en cours quand Moodix s’est arrêté : elle a pu être payée.',
    lost = id => ({
      id,
      at: '2026-12-05T10:00:00Z',
      account: 'openrouter',
      accountName: 'OpenRouter',
      model: 'Seedance 2.0 Mini',
      media: 'video',
      price: '0,38 $',
      said,
    });
  cloud.lost = [lost('l1'), lost('l2')];
  const running = { state: 'running', said: 'Encore en cours chez OpenRouter (40 %) : réessayez plus tard.' },
    made = { state: 'done', said: 'Retrouvée : prise 3, dans les Archives.', take: 3 };
  const { ui, pages, calls } = page({
    cloud,
    routes: {
      'cloud/lost/find': (body, state) => {
        if (body.id === 'l1') return Response.json({ found: running, ...state.cloud });
        state.cloud.lost = state.cloud.lost.filter(item => item.id !== body.id);
        return Response.json({ found: made, ...state.cloud });
      },
      'cloud/lost/seen': (body, state) => {
        state.cloud.lost = state.cloud.lost.filter(item => item.id !== body.id);
        return Response.json(state.cloud);
      },
    },
  });
  await ui.load();
  const first = lineOf(pages.home, 'l1');
  assert.ok(first, 'la ligne de la création perdue de vue');
  assert.match(first.textContent, /Une vidéo demandée en ligne était en cours quand Moodix s’est arrêté : elle a pu être payée\./);
  assert.match(first.textContent, /Seedance 2\.0 Mini · OpenRouter · 0,38 \$/);
  assert.ok(find(first, 'Retrouver') && find(first, 'J’ai vu'));
  // « Retrouver » : où elle en est, sur sa ligne ; rien d'autre ne part.
  find(first, 'Retrouver').click();
  await settle();
  const asked = calls.filter(call => call.route.startsWith('cloud/lost')).map(call => [call.route, call.body]);
  assert.deepEqual(asked, [['cloud/lost/find', { id: 'l1' }]]);
  assert.match(lineOf(pages.home, 'l1').textContent, /Encore en cours chez OpenRouter \(40 %\)/);
  // Retrouvée : la ligne dit où est la prise, sans bouton.
  find(lineOf(pages.home, 'l2'), 'Retrouver').click();
  await settle();
  const done = lineOf(pages.home, 'l2');
  assert.match(done.textContent, /Retrouvée : prise 3, dans les Archives\./);
  assert.equal(find(done, 'Retrouver'), undefined);
  // « J'ai vu » : la ligne part.
  find(lineOf(pages.home, 'l1'), 'J’ai vu').click();
  await settle();
  await settle();
  assert.ok(calls.some(call => call.route === 'cloud/lost/seen' && call.body.id === 'l1'));
  assert.equal(lineOf(pages.home, 'l1'), null);
});

// ------------------------------------------------------------------ amené d'un autre onglet (0.6.784)
test('(0.6.784) amené depuis Modèles : la liste, la raison dite, la ligne du compte en surbrillance, une fois', async t => {
  // (Retour du 05/12 : le jeton de Hugging Face n'est demandé que par le téléchargement qui en a besoin, et « Modèles
  // cloud » sans compte qui crée mène ici.) Ce qu'il faut du document pour cet essai seul : ses boutons, sa ligne.
  let focused = null;
  Object.assign(Element.prototype, {
    querySelectorAll(selector) {
      return selector === 'button' ? this.all.filter(item => item.tagName === 'BUTTON') : [];
    },
    closest(selector) {
      for (let at = this; at; at = at.parent) if (at.classList.contains(selector.slice(1))) return at;
      return null;
    },
    focus() {
      focused = this;
    },
  });
  t.after(() => {
    for (const name of ['querySelectorAll', 'closest', 'focus']) delete Element.prototype[name];
  });
  const lit = root => root.all.filter(item => item.dataset.lit === 'true'),
    note = root => root.querySelector('.cloud-lit-note'),
    why = 'LTX 2.5 se télécharge avec votre jeton Hugging Face.';

  // Sans aucun compte : la liste (jamais la page de Hugging Face, où l'on n'est pas passé), sa ligne en surbrillance.
  const none = page({ cloud: emptyCloud() });
  await none.ui.light('huggingface', why);
  await settle();
  assert.equal(none.ui.page(), '');
  assert.deepEqual([note(none.pages.home).text, note(none.pages.home).attributes.role], [why, 'status']);
  assert.equal(lit(none.pages.home).length, 1);
  const [row] = lit(none.pages.home);
  assert.ok(row.classList.contains('cloud-row') && /Hugging Face/.test(row.textContent), row.textContent);
  // Le focus sur son action, « Coller un jeton », qui ouvre sa page : la raison est alors entendue.
  assert.deepEqual([focused?.text, row.all.includes(focused)], ['Coller un jeton', true]);
  focused.click();
  assert.equal(none.ui.page(), 'account');
  none.ui.go('');
  assert.deepEqual([note(none.pages.home), lit(none.pages.home)], [null, []]);

  // D'autres comptes connectés (Hugging Face serait sous « Ajouter un compte ») : sa ligne est amenée dans la liste.
  const cloud = emptyCloud();
  cloud.accounts[0] = account('openrouter', 'OpenRouter', { connected: true });
  const some = page({ cloud });
  await some.ui.light('huggingface', why);
  await settle();
  assert.equal(some.ui.page(), '');
  assert.deepEqual(
    lit(some.pages.home).map(item => [item.classList.contains('cloud-row'), /Hugging Face/.test(item.textContent)]),
    [[true, true]],
  );
  assert.equal(focused.text, 'Coller un jeton');
  // L'onglet montré de nouveau (`load`, à chaque fois qu'il se montre) : dit une fois, pas deux.
  await some.ui.load();
  assert.deepEqual([note(some.pages.home), lit(some.pages.home)], [null, []]);

  // « Modèles cloud » sans compte qui crée : la raison, et « Ajouter un compte » en surbrillance, le focus dessus.
  const account2 = 'Les modèles en ligne demandent un compte qui crée : OpenRouter ou Runware.';
  await some.ui.light('add', account2);
  await settle();
  assert.equal(note(some.pages.home).text, account2);
  assert.deepEqual(lit(some.pages.home).map(item => [item.tagName, item.dataset.opens]), [['BUTTON', 'add']]);
  assert.equal(focused.dataset.opens, 'add');
  // Sans aucun compte, rien à mettre en surbrillance : la raison, au-dessus de ce qu'un compte apporte.
  await none.ui.light('add', account2);
  assert.equal(note(none.pages.home).text, account2);
  assert.match(none.pages.home.textContent, /Aucun compte connecté/);
});

test('(21/12) Exa : coller une clé facultative, la voir enregistrée, la retirer ; jamais rendue', async () => {
  let gardee = false;
  const routes = {
    'web/exa': () => Response.json({ hasKey: gardee }),
    'web/exa/cle': body => {
      gardee = Boolean(body.key);
      return Response.json({ hasKey: gardee });
    },
  };
  const { ui, pages, calls } = page({ cloud: emptyCloud(), routes });
  await ui.load();
  assert.ok(accountsOf({ cloud: emptyCloud(), exa: true }).mine.some(item => item.id === 'exa' && item.state === 'Clé · enregistrée'));
  const coller = pages.home.all.find(item => item.dataset?.opens === 'exa');
  assert.equal(coller.text, 'Coller une clé');
  coller.click();
  assert.equal(ui.page(), 'account');
  assert.match(pages.account.textContent, /La recherche web, sans la limite partagée/);
  const champ = pages.account.all.find(item => item.attributes['aria-label'] === 'Clé d’API Exa');
  assert.equal(champ.type, 'password');
  const lien = pages.account.all.find(item => item.tagName === 'A' && item.text === 'Créer une clé');
  assert.equal(lien.href, 'https://dashboard.exa.ai/api-keys');
  assert.equal(lien.title, 'Exa › API keys : gratuit, sans moyen de paiement');
  champ.value = ' exa-cle ';
  find(pages.account, 'Enregistrer').click();
  await settle();
  assert.deepEqual(calls.filter(call => call.route === 'web/exa/cle').map(call => call.body), [{ key: 'exa-cle' }]);
  assert.match(pages.account.textContent, /Clé · enregistrée/);
  assert.ok(!pages.account.textContent.includes('exa-cle'), 'la clé n’est jamais montrée');
  find(pages.account, 'Se déconnecter').click();
  await settle();
  assert.deepEqual(calls.filter(call => call.route === 'web/exa/cle').at(-1).body, { key: '' });
  assert.equal(gardee, false);
});
