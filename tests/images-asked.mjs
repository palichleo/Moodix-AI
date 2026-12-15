import test from 'node:test';
import assert from 'node:assert/strict';
import { imagesAsked, withImagesAsked, withoutExtraImages } from '../lib/images-asked.mjs';

// (0.6.947) « Trois variantes » : the application reads the number, the local model does not count.
const asked = text => imagesAsked([{ role: 'user', content: text }]);

test('how many images a message asks for; never those there are already, nor what is in the picture', () => {
  const said = {
    'Fais trois variantes d’un logo de café': 3,
    'Trois versions de la prise 32, de nuit': 3,
    'Génère-moi cinq portraits différents d’une vieille femme': 5,
    'Fais 10 images de ce style': 10,
    'Deux autres images comme la prise 32': 2,
    "Fais une dizaine d'images de phares": 10,
    'Encore six belles petites illustrations': 6,
    'Fais 50 images de chats': 20,
    'Fais une image avec trois chats': null,
    'Une pièce avec deux photos au mur': null,
    'Une image de deux portraits encadrés': null,
    'Modifie les 4 images': null,
    'Anime mes trois images': null,
    'Fais une vidéo à partir de ces 2 images': null,
    'Fais une image en 4K': null,
    'Fais 1 image': null,
    'Une photo des années 70 : deux femmes': null,
  };
  for (const [text, count] of Object.entries(said)) assert.equal(asked(text), count, text);
  // Of the last message of the user alone.
  const user = (content, more) => ({ role: 'user', content, ...more });
  assert.equal(imagesAsked([user('Fais 3 images'), user('Merci')]), null);
  assert.equal(imagesAsked([user('Fais 3 images'), user('Voici 4 images', { internal: true })]), 3);
  assert.equal(imagesAsked([]), null);
});

test('the tool of an image holds the number asked; a call that makes one too many is brought back to it', () => {
  const tool = () => ({
    function: {
      name: 'create_image',
      parameters: { properties: { series: { type: 'array', minItems: 1, maxItems: 19 } }, required: ['prompt'] },
    },
  });
  const [{ function: held }] = withImagesAsked([tool()], 3);
  assert.deepEqual([held.parameters.properties.series.minItems, held.parameters.properties.series.maxItems], [2, 2]);
  assert.deepEqual(held.parameters.required, ['prompt', 'series']);
  assert.match(
    held.parameters.properties.series.description,
    /asks for 3 images: prompt is the first, series the 2 others/,
  );
  assert.deepEqual(withImagesAsked([tool()], null), [tool()]);
  assert.deepEqual(withImagesAsked([], 3), []);
  const kept = (args, count) => JSON.parse(withoutExtraImages(JSON.stringify(args), count)).series;
  assert.deepEqual(kept({ prompt: 'a', series: ['b', 'c', 'd'] }, 3), ['b', 'c']);
  // The first one said twice: that copy goes.
  assert.deepEqual(kept({ prompt: 'a', series: ['a', 'b', 'c'] }, 3), ['b', 'c']);
  assert.deepEqual(kept({ prompt: 'a', series: ['b', 'c'] }, 3), ['b', 'c']);
  assert.deepEqual(kept({ prompt: 'a', series: ['b', 'c', 'd'] }, null), ['b', 'c', 'd']);
  assert.equal(withoutExtraImages('{"prompt":', 3), '{"prompt":');
});
