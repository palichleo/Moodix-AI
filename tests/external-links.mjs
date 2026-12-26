import test from 'node:test';
import assert from 'node:assert/strict';
import { externalHref, setupExternalLinks } from '../public/external-links.mjs';

/**
 * (0.6.783, retour du 05/12 : « Lire la licence ne fait rien ») Dans la fenêtre d'Axolithe, un lien `target="_blank"`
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

test('un lien qui quitte Axolithe : http ou https, target="_blank", lui ou ce qu’il contient', () => {
  const licence = link('https://huggingface.co/Lightricks/LTX-2.5/blob/main/LICENSE');
  assert.equal(externalHref(licence), licence.href);
  assert.equal(externalHref(inside(licence)), licence.href);
  assert.equal(externalHref(link('https://example.org/', '')), '');
  assert.equal(externalHref(link('file:///C:/Windows/notepad.exe')), '');
  assert.equal(externalHref(link('javascript:alert(1)')), '');
  assert.equal(externalHref({ closest: () => null }), '');
  assert.equal(externalHref(null), '');
});

test('dans la fenêtre d’Axolithe, le clic sur « Lire » demande au serveur d’ouvrir le navigateur', async () => {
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
