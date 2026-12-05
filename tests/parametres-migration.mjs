import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { GenerationService, generationConfig } from '../lib/generation-service.mjs';

/**
 * (0.6.664) The two settings that left Paramètres › Génération (decision of 05/12), put back as the update finds
 * them: « Activer la génération locale » on (off, every creation stopped, with no button left to turn it on), and
 * « Demander avant de remplacer un personnage » off, its default of before. Every other setting keeps its value.
 */
const before = {
  enabled: false,
  autoAllow: true,
  autoAllowVideos: false,
  confirmReplacements: true,
  reviewImages: true,
  reviewVideos: true,
  smartEnrich: false,
  warmEngine: false,
  maxIterations: 5,
  pythonPath: '',
};

test('a configuration of before: local generation on, no question before a character is replaced, the rest kept', () => {
  const after = generationConfig(before);
  assert.equal(after.enabled, true);
  assert.equal(after.confirmReplacements, false);
  assert.deepEqual(
    [after.autoAllow, after.autoAllowVideos, after.reviewImages, after.reviewVideos, after.smartEnrich, after.warmEngine],
    [true, false, true, true, false, false],
  );
  // What the page sends now, without the two.
  const { enabled, confirmReplacements, ...page } = before;
  assert.deepEqual(generationConfig(page), after);
  assert.throws(() => generationConfig({ ...before, enabled: 'non' }), /invalides/);
});

test('a generation.json kept with local generation off is read on, and saved so', async t => {
  const root = await mkdtemp(join(tmpdir(), 'parametres-migration-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const dataDir = join(root, 'data');
  await mkdir(dataDir, { recursive: true });
  await writeFile(join(dataDir, 'generation.json'), JSON.stringify(before));
  const options = { root, dataDir, workflowDir: join(root, 'workflow'), outputDir: join(root, 'output') },
    service = await new GenerationService(options).init();
  t.after(() => service.close());
  assert.equal(service.config.enabled, true);
  assert.equal(service.config.confirmReplacements, false);
  assert.equal(service.config.autoAllow, true, 'the images that start alone stay as they were');
  await service.save({ ...service.config });
  const saved = JSON.parse(await readFile(join(dataDir, 'generation.json'), 'utf8'));
  assert.deepEqual([saved.enabled, saved.confirmReplacements, saved.autoAllowVideos], [true, false, false]);
});
