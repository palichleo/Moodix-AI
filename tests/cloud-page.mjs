import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { setupGenerationRuntime } from '../public/generation-runtime.mjs';

/**
 * (0.6.677, cloud-moteur, étape 8) Dans le chat, la proposition d'une création CLOUD : sa fenêtre dit CLOUD, le
 * modèle, le compte, le prix, et attend « Payer et créer ». Jamais de départ tout seul (pas de compte à rebours, pas
 * de « Toujours autoriser »), et l'accord de cette demande à ce prix ne part qu'avec le clic.
 */
class Element {
  constructor(tag = 'div', className = '', text = '') {
    Object.assign(this, { tagName: tag, className, textContent: text, children: [], hidden: false, disabled: false });
    this.style = { setProperty() {} };
    this.classList = { add() {}, remove() {} };
  }
  append(...children) {
    this.children.push(...children);
  }
  replaceChildren(...children) {
    this.children = children;
  }
  setAttribute() {}
  showModal() {
    this.open = true;
  }
  close() {
    this.open = false;
  }
  addEventListener(name, fn) {
    (this.events ??= {})[name] = fn;
  }
  removeEventListener(name) {
    delete (this.events ??= {})[name];
  }
}

test('la fenêtre d’une création CLOUD : prix, compte, accord au clic seulement', async () => {
  const html = await readFile(new URL('../public/index.html', import.meta.url), 'utf8');
  const nodes = new Map([...html.matchAll(/id="([^"]+)"/g)].map(match => [match[1], new Element()]));
  const previous = globalThis.document;
  globalThis.document = { getElementById: id => nodes.get(id), querySelector: () => new Element() };
  const calls = [];
  try {
    const ui = setupGenerationRuntime({
      api: async (route, body) => {
        calls.push({ route, body });
        if (route === 'tools/execute') return Response.json({ id: 'job', state: 'error', error: 'refusé' });
        if (route === 'tools/cancel') return Response.json({});
        throw Error('route inattendue ' + route);
      },
      state: { conversationId: 'c' },
      node: (tag, className, text) => new Element(tag, className, text),
      notice: () => {},
      // Un compte à rebours court : une vidéo locale partirait seule ; une création CLOUD, jamais.
      confirmDelay: 30,
    });
    const request = {
      requestId: 'r1',
      approvalToken: 'a1',
      mediaType: 'video',
      autoAllow: false,
      workflowName: 'Seedance 2.0 Mini',
      args: { prompt: 'A red fox runs through snow.', duration: 5 },
      plan: { prompt: 'A red fox runs through snow.', references: [] },
      notes: ['Seedance 2.0 Mini ne fait pas 20 s : la proposition est de 15 s.'],
      cloud: {
        where: 'CLOUD',
        model: 'Seedance 2.0 Mini',
        accountName: 'OpenRouter',
        price: 0.378,
        priceLabel: '≈ 0,38 $ les 5 s',
        limits: ['Une vidéo lancée ne peut plus être arrêtée : elle sera payée.'],
        agreement: { token: 'accord', usd: 0.378 },
      },
    };
    const result = ui.requestTool(request, new AbortController().signal, () => {});
    await new Promise(resolve => setTimeout(resolve, 120));
    assert.equal(calls.length, 0, 'rien ne part tout seul');
    assert.equal(nodes.get('tool-title').textContent, 'Création CLOUD · Confirmer ?');
    assert.equal(nodes.get('tool-name').textContent, 'Seedance 2.0 Mini · CLOUD · OpenRouter · ≈ 0,38 $ les 5 s');
    assert.equal(nodes.get('tool-once').textContent, 'Payer et créer · ≈ 0,38 $ les 5 s');
    assert.equal(nodes.get('tool-always').hidden, true);
    assert.match(nodes.get('tool-arguments').textContent, /Prix : ≈ 0,38 \$ les 5 s, payé par votre compte OpenRouter/);
    assert.match(nodes.get('tool-arguments').textContent, /ne peut plus être arrêtée/);
    assert.match(nodes.get('tool-arguments').textContent, /ne fait pas 20 s/);
    nodes.get('tool-once').onclick();
    await result;
    const execute = calls.find(call => call.route === 'tools/execute');
    assert.equal(execute.body.permission, 'once');
    assert.equal(execute.body.approvalToken, 'a1');
    assert.deepEqual(execute.body.cloudAgreement, { token: 'accord', usd: 0.378 });
  } finally {
    globalThis.document = previous;
  }
});

test('une image CLOUD, « confirmée » (chat) ou par « Générer » (Studio) : toujours la fenêtre du prix', async () => {
  const html = await readFile(new URL('../public/index.html', import.meta.url), 'utf8');
  for (const options of [{ confirmed: true }, { approve: async () => 'once' }]) {
    const nodes = new Map([...html.matchAll(/id="([^"]+)"/g)].map(match => [match[1], new Element()]));
    const previous = globalThis.document;
    globalThis.document = { getElementById: id => nodes.get(id), querySelector: () => new Element() };
    const calls = [];
    let approved = 0;
    try {
      const ui = setupGenerationRuntime({
        api: async (route, body) => {
          calls.push({ route, body });
          if (route === 'tools/execute') return Response.json({ id: 'job', state: 'error', error: 'refusé' });
          return Response.json({});
        },
        state: { conversationId: 'c' },
        node: (tag, className, text) => new Element(tag, className, text),
        notice: () => {},
        confirmDelay: 30,
      });
      const request = {
        requestId: 'r2',
        approvalToken: 'a2',
        autoAllow: false,
        workflowName: 'Seedream 5.5',
        args: { prompt: 'A red fox.' },
        cloud: { accountName: 'OpenRouter', priceLabel: '≈ 0,02 $ l’image', agreement: { token: 'accord', usd: 0.02 } },
      };
      const asked = options.approve ? { approve: async () => (approved++, 'once') } : options;
      const result = ui.requestTool(request, new AbortController().signal, () => {}, () => {}, asked);
      await new Promise(resolve => setTimeout(resolve, 80));
      assert.equal(calls.length, 0, 'rien ne part sans la fenêtre');
      assert.equal(nodes.get('tool-once').textContent, 'Payer et créer · ≈ 0,02 $ l’image');
      nodes.get('tool-once').onclick();
      await result;
      const execute = calls.find(call => call.route === 'tools/execute');
      assert.equal(execute.body.approvalToken, 'a2');
      assert.deepEqual(execute.body.cloudAgreement, { token: 'accord', usd: 0.02 });
      assert.equal(approved, 0, 'le « Générer » du Studio ne vaut pas l’accord');
    } finally {
      globalThis.document = previous;
    }
  }
});
