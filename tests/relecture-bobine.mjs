import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Distribution } from '../lib/distribution.mjs';
import { CAST_LIMITS, recastTodo } from '../public/distribution-model.mjs';
import { setupDistribution } from '../public/distribution.mjs';

// (Relecture du 06/12, claude_design/relecture/RELECTURE-BOBINE.md) Ce que la relecture de la Distribution, de la voix
// et de la conversation du Studio a trouvé et prouvé : un test par défaut.
const C = '11111111-1111-4111-8111-111111111111',
  id = n => `${String(n).padStart(8, '0')}-0000-4000-8000-000000000000`,
  take = n => ({ conversationId: C, runId: id(n), output: 0 }),
  folder = () => mkdtemp(join(tmpdir(), 'relecture-'));

test('(relecture D1) a deleted project gives all its members to « Sans projet », none lost past the limit', async t => {
  const dir = await folder();
  t.after(() => rm(dir, { recursive: true, force: true }));
  const cast = new Distribution({ dir }),
    project = '33333333-3333-4333-8333-333333333333';
  for (let n = 0; n < 50; n++) await cast.save('inbox', { name: 'Gardé ' + n });
  for (let n = 0; n < 20; n++) await cast.save(project, { name: 'Venu ' + n, always: 'line ' + n });
  await cast.moveProject(project, 'inbox');
  const names = (await cast.read('inbox')).members.map(member => member.name);
  assert.equal(names.length, 70, 'the 20 members of the deleted project are all in « Sans projet »');
  assert.ok(names.includes('Venu 19'));
  // Past the limit, a new member is refused as before; a member that is there is still changed.
  await assert.rejects(cast.save('inbox', { name: 'Encore un' }), error => error.status === 400);
  const one = (await cast.read('inbox')).members.find(member => member.name === 'Venu 3');
  assert.equal((await cast.save('inbox', { ...one, always: 'changed' })).always, 'changed');
  assert.equal(CAST_LIMITS.members, 60);
});

test('(relecture D2, not changed) a subject put by hand that is also the picture of a member goes with it', () => {
  // Kept as it is (a choice for Léo): the Distribution cannot tell it from the picture it gave.
  const mia = { id: id(1), kind: 'character', name: 'Mia', aliases: [], always: '', pictures: [take(7)] };
  let todo = recastTodo({ prompt: 'A quiet harbour', subjects: [take(7)] }, [mia]);
  assert.deepEqual(todo.subjects, [take(7)]);
  todo = recastTodo({ ...todo, prompt: 'Mia in the harbour' }, [mia]);
  todo = recastTodo({ ...todo, prompt: 'A quiet harbour' }, [mia]);
  assert.equal(todo.subjects, undefined);
});

// La fiche de la Distribution (public/distribution.mjs), sur une page simulée, le vrai lib/distribution.mjs derrière.
class Element {
  constructor(document, tag = '', className = '', text = '') {
    Object.assign(this, { document, tag, className, children: [], parent: null, dataset: {}, attributes: {} });
    this.style = {};
    Object.assign(this, { hidden: false, value: '', title: '', own: text ?? '', open: false });
    this.classList = {
      add: name => !this.classList.contains(name) && (this.className = (this.className + ' ' + name).trim()),
      remove: name => (this.className = String(this.className).split(' ').filter(item => item !== name).join(' ')),
      toggle: (name, on) => (on ? this.classList.add(name) : this.classList.remove(name)),
      contains: name => String(this.className).split(' ').includes(name),
    };
  }
  get textContent() {
    return this.own + this.children.map(child => child.textContent).join('');
  }
  set textContent(value) {
    this.children = [];
    this.own = String(value ?? '');
  }
  get lastChild() {
    return this.children.at(-1) ?? null;
  }
  get ownerDocument() {
    return this.document;
  }
  get isConnected() {
    let item = this;
    while (item.parent) item = item.parent;
    return item === this.document.body;
  }
  append(...nodes) {
    for (const child of nodes) {
      child.parent?.children.splice(child.parent.children.indexOf(child), 1);
      child.parent = this;
      this.children.push(child);
    }
  }
  replaceChildren(...nodes) {
    for (const child of this.children) child.parent = null;
    this.children = [];
    this.append(...nodes);
  }
  replaceWith(other) {
    const at = this.parent.children.indexOf(this);
    other.parent?.children.splice(other.parent.children.indexOf(other), 1);
    other.parent = this.parent;
    this.parent.children[at] = other;
    this.parent = null;
  }
  before(other) {
    const at = this.parent.children.indexOf(this);
    other.parent = this.parent;
    this.parent.children.splice(at, 0, other);
  }
  remove() {
    this.parent?.children.splice(this.parent.children.indexOf(this), 1);
    this.parent = null;
  }
  contains(other) {
    for (let item = other; item; item = item.parent) if (item === this) return true;
    return false;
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
  matches(selector) {
    return selector === ':popover-open' ? this.open : false;
  }
  showPopover() {
    this.open = true;
  }
  hidePopover() {
    this.open = false;
  }
  getBoundingClientRect() {
    const { left = 900, top = 200, width = 100, height = 100 } = this.box ?? {};
    return { left, top, width, height, right: left + width, bottom: top + height };
  }
  focus() {
    this.document.activeElement = this;
  }
  select() {}
  click() {
    this.onclick?.({ currentTarget: this });
  }
  addEventListener() {}
  #matches(simple) {
    const [, tag, rest] = simple.match(/^([a-z]*)(.*)$/);
    if (tag && this.tag !== tag) return false;
    for (const [, dot, name, data, value] of rest.matchAll(/(\.)([\w-]+)|\[data-([\w-]+)="([^"]*)"\]/g))
      if (dot ? !this.classList.contains(name) : this.dataset[data] !== value) return false;
    return true;
  }
  querySelectorAll(selector) {
    const parts = selector.trim().split(/\s+/),
      found = [];
    // `at`: how many parts its ancestors matched.
    const walk = (element, at) => {
      for (const child of element.children) {
        if (!child.#matches(parts[at])) walk(child, at);
        else if (at + 1 === parts.length) {
          found.push(child);
          walk(child, at);
        } else walk(child, at + 1);
      }
    };
    walk(this, 0);
    return found;
  }
  querySelector(selector) {
    return this.querySelectorAll(selector)[0] ?? null;
  }
}
async function castPage(t, { members = [], timers } = {}) {
  const dir = await folder();
  t.after(() => rm(dir, { recursive: true, force: true }));
  const server = new Distribution({ dir }),
    observers = [],
    notices = [],
    document = { activeElement: null };
  document.body = new Element(document, 'body');
  for (const member of members) await server.save('inbox', member);
  const page = {
    document,
    innerWidth: 1158,
    innerHeight: 675,
    addEventListener() {},
    removeEventListener() {},
    ResizeObserver: class {
      constructor(callback) {
        Object.assign(this, { callback, watched: [] });
        observers.push(this);
      }
      observe(element) {
        this.watched.push(element);
      }
      disconnect() {
        this.watched = [];
      }
    },
  };
  const api = async (route, body) => {
    const answer =
      route === 'distribution/save'
        ? await server.save(body.project, body.member)
        : route === 'distribution/remove'
          ? await server.remove(body.project, body.id)
          : route === 'voice'
            ? { installed: false, reason: 'Voix indisponible.', voices: [], samples: [], model: { left: 0 } }
            : await server.read('inbox');
    return { json: async () => answer };
  };
  const ui = setupDistribution({
    api,
    node: (tag, className, text) => new Element(document, tag, className, text),
    icon: () => new Element(document, 'svg', 'icon'),
    notice: said => notices.push(said),
    project: () => 'inbox',
    runs: () => [],
    page,
    ...(timers ? { timers } : {}),
  });
  await ui.load();
  const panel = ui.body();
  document.body.append(panel);
  const settle = async () => {
    // (The server writes its file: a moment, then what follows it.)
    for (let n = 0; n < 8; n++) await new Promise(resolve => setTimeout(resolve, 15));
  };
  const read = async () => (await server.read('inbox')).members;
  // (What a click changes is written a moment later: waited for, three seconds at most, never timed.)
  const written = async count => {
    for (let n = 0; n < 200 && (await read()).length !== count; n++)
      await new Promise(resolve => setTimeout(resolve, 15));
  };
  return { ui, server, panel, page, document, notices, observers, settle, read, written };
}

test('(relecture F1) a double click on « + » of the Personnages makes one character, without a refusal', async t => {
  const { panel, notices, settle, read, written } = await castPage(t, { members: [{ name: 'Mia' }] });
  const add = panel.querySelector('.cast-section .cast-add');
  add.click();
  add.click();
  await written(2);
  await settle();
  assert.deepEqual(notices, []);
  assert.deepEqual((await read()).map(member => member.name), ['Mia', 'Personnage 1']);
});

test('(relecture F2) « Retirer » needs two clicks apart: a double click does not take a member out', async t => {
  const waiting = [];
  const timers = { set: work => (waiting.push(work), waiting.length), clear: () => {} };
  const members = [{ name: 'Mia' }, { name: 'Léon' }],
    { ui, panel, document, settle, read, written } = await castPage(t, { members, timers });
  ui.openSheet((await read())[1].id);
  const trash = () => document.body.querySelector('.cast-sheet .cast-sheet-remove');
  trash().click();
  trash().click();
  await settle();
  assert.deepEqual((await read()).map(member => member.name), ['Mia', 'Léon'], 'a double click keeps Léon');
  // The moment past, the second click takes him out.
  for (const work of waiting.splice(0)) work();
  trash().click();
  await written(1);
  assert.deepEqual((await read()).map(member => member.name), ['Mia']);
  assert.ok(panel);
});

test('(relecture F3) a sheet opened by « + » and closed empty by Échap gives the focus back to « + »', async t => {
  const { panel, document, settle, read } = await castPage(t, { members: [{ name: 'Mia' }] });
  panel.querySelector('.cast-section .cast-add').click();
  await settle();
  assert.ok(document.body.querySelector('.cast-sheet'), 'its sheet is open');
  const close = document.body.querySelectorAll('.cast-sheet .cast-sheet-tool').find(item => item.title === 'Fermer');
  close.click();
  await settle();
  assert.deepEqual((await read()).map(member => member.name), ['Mia'], 'the empty character is not kept');
  const focused = document.activeElement;
  assert.ok(focused?.isConnected, 'the focus is on the page');
  assert.ok(focused.classList.contains('cast-add'), 'on « + » of its section');
});

test('(relecture F4) the sheet stays inside the window when what it shows grows after it is placed', async t => {
  const { ui, document, observers, read } = await castPage(t, { members: [{ name: 'Mia' }] });
  ui.openSheet((await read())[0].id);
  const pane = document.body.querySelector('.cast-sheet');
  pane.box = { width: 330, height: 400 };
  // (Its voice read a moment later: « Télécharger », its line taller.)
  pane.box = { width: 330, height: 542 };
  for (const observer of observers) if (observer.watched.includes(pane)) observer.callback([]);
  const top = parseFloat(pane.style.top);
  assert.ok(Number.isFinite(top), 'placed');
  assert.ok(top + 542 <= 675, `inside the window (bottom ${top + 542})`);
});

/** Bytes that look like nothing, always the same (SHA-256 in counter mode). */
function noise(size) {
  const parts = [];
  for (let n = 0, made = 0; made < size; n++, made += 32) parts.push(createHash('sha256').update(String(n)).digest());
  return Buffer.concat(parts).subarray(0, size);
}

test('(relecture V1) bytes that are no sound are not read as an MP3 of several seconds', async () => {
  const { soundInfo } = await import('../lib/voice.mjs');
  assert.throws(() => soundInfo(noise(5 * 1024 * 1024)), error => error.status === 415);
});

test('(relecture P1) a text is read once for the same Distribution, not at each change of a bobine', async () => {
  const { castOf, mentions, recastMontage } = await import('../public/distribution-model.mjs');
  const members = Array.from({ length: 50 }, (_, n) => ({
      id: id(n),
      kind: n % 3 ? 'character' : 'place',
      name: 'Membre' + n,
      aliases: ['alias' + n],
      always: '',
      pictures: [take(100 + n)],
    })),
    text = 'Membre3 climbs the stairs; alias7 waits.',
    first = mentions(text, members);
  assert.equal(mentions(text, members), first, 'the same reading, kept');
  assert.deepEqual(first.map(item => text.slice(item.start, item.end)), ['Membre3', 'alias7']);
  assert.ok(Object.isFrozen(first));
  // Another Distribution (a member changed: a new list): read again.
  const changed = members.map(member => (member.id === id(7) ? { ...member, aliases: [] } : member));
  assert.deepEqual(mentions(text, changed).map(item => item.id), [id(3)]);
  // A bobine read again after one change: what did not change is not read again (2 ms, against 50 before).
  const plans = Array.from({ length: 200 }, (_, n) => ({
    id: id(5000 + n),
    kind: 'video',
    from: 0,
    to: 5,
    todo: { prompt: `${text} Membre${n % 50} by the sea.` },
  }));
  const recast = recastMontage({ plans }, members);
  const names = castOf(plans[10].todo.prompt, null, members).map(member => member.name);
  assert.deepEqual(names, ['Membre7', 'Membre10', 'Membre3']);
  const began = performance.now();
  for (let turn = 0; turn < 10; turn++) recastMontage(recast, members);
  assert.ok(performance.now() - began < 250, 'ten readings of a bobine of 200 takes in less than 250 ms');
});
