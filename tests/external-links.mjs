import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { externalHref, setupExternalLinks } from '../public/external-links.mjs';
import { createApplication } from '../server.mjs';

/**
 * (0.6.783, retour du 05/12 : « Lire la licence ne fait rien ») Dans la fenêtre de Moodix, un lien `target="_blank"`
 * n'ouvrait rien : la vue de la page n'a pas de gestionnaire de nouvelle fenêtre et wry répond « traité » à chaque
 * demande. La page demande donc au serveur d'ouvrir le navigateur du système ; dans un navigateur, rien ne change.
 */
const link = (href, target = '_blank') => {
  const a = { href, target, getAttribute: () => href };
  a.closest = selector => (selector === 'a[href]' ? a : null);
  return a;
};
const inside = a => ({ closest: selector => a.closest(selector) });
const root = () => {
  const listeners = {};
  return {
    addEventListener: (type, handler) => (listeners[type] = handler),
    fire(type, target, extra = {}) {
      const event = {
        type,
        target,
        defaultPrevented: false,
        button: 0,
        preventDefault() {
          this.defaultPrevented = true;
        },
        ...extra,
      };
      listeners[type](event);
      return event;
    },
  };
};
const settled = () => new Promise(resolve => setTimeout(resolve, 0));

test('un lien qui quitte Moodix : http ou https, target="_blank", lui ou ce qu’il contient', () => {
  const licence = link('https://huggingface.co/Lightricks/LTX-2.5/blob/main/LICENSE');
  assert.equal(externalHref(licence), licence.href);
  assert.equal(externalHref(inside(licence)), licence.href);
  assert.equal(externalHref(link('https://example.org/', '')), '');
  assert.equal(externalHref(link('file:///C:/Windows/notepad.exe')), '');
  assert.equal(externalHref(link('javascript:alert(1)')), '');
  assert.equal(externalHref({ closest: () => null }), '');
  assert.equal(externalHref(null), '');
});

test('dans la fenêtre de Moodix, le clic sur « Lire » demande au serveur d’ouvrir le navigateur', async () => {
  const page = root(),
    opened = [],
    said = [];
  setupExternalLinks({
    root: page,
    inWindow: () => true,
    open: async href => opened.push(href),
    failed: message => said.push(message),
  });
  const licence = link('https://www.apache.org/licenses/LICENSE-2.0');
  const click = page.fire('click', inside(licence));
  await settled();
  assert.equal(click.defaultPrevented, true);
  assert.deepEqual(opened, [licence.href]);
  // Le bouton du milieu demande un onglet lui aussi ; le bouton droit (son menu) ne demande rien.
  assert.equal(page.fire('auxclick', licence, { button: 1 }).defaultPrevented, true);
  assert.equal(page.fire('auxclick', licence, { button: 2 }).defaultPrevented, false);
  await settled();
  assert.deepEqual(opened, [licence.href, licence.href]);
  // Un lien de la page elle-même, un clic déjà traité par un autre : laissés.
  assert.equal(page.fire('click', link('https://example.org/', '')).defaultPrevented, false);
  page.fire('click', licence, { defaultPrevented: true });
  await settled();
  assert.equal(opened.length, 2);
  assert.deepEqual(said, []);
});

test('dans un navigateur, le lien s’ouvre comme avant ; un navigateur introuvable est dit', async () => {
  const page = root(),
    opened = [];
  setupExternalLinks({ root: page, inWindow: () => false, open: async href => opened.push(href) });
  const licence = link('https://www.apache.org/licenses/LICENSE-2.0');
  assert.equal(page.fire('click', licence).defaultPrevented, false);
  await settled();
  assert.deepEqual(opened, []);

  const window = root(),
    said = [];
  setupExternalLinks({
    root: window,
    inWindow: () => true,
    open: async () => {
      throw new Error('refusé');
    },
    failed: message => said.push(message),
  });
  window.fire('click', licence);
  await settled();
  assert.equal(said.length, 1);
  assert.match(said[0], /Ce lien ne s’ouvre pas : refusé/);
  assert.match(said[0], /apache\.org/);
});

test('POST /api/links/open : une adresse du web seulement, ouverte par le navigateur du système', async t => {
  const data = await mkdtemp(join(tmpdir(), 'moodix-links-'));
  t.after(() => rm(data, { recursive: true, force: true }));
  await mkdir(join(data, 'output'));
  const opened = [];
  const app = await createApplication({
    port: 0,
    dataDir: data,
    outputDir: join(data, 'output'),
    openUrl: url => opened.push(url),
  });
  t.after(() => app.close());
  const boot = await (await fetch(app.url + '/api/bootstrap')).json();
  const post = (body, token = boot.token) =>
    fetch(app.url + '/api/links/open', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  const licence = 'https://huggingface.co/Lightricks/LTX-2.5/blob/main/LICENSE';
  const done = await post({ url: licence });
  assert.equal(done.status, 200, await done.clone().text());
  assert.deepEqual(await done.json(), { opened: licence });
  assert.deepEqual(opened, [licence]);
  for (const url of [
    'file:///C:/Windows/System32/calc.exe',
    'C:\\Windows\\System32\\calc.exe',
    'javascript:alert(1)',
    'ms-settings:privacy',
    'https://user:secret@example.org/',
    'https://example.org/' + 'a'.repeat(2100),
    '',
    42,
    undefined,
  ]) {
    const refused = await post({ url });
    assert.equal(refused.status, 400, String(url).slice(0, 60));
  }
  // Sans la clé de la page, rien ne s'ouvre.
  assert.equal((await post({ url: licence }, 'faux')).status, 401);
  assert.deepEqual(opened, [licence]);
});

test('la page est servie avec son module, et tous ses liens passent par lui', async () => {
  const read = name => readFile(new URL('../' + name, import.meta.url), 'utf8');
  const [server, app] = await Promise.all([read('server.mjs'), read('public/app.js')]);
  assert.ok(server.includes("['/external-links.mjs', ['external-links.mjs'"));
  assert.match(app, /import \{ setupExternalLinks \} from '\.\/external-links\.mjs';/);
  assert.match(app, /setupExternalLinks\(\{/);
  // La fenêtre se reconnaît à `data-fenetre`, posé par elle (desktop/src/main.rs), jamais par la page.
  assert.match(app, /inWindow: \(\) => Boolean\(document\.documentElement\.dataset\.fenetre\)/);
});
