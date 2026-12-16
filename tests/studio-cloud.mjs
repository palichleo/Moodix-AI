import test from 'node:test';
import assert from 'node:assert/strict';
import {
  FROM_COMPUTER,
  ONE_AT_A_TIME,
  cloudAddOff,
  cloudAlternative,
  cloudGo,
  cloudGoTip,
  cloudMismatch,
  cloudNote,
  cloudOption,
  cloudPrice,
  cloudRefusal,
  cloudShapeHeld,
  cloudSizing,
  cloudTake,
  cloudTriesHeld,
  cloudWanted,
  draftPrice,
} from '../public/studio-cloud.mjs';

test('le garde-fou du Studio : ce qui est dans les cases, et un modèle qui sait le faire', () => {
  const image = id => ({ source: { resource: id } });
  const seedance = {
    id: 'cloud:seedance',
    name: 'Seedance 2.0 Mini',
    roles: { start_image: { count: 1 }, end_image: { count: 1 }, reference: { count: 0 } },
    cloud: { apart: [['start_image', 'end_image'], ['reference']], formats: [] },
  };
  const ltx = {
    id: 'ltx',
    name: 'LTX 2.5',
    roles: { start_image: { count: 1 }, end_image: { count: 1 }, reference: { count: 3 } },
  };
  const wan = { id: 'wan', name: 'Wan 2.2', roles: { start_image: { count: 1 } }, unavailable: 'Pas de carte.' };
  const veo = {
    id: 'cloud:veo',
    name: 'Veo 3.1 Lite',
    roles: { start_image: { count: 1 }, end_image: { count: 1 }, reference: { count: 2 } },
    cloud: { apart: [], formats: [] },
  };
  assert.equal(cloudRefusal(seedance, {}), '');
  assert.equal(cloudRefusal(seedance, { start_image: [image('a')], end_image: [image('b')] }), '');
  assert.equal(cloudRefusal(seedance, { reference: [image('a')] }), 'Seedance 2.0 Mini ne prend pas de référence.');
  // Une case vide (sans source) ne compte pas.
  assert.equal(cloudRefusal(seedance, { reference: [{ preview: 'x' }] }), '');
  // Une vidéo à suivre (une place que son verbe n'a pas) : jamais vers un service.
  assert.equal(cloudRefusal(seedance, { source: [image('v')] }), FROM_COMPUTER);
  // Une image tirée d'une vidéo.
  assert.match(cloudRefusal(seedance, { start_image: [{ source: { output: 'o', frame: 'last' } }] }), /tirée d’une vidéo/);
  // Ce qui ne va pas ensemble chez lui.
  const apart = { ...seedance, roles: { ...seedance.roles, reference: { count: 2 } } };
  assert.equal(
    cloudRefusal(apart, { start_image: [image('a')], reference: [image('b')] }),
    'Seedance 2.0 Mini ne prend pas l’image de début avec les références.',
  );
  // Une suite : rien à refuser ici (sa vidéo n'est pas une case).
  assert.equal(cloudRefusal(seedance, { reference: [image('a')] }, { id: 'clip' }), '');
  // Un modèle qui sait le faire : LOCAL prêt d'abord, puis CLOUD ; jamais un grisé.
  const given = { reference: [image('a')] };
  assert.equal(cloudAlternative([seedance, wan, veo, ltx], seedance, given).id, 'ltx');
  assert.equal(cloudAlternative([seedance, wan, veo], seedance, given).id, 'cloud:veo');
  assert.equal(cloudAlternative([seedance, wan], seedance, given), null);
  // Un modèle CLOUD demandé, un autre proposé (le garde-fou du serveur) : rien ne part, et pourquoi.
  assert.equal(
    cloudMismatch({ model: seedance }, { notes: ['Seedance 2.0 Mini ne prend pas des sujets : la proposition passe par LTX 2.5.'] }),
    'Seedance 2.0 Mini ne prend pas des sujets : la proposition passe par LTX 2.5.',
  );
  assert.match(cloudMismatch({ model: ltx }, { cloud: {} }), /CLOUD à la place du modèle choisi/);
  assert.equal(cloudMismatch({ model: ltx }, {}), '');
});
