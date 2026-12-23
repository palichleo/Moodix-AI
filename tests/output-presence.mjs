import assert from 'node:assert/strict';
import test from 'node:test';
import { DELETED } from '../public/creation-mots.mjs';
import { poserPage } from './fixtures/page.mjs';

// Une prise relue n'est dessinée que vue (chat/creations/vue.mjs) : ici tout l'est, dès qu'on le regarde.
globalThis.IntersectionObserver = class {
  constructor(change) {
    this.change = change;
  }
  observe(element) {
    queueMicrotask(() => this.change([{ target: element, isIntersecting: true }]));
  }
};
const { placeVide } = await import('../public/chat/creations/cadres.mjs');
const { relecture } = await import('../public/chat/creations/relire.mjs');

/** Une conversation rouverte dont la création a donné la prise `record`, lue par le serveur. */
async function relue(t, record) {
  poserPage(t);
  const requests = [],
    posees = [],
    view = { generations: placeVide() },
    relire = relecture({
      api: async route => {
        requests.push(route);
        return { json: async () => (route.endsWith('?images=0') ? { runs: [] } : record) };
      },
      poserLaPrise: (cadre, prise, index) => {
        cadre.etat('faite');
        posees.push([prise.id, index, prise.outputs[index].take]);
      },
      noter: () => assert.fail('rien à noter'),
      rater: () => assert.fail('rien n’a échoué'),
      attendre: () => assert.fail('elle n’attend pas'),
    });
  relire({
    view,
    talkId: 'conversation',
    appel: { id: 'appel', function: { name: 'create_image', arguments: '{}' } },
    resultat: { role: 'tool', tool_call_id: 'appel', content: JSON.stringify({ status: 'success', run_id: 'run' }) },
  });
  await new Promise(setImmediate);
  return { view, requests, posees };
}

test('(0.6.583) in a message of the Chat, a take whose file was deleted says so: no broken picture', async t => {
  const { view, requests, posees } = await relue(t, {
    id: 'run',
    conversationId: 'conversation',
    mediaType: 'object',
    workflowName: 'TRELLIS.2',
    parameters: {},
    gone: true,
    outputs: [{ source: { filename: 'table.glb', subfolder: 'objet' }, originalUrl: '/media/generated/x' }],
  });
  assert.deepEqual(requests, ['gallery/conversation?images=0', 'gallery/conversation/run'], 'its file is never asked for');
  assert.equal(view.generations.querySelector('.creation-echec p').textContent, DELETED);
  assert.deepEqual(posees, []);
});

test('a restored Chat batch shows only the outputs still present, with their original indices', async t => {
  const { view, posees } = await relue(t, {
    id: 'run',
    conversationId: 'conversation',
    workflowName: 'Batch',
    parameters: {},
    outputs: [{ gone: true }, { take: 123, originalUrl: '/media/generated/kept' }, { removed: true }],
  });
  assert.deepEqual(posees, [['run', 1, 123]]);
  assert.equal(view.generations.children.length, 1);
});

test('(23/12) avant même que sa prise soit lue, une création relue a la place de ses boutons : le fil ne bouge plus quand elle vient à la vue', async t => {
  poserPage(t);
  const view = { generations: placeVide() };
  // Regardé avant tout tour de boucle : ce qui est là avant que la prise soit lue.
  relecture({ api: async () => ({ json: async () => ({ runs: [] }) }), poserLaPrise: () => assert.fail('pas encore vue') })({
    view,
    talkId: 'conversation',
    appel: { id: 'appel', function: { name: 'create_image', arguments: '{}' } },
    resultat: { role: 'tool', tool_call_id: 'appel', content: JSON.stringify({ status: 'success', run_id: 'run', parameters: { width: 1344, height: 768 } }) },
  });
  assert.equal(view.generations.querySelector('.creation-gestes').hidden, false);
});
