/** Le résultat d'une création tel que le modèle le lit, écrit d'après sa prise (public/take-content.mjs). */
import assert from 'node:assert/strict';
import test from 'node:test';
import { replacedAgain, takeContent } from '../public/take-content.mjs';
import { shownResult } from '../public/transcript.mjs';

const prise = (plus = {}) => ({ id: 'r1', workflowName: 'Krea 2', workflowId: 'w', prompt: 'A fox', parameters: {}, outputs: [{ source: { filename: 'r1.png' }, take: 4 }], ...plus });
const lu = (...given) => JSON.parse(takeContent(...given));

test('un remplacement dit au modèle quoi rappeler pour le changer : la vidéo suivie et le personnage', () => {
  const request = { tool: 'replace_character' },
    record = {
      parameters: {
        references: [
          { input: 'video', role: 'driving_video', output_id: 'penguin' },
          { input: 'character', role: 'reference_image', resource_id: 'player' },
        ],
      },
    };
  assert.deepEqual(replacedAgain(request, record), { source: { output: 'penguin' }, reference: { resource: 'player' } });
  assert.equal(replacedAgain({ tool: 'create_video' }, record), null);
  assert.equal(replacedAgain(request, { parameters: { references: [record.parameters.references[0]] } }), null);
});

test('un remplacement fait d’une création d’une autre conversation dit où la retrouver', () => {
  const record = {
    parameters: {
      references: [
        { input: 'video', role: 'driving_video', output_id: 'clip', output_conversation: 'other', output_index: 2 },
        { input: 'character', role: 'reference_image', output_id: 'face', output_index: 1 },
      ],
    },
  };
  assert.deepEqual(replacedAgain({ tool: 'replace_character' }, record), {
    source: { output: 'clip', conversation: 'other', index: 2 },
    reference: { output: 'face', index: 1 },
  });
});

test('(0.6.943) le résultat d’une création ne dit jamais que sa copie est jointe : elle est montrée ensuite, et sa note est alors réglée', () => {
  const noteOf = content => JSON.parse(content).note;
  // Quoi que l'utilisateur ait regardé : dite « les images jointes sont… » sans rien de joint, une image était refaite.
  for (const [made, shown] of [
    [prise(), 'Image générée et affichée à l’utilisateur.'],
    [prise({ mediaType: 'video' }), 'Vidéo générée et affichée à l’utilisateur.'],
  ]) {
    const content = takeContent(made);
    assert.match(noteOf(content), /Tu ne l’as pas vue : n’écris ni commentaire ni description.* Sinon termine sans texte\.$/);
    // Regardée par son numéro, comme son outil la prend, jamais par des arguments qu'il n'a plus.
    assert.match(noteOf(content), /local_read_output, par son numéro/);
    assert.doesNotMatch(content, /jointes|analysis_outputs|storyboards|output_index/);
    // Sa copie montrée : plus rien de ce qui se dit d'une création pas vue ; les faits comme ils étaient.
    const { note, ...facts } = JSON.parse(shownResult(content)),
      { note: before, ...same } = JSON.parse(content);
    assert.equal(note, shown);
    assert.deepEqual(facts, same);
  }
  // Un personnage mis dans une vidéo : comment le changer ensuite reste.
  const replaced = takeContent(
    prise({ mediaType: 'video', parameters: { references: [{ role: 'driving_video', output_id: 'v1' }, { role: 'reference_image', resource_id: 'c1' }] } }),
    { request: { tool: 'replace_character' } },
  );
  assert.match(noteOf(shownResult(replaced)), /^Personnage remplacé dans la vidéo, affichée à l’utilisateur\. Pour la changer ensuite .*dis-le si on te le demande\.$/);
  // Un résultat sans note reste comme il était.
  assert.equal(shownResult('{"status":"success"}'), '{"status":"success"}');
});

test('la graine et la taille vraies d’une image, pour la corriger ensuite ; ses numéros de prise', () => {
  const data = lu(prise({ parameters: { seed: 42, width: 1024, height: 768, workflow_digest: 'photo-version' } }));
  assert.deepEqual([data.status, data.run_id, data.takes, data.media_type], ['success', 'r1', [4], 'image']);
  assert.deepEqual([data.parameters.seed, data.parameters.width, data.parameters.height, data.workflow_digest], [42, 1024, 768, 'photo-version']);
  assert.deepEqual(data.use_as_source, { output: 'r1' });
  assert.equal(lu(prise(), { studio: true }).studio, true);
});

test('la recette d’une vidéo, sans ce qui encombrerait le contexte du modèle', () => {
  const data = lu(
    prise({
      mediaType: 'video',
      parameters: { stage: 'draft', seed: 123, width: 768, height: 512, frames: 81, fps: 16, workflow_digest: 'version', workflow_inputs: { private: 'unneeded context' } },
    }),
  );
  assert.deepEqual([data.parameters.seed, data.parameters.frames, data.parameters.fps, data.stage, data.workflow_digest], [123, 81, 16, 'draft', 'version']);
  assert.equal(data.parameters.workflow_inputs, undefined);
});

test('une prise faite puis une erreur : elle est dite faite, avec ce qui a manqué', () => {
  const data = lu(prise(), { error: 'Model restart failed' });
  assert.deepEqual([data.status, data.run_id, data.warning], ['generated', 'r1', 'Model restart failed']);
});

test('(0.6.528) un objet 3D a ses propres mots, jamais ceux d’une image', () => {
  const data = lu(prise({ mediaType: 'object', workflowName: 'TRELLIS', outputs: [{ source: { filename: 'objet.glb' } }] }));
  assert.equal(data.media_type, 'object');
  assert.match(data.note, /^Objet 3D généré/);
  assert.match(data.note, /Ce n’est pas une image/);
});
