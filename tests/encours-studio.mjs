/** Une création qui se fait, dans le Studio (public/studio/encours.mjs). */
import test from 'node:test';
import assert from 'node:assert/strict';
import { creationEnCours, imageDeDepart } from '../public/studio/encours.mjs';

test('the picture a take starts from: its start image, else the first image it is given, on every screen (0.6.179)', () => {
  // (Audit of 21/11, C2: the card of the Chat, the miniature, the Studio and the Bobine each chose it their
  // own way; the Studio knew the start image only, and showed the colours of the room for a take that
  // arrives on a photo, or changes an image.)
  const start = { role: 'start_image', preview: '/debut.jpg' },
    end = { role: 'end_image', preview: '/fin.jpg' },
    subject = { role: 'reference_image', preview: '/sujet.jpg' };
  assert.equal(imageDeDepart([end, subject, start]), '/debut.jpg');
  assert.equal(imageDeDepart([end, subject]), '/fin.jpg');
  // (An image named without its picture, a file that left: the next one.)
  assert.equal(imageDeDepart([{ role: 'start_image', preview: '' }, { role: 'end_image' }, null, subject]), '/sujet.jpg');
  // A take from words alone: nothing, the colours of the room.
  for (const none of [[], undefined, null, 'debut', [{ role: 'start_image' }]]) assert.equal(imageDeDepart(none), null);
});

test('sans page qui dessine, rien n’est montré et rien ne casse', () => {
  const vue = creationEnCours({ depart: '/debut.png' }),
    cadre = { append: () => assert.fail('rien à poser') };
  vue.poser(cadre);
  vue.dire({ fraction: 0.4 });
  vue.arreter();
});
