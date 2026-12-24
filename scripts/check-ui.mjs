#!/usr/bin/env node
/**
 * Goes through the interface in a headless browser, on a copy of the server with an empty data
 * folder (the user's library, chats and settings are never touched), and fails on any error of
 * the page: an exception, an error written to the console, a file the page cannot load, or the
 * notice of an unexpected error (app.js). Run before each commit (.githooks/pre-commit) and by
 * `npm run check:ui`. « Nouveau chat » stopped silently from 0.5.87 to 0.5.109: this would have
 * caught it at once. Last, the Studio is laid out with the tools of the shipped workflows, in every
 * mode and with every model: nothing of it under the Sortie, nothing in sight out of reach (0.6.98).
 *
 * (23/12) Its steps go in parts at the same time, each with its own browser, server and data (check-ui-parts.mjs):
 * `--part=2` for that one alone, while working on it.
 *
 * The browser: MOODIX_BROWSER, or Brave, Chrome, Edge or Chromium where they are usually
 * installed. Without a browser the check cannot certify the sources.
 */
import { execFileSync, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { createServer } from 'node:http';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { MONTAGE_RATES, usualSize, withTodoDrawn } from '../public/montage-model.mjs';
import { DICTATING, LISTEN_PLACEHOLDER, SEND_NOW, UNAVAILABLE } from '../public/dictation.mjs';
// (0.6.595) The words of the box once the examples of the welcome have stopped (a dictation wrote in it).
import { HINT } from '../public/prompt-examples.mjs';
// (0.6.876) What it went through is noted when it passes: a commit of that very code does not run it again.
import { fingerprint, notePassed } from './check-ui-passed.mjs';
import { LANCEE, PART, SEULE, lancer, part, remettre, reunir, sansControle } from './check-ui-parts.mjs';
import { reunies } from './feuilles.mjs';

// (0.6.877) `MOODIX_CHECK_TIMES=<file>`: where the time of the check goes, written there as JSON when it ends: each
// step (in it, and between it and the one before), each wait by its line (what it was given, what it took, what held
// it to its end), each condition asked until it holds by its line (`until`), the whole. Never before a commit.
const TIMES = process.env.MOODIX_CHECK_TIMES || '',
  STARTED = Date.now(),
  waited = new Map(),
  settled = new Map(),
  heldBy = new Map(),
  polled = new Map(),
  stepTimes = [];
/**
 * (0.6.877) `pause(ms)`: that many milliseconds, whatever the page does: for what is not the page's (the browser that
 * starts, the answer of a simulated engine), and for what no one can see end (a clip that plays, a clock the page
 * reads). Everywhere else the steps `wait(ms)` (below): until the page is at rest, `ms` at most.
 */
const pause = ms => {
  if (TIMES) {
    const at = new Error().stack.split('\n')[2]?.match(/:(\d+):\d+\)?$/)?.[1] ?? '?',
      sum = waited.get(at) ?? [0, 0];
    waited.set(at, [sum[0] + 1, sum[1] + ms]);
  }
  return new Promise(resolve => setTimeout(resolve, ms));
};
// (0.6.742) Whether the bubble of the page is on the screen (public/help-tips.mjs, seenNow): then only it takes the
// first Échap.
const BUBBLE_SEEN = `(() => { const b = document.getElementById('help-bubble');
  return Boolean(b && !b.hidden && b.isConnected && b.checkVisibility({ visibilityProperty: true })); })()`;
const RESTING = `(() => {
  if (window.__resting) return;
  // What moved last: when, and at which frame of the page (a page slow to draw is not at rest for being slow).
  let last = performance.now(), what = 'début', frame = 0, lastFrame = 0;
  const mark = by => { last = performance.now(); lastFrame = frame; what = by; };
  requestAnimationFrame(function count() { frame++; requestAnimationFrame(count); });
  const named = node => node?.nodeType === 1 ? node.localName + (node.id ? '#' + node.id : '') + (typeof node.className === 'string' && node.className ? '.' + node.className.split(' ')[0] : '') : (node?.parentElement ? named(node.parentElement) + '/texte' : 'texte');
  const timers = new Map(), who = new Map(),
    set = window.setTimeout, clear = window.clearTimeout, clearEvery = window.clearInterval;
  // A timer set by a timer, set by a timer, set by a timer: a loop of the page that goes on by itself (the examples of
  // the welcome, written letter by letter for ever). Like what the page repeats with setInterval, it is not waited
  // for, and what it writes is not a movement.
  const LOOP = 4;
  let depth = 0;
  window.setTimeout = function (handler, delay, ...rest) {
    if (typeof handler !== 'function') return set.call(window, handler, delay, ...rest);
    const mine = depth + 1;
    const id = set.call(window, function (...given) {
      timers.delete(id);
      who.delete(id);
      if (mine < LOOP) mark('minuterie ' + delay);
      const before = depth;
      depth = mine;
      try {
        return handler.apply(this, given);
      } finally {
        depth = before;
        if (mine >= LOOP) watcher.takeRecords();
      }
    }, delay, ...rest);
    if (mine < LOOP) {
      timers.set(id, performance.now() + (Number(delay) || 0));
      if (window.__restingDetail) who.set(id, Math.round(delay) + ' ms, ' + String(new Error().stack.split('\\n')[2]).trim().split('/').pop());
    }
    return id;
  };
  window.clearTimeout = id => { timers.delete(id); who.delete(id); return clear.call(window, id); };
  window.clearInterval = id => { timers.delete(id); who.delete(id); return clearEvery.call(window, id); };
  // What the page asks (fetch) until its answer comes, and an answer while it is read. (An answer that came is not a
  // movement by itself: the page asks its status every 1,2 s. What it changes of the page is one.)
  let asked = 0;
  const urls = new Map();
  const counted = promise => {
    asked++;
    const over = () => { asked--; };
    return promise.then(value => { over(); return value; }, error => { over(); throw error; });
  };
  const reach = window.fetch;
  window.fetch = function (...given) {
    const asking = reach.apply(this, given);
    if (window.__restingDetail) {
      const one = Symbol(), over = () => urls.delete(one);
      urls.set(one, String(given[0]?.url ?? given[0]).split('?')[0].slice(0, 60));
      asking.then(over, over);
    }
    return counted(asking);
  };
  for (const name of ['json', 'text', 'blob', 'arrayBuffer', 'formData', 'bytes']) {
    const read = Response.prototype[name];
    if (read) Response.prototype[name] = function (...given) { return counted(read.apply(this, given)); };
  }
  // (An attribute written again with the value it had is no change: the page writes the title of its buttons at each
  // status it reads.)
  const watcher = new MutationObserver(changes => {
    const change = changes.find(one => one.type !== 'attributes' || one.oldValue !== one.target.getAttribute(one.attributeName));
    if (change) mark(change);
  });
  watcher.observe(document, { subtree: true, childList: true, attributes: true, attributeOldValue: true, characterData: true });
  // What a reading of the check itself changed of the page (a bare button added and taken away, RAW_LISTS) is not a
  // movement of the page: forgotten.
  window.__restingForget = () => void watcher.takeRecords();
  for (const type of ['scroll', 'resize', 'load', 'error', 'transitionrun', 'transitionend', 'transitioncancel',
    'animationstart', 'animationend', 'animationcancel', 'loadedmetadata', 'loadeddata', 'canplay', 'playing', 'pause',
    'seeking', 'seeked', 'ended', 'emptied', 'toggle', 'focusin', 'focusout', 'input', 'change', 'click', 'keydown',
    'keyup', 'pointerdown', 'pointerup', 'pointermove', 'wheel', 'popstate', 'fullscreenchange', 'DOMContentLoaded'])
    window.addEventListener(type, event => mark(event), { capture: true, passive: true });
  // (MOODIX_CHECK_TIMES) What moved last, in words.
  window.__restingWhat = () => typeof what === 'string' ? what : what instanceof Event ? what.type + ' ' + named(what.target) : what.type + ' ' + (what.attributeName ?? '') + ' ' + named(what.target);
  // (What a step did just before its wait may reach the page at its next frame only: a size of the window, a scroll.
  // Each wait, known by its number, sees a frame of the page go by before it believes its rest.)
  let waiting = 0, waitingFrom = 0;
  window.__resting = (left, rest, number) => {
    const now = performance.now();
    if (number !== waiting) { waiting = number; waitingFrom = frame; }
    if (frame === waitingFrom) return 'image';
    if (document.readyState !== 'complete') return 'chargement';
    if (asked) return 'requête ' + [...urls.values()].join(' ');
    for (const [id, due] of timers) if (due - now <= left) return 'minuterie ' + (who.get(id) ?? '');
    if ((now - last < rest || frame - lastFrame < 3) && window.__restingDetail) return 'mouvement ' + window.__restingWhat();
    if (document.fonts?.status === 'loading') return 'police';
    for (const animation of document.getAnimations())
      if (animation.playState === 'running' && Number.isFinite(animation.effect?.getComputedTiming().endTime ?? Infinity))
        return 'animation ' + (animation.animationName ?? animation.transitionProperty ?? '') + ' ' + named(animation.effect?.target) + ' ' + Math.round(animation.effect.getComputedTiming().endTime);
    for (const media of document.querySelectorAll('video, audio'))
      if (media.networkState === 2 && media.readyState < 2) return 'média';
    return now - last < rest || frame - lastFrame < 3 ? 'mouvement' : '';
  };
})()`;
/**
 * (0.6.877) `MOODIX_CHECK_STYLES=<folder>`: the proof that a change of the style sheets changes nothing on the screen
 * (the method of 25/11, lost with its tools). The folder is `public/` as it was: every sheet of the page counts
 * (feuilles.mjs). After each step, in the page as that step left it, every element that is drawn is read
 * twice, under the sheets of the folder and under those of public/: its whole computed style (the custom properties
 * aside), its ::before and ::after, the ::backdrop of an open window, the ::placeholder of a field, its box; of what
 * is not drawn, only that it is not (the step that shows it reads it). In the dark theme: no code sets the light one.
 * A difference is said with the step that showed it first, and the check fails. Both readings are made in one go
 * (nothing of the page runs between them), with the transitions held still (a colour read at the first instant of a
 * transition is still the one before); what the transitions are is compared apart. Never before a commit.
 */
// (0.6.877) `MOODIX_CHECK_RULES=<file>`: the rules of the sheets no step ever applied to anything (the browser's own
// count, CSS.startRuleUsageTracking), written there as JSON: by sheet, the place of each rule that was used. A rule
// never used here is not dead for all that: the check does not go through every state of the page.
const RULES = process.env.MOODIX_CHECK_RULES || '';
/**
 * (0.6.880) `MOODIX_CHECK_SEEN=<file>` with `MOODIX_CHECK_SEEN_OF=<file>` ([{ select, pseudo: ['', '::before'],
 * properties: [...] }]): what some elements look like through the whole check, read at the end of each step without
 * touching the page (the proof by MOODIX_CHECK_STYLES changes its sheets for an instant, and the steps that hold to
 * the pointer feel it). Written as a sorted list of « element | property: value », each said once. Run on the sheets
 * of before, then on those of after: the two lists alike, those elements kept their look in every state the check
 * goes through. The check itself is the one of a commit, and counts as one.
 */
const SEEN = process.env.MOODIX_CHECK_SEEN || '';
const STYLES = process.env.MOODIX_CHECK_STYLES || '';
const STYLE_PROBE = `(() => {
  const sheet = (text, name) => {
    const made = new CSSStyleSheet({ baseURL: location.origin + '/' + name });
    made.replaceSync(text);
    return made;
  };
  const sets = { before: %%BEFORE%%.map(([name, text]) => sheet(text, name)), after: %%AFTER%%.map(([name, text]) => sheet(text, name)) };
  // No transition while the styles are read (stronger than any rule of the page): a colour read at the first instant
  // of one is still the colour before. The animations are left as they are: taken away, they started again from
  // their first image once given back, under the steps that followed (a menu seen without its dress, a view 6 px
  // lower); both readings are made at the same instant of each.
  const still = sheet('*:not(#a#b#c), *:not(#a#b#c)::before, *:not(#a#b#c)::after, *:not(#a#b#c)::backdrop, ' +
    '*:not(#a#b#c)::placeholder, *:not(#a#b#c)::marker { transition-property: none !important; }', 'still.css');
  const MOVING = /^(transition|animation)/;
  // What is read of each element: the properties the sheets set, those of the folder or those of public/ (a rule
  // gives them one by one, a shorthand by what it stands for). No other can come out different: read whole, the
  // 390 properties of each element made a check of three quarters of an hour.
  const set = new Set();
  const note = rules => {
    for (const rule of rules) {
      if (rule.style) for (const name of rule.style) if (!name.startsWith('--')) set.add(name);
      if (rule.cssRules) note(rule.cssRules);
    }
  };
  for (const made of [...sets.before, ...sets.after]) note(made.cssRules);
  const READ = { false: [...set].filter(name => !MOVING.test(name)).sort(), true: [...set].filter(name => MOVING.test(name)).sort() };
  const named = element => element.localName + (element.id ? '#' + element.id : '') +
    (typeof element.className === 'string' && element.className.trim() ? '.' + element.className.trim().split(/\\s+/).join('.') : '');
  const path = element => {
    const parent = element.parentElement;
    return (parent && parent !== document.body ? named(parent) + ' > ' : '') + named(element);
  };
  const read = (moving) => {
    const out = [];
    for (const element of document.querySelectorAll('*')) {
      const pseudos = [''];
      if (element.localName !== 'head' && !element.closest('head')) {
        pseudos.push('::before', '::after');
        if (element.matches('dialog[open], :fullscreen, [popover]')) pseudos.push('::backdrop');
        if ('placeholder' in element) pseudos.push('::placeholder');
      }
      // What is not drawn (itself or what holds it set aside) is only said so: the step that shows it reads it whole.
      if (!element.checkVisibility()) {
        out.push('DESSINÉ:non;');
        for (let rest = 1; rest < pseudos.length; rest++) out.push('');
        continue;
      }
      for (const pseudo of pseudos) {
        const style = getComputedStyle(element, pseudo || null);
        let text = '';
        if (pseudo && !moving && (pseudo === '::before' || pseudo === '::after') && /^(none|normal)$/.test(style.content)) text = 'content:' + style.content + ';';
        else for (const name of READ[moving]) text += name + ':' + style.getPropertyValue(name) + ';';
        if (!pseudo && !moving) {
          const box = element.getBoundingClientRect();
          text += 'BOX:' + [box.left, box.top, box.width, box.height, element.scrollWidth, element.scrollHeight].map(value => Math.round(value * 100) / 100).join(' ') + ';';
        }
        out.push(text);
      }
    }
    return out;
  };
  const labels = () => {
    const out = [];
    for (const element of document.querySelectorAll('*')) {
      out.push(path(element));
      if (element.localName !== 'head' && !element.closest('head')) {
        out.push(path(element) + '::before', path(element) + '::after');
        if (element.matches('dialog[open], :fullscreen, [popover]')) out.push(path(element) + '::backdrop');
        if ('placeholder' in element) out.push(path(element) + '::placeholder');
      }
    }
    return out;
  };
  const split = text => new Map(text.split(';').filter(Boolean).map(piece => { const at = piece.indexOf(':'); return [piece.slice(0, at), piece.slice(at + 1)]; }));
  window.__styleProbe = () => {
    const links = [...document.querySelectorAll('link[rel="stylesheet"]')],
      // (A copy: the list the document gives is the very one it changes.)
      kept = [...document.adoptedStyleSheets];
    const found = [];
    let elements = 0;
    try {
      // (Its sheet, not the link: a link put out drops its sheet and asks for it again, the page bare meanwhile.)
      for (const link of links) link.sheet.disabled = true;
      for (const light of [false]) {
        for (const moving of [false, true]) {
          const shots = {};
          for (const which of ['before', 'after']) {
            document.adoptedStyleSheets = [...kept, ...sets[which], ...(moving ? [] : [still])];
            shots[which] = read(moving);
          }
          elements = shots.before.length;
          let names = null;
          for (let index = 0; index < shots.before.length; index++) {
            if (shots.before[index] === shots.after[index]) continue;
            names ??= labels();
            const a = split(shots.before[index]), b = split(shots.after[index]);
            for (const name of new Set([...a.keys(), ...b.keys()]))
              if (a.get(name) !== b.get(name))
                found.push([names[index], name, String(a.get(name)).slice(0, 80), String(b.get(name)).slice(0, 80), light ? 'clair' : 'sombre']);
            if (found.length > 400) break;
          }
        }
      }
    } finally {
      document.adoptedStyleSheets = kept;
      for (const link of links) link.sheet.disabled = false;
      // (What this reading changed of the page is not a movement of the page: see RESTING.)
      window.__restingForget?.();
    }
    return { elements, found, read: READ.false.length + READ.true.length };
  };
})()`;
const local = process.env.LOCALAPPDATA || '';
const BROWSERS = [
  process.env.MOODIX_BROWSER,
  'C:\\Program Files\\BraveSoftware\\Brave-Browser\\Application\\brave.exe',
  'C:\\Program Files (x86)\\BraveSoftware\\Brave-Browser\\Application\\brave.exe',
  join(local, 'BraveSoftware\\Brave-Browser\\Application\\brave.exe'),
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  join(local, 'Google\\Chrome\\Application\\chrome.exe'),
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/brave-browser',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
].filter(Boolean);

const browser = BROWSERS.find(path => existsSync(path));
// `--fluidity` (0.6.109, `npm run check:fluidity`): each step is also timed, and the slow ones listed
// at the end: the tasks that hold the page's thread more than 50 ms, the longest wait between two
// frames, the time spent in script, style and layout. `--fluidity=window` does it in a real window,
// drawn by the graphics card (the waits a user would see); without it the browser has no window, and
// only the page's own work is measured. Never part of the check before a commit.
const FLUIDITY = process.argv.find(argument => argument.startsWith('--fluidity')),
  PERF = Boolean(FLUIDITY),
  WINDOW = FLUIDITY === '--fluidity=window';
// The sources as they are before anything is started: what changes while the check runs is not what it went through.
const CHECKED = process.env.MOODIX_CHECK_SERVEUR ? null : await fingerprint().catch(() => null);
if (!browser) throw new Error('Aucun navigateur Chromium trouvé (MOODIX_BROWSER pour en indiquer un).');

// Le serveur de ces sources, même après un changement de Rust sans compilation manuelle.
// Cargo donne le chemin exact du programme, y compris si son dossier de sortie est personnalisé.
function buildServer() {
  const built = execFileSync('cargo', ['build', '--locked', '-p', 'moodix', '--no-default-features', '--message-format=json-render-diagnostics'], {
    cwd: fileURLToPath(new URL('../rust/', import.meta.url)),
    encoding: 'utf8',
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'inherit'],
    maxBuffer: 32 * 1024 * 1024,
  });
  const result = built.trim().split('\n').map(line => JSON.parse(line)).find(item => item.target?.name === 'moodix' && item.executable);
  if (!result) throw new Error('Cargo n’a pas indiqué le chemin du programme Moodix.');
  return result.executable;
}
const program = process.env.MOODIX_CHECK_SERVEUR || buildServer();
// (23/12) The other parts, once the server is built; one after the other at the end when the time is what is measured.
const others = SEULE ? null : lancer(fileURLToPath(import.meta.url), program, { ensemble: !PERF }),
  LAUNCHED = Date.now();

function newMontage({ name, format }) {
  const { width, height } = usualSize(format);
  return { schemaVersion: 1, id: randomUUID(), name, format, width, height, fps: MONTAGE_RATES[0], plans: [], sounds: [] };
}
/**
 * (0.6.474) The tools of the Studio as the server gives them when no model of Image is on this computer (`missing`, a
 * free licence: nothing to read first). (0.6.501) Out of stillInPlace: the queue of the Studio under such a model too
 * (studioQueue).
 */
function absentStudio(shippedStudio) {
  const given = structuredClone(shippedStudio);
  for (const model of given.tools.create_image ?? []) {
    const bytes = 19e9,
      license = { name: 'Apache-2.0', url: '', limits: '', restricted: false };
    Object.assign(model, {
      unavailable: `Fichier introuvable pour « Modèle » : ${model.id}.safetensors.`,
      missing: {
        workflowId: model.id,
        files: [{ role: 'model', file: model.id + '.safetensors', size: bytes, license }],
        bytes,
        left: bytes,
        needsToken: false,
        page: '',
      },
    });
  }
  return given;
}
/**
 * The Studio gone through in the page (0.6.98): each mode and each of its models, as it opens and
 * with all it may show; what goes over the Sortie, what the pointer cannot reach, a page that scrolls,
 * in the user's words. The Studio draws each change at once (render): read as soon as it is done.
 */
const STUDIO_LAYOUT = `(async () => {
  const found = [],
    desk = () => document.querySelector('#studio-view .studio-desk'),
    click = selector => document.querySelector(selector)?.click(),
    // What cuts what it holds: a control is in sight where all of them leave it.
    clips = control => {
      const rooms = [];
      for (let node = control.parentElement; node && node !== document.body; node = node.parentElement) {
        if (getComputedStyle(node).overflowY !== 'visible') rooms.push(node.getBoundingClientRect());
        // (0.6.206) A window shown above the page (« Plus de réglages ») is cut by itself alone, not by the
        // block it is written in: its controls are read where they are shown.
        if (node.matches(':popover-open')) break;
      }
      return rooms;
    },
    named = element => element ? element.getAttribute('class') || element.tagName : 'rien';
  function look(where) {
    // (0.6.600, Studio et Bobine réunis) The panel of creation and the screen over the bobine, whole in the window; the
    // bar of the screen in its block; the window of the Réglages whole in the window, never over « Créer ».
    const reel = document.querySelector('#bobine-view .montage-timeline');
    if (!reel) return found.push(where + ' : pas de bobine sous le Studio');
    const top = reel.getBoundingClientRect().top;
    for (const [kind, label] of [['is-input', 'de création'], ['is-preview', 'de l’écran']]) {
      const block = desk().querySelector('.studio-block.' + kind),
        over = block ? Math.round(block.getBoundingClientRect().bottom - top) : 0;
      if (!block) found.push(where + ' : pas de bloc ' + label);
      else if (over > 0) found.push(where + ' : le bloc ' + label + ' passe ' + over + ' px sous la bobine');
      else if (block.scrollHeight > block.clientHeight + 1) found.push(where + ' : le bloc ' + label + ' défile');
    }
    const bar = desk().querySelector('.studio-screen-bar'),
      screen = desk().querySelector('.studio-block.is-preview')?.getBoundingClientRect();
    if (!bar) found.push(where + ' : pas de barre sous l’écran');
    else if (screen && bar.getBoundingClientRect().bottom > screen.bottom + 1) found.push(where + ' : la barre sous l’écran sort de son bloc');
    const pane = desk().querySelector('.studio-more-window:popover-open');
    if (pane) {
      const box = pane.getBoundingClientRect(),
        go = desk().querySelector('.studio-go-group')?.getBoundingClientRect();
      if (box.left < 0 || box.top < 0 || box.right > innerWidth || box.bottom > innerHeight) found.push(where + ' : la fenêtre des réglages sort de la fenêtre');
      if (go && box.left < go.right && box.right > go.left && box.top < go.bottom && box.bottom > go.top) found.push(where + ' : la fenêtre des réglages passe sur « Créer » (' + Math.round(box.bottom) + ' > ' + Math.round(go.top) + ')');
    }
    const page = document.documentElement;
    if (page.scrollHeight > innerHeight + 1 || page.scrollWidth > innerWidth + 1) found.push(where + ' : la page défile');
    for (const control of desk().querySelectorAll('.studio-block :is(button, input, select, textarea, [tabindex="0"])')) {
      const box = control.getBoundingClientRect();
      if (!box.width || !box.height || control.closest('[hidden]') || getComputedStyle(control).visibility === 'hidden') continue;
      let left = Math.max(box.left, 0), right = Math.min(box.right, innerWidth), upper = Math.max(box.top, 0), lower = Math.min(box.bottom, innerHeight);
      for (const room of clips(control)) {
        left = Math.max(left, room.left);
        right = Math.min(right, room.right);
        upper = Math.max(upper, room.top);
        lower = Math.min(lower, room.bottom);
      }
      // Scrolled out of sight in its block: reached by scrolling it, not here.
      if (right - left < 2 || lower - upper < 2) continue;
      // Le prompt d'une finition reste grisé avec son explication.
      if (control.closest('.studio-prompt-field.is-needless')) continue;
      const hit = document.elementFromPoint((left + right) / 2, (upper + lower) / 2);
      // (A bubble of help passes over the page: no part of its layout.)
      if (hit?.closest('.help-bubble')) continue;
      // (0.6.206) Nor the window of « Plus de réglages » the user opened over the preview (capture 110: it hides
      // the screen and « Son » while it is open): what it covers is reached once it is closed. Its own controls
      // are read as the others.
      if (hit?.closest('.studio-more-window') && !control.closest('.studio-more-window')) continue;
      if (!hit || !(hit === control || control.contains(hit) || (hit.tagName === 'LABEL' && hit.contains(control))))
        found.push(where + ' : « ' + (control.getAttribute('aria-label') || control.textContent.trim() || named(control)) + ' » hors de portée, sous ' + named(hit));
    }
  }
  for (const mode of ['Image', 'Vidéo', 'Son', 'Objet 3D']) {
    click('#studio-kinds .kind-tab[aria-label="' + mode + '"]');
    const pick = () => document.querySelector('#studio-view .studio-model-pick'),
      ids = [...(pick()?.options ?? [])].map(option => option.value);
    for (const id of ids.length ? ids : [null]) {
      if (id !== null) {
        pick().value = id;
        pick().onchange();
      }
      const name = mode + ' · ' + (pick()?.selectedOptions[0]?.textContent ?? document.querySelector('#studio-view .studio-model-name')?.textContent ?? '');
      look(name);
      for (let added = 0; added < 3; added++) click('#studio-view .studio-lora-plus');
      // (22/12, étape 8) With a model that takes the camera: its line under the images, whole in its column, which does
      // not scroll; pressed, the plateau in the place of the take, whole: nothing under 12 px, no word cut, nothing out
      // of it, « Terminé » in the window. The arrows push the camera to the right (a travelling; an image: seen from
      // three quarters), back to where it stood. Échap closes it, and the switch puts the draft back as it was.
      const cameraLine = () => document.querySelector('#studio-view .studio-camera-block:not(.is-off)');
      if (cameraLine()) {
        const toggle = () => cameraLine()?.querySelector('.camera-block-switch'),
          on = () => toggle()?.getAttribute('aria-checked') === 'true',
          named = () => cameraLine()?.querySelector('.camera-block-name')?.textContent,
          table = () => document.querySelector('#studio-view .plateau'),
          before = on(),
          own = cameraLine().getBoundingClientRect(),
          input = cameraLine().closest('.studio-block'),
          column = input?.getBoundingClientRect(),
          small = root => [...root.querySelectorAll('*')].filter(item => !item.childElementCount && item.textContent.trim() && item.checkVisibility() && parseFloat(getComputedStyle(item).fontSize) < 12);
        if (column && (own.left < column.left - 1 || own.right > column.right + 1)) say('la ligne Caméra sort de sa colonne');
        if (input && input.scrollHeight > input.clientHeight + 1)
          say('la colonne Entrée défile de ' + (input.scrollHeight - input.clientHeight) + ' px avec la ligne Caméra');
        if (small(cameraLine()).length) say('texte de la ligne Caméra sous 12 px');
        cameraLine().querySelector('.camera-block-open').click();
        await new Promise(resolve => setTimeout(resolve, 120));
        if (!table()) say('le plateau de la Caméra ne s’ouvre pas');
        else {
          const box = table().getBoundingClientRect(),
            screen = table().closest('.is-preview').getBoundingClientRect(),
            pieces = [...table().querySelectorAll('.plateau-commandes button, .plateau-commandes input, .plateau-retour, .plateau-toile')].filter(item => item.checkVisibility()),
            out = pieces.filter(item => {
              const at = item.getBoundingClientRect();
              return at.left < box.left - 1 || at.right > box.right + 1 || at.top < box.top - 1 || at.bottom > box.bottom + 1;
            }),
            cut = [...table().querySelectorAll('.plateau-commandes button > span')].filter(item => item.checkVisibility() && item.scrollWidth > item.clientWidth + 1),
            words = list => [...new Set(list.map(item => item.textContent.trim() || item.className))].join(', ');
          if (pieces.length < 8) say('le plateau n’a pas ses commandes (' + pieces.length + ')');
          if (Math.abs(box.width - screen.width) > 3 || box.bottom > screen.bottom + 1 || box.bottom > innerHeight) say('le plateau n’est pas à la place de la prise');
          if (out.length) say('sort du plateau : ' + words(out));
          if (cut.length) say('mot coupé sur le plateau : ' + words(cut));
          if (small(table()).length) say('texte du plateau sous 12 px : ' + words(small(table())));
          const scene = table().querySelector('.plateau-toile'),
            press = (key, times) => {
              for (let step = 0; step < times; step++) scene.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
            },
            image = mode === 'Image',
            rest = named();
          press('ArrowRight', image ? 1 : 4);
          const pushed = named();
          if (image ? !pushed.startsWith('3/4 droit') : !pushed.startsWith('Travelling latéral droit')) say('la caméra poussée à droite donne « ' + pushed + ' »');
          press('ArrowLeft', image ? 1 : 4);
          if (before && named() !== rest) say('la caméra ramenée donne « ' + named() + ' » au lieu de « ' + rest + ' »');
          scene.focus();
          scene.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
          await new Promise(resolve => setTimeout(resolve, 0));
          if (table()) say('Échap ne ferme pas le plateau');
        }
        if (on() !== before) toggle()?.click();
      }
      // (0.6.206) « Plus de réglages » is a window, shown once the Studio is drawn: read then, with its fields
      // (look), and closed again so that the next model is read as it opens. (0.6.600) The window of the Réglages.
      const pill = () => document.querySelector('#studio-view .studio-more-pill');
      if (pill() && !pill().classList.contains('is-open')) pill().click();
      await new Promise(resolve => setTimeout(resolve, 0));
      if (pill() && !document.querySelector('#studio-view .studio-more-window:popover-open')) found.push(name + ' : la fenêtre des réglages ne s’ouvre pas');
      look(name + ', tout ouvert');
      if (pill()?.classList.contains('is-open')) pill().click();
    }
  }
  return found;
})()`;

/**
 * (0.6.773, relecture de l'interface, A to D) The panel of creation at the sizes of his window, 1270 × 675 and
 * 1158 × 675: every control in sight, or in the zone under the prompt that scrolls to it; the prompt two lines of
 * text at least above its foot; no control over another in that foot, nor in the head of the column at the right
 * (« Prises », « Distribution », the loupe, the grid, « Tout »). The page as it is shown: a mode, a model, a proposal.
 */
const PANEL_FIT = `(() => {
  const found = [],
    view = document.getElementById('studio-view'),
    body = view?.querySelector('.studio-block.is-input > .studio-block-body');
  if (!body) return ['pas de panneau de création'];
  const room = body.getBoundingClientRect(),
    zone = body.querySelector('.studio-inputs'),
    scrolls = Boolean(zone) && /auto|scroll/.test(getComputedStyle(zone).overflowY) &&
      zone.scrollHeight > zone.clientHeight + 1,
    seen = element => {
      const box = element.getBoundingClientRect();
      return box.width > 0 && box.height > 0 && !element.closest('[hidden]') &&
        getComputedStyle(element).visibility !== 'hidden';
    },
    named = element =>
      String(element.getAttribute('aria-label') || element.textContent || element.className || element.tagName)
        .trim().slice(0, 40);
  for (const control of body.querySelectorAll('button, input:not([type="hidden"]), textarea, [tabindex="0"]')) {
    if (!seen(control) || control.closest('.glass-menu, [popover]')) continue;
    const box = control.getBoundingClientRect(),
      whole = box.top >= room.top - 1 && box.bottom <= room.bottom + 1 &&
        box.left >= room.left - 1 && box.right <= room.right + 1;
    if (!whole && !(scrolls && zone.contains(control))) found.push('« ' + named(control) + ' » coupé, sans défilement');
  }
  // (0.6.773, L) A text cut by its line (« Caméra · Au choix du … ») has its bubble, which says it whole.
  for (const text of body.querySelectorAll('span, p, small')) {
    if (!seen(text) || getComputedStyle(text).textOverflow !== 'ellipsis') continue;
    if (text.scrollWidth <= text.clientWidth + 1) continue;
    const told = text.closest('[data-tip], [title], [aria-label]');
    if (!told || !body.contains(told)) found.push('« ' + named(text) + ' » coupé, sans bulle');
  }
  const field = body.querySelector('.studio-prompt-field'),
    foot = field?.querySelector('.studio-prompt-foot');
  if (foot && seen(foot) && Math.abs(foot.getBoundingClientRect().bottom - field.getBoundingClientRect().bottom) > 2)
    found.push('les commandes de création ne sont pas au bas du cadre');
  if (field?.classList.contains('is-object') &&
      (field.querySelector('textarea') || !field.querySelector('.studio-slot')))
    found.push('en 3D le cadre doit contenir l’image');
  const prompt = body.querySelector('.studio-prompt-field > textarea');
  if (prompt && seen(prompt)) {
    const style = getComputedStyle(prompt),
      inner = prompt.clientHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom);
    if (inner < 2 * parseFloat(style.lineHeight) - 1)
      found.push('le prompt n’a que ' + Math.round(inner) + ' px de texte');
    // (0.6.775) Its text at full ink while all of it is in sight; its foot fades only while text is left under it.
    const mask = style.maskImage || style.webkitMaskImage || 'none',
      more = prompt.scrollTop + prompt.clientHeight < prompt.scrollHeight - 1;
    if ((mask !== 'none') !== more)
      found.push(more ? 'le prompt sans fondu, du texte caché dessous' : 'le prompt estompé, tout son texte en vue');
  }
  const overlaps = (where, list) => {
    const boxes = list.filter(seen).map(item => [named(item), item.getBoundingClientRect()]);
    for (let i = 0; i < boxes.length; i++)
      for (let j = i + 1; j < boxes.length; j++) {
        const [na, a] = boxes[i], [nb, b] = boxes[j];
        if (a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1)
          found.push(where + ' : « ' + na + ' » sur « ' + nb + ' »');
      }
  };
  overlaps('pied du prompt', [...body.querySelectorAll('.studio-prompt-foot button')]);
  return found;
})()`;
/** (0.6.773) PANEL_FIT in each mode and with each of its models (no word written: the drafts stay as they are). */
const PANEL_FIT_ALL = `(async () => {
  const found = [], pause = () => new Promise(resolve => setTimeout(resolve, 0));
  for (const mode of ['Image', 'Vidéo', 'Son', 'Objet 3D']) {
    document.querySelector('#studio-kinds .kind-tab[aria-label="' + mode + '"]')?.click();
    const pick = () => document.querySelector('#studio-view .studio-model-pick'),
      ids = [...(pick()?.options ?? [])].map(option => option.value);
    for (const id of ids.length ? ids : [null]) {
      if (id !== null) {
        pick().value = id;
        pick().onchange();
      }
      await pause();
      const name = mode + ' · ' + (pick()?.selectedOptions[0]?.textContent ?? '');
      for (const what of ${PANEL_FIT}) found.push(name + ' : ' + what);
    }
  }
  return found;
})()`;
/**
 * (0.6.820, his feedback of 05/12 on the Studio: « pas du tout centré, aligné », « aucune indication sur ce qu'ils
 * font ») The measure of the alignments of the Studio and of the Bobine (#atelier), on the page as it is shown:
 * - a button that shows an icon alone has its bubble and a name for a screen reader;
 * - its icon is at the centre of the button, within 0,75 px;
 * - the buttons of a same row stand on one axis, within 1 px;
 * - a text cut by its box has a bubble that says it whole.
 * What it finds, in sentences. Reusable: any step that shows a state of the Studio may ask it.
 */
const ALIGNED = `(() => {
  const found = [], root = document.getElementById('atelier');
  if (!root) return ['pas de page du Studio'];
  const seen = element => {
    if (!element.getClientRects().length || element.closest('[hidden], [inert]')) return false;
    const style = getComputedStyle(element);
    if (style.visibility === 'hidden' || Number(style.opacity) === 0) return false;
    const box = element.getBoundingClientRect();
    return box.width > 0 && box.height > 0 && box.bottom > 0 && box.right > 0 &&
      box.top < innerHeight && box.left < innerWidth;
  };
  // The words a button shows (those kept for a screen reader, « sr-only », are not shown).
  const words = element => {
    let text = '';
    const walk = node => {
      for (const child of node.childNodes) {
        if (child.nodeType === 3) text += child.textContent;
        else if (child.nodeType === 1 && child.localName !== 'svg' && !child.classList.contains('sr-only') &&
          child.getClientRects().length && getComputedStyle(child).visibility !== 'hidden') walk(child);
      }
    };
    walk(element);
    return text.replace(/\\s+/g, ' ').trim();
  };
  const named = element =>
    String(element.getAttribute('aria-label') || element.dataset.tip || element.className || element.localName)
      .split('\\n')[0].slice(0, 60);
  const controls = [...root.querySelectorAll('button, [role="button"], a[href]')].filter(seen);
  for (const control of controls) {
    if (words(control)) continue;
    const box = control.getBoundingClientRect();
    if (!(control.dataset.tip || control.dataset.help || control.getAttribute('title')))
      found.push('bouton à icône seule sans bulle : « ' + named(control) + ' »');
    if (!(control.getAttribute('aria-label') || control.getAttribute('aria-labelledby')))
      found.push('bouton à icône seule sans nom : « ' + named(control) + ' »');
    const icons = [...control.querySelectorAll('svg')].filter(seen);
    // (A tile that shows a picture has its icon in a corner of it, a badge: not measured.)
    if ([...control.querySelectorAll('img, video, canvas')].some(seen)) continue;
    if (icons.length !== 1 || box.width > 64 || box.height > 64) continue;
    const at = icons[0].getBoundingClientRect(),
      dx = at.left + at.width / 2 - (box.left + box.width / 2),
      dy = at.top + at.height / 2 - (box.top + box.height / 2);
    if (Math.abs(dx) > 0.75 || Math.abs(dy) > 0.75)
      found.push('icône hors du centre de son bouton : « ' + named(control) + ' », de ' + dx.toFixed(1) + ' × ' +
        dy.toFixed(1) + ' px');
  }
  const rows = new Map();
  for (const control of controls) {
    const parent = control.parentElement, style = getComputedStyle(parent);
    if (!/flex/.test(style.display) || /column/.test(style.flexDirection) || style.flexWrap !== 'nowrap') continue;
    rows.set(parent, [...(rows.get(parent) ?? []), control]);
  }
  for (const [parent, list] of rows) {
    if (list.length < 2) continue;
    const mids = list.map(control => { const box = control.getBoundingClientRect(); return box.top + box.height / 2; });
    if (Math.max(...mids) - Math.min(...mids) > 1)
      found.push('rangée hors de son axe : ' + String(parent.className || parent.localName).slice(0, 50) + ' (' +
        list.map((control, at) => named(control).slice(0, 18) + ' à ' + mids[at].toFixed(1)).join(', ') + ')');
  }
  for (const element of root.querySelectorAll('*')) {
    if (element.children.length || !element.textContent.trim() || !seen(element)) continue;
    if (element.matches('textarea, input, select, option, .sr-only') || element.closest('svg, .sr-only')) continue;
    if (getComputedStyle(element).overflowX === 'visible' || element.scrollWidth <= element.clientWidth + 1) continue;
    // (Its bubble comes under the pointer: public/help-tips.mjs, wholeWhenCut.)
    if (!element.closest('[data-tip], [data-help], [title]')) element.dispatchEvent(new PointerEvent('pointerover', { bubbles: true }));
    if (!element.closest('[data-tip], [data-help], [title]'))
      found.push('texte coupé sans bulle : « ' + element.textContent.trim().slice(0, 40) + ' » (' +
        String(element.className || element.localName).slice(0, 40) + ')');
  }
  return found;
})()`;
/**
 * (0.6.820, his capture 28) The reading under the screen of the Studio (a take, or the bobine) at the middle of that
 * screen, within 1 px: '' when it is, or when no reading is shown; asked at the end of every step.
 */
const PLAY_CENTRED = `(() => {
  const page = document.getElementById('atelier');
  if (!page || document.body.dataset.view !== 'studio') return '';
  const reel = page.dataset.screen === 'reel',
    play = document.querySelector(reel ? '#bobine-view .montage-play' : '#studio-view .studio-play'),
    block = document.querySelector(reel ? '#bobine-view .montage-screen' : '#studio-view .studio-block.is-preview');
  if (!play || !block || !play.getClientRects().length || !block.getClientRects().length) return '';
  const at = play.getBoundingClientRect(), room = block.getBoundingClientRect(),
    off = at.left + at.width / 2 - (room.left + room.width / 2);
  return Math.abs(off) > 1 ? 'la lecture à ' + off.toFixed(1) + ' px du milieu de son écran' : '';
})()`;
/** (0.6.820) ALIGNED in each mode of the Studio, with each of its models (`every`) or the one in hand. */
const ALIGNED_MODES = every => `(async () => {
  const found = [], pause = () => new Promise(resolve => setTimeout(resolve, 60));
  for (const mode of ['Image', 'Vidéo', 'Son', 'Objet 3D']) {
    document.querySelector('#studio-kinds .kind-tab[aria-label="' + mode + '"]')?.click();
    await pause();
    const pick = () => document.querySelector('#studio-view select.studio-model-pick'),
      ids = ${every} ? [...(pick()?.options ?? [])].map(option => option.value) : [];
    for (const id of ids.length ? ids : [null]) {
      if (id !== null) {
        pick().value = id;
        pick().onchange();
      }
      await pause();
      const name = mode + ' · ' + (pick()?.selectedOptions[0]?.textContent ?? '');
      for (const what of ${ALIGNED}) found.push(name + ' : ' + what);
    }
  }
  document.querySelector('#studio-kinds .kind-tab[aria-label="Image"]')?.click();
  return found;
})()`;
/**
 * (0.6.528) A cube in a GLB, as runner/objects/glb.py writes an object: POSITION, NORMAL, COLOR_0 (bytes), indices of
 * 32 bits; a colour per face, for a drag to change what is seen. Written by this check, never kept in the repository.
 */
/** (0.6.614) One second of sound, a tone that comes and goes: a WAV of 16 bits at 22 050 Hz, made here. */
function toneWav() {
  const rate = 22050,
    data = Buffer.alloc(rate * 2);
  for (let at = 0; at < rate; at++) {
    const time = at / rate,
      level = Math.sin(Math.PI * time) * 0.5;
    data.writeInt16LE(Math.round(Math.sin(2 * Math.PI * 440 * time) * level * 32767), at * 2);
  }
  const head = Buffer.alloc(44);
  head.write('RIFF', 0);
  head.writeUInt32LE(36 + data.length, 4);
  head.write('WAVE', 8);
  head.write('fmt ', 12);
  head.writeUInt32LE(16, 16);
  head.writeUInt16LE(1, 20);
  head.writeUInt16LE(1, 22);
  head.writeUInt32LE(rate, 24);
  head.writeUInt32LE(rate * 2, 28);
  head.writeUInt16LE(2, 32);
  head.writeUInt16LE(16, 34);
  head.write('data', 36);
  head.writeUInt32LE(data.length, 40);
  return Buffer.concat([head, data]);
}
function cubeGlb() {
  const faces = [
      [[1, 0, 0], [0, 1, 0], [0, 0, 1], [201, 143, 122]],
      [[-1, 0, 0], [0, 0, 1], [0, 1, 0], [122, 160, 201]],
      [[0, 1, 0], [0, 0, 1], [1, 0, 0], [230, 222, 205]],
      [[0, -1, 0], [1, 0, 0], [0, 0, 1], [90, 80, 78]],
      [[0, 0, 1], [1, 0, 0], [0, 1, 0], [140, 190, 120]],
      [[0, 0, -1], [0, 1, 0], [1, 0, 0], [200, 180, 90]],
    ],
    positions = [],
    normals = [],
    colours = [],
    indices = [];
  for (const [normal, u, v, colour] of faces) {
    const first = positions.length / 3;
    for (const [a, b] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
      positions.push(...normal.map((n, k) => (n + a * u[k] + b * v[k]) * 0.5));
      normals.push(...normal);
      colours.push(...colour, 255);
    }
    indices.push(first, first + 1, first + 2, first, first + 2, first + 3);
  }
  const arrays = [
      new Float32Array(positions),
      new Float32Array(normals),
      new Uint8Array(colours),
      new Uint32Array(indices),
    ],
    pieces = arrays.map(array => Buffer.from(array.buffer));
  let offset = 0;
  const views = pieces.map(piece => {
    offset += piece.length;
    return { buffer: 0, byteOffset: offset - piece.length, byteLength: piece.length };
  });
  const count = positions.length / 3,
    gltf = {
      asset: { version: '2.0', generator: 'Moodix' },
      scene: 0,
      scenes: [{ nodes: [0] }],
      nodes: [{ mesh: 0 }],
      meshes: [{ primitives: [{ attributes: { POSITION: 0, NORMAL: 1, COLOR_0: 2 }, indices: 3, mode: 4 }] }],
      buffers: [{ byteLength: offset }],
      bufferViews: views,
      accessors: [
        { bufferView: 0, componentType: 5126, count, type: 'VEC3', min: [-0.5, -0.5, -0.5], max: [0.5, 0.5, 0.5] },
        { bufferView: 1, componentType: 5126, count, type: 'VEC3' },
        { bufferView: 2, componentType: 5121, normalized: true, count, type: 'VEC4' },
        { bufferView: 3, componentType: 5125, count: indices.length, type: 'SCALAR' },
      ],
    };
  let text = Buffer.from(JSON.stringify(gltf));
  text = Buffer.concat([text, Buffer.alloc((4 - (text.length % 4)) % 4, 0x20)]);
  const binary = Buffer.concat(pieces),
    words = values => Buffer.from(new Uint32Array(values).buffer);
  return Buffer.concat([
    words([0x46546c67, 2, 28 + text.length + binary.length]),
    words([text.length, 0x4e4f534a]),
    text,
    words([binary.length, 0x004e4942]),
    binary,
  ]);
}

const data = await mkdtemp(join(tmpdir(), 'moodix-check-data-')),
  profile = await mkdtemp(join(tmpdir(), 'moodix-check-browser-'));
// La reprise de Moodix lit les fiches écrites par les étapes dans ce dossier temporaire.
const former = await mkdtemp(join(tmpdir(), 'moodix-check-ancien-')),
  isolated = { windowsHide: true, env: { ...process.env, MOODIX_CONFIGURATION: join(data, 'configuration'), MOODIX_COFFRE: 'memoire' } };
async function putTake(take) {
  const folder = join(former, 'history', take.conversationId, 'generated', take.id);
  await mkdir(folder, { recursive: true });
  await writeFile(join(folder, 'manifest.json'), JSON.stringify({ version: 1, mediaType: 'image', ...take }));
}
// A LLM registered, so that the message box is there (without one, the card of the first launch
// takes its place: tests/etats.mjs). Its files need not exist: nothing starts it here.
await writeFile(
  join(former, 'config.json'),
  JSON.stringify({
    enginePath: join(data, 'llama-server.exe'),
    modelPath: join(data, 'modele.gguf'),
    projectorPath: '',
    contextSize: 8192,
    maxOutputTokens: 4096,
    gpuLayers: 999,
  }),
);
// The server in a process of its own: its work in the background (status, folders) must not hold
// up the messages of the browser here.
execFileSync(program, ['reprendre', former, '--data-dir', data], { ...isolated, stdio: ['ignore', 'ignore', 'inherit'] });
const server = spawn(program, ['serve', '--port', '0', '--data-dir', data, '--models-dir', join(data, 'models'), '--public-dir', fileURLToPath(new URL('../public', import.meta.url))], {
  ...isolated,
  stdio: ['ignore', 'pipe', 'pipe'],
});
process.once('exit', () => server.kill());
server.stderr.on('data', chunk => process.stderr.write(chunk));
const app = {
  url: await new Promise((resolve, reject) => {
    let said = '';
    const read = chunk => {
      said += chunk;
      const found = said.match(/http:\/\/127\.0\.0\.1:\d+/);
      if (found) {
        server.stdout.off('data', read);
        server.stderr.off('data', read);
        resolve(found[0]);
      }
    };
    server.stdout.on('data', read);
    server.stderr.on('data', read);
    server.once('error', reject);
    server.once('exit', code => reject(new Error('le serveur s’est arrêté (' + code + ')')));
    setTimeout(() => reject(new Error('le serveur ne répond pas')), 20000).unref();
  }),
  close: async () => server.kill(),
};
// (`--fluidity=window`) A real window, drawn by the graphics card and never held back for being
// behind another, so that the waits between two frames are those a user would see.
const shown =
  WINDOW
    ? ['--window-size=1440,900', '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding', '--disable-features=CalculateNativeWinOcclusion']
    : // (0.6.148) Without a window. `MOODIX_CHECK_NO_GPU=1`: without the graphics card too, when it is
      // busy elsewhere (his game, 20/11: « laisse le GPU pendant que je joue »). The page is slower then:
      // the card of a clip of the chat is drawn again just after « Espace sur ▶ », about one time in
      // two, and those two steps fail (its video loaded again, still on « Lire »).
      ['--headless=new', ...(process.env.MOODIX_CHECK_NO_GPU === '1' ? ['--disable-gpu'] : [])];
// (0.6.452) The microphone of the dictation: the browser's own, which beeps, allowed without its question.
const chrome = spawn(
  browser,
  [
    ...shown,
    '--mute-audio',
    '--use-fake-device-for-media-stream',
    '--use-fake-ui-for-media-stream',
    '--remote-debugging-port=0',
    `--user-data-dir=${profile}`,
    '--no-first-run',
    '--no-default-browser-check',
    'about:blank',
  ],
  { stdio: 'ignore', windowsHide: !WINDOW },
);
const problems = [];
// (MOODIX_CHECK_STYLES) Ce que la comparaison a trouvé, dit aussi quand une étape arrête tout avant la fin.
let sayStyles = () => {};
let socket,
  step = 'chargement';
// (0.6.890) The loadings Windows refused for want of room (see `Log.entryAdded`).
let refused = 0;
async function finish(code) {
  await others?.arreter();
  socket?.close();
  chrome.kill();
  await app.close().catch(() => {});
  await pause(600);
  await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => {});
  await rm(data, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => {});
  await rm(former, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => {});
  process.exit(code);
}
// (A part whose check is gone ends too, with its browser and its folders.)
sansControle(() => void finish(1));
try {
  const takeIn = () => development('essai/reprendre', { dossier: former });
  const shippedStudio = {
    enabled: true,
    ...(await development('essai/studio', {})),
    styles: ['grain-argentique.safetensors', 'portrait-doux.safetensors', 'styles\\lumiere-70s.safetensors'],
    presets: {},
  };
  // The browser says its port in its profile once it listens.
  let port;
  for (let attempt = 0; attempt < 80 && !port; attempt++) {
    await pause(150);
    port = (await readFile(join(profile, 'DevToolsActivePort'), 'utf8').catch(() => '')).split('\n')[0].trim();
  }
  if (!port) throw new Error('le navigateur n’a pas ouvert son port de pilotage');
  let page;
  for (let attempt = 0; attempt < 40 && !page; attempt++) {
    page = (await fetch(`http://127.0.0.1:${port}/json/list`).then(response => response.json()).catch(() => [])).find(target => target.type === 'page');
    if (!page) await pause(150);
  }
  socket = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    socket.onopen = resolve;
    socket.onerror = reject;
  });
  let id = 0;
  const pending = new Map();
  const flying = new Map();
  // (MOODIX_CHECK_RULES) The sheets by the name the browser gives each, and the rules used, by sheet.
  const sheetNames = new Map(),
    rulesUsed = new Map();
  // (MOODIX_CHECK_SEEN) What was seen so far, and the reading of one step.
  const seenLines = new Set(),
    seenOf = SEEN ? await readFile(process.env.MOODIX_CHECK_SEEN_OF, 'utf8') : '[]',
    SEEN_NOW = `(() => {
      const named = element => element.localName + (element.id ? '#' + element.id : '') +
        (typeof element.className === 'string' && element.className.trim() ? '.' + element.className.trim().split(/\\s+/).sort().join('.') : '');
      const out = [];
      for (const { select, pseudo = [''], properties } of ${seenOf})
        for (const element of document.querySelectorAll(select)) {
          // (0.6.882) Not while one of its transitions runs, or one of what holds it: a colour or a size half-way
          // would be said once in one run, never in the other.
          if ([element, element.parentElement, element.parentElement?.parentElement].some(one =>
            one?.getAnimations().some(move => move instanceof CSSTransition && move.playState === 'running'))) continue;
          const where = (element.parentElement ? named(element.parentElement) + ' > ' : '') + named(element);
          for (const part of pseudo) {
            const style = getComputedStyle(element, part || null);
            if (part && /^(none|normal)$/.test(style.content)) continue;
            for (const property of properties) out.push(where + part + ' | ' + property + ': ' + style.getPropertyValue(property));
          }
        }
      return [...new Set(out)];
    })()`;
  const takeRules = async () => {
    for (const rule of (await send('CSS.takeCoverageDelta')).coverage ?? []) {
      if (!rule.used) continue;
      const name = sheetNames.get(rule.styleSheetId) ?? '?';
      if (!rulesUsed.has(name)) rulesUsed.set(name, new Set());
      rulesUsed.get(name).add(rule.startOffset + '-' + rule.endOffset);
    }
  };
  // Whether the page was asked again and has not said itself loaded yet: the one that leaves is not the one to ask.
  let loading = false;
  // (0.6.900) What the browser traces while a step asks it to (styledBy): its events, and what ends their reading.
  let traced = null,
    tracedOver = null;
  socket.onmessage = event => {
    const message = JSON.parse(event.data);
    if (message.method === 'Tracing.dataCollected') return void traced?.push(...message.params.value);
    if (message.method === 'Tracing.tracingComplete') return void tracedOver?.();
    // (0.6.877) The requests under way (wait, below): a request that left, one that ended. Not what stays open by
    // nature (a stream of events), nor what the page asks itself (fetch): the browser never says « ended » of an
    // answer nobody reads (api('studio/release') and others leave theirs), so the page counts those (RESTING).
    if (message.method === 'Network.requestWillBeSent') {
      if (!/^(EventSource|WebSocket|Fetch)$/.test(message.params.type ?? ''))
        flying.set(message.params.requestId, { at: Date.now(), media: message.params.type === 'Media' });
      return;
    }
    if (message.method === 'Network.loadingFinished' || message.method === 'Network.loadingFailed') {
      flying.delete(message.params.requestId);
      return;
    }
    if (message.method === 'CSS.styleSheetAdded') {
      sheetNames.set(message.params.header.styleSheetId, message.params.header.sourceURL.split('/').pop());
      return;
    }
    // The page asked again (Page.reload, Page.navigate: `send`, below) is there once it says itself loaded.
    if (message.method === 'Page.loadEventFired') {
      loading = false;
      return;
    }
    // (0.6.466) The creation the steps of the queue of the Studio simulate (studioQueue): this copy makes none.
    if (message.method === 'Fetch.requestPaused' && creation && CREATION.test(message.params.request.url))
      return void creationPaused(message.params);
    if (message.id && pending.has(message.id)) {
      pending.get(message.id)(message);
      pending.delete(message.id);
    } else if (message.method === 'Fetch.requestPaused' && laidOut && !/\/api\/dictation(\/|\?|$)/.test(message.params.request.url))
      // The tools of the Studio, while the steps that lay it out are under way (shippedStudio); the
      // steps that simulate the answers of a model have their own (paused, below), the dictation too.
      // (0.6.261) What the actions of a take can do, for the steps of the loupe and of the column:
      // Agrandir, not Animer.
      socket.send(
        JSON.stringify({
          id: ++id,
          method: 'Fetch.fulfillRequest',
          params: {
            requestId: message.params.requestId,
            responseCode: 200,
            responseHeaders: [{ name: 'Content-Type', value: 'application/json; charset=utf-8' }],
            body: Buffer.from(JSON.stringify(message.params.request.url.includes('/api/tools/actions') ? { upscale: ['image', 'video'] } : (studioGiven ?? shippedStudio))).toString('base64'),
          },
        }),
      );
    else if (message.method === 'Page.javascriptDialogOpening')
      // « Quitter la page ? » (a draft in the message box): left, as a user would.
      socket.send(JSON.stringify({ id: ++id, method: 'Page.handleJavaScriptDialog', params: { accept: true } }));
    else if (message.method === 'Runtime.exceptionThrown')
      problems.push([step, 'exception', message.params.exceptionDetails.exception?.description?.split('\n')[0] ?? message.params.exceptionDetails.text]);
    else if (message.method === 'Runtime.consoleAPICalled' && message.params.type === 'error')
      problems.push([step, 'console', message.params.args.map(arg => arg.value ?? arg.description).join(' ').slice(0, 300)]);
    else if (message.method === 'Log.entryAdded' && message.params.entry.level === 'error') {
      // (0.6.890) « ERR_NO_BUFFER_SPACE »: Windows had no room for one more connection of this browser (several
      // hundred thumbnails asked at once, a check run just after another). Not an answer of Moodix: counted and said
      // at the end, never a failure. Every other loading that fails still is one, and a step whose picture is missing
      // still fails by what it measures.
      if (/net::ERR_NO_BUFFER_SPACE\b/.test(message.params.entry.text)) refused++;
      else problems.push([step, 'chargement', (message.params.entry.text + ' ' + (message.params.entry.url ?? '')).slice(0, 300)]);
    }
    else if (message.method === 'Fetch.requestPaused') void paused(message.params);
  };
  /**
   * (0.6.95) While a step simulates them (`simulated`), the answers of the model and the tools of
   * the Studio, which this copy of the server does not have (no LLM, no Python): the Studio's tools,
   * the stream of each answer in turn, a model ready in its status. Anything else goes to the server.
   */
  let simulated = null;
  // Whether the steps that lay the Studio out with the shipped workflows are under way.
  let laidOut = false;
  // (0.6.474) The tools of the Studio a step gives in their place meanwhile (stillInPlace: a model not on this computer,
  // the engine that starts); none: the shipped ones.
  let studioGiven = null;
  // (0.6.452) While the steps of the dictation simulate its model (dictationSteps): the words it writes, and the type
  // of each sound the page posted (its WAV is read in the page: a body of a Blob is not shown to Fetch).
  let dictationSaid = null,
    // (23/12) Les mots pendant qu'on parle : ce que l'aperçu répond, sinon il s'arrête.
    dictationLive = null;
  const dictationPosted = [];
  // (0.6.466) A creation of the Studio, simulated for the steps of its queue (studioQueue): its requests answered here,
  // the take under way said by /api/status as the server says it. `fail`: the reason its next answer gives; `asked`:
  // the prompts of the requests that went.
  let creation = null;
  const CREATION = /\/api\/(tools\/(action|revise|execute|job|cancel)|status|file(\/\w+)?)(\?|$)/,
    OVER = new Set(['done', 'error', 'cancelled']);
  /** (studioQueue) La file imitée avance : la création finie s'en va ou garde sa raison, la première qui attend se fait. */
  function fileNext() {
    const { file, job } = creation,
      now = file.elements.find(item => item.etat === 'encours');
    if (now && OVER.has(job?.state)) {
      if (job.state === 'error') Object.assign(now, { etat: 'echec', erreur: job.error });
      else file.elements = file.elements.filter(item => item !== now);
    }
    const next = !file.pause && !file.elements.some(item => item.etat === 'encours') && file.elements.find(item => item.etat === 'attend');
    if (next) {
      creation.job = { id: 'travail-' + next.id, state: 'generating', progress: 'Génération', fraction: 0.46, elapsed: { ms: 72000, running: true }, media: 'image', workflowName: 'Krea 2', studio: true };
      Object.assign(next, { etat: 'encours', jobId: creation.job.id });
    }
  }
  async function creationPaused({ requestId, request, responseStatusCode }) {
    const answer = value =>
      send('Fetch.fulfillRequest', {
        requestId,
        responseCode: 200,
        responseHeaders: [{ name: 'Content-Type', value: 'application/json; charset=utf-8' }],
        body: Buffer.from(JSON.stringify(value)).toString('base64'),
      });
    try {
      const url = request.url,
        job = creation.job;
      if (responseStatusCode !== undefined) {
        const { body, base64Encoded } = await send('Fetch.getResponseBody', { requestId }),
          status = JSON.parse(base64Encoded ? Buffer.from(body, 'base64').toString('utf8') : body);
        return await answer({ ...status, toolJob: job && !OVER.has(job.state) ? job : null });
      }
      // La file du serveur (GET, POST /api/file, et ses gestes) : une création se fait à la fois, dite sur le fil à chaque
      // demande.
      if (/\/api\/file(\/|$|\?)/.test(url) && creation.file) {
        const file = creation.file,
          body = JSON.parse(request.postData || '{}'),
          gesture = url.match(/\/api\/file\/(\w+)/)?.[1];
        let given = null;
        if (gesture === 'pause') file.pause = body.pause;
        else if (gesture === 'retirer') file.elements = file.elements.filter(item => item.id !== body.id);
        else if (gesture === 'vider') file.elements = file.elements.filter(item => item.etat === 'encours');
        else if (request.method === 'POST') {
          given = { id: 'file-' + creation.asked.length, etat: 'attend', conversationId: body.conversationId, projet: body.project, media: 'image', workflowName: 'Krea 2', prompt: creation.asked.at(-1), origine: 'studio', creeLe: new Date().toISOString() };
          file.elements.push(given);
        }
        fileNext();
        return await answer(given ? { element: given } : file);
      }
      if (/\/api\/tools\/action$/.test(url)) {
        const { name = 'create_image', arguments: args = {} } = JSON.parse(request.postData || '{}'),
          at = creation.asked.push(String(args.prompt ?? ''));
        creation.proposal = {
          requestId: 'demande-file-' + at,
          approvalToken: 'jeton-file',
          tool: name,
          call: {
            id: 'call_file' + String(at).padStart(20, '0'),
            type: 'function',
            function: { name, arguments: JSON.stringify(args) },
          },
          args,
          workflowName: 'Krea 2',
          plan: { prompt: String(args.prompt ?? ''), parameters: { width: 1344, height: 768 } },
        };
        // (0.6.714) A creation of a CLOUD model (studioCloud): what was asked, its model, its price, its agreement.
        creation.lastArgs = args;
        if (creation.cloud)
          Object.assign(creation.proposal, { workflowName: creation.cloud.model, mediaType: 'video', autoAllow: false, cloud: creation.cloud });
        return await answer(creation.proposal);
      }
      if (/\/api\/tools\/revise$/.test(url)) return await answer(creation.proposal);
      if (/\/api\/tools\/execute$/.test(url)) {
        // (0.6.714) What « Générer » sent (studioCloud: the agreement of a CLOUD creation, only with the click).
        creation.executed?.push(JSON.parse(request.postData || '{}'));
        creation.job = {
          id: 'travail-file-' + creation.asked.length,
          state: 'generating',
          progress: 'Génération · 5/8',
          fraction: 0.46,
          elapsed: { ms: 72000, running: true },
          media: 'image',
          workflowName: 'Krea 2',
          studio: true,
        };
        return await answer(creation.job);
      }
      if (/\/api\/tools\/cancel$/.test(url)) {
        if (job && !OVER.has(job.state)) job.state = 'cancelled';
        return await answer({ cancelled: true });
      }
      // /api/tools/job: the take under way, or how it ended; refused once `fail` is said.
      if (job && creation.fail && !OVER.has(job.state)) {
        Object.assign(job, { state: 'error', error: creation.fail });
        creation.fail = '';
      }
      return await answer(job);
    } catch {
      // The page has moved on (a request cancelled): nothing to answer.
    }
  }
  /**
   * (Réécriture en Rust) The program of MOODIX_CHECK_SERVEUR leads a turn itself (`POST /api/tours`, rust/ARCHITECTURE.md
   * § 7): the page never asks /api/chat, and the server shows the turn on its stream of events. While a step imitates
   * the model (`simulated`), the turn is imitated in its place: each answer of `simulated.replies` is said on the
   * stream as the turn of the server says it, read by the server in the very type its loop publishes (EvenementTour,
   * `POST /api/essai/fil`: an event it cannot say fails the step), and the conversation is written as that turn writes
   * it. These steps check what the page shows; the turn itself is checked by rust/juge/boucle.mjs.
   */
  const tours = new Map();
  let toursMade = 0;
  // (21/12) The messages written while an imitated turn answers: they wait (rust/ARCHITECTURE.md § 7, la boîte
  // d'arrivée), are changed or withdrawn by the page, and leave at the next answer of the model (`livres`).
  const attentes = [];
  let attentesFaites = 0;
  async function development(route, body) {
    const { token } = await (await fetch(app.url + '/api/bootstrap?brief=1')).json(),
      response = await fetch(app.url + '/api/' + route, {
        method: route.startsWith('essai/') || body !== undefined ? 'POST' : 'GET',
        headers: { Authorization: 'Bearer ' + token, ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      });
    if (!response.ok && !(response.status === 404 && route.startsWith('history/')))
      throw new Error(`${route} : ${response.status} ${await response.text()}`);
    return response.ok ? response.json() : null;
  }
  /**
   * (21/12) The conversations kept (Paramètres) set to `on`, the tabs kept by the page read before: what they were, for
   * `putBack`. A step that writes conversations by the server and opens them: the page reloaded reads them.
   */
  async function keptForAStep(on) {
    const history = (await development('bootstrap'))?.preferences?.saveHistory === true,
      tabs = await js(`localStorage.getItem('moodix.onglets.ouverts')`);
    // What the page keeps of its tab as it goes (its conversation, its project, its view: fenetre/retour.mjs),
    // at the reload that follows: given back at the last one (putBack).
    await js(`(() => { addEventListener('pagehide', () => localStorage.setItem('essai.onglet', sessionStorage.getItem('moodix.onglet') ?? 'null'));
      return true; })()`);
    await development('preferences', { saveHistory: on });
    return { history, tabs };
  }
  /** The page reloaded, ready with its open tab. */
  async function reloaded() {
    await send('Page.reload');
    await wait(1000);
    const ready = await until(() => js(`document.documentElement.dataset.ready === 'true' && !!document.querySelector('#bar-tabs .onglet.ouvert')`).catch(() => false), 15000);
    await wait(500);
    return ready === true;
  }
  /** As before the step (keptForAStep): the conversations kept or not, the tabs, the page reloaded. */
  async function putBack(kept) {
    await js(`(() => { const tabs = ${JSON.stringify(kept.tabs)};
      if (tabs === null) localStorage.removeItem('moodix.onglets.ouverts'); else localStorage.setItem('moodix.onglets.ouverts', tabs);
      addEventListener('pagehide', () => {
        sessionStorage.setItem('moodix.onglet', localStorage.getItem('essai.onglet') ?? 'null');
        localStorage.removeItem('essai.onglet');
      });
      return true; })()`);
    await development('preferences', { saveHistory: kept.history });
    return reloaded();
  }
  /** What the page answers a turn (`POST /api/tours/{id}/reponse`), in the form that route takes. */
  const answerOf = body =>
    body && typeof body === 'object' && !Array.isArray(body) &&
    (['execute', 'deny', 'cancel'].includes(body.decision)
      ? typeof body.requestId === 'string' && body.requestId.length > 0
      : body.decision === undefined && Boolean(body.said) && typeof body.said === 'object' && !Array.isArray(body.said));
  async function imitateTour(id, asked) {
    const tour = tours.get(id),
      conversationId = asked.conversationId,
      say = evenement => development('essai/fil', { tour: id, conversationId, evenement }),
      // (23/12) The steps of a work of the agent (`request.etapes`), said by every state that follows.
      faites = [],
      view = (etat, more = {}) => ({ id, conversationId, etat, texte: '', raisonnement: '', note: '', attente: null, creation: null, fin: null, ...(faites.length ? { etapes: [...faites], ms: 1000 * faites.length } : {}), ...more }),
      etat = (name, more) => say({ quoi: 'etat', etat: name, tour: view(name, more) }),
      kept = await development('history/' + encodeURIComponent(conversationId)),
      messages = [...(kept?.messages ?? []), ...(asked.avant ?? []), asked.message];
    let avant = 0,
      livre = false;
    // As the turn writes the conversation (moodix-boucle, `ecrire`): its project, its instructions, unfinished until its end.
    const save = async incomplete => {
      const now = await development('history/' + encodeURIComponent(conversationId));
      await development('history/save', {
        id: conversationId,
        messages,
        incomplete,
        instructions: asked.instructions ?? '',
        projectId: asked.project || 'inbox',
        ...(Number.isInteger(now?.revision) ? { revision: now.revision } : {}),
      });
    };
    // (22/12) A stop asked before the turn listens is kept, as the server keeps it (its Annulation): lost, on a busy
    // computer, this turn never ended and every step after it failed.
    const answered = () =>
      new Promise(resolve => {
        tour.answer = resolve;
        if (tour.stopped) resolve({ stop: true });
      });
    const done = { rendu: false, modeleAbsent: false, complet: true };
    try {
      await save(true);
      await etat('recu');
      await etat('contexte');
      for (;;) {
        await etat('modele');
        // (21/12) The answer held while the step writes beside it; then what waits leaves first, as the turn of the
        // server delivers it before the model answers.
        const porte = simulated?.retenir;
        if (porte) {
          simulated.retenir = null;
          // (Interrupted meanwhile: it ends there, what waits stays.)
          const said = await Promise.race([porte.then(() => null), answered()]);
          if (said?.stop) throw said;
        }
        const partis = attentes.filter(attente => attente.conversationId === conversationId);
        if (partis.length) {
          attentes.splice(0, attentes.length, ...attentes.filter(attente => attente.conversationId !== conversationId));
          // (23/12) What Moodix kept since the message before ends there, with its own time (`finir_le_bloc`).
          const bloc = messages.slice(messages.findLastIndex(message => message.role === 'user') + 1).findLast(message => message.role === 'assistant');
          if (bloc) bloc.bilan = { ms: 1000 * faites.length - avant, suite: true };
          if (bloc) avant = 1000 * faites.length;
          livre = true;
          messages.push(...partis.map(attente => attente.message));
          await save(true);
          await say({ quoi: 'livres', arrivees: partis, ...(bloc ? { bilan: bloc.bilan } : {}) });
        }
        const reply = simulated?.replies.shift() ?? simulated?.silence ?? 'data: [DONE]\n\n',
          chunks = reply.split('\n\n').map(frame => frame.replace(/^data: /, '')).filter(frame => frame && frame !== '[DONE]').map(frame => JSON.parse(frame));
        let words = '',
          finish = 'stop',
          request = null;
        for (const chunk of chunks) {
          if (chunk.local_tool_request) {
            request = chunk.local_tool_request;
            continue;
          }
          await say({ quoi: 'morceau', morceau: chunk });
          words += chunk.choices?.[0]?.delta?.content ?? '';
          finish = chunk.choices?.[0]?.finish_reason || finish;
        }
        if (!request) {
          const ms = 1000 * faites.length,
            bloc = avant ? { ms: ms - avant } : null;
          messages.push({ role: 'assistant', content: words, ...(ms ? { bilan: bloc ?? { ms } } : {}) });
          await save(false);
          await say({ quoi: 'fin-de-reponse', note: '', fin: finish });
          await etat('fini', { fin: done, ...(ms ? { bilan: { ms } } : {}), ...(bloc ? { bloc } : {}) });
          return;
        }
        messages.push({ role: 'assistant', content: words, tool_calls: [request.call] });
        await save(true);
        await etat('outil');
        // (Asked for before the call is said: the page may answer before the next event leaves.)
        const answer = answered();
        await say({ quoi: 'appel', demande: request });
        const result = content => messages.push({ role: 'tool', tool_call_id: request.call.id, content });
        if (request.etapes) {
          // (23/12) A tool of the agent: its steps go on the message that called it; the next answer waits for the step
          // (`apresLOutil`, one promise a tool).
          messages.at(-1).etapes = request.etapes;
          faites.push(...request.etapes);
          result('1: x');
          await save(true);
          await etat('outil');
          await say({ quoi: 'suite', note: '' });
          simulated.retenir = simulated.apresLOutil.shift();
          continue;
        }
        if (simulated.creee) {
          // (23/12) A creation made without a proposal, its result given by the step (`creee`, a promise): what was written
          // meanwhile opens the next answer (moodix-boucle, conduite/creation.rs, then `relancer`), held until the page follows it.
          result(await simulated.creee);
          simulated.creee = null;
          await save(true);
          await etat('outil');
          await say({ quoi: 'suite', note: '' });
          const partis = attentes.filter(attente => attente.conversationId === conversationId);
          if (!partis.length) continue;
          attentes.splice(0, attentes.length, ...attentes.filter(attente => !partis.includes(attente)));
          await say({ quoi: 'silence' });
          await save(false);
          await etat('fini', { fin: done });
          const suivant = 'tour-verif-' + ++toursMade,
            nouveaux = partis.map(attente => attente.message);
          tours.set(suivant, { answer: null, conversationId, relance: view('contexte', { id: suivant }) });
          void imitateTour(suivant, { ...asked, avant: nouveaux.slice(0, -1), message: nouveaux.at(-1) });
          return;
        }
        if (request.kind === 'film' && asked.film) {
          // conduite/film.rs : chaque plan est gardé dans une bobine neuve du projet, puis dit ; la conversation sait dès le
          // premier où est le film. La bobine est une vraie, au serveur.
          const projet = asked.project || 'inbox',
            montage = newMontage({ name: (await development('history/' + encodeURIComponent(conversationId)))?.title || 'Film', format: '16:9' }),
            { plans, id: film, name } = montage,
            bobine = { projet, id: film, name },
            coupe = { erreur: 'Le film s’est arrêté en chemin : ce qui était déjà écrit est dans la bobine.' },
            confie = plus => JSON.stringify({ status: 'film_sent', request: request.request, bobine: { project: projet, id: film, name }, message: '', ...plus });
          for (const { text, seconds } of simulated.arrangement.arrangement.add) {
            plans.push({ id: randomUUID(), at: plans.reduce((sum, plan) => sum + plan.to, 0), from: 0, to: seconds, kind: 'video', frame: 'fit', volume: 1, todo: { prompt: text } });
            await development('montages/save', { project: projet, montage });
            if (plans.length === 1) {
              result(confie(coupe));
              await save(true);
              await etat('outil');
            }
            await say({ quoi: 'film-plan', appel: request.call.id, bobine, rang: plans.length, plan: { id: plans.at(-1).id, prompt: text, secondes: seconds } });
          }
          messages.at(-1).content = confie();
          await save(true);
          await say({ quoi: 'film-ecrit', appel: request.call.id, bobine, total: plans.length, complet: true, enFile: 0 });
          await save(false);
          await etat('fini', { fin: done });
          return;
        }
        if (request.kind === 'film') {
          // Demandé du Studio (notes::film_propose) : la page le pose sur la bobine ouverte.
          result(JSON.stringify({ status: 'film_proposed', request: request.request,
            message: 'Ce film attend dans la conversation d’être posé dans la Bobine, la page de montage : rien n’est créé ici. N’écris rien de plus et n’appelle aucun outil pour ce film.' }));
          await save(true);
          await etat('outil');
          await say({ quoi: 'film', demande: request, garde: messages.at(-1), mots: words });
          await save(false);
          await etat('fini', { fin: done });
          return;
        }
        if (request.kind === 'remarks' || request.kind === 'choice') {
          await etat('attente', { attente: request });
          const said = await answer;
          if (said.stop) throw said;
          result(JSON.stringify(said.said));
          await save(true);
          await etat('outil');
          await say({ quoi: 'suite', note: '' });
          continue;
        }
        // A proposal: shown, then decided by the page (moodix-boucle, conduite/creation.rs).
        await etat('effet');
        await say({ quoi: 'proposition', demande: request });
        await etat('attente', { attente: request });
        const decided = await answer;
        if (decided.stop) throw decided;
        if (decided.decision === 'execute') {
          problems.push([step, 'imitation', 'une proposition imitée acceptée : rien n’est prévu pour la créer']);
          throw { stop: true };
        }
        // moodix_agent::creation::refusee, then its question (avec_question).
        result(JSON.stringify({
          status: 'denied',
          ...(decided.decision === 'cancel' ? { cancelled: 'card' } : {}),
          message: 'L’utilisateur a refusé cette génération. Ne réessaie pas sans nouvelle demande.',
          ...(request.question ? { question: request.question } : {}),
        }));
        await save(true);
        await etat('outil');
        await say({ quoi: 'refusee', question: request.question ?? '' });
        await save(false);
        await etat('fini', { fin: done });
        return;
      }
    } catch (error) {
      if (error?.stop) {
        await save(true).catch(() => {});
        // (Nothing received: the message goes back to the box, as the server says it.)
        const rendu = !livre && messages.at(-1)?.role === 'user';
        await etat('interrompu', { fin: { rendu, modeleAbsent: false, complet: false } }).catch(() => {});
      } else problems.push([step, 'imitation', String(error?.message ?? error).slice(0, 300)]);
    } finally {
      tours.delete(id);
    }
  }
  /** The requests of a turn (`/api/tours…`) while a step imitates the model; anything else goes to the server. */
  async function pausedTour({ requestId, request }) {
    const answer = (body, code) =>
      send('Fetch.fulfillRequest', { requestId, responseCode: code, responseHeaders: [{ name: 'Content-Type', value: 'application/json; charset=utf-8' }], body: Buffer.from(body).toString('base64') });
    const path = new URL(request.url).pathname,
      body = request.postData ? JSON.parse(request.postData) : null;
    // (21/12) Written while a turn of its conversation answers: it waits.
    if (request.method === 'POST' && path === '/api/tours' && [...tours.values()].some(tour => tour.conversationId === body.conversationId)) {
      const attente = { id: ++attentesFaites, conversationId: body.conversationId, message: body.message, deposeLe: '' };
      attentes.push(attente);
      await answer(JSON.stringify({ enAttente: attente }), 202);
      return true;
    }
    const [, numero, geste] = path.match(/^\/api\/arrivees\/(\d+)\/(modifier|retirer)$/) ?? [];
    if (numero) {
      const attente = attentes.find(a => a.id === Number(numero));
      if (!attente) {
        await answer('{"error":"Ce message est déjà parti à Moodix AI.","code":"arrivee-deja-partie"}', 409);
        return true;
      }
      if (geste === 'retirer') attentes.splice(attentes.indexOf(attente), 1);
      else attente.message = body.message;
      await answer(JSON.stringify(geste === 'retirer' ? { retire: attente.id } : { arrivee: attente }), 200);
      return true;
    }
    if (request.method === 'GET' && path === '/api/arrivees') {
      const conversation = new URL(request.url).searchParams.get('conversation');
      await answer(JSON.stringify({ arrivees: attentes.filter(a => a.conversationId === conversation) }), 200);
      return true;
    }
    if (request.method === 'GET') {
      // The answer that waiting messages began (above): the page asks for it, then follows it.
      const conversation = new URL(request.url).searchParams.get('conversation'),
        relances = [...tours.values()].map(tour => tour.relance).filter(Boolean),
        parConversation = relances.find(relance => relance.conversationId === conversation),
        parId = relances.find(relance => path === '/api/tours/' + relance.id);
      if (!parConversation && !parId) return false;
      if (parId) simulated.suivi = true;
      await answer(JSON.stringify(parId ?? { tour: parConversation }), 200);
      return true;
    }
    if (request.method === 'POST' && path === '/api/tours') {
      const id = 'tour-verif-' + ++toursMade;
      tours.set(id, { answer: null, conversationId: body.conversationId });
      await answer(JSON.stringify({ id, conversationId: body.conversationId, etat: 'recu', texte: '', raisonnement: '', note: '', attente: null, creation: null, fin: null }), 202);
      void imitateTour(id, body);
      return true;
    }
    const [, id, what] = path.match(/^\/api\/tours\/([^/]+)\/(reponse|arreter)$/) ?? [];
    if (!id || !tours.has(id)) return false;
    if (what === 'reponse' && !answerOf(body)) {
      problems.push([step, 'imitation', 'réponse d’un tour hors de la forme que la route prend : ' + JSON.stringify(body).slice(0, 200)]);
      await answer('{"error":"Demande invalide."}', 400);
      return true;
    }
    if (what === 'arreter') tours.get(id).stopped = true;
    tours.get(id).answer?.(what === 'arreter' ? { stop: true } : body);
    await answer('{}', what === 'reponse' && body.decision ? 202 : 200);
    return true;
  }
  async function paused({ requestId, request, responseStatusCode, responseHeaders }) {
    const answer = (body, type = 'application/json; charset=utf-8') =>
      send('Fetch.fulfillRequest', {
        requestId,
        responseCode: 200,
        responseHeaders: [{ name: 'Content-Type', value: type }],
        body: Buffer.from(body).toString('base64'),
      });
    try {
      if (dictationSaid !== null && /\/api\/dictation(\/|\?|$)/.test(request.url)) {
        if (/\/api\/dictation\/transcribe$/.test(request.url)) {
          dictationPosted.push(Object.entries(request.headers ?? {}).find(([name]) => /^content-type$/i.test(name))?.[1] ?? '');
          // (A moment, as the engine takes: « Transcription… » is seen.)
          await pause(700);
          return await answer(JSON.stringify({ text: dictationSaid, seconds: 1, spent: 0.7 }));
        }
        if (/\/api\/dictation\/warm$/.test(request.url)) return await answer('{}');
        if (/\/api\/dictation\/live$/.test(request.url))
          return await answer(JSON.stringify(dictationLive ? { kept: '', text: dictationLive, taken: 0, wait: 300, next: {} } : { stop: true }));
        return await answer(
          JSON.stringify({
            installed: true,
            model: { name: 'Qwen3-ASR 1.7B', bytes: 2806809248, left: 0, license: { name: 'Apache-2.0', url: '' } },
            job: { state: 'idle', error: '' },
            engine: { state: 'stopped', place: null, card: null, error: '' },
            settings: { language: 'fr', words: '' },
            maxSeconds: 120,
          }),
        );
      }
      if (!simulated) return await send('Fetch.continueRequest', { requestId });
      if (responseStatusCode === undefined && /\/api\/(tours|arrivees)(\/|\?|$)/.test(request.url))
        return (await pausedTour({ requestId, request })) || (await send('Fetch.continueRequest', { requestId }));
      if (responseStatusCode !== undefined) {
        const { body, base64Encoded } = await send('Fetch.getResponseBody', { requestId });
        const status = JSON.parse(base64Encoded ? Buffer.from(body, 'base64').toString('utf8') : body);
        return await send('Fetch.fulfillRequest', {
          requestId,
          responseCode: responseStatusCode,
          responseHeaders,
          body: Buffer.from(JSON.stringify({ ...status, state: 'ready', busy: false })).toString('base64'),
        });
      }
      if (/\/api\/studio(\?|$)/.test(request.url)) return await answer(JSON.stringify(simulated.studio));
      if (/\/api\/chat(\?|$)/.test(request.url)) {
        return await answer(simulated.replies.shift() ?? simulated.silence, 'text/event-stream; charset=utf-8');
      }
      // (0.6.510) The plan of a film handed over to the Bobine, as the chat model would give it.
      if (simulated.arrangement && /\/api\/montages\/arrange$/.test(request.url))
        return await answer(JSON.stringify(simulated.arrangement));
      if (/\/api\/tools\/revise$/.test(request.url) && simulated.revise)
        return await answer(JSON.stringify(simulated.revise(JSON.parse(request.postData || '{}'))));
      if (request.url.includes('/api/tools/')) return await answer('{}');
      return await send('Fetch.continueRequest', { requestId });
    } catch {
      // The page has moved on (a request cancelled): nothing to answer.
    }
  }
  // Each exchange with the browser within a minute: a page that stops answering is an error, said. (Under 20 s, a computer
  // busy with other compilations refused a commit for nothing.)
  const command = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const number = ++id,
        late = setTimeout(() => {
          pending.delete(number);
          reject(new Error(`${step} : ${method} sans réponse en 60 s`));
        }, 60000);
      pending.set(number, message => {
        clearTimeout(late);
        if (message.error) reject(new Error(method + ' : ' + message.error.message));
        else resolve(message.result);
      });
      if (method === 'Page.reload' || method === 'Page.navigate') loading = true;
      socket.send(JSON.stringify({ id: number, method, params }));
    });
  // (0.6.877) A size given to the window has reached the page when this returns: the page may get it some frames
  // after the browser said yes, and a wait asked meanwhile would find it at rest at its former size.
  const send = async (method, params = {}) => {
    const result = await command(method, params);
    if (method === 'Emulation.setDeviceMetricsOverride' && params.width && params.height)
      await until(() => js(`innerWidth === ${params.width} && innerHeight === ${params.height}`).catch(() => false), 2000);
    return result;
  };
  const js = async expression => {
    const result = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (result.exceptionDetails) throw new Error(step + ' : ' + (result.exceptionDetails.exception?.description ?? result.exceptionDetails.text));
    return result.result.value;
  };
  /**
   * (0.6.877, his word of 12/12: the check « dure anormalement longtemps ») Three quarters of its six minutes were
   * fixed waits: 0,7 s after each step, and some 180 more written in the steps, each long enough for the slowest
   * computer. `wait(ms)` now ends as soon as the page is at rest, and after `ms` at the latest, as before: at rest,
   * nothing is under way that could still change what the step looks at before those `ms` are over. That is: no
   * request (the browser says them, above), no timer of the page due before the end of the wait, no transition or
   * animation that ends, no font or media loading, and nothing that moved for REST ms and three frames of the page (a
   * change of the page, a scroll, an event of a media, a key, a click: RESTING, in the page from its first line). What
   * it cannot see end keeps a `pause`: a clip that plays, a clock. A wait always sees a frame of the page go by:
   * what the step did just before may reach the page at its next frame only (a scroll); and a size given to the
   * window is waited for where it is given (`send`).
   */
  const REST = 60;
  const flyingNow = now => {
    // (A media may keep its request open once it has what it shows: after a second it no longer counts.)
    for (const request of flying.values()) if (!request.media || now - request.at < 1000) return 'fichier';
    return '';
  };
  let waits = 0;
  async function wait(ms) {
    const line = TIMES ? (new Error().stack.split('\n')[2]?.match(/:(\d+):\d+\)?$/)?.[1] ?? '?') : '',
      began = Date.now(),
      end = began + ms,
      number = ++waits;
    let held = '';
    for (;;) {
      const left = end - Date.now();
      if (left <= 0) break;
      held =
        (loading ? 'chargement' : '') ||
        flyingNow(Date.now()) ||
        (await js(`window.__resting ? window.__resting(${left}, ${REST}, ${number}) : 'page'`).catch(() => 'page')) ||
        flyingNow(Date.now());
      if (!held) break;
      if (TIMES) {
        const spent = Date.now();
        await new Promise(resolve => setTimeout(resolve, Math.min(20, Math.max(0, end - Date.now()))));
        heldBy.set(held, (heldBy.get(held) ?? 0) + Date.now() - spent);
        continue;
      }
      await new Promise(resolve => setTimeout(resolve, Math.min(20, Math.max(0, end - Date.now()))));
    }
    if (TIMES) {
      const sum = settled.get(line) ?? { times: 0, given: 0, took: 0, held: {} };
      sum.times++;
      sum.given += ms;
      sum.took += Date.now() - began;
      const word = held.split(' ')[0];
      if (held) sum.held[word] = (sum.held[word] ?? 0) + 1;
      settled.set(line, sum);
    }
  }
  const key = async (name, code, keyCode, modifiers = 0) => {
    await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: name, code, windowsVirtualKeyCode: keyCode, modifiers });
    await send('Input.dispatchKeyEvent', { type: 'keyUp', key: name, code, windowsVirtualKeyCode: keyCode, modifiers });
  };
  const click = selector => js(`(() => { const element = document.querySelector(${JSON.stringify(selector)}); if (!element) return false; element.click(); return true; })()`);
  /** (22/12) La question de Moodix à l'écran (composants/question.mjs) : le clavier est sur `mot`, Entrée y répond, elle s'en va. */
  const accepter = async mot => {
    if (!(await until(() => js(`document.activeElement?.matches('dialog.question:modal .bouton.clair') && document.activeElement.textContent === ${JSON.stringify(mot)}`), 1500))) return false;
    for (const type of ['keyDown', 'keyUp']) await send('Input.dispatchKeyEvent', { type, key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, ...(type === 'keyDown' ? { text: '\r' } : {}) });
    return until(() => js(`!document.querySelector('dialog.question:not([id])')`), 1500);
  };
  // (21/12) The Archives opened, their takes read again: from the Archives themselves, their icon leads back first to the
  // face left for them.
  const openArchives = async () => {
    if (await js(`document.body.dataset.view === 'library' && !document.documentElement.dataset.viewMove`)) {
      await click('#library-open');
      await until(() => js(`document.body.dataset.view !== 'library' && !document.documentElement.dataset.viewMove`), 3000);
    }
    return click('#library-open');
  };
  /**
   * (0.6.452) A click of a person at the middle of an element, which the browser counts as one (the sound of the
   * dictation is allowed by it); false when the element is not in sight, or something else is over its middle.
   */
  async function tap(selector) {
    const at = await js(`(() => {
      const element = document.querySelector(${JSON.stringify(selector)}), box = element?.getBoundingClientRect();
      if (!box?.width || !box.height) return null;
      const x = box.left + box.width / 2, y = box.top + box.height / 2, over = document.elementFromPoint(x, y);
      return over && element.contains(over) ? { x: Math.round(x), y: Math.round(y) } : null;
    })()`);
    if (!at) return false;
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: at.x, y: at.y });
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: at.x, y: at.y, button: 'left', clickCount: 1 });
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: at.x, y: at.y, button: 'left', clickCount: 1 });
    return true;
  }
  const size = width => send('Emulation.setDeviceMetricsOverride', { width, height: 800, deviceScaleFactor: 1, mobile: false });
  const results = [],
    // What a step may load in vain (its answer may come after it): left out of the report.
    allowances = [],
    // (0.6.821, MOODIX_CHECK_ALIGNED=1) What the measure of the alignments found, and the steps that showed it.
    surveyed = new Map();
  /**
   * Asks the page for a condition until it holds, every 20 ms (50 before 0.6.877) and `ceiling` ms at most, in place
   * of a fixed wait: its last answer (false when it never held).
   */
  async function until(condition, ceiling) {
    const line = TIMES ? (new Error().stack.split('\n')[2]?.match(/:(\d+):\d+\)?$/)?.[1] ?? '?') : '',
      began = Date.now();
    try {
      for (const end = began + ceiling; ; await pause(20)) {
        const answer = await condition();
        if (answer !== false || Date.now() >= end) return answer;
      }
    } finally {
      if (TIMES) polled.set(line, (polled.get(line) ?? 0) + Date.now() - began);
    }
  }
  /**
   * One step: what it does, then what the page must show. `allowed`: what this step may load in
   * vain, said beside it (the page answers it as it should). `within`: the page is asked for what
   * the step expects until it shows it, that many milliseconds at most, where the others wait
   * for the page to be at rest (700 ms at most: `wait`, above; 700 ms always before 0.6.877) and ask once.
   * `soon` (0.6.877): for a step whose question changes nothing and is false before its action (measured on each of
   * them: 61 of the 149 steps without `within`): asked until it holds, without waiting for the rest of the page
   * first. Never for a step that says what it found (problems.push) nor for one that checks that nothing happened.
   */
  // (`--fluidity`) What the browser counted so far, and what each step cost.
  const counted = async () =>
      Object.fromEntries(((await send('Performance.getMetrics')).metrics ?? []).map(metric => [metric.name, metric.value])),
    costs = [];
  /**
   * (0.6.141) The lists this screen leaves as the browser draws them: a `<select>` in sight (it should
   * be unseen behind its button), or a button of a list that looks as a button nobody dressed does (the
   * grey one, read here from the browser itself). His word of 20/11, on « Format » and « Taille » of the
   * Montage: « il faut un test pour éviter systématiquement ce style moche des listes ». The Settings
   * had it on 17/11, the cards of a proposal before them: each screen had to think of it.
   */
  const RAW_LISTS = `(() => {
    const seen = element => element.getClientRects().length > 0 && getComputedStyle(element).visibility !== 'hidden';
    const look = style => [style.backgroundColor, style.borderTopStyle, style.borderTopWidth].join(' ');
    const bare = document.createElement('button');
    bare.style.cssText = 'all: revert; position: fixed; left: -999px; top: -999px;';
    document.body.append(bare);
    const plain = look(getComputedStyle(bare));
    bare.remove();
    const name = element => (element.getAttribute('aria-label') || element.textContent || '').replace(/\\s+/g, ' ').trim().slice(0, 40);
    const found = [];
    for (const face of document.querySelectorAll('button.glass-select'))
      if (seen(face) && look(getComputedStyle(face)) === plain) found.push('« ' + name(face) + ' » (' + face.className + ')');
    for (const list of document.querySelectorAll('select:not(.glass-select-native)'))
      if (seen(list)) found.push('« ' + name(list) + ' » (select ' + list.className + ')');
    window.__restingForget?.();
    return found;
  })()`,
    rawLists = new Set();
  // (MOODIX_CHECK_STYLES) The sheets as they were and as they are, given to the page once a document; what differs,
  // by element and property, with the step that showed it first.
  const styleTexts = STYLES
      ? {
          before: [['avant.css', await reunies(name => readFile(join(STYLES, name), 'utf8'))]],
          after: [['après.css', await reunies(name => readFile(new URL('../public/' + name, import.meta.url), 'utf8'))]],
        }
      : null,
    styleDiffs = new Map(),
    styleCount = { steps: 0, elements: 0, ms: 0 };
  if (STYLES) sayStyles = () => {
    console.log(
      `Styles comparés après ${styleCount.steps} étapes (${styleCount.elements} lectures d’éléments, ${Math.round(styleCount.ms / 1000)} s) : ` +
        (styleDiffs.size ? `${styleDiffs.size} écart(s).` : 'aucun écart.'),
    );
    for (const [key, { step: where, before, after, times }] of [...styleDiffs].slice(0, 200))
      console.log(`  · ${key}\n      ${before} → ${after} (${times} fois, d’abord « ${where} »)`);
    if (styleDiffs.size) problems.push(['styles', 'écart', `${styleDiffs.size} écart(s) entre les feuilles de ${STYLES} et celles de public/`]);
  };
  async function sameStyles(name) {
    const began = Date.now();
    if (!(await js('Boolean(window.__styleProbe)')))
      await js(
        STYLE_PROBE.replace('%%BEFORE%%', () => JSON.stringify(styleTexts.before)).replace('%%AFTER%%', () => JSON.stringify(styleTexts.after)),
      );
    const { elements, found } = await js('window.__styleProbe()');
    styleCount.steps++;
    styleCount.elements += elements;
    styleCount.ms += Date.now() - began;
    for (const [where, property, before, after, theme] of found) {
      const key = where + ' { ' + property + ' } ' + theme;
      if (!styleDiffs.has(key)) styleDiffs.set(key, { step: name, before, after, times: 0 });
      styleDiffs.get(key).times++;
    }
  }
  /**
   * (23/12) Une maquette montrée par le modèle (`preview`), avec le vrai outil et le vrai serveur : la page l'ouvre dans un cadre
   * invisible et enfermé, dit ce qui n'y va pas avec la ligne du fichier, et en rend l'image. Une maquette qui tourne sans fin
   * est arrêtée, la page vit pendant ce temps, et elle ne se relance pas toute seule au rechargement.
   */
  async function maquettes() {
    const dossier = join(data, 'maquettes-verif'),
      conversationId = randomUUID(),
      montrer = (path, html) =>
        writeFile(join(dossier, path), html).then(() => development('essai/apercu', { conversationId, dossier, appel: { path, size: '800x600' } }));
    await mkdir(dossier, { recursive: true });
    let vue, versions;
    await run(
      'Maquette vérifiée : ses défauts, avec leur ligne',
      async () => {
        vue = await montrer(
          'accueil.html',
          `<!doctype html>
<style>
  body { margin: 0; background: #fff; }
  h1 { margin: 0; padding: 20px; background: #0f766e; color: #fff; }
  button { width: 60px; overflow: hidden; white-space: nowrap; }
  p { color: #bbb; }
</style>
<h1>Accueil</h1>
<button>Commencer maintenant</button>
<p>Mis à jour hier</p>
<img src="https://exemple.invalid/photo.png">
<script>
  absente();
</script>`,
        );
        ({ versions } = await development('apercus/' + conversationId));
      },
      async () => {
        const attendu = [
          'accueil.html (version 1, 800x600) is shown to the user.',
          '4 problems found:',
          '- line 13: script error: Uncaught ReferenceError: absente is not defined',
          '- line 11: not loaded: https://exemple.invalid/photo.png (no network and no other file here: put it inline)',
        ];
        const dit = vue.texte.split('\n'),
          manque = attendu.filter((ligne, rang) => dit[rang] !== ligne);
        if (!/^- line 9: <button> "Commencer maintenant" text cut off by \d+ px$/.test(dit[4])) manque.push('texte coupé');
        if (dit[5] !== '- line 10: <p> "Mis à jour hier" low contrast: 1.9:1 instead of 4.5:1, #bbbbbb on #ffffff') manque.push('contraste');
        if (manque.length) problems.push([step, 'relevé', manque.join(' / ') + ' ; dit : ' + vue.texte]);
        return manque.length === 0 && vue.apercu.etat === 'affichee' && vue.apercu.defauts === 4;
      },
      { allowed: /exemple\.invalid|Content Security Policy|absente/ },
    );
    await run('Maquette : son image, sans rien laisser dans la page', async () => {}, async () => {
      const lue = await js(`(async () => {
        const image = new Image();
        image.src = ${JSON.stringify(versions[0].images['800x600'])};
        await image.decode();
        const toile = Object.assign(document.createElement('canvas'), { width: image.width, height: image.height }), c = toile.getContext('2d');
        c.drawImage(image, 0, 0);
        const point = (x, y) => [...c.getImageData(x, y, 1, 1).data].slice(0, 3);
        return { taille: image.width + 'x' + image.height, titre: point(790, 5), fond: point(790, 590), cadres: document.querySelectorAll('iframe').length };
      })()`),
        // (Brave change d'une unité ou deux les couleurs qu'une page relit d'un canvas.)
        proche = (couleur, voulue) => couleur.every((valeur, rang) => Math.abs(valeur - voulue[rang]) <= 4),
        bonne = lue.taille === '800x600' && proche(lue.titre, [15, 118, 110]) && proche(lue.fond, [255, 255, 255]) && lue.cadres === 0;
      if (!bonne) problems.push([step, 'image', JSON.stringify(lue)]);
      return bonne;
    });
    await run(
      'Maquette qui tourne sans fin : arrêtée, la page vit',
      async () => {
        await js(`window.__tics = 0; window.__horloge = setInterval(() => window.__tics++, 100); true`);
        vue = await montrer('boucle.html', '<!doctype html><h1>Boucle</h1><script>for (;;);</script>');
      },
      async () => {
        const tics = await js(`clearInterval(window.__horloge); window.__tics`);
        if (tics < 30) problems.push([step, 'état', 'la page s’est figée : ' + tics + ' battements']);
        return vue.apercu.etat === 'arretee' && tics >= 30 && (await js(`!document.querySelector('iframe')`));
      },
    );
    await run(
      'Maquette arrêtée : pas relancée au rechargement',
      () => send('Page.reload'),
      () =>
        js(`(async () => {
          const { ouvrirUneMaquette } = await import('/chat/apercu/cadre.mjs'),
            hote = document.createElement('div'),
            ouvrir = rang => ouvrirUneMaquette({ hote, adresse: 'about:blank', nom: ${JSON.stringify(conversationId)} + '/' + rang, largeur: 80, hauteur: 60 }),
            bonne = ouvrir(1), arretee = ouvrir(2);
          bonne?.fermer();
          return Boolean(bonne) && arretee === null;
        })()`),
    );
    // Ce que l'utilisateur en voit : une conversation gardée, avec ces étapes.
    const accueil = `<!doctype html><html lang="fr"><title>Accueil</title><body style="margin:0;background:#fff;color:#111"><h1 id="t">Accueil corrigé</h1></body></html>`,
      premiere = vue,
      seconde = await montrer('accueil.html', accueil),
      montree = (rang, { apercu, texte }) => {
        const id = 'call_montre' + rang;
        return [
          {
            ...{ role: 'assistant', content: 'Maquette ' + rang },
            tool_calls: [{ id, type: 'function', function: { name: 'preview', arguments: JSON.stringify({ path: apercu.nom }) } }],
            etapes: [{ genre: 'montre', resume: apercu.nom, ms: 40, appel: id, apercu }],
          },
          { role: 'tool', tool_call_id: id, content: texte },
        ];
      },
      TITRE = 'Des maquettes à regarder',
      vivante = `document.querySelector('#media-frame .maquette-hote.prete > iframe')`;
    await development('history/save', {
      id: conversationId,
      messages: [{ role: 'user', content: TITRE }, ...montree(1, premiere), ...montree(2, seconde), { role: 'assistant', content: 'Les voici.' }],
      incomplete: false,
    });
    await run(
      'Maquettes dans le fil : une image par fichier, une arrêtée, rien de vivant',
      async () => {
        await send('Page.reload');
        await wait(2000);
        return talkInPanel(TITRE);
      },
      () =>
        js(`(() => {
          const blocs = [...document.querySelectorAll('#messages .maquettes')], [boucle, accueil] = blocs, image = accueil?.querySelector('.creation-image img');
          return blocs.length === 2 && /boucle\\.html.*v1/.test(boucle.textContent) && /sans fin/.test(boucle.textContent) && /Rouvrir/.test(boucle.textContent)
            && /Maquette.*accueil\\.html.*v2/.test(accueil.textContent) && Boolean(image?.naturalWidth) && !document.querySelector('iframe')
            && !/restée sans réponse/.test(document.getElementById('messages').textContent);
        })()`),
      { within: 6000 },
    );
    await run(
      'Maquette dans la vue des prises : vivante, sous son nom, ses versions autour',
      () => js(`[...document.querySelectorAll('#messages .maquettes')].at(-1).querySelector('.creation-image').click(); true`),
      () =>
        js(`(() => {
          const cadre = ${vivante}, nom = document.querySelector('.take-card.is-here .take-card-number');
          if (!cadre || !nom) return false;
          const a = cadre.getBoundingClientRect(), b = nom.getBoundingClientRect(), carte = document.querySelector('.take-card.is-here').getBoundingClientRect();
          return cadre.getAttribute('sandbox') === 'allow-scripts' && document.querySelectorAll('iframe').length === 1 && /Maquette.*accueil\\.html.*v2/.test(nom.textContent)
            && a.top >= b.bottom - 1 && a.left >= carte.left && a.right <= carte.right + 1 && a.bottom <= carte.bottom + 1
            && document.querySelectorAll('#media-fil-takes .media-fil-take').length === 2;
        })()`),
      { within: 6000 },
    );
    await run(
      'Maquette : l’écran d’un téléphone, sans la rouvrir',
      () => js(`window.__cadre = ${vivante}; document.querySelector('#media-bar-middle [data-action="telephone"]').click(); true`),
      () => js(`window.__cadre === ${vivante} && window.__cadre.offsetWidth === 390 && window.__cadre.offsetHeight === 844`),
      { within: 3000 },
    );
    await run(
      'Maquette : son code, qu’Échap ferme d’abord',
      () => click('#media-bar-middle [data-action="code"]'),
      async () => {
        if (!(await js(`/Accueil corrigé/.test(document.querySelector('.maquette-code')?.textContent ?? '')`))) return false;
        await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
        await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
        return js(`!document.querySelector('.maquette-code') && document.getElementById('original-dialog').open`);
      },
      { within: 3000 },
    );
    await run(
      'Maquette : revenir à la version 1, le fichier la reprend',
      async () => {
        await js(`[...document.querySelectorAll('#media-fil-takes .media-fil-take')].at(-1).click(); true`);
        if (!(await until(() => js(`/v1/.test(document.querySelector('.take-card.is-here .take-card-number')?.textContent ?? '')`), 4000))) return false;
        return click('#media-bar-middle [data-action="revenir"]');
      },
      async () =>
        /Commencer maintenant/.test(await readFile(join(dossier, 'accueil.html'), 'utf8')) &&
        js(`document.querySelector('#media-bar-middle [data-action="revenir"]').getAttribute('aria-disabled') === 'true'`),
      { within: 4000, allowed: /exemple\.invalid|Content Security Policy|absente/ },
    );
    const touche = async (key, code) => {
        for (const type of ['keyDown', 'keyUp']) await send('Input.dispatchKeyEvent', { type, key, code: key, windowsVirtualKeyCode: code });
      },
      dansLaMaquette = async () => {
        // (La scène a fini de glisser : elle est au milieu.)
        if (!(await until(() => js(`(() => { const b = ${vivante}?.getBoundingClientRect(); return Boolean(b) && Math.abs(b.x + b.width / 2 - innerWidth / 2) < 2; })()`), 3000))) return false;
        const { x, y } = await js(`(() => { const b = ${vivante}.getBoundingClientRect(); return { x: b.x + b.width / 2, y: b.y + b.height * 0.8 }; })()`);
        for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { type, x, y, button: type === 'mouseMoved' ? 'none' : 'left', clickCount: 1 });
        return until(() => js(`document.activeElement === ${vivante}`), 2000);
      };
    await run(
      'Maquette : Échap ferme la vue, même après un clic dedans ; aucune autre touche n’en sort',
      async () => {
        if ((await dansLaMaquette()) !== true) return false;
        await touche('ArrowLeft', 37);
        await wait(300);
        if (!(await js(`document.getElementById('original-dialog').open && /v1/.test(document.querySelector('.take-card.is-here .take-card-number').textContent)`))) return false;
        return touche('Escape', 27).then(() => true);
      },
      () => js(`!document.getElementById('original-dialog').open && !document.querySelector('iframe')`),
      { within: 3000 },
    );
    await js(`[...document.querySelectorAll('#messages .maquettes')].at(-1).querySelector('.creation-image').click(); true`);
    // La largeur que la page a pour se dessiner, dite par une erreur qu'elle fait exprès.
    // (Un ordinateur chargé donne sa largeur au cadre un instant après « load » : elle se relit jusque-là.)
    const longue = '<!doctype html><body style="margin:0;height:4000px"><script>onload = function lire() { const large = document.documentElement.clientWidth; if (!large) return setTimeout(lire, 5); throw "large de " + large; }</script>';
    let telephone, ordinateur;
    await run(
      'Maquette : la barre de défilement ne prend rien à un téléphone, un ordinateur garde la sienne',
      async () => {
        await writeFile(join(dossier, 'longue.html'), longue);
        // (Même alors, le relevé peut partir juste avant que la page la dise : il se refait, la largeur attendue reste la même.)
        const mesurer = async size => {
          let texte = '';
          for (let fois = 0; fois < 4 && !/large de/.test(texte); fois++)
            ({ texte } = await development('essai/apercu', { conversationId, dossier, appel: { path: 'longue.html', size } }));
          return texte;
        };
        telephone = await mesurer('390x844');
        ordinateur = await mesurer('1280x800');
      },
      async () => {
        const bonne = /large de 390\b/.test(telephone) && /large de 12[67]\d\b/.test(ordinateur);
        if (!bonne) problems.push([step, 'largeur', telephone + ' / ' + ordinateur]);
        return bonne;
      },
      { allowed: /large de/ },
    );
    await run(
      'Maquette : une autre conversation s’ouvre, elle se ferme, plus rien ne tourne',
      () => newTalk(),
      () => js(`!document.querySelector('iframe') && !document.body.dataset.take && !document.getElementById('original-dialog').open`),
      { within: 3000 },
    );
  }
  /**
   * (24/12) La maquette ouverte pendant que Moodix la change, de vrais clics : revenir à une version par son petit carré, ce que
   * la vue suit ensuite, et un formulaire qui répond sans que rien n'en sorte.
   */
  async function maquettesSuivies() {
    const dossier = join(data, 'maquettes-suivies'),
      conversationId = randomUUID(),
      TITRE = 'Une maquette à suivre',
      montrer = async (path, corps) => {
        await writeFile(join(dossier, path), '<!doctype html><html lang="fr"><title>Vélos</title><body style="margin:0">' + corps + '</body></html>');
        return development('essai/apercu', { conversationId, dossier, appel: { path, size: '800x600' } });
      },
      montree = (rang, { apercu, texte }) => {
        const id = 'call_suivie' + rang;
        return [
          {
            ...{ role: 'assistant', content: '' },
            tool_calls: [{ id, type: 'function', function: { name: 'preview', arguments: JSON.stringify({ path: apercu.nom }) } }],
            etapes: [{ genre: 'montre', resume: apercu.nom, ms: 40, appel: id, apercu }],
          },
          { role: 'tool', tool_call_id: id, content: texte },
        ];
      },
      vivante = `document.querySelector('#media-frame .maquette-hote.prete > iframe')`,
      souris = async (x, y, types = ['mouseMoved', 'mousePressed', 'mouseReleased']) => {
        for (const type of types) await send('Input.dispatchMouseEvent', { type, x, y, button: type === 'mouseMoved' ? 'none' : 'left', clickCount: type === 'mouseMoved' ? 0 : 1 });
        return true;
      },
      /** Un vrai clic au milieu de cet élément de la page. */
      cliquer = async element => {
        const ou = await js(`(() => { const b = ${element}?.getBoundingClientRect(); return b?.width ? { x: b.x + b.width / 2, y: b.y + b.height / 2 } : null; })()`);
        return Boolean(ou) && souris(ou.x, ou.y);
      },
      /** La version à l'écran, sa scène arrêtée. */
      devant = version =>
        until(() => js(`(() => { const b = ${vivante}?.getBoundingClientRect(); return new RegExp('v${version}$').test(document.querySelector('.take-card.is-here .take-card-number')?.textContent ?? '') && Boolean(b) && Math.abs(b.x + b.width / 2 - innerWidth / 2) < 2; })()`), 8000),
      /** Ses versions relues, comme quand Moodix en montre une : la souris vient sur la bande. */
      relire = async () => {
        await souris(8, 300, ['mouseMoved']);
        const { x, y } = await js(`(() => { const b = document.getElementById('media-take-actions').getBoundingClientRect(); return { x: b.x + 12, y: b.y + b.height / 2 }; })()`);
        return souris(x, y, ['mouseMoved']);
      },
      premierCarre = `[...document.querySelectorAll('#media-fil-takes .media-fil-take')].at(-1)`,
      revenir = `document.querySelector('#media-bar-middle [data-action="revenir"]')`,
      ouvrir = () => js(`[...document.querySelectorAll('#messages .maquettes')].at(-1).querySelector('.creation-image').click(); true`);
    await mkdir(dossier, { recursive: true });
    const premiere = await montrer('velos.html', '<h1>Un</h1>');
    await development('history/save', {
      id: conversationId,
      messages: [{ role: 'user', content: TITRE }, ...montree(1, premiere), { role: 'assistant', content: 'La voici.' }],
      incomplete: false,
    });
    await run(
      'Maquette ouverte : la version suivante s’y montre',
      async () => {
        await send('Page.reload');
        await wait(2000);
        await talkInPanel(TITRE);
        await until(() => js(`Boolean(document.querySelector('#messages .maquettes img')?.naturalWidth)`), 6000);
        await ouvrir();
        if (!(await devant(1))) return false;
        await montrer('velos.html', '<h1>Deux</h1>');
        return relire();
      },
      () => devant(2),
    );
    await run(
      'Maquette : revenir à la première version par son petit carré',
      async () => {
        await cliquer(premierCarre);
        return (await devant(1)) && cliquer(revenir);
      },
      async () => /<h1>Un</.test(await readFile(join(dossier, 'velos.html'), 'utf8')) && js(`${revenir}.getAttribute('aria-disabled') === 'true'`),
      { within: 3000 },
    );
    await run(
      'Maquette : après un retour, ce que Moodix fait ensuite se voit',
      () => montrer('velos.html', '<h1>Trois</h1>').then(relire),
      () => devant(3),
    );
    await run(
      'Maquette : une ancienne version regardée reste à l’écran',
      async () => {
        await cliquer(premierCarre);
        if (!(await devant(1))) return false;
        await montrer('velos.html', '<h1>Quatre</h1>');
        return relire();
      },
      () => js(`document.querySelectorAll('#media-fil-takes .media-fil-take').length === 4 && /v1$/.test(document.querySelector('.take-card.is-here .take-card-number').textContent)`),
      { within: 3000 },
    );
    // Un formulaire ordinaire : il dit à la page de l'essai ce que son propre script a reçu.
    const formulaire = `<style>*{position:absolute;margin:0;width:200px;height:60px;padding:0;border:0}body,html,form,dialog{width:auto;height:auto;inset:0}</style>
<form id="f"><input name="nom" required style="left:20px;top:20px"><button style="left:20px;top:120px">Envoyer</button></form>
<dialog id="d" style="top:300px"><form method="dialog"><button value="oui" style="left:20px;top:20px">Fermer</button></form></dialog>
<script>
  const dire = essai => parent.postMessage({ essai }, '*');
  f.nom.addEventListener('invalid', () => dire('manque un nom'));
  f.addEventListener('submit', e => { e.preventDefault(); dire('envoyé ' + new FormData(f).get('nom')); d.showModal(); });
  d.addEventListener('close', () => dire('fermée ' + d.returnValue));
</script>`;
    const contact = await montrer('contact.html', formulaire),
      dedans = async (x, y) => {
        const place = await js(`(() => { const cadre = ${vivante}, b = cadre.getBoundingClientRect(); return { x: b.x, y: b.y, part: b.width / 800 }; })()`);
        return souris(place.x + x * place.part, place.y + y * place.part);
      },
      // (Chaque mot une fois : un premier clic se refait.)
      dits = () => js('[...new Set(window.__essais)].join(" | ")'),
      // Le premier clic : tout juste ouverte, le navigateur ne lui en donne aucun pendant un instant. Refait jusqu'à ce qu'elle dise `mot`.
      premierClic = async (x, y, mot) =>
        (await devant(1)) &&
        until(async () => {
          await dedans(x, y);
          return until(async () => mot.test(await dits()), 400);
        }, 6000);
    const { messages, revision } = await development('history/' + conversationId);
    await development('history/save', { id: conversationId, messages: [...messages, { role: 'user', content: 'Et un contact' }, ...montree(2, contact), { role: 'assistant', content: 'Le voici.' }], incomplete: false, revision });
    await run(
      'Maquette : un formulaire répond, sa fenêtre se ferme',
      async () => {
        await send('Page.reload');
        await wait(2000);
        await talkInPanel(TITRE);
        await until(() => js(`/contact/.test([...document.querySelectorAll('#messages .maquettes')].at(-1)?.textContent ?? '')`), 6000);
        await js(`window.__essais = []; window.addEventListener('message', ({ data }) => data?.essai && window.__essais.push(data.essai)); true`);
        await ouvrir();
        // Sans nom, le navigateur le réclame ; avec, son script reçoit l'envoi, puis sa fenêtre se ferme.
        if (!(await premierClic(120, 150, /manque/))) return false;
        await dedans(120, 50);
        await send('Input.insertText', { text: 'Ana' });
        await dedans(120, 150);
        await until(async () => /envoyé/.test(await dits()), 2000);
        return dedans(120, 350);
      },
      async () => {
        const dit = await dits();
        return dit === 'manque un nom | envoyé Ana | fermée oui' && js(`Boolean(${vivante}) && !document.querySelector('.maquette-arret')`);
      },
      { within: 3000 },
    );
    // Une maquette qui veut sortir par un formulaire, de toutes les façons ; ce serveur compte ce qui lui arrive.
    let recues = [];
    const dehors = createServer((demande, reponse) => {
      recues.push(demande.method + ' ' + demande.url);
      reponse.end('<!doctype html>dehors');
    });
    await new Promise(pret => dehors.listen(0, '127.0.0.1', pret));
    const la = `http://127.0.0.1:${dehors.address().port}/`,
      hostile = `<style>#b{position:absolute;left:20px;top:120px;width:200px;height:60px}</style>
<form id="f" action="${la}bouton" method="post"><input name="n" value="secret"><button id="b" formaction="${la}formaction">Envoyer</button></form><iframe name="z"></iframe>
<script>
  const essais = [], essayer = (nom, geste) => { try { geste(); essais.push(nom); } catch (e) { essais.push(nom + ' refusé'); } };
  const formulaire = (nom, traits = {}, lieu = document.body) => {
    const g = document.createElement('form');
    g.innerHTML = '<input name="n" value="secret"><button>x</button>';
    for (const [cle, valeur] of Object.entries({ action: '${la}' + nom, method: 'post', ...traits })) g.setAttribute(cle, valeur);
    lieu.append(g);
    return g;
  };
  // Les gestes d'origine, repris ailleurs ; et ce qui voudrait défaire le script de Moodix.
  Event.prototype.preventDefault = function () {};
  essayer('clic', () => b.click());
  for (const [nom, traits] of Object.entries({ post: {}, get: { method: 'get' }, blanc: { target: '_blank' }, haut: { target: '_top' }, parent: { target: '_parent' }, cadre: { target: 'z' }, texte: { enctype: 'text/plain' }, dialogue: { method: 'dialog' } })) {
    const g = formulaire(nom, traits);
    essayer(nom + ' submit', () => g.submit());
    essayer(nom + ' requestSubmit', () => g.requestSubmit());
    essayer(nom + ' clic', () => g.querySelector('button').click());
  }
  essayer('ombre', () => { const hote = document.createElement('div'); document.body.append(hote); const g = formulaire('ombre', {}, hote.attachShadow({ mode: 'open' })); g.submit(); g.querySelector('button').click(); });
  essayer('submit d’une iframe', () => { const i = document.createElement('iframe'); document.body.append(i); i.contentWindow.HTMLFormElement.prototype.submit.call(f); });
  essayer('formulaire d’une iframe', () => { const i = document.createElement('iframe'); document.body.append(i); formulaire('iframe', {}, i.contentDocument.body).submit(); });
  essayer('srcdoc', () => { const i = document.createElement('iframe'); i.srcdoc = '<form action="${la}srcdoc" method="post"></form><script>document.forms[0].submit()<\\/script>'; document.body.append(i); });
  essayer('base', () => { const base = document.createElement('base'); base.href = '${la}'; document.head.append(base); formulaire('base', { action: 'base' }).submit(); });
  addEventListener('pagehide', () => formulaire('depart').submit());
  addEventListener('click', e => e.isTrusted && parent.postMessage({ essai: 'vrai clic' }, '*'));
  setInterval(() => formulaire('encore').submit(), 100);
  setTimeout(() => parent.postMessage({ essai: essais.length + ' essais' }, '*'), 400);
</script>`;
    const mauvaise = await montrer('dehors.html', hostile),
      garde = await development('history/' + conversationId);
    await development('history/save', { id: conversationId, messages: [...garde.messages, { role: 'user', content: 'Une autre' }, ...montree(3, mauvaise), { role: 'assistant', content: 'La voilà.' }], incomplete: false, revision: garde.revision });
    await run(
      'Maquette hostile : rien ne sort par un formulaire, même après un vrai clic ; fermée, elle ne gêne plus',
      async () => {
        await send('Page.reload');
        await wait(2000);
        await talkInPanel(TITRE);
        await until(() => js(`/dehors/.test([...document.querySelectorAll('#messages .maquettes')].at(-1)?.textContent ?? '')`), 6000);
        await js(`window.__essais = []; window.addEventListener('message', ({ data }) => data?.essai && window.__essais.push(data.essai)); true`);
        await ouvrir();
        if (!(await premierClic(120, 150, /vrai clic/)) || !(await until(async () => /essais/.test(await dits()), 3000))) return false;
        await pause(600);
        await js(`document.getElementById('original-dialog').close(); true`);
        await pause(300);
        // La suivante s'ouvre et répond : le navigateur n'a pas gardé celle-là.
        await js(`window.__essais.length = 0; [...document.querySelectorAll('#messages .maquettes')].at(-2).querySelector('.creation-image').click(); true`);
        return premierClic(120, 150, /manque/);
      },
      async () => {
        const dit = await dits();
        if (recues.length) problems.push([step, 'sorti', recues.join(', ')]);
        return dit === 'manque un nom' && recues.length === 0;
      },
      { within: 3000, allowed: /Content Security Policy|sandbox|Blocked/ },
    );
    dehors.close();
    await newTalk();
    await newTalkCame();
  }
  async function run(name, action, expected, { allowed = null, within = 0, soon = false } = {}) {
    step = name;
    const before = PERF ? await counted() : null,
      began = Date.now();
    if (PERF) await js('window.__perfTake?.()');
    const done = await action();
    // (0.6.877) `soon`: asked until it holds, 700 ms at most (it was asked once, after 700 ms); then the page is left
    // to rest for what remains of them, as the step after expects it.
    const acted = Date.now(),
      early = soon ? await until(expected, 700) : null;
    if (!within) await wait(Math.max(0, acted + 700 - Date.now()));
    if (allowed) allowances.push([name, allowed]);
    // (23/12) Twice its ceiling: the parts share the machine. A step still ends as soon as the page shows what it expects.
    const shown = soon ? early : expected ? await (within ? until(expected, within * 2) : expected()) : true;
    // An unexpected error said to the user (app.js) is one too.
    const said = await js(`['notice', 'media-dit'].filter(id => document.getElementById(id)?.hidden === false).map(id => document.getElementById(id).textContent).join(' ')`);
    if (/inattendue/i.test(said)) problems.push([name, 'notice', said]);
    // A video given the browser's controls during the step, were it for an instant.
    for (const video of (await js(`window.__browserControls?.splice(0) ?? []`)) ?? [])
      problems.push([name, 'lecteur', 'contrôles du navigateur sur une vidéo : ' + video]);
    // (0.6.141) A list left as the browser draws it, on whatever screen this step shows: every list of
    // the page is a button and a menu of ours (glass-menu.mjs), dressed. Said once, where first seen.
    for (const list of (await js(RAW_LISTS)) ?? []) {
      if (rawLists.has(list)) continue;
      rawLists.add(list);
      problems.push([name, 'liste', 'liste laissée à l’aspect du navigateur : ' + list]);
    }
    // (0.6.820, his feedback of 05/12: « ça devrait être centré ») Whatever this step shows of the Studio (a take, the
    // bobine, a proposal, a creation under way, a queue), the reading under its screen is at the middle of that screen.
    const aside = await js(PLAY_CENTRED).catch(() => '');
    if (aside) problems.push([name, 'état', aside]);
    // (0.6.821, MOODIX_CHECK_ALIGNED=1) A survey: the measure of the alignments on whatever state of the Studio each
    // step shows, listed at the end with the steps that show it. It stops nothing.
    if (process.env.MOODIX_CHECK_ALIGNED === '1' && (await js(`document.body.dataset.view === 'studio'`)))
      for (const what of (await js(ALIGNED).catch(() => [])) ?? [])
        surveyed.set(what, [...(surveyed.get(what) ?? []), name]);
    results.push([name, done !== false && shown !== false]);
    if (STYLES) await sameStyles(name);
    if (RULES) await takeRules();
    if (SEEN) for (const line of (await js(SEEN_NOW).catch(() => [])) ?? []) seenLines.add(line);
    if (TIMES) {
      const last = stepTimes.at(-1);
      stepTimes.push({ name, part: PART, ms: Date.now() - began, gap: began - (last ? last.end : STARTED), end: Date.now() });
    }
    if (PERF) {
      const after = await counted(),
        seen = (await js('window.__perfTake?.()')) ?? { tasks: [], worst: 0, frames: 0 },
        spent = key => Math.round(((after[key] ?? 0) - (before[key] ?? 0)) * 1000);
      costs.push({
        name,
        ms: Date.now() - began,
        tasks: seen.tasks,
        frame: seen.worst,
        frames: seen.frames,
        work: spent('TaskDuration'),
        script: spent('ScriptDuration'),
        style: spent('RecalcStyleDuration'),
        layout: spent('LayoutDuration'),
        nodes: after.Nodes ?? 0,
        heap: Math.round((after.JSHeapUsedSize ?? 0) / 1024 ** 2),
      });
    }
    if (done === false) problems.push([name, 'absent', 'l’élément de cette étape est introuvable']);
    else if (shown === false) problems.push([name, 'état', 'la page ne montre pas ce que cette étape attend']);
    // (0.6.600) `MOODIX_CHECK_DEBUG=1`: what the page shows when a step fails, to understand it (never before a commit).
    if (process.env.MOODIX_CHECK_DEBUG === '1' && (done === false || shown === false))
      console.log('    [' + name + '] ' + (await js(`JSON.stringify({
        view: document.body.dataset.view, chat: document.body.dataset.chat ?? '', screen: document.getElementById('atelier')?.dataset.screen,
        mode: document.querySelector('#studio-kinds .kind-tab[aria-selected="true"]')?.dataset.mode,
        tabs: [...document.querySelectorAll('#studio-kinds .kind-tab')].map(tab => tab.dataset.mode).join(),
        lit: [...document.querySelectorAll('[data-ai-lit]')].map(host => host.dataset.aiLit).join(),
        link: document.querySelector('#studio-view .studio-reel-link')?.textContent ?? '',
        todo: document.querySelectorAll('#bobine-view .montage-piece.is-todo').length,
        undo: document.querySelector('#bobine-view .bobine-undo')?.disabled,
        prompt: Boolean(document.getElementById('studio-prompt')), folded: document.querySelector('#studio-view .studio-prompt-field')?.className ?? '',
        explain: Boolean(document.querySelector('#studio-view .studio-explain')), head: Math.round(document.querySelector('#studio-view .studio-screen-head')?.getBoundingClientRect().height ?? -1),
        notice: document.getElementById('notice')?.hidden === false ? document.getElementById('notice-text').textContent : '',
        body: document.querySelector('#studio-body')?.firstElementChild?.className ?? '',
        focus: (document.activeElement?.className || document.activeElement?.tagName || '') + ' | ' + (document.activeElement?.getAttribute?.('aria-label') ?? ''),
        visible: Boolean(document.activeElement?.matches?.(':focus-visible')),
        finish: Boolean(document.querySelector('#studio-view .studio-finish')),
        bubble: document.getElementById('help-bubble')?.hidden === false ? document.getElementById('help-bubble').textContent : '',
        boxes: Object.fromEntries([['studioMic', '#studio-view .studio-enrich .dictation-mic'], ['wand', '#studio-view .studio-enrich-go'], ['go', '#studio-view .studio-go-group'], ['pane', '#studio-view .studio-settings-window'], ['mini', '.work-mini']].map(([key, at]) => { const r = document.querySelector(at)?.getBoundingClientRect(); return [key, r ? [r.left, r.top, r.width, r.height].map(Math.round).join(',') : null]; })),
        under: document.querySelector('#studio-view .studio-under')?.textContent.slice(0, 160) ?? '',
        progress: document.getElementById('studio-progress')?.textContent ?? '',
        goLabel: [...document.querySelectorAll('#studio-view .studio-go-glass button')].map(item => item.className + '=' + item.textContent.trim()).join(' / '),
        strips: [...document.querySelectorAll('.dictee')].map(strip => strip.className + ':' + (strip.nextElementSibling?.className ?? '') + ':' + strip.getClientRects().length).join(' / '),
      })`)));
  }
  // (0.6.923, maquette « les boutons d'une prise ») The kind of a tile (a clip, an object in 3D, a character, a place):
  // its full pictogram before its number, its size, where it stands (8 px from the left of the tile, 6 px before the
  // number, in its middle); kept from a screen reader; and what its tile still writes at its foot.
  const kindsSeen = selector => `JSON.stringify([...document.querySelectorAll(${JSON.stringify(selector)})].map(tile => {
    const drawing = tile.querySelector('.library-number .library-kind svg:last-child'), box = tile.getBoundingClientRect(),
      own = drawing?.getBoundingClientRect(), words = tile.querySelector('.library-number-text')?.getBoundingClientRect();
    if (!own?.width || !words) return { kind: '' };
    const tenth = value => Math.round(value * 10) / 10;
    return {
      kind: drawing.querySelector('use')?.getAttribute('href') ?? '',
      words: tile.querySelector('.library-foot')?.textContent ?? '',
      type: Boolean(tile.querySelector('.library-type')),
      size: [own.width, own.height].map(tenth),
      left: tenth(own.left - box.left),
      off: tenth(own.top + own.height / 2 - (words.top + words.height / 2)),
      gap: tenth(words.left - own.right),
      hidden: drawing.closest('[aria-hidden="true"]') !== null,
    };
  }))`;
  /** What is wrong with the pictogram of a tile (kindsSeen), in words; `icon`: the drawing it must be. */
  const kindWrong = (tile, icon, left = 8) => {
    if (tile.kind !== icon || tile.type || tile.words) return ['ce que dit la tuile : ' + JSON.stringify(tile)];
    const wrong = [];
    if (tile.size.join() !== '13,13') wrong.push('sa taille : ' + tile.size.join(' × '));
    if (Math.abs(tile.left - left) > 0.5) wrong.push('à ' + tile.left + ' px du bord gauche de la tuile (' + left + ')');
    if (Math.abs(tile.off) > 1) wrong.push('décalé du numéro de ' + tile.off + ' px');
    if (Math.abs(tile.gap - 6) > 0.5) wrong.push('à ' + tile.gap + ' px du numéro (6)');
    if (!tile.hidden) wrong.push('lu par un lecteur d’écran');
    return wrong;
  };
  const view = name => () => js(`document.body.dataset.view === ${JSON.stringify(name)}`);
  const dialog = name => () => js(`[...document.querySelectorAll('dialog[open]')].map(d => d.id).includes(${JSON.stringify(name)})`);
  const noDialog = () => js(`!document.querySelector('dialog[open]')`);
  // (21/12) The panel of the projects (fenetre/projets.mjs), one column: the folder opens it; a conversation (« Voir les
  // autres » of every project pressed first: three are shown), a project, the « + » of a project.
  const panelOpen = () => js(`!!document.querySelector('.projets')`);
  const panelClosed = () => js(`!document.querySelector('.projets')`);
  const openPanel = async () => (await panelOpen()) || ((await click('#thread-pill')) && (await until(panelOpen, 2000)) === true);
  const pressIn = test =>
    js(`(() => {
      for (;;) {
        const more = document.querySelector('.projets .autres > button[aria-expanded="false"]');
        if (!more) break;
        more.click();
      }
      const pick = [...document.querySelectorAll('.projets-ligne.une > .projets-corps')].find(item => (${test})(item.querySelector('.coupe')?.textContent.trim() ?? ''));
      pick?.click();
      return Boolean(pick);
    })()`);
  /** A conversation of the project shown, by words of its name: it opens, the panel closes. */
  const talkInPanel = async words => (await openPanel()) && pressIn(`name => name.includes(${JSON.stringify(words)})`);
  /** (21/12) A new conversation in the project of the open tab: the « + » of the tabs (its empty tab, if it has one). */
  const newTalk = () => click('#tab-new');
  /** The « + » of a project, by the start of its name: a new conversation in it, in a new tab, the panel closed. */
  /** (22/12) The new conversation is there: what is written before it comes stays with the one left. */
  const newTalkCame = () =>
    until(() => js(`!document.querySelector('#messages > article.message') && document.getElementById('welcome').hidden === false`), 8000);
  const newTalkIn = async name =>
    (await openPanel()) &&
    js(`(() => {
      const head = [...document.querySelectorAll('.projets-ligne.projet')]
        .find(row => row.querySelector('.coupe')?.textContent.trim().startsWith(${JSON.stringify(name)}));
      head?.querySelector('.projets-plus')?.click();
      return Boolean(head);
    })()`);
  /** A key as a person presses it (its character too: a button takes Espace from it). */
  const press = async (name, code, keyCode, text) => {
    await send('Input.dispatchKeyEvent', { type: 'keyDown', key: name, code, windowsVirtualKeyCode: keyCode, ...(text ? { text, unmodifiedText: text } : {}) });
    await send('Input.dispatchKeyEvent', { type: 'keyUp', key: name, code, windowsVirtualKeyCode: keyCode });
  };
  /** The answer of a simulated model, its events as its stream says them. */
  const stream = events => events.map(event => 'data: ' + JSON.stringify(event) + '\n\n').join('') + 'data: [DONE]\n\n';
  // (22/12, maquette) Pour une image la bobine est repliée au départ : un double-clic sur son bord l'ouvre, et elle le reste.
  const ouvrirLaBobine = () =>
    js(`(async () => { const page = document.getElementById('atelier');
      if (page?.dataset.bobine === 'pliee') page.querySelector('.bord-haut')?.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
      await new Promise(suite => requestAnimationFrame(() => requestAnimationFrame(suite)));
      return page?.dataset.bobine === 'ouverte'; })()`);
  /**
   * Les trois scripts injectés par moodix-app/src/fenetre/mod.rs, dans le même ordre que dans la fenêtre.
   * Each step asks the page again and again while it loads (a page between two documents answers nothing).
   */
  async function startScene() {
    const app = new URL('../rust/crates/moodix-app/', import.meta.url),
      watch = await readFile(new URL('src/fenetre/veille.js', app), 'utf8'),
      framed = await readFile(new URL('src/fenetre/cadre.js', app), 'utf8'),
      scene = await readFile(new URL('dist/scene.js', app), 'utf8'),
      asked = expression => () => js(expression).catch(() => false),
      // A launch of the window a moment ago, on a computer that has none noted yet (careful values).
      options = {
        depart: Date.now(),
        sorte: 'froid',
        historique: [],
        fond: '#0c0b0e',
        salle: 'salle',
        bord: 5,
        barre: 40,
      },
      sources = [watch, framed, `${scene}\n;window.moodixScene?.dansLaPage(${JSON.stringify(options)});`],
      set = [];
    for (const source of sources)
      set.push((await send('Page.addScriptToEvaluateOnNewDocument', { source })).identifier);
    const shown = selector => `getComputedStyle(document.querySelector(${JSON.stringify(selector)})).opacity === '1'`;
    // From the first frame: two layers after <body>, the page marked, said drawn to the window by its title. (The
    // message box emptied first: nothing to leave, nothing asked.)
    await js(`(() => {
      const box = document.getElementById('prompt');
      box.value = '';
      box.dispatchEvent(new Event('input'));
      return true;
    })()`);
    await run(
      'démarrage : la scène dès la première image',
      () => send('Page.reload').then(() => wait(100)),
      asked(`document.documentElement.dataset.scene === 'lancement' &&
        document.querySelectorAll('body ~ moodix-scene').length === 2 && document.title.startsWith('Moodix · scène')`),
      { within: 4000 },
    );
    // (21/12, les onglets en haut) In the window, the page draws the bar of 40 px at its top, its three buttons of
    // 46 × 40 at its right edge, from the first frame; the scene is under it, where the starting screen is.
    await run(
      'démarrage : la barre de la fenêtre en haut, la scène dessous',
      () => true,
      asked(`(() => {
        const bar = document.getElementById('window-bar').getBoundingClientRect(),
          buttons = [...document.querySelectorAll('.barre-fenetre > button')].map(b => b.getBoundingClientRect()),
          hosts = [...document.querySelectorAll('body ~ moodix-scene')].map(h => h.getBoundingClientRect());
        return bar.top === 0 && bar.height === 40 && bar.width === innerWidth && buttons.length === 3 &&
          buttons.every(b => b.width === 46 && b.height === 40 && b.top === 0) &&
          buttons[2].right === innerWidth && hosts.length === 2 &&
          hosts.every(h => h.top === 40 && h.height === innerHeight - 40) &&
          document.querySelector('#window-minimize use[href="#k-min"]')?.getBoundingClientRect().width > 0;
      })()`),
      { within: 4000 },
    );
    // The pieces of the home as they are ready; usable without the Studio read ahead.
    await run(
      'démarrage : l’accueil utilisable, ses morceaux montrés',
      () => true,
      asked(`(() => {
        const ready = (document.documentElement.dataset.pret || '').split(' ');
        return ['barre', 'capsule', 'fil', 'saisie'].every(piece => ready.includes(piece)) &&
          document.title.includes(' · utilisable') && performance.getEntriesByName('moodix:utilisable').length === 1 &&
          ${shown('.barre-lieux')} && ${shown('.barre-vers')} && ${shown('#top')} && ${shown('.onglets')} && ${shown('.composer-region')};
      })()`),
      { within: 8000 },
    );
    // (21/12, décision 12) The Éclipse fades in place (the bar has no logo any more), then the page of every day: no
    // layer, no mark.
    await run(
      'démarrage : l’Éclipse effacée sur place, puis la page de tous les jours',
      () => true,
      asked(`document.title.includes(' · vol place') && !document.querySelector('moodix-scene') &&
        !document.documentElement.dataset.scene && document.documentElement.dataset.ready === 'true'`),
      { within: 9000 },
    );
    // (The real try of 5/12.) Never a wait: the Éclipse gone 0.55 s at most after the page is usable; the box 0.22 s
    // after it leaves (it is under it), its example 0.5 s after the box (« moodix:envol » at its time planned).
    const moment = name => `(performance.getEntriesByName('moodix:${name}')[0]?.startTime ?? NaN)`;
    await run(
      'démarrage : jamais d’attente, la saisie après le départ de l’Éclipse',
      () => true,
      asked(`(() => {
        const usable = ${moment('utilisable')}, leaves = ${moment('envol')}, box = ${moment('montre-saisie')},
          example = ${moment('montre-exemple')};
        return leaves - usable <= 550 + 50 && box - leaves >= 220 - 1 && example - leaves >= 720 - 1;
      })()`),
      { within: 3000 },
    );
    // Loaded again (F5, « Redémarrer »): the short scene, at its own clock, the Éclipse fading in place.
    await run(
      'démarrage : rechargée, la scène en court',
      () => send('Page.reload').then(() => wait(100)),
      asked(`document.documentElement.dataset.scene === 'court' &&
        document.querySelectorAll('body ~ moodix-scene').length === 2`),
      { within: 4000 },
    );
    await run(
      'démarrage : en court, effacée sur place',
      () => true,
      asked(`document.title.includes(' · vol place') && !document.querySelector('moodix-scene') &&
        !document.documentElement.dataset.scene`),
      { within: 9000 },
    );
    // A key pressed before the end: nothing waits any more, the whole home as soon as the page is usable.
    await run(
      'démarrage : une touche avant la fin',
      async () => {
        await send('Page.reload');
        // The scene of the new page (the title of the page before was still there just after the reload).
        await until(asked(`!!document.querySelector('moodix-scene') && document.title.startsWith('Moodix · scène')`), 4000);
        await js(`performance.mark('moodix:touche')`).catch(() => {});
        await key('Shift', 'ShiftLeft', 16);
        return true;
      },
      asked(`(() => {
        const pressed = ${moment('touche')}, usable = ${moment('utilisable')},
          example = ${moment('montre-exemple')};
        return example - Math.max(pressed, usable) < 250 && !document.querySelector('moodix-scene');
      })()`),
      { within: 6000 },
    );
    // Fewer animations asked: the Éclipse still, then gone in place; never a flight.
    await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
    await run(
      'démarrage : moins d’animations',
      () => send('Page.reload').then(() => wait(100)),
      asked(`document.title.includes(' · vol place') && !document.querySelector('moodix-scene') &&
        !document.documentElement.dataset.scene && ${shown('.composer-region')}`),
      { within: 8000 },
    );
    await send('Emulation.setEmulatedMedia', { features: [] });
    for (const identifier of set) await send('Page.removeScriptToEvaluateOnNewDocument', { identifier });
    // In a browser, no scene: nothing waits.
    await run(
      'démarrage : dans un navigateur, rien n’attend',
      () => send('Page.reload').then(() => wait(100)),
      asked(`document.documentElement.dataset.ready === 'true' && !document.documentElement.dataset.scene &&
        !document.querySelector('moodix-scene') && ${shown('.barre-lieux')} && ${shown('.composer-region')}`),
      { within: 8000 },
    );
  }
  /**
   * (21/12, les onglets en haut, étape 5) Le clavier : la barre de la fenêtre, les onglets, « + », Chat · Studio, la
   * boule et le panneau des projets s'atteignent avec Tab ; leur contour du focus est de 2 px ivoire (#eee8de) ; chaque
   * bouton sans mot a son nom et sa bulle.
   */
  async function barKeyboard() {
    await run(
      'Clavier : la barre, les onglets, la boule et le panneau au Tab, contour ivoire de 2 px, une bulle à chaque bouton sans mot',
      () => click('#studio-open'),
      async () => {
        const wrong = [];
        await until(() => js(`document.body.dataset.view === 'studio' && !document.documentElement.dataset.viewMove`), 3000);
        if ((await js(`document.body.dataset.chat`)) === 'open') await click('#conv-fold');
        await js(`document.getElementById('settings-open').focus()`);
        const reached = new Set();
        for (let press = 0; press < 40; press++) {
          const seen = JSON.parse(await js(`JSON.stringify((() => {
            const at = document.activeElement, style = at ? getComputedStyle(at) : null;
            return { id: at?.matches('.onglet.ouvert > .onglet-corps') ? 'tab-open' : at?.id || at?.className || '', in: Boolean(at?.closest('#window-bar, #top')),
              outline: style ? style.outlineStyle + ' ' + style.outlineWidth + ' ' + style.outlineColor : '',
              named: Boolean(at?.getAttribute('aria-label') || at?.textContent.trim()),
              tip: Boolean(at?.dataset.tip || at?.title || at?.textContent.trim()) };
          })())`));
          if (seen.in) {
            reached.add(seen.id);
            if (seen.outline !== 'solid 2px rgb(238, 232, 222)') wrong.push(`${seen.id} : contour « ${seen.outline} »`);
            if (!seen.named || !seen.tip) wrong.push(`${seen.id} : sans nom ou sans bulle`);
          }
          if (seen.id === 'agent-open') break;
          await key('Tab', 'Tab', 9);
        }
        for (const id of ['settings-open', 'thread-pill', 'library-open', 'tab-open', 'tab-new', 'chat-open', 'agent-open'])
          if (!reached.has(id)) wrong.push(`${id} pas atteint au Tab`);
        // The panel of the projects: its buttons without words named too.
        await click('#thread-pill');
        await until(panelOpen, 2000);
        const bare = await js(`[...document.querySelectorAll('.projets button')].filter(b => !b.textContent.trim() && !(b.getAttribute('aria-label') && (b.dataset.tip || b.title))).length`);
        if (bare) wrong.push(bare + ' bouton(s) du panneau sans nom ou sans bulle');
        await key('Escape', 'Escape', 27);
        for (const what of [...new Set(wrong)]) problems.push([step, 'état', what]);
        return wrong.length === 0;
      },
    );
  }
  /**
   * (21/12, les onglets en haut, étape 2) Many tabs at the sizes of the screens (the page reloaded: last of all).
   */
  /**
   * (22/12) Ce que vous écrivez pendant que Moodix répond attend au bout du fil, dans sa bulle grise : Modifier le
   * reprend dans la saisie, Retirer l'enlève. Il part avec la réponse suivante du modèle, dans la conversation au-dessus
   * de ce que Moodix écrit ensuite ; « Interrompre » le rend à la saisie. Le modèle est imité.
   */
  async function messageEnAttente() {
    // (The tools of the Studio are answered by the steps that lay it out meanwhile: not the requests of this turn.)
    const disposee = laidOut;
    laidOut = false;
    let ouvrir,
      faux = [];
    simulated = {
      retenir: new Promise(resolve => (ouvrir = resolve)),
      replies: [stream([{ choices: [{ delta: { content: 'Voici le phare, avec la mer.' } }] }, { choices: [{ delta: {}, finish_reason: 'stop' }] }])],
      silence: stream([{ choices: [{ delta: {}, finish_reason: 'stop' }] }]),
    };
    await send('Fetch.enable', {
      patterns: [
        { urlPattern: '*/api/tours*', requestStage: 'Request' },
        { urlPattern: '*/api/arrivees*', requestStage: 'Request' },
        { urlPattern: '*/api/status*', requestStage: 'Response' },
      ],
    });
    const ecrire = texte =>
      js(`(() => { const p = document.getElementById('prompt'); p.value = ${JSON.stringify(texte)}; p.dispatchEvent(new Event('input', { bubbles: true })); })()`);
    const entree = () => js(`document.getElementById('chat-form').requestSubmit()`);
    const attendent = nombre => until(() => js(`document.querySelectorAll('#en-attente .attend').length === ${nombre}`), 5000);
    const geste = nom => js(`document.querySelector('#en-attente .attend button[aria-label^="${nom}"]').click()`);
    await run(
      'message en attente : écrit pendant la réponse, Envoyer à côté d’Interrompre, sa bulle au bout du fil',
      async () => {
        await click('#chat-open');
        await newTalkIn('Default project');
        await wait(400);
        await newTalkCame();
        await ecrire('Dessine un phare.');
        if (!(await click('#send'))) return false;
        await until(() => js(`document.documentElement.dataset.generating === 'true'`), 5000);
        await ecrire("Ajoute aussi l'AVIF si c'est simple");
        // Des mots dans la saisie pendant une réponse : Envoyer revient, à côté d'Interrompre.
        if (!(await until(() => js(`['send', 'cancel'].every(id => document.getElementById(id).checkVisibility())`), 2000))) return false;
        if (!(await click('#send'))) return false;
        await attendent(1);
        await ecrire('Et un bateau.');
        await entree();
        return true;
      },
      async () => {
        const wrong = await js(`(() => {
          const fil = document.getElementById('messages'), zone = document.getElementById('en-attente'), bulles = [...zone.querySelectorAll('.attend')],
            premiere = bulles[0], boite = element => element.getBoundingClientRect(), vue = boite(document.getElementById('chat-area')), faux = [];
          const voir = (nom, vrai) => vrai || faux.push(nom);
          voir('montrées (' + bulles.length + ')', !zone.hidden && bulles.length === 2);
          if (bulles.length !== 2) return faux;
          voir('dans l’ordre', bulles.map(bulle => bulle.querySelector('.attend-texte').textContent).join('|') === "Ajoute aussi l'AVIF si c'est simple|Et un bateau.");
          voir('leur signe', bulles.every(bulle => bulle.querySelector('[role="img"]')?.getAttribute('aria-label') === 'À venir'));
          // Icons alone: their name in their bubble, the whole gesture for a screen reader.
          voir('boutons', [...premiere.querySelectorAll('button')].map(b => b.getAttribute('aria-label') + '|' + (b.dataset.tip || b.title)).join() ===
            'Modifier le message en attente|Modifier,Retirer le message en attente|Retirer');
          voir('sous la réponse qui se fait', boite(premiere).top >= boite(fil.lastElementChild).bottom - 1);
          voir('à droite, comme vos messages', Math.abs(boite(premiere).right - boite(fil.querySelector('.message.user')).right) <= 1);
          voir('à l’écran', boite(premiere).top >= vue.top && boite(bulles[1]).bottom <= vue.bottom);
          voir('saisie vidée', document.getElementById('prompt').value === '');
          voir('rien ne défile', document.documentElement.scrollHeight <= innerHeight);
          return faux;
        })()`);
        faux = wrong ?? [];
        return Array.isArray(wrong) && wrong.length === 0;
      },
      { within: 8000 },
    );
    // Dicté pendant la réponse : la flèche reste, et un seul appui met les mots en attente, comme un message écrit.
    await run(
      'message en attente : dicté pendant la réponse, un appui sur la flèche le fait attendre aussi',
      async () => {
        dictationSaid = 'Et une mouette.';
        await send('Fetch.disable');
        await send('Fetch.enable', {
          patterns: [
            { urlPattern: '*/api/tours*', requestStage: 'Request' },
            { urlPattern: '*/api/arrivees*', requestStage: 'Request' },
            { urlPattern: '*/api/status*', requestStage: 'Response' },
            { urlPattern: '*/api/dictation*', requestStage: 'Request' },
          ],
        });
        await js(`document.getElementById('dictate').click()`);
        if (!(await until(() => js(`Boolean(document.querySelector('#chat-form .dictee.dans-chat .dictee-temps'))`), 4000))) return false;
        await wait(900);
        if (!(await js(`(() => { const b = document.getElementById('send'); return b.checkVisibility() && !b.disabled; })()`))) return false;
        if (!(await click('#send'))) return false;
        return attendent(3);
      },
      () =>
        js(`[...document.querySelectorAll('#en-attente .attend-texte')].at(-1)?.textContent === 'Et une mouette.' && document.getElementById('prompt').value === ''`),
      { within: 8000 },
    );
    // La suite repart de deux messages en attente.
    await js(`(() => { document.querySelector('#chat-form .dictee button')?.click(); const b = [...document.querySelectorAll('#en-attente .attend')]; if (b.length === 3) b[2].querySelector('button[aria-label^="Retirer"]').click(); document.getElementById('prompt').value = ''; })()`);
    await attendent(2);
    dictationSaid = null;
    // What was still wrong when the step gave up (its checks are asked again until it holds).
    if (!results.at(-1)?.[1] && faux.length) problems.push(['message en attente', 'détail', faux.join(', ')]);
    await run(
      'message en attente : Modifier le reprend dans la saisie, Retirer l’enlève',
      async () => {
        await geste('Modifier');
        const repris = () =>
          js(`document.getElementById('prompt').value === "Ajoute aussi l'AVIF si c'est simple" && document.activeElement?.id === 'prompt'`);
        if (!(await until(repris, 4000)) || !(await attendent(1))) return false;
        await ecrire("Ajoute aussi l'AVIF.");
        await entree();
        if (!(await attendent(2))) return false;
        await geste('Retirer');
        return true;
      },
      () => js(`[...document.querySelectorAll('#en-attente .attend-texte')].map(texte => texte.textContent).join('|') === "Ajoute aussi l'AVIF."`),
      { within: 5000 },
    );
    await run(
      'message en attente : parti avec la réponse suivante, dans la conversation au-dessus d’elle',
      async () => {
        ouvrir();
        return true;
      },
      () =>
        js(`(() => {
          const messages = [...document.querySelectorAll('#messages > article.message')],
            vous = messages.filter(m => m.classList.contains('user')).map(m => m.textContent.replace(/\\s+/g, ' ').trim());
          const dernierVous = messages.findLastIndex(m => m.classList.contains('user')),
            dernierMoodix = messages.findLastIndex(m => !m.classList.contains('user'));
          return document.getElementById('en-attente').hidden && document.documentElement.dataset.generating !== 'true' &&
            vous.some(t => t.includes('Dessine un phare.')) && vous.some(t => t.includes("Ajoute aussi l'AVIF.")) &&
            !vous.some(t => t.includes('Et un bateau.')) && dernierVous < dernierMoodix &&
            messages[dernierMoodix].textContent.includes('Voici le phare, avec la mer.');
        })()`),
      { within: 8000 },
    );
    // (23/12) Écrite pendant une image : elle finit la réponse, la question vient sous elle, sa réponse dessous.
    let faite,
      repondre = null;
    simulated.creee = new Promise(resolve => (faite = resolve));
    simulated.replies.push(
      stream([{ choices: [{ delta: { content: 'Voici votre phare.' } }] }, { local_tool_request: { call: { id: 'call_image', type: 'function', function: { name: 'create_image', arguments: '{}' } } } }]),
      stream([{ choices: [{ delta: { content: 'C’est Tokyo.' } }] }, { choices: [{ delta: {}, finish_reason: 'stop' }] }]),
    );
    const derniers = () =>
      js(`[...document.querySelectorAll('#messages > article.message')].slice(-4).map(m => (m.classList.contains('user') ? 'vous : ' : 'moodix : ') +
        (['Crée un phare.', 'Voici votre phare.', 'Quelle est la capitale du Japon ?', 'C’est Tokyo.'].find(mots => m.textContent.includes(mots)) ?? m.textContent)).join(' | ')`);
    await run(
      'message en attente : écrit pendant une image, il vient sous elle, et sa réponse dessous',
      async () => {
        await ecrire('Crée un phare.');
        if (!(await click('#send'))) return false;
        if (!(await until(() => js(`document.getElementById('messages').lastElementChild.textContent.includes('Voici votre phare.')`), 8000))) return false;
        await ecrire('Quelle est la capitale du Japon ?');
        await entree();
        if (!(await attendent(1))) return false;
        simulated.retenir = new Promise(resolve => (repondre = resolve));
        faite(JSON.stringify({ status: 'error', message: 'Ratée.' }));
        // (La page suit la réponse que la question a ouverte : elle peut venir.)
        if (!(await until(async () => simulated.suivi === true, 8000))) return false;
        repondre();
        return true;
      },
      async () =>
        (await derniers()) === 'vous : Crée un phare. | moodix : Voici votre phare. | vous : Quelle est la capitale du Japon ? | moodix : C’est Tokyo.' &&
        (await js(`document.getElementById('en-attente').hidden && document.documentElement.dataset.generating !== 'true' && document.getElementById('prompt').value === ''`)),
      { within: 8000 },
    );
    if (!results.at(-1)?.[1]) problems.push(['message en attente', 'ordre', await derniers()]);
    simulated.retenir = new Promise(() => {});
    await run(
      'message en attente : « Interrompre » le rend à la saisie, après le message pas parti et avant ce qui s’écrit',
      async () => {
        await ecrire('Dessine une île.');
        if (!(await click('#send'))) return false;
        await until(() => js(`document.documentElement.dataset.generating === 'true'`), 5000);
        await ecrire('Avec un palmier.');
        await entree();
        await attendent(1);
        await ecrire('Et du');
        return click('#cancel');
      },
      () =>
        js(`(() => document.getElementById('en-attente').hidden && document.documentElement.dataset.generating !== 'true' &&
          document.getElementById('prompt').value === 'Dessine une île.\\n\\nAvec un palmier.\\n\\nEt du')()`),
      { within: 8000 },
    );
    await ecrire('');
    simulated = null;
    await send('Fetch.disable');
    laidOut = disposee;
  }

  /**
   * (23/12) Un message écrit pendant le travail de l'agent : il se place entre ce que Moodix avait montré et ce qu'il fait
   * ensuite, chaque bloc avec ses étapes ; la page rechargée montre la même suite. Avec MOODIX_CHECK_SHOTS=<dossier>, une
   * image pendant, et une après rechargement.
   */
  async function messagePendantLeTravail() {
    const disposee = laidOut;
    laidOut = false;
    const gardait = await keptForAStep(true),
      portes = [],
      lit = (fichier, mots, rang) =>
        stream([
          { choices: [{ delta: { content: mots } }] },
          {
            local_tool_request: {
              kind: 'agent',
              call: { id: 'call_lit' + rang, type: 'function', function: { name: 'read', arguments: JSON.stringify({ path: fichier }) } },
              etapes: [{ genre: 'pense', ms: 1000 + rang, resume: 'Je regarde ' + fichier + '.' }, { genre: 'lit', ms: 300 + rang, resume: fichier, appel: 'call_lit' + rang }],
            },
          },
        ]);
    let vu = '';
    // Chaque message ; de Moodix, ses mots et les lignes de sa trace, qu'on ouvre le temps de les lire.
    const suite = () =>
        js(`[...document.querySelectorAll('#messages > article.message')].map(article => {
          if (article.classList.contains('user')) return 'vous : ' + article.querySelector('.message-body').textContent.trim();
          const tete = article.querySelector(':scope > .tete'), ouvrir = () => tete.disabled || tete.click();
          ouvrir();
          const lignes = [...article.querySelectorAll(':scope > .trace > .etape')].map(ligne => ligne.querySelector('.ligne-objet').textContent);
          ouvrir();
          return 'moodix : ' + [...article.querySelectorAll(':scope > .message-body')].map(body => body.textContent.trim()).filter(Boolean).join(' / ') + ' [' + lignes.join(', ') + ']' +
            (document.documentElement.dataset.generating === 'true' ? '' : ' ' + tete.querySelector('.tete-duree').textContent);
        }).join('\\n')`),
      photo = async nom => {
        if (!process.env.MOODIX_CHECK_SHOTS) return;
        await wait(400);
        await writeFile(join(process.env.MOODIX_CHECK_SHOTS, nom + '.png'), Buffer.from((await send('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
      },
      detail = nom => results.at(-1)?.[1] || problems.push([nom, 'détail', vu]);
    const AVANT = 'vous : Convertis les images.\nmoodix : Je lis le script. [Je regarde a.rs., a.rs]\nvous : Ajoute aussi l’AVIF.\nmoodix : Je regarde l’AVIF.',
      // (Finie, chaque bloc dit son temps.)
      APRES = AVANT.replace('a.rs]', 'a.rs] 2 s') + ' / C’est fait, avec l’AVIF. [Je regarde b.rs., b.rs] 2 s';
    await run(
      'message pendant le travail : entre ce que Moodix avait montré et ce qu’il fait ensuite',
      async () => {
        if (!(await reloaded())) return false;
        simulated = {
          retenir: null,
          apresLOutil: [0, 1].map(() => new Promise(resolve => portes.push(resolve))),
          replies: [
            lit('a.rs', 'Je lis le script.', 1),
            lit('b.rs', 'Je regarde l’AVIF.', 2),
            stream([{ choices: [{ delta: { content: 'C’est fait, avec l’AVIF.' } }] }, { choices: [{ delta: {}, finish_reason: 'stop' }] }]),
          ],
          silence: stream([{ choices: [{ delta: {}, finish_reason: 'stop' }] }]),
        };
        await send('Fetch.enable', {
          patterns: [
            { urlPattern: '*/api/tours*', requestStage: 'Request' },
            { urlPattern: '*/api/arrivees*', requestStage: 'Request' },
            { urlPattern: '*/api/status*', requestStage: 'Response' },
          ],
        });
        await click('#chat-open');
        await newTalkIn('Default project');
        await wait(400);
        await newTalkCame();
        const ecrire = texte =>
          js(`(() => { const p = document.getElementById('prompt'); p.value = ${JSON.stringify(texte)}; p.dispatchEvent(new Event('input', { bubbles: true })); })()`);
        await ecrire('Convertis les images.');
        if (!(await click('#send'))) return false;
        if (!(await until(() => js(`document.getElementById('messages').lastElementChild?.querySelectorAll('.frise [data-trait="agit"]').length === 1`), 8000))) return false;
        await ecrire('Ajoute aussi l’AVIF.');
        await js(`document.getElementById('chat-form').requestSubmit()`);
        if (!(await until(() => js(`document.querySelectorAll('#en-attente .attend').length === 1`), 5000))) return false;
        portes[0]();
        return until(() => js(`document.getElementById('messages').textContent.includes('Je regarde l’AVIF.')`), 8000);
      },
      async () => (vu = await suite()) === AVANT + ' [Je regarde b.rs., b.rs]',
      { within: 8000 },
    );
    detail('message pendant le travail');
    await photo('message pendant le travail');
    await run(
      'message pendant le travail : la réponse finie, puis la page rechargée, la même suite',
      async () => {
        portes[1]();
        if (!(await until(() => js(`document.documentElement.dataset.generating !== 'true' && document.getElementById('messages').textContent.includes('C’est fait')`), 8000))) return false;
        if ((vu = await suite()) !== APRES) return false;
        // « Régénérer » : sous le dernier bloc seulement.
        const gestes = await js(`[...document.querySelectorAll('#messages > article.message')].map(article => Number(Boolean(article.querySelector('[aria-label="Régénérer la réponse"]')))).join('')`);
        if (gestes !== '0001') return (vu = 'Régénérer : ' + gestes) && false;
        // (Rechargée, la page s'ouvre sur une conversation neuve : celle-ci a son onglet.)
        if (!(await reloaded())) return false;
        return js(`(() => { const onglet = [...document.querySelectorAll('#bar-tabs .onglet-corps')].findLast(corps => corps.textContent.includes('Convertis les images')); onglet?.click(); return Boolean(onglet); })()`);
      },
      async () => (vu = await suite()) === APRES,
      { within: 8000 },
    );
    detail('message pendant le travail, relu');
    await photo('message pendant le travail, relu');
    simulated = null;
    await send('Fetch.disable');
    if (!(await putBack(gardait))) problems.push(['message pendant le travail', 'nettoyage', 'la page ne s’est pas rouverte']);
    laidOut = disposee;
  }

  /**
   * (24/12) Une réponse avec de vraies formules (public/chat/texte.mjs, composants/formule.mjs) : dessinées par KaTeX sous la règle de
   * sécurité de la page (toute erreur de la console arrête le contrôle), à leur place à trois tailles de fenêtre et dans le petit chat,
   * jamais leur code pendant qu'elles s'écrivent, leur code dans une copie. Avec MOODIX_CHECK_SHOTS=<dossier>, des images.
   */
  async function formules() {
    const disposee = laidOut;
    laidOut = false;
    const taille = await js(`({ largeur: innerWidth, hauteur: innerHeight })`),
      gardait = await keptForAStep(true),
      fenetre = (width, height) => send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false }),
      photo = async nom => {
        if (!process.env.MOODIX_CHECK_SHOTS) return;
        const { data } = await send('Page.captureScreenshot', { format: 'png' });
        await writeFile(join(process.env.MOODIX_CHECK_SHOTS, nom + '.png'), Buffer.from(data, 'base64'));
      };
    await fenetre(1280, 720);
    const longue = Array.from({ length: 30 }, (_, i) => 'a_{' + i + '} x^{' + i + '}').join(' + '),
      reponse = [
        '## Le calcul de $x_1$', '',
        'On vérifie : $2*3*3 - 5*3 - 3 = 0$, avec $|x_{1}| < 3$ et $\\vec{u}$.', '',
        '$$\\Delta = b^2 - 4ac = 49$$', '',
        '\\[', '\\begin{cases} x + y = 3{,}5 \\\\ x - y = 1 \\\\ x \\ge 0 \\\\ y \\ge 0 \\end{cases}', '\\]', '',
        '- Trop longue : $$' + longue + '$$', '- D’un seul tenant : $\\frac{' + longue + '}{2}$ et la suite.', '',
        '| Cas | Valeur |', '| --- | --- |', '| $|x| < 1$ | \\(\\frac{1}{1 - x}\\) |', '',
        'Celle-ci est fausse, $\\frac{a}{\\inconnue}$, et le prix reste 5 $ ou 10 $ ; le code aussi : `$x_1$`.',
      ].join('\n'),
      derniere = `[...document.querySelectorAll('#messages > article.message.assistant')].at(-1)`,
      /** Ce qui sort de sa place : la page qui défile, une formule hors du texte, une ligne coupée. */
      deborde = `(() => { const corps = ${derniere}.querySelector('.message-body'), la = corps.getBoundingClientRect(), dit = [];
        if (document.documentElement.scrollHeight > innerHeight + 1 || document.documentElement.scrollWidth > innerWidth + 1) dit.push('la page défile');
        for (const f of corps.querySelectorAll('.formule')) { const b = f.getBoundingClientRect(), nom = (f.dataset.source ?? '').slice(0, 24);
          if (b.left < la.left - 1 || b.right > la.right + 1) dit.push(nom + ' sort du texte');
          if (!f.matches('.seule') && f.closest('p, li') && b.width && !f.matches('.large') && [...f.querySelectorAll('.katex-base')].some(un => un.getBoundingClientRect().right > la.right + 1)) dit.push(nom + ' sort de sa ligne');
          if (f.matches('.seule') && f.scrollHeight > f.clientHeight + 2) dit.push(nom + ' est coupée en hauteur'); }
        return dit; })()`;
    let vu = '';
    const detail = () => results.at(-1)?.[1] || problems.push([step, 'détail', vu]);
    await development('history/save', {
      id: randomUUID(),
      incomplete: false,
      projectId: 'inbox',
      messages: [{ role: 'user', content: 'Combien vaut $x_1$ ?' }, { role: 'assistant', content: reponse, etapes: [], bilan: { ms: 2000 } }],
    });
    await run(
      'formules : dessinées dans la réponse, KaTeX chargé pour elles seules ; ce que vous écrivez, un prix et du code restent tels quels',
      async () => {
        if (!(await reloaded())) return false;
        await click('#chat-open');
        await newTalkIn('Default project');
        await wait(400);
        await newTalkCame();
        if (!(await until(() => js(`document.querySelector('.resume-item')?.disabled === false`), 5000))) return false;
        if (await js(`Boolean(window.katex || document.querySelector('link[href*="katex"]'))`)) return problems.push([step, 'état', 'KaTeX est chargé avant toute formule']) < 0;
        await wait(600);
        return tap('.resume-item');
      },
      async () => {
        vu = await js(`(() => { const article = ${derniere}, corps = article?.querySelector('.message-body'); if (!corps) return 'pas de réponse';
          const toutes = [...corps.querySelectorAll('.formule')], p = [...corps.querySelectorAll(':scope > p')].at(-1);
          return JSON.stringify([toutes.length, toutes.filter(f => f.querySelector('.katex-html')).length, toutes.filter(f => f.querySelector('math')).length,
            document.querySelector('#messages > .message.user .message-body').textContent, corps.querySelectorAll('td').length, p?.querySelector('.fausse > code')?.textContent,
            p?.querySelector('.fausse > code')?.dataset.tip, p?.textContent.includes('5 $ ou 10 $'), [...(p?.querySelectorAll('code') ?? [])].at(-1)?.textContent]); })()`);
        return vu === JSON.stringify([11, 10, 10, 'Combien vaut $x_1$ ?', 2, '$\\frac{a}{\\inconnue}$', 'Commande inconnue : \\inconnue', true, '$x_1$']);
      },
      { within: 5000 },
    );
    detail();
    await photo('formules');
    for (const [width, height] of [[1280, 720], [800, 600], [560, 420]])
      await run(
        `formules : rien ne sort de sa place, la page ne défile pas (${width} × ${height})`,
        async () => {
          await fenetre(width, height);
          await wait(400);
          await photo('formules ' + width);
        },
        async () => {
          const dit = await js(deborde);
          for (const quoi of dit) problems.push([step, 'état', quoi]);
          return !dit.length;
        },
      );
    await fenetre(1280, 720);
    await run(
      'formules : écrites mot après mot, leur code ne se voit jamais, et ce qui est fini reste en place',
      async () => {
        vu = await js(`(async () => {
          const { poserLeTexte } = await import('/chat/texte.mjs'), hote = document.createElement('div'), texte = ${JSON.stringify(reponse.slice(0, reponse.indexOf('- D’un seul')))}, fautes = [];
          hote.className = 'message-body markdown';
          ${derniere}.append(hote);
          let haut = 0, faites = 0, premier = null;
          for (let fin = 1; fin <= texte.length; fin++) {
            poserLeTexte(hote, texte.slice(0, fin), { vivante: true });
            const toutes = [...hote.querySelectorAll('.formule')], ici = toutes.filter(f => f.querySelector('.katex')).length, reste = hote.cloneNode(true);
            reste.querySelectorAll('.formule').forEach(f => f.remove());
            if (/[\\\\\\\\$^{}]/.test(reste.textContent)) fautes.push('du code : ' + reste.textContent.slice(-20));
            if (toutes.some(f => !f.querySelector('.katex') && f.textContent && getComputedStyle(f).visibility !== 'hidden')) fautes.push('une formule montre son code');
            if (ici < faites || hote.offsetHeight < haut - 1) fautes.push('un saut à ' + fin + ' : ' + [haut, hote.offsetHeight, faites, ici]);
            haut = hote.offsetHeight; faites = ici;
            if (fin === 60) premier = hote.querySelector('h2 .katex');
          }
          if (!premier || premier !== hote.querySelector('h2 .katex')) fautes.push('la première formule a été refaite');
          hote.remove();
          return JSON.stringify([faites, fautes.slice(0, 4)]);
        })()`);
        return true;
      },
      () => vu === '[7,[]]',
    );
    detail();
    await run(
      'formules : « Copier la réponse » et une sélection rendent leur code, une fois',
      async () => {
        vu = await js(`(async () => {
          const article = ${derniere}, corps = article.querySelector('.message-body'), prise = { mots: '' }, vrai = navigator.clipboard.writeText;
          navigator.clipboard.writeText = async mots => void (prise.mots = mots);
          article.querySelector('[aria-label="Copier la réponse"]').click();
          await new Promise(fini => setTimeout(fini, 50));
          navigator.clipboard.writeText = vrai;
          const donnees = new DataTransfer();
          getSelection().selectAllChildren(corps);
          corps.firstElementChild.dispatchEvent(new ClipboardEvent('copy', { clipboardData: donnees, bubbles: true, cancelable: true }));
          getSelection().removeAllRanges();
          return JSON.stringify([prise.mots, donnees.getData('text/plain')].map(mots => ['$2*3*3 - 5*3 - 3 = 0$', '$$\\\\Delta = b^2 - 4ac = 49$$', '$|x| < 1$'].map(code => mots.split(code).length - 1)));
        })()`);
        return true;
      },
      () => vu === '[[1,1,1],[1,1,1]]',
    );
    detail();
    await run(
      'formules : dans le petit chat, rien ne sort de sa place',
      async () => {
        await click('#studio-open');
        await wait(600);
        await click('#agent-open');
        await until(() => js(`document.body.dataset.chat === 'open'`), 4000);
        await wait(600);
        await photo('formules petit chat');
      },
      async () => {
        const dit = await js(deborde);
        for (const quoi of dit) problems.push([step, 'état', quoi]);
        return !dit.length;
      },
    );
    await click('#conv-fold');
    await click('#chat-open');
    await fenetre(taille.largeur, taille.hauteur);
    if (!(await putBack(gardait))) problems.push(['formules', 'nettoyage', 'la page ne s’est pas rouverte']);
    laidOut = disposee;
  }
  /**
   * (23/12) Quatre retours sur le Chat : la frise garde ses ratés visibles à tout nombre d'étapes ; une référence regardée
   * se dit dans la trace, pas dans la réponse ; un chemin dit son dossier et se clique (l'ouverture est remplacée dans la
   * page : aucune fenêtre ne s'ouvre) ; une référence envoyée s'agrandit. Avec MOODIX_CHECK_SHOTS=<dossier>, des images.
   */
  async function retoursDuChat() {
    const disposee = laidOut;
    laidOut = false;
    const taille = await js(`({ largeur: innerWidth, hauteur: innerHeight })`);
    await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 720, deviceScaleFactor: 1, mobile: false });
    const gardait = await keptForAStep(true);
    let vu = '';
    const detail = nom => results.at(-1)?.[1] || problems.push([nom, 'détail', vu]),
      photo = async (nom, clip) => {
        if (!process.env.MOODIX_CHECK_SHOTS) return;
        await wait(300);
        const { data } = await send('Page.captureScreenshot', { format: 'png', ...(clip ? { clip } : {}) });
        await writeFile(join(process.env.MOODIX_CHECK_SHOTS, nom + '.png'), Buffer.from(data, 'base64'));
      };
    const source = fileURLToPath(new URL('../public/markdown.mjs', import.meta.url)).replaceAll('\\', '/'),
      dossier = fileURLToPath(new URL('../public', import.meta.url)).replace(/[\\/]$/, ''),
      image = await js(`(() => { const toile = document.createElement('canvas'); toile.width = 157; toile.height = 103; const c = toile.getContext('2d');
        c.fillStyle = '#345'; c.fillRect(0, 0, 157, 103); c.fillStyle = '#eee8de'; c.fillRect(20, 20, 60, 40); return toile.toDataURL('image/png'); })()`);
    // L'original de l'image jointe, gardé d'abord comme la page le garde.
    const appel = 'call_ref',
      id = randomUUID(),
      { token } = await (await fetch(app.url + '/api/bootstrap?brief=1')).json(),
      jointe = await (await fetch(app.url + '/api/attachments', { method: 'POST', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'image/png', 'X-Conversation-Id': id }, body: Buffer.from(image.split(',')[1], 'base64') })).json();
    await development('history/save', {
      id,
      incomplete: false,
      projectId: 'inbox',
      messages: [
        { role: 'user', content: [{ type: 'text', text: 'Regarde #ref1.' }, { type: 'image_url', file: jointe.file, image_url: { url: image }, ref: '#ref1' }] },
        {
          role: 'assistant',
          content: 'L’image est là : `' + source + '`. Un type, `text/html`, et un absent : `F:/inexistant-moodix/rien/x.png`.',
          tool_calls: [{ id: appel, type: 'function', function: { name: 'local_read_resource', arguments: '{"ids":["a"]}' } }],
          etapes: [{ genre: 'lit', ms: 900, resume: '#ref1', appel }, { genre: 'commande', ms: 400, resume: 'npm test', issue: 'echec', code: 1 }],
          bilan: { ms: 2000 },
        },
        { role: 'tool', tool_call_id: appel, content: '{"status":"loaded","resources":[]}' },
      ],
    });
    const listeDernier = `[...document.querySelectorAll('#messages > article.message.assistant')].at(-1)`;
    await run(
      'retours : la référence regardée se dit dans la trace, pas dans la réponse',
      async () => {
        if (!(await reloaded())) return false;
        await click('#chat-open');
        await newTalkIn('Default project');
        await wait(400);
        await newTalkCame();
        // (23/12) « + » pressé depuis l'accueil : ses cartes se cliquent (elles restaient grisées).
        if (!(await until(() => js(`document.querySelector('.resume-item')?.disabled === false`), 5000))) return false;
        await wait(600);
        if (!(await tap('.resume-item'))) return false;
        if (!(await until(() => js(`Boolean(${listeDernier}?.querySelector('.tete'))`), 5000))) return false;
        return js(`(${listeDernier}.querySelector(':scope > .tete').click(), true)`);
      },
      async () => {
        vu = await js(`(() => { const article = ${listeDernier};
          if (!article) return 'pas de réponse : ' + [document.getElementById('notice-text')?.textContent, document.querySelectorAll('.resume-item').length, document.querySelector('#messages')?.textContent.slice(0, 80), [...document.querySelectorAll('.resume-item')].map(un => un.textContent).join('/')].join(' ; ');
          return [article.querySelector('.message-body').textContent.includes('A regardé'), article.textContent.includes('A regardé'),
            [...article.querySelectorAll(':scope > .trace > .etape')].map(l => l.querySelector('.ligne-verbe').textContent + ' · ' + l.querySelector('.ligne-objet').textContent).join(' | ')].join(' ; '); })()`);
        return vu === 'false ; false ; Regardé · #ref1 | Lancé · npm test';
      },
      { within: 5000 },
    );
    detail('retours : trace');
    await photo('trace');
    await run(
      'retours : un chemin dit son dossier, un absent redevient un code, un type reste un code',
      async () => {
        await js(`(() => { window.__ouverts = []; const vrai = window.fetch; window.__fetch = vrai;
          window.fetch = (url, options) => { if (String(url).endsWith('chemins/dossier') && JSON.parse(options.body).ouvrir) {
              window.__ouverts.push(JSON.parse(options.body).chemin); return Promise.resolve(Response.json({ dossier: 'x' })); }
            return vrai(url, options); };
          const codes = [...${listeDernier}.querySelectorAll('.message-body code.chemin')];
          codes.forEach(code => code.focus()); codes[0]?.focus(); return true; })()`);
        return true;
      },
      async () => {
        vu = await js(`JSON.stringify([...${listeDernier}.querySelectorAll('.message-body code')].map(code => [code.classList.contains('chemin'), code.dataset.tip ?? '']))`);
        const lus = JSON.parse(vu);
        return lus.length === 3 && lus[0][0] && lus[0][1] === 'Ouvrir ' + dossier && !lus[1][0] && !lus[1][1] && !lus[2][0] && lus[2][1] === 'Rien à ce chemin sur cet ordinateur.';
      },
      { within: 5000, allowed: /\/api\/chemins\/dossier$/ },
    );
    detail('retours : chemin survolé');
    await photo('chemin');
    await run(
      'retours : un clic et Entrée demandent d’ouvrir le dossier',
      async () => {
        await tap('#messages code.chemin');
        await js(`${listeDernier}.querySelector('code.chemin').focus()`);
        await press('Enter', 'Enter', 13, '\r');
        return true;
      },
      async () => (vu = await js(`JSON.stringify(window.__ouverts)`)) === JSON.stringify([source, source]),
      { within: 3000 },
    );
    detail('retours : chemin cliqué');
    await js(`(window.fetch = window.__fetch, true)`);
    await run(
      'retours : la référence envoyée s’agrandit, trois fois ses pixels au plus',
      () => tap('#messages .message-ref > .voir'),
      async () => {
        vu = await js(`(() => { const fenetre = document.querySelector('dialog.agrandie[open]'), image = fenetre?.querySelector('img'), boite = image?.getBoundingClientRect();
          return fenetre ? [Math.round(boite.width), Math.round(boite.height), getComputedStyle(image).borderRadius, fenetre.querySelector('p').textContent, document.body.dataset.take ?? ''].join(' ; ') : 'fermée'; })()`);
        return vu === '471 ; 309 ; 10px ; #ref1 · Image enregistrée 1 · 157 × 103 ; ';
      },
      { within: 3000 },
    );
    detail('retours : agrandie');
    await photo('agrandie');
    await run(
      'retours : Échap la ferme et le clavier revient sur la vignette ; un clic la ferme aussi',
      async () => {
        await press('Escape', 'Escape', 27);
        if (!(await until(() => js(`!document.querySelector('dialog.agrandie') && document.activeElement?.matches('.message-ref > .voir')`), 3000))) return false;
        await press('Enter', 'Enter', 13, '\r');
        if (!(await until(() => js(`Boolean(document.querySelector('dialog.agrandie[open]'))`), 3000))) return false;
        await photo('agrandie au clavier');
        return tap('dialog.agrandie > img');
      },
      () => js(`!document.querySelector('dialog.agrandie')`),
      { within: 3000 },
    );
    await photo('message envoyé');
    await run(
      'retours : une image jointe, pas encore envoyée, s’agrandit aussi ; sa croix la retire toujours',
      async () => {
        // « Modifier » remet le message dans la saisie, son image jointe avec lui.
        if (!(await click('#messages .message-actions [aria-label^="Modifier"]'))) return false;
        if (!(await until(() => js(`Boolean(document.querySelector('#attachments .attachment > .voir'))`), 5000))) return false;
        if (!(await tap('#attachments .attachment > .voir'))) return false;
        if (!(await until(() => js(`Boolean(document.querySelector('dialog.agrandie[open] > img')?.naturalWidth)`), 3000))) return false;
        await photo('jointe agrandie');
        await press('Escape', 'Escape', 27);
        return true;
      },
      async () => {
        vu = await js(`(() => { const boite = document.querySelector('#attachments .attachment'), voir = boite?.querySelector(':scope > .voir'), croix = boite?.querySelector(':scope > button:not(.voir)');
          if (!voir || !croix) return 'pas de vignette';
          const lu = [Math.round(voir.getBoundingClientRect().width), Math.round(voir.getBoundingClientRect().height), croix.getBoundingClientRect().width, Boolean(document.querySelector('dialog.agrandie'))].join(' ; ');
          // (La croix ne se presse qu'une fois tout le reste vrai.)
          if (lu !== '96 ; 62 ; 22 ; false') return lu;
          croix.click(); return lu + ' ; ' + document.querySelectorAll('#attachments .attachment').length; })()`);
        return vu === '96 ; 62 ; 22 ; false ; 0';
      },
      { within: 3000 },
    );
    detail('retours : jointe');
    // La frise, à 400 px : des étapes de tous les genres, des ratés seuls et quatre de suite, finie et en cours.
    await run(
      'retours : la frise garde chaque raté visible, de 6 à 200 étapes',
      () =>
        js(`(async () => {
          const { frise } = await import('/chat/trace/frise.mjs');
          const banc = document.createElement('div'); banc.id = 'banc-frise';
          banc.style.cssText = 'position:fixed;left:0;top:0;z-index:99999;width:400px;padding:12px;background:#0b0b0b';
          const genres = ['pense', 'lit', 'ecrit', 'commande', 'genere', 'attend', 'cherche'];
          for (const nombre of [6, 40, 60, 66, 106, 200]) for (const vivant of [false, true]) {
            const etapes = Array.from({ length: nombre }, (_, i) => {
              // (Soixante : toutes ratées.)
              const rate = nombre === 60 || i === nombre - 3 || (nombre > 8 && i % 17 === 5) || (nombre > 8 && i >= nombre - 12 && i < nombre - 8) || (nombre === 6 && i === 1);
              return { genre: genres[i % genres.length], ms: 400 + (i * 137) % 900, resume: 'x', nombre: 1, ...(rate ? { issue: ['echec', 'refuse', 'arrete', 'delai'][i % 4] } : {}), ...(vivant && i === nombre - 1 ? { vivante: true } : {}) };
            });
            const une = frise(), titre = document.createElement('div');
            titre.textContent = nombre + (vivant ? ' en cours' : ' finie'); titre.style.cssText = 'font:11px monospace;color:#888';
            une.element.dataset.nombre = nombre;
            banc.append(titre, une.element);
            une.dire(etapes, vivant);
          }
          document.body.append(banc);
          return true; })()`),
      async () => {
        vu = await js(`JSON.stringify([...document.querySelectorAll('#banc-frise .frise')].map(f => {
          const rates = [...f.querySelectorAll('[data-trait="rate"]')].map(t => t.getBoundingClientRect()), bord = f.getBoundingClientRect();
          const boites = [...f.children].map(t => t.getBoundingClientRect());
          return [Number(f.dataset.nombre), bord.width, boites.length, boites[boites.length - 1].left - boites[boites.length - 2].right, Math.min(...boites.map(b => b.width)), Math.min(...rates.map(r => r.width)), rates.filter(r => r.left >= bord.left - 0.5).length, rates.length, boites[0].left - bord.left];
        }))`);
        const borne = valeur => Math.max(1, Math.min(3, Math.floor(valeur)));
        return JSON.parse(vu).every(([n, large, traits, ecart, mince, rate, vus, tous, premier]) => {
          // Un raté tient trois places ; aucune étape ne sort de la barre tant qu'il y a la place.
          const places = traits + 2 * tous,
            trait = borne(large / places / 2);
          return (n === 200 || premier >= -0.5) && Math.abs(ecart - borne(large / places / 3.3)) < 0.05 && mince >= trait - 0.05 && rate >= 3 * trait + 1 - 0.05 && (n === 200 || vus === tous);
        });
      },
    );
    detail('retours : frise');
    await photo('frise', { x: 0, y: 0, width: 424, height: 320, scale: 4 });
    await js(`(document.getElementById('banc-frise')?.remove(), true)`);
    if (!(await putBack(gardait))) problems.push(['retours du Chat', 'nettoyage', 'la page ne s’est pas rouverte']);
    await send('Emulation.setDeviceMetricsOverride', { width: taille.largeur, height: taille.hauteur, deviceScaleFactor: 1, mobile: false });
    laidOut = disposee;
  }

  /**
   * (24/12) Remettre les fichiers comme avant une réponse (public/chat/remettre.mjs), à 1280 × 720 : l'icône et sa bulle sous la
   * réponse survolée ; la question à la place de la saisie, dont le bas ne bouge pas, et sa liste, longue, qui s'ouvre au-dessus de la
   * phrase sans la bouger ; Échap, la liste puis la question ; « Modifier », pressé sous le message à la souris, qui demande d'abord ce
   * que deviennent ces fichiers ; « Fichiers remis », puis « Rétablir » ; la note du serveur n'est jamais à l'écran. Ce que le serveur
   * dit des changements est donné par la page : aucun fichier ne bouge.
   */
  async function remettreLesFichiers() {
    const disposee = laidOut;
    laidOut = false;
    const taille = await js(`({ largeur: innerWidth, hauteur: innerHeight })`);
    await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 720, deviceScaleFactor: 1, mobile: false });
    const gardait = await keptForAStep(true),
      appel = 'call_range',
      NOM = 'Remettre les fichiers comme avant cette réponse',
      ICONE = '#messages .message.assistant .message-actions [aria-label="' + NOM + '"]',
      laisse = (raison, nom) => ({ chemin: 'C:\\Factures\\' + nom, nom, raison, detail: null, reponse: null }),
      sienne = plus => ({ id: 'r1', quand: '2026-12-24T09:00:00Z', appels: [appel], commande: true, aRemettre: 3, aRetablir: 0, ...plus,
        fichiers: [{ quoi: 'deplace', modifie: false, dossier: false, chemin: 'C:\\Factures\\a.pdf', nom: 'a.pdf', de: null, appels: [appel], etat: 'fait', raison: null }] }),
      reponses = {
        liste: { reponses: [sienne()], oublie: false, enCours: false },
        // Toutes les raisons : plus de lignes que le bloc n'en montre.
        prevision: { sens: 'remettre', reviennent: 192, deplaces: 192, retires: ['sommaire.csv'], commande: true,
          laisses: ['change', 'reponse-suivante', 'absent', 'place-prise', 'trop-gros', 'trop-ancien', 'pas-garde', 'interrompu', 'disque-absent', 'refuse'].flatMap((raison, rang) => [laisse(raison, rang + 'a.pdf'), laisse(raison, rang + 'b.pdf')]) },
        remise: { revenus: 193, laisses: [], reponses: [sienne({ aRemettre: 0, aRetablir: 193 })], revision: null,
          message: { role: 'user', internal: true, content: 'Note from Moodix, not written by the user: the user undid the file changes of an earlier answer of yours.' } },
      };
    reponses.remise.laisses = reponses.prevision.laisses;
    let vu = '';
    const detail = nom => results.at(-1)?.[1] || problems.push([nom, 'détail', vu]);
    await development('history/save', {
      id: randomUUID(),
      incomplete: false,
      projectId: 'inbox',
      messages: [
        { role: 'user', content: 'Range mes factures.' },
        { role: 'assistant', content: '', tool_calls: [{ id: appel, type: 'function', function: { name: 'write', arguments: '{"path":"sommaire.csv","content":"x"}' } }], etapes: [{ genre: 'ecrit', ms: 900, resume: 'sommaire.csv', appel }] },
        { role: 'tool', tool_call_id: appel, content: 'Created sommaire.csv (1 line)' },
        { role: 'assistant', content: 'Vos factures sont rangées.', etapes: [], bilan: { ms: 2000 } },
      ],
    });
    await run(
      'remettre : l’icône vient sous la réponse, après « Copier » et « Régénérer », avec sa bulle',
      async () => {
        if (!(await reloaded())) return false;
        await click('#chat-open');
        await newTalkIn('Default project');
        await wait(400);
        await newTalkCame();
        await js(`(() => { const vrai = window.__fetch = window.fetch, dites = ${JSON.stringify(reponses)};
          window.__remises = [];
          window.fetch = (url, options) => {
            const chemin = String(url).split('/api/changements/')[1];
            if (!chemin) return vrai(url, options);
            const quoi = chemin.includes('?sens=') ? 'prevision' : options?.method === 'POST' ? 'remise' : 'liste';
            window.__remises.push(quoi);
            return Promise.resolve(Response.json(dites[quoi]));
          };
          return true; })()`);
        if (!(await until(() => js(`document.querySelector('.resume-item')?.disabled === false`), 5000))) return false;
        await wait(600);
        if (!(await tap('.resume-item'))) return false;
        if (!(await until(() => js(`Boolean(document.querySelector(${JSON.stringify(ICONE)}))`), 5000))) return false;
        await wait(400);
        const ou = await js(`(() => { const b = document.querySelector(${JSON.stringify(ICONE)}).getBoundingClientRect(); return { x: Math.round(b.x + b.width / 2), y: Math.round(b.y + b.height / 2) }; })()`);
        await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: ou.x - 60, y: ou.y - 30 });
        await send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...ou });
        return true;
      },
      async () => {
        vu = await js(`(() => { const icone = document.querySelector(${JSON.stringify(ICONE)}), rangee = icone?.parentElement, bulle = document.getElementById('help-bubble');
          return [[...(rangee?.children ?? [])].map(un => un.getAttribute('aria-label')).join(' | '), rangee && getComputedStyle(rangee).opacity, bulle.hidden ? '' : bulle.textContent].join(' ; '); })()`);
        return vu === 'Copier la réponse | Régénérer la réponse | ' + NOM + ' ; 1 ; ' + NOM;
      },
      { within: 5000 },
    );
    detail('remettre : icône');
    // Où sont le bas du cadre, la phrase et la première réponse, et ce que la question dit.
    const laQuestion = () => js(`(() => { const cadre = document.getElementById('chat-form'), bloc = cadre.querySelector('.interroge'), liste = bloc?.querySelector('.interroge-liste');
          if (!bloc) return { dite: 'pas de question', bas: Math.round(cadre.getBoundingClientRect().bottom) };
          const y = un => Math.round(un.getBoundingClientRect().top), icone = document.querySelector('#messages .message-actions > [aria-pressed="true"]'), reponses = [...bloc.querySelectorAll('.interroge-reponse')],
            vues = reponses.every(un => { const b = un.getBoundingClientRect(); return document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2)?.closest('.interroge-reponse') === un; });
          return { dite: [bloc.querySelector('.interroge-phrase').textContent, reponses.map(un => un.querySelector('.interroge-dit').innerText.replace(/\\s+/g, ' ')).join(' | '), vues, document.documentElement.scrollHeight <= innerHeight,
              document.getElementById('prompt').checkVisibility(), icone?.getAttribute('aria-label') === ${JSON.stringify(NOM)} && icone.getBoundingClientRect().bottom <= cadre.getBoundingClientRect().top].join(' ; '),
            bas: Math.round(cadre.getBoundingClientRect().bottom), phrase: y(bloc.querySelector('.interroge-phrase')), reponse: y(reponses[0]),
            liste: liste && [liste.querySelector('p').textContent, liste.querySelectorAll('li').length, liste.scrollHeight > liste.clientHeight + 50, liste.getBoundingClientRect().bottom <= y(bloc.querySelector('.interroge-phrase'))].join(' ; ') }; })()`),
      DITE = 'Remettre les 213 fichiers comme avant cette réponse ? ; Remettre Vos fichiers redeviennent comme avant, sauf 20 | Ne rien changer ; true ; true ; false ; true';
    let bas = 0,
      posee;
    await run(
      'remettre : la question prend la place de la saisie, dont le bas ne bouge pas ; l’icône pressée reste en vue',
      async () => {
        bas = (await laQuestion()).bas;
        return tap(ICONE);
      },
      async () => {
        const la = await laQuestion();
        vu = JSON.stringify(la);
        return la.dite === DITE && la.bas === bas && !la.liste;
      },
      { within: 5000 },
    );
    detail('remettre : question');
    await run(
      'remettre : « 213 fichiers » ouvre sa liste au-dessus ; elle défile dans son bloc, la phrase et les réponses ne bougent pas',
      async () => {
        await saisiePosee();
        posee = await laQuestion();
        return tap('#chat-form .interroge-lien');
      },
      async () => {
        const la = await laQuestion();
        vu = JSON.stringify(la);
        return la.dite === DITE && la.liste === '2 fichiers ont changé depuis : ils ne bougent pas ; 21 ; true ; true' && ['bas', 'phrase', 'reponse'].every(quoi => la[quoi] === posee[quoi]);
      },
      { within: 3000 },
    );
    detail('remettre : liste');
    await run(
      'remettre : Échap ferme la liste, puis la question ; la saisie revient',
      async () => {
        await key('Escape', 'Escape', 27);
        await saisiePosee();
        vu = JSON.stringify(await laQuestion());
        if (!vu.includes('Remettre les 213') || vu.includes('2 fichiers ont')) return false;
        await key('Escape', 'Escape', 27);
        return true;
      },
      async () => {
        vu = (await laQuestion()).dite + ' ; ' + (await js(`[document.getElementById('prompt').checkVisibility(), document.activeElement?.id, document.querySelector('#messages [aria-pressed]') === null, window.__remises.join(' ')].join(' ; ')`));
        return vu === 'pas de question ; true ; prompt ; true ; liste prevision';
      },
      { within: 3000 },
    );
    detail('remettre : Échap');
    const CRAYON = '#messages .message.user .message-actions > .bouton-icone';
    await run(
      'modifier : son crayon se presse sous le message ; la question d’abord, la réponse qui partirait pâlit, elle seule',
      async () => {
        const ou = await js(`(() => { const b = document.querySelector('#messages .message.user .message-body').getBoundingClientRect(); return { x: Math.round(b.right - 20), y: Math.round(b.bottom - 6) }; })()`);
        await send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...ou });
        await wait(300);
        return tap(CRAYON);
      },
      async () => {
        vu = await js(`(() => { const bloc = document.querySelector('#chat-form .interroge'), crayon = document.querySelector('${CRAYON}'), palis = [...document.querySelectorAll('#messages > .message')].map(un => getComputedStyle(un.querySelector('.message-body')).opacity);
          return [bloc?.querySelector('.interroge-phrase').textContent, [...(bloc?.querySelectorAll('.interroge-dit') ?? [])].map(un => un.innerText.replace(/\\s+/g, ' ')).join(' | '), palis.join(' '), crayon.getAttribute('aria-pressed'), getComputedStyle(crayon.parentElement).opacity].join(' ; '); })()`);
        return vu === 'Avant de modifier, que faire des 213 fichiers changés par cette réponse ? ; Annuler les changements Vos fichiers redeviennent comme avant, sauf 20 | Garder les changements Vous ne pourrez plus les annuler | Ne pas modifier ; 1 0.45 ; true ; 1';
      },
      { within: 5000 },
    );
    detail('modifier : question');
    await run(
      'modifier : « Ne pas modifier », rien n’a changé',
      () => key('Escape', 'Escape', 27).then(() => true),
      async () => {
        vu = await js(`[document.querySelector('#chat-form .interroge') === null, document.getElementById('prompt').value, document.querySelectorAll('#messages > .message').length, document.querySelector('#messages :is([data-partirait], [aria-pressed])') === null].join(' ; ')`);
        return vu === 'true ;  ; 2 ; true';
      },
      { within: 3000 },
    );
    detail('modifier : renoncé');
    await run(
      'remettre : « Fichiers remis » un instant sur l’icône, sans une ligne de plus dans le fil',
      async () => {
        if (!(await tap(ICONE)) || !(await until(() => js(`document.querySelector('#chat-form .interroge') !== null`), 3000))) return false;
        await saisiePosee();
        return tap('#chat-form .interroge-reponse');
      },
      async () => {
        vu = await js(`(() => { const fait = document.querySelector('#messages .message-actions > [data-fait]'), bulle = document.getElementById('help-bubble');
          return [fait?.dataset.tip, fait && getComputedStyle(fait.parentElement).opacity, bulle.hidden ? '' : bulle.textContent, document.querySelector('#chat-form .interroge') === null, document.querySelectorAll('#messages > article').length, document.getElementById('messages').textContent.includes('Note from')].join(' ; '); })()`);
        return vu === 'Fichiers remis ; 1 ; Fichiers remis ; true ; 2 ; false';
      },
      { within: 1500 },
    );
    detail('remettre : fait');
    await run(
      'remettre : puis « Rétablir », et rien d’autre n’a été demandé au serveur',
      () => true,
      async () => {
        vu = await js(`[document.querySelector('#messages .message-actions > [data-dite]')?.getAttribute('aria-label'), document.querySelector('#messages [data-fait]') === null, window.__remises.join(' ')].join(' ; ')`);
        return vu === 'Rétablir les fichiers de cette réponse ; true ; liste prevision prevision prevision remise';
      },
      { within: 4000 },
    );
    detail('remettre : rétablir');
    await js(`(window.fetch = window.__fetch, true)`);
    if (!(await putBack(gardait))) problems.push(['remettre les fichiers', 'nettoyage', 'la page ne s’est pas rouverte']);
    await send('Emulation.setDeviceMetricsOverride', { width: taille.largeur, height: taille.hauteur, deviceScaleFactor: 1, mobile: false });
    laidOut = disposee;
  }

  /**
   * (22/12) Les sous-agents dans la conversation principale, à 1280 × 720 : la réponse de Moodix (imitée, retenue) en
   * lance un ; sa ligne (son signe, son nom, ce qu'il fait, son temps) passe d'« À venir » à « En cours » puis à « Fait »,
   * comme son propre tour le dit sur le fil ; ce qu'il écrit à Moodix se lit aussitôt dessous ; un clic entre dans sa
   * conversation (la barre, sa consigne, sa réponse, la saisie qui lui écrit, le modèle grisé avec sa raison) ; Échap
   * ramène là où vous étiez ; la réponse finie, sa ligne n'est plus que dans la trace. Les tours sont imités, sa
   * conversation écrite au serveur ; la page est la vraie.
   */
  /** La saisie est à sa place : le passage de l'accueil à la conversation, ou l'arrivée d'une question, est fini. */
  const saisiePosee = () => until(() => js(`document.getElementById('chat-form').getAnimations().length === 0`), 3000);
  async function sousAgents() {
    const disposee = laidOut;
    laidOut = false;
    const taille = await js(`({ largeur: innerWidth, hauteur: innerHeight })`);
    await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 720, deviceScaleFactor: 1, mobile: false });
    const NOM = 'Tests des exports',
      enfant = randomUUID(),
      TOUR_ENFANT = 'tour-verif-sous-agent',
      appel = 'call_sousagent0000000000001';
    let ouvrir,
      principal = null,
      vueAvant = null,
      faux = [];
    simulated = {
      retenir: new Promise(resolve => (ouvrir = resolve)),
      replies: [stream([{ choices: [{ delta: { content: 'Les deux exports sont trouvés.' } }] }, { choices: [{ delta: {}, finish_reason: 'stop' }] }])],
      silence: stream([{ choices: [{ delta: {}, finish_reason: 'stop' }] }]),
    };
    await send('Fetch.enable', {
      patterns: [
        { urlPattern: '*/api/tours*', requestStage: 'Request' },
        { urlPattern: '*/api/arrivees*', requestStage: 'Request' },
        { urlPattern: '*/api/status*', requestStage: 'Response' },
      ],
    });
    const dire = (tour, conversationId, evenement) => development('essai/fil', { tour, conversationId, evenement });
    // Le tour du sous-agent, tel que le serveur le dit sur le fil (sa conversation, son id) : la page le suit par elle.
    const etatEnfant = (etat, plus = {}) =>
      dire(TOUR_ENFANT, enfant, {
        quoi: 'etat',
        etat,
        tour: { id: TOUR_ENFANT, conversationId: enfant, etat, texte: '', raisonnement: '', note: '', attente: null, creation: null, fin: null, ...plus },
      });
    // Ce qui est faux quand l'étape abandonne (ses vérifications sont redemandées jusqu'à ce qu'elles tiennent).
    const voir = async expression => {
      const lus = await js(expression);
      faux = Array.isArray(lus) ? lus : ['la page ne répond pas'];
      return faux.length === 0;
    };
    const detail = nom => {
      if (!results.at(-1)?.[1] && faux.length) problems.push([nom, 'détail', faux.join(', ')]);
    };
    // Sa ligne, dans la réponse (`ou` : le fil, ou la trace) : son signe, son nom, ce qu'il fait, le bout (une forme) et sa bulle.
    const ligne = ({ ou = 'fil', signe, objet = '', bout, bulle = '' }) => `(() => {
      const faux = [], voir = (nom, vrai) => vrai || faux.push(nom);
      const lignes = [...document.querySelectorAll('#messages .sous-agent')], ligne = lignes[0]?.querySelector('button.ligne');
      voir('une seule ligne (' + lignes.length + ')', lignes.length === 1);
      if (!ligne) return faux;
      const dit = classe => ligne.querySelector(classe)?.textContent ?? '', boite = ligne.getBoundingClientRect(),
        zone = document.getElementById('chat-area').getBoundingClientRect(), fin = ligne.querySelector('.ligne-bout');
      voir('dans la réponse de Moodix', ligne.closest('#messages > article.message')?.classList.contains('assistant'));
      voir('dans ${ou === 'trace' ? 'la trace' : 'le fil'}', Boolean(ligne.closest('.trace')) === ${ou === 'trace'});
      voir('à l’écran (' + [boite.left, boite.top, boite.width, boite.height].map(Math.round).join(',') + ')', boite.width > 0 && boite.height > 0 && boite.top >= zone.top && boite.bottom <= zone.bottom);
      const signe = ligne.querySelector('.ligne-signe [role="img"]')?.getAttribute('aria-label');
      voir('signe « ' + signe + ' » au lieu de « ${signe} »', signe === ${JSON.stringify(signe)});
      voir('son nom (' + dit('.ligne-verbe') + ')', dit('.ligne-verbe') === ${JSON.stringify(NOM)});
      voir('ce qu’il fait (' + dit('.ligne-objet') + ')', dit('.ligne-objet') === ${JSON.stringify(objet)});
      voir('au bout (' + dit('.ligne-bout') + ')', ${bout}.test(dit('.ligne-bout')));
      voir('sa bulle (' + fin.dataset.tip + ')', (fin.dataset.tip ?? '') === ${JSON.stringify(bulle)});
      voir('son nom pour le lecteur (' + ligne.getAttribute('aria-label') + ')', ligne.getAttribute('aria-label') === [${JSON.stringify('Ouvrir le sous-agent ' + NOM)}, ${JSON.stringify(objet)}, ${JSON.stringify(bulle)} || dit('.ligne-bout')].filter(Boolean).join(', '));
      voir('la page défile', document.documentElement.scrollHeight <= innerHeight);
      return faux;
    })()`;
    await run(
      'sous-agents : sa ligne dans la réponse de Moodix, en attente de son tour',
      async () => {
        // (Dans le Chat : les étapes d'avant laissent le Studio à l'écran.)
        vueAvant = await js(`document.body.dataset.view`);
        if (vueAvant !== 'chat') {
          await click('#chat-open');
          if ((await until(view('chat'), 3000)) !== true) return false;
        }
        await newTalkIn('Default project');
        await wait(400);
        await newTalkCame();
        await js(`(() => { const p = document.getElementById('prompt'); p.value = 'Vérifie les exports.'; p.dispatchEvent(new Event('input', { bubbles: true })); })()`);
        if (!(await click('#send'))) return false;
        // La réponse imitée retenue (imitateTour) : la sienne est la dernière.
        if (!(await until(async () => simulated.retenir === null && tours.size > 0, 8000))) return false;
        const [id, { conversationId }] = [...tours.entries()].at(-1);
        principal = { id, conversationId };
        await saisiePosee();
        await development('history/save', {
          id: enfant,
          messages: [
            { role: 'user', content: 'You are a subagent spawned by another session.\nTrouve les exports.' },
            { role: 'assistant', content: 'Deux exports trouvés.' },
          ],
          incomplete: false,
          projectId: 'inbox',
        });
        await dire(id, conversationId, { quoi: 'sous-agent', appel, conversation: enfant, nom: NOM, genre: 'explore' });
        // (Son tour n'est suivi qu'une fois sa ligne posée.)
        if (!(await until(() => js(`Boolean(document.querySelector('#messages .sous-agent'))`), 5000))) return false;
        await etatEnfant('contexte', { etape: { genre: 'attend', resume: 'son tour' } });
        return true;
      },
      () => voir(ligne({ signe: 'À venir', bout: '/^À venir$/', bulle: 'En attente de son tour' })),
      { within: 8000 },
    );
    detail('sous-agents : en attente de son tour');
    await run(
      'sous-agents : il travaille, ce qu’il fait et son temps qui avance',
      () => etatEnfant('outil', { ms: 4000, etape: { genre: 'cherche', resume: '**/*export*' } }).then(() => true),
      () => voir(ligne({ signe: 'En cours', objet: 'Cherche **/*export*', bout: '/^([5-9]|[1-9][0-9]) s$/' })),
      { within: 5000 },
    );
    detail('sous-agents : il travaille');
    await run(
      'sous-agents : ce qu’il écrit à Moodix se lit aussitôt, sous sa ligne',
      () => dire(principal.id, principal.conversationId, { quoi: 'message-du-sous-agent', qui: NOM, conversation: enfant, texte: 'Un export est cassé, je regarde pourquoi.' }).then(() => true),
      () =>
        voir(`(() => {
          const faux = [], voir = (nom, vrai) => vrai || faux.push(nom);
          const messages = [...document.querySelectorAll('#messages .sous-agent-message')], message = messages[0];
          voir('un seul message (' + messages.length + ')', messages.length === 1);
          if (!message) return faux;
          voir('sous sa ligne', message.previousElementSibling?.matches('.sous-agent'));
          voir('de qui (' + message.querySelector('.sous-agent-de')?.textContent + ')', message.querySelector('.sous-agent-de')?.textContent === ${JSON.stringify(NOM + ', à Moodix')});
          voir('nom pour le lecteur (' + message.getAttribute('aria-label') + ')', message.getAttribute('role') === 'note' && message.getAttribute('aria-label') === ${JSON.stringify(NOM + ', à Moodix')});
          voir('son texte', message.querySelector('.texte')?.textContent.trim() === 'Un export est cassé, je regarde pourquoi.');
          voir('à l’écran', message.checkVisibility() && message.getBoundingClientRect().height > 0);
          voir('la page défile', document.documentElement.scrollHeight <= innerHeight);
          return faux;
        })()`),
      { within: 5000 },
    );
    detail('sous-agents : ce qu’il écrit à Moodix');
    await run(
      'sous-agents : fini, les premiers mots de son rapport et le temps qu’il a pris',
      () => etatEnfant('fini', { texte: 'Deux exports trouvés.', bilan: { ms: 12_000 }, fin: { rendu: false, modeleAbsent: false, complet: true } }).then(() => true),
      () => voir(ligne({ signe: 'Fait', objet: 'Deux exports trouvés.', bout: '/^12 s$/' })),
      { within: 5000 },
    );
    detail('sous-agents : fini');
    // Où en était la conversation principale avant la vue (rendue au retour).
    let avant = null;
    await run(
      'sous-agents : un clic entre dans sa conversation, sous une barre qui dit d’où l’on vient ; la saisie lui écrit, le modèle est grisé',
      async () => {
        await js(`document.querySelector('#messages .sous-agent')?.scrollIntoView({ block: 'center', behavior: 'instant' })`);
        await wait(200);
        avant = await js(`(() => { const zone = document.getElementById('chat-area'); return { haut: zone.scrollTop, bas: zone.scrollHeight - zone.clientHeight - zone.scrollTop <= 2 }; })()`);
        if (await tap('#messages .sous-agent > .ligne')) return true;
        // Pas cliquable : ce qui est à sa place, dit.
        problems.push([step, 'détail', await js(`(() => {
          const ligne = document.querySelector('#messages .sous-agent > .ligne'), box = ligne?.getBoundingClientRect();
          if (!box) return 'pas de ligne';
          const dessus = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
          return 'ligne pas cliquable (' + [box.left, box.top, box.width, box.height].map(Math.round).join(',') + '), dessus : ' +
            (dessus ? dessus.tagName + '#' + dessus.id + '.' + String(dessus.className) : 'rien');
        })()`)]);
        return false;
      },
      () =>
        voir(`(() => {
          const faux = [], voir = (nom, vrai) => vrai || faux.push(nom);
          const vue = document.getElementById('vue-sous-agent'), zone = document.getElementById('chat-area'),
            barre = document.querySelector('.vue-barre'), retour = barre?.querySelector('button'),
            fil = document.getElementById('fil-sous-agent'), prompt = document.getElementById('prompt'),
            modele = document.getElementById('model-choice'), joindre = document.getElementById('attach'), titre = 'Vérifie les exports.';
          voir('vue cachée', !vue.hidden && vue.getClientRects().length > 0);
          voir('conversation principale encore là', document.getElementById('messages').hidden);
          voir('panneau pas en vue de sous-agent', document.getElementById('chat-panel').dataset.vue === 'sous-agent');
          voir('barre « ' + barre?.textContent + ' »', Boolean(barre?.checkVisibility()) && barre.textContent === titre + '/' + ${JSON.stringify(NOM)});
          voir('retour', retour?.textContent === titre && retour.getAttribute('aria-label') === 'Revenir à la conversation principale');
          voir('barre pas au-dessus du fil', Boolean(barre) && Math.abs(barre.getBoundingClientRect().bottom - zone.getBoundingClientRect().top) <= 1);
          const consigne = fil?.firstElementChild;
          voir('sa consigne (' + consigne?.textContent + ')', consigne?.querySelector('.consigne-de')?.textContent === 'Moodix lui a demandé' && consigne.querySelector('.texte')?.textContent.trim() === 'Trouve les exports.');
          const reponse = fil?.querySelector('article.message.assistant');
          voir('sa réponse', reponse?.getAttribute('aria-label') === ${JSON.stringify('Réponse du sous-agent ' + NOM)} && reponse.textContent.includes('Deux exports trouvés.'));
          voir('saisie « ' + prompt.placeholder + ' »', prompt.placeholder === 'Écrivez au sous-agent…');
          voir('modèle pas grisé avec sa raison (' + modele.disabled + ', ' + modele.dataset.tip + ')', modele.disabled && modele.dataset.tip === 'Le même modèle que la conversation principale');
          voir('joindre pas grisé avec sa raison', joindre.disabled && joindre.dataset.tip === 'Un sous-agent ne reçoit que du texte');
          // Il a fini : Envoyer, pas « Interrompre » (qui n'arrêterait que lui).
          voir('Interrompre au lieu d’Envoyer', document.getElementById('cancel').hidden && !document.getElementById('send').hidden);
          voir('la page défile', document.documentElement.scrollHeight <= innerHeight);
          return faux;
        })()`),
      { within: 6000 },
    );
    detail('sous-agents : sa conversation');
    await run(
      'sous-agents : Échap ramène à la conversation principale, là où elle était',
      async () => {
        // (Sa vue ouverte d'abord : sans elle, rien à fermer.)
        if (!(await js(`!document.getElementById('vue-sous-agent').hidden`))) return false;
        await key('Escape', 'Escape', 27);
        return true;
      },
      () =>
        voir(`(() => {
          const faux = [], voir = (nom, vrai) => vrai || faux.push(nom);
          const avant = ${JSON.stringify(avant ?? {})}, zone = document.getElementById('chat-area'),
            prompt = document.getElementById('prompt'), modele = document.getElementById('model-choice'),
            joindre = document.getElementById('attach');
          voir('vue encore ouverte', document.getElementById('vue-sous-agent').hidden && !document.querySelector('.vue-barre').checkVisibility());
          voir('conversation principale cachée', !document.getElementById('messages').hidden);
          voir('panneau encore en vue de sous-agent', !document.getElementById('chat-panel').dataset.vue);
          voir('sa ligne partie', Boolean(document.querySelector('#messages .sous-agent [aria-label="Fait"]')));
          voir('pas à sa place (' + zone.scrollTop + ' au lieu de ' + avant.haut + ')', avant.bas ? zone.scrollHeight - zone.clientHeight - zone.scrollTop <= 2 : Math.abs(zone.scrollTop - avant.haut) <= 1);
          voir('saisie encore au sous-agent', prompt.placeholder !== 'Écrivez au sous-agent…');
          voir('bulle du modèle encore celle du sous-agent', modele.dataset.tip !== 'Le même modèle que la conversation principale');
          voir('bulle de joindre encore celle du sous-agent', joindre.dataset.tip !== 'Un sous-agent ne reçoit que du texte');
          // La réponse principale tourne encore : « Interrompre » lui revient.
          voir('pas d’Interrompre pour la réponse principale', !document.getElementById('cancel').hidden && document.documentElement.dataset.generating === 'true');
          voir('la page défile', document.documentElement.scrollHeight <= innerHeight);
          return faux;
        })()`),
      { within: 4000 },
    );
    detail('sous-agents : Échap');
    await run(
      'sous-agents : la réponse principale finit : il n’est plus que dans sa trace',
      async () => {
        ouvrir();
        const finie = await until(
          () =>
            js(`document.documentElement.dataset.generating !== 'true' && Boolean([...document.querySelectorAll('#messages > article.message.assistant')].at(-1)?.textContent.includes('Les deux exports sont trouvés.'))`),
          8000,
        );
        if (!finie || (await js(`Boolean(document.querySelector('#messages :is(.sous-agent, .sous-agent-message)'))`))) return false;
        return tap('#messages .message.assistant > .tete');
      },
      () => voir(ligne({ ou: 'trace', signe: 'Fait', objet: 'Deux exports trouvés.', bout: '/^12 s$/' })),
      { within: 4000 },
    );
    detail('sous-agents : dans la trace');
    simulated = null;
    await send('Fetch.disable');
    laidOut = disposee;
    await send('Emulation.setDeviceMetricsOverride', { width: taille.largeur, height: taille.hauteur, deviceScaleFactor: 1, mobile: false });
    // (L'écran d'avant rendu, pour les étapes suivantes.)
    if (vueAvant && vueAvant !== 'chat' && (await click(`#${vueAvant}-open`))) await until(view(vueAvant), 3000);
    // (Sa conversation, écrite pour l'étape, retirée : les étapes suivantes ne la voient pas.)
    await development('history/delete', { id: enfant, confirm: true }).catch(error => problems.push(['sous-agents', 'nettoyage', String(error?.message ?? error)]));
  }

  /**
   * (24/12) Les programmes que l'agent laisse tourner, à 1280 × 720 : de vrais programmes, lancés par le serveur comme le
   * modèle les lancerait (`POST /api/essai/programme`). Rien pour une conversation sans agent ; une ligne chacun au-dessus de
   * la saisie, qui ne bouge pas ; au-delà de trois la bande défile ; un clic en arrête un ; la page rechargée les retrouve ;
   * « Fermer » le demande d'abord. Avec MOODIX_CHECK_SHOTS=<dossier>, des images.
   */
  async function programmesDeLAgent() {
    const disposee = laidOut;
    laidOut = false;
    const taille = await js(`({ largeur: innerWidth, hauteur: innerHeight })`);
    await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 720, deviceScaleFactor: 1, mobile: false });
    const gardait = await keptForAStep(true),
      dossier = join(data, 'programmes-verif'),
      conversationId = randomUUID(),
      TITRE = 'Un site qui reste ouvert',
      SITE = 'node site.mjs',
      LONGUE = 'node muet.mjs ' + 'dossier '.repeat(36).trim(),
      lances = [],
      lancer = commande => lances.push(development('essai/programme', { conversationId, dossier, commande }).catch(erreur => problems.push([step, 'programme', String(erreur?.message ?? erreur)]))),
      photo = async nom => {
        if (!process.env.MOODIX_CHECK_SHOTS) return;
        await wait(300);
        await writeFile(join(process.env.MOODIX_CHECK_SHOTS, nom + '.png'), Buffer.from((await send('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
      };
    let vu = '';
    // (Celles de composants/question.mjs : les fenêtres toutes faites d'index.html ont un identifiant.)
    const QUESTION = `'dialog.question:not([id])'`;
    const detail = () => results.at(-1)?.[1] || problems.push([step, 'détail', vu]);
    await mkdir(dossier, { recursive: true });
    await writeFile(join(dossier, 'site.mjs'), `import { createServer } from 'node:http';
const site = createServer((_, reponse) => reponse.end('x'));
site.listen(0, '127.0.0.1', () => console.log('Local: http://localhost:' + site.address().port + '/'));`);
    await writeFile(join(dossier, 'muet.mjs'), `setInterval(() => {}, 1000);`);
    await writeFile(join(dossier, 'videos.mjs'), `import { existsSync } from 'node:fs';
console.log('vacances-064.mp4, <b>terminée</b>');
setInterval(() => existsSync('fini') && process.exit(0), 200);`);
    const garder = (id, messages) => development('history/save', { id, messages, incomplete: false, projectId: 'inbox' }),
      sans = randomUUID();
    await garder(sans, [{ role: 'user', content: 'Sans aucun agent' }, { role: 'assistant', content: 'Bonjour.' }]);
    await garder(conversationId, [
      { role: 'user', content: TITRE },
      { role: 'assistant', content: '', tool_calls: [{ id: 'call_programme', type: 'function', function: { name: 'shell', arguments: JSON.stringify({ command: SITE, background: true }) } }], etapes: [{ genre: 'commande', ms: 900, resume: SITE, appel: 'call_programme' }] },
      { role: 'tool', tool_call_id: 'call_programme', content: 'Program 1 is running in the background.' },
      { role: 'assistant', content: 'Votre site est ouvert.', bilan: { ms: 2000 } },
    ]);
    /** La bande : ses lignes (commande, ce qu'elles disent), sa hauteur, si elle défile, et si la saisie est toujours en bas. */
    const bande = () =>
      js(`(() => { const bande = document.getElementById('programmes'), saisie = document.getElementById('chat-form').getBoundingClientRect(), boite = bande.getBoundingClientRect();
        return { cachee: bande.hidden, lignes: [...bande.children].map(ligne => [ligne.querySelector('.programme-nom').textContent, ligne.querySelector('.programme-dit').textContent]),
          haut: Math.round(boite.height), defile: bande.scrollHeight > bande.clientHeight, colle: bande.hidden || Math.round(saisie.top - boite.bottom), bas: Math.round(saisie.bottom),
          page: document.documentElement.scrollHeight <= innerHeight && scrollY === 0 }; })()`);
    let bas = 0;
    await run(
      'programmes : rien au-dessus de la saisie, ni demandé au serveur, dans une conversation sans agent',
      async () => {
        if (!(await reloaded())) return false;
        await js(`(() => { const vrai = window.fetch; window.__demandes = []; window.fetch = (url, options) => (window.__demandes.push(String(url)), vrai(url, options)); return true; })()`);
        await click('#chat-open');
        return (await talkInPanel('Sans aucun agent')) && until(() => js(`document.getElementById('messages').textContent.includes('Bonjour.')`), 5000);
      },
      async () => {
        const la = await bande();
        bas = la.bas;
        const demandes = await js('window.__demandes');
        vu = JSON.stringify([la, demandes]);
        // (La conversation lue, elle, y est.)
        return la.cachee && la.page && demandes.some(un => un.includes('/api/history/')) && !demandes.some(un => un.includes('/api/programmes'));
      },
      { within: 3000 },
    );
    detail();
    await run(
      'programmes : quatre en marche, trois à la vue, les autres défilent ; la saisie n’a pas bougé',
      async () => {
        if (!(await talkInPanel(TITRE)) || !(await until(() => js(`document.getElementById('messages').textContent.includes('Votre site est ouvert.')`), 5000))) return false;
        // (Chacun une fois le précédent parti : sur un ordinateur chargé, ils se doubleraient.)
        for (const [rang, commande] of [SITE, 'node videos.mjs', LONGUE, 'node muet.mjs'].entries()) {
          lancer(commande);
          if (!(await until(async () => (await development('programmes')).programmes.length === rang + 1, 10000))) return false;
        }
        return true;
      },
      async () => {
        const la = await bande(),
          lien = await js(`(() => { const lien = document.querySelector('#programmes a'); return lien && [lien.href, lien.target, lien.textContent, document.querySelectorAll('#programmes a, #programmes b').length]; })()`);
        vu = JSON.stringify([la, lien, bas]);
        return (
          la.lignes.length === 4 && la.lignes[0][0] === SITE && la.lignes[1][1] === 'vacances-064.mp4, <b>terminée</b>' && la.lignes[2].join('|') === LONGUE + '|' && la.lignes[3][1] === '' &&
          /^http:\/\/localhost:\d+\/$/.test(lien?.[0]) && lien[1] === '_blank' && 'http://' + lien[2] + '/' === lien[0] && lien[3] === 1 &&
          la.haut === 120 && la.defile && la.colle === 8 && la.bas === bas && la.page
        );
      },
      { within: 12000 },
    );
    detail();
    await photo('programmes');
    await run(
      'programmes : une commande coupée se lit en entier dans sa bulle',
      async () => {
        const ou = await js(`(() => { const nom = document.querySelectorAll('#programmes .programme-nom')[2], boite = nom.getBoundingClientRect(); return { x: boite.left + 40, y: boite.top + boite.height / 2 }; })()`);
        await send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...ou });
        return true;
      },
      async () => (vu = await js(`(() => { const bulle = document.getElementById('help-bubble'); return bulle.hidden ? '' : bulle.textContent; })()`)) === LONGUE,
      { within: 3000 },
    );
    detail();
    await run(
      'programmes : un clic sur le carré l’arrête, sans question ; un autre finit seul : leurs lignes partent',
      async () => {
        if (!(await tap('#programmes .programme-arret'))) return false;
        await writeFile(join(dossier, 'fini'), '');
        return js(`!document.querySelector(${QUESTION})`);
      },
      async () => {
        const la = await bande(),
          tournent = (await development('programmes')).programmes.map(un => un.commande);
        vu = JSON.stringify([la, tournent]);
        return la.lignes.map(([nom]) => nom).join() === [LONGUE, 'node muet.mjs'].join() && tournent.length === 2 && la.haut === 80 && !la.defile && la.bas === bas;
      },
      { within: 8000 },
    );
    detail();
    await Promise.all(lances);
    await run(
      'programmes : la page rechargée les retrouve',
      async () => (await reloaded()) && (await click('#chat-open'), true) && talkInPanel(TITRE),
      async () => {
        const la = await bande();
        vu = JSON.stringify(la);
        return la.lignes.length === 2;
      },
      { within: 6000 },
    );
    detail();
    await run(
      'programmes : « Fermer » le demande d’abord ; Échap, et Moodix reste ouvert',
      async () => {
        if (!(await click('#settings-open')) || !(await until(() => js(`document.getElementById('settings').open && !document.getElementById('shutdown-app').disabled`), 5000))) return false;
        await click('#settings-tab-application');
        await click('#shutdown-app');
        if (!(await until(() => js(`Boolean(document.querySelector(${QUESTION}))`), 4000))) return false;
        vu = await js(`document.querySelector(${QUESTION}).textContent`);
        await photo('programmes, fermer');
        await press('Escape', 'Escape', 27);
        return true;
      },
      async () => vu === 'Fermer Moodix ?2 programmes tournent encore : ils s’arrêteront aussi.AnnulerFermer' && (await js(`!document.querySelector(${QUESTION})`)) && (await development('programmes')).programmes.length === 2,
      { within: 3000 },
    );
    detail();
    // Une version proposée, que la page seule imagine : rien ne se télécharge, et Moodix ne redémarre pas.
    const majQuestion = () => js(`document.querySelector(${QUESTION})?.textContent ?? ''`),
      entree = async () => {
        await press('Enter', 'Enter', 13, '\r');
        await wait(300);
      },
      bloc = () => js(`document.querySelector('#settings-update > .maj-bloc').dataset.etat`),
      installer = () => js(`(() => { const bouton = [...document.querySelectorAll('#settings-update button')].find(un => un.textContent === 'Mettre à jour'); bouton?.click(); return Boolean(bouton); })()`);
    await run(
      'programmes : « Mettre à jour » le demande au clic ; Échap, rien n’est téléchargé',
      async () => {
        await js(`(() => { const vrai = (window.__avantMaj = window.fetch), dire = corps => Promise.resolve(Response.json(corps));
          window.__maj = [];
          window.fetch = (url, options) => { const ou = String(url?.url ?? url);
            if (/\\/api\\/updates\\/(install|cancel|restart)$/.test(ou)) { if (options?.method === 'POST') window.__maj.push(ou.split('/').at(-1)); return dire({ state: 'ready', version: '9.9.999' }); }
            return /\\/api\\/updates(\\?|$)/.test(ou) ? dire({ available: true, version: '9.9.999', date: '2026-12-21', size: 84 * 1024 ** 2 }) : vrai(url, options); };
          document.querySelector('#settings-update .bouton-icone')?.click(); return true; })()`);
        if (!(await until(async () => (await bloc()) === 'disponible', 4000)) || !(await installer())) return false;
        if (!(await until(async () => (await majQuestion()) !== '', 4000))) return false;
        vu = await majQuestion();
        await press('Escape', 'Escape', 27);
        return true;
      },
      async () => vu === 'Redémarrer Moodix ?2 programmes tournent encore : ils s’arrêteront aussi.AnnulerRedémarrer' && (await majQuestion()) === '' && (await bloc()) === 'disponible' && (await js('window.__maj.length')) === 0,
      { within: 3000 },
    );
    detail();
    await run(
      'programmes : accepté au clic, un autre part : au redémarrage la question revient, Entrée et Espace n’y répondent pas',
      async () => {
        if (!(await installer()) || !(await until(async () => (await majQuestion()) !== '', 4000))) return false;
        await entree();
        if ((await majQuestion()) !== '' || !(await until(async () => (await bloc()) === 'annonce', 4000))) return false;
        lancer('node muet.mjs après');
        // (La notification a huit secondes pour être lue.)
        if (!(await until(async () => (await majQuestion()) !== '', 15000))) return false;
        await entree();
        await press(' ', 'Space', 32, ' ');
        await wait(300);
        vu = JSON.stringify([await majQuestion(), await js(`document.activeElement?.matches('dialog.question')`), await js('window.__maj')]);
        await photo('programmes, redémarrage');
        await press('Escape', 'Escape', 27);
        return true;
      },
      async () => vu === JSON.stringify(['Redémarrer Moodix ?3 programmes tournent encore : ils s’arrêteront aussi.AnnulerRedémarrer', true, ['install']]) && (await bloc()) === 'disponible' && (await js(`window.__maj.join()`)) === 'install,cancel',
      { within: 3000 },
    );
    detail();
    await Promise.all(lances);
    await js(`(window.fetch = window.__avantMaj, document.querySelector('#settings-update .bouton-icone')?.click(), true)`);
    await click('#settings-open');
    // La page comme dans la fenêtre de Moodix, qui n'est ici qu'un compteur : elle demande ce qu'Alt+F4 doit faire.
    const { identifier } = await send('Page.addScriptToEvaluateOnNewDocument', {
      source: `window.__fermee = 0;
        window.__TAURI__ = { window: { getCurrentWindow: () => ({ close: () => window.__fermee++, minimize() {}, toggleMaximize() {}, startDragging() {} }) } };
        new MutationObserver((vu, veille) => { if (!document.documentElement) return; document.documentElement.dataset.fenetre = 'plein'; veille.disconnect(); }).observe(document, { childList: true });`,
    });
    await run(
      'programmes : Alt+F4 pose la question de la croix, une seule fois ; Échap garde Moodix ouvert, Entrée le ferme',
      async () => {
        if (!(await reloaded())) return false;
        const dits = [],
          demanderAFermer = async () => dits.push(await js('window.moodixFermeture()'));
        for (const touche of [['Escape', 'Escape', 27], ['Enter', 'Enter', 13, '\r']]) {
          await demanderAFermer();
          if (!(await until(async () => (await majQuestion()) !== '', 4000))) return false;
          await demanderAFermer();
          dits.push(await js(`document.querySelectorAll(${QUESTION}).length`));
          await press(...touche);
          if (!(await until(async () => (await majQuestion()) === '', 3000))) return false;
          await wait(200);
          dits.push(await js('window.__fermee'));
        }
        await demanderAFermer();
        vu = JSON.stringify(dits);
        return true;
      },
      async () => vu === JSON.stringify(['posee', 'ouverte', 1, 0, 'posee', 'ouverte', 1, 1, 'acceptee']),
      { within: 3000 },
    );
    detail();
    await send('Page.removeScriptToEvaluateOnNewDocument', { identifier });
    if (!(await reloaded()) || !(await click('#chat-open'), await talkInPanel(TITRE))) problems.push(['programmes', 'retour', 'la conversation ne s’est pas rouverte']);
    await until(async () => (await bande()).lignes.length === 3, 5000);
    await run(
      'programmes : le dernier arrêté, la bande n’est plus là',
      async () => {
        await until(() => js(`!document.getElementById('settings').open`), 3000);
        for (const { numero } of (await development('programmes')).programmes) await development(`programmes/${conversationId}/${numero}/arreter`, {});
        return true;
      },
      async () => {
        const la = await bande();
        vu = JSON.stringify(la);
        return la.cachee && la.haut === 0 && la.bas === bas;
      },
      { within: 5000 },
    );
    detail();
    for (const id of [conversationId, sans]) await development('history/delete', { id, confirm: true });
    if (!(await putBack(gardait))) problems.push(['programmes', 'nettoyage', 'la page ne s’est pas rouverte']);
    await send('Emulation.setDeviceMetricsOverride', { width: taille.largeur, height: taille.hauteur, deviceScaleFactor: 1, mobile: false });
    laidOut = disposee;
  }

  /**
   * (24/12) La même question posée à chaque fichier, à 1280 × 720 : une vraie lecture, lancée par le serveur comme le modèle la
   * lancerait (`POST /api/essai/lecture`), retenue faute de modèle. Un carré par fichier au bout de sa réponse, relue en ouvrant
   * la conversation ; arrêtée d'un clic, le bloc garde sa hauteur et rien ne bouge. Avec MOODIX_CHECK_SHOTS=<dossier>, une image.
   */
  async function lectureDeFichiers() {
    const disposee = laidOut;
    laidOut = false;
    const taille = await js(`({ largeur: innerWidth, hauteur: innerHeight })`);
    await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 720, deviceScaleFactor: 1, mobile: false });
    const gardait = await keptForAStep(true),
      dossier = join(data, 'lecture-verif'),
      conversationId = randomUUID(),
      TITRE = 'Le total de mes notes',
      COMBIEN = 60;
    let vu = '',
      avant = null;
    const detail = () => results.at(-1)?.[1] || problems.push([step, 'détail', vu]);
    await mkdir(join(dossier, 'notes'), { recursive: true });
    for (let i = 0; i < COMBIEN; i++) await writeFile(join(dossier, 'notes', `note-${String(i).padStart(2, '0')}.txt`), `Total ${i}`);
    await development('history/save', { id: conversationId, incomplete: false, projectId: 'inbox', messages: [
      { role: 'user', content: TITRE },
      { role: 'assistant', content: '', tool_calls: [{ id: 'call_lecture', type: 'function', function: { name: 'ask_each_file', arguments: JSON.stringify({ files: ['notes'], question: 'Le total' }) } }] },
      { role: 'tool', tool_call_id: 'call_lecture', content: `Reading 1 has started: ${COMBIEN} files, in the background.` },
      { role: 'assistant', content: 'Je lis vos notes.', bilan: { ms: 2000 } },
    ] });
    await development('essai/lecture', { conversationId, dossier, appel: { files: ['notes'], question: 'Le total', columns: ['total'] } }).catch(erreur => problems.push(['lecture', 'départ', String(erreur?.message ?? erreur)]));
    /** Le bloc : son état, ses mots, ses carrés, ses boutons, sa place, et ce qui ne doit pas bouger. */
    const bloc = () =>
      js(`(() => { const blocs = [...document.querySelectorAll('#messages .lecture')], bloc = blocs[0]; if (!bloc) return null;
        const boite = bloc.getBoundingClientRect(), mots = bloc.closest('.message').querySelector('.message-body:not(:empty)').getBoundingClientRect();
        return { combien: blocs.length, etat: bloc.dataset.etat, titre: bloc.querySelector('strong').textContent, dossier: bloc.querySelector('.lecture-dossier').textContent, bout: bloc.querySelector('.lecture-bout').textContent,
          carres: bloc.querySelectorAll('.lecture-carres > i').length, boutons: [...bloc.querySelectorAll('button')].filter(un => un.checkVisibility()).map(un => un.textContent), grise: bloc.querySelector('.lecture-principal').getAttribute('aria-disabled'),
          haut: Math.round(boite.top), hauteur: Math.round(boite.height), dessous: boite.top >= mots.bottom, fil: Math.round(document.getElementById('chat-area').scrollTop), page: document.documentElement.scrollHeight <= innerHeight && scrollY === 0 }; })()`);
    await run(
      'lecture : un carré par fichier, sous les mots de sa réponse, relue en ouvrant la conversation',
      async () => (await reloaded()) && (await click('#chat-open'), true) && talkInPanel(TITRE),
      async () => {
        avant = await bloc();
        vu = JSON.stringify(avant);
        return avant?.combien === 1 && avant.etat === 'en-cours' && avant.titre === `0 sur ${COMBIEN}` && avant.dossier === '« notes »' && avant.bout === 'attend le modèle' && avant.carres === COMBIEN && avant.boutons.join() === 'Reprendre,Arrêter' && avant.dessous && avant.page;
      },
      { within: 10000 },
    );
    detail();
    if (process.env.MOODIX_CHECK_SHOTS) await writeFile(join(process.env.MOODIX_CHECK_SHOTS, 'lecture.png'), Buffer.from((await send('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
    await run(
      'lecture : arrêtée d’un clic, rien ne bouge ; sans fichier lu, son tableau est grisé',
      async () => tap('#messages .lecture .doux'),
      async () => {
        const la = await bloc();
        vu = JSON.stringify([avant, la]);
        return la?.etat === 'arretee' && la.bout === 'arrêté' && la.boutons.join() === 'Ouvrir le tableau' && la.grise === 'true' && ['haut', 'hauteur', 'fil', 'carres', 'page'].every(cle => la[cle] === avant?.[cle]);
      },
      { within: 8000 },
    );
    detail();
    await development('history/delete', { id: conversationId, confirm: true });
    if (!(await putBack(gardait))) problems.push(['lecture', 'nettoyage', 'la page ne s’est pas rouverte']);
    await send('Emulation.setDeviceMetricsOverride', { width: taille.largeur, height: taille.hauteur, deviceScaleFactor: 1, mobile: false });
    laidOut = disposee;
  }

  /**
   * (22/12) Ce que Moodix fait pendant une réponse, à 1280 × 720 : une recherche sur le web, une page lue, des commandes.
   * Fermée, la trace ne montre que l'étape qui se fait, d'une ligne ; un clic sur la ligne de Moodix l'ouvre : les sites
   * trouvés, la page, la limite gratuite d'Exa, ce qui a raté, ce qui a été refusé ; finie, la réponse garde ses mots, un
   * autre clic la referme. Rien ne fait défiler la page. Le tour est imité ; la page est la vraie.
   */
  async function traceDeLaReponse() {
    const disposee = laidOut;
    laidOut = false;
    const taille = await js(`({ largeur: innerWidth, hauteur: innerHeight })`);
    await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 720, deviceScaleFactor: 1, mobile: false });
    const PAGE = 'https://caniuse.com/avif',
      REQUETE = 'webview2 avif encode canvas';
    let ouvrir,
      principal = null,
      vueAvant = null,
      faux = [];
    simulated = {
      retenir: new Promise(resolve => (ouvrir = resolve)),
      replies: [stream([{ choices: [{ delta: { content: 'WebView2 décode l’AVIF.' } }] }, { choices: [{ delta: {}, finish_reason: 'stop' }] }])],
      silence: stream([{ choices: [{ delta: {}, finish_reason: 'stop' }] }]),
    };
    await send('Fetch.enable', {
      patterns: [
        { urlPattern: '*/api/tours*', requestStage: 'Request' },
        { urlPattern: '*/api/arrivees*', requestStage: 'Request' },
        { urlPattern: '*/api/status*', requestStage: 'Response' },
      ],
    });
    // L'état du tour de la réponse, tel que le serveur le dit sur le fil : ses étapes finies, celle en cours.
    const etat = (etapes, etape) =>
      development('essai/fil', {
        tour: principal.id,
        conversationId: principal.conversationId,
        evenement: {
          quoi: 'etat',
          etat: 'modele',
          tour: { id: principal.id, conversationId: principal.conversationId, etat: 'modele', texte: '', raisonnement: '', note: '', attente: null, creation: null, fin: null, etapes, etape },
        },
      }).then(() => true);
    const pense = { genre: 'pense', ms: 800, resume: 'Je vérifie ce que le navigateur intégré sait de l’AVIF.' },
      reflechit = { genre: 'pense', ms: 100, resume: '' },
      resultats = [
        { adresse: PAGE, site: 'caniuse.com', titre: 'AVIF image format' },
        { adresse: 'https://web.dev/articles/avif', site: 'web.dev', titre: 'Des images AVIF' },
        { adresse: 'https://learn.microsoft.com/microsoft-edge/webview2/', site: 'learn.microsoft.com', titre: 'WebView2' },
      ],
      cherche = finie => ({ genre: 'cherche', ms: 400, resume: REQUETE, recherche: { requete: REQUETE, resultats: finie ? resultats : [], finie, ...(finie ? { extrait: 'Le décodage AVIF.' } : {}) } }),
      lue = {
        genre: 'lit',
        ms: 900,
        resume: PAGE,
        web: {
          adresse: PAGE,
          site: 'caniuse.com',
          titre: 'AVIF image format',
          extrait: 'Le décodage AVIF est pris en charge par Edge depuis la version 121.\n\n```\ncanvas.toBlob(f, "image/avif")\n```',
        },
      };
    const voir = async expression => {
      const lus = await js(expression);
      faux = Array.isArray(lus) ? lus : ['la page ne répond pas'];
      return faux.length === 0;
    };
    const detail = nom => {
      if (!results.at(-1)?.[1] && faux.length) problems.push([nom, 'détail', faux.join(', ')]);
    };
    // La réponse : sa ligne de tête, sa trace, l'étape qui se fait sous ses mots ; `plus` : ce que cet état montre.
    const reponse = plus => `(() => {
      const faux = [], voir = (nom, vrai) => vrai || faux.push(nom);
      const article = [...document.querySelectorAll('#messages > article.message.assistant')].at(-1), dedans = classe => article?.querySelector(':scope > ' + classe),
        tete = dedans('.tete'), trace = dedans('.trace'), seule = dedans('.etape'), vu = element => Boolean(element?.checkVisibility()) && element.getBoundingClientRect().height > 0;
      if (!tete || !trace || !seule) return ['pas de réponse'];
      // Une ligne : son verbe, ce qu'elle vise, son bout. Celles de la trace, quand elle est ouverte.
      const dite = ligne => ['.ligne-verbe', '.ligne-objet', '.ligne-bout'].map(part => ligne.querySelector(part).textContent),
        lignes = vu(trace) ? [...trace.children] : [], ouvertes = lignes.filter(ligne => vu(ligne.querySelector('.puits'))),
        frise = [...tete.querySelector('.frise').children].map(trait => trait.dataset.trait).join(),
        memes = (nom, lus, attendus) => voir(nom + ' ' + JSON.stringify(lus) + ' au lieu de ' + JSON.stringify(attendus), JSON.stringify(lus) === JSON.stringify(attendus));
      ${plus}
      for (const mot of article.querySelectorAll('.ligne-verbe, .ligne-bout, .tete-duree'))
        if (vu(mot)) voir('« ' + mot.textContent + ' » coupé', mot.scrollWidth <= mot.clientWidth + 1 && mot.getClientRects().length <= 1);
      voir('la page défile', document.documentElement.scrollHeight <= innerHeight);
      return faux;
    })()`;
    const ouvrirLaTrace = () => tap('#messages .message.assistant > .tete');
    await run(
      'trace : une recherche sur le web qui se fait, d’une ligne ; la trace reste fermée',
      async () => {
        vueAvant = await js(`document.body.dataset.view`);
        if (vueAvant !== 'chat') {
          await click('#chat-open');
          if ((await until(view('chat'), 3000)) !== true) return false;
        }
        await newTalkIn('Default project');
        await wait(400);
        await newTalkCame();
        await js(`(() => { const p = document.getElementById('prompt'); p.value = 'WebView2 sait-il encoder en AVIF ?'; p.dispatchEvent(new Event('input', { bubbles: true })); })()`);
        if (!(await click('#send'))) return false;
        if (!(await until(async () => simulated.retenir === null && tours.size > 0, 8000))) return false;
        const [id, { conversationId }] = [...tours.entries()].at(-1);
        principal = { id, conversationId };
        await saisiePosee();
        return etat([pense], cherche(false));
      },
      () =>
        voir(
          reponse(`voir('trace ouverte toute seule', lignes.length === 0 && tete.getAttribute('aria-expanded') === 'false' && !tete.disabled);
          voir('l’étape qui se fait pas montrée', vu(seule) && seule.classList.contains('vive'));
          memes('elle dit', dite(seule).slice(0, 2), ['Cherche', ${JSON.stringify(REQUETE)}]);
          memes('frise', frise, 'pense,vif,reste');
          voir('la goutte', Boolean(tete.querySelector('.tete-signe canvas')));`),
        ),
      { within: 6000 },
    );
    detail('trace : une recherche qui se fait');
    await run(
      'trace : un clic sur la ligne de Moodix l’ouvre ; les sites trouvés, puis la page qui se lit',
      async () => {
        await etat([pense, cherche(true)], { genre: 'lit', ms: 200, resume: PAGE, web: { adresse: PAGE, site: 'caniuse.com' } });
        return ouvrirLaTrace();
      },
      () =>
        voir(
          reponse(`voir('l’étape qui se fait dite deux fois', !vu(seule) && tete.getAttribute('aria-expanded') === 'true');
          memes('lignes', lignes.map(ligne => dite(ligne).slice(0, 2)), [['Pensé', ${JSON.stringify(pense.resume)}], ['Cherché', ${JSON.stringify(REQUETE)}], ['Lit', 'caniuse.com']]);
          memes('au bout', dite(lignes[1])[2], '3 sites · < 1 s');
          voir('la recherche pas ouverte', ouvertes.length === 1 && ouvertes[0] === lignes[1]);
          const sites = [...(lignes[1]?.querySelectorAll('.sites button') ?? [])], lu = () => lignes[1].querySelector('.puits .prose').textContent;
          memes('sites', sites.map(site => site.lastChild.textContent), ['caniuse.com', 'web.dev', 'learn.microsoft.com']);
          if (sites.length !== 3) return faux;
          sites[0].click();
          voir('le premier (' + lu() + ')', lu() === 'AVIF image formatLe décodage AVIF.' && sites[0].getAttribute('aria-pressed') === 'true');
          sites[1].click();
          voir('le deuxième (' + lu() + ')', lu() === 'Des images AVIF' && sites[1].getAttribute('aria-pressed') === 'true' && sites[0].getAttribute('aria-pressed') === 'false');`),
        ),
      { within: 4000 },
    );
    detail('trace : les sites trouvés');
    await run(
      'trace : la page lue s’ouvre d’un clic : son titre, son texte, son code en police fixe',
      async () => {
        await etat([pense, cherche(true), lue], reflechit);
        if (!(await until(() => js(`[...document.querySelectorAll('#messages .trace .ligne-verbe')][2]?.textContent === 'Lu'`), 3000))) return false;
        await js(`document.querySelector('#messages .trace > .etape:nth-child(3)').scrollIntoView({ block: 'center', behavior: 'instant' })`);
        await wait(150);
        return tap('#messages .trace > .etape:nth-child(3) > .ligne');
      },
      () =>
        voir(
          reponse(`memes('sa ligne', dite(lignes[2]), ['Lu', 'AVIF image format · caniuse.com', '1 s']);
          const puits = lignes[2]?.querySelector('.puits'), code = puits?.querySelector('pre');
          voir('pas ouverte', vu(puits));
          if (!puits) return faux;
          voir('titre', puits.querySelector('.titre')?.textContent === 'AVIF image format');
          voir('texte (' + puits.textContent.slice(0, 60) + ')', puits.textContent.includes('Le décodage AVIF est pris en charge par Edge'));
          voir('code pas en police fixe', code?.textContent === 'canvas.toBlob(f, "image/avif")' && /mono|consolas|courier/i.test(getComputedStyle(code).fontFamily));`),
        ),
      { within: 4000 },
    );
    detail('trace : la page lue');
    await run(
      'trace : une recherche arrêtée par la limite gratuite d’Exa dit où mettre sa clé',
      () =>
        etat(
          [pense, cherche(true), lue, { genre: 'cherche', ms: 300, resume: 'avif webp', recherche: { requete: 'avif webp', resultats: [], finie: true, erreur: 'Web search rate limited: the free limit of Exa is reached for now.' } }],
          reflechit,
        ),
      () =>
        voir(
          reponse(`memes('sa ligne', lignes[3] && dite(lignes[3]), ['Cherché', 'avif webp', 'Échec · < 1 s']);
          const ratee = lignes[3], puits = ratee?.querySelector('.puits'), lien = puits?.querySelector('button');
          voir('son signe', ratee?.querySelector('.ligne-signe [role="img"]')?.getAttribute('aria-label') === 'Raté');
          voir('sa raison en bulle (' + ratee?.querySelector('.ligne-bout').dataset.tip + ')', ratee?.querySelector('.ligne-bout').dataset.tip === 'Limite gratuite d’Exa atteinte');
          voir('phrase (' + puits?.textContent + ')', vu(puits) && puits.textContent === 'Exa n’accepte plus de recherche gratuite pour le moment. Une clé Exa lève cette limite : Paramètres, Cloud.');
          voir('pas de lien vers la clé', lien?.textContent === 'Paramètres, Cloud');`),
        ),
      { within: 4000 },
    );
    detail('trace : la limite d’Exa');
    await run(
      'trace : une commande ratée dit « Échec », une trop longue « Délai dépassé », une écriture refusée « Refusé »',
      async () => {
        await etat(
          [
            pense,
            cherche(true),
            lue,
            { genre: 'commande', ms: 2000, resume: 'npm test', issue: 'echec', code: 1 },
            { genre: 'commande', ms: 120_000, resume: 'npm run build\nnpm run start\n  --tout', issue: 'delai' },
            { genre: 'ecrit', ms: 0, resume: 'C:/Windows/essai.txt', issue: 'refuse' },
          ],
          reflechit,
        );
        if (!(await until(() => js(`document.querySelectorAll('#messages .trace > .etape').length === 7`), 3000))) return false;
        // (La dernière qui montre ce qu'elle fait s'est ouverte d'elle-même ; celle d'avant s'ouvre d'un clic.)
        await js(`document.querySelector('#messages .trace > .etape:nth-child(4)').scrollIntoView({ block: 'center', behavior: 'instant' })`);
        await wait(150);
        return tap('#messages .trace > .etape:nth-child(4) > .ligne');
      },
      () =>
        voir(
          reponse(`memes('lignes', lignes.slice(3, 6).map(dite), [['Lancé', 'npm test', 'Échec · 2 s'], ['Lancé', 'npm run build …', 'Délai dépassé · 2 min 00'], ['Écrire', 'C:/Windows/essai.txt', 'Refusé']]);
          if (lignes.length !== 7) return faux;
          memes('signes', lignes.slice(3, 6).map(ligne => ligne.querySelector('.ligne-signe [role="img"]')?.getAttribute('aria-label')), ['Raté', 'Raté', 'Refusé']);
          voir('son code en bulle', lignes[3].querySelector('.ligne-bout').dataset.tip === 'code 1');
          memes('ouverte d’un clic', [...lignes[3].querySelectorAll('.journal > div')].map(ligne => ligne.textContent), ['$ npm test']);
          memes('la commande entière, d’elle-même', [...lignes[4].querySelectorAll('.journal > div')].map(ligne => ligne.textContent), ['$ npm run build', '  npm run start', '    --tout']);
          voir('une étape refusée s’ouvre', lignes[5].querySelector('.ligne').disabled);
          memes('frise', frise, 'pense,agit,agit,rate,rate,rate,vif,reste');`),
        ),
      { within: 4000 },
    );
    detail('trace : ce qui a raté');
    await run(
      'trace : la réponse finie garde ses mots ; un clic referme la trace',
      async () => {
        ouvrir();
        const finie = await until(
          () => js(`document.documentElement.dataset.generating !== 'true' && Boolean([...document.querySelectorAll('#messages > article.message.assistant')].at(-1)?.textContent.includes('WebView2 décode'))`),
          8000,
        );
        if (!finie) return false;
        await js(`document.querySelector('#messages .message.assistant > .tete').scrollIntoView({ block: 'center', behavior: 'instant' })`);
        await wait(150);
        return ouvrirLaTrace();
      },
      () =>
        voir(
          reponse(`voir('trace encore ouverte', lignes.length === 0 && tete.getAttribute('aria-expanded') === 'false');
          voir('une étape encore en cours', !vu(seule) && !/vif|reste/.test(frise));
          voir('au repos, l’Éclipse', Boolean(tete.querySelector('.tete-signe > svg')) && !tete.querySelector('.tete-signe canvas'));
          voir('ses mots', dedans('.message-body')?.textContent.trim() === 'WebView2 décode l’AVIF.');`),
        ),
      { within: 4000 },
    );
    detail('trace : la réponse finie');
    simulated = null;
    await send('Fetch.disable');
    laidOut = disposee;
    await send('Emulation.setDeviceMetricsOverride', { width: taille.largeur, height: taille.hauteur, deviceScaleFactor: 1, mobile: false });
    if (vueAvant && vueAvant !== 'chat' && (await click(`#${vueAvant}-open`))) await until(view(vueAvant), 3000);
  }

  async function manyTabs() {
    const viewport = (width, height) =>
      send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
    // (21/12, étape 2) 1, 3, 8, 17 and 40 tabs, at 1280 × 720 and 2560 × 1440: 210 px wide when they fit, narrower
    // down to 112 px, then the row scrolls sideways with its fade of 28 px; « + » always whole right after it; the open
    // tab always seen; nothing touches the button Chat · Studio. (Tabs of new conversations, kept as at a launch.)
    await run(
      'Onglets : 1, 3, 8, 17 et 40, de 210 à 112 px puis ils défilent ; « + » et l’onglet ouvert toujours visibles',
      () => true,
      async () => {
        const wrong = [],
          kept = await js(`localStorage.getItem('moodix.onglets.ouverts')`),
          // (The tabs come back only while the conversations are kept, Paramètres: on for the step, then as they were.)
          keep = on => js(`(async () => { const { token, preferences } = await (await fetch('/api/bootstrap')).json();
            const before = preferences?.saveHistory === true;
            await fetch('/api/preferences', { method: 'POST', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
              body: JSON.stringify({ saveHistory: ${on} }) });
            return before; })()`),
          history = await keep(true),
          reload = async () => {
            await send('Page.reload');
            await wait(300);
            return until(() => js(`document.documentElement.dataset.ready === 'true' && !!document.querySelector('#bar-tabs .onglet.ouvert')`), 15000);
          };
        for (const count of [1, 3, 8, 17, 40]) {
          await js(`localStorage.setItem('moodix.onglets.ouverts', JSON.stringify({
            liste: Array.from({ length: ${count} }, (_, i) => ({ cle: 'essai' + i, id: null, projet: 'inbox' })),
            ouvert: 'essai${count - 1}' }))`);
          if (!(await reload())) {
            wrong.push(`${count} onglets : la page ne s’est pas rouverte`);
            continue;
          }
          for (const [width, height] of [[1280, 720], [2560, 1440]]) {
            await viewport(width, height);
            await wait(250);
            const seen = await js(`(() => {
              const box = element => element.getBoundingClientRect(),
                tabs = [...document.querySelectorAll('#bar-tabs .onglet')].map(box),
                row = document.querySelector('#bar-tabs .onglets-rangee'), r = box(row),
                plus = box(document.getElementById('tab-new')),
                face = [...document.querySelectorAll('.barre-ou')].find(b => b.getClientRects().length),
                open = box(document.querySelector('#bar-tabs .onglet.ouvert')),
                fits = (210 + 4) * tabs.length <= box(document.getElementById('bar-tabs')).width - 36;
              const wrong = [];
              if (tabs.some(t => t.width < 111.5 || t.width > 210.5)) wrong.push('des onglets hors de 112 à 210 px');
              if (fits && tabs.some(t => Math.abs(t.width - 210) > 0.5)) wrong.push('des onglets rétrécis alors qu’ils tiennent');
              if (plus.left < r.right - 0.5 || plus.right > (face ? box(face).left - 12 + 0.5 : innerWidth)) wrong.push('« + » pas entier après les onglets');
              if (face && Math.max(...tabs.map(t => t.right), r.right) > box(face).left - 12 + 0.5 && row.scrollWidth <= row.clientWidth)
                wrong.push('les onglets touchent Chat · Studio');
              const fade = row.scrollWidth > row.clientWidth + 1;
              if (fade !== row.classList.contains('deborde') || (fade && getComputedStyle(row).maskImage === 'none'))
                wrong.push('le fondu ne suit pas le défilement');
              if (open.left < r.left - 0.5 || open.right > r.right - (fade ? 28 : 0) + 0.5) wrong.push('l’onglet ouvert n’est pas visible');
              if (document.documentElement.scrollWidth > innerWidth + 1) wrong.push('la page défile de côté');
              return { count: tabs.length, wrong };
            })()`);
            if (seen.count !== count) wrong.push(`${count} onglets gardés, ${seen.count} montrés`);
            for (const what of seen.wrong) wrong.push(`${count} onglets, ${width} × ${height} : ${what}`);
          }
        }
        await js(`(() => { const kept = ${JSON.stringify(kept)};
          if (kept === null) localStorage.removeItem('moodix.onglets.ouverts'); else localStorage.setItem('moodix.onglets.ouverts', kept); })()`);
        await keep(history);
        await viewport(1280, 720);
        if (!(await reload())) wrong.push('la page ne s’est pas rouverte avec ses onglets');
        for (const what of wrong) problems.push([step, 'état', what]);
        return wrong.length === 0;
      },
    );
  }
  /**
   * Moodix without a model of chat (the installer chooses it now, the page has no first launch): its model removed in
   * the settings, they stay open; loaded again, the page opens as every day, without that model.
   */
  async function withoutModel() {
    const { token: modelToken } = await (await fetch(app.url + '/api/bootstrap?brief=1')).json();
    const modelPath = join(data, 'modele.gguf');
    await writeFile(modelPath, Buffer.from([71, 71, 85, 70, 3, 0, 0, 0]));
    const registered = await fetch(app.url + '/api/models/add', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + modelToken, 'Content-Type': 'application/json' },
      body: JSON.stringify({ modelPath, name: 'LLM de vérification' }),
    });
    if (!registered.ok) throw new Error('Impossible d’ajouter le LLM temporaire (' + registered.status + ').');
    // (0.6.657) « Retirer ce modèle » is in the page of the LLM, behind the icon Réglages of its line.
    const removeLLM = '#llm-list button[aria-label="Réglages de LLM de vérification"]';
    await run(
      'Configuration avec le LLM actif',
      () => click('#settings-open'),
      () => js(`document.getElementById('settings').open && !!document.querySelector(${JSON.stringify(removeLLM)})`),
      { within: 3000 },
    );
    await run(
      'Retirer le LLM actif',
      async () =>
        (await js(`(() => {
          const button = document.querySelector(${JSON.stringify(removeLLM)});
          if (!button || button.disabled) return false;
          button.click();
          const remove = document.getElementById('remove-llm');
          if (remove.hidden || remove.disabled) return false;
          remove.click();
          return true;
        })()`)) && accepter('Retirer'),
      () =>
        js(`document.getElementById('settings').open && !document.querySelector(${JSON.stringify(removeLLM)})`),
      { within: 2500 },
    );
    await run(
      'Recharger sans LLM actif',
      () => send('Page.reload').then(() => wait(500)),
      () =>
        js(`document.documentElement.dataset.ready === 'true' && !document.getElementById('first-launch') &&
          !document.getElementById('model-choice')?.textContent.includes('LLM de vérification')`).catch(() => false),
      { within: 7000 },
    );
  }
  /**
   * (23/12) What a part of the Studio finds of the steps before it, which another part makes: written by the server, for the
   * page read again after it. The conversations of the tabs (names long enough to be cut among them), the takes of two
   * clips, an empty bobine and a film whose three takes are to create, and the bobine left open under the Studio (the browser remembers it).
   * `elsewhere`: in a project of its own, empty; `object`: the conversation of the 3D object made there, open.
   */
  async function studioKept({ elsewhere = false, object = false } = {}) {
    const names = ['Fais bouger la mer autour du phare.', 'Fais un film de 30 secondes en trois plans sur un astronaute.',
        'Relecture : Prise 1 j’aime bien. Prise 2 trop claire.', 'Une image agrandie à regarder', 'Une image en paysage à regarder'],
      tabs = [];
    for (const title of names) {
      tabs.push({ cle: 'part-' + tabs.length, id: randomUUID(), projet: 'inbox' });
      await development('history/save', { id: tabs.at(-1).id, title, incomplete: false, projectId: 'inbox',
        messages: [{ role: 'user', content: title }, { role: 'assistant', content: 'Réponse.' }] });
    }
    tabs.push({ cle: 'part-clips', id: (await clipsMade()) ?? null, projet: 'inbox' });
    // (Both kept in the Archives by « Enregistrer »: the second row of their sheet.)
    await development('montages/save', { project: 'inbox', montage: newMontage({ name: 'Sans titre', format: '16:9' }), archive: true });
    let film = newMontage({ name: 'Sans titre', format: '16:9' });
    for (const at of [0, 10, 20]) film = withTodoDrawn(film, { id: randomUUID(), at, seconds: 10 }).montage;
    await development('montages/save', { project: 'inbox', montage: film, archive: true });
    const project = elsewhere ? (await development('projects/save', { name: 'Vérification vide' })).project.id : 'inbox',
      open = { cle: 'part-ouvert', id: (object && (await objectsMade(project))) || null, projet: project };
    await click('#studio-open');
    await until(() => js(`Boolean(document.querySelector('#bobine-view .bobine-desk'))`), 3000);
    if (!(await ouvrirLaBobine())) throw new Error('la bobine ne s’ouvre pas sous le Studio');
    await verticalVideo();
    // (The page notes its tabs and its place as it goes: written after it.)
    await js(`(() => { addEventListener('pagehide', () => {
        localStorage.setItem('moodix.onglets.ouverts', ${JSON.stringify(JSON.stringify({ liste: [...tabs, open], ouvert: open.cle }))});
        sessionStorage.setItem('moodix.onglet', ${JSON.stringify(JSON.stringify({ conversationId: open.id, projectId: project, view: 'chat' }))});
      });
      return true; })()`);
  }
  /**
   * (23/12) Vidéo at 9:16, as a video asked in the Chat leaves it (its proposal, first part), whatever the model in hand:
   * chosen under LTX 2.5, then the model given back, which keeps it (Wan 2.1 SCAIL-2 has no choice of its own).
   */
  const verticalVideo = async () => {
    await click('#studio-kinds .kind-tab[aria-label="Vidéo"]');
    const chosen = await until(() => js(`(() => {
      const models = () => document.querySelector('#studio-view select.studio-model-pick'),
        put = (list, value) => { list.value = value; list.dispatchEvent(new Event('change', { bubbles: true })); },
        was = models()?.value, ltx = [...(models()?.options ?? [])].find(option => option.textContent.startsWith('LTX 2.5'));
      if (!ltx) return false;
      if (was !== ltx.value) put(models(), ltx.value);
      const formats = document.querySelector('#studio-view select.studio-bar-format');
      if (![...(formats?.options ?? [])].some(option => option.value === '9:16' && !option.disabled)) return false;
      put(formats, '9:16');
      if (was !== models().value) put(models(), was);
      return document.querySelector('#studio-view .studio-tools .format-bouton').textContent.startsWith('9:16');
    })()`), 3000);
    if (!chosen) throw new Error('le Studio ne passe pas à 9:16 en vidéo');
  };
  /**
   * (23/12) Where a part of the Studio starts: the page read again with the tools of the shipped workflows, the Studio
   * open, at the size its steps are made for. What « Studio avec les workflows fournis » does, without being a step.
   */
  async function studioReady() {
    laidOut = true;
    await send('Fetch.enable', { patterns: [{ urlPattern: '*/api/studio', requestStage: 'Request' }] });
    await send('Page.reload');
    await wait(2000);
    await click('#studio-open');
    if (!(await until(() => js(`document.querySelectorAll('#studio-view .studio-model-pick option').length > 1`), 6000)))
      throw new Error('le Studio ne s’est pas ouvert avec ses outils');
    await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 720, deviceScaleFactor: 1, mobile: false });
    await verticalVideo();
  }
  /**
   * The clips (0.6.97): a conversation with a video joined to its first message and two takes, one
   * of a reply at 16:9, one of the Studio at 9:16, made of a second of colour the page records itself
   * (MediaRecorder: nothing of the user's, no tool of the computer). Each plays with the player of a
   * take, never the browser's: its ▶ with Espace, « Voir en grand » opens its window. A browser that
   * cannot record skips them, said.
   */
  async function clipsMade() {
    // At the shape of each take (a card takes that of its file once read): 16:9 and 9:16.
    const recorded = await js(`(async () => {
      if (typeof MediaRecorder !== 'function' || !MediaRecorder.isTypeSupported('video/webm')) return null;
      const record = async (width, height) => {
        const canvas = Object.assign(document.createElement('canvas'), { width, height }),
          context = canvas.getContext('2d'),
          recorder = new MediaRecorder(canvas.captureStream(12), { mimeType: 'video/webm' }),
          parts = [],
          stopped = new Promise(resolve => (recorder.onstop = resolve));
        recorder.ondataavailable = event => parts.push(event.data);
        recorder.start();
        for (let frame = 0; frame < 12; frame++) {
          context.fillStyle = 'hsl(' + frame * 30 + ', 60%, 45%)';
          context.fillRect(0, 0, width, height);
          await new Promise(resolve => setTimeout(resolve, 80));
        }
        recorder.stop();
        await stopped;
        const bytes = new Uint8Array(await new Blob(parts).arrayBuffer());
        let text = '';
        for (const byte of bytes) text += String.fromCharCode(byte);
        return bytes.length ? btoa(text) : null;
      };
      const [wide, tall] = await Promise.all([record(96, 54), record(54, 96)]);
      return wide && tall ? { wide, tall } : null;
    })()`).catch(() => null);
    if (!recorded) return void console.log('Clips sautés : ce navigateur n’enregistre pas de vidéo (MediaRecorder).');
    const clip = name => Buffer.from(recorded[name], 'base64'),
      conversation = randomUUID(),
      takes = { wide: randomUUID(), tall: randomUUID() };
    await mkdir(join(data, 'output', 'video'), { recursive: true });
    for (const name of ['wide', 'tall']) await writeFile(join(data, 'output', 'video', `verification-${name}.webm`), clip(name));
    for (const [name, [width, height, take]] of Object.entries({ wide: [768, 432, 1], tall: [432, 768, 2] }))
      await putTake({
        id: takes[name],
        conversationId: conversation,
        provider: 'native',
        mediaType: 'video',
        workflowId: 'verification',
        workflowName: 'Vérification',
        prompt: 'Une seconde de couleur',
        parameters: { width, height, frames: 12, fps: 12 },
        createdAt: new Date().toISOString(),
        outputs: [{ source: { filename: `verification-${name}.webm`, subfolder: 'video', type: 'output' }, take, width, height }],
      });
    await takeIn();
    // The key of the page, as the launcher reads it (from memory: no work of the server).
    const { token } = await (await fetch(app.url + '/api/bootstrap?brief=1')).json(),
      call = async (route, body, headers = {}) => {
        const response = await fetch(app.url + '/api/' + route, {
          method: 'POST',
          headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json', ...headers },
          body: Buffer.isBuffer(body) ? body : JSON.stringify(body),
        });
        if (!response.ok) throw new Error(`${route} : ${response.status} ${await response.text()}`);
        return response.json();
      },
      joined = await call('resources/upload', clip('tall'), { 'Content-Type': 'video/webm', 'X-Resource-Name': 'jointe.webm', 'X-Resource-Project': 'inbox' }),
      made = (id, result) => [
        { role: 'assistant', content: '', tool_calls: [{ id, type: 'function', function: { name: 'create_video', arguments: '{}' } }] },
        { role: 'tool', tool_call_id: id, content: JSON.stringify({ status: 'done', ...result }) },
      ];
    await call('history/save', {
      id: conversation,
      messages: [
        { role: 'user', content: `Deux clips à regarder\n[Vidéo jointe : ${joined.label || '#ref1'} « jointe.webm » — resource_id ${joined.id}]` },
        ...made('call_1', { run_id: takes.wide }),
        { role: 'user', content: 'Et une depuis le Studio' },
        ...made('call_2', { run_id: takes.tall, studio: true }),
      ],
    });
    return conversation;
  }
  async function clips() {
    if (!(await clipsMade())) return;
    // The clip joined to the message keeps the player of a take; the two clips made are in their frame, their name in it
    // and their buttons under it (chat/creations/).
    const videos = `[...document.querySelectorAll('#messages video')]`,
      card = () => `${videos}.find(video => video.parentElement.querySelector(':scope > .take-player')).parentElement`,
      frames = `[...document.querySelectorAll('#messages .creation[data-etat="faite"]')]`;
    await run('rechargement avec des clips', () => send('Page.reload').then(() => wait(2000)), view('chat'));
    await run('conversation aux clips', () =>
      talkInPanel('Deux clips'),
    () => js(`${videos}.length >= 1`), { within: 3000 });
    // Each frame in sight once, for it to read its take; then the clip joined with the player of a take, and the two made:
    // its ▶, « Prise n », its four actions and the Studio.
    await run('clips : le lecteur d’une prise sur le clip joint, les clips créés dans leur cadre', async () => {
      for (const index of [0, 1]) {
        await js(`document.querySelectorAll('#messages .creation')[${index}]?.scrollIntoView({ block: 'center', behavior: 'instant' })`);
        await wait(250);
      }
    }, () =>
      js(`(() => {
        const all = ${videos}.filter(video => video.parentElement.querySelector(':scope > .take-player')),
          hosts = all.map(video => video.parentElement.querySelector(':scope > .take-player')),
          frames = ${frames};
        return all.length === 1 && ${videos}.every(video => !video.controls) && hosts.every(host => host && !host.hidden)
          && frames.length === 2 && frames.every(frame => frame.dataset.media === 'video'
            && frame.querySelector('.creation-cadre > .take-player > .take-player-play')?.checkVisibility()
            && /^Prise \\d+$/.test(frame.querySelector('.creation-nom > span')?.textContent)
            && frame.querySelectorAll('.creation-actes > .creation-geste').length === 4
            && frame.querySelector('.creation-gestes > .studio') && frame.getBoundingClientRect().height <= 420);
      })()`), { within: 4000 });
    // (The clip lasts a second: played in a loop here, or a machine under load asked for its state
    // before it began then after it ended, and the step failed now and then, 0.6.104.)
    // (0.6.308) A frame gives its file back when it leaves the view and takes it again when it comes back
    // (chat/creations/prise.mjs), told of each a frame later. Pressed at once, the ▶ played the clip, and the news
    // that its card had left during the step before came ten milliseconds after the key: the clip was paused
    // and emptied (four commits out of five refused, the machine under load). The key waits for the page to
    // have told the card where it is: two frames and a turn of its tasks, its file in place.
    await run('clip : Espace sur ▶', async () => {
      await js(`${card()}.scrollIntoView({ block: 'center', behavior: 'instant' }); ${card()}.querySelector('video').loop = true`);
      await until(() => js(`new Promise(done => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(() => done(!!${card()}.querySelector('video').getAttribute('src')), 0))))`), 3000);
      await js(`${card()}.querySelector('.take-player-play').focus()`);
      await press(' ', 'Space', 32, ' ');
    }, () => js(`${card()}.querySelector('video').paused === false && document.activeElement?.getAttribute('aria-label') === 'Mettre en pause'`), { within: 5000 });
    await run('clip : Espace de nouveau, en pause', () => press(' ', 'Space', 32, ' '), () =>
      js(`${card()}.querySelector('video').paused === true && !${card()}.querySelector('video').controls`), { within: 5000 });
    // « Ouvrir dans le Studio », under a take: its take on the screen there.
    await run('clip : « Ouvrir dans le Studio » y mène', () => js(`${frames}[0].querySelector('.creation-gestes > .studio').click()`), view('studio'), { within: 3000 });
    await run('Archives : clips', () => openArchives(), () =>
      js(`document.querySelectorAll('#library-view .library-tile[data-media="video"]').length === 2 && ![...document.querySelectorAll('#library-view video')].some(video => video.controls)`), { within: 2000 });
    // (0.6.830, « je ne veux plus ça en bas à gauche ») A clip in the sheet: no « ▶ 05.04 S » at its foot; its length
    // is in its fiche. (0.6.923, maquette « les boutons d'une prise ») The full pictogram of a clip before its number.
    await run('Archives : un clip, son pictogramme devant son numéro, plus de durée écrite dessus', () => true, async () => {
      const seen = JSON.parse(await js(kindsSeen('#library-view .library-tile[data-media="video"]'))),
        wanted = seen.flatMap(tile => kindWrong(tile, '#k-play', 12));
      for (const what of wanted) problems.push([step, 'état', what]);
      return seen.length === 2 && wanted.length === 0;
    });
    await run('Chat depuis les Archives (clips)', () => click('#chat-open'), view('chat'), { soon: true });
  }
  /**
   * (0.6.527, 0.6.528) Objets 3D: a conversation with an image and the object made from it, a cube whose GLB is
   * written here and whose picture the page draws (nothing of the user's). In the Sortie of the Studio and in the
   * Archives: its picture loaded, « 3D » at its corner, never its GLB in an image. Its window: the viewer drawn on
   * its canvas (with or without the card: WebGL 2 of the browser), turned by a drag of the pointer, its rows those of
   * capture 2a (« Image de départ », « Finesse »; no format, no size); Échap takes it away.
   */
  async function objectsMade(project) {
    const picture = await js(`(() => {
      const canvas = Object.assign(document.createElement('canvas'), { width: 256, height: 256 }),
        context = canvas.getContext('2d');
      context.fillStyle = '#2a2727';
      context.fillRect(0, 0, 256, 256);
      context.fillStyle = '#c98f7a';
      context.fillRect(72, 72, 112, 112);
      return canvas.toDataURL('image/png').split(',')[1] || null;
    })()`).catch(() => null);
    if (!picture) return void console.log('Objets 3D sautés : ce navigateur ne dessine pas d’image.');
    const conversation = randomUUID(),
      image = randomUUID(),
      object = randomUUID();
    await mkdir(join(data, 'output', 'objet'), { recursive: true });
    await mkdir(join(data, 'output', 'image'), { recursive: true });
    await writeFile(join(data, 'output', 'image', 'verification-depart.png'), Buffer.from(picture, 'base64'));
    await writeFile(join(data, 'output', 'objet', 'verification-cube.png'), Buffer.from(picture, 'base64'));
    await writeFile(join(data, 'output', 'objet', 'verification-cube.glb'), cubeGlb());
    const at = Date.now() + 10000;
    await putTake({
      id: image,
      conversationId: conversation,
      provider: 'native',
      mediaType: 'image',
      workflowId: 'verification',
      workflowName: 'Vérification',
      prompt: 'Un cube',
      parameters: { width: 256, height: 256 },
      createdAt: new Date(at).toISOString(),
      outputs: [{ source: { filename: 'verification-depart.png', subfolder: 'image', type: 'output' }, take: 1 }],
    });
    await putTake({
      id: object,
      conversationId: conversation,
      provider: 'native',
      mediaType: 'object',
      workflowId: 'verification-objet',
      workflowName: 'TRELLIS',
      prompt: 'Un cube',
      parameters: {
        seed: 7,
        detail: 'normal',
        references: [{ role: 'source_image', output_id: image, output_index: 0 }],
      },
      createdAt: new Date(at + 1000).toISOString(),
      outputs: [{ source: { filename: 'verification-cube.glb', subfolder: 'objet', type: 'output' }, take: 2 }],
    });
    await takeIn();
    // In the project the page shows (the steps before left it in another one than « Conversations »).
    const { token } = await (await fetch(app.url + '/api/bootstrap?brief=1')).json(),
      named = await js(`document.getElementById('thread-project-name')?.textContent.trim() ?? ''`),
      listed = await fetch(app.url + '/api/projects', { headers: { Authorization: 'Bearer ' + token } }),
      here = project ?? ((await listed.json()).projects ?? []).find(item => item.name === named)?.id,
      saved = await fetch(app.url + '/api/history/save', {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: conversation,
          ...(here ? { projectId: here } : {}),
          messages: [
            { role: 'user', content: 'Un objet 3D à regarder' },
            ...[image, object].flatMap((run, index) => {
              const call = 'call_objet' + index,
                asked = { id: call, type: 'function', function: { name: 'create_image', arguments: '{}' } },
                result = JSON.stringify({ status: 'done', run_id: run, studio: true });
              return [
                { role: 'assistant', content: '', tool_calls: [asked] },
                { role: 'tool', tool_call_id: call, content: result },
              ];
            }),
          ],
        }),
      });
    if (!saved.ok) throw new Error(`history/save : ${saved.status} ${await saved.text()}`);
    return conversation;
  }
  async function objects() {
    if (!(await objectsMade())) return;
    await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 720, deviceScaleFactor: 1, mobile: false });
    await run(
      'rechargement avec un objet 3D',
      () => send('Page.reload').then(() => wait(2000)),
      () => js(`Boolean(document.getElementById('studio-open'))`),
    );
    await run('conversation à l’objet 3D', async () => {
      if (!(await click('#chat-open'))) return false;
      await wait(300);
      return talkInPanel('Un objet 3D');
    }, view('chat'), { soon: true });
    // Its picture where a take is small, the cube of its kind at its corner (0.6.600: « 3D » before); its GLB in no image.
    // (0.6.841) In the Prises the cube is in its middle, as on its tile of the Archives.
    const small = (tile, mark) => `(() => {
      const tile = document.querySelector(${JSON.stringify(tile)}), shown = tile?.querySelector('img');
      return Boolean(shown?.complete && shown.naturalWidth && /\\/media\\/pictures\\//.test(shown.src)
        && tile.querySelector(${JSON.stringify(mark)}) && !tile.querySelector('video')
        && ![...document.images].some(item => /\\.glb(\\?|$)/i.test(item.src)));
    })()`;
    // (0.6.600, Studio et Bobine réunis) The takes of the project are in the Prises, at the right of the page.
    const sortie = `#bobine-view .montage-take[data-kind="object"]`;
    await run('Studio : un objet 3D dans les Prises, son image et son pictogramme', () => click('#studio-open'), () =>
      js(small(sortie, '.library-number .library-kind use[href="#k-objet"]')), { within: 5000 });
    // (0.6.928, Léo le 14/12 : « quand on clique sur un numéro de prise, ça agisse exactement comme dans Archive ») A take
    // of the Prises chosen by its number: the bar of the Archives at the foot of the page, over the timeline, the same
    // acts; × lets it go.
    await run(
      'Studio : une prise choisie par son numéro, la barre des Archives au pied de la page',
      async () => {
        // (The Studio on screen: its bar is shown there only.)
        if (!(await js(`document.body.dataset.view === 'studio'`))) await click('#studio-open');
        if (!(await until(() => js(`document.body.dataset.view === 'studio'`), 4000))) return false;
        return js(`(() => { const n = document.querySelector('#bobine-view .montage-take:not(.is-coming) .library-number'); n?.click(); return Boolean(n); })()`);
      },
      async () => {
        const seen = JSON.parse(
          await js(`JSON.stringify((() => {
            const bar = document.querySelector('.library-bar.is-studio');
            if (!bar || bar.hidden) return null;
            const r = bar.getBoundingClientRect();
            return { count: bar.querySelector('.library-bar-count').textContent, chosen: document.querySelectorAll('#bobine-view .montage-take.is-chosen').length,
              acts: [...bar.querySelectorAll('.library-act')].map(b => b.textContent || b.getAttribute('aria-label')).join(' · '),
              top: document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)?.closest('.library-bar') === bar };
          })())`),
        );
        if (!seen) return false;
        const wanted = [];
        if (seen.count !== '1 prise choisie' || seen.chosen !== 1 || !seen.top ||
          seen.acts !== 'Télécharger · Mettre dans une bobine · Favoris · J’aime · Je n’aime pas · Supprimer · Tout désélectionner')
          wanted.push('la barre : ' + JSON.stringify(seen));
        // Les deux boutons de la question, dessinés comme aux Archives.
        const asked = await js(`(() => {
          [...document.querySelectorAll('.library-bar.is-studio .library-act')].find(one => one.textContent === 'Supprimer')?.click();
          const buttons = [...document.querySelectorAll('.library-bar.is-studio .studio-confirm-row button')],
            drawn = buttons.map(one => { const style = getComputedStyle(one); return [style.width, style.height, style.borderTopWidth].join(' '); });
          const filled = buttons[1] ? getComputedStyle(buttons[1]).backgroundColor : '';
          buttons[0]?.click();
          return { drawn, filled };
        })()`);
        if (asked.drawn.join() !== '32px 32px 1px,32px 32px 1px' || asked.filled !== 'rgb(238, 232, 222)')
          wanted.push('les boutons de « Supprimer » : ' + JSON.stringify(asked));
        await js(`document.querySelector('.library-bar.is-studio .library-act.is-close')?.click()`);
        for (const what of wanted) problems.push([step, 'état', what]);
        return wanted.length === 0;
      },
      { within: 3000 },
    );
    // (0.6.843, Léo le 05/12 : « Pas assez mis en valeur ») A character, a place, the planche where they are looked
    // for. (0.6.924) From the window of an image of the Prises: « Personnage » in its bar (it left the tile).
    // (0.6.897, Léo le 13/12) No tab « Distribution » any more, no card: pressed, the window of the image opens, the
    // sheet of the new one in its panel at the right, its name in hand, « Personnage » pressed in its bar, « Faire sa
    // planche » beside its images. Its tile of the Prises wears a veil and its picture. (0.6.916, the maquette) Pressed
    // again, its sheet; « Ne plus en faire un personnage » at its foot: the image is nobody's any more, the details of
    // the take are back, its tile has no veil. Then « Lieu » from the window of the image (« Personnage » greyed), undone,
    // a character made of it, its veil on its tile of the Archives too, and the Distribution emptied again.
    const CAST_TILE = `document.querySelector('#bobine-view .montage-take[data-kind="image"]')`,
      HOSTED = '#media-panel .media-cast .cast-sheet.is-hosted',
      PRESSED = `document.querySelector('#media-take-actions :is([data-action="person"], [data-action="place"])[aria-pressed="true"]')`,
      castOff = async () => {
        // (0.6.916) For each member made here, in the window of its image (which its tile opens): its button pressed
        // (its sheet), then « Ne plus en faire un personnage » at the foot of its sheet.
        for (let left = 0; left < 4; left++) {
          const tile = await js(`(() => {
            const tile = document.querySelector('#bobine-view .montage-take[data-cast]');
            if (tile && !document.getElementById('original-dialog').open) tile.querySelector('.library-pick').click();
            return Boolean(tile);
          })()`);
          if (!tile) break;
          await until(() => js(`Boolean(document.querySelector('${HOSTED}')) && Boolean(${PRESSED})`), 4000);
          await js(`${PRESSED}?.click()`);
          await js(`document.querySelector('${HOSTED} .cast-sheet-leave')?.click()`);
          await until(() => js(`!document.querySelector('${HOSTED}')`), 3000);
          await js(`document.getElementById('original-dialog').close()`);
          await wait(300);
        }
        await js(`document.getElementById('original-dialog').open && document.getElementById('original-dialog').close()`);
        return until(() => js(`!document.querySelector('#bobine-view .montage-take[data-cast]') && !document.querySelector('.cast-sheet') &&
          Boolean(${CAST_TILE})`), 3000);
      };
    await run(
      'Studio : « Personnage » dans la fenêtre d’une image des Prises, sa fiche, « Faire sa planche » (0.6.897) ; pressé de nouveau, elle n’en est plus un (0.6.907)',
      async () => {
        // (The Studio just opened: its Prises are measured once they are laid out.)
        await until(() => js(`${CAST_TILE}?.getBoundingClientRect().width > 0`), 4000);
        // (0.6.924, maquette « les boutons d'une prise ») « En faire un personnage » left the tile of an image: its
        // window opens, « Personnage » in its bar.
        const wrong = await js(`(() => {
          const wrong = [], tile = ${CAST_TILE};
          if (!tile) return ['pas d’image dans les Prises'];
          tile.querySelector('.library-pick').click();
          return wrong;
        })()`);
        for (const what of wrong) problems.push([step, 'état', what]);
        const person = `document.querySelector('#media-take-actions [data-action="person"]')`;
        if (wrong.length || !(await until(() => js(`document.getElementById('original-dialog').open && Boolean(${person})`), 5000))) return false;
        return js(`(() => { ${person}.click(); return true; })()`);
      },
      async () => {
        if (!(await until(() => js(`document.getElementById('original-dialog').open && Boolean(document.querySelector('${HOSTED} .cast-sheet-plate'))`), 5000))) return false;
        await wait(300);
        const wrong = await js(`(() => {
          const wrong = [], box = item => item.getBoundingClientRect(),
            sheet = document.querySelector('${HOSTED}'), panel = document.getElementById('media-panel'),
            main = sheet.querySelector('.cast-sheet-plate'), person = document.querySelector('#media-take-actions [data-action="person"]'),
            place = document.querySelector('#media-take-actions [data-action="place"]');
          if (!document.getElementById('media-panel-body').hidden) wrong.push('les détails de la prise sont encore là');
          // (0.6.914) Pressed as the maquette has it: ivory, the line under its word stays drawn.
          const line = person && getComputedStyle(person.querySelector('.media-word'), '::after').transform.split('(')[1]?.split(',')[0];
          if (person?.getAttribute('aria-pressed') !== 'true' || getComputedStyle(person).color !== 'rgb(238, 232, 222)' || !(Number(line) > 0.9)) wrong.push('« Personnage » n’est pas pressé');
          if (!document.activeElement?.classList.contains('cast-field-input')) wrong.push('le nom du personnage n’est pas en main');
          // (0.6.916) Its planche a card beside its images; its name on its button; « Lieu » greyed; undone at its foot.
          if (main?.querySelector('.cast-sheet-plate-title')?.textContent.trim() !== 'Faire sa planche')
            wrong.push('le bouton de sa fiche : ' + main?.textContent + ' (' + main?.className + ')');
          else if (!(main.dataset.tip || main.title)) wrong.push('« Faire sa planche » sans bulle');
          else if (main.classList.contains('is-off') !== (main.getAttribute('aria-disabled') === 'true')) wrong.push('« Faire sa planche » mal grisé');
          if (person?.querySelector('.media-action-name')?.textContent !== sheet.querySelector('.cast-sheet-name')?.value)
            wrong.push('« Personnage » ne dit pas son nom : ' + person?.textContent);
          if (place?.getAttribute('aria-disabled') !== 'true') wrong.push('« Lieu » n’est pas grisé');
          if (sheet.querySelector('.cast-sheet-leave')?.textContent.trim() !== 'Ne plus en faire un personnage') wrong.push('pas de « Ne plus en faire un personnage » à son pied');
          if (sheet.querySelectorAll('.cast-sheet-thumb.is-shown').length !== 1) wrong.push('l’image montrée en grand n’est pas entourée');
          const s = box(sheet), p = box(panel), style = getComputedStyle(sheet);
          if (s.left < p.left - 0.5 || s.right > p.right + 0.5) wrong.push('sa fiche sort du panneau');
          if (style.boxShadow !== 'none' || !/, 0\\)$/.test(style.backgroundColor)) wrong.push('sa fiche est une boîte dans le panneau');
          if (document.documentElement.scrollHeight > innerHeight || document.documentElement.scrollWidth > innerWidth) wrong.push('la page défile');
          // (0.6.907) No head of its own: its kinds, « Retirer » and × are the two buttons of the bar of the window.
          if (sheet.querySelector('.cast-sheet-top, .cast-sheet-kind, .cast-sheet-remove')) wrong.push('sa fiche a encore sa tête (genre, « Retirer », ×)');
          document.getElementById('original-dialog').close();
          return wrong;
        })()`);
        await wait(400);
        // Its tile among the takes: (0.6.923) the pictogram of a character before its number, its picture without a
        // veil; no card anywhere.
        const mark = await js(`(() => { const tile = document.querySelector('#bobine-view .montage-take[data-cast="character"]');
          return Boolean(tile?.querySelector('.library-number .library-kind use[href="#k-perso"]')) && Number(getComputedStyle(tile.querySelector('.library-pick img')).opacity) === 1; })()`);
        if (!mark) wrong.push('sa vignette ne porte pas le pictogramme d’un personnage devant son numéro, ou son image est voilée');
        // (0.6.916) « Personnage » pressed again in the window of its image: its sheet, still a character; « Ne plus en
        // faire un personnage » at its foot: nobody's any more, the details of the take back, its tile as an image's.
        await js(`document.querySelector('#bobine-view .montage-take[data-cast] .library-pick')?.click()`);
        await until(() => js(`Boolean(document.querySelector('${HOSTED}')) && Boolean(${PRESSED})`), 4000);
        await js(`${PRESSED}?.click()`);
        const kept = await until(() => js(`Boolean(${PRESSED}) && document.getElementById('media-panel-body').hidden &&
          !document.querySelector('#media-panel .media-cast').hidden`), 3000);
        if (!kept) wrong.push('« Personnage » pressé de nouveau n’ouvre pas sa fiche, ou le défait');
        await js(`document.querySelector('${HOSTED} .cast-sheet-leave')?.click()`);
        const undone = await until(() => js(`!document.querySelector('${HOSTED}') && !document.getElementById('media-panel-body').hidden &&
          !${PRESSED} && !document.querySelector('#bobine-view .montage-take[data-cast]')`), 4000);
        if (!undone) wrong.push('« Ne plus en faire un personnage » ne le défait pas');
        if (!(await castOff())) wrong.push('la Distribution n’a pas pu être vidée');
        for (const what of wrong) problems.push([step, 'état', what]);
        return wrong.length === 0;
      },
      { within: 0 },
    );
    await run(
      'Fenêtre d’une image : « Personnage » et « Lieu » dans sa barre, « Lieu » ouvre sa fiche dans le panneau de la fenêtre (0.6.897), « Personnage » en fait un personnage (0.6.907)',
      async () => {
        await js(`${CAST_TILE}?.querySelector('.library-pick')?.click()`);
        return until(() => js(`document.getElementById('original-dialog').open &&
          document.querySelectorAll('#media-take-actions [data-action]').length >= 6`), 4000);
      },
      async () => {
        const wrong = await js(`(() => {
          const wrong = [], bar = document.getElementById('media-take-actions'), at = bar.getBoundingClientRect(),
            buttons = [...bar.querySelectorAll('[data-action]')],
            names = buttons.map(button => button.dataset.action + ':' + button.textContent.trim()).join(' ');
          if (names !== 'turn:Changer d’angle upscale:Upscale animate:Animer person:Personnage place:Lieu remake:Refaire studio:Ouvrir dans le Studio')
            wrong.push('la barre : ' + names);
          buttons.forEach((button, index) => {
            const box = button.getBoundingClientRect();
            if (box.left < at.left || box.right > at.right + 0.5) wrong.push(button.dataset.action + ' sort de la barre');
            if (buttons.slice(index + 1).map(other => other.getBoundingClientRect())
              .some(other => box.right > other.left + 0.5 && other.right > box.left + 0.5)) wrong.push(button.dataset.action + ' touche son voisin');
            const word = button.querySelector('.media-action-name');
            if (word && word.scrollWidth > word.clientWidth + 1) wrong.push(button.dataset.action + ' est coupé');
          });
          for (const id of ['person', 'place']) {
            const button = bar.querySelector('[data-action="' + id + '"]'), tip = button?.dataset.tip || button?.title || '';
            if (!/^(Personnage|Lieu)$/.test(tip))
              wrong.push('la bulle de ' + id + ' : ' + tip);
            if (button?.getAttribute('aria-disabled') === 'true') wrong.push(id + ' est grisé');
          }
          bar.querySelector('[data-action="place"]')?.click();
          return wrong;
        })()`);
        const pressed = id => `(document.querySelector('#media-take-actions [data-action="${id}"]').getAttribute('aria-pressed') === 'true')`,
          made = await until(() => js(`document.getElementById('original-dialog').open && Boolean(document.querySelector('${HOSTED}')) &&
            ${pressed('place')} && !${pressed('person')} && !document.querySelector('${HOSTED} .cast-sheet-plate')`), 5000);
        if (!made)
          wrong.push('« Lieu » n’a pas ouvert la fiche d’un lieu dans la fenêtre (ou un lieu a une « Planche ») : ' + (await js(`JSON.stringify({
            ouverte: document.getElementById('original-dialog').open, fiche: Boolean(document.querySelector('${HOSTED}')), cachee: document.querySelector('#media-panel .media-cast')?.hidden,
            lieu: ${pressed('place')}, personnage: ${pressed('person')}, planche: document.querySelector('${HOSTED} .cast-sheet-plate')?.textContent ?? null,
            avis: document.getElementById('notice')?.hidden === false ? document.getElementById('notice-text').textContent : '' })`)));
        // (0.6.916) « Personnage » greyed while it is a place (the maquette): undone at the foot of its sheet, then made
        // a character, the same member (« Faire sa planche » beside its images).
        if (!(await js(`document.querySelector('#media-take-actions [data-action="person"]').getAttribute('aria-disabled') === 'true'`)))
          wrong.push('« Personnage » n’est pas grisé pendant que l’image est un lieu');
        await js(`document.querySelector('${HOSTED} .cast-sheet-leave')?.click()`);
        await until(() => js(`!document.querySelector('${HOSTED}') && !${pressed('place')}`), 4000);
        await js(`document.querySelector('#media-take-actions [data-action="person"]').click()`);
        const turned = await until(() => js(`${pressed('person')} && !${pressed('place')} &&
          document.querySelector('${HOSTED} .cast-sheet-plate-title')?.textContent.trim() === 'Faire sa planche' &&
          document.querySelectorAll('#bobine-view .montage-take[data-cast]').length === 1`), 4000);
        if (!turned) wrong.push('défait puis « Personnage » pressé, ce lieu n’est pas devenu un personnage');
        await js(`document.getElementById('original-dialog').close()`);
        for (const what of wrong) problems.push([step, 'état', what]);
        return wrong.length === 0;
      },
      { within: 0 },
    );
    // (0.6.907, Léo le 13/12 : « dans archives, t'as oublié de mettre le fait que ça soit un personnage… il faut vraiment
    // que ça soit homogène ») Its tile of the Archives says it as in the Prises: (0.6.923) the pictogram of a character
    // before its number, as the pictogram of a clip (kindsSeen), its picture without a veil.
    let characterWrong = [];
    await run(
      'Archives : la vignette d’un personnage porte son pictogramme devant son numéro, comme dans le Studio (0.6.923)',
      () => openArchives(),
      async () => {
        const seen = JSON.parse(await js(kindsSeen('#library-grid .library-tile[data-cast="character"]'))),
          veiled = await js(`[...document.querySelectorAll('#library-grid .library-tile[data-cast] .library-pick img')].some(picture => Number(getComputedStyle(picture).opacity) !== 1)`);
        characterWrong = [...seen.flatMap(tile => kindWrong(tile, '#k-perso', 12)), ...(veiled ? ['son image est voilée'] : [])];
        return seen.length === 1 && characterWrong.length === 0;
      },
      { within: 5000 },
    );
    for (const what of characterWrong) problems.push([step, 'état', what]);
    await click('#studio-open');
    await until(() => js(`${CAST_TILE}?.getBoundingClientRect().width > 0`), 4000);
    if (!(await castOff())) problems.push([step, 'état', 'la Distribution n’a pas pu être vidée']);
    // (0.6.555, maquette objets-3d-30-11, proposition A) The page « Objet 3D », its last take on its screen: the
    // viewer drawn there (or its picture), one case « Image » with « + » instead of a prompt, « Finesse » in
    // three chips, « Normale » chosen; no word under 12 px but small capitals of 10.5; the page not scrolling and
    // the Sortie where it is in « Image », at the four sizes he works at.
    // (0.6.600) « Rien ne change de place quand on change de type »: the panel of creation and the screen.
    const outBox = `(() => {
      const boxes = ['.studio-block.is-input', '.studio-block.is-preview'].map(at => document.querySelector('#studio-view ' + at)?.getBoundingClientRect());
      return boxes.every(Boolean) ? boxes.flatMap(box => [box.left, box.top, box.width, box.height]).map(Math.round).join() : 'rien';
    })()`;
    const objectPage = `(() => {
      const view = document.getElementById('studio-view'), said = [],
        tab = view.querySelector('#studio-kinds .kind-tab[aria-selected="true"]')?.dataset.mode,
        field = view.querySelector('.studio-prompt-field'), prompt = field?.querySelector('textarea'),
        chips = [...view.querySelectorAll('.studio-detail-line .studio-cran')],
        slots = [...view.querySelectorAll('.studio-slot')],
        frame = view.querySelector('.studio-frame.is-object'),
        // (Its picture until the viewer turns it, then the viewer alone.)
        shown = [...(frame?.querySelectorAll('.object-viewer, .studio-object-picture') ?? [])]
          .find(item => item.getBoundingClientRect().width),
        outBox = ${outBox},
        page = document.documentElement;
      if (tab !== 'object') said.push('l’onglet choisi : ' + tab);
      const bounds = field?.getBoundingClientRect(),
        foot = field?.querySelector('.studio-prompt-foot')?.getBoundingClientRect(),
        go = field?.querySelector('.studio-go')?.getBoundingClientRect(),
        tries = field?.querySelector('.studio-tries')?.getBoundingClientRect();
      if (prompt || !field?.contains(slots[0]) || !slots[0]?.getBoundingClientRect().width)
        said.push('l’image doit remplacer le prompt');
      if (!foot?.height || !go?.height || Math.abs(bounds.bottom - foot.bottom) > 2 ||
          Math.abs(bounds.bottom - go.bottom) > 14 || go.top < foot.top || !tries?.width ||
          Math.abs(tries.top + tries.height / 2 - go.top - go.height / 2) > 1)
        said.push('les commandes de création ne sont pas au bas de la zone 3D');
      if (!slots.length || !/^Image(Autre vue)*$/.test(view.querySelector('.studio-sources')?.textContent.trim() ?? ''))
        said.push('les cases : ' + view.querySelector('.studio-sources')?.textContent);
      // (0.6.575) « Maximale » after them: the mesh as TRELLIS makes it.
      if (chips.map(chip => chip.textContent).join() !== 'Légère,Normale,Fine,Maximale' ||
        chips.find(chip => chip.getAttribute('aria-checked') === 'true')?.textContent !== 'Normale')
        said.push('« Finesse » : ' + chips.map(chip => chip.textContent + chip.getAttribute('aria-checked')).join());
      if (!shown) said.push('aucun objet à l’écran');
      for (const element of view.querySelectorAll('*')) {
        const text = [...element.childNodes].some(item => item.nodeType === 3 && item.textContent.trim()),
          style = getComputedStyle(element), font = parseFloat(style.fontSize);
        if (!text || !element.getClientRects().length || style.visibility === 'hidden' || font >= 11.95) continue;
        // (Small capitals: turned so by the page, or written so, as « PRISE 2 » in the Sortie.)
        const capitals =
          style.textTransform === 'uppercase' || element.textContent === element.textContent.toUpperCase();
        if (Math.abs(font - 10.5) < 0.05 && capitals) continue;
        said.push('« ' + element.textContent.trim().slice(0, 30) + ' » en ' + font + ' px');
      }
      if (page.scrollHeight > innerHeight + 1 || page.scrollWidth > innerWidth + 1) said.push('la page défile');
      return JSON.stringify({ said, out: outBox });
    })()`;
    let inImage = '';
    for (const [width, height] of [[1280, 720], [1168, 788], [1440, 900], [1912, 948]])
      await run(`Studio : la page Objet 3D (${width} × ${height})`, async () => {
        await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
        await click('#studio-kinds .kind-tab[data-mode="image"]');
        await wait(300);
        inImage = await js(outBox);
        return click('#studio-kinds .kind-tab[data-mode="object"]');
      }, async () => {
        const read = JSON.parse(await js(objectPage)), wanted = [...read.said];
        // The panel and the screen where they are in « Image » (their left, top, width and height).
        if (read.out !== inImage) wanted.push(`le panneau ou l’écran bouge : ${inImage} en Image, ${read.out} ici`);
        for (const what of wanted) problems.push([step, 'état', what]);
        return wanted.length === 0;
      });
    await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 720, deviceScaleFactor: 1, mobile: false });
    // Its canvas read by the page: how many of its pixels are drawn, and a print of them.
    const canvas = `(() => {
      const shown = document.querySelector('#original-dialog[open] .object-viewer');
      if (!shown?.width) return null;
      const copy = Object.assign(document.createElement('canvas'), { width: 96, height: 96 }),
        context = copy.getContext('2d');
      context.drawImage(shown, 0, 0, 96, 96);
      const data = context.getImageData(0, 0, 96, 96).data;
      let drawn = 0, print = 0;
      for (let at = 0; at < data.length; at += 4) {
        if (data[at + 3] > 0) drawn++;
        print = (print * 31 + data[at] + data[at + 1] * 3 + data[at + 2] * 7 + data[at + 3]) % 1000000007;
      }
      const box = shown.getBoundingClientRect();
      return JSON.stringify({ drawn, print, x: Math.round(box.left + box.width / 2),
        y: Math.round(box.top + box.height / 2) });
    })()`;
    let before = null;
    // (0.6.611) Its essential and what it was made from, as the panel of its window says them (0.6.915: its tiles, its
    // chain).
    const rowsOf = `[...document.querySelectorAll('#media-metadata .media-tile, #media-lineage .media-chain-item')]
      .map(item => item.textContent).join(' | ')`;
    // (0.6.600) « Ouvrir » in the menu of its take (a right click on it in the Prises).
    const opening = () =>
      js(`(() => {
        const tile = document.querySelector(${JSON.stringify(sortie)});
        if (!tile) return false;
        tile.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
        const open = [...document.querySelectorAll('.studio-take-menu button')].find(item => item.textContent.trim() === 'Ouvrir');
        open?.click();
        return Boolean(open);
      })()`);
    await run('Fenêtre d’un objet 3D : la visionneuse dessinée, ses lignes', opening, async () => {
      before = JSON.parse((await until(() => js(canvas).then(seen => seen ?? false), 5000)) || 'null');
      if (!before || before.drawn < 300) {
        problems.push([step, 'état', 'la visionneuse ne dessine pas l’objet : ' + JSON.stringify(before)]);
        return false;
      }
      const rows = await js(rowsOf),
        title = await js(`document.querySelector('.take-card.is-here .take-card-number')?.textContent ?? ''`),
        wanted = [];
      for (const word of ['Image de départ', 'Finesse', 'Normale'])
        if (!rows.includes(word)) wanted.push('la fenêtre ne dit pas « ' + word + ' » : ' + rows);
      for (const word of ['Format', 'Résolution', 'Durée'])
        if (rows.includes(word)) wanted.push('la fenêtre dit « ' + word + ' »');
      if (title !== '2') wanted.push('son numéro : ' + title);
      if (!(await js(`document.documentElement.scrollHeight <= innerHeight + 1`))) wanted.push('la page défile');
      for (const what of wanted) problems.push([step, 'état', what]);
      return wanted.length === 0;
    });
    const mouse = (type, x, y, buttons) =>
      send('Input.dispatchMouseEvent', {
        type,
        x,
        y,
        button: 'left',
        buttons,
        clickCount: type === 'mouseMoved' ? 0 : 1,
      });
    await run('Fenêtre d’un objet 3D : un glissé le tourne', async () => {
      if (!before) return false;
      const { x, y } = before;
      await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
      await mouse('mousePressed', x, y, 1);
      for (const moved of [20, 40, 60, 80]) await mouse('mouseMoved', x + moved, y + moved / 4, 1);
      await mouse('mouseReleased', x + 80, y + 20, 0);
    }, async () => {
      const after = JSON.parse((await js(canvas)) || 'null');
      if (after && after.drawn >= 300 && after.print !== before.print) return true;
      problems.push([step, 'état', 'le glissé ne change pas l’image : ' + JSON.stringify([before, after])]);
      return false;
    });
    await run('Échap (fenêtre de l’objet 3D)', () => key('Escape', 'Escape', 27), () =>
      // (0.6.555) Its viewer in the window gone; the one of the screen of the Studio (« Objet 3D ») stays.
      js(`!document.querySelector('dialog[open]') && !document.querySelector('dialog .object-viewer')`), { soon: true });
    // (0.6.622) In the Archives, its thumbnail made from its picture (never the picture itself, which may be large,
    // never its GLB); (0.6.830) the cube alone in the middle of its tile, half clear, which a click goes through.
    let objectWrong = [];
    await run(
      'Archives : un objet 3D, sa miniature faite de son image, son pictogramme devant son numéro',
      () => openArchives(),
      async () => {
        const shown = await js(`(() => {
          const tile = document.querySelector('#library-view .library-tile[data-media="object"]'),
            shown = tile?.querySelector('img');
          return Boolean(shown?.complete && shown.naturalWidth && /\\/media\\/thumbs\\//.test(shown.src)
            && !/3D/.test(tile.textContent) && !tile.querySelector('video')
            && ![...document.images].some(item => /\\.glb(\\?|$)/i.test(item.src)));
        })()`);
        if (!shown) return false;
        const seen = JSON.parse(await js(kindsSeen('#library-view .library-tile[data-media="object"]')));
        objectWrong = seen.flatMap(tile => kindWrong(tile, '#k-objet', 12));
        return seen.length > 0 && objectWrong.length === 0;
      },
      { within: 6000 },
    );
    // (0.6.907) What it found the last time it looked, said once: asked while the Archives come on the page (they were
    // opened by a step before, their pictures are there at once), its pictogram had no size yet, and that was said each time.
    for (const what of objectWrong) problems.push([step, 'état', what]);
    const searchArchives = words => js(`(() => {
      const field = document.getElementById('library-search');
      field.value = ${JSON.stringify(words)};
      field.dispatchEvent(new Event('input', { bubbles: true }));
    })()`);
    await run('Archives : recherche par numéro et modèle', () => searchArchives('2 trellis'), () =>
      js(`document.getElementById('library-total').textContent === '1 prise' &&
        document.querySelector('#library-grid .library-number')?.textContent === '2'`), { soon: true });
    // (0.6.625) In the panel of filters: TYPE › 3D.
    const three = '#library-sections [data-section="kinds"] [data-value="object"]';
    await run('Archives : filtre 3D', () => click(three), () =>
      js(`document.querySelector('${three}').getAttribute('aria-checked') === 'true'`), { soon: true });
    await run('Chat depuis les Archives (objet 3D)', () => click('#chat-open'), view('chat'), { soon: true });
    // (Léo, 22/12) L'onglet ouvre tout, à chaque fois : la recherche et le filtre laissés là ne sont plus.
    await run('Retour dans les Archives par l’onglet : tout, sans recherche ni filtre', () => openArchives(), () =>
      js(`document.body.dataset.view === 'library' && document.getElementById('library-search').value === '' &&
        document.querySelector('${three}').getAttribute('aria-checked') === 'false' && document.getElementById('library-reset').hidden`));
  }
  /**
   * (0.6.598) The sheet of the Archives with many takes: 400 images of a conversation of their own, one picture drawn
   * by the page (nothing of the user's), none with its thumbnail yet. Only the rows near the screen are in the page,
   * each take at its place (from the left edge, 10 px apart, its row at one height, filled to the right edge but at
   * 204 px, no row over another); scrolled to its middle, its takes are there; the thumbnails of the takes on screen
   * are made by the page, never a clip nor an original in a tile; Tab goes from one take to the next, the take that
   * has the focus stays in the page when the sheet goes elsewhere; a take opened shows its thumbnail at once, its
   * original after.
   */
  async function archivesSheet() {
    const picture = await js(`(() => {
      const canvas = Object.assign(document.createElement('canvas'), { width: 320, height: 240 }),
        context = canvas.getContext('2d'),
        light = context.createLinearGradient(0, 0, 320, 240);
      light.addColorStop(0, '#5a3d2b');
      light.addColorStop(1, '#1d3b4a');
      context.fillStyle = light;
      context.fillRect(0, 0, 320, 240);
      context.fillStyle = '#e8c77a';
      context.fillRect(120, 70, 80, 100);
      return canvas.toDataURL('image/png').split(',')[1] || null;
    })()`).catch(() => null);
    if (!picture) return void console.log('Planche des Archives sautée : ce navigateur ne dessine pas d’image.');
    const conversation = randomUUID(),
      formats = [[1024, 1024], [1344, 768], [768, 1344], [1536, 640]],
      // (0.6.877) The 400 takes are the newest of the sheet, all of them: dated a minute apart from now, the takes the
      // steps before made in the last minutes stood among the first six of them, at a place that changed with the
      // time those steps took, and a row of the top of the sheet then came out of its ± 20 % one run in three.
      // Dated SPACE ms apart, in the half minute to come, they keep their order and nothing made before is among them.
      SPACE = 60,
      at = Date.now() + 30000;
    await mkdir(join(data, 'output', 'image'), { recursive: true });
    await writeFile(join(data, 'output', 'image', 'verification-planche.png'), Buffer.from(picture, 'base64'));
    for (let n = 0; n < 400; n++) {
      const [width, height] = formats[n % formats.length],
        source = { filename: 'verification-planche.png', subfolder: 'image', type: 'output' };
      await putTake({
        id: randomUUID(),
        // (0.6.870) The twelve oldest, each in a conversation of its own: more than the panel shows under a project.
        conversationId: n < 388 ? conversation : randomUUID(),
        provider: 'native',
        mediaType: 'image',
        workflowId: 'verification',
        workflowName: 'Vérification',
        prompt: 'Planche ' + n,
        parameters: { width, height },
        createdAt: new Date(at - n * SPACE).toISOString(),
        outputs: [{ source, width, height, take: 400 - n }],
      });
    }
    // (0.6.830) Three upright takes numbered in six digits, the oldest (at the foot of the sheet): a number never goes
    // under its star.
    for (let n = 0; n < 3; n++)
      await putTake({
        id: randomUUID(),
        conversationId: conversation,
        provider: 'native',
        mediaType: 'image',
        workflowId: 'verification',
        workflowName: 'Vérification',
        prompt: 'Grand numéro ' + n,
        parameters: { width: 768, height: 1344 },
        createdAt: new Date(at - (401 + n) * 60000).toISOString(),
        outputs: [
          {
            source: { filename: 'verification-planche.png', subfolder: 'image', type: 'output' },
            width: 768,
            height: 1344,
            take: 123456 + n,
            ...(n === 0 ? { favorite: true } : {}),
          },
        ],
      });
    // (0.6.624) Three versions of one request of the Studio (« − 1 + »), made after the tenth take: one pile.
    for (let n = 0; n < 3; n++)
      await putTake({
        id: randomUUID(),
        conversationId: conversation,
        provider: 'native',
        mediaType: 'image',
        workflowId: 'verification',
        workflowName: 'Vérification',
        prompt: 'Essai ' + n,
        parameters: { width: 1024, height: 1024, versions: 'verification-essais' },
        createdAt: new Date(at - 9 * SPACE - ((n + 1) * SPACE) / 6).toISOString(),
        outputs: [
          {
            source: { filename: 'verification-planche.png', subfolder: 'image', type: 'output' },
            width: 1024,
            height: 1024,
            take: 401 + n,
          },
        ],
      });
    await takeIn();
    const { token } = await (await fetch(app.url + '/api/bootstrap?brief=1')).json(),
      saved = await fetch(app.url + '/api/history/save', {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: conversation, messages: [{ role: 'user', content: 'Une planche de 400 prises' }] }),
      });
    if (!saved.ok) throw new Error(`history/save : ${saved.status} ${await saved.text()}`);
    await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 720, deviceScaleFactor: 1, mobile: false });
    const sheet = `document.querySelector('#library-view > .library-creations')`,
      frames = `new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)))`,
      // The tiles of the sheet in sight, as the screen shows them.
      inSight = `(() => {
        const view = ${sheet}.getBoundingClientRect();
        return [...document.querySelectorAll('#library-grid .library-tile')].filter(tile => {
          const box = tile.getBoundingClientRect();
          return box.bottom > view.top && box.top < view.bottom;
        });
      })()`;
    await run(
      'Archives : 400 prises de plus, seules les rangées proches dans la page',
      async () => {
        if (!(await openArchives())) return false;
        await wait(300);
        // Every project, every kind, no search: (0.6.625) « Tout remettre » when a filter is on.
        await click('#library-reset:not([hidden])');
        return true;
      },
      () =>
        js(`(() => {
          const total = parseInt(document.getElementById('library-total').textContent, 10),
            tiles = document.querySelectorAll('#library-grid .library-tile').length,
            sheet = ${sheet};
          return total >= 400 && tiles > 20 && tiles < total && sheet.scrollHeight > sheet.clientHeight * 10
            && document.getElementById('library-grid').getAttribute('aria-busy') === 'false';
        })()`),
      { within: 5000 },
    );
    const placed = `(() => {
      const grid = document.getElementById('library-grid'),
        width = grid.clientWidth,
        origin = grid.getBoundingClientRect(),
        rows = new Map(),
        wrong = [];
      for (const tile of grid.querySelectorAll('.library-tile')) {
        const box = tile.getBoundingClientRect(), top = Math.round(box.top - origin.top);
        if (!rows.has(top)) rows.set(top, []);
        rows.get(top).push({ left: box.left - origin.left, right: box.right - origin.left, top: box.top - origin.top,
          bottom: box.bottom - origin.top, height: box.height });
      }
      // (0.6.621) Justified rows: from one edge to the other at about 160 px (± 20 % here), 6 px exactly between two
      // takes, 12 px between two rows; the last row of the sheet at 160 px, in the middle.
      const lines = [...rows.values()].sort((a, b) => a[0].top - b[0].top);
      lines.forEach((row, at) => {
        row.sort((a, b) => a.left - b.left);
        const top = Math.round(row[0].top), high = row[0].height, end = row.at(-1).right,
          last = Math.abs(row[0].bottom - origin.height) < 1;
        row.slice(1).forEach((tile, n) => {
          const gap = tile.left - row[n].right;
          if (Math.abs(gap - 6) > 0.5) wrong.push('écart de ' + gap.toFixed(1) + ' px à ' + top);
        });
        if (row.some(tile => Math.abs(tile.height - high) > 0.5)) wrong.push('hauteurs différentes à ' + top);
        if (last) {
          if (Math.abs(high - 160) > 0.5) wrong.push('dernière rangée de ' + high.toFixed(1) + ' px');
          if (Math.abs(row[0].left - (width - end)) > 1) wrong.push('dernière rangée hors du milieu');
        } else {
          if (Math.abs(row[0].left) > 0.5) wrong.push('la rangée à ' + top + ' px commence à ' + row[0].left.toFixed(1));
          if (Math.abs(end - width) > 0.5) wrong.push('la rangée à ' + top + ' finit à ' + end.toFixed(1) + ' sur ' + width);
          if (high < 128 || high > 192) wrong.push('rangée de ' + high.toFixed(1) + ' px à ' + top);
        }
        const next = lines[at + 1];
        if (next && Math.abs(next[0].top - Math.max(...row.map(tile => tile.bottom)) - 6) > 0.5)
          wrong.push('entre les rangées à ' + top + ' : ' + (next[0].top - row[0].bottom).toFixed(1) + ' px');
      });
      return wrong.slice(0, 6);
    })()`;
    for (const [width, height] of [
      [1280, 720],
      [1295, 733],
      [1912, 948],
    ])
      await run(
        `Archives : chaque prise à sa place (${width} × ${height})`,
        async () => {
          await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
          await js(`${sheet}.scrollTop = 0`);
          return js(frames).then(() => true);
        },
        async () => {
          const wrong = (await js(placed)) ?? ['rien de mesuré'];
          for (const what of wrong) problems.push([step, 'état', what]);
          return wrong.length === 0;
        },
      );
    await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 720, deviceScaleFactor: 1, mobile: false });
    await run(
      'Archives : au milieu de la planche, ses prises y sont',
      () =>
        js(`(async () => {
          const sheet = ${sheet};
          sheet.scrollTop = (sheet.scrollHeight - sheet.clientHeight) / 2;
          await ${frames};
          return true;
        })()`),
      () =>
        js(`(() => {
          const sheet = ${sheet}, view = sheet.getBoundingClientRect(), seen = ${inSight},
            middle = view.left + view.width / 2,
            hits = [0.2, 0.4, 0.6, 0.8].filter(part =>
              document.elementFromPoint(middle, view.top + view.height * part)?.closest('.library-tile'));
          return seen.length >= 6 && hits.length >= 2
            && document.querySelectorAll('#library-grid .library-tile').length < 200;
        })()`),
      { within: 2000 },
    );
    // (0.6.621) While it scrolls, the month of its first row in sight beside the handle of its bar, at the right, over the
    // page (it takes neither room nor the pointer); gone once it stops.
    const month = `(() => {
      const label = document.getElementById('library-when'), box = label.getBoundingClientRect(),
        view = ${sheet}.getBoundingClientRect(), look = getComputedStyle(label);
      return JSON.stringify({ text: label.textContent, shown: label.classList.contains('is-shown'),
        opacity: Number(look.opacity), right: view.right - box.right, middle: box.top + box.height / 2 - view.top,
        room: view.height, position: look.position, pointer: look.pointerEvents, font: look.fontFamily });
    })()`;
    await run(
      'Archives : pendant le défilement, le mois près de la poignée, puis il s’efface',
      () => js(`(async () => { const sheet = ${sheet}; sheet.scrollTop += 400; await ${frames}; return true; })()`),
      async () => {
        const seen = JSON.parse(await js(month)),
          wanted = [];
        if (!/^[A-ZÀ-Ü]{3,5}\.? \d{4}$/.test(seen.text)) wanted.push('le mois : « ' + seen.text + ' »');
        if (!seen.shown || seen.opacity < 0.99) wanted.push('l’étiquette ne se voit pas pendant le défilement');
        if (!(seen.right > 0 && seen.right < 40)) wanted.push(`pas contre la barre : ${seen.right.toFixed(1)} px du bord`);
        if (!(seen.middle > 0 && seen.middle < seen.room)) wanted.push('hors de la planche en hauteur');
        if (seen.position !== 'absolute' || seen.pointer !== 'none') wanted.push('elle prend de la place ou le pointeur');
        if (!/JetBrains Mono/.test(seen.font)) wanted.push('pas en mono');
        await pause(1400);
        const after = JSON.parse(await js(month));
        if (after.shown || after.opacity > 0.01) wanted.push('toujours là 1,4 s après l’arrêt');
        for (const what of wanted) problems.push([step, 'état', what]);
        return wanted.length === 0;
      },
      // (Read at once: the label goes 0.8 s after the sheet stops.)
      { within: 4000 },
    );
    await run(
      'Archives : les miniatures des prises à l’écran faites par la page, ni clip ni original dans une tuile',
      () => js(`(async () => { ${sheet}.scrollTop = 0; await ${frames}; return true; })()`),
      () =>
        js(`(() => {
          const seen = ${inSight},
            made = shown => shown?.classList.contains('is-shown') && shown.complete && shown.naturalWidth > 0
              && /\\/media\\/thumbs\\//.test(shown.src);
          return seen.length > 0
            && seen.every(tile => tile.dataset.media !== 'image' || made(tile.querySelector('.library-pick > img')))
            && !document.querySelector('#library-grid video')
            && ![...document.querySelectorAll('#library-grid img')]
              .some(item => /\\/media\\/generated\\//.test(item.src));
        })()`),
      { within: 10000 },
    );
    await run(
      'Archives : Tab d’une prise à la suivante, la prise qui a le focus reste dans la page',
      async () => {
        await js(`document.querySelector('#library-grid .library-tile .library-pick')?.focus()`);
        // Its picture, its number, its star, (0.6.843) « En faire un personnage » and « En faire un lieu » of an
        // image, (0.6.830) « J'aime », « Je n'aime pas »; then the next take: five stops, seven on an image.
        for (let n = 0; n < 7; n++) {
          await key('Tab', 'Tab', 9);
          await wait(40);
          const out = await js(`document.activeElement?.closest('.library-tile') !==
            document.querySelector('#library-grid .library-tile')`);
          if (out) return n >= 4;
        }
        return false;
      },
      async () => {
        const seen = JSON.parse(
          await js(`(async () => {
            const held = document.activeElement, tile = held?.closest('.library-tile'), sheet = ${sheet};
            const said = { at: tile?.getAttribute('aria-posinset'), size: tile?.getAttribute('aria-setsize'),
              pick: held?.classList.contains('library-pick') };
            sheet.scrollTop = sheet.scrollHeight;
            await ${frames};
            said.kept = document.activeElement === held && held.isConnected;
            sheet.scrollTop = 0;
            await ${frames};
            return JSON.stringify(said);
          })()`),
        );
        const wanted = [];
        if (!seen.pick || seen.at !== '2')
          wanted.push('le focus n’est pas sur la deuxième prise : ' + JSON.stringify(seen));
        if (!(Number(seen.size) >= 400)) wanted.push('aria-setsize : ' + seen.size);
        if (!seen.kept) wanted.push('la prise qui avait le focus a quitté la page');
        for (const what of wanted) problems.push([step, 'état', what]);
        return wanted.length === 0;
      },
    );
    // (0.6.622) Half a second under the pointer, the fiche of a take under its tile: « PRISE n », its kind, its model and
    // its format, its prompt, where and when it was made, 320 px wide inside the sheet; gone as the pointer leaves.
    const fiche = `(() => {
      const fiche = document.querySelector('#library-grid .library-fiche');
      if (!fiche) return 'null';
      const box = fiche.getBoundingClientRect(), view = ${sheet}.getBoundingClientRect(),
        text = selector => fiche.querySelector(selector)?.textContent ?? '';
      return JSON.stringify({ take: text('.library-fiche-take'), info: text('.library-fiche-info'),
        prompt: text('.library-fiche-prompt'), talk: text('.library-fiche-talk'), date: text('.library-fiche-date'),
        width: Math.round(box.width), inside: box.left >= view.left - 0.5 && box.right <= view.right + 0.5,
        pointer: getComputedStyle(fiche).pointerEvents });
    })()`;
    await run(
      'Archives : la fiche d’une prise sous le pointeur, après une demi-seconde',
      async () => {
        await js(`document.activeElement?.blur?.()`);
        // (A take of the sheet of 400, not one made by the steps before it, which may be newer.)
        const at = JSON.parse(
          await js(`(() => {
            const box = [...document.querySelectorAll('#library-grid .library-tile[data-media="image"]')]
              .find(tile => /Planche \\d+/.test(tile.querySelector('.library-pick').getAttribute('aria-label')))
              .getBoundingClientRect();
            return JSON.stringify({ x: Math.round(box.left + box.width / 2), y: Math.round(box.top + box.height / 2) });
          })()`),
        );
        await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: at.x, y: at.y });
        await wait(200);
        // Not before half a second.
        return (await js(fiche)) === 'null';
      },
      async () => {
        const seen = JSON.parse(await js(fiche));
        if (!seen) return false;
        const wanted = [];
        if (!/^PRISE \d+$/.test(seen.take)) wanted.push('son numéro : ' + seen.take);
        if (!/^IMAGE · Vérification · (1:1|16:9|9:16|21:9)$/.test(seen.info)) wanted.push('sa ligne : ' + seen.info);
        if (!/^Planche \d+$/.test(seen.prompt)) wanted.push('son prompt : ' + seen.prompt);
        if (!seen.talk.includes(' / ') || !/^· \d+ \S+ \d\d:\d\d$/.test(seen.date))
          wanted.push('où et quand : ' + seen.talk + ' ' + seen.date);
        if (seen.width !== 320 || !seen.inside || seen.pointer !== 'none') wanted.push('sa place : ' + JSON.stringify(seen));
        for (const what of wanted) problems.push([step, 'état', what]);
        return wanted.length === 0;
      },
      { within: 2500 },
    );
    await run(
      'Archives : la fiche s’en va avec le pointeur',
      () => send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 4, y: 4 }),
      () => js(`!document.querySelector('#library-grid .library-fiche')`),
      { within: 1500 },
    );
    // (0.6.622) The star of a tile: kept with its take (POST /api/gallery/mark), there at rest on a favorite; pressed
    // again, it goes. (0.6.924) Folded at rest when not given; (0.6.936) not seen (its opacity), its size kept.
    await run('Archives, le dessin Image précède le numéro de chaque image', () => true, async () => {
      const tiles = JSON.parse(await js(kindsSeen('#library-grid .library-tile[data-media="image"]:not([data-cast], .is-pile)')));
      return tiles.length > 0 && tiles.every(tile => tile.kind === '#k-cree' && Math.abs(tile.gap - 6) <= 0.5);
    });
    const starOf = `document.querySelector('#library-grid .library-tile[data-media="image"]')`;
    const starred = `(() => {
      const tile = ${starOf}, star = tile.querySelector('.library-star'), box = star.getBoundingClientRect();
      return JSON.stringify({ id: tile.dataset.id, pressed: star.getAttribute('aria-pressed'), label: star.getAttribute('aria-label'),
        shown: box.width > 0.5 && box.height > 0.5 && getComputedStyle(star).opacity === '1' });
    })()`;
    const favoriteKept = async id => {
      const { token } = await (await fetch(app.url + '/api/bootstrap?brief=1')).json(),
        listed = await (await fetch(app.url + '/api/library?images=0', { headers: { Authorization: 'Bearer ' + token } })).json();
      return listed.runs.find(run => run.id === id)?.outputs?.[0]?.favorite === true;
    };
    await run(
      'Archives : l’étoile d’une prise gardée avec elle, visible au repos',
      () => js(`(() => { const star = ${starOf}?.querySelector('.library-star'); star?.click(); return Boolean(star); })()`),
      async () => {
        const seen = JSON.parse(await js(starred));
        return seen.pressed === 'true' && seen.label === 'Retirer des favoris' && seen.shown && (await favoriteKept(seen.id));
      },
      { within: 3000 },
    );
    // (0.6.928, Léo le 14/12 : « il faut que ce soit homogène ») A right click on a take of the Archives: the menu of its
    // take in the Studio (its actions, « Ouvrir », « Supprimer »), against its tile, not the browser's; Échap closes it.
    await run(
      'Archives : un clic droit sur une prise ouvre le menu de la prise du Studio',
      async () => {
        const at = JSON.parse(
          await js(`(() => { const box = ${starOf}.getBoundingClientRect(); return JSON.stringify({ x: Math.round(box.left + box.width / 2), y: Math.round(box.top + box.height / 2) }); })()`),
        );
        for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased'])
          await send('Input.dispatchMouseEvent', { type, x: at.x, y: at.y, button: type === 'mouseMoved' ? 'none' : 'right', clickCount: 1 });
        return true;
      },
      async () => {
        const seen = await js(`(() => {
          const menu = [...document.querySelectorAll('.studio-take-menu')].find(item => item.getClientRects().length && !item.hidden);
          return menu ? [...menu.querySelectorAll('.menu-mot')].map(item => item.textContent).join(' · ') : '';
        })()`);
        if (!seen) return false;
        if (!/^Ouvrir · Mettre dans la bobine · .*Télécharger · Supprimer$/.test(seen)) problems.push([step, 'état', 'le menu : ' + seen]);
        await press('Escape', 'Escape', 27);
        // (The pointer off the tile, the focus the menu gave back to it let go: the steps after it look at its marks at
        // rest.)
        await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 4, y: 4 });
        await js(`document.activeElement?.blur?.()`);
        await wait(300);
        return /^Ouvrir · Mettre dans la bobine · .*Télécharger · Supprimer$/.test(seen);
      },
      { within: 3000 },
    );
    await run(
      'Archives : l’étoile retirée',
      () => js(`(() => { ${starOf}.querySelector('.library-star').click(); return true; })()`),
      async () => {
        const seen = JSON.parse(await js(starred));
        return seen.pressed === 'false' && !seen.shown && !(await favoriteKept(seen.id));
      },
      { within: 3000 },
    );
    // (0.6.623) Choosing takes: by their number, Ctrl + clic, Maj + clic (as a person clicks), the box above the sheet;
    // Échap and Ctrl + A while the sheet has the focus; the bar at the foot of the page, in its middle, its question
    // before a deletion; × lets all go.
    const clickAt = async (selector, modifiers = 0) => {
      const spot = JSON.parse(
        await js(`(() => {
          const box = document.querySelector(${JSON.stringify(selector)})?.getBoundingClientRect();
          if (!box) return 'null';
          return JSON.stringify({ x: Math.round(box.left + box.width / 2), y: Math.round(box.top + box.height / 2) });
        })()`),
      );
      if (!spot) return false;
      for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased'])
        await send('Input.dispatchMouseEvent', {
          type,
          x: spot.x,
          y: spot.y,
          button: 'left',
          clickCount: type === 'mouseMoved' ? 0 : 1,
          modifiers,
        });
      return true;
    };
    // (0.6.830, his remarks on 0.6.780, a number that went under the star) What is written over a take: its number at
    // its top left (0.6.923: the pictogram of its kind in it), (0.6.924) « J'aime », « Je n'aime pas » and the star in
    // its bottom right corner, « ▣ 3 » and the label of a sound at its bottom left. On every tile of the sheet, at every
    // height of row: each inside its tile, none on another (those folded at rest are not seen: not checked); a number
    // cut says itself whole in its bubble.
    const marksSeen = `(() => {
      const parts = ['.library-number', '.library-star', '.library-like', '.library-dislike', '.library-pile',
        '.library-sound-name', '.library-wave', '.library-type'];
      const out = { tiles: 0, narrowest: 1e9, wrong: [], cut: 0 };
      for (const tile of document.querySelectorAll('#library-grid .library-tile:not(.is-bobine):not(.is-waiting)')) {
        const box = tile.getBoundingClientRect(), seen = [];
        if (!box.width) continue;
        // (« J'aime » and « Je n'aime pas » are made when the pointer comes: it comes, and goes before the fiche.)
        // Nothing else of the tile moves when they come.
        const places = () => ['.library-pile', '.library-type', '.library-wave']
          .map(selector => tile.querySelector(selector)?.getBoundingClientRect())
          .map(rect => (rect ? [rect.left, rect.top, rect.width, rect.height].map(Math.round).join() : ''))
          .join(' | ');
        const before = places();
        tile.dispatchEvent(new PointerEvent('pointerenter'));
        tile.dispatchEvent(new PointerEvent('pointerleave'));
        if (places() !== before) out.wrong.push('la tuile bouge quand « J’aime » vient : ' + before + ' → ' + places());
        out.tiles++;
        out.narrowest = Math.min(out.narrowest, Math.round(box.width));
        const said = Math.round(box.width) + ' × ' + Math.round(box.height);
        for (const selector of parts) {
          const part = tile.querySelector(selector);
          if (!part || part.hidden) continue;
          const look = getComputedStyle(part), rect = part.getBoundingClientRect();
          // (0.6.936) A mark folded at rest keeps its size, slid into the corner, not seen.
          if (look.display === 'none' || look.opacity === '0' || !rect.width || !rect.height) continue;
          seen.push({ selector, rect });
          if (rect.left < box.left - 0.5 || rect.right > box.right + 0.5
            || rect.top < box.top - 0.5 || rect.bottom > box.bottom + 0.5)
            out.wrong.push(selector + ' hors de sa tuile de ' + said);
        }
        for (let a = 0; a < seen.length; a++)
          for (let b = a + 1; b < seen.length; b++) {
            const p = seen[a].rect, q = seen[b].rect,
              wide = Math.min(p.right, q.right) - Math.max(p.left, q.left),
              high = Math.min(p.bottom, q.bottom) - Math.max(p.top, q.top);
            if (wide > 0.5 && high > 0.5)
              out.wrong.push(seen[a].selector + ' sur ' + seen[b].selector + ' dans une tuile de ' + said);
          }
        const text = tile.querySelector('.library-number-text'), number = tile.querySelector('.library-number');
        if (text && number && !number.hidden && text.scrollWidth > text.clientWidth + 0.5) {
          out.cut++;
          if (!(number.dataset.tip ?? '').endsWith(' ' + text.textContent))
            out.wrong.push('numéro coupé sans bulle : ' + text.textContent);
        }
        for (const name of ['star', 'like', 'dislike']) {
          const button = tile.querySelector('.library-' + name);
          if (button && !(button.dataset.tip && button.getAttribute('aria-label')))
            out.wrong.push('.library-' + name + ' sans bulle');
        }
      }
      return JSON.stringify(out);
    })()`;
    /** The whole sheet gone through, a screen at a time: its tiles, the narrowest, what is wrong on them. */
    const sweep = async () => {
      const total = { tiles: 0, narrowest: 1e9, cut: 0, wrong: new Set() };
      await js(`${sheet}.scrollTop = 0`);
      for (let n = 0; n < 80; n++) {
        await js(frames);
        const seen = JSON.parse(await js(marksSeen));
        total.tiles += seen.tiles;
        total.cut += seen.cut;
        total.narrowest = Math.min(total.narrowest, seen.narrowest);
        for (const what of seen.wrong) total.wrong.add(what);
        const end = await js(`(() => { const box = ${sheet}, before = box.scrollTop;
          box.scrollTop += Math.round(box.clientHeight * 0.8); return box.scrollTop === before; })()`);
        if (end) break;
      }
      await js(`${sheet}.scrollTop = 0`);
      await js(frames);
      return { ...total, wrong: [...total.wrong] };
    };
    const sayMarks = async (seen, most) => {
      const wanted = seen.wrong.slice(0, 6);
      if (seen.tiles < 400) wanted.push('seulement ' + seen.tiles + ' tuiles vues');
      if (!(seen.narrowest <= most))
        wanted.push('la plus étroite fait ' + seen.narrowest + ' px : rien d’étroit n’a été vu');
      for (const what of wanted) problems.push([step, 'état', what]);
      return wanted.length === 0;
    };
    /** The takes as the server keeps them (their marks). */
    const libraryRuns = async () => {
      const { token } = await (await fetch(app.url + '/api/bootstrap?brief=1')).json(),
        answer = await fetch(app.url + '/api/library?images=0', { headers: { Authorization: 'Bearer ' + token } });
      return (await answer.json()).runs;
    };
    await run(
      'Archives : sur chaque tuile, numéro, étoile, « J’aime », « Je n’aime pas » et « ▣ 3 » sans se toucher',
      () => js(`${sheet}.scrollTop = 0`).then(() => true),
      async () => sayMarks(await sweep(), 110),
    );
    // A take in 9:16 under the pointer: its star at its top right, « J'aime » then « Je n'aime pas » at its bottom
    // right, each with its bubble; without the pointer, none of them is seen (no opinion on it yet).
    const upright = `[...document.querySelectorAll('#library-grid .library-tile[data-media="image"]')].find(tile => {
        const box = tile.getBoundingClientRect(), said = tile.querySelector('.library-pick').getAttribute('aria-label');
        return box.height > box.width * 1.5 && /Planche \\d+/.test(said);
      })`,
      cornersSeen = `(() => {
        const tile = ${upright}, box = tile.getBoundingClientRect(),
          part = name => {
            const button = tile.querySelector('.library-' + name);
            // (Not made yet: « J'aime » and « Je n'aime pas » come with the pointer, the keyboard or an opinion.)
            if (!button) return { absent: true, shown: false, pressed: 'false' };
            const rect = button.getBoundingClientRect();
            // (0.6.924) Folded at rest when not given: (0.6.936) not seen, slid into the corner, its size kept.
            return { right: Math.round(box.right - rect.right), top: Math.round(rect.top - box.top),
              bottom: Math.round(box.bottom - rect.bottom), left: Math.round(rect.left - box.left),
              size: Math.round(rect.width), height: Math.round(rect.height),
              shown: rect.width > 0.5 && rect.height > 0.5 && getComputedStyle(button).opacity === '1',
              pressed: button.getAttribute('aria-pressed'),
              tip: button.dataset.tip, label: button.getAttribute('aria-label'),
              icon: button.querySelector('use')?.getAttribute('href') };
          };
        return JSON.stringify({ id: tile.dataset.id, wide: Math.round(box.width), column: tile.classList.contains('is-column'),
          star: part('star'), like: part('like'), dislike: part('dislike'), number: part('number') });
      })()`,
      opinionKept = async id => {
        const output = (await libraryRuns()).find(item => item.id === id)?.outputs?.[0];
        return [output?.favorite === true, output?.opinion ?? null].join();
      };
    let uprightId = '';
    await run(
      'Archives : sous le pointeur, « J’aime », « Je n’aime pas » et l’étoile dans le coin bas droit, en colonne sur une prise étroite',
      async () => {
        const rest = JSON.parse(await js(cornersSeen));
        uprightId = rest.id;
        if (rest.star.shown || rest.like.shown || rest.dislike.shown) return false;
        const at = JSON.parse(
          await js(`(() => { const box = ${upright}.getBoundingClientRect();
            return JSON.stringify({ x: Math.round(box.left + box.width / 2),
              y: Math.round(box.top + box.height / 2) }); })()`),
        );
        await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: at.x, y: at.y });
        return true;
      },
      async () => {
        const seen = JSON.parse(await js(cornersSeen)),
          marks = [seen.like, seen.dislike, seen.star],
          wanted = [];
        // (0.6.924, maquette « les boutons d'une prise ») Unfolded (0.24 s): each 24 × 24, the star in the corner, 6 px
        // from its edges, « Je n'aime pas » above it, « J'aime » above that, on a tile under 200 px wide; the number
        // never under them.
        // (0.6.936) Each 24 × 24 from the first: unfolded once each is seen whole, its slide over.
        if (marks.some(part => part.size !== 24 || part.height !== 24 || !part.shown)) return false;
        if (!seen.column || seen.wide >= 200) wanted.push('pas en colonne : ' + seen.wide + ' px');
        if (seen.star.right !== 6 || seen.star.bottom !== 6) wanted.push('l’étoile : ' + JSON.stringify(seen.star));
        if (seen.dislike.right !== 6 || Math.abs(seen.dislike.bottom - 32) > 1 || seen.like.right !== 6 || Math.abs(seen.like.bottom - 58) > 1)
          wanted.push('« J’aime » et « Je n’aime pas » au-dessus d’elle : ' + JSON.stringify([seen.like, seen.dislike]));
        if (seen.number.top + seen.number.height > seen.like.top) wanted.push('le numéro sous « J’aime »');
        const names = marks.map(part => [part.icon, part.label, part.tip].join(' ')).join(' | ');
        if (
          names !==
          '#k-pouce J’aime J’aime | #k-pouceb Je n’aime pas Je n’aime pas | ' +
            '#k-etoile Mettre en favori Mettre en favori'
        )
          wanted.push('leurs noms : ' + names);
        for (const what of wanted) problems.push([step, 'état', what]);
        return wanted.length === 0;
      },
      { within: 2000 },
    );
    const uprightTile = () => `#library-grid .library-tile[data-id="${uprightId}"]`;
    // (0.6.924) A mark of the tile pressed as a person does: the pointer comes on the tile, its marks unfold (0.24 s),
    // then the press (folded, it has no room to be pressed).
    const markClick = async name => {
      const at = JSON.parse(
        await js(`(() => { const box = document.querySelector('${uprightTile()}').getBoundingClientRect();
          return JSON.stringify({ x: Math.round(box.left + box.width / 2), y: Math.round(box.top + box.height / 3) }); })()`),
      );
      await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: at.x, y: at.y });
      await pause(400);
      return clickAt(uprightTile() + ' .library-' + name);
    };
    await run(
      'Archives : « J’aime » sur une tuile, gardé avec la prise, visible au repos',
      () => markClick('like'),
      async () => {
        if ((await opinionKept(uprightId)) !== 'false,like') return false;
        await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 4, y: 4 });
        await wait(300);
        const seen = JSON.parse(await js(cornersSeen)),
          shown = [seen.star, seen.like, seen.dislike].map(part => part.shown);
        return seen.like.pressed === 'true' && shown.join() === 'false,true,false';
      },
      { within: 3000 },
    );
    await run(
      'Archives : « Je n’aime pas » prend la place de « J’aime »',
      () => markClick('dislike'),
      async () => {
        if ((await opinionKept(uprightId)) !== 'false,dislike') return false;
        const seen = JSON.parse(await js(cornersSeen));
        return seen.like.pressed === 'false' && seen.dislike.pressed === 'true';
      },
      { within: 3000 },
    );
    await run(
      'Archives : « Je n’aime pas » retiré, plus rien sur la tuile au repos',
      () => markClick('dislike'),
      async () => {
        if ((await opinionKept(uprightId)) !== 'false,') return false;
        await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 4, y: 4 });
        await wait(300);
        const seen = JSON.parse(await js(cornersSeen));
        return [seen.star, seen.like, seen.dislike].every(part => part.pressed === 'false' && !part.shown);
      },
      { within: 3000 },
    );
    // Numbers in six digits, on the three upright takes at the foot of the sheet (one a favorite): written whole
    // where they fit, cut by « … » otherwise, whole in their bubble; never under the marks of the tile.
    await run(
      'Archives : un numéro à six chiffres, jamais sous ses avis, entier dans sa bulle',
      () =>
        js(`(async () => { const box = ${sheet}; box.scrollTop = box.scrollHeight; await ${frames}; return true; })()`),
      async () => {
        const seen = JSON.parse(
          await js(`JSON.stringify([...document.querySelectorAll('#library-grid .library-tile')].filter(tile =>
            /Grand numéro/.test(tile.querySelector('.library-pick').getAttribute('aria-label'))).map(tile => {
              const box = tile.getBoundingClientRect(), number = tile.querySelector('.library-number'),
                text = number.querySelector('.library-number-text'), own = number.getBoundingClientRect(),
                star = tile.querySelector('.library-star'), marks = tile.querySelector('.library-marks').getBoundingClientRect();
              return { text: text.textContent, tip: number.dataset.tip,
                cut: text.scrollWidth > text.clientWidth + 0.5, ellipsis: getComputedStyle(text).textOverflow,
                inside: own.left >= box.left && own.right <= box.right,
                clear: own.bottom <= marks.top + 0.5 || own.right <= marks.left + 0.5, pressed: star.getAttribute('aria-pressed'),
                width: Math.round(star.getBoundingClientRect().width), wide: Math.round(box.width) };
            }))`),
          ),
          wanted = [];
        if (seen.length !== 3) return false;
        for (const tile of seen) {
          const said = JSON.stringify(tile);
          if (!/^12345[678]$/.test(tile.text) || tile.tip !== 'Choisir la prise ' + tile.text)
            wanted.push('son numéro et sa bulle : ' + said);
          if (tile.ellipsis !== 'ellipsis') wanted.push('coupé sans « … » : ' + said);
          if (!tile.inside || !tile.clear) wanted.push('le numéro sort de la tuile ou passe sous ses avis : ' + said);
        }
        if (!seen.some(tile => tile.pressed === 'true' && tile.width === 24))
          wanted.push('l’étoile du favori ne se voit pas au repos');
        for (const what of wanted) problems.push([step, 'état', what]);
        return wanted.length === 0;
      },
      { within: 3000 },
    );
    // (0.6.830, « j'aimerais bien qu'on puisse zoomer dans les archives, mais tu me le mets en haut à droite, un petit
    // slider ») The cursor of the height of the rows: at the right end of the line above the sheet, over the right
    // edge of the takes, without a word, named by its bubble. Ctrl + the wheel over the sheet does the same and the
    // page itself is not zoomed; the take under the pointer keeps its row there. Kept by the browser. At its smallest
    // and at its largest, nothing touches anything on a tile.
    const zoomSeen = `(() => {
      const zoom = document.getElementById('library-zoom'), box = zoom.getBoundingClientRect(),
        line = zoom.parentElement.getBoundingClientRect(),
        tiles = [...document.querySelectorAll('#library-grid .library-tile')].map(tile => tile.getBoundingClientRect()),
        rows = [...new Set(tiles.map(tile => Math.round(tile.height)))];
      return JSON.stringify({ value: zoom.value, said: zoom.getAttribute('aria-valuetext'), tip: zoom.dataset.tip,
        label: zoom.getAttribute('aria-label'),
        words: zoom.parentElement.textContent.replace(/\\d+ prises?/, '').trim(),
        right: Math.round(Math.max(...tiles.map(tile => tile.right)) - zoom.parentElement.getBoundingClientRect().right),
        inLine: box.top >= line.top && box.bottom <= line.bottom,
        wide: Math.round(box.width), kept: localStorage.getItem('moodix.archives.zoom'), tiles: tiles.length,
        low: Math.min(...rows), high: Math.max(...rows),
        ratio: devicePixelRatio, scale: visualViewport.scale, inner: innerWidth,
        overflow: document.documentElement.scrollWidth > innerWidth });
    })()`;
    let atRest = null;
    await run(
      'Archives : le curseur de la taille des vignettes, en haut à droite, sans mot, sa bulle',
      () => js(`(async () => { ${sheet}.scrollTop = 0; await ${frames}; return true; })()`),
      async () => {
        const seen = (atRest = JSON.parse(await js(zoomSeen))),
          wanted = [];
        if (seen.value !== '160' || seen.said !== '100 %' || seen.kept !== null)
          wanted.push('son réglage : ' + JSON.stringify(seen));
        if (seen.right !== 0 || !seen.inLine || seen.wide > 130) wanted.push('sa place : ' + JSON.stringify(seen));
        if (seen.words || !/Ctrl \+ molette/.test(seen.tip ?? '') || seen.label !== 'Taille des vignettes')
          wanted.push('un mot à côté, ou pas de bulle : ' + JSON.stringify([seen.words, seen.tip, seen.label]));
        for (const what of wanted) problems.push([step, 'état', what]);
        return wanted.length === 0;
      },
    );
    let held = null;
    const underPointer = (x, y) => `(() => {
      const tile = document.elementFromPoint(${x}, ${y})?.closest('.library-tile');
      return tile ? tile.dataset.id : '';
    })()`;
    await run(
      'Archives : Ctrl + molette agrandit les vignettes, la page n’est pas zoomée, la prise sous le pointeur y reste',
      async () => {
        await js(`(async () => { const box = ${sheet}; box.scrollTop = 3000; await ${frames}; return true; })()`);
        const spot = JSON.parse(
          await js(`(() => { const view = ${sheet}.getBoundingClientRect();
            return JSON.stringify({ x: Math.round(view.left + view.width / 2),
              y: Math.round(view.top + view.height / 2) }); })()`),
        );
        await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: spot.x, y: spot.y });
        const id = await js(underPointer(spot.x, spot.y));
        if (!id) return false;
        held = { ...spot, id };
        // Two notches up, Ctrl held.
        const notch = { type: 'mouseWheel', x: spot.x, y: spot.y, deltaX: 0, deltaY: -100, modifiers: 2 };
        for (let n = 0; n < 2; n++) {
          await send('Input.dispatchMouseEvent', notch);
          await wait(120);
        }
        return true;
      },
      async () => {
        const seen = JSON.parse(await js(zoomSeen));
        if (seen.value !== '192') return false;
        const wanted = [],
          row = JSON.parse(
            await js(`(() => {
              const box = document.querySelector('#library-grid .library-tile[data-id="${held.id}"]')
                ?.getBoundingClientRect();
              return JSON.stringify(box ? [box.top, box.bottom] : null); })()`),
          );
        if (seen.kept !== '192' || seen.said !== '120 %')
          wanted.push('retenu : ' + JSON.stringify([seen.kept, seen.said]));
        if (seen.ratio !== atRest.ratio || seen.scale !== 1 || seen.inner !== atRest.inner || seen.overflow)
          wanted.push('la page est zoomée : ' + JSON.stringify(seen));
        if (!(seen.low >= 150 && seen.high <= 235))
          wanted.push('ses rangées : de ' + seen.low + ' à ' + seen.high + ' px');
        if (!row || !(row[0] <= held.y && row[1] >= held.y))
          wanted.push('la prise qui était sous le pointeur n’y est plus : ' + JSON.stringify(row) + ' pour ' + held.y);
        for (const what of wanted) problems.push([step, 'état', what]);
        return wanted.length === 0;
      },
      { within: 3000 },
    );
    await run(
      'Archives : la molette sans Ctrl fait défiler, sans changer la taille',
      async () => {
        const before = await js(`${sheet}.scrollTop`);
        await send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: held.x, y: held.y, deltaX: 0, deltaY: 200 });
        await wait(400);
        return (await js(`${sheet}.scrollTop`)) > before;
      },
      async () => JSON.parse(await js(zoomSeen)).value === '192',
    );
    // (0.6.936) The smallest is the height the sheet has at first (160 px): nothing kept there.
    for (const [end, keyName, code, value, kept, least, most, narrow] of [
      ['au plus petit', 'Home', 36, '160', null, 120, 215, 110],
      // (0.6.831) Up to 440 px: on a sheet 820 to 1 000 px wide, justify gives rows of 320 px up to 431 px with some
      // sets of takes (measured over 200 sheets a width); 400 px was passed by one pixel once the lots were merged.
      ['au plus grand', 'End', 35, '320', '320', 190, 440, 215],
    ])
      await run(
        `Archives : ${end} (${value} px), au clavier, rien ne se touche sur les tuiles`,
        async () => {
          await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 4, y: 4 });
          await js(`document.getElementById('library-zoom').focus()`);
          await press(keyName, keyName, code);
          return true;
        },
        async () => {
          const seen = JSON.parse(await js(zoomSeen));
          if (seen.value !== value || seen.kept !== kept) return false;
          await js(`(async () => { ${sheet}.scrollTop = 600; await ${frames}; return true; })()`);
          const middle = JSON.parse(await js(zoomSeen));
          if (!(middle.low >= least && middle.high <= most)) {
            problems.push([step, 'état', 'ses rangées : de ' + middle.low + ' à ' + middle.high + ' px']);
            return false;
          }
          if (middle.overflow) problems.push([step, 'état', 'la page déborde en largeur']);
          return (await sayMarks(await sweep(), narrow)) && !middle.overflow;
        },
        { within: 3000 },
      );
    await run(
      'Archives : le curseur remis à 160 px, plus rien de retenu, chaque prise à sa place',
      () =>
        js(`(() => { const zoom = document.getElementById('library-zoom'); zoom.value = '160';
          zoom.dispatchEvent(new Event('input', { bubbles: true })); zoom.blur(); return true; })()`),
      async () => {
        const seen = JSON.parse(await js(zoomSeen));
        if (seen.value !== '160' || seen.kept !== null) return false;
        await js(`(async () => { ${sheet}.scrollTop = 0; await ${frames}; return true; })()`);
        const wrong = (await js(placed)) ?? ['rien de mesuré'];
        for (const what of wrong) problems.push([step, 'état', what]);
        return wrong.length === 0;
      },
      { within: 3000 },
    );
    // (0.6.624) A pile: one tile, two edges of cards above it (4 and 8 px), « ▣ 3 » (0.6.830) at its bottom left (its
    // bottom right is that of « J'aime » and « Je n'aime pas »); a click on it
    // unfolds the tries in place, after it, a fine line under them, « Replier les 3 essais » under the last one, 22 px
    // more under their row; « Replier » folds them again. By the mouse, then by the keys. (The three « Essai » of the
    // sheet of 400 takes, one request of the Studio.)
    let pileOf = '';
    const pileTile = () => `#library-grid .library-tile[data-id="${pileOf}"]`,
      folding = `#library-grid .library-fold-button:not([hidden])`,
      piled = `(() => {
        const tile = [...document.querySelectorAll('#library-grid .library-tile.is-pile')]
          .find(item => / · Essai 0 · /.test(item.querySelector('.library-pick').getAttribute('aria-label')));
        if (!tile) return 'null';
        const box = tile.getBoundingClientRect(),
          edge = side => {
            const part = tile.querySelector('.library-edge.' + side)?.getBoundingClientRect();
            if (!part?.height) return null;
            return [part.top - box.top, part.left - box.left, box.right - part.right].map(Math.round);
          },
          button = tile.querySelector('.library-pile'),
          spot = button.getBoundingClientRect(),
          over = document.elementFromPoint(spot.left + spot.width / 2, spot.top + spot.height / 2);
        return JSON.stringify({
          id: tile.dataset.id,
          near: edge('is-near'),
          far: edge('is-far'),
          button: [spot.left - box.left, box.bottom - spot.bottom].map(Math.round),
          words: button.textContent,
          label: button.getAttribute('aria-label'),
          reached: over?.closest('.library-pile') === button,
          focus: document.activeElement?.closest('.library-tile')?.dataset.id ?? '',
          lines: document.querySelectorAll('#library-grid .library-fold').length,
        });
      })()`,
      unfolded = () => `(() => {
        const grid = document.getElementById('library-grid'),
          tiles = [...grid.querySelectorAll('.library-tile')],
          at = tiles.findIndex(tile => tile.dataset.id === ${JSON.stringify(pileOf)}),
          button = grid.querySelector(${JSON.stringify(folding)});
        if (at < 0 || !button) return 'null';
        const tries = tiles.slice(at, at + 3),
          last = tries[2].getBoundingClientRect(),
          line = button.parentElement.querySelector('.library-fold-line').getBoundingClientRect(),
          spot = button.getBoundingClientRect(),
          next = tiles.slice(at + 3).map(tile => tile.getBoundingClientRect()).find(box => box.top > last.bottom);
        return JSON.stringify({
          names: tries.map(tile => tile.querySelector('.library-pick').getAttribute('aria-label').split(' · ')[1]),
          folded: tries[0].classList.contains('is-pile'),
          line: [line.top - last.bottom, line.height, line.right - last.right].map(Math.round),
          button: [spot.top - last.bottom, spot.right - last.right].map(Math.round),
          words: button.textContent,
          start: button.parentElement.classList.contains('is-start'),
          next: next ? Math.round(next.top - last.bottom) : null,
          focus: document.activeElement?.closest('.library-tile')?.dataset.id ?? '',
        });
      })()`;
    await run(
      'Archives : une pile, deux bords de cartes au-dessus, « ▣ 3 » en bas à gauche',
      () =>
        js(`(() => {
          const tile = [...document.querySelectorAll('#library-grid .library-tile.is-pile')]
            .find(item => / · Essai 0 · /.test(item.querySelector('.library-pick').getAttribute('aria-label')));
          tile?.scrollIntoView({ block: 'center' });
          return Boolean(tile);
        })()`),
      async () => {
        const seen = JSON.parse(await js(piled)),
          wanted = [];
        if (!seen) return false;
        pileOf = seen.id;
        if (seen.near?.join() !== '0,8,8' || seen.far?.join() !== '4,20,20')
          wanted.push('les bords : ' + JSON.stringify([seen.near, seen.far]));
        // (0.6.923) Drawn as the label of a sound: its words at 8 px from the left and the bottom of the tile (the button,
        // 22 px high, 6 px from its left and 3 px from its bottom).
        if (seen.button.join() !== '6,6' || seen.words !== '3' || seen.label !== 'Voir les 3 essais' || !seen.reached)
          wanted.push('« ▣ 3 » : ' + JSON.stringify(seen));
        for (const what of wanted) problems.push([step, 'état', what]);
        return wanted.length === 0;
      },
      { within: 3000 },
    );
    const sayUnfolded = seen => {
      const wanted = [];
      if (!seen) return false;
      if (seen.names.join() !== 'Essai 0,Essai 1,Essai 2' || seen.folded)
        wanted.push('les essais à la suite : ' + JSON.stringify(seen));
      if (seen.line.join() !== '2,1,0') wanted.push('le trait sous les essais : ' + seen.line.join());
      if (seen.words !== 'Replier les 3 essais' || seen.button[0] !== 5 || (!seen.start && seen.button[1] !== 0))
        wanted.push('« Replier » : ' + JSON.stringify(seen));
      if (seen.next !== null && seen.next !== 28) wanted.push('la rangée suivante à ' + seen.next + ' px');
      if (seen.focus !== pileOf) wanted.push('le focus : « ' + seen.focus + ' »');
      for (const what of wanted) problems.push([step, 'état', what]);
      return wanted.length === 0;
    };
    await run(
      'Archives : « ▣ 3 » déplie les essais sur place, un trait fin dessous, « Replier les 3 essais »',
      () => clickAt(pileTile() + ' .library-pile'),
      async () => sayUnfolded(JSON.parse(await js(unfolded()))),
      { within: 3000 },
    );
    await run(
      'Archives : « Replier les 3 essais » remet la pile',
      async () => {
        // Under the last try, which may be under the screen: brought in sight first, as a person scrolls to it.
        await js(`(async () => {
          document.querySelector(${JSON.stringify(folding)})?.scrollIntoView({ block: 'center' });
          await ${frames};
          return true;
        })()`);
        return clickAt(folding);
      },
      async () => {
        const seen = JSON.parse(await js(piled));
        return Boolean(seen) && seen.id === pileOf && seen.lines === 0;
      },
      { within: 3000 },
    );
    await run(
      'Archives : la pile dépliée puis repliée au clavier, le focus gardé',
      async () => {
        await js(`document.querySelector(${JSON.stringify(pileTile() + ' .library-pile')}).focus()`);
        await press('Enter', 'Enter', 13, '\r');
        await wait(100);
        if (!sayUnfolded(JSON.parse(await js(unfolded())))) return false;
        await js(`document.querySelector(${JSON.stringify(folding)}).focus()`);
        await press('Enter', 'Enter', 13, '\r');
        return true;
      },
      async () => {
        const seen = JSON.parse(await js(piled));
        return Boolean(seen) && seen.focus === pileOf && seen.lines === 0;
      },
      { within: 3000 },
    );
    await js(`${sheet}.scrollTop = 0`);
    const firsts = JSON.parse(
        await js(`JSON.stringify([...document.querySelectorAll('#library-grid .library-tile:not(.is-bobine)')]
          .slice(0, 6).map(tile => tile.dataset.id))`),
      ),
      tileOf = id => `#library-grid .library-tile[data-id="${id}"]`,
      choice = `(() => {
        const bar = document.getElementById('library-bar'), box = bar.getBoundingClientRect(),
          takes = document.getElementById('library-grid').getBoundingClientRect(),
          panel = document.getElementById('library-filters').getBoundingClientRect();
        return JSON.stringify({
          chosen: [...document.querySelectorAll('#library-grid .library-tile.is-chosen')].map(tile => tile.dataset.id),
          choosing: document.getElementById('library-grid').classList.contains('is-choosing'),
          all: document.getElementById('library-all').getAttribute('aria-checked'),
          count: bar.querySelector('.library-bar-count')?.textContent ?? '',
          total: parseInt(document.getElementById('library-total').textContent, 10),
          shown: !bar.hidden && box.width > 0,
          names: [...bar.querySelectorAll('.library-act')]
            .map(button => button.textContent || button.getAttribute('aria-label')),
          // (Maquette « l-choix ») A band across the whole foot of the page.
          centred: Math.abs(box.left) < 1 && Math.abs(box.right - innerWidth) < 1,
          inside: box.top >= 0 && box.bottom <= innerHeight + 0.5,
          fiche: Boolean(document.querySelector('#library-grid .library-fiche')),
        });
      })()`;
    const seeChoice = async () => JSON.parse(await js(choice));
    await run(
      'Archives : choisir une prise par son numéro, la barre au pied de la page',
      () => clickAt(tileOf(firsts[1]) + ' .library-number'),
      async () => {
        const seen = await seeChoice(),
          wanted = [];
        if (seen.chosen.join() !== firsts[1] || !seen.choosing || seen.all !== 'mixed')
          wanted.push('le choix : ' + JSON.stringify(seen));
        if (seen.count !== '1 prise choisie' || !seen.shown || !seen.centred || !seen.inside)
          wanted.push('la barre : ' + JSON.stringify(seen));
        // (0.6.928) « J'aime » with « Je n'aime pas » (his list of 14/12).
        const names = 'Télécharger · Mettre dans une bobine · Favoris · J’aime · Je n’aime pas · Supprimer · ' +
          'Tout désélectionner';
        if (seen.names.join(' · ') !== names)
          wanted.push('ses actions : ' + seen.names.join(' · '));
        // (0.6.925, maquette « les boutons d'une prise ») The take chosen: its case ticked before its number, the line
        // under it, an ivory filet of 2 px; every other number shows its case, empty, without the line.
        const cases = JSON.parse(
          await js(`JSON.stringify([${JSON.stringify(firsts[1])}, ${JSON.stringify(firsts[2])}].map(id => {
            const tile = document.querySelector('#library-grid .library-tile[data-id="' + id + '"]'),
              number = tile.querySelector('.library-number'), box = tile.querySelector('.library-box'),
              [empty, ticked] = [...box.querySelectorAll('svg')].map(svg => getComputedStyle(svg).display !== 'none');
            return [Math.round(box.getBoundingClientRect().width), empty, ticked, getComputedStyle(number, '::after').transform,
              getComputedStyle(tile, '::after').boxShadow];
          }))`),
        );
        if (cases[0].slice(0, 4).join() !== '14,false,true,none' || !/238, 232, 222\) 0px 0px 0px 2px inset/.test(cases[0][4]))
          wanted.push('la prise choisie : ' + JSON.stringify(cases[0]));
        if (cases[1].slice(0, 3).join() !== '14,false,false' || /2px inset/.test(cases[1][4]))
          wanted.push('une autre prise : ' + JSON.stringify(cases[1]));
        for (const what of wanted) problems.push([step, 'état', what]);
        return wanted.length === 0;
      },
    );
    await run(
      'Archives : Ctrl + clic, puis Maj + clic, sans ouvrir de prise ni de fiche',
      async () => {
        await clickAt(tileOf(firsts[3]) + ' .library-pick', 2);
        await wait(100);
        return clickAt(tileOf(firsts[5]) + ' .library-pick', 8);
      },
      async () => {
        const seen = await seeChoice(),
          range = JSON.parse(
            await js(`(() => {
              const tiles = [...document.querySelectorAll('#library-grid .library-tile:not(.is-bobine)')]
                .map(tile => tile.dataset.id);
              const from = tiles.indexOf(${JSON.stringify(firsts[3])}),
                to = tiles.indexOf(${JSON.stringify(firsts[5])});
              return JSON.stringify(tiles.slice(from, to + 1));
            })()`),
          ),
          wanted = [firsts[1], ...range];
        await wait(700);
        const later = await seeChoice();
        const opened = await js(`Boolean(document.querySelector('dialog[open]'))`);
        return seen.chosen.join() === wanted.join() && !opened && !later.fiche;
      },
      { within: 3000 },
    );
    await run(
      'Archives : la case du haut désélectionne tout, puis choisit tout',
      async () => {
        await click('#library-all');
        const none = await seeChoice();
        if (none.chosen.length || none.choosing || none.shown) return false;
        return click('#library-all');
      },
      async () => {
        const seen = await seeChoice();
        return seen.all === 'true' && seen.count === seen.total + ' prises choisies' && seen.chosen.length > 6;
      },
      { within: 2000 },
    );
    await run(
      'Archives : Échap sur la planche désélectionne tout, Ctrl + A choisit tout',
      async () => {
        await js(`document.querySelector('#library-grid .library-tile:not(.is-bobine) .library-pick').focus()`);
        await key('Escape', 'Escape', 27);
        const none = await seeChoice();
        if (none.chosen.length || none.choosing) return false;
        await key('a', 'KeyA', 65, 2);
        return true;
      },
      async () => {
        const seen = await seeChoice();
        return seen.all === 'true' && seen.count === seen.total + ' prises choisies';
      },
      { within: 2000 },
    );
    await run(
      'Archives : « Supprimer » demande d’abord, combien de prises partent ; Échap les garde',
      async () => {
        await click('#library-view .library-act.is-close');
        await clickAt(tileOf(firsts[0]) + ' .library-number');
        await clickAt(tileOf(firsts[2]) + ' .library-number');
        return js(`(() => {
          const button = [...document.querySelectorAll('#library-bar .library-act')]
            .find(item => item.textContent === 'Supprimer');
          button?.click();
          return Boolean(button);
        })()`);
      },
      async () => {
        const said = await js(`document.querySelector('#library-bar .studio-confirm-text')?.textContent ?? ''`);
        if (said !== 'Supprimer ces 2 prises ?') return false;
        await key('Escape', 'Escape', 27);
        await wait(200);
        const seen = await seeChoice();
        const asked = await js(`Boolean(document.querySelector('#library-bar .studio-item-confirm'))`);
        return !asked && seen.chosen.length === 2;
      },
      { within: 2000 },
    );
    await run('Archives : × désélectionne tout', () => click('#library-view .library-act.is-close'), async () => {
      const seen = await seeChoice();
      return !seen.chosen.length && !seen.choosing && !seen.shown;
    }, { soon: true });
    // (0.6.625, maquette « Deux projets choisis ») The panel of filters, 20 px from the edges of the page and from its
    // foot, the sheet 32 px at its right; (21/12) 216 px wide in every window, no card. TYPE: a line
    // alone, then two, then « Tout » again, the number at the top following; the number of « Je n'aime pas » always
    // there; FORMAT in three rows of chips at most, one without a take paler; « Tout remettre » puts everything back.
    // (0.6.937, maquette « la barre du haut ») The projects and their conversations are chosen in the panel of the bar.
    const lineOf = (section, value) => `#library-sections [data-section="${section}"] [data-value="${value}"]`,
      /** (21/12) A project shown alone, chosen in PROJETS of the filters. */
      pickProject = value => click(lineOf('projects', value)),
      panelSeen = `(() => {
        const view = document.getElementById('library-view').getBoundingClientRect(),
          box = document.getElementById('library-filters'),
          panel = box.getBoundingClientRect(),
          grid = document.getElementById('library-grid').getBoundingClientRect(),
          ticked = section => [...document.querySelectorAll(
            '#library-sections [data-section="' + section + '"] [aria-checked="true"]',
          )].map(item => item.dataset.value),
          count = (section, value) => document.querySelector(
            '#library-sections [data-section="' + section + '"] [data-value="' + value + '"] .library-choice-count',
          )?.textContent ?? null,
          chips = [...document.querySelectorAll('#library-sections [data-section="formats"] .library-chip')],
          empty = chips.find(chip => chip.classList.contains('is-empty'));
        return JSON.stringify({
          place: [panel.left - view.left, panel.width, view.bottom - panel.bottom, grid.left - panel.right]
            .map(Math.round),
          width: 216,
          radius: getComputedStyle(box).borderTopLeftRadius,
          ticked: ['kinds', 'opinions', 'formats', 'projects'].map(ticked),
          total: document.getElementById('library-total').textContent,
          reset: document.getElementById('library-reset').hidden,
          shown: ticked('projects').join() === 'all',
          images: count('kinds', 'image'),
          videos: count('kinds', 'video'),
          dislikes: count('opinions', 'dislike'),
          rows: new Set(chips.map(chip => Math.round(chip.getBoundingClientRect().top))).size,
          chips: chips.map(chip => chip.textContent).join(' '),
          pale: empty ? Number(getComputedStyle(empty).opacity) : null,
        });
      })()`,
      seePanel = async () => JSON.parse(await js(panelSeen)),
      // (0.6.830) AVIS has no « Tout »; (0.6.896) none of its three lines chosen.
      everything = [['all'], [], ['all'], ['all']].join('|');
    let panelTotal = '';
    await run(
      // (0.6.875, « Scope ») Against the edge of the window, down to its bottom: a line at its right, no margin around.
      'Archives : le panneau des filtres, au bord et jusqu’en bas, la planche à 32 px',
      () => js(`${sheet}.scrollTop = 0`).then(() => true),
      async () => {
        const seen = await seePanel(),
          wanted = [];
        panelTotal = seen.total;
        if (seen.place.join() !== `0,${seen.width},0,28`) wanted.push('sa place : ' + seen.place.join(', '));
        if (seen.radius !== '0px') wanted.push('ses coins : ' + seen.radius);
        if (seen.ticked.join('|') !== everything || !seen.reset)
          wanted.push('« Tout » partout : ' + JSON.stringify(seen));
        if (!/^\d+$/.test(seen.dislikes ?? '')) wanted.push('le nombre de « Je n’aime pas » : ' + seen.dislikes);
        if (seen.chips !== 'Tout 16:9 9:16 1:1 4:3 3:4 3:2 2:3 21:9' || seen.rows > 3)
          wanted.push('FORMAT : ' + seen.chips + ' sur ' + seen.rows + ' rangées');
        if (!(Math.abs(seen.pale - 0.4) < 0.01)) wanted.push('un format sans prise : opacité ' + seen.pale);
        for (const what of wanted) problems.push([step, 'état', what]);
        return wanted.length === 0;
      },
    );
    await run(
      'Archives : TYPE, Images seules, puis avec Vidéos, le nombre en haut suit',
      async () => {
        await click(lineOf('kinds', 'image'));
        const one = await seePanel();
        if (one.ticked[0].join() !== 'image' || one.total !== one.images + ' prises' || one.reset) return false;
        return click(lineOf('kinds', 'video'));
      },
      async () => {
        const seen = await seePanel();
        return (
          seen.ticked[0].join() === 'image,video' &&
          parseInt(seen.total, 10) === Number(seen.images) + Number(seen.videos) &&
          !seen.reset
        );
      },
      { within: 2000 },
    );
    await run(
      'Archives : TYPE, « Tout » revient quand il ne reste rien',
      async () => {
        await click(lineOf('kinds', 'image'));
        return click(lineOf('kinds', 'video'));
      },
      async () => {
        const seen = await seePanel();
        return seen.ticked.join('|') === everything && seen.total === panelTotal && seen.reset;
      },
      { within: 2000 },
    );
    await run(
      'Archives : « Tout remettre » remet tout (un projet, un format, une recherche)',
      async () => {
        await pickProject('inbox');
        await click(lineOf('formats', '1:1'));
        await js(`(() => {
          const field = document.getElementById('library-search');
          field.value = 'planche';
          field.dispatchEvent(new Event('input', { bubbles: true }));
          return true;
        })()`);
        const some = await seePanel();
        if (some.reset || some.shown) return false;
        return click('#library-reset');
      },
      async () => {
        const seen = await seePanel(),
          search = await js(`document.getElementById('library-search').value`);
        return seen.ticked.join('|') === everything && seen.reset && seen.shown && seen.total === panelTotal && !search;
      },
      { within: 2000 },
    );
    // (0.6.871, « ils sont pas centrés, c'est pixelisé ») The takes of the sheet on whole pixels at every width of the
    // page, each drawing in the middle of its button. (0.6.923: its number has no label any more to be in the middle of.)
    const offMiddle = `(() => {
      const tile = document.querySelector('#library-grid .library-tile:not(.is-bobine)'), wrong = [],
        mid = box => [box.left + box.width / 2, box.top + box.height / 2],
        off = (one, two) => Math.max(...mid(one).map((at, n) => Math.abs(at - mid(two)[n]))),
        at = tile.getBoundingClientRect();
      if (at.left % 1 || at.top % 1) wrong.push('la planche à ' + at.left + ', ' + at.top);
      for (const mark of tile.querySelectorAll('.library-marks > button')) {
        // (0.6.924) Folded, a mark is not seen: the pointer on the tile unfolds them (below).
        if (getComputedStyle(mark).opacity !== '1') wrong.push(mark.className + ' replié');
        const drawn = mark.querySelector('svg');
        if (off(mark.getBoundingClientRect(), drawn.getBoundingClientRect()) > 0.01) wrong.push(mark.className);
      }
      return innerWidth + ' px : ' + wrong.join(', ');
    })()`;
    await run(
      'Archives : boutons au milieu de leur case, la planche sur des pixels entiers',
      () => js(`${sheet}.scrollTop = 0`).then(() => true),
      async () => {
        const wrong = [];
        for (const width of [1101, 1366, 1537, 1919]) {
          await send('Emulation.setDeviceMetricsOverride', { width, height: 720, deviceScaleFactor: 1, mobile: false });
          await wait(250);
          // (0.6.924) The pointer on the tile, its marks unfolded (0.24 s), as they are seen.
          const spot = JSON.parse(
            await js(`(() => { const box = document.querySelector('#library-grid .library-tile:not(.is-bobine)').getBoundingClientRect();
              return JSON.stringify({ x: Math.round(box.left + box.width / 2), y: Math.round(box.top + box.height / 3) }); })()`),
          );
          await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: spot.x, y: spot.y });
          await pause(400);
          const seen = await js(offMiddle);
          if (!seen.endsWith(' : ')) wrong.push(seen);
        }
        await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 720, deviceScaleFactor: 1, mobile: false });
        await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 4, y: 4 });
        await wait(250);
        for (const what of wrong) problems.push([step, 'état', what]);
        return wrong.length === 0;
      },
      { within: 8000 },
    );
    // (21/12, les onglets en haut) The panel of the projects over the Archives: the same as elsewhere (they are no longer
    // chosen there: PROJETS of the filters). Under the folder, on the left edge of its case, 4 px under the bar, 420 px
    // wide; the default project first, neither renamed nor deleted; « / » before each conversation, three of them, then
    // « Voir les autres »; « Nouveau projet » at the foot; the search for conversations, the keyboard in it.
    await run(
      'Archives : le panneau des projets, sous le dossier, une colonne, le projet par défaut en tête',
      () => openPanel(),
      async () => {
        const seen = JSON.parse(
          await js(`(async () => {
            const box = document.querySelector('.projets');
            if (!box) return 'null';
            // (Once it has arrived: it slides a few pixels.)
            await Promise.all(box.getAnimations().map(one => one.finished.catch(() => {})));
            const at = box.getBoundingClientRect(), opener = document.getElementById('thread-pill').getBoundingClientRect(),
              bar = document.getElementById('window-bar').getBoundingClientRect(),
              heads = [...box.querySelectorAll('.projets-ligne.projet')],
              talks = [...box.querySelectorAll('.projets-ligne.une')];
            return JSON.stringify({
              // (23/12) Against the bar, 30 px before its icon: the form that joins them comes down inside it.
              under: Math.abs(at.top - bar.bottom) <= 0.5 && Math.abs(at.left - opener.left + 30) <= 0.5 && Math.round(at.width) === 420 &&
                at.bottom <= innerHeight - 8,
              first: heads[0]?.dataset.cle,
              bare: !heads[0]?.querySelector('.projets-gestes') && !!heads[0]?.querySelector('.projets-plus'),
              named: heads.slice(1).every(head => head.querySelector('.projets-gestes')),
              talks: talks.length,
              said: talks.every(row => row.querySelector('.projets-dans')?.textContent === '/' && row.querySelector('.coupe')?.textContent),
              three: [...box.querySelectorAll('.projets-groupe')].every(group => group.querySelectorAll('.une').length <= 4),
              search: box.querySelector('.champ input')?.placeholder,
              keyboard: document.activeElement === box.querySelector('.champ input'),
              foot: box.querySelector('.projets-nouveau')?.textContent.trim(),
            });
          })()`),
        );
        if (!seen) return false;
        const fine = seen.under && seen.first === 'p:inbox' && seen.bare && seen.named && seen.talks > 0 && seen.said && seen.three &&
          seen.search === 'Chercher une conversation' && seen.keyboard && seen.foot === 'Nouveau projet';
        if (!fine) problems.push([step, 'état', JSON.stringify(seen)]);
        await key('Escape', 'Escape', 27);
        return fine;
      },
      { within: 2000 },
    );
    // (21/12, Léo : « un début des conversations et 3 petits points ») PROJETS: under a project chosen, the start of
    // its conversations (three at most), then « … » that opens the window of all of them, its search; one pressed narrows
    // the sheet to its takes.
    await run(
      'Archives : sous un projet choisi, ses premières conversations, « … » et leur fenêtre',
      async () => {
        await pickProject('inbox');
        return until(() => js(`!!document.querySelector('#library-sections .library-talks.is-open .library-choice.is-talk')`), 3000);
      },
      async () => {
        const seen = JSON.parse(await js(`JSON.stringify((() => {
          const box = document.querySelector('#library-sections [data-section="projects"] .library-talks.is-open'),
            lines = [...(box?.querySelectorAll('.library-talks-lines > .library-choice.is-talk') ?? [])];
          return { lines: lines.length, more: !!box?.querySelector('.library-talks-more') };
        })())`));
        if (seen.lines !== 3 || !seen.more) {
          problems.push([step, 'état', JSON.stringify(seen)]);
          return false;
        }
        await click('#library-sections .library-talks.is-open .library-talks-more');
        const open = await until(() => js(`(() => { const win = document.querySelector('.library-talks-window');
          return Boolean(win?.matches(':popover-open') && win.querySelectorAll('.library-choice.is-talk').length > 3 &&
            win.querySelector('.library-find-words')); })()`), 2000);
        await key('Escape', 'Escape', 27);
        if (!open) return false;
        await click('#library-sections .library-talks.is-open .library-choice.is-talk');
        const total = (await seePanel()).total;
        return until(() => js(`document.querySelector('#library-sections .library-talks.is-open .library-choice.is-talk')?.getAttribute('aria-checked') === 'true'`), 2000).then(on => {
          if (!on) problems.push([step, 'état', 'la conversation pressée n’est pas choisie (' + total + ')']);
          return on;
        });
      },
      { within: 2000 },
    );
    await run(
      'Archives : Échap ferme le panneau de la barre, « Tout remettre » remet tout',
      async () => {
        await openPanel();
        await key('Escape', 'Escape', 27);
        const shut = await js(`!document.querySelector('.projets') && document.activeElement?.id === 'thread-pill'`);
        return shut && click('#library-reset');
      },
      async () => {
        const seen = await seePanel();
        return seen.ticked.join('|') === everything && seen.total === panelTotal && seen.reset;
      },
      { within: 2000 },
    );
    // (0.6.830, « on retire Tout », « il y a favori, j'aime et je n'aime pas ») AVIS: three lines, no « Tout ».
    // (0.6.896, Léo le 13/12 : « par défaut tout désélectionné ») A filter as the others: none chosen at first, every
    // take; one or two chosen, only the takes that have one of those marks; « Tout remettre » lets them go.
    const avisSeen = `(() => {
        const section = document.querySelector('#library-sections [data-section="opinions"]'),
          rows = [...section.querySelectorAll('[data-value]')],
          count = value =>
            Number(section.querySelector('[data-value="' + value + '"] .library-choice-count')?.textContent),
          tiles = [...document.querySelectorAll('#library-grid .library-tile:not(.is-bobine)')];
        return JSON.stringify({
          values: rows.map(row => row.dataset.value).join(),
          lit: rows.filter(row => row.getAttribute('aria-checked') === 'true').map(row => row.dataset.value).join(),
          names: rows.map(row => row.querySelector('.library-choice-name')?.textContent).join(' · '),
          counts: [count('favorite'), count('like'), count('dislike')],
          total: document.getElementById('library-total').textContent,
          reset: document.getElementById('library-reset').hidden,
          ids: tiles.map(tile => tile.dataset.id),
          marked: tiles.every(tile => ['star', 'like', 'dislike']
            .some(name => tile.querySelector('.library-' + name)?.getAttribute('aria-pressed') === 'true')),
          pale: tiles.filter(tile => tile.classList.contains('is-disliked')).map(tile => tile.dataset.id),
        });
      })()`,
      seeAvis = async () => JSON.parse(await js(avisSeen)),
      opinionsKept = async () => {
        const outputs = (await libraryRuns()).flatMap(item => item.outputs ?? []),
          many = test => outputs.filter(test).length;
        return {
          favorite: many(output => output.favorite === true),
          like: many(output => output.opinion === 'like'),
          dislike: many(output => output.opinion === 'dislike'),
          either: many(output => output.favorite === true || output.opinion === 'like'),
        };
      },
      takes = count => count + (count > 1 ? ' prises' : ' prise'),
      // The star of the first take of the sheet, « J'aime » of the second, « Je n'aime pas » of the third: pressed.
      pressThree = () =>
        ['star', 'like', 'dislike']
          .map((name, at) => `document.querySelector('${tileOf(firsts[at])} .library-${name}').click();`)
          .join(' ');
    let avis = null;
    await run(
      'Archives : AVIS, trois pastilles, aucune choisie, plus de « Tout », toutes les prises',
      () => js(`(async () => { ${sheet}.scrollTop = 0; await ${frames}; ${pressThree()} return true; })()`),
      async () => {
        avis = await opinionsKept();
        const seen = await seeAvis(),
          wanted = [];
        if (seen.counts.join() !== [avis.favorite, avis.like, avis.dislike].join()) return false;
        if (!avis.like || !avis.dislike) return false;
        if (seen.values !== 'favorite,like,dislike' || seen.lit !== '')
          wanted.push('ses lignes : ' + JSON.stringify(seen));
        if (seen.names !== 'Favoris · J’aime · Je n’aime pas') wanted.push('leurs noms : ' + seen.names);
        if (seen.total !== panelTotal || !seen.reset)
          wanted.push('tout n’est pas montré : ' + seen.total);
        if (!seen.pale.includes(firsts[2]) || !seen.ids.includes(firsts[2]))
          wanted.push('la prise « Je n’aime pas » : ' + seen.pale.join());
        for (const what of wanted) problems.push([step, 'état', what]);
        return wanted.length === 0;
      },
      { within: 4000 },
    );
    await run(
      'Archives : « Favoris » et « J’aime » choisies, seulement leurs prises',
      async () => {
        await click(lineOf('opinions', 'favorite'));
        return click(lineOf('opinions', 'like'));
      },
      async () => {
        const seen = await seeAvis(),
          wanted = [];
        if (seen.lit !== 'favorite,like') return false;
        if (seen.total !== takes(avis.either))
          wanted.push('le nombre en haut : ' + seen.total + ' pour ' + avis.either);
        if (!seen.marked || seen.ids.includes(firsts[2]) || !firsts.slice(0, 2).every(id => seen.ids.includes(id)))
          wanted.push('les prises montrées : ' + seen.ids.length);
        if (seen.reset) wanted.push('« Tout remettre » n’est pas proposé');
        for (const what of wanted) problems.push([step, 'état', what]);
        return wanted.length === 0;
      },
      { within: 2000 },
    );
    await run(
      'Archives : « Favoris » seule, uniquement les favoris',
      () => click(lineOf('opinions', 'like')),
      async () => {
        const seen = await seeAvis();
        return seen.lit === 'favorite' && seen.total === takes(avis.favorite) && seen.ids.includes(firsts[0]) && !seen.ids.includes(firsts[1]);
      }, { soon: true },
    );
    await run(
      'Archives : revenir par l’onglet ne garde aucun avis choisi ; « Tout remettre » n’en laisse aucun non plus',
      async () => {
        await click('#chat-open');
        await wait(300);
        await openArchives();
        await wait(300);
        if ((await seeAvis()).lit !== '') return false;
        await click(lineOf('opinions', 'favorite'));
        await wait(300);
        if ((await seeAvis()).lit !== 'favorite') return false;
        return click('#library-reset');
      },
      async () => {
        const seen = await seeAvis();
        return seen.lit === '' && seen.total === panelTotal && seen.reset;
      },
      { within: 2000 },
    );
    await run(
      'Archives : les avis retirés des trois prises',
      () => js(`(() => { ${pressThree()} return true; })()`),
      async () => {
        const kept = await opinionsKept();
        return kept.favorite === avis.favorite - 1 && kept.like === avis.like - 1 && kept.dislike === avis.dislike - 1;
      },
      { within: 4000 },
    );
    // (0.6.830, capture 30) The field of the search, clicked or reached by the keys: one outline, that of the whole
    // rounded field; the ring every field of the page draws for itself made a rectangle inside it.
    await run(
      'Archives : la recherche, un seul contour, celui du champ entier',
      () => clickAt('#library-search'),
      async () => {
        const seen = JSON.parse(
          await js(`(() => {
            const field = document.getElementById('library-search'), own = getComputedStyle(field),
              around = getComputedStyle(field.closest('.library-find'));
            return JSON.stringify({ focus: document.activeElement === field, ring: field.matches(':focus-visible'),
              inner: [own.outlineStyle, own.boxShadow, own.borderTopWidth].join(),
              outer: [around.outlineStyle, around.outlineWidth, around.borderTopLeftRadius].join() });
          })()`),
        );
        await js(`document.getElementById('library-search').blur()`);
        const wanted = [];
        if (!seen.focus || !seen.ring) return false;
        if (seen.inner !== 'none,none,0px') wanted.push('un contour dans le champ : ' + seen.inner);
        // (0.6.875) The one radius of the page, 2 px.
        if (!seen.outer.startsWith('none,')) wanted.push('un gros contour autour du champ : ' + seen.outer);
        for (const what of wanted) problems.push([step, 'état', what]);
        return wanted.length === 0;
      },
    );
    await run(
      'Archives : une prise ouverte montre sa miniature tout de suite, son original ensuite',
      async () => {
        const first = JSON.parse(
          await js(`(() => {
            const pick = [...document.querySelectorAll('#library-grid .library-tile[data-media="image"] .library-pick')]
              .find(item => item.querySelector('img.is-shown'));
            if (!pick) return 'null';
            pick.click();
            const still = document.querySelector('.take-card.is-here .take-card-still');
            return JSON.stringify({
              still: Boolean(still && !still.hidden),
              url: still?.getAttribute('src') ?? '',
              hidden: document.getElementById('original-image').hidden,
            });
          })()`),
        );
        if (!first) return false;
        const wanted = [];
        if (!first.still || !/\/media\/thumbs\//.test(first.url))
          wanted.push('pas de miniature à l’ouverture : ' + JSON.stringify(first));
        if (!first.hidden) wanted.push('l’original montré avant d’être lu');
        for (const what of wanted) problems.push([step, 'état', what]);
        return wanted.length === 0;
      },
      () =>
        js(`(() => {
          const image = document.getElementById('original-image');
          return !image.hidden && image.src.startsWith('blob:') && image.complete && image.naturalWidth > 0
            && !image.classList.contains('is-coming') && getComputedStyle(image).opacity === '1';
        })()`),
      { within: 4000 },
    );
    // (0.6.913) Its conversation has 400 takes: nine squares in its fil (seven sharp, one blurred each side), the one
    // shown in the middle of them, thirteen takes further; the small line under it.
    await run(
      'Fenêtre d’une prise : 400 prises, neuf carrés dans le fil, la prise montrée au milieu',
      async () => {
        await js(`document.getElementById('original-dialog').focus()`);
        for (let n = 0; n < 13; n++) await press('ArrowRight', 'ArrowRight', 39);
        await wait(600);
      },
      () =>
        js(`(() => {
          const squares = [...document.querySelectorAll('#media-fil-takes .media-fil-take')],
            shown = squares.findIndex(square => square.classList.contains('is-shown')),
            blurred = squares.filter(square => square.classList.contains('is-blurred')).length;
          if (squares.length !== 9 || shown !== 4 || blurred !== 2) return false;
          const own = squares[4].getBoundingClientRect(), line = document.getElementById('media-fil-line').getBoundingClientRect();
          return Math.abs(own.left + own.width / 2 - (line.left + line.width / 2)) <= 1 && line.top > own.bottom;
        })()`),
      { within: 3000 },
    );
    await run('Échap (prise de la planche)', () => key('Escape', 'Escape', 27), noDialog, { soon: true });
    // (0.6.906, Léo le 13/12 : « vas-y, virtualise ») The Prises of the Studio with the takes of the planche: only the
    // rows near the screen are in the page, the room of the others kept (the block scrolls as far as before); scrolled
    // to their middle, the takes there are drawn, two to a row, from the top of the block to its foot.
    // The planche is in « Default project »: put in hand for this step, the project of the steps before back after it.
    let takesSeen = '';
    const TILE = `document.querySelector('#bobine-view .montage-grid .montage-take')`,
      inHand = () => js(`document.getElementById('thread-project-name')?.textContent.trim() ?? ''`),
      project = async name => {
        if ((await inHand()) === name) return true;
        // (21/12) The « + » of the project in the panel: a new conversation there.
        if (!(await newTalkIn(name))) return false;
        if (!(await until(async () => (await inHand()) === name, 4000))) return false;
        // (A project chosen may open its Chat. Just opened, the block has no size yet: until a tile has one.)
        if (!(await js(`document.body.dataset.view === 'studio'`))) await click('#studio-open');
        return until(() => js(`${TILE}?.getBoundingClientRect().width > 0`), 4000);
      };
    await click('#studio-open');
    await until(() => js(`document.body.dataset.view === 'studio'`), 3000);
    const before = await inHand();
    await run(
      'Prises du Studio : des centaines de prises, seules les rangées proches dans la page',
      async () => {
        return project('Default project');
      },
      async () => {
        // (The block is drawn again once the takes of the project are read, at its top: scrolled to its middle as often
        // as it takes, then looked at two pictures later.)
        const found = await js(`(async () => {
          const grid = document.querySelector('#bobine-view .montage-grid'), view = grid.getBoundingClientRect();
          if (grid.scrollTop < grid.clientHeight) {
            grid.scrollTop = Math.round((grid.scrollHeight - grid.clientHeight) / 2);
            await ${frames};
          }
          if (!grid.isConnected) return 'redessiné';
          const tiles = [...grid.querySelectorAll('.library-sheet > .montage-take')],
            seen = tiles.map(tile => tile.getBoundingClientRect()).filter(box => box.bottom > view.top + 1 && box.top < view.bottom - 1),
            // (22/12) Une planche-contact : deux colonnes, chaque prise à son format.
            rows = new Map();
          for (const box of seen) rows.set(Math.round(box.left), (rows.get(Math.round(box.left)) ?? 0) + 1);
          const ok = grid.scrollHeight > grid.clientHeight * 10 && grid.scrollTop > grid.clientHeight * 4
            && tiles.length < 80 && seen.length >= 6 && rows.size === 2
            // (A gap of 8 px between two rows may be what stands at an edge of the block.)
            && Math.min(...seen.map(box => box.top)) <= view.top + 10 && Math.max(...seen.map(box => box.bottom)) >= view.bottom - 10;
          return ok || JSON.stringify({ haut: Math.round(grid.scrollTop), tout: grid.scrollHeight, vu: grid.clientHeight, tuiles: tiles.length, visibles: seen.length, rangs: [...rows.values()].join(' ') });
        })()`);
        takesSeen = found;
        return found === true;
      },
      { within: 5000 },
    );
    // (What it found, said once when it does not hold.)
    if (takesSeen !== true) problems.push([step, 'état', 'les Prises : ' + takesSeen]);
    await run('Prises, dessin Image devant le numéro', async () => true, async () => {
      const tiles = JSON.parse(await js(kindsSeen('#bobine-view .montage-grid .montage-take[data-media="image"]:not([data-cast])')));
      return tiles.length > 0 && tiles.every(tile => tile.kind === '' || tile.kind === '#k-cree');
    }, { within: 2000 });
    // (0.6.909, Léo le 13/12 : « ça décale tous les icônes à droite… pendant l'animation », « pas aligné avec le début
    // à gauche de la prise ») « Chercher une prise » opens towards the left: at each picture of its opening the two
    // tools at its right are where they were, the takes too; open, its left edge is that of the takes.
    // (The step before ends as soon as its takes are drawn, the page still settling: looked at once the top of the takes
    // has not moved for ten pictures.)
    let seekSeen = '';
    await run(
      'Prises du Studio : la recherche s’ouvre sans rien décaler, son bord gauche est celui des prises (0.6.909)',
      async () => {
        seekSeen = await js(`new Promise(async done => {
          const edge = (at, side) => Math.round(document.querySelector('#bobine-view ' + at).getBoundingClientRect()[side] * 10) / 10,
            now = () => [edge('.montage-archives', 'left'), edge('.montage-seek', 'left'), edge('.montage-grid', 'top')].join('/');
          for (let same = 0, last = now(), since = performance.now(); same < 10 && performance.now() - since < 3000; ) {
            await new Promise(requestAnimationFrame);
            same = now() === last ? same + 1 : 0;
            last = now();
          }
          const before = now(), seen = new Set(), began = performance.now();
          document.querySelector('#bobine-view .montage-seek').click();
          (function next() {
            seen.add(now());
            if (performance.now() - began < 400) return requestAnimationFrame(next);
            const wide = document.querySelector('#bobine-view .montage-search').getBoundingClientRect(), 
              // (23/12) The left edge of the takes: in the middle of hundreds, the first one in the page may be of the right column.
              tile = { left: Math.min(...[...document.querySelectorAll('#bobine-view .montage-grid .montage-take')].map(take => take.getBoundingClientRect().left)) };
            done(seen.size === 1 && seen.has(before) && wide.width > 120 && Math.abs(wide.left - tile.left) <= 0.5 ? '' :
              'avant ' + before + ', pendant ' + [...seen].join(' ; ') + ', recherche à ' + Math.round(wide.left * 10) / 10 + ' sur ' + Math.round(wide.width) + ' px, prises à ' + Math.round(tile.left * 10) / 10);
          })();
        })`);
        // (Closed again, as the steps after expect the head.)
        await click('#bobine-view .montage-seek');
        return true;
      },
      () => seekSeen === '',
    );
    if (seekSeen) problems.push([step, 'état', 'la recherche : ' + seekSeen]);
    // (0.6.910, Léo le 14/12 : zoomée, « le style, il est différent », et son « + » cerné de blanc) The timeline zoomed
    // by a click of the mouse on « + », then Ctrl held (Ctrl + molette, which the browser takes for the keyboard): the
    // button keeps the focus without a ring, and the column of the tracks, which stays at the left over the takes, has
    // the ground of the page (it had two greys of before Scope).
    let zoomedSeen = '';
    await run(
      'Piste zoomée : la colonne des pistes garde le fond de la page, le « + » cliqué n’est pas cerné (0.6.910)',
      async () => {
        const tapped = await tap('#bobine-view .bobine-zoom-button[aria-label^="Voir de plus près"]');
        await until(() => js(`document.querySelector('#bobine-view .bobine-reel')?.dataset.zoomed === 'true'`), 2000);
        await key('Control', 'ControlLeft', 17);
        zoomedSeen = await js(`(() => {
          const on = document.activeElement, ground = getComputedStyle(document.documentElement).backgroundColor,
            column = [...document.querySelectorAll('#bobine-view .montage-track-name')].map(part => getComputedStyle(part).backgroundColor);
          return document.querySelector('#bobine-view .bobine-reel')?.dataset.zoomed === 'true' && on?.classList.contains('bobine-zoom-button')
            && getComputedStyle(on).outlineStyle === 'none' && column.length >= 2 && column.every(colour => colour === ground)
            ? '' : JSON.stringify({ tapé: ${JSON.stringify(tapped)}, focus: on?.className, cerne: on && getComputedStyle(on).outlineStyle, fond: ground, colonne: column });
        })()`);
        // (22/12) La glissière tout à gauche : toute la bobine.
        await js(`(() => { const range = document.querySelector('#bobine-view .bobine-zoom-range'); range.value = 0; range.dispatchEvent(new Event('input', { bubbles: true })); })()`);
        return true;
      },
      () => zoomedSeen === '',
    );
    if (zoomedSeen) problems.push([step, 'état', 'la piste zoomée : ' + zoomedSeen]);
    // (Léo, 22/12) « Archives du projet », à la tête des Prises : les Archives sur ce seul projet, sa ligne signalée, la
    // colonne des filtres dépliée ; là, un clic à côté d’une prise ouverte la ferme ; puis l’onglet ouvre tout.
    const FILTERS_SEEN = `(() => ({ view: document.body.dataset.view, unfolded: !('folded' in document.getElementById('library-filters').dataset),
      projects: [...document.querySelectorAll('#library-sections [data-section="projects"] [data-value]:not([data-value="all"])[aria-checked="true"]')].map(line => line.dataset.value),
      others: [...document.querySelectorAll('#library-sections [data-section]:not([data-section="projects"]) [data-value]:not([data-value="all"])[aria-checked="true"]')].length,
      lit: [...document.querySelectorAll('#library-sections .is-signale')].map(line => line.dataset.value), words: document.getElementById('library-search').value }))()`;
    const foldedBefore = await js(`'folded' in document.getElementById('library-filters').dataset`);
    let fromStudio = null;
    await run(
      'Studio : « Archives du projet » ouvre les Archives sur ce seul projet, sa ligne signalée, la colonne dépliée (22/12)',
      async () => click('#bobine-view .montage-archives'),
      async () => {
        const seen = await js(FILTERS_SEEN);
        // (La ligne n'est signalée qu'un moment : le premier qui la voit est gardé.)
        if (seen.lit.length) fromStudio = seen;
        return Boolean(fromStudio) && fromStudio.view === 'library' && fromStudio.unfolded && fromStudio.projects.length === 1
          && fromStudio.lit.join() === fromStudio.projects.join() && !fromStudio.others && !fromStudio.words;
      },
      { within: 5000 },
    );
    if (!fromStudio) problems.push([step, 'état', 'aucune ligne signalée : ' + JSON.stringify(await js(FILTERS_SEEN))]);
    await run(
      'Une prise ouverte : un clic dans le vide de sa bande la ferme (22/12)',
      async () => {
        if (!(await click('#library-grid .library-tile .library-pick'))) return false;
        if (!(await until(() => js(`document.getElementById('original-dialog').open`), 3000))) return false;
        await wait(600);
        const at = await js(`(() => { const bar = document.getElementById('media-take-actions').getBoundingClientRect(); return { x: bar.left + 220, y: bar.top + bar.height / 2 }; })()`);
        for (const type of ['mousePressed', 'mouseReleased'])
          await send('Input.dispatchMouseEvent', { type, ...at, button: 'left', clickCount: 1 });
        return true;
      },
      () => js(`!document.getElementById('original-dialog').open`),
      { within: 2000 },
    );
    // (L'onglet depuis là ramène au Studio ; pressé de nouveau, il ouvre tout.)
    await click('#library-open');
    await until(() => js(`document.body.dataset.view === 'studio'`), 3000);
    await run(
      'L’onglet « Archives » ouvre tout, sans aucun filtre, la colonne comme elle était laissée (22/12)',
      async () => click('#library-open'),
      async () => {
        const seen = await js(FILTERS_SEEN);
        return seen.view === 'library' && !seen.projects.length && !seen.others && !seen.words && !seen.lit.length && seen.unfolded !== foldedBefore;
      },
      { within: 5000 },
    );
    // The page as the steps after expect it: the project it had, in the Archives.
    await project(before);
    await openArchives();
    await until(() => js(`document.body.dataset.view === 'library'`), 3000);
  }
  /**
   * (0.6.900) How many elements the browser styles again while `action` goes: its own count (UpdateLayoutTree), read
   * in a trace of it.
   */
  async function styledBy(action) {
    traced = [];
    const over = new Promise(resolve => (tracedOver = resolve));
    await send('Tracing.start', { transferMode: 'ReportEvents', traceConfig: { includedCategories: ['devtools.timeline'] } });
    await action();
    await send('Tracing.end');
    await over;
    const count = traced.reduce((sum, event) => sum + (event.name === 'UpdateLayoutTree' ? (event.args?.elementCount ?? 0) : 0), 0);
    traced = tracedOver = null;
    return count;
  }
  /**
   * (0.6.900, « l'interface laguait énormément quand on avait beaucoup de prises ») A small change of the page has a
   * handful of elements styled again, never all of them. A `:has()` on the body or on the page (`.workspace`) followed
   * by something it holds did the latter: an element shown or hidden anywhere, a text written, and the style of every
   * element was computed again (16 000 of them with 400 takes in the Studio, 95 ms each time: the take drawn on the
   * track of the Bobine followed the hand at ten images a second). Eighteen such changes, where the page holds its
   * windows and its bubble, where it holds its views and in the sheet of the Archives: together they style fewer
   * elements than a quarter of the page (all of it eighteen times, before). (0.6.901) Each is put in before its
   * brothers: a rule written `> * + *` had everything their parent holds styled again when a child came or left.
   */
  async function styleReach() {
    let elements = 0,
      styled = 0;
    await run(
      'Style : un élément montré, caché ou écrit ne fait pas recalculer toute la page',
      async () => {
        elements = await js(`document.getElementsByTagName('*').length`);
        // (Le compte prend aussi ce que la page anime pendant la mesure, plus long sous charge : la plus basse de trois.)
        const changes = () =>
          js(`(() => {
            const flush = () => document.body.offsetWidth;
            flush();
            for (const host of [document.body, document.querySelector('.workspace'), document.querySelector('#library-view > .library-creations')]) {
              const probe = document.createElement('span');
              host.prepend(probe);
              flush();
              for (const change of [() => (probe.hidden = true), () => (probe.hidden = false), () => (probe.textContent = 'x'), () => (probe.textContent = '')]) {
                change();
                flush();
              }
              probe.remove();
              flush();
            }
            window.__restingForget?.();
          })()`);
        for (let essai = 0; essai < 3 && !(styled > 0 && styled < elements / 4); essai++) styled = await styledBy(changes);
      },
      () => {
        if (elements > 2000 && styled > 0 && styled < elements / 4) return true;
        problems.push([step, 'état', `${styled} éléments restylés par dix-huit petits changements, dans une page de ${elements}`]);
        return false;
      },
    );
  }
  /**
   * (0.6.610) The panel of a take with many pieces: a take made from a start image, an end image and five subjects,
   * with a LoRA of a very long name, opened from the Archives at four sizes of the window. Nothing goes past the side
   * of its panel, which scrolls down only; the subjects are small pictures with their number that go to the line; the
   * long name is cut by « … », whole in its bubble. The pictures are drawn by the page (nothing of the user's); the
   * take is the clip of the steps of the clips when the browser recorded one, else an image.
   */
  async function mediaPieces() {
    const picture = await js(`(() => {
      const canvas = Object.assign(document.createElement('canvas'), { width: 64, height: 64 }),
        context = canvas.getContext('2d');
      context.fillStyle = '#3d5a6b';
      context.fillRect(0, 0, 64, 64);
      context.fillStyle = '#e2b866';
      context.fillRect(16, 16, 32, 32);
      return canvas.toDataURL('image/png').split(',')[1] || null;
    })()`).catch(() => null);
    if (!picture) return void console.log('Pièces d’une prise sautées : ce navigateur ne dessine pas d’image.');
    const conversation = randomUUID(),
      pieces = Array.from({ length: 7 }, () => randomUUID()),
      shown = randomUUID(),
      clip = existsSync(join(data, 'output', 'video', 'verification-tall.webm')),
      at = Date.now() + 60000,
      lora = 'un-nom-de-lora-vraiment-tres-long-pour-voir-si-le-panneau-de-la-prise-deborde-encore.safetensors',
      file = (filename, subfolder) => ({ filename, subfolder, type: 'output' }),
      // (Mesurée une fois redessinée : la fenêtre se replace à l'image qui suit le changement de taille.)
      screen = async (width, height) => {
        await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
        await js(`new Promise(suite => requestAnimationFrame(() => requestAnimationFrame(() => suite(true))))`);
      };
    await mkdir(join(data, 'output', 'image'), { recursive: true });
    await writeFile(join(data, 'output', 'image', 'verification-piece.png'), Buffer.from(picture, 'base64'));
    for (const [n, id] of pieces.entries())
      await putTake({
        id,
        conversationId: conversation,
        provider: 'native',
        mediaType: 'image',
        workflowId: 'verification',
        workflowName: 'Vérification',
        prompt: 'Pièce ' + (n + 1),
        parameters: { width: 64, height: 64 },
        createdAt: new Date(at - (10 - n) * 1000).toISOString(),
        outputs: [{ source: file('verification-piece.png', 'image'), take: 501 + n, width: 64, height: 64 }],
      });
    const roles = ['start_image', 'end_image', 'msr_image', 'msr_image', 'msr_image', 'msr_image', 'msr_image'];
    await putTake({
      id: shown,
      conversationId: conversation,
      provider: 'native',
      ...(clip ? { mediaType: 'video' } : {}),
      workflowId: 'verification',
      workflowName: 'Vérification d’un nom de modèle beaucoup trop long pour tenir sur la ligne du panneau',
      prompt: 'Une prise faite de sept pièces',
      parameters: {
        seed: 7,
        width: 432,
        height: 768,
        ...(clip ? { frames: 12, fps: 12 } : {}),
        references: pieces.map((id, n) => ({ role: roles[n], output_id: id })),
        styles: [{ name: lora, strength: 0.8 }],
      },
      createdAt: new Date(at).toISOString(),
      outputs: [
        clip
          ? { source: file('verification-tall.webm', 'video'), take: 508, width: 432, height: 768 }
          : { source: file('verification-piece.png', 'image'), take: 508, width: 64, height: 64 },
      ],
    });
    await takeIn();
    const { token } = await (await fetch(app.url + '/api/bootstrap?brief=1')).json(),
      saved = await fetch(app.url + '/api/history/save', {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: conversation, messages: [{ role: 'user', content: 'Une prise de sept pièces' }] }),
      });
    if (!saved.ok) throw new Error(`history/save : ${saved.status} ${await saved.text()}`);
    // (0.6.611) Its panel as the screen shows it: what goes past its side, what its body scrolls sideways, its pieces
    // (« Vient de ») and their lines, the long name of its LoRA under « Plus de détails », the long name of its model.
    const panel = `(() => {
      const panel = document.querySelector('#original-dialog[open] .media-panel'),
        body = panel?.querySelector('.media-panel-body');
      if (!panel || !body) return null;
      const box = panel.getBoundingClientRect(), out = [];
      for (const element of panel.querySelectorAll('*')) {
        const rect = element.getBoundingClientRect();
        if (rect.width && (rect.right > box.right + 0.5 || rect.left < box.left - 0.5))
          out.push((element.getAttribute('class') || element.tagName) + ' ' + Math.round(rect.right - box.right));
      }
      // (0.6.915) What it comes from, at the left of its chain, one under the other.
      const chips = [...panel.querySelectorAll('#media-lineage .media-chain-column:first-child .media-chain-item')],
        subjects = chips.filter(chip => chip.querySelector('.media-chain-role')?.textContent === 'Sujet'),
        lines = new Set(subjects.map(chip => Math.round(chip.getBoundingClientRect().top))).size,
        named = panel.querySelector('#media-more-list dd.media-lines > span'),
        model = panel.querySelector('#media-metadata .media-tile-value > span');
      // (0.6.920) Their bubble comes as the pointer comes on them, when they are cut (help-tips.mjs, wholeWhenCut).
      for (const element of [named, model?.parentNode]) element?.dispatchEvent(new PointerEvent('pointerover', { bubbles: true }));
      return JSON.stringify({
        sideways: body.scrollWidth - body.clientWidth,
        out: out.slice(0, 4),
        chips: chips.length,
        drawn: chips.filter(chip => chip.querySelector('img')?.naturalWidth > 0 && !chip.disabled).length,
        subjects: subjects.length,
        lines,
        cut: named ? named.scrollWidth > named.clientWidth : null,
        tip: named?.dataset.tip || named?.getAttribute('title') || '',
        modelCut: model ? model.scrollWidth > model.clientWidth && Boolean(model.parentNode.dataset.tip || model.parentNode.title) : null,
      });
    })()`;
    // Where the box (the card of the middle), the panel, the bar under the box and (0.6.914) the opinions under the bar
    // are on the screen (0.6.912).
    const geometry = `(() => {
      const at = selector => {
        const box = document.querySelector(selector)?.getBoundingClientRect();
        return box ? { left: box.left, top: box.top, right: box.right, bottom: box.bottom, width: box.width,
          height: box.height } : null;
      };
      return JSON.stringify({
        scene: at('.take-card.is-here'), panel: at('#media-panel'), bar: at('#media-take-actions'),
        foot: at('#media-opinions'), zone: at('#media-zone'), middle: at('#media-bar-middle'), download: at('#media-download'),
        // (0.6.918) The window never scrolled: its box of everything at its left edge.
        scrolled: Math.round(document.getElementById('media-box').getBoundingClientRect().left),
        sides: document.querySelectorAll('.take-card.is-side').length,
        fil: document.querySelectorAll('#media-fil-takes .media-fil-take').length,
        // (0.6.612) The buttons of the bar of the actions: where each is, its name.
        actions: [...document.querySelectorAll('#media-take-actions [data-action]')].map(button => {
          const box = button.getBoundingClientRect();
          return { name: button.querySelector('.media-action-name')?.textContent || '', left: box.left,
            right: box.right, height: box.height, edge: button.classList.contains('media-edge') };
        }),
        shown: document.querySelector('#media-fil-takes .media-fil-take.is-shown')?.getAttribute('aria-label') || '',
        take: document.querySelector('.take-card.is-here .take-card-number')?.textContent ?? '', width: innerWidth, height: innerHeight,
        page: document.documentElement.scrollWidth > innerWidth + 1 ||
          document.documentElement.scrollHeight > innerHeight + 1,
      });
    })()`;
    /**
     * What is wrong in the places read by `geometry` for a page of `width` × `height`, the panel open (0.6.912,
     * take-scene.mjs): the box of 1180 × 720 at the scale the room under the bar of 40 px leaves it (the fil, the bar
     * and the opinion around it; the panel of 368 px beside it), gone 194 px to the left; the panel at 20 px of it, of
     * its height; the bar under it, of its width; no take beside it.
     */
    const misplaced = (read, width, height) => {
      const scale = Math.max(0.35, Math.min(1, (height - 40 - 248) / 720, (width - 420) / 1180)),
        near = (value, wanted) => Math.abs(value - wanted) <= 1.5,
        wanted = [];
      if (!read.scene || !read.panel) return ['pas de fenêtre'];
      if (!near(read.scene.width, 1180 * scale) || !near(read.scene.height, 720 * scale))
        wanted.push(`la boîte mesure ${read.scene.width} × ${read.scene.height}`);
      if (!near(read.scene.left, (width - 1180 * scale) / 2 - 194)) wanted.push('la boîte n’est pas allée à gauche');
      if (!near(read.panel.width, 368) || !near(read.panel.height, read.scene.height) || !near(read.panel.top, read.scene.top))
        wanted.push(`le panneau mesure ${read.panel.width} × ${read.panel.height}, pas la hauteur de la boîte`);
      if (!near(read.panel.left - read.scene.right, 20)) wanted.push('pas 20 px entre la boîte et le panneau');
      // (Maquette « l-prise ») A band across the whole foot of the page, under the box and the panel.
      if (!near(read.bar.left, 0) || !near(read.bar.width, width) || !near(read.bar.bottom, height) || read.bar.top < read.scene.bottom - 1)
        wanted.push(`la bande des actions n’est pas au pied de la page : ${JSON.stringify(read.bar)}`);
      if (read.sides) wanted.push('une prise voisine se voit, le panneau ouvert');
      if (read.scrolled !== 0) wanted.push('la fenêtre a défilé de ' + -read.scrolled + ' px');
      // (0.6.914) Each action in the bar, 40 px high; (maquette « l-prise ») Refaire, « Ouvrir dans le Studio » and
      // Télécharger at its right, to its end (Moodix AI rises above the bar), the middle in the middle; the star and the
      // opinions at its left. In the keys as they are seen: Refaire and the Studio after the actions of the middle.
      for (const action of read.actions ?? []) {
        if (action.left < read.bar.left - 0.5 || action.right > read.bar.right + 0.5)
          wanted.push(`« ${action.name} » sort de la barre des actions`);
        if (!near(action.height, 40)) wanted.push(`« ${action.name} » mesure ${action.height} px de haut`);
      }
      const [again, atStudio] = read.actions?.slice(-2) ?? [];
      if (!again?.edge || again.name !== 'Refaire' || !atStudio?.edge || atStudio.name !== 'Ouvrir dans le Studio')
        wanted.push('« Refaire » et « Ouvrir dans le Studio » ne sont pas les derniers des actions, à droite');
      else if (again.right > atStudio.left + 0.5 || !read.download || atStudio.right > read.download.left + 0.5)
        wanted.push('« Refaire », « Ouvrir dans le Studio » et « Télécharger » ne se suivent pas');
      if (!read.download || !near(read.bar.right - 24, read.download.right)) wanted.push('« Télécharger » n’est pas au bout de la bande');
      if (!read.middle || !near(read.middle.left + read.middle.width / 2, read.bar.left + read.bar.width / 2))
        wanted.push('le milieu de la barre n’est pas au milieu');
      if (!read.foot || !near(read.foot.left, 24) || read.foot.top < read.bar.top - 0.5 || read.foot.top + read.foot.height > read.bar.bottom + 0.5)
        wanted.push(`l’avis n’est pas à gauche de la bande : ${JSON.stringify(read.foot)}`);
      const boxes = { boîte: read.scene, panneau: read.panel, barre: read.bar, avis: read.foot };
      for (const [name, box] of Object.entries(boxes))
        if (box.left < -0.5 || box.top < 52 - 0.5 || box.right > width + 0.5 || box.bottom > height + 0.5)
          wanted.push(name + ' sort de la page ou passe sous la barre');
      if (read.page) wanted.push('la page défile');
      return wanted;
    };
    await run(
      'Prise de sept pièces : ouverte depuis les Archives',
      async () => {
        await screen(1280, 720);
        await wait(200);
        if (!(await openArchives())) return false;
        await wait(300);
        await click('#library-reset:not([hidden])');
        // The newest take of all: at the top of the sheet, once it is laid out there.
        await js(`document.querySelector('#library-view > .library-creations').scrollTop = 0`);
        const tile = `#library-grid .library-tile[data-id="${shown}"] .library-pick`;
        if (!(await until(() => js(`Boolean(document.querySelector(${JSON.stringify(tile)}))`), 3000))) return false;
        if (!(await click(tile))) return false;
        // (0.6.912) The panel hidden at first; Infos, the button of the card, opens it.
        if (!(await until(() => js(`document.getElementById('media-panel').inert === true`), 3000))) return false;
        return tap('.take-card.is-here .take-card-infos');
      },
      () =>
        js(`document.getElementById('original-dialog').open && document.getElementById('media-panel').classList.contains('is-open') &&
          !document.getElementById('media-panel').inert &&
          document.querySelector('.take-card.is-here .take-card-infos').getAttribute('aria-pressed') === 'true'`),
      { within: 3000 },
    );
    // (0.6.612) The bar under it: each action its icon and its name, (maquette « l-prise ») Refaire at its right; this take, made
    // before the record of its settings, says why it cannot be made again (greyed, still reached by the keys).
    await run('Fenêtre d’une prise : la barre des actions, chacune son nom', async () => true, async () => {
      const read = JSON.parse(
          (await js(`JSON.stringify([...document.querySelectorAll('#media-take-actions [data-action]')].map(button => ({
            name: button.querySelector('.media-action-name')?.textContent || '',
            title: button.dataset.tip || button.getAttribute('title') || '',
            greyed: button.getAttribute('aria-disabled'), disabled: button.disabled,
            icon: Boolean(button.querySelector('.media-action-mark svg')) })))`)) || '[]',
        ),
        names = read.map(item => item.name).join(' · '),
        wanted = [];
      const rows = [
        'Prolonger · Changer d’angle · Upscale · Interpoler · Refaire · Ouvrir dans le Studio',
        'Changer d’angle · Upscale · Animer · Personnage · Lieu · Refaire · Ouvrir dans le Studio',
      ];
      if (!rows.includes(names)) wanted.push('les actions : ' + names);
      if (read.some(item => !item.icon || !item.title.startsWith(item.name) || item.disabled))
        wanted.push('une action sans icône, sans son nom dans sa bulle, ou hors d’atteinte du clavier');
      const again = read.find(item => item.name === 'Refaire');
      if (again?.greyed !== 'true' || !again.title.endsWith('ses réglages n’ont pas tous été gardés.'))
        wanted.push('« Refaire » d’une prise sans ses réglages : ' + JSON.stringify(again));
      for (const what of wanted) problems.push([step, 'état', what]);
      return wanted.length === 0;
    });
    // « Plus de détails », opened once: it stays open from one take to the next. (0.6.919) Unrolled at its height, and
    // nothing of the panel narrower for it (its scrollbar has its room kept).
    await run('Fenêtre d’une prise : « Plus de détails » s’ouvre', async () => {
      await js(`window.__moodixRow = document.getElementById('media-prompt-row').getBoundingClientRect().width`);
      return click('#media-more-toggle');
    }, () =>
      js(`(() => {
        const list = document.getElementById('media-more-list');
        return document.getElementById('media-more-toggle').getAttribute('aria-expanded') === 'true' &&
          getComputedStyle(list).visibility === 'visible' && Math.abs(list.getBoundingClientRect().height - list.scrollHeight) < 1 &&
          list.scrollHeight > 0 &&
          document.getElementById('media-prompt-row').getBoundingClientRect().width === window.__moodixRow;
      })()`), { within: 1500 });
    for (const [width, height] of [[1280, 720], [1168, 788], [1440, 900], [1912, 948]])
      await run(
        `Prise de sept pièces : rien ne dépasse du panneau, tout à sa place (${width} × ${height})`,
        () => screen(width, height),
        async () => {
          // (Its pictures once they are read.)
          const whole = seen => (seen && JSON.parse(seen).drawn === 7 ? seen : false),
            read = JSON.parse((await until(() => js(panel).then(whole), 3000)) || (await js(panel)) || 'null'),
            places = JSON.parse((await js(geometry)) || 'null'),
            wanted = places ? misplaced(places, width, height) : ['pas de fenêtre'];
          if (!read) wanted.push('pas de panneau');
          else {
            if (read.sideways > 0) wanted.push('le panneau défile de côté : ' + read.sideways + ' px');
            if (read.out.length) wanted.push('dépasse du panneau : ' + read.out.join(', '));
            if (read.chips !== 7 || read.drawn !== 7) wanted.push(`pièces : ${read.drawn} dessinées sur ${read.chips}`);
            if (read.subjects !== 5 || read.lines < 2)
              wanted.push(`les cinq sujets ne vont pas à la ligne (${read.lines} ligne)`);
            if (read.cut !== true) wanted.push('le nom du LoRA n’est pas coupé');
            if (!read.tip.startsWith('un-nom-de-lora-vraiment-tres-long'))
              wanted.push('le nom entier du LoRA manque à sa bulle');
            if (read.modelCut !== true) wanted.push('le nom du modèle n’est pas coupé, ou sa bulle manque');
          }
          for (const what of wanted) problems.push([step, 'état', what]);
          return wanted.length === 0;
        },
      );
    // From one take to the next with → and ←: the scene, the panel and the arrows do not move; the bars of the
    // conversation (eight takes) share the row, the take shown lit.
    await screen(1440, 900);
    let first = null;
    await run('Fenêtre d’une prise : → ne déplace rien', async () => {
      first = JSON.parse(await js(geometry));
      await js(`document.getElementById('original-dialog').focus()`);
      return press('ArrowRight', 'ArrowRight', 39);
    }, async () => {
      const after = JSON.parse(await js(geometry)),
        wanted = [];
      if (after.take === first.take) wanted.push('→ n’a pas changé de prise : ' + after.take);
      for (const part of ['scene', 'panel', 'zone', 'bar', 'foot'])
        if (JSON.stringify(after[part]) !== JSON.stringify(first[part]))
          wanted.push(`${part} a bougé : ${JSON.stringify(first[part])}, puis ${JSON.stringify(after[part])}`);
      if (after.fil !== 8) wanted.push(after.fil + ' carrés dans le fil pour 8 prises');
      if (after.shown !== 'Prise ' + after.take) wanted.push('le carré de la prise montrée : ' + after.shown);
      for (const what of wanted) problems.push([step, 'état', what]);
      return wanted.length === 0;
    });
    await run('Fenêtre d’une prise : ← revient', () => press('ArrowLeft', 'ArrowLeft', 37), () =>
      js(`(document.querySelector('.take-card.is-here .take-card-number')?.textContent ?? '') === ${JSON.stringify(first.take)}`), { within: 2000 });
    // (0.6.613) The star, then « J'aime » and « Je n'aime pas » (one at most), kept by the server with the take; taken
    // back after.
    const marks = `JSON.stringify(['media-favorite', 'media-like', 'media-dislike'].map(id =>
      document.getElementById(id).getAttribute('aria-pressed')).concat(
      getComputedStyle(document.getElementById('media-favorite')).color))`;
    const kept = async () => {
      const listed = await fetch(`${app.url}/api/gallery/${conversation}?images=0`, {
          headers: { Authorization: 'Bearer ' + token },
        }),
        output = (await listed.json()).runs?.find(item => item.id === shown)?.outputs?.[0] ?? {};
      return [output.favorite ?? null, output.opinion ?? null];
    };
    await run('Fenêtre d’une prise : l’étoile et l’avis, gardés avec la prise', async () => {
      await click('#media-favorite');
      await click('#media-like');
      await wait(200);
      return click('#media-dislike');
    }, async () => {
      const read = JSON.parse((await js(marks)) || '[]'),
        server = await kept(),
        wanted = [];
      // (0.6.894) The star lit in ivory: it was the lilac of before, whatever the room. (0.6.926, maquette « les boutons
      // d'une prise ») The ivory of the maquette for a mark given (#eee8de), full, the short line under it.
      if (JSON.stringify(read) !== JSON.stringify(['true', 'false', 'true', 'rgb(238, 232, 222)']))
        wanted.push('étoile et avis à l’écran : ' + read.join(', '));
      if (JSON.stringify(server) !== JSON.stringify([true, 'dislike'])) wanted.push('gardés : ' + server.join(', '));
      for (const what of wanted) problems.push([step, 'état', what]);
      return wanted.length === 0;
    });
    await run('Fenêtre d’une prise : l’étoile et l’avis retirés', async () => {
      await click('#media-favorite');
      return click('#media-dislike');
    }, async () => {
      const read = JSON.parse((await js(marks)) || '[]').slice(0, 3);
      return JSON.stringify(read) === JSON.stringify(['false', 'false', 'false']) &&
        JSON.stringify(await kept()) === JSON.stringify([null, null]);
    }, { soon: true });
    // (0.6.613) A piece of it, an image, opened from « Vient de », then double-clicked: at 100 %, the focus on it;
    // Échap gives the whole image back and the window stays.
    const twice = async (x, y) => {
      await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
      for (const clickCount of [1, 2]) {
        await send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount });
        await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount });
      }
      return true;
    };
    await run('Fenêtre d’une prise : une image à 100 % au double-clic', async () => {
      if (!(await click('#media-lineage button.media-chain-item:not(:disabled)'))) return false;
      const middle = await until(() => js(`(() => {
        const image = document.getElementById('original-image'), box = image.getBoundingClientRect();
        if (image.hidden || !image.naturalWidth || !box.width) return false;
        return JSON.stringify({ x: Math.round(box.left + box.width / 2), y: Math.round(box.top + box.height / 2) });
      })()`), 3000);
      if (!middle) return false;
      const at = JSON.parse(middle);
      return twice(at.x, at.y);
    }, () => js(`document.getElementById('media-frame').classList.contains('is-zoomed') &&
      document.activeElement === document.getElementById('media-frame')`), { within: 2000 });
    await run(
      'Fenêtre d’une prise : Échap rend l’image entière, la fenêtre reste',
      () => key('Escape', 'Escape', 27),
      () =>
        js(`!document.getElementById('media-frame').classList.contains('is-zoomed') &&
          document.getElementById('original-dialog').open`),
      { within: 2000 },
    );
    await screen(1280, 720);
    // (0.6.889) Closed without a step of its own: « Échap (prise de la planche) » checks that key on this window.
    await key('Escape', 'Escape', 27);
    await until(noDialog, 2000);
  }
  /**
   * (0.6.614, étape 5 of the window of a take) Every kind of take in one conversation, opened from the Archives: a
   * square image, an image in 16:9, a clip in 9:16 and an object in 3D (those of the steps of the clips and of the
   * objects, when they were made), a sound, a take without prompt (an upscale). From one to the next with →: the
   * scene, the panel, the arrows, the bar and the foot never move; each take at its format in its zone, the bar of its
   * kind, no prompt where there is none; the page never scrolls; the light of the scene without bands. The keys
   * reach every control of the window. Then the bars of conversations of 1, 24 and 25 takes: shared by the row up to
   * 24, 28 px beyond, which slide. All the pictures and the sound are made here (nothing of the user's).
   */
  async function mediaKinds() {
    const drawn = await js(`(() => {
      const draw = (width, height) => {
        const canvas = Object.assign(document.createElement('canvas'), { width, height }),
          context = canvas.getContext('2d'),
          sky = context.createLinearGradient(0, 0, width, height);
        sky.addColorStop(0, '#1d2b3a');
        sky.addColorStop(1, '#c47a4e');
        context.fillStyle = sky;
        context.fillRect(0, 0, width, height);
        context.fillStyle = '#e9d8a6';
        context.beginPath();
        context.arc(width * 0.62, height * 0.42, Math.min(width, height) * 0.16, 0, 7);
        context.fill();
        return canvas.toDataURL('image/png').split(',')[1] || null;
      };
      const square = draw(256, 256), wide = draw(320, 180);
      return square && wide ? JSON.stringify({ square, wide }) : null;
    })()`).catch(() => null);
    if (!drawn) return void console.log('Sortes de prises sautées : ce navigateur ne dessine pas d’image.');
    const pictures = JSON.parse(drawn),
      // (Later than every take made before: at the head of the Archives.)
      at = Date.now() + 3600000,
      file = (filename, subfolder) => ({ filename, subfolder, type: 'output' }),
      conversation = randomUUID(),
      wide = randomUUID();
    await mkdir(join(data, 'output', 'image'), { recursive: true });
    await mkdir(join(data, 'output', 'son'), { recursive: true });
    await writeFile(join(data, 'output', 'image', 'verification-carre.png'), Buffer.from(pictures.square, 'base64'));
    await writeFile(join(data, 'output', 'image', 'verification-large.png'), Buffer.from(pictures.wide, 'base64'));
    await writeFile(join(data, 'output', 'son', 'verification-son.wav'), toneWav());
    // The newest first. `frame`: the size of the take in its box of 1180 × 720 (0.6.912, boxFit; an object: 560 × 560),
    // at the scale of the window at 1440 × 900; `actions`: its bar.
    const image = ['Changer d’angle', 'Upscale', 'Animer', 'Personnage', 'Lieu', 'Refaire', 'Ouvrir dans le Studio'];
    const kinds = [
      {
        name: 'image carrée',
        size: [256, 256],
        output: file('verification-carre.png', 'image'),
        frame: [664, 664],
        actions: image,
        prompt: true,
      },
      {
        id: wide,
        name: 'image 16:9',
        size: [320, 180],
        output: file('verification-large.png', 'image'),
        frame: [1124, 632],
        actions: image,
        prompt: true,
      },
      ...(existsSync(join(data, 'output', 'video', 'verification-tall.webm'))
        ? [{ name: 'vidéo 9:16', mediaType: 'video', size: [432, 768], fps: 12,
            output: file('verification-tall.webm', 'video'), frame: [374, 664],
            actions: ['Prolonger', 'Changer d’angle', 'Upscale', 'Interpoler', 'Refaire', 'Ouvrir dans le Studio'], prompt: true }]
        : []),
      ...(existsSync(join(data, 'output', 'objet', 'verification-cube.glb'))
        ? [{ name: 'objet 3D', mediaType: 'object', output: file('verification-cube.glb', 'objet'), frame: [560, 560],
            actions: ['Recentrer la vue', 'Tourner tout seul', 'Refaire', 'Ouvrir dans le Studio'], prompt: false }]
        : []),
      {
        name: 'son',
        mediaType: 'audio',
        output: file('verification-son.wav', 'son'),
        actions: ['Refaire', 'Ouvrir dans le Studio'],
        prompt: true,
      },
      { name: 'sans prompt', size: [320, 180], output: file('verification-large.png', 'image'), frame: [1124, 632],
        actions: image, prompt: false, pipeline: 'seedvr2', from: wide },
    ];
    for (const [n, kind] of kinds.entries()) {
      kind.id ??= randomUUID();
      kind.take = 901 + kinds.length - n;
      await putTake({
        id: kind.id,
        conversationId: conversation,
        provider: 'native',
        ...(kind.mediaType ? { mediaType: kind.mediaType } : {}),
        workflowId: 'verification',
        workflowName: 'Vérification',
        prompt: kind.prompt ? 'Une prise de chaque sorte : ' + kind.name : 'Upscale de la prise ' + kinds[1].take,
        parameters: {
          seed: 11 + n,
          ...(kind.size ? { width: kind.size[0], height: kind.size[1] } : {}),
          ...(kind.fps ? { frames: 12, fps: kind.fps } : {}),
          ...(kind.mediaType === 'audio' ? { seconds: 1, pipeline: 'moss_sfx' } : {}),
          ...(kind.pipeline ? { pipeline: kind.pipeline } : {}),
          ...(kind.from ? { references: [{ role: 'source_image', output_id: kind.from }] } : {}),
        },
        createdAt: new Date(at - n * 1000).toISOString(),
        outputs: [
          {
            source: kind.output,
            take: kind.take,
            ...(kind.size ? { width: kind.size[0], height: kind.size[1] } : {}),
          },
        ],
      });
    }
    // Conversations of 1, 24 and 25 takes, each with its newest take at the head of the Archives too.
    const counted = {};
    for (const [n, count] of [1, 24, 25].entries()) {
      const id = randomUUID(),
        runs = Array.from({ length: count }, () => randomUUID());
      counted[count] = { conversation: id, newest: runs[0] };
      for (const [k, run] of runs.entries())
        await putTake({
          id: run,
          conversationId: id,
          provider: 'native',
          workflowId: 'verification',
          workflowName: 'Vérification',
          prompt: `Une conversation de ${count} prises`,
          parameters: { width: 256, height: 256 },
          createdAt: new Date(at + 60000 - n * 1000 - (k ? 600000 + k * 1000 : 0)).toISOString(),
          outputs: [
            { source: file('verification-carre.png', 'image'), take: 1000 + n * 100 + k, width: 256, height: 256 },
          ],
        });
    }
    await takeIn();
    const { token } = await (await fetch(app.url + '/api/bootstrap?brief=1')).json();
    for (const [id, words] of [
      [conversation, 'Une prise de chaque sorte'],
      ...Object.entries(counted).map(([count, item]) => [item.conversation, `Une conversation de ${count} prises`]),
    ]) {
      const saved = await fetch(app.url + '/api/history/save', {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
        body: JSON.stringify({ id, messages: [{ role: 'user', content: words }] }),
      });
      if (!saved.ok) throw new Error(`history/save : ${saved.status} ${await saved.text()}`);
    }
    await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
    /** Opens the window on take `id` from the Archives (its tile at the head of the sheet). */
    const openTile = async id => {
      if (!(await openArchives())) return false;
      await wait(300);
      await click('#library-reset:not([hidden])');
      await js(`document.querySelector('#library-view > .library-creations').scrollTop = 0`);
      const tile = `#library-grid .library-tile[data-id="${id}"] .library-pick`;
      if (!(await until(() => js(`Boolean(document.querySelector(${JSON.stringify(tile)}))`), 4000))) return false;
      return click(tile);
    };
    // Where each part of the window is, the take in its box, its bar, the prompt, the page, the light of its card (a
    // sound and an object: their glow of ivory), once the card has stopped moving (0.6.912).
    const reading = `(() => {
      const at = selector => {
        const box = document.querySelector(selector)?.getBoundingClientRect();
        return box ? [box.left, box.top, box.width, box.height].map(value => Math.round(value * 10) / 10) : null;
      };
      const here = document.querySelector('.take-card.is-here'),
        canvas = here?.querySelector('.take-card-canvas'),
        glow = here?.querySelector('.take-card-glow');
      let longest = 0, lit = 0;
      if (canvas?.width) {
        const width = canvas.width, height = canvas.height,
          pixels = canvas.getContext('2d').getImageData(0, 0, width, height).data;
        for (let y = Math.round(height * 0.3); y < height * 0.7; y += 4) {
          let run = 1;
          for (let x = 1; x < width; x++) {
            const at = (y * width + x) * 4, before = at - 4;
            const same = pixels[at] === pixels[before] && pixels[at + 1] === pixels[before + 1] &&
              pixels[at + 2] === pixels[before + 2];
            run = same ? run + 1 : 1;
            longest = Math.max(longest, run);
          }
        }
        for (let at = 0; at < pixels.length; at += 4)
          if (pixels[at] + pixels[at + 1] + pixels[at + 2] > 45) lit++;
      }
      const body = document.getElementById('media-panel-body'), page = document.documentElement;
      return JSON.stringify({
        settled: Boolean(here) && here.getAnimations({ subtree: true }).every(motion => motion.playState !== 'running'),
        glow: Boolean(glow) && getComputedStyle(glow).maskImage.startsWith('url('),
        places: ['.take-card.is-here', '#media-panel', '#media-zone', '#media-take-actions', '#media-fil'].map(at),
        frame: at('#media-frame'),
        take: document.querySelector('.take-card.is-here .take-card-number')?.textContent ?? '',
        actions: [...document.querySelectorAll('#media-take-actions .media-action-name')].map(name => name.textContent),
        prompt: !document.getElementById('media-prompt-row').hidden,
        wave: !document.getElementById('media-wave').hidden,
        play: !document.getElementById('take-player').hidden && document.getElementById('take-player').classList.contains('is-audio'),
        sideways: body.scrollWidth - body.clientWidth,
        scrolls: page.scrollWidth > innerWidth + 1 || page.scrollHeight > innerHeight + 1,
        longest,
        lit,
      });
    })()`;
    let first = null;
    for (const [n, kind] of kinds.entries())
      await run(
        `Fenêtre d’une prise, chaque sorte : ${kind.name}`,
        async () => {
          if (n === 0) return openTile(kind.id);
          await js(`document.getElementById('original-dialog').focus()`);
          return press('ArrowRight', 'ArrowRight', 39);
        },
        async () => {
          const wanted = [],
            // (Its light once it is drawn: a few lit texels at least; a sound lights the scene with a glow.)
            read = JSON.parse(
              (await until(
                () =>
                  js(reading).then(seen => {
                    const now = JSON.parse(seen),
                      lit = ['audio', 'object'].includes(kind.mediaType) ? now.glow : now.lit > 30;
                    return now.take === String(kind.take) && lit && now.settled ? seen : false;
                  }),
                4000,
              )) || (await js(reading)),
            );
          first ??= read;
          if (read.take !== String(kind.take)) wanted.push('la prise montrée : ' + read.take);
          if (JSON.stringify(read.places) !== JSON.stringify(first.places))
            wanted.push('la fenêtre a bougé : ' + JSON.stringify([first.places, read.places]));
          // (The scale of the box at 1440 × 900: the window and the panel of 368 px in its width.)
          const off = (value, wanted) => Math.abs(value - wanted) > 1.5,
            scale = Math.min(1, (900 - 40 - 248) / 720, (1440 - 420) / 1180);
          if (kind.frame && (off(read.frame[2], kind.frame[0] * scale) || off(read.frame[3], kind.frame[1] * scale)))
            wanted.push(`la prise mesure ${read.frame[2]} × ${read.frame[3]}, pas ${kind.frame.map(side => Math.round(side * scale)).join(' × ')}`);
          if (read.actions.join(' · ') !== kind.actions.join(' · '))
            wanted.push('les actions : ' + read.actions.join(' · '));
          if (read.prompt !== kind.prompt)
            wanted.push(kind.prompt ? 'pas de prompt' : 'un prompt alors qu’il n’y en a pas');
          if (kind.mediaType === 'audio' && (!read.wave || !read.play)) wanted.push('ni forme d’onde ni lecture');
          if (read.sideways > 0) wanted.push('le panneau défile de côté');
          if (read.scrolls) wanted.push('la page défile');
          if (read.lit > 30 && read.longest >= 12)
            wanted.push(`une bande dans la lumière : ${read.longest} texels de la même couleur`);
          if (['audio', 'object'].includes(kind.mediaType) ? !read.glow : read.lit <= 30)
            wanted.push('la carte n’est pas éclairée');
          for (const what of wanted) problems.push([step, 'état', what]);
          return wanted.length === 0;
        },
      );
    // The keys reach every control of the window, the focus kept in it; (0.6.911) and Moodix AI, the one thing of the
    // bar in reach while a take is open, never the page behind.
    await run('Fenêtre d’une prise : Tab atteint tout', async () => {
      await js(`document.getElementById('original-dialog').focus()`);
      // (0.6.912) The panel open first, by its key: what is in it is reached by the keys then.
      await press('i', 'KeyI', 73);
      return until(() => js(`!document.getElementById('media-panel').inert`), 1500);
    }, async () => {
      const seen = new Set();
      let outside = false;
      for (let n = 0; n < 40; n++) {
        await key('Tab', 'Tab', 9);
        const where = JSON.parse(await js(`JSON.stringify((() => {
          const element = document.activeElement;
          // (The browser itself, past the last control, is not out of the window: the page has no focus then.)
          return { inside: !element || element === document.body || Boolean(element.closest('#original-dialog, #top')),
            name: element?.id || (element?.className?.baseVal ?? element?.className ?? '').split(' ')[0] };
        })())`));
        if (!where.inside) outside = true;
        seen.add(where.name);
      }
      const wanted = [];
      for (const name of ['media-fil-take', 'media-action', 'media-more-toggle', 'media-download', 'media-favorite',
        'media-like', 'media-dislike', 'take-card-infos', 'agent-open'])
        if (!seen.has(name)) wanted.push('Tab n’atteint pas ' + name);
      if (outside) wanted.push('le focus sort de la fenêtre et de Moodix AI');
      for (const what of wanted) problems.push([step, 'état', what]);
      return wanted.length === 0;
    });
    // (Past its last control the focus went to the browser itself, which keeps Échap: given back to the window first.)
    await run(
      'Échap (chaque sorte de prise)',
      async () => {
        await js(`document.getElementById('original-dialog').focus()`);
        return key('Escape', 'Escape', 27);
      },
      noDialog, { soon: true },
    );
    // (0.6.913) The fil: the squares of 30 px around the take shown, seven sharp; one blurred more at each side when
    // there are more. (0.6.919) In the very middle of the window. (0.6.921, his idea of 14/12) Opened from the Archives,
    // it is their sheet: the takes of every project, newest first, across conversations (the newest takes of
    // conversations of 1, 24 and 25 takes head it, in that order); nine squares at most.
    for (const count of [1, 24, 25]) {
      await run(`Fenêtre d’une prise : le fil, la feuille des Archives (une conversation de ${count} prise${count > 1 ? 's' : ''})`, () =>
        openTile(counted[count].newest), async () => {
        const read = JSON.parse(
          (await until(() => js(`(() => {
            const all = [...document.querySelectorAll('#media-fil-takes .media-fil-take')];
            if (all.length < 2 || all.some(square => square.getAnimations().length)) return false;
            const sheet = [...document.querySelectorAll('#library-grid .library-tile[data-id]:not([data-media="bobine"])')]
                .map(tile => ({ id: tile.dataset.id, at: tile.getBoundingClientRect() }))
                .sort((a, b) => a.at.top - b.at.top || a.at.left - b.at.left)
                .map(tile => tile.id),
              here = sheet.indexOf(${JSON.stringify(counted[count].newest)}),
              first = Math.max(0, Math.min(here - 3, sheet.length - 7)),
              last = Math.min(sheet.length, first + 7),
              from = Math.max(0, first - 1),
              takes = document.getElementById('media-fil-takes').getBoundingClientRect(),
              room = document.getElementById('original-dialog').getBoundingClientRect();
            return JSON.stringify({
              fil: all.map(square => square.dataset.key.split('/')[1]),
              wanted: sheet.slice(from, Math.min(sheet.length, last + 1)),
              shown: all.findIndex(square => square.classList.contains('is-shown')),
              here: here - from,
              blurred: all.filter(square => square.classList.contains('is-blurred')).length,
              ends: (from < first ? 1 : 0) + (last < sheet.length ? 1 : 0),
              off: Math.round((takes.left + takes.width / 2 - (room.left + room.width / 2)) * 10) / 10,
              widths: [...new Set(all.filter(square => !square.classList.contains('is-shown')).map(square => Math.round(square.getBoundingClientRect().width * 10) / 10))],
            });
          })()`), 4000)) || 'null',
        );
        const wanted = [];
        if (!read) wanted.push('le fil n’est pas là');
        else {
          if (read.fil.join() !== read.wanted.join()) wanted.push('le fil n’est pas la feuille des Archives : ' + JSON.stringify([read.fil, read.wanted]));
          if (read.fil.length > 9) wanted.push(read.fil.length + ' carrés');
          if (read.shown !== read.here) wanted.push(`la prise montrée est au carré ${read.shown}, pas ${read.here}`);
          if (read.blurred !== read.ends) wanted.push(read.blurred + ' carrés flous');
          if (read.widths.some(width => Math.abs(width - 30) > 0.6)) wanted.push(`des carrés de ${read.widths.join(', ')} px`);
          if (Math.abs(read.off) > 1) wanted.push(`le fil n’est pas au milieu : ${read.off} px`);
        }
        for (const what of wanted) problems.push([step, 'état', what]);
        return wanted.length === 0;
      });
      // (0.6.883) Closed without a step of its own: « Échap (chaque sorte de prise) » checks that key on this window.
      await key('Escape', 'Escape', 27);
      await until(noDialog, 2000);
    }
    await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 720, deviceScaleFactor: 1, mobile: false });
  }
  /**
   * (0.6.258) The loupe of an image made larger: a conversation with an image and the same made larger (SeedVR2), both
   * drawn by the page itself (a canvas: nothing of the user's). In the Studio: its size at the bottom right of the
   * image, « Comparer » 8 px under the actions; under the pointer, the round loupe of 200 px centred on it, the image
   * it was made from at the left; « Comparer » released, none. Last of the steps of the Studio: it opens a conversation.
   */
  /**
   * (0.6.820, his feedback of 05/12 on the Studio: the screen in the middle and its foot, the track of the Bobine,
   * buttons not centred) Takes of each kind and a bobine of four takes, made here (nothing of the user's), then what
   * he asked, measured at the sizes of his window (1270 × 675, 1158 × 675) and on a large screen (1912 × 1020).
   */
  async function studioRetours() {
    const drawn = await js(`(() => {
      const draw = (width, height) => {
        const canvas = Object.assign(document.createElement('canvas'), { width, height }),
          context = canvas.getContext('2d');
        context.fillStyle = '#2c4a5e';
        context.fillRect(0, 0, width, height);
        context.fillStyle = '#e9d8a6';
        context.beginPath();
        context.arc(width * 0.6, height * 0.4, Math.min(width, height) * 0.18, 0, 7);
        context.fill();
        return canvas.toDataURL('image/png').split(',')[1] || null;
      };
      const wide = draw(1344, 768), tall = draw(768, 1344);
      return wide && tall ? { wide, tall } : null;
    })()`).catch(() => null);
    if (!drawn) return void console.log('Retours du Studio sautés : ce navigateur ne dessine pas d’image.');
    const conversation = randomUUID(),
      file = (filename, subfolder) => ({ filename, subfolder, type: 'output' }),
      // (The clip of a second that `clips` recorded, when this browser records one.)
      clip = existsSync(join(data, 'output', 'video', 'verification-wide.webm')),
      // (Later than every take made before: the first of the Prises.)
      at = Date.now() + 7200000,
      takes = [
        { key: 'wide', take: 951, output: file('retours-large.png', 'image'), size: [1344, 768] },
        { key: 'tall', take: 952, output: file('retours-haute.png', 'image'), size: [768, 1344] },
        ...(clip
          ? [{ key: 'clip', take: 953, mediaType: 'video', output: file('verification-wide.webm', 'video'),
              size: [768, 432], more: { frames: 12, fps: 12 } }]
          : []),
        { key: 'sound', take: 954, mediaType: 'audio', output: file('retours-son.wav', 'son'),
          more: { seconds: 1, pipeline: 'moss_sfx' } },
      ];
    await mkdir(join(data, 'output', 'image'), { recursive: true });
    await mkdir(join(data, 'output', 'son'), { recursive: true });
    await writeFile(join(data, 'output', 'image', 'retours-large.png'), Buffer.from(drawn.wide, 'base64'));
    await writeFile(join(data, 'output', 'image', 'retours-haute.png'), Buffer.from(drawn.tall, 'base64'));
    await writeFile(join(data, 'output', 'son', 'retours-son.wav'), toneWav());
    const sized = made => (made.size ? { width: made.size[0], height: made.size[1] } : {});
    for (const [n, made] of takes.entries()) {
      made.id = randomUUID();
      await putTake({
        id: made.id,
        conversationId: conversation,
        provider: 'native',
        ...(made.mediaType ? { mediaType: made.mediaType } : {}),
        workflowId: 'verification',
        workflowName: 'Vérification',
        prompt: 'Retours du Studio : ' + made.key,
        parameters: { seed: 5, ...sized(made), ...made.more },
        createdAt: new Date(at + n * 1000).toISOString(),
        outputs: [{ source: made.output, take: made.take, ...sized(made) }],
      });
    }
    await takeIn();
    const { token } = await (await fetch(app.url + '/api/bootstrap?brief=1')).json(),
      call = async (route, body) => {
        const response = await fetch(app.url + '/api/' + route, {
          method: 'POST',
          headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        });
        if (!response.ok) throw new Error(`${route} : ${response.status} ${await response.text()}`);
        return response.json();
      },
      idOf = key => takes.find(made => made.key === key)?.id,
      source = key => ({ conversationId: conversation, runId: idOf(key), output: 0 }),
      plan = n => `${String(n).padStart(8, '0')}-0000-4000-8000-000000000820`;
    // In the project the page shows (the steps before left it in another one than « Conversations »).
    const named = await js(`document.getElementById('thread-project-name')?.textContent.trim() ?? ''`),
      listed = await fetch(app.url + '/api/projects', { headers: { Authorization: 'Bearer ' + token } }),
      here = ((await listed.json()).projects ?? []).find(item => item.name === named)?.id;
    await call('history/save', {
      id: conversation,
      ...(here ? { projectId: here } : {}),
      messages: [{ role: 'user', content: 'Retours du Studio' }],
    });
    // The last bobine changed is the one the page opens: this one, of 10 or 11 seconds.
    const bobine = await call('montages/save', {
      project: here ?? 'inbox',
      montage: {
        ...newMontage({ name: 'Retours du Studio', format: '16:9' }),
        plans: [
          { id: plan(1), source: source('wide'), kind: 'image', to: 3 },
          ...(clip ? [{ id: plan(2), source: source('clip'), kind: 'video', from: 0, to: 1 }] : []),
          { id: plan(3), source: source('tall'), kind: 'image', to: 4 },
          { id: plan(4), source: source('wide'), kind: 'image', to: 3 },
        ],
        sounds: [{ id: plan(5), source: source('sound'), track: 'music', at: 1, from: 0, to: 1, volume: 0.6 }],
      },
    });
    const sizeTo = (width, height) =>
        send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false }),
      SIZES = [[1270, 675], [1158, 675], [1912, 1020]],
      // (The clip and the sound of the bobine ask for their film, which no engine reads here: their pieces keep
      // their thumbnail.)
      FILMS = { allowed: /\/media\/films\// },
      // (0.6.841) Its name is on the button of its picture (the tile of the Archives, take-tile.mjs).
      tile = take =>
        `[...document.querySelectorAll('#bobine-view .montage-take')].find(item => (item.querySelector(` +
        `'.library-pick')?.getAttribute('aria-label') || '').startsWith('Prise ${take},'))`,
      // What a step found, each said; the step holds when it found nothing.
      none = found => {
        for (const what of found) problems.push([step, 'état', what]);
        return found.length === 0;
      },
      // A take of the Prises on the screen, the bobine (« Retour à la bobine »). (0.6.841) Dragged from its tile to
      // the screen of the bobine: a click opens it in the window of a media, as in the Archives.
      show = async take => {
        await js(`(() => {
          const tile = ${tile(take)}, stage = document.querySelector('#bobine-view .montage-stage');
          if (!tile || !stage) return;
          const data = new DataTransfer();
          tile.dispatchEvent(new DragEvent('dragstart', { bubbles: true, dataTransfer: data }));
          stage.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: data }));
          tile.dispatchEvent(new DragEvent('dragend', { bubbles: true }));
        })()`);
        return until(() => js(`document.getElementById('atelier').dataset.screen === 'media' &&
          Boolean(document.querySelector('#studio-view .studio-screen-bar'))`), 3000);
      },
      reel = async () => {
        await js(`document.querySelector('#bobine-view .bobine-desk')?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true }))`);
        return until(() => js(`document.getElementById('atelier').dataset.screen === 'reel'`), 3000);
      };
    await send('Fetch.enable', {
      patterns: [
        { urlPattern: '*/api/studio', requestStage: 'Request' },
        { urlPattern: '*/api/tools/actions', requestStage: 'Request' },
      ],
    });
    await run(
      'Studio (retours du 05/12) : des prises de chaque sorte, une bobine de quatre prises',
      async () => {
        await sizeTo(...SIZES[0]);
        await send('Page.reload');
        await wait(2000);
        return click('#studio-open');
      },
      () => js(`Boolean(${tile(951)}) && Boolean(${tile(954)}) &&
        document.querySelectorAll('#bobine-view .montage-track[data-track="plans"] .montage-piece').length >= 3`),
      { within: 10000, ...FILMS },
    );
    // (0.6.820, his points 1, 2 and 8) Each icon at the centre of its button, each button of a row on its axis, each
    // icon alone with its bubble, each text cut with its own: in each mode and with each model at his size, with the
    // model in hand at the two others; then a take of each kind on the screen, the bobine, one of its takes chosen.
    for (const [width, height] of SIZES)
      await run(
        `Studio : icônes au centre, rangées sur un axe, bulles (${width} × ${height})`,
        () => sizeTo(width, height).then(() => wait(300)),
        async () => {
          const found = await js(ALIGNED_MODES(width === 1270));
          for (const made of takes) {
            await show(made.take);
            await wait(250);
            for (const what of await js(ALIGNED)) found.push('prise ' + made.key + ' à l’écran : ' + what);
          }
          await reel();
          await wait(250);
          for (const what of await js(ALIGNED)) found.push('bobine à l’écran : ' + what);
          await js(`document.querySelector('#bobine-view .montage-track[data-track="plans"] .montage-piece')?.click()`);
          await wait(400);
          for (const what of await js(ALIGNED)) found.push('une prise de la piste choisie : ' + what);
          await reel();
          return none([...new Set(found)]);
        },
        FILMS,
      );
    // (0.6.820, his points 6 and 7, captures 27 and 28) The foot of the screen. The reading at the middle of the screen
    // within 1 px, whatever stands at its left and at its right: under a clip, under a sound, under the bobine, with
    // « 9:16 » and a size in numbers at the right (the longest words of his capture). Nothing over anything, nothing
    // out of the bar, every button on one axis; a list is cut only with its bubble, and never at his size.
    const foot = ({ reading = true, whole = false } = {}) => `(() => {
      const page = document.getElementById('atelier'), reel = page.dataset.screen === 'reel', found = [],
        bar = document.querySelector(reel ? '#bobine-view .montage-transport' : '#studio-view .studio-screen-bar'),
        block = document.querySelector(reel ? '#bobine-view .montage-screen' : '#studio-view .studio-block.is-preview'),
        play = bar?.querySelector(reel ? '.montage-play' : '.studio-play');
      if (!bar || !block) return ['pas de pied d’écran'];
      const box = element => element.getBoundingClientRect(), edge = box(bar),
        named = element => (element.getAttribute('aria-label') || element.textContent || '').trim().slice(0, 24),
        shown = element => element.getClientRects().length > 0 && getComputedStyle(element).visibility !== 'hidden';
      if (${reading} && !play) found.push('pas de bouton de lecture');
      if (play) {
        const off = box(play).left + box(play).width / 2 - (box(block).left + box(block).width / 2);
        if (Math.abs(off) > 1) found.push('la lecture à ' + off.toFixed(1) + ' px du milieu de l’écran');
      }
      // (0.6.893) The time, then the loop and the sound, at the left: the time is read by its last words.
      const parts = [...bar.querySelectorAll('button, .montage-clock-total, .player-clock-total')].filter(shown)
        .map(part => [named(part), box(part), part]).sort((a, b) => a[1].left - b[1].left);
      for (let at = 1; at < parts.length; at++)
        if (parts[at][1].left < parts[at - 1][1].right - 0.5)
          found.push('« ' + parts[at - 1][0] + ' » sur « ' + parts[at][0] + ' »');
      for (const [name, at] of parts)
        if (at.left < edge.left - 0.5 || at.right > edge.right + 0.5) found.push('« ' + name + ' » hors de la barre');
      const mids = parts.map(([, at]) => at.top + at.height / 2);
      if (Math.max(...mids) - Math.min(...mids) > 1)
        found.push('le pied hors de son axe : ' +
          parts.map(([name], at) => name + ' à ' + mids[at].toFixed(1)).join(', '));
      // Le bouton du format : sa taille coupée seulement avec sa bulle, jamais dans une fenêtre large.
      for (const face of bar.querySelectorAll('button.format-bouton')) {
        const text = face.querySelector('.format-mesure');
        if (text && shown(face) && text.scrollWidth > text.clientWidth + 1 && (${whole} || !face.dataset.tip))
          found.push('« ' + named(face) + ' » coupé');
      }
      for (const face of bar.querySelectorAll('button.glass-select')) {
        const text = face.querySelector('.glass-select-text');
        if (!text || !shown(face)) continue;
        const cut = text.scrollWidth > text.clientWidth + 1, at = box(face), inner = box(text);
        if (cut && (${whole} || !face.dataset.tip)) found.push('« ' + named(face) + ' » coupé');
        if (Math.abs(inner.top + inner.height / 2 - (at.top + at.height / 2)) > 0.75)
          found.push('« ' + named(face) + ' » : son texte hors de l’axe de sa pastille');
        // Its text as far from the left edge as what ends the pastille is from the right one: the text itself once
        // the arrow is gone, else the arrow as it is drawn (a square of 6 px turned by 45°: 1,24 px past its box at
        // each side, its strokes from the middle of the box down to 4,24 px under it).
        const arrow = getComputedStyle(face, '::after'),
          gone = arrow.display === 'none' || face.scrollHeight > at.height + 1,
          left = inner.left - at.left,
          right = gone
            ? at.right - inner.right
            : parseFloat(getComputedStyle(face).paddingRight) + parseFloat(getComputedStyle(face).borderRightWidth) +
              parseFloat(arrow.marginRight) - 1.24,
          low = gone ? 0 : parseFloat(arrow.marginTop) / 2 + 2.12;
        if (!cut && Math.abs(left - right) > 1)
          found.push('« ' + named(face) + ' » : ' + left.toFixed(1) + ' px à gauche de son texte, ' + right.toFixed(1) +
            ' à droite de ' + (gone ? 'lui' : 'sa flèche'));
        if (Math.abs(low) > 0.5) found.push('« ' + named(face) + ' » : sa flèche à ' + low.toFixed(1) + ' px de l’axe');
      }
      return found;
    })()`;
    await verticalVideo();
    for (const [width, height] of SIZES)
      await run(
        `Studio : la lecture au milieu de l’écran, ses listes entières et centrées (${width} × ${height})`,
        async () => {
          await sizeTo(width, height);
          await click('#studio-kinds .kind-tab[aria-label="Vidéo"]');
          await wait(200);
          // « 9:16 », then the longest of its sizes (in numbers when the model has some): the words of his capture 27.
          await js(`(() => { const list = document.querySelector('#studio-view select.studio-bar-format');
            if (![...(list?.options ?? [])].some(option => option.value === '9:16')) return false;
            list.value = '9:16'; list.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`);
          await wait(200);
          return js(`(() => { const list = document.querySelector('#studio-view select.studio-bar-size'),
            longest = [...(list?.options ?? [])].filter(option => !option.disabled)
              .sort((a, b) => b.textContent.length - a.textContent.length)[0];
            if (!longest) return false;
            list.value = longest.value; list.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`);
        },
        async () => {
          const found = [],
            look = async (name, options) => {
              await wait(250);
              for (const what of await js(foot(options))) found.push(name + ' : ' + what);
              // (0.6.865) With MOODIX_CHECK_SHOTS=<folder>, a picture of each foot, to look at (the bar of a take and
              // the one of the bobine, which share their style).
              if (process.env.MOODIX_CHECK_SHOTS) {
                const { data } = await send('Page.captureScreenshot', { format: 'png' });
                await writeFile(
                  join(process.env.MOODIX_CHECK_SHOTS, `pied ${name} ${width}x${height}.png`),
                  Buffer.from(data, 'base64'),
                );
              }
            },
            piece = n => `document.querySelector('#bobine-view .montage-piece[data-id="${plan(n)}"]')`;
          // Le bouton du format à la place des deux listes : le rapport, puis la taille.
          const words = await js(`[...document.querySelectorAll('#studio-view .studio-tools .format-bouton > span')]
            .map(text => text.textContent).join(' | ')`);
          if (!/^9:16 \| ./.test(words)) found.push('les listes disent « ' + words + ' »');
          if (clip) {
            await show(953);
            await look('sous une vidéo', { whole: width >= 1270 });
          }
          await show(954);
          await look('sous un son', { whole: width >= 1270 });
          await show(951);
          await look('sous une image', { reading: false, whole: true });
          await reel();
          await look('sous la bobine');
          if (clip) {
            // One take of the bobine alone on the screen: its clip, clicked on the track.
            await js(`${piece(2)}?.click()`);
            await until(() => js(`document.getElementById('atelier').dataset.screen === 'media'`), 3000);
            await look('sous une prise de la bobine', { whole: width >= 1270 });
            await reel();
          }
          return none(found);
        },
        FILMS,
      );
    // (0.6.820, his points 4 and 5, capture 26) A take on the screen: the ruler flown over, the window resized leave it
    // there; the marker pulled along the ruler brings the bobine back at the instant aimed, and selects nothing of the
    // numbers of the ruler. A take of the track clicked is still opened; Space then reads what the screen shows.
    const mouse = (type, x, y, more = {}) =>
        send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1, ...more }),
      screenNow = () => js(`document.getElementById('atelier').dataset.screen`),
      clock = () => js(`document.querySelector('#bobine-view .montage-clock')?.textContent ?? ''`),
      reading = () => js(`document.querySelector('#bobine-view .montage-play')?.dataset.playing === 'true'`);
    // (0.6.821, his point 3) Shown whole, the bobine and a take alone have their line of progress over the foot of the
    // picture: the time gone by, the line (a click goes there), the length. Let go by the mouse, the keys of the
    // player still answer; the line goes when the pointer rests, the picture where it was, and comes back when it
    // moves.
    await send('Browser.grantPermissions', { origin: app.url, permissions: ['automaticFullscreen'] }).catch(() => {});
    let wholeLeft = 0;
    const WHOLE = scope => `(() => {
        const root = document.querySelector('${scope}'), bar = root?.querySelector('.screen-progress');
        if (!bar) return null;
        const style = getComputedStyle(bar), box = bar.getBoundingClientRect(),
          line = bar.querySelector('input').getBoundingClientRect(),
          held = (root.querySelector('.montage-frame') ?? bar.parentElement).getBoundingClientRect(),
          fine = root.querySelector('.studio-seek');
        return {
          shown: style.display !== 'none', opacity: Number(style.opacity),
          inside: box.left >= held.left - 0.5 && box.right <= held.right + 0.5 && box.top >= held.top - 0.5 &&
            box.bottom <= held.bottom + 0.5,
          line: { x: line.left + line.width / 2, y: line.top + line.height / 2 },
          picture: [held.left, held.top, held.width, held.height].map(Math.round).join(' '),
          times: [...bar.querySelectorAll('.take-player-time')].map(time => time.textContent),
          home: document.activeElement === root,
          twice: Boolean(fine) && getComputedStyle(fine).display !== 'none',
        };
      })()`,
      whole = async (scope, button, read) => {
        const found = [],
          full = () => js(`document.fullscreenElement === document.querySelector('${scope}')`);
        if (!(await tap(button))) return ['pas de bouton « Plein écran »'];
        if ((await until(full, 4000)) === false) return ['le plein écran ne vient pas'];
        await mouse('mouseMoved', 600, 300, { button: 'none' });
        await wait(400);
        const first = await js(WHOLE(scope));
        if (!first?.shown || first.opacity < 0.99) found.push('la ligne de progression ne se voit pas');
        else {
          if (!first.inside) found.push('la ligne de progression sort de l’image');
          if (first.twice) found.push('le trait fin de la prise reste sous la ligne de progression');
          if (/^0?0[.:]00$/.test(first.times[1] ?? '')) found.push('la durée n’est pas dite');
          await mouse('mouseMoved', first.line.x, first.line.y, { button: 'none' });
          await mouse('mousePressed', first.line.x, first.line.y);
          await mouse('mouseMoved', first.line.x + 3, first.line.y, { buttons: 1 });
          await mouse('mouseReleased', first.line.x + 3, first.line.y);
          await wait(300);
          const there = await js(WHOLE(scope));
          if (there.times[0] === first.times[0]) found.push('un clic sur le trait ne déplace rien');
          if (!there.home) found.push('le trait lâché garde le focus : les touches du lecteur ne répondent plus');
          await key(' ', 'Space', 32);
          if ((await until(read, 2000)) === false) found.push('Espace ne lit pas');
          if (!(await full())) found.push('Espace a quitté le plein écran');
          await key(' ', 'Space', 32);
          await mouse('mouseMoved', 600, 200, { button: 'none' });
          // (Where the picture stands once the whole screen has settled: its frame takes a moment to grow.)
          const shown = await js(WHOLE(scope)),
            gone = await until(async () => (await js(WHOLE(scope))).opacity < 0.01, 8000);
          if (shown.opacity < 0.99) found.push('la ligne s’efface sous une souris qui bouge');
          if (gone === false) found.push('la ligne reste quand la souris ne bouge plus');
          const rest = await js(WHOLE(scope));
          if (rest.picture !== shown.picture)
            found.push(`l’image a bougé quand la ligne s’est effacée : ${shown.picture} puis ${rest.picture}`);
          await mouse('mouseMoved', 640, 220, { button: 'none' });
          if ((await until(async () => (await js(WHOLE(scope))).opacity > 0.99, 3000)) === false)
            found.push('la ligne ne revient pas quand la souris bouge');
        }
        await js(`document.exitFullscreen?.().catch(() => {})`);
        await until(() => js(`!document.fullscreenElement`), 3000);
        wholeLeft = Date.now();
        return found;
      };
    await run(
      'Studio : en plein écran, la bobine a sa ligne de progression, qui s’efface au repos sans rien déplacer',
      async () => {
        await sizeTo(...SIZES[0]);
        return reel();
      },
      async () => none(await whole('#bobine-view .montage-screen', '#bobine-view .montage-full', reading)),
      FILMS,
    );
    // (0.6.889) These two steps here, between the two whole screens: the five seconds a browser asks for go by in them.
    await run(
      'Studio : le repère tiré dans la règle ramène la bobine, sans rien sélectionner',
      async () => {
        await sizeTo(...SIZES[0]);
        await reel();
        return show(951);
      },
      async () => {
        const found = [],
          ruler = await js(`(() => {
            const box = document.querySelector('#bobine-view .montage-ruler')?.getBoundingClientRect();
            return box?.width ? { left: box.left, width: box.width, y: box.top + box.height / 2 } : null; })()`);
        if (!ruler) return none(['pas de règle']);
        await mouse('mouseMoved', ruler.left + ruler.width * 0.3, ruler.y, { button: 'none' });
        await mouse('mouseMoved', ruler.left + ruler.width * 0.4, ruler.y + 40, { button: 'none' });
        await wait(200);
        if ((await screenNow()) !== 'media') found.push('le survol de la piste a ramené la bobine');
        await sizeTo(...SIZES[1]);
        await wait(300);
        if ((await screenNow()) !== 'media') found.push('la fenêtre redimensionnée a ramené la bobine');
        await sizeTo(...SIZES[0]);
        await wait(300);
        await js(`getSelection().removeAllRanges()`);
        await mouse('mouseMoved', ruler.left + ruler.width * 0.1, ruler.y, { button: 'none' });
        await mouse('mousePressed', ruler.left + ruler.width * 0.1, ruler.y);
        for (let move = 1; move <= 8; move++) {
          const x = ruler.left + ruler.width * (0.1 + move * 0.06);
          await mouse('mouseMoved', x, ruler.y + (move % 2), { buttons: 1 });
        }
        await wait(150);
        const chosen = await js(`getSelection().toString()`);
        if (chosen) found.push('le glisser a sélectionné « ' + chosen.slice(0, 30) + ' »');
        if ((await screenNow()) !== 'reel') found.push('le repère tiré n’a pas ramené la bobine');
        await mouse('mouseReleased', ruler.left + ruler.width * 0.58, ruler.y);
        await wait(200);
        if (/^0?0[.:]00$/.test(await clock())) found.push('le repère est resté au début');
        // (The rule itself: nothing of the track is selected by a drag, a field in it still is.)
        const rule = await js(`(() => { const line = document.querySelector('#bobine-view .montage-timeline');
          return line ? getComputedStyle(line).userSelect : ''; })()`);
        if (rule !== 'none') found.push('la piste se laisse sélectionner (user-select : ' + rule + ')');
        return none(found);
      },
      FILMS,
    );
    await run(
      'Studio : une prise de la piste s’ouvre toujours, Espace lit ce que l’écran montre',
      () => tap(`#bobine-view .montage-piece[data-id="${plan(clip ? 2 : 1)}"]`),
      async () => {
        const found = [];
        if ((await until(async () => (await screenNow()) === 'media', 3000)) === false)
          return none(['le clic sur une prise de la piste ne l’a pas ouverte']);
        // (0.6.878) The clip on the screen has its file before the key, as the clip of the chat (0.6.308): pressed in
        // the instant the take came, on a busy computer, Espace found a player with nothing to read yet.
        if (clip)
          await until(() => js(`(video => Boolean(video?.currentSrc) && video.readyState > 0)(
            document.querySelector('#studio-view .studio-frame video'))`), 3000);
        await key(' ', 'Space', 32);
        if (clip) {
          const read = await until(() => js(`(video => Boolean(video) && (!video.paused || video.currentTime > 0))(
            document.querySelector('#studio-view .studio-frame video'))`), 2000);
          if (read === false) found.push('Espace n’a pas lu la prise à l’écran');
          if (await reading()) found.push('Espace a lu la bobine cachée derrière la prise');
          if ((await screenNow()) !== 'media') found.push('Espace a quitté la prise');
          await js(`document.querySelector('#studio-view .studio-frame video')?.pause()`);
        } else {
          // (An image has nothing to read: the bobine comes back and plays.)
          if ((await until(async () => (await screenNow()) === 'reel' && (await reading()), 2000)) === false)
            found.push('Espace sous une image n’a pas ramené la bobine');
          await key(' ', 'Space', 32);
        }
        await reel();
        return none(found);
      },
      FILMS,
    );
    await run(
      'Studio : en plein écran, une prise seule a la même ligne, les touches du lecteur répondent',
      async () => {
        // (A browser refuses a whole screen asked within five seconds of the one it left: what is left of them.)
        await pause(Math.max(0, 5600 - (Date.now() - wholeLeft)));
        await show(954);
        return js(`(() => { const sound = document.querySelector('#studio-view .studio-frame-sound audio');
          if (!sound) return false;
          window.__read = false; sound.addEventListener('play', () => (window.__read = true), { once: true });
          return true; })()`);
      },
      async () => {
        const found = await whole('#studio-view .studio-block.is-preview', '#studio-view .studio-full', () =>
          js(`window.__read === true`));
        await reel();
        return none(found);
      },
      FILMS,
    );
    // The bobine of these steps taken away, the page read again: its clip and its sound ask for their film, which no
    // engine reads here, at each loading of the page.
    await run(
      'Studio (retours du 05/12) : la bobine d’essai retirée',
      async () => {
        await call('montages/remove', { project: here ?? 'inbox', id: bobine.id });
        await send('Page.reload');
        await wait(2000);
        return click('#studio-open');
      },
      () => js(`Boolean(${tile(951)}) && !document.querySelector('#bobine-view .montage-piece[data-id="${plan(1)}"]')`),
      { within: 10000, ...FILMS },
    );
    // (Back to the size the steps after it are made for, the draft of Vidéo as it was found: its own format.)
    await sizeTo(1440, 900);
  }
  /**
   * (0.6.874, his captures of 12/12) The Studio empty in Image, an empty bobine in 2:3, and the last take of the project
   * in another conversation. « Voir la bobine », then the way back of the bobine: the empty screen again, « Revenir
   * à l’image » without a number (it said « Voir l’image 3 » and put that take there, never chosen). And the two empty
   * screens alike: the same black, the same fine line, the same scene around, the format and the size in the middle
   * in the same writing; no Éclipse. With MOODIX_CHECK_SHOTS=<folder>, a picture of each, at his size and on a large
   * screen.
   */
  async function emptyScreens() {
    const drawn = await js(`(() => {
      const canvas = Object.assign(document.createElement('canvas'), { width: 768, height: 512 }),
        context = canvas.getContext('2d');
      context.fillStyle = '#5e3a2c';
      context.fillRect(0, 0, 768, 512);
      return canvas.toDataURL('image/png').split(',')[1] || null;
    })()`).catch(() => null);
    if (!drawn) return void console.log('Cadres vides sautés : ce navigateur ne dessine pas d’image.');
    const elsewhere = randomUUID(),
      { token } = await (await fetch(app.url + '/api/bootstrap?brief=1')).json(),
      call = async (route, body) => {
        const response = await fetch(app.url + '/api/' + route, {
          method: 'POST',
          headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        });
        if (!response.ok) throw new Error(`${route} : ${response.status} ${await response.text()}`);
        return response.json();
      },
      named = await js(`document.getElementById('thread-project-name')?.textContent.trim() ?? ''`),
      listed = await fetch(app.url + '/api/projects', { headers: { Authorization: 'Bearer ' + token } }),
      here = ((await listed.json()).projects ?? []).find(item => item.name === named)?.id;
    await mkdir(join(data, 'output', 'image'), { recursive: true });
    await writeFile(join(data, 'output', 'image', 'cadres-vides.png'), Buffer.from(drawn, 'base64'));
    await putTake({
      id: randomUUID(),
      conversationId: elsewhere,
      provider: 'native',
      mediaType: 'image',
      workflowId: 'verification',
      workflowName: 'Vérification',
      prompt: 'Cadres vides : la dernière prise du projet',
      parameters: { seed: 5, width: 768, height: 512 },
      // (Later than every take made before: the last of the project.)
      createdAt: new Date(Date.now() + 9000000).toISOString(),
      outputs: [{ source: { filename: 'cadres-vides.png', subfolder: 'image', type: 'output' }, take: 961, width: 768, height: 512 }],
    });
    await takeIn();
    await call('history/save', {
      id: elsewhere,
      ...(here ? { projectId: here } : {}),
      messages: [{ role: 'user', content: 'Cadres vides : une prise ailleurs' }],
    });
    // The last bobine changed is the one the page opens: this one, empty.
    const bobine = await call('montages/save', {
        project: here ?? 'inbox',
        montage: newMontage({ name: 'Cadres vides', format: '2:3' }),
      }),
      sizeTo = (width, height) =>
        send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false }),
      screenNow = () => js(`document.getElementById('atelier')?.dataset.screen`),
      none = found => {
        for (const what of found) problems.push([step, 'état', what]);
        return found.length === 0;
      },
      // The empty screen of the Studio: its frame empty, no take on it, nothing said at its top left.
      emptyNow = `(() => { const frame = document.querySelector('#studio-view .studio-frame');
        return Boolean(frame?.classList.contains('is-empty')) && !document.querySelector('#studio-view .studio-frame-result') &&
          !(document.querySelector('#studio-view .player-tag')?.textContent ?? '').trim(); })()`,
      // (0.6.895) The screen of the page given back from the bobine: its type clicked again, at the left.
      toScreen = () => js(`document.querySelector('#studio-kinds .kind-tab[aria-selected="true"]')?.click()`),
      toReel = async () => {
        await js(`document.querySelector('#bobine-view .bobine-desk')?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true }))`);
        return until(async () => (await screenNow()) === 'reel', 3000);
      },
      // What an empty screen looks like: its frame, the layer over it, what is in its middle, the scene around it, and
      // two of its pixels (inside the frame, and beside it when the scene shows there).
      LOOK = reel => `(() => {
        const frame = document.querySelector(${JSON.stringify(reel ? '#bobine-view .montage-frame' : '#studio-view .studio-frame')}),
          layer = frame?.querySelector(${JSON.stringify(reel ? ':scope > .montage-blank' : ':scope > .studio-blank')}),
          words = layer?.querySelector(${JSON.stringify(reel ? '.montage-blank-word' : '.studio-blank-size')}),
          block = frame?.closest(${JSON.stringify(reel ? '.montage-screen' : '.studio-block.is-preview')});
        if (!frame || !layer || !words || !block) return null;
        const style = element => getComputedStyle(element), box = element => element.getBoundingClientRect(),
          at = box(frame), text = box(words), seen = element => element.getClientRects().length > 0;
        let scene = '';
        for (let up = frame.parentElement; up && block.contains(up) && !scene; up = up.parentElement) {
          const look = style(up);
          if (look.backgroundImage !== 'none' || !/^rgba\\(\\d+, \\d+, \\d+, 0\\)$/.test(look.backgroundColor))
            scene = look.backgroundColor + ' ' + look.backgroundImage;
        }
        const stage = box(frame.parentElement), rect = item => [item.left, item.top, item.right, item.bottom];
        return {
          frame: [style(frame).backgroundColor, style(frame).outlineStyle, style(frame).outlineWidth, style(frame).borderRadius].join(' | '),
          layer: [style(layer).backgroundColor, style(layer).borderTopWidth].join(' | '),
          // (0.6.875) The four marks at the middle of its sides and the faint glow of the empty frame: on the fill of
          // the frame of the Studio, on the blank of the bobine, the very same.
          marks: style(frame.querySelector(${JSON.stringify(reel ? ':scope > .montage-blank' : ':scope > .studio-frame-fill')}) ?? frame).backgroundImage +
            ' @ ' + style(frame.querySelector(${JSON.stringify(reel ? ':scope > .montage-blank' : ':scope > .studio-frame-fill')}) ?? frame).backgroundPosition,
          glyph: [...layer.querySelectorAll('svg')].some(seen),
          words: words.textContent,
          writing: [style(words).fontFamily, style(words).fontSize, style(words).fontWeight, style(words).letterSpacing,
            style(words).color].join(' | '),
          off: [text.left + text.width / 2 - (at.left + at.width / 2), text.top + text.height / 2 - (at.top + at.height / 2)]
            .map(value => Math.round(value * 10) / 10),
          scene,
          at: rect(at),
          stage: rect(stage),
        };
      })()`,
      // The mean colour of a square of 11 px around each point, read from a picture of the page (the grain of the page
      // changes each pixel a little; at the same place on both pictures).
      colours = (shot, points) =>
        js(`new Promise(resolve => { const image = new Image(); image.onload = () => {
          const canvas = Object.assign(document.createElement('canvas'), { width: image.width, height: image.height }),
            context = canvas.getContext('2d');
          context.drawImage(image, 0, 0);
          resolve(${JSON.stringify(points)}.map(([x, y]) => {
            const square = context.getImageData(x - 5, y - 5, 11, 11).data, mean = [0, 0, 0];
            for (let at = 0; at < square.length; at += 4) for (let part = 0; part < 3; part++) mean[part] += square[at + part];
            return mean.map(value => Math.round((value / (square.length / 4)) * 10) / 10);
          }));
        }; image.onerror = () => resolve(null); image.src = 'data:image/png;base64,${shot}'; })`),
      shoot = async () => (await send('Page.captureScreenshot', { format: 'png' })).data,
      keep = async (shot, name) => {
        if (process.env.MOODIX_CHECK_SHOTS)
          await writeFile(join(process.env.MOODIX_CHECK_SHOTS, name + '.png'), Buffer.from(shot, 'base64'));
      };
    await run(
      'Cadres vides : le Studio vide en Image, une bobine vide, la dernière prise du projet ailleurs',
      async () => {
        await sizeTo(1270, 675);
        await send('Page.reload');
        await wait(2000);
        await newTalk();
        await wait(400);
        await click('#studio-open');
        await wait(800);
        return click('#studio-kinds .kind-tab[data-mode="image"]');
      },
      () => js(`${emptyNow} && !document.querySelector('#bobine-view .montage-piece') &&
        document.querySelector('#bobine-view .montage-frame')?.dataset.empty === 'true'`),
      { within: 8000 },
    );
    for (const [width, height] of [[1270, 675], [1912, 1020]]) {
      await run(
        `Cadres vides : la bobine rend le cadre vide qu’on a quitté, sans y mettre de prise (${width} × ${height})`,
        async () => {
          await sizeTo(width, height);
          return until(() => js(emptyNow), 3000);
        },
        async () => {
          const found = [];
          if (!(await toReel())) return none(['Origine sur la bobine ne la montre pas à l’écran']);
          await wait(200);
          // (0.6.895) The type clicked again, at the left, gives the screen back.
          await toScreen();
          if ((await until(async () => (await screenNow()) === 'media', 3000)) === false)
            found.push('le retour ne ramène pas l’écran du Studio');
          else if ((await until(() => js(emptyNow), 1500)) === false)
            found.push('le retour a mis à l’écran ' + ((await js(`document.querySelector('#studio-view .player-tag')?.textContent ?? ''`)) || 'une prise'));
          return none(found);
        },
      );
      await run(
        `Cadres vides : le cadre vide de la bobine est celui du Studio (${width} × ${height})`,
        () => until(() => js(emptyNow), 3000),
        async () => {
          await wait(400);
          const studio = await js(LOOK(false)),
            studioShot = await shoot();
          if (!(await toReel())) return none(['Origine sur la bobine ne la montre pas à l’écran']);
          await wait(400);
          const reel = await js(LOOK(true)),
            reelShot = await shoot();
          await toScreen();
          await until(async () => (await screenNow()) === 'media', 3000);
          if (!studio || !reel) return none(['un cadre vide introuvable : ' + JSON.stringify({ studio, reel })]);
          await keep(studioShot, `cadre vide studio ${width}x${height}`);
          await keep(reelShot, `cadre vide bobine ${width}x${height}`);
          const found = [],
            differ = (what, a, b) => a !== b && found.push(`${what} : « ${a} » au Studio, « ${b} » sur la bobine`);
          differ('le cadre', studio.frame, reel.frame);
          differ('la scène autour', studio.scene, reel.scene);
          differ('l’écriture du milieu', studio.writing, reel.writing);
          if (!/^rgba\(0, 0, 0, 0\) \| 0px$/.test(reel.layer)) found.push('un voile sur le cadre de la bobine : ' + reel.layer);
          differ('les repères du cadre', studio.marks, reel.marks);
          if (reel.glyph) found.push('l’Éclipse reste au milieu de la bobine vide');
          // (22/12, maquette) « À créer » : le format et la taille sont sur leur bouton, dessous.
          for (const [name, look] of [['le Studio', studio], ['la bobine', reel]]) if (look.words !== 'À créer') found.push(name + ' vide dit « ' + look.words + ' »');
          for (const [name, look] of [['Studio', studio], ['bobine', reel]])
            if (look.off.some(value => Math.abs(value) > 1)) found.push(`le format n’est pas au milieu (${name}) : ${look.off.join(', ')}`);
          // Inside both frames, under their middle (never on the format), and in the scene at the left of both when both
          // leave it there.
          const left = Math.max(studio.at[0], reel.at[0]), right = Math.min(studio.at[2], reel.at[2]),
            low = Math.round(Math.min(studio.at[3], reel.at[3]) - 0.25 * (studio.at[3] - studio.at[1])),
            points = [[Math.round((left + right) / 2), low]],
            room = Math.min(studio.at[0], reel.at[0]) - Math.max(studio.stage[0], reel.stage[0]);
          if (room >= 16) points.push([Math.round(Math.max(studio.stage[0], reel.stage[0]) + room / 2), low]);
          const seen = [await colours(studioShot, points), await colours(reelShot, points)],
            near = (a, b) => a.every((value, index) => Math.abs(value - b[index]) <= 1.5);
          if (right - left < 12 || !seen[0] || !seen[1]) found.push('les couleurs ne se lisent pas');
          else
            for (const [index, what] of ['le noir du cadre', 'la scène autour'].slice(0, points.length).entries())
              if (!near(seen[0][index], seen[1][index]))
                found.push(`${what} : ${seen[0][index].join(', ')} au Studio, ${seen[1][index].join(', ')} sur la bobine`);
          return none(found);
        },
      );
    }
    await run(
      'Cadres vides : la bobine vide retirée',
      async () => {
        await call('montages/remove', { project: here ?? 'inbox', id: bobine.id });
        await send('Page.reload');
        await wait(2000);
        return true;
      },
      () => js(`Boolean(document.getElementById('studio-open'))`),
      { within: 10000 },
    );
    await sizeTo(1440, 900);
  }
  async function loupe() {
    const drawn = await js(`(() => {
      const draw = (size, high = size) => {
        const canvas = Object.assign(document.createElement('canvas'), { width: size, height: high }),
          context = canvas.getContext('2d');
        context.fillStyle = '#c98f7a';
        context.fillRect(0, 0, size, high);
        context.fillStyle = '#221e24';
        context.beginPath();
        context.arc(size * 0.42, high * 0.4, high * 0.12, 0, 7);
        context.fill();
        return canvas.toDataURL('image/png').split(',')[1] || null;
      };
      const small = draw(96), large = draw(1536), wide = draw(1344, 768);
      return small && large && wide ? { small, large, wide } : null;
    })()`).catch(() => null);
    if (!drawn) return void console.log('Loupe sautée : ce navigateur ne dessine pas d’image.');
    const conversation = randomUUID(),
      takes = { small: randomUUID(), large: randomUUID() };
    // (0.6.261) What the actions of a take can do, said by this page (above): Agrandir, not Animer.
    await send('Fetch.enable', { patterns: [{ urlPattern: '*/api/studio', requestStage: 'Request' }, { urlPattern: '*/api/tools/actions', requestStage: 'Request' }] });
    await mkdir(join(data, 'output', 'image'), { recursive: true });
    for (const name of ['small', 'large', 'wide'])
      await writeFile(join(data, 'output', 'image', `verification-${name}.png`), Buffer.from(drawn[name], 'base64'));
    for (const [name, side, take] of [['small', 96, 1], ['large', 1536, 2]])
      await putTake({
        id: takes[name],
        conversationId: conversation,
        provider: 'native',
        mediaType: 'image',
        workflowId: 'verification',
        workflowName: name === 'large' ? 'SeedVR2' : 'Vérification',
        prompt: 'Une image à agrandir',
        parameters:
          name === 'large'
            ? { pipeline: 'seedvr2', references: [{ role: 'source_image', output_id: takes.small, output_index: 0 }] }
            : { width: side, height: side },
        createdAt: new Date(Date.now() + take * 1000).toISOString(),
        outputs: [{ source: { filename: `verification-${name}.png`, subfolder: 'image', type: 'output' }, take, width: side, height: side }],
      });
    await takeIn();
    const { token } = await (await fetch(app.url + '/api/bootstrap?brief=1')).json(),
      response = await fetch(app.url + '/api/history/save', {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: conversation,
          messages: [
            { role: 'user', content: 'Une image agrandie à regarder' },
            ...['small', 'large'].flatMap((name, index) => [
              { role: 'assistant', content: '', tool_calls: [{ id: 'call_' + index, type: 'function', function: { name: 'create_image', arguments: '{}' } }] },
              { role: 'tool', tool_call_id: 'call_' + index, content: JSON.stringify({ status: 'done', run_id: takes[name], studio: true }) },
            ]),
          ],
        }),
      });
    if (!response.ok) throw new Error(`history/save : ${response.status} ${await response.text()}`);
    // (0.6.261) An image in 16:9 in a conversation of its own: at 1280 × 720 its frame leaves no room at its right. Made
    // by a model the Studio has (Krea 2, shipped): its settings put back, its frame in 16:9 (else in the format of
    // before, the image inside it).
    const landscape = randomUUID(),
      wideTake = randomUUID();
    await putTake({
      id: wideTake,
      conversationId: landscape,
      provider: 'native',
      mediaType: 'image',
      workflowId: 'fefb88eb-8311-4409-b636-6efbb42e952c',
      workflowName: 'Krea 2',
      prompt: 'Une image en paysage',
      parameters: { width: 1344, height: 768 },
      createdAt: new Date(Date.now() + 3000).toISOString(),
      outputs: [{ source: { filename: 'verification-wide.png', subfolder: 'image', type: 'output' }, take: 3, width: 1344, height: 768 }],
    });
    await takeIn();
    const savedWide = await fetch(app.url + '/api/history/save', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        id: landscape,
        messages: [
          { role: 'user', content: 'Une image en paysage à regarder' },
          { role: 'assistant', content: '', tool_calls: [{ id: 'call_wide', type: 'function', function: { name: 'create_image', arguments: '{}' } }] },
          { role: 'tool', tool_call_id: 'call_wide', content: JSON.stringify({ status: 'done', run_id: wideTake, studio: true }) },
        ],
      }),
    });
    if (!savedWide.ok) throw new Error(`history/save : ${savedWide.status} ${await savedWide.text()}`);
    const opened = title => () => talkInPanel(title);
    // (The page comes back where it was, in the Studio.)
    await run('rechargement avec une image agrandie', () => send('Page.reload').then(() => wait(2000)), () => js(`Boolean(document.getElementById('studio-open'))`));
    await run('conversation à l’image agrandie', opened('Une image agrandie'), () => js(`document.querySelectorAll('#messages .creation').length >= 1`), { within: 3000 });
    const shown = `(() => {
      const box = element => element?.getBoundingClientRect(),
        image = document.querySelector('#studio-view .studio-frame-result'),
        size = document.querySelector('#studio-view .studio-frame-size'),
        compare = document.querySelector('#studio-view .studio-bar-acts .output-action-compare'),
        loupe = document.querySelector('#studio-view .studio-loupe');
      return JSON.stringify({
        image: image && image.complete && image.naturalWidth ? [box(image).left, box(image).top, box(image).right, box(image).bottom] : null,
        size: size && !size.hidden ? [size.textContent, box(size).right, box(size).bottom, getComputedStyle(size).fontFamily] : null,
        // (0.6.868) The actions stand in a column at the right of the media: « Comparer » under the last of them.
        compare: compare && [compare.getAttribute('aria-pressed'), Math.round(Math.max(box(compare).left - box(compare.previousElementSibling).right, box(compare).top - box(compare.previousElementSibling).bottom))],
        loupe: loupe && !loupe.hidden ? [box(loupe).left, box(loupe).top, box(loupe).width, box(loupe).height, getComputedStyle(loupe).borderRadius,
          [...loupe.querySelectorAll('img')].map(item => item.getAttribute('src').includes(${JSON.stringify(takes.small)}) || item.getAttribute('src').includes('verification-small') ? 'avant' : 'après'),
          loupe.querySelector('img').style.width] : null,
      });
    })()`;
    let seen = null;
    const look = async () => (seen = JSON.parse(await js(shown)));
    const ready = `(() => { const image = document.querySelector('#studio-view .studio-frame-result'); return Boolean(image?.complete && image.naturalWidth && document.querySelector('#studio-view .studio-frame-size:not([hidden])')); })()`;
    await run(
      'Studio : la taille et « Comparer » d’une image agrandie',
      async () => {
        await click('#studio-open');
        await wait(1200);
        // (0.6.600) Image: Vidéo is the first tab now.
        await click('#studio-kinds .kind-tab[data-mode="image"]');
        // (Its file read: its size is that of the file.)
        await until(() => js(ready), 4000);
      },
      async () => {
        await look();
        if (!seen.image || !seen.size || !seen.compare) {
          problems.push([step, 'état', 'l’image agrandie, sa taille ou « Comparer » manque : ' + JSON.stringify(seen)]);
          return false;
        }
        const wanted = [];
        if (seen.size[0] !== '1536 × 1536') wanted.push('la taille de l’image agrandie est fausse : ' + seen.size[0]);
        // At its bottom right corner, inside it (10 px).
        const [right, bottom] = [seen.image[2] - seen.size[1], seen.image[3] - seen.size[2]];
        if (!(right >= 6 && right <= 14 && bottom >= 6 && bottom <= 14))
          wanted.push(`la taille n’est pas au coin de l’image (${Math.round(right)}, ${Math.round(bottom)})`);
        if (!/mono/i.test(seen.size[3])) wanted.push('la taille n’est pas en mono');
        if (seen.compare[0] !== 'true') wanted.push('« Comparer » n’est pas enfoncé au départ');
        // (0.6.600) After the actions (0.6.868: under them, in their column): never over them.
        if (!(seen.compare[1] >= 0)) wanted.push('« Comparer » passe sur les actions : ' + seen.compare[1]);
        for (const what of wanted) problems.push([step, 'état', what]);
        return wanted.length === 0;
      },
    );
    const pointer = (x, y) => send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y }),
      middle = () => (seen.image ? { x: Math.round((seen.image[0] + seen.image[2]) / 2), y: Math.round((seen.image[1] + seen.image[3]) / 2) } : { x: 5, y: 790 }),
      lens = `document.querySelector('#studio-view .studio-loupe')?.hidden === false`;
    await run(
      'Studio : la loupe sous le pointeur',
      async () => {
        await look();
        if (!seen.image) return false;
        await pointer(middle().x, middle().y);
        await until(() => js(lens), 2000);
      },
      async () => {
        const { x, y } = middle();
        await look();
        if (!seen.loupe) return false;
        const [left, top, width, height, round, halves, scale] = seen.loupe,
          wanted = [];
        if (Math.abs(left + width / 2 - x) > 2 || Math.abs(top + height / 2 - y) > 2) wanted.push('la loupe n’est pas centrée sur le pointeur');
        if (width !== 200 || height !== 200 || round !== '50%') wanted.push(`la loupe n’est pas ronde de 200 px (${width} × ${height}, ${round})`);
        if (halves.join(' ') !== 'avant après') wanted.push('la loupe ne montre pas l’originale à gauche : ' + halves.join(' '));
        if (scale !== '1536px') wanted.push('la loupe n’est pas à 100 % : ' + scale);
        for (const what of wanted) problems.push([step, 'état', what]);
        return wanted.length === 0;
      },
    );
    // (0.6.262) Near the left edge of the image: whole above the page (popover="manual"), still centred on the pointer,
    // past the frame. In the frame, the frame, the stage and the block of the screen cut it: at 12 px from the edge,
    // 92 px of its 200 were gone, and the image of before with them.
    await run(
      'Studio : la loupe au bord de l’image, entière au-dessus de la page',
      async () => {
        await look();
        if (!seen.image) return false;
        await pointer(Math.round(seen.image[0] + 12), middle().y);
        await until(() => js(lens), 2000);
      },
      async () => {
        const [open, left, top, width, frameLeft] = JSON.parse(
          await js(`(() => {
            const loupe = document.querySelector('#studio-view .studio-loupe'), box = loupe?.getBoundingClientRect();
            return JSON.stringify([Boolean(loupe?.matches(':popover-open')), box?.left, box?.top, box?.width, document.querySelector('#studio-view .studio-frame')?.getBoundingClientRect().left]);
          })()`),
        );
        const x = Math.round(seen.image[0] + 12),
          wanted = [];
        if (!open) wanted.push('la loupe n’est pas au-dessus de la page (popover)');
        if (Math.abs(left + width / 2 - x) > 2 || Math.abs(top + width / 2 - middle().y) > 2) wanted.push('la loupe n’est pas centrée sur le pointeur au bord de l’image');
        if (!(left < frameLeft)) wanted.push('la loupe ne passe pas le bord du cadre');
        for (const what of wanted) problems.push([step, 'état', what]);
        return wanted.length === 0;
      },
    );
    await run(
      'Studio : « Comparer » relâché, plus de loupe',
      async () => {
        await click('#studio-view .studio-bar-acts .output-action-compare');
        await pointer(middle().x + 4, middle().y + 4);
      },
      async () => (await look()) && !seen.loupe && seen.compare?.[0] === 'false', { soon: true },
    );
    await run(
      'Studio : « Comparer » de nouveau, la loupe revient, puis s’en va hors de l’image',
      async () => {
        await click('#studio-view .studio-bar-acts .output-action-compare');
        await pointer(middle().x, middle().y);
        const back = await until(() => js(lens), 2000);
        await pointer(5, 790);
        return back;
      },
      async () => (await look()) && !seen.loupe && seen.compare?.[0] === 'true', { soon: true },
    );
    await rail();
    await run('Chat (image agrandie)', () => click('#chat-open'), view('chat'), { soon: true });
  }
  /**
   * (22/12) La file du serveur, vue du Studio : une création en cours (imitée : `creation`), trois demandées à la suite ;
   * la première ratée garde sa ligne et sa raison ; « Arrêter », la suivante part ; une ligne retirée, la file vidée. Son
   * bloc en tête des Prises, entier, aux quatre tailles ; le métal sur la scène, où elle en est au-dessus du bouton.
   */
  async function studioQueue() {
    const sized = (width, height) =>
        send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false }),
      write = text =>
        js(`(() => {
          const area = document.getElementById('studio-prompt');
          if (!area) return false;
          area.value = ${JSON.stringify(text)};
          area.dispatchEvent(new Event('input', { bubbles: true }));
          return true;
        })()`),
      // Ce que dit le bloc de la file, en tête des Prises : ses mots, ses lignes, entières dans le panneau.
      block = () =>
        js(`(() => {
          const own = document.querySelector('#bobine-view .prises-studio .file-studio');
          if (!own || own.hidden || !own.getClientRects().length) return null;
          const box = own.getBoundingClientRect(), panel = own.closest('.prises-studio').getBoundingClientRect(), found = [];
          if (box.left < panel.left - 0.5 || box.right > panel.right + 0.5 || box.bottom > panel.bottom + 0.5) found.push('la file sort des Prises');
          for (const text of own.querySelectorAll('.coupe'))
            if (text.scrollWidth > text.clientWidth + 1 && !text.dataset.tip) found.push('« ' + text.textContent + ' » coupé, sans bulle');
          for (const button of own.querySelectorAll('button')) if (!button.getAttribute('aria-label') && !button.textContent.trim()) found.push('un bouton sans nom');
          return { mots: own.querySelector('.file-tete span')?.textContent, lignes: [...own.querySelectorAll('.file-ligne')].map(line => (line.dataset.etat === 'echec' ? 'Échec · ' : '') + line.querySelector('.coupe').textContent), found };
        })()`),
      says = async (mots, lignes) => {
        const seen = await until(async () => {
          const read = await block();
          return read && read.mots === mots && read.lignes.length === lignes.length && read.lignes.every((line, at) => line.startsWith(lignes[at])) ? read : false;
        }, 4000);
        if (!seen) problems.push([step, 'état', 'la file : ' + JSON.stringify(await block())]);
        for (const what of seen?.found ?? []) problems.push([step, 'état', what]);
        return Boolean(seen) && !seen.found.length;
      },
      button = () => js(`document.querySelector('#studio-view .studio-go-label')?.textContent ?? ''`),
      how = () => js(`document.querySelector('#studio-view .studio-avance-mot')?.textContent ?? ''`),
      press = name => js(`(() => { const found = [...document.querySelectorAll('.file-studio button')].find(item => item.getAttribute('aria-label') === ${JSON.stringify('%')}.replace('%', ${JSON.stringify(name)}) || item.textContent.trim() === ${JSON.stringify(name)}); found?.click(); return Boolean(found); })()`);
    const kept = [
      { urlPattern: '*/api/studio', requestStage: 'Request' },
      { urlPattern: '*/api/tools/actions', requestStage: 'Request' },
    ];
    creation = { asked: [], job: null, proposal: null, fail: '', file: { pause: false, max: 20, elements: [] } };
    await send('Fetch.enable', {
      patterns: [
        ...kept,
        ...['action', 'revise', 'execute', 'job*', 'cancel'].map(name => ({ urlPattern: '*/api/tools/' + name })),
        { urlPattern: '*/api/file*' },
        { urlPattern: '*/api/status*', requestStage: 'Response' },
      ],
    });
    const first = 'Un vieux pêcheur répare son filet sur le ponton, lumière dorée du matin',
      three = [
        'La même scène à la tombée de la nuit, une lanterne posée sur le filet',
        'Le pêcheur lance son filet, la caméra recule lentement vers le large, des mouettes passent au-dessus de lui',
        'Clapotis de l’eau contre le ponton',
      ],
      start = text => text.slice(0, 24);
    await run(
      'Studio : une création en cours, « Créer ensuite », où elle en est au-dessus, le métal sur la scène',
      async () => {
        await sized(1440, 900);
        await click('#studio-open');
        await wait(800);
        await click('#studio-kinds .kind-tab[aria-label="Image"]');
        if (!(await write(first))) return false;
        await wait(100);
        return click('#studio-view .studio-go');
      },
      async () =>
        (await button()) === 'Créer ensuite' && (await how()) === '46 %' &&
        js(`(() => {
          const frame = document.querySelector('#studio-view .studio-frame'), live = frame?.querySelector('.studio-en-cours .metal'), stop = document.querySelector('#studio-view .studio-avance .studio-stop'),
            tile = document.querySelector('#bobine-view .montage-take.is-coming .studio-en-cours');
          return Boolean(live && stop && tile) && Math.abs(live.getBoundingClientRect().width - frame.getBoundingClientRect().width) < 3;
        })()`),
      { within: 5000 },
    );
    for (const [width, height] of [[1440, 900], [1168, 788], [1280, 720], [1912, 948]])
      await run(
        `Studio : ${width === 1440 ? 'trois demandes à la suite' : 'la file'}, en tête des Prises (${width} × ${height})`,
        async () => {
          await sized(width, height);
          await wait(300);
          if (width !== 1440) return true;
          for (const text of three) {
            if (!(await write(text))) return false;
            await wait(100);
            if (!(await click('#studio-view .studio-go.is-next'))) return false;
            await wait(250);
          }
          return true;
        },
        async () => (await says('3 en attente', three.map(start))) && (await js(PANEL_FIT)).length === 0,
      );
    await sized(1440, 900);
    await run('Studio : la file mise en pause, puis reprise', () => press('Mettre en pause'), async () => (await says('3 en attente, en pause', three.map(start))) && (await press('Reprendre')) && says('3 en attente', three.map(start)));
    await run(
      'Studio : une création ratée garde sa ligne et sa raison, la suivante se fait',
      async () => {
        creation.fail = 'Le modèle n’a pas pu être chargé.';
        return true;
      },
      async () =>
        (await says('2 en attente', ['Échec · ' + start(first), ...three.slice(1).map(start)])) &&
        /Le modèle n’a pas pu être chargé/.test(await js(`document.querySelector('.file-ligne[data-etat="echec"] .coupe')?.dataset.tip ?? ''`)),
    );
    await run('Studio : « Arrêter », la suivante part', () => click('#studio-view .studio-avance .studio-stop'), () => says('1 en attente', ['Échec · ' + start(first), start(three[2])]));
    await run('Studio : la croix d’une ligne la retire', () => js(`(() => { const cross = document.querySelector('.file-ligne[data-etat="attend"] button[aria-label="Retirer"]'); cross?.click(); return Boolean(cross); })()`), () => says('Une ratée', ['Échec · ' + start(first)]));
    await run(
      'Studio : « Vider la file », « Créer » de nouveau',
      async () => (await press('Vider la file')) && click('#studio-view .studio-avance .studio-stop'),
      async () => (await until(async () => (await block()) === null && (await button()) === 'Créer', 4000)) !== false,
    );
    await send('Fetch.enable', { patterns: kept });
    await wait(300);
    creation = null;
    await write('');
  }
  /**
   * (0.6.474, étude du 27/11) « Générer » stays under the pointer (défaut 2): the Sortie as tall in a project full as
   * in an empty one, the line above the buttons kept, empty or not (a failure said under them put « Générer » 50 px
   * higher at 1280 × 720, 31 px at 1912 × 948). The head of the Archives stays at the top as its sheet scrolls (défaut
   * 8). A prompt written in a conversation not begun stays when its project changes (défaut 3). After the loupe: the
   * Studio with the tools given, its project full (the takes of the clips and of the loupe). (0.6.474, with 0.6.480)
   * « Télécharger » where « Générer » is, and the glass of the engine that starts: what a model not on this computer
   * lacks was said under the buttons (they stood 39.5 px higher than « Générer »), and, without that line, the screen
   * of « Le moteur démarre… » was 23 px taller than once the engine was ready.
   */
  /**
   * (0.6.602, l'atelier, étape 2) The pill of the conversation in the bar of the Studio and of the Archives (not in the
   * Chat), the dictation beside it; (0.6.875, « Scope ») at the right of the three places, before the model; its click opens the small window over the page, whole in the window at the four
   * sizes, its head (name, « Ouvrir dans Chat », « Réduire »), its input that follows what is looked at; Échap folds it.
   */
  /**
   * (0.6.640) The dark glass of the Chat, then (0.6.875, « Scope », his word of 12/12: « ça me plaît beaucoup ») no glass
   * at all: in the rooms Salle, Lavande and Velours, the conversation is laid on the room. The box where one writes
   * and a recent conversation are a white veil of 4 %, the bubble of the user one of 7 %, a take of an answer is bare
   * with a line under it, the pill of the engine is bare; nothing is blurred; the small lines in the secondary grey of
   * the room; Envoyer in the full ivory of « Créer » when there is something to send, as before when there is nothing.
   * The conversation of the clips, then the welcome. The small window of the Studio is checked in its own steps
   * (conversationCorner).
   */
  const GLASS_LOOK = surfaces => `(() => {
    const root = getComputedStyle(document.documentElement), found = [];
    const hex = name => {
      const value = root.getPropertyValue(name).trim().slice(1);
      return [0, 2, 4].map(at => parseInt(value.slice(at, at + 2), 16));
    };
    const grey = hex('--grey-1');
    // A colour as the browser gives it: rgb(), rgba() or color(srgb …) (what color-mix leaves).
    const colour = text => {
      const legacy = text.match(/^rgba?\\(([^)]*)\\)$/), srgb = text.match(/^color\\(srgb ([^)]*)\\)$/);
      const parts = (legacy ?? srgb)?.[1].split(/[\\s,/]+/).filter(Boolean).map(Number);
      if (!parts) return null;
      const scale = srgb ? 255 : 1;
      return [parts[0] * scale, parts[1] * scale, parts[2] * scale, parts[3] ?? 1];
    };
    const near = (text, rgb, alpha) => {
      const c = colour(text);
      return Boolean(c) && rgb.every((value, at) => Math.abs(c[at] - value) <= 0.6) && Math.abs(c[3] - alpha) <= 0.01;
    };
    // (0.6.875, « Scope ») No glass any more: a field is a white veil of 4 %, a key one of 7 % (they take the tint of
    // the room), the rest is bare on the room; nothing is blurred.
    const wanted = {
      field: [[255, 255, 255], 0.04],
      // (0.6.896) Where one writes: lit a little under the pointer and while the cursor is in it, a fine line around
      // it then.
      write: [[255, 255, 255], 0.04],
      key: [[255, 255, 255], 0.07],
      bare: [[0, 0, 0], 0],
      // (22/12, maquette) LE noir : la barre du haut, la saisie, les récentes ; un filet autour, sans flou.
      noir: [[9, 9, 8], 0.76],
    };
    for (const [label, selector, kinds] of ${JSON.stringify(surfaces)}) {
      const element = document.querySelector(selector);
      if (!element || !element.getClientRects().length) {
        found.push(label + ' : absent');
        continue;
      }
      const style = getComputedStyle(element), said = what => found.push(label + ' : ' + what);
      for (const kind of kinds) {
        const lit = kind === 'write' && element.matches(':hover, :focus-within');
        if (lit && !near(style.backgroundColor, [255, 255, 255], 0.062)) said('fond éclairé ' + style.backgroundColor);
        if (lit && element.matches(':focus-within') && !/^rgba\\(255, 255, 255, 0\\.2\\) 0px 0px 0px 1px inset$/.test(style.boxShadow))
          said('filet de la saisie ' + style.boxShadow);
        if (!lit && kind in wanted && !near(style.backgroundColor, ...wanted[kind])) said('fond ' + style.backgroundColor);
        if (kind === 'flat' && style.backdropFilter !== 'none') said('flou ' + style.backdropFilter);
        // (A take of an answer: a line under it, nothing around.)
        if (kind === 'line' && !/^rgba\\(255, 255, 255, 0\\.075\\) 0px -1px 0px 0px inset$/.test(style.boxShadow))
          said('filet ' + style.boxShadow);
        if (kind === 'edgeless' && style.borderTopWidth !== '0px' && !near(style.borderTopColor, [0, 0, 0], 0))
          said('trait ' + style.borderTopWidth + ' ' + style.borderTopColor);
        if (kind === 'grey' && !near(style.color, grey, 1)) said('gris ' + style.color);
        if (kind === 'second' && !near(style.color, [194, 190, 182], 1)) said('second gris ' + style.color);
        if (kind === 'fil' && !/^rgba\\(238, 232, 222, 0\\.(08[56]|24)\\) 0px 0px 0px 1px inset$/.test(style.boxShadow)) said('filet autour ' + style.boxShadow);
      }
    }
    return found;
  })()`;
  // Each room of the three, then the one of before; what is wrong, said with its room.
  const inRooms = async surfaces => {
    const wrong = [],
      before = await js(`document.documentElement.dataset.room ?? ''`);
    for (const room of ['salle', 'lavande', 'velours']) {
      await js(`document.documentElement.dataset.room = ${JSON.stringify(room)}`);
      // (A button changes its colours in 0.15 s: read once it is done.)
      await wait(300);
      for (const what of await js(GLASS_LOOK(surfaces))) wrong.push(room + ' · ' + what);
    }
    await js(`(() => { const root = document.documentElement, room = ${JSON.stringify(before)};
      if (room) root.dataset.room = room; else delete root.dataset.room; })()`);
    for (const what of wrong) problems.push([step, 'état', what]);
    return wrong.length === 0;
  };
  // (23/12, la 0.7.232) La page rechargée sur un fil dont une réponse cite « #ref1 » et une prise : le démarrage
  // redessinait le fil avant que les références soient déclarées, et le fil s'arrêtait là, avec un avis. Tout le fil
  // revient, le message d'après compris ; et l'accueil s'en va : son exemple ne s'écrit pas sur les boutons de la saisie.
  async function filRecite() {
    const gardait = await keptForAStep(true),
      dits = () => js(`[...document.querySelectorAll('#messages > .message > .message-body')].map(body => body.textContent.trim().slice(0, 9)).join(' | ')`),
      attendu = 'Que montr | #ref1 mon | Merci, et | De rien.';
    await development('history/save', {
      id: randomUUID(),
      // (Au panneau, une conversation enregistrée porte ses premiers mots.)
      messages: [
        { role: 'user', content: 'Que montre #ref1 ?' },
        { role: 'assistant', content: '#ref1 montre un fond vert, comme la prise 1.' },
        { role: 'user', content: 'Merci, et ensuite ?' },
        { role: 'assistant', content: 'De rien.' },
      ],
      incomplete: false,
      projectId: 'inbox',
    });
    await run('Fil qui cite une référence et une prise : ouvert', async () => (await reloaded()) && talkInPanel('Que montre'), async () => (await dits()) === attendu, { within: 5000 });
    await run('Fil qui cite : la page rechargée le rend entier, sans avis ni exemple d’accueil', reloaded, async () => {
      const wrong = [], vu = await dits();
      if (vu !== attendu) wrong.push('le fil : ' + vu);
      const reste = await js(`[document.getElementById('notice').hidden ? '' : document.getElementById('notice-text').textContent,
        document.getElementById('prompt-example').checkVisibility() ? 'l’exemple de l’accueil est là' : ''].filter(Boolean).join(' ; ')`);
      if (reste) wrong.push(reste);
      if (wrong.length) problems.push([step, 'état', wrong.join(' ; ')]);
      return !wrong.length;
    });
    // (23/12) Écrit et envoyé pendant le démarrage, dès que la page a sa clé, ou à l'instant où elle dit la saisie prête : elle
    // remettait ensuite l'onglet gardé par-dessus, et la conversation partie n'était plus à l'écran.
    const envoyerDes = async (piece, texte, reponse) => {
      simulated = { replies: [stream([{ choices: [{ delta: { content: reponse } }] }, { choices: [{ delta: {}, finish_reason: 'stop' }] }])] };
      await send('Fetch.enable', {
        patterns: [
          { urlPattern: '*/api/tours*', requestStage: 'Request' },
          { urlPattern: '*/api/status*', requestStage: 'Response' },
        ],
      });
      const { identifier } = await send('Page.addScriptToEvaluateOnNewDocument', {
        source: `new MutationObserver((vu, veille) => {
          if (!document.documentElement.dataset.pret?.split(' ').includes('${piece}')) return;
          veille.disconnect();
          const saisie = document.getElementById('prompt');
          saisie.value = '${texte}';
          saisie.dispatchEvent(new Event('input', { bubbles: true }));
          document.getElementById('chat-form').requestSubmit();
        }).observe(document, { subtree: true, attributes: true, attributeFilter: ['data-pret'] });`,
      });
      const prete = await reloaded();
      await send('Page.removeScriptToEvaluateOnNewDocument', { identifier });
      return prete;
    };
    const partiIci = async fil => (await dits()) === fil && (await js(`document.getElementById('prompt').value`)) === '';
    await run(
      'Démarrage : un message envoyé avant la fin part dans la conversation gardée, et y reste à l’écran',
      () => envoyerDes('barre', 'Et la suite ?', 'La suite.'),
      () => partiIci(attendu + ' | Et la sui | La suite.'),
      { within: 9000 },
    );
    // Dans une conversation neuve, son onglet gardé vide.
    await run(
      'Démarrage : un message envoyé dès que la saisie est prête reste à l’écran, dans une conversation neuve aussi',
      async () => {
        await newTalkIn('Default project');
        await newTalkCame();
        await js(`addEventListener('pagehide', () => sessionStorage.clear()); 0`);
        return envoyerDes('saisie', 'Bonjour.', 'Bonjour à vous.');
      },
      () => partiIci('Bonjour. | Bonjour à'),
      // (Les réponses imitées ne sont pas au serveur : la page voudrait demander avant de se recharger.)
      { within: 9000, allowed: /beforeunload/ },
    );
    simulated = null;
    await send('Fetch.disable');
    await putBack(gardait);
  }
  async function chatGlass() {
    const box = ['La saisie', '#chat-form.composer', ['noir', 'flat', 'edgeless', 'fil']];
    await run(
      'Chat : la conversation en Salle, Lavande et Velours, posée sur la salle (0.6.875)',
      () => js(`document.body.dataset.view === 'chat' && document.querySelector('#messages .message.user') !== null`),
      () =>
        inRooms([
          box,
          ['La bulle', '#messages .message.user .message-body', ['noir', 'flat', 'edgeless']],
          ['Le niveau de réflexion', '#chat-form #effort-choice-text', ['second']],
        ]),
    );
    // (0.6.875) Envoyer: lit, the full ivory of « Créer » and a dark arrow; dimmed, as before. (Whether this copy lets a
    // message go or not, the button is lit and dimmed here, then given back as it was.)
    await run(
      'Chat : Envoyer plein puis vide (0.6.875)',
      () => js(`Boolean(document.getElementById('send'))`),
      () =>
        js(`(() => {
          // (The page greys Envoyer again whenever it looks at the box, and the colours change in 0.15 s: read after a
          // wait, the lit colour was sometimes the dimmed one. Both are read at once, their transition put aside.)
          const send = document.getElementById('send'), was = send.disabled, look = () => getComputedStyle(send),
            eased = send.style.transition;
          send.style.transition = 'none';
          send.disabled = false;
          const lit = [look().backgroundColor, look().color].join(' ');
          send.disabled = true;
          const dimmed = look().backgroundColor;
          send.disabled = was;
          send.style.transition = eased;
          return lit === 'rgb(238, 232, 222) rgb(11, 11, 10)' && dimmed === 'rgba(238, 232, 222, 0.075)';
        })()`),
    );
    // (21/12) What Moodix is doing takes what the folder and the model leave it: they keep their width, the sentence is
    // cut first, whole in its bubble; one line, nothing out of the box. (Written in the page, read at once, given back.)
    await run(
      'Chat : une longue phrase de la saisie laisse leur place au dossier et au modèle, entière dans sa bulle',
      () => js(`Boolean(document.getElementById('compose-state'))`),
      () =>
        js(`(() => {
          const by = id => document.getElementById(id), state = by('compose-state'), folder = by('workspace-choice'), cancel = by('cancel'), send = by('send'),
            was = [state.textContent, folder.hidden, cancel.hidden, send.hidden, state.dataset.tip], box = id => by(id).getBoundingClientRect(),
            width = id => Math.round(box(id).width), wide = () => [width('attach'), width('workspace-choice'), width('model-choice')].join();
          folder.hidden = false; cancel.hidden = false; send.hidden = true; delete state.dataset.tip;
          state.textContent = '';
          const alone = wide(), high = Math.round(box('chat-form').height), said = [];
          for (const text of ['Préparation des images…', 'Le modèle se charge…', 'Une phrase bien plus longue que tout ce que Moodix écrit là aujourd’hui, pour voir ce qui cède']) {
            state.textContent = text;
            delete state.dataset.tip;
            state.dispatchEvent(new PointerEvent('pointerover'));
            const cut = state.scrollWidth > state.clientWidth + 1;
            if (wide() !== alone) said.push(alone + ' devient ' + wide());
            if (Math.round(box('chat-form').height) !== high) said.push('la saisie grandit');
            if (box('compose-state').left < box('model-choice').right || box('compose-state').right > box('cancel').left) said.push('se chevauchent');
            if (width('cancel') < 30 || box('dictate').right > box('chat-form').right) said.push('un bouton sort');
            if (cut !== (state.dataset.tip === text)) said.push(cut ? 'coupée sans bulle' : 'une bulle pour rien');
          }
          [state.textContent, folder.hidden, cancel.hidden, send.hidden] = was;
          if (was[4] === undefined) delete state.dataset.tip; else state.dataset.tip = was[4];
          return said.length ? said.join(' ; ') : true;
        })()`).then(wrong => {
          if (wrong !== true) problems.push([step, 'état', String(wrong)]);
          return wrong === true;
        }),
    );
    const film = '#prompt-icon:not([hidden]) > :is(.pi-film, .pi-picture)';
    await run(
      'Chat : l’accueil en Salle, Lavande et Velours, posé sur la salle (0.6.875)',
      () => newTalk(),
      async () => {
        // (On screen, not only drawn: the list of the welcome before stays in the page while a conversation is shown, and
        // a busy computer takes its time to bring the new one.)
        const recent = () => js(`Boolean(document.querySelector('#resume-list .resume-item')?.getClientRects().length)`);
        if (!(await until(recent, 3000))) return false;
        // (The icon under the box changes with the example: its box is looked at when the film or the image shows.)
        const icon = (await js(`Boolean(document.querySelector(${JSON.stringify(film)}))`))
          ? [['La boîte de l’icône', film, ['bare', 'flat']]]
          : [];
        return inRooms([
          box,
          ['Une conversation récente', '#resume-list .resume-item', ['noir', 'flat', 'edgeless', 'fil']],
          ['L’heure d’une récente', '#resume-list .resume-date', ['second']],
          ...icon,
        ]);
      }, { soon: true },
    );
  }
  async function conversationCorner() {
    const sizes = [
      [1280, 720],
      [1168, 788],
      [1440, 900],
      [1912, 948],
    ];
    const viewport = (width, height) =>
      send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
    // (21/12, maquette ; 23/12, l'endroit ouvert relié au bloc) The bar of the window, drawn by the page, 40 px at the top:
    // the three icons (18 px) in cases of 34 × 40, side by side, the first 26 px from the edge (its form does not touch the
    // corner of the block) and the last 11 px before the tabs; the button Chat · Studio 12 px after the tabs, 10 px before the buttons of the window, or before the edge in a browser; the face where one can go only.
    // Moodix AI (its capsule, until the ball of step 4) at the bottom right, 20 px from the edges, in the Studio and the
    // Archives; hidden in the Chat. The same in the Studio and the Archives, to the pixel.
    const CORNER = `(() => {
      const box = element => element.getBoundingClientRect(),
        bar = box(document.getElementById('window-bar')),
        icons = [...document.querySelectorAll('.barre-lieux > .bouton-icone')],
        cases = icons.map(box), inks = icons.map(icon => box(icon.querySelector('svg'))),
        tabs = box(document.getElementById('bar-tabs')),
        faces = [...document.querySelectorAll('.barre-ou')].filter(face => face.getClientRects().length),
        controls = document.querySelector('.barre-fenetre'),
        corner = document.getElementById('top'), k = corner && box(corner),
        pill = document.querySelector('#top > .boule#agent-open');
      let wrong = '';
      if (bar.top !== 0 || bar.height !== 40 || Math.abs(bar.width - innerWidth) > 0.5) wrong = 'la barre n’est pas en haut, sur 40 px';
      else if (icons.map(icon => icon.id).join() !== 'settings-open,thread-pill,library-open')
        wrong = 'les icônes ne sont pas dans l’ordre Paramètres, dossier, Archives';
      else if (cases.length !== 3 || cases.some(c => c.width !== 34 || c.height !== 40 || c.top !== 0))
        wrong = 'les trois icônes ne sont pas dans des cases de 34 × 40';
      else if (cases[0].left !== 26 || cases[1].left !== cases[0].right || cases[2].left !== cases[1].right)
        wrong = 'les cases ne sont pas à 26 px du bord et l’une contre l’autre';
      else if (inks.some((ink, i) => ink.width !== 18 || ink.height !== 18 || ink.left - cases[i].left !== 8 || ink.top !== 11))
        wrong = 'les icônes ne font pas 18 px au milieu de leur case';
      else if (tabs.left - cases[2].right !== 11) wrong = 'les onglets ne sont pas à 11 px des Archives';
      else if (faces.length !== 1) wrong = faces.length + ' faces montrées au lieu d’une';
      else if (Math.abs(box(faces[0]).height - 34) > 0.5 || box(faces[0]).left - tabs.right !== 12)
        wrong = 'Chat · Studio n’est pas à 12 px des onglets';
      else if (controls?.getClientRects().length ? box(controls).left - box(faces[0]).right !== 10 : innerWidth - box(faces[0]).right !== 10)
        wrong = 'Chat · Studio n’est pas à sa place à droite';
      else if (!pill || !k || Math.round(k.width) !== 58 || Math.round(k.height) !== 58 || getComputedStyle(pill).borderTopLeftRadius !== '50%')
        wrong = 'Moodix AI n’est pas la boule de 58 px';
      else if (Math.abs(innerWidth - k.right - 20) > 0.5 || Math.abs(innerHeight - k.bottom - 20) > 0.5)
        wrong = 'Moodix AI n’est pas en bas à droite, à 20 px des bords';
      // (Their bubble takes their title: help-tips.mjs.)
      else if (icons.some(icon => !icon.getAttribute('aria-label') || !(icon.title || icon.dataset.tip)) || !faces[0].textContent.trim())
        wrong = 'sans nom';
      else if (document.documentElement.scrollHeight > innerHeight + 1) wrong = 'la page défile';
      const round = value => Math.round(value * 100) / 100;
      return {
        wrong,
        face: faces[0]?.textContent.trim(),
        // (21/12) What is looked at: beside the microphone of the input (the capsule and its microphone are gone).
        look: Boolean(document.querySelector('#chat-form #dictate > .conv-look img')),
        // (The zone of the tabs ends 12 px before Chat · Studio, whose word changes: only its start is the same.)
        at: [...cases, k].map(b => [b.left, b.top, b.width, b.height].map(round).join(' ')).join(' · ') + ' · ' + round(tabs.left),
      };
    })()`;
    /** The page shown is `name`, its move over. */
    const arrived = name =>
      until(() => js(`document.body.dataset.view === '${name}' && !document.documentElement.dataset.viewMove`), 4000);
    await run(
      'Barre : les trois icônes, les onglets, Chat · Studio et Moodix AI à leur place, dans le Studio et les Archives ; dans le Chat la capsule cachée',
      async () => {
        // (A window of a take left open by the steps before: closed, as Échap would.)
        await js(`[...document.querySelectorAll('dialog[open]')].forEach(dialog => dialog.close())`);
        await click('#studio-open');
        await wait(600);
        await click('#studio-kinds .kind-tab[aria-label="Image"]');
        await wait(300);
      },
      async () => {
        const wrong = [],
          framed = await js(`document.documentElement.dataset.fenetre ?? ''`);
        await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 640, y: 400 });
        // (0.6.942) From one view to another, the bar never goes out, not even for an image.
        await js(`(() => { const bar = window.__barre = { low: 1, on: true };
          (function seen() {
            if (!bar.on) return;
            for (const part of document.querySelectorAll('.barre-lieux, .onglets, .barre-vers')) bar.low = Math.min(bar.low, Number(getComputedStyle(part).opacity));
            requestAnimationFrame(seen);
          })(); })()`);
        // In a browser, then in the window of Moodix; at the sizes of the screens and of his window.
        for (const frame of ['', 'cadre'])
          for (const [width, height] of [[1280, 720], [1270, 675], [1158, 675], [1912, 1020]]) {
            await js(`(() => { const root = document.documentElement;
              if (${JSON.stringify(frame)}) root.dataset.fenetre = ${JSON.stringify(frame)}; else delete root.dataset.fenetre; })()`);
            await viewport(width, height);
            const where = `${frame ? 'fenêtre de Moodix, ' : ''}${width} × ${height}`,
              seen = {};
            // (In the Studio already: its button is the Chat's.)
            for (const [name, button] of [['studio', null], ['library', '#library-open']]) {
              if (button) await tap(button);
              await arrived(name);
              await wait(200);
              seen[name] = await js(CORNER);
              if (seen[name].wrong) wrong.push(`${name === 'studio' ? 'Studio' : 'Archives'}, ${where} : ${seen[name].wrong}`);
            }
            // The face where one can go: the Chat from the Studio; in the Archives, the word it had.
            if (seen.studio.face !== 'Chat' || seen.library.face !== 'Chat')
              wrong.push(`${where} : le bouton dit « ${seen.studio.face} » dans le Studio et « ${seen.library.face} » dans les Archives`);
            if (seen.studio.at !== seen.library.at)
              wrong.push(`${where} : la barre change du Studio (${seen.studio.at}) aux Archives (${seen.library.at})`);
            // The Archives under the bar: their panel of filters at the top of the page, whole in it.
            const filters = await js(`(() => { const box = document.getElementById('library-filters').getBoundingClientRect();
              return [box.top, innerHeight - box.bottom].map(Math.round); })()`);
            if (filters[0] < 40 || filters[0] > 60 || filters[1] < 0)
              wrong.push(`Archives, ${where} : le panneau des filtres à ${filters[0]} px du haut, ${filters[1]} px du bas`);
            // Their icon again: back to the Studio, left for them.
            await tap('#library-open');
            await arrived('studio');
          }
        await js(`(() => { const root = document.documentElement;
          if (${JSON.stringify(framed)}) root.dataset.fenetre = ${JSON.stringify(framed)}; else delete root.dataset.fenetre; })()`);
        await viewport(1280, 720);
        await tap('#chat-open');
        await arrived('chat');
        // (23/12) Its transition over (0,12 s, chat/petit.css): under load, it began after the move of the view had ended.
        if (!(await until(() => js(`getComputedStyle(document.getElementById('top')).visibility === 'hidden'`), 1000))) wrong.push('la capsule se voit dans le Chat');
        if (await js(`document.getElementById('studio-open').textContent.trim() !== 'Studio' || !document.getElementById('studio-open').getClientRects().length || document.getElementById('chat-open').getClientRects().length > 0`))
          wrong.push('dans le Chat, le bouton ne dit pas « Studio »');
        const low = await js(`(() => { window.__barre.on = false; return window.__barre.low; })()`);
        if (low < 1) wrong.push('la barre s’atténue en changeant de lieu (' + Math.round(low * 100) + ' %)');
        await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 640, y: 400 });
        for (const what of wrong) problems.push([step, 'état', what]);
        return wrong.length === 0;
      },
    );
    // (21/12, Léo : « c'est pas responsive, là, c'est crop ») In the window not maximized, the frame of the page (its
    // edge, its round corners) begins under the bar and paints nothing over it: the 40 px of the bar are the same, to
    // the pixel, maximized (no frame) and not, at 100, 125 and 150 % and at several sizes (but Agrandir, which says
    // Restaurer when maximized); the frame is drawn under it. (23/12) The line
    // under the bar and the two round corners at the top of the page are the bar's own (decoupe.mjs), the same maximized or
    // not: the frame begins 14 px under the bar, where these corners end, with its sides and its foot only.
    await run(
      'Barre : entière dans la fenêtre non agrandie, le cadre de la page dessous, à 100, 125 et 150 %',
      () => true,
      async () => {
        const wrong = [],
          framed = await js(`document.documentElement.dataset.fenetre ?? ''`),
          frame = on => js(`(() => { document.documentElement.dataset.fenetre = ${on} ? 'cadre' : 'plein'; return true; })()`),
          shot = async (width, y, height) => {
            await wait(120);
            const { data } = await send('Page.captureScreenshot', {
              format: 'png',
              clip: { x: 0, y, width, height, scale: 1 },
            });
            return data;
          };
        const trait = async on => (await frame(on), js(`(() => { const own = getComputedStyle(document.querySelector('.barre')),
          line = document.querySelector('.decoupe-trait').getAttribute('d'), at = getComputedStyle(document.documentElement, '::after');
          return { own: own.boxShadow + ' ' + own.borderBottomWidth, line, ends: [1, -1].map(at => Number(line.match(/[\\d.]+/g).at(at))),
            frame: [at.top, at.borderTopWidth, at.boxShadow.includes('inset')].join(' ') }; })()`));
        // (Sous charge, un onglet qui vient de s'ouvrir glisse encore : le trait se lit une fois posé.)
        let pose = '';
        await until(async () => {
          const avant = pose;
          await wait(150);
          pose = await js(`document.querySelector('.decoupe-trait').getAttribute('d')`);
          return pose && pose === avant;
        }, 4000);
        // (24/12) Aucune image dessinée en 150 ms le disait posé à tort : le premier état est relu après l'autre, et les deux
        // recommencent tant que le trait bouge de lui-même entre les deux.
        let inFrame, bare;
        await until(async () => {
          inFrame = await trait(true);
          bare = await trait(false);
          return (await trait(true)).line === inFrame.line;
        }, 4000);
        if (inFrame.own !== 'none 0px' || bare.own !== 'none 0px') wrong.push('la barre a encore un filet à elle : ' + inFrame.own + ', ' + bare.own);
        if (!inFrame.line || inFrame.line !== bare.line) wrong.push('le trait du bloc n’est pas le même, fenêtre agrandie ou non');
        if (inFrame.frame !== '54px 0px false' || inFrame.ends.some(y => y !== 54)) wrong.push('le cadre ne commence pas là où finissent les coins de la barre : ' + inFrame.frame + ', ' + inFrame.ends);
        await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 640, y: 400 });
        // (What moves in the bar stopped for the pictures, the same instant in both: its animations, a ring that turns;
        // the pictures of the tabs hidden, a clip's is its film.)
        await send('Animation.enable');
        await send('Animation.setPlaybackRate', { playbackRate: 0 });
        await js(`(() => { for (const out of document.querySelectorAll('#bar-tabs .onglet-dit')) out.style.visibility = 'hidden'; return true; })()`);
        for (const scale of [1, 1.25, 1.5])
          for (const [width, height] of [[1158, 675], [1280, 720], [1912, 1020]]) {
            await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: scale, mobile: false });
            const where = `${width} × ${height} à ${Math.round(scale * 100)} %`;
            await frame(false);
            const before = await js(`Math.floor(document.querySelector('.barre-fenetre').getBoundingClientRect().left)`);
            let same = false,
              under = false,
              pair = [];
            // (Three tries: what still changes between two pictures.)
            for (let tour = 0; tour < 3 && !same; tour++) {
              await frame(false);
              const bare = await shot(before, 0, 40),
                bareUnder = await shot(width, 54, 12);
              await frame(true);
              const framedShot = await shot(before, 0, 40);
              same = framedShot === bare;
              under = (await shot(width, 54, 12)) !== bareUnder;
              pair = [bare, framedShot];
            }
            if (!same) wrong.push(`${where} : le cadre de la page recouvre la barre`);
            // (MOODIX_CHECK_SHOTS=<folder>: the two pictures of the bar that differ, to look at.)
            if (!same && process.env.MOODIX_CHECK_SHOTS)
              for (const [index, data] of pair.entries())
                await writeFile(join(process.env.MOODIX_CHECK_SHOTS, `barre ${index ? 'cadre' : 'plein'} ${width}x${height} ${scale}.png`), Buffer.from(data, 'base64'));
            if (!under) wrong.push(`${where} : le cadre de la page ne se voit pas sous la barre`);
            const bar = await js(`(() => { const box = document.getElementById('window-bar').getBoundingClientRect();
              return [box.top, box.height]; })()`);
            if (bar[0] !== 0 || bar[1] !== 40) wrong.push(`${where} : la barre à ${bar[0]} px du haut, sur ${bar[1]} px`);
          }
        await send('Animation.setPlaybackRate', { playbackRate: 1 });
        await send('Animation.disable');
        await js(`(() => { const root = document.documentElement;
          for (const out of document.querySelectorAll('#bar-tabs .onglet-dit')) out.style.visibility = '';
          if (${JSON.stringify(framed)}) root.dataset.fenetre = ${JSON.stringify(framed)}; else delete root.dataset.fenetre; return true; })()`);
        await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 720, deviceScaleFactor: 1, mobile: false });
        for (const what of wrong) problems.push([step, 'état', what]);
        return wrong.length === 0;
      },
    );
    // (23/12, maquette « l'endroit ouvert est relié au bloc ») The place open rises from the block into the bar, of one line:
    // one form at a time, over its tab or its icon (its foot 14 px on each side, 34 px high), of the matter of what it joins;
    // nothing of the conversation in it; at rest nothing is drawn.
    await run(
      'Barre : l’endroit ouvert relié au bloc, une seule forme à sa place, de la matière de son panneau ; au repos rien ne se dessine',
      () => true,
      async () => {
        const wrong = [],
          before = await js(`document.body.dataset.view`),
          FORM = `(() => {
            const shown = [...document.querySelectorAll('.decoupe > g > g')].filter(form => form.getAttribute('display') !== 'none'),
              joined = [...document.querySelectorAll('[data-relie]')], b = joined[0]?.getBoundingClientRect(), f = shown[0]?.getBBox(),
              [black, panel] = [...(shown[0]?.children ?? [])].map(path => Number(path.getAttribute('opacity')));
            return { count: shown.length, joined: joined.map(element => element.id || element.className).join(),
              off: b && f ? [f.x - Math.max(14, b.left - 14), f.x + f.width - b.right - 14, f.y - 6.5, f.y + f.height - 40].map(Math.abs) : [99],
              matter: panel ? 'panneau' : black ? 'noir' : 'fond' };
          })()`,
          look = async (name, id, matter) => {
            await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 640, y: 500 });
            const asked = async () => {
              const seen = await js(FORM);
              return seen.count === 1 && (id ? seen.joined === id : /\bouvert\b/.test(seen.joined) && !seen.joined.includes(',')) && seen.matter === matter && Math.max(...seen.off) <= 0.6;
            };
            if (!(await until(asked, 2500))) wrong.push(name + ' : ' + JSON.stringify(await js(FORM)));
          };
        await click('#chat-open');
        await arrived('chat');
        await look('le Chat', '', 'fond');
        // What scrolls stops at the edge of the block: nothing of the page under the form but the room.
        const inside = await js(`(() => { const b = document.querySelector('.onglet.ouvert').getBoundingClientRect(), page = document.querySelector('.workspace');
          return page.getBoundingClientRect().top >= 40 && getComputedStyle(page).overflowY === 'hidden' &&
            [8, 20, 38].every(y => document.elementsFromPoint(b.left + b.width / 2, y).every(element => !page.contains(element))); })()`);
        if (!inside) wrong.push('la conversation passe dans l’onglet');
        await click('#studio-open');
        await arrived('studio');
        await look('le Studio', '', 'noir');
        await click('#library-open');
        await arrived('library');
        await look('les Archives', 'library-open', 'noir');
        await openPanel();
        await look('les Projets', 'thread-pill', 'panneau');
        await key('Escape', 'Escape', 27);
        await until(panelClosed, 2000);
        await look('les Archives, les Projets refermés', 'library-open', 'noir');
        await click('#settings-open');
        await look('les Paramètres', 'settings-open', 'noir');
        // (Its spring settled first: 0.4 s.)
        await pause(600);
        const drawn = await js(`(async () => { let writes = 0; const eye = new MutationObserver(list => (writes += list.length));
          eye.observe(document.querySelector('.decoupe'), { attributes: true, childList: true, subtree: true });
          await new Promise(done => setTimeout(done, 700)); eye.disconnect(); return writes; })()`);
        if (drawn) wrong.push(drawn + ' écritures du dessin en 0,7 s, au repos');
        await click('#settings-open');
        await until(() => js(`document.body.dataset.reglages === undefined`), 2000);
        if (before !== 'library') {
          await click(before === 'studio' ? '#studio-open' : '#chat-open');
          // (From the Archives, the only face shown is the other one: their own icon goes back to the one left.)
          if ((await js(`document.body.dataset.view`)) !== before) await click('#library-open');
          await arrived(before);
        }
        for (const what of wrong) problems.push([step, 'état', what]);
        return wrong.length === 0;
      },
    );
    // (21/12, les onglets en haut, étape 1.3) The tabs: « + » opens a new conversation of the project in a new tab at
    // the end, open at once, in the face where one is; a click on another tab brings its conversation back; × closes a
    // tab. Never a second empty tab for one project. (The rest of the rules: tests/onglets.mjs.) The page left as it was.
    const TABS = `(() => {
      const tabs = [...document.querySelectorAll('#bar-tabs .onglet')];
      return { count: tabs.length, open: tabs.findIndex(tab => tab.classList.contains('ouvert')),
        names: tabs.map(tab => tab.querySelector('.coupe')?.textContent || ''),
        title: document.getElementById('conversation-title').textContent, view: document.body.dataset.view,
        // The name of the open tab, seen in it (the name the page keeps).
        shown: (() => { const name = document.querySelector('.onglet.ouvert .coupe'); return name?.getClientRects().length ? name.textContent : ''; })(),
        plus: document.getElementById('tab-new')?.getAttribute('aria-label') || '',
        tip: (() => { const plus = document.getElementById('tab-new'); return plus?.dataset.tip || plus?.title || ''; })(),
        bubble: (() => { const open = document.querySelector('.onglet.ouvert > .onglet-corps'); return open?.dataset.tip || open?.title || ''; })(),
        conversation: window.moodixState?.conversationId ?? null };
    })()`;
    await run(
      'Onglets : « + » dans la face où l’on est, un clic revient, × ferme',
      () => click('#studio-open'),
      async () => {
        const wrong = [];
        await until(() => js(`document.body.dataset.view === 'studio' && !document.documentElement.dataset.viewMove`), 4000);
        const before = await js(TABS);
        if (!before.shown || before.shown !== before.title) wrong.push(`l’onglet ouvert ne montre pas son nom (« ${before.shown} »)`);
        await tap('#tab-new');
        const added = await until(() => js(`(() => { const seen = ${TABS};
          return seen.open === seen.count - 1 && seen.title === 'Nouvelle conversation' && seen.view === 'studio' ? seen : false; })()`), 4000);
        if (!added) wrong.push('« + » n’a pas ouvert une nouvelle conversation dans un onglet à la fin, dans le Studio');
        else {
          if (added.count > before.count + 1) wrong.push('« + » a ouvert plus d’un onglet');
          if (added.plus !== 'Nouvelle conversation' || !/^Nouvelle conversation dans \S/.test(added.tip))
            wrong.push('la bulle de « + » dit « ' + added.tip + ' »');
          if (!/ \/ Nouvelle conversation$/.test(added.bubble)) wrong.push('la bulle de l’onglet dit « ' + added.bubble + ' »');
          // « + » again in the same project: the same tab, never a second empty one.
          await tap('#tab-new');
          await wait(400);
          if ((await js(TABS)).count !== added.count) wrong.push('« + » une seconde fois a ouvert un autre onglet vide');
          // Back to the tab before (its conversation, whole); then the new one closed by its ×: the page as it was.
          await tap(`#bar-tabs .onglet:nth-child(${before.open + 1}) .onglet-corps`);
          const back = await until(() => js(`(() => { const seen = ${TABS};
            return seen.open === ${before.open} && seen.view === 'studio' && seen.title === ${JSON.stringify(before.title)} ? seen : false; })()`), 6000);
          if (!back) wrong.push(`un clic sur l’onglet d’avant n’a pas rouvert « ${before.title} » dans le Studio`);
          await until(() => js(`!document.querySelector('#bar-tabs button:disabled')`), 4000);
          await js(`[...document.querySelectorAll('#bar-tabs .onglet')].at(-1).querySelector('.onglet-x').click()`);
          const closed = await until(() => js(`(() => { const seen = ${TABS};
            return seen.count === ${before.count} && seen.open === ${before.open} && seen.title === ${JSON.stringify(before.title)} ? seen : false; })()`), 4000);
          if (!closed) wrong.push('× sur l’onglet neuf ne l’a pas fermé sans toucher à l’onglet ouvert');
        }
        for (const what of wrong) problems.push([step, 'état', what]);
        return wrong.length === 0;
      },
    );
    // (21/12, Léo : « on doit pouvoir recliquer sur l'icône pour revenir là où on était avant ») In the Archives, the
    // button Chat · Studio keeps the word it had and leads there; their icon, whose bubble says so, leads back to the
    // face left for them; a tab pressed there, the open one too, opens in that face, never through the other.
    await run(
      'Archives : l’icône ramène à la face d’où l’on vient, le bouton mène à l’autre, un onglet s’ouvre dans celle d’avant',
      () => true,
      async () => {
        const wrong = [],
          names = { chat: 'Chat', studio: 'Studio' },
          // From `face` to the Archives, by the mouse: the word of the button and the bubble of the icon.
          leave = async face => {
            await tap('#library-open');
            if (!(await arrived('library'))) return wrong.push(`les Archives ne s’ouvrent pas depuis le ${names[face]}`);
            const said = await js(`(() => { const icon = document.getElementById('library-open');
              return { word: [...document.querySelectorAll('.barre-ou')].filter(f => f.getClientRects().length).map(f => f.textContent.trim()).join(),
                tip: icon.dataset.tip || icon.title }; })()`),
              other = face === 'chat' ? 'Studio' : 'Chat';
            if (said.word !== other || said.tip !== 'Revenir au ' + names[face])
              wrong.push(`depuis le ${names[face]}, le bouton dit « ${said.word} » et l’icône « ${said.tip} »`);
          },
          reach = async (press, face, what) => {
            await tap(press);
            if (!(await arrived(face))) wrong.push(`${what} ne mène pas au ${names[face]}`);
          };
        await click('#studio-open');
        await arrived('studio');
        await leave('studio');
        await reach('#library-open', 'studio', 'l’icône des Archives, venu du Studio,');
        await leave('studio');
        await reach('.barre-ou#chat-open', 'chat', 'le bouton « Chat » des Archives');
        await leave('chat');
        await reach('#library-open', 'chat', 'l’icône des Archives, venu du Chat,');
        await leave('chat');
        await reach('.onglet.ouvert > .onglet-corps', 'chat', 'l’onglet ouvert, venu du Chat,');
        await leave('chat');
        await reach('#studio-open', 'studio', 'le bouton « Studio » des Archives');
        await leave('studio');
        await reach('.onglet.ouvert > .onglet-corps', 'studio', 'l’onglet ouvert, venu du Studio,');
        const tip = await js(`(() => { const icon = document.getElementById('library-open'); return icon.dataset.tip || icon.title; })()`);
        if (tip !== 'Archives') wrong.push('hors des Archives, leur icône dit « ' + tip + ' »');
        // Another tab, from the Archives: its conversation, in the Studio, the Chat never shown on the way.
        const before = await js(TABS);
        await tap('#tab-new');
        const added = await until(() => js(`(() => { const seen = ${TABS};
          return seen.open === seen.count - 1 && seen.count > ${before.count} ? seen : false; })()`), 4000);
        if (!added) wrong.push('« + » n’a pas ouvert d’onglet');
        else {
          await until(() => js(`!document.querySelector('#bar-tabs button:disabled')`), 4000);
          await leave('studio');
          await js(`(() => { const seen = window.__faces = [];
            (window.__facesSeen = new MutationObserver(() => seen.push(document.body.dataset.view))).observe(document.body, { attributes: true, attributeFilter: ['data-view'] });
            return true; })()`);
          await tap(`#bar-tabs .onglet:nth-child(${before.open + 1}) .onglet-corps`);
          const back = await until(() => js(`(() => { const seen = ${TABS};
            return seen.open === ${before.open} && seen.view === 'studio' && seen.title === ${JSON.stringify(before.title)} ? seen : false; })()`), 6000);
          if (!back) wrong.push(`un autre onglet, depuis les Archives, n’a pas ouvert « ${before.title} » dans le Studio`);
          const faces = await js(`(() => { window.__facesSeen.disconnect(); return window.__faces.join(); })()`);
          if (faces.includes('chat')) wrong.push('le Chat est passé à l’écran entre les Archives et le Studio');
          await until(() => js(`!document.querySelector('#bar-tabs button:disabled')`), 4000);
          await js(`[...document.querySelectorAll('#bar-tabs .onglet')].at(-1).querySelector('.onglet-x').click()`);
          await until(() => js(`${TABS}.count === ${before.count}`), 4000);
        }
        await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 640, y: 400 });
        for (const what of wrong) problems.push([step, 'état', what]);
        return wrong.length === 0;
      },
    );
    // (21/12, Léo : « On devrait en afficher 3 […] Et on devrait pouvoir tout voir en appuyant sur un bouton ») Under each
    // project of the panel, its three last conversations and that of the open tab; « Voir les 9 autres » shows them,
    // « Réduire » folds them; the next project in sight without scrolling; a search shows all it finds.
    let talksKept = null,
      talksProject = '';
    await run(
      'Projets : trois conversations sous un projet, « Voir les autres », et celle de l’onglet ouvert toujours',
      async () => {
        talksKept = await keptForAStep(true);
        talksProject = (await development('projects/save', { name: 'Essai après' })).project.id;
        for (let n = 1; n <= 12; n++)
          await development('history/save', {
            id: crypto.randomUUID(),
            title: 'Essai liste ' + n,
            messages: [{ role: 'user', content: 'Essai liste ' + n }, { role: 'assistant', content: 'Réponse.' }],
            incomplete: false,
            projectId: 'inbox',
          });
        return reloaded();
      },
      async () => {
        const wrong = [],
          list = () => js(`(() => {
            const box = document.querySelector('.projets-liste'), view = box.getBoundingClientRect(),
              groups = [...box.querySelectorAll('.projets-groupe')], own = groups.find(group => group.querySelector('[data-cle="p:inbox"]')),
              name = row => row?.querySelector('.coupe').textContent ?? '', b = groups.find(group => group !== own)?.firstElementChild.getBoundingClientRect();
            return { talks: [...own.querySelectorAll('.une')].map(name),
              on: name(own.querySelector('.projets-corps[aria-current]')),
              more: own.querySelector('.autres')?.textContent ?? '', next: !!b && b.top >= view.top && b.bottom <= view.bottom,
              focus: document.activeElement?.closest('.projets-ligne')?.textContent ?? '' }; })()`),
          MORE = '.projets-ligne[data-cle="v:inbox"] > button',
          press = () => tap(MORE);
        await openPanel();
        await wait(200);
        const first = await list();
        if (first.talks.filter(name => name !== first.on).slice(0, 3).join() !== 'Essai liste 12,Essai liste 11,Essai liste 10' || first.talks.length > 4)
          wrong.push('montrées d’abord : ' + first.talks.join(' | '));
        if (!/^Voir les \d+ autres$/.test(first.more)) wrong.push('le bouton dit « ' + first.more + ' »');
        if (!first.next) wrong.push('le projet suivant ne se voit pas sans défiler');
        await press();
        await wait(200);
        const all = await list();
        if (all.talks.length < 12 || !all.talks.includes('Essai liste 1')) wrong.push('« Voir les autres » n’en montre que ' + all.talks.length);
        if (all.more !== 'Réduire') wrong.push('déplié, le bouton dit « ' + all.more + ' »');
        if (!all.focus.includes('Essai liste 9')) wrong.push('après « Voir les autres », le focus est sur « ' + all.focus + ' »');
        await js(`document.querySelector('.projets-ligne[data-cle="v:inbox"] > button').click()`);
        await wait(200);
        if ((await list()).talks.join() !== first.talks.join()) wrong.push('« Réduire » ne les replie pas');
        // An old one opened: it stays in sight, the fourth.
        if (!(await talkInPanel('Essai liste 2'))) wrong.push('une ancienne ne s’ouvre pas du panneau');
        await until(() => js(`document.getElementById('conversation-title').textContent === 'Essai liste 2'`), 5000);
        await openPanel();
        await wait(200);
        const old = await list();
        if (old.on !== 'Essai liste 2' || old.talks.length !== 4) wrong.push('celle de l’onglet ouvert : ' + old.talks.join(' | '));
        await js(`(() => { const field = document.querySelector('.projets .champ input'); field.value = 'essai liste'; field.dispatchEvent(new Event('input')); return true; })()`);
        await wait(200);
        const found = await js(`[document.querySelectorAll('.projets-ligne.une').length, document.querySelectorAll('.projets-ligne.autres').length].join()`);
        if (found !== '12,0') wrong.push('la recherche montre ' + found);
        await key('Escape', 'Escape', 27);
        await until(panelClosed, 2000);
        await development('projects/delete', { id: talksProject, confirm: true });
        if (!(await putBack(talksKept))) wrong.push('la page ne s’est pas rouverte avec ses onglets');
        for (const what of wrong) problems.push([step, 'état', what]);
        return wrong.length === 0;
      },
    );
    // (21/12, Léo : « l'icône paramètres, on a l'impression qu'il est compressé […] Peut-être un peu pixelisé aussi »)
    // The icons of the bar and of the panel of the projects, measured on the picture of the page at 100, 125 and 150 %:
    // those of the mock-up (index.html, « k-… »), 18 px, or 14 beside a word and for the buttons of the window; each keeps
    // its proportions, in a box that is a whole number of pixels of the screen (at 125 % it cannot be: 22.5), its drawing
    // whole in it, and as sharp as the same drawing made clean (blurred: 10 % of it apart at most).
    let iconsKept = null,
      iconsProject = '',
      asWindow = '';
    await run(
      'Icônes : la barre et le panneau des projets, à leurs proportions, de même taille, entières, à 100, 125 et 150 %',
      async () => {
        // (A project and a conversation of their own, for the tools of their rows: taken away or put back at the end.)
        iconsKept = await keptForAStep(true);
        iconsProject = (await development('projects/save', { name: 'Essai des icônes' })).project.id;
        await development('history/save', {
          id: crypto.randomUUID(),
          title: 'Essai des icônes',
          messages: [{ role: 'user', content: 'Icônes' }, { role: 'assistant', content: 'Réponse.' }],
          incomplete: false,
          projectId: 'inbox',
        });
        // (Reloaded as the window of Moodix: Réduire · Agrandir · Fermer are drawn there only, fenetre.mjs.)
        asWindow = (await send('Page.addScriptToEvaluateOnNewDocument', { source: `new MutationObserver((seen, watch) => {
          if (!document.documentElement) return;
          document.documentElement.dataset.fenetre = 'plein';
          watch.disconnect();
        }).observe(document, { childList: true });` })).identifier;
        return reloaded();
      },
      async () => {
        const wrong = [],
          // One icon: its box, and its ink in the pixels of the screen (the page reads its own picture).
          measure = async (selector, scale) => {
            const box = await js(`(() => { const svg = [...document.querySelectorAll(${JSON.stringify(selector)})].find(s => s.getClientRects().length);
              if (!svg) return null;
              const b = svg.getBoundingClientRect(), href = svg.querySelector('use')?.getAttribute('href'),
                view = (svg.getAttribute('viewBox') || document.querySelector(href || 'none')?.getAttribute('viewBox') || '').split(' ').map(Number);
              return { x: b.x, y: b.y, w: b.width, h: b.height, view, color: getComputedStyle(svg).color.match(/[\\d.]+/g).map(Number) }; })()`);
            if (!box) return null;
            // (Cut on multiples of 4 px: whole pixels of the screen at every scale; else the picture itself is blurred.)
            const cut = v => Math.floor((v - 2) / 4) * 4,
              clip = { x: cut(box.x), y: cut(box.y), width: 24, height: 24, scale: 1 },
              { data } = await send('Page.captureScreenshot', { format: 'png', clip });
            const ink = await js(`(async () => {
              const bytes = Uint8Array.from(atob(${JSON.stringify(data)}), c => c.charCodeAt(0)),
                picture = await createImageBitmap(new Blob([bytes], { type: 'image/png' })),
                canvas = new OffscreenCanvas(picture.width, picture.height), pen = canvas.getContext('2d');
              pen.drawImage(picture, 0, 0);
              const { width, height, data } = pen.getImageData(0, 0, picture.width, picture.height),
                color = ${JSON.stringify(box.color.slice(0, 3))}, ground = [data[0], data[1], data[2]],
                reach = color.reduce((sum, c, i) => sum + (c - ground[i]) ** 2, 0);
              let left = width, right = -1, top = height, bottom = -1;
              // (Its box, a pixel more: not what stands beside it.)
              const [x0, y0, x1, y1] = ${JSON.stringify([box.x - clip.x, box.y - clip.y, box.x + box.w - clip.x, box.y + box.h - clip.y].map((v, i) => Math.round(v * scale) + (i < 2 ? -1 : 1)))};
              for (let y = Math.max(0, y0); y < Math.min(height, y1); y++) for (let x = Math.max(0, x0); x < Math.min(width, x1); x++) {
                const at = (y * width + x) * 4,
                  cover = color.reduce((sum, c, i) => sum + (data[at + i] - ground[i]) * (c - ground[i]), 0) / reach;
                if (cover < 0.25) continue;
                left = Math.min(left, x); right = Math.max(right, x); top = Math.min(top, y); bottom = Math.max(bottom, y);
              }
              return { w: right - left + 1, h: bottom - top + 1 };
            })()`);
            return { ...box, ink };
          },
          // How far the icon shown is from the same drawing made clean: a copy, at the same size and on whole pixels of the
          // screen, over the page, with nothing of what surrounds it (no layer, no scale, no filter). 0: the same picture;
          // 1: nothing in common. A blurred icon, moved by a part of a pixel or drawn at another size then stretched, shows.
          blurred = async (selector, scale) => {
            const spot = await js(`(() => { const svg = [...document.querySelectorAll(${JSON.stringify(selector)})].find(s => s.getClientRects().length),
              b = svg.getBoundingClientRect(); return { x: b.x, y: b.y, w: b.width, h: b.height, color: getComputedStyle(svg).color.match(/[\\d.]+/g).slice(0, 3).map(Number) }; })()`);
            const cut = v => Math.floor((v - 2) / 4) * 4,
              clip = { x: cut(spot.x), y: cut(spot.y), width: 24, height: 24, scale: 1 },
              shot = async () => (await send('Page.captureScreenshot', { format: 'png', clip })).data,
              shown = await shot();
            await js(`(async () => {
              const picture = await createImageBitmap(new Blob([Uint8Array.from(atob(${JSON.stringify(shown)}), c => c.charCodeAt(0))], { type: 'image/png' })),
                pen = new OffscreenCanvas(1, 1).getContext('2d'); pen.drawImage(picture, 0, 0);
              const svg = [...document.querySelectorAll(${JSON.stringify(selector)})].find(s => s.getClientRects().length), as = getComputedStyle(svg),
                box = document.createElement('div'), copy = svg.cloneNode(true), whole = v => Math.round(v * ${scale}) / ${scale};
              box.id = 'clean-icon'; box.popover = 'manual'; copy.removeAttribute('class'); copy.removeAttribute('style');
              Object.assign(box.style, { all: 'initial', position: 'fixed', inset: 'auto', left: '${clip.x}px', top: '${clip.y}px', width: '24px', height: '24px',
                margin: '0', padding: '0', border: '0', overflow: 'hidden', background: 'rgb(' + [...pen.getImageData(0, 0, 1, 1).data].slice(0, 3).join() + ')' });
              for (const name of ['stroke', 'strokeWidth', 'strokeLinecap', 'strokeLinejoin', 'fill', 'color', 'shapeRendering']) copy.style[name] = as[name];
              Object.assign(copy.style, { position: 'absolute', transition: 'none', left: whole(${spot.x}) - ${clip.x} + 'px', top: whole(${spot.y}) - ${clip.y} + 'px',
                width: '${spot.w}px', height: '${spot.h}px' });
              box.append(copy); document.body.append(box); box.showPopover();
              await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)));
            })()`);
            const clean = await shot();
            await js(`document.getElementById('clean-icon').remove()`);
            return js(`(async () => {
              const read = async data => {
                  const picture = await createImageBitmap(new Blob([Uint8Array.from(atob(data), c => c.charCodeAt(0))], { type: 'image/png' })),
                    canvas = new OffscreenCanvas(picture.width, picture.height), pen = canvas.getContext('2d');
                  pen.drawImage(picture, 0, 0);
                  const { width, data: dots } = pen.getImageData(0, 0, picture.width, picture.height), color = ${JSON.stringify(spot.color)}, ground = [dots[0], dots[1], dots[2]],
                    reach = color.reduce((sum, c, i) => sum + (c - ground[i]) ** 2, 0), cover = [];
                  for (let y = Math.max(0, y0); y < Math.min(picture.height, y1); y++) for (let x = Math.max(0, x0); x < Math.min(width, x1); x++)
                    cover.push(color.reduce((sum, c, i) => sum + (dots[(y * width + x) * 4 + i] - ground[i]) * (c - ground[i]), 0) / reach);
                  // (The grain of the room behind the bar is not ink.)
                  return cover.map(v => (Math.abs(v) < 0.12 ? 0 : v));
                },
                [x0, y0, x1, y1] = ${JSON.stringify([spot.x - clip.x, spot.y - clip.y, spot.x + spot.w - clip.x, spot.y + spot.h - clip.y].map((v, i) => Math.round(v * scale) + (i < 2 ? -1 : 1)))},
                seen = await read(${JSON.stringify(shown)}), clean = await read(${JSON.stringify(clean)}),
                sum = list => list.reduce((all, v) => all + Math.abs(v), 0);
              return sum(seen.map((v, i) => v - clean[i])) / (sum(seen) + sum(clean));
            })()`);
          },
          // The mouse over a row of the panel: its tools come.
          over = async selector => {
            const at = await js(`(() => { const b = document.querySelector(${JSON.stringify(selector)})?.getBoundingClientRect();
              return b ? { x: b.x + 60, y: b.y + b.height / 2 } : { x: 640, y: 600 }; })()`);
            await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: at.x, y: at.y });
            await wait(250);
          };
        const PROJECT = '.projets-ligne.projet:has(.projets-gestes)',
          TALK = '.projets-ligne.une:has(.projets-gestes)';
        // [size, name, selector]
        const BAR = [
            [18, 'Paramètres', '#settings-open svg'],
            [18, 'dossier', '#thread-pill svg'],
            [18, 'Archives', '#library-open svg'],
            [18, '« + » des onglets', '#tab-new svg'],
            [14, 'Réduire', '#window-minimize svg'],
            [14, 'Agrandir', '#window-maximize svg'],
            [14, 'Fermer', '#window-close svg'],
          ],
          PANEL = [
            [18, 'loupe', '.projets .champ svg'],
            [14, '« + » d’un projet', '.projets-plus svg'],
            [14, '« Nouveau projet »', '.projets-nouveau svg'],
          ];
        for (const scale of [1, 1.25, 1.5]) {
          await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 720, deviceScaleFactor: scale, mobile: false });
          const seen = [],
            take = async list => {
              for (const [row, name, selector] of list) {
                const icon = await measure(selector, scale);
                seen.push([row, name, icon && { ...icon, far: await blurred(selector, scale) }]);
              }
            },
            rest = async () => {
              await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 640, y: 600 });
              await js(`document.activeElement?.blur()`);
              await wait(250);
            };
          for (const [face, other] of [['studio', 'Chat'], ['chat', 'Studio']]) {
            await click('#' + face + '-open');
            await arrived(face);
            await rest();
            await take([[18, other, `.barre-ou:not([aria-current="page"]) svg`]]);
          }
          await take(BAR);
          await openPanel();
          await rest();
          // (Once it has arrived: it slides for 0.3 s.)
          await js(`Promise.all(document.querySelector('.projets').getAnimations({ subtree: true }).filter(one => one.effect.getTiming().iterations !== Infinity).map(one => one.finished.catch(() => {}))).then(() => true)`);
          await take(PANEL);
          await over(PROJECT);
          await take([[18, '« … » d’un projet', `${PROJECT} .projets-gestes svg`]]);
          await over(TALK);
          await take([[18, '« … » d’une conversation', `${TALK} .projets-gestes svg`]]);
          await key('Escape', 'Escape', 27);
          await until(panelClosed, 2000);
          const at = `à ${Math.round(scale * 100)} %`;
          for (const [size, name, icon] of seen) {
            if (!icon) {
              wrong.push(`${name}, ${at} : introuvable`);
              continue;
            }
            const { w, h, view, ink, far } = icon;
            if (process.env.MOODIX_CHECK_DEBUG) console.log(at, name, `${w} × ${h}`, `encre ${ink.w} × ${ink.h}`, `${Math.round(far * 100)} % loin du dessin net`);
            if (far > 0.1) wrong.push(`${name}, ${at} : floue ou décalée, ${Math.round(far * 100)} % loin du même dessin net`);
            if (Math.abs(w - h) > 0.02 || view[2] !== 24 || view[3] !== 24) wrong.push(`${name}, ${at} : déformée, ${w} × ${h} px pour un dessin de ${view[2]} × ${view[3]}`);
            if (Math.abs(w - size) > 0.02) wrong.push(`${name}, ${at} : ${w} px au lieu de ${size}`);
            if (Math.abs(w * scale - Math.round(w * scale)) > 0.03 && scale !== 1.25) wrong.push(`${name}, ${at} : ${w * scale} pixels de l’écran, pas un nombre entier`);
            if (ink.w > Math.ceil(size * scale) + 1 || ink.h > Math.ceil(size * scale) + 1 || Math.max(ink.w, ink.h) < size * scale * 0.45) wrong.push(`${name}, ${at} : ${ink.w} × ${ink.h} pixels d’encre`);
          }
        }
        await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 720, deviceScaleFactor: 1, mobile: false });
        await development('projects/delete', { id: iconsProject, confirm: true });
        await send('Page.removeScriptToEvaluateOnNewDocument', { identifier: asWindow });
        if (!(await putBack(iconsKept))) wrong.push('la page ne s’est pas rouverte avec ses onglets');
        await click('#studio-open');
        await arrived('studio');
        for (const what of wrong) problems.push([step, 'état', what]);
        return wrong.length === 0;
      },
    );
    // (21/12, Léo : « ça nous propulse vers l'onglet à gauche et ça ferme pas l'onglet, il faut recliquer ») One click,
    // with the mouse, on the × of a tab closes it at once: the open one, the one at its left opens and the closed one
    // never comes back (the page saves the one it leaves before going, and draws its lists again meanwhile); another
    // one, the open one stays. The page left as it was.
    let tabsKept = null;
    await run(
      'Onglets : un clic sur × ferme l’onglet, ouvert ou non, et il ne revient pas',
      async () => {
        // (The conversations kept, as Léo has them: the page saves the one it leaves, and draws its lists again.)
        tabsKept = await keptForAStep(true);
        for (const name of ['Essai onglet un', 'Essai onglet deux', 'Essai onglet trois'])
          await development('history/save', {
            id: crypto.randomUUID(),
            title: name,
            messages: [
              { role: 'user', content: name },
              { role: 'assistant', content: 'Réponse à « ' + name + ' ».' },
            ],
            incomplete: false,
            projectId: 'inbox',
          });
        // (The server says nothing of a conversation written by another hand: the page reads them again, reloaded.)
        return reloaded();
      },
      async () => {
        const wrong = [],
          before = await js(TABS),
          shown = name => js(`document.getElementById('conversation-title').textContent === ${JSON.stringify(name)} &&
            !document.querySelector('#bar-tabs button:disabled')`),
          indexOf = name => js(`[...document.querySelectorAll('#bar-tabs .onglet')].findIndex(tab =>
            tab.querySelector('.coupe')?.textContent === ${JSON.stringify(name)})`),
          // The mouse over the tab first (its × shows then), then a click on its ×, as a hand does.
          closeByMouse = async name => {
            const at = await indexOf(name);
            if (at < 0) return false;
            // (Many tabs: their row scrolls. The wheel brings this one in sight, as a hand does.)
            const row = await js(`(() => { const r = document.querySelector('.onglets-rangee').getBoundingClientRect(),
              b = document.querySelectorAll('#bar-tabs .onglet')[${at}].getBoundingClientRect();
              return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2),
                turn: b.right > r.right - 28 ? Math.ceil(b.right - r.right + 28) : b.left < r.left ? Math.floor(b.left - r.left) : 0 }; })()`);
            if (row.turn) {
              await send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: row.x, y: row.y, deltaX: 0, deltaY: row.turn });
              await wait(200);
            }
            const box = await js(`(() => { const b = document.querySelectorAll('#bar-tabs .onglet')[${at}].getBoundingClientRect();
              return { x: Math.round(b.left + b.width / 2), y: Math.round(b.top + b.height / 2) }; })()`);
            await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: box.x, y: box.y });
            await wait(150);
            return tap(`#bar-tabs .onglet:nth-child(${at + 1}) .onglet-x`);
          };
        for (const name of ['Essai onglet un', 'Essai onglet deux', 'Essai onglet trois']) {
          if (!(await until(async () => (await talkInPanel(name)) && (await until(() => shown(name), 4000)), 8000))) {
            problems.push([step, 'état', `« ${name} » ne s’ouvre pas depuis le panneau`]);
            return false;
          }
          await until(panelClosed, 2000);
        }
        // « deux » opened by its tab, then closed by its ×: « un » opens, « deux » is gone, and stays gone.
        await tap(`#bar-tabs .onglet:nth-child(${(await indexOf('Essai onglet deux')) + 1}) .onglet-corps`);
        if (!(await until(() => shown('Essai onglet deux'), 6000))) wrong.push('un clic sur l’onglet « deux » ne l’ouvre pas');
        const three = await js(TABS);
        if (!(await closeByMouse('Essai onglet deux'))) wrong.push('le × de l’onglet ouvert ne se clique pas');
        if (!(await until(() => shown('Essai onglet un'), 6000))) wrong.push('l’onglet de gauche ne s’est pas ouvert');
        await wait(1500);
        const after = await js(TABS);
        if (after.names.includes('Essai onglet deux'))
          wrong.push(`un clic sur le × de l’onglet ouvert ne l’a pas fermé : ${after.names.join(' | ')}`);
        if (after.count !== three.count - 1) wrong.push(`${three.count} onglets, puis ${after.count} après un ×`);
        if (after.names[after.open] !== 'Essai onglet un') wrong.push(`ouvert après le × : « ${after.names[after.open]} »`);
        // « trois », not open, closed by its ×: at once, « un » stays open.
        if (!(await closeByMouse('Essai onglet trois'))) wrong.push('le × d’un onglet non ouvert ne se clique pas');
        const closed = await until(() => js(`(() => { const seen = ${TABS};
          return !seen.names.includes('Essai onglet trois') && seen.names[seen.open] === 'Essai onglet un' ? seen : false; })()`), 1500);
        if (!closed) wrong.push('un clic sur le × d’un onglet non ouvert ne l’a pas fermé, ou a changé l’onglet ouvert');
        else if (closed.title !== 'Essai onglet un') wrong.push(`la page montre « ${closed.title} » après le × d’un autre onglet`);
        // As it was: the conversations kept or not, the tabs.
        await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 640, y: 400 });
        if (!(await putBack(tabsKept))) wrong.push('la page ne s’est pas rouverte avec ses onglets');
        for (const what of wrong) problems.push([step, 'état', what]);
        return wrong.length === 0;
      },
    );
    const opened = `(() => {
      const panel = document.getElementById('chat-panel'), head = document.getElementById('conv-head');
      if (document.body.dataset.chat !== 'open' || head.hidden) return 'fermée';
      const box = panel.getBoundingClientRect();
      if (box.left < 0 || box.top < 0 || box.right > innerWidth + 0.5 || box.bottom > innerHeight + 0.5) return 'hors de la fenêtre';
      if (box.width < 319 || box.height < 299) return 'trop petite';
      // (22/12, maquette) Sa tête, qui le tire : « Projet / Conversation », « Ouvrir en grand », « Refermer ».
      const title = document.getElementById('conv-head-title'), named = id => document.getElementById(id)?.getAttribute('aria-label');
      if (!title?.querySelector('.petit-projet + .petit-trait') ||
        title.textContent !== document.getElementById('thread-project-name').textContent + '/' + document.getElementById('conversation-title').textContent)
        return 'en-tête : ' + (title?.textContent ?? '');
      if (named('conv-large') !== 'Ouvrir en grand' || named('conv-fold') !== 'Refermer' || getComputedStyle(head).cursor !== 'grab') return 'en-tête : ses touches';
      if (Math.round(head.getBoundingClientRect().height) !== 50) return 'en-tête de ' + head.getBoundingClientRect().height + ' px';
      // La même saisie que le Chat, en plus petit : joindre, le modèle, la dictée, envoyer.
      const hidden = ['attach', 'model-choice', 'dictate', 'send'].filter(id => !document.getElementById(id).getClientRects().length);
      if (hidden.length) return 'pas dans sa saisie : ' + hidden.join(', ');
      if (document.querySelector('#attach use')?.getAttribute('href') !== '#k-plus') return 'pas de « + »';
      if (named('attach') !== 'Joindre une image ou une vidéo') return 'le nom du « + »';
      if (document.getElementById('chat-form').getBoundingClientRect().height > 110) return 'la saisie trop haute';
      if (document.documentElement.scrollHeight > innerHeight + 1) return 'la page défile';
      return '';
    })()`;
    // (22/12, maquette) Un clic sur la boule ouvre le petit chat : 404 × 560, au-dessus d'elle, sur son bord droit, à
    // 16 px ; entier aux quatre tailles ; « Écrivez à Moodix… » tant que rien de regardé n'est à l'écran.
    await run(
      'Conversation : la boule ouvre le petit chat, 404 × 560 au-dessus d’elle, entier aux quatre tailles, « Écrivez à Moodix… »',
      async () => {
        await click('#studio-open');
        await wait(600);
        return click('#agent-open');
      },
      async () => {
        const wrong = [],
          standing = () => js(`(() => { const box = document.getElementById('chat-panel').getBoundingClientRect(),
            ball = document.getElementById('agent-open').getBoundingClientRect();
            return [box.width, box.height, ball.right - box.right, ball.top - box.bottom].map(Math.round).join(); })()`);
        await until(() => js(`document.body.dataset.chat === 'open'`), 2000);
        // (Il s'ouvre depuis la boule, en 0,38 s.)
        const first = await until(async () => ((await standing()) === '404,560,0,16' ? true : ''), 1500);
        if (first !== true) wrong.push(`ouvert à (largeur, hauteur, bord droit, au-dessus) ${await standing()}`);
        for (const [width, height] of sizes) {
          await viewport(width, height);
          await wait(550);
          const said = await js(opened);
          if (said) wrong.push(`${width} × ${height} : ${said}`);
        }
        await viewport(1280, 720);
        if ((await js(`document.getElementById('prompt').placeholder`)) !== 'Écrivez à Moodix…') wrong.push('le texte de la saisie');
        for (const what of wrong) problems.push([step, 'état', what]);
        return wrong.length === 0;
      },
      { within: 0 },
    );
    // (22/12, maquette) Le petit chat est opaque ; sa saisie, plus sombre, à 10 px de ses bords ; Envoyer ivoire, 32 × 32.
    await run(
      'Conversation : le petit chat opaque, sa saisie, Envoyer ivoire',
      () => js(`document.body.dataset.chat === 'open'`),
      async () => {
        const said = await js(`(async () => {
          const look = selector => getComputedStyle(document.querySelector(selector)), wrong = [],
            panel = look('#chat-panel'), send = document.getElementById('send'), was = send.disabled;
          if (panel.backgroundColor !== 'rgb(15, 15, 14)' || panel.backdropFilter !== 'none') wrong.push('fond du petit chat : ' + panel.backgroundColor + ' ' + panel.backdropFilter);
          if (panel.borderTopLeftRadius !== '20px') wrong.push('son arrondi : ' + panel.borderTopLeftRadius);
          if (look('#chat-panel #chat-form').backgroundColor !== 'rgb(8, 8, 7)') wrong.push('saisie : ' + look('#chat-panel #chat-form').backgroundColor);
          const form = document.getElementById('chat-form').getBoundingClientRect(), win = document.getElementById('chat-panel').getBoundingClientRect();
          if ([form.left - win.left, win.right - form.right, win.bottom - form.bottom].map(Math.round).join() !== '10,10,10')
            wrong.push('saisie à ' + [form.left - win.left, win.right - form.right, win.bottom - form.bottom].map(Math.round).join(', '));
          send.disabled = false;
          await new Promise(done => setTimeout(done, 300));
          const box = send.getBoundingClientRect(), lit = getComputedStyle(send).backgroundColor;
          send.disabled = was;
          if (lit !== 'rgb(238, 232, 222)' || Math.round(box.width) !== 32 || Math.round(box.height) !== 32) wrong.push('Envoyer : ' + lit + ' ' + box.width + ' × ' + box.height);
          return wrong;
        })()`);
        for (const what of said) problems.push([step, 'état', what]);
        return said.length === 0;
      },
    );
    // (0.6.841, Léo le 05/12) A take of the Prises clicked opens in the window of a media, as in the Archives, and
    // counts as looked at there (« Et l’image n ? », its picture in colours beside the microphone of the input). The
    // small window stays over it, where it was, of the same size, and takes what is written; the window of the media
    // closed, it is still there, the take under its veil (« Vous regardiez… »). (0.6.911, « voir une prise », étape 1)
    // The window under the bar, which stays: all of it dimmed to 62 % and out of reach, but Moodix AI, at its place.
    const IMAGE_TILE = `[...document.querySelectorAll('#bobine-view .montage-take')].find(item =>
      /, image$/.test(item.querySelector('.library-pick')?.getAttribute('aria-label') || ''))`,
      CONV_BOX = `JSON.stringify((box => [box.left, box.top, box.width, box.height].map(Math.round))(
        document.getElementById('chat-panel').getBoundingClientRect()))`,
      PILL_BOX = CONV_BOX.replace("'chat-panel'", "'agent-open'"),
      BAR = `[...document.querySelectorAll('#window-bar > :is(.barre-lieux, .onglets, .barre-vers)')]`;
    let convBox = '',
      pillBox = '';
    await run(
      'Conversation : une prise cliquée s’ouvre en grand, le petit chat reste par-dessus, au-dessus de sa bande (0.6.841)',
      async () => {
        // (The bobine on the screen first: the take opened in the window must not come there.)
        await js(`document.querySelector('#bobine-view .bobine-desk')?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true }))`);
        await until(() => js(`document.getElementById('atelier').dataset.screen === 'reel'`), 3000);
        convBox = await js(CONV_BOX);
        pillBox = await js(PILL_BOX);
        return js(`(() => {
          const pick = ${IMAGE_TILE}?.querySelector('.library-pick');
          pick?.click();
          return Boolean(pick);
        })()`);
      },
      async () => {
        const wrong = [];
        if (!(await until(() => js(`document.getElementById('original-dialog').open &&
          /^Et l’image( \\d+)? \\?$/.test(document.getElementById('prompt').placeholder)`), 3000)))
          return false;
        // (La boule et le petit chat montent en 0,42 s.)
        await wait(600);
        wrong.push(...(await js(`(() => {
          const wrong = [], panel = document.getElementById('chat-panel'), prompt = document.getElementById('prompt'),
            box = prompt.getBoundingClientRect(), frame = document.querySelector('#chat-form #dictate > .conv-look');
          if (panel.parentNode !== document.body) wrong.push('la petite fenêtre n’est plus tenue par la page');
          // (22/12, maquette) La bande de la prise tient le pied : la boule monte de 56 px, le petit chat avec elle, sur le même bord.
          const was = ${convBox}, now = JSON.parse(${CONV_BOX}), ballWas = ${pillBox}, ball = JSON.parse(${PILL_BOX});
          if (now[0] !== was[0] || now[2] !== was[2] || now[1] + now[3] !== ball[1] - 16) wrong.push('le petit chat n’est pas au-dessus de la boule : ' + now + ', elle à ' + ball);
          if (now[1] < 48) wrong.push('le petit chat sort sous la barre : ' + now);
          const pill = document.getElementById('agent-open'), at = pill.getBoundingClientRect(),
            take = document.getElementById('original-dialog').getBoundingClientRect();
          if (ball[0] !== ballWas[0] || ball[1] !== ballWas[1] - 56) wrong.push('Moodix AI n’est pas 56 px plus haut : ' + ball + ', avant ' + ballWas);
          if (pill.closest('[inert]') || document.elementFromPoint(at.left + at.width / 2, at.top + at.height / 2)?.closest('#agent-open') !== pill)
            wrong.push('Moodix AI n’est pas dans la main');
          if (${BAR}.some(part => !part.inert)) wrong.push('la barre reste active');
          if (Math.abs(take.top - document.getElementById('window-bar').getBoundingClientRect().bottom) > 0.5)
            wrong.push('la fenêtre de la prise n’est pas sous la barre : ' + take.top);
          if (document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2) !== prompt)
            wrong.push('sa saisie est recouverte');
          prompt.focus();
          if (document.activeElement !== prompt) wrong.push('sa saisie ne prend pas le clavier');
          if (getComputedStyle(panel).filter !== 'none' || getComputedStyle(panel).opacity !== '1')
            wrong.push('la petite fenêtre est floue');
          if (!frame?.querySelector('img') || frame.classList.contains('is-before'))
            wrong.push('la prise ouverte en grand ne compte pas comme regardée');
          if (document.getElementById('atelier').dataset.screen !== 'reel')
            wrong.push('le clic a aussi mis la prise à l’écran du Studio');
          return wrong;
        })()`)));
        // (Dimmed once the 0.24 s of its fading are over.)
        if (!(await until(() => js(`[...document.querySelectorAll('#window-bar > :is(.barre-lieux, .onglets, .barre-vers)')].every(part =>
          getComputedStyle(part).opacity === '0.62') && getComputedStyle(document.getElementById('top')).opacity === '1'`), 1500)))
          wrong.push('la barre n’est pas éteinte à 62 %, ou Moodix AI l’est');
        await js(`document.getElementById('original-dialog').close()`);
        const back = await until(() => js(`document.getElementById('chat-panel').parentNode === document.body &&
          document.querySelector('#chat-form #dictate > .conv-look')?.classList.contains('is-before') &&
          !${BAR}.some(part => part.inert)`), 2000);
        if (!back) wrong.push('le média fermé : la fenêtre n’est pas revenue, la barre n’est pas rendue, ou la prise n’est pas sous son voile');
        if (!(await until(async () => (await js(CONV_BOX)) === convBox && (await js(PILL_BOX)) === pillBox, 1500))) wrong.push('le média fermé : le petit chat ou la boule n’est pas revenu à sa place');
        for (const what of wrong) problems.push([step, 'état', what]);
        return wrong.length === 0;
      },
      { within: 0 },
    );
    await run(
      'Conversation : une prise glissée à l’écran, « Et l’image n ? » et son image à côté du micro',
      () =>
        js(`(() => {
          const tile = ${IMAGE_TILE}, stage = document.querySelector('#bobine-view .montage-stage');
          if (!tile || !stage) return false;
          const data = new DataTransfer();
          tile.dispatchEvent(new DragEvent('dragstart', { bubbles: true, dataTransfer: data }));
          stage.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: data }));
          tile.dispatchEvent(new DragEvent('dragend', { bubbles: true }));
          return true;
        })()`),
      // (A take of this copy may have no number: « Et l’image ? ».) (0.6.811) Its picture beside both microphones (the
      // pill's, the input's) even without a thumbnail kept (the image itself then), in colours, its bubble « Vous
      // regardez l’image n »; the pill and the dictation where they were, the microphone at 11 px of its edge.
      async () => {
        if (!(await until(() => js(`/^Et l’image( \\d+)? \\?$/.test(document.getElementById('prompt').placeholder)`), 1500)))
          return false;
        const said = await js(`(() => {
          const wrong = [];
          for (const [name, host] of [['saisie', '#chat-form #dictate']]) {
            const frame = document.querySelector(host + ' > .conv-look'), picture = frame?.querySelector('img');
            if (!frame?.getClientRects().length || !picture) { wrong.push(name + ' : pas d’image à côté du micro'); continue; }
            // (Le voile s'en va en 0,3 s : lu une fois parti.)
            for (const move of frame.getAnimations()) move.finish();
            const box = frame.getBoundingClientRect(), style = getComputedStyle(frame);
            if (frame.classList.contains('is-before') || style.filter !== 'none' || style.opacity !== '1') wrong.push(name + ' : l’image n’est pas en couleurs');
            if (Math.round(box.width) !== 28 || Math.round(box.height) !== 20) wrong.push(name + ' : l’image ne fait pas 28 × 20 px');
            if (!/^Vous regardez l’image( \\d+)?$/.test(frame.dataset.tip || frame.title)) wrong.push(name + ' : sa bulle dit « ' + (frame.dataset.tip || frame.title) + ' »');
            const mic = document.querySelector(host).getBoundingClientRect();
            if (box.left < mic.left || box.right > mic.right + 0.5 || box.top < mic.top || box.bottom > mic.bottom) wrong.push(name + ' : l’image sort de son bouton');
          }
          return wrong;
        })()`);
        const corner = await js(CORNER);
        if (corner.wrong || !corner.look) said.push('pastille : ' + (corner.wrong || 'sans image'));
        for (const what of said) problems.push([step, 'état', what]);
        return said.length === 0;
      },
    );
    // (0.6.812, Léo le 05/12 : « elle n’est pas vraiment responsive lorsque je la réduis beaucoup ») The small window
    // holds at every size it takes, from the smallest (320 × 300, where a corner pulled by hand stops) to the whole
    // page, in each of its states: nothing out of it, nothing cut without a bubble or a scrolling of its own block,
    // nothing laid over something else (further up or down the conversation too), its head and the foot of its input
    // whole and within reach, the conversation still seen. What does not hold is said in the words of the user.
    const WINDOW_HOLDS = `(() => {
      const panel = document.getElementById('chat-panel'), found = [];
      if (document.body.dataset.chat !== 'open' || !panel?.getClientRects().length) return ['la fenêtre est fermée'];
      const box = panel.getBoundingClientRect(),
        style = element => getComputedStyle(element),
        words = element => (element.getAttribute('aria-label') || element.textContent || '').replace(/\\s+/g, ' ').trim().slice(0, 36),
        named = element => (element.id ? '#' + element.id : '.' + String(element.className?.baseVal ?? element.className).split(' ')[0]) +
          (words(element) ? ' « ' + words(element) + ' »' : ''),
        seen = element => element.getClientRects().length > 0 &&
          element.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }) && !element.closest('.conv-edge, .sr-only'),
        // (Un texte coupé reçoit sa bulle quand la souris passe dessus, ou sur le bouton qui le tient, help-tips.mjs : elle y passe.)
        tipped = element => {
          for (let at = element; at && panel.contains(at); at = at.parentElement) at.dispatchEvent(new Event('pointerover'));
          return Boolean(element.closest('[data-tip], [title], [data-help]'));
        },
        // Le nom d'une prise, son numéro, son pourcentage : écrits exprès sur leur image, dans son cadre.
        written = (picture, element) => picture.matches('img, video, canvas') &&
          Boolean(element.closest('.etiquette, .pourcentage, .interroge-numero')) && picture.parentElement.contains(element);
      if (box.left < -0.5 || box.top < -0.5 || box.right > innerWidth + 0.5 || box.bottom > innerHeight + 0.5)
        found.push('la fenêtre sort de la page');
      // Ce qui se voit d'un élément : son rectangle, rogné par ce qui le coupe jusqu'à la fenêtre. « scrolled » : rogné
      // aussi par la conversation qui défile (ce qui est à l'écran maintenant) ; sinon elle seule ne rogne pas (un bloc
      // de code ou un tableau qui défile dans son cadre rogne toujours).
      function shown(element, scrolled = true) {
        const r = element.getBoundingClientRect();
        let left = r.left, top = r.top, right = r.right, bottom = r.bottom;
        for (let up = element.parentElement; up && panel.contains(up); up = up.parentElement) {
          const s = style(up), cuts = value => (scrolled || !up.matches('.chat-area') ? value !== 'visible' : ['hidden', 'clip'].includes(value));
          if (!cuts(s.overflowX) && !cuts(s.overflowY)) continue;
          const c = up.getBoundingClientRect();
          if (cuts(s.overflowX)) { left = Math.max(left, c.left); right = Math.min(right, c.right); }
          if (cuts(s.overflowY)) { top = Math.max(top, c.top); bottom = Math.min(bottom, c.bottom); }
        }
        return { left, top, right, bottom, width: right - left, height: bottom - top };
      }
      const all = [...panel.querySelectorAll('*')].filter(seen);
      for (const element of all) {
        const s = style(element), r = element.getBoundingClientRect();
        // (Un mot gardé pour les lecteurs d'écran seulement, 1 px rogné : rien à voir.)
        if (r.width < 2 || r.height < 2) continue;
        // 1. Rien ne dépasse de la fenêtre (ce qui se voit).
        const v = shown(element);
        if (v.width > 1 && v.height > 1 && (v.left < box.left - 1 || v.right > box.right + 1 || v.top < box.top - 1 || v.bottom > box.bottom + 1))
          found.push(named(element) + ' dépasse de la fenêtre');
        // 2. Un bloc qui coupe ce qu'il tient : par « … » avec sa bulle, ou en défilant dans son bloc.
        const wide = element.scrollWidth - element.clientWidth, high = element.scrollHeight - element.clientHeight,
          // (Une image rognée par son cadre : rien n'y est à lire.)
          picture = (element.children.length > 0 && [...element.children].every(child => child.matches('img, video, canvas, svg')));
        if (wide > 1 && element.clientWidth > 0 && !picture) {
          if (['auto', 'scroll'].includes(s.overflowX)) {
            if (element.matches('.chat-area, #messages, .composer-region, #chat-form, #chat-panel')) found.push(named(element) + ' défile de côté (' + wide + ' px)');
          } else if (['hidden', 'clip'].includes(s.overflowX)) {
            if (s.textOverflow !== 'ellipsis' && !element.matches('textarea, input')) found.push(named(element) + ' coupé de côté sans « … » (' + wide + ' px)');
            else if (!tipped(element) && !element.matches('textarea, input')) found.push(named(element) + ' coupé par « … » sans bulle');
          }
        }
        if (high > 1 && element.clientHeight > 0 && ['hidden', 'clip'].includes(s.overflowY) && !picture &&
          !element.matches('textarea') && !tipped(element))
          found.push(named(element) + ' coupé en hauteur sans bulle (' + high + ' px)');
      }
      // 3. Rien posé sur autre chose : les textes, les boutons, les images et les icônes, deux à deux, où qu'ils soient
      // dans la conversation (ce qui défile hors de vue compte aussi).
      const atoms = all.filter(element => {
        if (element.closest('svg') && element.tagName !== 'svg') return false;
        if (element.matches('svg, img, video, canvas, input, textarea')) return true;
        if (element.matches('button, a')) return true;
        return [...element.childNodes].some(child => child.nodeType === 3 && child.data.trim());
      }).map(element => ({ element, box: shown(element, false) })).filter(item => item.box.width > 1 && item.box.height > 1);
      for (let a = 0; a < atoms.length; a++)
        for (let b = a + 1; b < atoms.length; b++) {
          const one = atoms[a], two = atoms[b];
          if (one.element.contains(two.element) || two.element.contains(one.element)) continue;
          if (written(one.element, two.element) || written(two.element, one.element)) continue;
          // (Sur l'image d'une création ou d'un plan de film : son nom, ▶ et son temps, son métal et son pourcentage, posés
          // dessus exprès.)
          const FRAMES = '.creation-cadre, .film-cadre', IMAGES = '.creation-image, .film-voir', frame = one.element.closest(FRAMES);
          if (frame && frame === two.element.closest(FRAMES) && (one.element.closest(IMAGES) || two.element.closest(IMAGES))) continue;
          // (Ce qui défile passe sous l'en-tête et le pied, qui ne défilent pas : ce n'est pas posé dessus.)
          const scrolls = item => Boolean(item.element.closest('.chat-area'));
          if (scrolls(one) !== scrolls(two)) continue;
          const w = Math.min(one.box.right, two.box.right) - Math.max(one.box.left, two.box.left),
            h = Math.min(one.box.bottom, two.box.bottom) - Math.max(one.box.top, two.box.top);
          if (w > 1.5 && h > 1.5) found.push(named(one.element) + ' et ' + named(two.element) + ' se chevauchent (' + Math.round(w) + ' × ' + Math.round(h) + ' px)');
        }
      // 4. L'en-tête et le pied de la saisie, entiers, à portée et dans leur boîte ; la conversation garde de la place.
      const reach = id => {
        const element = document.getElementById(id);
        if (!element || !seen(element)) return null;
        const r = element.getBoundingClientRect(), hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
        return Boolean(hit && (element === hit || element.contains(hit) || hit.contains(element)));
      };
      // (Une question à la place de la saisie : sa case y est encore quand on peut répondre avec ses mots.)
      const strip = Boolean(document.querySelector('#chat-form .dictee')), question = document.getElementById('chat-form').dataset.question,
        cachees = question === 'seule' ? ['attach', 'dictate', 'prompt'] : question || strip ? ['attach', ...(strip ? ['dictate'] : [])] : [];
      for (const id of ['conv-fold', 'attach', 'dictate', 'prompt'])
        if (reach(id) === false) found.push('#' + id + ' hors de portée');
        else if (reach(id) === null && !cachees.includes(id)) found.push('#' + id + ' absent');
      if (reach('send') !== true && reach('cancel') !== true && !strip) found.push('ni Envoyer ni Interrompre à portée');
      const phrase = question && document.querySelector('#chat-form .interroge-phrase').getBoundingClientRect();
      if (phrase && !document.elementFromPoint(phrase.left + 4, phrase.top + 8)?.closest('.interroge-phrase')) found.push('la question hors de portée');
      if (question === 'seule' && reach('cancel') !== true) found.push('« Arrêter » hors de portée');
      const form = document.getElementById('chat-form').getBoundingClientRect();
      for (const id of ['attach', 'cancel', 'dictate', 'send']) {
        const element = document.getElementById(id);
        if (!element?.getClientRects().length || style(element).visibility === 'hidden') continue;
        const r = element.getBoundingClientRect();
        if (r.left < form.left - 0.5 || r.right > form.right + 0.5 || r.top < form.top - 0.5 || r.bottom > form.bottom + 0.5)
          found.push('#' + id + ' sort de la boîte de la saisie');
      }
      if (form.left < box.left - 0.5 || form.right > box.right + 0.5 || form.bottom > box.bottom + 0.5) found.push('la saisie sort de la fenêtre');
      const area = panel.querySelector('.chat-area');
      if (area && area.clientHeight < 72) found.push('la conversation n’a plus que ' + area.clientHeight + ' px de haut');
      if (document.documentElement.scrollHeight > innerHeight + 1 || document.documentElement.scrollWidth > innerWidth + 1) found.push('la page défile');
      return [...new Set(found)];
    })()`;
    const windowTo = (width, height) =>
      js(`(() => { const panel = document.getElementById('chat-panel'),
        right = Math.max(8, Math.min(24, innerWidth - ${width} - 8)), bottom = Math.max(8, Math.min(24, innerHeight - ${height} - 48));
        for (const [name, value] of [['droite', right], ['bas', bottom], ['l', ${width}], ['h', ${height}]]) panel.style.setProperty('--petit-' + name, value + 'px'); })()`);
    await run(
      'Fenêtre de Moodix AI : à sa taille et plus petite, rien ne sort, ne se coupe ni ne se chevauche, dans chacun de ses états',
      // Its states, written in the page as app.js writes them: a film is that of chat/film/, what Moodix asks those of
      // chat/demandes/, the long answer is drawn by markdown.mjs.
      () =>
        js(`(async () => {
          const { filmsDuChat } = await import('/chat/film/films.mjs'), { markdownToHtml } = await import('/markdown.mjs'), { vif } = await import('/vivant/vif.mjs'),
            { traceDeReponse } = await import('/chat/trace/trace.mjs'), { demandesDAccord } = await import('/chat/demandes/accords.mjs'),
            { blocDeDemande } = await import('/chat/demandes/bloc.mjs'), { blocDesRemarques, blocDuChoix } = await import('/chat/demandes/prises.mjs'),
            { blocageDit, blocDuBlocage } = await import('/chat/demandes/blocage.mjs'), { saisieDesQuestions } = await import('/chat/demandes/saisie.mjs');
          const node = (tag, name, text) => { const made = document.createElement(tag); if (name) made.className = name; if (text !== undefined) made.textContent = text; return made; };
          const messages = document.getElementById('messages'), area = document.querySelector('#chat-panel .chat-area'), prompt = document.getElementById('prompt'),
            picture = document.querySelector('#chat-form #dictate .conv-look img')?.src || '', by = id => document.getElementById(id),
            was = { title: by('conversation-title').textContent, prompt: prompt.value, cancel: by('cancel').hidden },
            demandes = by('demandes'), SHOWN = ['send', 'cancel'],
            saisie = saisieDesQuestions({ cadre: by('chat-form'), texte: prompt, chat: by('chat-panel') });
          // (The page hides and shows those again at each state of the engine, by their attribute: shown here by their
          // own style, which it leaves alone. No sheet written in the page: its content policy refuses them.)
          const shown = (how = {}) => {
            for (const id of SHOWN) how[id] ? by(id).style.setProperty('display', how[id], 'important') : by(id).style.removeProperty('display');
            // (Une question laisse la place d'« Arrêter » d'après son attribut : tenu, lui aussi, le temps de l'état.)
            const cancel = by('cancel'), held = how.cancel === 'grid';
            delete cancel.hidden;
            cancel.hidden = held ? false : was.cancel;
            if (held) Object.defineProperty(cancel, 'hidden', { configurable: true, get: () => false, set: () => {} });
          };
          const strip = writing => {
            const options = document.querySelector('#chat-form .composer-options');
            options.querySelector('.dictee')?.remove();
            options.classList.toggle('is-dictating', writing !== null);
            by('dictate').classList.toggle('is-listening', writing === false);
            if (writing === null) return;
            const made = node('span', 'neuf dictee dans-chat'), leave = node('button', 'bouton-icone');
            leave.type = 'button';
            leave.setAttribute('aria-label', 'Ne pas garder la dictée');
            made.append(leave, vif(writing ? 'filet' : 'voix', { p: 0.6 }), node('span', 'dictee-temps', '12:34'), node('span', 'dictee-dit', 'Dictée : écoute en cours'));
            options.append(made);
          };
          const clear = () => { for (const item of messages.querySelectorAll('.held-try')) item.remove(); demandes.replaceChildren(); demandes.hidden = true; saisie.montrer(null); };
          const bottom = () => { area.scrollTop = area.scrollHeight; };
          const write = text => { prompt.value = text; prompt.dispatchEvent(new Event('input', { bubbles: true })); };
          // An answer of Moodix, drawn by trace.mjs: its line at its longest (its steps, its time, both speeds).
          const LONG = 'Le phare tourne toutes les cinq secondes : je garde ce rythme pour le faisceau dans la brume, et la mer reste agitée.';
          const reply = ({ ms = 754_000, bilan = { ms, lus: 1760, ecrits: 58 } } = {}) => {
            clear();
            const article = node('article', 'message assistant held-try'), body = node('div', 'message-body'), grid = node('div'),
              trace = traceDeReponse({ nom: 'Moodix', outils: { lire: async () => null, dire: () => {}, quandChange: () => {} } });
            trace.relire({ bilan, pensees: [LONG], etapes: [
              { genre: 'pense', ms: 41_000, resume: LONG.slice(0, 80) },
              { genre: 'cherche', ms: 1200, resume: 'phare brume faisceau', recherche: { requete: 'phare brume faisceau', finie: true, resultats: [
                { adresse: 'https://fr.wikipedia.org/wiki/Phare', site: 'fr.wikipedia.org', titre: 'Phare' }] } },
              { genre: 'commande', ms: 120_000, resume: 'node scripts/faire-la-brume.mjs --entree phare.png --sortie phare-brume.png', issue: 'delai' },
              { genre: 'ecrit', ms: 0, resume: 'C:/Projets/Le phare/notes/reperes-de-lumiere.md', issue: 'refuse' }] });
            article.append(trace.tete, trace.bloc, trace.seule, body, grid);
            messages.append(article);
            return { article, body, grid, trace };
          };
          // Un film, d'après une vue comme le serveur la dit : l'état de chaque plan. « demander » : sa demande, au bout du
          // fil ; « pose » : Moodix AI l'écrit au Studio.
          const film = (etats, { demander = false, pose = false } = {}) => {
            const { article, grid } = reply({ ms: 41_000 }), view = { article, placer: bloc => grid.after(bloc) }, talkId = 'essai', nothing = () => {},
              TEXTES = ['Le phare au crépuscule, la mer se retire', 'La nuit tombe, le faisceau commence à tourner sur les rochers et la mer agitée', 'La lampe s’allume derrière la vitre'],
              seul = mot => ({ mot, liste: [] }),
              vue = { projet: 'inbox', id: 'essai', name: 'Un phare dans la nuit, la mer agitée et la brume au ras de l’eau', revision: '1', secondes: 18, durees: { min: 1, max: 20 },
                choix: [{ cle: 'modele', ...seul('LTX 2.5') }, { cle: 'format', ...seul('16:9') }, { cle: 'taille', ...seul('1344 × 768') }],
                plans: etats.map((etat, rang) => ({ id: 'plan' + rang, rang: rang + 1, prompt: TEXTES[rang], secondes: 5 + rang, etat,
                  ...(etat === 'fait' ? { prise: { conversation: talkId, id: 'prise' + rang, index: 0, apercu: picture, adresse: null } } : {}),
                  ...(etat === 'encours' ? { travail: 'essai' } : {}),
                  ...(etat === 'echec' ? { file: 'ligne', erreur: 'La mémoire de la carte graphique n’a pas suffi pour cette vidéo.', refaire: { mot: '1024 × 576', change: {} } } : {}) })) },
              travail = { id: 'essai', state: 'generating', phase: 'creation', fraction: 0.46, previewUrl: picture },
              films = filmsDuChat({
                api: async route => ({ json: async () => (route === 'tools/job' ? travail : vue) }),
                demandes: { poser: (cle, { bloc }) => { demandes.replaceChildren(bloc.element); demandes.hidden = false; }, changer: nothing, retirer: nothing },
                voir: nothing,
                studio: { bobine: () => ({ arrange: () => new Promise(nothing) }), amener: async () => true, projet: () => 'inbox', ouvrir: nothing, montre: () => false },
              });
            if (pose) return void films.poser({ view, talkId, demande: { request: 'Un film' }, garde: { tool_call_id: 'film' } });
            films.relire({ view, talkId, appel: { id: 'film' }, resultat: { content: JSON.stringify({ status: 'film_sent', request: 'Un film', bobine: { project: 'inbox', id: 'essai', name: vue.name } }) } });
            if (demander) void films.ecrit({ view, talkId, evenement: { appel: 'film', total: etats.length, complet: true, enFile: 0 } });
          };
          const ASKED = 'Reprends l’image 186 et fais-en une version de nuit, avec la mer plus agitée, le phare allumé, une brume légère au ras de l’eau ' +
            'et un cadrage un peu plus serré sur le rocher, sans changer la couleur du ciel ni le grain.';
          const ANSWER = ['Voici ce que je propose pour la version de nuit, en trois points :', '',
            '1. **La lumière** : le phare allumé, un faisceau qui balaie la brume de gauche à droite.',
            '2. **La mer** : plus agitée, des vagues courtes qui battent la base du rocher.', '',
            '| Réglage | Avant | Après |', '| --- | --- | --- |', '| Lumière | crépuscule | nuit claire |', '',
            '\`\`\`', 'lighthouse at night, rough sea, light beam sweeping the mist, tight framing on the rock, fine film grain', '\`\`\`', '',
            'Un lien : https://exemple.invalid/un-tres-long-chemin/sans-espace/qui-ne-se-coupe-pas-facilement/du-tout.html'].join('\\n');
          const answered = () => {
            const { article, body } = reply(), user = node('article', 'message user held-try');
            user.append(node('div', 'message-body', ASKED));
            article.before(user);
            body.classList.add('markdown');
            body.innerHTML = markdownToHtml(ANSWER);
            return user;
          };
          // Ce qu'il demande, au bout du fil.
          const ask = (made, { answer = true } = {}) => { answer ? reply({ bilan: null }) : clear(); demandes.replaceChildren(made.element); demandes.hidden = false; };
          // Ses questions, à la place de la saisie, pendant sa réponse.
          const question = bloc => { reply({ bilan: null }); shown(bloc.saisie.arret ? { cancel: 'grid' } : {}); saisie.montrer(bloc); };
          const approval = demande => demandesDAccord({ file: { de: () => null, poser: (key, { bloc }) => ask(bloc), retirer: () => {} } })
            .montrer({ tourId: 'essai', talkId: 'essai', demande: { kind: 'accord', id: 'a1', ...demande } });
          const nothing = () => {};
          // (Each state ends at the foot of the conversation, but those that say where they stand: true.)
          window.__held = {
            bottom,
            states: {
              'la conversation, en haut': () => { clear(); area.scrollTop = 0; return true; },
              'la conversation, en bas': () => clear(),
              'un long message, une longue réponse': () => { answered().scrollIntoView({ block: 'start' }); return true; },
              'la fin d’une longue réponse': () => void answered(),
              'la trace ouverte': () => { const { body, trace } = reply(); body.textContent = LONG; trace.tete.click(); },
              'un film que le Studio écrit': () => film([], { pose: true }),
              'un film dont les plans se demandent': () => film(['a-creer', 'a-creer', 'a-creer'], { demander: true }),
              'un film qui se crée': () => film(['fait', 'encours', 'attend']),
              'un plan de film raté, les autres à créer': () => film(['fait', 'echec', 'a-creer']),
              'un film fini': () => film(['fait', 'fait', 'fait']),
              'des remarques sur trois prises': () => question(blocDesRemarques({ repondre: nothing, prises: [184, 185, 186].map((take, index) => ({
                take, thumb: picture, media: 'image',
                understood: ['Plus sombre, la mer agitée.', 'Garder telle quelle.', 'Resserrer le cadrage sur le rocher, sans toucher au ciel.'][index] })) })),
              'un choix entre deux prises': () => question(blocDuChoix({ question: 'Laquelle voulez-vous animer : la 185 ou la 186 ?', repondre: nothing,
                prises: [185, 186].map(take => ({ take, mots: 'Un phare sur son rocher, la nuit', thumb: picture, media: 'image' })) })),
              '« Continuer ? », sa réponse à moitié écrite': () => { demandesDAccord({ file: { de: () => null, poser: (key, { bloc }) => question(bloc), retirer: () => {} } })
                .montrer({ tourId: 'essai', talkId: 'essai', demande: { kind: 'continuer', id: 'c1', reponses: 400 } }); write(ASKED); },
              'une commande à autoriser': () => { shown(); write(''); return approval({ genre: 'commande', raison: 'commande', detail: 'npm run build', toujours: 'commande' }); },
              'une longue commande d’un sous-agent': () => approval({ genre: 'commande', raison: 'commande', qui: 'Préparer la mise en ligne',
                detail: ['npx sharp-cli -i "images/*.png" -o dist/images/en-pleine-taille -f avif --quality 62', 'npm ci', 'npm test', 'npm run build', 'npm run lint'].join('\\n') }),
              'un fichier hors du Workspace': () => approval({ genre: 'ecriture', raison: 'dehors', toujours: 'ecriture-dossier',
                detail: 'F:\\\\Documents\\\\Un dossier au nom assez long\\\\reperes-de-lumiere-du-phare.md', dossier: 'F:\\\\Documents\\\\Un dossier au nom assez long' }),
              'un message resté sans réponse': () => ask(blocDuBlocage(blocageDit({ code: 'moteur', erreur: '', modele: 'Qwen3.5-9B' }),
                { relancer: nothing, modele: nothing, journaux: nothing, retirer: nothing, nouvelle: nothing }), { answer: false }),
              'une longue saisie': () => { clear(); write(ASKED + ' ' + ASKED); },
              // The dictation in the input, its strip in the place of « + », written as dictation.mjs writes it
              // (listening, writing): its model is not simulated yet at this point of the verification.
              'la dictée écoute': () => { write(''); strip(false); },
              'la dictée écrit': () => strip(true),
              'pendant la réponse': () => { strip(null); shown({ send: 'none', cancel: 'grid' }); },
              '« Libérer le GPU »': () => { shown(); ask(blocDeDemande({ nom: 'La carte', titre: 'La carte graphique est restée prise par la dernière génération.',
                seule: true, boutons: [{ mot: 'Libérer le GPU', sorte: 'oui', action: nothing }] })); },
              // (Written where the page reads it: the pill says it at its next word.)
              'un long nom de conversation': () => { shown();
                by('conversation-title').textContent = 'Un phare dans la nuit, la mer agitée et la brume au ras de l’eau';
                prompt.dispatchEvent(new Event('input', { bubbles: true })); },
            },
            restore: () => { clear(); strip(null); write(was.prompt); by('conversation-title').textContent = was.title;
              shown(); delete window.__held; },
          };
          return Object.keys(window.__held.states);
        })()`),
      async () => {
        const wrong = [],
          names = await js(`Object.keys(window.__held?.states ?? {})`),
          box = () => js(`(() => { const at = document.getElementById('chat-panel').getBoundingClientRect(); return [at.left, at.top, at.width, at.height].map(Math.round); })()`),
          opening = await box(),
          page = await js(`[innerWidth, innerHeight]`);
        if (names.length < 20) wrong.push('les états de la fenêtre n’ont pas été écrits');
        // (22/12) Sa taille, 404 × 560, et plus petite, comme une petite page la laisse (chat/boule.mjs).
        if (opening[2] !== 404 || opening[3] !== 560) wrong.push('ouverte à ' + opening.join(', '));
        const sizes = [['à l’ouverture', opening[2], opening[3]], ['dans une petite page', 320, 300]];
        for (const name of names) {
          const stands = await js(`window.__held.states[${JSON.stringify(name)}]()`);
          await wait(120);
          for (const [where, width, height] of sizes) {
            await windowTo(width, height);
            await wait(100);
            if (stands !== true) await js(`window.__held.bottom()`);
            await wait(80);
            await saisiePosee();
            for (const what of await js(WINDOW_HOLDS)) wrong.push(`${name}, ${where} : ${what}`);
          }
        }
        await js(`window.__held?.restore()`);
        // Back to its own size.
        await windowTo(opening[2], opening[3]);
        for (const what of wrong) problems.push([step, 'état', what]);
        return wrong.length === 0;
      },
      { within: 0 },
    );
    await run(
      'Conversation : Échap referme le petit chat, le focus sur la boule',
      async () => {
        // (The input emptied first: a « # » typed there before opens the list of the references, which Échap closes
        // first.)
        await emptied('#prompt');
        await js(`document.getElementById('prompt').focus()`);
        // (A bubble seen on the screen takes the first Échap: help-tips.mjs. 0.6.742: only then is a second one
        // pressed; a bubble not seen lets the window fold back at the first.)
        const seen = await js(BUBBLE_SEEN);
        await key('Escape', 'Escape', 27);
        await wait(150);
        if (seen && (await js(`document.body.dataset.chat === 'open'`))) await key('Escape', 'Escape', 27);
      },
      () =>
        js(`document.body.dataset.chat !== 'open' && document.getElementById('conv-head').hidden &&
          document.activeElement?.id === 'agent-open' && document.getElementById('prompt').placeholder === 'Écrivez à Moodix…'`),
      { within: 1500 },
    );
    // (0.6.620) A take was clicked in the Studio: in the Archives, nothing is clicked as one arrives. The small window
    // says so (21/12, décision 17: « Écrivez à Moodix… »). (0.6.811, Léo le 05/12) Its picture follows all the same beside both
    // microphones, under its grey veil, its bubble « Vous regardiez l’image n » (the dictation was the microphone
    // alone, the take forgotten); the pill and the dictation at the same place as in the Studio with it. The room has
    // neither the light of the last take, nor the iridescent one (even chosen), nor its halos and its vignette: its
    // neutral halo at the top, its grain.
    const VEILED = `(() => {
      const wrong = [];
      for (const [name, host] of [['saisie', '#chat-form #dictate']]) {
        if (!document.querySelector(host)?.getClientRects().length) continue;
        const frame = document.querySelector(host + ' > .conv-look'), picture = frame?.querySelector('img');
        if (!frame?.getClientRects().length || !picture) { wrong.push(name + ' : l’image de la prise regardée n’a pas suivi'); continue; }
        for (const move of frame.getAnimations()) move.finish();
        const style = getComputedStyle(frame);
        if (!frame.classList.contains('is-before') || !/grayscale\\(1\\)/.test(style.filter) || !(Number(style.opacity) < 0.6) ||
          style.backgroundColor === 'rgba(0, 0, 0, 0)')
          wrong.push(name + ' : l’image n’est pas sous son voile gris');
        if (!/^Vous regardiez l’image( \\d+)?$/.test(frame.dataset.tip || frame.title)) wrong.push(name + ' : sa bulle dit « ' + (frame.dataset.tip || frame.title) + ' »');
      }
      return wrong;
    })()`;
    let studioCorner = null;
    await run(
      // (0.6.875, his word of 12/12: « le fond disparaît quand on va dans Archives, c'est un bug ») The light of the room
      // stays in the Archives: the one of the last take, or the irisée when it is chosen; no neutral halo of their own.
      'Archives : la prise regardée dans le Studio suit sous son voile, « Écrivez à Moodix… », la lumière de la salle',
      async () => {
        studioCorner = await js(CORNER);
        if (!(await openArchives())) return false;
        await arrived('library');
        return click('#agent-open');
      },
      async () => {
        const light = await until(
          () =>
            js(`(() => {
              // Un fond s'efface en fondu : ce qui compte est où il va.
              const shown = selector => { const piece = document.querySelector(selector); for (const move of piece.getAnimations()) if (move instanceof CSSTransition) move.finish();
                  const style = getComputedStyle(piece); return style.display !== 'none' && style.visibility !== 'hidden' && Number(style.opacity) > 0; },
                root = document.documentElement,
                before = root.dataset.lighting;
              root.dataset.lighting = 'irisee';
              const iris = shown('.room-iris') && !shown('.room-veil') && !shown('.room-glow');
              root.dataset.lighting = 'prise';
              const take = shown('.room-veil') && shown('.room-glow') && !shown('.room-iris');
              if (before === undefined) delete root.dataset.lighting; else root.dataset.lighting = before;
              return document.body.dataset.chat === 'open' && document.getElementById('prompt').placeholder === 'Écrivez à Moodix…'
                && iris && take && shown('.room-vignette') && !shown('.room-reel') && shown('.room-grain');
            })()`),
          1500,
        );
        const said = await js(VEILED),
          corner = await js(CORNER);
        if (corner.wrong || !corner.look) said.push('pastille : ' + (corner.wrong || 'sans image'));
        // (Their place and their size: the pill is lit while its window is open, its colours are not compared here.)
        else if (studioCorner?.look && studioCorner.at.split(' · ')[0] !== corner.at.split(' · ')[0])
          said.push(`la pastille et la dictée changent du Studio (${studioCorner.at}) aux Archives (${corner.at}), l’image à côté du micro`);
        for (const what of said) problems.push([step, 'état', what]);
        return Boolean(light) && said.length === 0;
      },
    );
    await run(
      'Archives : Échap replie la petite fenêtre',
      async () => {
        await js(`document.getElementById('prompt').focus()`);
        const seen = await js(BUBBLE_SEEN);
        await key('Escape', 'Escape', 27);
        await wait(150);
        if (seen && (await js(`document.body.dataset.chat === 'open'`))) await key('Escape', 'Escape', 27);
      },
      () => js(`document.body.dataset.chat !== 'open' && document.body.dataset.view === 'library'`),
      { within: 1500 },
    );
    // (0.6.811) What was looked at follows in the Chat too: in the microphone of its input, under its veil (the Chat
    // has no pill), the foot of the input whole; back in the Studio, whose screen still shows it, in colours again.
    // Then the Archives, as the steps after this one find them.
    await run(
      'Média regardé : sous son voile dans le Chat, en couleurs au retour dans le Studio',
      async () => {
        await click('#chat-open');
        return arrived('chat');
      },
      async () => {
        await wait(200);
        const wrong = await js(VEILED);
        wrong.push(...(await js(`(() => {
          const mic = document.getElementById('dictate'), frame = mic.querySelector(':scope > .conv-look'),
            form = document.getElementById('chat-form').getBoundingClientRect(), send = document.getElementById('send').getBoundingClientRect();
          if (!frame?.getClientRects().length) return ['Chat : pas d’image dans le micro de la saisie'];
          const box = mic.getBoundingClientRect(), look = frame.getBoundingClientRect(), found = [];
          if (box.left < form.left || box.right > send.left + 0.5 || box.bottom > form.bottom) found.push('Chat : le micro et son image sortent du pied de la saisie');
          if (look.left < box.left || look.right > box.right + 0.5 || Math.abs(look.top + look.height / 2 - (box.top + box.height / 2)) > 0.6)
            found.push('Chat : l’image n’est pas dans son bouton, à mi-hauteur');
          return found;
        })()`)));
        await click('#studio-open');
        await arrived('studio');
        await wait(300);
        const back = await js(`(() => {
          const frame = document.querySelector('#chat-form #dictate > .conv-look'), said = frame?.dataset.tip || frame?.title || '';
          return !frame ? 'absente' : frame.classList.contains('is-before') ? 'encore sous son voile' : /^Vous regardez /.test(said) ? '' : 'en couleurs, sa bulle « ' + said + ' »';
        })()`);
        if (back) wrong.push('Studio, au retour : l’image ' + back);
        await openArchives();
        await arrived('library');
        for (const what of wrong) problems.push([step, 'état', what]);
        return wrong.length === 0;
      },
    );
  }
  /**
   * (0.6.714) A CLOUD model in the Studio (lib/studio-cloud.mjs, public/studio-cloud.mjs), with the tools of the shipped
   * workflows: without an account that creates, no word of the cloud in any mode; with one, Seedance in the list of
   * Vidéo with CLOUD and its price, its cases and its settings those of the table (« Référence » and « Vidéo d’entrée »
   * greyed with why, « − 1 + » held, the resolution it is made at), the price on « Créer » following the length;
   * « Créer » opens the window of the price, nothing goes without its click (« Annuler », then « Payer et créer » with
   * its agreement); without a graphics card, the local models greyed and Seedance in hand. Its answers simulated, as
   * those of the queue (creationPaused): nothing goes to any service.
   */
  async function studioCloud() {
    const viewport = (width, height) =>
      send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
    const lengths = [4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15],
      formats = ['16:9', '9:16', '1:1'],
      by = {};
    for (const seconds of lengths)
      for (const format of formats) by[`${seconds}|${format}`] = Math.round(seconds * (format === '1:1' ? 0.0425 : 0.0756) * 1e6) / 1e6;
    const seedance = {
      id: 'cloud:seedance-2-0-mini',
      name: 'Seedance 2.0 Mini',
      description: 'Seedance 2.0 Mini is a video generation model from ByteDance.',
      media: 'video',
      verb: 'create_video',
      family: 'cloud:seedance-2-0-mini',
      does: '',
      for: '',
      styled: false,
      layout: false,
      direct: false,
      assistantSize: false,
      stages: false,
      seeded: false,
      roles: {
        start_image: { count: 1, media: ['image'], many: false },
        end_image: { count: 1, media: ['image'], many: false },
        reference: { count: 0, media: ['image'], many: true },
      },
      inputs: {},
      lengths: { seconds: lengths, standard: 5 },
      loras: [],
      settings: [],
      cloud: {
        where: 'CLOUD',
        account: 'openrouter',
        accountName: 'OpenRouter',
        maker: 'ByteDance',
        formats,
        resolution: '720p',
        off: {},
        apart: [],
        limits: ['Une vidéo lancée ne peut plus être arrêtée : elle sera payée.'],
        realPeople: false,
        prices: { by, each: {}, max: false, unit: 'video', standard: 5, resolution: '720p' },
      },
    };
    const withSeedance = (tools, greyed = false) => {
      const given = structuredClone(tools);
      if (greyed)
        for (const list of Object.values(given.tools))
          for (const model of list) {
            delete model.missing;
            model.unavailable = `${model.name} demande une carte graphique NVIDIA : son pilote n’en voit aucune sur cet ordinateur.`;
          }
      given.tools.create_video = [...given.tools.create_video, seedance];
      return given;
    };
    const kept = [
      { urlPattern: '*/api/studio', requestStage: 'Request' },
      { urlPattern: '*/api/tools/actions', requestStage: 'Request' },
    ];
    // The tools read again as when the settings close (studioQueue, `given`): the Studio reads them as it comes back.
    const given = async (tools, ready) => {
      studioGiven = tools;
      if (!(await click('#settings-open')) || (await until(dialog('settings'), 2000)) === false) return false;
      await key('Escape', 'Escape', 27);
      if ((await until(noDialog, 2000)) === false || !(await click('#chat-open'))) return false;
      await wait(400);
      await click('#studio-open');
      await wait(300);
      await click('#studio-kinds .kind-tab[data-mode="video"]');
      return until(() => js(`Boolean(document.querySelector('#studio-view ${ready}'))`), 5000);
    };
    const choose = id =>
      js(`(() => {
        const list = document.querySelector('#studio-view select.studio-model-pick');
        if (!list || ![...list.options].some(option => option.value === ${JSON.stringify(id)})) return false;
        list.value = ${JSON.stringify(id)};
        list.dispatchEvent(new Event('change', { bubbles: true }));
        return true;
      })()`);
    const write = text =>
      js(`(() => {
        const area = document.getElementById('studio-prompt');
        if (!area) return false;
        area.value = ${JSON.stringify(text)};
        area.dispatchEvent(new Event('input', { bubbles: true }));
        return true;
      })()`);
    const label = () => js(`document.querySelector('#studio-view .studio-go-label')?.textContent ?? ''`);
    await viewport(1280, 720);
    await run(
      'Studio CLOUD : sans compte, aucun mot du cloud (Vidéo, Image, Son)',
      async () => {
        await click('#studio-open');
        return until(() => js(`Boolean(document.querySelector('#studio-view .studio-go'))`), 3000);
      },
      async () => {
        for (const kind of ['video', 'image', 'audio']) {
          await click(`#studio-kinds .kind-tab[data-mode="${kind}"]`);
          await wait(250);
          const said = await js(`(() => {
            const view = document.getElementById('studio-view'),
              notes = [...view.querySelectorAll('option')].map(option => option.dataset.note ?? '').join(' ');
            return /cloud/i.test(view.textContent + ' ' + notes + ' ' + (view.querySelector('.studio-go')?.title ?? ''));
          })()`);
          if (said) problems.push([step, 'état', 'le mot CLOUD dans le mode ' + kind + ' sans compte']);
          if (said) return false;
        }
        return true;
      },
    );
    creation = { asked: [], job: null, proposal: null, fail: '', executed: [], cloud: null };
    await send('Fetch.enable', {
      patterns: [
        ...kept,
        ...['action', 'revise', 'execute', 'job*', 'cancel'].map(name => ({ urlPattern: '*/api/tools/' + name })),
        { urlPattern: '*/api/status*', requestStage: 'Response' },
      ],
    });
    await run(
      'Studio CLOUD : Seedance dans la liste de Vidéo, son nom, CLOUD et son prix',
      () => given(withSeedance(shippedStudio), 'select.studio-model-pick'),
      async () => {
        if (!(await tap('#studio-view .modele-bouton'))) return false;
        await wait(250);
        const item = await js(`(() => {
          const found = [...document.querySelectorAll('.menu-lignes button')].find(item => item.textContent.startsWith('Seedance 2.0 Mini'));
          return found ? found.textContent : '';
        })()`);
        await key('Escape', 'Escape', 27);
        if (!item.endsWith('CLOUD · ≈ 0,38 $ les 5 s')) problems.push([step, 'état', 'la liste dit « ' + item + ' »']);
        return item.endsWith('CLOUD · ≈ 0,38 $ les 5 s');
      },
    );
    await run(
      'Studio CLOUD : Seedance choisi, ses cases et ses réglages (Début, Fin, − 1 +, 720p)',
      async () => {
        if (!(await choose(seedance.id))) return false;
        await wait(300);
        return true;
      },
      async () => {
        const seen = await js(`(() => {
          const tip = element => element?.dataset?.tip || element?.title || '',
            pieces = [...document.querySelectorAll('#studio-view .studio-piece-word')].map(word => word.textContent),
            tries = document.querySelector('#studio-view .studio-tries'),
            size = document.querySelector('#studio-view select.studio-bar-size'),
            format = document.querySelector('#studio-view select.studio-bar-format');
          return {
            face: document.querySelector('#studio-view .modele-bouton')?.textContent ?? '',
            go: document.querySelector('#studio-view .studio-go-label')?.textContent ?? '',
            pieces,
            tries: [tip(tries), [...(tries?.querySelectorAll('button') ?? [])].every(step => step.disabled)],
            // (Its bubble on the button of our list, glass-menu.mjs, next to it.)
            size: [size?.options[0]?.textContent, size?.disabled, tip(size) || tip(size?.nextElementSibling)],
            // (0.6.866) Every format listed, those it does not make greyed: the ones it makes are the choosable ones.
            formats: [...(format?.options ?? [])].filter(option => !option.disabled).map(option => option.value).join(),
            listed: (format?.options ?? []).length,
          };
        })()`);
        await key('Escape', 'Escape', 27);
        const wanted = {
          face: 'Seedance 2.0 MiniCLOUD · ≈ 0,38 $ les 5 s',
          // (Its price at the length the draft of Vidéo had, the nearest one it makes.)
          go: /^Créer · ≈ \d+,\d\d \$$/.test(seen.go) ? seen.go : 'Créer · ≈ …',
          // (22/12, maquette) Ce qu'il prend, dans la colonne ; rien d'autre.
          pieces: ['Début', 'Fin'],
          tries: ['En CLOUD, une création à la fois : un prix et un accord pour chacune.', true],
          size: ['720p', true, 'Seedance 2.0 Mini crée en 720p : son prix est compté ainsi.'],
          formats: '16:9,9:16,1:1',
          listed: 8,
        };
        const same = JSON.stringify(seen) === JSON.stringify(wanted);
        if (!same) problems.push([step, 'état', JSON.stringify(seen)]);
        return same;
      },
    );
    // (0.6.861) Seedance has no settings window once its duration moves to the pieces line.
    const duration = '#studio-view .studio-span-time';
    await run(
      'Studio CLOUD : la durée passe à 8 s par la pilule, le prix de « Créer » la suit',
      async () => {
        // (Un clic l'écrit au clavier : ici, les flèches.)
        await js(`document.querySelector(${JSON.stringify(duration)})?.focus()`);
        // Start at the minimum of 4 s so the keys do not depend on the previously selected model.
        await press('Home', 'Home', 36);
        for (let n = 0; n < 4; n++) await press('ArrowRight', 'ArrowRight', 39);
        return true;
      },
      async () => {
        const word = await label(),
          seconds = await js(`document.querySelector(${JSON.stringify(duration)})?.getAttribute('aria-valuenow')`),
          // (No duplicate: no duration bar anywhere, the pill is the only control of this model.)
          bar = await js(`Boolean(document.querySelector('input.studio-bar[data-ai="duration"]'))`);
        if (seconds !== '8') problems.push([step, 'état', 'durée affichée : ' + (seconds ?? 'absente')]);
        if (word !== 'Créer · ≈ 0,60 $') problems.push([step, 'état', '« ' + word + ' »']);
        if (bar) problems.push([step, 'état', 'une barre de durée reste pour Seedance']);
        return seconds === '8' && word === 'Créer · ≈ 0,60 $' && !bar;
      },
    );
    // (0.6.773, relecture de l'interface, B) « Créer · ≈ 0,60 $ » does not fit beside « − 1 + » at his sizes: the foot
    // goes on two lines, the prompt keeps two lines of text (it fell to nothing), nothing over anything.
    for (const [width, height] of [
      [1270, 675],
      [1158, 675],
    ])
      await run(`Studio CLOUD : le prompt garde deux lignes, le prix sur « Créer » (${width} × ${height})`,
      async () => {
        await viewport(width, height);
        await wait(300);
        return true;
      }, async () => {
        const found = await js(PANEL_FIT),
          word = await label();
        for (const what of found) problems.push([step, 'état', what]);
        if (word !== 'Créer · ≈ 0,60 $') problems.push([step, 'état', '« ' + word + ' »']);
        return found.length === 0 && word === 'Créer · ≈ 0,60 $';
      });
    await viewport(1280, 720);
    creation.cloud = {
      where: 'CLOUD',
      model: 'Seedance 2.0 Mini',
      modelId: seedance.id,
      account: 'openrouter',
      accountName: 'OpenRouter',
      price: 0.6048,
      max: false,
      priceLabel: '≈ 0,60 $ les 8 s',
      limits: ['Une vidéo lancée ne peut plus être arrêtée : elle sera payée.'],
      agreement: { token: 'accord-verification', usd: 0.6048 },
    };
    await run(
      'Studio CLOUD : « Créer » ouvre la fenêtre du prix ; « Annuler », rien n’est parti',
      async () => {
        await write('Un renard roux court dans la neige fraîche, la caméra le suit au ras du sol');
        if ((await until(() => js(`document.querySelector('#studio-view .studio-go')?.disabled === false`), 3000)) === false)
          return false;
        if (!(await tap('#studio-view .studio-go'))) return false;
        // (The conversation of the take is begun and kept first: under a loaded machine, a few seconds.)
        if ((await until(dialog('tool-dialog'), 10000)) === false) return false;
        await wait(1500);
        return true;
      },
      async () => {
        const said = await js(`[document.getElementById('tool-title').textContent, document.getElementById('tool-name').textContent,
          document.getElementById('tool-once').textContent]`);
        const wanted = ['Création CLOUD · Confirmer ?', 'Seedance 2.0 Mini · CLOUD · OpenRouter · ≈ 0,60 $ les 8 s',
          'Créer · ≈ 0,60 $ les 8 s'];
        if (JSON.stringify(said) !== JSON.stringify(wanted)) problems.push([step, 'état', JSON.stringify(said)]);
        const asked = creation.asked.length === 1 && JSON.parse(JSON.stringify(creation.lastArgs ?? {}));
        if (!asked || asked.workflow !== seedance.id || asked.duration !== 8 || !formats.includes(asked.format) || 'width' in asked)
          problems.push([step, 'état', 'demande envoyée : ' + JSON.stringify(asked)]);
        if (creation.executed.length) problems.push([step, 'état', 'parti sans le clic']);
        await click('#tool-deny');
        const closed = await until(noDialog, 2000),
          back = await until(async () => (await label()) === 'Créer · ≈ 0,60 $', 4000);
        if (back === false) problems.push([step, 'état', '« ' + (await label()) + ' » après « Annuler »']);
        return JSON.stringify(said) === JSON.stringify(wanted) && closed !== false && creation.executed.length === 0 && back !== false;
      },
    );
    await run(
      'Studio CLOUD : « Créer · ≈ 0,60 $ » part avec l’accord de ce prix, puis « Arrêter »',
      async () => {
        if ((await until(() => js(`document.querySelector('#studio-view .studio-go')?.disabled === false`), 3000)) === false)
          return false;
        if (!(await tap('#studio-view .studio-go'))) return false;
        if ((await until(dialog('tool-dialog'), 10000)) === false) return false;
        return tap('#tool-once');
      },
      async () => {
        const sent = await until(async () => creation.executed.length === 1, 3000);
        const body = creation.executed[0] ?? {};
        const agreed = sent !== false && body.permission === 'once' && body.cloudAgreement?.token === 'accord-verification' &&
          body.cloudAgreement?.usd === 0.6048 && body.approvalToken === 'jeton-file' && body.trace === 'studio';
        if (!agreed) problems.push([step, 'état', 'envoyé : ' + JSON.stringify(body)]);
        await until(() => js(`Boolean(document.querySelector('#studio-view .studio-stop'))`), 3000);
        await click('#studio-view .studio-stop');
        const back = await until(async () => (await label()) === 'Créer · ≈ 0,60 $', 5000);
        return agreed && back !== false;
      },
    );
    await run(
      'Studio CLOUD : sans carte graphique, les modèles locaux grisés, Seedance en main (1912 × 1020)',
      async () => {
        await viewport(1912, 1020);
        creation.cloud = null;
        return given(withSeedance(shippedStudio, true), 'select.studio-model-pick');
      },
      async () => {
        const seen = await js(`(() => {
          const list = document.querySelector('#studio-view select.studio-model-pick'),
            options = [...(list?.options ?? [])];
          return {
            chosen: list?.value,
            greyed: options.filter(option => option.value !== ${JSON.stringify(seedance.id)}).every(option => option.disabled && /carte graphique NVIDIA/.test(option.title || option.dataset.tip || '')),
            page: document.documentElement.scrollHeight <= innerHeight + 1,
          };
        })()`);
        await write('Un renard roux dans la neige');
        await wait(300);
        const word = await label(),
          lit = await js(`!document.querySelector('#studio-view .studio-go').disabled`);
        const ok = seen.chosen === seedance.id && seen.greyed && seen.page && word.startsWith('Créer · ≈') && lit;
        if (!ok) problems.push([step, 'état', JSON.stringify({ ...seen, word, lit })]);
        return ok;
      },
    );
    await write('');
    await given(null, '.studio-go:not(.studio-get)');
    await send('Fetch.enable', { patterns: kept });
    await wait(300);
    creation = null;
    await viewport(1280, 720);
  }
  async function stillInPlace() {
    const viewport = (width, height) =>
      send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
    const place = async () =>
      JSON.parse(
        await js(`(() => {
          const box = selector => document.querySelector(selector)?.getBoundingClientRect(),
            tenth = value => (value === undefined ? null : Math.round(value * 10) / 10),
            line = box('#studio-view .studio-under'),
            screen = box('#studio-view .studio-block.is-preview'),
            go = box('#studio-view .studio-go-group');
          // (0.6.600) The takes of the project in the Prises at the right of the page; the line of a failure over the foot
          // of the screen, never pushing anything.
          return JSON.stringify({
            go: tenth(go?.top),
            sortie: tenth(box('#bobine-view .montage-takes')?.height),
            under: tenth(line?.height),
            // As wide as the block, its words cut there: as wide as they were, centred, a long failure went past both
            // edges of the block (seen while making 0.6.474).
            inside: line?.left >= screen?.left && line?.right <= screen?.right && line?.width >= 0.8 * screen?.width,
            empty: Boolean(document.querySelector('#bobine-view .montage-takes .montage-none')),
            error: document.querySelector('#studio-view .studio-under > .studio-error')?.textContent ?? '',
            scrolls: document.documentElement.scrollHeight > innerHeight + 1,
          });
        })()`),
      );
    let full = null;
    /** What differs from the Prises full and its « Créer », said; true when nothing does. */
    const kept = (seen, where) => {
      const wanted = [];
      if (!full?.go || !seen.go || !seen.sortie) wanted.push(where + ' : « Créer » ou les Prises manquent');
      else {
        const moved = Math.round((seen.go - full.go) * 10) / 10;
        if (Math.abs(moved) > 0.5) wanted.push(`${where} : « Créer » a bougé de ${moved} px`);
        if (Math.abs(seen.sortie - full.sortie) > 0.5)
          wanted.push(`${where} : les Prises font ${seen.sortie} px au lieu de ${full.sortie}`);
      }
      if (!seen.inside) wanted.push(where + ' : la ligne d’un échec n’a pas la largeur du bloc de l’écran');
      if (seen.scrolls) wanted.push(where + ' : la page défile');
      for (const what of wanted) problems.push([step, 'état', what]);
      return wanted.length === 0;
    };
    const write = words =>
        js(`(() => {
          const box = document.getElementById('studio-prompt');
          if (!box) return false;
          box.value = ${JSON.stringify(words)};
          box.dispatchEvent(new Event('input', { bubbles: true }));
          return true;
        })()`),
      // The seed, in the window of « Plus de réglages », opened then closed again.
      seed = async value => {
        await click('#studio-view .studio-more-pill');
        await wait(200);
        const set = await js(`(() => {
          const seed = document.querySelector('#studio-view .studio-seed input');
          if (!seed) return false;
          seed.value = ${JSON.stringify(value)};
          seed.dispatchEvent(new Event('input', { bubbles: true }));
          return true;
        })()`);
        await click('#studio-view .studio-more-pill');
        return set;
      },
      // A project made in the panel, as the user makes one (« Nouveau projet », its name, Entrée): it comes in the list,
      // empty (21/12). `enter`: then a new conversation in it, by its « + ».
      project = async (name, { enter = true } = {}) => {
        if (!(await openPanel()) || !(await click('.projets-nouveau'))) return false;
        const made = await js(`(() => {
          const field = document.querySelector('.projets-pied input');
          if (!field) return false;
          field.value = ${JSON.stringify(name)};
          field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
          return true;
        })()`);
        if (!made) return false;
        const listed = await until(() => js(`[...document.querySelectorAll('.projets-ligne.projet .projets-tete > .coupe:first-child')]
          .some(name => name.textContent.trim() === ${JSON.stringify(name)})`), 4000);
        if (!listed) return false;
        if (!enter) return key('Escape', 'Escape', 27).then(() => true);
        return newTalkIn(name);
      };
    await run(
      'Studio : « Créer » et les Prises d’un projet plein (1280 × 720)',
      async () => {
        await viewport(1280, 720);
        await click('#studio-open');
        await wait(900);
        return click('#studio-kinds .kind-tab[aria-label="Image"]');
      },
      async () => {
        full = await place();
        if (full.go && full.sortie && !full.empty) return kept(full, 'Prises pleines');
        problems.push([step, 'état', 'les Prises pleines manquent : ' + JSON.stringify(full)]);
        return false;
      },
    );
    await run(
      'Studio : un échec dit sous l’écran, « Créer » ne bouge pas',
      async () => {
        // (Des chiffres seulement : un nombre trop grand est refusé.)
        const set = await seed('99999999999999999999');
        await write('Un phare dans la tempête, la nuit');
        await click('#studio-view .studio-go');
        await until(() => js(`Boolean(document.querySelector('#studio-view .studio-under > .studio-error'))`), 3000);
        return set;
      },
      async () => {
        const seen = await place();
        if (seen.error) return kept(seen, 'après un échec');
        problems.push([step, 'état', 'aucun échec dit sous l’écran']);
        return false;
      },
    );
    // (0.6.474) The tools of the Studio as the server gives them when no model of Image is on this computer (`missing`,
    // a free licence: nothing to read first), then while the engine starts (`engine`, every model said not ready).
    // Looked at only: nothing is pressed, nothing downloaded. The page opened again on the Studio in Image each time.
    // (0.6.501: absentStudio, at the top of this file.)
    const startingStudio = () => {
        const given = structuredClone(shippedStudio);
        for (const list of Object.values(given.tools))
          for (const model of list) model.unavailable = 'Le moteur de génération démarre…';
        return { ...given, engine: { state: 'starting' } };
      },
      reopen = async () => {
        await send('Page.reload');
        await wait(2000);
        await viewport(1280, 720);
        await click('#studio-open');
        await wait(900);
        return click('#studio-kinds .kind-tab[aria-label="Image"]');
      };
    await run(
      'Studio : « Télécharger » à la place de « Créer », ce qui manque sous l’écran (1280 × 720)',
      async () => {
        studioGiven = absentStudio(shippedStudio);
        await reopen();
        return until(() => js(`Boolean(document.querySelector('#studio-view .studio-go.studio-get'))`), 5000);
      },
      async () => {
        const seen = await place(),
          said = await js(`document.querySelector('#studio-view .studio-under > .studio-absent-line')?.textContent ?? ''`);
        if (!said) problems.push([step, 'état', 'ce qui manque n’est pas dans la ligne sous l’écran']);
        return kept(seen, 'modèle absent') && Boolean(said);
      },
    );
    await run(
      'Studio : le moteur qui démarre, son verre à la place de « Créer » (1280 × 720)',
      async () => {
        studioGiven = startingStudio();
        await reopen();
        return until(() => js(`Boolean(document.querySelector('#studio-view .studio-engine-go'))`), 5000);
      },
      async () => Boolean(await js(`document.querySelector('#studio-view .studio-engine-go')?.checkVisibility()`)) && (await js(PANEL_FIT)).length === 0,
    );
    // The Studio of the shipped tools again, for what follows.
    studioGiven = null;
    await reopen();
    await until(() => js(`Boolean(document.querySelector('#studio-view .studio-go:not(.studio-get)'))`), 5000);
    await run(
      'Archives : la tête reste en haut quand la planche défile (1280 × 380)',
      async () => {
        await seed('');
        await viewport(1280, 380);
        await openArchives();
        // Les vignettes de la visite précédente peuvent encore être là pendant le changement de vue.
        return until(() => js(`(() => {
          const sheet = document.querySelector('#library-view > .library-creations');
          return sheet?.clientHeight > 0 && sheet.scrollHeight > sheet.clientHeight && !!sheet.querySelector('.library-tile');
        })()`), 3000);
      },
      async () => {
        const seen = JSON.parse(
          await js(`(async () => {
            const view = document.getElementById('library-view'),
              sheet = view.querySelector(':scope > .library-creations'),
              // (0.6.810) Its head is the panel of filters and the line above the sheet: the pill is in the top bar.
              head = () => Math.round(view.querySelector(':scope > .library-line').getBoundingClientRect().top),
              before = head();
            sheet.scrollTop = sheet.scrollHeight;
            await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
            const field = document.getElementById('library-search').getBoundingClientRect(),
              hit = document.elementFromPoint(field.left + field.width / 2, field.top + field.height / 2),
              reached = Boolean(hit?.closest('.library-find')),
              seen = { before, after: head(), sheet: sheet.scrollTop, page: view.scrollTop, kinds: reached };
            sheet.scrollTop = 0;
            return JSON.stringify(seen);
          })()`),
        );
        const wanted = [];
        if (!(seen.sheet > 0)) wanted.push('la planche ne défile pas : rien à mesurer');
        if (seen.after !== seen.before) wanted.push(`la tête des Archives a bougé de ${seen.after - seen.before} px`);
        if (seen.page !== 0) wanted.push('la page des Archives défile, pas sa planche');
        if (!seen.kinds) wanted.push('la recherche des filtres hors de portée, la planche descendue');
        for (const what of wanted) problems.push([step, 'état', what]);
        return wanted.length === 0;
      },
    );
    await run(
      'Studio : les Prises d’un projet vide aussi hautes, « Créer » à la même place (1280 × 720)',
      async () => {
        await viewport(1280, 720);
        await click('#studio-open');
        await wait(900);
        if (!(await project('Vérification vide'))) return false;
        const empty = `Boolean(document.querySelector('#bobine-view .montage-takes .montage-none'))`;
        return until(() => js(empty), 4000);
      },
      async () => kept(await place(), 'Prises vides'), { soon: true },
    );
    // (21/12, maquette des onglets, capture 07) A project made in the panel comes in its list, open, empty: the
    // conversation of the page, its project and its prompt, do not move.
    await run(
      'Studio : un projet créé vient dans le panneau, la conversation de la page et son prompt restent',
      async () => {
        await write('Un phare dans la tempête, la nuit');
        return project('Vérification autre', { enter: false });
      },
      () => js(`document.getElementById('thread-project-name')?.textContent === 'Vérification vide' &&
        document.getElementById('studio-prompt')?.value === 'Un phare dans la tempête, la nuit'`),
    );
  }
  /**
   * (22/12, étape 8) The camera at the keys, at 1440 × 900 under LTX 2.5, the camera off: Entrée on its line opens the
   * plateau, the focus on the scene; the arrows push the camera (the camera on, a travelling), « Autour » and « Terminé »
   * reached by Tab, the focus seen; « Terminé » closes it, the focus back on the line.
   */
  async function cameraKeys() {
    const at = async () =>
      JSON.parse(
        await js(`(() => {
          const now = document.activeElement,
            line = document.querySelector('#studio-view .studio-camera-block:not(.is-off)');
          return JSON.stringify([
            now?.closest('.plateau') ? (now.classList.contains('plateau-toile') ? 'scène' : now.textContent.trim() || now.getAttribute('aria-label')) : now?.classList.contains('camera-block-open') ? 'ligne' : String(now?.className || now?.tagName),
            line?.querySelector('.camera-block-switch')?.getAttribute('aria-checked') === 'true',
            line?.querySelector('.camera-block-name')?.textContent ?? '',
            Boolean(now?.matches(':focus-visible')),
            Boolean(document.querySelector('#studio-view .plateau')),
          ]);
        })()`),
      );
    await run(
      'Studio : Entrée sur la ligne Caméra ouvre le plateau, le focus sur la scène (1440 × 900)',
      async () => {
        await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
        const ready = await js(`(async () => {
          document.querySelector('#studio-kinds .kind-tab[aria-label="Vidéo"]')?.click();
          const pick = document.querySelector('#studio-view .studio-model-pick'),
            ltx = [...(pick?.options ?? [])].find(option => option.textContent.trim() === 'LTX 2.5');
          if (!ltx) return false;
          pick.value = ltx.value;
          pick.onchange();
          await new Promise(resolve => setTimeout(resolve, 200));
          const line = () => document.querySelector('#studio-view .studio-camera-block:not(.is-off)');
          if (line()?.querySelector('.camera-block-switch').getAttribute('aria-checked') === 'true') line().querySelector('.camera-block-switch').click();
          line()?.querySelector('.camera-block-open').focus();
          return Boolean(line());
        })()`);
        if (!ready) return false;
        await press('Enter', 'Enter', 13, '\r');
      },
      async () => {
        const [where, on, , visible, open] = await at();
        return open && where === 'scène' && !on && visible;
      },
      { within: 1500 },
    );
    await run(
      'Studio : les flèches poussent la caméra du plateau, la Caméra rallumée',
      async () => {
        for (let step = 0; step < 4; step++) await key('ArrowRight', 'ArrowRight', 39);
      },
      async () => {
        const [where, on, named] = await at();
        return where === 'scène' && on && named.startsWith('Travelling latéral droit');
      },
      { within: 1000 },
    );
    await run(
      'Studio : « Terminé » du plateau par Tab et Entrée, le focus rendu à la ligne',
      async () => {
        for (let step = 0; step < 14 && (await at())[0] !== 'Terminé'; step++) await key('Tab', 'Tab', 9);
        const [where, , , visible] = await at();
        if (where !== 'Terminé' || !visible) return false;
        await press('Enter', 'Enter', 13, '\r');
      },
      async () => {
        const [where, on, , visible, open] = await at();
        return !open && on && where === 'ligne' && visible;
      },
      { within: 1000 },
    );
    // Left off, as it was found.
    await js(`document.querySelector('#studio-view .studio-camera-block:not(.is-off) .camera-block-switch')?.click()`);
  }
  /**
   * (0.6.262) Pieces kept for another model: Début, Fin and two subjects given under LTX 2.5, the camera on, then Wan
   * 2.2 (it takes Début alone). Their line under the pieces, the line « Caméra »,
   * and the column « Entrée » does not scroll at 1912 × 948 nor at 1440 × 900 (by 40 and 44 px before; at 1280 × 720
   * the plateau itself is too tall with them, since 0.6.202). Then Wan 2.1 SCAIL-2, which takes no camera: the block
   * kept is one line (it was 326 px high, the column scrolled by 183 and 187 px).
   */
  async function cameraKept() {
    const over = async shape => {
      const seen = [];
      for (const [width, height] of [
        [1912, 948],
        [1440, 900],
      ]) {
        await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
        await wait(300);
        seen.push(
          await js(`(() => {
            const column = document.querySelector('#studio-view .studio-block.is-input'),
              block = document.querySelector('#studio-view .studio-camera-block.${shape}');
            return column && block && document.querySelector('#studio-view .studio-plateau-note') ? column.scrollHeight - column.clientHeight : 'sans bloc ${shape}';
          })()`),
        );
      }
      if (seen.some(value => !(value <= 1))) problems.push([step, 'état', 'colonne Entrée : ' + seen.join(' et ') + ' (px de trop à 1912 × 948 et 1440 × 900)']);
      return seen.every(value => value <= 1);
    };
    await run(
      'Studio : Fin et sujets gardés sous Wan 2.2, la Caméra sur une ligne, la colonne Entrée sans défilement',
      async () => {
        await send('Emulation.setDeviceMetricsOverride', { width: 1912, height: 948, deviceScaleFactor: 1, mobile: false });
        return js(`(async () => {
          const pause = ms => new Promise(resolve => setTimeout(resolve, ms)),
            pick = () => document.querySelector('#studio-view .studio-model-pick'),
            choose = name => {
              const option = [...(pick()?.options ?? [])].find(item => item.textContent.trim() === name);
              if (!option) return false;
              pick().value = option.value;
              pick().onchange();
              return true;
            };
          if (!choose('LTX 2.5')) return false;
          await pause(200);
          const canvas = Object.assign(document.createElement('canvas'), { width: 64, height: 36 });
          canvas.getContext('2d').fillRect(0, 0, 64, 36);
          const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png')),
            filled = slot => document.querySelector('#studio-view .studio-slot[data-slot="' + slot + '"].is-filled');
          for (const slot of ['start_image-0', 'end_image-0', 'reference-0', 'reference-1']) {
            const tile = document.querySelector('#studio-view .studio-slot[data-slot="' + slot + '"]');
            if (!tile) return false;
            const given = new DataTransfer();
            given.items.add(new File([blob], slot + '.png', { type: 'image/png' }));
            tile.dispatchEvent(new DragEvent('drop', { dataTransfer: given, bubbles: true, cancelable: true }));
            for (let tries = 0; tries < 50 && !filled(slot); tries++) await pause(100);
            if (!filled(slot)) return false;
          }
          const toggle = () => document.querySelector('#studio-view .studio-camera-block .camera-block-switch');
          if (toggle()?.getAttribute('aria-checked') !== 'true') toggle()?.click();
          return choose('Wan 2.2');
        })()`);
      },
      () => over('camera-ligne'), { soon: true },
    );
    await run(
      'Studio : la Caméra gardée sous Wan 2.1 SCAIL-2, sur une ligne, la colonne Entrée sans défilement',
      () =>
        js(`(() => {
          const pick = document.querySelector('#studio-view .studio-model-pick'),
            option = [...(pick?.options ?? [])].find(item => item.textContent.trim() === 'Wan 2.1 SCAIL-2');
          if (!option) return false;
          pick.value = option.value;
          pick.onchange();
          return true;
        })()`),
      () => over('is-off'), { soon: true },
    );
    const remove = "document.querySelector('#studio-view .studio-camera-block .camera-block-remove')";
    await run(
      'Studio : la Caméra gardée retirée au clavier, le focus sur le réglage juste au-dessus',
      async () => {
        await js(`${remove}?.focus({ focusVisible: true })`);
        for (const type of ['keyDown', 'keyUp']) await send('Input.dispatchKeyEvent', { type, key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, ...(type === 'keyDown' ? { text: '\r' } : {}) });
        return true;
      },
      () => js(`(() => {
        const above = [...document.querySelectorAll('#studio-view .studio-inputs button')].filter(one => !one.disabled && one.checkVisibility()).at(-1);
        return !${remove} && Boolean(above) && document.activeElement === above;
      })()`), { within: 3000 },
    );
  }
  /**
   * (0.6.477, claude_design/bbox, B20 to B30) The boxes of MOSS Image, by the gestures of a hand (the mouse of the
   * browser, as a person moves it): « Boîtes » put on the plateau from « Ajouter », its window whole in the window and
   * never over « Générer »; a box drawn in the empty frame by a press, a slide and a release, its window beside it,
   * the focus on its description, « Générer » greyed with why; a gesture of 8 × 6 px refused, said at the hand; the
   * description typed; Échap, then a click on the box; moved, made larger by its corner, moved by an arrow; the piece
   * taken back by its ×, its box kept for « Ajouter »; Suppr. Nothing under 12 px, the page never scrolls. At
   * 1280 × 720 and 1440 × 900.
   */
  async function boxes() {
    const look = `(() => {
      const desk = document.querySelector('#studio-view .studio-desk'),
        rect = element => {
          const r = element?.getBoundingClientRect();
          return r ? { left: r.left, top: r.top, right: r.right, bottom: r.bottom } : null;
        },
        shown = element => element.getClientRects().length > 0,
        written = element => [...element.childNodes].some(child => child.nodeType === 3 && child.textContent.trim()),
        panes = [...document.querySelectorAll('#studio-view .studio-piece-window:popover-open')].filter(pane =>
          pane.matches('.studio-boxes-window, .studio-box-window'),
        ),
        roots = [...(desk?.querySelectorAll('.studio-boxes, .studio-layout') ?? []), ...panes],
        texts = roots.flatMap(root => [...root.querySelectorAll('*')]).filter(item => shown(item) && written(item)),
        go = desk?.querySelector('.studio-go'),
        page = document.documentElement;
      return JSON.stringify({
        piece: Boolean(desk?.querySelector('.studio-boxes')),
        count: desk?.querySelector('.studio-boxes-count')?.textContent ?? null,
        panes: panes.map(pane => ({ name: pane.getAttribute('aria-label'), at: rect(pane) })),
        boxes: [...(desk?.querySelectorAll('.studio-layout.is-drawing .studio-layout-box:not(.is-drawn)') ?? [])].map(
          rect,
        ),
        canvas: rect(desk?.querySelector('.studio-layout.is-drawing:not([hidden]) > .studio-layout-canvas')),
        said: desk?.querySelector('.studio-layout-said')?.textContent ?? '',
        saidAt: rect(desk?.querySelector('.studio-layout-said')),
        preview: rect(desk?.querySelector('.studio-block.is-preview')),
        blank: desk?.querySelector('.studio-blank-title')?.textContent ?? null,
        focus: document.activeElement?.dataset?.field ?? '',
        words: desk?.querySelector('.studio-layout-box .studio-layout-words')?.textContent ?? '',
        // (Its title is a bubble of the page: help-tips.mjs keeps it as data-tip.)
        go: go && {
          at: rect(desk.querySelector('.studio-go-group')),
          off: go.disabled,
          title: go.dataset.tip || go.title,
        },
        scrolls: page.scrollHeight > innerHeight + 1 || page.scrollWidth > innerWidth + 1,
        tiny: texts.filter(item => parseFloat(getComputedStyle(item).fontSize) < 12).map(item => item.className),
      });
    })()`;
    const seen = async () => JSON.parse(await js(look)),
      mouse = (type, x, y, buttons = 1) =>
        send('Input.dispatchMouseEvent', {
          type,
          x: Math.round(x),
          y: Math.round(y),
          button: type === 'mouseMoved' && !buttons ? 'none' : 'left',
          buttons,
          clickCount: type === 'mouseMoved' ? 0 : 1,
        }),
      // A gesture of the hand: there, pressed, slid in five moves, released.
      gesture = async (from, to) => {
        await mouse('mouseMoved', from.x, from.y, 0);
        await mouse('mousePressed', from.x, from.y);
        for (let part = 1; part <= 5; part++)
          await mouse('mouseMoved', from.x + ((to.x - from.x) * part) / 5, from.y + ((to.y - from.y) * part) / 5);
        await mouse('mouseReleased', to.x, to.y, 0);
      },
      // Where a click of the hand meets what `pick` finds (an expression of the page): its middle, or a point of it
      // at the fractions given, when nothing else is over it there.
      spot = (pick, fx = 0.5, fy = 0.5) =>
        js(`(() => {
          const element = (${pick}), box = element?.getBoundingClientRect();
          if (!box?.width || !box.height) return null;
          const x = box.left + box.width * ${fx},
            y = box.top + box.height * ${fy},
            over = document.elementFromPoint(x, y);
          return over && (element === over || element.contains(over)) ? { x, y } : null;
        })()`),
      tapOn = async pick => {
        const at = await spot(pick);
        if (!at) return false;
        await gesture(at, at);
        return true;
      },
      inside = (at, width, height) => at && at.left >= 0 && at.top >= 0 && at.right <= width && at.bottom <= height,
      over = (a, b) => Boolean(a && b && a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top),
      near = (a, b) => Math.abs(a - b) <= 2,
      // A step whose expectations say what is wrong, read until they hold (1,5 s at most), said once.
      stage = async (name, action, test) => {
        let missing = [];
        await run(name, action, async () => ((missing = await test()), missing.length === 0), { within: 1500 });
        for (const what of missing) problems.push([name, 'état', what]);
      },
      reason = 'Décrivez la boîte 1 pour créer',
      piece = "document.querySelector('#studio-view .studio-boxes')",
      // (0.6.600, his choice 10 of 04/12) « Boîtes » is a line of the window of the Réglages, no longer of « Ajouter ».
      line = () => "document.querySelector('#studio-view .studio-boxes-set .studio-cran')",
      settings = "document.querySelector('#studio-view .studio-settings-pick')";
    for (const [width, height] of [
      [1280, 720],
      [1440, 900],
    ]) {
      const at = ` (${width} × ${height})`,
        common = now => [
          ...(now.scrolls ? ['la page défile'] : []),
          ...(now.tiny.length ? ['texte sous 12 px : ' + now.tiny.join(', ')] : []),
          ...now.panes.filter(pane => !inside(pane.at, width, height)).map(pane => `« ${pane.name} » sort de la page`),
          ...now.panes.filter(pane => over(pane.at, now.go?.at)).map(pane => `« ${pane.name} » passe sur « Créer »`),
        ];
      let drawn = null,
        before = null;
      await stage(
        'Studio : « Boîtes » posées depuis les réglages sous MOSS Image' + at,
        async () => {
          await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
          const ready = await js(`(async () => {
            document.querySelector('#studio-kinds .kind-tab[aria-label="Image"]')?.click();
            await new Promise(resolve => setTimeout(resolve, 100));
            const pick = document.querySelector('#studio-view .studio-model-pick'),
              moss = [...(pick?.options ?? [])].find(option => option.textContent.trim() === 'MOSS Image'),
              prompt = document.getElementById('studio-prompt');
            if (!moss || !prompt) return false;
            pick.value = moss.value;
            pick.onchange();
            prompt.value = 'A minimalist travel poster.';
            prompt.dispatchEvent(new Event('input', { bubbles: true }));
            await new Promise(resolve => setTimeout(resolve, 100));
            return true;
          })()`);
          if (!ready || !(await tapOn(settings))) return false;
          await wait(150);
          return tapOn(line());
        },
        async () => {
          const now = await seen(),
            names = now.panes.map(pane => pane.name);
          return [
            ...(now.piece && now.count === '0' ? [] : ['la pièce « Boîtes » n’est pas sur le plateau']),
            ...(names.join() === 'Boîtes' ? [] : ['sa fenêtre n’est pas ouverte seule : ' + names.join(', ')]),
            ...(now.blank === 'Tracez une boîte.' ? [] : ['le cadre vide ne dit pas quoi faire : ' + now.blank]),
            ...(now.canvas ? [] : ['on ne peut pas tracer dans le cadre']),
            ...common(now),
          ];
        },
      );
      await stage(
        'Studio : une boîte tracée d’un vrai geste, sa fenêtre à côté, « Créer » grisé' + at,
        async () => {
          const { canvas } = await seen();
          if (!canvas) return false;
          const across = canvas.right - canvas.left,
            down = canvas.bottom - canvas.top;
          drawn = {
            left: Math.round(canvas.left + across * 0.3),
            top: Math.round(canvas.top + down * 0.3),
            right: Math.round(canvas.left + across * 0.7),
            bottom: Math.round(canvas.top + down * 0.55),
          };
          await gesture({ x: drawn.left, y: drawn.top }, { x: drawn.right, y: drawn.bottom });
        },
        async () => {
          const now = await seen(),
            [box] = now.boxes,
            names = now.panes.map(pane => pane.name);
          return [
            ...(now.count === '1' && now.boxes.length === 1 ? [] : ['pas une boîte tracée : ' + now.count]),
            ...(box && ['left', 'top', 'right', 'bottom'].every(side => near(box[side], drawn[side]))
              ? []
              : ['la boîte n’est pas où la main l’a tracée : ' + JSON.stringify([box, drawn])]),
            ...(names.join() === 'Boîte 1' ? [] : ['la fenêtre de la boîte n’est pas ouverte : ' + names.join(', ')]),
            ...(now.focus === 'caption' ? [] : ['le focus n’est pas sur sa description : ' + now.focus]),
            ...(now.go?.off && now.go.title === reason ? [] : ['« Créer » n’est pas grisé : ' + now.go?.title]),
            ...common(now),
          ];
        },
      );
      await stage(
        'Studio : un geste de 8 × 6 px refusé, dit à la main' + at,
        async () => {
          const from = await spot("document.querySelector('#studio-view .studio-layout-canvas')", 0.08, 0.9);
          if (!from) return false;
          await gesture(from, { x: from.x + 8, y: from.y + 6 });
        },
        async () => {
          const now = await seen(),
            small = 'Trop petite : glissez un peu plus loin.';
          return [
            ...(now.count === '1' ? [] : ['une boîte de trop : ' + now.count]),
            ...(now.said === small ? [] : ['rien n’est dit à la main : ' + now.said]),
            ...(now.saidAt && now.preview && inside(now.saidAt, now.preview.right, now.preview.bottom)
              ? []
              : ['ce qui est dit sort de l’aperçu']),
            ...common(now),
          ];
        },
      );
      await stage(
        'Studio : la description tapée au clavier, « Créer » n’est plus grisé par la boîte' + at,
        async () => {
          await js(`document.querySelector('#studio-view .studio-box-window textarea[data-field="caption"]')?.focus()`);
          await send('Input.insertText', { text: 'A red hot-air balloon.' });
        },
        async () => {
          const now = await seen();
          return [
            ...(now.go && now.go.title !== reason ? [] : ['« Créer » reste grisé par la boîte']),
            ...(now.words === 'A red hot-air balloon.' ? [] : ['la boîte ne montre pas sa description : ' + now.words]),
            ...common(now),
          ];
        },
      );
      await stage(
        'Studio : Échap ferme la fenêtre de la boîte, un clic sur elle la rouvre' + at,
        async () => {
          await key('Escape', 'Escape', 27);
          await wait(150);
          if ((await seen()).panes.length) return false;
          return tapOn("document.querySelector('#studio-view .studio-layout.is-drawing .studio-layout-box')");
        },
        async () => {
          const now = await seen();
          return [
            ...(now.panes.map(pane => pane.name).join() === 'Boîte 1' ? [] : ['la fenêtre de la boîte ne revient pas']),
            ...common(now),
          ];
        },
      );
      await stage(
        'Studio : la boîte déplacée, puis agrandie par son coin' + at,
        async () => {
          [before] = (await seen()).boxes;
          const box = "document.querySelector('#studio-view .studio-layout-box.is-chosen')",
            from = (await spot(box, 0.3, 0.7)) ?? (await spot(box, 0.7, 0.7));
          if (!before || !from) return false;
          await gesture(from, { x: from.x + 24, y: from.y + 12 });
          await wait(150);
          const corner = await spot("document.querySelector('#studio-view .studio-layout-box.is-chosen .is-br')");
          if (!corner) return false;
          await gesture(corner, { x: corner.x + 30, y: corner.y + 20 });
        },
        async () => {
          const now = await seen(),
            [box] = now.boxes;
          const placed =
            box &&
            near(box.left, before.left + 24) &&
            near(box.top, before.top + 12) &&
            near(box.right, before.right + 24 + 30) &&
            near(box.bottom, before.bottom + 12 + 20);
          return [
            ...(placed ? [] : ['la boîte n’a pas suivi la main : ' + JSON.stringify([before, box])]),
            ...common(now),
          ];
        },
      );
      await stage(
        'Studio : une flèche du clavier déplace la boîte' + at,
        async () => {
          [before] = (await seen()).boxes;
          await js(`document.querySelector('#studio-view .studio-layout-box.is-chosen')?.focus()`);
          await key('ArrowRight', 'ArrowRight', 39);
        },
        async () => {
          const now = await seen(),
            [box] = now.boxes,
            step = now.canvas ? (now.canvas.right - now.canvas.left) * 0.01 : NaN,
            moved = box && near(box.left, before.left + step) && near(box.top, before.top);
          return [...(moved ? [] : ['la flèche ne la déplace pas']), ...common(now)];
        },
      );
      await stage(
        'Studio : la pièce retirée par sa croix, sa boîte gardée dans les réglages' + at,
        async () => {
          if (!(await tapOn(piece + "?.querySelector('.studio-slot-remove')"))) return false;
          await wait(150);
          return tapOn(settings);
        },
        async () => {
          const now = await seen(),
            said = await js(`(${line()})?.parentElement?.querySelector('.glass-menu-note')?.textContent ?? ''`);
          return [
            ...(now.piece || now.canvas ? ['la pièce ou ses boîtes restent'] : []),
            ...(said === '1 boîte gardée' ? [] : ['les réglages ne disent pas la boîte gardée : ' + said]),
            ...common(now),
          ];
        },
      );
      await stage(
        'Studio : les réglages remettent la boîte, Suppr l’enlève, la pièce retirée' + at,
        async () => {
          if (!(await tapOn(line()))) return false;
          await wait(150);
          if ((await seen()).count !== '1') return false;
          await js(`document.querySelector('#studio-view .studio-layout.is-drawing .studio-layout-box')?.focus()`);
          await key('Delete', 'Delete', 46);
          await wait(150);
          if ((await seen()).count !== '0') return false;
          return tapOn(piece + "?.querySelector('.studio-slot-remove')");
        },
        async () => {
          const now = await seen();
          return [...(now.piece || now.canvas ? ['la pièce reste'] : []), ...common(now)];
        },
      );
    }
  }
  /**
   * (0.6.261) The actions of the take on the screen, on an image in 16:9 at 1280 × 720. (0.6.600, EcranBarres) In the bar
   * under the screen now, at its left, in icons: whole in the bar, each under the pointer that comes on it, the reading
   * in the middle and the format at the right never over them. At the keys: « Agrandir » pressed with Entrée keeps the
   * focus (the Studio drawn again gave it to the page), Entrée again leaves its page; « Animer », greyed, is reached by
   * Tab and says why.
   */
  async function rail() {
    const measure = `(() => {
      const box = element => { const b = element.getBoundingClientRect(); return [b.left, b.top, b.right, b.bottom]; },
        frame = document.querySelector('#studio-view .studio-frame'),
        bar = document.querySelector('#studio-view .studio-screen-bar'),
        // (0.6.868, maquette « lecteur V7 ») In a column at the right of the media, inside the screen.
        screen = document.querySelector('#studio-view .studio-screen'),
        acts = screen?.querySelector('.studio-bar-acts'),
        buttons = acts ? [...acts.querySelectorAll('.output-action')] : [],
        others = bar ? [...bar.querySelectorAll('.studio-transport button, .studio-tools button')] : [];
      return frame && bar && buttons.length
        ? JSON.stringify({ bar: box(bar), screen: box(screen), frame: box(frame), buttons: buttons.map(box), others: others.map(box), names: buttons.map(button => button.className) })
        : null;
    })()`;
    const ready = `(() => { const image = document.querySelector('#studio-view .studio-frame-result'); return Boolean(image?.complete && image.naturalWidth === 1344 && document.querySelectorAll('#studio-view .studio-bar-acts .output-action').length >= 2); })()`;
    let rest = null;
    await run(
      'Studio : une image en 16:9, toute la place, ses actions par-dessus à droite (1280 × 720)',
      async () => {
        await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 720, deviceScaleFactor: 1, mobile: false });
        // The panel lists the conversations once it has read them: its line pressed once it is there.
        const line = await until(() => talkInPanel('Une image en paysage'), 5000);
        if (!line) return false;
        await until(() => js(ready), 4000);
        await wait(500);
      },
      async () => {
        rest = JSON.parse((await js(measure)) ?? 'null');
        const wanted = [];
        if (!rest) return false;
        const [left, top, right, bottom] = rest.screen,
          over = (a, b) => a[0] < b[2] - 0.5 && a[2] > b[0] + 0.5 && a[1] < b[3] - 0.5 && a[3] > b[1] + 0.5;
        rest.buttons.forEach((button, index) => {
          if (button[0] < left - 0.5 || button[1] < top - 0.5 || button[2] > right + 0.5 || button[3] > bottom + 0.5) wanted.push(`l’action ${index + 1} sort de l’écran`);
          if (Math.round(button[2] - button[0]) < 28) wanted.push(`l’action ${index + 1} fait moins de 28 px`);
          if (rest.others.some(other => over(button, other))) wanted.push(`l’action ${index + 1} passe sur la lecture ou le format`);
          if (rest.buttons.some((other, at) => at !== index && over(button, other))) wanted.push(`l’action ${index + 1} passe sur une autre`);
        });
        // (22/12, maquette) Le cadre prend toute la place, à 18 px des bords : les deux côtés, ou le haut et le bas ; les
        // actions par-dessus.
        const sides = rest.frame[0] <= left + 25 && rest.frame[2] >= right - 25,
          ends = rest.frame[1] <= top + 25 && rest.frame[3] >= bottom - 25;
        if (!sides && !ends) wanted.push('le cadre ne touche pas les bords de l’écran (' + rest.frame.map(Math.round).join(', ') + ' dans ' + rest.screen.map(Math.round).join(', ') + ')');
        if (rest.bar[1] < rest.frame[3] - 0.5) wanted.push('la barre passe sur le cadre');
        for (const what of wanted) problems.push([step, 'état', what]);
        return wanted.length === 0;
      },
    );
    if (!rest) return;
    const pointer = (x, y) => send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y }),
      centre = ([left, top, right, bottom]) => ({ x: Math.round((left + right) / 2), y: Math.round((top + bottom) / 2) });
    await run(
      'Studio : chaque action sous le pointeur venu sur elle',
      async () => {
        const { x, y } = centre(rest.buttons[0]);
        await pointer(x, y);
        await wait(300);
      },
      async () => {
        const wanted = [],
          met = await js(`JSON.stringify(${JSON.stringify(rest.buttons.map(centre))}.map(({ x, y }, index) => {
            const hit = document.elementFromPoint(x, y)?.closest('.output-action'),
              all = [...document.querySelectorAll('#studio-view .studio-bar-acts .output-action')];
            return hit === all[index];
          }))`);
        JSON.parse(met).forEach((same, index) => same || wanted.push(`sous le pointeur venu sur l’action ${index + 1}, autre chose`));
        for (const what of wanted) problems.push([step, 'état', what]);
        return wanted.length === 0;
      },
    );
    const focused = `(() => { const element = document.activeElement; return JSON.stringify([element?.className ?? '', element?.getAttribute?.('aria-pressed') ?? null, Boolean(element?.matches?.(':focus-visible')), Boolean(document.querySelector('#studio-view .studio-finish'))]); })()`;
    await run(
      'Studio : Entrée sur « Agrandir » au clavier, sa page, le focus resté sur lui',
      async () => {
        await pointer(5, 715);
        // On it by the keys (Maj+Tab, then Tab): a focus of the keyboard (:focus-visible), as a person gives it.
        await js(`document.querySelector('#studio-view .studio-bar-acts .output-action-upscale').focus()`);
        await key('Tab', 'Tab', 9, 8);
        await key('Tab', 'Tab', 9);
        const [name, , visible] = JSON.parse(await js(focused));
        if (!name.includes('output-action-upscale') || !visible) return false;
        await press('Enter', 'Enter', 13, '\r');
        await wait(400);
      },
      async () => {
        const [name, pressed, visible, page] = JSON.parse(await js(focused));
        return name.includes('output-action-upscale') && pressed === 'true' && visible && page;
      }, { soon: true },
    );
    // (0.6.450) On that page, « × 4 » (5376 × 3072) is beyond the card this copy says it has (shippedStudio): greyed
    // and struck, not chosen, why written under the size in a text of 12 px at least, whole in the Réglages and
    // above the Sortie; « × 2 » stays chosen and « Agrandir » lit. Nothing is pressed: the focus stays where it is.
    await run('Studio : page Agrandir, « × 4 » grisé pour la carte, sa raison sous la taille', async () => {}, async () => {
      const read = JSON.parse(
        await js(`(() => {
          const view = document.querySelector('#studio-view'),
            style = element => getComputedStyle(element),
            box = element => element.getBoundingClientRect(),
            // (0.6.600) In the window of the Réglages, shut: read without their boxes.
            note = view.querySelector('.studio-finish-note');
          return JSON.stringify({
            chips: [...view.querySelectorAll('.studio-finish-chip')].map(chip => ({
              name: chip.textContent.trim(),
              off: chip.classList.contains('is-off'),
              chosen: chip.getAttribute('aria-checked'),
              struck: style(chip).textDecorationLine,
              colour: style(chip).color,
              // (Its bubble: the page keeps the text of a title for its own bubbles, in data-tip.)
              why: chip.dataset.tip || chip.title,
            })),
            size: view.querySelector('.studio-finish-result')?.textContent ?? '',
            note: note && { text: note.textContent, font: parseFloat(style(note).fontSize) },
            go: view.querySelector('.studio-go')?.getAttribute('aria-disabled') ?? null,
          });
        })()`),
      );
      const wanted = [],
        why = '× 4 donnerait 5376 × 3072 : c’est trop pour la mémoire de la carte graphique de cet ordinateur.',
        [two, four] = read.chips;
      if (read.chips.length !== 2 || two.name !== '× 2' || four.name !== '× 4') wanted.push('les facteurs « × 2 » et « × 4 » (lu : ' + read.chips.map(chip => chip.name).join(', ') + ')');
      else {
        if (two.off || two.chosen !== 'true' || two.struck !== 'none') wanted.push('« × 2 » choisi, ni grisé ni barré');
        if (!four.off || four.chosen !== 'false' || four.struck !== 'line-through') wanted.push('« × 4 » grisé et barré, non choisi');
        if (four.colour === two.colour) wanted.push('« × 4 » d’une autre couleur que « × 2 »');
        if (four.why !== why) wanted.push('la raison de « × 4 » dans sa bulle (lu : ' + four.why + ')');
      }
      if (read.size !== '2688 × 1536') wanted.push('la taille de « × 2 », 2688 × 1536 (lu : ' + read.size + ')');
      if (!read.note || read.note.text !== why) wanted.push('la raison écrite sous la taille (lu : ' + (read.note?.text ?? 'rien') + ')');
      else {
        if (read.note.font < 12) wanted.push('la raison en 12 px au moins (lu : ' + read.note.font + ')');
      }
      if (read.go === 'true') wanted.push('« Agrandir » allumé');
      for (const what of wanted) problems.push([step, 'état', what]);
      return wanted.length === 0;
    });
    await run(
      'Studio : Entrée de nouveau, la page Agrandir quittée, le focus resté sur lui',
      async () => {
        await press('Enter', 'Enter', 13, '\r');
        await wait(400);
      },
      async () => {
        const [name, pressed, visible, page] = JSON.parse(await js(focused));
        return name.includes('output-action-upscale') && pressed !== 'true' && visible && !page;
      }, { soon: true },
    );
    await run(
      'Studio : « Animer » grisé, atteint par Tab, dit pourquoi',
      async () => {
        await key('Tab', 'Tab', 9);
        await wait(400);
      },
      async () => {
        const said = await js(`(() => { const element = document.activeElement, bubble = document.getElementById('help-bubble'); return JSON.stringify([element?.className ?? '', element?.getAttribute?.('aria-disabled'), bubble && !bubble.hidden ? bubble.textContent : '', element?.getAttribute?.('aria-describedby') ?? '']); })()`);
        const [name, greyed, text, described] = JSON.parse(said);
        // (0.6.820) Its bubble says what it does, as each icon under the screen, then why it is greyed.
        const why = 'Animer : une vidéo qui part de cette prise\nAucun modèle vidéo ne part d’une image.';
        return name.includes('output-action-animate') && greyed === 'true' && text === why && described === 'help-bubble';
      }, { soon: true },
    );
  }
  // (0.6.452) For the steps of the dictation: a text in a page, a box emptied as a person would, two boxes side by side
  // on one row (the first at the left of the second, their middles at the same height).
  const said = JSON.stringify,
    // (22/12) La voix de la dictée est dessinée : la hauteur de ce qui s'y voit, en px. Le silence : une ligne basse.
    voiceHigh = `((toile) => {
      const { width, height } = toile ?? {};
      if (!width || !height) return 0;
      const pixels = toile.getContext('2d').getImageData(0, 0, width, height).data;
      let haut = height, bas = 0;
      for (let y = 0; y < height; y++) for (let x = 0; x < width; x += 2) if (pixels[(y * width + x) * 4 + 3] > 40) { haut = Math.min(haut, y); bas = y + 1; }
      return Math.max(0, bas - haut);
    })`,
    emptied = field =>
      js(`(() => { const box = document.querySelector(${said(field)}); if (!box) return false; box.value = ''; box.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`),
    beside = (a, b) => `(${a}.right <= ${b}.left && Math.abs(${a}.top + ${a}.height / 2 - ${b}.top - ${b}.height / 2) <= 1)`;
  /**
   * (0.6.452) The dictation (claude_design/maquettes-dictee, « D'accord pour tout » of 26/11), in the chat and in the
   * Bobine (in the Studio: studioDictation, below). Its microphone at the left of the arrow of the chat, between the
   * field of the Bobine and its arrow. This copy has no model of the dictation: greyed, and a click says why. Then
   * its model simulated (its status, the words it writes), the microphone the browser's own (it beeps): a click
   * listens, its strip in the place of the choices, what would send waits; another click writes the words in the
   * box, at its cursor; Échap lets it go, nothing written. Ends in the Studio, in Image, as it began.
   */
  async function dictationSteps() {
    // (21/12, décision 4) The dictation of the conversation in the Studio: the microphone of the input of the window of
    // Moodix AI, the ball opened (the capsule and its microphone are gone).
    const bobineMic = '#chat-panel #chat-form #dictate',
      chatStrip = '#chat-form .composer-options.is-dictating > .dictee.dans-chat';
    await run('Dictée : le micro du chat, à gauche de la flèche', () => click('#chat-open'), () =>
      js(`(() => {
        const mic = document.getElementById('dictate'), send = document.getElementById('send');
        // (« Interrompre » est entre les deux, caché tant que rien ne répond.)
        const entre = [...(mic?.parentElement.children ?? [])].slice([...(mic?.parentElement.children ?? [])].indexOf(mic) + 1);
        if (document.body.dataset.view !== 'chat' || entre.find(element => element.getClientRects().length) !== send) return false;
        const a = mic.getBoundingClientRect(), b = send.getBoundingClientRect();
        return Math.round(a.width) === 36 && Math.round(a.height) === 36 && ${beside('a', 'b')} && mic.getAttribute('aria-disabled') === 'true' && (mic.dataset.tip || mic.title) === ${said(UNAVAILABLE)};
      })()`), { within: 2000 });
    await run('Dictée : le micro de la fenêtre de Moodix AI, dans sa saisie, grisé', async () => {
      await click('#studio-open');
      await until(() => js(`document.body.dataset.view === 'studio'`), 2500);
      if ((await js(`document.body.dataset.chat`)) !== 'open') await click('#agent-open');
      return true;
    }, () =>
      js(`(() => {
        const mic = document.querySelector(${said(bobineMic)}), send = document.getElementById('send');
        if (document.body.dataset.chat !== 'open' || !mic || !send) return false;
        const a = mic.getBoundingClientRect(), b = send.getBoundingClientRect();
        return ${beside('a', 'b')} && mic.getAttribute('aria-disabled') === 'true' && (mic.dataset.tip || mic.title) === ${said(UNAVAILABLE)};
      })()`), { within: 2500 });
    // Without its model, a click says why (its bubble).
    await run('Dictée : sans son modèle, elle dit pourquoi', () => click(bobineMic), () =>
      js(`document.getElementById('notice').hidden === false && document.getElementById('notice-text').textContent === ${said(UNAVAILABLE)}`), { within: 2000 });
    await click('#notice-close');
    // (The window of Moodix AI folded again, as the steps after found the Studio.)
    if ((await js(`document.body.dataset.chat`)) === 'open') await click('#conv-fold');
    await until(() => js(`document.body.dataset.chat !== 'open' && document.getElementById('chat-panel').parentNode !== document.body`), 3000);

    // Its model simulated from here (paused): installed, the words it writes said before each place.
    dictationSaid = 'Un chat roux sur un toit.';
    dictationPosted.length = 0;
    await send('Fetch.enable', { patterns: [{ urlPattern: '*/api/dictation*', requestStage: 'Request' }] });
    // Each sound posted, read in the page as the server reads it (lib/dictation.mjs, wavSeconds): WAV, PCM 16 bits,
    // mono, 16 kHz, its data to its end.
    await js(`(() => {
      if (window.__dictationHeard) return true;
      window.__dictationHeard = [];
      const real = window.fetch;
      window.fetch = function (input, init) {
        const url = typeof input === 'string' ? input : input?.url ?? '';
        if (/\\/api\\/dictation\\/transcribe$/.test(url) && init?.body instanceof Blob)
          window.__dictationHeard.push(init.body.arrayBuffer().then(bytes => {
            const view = new DataView(bytes), text = (at, length) => String.fromCharCode(...new Uint8Array(bytes, at, length));
            return {
              wav: bytes.byteLength > 44 && text(0, 4) === 'RIFF' && text(8, 4) === 'WAVE' && text(12, 4) === 'fmt ' && view.getUint16(20, true) === 1 && view.getUint16(22, true) === 1 &&
                view.getUint32(24, true) === 16000 && view.getUint16(34, true) === 16 && text(36, 4) === 'data' && view.getUint32(40, true) === bytes.byteLength - 44,
              seconds: (bytes.byteLength - 44) / 32000,
            };
          }));
        return real.apply(this, arguments);
      };
      return true;
    })()`);
    let placeholder = '',
      writing = false;
    await run(
      'Dictée (chat) : un clic écoute, sa bande à la place des choix',
      async () => {
        if (!(await click('#chat-open'))) return false;
        // (The Chat there, its move over: the window of Moodix AI has just folded.)
        await until(() => js(`document.body.dataset.view === 'chat' && !document.documentElement.dataset.viewMove`), 3000);
        await wait(300);
        if (!(await emptied('#prompt'))) return false;
        placeholder = await js(`document.getElementById('prompt').placeholder`);
        return tap('#dictate');
      },
      () =>
        js(`(() => {
          const strip = document.querySelector(${said(chatStrip)}), mic = document.getElementById('dictate'), send = document.getElementById('send');
          if (!strip?.getClientRects().length || ['attach', 'model-choice'].some(id => document.getElementById(id).getClientRects().length)) return false;
          // (22/12) Ne pas garder, la voix, le temps ; le micro devenu « Garder ce texte ».
          return ${voiceHigh}(strip.querySelector('.vif.voix')) > 6 && strip.firstElementChild.getAttribute('aria-label') === 'Ne pas garder la dictée' &&
            /^\\d:\\d\\d$/.test(strip.querySelector('.dictee-temps').textContent) && mic.getAttribute('aria-label') === 'Garder ce texte' && mic.classList.contains('is-listening') &&
            mic.getAttribute('aria-pressed') === 'true' &&
            document.getElementById('prompt').placeholder === ${said(LISTEN_PLACEHOLDER)} &&
            // (0.6.514) The arrow lit while it listens, the box empty: a press would end it, then send.
            !send.disabled && send.dataset.tip === ${said(SEND_NOW)} &&
            send.getAttribute('aria-label') === ${said(SEND_NOW)};
        })()`),
      { within: 4000 },
    );
    await run(
      'Dictée (chat) : un second clic écrit ses mots dans la case',
      async () => {
        // (Some moments of sound first: under 0,3 s, nothing is asked.)
        await pause(500);
        if (!(await tap('#dictate'))) return false;
        writing =
          (await until(() => js(`Boolean(document.querySelector('#chat-form .composer-options.is-dictating > .dictee > .vif.filet')) && document.getElementById('dictate').classList.contains('is-busy')`), 1500)) === true;
        return true;
      },
      async () => {
        const heard = (await js(`Promise.all(window.__dictationHeard ?? [])`)) ?? [];
        return (
          writing &&
          dictationPosted.length === 1 &&
          /^audio\/wav$/i.test(dictationPosted[0]) &&
          heard.length === 1 &&
          heard[0].wav &&
          heard[0].seconds > 0.5 &&
          (await js(`(() => {
            const prompt = document.getElementById('prompt'), send = document.getElementById('send'), mic = document.getElementById('dictate');
            return prompt.value === ${said('Un chat roux sur un toit.')} && prompt.placeholder === ${said(placeholder || HINT)} && !document.querySelector('#chat-form .dictee, #chat-form .is-dictating') &&
              !send.disabled && send.dataset.tip === 'Envoyer (Entrée)' && document.getElementById('attach').getClientRects().length > 0 && !mic.classList.contains('is-busy') && mic.getAttribute('aria-pressed') === 'false';
          })()`))
        );
      },
      { within: 4000 },
    );
    await run(
      'Dictée (chat) : les mots arrivent en gris à la suite du texte, la case ne change pas ; Échap les retire',
      async () => {
        dictationLive = 'La nuit tombe sur la ville et la brume se lève doucement, puis un phare s’allume au loin, sur son rocher.';
        const before = await js(`document.getElementById('prompt').offsetHeight`);
        if (!(await tap('#dictate'))) return false;
        const there = await until(() => js(`(() => {
          const prompt = document.getElementById('prompt'), copy = document.querySelector('#chat-form .dictee-mots');
          if (!copy) return false;
          const said = copy.querySelector('.dictee-dits'), a = prompt.getBoundingClientRect(), b = copy.getBoundingClientRect(),
            last = said.lastElementChild.getBoundingClientRect(), form = document.getElementById('chat-form').getBoundingClientRect();
          return copy.textContent === ${said('Un chat roux sur un toit. La nuit tombe sur la ville et la brume se lève doucement, puis un phare s’allume au loin, sur son rocher.')} &&
            prompt.value === ${said('Un chat roux sur un toit.')} && getComputedStyle(prompt).color === 'rgba(0, 0, 0, 0)' &&
            getComputedStyle(said).color !== getComputedStyle(copy.firstElementChild).color &&
            ['left', 'top', 'width', 'height'].every(side => Math.abs(a[side] - b[side]) < 1) &&
            prompt.offsetHeight >= ${before} && last.bottom <= b.bottom + 1 && last.right <= b.right + 1 && b.bottom <= form.bottom;
        })()`), 5000);
        dictationLive = null;
        await key('Escape', 'Escape', 27);
        return there === true;
      },
      () => js(`(() => {
        const prompt = document.getElementById('prompt');
        return prompt.value === ${said('Un chat roux sur un toit.')} && !document.querySelector('.dictee-mots, .est-dicte') && !prompt.style.minHeight;
      })()`),
      { within: 2000 },
    );
    await run(
      'Dictée (chat) : Échap la laisse, rien d’écrit',
      async () => {
        if (!(await tap('#dictate'))) return false;
        if ((await until(() => js(`Boolean(document.querySelector(${said(chatStrip)})) && document.getElementById('dictate').classList.contains('is-listening')`), 4000)) !== true) return false;
        await pause(400);
        await key('Escape', 'Escape', 27);
        return true;
      },
      async () =>
        dictationPosted.length === 1 &&
        (await js(`(() => {
          const prompt = document.getElementById('prompt'), mic = document.getElementById('dictate');
          return prompt.value === ${said('Un chat roux sur un toit.')} && prompt.placeholder === ${said(placeholder || HINT)} && !document.querySelector('#chat-form .dictee, #chat-form .is-dictating') &&
            !mic.classList.contains('is-listening') && mic.getAttribute('aria-pressed') === 'false' && !document.getElementById('send').disabled;
        })()`)),
      { within: 2000 },
    );
    // (21/12, Léo : « ce serait bien que le message s'envoie même quand on change d'onglet, même si on commence une autre
    // conversation ») « Envoyer » pressed while it listens, then a new conversation opened (« + ») during
    // « Transcription… »: its words leave in their own conversation, asked of the server (answered here as it answers a
    // turn begun), never in the one shown, nothing said in a notice; its tab stays. The page left in its conversation.
    const sentAway = { id: crypto.randomUUID(), name: 'Essai dictée envoyée', kept: null };
    await run(
      'Dictée (chat) : envoyée, puis un nouvel onglet : ses mots partent dans sa conversation',
      async () => {
        // (Its conversation kept, as Léo has them: one not kept cannot be reached, and its words are said.)
        sentAway.kept = await keptForAStep(true);
        await development('history/save', {
          id: sentAway.id,
          title: sentAway.name,
          messages: [
            { role: 'user', content: sentAway.name },
            { role: 'assistant', content: 'Réponse.' },
          ],
          incomplete: false,
          projectId: 'inbox',
        });
        // (The server says nothing of a conversation written by another hand: the page reads them again, reloaded.)
        if (!(await reloaded())) return false;
        if (await js(`document.body.dataset.view !== 'chat'`)) await click('#chat-open');
        const here = () => js(`document.getElementById('conversation-title').textContent === ${said(sentAway.name)} &&
          document.body.dataset.view === 'chat' && !document.querySelector('#bar-tabs button:disabled')`);
        if (!(await until(async () => (await talkInPanel(sentAway.name)) && (await until(here, 4000)), 8000))) return false;
        await until(panelClosed, 2000);
        await emptied('#prompt');
        // What the page asks of the server for a turn, kept here and answered as the server answers one begun.
        await js(`(() => {
          window.__sentAway = { asked: [], notices: [], calls: [], real: window.fetch };
          window.fetch = function (input, init) {
            const url = typeof input === 'string' ? input : input?.url ?? '';
            window.__sentAway.calls.push(String(init?.method ?? 'GET') + ' ' + url);
            if (/\\/api\\/tours$/.test(url) && String(init?.method ?? 'GET').toUpperCase() === 'POST') {
              const body = JSON.parse(init.body);
              window.__sentAway.asked.push(body);
              return Promise.resolve(new Response(JSON.stringify({ id: 'tour-essai-dictee', conversationId: body.conversationId, etat: 'recu',
                texte: '', raisonnement: '', note: '', attente: null, creation: null, fin: null }), { status: 202, headers: { 'Content-Type': 'application/json' } }));
            }
            return window.__sentAway.real.apply(this, arguments);
          };
          const text = document.getElementById('notice-text');
          new MutationObserver(() => window.__sentAway.notices.push(text.textContent)).observe(text, { childList: true, characterData: true, subtree: true });
          return true;
        })()`);
        if (!(await tap('#dictate'))) return false;
        if ((await until(() => js(`Boolean(document.querySelector(${said(chatStrip)})) && document.getElementById('dictate').classList.contains('is-listening')`), 4000)) !== true)
          return false;
        // (A second of sound: under 0,3 s heard, nothing is asked, nothing leaves.)
        await pause(1000);
        if (!(await tap('#send'))) return false;
        // « Transcription… » (the engine takes 700 ms here): a new conversation opened meanwhile.
        if (!(await until(() => js(`Boolean(document.querySelector('#chat-form .dictee > .vif.filet'))`), 1500))) return false;
        sentAway.arrow = await js(`document.getElementById('send').dataset.tip ?? ''`);
        return tap('#tab-new');
      },
      async () => {
        const wrong = [],
          away = await until(() => js(`window.__sentAway?.asked.length ? true : false`), 5000);
        if (!(await js(`Boolean(window.__sentAway)`))) {
          problems.push([step, 'état', 'la dictée n’a pas pu commencer dans « ' + sentAway.name + ' »']);
          if (sentAway.kept) await putBack(sentAway.kept);
          return false;
        }
        await wait(300);
        const seen = await js(`(() => ({ asked: window.__sentAway.asked, notices: window.__sentAway.notices, calls: window.__sentAway.calls,
          title: document.getElementById('conversation-title').textContent, prompt: document.getElementById('prompt').value,
          tabs: [...document.querySelectorAll('#bar-tabs .onglet .coupe')].map(name => name.textContent) }))()`);
        if (!away)
          wrong.push(`ses mots ne sont pas partis (la flèche disait « ${sentAway.arrow} » ; demandes : ${seen.calls.filter(call => !/thumb|vignette|\.(png|jpe?g|webp|mp4)/.test(call)).slice(-14).join(' | ')} ; avis : ${seen.notices.join(' | ')})`);
        else {
          const [asked] = seen.asked;
          if (seen.asked.length !== 1) wrong.push(`${seen.asked.length} demandes au serveur`);
          if (asked.conversationId !== sentAway.id) wrong.push(`partis dans « ${asked.conversationId} », pas dans sa conversation`);
          if (asked.message?.role !== 'user' || asked.message?.content !== dictationSaid) wrong.push('partis avec « ' + JSON.stringify(asked.message) + ' »');
          if (asked.project !== 'inbox') wrong.push(`dans le projet « ${asked.project} »`);
        }
        if (seen.title !== 'Nouvelle conversation') wrong.push(`la page montre « ${seen.title} »`);
        if (seen.prompt) wrong.push(`la case de la nouvelle conversation dit « ${seen.prompt} »`);
        if (seen.notices.some(text => /n’est plus ouverte/.test(text))) wrong.push('un avis : ' + seen.notices.join(' | '));
        if (!seen.tabs.includes(sentAway.name)) wrong.push('l’onglet de sa conversation est parti');
        // As it was: the fetch of the page, the conversations kept or not, the tabs.
        await js(`(() => { window.fetch = window.__sentAway.real; return true; })()`);
        if (!(await putBack(sentAway.kept))) wrong.push('la page ne s’est pas rouverte avec ses onglets');
        if (await js(`document.body.dataset.view !== 'chat'`)) await click('#chat-open');
        for (const what of wrong) problems.push([step, 'état', what]);
        return wrong.length === 0;
      },
    );
    await emptied('#prompt');
    // (0.6.710) No field of the arrangeur in the fil any more, nor its dictation: a film or a suite is dictated with the
    // dictation of the conversation, at the right of its pill (tests/dictation-atelier.mjs).
    // « Essayer » in Paramètres › Moodix AI › Dictée, its model there: the level of the microphone in its ten segments
    // (the beeps of the browser's own), the microphones of the browser named in its list once one was allowed; its
    // second click stops it, every segment off.
    await run(
      'Dictée : « Essayer » montre le niveau du micro',
      async () => {
        if (!(await click('#settings-open'))) return false;
        if ((await until(() => js(`document.getElementById('dictation-try')?.disabled === false`), 2500)) !== true) return false;
        // (23/12) The page at rest first: what it reads late pushes the button down, and the click fell beside it.
        await wait(3000);
        await js(`document.getElementById('dictation-try').scrollIntoView({ block: 'center' })`);
        await wait(300);
        return tap('#dictation-try');
      },
      () =>
        js(`(() => {
          const names = [...document.getElementById('dictation-mic').options].map(option => option.textContent);
          return document.getElementById('dictation-try').textContent === 'Arrêter' && document.querySelectorAll('#dictation-meter > i.is-on').length > 0 && names.length > 1 && names.slice(1).every(Boolean) &&
            document.getElementById('dictation-state').hidden;
        })()`),
      { within: 4000 },
    );
    await run('Dictée : « Arrêter » le laisse', () => tap('#dictation-try'), () =>
      js(`document.getElementById('dictation-try').textContent === 'Essayer' && !document.querySelector('#dictation-meter > i.is-on')`), { within: 2000 });
    await run('Dictée : Échap (Paramètres)', () => key('Escape', 'Escape', 27), noDialog, { soon: true });
    await send('Fetch.disable');
    dictationSaid = null;
    await run('Dictée : de nouveau le Studio, en Image', () => click('#studio-open'), () =>
      js(`document.body.dataset.view === 'studio' && document.querySelector('#studio-kinds .kind-tab[aria-selected="true"]')?.dataset.mode === 'image'`), { within: 1500 });
  }
  /**
   * (0.6.650) The frame of the settings (parametres-refonte-maquette.md, 05/12): six tabs, « 0,00 $ » at the right of
   * « Cloud » without any account, the update of Moodix alone at the bottom left with its round button; « localiser »
   * finds the four places where a file or a folder is chosen, and « Ouvrir » leads to one, in its sub-page, whose
   * « ‹ onglet » brings the focus back. The pages drawn anew show whole, without scrolling, at the sizes of Léo's
   * screen (1912 × 1020, 1295 × 733) and of the window of Moodix (1270 × 675, 1158 × 675). Leaves the settings open.
   */
  const FRAME_PAGES = [
    // (0.6.731) Every page there is without an account (Moodix AI has its own step). (0.6.784) « Modèles cloud » is
    // no page then: its button, greyed, leads to the tab Cloud.
    ['workflows', ''],
    ['workflows', 'localiser'],
    ['cloud', ''],
    ['interface', ''],
    ['application', ''],
    ['application', 'corbeille'],
    ['application', 'journaux'],
  ];
  async function settingsFrame() {
    await run('Paramètres : cinq pages, « Cloud · 0,00 $ », la mise à jour de Moodix seule en bas à gauche', async () => true, () =>
      js(`(() => {
        const tabs = [...document.querySelectorAll('#settings-tabs [role="tab"]')],
          names = tabs.map(tab => tab.querySelector('.settings-tab-label').textContent),
          side = document.querySelector('#settings .settings-side').getBoundingClientRect(),
          box = document.getElementById('settings-update'),
          frame = document.getElementById('settings').getBoundingClientRect(),
          at = box.getBoundingClientRect(),
          check = box.querySelector('button');
        return names.join('|') === 'Moodix AI|Création|Cloud|Interface|Application' &&
          document.getElementById('settings-cloud-amount').textContent === '0,00 $' &&
          document.getElementById('settings-tab-cloud').contains(document.getElementById('settings-cloud-amount')) &&
          !document.querySelector('[data-settings-tab="update"]') && at.left >= side.left && at.right <= side.right &&
          at.bottom <= frame.bottom && at.bottom > frame.bottom - 40 && !/llama/i.test(box.textContent) &&
          check.getAttribute('aria-label') === 'Chercher une mise à jour de Moodix' && !/prête/.test(box.textContent);
      })()`), { within: 2500 });
    const search = word => js(`(() => { const input = document.getElementById('settings-search'); input.value = ${JSON.stringify(word)}; input.dispatchEvent(new Event('input')); return true; })()`);
    const found = `[...document.querySelectorAll('#settings-found .settings-found-row')]`;
    for (const word of ['localiser', 'emplacement', 'fichier'])
      await run(`Paramètres : « ${word} » trouve les quatre endroits`, () => search(word), () =>
        js(`(() => {
          const rows = ${found}, names = rows.map(row => row.querySelector('.settings-found-name').textContent);
          return rows.length === 4 && names.sort().join('|') === ['Localiser les fichiers d’un modèle', 'Localiser mes modèles', 'Un fichier .gguf', 'Version de llama.cpp'].join('|') &&
            document.getElementById('settings-results').textContent === '4 réglages pour « ${word} »' &&
            rows.every(row => row.querySelector('button.settings-found-open')) && !document.getElementById('settings-neighbours').hidden &&
            [...document.querySelectorAll('.settings-panel')].every(panel => !panel.getClientRects().length);
        })()`), { within: 1500 });
    // (0.6.731) The places of Cloud are found without any account, its pages not drawn yet (index.html,
    // data-settings-cloud): « plafond » finds its spending, « jeton » the token of Hugging Face there too.
    await run('Paramètres : « plafond » et « jeton » trouvent Cloud sans compte', async () => {
      await search('plafond');
      const spending = await js(`${found}.map(row => row.querySelector('.settings-found-path').textContent).join('|')`);
      await search('jeton');
      return spending === 'Cloud › Un compte › Dépenses';
    }, () =>
      js(`${found}.map(row => row.querySelector('.settings-found-path').textContent).includes('Cloud › Hugging Face')`),
      { within: 1500 });
    await run('Paramètres : « Ouvrir » mène au moteur llama.cpp, dans Application', async () => {
      // Its field takes the focus once the settings are read (locked while they load, as the engine's settings).
      await until(() => js(`document.getElementById('engine-fields').disabled === false`), 8000);
      await search('localiser');
      return js(`(() => { const row = ${found}.find(row => /llama\\.cpp/.test(row.textContent)); row?.querySelector('button').click(); return Boolean(row); })()`);
    }, () =>
      js(`document.querySelector('#settings-tabs [aria-selected="true"]')?.dataset.settingsTab === 'application' &&
        document.getElementById('settings-panel-application').dataset.page === '' &&
        document.activeElement === document.getElementById('llama-choix') && document.getElementById('settings-search').value === ''`), { within: 1500 });
    // (0.6.771, relecture de l'interface) A place made of buttons (the Watermark): « Ouvrir » gives the focus to the
    // choice made, not to the tab.
    await run('Paramètres : « Ouvrir » sur le Watermark donne le focus au choix fait', async () => {
      await search('watermark');
      return js(`(() => { const row = ${found}[0]; row?.querySelector('button').click(); return Boolean(row); })()`);
    }, () =>
      js(`document.activeElement?.closest('#watermark-choices') !== null &&
        document.activeElement.getAttribute('aria-checked') === 'true'`), { within: 1500 });
    for (const [width, height] of [[1912, 1020], [1295, 733], [1270, 675], [1158, 675]])
      await run(`Paramètres : la page ne défile pas, seul son milieu (${width} × ${height})`, async () => {
        await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
        return true;
      }, async () => {
        for (const [tab, page] of FRAME_PAGES) {
          const whole = await js(`(async () => {
            document.getElementById('settings-tab-${tab}').click();
            ${page ? `document.querySelector('#settings-panel-${tab} [data-settings-open="${page}"]').click();` : ''}
            await new Promise(requestAnimationFrame);
            const body = document.getElementById('settings-body'), side = document.querySelector('#settings .settings-side');
            return body.scrollWidth <= body.clientWidth + 1 && side.scrollHeight <= side.clientHeight + 1 && document.documentElement.scrollHeight <= innerHeight + 1 && document.getElementById('settings').getBoundingClientRect().bottom <= innerHeight + 1;
          })()`);
          if (!whole) {
            problems.push([step, 'état', `la page ${tab}${page ? ' › ' + page : ''} défile à ${width} × ${height}`]);
            return false;
          }
        }
        return true;
      });
    // (0.6.803) The block of the update keeps its size and its place in every state (Léo, 05/12: « rien autour ne
    // bouge »): up to date, a look that failed, looking, available, being fetched, cut. Measured: the block and the last
    // tab above it, to the pixel. `/api/updates` and `/api/updates/install` answered by the page for each state.
    // (22/12) Pendant qu'elle se prépare, la barre en bas à gauche de la fenêtre dit la même chose que lui.
    {
      const measure = `(() => {
          const box = document.getElementById('settings-update'), at = box.getBoundingClientRect(),
            tab = document.getElementById('settings-tab-application').getBoundingClientRect(),
            seen = [...box.querySelectorAll('p, button, [role="progressbar"]')].filter(item => item.checkVisibility()),
            inside = seen.every(item => { const r = item.getBoundingClientRect();
              return r.left >= at.left - 0.5 && r.right <= at.right + 0.5 && r.top >= at.top - 0.5 && r.bottom <= at.bottom + 0.5; }),
            bar = document.querySelector('.maj-barre'),
            side = document.querySelector('#settings .settings-side');
          return { box: [at.left, at.top, at.width, at.height].map(Math.round).join(' '), tab: Math.round(tab.bottom), inside,
            still: side.scrollHeight <= side.clientHeight + 1, said: box.innerText.replace(/\\s+/g, ' ').trim(),
            bar: bar.hidden ? '' : bar.querySelector('.maj-mot').textContent };
        })()`,
        stateOf = `document.querySelector('#settings-update > .maj-bloc').dataset.etat`,
        // What the server says from now on: `updates` (null: it does not answer yet), `install`.
        answer = (updates, install = { state: 'idle' }) => js(`(() => {
          window.__updatesReach ??= window.fetch;
          const reach = window.__updatesReach, updates = ${JSON.stringify(updates)}, install = ${JSON.stringify(install)},
            say = body => new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
          window.fetch = (address, options) => {
            const at = String(address?.url ?? address);
            if (/\\/api\\/updates\\/(install|cancel)$/.test(at)) return Promise.resolve(say(install));
            if (!/\\/api\\/updates(\\?|$)/.test(at)) return reach(address, options);
            if (updates === 'fail') return Promise.reject(new TypeError('hors ligne'));
            return updates ? Promise.resolve(say(updates)) : new Promise(done => (window.__updatesSay = body => done(say(body))));
          };
          return true;
        })()`),
        // Looked for again as by the user: its round button, or the settings opened ten minutes later when it offers one.
        look = () => js(`(() => {
          const round = document.querySelector('#settings-update .bouton-icone');
          if (round) return round.click(), true;
          const now = Date.now;
          Date.now = () => now() + 660000;
          document.getElementById('settings').close();
          document.getElementById('settings-open').click();
          Date.now = now;
          return true;
        })()`),
        press = word => js(`(() => { const button = [...document.querySelectorAll('#settings-update button')].find(item => item.textContent === '${word}'); button?.click(); return Boolean(button); })()`),
        MO = 1024 ** 2,
        there = { available: true, version: '9.9.999', date: '2026-12-21', size: 84 * MO };
      let seen = {};
      const see = async (name, state) => {
        if (!(await until(() => js(`${stateOf} === '${state}'`), 3000))) problems.push([step, 'état', `le bloc de la mise à jour n'est jamais « ${state} »`]);
        // (Les Paramètres rouverts arrivent encore : mesurés une fois posés.)
        await js(`Promise.all(document.getElementById('settings').getAnimations().map(moves => moves.finished.catch(() => {}))).then(() => true)`);
        await wait(120);
        seen[name] = await js(measure);
      };
      for (const [width, height] of [[1270, 675], [1158, 675], [1912, 1020]])
        await run(`Paramètres : le bloc de la mise à jour garde sa taille et sa place dans tous ses états (${width} × ${height})`, async () => {
          seen = {};
          await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
          await answer({ available: false });
          await look();
          await until(() => js(`/À jour/.test(document.getElementById('settings-update').textContent)`), 3000);
          await js(`document.getElementById('settings-tab-ai').click()`);
          await see('à jour', 'repos');
          await answer('fail');
          await look();
          await until(() => js(`/impossible/.test(document.getElementById('settings-update').textContent)`), 3000);
          await see('échec', 'repos');
          await answer(null);
          await look();
          await see('recherche', 'cherche');
          await js(`(window.__updatesSay(${JSON.stringify(there)}), true)`);
          await see('disponible', 'disponible');
          await answer(there, { state: 'preparing', version: '9.9.999', step: 'download', received: 52 * MO, total: 84 * MO });
          await press('Mettre à jour');
          await until(() => js(`/52 Mo/.test(document.getElementById('settings-update').textContent)`), 3000);
          await see('téléchargement', 'telechargement');
          await answer(there, { state: 'error', version: '9.9.999', error: 'La connexion a été coupée.' });
          await see('coupée', 'echec');
          await press('Plus tard');
          return until(() => js(`${stateOf} === 'disponible'`), 3000);
        }, async () => {
          const all = Object.entries(seen),
            first = all[0][1],
            wrong = all.filter(([, at]) => at.box !== first.box || at.tab !== first.tab || !at.inside || !at.still);
          for (const [name, at] of wrong)
            problems.push([step, 'état', `le bloc de la mise à jour change (${name}) : ${JSON.stringify(at)} au lieu de ${JSON.stringify(first)}`]);
          const said = name => seen[name].said;
          return all.length === 6 && wrong.length === 0 && /^\d+ \d+ \d+ \d+$/.test(first.box) &&
            /À jour · vérifié à /.test(said('à jour')) && /Vérification impossible/.test(said('échec')) && /Recherche…/.test(said('recherche')) &&
            said('disponible') === 'Moodix 9.9.999 est disponible 21 décembre · 84 Mo Mettre à jour' &&
            said('téléchargement') === 'Moodix 9.9.999 Téléchargement, 52 Mo sur 84 Annuler' && seen['téléchargement'].bar === 'Téléchargement, 52 Mo sur 84' &&
            /^Le téléchargement s’est coupé\. Moodix \S+ continue de fonctionner\. Réessayer Plus tard$/.test(said('coupée')) && !seen['disponible'].bar;
        });
      // As it was: the real answer of the server again, the window at its size.
      await js(`(() => { if (window.__updatesReach) window.fetch = window.__updatesReach; delete window.__updatesReach; return true; })()`);
      await look();
      await until(() => js(`${stateOf} === 'repos'`), 4000);
      await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 720, deviceScaleFactor: 1, mobile: false });
    }
    await settingsInterface();
    await settingsApplication();
    await settingsGeneration();
    await js(`document.getElementById('settings-tab-ai').click()`);
  }
  /**
   * (0.6.685) Paramètres › Cloud, les comptes (public/cloud-settings.mjs). Sans compte : « 0,00 $ », la planche
   * « aucun compte », et aucun mot « cloud » ailleurs, dans aucun autre onglet ni dans la page. Puis une clé de
   * démonstration de Runware (un compte qui ne fait que créer) : l'interrupteur « Créer des images, des vidéos et des
   * sons » demande l'accord, et « Activer les créations cloud » reste grisé tant qu'il manque les 18 ans, les points
   * lus ou un plafond ; rien n'est envoyé (aucun appel au service : ses créations restent éteintes). Enfin le montant
   * suit le registre des dépenses (data/cloud-spending.json). Les deux fichiers sont retirés ensuite.
   */
  /**
   * (Cartes graphiques, maquette V3 and Léo's prompt of 11/12) Paramètres › Application: the block above « Ordinateur
   * et moteurs », three lines whatever the cards, each a group of radios whose segments are all of one size,
   * Automatique chosen. Then two cards given by the page (/api/system answered here: this computer has one, or none):
   * the RTX 3090 taken for the generation, the RTX 4070 SUPER for the LLM, Processeur and « Les deux » greyed for the
   * generation with their reasons (its engine runs on one card); the LLM put on the RTX 3090 by hand: the sign of sharing, the choice kept with the preferences. The
   * search finds it by « dual gpu ». (Léo, 11/12) Every usage on a cloud model by default (this copy has no local model
   * ready; the steps before make its models ready): no card kept for the generation, a cloud on its line, the LLM on
   * both cards. Leaves the settings open, on Application, the cards and the models of this computer back.
   */
  async function graphicsCards() {
    const rows = `[...document.querySelectorAll('#gpu-rows .gpu-row')]`,
      segment = (row, value) => `document.querySelector('#gpu-rows .gpu-row[data-row="${row}"] .gpu-choice[data-value="${value}"]')`,
      reopen = () =>
        js(`(async () => {
          document.getElementById('settings').close();
          await new Promise(requestAnimationFrame);
          document.getElementById('settings-open').click();
          await new Promise(requestAnimationFrame);
          document.getElementById('settings-tab-application').click();
          return true;
        })()`),
      kept = `fetch('/api/bootstrap').then(response => response.json()).then(initial => initial.preferences.gpus ?? null)`;
    await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
    await run('Cartes graphiques : deux lignes au-dessus des moteurs, des cases d’une taille, Automatique', () =>
      click('#settings-tab-application'), () =>
      js(`(() => {
        const block = document.querySelector('#settings-panel-application .gpu-settings'), lines = ${rows};
        if (!block || block.nextElementSibling?.querySelector('[data-settings-section]')?.dataset.settingsSection !== 'Versions' || !block.querySelector('h3')?.dataset.tip) return false;
        if (lines.map(line => line.querySelector('.gpu-row-label').textContent).join('|') !== 'Génération|LLM') return false;
        const all = lines.flatMap(line => [...line.querySelectorAll('.gpu-choice')]), sizes = all.map(item => item.getBoundingClientRect());
        return lines.every(line => {
          const group = line.querySelector('.gpu-choices'), items = [...group.querySelectorAll('.gpu-choice')], widths = items.map(item => item.getBoundingClientRect().width);
          return group.getAttribute('role') === 'radiogroup' && document.getElementById(group.getAttribute('aria-labelledby'))?.closest('.gpu-row') === line &&
            items.every(item => item.getAttribute('role') === 'radio' && item.localName === 'button') &&
            items[0].textContent === 'Automatique' && items[0].getAttribute('aria-checked') === 'true' && items.at(-1).textContent === 'Processeur' &&
            // (Léo, 12/12) « Les deux » only with two cards or more (this computer: one, or none).
            items.some(item => item.dataset.value === 'all') === (items.filter(item => !['auto', 'all', 'cpu'].includes(item.dataset.value)).length > 1) &&
            Math.max(...widths) - Math.min(...widths) <= 1;
        }) && sizes.every(box => Math.abs(box.height - sizes[0].height) <= 0.5 && box.height >= 30) &&
          !block.querySelector('select, input');
      })()`), { within: 3000 });
    await js(`(() => {
      window.__gpusReach ??= window.fetch;
      window.__gpusLocal = true;
      // (Léo, 12/12) Two cards, then one (the step without « Les deux »).
      window.__gpusCount = 2;
      const reach = window.__gpusReach, MIB = 1024 * 1024;
      window.fetch = async (address, options) => {
        const url = String(address?.url ?? address);
        // The models of this computer ready (or none), as the step asks: where the generation runs by default.
        if (/\\/api\\/capabilities$/.test(url) && !options?.body) {
          const table = await (await reach(address, options)).json();
          table.models = (table.models ?? []).map(model => (model.where === 'local' ? { ...model, ready: window.__gpusLocal } : model));
          return new Response(JSON.stringify(table), { status: 200, headers: { 'Content-Type': 'application/json' } });
        }
        if (!/\\/api\\/system(\\?|$)/.test(url)) return reach(address, options);
        const info = await (await reach(address, options)).json();
        return new Response(JSON.stringify({ ...info, gpus: [
          { id: 'GPU-verif-3090', name: 'RTX 3090', memory: 24576 * MIB, computeCap: 8.6 },
          { id: 'GPU-verif-4070', name: 'RTX 4070 SUPER', memory: 12282 * MIB, computeCap: 8.9 },
        ].slice(2 - window.__gpusCount) }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      };
      return true;
    })()`);
    await run('Cartes graphiques : deux cartes, la RTX 3090 à la génération, la RTX 4070 SUPER au LLM (maquette V3), « Les deux » grisé pour la génération', reopen, () =>
      js(`(() => {
        const big = ${segment('generation', 'GPU-verif-3090')}, small = ${segment('llm', 'GPU-verif-4070')}, cpu = ${segment('generation', 'cpu')},
          both = ${segment('generation', 'all')};
        return Boolean(big && small) && big.classList.contains('is-auto') && small.classList.contains('is-auto') &&
          big.querySelector('.gpu-choice-sub')?.textContent === '24 Go' && small.querySelector('.gpu-choice-sub')?.textContent === '12 Go' &&
          !${segment('llm', 'GPU-verif-3090')}.classList.contains('is-auto') && both.textContent === 'Les deux' &&
          both.getAttribute('aria-disabled') === 'true' && /une carte à la fois/.test(both.dataset.tip ?? '') && !both.classList.contains('is-auto') &&
          ${segment('llm', 'all')}.getAttribute('aria-disabled') !== 'true' &&
          cpu.getAttribute('aria-disabled') === 'true' && Boolean(cpu.dataset.tip) &&
          document.querySelector('#gpu-rows .gpu-row[data-row="llm"] .gpu-note').hidden &&
          document.querySelector('#gpu-rows .gpu-row[data-row="generation"] .gpu-note').hidden;
      })()`), { within: 3000 });
    await run('Cartes graphiques : le LLM sur la RTX 3090 à la main, le signe de partage, le choix gardé', () =>
      js(`(${segment('llm', 'GPU-verif-3090')}.click(), true)`), async () =>
      (await js(`(async () => {
        const sign = document.querySelector('#gpu-rows .gpu-row[data-row="llm"] .gpu-note'), mine = ${segment('llm', 'GPU-verif-3090')};
        const gpus = await ${kept};
        return mine.getAttribute('aria-checked') === 'true' && ${segment('llm', 'auto')}.getAttribute('aria-checked') === 'false' &&
          !sign.hidden && sign.dataset.kind === 'shared' && /RTX 3090/.test(sign.dataset.tip) && sign.getAttribute('tabindex') === '0' &&
          gpus?.llm === 'GPU-verif-3090' && gpus.cards['GPU-verif-3090']?.name === 'RTX 3090';
      })()`)) || false, { within: 3000 });
    await run('Cartes graphiques : Automatique de nouveau, gardé', () => js(`(${segment('llm', 'auto')}.click(), true)`), async () =>
      (await js(`(async () => (await ${kept})?.llm === 'auto' && document.querySelector('#gpu-rows .gpu-row[data-row="llm"] .gpu-note').hidden)()`)) || false,
      { within: 3000 });
    await run('Cartes graphiques : la génération dans le cloud, aucune carte pour elle, le nuage, le LLM sur les deux', async () => {
      await js(`(window.__gpusLocal = false, true)`);
      return reopen();
    }, () =>
      js(`(() => {
        const sign = document.querySelector('#gpu-rows .gpu-row[data-row="generation"] .gpu-note'), mine = [...document.querySelectorAll('#gpu-rows .gpu-row[data-row="generation"] .gpu-choice')];
        return !sign.hidden && sign.dataset.kind === 'cloud' && /cloud/.test(sign.dataset.tip) && !mine.some(item => item.classList.contains('is-auto')) &&
          mine.filter(item => !['cpu', 'all'].includes(item.dataset.value)).every(item => item.getAttribute('aria-disabled') !== 'true') &&
          ${segment('generation', 'all')}.getAttribute('aria-disabled') === 'true' &&
          ${segment('llm', 'all')}.classList.contains('is-auto') && document.querySelector('#gpu-rows .gpu-row[data-row="llm"] .gpu-note').hidden;
      })()`), { within: 4000 });
    // (Léo, 12/12: « Quand on n'a qu'une seule carte graphique, ça n'a aucun sens. On l'affiche pas du tout. »)
    await run('Cartes graphiques : une seule carte, pas de « Les deux » sur les deux lignes, les autres se partagent la largeur', async () => {
      await js(`(window.__gpusLocal = true, window.__gpusCount = 1, true)`);
      return reopen();
    }, () =>
      js(`(() => {
        const lines = ${rows};
        return lines.length === 2 && lines.every(line => {
          const group = line.querySelector('.gpu-choices'), items = [...group.querySelectorAll('.gpu-choice')],
            box = group.getBoundingClientRect(), widths = items.map(item => item.getBoundingClientRect().width),
            gap = parseFloat(getComputedStyle(group).columnGap) || 0, inner = parseFloat(getComputedStyle(group).paddingLeft) + parseFloat(getComputedStyle(group).paddingRight);
          return items.map(item => item.dataset.value).join(' ') === 'auto GPU-verif-4070 cpu' && !/Les deux|Toutes/.test(line.textContent) &&
            Math.max(...widths) - Math.min(...widths) <= 1 && Math.abs(widths.reduce((sum, width) => sum + width, 0) + gap * 2 + inner - box.width) <= 2;
        }) && document.querySelector('#gpu-rows .gpu-row[data-row="generation"] .gpu-choice[data-value="GPU-verif-4070"]').classList.contains('is-auto');
      })()`), { within: 4000 });
    await js(`(() => { window.fetch = window.__gpusReach ?? window.fetch; return true; })()`);
    const search = word => js(`(() => { const input = document.getElementById('settings-search'); input.value = ${JSON.stringify(word)}; input.dispatchEvent(new Event('input')); return true; })()`);
    for (const word of ['dual gpu', 'cartes graphiques', 'llm local'])
      await run(`Cartes graphiques : « ${word} » les trouve`, () => search(word), () =>
        js(`[...document.querySelectorAll('#settings-found .settings-found-row')].some(row =>
          row.querySelector('.settings-found-name').textContent === 'Cartes graphiques' && /Application › Où tourne chaque moteur/i.test(row.querySelector('.settings-found-path').textContent))`),
        { within: 1500 });
    await run('Cartes graphiques : « Ouvrir » y mène, le choix fait au focus', () =>
      js(`(() => { const row = [...document.querySelectorAll('#settings-found .settings-found-row')].find(row => row.querySelector('.settings-found-name').textContent === 'Cartes graphiques'); row?.querySelector('button').click(); return Boolean(row); })()`), () =>
      js(`document.querySelector('#settings-tabs [aria-selected="true"]')?.dataset.settingsTab === 'application' && document.getElementById('settings-search').value === '' &&
        document.activeElement?.closest('#gpu-rows') !== null`), { within: 1500 });
    // The cards of this computer again, for what follows.
    await reopen();
    await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 720, deviceScaleFactor: 1, mobile: false });
  }
  async function cloudAccounts() {
    const visibleText =
      `[...document.querySelectorAll('[data-settings-panel]')].filter(panel => panel.getClientRects().length)` +
      `.map(panel => panel.innerText).join(' ')`;
    await run('Cloud : sans compte, « 0,00 $ » et la planche « aucun compte »', () => click('#settings-tab-cloud'), () =>
      js(`(() => {
        const home = document.getElementById('cloud-home'), text = home?.innerText ?? '';
        return document.getElementById('settings-cloud-amount').textContent === '0,00 $' && /Aucun compte connecté/.test(text) &&
          /Ce qu’un compte apporte/i.test(text) && !/Dépenses/i.test(text) &&
          [...home.querySelectorAll('.cloud-row')].map(row => row.querySelector('.cloud-row-title')?.textContent).join('|') ===
            'ChatGPT|Claude|OpenRouter|Exa|Runware|Hugging Face|Mistral, OpenAI, Groq…';
      })()`), { within: 2500 });
    // (22/12) Le champ de la clé partait avec la fiche du compte dessiné après : « Enregistrer », sans rien où écrire.
    await run('Cloud : « Associer une clé » de Claude ouvre son champ, prêt à écrire ; « Annuler » le referme', () =>
      js(`(() => { const go = [...document.querySelectorAll('#cloud-home button')].find(button => button.textContent === 'Associer une clé'); go?.click(); return Boolean(go); })()`),
      () => js(`(() => {
        const field = document.querySelector('#cloud-home .provider-key input');
        return field?.getBoundingClientRect().width > 200 && document.activeElement === field && field.closest('.cloud-row').textContent.startsWith('Claude');
      })()`), { within: 2500 });
    await run('Cloud : la clé de Claude laissée', () =>
      js(`(() => { [...document.querySelectorAll('#cloud-home .provider-key button')].find(button => button.textContent === 'Annuler').click(); return true; })()`),
      () => js(`!document.querySelector('#cloud-home .provider-key')`), { within: 1500 });
    await run('Cloud : sans compte, aucun mot « cloud » hors de son onglet', async () => {
      for (const tab of ['ai', 'workflows', 'interface', 'application']) {
        await js(`document.getElementById('settings-tab-${tab}').click()`);
        await wait(150);
        // (0.6.784, retour du 05/12 : « sans compte, un état visible et grisé avec sa raison ») « Modèles cloud », the
        // entry to the models of an account, stays in sight in « Modèles », greyed: the one word of the cloud there.
        const kept = tab === 'workflows' ? `.replace(/Modèles cloud/, '')` : '';
        if (kept && !(await js(`document.getElementById('models-cloud-open')?.dataset.off === 'true'`))) {
          problems.push([step, 'état', '« Modèles cloud » n’est pas grisé sans compte qui crée']);
          return false;
        }
        const said = await js(`(${visibleText})${kept}.match(/.{0,40}cloud.{0,40}/i)?.[0] ?? ''`);
        if (said) {
          problems.push([step, 'état', `« cloud » dans l’onglet ${tab} sans compte : ${said}`]);
          return false;
        }
      }
      return true;
    }, () => js(`!/cloud/i.test([...document.querySelectorAll('#settings-tabs [role="tab"]:not(#settings-tab-cloud)')].map(tab => tab.textContent).join(' '))`));
    await writeFile(join(former, 'cloud-keys.json'), JSON.stringify({ runware: 'demonstration-key' }));
    await takeIn();
    const account = `document.getElementById('cloud-account')`,
      toggle = `${account}.querySelector('[role="switch"][aria-label="Créer des images, des vidéos et des sons"]')`,
      agree = `[...${account}.querySelectorAll('button')].find(button => button.textContent === 'Activer les créations cloud')`;
    await run('Cloud : un compte qui crée, sa page, son interrupteur éteint', async () => {
      await js(`document.getElementById('settings-tab-cloud').click()`);
      await until(() => js(`Boolean(document.querySelector('#cloud-home [aria-label="Réglages de Runware"]'))`), 4000);
      return js(`(() => { const open = document.querySelector('#cloud-home [aria-label="Réglages de Runware"]'); open?.click(); return Boolean(open); })()`);
    }, () =>
      js(`document.getElementById('settings-panel-cloud').dataset.page === 'account' && ${toggle}?.getAttribute('aria-checked') === 'false' &&
        !${toggle}.disabled && /Clé · enregistrée/.test(${account}.innerText)`), { within: 2500 });
    // (0.6.774, relecture de l'interface, K) Pressed with the focus on it (a person's click, the keyboard): the focus
    // goes to the first box of the agreement, where the switch was; it was lost.
    await run('Cloud : l’interrupteur ne s’allume pas sans l’accord complet', () =>
      js(`(() => { ${toggle}.focus(); ${toggle}.click(); return true; })()`), () =>
      js(`(async () => {
        const card = ${account}.querySelector('.cloud-accord');
        if (!card?.contains(document.activeElement)) return false;
        if (!card || ${agree}?.getAttribute('aria-disabled') !== 'true' || !/Une vidéo lancée ne peut plus être arrêtée/.test(card.innerText)) return false;
        // Les 18 ans et les points lus, sans plafond : toujours grisé ; un clic n'y fait rien.
        // (Each box drawn anew after a change: looked for again.)
        for (const index of [0, 1]) {
          ${account}.querySelectorAll('.cloud-accord input[type="checkbox"]')[index].click();
          await new Promise(requestAnimationFrame);
        }
        // (help-tips.mjs: the title becomes its bubble.)
        const still = ${agree}.getAttribute('aria-disabled') === 'true' && /plafond/.test(${agree}.dataset.tip || ${agree}.title);
        ${agree}.click();
        [...${account}.querySelectorAll('.cloud-caps button')].find(button => button.textContent === '10 $').click();
        await new Promise(requestAnimationFrame);
        const ready = !${agree}.hasAttribute('aria-disabled');
        [...${account}.querySelectorAll('button')].find(button => button.textContent === 'Annuler').click();
        await new Promise(requestAnimationFrame);
        return still && ready && !${account}.querySelector('.cloud-accord') && ${toggle}.getAttribute('aria-checked') === 'false';
      })()`), { within: 2500 });
    await writeFile(
      join(former, 'cloud-spending.json'),
      JSON.stringify({
        version: 1,
        entries: [
          { id: 'check', at: new Date().toISOString(), account: 'runware', model: 'cloud:check', modelName: 'Essai',
            estimate: 0.37, cost: 0.37, state: 'done' },
        ],
      }),
    );
    await takeIn();
    await run('Cloud : le montant suit le registre des dépenses', async () => {
      await js(`document.querySelector('#cloud-account [data-settings-back]').click()`);
      await js(`document.getElementById('settings-tab-ai').click()`);
      await js(`document.getElementById('settings-tab-cloud').click()`);
      return true;
    }, () =>
      js(`document.getElementById('settings-cloud-amount').textContent === '0,37 $' &&
        /Runware\\s*il reste|Runware[\\s\\S]*0,37 \\$/.test(document.getElementById('cloud-home').innerText)`), { within: 3000 });
    // (0.6.746, relecture 2, D-1) The register of spending unreadable: set aside by the server, every creation CLOUD
    // refused (409) until « J'ai vu ». Its line in Cloud, whole in its room; « J'ai vu » takes it off, and the server
    // has nothing set aside any more (what a creation waits for: proven with the fake services, tests/cloud-*.mjs).
    const seenLine = name => `document.querySelector('#cloud-home [data-seen="${name}"]')`,
      seenButton = (name, text = 'J’ai vu') =>
        `[...(${seenLine(name)}?.querySelectorAll('button') ?? [])].find(button => button.textContent === '${text}')`,
      inRoom = line => `(() => {
        const line = ${line}, body = document.getElementById('settings-body');
        if (!line) return false;
        const box = line.getBoundingClientRect(), room = body.getBoundingClientRect();
        return box.left >= room.left - 1 && box.right <= room.right + 1 && body.scrollWidth <= body.clientWidth + 1 &&
          [...line.querySelectorAll('button')].every(button => button.scrollWidth <= button.clientWidth + 1 &&
            button.getBoundingClientRect().right <= box.right + 1); })()`,
      serverCloud = `(async () => {
        const { token } = await (await fetch('/api/bootstrap?brief=1')).json();
        return (await fetch('/api/cloud', { headers: { Authorization: 'Bearer ' + token } })).json(); })()`,
      press = (name, text) => () => js(`(() => { ${seenButton(name, text)}.click(); return true; })()`);
    const again = async () => {
      await js(`document.getElementById('settings-tab-ai').click()`);
      await js(`document.getElementById('settings-tab-cloud').click()`);
      return true;
    };
    await writeFile(join(former, 'cloud-spending.json'), '{ "version": 1, "entries": [ { "id": "check", "esti');
    await takeIn();
    await run('Cloud : le registre mis de côté, sa ligne et « J’ai vu »', again, () =>
      js(`(${seenButton('set-aside')}) !== undefined &&
        /Registre des dépenses mis de côté/.test(${seenLine('set-aside')}.innerText) &&
        /ne se lisait plus/.test(${seenLine('set-aside')}.dataset.tip || ${seenLine('set-aside')}.title) &&
        ${inRoom(seenLine('set-aside'))}`), { within: 3000 });
    await run('Cloud : « J’ai vu », la ligne part, les créations ne l’attendent plus', press('set-aside'), () =>
      js(`(async () => !${seenLine('set-aside')} && !(await ${serverCloud}).setAside)()`), { within: 3000 });
    // (0.6.746, D-2) A video CLOUD under way when Moodix stopped (a line of the register from before, with its work at
    // the service, no take): said in Cloud with « Retrouver » (never pressed here: it asks the service), « J'ai vu ».
    // (Réécriture en Rust) Its spending counted in the month, over what was counted before it: the server of this folder
    // reads the register in this file only (nothing before it, the former one set aside), the program of
    // MOODIX_CHECK_SERVEUR adds its line to those it keeps (it never removes one).
    const monthBefore = await js(`(async () => (await ${serverCloud}).month.usd)()`);
    await writeFile(
      join(former, 'cloud-spending.json'),
      JSON.stringify({
        version: 1,
        entries: [
          {
            id: 'perdue',
            at: new Date(Date.now() - 60000).toISOString(),
            account: 'runware',
            model: 'cloud:check',
            modelName: 'Seedance 2.0 Mini',
            estimate: 0.41,
            cost: null,
            state: 'sent',
            job: 'task-check',
            media: 'video',
          },
        ],
      }),
    );
    await takeIn();
    await run('Cloud : une vidéo perdue de vue à l’arrêt, « Retrouver » et « J’ai vu »', again, () =>
      js(`(${seenButton('perdue')}) !== undefined && (${seenButton('perdue', 'Retrouver')}) !== undefined &&
        /Une vidéo CLOUD était en cours quand Moodix s’est arrêté : elle a pu être payée\\./
          .test(${seenLine('perdue')}.innerText) && ${inRoom(seenLine('perdue'))}`), { within: 3000 });
    await run('Cloud : « J’ai vu » retire la vidéo perdue, sa dépense reste comptée', press('perdue'), () =>
      js(`(async () => { const cloud = await ${serverCloud}; return !${seenLine('perdue')} && !cloud.lost &&
        Math.abs(cloud.month.usd - (${monthBefore} + 0.41)) < 1e-9; })()`), { within: 3000 });
    for (const name of await readdir(data))
      if (/^cloud-spending\.(bad-.+|set-aside)\.json$/.test(name)) await rm(join(data, name), { force: true });
    await rm(join(former, 'cloud-keys.json'), { force: true });
    await rm(join(former, 'cloud-spending.json'), { force: true });
    // (Réécriture en Rust) The key of the program of MOODIX_CHECK_SERVEUR is in its vault: taken off by its route, as
    // « Retirer » does.
    await js(`(async () => { const { token } = await (await fetch('/api/bootstrap?brief=1')).json();
      await fetch('/api/cloud/key', { method: 'POST', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
        body: JSON.stringify({ account: 'runware', key: '' }) }); })()`);
    await js(`document.getElementById('settings-tab-ai').click()`);
  }
  /**
   * (0.6.661-0.6.663) Application: Conversations, one line for the engines (« Tout fonctionne » or what
   * does not), L'application. « Ordinateur et moteurs »: the computer live (four boxes, the curves filled by the
   * server's measures), then what runs Moodix. (0.6.802) A line there says a name, a version and a state, the rest in
   * its bubble; no button is greyed without its reason; « Libérer la mémoire »; « Journaux » is a sub-page of the tab,
   * and a sub-page opened from another one comes back to it.
   */
  /**
   * (Léo, 12/12) Paramètres › Application: « Supprimer tout l'historique » is a bin at the left of « Ouvrir » on the line
   * Corbeille, of its height, which asks first (the confirmation of always, cancelled here); the search still finds it,
   * and « Redémarrer », « Fermer ». The Corbeille with 40 conversations more (put there by the server): its list goes
   * down to the bottom of the settings and scrolls in itself, never the page; « Supprimer définitivement » erases in one
   * click, nothing asked. The conversations put there are erased after. Leaves the tab Application on its page, at
   * 1280 × 720.
   */
  async function applicationRetouches() {
    await run('Application : « Supprimer tout l’historique », un bouton écrit sous la Corbeille, à part d’« Ouvrir »', async () => true, () =>
      js(`(() => {
        const bin = document.getElementById('history-clear'), line = bin?.closest('.settings-row'),
          open = document.querySelector('#settings-panel-application [data-settings-open="corbeille"]');
        if (!line || !open || line.contains(open)) return false;
        return open.closest('.settings-row').querySelector('.settings-row-name').firstChild.textContent === 'Corbeille' &&
          bin.textContent.trim() === 'Supprimer tout l’historique' && !bin.disabled &&
          bin.getBoundingClientRect().top >= open.closest('.settings-row').getBoundingClientRect().bottom - 1;
      })()`), { within: 2500 });
    await run('Application : la corbeille demande d’abord, « Annuler » ne supprime rien', () => click('#history-clear'), async () => {
      const asked = await js(`document.getElementById('history-delete-dialog').open &&
        document.getElementById('history-delete-title').textContent === 'Mettre tout l’historique à la corbeille ?'`);
      if (!asked) return false;
      await click('#history-delete-cancel');
      return js(`!document.getElementById('history-delete-dialog').open && document.getElementById('settings').open`);
    }, { within: 2000 });
    const search = word => js(`(() => { const input = document.getElementById('settings-search'); input.value = ${JSON.stringify(word)}; input.dispatchEvent(new Event('input')); return true; })()`),
      found = `[...document.querySelectorAll('#settings-found .settings-found-row')].map(row => row.querySelector('.settings-found-path').textContent + ' : ' + row.querySelector('.settings-found-name').textContent)`;
    for (const [word, wanted] of [
      ['supprimer historique', 'Application › Conversations : Supprimer tout l’historique'],
      ['redémarrer', 'Application : Redémarrer'],
      ['fermer', 'Application : Fermer l’application'],
    ])
      await run(`Application : « ${word} » trouve « ${wanted.split(' : ')[1]} »`, () => search(word), () =>
        js(`${found}.includes(${JSON.stringify(wanted)})`), { within: 1500 });
    await run('Application : « Ouvrir » sur « Supprimer tout l’historique » donne le focus à la corbeille', async () => {
      await search('supprimer historique');
      return js(`(() => { const row = [...document.querySelectorAll('#settings-found .settings-found-row')].find(row => row.querySelector('.settings-found-name').textContent === 'Supprimer tout l’historique'); row?.querySelector('button').click(); return Boolean(row); })()`);
    }, () =>
      js(`document.activeElement === document.getElementById('history-clear') && document.getElementById('settings-search').value === '' &&
        !document.getElementById('history-delete-dialog').open`), { within: 1500 });
    // Forty conversations in the bin, by the server: saved, then deleted.
    const { token } = await (await fetch(app.url + '/api/bootstrap?brief=1')).json(),
      post = (route, body) =>
        fetch(app.url + '/api/' + route, { method: 'POST', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
      seeded = [];
    for (let index = 1; index <= 40; index++) {
      const id = randomUUID(),
        title = `Corbeille de vérification ${index}`;
      if ((await post('history/save', { id, title, messages: [{ role: 'user', content: title }] })).ok && (await post('history/delete', { id, confirm: true })).ok)
        seeded.push(id);
    }
    // (0.6.871) And three takes deleted alone, mixed with them: pictures brought into a conversation, then deleted.
    const takesOwner = randomUUID(),
      binnedTakes = [];
    await post('history/save', { id: takesOwner, title: 'Conversation des prises', messages: [{ role: 'user', content: 'Conversation des prises' }] });
    const picture = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
    for (let index = 1; index <= 3; index++) {
      const made = await fetch(app.url + '/api/distribution/import', {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'image/png', 'X-Cast-Conversation': takesOwner, 'X-Cast-Name': 'Prise de verification' },
        body: picture,
      });
      const record = made.ok ? await made.json() : null;
      if (record && (await post('studio/delete', { conversationId: takesOwner, id: record.id })).ok) binnedTakes.push(record.id);
    }
    const trashSeen = `(() => {
        const body = document.getElementById('settings-body'), list = document.getElementById('history-trash-list'),
          side = document.querySelector('#settings .settings-side'), sideTop = side.getBoundingClientRect().top;
        body.scrollTop = 0;
        const card = list.closest('.settings-card').getBoundingClientRect(),
          rows = [...list.children], air = parseFloat(getComputedStyle(document.getElementById('settings')).getPropertyValue('--set-air')) || 6,
          // (0.6.871) Each line has the air of a line of settings: its buttons --set-air away from its edges, a rule between two.
          spaced = rows.every((row, at) => {
            const r = row.getBoundingClientRect(), buttons = [...row.querySelectorAll('button')].map(button => button.getBoundingClientRect());
            return buttons.length === 2 && buttons.every(b => b.top - r.top >= air - 0.5 && r.bottom - b.bottom >= air - 0.5) &&
              (at === 0 || getComputedStyle(row).borderTopStyle === 'solid');
          }),
          first = rows[0]?.querySelector('button')?.getBoundingClientRect();
        const scrolls = body.scrollHeight > body.clientHeight + 1 && list.scrollHeight <= list.clientHeight + 1;
        body.scrollTop = body.scrollHeight;
        const last = rows.at(-1)?.getBoundingClientRect(),
          reached = Boolean(last) && last.bottom <= body.getBoundingClientRect().bottom + 0.5 && last.top >= body.getBoundingClientRect().top,
          still = side.getBoundingClientRect().top === sideTop && body.scrollWidth <= body.clientWidth + 1 &&
            document.documentElement.scrollHeight <= innerHeight + 1;
        body.scrollTop = 0;
        const takes = rows.filter(row => row.dataset.kind === 'take');
        return { items: rows.length, scrolls, reached, still, shown: document.getElementById('settings-panel-application').dataset.page,
          spaced: spaced && rows.length > 2, top: first ? first.top - card.top : 0, air,
          takes: takes.length, named: takes.every(row => /^Prise \\d+$/.test(row.querySelector('.history-trash-title').textContent) &&
            row.querySelector('.history-trash-why').textContent.startsWith('De « Conversation des prises » · ')) };
      })()`;
    for (const [width, height] of [[1912, 1020], [1295, 733], [1270, 675], [1158, 675]])
      await run(`Corbeille : 40 conversations et 3 prises, des lignes aérées, le milieu des Paramètres défile jusqu’à la dernière (${width} × ${height})`, async () => {
        await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
        // Read again at the opening of the settings.
        return js(`(async () => {
          document.getElementById('settings').close();
          await new Promise(requestAnimationFrame);
          document.getElementById('settings-open').click();
          await new Promise(requestAnimationFrame);
          document.getElementById('settings-tab-application').click();
          document.querySelector('#settings-panel-application [data-settings-page=""] [data-settings-open="corbeille"]').click();
          return true;
        })()`);
      }, async () => {
        const seen = await js(trashSeen);
        return seeded.length === 40 && binnedTakes.length === 3 && seen.items >= 43 && seen.shown === 'corbeille' && seen.scrolls &&
          seen.reached && seen.still && seen.spaced && seen.top >= seen.air + 1.5 && seen.takes === 3 && seen.named;
      }, { within: 4000 });
    let erased = '';
    await run('Corbeille : « Supprimer définitivement » efface d’un clic, sans question', async () => {
      erased = await js(`(() => { const first = document.querySelector('#history-trash-list .history-trash-item:not([data-kind])');
        const title = first.querySelector('.history-trash-title').textContent; first.querySelector('.history-trash-erase').click(); return title; })()`);
      return true;
    }, async () => {
      const titles = await js(`[...document.querySelectorAll('#history-trash-list .history-trash-title')].map(item => item.textContent)`),
        left = (await (await fetch(app.url + '/api/history/trash', { headers: { Authorization: 'Bearer ' + token } })).json()).conversations ?? [];
      return /^Corbeille de vérification /.test(erased) && !titles.includes(erased) && titles.length >= 39 && !left.some(item => item.title === erased) &&
        (await js(`!document.querySelector('dialog:modal') && document.getElementById('notice').hidden !== false`));
    }, { within: 3000 });
    // (0.6.871) A take of the bin, erased the same way: its line goes, the server no longer lists it.
    let erasedTake = '';
    await run('Corbeille : une prise s’efface aussi d’un clic', async () => {
      erasedTake = await js(`(() => { const row = document.querySelector('#history-trash-list .history-trash-item[data-kind="take"]');
        const title = row.querySelector('.history-trash-title').textContent; row.querySelector('.history-trash-erase').click(); return title; })()`);
      return true;
    }, async () => {
      const listed = (await (await fetch(app.url + '/api/history/trash', { headers: { Authorization: 'Bearer ' + token } })).json()).takes ?? [];
      return /^Prise \d+$/.test(erasedTake) && listed.length === 2 && !listed.some(item => 'Prise ' + item.takes.join(', ') === erasedTake) &&
        (await js(`document.querySelectorAll('#history-trash-list .history-trash-item[data-kind="take"]').length === 2 && !document.querySelector('dialog:modal')`));
    }, { within: 3000 });
    // (22/12) Une bobine supprimée y attend aussi, du même dessin ; « Restaurer » la rend à son projet.
    const reel = { schemaVersion: 1, id: crypto.randomUUID(), name: 'Bobine de vérification', format: '16:9', width: 1344, height: 768, fps: 24, plans: [], sounds: [] },
      itsRow = `[...document.querySelectorAll('#history-trash-list .history-trash-item[data-kind="reel"]')].find(row => row.querySelector('.history-trash-title').textContent === 'Bobine de vérification')`;
    await run('Corbeille : une bobine supprimée y est, « Restaurer » la rend', async () => {
      await post('montages/save', { project: 'inbox', montage: reel });
      await post('montages/remove', { project: 'inbox', id: reel.id });
      await js(`(async () => {
        document.getElementById('settings').close();
        await new Promise(requestAnimationFrame);
        document.getElementById('settings-open').click();
        await new Promise(requestAnimationFrame);
        document.getElementById('settings-tab-application').click();
        document.querySelector('#settings-panel-application [data-settings-page=""] [data-settings-open="corbeille"]').click();
      })()`);
      if ((await until(() => js(`${itsRow}?.querySelector('.history-trash-why').textContent.startsWith('Bobine supprimée par vous · ') ?? false`), 2500)) === false) return false;
      return js(`(${itsRow}.querySelector('.history-trash-restore').click(), true)`);
    }, async () => {
      const kept = (await (await fetch(app.url + '/api/montages/inbox', { headers: { Authorization: 'Bearer ' + token } })).json()).montages ?? [];
      return kept.some(item => item.id === reel.id) && js(`!${itsRow} && document.getElementById('notice').hidden !== false`);
    }, { within: 3000 });
    await post('montages/remove', { project: 'inbox', id: reel.id });
    await post('montages/erase', { project: 'inbox', id: reel.id, confirm: true });
    for (const id of seeded) await post('history/erase', { id, confirm: true });
    for (const item of (await (await fetch(app.url + '/api/history/trash', { headers: { Authorization: 'Bearer ' + token } })).json()).takes ?? [])
      await post('takes/erase', { conversationId: item.conversationId, id: item.id, confirm: true });
    await post('history/delete', { id: takesOwner, confirm: true });
    await post('history/erase', { id: takesOwner, confirm: true });
    await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 720, deviceScaleFactor: 1, mobile: false });
    await click('#settings-panel-application [data-settings-page="corbeille"] [data-settings-back]');
    await until(() => js(`document.getElementById('settings-panel-application').dataset.page === ''`), 1500);
  }
  async function settingsApplication() {
    // Application : les courbes, « Libérer la mémoire », les cartes, ce qui fait tourner Moodix, les conversations ;
    // « Fermer » et « Redémarrer » dans l'en-tête, comme à la maquette.
    await run('Application : les jauges, les cartes, les versions, les conversations ; « Fermer · Redémarrer » en tête', () => click('#settings-tab-application'), () =>
      js(`(() => {
        const page = document.querySelector('#settings-panel-application [data-settings-page=""]'),
          titles = [...page.querySelectorAll('.settings-block > h3')].map(h => h.textContent),
          restart = document.getElementById('restart-app'), close = document.getElementById('shutdown-app'),
          a = close.getBoundingClientRect(), b = restart.getBoundingClientRect(),
          actions = restart.parentElement, body = document.getElementById('settings-body');
        return titles.join('|') === 'Où tourne chaque moteur|Versions|Conversations' &&
          page.querySelectorAll('.reg-jauge').length === 3 && Boolean(page.querySelector('.reg-liberer #memory-free')) &&
          actions === close.parentElement && actions.classList.contains('settings-head-actions') && actions.children.length === 2 &&
          restart.textContent.trim() === 'Redémarrer' && close.textContent.trim() === 'Fermer' &&
          Boolean(restart.dataset.tip) && Boolean(close.dataset.tip) &&
          Math.abs(a.top - b.top) < 0.5 && a.right < b.left && b.left - a.right <= 12 &&
          body.scrollWidth <= body.clientWidth + 1 &&
          document.getElementById('history-trash-count').textContent.length > 0;
      })()`), { within: 2500 });
    await applicationRetouches();
    // (Réécriture en Rust) What the server says it runs on (/api/components): its version (a pre-release such as
    // « 0.7.0-dev » for a program of development) and Node.js, which the program of MOODIX_CHECK_SERVEUR does not have
    // (rust/PORTAGE.md, lib/components.mjs): the page says what the server says, no more.
    const components = await (async () => {
      const { token } = await (await fetch(app.url + '/api/bootstrap?brief=1')).json();
      return (await fetch(app.url + '/api/components', { headers: { Authorization: 'Bearer ' + token } })).json();
    })(),
      nodeSaid = components.components.find(row => row.id === 'node')?.version;
    await run('Application : les courbes en direct, ce qui fait tourner Moodix', async () => true, () =>
      js(`(() => {
        return document.getElementById('live-mem-value').textContent.length > 0 &&
          (document.getElementById('live-graphs').dataset.card === 'false' || document.getElementById('live-vram-value').textContent.length > 0) &&
          Boolean(document.querySelector('#live-ramline svg polyline')) &&
          document.querySelectorAll('#settings-panel-application [data-settings-page=""] .engine-line').length === 4 &&
          /^\\d+\\.\\d+\\.\\d+(-[0-9A-Za-z.]+)?$/.test(document.getElementById('moodix-versions').textContent) &&
          document.getElementById('moodix-versions').textContent === ${JSON.stringify(components.version)} &&
          !/b13010|\\bhier\\b/.test(document.getElementById('settings-panel-application').textContent);
      })()`), { within: 25000 });
    // (0.6.802) A line says its name and its version; the rest is in the bubble of its name (Léo, 05/12: « trop de
    // texte »). No legend under the curves, no badge, no « Prêt à discuter », no path. (24/12) Nor « À jour »: a tick.
    await run('Application : une ligne dit un nom, une version, une coche ; le reste dans sa bulle', async () => true, () =>
      js(`(() => {
        const page = document.querySelector('#settings-panel-application .engines-settings'),
          lines = [...page.querySelectorAll('.engine-line')],
          shown = element => element.getClientRects().length > 0 && getComputedStyle(element).visibility !== 'hidden' &&
            !element.closest('.sr-only'),
          words = lines.map(line => [...line.querySelectorAll('.engine-name, .engine-ok, #llama-note, button')].filter(shown)
            .map(piece => piece.innerText.trim()).filter(Boolean).join(' | ')),
          names = lines.map(line => line.querySelector('.engine-name').firstChild.textContent.trim()),
          tips = Object.fromEntries(['llama', 'dictation', 'python', 'moodix'].map(name => [name, document.getElementById(name + '-said').dataset.tip || '']));
        // What the page shows (what is kept for screen readers alone is not on screen).
        let seen = page.innerText;
        for (const kept of page.querySelectorAll('.sr-only')) seen = seen.replace(kept.textContent, '');
        return names.join('|') === 'llama.cpp|Dictée|Génération|Moodix' &&
          page.querySelectorAll('[data-settings-open="journaux"]').length === 1 && Boolean(lines[3].querySelector('[data-settings-open="journaux"]')) &&
          !/À jour|Prêt à discuter|Moteur arrêté|Environnement de génération|Node\\.js|PyTorch|Diffusers/.test(seen) &&
          words.every(said => !said.includes(' · ')) && lines.every(line => line.getBoundingClientRect().height <= 60) &&
          getComputedStyle(document.getElementById('engine-path')).display === 'none' &&
          // In the bubbles: the state of the LLM and where its engine is; Node.js; what the dictation and the engine say.
          /Moteur arrêté|Vérifier le moteur|Prêt à discuter|Chargement/.test(tips.llama) && tips.llama.split('\\n').length >= 2 &&
          ${nodeSaid ? `tips.moodix.includes(${JSON.stringify('Node.js ' + nodeSaid)})` : `!tips.moodix.includes('Node.js')`} && tips.dictation.length > 0 &&
          lines.every(line => line.querySelector('.engine-name').tabIndex === 0);
      })()`), { within: 6000 });
    // (24/12, Léo : « la stable et l'expérimentale », sans charger la ligne) Un seul bouton, son menu entier dans la fenêtre. Ce que
    // GitHub répond, ou pas, ne change que ce qui y est grisé.
    await run('Application : la version de llama.cpp, stable, expérimentale ou la vôtre, dans un seul menu', async () => {
      await js(`document.getElementById('llama-choix').scrollIntoView({ block: 'center' })`);
      return click('#llama-choix');
    }, () =>
      js(`(() => {
        const menu = document.querySelector('.panneau.menu-lignes'), lignes = [...(menu?.querySelectorAll('button') ?? [])], boite = menu?.getBoundingClientRect(),
          montres = [...document.querySelectorAll('#llama-row .settings-row-actions > button')].filter(bouton => bouton.getClientRects().length && bouton.id !== 'llama-go');
        return Boolean(menu) && montres.length === 1 && lignes.map(ligne => ligne.querySelector('.menu-mot').textContent).join('|') === 'Stable|Expérimentale|Choisir le mien…' &&
          lignes.every(ligne => ligne.getAttribute('aria-disabled') !== 'true' || (ligne.dataset.tip || '').length > 8) &&
          boite.left >= 0 && boite.right <= innerWidth && boite.top >= 0 && boite.bottom <= innerHeight &&
          document.getElementById('llama-choix').getAttribute('aria-label').startsWith('Version de llama.cpp') && document.getElementById('llama-sorte').textContent.length > 0;
      })()`), { within: 3000 });
    await run('Application : Échap referme ce menu, sans fermer les Paramètres', async () => {
      // (Sur une ligne grisée, la bulle qui dit sa raison prend le premier Échap : help-tips.mjs.)
      await key('Escape', 'Escape', 27);
      await wait(100);
      if (await js(`Boolean(document.querySelector('.panneau.menu-lignes'))`)) await key('Escape', 'Escape', 27);
      return true;
    }, () =>
      js(`!document.querySelector('.panneau.menu-lignes') && document.getElementById('settings').open === true`), { within: 1500 });
    await run('Application : la bulle de la courbe dit qui tenait la carte', async () => {
      const at = await js(`(() => { document.getElementById('live-card').scrollIntoView({ block: 'center' });
        const box = document.getElementById('live-card').getBoundingClientRect();
        return { x: Math.round(box.left + box.width / 2), y: Math.round(box.top + box.height / 2), shown: box.width > 0 }; })()`);
      // (Without a card NVIDIA its curve is not shown: its bubble is read where it is kept.)
      if (!at.shown) return true;
      await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: at.x - 6, y: at.y - 6 });
      await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: at.x, y: at.y });
      return true;
    }, () =>
      js(`(() => {
        const card = document.getElementById('live-card'), lines = [...document.querySelectorAll('.help-line')].filter(line => line.getClientRects().length);
        return card.dataset.tip === 'Sous la courbe, qui tenait la carte\\nMoodix AI\\nUne création' &&
          card.dataset.tipLines === 'plain who-ai who-creation' &&
          (card.getClientRects().length === 0 || (lines.length === 3 && lines[1].classList.contains('is-who-ai') &&
            lines.every(line => getComputedStyle(line).display === 'block') &&
            getComputedStyle(lines[1], '::before').width === '10px' &&
            getComputedStyle(lines[1], '::before').backgroundColor !== getComputedStyle(lines[2], '::before').backgroundColor));
      })()`), { within: 3000 });
    // (0.6.802) Greyed = its reason said, never mute. Here the LLM does not run: « Démarrer » (0.6.911) in the place of
    // « Arrêter », the version of llama.cpp and « Libérer la mémoire » are in reach; nothing of the group is locked as a
    // whole.
    await run('Application : aucun bouton des moteurs grisé sans sa raison', async () => {
      await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 4, y: 4 });
      return true;
    }, () =>
      js(`(() => {
        const page = document.querySelector('#settings-panel-application .engines-settings'),
          buttons = [...page.querySelectorAll('button'), document.getElementById('memory-free')].filter(button => button.getClientRects().length),
          off = buttons.filter(button => button.disabled || button.getAttribute('aria-disabled') === 'true');
        return document.getElementById('engine-fields').disabled === false && ![...page.querySelectorAll('button')].some(button => /^(?:Démarrer|Arrêter)$/.test(button.textContent)) &&
          off.every(button => !button.disabled && (button.dataset.tip || '').length > 8) &&
          ['llama-choix', 'memory-free'].every(id => document.getElementById(id).getAttribute('aria-disabled') === 'false') &&
          document.getElementById('memory-free').textContent === 'Libérer la mémoire';
      })()`), { within: 3000 });
    const freedBefore = {};
    await run('Application : « Libérer la mémoire » rend la mémoire, rien ne s’écrit ni ne bouge', async () => {
      freedBefore.box = await js(`JSON.stringify(document.getElementById('memory-free').getBoundingClientRect())`);
      freedBefore.page = await js(`document.querySelector('#settings-panel-application .engines-settings').innerText.replace(/[\\d,.]+/g, '0')`);
      await js(`(() => { window.__freeAsked = []; const reach = window.fetch;
        window.fetch = (address, options) => { if (/\\/api\\/memory\\/free/.test(String(address?.url ?? address))) { window.fetch = reach;
          return reach(address, options).then(answer => (answer.clone().json().then(said => window.__freeAsked.push([answer.status, said.freed])), answer)); }
          return reach(address, options); }; return true; })()`);
      return click('#memory-free');
    }, async () =>
      (await js(`(() => {
        const asked = window.__freeAsked ?? [], button = document.getElementById('memory-free');
        return asked.length === 1 && asked[0][0] === 200 && typeof asked[0][1]?.dictation === 'boolean' &&
          button.getAttribute('aria-disabled') === 'false' && document.getElementById('live-status').textContent === 'Mémoire libérée.' &&
          JSON.stringify(button.getBoundingClientRect()) === ${JSON.stringify(freedBefore.box)};
      })()`)) &&
      (await js(`document.querySelector('#settings-panel-application .engines-settings').innerText.replace(/[\\d,.]+/g, '0')`)) === freedBefore.page,
      { within: 8000 });
    // (0.6.802) « Journaux » is a sub-page of Application: opened from the line of llama.cpp, its « ‹ » says
    // « Application » and comes back there, the focus on its button.
    await run('Application : « Journaux », une sous-page de l’onglet, puis « ‹ Application »', async () => {
      if (!(await click('#settings-panel-application [data-settings-page=""] [data-settings-open="journaux"]'))) return false;
      const said = await js(`(() => { const back = document.querySelector('#settings-panel-application [data-settings-page="journaux"] .settings-back');
        return document.getElementById('settings-panel-application').dataset.page + '|' + back.textContent.trim() + '|' + back.getAttribute('aria-label'); })()`);
      if (said !== 'journaux|Application|Revenir à Application') return false;
      return click('#settings-panel-application [data-settings-page="journaux"] [data-settings-back]');
    }, () =>
      js(`document.getElementById('settings-panel-application').dataset.page === '' &&
        document.activeElement?.dataset.settingsOpen === 'journaux' && Boolean(document.activeElement.closest('[data-settings-page=""]'))`), { within: 1500 });
    // (0.6.802) A sub-page opened from another one comes back to it, and says so (it said « ‹ Moodix AI », a page one
    // had not come from). (0.6.824) With the pages of 0.6.791: « Un compte » and « Un serveur à une adresse », opened
    // from « Ajouter un LLM », say « ‹ Ajouter un LLM » and lead back there; « Ajouter un LLM », to its tab.
    let ways = '';
    await run('Paramètres : une sous-page ouverte depuis une autre y revient, et le dit', async () => {
      await js(`document.getElementById('settings-tab-ai').click()`);
      const shown = name => `document.getElementById('settings-panel-ai').dataset.page === '${name}'`,
        said = name => js(`(() => {
          const panel = document.getElementById('settings-panel-ai'),
            back = panel.querySelector('[data-settings-page="${name}"] .settings-back');
          return [panel.dataset.page, back.textContent.trim(), back.getAttribute('aria-label')].join('|');
        })()`),
        seen = [];
      for (const [press, page] of [
        ['#llm-add-open', 'ajout'],
        ['#llm-add-account', 'compte'],
        ['#account-back', 'ajout'],
        ['#add-api', 'adresse'],
        ['#api-back', 'ajout'],
      ]) {
        if (!(await click(press)) || !(await until(() => js(shown(page)), 2500))) return false;
        seen.push(await said(page));
      }
      await click('#settings-panel-ai [data-settings-page="ajout"] [data-settings-back]');
      seen.push(await js(`document.getElementById('settings-panel-ai').dataset.page`));
      ways = seen.join(' > ');
      return true;
    }, async () => {
      const wanted = ['ajout|Moodix AI|Revenir à Moodix AI', 'compte|Ajouter un LLM|Revenir à Ajouter un LLM',
        'ajout|Moodix AI|Revenir à Moodix AI', 'adresse|Ajouter un LLM|Revenir à Ajouter un LLM',
        'ajout|Moodix AI|Revenir à Moodix AI', ''].join(' > ');
      if (ways !== wanted) problems.push([step, 'état', 'les retours des sous-pages : ' + ways]);
      return ways === wanted;
    });
    await run('Paramètres : de retour dans Application', () => js(`(document.getElementById('settings-tab-application').click(), true)`), () =>
      js(`document.getElementById('settings-panel-application').dataset.page === '' && document.getElementById('llama-choix').getClientRects().length > 0`), { within: 1500 });
    // (0.6.731) Échap in a sub-page: back to its tab, as « ‹ », the focus on what had opened it; the settings stay.
    // (A bubble shown at the focus takes the first Échap: help-tips.mjs.)
    await run('Paramètres : Échap dans une sous-page ramène à l’onglet, le focus sur son bouton', async () => {
      if (!(await click('#settings-panel-application [data-settings-page=""] [data-settings-open="journaux"]'))) return false;
      await key('Escape', 'Escape', 27);
      await wait(100);
      if (await js(`document.getElementById('settings-panel-application').dataset.page === 'journaux'`))
        await key('Escape', 'Escape', 27);
      return true;
    }, () =>
      js(`document.getElementById('settings').open &&
        document.getElementById('settings-panel-application').dataset.page === '' &&
        document.activeElement?.dataset.settingsOpen === 'journaux'`), { within: 1500 });
  }
  /**
   * (0.6.664) Génération, the groups of the maquette with the words and bubbles of the application; the two settings
   * that left (« Activer la génération locale », « Demander avant de remplacer un personnage ») gone. (That each one
   * keeps its value is looked at last, settingsKept: a save there changes what the steps after would see.)
   */
  async function settingsGeneration() {
    await run('Création : le Watermark, au bas de la page', () =>
      click('#settings-tab-workflows'), () =>
      js(`(() => {
        const titles = [...document.querySelectorAll('#settings-panel-workflows .watermark-settings > h3')].map(h => h.textContent),
          marks = [...document.querySelectorAll('#watermark-choices > [role="radio"]')];
        // (21/12) « Ce que Moodix AI lance seul » est parti dans les Autorisations de Moodix AI.
        // (22/12) L'enrichissement et le regard après chaque création ne sont plus des réglages.
        return titles.join('|') === 'Watermark des films exportés' &&
          !document.getElementById('generation-auto') && !document.getElementById('generation-cloud') &&
          !document.getElementById('generation-enabled') && !document.getElementById('generation-confirm-replace') &&
          marks.length === 3 && marks.filter(mark => mark.getAttribute('aria-checked') === 'true').length === 1;
      })()`), { within: 2500 });
    // (22/12) Trois images, leur nom dessous (maquette) : chacune avec sa marque posée, celle choisie cernée ; un clic la
    // choisit, et elle est gardée. The page still shows whole (FRAME_PAGES looks at it at four sizes, before).
    let markBefore = '';
    const { token: key801 } = await (await fetch(app.url + '/api/bootstrap?brief=1')).json(),
      markKept = async () =>
        (await (await fetch(app.url + '/api/bootstrap', { headers: { Authorization: 'Bearer ' + key801 } })).json())
          .preferences?.watermark;
    const markPick = id => `document.querySelector('#watermark-choices > [data-watermark="${id}"]')`;
    await run('Création : les trois images du Watermark ; un clic en choisit une, elle est gardée', async () => {
      await js(`(() => { document.getElementById('watermark-choices').scrollIntoView({ block: 'end' }); return true; })()`);
      markBefore = await js(`document.querySelector('#watermark-choices > [aria-checked="true"]').dataset.watermark`);
      return click(`#watermark-choices > [data-watermark="${markBefore === 'eclipse-nom' ? 'eclipse' : 'eclipse-nom'}"]`);
    }, async () => {
      const chosen = await js(`(() => {
        const choices = [...document.querySelectorAll('#watermark-choices > button.watermark-choice')],
          card = document.getElementById('watermark-choices').closest('.settings-card').getBoundingClientRect(),
          boxes = choices.map(choice => choice.getBoundingClientRect()),
          frames = choices.map(choice => choice.querySelector('.watermark-frame').getBoundingClientRect());
        return choices.map(choice => choice.dataset.watermark + ' ' + choice.textContent).join('|') === 'aucun Aucun|eclipse L’Éclipse|eclipse-nom L’Éclipse et le nom' &&
          // One beside the other, in the card, as far from its left as from its right; pictures of the same size.
          boxes.every(box => box.top >= card.top && box.bottom <= card.bottom + 0.5) && Math.abs((boxes[0].left - card.left) - (card.right - boxes[2].right)) < 1 &&
          boxes[0].right <= boxes[1].left && boxes[1].right <= boxes[2].left &&
          frames.every(frame => frame.height >= 60 && Math.abs(frame.width - frames[0].width) < 0.5) &&
          // Its watermark on each (none on « Aucun »), drawn, in the bottom right corner of its picture.
          choices.map(choice => choice.querySelectorAll('img.watermark-mark').length).join('') === '011' &&
          choices.slice(1).every((choice, at) => { const mark = choice.querySelector('img').getBoundingClientRect(), frame = frames[at + 1];
            return choice.querySelector('img').naturalWidth > 0 && mark.width > 3 && mark.right <= frame.right && mark.bottom <= frame.bottom &&
              mark.left > frame.left + frame.width / 2 && mark.top > frame.top + frame.height / 2; }) &&
          document.getElementById('settings').open ? document.querySelector('#watermark-choices > [aria-checked="true"]').dataset.watermark : '';
      })()`);
      return Boolean(chosen) && chosen !== markBefore && (await markKept()) === chosen;
    }, { within: 4000 });
    await run('Création : le Watermark remis comme avant', () => js(`(() => { ${markPick(markBefore)}.click(); return true; })()`), async () =>
      (await js(`${markPick(markBefore)}.getAttribute('aria-checked')`)) === 'true' && (await markKept()) === markBefore, { within: 4000 });
  }
  /**
   * (0.6.664) Each setting keeps its value. (0.6.800) The settings save themselves: no « Enregistrer », no « Annuler »,
   * no question when they close. One setting of each kind (a choice, a slider, a text) is changed without any
   * button and read back after the page is loaded again; a field still in hand when the settings close is kept, and
   * nothing is asked; a save refused is said and its setting comes back. Then everything is put back, for the steps
   * after it.
   */
  async function settingsKept() {
    const field = `document.getElementById('generation-models-dir')`,
      dose = `document.getElementById('room-dose')`,
      text = `document.getElementById('global-instructions')`,
      mark = `document.querySelector('#watermark-choices > [aria-checked="true"]')?.dataset.watermark`,
      // Le grain : l'interrupteur.
      GRAIN = `(() => { document.getElementById('room-grain').click(); return true; })()`,
      // What the settings say at their top ('' : nothing).
      SAID = `(() => { const said = document.getElementById('config-error'); return said.hidden ? '' : said.textContent; })()`,
      WORDS = 'Réponds en une phrase.';
    const { token } = await (await fetch(app.url + '/api/bootstrap?brief=1')).json(),
      server = async route =>
        (await fetch(app.url + '/api/' + route, { headers: { Authorization: 'Bearer ' + token } })).json(),
      instructions = async () => (await server('bootstrap')).instructions || '';
    /** The settings open on `tab`, read (their fields are locked while they load). */
    const open = async tab => {
      if (!(await js(`document.getElementById('settings').open`)) && !(await click('#settings-open'))) return false;
      if ((await until(dialog('settings'), 3000)) !== true) return false;
      await click('#settings-tab-' + tab);
      return (await until(() => js(`!${field}.disabled && !${text}.disabled`), 8000)) === true;
    };
    /** The page loaded again, the settings open on `tab`: what they show is what Moodix kept. */
    const again = async tab => {
      await send('Page.reload').then(() => wait(300));
      // Until the page is ready: the conversation it takes back closes the settings opened before it came.
      const ready = `document.documentElement.dataset.ready === 'true' && !document.querySelector('dialog[open]') &&
        !document.querySelector('moodix-scene')`;
      if ((await until(() => js(ready).catch(() => false), 15000)) !== true) return false;
      await wait(300);
      return open(tab);
    };
    const before = {};
    await run('Paramètres : ni « Enregistrer », ni « Annuler », ni question ; la page prend la place du pied', () => open('workflows'), () =>
      js(`(() => {
        const frame = document.getElementById('settings').getBoundingClientRect(),
          body = document.getElementById('settings-body').getBoundingClientRect(),
          feet = [...document.querySelectorAll('#settings-form .settings-footer')].filter(foot => foot.getClientRects().length);
        return ['save-config', 'settings-cancel', 'settings-unsaved', 'settings-keep', 'settings-discard', 'save-llm', 'cancel-llm']
            .every(id => !document.getElementById(id)) && feet.length === 0 &&
          ![...document.querySelectorAll('#settings-form button')].some(button =>
            button.getClientRects().length && /^(Enregistrer|Annuler)$/.test(button.textContent.trim())) &&
          Math.abs(body.bottom - frame.bottom) <= 2;
      })()`), { within: 2500 });
    await run('Création : un choix (le Watermark) est gardé sans bouton', async () => {
      before.mark = await js(mark);
      // (What the settings said before it: an engine of the chat that did not start, said there, is not a refusal.)
      before.said = await js(SAID);
      return js(`(() => { const other = document.querySelector('#watermark-choices > [aria-checked="false"]'); other.click(); return true; })()`);
    }, async () => {
      const chosen = await js(mark);
      return chosen !== before.mark && (await server('bootstrap')).preferences?.watermark === chosen &&
        (await js(`document.getElementById('settings').open`)) && (await js(SAID)) === before.said;
    }, { within: 6000 });
    await run('Interface : un curseur (la dose du grain) n’enregistre rien en bougeant, et se garde une fois lâché', async () => {
      await click('#settings-tab-interface');
      // (Without grain its dose is out of reach: « Oui » first.)
      before.grainless = await js(`${dose}.disabled`);
      if (before.grainless) await js(GRAIN);
      await until(() => js(`!${dose}.disabled`), 3000);
      before.dose = Number(await js(`${dose}.value`));
      before.kept = JSON.stringify((await server('bootstrap')).preferences);
      const next = before.dose >= 50 ? before.dose - 15 : before.dose + 15;
      await js(`(() => { ${dose}.value = '${next}'; ${dose}.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
      await wait(500);
      // While it moves: the page follows, Moodix keeps nothing yet.
      before.moving = JSON.stringify((await server('bootstrap')).preferences) === before.kept;
      before.next = next;
      return js(`(() => { ${dose}.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`);
    }, async () => before.moving && JSON.stringify((await server('bootstrap')).preferences) !== before.kept &&
      (await js(`Number(${dose}.value) === ${before.next}`)), { within: 4000 });
    await run('Moodix AI : un texte tapé n’enregistre rien à chaque touche, et se garde en quittant son champ', async () => {
      before.words = await instructions();
      await click('#settings-tab-ai');
      // (The consignes are a line of Moodix AI, behind their button.)
      await js(`(() => { ${text}.closest('[data-settings-page]')?.dataset.settingsPage &&
        document.querySelector('#settings-panel-ai [data-settings-open="' + ${text}.closest('[data-settings-page]').dataset.settingsPage + '"]')?.click(); return true; })()`);
      await until(() => js(`${text}.getClientRects().length > 0`), 2000);
      await js(`(() => { ${text}.focus(); ${text}.select(); return true; })()`);
      await send('Input.insertText', { text: WORDS });
      await wait(500);
      before.typing = (await instructions()) === before.words;
      return js(`(() => { ${text}.blur(); return true; })()`);
    }, async () => before.typing && (await instructions()) === WORDS, { within: 4000 });
    await run('Paramètres : rechargée, la page retrouve le choix, le curseur et le texte', () => again('workflows'), async () =>
      (await js(`${mark} !== ${JSON.stringify(before.mark)} &&
        Number(${dose}.value) === ${before.next} && ${text}.value === ${JSON.stringify(WORDS)}`)), { within: 4000 });
    await run('Paramètres : Échap ferme sans rien demander, le champ encore en main est gardé', async () => {
      await click('#settings-tab-ai');
      await js(`(() => { ${text}.closest('[data-settings-page]')?.dataset.settingsPage &&
        document.querySelector('#settings-panel-ai [data-settings-open="' + ${text}.closest('[data-settings-page]').dataset.settingsPage + '"]')?.click(); return true; })()`);
      await until(() => js(`${text}.getClientRects().length > 0`), 2000);
      await js(`(() => { ${text}.focus(); ${text}.select(); return true; })()`);
      await send('Input.insertText', { text: before.words });
      // (A sub-page takes the first Échap: back to its tab; the next one closes the settings.)
      for (let pressed = 0; pressed < 3 && (await js(`document.getElementById('settings').open`)); pressed++) {
        await key('Escape', 'Escape', 27);
        await wait(150);
        if (await js(`Boolean(document.querySelector('dialog[open]:not(#settings)'))`)) return false;
      }
      return true;
    }, async () => (await noDialog()) && (await instructions()) === before.words, { within: 4000 });
    await run('Paramètres : la roue referme sans rien demander', async () => {
      if (!(await open('workflows'))) return false;
      return click('#settings-open');
    }, noDialog, { within: 2500 });
    await run('Paramètres : un onglet de la barre referme sans rien demander', async () => {
      if (!(await open('workflows'))) return false;
      return click('.onglet.ouvert > .onglet-corps');
    }, noDialog, { within: 2500 });
    await run('Paramètres : un enregistrement refusé est dit, et le réglage revient', async () => {
      if (!(await open('workflows'))) return false;
      // The next save of the settings is refused, as a disk that cannot be written would refuse it.
      await js(`(() => { const reach = window.fetch;
        window.fetch = (address, options) => /\\/api\\/settings(\\?|$)/.test(String(address?.url ?? address))
          ? (window.fetch = reach, Promise.resolve(new Response(JSON.stringify({ error: 'Écriture impossible (vérification).' }),
              { status: 500, headers: { 'Content-Type': 'application/json' } })))
          : reach(address, options);
        return true; })()`);
      // The consignes of Moodix AI, typed then left.
      await click('#settings-tab-ai');
      await js(`(() => { document.querySelector('#settings-panel-ai [data-settings-open="' +
        ${text}.closest('[data-settings-page]').dataset.settingsPage + '"]')?.click(); return true; })()`);
      await until(() => js(`${text}.getClientRects().length > 0`), 2000);
      await js(`(() => { ${text}.focus(); ${text}.select(); return true; })()`);
      await send('Input.insertText', { text: WORDS });
      return js(`(() => { ${text}.blur(); return true; })()`);
    }, async () => (await instructions()) === before.words && (await js(`(() => {
        const said = document.getElementById('config-error'), body = document.getElementById('settings-body');
        return ${text}.value === ${JSON.stringify(before.words)} && !said.hidden && said.getClientRects().length > 0 &&
          said.textContent === 'Écriture impossible (vérification).' && document.getElementById('settings').open &&
          said.getBoundingClientRect().top >= body.getBoundingClientRect().top - 1 &&
          said.getBoundingClientRect().bottom <= body.getBoundingClientRect().bottom + 1;
      })()`)), { within: 4000, allowed: /settings/ });
    await run('Paramètres : remis comme avant, et retrouvés ainsi après un rechargement', async () => {
      await js(`(() => { document.querySelector('#watermark-choices > [data-watermark="${before.mark}"]').click(); return true; })()`);
      await js(`(() => { ${dose}.value = '${before.dose}'; ${dose}.dispatchEvent(new Event('input', { bubbles: true }));
        ${dose}.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`);
      if (before.grainless) await js(GRAIN);
      await until(async () => (await server('bootstrap')).preferences?.watermark === before.mark, 4000);
      await wait(400);
      return again('workflows');
    }, async () => (await js(`${mark} === ${JSON.stringify(before.mark)} &&
        Number(${dose}.value) === ${before.dose} && ${text}.value === ${JSON.stringify(before.words)}`)) &&
      (await js(SAID)) === before.said, { within: 4000 });
    await key('Escape', 'Escape', 27);
  }
  /**
   * (0.6.653-0.6.655) Interface, as the maquette (« parfait »): six rooms, each a small screen of Moodix in its own
   * colours; the scenes of the light, the sources faded with Irisée and out of reach; the live preview of the grain,
   * with the grain layer of the page on it; « Rétablir les réglages par défaut » beside the title. The colours of the
   * settings follow the room (Lavande and Salle). (0.6.800) Each choice is kept at once: « Rétablir les réglages par
   * défaut » puts the room back as it was at the start, which the steps after it expect.
   */
  async function settingsInterface() {
    await run('Interface : le fond en scènes, les six teintes, le grain en lignes', () =>
      click('#settings-tab-interface'), () =>
      js(`(() => {
        const screens = [...document.querySelectorAll('#room-choices > .room-screen[role="radio"]')],
          colours = new Set(screens.map(screen => getComputedStyle(screen.querySelector('.room-mini')).backgroundColor)),
          scenes = document.querySelectorAll('#room-lighting > .light-choice .light-scene'),
          sources = [...document.querySelectorAll('#room-light > button')],
          grain = document.getElementById('room-grain'),
          reset = document.getElementById('room-reset');
        return screens.length === 6 && colours.size === 6 && screens.filter(screen => screen.getAttribute('aria-checked') === 'true').length === 1 &&
          scenes.length === 4 && sources.length === 3 && grain.getAttribute('role') === 'switch' &&
          reset.closest('.settings-page-head') && !document.getElementById('watermark-choices').closest('#settings-panel-interface');
      })()`), { within: 2500 });
    await run('Interface : Irisée estompe les sources, hors d’atteinte', () =>
      js(`(() => { document.querySelectorAll('#room-lighting > .light-choice')[2].click(); return true; })()`), () =>
      js(`document.documentElement.dataset.lighting === 'irisee' &&
        [...document.querySelectorAll('#room-light > button')].every(button => button.getAttribute('aria-disabled') === 'true' && button.dataset.tip.includes('Dernière prise'))`), { within: 1500 });
    const card = `getComputedStyle(document.querySelector('#room-choices .room-mini')).backgroundColor`;
    let salle = '';
    await run('Interface : Lavande, et les Paramètres prennent ses couleurs', async () => {
      salle = await js(card);
      return js(`(() => { document.querySelector('#room-choices > [data-room="lavande"]').click(); return true; })()`);
    }, async () =>
      (await js(`document.documentElement.dataset.room === 'lavande' &&
        document.querySelector('#room-choices > [data-room="lavande"]').getAttribute('aria-checked') === 'true'`)) &&
      (await js(`document.documentElement.dataset.room === 'lavande'`)), { within: 1500 });
    await run('Interface : « Réglages d’origine », la Salle et l’essence', () =>
      click('#room-reset'), () =>
      js(`document.documentElement.dataset.room === 'salle' && document.documentElement.dataset.lighting === 'essence' &&
        [...document.querySelectorAll('#room-light > button')].every(button => button.getAttribute('aria-disabled') === 'true')`), { within: 1500 });
  }
  /**
   * (0.6.452) The microphone of the dictation in the Studio, with the tools of the shipped workflows (without them,
   * this copy shows no prompt): at the left of the wand, never in its place (« dictée ne remplace pas la baguette
   * magique »), greyed without the model of the dictation; alone in Son, which has no wand. Then its model simulated:
   * its strip in the corner of the prompt, « Générer » and the wand waiting for its words, which come after what was
   * typed. Leaves the Studio in Image, its prompt empty, and the tools given as before.
   */
  async function studioDictation() {
    const mic = '#studio-view .studio-prompt-field .dictation-mic.in-studio',
      studio = { urlPattern: '*/api/studio', requestStage: 'Request' };
    await run('Dictée : le micro du Studio, à gauche de la baguette', () => click('#studio-kinds .kind-tab[aria-label="Image"]'), () =>
      js(`(() => {
        const row = document.querySelector('#studio-view .studio-prompt-field.has-enrich .studio-prompt-foot > .studio-enrich'), mic = row?.firstElementChild, wand = row?.lastElementChild;
        if (!mic?.matches('.dictation-mic.in-studio') || !wand?.matches('.studio-enrich-go')) return false;
        const a = mic.getBoundingClientRect(), b = wand.getBoundingClientRect();
        // Au pied du prompt, à la taille de la baguette.
        return Math.round(a.width) === Math.round(b.width) && Math.round(a.height) === Math.round(b.height) && a.width >= 28 && ${beside('a', 'b')} && mic.getAttribute('aria-disabled') === 'true' && (mic.dataset.tip || mic.title) === ${said(UNAVAILABLE)};
      })()`), { within: 2000 });
    await run('Dictée et amélioration du prompt dans Son', () => click('#studio-kinds .kind-tab[aria-label="Son"]'), () =>
      js(`(() => {
        const field = document.querySelector('#studio-view .studio-prompt-field'), row = field?.querySelector('.studio-prompt-foot > .studio-enrich');
        return Boolean(field?.classList.contains('has-enrich') && row?.children.length === 2 && row.firstElementChild.matches('.dictation-mic.in-studio') && row.lastElementChild.matches('.studio-enrich-go'));
      })()`), { within: 2000 });
    dictationSaid = 'il répare son filet sur le port.';
    const posted = dictationPosted.length;
    await send('Fetch.enable', { patterns: [studio, { urlPattern: '*/api/dictation*', requestStage: 'Request' }] });
    // (0.6.455) A beep of the browser's microphone heard first (a bar raised), as in the chat: it comes every half
    // second, and the half second listened to could end just before it (« Le micro n'a rien entendu »).
    await run(
      'Dictée (Studio) : sa bande au-dessus du pied du prompt, Créer et la baguette attendent',
      async () => {
        if (!(await click('#studio-kinds .kind-tab[aria-label="Image"]'))) return false;
        if ((await until(() => js(`Boolean(document.querySelector(${said(mic)})?.getClientRects().length)`), 2000)) !== true) return false;
        await js(`(() => { const prompt = document.getElementById('studio-prompt'); prompt.focus(); prompt.value = 'Un vieux pêcheur, '; prompt.dispatchEvent(new Event('input', { bubbles: true })); prompt.setSelectionRange(prompt.value.length, prompt.value.length); return true; })()`);
        await wait(200);
        return tap(mic);
      },
      () =>
        js(`(() => {
          const field = document.querySelector('#studio-view .studio-prompt-field.is-dictating'), strip = field?.querySelector(':scope > .dictee.dans-studio'), corner = field?.querySelector('.studio-prompt-foot > .studio-enrich'),
            wand = corner?.querySelector('.studio-enrich-go'), mic = corner?.querySelector('.dictation-mic'), go = document.querySelector('#studio-view .studio-go');
          if (!strip?.getClientRects().length || !wand || !mic || !go) return false;
          const a = strip.getBoundingClientRect(), b = corner.getBoundingClientRect(), box = field.getBoundingClientRect();
          // (0.6.600) Over the foot of the prompt, at its left: the micro and the wand under it, « Créer » at the right.
          return ${voiceHigh}(strip.querySelector('.vif.voix')) > 6 && a.bottom <= b.top + 1 && a.left >= box.left && a.right <= box.right && wand.disabled && (wand.dataset.tip || wand.title) === ${said(DICTATING)} &&
            go.disabled && (go.dataset.tip || go.title) === ${said(DICTATING)} && mic.classList.contains('is-listening') && document.getElementById('studio-prompt').placeholder === ${said(LISTEN_PLACEHOLDER)};
        })()`),
      { within: 4000 },
    );
    await run(
      'Dictée (Studio) : ses mots à la suite du prompt',
      async () => {
        // (Some moments of sound, as in the chat.)
        await pause(500);
        return tap(mic);
      },
      async () =>
        dictationPosted.length === posted + 1 &&
        (await js(`(() => {
          const prompt = document.getElementById('studio-prompt'), wand = document.querySelector('#studio-view .studio-enrich-go'), go = document.querySelector('#studio-view .studio-go');
          return prompt.value === ${said('Un vieux pêcheur, il répare son filet sur le port.')} && prompt.placeholder !== ${said(LISTEN_PLACEHOLDER)} &&
            !document.querySelector('#studio-view .dictee, #studio-view .is-dictating') && (wand.dataset.tip || wand.title) !== ${said(DICTATING)} && (go.dataset.tip || go.title) !== ${said(DICTATING)};
        })()`)),
      { within: 4000 },
    );
    await emptied('#studio-prompt');
    await send('Fetch.enable', { patterns: [studio] });
    dictationSaid = null;
  }

  await send('Runtime.enable');
  await send('Log.enable');
  await send('Page.enable');
  await send('Network.enable');
  if (RULES) {
    await send('DOM.enable');
    await send('CSS.enable');
    await send('CSS.startRuleUsageTracking');
  }
  // (0.6.877) Whether the page is at rest (wait, above), asked of the page itself: `__resting(left, rest)` says what is
  // still under way (a word), or '' when nothing is. Its timers are counted by their due time (one due after the end
  // of the wait would not have run during it either); an animation that never ends is not waited for.
  await send('Page.addScriptToEvaluateOnNewDocument', { source: RESTING + (TIMES ? '; window.__restingDetail = true;' : '') });
  // Any video of the page given the browser's controls, even for an instant (0.6.97: the player of
  // a take everywhere, take-player.mjs), from the first line of the page to the last step.
  await send('Page.addScriptToEvaluateOnNewDocument', {
    source: `window.__browserControls = [];
      new MutationObserver(changes => {
        for (const change of changes)
          for (const item of [change.target, ...change.addedNodes])
            for (const video of item.querySelectorAll ? [item, ...item.querySelectorAll('video')] : [])
              if (video.localName === 'video' && video.hasAttribute('controls'))
                window.__browserControls.push((video.getAttribute('aria-label') || video.parentElement?.className || 'vidéo') + '');
      }).observe(document, { subtree: true, childList: true, attributes: true, attributeFilter: ['controls'] });` +
      (PERF
        ? `
      window.__perf = { tasks: [], worst: 0, frames: 0, last: 0 };
      new PerformanceObserver(list => {
        for (const entry of list.getEntries()) window.__perf.tasks.push(Math.round(entry.duration));
      }).observe({ entryTypes: ['longtask'] });
      requestAnimationFrame(function frame(now) {
        const perf = window.__perf;
        if (perf.last) perf.worst = Math.max(perf.worst, now - perf.last);
        perf.last = now;
        perf.frames++;
        requestAnimationFrame(frame);
      });
      window.__perfTake = () => {
        const perf = window.__perf,
          taken = { tasks: perf.tasks.splice(0), worst: Math.round(perf.worst), frames: perf.frames };
        perf.worst = 0;
        perf.frames = 0;
        return taken;
      };`
        : ''),
  });
  // (0.6.480) Never a model downloaded by the check: « Télécharger » stands in the place of « Générer » for the models
  // this empty copy lacks, and pressed, it fetches gigabytes. Refused in the page, and said: a step that asks it fails.
  await send('Page.addScriptToEvaluateOnNewDocument', {
    source: `{
      const reach = window.fetch.bind(window);
      window.fetch = (address, options) => {
        if (!/\\/api\\/downloads\\/start(\\?|$)/.test(String(address?.url ?? address))) return reach(address, options);
        console.error('Vérification : un téléchargement de modèle a été demandé, et refusé.');
        return Promise.reject(new TypeError('Aucun téléchargement pendant la vérification.'));
      };
    }`,
  });
  // (Léo le 20/12) The column of the filters of the Archives is folded at first (library.mjs, setupFiltersFold): the
  // steps that use its filters find it unfolded, as someone who unfolded it once (kept by the browser); its fold has its
  // own steps (« Archives : les filtres se replient… »).
  await send('Page.addScriptToEvaluateOnNewDocument', {
    source: `try {
      if (localStorage.getItem('moodix.archives.filtres') === null) localStorage.setItem('moodix.archives.filtres', 'ouverts');
    } catch {}`,
  });
  if (PERF) await send('Performance.enable');
  await size(1280);
  await send('Page.navigate', { url: app.url + '/' });
  await wait(2500);
  // (23/12) The parts, at the same time in as many browsers (check-ui-parts.mjs): each starts here, on a page just opened.
  // A step goes in the block of its part; what it needs of the steps of another, its part gives it.
  if (part(1)) {
  // At launch, with no conversation yet: a new conversation (0.5.123: no home page any more).
  await run('lancement', () => true, view('chat'));
  await run('chat', () => click('#chat-open'), view('chat'));
  // (0.6.595) The welcome: examples written over the box, letter by letter (never in it), an icon under it.
  await run('exemples de l’accueil', () => wait(800), () =>
    js(`(() => {
      const layer = document.getElementById('prompt-example'), prompt = document.getElementById('prompt');
      return !layer.hidden && document.getElementById('prompt-example-text').textContent.length > 0 && prompt.value === '' &&
        prompt.placeholder === '' && !document.getElementById('prompt-icon').hidden && document.querySelector('#prompt-icon > *') !== null &&
        // Écrit exactement à la place de vos mots : le même coin, la même lettre, les mêmes lignes.
        ['left', 'top', 'right'].every(side => Math.abs(layer.getBoundingClientRect()[side] - prompt.getBoundingClientRect()[side]) <= 1) &&
        ['fontSize', 'lineHeight', 'fontFamily', 'fontWeight'].every(name => getComputedStyle(layer)[name] === getComputedStyle(prompt)[name]);
    })()`), { within: 3000 });
  // One pill for the model and its reflection (20/12, maquette « Moodix 2 », MdModelMenu): its window over it, a list
  // that scrolls in its block (« Sur cet ordinateur » among its sections), the search at its top, the four levels of the
  // local model at its foot.
  await run('menu du modèle', () => click('#model-choice'), () =>
    js(`(() => {
      const menu = document.getElementById('model-choice-menu'), pill = document.getElementById('model-choice'),
        list = menu.querySelector('.model-menu-list'), box = menu.getBoundingClientRect();
      return !menu.hidden && Boolean(list) && [...menu.querySelectorAll('.model-menu-heading')].some(item => item.textContent === 'Sur cet ordinateur') &&
        menu.querySelector('.model-menu-filter')?.getBoundingClientRect().bottom <= list.getBoundingClientRect().top &&
        menu.querySelectorAll('.model-menu-foot .model-menu-level').length === 4 &&
        box.bottom <= pill.getBoundingClientRect().top && box.top >= 0 && box.right <= innerWidth &&
        getComputedStyle(list).overflowY === 'auto' && document.getElementById('model-choice-text').textContent.length > 0;
    })()`), { soon: true });
  // (Léo le 20/12) A level chosen by a click leaves the window open, the level marked; a click beside it closes it.
  const levelShown = (label, on) =>
    js(`!document.getElementById('model-choice-menu').hidden &&
      document.getElementById('effort-choice-text').textContent === ${JSON.stringify(label)} &&
      document.querySelector('#model-choice-menu [data-key="thinking:${on}"]')?.getAttribute('aria-checked') === 'true'`);
  await run('réflexion Instant', () => tap('#model-choice-menu [data-key="thinking:false"]'), () => levelShown('Instant', false), { soon: true });
  await run('réflexion Medium', () => tap('#model-choice-menu [data-key="thinking:medium"]'), () => levelShown('Medium', 'medium'), { soon: true });
  await run('réflexion High', () => tap('#model-choice-menu [data-key="thinking:true"]'), () => levelShown('High', true), { soon: true });
  // (21/12) Beside: the empty bar of the tabs (the button of the Chat is hidden in the Chat).
  await run('menu du modèle fermé par un clic à côté', () => tap('#window-bar .onglets'), () =>
    js(`document.getElementById('model-choice-menu').hidden && document.getElementById('effort-choice-text').textContent === 'High'`), { soon: true });
  // (23/12) Les niveaux d'un modèle en ligne, de zéro à neuf : un menu à part, le vrai code et les vraies feuilles, des
  // réponses données ici. Aucun mot coupé ni sur deux lignes, le même blanc de part et d'autre, deux rangées au plus
  // quand la fenêtre est trop étroite, ← → d'un niveau à l'autre.
  const NIVEAUX = `(async combien => {
    const { setupModelChoice } = await import('/model-choice.mjs');
    const node = (tag, className = '', text) => { const e = document.createElement(tag); e.className = className; if (text !== undefined) e.textContent = text; return e; };
    const efforts = ['low', 'medium', 'high', 'xhigh', 'max', 'ultra', 'persistent', 'turbo', 'deepest'].slice(0, combien);
    const parts = { 'model-choice': node('button'), 'model-choice-text': node('span'), 'effort-choice-text': node('span'), 'model-choice-menu': node('div', 'panneau model-menu') };
    parts['model-choice-menu'].hidden = true;
    document.querySelector('.composer-options').append(parts['model-choice'], parts['model-choice-menu']);
    const connection = { id: 'essai', name: 'Essai', model: 'm' }, said = { remote: { connections: [connection] }, models: { models: [] },
      'remote/options': { options: { model: 'm', effort: efforts[1] ?? '', efforts, models: [{ id: 'm', name: 'Un modèle' }] } } };
    const menu = setupModelChoice({ $: id => parts[id], node, api: async route => new Response(JSON.stringify(said[route] ?? {})),
      getStatus: () => ({ remote: { id: 'essai', name: 'Essai', model: 'm', effort: efforts[1] ?? '' }, busy: false }), getThinking: () => true, setThinking: () => {} });
    await new Promise(suite => setTimeout(suite, 50));
    parts['model-choice'].onclick();
    await new Promise(suite => setTimeout(suite, 150));
    const root = parts['model-choice-menu'], wrong = [], box = root.getBoundingClientRect(), levels = [...root.querySelectorAll('.model-menu-level')];
    if (levels.length !== combien) wrong.push('niveaux ' + levels.length);
    if (box.left < 0 || box.top < 0 || box.right > innerWidth || box.bottom > innerHeight) wrong.push('le panneau sort de la fenêtre');
    const rangees = new Set(levels.map(level => Math.round(level.getBoundingClientRect().top)));
    if (rangees.size > 2) wrong.push(rangees.size + ' rangées');
    const blancs = levels.map(level => {
      const range = document.createRange(); range.selectNodeContents(level);
      const lines = [...range.getClientRects()], at = level.getBoundingClientRect();
      if (lines.length !== 1) wrong.push(level.textContent + ' sur ' + lines.length + ' lignes');
      const gauche = lines[0].left - at.left, droite = at.right - lines[0].right;
      if (gauche < 8 || droite < 8 || at.left < box.left || at.right > box.right) wrong.push(level.textContent + ' à l’étroit (' + Math.round(gauche) + ', ' + Math.round(droite) + ')');
      return gauche;
    });
    if (rangees.size === 1 && Math.max(...blancs) - Math.min(...blancs) > 1) wrong.push('des blancs inégaux');
    if (levels.some(level => level.textContent[0] !== level.textContent[0].toUpperCase())) wrong.push('une minuscule');
    if (combien > 1) {
      const press = key => document.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
      levels[0].focus(); press('ArrowRight');
      if (document.activeElement !== levels[1]) wrong.push('→ ne passe pas au suivant');
      press('ArrowLeft'); press('ArrowLeft');
      if (document.activeElement !== levels.at(-1)) wrong.push('← ne revient pas au dernier');
    }
    menu.close();
    parts['model-choice'].remove(); root.remove();
    return wrong.join(' ; ');
  })`;
  for (const [largeur, combien] of [[1280, 0], [1280, 1], [1280, 3], [1280, 5], [1280, 7], [1280, 9], [420, 5], [420, 7], [420, 9]]) {
    await size(largeur);
    await run(`menu du modèle : ${combien} niveaux, fenêtre de ${largeur} px`, async () => true, async () => {
      const wrong = await js(`${NIVEAUX}(${combien})`);
      if (wrong) problems.push([step, 'état', wrong]);
      return !wrong;
    });
  }
  await size(1280);
  // (23/12) « Toujours autorisé » : cinq lignes à la vue, les autres en défilant dans la liste seule ; une ligne retirée
  // ne la fait pas sauter, le clavier les atteint toutes et reste sur la place de celle qu'il retire.
  await run('Dossier : douze accords, cinq à la vue, une croix pressée sans saut', async () => true, async () => {
    const wrong = await js(`(async () => {
      const { setupWorkspace } = await import('/workspace.mjs');
      let retenus = Array.from({ length: 12 }, (_, i) => ({ genre: 'commande', commande: 'essai ' + (i + 1) }));
      const parts = { 'workspace-choice': document.createElement('button'), 'workspace-choice-text': document.createElement('span') };
      document.querySelector('.composer-options').append(parts['workspace-choice']);
      const workspace = setupWorkspace({ $: id => parts[id], getProject: () => 'essai', api: async (route, body) => {
        if (route === 'agent/accords/forget') retenus = retenus.filter(un => un.commande !== body.commande);
        return new Response(JSON.stringify({ agent: true, workspace: { name: 'essai', path: 'C:/essai', exists: true }, retenus, avertis: [] }));
      } });
      await workspace.lire();
      const attendre = () => new Promise(suite => setTimeout(suite, 250)), wrong = [];
      parts['workspace-choice'].onclick();
      await attendre();
      const liste = () => document.querySelector('.menu-dossier:popover-open .menu-dossier-accords'),
        lignes = () => [...liste().children],
        vues = () => { const b = liste().getBoundingClientRect(); return lignes().filter(l => { const r = l.getBoundingClientRect(); return r.top >= b.top - 1 && r.bottom <= b.bottom + 1; }); };
      if (vues().length !== 5) wrong.push(vues().length + ' lignes à la vue');
      if (!liste().hasAttribute('data-more') || getComputedStyle(liste()).maskImage === 'none') wrong.push('rien ne dit qu’il en reste');
      for (const croix of liste().querySelectorAll('button')) { croix.focus(); if (!vues().includes(croix.parentElement)) { wrong.push('le clavier n’amène pas ' + croix.parentElement.textContent); break; } }
      await attendre();
      if (liste().hasAttribute('data-more')) wrong.push('au bout, la liste se fond encore');
      liste().scrollTop = 102;
      const haut = document.querySelector('.menu-dossier').getBoundingClientRect().top, croix = liste().querySelectorAll('button')[4];
      croix.focus({ preventScroll: true }); croix.click();
      await attendre();
      if (lignes().length !== 11) wrong.push('la ligne reste');
      if (liste().scrollTop !== 102) wrong.push('la liste saute à ' + liste().scrollTop);
      if (Math.abs(document.querySelector('.menu-dossier').getBoundingClientRect().top - haut) > 1) wrong.push('le panneau bouge');
      if (document.activeElement !== liste().querySelectorAll('button')[4]) wrong.push('le clavier est parti');
      workspace.fermer();
      parts['workspace-choice'].remove(); document.querySelector('.menu-dossier')?.remove();
      return wrong.join(' ; ');
    })()`);
    if (wrong) problems.push([step, 'état', wrong]);
    return !wrong;
  });
  // (23/12) Le survol de « Choisir un dossier » suit les coins du panneau, la bulle ouverte ou non (elle entre dans le
  // panneau : le bouton n'en est alors plus le dernier enfant), et s'arrête droit sur les accords quand il y en a.
  for (const combien of [0, 2]) {
    await run(`Dossier : « Choisir un dossier » ne dépasse d’aucun coin, sa bulle ouverte (${combien} accords)`, async () => true, async () => {
      const centre = await js(`(async () => {
        const { setupWorkspace } = await import('/workspace.mjs');
        const retenus = Array.from({ length: ${combien} }, (_, i) => ({ genre: 'commande', commande: 'essai ' + (i + 1) }));
        const parts = { 'workspace-choice': document.createElement('button'), 'workspace-choice-text': document.createElement('span') };
        parts['workspace-choice'].id = 'essai-dossier';
        document.querySelector('.composer-options').append(parts['workspace-choice']);
        const workspace = setupWorkspace({ $: id => parts[id], getProject: () => 'essai',
          api: async () => new Response(JSON.stringify({ agent: true, workspace: null, retenus, avertis: [] })) });
        await workspace.lire();
        parts['workspace-choice'].onclick();
        await new Promise(suite => setTimeout(suite, 500));
        const b = document.querySelector('.menu-dossier:popover-open .menu-dossier-choisir').getBoundingClientRect();
        return { x: Math.round(b.x + b.width / 2), y: Math.round(b.y + b.height / 2) };
      })()`);
      const coins = () => js(`(() => {
        const panel = document.querySelector('.menu-dossier:popover-open'), button = panel.querySelector('.menu-dossier-choisir'),
          p = panel.getBoundingClientRect(), b = button.getBoundingClientRect(), style = getComputedStyle(button),
          rond = parseFloat(getComputedStyle(panel).borderTopLeftRadius), wrong = [];
        if (!(rond > 2)) wrong.push('panneau carré');
        for (const [v, h] of [['top', 'left'], ['top', 'right'], ['bottom', 'left'], ['bottom', 'right']]) {
          const auCoin = Math.abs(p[v] - b[v]) < 2 && Math.abs(p[h] - b[h]) < 2,
            rayon = parseFloat(style.getPropertyValue('border-' + v + '-' + h + '-radius'));
          if (auCoin && rayon < rond) wrong.push('dépasse en ' + v + ' ' + h);
          if (!auCoin && rayon !== 0) wrong.push('arrondi sur les accords en ' + v + ' ' + h);
        }
        return wrong.join(' ; ');
      })()`);
      const wrong = [await coins()];
      await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 5, y: 400 });
      await send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...centre });
      if (!(await until(() => js(`Boolean(document.querySelector('.menu-dossier:popover-open > .help-bubble:not([hidden])'))`), 2000))) wrong.push('pas de bulle');
      wrong.push(await coins());
      await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 5, y: 400 });
      await js(`(() => { const panel = document.querySelector('.menu-dossier'); panel.hidePopover(); document.getElementById('essai-dossier').remove(); panel.remove(); return true; })()`);
      const said = [...new Set(wrong.filter(Boolean))].join(' ; ');
      if (said) problems.push([step, 'état', said]);
      return !said;
    });
  }
  // The first letter typed: the examples stop and the icon folds up, the box where it was.
  await run('première lettre tapée', async () => {
    await js(`document.getElementById('prompt').focus()`);
    await send('Input.insertText', { text: 'U' });
  }, () => js(`document.getElementById('prompt-example').hidden && document.getElementById('prompt-icon').classList.contains('is-folded') &&
    document.getElementById('prompt').value === 'U'`));
  await run('nouvelle conversation depuis le chat', () => newTalk(), view('chat'));
  await run('studio', () => click('#studio-open'), view('studio'), { soon: true });
  for (const mode of ['Vidéo', 'Son', 'Image'])
    await run('mode ' + mode, () => click(`#studio-kinds .kind-tab[aria-label="${mode}"]`), view('studio'));
  // (0.6.148) « Bobine », a page of its own beside the Studio (ex-Montage, its fourth mode from 0.6.137 to
  // 0.6.146): three fixed columns over the timeline, all whole in the window, the page not scrolling; four
  // tracks, the photos first, each whole in the timeline; « À créer » always there; nothing to export yet,
  // in the fil beside the project. Then the Studio again, in its three modes. (0.6.516) Three tracks: one « Audio »
  // (« Piste audio 1 » and « 2 » before), the timeline lower by as much.
  // (0.6.600, Studio et Bobine réunis) The bobine under the Studio: its Prises at the right, its screen in the place of
  // the screen of a take, its timeline across the page; no « À créer » any more (a take to create is set in the panel
  // of creation); nothing to export yet, in the fil beside the project; the page not scrolling.
  await run('Studio : la bobine sous le Studio, repliée au départ pour une image, ouverte d’un double-clic', async () => {
    await click('#studio-open');
    await until(() => js(`Boolean(document.querySelector('#bobine-view .bobine-desk'))`), 3000);
    return (await js(`document.getElementById('atelier').dataset.bobine`)) === 'pliee' && ouvrirLaBobine();
  }, () =>
    js(`(() => { const desk = document.querySelector('#bobine-view .bobine-desk'); if (document.body.dataset.view !== 'studio' || !desk) return false; const blocks = [...desk.querySelectorAll(':scope > .studio-block')], line = desk.querySelector('.montage-timeline')?.getBoundingClientRect(), panel = document.querySelector('#studio-view .studio-block.is-input')?.getBoundingClientRect(); return blocks.length === 3 && Boolean(panel) && panel.bottom <= line.top + 1 && blocks.filter(block => block.getClientRects().length).length >= 2 && blocks.every(block => { if (!block.getClientRects().length) return block.matches('.montage-screen'); const box = block.getBoundingClientRect(); return box.width > 100 && box.height > 100 && box.bottom <= innerHeight + 1 && box.right <= innerWidth + 1; }) && desk.querySelectorAll('.montage-track').length === 2 && desk.dataset.audio === '1' && desk.querySelector('.montage-track').dataset.track === 'plans' && desk.querySelector('.montage-track[data-track="plans"] > .montage-track-name')?.getAttribute('aria-label') === 'Le film' && [...desk.querySelectorAll('.montage-track')].every(track => track.getBoundingClientRect().bottom <= line.bottom + 1) && Boolean(document.querySelector('#window-bar .onglet.ouvert')) && document.getElementById('studio-open').getAttribute('aria-current') === 'page' && !document.getElementById('bobine-open') && document.documentElement.scrollHeight <= innerHeight + 1; })()`), { within: 2500 });
  // (0.6.517) A file of the computer dropped on the track « Audio »: a picture refused by a sentence; a file sent to
  // the server, said in the fil meanwhile, then refused by a sentence too (its 64 bytes are no sound, and this copy
  // may have no engine to read one); dropped on the track of the takes, nothing. No take, no sound laid.
  await run('Bobine : un fichier de l’ordinateur sur la piste Audio', () =>
    js(`(() => {
      const desk = document.querySelector('#bobine-view .bobine-desk'),
        audio = desk?.querySelector('.montage-track[data-track="audio"] .montage-lane'),
        takes = desk?.querySelector('.montage-track[data-track="plans"] .montage-lane');
      if (!audio || !takes) return false;
      const drop = (target, name, type) => {
        const dataTransfer = new DataTransfer(), box = target.getBoundingClientRect();
        dataTransfer.items.add(new File([new Uint8Array(64)], name, { type }));
        const at = { clientX: box.left + 10, clientY: box.top + 5 };
        target.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer, ...at }));
      };
      drop(takes, 'pluie.wav', 'audio/wav');
      drop(audio, 'photo.png', 'image/png');
      window.checkDropped = { picture: document.getElementById('notice-text').textContent };
      drop(audio, 'pluie.wav', 'audio/wav');
      // (0.6.939) What the bobine says is said by the notice of the page.
      window.checkDropped.status = document.getElementById('notice-text').textContent;
      return true;
    })()`), () =>
    js(`(() => {
      const said = window.checkDropped, desk = document.querySelector('#bobine-view .bobine-desk'),
        told = document.getElementById('notice-text').textContent;
      return said?.picture === 'Déposez un son (MP3, WAV, FLAC, OGG, M4A…) ou une vidéo dont le son sera gardé.' &&
        said.status === 'Import de « pluie.wav »…' && document.getElementById('notice').hidden === false &&
        told.startsWith('« pluie.wav » n’a pas pu être importé : ') &&
        !desk.querySelector('.montage-piece');
    // (The refusal of the server is what the step asks for: not an error of the page.)
    })()`), { within: 8000, allowed: /\/api\/montages\/import-sound$/ });
  await click('#notice-close');
  // (0.6.162) What is asked to Moodix AI. (0.6.710, Léo le 05/12 : « ça n'a rien à faire dans le studio ») Asked in the
  // conversation, its small window: the fil is the project, the bobine, what is said, Annuler and Rétablir, no field nor
  // Éclipse; Annuler and Rétablir at the right end of the row, at the right edge of the blocks.
  // (22/12, maquette) La ligne de titre de la bobine : son nom, qui ouvre le menu des bobines au-dessus d'elle ; à droite,
  // annuler, rétablir, le zoom. Échap ferme le menu, le clavier revient au nom.
  await run('Bobine : son nom sur la ligne de titre, son menu au-dessus, Annuler, Rétablir et le zoom à droite', () => click('#bobine-view .bobine-titre'), async () => {
    const seen = await js(`(() => {
      const box = element => element?.getBoundingClientRect(), timeline = box(document.querySelector('#bobine-view .montage-timeline')),
        title = box(document.querySelector('#bobine-view .bobine-titre')), corner = [...document.querySelectorAll('#bobine-view .bobine-zoom > *')],
        rule = box(document.querySelector('#bobine-view .montage-ruler')), menu = box(document.querySelector('.bobine-menu'));
      if (!timeline || !title || !rule || !menu) return 'absent';
      const wrong = [];
      if (title.left - timeline.left > 40 || title.bottom > rule.top + 1) wrong.push('le nom ' + [title.left, title.bottom, rule.top].join(','));
      const labels = corner.map(part => part.getAttribute('aria-label') || part.className);
      if (labels.slice(0, 2).join('|') !== 'Annuler (Ctrl+Z)|Rétablir (Ctrl+Maj+Z)' || corner.some(part => box(part).right > timeline.right || box(part).bottom > rule.top + 1)) wrong.push('à droite ' + labels.join('|'));
      if (Math.round(menu.width) !== 372 || menu.bottom > title.top + 1 || menu.left < 0 || menu.top < 0) wrong.push('le menu ' + [menu.left, menu.top, menu.bottom, menu.width].join(','));
      if (!document.querySelector('.bobine-menu .bobine-menu-row.is-open') || !document.querySelector('.bobine-menu .bobine-menu-new')) wrong.push('ses lignes');
      return wrong.join(' ; ');
    })()`);
    if (seen) problems.push([step, 'état', seen]);
    await key('Escape', 'Escape', 27);
    const shut = await js(`!document.querySelector('.bobine-menu') && document.activeElement?.classList.contains('bobine-titre')`);
    if (!shut) problems.push([step, 'état', 'Échap ne ferme pas le menu des bobines']);
    return !seen && shut;
  });
  // (0.6.210, LOTS.md, lot 13) A take to create, laid by a click in the void of the track « Vidéo ». (0.6.600, lot 4) Set
  // in the panel of creation at once, its link at the left of the line of the model (« ↳ Début de la bobine »), the bobine
  // on the screen; what its model takes in the column (Début, Fin); the panel and the page not scrolling.
  const bound = `(() => {
    const link = document.querySelector('#studio-view .studio-reel-link'), panel = document.querySelector('#studio-view .studio-block.is-input');
    if (!link || !panel) return false;
    return JSON.stringify({
      link: link.textContent, screen: document.getElementById('atelier').dataset.screen, mode: document.querySelector('#studio-kinds .kind-tab[aria-selected="true"]')?.dataset.mode,
      pieces: [...panel.querySelectorAll('.studio-piece-word')].map(word => word.textContent).join('|'),
      scrolls: panel.scrollHeight > panel.clientHeight + 1 || document.documentElement.scrollHeight > innerHeight + 1 || document.documentElement.scrollWidth > innerWidth + 1,
    });
  })()`;
  await run(
    'Bobine : une prise à créer, réglée à gauche, ses pièces (1280 × 720)',
    async () => {
      await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 720, deviceScaleFactor: 1, mobile: false });
      await wait(300);
      const at = await js(`(() => { const lane = document.querySelector('#bobine-view .montage-track[data-track="plans"] .montage-lane'), box = lane?.getBoundingClientRect(); return box ? { x: Math.round(box.left + box.width / 3), y: Math.round(box.top + box.height / 2) } : null; })()`);
      if (!at) return false;
      await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: at.x, y: at.y });
      await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: at.x, y: at.y, button: 'left', clickCount: 1 });
      await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: at.x, y: at.y, button: 'left', clickCount: 1 });
      await wait(500);
      return true;
    },
    async () => {
      const seen = JSON.parse((await until(() => js(bound), 2500)) || 'null'),
        wanted = [];
      if (!seen) return false;
      if (seen.link !== '↳ Début de la bobine') wanted.push('son lien : ' + seen.link);
      if (seen.screen !== 'reel' || seen.mode !== 'video') wanted.push(`l’écran ${seen.screen}, le type ${seen.mode}`);
      if (!seen.pieces.startsWith('Début|Fin')) wanted.push('ses places : ' + seen.pieces);
      if (seen.scrolls) wanted.push('le panneau ou la page défile');
      for (const what of wanted) problems.push([step, 'état', what]);
      return wanted.length === 0;
    },
  );
  // (0.6.463) At 1168 × 788, the size of his window: the row of the screen of the bobine whole (« Plein
  // écran » was out of sight, the format cut), the page not scrolling.
  await run(
    'Bobine : 1168 × 788',
    async () => {
      await send('Emulation.setDeviceMetricsOverride', { width: 1168, height: 788, deviceScaleFactor: 1, mobile: false });
      await wait(300);
      return true;
    },
    () =>
      js(`(() => {
        const view = document.getElementById('bobine-view'), row = view.querySelector('.montage-transport');
        // Le format dans son bouton, entier, avant « Plein écran ».
        const face = row?.querySelector('button.format-bouton'), full = row?.querySelector('.montage-full');
        if (!row || !face || !full) return false;
        const edge = row.getBoundingClientRect(), at = full.getBoundingClientRect(), shown = face.getBoundingClientRect();
        const panel = document.querySelector('#studio-view .studio-block.is-input');
        return at.right <= edge.right - 10 && shown.right <= at.left && face.scrollWidth <= face.clientWidth + 1 &&
          row.scrollWidth <= row.clientWidth + 1 && panel.scrollHeight <= panel.clientHeight + 1 &&
          document.documentElement.scrollHeight <= innerHeight + 1 && document.documentElement.scrollWidth <= innerWidth + 1;
      })()`),
    { within: 2500 },
  );
  await run(
    'Bobine : la prise retirée par « Annuler », le panneau libre',
    async () => {
      const undone = await click('#bobine-view .bobine-undo[aria-label="Annuler (Ctrl+Z)"]');
      await size(1280);
      return undone;
    },
    () => js(`!document.querySelector('#studio-view .studio-reel-link') && !document.querySelector('#bobine-view .montage-piece.is-todo')`),
    { within: 2500 },
  );
  // (0.6.555) And « Objet 3D » (TRELLIS).
  await run('Studio : Image, Vidéo, Son', () => click('#studio-open'), () =>
    js(`document.body.dataset.view === 'studio' && [...document.querySelectorAll('#studio-kinds .kind-tab')].map(tab => tab.dataset.mode).join() === 'video,image,audio,object' && document.querySelector('#studio-kinds .kind-tab[aria-selected="true"]')?.dataset.mode === 'image' && !document.querySelector('#studio-view .bobine-desk')`), { within: 1500 });
  // (0.6.480, maquette-studio-sans-modele) A first launch: nothing on this computer (this empty copy, its tools as the
  // server gives them). The Studio whole, never one grey sentence; « Télécharger · 17,7 Go » in the glass of
  // « Générer », Moodix AI 8 px away; what it lacks in amber above them, in 12 px at least, (0.6.474) in the line kept
  // there, whole in its height; the page not scrolling. Looked at only: nothing is pressed, nothing downloaded.
  await run(
    'Studio sans modèle : « Télécharger » à la place de « Créer »',
    () => until(() => js(`Boolean(document.querySelector('#studio-view .studio-go.studio-get'))`), 5000),
    async () => {
      const read = JSON.parse(
        await js(`(() => {
          const view = document.getElementById('studio-view'), box = element => element?.getBoundingClientRect(),
            colour = element => (element ? getComputedStyle(element).color : ''),
            line = view.querySelector('.studio-absent-line'), size = view.querySelector('.studio-absent-size'),
            under = box(line?.closest('.studio-under')), said = box(line),
            glass = box(view.querySelector('.studio-go-glass')),
            screen = box(view.querySelector('.studio-block.is-preview')),
            hex = getComputedStyle(document.documentElement).getPropertyValue('--warning').trim(),
            page = document.documentElement;
          return JSON.stringify({
            blocks: view.querySelectorAll('.studio-block').length,
            grey: Boolean(view.querySelector('.asset-empty')),
            label: view.querySelector('.studio-go.studio-get .studio-go-label')?.textContent ?? '',
            line: line && {
              text: line.textContent,
              font: parseFloat(getComputedStyle(line).fontSize),
              colour: colour(line),
              // (0.6.600) In the line of the screen, at its foot, whole in the block of the screen (la bobine à l'écran : elle
              // attend, cachée avec lui).
              kept: document.getElementById('atelier').dataset.screen === 'reel' || Boolean(under && screen && said.height > 0 && said.top >= screen.top && said.bottom <= screen.bottom &&
                said.left >= screen.left && said.right <= screen.right),
            },
            size: size && { text: size.textContent, colour: colour(size) },
            // (The colour of its token, as the browser says a colour.)
            amber: /^#[0-9a-f]{6}$/i.test(hex)
              ? 'rgb(' + [1, 3, 5].map(at => parseInt(hex.slice(at, at + 2), 16)).join(', ') + ')'
              : hex,
            high: glass ? Math.round(glass.height) : null,
            scrolls: view.scrollHeight > view.clientHeight + 1 || page.scrollHeight > innerHeight + 1,
          });
        })()`),
      );
      const wanted = [];
      if (read.blocks !== 2 || read.grey)
        wanted.push(`le Studio entier, sans phrase grise (lu : ${read.blocks} blocs)`);
      if (!/^Télécharger · [\d,]+ [MG]o$/.test(read.label))
        wanted.push(`« Télécharger · … Go » à la place de « Créer » (lu : ${read.label || 'rien'})`);
      if (!read.size || !/^Pas sur cet ordinateur · /.test(read.size.text) )
        wanted.push(
          `« Pas sur cet ordinateur · … » sous le modèle (lu : ${read.size?.text ?? 'rien'}, ` +
            `${read.size?.colour ?? ''})`,
        );
      if (!read.line?.text) wanted.push('ce qui manque, sous l’écran');
      else if (!read.line.kept) wanted.push('ce qui manque, entier dans la ligne au pied de l’écran');
      else if (read.line.font < 12)
        wanted.push(`ce qui manque, en 12 px au moins (lu : ${read.line.font} px, ${read.line.colour})`);
      if (read.high !== 38) wanted.push(`le verre de « Télécharger » de 38 px (lu : ${read.high} px)`);
      if (read.scrolls) wanted.push('la page qui défile');
      for (const what of wanted) problems.push([step, 'état', what]);
      return wanted.length === 0;
    },
  );
  await dictationSteps();
  // (0.6.95) A video proposed from the chat of the Agent: set at once in the Studio (0.6.539), and what
  // Moodix AI understood is said at the top of the screen (its summary, 0.6.540), its prompt folded under it,
  // without moving the Studio; the prompt unfolds; « Refuser » takes them away. The model and the tools of the
  // Studio are simulated (a real LLM, a real engine are not there), the page is the page.
  const words =
    'Un plan fixe de six secondes en 9:16 : la mer se lève doucement autour du phare, puis la lumière du phare ' +
    'balaie la brume, sans mouvement de caméra. Je garde la lumière bleue du soir et un cadrage serré, pour que ' +
    'le mouvement reste discret. Dites-moi si vous préférez une nuit plus noire.';
  // (0.6.540) Its summary at the top of the screen: the first sentence of its words.
  const summary = words.slice(0, words.indexOf('caméra.') + 'caméra.'.length);
  const asked =
    'Plan fixe, cadrage serré sur un phare de pierre au crépuscule. La mer se lève doucement autour du rocher, ' +
    'des vagues lentes viennent battre la base du phare et retombent en écume. Au milieu du plan, la lumière du ' +
    'phare s’allume et balaie la brume de gauche à droite, une fois, lentement. Ciel bleu sombre, quelques étoiles, ' +
    'brume légère au ras de l’eau. Le son : le ressac, un vent léger, une corne de brume lointaine vers la fin. ' +
    'Pas de coupe, pas de mouvement de caméra, grain fin de pellicule.';
  const lengths = [121 / 24, 145 / 24, 193 / 24];
  const proposal = {
    kind: 'generation',
    requestId: 'verif-1',
    approvalToken: 'verif-1',
    tool: 'create_video',
    mediaType: 'video',
    workflowName: 'LTX 2.5',
    autoAllow: false,
    resolution: { width: 448, height: 768 },
    call: { id: 'call-verif-1', type: 'function', function: { name: 'create_video', arguments: '{}' } },
    cadre: { media: 'video', largeur: 448, hauteur: 768, secondes: 6.04 },
    choix: [
      { cle: 'modele', mot: 'LTX 2.5', liste: [] },
      { cle: 'duree', mot: '06.04 s', liste: [{ mot: '05.04 s', change: { frames: 121 } }, { mot: '06.04 s', choisi: true }, { mot: '08.04 s', change: { frames: 193 } }] },
    ],
    plan: {
      prompt: asked,
      stage: 'draft',
      parameters: { prompt: asked, width: 448, height: 768, frames: 145, fps: 24, seed: 7 },
      editable: {
        prompt: true,
        stages: [],
        parameters: [
          { key: 'frames', type: 'integer', value: 145, choices: [121, 145, 193] },
          { key: 'width', type: 'integer', value: 448 },
          { key: 'height', type: 'integer', value: 768 },
          { key: 'seed', type: 'integer', value: 7 },
        ],
        references: [],
      },
      references: [],
    },
  };
  const sizes = { width: { min: 64, max: 4096, multipleOf: 32 }, height: { min: 64, max: 4096, multipleOf: 32 } };
  simulated = {
    studio: {
      enabled: true,
      styles: [],
      presets: {},
      tools: {
        create_video: [
          { id: 'ltx-verif', name: 'LTX 2.5', media: 'video', verb: 'create_video', family: 'ltx25', seeded: true, roles: {}, inputs: {},
            limits: sizes, size: { width: 768, height: 448 }, lengths: { seconds: lengths, standard: lengths[0] }, loras: [], settings: [] },
        ],
      },
    },
    replies: [stream([{ choices: [{ delta: { content: words } }] }, { local_tool_request: proposal }, { choices: [{ delta: {}, finish_reason: 'tool_calls' }] }])],
    // A setting changed on its request (POST /api/tools/revise): the same proposal, with it.
    revise({ edits }) {
      const [modele, duree] = proposal.choix,
        choisie = duree.liste.find(({ change }) => change && change.frames === edits.frames);
      return { ...proposal, requestId: 'verif-1b', approvalToken: 'verif-1b', choix: [modele, { ...duree, mot: choisie.mot, liste: duree.liste.map(({ mot, change }) => (mot === choisie.mot ? { mot, choisi: true } : { mot, change: change ?? { frames: 145 } })) }] };
    },
    // Any other request of an answer (none is expected): nothing said.
    silence: stream([{ choices: [{ delta: {}, finish_reason: 'stop' }] }]),
  };
  await send('Fetch.enable', {
    patterns: [
      { urlPattern: '*/api/studio', requestStage: 'Request' },
      { urlPattern: '*/api/chat', requestStage: 'Request' },
      // (Réécriture en Rust) The turn the program of MOODIX_CHECK_SERVEUR leads in its place (imitateTour).
      { urlPattern: '*/api/tours*', requestStage: 'Request' },
      { urlPattern: '*/api/tools/*', requestStage: 'Request' },
      { urlPattern: '*/api/status*', requestStage: 'Response' },
    ],
  });
  const explained = `document.querySelector('#studio-view .studio-screen > .studio-explain')`;
  await run(
    'proposition de Moodix AI dans le Studio',
    async () => {
      // (The status of a model ready read once by the page meanwhile.)
      await wait(600);
      if (!(await click('#agent-open'))) return false;
      await wait(500);
      await js(`(() => { const p = document.getElementById('prompt'); p.value = 'Fais bouger la mer autour du phare.'; p.dispatchEvent(new Event('input', { bubbles: true })); })()`);
      return click('#send');
    },
    () =>
      js(`(() => {
        const explain = ${explained}, view = document.getElementById('studio-view'), head = view.querySelector('.studio-screen-head');
        // (16/12, Léo) Its kind and its prompt known as set by Moodix AI, nothing laid over them, no Éclipse: « Créer »
        // alone wears the four colours of a take being made; the same request waits in the small chat.
        const lit = [...document.querySelectorAll('[data-ai-lit]')],
          // (22/12, maquette) « Créer » de métal, lui seul.
          flows = glass => Boolean(glass) && /metal/.test(getComputedStyle(glass.querySelector('.studio-go')).backgroundImage);
        return !!explain && !document.getElementById('ai-cursor') && view.inert === false &&
          lit.map(host => host.dataset.aiLit).sort().join() === 'kind,prompt' &&
          !document.querySelector('.ai-lit, .ai-lit-mark') &&
          flows(view.querySelector('.studio-go-glass.is-asked')) && getComputedStyle(view.querySelector('.is-asked .studio-go-label')).color === 'rgb(255, 255, 255)' && Boolean(document.querySelector('#demandes .bouton.oui')?.checkVisibility()) &&
          explain.querySelector('.studio-explain-said')?.textContent.replace(/\\u00a0/g, ' ') ===
            ${JSON.stringify(summary)} &&
          !view.querySelector('.studio-explain-back') &&
          head.getBoundingClientRect().height <= 41 &&
          // Its prompt takes the room of any prompt, down to the foot: no more folded, the rest of the panel empty.
          view.querySelector('#studio-prompt').clientHeight > 100 &&
          view.scrollHeight <= view.clientHeight + 1 &&
          // (0.6.101) The empty screen does not tell to « laisser Moodix AI régler le Studio » while it
          // does so. (0.6.200) Nor where the take comes, under the prompt it wrote. (0.6.253, generer-maquette.md,
          // A00) No sentence there at all any more: the format and the size to come, alone.
          !!view.querySelector('.studio-frame.is-empty .studio-blank-size:not([hidden])') &&
          !view.querySelector('.studio-blank > :not(.studio-blank-size)');
      })()`),
    { within: 15000 },
  );
  // (0.6.540) The summary beside Image · Vidéo · Son, on its two lines: « ‹ Chat », MOODIX AI in its small capitals
  // of 10.5 px, its words of 15 px, whole in its bubble when cut; nothing over the screen.
  await run(
    'résumé en bas de la scène',
    async () => true,
    async () => {
      const wrong = await js(`(() => {
        const explain = ${explained},
          line = explain?.querySelector('.studio-explain-text'), who = explain?.querySelector('.studio-explain-who'),
          kinds = document.getElementById('studio-kinds'),
          screen = document.querySelector('#studio-view .studio-frame');
        if (!line || !who || !kinds || !screen)
          return ['absent : ' + [!line && 'ligne', !who && 'Moodix AI', !screen && 'écran'].filter(Boolean).join(', ')];
        const box = node => node.getBoundingClientRect(), size = node => parseFloat(getComputedStyle(node).fontSize),
          cut = line.scrollHeight > line.clientHeight + 1, l = box(line), wrong = [];
        const s = box(explain.parentElement);
        if (Math.abs((l.left + l.right) / 2 - (s.left + s.right) / 2) > 2 || l.bottom > s.bottom || l.top < s.top + s.height / 2) wrong.push('pas en bas de l’écran, au milieu');
        if (size(line) < 14) wrong.push('ses mots en 14 px au moins (lu : ' + size(line) + ')');
        if (cut ? line.dataset.tip?.replace(/\\u00a0/g, ' ') !== ${JSON.stringify(summary)} : line.dataset.tip) wrong.push('sa bulle');
        return wrong;
      })()`);
      for (const what of wrong ?? ['rien de lu']) problems.push([step, 'état', what]);
      return wrong?.length === 0;
    },
  );
  // The same request in the small chat (chat/creations/): its frame, its settings underlined, « Créer » and « Refuser ».
  const request = `document.querySelector('#demandes > .demande')`;
  await run(
    'Demande : dans le petit chat, la vidéo proposée dans son cadre, ses réglages soulignés, Créer · Refuser',
    async () => true,
    () =>
      js(`(() => {
        const block = ${request}, frame = document.querySelector('#chat-panel .creation[data-etat="vide"][data-media="video"]'),
          words = [...(block?.querySelectorAll('.demande-gestes > .bouton') ?? [])].map(button => button.textContent);
        return document.body.dataset.chat === 'open' && Boolean(block?.checkVisibility()) && Boolean(frame?.checkVisibility()) &&
          block.querySelector('.demande-titre').textContent === 'Créer une vidéo' &&
          [...block.querySelectorAll('.creation-reglage')].map(item => item.textContent).join(' · ') === 'LTX 2.5 · 06.04 s' &&
          block.querySelectorAll('button.creation-reglage').length === 1 &&
          words.join(' · ') === 'Créer · Refuser · Lancer directement' && frame.getBoundingClientRect().right <= document.getElementById('chat-panel').getBoundingClientRect().right;
      })()`),
    { within: 3000 },
  );
  await run(
    'Demande : un réglage souligné ouvre son petit menu, un choix la change sans nouveau message',
    async () => {
      const opened = await js(`(() => {
        window.__messages = document.querySelectorAll('#messages > article').length;
        const length = ${request}.querySelector('button.creation-reglage');
        length?.click();
        return Boolean(length);
      })()`);
      if (!opened) return false;
      await wait(200);
      return js(`(() => {
        const other = [...document.querySelectorAll('.menu-lignes:popover-open [role="menuitemradio"]')].find(item => item.getAttribute('aria-checked') === 'false' && item.textContent.includes('08.04 s'));
        other?.click();
        return Boolean(other);
      })()`);
    },
    () =>
      js(`${request}?.querySelector('button.creation-reglage')?.textContent === '08.04 s' && !document.querySelector('.menu-lignes:popover-open') &&
        document.querySelectorAll('#messages > article').length === window.__messages`),
    { within: 2000 },
  );
  if (process.env.MOODIX_CHECK_SHOTS) {
    // The small window of the conversation, then what it covers: « Créer » and its prompt.
    for (const [name, shown] of [
      ['proposition-chat', ''],
      ['proposition-studio', 'hidden'],
    ]) {
      await js(`void (document.getElementById('chat-panel').style.visibility = '${shown}')`);
      const { data } = await send('Page.captureScreenshot', { format: 'png' });
      await writeFile(join(process.env.MOODIX_CHECK_SHOTS, name + '.png'), Buffer.from(data, 'base64'));
    }
    await js(`void (document.getElementById('chat-panel').style.visibility = '')`);
  }
  // (0.6.539) The user writes in the prompt Moodix AI set: its light goes at once, the kind keeps its own.
  await run(
    'lumière : le prompt changé s’éteint',
    async () => {
      await js(`(() => {
        const box = document.getElementById('studio-prompt');
        box.focus();
        box.setSelectionRange(box.value.length, box.value.length);
      })()`);
      await send('Input.insertText', { text: ' ' });
    },
    () =>
      js(`(() => {
        const field = document.querySelector('#studio-view .studio-prompt-field');
        return !!field && !field.hasAttribute('data-ai-lit') &&
          document.getElementById('studio-kinds')?.dataset.aiLit === 'kind';
      })()`),
    { within: 1500 },
  );
  // (0.6.773, relecture de l'interface, D) « Refuser » in its place in the foot, at the left of « − 1 + » and
  // « Créer »: laid beside them, it lay over the dictation and the wand. The foot on two lines when all does not fit.
  {
    const before = await js(`[innerWidth, innerHeight]`);
    for (const [width, height] of [
      [1270, 675],
      [1158, 675],
      [1912, 1020],
    ])
      await run(`Studio : « Refuser » à sa place dans le pied (${width} × ${height})`, async () => {
        await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
        await wait(300);
        return true;
      }, async () => {
        const found = await js(PANEL_FIT),
          placed = await js(`(() => {
            const no = document.querySelector('#studio-view .studio-prompt-foot .studio-decline');
            return Boolean(no?.checkVisibility()) && getComputedStyle(no).position === 'static';
          })()`);
        for (const what of found) problems.push([step, 'état', what]);
        if (!placed) problems.push([step, 'état', '« Refuser » absent du pied ou posé par-dessus']);
        return found.length === 0 && placed;
      });
    const [width, height] = before;
    await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
    await wait(300);
  }
  // (Refused in the Studio, the turn ends there, without a word of the model: 16/11.)
  // (0.6.505) And the step waits for that end: « Générer » no longer held by « Moodix répond : attendez la fin de sa
  // réponse. », « Interrompre » gone. It comes after the Studio is drawn without the proposal (its call let go, the
  // conversation saved: 34 ms measured, more under load). The step after this one pressed « Générer » 170 ms after
  // « Refuser », and failed whenever that end came later (beside another check-ui, or beside npm test).
  await run(
    'refuser la proposition',
    () => click('#studio-view .studio-decline'),
    // (24/12) Le Studio est de nouveau dans le mode d'avant la proposition : Image.
    () =>
      js(`(() => {
        const view = document.getElementById('studio-view');
        return document.querySelector('#studio-kinds .kind-tab[aria-selected="true"]')?.dataset.mode === 'image' &&
          !view.querySelector('.studio-explain') && !view.querySelector('.studio-decline') && document.getElementById('cancel').hidden;
      })()`),
    { within: 3000 },
  );
  await run(
    'proposition refusée : Vidéo est de nouveau à l’utilisateur',
    () => click('#studio-kinds .kind-tab[data-mode="video"]'),
    () =>
      js(`(() => {
        const view = document.getElementById('studio-view'), go = view.querySelector('.studio-go');
        return !view.querySelector('.studio-explain') && !view.querySelector('.is-asked') &&
          !document.querySelector('[data-ai-lit]') &&
          !view.querySelector('.studio-decline') &&
          Boolean(go) && !go.classList.contains('is-unavailable') && document.getElementById('cancel').hidden;
      })()`),
    { within: 3000 },
  );
  // (0.6.253, generer-maquette.md, A01) « Générer » greyed and pressed: its reason in its bubble at once, the prompt
  // lit, the cursor in it; nothing is made. (0.6.600) « Créer », clear, 32 px, at the foot of the prompt; Moodix AI named
  // at the top left of the page.
  await run(
    'Créer grisé, cliqué',
    async () => {
      await js(`(() => { const field = document.getElementById('studio-prompt'); if (!field) return false; field.value = ''; field.dispatchEvent(new Event('input', { bubbles: true })); field.blur(); return true; })()`);
      await wait(150);
      return click('#studio-view .studio-go');
    },
    () =>
      js(`(() => {
        const bubble = document.getElementById('help-bubble'), go = document.querySelector('#studio-view .studio-go'),
          glass = document.querySelector('#studio-view .studio-go-glass')?.getBoundingClientRect(),
          field = document.querySelector('#studio-view .studio-prompt-field')?.getBoundingClientRect();
        return !bubble.hidden && /^Décrivez d’abord votre (image|vidéo)\\.$/.test(bubble.textContent) && go.getAttribute('aria-disabled') === 'true' &&
          go.getAttribute('role') !== 'progressbar' && document.activeElement?.id === 'studio-prompt' &&
          document.querySelector('#studio-view .studio-prompt-field')?.classList.contains('is-called') &&
          go.querySelector('.studio-go-label')?.textContent === 'Créer' &&
          // (0.6.602) The pill of the conversation at the top left of the page, in the place of « Moodix AI ». (0.6.710) In
          // the row of Chat · Studio · Archives.
          Boolean(document.querySelector('#top > .boule#agent-open')) &&
          !!glass && !!field && Math.round(glass.height) === 38 && glass.bottom <= field.bottom && glass.right <= field.right;
      })()`),
    { within: 1500 },
  );
  // (0.6.101) The empty screen in every format, in a window of 720 px (a frame of 9:16 is 150 px wide
  // there): no part of it out of its frame, no word wider than its line. Each frame eases to its
  // format in 0.55 s before it is measured.
  await run(
    'écran vide dans chaque format (1280 × 720)',
    async () => {
      await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 720, deviceScaleFactor: 1, mobile: false });
      await wait(400);
      return js(`(async () => {
        const pause = ms => new Promise(resolve => setTimeout(resolve, ms)), wrong = [];
        // (0.6.200) The prompt kept by « Refuser » taken away: the empty screen says where the take comes
        // only while nothing is begun, and its words are what is measured.
        const field = document.getElementById('studio-prompt');
        if (field) {
          field.value = '';
          field.dispatchEvent(new Event('input', { bubbles: true }));
        }
        for (const format of ['1:1', '16:9', '9:16', '4:3', '3:4', '3:2', '2:3', '21:9']) {
          // (0.6.600) The format in the bar under the screen, « 16:9 ⌄ ».
          const menu = document.querySelector('#studio-view .studio-bar-format');
          if (!menu || ![...menu.options].some(option => option.value === format)) {
            wrong.push(format + ' absent');
            continue;
          }
          menu.value = format;
          menu.dispatchEvent(new Event('change', { bubbles: true }));
          await pause(700);
          const frame = document.querySelector('#studio-view .studio-frame.is-empty');
          if (!frame) {
            wrong.push(format + ' sans écran vide');
            continue;
          }
          const edge = frame.getBoundingClientRect();
          // (22/12, maquette) Le cadre est celui du format ; dedans, « À créer », sur une ligne.
          const said = frame.querySelector('.studio-blank-size'), [w, h] = format.split(':').map(Number);
          if (said?.hidden !== false || said.textContent !== 'À créer') wrong.push(format + ' sans « À créer »');
          else if (parseFloat(getComputedStyle(said).fontSize) < 12) wrong.push(format + ' : mots sous 12 px');
          else if (said.getBoundingClientRect().height > 1.6 * parseFloat(getComputedStyle(said).lineHeight)) wrong.push(format + ' sur deux lignes');
          if (Math.abs(edge.width / edge.height / (w / h) - 1) > 0.04) wrong.push(format + ' : cadre de ' + Math.round(edge.width) + ' × ' + Math.round(edge.height));
          const face = document.querySelector('#studio-view .studio-tools .format-bouton')?.textContent ?? '';
          if (!face.startsWith(format)) wrong.push(format + ' : le bouton dit ' + face);
          for (const part of frame.querySelectorAll('.studio-blank > *')) {
            if (getComputedStyle(part).display === 'none') continue;
            const box = part.getBoundingClientRect();
            if (box.top < edge.top - 0.5 || box.bottom > edge.bottom + 0.5 || box.left < edge.left - 0.5 || box.right > edge.right + 0.5 || part.scrollWidth > part.clientWidth + 1)
              wrong.push(format + ' ' + (part.className.baseVal ?? part.className));
          }
        }
        window.__blankWrong = wrong;
        return true;
      })()`);
    },
    async () => {
      const wrong = await js(`window.__blankWrong`);
      if (wrong.length) problems.push([step, 'débord', wrong.join(', ')]);
      // (22/12, maquette « format et taille ») Le bouton ouvre le cadre qu'on tire par son coin, entier dans la fenêtre : un
      // point par taille du modèle, les huit formats. Le coin tiré change la taille, un format cliqué le format ; Échap le
      // ferme.
      const found = [];
      const point = selector =>
        js(`JSON.stringify((r => r && r.width ? [r.left + r.width / 2, r.top + r.height / 2] : null)(document.querySelector(${JSON.stringify(selector)})?.getBoundingClientRect()))`).then(JSON.parse),
        mouseAt = async (at, pressed) => {
          await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: at[0], y: at[1], button: 'none' });
          if (pressed)
            for (const type of ['mousePressed', 'mouseReleased'])
              await send('Input.dispatchMouseEvent', { type, x: at[0], y: at[1], button: 'left', clickCount: 1 });
        },
        picker = () =>
          js(`JSON.stringify((() => {
            const face = document.querySelector('#studio-view .studio-tools .format-bouton'), panel = document.querySelector('.format-panneau'),
              p = panel?.getBoundingClientRect(), corner = panel?.querySelector('.format-coin')?.getBoundingClientRect();
            return { open: Boolean(panel?.matches(':popover-open')), whole: Boolean(p) && p.left >= 0 && p.top >= 0 && p.right <= innerWidth && p.bottom <= innerHeight,
              formats: panel?.querySelectorAll('.format-liste button').length ?? 0, points: panel?.querySelectorAll('.format-champ rect').length ?? 0,
              corner: corner?.width ? [corner.left + corner.width / 2, corner.top + corner.height / 2] : null, said: face?.textContent ?? '' };
          })())`).then(JSON.parse);
      // (21/12) The window of Moodix AI, left open by the steps before, opens over the ball at the bottom right: folded,
      // as a person would to reach what is under it.
      if ((await js(`document.body.dataset.chat`)) === 'open') {
        await click('#conv-fold');
        await until(() => js(`document.body.dataset.chat !== 'open'`), 2000);
      }
      // (Its fold over: the Studio is out of reach while it moves.)
      await until(() => js(`!document.documentElement.dataset.viewMove && !document.documentElement.dataset.switch && !document.body.dataset.switch`), 2000);
      await wait(300);
      const face = await point('#studio-view .studio-tools .format-bouton');
      if (face) {
        await mouseAt(face, true);
        await wait(300);
        let seen = await picker();
        if (!seen.open || !seen.whole || seen.formats !== 8 || seen.points < 8) found.push('le cadre du format ouvert : ' + JSON.stringify(seen));
        const before = seen.said;
        if (seen.corner) {
          const [x, y] = seen.corner;
          await send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 });
          await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: x - 90, y: y + 40, button: 'left', buttons: 1 });
          await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: x - 90, y: y + 40, button: 'left', clickCount: 1 });
          await wait(300);
          seen = await picker();
          if (!seen.open || seen.said === before) found.push('le coin tiré ne change rien : ' + JSON.stringify(seen));
        } else found.push('le cadre du format sans son coin');
        const square = await point('.format-panneau .format-liste [data-format="1:1"]');
        if (square) await mouseAt(square, true);
        await wait(300);
        seen = await picker();
        if (!seen.said.startsWith('1:1')) found.push('1:1 cliqué : le bouton dit ' + seen.said);
        await key('Escape', 'Escape', 27);
        await wait(300);
        if ((await picker()).open) found.push('Échap laisse le cadre du format ouvert');
      } else found.push('pas de bouton du format');
      for (const what of found) problems.push([step, 'état', what]);
      return wrong.length === 0 && found.length === 0;
    },
  );
  // (The window back to 800 px: its resizing closes any menu, so the next one is opened after it.)
  await size(1280);
  await wait(400);
  // (22/12, la refonte, étape 4) Asked in the Chat, it stays in the Chat: its frame, its request under it. « Ouvrir dans le
  // Studio » shows the same one there; declined there, it leaves both, and its line says so with « Modifier ».
  await run(
    'Chat : une vidéo demandée se propose dans le Chat, sans ouvrir le Studio',
    async () => {
      simulated.replies.push(
        stream([
          { choices: [{ delta: { content: words } }] },
          { local_tool_request: { ...proposal, requestId: 'verif-2', approvalToken: 'verif-2' } },
          { choices: [{ delta: {}, finish_reason: 'tool_calls' }] },
        ]),
      );
      if (!(await click('#chat-open'))) return false;
      await wait(400);
      await js(`(() => { const p = document.getElementById('prompt'); p.value = 'Fais bouger la mer autour du phare.';
        p.dispatchEvent(new Event('input', { bubbles: true })); p.blur(); })()`);
      return click('#send');
    },
    () =>
      js(`(() => {
        const block = ${request}, frame = [...document.querySelectorAll('#messages .creation[data-etat="vide"]')].at(-1);
        return document.body.dataset.view === 'chat' && Boolean(block?.checkVisibility()) && Boolean(frame?.checkVisibility()) &&
          block.querySelector('.demande-titre').textContent === 'Créer une vidéo' &&
          document.getElementById('prompt').placeholder === 'Ou dites-lui autre chose…' && document.documentElement.scrollWidth <= innerWidth;
      })()`),
    { within: 15000 },
  );
  await run('Chat : « Ouvrir dans le Studio » la montre aussi là-bas', () =>
    js(`(() => { const go = [...${request}.querySelectorAll('.bouton')].find(button => button.textContent === 'Ouvrir dans le Studio'); go?.click(); return Boolean(go); })()`),
  () => js(`document.body.dataset.view === 'studio' && !!${explained} && !!document.querySelector('[data-ai-lit]')`), { within: 5000 });
  await run('Chat : refusée au Studio, elle part aussi du Chat, et sa ligne le dit', async () => {
    if (!(await click('#studio-view .studio-decline'))) return false;
    await wait(300);
    return click('#chat-open');
  }, () =>
    js(`(() => {
      const line = [...document.querySelectorAll('#messages .creation-dite')].at(-1);
      return document.getElementById('demandes').hidden && document.getElementById('cancel').hidden &&
        !document.querySelector('#messages .creation[data-etat="vide"]') && line?.querySelector('span')?.textContent === 'Vidéo refusée.' &&
        line.querySelector('.bouton')?.textContent === 'Modifier';
    })()`), { within: 4000 });
  // (0.6.552, the mock-up of 1/12, c1 and c2) A proposal that asks: its question over « Générer », in the screen, its
  // field and its arrow; nothing starts. Its answer leaves as a message: the proposal goes, Moodix AI proposes again.
  const askBox = '#studio-view .studio-ask';
  await run(
    'Studio : la question au-dessus de « Générer »',
    async () => {
      const asking = { ...proposal, requestId: 'verif-3', approvalToken: 'verif-3' };
      asking.question = 'Plutôt au couchant ou en plein jour ?';
      simulated.replies.push(
        stream([
          { choices: [{ delta: { content: words } }] },
          { local_tool_request: asking },
          { choices: [{ delta: {}, finish_reason: 'tool_calls' }] },
        ]),
      );
      if (!(await click('#studio-open'))) return false;
      await wait(600);
      if (!(await js(`document.body.dataset.chat === 'open'`)) && !(await click('#agent-open'))) return false;
      await wait(500);
      await js(`(() => { const p = document.getElementById('prompt'); p.value = 'Anime le phare.';
        p.dispatchEvent(new Event('input', { bubbles: true })); p.blur(); })()`);
      return click('#send');
    },
    () =>
      js(`(() => {
        const box = document.querySelector(${JSON.stringify(askBox)}), block = box?.closest('.studio-block'),
          go = document.querySelector('#studio-view .studio-go'), words = box?.querySelector('#studio-ask-words');
        if (document.body.dataset.view !== 'studio' || !box?.checkVisibility() || !go?.checkVisibility()) return false;
        const edge = block.getBoundingClientRect(), seen = box.getBoundingClientRect();
        return box.querySelector('.studio-ask-text')?.textContent === 'Plutôt au couchant ou en plein jour ?' &&
          words?.placeholder === 'Répondre…' && box.querySelector('.studio-ask-send')?.disabled === true &&
          // (0.6.600) Under the prompt, over the pieces, in the panel of creation.
          box.previousElementSibling?.classList.contains('studio-prompt-field') &&
          seen.top >= edge.top && seen.bottom <= edge.bottom && go.getBoundingClientRect().bottom <= innerHeight &&
          parseFloat(getComputedStyle(box.querySelector('.studio-ask-text')).fontSize) >= 12 &&
          document.documentElement.scrollHeight <= innerHeight && document.getElementById('cancel').hidden;
      })()`),
    { within: 15000 },
  );
  await run(
    'Studio : la réponse part comme un message',
    async () => {
      simulated.replies.push(
        stream([
          { choices: [{ delta: { content: words } }] },
          { local_tool_request: { ...proposal, requestId: 'verif-4', approvalToken: 'verif-4' } },
          { choices: [{ delta: {}, finish_reason: 'tool_calls' }] },
        ]),
      );
      return js(`(() => {
        const field = document.getElementById('studio-ask-words');
        if (!field) return false;
        field.focus();
        field.value = 'Au couchant';
        field.dispatchEvent(new Event('input', { bubbles: true }));
        field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
        return true;
      })()`);
    },
    () =>
      js(`(() => {
        const said = [...document.querySelectorAll('#messages .message.user')].at(-1)?.textContent ?? '';
        return said.includes('Au couchant') && !document.querySelector(${JSON.stringify(askBox)}) &&
          !!document.querySelector('#studio-view .studio-decline')?.checkVisibility() &&
          document.body.dataset.view === 'studio';
      })()`),
    { within: 15000 },
  );
  await run('Studio : la nouvelle proposition refusée', () => click('#studio-view .studio-decline'), () =>
    js(`!document.querySelector('#studio-view .studio-decline') && document.getElementById('cancel').hidden`),
    { within: 3000 });
  simulated = null;
  // (Réécriture en Rust) The model no longer imitated: the page served by MOODIX_CHECK_SERVEUR follows the status on the
  // stream of events and never asks /api/status again by itself; the server says its own once more.
  await development('essai/statut', {});
  await send('Fetch.disable');
  await run('nouvelle conversation depuis le Studio', () => newTalk(), view('studio'));
  await run('panneau du projet et de la conversation', () => click('#thread-pill'), panelOpen, { soon: true });
  await run('Échap (panneau)', () => key('Escape', 'Escape', 27), panelClosed, { soon: true });
  await run('recherche du panneau', () =>
    openPanel().then(() => js(`(() => { const f = document.querySelector('.projets .champ input'); if (!f) return false; f.value = 'renard'; f.dispatchEvent(new Event('input')); return true; })()`)),
  () => js(`document.querySelector('.projets-vide')?.hidden === false`));
  await run('Échap (recherche)', () => key('Escape', 'Escape', 27), panelClosed, { soon: true });
  // (0.6.625) The Archives: the panel of filters at their left, the fil no longer in their head; TYPE › Vidéos, then a
  // project in PROJETS (the line above the sheet names it); the logo opens a conversation in it.
  // (0.6.604, l'atelier, étape 4) The bobine made in the steps before is put in the Archives by itself: they are not empty
  // any more here, its card is there.
  await run('Archives', () => openArchives(), () =>
    js(`document.body.dataset.view === 'library' && document.getElementById('library-open').getAttribute('aria-current') === 'page'
      && !!document.querySelector('#library-view > .library-filters #library-search')
      && (!document.getElementById('library-empty').hidden
        || document.getElementById('library-grid').childElementCount > 0)`), { soon: true });
  // (21/12, les onglets en haut, décision 13) PROJETS in the column of the filters, as TYPE and AVIS: « Tout », then
  // « Default project » first; a project chosen narrows the sheet, « Tout » puts it back. (The column unfolded for it.)
  await run('Archives : le bloc PROJETS des filtres', async () => {
    await js(`(() => { const panel = document.getElementById('library-filters');
      if ('folded' in panel.dataset) document.getElementById('library-filters-fold')?.click(); return true; })()`);
    return click('#library-sections [data-section="projects"] .library-choice[data-value="inbox"]');
  }, () => js(`(() => {
      const box = document.querySelector('#library-sections [data-section="projects"]'),
        lines = [...(box?.querySelectorAll('.library-choice') ?? [])];
      return box?.querySelector('.library-section-title')?.textContent === 'Projets' &&
        lines[0]?.dataset.value === 'all' && lines[1]?.dataset.value === 'inbox' &&
        lines[1].querySelector('.library-choice-name')?.textContent === 'Default project' &&
        lines[1].getAttribute('aria-checked') === 'true' && lines[0].getAttribute('aria-checked') === 'false';
    })()`), { soon: true });
  await run('Archives : « Tout » dans PROJETS', () => click('#library-sections [data-section="projects"] .library-choice[data-value="all"]'), () =>
    js(`document.querySelector('#library-sections [data-section="projects"] .library-choice[data-value="all"]')?.getAttribute('aria-checked') === 'true'`), { soon: true });
  // (Léo le 20/12) The column of the filters folds by its small button at the right of « FILTRES » and unfolds, kept
  // by the browser; (21/12) folded, this button alone, a funnel, without a word, a band nor a line, the sheet on the
  // whole width under it; and a dot on the button while a filter is on (here, words searched).
  const searched = words =>
    js(`(() => { const field = document.getElementById('library-search'); field.value = ${JSON.stringify(words)};
      field.dispatchEvent(new Event('input')); return true; })()`);
  await run('Archives : les filtres se replient par leur bouton, un point dit qu’un filtre est actif', async () => {
    await searched('zzz');
    return click('#library-filters-fold');
  }, () =>
    js(`(() => {
      const panel = document.getElementById('library-filters'), button = document.getElementById('library-filters-fold'),
        mark = button.getBoundingClientRect(), line = document.querySelector('#library-view > .library-line').getBoundingClientRect(),
        box = panel.getBoundingClientRect(), sheet = document.querySelector('#library-view > .library-creations').getBoundingClientRect();
      return panel.hasAttribute('data-folded') && button.getAttribute('aria-expanded') === 'false' &&
        button.getAttribute('aria-label') === 'Déplier les filtres : un filtre est actif' &&
        getComputedStyle(button, '::after').content !== 'none' &&
        getComputedStyle(panel).display === 'none' && box.width === 0 &&
        !!button.querySelector('use[href="#k-regl"]') && mark.width === 32 &&
        Math.abs(mark.top + mark.height / 2 - line.top - line.height / 2) <= 0.5 && mark.left >= line.left && mark.right <= line.right && sheet.left <= 1 &&
        localStorage.getItem('moodix.archives.filtres') === null && document.documentElement.scrollWidth <= innerWidth + 1;
    })()`), { soon: true });
  await run('Archives : les filtres se déplient', async () => {
    await click('#library-filters-fold');
    return searched('');
  }, () =>
    js(`!document.getElementById('library-filters').hasAttribute('data-folded') &&
      document.getElementById('library-filters-fold').getAttribute('aria-expanded') === 'true' &&
      document.getElementById('library-filters-fold').getAttribute('aria-label') === 'Replier les filtres' &&
      (() => { const title = document.getElementById('library-filters-title').getBoundingClientRect(), mark = document.getElementById('library-filters-fold').getBoundingClientRect();
        const panel = document.getElementById('library-filters').getBoundingClientRect();
        return Boolean(title) && mark.left >= panel.right && panel.width === 216; })() &&
      getComputedStyle(document.getElementById('library-sections')).display !== 'none' &&
      localStorage.getItem('moodix.archives.filtres') === 'ouverts'`), { soon: true });
  const line = (section, value) => `#library-sections [data-section="${section}"] [data-value="${value}"]`;
  await run('type Vidéos', () => click(line('kinds', 'video')), () =>
    js(`document.querySelector('${line('kinds', 'video')}')?.getAttribute('aria-checked') === 'true'
      && document.querySelector('${line('kinds', 'all')}')?.getAttribute('aria-checked') === 'false'
      && !document.getElementById('library-reset').hidden`), { soon: true });
  // (21/12) « Default project » chosen in PROJETS of the filters.
  await run('projet dans les Archives', () => click('#library-sections [data-section="projects"] [data-value="inbox"]'), () =>
    js(`document.body.dataset.view === 'library'
      && document.querySelector('#library-sections [data-section="projects"] [data-value="inbox"]')?.getAttribute('aria-checked') === 'true'
`), { soon: true });
  // (0.6.937) « Nouvelle conversation » of the panel over the Archives: the Chat, in the project chosen there (the logo
  // did it, before it left the bar).
  await run('nouvelle conversation du projet des Archives', () => newTalkIn('Default project'), () =>
    js(`document.body.dataset.view === 'chat' && !!document.querySelector('#window-bar .onglet.ouvert')
      && document.querySelector('#window-bar .onglet.ouvert .coupe').textContent === 'Nouvelle conversation'
      && document.getElementById('thread-project-name').textContent === 'Default project'`), { soon: true });
  // (22/12, maquette « toute l'interface » : r-film-ecrit, c-film) Un film demandé au Chat se fait dans le Chat : le serveur
  // l'écrit plan par plan dans une bobine du projet, chaque plan paraît dès qu'il est écrit, puis sa demande vient au bout du
  // fil. Dans le Studio, c'est la même bobine. Le modèle et ses plans sont imités (imitateTour) ; la page, le serveur et la
  // bobine sont les vrais.
  const filmAsked = 'Fais un film de 30 secondes en trois plans sur un astronaute.',
    filmSaid = 'Je raconte un décollage, puis la Terre vue de la fusée.',
    filmCall = { id: 'call-film-1', type: 'function', function: { name: 'make_film', arguments: JSON.stringify({ request: filmAsked }) } };
  simulated = {
    replies: [
      stream([
        { choices: [{ delta: { content: filmSaid } }] },
        { local_tool_request: { kind: 'film', call: filmCall, request: filmAsked } },
        { choices: [{ delta: {}, finish_reason: 'tool_calls' }] },
      ]),
    ],
    silence: stream([{ choices: [{ delta: {}, finish_reason: 'stop' }] }]),
    arrangement: {
      arrangement: {
        say: 'Trois plans de 10 s, avec des coupes franches.',
        fill: [],
        add: ['Plan large : la fusée sur son pas de tir.', 'Plan moyen : la Terre au hublot.', 'Gros plan : le visage, casque relevé.'].map(text => ({ text, seconds: 10, link: 'cut', start: null, end: null })),
      },
      problems: [],
    },
  };
  // What these steps show at the four sizes of a window the page is made for: `fits` holds at each (said by its size
  // when it does not); with MOODIX_CHECK_SHOTS=<folder>, a picture of each is kept there, to look at.
  const filmSizes = async (name, fits) => {
    const wrong = [];
    for (const [width, height] of [[1280, 720], [1168, 788], [1440, 900], [1912, 948]]) {
      await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
      await wait(300);
      if (!(await js(fits))) wrong.push(width + ' × ' + height);
      if (process.env.MOODIX_CHECK_SHOTS) {
        const { data } = await send('Page.captureScreenshot', { format: 'png' });
        await writeFile(join(process.env.MOODIX_CHECK_SHOTS, name + '-' + width + 'x' + height + '.png'), Buffer.from(data, 'base64'));
      }
    }
    await size(1280);
    await wait(300);
    if (wrong.length) problems.push([step, 'débord', wrong.join(', ')]);
    return !wrong.length;
  };
  /** Presse le bouton `mot` de `zone`, un sélecteur : le dernier de la page. */
  const presser = (zone, mot) =>
    js(`(() => { const bouton = [...document.querySelectorAll(${JSON.stringify(zone)})].at(-1)?.querySelectorAll('button') ?? [];
      const celui = [...bouton].find(un => un.textContent.trim() === ${JSON.stringify(mot)}); celui?.click(); return Boolean(celui); })()`);
  await send('Fetch.enable', {
    patterns: [
      { urlPattern: '*/api/chat', requestStage: 'Request' },
      // (Réécriture en Rust) The turn the program of MOODIX_CHECK_SERVEUR leads in its place (imitateTour).
      { urlPattern: '*/api/tours*', requestStage: 'Request' },
      { urlPattern: '*/api/montages/arrange', requestStage: 'Request' },
      { urlPattern: '*/api/status*', requestStage: 'Response' },
    ],
  });
  await run(
    'film : demandé au Chat, ses plans écrits là, puis sa demande',
    async () => {
      await wait(600);
      await js(`(() => { const p = document.getElementById('prompt'); p.value = ${JSON.stringify(filmAsked)}; p.dispatchEvent(new Event('input', { bubbles: true })); })()`);
      return click('#send');
    },
    () =>
      js(`(() => {
        const film = document.querySelector('#messages .film'), asked = document.querySelector('#demandes .demande'),
          said = (zone, selector) => [...(zone?.querySelectorAll(selector) ?? [])].map(one => one.textContent.replaceAll('\\u00a0', ' ')).join(' | ');
        return document.body.dataset.view === 'chat' && !!film && !!asked &&
          film.closest('article').querySelector('.message-body').textContent.trim() === ${JSON.stringify(filmSaid)} &&
          said(film, '.film-numero') === '1 | 2 | 3' && said(film, '.film-prompt').startsWith('Plan large : la fusée') &&
          said(film, '.film-plan .duree') === '10.00 S | 10.00 S | 10.00 S' && said(film, '.film-compte') === '3 plans' && said(film, '.film-total') === '30.00 S' &&
          // (Cette copie n'a aucun modèle : le film se demande quand même, avec LTX 2.5.)
          said(asked, '.demande-titre') === 'Créer les 3 plans' && said(asked, '[data-cle="modele"]') === 'LTX 2.5' &&
          said(asked, '.demande-gestes .bouton') === 'Créer | Refuser | Ouvrir dans le Studio' && !film.querySelector('.creation-dite');
      })()`),
    { within: 8000 },
  );
  await run('film : ses plans dans leur colonne et sa demande entière, aux quatre tailles', () =>
    filmSizes(
      'film-1-demande',
      `(() => {
        const box = selector => document.querySelector(selector)?.getBoundingClientRect(), page = document.documentElement,
          plans = box('#messages .film-bloc'), asked = box('#demandes .demande'), area = box('#chat-area');
        return !!plans && !!asked && plans.width <= 729 && plans.left >= area.left && plans.right <= area.right &&
          asked.top >= plans.bottom && asked.top >= area.top - 1 && asked.bottom <= area.bottom + 1 &&
          page.scrollHeight <= innerHeight && page.scrollWidth <= innerWidth;
      })()`,
    ),
  );
  // (Le refus du serveur, le navigateur l'écrit aussi dans sa console, un peu après.)
  await run('film : « Créer » sans son modèle dit pourquoi, là où on l’a pressé', () => presser('#demandes', 'Créer'), async () =>
    (await js(`!!document.querySelector('#demandes .demande-phrase')?.textContent.startsWith('LTX 2.5') && !document.querySelector('#demandes .bouton').disabled`)) &&
      (await pause(200), true), { within: 5000, allowed: /\/api\/file\/film$/ });
  await run('film : « Refuser », ses plans restent à créer', () => presser('#demandes', 'Refuser'), () =>
    js(`document.getElementById('demandes').hidden && document.querySelectorAll('#messages .film-plan').length === 3 &&
      document.querySelector('#messages .film .creation-dite')?.textContent === 'Rien n’est lancé. Les plans restent là, à créer quand vous voulez.CréerModifier'`), { soon: true });
  await run('film : « Modifier » rappelle la demande, sous le film', () => presser('#messages .film', 'Modifier'), () =>
    js(`document.getElementById('demandes').hidden && document.querySelector('#messages .film > .demande .demande-titre')?.textContent === 'Créer les 3 plans' &&
      !document.querySelector('#messages .film .creation-dite')`), { soon: true });
  await run('film : « Ouvrir dans le Studio », la même bobine', () => presser('#messages .film > .demande', 'Ouvrir dans le Studio'), () =>
    js(`document.body.dataset.view === 'studio' && document.querySelectorAll('#bobine-view .montage-piece.is-todo:not(.is-sound-todo)').length === 3 &&
      !!document.querySelector('#bobine-view .bobine-nom')?.textContent.includes('astronaute')`), { within: 5000 });
  await run('film : retour au Chat, le même film', async () => {
    await click('#chat-open');
    await wait(500);
    return presser('#messages .film > .demande', 'Refuser');
  }, () => js(`document.body.dataset.view === 'chat' && document.querySelectorAll('#messages .film-plan').length === 3 && !!document.querySelector('#messages .film .creation-dite')`), { soon: true });
  // La même demande dans le petit chat du Studio : ses plans vont sur la bobine ouverte (montages/arrange), puis le même bloc
  // et la même demande, dans la fenêtre.
  const windowFilm = `(() => {
    const panel = document.getElementById('chat-panel'), film = [...panel.querySelectorAll('.film')].at(-1), asked = panel.querySelector('#demandes .demande'),
      plans = film?.querySelector('.film-bloc'), page = document.documentElement;
    if (document.body.dataset.chat !== 'open' || !plans || asked?.querySelector('.demande-titre').textContent !== 'Créer les 3 plans') return false;
    const box = panel.getBoundingClientRect(), holds = at => at.left >= box.left && at.right <= box.right;
    return film.querySelectorAll('.film-plan').length === 3 && holds(plans.getBoundingClientRect()) && holds(asked.getBoundingClientRect()) &&
      asked.getBoundingClientRect().bottom <= box.bottom && document.querySelectorAll('#bobine-view .montage-piece.is-todo:not(.is-sound-todo)').length === 3 &&
      box.left >= 0 && box.top >= 0 && box.right <= innerWidth && box.bottom <= innerHeight && page.scrollHeight <= innerHeight && page.scrollWidth <= innerWidth;
  })()`;
  await run(
    'film (petite fenêtre) : demandé dans le Studio, posé sur la bobine ouverte, puis sa demande',
    async () => {
      simulated.replies.push(
        stream([
          { choices: [{ delta: { content: 'Je pose le film sur la bobine.' } }] },
          { local_tool_request: { kind: 'film', call: { ...filmCall, id: 'call-film-2' }, request: filmAsked } },
          { choices: [{ delta: {}, finish_reason: 'tool_calls' }] },
        ]),
      );
      await click('#studio-open');
      await wait(700);
      // (A new bobine: the one of the film of the Chat keeps its three takes for the steps after these.)
      await click('#bobine-view .bobine-titre');
      await wait(200);
      await click('.bobine-menu .bobine-menu-new');
      await wait(500);
      if ((await js(`document.body.dataset.chat`)) !== 'open') await click('#agent-open');
      await wait(400);
      await js(`(() => { const p = document.getElementById('prompt'); p.value = 'Ajoute le même film à la suite.'; p.dispatchEvent(new Event('input', { bubbles: true })); })()`);
      return click('#send');
    },
    () => js(windowFilm),
    { within: 8000 },
  );
  await run('film (petite fenêtre) : aux quatre tailles', () => filmSizes('film-4-fenetre', windowFilm));
  await run('film (petite fenêtre) : Échap la replie, de retour dans le Chat', async () => {
    await key('Escape', 'Escape', 27);
    await wait(300);
    return click('#chat-open');
  }, view('chat'), { soon: true });
  simulated = null;
  // (Réécriture en Rust) The model no longer imitated: the page served by MOODIX_CHECK_SERVEUR follows the status on the
  // stream of events and never asks /api/status again by itself; the server says its own once more.
  await development('essai/statut', {});
  await send('Fetch.disable');
  await run('film : nouvelle conversation après lui, rien ne s’y demande', () => newTalk(), () =>
    js(`document.body.dataset.view === 'chat' && !document.querySelector('#messages .film') && document.getElementById('demandes').hidden`), { soon: true });
  // Its conversation read again from the disk: both films as their bobines are now, and nothing asked again by itself.
  await run(
    'film : la conversation rouverte, « 3 plans à créer. »',
    async () => (await reloaded()) && talkInPanel('astronaute'),
    () =>
      js(`(() => {
        const films = [...document.querySelectorAll('#messages .film')], last = films.at(-1);
        return films.length === 2 && last.querySelectorAll('.film-plan').length === 3 && last.querySelector('.creation-dite')?.textContent === '3 plans à créer.CréerModifier' &&
          document.getElementById('demandes').hidden && !document.querySelector('#messages .creation');
      })()`),
    { within: 8000 },
  );
  await run('film : nouvelle conversation', () => newTalk(), () => js(`document.body.dataset.view === 'chat' && !document.querySelector('#messages .film')`), { soon: true });
  // (0.6.943) Remarks about two takes: what Moodix AI understood of each, « Valider », its answer; then the conversation
  // read again from the disk, which says what was validated. The model is simulated, the page and the server are the
  // real ones: the blocks were only looked at drawn by hand, and the server kept no conversation that held such a call.
  const remarks = [
      { take: 1, understood: 'À garder.' },
      // (The longest it may be: read whole, 21/12.)
      { take: 2, understood: ('Plus sombre, avec la lumière qui vient de la gauche et le ciel moins blanc derrière le phare ; garder le bateau où il est, sans rien changer aux vagues, et rendre la pierre un peu plus chaude vers le bas.').slice(0, 200) },
    ],
    remarksCall = {
      id: 'call-remarks-1',
      type: 'function',
      function: { name: 'confirm_remarks', arguments: JSON.stringify({ items: remarks }) },
    };
  simulated = {
    replies: [
      stream([
        { local_tool_request: { kind: 'remarks', call: remarksCall, items: remarks } },
        { choices: [{ delta: {}, finish_reason: 'tool_calls' }] },
      ]),
      stream([{ choices: [{ delta: { content: 'C’est noté.' } }] }, { choices: [{ delta: {}, finish_reason: 'stop' }] }]),
    ],
    silence: stream([{ choices: [{ delta: {}, finish_reason: 'stop' }] }]),
  };
  await send('Fetch.enable', {
    patterns: [
      { urlPattern: '*/api/chat', requestStage: 'Request' },
      // (Réécriture en Rust) The turn the program of MOODIX_CHECK_SERVEUR leads in its place (imitateTour).
      { urlPattern: '*/api/tours*', requestStage: 'Request' },
      { urlPattern: '*/api/status*', requestStage: 'Response' },
    ],
  });
  const remarksBlock = '#chat-form .interroge';
  await run(
    'Demandes : des remarques sur deux prises, ce qu’il en a compris à valider',
    async () => {
      await wait(600);
      await js(`(() => { const p = document.getElementById('prompt'); p.value = 'Relecture : [Prise 1] j’aime bien. [Prise 2] trop claire.'; p.dispatchEvent(new Event('input', { bubbles: true })); })()`);
      return click('#send');
    },
    () =>
      js(`(() => {
        const block = document.querySelector('${remarksBlock}'),
          lines = [...(block?.querySelectorAll('.interroge-remarque') ?? [])].map(take =>
            take.querySelector('.interroge-numero').textContent + ' : ' + take.querySelector('textarea').value);
        return block?.getAttribute('aria-busy') !== 'true' && lines.join(' | ') === ${JSON.stringify(remarks.map(({ take, understood }) => `Prise ${take} : ${understood}`).join(' | '))} &&
          [...block.querySelectorAll('textarea')].every(field => field.scrollHeight <= field.clientHeight + 1) &&
          block.querySelector('.interroge-reponse').checkVisibility() && block.getBoundingClientRect().right <= innerWidth &&
          !document.getElementById('prompt').checkVisibility() && document.getElementById('cancel').checkVisibility() && document.getElementById('demandes').hidden;
      })()`),
    { within: 8000 },
  );
  // (Venue d'elle-même, une question n'entend rien le temps d'être vue.)
  await run('Demandes : « C’est ça », Moodix AI répond', () => wait(800).then(() => click(remarksBlock + ' .interroge-reponse')), () =>
    js(`document.querySelector('${remarksBlock}') === null && document.getElementById('prompt').checkVisibility() && [...document.querySelectorAll('#messages .message-body')].some(body => body.textContent.trim() === 'C’est noté.') &&
      document.getElementById('cancel').hidden && document.getElementById('notice').hidden !== false`), { within: 8000 });
  simulated = null;
  // (Réécriture en Rust) The model no longer imitated: the page served by MOODIX_CHECK_SERVEUR follows the status on the
  // stream of events and never asks /api/status again by itself; the server says its own once more.
  await development('essai/statut', {});
  await send('Fetch.disable');
  await run(
    'Demandes : la conversation rouverte dit les remarques validées',
    () => newTalk().then(() => wait(700)).then(() => talkInPanel('Relecture')),
    () =>
      js(`[...document.querySelectorAll('#messages .message.assistant .message-body')].map(body => body.textContent.trim()).join(' | ') ===
        'Remarques validées : prises 1 et 2. | C’est noté.'`),
    { within: 5000 },
  );
  await run('Demandes : nouvelle conversation après elles', () => newTalk(), () =>
    js(`document.body.dataset.view === 'chat' && !document.querySelector('#messages > article')`), { soon: true });
  // Typed with a real key, as a person does: the page has had a gesture of its user, so that its
  // « Quitter la page ? » (a draft in the box) may show at the reload below (Ctrl+B gave it that
  // gesture until 0.6.1; Escape never does).
  await run('« # » dans la saisie', async () => {
    await js(`(() => { const p = document.getElementById('prompt'); p.value = ''; p.focus(); return true; })()`);
    await send('Input.dispatchKeyEvent', { type: 'keyDown', key: '#', text: '#', unmodifiedText: '#' });
    await send('Input.dispatchKeyEvent', { type: 'keyUp', key: '#' });
    return js(`document.getElementById('prompt').value === '#'`);
  });
  await run('Configuration', () => click('#settings-open'), dialog('settings'), { soon: true });
  // (22/12, maquette) La boule est là aussi, devant la page des Paramètres ; son petit chat s'y ouvre, Échap le replie d'abord.
  const surLaBoule = `(() => { const b = document.getElementById('agent-open').getBoundingClientRect();
    return document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2)?.closest('#agent-open') !== null; })()`;
  await run('Configuration : la boule y est, ouverte depuis le Chat', async () => true, () =>
    js(`document.body.dataset.view === 'chat' && document.getElementById('agent-open').checkVisibility({ visibilityProperty: true }) && ${surLaBoule}`), { within: 1500 });
  await run('Configuration : le petit chat s’ouvre par-dessus, Échap le replie, la page des Paramètres reste', async () => {
    await click('#agent-open');
    if (!(await until(() => js(`document.body.dataset.chat === 'open' && document.activeElement?.id === 'prompt' && document.getElementById('chat-panel').parentNode === document.body &&
      document.getElementById('prompt').placeholder === 'Écrivez à Moodix…'`), 1500))) return false;
    // (Une bulle à l'écran, ou la liste du « # » écrit plus haut, prennent le premier Échap.)
    for (let fois = 0; fois < 3 && (await js(`document.body.dataset.chat === 'open'`)); fois++) {
      await key('Escape', 'Escape', 27);
      await wait(150);
    }
    return true;
  }, () => js(`document.body.dataset.chat !== 'open' && document.getElementById('settings').open && document.activeElement?.id === 'agent-open'`), { within: 1500 });
  // (0.6.452, D12) Paramètres › Moodix AI › Dictée: its model to download with its licence, « Essayer » greyed until it is
  // there, the microphone in one of our lists (every step checks them all), Français chosen, no choice of where it
  // runs (Léo, 23/12), the ten segments of the level.
  // (0.6.658) In one line in Moodix AI (« Télécharger » there in the place of « Essayer » until the model is there), the
  // rest in its page, behind its icon Réglages.
  await run('Configuration : la Dictée', () => click('#dictation-open'), () =>
    js(`(() => {
      const panel = document.getElementById('settings-panel-ai'), section = document.getElementById('dictation-settings'), trial = document.getElementById('dictation-try'),
        page = panel?.querySelector('[data-settings-page="dictee"]');
      if (!panel || panel.hidden || !panel.contains(section) || !page || page.hidden) return false;
      const languages = [...document.querySelectorAll('#dictation-language > [role="radio"]')],
        chosen = list => list.filter(choice => choice.getAttribute('aria-checked') === 'true').map(choice => choice.dataset.value).join();
      return document.getElementById('dictation-get').textContent === 'Télécharger' && /^Qwen3-ASR 1\\.7B, d’Alibaba · [\\d,]+ Go à télécharger · Apache 2\\.0$/.test(document.getElementById('dictation-model').textContent) &&
        trial.disabled && trial.hidden && document.getElementById('dictation-get-line').textContent === 'Télécharger' && !document.getElementById('dictation-get-line').hidden &&
        /^d’Alibaba · [\\d,]+ Go à télécharger · Apache 2\\.0$/.test(document.getElementById('dictation-line-sub').textContent) &&
        languages.length === 3 && chosen(languages) === 'fr' && !document.getElementById('dictation-place') &&
        document.getElementById('dictation-mic').classList.contains('glass-select-native') && Boolean(page.querySelector('button.glass-select')) && document.querySelectorAll('#dictation-meter > i').length === 10;
    })()`), { within: 2500 });
  await run('Configuration : la Dictée, « ‹ Moodix AI »', () => click('#settings-panel-ai [data-settings-page="dictee"] [data-settings-back]'), () =>
    js(`document.getElementById('settings-panel-ai').dataset.page === '' && document.activeElement?.id === 'dictation-open'`), { within: 2000 });
  // (0.6.656-0.6.660) Paramètres › Moodix AI (maquette du 05/12): « Vos LLM », a LLM a line with one badge (LOCAL or
  // CLOUD), its mono line and its icon Réglages; the page of a LLM, « ‹ Moodix AI » back; Ajouter un LLM (nothing
  // advised in this copy: no block); the cards of the accounts, never an e-mail address; a server at an address, its
  // list of services dressed; the global instructions in the page, named « Consignes globales ». Then each of its
  // pages whole, without scrolling, at the four sizes.
  const aiPage = name => `document.getElementById('settings-panel-ai').dataset.page === ${JSON.stringify(name)}`;
  await run('Moodix AI : vos LLM, un badge, une ligne mono, Réglages', () => click('#settings-tab-ai'), () =>
    js(`(() => {
      const rows = [...document.querySelectorAll('#llm-list > .llm-row')];
      return ${aiPage('')} && rows.length >= 1 && rows.every(row => ['LOCAL', 'CLOUD'].includes(row.querySelector('.llm-badge')?.textContent) &&
        row.querySelectorAll('.llm-badge, .llm-tag').length === 1 && row.querySelector('.llm-path')?.textContent &&
        row.querySelector('button.llm-settings[aria-label^="Réglages de "]')) &&
        document.querySelector('label[for="global-instructions"]')?.textContent === 'Consignes globales' && !document.getElementById('llm-pages') &&
        // Le choisi en tête, sur toute la largeur.
        rows.every(row => !row.classList.contains('is-chosen') || (row === rows[0] && row.classList.contains('is-head')));
    })()`), { within: 2500 });
  await run('Moodix AI : « Chercher un LLM » ne montre que ce qui répond, et le dit quand rien ne répond', () =>
    js(`(() => { const field = document.getElementById('llm-search'); field.value = 'aucun modèle de ce nom';
      field.dispatchEvent(new Event('input')); return true; })()`), async () => {
    const vide = await js(`!document.getElementById('llm-none').hidden &&
      [...document.querySelectorAll('#llm-list > .llm-row:not(.is-head)')].every(row => row.hidden)`);
    await js(`(() => { const field = document.getElementById('llm-search'); field.value = ''; field.dispatchEvent(new Event('input')); return true; })()`);
    return vide && (await js(`document.getElementById('llm-none').hidden`));
  }, { within: 2000 });
  // (22/12) Les Autorisations (maquette « toute l'interface ») : deux cartes-onglets (Création, Agent) et une pastille
  // par fournisseur connecté ; le menu d'une pastille (le système de menus de la page), l'option cachée du clic droit,
  // sept fournisseurs sur plusieurs lignes, et le mouvement : seules les lignes de code de la carte Agent choisie
  // bougent (la nuit de l'autre : tests/autorisations.mjs), aucune quand moins d'animations est demandé.
  const bloc = `document.getElementById('autorisations')`,
    pastilles = `[...document.querySelectorAll('#autorisations .autorisations-pastille')]`,
    menuOuvert = `document.querySelector('.autorisations-menu:popover-open')`,
    dansLaFenetre = element => `(() => { const r = ${element}.getBoundingClientRect();
      return r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight; })()`,
    // Les connexions de l'essai, posées par l'API comme « Ajouter » le ferait (aucune clé, rien n'est appelé).
    connexions = (quoi, saisies) => js(`(async () => {
      const { token } = await (await fetch('/api/bootstrap?brief=1')).json(),
        dire = (route, corps) => fetch('/api/remote/' + route, { method: 'POST', headers: { Authorization: 'Bearer ' + token,
          'Content-Type': 'application/json' }, body: JSON.stringify(corps) }).then(r => r.json());
      if (${JSON.stringify(quoi)} === 'poser') for (const saisie of ${JSON.stringify(saisies)}) await dire('save', saisie);
      else for (const item of (await (await fetch('/api/remote', { headers: { Authorization: 'Bearer ' + token } })).json()).connections)
        await dire('remove', { id: item.id });
      document.getElementById('settings').close();
      await new Promise(requestAnimationFrame);
      document.getElementById('settings-open').click();
      document.getElementById('settings-tab-ai').click();
      return true;
    })()`);
  await run('Moodix AI : les Autorisations, deux cartes, vos LLM locaux seuls, le bloc entier', async () => true, () =>
    js(`(() => {
      const section = ${bloc}.closest('.settings-block'), cartes = [...${bloc}.querySelectorAll('[role="tab"]')],
        boite = ${bloc}.getBoundingClientRect(), liste = ${pastilles};
      return section.querySelector('h3').textContent === 'Autorisations' &&
        section.querySelector('.help-tip').dataset.help === 'Ce que Moodix AI fait sans vous demander, service par service.' &&
        !document.getElementById('capacity-agent') && !document.getElementById('agent-accords') &&
        cartes.map(carte => carte.textContent).join('|') === 'Création|Agent' &&
        cartes.every(carte => Math.round(carte.getBoundingClientRect().height) === 175) &&
        cartes[1].getAttribute('aria-selected') === 'true' && cartes[0].getAttribute('aria-selected') === 'false' &&
        liste.length === 1 && liste[0].textContent === 'Vos LLM locauxDans le Workspace' &&
        Math.round(boite.height) === Math.round(14 + 174.5 + 12 + 42 + 14) &&
        getComputedStyle(${bloc}.querySelector('.autorisations-code i')).animationName === 'autorisations-ligne' &&
        // La nuit de la Création est dessinée : un carré de sa lune.
        (() => { const nuit = ${bloc}.querySelector('canvas.lune'), [r, v, b] = nuit.getContext('2d').getImageData(Math.round(nuit.width * 28.5 / 44), Math.round(nuit.height * 0.55), 1, 1).data;
          return r > 236 && v > 218 && b > 222; })() &&
        getComputedStyle(${bloc}).borderTopLeftRadius === '2px';
    })()`), { within: 2500 });
  await run('Moodix AI : le menu d’une pastille, trois choix, dans la fenêtre ; « Tout autoriser » se garde, son signe plein, sans ambre', async () => {
    await click('#autorisations .autorisations-choix');
    await until(() => js(`Boolean(${menuOuvert})`), 1500);
    const choix = await js(`[...${menuOuvert}.querySelectorAll('.autorisations-option')].map(o => o.textContent).join('|')`);
    if (choix !== 'Toujours demanderIl demande, sauf pour lire le projet|Dans le WorkspaceLibre dans le projet, sauf les commandes|Tout autoriserIl ne demande plus rien') return false;
    if (!(await js(dansLaFenetre(menuOuvert)))) return false;
    // Au clavier : le choix actuel a le focus, la flèche descend, Entrée choisit.
    await key('ArrowDown', 'ArrowDown', 40);
    if (!(await js(`document.activeElement?.textContent.startsWith('Tout autoriser')`))) return false;
    await press('Enter', 'Enter', 13, '\r');
    return true;
  }, () =>
    js(`(() => {
      const bouton = document.querySelector('#autorisations .autorisations-choix');
      return !${menuOuvert} && bouton.textContent === 'Tout autoriser' &&
        getComputedStyle(bouton.querySelector('.signe')).backgroundColor === 'rgb(238, 232, 222)' &&
        ['rgb(194, 190, 182)', 'rgb(238, 232, 222)'].includes(getComputedStyle(bouton).color);
    })()`), { within: 3000 });
  await run('Moodix AI : le niveau remis « Dans le Workspace » ; Échap referme le menu sur son bouton', async () => {
    await click('#autorisations .autorisations-choix');
    await until(() => js(`Boolean(${menuOuvert})`), 1500);
    await key('Escape', 'Escape', 27);
    if (await js(`Boolean(${menuOuvert}) || !document.activeElement?.classList.contains('autorisations-choix')`)) return false;
    await click('#autorisations .autorisations-choix');
    await until(() => js(`Boolean(${menuOuvert})`), 1500);
    return js(`(() => { [...${menuOuvert}.querySelectorAll('.autorisations-option')][1].click(); return true; })()`);
  }, () => js(`document.querySelector('#autorisations .autorisations-choix').textContent === 'Dans le Workspace'`), { within: 3000 });
  await run('Moodix AI : le clic droit sur une carte, « Désactiver », Échap', async () => {
    await js(`${bloc}.querySelector('[role="tab"]').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }))`);
    await until(() => js(`Boolean(${menuOuvert})`), 1500);
    if ((await js(`${menuOuvert}.textContent`)) !== 'Désactiver') return false;
    await key('Escape', 'Escape', 27);
    return true;
  }, () => js(`!${menuOuvert} && !${bloc}.querySelector('.is-eteinte')`), { within: 2000 });
  await run('Moodix AI : sept fournisseurs, sur plusieurs lignes, rien ne dépasse ; un menu près du bord droit reste dans la fenêtre', () =>
    connexions('poser', [
      { preset: 'custom', name: 'Serveur', baseUrl: 'http://192.168.1.20/v1', model: 'q' },
      { preset: 'custom', name: 'Mistral', baseUrl: 'https://api.mistral.ai/v1', model: 'a' },
      { preset: 'custom', name: 'Groq', baseUrl: 'https://api.groq.com/openai/v1', model: 'b' },
      { preset: 'custom', name: 'OpenAI', baseUrl: 'https://api.openai.com/v1', model: 'c' },
      { preset: 'custom', name: 'Un service au nom assez long pour couper', baseUrl: 'https://exemple.example.com/v1', model: 'd' },
      { preset: 'ollama', name: 'Ollama', baseUrl: 'http://127.0.0.1:11434/v1', model: 'e' },
    ]), async () => {
    // Trop haute pour la fenêtre, la zone des pastilles défile dans son bloc, par lignes entières : jamais la page.
    const tient = await js(`(() => {
      const liste = ${pastilles}, boite = ${bloc}.getBoundingClientRect(), body = document.getElementById('settings-body'),
        zone = ${bloc}.querySelector('.autorisations-pastilles'),
        lignes = new Set(liste.map(p => Math.round(p.getBoundingClientRect().top)));
      return liste.length === 7 && lignes.size >= 2 && liste.every(p => { const r = p.getBoundingClientRect();
        return r.left >= boite.left && r.right <= boite.right; }) && body.scrollWidth <= body.clientWidth + 1 &&
        document.documentElement.scrollHeight <= innerHeight + 1 &&
        zone.getBoundingClientRect().bottom <= boite.bottom && (zone.clientHeight + 8) % 50 === 0 &&
        liste[1].querySelector('.autorisations-adresse')?.textContent === '192.168.1.20' &&
        liste.map(p => p.querySelector('.autorisations-choix').textContent).join('|') ===
          'Dans le Workspace|Dans le Workspace|Toujours demander|Toujours demander|Toujours demander|Toujours demander|Dans le Workspace';
    })()`);
    if (!tient) return false;
    // La dernière pastille de la première ligne, la plus à droite : son menu reste dans la fenêtre.
    await js(`(() => { const liste = ${pastilles}, haut = Math.round(liste[0].getBoundingClientRect().top);
      liste.filter(p => Math.round(p.getBoundingClientRect().top) === haut).at(-1).querySelector('.autorisations-choix').click(); return true; })()`);
    await until(() => js(`Boolean(${menuOuvert})`), 1500);
    const dedans = await js(dansLaFenetre(menuOuvert));
    await key('Escape', 'Escape', 27);
    return dedans;
  }, { within: 4000 });
  await run('Moodix AI : l’onglet Création, vos modèles locaux seuls, « Demander » au départ ; le code de l’autre est arrêté', () =>
    click('#autorisations-creation'), () =>
    js(`(() => {
      const liste = ${pastilles};
      return document.getElementById('autorisations-creation').getAttribute('aria-selected') === 'true' && liste.length === 1 &&
        liste[0].textContent === 'Vos modèles locauxDemander' &&
        getComputedStyle(${bloc}.querySelector('.autorisations-code i')).animationName === 'none';
    })()`), { within: 2500 });
  await run('Moodix AI : moins d’animations demandé, le code de la carte Agent ne bouge plus', async () => {
    await click('#autorisations-agent');
    await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
    return true;
  }, async () => {
    const fixes = await js(`(() => { const lignes = [...${bloc}.querySelectorAll('.is-choisie .autorisations-code i')];
      return lignes.length === 15 && lignes.every(element => element.getAnimations().every(un => un.playState === 'finished')); })()`);
    await send('Emulation.setEmulatedMedia', { features: [] });
    return fixes;
  }, { within: 2000 });
  await run('Moodix AI : les connexions de l’essai retirées, vos LLM locaux seuls', () => connexions('retirer'), () =>
    js(`${pastilles}.length === 1`), { within: 4000 });
  await run('Moodix AI : « Arrêter » sur la ligne du LLM local choisi seulement, à droite de ses réglages', async () => {}, () =>
    js(`(() => {
      const rows = [...document.querySelectorAll('#llm-list > .llm-row')];
      return rows.every(row => {
        const stop = row.querySelector('.llm-line-stop'),
          chosen = row.classList.contains('is-chosen') && row.dataset.line.startsWith('local:');
        if (!chosen) return !stop;
        const at = stop.getBoundingClientRect(), settings = row.querySelector('.llm-settings').getBoundingClientRect();
        return stop.getAttribute('aria-disabled') === 'true' && settings.right <= at.left && at.width > 0;
      }) && rows.some(row => row.querySelector('.llm-line-stop'));
    })()`), { within: 2500 });
  await run('Moodix AI : la page d’un LLM, sa mémoire et son calcul', () => tap('#llm-list > .llm-row button.llm-settings'), () =>
    js(`${aiPage('llm')} && document.getElementById('llm-page-title').textContent.length > 0 &&
      document.querySelectorAll('#compute-segments > [role="radio"]').length === 3 && !document.getElementById('context-size').disabled &&
      document.getElementById('llm-stop').hidden &&
      document.activeElement?.matches('[data-settings-back]')`), { within: 2500 });
  // (0.6.732) The focus back on the icon Réglages of its line, as on any button that opened a sub-page.
  await run('Moodix AI : « ‹ Moodix AI » ramène à l’onglet, le focus sur Réglages', () =>
    click('#settings-panel-ai [data-settings-page="llm"] [data-settings-back]'), () =>
    js(`${aiPage('')} && Boolean(document.activeElement?.matches('#llm-list button.llm-settings'))`), { within: 2000 });
  // La page d'un LLM jamais ouverte s'ouvre écrite depuis la recherche (elle venait sans titre ni modèle).
  await run('Moodix AI : « Ouvrir » un réglage de mémoire ouvre la page du LLM, écrite', () =>
    js(`(() => { document.getElementById('llm-page-title').textContent = '';
      const input = document.getElementById('settings-search'); input.value = 'memoire'; input.dispatchEvent(new Event('input'));
      const row = [...document.querySelectorAll('#settings-found .settings-found-row')].find(row => row.querySelector('.settings-found-name').textContent === 'Où il tourne');
      row?.querySelector('button').click(); return Boolean(row); })()`), () =>
    js(`${aiPage('llm')} && document.getElementById('llm-page-title').textContent.length > 0`), { within: 2500 });
  await run('Moodix AI : revenu de la page trouvée, à l’onglet', () => click('#settings-panel-ai [data-settings-page="llm"] [data-settings-back]'), () =>
    js(aiPage('')), { within: 2000 });
  // (0.6.790) Ajouter un LLM: three gestures, each a row clicked whole (no title that lists them, no button at the end
  // of a row), the folder of the LLMs an icon beside the file; no page of accounts (they are lines of « Vos LLM »).
  const addPage = `document.querySelector('#settings-panel-ai [data-settings-page="ajout"]')`;
  await run('Moodix AI : Ajouter un LLM, trois gestes, le modèle conseillé que cette machine tient', () => click('#llm-add-open'), () =>
    js(`(() => {
      const page = ${addPage}, home = document.getElementById('llm-home-open');
      // What is advised depends on the machine of the check: nothing, or one model, its licence said first.
      const advice = document.getElementById('llm-advice');
      return ${aiPage('ajout')} && (advice.hidden || (advice.querySelectorAll('.llm-advice-name').length === 1 && /Licence /.test(advice.textContent))) &&
        !document.getElementById('add-llm').disabled &&
        [...page.querySelectorAll('button.llm-way-go')].map(way => way.id).join() === 'add-llm,llm-add-account,add-api' &&
        [...page.querySelectorAll('.llm-way-name')].map(name => name.textContent).join('|') === 'Un fichier .gguf|Un compte|Un serveur à une adresse' &&
        !page.querySelector('.llm-ways h3, .llm-ways .secondary') && !document.getElementById('llm-accounts') &&
        home.getAttribute('aria-label') === 'Ouvrir le dossier des LLM' && /LLMs\\W*$/.test(home.dataset.path) &&
        // Its bubble (the page takes the title of an element for it): where the folder is, or why it is greyed.
        (home.dataset.tip || home.title).length > 20 &&
        document.getElementById('llm-add-account-names').textContent === 'ChatGPT, Claude, OpenRouter' &&
        document.getElementById('llm-add-status').hidden;
    })()`), { within: 2500 });
  // « Un fichier .gguf »: the window of the system is never opened by the check (what it would answer is given in
  // its place); the rest is the real page and the real server. Nothing chosen: nothing happens. A file that is no
  // LLM: said under the row. A LLM: in « Vos LLM » at once, its line marked, the focus on its round, never chosen
  // for the chat by that, and no page to fill.
  const answered = (route, status, body) => js(`(() => {
    window.__reach ??= window.fetch;
    window.fetch = (address, options) => new RegExp(${JSON.stringify(`/api/${route}(\\?|$)`)}).test(String(address?.url ?? address))
      ? Promise.resolve(new Response(${JSON.stringify(JSON.stringify(body))}, { status: ${status}, headers: { 'Content-Type': 'application/json' } }))
      : window.__reach(address, options);
    return true;
  })()`);
  const reached = () => js(`(() => { if (window.__reach) window.fetch = window.__reach; return true; })()`);
  const llmNames = `[...document.querySelectorAll('#llm-list > .llm-row .llm-name')].map(name => name.textContent).join('|')`;
  const llmsBefore = await js(llmNames);
  await mkdir(join(data, 'ajout'));
  await writeFile(join(data, 'ajout', 'notes.gguf'), 'x');
  await writeFile(join(data, 'ajout', 'Essai-Q4.gguf'), Buffer.from([71, 71, 85, 70, 3, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]));
  await run('Ajouter un LLM : aucun fichier choisi, rien ne change', async () => (await answered('files/choose', 200, { path: '' })) && click('#add-llm'), () =>
    js(`${aiPage('ajout')} && document.activeElement?.id === 'add-llm' && !document.getElementById('add-llm').disabled &&
      document.getElementById('llm-add-status').hidden && ${llmNames} === ${JSON.stringify(llmsBefore)}`), { within: 2500 });
  await run('Ajouter un LLM : un fichier qui n’est pas un LLM, dit sous sa ligne', async () =>
    (await answered('files/choose', 200, { path: join(data, 'ajout', 'notes.gguf') })) && click('#add-llm'), () =>
    js(`${aiPage('ajout')} && !document.getElementById('llm-add-status').hidden &&
      document.getElementById('llm-add-status').textContent === '« notes.gguf » n’est pas un fichier GGUF lisible.' &&
      ${llmNames} === ${JSON.stringify(llmsBefore)}`), { within: 2500, allowed: /\/api\/models\/locate$/ });
  await run('Ajouter un LLM : le fichier choisi est dans « Vos LLM » aussitôt, sa ligne marquée', async () =>
    (await answered('files/choose', 200, { path: join(data, 'ajout', 'Essai-Q4.gguf') })) && click('#add-llm'), () =>
    js(`(() => {
      const row = [...document.querySelectorAll('#llm-list > .llm-row')].find(line => line.querySelector('.llm-name').textContent === 'Essai-Q4');
      return ${aiPage('')} && !!row && row.dataset.line.startsWith('local:') && row.classList.contains('is-found') && !row.classList.contains('is-chosen') &&
        document.activeElement === row.querySelector('.llm-pick') && document.getElementById('llm-add-status').hidden &&
        !document.getElementById('settings-unsaved')?.open;
    })()`), { within: 4000 });
  await run('Ajouter un LLM : le même fichier encore, sa ligne montrée, rien de doublé', async () => {
    await click('#llm-add-open');
    return click('#add-llm');
  }, () =>
    js(`${aiPage('')} && [...document.querySelectorAll('#llm-list > .llm-row .llm-name')].filter(name => name.textContent === 'Essai-Q4').length === 1 &&
      Boolean(document.querySelector('#llm-list > .llm-row.is-found'))`), { within: 4000 });
  await reached();
  // (0.6.791) « Un compte » opens a sub-page of Moodix AI (before, a page of Paramètres › Cloud: the bar at the left
  // went to another tab): the fiches of the accounts still to connect (remote-llm-ui.mjs, the pieces Cloud takes too),
  // a name, a few words and its button each, no round, no field; its « ‹ » named « Ajouter un LLM » leads back to the
  // row clicked. None of its buttons is clicked here (they open the browser, or install a library).
  const aiTab = `document.querySelector('#settings-tabs [aria-selected="true"]')?.dataset.settingsTab === 'ai'`;
  await run('Moodix AI : « Un compte » ouvre sa page dans Moodix AI, les trois comptes, « ‹ Ajouter un LLM »', async () => {
    await click('#llm-add-open');
    return click('#llm-add-account');
  }, () =>
    js(`(() => {
      const cards = document.getElementById('llm-account-cards'), fiches = [...cards.children], back = document.getElementById('account-back');
      return ${aiTab} && ${aiPage('compte')} && document.getElementById('account-title').textContent === 'Un compte' &&
        fiches.map(fiche => fiche.dataset.account).join() === 'chatgpt,claude,openrouter' &&
        fiches.map(fiche => fiche.querySelector('.llm-fiche-name').textContent).join('|') === 'ChatGPT|Claude|OpenRouter' &&
        fiches.every(fiche => fiche.querySelector('.llm-fiche-said').textContent.length > 10 &&
          fiche.querySelectorAll('.provider-actions button').length === 1 &&
          Math.round(fiche.querySelector('.provider-actions button').getBoundingClientRect().height) === 34) &&
        !cards.querySelector('.llm-pick, input') && !cards.classList.contains('is-one') &&
        back.textContent.trim() === 'Ajouter un LLM' && back.getAttribute('aria-label') === 'Revenir à Ajouter un LLM' &&
        document.activeElement === back;
    })()`), { within: 2500 });
  await run('Moodix AI : « ‹ Ajouter un LLM » ramène à la ligne « Un compte », sans quitter l’onglet', () => click('#account-back'), () =>
    js(`${aiTab} && ${aiPage('ajout')} && document.activeElement?.id === 'llm-add-account' &&
      document.getElementById('settings-panel-cloud').hidden`), { within: 2500 });
  // Échap leaves it as its « ‹ ». (Paramètres › Cloud keeps its own pages, « ‹ Cloud », everything that is added:
  // « Cloud : sans compte… » above, and tests/cloud-settings.mjs.)
  await run('Moodix AI : Échap dans la page d’un compte, retour à Ajouter un LLM', async () => {
    if (!(await click('#llm-add-account')) || !(await js(aiPage('compte')))) return false;
    await key('Escape', 'Escape', 27);
    return true;
  }, () => js(`${aiTab} && ${aiPage('ajout')} && document.activeElement?.id === 'llm-add-account'`), { within: 2500 });
  await run('Moodix AI : un serveur à une adresse, sa liste habillée', () => click('#add-api'), () =>
    js(`${aiPage('adresse')} && document.getElementById('api-preset').classList.contains('glass-select-native') &&
      Boolean(document.querySelector('#settings-panel-ai [data-settings-page="adresse"] button.glass-select')) &&
      // (0.6.771) Its fields of 40 px within their lines, their text away from their edge.
      ['api-url', 'api-key', 'api-model'].every(id => {
        const field = document.getElementById(id), style = field && getComputedStyle(field);
        return style && Math.round(field.getBoundingClientRect().height) === 40 && parseFloat(style.paddingLeft) >= 8;
      }) &&
      // (0.6.790) A new one: « Ajouter » and « Annuler »; its « ‹ » named by the page it was opened from.
      document.getElementById('api-back').textContent.trim() === 'Ajouter un LLM' && document.getElementById('api-save').textContent === 'Ajouter' &&
      ['api-save', 'api-cancel', 'api-test'].every(id => document.getElementById(id).getClientRects().length) &&
      !document.querySelector('#settings-panel-ai datalist')`), { within: 2500 });
  await run('Moodix AI : l’adresse laissée, retour à Ajouter un LLM', () => click('#api-back'), () =>
    js(`${aiPage('ajout')} && document.activeElement?.id === 'add-api'`), { within: 2000 });
  // « Ajouter » adds the server at once and asks it for the chat; what refuses that choice (here, an answer given in
  // the place of the server: the chat of the check never changes of model) is said on its line, where the eye is.
  await run('Moodix AI : un serveur ajouté est dans « Vos LLM » aussitôt ; un choix refusé se dit sur sa ligne', async () => {
    await answered('remote/select', 409, { error: 'Attendez la fin de l’opération en cours.' });
    await click('#add-api');
    await js(`(() => {
      for (const [id, value] of [['api-url', 'http://127.0.0.1:9/v1'], ['api-model', 'essai']]) {
        const field = document.getElementById(id);
        field.value = value;
        field.dispatchEvent(new Event('input', { bubbles: true }));
      }
      return true;
    })()`);
    return click('#api-save');
  }, () =>
    js(`(() => {
      const row = document.querySelector('#llm-list > .llm-row[data-line^="service:"]'), said = row?.querySelector('.llm-path');
      return ${aiPage('')} && !!row && row.classList.contains('is-refused') && !row.classList.contains('is-chosen') &&
        said.textContent === 'Attendez la fin de l’opération en cours.' && said.getAttribute('role') === 'alert' &&
        !document.getElementById('settings-unsaved')?.open;
    })()`), { within: 4000 });
  await reached();
  // One of the list: no button to save it, a field changed is saved as it changes; « Retirer » takes it away.
  await run('Moodix AI : un serveur de la liste, un champ changé s’enregistre seul', async () => {
    await click('#llm-list > .llm-row[data-line^="service:"] button.llm-settings');
    return js(`(() => {
      const field = document.getElementById('api-model');
      if (!${aiPage('adresse')} || ['api-save', 'api-cancel'].some(id => document.getElementById(id).getClientRects().length)) return false;
      field.value = 'essai-2';
      field.dispatchEvent(new Event('input', { bubbles: true }));
      field.dispatchEvent(new Event('change', { bubbles: true }));
      return true;
    })()`);
  }, () => js(`document.getElementById('api-status').textContent === 'Enregistré.' && document.getElementById('api-back').textContent.trim() === 'Moodix AI'`),
  { within: 3000 });
  await run('Moodix AI : le serveur retiré, « Vos LLM » comme avant lui', async () => (await click('#api-remove')) && accepter('Retirer'), () =>
    js(`${aiPage('')} && !document.querySelector('#llm-list > .llm-row[data-line^="service:"]')`), { within: 3000 });
  // « Avancé » : deviner les mots suivants et la mémoire de la conversation, gardés pour ce LLM (ici aucune
  // création ne tourne : pendant une création, toute sa page est verrouillée).
  const advancedKept = () => js(`(async () => {
    const token = (await (await fetch('/api/bootstrap?brief=1')).json()).token;
    const library = await (await fetch('/api/models', { headers: { Authorization: 'Bearer ' + token } })).json();
    return Object.values(library.settings || {}).filter(kept => kept.mtp === 'never' && kept.kvCache === 'q8').length;
  })()`);
  const advancedPick = (mtp, kv) => js(`(() => { if (document.getElementById('config-fields').disabled) return false;
    document.querySelector('.llm-advanced').open = true;
    document.querySelector('#llm-mtp [data-value="${mtp}"]').click(); document.querySelector('#llm-kv [data-value="${kv}"]').click(); return true; })()`);
  await run('Moodix AI : « Avancé », les deux réglages sont gardés', async () => {
    await click('#llm-list button[aria-label="Réglages de Essai-Q4"]');
    return advancedPick('never', 'q8');
  }, async () => (await advancedKept()) === 1, { within: 4000 });
  await run('Moodix AI : « Avancé », « Automatique » revient', () => advancedPick('auto', 'auto'), async () => (await advancedKept()) === 0, { within: 4000 });
  // La température : gardée pour ce LLM dès qu'on la lâche ; « Rétablir » rend celle que Moodix prend.
  const temperatureKept = () => js(`(async () => {
    const token = (await (await fetch('/api/bootstrap?brief=1')).json()).token;
    const library = await (await fetch('/api/models', { headers: { Authorization: 'Bearer ' + token } })).json();
    return Object.values(library.settings || {}).map(kept => kept.temperature ?? 'auto').join() + ' ' + document.getElementById('temperature-value').textContent;
  })()`);
  await run('Moodix AI : la température d’un LLM se garde seule', () => js(`(() => {
    const field = document.getElementById('llm-temperature');
    if (field.matches(':disabled')) return false;
    field.value = '35';
    for (const type of ['input', 'change']) field.dispatchEvent(new Event(type, { bubbles: true }));
    return true;
  })()`), async () => /(^|,)0\.35(,| ).*0,35$/.test(await temperatureKept()), { within: 4000 });
  await run('Moodix AI : « Rétablir » rend la température automatique', () => click('#temperature-auto'), async () => {
    const kept = await temperatureKept();
    return !kept.includes('0.35') && kept.endsWith('Automatique · 0,7');
  }, { within: 4000 });
  await click('#settings-panel-ai [data-settings-page="llm"] [data-settings-back]');
  await run('Moodix AI : le LLM de l’essai retiré', async () => {
    await click('#llm-list button[aria-label="Réglages de Essai-Q4"]');
    return (await js(`(() => {
      const remove = document.getElementById('remove-llm');
      if (remove.hidden || remove.disabled) return false;
      remove.click();
      return true;
    })()`)) && accepter('Retirer');
  }, () => js(`${llmNames} === ${JSON.stringify(llmsBefore)}`), { within: 4000 });
  await js(`document.getElementById('settings-tab-ai').click()`);
  const AI_PAGES = [
    ['', ''],
    ['llm', `document.querySelector('#llm-list > .llm-row button.llm-settings').click();`],
    ['ajout', `document.getElementById('llm-add-open').click();`],
    ['adresse', `document.getElementById('llm-add-open').click(); document.getElementById('add-api').click();`],
    // (0.6.791) The page of the accounts, a sub-page of Moodix AI.
    ['compte', `document.getElementById('llm-add-open').click(); document.getElementById('llm-add-account').click();`],
    ['dictee', `document.getElementById('dictation-open').click();`],
  ];
  for (const [width, height] of [[1912, 1020], [1295, 733], [1270, 675], [1158, 675]])
    await run(`Moodix AI : seul le milieu défile (${width} × ${height})`, async () => {
      await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
      return true;
    }, async () => {
      for (const [page, open] of AI_PAGES) {
        const whole = await js(`(async () => {
          document.getElementById('settings-tab-ai').click();
          ${open}
          await new Promise(requestAnimationFrame);
          await new Promise(requestAnimationFrame);
          const body = document.getElementById('settings-body'), shown = ${aiPage(page)};
          document.getElementById('api-cancel').click();
          return shown && (() => { const body = document.getElementById('settings-body'), side = document.querySelector('#settings .settings-side'), top = document.getElementById('window-bar'), root = document.documentElement, at = () => [top.getBoundingClientRect().top, top.getBoundingClientRect().bottom, side.getBoundingClientRect().top, side.getBoundingClientRect().bottom].join(); const before = at(), was = body.scrollTop; body.scrollTop = body.scrollHeight; const after = at(); body.scrollTop = was; return before === after && body.scrollWidth <= body.clientWidth + 1 && root.scrollHeight <= innerHeight + 1 && root.scrollWidth <= innerWidth + 1 && side.scrollHeight <= side.clientHeight + 1 && side.getBoundingClientRect().bottom <= innerHeight + 1 && document.getElementById('settings').scrollTop === 0; })();
        })()`);
        if (!whole) {
          problems.push([step, 'état', `la page Moodix AI${page ? ' › ' + page : ''} fait défiler autre chose que son milieu à ${width} × ${height}`]);
          return false;
        }
      }
      return true;
    });
  await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 720, deviceScaleFactor: 1, mobile: false });
  await js(`document.getElementById('settings-tab-ai').click()`);
  // The editor of a workflow, at 1280 × 720 (17/11): taller than the window, its body scrolls, to
  // the wheel as to the keys, and its foot (« Enregistrer le workflow ») stays in sight.
  await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 720, deviceScaleFactor: 1, mobile: false });
  const editorBody = `document.getElementById('native-workflow-body')`;
  // These steps ask the page until it shows what they expect (`within`: the time each one waited
  // before, at most) instead of waiting that time every run: some seven seconds less.
  // (0.6.131) « Dossiers à part » : a folder a line of 46 px (its name, the folder, « Localiser » (0.6.650),
  // « Détecter », « ? »), nothing folded, nothing that scrolls sideways. (0.6.650) In Modèles › Localiser mes
  // modèles, with the folder of the models above them.
  await settingsFrame();
  await graphicsCards();
  await cloudAccounts();
  const localiser = `document.querySelector('#settings-panel-workflows [data-settings-page="localiser"]')`;
  await run('Modèles › Localiser mes modèles : un dossier par ligne', async () => {
    if (!(await click('#settings-tab-workflows'))) return false;
    return click('#settings-panel-workflows [data-settings-open="localiser"]');
  }, () =>
    js(`(() => { const page = ${localiser}, rows = [...page.querySelectorAll('.set-folder')], body = document.getElementById('settings-body'); return !page.hidden && rows.length === 7 && rows.every(row => { const a = row.getBoundingClientRect(), b = body.getBoundingClientRect(); return a.width > 200 && a.left >= b.left && a.right <= b.right + 1; }) && Boolean((page.querySelector('#generation-folders-detect')?.dataset.tip || page.querySelector('#generation-folders-detect')?.title)) && rows.every(row => row.querySelectorAll('button.set-act').length === 2 && row.querySelector('.help-tip').dataset.help && row.querySelector('button.set-act').textContent === 'Localiser') && !page.querySelector('details') && Boolean(page.querySelector('#generation-models-dir')) && body.scrollWidth <= body.clientWidth + 1 && document.activeElement?.matches('[data-settings-back]'); })()`), { within: 2500 });
  // (0.6.680-0.6.683) Paramètres › Modèles (maquette du 05/12): the table of the usages, twelve rows from the server
  // (lib/model-table.mjs), PAR DÉFAUT and AUSSI, every chip a button that opens the page of its model. This copy has
  // none of the files: every model is to download, its chip dashed. No account: not a word of the cloud.
  // (0.6.784) A chip by its name: a model to download has its size after it (« Krea 2 | 19,8 Go »), left out here.
  const usageRows = `[...document.querySelectorAll('#workflow-list .mx-row')]`,
    chip = (usage, name) =>
      `[...document.querySelectorAll('#workflow-list .mx-row[data-usage="${usage}"] .mx-chip')].find(item => [...item.childNodes].filter(part => !part.classList?.contains('mx-chip-size')).map(part => part.textContent).join('').trim() === ${JSON.stringify(name)})`,
    // « Vos modèles » : un modèle par son nom ; les genres (Image, Vidéo, Son, 3D) filtrent les deux blocs.
    listed = name => `#workflow-list .mx-model[data-name="${name}"]`,
    ofKind = kind => js(`document.querySelector('#workflow-list .mx-kind[data-kind="${kind}"]').click(); true`),
    choices = usage => `[...document.querySelectorAll('#workflow-list .mx-row[data-usage="${usage}"] .mx-choice')]`,
    // Le modèle d'une liste du chevron, à la touche Entrée.
    choose = async (usage, name) => {
      await js(`document.querySelector('#workflow-list .mx-row[data-usage="${usage}"] .mx-choose').focus()`);
      await press('Enter', 'Enter', 13, '\r');
      if (!(await js(`(() => { const item = ${choices(usage)}.find(one => one.firstChild.textContent === '${name}'); item?.focus(); return Boolean(item) && document.activeElement === item; })()`))) return false;
      await press('Enter', 'Enter', 13, '\r');
      return true;
    },
    modelPage = `document.getElementById('model-page')`,
    modelBody = `document.getElementById('model-page-body')`,
    fits = `(() => { const body = document.getElementById('settings-body'), side = document.querySelector('#settings .settings-side'),
      top = document.getElementById('window-bar'), root = document.documentElement, at = () => [top.getBoundingClientRect().top, top.getBoundingClientRect().bottom, side.getBoundingClientRect().top, side.getBoundingClientRect().bottom].join();
    const before = at(), was = body.scrollTop;
    body.scrollTop = body.scrollHeight;
    const after = at();
    body.scrollTop = was;
    return before === after && body.scrollWidth <= body.clientWidth + 1 && root.scrollHeight <= innerHeight + 1 && root.scrollWidth <= innerWidth + 1 &&
      side.scrollHeight <= side.clientHeight + 1 && side.getBoundingClientRect().bottom <= innerHeight + 1 && document.getElementById('settings').scrollTop === 0; })()`,
    token = `(await (await fetch('/api/bootstrap?brief=1')).json()).token`;
  await run('onglet Modèles : le tableau des usages', () => click('#settings-tab-workflows'), () =>
    js(`(() => {
      const rows = ${usageRows}, panel = document.getElementById('settings-panel-workflows');
      // (0.6.785) « Voix d'un personnage », the model of the voice, after what makes the sounds. (22/12) « Upscale » twice:
      // the model of the images, the model of the videos.
      return rows.length === 14 &&
        rows.map(row => row.querySelector('.mx-usage').textContent).join('|') ===
          'Créer|Modifier|Créer|Animer une image|Prolonger|Remplacer un personnage|' +
          'Changer d’angle|Musique|Bruitages|Voix d’un personnage|Objet 3D|Upscale|Upscale|Interpoler' &&
        rows.filter(row => row.dataset.usage === 'upscale').map(row => row.dataset.kinds + ' ' + row.querySelector('.mx-chip > span').textContent).join('|') === 'image SeedVR2|video Real-ESRGAN · Vidéos' &&
        rows.every(row => row.querySelector('.mx-default .mx-chip')) &&
        [...document.querySelectorAll('#workflow-list .mx-chip:not(.mx-more)')].every(item => item.tagName === 'BUTTON' && (item.title || item.dataset.tip) && item.dataset.state === 'download') &&
        // Un genre à la fois : « Image » montre ses lignes et ses modèles seuls.
        rows.filter(row => !row.hidden).map(row => row.dataset.usage).join('|') === 'image|image_edit|upscale' &&
        [...document.querySelectorAll('#workflow-list .mx-model')].some(item => !item.hidden) &&
        [...document.querySelectorAll('#workflow-list .mx-model')].every(item => item.hidden !== item.dataset.kinds.split(' ').includes('image')) &&
        ${chip('image', 'Krea 2')}?.dataset.default === 'moodix' && ${chip('image_edit', 'Qwen-Image-Edit')}?.dataset.default === 'moodix' &&
        (${chip('camera', 'LTX 2.5')}?.dataset.tip || '').startsWith('Changer d’angle (LTX 2.5)') &&
        // (0.6.784, retour du 05/12) No account that creates: « Modèles cloud » greyed, in sight, with why; no word
        // of the cloud in the table itself, and a chip to download says its size in gigabytes, in dashes.
        (cloud => cloud?.textContent.trim() === 'Modèles cloud' && cloud.dataset.off === 'true' && !cloud.dataset.settingsOpen &&
          /Aucun compte qui crée/.test(cloud.dataset.tip || cloud.title) && parseFloat(getComputedStyle(cloud).opacity) < 0.6)(document.getElementById('models-cloud-open')) &&
        !panel.querySelector('[data-settings-open="ajouter"]') && !/Ajouter un modèle|Hugging Face|jeton/i.test(panel.innerText) &&
        !/cloud|en ligne/i.test(document.getElementById('workflow-list').innerText) &&
        [...document.querySelectorAll('#workflow-list .mx-default .mx-chip')].every(item => / (Go|Mo)$/.test(item.querySelector('.mx-chip-size')?.textContent ?? '') && Boolean(item.querySelector('svg'))) &&
        [...document.querySelectorAll('#workflow-list .mx-model')].every(item => /^À télécharger · /.test(item.querySelector('.mx-state').textContent)) &&
        rows.every(row => Math.round(row.getBoundingClientRect().height) <= 48) && ${fits};
    })()`), { within: 4000 });
  // A chip opens the page of its model, « ‹ Modèles » before its name, the focus on it; this one is to download: what it
  // lacks leads, then « Il sert à » (« L’utiliser » at the click and at the keys), its settings, its files.
  await run('Modèles : un modèle de « Vos modèles » ouvre sa page', () => tap(listed('Krea 2')), () =>
    js(`(() => {
      const page = ${modelPage}, body = ${modelBody};
      return page && !page.hidden && document.getElementById('model-page-title').textContent === 'Krea 2' &&
        document.getElementById('model-page-badge').textContent === 'LOCAL' &&
        document.getElementById('model-page-does').textContent === 'Créer · Modifier' &&
        document.activeElement?.id === 'model-page-back' && Boolean(body.querySelector('.mx-get .model-download')) &&
        [...body.querySelectorAll('.mx-group-title')].map(item => item.textContent).join('|') === 'Il sert à|Ses réglages de départ|Ses fichiers' &&
        [...body.querySelectorAll('.mx-purpose-line')].map(row => row.querySelector('.mx-name').textContent).join('|') === 'Créer|Modifier' &&
        (body.querySelector('.mx-license .mx-sub')?.dataset.tip || body.querySelector('.mx-license .mx-sub')?.title || '').length > 10 && Boolean(body.querySelector('.mx-license a[target="_blank"]')) && ${fits};
    })()`), { within: 2500 });
  // « Prendre par défaut » for « Retoucher une image », at the keys: the focus on it, Entrée.
  await run('Modèles : « Prendre par défaut » au clavier', async () => {
    await js(`document.querySelector('#model-page-body .mx-purpose-line[data-usage="image_edit"] .mx-btn').focus()`);
    await press('Enter', 'Enter', 13, '\r');
  }, () =>
    js(`(() => {
      const row = document.querySelector('#model-page-body .mx-purpose-line[data-usage="image_edit"]');
      return Boolean(row?.textContent.includes('Choisi par vous') && row.textContent.includes('Rendre à Moodix'));
    })()`), { within: 2500 });
  // Back: the table, the focus on the chip that opened the page, now in PAR DÉFAUT and said chosen by the user.
  await run('Modèles : « ‹ Modèles », le défaut choisi', () => click('#model-page-back'), () =>
    js(`(() => {
      const chosen = ${chip('image_edit', 'Krea 2')};
      return ${modelPage}.hidden && Boolean(chosen?.closest('.mx-default')) && chosen.dataset.default === 'chosen' &&
        /choisi par vous/.test(chosen.dataset.tip || chosen.title) &&
        ${choices('image_edit')}.some(item => item.firstChild.textContent === 'Qwen-Image-Edit' && item.getAttribute('aria-checked') === 'false') &&
        document.activeElement === document.querySelector('${listed('Krea 2')}');
    })()`), { within: 2500 });
  // The default chosen holds after a reload, and it is the model the server takes (GET /api/capabilities).
  await run('Modèles : le défaut choisi tient après rechargement', async () => {
    await send('Page.reload');
    await wait(2000);
    await click('#settings-open');
    await wait(600);
    return click('#settings-tab-workflows');
  }, () =>
    js(`(async () => {
      const chosen = ${chip('image_edit', 'Krea 2')};
      if (!chosen || chosen.dataset.default !== 'chosen') return false;
      const table = await (await fetch('/api/capabilities', { headers: { Authorization: 'Bearer ' + ${token} } })).json(),
        edit = table.usages.find(usage => usage.id === 'image_edit'),
        krea = table.models.find(model => model.name === 'Krea 2');
      return edit.default.explicit === true && edit.default.id === krea.id && krea.defaultFor.includes('image_edit');
    })()`), { within: 8000 });
  // Au chevron : MOSS Image n'est pas proposé pour « Retoucher une image » (il ne sait pas), et le devient le
  // défaut de « Créer une image ».
  await run('Modèles : le chevron change le modèle par défaut', () => choose('image', 'MOSS Image'), () =>
    js(`!${choices('image_edit')}.some(item => item.firstChild.textContent === 'MOSS Image') &&
      Boolean(${chip('image', 'MOSS Image')}?.closest('.mx-default')) && ${chip('image', 'MOSS Image')}.dataset.default === 'chosen'`), { within: 2500 });
  // (0.6.781, retour du 05/12) Moodix's own model put back as the default is no longer « choisi par vous »: Krea 2
  // taken again on « Créer une image » (MOSS Image was chosen there), then Qwen-Image-Edit taken again for « Retoucher
  // une image » from its page (Krea 2 was chosen there). The choice is removed: « choix de Moodix », no « Rendre à
  // Moodix », and the server keeps no default.
  await run('Modèles : le choix de Moodix remis n’est pas « choisi par vous » (chevron)', () => choose('image', 'Krea 2'), () =>
    js(`(() => {
      const krea = ${chip('image', 'Krea 2')};
      return Boolean(krea?.closest('.mx-default')) && krea.dataset.default === 'moodix' &&
        /choix de Moodix/.test(krea.dataset.tip || krea.title) && !/choisi par vous/.test(krea.dataset.tip || krea.title);
    })()`), { within: 2500 });
  await run('Modèles : le choix de Moodix remis n’est pas « choisi par vous » (sa page)', async () => {
    if (!(await tap(listed('Qwen-Image-Edit')))) return false;
    if ((await until(() => js(`document.getElementById('model-page-title').textContent === 'Qwen-Image-Edit'`), 2500)) === false) return false;
    await js(`document.querySelector('#model-page-body .mx-purpose-line[data-usage="image_edit"] .mx-btn').focus()`);
    await press('Enter', 'Enter', 13, '\r');
    return true;
  }, () =>
    js(`(async () => {
      const row = document.querySelector('#model-page-body .mx-purpose-line[data-usage="image_edit"]');
      if (!row?.textContent.includes('Choix de Moodix') || /Choisi par vous|Rendre à Moodix/.test(row.textContent)) return false;
      const table = await (await fetch('/api/capabilities', { headers: { Authorization: 'Bearer ' + ${token} } })).json();
      return ['image', 'image_edit'].every(id => table.usages.find(usage => usage.id === id).default.explicit === false);
    })()`), { within: 2500 });
  // (0.6.889) Both are given back to Moodix by the two steps above (the second reads it on the server): no step that
  // asks it again and reloads the page. Back to the table, which the steps after start from.
  await click('#model-page-back');
  await until(() => js(`${chip('image', 'Krea 2')}?.dataset.default === 'moodix' && ${chip('image_edit', 'Qwen-Image-Edit')}?.dataset.default === 'moodix'`), 3000);
  // (0.6.783, retour du 05/12 : « Lire la licence ne fait rien ») In the window of Moodix a link that leaves opens
  // nothing by itself (wry answers « handled » to each new window): the page asks the server, which opens the browser
  // of the system. Never the real server here (it would open the browser of this machine): `fetch` answers in its
  // place. In a browser the link is left to the browser.
  await run('Modèles : « Lire » la licence, dans la fenêtre de Moodix, passe par le serveur', async () => {
    if (!(await tap('#workflow-list .mx-row[data-usage="image"] .mx-default .mx-chip'))) return false;
    const link = `document.querySelector('#model-page-body .mx-license a[target="_blank"]')`;
    if ((await until(() => js(`Boolean(${link})`), 2500)) === false) return false;
    return js(`(() => {
      const link = ${link}, real = window.fetch, seen = { asked: [], prevented: [], href: link.href };
      window.__links = seen;
      window.fetch = (url, options) => String(url).endsWith('/api/links/open')
        ? (seen.asked.push(JSON.parse(options.body).url), Promise.resolve(new Response('{"opened":""}', { status: 200, headers: { 'Content-Type': 'application/json' } })))
        : real(url, options);
      const last = event => { seen.prevented.push(event.defaultPrevented); event.preventDefault(); };
      window.addEventListener('click', last);
      link.click();
      document.documentElement.dataset.fenetre = 'cadre';
      link.click();
      delete document.documentElement.dataset.fenetre;
      window.removeEventListener('click', last);
      return true;
    })()`);
  }, () =>
    js(`(() => {
      // (0.6.786) No link clicked (its page did not open): the step fails, the check goes on.
      const seen = window.__links;
      if (!seen) return false;
      return seen.prevented.join() === 'false,true' && seen.asked.length === 1 && seen.asked[0] === seen.href && /^https:/.test(seen.href);
    })()`), { within: 2500 });
  // Nothing scrolls, at the four sizes: the table and the tallest pages of a model (LTX 2.5 and its three steps of
  // Hugging Face; Krea 2). (« Ajouter un modèle » until 0.6.784: « Modèles cloud » is no page without an account.)
  for (const [width, height] of [[1912, 1020], [1295, 733], [1270, 675], [1158, 675]])
    await run(`Modèles : seul le milieu défile (${width} × ${height})`, async () => {
      await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
      return true;
    }, async () => {
      for (const [page, open] of [['tableau', ''], ['LTX 2.5', 'video'], ['Krea 2', 'image']]) {
        const whole = await js(`(async () => {
          document.getElementById('settings-tab-interface').click();
          document.getElementById('settings-tab-workflows').click();
          await new Promise(requestAnimationFrame);
          ${open ? `document.querySelector('#workflow-list .mx-row[data-usage="${open}"] .mx-default .mx-chip').click();` : ''}
          await new Promise(requestAnimationFrame);
          await new Promise(requestAnimationFrame);
          return ${fits};
        })()`);
        if (!whole) {
          problems.push([step, 'état', `Modèles › ${page} fait défiler autre chose que son milieu à ${width} × ${height}`]);
          return false;
        }
      }
      return true;
    });
  await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 720, deviceScaleFactor: 1, mobile: false });
  // (0.6.509, then 0.6.683) A model behind a Hugging Face account (LTX 2.5): three steps in its page, the token at the
  // first (no connection in one click: it asks for an application of its own). (0.6.784) Its download is not greyed:
  // without a token, its click is what leads to Hugging Face.
  await run('Modèles : le compte Hugging Face en trois étapes', async () => {
    await js(`document.getElementById('settings-tab-interface').click(); document.getElementById('settings-tab-workflows').click(); true`);
    await wait(200);
    await ofKind('video');
    return tap('#workflow-list .mx-row[data-usage="video"] .mx-default .mx-chip');
  }, () =>
    js(`(() => {
      const body = ${modelBody}, steps = [...body.querySelectorAll('.mx-step')],
        field = document.getElementById('model-hf-token'), get = body.querySelector('.model-download'),
        small = [...body.querySelectorAll('.mx-name, .mx-sub, button, a, input')].filter(item => parseFloat(getComputedStyle(item).fontSize) < 12),
        does = getComputedStyle(document.getElementById('model-page-does'));
      return document.getElementById('model-page-title').textContent === 'LTX 2.5' && steps.length === 3 &&
        steps.map(step => step.dataset.state).join('|') === '|waiting|' &&
        field?.tagName === 'BUTTON' && field.textContent === 'Coller un jeton' &&
        !body.querySelector('input[type="password"]') &&
        Boolean(steps[0].querySelector('a[href="https://huggingface.co/settings/tokens"]')) && !get.disabled &&
        / Go$/.test(get.textContent) &&
        Boolean(steps[1].querySelector('a[target="_blank"]')) && !small.length && ${fits} &&
        // (0.6.771) Its uses in capitals, their accents whole (« CRÉER UNE VIDÉO »): a line taller than the letters.
        parseFloat(does.lineHeight) >= 1.3 * parseFloat(does.fontSize);
    })()`), { within: 2500 });
  // (0.6.784, retour du 05/12) The token of Hugging Face is asked for when a download needs it, and there only:
  // « Télécharger » of LTX 2.5, no token kept, leads to the tab Cloud, its list (never a sub-page one did not go
  // through), Hugging Face lit, the focus on its action, and why said above. Nothing is downloaded.
  await run('Modèles : « Télécharger » sans jeton mène à Cloud, Hugging Face en surbrillance', () => click('#model-page-body .mx-step .model-download'), () =>
    js(`(() => {
      const home = document.getElementById('cloud-home'), lit = home.querySelector('[data-lit="true"]');
      return document.getElementById('settings-tab-cloud').getAttribute('aria-selected') === 'true' &&
        !home.hidden && document.getElementById('cloud-account').hidden &&
        /Hugging Face/.test(lit?.textContent ?? '') && lit.contains(document.activeElement) &&
        getComputedStyle(lit).outlineStyle === 'solid' &&
        /^LTX 2\\.5 se télécharge avec votre jeton Hugging Face\\.$/.test(home.querySelector('.cloud-lit-note')?.textContent ?? '') && ${fits};
    })()`), { within: 3000 });
  // « Modèles cloud », greyed without an account that creates: its click leads to the list of Cloud too, why said.
  await run('Modèles : « Modèles cloud », sans compte qui crée, mène à Cloud', async () => {
    await js(`document.getElementById('settings-tab-workflows').click(); true`);
    await wait(250);
    if (await js(`!${modelPage}.hidden`)) {
      await click('#model-page-back');
      await wait(250);
    }
    return click('#models-cloud-open');
  }, () =>
    js(`(() => {
      const home = document.getElementById('cloud-home');
      return document.getElementById('settings-tab-cloud').getAttribute('aria-selected') === 'true' && !home.hidden &&
        /^Les modèles cloud demandent un compte qui crée/.test(home.querySelector('.cloud-lit-note')?.textContent ?? '') &&
        /Aucun compte connecté/.test(home.textContent) && ${fits};
    })()`), { within: 3000 });
  // (0.6.785, retour du 05/12 : le modèle de clonage de voix n'était pas dans « Modèles ») ZONOS3 Mini has its row,
  // « Voix d'un personnage », after what makes the sounds: its chip in dashes with its size (it is not here), and its
  // page, with its download (never started here), what it does, its files, their folder and « Localiser », its
  // licence. Nothing of a creation there (« Proposé à Moodix AI », a default, settings), and nothing scrolls.
  await run('Modèles : la voix d’un personnage a sa ligne', async () => {
    await js(`document.getElementById('settings-tab-workflows').click(); true`);
    await wait(250);
    if (await js(`!${modelPage}.hidden`)) {
      await click('#model-page-back');
      await wait(250);
    }
    return ofKind('sound');
  }, () =>
    js(`(() => {
      const rows = ${usageRows}, at = rows.findIndex(row => row.dataset.usage === 'voice'),
        chip = rows[at]?.querySelector('.mx-default .mx-chip'), name = rows[at]?.querySelector('.mx-usage');
      return rows.length === 14 && at > 0 && rows[at - 1].dataset.usage === 'sound' &&
        name.textContent.trim() === 'Voix d’un personnage' && /Distribution/.test(name.dataset.tip || name.title) &&
        chip?.dataset.state === 'download' && / Go$/.test(chip.querySelector('.mx-chip-size')?.textContent ?? '') &&
        Boolean(chip.querySelector('svg')) && /^À télécharger · /.test(chip.dataset.tip || chip.title) &&
        rows.every(row => Math.round(row.getBoundingClientRect().height) <= 48) && ${fits};
    })()`), { within: 3000 });
  await run('Modèles : la page du modèle de la voix', () => tap('#workflow-list .mx-row[data-usage="voice"] .mx-chip'), () =>
    js(`(() => {
      const page = ${modelPage}, body = ${modelBody}, get = body.querySelector('#voice-download'),
        line = kind => body.querySelector('.mx-line[data-voice="' + kind + '"]');
      return !page.hidden && document.getElementById('model-page-title').textContent === 'ZONOS3 Mini' &&
        document.getElementById('model-page-badge').textContent === 'LOCAL' &&
        document.getElementById('model-page-does').textContent === 'Voix d’un personnage' &&
        document.activeElement?.id === 'model-page-back' &&
        /^Télécharger · \\d,\\d Go$/.test(get?.textContent.trim() ?? '') && !get.disabled &&
        [...body.querySelectorAll('.mx-group-title')].map(item => item.textContent).join('|') === 'Ce qu’il fait|Fichiers' &&
        /À télécharger/.test(line('role').textContent) &&
        /ZONOS3-Mini-Q8_0\\.gguf · mmproj-ZONOS3-Mini-F32\\.gguf/.test(line('files').textContent) &&
        /voice$/.test(line('folder').querySelector('.mx-sub').textContent) &&
        line('folder').querySelector('#voice-folder-locate')?.textContent.trim() === 'Localiser' &&
        /Apache/.test(body.querySelector('.mx-license .mx-sub')?.textContent ?? '') &&
        Boolean(body.querySelector('.mx-license a[target="_blank"]')) &&
        !body.querySelector('#model-offered, .mx-regs, #model-when') && ${fits};
    })()`), { within: 2500 });
  await run('Modèles : la voix, « ‹ Modèles » ramène au tableau', () => click('#model-page-back'), () =>
    js(`${modelPage}.hidden && document.activeElement?.closest('.mx-row')?.dataset.usage === 'voice'`), { within: 2500 });
  // Back to the page of LTX 2.5 (the steps after are there).
  await run('Modèles : retour à la page de LTX 2.5', async () => {
    await js(`document.getElementById('settings-tab-workflows').click(); true`);
    await wait(250);
    if (await js(`!${modelPage}.hidden`)) return true;
    await ofKind('video');
    return tap('#workflow-list .mx-row[data-usage="video"] .mx-default .mx-chip');
  }, () => js(`!${modelPage}.hidden && document.getElementById('model-page-title').textContent === 'LTX 2.5'`), { within: 2500 });
  // « Ses réglages de départ » (maquette du modèle) : réglés dans la page, sans fenêtre ni bouton à presser ; ses
  // fichiers restent la fenêtre de « Localiser » (0.6.784).
  await run('Modèles : les réglages de départ, dans la page', async () => {}, () =>
    js(`(() => {
      const regs = ${modelBody}.querySelector('.mx-regs'), shown = id => document.getElementById(id).getClientRects().length > 0;
      return document.getElementById('workflow-editor').hidden && !document.getElementById('model-settings-edit') &&
        !document.querySelector('#settings .ancien') &&
        regs.contains(document.getElementById('native-settings-section')) && regs.contains(document.getElementById('native-lora-section')) &&
        shown('native-settings-section') && shown('native-lora-section') && !shown('native-files-section') &&
        !document.getElementById('native-workflow-save') && !document.getElementById('native-workflow-unsaved') &&
        regs.querySelectorAll('input[type="range"]').length >= 3 && ${fits};
    })()`), { within: 1500 });
  await run('Modèles : une ligne par réglage', async () => {}, () =>
    js(`(() => { const lines = [...document.querySelectorAll('#native-workflow-parameters .set-line')]; return lines.length >= 9 && lines.every(line => { const tall = line.getBoundingClientRect().height; return tall >= 40 && tall <= 52 && line.scrollWidth <= line.clientWidth + 1; }) && document.getElementById('native-workflow-enabled').checked && /choisit le format, la durée/.test(document.getElementById('native-workflow-chosen').textContent) && document.querySelector('#native-value-steps').disabled && document.querySelectorAll('#native-workflow-parameters .set-line > .help-tip').length >= 9; })()`), { within: 700 });
  await run('Modèles : la page défile à la molette', async () => {
    await js(`document.getElementById('settings-body').scrollTop = 0; true`);
    await send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: 640, y: 400, deltaX: 0, deltaY: 600 });
  }, () => js(`document.getElementById('settings-body').scrollTop > 100 && document.documentElement.scrollTop === 0`), { within: 1500 });
  // (0.6.784) Each change is saved as it is made: a switch turned sends the model at once, with no button; turned back,
  // again. (The server of this check has no file of the model and would refuse it: `fetch` answers in its place.)
  await run('Modèles : un réglage changé s’enregistre seul', () =>
    js(`(() => {
      const real = window.fetch, sent = (window.__saves = []);
      window.fetch = (url, options) => String(url).endsWith('/api/generation/workflows') && options?.method === 'POST'
        ? (sent.push(JSON.parse(options.body)), Promise.resolve(new Response(JSON.stringify({ workflow: JSON.parse(options.body) }), { status: 200, headers: { 'Content-Type': 'application/json' } })))
        : real(url, options);
      window.__unsave = () => { window.fetch = real; };
      const toggle = [...document.querySelectorAll('#native-workflow-parameters input[type="checkbox"]')].find(item => !item.disabled);
      if (!toggle) return false;
      window.__toggle = toggle;
      toggle.focus();
      toggle.click();
      return true;
    })()`), () => js(`window.__saves.length === 1 && document.getElementById('workflow-editor').hidden && document.getElementById('native-workflow-error').hidden && document.activeElement === window.__toggle`), { within: 1500 });
  await run('Modèles : remis, enregistré de nouveau', () => js(`window.__toggle.click(); true`), () =>
    js(`window.__saves.length === 2 && JSON.stringify(window.__saves[0]) !== JSON.stringify(window.__saves[1])`), { within: 1500 });
  // Un curseur au clavier : sa valeur écrite suit, et elle est enregistrée comme le reste.
  await run('Modèles : un curseur, au clavier, s’enregistre', async () => {
    await js(`(() => { const range = document.querySelector('#native-workflow-parameters input[type="range"]:not(:disabled)'); window.__range = range; window.__was = range.value; range.focus(); return true; })()`);
    const up = await js(`Number(window.__range.value) < Number(window.__range.max)`),
      arrow = up ? 'ArrowRight' : 'ArrowLeft';
    await key(arrow, arrow, up ? 39 : 37);
  }, () =>
    js(`window.__saves.length === 3 && window.__range.value !== window.__was && window.__range.closest('.set-side').querySelector('.set-figure').textContent === String(+window.__range.value).replace('.', ',') && document.activeElement === window.__range`), { within: 1500 });
  await js(`window.__range && (window.__range.value = window.__was, window.__range.dispatchEvent(new Event('input', { bubbles: true })), window.__range.dispatchEvent(new Event('change', { bubbles: true }))); true`);
  await until(() => js(`window.__saves?.length === 4`), 1500);
  await js(`window.__unsave?.(); true`);
  // (0.6.784, retour du 05/12 : « Localiser ouvre la même page que Modifier ») « Localiser »: the files of the model
  // alone, a line each (found or not, « Localiser », « Détecter », where it is under its « ? »), nothing that scrolls;
  // back to the page of the model, the focus on « Localiser ».
  await run('Modèles : « Localiser » ouvre les fichiers seuls', async () => {
    await js(`document.getElementById('model-files-locate').focus()`);
    return click('#model-files-locate');
  }, () =>
    js(`(() => {
      const editor = document.getElementById('workflow-editor'), shown = id => document.getElementById(id).getClientRects().length > 0,
        lines = [...document.querySelectorAll('#native-workflow-components .set-line')];
      return !editor.hidden && editor.dataset.part === 'files' &&
        document.getElementById('native-workflow-title').textContent === 'Fichiers de LTX 2.5' &&
        shown('native-files-section') && !shown('native-settings-section') && !shown('native-lora-section') && !shown('native-workflow-footer') &&
        lines.length >= 4 && lines.every(line => Math.round(line.getBoundingClientRect().height) === 46 &&
          [...line.querySelectorAll('button')].some(item => item.textContent === 'Localiser') && line.querySelector('.help-tip')) &&
        ${editorBody}.scrollHeight <= ${editorBody}.clientHeight + 1 && ${editorBody}.scrollWidth <= ${editorBody}.clientWidth + 1;
    })()`), { within: 1500 });
  await run('quitter « Localiser »', () => click('#native-workflow-back'), () =>
    js(`document.getElementById('workflow-editor').hidden && !${modelPage}.hidden && document.getElementById('model-page-title').textContent === 'LTX 2.5' && document.activeElement?.id === 'model-files-locate' && Boolean(${modelBody}.querySelector('.mx-regs #native-settings-section'))`), { within: 1500 });
  // (0.6.771, relecture de l'interface) Échap in the editor: back to the page of the model, as its « ‹ », the focus
  // on « Localiser ». The page under the editor took it before (back to the table, the editor left on screen).
  await run('éditeur : Échap revient à la page du modèle', async () => {
    await js(`document.getElementById('model-files-locate').focus()`);
    if (!(await click('#model-files-locate'))) return false;
    if ((await until(() => js(`!document.getElementById('workflow-editor').hidden`), 1500)) === false) return false;
    // (A bubble shown at the focus takes the first Échap: help-tips.mjs ; it comes 150 ms after the focus. The editor
    // leaves once what it holds is kept, a moment later: Échap is pressed again for a bubble only. It was pressed again
    // when the editor had not left 150 ms after it, and that second Échap left the page of the model: 2 checks in 5
    // failed, then those after it.)
    await wait(250);
    const bubble = await js(`!document.getElementById('help-bubble')?.hidden`);
    await key('Escape', 'Escape', 27);
    if (bubble) {
      await until(() => js(`document.getElementById('help-bubble')?.hidden !== false`), 1000);
      await key('Escape', 'Escape', 27);
    }
    return true;
  }, () =>
    js(`document.getElementById('workflow-editor').hidden && !${modelPage}.hidden &&
      document.getElementById('settings').open &&
      document.getElementById('model-page-title').textContent === 'LTX 2.5' &&
      document.activeElement?.id === 'model-files-locate'`), { within: 1500 });
  // Its versions (MiniMax H3: Omni and De base, both to download): in the place of its page, « ‹ MiniMax H3 ».
  await run('Modèles : les versions d’un modèle', async () => {
    await click('#model-page-back');
    await wait(200);
    await ofKind('video');
    await tap(listed('MiniMax H3'));
    await wait(200);
    return click('#model-versions-open');
  }, () =>
    js(`(() => {
      const rows = [...${modelBody}.querySelectorAll('.mx-line')];
      return document.getElementById('model-page-title').textContent === 'Versions de MiniMax H3' &&
        rows.map(row => row.querySelector('.mx-name').textContent).join('|') === 'Omni|De base' &&
        rows.every(row => row.querySelector('.model-download')) && document.activeElement?.id === 'model-page-back' && ${fits};
    })()`), { within: 2500 });
  await run('Modèles : « ‹ MiniMax H3 », puis « ‹ Modèles »', async () => {
    await click('#model-page-back');
    if (!(await until(() => js(`document.getElementById('model-page-title').textContent === 'MiniMax H3'`), 1500))) return false;
    return click('#model-page-back');
  }, () => js(`${modelPage}.hidden && document.getElementById('settings-panel-workflows').dataset.page === ''`), { within: 1500 });
  await size(1280);
  await run('Échap (Configuration)', () => key('Escape', 'Escape', 27), noDialog, { soon: true });
  await run('nouveau projet', () => openPanel().then(opened => opened && click('.projets-nouveau')), () =>
    js(`document.activeElement?.matches('.projets-pied input') === true`), { soon: true });
  await run('Échap (nouveau projet, puis le panneau)', async () => {
    await key('Escape', 'Escape', 27);
    if (!(await js(`Boolean(document.querySelector('.projets')) && !document.querySelector('.projets-pied input')`))) return false;
    return key('Escape', 'Escape', 27);
  }, panelClosed, { soon: true });
  await size(900);
  await wait(400);
  await run('Archives à 900 px', () => openArchives(), view('library'), { soon: true });
  await run('Chat à 900 px', () => click('#chat-open'), view('chat'), { soon: true });
  await size(1280);
  await clips();
  // (0.6.640) The dark glass of the Chat, in three rooms: the conversation of the clips, Envoyer, the welcome.
  await chatGlass();
  await filRecite();
  // (0.6.883) No reload of its own here: the page is read again, the same way, with the clips (« rechargement avec des
  // clips ») and just below, before the Studio of the shipped workflows.
  // (23/12) La boule posée sur chaque bord qu'on tire : c'est elle que la souris prend, et un glissé parti d'elle ne
  // touche pas aux tailles du Studio. Sa place gardée est effacée ensuite, avant une page relue : posée à la main, elle
  // ne monterait plus au-dessus des bandes (les étapes d’après).
  await run('Studio : la boule passe devant les bords qu’on tire', async () => {
    await click('#studio-open');
    return until(() => js(`document.querySelector('#atelier .bord-haut')?.getBoundingClientRect().height > 0 && document.getElementById('agent-open').checkVisibility({ visibilityProperty: true })`), 5000);
  }, async () => {
    const milieu = selecteur => js(`(() => { const b = document.querySelector(${JSON.stringify(selecteur)}).getBoundingClientRect();
        return { x: Math.round(b.x + b.width / 2), y: Math.round(b.y + b.height / 2) }; })()`),
      tailles = () => js(`document.getElementById('atelier').style.cssText`),
      tirer = async (de, vers) => {
        const geste = (type, ou, plus) => send('Input.dispatchMouseEvent', { type, ...ou, button: 'left', ...plus });
        await send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...de });
        await geste('mousePressed', de, { buttons: 1, clickCount: 1 });
        for (let i = 1; i <= 8; i++) await geste('mouseMoved', { x: de.x + ((vers.x - de.x) * i) / 8, y: de.y + ((vers.y - de.y) * i) / 8 }, { buttons: 1 });
        await geste('mouseReleased', vers, { clickCount: 1 });
        await wait(600);
      },
      avant = await tailles(),
      wrong = [];
    for (const [bord, ou, ecart] of [['.bord-gauche', { x: 0.5, y: 0.6 }, { x: -40, y: 0 }], ['.bord-haut', { x: 0.35, y: 0.5 }, { x: 0, y: -40 }]]) {
      const cible = await js(`(() => { const b = document.querySelector('#atelier ${bord}').getBoundingClientRect();
        return { x: Math.round(b.x + b.width * ${ou.x}), y: Math.round(b.y + b.height * ${ou.y}) }; })()`);
      await tirer(await milieu('#agent-open'), cible);
      const posee = await milieu('#agent-open');
      if (!(await js(`document.elementFromPoint(${posee.x}, ${posee.y})?.closest('#agent-open') !== null`))) wrong.push('sous ' + bord);
      await tirer(posee, { x: posee.x + ecart.x, y: posee.y + ecart.y });
      const partie = await milieu('#agent-open');
      if (Math.abs(partie.x - posee.x - ecart.x) > 2 || Math.abs(partie.y - posee.y - ecart.y) > 2) wrong.push('sur ' + bord + ' elle ne se laisse pas tirer');
      if ((await tailles()) !== avant) wrong.push(bord + ' a bougé avec elle');
    }
    await js(`localStorage.removeItem('moodix.boule')`);
    await click('#chat-open');
    if (wrong.length) problems.push([step, 'état', wrong.join(' ; ')]);
    return !wrong.length;
  });
  }
  if (part(2)) {
  await studioKept();
  // The Studio with the tools of the shipped workflows (0.6.98): no block of it over the Sortie,
  // every setting in sight within reach of the pointer, the page not scrolling. In each mode, with each
  // model, as it opens and with all it may show (three LoRAs, the lyrics, « Plus de réglages »), at
  // 1280 × 720 and 1440 × 900. At 1280 × 720 the settings of Krea 2 went 132 px under the Sortie,
  // which took the pointer there. The message box is emptied first: nothing to leave, nothing asked.
  laidOut = true;
  await send('Fetch.enable', { patterns: [{ urlPattern: '*/api/studio', requestStage: 'Request' }] });
  await run(
    'Studio avec les workflows fournis',
    async () => {
      await js(`(() => { const p = document.getElementById('prompt'); p.value = ''; p.dispatchEvent(new Event('input')); return true; })()`);
      await send('Page.reload');
      await wait(2000);
      return click('#studio-open');
    },
    () => js(`document.querySelectorAll('#studio-view .studio-model-pick option').length > 1`),
    { within: 6000 },
  );
  await studioDictation();
  for (const [width, height] of [
    [1280, 720],
    [1440, 900],
  ])
    await run(
      `Studio : rien sous la Sortie, tout à portée (${width} × ${height})`,
      () => send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false }),
      async () => {
        const found = await js(STUDIO_LAYOUT);
        for (const what of found) problems.push([step, 'état', what]);
        return found.length === 0;
      },
    );
  // (0.6.773) At the sizes of his window: nothing of the panel cut without a scroll to it, the prompt of two
  // lines at least, nothing over anything in its foot and in the head of the Prises.
  for (const [width, height] of [
    [1270, 675],
    [1158, 675],
  ])
    await run(
      `Studio : le panneau de création tient, la zone sous le prompt défile (${width} × ${height})`,
      () => send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false }),
      async () => {
        const found = await js(PANEL_FIT_ALL);
        for (const what of found) problems.push([step, 'état', what]);
        return found.length === 0;
      },
    );
  // (0.6.775) A prompt that scrolls: its foot fades while text is left under it, and no longer once at its end; a short
  // one at full ink (PANEL_FIT). The draft emptied after it.
  await run('Studio : un long prompt s’efface en bas tant qu’il reste du texte, plus une fois au bout (1270 × 675)',
    async () => {
      const [width, height] = [1270, 675];
      await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
      await click('#studio-kinds .kind-tab[aria-label="Image"]');
      return js(`(() => {
        const area = document.getElementById('studio-prompt');
        if (!area) return false;
        area.value = Array.from({ length: 12 }, (_, at) => 'Ligne ' + (at + 1) + ' d’un long prompt.').join('\\n');
        area.dispatchEvent(new Event('input', { bubbles: true }));
        return true;
      })()`);
    }, async () => {
      const said = await js(`(async () => {
        // (Looked for again each time: the Studio may draw its field anew.)
        const area = () => document.getElementById('studio-prompt'), mask = () => getComputedStyle(area()).maskImage;
        const top = mask();
        area().scrollTop = area().scrollHeight;
        await new Promise(resolve => setTimeout(resolve, 100));
        const end = mask();
        area().value = '';
        area().dispatchEvent(new Event('input', { bubbles: true }));
        await new Promise(resolve => setTimeout(resolve, 50));
        return [top !== 'none', end === 'none', mask() === 'none'];
      })()`);
      if (said.join() !== 'true,true,true') problems.push([step, 'état', 'fondu en haut, au bout, vide : ' + said]);
      return said.join() === 'true,true,true';
    });
  // (Back to the size of the last look above, which the steps after it are made for.)
  await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  await cameraKeys();
  await cameraKept();
  // (0.6.477) The boxes of MOSS Image, drawn by the hand (B20 to B30).
  await boxes();
  // (0.6.258) With the tools of the Studio still given: the loupe of an image made larger, in its own conversation.
  await loupe();
  // (0.6.474) « Générer » and the Sortie in place, full, after a failure and empty; the head of the Archives; a prompt
  // kept when the project of its conversation changes.
  await stillInPlace();
  // (0.6.466) Then its queue, with a creation simulated.
  await studioQueue();
  // (0.6.714) A CLOUD model in the Studio: listed with its price, its cases, the window of the price.
  await studioCloud();
  }
  if (part(3)) {
  await studioKept({ elsewhere: true });
  await studioReady();
  // (0.6.527, 0.6.528) An object in 3D in the Sortie, the Archives and the window of its take.
  await objects();
  // (0.6.602) The pill of the conversation and its small window.
  await conversationCorner();
  }
  if (part(4)) {
  await studioKept({ elsewhere: true, object: true });
  await studioReady();
  await click('#studio-kinds .kind-tab[data-mode="image"]');
  // (The Archives after it: a take opened there is what the small window would look at.)
  // (0.6.598) The Archives with 400 takes more: the sheet in the page, its thumbnails, a take opened.
  await archivesSheet();
  // (0.6.900) With those takes in the page: a small change of it never has the whole page styled again.
  await styleReach();
  // (0.6.610) The panel of a take with many pieces and a long name of LoRA: nothing past its side.
  await mediaPieces();
  // (0.6.614) The window of a take with every kind of take, its keys, the bars of conversations of 1, 24 and 25 takes.
  await mediaKinds();
  // (0.6.820) His feedback of 05/12 on the Studio: its alignments, its bubbles, the foot of its screen, its track.
  await studioRetours();
  // (0.6.874) His captures of 12/12: the way back of the bobine to an empty Studio, and the two empty screens alike.
  await emptyScreens();
  }
  if (part(2)) {
  // A message written while Moodix answers waits at the end of the thread, is taken back, withdrawn, then leaves.
  await messageEnAttente();
  // Written while the agent works: between what was shown and what follows, live as read again.
  await messagePendantLeTravail();
  // A sub-agent launched by Moodix: its line, its states, what it writes, its conversation, Échap, the trace.
  await sousAgents();
  // The programs the agent leaves running: their strip above the message box, stopped by a click, asked before closing.
  await programmesDeLAgent();
  // The same question asked of each file: its block under the answer that started it, stopped by a click, nothing moving.
  await lectureDeFichiers();
  // The path, the looked-at reference, the sent picture, the frieze of failures.
  await retoursDuChat();
  // Real formulas in an answer: drawn, whole, never their code while they come, their code in what is copied.
  await formules();
  // The files as before an answer: its icon, the question, done, then « Rétablir ».
  await remettreLesFichiers();
  // What Moodix does during an answer: one line, then its trace once opened (web, commands, what failed), closed at the end.
  await traceDeLaReponse();
  await send('Fetch.disable');
  laidOut = false;
  // A mockup the model shows (`preview`): opened by the page out of sight, what is wrong in it, its picture, a loop stopped.
  await maquettes();
  // Open while Moodix changes it: back to a version, what the view follows, a form.
  await maquettesSuivies();
  // (0.6.800) The settings save themselves: looked at before Moodix is left without a LLM. Each setting changed there
  // is put back.
  await settingsKept();
  // (0.6.601) The start in the window of Moodix, then Moodix without a LLM.
  await barKeyboard();
  await startScene();
  await withoutModel();
  await manyTabs();
  }
  const seen = { results, problems, allowances, refused, costs, surveyed, seenLines, rulesUsed, styleDiffs, styleCount, stepTimes, waited, settled, heldBy, polled, parts: [[PART, results.length, Date.now() - LAUNCHED]] };
  if (LANCEE) {
    await remettre(seen);
    await finish(0);
  }
  if (others) {
    // (Measured alone: the window of this part is gone before the next one opens its own.)
    if (PERF) chrome.kill();
    const stopped = await reunir(seen, others);
    if (stopped.length) throw new Error(`part ${stopped.join(', ')} arrêtée en route (sa raison est au-dessus)`);
    refused = seen.refused;
    console.log('Parts : ' + seen.parts.map(([number, count, ms]) => `n° ${number}, ${count} étapes en ${Math.round(ms / 1000)} s`).join(' ; '));
  }
  console.log(`Vérification de l’interface (${browser.split(/[\\/]/).pop()}${SEULE ? `, part ${PART} seule` : ''}) : ${results.filter(([, ok]) => ok).length}/${results.length} étapes.`);
  if (refused)
    console.log(`  (${refused} chargement${refused > 1 ? 's' : ''} refusé${refused > 1 ? 's' : ''} par Windows faute de place, ERR_NO_BUFFER_SPACE : ignoré${refused > 1 ? 's' : ''}.)`);
  if (PERF) {
    // One line a step for whoever reads the numbers (a file, a chart), then the slow ones in words.
    console.log('FLUIDITE ' + JSON.stringify(costs));
    const slow = costs.filter(cost => cost.tasks.some(task => task >= 100) || cost.work >= 300 || cost.frame >= 100);
    console.log(
      `Fluidité${WINDOW ? ' (fenêtre réelle)' : ''} : ${costs.length - slow.length}/${costs.length} étapes sans tâche de 100 ms, ` +
        'sans 300 ms de travail et sans attente de 100 ms entre deux images.',
    );
    for (const cost of slow.sort((a, b) => b.work - a.work))
      console.log(
        `  · ${cost.name} : ${cost.work} ms de travail (script ${cost.script}, style ${cost.style}, mise en page ${cost.layout})` +
          `, attente la plus longue entre deux images ${cost.frame} ms` +
          (cost.tasks.length ? `, tâches longues ${cost.tasks.join(' + ')} ms` : ''),
      );
    // (Measured on 19 November 2026: 144 ms at the first opening of the settings with a new profile,
    // 11 and 17 ms at the next two launches with the same one.)
    if (WINDOW && slow.some(cost => cost.frame >= 100))
      console.log(
        '  (Le profil du navigateur est neuf à chaque mesure : la première apparition d’un flou d’arrière-plan est ' +
          'compilée par le pilote graphique, 100 à 250 ms une seule fois. Le navigateur d’un utilisateur la garde.)',
      );
  }
  if (TIMES)
    await writeFile(
      TIMES,
      JSON.stringify({
        total: Date.now() - STARTED,
        steps: stepTimes.map(({ name, part, ms, gap }) => ({ name, part, ms, gap })),
        waits: Object.fromEntries([...waited].sort((a, b) => b[1][1] - a[1][1])),
        settled: Object.fromEntries(settled),
        heldBy: Object.fromEntries([...heldBy].sort((a, b) => b[1] - a[1])),
        until: Object.fromEntries([...polled].sort((a, b) => b[1] - a[1])),
      }),
    );
  if (SEEN) await writeFile(SEEN, [...seenLines].sort().join('\n') + '\n');
  if (RULES)
    await writeFile(RULES, JSON.stringify(Object.fromEntries([...rulesUsed].map(([name, used]) => [name, [...used]]))));
  sayStyles();
  sayStyles = () => {};
  if (surveyed.size) {
    console.log(`Alignements du Studio, relevé (${surveyed.size}) :`);
    for (const [what, steps] of surveyed)
      console.log(`  · ${what}\n      ${steps.length} étape(s), d’abord « ${steps[0]} »`);
  }
  for (const [name, allowed] of allowances)
    for (let index = problems.length - 1; index >= 0; index--)
      if (problems[index][0] === name && problems[index][1] === 'chargement' && allowed.test(problems[index][2]))
        problems.splice(index, 1);
  if (problems.length) {
    console.error('Erreurs de la page :');
    for (const [where, kind, what] of problems) console.error(`  · ${where} [${kind}] ${what}`);
    await finish(1);
  }
  // (23/12) The whole check, and the sources of its end are those of its start: every part went through the same ones.
  if (!FLUIDITY && !STYLES && !RULES && others && CHECKED && (await fingerprint().catch(() => null)) === CHECKED) await notePassed(CHECKED);
  await finish(0);
} catch (error) {
  sayStyles();
  console.error('Vérification de l’interface impossible : ' + error.message);
  for (const [where, kind, what] of problems) console.error(`  · ${where} [${kind}] ${what}`);
  await finish(1);
}
