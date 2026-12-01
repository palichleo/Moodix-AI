import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';

const read = name => readFile(new URL('../public/' + name, import.meta.url), 'utf8');

/** The guard run in a page of its own: what it hears, what it keeps, whether it loaded the page again. */
async function page({ kept = null, storage = true } = {}) {
  const heard = [],
    store = new Map(kept === null ? [] : [['moodix-boot-retry', kept]]),
    notice = { hidden: true },
    words = { textContent: '' },
    state = { reloads: 0, notice, words, store };
  runInNewContext(await read('boot-guard.js'), {
    addEventListener: (type, listener, capture) => heard.push([type, listener, capture]),
    sessionStorage: storage
      ? { getItem: key => store.get(key) ?? null, setItem: (key, value) => store.set(key, value) }
      : {
          getItem() {
            throw new Error('refusé');
          },
          setItem() {
            throw new Error('refusé');
          },
        },
    location: { reload: () => state.reloads++ },
    document: { getElementById: id => ({ notice, 'notice-text': words })[id] ?? null },
  });
  assert.deepEqual(heard.map(([type, , capture]) => [type, capture]), [['error', true]]);
  state.fail = target => heard[0][1]({ target });
  return state;
}

test('(0.6.565) a file of the program that does not come: the page loads again once, a second failure is said', async () => {
  const module = { tagName: 'SCRIPT', type: 'module' };
  // A first failure: marked, and the page loaded again; nothing said.
  const first = await page();
  first.fail(module);
  assert.deepEqual([first.reloads, first.store.get('moodix-boot-retry'), first.notice.hidden], [1, '1', true]);
  // Heard once: the files that fail with it do not load the page again and again.
  first.fail(module);
  assert.equal(first.reloads, 1);
  // The page loaded again by it, a file fails again: said, no third loading.
  const second = await page({ kept: '1' });
  second.fail(module);
  assert.deepEqual([second.reloads, second.notice.hidden, second.words.textContent], [
    0,
    false,
    'Moodix n’a pas pu se charger. Rechargez la page (F5).',
  ]);
  // Anything else that fails (a picture, a style, a script of another kind) is not its business.
  const other = await page();
  for (const target of [{ tagName: 'IMG' }, { tagName: 'LINK' }, { tagName: 'SCRIPT', type: '' }, null]) other.fail(target);
  assert.deepEqual([other.reloads, other.store.size], [0, 0]);
  // Without storage, a first failure cannot be told from a second one: said, never loaded in a loop.
  const blind = await page({ storage: false });
  blind.fail(module);
  assert.deepEqual([blind.reloads, blind.notice.hidden], [0, false]);
});

test('(0.6.565) the guard is read before the program, served by the server, and its mark goes once the page has started', async () => {
  const html = await read('index.html'),
    app = (await read('app.js')).replace(/\r\n/g, '\n'),
    server = await readFile(new URL('../server.mjs', import.meta.url), 'utf8');
  assert.match(html, /<script src="\/boot-guard\.js"><\/script><script type="module" src="\/app\.js">/);
  assert.match(server, /\['\/boot-guard\.js', \['boot-guard\.js', 'text\/javascript; charset=utf-8'\]\],/);
  // The page says it is ready once its first screens are read (the window of Moodix keeps its screen of launch until
  // then), whatever happens: a start that fails, a Studio that cannot be read, six seconds gone.
  assert.match(app, /function screensReady\(\) \{\n {2}document\.documentElement\.dataset\.ready = 'true';[^}]*sessionStorage\.removeItem\('moodix-boot-retry'\);/);
  assert.match(app, /\n {2}void firstScreens\(\);\n\} catch \(error\) \{[^}]*\n {2}screensReady\(\);\n\}/);
  assert.match(app, /await Promise\.race\(\[[\s\S]*?within\(6000\),\n {4}\]\);\n {2}\} catch \{[^}]*\} finally \{\n {4}screensReady\(\);/);
});
