import test from 'node:test';
import assert from 'node:assert/strict';
import { poserLeMonde } from './fixtures/axolithe.mjs';
import { trialLine, voiceLine, voiceOfValue, voiceState, voiceValue } from '../public/cast-voice.mjs';

/** (0.6.723) La ligne « Voix » de la fiche d'un personnage (public/cast-voice.mjs), sur une page simulée. */
class Element {
  constructor(tag = '', className = '', textContent = '') {
    Object.assign(this, { tag, className, textContent, children: [], attributes: {}, value: '', hidden: false });
  }
  append(...nodes) {
    for (const child of nodes) {
      if (child.parent) child.parent.children = child.parent.children.filter(item => item !== child);
      child.parent = this;
    }
    this.children.push(...nodes);
  }
  replaceChildren(...nodes) {
    this.children = [];
    this.append(...nodes);
  }
  remove() {
    if (this.parent) this.parent.children = this.parent.children.filter(item => item !== this);
    this.parent = null;
  }
  get lastChild() {
    return this.children.at(-1);
  }
  setAttribute(name, value) {
    this.attributes[name] = String(value);
  }
  querySelectorAll(tag) {
    const found = [];
    const walk = element => {
      for (const child of element.children) {
        if (child.tag === tag) found.push(child);
        walk(child);
      }
    };
    walk(this);
    return found;
  }
  find(className) {
    const found = [];
    const walk = element => {
      for (const child of element.children) {
        if (String(child.className).split(' ').includes(className)) found.push(child);
        walk(child);
      }
    };
    walk(this);
    return found;
  }
}
const node = (tag, className, text) => new Element(tag, className, text);
const settle = () => new Promise(resolve => setTimeout(resolve, 5));
const STATE = {
  installed: true,
  reason: '',
  consent: 'C’est ma voix, ou j’ai l’accord de la personne',
  voices: [{ id: 'Gaspard_fr_M_1', name: 'Gaspard', language: 'fr', said: 'Gaspard · français, homme' }],
  samples: [{ id: 's1', name: 'Estelle', seconds: 10.5 }],
};

function page(state = STATE, member = { id: 'm1', name: 'Estelle', voice: null }) {
  const asked = [],
    chosen = [],
    played = [],
    notices = [];
  const api = async (route, body, options) => {
    asked.push([route, body, options]);
    if (route === 'voice') return { json: async () => structuredClone(state) };
    if (route.startsWith('voice/samples?')) return { json: async () => ({ id: 's2', name: member.name, seconds: 8 }) };
    if (route === 'voice/speak' && body.keep === false) return { blob: async () => 'son' };
    return { json: async () => ({ record: { id: 'r1' } }) };
  };
  voiceState(api, true);
  const box = voiceLine({
    api,
    node,
    notice: text => notices.push(text),
    member,
    choose: voice => chosen.push(voice),
    conversation: async () => 'c1',
    project: () => 'p1',
    play: async blob => played.push(blob),
    // (0.6.766) The take kept: the Prises read again before the message says it is there.
    taken: async record => notices.push('taken ' + record.id),
  });
  const [pick] = box.find('cast-voice-pick'),
    buttons = box.find('cast-voice-button'),
    listen = buttons.find(button => button.textContent === 'Écouter'),
    tell = buttons.find(button => button.textContent === 'Dire'),
    [line] = box.find('cast-voice-line');
  return { box, pick, listen, tell, line, asked, chosen, played, notices };
}

test('a voice kept in a sheet is a value of the list, and back', () => {
  assert.equal(voiceValue({ builtin: 'Gaspard_fr_M_1' }), 'builtin:Gaspard_fr_M_1');
  assert.equal(voiceValue({ sample: 's1', name: 'Estelle' }), 'sample:s1');
  assert.equal(voiceValue(null), '');
  assert.deepEqual(voiceOfValue('builtin:Gaspard_fr_M_1'), { builtin: 'Gaspard_fr_M_1' });
  assert.deepEqual(voiceOfValue('sample:s1', STATE.samples), { sample: 's1', name: 'Estelle' });
  assert.equal(voiceOfValue(''), null);
  assert.equal(voiceOfValue('add'), null);
  assert.equal(trialLine('Estelle'), 'Bonjour, je m’appelle Estelle.');
});

test('the line lists the recordings and the voices of the model; « Écouter » plays a trial line', async () => {
  const view = page();
  await settle();
  assert.deepEqual(
    view.pick.querySelectorAll('option').map(option => [option.value, option.textContent]),
    [
      ['', 'Aucune'],
      ['sample:s1', 'Estelle · 10,5 s'],
      ['builtin:Gaspard_fr_M_1', 'Gaspard · français, homme'],
      ['add', 'Un enregistrement…'],
    ],
  );
  // Without a voice, nothing to hear nor to say, and why.
  assert.equal(view.listen.disabled, true);
  assert.equal(view.listen.title, 'Choisissez d’abord une voix.');
  view.pick.value = 'builtin:Gaspard_fr_M_1';
  view.pick.onchange();
  assert.deepEqual(view.chosen, [{ builtin: 'Gaspard_fr_M_1' }]);
  assert.equal(view.listen.disabled, false);
  await view.listen.onclick();
  const [, body] = view.asked.find(([route]) => route === 'voice/speak');
  assert.deepEqual(body, { text: 'Bonjour, je m’appelle Estelle.', voice: { builtin: 'Gaspard_fr_M_1' }, keep: false });
  assert.deepEqual(view.played, ['son']);
});

test('a recording is asked only once the box of the consent is ticked, and is sent with it', async () => {
  const view = page();
  await settle();
  view.pick.value = 'add';
  view.pick.onchange();
  const [consent] = view.box.find('cast-voice-consent'),
    [box] = consent.children,
    record = view.box.find('cast-voice-button').find(button => button.textContent === 'Choisir…');
  assert.equal(view.box.find('cast-voice-adding')[0].hidden, false);
  assert.equal(consent.lastChild.textContent, STATE.consent);
  assert.equal(record.disabled, true);
  assert.equal(record.title, 'Cochez d’abord la case.');
  box.checked = true;
  box.onchange();
  assert.equal(record.disabled, false);
  const [file] = view.box.children.filter(child => child.tag === 'input' && child.type === 'file');
  file.files = [{ name: 'estelle.wav' }];
  await file.onchange();
  const [route, sent, options] = view.asked.find(([asked]) => asked.startsWith('voice/samples?'));
  assert.equal(route, 'voice/samples?name=Estelle&consent=1');
  assert.deepEqual([sent, options], [{ name: 'estelle.wav' }, { raw: true }]);
  assert.deepEqual(view.chosen.at(-1), { sample: 's2', name: 'Estelle' });
});

test('« Dire »: the reply is said by the character, with the voice of its sheet, kept as a take', async () => {
  const view = page(STATE, { id: 'm1', name: 'Estelle', voice: { sample: 's1', name: 'Estelle' } });
  await settle();
  assert.equal(view.pick.value, 'sample:s1');
  view.line.value = 'Tu entends ce silence ?';
  await view.tell.onclick();
  const [, body] = view.asked.find(([route]) => route === 'voice/speak');
  assert.deepEqual(body, { member: 'm1', project: 'p1', text: 'Tu entends ce silence ?', conversationId: 'c1' });
  assert.match(view.notices.at(-1), /^Réplique de Estelle gardée dans les Prises/);
  // (0.6.766) The Prises have it before the message says so (it was there only after a reload, 05/12).
  assert.equal(view.notices.at(-2), 'taken r1');
  // A word that suits a woman as a man.
  assert.equal(view.line.placeholder, 'Une réplique à dire');
});

test('(0.6.766) « Écouter »: the trial line in the language of the voice of the model', async () => {
  const state = {
    ...STATE,
    voices: [...STATE.voices, { id: 'Imogen_en-British_F_1', name: 'Imogen', language: 'en', said: 'Imogen' }],
  };
  const view = page(state, { id: 'm1', name: 'Nora', voice: { builtin: 'Imogen_en-British_F_1' } });
  await settle();
  await view.listen.onclick();
  assert.equal(view.asked.find(([route]) => route === 'voice/speak')[1].text, 'Hello, my name is Nora.');
  assert.equal(trialLine('Nora', 'de'), 'Hallo, ich heiße Nora.');
  assert.equal(trialLine('Nora', 'xx'), 'Bonjour, je m’appelle Nora.');
  // A recording: French, as before.
  const own = page(STATE, { id: 'm1', name: 'Nora', voice: { sample: 's1', name: 'Estelle' } });
  await settle();
  await own.listen.onclick();
  assert.equal(own.asked.find(([route]) => route === 'voice/speak')[1].text, 'Bonjour, je m’appelle Nora.');
});

test('without its model the line is greyed, the reason in its bubble', async () => {
  const reason = 'Voix indisponible : son modèle n’est pas installé.';
  const view = page({ installed: false, reason, voices: [], samples: [] });
  await settle();
  for (const control of [view.pick, view.listen, view.tell]) {
    assert.equal(control.disabled, true);
    assert.equal(control.title, 'Voix indisponible : son modèle n’est pas installé.');
  }
  // No button to download when nothing is said of its files.
  assert.deepEqual(view.box.find('cast-voice-download'), []);
});

test('ce qui manquait est relu à la fiche suivante : un serveur muet un instant, un llama.cpp installé depuis', async () => {
  const lire = async state => (await voiceState(async () => (state instanceof Error ? Promise.reject(state) : Response.json(state)))).installed;
  await voiceState(async () => Response.json({ installed: false }), true);
  assert.equal(await lire(new Error('muet')), false);
  assert.equal(await lire({ ...STATE, installed: false }), false);
  assert.equal(await lire(STATE), true);
  // Prête, elle n'est plus demandée.
  assert.equal(await lire(new Error('jamais demandée')), true);
});

test('une fiche ouverte pendant le téléchargement des voix les a dès qu’elles sont là', async t => {
  const vrai = setTimeout;
  poserLeMonde({ setTimeout: suite => vrai(suite, 0) }, t);
  const job = { state: 'running' },
    absente = { ...STATE, installed: false, reason: 'Voix indisponible.', job },
    etats = [absente, absente, { ...STATE, job: { state: 'done' } }],
    api = async () => Response.json(etats.length > 1 ? etats.shift() : etats[0]);
  void voiceState(api, true);
  const box = voiceLine({ api, node, member: { id: 'm1', name: 'Estelle', voice: null }, choose() {} }),
    [pick] = box.find('cast-voice-pick');
  await new Promise(fin => vrai(fin, 50));
  assert.equal(pick.disabled, false);
});

test('its files not here: (0.6.916) a small button beside « Écouter », what and how much in its bubble, the model and its licence', async () => {
  const model = { name: 'ZONOS3 Mini', author: 'Zyphra', left: 1997229088, license: { name: 'Apache-2.0' } };
  const missing = { installed: false, reason: 'Voix indisponible.', voices: [], samples: [], model };
  missing.job = { state: 'idle' };
  const view = page(missing);
  await settle();
  const [offered] = view.box.find('cast-voice-download');
  assert.deepEqual(
    [offered.parent.children.indexOf(offered), offered.attributes['aria-label'], offered.title],
    [2, 'Télécharger les voix (2,0 Go)', 'Télécharger les voix · 2,0 Go\nZONOS3 Mini, de Zyphra · Apache-2.0'],
  );
});
