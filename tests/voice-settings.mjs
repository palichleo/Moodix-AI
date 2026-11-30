// (0.6.525) Paramètres › Moodix AI › Voix (public/voice-settings.mjs): its line, its button and its licence before
// the download, « Retirer » asked first, greyed with its reason where the voice cannot run.
import test from 'node:test';
import assert from 'node:assert/strict';
import { licenseTip, setupVoiceSettings, voiceLine } from '../public/voice-settings.mjs';

const MB = 1024 ** 2;
const license = { name: 'CC-BY-4.0', url: 'https://spdx.org/licenses/CC-BY-4.0.html' };

test('its line: to download with its size and licence, coming, being prepared, installed', () => {
  const model = { bytes: 467 * MB, left: 467 * MB, license };
  assert.equal(voiceLine({ installed: false, model }), 'Estelle, de Kyutai · 467 Mo à télécharger · CC BY 4.0');
  assert.equal(voiceLine(null), 'Estelle, de Kyutai · CC BY 4.0');
  assert.equal(
    voiceLine({ model, job: { state: 'running', received: 100 * MB, total: 200 * MB, current: 'model.safetensors' } }),
    'Téléchargement : 50 % · 100 Mo sur 200 Mo',
  );
  assert.equal(voiceLine({ model, job: { state: 'running', current: 'Préparation de la voix' } }), 'Préparation de la voix…');
  assert.equal(voiceLine({ installed: true, model }), 'Estelle, de Kyutai · installée · 467 Mo');
  assert.equal(licenseTip(license), 'Licence CC BY 4.0 : usage personnel et commercial permis, en citant Kyutai.');
});

function page() {
  const element = () => {
    const own = new Map();
    return {
      textContent: '',
      title: '',
      hidden: false,
      disabled: false,
      dataset: {},
      setAttribute: (name, value) => own.set(name, String(value)),
      removeAttribute: name => own.delete(name),
      getAttribute: name => (own.has(name) ? own.get(name) : null),
    };
  };
  const elements = {
    'voice-settings': element(),
    'voice-model': element(),
    'voice-get': element(),
    'voice-state': element(),
    settings: { open: true },
  };
  return { $: id => elements[id], elements };
}

test('« Télécharger », then « Annuler » while it comes; « Retirer » asked first; greyed with its reason', async () => {
  const { $, elements } = page(),
    asked = [],
    questions = [],
    refreshed = [];
  let status = { installed: false, available: true, model: { bytes: 467 * MB, left: 467 * MB, license }, job: {} };
  const api = async (route, body) => {
    asked.push(route);
    if (route === 'voice/download') status = { ...status, job: { state: 'running', received: 0, total: 467 * MB } };
    if (route === 'voice/remove') status = { ...status, installed: false, job: { state: 'idle' } };
    return { json: async () => structuredClone(status) };
  };
  const ui = setupVoiceSettings({
    $,
    api,
    voice: { refresh: () => refreshed.push(true) },
    confirmFn: text => (questions.push(text), true),
    wait: async () => {
      // The installation ends while it is followed.
      status = { ...status, installed: true, job: { state: 'done' } };
    },
  });
  await ui.load();
  const get = elements['voice-get'];
  assert.equal(get.textContent, 'Télécharger');
  assert.equal(get.title, licenseTip(license), 'its licence under the pointer, before anything comes');
  get.onclick();
  await new Promise(resolve => setTimeout(resolve, 10));
  assert.deepEqual(asked.slice(0, 2), ['voice', 'voice/download']);
  assert.equal(get.textContent, 'Retirer');
  assert.ok(refreshed.length, 'the conversation vocale told (Pocket in place of the voice of the system)');
  get.onclick();
  await new Promise(resolve => setTimeout(resolve, 10));
  assert.equal(questions.length, 1);
  assert.match(questions[0], /^Retirer la voix de cet ordinateur \? Ses fichiers \(467 Mo\) sont effacés/);
  assert.equal(asked.at(-1), 'voice/remove');
  assert.equal(get.textContent, 'Télécharger');

  // Where it cannot run: greyed, its reason under the pointer, nothing asked at a click.
  status = { ...status, available: false, why: 'La voix de Moodix demande Windows ou Linux, sur un processeur x64.' };
  await ui.load();
  assert.equal(get.getAttribute('aria-disabled'), 'true');
  assert.equal(get.title, status.why);
  const before = asked.length;
  get.onclick();
  await new Promise(resolve => setTimeout(resolve, 10));
  assert.equal(asked.length, before);
});

test('a failure of the installation is said under the line, in its words', async () => {
  const { $, elements } = page();
  const status = {
    installed: false,
    available: true,
    model: { bytes: 1, left: 1, license },
    job: { state: 'error', error: 'Pas de connexion à Internet : la voix ne s’est pas installée.' },
  };
  const ui = setupVoiceSettings({ $, api: async () => ({ json: async () => status }) });
  await ui.load();
  assert.equal(elements['voice-state'].hidden, false);
  assert.equal(elements['voice-state'].textContent, status.job.error);
});
