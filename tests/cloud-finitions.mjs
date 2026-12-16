import test from 'node:test';
import assert from 'node:assert/strict';
import { cloudBilled } from '../public/studio-cloud.mjs';

test('(R2-10) la fin d’une création du Studio facturée plus que l’accord le dit sous l’écran', () => {
  const record = {
    outputs: [{ take: 7 }],
    parameters: { cloud: { where: 'CLOUD', accountName: 'OpenRouter', price: 0.3, cost: 0.37, over: true } },
  };
  const said = 'Prise 7 : 0,37 $ (accordé 0,30 $) chez OpenRouter. La dépense réelle est comptée.';
  assert.equal(cloudBilled(record), said);
  assert.equal(cloudBilled({ ...record, parameters: { cloud: { ...record.parameters.cloud, over: false } } }), '');
  assert.equal(cloudBilled({ outputs: [{ take: 2 }], parameters: {} }), '');
  assert.equal(cloudBilled(null), '');
});
