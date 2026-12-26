import assert from 'node:assert/strict';
import test from 'node:test';
import { missingFileCard, roomText, sizeText } from '../public/missing-file.mjs';
import { poserPage } from './fixtures/page.mjs';

// (0.6.506) The engine of a new installation as the server says it on Windows (measured on 27/11): « 2,1 Go ».
const ENGINE = 2_300_676_470;

// Un fichier qui manque (missing-file.mjs) : le bloc d'une demande, au fil.
const settle = () => new Promise(resolve => setTimeout(resolve, 0));
const tous = (racine, classe) => racine.querySelectorAll('.' + classe);
const texte = (racine, classe) => racine.querySelector('.' + classe)?.textContent;
/** Les fichiers : leur nom et leur taille. */
const fichiers = racine => tous(racine, 'manque-fichier').map(ligne => ligne.children.map(part => part.textContent));
const boutons = racine => tous(racine, 'bouton').map(un => un.textContent);
/** Le premier bouton, celui qu'on presse d'abord. */
const premier = racine => tous(racine, 'bouton')[0];
const element = (balise, classe = '') => {
  const fait = document.createElement(balise);
  if (classe) fait.className = classe;
  return fait;
};
/** Une page d'essai et, dedans, ce qui reçoit la carte. */
const poser = () => {
  const hote = element('div');
  document.body.append(hote);
  return hote;
};

test('53 · a missing file: its card, the download as it goes, « Arrêter », and the request again once it is there', async t => {
  poserPage(t);
  const host = poser(),
    asked = [];
  let ready = 0;
  const jobs = [
    { job: { state: 'idle' } },
    { job: { state: 'running', workflowId: 'wan-scail2', received: 3.4 * 1024 ** 3, total: 28.6 * 1024 ** 3 } },
    { job: { state: 'done', workflowId: 'wan-scail2', received: 28.6 * 1024 ** 3, total: 28.6 * 1024 ** 3 } },
  ];
  const request = {
    requestId: 'r',
    tool: 'replace_character',
    workflowName: 'Wan SCAIL 2',
    mediaType: 'video',
    missing: {
      workflowId: 'wan-scail2',
      files: [{ file: 'wan2.2_scail_14B.safetensors', size: 28.6 * 1024 ** 3 }],
      bytes: 28.6 * 1024 ** 3,
      left: 28.6 * 1024 ** 3,
    },
  };
  const card = missingFileCard({
    host,
    request,
    api: async (route, body) => {
      asked.push([route, body]);
      return {
        json: async () =>
          route === 'downloads/start'
            ? { state: 'running', workflowId: 'wan-scail2', received: 0, total: 28.6 * 1024 ** 3 }
            : route === 'downloads'
              ? (jobs.shift() ?? jobs.at(-1))
              : {},
      };
    },
    onReady: () => ++ready > 0,
    wait: () => settle(),
  });
  await settle();
  assert.equal(texte(host, 'demande-titre'), 'Il manque un fichier · Vidéo · Wan SCAIL 2');
  assert.deepEqual(fichiers(host), [['wan2.2_scail_14B.safetensors', '28,6 Go']]);
  assert.deepEqual(boutons(host), ['Télécharger · 28,6 Go', 'Annuler']);
  await card.start();
  assert.deepEqual(asked.find(([route]) => route === 'downloads/start')[1], { id: 'wan-scail2' });
  assert.equal(ready, 1, 'the request goes again');
  assert.equal(texte(host, 'manque-fait'), 'Le fichier est là. Je reprends votre demande…');
  assert.deepEqual(boutons(host), []);
  assert.equal(sizeText(3.4 * 1024 ** 3), '3,4 Go');
  // Written in the conversation meanwhile: not sent on its own; « Reprendre la demande ».
  const later = poser(),
    resumed = [];
  let polls = 0;
  const waiting = missingFileCard({
    host: later,
    request,
    api: async route => ({
      json: async () =>
        route === 'downloads'
          ? { job: ++polls > 1 ? { state: 'done', workflowId: 'wan-scail2' } : { state: 'idle' } }
          : { state: 'running', workflowId: 'wan-scail2', received: 0, total: 1 },
    }),
    onReady: () => false,
    onResume: () => resumed.push(true),
    wait: () => settle(),
  });
  await settle();
  await waiting.start();
  assert.equal(texte(later, 'manque-fait'), 'Wan SCAIL 2 est prêt');
  assert.deepEqual(boutons(later), ['Reprendre la demande']);
  premier(later).click();
  assert.deepEqual(resumed, [true]);
  // « Annuler » leaves its line, as a proposal does.
  card.cancel();
  assert.deepEqual(
    host.children.map(child => [child.className, child.textContent]),
    [['message-step', 'Proposition annulée.']],
  );
});

test('(0.6.479) 53 · a new installation: the engine comes with the file, in its size, said as prepared', async t => {
  poserPage(t);
  const GIB = 1024 ** 3,
    total = 20 * GIB + ENGINE,
    host = poser(),
    jobs = [
      { job: { state: 'idle' } },
      { job: { state: 'running', workflowId: 'qwen', engine: 'preparing', current: 'Préparation du moteur' } },
      { job: { state: 'cancelled', workflowId: 'qwen', engine: 'preparing', received: 20 * GIB, total } },
    ];
  Object.assign(jobs[1].job, { received: 20 * GIB, total });
  const card = missingFileCard({
    host,
    request: {
      requestId: 'r',
      tool: 'edit_image',
      workflowName: 'Qwen-Image-Edit',
      missing: {
        workflowId: 'qwen',
        files: [{ file: 'qwen_image_edit_2511.safetensors', size: 20 * GIB }],
        bytes: 20 * GIB,
        left: 20 * GIB,
        engine: { bytes: ENGINE },
      },
    },
    api: async route => ({
      json: async () =>
        route === 'downloads/start'
          ? { state: 'running', workflowId: 'qwen', engine: 'waiting', received: 0, total }
          : (jobs.shift() ?? jobs.at(-1)),
    }),
    wait: async () => {
      await settle();
      // What it says while the engine is prepared, under its line.
      said.push(texte(host, 'manque-attente') ?? '');
    },
  });
  const said = [];
  await settle();
  // The size of the whole on its button; the engine said under the files.
  assert.equal(premier(host).textContent, 'Télécharger · 22,1 Go');
  assert.match(
    texte(host, 'manque-note'),
    / Le moteur de génération d’Axolithe se télécharge avec : environ 2,1 Go, une seule fois pour tous les modèles\.$/,
  );
  await card.start();
  assert.ok(said.includes('Préparation du moteur de génération : quelques minutes, une seule fois.'), said.join(' | '));
  // Stopped while the engine was prepared: its files are there, the engine is what is left.
  assert.equal(premier(host).textContent, 'Télécharger · 2,1 Go');
});

test('(0.6.479) 53 · its files all here, on a new installation: the engine alone, said as such', async t => {
  poserPage(t);
  // Qwen-Image-Edit downloaded on a new installation (27/11): the chat answered « Moteur de génération arrêté. ».
  const GIB = 1024 ** 3,
    host = poser(),
    asked = [];
  const card = missingFileCard({
    host,
    request: {
      requestId: 'r',
      tool: 'edit_image',
      workflowName: 'Qwen-Image-Edit',
      missing: { workflowId: 'qwen', files: [], bytes: 0, left: 0, engine: { bytes: ENGINE } },
    },
    api: async (route, body) => {
      asked.push([route, body]);
      return {
        json: async () =>
          route === 'downloads/start'
            ? { state: 'running', workflowId: 'qwen', engine: 'preparing', received: 0, total: ENGINE }
            : { job: asked.length > 2 ? { state: 'done', workflowId: 'qwen', engine: 'ready' } : { state: 'idle' } },
      };
    },
    onReady: () => true,
    wait: () => settle(),
  });
  await settle();
  assert.equal(card.card.querySelector('.demande').getAttribute('aria-label'), 'Il manque le moteur de génération');
  assert.equal(texte(host, 'demande-titre'), 'Il manque le moteur de génération · Image · Qwen-Image-Edit');
  assert.deepEqual(fichiers(host), [['Moteur de génération d’Axolithe', '2,1 Go']]);
  assert.equal(
    texte(host, 'manque-note'),
    'Les fichiers sont là : il manque le moteur de génération d’Axolithe, environ 2,1 Go, ' +
      'installé une seule fois pour tous les modèles.',
  );
  assert.equal(premier(host).textContent, 'Télécharger · 2,1 Go');
  await card.start();
  assert.deepEqual(asked.find(([route]) => route === 'downloads/start')[1], { id: 'qwen' });
  assert.equal(texte(host, 'manque-fait'), 'Le moteur est prêt. Je reprends votre demande…');
});

test('(0.6.479) 53 · behind a Hugging Face account: the model named, its token, its engine', async t => {
  poserPage(t);
  // LTX 2.5 on a new installation: « Ce fichier demande un compte » under six files, and « Télécharger · 41,2 Go »
  // where its files made 38,2 Go, the engine said nowhere.
  const GIB = 1024 ** 3,
    host = poser();
  missingFileCard({
    host,
    request: {
      requestId: 'r',
      tool: 'create_video',
      mediaType: 'video',
      workflowName: 'LTX 2.5',
      missing: {
        workflowId: 'ltx',
        files: [{ file: 'ltx-2.5.safetensors', size: 20 * GIB }],
        bytes: 20 * GIB,
        left: 20 * GIB,
        needsToken: true,
        page: 'huggingface.co/Lightricks/LTX-2.5',
        engine: { bytes: ENGINE },
      },
    },
    api: async () => ({ json: async () => ({ job: { state: 'idle' } }) }),
    wait: () => settle(),
  });
  await settle();
  assert.equal(
    texte(host, 'manque-note'),
    'LTX 2.5 demande un compte Hugging Face : acceptez la licence sur huggingface.co/Lightricks/LTX-2.5 avec ce ' +
      'compte, créez un jeton de lecture sur huggingface.co/settings/tokens, puis enregistrez votre jeton dans ' +
      'Paramètres › Cloud › Hugging Face. Le moteur de génération d’Axolithe se télécharge avec : environ 2,1 Go, ' +
      'une seule fois pour tous les modèles.',
  );
  assert.equal(premier(host).textContent, 'Télécharger · 22,1 Go');
});

test('(0.6.479) 53 · no token yet: « Télécharger » greyed, why in its bubble, back once one is saved', async t => {
  poserPage(t);
  // (Decision of 27/11: pressed, the server refused it, and said so in red under the card.)
  const GIB = 1024 ** 3,
    events = new EventTarget(),
    account =
      'LTX 2.5 demande un compte Hugging Face : acceptez la licence sur huggingface.co/Lightricks/LTX-2.5 avec ce ' +
      'compte, créez un jeton de lecture sur huggingface.co/settings/tokens, puis enregistrez votre jeton dans ' +
      'Paramètres › Cloud › Hugging Face.',
    request = () => ({
      requestId: 'r',
      tool: 'create_video',
      mediaType: 'video',
      workflowName: 'LTX 2.5',
      missing: {
        workflowId: 'ltx',
        files: [{ file: 'ltx-2.5.safetensors', size: 20 * GIB }],
        bytes: 20 * GIB,
        left: 20 * GIB,
        needsToken: true,
        page: 'huggingface.co/Lightricks/LTX-2.5',
      },
    });
  // (La page d'essai ne garde pas les événements du document : ici, si.)
  for (const nom of ['addEventListener', 'removeEventListener']) document[nom] = events[nom].bind(events);
  {
    const host = poser(),
      asked = [],
      comptes = [];
    const card = missingFileCard({
      host,
      onAccount: why => comptes.push(why),
      request: request(),
      api: async route => {
        asked.push(route);
        return { json: async () => ({ job: { state: 'idle' }, hasToken: false }) };
      },
      wait: () => settle(),
    });
    await settle();
    const go = () => tous(host, 'bouton').find(un => un.textContent.startsWith('Télécharger'));
    assert.deepEqual(boutons(host), ['Ouvrir mon compte', 'Télécharger · 20,0 Go', 'Annuler']);
    assert.deepEqual([go().getAttribute('aria-disabled'), go().dataset.tip, texte(host, 'manque-note')], ['true', account, account]);
    premier(host).click();
    assert.deepEqual(comptes, [account]);
    await card.start();
    assert.equal(asked.includes('downloads/start'), false);
    // Saved in Paramètres › Cloud › Hugging Face (app.js): « Télécharger » again, the note of a download.
    events.dispatchEvent(new CustomEvent('axolithe:token', { detail: { hasToken: true } }));
    assert.deepEqual([go().getAttribute('aria-disabled'), go().dataset.tip], [null, undefined]);
    assert.deepEqual(boutons(host), ['Télécharger · 20,0 Go', 'Annuler']);
    assert.match(texte(host, 'manque-note'), /^Il va dans votre dossier des modèles/);
  }
  // Saved before the card is drawn (a conversation opened again later): never greyed.
  const later = poser();
  missingFileCard({
    host: later,
    request: request(),
    api: async () => ({ json: async () => ({ job: { state: 'idle' }, hasToken: true }) }),
    wait: () => settle(),
  });
  await settle();
  assert.equal(premier(later).getAttribute('aria-disabled'), null);
});

test('(0.6.479) 53 · several files: « Il manque des fichiers », and they are there once downloaded', async t => {
  poserPage(t);
  const host = poser();
  const card = missingFileCard({
    host,
    request: {
      requestId: 'r',
      tool: 'create_video',
      workflowName: 'LTX 2.5',
      mediaType: 'video',
      missing: {
        workflowId: 'ltx',
        files: [
          { file: 'a.safetensors', size: 5 },
          { file: 'b.safetensors', size: 5 },
        ],
        bytes: 10,
        left: 10,
      },
    },
    api: async route => ({
      json: async () =>
        route === 'downloads/start'
          ? { state: 'running', workflowId: 'ltx', received: 0, total: 10 }
          : { job: { state: 'done', workflowId: 'ltx' } },
    }),
    onReady: () => true,
    wait: () => settle(),
  });
  await settle();
  assert.equal(card.card.querySelector('.demande').getAttribute('aria-label'), 'Il manque des fichiers');
  assert.equal(texte(host, 'demande-titre'), 'Il manque des fichiers · Vidéo · LTX 2.5');
  assert.match(
    texte(host, 'manque-note'),
    /^Ils vont dans votre dossier des modèles, depuis Hugging Face\. /,
  );
  await card.start();
  assert.equal(texte(host, 'manque-fait'), 'Les fichiers sont là. Je reprends votre demande…');
});

test('53 · the licences of the files are shown before the download; one with conditions is read and confirmed first', async t => {
  poserPage(t);
  const minimax = {
      name: 'MiniMax H3 Community License Agreement',
      url: 'https://huggingface.co/MiniMaxAI/MiniMax-H3/blob/main/LICENSE',
      limits:
        'Non licencié dans l’Union européenne, au Royaume-Uni, en Corée du Sud ni aux États-Unis, pour le modèle comme pour ses sorties.',
      restricted: true,
    },
    apache = { name: 'Apache-2.0', url: 'https://spdx.org/licenses/Apache-2.0.html', limits: '', restricted: false };
  const cardOf = (files, answer = async () => ({ state: 'running', workflowId: 'h3', received: 0, total: 10 })) => {
    const host = poser(),
      asked = [];
    const card = missingFileCard({
      host,
      request: {
        requestId: 'r',
        tool: 'create_video',
        workflowName: 'MiniMax H3 Omni',
        mediaType: 'video',
        missing: { workflowId: 'h3', files, bytes: 10, left: 10 },
      },
      api: async (route, body) => {
        asked.push([route, body]);
        if (route === 'downloads/start') return { json: async () => answer(body) };
        return { json: async () => ({ job: { state: 'done', workflowId: 'h3' } }) };
      },
      onReady: () => true,
      wait: () => settle(),
    });
    return { host, card, starts: () => asked.filter(([route]) => route === 'downloads/start').map(([, body]) => body) };
  };
  const lines = host =>
    tous(host, 'license-item').map(item =>
      item
        .tous()
        .filter(part => part.children.every(enfant => typeof enfant === 'string'))
        .map(part => part.textContent)
        .filter(Boolean),
    );

  // Two licences: the one with conditions first, each with its link, its files and its limits.
  const f = cardOf([
    { file: 'qwen25_tokenizer', size: 5, license: apache },
    { file: 'fasth3.safetensors', size: 3, license: minimax },
    { file: 'h3_vae.safetensors', size: 2, license: minimax },
  ]);
  await settle();
  assert.equal(texte(f.host, 'license-head'), 'Licences');
  assert.deepEqual(lines(f.host), [
    [
      'MiniMax H3 Community License Agreement',
      'à conditions',
      'fasth3.safetensors, h3_vae.safetensors',
      minimax.limits,
    ],
    ['Apache-2.0', 'qwen25_tokenizer'],
  ]);
  const [link] = tous(f.host, 'license-name');
  assert.deepEqual([link.balise, link.href, link.target, link.rel], ['a', minimax.url, '_blank', 'noopener noreferrer']);
  assert.deepEqual(boutons(f.host), ['Télécharger · 1 Mo', 'Annuler']);
  // « Télécharger »: nothing leaves; the licence with conditions alone, to read, and the question.
  await f.card.start();
  assert.deepEqual(f.starts(), []);
  assert.equal(f.host.querySelector('.license-block').getAttribute('data-confirm'), 'true');
  assert.equal(texte(f.host, 'license-head'), 'À lire avant de télécharger');
  assert.deepEqual(
    lines(f.host).map(line => line[0]),
    ['MiniMax H3 Community License Agreement'],
  );
  assert.match(
    texte(f.host, 'license-limits'),
    /Union européenne, au Royaume-Uni, en Corée du Sud ni aux États-Unis/,
  );
  assert.equal(
    texte(f.host, 'manque-question'),
    'Vous avez lu cette licence et vous en acceptez les conditions ?',
  );
  assert.deepEqual(boutons(f.host), ['J’ai lu, télécharger · 1 Mo', 'Retour']);
  // « Retour »: as before, nothing sent. Confirmed: the request says so.
  f.card.back();
  assert.deepEqual(boutons(f.host), ['Télécharger · 1 Mo', 'Annuler']);
  assert.equal(f.host.querySelector('.license-block').getAttribute('data-confirm'), null);
  await f.card.start();
  await f.card.confirm();
  assert.deepEqual(f.starts(), [{ id: 'h3', accepted: true }]);

  // Free licences alone: named, one licence for all the files (no list of files), and no step more.
  const free = cardOf([
    { file: 'a.safetensors', size: 5, license: apache },
    { file: 'b.safetensors', size: 5, license: apache },
  ]);
  await settle();
  assert.equal(texte(free.host, 'license-head'), 'Licence');
  assert.deepEqual(lines(free.host), [['Apache-2.0']]);
  await free.card.start();
  assert.deepEqual(free.starts(), [{ id: 'h3' }]);

  // A refusal of the server (no token, say) is said on the card, back to its first state.
  const refused = cardOf([{ file: 'fasth3.safetensors', size: 3, license: minimax }], async () => {
    throw new Error('Ces fichiers demandent un compte Hugging Face.');
  });
  await settle();
  await refused.card.start();
  await refused.card.confirm();
  assert.equal(texte(refused.host, 'manque-erreur'), 'Ces fichiers demandent un compte Hugging Face.');
  assert.deepEqual(boutons(refused.host), ['Télécharger · 1 Mo', 'Annuler']);

  // (0.6.288) Two clicks before the answer: one request. The server refuses a second start (« déjà en cours »),
  // and that refusal put the card back to « Télécharger », an error written over a download that went on.
  let started = 0;
  const twice = cardOf([{ file: 'a.safetensors', size: 5, license: apache }], async () => {
    if (started++) throw new Error('Un téléchargement est déjà en cours.');
    await settle();
    return { state: 'running', workflowId: 'h3', received: 0, total: 10 };
  });
  await settle();
  await Promise.all([twice.card.start(), twice.card.start()]);
  assert.deepEqual(twice.starts(), [{ id: 'h3' }]);
  assert.deepEqual(tous(twice.host, 'manque-erreur'), []);
  // And a start that failed lets the next click try again.
  started = 1;
  const retried = cardOf([{ file: 'a.safetensors', size: 5, license: apache }], async () => {
    if (started++ === 1) throw new Error('Pas assez de place.');
    return { state: 'running', workflowId: 'h3', received: 0, total: 10 };
  });
  await settle();
  await retried.card.start();
  assert.equal(texte(retried.host, 'manque-erreur'), 'Pas assez de place.');
  await retried.card.start();
  assert.deepEqual([retried.starts().length, tous(retried.host, 'manque-erreur')], [2, []]);
});

test('53 · while Windows holds a file just downloaded, the card says it waits, under its line; then nothing more (0.6.90)', async t => {
  poserPage(t);
  // The line stood full, « 28,6 Go / 28,6 Go », for a minute without a word.
  const host = poser(),
    said = [],
    full = 28.6 * 1024 ** 3,
    jobs = [
      { job: { state: 'idle' } },
      { job: { state: 'running', workflowId: 'wan-scail2', received: full, total: full, current: 'wan2.2_scail_14B.safetensors : en attente que Windows libère le fichier' } },
      { job: { state: 'running', workflowId: 'wan-scail2', received: full, total: full, current: 'wan2.2_scail_14B.safetensors' } },
      { job: { state: 'done', workflowId: 'wan-scail2', received: full, total: full } },
    ];
  const card = missingFileCard({
    host,
    request: {
      requestId: 'r',
      tool: 'replace_character',
      workflowName: 'Wan SCAIL 2',
      mediaType: 'video',
      missing: { workflowId: 'wan-scail2', files: [{ file: 'wan2.2_scail_14B.safetensors', size: full }], bytes: full, left: full },
    },
    api: async route => ({
      json: async () =>
        route === 'downloads/start'
          ? { state: 'running', workflowId: 'wan-scail2', received: 0, total: full }
          : route === 'downloads'
            ? (jobs.shift() ?? { job: { state: 'done', workflowId: 'wan-scail2' } })
            : {},
    }),
    onReady: () => true,
    wait: () => (said.push(tous(host, 'manque-attente').filter(item => !item.hidden).map(item => item.textContent)), settle()),
  });
  await settle();
  await card.start();
  assert.deepEqual(said, [['wan2.2_scail_14B.safetensors : en attente que Windows libère le fichier'], []]);
});

test('(0.6.225) a model converted after its download says the room it needs, on the card of the missing file', async t => {
  poserPage(t);
  const giga = 1024 ** 3,
    sentence = 'Il faut 61,2 Go de place libre : après le téléchargement, les fichiers sont convertis pour le moteur d’Axolithe, puis les originaux sont effacés.';
  // The offer of the server: `convert`, and `room` (what is left to fetch and the converted files beside them).
  assert.equal(roomText({ convert: true, room: 61.2 * giga, left: 30.6 * giga, bytes: 30.6 * giga }), sentence);
  for (const none of [null, undefined, {}, { convert: false, room: 61.2 * giga }, { convert: true }, { convert: true, room: 0 }, { room: 5 * giga }]) assert.equal(roomText(none), '', JSON.stringify(none));
  const draw = missing => {
    const host = poser();
    missingFileCard({
      host,
      request: { workflowId: 'cam', workflowName: 'Wan 2.2 Caméra', mediaType: 'video', missing },
      api: async () => ({ json: async () => ({}) }),
      wait: () => settle(),
    });
    return texte(host, 'manque-note');
  };
  const files = [{ role: 'model', file: 'wan2.2_fun_camera_high.safetensors', size: 15.3 * giga, license: null }],
    plain = 'Il va dans votre dossier des modèles, depuis Hugging Face. Le téléchargement reprend où il en était si vous l’arrêtez.';
  assert.equal(draw({ files, bytes: 30.6 * giga, left: 30.6 * giga, convert: true, room: 61.2 * giga }), plain + ' ' + sentence);
  assert.equal(draw({ files, bytes: 30.6 * giga, left: 30.6 * giga }), plain);
  await settle();
});

test('(0.6.493) une carte plus haute que la conversation garde sa tête à l’écran', async t => {
  poserPage(t);
  // (La page tient la conversation à sa fin quand elle grandit : son ResizeObserver répond avant celui de la carte.)
  const watchers = [],
    moves = [],
    before = globalThis.ResizeObserver;
  globalThis.ResizeObserver = class {
    constructor(answer) {
      Object.assign(this, { answer, watched: [], off: false });
      watchers.push(this);
    }
    observe(target) {
      this.watched.push(target);
    }
    disconnect() {
      this.off = true;
    }
  };
  const giga = 1024 ** 3,
    files = [{ file: 'ltx-2.5-22b-distilled-transformer-comfy-int8-convrot.safetensors', size: 20 * giga }],
    missing = { workflowId: 'ltx25', files, bytes: 20 * giga },
    area = element('main', 'chat-area');
  Object.assign(area, { getBoundingClientRect: () => ({ top: 114 }), scrollBy: move => moves.push(move) });
  document.body.append(area);
  const draw = top => {
    const host = element('div');
    area.append(host);
    const card = missingFileCard({
      host,
      request: { workflowName: 'LTX 2.5', mediaType: 'video', missing },
      api: async () => ({ json: async () => ({ job: { state: 'idle' } }) }),
      wait: () => settle(),
    }).card;
    card.getBoundingClientRect = () => ({ top });
    return card;
  };
  try {
    draw(32);
    assert.equal(watchers.length, 1);
    assert.equal(watchers[0].watched[0].className, 'manque-carte');
    watchers[0].answer();
    // Jusqu'à la tête de la carte (32), sous le masque du haut de la conversation (114 + 14), 8 px de plus.
    assert.deepEqual(moves, [{ top: -104, behavior: 'instant' }]);
    assert.equal(watchers[0].off, true, 'une fois, à son arrivée');
    draw(-5);
    watchers[1].answer();
    assert.deepEqual(moves.at(-1), { top: -141, behavior: 'instant' });
    draw(300);
    watchers[2].answer();
    assert.equal(moves.length, 2);
  } finally {
    globalThis.ResizeObserver = before;
  }
  await settle();
});

test('53 · pendant le téléchargement : son pourcentage, « Arrêter », puis ce qui reste à prendre', async t => {
  poserPage(t);
  const giga = 1024 ** 3,
    host = poser(),
    asked = [];
  let fin = false;
  const card = missingFileCard({
    host,
    request: { workflowName: 'Krea 2', mediaType: 'image', missing: { workflowId: 'krea', files: [{ file: 'krea2.safetensors', size: 10 * giga }], bytes: 10 * giga, left: 10 * giga } },
    api: async route => {
      asked.push(route);
      if (route === 'downloads/cancel') fin = true;
      return {
        json: async () =>
          route === 'downloads/start'
            ? { state: 'running', workflowId: 'krea', received: 0, total: 10 * giga }
            : { job: { state: fin ? 'cancelled' : asked.includes('downloads/start') ? 'running' : 'idle', workflowId: 'krea', received: 2.5 * giga, total: 10 * giga } },
      };
    },
    wait: async () => {
      assert.equal(texte(host, 'pourcentage'), '25\u00a0%');
      assert.equal(texte(host, 'manque-compte'), '2,5 Go / 10,0 Go');
      assert.deepEqual(boutons(host), ['Arrêter']);
      premier(host).click();
      await settle();
    },
  });
  await settle();
  await card.start();
  assert.ok(asked.includes('downloads/cancel'));
  assert.deepEqual(boutons(host), ['Télécharger · 7,5 Go', 'Annuler']);
});
