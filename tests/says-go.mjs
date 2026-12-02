import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { saysGo, saysYes } from '../public/studio-explain.mjs';

// (Kept from tests/voice-mode-page.mjs, which went with the conversation vocale in 0.6.569: the words stay, typed.)
test('(0.6.551) « vas-y » alone to a proposal that waits is its « Générer »; other words answer it', async () => {
  const go = ['vas-y', 'Vas-y.', 'Oui, vas-y !', 'Lance-la', 'go', 'C’est parti', 'génère', 'Ok vas-y maintenant'];
  for (const said of go) assert.equal(saysGo(said), true, said);
  // (0.6.560) What he said on 1/12, taken for messages: the proposal was declined and written all again.
  for (const said of ['vas-y génère pour voir', 'ouais vas-y vas-y génère', 'vas-y génère, génère', 'Tu peux générer la vidéo.'])
    assert.equal(saysGo(said), true, said);
  const others = ['ouais vas-y génère ouais attends non non la résolution', 'génère une vidéo de chien', 'oui', 'la vidéo'];
  for (const said of others) assert.equal(saysGo(said), false, said);
  for (const said of ['Plutôt la nuit.', 'vas-y mais de nuit', 'lance une autre vidéo', 'Gogo', '', null])
    assert.equal(saysGo(said), false, String(said));
  // An accord alone, to a proposal that asks no question.
  for (const said of ['Oui.', 'OK', 'D’accord.', 'Ouais', 'Parfait.']) assert.equal(saysYes(said), true, said);
  for (const said of ['Oui mais en bleu', 'non', '']) assert.equal(saysYes(said), false, said);
  // Typed in the Chat: the Studio generates, nothing is declined.
  const app = (await readFile(new URL('../public/app.js', import.meta.url), 'utf8')).replace(/\r\n/g, '\n');
  assert.match(app, /go = bare && \(saysGo\(words\) \|\| \(saysYes\(words\) && !state\.studio\?\.asking\?\.\(\)\)\);/);
});
